// Exercises paired preferences and real XHTML, tagged PDF, artwork and scan paints in the built app.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { desktop } from './support/desktop.mjs';

test('paired tints carry through EPUB roles, tagged PDF ink and scan fallbacks', async t => {
  let { page, folder, openFile, restart } = await desktop(t);
  const epub = join(folder, 'Colour notes.epub');
  const pdf = join(folder, 'Weather report.pdf');
  await Promise.all([makeBook(folder, epub), writeFile(pdf, makePDF())]);
  const colour = name => page.evaluate(name => getComputedStyle(document.documentElement).getPropertyValue('--' + name).trim(), name);
  const options = () => page.getByRole('button', { name: 'Reading options' });
  async function toggle(name) {
    await options().press('Enter');
    await page.getByRole('button', { name, exact: true }).click();
    await options().press('Enter');
  }
  const preferences = () => page.getByRole('button', { name: 'Settings', exact: true });
  const settings = () => page.getByRole('dialog', { name: /settings$/i });
  async function preview() {
    const sheets = page.locator('.theme-preview');
    await sheets.first().waitFor();
    return sheets.evaluateAll(views => views.map(el => getComputedStyle(el).backgroundColor));
  }
  await preferences().click();
  const defaults = await preview();
  await settings().getByRole('button', { name: 'Ocean tint' }).click();
  const blue = await preview();
  assert.ok(blue.every((surface, i) => surface !== defaults[i]));
  await settings().getByLabel('Appearance').selectOption('system');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  await page.keyboard.press('Escape');
  await openFile(epub);
  const frame = page.frameLocator('.epub-sheet iframe').first();
  const chapter = frame.locator('body');
  const inspect = () => chapter.evaluate(body => {
    const doc = body.ownerDocument;
    const read = selector => doc.defaultView.getComputedStyle(doc.querySelector(selector));
    const luminance = color => color.match(/\d+/g).slice(0, 3).map(x => Number(x) / 255)
      .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4)
      .reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
    const contrast = (x, y) => (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
    const paper = read('body').backgroundColor;
    const soft = read('pre').backgroundColor;
    const code = ['pre', '.property', '.string', '.number', '.unknown'].map(selector => read(selector).color);
    return { paper, code, ink: read('h1 span').color, prose: read('#line').color, safe: read('.safe').color,
      ratios: [contrast(luminance(read('h1 span').color), luminance(paper)),
        ...code.map(value => contrast(luminance(value), luminance(soft)))] };
  });
  await frame.locator('h1').waitFor();
  const night = await inspect();
  assert.equal(night.paper, blue[1]);
  assert.ok(night.ratios.every(n => n >= 4.5), JSON.stringify(night));
  assert.equal(night.code[4], night.code[0], 'Unknown syntax falls back to plain code');
  assert.equal(night.prose, night.code[0]);
  assert.equal(night.safe, 'rgb(222, 229, 235)');
  const diagram = frame.locator('img');
  await diagram.waitFor();
  await diagram.evaluate(node => node.decode());
  await frame.locator('img[data-pensive-dim]').waitFor();
  const fade = () => diagram.evaluate(node => node.ownerDocument.defaultView.getComputedStyle(node).filter);
  assert.match(await fade(), /brightness/);
  await diagram.click();
  assert.equal(await fade(), 'none');
  await diagram.click();
  assert.match(await fade(), /brightness/);
  const chapterText = await chapter.textContent();
  await page.emulateMedia({ colorScheme: 'light' });
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light');
  const day = await inspect();
  assert.equal(day.paper, blue[0]);
  assert.equal(await fade(), 'none');
  assert.ok(day.ratios.every(n => n >= 4.5), JSON.stringify(day));
  assert.notEqual(day.safe, night.safe);
  await toggle('Original colours');
  assert.equal((await inspect()).code[1], 'rgb(51, 0, 153)');
  await toggle('Original colours');
  assert.equal(await chapter.textContent(), chapterText);
  assert.deepEqual(await inspect(), day);
  await page.getByRole('button', { name: 'Back to library' }).press('Enter');
  await preferences().waitFor();
  ({ page } = await restart());
  await page.emulateMedia({ colorScheme: 'dark' });
  await preferences().click();
  assert.deepEqual(await preview(), blue);
  await settings().getByRole('button', { name: 'Reset colours' }).click();
  assert.deepEqual(await preview(), defaults);
  await settings().getByLabel('Appearance').selectOption('dark');
  await page.keyboard.press('Escape');
  await openFile(pdf);
  await page.locator('.pdf-page[data-page="1"] .textLayer span').first().waitFor({ state: 'attached' });
  const paper = await colour('paper');
  const ink = await colour('ink');
  const pixels = () => page.locator('.pdf-page[data-page="1"] canvas').first().evaluate(node => {
    const ctx = node.getContext('2d');
    const bytes = ctx.getImageData(0, 0, node.width, node.height).data;
    const sample = (x, y) => {
      const offset = 4 * (Math.floor(node.height * y / 300) * node.width + Math.floor(node.width * x / 400));
      return '#' + [...bytes.slice(offset, offset + 3)].map(n => n.toString(16).padStart(2, '0')).join('');
    };
    const heading = new Set();
    for (let y = 33; y < 65; y++) for (let x = 24; x < 238; x++) heading.add(sample(x, y));
    return { paper: sample(2, 2), chart: sample(55, 180), image: sample(235, 180), heading: [...heading] };
  });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('.pdf-page[data-page="1"] canvas');
    return canvas && canvas.getContext('2d').getImageData(1, 1, 1, 1).data[0] > 0;
  });
  const current = await pixels();
  assert.equal(current.paper, paper);
  assert.equal(current.chart, '#ff0000');
  assert.equal(current.image, '#0000ff');
  assert.ok(current.heading.includes(ink), 'A real H1 draws with the heading ink');
  await toggle('Original colours');
  await page.waitForFunction(() => document.querySelector('.pdf-page canvas').getContext('2d').getImageData(1,1,1,1).data[0] === 255);
  assert.ok((await pixels()).heading.includes('#000000'));
  await toggle('Original colours');
  await page.locator('.pdf-page[data-page="2"]').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.pdf-page[data-page="2"] canvas')?.style.filter.includes('brightness'));
  await toggle('Dim bright images');
  await page.waitForFunction(() => document.querySelector('.pdf-page[data-page="2"] canvas')?.style.filter === '');
});

async function makeBook(folder, path) {
  await mkdir(join(folder, 'META-INF'));
  const drawing = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="88"><rect width="240" height="88" fill="white"/><path d="M15 70L90 36L150 54L222 12" fill="none" stroke="black"/></svg>').toString('base64');
  const wrap = body => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Colours</title>
    <style>h1, h1 span, pre, #line {color:black} .safe{color:#dee5eb} .property{color:#330099}.string{color:#cc3300}.number{color:#ff6600}</style></head><body>${body}</body></html>`;
  await Promise.all([
    writeFile(join(folder, 'mimetype'), 'application/epub+zip'),
    writeFile(join(folder, 'META-INF/container.xml'), '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    writeFile(join(folder, 'package.opf'), `<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">colour-sample</dc:identifier><dc:title>Colour notes</dc:title><dc:language>en</dc:language></metadata><manifest><item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="ch" href="book.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="ch"/></spine></package>`),
    writeFile(join(folder, 'nav.xhtml'), wrap('<nav xmlns:epub="http://www.idpf.org/2007/ops" epub:type="toc"><ol><li><a href="book.xhtml">Weather</a></li></ol></nav>')),
    writeFile(join(folder, 'book.xhtml'), wrap(`<h1><span>Station readings</span></h1><p id="line">Garden journal</p><p class="safe">A publisher caption.</p>
      <pre><code>{<span class="property">"place"</span>: <span class="string">"Pine"</span>, <span class="number">17</span>, <span class="unknown" style="color:black">}</span></code></pre>
      <img alt="Observation chart" src="data:image/svg+xml;base64,${drawing}" />`)),
  ]);
  execFileSync('/usr/bin/zip', ['-q', '-0', path, 'mimetype'], { cwd: folder });
  execFileSync('/usr/bin/zip', ['-q', '-r', path, 'META-INF', 'package.opf', 'nav.xhtml', 'book.xhtml'], { cwd: folder });
}

// A tagged heading, prose, a red vector and a blue raster. Page two is an image-only scan.
function makePDF() {
  const page = '1 g 0 0 400 300 re f 0 g /H1 <</MCID 0>> BDC BT /F1 32 Tf 24 240 Td (Station readings) Tj ET EMC\nBT /F1 18 Tf 24 190 Td (A reading every hour in the archive.) Tj ET\n1 0 0 rg 20 100 80 50 re f\nq 80 0 0 50 200 100 cm /Blue Do Q\n';
  const scan = 'q 400 0 0 300 0 0 cm /Scan Do Q\n';
  const stream = data => `<< /Length ${data.length} >>\nstream\n${data}endstream`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /MarkInfo << /Marked true >> /StructTreeRoot 10 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 /MediaBox [0 0 400 300] >>',
    '<< /Type /Page /Parent 2 0 R /StructParents 0 /Resources << /Font << /F1 7 0 R >> /XObject << /Blue 8 0 R >> >> /Contents 4 0 R >>',
    stream(page),
    '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Scan 9 0 R >> >> /Contents 6 0 R >>',
    stream(scan),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 7 >>\nstream\n0000FF>\nendstream',
    '<< /Type /XObject /Subtype /Image /Width 8 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /ASCIIHexDecode /Length 17 >>\nstream\nFFFFFF00FFFFFFFF>\nendstream',
    '<< /Type /StructTreeRoot /K [11 0 R] /ParentTree 12 0 R /ParentTreeNextKey 1 >>',
    '<< /Type /StructElem /S /H1 /P 10 0 R /Pg 3 0 R /K 0 >>',
    '<< /Nums [0 [11 0 R]] >>',
  ];
  let bytes = '%PDF-1.6\n';
  const offsets = objects.map((obj, i) => {
    const offset = bytes.length;
    bytes += (i + 1) + ' 0 obj\n' + obj + '\nendobj\n';
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return bytes + 'xref\n0 13\n0000000000 65535 f \n' + offsets.join('') + 'trailer\n<< /Size 13 /Root 1 0 R >>\nstartxref\n' + bytes.length + '\n%%EOF\n';
}
