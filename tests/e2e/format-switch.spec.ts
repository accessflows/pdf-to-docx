import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { createTestPdf, PAGE_HEIGHT } from '../helpers/createTestPdf';

/**
 * Guards the ordering rule the Excel spec depends on: a job that finishes
 * before the format select lands keeps its own format, so tests must choose the
 * format first. Runs the old ordering on purpose and asserts it goes wrong.
 */
test('a job that finished as DOCX keeps .docx after switching to Excel', async ({ page }) => {
  const file = path.join(
    os.tmpdir(),
    `race-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`,
  );
  fs.writeFileSync(file, createTestPdf([[{ text: 'X', x: 72, y: PAGE_HEIGHT - 80, size: 12 }]]));

  await page.goto('/');
  await page.setInputFiles('#file-input', file);
  await expect(page.getByRole('button', { name: /Download \.docx/ })).toBeVisible();

  await page.selectOption('#format', 'xlsx');

  // The headline follows the setting, but the done job keeps the file it made.
  await expect(page.locator('#hero-title')).toHaveText('PDF → XLSX');
  await expect(page.getByRole('button', { name: /Download \.docx/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Download \.xlsx/ })).toHaveCount(0);

  fs.unlinkSync(file);
});
