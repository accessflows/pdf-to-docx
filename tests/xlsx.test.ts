import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  buildTableRows,
  columnWidthsFor,
  detectColumns,
  displayLength,
  parseCellNumber,
  placeCell,
  rowsFromParagraphs,
  splitLineCells,
  tablePage,
  type CellBox,
  type TableRow,
} from '../src/core/tableLayout';
import {
  buildSheetXml,
  buildWorkbookSheetXml,
  columnName,
  escapeXml,
  packWorkbook,
  sanitizeSheetName,
  SHEET_NAME,
  stackPages,
  XLSX_MIME,
} from '../src/core/xlsxBuild';
import { convertPdf } from '../src/core/convert';
import { DEFAULT_OPTIONS } from '../src/core/types';
import { createTestPdf, PAGE_HEIGHT } from './helpers/createTestPdf';

/** Builds the fragments of one table row: columns start at the given left edges. */
function row(y: number, cells: { text: string; x: number; w?: number; bold?: boolean }[]) {
  return cells.map((cell) => ({
    str: cell.text,
    x: cell.x,
    y,
    w: cell.w ?? cell.text.length * 6,
    h: 10,
    bold: cell.bold ?? false,
    italic: false,
  }));
}

function box(x0: number, x1: number, text = 'x'): CellBox {
  return { x0, x1, text, bold: false, size: 10 };
}

async function sheetXml(blob: Blob, index = 1): Promise<string> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const file = zip.file(`xl/worksheets/sheet${index}.xml`);
  if (!file) throw new Error(`sheet${index}.xml not found`);
  return file.async('string');
}

describe('cell numbers', () => {
  it('reads plain, decimal and grouped numbers', () => {
    expect(parseCellNumber('42')).toBe(42);
    expect(parseCellNumber('-3.5')).toBe(-3.5);
    expect(parseCellNumber('1,234,567')).toBe(1234567);
    expect(parseCellNumber('1.234.567')).toBe(1234567);
    expect(parseCellNumber('1.234,56')).toBe(1234.56);
    expect(parseCellNumber('12,5')).toBe(12.5);
  });

  it('keeps ambiguous or textual values as text', () => {
    // Could be 1234 or 1.234; guessing would corrupt the figure.
    expect(parseCellNumber('1,234')).toBeUndefined();
    expect(parseCellNumber('1.234')).toBeUndefined();
    expect(parseCellNumber('5.000')).toBeUndefined();
    // Identifiers keep their leading zeros.
    expect(parseCellNumber('007')).toBeUndefined();
    expect(parseCellNumber('0912345678')).toBeUndefined();
    expect(parseCellNumber('12A')).toBeUndefined();
    expect(parseCellNumber('')).toBeUndefined();
    expect(parseCellNumber('   ')).toBeUndefined();
    expect(parseCellNumber('-')).toBeUndefined();
    expect(parseCellNumber(',')).toBeUndefined();
    expect(parseCellNumber('1,2,3')).toBeUndefined();
    expect(parseCellNumber('1.234.56')).toBeUndefined();
    expect(parseCellNumber('1234567890123456789')).toBeUndefined();
    // Mixed separators that do not group thousands.
    expect(parseCellNumber('12.34.567,8')).toBeUndefined();
    expect(parseCellNumber('.500')).toBeUndefined();
    expect(parseCellNumber('1.234,567')).toBeUndefined();
    // A separator with nothing after it is not a number.
    expect(parseCellNumber('5,')).toBeUndefined();
    // A leading decimal point is fine.
    expect(parseCellNumber('.5')).toBe(0.5);
  });

  it('counts CJK glyphs double in the Excel width unit', () => {
    expect(displayLength('abc')).toBe(3);
    expect(displayLength('日本語')).toBe(6);
    expect(displayLength('a日')).toBe(3);
  });
});

describe('table layout', () => {
  it('splits a line into cells only at wide gaps', () => {
    // A normal word space (3 pt) stays inside one cell, a real column gap does not.
    const cells = splitLineCells({
      fragments: row(100, [
        { text: 'Hoa', x: 72, w: 18 },
        { text: 'don', x: 93, w: 16 },
        { text: '1.500.000', x: 300, w: 50 },
      ]),
      text: '',
      x: 72,
      right: 350,
      baseline: 100,
      fontSize: 10,
      bold: false,
      italic: false,
    });

    expect(cells.map((cell) => cell.text)).toEqual(['Hoa don', '1.500.000']);
    expect(cells[0].x0).toBe(72);
    expect(cells[1].x0).toBe(300);
  });

  it('detects the columns of a table and keeps them apart', () => {
    const columns = detectColumns([
      box(72, 180, 'Ten hang'),
      box(300, 340, 'So luong'),
      box(420, 520, 'Thanh tien'),
    ]);

    expect(columns).toEqual([
      { left: 72, right: 180 },
      { left: 300, right: 340 },
      { left: 420, right: 520 },
    ]);
  });

  it('does not let a full-width heading swallow the column grid', () => {
    const columns = detectColumns([
      box(72, 500, 'Bang ke chi tiet thang 12 nam 2026'),
      box(72, 140, 'Ma'),
      box(250, 320, 'Ten'),
      box(400, 480, 'Gia tri'),
    ]);

    expect(columns).toHaveLength(3);
    expect(columns[0].left).toBeCloseTo(72, 5);
    expect(columns[2].right).toBeCloseTo(480, 5);
  });

  it('builds one row per visual line with the cells in place', () => {
    const page = tablePage(
      [
        ...row(60, [
          { text: 'Bao cao', x: 72, w: 40, bold: true },
          { text: 'Quy IV', x: 400, w: 40, bold: true },
        ]),
        ...row(80, [
          { text: 'Doanh thu', x: 72, w: 50 },
          { text: '1.500.000', x: 400, w: 50 },
        ]),
        ...row(95, [
          { text: 'Chi phi', x: 72, w: 40 },
          { text: '900000', x: 400, w: 40 },
        ]),
      ],
      595,
      842,
    );

    expect(page.columns).toBe(2);
    expect(page.rows).toHaveLength(3);
    expect(page.rows[0].cells[0]).toMatchObject({ column: 0, text: 'Bao cao', bold: true });
    expect(page.rows[0].cells[1]).toMatchObject({ column: 1, text: 'Quy IV' });
    expect(page.rows[1].cells[1].number).toBe(1500000);
    expect(page.rows[2].cells[1].number).toBe(900000);
    expect(page.charCount).toBeGreaterThan(0);
  });

  it('merges a cell that really spans several columns', () => {
    const page = tablePage(
      [
        ...row(60, [
          { text: 'Ma', x: 72, w: 20 },
          { text: 'Ten', x: 250, w: 20 },
          { text: 'Gia', x: 420, w: 20 },
        ]),
        // Covers columns 0..2 almost entirely.
        ...row(90, [{ text: 'Tong cong ca bang', x: 72, w: 400 }]),
      ],
      595,
      842,
    );

    const merged = page.rows[1].cells[0];
    expect(merged.text).toBe('Tong cong ca bang');
    expect(merged.column).toBe(0);
    expect(merged.span).toBe(3);
  });

  it('keeps a short title on the first column instead of merging it', () => {
    const page = tablePage(
      [
        ...row(60, [
          { text: 'Ma', x: 72, w: 20 },
          { text: 'Ten', x: 250, w: 20 },
          { text: 'Gia', x: 420, w: 20 },
        ]),
        ...row(90, [{ text: 'Tieu de', x: 72, w: 45 }]),
      ],
      595,
      842,
    );

    expect(page.rows[1].cells).toHaveLength(1);
    expect(page.rows[1].cells[0].span).toBe(1);
    expect(page.rows[1].cells[0].column).toBe(0);
  });

  it('turns OCR paragraphs into one-column rows', () => {
    const rows: TableRow[] = rowsFromParagraphs(['  ', 'Dong mot', 'So tien 2000']);

    expect(rows).toHaveLength(2);
    expect(rows[0].cells[0]).toMatchObject({ column: 0, text: 'Dong mot' });
    // Text with words around the digits stays text: it is not a bare number.
    expect(rows[1].cells[0].number).toBeUndefined();
  });

  it('reads a bare number from an OCR paragraph as a value', () => {
    const rows: TableRow[] = rowsFromParagraphs(['2000']);
    expect(rows[0].cells[0].number).toBe(2000);
  });

  it('sizes columns from the widest cell and clamps them', () => {
    const rows: TableRow[] = [
      {
        cells: [
          { column: 0, text: 'x'.repeat(200), span: 1, bold: false },
          { column: 1, text: 'abcdefghijkl', span: 1, bold: false },
        ],
      },
    ];

    const widths = columnWidthsFor(rows, 3);
    expect(widths).toHaveLength(3);
    expect(widths[0]).toBe(60); // clamped
    expect(widths[1]).toBe(14); // text length + 2
    expect(widths[2]).toBe(8); // minimum
  });

  it('returns an empty grid for a page without text', () => {
    const page = tablePage([], 595, 842);

    expect(page.rows).toHaveLength(0);
    expect(page.columns).toBe(0);
    expect(page.columnWidths).toEqual([]);
  });

  it('starts a new column when a box only grazes an existing one', () => {
    // Only 10% of the box overlaps the first column, so it is a column of its own.
    const columns = detectColumns([box(100, 200, 'left'), box(190, 220, 'straddle')]);

    expect(columns).toHaveLength(2);
    expect(columns.map((column) => column.left)).toEqual([100, 190]);
  });

  it('orders the detected columns from left to right', () => {
    const columns = detectColumns([box(400, 500, 'c'), box(72, 140, 'a'), box(250, 320, 'b')]);

    expect(columns.map((column) => column.left)).toEqual([72, 250, 400]);
  });

  it('falls back to the first column for a box that is off the grid', () => {
    expect(placeCell(box(0, 10, 'stray'), [{ left: 300, right: 400 }])).toEqual({
      column: 0,
      span: 1,
    });
  });

  it('does not merge a box that only touches part of the spanned columns', () => {
    const anchors = [
      { left: 72, right: 140 },
      { left: 250, right: 320 },
    ];
    // Covers the gutter but only a sliver of both columns: not a real merge.
    const placed = placeCell(box(130, 260, 'edge'), anchors);

    expect(placed).toEqual({ column: 0, span: 1 });
  });

  it('drops a cell that would land on top of the previous one', () => {
    const anchors = [
      { left: 72, right: 140 },
      { left: 250, right: 320 },
      { left: 420, right: 490 },
    ];
    // The first cell spans columns 0-1, so the second has no room left.
    const rows = buildTableRows(
      [
        [
          { x0: 72, x1: 320, text: 'Rong', bold: false, size: 10 },
          { x0: 260, x1: 290, text: 'Le', bold: false, size: 10 },
        ],
      ],
      anchors,
    );

    expect(rows[0].cells.map((cell) => cell.text)).toEqual(['Rong']);
    expect(rows[0].cells[0].span).toBe(2);
  });

  it('treats a fragment that jumps back to the left as a new cell', () => {
    const cells = splitLineCells({
      fragments: row(100, [
        { text: 'Phai', x: 400, w: 20, bold: true },
        { text: 'Trai', x: 72, w: 20 },
      ]),
      text: '',
      x: 72,
      right: 420,
      baseline: 100,
      fontSize: 10,
      bold: true,
      italic: false,
    });

    expect(cells.map((cell) => cell.text)).toEqual(['Phai', 'Trai']);
    expect(cells[0].bold).toBe(true);
    expect(cells[1].bold).toBe(false);
  });

  it('skips a group whose fragments are only whitespace', () => {
    const cells = splitLineCells({
      fragments: row(100, [
        { text: '   ', x: 72, w: 10 },
        { text: 'Gia tri', x: 300, w: 40 },
      ]),
      text: '',
      x: 72,
      right: 340,
      baseline: 100,
      fontSize: 10,
      bold: false,
      italic: false,
    });

    expect(cells.map((cell) => cell.text)).toEqual(['Gia tri']);
  });
});

describe('xlsx writer', () => {
  it('names columns the way spreadsheets do', () => {
    expect(columnName(0)).toBe('A');
    expect(columnName(25)).toBe('Z');
    expect(columnName(26)).toBe('AA');
    expect(columnName(51)).toBe('AZ');
    expect(columnName(52)).toBe('BA');
  });

  it('escapes XML and drops characters XML cannot hold', () => {
    expect(escapeXml('a & b < c > d " e \' f')).toBe('a &amp; b &lt; c &gt; d &quot; e &apos; f');
    expect(escapeXml('tab\tkept\u0000gone')).toBe('tab\tkeptgone');
  });

  it('writes numbers as values and text as inline strings', () => {
    const xml = buildSheetXml({
      width: 595,
      height: 842,
      columns: 2,
      columnWidths: [12, 14],
      rows: [
        {
          cells: [
            { column: 0, text: 'Doanh thu', span: 1, bold: true },
            { column: 1, text: '1.500.000', span: 1, bold: false, number: 1500000 },
          ],
        },
      ],
      charCount: 15,
    });

    expect(xml).toContain('<c r="A1" s="1" t="inlineStr"><is><t>Doanh thu</t></is></c>');
    expect(xml).toContain('<c r="B1"><v>1500000</v></c>');
    expect(xml).toContain('<cols><col min="1" max="1" width="12" customWidth="1"/>');
    expect(xml).toContain('<dimension ref="A1:B1"/>');
  });

  it('writes merge ranges for spanning cells', () => {
    const xml = buildSheetXml({
      width: 595,
      height: 842,
      columns: 3,
      columnWidths: [10, 10, 10],
      rows: [
        { cells: [{ column: 0, text: 'Tong', span: 1, bold: false }] },
        { cells: [{ column: 0, text: 'Tong cong', span: 3, bold: false }] },
      ],
      charCount: 14,
    });

    expect(xml).toContain('<mergeCells count="1"><mergeCell ref="A2:C2"/></mergeCells>');
  });

  it('marks long text for wrapping and keeps edge spaces', () => {
    const xml = buildSheetXml({
      width: 595,
      height: 842,
      columns: 1,
      columnWidths: [20],
      rows: [
        {
          cells: [
            { column: 0, text: 'y'.repeat(60), span: 1, bold: true },
            { column: 1, text: ` ${'z'.repeat(60)} `, span: 1, bold: false },
          ],
        },
      ],
      charCount: 122,
    });

    // Style 3 = bold + wrap, style 2 = wrap only.
    expect(xml).toContain('<c r="A1" s="3" t="inlineStr">');
    expect(xml).toContain('<c r="B1" s="2" t="inlineStr"><is><t xml:space="preserve"> zz');
  });

  it('keeps the padding of a short cell as text', () => {
    const xml = buildSheetXml({
      width: 0,
      height: 0,
      columns: 1,
      columnWidths: [10],
      rows: [{ cells: [{ column: 0, text: ' padded ', span: 1, bold: false }] }],
      charCount: 8,
    });

    expect(xml).toContain('<c r="A1" t="inlineStr"><is><t xml:space="preserve"> padded </t></is></c>');
  });

  it('omits the merge part when no cell spans', () => {
    const xml = buildSheetXml({
      width: 0,
      height: 0,
      columns: 1,
      columnWidths: [],
      rows: [{ cells: [{ column: 0, text: 'a', span: 1, bold: false }] }],
      charCount: 1,
    });

    expect(xml).not.toContain('<mergeCells');
    expect(xml).not.toContain('<cols>');
  });

  it('writes every page into the one sheet, top to bottom', async () => {
    const page = (text: string) => ({
      width: 0,
      height: 0,
      columns: 1,
      columnWidths: [10],
      rows: [{ cells: [{ column: 0, text, span: 1, bold: false }] }],
      charCount: text.length,
    });

    const data = await packWorkbook([page('Trang mot'), page('Trang hai')]);
    const zip = await JSZip.loadAsync(data);

    // Exactly one worksheet, however many pages went in.
    const sheets = Object.keys(zip.files).filter(
      (name) => name.startsWith('xl/worksheets/') && !zip.files[name].dir,
    );
    expect(sheets).toEqual(['xl/worksheets/sheet1.xml']);

    const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
    // Page 1 in row 1, a blank row, then page 2 in row 3.
    expect(sheet).toContain('<c r="A1" t="inlineStr"><is><t>Trang mot</t></is></c>');
    expect(sheet).toContain('<c r="A3" t="inlineStr"><is><t>Trang hai</t></is></c>');

    const workbook = await zip.file('xl/workbook.xml')!.async('string');
    expect(workbook).toContain(`name="${SHEET_NAME}"`);
    expect(workbook.match(/<sheet /g)).toHaveLength(1);

    const types = await zip.file('[Content_Types].xml')!.async('string');
    expect(types).not.toContain('sheet2.xml');

    const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
    expect(rels).toContain('worksheets/sheet1.xml');
    expect(rels).toContain('Target="styles.xml"');
  });

  it('still produces one sheet for an empty document', async () => {
    const zip = await JSZip.loadAsync(await packWorkbook([]));
    expect(zip.file('xl/worksheets/sheet1.xml')).toBeTruthy();
    expect(zip.file('xl/worksheets/sheet2.xml')).toBeNull();
  });

  it('sanitises sheet names', () => {
    expect(sanitizeSheetName('Page 1')).toBe('Page 1');
    expect(sanitizeSheetName('a/b:c*d?e[f]g\\h')).toBe('a-b-c-d-e-f-g-h');
    expect(sanitizeSheetName('')).toBe('Sheet1');
    expect(sanitizeSheetName('   ')).toBe('Sheet1');
    expect(sanitizeSheetName('x'.repeat(40))).toHaveLength(31);
  });

  it('widens a column to fit the widest page', () => {
    const stacked = stackPages([
      {
        width: 0,
        height: 0,
        columns: 1,
        columnWidths: [10],
        rows: [{ cells: [{ column: 0, text: 'a', span: 1, bold: false }] }],
        charCount: 1,
      },
      {
        width: 0,
        height: 0,
        columns: 1,
        columnWidths: [30],
        rows: [{ cells: [{ column: 0, text: 'b', span: 1, bold: false }] }],
        charCount: 1,
      },
    ]);

    expect(stacked.columnWidths).toEqual([30]);
    // Two pages of one row, plus the gap between them.
    expect(stacked.rows).toHaveLength(3);
  });

  it('keeps merge ranges in sheet coordinates across pages', () => {
    const xml = buildWorkbookSheetXml([
      {
        width: 0,
        height: 0,
        columns: 3,
        columnWidths: [10, 10, 10],
        rows: [{ cells: [{ column: 0, text: 'Tong', span: 2, bold: false }] }],
        charCount: 4,
      },
      {
        width: 0,
        height: 0,
        columns: 3,
        columnWidths: [10, 10, 10],
        rows: [{ cells: [{ column: 1, text: 'Cong', span: 2, bold: false }] }],
        charCount: 4,
      },
    ]);

    // Page 1 merges A1:B1, page 2 lands in row 3 and merges B3:C3.
    expect(xml).toContain('<mergeCell ref="A1:B1"/>');
    expect(xml).toContain('<mergeCell ref="B3:C3"/>');
  });
});

describe('convertPdf (xlsx format)', () => {
  const tablePdf = () =>
    createTestPdf([
      [
        { text: 'Bang ke', x: 72, y: PAGE_HEIGHT - 80, size: 14, bold: true },
        { text: 'Ma', x: 72, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'Ten', x: 250, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'Gia', x: 420, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'A01', x: 72, y: PAGE_HEIGHT - 140, size: 10 },
        { text: 'But bi', x: 250, y: PAGE_HEIGHT - 140, size: 10 },
        { text: '5000', x: 420, y: PAGE_HEIGHT - 140, size: 10 },
      ],
    ]);

  it('returns a spreadsheet when the format is xlsx', async () => {
    const result = await convertPdf({
      data: tablePdf().buffer as ArrayBuffer,
      options: { ...DEFAULT_OPTIONS, format: 'xlsx', ocr: 'off' },
    });

    expect(result.format).toBe('xlsx');
    expect(result.blob.type).toBe(XLSX_MIME);
    expect(result.pageCount).toBe(1);
    expect(result.warnings).toEqual([]);

    const xml = await sheetXml(result.blob);
    expect(xml).toContain('Bang ke');
    expect(xml).toContain('But bi');
    expect(xml).toContain('<v>5000</v>');
    // The three columns of the table are kept apart.
    expect(xml).toContain('<c r="A3"');
    expect(xml).toContain('<c r="B3"');
    expect(xml).toContain('<c r="C3"');
  });

  it('ignores the Word-only modes and keeps every page on the one sheet', async () => {
    const pdf = createTestPdf([
      [{ text: 'Trang mot', x: 72, y: PAGE_HEIGHT - 80, size: 12 }],
      [{ text: 'Trang hai', x: 72, y: PAGE_HEIGHT - 80, size: 12 }],
    ]);

    const result = await convertPdf({
      data: pdf.buffer as ArrayBuffer,
      // `layout` is a Word mode; it must not change the spreadsheet output.
      options: { ...DEFAULT_OPTIONS, format: 'xlsx', mode: 'layout', ocr: 'off' },
    });

    // One file, one sheet, both pages in it, in page order.
    const xml = await sheetXml(result.blob);
    expect(xml).toContain('Trang mot');
    expect(xml).toContain('Trang hai');
    expect(xml.indexOf('Trang mot')).toBeLessThan(xml.indexOf('Trang hai'));
  });

  it('warns about pages without text and keeps the text of the others', async () => {
    const pdf = createTestPdf([[], [{ text: 'Co chu', x: 72, y: PAGE_HEIGHT - 80, size: 12 }]]);

    const result = await convertPdf({
      data: pdf.buffer as ArrayBuffer,
      options: { ...DEFAULT_OPTIONS, format: 'xlsx', ocr: 'off' },
    });

    expect(result.warnings).toEqual([{ code: 'blank-pages', pages: [1] }]);
    expect(await sheetXml(result.blob)).toContain('Co chu');
  });
});
