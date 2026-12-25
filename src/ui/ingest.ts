import { isDocument, isJunk, isJunkDir, isZip } from '../core/paths';
import type { RawFile, Source } from '../core/types';

export interface Ingested {
  sources: Source[];
  notices: string[];
}

interface LooseFile {
  path: string;
  file: File;
}

const read = async (file: File) => new Uint8Array(await file.arrayBuffer());

async function fromFiles(files: File[]): Promise<Ingested> {
  const result: Ingested = { sources: [], notices: [] };
  for (const file of files) {
    if (isDocument(file.name)) result.sources.push({ kind: 'file', name: file.name, bytes: await read(file) });
    else if (isZip(file.name)) result.sources.push({ kind: 'zip', name: file.name, bytes: await read(file) });
    else result.notices.push(`Bỏ qua ${file.name}: chỉ nhận zip, folder, file md hoặc Excel.`);
  }
  return result;
}

async function toFolder(name: string, entries: LooseFile[]): Promise<Source> {
  const files: RawFile[] = [];
  const nestedZips: string[] = [];
  let skipped = 0;
  for (const { path, file } of entries) {
    if (isJunk(path)) continue;
    if (isDocument(path)) files.push({ path, bytes: await read(file) });
    else if (isZip(path)) nestedZips.push(path);
    else skipped++;
  }
  return { kind: 'folder', name, files, skipped, nestedZips };
}

async function walkHandle(dir: FileSystemDirectoryHandle, prefix: string, out: LooseFile[]) {
  for await (const [name, handle] of dir.entries()) {
    const path = `${prefix}/${name}`;
    if (handle.kind === 'file') out.push({ path, file: await (handle as FileSystemFileHandle).getFile() });
    else if (!isJunkDir(name)) await walkHandle(handle as FileSystemDirectoryHandle, path, out);
  }
}

async function walkEntry(dir: FileSystemDirectoryEntry, prefix: string, out: LooseFile[]) {
  const reader = dir.createReader();
  // readEntries trả về từng đợt (Chrome: 100 mục), phải gọi tới khi rỗng
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((ok, fail) => reader.readEntries(ok, fail));
    if (!batch.length) return;
    for (const entry of batch) {
      const path = `${prefix}/${entry.name}`;
      if (entry.isFile) {
        const file = await new Promise<File>((ok, fail) => (entry as FileSystemFileEntry).file(ok, fail));
        out.push({ path, file });
      } else if (!isJunkDir(entry.name)) await walkEntry(entry as FileSystemDirectoryEntry, path, out);
    }
  }
}

type HandleItem = DataTransferItem & { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> };

export async function fromDrop(data: DataTransfer): Promise<Ingested> {
  const files: File[] = [];
  const folders: { entry: FileSystemDirectoryEntry; handle?: Promise<FileSystemHandle | null> }[] = [];
  // DataTransfer hết hiệu lực sau await đầu tiên, nên lấy hết tham chiếu trong vòng lặp đồng bộ này
  for (const item of data.items as Iterable<HandleItem>) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry();
    if (entry?.isDirectory) {
      // Chrome mở trang từ file:// thì đọc file qua entry bị EncodingError, chỉ handle chạy được
      const handle = item.getAsFileSystemHandle?.();
      handle?.catch(() => {});
      folders.push({ entry: entry as FileSystemDirectoryEntry, handle });
    } else {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }

  const result = await fromFiles(files);
  for (const { entry, handle } of folders) {
    const entries: LooseFile[] = [];
    try {
      const dir = await handle?.catch(() => null);
      if (dir) await walkHandle(dir as FileSystemDirectoryHandle, entry.name, entries);
      else await walkEntry(entry, entry.name, entries);
      result.sources.push(await toFolder(entry.name, entries));
    } catch {
      result.notices.push(`Trình duyệt không đọc được folder ${entry.name} khi kéo thả. Hãy dùng nút "Chọn folder".`);
    }
  }
  return result;
}

export const fromFilePicker = (files: FileList) => fromFiles([...files]);

export async function fromFolderPicker(files: FileList): Promise<Ingested> {
  if (!files.length) return { sources: [], notices: ['Folder vừa chọn không có file nào.'] };
  const entries = [...files].map((file) => ({ path: file.webkitRelativePath, file }));
  return { sources: [await toFolder(entries[0].path.split('/')[0], entries)], notices: [] };
}
