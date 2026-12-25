import { diffWords, type Span } from '../core/diff';
import type { ExcelDiff, RowPair, SheetDiff } from '../core/types';
import { columnName, type Cell } from '../core/cells';
import type { Body, ViewOptions } from './body';
import { h, number } from './dom';
import { clip, type Anchor, type Notes, type NoteTarget } from './notes';

const ROW_HEIGHT = 28;
const ROW_HEADER_WIDTH = 52;
const CONTEXT = 2;
const OVERSCAN = 12;
const LIST_STEP = 200;

type PaneKind = 'a' | 'b' | 'both';
interface Gap {
  gap: [start: number, end: number];
}
type Line = number | Gap;
interface Position {
  row: number;
  column: number;
}
interface Pane {
  kind: PaneKind;
  scroller: HTMLElement;
  body: HTMLElement;
}

const isNumeric = (cell: Cell | undefined) => cell?.raw !== undefined || /^-?[\d.,]+%?$/.test(cell?.text ?? '');

const cellContent = (cell: Cell | undefined) => clip(cell ? `${cell.raw ?? cell.text}${cell.formula ? ` =${cell.formula}` : ''}` : '');

/** Hai giá trị khác nhau nhưng hiển thị giống nhau (do làm tròn) thì hiện giá trị thật. */
function display(cell: Cell | undefined, other: Cell | undefined): string {
  if (!cell) return '';
  return other && cell.text === other.text && cell.raw !== other.raw ? (cell.raw ?? cell.text) : cell.text;
}

function sheetSummary(s: SheetDiff): string {
  if (s.status !== 'modified') return `${number(s.rows.length)} hàng`;
  const parts: [number, string][] = [
    [s.changedCells, 'ô sửa'],
    [s.addedRows, 'hàng thêm'],
    [s.deletedRows, 'hàng xóa'],
    [s.addedColumns, 'cột thêm'],
    [s.deletedColumns, 'cột xóa'],
  ];
  const text = parts.filter(([n]) => n).map(([n, label]) => `${number(n)} ${label}`);
  if (s.name !== s.oldName) text.push(`đổi tên từ “${s.oldName}”`);
  return text.join(', ');
}

export class ExcelBody implements Body {
  readonly el = h('div', { class: 'excel' });
  readonly estimatedHeight: number;
  private options!: ViewOptions;
  private active = 0;
  private views = new Map<SheetDiff, SheetView>();

  constructor(
    private file: ExcelDiff,
    private path: string,
    private notes: Notes,
  ) {
    const rows = file.additions + file.deletions + 6;
    this.estimatedHeight = file.error || !file.sheets.length ? 54 : 140 + Math.min(rows * ROW_HEIGHT, 480);
  }

  draw(options: ViewOptions) {
    this.options = options;
    const { file } = this;
    if (file.error || !file.sheets.length) {
      this.el.replaceChildren(h('p', { class: 'note' }, file.error ?? 'File không có dữ liệu.'));
      return;
    }
    const tabs = h('div', { class: 'tabs', role: 'group', 'aria-label': 'Sheet' });
    file.sheets.forEach((sheet, i) => {
      const pick = () => {
        this.active = i;
        this.draw(this.options);
        this.el.querySelectorAll<HTMLElement>('.tabs button')[i].focus({ preventScroll: true });
      };
      tabs.append(
        h(
          'button',
          { type: 'button', class: sheet.status, 'aria-pressed': String(i === this.active), click: pick },
          sheet.name,
          sheet.status === 'modified' || sheet.status === 'unchanged' ? null : h('span', { class: 'n' }, sheet.status === 'added' ? 'mới' : 'đã xóa'),
        ),
      );
    });
    const same = file.unchangedSheets;
    if (same.length) tabs.append(h('span', { class: 'muted', title: same.join(', ') }, `${number(same.length)} sheet không đổi`));

    const sheet = file.sheets[this.active];
    let view = this.views.get(sheet);
    if (!view) this.views.set(sheet, (view = new SheetView(sheet, this.path, this.notes)));
    this.el.replaceChildren(tabs, view.el);
    view.draw(options);
  }

  refreshNotes() {
    this.views.get(this.file.sheets[this.active])?.refreshNotes();
  }

  contentAt(target: NoteTarget) {
    if (target.kind !== 'cell') return null;
    const sheet = this.file.sheets.find((s) => s.name === target.sheet);
    const row = sheet?.rows.find((r) => r[target.side]?.index === target.row)?.[target.side];
    return row ? cellContent(row.cells[target.column]) : null;
  }

  reveal(target: NoteTarget) {
    if (target.kind !== 'cell') return;
    const index = this.file.sheets.findIndex((s) => s.name === target.sheet);
    if (index < 0) return;
    this.active = index;
    this.draw(this.options);
    this.views.get(this.file.sheets[index])!.goTo(target);
  }
}

/** Bảng của một sheet. Chỉ dựng các hàng đang nằm trong khung nhìn nên sheet lớn vẫn mượt. */
class SheetView {
  readonly el = h('div');
  private options!: ViewOptions;
  private lines: Line[] = [];
  private opened = new Set<number>();
  private onlyChanges: boolean;
  private stops: Position[];
  private stop = 0;
  private selected: Position | null = null;
  private panes: Pane[] = [];
  private widths: number[] = [];
  private counter = h('span', { class: 'counter' });
  private detail = h('div', { class: 'detail' });

  private noteSlot = h('div', { class: 'cell-note' });
  private listLimit = LIST_STEP;

  constructor(
    private sheet: SheetDiff,
    private path: string,
    private notes: Notes,
  ) {
    // Thêm hoặc xóa cột thì hàng nào cũng liên quan, nên hiện hết
    this.onlyChanges = sheet.status === 'modified' && !sheet.addedColumns && !sheet.deletedColumns;
    this.stops = this.findStops();
    this.selected = this.stops[0] ?? null;
  }

  draw(options: ViewOptions) {
    this.options = options;
    const { sheet } = this;
    if (!sheet.rows.length) {
      const text = sheet.name !== sheet.oldName ? `Sheet ${sheetSummary(sheet)}.` : 'Sheet trống.';
      this.el.replaceChildren(h('p', { class: 'note' }, text));
      return;
    }
    if (this.isList()) {
      this.panes = [];
      this.el.replaceChildren(this.controls(), this.list());
      return;
    }
    const split = sheet.status === 'modified' && options.layout === 'split';
    const kinds: PaneKind[] = split ? ['a', 'b'] : ['both'];
    this.widths = this.measure(!split);
    this.lines = this.buildLines();
    this.panes = kinds.map((kind) => this.createPane(kind));
    this.el.replaceChildren(
      this.controls(),
      this.detail,
      this.noteSlot,
      h(
        'div',
        { class: split ? 'panes split-panes' : 'panes' },
        ...this.panes.map((p) =>
          split ? h('section', {}, h('h4', {}, p.kind === 'a' ? 'Trước' : 'Sau'), p.scroller) : p.scroller,
        ),
      ),
    );
    this.fill();
    this.showDetail();
    this.reveal();
  }

  private isList() {
    return this.options.excelView === 'list' && this.sheet.status === 'modified';
  }

  refreshNotes() {
    if (this.isList()) {
      this.el.querySelector('.change-list')?.replaceWith(this.list());
      return;
    }
    if (!this.panes.length) return;
    this.fill();
    this.showDetail();
  }

  goTo(target: NoteTarget & { kind: 'cell' }) {
    const row = this.sheet.rows.findIndex((r) => r[target.side]?.index === target.row);
    const column = this.sheet.columns.findIndex((c) => c[target.side] === target.column);
    if (row >= 0 && column >= 0) this.openInGrid({ row, column });
  }

  private openInGrid(position: Position) {
    if (this.isList()) this.switchView('grid');
    const gap = this.lines.find((l) => typeof l === 'object' && position.row >= l.gap[0] && position.row < l.gap[1]);
    if (typeof gap === 'object') {
      this.opened.add(gap.gap[0]);
      this.lines = this.buildLines();
    }
    this.select(position);
    this.reveal();
  }

  /** Đổi kiểu xem cho mọi file Excel; ResultView nghe sự kiện này rồi vẽ lại. */
  private switchView(excelView: ViewOptions['excelView']) {
    this.el.dispatchEvent(new CustomEvent('excelview', { bubbles: true, detail: excelView }));
  }

  private anchorOf(position: Position): Anchor {
    const row = this.sheet.rows[position.row];
    const pair = this.sheet.columns[position.column];
    const { a, b } = this.cellsAt(row, position.column);
    const side = row.b && pair.b !== null ? 'b' : 'a';
    const index = row[side]?.index ?? 0;
    const column = pair[side] ?? 0;
    const before = display(a, b);
    const after = display(b, a);
    return {
      file: this.path,
      target: { kind: 'cell', sheet: this.sheet.name, side, row: index, column },
      label: `${this.sheet.name}!${columnName(column)}${index + 1}${side === 'a' ? ' (bản trước)' : ''}`,
      quote: clip(row.changed.includes(position.column) ? `${before || '(trống)'} → ${after || '(trống)'}` : after || before),
      content: cellContent(side === 'a' ? a : b),
    };
  }

  /** Mỗi thay đổi một dòng, để đọc lướt mà không phải dò trong bảng. */
  private list() {
    const { rows, columns } = this.sheet;
    const text = (row: RowPair, column: number) => {
      const { a, b } = this.cellsAt(row, column);
      return (b ?? a)?.text ?? '';
    };
    const wordsOnly = (row: RowPair, column: number) => {
      const { a, b } = this.cellsAt(row, column);
      return isNumeric(b ?? a) ? '' : text(row, column);
    };
    const whole = (row: RowPair) => columns.map((_, c) => text(row, c)).filter(Boolean).join(' | ');
    const firstColumn = (row: RowPair) => Math.max(0, columns.findIndex((_, c) => text(row, c)));

    const items: { position: Position; place: string; context: string; before: Node | string; after: Node | string; state: string }[] = [];
    columns.forEach((pair, column) => {
      if (pair.a !== null && pair.b !== null) return;
      const row = Math.max(0, rows.findIndex((r) => text(r, column)));
      const added = pair.a === null;
      const title = text(rows[row], column);
      items.push({ position: { row, column }, place: `Cột ${columnName((pair.b ?? pair.a)!)}`, context: added ? 'Cột thêm' : 'Cột xóa', before: added ? '' : title, after: added ? title : '', state: added ? 'add' : 'del' });
    });
    rows.forEach((row, index) => {
      if (!row.a || !row.b) {
        const added = !row.a;
        items.push({ position: { row: index, column: firstColumn(row) }, place: `Hàng ${(row.b ?? row.a)!.index + 1}`, context: added ? 'Hàng thêm' : 'Hàng xóa', before: added ? '' : whole(row), after: added ? whole(row) : '', state: added ? 'add' : 'del' });
        return;
      }
      for (const column of row.changed) {
        const { a, b } = this.cellsAt(row, column);
        // Nhận diện hàng bằng một hai ô chữ đầu tiên (mã, tên), cột bằng ô ở hàng tiêu đề
        const names = columns.map((_, c) => (c === column ? '' : wordsOnly(row, c))).filter(Boolean).slice(0, 2);
        const header = index > 0 ? wordsOnly(rows[0], column) : '';
        const value = (cell: Cell | undefined, other: Cell | undefined, side: 'before' | 'after') => {
          if (!cell) return h('span', { class: 'muted' }, '(trống)');
          const sameText = display(cell, other) === (other ? display(other, cell) : null);
          const shown = sameText && cell.formula ? `=${cell.formula}` : display(cell, other);
          if (!other || isNumeric(cell) || isNumeric(other) || sameText) return shown;
          const spans = side === 'before' ? diffWords(shown, display(other, cell), false).before : diffWords(display(other, cell), shown, false).after;
          return h('span', {}, ...spans.map((s) => (s.changed ? h('mark', {}, s.text) : s.text)));
        };
        items.push({
          position: { row: index, column },
          place: columnName(columns[column].b!) + (row.b.index + 1),
          context: [names.join(' · '), header].filter(Boolean).join(' → '),
          before: value(a, b, 'before'),
          after: value(b, a, 'after'),
          state: '',
        });
      }
    });

    const body = h('tbody');
    for (const item of items.slice(0, this.listLimit)) {
      const anchor = this.anchorOf(item.position);
      body.append(
        h('tr', { class: item.state },
          h('th', { scope: 'row' }, h('button', { type: 'button', title: 'Xem trong bảng', click: () => this.openInGrid(item.position) }, item.place)),
          h('td', { class: 'context' }, item.context),
          h('td', { class: 'before' }, item.before),
          h('td', { class: 'after' }, item.after),
          h('td', { class: 'act' }, h('button', { type: 'button', 'aria-label': `Góp ý ${anchor.label}`, click: () => this.notes.open(anchor) }, 'Góp ý')),
        ),
      );
      const box = this.notes.box(this.path, anchor.target);
      if (box) body.append(h('tr', { class: 'note-row' }, h('td', { colspan: 5 }, box)));
    }
    const rest = items.length - this.listLimit;
    const more = () => {
      this.listLimit += LIST_STEP;
      this.refreshNotes();
    };
    return h('div', { class: 'change-list' },
      h('table', {},
        h('thead', {}, h('tr', {}, ...['Vị trí', 'Mục', 'Trước', 'Sau', ''].map((t) => h('th', { scope: 'col' }, t)))),
        body,
      ),
      rest > 0 ? h('p', { class: 'note' }, h('button', { type: 'button', click: more }, `Hiện thêm, còn ${number(rest)} thay đổi`)) : null,
    );
  }

  private controls() {
    const { status } = this.sheet;
    const list = this.isList();
    const views = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Kiểu xem Excel' },
      h('button', { type: 'button', 'aria-pressed': String(!list), click: () => this.switchView('grid') }, 'Bảng'),
      h('button', { type: 'button', 'aria-pressed': String(list), click: () => this.switchView('list') }, 'Danh sách'),
    );
    const only = h('input', { type: 'checkbox' });
    only.checked = this.onlyChanges;
    only.addEventListener('change', () => {
      this.onlyChanges = only.checked;
      this.opened.clear();
      this.lines = this.buildLines();
      this.fill();
      this.reveal();
    });
    const step = (delta: number) => () => {
      this.stop = (this.stop + delta + this.stops.length) % this.stops.length;
      this.select(this.stops[this.stop]);
      this.reveal();
    };
    const single = this.stops.length < 2;
    return h(
      'div',
      { class: 'sheet-bar' },
      h('span', { class: 'sheet-summary' }, sheetSummary(this.sheet)),
      status === 'modified' && !list ? h('label', {}, only, 'Chỉ hàng thay đổi') : null,
      status === 'modified' && !list && this.stops.length
        ? h(
            'div',
            { class: 'stepper' },
            h('button', { type: 'button', 'aria-label': 'Thay đổi phía trên', disabled: single, click: step(-1) }, '↑'),
            this.counter,
            h('button', { type: 'button', 'aria-label': 'Thay đổi phía dưới', disabled: single, click: step(1) }, '↓'),
          )
        : null,
      status === 'modified' ? views : null,
    );
  }

  /** Các điểm dừng của nút ↑ ↓: từng ô sửa, từng cụm hàng thêm/xóa, từng cột thêm/xóa. */
  private findStops(): Position[] {
    const { rows, columns, status } = this.sheet;
    const stops: Position[] = [];
    if (status !== 'modified') return rows.length ? [{ row: 0, column: 0 }] : [];
    columns.forEach((c, column) => {
      if (c.a !== null && c.b !== null) return;
      const row = rows.findIndex((r) => (c.a === null ? r.b?.cells[c.b!] : r.a?.cells[c.a]));
      stops.push({ row: Math.max(0, row), column });
    });
    const side = (r?: RowPair) => (!r ? '' : !r.a ? 'added' : !r.b ? 'deleted' : 'both');
    rows.forEach((r, row) => {
      for (const column of r.changed) stops.push({ row, column });
      if (side(r) !== 'both' && side(r) !== side(rows[row - 1])) {
        const cells = r.a ? columns.map((c) => c.a !== null && r.a!.cells[c.a]) : columns.map((c) => c.b !== null && r.b!.cells[c.b]);
        stops.push({ row, column: Math.max(0, cells.findIndex(Boolean)) });
      }
    });
    return stops;
  }

  private buildLines(): Line[] {
    const { rows } = this.sheet;
    if (!this.onlyChanges) return rows.map((_, i) => i);
    const keep = new Uint8Array(rows.length);
    keep[0] = 1; // hàng đầu thường là tiêu đề cột
    rows.forEach((r, i) => {
      if (r.a && r.b && !r.changed.length) return;
      keep.fill(1, Math.max(0, i - CONTEXT), i + CONTEXT + 1);
    });
    const lines: Line[] = [];
    for (let i = 0; i < rows.length; ) {
      let end = i;
      while (end < rows.length && !keep[end]) end++;
      if (end - i > 1 && !this.opened.has(i)) {
        lines.push({ gap: [i, end] });
        i = end;
      } else {
        end = Math.max(end, i + 1);
        while (i < end) lines.push(i++);
      }
    }
    return lines;
  }

  private cellsAt(row: RowPair, column: number) {
    const pair = this.sheet.columns[column];
    return {
      a: pair.a === null ? undefined : row.a?.cells[pair.a],
      b: pair.b === null ? undefined : row.b?.cells[pair.b],
    };
  }

  /** Độ rộng cột theo nội dung, dùng chung cho hai bảng để các cột thẳng nhau. */
  private measure(merged: boolean): number[] {
    const chars = this.sheet.columns.map(() => 4);
    this.sheet.rows.slice(0, 1000).forEach((row) => {
      chars.forEach((n, column) => {
        const { a, b } = this.cellsAt(row, column);
        const sizes = [a?.text.length ?? 0, b?.text.length ?? 0];
        const both = merged && row.changed.includes(column);
        chars[column] = Math.max(n, both ? sizes[0] + sizes[1] + 2 : Math.max(...sizes));
      });
    });
    return chars.map((n) => Math.min(merged ? 420 : 300, 20 + n * 7.6));
  }

  private createPane(kind: PaneKind): Pane {
    const { columns, status } = this.sheet;
    const body = h('tbody');
    const letters = columns.map((c) => {
      const index = kind === 'a' ? c.a : kind === 'b' ? c.b : (c.b ?? c.a);
      const state = status !== 'modified' ? '' : c.a === null ? (kind === 'a' ? 'void' : 'add') : c.b === null ? (kind === 'b' ? 'void' : 'del') : '';
      return h('th', { scope: 'col', class: state }, index === null ? '' : columnName(index));
    });
    const table = h(
      'table',
      { class: 'grid' },
      h('colgroup', {}, h('col', { style: `width:${ROW_HEADER_WIDTH}px` }), ...this.widths.map((w) => h('col', { style: `width:${w}px` })), h('col')),
      h('thead', {}, h('tr', {}, h('td', { class: 'corner' }), ...letters, h('th', { class: 'rest' }))),
      body,
    );
    table.style.minWidth = `${ROW_HEADER_WIDTH + this.widths.reduce((n, w) => n + w, 0)}px`;
    const label = kind === 'a' ? 'Bảng trước' : kind === 'b' ? 'Bảng sau' : 'Bảng gộp';
    const scroller = h('div', { class: 'grid-scroll', tabindex: 0, role: 'region', 'aria-label': `${label}, sheet ${this.sheet.name}` }, table);
    const pane = { kind, scroller, body };

    scroller.addEventListener(
      'scroll',
      () => {
        for (const other of this.panes) {
          if (other === pane) continue;
          other.scroller.scrollTop = scroller.scrollTop;
          other.scroller.scrollLeft = scroller.scrollLeft;
        }
        this.fill(false);
      },
      { passive: true },
    );
    body.addEventListener('click', (event) => {
      const target = event.target as Element;
      const gap = target.closest<HTMLElement>('[data-gap]');
      if (gap) {
        this.opened.add(Number(gap.dataset.gap));
        this.lines = this.buildLines();
        this.fill();
        return;
      }
      const cell = target.closest<HTMLElement>('td[data-c]');
      if (cell) this.select({ row: Number(cell.parentElement!.dataset.r), column: Number(cell.dataset.c) });
    });
    return pane;
  }

  private from = -1;
  private to = -1;

  /** Dựng các hàng quanh khung nhìn; hai hàng đệm giữ đúng chiều cao cuộn. */
  private fill(force = true) {
    const { scroller } = this.panes[0];
    const first = Math.floor(scroller.scrollTop / ROW_HEIGHT);
    const count = Math.ceil((scroller.clientHeight || 600) / ROW_HEIGHT);
    if (!force && first >= this.from + (this.from ? 2 : 0) && first + count <= this.to - (this.to < this.lines.length ? 2 : 0)) return;
    this.from = Math.max(0, first - OVERSCAN);
    this.to = Math.min(this.lines.length, first + count + OVERSCAN);
    const spacer = (lines: number) =>
      lines > 0 ? [h('tr', { class: 'spacer', style: `height:${lines * ROW_HEIGHT}px` })] : [];
    for (const { kind, body } of this.panes)
      body.replaceChildren(
        ...spacer(this.from),
        ...this.lines.slice(this.from, this.to).map((line) => this.renderLine(line, kind)),
        ...spacer(this.lines.length - this.to),
      );
  }

  private renderLine(line: Line, kind: PaneKind): HTMLElement {
    const { rows, columns, status } = this.sheet;
    const noted = this.notes.anchorsIn(this.path).length > 0;
    if (typeof line === 'object') {
      const [start, end] = line.gap;
      return h(
        'tr',
        { class: 'grid-gap' },
        h('td', { colspan: columns.length + 2 }, h('button', { type: 'button', 'data-gap': start }, `Hiện ${number(end - start)} hàng không đổi`)),
      );
    }
    const row = rows[line];
    const own = kind === 'a' ? row.a : kind === 'b' ? row.b : (row.b ?? row.a);
    const rowState = status !== 'modified' ? '' : !row.a ? 'add' : !row.b ? 'del' : '';
    const tr = h('tr', { 'data-r': line, class: own ? rowState : 'void' }, h('th', { scope: 'row' }, own ? String(own.index + 1) : ''));
    columns.forEach((pair, column) => {
      const { a, b } = this.cellsAt(row, column);
      const changed = row.changed.includes(column);
      const missing = own && ((kind === 'a' && pair.a === null) || (kind === 'b' && pair.b === null));
      const columnState = status !== 'modified' || rowState ? '' : pair.a === null ? 'add' : pair.b === null ? 'del' : '';
      const td = h('td', { 'data-c': column });
      if (missing) td.className = 'void';
      else if (kind === 'both' && changed) {
        td.className = 'changed';
        if (a) td.append(h('del', {}, display(a, b)));
        if (a && b) td.append(' ');
        if (b) td.append(h('ins', {}, display(b, a)));
      } else {
        const cell = kind === 'a' ? a : kind === 'b' ? b : (b ?? a);
        td.className = changed ? `changed ${kind === 'a' ? 'del' : 'add'}` : columnState;
        td.textContent = display(cell, changed ? (kind === 'a' ? b : a) : undefined);
        if (isNumeric(cell)) td.classList.add('num');
      }
      if (noted && own && this.notes.has(this.path, this.anchorOf({ row: line, column }).target)) td.classList.add('noted');
      if (this.selected?.row === line && this.selected.column === column) td.classList.add('selected');
      tr.append(td);
    });
    tr.append(h('td', { class: 'rest' }));
    return tr;
  }

  private select(position: Position) {
    this.selected = position;
    const stop = this.stops.findIndex((s) => s.row === position.row && s.column === position.column);
    if (stop >= 0) this.stop = stop;
    this.fill();
    this.showDetail();
  }

  /** Cuộn trong bảng (không cuộn trang) tới ô đang chọn. */
  private reveal() {
    if (!this.selected) return;
    const { row, column } = this.selected;
    const line = this.lines.findIndex((l) => (typeof l === 'object' ? row >= l.gap[0] && row < l.gap[1] : l === row));
    const { scroller } = this.panes[0];
    const top = line * ROW_HEIGHT;
    const view = scroller.clientHeight - 2 * ROW_HEIGHT;
    if (top < scroller.scrollTop || top > scroller.scrollTop + view) scroller.scrollTop = Math.max(0, top - view / 2);
    const left = this.widths.slice(0, column).reduce((n, w) => n + w, 0);
    const room = scroller.clientWidth - ROW_HEADER_WIDTH;
    // Cuộn ngang ít nhất có thể để còn thấy các cột mã, tên ở bên trái
    if (left < scroller.scrollLeft) scroller.scrollLeft = left;
    else if (left + this.widths[column] > scroller.scrollLeft + room)
      scroller.scrollLeft = Math.min(left, left + this.widths[column] - room);
    for (const pane of this.panes) {
      pane.scroller.scrollTop = scroller.scrollTop;
      pane.scroller.scrollLeft = scroller.scrollLeft;
    }
    this.fill(false);
  }

  /** Thanh chi tiết: giá trị và công thức đầy đủ của ô đang chọn ở hai bản. */
  private showDetail() {
    this.counter.textContent = `${number(this.stop + 1)}/${number(this.stops.length)} thay đổi`;
    if (!this.selected) return this.detail.replaceChildren();
    const anchor = this.anchorOf(this.selected);
    const box = this.notes.box(this.path, anchor.target);
    this.noteSlot.replaceChildren(...(box ? [box] : []));
    const { row, column } = this.selected;
    const pair = this.sheet.rows[row];
    const columns = this.sheet.columns[column];
    const { a, b } = this.cellsAt(pair, column);
    const address = (r: { index: number } | null, c: number | null) => (r && c !== null ? columnName(c) + (r.index + 1) : null);
    const from = address(pair.a, columns.a);
    const to = address(pair.b, columns.b);

    const words = diffWords(display(a, b), display(b, a), this.options.ignoreWhitespace);
    const formulas = diffWords(a?.formula ?? '', b?.formula ?? '', this.options.ignoreWhitespace);
    const line = (label: string, state: string, exists: boolean, cell: Cell | undefined, value: Span[], formula: Span[]) => {
      const spans = (list: Span[], mark: boolean) => list.map((s) => (mark && s.changed ? h('mark', {}, s.text) : s.text));
      const both = Boolean(a && b);
      // Tô lẻ từng cụm chữ số của một con số thì khó đọc
      const words = both && !isNumeric(a) && !isNumeric(b);
      return h(
        'div',
        { class: `detail-line ${state}` },
        h('b', {}, label),
        !exists || !cell
          ? h('span', { class: 'muted' }, exists ? '(trống)' : '(không có)')
          : h('span', { class: 'value' }, ...spans(value, words), cell.formula ? h('code', {}, '=', ...spans(formula, both)) : null),
      );
    };
    const same = pair.a && pair.b && columns.a !== null && columns.b !== null && !pair.changed.includes(column);
    this.detail.replaceChildren(...[
      h('span', { class: 'address' }, from && to && from !== to ? `${from} → ${to}` : (to ?? from ?? '')),
      h(
        'div',
        { class: 'detail-lines' },
        ...(same
          ? [line('Không đổi', '', true, b, [{ text: b?.text ?? '', changed: false }], [{ text: b?.formula ?? '', changed: false }])]
          : [line('Trước', 'del', Boolean(from), a, words.before, formulas.before), line('Sau', 'add', Boolean(to), b, words.after, formulas.after)]),
      ),
      box ? null : h('button', { type: 'button', class: 'comment', click: () => this.notes.open(anchor) }, 'Góp ý ô này'),
    ].filter((x) => x !== null));
  }
}
