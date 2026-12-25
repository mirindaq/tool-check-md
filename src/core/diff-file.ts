import { diffLines, splitLines } from './diff';
import { digestExcel, digestMarkdown } from './digest';
import { diffWorkbooks } from './excel-diff';
import type { Pair } from './pair';
import type { Digest, Doc, ExcelDiff, FileDiff, MarkdownDiff, Status } from './types';
import { decode } from './version';
import { readWorkbook } from './workbook';

const NO_DIGEST: Digest = { samples: [], total: 0, signature: null };

type Common = { digest: Digest; status: Status; oldPath: string | null; newPath: string | null };

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/** Trả về null nếu nội dung không đổi; chỉ đổi đường dẫn thì không tính là thay đổi. */
export function diffPair({ before, after }: Pair, ignoreWhitespace: boolean): FileDiff | null {
  if (before && after && sameBytes(before.bytes, after.bytes)) return null;
  const common: Common = {
    digest: NO_DIGEST,
    status: !before ? 'added' : !after ? 'deleted' : 'modified',
    oldPath: before?.path ?? null,
    newPath: after?.path ?? null,
  };
  if ((before ?? after)!.kind === 'excel') {
    const diff = diffExcel(common, before, after, ignoreWhitespace);
    if (diff) diff.digest = digestExcel(diff);
    return diff;
  }
  const diff = diffMarkdown(common, before, after, ignoreWhitespace);
  if (diff) diff.digest = digestMarkdown(diff, ignoreWhitespace);
  return diff;
}

function diffMarkdown(common: Common, a: Doc | null, b: Doc | null, ignoreWhitespace: boolean): MarkdownDiff | null {
  const before = splitLines(a ? decode(a.bytes).text : '');
  const after = splitLines(b ? decode(b.bytes).text : '');
  const { blocks, approximate } = diffLines(before, after, ignoreWhitespace);
  const changed = blocks.filter((block) => !block.equal);
  if (common.status === 'modified' && !changed.length) return null;
  return {
    ...common,
    kind: 'markdown',
    before,
    after,
    blocks,
    approximate,
    additions: changed.reduce((n, block) => n + block.b1 - block.b0, 0),
    deletions: changed.reduce((n, block) => n + block.a1 - block.a0, 0),
  };
}

function diffExcel(common: Common, a: Doc | null, b: Doc | null, ignoreWhitespace: boolean): ExcelDiff | null {
  const base = { ...common, kind: 'excel' as const };
  const failed: string[] = [];
  const open = (doc: Doc | null, side: string) => {
    if (!doc) return [];
    try {
      return readWorkbook(doc.bytes);
    } catch (error) {
      const locked = /password|encrypt/i.test(String(error));
      failed.push(`${side} ${locked ? 'có mật khẩu' : 'bị hỏng hoặc không phải file Excel'}`);
      return [];
    }
  };
  const before = open(a, 'bản trước');
  const after = open(b, 'bản sau');
  if (failed.length) {
    const error = `Không so sánh được: ${failed.join(', ')}.`;
    return { ...base, sheets: [], unchangedSheets: [], additions: 0, deletions: 0, error };
  }

  const { sheets, unchanged } = diffWorkbooks(before, after, ignoreWhitespace);
  if (common.status === 'modified' && !sheets.length) return null;
  const sum = (key: 'addedRows' | 'deletedRows' | 'changedRows') => sheets.reduce((n, s) => n + s[key], 0);
  return {
    ...base,
    sheets,
    unchangedSheets: unchanged,
    additions: sum('addedRows') + sum('changedRows'),
    deletions: sum('deletedRows') + sum('changedRows'),
  };
}
