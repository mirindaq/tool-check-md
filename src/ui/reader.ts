import type { ExcelDiff, Preview } from '../core/types';
import { h } from './dom';
import { ExcelBody } from './excel-body';
import { Notes } from './notes';

/** Khung đọc nguyên văn một file không đổi. Đóng lại là về đúng chỗ đang duyệt. */
export function openReader(preview: Preview): HTMLDialogElement {
  const { path } = preview;
  const at = path.lastIndexOf('/');
  const body = h('div', { class: 'reader-body' });
  const dialog = h('dialog', { class: 'reader', 'aria-label': path },
    h('header', {},
      h('div', {}, h('h2', {}, path.slice(at + 1)), h('p', { class: 'muted' }, [path.slice(0, Math.max(0, at)), 'Không đổi giữa hai bản'].filter(Boolean).join(' · '))),
      h('button', { type: 'button', click: () => dialog.close() }, 'Đóng')),
    body);
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  document.body.append(dialog);
  dialog.showModal();

  if (preview.kind === 'markdown') {
    if (preview.lines.length) body.append(h('table', { class: 'unified' }, h('colgroup', {}, h('col', { class: 'num' }), h('col', { class: 'code' })),
      h('tbody', {}, ...preview.lines.map((line, i) => h('tr', {}, h('td', { class: 'num line' }, String(i + 1)), h('td', { class: 'code' }, line))))));
    else body.append(h('p', { class: 'note' }, 'File rỗng.'));
  } else {
    const file: ExcelDiff = { kind: 'excel', status: 'modified', oldPath: path, newPath: path, additions: 0, deletions: 0, unchangedSheets: [], sheets: preview.sheets, error: preview.error };
    // Chỉ để đọc nên không gắn với góp ý của phiên
    const excel = new ExcelBody(file, path, new Notes());
    body.append(excel.el);
    excel.draw({ layout: 'unified', ignoreWhitespace: false, excelView: 'grid' });
  }
  return dialog;
}
