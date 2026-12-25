import type { Comparison } from '../core/types';
import { h, number } from './dom';
import { FileView, type ViewOptions } from './file-view';
import { renderTree } from './tree';

export class ResultView {
  private views: FileView[] = [];
  private cleanup = new AbortController();
  private observer: IntersectionObserver | null = null;

  constructor(private el: HTMLElement) {}

  clear() {
    this.cleanup.abort();
    this.observer?.disconnect();
    this.views = [];
    this.el.replaceChildren();
  }

  setOptions(options: ViewOptions) {
    this.keepPlace(() => this.views.forEach((view) => view.update(options)));
  }

  /** File đang đọc: file đầu tiên còn phần nằm dưới thanh công cụ. */
  private currentIndex() {
    const line = (this.el.querySelector('.toolbar')?.getBoundingClientRect().bottom ?? 0) + 1;
    return this.views.findIndex((v) => v.el.getBoundingClientRect().bottom > line);
  }

  /** Dựng nội dung làm đổi chiều cao phía trên mà không xê dịch file đang đọc. */
  private keepPlace(change: () => void) {
    const el = this.views[this.currentIndex()]?.el;
    const top = el?.getBoundingClientRect().top ?? 0;
    change();
    if (el && scrollY > 0) scrollBy(0, el.getBoundingClientRect().top - top);
  }

  show({ files, unchanged }: Comparison, options: ViewOptions, controls: HTMLElement) {
    const reading = this.views[this.currentIndex()];
    const readingTop = reading?.el.getBoundingClientRect().top ?? Infinity;
    this.clear();
    this.cleanup = new AbortController();
    const sum = (key: 'additions' | 'deletions') => files.reduce((n, f) => n + f[key], 0);
    const summary = h(
      'p',
      { class: 'summary' },
      h('strong', {}, `${number(files.length)} file thay đổi`),
      ' ',
      h('span', { class: 'plus' }, `+${number(sum('additions'))}`),
      ' ',
      h('span', { class: 'minus' }, `−${number(sum('deletions'))}`),
      unchanged ? h('span', { class: 'muted' }, ` ${number(unchanged)} file không đổi`) : null,
    );
    const toolbar = h('div', { class: 'toolbar' }, summary, controls);
    if (!files.length) {
      this.el.append(toolbar, h('p', { class: 'same' }, 'Hai bản giống nhau.'));
      return;
    }

    this.views = files.map((file) => new FileView(file, options));
    const tree = renderTree(files, (index) => {
      const view = this.views[index];
      view.setOpen(true);
      view.el.scrollIntoView();
      tree.setCurrent(index);
    });
    const list = h('div', { class: 'files' }, ...this.views.map((v) => v.el));
    this.el.append(toolbar, h('div', { class: 'columns' }, tree.el, list));

    const byElement = new Map<Element, FileView>(this.views.map((v) => [v.el, v]));
    this.observer = new IntersectionObserver(
      (entries) => {
        const near = entries.filter((e) => e.isIntersecting).map((e) => byElement.get(e.target)!);
        if (near.length) this.keepPlace(() => near.forEach((view) => view.render()));
      },
      { rootMargin: '800px 0px' },
    );
    for (const view of this.views) this.observer.observe(view.el);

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
    addEventListener('scroll', onScroll, { passive: true, signal: this.cleanup.signal });

    // So lại (ví dụ bật ẩn khoảng trắng) khi đang đọc giữa chừng: quay về đúng file đó
    if (reading && readingTop <= toolbar.offsetHeight) {
      const path = reading.el.getAttribute('aria-label');
      const same = this.views.find((v) => v.el.getAttribute('aria-label') === path);
      same?.render();
      if (same) scrollBy(0, same.el.getBoundingClientRect().top - readingTop);
    }
  }
}
