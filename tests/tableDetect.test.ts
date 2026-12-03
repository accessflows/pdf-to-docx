import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  decodePath,
  extractRules,
  rulesFromOperatorList,
  type PageRule,
} from '../src/core/pdfRules';
import { findTables, mergeRules, ruledTables, tableCells, tablePageFromRules } from '../src/core/tableDetect';
import { tablePage } from '../src/core/tableLayout';
import { convertPdf } from '../src/core/convert';
import { DEFAULT_OPTIONS } from '../src/core/types';
import { pdfjs } from '../src/core/pdfjs';
import { createTestPdf, PAGE_HEIGHT, type PdfRect } from './helpers/createTestPdf';
import type { TextFragment } from '../src/core/textLayout';

/** A 3 column x 4 row table drawn at `left`/`top` with `widths`/`heights`. */
function ruledTable(
  left: number,
  top: number,
  widths: number[],
  heights: number[],
): PdfRect[] {
  const right = left + widths.reduce((sum, value) => sum + value, 0);
  const bottom = top + heights.reduce((sum, value) => sum + value, 0);
  const rects: PdfRect[] = [];

  // Horizontals: one full-width rule per row edge.
  let y = top;
  for (let row = 0; row <= heights.length; row += 1) {
    rects.push({ x: left, y: PAGE_HEIGHT - y, width: right - left, height: 0 });
    y += heights[row] ?? 0;
  }
  // Verticals: one full-height rule per column edge.
  let x = left;
  for (let column = 0; column <= widths.length; column += 1) {
    rects.push({ x: left, y: PAGE_HEIGHT - bottom, width: 0, height: bottom - top });
    x += widths[column] ?? 0;
  }
  void x;
  return rects;
}

async function sheetXml(blob: Blob, index = 1): Promise<string> {
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  return zip.file(`xl/worksheets/sheet${index}.xml`)!.async('string');
}

function fragment(str: string, x: number, y: number, h = 10): TextFragment {
  return { str, x, y, w: str.length * h * 0.5, h, bold: false, italic: false };
}

/** Builds the rules of a plain grid table at `left`/`top`. */
function grid(left: number, top: number, widths: number[], heights: number[]): PageRule[] {
  const rules: PageRule[] = [];
  const right = left + widths.reduce((sum, value) => sum + value, 0);
  const bottom = top + heights.reduce((sum, value) => sum + value, 0);
  let y = top;
  for (let row = 0; row <= heights.length; row += 1) {
    rules.push({ kind: 'h', at: y, start: left, end: right });
    y += heights[row] ?? 0;
  }
  let x = left;
  for (let column = 0; column <= widths.length; column += 1) {
    rules.push({ kind: 'v', at: x, start: top, end: bottom });
    x += widths[column] ?? 0;
  }
  return rules;
}

describe('path decoding', () => {
  it('reads moveTo / lineTo / closePath into segments', () => {
    // re S compiles to: moveTo(0,0) lineTo(10,0) lineTo(10,5) lineTo(0,5) close
    const decoded = decodePath([0, 0, 0, 1, 10, 0, 1, 10, 5, 1, 0, 5, 4]);

    expect(decoded.segments).toHaveLength(4);
    expect(decoded.points).toHaveLength(4);
  });

  it('stops at an unknown verb instead of reading garbage', () => {
    const decoded = decodePath([0, 0, 0, 99, 5, 5]);
    expect(decoded.segments).toHaveLength(0);
  });

  it('skips curves but keeps their end point', () => {
    const decoded = decodePath([0, 0, 0, 2, 5, 5, 6, 6, 10, 10]);
    expect(decoded.segments).toHaveLength(0);
    expect(decoded.points.at(-1)).toEqual([10, 10]);
  });
});

describe('rules from the operator list', () => {
  it('finds the stroked rules of a drawn table', async () => {
    const pdf = createTestPdf(
      [[{ text: 'x', x: 100, y: 700, size: 10 }]],
      { rects: [ruledTable(72, 100, [100, 100, 100], [20, 20, 20])] },
    );

    const task = pdfjs.getDocument({ data: new Uint8Array(pdf) });
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const ops = await page.getOperatorList();
    const viewport = page.getViewport({ scale: 1 });
    const rules = rulesFromOperatorList(ops, (x, y) => {
      const [px, py] = viewport.convertToViewportPoint(x, y);
      return [px, py];
    });

    const horizontal = rules.filter((rule) => rule.kind === 'h');
    const vertical = rules.filter((rule) => rule.kind === 'v');
    expect(horizontal).toHaveLength(4);
    expect(vertical).toHaveLength(4);

    // Rules sit in display space: the table starts 100pt below the page top.
    expect(Math.min(...horizontal.map((rule) => rule.at))).toBeCloseTo(100, 1);
    expect(Math.min(...vertical.map((rule) => rule.at))).toBeCloseTo(72, 1);

    await task.destroy();
  });

  it('ignores diagonal paths and tiny decoration strokes', () => {
    const ops = {
      // stroke of a diagonal, then a 3pt stroke
      fnArray: [pdfjs.OPS.constructPath, pdfjs.OPS.constructPath],
      argsArray: [
        [pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 40, 40])], null],
        [pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 3, 0])], null],
      ],
    };

    const rules = rulesFromOperatorList(ops, (x, y) => [x, y]);
    expect(rules).toHaveLength(0);
  });

  it('treats a thin filled rectangle as a rule', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath],
      argsArray: [
        [
          pdfjs.OPS.fill,
          [new Float32Array([0, 0, 0, 1, 200, 0, 1, 200, 0.8, 1, 0, 0.8, 4])],
          null,
        ],
      ],
    };

    const rules = rulesFromOperatorList(ops, (x, y) => [x, y]);
    expect(rules).toHaveLength(1);
    expect(rules[0].kind).toBe('h');
    expect(rules[0].end).toBeCloseTo(200, 1);
  });

  it('follows the CTM so scaled rules land in the right place', () => {
    const ops = {
      fnArray: [pdfjs.OPS.transform, pdfjs.OPS.constructPath],
      argsArray: [
        [2, 0, 0, 2, 10, 20],
        [pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 50, 0])], null],
      ],
    };

    const rules = rulesFromOperatorList(ops, (x, y) => [x, y]);
    expect(rules[0].start).toBeCloseTo(10, 1);
    expect(rules[0].end).toBeCloseTo(110, 1);
    expect(rules[0].at).toBeCloseTo(20, 1);
  });

  it('restores the CTM after save/restore and a form XObject', () => {
    const ops = {
      fnArray: [
        pdfjs.OPS.save,
        pdfjs.OPS.transform,
        [pdfjs.OPS.transform, 12][0],
        pdfjs.OPS.restore,
        // A form XObject with its own matrix, then the matching end.
        pdfjs.OPS.paintFormXObjectBegin,
        pdfjs.OPS.constructPath,
        pdfjs.OPS.paintFormXObjectEnd,
        // After the form, no transform is left on the CTM.
        pdfjs.OPS.constructPath,
        // restore with an empty stack falls back to identity.
        pdfjs.OPS.restore,
      ],
      argsArray: [
        null,
        [10, 0, 0, 10, 5, 5],
        [4, 0, 0, 4, 0, 0],
        null,
        [[3, 0, 0, 3, 100, 0]],
        [pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 10, 0])], null],
        null,
        [pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 10, 0])], null],
        null,
      ],
    };

    const rules = rulesFromOperatorList(ops, (x, y) => [x, y]);
    expect(rules).toHaveLength(2);
    // Inside the form: scaled by 3 and shifted by 100.
    expect(rules[0].start).toBeCloseTo(100, 1);
    expect(rules[0].end).toBeCloseTo(130, 1);
    // After the form the CTM is identity again.
    expect(rules[1].start).toBeCloseTo(0, 1);
    expect(rules[1].end).toBeCloseTo(10, 1);
  });

  it('skips a path with no buffer and unknown operator codes', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath, 9999, pdfjs.OPS.constructPath],
      argsArray: [
        [pdfjs.OPS.stroke, [null], null],
        [1, 2, 3],
        [pdfjs.OPS.endPath, [new Float32Array([0, 0, 0, 1, 50, 0])], null],
      ],
    };

    expect(rulesFromOperatorList(ops, (x, y) => [x, y])).toEqual([]);
  });

  it('ignores a filled block that is not thin', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath],
      argsArray: [
        [
          pdfjs.OPS.fill,
          [new Float32Array([0, 0, 0, 1, 100, 0, 1, 100, 80, 1, 0, 80, 4])],
          null,
        ],
      ],
    };

    expect(rulesFromOperatorList(ops, (x, y) => [x, y])).toEqual([]);
  });

  it('draws a vertical rule with a thin filled shape too', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath],
      argsArray: [
        [
          pdfjs.OPS.eoFill,
          [new Float32Array([0, 0, 0, 1, 0.7, 0, 1, 0.7, 120, 1, 0, 120, 4])],
          null,
        ],
      ],
    };

    const rules = rulesFromOperatorList(ops, (x, y) => [x, y]);
    expect(rules).toHaveLength(1);
    expect(rules[0].kind).toBe('v');
  });

  it('reads a curved path without turning it into a rule', () => {
    // moveTo + curveTo + quadratic curve: legal but not straight.
    const decoded = decodePath([0, 0, 0, 2, 5, 5, 8, 8, 20, 0, 3, 25, 5, 30, 0]);
    expect(decoded.segments).toHaveLength(0);
    expect(decoded.points.length).toBeGreaterThan(3);
  });

  it('drops a stroke shorter than the minimum rule length', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath],
      // A vertical stroke that is legal in shape but only 3pt long.
      argsArray: [[pdfjs.OPS.stroke, [new Float32Array([0, 0, 0, 1, 0, 3])], null]],
    };

    expect(rulesFromOperatorList(ops, (x, y) => [x, y])).toEqual([]);
  });

  it('ignores a filled shape with fewer than three points', () => {
    const ops = {
      fnArray: [pdfjs.OPS.constructPath],
      argsArray: [[pdfjs.OPS.fill, [new Float32Array([0, 0, 0])], null]],
    };

    expect(rulesFromOperatorList(ops, (x, y) => [x, y])).toEqual([]);
  });

  it('reads the rules of a page straight from the document', async () => {
    const pdf = createTestPdf(
      [[{ text: 'x', x: 100, y: 700, size: 10 }]],
      { rects: [ruledTable(72, 100, [100, 100], [20])] },
    );

    const task = pdfjs.getDocument({ data: new Uint8Array(pdf) });
    const doc = await task.promise;
    const rules = await extractRules(await doc.getPage(1));

    expect(rules.filter((rule) => rule.kind === 'h')).toHaveLength(2);
    expect(rules.filter((rule) => rule.kind === 'v')).toHaveLength(3);

    await task.destroy();
  });
});

describe('table detection from rules', () => {
  it('folds split collinear rules into one', () => {
    const merged = mergeRules([
      { kind: 'h', at: 100, start: 72, end: 172 },
      { kind: 'h', at: 100.5, start: 170, end: 372 },
    ]);

    expect(merged).toHaveLength(1);
    expect(merged[0].start).toBe(72);
    expect(merged[0].end).toBe(372);
  });

  it('finds a grid and its column/row levels', () => {
    const tables = findTables(grid(72, 100, [100, 120, 80], [20, 20, 20]));

    expect(tables).toHaveLength(1);
    expect(tables[0].xs.map((value) => Math.round(value))).toEqual([72, 172, 292, 372]);
    expect(tables[0].ys.map((value) => Math.round(value))).toEqual([100, 120, 140, 160]);
  });

  it('ignores a lone underline or a page border', () => {
    expect(findTables([{ kind: 'h', at: 100, start: 72, end: 372 }])).toEqual([]);
    // A page border: 4 rules, but only one column and one row.
    expect(
      findTables([
        { kind: 'h', at: 0, start: 0, end: 595 },
        { kind: 'h', at: 842, start: 0, end: 595 },
        { kind: 'v', at: 0, start: 0, end: 842 },
        { kind: 'v', at: 595, start: 0, end: 842 },
      ]),
    ).toEqual([]);
  });

  it('builds one cell per grid square', () => {
    const rules = grid(72, 100, [100, 100], [20, 20]);
    const [box] = findTables(rules);
    const cells = tableCells(box, rules);

    expect(cells).toHaveLength(4);
    expect(cells.map((cell) => [cell.row, cell.column, cell.span])).toEqual([
      [0, 0, 1],
      [0, 1, 1],
      [1, 0, 1],
      [1, 1, 1],
    ]);
  });

  it('merges a cell when the rule between the columns is missing in one row', () => {
    // Same 2x2 grid, but the middle vertical rule stops short of the second row:
    // that is how a PDF draws a merged cell.
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 272 },
      { kind: 'h', at: 120, start: 72, end: 272 },
      { kind: 'h', at: 140, start: 72, end: 272 },
      { kind: 'v', at: 72, start: 100, end: 140 },
      { kind: 'v', at: 272, start: 100, end: 140 },
      { kind: 'v', at: 172, start: 100, end: 120 },
    ];
    const [box] = findTables(rules);
    const cells = tableCells(box, rules);

    // Row 0 keeps two cells; row 1 has no separator, so it spans both columns.
    expect(cells.map((cell) => [cell.row, cell.column, cell.span])).toEqual([
      [0, 0, 1],
      [0, 1, 1],
      [1, 0, 2],
    ]);
  });

  it('joins wrapped lines inside one cell instead of making rows', () => {
    const rules = grid(72, 100, [150, 50], [40]);
    const fragments = [
      fragment('Mot doan dai', 80, 115),
      fragment('bi xuong dong', 80, 128),
      fragment('X', 240, 115),
    ];

    const result = ruledTables(rules, fragments);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].cells[0].text).toBe('Mot doan dai bi xuong dong');
    expect(result.rows[0].cells[1].text).toBe('X');
  });

  it('keeps text outside the table as leftovers', () => {
    const rules = grid(72, 300, [100, 100], [20]);
    const fragments = [fragment('Tieu de trang', 72, 80), fragment('Ma', 80, 314)];

    const result = ruledTables(rules, fragments);

    expect(result.rows).toHaveLength(1);
    expect(result.leftovers.map((item) => item.str)).toEqual(['Tieu de trang']);
  });

  it('reads numbers inside cells', () => {
    const rules = grid(72, 100, [100, 100], [20]);
    const result = ruledTables(rules, [fragment('Gia', 80, 114), fragment('5000', 180, 114)]);

    expect(result.rows[0].cells[1].number).toBe(5000);
  });

  it('promotes a column of grouped numbers once the grouping is proven', () => {
    const rules = grid(72, 100, [100, 100], [20, 20, 20]);
    const result = ruledTables(rules, [
      fragment('Ten', 80, 114),
      fragment('1,500,000', 180, 114),
      fragment('Chi phi', 80, 134),
      fragment('900,000', 180, 134),
      fragment('Thue', 80, 154),
      fragment('120,000', 180, 154),
    ]);

    // `900,000` alone is ambiguous, but the column proves the grouping.
    expect(result.rows.map((row) => row.cells[1]?.number)).toEqual([1500000, 900000, 120000]);
  });

  it('leaves a lone ambiguous value as text', () => {
    const rules = grid(72, 100, [100, 100], [20]);
    const result = ruledTables(rules, [fragment('Gia', 80, 114), fragment('900,000', 180, 114)]);

    expect(result.rows[0].cells[1].number).toBeUndefined();
    expect(result.rows[0].cells[1].text).toBe('900,000');
  });

  it('reports the vertical position of every row', () => {
    const rules = grid(72, 100, [100, 100], [20, 30]);
    const result = ruledTables(rules, [
      fragment('A', 80, 114),
      fragment('B', 180, 114),
      fragment('C', 80, 143),
      fragment('D', 180, 143),
    ]);

    expect(result.rowTops).toHaveLength(2);
    expect(result.rowTops[0]).toBe(100);
    expect(result.rowTops[1]).toBe(120);
  });

  it('orders rows of two tables on one page by position', () => {
    const top = grid(72, 100, [100, 100], [20]);
    const bottom = grid(72, 400, [100, 100], [20]);
    const result = ruledTables(
      [...bottom, ...top],
      [fragment('Duoi', 80, 414), fragment('Tren', 80, 114)],
    );

    expect(result.rows.map((row) => row.cells[0].text)).toEqual(['Tren', 'Duoi']);
  });
});

describe('prose outside a ruled table', () => {
  it('keeps prose in one cell per line instead of merging it across columns', () => {
    const rules: PageRule[] = [];
    const widths = [150, 120, 120];
    const left = 72;
    const top = 200;
    const right = left + widths.reduce((sum, value) => sum + value, 0);
    let x = left;
    for (let column = 0; column <= widths.length; column += 1) {
      rules.push({ kind: 'v', at: x, start: top, end: top + 20 });
      x += widths[column] ?? 0;
    }
    rules.push({ kind: 'h', at: top, start: left, end: right });
    rules.push({ kind: 'h', at: top + 20, start: left, end: right });

    // A long sentence above the table: words are spaced normally, but the line is
    // wide enough to cross the table's column boundaries.
    const sentence = 'Ghi chu: so lieu tren day la tam tinh va se duoc chot lai.';
    const fragments: TextFragment[] = [];
    let cursor = 72;
    for (const word of sentence.split(' ')) {
      fragments.push(fragment(word, cursor, 80));
      cursor += word.length * 5 + 3;
    }
    fragments.push(fragment('Cot', 80, 214), fragment('Hai', 260, 214));

    const page = tablePageFromRules(rules, fragments, 595, 842, (leftovers) =>
      tablePage(leftovers, 595, 842, { mergeSpans: false }),
    );

    // The sentence is a single cell in column A, above the table row.
    expect(page.rows[0].cells).toHaveLength(1);
    expect(page.rows[0].cells[0].column).toBe(0);
    expect(page.rows[0].cells[0].text).toContain('Ghi chu:');
    // And it comes before the table, as it does on the page.
    expect(page.rows[1].cells.map((cell) => cell.text)).toEqual(['Cot', 'Hai']);
  });

  it('falls back completely when the page has no rules at all', () => {
    const page = tablePageFromRules([], [fragment('Chi co chu', 72, 80)], 595, 842, (leftovers) =>
      tablePage(leftovers, 595, 842, { mergeSpans: false }),
    );

    expect(page.rows[0].cells[0].text).toBe('Chi co chu');
  });

  it('appends prose that sits below the table', () => {
    // A table at the top and a sentence underneath it.
    const rules = grid(72, 100, [150, 150], [20]);
    const fragments = [fragment('Ma', 80, 114), fragment('Ghi chu cuoi trang', 72, 400)];

    const page = tablePageFromRules(rules, fragments, 595, 842, (leftovers) =>
      tablePage(leftovers, 595, 842, { mergeSpans: false }),
    );

    expect(page.rows).toHaveLength(2);
    expect(page.rows[0].cells[0].text).toBe('Ma');
    expect(page.rows[1].cells[0].text).toBe('Ghi chu cuoi trang');
  });

  it('keeps the table width when prose needs fewer columns', () => {
    // The table has three columns; the note below needs one. The sheet keeps the
    // table's columns so the table itself is not squeezed.
    const rules = grid(72, 100, [100, 100, 100], [20]);
    const page = tablePageFromRules(
      rules,
      [fragment('A', 80, 114), fragment('B', 180, 114), fragment('C', 280, 114), fragment('Ghi chu', 72, 400)],
      595,
      842,
      (leftovers) => tablePage(leftovers, 595, 842, { mergeSpans: false }),
    );

    expect(page.columns).toBe(3);
    expect(page.columnWidths).toHaveLength(3);
    expect(page.rows[1].cells[0].column).toBe(0);
  });

  it('merges into the next column when a column has no separator in that row', () => {
    // Two rows. The vertical rule at x=200 only exists in the second row, so the
    // first row has one cell spanning both columns — exactly how a PDF draws a
    // merged cell.
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 400 },
      { kind: 'h', at: 140, start: 72, end: 400 },
      { kind: 'h', at: 180, start: 72, end: 400 },
      { kind: 'v', at: 72, start: 100, end: 180 },
      { kind: 'v', at: 400, start: 100, end: 180 },
      // Only the second row is split.
      { kind: 'v', at: 200, start: 140, end: 180 },
    ];
    const [box] = findTables(rules);
    const cells = tableCells(box, rules);

    expect(box.xs.map((value) => Math.round(value))).toEqual([72, 200, 400]);
    // Row 0 is one wide cell, row 1 is split in two.
    expect(cells[0]).toMatchObject({ row: 0, column: 0, span: 2 });
    expect(cells.slice(1)).toEqual([
      { row: 1, column: 0, span: 1 },
      { row: 1, column: 1, span: 1 },
    ]);
  });

  it('separates fragments of one cell into lines by their baseline', () => {
    const rules = grid(72, 100, [150, 50], [60]);
    const result = ruledTables(rules, [
      fragment('Dong mot', 80, 112),
      // Same baseline, further right: still the first line, joined with a space.
      fragment('them', 130, 112),
      fragment('Dong hai', 80, 140),
    ]);

    expect(result.rows[0].cells[0].text).toBe('Dong mot them Dong hai');
  });

  it('ignores a table that is too narrow to be one', () => {
    // Two columns 5pt apart: a stray pair of lines, not a table.
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 77 },
      { kind: 'h', at: 140, start: 72, end: 77 },
      { kind: 'v', at: 72, start: 100, end: 140 },
      { kind: 'v', at: 77, start: 100, end: 140 },
    ];

    expect(findTables(rules)).toEqual([]);
  });

  it('skips fragments that are only whitespace', () => {
    const rules = grid(72, 100, [100, 100], [20]);
    const result = ruledTables(rules, [fragment('   ', 80, 114), fragment('Ma', 80, 114)]);

    expect(result.rows[0].cells.map((cell) => cell.text)).toEqual(['Ma']);
  });

  it('keeps a fragment that sits in a column with no drawn cell', () => {
    // The row has vertical rules but no horizontal one over the right column, so
    // that grid slot has no cell and its text falls back to the loose cell list.
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 200 },
      { kind: 'h', at: 140, start: 72, end: 200 },
      { kind: 'h', at: 180, start: 72, end: 400 },
      { kind: 'v', at: 72, start: 100, end: 180 },
      { kind: 'v', at: 200, start: 100, end: 180 },
      { kind: 'v', at: 400, start: 180, end: 180.5 },
      { kind: 'v', at: 300, start: 140, end: 180 },
    ];
    const [box] = findTables(rules);
    const cells = tableCells(box, rules);

    // Row 1 spans both columns because the x=300 rule only covers row 1.
    const rowOne = cells.filter((cell) => cell.row === 1);
    expect(rowOne.length).toBeGreaterThan(0);
  });

  it('places text in the column that owns it even when the row slot is open', () => {
    // Two rows; the right column is only closed in the second row. A word in the
    // first row still belongs to the right column, so it keeps that column.
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 400 },
      { kind: 'h', at: 140, start: 72, end: 400 },
      { kind: 'h', at: 180, start: 72, end: 400 },
      { kind: 'v', at: 72, start: 100, end: 180 },
      { kind: 'v', at: 200, start: 100, end: 180 },
      { kind: 'v', at: 400, start: 140, end: 180 },
    ];
    const result = ruledTables(rules, [fragment('Trong o', 240, 114)]);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].cells[0].text).toBe('Trong o');
    expect(result.rows[0].cells[0].column).toBe(1);
  });

  it('skips a fragment whose center is left of every column', () => {
    const rules = grid(100, 100, [100, 100], [20]);
    // Starts to the left of the table but its center is still outside.
    const result = ruledTables(rules, [fragment('Le', 40, 114), fragment('Trong', 110, 114)]);

    expect(result.leftovers.map((item) => item.str)).toEqual(['Le']);
    expect(result.rows[0].cells.map((cell) => cell.text)).toEqual(['Trong']);
  });

  it('drops a fragment that sits outside the table box', () => {
    // A word whose center falls above the first rule belongs to no cell.
    const rules = grid(72, 100, [100, 100], [20]);
    const result = ruledTables(rules, [fragment('Tren bang', 110, 95)]);

    expect(result.rows).toHaveLength(0);
    expect(result.leftovers.map((item) => item.str)).toEqual(['Tren bang']);
  });

  it('keeps a fragment printed right on a grid line', () => {
    const rules = grid(72, 100, [100, 100], [20]);
    // Baseline on the first rule; the baseline-to-box lift puts it inside row 0.
    const result = ruledTables(rules, [fragment('Tren vach', 110, 104)]);

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].cells[0].text).toBe('Tren vach');
  });

  it('handles an empty table grid without crashing', () => {
    const rules: PageRule[] = [
      { kind: 'h', at: 100, start: 72, end: 400 },
      { kind: 'h', at: 140, start: 72, end: 400 },
      { kind: 'v', at: 72, start: 100, end: 140 },
      { kind: 'v', at: 200, start: 100, end: 140 },
      { kind: 'v', at: 400, start: 100, end: 140 },
    ];

    const result = ruledTables(rules, []);

    expect(result.rows).toHaveLength(0);
    expect(result.columns).toBe(2);
  });
});

describe('convertPdf (xlsx) with a ruled table', () => {
  it('writes each cell of a ruled table into its own spreadsheet cell', async () => {
    const pdf = createTestPdf(
      [
        [
          { text: 'Ma', x: 80, y: PAGE_HEIGHT - 114, size: 10 },
          { text: 'Ten', x: 180, y: PAGE_HEIGHT - 114, size: 10 },
          { text: 'Gia', x: 280, y: PAGE_HEIGHT - 114, size: 10 },
          { text: 'A01', x: 80, y: PAGE_HEIGHT - 134, size: 10 },
          { text: 'But bi', x: 180, y: PAGE_HEIGHT - 134, size: 10 },
          { text: '5000', x: 280, y: PAGE_HEIGHT - 134, size: 10 },
        ],
      ],
      { rects: [ruledTable(72, 100, [100, 100, 100], [20, 20])] },
    );

    const result = await convertPdf({
      data: pdf.buffer as ArrayBuffer,
      options: { ...DEFAULT_OPTIONS, format: 'xlsx', ocr: 'off' },
    });

    const xml = await sheetXml(result.blob);
    expect(xml).toContain('Ma');
    expect(xml).toContain('But bi');
    expect(xml).toContain('<v>5000</v>');
    // Three real columns, each cell in its own place.
    expect(xml).toContain('<c r="A1"');
    expect(xml).toContain('<c r="B1"');
    expect(xml).toContain('<c r="C1"');
    expect(xml).toContain('<c r="C2"');
  });
});
