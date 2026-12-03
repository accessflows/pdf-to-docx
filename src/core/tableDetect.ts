/**
 * Builds a spreadsheet grid from the rules a page paints. This is the "lattice"
 * approach: when a PDF draws a table with borders, those borders already tell us
 * exactly where the cells are, so nothing has to be guessed from whitespace.
 *
 * Pure functions only; `pdfRules` supplies the rules and `tableLayout` consumes
 * the result, so everything here is unit tested without a browser.
 */

import type { PageRule } from './pdfRules';
import { advanceWidth, type TextFragment } from './textLayout';
import { parseCellNumber, type TableCell, type TablePage, type TableRow } from './tableLayout';

/** Rules closer than this (points) that overlap are the same rule. */
const MERGE_TOLERANCE = 3;

/** Two rule ends this close are treated as touching, so a table stays one table. */
const JOIN_TOLERANCE = 6;

/** Grid lines needed: two columns at least, and one row. A page border is not a table. */
const MIN_X_LEVELS = 3;
const MIN_Y_LEVELS = 2;

/** Average glyph width used to turn column width in points into Excel units. */
const POINTS_PER_CHAR = 5.25;
const MIN_COLUMN_WIDTH = 8;
const MAX_COLUMN_WIDTH = 60;

/** A table found on the page: its grid lines, in display space. */
export interface TableBox {
  /** Left edge of each column boundary, ascending. */
  xs: number[];
  /** Top edge of each row boundary, ascending. */
  ys: number[];
}

/** Folds collinear rules that overlap or nearly touch into one long rule. */
export function mergeRules(rules: PageRule[]): PageRule[] {
  const byKind: Record<'h' | 'v', PageRule[]> = { h: [], v: [] };
  for (const rule of rules) byKind[rule.kind].push(rule);

  const merged: PageRule[] = [];
  for (const kind of ['h', 'v'] as const) {
    const sorted = [...byKind[kind]].sort((a, b) => a.at - b.at || a.start - b.start);
    let current: PageRule | undefined;

    for (const rule of sorted) {
      if (current && Math.abs(rule.at - current.at) <= MERGE_TOLERANCE
        && rule.start <= current.end + JOIN_TOLERANCE) {
        current.end = Math.max(current.end, rule.end);
        current.start = Math.min(current.start, rule.start);
        continue;
      }
      if (current) merged.push(current);
      current = { ...rule };
    }
    if (current) merged.push(current);
  }

  return merged;
}

/** Distinct grid levels of one axis, with near-identical values folded together. */
function levels(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const value of sorted) {
    const last = out[out.length - 1];
    if (last !== undefined && Math.abs(value - last) <= MERGE_TOLERANCE) continue;
    out.push(value);
  }
  return out;
}

/**
 * Groups rules into tables by connectivity: a horizontal and a vertical rule
 * joined at an intersection belong to the same table. A page rule that is just a
 * heading underline, a page border or a chart axis has too few crossings and is
 * dropped by the row/column minimums.
 */
export function findTables(rules: PageRule[]): TableBox[] {
  const merged = mergeRules(rules);
  const horizontals = merged.filter((rule) => rule.kind === 'h');
  const verticals = merged.filter((rule) => rule.kind === 'v');
  if (!horizontals.length || !verticals.length) return [];

  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let root = id;
    while (parent.get(root) !== undefined && parent.get(root) !== root) root = parent.get(root) as number;
    return root;
  };
  const union = (a: number, b: number) => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent.set(rootB, rootA);
  };

  const all = [...horizontals, ...verticals];
  all.forEach((_, index) => parent.set(index, index));

  // Join a horizontal to every vertical it crosses.
  horizontals.forEach((horizontal, hIndex) => {
    verticals.forEach((vertical, vIndex) => {
      const crossesX =
        vertical.at >= horizontal.start - MERGE_TOLERANCE &&
        vertical.at <= horizontal.end + MERGE_TOLERANCE;
      const crossesY =
        horizontal.at >= vertical.start - MERGE_TOLERANCE &&
        horizontal.at <= vertical.end + MERGE_TOLERANCE;
      if (crossesX && crossesY) union(hIndex, horizontals.length + vIndex);
    });
  });

  const groups = new Map<number, number[]>();
  all.forEach((_, index) => {
    const root = find(index);
    const list = groups.get(root) ?? [];
    list.push(index);
    groups.set(root, list);
  });

  const tables: TableBox[] = [];
  for (const members of groups.values()) {
    const hRules = members.filter((index) => index < horizontals.length).map((i) => horizontals[i]);
    const vRules = members
      .filter((index) => index >= horizontals.length)
      .map((i) => verticals[i - horizontals.length]);

    const xs = levels(vRules.map((rule) => rule.at));
    const ys = levels(hRules.map((rule) => rule.at));
    // Two cells in each direction: a page border (one cell) is not a table.
    if (xs.length < MIN_X_LEVELS || ys.length < MIN_Y_LEVELS) continue;

    // Only the rules that actually span the grid matter; stray ones would add
    // phantom rows and columns.
    const left = Math.min(...vRules.map((rule) => rule.at));
    const right = Math.max(...vRules.map((rule) => rule.at));
    const top = Math.min(...hRules.map((rule) => rule.at));
    const bottom = Math.max(...hRules.map((rule) => rule.at));
    if (right - left < 12 || bottom - top < 12) continue;

    tables.push({ xs, ys });
  }

  return tables.sort((a, b) => a.ys[0] - b.ys[0] || a.xs[0] - b.xs[0]);
}

/** True when a rule exists at `at` covering `[start, end]`. */
function covered(rules: PageRule[], kind: 'h' | 'v', at: number, start: number, end: number): boolean {
  const slack = MERGE_TOLERANCE;
  return rules.some(
    (rule) =>
      rule.kind === kind &&
      Math.abs(rule.at - at) <= MERGE_TOLERANCE &&
      rule.start <= start + slack &&
      rule.end >= end - slack,
  );
}

export interface GridCell {
  column: number;
  span: number;
  /** Row index within the table. */
  row: number;
}

/**
 * Which grid cells exist, and which neighbour a cell merges with when the rule
 * between them is missing (a spanning title, a merged data cell).
 */
export function tableCells(table: TableBox, rules: PageRule[]): GridCell[] {
  const cells: GridCell[] = [];

  for (let row = 0; row + 1 < table.ys.length; row += 1) {
    const top = table.ys[row];
    const bottom = table.ys[row + 1];
    let column = 0;

    while (column + 1 < table.xs.length) {
      const left = table.xs[column];
      const right = table.xs[column + 1];
      const hasTop = covered(rules, 'h', top, left, right);
      const hasBottom = covered(rules, 'h', bottom, left, right);
      const hasLeft = covered(rules, 'v', left, top, bottom);
      const hasRight = covered(rules, 'v', right, top, bottom);
      const isCell = (hasTop || hasBottom) && (hasLeft || hasRight);
      if (!isCell) {
        column += 1;
        continue;
      }

      // Extend over following columns while the separator rule is missing, but
      // never past a rule that does exist deeper in the row (a real cell border).
      let span = 1;
      while (column + span + 1 < table.xs.length) {
        const nextLeft = table.xs[column + span];
        if (covered(rules, 'v', nextLeft, top, bottom)) break;
        span += 1;
      }

      cells.push({ column, span, row });
      column += span;
    }
  }

  return cells;
}

/** Index of the interval of `levels` that contains `value`, or -1 if none. */
function intervalAt(levels: number[], value: number): number {
  for (let index = 0; index + 1 < levels.length; index += 1) {
    if (value >= levels[index] && value <= levels[index + 1]) return index;
  }
  return -1;
}

/** Where a fragment sits: the table that owns it, and its cell. */
function locate(
  fragment: TextFragment,
  tables: { box: TableBox; cells: GridCell[] }[],
): { table: { box: TableBox; cells: GridCell[] }; cell: GridCell } | null {
  const centerX = fragment.x + advanceWidth(fragment) / 2;
  // Fragments carry the baseline; lift a little to land inside the cell box.
  const centerY = fragment.y - fragment.h * 0.35;

  for (const table of tables) {
    const { xs, ys } = table.box;
    const column = intervalAt(xs, centerX);
    const row = intervalAt(ys, centerY);
    if (column < 0 || row < 0) continue;

    // A spanning cell owns every grid column it covers.
    const cell = table.cells.find(
      (entry) => entry.row === row && column >= entry.column && column < entry.column + entry.span,
    );
    if (!cell) continue;
    return { table, cell };
  }

  return null;
}

function joinCellText(fragments: TextFragment[]): string {
  const lines: { y: number; parts: TextFragment[] }[] = [];
  for (const fragment of [...fragments].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line.y - fragment.y) <= Math.max(1.5, fragment.h * 0.4)) {
      line.parts.push(fragment);
      continue;
    }
    lines.push({ y: fragment.y, parts: [fragment] });
  }

  return lines
    .map((line) =>
      line.parts
        .sort((a, b) => a.x - b.x)
        .map((fragment) => fragment.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join(' ');
}

function widthInChars(points: number): number {
  const chars = Math.round(points / POINTS_PER_CHAR);
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, chars));
}

/** `900,000` / `1.234`: three digits behind the separator, so it could be either. */
const AMBIGUOUS_GROUP = /^\d{1,3}(?:[.,]\d{3})+$/;

/** A value already read as a number that used thousands grouping (`1,500,000`). */
const GROUPED_NUMBER = /^\d{1,3}(?:[.,]\d{3}){2,}$/;

/**
 * Reads the numbers of a column that a single cell cannot read on its own.
 * `900,000` is ambiguous in isolation, but not in a column where other cells
 * prove the grouping (`1,500,000`) or where the whole column groups the same
 * way — a column of prices is never a column of decimals with three places.
 */
export function promoteColumnNumbers(rows: TableRow[]): TableRow[] {
  const promoted = rows.map((row) => ({ cells: row.cells.map((cell) => ({ ...cell })) }));

  const columns = new Map<number, TableCell[]>();
  for (const row of promoted) {
    for (const cell of row.cells) {
      if (cell.span > 1) continue;
      const list = columns.get(cell.column) ?? [];
      list.push(cell);
      columns.set(cell.column, list);
    }
  }

  for (const cells of columns.values()) {
    const ambiguous = cells.filter(
      (cell) => cell.number === undefined && AMBIGUOUS_GROUP.test(cell.text.trim()),
    );
    if (!ambiguous.length) continue;

    const provenByColumn = cells.some(
      (cell) => cell.number !== undefined && GROUPED_NUMBER.test(cell.text.trim()),
    );
    if (!provenByColumn && ambiguous.length < 2) continue;

    for (const cell of ambiguous) {
      const digits = cell.text.trim().replace(/[.,]/g, '');
      const value = Number(digits);
      if (Number.isFinite(value)) cell.number = value;
    }
  }

  return promoted;
}

export interface RuledTableResult {
  /** Rows of a table found from rules, already in workbook shape. */
  rows: TableRow[];
  /** Vertical position (points from the page top) of each row, for interleaving. */
  rowTops: number[];
  /** Excel width for each column. */
  columnWidths: number[];
  /** Number of grid columns. */
  columns: number;
  /** Characters of text that made it into the grid. */
  charCount: number;
  /** Fragments that did not land in any cell, left for the whitespace fallback. */
  leftovers: TextFragment[];
}

/**
 * Turns the ruled tables of a page into rows. `leftovers` are the fragments that
 * fell outside every table, so a page mixing a table with prose keeps the prose.
 */
export function ruledTables(
  rules: PageRule[],
  fragments: TextFragment[],
): RuledTableResult {
  const merged = mergeRules(rules);
  const boxes = findTables(merged);
  if (!boxes.length) {
    return {
      rows: [],
      rowTops: [],
      columnWidths: [],
      columns: 0,
      charCount: 0,
      leftovers: fragments,
    };
  }

  const tables = boxes.map((box) => ({ box, cells: tableCells(box, merged) }));
  const columns = Math.max(...tables.map((table) => table.box.xs.length - 1));

  // Bucket fragments by the table cell that owns them.
  const buckets = new Map<string, TextFragment[]>();
  const leftovers: TextFragment[] = [];
  for (const fragment of fragments) {
    if (!fragment.str.trim()) continue;
    const found = locate(fragment, tables);
    if (!found) {
      leftovers.push(fragment);
      continue;
    }
    const key = `${tables.indexOf(found.table)}:${found.cell.row}:${found.cell.column}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(fragment);
    buckets.set(key, bucket);
  }

  const collected: { row: TableRow; top: number }[] = [];
  const widths = new Array<number>(columns).fill(MIN_COLUMN_WIDTH);
  let charCount = 0;

  tables.forEach((table, tableIndex) => {
    const rowCount = table.box.ys.length - 1;

    // Column widths follow the drawn grid, which is the real column width.
    table.box.xs.forEach((left, index) => {
      if (index + 1 >= table.box.xs.length) return;
      widths[index] = Math.max(widths[index], widthInChars(table.box.xs[index + 1] - left));
    });

    for (let row = 0; row < rowCount; row += 1) {
      const cells: TableCell[] = [];
      for (const cell of table.cells.filter((entry) => entry.row === row)) {
        const fragmentsInCell = buckets.get(`${tableIndex}:${row}:${cell.column}`) ?? [];
        const text = joinCellText(fragmentsInCell);
        if (!text) continue;
        charCount += text.length;
        cells.push({
          column: cell.column,
          text,
          span: cell.span,
          bold: fragmentsInCell.every((fragment) => fragment.bold),
          number: parseCellNumber(text),
        });
      }
      if (cells.length) collected.push({ row: { cells }, top: table.box.ys[row] });
    }
  });

  // Document order, so prose above a table stays above it in the sheet.
  collected.sort((a, b) => a.top - b.top);

  return {
    rows: promoteColumnNumbers(collected.map((entry) => entry.row)),
    rowTops: collected.map((entry) => entry.top),
    columnWidths: widths,
    columns,
    charCount,
    leftovers,
  };
}

/** Spreadsheet page built from rules, with the unruled remainder woven back in. */
export function tablePageFromRules(
  rules: PageRule[],
  fragments: TextFragment[],
  width: number,
  height: number,
  fallback: (leftovers: TextFragment[]) => TablePage,
): TablePage {
  const result = ruledTables(rules, fragments);
  if (!result.rows.length) return fallback(fragments);

  const remainder = result.leftovers.length ? fallback(result.leftovers) : null;
  const columns = Math.max(result.columns, remainder?.columns ?? 0);

  // Prose outside the table is not part of its column grid, so its own column
  // offsets mean nothing here: start it at column A and keep the reading order.
  const remainderRows = (remainder?.rows ?? []).map((row) => {
    let next = 0;
    return {
      cells: row.cells.map((cell) => {
        const placed = { ...cell, column: next };
        next += cell.span;
        return placed;
      }),
    };
  });

  // The remainder keeps the order of the page, so walk both lists by position:
  // a heading above the table must stay above it in the sheet.
  const merged: TableRow[] = [];
  const rows = result.rows;

  if (remainderRows.length) {
    const leftoverTops = remainder?.rowTops ?? [];
    const remaining = remainderRows;
    let cursor = 0;

    for (let index = 0; index < rows.length; index += 1) {
      const top = result.rowTops[index];
      while (cursor < remaining.length && (leftoverTops[cursor] ?? 0) <= top) {
        merged.push(remaining[cursor]);
        cursor += 1;
      }
      merged.push(rows[index]);
    }
    // Prose below the last table row still belongs on the sheet.
    while (cursor < remaining.length) {
      merged.push(remaining[cursor]);
      cursor += 1;
    }
  } else {
    merged.push(...rows);
  }

  // A ruled table always reports its widths, so the remainder never has to.
  const columnWidths = result.columnWidths;

  return {
    width,
    height,
    columns,
    columnWidths: Array.from({ length: columns }, (_, index) =>
      Math.max(columnWidths[index] ?? MIN_COLUMN_WIDTH, MIN_COLUMN_WIDTH),
    ),
    rows: merged,
    charCount: result.charCount + (remainder?.charCount ?? 0),
  };
}
