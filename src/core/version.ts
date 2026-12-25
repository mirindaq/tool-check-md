import { unzipSync } from 'fflate';
import { isDocument, isExcel, isJunk, isZip, normalizePath } from './paths';
import type { Doc, RawFile, SideReport, Source } from './types';

const MAX_FILES = 1000;
const MAX_BYTES = 50 * 1024 * 1024;

export interface Version {
  docs: Doc[];
  /** Số cấp thư mục gốc được phép bỏ khi ghép; 0 nếu Bản có nhiều Nguồn */
  strippable: number;
  report: SideReport;
}

/** Zip không bật cờ UTF-8 bị fflate đọc tên theo latin1; khôi phục nếu thực chất là UTF-8. */
function repairZipName(name: string): string {
  if (!/[\x80-\xff]/.test(name) || /[^\x00-\xff]/.test(name)) return name;
  try {
    const bytes = Uint8Array.from(name, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return name;
  }
}

function readZip(bytes: Uint8Array) {
  const nestedZips: string[] = [];
  let skipped = 0;
  const entries = unzipSync(bytes, {
    filter: ({ name }) => {
      if (name.endsWith('/') || isJunk(name)) return false;
      if (isDocument(name)) return true;
      if (isZip(name)) nestedZips.push(repairZipName(name));
      else skipped++;
      return false;
    },
  });
  const files = Object.entries(entries).map(([path, data]) => ({
    path: repairZipName(path),
    bytes: data,
  }));
  return { files, skipped, nestedZips };
}

export function decode(bytes: Uint8Array): { text: string; valid: boolean } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return { text: new TextDecoder('utf-16le').decode(bytes), valid: true };
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return { text: new TextDecoder('utf-16be').decode(bytes), valid: true };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), valid: true };
  } catch {
    return { text: new TextDecoder('utf-8').decode(bytes), valid: false };
  }
}

function commonDirDepth(paths: string[]): number {
  if (!paths.length) return 0;
  const first = paths[0].split('/').slice(0, -1);
  let depth = first.length;
  for (const path of paths) {
    const dirs = path.split('/').slice(0, -1);
    let i = 0;
    while (i < depth && dirs[i] === first[i]) i++;
    depth = i;
  }
  return depth;
}

function summarize(paths: string[]): string {
  const more = paths.length - 3;
  return paths.slice(0, 3).join(', ') + (more > 0 ? ` và ${more} file khác` : '');
}

export function readVersion(sources: Source[]): Version {
  const warnings: string[] = [];
  const errors: string[] = [];
  const nestedZips: string[] = [];
  const raw: RawFile[] = [];
  let skipped = 0;

  for (const source of sources) {
    if (source.kind === 'file') {
      raw.push({ path: source.name, bytes: source.bytes });
      continue;
    }
    try {
      const content = source.kind === 'zip' ? readZip(source.bytes) : source;
      for (const file of content.files) raw.push(file);
      skipped += content.skipped;
      nestedZips.push(...content.nestedZips);
    } catch {
      errors.push(`Không đọc được ${source.name}: zip hỏng, có mật khẩu hoặc dùng kiểu nén lạ.`);
    }
  }

  const seen = new Set<string>();
  const duplicates = new Set<string>();
  const badEncoding: string[] = [];
  let totalBytes = 0;
  const docs = raw.map((file): Doc => {
    const path = normalizePath(file.path);
    if (seen.has(path)) duplicates.add(path);
    seen.add(path);
    totalBytes += file.bytes.length;
    if (isExcel(path)) return { path, kind: 'excel', bytes: file.bytes };
    if (!decode(file.bytes).valid) badEncoding.push(path);
    return { path, kind: 'markdown', bytes: file.bytes };
  });

  if (duplicates.size)
    errors.push(`Trùng đường dẫn giữa các nguồn: ${summarize([...duplicates])}. Hãy bỏ bớt một nguồn.`);
  if (sources.length && !docs.length && !errors.length)
    errors.push('Không tìm thấy file markdown hoặc Excel nào.');
  if (nestedZips.length) warnings.push(`Bỏ qua zip nằm bên trong: ${summarize(nestedZips)}.`);
  if (badEncoding.length)
    warnings.push(`Không phải UTF-8, chữ có thể hiện sai: ${summarize(badEncoding)}.`);
  if (docs.length > MAX_FILES || totalBytes > MAX_BYTES)
    warnings.push('Hơn 1.000 file hoặc 50 MB, so sánh có thể chậm.');

  return {
    docs,
    strippable: sources.length === 1 ? commonDirDepth(docs.map((d) => d.path)) : 0,
    report: { fileCount: docs.length, skipped, warnings, errors },
  };
}
