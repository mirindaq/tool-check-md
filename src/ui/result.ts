import type { Comparison, Status } from '../core/types';
import { h, number } from './dom';
import type { ViewOptions } from './body';
import { FileView, STATUS } from './file-view';
import { Notes, type Anchor, type Note } from './notes';
import { renderTree } from './tree';

/** Phần trạng thái duyệt được giữ qua lần tải lại trang. */
export interface ReviewState {
  hidden: Status[];
  query: string;
  viewed: string[];
  current: string | null;
  notes: Note[];
}

export class ResultView {
  /** Mọi file thay đổi, kể cả file đang bị lọc */
  private all: FileView[] = [];
  /** Các file đang hiện, cùng thứ tự với cây */
  private views: FileView[] = [];
  /** Giữ nguyên qua các lần so sánh */
  private hidden = new Set<Status>();
  private cleanup = new AbortController();
  private observer: IntersectionObserver | null = null;
  private toolbar = h('div', { class: 'toolbar' });
  private showing = h('span', { class: 'muted' });
  private content = h('div');
  private viewed = new Set<string>();
  private query = '';
  /** File cần quay lại sau khi mở lại phiên */
  private returnTo: string | null = null;
  onState: () => void = () => {};
  private options: ViewOptions | null = null;
  private tree: ReturnType<typeof renderTree> | null = null;
  private notes = new Notes();
  private notesButton = h('button', { type: 'button', click: () => this.notes.showAll() });
  /** File hiện tại. `pinned`: vừa chuyển tới bằng phím hoặc cây, giữ nguyên tới khi người dùng tự cuộn,
   *  vì trang ngắn không cuộn được file cuối lên đầu nên không suy ra từ vị trí cuộn được. */
  private current = 0;
  private pinned = false;
  private progress = h('span', { class: 'progress' });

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
    };
  }

  importState(state: ReviewState) {
    this.hidden = new Set(state.hidden);
    this.query = state.query;
    this.viewed = new Set(state.viewed);
    this.returnTo = state.current;
    this.notes.import(state.notes);
  }

  get noteCount() {
    return this.notes.count;
  }

  /** Nội dung đổi thì phải xem lại từ đầu. */
  resetViewed() {
    this.viewed.clear();
  }

  clear() {
    this.stopTracking();
    this.all = [];
    this.views = [];
    this.el.replaceChildren();
  }

  setOptions(options: ViewOptions) {
    this.keepPlace(() => this.all.forEach((view) => view.update(options)));
  }

  show({ files, unchanged }: Comparison, options: ViewOptions, controls: HTMLElement) {
    const place = this.readingPlace();
    this.clear();
    const sum = (key: 'additions' | 'deletions') => files.reduce((n, f) => n + f[key], 0);
    const summary = h(
      'p',
      { class: 'summary' },
      h('strong', {}, `${number(files.length)} file thay đổi`),
      h('span', { class: 'plus' }, `+${number(sum('additions'))}`),
      h('span', { class: 'minus' }, `−${number(sum('deletions'))}`),
      unchanged ? h('span', { class: 'muted' }, `${number(unchanged)} file không đổi`) : null,
      this.showing,
    );
    this.options = options;
    this.toolbar = h('div', { class: 'toolbar' }, summary, files.length ? h('div', { class: 'review' }, this.progress, this.notesButton) : null, controls);
    this.showing.textContent = '';
    if (!files.length) {
      this.el.append(this.toolbar, h('p', { class: 'same' }, 'Hai bản giống nhau.'));
      return;
    }
    this.all = files.map((file) => new FileView(file, options, this.notes, (view, viewed) => this.setViewed(view, viewed)));
    for (const view of this.all) {
      if (this.viewed.has(view.path)) view.setViewed(true);
      view.refreshNotes();
    }
    this.el.append(this.toolbar, this.filters(), this.content);
    this.renderFiles();
    this.restorePlace(place);
    const back = this.views.findIndex((v) => v.path === this.returnTo);
    this.returnTo = null;
    if (back > 0) this.goTo(back);
  }

  private filters() {
    const counts = new Map<Status, number>();
    for (const { file } of this.all) counts.set(file.status, (counts.get(file.status) ?? 0) + 1);
    const group = h('div', { class: 'filters', role: 'group', 'aria-label': 'Lọc theo loại thay đổi' });
    for (const status of Object.keys(STATUS) as Status[]) {
      const count = counts.get(status);
      if (!count) continue;
      const button = h(
        'button',
        { type: 'button', 'aria-pressed': String(!this.hidden.has(status)) },
        STATUS[status].label,
        h('span', { class: 'n' }, number(count)),
      );
      button.addEventListener('click', () => {
        const hide = !this.hidden.has(status);
        if (hide) this.hidden.add(status);
        else this.hidden.delete(status);
        button.setAttribute('aria-pressed', String(!hide));
        this.renderFiles();
        this.onState();
      });
      group.append(button);
    }

    const search = h('input', { type: 'search', placeholder: 'Tìm theo tên file', 'aria-label': 'Tìm theo tên file' });
    search.value = this.query;
    search.addEventListener('input', () => {
      this.query = search.value;
      this.renderFiles();
      this.onState();
    });
    const fold = (open: boolean) => () => {
      this.keepPlace(() => this.views.forEach((v) => v.setOpen(open)));
    };
    group.append(
      h('span', { class: 'fold' },
        h('button', { type: 'button', click: fold(false) }, 'Gập hết'),
        h('button', { type: 'button', click: fold(true) }, 'Mở hết'),
      ),
    );
    group.prepend(search);
    return group;
  }

  /** Dựng cây và danh sách cho các file qua được bộ lọc. */
  private renderFiles() {
    this.stopTracking();
    const query = this.query.trim().normalize('NFC').toLowerCase();
    this.views = this.all.filter((v) => !this.hidden.has(v.file.status) && v.path.toLowerCase().includes(query));
    this.tree = null;
    this.drawProgress();
    const hidden = this.all.length - this.views.length;
    this.showing.textContent = hidden ? `đang ẩn ${number(hidden)}` : '';
    if (!this.views.length) {
      this.content.replaceChildren(
        h('p', { class: 'same' }, query ? 'Không có file nào khớp với tên và bộ lọc đang chọn.' : 'Mọi file thay đổi đang bị ẩn. Bấm một loại ở trên để hiện.'),
      );
      return;
    }

    const { views } = this;
    const tree = renderTree(views.map((v) => v.file), (index) => this.goTo(index, true));
    this.tree = tree;
    this.drawProgress();
    const hint = h('p', { class: 'keys' }, h('kbd', {}, 'J'), ' ', h('kbd', {}, 'K'), ' chuyển file, ', h('kbd', {}, 'V'), ' đã xem');
    const side = h('aside', { class: 'side-nav' }, tree.el, hint);
    const list = h('div', { class: 'files' }, ...views.map((v) => v.el));
    this.content.replaceChildren(h('div', { class: 'columns' }, side, list));

    const byElement = new Map<Element, FileView>(views.map((v) => [v.el, v]));
    this.observer = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((e) => e.isIntersecting).map((e) => byElement.get(e.target)!);
        if (near.length) this.keepPlace(() => near.forEach((view) => view.render()));
      },
      { rootMargin: '800px 0px' },
    );
    for (const view of views) this.observer.observe(view.el);

    this.current = 0;
    this.pinned = false;
    let queued = false;
    const track = () => {
      queued = false;
      if (this.pinned) return;
      const index = Math.max(0, this.currentIndex());
      if (index !== this.current) {
        tree.setCurrent((this.current = index));
        this.onState();
      }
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
  }

  private drawProgress() {
    const done = this.all.filter((v) => this.viewed.has(v.path)).length;
    this.progress.textContent = `Đã xem ${number(done)}/${number(this.all.length)}`;
    this.progress.style.setProperty('--done', `${this.all.length ? (done / this.all.length) * 100 : 0}%`);
    this.notesButton.textContent = this.notes.count ? `Góp ý (${number(this.notes.count)})` : 'Góp ý';
    this.notesButton.classList.toggle('primary', this.notes.count > 0);
    this.views.forEach((v, i) => this.tree?.mark(i, this.viewed.has(v.path), this.notes.countIn(v.path)));
  }

  private goTo(index: number, open = false) {
    const view = this.views[index];
    if (!view) return;
    if (open) view.setOpen(true);
    view.el.scrollIntoView();
    this.current = index;
    this.pinned = true;
    this.tree?.setCurrent(index);
    this.onState();
  }

  private setViewed(view: FileView, viewed: boolean) {
    if (viewed) this.viewed.add(view.path);
    else this.viewed.delete(view.path);
    // Đang đọc giữa file dài mà gập lại thì đưa đầu file về dưới thanh công cụ
    const scrolledPast = view.el.getBoundingClientRect().top < this.toolbar.getBoundingClientRect().bottom;
    view.setViewed(viewed);
    if (scrolledPast) view.el.scrollIntoView();
    this.drawProgress();
    this.onState();
  }

  private jumpTo(anchor: Anchor) {
    const view = this.all.find((v) => v.path === anchor.file);
    if (!view) return;
    if (!this.views.includes(view)) {
      this.hidden.delete(view.file.status);
      this.query = '';
      this.el.querySelector('.filters')?.replaceWith(this.filters());
      this.renderFiles();
    }
    view.reveal(anchor.target);
  }

  private onKey(event: KeyboardEvent) {
    if (!this.views.length || event.ctrlKey || event.metaKey || event.altKey) return;
    if ((event.target as Element).closest?.('input:not([type=checkbox]), textarea, dialog')) return;
    const index = this.current;
    const key = event.key.toLowerCase();
    if (key === 'j') this.goTo(Math.min(this.views.length - 1, index + 1));
    else if (key === 'k') this.goTo(Math.max(0, index - 1));
    else if (key === 'v') {
      const view = this.views[index];
      const viewed = !this.viewed.has(view.path);
      this.setViewed(view, viewed);
      if (viewed) this.goTo(Math.min(this.views.length - 1, index + 1));
    } else return;
    event.preventDefault();
  }

  private stopTracking() {
    this.cleanup.abort();
    this.observer?.disconnect();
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
    const el = this.views[this.currentIndex()]?.el;
    return el && { path: this.views[this.currentIndex()].path, top: el.getBoundingClientRect().top };
  }

  /** So lại (ví dụ bật ẩn khoảng trắng) khi đang đọc giữa chừng: quay về đúng file đó. */
  private restorePlace(place: ReturnType<ResultView['readingPlace']>) {
    if (!place || place.top > this.toolbar.offsetHeight + 1) return;
    const same = this.views.find((v) => v.path === place.path);
    same?.render();
    if (same) scrollBy(0, same.el.getBoundingClientRect().top - place.top);
  }
}
