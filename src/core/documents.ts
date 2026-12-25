import type { FileDiff, Status, UnchangedFile } from './types';

export interface DocumentEntry {
  path: string;
  state: Status | 'unchanged';
  /** Vị trí trong danh sách file thay đổi; null nếu file không đổi */
  index: number | null;
  /** Đường dẫn của chính file này ở bản kia; null nếu bản kia không có */
  other: string | null;
  duplicate?: boolean;
}

/** Các file cùng tên tài liệu, dù nằm ở folder khác nhau hay là bản tải trùng. */
export interface DocumentGroup {
  name: string;
  before: DocumentEntry[];
  after: DocumentEntry[];
}

/** Bỏ folder, đuôi file và phần đánh dấu bản sao: "a/PER-002 (1).md" thành "PER-002". */
export function documentName(path: string): string {
  const name = path.split('/').pop()!.normalize('NFC');
  const stem = name.replace(/\.[^.]+$/, '');
  return stem.replace(/(\s*\(\d{1,2}\)|\s+-\s+(copy|bản sao))+$/i, '').trim() || stem;
}

const compareText = (a: string, b: string) => a.localeCompare(b, 'vi', { numeric: true });

/** Chỉ giữ tài liệu có ít nhất một file thay đổi. */
export function groupDocuments(files: FileDiff[], unchanged: UnchangedFile[]): DocumentGroup[] {
  const groups = new Map<string, DocumentGroup>();
  const add = (side: 'before' | 'after', entry: DocumentEntry, create: boolean) => {
    const name = documentName(entry.path);
    const key = name.toLowerCase();
    if (!groups.has(key)) {
      if (!create) return;
      groups.set(key, { name, before: [], after: [] });
    }
    groups.get(key)![side].push(entry);
  };
  files.forEach(({ oldPath, newPath, status, duplicate }, index) => {
    // Cặp file đã đổi tên vẫn nằm chung một tài liệu, theo tên mới
    if (oldPath && newPath && documentName(oldPath).toLowerCase() !== documentName(newPath).toLowerCase()) {
      add('after', { path: newPath, state: status, index, other: oldPath }, true);
      groups.get(documentName(newPath).toLowerCase())!.before.push({ path: oldPath, state: status, index, other: newPath });
      return;
    }
    if (oldPath) add('before', { path: oldPath, state: status, index, other: newPath, duplicate }, true);
    if (newPath) add('after', { path: newPath, state: status, index, other: oldPath }, true);
  });
  for (const { oldPath, newPath } of unchanged) {
    add('before', { path: oldPath, state: 'unchanged', index: null, other: newPath }, false);
    add('after', { path: newPath, state: 'unchanged', index: null, other: oldPath }, false);
  }
  const result = [...groups.values()].sort((a, b) => compareText(a.name, b.name));
  for (const group of result)
    for (const side of [group.before, group.after])
      side.sort((a, b) => Number(a.index === null) - Number(b.index === null) || compareText(a.path, b.path));
  return result;
}
