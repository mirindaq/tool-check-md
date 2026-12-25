import type { DocumentEntry, DocumentGroup } from '../core/documents';
import { h, number } from './dom';
import { keepVisible, type FileNav } from './tree';

const UNCHANGED_SHOWN = 5;
const STATE = { added: 'mới', modified: 'đã sửa', deleted: 'đã xóa', unchanged: 'không đổi' };

const OUTSIDE = '(không trong folder)';

function split(path: string): [folder: string, file: string] {
  const at = path.lastIndexOf('/');
  return [path.slice(0, Math.max(0, at)), path.slice(at + 1)];
}

const extension = (path: string) => path.split('.').pop()!.toLowerCase();

/** Khi bản trước có nhiều file hoặc file bị đổi chỗ: nói rõ bản sau đang dùng file nào. */
function origin(entry: DocumentEntry, side: 'before' | 'after', group: DocumentGroup) {
  const several = group.before.length > 1;
  if (side === 'before') {
    if (entry.other !== null) return several ? h('small', { class: 'used' }, '✓ Bản sau dùng file này') : null;
    if (entry.duplicate) return h('small', {}, 'Giống hệt file ở bản sau');
    return group.after.some((e) => extension(e.path) === extension(entry.path))
      ? h('small', { class: 'differs' }, 'Khác file ở bản sau')
      : null;
  }
  if (entry.other === null || entry.other === entry.path) return null;
  const [folder, file] = split(entry.other);
  const from = folder === split(entry.path)[0] ? file : folder || OUTSIDE;
  return h('small', { class: 'used' }, `Lấy từ: ${from}`);
}

/** Cột trái cho người không quen folder: mỗi tài liệu một cụm, ghi rõ bản trước và bản sau có file nào.
 *  `shown` đổi vị trí file trong cụm sang vị trí trong danh sách đang hiện, -1 nếu đang bị lọc. */
export function renderDocuments(groups: DocumentGroup[], shown: (index: number) => number, onPick: (index: number) => void): FileNav {
  const links: HTMLButtonElement[][] = [];
  const states: { el: HTMLElement; text: string }[] = [];

  const row = (entry: DocumentEntry, side: 'before' | 'after', group: DocumentGroup, folders: boolean) => {
    const [folder, file] = split(entry.path);
    const name = h('span', { class: 'name' }, file, folders ? h('small', {}, folder || OUTSIDE) : null, origin(entry, side, group));
    // Trạng thái chỉ ghi một lần: ở bản sau, hoặc ở bản trước nếu file đã bị xóa
    const stated = side === 'after' || entry.state === 'deleted';
    const text = entry.duplicate ? 'bản trùng' : STATE[entry.state];
    const state = stated ? h('span', { class: `tree-count ${entry.duplicate ? 'duplicate' : entry.state}` }, text) : null;
    const index = entry.index === null ? -1 : shown(entry.index);
    if (index < 0) return h('div', { class: 'doc-file off', title: entry.path }, name, state);
    const link = h('button', { type: 'button', class: 'doc-file', title: entry.path, click: () => onPick(index) }, name, state);
    (links[index] ??= []).push(link);
    if (state) states[index] = { el: state, text };
    return link;
  };

  const side = (label: string, entries: DocumentEntry[], key: 'before' | 'after', group: DocumentGroup, folders: boolean) => {
    const changed = entries.filter((e) => e.index !== null);
    const same = entries.filter((e) => e.index === null);
    const rest = same.length - UNCHANGED_SHOWN;
    return h('div', { class: 'doc-side' },
      h('span', { class: 'doc-label' }, label),
      h('div', {},
        ...[...changed, ...same.slice(0, UNCHANGED_SHOWN)].map((e) => row(e, key, group, folders)),
        entries.length ? null : h('div', { class: 'doc-file off' }, 'Không có'),
        rest > 0 ? h('div', { class: 'doc-file off' }, `và ${number(rest)} file không đổi khác`) : null));
  };

  const el = h('nav', { class: 'tree documents', 'aria-label': 'Tài liệu thay đổi' });
  for (const group of groups) {
    const all = [...group.before, ...group.after];
    if (!all.some((e) => e.index !== null && shown(e.index) >= 0)) continue;
    // Chỉ ghi folder khi cùng một tên file nằm ở nhiều nơi
    const folders = new Set(all.map((e) => e.path.split('/').slice(0, -1).join('/'))).size > 1;
    el.append(h('details', { open: true },
      h('summary', { title: group.name }, group.name),
      side('Trước', group.before, 'before', group, folders),
      side('Sau', group.after, 'after', group, folders)));
  }

  return {
    el,
    mark(index, viewed, notes) {
      for (const link of links[index]) link.classList.toggle('is-viewed', viewed);
      const { el: state, text } = states[index];
      state.classList.toggle('has-notes', notes > 0);
      state.textContent = notes ? `${number(notes)} góp ý` : viewed ? '✓ đã xem' : text;
    },
    setCurrent(index) {
      links.forEach((list, i) => list.forEach((link) => link.toggleAttribute('aria-current', i === index)));
      const list = links[index];
      if (list) keepVisible(el, list[0], list[list.length - 1]);
    },
  };
}
