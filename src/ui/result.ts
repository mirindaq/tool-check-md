import type { Comparison, FileDiff } from '../core/types';
import { h, number } from './dom';
import { FileView, type ViewOptions } from './file-view';
import { renderTree } from './tree';

const KINDS = {
  added: 'Thêm',
  modified: 'Sửa',
  deleted: 'Xóa',
  renamedEdited: 'Đổi tên + sửa',
  renamedOnly: 'Chỉ đổi tên',
};
type Kind = keyof typeof KINDS;

function kindOf(file: FileDiff): Kind {
  if (file.status !== 'renamed') return file.status;
  return file.additions || file.deletions ? 'renamedEdited' : 'renamedOnly';
}

export class ResultView {
  /** Mọi file thay đổi, kể cả file đang bị lọc */
  private all: FileView[] = [];
  /** Các file đang hiện, cùng thứ tự với cây */
  private views: FileView[] = [];
  /** Giữ nguyên qua các lần so sánh. Chỉ đổi tên thì không có gì để đọc nên ẩn sẵn. */
  private hiddenKinds = new Set<Kind>(['renamedOnly']);
  private cleanup = new AbortController();
  private observer: IntersectionObserver | null = null;
  private toolbar = h('div', { class: 'toolbar' });
  private showing = h('span', { class: 'muted' });
  private content = h('div');

  constructor(private el: HTMLElement) {}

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
    this.toolbar = h('div', { class: 'toolbar' }, summary, controls);
    this.showing.textContent = '';
    if (!files.length) {
      this.el.append(this.toolbar, h('p', { class: 'same' }, 'Hai bản giống nhau.'));
      return;
    }
    this.all = files.map((file) => new FileView(file, options));
    this.el.append(this.toolbar, this.filters(), this.content);
    this.renderFiles();
    this.restorePlace(place);
  }

  private filters() {
    const counts = new Map<Kind, number>();
    for (const { file } of this.all) counts.set(kindOf(file), (counts.get(kindOf(file)) ?? 0) + 1);
    const group = h('div', { class: 'filters', role: 'group', 'aria-label': 'Lọc theo loại thay đổi' });
    for (const [kind, label] of Object.entries(KINDS) as [Kind, string][]) {
      const count = counts.get(kind);
      if (!count) continue;
      const button = h(
        'button',
        { type: 'button', 'aria-pressed': String(!this.hiddenKinds.has(kind)) },
        label,
        h('span', { class: 'n' }, number(count)),
      );
      button.addEventListener('click', () => {
        const hide = !this.hiddenKinds.has(kind);
        if (hide) this.hiddenKinds.add(kind);
        else this.hiddenKinds.delete(kind);
        button.setAttribute('aria-pressed', String(!hide));
        this.renderFiles();
      });
      group.append(button);
    }
    return group;
  }

  /** Dựng cây và danh sách cho các file qua được bộ lọc. */
  private renderFiles() {
    this.stopTracking();
    this.views = this.all.filter((v) => !this.hiddenKinds.has(kindOf(v.file)));
    const hidden = this.all.length - this.views.length;
    this.showing.textContent = hidden ? `đang ẩn ${number(hidden)}` : '';
    if (!this.views.length) {
      this.content.replaceChildren(
        h('p', { class: 'same' }, 'Mọi file thay đổi đang bị ẩn. Bấm một loại ở trên để hiện.'),
      );
      return;
    }

    const { views } = this;
    const tree = renderTree(views.map((v) => v.file), (index) => {
      views[index].setOpen(true);
      views[index].el.scrollIntoView();
      tree.setCurrent(index);
    });
    const list = h('div', { class: 'files' }, ...views.map((v) => v.el));
    this.content.replaceChildren(h('div', { class: 'columns' }, tree.el, list));

    const byElement = new Map<Element, FileView>(views.map((v) => [v.el, v]));
    this.observer = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((e) => e.isIntersecting).map((e) => byElement.get(e.target)!);
        if (near.length) this.keepPlace(() => near.forEach((view) => view.render()));
      },
      { rootMargin: '800px 0px' },
    );
    for (const view of views) this.observer.observe(view.el);

    let current = -1;
    let queued = false;
    const track = () => {
      queued = false;
      const index = Math.max(0, this.currentIndex());
      if (index !== current) tree.setCurrent((current = index));
    };
    const onScroll = () => {
      if (!queued) requestAnimationFrame(track);
      queued = true;
    };
    this.cleanup = new AbortController();
    addEventListener('scroll', onScroll, { passive: true, signal: this.cleanup.signal });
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
    return el && { path: el.getAttribute('aria-label'), top: el.getBoundingClientRect().top };
  }

  /** So lại (ví dụ bật ẩn khoảng trắng) khi đang đọc giữa chừng: quay về đúng file đó. */
  private restorePlace(place: ReturnType<ResultView['readingPlace']>) {
    if (!place || place.top > this.toolbar.offsetHeight + 1) return;
    const same = this.views.find((v) => v.el.getAttribute('aria-label') === place.path);
    same?.render();
    if (same) scrollBy(0, same.el.getBoundingClientRect().top - place.top);
  }
}
