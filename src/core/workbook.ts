import { read, type CellObject } from 'xlsx';
import { columnIndex, type Cell, type Sheet, type SheetRow } from './cells';

function toCell(cell: CellObject | undefined): Cell | null {
  if (!cell || cell.v === undefined || cell.v === null) return cell?.f ? { text: '', formula: cell.f } : null;
  // 15 chữ số là độ chính xác của Excel; bỏ sai số kiểu 0.30000000000000004
  const raw = cell.t === 'n' ? String(Number((cell.v as number).toPrecision(15))) : cell.t === 'e' ? '' : String(cell.v);
  const text = cell.w ?? raw;
  if (!text && !raw && !cell.f) return null;
  const result: Cell = { text };
  if (raw && raw !== text && cell.t !== 'b') result.raw = raw;
  if (cell.f) result.formula = cell.f;
  return result;
}

/** Ném lỗi khi file hỏng hoặc có mật khẩu. */
export function readWorkbook(bytes: Uint8Array): Sheet[] {
  // SheetJS đọc file lạ như CSV thay vì báo lỗi, nên tự kiểm tra: zip (xlsx/xlsm/xlsb) hoặc OLE (xls)
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes[0] === 0xd0 && bytes[1] === 0xcf;
  if (!isZip && !isOle) throw new Error('Không phải file Excel');

  const book = read(bytes, { type: 'array', dense: true, cellHTML: false, dateNF: 'dd/mm/yyyy' });
  return book.SheetNames.map((name) => {
    const data: (CellObject | undefined)[][] = book.Sheets[name]['!data'] ?? [];
    const rows: SheetRow[] = [];
    data.forEach((line, index) => {
      const cells: Cell[] = [];
      line?.forEach((source, column) => {
        const cell = toCell(source);
        if (cell) cells[column] = cell;
      });
      if (cells.length) rows.push({ index, cells });
    });
    return { name, rows };
  });
}

/**
 * Đổi tham chiếu trong công thức sang khoảng cách so với ô chứa nó, để chèn hàng phía trên
 * không biến mọi công thức bên dưới thành thay đổi.
 */
export function relativeFormula(formula: string, row: number, column: number): string {
  return formula.replace(
    /"(?:[^"]|"")*"|'(?:[^']|'')*'|(?<![\w.$])(\$?)([A-Z]{1,3})(\$?)(\d{1,7})(?![\w(.])/g,
    (match, absCol?: string, col?: string, absRow?: string, line?: string) => {
      if (!col) return match;
      const c = absCol ? `$${col}` : `C[${columnIndex(col) - column}]`;
      const r = absRow ? `$${line}` : `R[${Number(line) - 1 - row}]`;
      return r + c;
    },
  );
}
