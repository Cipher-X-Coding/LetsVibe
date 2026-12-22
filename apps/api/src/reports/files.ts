import { BadRequestException } from '@nestjs/common';
import { strToU8, Zip, ZipDeflate } from 'fflate';

export type Value = string | number | null;
/** The first row is the header. Long lists are produced while the file is written, so they never sit in memory whole. */
export interface Table { name: string; rows: Iterable<Value[]> | AsyncIterable<Value[]> }

const BATCH = 1000;
const EXCEL_ROWS = 1_048_576;

/** A spreadsheet runs a cell starting with these as a formula. */
const csvCell = (v: Value) => {
  if (v === null) return '';
  const text = typeof v === 'string' && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

export async function toCsv(tables: Table[]): Promise<Buffer> {
  // The byte order mark makes Excel read Persian text correctly.
  const chunks = [Buffer.from('\uFEFF')];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length) chunks.push(Buffer.from(`${lines.join('\r\n')}\r\n`));
    lines = [];
  };
  for (const [i, table] of tables.entries()) {
    if (i) lines.push('');
    if (tables.length > 1) lines.push(csvCell(table.name));
    for await (const row of table.rows) {
      lines.push(row.map(csvCell).join(','));
      if (lines.length >= BATCH) flush();
    }
  }
  flush();
  return Buffer.concat(chunks);
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006';
const DOCUMENT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const SHEET_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
// Cell styles: 0 plain, 1 bold, 2 whole number, 3 number with decimals.
const STYLES = `${XML}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.##"/></numFmts>`
  + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>'
  + '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
  + '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>'
  + '<cellXfs count="4"><xf/><xf fontId="1" applyFont="1"/><xf numFmtId="3" applyNumberFormat="1"/><xf numFmtId="164" applyNumberFormat="1"/></cellXfs>'
  + '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

// Customer text may hold characters XML does not allow; one of them would make the whole file unreadable.
const escape = (text: string) => text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const column = (i: number): string => (i < 26 ? '' : column(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));

function xmlRow(row: Value[], number: number): string {
  const cells = row.map((value, i) => {
    if (value === null) return '';
    const at = `r="${column(i)}${number}"`;
    if (typeof value === 'number') return `<c ${at} s="${Number.isInteger(value) ? 2 : 3}"><v>${value}</v></c>`;
    // Always a text cell, never a formula.
    return `<c ${at} t="inlineStr"${number === 1 ? ' s="1"' : ''}><is><t xml:space="preserve">${escape(value.slice(0, 32_767))}</t></is></c>`;
  });
  return `<row r="${number}">${cells.join('')}</row>`;
}

/** A right-to-left workbook, compressed row by row. */
export async function toXlsx(tables: Table[]): Promise<Buffer> {
  const chunks: Uint8Array[] = [];
  let failed: Error | undefined;
  const zip = new Zip((error, chunk) => {
    if (error) failed = error;
    else chunks.push(chunk);
  });
  const open = (path: string) => {
    const file = new ZipDeflate(path);
    zip.add(file);
    return (text: string, last = false) => file.push(strToU8(text), last);
  };
  const add = (path: string, text: string) => open(path)(`${XML}${text}`, true);

  for (const [index, table] of tables.entries()) {
    const write = open(`xl/worksheets/sheet${index + 1}.xml`);
    let pending: string[] = [];
    let first: Value[][] | undefined = [];
    let number = 0;
    // Column widths come from the first rows, and have to be written before them.
    const start = (rows: Value[][]) => {
      const widths = (rows[0] ?? []).map((_, i) => Math.min(40, Math.max(12, ...rows.map((r) => String(r[i] ?? '').length + 2))));
      write(`${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0" rightToLeft="1">`
        + '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
        + `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`);
    };
    for await (const row of table.rows) {
      if (++number > EXCEL_ROWS) throw new BadRequestException('این تعداد ردیف در اکسل جا نمی‌شود؛ بازهٔ کوتاه‌تری انتخاب کنید');
      pending.push(xmlRow(row, number));
      first?.push(row);
      if (first && first.length >= 200) {
        start(first);
        first = undefined;
      }
      if (!first && pending.length >= BATCH) {
        write(pending.join(''));
        pending = [];
      }
    }
    if (first) start(first);
    write(`${pending.join('')}</sheetData></worksheet>`, true);
  }

  const sheets = tables.map((t, i) => ({ id: i + 1, name: escape(t.name.slice(0, 31)) }));
  add('xl/styles.xml', STYLES.slice(XML.length));
  add('xl/workbook.xml', `<workbook xmlns="${MAIN}" xmlns:r="${DOCUMENT}"><sheets>`
    + `${sheets.map((s) => `<sheet name="${s.name}" sheetId="${s.id}" r:id="rId${s.id}"/>`).join('')}</sheets></workbook>`);
  add('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACKAGE}/relationships">`
    + sheets.map((s) => `<Relationship Id="rId${s.id}" Type="${DOCUMENT}/worksheet" Target="worksheets/sheet${s.id}.xml"/>`).join('')
    + `<Relationship Id="rId${sheets.length + 1}" Type="${DOCUMENT}/styles" Target="styles.xml"/></Relationships>`);
  add('_rels/.rels', `<Relationships xmlns="${PACKAGE}/relationships">`
    + `<Relationship Id="rId1" Type="${DOCUMENT}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  add('[Content_Types].xml', `<Types xmlns="${PACKAGE}/content-types">`
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + `<Override PartName="/xl/workbook.xml" ContentType="${SHEET_TYPE}.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="${SHEET_TYPE}.styles+xml"/>`
    + sheets.map((s) => `<Override PartName="/xl/worksheets/sheet${s.id}.xml" ContentType="${SHEET_TYPE}.worksheet+xml"/>`).join('')
    + '</Types>');
  zip.end();
  if (failed) throw failed;
  return Buffer.concat(chunks);
}
