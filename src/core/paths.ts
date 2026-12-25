const JUNK_DIRS = new Set(['__MACOSX', '.git', 'node_modules']);

export const isMarkdown = (path: string) => /\.(md|markdown)$/i.test(path);
export const isExcel = (path: string) => /\.(xlsx|xlsm|xlsb|xls)$/i.test(path);
export const isDocument = (path: string) => isMarkdown(path) || isExcel(path);
export const isZip = (path: string) => /\.zip$/i.test(path);
export const isJunkDir = (name: string) => JUNK_DIRS.has(name);

export function isJunk(path: string): boolean {
  const parts = path.split('/');
  const name = parts.pop()!;
  // ~$ là file khóa tạm Excel tạo ra khi đang mở
  return name === '.DS_Store' || name.startsWith('~$') || name.startsWith('._') || parts.some(isJunkDir);
}

export const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);

/** macOS lưu tên file dạng NFD, nơi khác dùng NFC: chuẩn hóa để cùng tên thì ghép được. */
export const normalizePath = (path: string) =>
  path.replace(/\\/g, '/').replace(/^(\.?\/)+/, '').normalize('NFC');
