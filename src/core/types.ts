import type { SheetRow } from './cells';

export interface RawFile {
  path: string;
  bytes: Uint8Array;
}

/** Một zip, folder hoặc file lẻ người dùng đưa vào. Path của folder gồm cả tên folder gốc. */
export type Source =
  | { kind: 'zip'; name: string; bytes: Uint8Array }
  | { kind: 'folder'; name: string; files: RawFile[]; skipped: number; nestedZips: string[] }
  | { kind: 'file'; name: string; bytes: Uint8Array };

export interface Doc {
  path: string;
  kind: 'markdown' | 'excel';
  bytes: Uint8Array;
}

export interface SideReport {
  fileCount: number;
  skipped: number;
  warnings: string[];
  errors: string[];
}

export type Status = 'added' | 'modified' | 'deleted';

/** Đoạn dòng liên tiếp [a0,a1) ở Bản trước ứng với [b0,b1) ở Bản sau. */
export interface Block {
  equal: boolean;
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

export interface TextLines {
  lines: string[];
  /** false khi dòng cuối không kết thúc bằng ký tự xuống dòng */
  finalNewline: boolean;
}

/** Chỉ số cột trong Excel ở mỗi bản; null là cột không có ở bản đó. */
export interface ColumnPair {
  a: number | null;
  b: number | null;
}

export interface RowPair {
  a: SheetRow | null;
  b: SheetRow | null;
  /** Vị trí trong SheetDiff.columns của các ô đã sửa */
  changed: number[];
}

export interface SheetDiff {
  name: string;
  oldName: string;
  /** 'unchanged' chỉ dùng khi mở đọc nguyên một file không đổi */
  status: Status | 'unchanged';
  columns: ColumnPair[];
  rows: RowPair[];
  changedCells: number;
  changedRows: number;
  addedRows: number;
  deletedRows: number;
  addedColumns: number;
  deletedColumns: number;
}

export interface Span {
  text: string;
  changed: boolean;
}

interface FileDiffBase {
  /** File bị xóa mà bản sau vẫn còn một file cùng tên tài liệu, nội dung y hệt */
  duplicate?: boolean;
  status: Status;
  oldPath: string | null;
  newPath: string | null;
  /** Số dòng (md) hoặc số hàng (Excel); dòng được sửa tính cả hai bên */
  additions: number;
  deletions: number;
}

export interface MarkdownDiff extends FileDiffBase {
  kind: 'markdown';
  before: TextLines;
  after: TextLines;
  blocks: Block[];
  /** Diff quá phức tạp nên phần giữa được coi là thay toàn bộ */
  approximate: boolean;
}

export interface ExcelDiff extends FileDiffBase {
  kind: 'excel';
  sheets: SheetDiff[];
  unchangedSheets: string[];
  /** Có khi không đọc được file ở một trong hai bản */
  error?: string;
}

export type FileDiff = MarkdownDiff | ExcelDiff;

export interface UnchangedFile {
  oldPath: string;
  newPath: string;
}

export interface Comparison {
  files: FileDiff[];
  unchanged: UnchangedFile[];
}

export interface CompareRequest {
  id: number;
  before: Source[];
  after: Source[];
  ignoreWhitespace: boolean;
}

export interface CompareResponse {
  id: number;
  before: SideReport;
  after: SideReport;
  comparison: Comparison | null;
}

export type Side = 'before' | 'after';

export type Preview =
  | { kind: 'markdown'; path: string; lines: string[] }
  | { kind: 'excel'; path: string; sheets: SheetDiff[]; error?: string };

export interface ReadRequest {
  /** Lần so sánh mà người dùng đang xem */
  id: number;
  side: Side;
  path: string;
}

export type WorkerRequest = { compare: CompareRequest } | ReadRequest;
export type WorkerResponse = { compared: CompareResponse } | { id: number; preview: Preview | null };
