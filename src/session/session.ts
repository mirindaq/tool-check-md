import type { Source } from '../core/types';
import { decrypt, encrypt, newKey, pack, unpack } from './pack';

/** github.io dùng chung kho lưu cho mọi trang của một tài khoản, nên mọi khóa đều có tiền tố. */
const PREFIX = 'tool-check-md';
/** sessionStorage: tab này đang dùng phiên nào */
const TAB_KEY = `${PREFIX}.tab`;
/** localStorage: chìa và lần dùng cuối của từng phiên */
const META_PREFIX = `${PREFIX}.meta.`;
/** localStorage: góp ý, đã xem, tùy chọn của từng phiên */
const STATE_PREFIX = `${PREFIX}.state.`;
const LOCK_PREFIX = `${PREFIX}.session.`;
/** Bản cũ giữ trạng thái trong sessionStorage và chỉ sống theo tab */
const OLD_STATE_KEY = `${PREFIX}.state`;
const OLD_SEEN_PREFIX = `${PREFIX}.seen.`;
const STORE = 'files';
const MAX_BYTES = 300 * 1024 * 1024;
/** Tab bản cũ đang tải lại nhả khóa trong chốc lát, nên chờ trước khi coi là đã đóng */
const RELOAD_GRACE_MS = 2 * 60 * 1000;

interface Meta {
  key: number[];
  seen: number;
}

export interface SavedSources {
  before: Source[];
  after: Source[];
}

export type SaveStatus = 'saved' | 'too-large' | 'failed';

function openDb(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    const request = indexedDB.open(PREFIX, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => ok(request.result);
    request.onerror = () => fail(request.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((ok, fail) => {
      const transaction = db.transaction(STORE, mode);
      const request = run(transaction.objectStore(STORE));
      transaction.oncomplete = () => ok(request.result);
      transaction.onabort = transaction.onerror = () => fail(transaction.error);
    });
  } finally {
    db.close();
  }
}

const sizeOf = (sources: Source[]) =>
  sources.reduce((n, s) => n + (s.kind === 'folder' ? s.files.reduce((m, f) => m + f.bytes.length, 0) : s.bytes.length), 0);

function readJson<T>(storage: () => Storage, name: string): T | null {
  try {
    return JSON.parse(storage().getItem(name) ?? 'null');
  } catch {
    return null; // Kho lưu bị chặn hoặc hỏng
  }
}
const local = () => localStorage;
const perTab = () => sessionStorage;

/**
 * Giữ phiên làm việc trên máy cho tới khi người dùng đổi file hoặc xóa phiên, kể cả khi đã đóng trình duyệt.
 *
 * Trạng thái nhỏ (góp ý, đã xem) nằm trong localStorage, file nằm trong IndexedDB. Mỗi tab đang mở có phiên riêng;
 * tab mới mở lại phiên dùng gần nhất mà không tab nào đang giữ.
 */
export class Session {
  private queue: Promise<unknown> = Promise.resolve();
  private latest = 0;
  private closed = false;

  private constructor(
    private id: string,
    private key: Uint8Array<ArrayBuffer>,
  ) {
    addEventListener('pagehide', () => {
      if (!this.closed && localStorage.getItem(META_PREFIX + id)) this.touch();
    });
  }

  static async start(): Promise<{ session: Session; sources: SavedSources | null; state: unknown }> {
    const tab = readJson<{ id: string; key?: number[] }>(perTab, TAB_KEY);
    if (tab?.key) adoptOldTab(tab.id, tab.key);

    // Nhân đôi tab sẽ chép cả sessionStorage; tab sau phải có phiên riêng để không ghi đè lên nhau
    const own = tab !== null && (await hold(tab.id));
    const from = tab?.id ?? (await holdLatest());
    const meta = from ? readJson<Meta>(local, META_PREFIX + from) : null;
    const state = from ? readJson<unknown>(local, STATE_PREFIX + from) : null;
    let sources: SavedSources | null = null;
    if (from && meta) {
      try {
        const blob = await withStore<Blob | undefined>('readonly', (store) => store.get(from));
        if (blob) sources = unpack(await decrypt(new Uint8Array(meta.key), blob)) as SavedSources;
      } catch {
        // Không đọc lại được file thì vẫn còn góp ý
      }
    }

    const copied = tab !== null && !own;
    const id = from && !copied ? from : crypto.randomUUID();
    const session = new Session(id, meta && !copied ? new Uint8Array(meta.key) : newKey());
    if (id !== from) await hold(id);
    if (copied && state) session.saveState(state);
    if (copied && sources) void session.saveSources(sources);
    try {
      sessionStorage.setItem(TAB_KEY, JSON.stringify({ id }));
    } catch {
      // Tab này sẽ mở lại phiên gần nhất thay vì đúng phiên của nó
    }
    void removeUnreadable(id).catch(() => {});
    return { session, sources, state };
  }

  /** Ghi đồng bộ nên không mất kể cả khi trang đóng ngay sau đó. */
  saveState(state: unknown): boolean {
    try {
      localStorage.setItem(STATE_PREFIX + this.id, JSON.stringify(state));
      return this.touch();
    } catch {
      return false;
    }
  }

  /** Các lần lưu chạy nối tiếp, lần cũ bị bỏ qua nếu đã có lần mới hơn. */
  saveSources(sources: SavedSources): Promise<SaveStatus | null> {
    const version = ++this.latest;
    const job = this.queue.then(async (): Promise<SaveStatus | null> => {
      if (version !== this.latest) return null;
      const size = sizeOf(sources.before) + sizeOf(sources.after);
      try {
        if (!size || size > MAX_BYTES) {
          await withStore('readwrite', (store) => store.delete(this.id));
          return size ? 'too-large' : null;
        }
        // Ghi chìa trước: file không có chìa sẽ bị dọn
        if (!this.touch()) return 'failed';
        const blob = await encrypt(this.key, pack(sources));
        if (version !== this.latest) return null;
        await withStore('readwrite', (store) => store.put(blob, this.id));
        // Xin trình duyệt đừng tự dọn khi máy gần hết chỗ
        void navigator.storage?.persist?.().catch(() => {});
        return 'saved';
      } catch {
        // Hết chỗ hoặc bị chặn: đừng để lại bản cũ không khớp với file đang xem
        await withStore('readwrite', (store) => store.delete(this.id)).catch(() => {});
        return 'failed';
      }
    });
    this.queue = job;
    return job;
  }

  /** Xóa mọi thứ của phiên này. Tab giữ lại tên phiên nên tải lại là trang trống, không mở nhầm phiên khác. */
  async clear() {
    this.latest++;
    await this.queue;
    await withStore('readwrite', (store) => store.delete(this.id));
    this.closed = true;
    localStorage.removeItem(STATE_PREFIX + this.id);
    localStorage.removeItem(META_PREFIX + this.id);
  }

  private touch(): boolean {
    try {
      localStorage.setItem(META_PREFIX + this.id, JSON.stringify({ key: [...this.key], seen: Date.now() } satisfies Meta));
      return true;
    } catch {
      return false;
    }
  }
}

/** Chuyển phiên của tab đang mở từ bản cũ sang chỗ lưu lâu dài. */
function adoptOldTab(id: string, key: number[]) {
  try {
    const state = sessionStorage.getItem(OLD_STATE_KEY);
    if (state) localStorage.setItem(STATE_PREFIX + id, state);
    localStorage.setItem(META_PREFIX + id, JSON.stringify({ key, seen: Date.now() } satisfies Meta));
    sessionStorage.removeItem(OLD_STATE_KEY);
    localStorage.removeItem(OLD_SEEN_PREFIX + id);
  } catch {
    // Hết chỗ hoặc bị chặn: saveState sẽ báo cho người dùng
  }
}

/** Phiên dùng gần nhất mà không tab nào đang mở. */
async function holdLatest(): Promise<string | null> {
  let ids: string[] = [];
  try {
    const seen = (id: string) => readJson<Meta>(local, META_PREFIX + id)?.seen ?? 0;
    ids = Object.keys(localStorage)
      .filter((name) => name.startsWith(META_PREFIX))
      .map((name) => name.slice(META_PREFIX.length))
      .sort((a, b) => seen(b) - seen(a));
  } catch {
    // Kho lưu bị chặn
  }
  const open = navigator.locks && new Set((await navigator.locks.query()).held?.map((lock) => lock.name));
  for (const id of ids) if (!open?.has(LOCK_PREFIX + id) && (await hold(id))) return id;
  return null;
}

/** Giữ khóa mang tên phiên suốt đời tab. Trả về false nếu tab khác đang giữ. */
function hold(id: string): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise((done) => {
    navigator.locks
      .request(LOCK_PREFIX + id, { signal: AbortSignal.timeout(500) }, () => {
        done(true);
        return new Promise(() => {});
      })
      .catch((error: DOMException) => done(error.name !== 'TimeoutError' && error.name !== 'AbortError'));
  });
}

/** Xóa file của bản cũ mà chìa đã mất theo tab, vì không ai đọc lại được nữa. */
async function removeUnreadable(own: string) {
  const held = new Set((await navigator.locks?.query())?.held?.map((lock) => lock.name));
  for (const key of await withStore('readonly', (store) => store.getAllKeys())) {
    const id = String(key);
    const seen = Number(localStorage.getItem(OLD_SEEN_PREFIX + id) ?? 0);
    if (id === own || held.has(LOCK_PREFIX + id) || localStorage.getItem(META_PREFIX + id) || Date.now() - seen < RELOAD_GRACE_MS) continue;
    await withStore('readwrite', (store) => store.delete(id));
    localStorage.removeItem(OLD_SEEN_PREFIX + id);
  }
}
