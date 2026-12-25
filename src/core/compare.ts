import { diffPair } from './diff-file';
import { alignRoots, pairDocs } from './pair';
import type { CompareRequest, CompareResponse, FileDiff } from './types';
import { readVersion } from './version';

const pathOf = (f: FileDiff) => f.newPath ?? f.oldPath!;

/** Trong mỗi folder: folder con trước, file sau, để danh sách cùng thứ tự với cây. */
function byTreeOrder(x: FileDiff, y: FileDiff): number {
  const a = pathOf(x).split('/');
  const b = pathOf(y).split('/');
  let i = 0;
  while (i < a.length - 1 && i < b.length - 1 && a[i] === b[i]) i++;
  const aIsFile = i === a.length - 1;
  const bIsFile = i === b.length - 1;
  if (aIsFile !== bIsFile) return aIsFile ? 1 : -1;
  return a[i].localeCompare(b[i], 'vi', { numeric: true });
}

export function compare(request: CompareRequest): CompareResponse {
  const before = readVersion(request.before);
  const after = readVersion(request.after);
  const response = { id: request.id, before: before.report, after: after.report };
  const ready = [before, after].every((v) => v.docs.length && !v.report.errors.length);
  if (!ready) return { ...response, comparison: null };

  const pairs = pairDocs(...alignRoots(before, after));
  const files = pairs
    .map((pair) => diffPair(pair, request.ignoreWhitespace))
    .filter((f) => f !== null)
    .sort(byTreeOrder);
  return { ...response, comparison: { files, unchanged: pairs.length - files.length } };
}
