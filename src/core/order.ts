import type { FileDiff } from './types';

export const pathOf = (f: FileDiff) => f.newPath ?? f.oldPath!;

/** Trong mỗi folder: folder con trước, file sau, để danh sách cùng thứ tự với cây. */
export function byTreeOrder(x: FileDiff, y: FileDiff): number {
  const a = pathOf(x).split('/');
  const b = pathOf(y).split('/');
  let i = 0;
  while (i < a.length - 1 && i < b.length - 1 && a[i] === b[i]) i++;
  const aIsFile = i === a.length - 1;
  const bIsFile = i === b.length - 1;
  if (aIsFile !== bIsFile) return aIsFile ? 1 : -1;
  return a[i].localeCompare(b[i], 'vi', { numeric: true });
}
