import { alignBy, diffKeys, similarity } from './diff';
import type { ColumnPair, RowPair, SheetDiff } from './types';
import type { Cell, Sheet, SheetRow } from './cells';
import { relativeFormula } from './workbook';

const ROW_SIMILARITY = 0.3;
const COLUMN_SIMILARITY = 0.5;
const SHEET_SIMILARITY = 0.5;
const SAMPLE_ROWS = 2000;
const KEY_CANDIDATES = 3;

/** Bảng đã rút gọn: khóa so sánh của từng ô, theo hàng rồi theo cột có dữ liệu. */
interface Grid {
  rows: SheetRow[];
  columns: number[];
  keys: string[][];
}

function toGrid(sheet: Sheet, ignoreWhitespace: boolean): Grid {
  const used = new Set<number>();
  for (const row of sheet.rows) row.cells.forEach((_, c) => used.add(c));
  const columns = [...used].sort((x, y) => x - y);
  const key = (cell: Cell | undefined, row: number, column: number) => {
    if (!cell) return '';
    const value = cell.raw ?? cell.text;
    const text = ignoreWhitespace ? value.replace(/\s+/g, '') : value;
    return cell.formula ? `${text}\0${relativeFormula(cell.formula, row, column)}` : text;
  };
  return {
    rows: sheet.rows,
    columns,
    keys: sheet.rows.map((row) => columns.map((c) => key(row.cells[c], row.index, c))),
  };
}

/** Ghép phần còn lại giữa các mốc: hai đoạn dài bằng nhau thì coi là sửa tại chỗ. */
function fillEqualRuns(n: number, m: number, pairs: [number, number][]): [number, number][] {
  const result: [number, number][] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...pairs, [n, m] as [number, number]]) {
    if (x - i === y - j) for (let k = 0; k < x - i; k++) result.push([i + k, j + k]);
    if (x < n || y < m) result.push([x, y]);
    i = x + 1;
    j = y + 1;
  }
  return result;
}

function pairColumns(a: Grid, b: Grid): ColumnPair[] {
  const valuesOf = (g: Grid) =>
    g.columns.map((_, c) => g.keys.slice(0, SAMPLE_ROWS).map((row) => row[c]).filter(Boolean));
  const va = valuesOf(a);
  const vb = valuesOf(b);
  const sameHeader = (i: number, j: number) => va[i][0] !== undefined && va[i][0] === vb[j][0];
  const pairs = fillEqualRuns(
    va.length,
    vb.length,
    alignBy(
      va.length,
      vb.length,
      (i, j) => (similarity(va[i], vb[j]) + (sameHeader(i, j) ? 1 : 0)) / 2,
      COLUMN_SIMILARITY / 2,
    ),
  );
  return merge(va.length, vb.length, pairs).map(([i, j]) => ({
    a: i === null ? null : a.columns[i],
    b: j === null ? null : b.columns[j],
  }));
}

/** Trộn hai dãy theo các cặp đã ghép; phần lẻ của bản trước đứng trước. */
function merge(n: number, m: number, pairs: [number, number][]): [number | null, number | null][] {
  const result: [number | null, number | null][] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...pairs, [n, m] as [number, number]]) {
    while (i < x) result.push([i++, null]);
    while (j < y) result.push([null, j++]);
    if (x < n && y < m) result.push([i++, j++]);
  }
  return result;
}

function rowSimilarity(a: string[], b: string[]): number {
  let same = 0;
  let filled = 0;
  for (let c = 0; c < a.length; c++) {
    if (!a[c] && !b[c]) continue;
    filled++;
    if (a[c] === b[c]) same++;
  }
  return filled ? same / filled : 0;
}

/**
 * Ghép các hàng trong một đoạn thay đổi. Thử lần lượt vài cột có giá trị không trùng (mã, tên...)
 * làm khóa rồi giữ cách cho nhiều ô giống nhau nhất: cột STT cũng không trùng nhưng ghép theo nó
 * sẽ lệch hết khi có hàng chen giữa.
 */
function pairRows(a: string[][], b: string[][]): [number, number][] {
  const direct = (rowsA: string[][], rowsB: string[][]) =>
    alignBy(rowsA.length, rowsB.length, (i, j) => rowSimilarity(rowsA[i], rowsB[j]), ROW_SIMILARITY);
  const score = (pairs: [number, number][]) => pairs.reduce((n, [i, j]) => n + rowSimilarity(a[i], b[j]), 0);

  const once = (rows: string[][], c: number) => {
    const counts = new Map<string, number>();
    for (const row of rows) if (row[c]) counts.set(row[c], (counts.get(row[c]) ?? 0) + 1);
    return new Set([...counts].filter(([, n]) => n === 1).map(([v]) => v));
  };
  const candidates = (a[0] ?? [])
    .map((_, c) => {
      const inB = once(b, c);
      let shared = 0;
      for (const value of once(a, c)) if (inB.has(value)) shared++;
      return { c, shared };
    })
    .filter(({ shared }) => shared > 0 && shared >= Math.min(a.length, b.length) * 0.3)
    .sort((x, y) => y.shared - x.shared)
    .slice(0, KEY_CANDIDATES);

  let best = direct(a, b);
  let bestScore = score(best);
  for (const { c } of candidates) {
    const pairs: [number, number][] = [];
    for (const block of diffKeys(a.map((r) => r[c]), b.map((r) => r[c])).blocks) {
      if (block.equal) for (let k = 0; k < block.a1 - block.a0; k++) pairs.push([block.a0 + k, block.b0 + k]);
      else
        for (const [i, j] of direct(a.slice(block.a0, block.a1), b.slice(block.b0, block.b1)))
          pairs.push([block.a0 + i, block.b0 + j]);
    }
    const total = score(pairs);
    if (total > bestScore) {
      best = pairs;
      bestScore = total;
    }
  }
  return fillEqualRuns(a.length, b.length, best);
}

function diffSheet(before: Sheet, after: Sheet, ignoreWhitespace: boolean): SheetDiff {
  const a = toGrid(before, ignoreWhitespace);
  const b = toGrid(after, ignoreWhitespace);
  const columns = pairColumns(a, b);
  const shared = columns.flatMap((pair, position) =>
    pair.a === null || pair.b === null
      ? []
      : [{ position, a: a.columns.indexOf(pair.a), b: b.columns.indexOf(pair.b) }],
  );
  const ka = a.keys.map((row) => shared.map((c) => row[c.a]));
  const kb = b.keys.map((row) => shared.map((c) => row[c.b]));

  const rows: RowPair[] = [];
  const { blocks } = diffKeys(ka.map((r) => r.join('\x01')), kb.map((r) => r.join('\x01')));
  for (const block of blocks) {
    const n = block.a1 - block.a0;
    const m = block.b1 - block.b0;
    const pairs: [number | null, number | null][] = block.equal
      ? Array.from({ length: n }, (_, k) => [k, k])
      : merge(n, m, pairRows(ka.slice(block.a0, block.a1), kb.slice(block.b0, block.b1)));
    for (const [i, j] of pairs) {
      const x = i === null ? null : block.a0 + i;
      const y = j === null ? null : block.b0 + j;
      rows.push({
        a: x === null ? null : a.rows[x],
        b: y === null ? null : b.rows[y],
        changed:
          x === null || y === null || block.equal
            ? []
            : shared.flatMap((c, k) => (ka[x][k] === kb[y][k] ? [] : [c.position])),
      });
    }
  }
  return {
    name: after.name,
    oldName: before.name,
    status: 'modified',
    columns,
    rows,
    changedCells: rows.reduce((n, r) => n + r.changed.length, 0),
    changedRows: rows.filter((r) => r.changed.length).length,
    addedRows: rows.filter((r) => !r.a).length,
    deletedRows: rows.filter((r) => !r.b).length,
    addedColumns: columns.filter((c) => c.a === null).length,
    deletedColumns: columns.filter((c) => c.b === null).length,
  };
}

/** Một sheet không so với gì cả, để đọc nguyên văn. */
export function plainSheet(sheet: Sheet): SheetDiff {
  const { columns } = toGrid(sheet, false);
  return {
    name: sheet.name,
    oldName: sheet.name,
    status: 'unchanged',
    columns: columns.map((c) => ({ a: c, b: c })),
    rows: sheet.rows.map((row) => ({ a: row, b: row, changed: [] })),
    changedCells: 0,
    changedRows: 0,
    addedRows: 0,
    deletedRows: 0,
    addedColumns: 0,
    deletedColumns: 0,
  };
}

function oneSided(sheet: Sheet, status: 'added' | 'deleted'): SheetDiff {
  const { columns } = toGrid(sheet, false);
  const added = status === 'added';
  return {
    name: sheet.name,
    oldName: sheet.name,
    status,
    columns: columns.map((c) => (added ? { a: null, b: c } : { a: c, b: null })),
    rows: sheet.rows.map((row) => (added ? { a: null, b: row, changed: [] } : { a: row, b: null, changed: [] })),
    changedCells: 0,
    changedRows: 0,
    addedRows: added ? sheet.rows.length : 0,
    deletedRows: added ? 0 : sheet.rows.length,
    addedColumns: 0,
    deletedColumns: 0,
  };
}

const flatten = (sheet: Sheet) =>
  sheet.rows.slice(0, SAMPLE_ROWS).flatMap((r) => r.cells.filter(Boolean).map((c) => c.raw ?? c.text));

/** Ghép sheet theo tên, rồi theo nội dung cho sheet đổi tên. */
export function diffWorkbooks(before: Sheet[], after: Sheet[], ignoreWhitespace: boolean) {
  const partner = new Map<Sheet, Sheet>();
  const freeBefore = new Set(before);
  for (const sheet of after) {
    const same = before.find((s) => s.name === sheet.name);
    if (same) {
      partner.set(sheet, same);
      freeBefore.delete(same);
    }
  }
  for (const sheet of after) {
    if (partner.has(sheet)) continue;
    const words = flatten(sheet);
    let best: Sheet | null = null;
    let bestScore = SHEET_SIMILARITY;
    for (const candidate of freeBefore) {
      const score = similarity(flatten(candidate), words);
      if (score >= bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
    if (best) {
      partner.set(sheet, best);
      freeBefore.delete(best);
    }
  }

  const sheets: SheetDiff[] = [];
  const unchanged: string[] = [];
  for (const sheet of after) {
    const old = partner.get(sheet);
    const diff = old ? diffSheet(old, sheet, ignoreWhitespace) : oneSided(sheet, 'added');
    const changed =
      !old ||
      diff.name !== diff.oldName ||
      diff.changedCells + diff.addedRows + diff.deletedRows + diff.addedColumns + diff.deletedColumns > 0;
    if (changed) sheets.push(diff);
    else unchanged.push(sheet.name);
  }
  for (const sheet of freeBefore) sheets.push(oneSided(sheet, 'deleted'));
  return { sheets, unchanged };
}
