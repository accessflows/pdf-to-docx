/**
 * Reads the straight lines a page paints. A PDF draws table borders as stroked
 * paths (or as filled hairlines), so the rules of a table are recoverable from
 * the content stream — this is what makes a ruled table detect exactly instead
 * of being guessed from whitespace.
 *
 * Everything comes back in display space (points from the page top-left), the
 * same space the text fragments use.
 */

import type { PDFPageProxy } from 'pdfjs-dist';
import { pdfjs } from './pdfjs';
import type { OperatorListLike } from './pdfImages';

/** A straight, axis-aligned line painted by the page: a table rule candidate. */
export interface PageRule {
  kind: 'h' | 'v';
  /** y for a horizontal rule, x for a vertical one. */
  at: number;
  /** Start of the rule along its own axis. */
  start: number;
  /** End of the rule along its own axis. */
  end: number;
}

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** Path verbs pdf.js writes into the `constructPath` buffers. */
const MOVE_TO = 0;
const LINE_TO = 1;
const CURVE_TO = 2;
const QUAD_TO = 3;
const CLOSE_PATH = 4;

/** Anything shorter than this is decoration (a check mark, a bullet), not a rule. */
const MIN_RULE_LENGTH = 6;

/** How far a segment may drift off an axis and still count as straight. */
const AXIS_TOLERANCE = 1.2;

/** Below this many points a filled shape is a hairline rule, above it is a block. */
const THIN_FILL = 2.5;

function multiply(m: Matrix, n: ArrayLike<number>): Matrix {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function applyPoint(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

interface DecodedPath {
  segments: { x0: number; y0: number; x1: number; y1: number }[];
  /** Every point the path visits, used to measure a filled shape. */
  points: [number, number][];
}

/** Decodes one `constructPath` buffer into straight segments and its points. */
export function decodePath(buffer: ArrayLike<number>): DecodedPath {
  const segments: DecodedPath['segments'] = [];
  const points: [number, number][] = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let index = 0;

  while (index < buffer.length) {
    const verb = buffer[index];

    if (verb === MOVE_TO) {
      x = buffer[index + 1];
      y = buffer[index + 2];
      startX = x;
      startY = y;
      points.push([x, y]);
      index += 3;
    } else if (verb === LINE_TO) {
      const nextX = buffer[index + 1];
      const nextY = buffer[index + 2];
      segments.push({ x0: x, y0: y, x1: nextX, y1: nextY });
      x = nextX;
      y = nextY;
      points.push([x, y]);
      index += 3;
    } else if (verb === CURVE_TO) {
      points.push([buffer[index + 1], buffer[index + 2]]);
      points.push([buffer[index + 3], buffer[index + 4]]);
      x = buffer[index + 5];
      y = buffer[index + 6];
      points.push([x, y]);
      index += 7;
    } else if (verb === QUAD_TO) {
      points.push([buffer[index + 1], buffer[index + 2]]);
      x = buffer[index + 3];
      y = buffer[index + 4];
      points.push([x, y]);
      index += 5;
    } else if (verb === CLOSE_PATH) {
      segments.push({ x0: x, y0: y, x1: startX, y1: startY });
      x = startX;
      y = startY;
      index += 1;
    } else {
      // An unknown verb means the buffer no longer makes sense; stop politely.
      break;
    }
  }

  return { segments, points };
}

/** Turns two display-space points into a rule, or `null` when it is not axis-aligned. */
function ruleFromSegment(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): PageRule | null {
  if (Math.abs(y1 - y0) <= AXIS_TOLERANCE) {
    const start = Math.min(x0, x1);
    const end = Math.max(x0, x1);
    if (end - start < MIN_RULE_LENGTH) return null;
    return { kind: 'h', at: (y0 + y1) / 2, start, end };
  }

  if (Math.abs(x1 - x0) <= AXIS_TOLERANCE) {
    const start = Math.min(y0, y1);
    const end = Math.max(y0, y1);
    if (end - start < MIN_RULE_LENGTH) return null;
    return { kind: 'v', at: (x0 + x1) / 2, start, end };
  }

  return null;
}

/** A filled shape that is thin in one direction is a rule drawn with a fill. */
function ruleFromFill(points: [number, number][]): PageRule | null {
  if (points.length < 3) return null;

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }

  const width = maxX - minX;
  const height = maxY - minY;
  if (height <= THIN_FILL && width >= MIN_RULE_LENGTH) {
    return { kind: 'h', at: (minY + maxY) / 2, start: minX, end: maxX };
  }
  if (width <= THIN_FILL && height >= MIN_RULE_LENGTH) {
    return { kind: 'v', at: (minX + maxX) / 2, start: minY, end: maxY };
  }
  return null;
}

/**
 * Walks a page's operator list and returns every rule it paints.
 * `toDisplay` maps PDF user space to display space (the page may be rotated).
 */
export function rulesFromOperatorList(
  operatorList: OperatorListLike,
  toDisplay: (x: number, y: number) => [number, number],
): PageRule[] {
  const { OPS } = pdfjs;
  const stroked = new Set([OPS.stroke, OPS.closeStroke, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke]);
  const filled = new Set([OPS.fill, OPS.eoFill]);

  const rules: PageRule[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = IDENTITY;

  const toViewport = (x: number, y: number): [number, number] => {
    const [px, py] = applyPoint(ctm, x, y);
    return toDisplay(px, py);
  };

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const fn = operatorList.fnArray[index];
    const args = operatorList.argsArray[index] as unknown[] | undefined;

    switch (fn) {
      case OPS.save:
        stack.push(ctm);
        break;
      case OPS.restore:
        ctm = stack.pop() ?? IDENTITY;
        break;
      case OPS.transform:
        if (args) ctm = multiply(ctm, args as number[]);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push(ctm);
        if (Array.isArray(args?.[0])) ctm = multiply(ctm, args[0] as number[]);
        break;
      case OPS.paintFormXObjectEnd:
        ctm = stack.pop() ?? IDENTITY;
        break;
      case OPS.constructPath: {
        const paint = Number(args?.[0]);
        const buffer = (args?.[1] as ArrayLike<number>[] | undefined)?.[0];
        if (!buffer) break;

        const decoded = decodePath(buffer);

        if (stroked.has(paint)) {
          for (const segment of decoded.segments) {
            const [x0, y0] = toViewport(segment.x0, segment.y0);
            const [x1, y1] = toViewport(segment.x1, segment.y1);
            const rule = ruleFromSegment(x0, y0, x1, y1);
            if (rule) rules.push(rule);
          }
        } else if (filled.has(paint)) {
          const rule = ruleFromFill(decoded.points.map(([x, y]) => toViewport(x, y)));
          if (rule) rules.push(rule);
        }
        break;
      }
      default:
        break;
    }
  }

  return rules;
}

/** Reads the rules of one page. Requires the operator list only, no canvas. */
export async function extractRules(page: PDFPageProxy): Promise<PageRule[]> {
  const viewport = page.getViewport({ scale: 1 });
  const operatorList = await page.getOperatorList();
  return rulesFromOperatorList(operatorList, (x, y) => {
    const [px, py] = viewport.convertToViewportPoint(x, y);
    return [px, py];
  });
}
