// Verifies the native macOS traffic lights follow the reader's explicit header visibility.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import electronPath from 'electron';
import { _electron } from 'playwright';

test('native window buttons stay visible until the header is hidden', { skip: process.platform !== 'darwin' }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const profile = await mkdtemp(join(tmpdir(), 'reader-window-buttons-'));
  const packaged = process.env.READER_APP;
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = await _electron.launch({
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', profile],
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await app.evaluate(({ BrowserWindow }) => {
      const browser = BrowserWindow.getAllWindows()[0];
      const setVisibility = browser.setWindowButtonVisibility.bind(browser);
      globalThis.windowButtonTest = { visible: true };
      browser.setWindowButtonVisibility = visible => {
        globalThis.windowButtonTest.visible = visible;
        setVisibility(visible);
      };
    });

    async function expectVisibility(visible) {
      for (let attempt = 0; attempt < 50; attempt++) {
        if (await app.evaluate(() => globalThis.windowButtonTest.visible) === visible) return;
        await setTimeout(20);
      }
      assert.fail(`Expected the native window buttons to be ${visible ? 'visible' : 'hidden'}`);
    }

    const header = page.locator('.reading-titlebar');
    await page.getByRole('button', { name: /Open sample/ }).click();
    await header.waitFor();
    await expectVisibility(true);
    await page.mouse.move(250, 200);
    await expectVisibility(true);
    await header.hover({ position: { x: 270, y: 22 } });
    await expectVisibility(true);

    await page.keyboard.press('Meta+Shift+F');
    await header.waitFor({ state: 'hidden' });
    await expectVisibility(false);
    await page.mouse.move(270, 22);
    await expectVisibility(false);
    assert.equal(await header.isVisible(), false);

    await page.keyboard.press('Meta+Shift+T');
    await header.waitFor();
    await expectVisibility(true);
    await page.keyboard.press('Meta+Shift+T');
    await expectVisibility(false);
    await page.keyboard.press('Meta+Shift+F');
    await header.waitFor();
    await expectVisibility(true);

    await page.keyboard.press('Meta+Shift+T');
    await expectVisibility(false);
    await page.keyboard.press('Meta+BracketLeft');
    await page.getByRole('region', { name: 'Library', exact: true }).waitFor();
    await expectVisibility(true);
    await page.keyboard.press('Meta+BracketRight');
    await page.getByRole('region', { name: 'Reading pane' }).waitFor();
    await expectVisibility(false);
    await page.keyboard.press('Meta+Shift+T');
    await header.waitFor();
    await expectVisibility(true);
  } finally { await app.close(); }
});
