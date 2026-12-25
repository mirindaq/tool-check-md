import { diffPair } from './diff';
import { alignRoots, pairDocs } from './pair';
import type { CompareRequest, CompareResponse, FileDiff } from './types';
import { readVersion } from './version';

const pathOf = (f: FileDiff) => f.newPath ?? f.oldPath!;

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
    .sort((x, y) => pathOf(x).localeCompare(pathOf(y), 'vi', { numeric: true }));
  return { ...response, comparison: { files, unchanged: pairs.length - files.length } };
}
