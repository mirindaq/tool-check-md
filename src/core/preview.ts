import { splitLines } from './diff';
import { plainSheet } from './excel-diff';
import type { Pair } from './pair';
import type { Preview, Side } from './types';
import { decode } from './version';
import { readWorkbook } from './workbook';

/** Nội dung nguyên vẹn của một file, để đọc cả những file không có gì thay đổi. */
export function readDocument(pairs: Pair[], side: Side, path: string): Preview | null {
  const doc = pairs.map((pair) => pair[side]).find((d) => d?.path === path);
  if (!doc) return null;
  if (doc.kind === 'markdown') return { kind: 'markdown', path, lines: splitLines(decode(doc.bytes).text).lines };
  try {
    return { kind: 'excel', path, sheets: readWorkbook(doc.bytes).map(plainSheet) };
  } catch {
    return { kind: 'excel', path, sheets: [], error: 'Không đọc được file: có mật khẩu, bị hỏng hoặc không phải file Excel.' };
  }
}
