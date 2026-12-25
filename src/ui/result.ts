import type { Comparison, Status } from '../core/types';
import type { ViewOptions } from './body';
import { h, number } from './dom';
import { FileView, STATUS } from './file-view';
import { Notes, type Anchor, type Note } from './notes';
import { renderOverview } from './overview';
import { renderTree } from './tree';

const STEPS = { overview: 'Tổng quan', review: 'Duyệt', finish: 'Kết thúc' };
type Step = keyof typeof STEPS;
type Verdict = 'ok' | 'fix';
const VERDICTS: Record<Verdict, string> = { ok: 'Ổn', fix: 'Cần sửa' };
/** File sửa cần đọc kỹ nhất nên đứng trước, file xóa xuống cuối. */
const REVIEW_ORDER: Status[] = ['modified', 'added', 'deleted'];
const GROUP_TITLE: Record<Status, string> = { modified: 'File sửa', added: 'File mới', deleted: 'File bị xóa' };

/** Phần trạng thái duyệt được giữ qua lần tải lại trang. */
export interface ReviewState {
  hidden: Status[];
  query: string;
  viewed: string[];
  current: string | null;
  notes: Note[];
  step: Step;
  panelOpen: boolean;
  verdict: Verdict | null;
  comment: string;
}

/** Kết quả so sánh, đi theo ba bước: tổng quan, duyệt từng file, kết thúc. */
export class ResultView {
  /** Mọi file thay đổi theo thứ tự duyệt, kể cả file đang bị lọc */
  private all: FileView[] = [];
  /** Các file qua được bộ lọc */
  private views: FileView[] = [];
  private unchanged = 0;
  private step: Step = 'overview';
  /** Giữ nguyên qua các lần so sánh */
  private hidden = new Set<Status>();
  private query = '';
  private viewed = new Set<string>();
  private verdict: Verdict | null = null;
  private comment = '';
  private panelOpen = false;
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
  private tree: ReturnType<typeof renderTree> | null = null;

  private toolbar = h('div', { class: 'toolbar' });
  private pages = { overview: h('div'), review: h('div'), finish: h('div') };
  private overviewList = h('div');
  private treeSlot = h('div', { class: 'tree-slot' });
  private filterNote = h('p', { class: 'filter-note' });
  private fileList = h('div', { class: 'files' });
  private panel = h('aside', { class: 'notes-panel', 'aria-label': 'Danh sách góp ý' });
  private progress = h('span', { class: 'progress' });
  private panelButton = h('button', { type: 'button', click: () => this.togglePanel() });
  private endNote = h('div', { class: 'end-note' });
  onState: () => void = () => {};
  /** Tên hai bản, để ghi vào kết quả duyệt */
  sourceNames: () => string = () => '';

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
      step: this.step,
      panelOpen: this.panelOpen,
      verdict: this.verdict,
      comment: this.comment,
    };
  }

  importState(state: Partial<ReviewState>) {
    this.hidden = new Set(state.hidden);
    this.query = state.query ?? '';
    this.viewed = new Set(state.viewed);
    this.returnTo = state.current ?? null;
    this.notes.import(state.notes ?? []);
    this.step = state.step ?? 'overview';
    this.panelOpen = state.panelOpen ?? false;
    this.verdict = state.verdict ?? null;
    this.comment = state.comment ?? '';
  }

  get noteCount() {
    return this.notes.count;
  }

  /** Nội dung đổi thì phải duyệt lại từ đầu; góp ý vẫn giữ. */
  restart() {
    this.viewed.clear();
    this.verdict = null;
    this.step = 'overview';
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

  /** Một file thì không có gì để tổng quan, vào thẳng nội dung. */
  private get single() {
    return this.all.length === 1;
  }

  show({ files, unchanged }: Comparison, options: ViewOptions, controls: HTMLElement) {
    const place = this.step === 'review' ? this.readingPlace() : undefined;
    this.clear();
    this.options = options;
    this.unchanged = unchanged;
    if (!files.length) {
      this.toolbar = h('div', { class: 'toolbar' }, this.menu(controls));
      this.el.append(this.toolbar, h('p', { class: 'same' }, `Hai bản giống nhau. Đã so ${number(unchanged)} file.`));
      return;
    }
    const ordered = REVIEW_ORDER.flatMap((status) => files.filter((f) => f.status === status));
    this.all = ordered.map((file) => new FileView(file, options, this.notes, (view, viewed) => this.markViewed(view, viewed)));
    for (const view of this.all) {
      if (this.viewed.has(view.path)) view.setViewed(true);
      view.refreshNotes();
    }
    if (this.single) {
      this.query = '';
      this.hidden.clear();
      if (this.step === 'overview') this.step = 'review';
    }
    this.el.classList.toggle('single', this.single);

    const steps = h('nav', { class: 'steps', 'aria-label': 'Các bước duyệt' });
    for (const [step, label] of Object.entries(STEPS) as [Step, string][])
      if (!(this.single && step === 'overview'))
        steps.append(h('button', { type: 'button', 'data-step': step, click: () => this.goStep(step) }, label));
    this.toolbar = h('div', { class: 'toolbar' }, steps, h('div', { class: 'toolbar-end' }, this.progress, this.panelButton, this.menu(controls)));

    this.pages.overview.replaceChildren(this.headline(), this.filters(), this.overviewList);
    const hint = h('p', { class: 'keys' },
      h('kbd', {}, 'J'), ' ', h('kbd', {}, 'K'), ' chuyển file', h('br'),
      h('kbd', {}, 'V'), ' đã xem, sang file kế', h('br'),
      'Bấm số dòng để góp ý dòng đó');
    this.pages.review.replaceChildren(
      h('div', { class: 'columns' },
        this.single ? null : h('aside', { class: 'side-nav' }, this.searchBox(), this.filterNote, this.treeSlot, hint),
        h('div', { class: 'reading' }, this.fileList, this.endNote),
        this.panel,
      ),
    );
    this.el.append(this.toolbar, this.pages.overview, this.pages.review, this.pages.finish);
    this.renderFiles();
    this.showStep();
    this.restorePlace(place);
    const back = this.views.findIndex((v) => v.path === this.returnTo);
    this.returnTo = null;
    if (back > 0 && this.step === 'review') this.goTo(back);
    else if (back > 0) this.current = back;
  }

  private headline() {
    const count = (status: Status) => this.all.filter((v) => v.file.status === status).length;
    const parts: [number, string][] = [[count('modified'), 'sửa'], [count('added'), 'mới'], [count('deleted'), 'bị xóa']];
    const text = parts.filter(([n]) => n).map(([n, label]) => `${number(n)} ${label}`).join(', ');
    return h('div', { class: 'headline' },
      h('div', {},
        h('h2', {}, `${number(this.all.length)} file thay đổi`),
        h('p', { class: 'muted' }, `${text}.${this.unchanged ? ` ${number(this.unchanged)} file không đổi.` : ''}`)),
      h('button', { type: 'button', class: 'primary big', click: () => this.startReview() }, 'Bắt đầu duyệt'),
    );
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
      for (const other of this.el.querySelectorAll<HTMLInputElement>('input[type=search]')) other.value = search.value;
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

  /** Dựng tổng quan, cây và danh sách cho các file qua được bộ lọc. */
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
    this.tree = views.length ? renderTree(views.map((v) => v.file), (index) => this.goTo(index, true)) : null;
    this.treeSlot.replaceChildren(...(this.tree ? [this.tree.el] : []));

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

  private drawOverview() {
    if (!this.views.length) {
      this.overviewList.replaceChildren(h('p', { class: 'same' }, 'Không có file nào khớp với bộ lọc.'));
      return;
    }
    this.overviewList.replaceChildren(
      renderOverview(this.views, {
        isViewed: (view) => this.viewed.has(view.path),
        noteCount: (view) => this.notes.countIn(view.path),
        open: (view) => this.openFile(view),
        setViewed: (views, viewed) => {
          for (const view of views) this.applyViewed(view, viewed);
          this.drawProgress();
          this.onState();
        },
      }),
    );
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
      if (this.pinned || this.step !== 'review') return;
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

  private goStep(step: Step) {
    if (step === this.step) return;
    this.step = step;
    this.showStep();
    if (step === 'review' && this.views.length) this.goTo(this.current);
    else scrollTo(0, 0);
    this.onState();
  }

  private showStep() {
    for (const [step, page] of Object.entries(this.pages)) page.hidden = step !== this.step;
    for (const button of this.toolbar.querySelectorAll<HTMLElement>('[data-step]'))
      button.toggleAttribute('aria-current', button.dataset.step === this.step);
    this.drawProgress();
  }

  private startReview() {
    const next = this.views.findIndex((v) => !this.viewed.has(v.path));
    this.current = Math.max(0, next);
    this.goStep('review');
  }

  private openFile(view: FileView) {
    if (!this.views.includes(view)) this.showAllFiles();
    this.goStep('review');
    this.goTo(this.views.indexOf(view), true);
  }

  private drawProgress() {
    const done = this.all.filter((v) => this.viewed.has(v.path)).length;
    const left = this.all.length - done;
    this.progress.hidden = this.single;
    this.progress.textContent = `Đã xem ${number(done)}/${number(this.all.length)}`;
    this.progress.style.setProperty('--done', `${this.all.length ? (done / this.all.length) * 100 : 0}%`);
    this.panelButton.hidden = this.step !== 'review';
    this.panelButton.textContent = `Danh sách góp ý (${number(this.notes.count)})`;
    this.panelButton.setAttribute('aria-expanded', String(this.panelOpen));
    this.views.forEach((v, i) => this.tree?.mark(i, this.viewed.has(v.path), this.notes.countIn(v.path)));

    this.panel.hidden = !this.panelOpen;
    this.pages.review.classList.toggle('with-panel', this.panelOpen);
    if (this.panelOpen)
      this.panel.replaceChildren(
        h('div', { class: 'panel-head' }, h('h2', {}, 'Góp ý'), h('button', { type: 'button', 'aria-label': 'Đóng danh sách góp ý', click: () => this.togglePanel() }, '×')),
        this.notes.list(),
      );
    this.endNote.replaceChildren(
      h('p', {}, left && !this.single ? `Hết danh sách. Còn ${number(left)} file chưa xem.` : 'Bạn đã xem hết.'),
      h('button', { type: 'button', class: left && !this.single ? '' : 'primary', click: () => this.goStep('finish') }, 'Sang bước kết thúc'),
    );
    if (this.step === 'overview') this.drawOverview();
    if (this.step === 'finish') this.drawFinish(done);
  }

  private togglePanel() {
    this.keepPlace(() => {
      this.panelOpen = !this.panelOpen;
      this.drawProgress();
    });
    this.onState();
  }

  /** Nội dung gửi cho người khác. */
  private report(done: number): string {
    const lines = [
      this.verdict ? `Kết quả duyệt: ${VERDICTS[this.verdict]}` : null,
      this.sourceNames(),
      this.single ? null : `Đã xem ${number(done)}/${number(this.all.length)} file thay đổi`,
      this.comment.trim() ? `\n${this.comment.trim()}` : null,
      this.notes.count ? `\nGóp ý (${number(this.notes.count)}):\n\n${this.notes.toText()}` : null,
    ];
    return lines.filter((l) => l !== null).join('\n');
  }

  private drawFinish(done: number) {
    const left = this.all.length - done;
    const preview = h('pre', { class: 'preview', tabindex: 0, 'aria-label': 'Nội dung sẽ copy' });
    const update = () => (preview.textContent = this.report(done));
    const status = h('span', { class: 'muted', role: 'status' });
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(this.report(done));
        status.textContent = 'Đã copy. Dán vào chat hoặc email để gửi.';
      } catch {
        getSelection()?.selectAllChildren(preview);
        status.textContent = 'Trình duyệt chặn copy tự động. Nội dung đã được bôi đen, nhấn Ctrl + C.';
      }
    };
    const verdict = h('div', { class: 'verdict', role: 'radiogroup', 'aria-label': 'Kết quả duyệt' });
    for (const [value, label] of Object.entries(VERDICTS) as [Verdict, string][]) {
      const input = h('input', { type: 'radio', name: 'verdict', value });
      input.checked = this.verdict === value;
      input.addEventListener('change', () => {
        this.verdict = value;
        update();
        this.onState();
      });
      verdict.append(h('label', { class: value }, input, label));
    }
    const comment = h('textarea', { rows: 3, placeholder: 'Ví dụ: Nội dung ổn, chỉ cần sửa lại phần giá.', 'aria-label': 'Nhận xét chung' });
    comment.value = this.comment;
    comment.addEventListener('input', () => {
      this.comment = comment.value;
      update();
      this.onState();
    });
    update();
    this.pages.finish.replaceChildren(
      h('div', { class: 'finish' },
        h('div', {},
          left && !this.single
            ? h('p', { class: 'left-note' }, `Còn ${number(left)} file chưa xem. `, h('button', { type: 'button', class: 'link', click: () => this.startReview() }, 'Xem tiếp'))
            : null,
          h('h2', {}, 'Bạn thấy bản sau thế nào?'), verdict,
          h('h2', {}, 'Nhận xét chung'), comment,
          h('h2', {}, `Góp ý (${number(this.notes.count)})`), this.notes.list()),
        h('div', { class: 'send' },
          h('h2', {}, 'Nội dung gửi đi'), preview,
          h('div', { class: 'send-actions' }, h('button', { type: 'button', class: 'primary big', click: () => void copy() }, 'Copy để gửi'), status),
          h('p', { class: 'muted' }, 'Kết quả chỉ nằm trong tab này. Hãy copy trước khi đóng tab.')),
      ),
    );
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

  private onKey(event: KeyboardEvent) {
    if (this.step !== 'review' || !this.views.length || event.ctrlKey || event.metaKey || event.altKey) return;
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
    const el = this.step === 'review' ? this.views[this.currentIndex()]?.el : undefined;
    const top = el?.getBoundingClientRect().top ?? 0;
    change();
    if (el && scrollY > 0) scrollBy(0, el.getBoundingClientRect().top - top);
  }

  private readingPlace() {
    const view = this.views[this.currentIndex()];
    return view && { path: view.path, top: view.el.getBoundingClientRect().top };
  }

  /** So lại (ví dụ bỏ qua dấu cách) khi đang đọc giữa chừng: quay về đúng file đó. */
  private restorePlace(place: ReturnType<ResultView['readingPlace']> | undefined) {
    if (!place || place.top > this.toolbar.offsetHeight + 1) return;
    const same = this.views.find((v) => v.path === place.path);
    same?.render();
    if (same) scrollBy(0, same.el.getBoundingClientRect().top - place.top);
  }
}
