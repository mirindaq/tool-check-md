import { alignLines, diffWords, type Span } from '../core/diff';
import type { Block, FileDiff } from '../core/types';
import { h, number } from './dom';

export type Layout = 'split' | 'unified';
export interface ViewOptions {
  layout: Layout;
  ignoreWhitespace: boolean;
}

const CONTEXT = 3;
const EXPAND_STEP = 20;
const LARGE_DIFF = 3000;

export const STATUS = {
  added: { label: 'Thêm', mark: '+' },
  modified: { label: 'Sửa', mark: '•' },
  deleted: { label: 'Xóa', mark: '−' },
  renamed: { label: 'Đổi tên', mark: '→' },
};

interface Row {
  a?: number;
  b?: number;
  aSpans?: Span[];
  bSpans?: Span[];
}

/** Các hàng của một đoạn thay đổi; dòng được sửa nằm cùng hàng với dòng cũ của nó. */
function changeRows(file: FileDiff, block: Block, ignoreWhitespace: boolean): Row[] {
  const a = file.before.lines.slice(block.a0, block.a1);
  const b = file.after.lines.slice(block.b0, block.b1);
  const rows: Row[] = [];
  let i = 0;
  let j = 0;
  const fill = (toA: number, toB: number) => {
    while (i < toA || j < toB)
      rows.push({ a: i < toA ? block.a0 + i++ : undefined, b: j < toB ? block.b0 + j++ : undefined });
  };
  for (const [x, y] of alignLines(a, b)) {
    fill(x, y);
    const words = diffWords(a[x], b[y], ignoreWhitespace);
    rows.push({ a: block.a0 + i++, b: block.b0 + j++, aSpans: words.before, bSpans: words.after });
  }
  fill(a.length, b.length);
  return rows;
}

export class FileView {
  readonly el: HTMLElement;
  private body = h('div', { class: 'file-body' });
  private toggle: HTMLButtonElement;
  private rendered = false;
  private open = true;
  private forced = false;
  /** Số dòng ngữ cảnh đang hiện ở đầu và cuối mỗi block không đổi */
  private shown = new Map<Block, { head: number; tail: number }>();

  constructor(
    readonly file: FileDiff,
    private options: ViewOptions,
  ) {
    const status = STATUS[file.status];
    const path = file.newPath ?? file.oldPath!;
    this.toggle = h('button', { type: 'button', class: 'toggle', 'aria-expanded': 'true', 'aria-label': `Gập hoặc mở ${path}`, click: () => this.setOpen(!this.open) });
    this.el = h(
      'article',
      { class: 'file', 'aria-label': path },
      h(
        'header',
        {},
        this.toggle,
        h('span', { class: `badge ${file.status}` }, status.label),
        h('h3', {}, file.status === 'renamed' ? `${file.oldPath} → ${file.newPath}` : path),
        h('span', { class: 'stat' }, h('span', { class: 'plus' }, `+${number(file.additions)}`), ' ', h('span', { class: 'minus' }, `−${number(file.deletions)}`)),
      ),
      this.body,
    );
    file.blocks.forEach((block, i) => {
      if (block.equal)
        this.shown.set(block, { head: i === 0 ? 0 : CONTEXT, tail: i === file.blocks.length - 1 ? 0 : CONTEXT });
    });
    this.reserveHeight();
  }

  setOpen(open: boolean) {
    this.open = open;
    this.toggle.setAttribute('aria-expanded', String(open));
    this.body.hidden = !open;
    if (open) this.render();
  }

  /** Chỉ dựng bảng khi file sắp cuộn tới; gọi nhiều lần không sao. */
  render() {
    if (this.rendered || !this.open) return;
    this.rendered = true;
    this.draw();
  }

  update(options: ViewOptions) {
    this.options = options;
    if (this.rendered) this.draw();
  }

  private reserveHeight() {
    const changed = Math.max(1, this.file.additions + this.file.deletions);
    this.body.style.minHeight = `${Math.min(changed + 2 * CONTEXT, LARGE_DIFF) * 22}px`;
  }

  private draw() {
    const { file } = this;
    this.body.style.minHeight = '';
    const changed = file.additions + file.deletions;
    if (changed > LARGE_DIFF && !this.forced) {
      const show = () => {
        this.forced = true;
        this.draw();
      };
      this.body.replaceChildren(
        h('p', { class: 'note' }, `Thay đổi lớn: ${number(changed)} dòng. `, h('button', { type: 'button', click: show }, 'Hiện diff')),
      );
      return;
    }
    if (!changed) {
      const message = file.status === 'renamed' ? 'Chỉ đổi đường dẫn, nội dung giữ nguyên.' : 'File rỗng.';
      this.body.replaceChildren(h('p', { class: 'note' }, message));
      return;
    }
    const oneSided = file.status === 'added' || file.status === 'deleted';
    const layout = oneSided ? 'unified' : this.options.layout;
    const table = this.table(layout);
    this.body.replaceChildren(
      ...(file.approximate ? [h('p', { class: 'note' }, 'File khác biệt quá nhiều nên phần giữa được hiện như thay toàn bộ.')] : []),
      table,
    );
  }

  private table(layout: Layout) {
    const split = layout === 'split';
    const body = h('tbody');
    for (const block of this.file.blocks) {
      if (block.equal) this.equalRows(body, block, split);
      else {
        const rows = changeRows(this.file, block, this.options.ignoreWhitespace);
        if (split) for (const row of rows) body.append(this.splitRow(row));
        else {
          for (const row of rows) if (row.a !== undefined) body.append(this.unifiedRow('del', row.a, undefined, row.aSpans));
          for (const row of rows) if (row.b !== undefined) body.append(this.unifiedRow('add', undefined, row.b, row.bSpans));
        }
      }
    }
    const cols = split ? ['num', 'code', 'num', 'code'] : ['num', 'num', 'code'];
    const table = h('table', { class: layout }, h('colgroup', {}, ...cols.map((c) => h('col', { class: c }))), body);
    // Hai cột: chỉ cho bôi đen trong cột bắt đầu kéo, để copy không lẫn cột kia
    if (split)
      table.addEventListener('mousedown', (event) => {
        const side = (event.target as Element).closest<HTMLElement>('[data-side]')?.dataset.side;
        if (side) table.dataset.select = side;
      });
    return table;
  }

  private equalRows(body: HTMLElement, block: Block, split: boolean) {
    const total = block.a1 - block.a0;
    const { head, tail } = this.shown.get(block)!;
    const hidden = total - head - tail;
    const line = (i: number) => {
      const a = block.a0 + i;
      const b = block.b0 + i;
      body.append(split ? this.splitRow({ a, b }, true) : this.unifiedRow('', a, b));
    };
    if (hidden <= 0) {
      for (let i = 0; i < total; i++) line(i);
      return;
    }
    for (let i = 0; i < head; i++) line(i);
    body.append(this.gapRow(block, hidden, split));
    for (let i = total - tail; i < total; i++) line(i);
  }

  private gapRow(block: Block, hidden: number, split: boolean) {
    const { blocks } = this.file;
    const index = blocks.indexOf(block);
    const expand = (head: number, tail: number) => () => {
      const shown = this.shown.get(block)!;
      shown.head += head;
      shown.tail += tail;
      this.draw();
      const next = this.body.querySelector<HTMLElement>(`[data-gap="${index}"] button`);
      (next ?? this.toggle).focus({ preventScroll: true });
    };
    const button = (label: string, head: number, tail: number) =>
      h('button', { type: 'button', click: expand(head, tail) }, label);
    const many = hidden > EXPAND_STEP;
    return h(
      'tr',
      { class: 'gap', 'data-gap': index },
      h(
        'td',
        { colspan: split ? 4 : 3 },
        many && index > 0 ? button(`↓ ${EXPAND_STEP} dòng`, EXPAND_STEP, 0) : null,
        many && index < blocks.length - 1 ? button(`↑ ${EXPAND_STEP} dòng`, 0, EXPAND_STEP) : null,
        button(`Hiện ${number(hidden)} dòng không đổi`, hidden, 0),
      ),
    );
  }

  private code(kind: string, side: 'a' | 'b', line: number | undefined, spans?: Span[]) {
    if (line === undefined) return h('td', { class: 'code empty', 'data-side': side });
    const source = side === 'a' ? this.file.before : this.file.after;
    const cell = h('td', { class: `code ${kind}`, 'data-side': side });
    if (spans) for (const { text, changed } of spans) cell.append(changed ? h('mark', {}, text) : text);
    else cell.append(source.lines[line]);
    if (!source.finalNewline && line === source.lines.length - 1)
      cell.append(h('span', { class: 'eof' }, 'không xuống dòng ở cuối file'));
    return cell;
  }

  private num(kind: string, line: number | undefined) {
    return h('td', { class: `num ${kind}`, 'data-line': line === undefined ? undefined : line + 1 });
  }

  private splitRow({ a, b, aSpans, bSpans }: Row, equal = false) {
    const del = equal || a === undefined ? '' : 'del';
    const add = equal || b === undefined ? '' : 'add';
    return h('tr', {}, this.num(del, a), this.code(del, 'a', a, aSpans), this.num(add, b), this.code(add, 'b', b, bSpans));
  }

  private unifiedRow(kind: string, a?: number, b?: number, spans?: Span[]) {
    const code = b === undefined ? this.code(kind, 'a', a, spans) : this.code(kind, 'b', b, spans);
    return h('tr', {}, this.num(kind, a), this.num(kind, b), code);
  }
}
