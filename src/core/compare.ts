import { diffPair } from './diff-file';
import { documentName } from './documents';
import { alignRoots, pairDocs, type Pair } from './pair';
import type { CompareRequest, CompareResponse, Doc, FileDiff, UnchangedFile } from './types';
import { byTreeOrder } from './order';
import { readVersion } from './version';

export const compare = (request: CompareRequest): CompareResponse => comparePairs(request).response;

export function comparePairs(request: CompareRequest): { response: CompareResponse; pairs: Pair[] } {
  const before = readVersion(request.before);
  const after = readVersion(request.after);
  const response = { id: request.id, before: before.report, after: after.report };
  const ready = [before, after].every((v) => v.docs.length && !v.report.errors.length);
  if (!ready) return { response: { ...response, comparison: null }, pairs: [] };

  const pairs = pairDocs(...alignRoots(before, after));
  const files: FileDiff[] = [];
  const unchanged: UnchangedFile[] = [];
  for (const pair of pairs) {
    const diff = diffPair(pair, request.ignoreWhitespace);
    if (diff) files.push(diff);
    // Không có khác biệt thì chắc chắn có mặt ở cả hai bản
    else unchanged.push({ oldPath: pair.before!.path, newPath: pair.after!.path });
  }
  markDuplicates(files, pairs, request.ignoreWhitespace);
  return { response: { ...response, comparison: { files: files.sort(byTreeOrder), unchanged } }, pairs };
}

function markDuplicates(files: FileDiff[], pairs: Pair[], ignoreWhitespace: boolean) {
  const key = (doc: Doc) => `${doc.kind}/${documentName(doc.path).toLowerCase()}`;
  const kept = new Map<string, Doc[]>();
  for (const { after } of pairs) if (after) kept.set(key(after), [...(kept.get(key(after)) ?? []), after]);
  const deleted = new Map(pairs.flatMap(({ before, after }) => (before && !after ? [[before.path, before]] : [])));
  for (const file of files) {
    if (file.status !== 'deleted') continue;
    const before = deleted.get(file.oldPath!)!;
    file.duplicate = (kept.get(key(before)) ?? []).some((after) => !diffPair({ before, after }, ignoreWhitespace));
  }
}
