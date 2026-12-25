import type { Sample, Span } from '../core/types';
import { h, number } from './dom';
import type { FileView } from './file-view';

const FILES_SHOWN = 5;

function sampleLine({ label, before, after }: Sample) {
  const side = (spans: Span[], tag: 'del' | 'ins') =>
    h(tag, {}, ...spans.map((s) => (s.changed ? h('mark', {}, s.text) : s.text)));
  return h(
    'div',
    { class: 'sample' },
    label ? h('span', { class: 'sample-label' }, label) : null,
    before ? side(before, 'del') : null,
    before && after ? h('span', { class: 'arrow', 'aria-label': 'thành' }, '→') : null,
    after ? side(after, 'ins') : null,
  );
}

function samples(view: FileView) {
  const { file } = view;
  const { samples: list, total } = file.digest;
  if (file.kind === 'excel' && file.error) return h('div', { class: 'samples warning' }, file.error);
  const more = total - list.length;
  return h(
    'div',
    { class: 'samples' },
    ...(list.length ? list.map(sampleLine) : [h('span', { class: 'muted' }, 'Chỉ đổi dòng trống hoặc dấu cách')]),
    file.status === 'modified' && more > 0 ? h('span', { class: 'muted' }, `và ${number(more)} thay đổi khác`) : null,
  );
}

interface Actions {
  isViewed: (view: FileView) => boolean;
  open: (view: FileView) => void;
  setViewed: (views: FileView[], viewed: boolean) => void;
  noteCount: (view: FileView) => number;
}

/** Trang mở đầu: đợt này đổi những gì, file nào sửa giống nhau thì gom lại một chỗ. */
export function renderOverview(views: FileView[], actions: Actions): HTMLElement {
  const name = (view: FileView) =>
    h('button', { type: 'button', class: 'open-file', click: () => actions.open(view) }, view.path);
  const state = (view: FileView) => {
    const notes = actions.noteCount(view);
    return h('span', { class: 'row-state' },
      notes ? h('span', { class: 'tree-count has-notes' }, `${number(notes)} góp ý`) : null,
      actions.isViewed(view) ? h('span', { class: 'done' }, '✓ Đã xem') : null);
  };
  const row = (view: FileView) =>
    h('li', { class: actions.isViewed(view) ? 'is-viewed' : '' }, h('div', { class: 'row-head' }, name(view), state(view)), samples(view));
  const section = (title: string, hint: string, items: HTMLElement[]) =>
    items.length ? h('section', {}, h('h2', {}, title), hint ? h('p', { class: 'muted' }, hint) : null, h('ul', {}, ...items)) : null;

  const groups = new Map<string, FileView[]>();
  for (const view of views) {
    const { signature } = view.file.digest;
    if (!signature) continue;
    const list = groups.get(signature);
    if (list) list.push(view);
    else groups.set(signature, [view]);
  }
  const repeated = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b.length - a.length);
  const grouped = new Set(repeated.flat());

  const groupCard = (group: FileView[]) => {
    const done = group.every(actions.isViewed);
    const files = h('ul', { class: 'group-files' });
    const fill = (all: boolean) =>
      files.replaceChildren(
        ...(all ? group : group.slice(0, FILES_SHOWN)).map((v) => h('li', { class: actions.isViewed(v) ? 'is-viewed' : '' }, name(v), state(v))),
        ...(!all && group.length > FILES_SHOWN
          ? [h('li', {}, h('button', { type: 'button', class: 'link', click: () => fill(true) }, `Hiện thêm ${number(group.length - FILES_SHOWN)} file`))]
          : []),
      );
    fill(false);
    return h('li', { class: `group${done ? ' is-viewed' : ''}` },
      h('div', { class: 'row-head' },
        h('strong', {}, `${number(group.length)} file có cùng thay đổi`),
        h('span', { class: 'group-actions' },
          h('button', { type: 'button', click: () => actions.open(group[0]) }, 'Xem một file mẫu'),
          h('button', { type: 'button', click: () => actions.setViewed(group, !done) }, done ? 'Bỏ đánh dấu cả nhóm' : 'Đã xem cả nhóm'),
        ),
      ),
      samples(group[0]),
      files,
    );
  };

  const ofStatus = (status: string) => views.filter((v) => v.file.status === status && !grouped.has(v));
  const single = ofStatus('modified');
  const added = ofStatus('added');
  const deleted = ofStatus('deleted');
  const parts = [
    section('Sửa giống nhau ở nhiều file', 'Chữ được thêm, bớt ở các file này giống hệt nhau, xem một file là đủ hiểu cả nhóm.', repeated.map(groupCard)),
    section(repeated.length ? `Sửa riêng từng file (${number(single.length)})` : `File sửa (${number(single.length)})`, '', single.map(row)),
    section(`File mới (${number(added.length)})`, '', added.map(row)),
    section(`File bị xóa (${number(deleted.length)})`, '', deleted.map(row)),
  ];
  return h('div', { class: 'overview' }, ...parts.filter((p) => p !== null));
}
