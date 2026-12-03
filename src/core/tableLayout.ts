/**
 * Turns positioned PDF text into a spreadsheet grid: every visual line becomes a
 * row, and the wide gaps between fragments become the cell borders. Pure
 * functions, so the column detection can be unit tested without a browser.
 */

import {
  advanceWidth,
  groupLines,
  joinFragments,
  type LineBox,
  type TextFragment,
} from './textLayout';

/** A horizontal gap wider than this (× font size) is a cell border, not a space. */
const CELL_GAP_RATIO = 1.6;

/** Absolute floor for the same gap, whatever the font size (points). */
const MIN_CELL_GAP = 6;

/** Share of the smaller box two boxes must overlap by to count as one column. */
const COLUMN_OVERLAP_RATIO = 0.5;

/** A box this many times wider than the column it fits is not allowed to widen it. */
const COLUMN_GROWTH_LIMIT = 1.5;

/** Share of the spanned area a wide cell must cover before it is merged over columns. */
const SPAN_COVERAGE_RATIO = 0.6;

/** Excel column width unit is roughly one character; CJK glyphs take about two. */
const MIN_COLUMN_WIDTH = 8;
const MAX_COLUMN_WIDTH = 60;

/** A box of text on one line: the raw material of a spreadsheet cell. */
export interface CellBox {
  /** Left edge, in points from the page left edge. */
  x0: number;
  /** Right edge, in points. */
  x1: number;
  text: string;
  bold: boolean;
  /** Font size in points. */
  size: number;
}

/** A vertical band of the page that lines of text share: one spreadsheet column. */
export interface ColumnAnchor {
  left: number;
  right: number;
}

export interface TableCell {
  /** Zero-based column index. */
  column: number;
  text: string;
  /** How many columns this cell covers (1 = no merge). */
  span: number;
  bold: boolean;
  /** Numeric value when the text is an unambiguous number. */
  number?: number;
}

export interface TableRow {
  cells: TableCell[];
}

export interface TablePage {
  width: number;
  height: number;
  columns: number;
  /** Width of each column, in Excel character units. */
  columnWidths: number[];
  rows: TableRow[];
  /**
   * Vertical position of each row (points from the page top), in the same order
   * as `rows`. Used to weave unruled text back in at the right place.
   */
  rowTops?: number[];
  charCount: number;
}

/** Width of a string in Excel's character unit (CJK glyphs are twice as wide). */
export function displayLength(text: string): number {
  let length = 0;
  for (const char of text) {
    // Iterating a string yields whole code points, so this is never undefined.
    length += (char.codePointAt(0) as number) > 0x2e7f ? 2 : 1;
  }
  return length;
}

const NUMBER_CHARS = /^-?[\d.,\s\u00a0]+$/;

/** `1,234,567` / `1.234.567`: groups of three behind a short leading group. */
const THOUSANDS_GROUPS = /^\d{1,3}(?:[.,]\d{3})+$/;

/** Digits that no spreadsheet can hold exactly: keep them as text. */
const MAX_NUMBER_DIGITS = 15;

/**
 * Reads a cell as a number, or `undefined` when the text is not a number this
 * converter can read without guessing (`1,234` may be 1234 or 1.234).
 */
export function parseCellNumber(raw: string): number | undefined {
  const text = raw.trim();
  if (!text || !NUMBER_CHARS.test(text)) return undefined;

  const negative = text.startsWith('-');
  const body = (negative ? text.slice(1) : text).replace(/[\s\u00a0]/g, '');
  if (!/\d/.test(body)) return undefined;
  // Leading zeros mean an identifier (order number, phone number, postal code).
  if (/^0\d/.test(body)) return undefined;
  if (body.replace(/[.,]/g, '').length > MAX_NUMBER_DIGITS) return undefined;

  const value = readNumber(body);
  if (value === undefined) return undefined;
  return negative ? -value : value;
}

/** Digits only, or digits with a decimal point / thousands separators. */
function readNumber(body: string): number | undefined {
  const separators = body.match(/[.,]/g) ?? [];
  if (!separators.length) return Number(body);

  if (separators.length === 1) {
    const at = body.search(/[.,]/);
    const head = body.slice(0, at);
    const tail = body.slice(at + 1);
    // `NUMBER_CHARS` already guarantees the head is digits, so only the tail can fail.
    if (!/^\d+$/.test(tail)) return undefined;
    // `1.234` / `12,345`: a thousands separator or a decimal point? Skip the guess.
    if (tail.length === 3 && head.length <= 3) return undefined;
    return Number(`${head || '0'}.${tail}`);
  }

  // One repeated separator (`1,234,567`) groups thousands; two different ones
  // (`1.234,56`) mean the last is the decimal point. Anything else stays text.
  const types = new Set(separators).size;
  const decimalAt = Math.max(body.lastIndexOf('.'), body.lastIndexOf(','));
  const head = types === 1 ? body : body.slice(0, decimalAt);
  const tail = types === 1 ? '' : body.slice(decimalAt + 1);
  if (!THOUSANDS_GROUPS.test(head)) return undefined;
  if (types === 1) return Number(head.replace(/[.,]/g, ''));
  if (!/^\d+$/.test(tail) || tail.length === 3) return undefined;
  return Number(`${head.replace(/[.,]/g, '')}.${tail}`);
}

/** Splits one visual line into cells: every wide horizontal gap starts a new one. */
export function splitLineCells(line: LineBox): CellBox[] {
  const groups: TextFragment[][] = [];
  let current: TextFragment[] = [];

  for (const fragment of line.fragments) {
    const previous = current[current.length - 1];
    if (previous) {
      const gap = fragment.x - (previous.x + advanceWidth(previous));
      const threshold = Math.max(MIN_CELL_GAP, Math.max(previous.h, fragment.h) * CELL_GAP_RATIO);
      if (gap > threshold || fragment.x < previous.x) {
        groups.push(current);
        current = [];
      }
    }
    current.push(fragment);
  }
  if (current.length) groups.push(current);

  const cells: CellBox[] = [];
  for (const group of groups) {
    const text = joinFragments(group);
    if (!text) continue;
    cells.push({
      x0: Math.min(...group.map((fragment) => fragment.x)),
      x1: Math.max(...group.map((fragment) => fragment.x + advanceWidth(fragment))),
      text,
      bold: group.every((fragment) => fragment.bold),
      size: Math.max(...group.map((fragment) => fragment.h)),
    });
  }
  return cells;
}

function overlapOf(a: { left: number; right: number }, b: { left: number; right: number }): number {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left);
}

/**
 * Finds the columns of a page. Boxes are visited narrowest first so that the
 * ordinary cells define the grid and a wide title does not swallow it.
 */
export function detectColumns(cells: CellBox[]): ColumnAnchor[] {
  const anchors: ColumnAnchor[] = [];
  const narrowestFirst = [...cells].sort(
    (a, b) => a.x1 - a.x0 - (b.x1 - b.x0) || a.x0 - b.x0,
  );

  for (const cell of narrowestFirst) {
    const width = cell.x1 - cell.x0;
    let bestIndex = -1;
    let bestOverlap = 0;

    for (let index = 0; index < anchors.length; index += 1) {
      const overlap = overlapOf({ left: cell.x0, right: cell.x1 }, anchors[index]);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestIndex = index;
      }
    }

    if (bestIndex >= 0) {
      const anchor = anchors[bestIndex];
      const smallest = Math.min(width, anchor.right - anchor.left);
      if (bestOverlap >= smallest * COLUMN_OVERLAP_RATIO) {
        // Grow the column to hold the whole cell, but never let one wide box
        // (a heading, a paragraph line) redefine a column it merely crosses.
        if (width <= (anchor.right - anchor.left) * COLUMN_GROWTH_LIMIT) {
          anchor.left = Math.min(anchor.left, cell.x0);
          anchor.right = Math.max(anchor.right, cell.x1);
        }
        continue;
      }
    }

    anchors.push({ left: cell.x0, right: cell.x1 });
  }

  // Columns are created narrowest-first, so the result is not ordered yet.
  return anchors.sort((a, b) => a.left - b.left);
}

/** Places one box on the grid, merging over the columns it really covers. */
export function placeCell(
  cell: CellBox,
  anchors: ColumnAnchor[],
): { column: number; span: number } {
  const covered: number[] = [];
  let bestIndex = -1;
  let bestOverlap = 0;

  for (let index = 0; index < anchors.length; index += 1) {
    const overlap = overlapOf({ left: cell.x0, right: cell.x1 }, anchors[index]);
    if (overlap > 0) covered.push(index);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      bestIndex = index;
    }
  }

  if (bestIndex < 0) return { column: 0, span: 1 };

  if (covered.length > 1) {
    const first = anchors[covered[0]];
    const last = anchors[covered[covered.length - 1]];
    const union = last.right - first.left;
    if (cell.x1 - cell.x0 >= union * SPAN_COVERAGE_RATIO) {
      return { column: covered[0], span: covered.length };
    }
  }

  return { column: bestIndex, span: 1 };
}

/** Excel width for each column, taken from the widest single-column cell. */
export function columnWidthsFor(rows: TableRow[], columns: number): number[] {
  const widths = new Array<number>(Math.max(0, columns)).fill(MIN_COLUMN_WIDTH);

  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.span > 1 || cell.column >= widths.length) continue;
      widths[cell.column] = Math.min(
        MAX_COLUMN_WIDTH,
        Math.max(widths[cell.column], displayLength(cell.text) + 2),
      );
    }
  }

  return widths;
}

/**
 * Places the cells of each line on the grid. Cells arrive in reading order, so a
 * cell that would land on top of the one before it is dropped instead of
 * overwriting it. With `mergeSpans` off every cell stays in the column it starts
 * in, which is what prose outside a table needs: a sentence is one cell, not a
 * merge across the table's columns.
 */
export function buildTableRows(
  cellRows: CellBox[][],
  anchors: ColumnAnchor[],
  mergeSpans = true,
): TableRow[] {
  const rows: TableRow[] = [];

  for (const cells of cellRows) {
    const placed: TableCell[] = [];
    // Where the previous cell of this row ends; nothing may start before it.
    let occupied = 0;

    for (const cell of cells) {
      const placedCell = placeCell(cell, anchors);
      const span = mergeSpans ? placedCell.span : 1;
      const column = placedCell.column;
      if (column < occupied) continue;
      placed.push({
        column,
        text: cell.text,
        span,
        bold: cell.bold,
        number: parseCellNumber(cell.text),
      });
      occupied = column + span;
    }

    if (placed.length) rows.push({ cells: placed });
  }

  return rows;
}

/** Turns the fragments of one page into a table. */
export function tablePage(
  fragments: TextFragment[],
  width: number,
  height: number,
  options: { mergeSpans?: boolean } = {},
): TablePage {
  const lines = groupLines(fragments);
  const cellRows = lines.map((line) => splitLineCells(line));
  const anchors = detectColumns(cellRows.flat());
  const rows = buildTableRows(cellRows, anchors, options.mergeSpans !== false);

  return {
    width,
    height,
    columns: anchors.length,
    columnWidths: columnWidthsFor(rows, anchors.length),
    rows,
    // `groupLines` sorts by baseline, so both lists already share one order.
    rowTops: lines.map((line) => line.baseline),
    charCount: cellRows
      .flat()
      .reduce((total, cell) => total + cell.text.length, 0),
  };
}

/**
 * OCR text has no coordinates, so each paragraph becomes one row in the first
 * column instead of a detected grid.
 */
export function rowsFromParagraphs(paragraphs: string[]): TableRow[] {
  return paragraphs
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((text) => ({
      cells: [{ column: 0, text, span: 1, bold: false, number: parseCellNumber(text) }],
    }));
}
