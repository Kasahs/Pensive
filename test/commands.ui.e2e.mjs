// Exercises command dispatch, focus restoration, and quick document selection in Electron.
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import electronPath from 'electron';
import { _electron } from 'playwright';

test('commands and shortcuts share independent reader controls and document navigation', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temporary = await mkdtemp(join(tmpdir(), 'reader-commands-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const pdf = join(temporary, 'Long reading list.pdf');
  await writeFile(pdf, pagedPdf(80));
  const packaged = process.env.READER_APP;
  const app = await _electron.launch({
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', join(temporary, 'profile')],
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
    const shortcut = key => page.keyboard.press(`${modifier}+${key}`);
    const library = page.getByRole('region', { name: 'Library', exact: true });
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const search = page.getByRole('dialog', { name: 'Search documents' });
    const header = page.locator('.reading-titlebar');
    const drawer = page.locator('.drawer-frame');
    const contents = page.locator('.reader-contents');
    const pane = page.getByRole('region', { name: 'Reading pane' });
    const visibility = async (element, visible) => {
      await element.waitFor({ state: visible ? 'visible' : 'hidden' });
      assert.equal(await element.getAttribute('aria-hidden'), String(!visible));
    };

    await library.getByRole('button', { name: /Open sample/ }).waitFor();
    await shortcut('Shift+P');
    await palette.waitFor();
    assert.equal(await palette.getByRole('option').count(), 9);
    assert.equal(await palette.getByRole('option', { name: /Toggle focus mode/ }).getAttribute('aria-disabled'), 'true');
    assert.equal(await palette.getByRole('option', { name: /Return to reader/ }).getAttribute('aria-disabled'), 'true');
    await palette.getByRole('combobox').fill('file search');
    await page.keyboard.press('Enter');
    await search.waitFor();
    await search.getByText('Your library is empty.').waitFor();
    await page.keyboard.press('Escape');
    await search.waitFor({ state: 'hidden' });

    await library.getByRole('button', { name: /Open sample/ }).click();
    await pane.locator('.article-body p').first().waitFor();
    await visibility(header, true);
    await shortcut('Shift+H');
    await visibility(drawer, true);
    await drawer.getByRole('button', { name: /^Highlights/ }).waitFor();
    assert.equal(await drawer.getByRole('button', { name: /^Highlights/ }).getAttribute('class'), 'selected');
    await shortcut('Shift+C');
    await drawer.getByRole('button', { name: 'New chat' }).click();
    const composer = drawer.getByRole('textbox', { name: 'Question for the agent' });
    await composer.fill('Draft');
    await page.keyboard.press('Backspace');
    assert.equal(await composer.inputValue(), 'Draf');
    await pane.waitFor();
    await drawer.getByRole('button', { name: 'Fixed sidebar' }).click();
    await shortcut('Shift+BracketRight');
    await visibility(drawer, false);
    await shortcut('Shift+BracketRight');
    await visibility(drawer, true);
    assert.equal(await composer.inputValue(), 'Draf');
    assert.equal(await drawer.getByRole('button', { name: 'Fixed sidebar' }).getAttribute('aria-pressed'), 'true');

    await shortcut('Shift+BracketLeft');
    await visibility(contents, true);
    await header.getByRole('button', { name: 'Hide reading companion' }).click();
    await visibility(drawer, false);
    await visibility(contents, true);
    await header.getByRole('button', { name: 'Show reading companion' }).click();
    await visibility(drawer, true);
    await visibility(contents, true);
    await header.getByRole('button', { name: 'Document actions' }).click();
    await header.getByRole('button', { name: 'Toggle focus mode' }).click();
    await visibility(header, false);
    await visibility(drawer, false);
    await visibility(contents, false);

    await shortcut('Shift+BracketRight');
    await visibility(drawer, true);
    await visibility(header, false);
    await visibility(contents, false);
    await shortcut('Shift+BracketLeft');
    await visibility(contents, true);
    await shortcut('Shift+T');
    await visibility(header, true);
    await visibility(drawer, true);
    await visibility(contents, true);
    await shortcut('Shift+BracketRight');
    await visibility(drawer, false);
    await shortcut('Shift+F');
    await visibility(header, true);
    await visibility(drawer, true);
    await visibility(contents, true);
    assert.equal(await composer.inputValue(), 'Draf');

    await shortcut('Shift+P');
    await palette.getByRole('combobox').fill('toggle header');
    await page.keyboard.press('Enter');
    await visibility(header, false);
    await visibility(contents, true);
    await visibility(drawer, true);
    await shortcut('Shift+P');
    await palette.getByRole('combobox').fill('toggle header');
    await palette.getByRole('option', { name: /Toggle header/ }).click();
    await visibility(header, true);
    await shortcut('Shift+BracketRight');
    await shortcut('Shift+BracketLeft');

    // Find a new library entry by filename, including its extension.
    await page.evaluate(async path => {
      const response = await fetch('/v1/documents/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
      if (!response.ok) throw new Error(await response.text());
    }, pdf);
    await shortcut('P');
    await search.getByRole('combobox').fill('long reading list.pdf');
    await search.getByRole('option', { name: /Long reading list/ }).waitFor();
    await page.keyboard.press('Enter');
    const position = page.getByRole('textbox', { name: 'Page number' });
    await position.waitFor();
    await position.fill('72');
    await position.press('Enter');
    await page.waitForFunction(() => document.querySelector('.reader-page-field input')?.value === '72');
    await shortcut('Shift+BracketLeft');
    await contents.getByRole('button', { name: 'Page 72', exact: true }).waitFor();
    await page.waitForFunction(() => {
      const nav = document.querySelector('.reader-contents nav');
      const current = nav?.querySelector('[aria-current="location"]');
      const row = current?.getBoundingClientRect();
      const viewport = nav?.getBoundingClientRect();
      return current?.textContent === 'Page 72' && nav.scrollTop > 0 && row.top >= viewport.top && row.bottom <= viewport.bottom;
    });
    await shortcut('Shift+BracketLeft');
    await shortcut('BracketLeft');
    await library.waitFor();
    await shortcut('BracketRight');
    await position.waitFor();
    await page.waitForFunction(() => document.querySelector('.reader-page-field input')?.value === '72');
    await page.keyboard.press('Backspace');
    await library.waitFor();

    await shortcut('P');
    await search.getByRole('option', { name: /Long reading list/ }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await pane.locator('.article-body p').first().waitFor();
    await shortcut('BracketLeft');
    await library.waitFor();
    await shortcut('Shift+P');
    await palette.getByRole('combobox').fill('resume reading');
    await page.keyboard.press('Enter');
    await pane.locator('.article-body p').first().waitFor();
  } finally { await app.close(); }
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
