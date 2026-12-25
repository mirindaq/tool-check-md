import type { DocumentEntry, DocumentGroup } from '../core/documents';
import { h, number } from './dom';
import { keepVisible, type FileNav } from './tree';

const UNCHANGED_SHOWN = 5;
const STATE = { added: 'mới', modified: 'đã sửa', deleted: 'đã xóa', unchanged: 'không đổi' };

/** Cột trái cho người không quen folder: mỗi tài liệu một cụm, ghi rõ bản trước và bản sau có file nào.
 *  `shown` đổi vị trí file trong cụm sang vị trí trong danh sách đang hiện, -1 nếu đang bị lọc. */
export function renderDocuments(groups: DocumentGroup[], shown: (index: number) => number, onPick: (index: number) => void): FileNav {
  const links: HTMLButtonElement[][] = [];
  const states: { el: HTMLElement; text: string }[] = [];

  const row = (entry: DocumentEntry, side: 'before' | 'after', folders: boolean) => {
    const parts = entry.path.split('/');
    const file = parts.pop()!;
    const name = h('span', { class: 'name' }, file, folders && parts.length ? h('small', {}, parts.join('/')) : null);
    // Trạng thái chỉ ghi một lần: ở bản sau, hoặc ở bản trước nếu file đã bị xóa
    const stated = side === 'after' || entry.state === 'deleted';
    const state = stated ? h('span', { class: `tree-count ${entry.state}` }, STATE[entry.state]) : null;
    const index = entry.index === null ? -1 : shown(entry.index);
    if (index < 0) return h('div', { class: 'doc-file off', title: entry.path }, name, state);
    const link = h('button', { type: 'button', class: 'doc-file', title: entry.path, click: () => onPick(index) }, name, state);
    (links[index] ??= []).push(link);
    if (state) states[index] = { el: state, text: STATE[entry.state] };
    return link;
  };

  const side = (label: string, entries: DocumentEntry[], key: 'before' | 'after', folders: boolean) => {
    const changed = entries.filter((e) => e.index !== null);
    const same = entries.filter((e) => e.index === null);
    const rest = same.length - UNCHANGED_SHOWN;
    return h('div', { class: 'doc-side' },
      h('span', { class: 'doc-label' }, label),
      h('div', {},
        ...[...changed, ...same.slice(0, UNCHANGED_SHOWN)].map((e) => row(e, key, folders)),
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
      side('Trước', group.before, 'before', folders),
      side('Sau', group.after, 'after', folders)));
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
