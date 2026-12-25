import { groupDocuments, type DocumentGroup } from '../core/documents';
import type { Comparison, Preview, Side, Status } from '../core/types';
import type { ViewOptions } from './body';
import { h, number } from './dom';
import { FileView, STATUS } from './file-view';
import { Notes, type Anchor, type Note } from './notes';
import { renderDocuments } from './document-list';
import { openReader } from './reader';
import { renderTree, type FileNav } from './tree';

/** File sửa cần đọc kỹ nhất nên đứng trước, file xóa xuống cuối. */
const REVIEW_ORDER: Status[] = ['modified', 'added', 'deleted'];
const GROUP_TITLE: Record<Status, string> = { modified: 'File sửa', added: 'File mới', deleted: 'File bị xóa' };

const NAV_VIEWS = { folder: 'Theo folder', document: 'Theo tài liệu' };
type NavView = keyof typeof NAV_VIEWS;

/** Phần trạng thái duyệt được giữ qua lần tải lại trang. */
export interface ReviewState {
  hidden: Status[];
  query: string;
  viewed: string[];
  current: string | null;
  notes: Note[];
  panelOpen: boolean;
  navView: NavView;
}

/** Kết quả so sánh: cây file, nội dung thay đổi và danh sách góp ý. */
export class ResultView {
  /** Mọi file thay đổi theo thứ tự duyệt, kể cả file đang bị lọc */
  private all: FileView[] = [];
  /** Các file qua được bộ lọc */
  private views: FileView[] = [];
  /** Giữ nguyên qua các lần so sánh */
  private hidden = new Set<Status>();
  private query = '';
  private viewed = new Set<string>();
  private panelOpen = false;
  private navView: NavView = 'folder';
  private documents: DocumentGroup[] = [];
  private options: ViewOptions | null = null;
  private notes = new Notes();
  /** File cần quay lại sau khi mở lại phiên */
  private returnTo: string | null = null;
  /** File hiện tại. `pinned`: vừa chuyển tới bằng phím hoặc nút, giữ nguyên tới khi người dùng tự cuộn,
   *  vì trang ngắn không cuộn được file cuối lên đầu nên không suy ra từ vị trí cuộn được. */
  private current = 0;
  private pinned = false;
  private cleanup = new AbortController();
  private observer: IntersectionObserver | null = null;
  private tree: FileNav | null = null;

  private toolbar = h('div', { class: 'toolbar' });
  private columns = h('div', { class: 'columns' });
  private treeSlot = h('div', { class: 'tree-slot' });
  private filterNote = h('p', { class: 'filter-note' });
  private fileList = h('div', { class: 'files' });
  private panel = h('aside', { class: 'notes-panel', 'aria-label': 'Danh sách góp ý' });
  private progress = h('span', { class: 'progress' });
  private panelButton = h('button', { type: 'button', click: () => this.togglePanel() });
  private endNote = h('div', { class: 'end-note' });
  private reader: HTMLDialogElement | null = null;
  onState: () => void = () => {};
  /** Cần nội dung của một file không đổi; kết quả trả về qua `read` */
  onRead: (side: Side, path: string) => void = () => {};

  constructor(private el: HTMLElement) {
    this.notes.onChange = (file) => {
      this.keepPlace(() => this.all.find((v) => v.path === file)?.refreshNotes());
      this.drawProgress();
      this.onState();
    };
    this.notes.onDraft = () => this.onState();
    this.notes.contentAt = (file, target) => this.all.find((v) => v.path === file)?.contentAt(target) ?? null;
    this.notes.onJump = (anchor) => this.jumpTo(anchor);
    el.addEventListener('excelview', (event) => {
      this.options!.excelView = (event as CustomEvent<ViewOptions['excelView']>).detail;
      this.setOptions(this.options!);
      this.onState();
    });
    addEventListener('keydown', (event) => this.onKey(event));
  }

  exportState(): ReviewState {
    return {
      hidden: [...this.hidden],
      query: this.query,
      viewed: [...this.viewed],
      current: this.views[this.current]?.path ?? this.returnTo,
      notes: this.notes.export(),
      panelOpen: this.panelOpen,
      navView: this.navView,
    };
  }

  importState(state: Partial<ReviewState>) {
    this.hidden = new Set(state.hidden);
    this.query = state.query ?? '';
    this.viewed = new Set(state.viewed);
    this.returnTo = state.current ?? null;
    this.notes.import(state.notes ?? []);
    this.panelOpen = state.panelOpen ?? false;
    this.navView = state.navView ?? 'folder';
  }

  get noteCount() {
    return this.notes.count;
  }

  /** Nội dung đổi thì phải xem lại từ đầu; góp ý vẫn giữ. */
  resetViewed() {
    this.viewed.clear();
  }

  read(preview: Preview) {
    this.reader?.close();
    this.reader = openReader(preview);
  }

  clear() {
    this.reader?.close();
    this.stopTracking();
    this.all = [];
    this.views = [];
    this.el.replaceChildren();
  }

  setOptions(options: ViewOptions) {
    this.keepPlace(() => this.all.forEach((view) => view.update(options)));
  }

  /** Một file thì không cần cây, tìm kiếm hay bộ lọc. */
  private get single() {
    return this.all.length === 1;
  }

  show({ files, unchanged }: Comparison, options: ViewOptions, controls: HTMLElement) {
    const place = this.readingPlace();
    this.clear();
    this.options = options;
    if (!files.length) {
      this.toolbar = h('div', { class: 'toolbar' }, this.menu(controls));
      this.el.append(this.toolbar, h('p', { class: 'same' }, `Hai bản giống nhau. Đã so ${number(unchanged.length)} file.`));
      return;
    }
    const ordered = REVIEW_ORDER.flatMap((status) => files.filter((f) => f.status === status));
    this.documents = groupDocuments(ordered, unchanged);
    this.all = ordered.map((file) => new FileView(file, options, this.notes, (view, viewed) => this.markViewed(view, viewed)));
    for (const view of this.all) {
      if (this.viewed.has(view.path)) view.setViewed(true);
      view.refreshNotes();
    }
    if (this.single) {
      this.query = '';
      this.hidden.clear();
    }
    this.el.classList.toggle('single', this.single);

    const summary = h('p', { class: 'summary' },
      h('strong', {}, `${number(files.length)} file thay đổi`),
      unchanged.length ? h('span', { class: 'muted' }, `${number(unchanged.length)} file không đổi`) : null);
    this.toolbar = h('div', { class: 'toolbar' }, summary, h('div', { class: 'toolbar-end' }, this.progress, this.panelButton, this.menu(controls)));
    const hint = h('p', { class: 'keys' },
      h('kbd', {}, 'J'), ' ', h('kbd', {}, 'K'), ' chuyển file', h('br'),
      h('kbd', {}, 'V'), ' đã xem, sang file kế', h('br'),
      'Bấm số dòng để góp ý dòng đó');
    this.columns.replaceChildren(
      ...(this.single ? [] : [h('aside', { class: 'side-nav' }, this.filters(), this.navSwitch(), this.filterNote, this.treeSlot, hint)]),
      h('div', { class: 'reading' }, this.fileList, this.endNote),
      this.panel,
    );
    this.el.append(this.toolbar, this.columns);
    this.renderFiles();
    this.restorePlace(place);
    const back = this.views.findIndex((v) => v.path === this.returnTo);
    this.returnTo = null;
    if (back > 0) this.goTo(back);
  }

  private menu(controls: HTMLElement) {
    const fold = (open: boolean) => () => this.keepPlace(() => this.views.forEach((v) => v.setOpen(open)));
    const menu = h('details', { class: 'menu' },
      h('summary', {}, 'Hiển thị'),
      h('div', { class: 'menu-panel' }, controls,
        this.all.length > 1
          ? h('div', { class: 'fold' },
              h('button', { type: 'button', click: fold(false) }, 'Gập hết'),
              h('button', { type: 'button', click: fold(true) }, 'Mở hết'))
          : null),
    );
    menu.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      menu.open = false;
      menu.querySelector('summary')!.focus();
    });
    return menu;
  }

  private searchBox() {
    const search = h('input', { type: 'search', placeholder: 'Tìm theo tên file', 'aria-label': 'Tìm theo tên file' });
    search.value = this.query;
    search.addEventListener('input', () => {
      this.query = search.value;
      this.renderFiles();
      this.onState();
    });
    return search;
  }

  private filters() {
    const group = h('div', { class: 'filters', role: 'group', 'aria-label': 'Lọc file' }, this.searchBox());
    const present = REVIEW_ORDER.filter((s) => this.all.some((v) => v.file.status === s));
    if (present.length < 2) return group;
    for (const status of present) {
      const count = this.all.filter((v) => v.file.status === status).length;
      const button = h('button', { type: 'button', 'data-status': status, 'aria-pressed': String(!this.hidden.has(status)) },
        STATUS[status].label, h('span', { class: 'n' }, number(count)));
      button.addEventListener('click', () => {
        if (!this.hidden.delete(status)) this.hidden.add(status);
        this.syncFilters();
      });
      group.append(button);
    }
    return group;
  }

  private syncFilters() {
    for (const button of this.el.querySelectorAll<HTMLElement>('[data-status]'))
      button.setAttribute('aria-pressed', String(!this.hidden.has(button.dataset.status as Status)));
    for (const input of this.el.querySelectorAll<HTMLInputElement>('input[type=search]')) input.value = this.query;
    this.renderFiles();
    this.onState();
  }

  private showAllFiles() {
    this.hidden.clear();
    this.query = '';
    this.syncFilters();
  }

  /** Dựng cây và danh sách cho các file qua được bộ lọc. */
  private renderFiles() {
    this.stopTracking();
    const currentPath = this.views[this.current]?.path;
    const query = this.query.trim().normalize('NFC').toLowerCase();
    this.views = this.all.filter((v) => !this.hidden.has(v.file.status) && v.path.toLowerCase().includes(query));
    const { views } = this;
    this.current = Math.max(0, views.findIndex((v) => v.path === currentPath));
    this.pinned = false;

    const filtered = this.all.length - views.length;
    this.filterNote.replaceChildren(
      ...(filtered ? [`Đang ẩn ${number(filtered)} file. `, h('button', { type: 'button', class: 'link', click: () => this.showAllFiles() }, 'Hiện hết')] : []),
    );
    this.renderNav();

    const items: HTMLElement[] = [];
    const statuses = new Set(views.map((v) => v.file.status));
    views.forEach((view, i) => {
      const { status } = view.file;
      if (statuses.size > 1 && status !== views[i - 1]?.file.status) items.push(h('h2', { class: 'group-title' }, GROUP_TITLE[status]));
      items.push(view.el);
    });
    this.fileList.replaceChildren(...(items.length ? items : [h('p', { class: 'same' }, 'Không có file nào khớp với bộ lọc.')]));
    this.drawProgress();
    if (views.length) this.startTracking();
  }

  private renderNav() {
    const { views } = this;
    const pick = (index: number) => this.goTo(index, true);
    if (!views.length) this.tree = null;
    else if (this.navView === 'folder') this.tree = renderTree(views.map((v) => v.file), pick);
    else {
      const shown = new Map(views.map((v, i) => [v, i]));
      this.tree = renderDocuments(this.documents, (i) => shown.get(this.all[i]) ?? -1, {
        pick: (i) => this.openFile(this.all[i]),
        read: (side, path) => this.onRead(side, path),
      });
    }
    this.treeSlot.replaceChildren(...(this.tree ? [this.tree.el] : []));
  }

  private navSwitch() {
    const group = h('div', { class: 'segmented nav-switch', role: 'group', 'aria-label': 'Cách xếp danh sách file' });
    for (const [view, label] of Object.entries(NAV_VIEWS) as [NavView, string][]) {
      const button = h('button', { type: 'button', 'aria-pressed': String(view === this.navView) }, label);
      button.addEventListener('click', () => {
        this.navView = view;
        for (const other of group.children) other.setAttribute('aria-pressed', String(other === button));
        this.renderNav();
        this.drawProgress();
        this.tree?.setCurrent(this.current);
        this.onState();
      });
      group.append(button);
    }
    return group;
  }

  private startTracking() {
    const byElement = new Map<Element, FileView>(this.views.map((v) => [v.el, v]));
    this.observer = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((e) => e.isIntersecting).map((e) => byElement.get(e.target)!);
        if (near.length) this.keepPlace(() => near.forEach((view) => view.render()));
      },
      { rootMargin: '800px 0px' },
    );
    for (const view of this.views) this.observer.observe(view.el);

    let queued = false;
    const track = () => {
      queued = false;
      if (this.pinned) return;
      const index = Math.max(0, this.currentIndex());
      if (index === this.current) return;
      this.current = index;
      this.tree?.setCurrent(index);
      this.onState();
    };
    const onScroll = () => {
      if (!queued) requestAnimationFrame(track);
      queued = true;
    };
    this.cleanup = new AbortController();
    const { signal } = this.cleanup;
    addEventListener('scroll', onScroll, { passive: true, signal });
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'])
      addEventListener(type, () => (this.pinned = false), { passive: true, capture: true, signal });
    addEventListener(
      'pointerdown',
      (event) => {
        const menu = this.toolbar.querySelector<HTMLDetailsElement>('.menu');
        if (menu?.open && !menu.contains(event.target as Node)) menu.open = false;
      },
      { signal },
    );
  }

  private stopTracking() {
    this.cleanup.abort();
    this.observer?.disconnect();
  }

  private drawProgress() {
    const done = this.all.filter((v) => this.viewed.has(v.path)).length;
    const left = this.all.length - done;
    this.progress.hidden = this.single;
    this.progress.textContent = `Đã xem ${number(done)}/${number(this.all.length)}`;
    this.progress.style.setProperty('--done', `${this.all.length ? (done / this.all.length) * 100 : 0}%`);
    this.panelButton.textContent = `Danh sách góp ý (${number(this.notes.count)})`;
    this.panelButton.setAttribute('aria-expanded', String(this.panelOpen));
    this.views.forEach((v, i) => this.tree?.mark(i, this.viewed.has(v.path), this.notes.countIn(v.path)));

    this.panel.hidden = !this.panelOpen;
    this.columns.classList.toggle('with-panel', this.panelOpen);
    if (this.panelOpen)
      this.panel.replaceChildren(
        h('div', { class: 'panel-head' }, h('h2', {}, 'Góp ý'), h('button', { type: 'button', 'aria-label': 'Đóng danh sách góp ý', click: () => this.togglePanel() }, '×')),
        this.notes.list(),
        ...(this.notes.count ? [this.copyButton()] : []),
      );
    this.endNote.hidden = this.single;
    this.endNote.textContent = left ? `Hết danh sách. Còn ${number(left)} file chưa xem.` : 'Bạn đã xem hết.';
  }

  private copyButton() {
    const status = h('p', { class: 'muted', role: 'status' });
    const manual = h('textarea', { rows: 6, readonly: true, hidden: true, 'aria-label': 'Nội dung góp ý' });
    const copy = async () => {
      const text = this.notes.toText();
      try {
        await navigator.clipboard.writeText(text);
        status.textContent = 'Đã copy. Dán vào chat hoặc email để gửi.';
      } catch {
        manual.hidden = false;
        manual.value = text;
        manual.select();
        status.textContent = 'Trình duyệt chặn copy tự động, hãy nhấn Ctrl + C.';
      }
    };
    return h('div', { class: 'send' }, h('button', { type: 'button', class: 'primary', click: () => void copy() }, 'Copy tất cả góp ý'), status, manual);
  }

  private togglePanel() {
    this.keepPlace(() => {
      this.panelOpen = !this.panelOpen;
      this.drawProgress();
    });
    this.onState();
  }

  private goTo(index: number, open = false) {
    const view = this.views[index];
    if (!view) return;
    if (open) view.setOpen(true);
    this.current = index;
    this.pinned = true;
    // File đầu tiên của một nhóm: cho thấy cả tên nhóm
    const title = view.el.previousElementSibling;
    (title?.matches('.group-title') ? title : view.el).scrollIntoView();
    this.tree?.setCurrent(index);
    this.onState();
  }

  private applyViewed(view: FileView, viewed: boolean) {
    if (viewed) this.viewed.add(view.path);
    else this.viewed.delete(view.path);
    view.setViewed(viewed);
  }

  /** Đánh dấu một file rồi đưa người duyệt sang file chưa xem kế tiếp. */
  private markViewed(view: FileView, viewed: boolean) {
    this.applyViewed(view, viewed);
    this.drawProgress();
    this.onState();
    if (!viewed || this.single) return;
    const from = this.views.indexOf(view);
    const next = this.views.findIndex((v, i) => i > from && !this.viewed.has(v.path));
    if (next >= 0) this.goTo(next);
    else this.endNote.scrollIntoView({ block: 'center' });
  }

  private jumpTo(anchor: Anchor) {
    const view = this.all.find((v) => v.path === anchor.file);
    if (!view) return;
    this.openFile(view);
    view.reveal(anchor.target);
  }

  private openFile(view: FileView) {
    if (!this.views.includes(view)) this.showAllFiles();
    this.goTo(this.views.indexOf(view), true);
  }

  private onKey(event: KeyboardEvent) {
    if (!this.views.length || this.reader?.open || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest?.('input:not([type=checkbox]), textarea')) return;
    const key = event.key.toLowerCase();
    const view = this.views[this.current];
    if (key === 'j') this.goTo(Math.min(this.views.length - 1, this.current + 1));
    else if (key === 'k') this.goTo(Math.max(0, this.current - 1));
    else if (key === 'v' && !this.single) this.markViewed(view, !this.viewed.has(view.path));
    else return;
    event.preventDefault();
  }

  /** File đang đọc: file đầu tiên còn phần nằm dưới thanh công cụ. */
  private currentIndex() {
    const line = this.toolbar.getBoundingClientRect().bottom + 1;
    return this.views.findIndex((v) => v.el.getBoundingClientRect().bottom > line);
  }

  /** Dựng nội dung làm đổi chiều cao phía trên mà không xê dịch file đang đọc. */
  private keepPlace(change: () => void) {
    const el = this.views[this.currentIndex()]?.el;
    const top = el?.getBoundingClientRect().top ?? 0;
    change();
    if (el && scrollY > 0) scrollBy(0, el.getBoundingClientRect().top - top);
  }

  private readingPlace() {
    const view = this.views[this.currentIndex()];
    return view && { path: view.path, top: view.el.getBoundingClientRect().top };
  }

  /** So lại (ví dụ bỏ qua dấu cách) khi đang đọc giữa chừng: quay về đúng file đó. */
  private restorePlace(place: ReturnType<ResultView['readingPlace']>) {
    if (!place || place.top > this.toolbar.offsetHeight + 1) return;
    const same = this.views.find((v) => v.path === place.path);
    same?.render();
    if (same) scrollBy(0, same.el.getBoundingClientRect().top - place.top);
  }
}
