import type { SideReport, Source } from '../core/types';
import { h, number } from './dom';
import { fromDrop, fromFilePicker, fromFolderPicker, type Ingested } from './ingest';

const KIND = { zip: 'zip', folder: 'folder', file: 'file' };

/** Ô nhận Nguồn của một Bản. */
export class Side {
  sources: Source[] = [];
  private notices: string[] = [];
  private report: SideReport | null = null;
  private busy = false;

  constructor(
    private el: HTMLElement,
    private title: string,
    private onChange: () => void,
  ) {
    let depth = 0;
    const highlight = (on: boolean) => el.classList.toggle('over', on);
    el.addEventListener('dragenter', () => highlight(++depth > 0));
    el.addEventListener('dragleave', () => highlight(--depth > 0));
    el.addEventListener('drop', (event) => {
      depth = 0;
      highlight(false);
      if (event.dataTransfer) void this.add(fromDrop(event.dataTransfer));
    });
    this.render();
  }

  restore(sources: Source[]) {
    this.sources = sources;
    this.render();
  }

  setReport(report: SideReport | null) {
    this.report = report;
    this.render();
  }

  private async add(pending: Promise<Ingested>) {
    this.busy = true;
    this.render();
    try {
      const { sources, notices } = await pending;
      this.sources = [...this.sources, ...sources];
      this.notices = notices;
    } catch {
      this.notices = ['Không đọc được file vừa chọn. File có thể đã bị xóa hoặc không có quyền đọc.'];
    }
    this.busy = false;
    this.changed();
  }

  private changed() {
    this.report = null;
    this.render();
    this.onChange();
  }

  private picker(label: string, folder: boolean) {
    const input = h('input', {
      type: 'file',
      hidden: true,
      multiple: true,
      webkitdirectory: folder,
      accept: folder ? undefined : '.md,.markdown,.xlsx,.xlsm,.xlsb,.xls,.zip',
    });
    input.addEventListener('change', () => {
      if (input.files) void this.add(folder ? fromFolderPicker(input.files) : fromFilePicker(input.files));
    });
    return [h('button', { type: 'button', click: () => input.click(), disabled: this.busy }, label), input];
  }

  private render() {
    const { report } = this;
    const list = h('ul', { class: 'sources' });
    for (const source of this.sources) {
      const remove = () => {
        this.sources = this.sources.filter((s) => s !== source);
        this.notices = [];
        this.changed();
      };
      list.append(
        h(
          'li',
          {},
          h('span', { class: 'kind' }, KIND[source.kind]),
          h('span', { class: 'name', title: source.name }, source.name),
          h('button', { type: 'button', class: 'remove', 'aria-label': `Bỏ ${source.name}`, click: remove }, '×'),
        ),
      );
    }
    const count = report && `${number(report.fileCount)} file` + (report.skipped ? `, bỏ qua ${number(report.skipped)} file khác` : '');
    this.el.replaceChildren(
      h('div', { class: 'side-head' }, h('h2', {}, this.title), h('span', { class: 'count' }, this.busy ? 'Đang đọc…' : count || '')),
      this.sources.length ? list : h('p', { class: 'hint' }, 'Thả file Excel, markdown, zip hoặc folder vào đây'),
      h('div', { class: 'pick' }, ...this.picker('Chọn file', false), ...this.picker('Chọn folder', true)),
      ...(report?.errors ?? []).map((m) => h('p', { class: 'error', role: 'alert' }, m)),
      ...[...this.notices, ...(report?.warnings ?? [])].map((m) => h('p', { class: 'warning' }, m)),
    );
  }
}
