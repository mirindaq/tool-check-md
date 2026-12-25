import { columnName, type SheetRow } from './cells';
import { alignLines, diffWords, type Span } from './diff';
import type { Digest, ExcelDiff, MarkdownDiff, Sample } from './types';

const MAX_SAMPLES = 2;
const MAX_LENGTH = 110;
const LEAD = 32;
/** Thay đổi lớn hơn thế này thì không so xem có giống file khác không */
const MAX_ITEMS = 300;

const whole = (text: string, changed: boolean): Span[] => [{ text, changed }];

/** Cắt quanh chỗ thay đổi đầu tiên để dòng dài vẫn thấy được phần đã sửa. */
export function clipSpans(spans: Span[]): Span[] {
  const first = Math.max(0, spans.findIndex((s) => s.changed));
  const lead = spans.slice(0, first).map((s) => s.text).join('');
  const result: Span[] = [];
  // Cắt ở ranh giới từ
  if (lead) result.push({ text: lead.length > LEAD ? `…${lead.slice(-LEAD).replace(/^\S*\s+(?=\S)/, '')}` : lead, changed: false });
  let room = MAX_LENGTH - Math.min(lead.length, LEAD);
  for (const span of spans.slice(first)) {
    if (span.text.length > room) {
      result.push({ text: `${span.text.slice(0, room)}…`, changed: span.changed });
      break;
    }
    result.push(span);
    room -= span.text.length;
  }
  return result;
}

class Collector {
  private samples: Sample[] = [];
  private parts: unknown[] = [];
  private total = 0;

  add(part: unknown, sample: Sample | null) {
    if (this.parts.length <= MAX_ITEMS) this.parts.push(part);
    if (!sample) return;
    this.total++;
    if (this.samples.length < MAX_SAMPLES) this.samples.push(sample);
  }

  digest(comparable: boolean): Digest {
    return {
      samples: this.samples,
      total: this.total,
      signature: comparable && this.parts.length && this.parts.length <= MAX_ITEMS ? JSON.stringify(this.parts) : null,
    };
  }
}

export function digestMarkdown(file: MarkdownDiff, ignoreWhitespace: boolean): Digest {
  const out = new Collector();
  if (file.status !== 'modified') {
    const { lines } = file.status === 'added' ? file.after : file.before;
    const title = lines.find((l) => l.trim()) ?? '';
    const spans = clipSpans(whole(title, false));
    if (title) out.add(title, file.status === 'added' ? { before: null, after: spans } : { before: spans, after: null });
    return out.digest(false);
  }
  const removed = (line: string) => out.add(['-', line], line.trim() ? { before: clipSpans(whole(line, true)), after: null } : null);
  const added = (line: string) => out.add(['+', line], line.trim() ? { before: null, after: clipSpans(whole(line, true)) } : null);
  for (const block of file.blocks) {
    if (block.equal) continue;
    const a = file.before.lines.slice(block.a0, block.a1);
    const b = file.after.lines.slice(block.b0, block.b1);
    let i = 0;
    let j = 0;
    const pairs: [number, number][] = a.length + b.length > MAX_ITEMS ? [] : alignLines(a, b);
    for (const [x, y] of [...pairs, [a.length, b.length]]) {
      while (i < x) removed(a[i++]);
      while (j < y) added(b[j++]);
      if (x === a.length || y === b.length) continue;
      const words = diffWords(a[i++], b[j++], ignoreWhitespace);
      const changed = (spans: Span[]) => spans.filter((s) => s.changed).map((s) => s.text);
      // Chỉ lấy chữ đã đổi, nên hai file khác tên mà sửa cùng một chỗ vẫn được coi là giống nhau
      const [gone, came] = [changed(words.before), changed(words.after)];
      // Chỉ thêm hoặc chỉ bớt chữ thì một vế đã đủ hiểu
      out.add([gone, came], {
        before: gone.length || !came.length ? clipSpans(words.before) : null,
        after: came.length || !gone.length ? clipSpans(words.after) : null,
      });
    }
  }
  return out.digest(true);
}

export function digestExcel(file: ExcelDiff): Digest {
  const out = new Collector();
  const add = (label: string, before: string | null, after: string | null) => {
    const spans = (text: string | null) => (text === null ? null : clipSpans(whole(text || '(trống)', true)));
    out.add([label, before, after], { label, before: spans(before), after: spans(after) });
  };
  const rowText = (row: SheetRow) => row.cells.filter(Boolean).map((c) => c.text).join(' | ');
  for (const sheet of file.sheets) {
    if (sheet.status !== 'modified') {
      const text = `${sheet.rows.length} hàng`;
      add(`Sheet ${sheet.name}`, sheet.status === 'deleted' ? text : null, sheet.status === 'added' ? text : null);
      continue;
    }
    if (sheet.name !== sheet.oldName) add('Tên sheet', sheet.oldName, sheet.name);
    for (const { a, b } of sheet.columns) {
      if (a !== null && b !== null) continue;
      add(`${sheet.name}, cột ${columnName((b ?? a)!)}`, b === null ? 'cột bị xóa' : null, a === null ? 'cột mới' : null);
    }
    for (const row of sheet.rows) {
      if (!row.a) add(`${sheet.name}, hàng ${row.b!.index + 1}`, null, rowText(row.b!));
      else if (!row.b) add(`${sheet.name}, hàng ${row.a.index + 1}`, rowText(row.a), null);
      else
        for (const position of row.changed) {
          const pair = sheet.columns[position];
          const from = row.a.cells[pair.a!];
          const to = row.b.cells[pair.b!];
          const same = from?.text === to?.text;
          const show = (cell: typeof from) => (!cell ? '' : same ? (cell.formula ? `=${cell.formula}` : (cell.raw ?? cell.text)) : cell.text);
          add(`${sheet.name}!${columnName(pair.b!)}${row.b.index + 1}`, show(from), show(to));
        }
    }
  }
  return out.digest(file.status === 'modified' && !file.error);
}
