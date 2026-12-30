// Checks links, fragments and local diagram files in the generated site without external requests.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join, resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const output = fileURLToPath(new URL('../docs/.vitepress/dist/', import.meta.url));
const base = process.env.PENSIVE_DOCS_BASE || '/';
const pages = new Map();
for (const file of await readdir(output, { recursive: true })) {
  if (!file.endsWith('.html')) continue;
  const dom = new JSDOM(await readFile(join(output, file), 'utf8'));
  const doc = dom.window.document;
  pages.set(file, {
    ids: new Set([...doc.querySelectorAll('[id]')].map(node => node.id)),
    links: [...doc.querySelectorAll('a[href], img[src], script[src], link[href]')].map(node => node.getAttribute(node.tagName === 'IMG' || node.tagName === 'SCRIPT' ? 'src' : 'href')),
  });
  dom.window.close();
}
if (!pages.size) throw new Error('No documentation pages found.');
const errors = new Set();
for (const [file, page] of pages) {
  for (const link of page.links) {
    if (!link || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(link)) continue;
    const url = new URL(link, 'https://docs.invalid' + base + file);
    if (!url.pathname.startsWith(base)) { errors.add(file + ': path outside docs base ' + link); continue; }
    let path = decodeURIComponent(url.pathname.slice(base.length));
    if (!path || path.endsWith('/')) path += 'index.html';
    if (!path.includes('.') && pages.has(path + '.html')) path += '.html';
    if (!path.includes('.') && pages.has(path + '/index.html')) path += '/index.html';
    const target = resolve(output, path);
    if (relative(output, target).startsWith('..') || !(await stat(target).catch(() => null))?.isFile()) {
      errors.add(file + ': missing ' + link);
      continue;
    }
    if (url.hash && pages.has(path) && !pages.get(path).ids.has(decodeURIComponent(url.hash.slice(1)))) errors.add(file + ': missing fragment ' + link);
  }
}
if (errors.size) throw new Error([...errors].join('\n'));
console.log('Checked local links, fragments and assets in ' + pages.size + ' static pages.');
