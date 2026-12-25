import { strToU8 } from 'fflate';
import { utils, write } from 'xlsx';
import { describe, expect, it } from 'vitest';
import { compare } from '../src/core/compare';
import type { Source } from '../src/core/types';

const folder = (files: Record<string, string | Uint8Array>): Source => ({
  kind: 'folder', name: 'd', skipped: 0, nestedZips: [],
  files: Object.entries(files).map(([p, t]) => ({ path: `d/${p}`, bytes: typeof t === 'string' ? strToU8(t) : t })),
});
const run = (a: Parameters<typeof folder>[0], b: Parameters<typeof folder>[0]) =>
  compare({ id: 1, before: [folder(a)], after: [folder(b)], ignoreWhitespace: false }).comparison!.files;
const sheet = (rows: unknown[][]) => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet(rows), 'S');
  return new Uint8Array(write(wb, { type: 'array', bookType: 'xlsx' }));
};

describe('trích đoạn thay đổi', () => {
  it('file khác tên nhưng sửa cùng chữ có chung signature', () => {
    const text = (n: string, step: string) => `# ${n}\n\nBước 4${step} của quy trình ${n} cần kiểm tra.\n`;
    const files = run(
      { 'a.md': text('A', ''), 'b.md': text('B', ''), 'c.md': text('C', '') },
      { 'a.md': text('A', ' (bắt buộc)'), 'b.md': text('B', ' (bắt buộc)'), 'c.md': text('C', ' (tùy chọn)') },
    );
    const [a, b, c] = files.map((f) => f.digest.signature);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(files[0].digest.samples[0].after!.filter((s) => s.changed).map((s) => s.text.trim())).toEqual(['(bắt buộc)']);
  });

  it('dòng dài được cắt quanh chỗ sửa', () => {
    const long = (w: string) => `${'chữ '.repeat(200)}${w} ${'đuôi '.repeat(200)}\n`;
    const [f] = run({ 'a.md': long('cũ') }, { 'a.md': long('mới') });
    const text = f.digest.samples[0].after!.map((s) => s.text).join('');
    expect(text).toContain('mới');
    expect(text.length).toBeLessThan(130);
  });

  it('Excel ghi rõ ô và giá trị; file thêm, xóa không gom nhóm', () => {
    const files = run(
      { 'k.xlsx': sheet([['Tên', 'Giá'], ['A', 1]]), 'x.md': '# Bỏ\n' },
      { 'k.xlsx': sheet([['Tên', 'Giá'], ['A', 2]]), 'y.md': '# Hoàn toàn mới\n' },
    );
    const by = Object.fromEntries(files.map((f) => [f.newPath ?? f.oldPath, f.digest]));
    expect(by['k.xlsx'].samples[0]).toEqual({ label: 'S!B2', before: [{ text: '1', changed: true }], after: [{ text: '2', changed: true }] });
    expect([by['x.md'].signature, by['y.md'].signature]).toEqual([null, null]);
  });
});
