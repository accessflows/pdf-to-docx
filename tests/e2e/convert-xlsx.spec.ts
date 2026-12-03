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
