import { h } from './dom';

export type NoteTarget =
  | { kind: 'file' }
  | { kind: 'line'; side: 'a' | 'b'; line: number }
  | { kind: 'cell'; sheet: string; side: 'a' | 'b'; row: number; column: number };

export interface Anchor {
  file: string;
  target: NoteTarget;
  /** Vị trí ghi cho người đọc, ví dụ "Dòng 12" hay "Tồn kho!F4" */
  label: string;
  /** Nội dung tại chỗ được góp ý */
  quote: string;
  /** Nội dung của dòng hoặc ô lúc góp ý, để biết về sau nó có đổi không */
  content: string;
}

const MAX_CONTENT = 2000;
/** Cắt ngắn nội dung giữ kèm góp ý. */
export const clip = (text: string) => text.slice(0, MAX_CONTENT);

export interface Note {
  anchor: Anchor;
  text: string;
  /** Có khi đang soạn hoặc sửa */
  draft?: string;
}

const MAX_QUOTE = 160;
const keyOf = (file: string, target: NoteTarget) => JSON.stringify([file, Object.values(target)]);

/** Góp ý của người duyệt. */
export class Notes {
  private notes = new Map<string, Note>();
  private focusKey: string | null = null;
  onChange: (file: string) => void = () => {};
  /** Gọi sau mỗi lần gõ phím trong ô soạn */
  onDraft: () => void = () => {};
  onJump: (anchor: Anchor) => void = () => {};
  /** Nội dung hiện tại ở một chỗ; null nếu chỗ đó không còn trong phần thay đổi */
  contentAt: (file: string, target: NoteTarget) => string | null = () => null;

  export = (): Note[] => [...this.notes.values()];

  import(notes: Note[]) {
    this.notes = new Map(notes.map((note) => [keyOf(note.anchor.file, note.anchor.target), note]));
  }

  private warning({ file, target, content }: Anchor): string | null {
    const now = this.contentAt(file, target);
    if (now === null) return 'Chỗ này không còn trong phần thay đổi';
    return now === content ? null : 'Nội dung đã đổi từ lúc góp ý';
  }

  private warningTag(anchor: Anchor) {
    const text = this.warning(anchor);
    return text ? h('span', { class: 'note-stale' }, text) : null;
  }

  private saved() {
    return [...this.notes.values()].filter((n) => n.text);
  }

  get count() {
    return this.saved().length;
  }

  countIn = (file: string) => this.saved().filter((n) => n.anchor.file === file).length;

  /** Các chỗ có góp ý hoặc đang soạn trong một file. */
  anchorsIn = (file: string) => [...this.notes.values()].map((n) => n.anchor).filter((a) => a.file === file);

  has = (file: string, target: NoteTarget) => this.notes.has(keyOf(file, target));

  /** Mở ô soạn góp ý tại một chỗ. */
  open(anchor: Anchor) {
    const key = keyOf(anchor.file, anchor.target);
    const note = this.notes.get(key) ?? { anchor, text: '' };
    note.draft ??= note.text;
    this.notes.set(key, note);
    this.focusKey = key;
    this.onChange(anchor.file);
  }

  private save(key: string, note: Note) {
    note.text = (note.draft ?? '').trim();
    delete note.draft;
    if (!note.text) this.notes.delete(key);
    this.onChange(note.anchor.file);
  }

  private remove(key: string, note: Note) {
    this.notes.delete(key);
    this.onChange(note.anchor.file);
  }

  /** Khung hiển thị hoặc soạn góp ý; null nếu chỗ này chưa có. */
  box(file: string, target: NoteTarget): HTMLElement | null {
    const key = keyOf(file, target);
    const note = this.notes.get(key);
    if (!note) return null;
    const { label } = note.anchor;
    if (note.draft === undefined)
      return h(
        'div',
        { class: 'note-box' },
        h('span', { class: 'note-label' }, label),
        this.warningTag(note.anchor),
        h('p', {}, note.text),
        h('div', { class: 'note-actions' },
          h('button', { type: 'button', click: () => this.open(note.anchor) }, 'Sửa'),
          h('button', { type: 'button', click: () => this.remove(key, note) }, 'Xóa'),
        ),
      );

    const cancel = () => {
      delete note.draft;
      if (!note.text) this.notes.delete(key);
      this.onChange(file);
    };
    const input = h('textarea', { rows: 3, 'aria-label': `Góp ý cho ${label}`, placeholder: 'Viết góp ý…' });
    input.value = note.draft;
    input.addEventListener('input', () => {
      note.draft = input.value;
      this.onDraft();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) this.save(key, note);
      else if (event.key === 'Escape') cancel();
      else return;
      event.preventDefault();
    });
    if (this.focusKey === key) {
      this.focusKey = null;
      setTimeout(() => input.focus({ preventScroll: true }));
    }
    return h(
      'div',
      { class: 'note-box editing' },
      h('span', { class: 'note-label' }, label),
      input,
      h('div', { class: 'note-actions' },
        h('button', { type: 'button', class: 'primary', title: 'Ctrl + Enter', click: () => this.save(key, note) }, 'Lưu góp ý'),
        h('button', { type: 'button', title: 'Esc', click: cancel }, 'Hủy'),
      ),
    );
  }

  /** Toàn bộ góp ý dạng chữ để dán vào chat, email. */
  toText(): string {
    const byFile = new Map<string, Note[]>();
    for (const note of this.saved()) {
      const list = byFile.get(note.anchor.file);
      if (list) list.push(note);
      else byFile.set(note.anchor.file, [note]);
    }
    return [...byFile]
      .map(([file, notes]) => {
        const items = notes.map(({ anchor, text }) => {
          const flat = anchor.quote.replace(/\s+/g, ' ').trim();
          const quote = flat.length > MAX_QUOTE ? `${flat.slice(0, MAX_QUOTE)}…` : flat;
          const warning = this.warning(anchor);
          return `- ${anchor.label}${quote ? `: “${quote}”` : ''}${warning ? ` (${warning.toLowerCase()})` : ''}\n  ${text.replace(/\n/g, '\n  ')}`;
        });
        return `${file}\n${items.join('\n')}`;
      })
      .join('\n\n');
  }

  /** Danh sách mọi góp ý, bấm vào để tới đúng chỗ. */
  list(): HTMLElement {
    const notes = [...this.notes].filter(([, n]) => n.text);
    if (!notes.length)
      return h('p', { class: 'muted' }, 'Chưa có góp ý. Khi duyệt, bấm vào số dòng, một ô Excel hoặc nút “Góp ý cả file” để viết.');
    return h('ul', { class: 'note-list' }, ...notes.map(([key, note]) =>
      h('li', {},
        h('button', { type: 'button', class: 'jump', click: () => this.onJump(note.anchor) },
          note.anchor.file, h('span', { class: 'muted' }, note.anchor.label)),
        h('div', {}, this.warningTag(note.anchor), h('p', {}, note.text)),
        h('button', { type: 'button', class: 'remove', 'aria-label': `Xóa góp ý ${note.anchor.label}`, click: () => this.remove(key, note) }, '×'),
      )));
  }
}
