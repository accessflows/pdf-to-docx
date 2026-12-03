import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { createTestPdf, PAGE_HEIGHT } from '../helpers/createTestPdf';

/** A one page price list: three columns, one of them a real number. */
function writeTablePdf(): string {
  const file = path.join(os.tmpdir(), `pdf2xlsx-e2e-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  fs.writeFileSync(
    file,
    createTestPdf([
      [
        { text: 'Bang gia', x: 72, y: PAGE_HEIGHT - 80, size: 14, bold: true },
        { text: 'Ma', x: 72, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'Ten', x: 250, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'Gia', x: 420, y: PAGE_HEIGHT - 120, size: 10 },
        { text: 'A01', x: 72, y: PAGE_HEIGHT - 140, size: 10 },
        { text: 'But bi', x: 250, y: PAGE_HEIGHT - 140, size: 10 },
        { text: '5000', x: 420, y: PAGE_HEIGHT - 140, size: 10 },
      ],
    ]),
  );
  return file;
}

/** A ruled 3x3 table, the way an invoice draws one. */
function writeRuledTablePdf(): string {
  const file = path.join(
    os.tmpdir(),
    `pdf2xlsx-ruled-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`,
  );
  const left = 72;
  const top = 100;
  const widths = [100, 100, 100];
  const heights = [20, 20];
  const right = left + widths.reduce((sum, value) => sum + value, 0);
  const rects = [];

  // Horizontal rules, one per row edge.
  let y = top;
  for (let row = 0; row <= heights.length; row += 1) {
    rects.push({ x: left, y: PAGE_HEIGHT - y, width: right - left, height: 0 });
    y += heights[row] ?? 0;
  }
  // Vertical rules, one per column edge.
  let x = left;
  const bottom = top + heights.reduce((sum, value) => sum + value, 0);
  for (let column = 0; column <= widths.length; column += 1) {
    rects.push({ x, y: PAGE_HEIGHT - bottom, width: 0, height: bottom - top });
    x += widths[column] ?? 0;
  }

  fs.writeFileSync(
    file,
    createTestPdf(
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
      { rects: [rects] },
    ),
  );
  return file;
}

test('converts a PDF to a spreadsheet when Excel is selected', async ({ page }) => {
  const file = writeTablePdf();

  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console: ${message.text()}`);
  });

  await page.goto('/');

  // Pick the format before adding files: with "convert as soon as files are
  // added" on, a job that finishes before the select lands keeps its own
  // format, and the test would then race against the converter.
  await page.selectOption('#format', 'xlsx');
  await expect(page.locator('#hero-title')).toHaveText('PDF → XLSX');
  // Word-only settings are hidden for spreadsheets.
  await expect(page.locator('#mode')).toBeHidden();
  await expect(page.locator('#image-scale')).toBeHidden();
  await expect(page.locator('#detect-columns')).toBeHidden();
  // Settings a spreadsheet does use stay available.
  await expect(page.locator('#ocr')).toBeVisible();

  await page.setInputFiles('#file-input', file);

  const download = page.getByRole('button', { name: /Download \.xlsx/ });
  await expect(download).toBeVisible();

  const saved = page.waitForEvent('download');
  await download.click();
  const downloadFile = await saved;
  expect(downloadFile.suggestedFilename()).toBe(`${path.parse(file).name}.xlsx`);

  const bytes = fs.readFileSync((await downloadFile.path())!);
  expect(bytes.length).toBeGreaterThan(1000);
  expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK');

  const zip = await JSZip.loadAsync(bytes);
  const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  expect(sheet).toContain('But bi');
  expect(sheet).toContain('<v>5000</v>');
  expect(sheet).toContain('<c r="C3"');

  expect(problems).toEqual([]);
  fs.unlinkSync(file);
});

test('reads the cells of a ruled table from the drawn borders', async ({ page }) => {
  const file = writeRuledTablePdf();

  await page.goto('/');
  await page.selectOption('#format', 'xlsx');
  await page.setInputFiles('#file-input', file);

  const download = page.getByRole('button', { name: /Download \.xlsx/ });
  await expect(download).toBeVisible();

  const saved = page.waitForEvent('download');
  await download.click();
  const bytes = fs.readFileSync((await (await saved).path())!);

  const zip = await JSZip.loadAsync(bytes);
  const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');

  // Without border detection the three columns would collapse into one string.
  expect(sheet).toContain('<c r="A1"');
  expect(sheet).toContain('<c r="B1"');
  expect(sheet).toContain('<c r="C1"');
  expect(sheet).toContain('<c r="C2"');
  expect(sheet).toContain('<v>5000</v>');
  expect(sheet).toContain('But bi');

  fs.unlinkSync(file);
});

test('puts a multi-page PDF on a single sheet', async ({ page }) => {
  const file = path.join(
    os.tmpdir(),
    `pdf2xlsx-pages-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`,
  );
  fs.writeFileSync(
    file,
    createTestPdf([
      [{ text: 'Trang mot', x: 72, y: PAGE_HEIGHT - 80, size: 12 }],
      [{ text: 'Trang hai', x: 72, y: PAGE_HEIGHT - 80, size: 12 }],
      [{ text: 'Trang ba', x: 72, y: PAGE_HEIGHT - 80, size: 12 }],
    ]),
  );

  await page.goto('/');
  await page.selectOption('#format', 'xlsx');
  await page.setInputFiles('#file-input', file);

  const download = page.getByRole('button', { name: /Download \.xlsx/ });
  await expect(download).toBeVisible();

  const saved = page.waitForEvent('download');
  await download.click();
  const bytes = fs.readFileSync((await (await saved).path())!);

  const zip = await JSZip.loadAsync(bytes);
  const sheets = Object.keys(zip.files).filter(
    (name) => name.startsWith('xl/worksheets/') && name.endsWith('.xml'),
  );
  expect(sheets).toEqual(['xl/worksheets/sheet1.xml']);

  const sheet = await zip.file('xl/worksheets/sheet1.xml')!.async('string');
  // All three pages are in the one sheet, in page order.
  expect(sheet).toContain('Trang mot');
  expect(sheet).toContain('Trang hai');
  expect(sheet).toContain('Trang ba');
  expect(sheet.indexOf('Trang mot')).toBeLessThan(sheet.indexOf('Trang hai'));
  expect(sheet.indexOf('Trang hai')).toBeLessThan(sheet.indexOf('Trang ba'));

  fs.unlinkSync(file);
});

test('re-runs a finished job as a spreadsheet after switching the format', async ({ page }) => {
  const file = writeTablePdf();

  await page.goto('/');
  // The default format is Word, so the first run produces a DOCX.
  await page.setInputFiles('#file-input', file);
  await expect(page.getByRole('button', { name: /Download \.docx/ })).toBeVisible();

  // A finished job keeps the format it was converted with, and the main button
  // turns into "Convert again" to redo it with the new setting.
  await page.selectOption('#format', 'xlsx');
  const rerun = page.getByRole('button', { name: 'Convert again' });
  await expect(rerun).toBeVisible();
  await rerun.click();

  const download = page.getByRole('button', { name: /Download \.xlsx/ });
  await expect(download).toBeVisible();

  const saved = page.waitForEvent('download');
  await download.click();
  expect((await saved).suggestedFilename()).toBe(`${path.parse(file).name}.xlsx`);

  fs.unlinkSync(file);
});
