import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { compare } from '../src/core/compare';
import { alignLines, diffWords } from '../src/core/diff';
import { tokenize } from '../src/core/tokens';
import type { MarkdownDiff, Source } from '../src/core/types';

type Tree = Record<string, string>;
const zip = (tree: Tree, name = 'x.zip'): Source => ({
  kind: 'zip',
  name,
  bytes: zipSync(Object.fromEntries(Object.entries(tree).map(([p, t]) => [p, strToU8(t)]))),
});
const folder = (name: string, tree: Tree): Source => ({
  kind: 'folder',
  name,
  files: Object.entries(tree).map(([p, t]) => ({ path: `${name}/${p}`, bytes: strToU8(t) })),
  skipped: 0,
  nestedZips: [],
});
const file = (name: string, text: string): Source => ({ kind: 'file', name, bytes: strToU8(text) });
const run = (before: Source[], after: Source[], ignoreWhitespace = false) =>
  compare({ id: 1, before, after, ignoreWhitespace });
const outline = (r: ReturnType<typeof run>) =>
  r.comparison?.files.map((f) => [f.status, f.oldPath, f.newPath]);

const PROSE = 'Hướng dẫn cài đặt công cụ trên máy cá nhân, gồm ba bước và một phần kiểm tra ở cuối tài liệu.\n';

describe('ghép file', () => {
  it('bỏ thư mục gốc khác tên của hai zip', () => {
    const r = run(
      [zip({ 'docs-v1/api/auth.md': 'a\n', 'docs-v1/README.md': 'same\n' })],
      [zip({ 'docs-v2/api/auth.md': 'b\n', 'docs-v2/README.md': 'same\n' })],
    );
    expect(outline(r)).toEqual([['modified', 'api/auth.md', 'api/auth.md']]);
    expect(r.comparison!.unchanged).toHaveLength(1);
  });

  it('không nhầm folder thật là thư mục gốc', () => {
    const r = run([zip({ 'api/a.md': 'a\n' })], [zip({ 'api/a.md': 'a\n', 'README.md': 'new\n' })]);
    expect(outline(r)).toEqual([['added', null, 'README.md']]);
  });

  it('so được folder với zip', () => {
    const r = run([folder('docs', { 'a.md': '1\n', 'b.md': 'x\n' })], [zip({ 'a.md': '2\n', 'b.md': 'x\n' })]);
    expect(outline(r)).toEqual([['modified', 'a.md', 'a.md']]);
  });

  it('giữ tên folder khi có nhiều nguồn', () => {
    const make = (t: string) => [folder('api', { 'README.md': t }), folder('web', { 'README.md': 'w\n' })];
    expect(outline(run(make('1\n'), make('2\n')))).toEqual([['modified', 'api/README.md', 'api/README.md']]);
  });

  it('báo lỗi khi trùng đường dẫn', () => {
    const r = run([file('a.md', '1'), file('a.md', '2')], [file('a.md', '1')]);
    expect(r.comparison).toBeNull();
    expect(r.before.errors[0]).toContain('a.md');
  });

  it('luôn ghép khi mỗi bên có một file', () => {
    expect(outline(run([file('v1.md', 'cũ\n')], [file('final.md', 'khác hẳn\n')]))).toEqual([
      ['modified', 'v1.md', 'final.md'],
    ]);
  });

  it('nhận ra file đổi chỗ dù sửa vài chữ, và không ghép file khác nội dung', () => {
    const keep = { 'keep.md': 'k\n' };
    const moved = run(
      [zip({ ...keep, 'old/setup.md': PROSE })],
      [zip({ ...keep, 'new/install.md': PROSE.replace('ba bước', 'bốn bước') })],
    );
    expect(outline(moved)).toEqual([['modified', 'old/setup.md', 'new/install.md']]);
    const unrelated = run([zip({ ...keep, 'x.md': PROSE })], [zip({ ...keep, 'y.md': 'Chuyện khác hẳn, không liên quan.\n' })]);
    expect(outline(unrelated)!.map((f) => f[0]).sort()).toEqual(['added', 'deleted']);
  });

  it('chỉ đổi chỗ thì không tính là thay đổi', () => {
    const r = run([zip({ 'k.md': 'k\n', 'A-1/A-1.md': PROSE })], [zip({ 'k.md': 'k\n', 'A-1.md': PROSE })]);
    expect(r.comparison!.files).toEqual([]);
    expect(r.comparison!.unchanged).toHaveLength(2);
  });

  it('xếp folder trước file, cùng thứ tự với cây', () => {
    const paths = ['a.md', 'z/b.md', 'z/y/c.md', 'f10.md', 'f2.md'];
    const make = (t: string) => zip(Object.fromEntries(paths.map((p) => [p, t])));
    expect(outline(run([make('1')], [make('2')]))!.map((f) => f[2])).toEqual(['z/y/c.md', 'z/b.md', 'a.md', 'f2.md', 'f10.md']);
  });

  it('ghép tên tiếng Việt NFD với NFC', () => {
    const r = run([folder('d', { ['tài liệu.md'.normalize('NFD')]: 'a\n', 'b.md': '' })], [folder('d', { 'tài liệu.md': 'a\n', 'b.md': '' })]);
    expect(outline(r)).toEqual([]);
  });
});

describe('đọc nguồn', () => {
  it('bỏ qua file khác md, rác và zip lồng nhau', () => {
    const r = run(
      [zip({ 'a.md': 'a', 'img.png': '', '__MACOSX/._a.md': '', 'node_modules/x/README.md': '', 'in.zip': '' })],
      [file('a.md', 'a')],
    );
    expect(r.before).toMatchObject({ fileCount: 1, skipped: 1, errors: [] });
    expect(r.before.warnings).toEqual([expect.stringContaining('in.zip')]);
  });

  it('báo lỗi khi zip hỏng hoặc không có md', () => {
    const bad: Source = { kind: 'zip', name: 'bad.zip', bytes: strToU8('không phải zip') };
    expect(run([bad], [file('a.md', 'a')]).before.errors[0]).toContain('bad.zip');
    expect(run([zip({ 'a.txt': '' })], [file('a.md', 'a')]).before.errors).toHaveLength(1);
  });

  it('cảnh báo khi không phải UTF-8', () => {
    const latin: Source = { kind: 'file', name: 'a.md', bytes: new Uint8Array([0x63, 0xe9]) };
    expect(run([latin], [file('a.md', 'a')]).before.warnings[0]).toContain('a.md');
  });
});

describe('diff dòng', () => {
  it('bỏ qua CRLF', () => {
    expect(outline(run([file('a.md', 'x\r\ny\r\n')], [file('a.md', 'x\ny\n')]))).toEqual([]);
  });

  it('khoảng trắng tính là thay đổi trừ khi được ẩn', () => {
    const args = [[file('a.md', '- x\n- y\n')], [file('a.md', '- x\n  - y  \n')]] as const;
    expect(run([...args[0]], [...args[1]]).comparison!.files[0]).toMatchObject({ additions: 1, deletions: 1 });
    expect(outline(run([...args[0]], [...args[1]], true))).toEqual([]);
  });

  it('thấy khác biệt xuống dòng cuối file', () => {
    expect(outline(run([file('a.md', 'x\n')], [file('a.md', 'x')]))).toHaveLength(1);
  });

  it('các block phủ kín cả hai file theo thứ tự', () => {
    const [f] = run([file('a.md', 'a\nb\nc\nd\ne\n')], [file('a.md', 'a\nB\nc\ne\nf\n')]).comparison!.files as MarkdownDiff[];
    let a = 0;
    let b = 0;
    for (const block of f.blocks) {
      expect([block.a0, block.b0]).toEqual([a, b]);
      a = block.a1;
      b = block.b1;
    }
    expect([a, b]).toEqual([5, 5]);
    expect([f.additions, f.deletions]).toEqual([2, 2]);
  });
});

describe('diff từ', () => {
  it('tách từ không làm mất ký tự', () => {
    const s = 'Tiếng Việt, 漢字かな & emoji 🎉\t**đậm** ' + 'ế'.normalize('NFD');
    expect(tokenize(s).join('')).toBe(s);
  });

  it('chỉ tô từ đã đổi', () => {
    const { before, after } = diffWords('cài đặt ba bước', 'cài đặt bốn bước', false);
    expect(before.filter((s) => s.changed).map((s) => s.text)).toEqual(['ba']);
    expect(after.filter((s) => s.changed).map((s) => s.text)).toEqual(['bốn']);
  });

  it('ghép đúng dòng đã sửa khi có dòng mới chen trước', () => {
    expect(alignLines(['cài đặt ba bước'], ['đoạn hoàn toàn mới', 'cài đặt bốn bước'])).toEqual([[0, 1]]);
  });
});
