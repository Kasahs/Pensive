// Exercises workspace restoration, draft editing and keyboard navigation to a saved PDF page.
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { desktop } from './support/desktop.mjs';

test('focus mode preserves a draft and document search resumes the selected book', async t => {
  const { app, page, folder } = await desktop(t);
  const pdf = join(folder, 'Long reading list.pdf');
  await writeFile(pdf, pagedPdf(80));
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  const shortcut = key => page.keyboard.press(`${modifier}+${key}`);
  const library = page.getByRole('region', { name: 'Library', exact: true });
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = page.getByRole('dialog', { name: 'Search documents' });
  const header = page.locator('.reading-titlebar');
  const drawer = page.locator('.drawer-frame');
  const contents = page.locator('.reader-contents');
  const pane = page.getByRole('region', { name: 'Reading pane' });

  // Observe the renderer-to-host request while still calling the native method.
  if (process.platform === 'darwin') await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    const show = window.setWindowButtonVisibility.bind(window);
    globalThis.buttonChanges = [];
    window.setWindowButtonVisibility = visible => {
      globalThis.buttonChanges.push(visible);
      show(visible);
    };
  });

  await library.getByRole('button', { name: /Open sample/ }).click();
  await pane.locator('.article-body p').first().waitFor();
  await shortcut('Shift+C');
  await drawer.getByRole('button', { name: 'New chat' }).click();
  const composer = drawer.getByRole('textbox', { name: 'Question for the agent' });
  await composer.fill('Draft');
  await page.keyboard.press('Backspace');
  assert.equal(await composer.inputValue(), 'Draf');
  await pane.waitFor();
  await drawer.getByRole('button', { name: 'Fixed sidebar' }).click();
  await shortcut('Shift+BracketLeft');
  await contents.waitFor();
  await header.getByRole('button', { name: 'Document actions' }).click();
  await header.getByRole('button', { name: 'Toggle focus mode' }).click();
  for (const surface of [header, drawer, contents]) await surface.waitFor({ state: 'hidden' });
  await shortcut('Shift+BracketRight');
  await composer.waitFor();
  assert.equal(await header.isVisible(), false);
  await shortcut('Shift+F');
  for (const surface of [header, drawer, contents]) await surface.waitFor();
  assert.equal(await composer.inputValue(), 'Draf');
  assert.equal(await drawer.getByRole('button', { name: 'Fixed sidebar' }).getAttribute('aria-pressed'), 'true');
  await shortcut('Shift+BracketRight');
  await shortcut('Shift+BracketLeft');
  if (process.platform === 'darwin') {
    assert.deepEqual(await app.evaluate(() => globalThis.buttonChanges.slice(-2)), [false, true]);
  }

  // Find a new library entry by filename, including its extension.
  await page.evaluate(async path => {
    const response = await fetch('/v1/documents/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
    if (!response.ok) throw new Error(await response.text());
  }, pdf);
  await shortcut('Shift+P');
  await palette.waitFor();
  await palette.getByRole('combobox').fill('file search');
  await page.keyboard.press('Enter');
  await search.getByRole('combobox').fill('long reading list.pdf');
  await search.getByRole('option', { name: /Long reading list/ }).waitFor();
  await page.keyboard.press('Enter');
  const position = page.getByRole('textbox', { name: 'Page number' });
  await position.waitFor();
  await position.fill('72');
  await position.press('Enter');
  await page.waitForFunction(() => document.querySelector('.reader-page-field input')?.value === '72');
  await shortcut('Shift+BracketLeft');
  await page.waitForFunction(() => {
    const nav = document.querySelector('.reader-contents nav');
    const current = nav?.querySelector('[aria-current="location"]');
    const row = current?.getBoundingClientRect();
    const viewport = nav?.getBoundingClientRect();
    return current?.textContent === 'Page 72' && nav.scrollTop > 0 && row.top >= viewport.top && row.bottom <= viewport.bottom;
  });
  await shortcut('Shift+BracketLeft');
  await page.keyboard.press('Backspace');
  await library.waitFor();
  await shortcut('Shift+P');
  await palette.getByRole('combobox').fill('resume reading');
  await page.keyboard.press('Enter');
  await page.getByRole('region', { name: 'PDF page 72', exact: true }).waitFor();
  assert.equal(await position.inputValue(), '72');
});

function pagedPdf(count) {
  const pages = Array.from({ length: count }, () => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 760] /Resources << >> /Contents 3 0 R >>');
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${count} /Kids [${pages.map((_, index) => `${index + 4} 0 R`).join(' ')}] >>`,
    '<< /Length 0 >>\nstream\nendstream',
    ...pages,
  ];
  let data = '%PDF-1.5\n';
  const offsets = objects.map((object, index) => {
    const offset = data.length;
    data += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return data + `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`;
}
