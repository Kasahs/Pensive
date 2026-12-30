// Launches the development or packaged desktop with one disposable library per story.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright';

export async function desktop(t, args = []) {
  const folder = await mkdtemp(join(tmpdir(), 'pensive-'));
  const profile = join(folder, 'profile');
  const packaged = process.env.PENSIVE_APP ?? process.env.READER_APP;
  const root = fileURLToPath(new URL('../../', import.meta.url));
  let app;
  t.after(async () => {
    try { await app?.close(); }
    finally { await rm(folder, { recursive: true, force: true }); }
  });

  async function launch() {
    app = await _electron.launch({
      executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Pensive') : electronPath,
      args: [...(packaged ? [] : [root]), '--data-dir', profile, ...args],
    });
    const page = await app.firstWindow();
    page.setDefaultTimeout(10000);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('region', { name: 'Library', exact: true }).waitFor();
    return { app, page, folder, profile, restart, openFile };
  }

  async function restart() {
    await app.close();
    app = undefined;
    return launch();
  }

  function openFile(path) {
    return app.evaluate(({ BrowserWindow }, file) => BrowserWindow.getAllWindows()[0].webContents.send('reader:action', 'file', file), path);
  }

  return launch();
}
