import type { NoteTarget } from './notes';

export type Layout = 'split' | 'unified';

export interface ViewOptions {
  layout: Layout;
  ignoreWhitespace: boolean;
  excelView: 'grid' | 'list';
}

/** Phần diff bên trong một file, mỗi loại file một kiểu. */
export interface Body {
  readonly el: HTMLElement;
  /** Chiều cao giữ chỗ trước khi dựng */
  readonly estimatedHeight: number;
  draw(options: ViewOptions): void;
  /** Vẽ lại góp ý sau khi có góp ý được thêm, sửa hoặc xóa */
  refreshNotes(): void;
  /** Nội dung hiện tại ở một chỗ góp ý; null nếu chỗ đó không còn */
  contentAt(target: NoteTarget): string | null;
  /** Mở và cuộn tới chỗ được góp ý */
  reveal(target: NoteTarget): void;
}
