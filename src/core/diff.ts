import { diffArrays } from 'diff';
import { tokenize } from './tokens';
import type { Block, FileDiff, TextLines } from './types';
import type { Pair } from './pair';

const LINE_DIFF_TIMEOUT_MS = 3000;
const WORD_DIFF_TIMEOUT_MS = 100;
const MAX_ALIGN_CELLS = 10_000;
const LINE_SIMILARITY = 0.4;

export function splitLines(text: string): TextLines {
  if (!text) return { lines: [], finalNewline: true };
  const lines = text.split(/\r\n|\r|\n/);
  const finalNewline = lines[lines.length - 1] === '';
  if (finalNewline) lines.pop();
  return { lines, finalNewline };
}

function lineKeys({ lines, finalNewline }: TextLines, ignoreWhitespace: boolean): string[] {
  if (ignoreWhitespace) return lines.map((l) => l.replace(/\s+/g, ''));
  if (finalNewline || !lines.length) return lines;
  return [...lines.slice(0, -1), lines[lines.length - 1] + '\n(no newline)'];
}

export function diffLines(before: TextLines, after: TextLines, ignoreWhitespace: boolean) {
  const a = lineKeys(before, ignoreWhitespace);
  const b = lineKeys(after, ignoreWhitespace);
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head++;
  let tail = 0;
  while (
    tail < a.length - head &&
    tail < b.length - head &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;

  const blocks: Block[] = [];
  let ai = 0;
  let bi = 0;
  const push = (equal: boolean, aLen: number, bLen: number) => {
    if (!aLen && !bLen) return;
    const last = blocks[blocks.length - 1];
    if (last?.equal === equal) {
      last.a1 += aLen;
      last.b1 += bLen;
    } else blocks.push({ equal, a0: ai, a1: ai + aLen, b0: bi, b1: bi + bLen });
    ai += aLen;
    bi += bLen;
  };

  push(true, head, head);
  const midA = a.slice(head, a.length - tail);
  const midB = b.slice(head, b.length - tail);
  const parts =
    midA.length && midB.length ? diffArrays(midA, midB, { timeout: LINE_DIFF_TIMEOUT_MS }) : undefined;
  if (parts) {
    for (const { added, removed, value } of parts)
      push(!added && !removed, added ? 0 : value.length, removed ? 0 : value.length);
  } else push(false, midA.length, midB.length);
  push(true, tail, tail);

  return { blocks, approximate: !parts && midA.length > 0 && midB.length > 0 };
}

export function diffPair(pair: Pair, ignoreWhitespace: boolean): FileDiff | null {
  const before = splitLines(pair.before?.text ?? '');
  const after = splitLines(pair.after?.text ?? '');
  const { blocks, approximate } = diffLines(before, after, ignoreWhitespace);
  const oldPath = pair.before?.path ?? null;
  const newPath = pair.after?.path ?? null;
  const changed = blocks.filter((b) => !b.equal);

  // Chỉ đổi đường dẫn thì không tính là thay đổi
  if (pair.before && pair.after && !changed.length) return null;
  return {
    status: oldPath === null ? 'added' : newPath === null ? 'deleted' : 'modified',
    oldPath,
    newPath,
    before,
    after,
    blocks,
    approximate,
    additions: changed.reduce((n, b) => n + b.b1 - b.b0, 0),
    deletions: changed.reduce((n, b) => n + b.a1 - b.a0, 0),
  };
}

const wordsOf = (line: string) => tokenize(line).filter((t) => t.trim());

function similarity(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const counts = new Map<string, number>();
  for (const w of a) counts.set(w, (counts.get(w) ?? 0) + 1);
  let common = 0;
  for (const w of b) {
    const n = counts.get(w) ?? 0;
    if (n) {
      common++;
      counts.set(w, n - 1);
    }
  }
  return (2 * common) / (a.length + b.length);
}

/**
 * Tìm dòng cũ nào được sửa thành dòng mới nào trong một đoạn thay đổi, giữ nguyên thứ tự.
 * Trả về chỉ số tương đối [a, b] của các dòng đủ giống nhau.
 */
export function alignLines(a: string[], b: string[]): [number, number][] {
  const wa = a.map(wordsOf);
  const wb = b.map(wordsOf);
  const n = a.length;
  const m = b.length;
  if (n * m > MAX_ALIGN_CELLS) {
    const pairs: [number, number][] = [];
    for (let i = 0; i < Math.min(n, m); i++)
      if (similarity(wa[i], wb[i]) >= LINE_SIMILARITY) pairs.push([i, i]);
    return pairs;
  }

  const sim = wa.map((x) => wb.map((y) => similarity(x, y)));
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) {
      const paired = sim[i][j] >= LINE_SIMILARITY ? sim[i][j] + best[i + 1][j + 1] : 0;
      best[i][j] = Math.max(paired, best[i + 1][j], best[i][j + 1]);
    }
  const pairs: [number, number][] = [];
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (sim[i][j] >= LINE_SIMILARITY && best[i][j] === sim[i][j] + best[i + 1][j + 1]) pairs.push([i++, j++]);
    else if (best[i][j] === best[i + 1][j]) i++;
    else j++;
  }
  return pairs;
}

export interface Span {
  text: string;
  changed: boolean;
}

export function diffWords(a: string, b: string, ignoreWhitespace: boolean): { before: Span[]; after: Span[] } {
  const parts = diffArrays(tokenize(a), tokenize(b), { timeout: WORD_DIFF_TIMEOUT_MS });
  const before: Span[] = [];
  const after: Span[] = [];
  const push = (spans: Span[], text: string, changed: boolean) => {
    const last = spans[spans.length - 1];
    if (last?.changed === changed) last.text += text;
    else spans.push({ text, changed });
  };
  if (!parts) return { before: [{ text: a, changed: true }], after: [{ text: b, changed: true }] };
  for (const { added, removed, value } of parts) {
    const text = value.join('');
    const changed = (added || removed) && !(ignoreWhitespace && !text.trim());
    if (!added) push(before, text, changed);
    if (!removed) push(after, text, changed);
  }
  return { before, after };
}
