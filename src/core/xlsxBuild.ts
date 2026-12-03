/**
 * Writes a spreadsheet (`.xlsx`) with plain OOXML + JSZip, the same way
 * `docxBuild` writes Word files: no heavy dependency, works in the browser and
 * in Node, so the output can be opened and checked by the unit tests.
 */

import JSZip from 'jszip';
import type { TableCell, TablePage, TableRow } from './tableLayout';

export const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Above this many characters a cell wraps instead of stretching its column. */
const WRAP_AFTER = 48;

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const NS_MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const NS_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_PACKAGE_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';

/** Escapes text for an XML text node or attribute value. */
export function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    // Control characters are not allowed in XML 1.0 at all.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
}

/** 0 -> A, 25 -> Z, 26 -> AA, the way spreadsheet columns are named. */
export function columnName(index: number): string {
  let name = '';
  let rest = Math.max(0, index);
  do {
    name = String.fromCharCode(65 + (rest % 26)) + name;
    rest = Math.floor(rest / 26) - 1;
  } while (rest >= 0);
  return name;
}

function cellReference(row: number, column: number): string {
  return `${columnName(column)}${row}`;
}

/**
 * Cell style indexes, in the order `styles.xml` declares them.
 * 0 = plain, 1 = bold, 2 = wrapped, 3 = bold + wrapped.
 */
function styleIndexFor(cell: TableCell): number {
  const wrap = cell.text.length > WRAP_AFTER ? 1 : 0;
  return (cell.bold ? 1 : 0) + wrap * 2;
}

function cellXml(row: number, cell: TableCell): string {
  const reference = cellReference(row, cell.column);
  const style = styleIndexFor(cell);
  const styleAttribute = style ? ` s="${style}"` : '';

  if (cell.number !== undefined) {
    return `<c r="${reference}"${styleAttribute}><v>${cell.number}</v></c>`;
  }

  const space = /^\s|\s$/.test(cell.text) ? ' xml:space="preserve"' : '';
  return `<c r="${reference}"${styleAttribute} t="inlineStr"><is><t${space}>${escapeXml(cell.text)}</t></is></c>`;
}

function rowXml(row: number, cells: TableCell[]): string {
  const ordered = [...cells].sort((a, b) => a.column - b.column);
  return `<row r="${row}">${ordered.map((cell) => cellXml(row, cell)).join('')}</row>`;
}

function columnsXml(widths: number[]): string {
  if (!widths.length) return '';
  const entries = widths.map(
    (width, index) =>
      `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`,
  );
  return `<cols>${entries.join('')}</cols>`;
}

function mergeXml(rows: TableRow[]): string {
  const ranges: string[] = [];
  rows.forEach((row, index) => {
    for (const cell of row.cells) {
      if (cell.span <= 1) continue;
      const first = cellReference(index + 1, cell.column);
      const last = cellReference(index + 1, cell.column + cell.span - 1);
      ranges.push(`${first}:${last}`);
    }
  });
  if (!ranges.length) return '';
  return `<mergeCells count="${ranges.length}">${ranges
    .map((range) => `<mergeCell ref="${range}"/>`)
    .join('')}</mergeCells>`;
}

/** One worksheet for one PDF page. */
export function buildSheetXml(page: TablePage): string {
  const body = page.rows.map((row, index) => rowXml(index + 1, row.cells)).join('');

  let lastRow = 0;
  let lastColumn = 0;
  for (const row of page.rows) {
    for (const cell of row.cells) {
      lastRow = Math.max(lastRow, page.rows.indexOf(row) + 1);
      lastColumn = Math.max(lastColumn, cell.column + cell.span);
    }
  }
  const dimension = lastRow && lastColumn ? `A1:${cellReference(lastRow, lastColumn - 1)}` : 'A1';

  return `${XML_HEADER}
<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
<dimension ref="${dimension}"/>
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
${columnsXml(page.columnWidths)}
<sheetData>${body}</sheetData>
${mergeXml(page.rows)}
<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>
</worksheet>`;
}

const STYLES_XML = `${XML_HEADER}
<styleSheet xmlns="${NS_MAIN}">
<fonts count="2">
<font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="2">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
</fills>
<borders count="1"><border/></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="4">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Excel sheet names are limited to 31 characters and a few forbidden symbols. */
export function sheetName(index: number): string {
  return `Page ${index + 1}`.replace(/[[\]:*?/\\]/g, '-').slice(0, 31);
}

function workbookXml(count: number): string {
  const sheets = Array.from(
    { length: count },
    (_, index) =>
      `<sheet name="${escapeXml(sheetName(index))}" sheetId="${index + 1}" r:id="rId${
        index + 1
      }"/>`,
  ).join('');
  return `${XML_HEADER}
<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">
<sheets>${sheets}</sheets>
</workbook>`;
}

function contentTypesXml(count: number): string {
  const overrides = Array.from(
    { length: count },
    (_, index) =>
      `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
  ).join('');
  return `${XML_HEADER}
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${overrides}
</Types>`;
}

const ROOT_RELS = `${XML_HEADER}
<Relationships xmlns="${NS_PACKAGE_REL}">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

function workbookRels(count: number): string {
  const sheets = Array.from(
    { length: count },
    (_, index) =>
      `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
  ).join('');
  return `${XML_HEADER}
<Relationships xmlns="${NS_PACKAGE_REL}">
${sheets}
<Relationship Id="rId${count + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;
}

/**
 * Packs one worksheet per page. A PDF page is the natural unit here: a ten page
 * report becomes a ten sheet workbook instead of one meaningless long column.
 */
export async function packWorkbook(pages: TablePage[]): Promise<ArrayBuffer> {
  const sheets = pages.length
    ? pages
    : [{ width: 0, height: 0, columns: 0, columnWidths: [], rows: [], charCount: 0 }];

  const zip = new JSZip();
  zip.file('[Content_Types].xml', contentTypesXml(sheets.length));
  zip.file('_rels/.rels', ROOT_RELS);
  zip.file('xl/workbook.xml', workbookXml(sheets.length));
  zip.file('xl/_rels/workbook.xml.rels', workbookRels(sheets.length));
  zip.file('xl/styles.xml', STYLES_XML);
  sheets.forEach((page, index) => {
    zip.file(`xl/worksheets/sheet${index + 1}.xml`, buildSheetXml(page));
  });

  return zip.generateAsync({ type: 'arraybuffer', compression: 'DEFLATE' });
}
