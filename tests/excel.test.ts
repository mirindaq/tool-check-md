import { describe, expect, it } from 'vitest';
import { strToU8 } from 'fflate';
import { utils, write, type BookType } from 'xlsx';
import { compare } from '../src/core/compare';
import type { ExcelDiff, Source } from '../src/core/types';
import { columnIndex, columnName } from '../src/core/cells';
import { relativeFormula } from '../src/core/workbook';

type Value = string | number | { t: 'n'; v: number; f?: string; z?: string } | null;
const book = (sheets: Record<string, Value[][]>, name = 'a.xlsx', bookType: BookType = 'xlsx'): Source => {
  const wb = utils.book_new();
  for (const [title, rows] of Object.entries(sheets)) utils.book_append_sheet(wb, utils.aoa_to_sheet(rows), title);
  return { kind: 'file', name, bytes: new Uint8Array(write(wb, { type: 'array', bookType })) };
};
const run = (a: Source[], b: Source[], ignoreWhitespace = false) =>
  compare({ id: 1, before: a, after: b, ignoreWhitespace }).comparison!;
const diff = (a: Record<string, Value[][]>, b: Record<string, Value[][]>) =>
  run([book(a)], [book(b)]).files[0] as ExcelDiff | undefined;
const counts = (s: ExcelDiff['sheets'][number]) => ({
  cells: s.changedCells, addR: s.addedRows, delR: s.deletedRows, addC: s.addedColumns, delC: s.deletedColumns,
});

const HEAD = ['STT', 'Mã', 'Tên', 'Giá'];
const items = (n: number): Value[][] => Array.from({ length: n }, (_, i) => [i + 1, `SP${i}`, `Sản phẩm ${i}`, 1000 + i]);

describe('Excel', () => {
  it('ô sửa được chỉ đúng vị trí', () => {
    const after = items(20);
    after[7][3] = 5;
    const sheet = diff({ S: [HEAD, ...items(20)] }, { S: [HEAD, ...after] })!.sheets[0];
    expect(counts(sheet)).toEqual({ cells: 1, addR: 0, delR: 0, addC: 0, delC: 0 });
    const row = sheet.rows.find((r) => r.changed.length)!;
    expect([row.a!.index, row.changed, row.a!.cells[3].text, row.b!.cells[3].text]).toEqual([8, [3], '1007', '5']);
  });

  it('chèn hàng không làm các hàng dưới bị báo đổi', () => {
    const after = items(20);
    after.splice(5, 0, ['', 'NEW', 'Mới', 1]);
    const sheet = diff({ S: [HEAD, ...items(20)] }, { S: [HEAD, ...after] })!.sheets[0];
    expect(counts(sheet)).toEqual({ cells: 0, addR: 1, delR: 0, addC: 0, delC: 0 });
  });

  it('chèn hàng làm STT đánh lại: ghép theo mã chứ không theo STT', () => {
    for (const n of [20, 500]) {
      const after = items(n);
      after.splice(5, 0, [0, 'NEW', 'Mới', 1]);
      after.forEach((r, i) => (r[0] = i + 1));
      const sheet = diff({ S: [HEAD, ...items(n)] }, { S: [HEAD, ...after] })!.sheets[0];
      expect(counts(sheet)).toEqual({ cells: n - 5, addR: 1, delR: 0, addC: 0, delC: 0 });
      expect(sheet.rows.filter((r) => r.changed.length).every((r) => r.changed.join() === '0')).toBe(true);
    }
  });

  it('chèn và xóa cột không làm mọi hàng bị báo đổi', () => {
    const base = [HEAD, ...items(10)];
    const wide = base.map((r, i) => [r[0], r[1], i ? `ghi chú ${i}` : 'Ghi chú', r[2], r[3]]);
    const added = diff({ S: base }, { S: wide })!.sheets[0];
    expect(counts(added)).toEqual({ cells: 0, addR: 0, delR: 0, addC: 1, delC: 0 });
    expect(added.columns[2]).toEqual({ a: null, b: 2 });
    expect(counts(diff({ S: wide }, { S: base })!.sheets[0])).toMatchObject({ cells: 0, delC: 1 });
  });

  it('đổi cả cột giá vẫn là sửa tại chỗ', () => {
    const after = items(30).map((r) => [r[0], r[1], r[2], (r[3] as number) * 2]);
    expect(counts(diff({ S: [HEAD, ...items(30)] }, { S: [HEAD, ...after] })!.sheets[0])).toEqual({
      cells: 30, addR: 0, delR: 0, addC: 0, delC: 0,
    });
  });

  it('tên cột', () => {
    for (const i of [0, 25, 26, 701, 702, 16383]) {
      expect(columnName(i)).toBe(utils.encode_col(i));
      expect(columnIndex(columnName(i))).toBe(i);
    }
  });

  it('bảng một ô', () => {
    expect(counts(diff({ S: [['cũ']] }, { S: [['mới']] })!.sheets[0])).toMatchObject({ cells: 1, addR: 0, addC: 0 });
  });

  it('công thức: dời theo hàng thì không đổi, sửa công thức cùng kết quả thì có', () => {
    const f = (row: number, op = '+') => ({ t: 'n' as const, v: 4, f: `A${row}${op}B${row}` });
    const before = { S: [['a', 'b', 'c'], [2, 2, f(2)]] as Value[][] };
    const moved = { S: [['a', 'b', 'c'], ['x', 'y', 'z'], [2, 2, f(3)]] as Value[][] };
    expect(counts(diff(before, moved)!.sheets[0])).toMatchObject({ cells: 0, addR: 1 });
    expect(counts(diff(before, { S: [['a', 'b', 'c'], [2, 2, f(2, '*')]] })!.sheets[0])).toMatchObject({ cells: 1 });
    expect(relativeFormula('SUM(A2,$B$1)&"A2"&LOG10(C2)', 1, 0)).toBe('SUM(R[0]C[0],$1$B)&"A2"&LOG10(R[0]C[2])');
  });

  it('chỉ đổi định dạng số thì không tính', () => {
    const cell = (z: string) => ({ S: [['x', { t: 'n' as const, v: 1234.5, z }]] as Value[][] });
    expect(diff(cell('0.00'), cell('#,##0'))).toBeUndefined();
  });

  it('sheet thêm, xóa, đổi tên, giữ nguyên', () => {
    const f = diff(
      { Giữ: [['k', 1]], Cũ: [HEAD, ...items(5)], Bỏ: [['zz', 'yy']] },
      { Giữ: [['k', 1]], Mới: [HEAD, ...items(5)], Thêm: [['hoàn toàn', 'khác']] },
    )!;
    expect(f.unchangedSheets).toEqual(['Giữ']);
    expect(f.sheets.map((s) => [s.status, s.oldName, s.name])).toEqual([
      ['modified', 'Cũ', 'Mới'], ['added', 'Thêm', 'Thêm'], ['deleted', 'Bỏ', 'Bỏ'],
    ]);
  });

  it('đọc được xls, xlsb và so xls với xlsx', () => {
    const data = { S: [HEAD, ...items(5)] };
    for (const type of ['biff8', 'xlsb'] as BookType[]) {
      const name = type === 'xlsb' ? 'a.xlsb' : 'a.xls';
      expect(run([book(data, name, type)], [book(data)]).files).toEqual([]);
    }
  });

  it('file hỏng thì báo lỗi ở file đó, file khác vẫn so được', () => {
    const bad: Source = { kind: 'file', name: 'a.xlsx', bytes: strToU8('không phải excel') };
    const md = (t: string): Source => ({ kind: 'file', name: 'b.md', bytes: strToU8(t) });
    const { files } = run([bad, md('1')], [book({ S: [['x']] }), md('2')]);
    expect(files).toHaveLength(2);
    expect((files[0] as ExcelDiff).error).toContain('bản trước');
  });

  it('không ghép md với Excel', () => {
    const md: Source = { kind: 'file', name: 'a.md', bytes: strToU8('x') };
    expect(run([md], [book({ S: [['x']] })]).files.map((f) => f.status).sort()).toEqual(['added', 'deleted']);
  });

  it('bảng 20.000 hàng đủ nhanh', () => {
    const after = items(20000).map((r, i) => [r[0], r[1], r[2], i % 3 ? r[3] : 0]);
    after.splice(100, 0, [0, 'NEW', 'Mới', 1]);
    const a = book({ S: [HEAD, ...items(20000)] });
    const b = book({ S: [HEAD, ...after] });
    const start = performance.now();
    const f = run([a], [b]).files[0] as ExcelDiff;
    expect(f.sheets[0]).toMatchObject({ addedRows: 1, deletedRows: 0 });
    expect(performance.now() - start).toBeLessThan(10000);
  });
});
