import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import JSZip from 'jszip';
import { createTestPdf, PAGE_HEIGHT } from '../helpers/createTestPdf';

/** A one page price list: three columns, one of them a real number. */
function writeTablePdf(): string {
  const file = path.join(os.tmpdir(), `pdf2xlsx-e2e-${Date.now()}.pdf`);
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
  await page.setInputFiles('#file-input', file);

  // Switching to Excel hides the Word-only settings and renames the actions.
  await page.selectOption('#format', 'xlsx');
  await expect(page.locator('#hero-title')).toHaveText('PDF → XLSX');
  await expect(page.locator('#mode')).toBeHidden();
  await expect(page.locator('#image-scale')).toBeHidden();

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
