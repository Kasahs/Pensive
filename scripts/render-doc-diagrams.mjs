// Validates and pre-renders every Mermaid definition into light/dark static SVGs for VitePress.
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import electronPath from 'electron';
import { _electron } from 'playwright';

const root = fileURLToPath(new URL('../', import.meta.url));
const docs = join(root, 'docs');
const diagrams = new Map();
for (const path of await readdir(docs, { recursive: true })) {
  if (path.startsWith('.') || path.startsWith('public/') || !path.endsWith('.md')) continue;
  const markdown = await readFile(join(docs, path), 'utf8');
  for (const match of markdown.matchAll(/^\x60{3}mermaid[ \t]*\r?\n([\s\S]*?)^\x60{3}[ \t]*$/gm)) {
    const source = match[1].trim();
    const id = createHash('sha256').update(source).digest('hex').slice(0, 16);
    diagrams.set(id, { id, source, path });
  }
}
if (!diagrams.size) throw new Error('No Mermaid sources found.');
const temporary = await mkdtemp(join(tmpdir(), 'pensive-doc-diagrams-'));
const output = join(docs, 'public', 'diagrams');
let app;
try {
  await build({
    stdin: { contents: 'import mermaid from "mermaid"; window.mermaid = mermaid;', resolveDir: root, sourcefile: 'mermaid-renderer.mjs' },
    outfile: join(temporary, 'mermaid.js'), bundle: true, platform: 'browser', format: 'iife', minify: true, logLevel: 'error',
  });
  await writeFile(join(temporary, 'package.json'), JSON.stringify({ name: 'pensive-doc-diagrams', version: '1.0.0', main: 'main.cjs' }));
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
  await mkdir(output, { recursive: true });
  const errors = [];
  for (const theme of ['light', 'dark']) {
    const results = await page.evaluate(async ({ definitions, theme }) => {
      const mermaid = window.mermaid;
      mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', deterministicIds: true,
        deterministicIDSeed: 'pensive-docs', theme: theme === 'dark' ? 'dark' : 'default',
        fontFamily: 'system-ui, sans-serif', flowchart: { htmlLabels: false, useMaxWidth: false },
        sequence: { useMaxWidth: false, wrap: true, actorMargin: 42, messageMargin: 30 },
      });
      const result = [];
      for (const { id, source, path } of definitions) {
        try {
          await mermaid.parse(source);
          const { svg } = await mermaid.render('diagram-' + id, source);
          // Mermaid emits HTML-compatible markup (including <br> in foreignObject).
          // Serialize the SVG as XML so it also works as an external image.
          const parsed = new DOMParser().parseFromString(svg, 'text/html');
          const element = parsed.querySelector('svg');
          if (!element) throw new Error('Mermaid produced no SVG');
          const viewBox = element.getAttribute('viewBox')?.trim().split(/\s+/).map(Number);
          if (viewBox?.length === 4 && viewBox[2] > 0 && viewBox[3] > 0) {
            element.setAttribute('width', String(viewBox[2]));
            element.setAttribute('height', String(viewBox[3]));
            element.style.removeProperty('max-width');
          }
          const xml = new XMLSerializer().serializeToString(element);
          if (new DOMParser().parseFromString(xml, 'image/svg+xml').querySelector('parsererror')) {
            throw new Error('Generated SVG is invalid XML');
          }
          result.push({ id, svg: xml });
        } catch (error) { result.push({ id, error: path + ' (' + id + '): ' + error.message }); }
      }
      return result;
    }, { definitions: [...diagrams.values()], theme });
    for (const item of results) {
      if (item.error) errors.push(item.error);
      else await writeFile(join(output, item.id + '-' + theme + '.svg'), item.svg);
    }
  }
  if (errors.length) throw new Error(errors.join('\n'));
  const expected = new Set([...diagrams.keys()].flatMap(id => [id+'-light.svg', id+'-dark.svg']));
  for (const path of await readdir(output)) if (!expected.has(path) && /^[a-f0-9]{16}-(light|dark)\.svg$/.test(path)) await rm(join(output,path));
  await writeFile(join(docs, '.vitepress', 'diagram-cache.json'), JSON.stringify([...diagrams.keys()]));
  console.log('Validated and rendered ' + diagrams.size + ' diagrams in both themes.');
} finally {
  try { await app?.close(); }
  finally { await rm(temporary, { recursive: true, force: true }); }
}
