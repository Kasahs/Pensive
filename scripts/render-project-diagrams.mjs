// Regenerates the inline SVGs in PROJECT.html from its editable Mermaid sources.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import electronPath from 'electron';
import { _electron } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const path = join(root, 'PROJECT.html');
let html = await readFile(path, 'utf8');
const parsed = new JSDOM(html);
const diagrams = [...parsed.window.document.querySelectorAll('[data-diagram-source]')].map(node => ({
  id: node.getAttribute('data-diagram-source'), source: node.textContent.trim(),
}));
parsed.window.close();
if (!diagrams.length || new Set(diagrams.map(diagram => diagram.id)).size !== diagrams.length ||
  diagrams.some(diagram => !/^[a-z][a-z0-9-]+$/.test(diagram.id ?? ''))) throw new Error('Check the diagram source IDs in PROJECT.html.');

const temporary = await mkdtemp(join(tmpdir(), 'reader-project-diagrams-'));
let app;
try {
  await build({
    stdin: { contents: 'import mermaid from "mermaid"; window.mermaid = mermaid;', resolveDir: root, sourcefile: 'mermaid-renderer.mjs' },
    outfile: join(temporary, 'mermaid.js'), bundle: true, platform: 'browser', format: 'iife', minify: true, logLevel: 'error',
  });
  await writeFile(join(temporary, 'package.json'), JSON.stringify({ name: 'reader-project-diagrams', version: '1.0.0', main: 'main.cjs' }));
  await writeFile(join(temporary, 'main.cjs'), `const { app, BrowserWindow } = require('electron');
const { join } = require('node:path');
app.setPath('userData', join(__dirname, 'profile'));
app.whenReady().then(() => {
  const window = new BrowserWindow({ show: false, width: 1600, height: 1000, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
  app.on('before-quit', () => { if (!window.isDestroyed()) window.destroy(); });
  void window.loadFile(join(__dirname, 'render.html'));
});`);
  await writeFile(join(temporary, 'render.html'), '<!doctype html><meta charset="utf-8"><script src="mermaid.js"></script><body></body>');
  app = await _electron.launch({ executablePath: electronPath, args: [temporary], timeout: 30000 });
  const page = await app.firstWindow();
  await page.waitForFunction(() => Boolean(window.mermaid));
  const rendered = await page.evaluate(async definitions => {
    const mermaid = window.mermaid;
    mermaid.initialize({
      startOnLoad: false, securityLevel: 'strict', deterministicIds: true, deterministicIDSeed: 'reader-project',
      theme: 'base', fontFamily: 'system-ui, sans-serif', themeVariables: {
        background: '#ffffff', primaryColor: '#e9f4f1', primaryTextColor: '#193b36', primaryBorderColor: '#527e72',
        secondaryColor: '#f3f5f7', tertiaryColor: '#f7f0df', lineColor: '#64748b', textColor: '#243447',
        mainBkg: '#e9f4f1', nodeBorder: '#527e72', clusterBkg: '#f7faf9', clusterBorder: '#adbfc0',
        actorBkg: '#e9f4f1', actorBorder: '#527e72', actorTextColor: '#193b36', noteBkgColor: '#f7f0df',
        noteTextColor: '#453718', noteBorderColor: '#b6a26d', signalColor: '#44566a', signalTextColor: '#243447',
      }, flowchart: { htmlLabels: false, curve: 'basis', useMaxWidth: false },
      sequence: { useMaxWidth: false, wrap: true, actorMargin: 42, diagramMarginX: 12, messageMargin: 30 },
    });
    const result = [];
    const errors = [];
    for (const diagram of definitions) {
      try {
        const { svg } = await mermaid.render(`reader-diagram-${diagram.id}`, diagram.source);
        result.push({ id: diagram.id, svg });
      } catch (error) { errors.push(`${diagram.id}: ${error.message}`); }
    }
    if (errors.length) throw new Error(errors.join('\n\n'));
    return result;
  }, diagrams);

  for (const { id, svg } of rendered) {
    const start = `<!-- diagram:${id}:start -->`;
    const end = `<!-- diagram:${id}:end -->`;
    const from = html.indexOf(start);
    const to = html.indexOf(end, from);
    if (from < 0 || to < 0) throw new Error(`Missing SVG block for ${id}.`);
    html = html.slice(0, from + start.length) + '\n' + svg + '\n' + html.slice(to);
  }
  await writeFile(path, html);
  console.log(`Rendered ${rendered.length} embedded diagrams in PROJECT.html.`);
} finally {
  try { await app?.close(); }
  finally { await rm(temporary, { recursive: true, force: true }); }
}
