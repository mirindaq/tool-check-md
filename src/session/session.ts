import type { Source } from '../core/types';
import { decrypt, encrypt, newKey, pack, unpack } from './pack';

/** github.io dùng chung kho lưu cho mọi trang của một tài khoản, nên mọi khóa đều có tiền tố. */
const PREFIX = 'tool-check-md';
const TAB_KEY = `${PREFIX}.tab`;
const STATE_KEY = `${PREFIX}.state`;
const SEEN_PREFIX = `${PREFIX}.seen.`;
const LOCK_PREFIX = `${PREFIX}.session.`;
const STORE = 'files';
const MAX_BYTES = 300 * 1024 * 1024;
/** Tab đang tải lại nhả khóa trong chốc lát, nên chờ trước khi coi là đã đóng */
const RELOAD_GRACE_MS = 2 * 60 * 1000;
/** Dùng khi trình duyệt không có Web Locks để biết tab nào còn mở */
const FALLBACK_AGE_MS = 24 * 60 * 60 * 1000;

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

/**
 * Giữ phiên làm việc qua lần tải lại trang.
 *
 * Trạng thái nhỏ (góp ý, đã xem) nằm trong sessionStorage. File nằm trong IndexedDB dưới dạng mã hóa,
 * chìa ở sessionStorage: đóng tab là mất chìa, bản mã hóa còn sót được dọn ở lần mở tool sau.
 */
export class Session {
  private queue: Promise<unknown> = Promise.resolve();
  private latest = 0;

  private constructor(
    private id: string,
    private key: Uint8Array<ArrayBuffer>,
  ) {
    addEventListener('pagehide', () => this.touch());
  }

  static async start(): Promise<{ session: Session; sources: SavedSources | null; state: unknown }> {
    let saved: { id: string; key: number[] } | null = null;
    let state: unknown = null;
    try {
      saved = JSON.parse(sessionStorage.getItem(TAB_KEY) ?? 'null');
      state = JSON.parse(sessionStorage.getItem(STATE_KEY) ?? 'null');
    } catch {
      // Kho lưu bị chặn hoặc hỏng: bắt đầu phiên trống
    }

    let sources: SavedSources | null = null;
    if (saved) {
      const { id, key } = saved;
      try {
        const blob = await withStore<Blob | undefined>('readonly', (store) => store.get(id));
        if (blob) sources = unpack(await decrypt(new Uint8Array(key), blob)) as SavedSources;
      } catch {
        // Không đọc lại được file thì vẫn còn góp ý
      }
    }

    // Nhân đôi tab sẽ chép cả sessionStorage; tab sau phải có phiên riêng để không ghi đè lên nhau
    const reuse = saved !== null && (await hold(saved.id));
    const session = reuse
      ? new Session(saved!.id, new Uint8Array(saved!.key))
      : new Session(crypto.randomUUID(), newKey());
    if (!reuse) {
      await hold(session.id);
      if (sources) void session.saveSources(sources);
    }
    session.touch();
    try {
      sessionStorage.setItem(TAB_KEY, JSON.stringify({ id: session.id, key: [...session.key] }));
    } catch {
      // saveState sẽ báo lỗi cho người dùng
    }
    void removeClosed(session.id).catch(() => {});
    return { session, sources, state };
  }

  /** Ghi đồng bộ nên không mất kể cả khi trang tải lại ngay sau đó. */
  saveState(state: unknown): boolean {
    try {
      sessionStorage.setItem(STATE_KEY, JSON.stringify(state));
      return true;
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
        const blob = await encrypt(this.key, pack(sources));
        if (version !== this.latest) return null;
        await withStore('readwrite', (store) => store.put(blob, this.id));
        this.touch();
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

  /** Xóa mọi thứ của phiên này. */
  async clear() {
    this.latest++;
    await this.queue;
    sessionStorage.removeItem(TAB_KEY);
    sessionStorage.removeItem(STATE_KEY);
    localStorage.removeItem(SEEN_PREFIX + this.id);
    await withStore('readwrite', (store) => store.delete(this.id));
  }

  private touch() {
    try {
      if (sessionStorage.getItem(TAB_KEY) || this.latest) localStorage.setItem(SEEN_PREFIX + this.id, String(Date.now()));
    } catch {
      // Chỉ ảnh hưởng tới việc dọn dẹp
    }
  }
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

/** Xóa bản mã hóa của các tab đã đóng. */
async function removeClosed(own: string) {
  const held = navigator.locks && new Set((await navigator.locks.query()).held?.map((lock) => lock.name));
  const maxAge = held ? RELOAD_GRACE_MS : FALLBACK_AGE_MS;
  const ids = new Set((await withStore('readonly', (store) => store.getAllKeys())).map(String));
  for (const name of Object.keys(localStorage)) if (name.startsWith(SEEN_PREFIX)) ids.add(name.slice(SEEN_PREFIX.length));
  for (const id of ids) {
    const seen = Number(localStorage.getItem(SEEN_PREFIX + id) ?? 0);
    if (id === own || held?.has(LOCK_PREFIX + id) || Date.now() - seen < maxAge) continue;
    await withStore('readwrite', (store) => store.delete(id));
    localStorage.removeItem(SEEN_PREFIX + id);
  }
}
