import { baseName } from './paths';
import { tokenize } from './tokens';
import type { Doc } from './types';
import { decode, type Version } from './version';
import { readWorkbook } from './workbook';

const RENAME_THRESHOLD = 0.5;

export type Pair = { before: Doc; after: Doc } | { before: Doc; after: null } | { before: null; after: Doc };

function strip(docs: Doc[], depth: number): Doc[] {
  if (!depth) return docs;
  return docs.map((d) => ({ ...d, path: d.path.split('/').slice(depth).join('/') }));
}

/**
 * Bỏ thư mục gốc của mỗi Bản. Bình thường là một cấp, nhưng một zip chỉ chứa `api/a.md`
 * không cho biết `api` là gốc hay folder thật, nên chọn số cấp khiến nhiều đường dẫn khớp nhất.
 */
export function alignRoots(before: Version, after: Version): [Doc[], Doc[]] {
  const variants = (v: Version) =>
    Array.from({ length: v.strippable + 1 }, (_, depth) => ({ depth, docs: strip(v.docs, depth) }));
  const afterVariants = variants(after).map((v) => ({ ...v, paths: new Set(v.docs.map((d) => d.path)) }));

  let best: [Doc[], Doc[]] = [before.docs, after.docs];
  let bestMatches = -1;
  let bestOddness = Infinity;
  for (const a of variants(before)) {
    for (const b of afterVariants) {
      const matches = a.docs.reduce((n, d) => n + (b.paths.has(d.path) ? 1 : 0), 0);
      const oddness = Math.abs(a.depth - 1) + Math.abs(b.depth - 1);
      if (matches > bestMatches || (matches === bestMatches && oddness < bestOddness)) {
        best = [a.docs, b.docs];
        bestMatches = matches;
        bestOddness = oddness;
      }
    }
  }
  return best;
}

/** Đếm các cụm 3 từ liên tiếp. Đếm theo dòng sẽ hụt vì một đoạn văn md thường là một dòng. */
function shingles(text: string) {
  const words = tokenize(text).filter((t) => t.trim());
  const counts = new Map<number, number>();
  const total = words.length ? Math.max(1, words.length - 2) : 0;
  for (let i = 0; i < total; i++) {
    const s = words.slice(i, i + 3).join('\0');
    let hash = 0;
    for (let j = 0; j < s.length; j++) hash = (Math.imul(hash, 31) + s.charCodeAt(j)) | 0;
    counts.set(hash, (counts.get(hash) ?? 0) + 1);
  }
  return { counts, total };
}

const MAX_EXCEL_SAMPLE = 200_000;

/** Nội dung dạng chữ để đo độ giống nhau; rỗng nếu file Excel không đọc được. */
function textOf(doc: Doc): string {
  if (doc.kind === 'markdown') return decode(doc.bytes).text;
  try {
    const parts: string[] = [];
    let size = 0;
    for (const sheet of readWorkbook(doc.bytes))
      for (const row of sheet.rows) {
        const line = row.cells.filter(Boolean).map((c) => c.raw ?? c.text).join('\t');
        parts.push(line);
        if ((size += line.length) > MAX_EXCEL_SAMPLE) return parts.join('\n');
      }
    return parts.join('\n');
  } catch {
    return '';
  }
}

function findRenames(deleted: Doc[], added: Doc[]): [Doc, Doc][] {
  const candidates: { a: number; b: number; score: number }[] = [];
  const oldTexts = deleted.map(textOf);
  const olds = oldTexts.map(shingles);
  const index = new Map<number, [file: number, count: number][]>();
  olds.forEach(({ counts }, file) => {
    for (const [hash, count] of counts) {
      const postings = index.get(hash);
      if (postings) postings.push([file, count]);
      else index.set(hash, [[file, count]]);
    }
  });

  added.forEach((doc, b) => {
    const text = textOf(doc);
    const { counts, total } = shingles(text);
    const common = new Uint32Array(deleted.length);
    for (const [hash, count] of counts)
      for (const [file, oldCount] of index.get(hash) ?? []) common[file] += Math.min(count, oldCount);
    common.forEach((n, a) => {
      if (!n) return;
      let score = n / Math.max(total, olds[a].total);
      if (score < RENAME_THRESHOLD) return;
      if (oldTexts[a] === text) score += 1;
      if (baseName(deleted[a].path) === baseName(doc.path)) score += 0.001;
      candidates.push({ a, b, score });
    });
  });

  candidates.sort((x, y) => y.score - x.score);
  const usedA = new Set<number>();
  const usedB = new Set<number>();
  const renames: [Doc, Doc][] = [];
  for (const { a, b } of candidates) {
    if (usedA.has(a) || usedB.has(b)) continue;
    usedA.add(a);
    usedB.add(b);
    renames.push([deleted[a], added[b]]);
  }
  return renames;
}

export function pairDocs(before: Doc[], after: Doc[]): Pair[] {
  if (before.length === 1 && after.length === 1 && before[0].kind === after[0].kind)
    return [{ before: before[0], after: after[0] }];

  const afterByPath = new Map(after.map((d) => [d.path, d]));
  const beforePaths = new Set(before.map((d) => d.path));
  const pairs: Pair[] = [];
  const deleted: Doc[] = [];
  for (const doc of before) {
    const match = afterByPath.get(doc.path);
    if (match) pairs.push({ before: doc, after: match });
    else deleted.push(doc);
  }
  const added = after.filter((d) => !beforePaths.has(d.path));

  const renamed = new Set<Doc>();
  for (const kind of ['markdown', 'excel'] as const) {
    const ofKind = (d: Doc) => d.kind === kind;
    const [olds, news] = [deleted.filter(ofKind), added.filter(ofKind)];
    if (!olds.length || !news.length) continue;
    for (const [a, b] of findRenames(olds, news)) {
      pairs.push({ before: a, after: b });
      renamed.add(a).add(b);
    }
  }
  for (const doc of deleted) if (!renamed.has(doc)) pairs.push({ before: doc, after: null });
  for (const doc of added) if (!renamed.has(doc)) pairs.push({ before: null, after: doc });
  return pairs;
}
