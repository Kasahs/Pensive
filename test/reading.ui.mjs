// Exercises document links, dismissible surfaces, page turns, and saved EPUB passages in Electron.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { EpubCFI } from 'epubjs';
import { JSDOM } from 'jsdom';
import { _electron } from 'playwright';

const indexedProse = 'The garden has a quiet path.';
const indexedParagraph = `<p id="index-prose"><a id="old-index" data-type="indexterm"/>${indexedProse}</p>`;

test('document links and dismissal work alongside page turns and saved reading positions', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temporary = await mkdtemp(join(tmpdir(), 'reader-layout-'));
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const pdf = join(temporary, 'Reading layout.pdf');
  const epub = join(temporary, 'Garden journal.epub');
  await Promise.all([writeFile(pdf, fixturePdf()), fixtureEpub(temporary, epub)]);
  const packaged = process.env.READER_APP;
  const app = await _electron.launch({
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', join(temporary, 'profile')],
  });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(7000);
    await app.evaluate(({ ipcMain }) => {
      globalThis.openedDocumentLinks = [];
      ipcMain.removeHandler('reader:external');
      ipcMain.handle('reader:external', (_event, url) => { globalThis.openedDocumentLinks.push(url); });
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => {
      document.addEventListener('animationstart', event => {
        if (event.animationName === 'book-arrive') document.documentElement.dataset.bookEntered = 'true';
        if (event.animationName === 'library-arrive') document.documentElement.dataset.libraryEntered = 'true';
      });
    });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const pane = page.getByRole('region', { name: 'Reading pane' });
    const library = page.getByRole('region', { name: 'Library', exact: true });
    const title = page.locator('.reading-titlebar');
    const navigator = page.getByRole('navigation', { name: 'Reading position' });
    const position = navigator.getByLabel('Page number');
    const contents = page.getByRole('navigation', { name: 'Document contents' });
    const reveal = () => title.hover({ position: { x: 270, y: 22 } });
    const openFile = path => app.evaluate(({ BrowserWindow }, file) => BrowserWindow.getAllWindows()[0].webContents.send('reader:action', 'file', file), path);
    const back = async () => { await pane.getByRole('button', { name: 'Back to library' }).press('Enter'); await library.waitFor(); };
    const layout = async value => {
      const options = pane.getByRole('button', { name: 'Reading options' });
      await options.press('Enter');
      await pane.getByRole('button', { name: value, exact: true }).click();
      await options.press('Enter');
    };
    const pageIs = number => page.waitForFunction(expected => document.querySelector('.reader-page-field input')?.value === String(expected), number);

    await library.getByRole('button', { name: /Open sample/ }).waitFor();
    const openSettings = page.getByRole('button', { name: 'Settings', exact: true });
    const settings = page.getByRole('dialog', { name: 'Reader settings' });
    await openSettings.click();
    await settings.waitFor();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'hidden' });
    await openSettings.click();
    await settings.waitFor();
    await page.mouse.click(24, 180);
    await settings.waitFor({ state: 'hidden' });

    const openLink = library.getByRole('button', { name: 'Open link', exact: true });
    const linkDialog = page.getByRole('dialog', { name: 'Open article link' });
    await openLink.click();
    await linkDialog.waitFor();
    await page.mouse.click(24, 180);
    await linkDialog.waitFor({ state: 'hidden' });
    await openLink.click();
    await linkDialog.getByLabel('Article URL').press('Escape');
    await linkDialog.waitFor({ state: 'hidden' });

    await openFile(pdf);
    await position.waitFor();
    assert.equal(await pane.getByRole('button', { name: /^(Reader mode|Reload page)$/ }).count(), 0);
    await page.waitForFunction(() => document.documentElement.dataset.bookEntered === 'true');
    await page.mouse.move(240, 200);
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.reader-control-start')).opacity === '0');
    await reveal();
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.reader-control-start')).opacity === '1');
    assert.ok(await navigator.evaluate(node => /^rgba\(/.test(getComputedStyle(node).backgroundColor) || getComputedStyle(node).backgroundColor.startsWith('color(')));

    const firstPdf = pane.getByRole('region', { name: 'PDF page 1', exact: true });
    const webPdf = firstPdf.locator('a[href="https://example.test/pdf-source"]');
    await webPdf.waitFor();
    const linkBox = await webPdf.boundingBox();
    const textBox = await firstPdf.getByText('Visit PDF source', { exact: true }).boundingBox();
    assert.ok(textBox.y >= linkBox.y && textBox.y < linkBox.y + linkBox.height, 'The PDF link aligns with its text');
    await webPdf.click();
    const namedPdf = firstPdf.locator('a[href="#"]');
    await namedPdf.click();
    await pageIs(5);
    const rotatedPdf = pane.getByRole('region', { name: 'PDF page 5', exact: true });
    await rotatedPdf.locator('a[href="#"]').nth(1).click();
    await pageIs(1);
    await namedPdf.focus();
    await page.keyboard.press('Enter');
    await pageIs(5);
    await rotatedPdf.locator('a[href="#"]').first().click();
    await pageIs(1);

    await layout('Single column');
    await page.keyboard.press('ArrowRight');
    await pageIs(2);
    await page.keyboard.press('ArrowLeft');
    await pageIs(1);
    await layout('Two columns');
    assert.deepEqual(await page.locator('.pdf-spread-current [data-page]').evaluateAll(nodes => nodes.map(node => node.dataset.page)), ['1', '2']);
    await page.keyboard.press('ArrowRight');
    await pageIs(3);
    assert.deepEqual(await page.locator('.pdf-spread-current [data-page]').evaluateAll(nodes => nodes.map(node => node.dataset.page)), ['3', '4']);
    assert.equal(await page.locator('.pdf-spreads').evaluate(node => node.getAnimations({ subtree: true }).length), 0);
    await position.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await position.inputValue(), '3');
    await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
    await contents.getByRole('button', { name: 'Second section' }).click();
    await pageIs(5);
    assert.equal(await contents.isVisible(), false);
    await back();
    await page.waitForFunction(() => document.documentElement.dataset.libraryEntered === 'true');
    await library.getByRole('button', { name: /Reading layout/ }).click();
    await pageIs(5);
    assert.equal(await pane.getAttribute('data-layout'), 'spread');
    await layout('Free scrolling');
    await page.keyboard.press('ArrowLeft');
    await pageIs(4);
    await page.waitForFunction(() => document.querySelector('.pdf-scroll').scrollTop > 700);

    // Save a highlight with the DOM path the former HTML parser generated.
    const legacy = new JSDOM(`<body><h1>Chapter 2</h1>${indexedParagraph}</body>`);
    const text = legacy.window.document.getElementById('old-index').firstChild;
    const range = legacy.window.document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, indexedProse.length);
    const oldLocator = new EpubCFI(range, '/6/6[c2]');
    const legacyCfi = oldLocator.toString();
    oldLocator.collapse(true);
    const legacyPosition = oldLocator.toString();
    legacy.window.close();
    const epubId = await page.evaluate(async ({ path, cfi, quote }) => {
      const post = async (url, body) => {
        const response = await fetch('/v1' + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        if (!response.ok) throw new Error(await response.text());
        return response.json();
      };
      const { id } = await post('/documents/file', { path });
      await post(`/documents/${id}/highlights`, { anchor: { kind: 'epub', cfi }, quote, before: '', after: '', location: 'Chapter 2' });
      return id;
    }, { path: epub, cfi: legacyCfi, quote: indexedProse });
    await openFile(epub);
    await pane.locator('.epub-sheet[aria-busy="false"] iframe').first().waitFor();
    assert.equal(await pane.getByRole('button', { name: /^(Reader mode|Reload page)$/ }).count(), 0);
    const epubScroll = page.locator('.epub-container');
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('Chapter 1'));
    const frame = page.frameLocator('.epub-sheet iframe').first();
    const readNote = frame.getByRole('link', { name: 'Read footnote', exact: true });
    assert.equal(await readNote.evaluate(node => getComputedStyle(node).textDecorationLine), 'underline');
    const optionsButton = pane.getByRole('button', { name: 'Reading options' });
    const optionsMenu = pane.getByRole('group', { name: 'Reading options' });
    await optionsButton.press('Enter');
    await optionsMenu.waitFor();
    await frame.locator('h1').click();
    await optionsMenu.waitFor({ state: 'hidden' });
    await optionsButton.press('Enter');
    await optionsMenu.waitFor();
    await frame.locator('body').evaluate(body => { body.tabIndex = 0; body.focus(); });
    await page.keyboard.press('Escape');
    await optionsMenu.waitFor({ state: 'hidden' });

    const actionsButton = pane.getByRole('button', { name: 'Document actions' });
    const actionsMenu = pane.getByRole('group', { name: 'Document actions' });
    await actionsButton.press('Enter');
    await actionsMenu.waitFor();
    await frame.locator('h1').click();
    await actionsMenu.waitFor({ state: 'hidden' });
    await actionsButton.press('Enter');
    await page.keyboard.press('Escape');
    await actionsMenu.waitFor({ state: 'hidden' });

    await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
    await contents.waitFor();
    await frame.locator('h1').click();
    await contents.waitFor({ state: 'hidden' });
    await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
    await contents.waitFor();
    await frame.locator('body').evaluate(body => body.focus());
    await page.keyboard.press('Escape');
    await contents.waitFor({ state: 'hidden' });

    const selectSnippet = async () => frame.locator('p').filter({ hasText: 'Observation 1.' }).first().evaluate(node => {
      const range = node.ownerDocument.createRange();
      range.setStart(node.firstChild, 0);
      range.setEnd(node.firstChild, 28);
      const selection = node.ownerDocument.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    });
    const selectionMenu = page.getByRole('toolbar', { name: 'Selected passage' });
    await selectSnippet();
    await selectionMenu.waitFor();
    await page.keyboard.press('Escape');
    await selectionMenu.waitFor({ state: 'hidden' });
    await selectSnippet();
    await selectionMenu.waitFor();
    await frame.locator('h1').click();
    await selectionMenu.waitFor({ state: 'hidden' });

    await frame.getByRole('link', { name: 'EPUB publisher', exact: true }).click();
    await readNote.click();
    await page.waitForFunction(() => document.querySelector('.epub-container')?.scrollLeft > 1000);
    await frame.getByRole('link', { name: 'Return from footnote', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.epub-container')?.scrollLeft === 0);
    await frame.getByRole('link', { name: 'Open Chapter 2', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.startsWith('Chapter 2'));
    await frame.getByRole('link', { name: 'Return to Chapter 1', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.startsWith('Chapter 1'));
    await page.locator('.epub-sheet').evaluate(sheet => {
      window.epubPageSwaps = [];
      const start = sheet.startViewTransition.bind(sheet);
      sheet.startViewTransition = options => {
        const transition = start(options);
        const swap = { types: options.types, animations: [] };
        window.epubPageSwaps.push(swap);
        void transition.ready.then(() => {
          swap.animations = ['group', 'old', 'new'].map(part => getComputedStyle(sheet, '::view-transition-' + part + '(root)').animationName);
        }).catch(() => {});
        return transition;
      };
    });
    await page.frameLocator('.epub-sheet iframe').first().locator('body').evaluate(body => { body.tabIndex = 0; body.focus(); });
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.startsWith('Chapter 1 · 2 /'));
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.startsWith('Chapter 1 · 3 /'));
    assert.deepEqual(await page.evaluate(() => window.epubPageSwaps), [], 'An in-chapter turn displays the next column directly');

    // Reproduce the transition from a short part opener into a long chapter.
    await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
    await contents.getByRole('button', { name: 'Part I', exact: true }).click();
    const epubPosition = name => page.waitForFunction(expected => document.querySelector('.reader-location')?.textContent.startsWith(expected), name);
    await epubPosition('Part I');
    await page.waitForFunction(() => window.epubPageSwaps[0]?.animations.length === 3);
    assert.deepEqual(await page.evaluate(() => window.epubPageSwaps[0]), { types: ['epub-page-swap'], animations: ['none', 'none', 'none'] });
    await page.keyboard.press('ArrowRight');
    await epubPosition('Chapter 2');
    const colors = await page.frameLocator('.epub-sheet iframe').first().locator('body').evaluate(body => {
      const style = element => body.ownerDocument.defaultView.getComputedStyle(element);
      const anchor = body.querySelector('#old-index');
      return { indexText: anchor.textContent, body: style(body).color, prose: style(anchor.parentElement).color, caption: style(body.querySelector('.publisher-caption')).color };
    });
    assert.equal(colors.indexText, '', 'XHTML index anchors do not wrap the following prose');
    assert.equal(colors.prose, colors.body);
    assert.equal(colors.caption, 'rgb(34, 68, 136)', 'Intentional publisher colors remain visible');
    await pane.locator('.reader-epub-highlight').first().waitFor({ state: 'attached' });
    const settled = await epubScroll.evaluate(async stage => {
      const states = new Set();
      const until = performance.now() + 400;
      await new Promise(resolve => {
        function read() {
          const frames = [...stage.querySelectorAll('iframe')];
          states.add(JSON.stringify([frames.map(frame => frame.contentDocument?.querySelector('h1')?.textContent), stage.scrollLeft]));
          if (performance.now() < until) requestAnimationFrame(read);
          else resolve();
        }
        read();
      });
      return [...states].map(state => JSON.parse(state));
    });
    assert.deepEqual(settled, [[['Chapter 2'], 0]], 'The chapter is stable after the turn has landed');
    await page.keyboard.press('ArrowLeft');
    await epubPosition('Part I');
    await page.keyboard.press('ArrowRight');
    await epubPosition('Chapter 2');

    await layout('Two columns');
    assert.equal(await pane.getAttribute('data-layout'), 'spread');
    await page.waitForFunction(() => {
      const frame = [...document.querySelectorAll('.epub-sheet iframe')].find(node => node.contentDocument?.body.textContent.includes('Chapter 2'));
      const columnWidth = frame?.contentDocument.defaultView.getComputedStyle(frame.contentDocument.body).columnWidth;
      return columnWidth?.endsWith('px') && parseInt(columnWidth, 10) < 650;
    });
    await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
    await contents.getByRole('button', { name: 'Chapter 2 subheading' }).click();
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('Chapter 2'));
    await layout('Free scrolling');
    await page.waitForFunction(() => document.querySelector('.epub-container')?.scrollHeight > document.querySelector('.epub-container')?.clientHeight);
    const from = await epubScroll.evaluate(node => node.scrollTop);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction(previous => document.querySelector('.epub-container')?.scrollTop > previous + 50, from);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await back();
    await library.getByRole('button', { name: /Garden journal/ }).click();
    await pane.locator('.epub-sheet[aria-busy="false"] iframe').first().waitFor();
    assert.equal(await pane.getAttribute('data-layout'), 'scroll');
    await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('Chapter 2'));
    assert.equal(await pane.evaluate(node => node.getAnimations({ subtree: true }).length), 0);

    await back();
    const positionVersion = await page.evaluate(async ({ id, cfi }) => {
      const url = `/v1/documents/${id}`;
      const response = await fetch(`${url}/position`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cfi, layout: 'single' }) });
      if (!response.ok) throw new Error(await response.text());
      return (await (await fetch(url)).json()).document.position.cfiVersion;
    }, { id: epubId, cfi: legacyPosition });
    assert.equal(positionVersion, undefined);
    await library.getByRole('button', { name: /Garden journal/ }).click();
    await epubPosition('Chapter 2');
    await page.waitForFunction(async id => (await (await fetch(`/v1/documents/${id}`)).json()).document.position.cfiVersion === 2, epubId);
    assert.deepEqual(await app.evaluate(() => globalThis.openedDocumentLinks), ['https://example.test/pdf-source', 'https://example.test/epub-source']);
    assert.deepEqual(errors, []);
  } finally {
    await app.close();
  }
});

function fixturePdf() {
  const count = 6;
  const pageId = number => 8 + 2 * (number - 1);
  const firstLink = 8 + 2 * count;
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R /Names << /Dests << /Names [(pdf-note) [${pageId(5)} 0 R /Fit]] >> >> >>`,
    `<< /Type /Pages /Count ${count} /Kids [${Array.from({ length: count }, (_, n) => pageId(n + 1) + ' 0 R').join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Outlines /First 5 0 R /Last 6 0 R /Count 3 >>',
    '<< /Title (First section) /Parent 4 0 R /Next 6 0 R /First 7 0 R /Last 7 0 R /Count 1 /Dest [8 0 R /Fit] >>',
    `<< /Title (Second section) /Parent 4 0 R /Prev 5 0 R /Dest [${pageId(5)} 0 R /Fit] >>`,
    `<< /Title (A nested section) /Parent 5 0 R /Dest [${pageId(2)} 0 R /Fit] >>`,
  ];
  for (let page = 1; page <= count; page++) {
    let stream = `BT /F1 22 Tf 60 680 Td (Reading sample page ${page}) Tj ET\n`;
    let annotations = '';
    if (page === 1) {
      stream += 'BT /F1 18 Tf 60 630 Td (Read PDF note) Tj ET\nBT /F1 18 Tf 60 580 Td (Visit PDF source) Tj ET\n';
      annotations = `/Annots [${firstLink} 0 R ${firstLink + 1} 0 R]`;
    } else if (page === 5) {
      stream += 'BT /F1 18 Tf 60 630 Td (Return to first page) Tj ET\nBT /F1 18 Tf 60 580 Td (Back to prior view) Tj ET\n';
      annotations = `/Rotate 90 /Annots [${firstLink + 2} 0 R ${firstLink + 3} 0 R]`;
    }
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 760] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId(page) + 1} 0 R ${annotations} >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
  }
  objects.push(
    '<< /Type /Annot /Subtype /Link /Rect [58 624 230 651] /Border [0 0 0] /Dest (pdf-note) >>',
    '<< /Type /Annot /Subtype /Link /Rect [58 574 230 601] /Border [0 0 0] /A << /S /URI /URI (https://example.test/pdf-source) >> >>',
    `<< /Type /Annot /Subtype /Link /Rect [58 624 250 651] /Border [0 0 0] /Dest [${pageId(1)} 0 R /Fit] >>`,
    '<< /Type /Annot /Subtype /Link /Rect [58 574 250 601] /Border [0 0 0] /A << /S /Named /N /GoBack >> >>',
  );
  let data = '%PDF-1.5\n';
  const offsets = objects.map((object, index) => {
    const offset = data.length;
    data += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, '0') + ' 00000 n \n';
  });
  return data + `xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`;
}

async function fixtureEpub(temporary, path) {
  const source = join(temporary, 'epub-source');
  await mkdir(join(source, 'META-INF'), { recursive: true });
  await mkdir(join(source, 'sections'));
  const chapters = [1, 'part', 2, 3];
  const heading = chapter => chapter === 'part' ? 'Part I' : 'Chapter ' + chapter;
  const filename = chapter => chapter === 2 ? 'sections/c2.html' : `c${chapter}.xhtml`;
  const document = body => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>Garden journal</title><style>a { color: #8e0012; } .publisher-caption { color: #224488; }</style></head><body>${body}</body></html>`;
  await Promise.all([
    writeFile(join(source, 'mimetype'), 'application/epub+zip'),
    writeFile(join(source, 'META-INF', 'container.xml'), '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    writeFile(join(source, 'package.opf'), `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">reader-navigation-fixture</dc:identifier><dc:title>Garden journal</dc:title><dc:language>en</dc:language></metadata><manifest><item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map(n => `<item id="c${n}" href="${filename(n)}" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map(n => `<itemref idref="c${n}"/>`).join('')}</spine></package>`),
    writeFile(join(source, 'nav.xhtml'), document(`<nav epub:type="toc"><ol>${chapters.map(n => `<li><a href="${filename(n)}">${heading(n)}</a>${n === 2 ? '<ol><li><a href="sections/c2.html#subheading">Chapter 2 subheading</a></li></ol>' : ''}</li>`).join('')}</ol></nav>`)),
    ...chapters.map(n => {
      const introduction = n === 1 ? '<p id="chapter-start"><a href="#note%3Atwo" epub:type="noteref">Read footnote</a> <a href="sections/c2.html">Open Chapter 2</a> <a href="https://example.test/epub-source">EPUB publisher</a></p>' :
        n === 2 ? indexedParagraph + '<p class="publisher-caption">An intentionally blue caption.</p><p><a href="../c1.xhtml#chapter-start">Return to Chapter 1</a></p>' : '';
      const footnote = n === 1 ? '<aside epub:type="footnote" id="note:two"><p>A footnote near the end of the chapter.</p><a href="#chapter-start">Return from footnote</a></aside>' : '';
      const body = Array.from({ length: n === 'part' ? 1 : 44 }, (_, i) => `${i === 2 ? '<h2 id="subheading">Notes from the garden</h2>' : ''}<p>Observation ${i + 1}. The plants in the garden grow in different patterns. In late afternoon, shadows travel slowly along the path. The caretaker records the condition of the leaves before returning the tools to the shed.</p>`).join('');
      return writeFile(join(source, filename(n)), document(`<h1>${heading(n)}</h1>${introduction}${body}${footnote}`));
    }),
  ]);
  execFileSync('/usr/bin/zip', ['-q', '-0', path, 'mimetype'], { cwd: source });
  execFileSync('/usr/bin/zip', ['-q', '-r', path, 'META-INF', 'package.opf', 'nav.xhtml', ...chapters.map(filename)], { cwd: source });
}
