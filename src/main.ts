import type { CompareRequest, CompareResponse } from './core/types';
import './style.css';
import { h } from './ui/dom';
import type { Layout, ViewOptions } from './ui/file-view';
import { ResultView } from './ui/result';
import { Side } from './ui/side';
import CompareWorker from './worker?worker&inline';

const $ = (id: string) => document.getElementById(id)!;
const status = $('status');
const result = new ResultView($('result'));
const options: ViewOptions = { layout: 'split', ignoreWhitespace: false };
const before = new Side($('before'), 'Bản trước', refresh);
const after = new Side($('after'), 'Bản sau', refresh);

let requestId = 0;
let worker = startWorker();

function startWorker() {
  const w = new CompareWorker();
  w.onmessage = (event: MessageEvent<CompareResponse>) => receive(event.data);
  w.onerror = () => {
    status.textContent = 'So sánh bị lỗi, có thể do dữ liệu quá lớn. Hãy thử với ít file hơn.';
    worker.terminate();
    worker = startWorker();
  };
  return w;
}

function refresh() {
  requestId++;
  if (!before.sources.length || !after.sources.length) {
    result.clear();
    status.textContent = '';
    // Vẫn đọc bên đã có để báo số file và lỗi sớm
    if (!before.sources.length && !after.sources.length) return;
  } else status.textContent = 'Đang so sánh…';
  const request: CompareRequest = {
    id: requestId,
    before: before.sources,
    after: after.sources,
    ignoreWhitespace: options.ignoreWhitespace,
  };
  worker.postMessage(request);
}

function receive(response: CompareResponse) {
  if (response.id !== requestId) return;
  before.setReport(before.sources.length ? response.before : null);
  after.setReport(after.sources.length ? response.after : null);
  status.textContent = '';
  if (response.comparison) result.show(response.comparison, options, controls);
  else result.clear();
}

function layoutButton(layout: Layout, label: string) {
  const button = h('button', { type: 'button', 'aria-pressed': String(options.layout === layout) }, label);
  button.addEventListener('click', () => {
    options.layout = layout;
    for (const b of layoutGroup.children) b.setAttribute('aria-pressed', String(b === button));
    result.setOptions(options);
  });
  return button;
}

const layoutGroup = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Kiểu hiển thị' });
layoutGroup.append(layoutButton('unified', 'Một cột'), layoutButton('split', 'Hai cột'));
const whitespace = h('input', { type: 'checkbox' });
whitespace.addEventListener('change', () => {
  options.ignoreWhitespace = whitespace.checked;
  refresh();
});
const controls = h('div', { class: 'controls' }, h('label', {}, whitespace, 'Ẩn thay đổi khoảng trắng'), layoutGroup);

// Thả trượt ra ngoài hai ô thì trình duyệt không được mở file đó thay cho trang
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => event.preventDefault());
