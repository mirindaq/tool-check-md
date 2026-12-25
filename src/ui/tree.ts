import type { FileDiff } from '../core/types';
import { h } from './dom';
import { STATUS } from './file-view';

interface Dir {
  dirs: Map<string, Dir>;
  files: { name: string; index: number }[];
}

export function renderTree(files: FileDiff[], onPick: (index: number) => void) {
  const root: Dir = { dirs: new Map(), files: [] };
  files.forEach((file, index) => {
    const parts = (file.newPath ?? file.oldPath!).split('/');
    const name = parts.pop()!;
    let dir = root;
    for (const part of parts) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs: new Map(), files: [] });
      dir = dir.dirs.get(part)!;
    }
    dir.files.push({ name, index });
  });

  const links: HTMLButtonElement[] = [];
  const list = (dir: Dir): HTMLElement => {
    const ul = h('ul');
    for (let [name, child] of dir.dirs) {
      // Gộp chuỗi folder chỉ có một nhánh: docs/api/v1
      while (!child.files.length && child.dirs.size === 1) {
        const [[nextName, next]] = child.dirs;
        name += `/${nextName}`;
        child = next;
      }
      ul.append(h('li', {}, h('details', { open: true }, h('summary', { title: name }, name), list(child))));
    }
    for (const { name, index } of dir.files) {
      const { status } = files[index];
      const { label, mark } = STATUS[status];
      links[index] = h(
        'button',
        { type: 'button', title: name, click: () => onPick(index) },
        h('span', { class: `mark ${status}`, role: 'img', 'aria-label': label, title: label }, mark),
        h('span', { class: 'name' }, name),
      );
      ul.append(h('li', {}, links[index]));
    }
    return ul;
  };
  const el = h('nav', { class: 'tree', 'aria-label': 'File thay đổi' }, list(root));

  return {
    el,
    setCurrent(index: number) {
      links.forEach((link, i) => link.toggleAttribute('aria-current', i === index));
      // Tự cuộn trong cây: scrollIntoView sẽ cuộn lây cả trang
      const link = links[index].getBoundingClientRect();
      const box = el.getBoundingClientRect();
      if (link.top < box.top) el.scrollTop += link.top - box.top;
      else if (link.bottom > box.bottom) el.scrollTop += link.bottom - box.bottom;
    },
  };
}
