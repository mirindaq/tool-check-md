export interface RawFile {
  path: string;
  bytes: Uint8Array;
}

/** Một zip, folder hoặc file md lẻ người dùng đưa vào. Path của folder gồm cả tên folder gốc. */
export type Source =
  | { kind: 'zip'; name: string; bytes: Uint8Array }
  | { kind: 'folder'; name: string; files: RawFile[]; skipped: number; nestedZips: string[] }
  | { kind: 'file'; name: string; bytes: Uint8Array };

export interface Doc {
  path: string;
  text: string;
}

export interface SideReport {
  fileCount: number;
  skipped: number;
  warnings: string[];
  errors: string[];
}

export type Status = 'added' | 'modified' | 'deleted' | 'renamed';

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

export interface FileDiff {
  status: Status;
  oldPath: string | null;
  newPath: string | null;
  before: TextLines;
  after: TextLines;
  blocks: Block[];
  additions: number;
  deletions: number;
  /** Diff quá phức tạp nên phần giữa được coi là thay toàn bộ */
  approximate: boolean;
}

export interface Comparison {
  files: FileDiff[];
  unchanged: number;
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
