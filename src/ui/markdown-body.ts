import { alignLines, diffWords, type Span } from '../core/diff';
import type { Block, MarkdownDiff } from '../core/types';
import type { Body, Layout, ViewOptions } from './body';
import { h, number } from './dom';
import { clip, type Notes, type NoteTarget } from './notes';

const CONTEXT = 3;
const EXPAND_STEP = 20;
const LARGE_DIFF = 3000;

interface Row {
  a?: number;
  b?: number;
  aSpans?: Span[];
  bSpans?: Span[];
}

/** Các hàng của một đoạn thay đổi; dòng được sửa nằm cùng hàng với dòng cũ của nó. */
function changeRows(file: MarkdownDiff, block: Block, ignoreWhitespace: boolean): Row[] {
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

/** Tiêu đề markdown theo thứ tự dòng, bỏ qua dấu # nằm trong khối code. */
function findHeadings(lines: string[]) {
  const headings: { line: number; text: string }[] = [];
  let fence = '';
  lines.forEach((text, line) => {
    const mark = /^\s{0,3}(`{3,}|~{3,})/.exec(text)?.[1];
    if (fence) {
      if (mark?.startsWith(fence)) fence = '';
    } else if (mark) fence = mark;
    else {
      const title = /^#{1,6}\s+(.+?)\s*#*$/.exec(text)?.[1];
      if (title) headings.push({ line, text: title });
    }
  });
  return headings;
}

export class MarkdownBody implements Body {
  readonly el = h('div');
  readonly estimatedHeight: number;
  private options!: ViewOptions;
  private forced = false;
  /** Số dòng ngữ cảnh đang hiện ở đầu và cuối mỗi block không đổi */
  private shown = new Map<Block, { head: number; tail: number }>();

  private headings: ReturnType<typeof findHeadings>;

  constructor(
    private file: MarkdownDiff,
    private path: string,
    private notes: Notes,
  ) {
    this.headings = findHeadings(file.after.lines);
    this.el.addEventListener('click', (event) => {
      const cell = (event.target as Element).closest<HTMLElement>('td.num[data-line]');
      if (!cell) return;
      const side = cell.dataset.side as 'a' | 'b';
      const line = Number(cell.dataset.line) - 1;
      notes.open({
        file: path,
        target: { kind: 'line', side, line },
        label: `Dòng ${line + 1}${side === 'a' ? ' (bản trước)' : ''}`,
        quote: clip(this.lineText(side, line) ?? ''),
        content: clip(this.lineText(side, line) ?? ''),
      });
    });
    // Mỗi file chỉ chiếm một điểm dừng Tab; mũi tên lên xuống đi giữa các dòng, Enter để góp ý
    this.el.addEventListener('keydown', (event) => {
      const cell = (event.target as Element).closest<HTMLElement>('td.num[data-line]');
      if (!cell) return;
      if (event.key === 'Enter' || event.key === ' ') cell.click();
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const cells = [...this.el.querySelectorAll<HTMLElement>(`td.num[data-side="${cell.dataset.side}"][data-line]`)];
        const next = cells[cells.indexOf(cell) + (event.key === 'ArrowDown' ? 1 : -1)];
        if (!next) return;
        cell.tabIndex = -1;
        this.focusable(next).focus();
      } else return;
      event.preventDefault();
    });
    this.estimatedHeight = Math.min(file.additions + file.deletions + 2 * CONTEXT, LARGE_DIFF) * 22;
    file.blocks.forEach((block, i) => {
      if (block.equal)
        this.shown.set(block, { head: i === 0 ? 0 : CONTEXT, tail: i === file.blocks.length - 1 ? 0 : CONTEXT });
    });
  }

  draw(options: ViewOptions) {
    this.options = options;
    this.redraw();
  }

  private focusable(cell: HTMLElement) {
    cell.tabIndex = 0;
    cell.setAttribute('role', 'button');
    cell.setAttribute('aria-label', `Góp ý dòng ${cell.dataset.line}`);
    return cell;
  }

  private lineText(side: 'a' | 'b', line: number): string | undefined {
    return (side === 'a' ? this.file.before : this.file.after).lines[line];
  }

  contentAt(target: NoteTarget) {
    const text = target.kind === 'line' ? this.lineText(target.side, target.line) : undefined;
    return text === undefined ? null : clip(text);
  }

  refreshNotes() {
    for (const row of this.el.querySelectorAll('.note-row')) row.remove();
    for (const { target } of this.notes.anchorsIn(this.path)) {
      if (target.kind !== 'line') continue;
      const box = this.notes.box(this.path, target);
      const row = this.rowOf(target.side, target.line);
      if (box) row?.after(h('tr', { class: 'note-row' }, h('td', { colspan: 4 }, box)));
    }
  }

  reveal(target: NoteTarget) {
    if (target.kind !== 'line') return;
    const { side, line } = target;
    if (!this.rowOf(side, line)) {
      const block = this.file.blocks.find((b) => line >= b[`${side}0`] && line < b[`${side}1`]);
      if (block?.equal) this.shown.set(block, { head: block.a1 - block.a0, tail: 0 });
      this.forced = true;
      this.redraw();
    }
    this.rowOf(side, line)?.scrollIntoView({ block: 'center' });
  }

  private rowOf(side: string, line: number) {
    return this.el.querySelector(`td.num[data-side="${side}"][data-line="${line + 1}"]`)?.closest('tr');
  }

  private redraw() {
    const { file } = this;
    const changed = file.additions + file.deletions;
    if (changed > LARGE_DIFF && !this.forced) {
      const show = () => {
        this.forced = true;
        this.redraw();
      };
      this.el.replaceChildren(
        h('p', { class: 'note' }, `Thay đổi lớn: ${number(changed)} dòng. `, h('button', { type: 'button', click: show }, 'Hiện diff')),
      );
      return;
    }
    if (!changed) {
      this.el.replaceChildren(h('p', { class: 'note' }, 'File rỗng.'));
      return;
    }
    const oneSided = file.status === 'added' || file.status === 'deleted';
    const layout = oneSided ? 'unified' : this.options.layout;
    const table = this.table(layout);
    this.el.replaceChildren(
      ...(file.approximate ? [h('p', { class: 'note' }, 'File khác biệt quá nhiều nên phần giữa được hiện như thay toàn bộ.')] : []),
      table,
    );
    const first = this.el.querySelector<HTMLElement>('td.num.add[data-line]') ?? this.el.querySelector<HTMLElement>('td.num.del[data-line]');
    if (first) this.focusable(first);
    this.refreshNotes();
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
      this.redraw();
      const next = this.el.querySelector<HTMLElement>(`[data-gap="${index}"] button`);
      next?.focus({ preventScroll: true });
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
        this.section(block),
      ),
    );
  }

  /** Tên mục chứa thay đổi kế tiếp sau đoạn bị ẩn, để biết đang đọc phần nào. */
  private section(block: Block) {
    const next = this.file.blocks[this.file.blocks.indexOf(block) + 1];
    if (!next) return null;
    // Chính dòng tiêu đề được thêm hoặc sửa thì tính là mục mới
    const at = next.b1 > next.b0 ? next.b0 : next.b0 - 1;
    const heading = this.headings.findLast((x) => x.line <= at);
    return heading ? h('span', { class: 'section' }, `Mục: ${heading.text}`) : null;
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

  private num(kind: string, side: 'a' | 'b', line: number | undefined) {
    return h('td', { class: `num ${kind}`, 'data-side': side, title: line === undefined ? undefined : 'Bấm để góp ý dòng này', 'data-line': line === undefined ? undefined : line + 1 });
  }

  private splitRow({ a, b, aSpans, bSpans }: Row, equal = false) {
    const del = equal || a === undefined ? '' : 'del';
    const add = equal || b === undefined ? '' : 'add';
    return h('tr', {}, this.num(del, 'a', a), this.code(del, 'a', a, aSpans), this.num(add, 'b', b), this.code(add, 'b', b, bSpans));
  }

  private unifiedRow(kind: string, a?: number, b?: number, spans?: Span[]) {
    const code = b === undefined ? this.code(kind, 'a', a, spans) : this.code(kind, 'b', b, spans);
    return h('tr', {}, this.num(kind, 'a', a), this.num(kind, 'b', b), code);
  }
}
