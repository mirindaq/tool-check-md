import { strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { compare, comparePairs } from '../src/core/compare';
import { documentName, groupDocuments } from '../src/core/documents';
import { readDocument } from '../src/core/preview';
import type { Source } from '../src/core/types';

const folder = (files: Record<string, string>): Source => ({
  kind: 'folder', name: 'd', skipped: 0, nestedZips: [],
  files: Object.entries(files).map(([p, t]) => ({ path: `d/${p}`, bytes: strToU8(t) })),
});

describe('gom theo tài liệu', () => {
  it('bỏ phần đánh dấu bản sao nhưng giữ năm', () => {
    expect(['a/PER-002-003 (1).md', 'PER-002-003(2).md', 'PER-002-003 - Copy (1).md', 'PER-002-003.md'].map(documentName)).toEqual(Array(4).fill('PER-002-003'));
    expect(documentName('Báo cáo (2024).xlsx')).toBe('Báo cáo (2024)');
  });

  it('file không đổi vẫn hiện, tài liệu không có gì đổi thì bỏ', () => {
    const { files, unchanged } = compare({
      id: 1, ignoreWhitespace: false,
      before: [folder({ 'P/P.md': '# gốc\n', 'P/P (1).md': 'bản sao một nội dung khác hẳn\n', 'Q/Q.md': 'q\n', 'S/S.md': 'cũ\n' })],
      after: [folder({ 'P/P.md': '# gốc\n', 'Q/Q.md': 'q\n', 'S/S.md': 'mới\n', 'T/T.md': 'thêm vào hoàn toàn\n' })],
    }).comparison!;
    const brief = groupDocuments(files, unchanged).map((g) => [g.name, g.before.map((e) => `${e.path}:${e.state}`), g.after.map((e) => `${e.path}:${e.state}`)]);
    expect(brief).toEqual([
      ['P', ['P/P (1).md:deleted', 'P/P.md:unchanged'], ['P/P.md:unchanged']],
      ['S', ['S/S.md:modified'], ['S/S.md:modified']],
      ['T', [], ['T/T.md:added']],
    ]);
  });

  it('hai file trùng tên ở bản trước: biết bản sau dùng file nào, file bỏ có giống không', () => {
    const text = (x: string) => `# Quy trình\n\nNội dung chung của tài liệu này.\n${x}\n`;
    const run = (dropped: string) => {
      const { files, unchanged } = compare({
        id: 1, ignoreWhitespace: false,
        before: [folder({ 'A/A.md': dropped, 'T/A/A.md': text('bản mới'), 'Z/Z.md': 'z\n' })],
        after: [folder({ 'A.md': text('bản mới'), 'Z/Z.md': 'z\n' })],
      }).comparison!;
      return groupDocuments(files, unchanged)[0];
    };
    const differs = run(text('bản cũ hơn'));
    expect(differs.before.map((e) => [e.path, e.other, !!e.duplicate])).toEqual([['A/A.md', null, false], ['T/A/A.md', 'A.md', false]]);
    expect(differs.after.map((e) => [e.path, e.other, e.state])).toEqual([['A.md', 'T/A/A.md', 'unchanged']]);
    expect(run(text('bản mới')).before.map((e) => !!e.duplicate)).toEqual([true, false]);
  });

  it('đọc được nguyên văn file không đổi ở cả hai bản', () => {
    const { response, pairs } = comparePairs({ id: 1, ignoreWhitespace: false, before: [folder({ 'T/A.md': '# A\nmột\n', 'x.md': 'x\n' })], after: [folder({ 'A.md': '# A\nmột\n', 'x.md': 'y\n' })] });
    expect(response.comparison!.unchanged).toEqual([{ oldPath: 'T/A.md', newPath: 'A.md' }]);
    const expected = { kind: 'markdown', lines: ['# A', 'một'] };
    expect(readDocument(pairs, 'before', 'T/A.md')).toMatchObject(expected);
    expect(readDocument(pairs, 'after', 'A.md')).toMatchObject(expected);
    expect(readDocument(pairs, 'after', 'T/A.md')).toBeNull();
  });
});
