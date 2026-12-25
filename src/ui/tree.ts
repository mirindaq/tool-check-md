import { byTreeOrder } from '../core/order';
import type { FileDiff } from '../core/types';
import { h, number } from './dom';
import { STATUS } from './file-view';

interface Dir {
  dirs: Map<string, Dir>;
  files: { name: string; index: number }[];
}

function changeCount(file: FileDiff): string {
  if (file.kind === 'markdown') return number(file.additions + file.deletions);
  if (file.error) return 'lỗi';
  return number(
    file.sheets.reduce((n, s) => n + s.changedCells + s.addedRows + s.deletedRows + s.addedColumns + s.deletedColumns, 0),
  );
}

/** Cột trái: chọn file, đánh dấu tiến độ và file đang đọc. */
export interface FileNav {
  el: HTMLElement;
  mark(index: number, viewed: boolean, notes: number): void;
  setCurrent(index: number): void;
}

/** Tự cuộn trong khung: scrollIntoView sẽ cuộn lây cả trang. */
export function keepVisible(box: HTMLElement, first: HTMLElement, last = first) {
  const frame = box.getBoundingClientRect();
  const top = first.getBoundingClientRect().top;
  const { bottom } = last.getBoundingClientRect();
  if (top < frame.top) box.scrollTop += top - frame.top;
  else if (bottom > frame.bottom) box.scrollTop += bottom - frame.bottom;
}

export function renderTree(files: FileDiff[], onPick: (index: number) => void): FileNav {
  const root: Dir = { dirs: new Map(), files: [] };
  // Cây luôn xếp theo thư mục, dù danh sách duyệt xếp theo loại thay đổi
  const order = files.map((_, i) => i).sort((x, y) => byTreeOrder(files[x], files[y]));
  for (const index of order) {
    const file = files[index];
    const parts = (file.newPath ?? file.oldPath!).split('/');
    const name = parts.pop()!;
    let dir = root;
    for (const part of parts) {
      if (!dir.dirs.has(part)) dir.dirs.set(part, { dirs: new Map(), files: [] });
      dir = dir.dirs.get(part)!;
    }
    dir.files.push({ name, index });
  }

  const links: HTMLButtonElement[] = [];
  const counts: HTMLElement[] = [];
  const list = (dir: Dir): HTMLElement => {
    const ul = h('ul');
    for (let [name, child] of dir.dirs) {
      // Gộp chuỗi folder chỉ có một nhánh: docs/api/v1
      while (!child.files.length && child.dirs.size === 1) {
        const [[nextName, next]] = child.dirs;
        name += `/${nextName}`;
        child = next;
      }
      // Folder chỉ chứa đúng một file trùng tên (A-01/A-01.md) thì hiện thẳng file
      const [only] = child.files;
      if (!child.dirs.size && child.files.length === 1 && only.name.replace(/\.[^.]+$/, '') === name) {
        ul.append(leaf(only));
        continue;
      }
      ul.append(h('li', {}, h('details', { open: true }, h('summary', { title: name }, name), list(child))));
    }
    for (const file of dir.files) ul.append(leaf(file));
    return ul;
  };
  const leaf = ({ name, index }: Dir['files'][number]) => {
    const { status } = files[index];
    const { label, mark } = STATUS[status];
    links[index] = h(
      'button',
      { type: 'button', title: files[index].newPath ?? files[index].oldPath!, click: () => onPick(index) },
      h('span', { class: `mark ${status}`, role: 'img', 'aria-label': label, title: label }, mark),
      h('span', { class: 'name' }, name),
      (counts[index] = h('span', { class: 'tree-count' })),
    );
    counts[index].dataset.size = changeCount(files[index]);
    return h('li', {}, links[index]);
  };
  const el = h('nav', { class: 'tree', 'aria-label': 'File thay đổi' }, list(root));

  return {
    el,
    /** Cột phải của mỗi file: số góp ý nếu có, không thì số thay đổi; file đã xem thì mờ đi */
    mark(index: number, viewed: boolean, notes: number) {
      links[index].classList.toggle('is-viewed', viewed);
      const count = counts[index];
      count.classList.toggle('has-notes', notes > 0);
      count.textContent = notes ? `${number(notes)} góp ý` : viewed ? '✓' : count.dataset.size!;
      count.title = notes ? '' : viewed ? 'Đã xem' : 'Số thay đổi';
    },
    setCurrent(index: number) {
      links.forEach((link, i) => link.toggleAttribute('aria-current', i === index));
      keepVisible(el, links[index]);
    },
  };
}
