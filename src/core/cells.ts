export interface Cell {
  /** Chữ đúng như Excel hiển thị */
  text: string;
  /** Giá trị thật, chỉ có khi khác chữ hiển thị (số làm tròn, ngày tháng) */
  raw?: string;
  formula?: string;
}

export interface SheetRow {
  /** Số hàng trong Excel, đếm từ 0 */
  index: number;
  /** Mảng thưa theo chỉ số cột của Excel */
  cells: Cell[];
}

export interface Sheet {
  name: string;
  /** Chỉ gồm hàng có dữ liệu */
  rows: SheetRow[];
}

/** 0 → A, 26 → AA */
export function columnName(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

export const columnIndex = (name: string) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
