import type { CompareRequest, CompareResponse, WorkerRequest, WorkerResponse } from './core/types';
import './style.css';
import type { Layout, ViewOptions } from './ui/body';
import { Session } from './session/session';
import { h } from './ui/dom';
import { ResultView, type ReviewState } from './ui/result';
import { Side } from './ui/side';
import CompareWorker from './worker?worker&inline';

const $ = (id: string) => document.getElementById(id)!;
const status = $('status');
const sides = document.querySelector<HTMLElement>('.sides')!;
const header = document.querySelector<HTMLElement>('.top')!;
const changeButton = h('button', { type: 'button', class: 'change', hidden: true, click: () => setCompact(false) }, 'Đổi file');
sides.append(changeButton);
const result = new ResultView($('result'));
const options: ViewOptions = { layout: 'split', ignoreWhitespace: false, excelView: 'list' };
const before = new Side($('before'), 'Bản trước', changeSources);
const after = new Side($('after'), 'Bản sau', changeSources);

let requestId = 0;
let worker = startWorker();

function startWorker() {
  const w = new CompareWorker();
  w.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
    if ('compared' in data) receive(data.compared);
    else if (data.id === requestId && data.preview) result.read(data.preview);
  };
  w.onerror = () => {
    status.textContent = 'So sánh bị lỗi, có thể do dữ liệu quá lớn. Hãy thử với ít file hơn.';
    worker.terminate();
    worker = startWorker();
  };
  return w;
}

/** Có kết quả thì thu gọn phần chọn file, nhường chỗ cho nội dung cần xem. */
function setCompact(compact: boolean) {
  header.classList.toggle('compact', compact);
  changeButton.hidden = !compact;
}

let session: Session | null = null;
let stateSaved = true;

interface SavedState {
  options: ViewOptions;
  review: ReviewState;
}

function saveState() {
  if (!session) return;
  stateSaved = session.saveState({ options, review: result.exportState() } satisfies SavedState);
  showSession();
}

async function saveSources() {
  if (!session) return;
  showSession('Đang lưu tạm…');
  const saved = await session.saveSources({ before: before.sources, after: after.sources });
  if (saved === 'saved') showSession('Đã lưu tạm trong tab này');
  else if (saved === 'too-large') showSession('File trên 300 MB nên không lưu tạm được. Tải lại trang thì góp ý còn, file phải thả lại.');
  else if (saved === 'failed') showSession('Trình duyệt không lưu tạm được file. Tải lại trang thì góp ý còn, file phải thả lại.');
}

function showSession(text?: string) {
  const inUse = before.sources.length > 0 || after.sources.length > 0 || result.noteCount > 0;
  document.querySelector<HTMLElement>('.session')!.hidden = !inUse;
  if (!stateSaved) text = 'Trình duyệt không lưu tạm được góp ý. Hãy copy ra trước khi tải lại trang.';
  if (text !== undefined) $('session-status').textContent = text;
}

/** Mở lại phiên của tab này nếu vừa tải lại trang. */
async function restoreSession() {
  const started = await Session.start();
  session = started.session;
  const touched = before.sources.length > 0 || after.sources.length > 0;
  const state = started.state as SavedState | null;
  if (state && !touched) {
    Object.assign(options, state.options);
    result.importState(state.review);
    syncControls();
  }
  if (touched) {
    // Người dùng đã thả file mới trong lúc chờ: giữ file mới
    saveState();
    return saveSources();
  }
  if (started.sources) {
    before.restore(started.sources.before);
    after.restore(started.sources.after);
    refresh();
    showSession('Đã mở lại phiên trước');
  } else if (result.noteCount) {
    showSession('Góp ý vẫn còn. Thả lại file để xem tiếp.');
  }
}

$('clear-session').addEventListener('click', async () => {
  const count = result.noteCount;
  if (count && !confirm(`Xóa phiên sẽ xóa cả ${count} góp ý. Tiếp tục?`)) return;
  const closing = session;
  session = null;
  try {
    await closing?.clear();
    location.reload();
  } catch {
    session = closing;
    showSession('Chưa xóa được bản lưu tạm. Hãy thử lại, hoặc xóa dữ liệu trang trong cài đặt trình duyệt.');
  }
});

addEventListener('beforeunload', (event) => {
  if (!stateSaved && result.noteCount) event.preventDefault();
});

function changeSources() {
  // Đang xem mà đổi file thì phải duyệt lại; mới thả lại file sau khi tải trang thì không
  if ($('result').hasChildNodes()) result.resetViewed();
  refresh();
  saveState();
  void saveSources();
}

const send = (request: WorkerRequest) => worker.postMessage(request);

function refresh() {
  requestId++;
  if (!before.sources.length || !after.sources.length) {
    result.clear();
    status.textContent = '';
    setCompact(false);
    // Vẫn đọc bên đã có để báo số file và lỗi sớm
    if (!before.sources.length && !after.sources.length) return;
  } else status.textContent = 'Đang so sánh…';
  const request: CompareRequest = {
    id: requestId,
    before: before.sources,
    after: after.sources,
    ignoreWhitespace: options.ignoreWhitespace,
  };
  send({ compare: request });
}

function receive(response: CompareResponse) {
  if (response.id !== requestId) return;
  before.setReport(before.sources.length ? response.before : null);
  after.setReport(after.sources.length ? response.after : null);
  status.textContent = '';
  const wasShowing = $('result').hasChildNodes();
  if (response.comparison) {
    if (!wasShowing) setCompact(true);
    result.show(response.comparison, options, controls);
  } else {
    setCompact(false);
    result.clear();
  }
}

function layoutButton(layout: Layout, label: string) {
  const button = h('button', { type: 'button', 'data-layout': layout }, label);
  button.addEventListener('click', () => {
    options.layout = layout;
    syncControls();
    result.setOptions(options);
    saveState();
  });
  return button;
}

const layoutGroup = h('div', { class: 'segmented', role: 'group', 'aria-label': 'Kiểu hiển thị' });
layoutGroup.append(layoutButton('unified', 'Một cột'), layoutButton('split', 'Hai cột'));
const whitespace = h('input', { type: 'checkbox' });
whitespace.addEventListener('change', () => {
  options.ignoreWhitespace = whitespace.checked;
  refresh();
  saveState();
});
const controls = h('div', { class: 'controls' }, h('label', {}, whitespace, 'Bỏ qua khác biệt chỉ do dấu cách'), h('div', { class: 'menu-row' }, 'Bố cục', layoutGroup));

function syncControls() {
  for (const button of layoutGroup.querySelectorAll('button'))
    button.setAttribute('aria-pressed', String(button.dataset.layout === options.layout));
  whitespace.checked = options.ignoreWhitespace;
}
syncControls();

result.onState = saveState;
result.onRead = (side, path) => send({ id: requestId, side, path });
void restoreSession();

// Thả trượt ra ngoài hai ô thì trình duyệt không được mở file đó thay cho trang
addEventListener('dragover', (event) => event.preventDefault());
addEventListener('drop', (event) => event.preventDefault());
