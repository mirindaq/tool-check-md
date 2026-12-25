import type { ExcelDiff, FileDiff, MarkdownDiff } from '../core/types';
import type { Body, ViewOptions } from './body';
import { h, number } from './dom';
import { ExcelBody } from './excel-body';
import { MarkdownBody } from './markdown-body';
import type { Notes, NoteTarget } from './notes';

export const STATUS = {
  added: { label: 'Thêm', mark: '+' },
  modified: { label: 'Sửa', mark: '•' },
  deleted: { label: 'Xóa', mark: '−' },
};

export const pathOf = (file: FileDiff) => file.newPath ?? file.oldPath!;

function excelStat(file: ExcelDiff): string {
  const sum = (key: 'changedCells' | 'addedRows' | 'deletedRows' | 'addedColumns' | 'deletedColumns') =>
    file.sheets.reduce((n, s) => n + s[key], 0);
  const parts: [number, string][] = [
    [sum('changedCells'), 'ô sửa'],
    [sum('addedRows'), 'hàng thêm'],
    [sum('deletedRows'), 'hàng xóa'],
    [sum('addedColumns') + sum('deletedColumns'), 'cột thêm/xóa'],
  ];
  return parts.filter(([n]) => n).map(([n, label]) => `${number(n)} ${label}`).join(', ');
}

function lineStat({ additions, deletions }: MarkdownDiff): string {
  const parts: [number, string][] = [[additions, 'dòng thêm'], [deletions, 'dòng bỏ']];
  return parts.filter(([n]) => n).map(([n, label]) => `${number(n)} ${label}`).join(', ');
}

const NEXT = 'Đã xem, sang file kế';

export class FileView {
  readonly el: HTMLElement;
  readonly path: string;
  private body = h('div', { class: 'file-body' });
  private fileNote = h('div', { class: 'file-note' });
  private toggle: HTMLButtonElement;
  private viewedBox = h('input', { type: 'checkbox' });
  private viewedText = h('span', {}, NEXT);
  private rendered = false;
  private open = true;
  private content: Body;

  constructor(
    readonly file: FileDiff,
    private options: ViewOptions,
    private notes: Notes,
    onViewed: (view: FileView, viewed: boolean) => void,
  ) {
    const path = (this.path = pathOf(file));
    this.content = file.kind === 'excel' ? new ExcelBody(file, path, notes) : new MarkdownBody(file, path, notes);
    const status = STATUS[file.status];
    const moved = file.status === 'modified' && file.oldPath !== file.newPath;
    this.toggle = h('button', { type: 'button', class: 'toggle', 'aria-expanded': 'true', 'aria-label': `Gập hoặc mở ${path}`, click: () => this.setOpen(!this.open) });
    this.viewedBox.addEventListener('change', () => onViewed(this, this.viewedBox.checked));
    const comment = () => {
      this.setOpen(true);
      notes.open({ file: path, target: { kind: 'file' }, label: 'Cả file', quote: '', content: '' });
    };
    const stat =
      file.kind === 'excel'
        ? h('span', { class: 'stat muted' }, excelStat(file))
        : h('span', { class: 'stat muted' }, lineStat(file));
    this.el = h(
      'article',
      { class: 'file', 'aria-label': path },
      h(
        'header',
        {},
        this.toggle,
        h('span', { class: `badge ${file.status}` }, status.label),
        h('h3', { title: moved ? `Bản trước: ${file.oldPath}` : undefined }, path),
        stat,
        h('button', { type: 'button', class: 'comment', click: comment }, 'Góp ý cả file'),
        h('label', { class: 'viewed' }, this.viewedBox, this.viewedText),
      ),
      this.fileNote,
      this.body,
    );
    this.body.style.minHeight = `${this.content.estimatedHeight}px`;
  }

  setOpen(open: boolean) {
    this.open = open;
    this.toggle.setAttribute('aria-expanded', String(open));
    this.body.hidden = !open;
    if (open) this.render();
  }

  /** Chỉ dựng bảng khi file sắp cuộn tới; gọi nhiều lần không sao. */
  render() {
    if (this.rendered || !this.open || !this.el.isConnected) return;
    this.rendered = true;
    this.draw();
  }

  setViewed(viewed: boolean) {
    this.viewedBox.checked = viewed;
    this.viewedText.textContent = viewed ? 'Đã xem' : NEXT;
    this.el.classList.toggle('is-viewed', viewed);
    this.setOpen(!viewed);
  }

  update(options: ViewOptions) {
    this.options = options;
    if (this.rendered) this.draw();
  }

  refreshNotes() {
    this.drawFileNote();
    if (this.rendered) this.content.refreshNotes();
  }

  contentAt(target: NoteTarget): string | null {
    return target.kind === 'file' ? '' : this.content.contentAt(target);
  }

  reveal(target: NoteTarget) {
    this.setOpen(true);
    this.el.scrollIntoView();
    if (target.kind !== 'file') this.content.reveal(target);
  }

  private drawFileNote() {
    const box = this.notes.box(this.path, { kind: 'file' });
    this.fileNote.replaceChildren(...(box ? [box] : []));
  }

  private draw() {
    this.body.style.minHeight = '';
    if (!this.content.el.isConnected) this.body.replaceChildren(this.content.el);
    this.content.draw(this.options);
  }
}
