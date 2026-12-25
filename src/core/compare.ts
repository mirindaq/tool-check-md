import { diffPair } from './diff-file';
import { alignRoots, pairDocs } from './pair';
import type { CompareRequest, CompareResponse, FileDiff, UnchangedFile } from './types';
import { byTreeOrder } from './order';
import { readVersion } from './version';

export function compare(request: CompareRequest): CompareResponse {
  const before = readVersion(request.before);
  const after = readVersion(request.after);
  const response = { id: request.id, before: before.report, after: after.report };
  const ready = [before, after].every((v) => v.docs.length && !v.report.errors.length);
  if (!ready) return { ...response, comparison: null };

  const pairs = pairDocs(...alignRoots(before, after));
  const files: FileDiff[] = [];
  const unchanged: UnchangedFile[] = [];
  for (const pair of pairs) {
    const diff = diffPair(pair, request.ignoreWhitespace);
    if (diff) files.push(diff);
    // Không có khác biệt thì chắc chắn có mặt ở cả hai bản
    else unchanged.push({ oldPath: pair.before!.path, newPath: pair.after!.path });
  }
  return { ...response, comparison: { files: files.sort(byTreeOrder), unchanged } };
}
