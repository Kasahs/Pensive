// Checks PDF links, EPUB paints in slow motion and saved passages across reflow and reopening.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { desktop } from './support/desktop.mjs';

const indexedProse = 'The garden has a quiet path.';
const indexedParagraph = `<p id="index-prose"><a id="old-index" data-type="indexterm"/>${indexedProse.replace('a quiet', 'a\n    quiet')}</p>`;

async function layout(page, choice) {
  const options = page.getByRole('button', { name: 'Reading options' });
  await options.press('Enter');
  await page.getByRole('button', { name: choice, exact: true }).click();
  await options.press('Enter');
}

test('PDF links, page turns and outline navigation restore the last spread', async t => {
  const { app, page, folder, openFile } = await desktop(t);
  const pdf = join(folder, 'Reading layout.pdf');
  await writeFile(pdf, fixturePdf());
  await app.evaluate(({ ipcMain }) => {
    globalThis.openedDocumentLinks = [];
    ipcMain.removeHandler('reader:external');
    ipcMain.handle('reader:external', (_event, url) => { globalThis.openedDocumentLinks.push(url); });
  });
  const pane = page.getByRole('region', { name: 'Reading pane' });
  const library = page.getByRole('region', { name: 'Library', exact: true });
  const navigator = page.getByRole('navigation', { name: 'Reading position' });
  const position = navigator.getByLabel('Page number');
  const contents = page.getByRole('navigation', { name: 'Document contents' });
  const pageIs = number => page.waitForFunction(expected => document.querySelector('.reader-page-field input')?.value === String(expected), number);
  await openFile(pdf);
  await position.waitFor();
  const firstPdf = pane.getByRole('region', { name: 'PDF page 1', exact: true });
  const webPdf = firstPdf.locator('a[href="https://example.test/pdf-source"]');
  await webPdf.waitFor();
  await webPdf.click();
  const namedPdf = firstPdf.locator('a[href="#"]');
  await namedPdf.click();
  await pageIs(5);
  await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
  await contents.locator('[aria-current="location"]').filter({ hasText: 'Second section' }).waitFor();
  await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
  const rotatedPdf = pane.getByRole('region', { name: 'PDF page 5', exact: true });
  await rotatedPdf.locator('a[href="#"]').nth(1).click();
  await pageIs(1);
  await layout(page, 'Two columns');
  assert.deepEqual(await page.locator('.pdf-spread-current [data-page]').evaluateAll(nodes => nodes.map(node => node.dataset.page)), ['1', '2']);
  await page.keyboard.press('ArrowRight');
  await pageIs(3);
  assert.deepEqual(await page.locator('.pdf-spread-current [data-page]').evaluateAll(nodes => nodes.map(node => node.dataset.page)), ['3', '4']);
  await position.focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await position.inputValue(), '3');
  await pane.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
  await contents.getByRole('button', { name: 'Second section' }).click();
  await pageIs(5);
  assert.equal(await contents.isVisible(), false);
  await pane.getByRole('button', { name: 'Back to library' }).click();
  await library.getByRole('button', { name: /Reading layout/ }).click();
  await pageIs(5);
  assert.equal(await pane.getAttribute('data-layout'), 'spread');
  assert.deepEqual(await app.evaluate(() => globalThis.openedDocumentLinks), ['https://example.test/pdf-source']);
});

test('EPUB contents jumps and chapter turns show only the outgoing and incoming pages', async t => {
  const { app, page, folder, openFile } = await desktop(t);
  const epub = join(folder, 'Garden journal.epub');
  await fixtureEpub(folder, epub);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await openFile(epub);
  await page.locator('.reader-location').filter({ hasText: 'Chapter 1' }).waitFor();
  await page.evaluate(async () => { await document.activeViewTransition?.finished; });

  // The iframe geometry stays correct even when Chromium stretches its snapshot.
  // Sample the compositor's output over prose clear of the contents panel and controls.
  const sheet = page.locator('.epub-sheet');
  const crop = await sheet.evaluate(sheet => {
    const { x, y, width } = sheet.getBoundingClientRect();
    const px = value => Math.round(value * devicePixelRatio);
    return { x: px(x + width / 2), y: px(y + 60), width: px(260), height: px(220) };
  });
  async function checkSwap(navigate, destination) {
    await app.evaluate(({ BrowserWindow }, crop) => new Promise(resolve => {
      const contents = BrowserWindow.getAllWindows()[0].webContents;
      globalThis.pageFrames = new Set();
      contents.beginFrameSubscription(false, image => {
        globalThis.pageFrames.add(image.crop(crop).resize({ width: 64 }).toBitmap().toString('base64'));
        resolve();
      });
      contents.invalidate();
    }), crop);
    await navigate();
    await page.locator('.reader-location').filter({ hasText: destination }).waitFor();
    await page.locator('.epub-sheet').evaluate(async sheet => {
      await sheet.activeViewTransition?.finished;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    });
    const count = await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].webContents.endFrameSubscription();
      return globalThis.pageFrames.size;
    });
    assert.equal(count, 2, `Unexpected intermediate paint going to ${destination}`);
  }

  await page.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
  const contents = page.getByRole('navigation', { name: 'Document contents' });
  await checkSwap(() => contents.getByRole('button', { name: 'Chapter 2', exact: true }).click(), 'Chapter 2');
  const active = sheet.locator('.epub-stage:not([inert]) iframe');
  const buffered = sheet.locator('.epub-stage[inert] iframe');
  await sheet.locator('.epub-stage[inert] iframe[data-spine-index="3"]').waitFor({ state: 'attached' });
  const previous = await sheet.locator('iframe[data-spine-index="1"]').elementHandle();
  const current = await active.elementHandle();
  await checkSwap(() => page.keyboard.press('ArrowLeft'), 'Part I');
  assert.ok(await active.evaluate((frame, old) => frame === old, previous), 'Promote the prepared previous frame');
  assert.ok(await current.evaluate(frame => frame.isConnected && frame.closest('.epub-stage').inert));
  await sheet.locator('iframe[data-spine-index="0"]').waitFor({ state: 'attached' });
  await checkSwap(() => page.keyboard.press('ArrowLeft'), 'Chapter 1');
  await checkSwap(() => page.keyboard.press('ArrowRight'), 'Part I');
  assert.ok(await active.evaluate((frame, old) => frame === old, previous), 'Reversing a turn reuses the same document');

  // A changed viewport must update both idle chapters without publishing their CFIs.
  await layout(page, 'Two columns');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1010, 720));
  await page.waitForFunction(() => {
    const sheet = document.querySelector('.epub-sheet');
    const frames = [...sheet.querySelectorAll('iframe[data-spine-index]')];
    return sheet.clientWidth > 800 && sheet.clientWidth < 1010 && frames.length === 3 &&
      frames.every(frame => {
        const viewport = frame.closest('.epub-container');
        return viewport.clientWidth === sheet.clientWidth && viewport.clientHeight === sheet.clientHeight;
      });
  });
  assert.equal(await buffered.count(), 2);
  assert.equal(await active.getAttribute('data-spine-index'), '1');
  assert.match(await page.locator('.reader-location').textContent(), /^Part I\b/);
  const prepared = await sheet.locator('iframe[data-spine-index="2"]').elementHandle();
  await page.keyboard.press('ArrowRight');
  await page.locator('.reader-location').filter({ hasText: 'Chapter 2 · 1–2' }).waitFor();
  assert.ok(await active.evaluate((frame, old) => frame === old, prepared), 'Promote the resized neighbour');
  await page.getByRole('button', { name: 'Back to library' }).click();
  await page.getByRole('button', { name: /Garden journal/ }).click();
  await page.locator('.reader-location').filter({ hasText: 'Chapter 2 · 1–2' }).waitFor();
  assert.deepEqual(errors, []);
});

test('an unavailable EPUB neighbour leaves the current chapter readable and other destinations usable', async t => {
  const { page, folder, openFile } = await desktop(t);
  const epub = join(folder, 'Incomplete journal.epub');
  await fixtureEpub(folder, epub);
  execFileSync('/usr/bin/zip', ['-q', '-d', epub, 'cpart.xhtml']);
  await openFile(epub);
  const active = page.frameLocator('.epub-stage:not([inert]) iframe');
  await active.getByText('Chapter 1', { exact: true }).waitFor();
  const contents = page.getByRole('navigation', { name: 'Document contents' });
  await page.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
  assert.equal(await page.getByRole('alert').count(), 0);
  await contents.getByRole('button', { name: 'Part I' }).click();
  await page.getByRole('alert').filter({ hasText: 'chapter is unavailable' }).waitFor();
  await active.getByText('Chapter 1', { exact: true }).waitFor();
  await active.getByRole('link', { name: 'Open Chapter 2' }).click();
  await page.locator('.reader-location').filter({ hasText: 'Chapter 2' }).waitFor();
  await active.getByText('Chapter 2', { exact: true }).waitFor();
});

test('an EPUB passage stays reachable after changing columns, pinning the sidebar and reopening', async t => {
  const { page, folder, openFile } = await desktop(t);
  const epub = join(folder, 'Garden journal.epub');
  await fixtureEpub(folder, epub);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const pane = page.getByRole('region', { name: 'Reading pane' });
  const library = page.getByRole('region', { name: 'Library', exact: true });
  await openFile(epub);
  await pane.locator('.epub-sheet[aria-busy="false"] .epub-stage:not([inert]) iframe').first().waitFor();
  await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('Chapter 1'));
  const frame = page.frameLocator('.epub-stage:not([inert]) iframe').first();
  const readNote = frame.getByRole('link', { name: 'Read footnote', exact: true });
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
  await readNote.click();
  await page.waitForFunction(() => document.querySelector('.epub-stage:not([inert]) .epub-container')?.scrollLeft > 1000);
  await frame.getByRole('link', { name: 'Return from footnote', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.epub-stage:not([inert]) .epub-container')?.scrollLeft === 0);
  await frame.getByRole('link', { name: 'Open Chapter 2', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.startsWith('Chapter 2'));

  // Select the actual XHTML, including the empty index anchor and source whitespace.
  const passage = frame.locator('#index-prose');
  await passage.evaluate(node => {
    const text = node.lastChild;
    node.ownerDocument.getSelection().setBaseAndExtent(text, 0, text, text.length);
  });
  await page.getByRole('toolbar', { name: 'Selected passage' }).getByRole('button', { name: 'Highlight', exact: true }).click();
  await pane.locator('.reader-epub-highlight').first().waitFor({ state: 'attached' });

  await layout(page, 'Two columns');
  await page.locator('.reader-location').filter({ hasText: '1–2 /' }).waitFor();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('3–4 /'));
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('5–6 /'));
  const originalSpread = await page.locator('.reader-location').textContent();
  await pane.getByRole('button', { name: 'Show reading companion' }).click();
  const fixed = page.getByRole('button', { name: 'Fixed sidebar' });
  const width = await pane.evaluate(node => node.clientWidth);
  // Observe the real 180 ms crossfade even on software-rendered CI desktops.
  // Slow both animations equally, preserving their overlap and final geometry.
  const slowMotion = await page.addStyleTag({ content: `
    .reading-workspace { --motion-panel: 1500ms; --motion-quick: 900ms; }
  ` });
  for (const pinned of [true, false]) {
    await fixed.click();
    // The live iframe can have correct dimensions even when Chromium scales
    // its snapshot. Check both paints before the panel reaches its endpoint.
    await page.waitForFunction(() => {
      const viewport = document.querySelector('.epub-scroll');
      const sheet = viewport.querySelector('.epub-sheet');
      const book = sheet.querySelector('.epub-stage:not([inert]) .epub-container');
      return viewport.matches(':active-view-transition-type(epub-sidebar)') &&
        document.querySelector('.reading-workspace').getAnimations().length > 0 &&
        book?.clientWidth === sheet.clientWidth && ['old', 'new'].every(part => {
          const paint = getComputedStyle(viewport, `::view-transition-${part}(root)`);
          return paint.objectFit === 'none' && parseFloat(paint.width) === window.innerWidth;
        });
    });
    await page.waitForFunction(({ width, pinned }) => {
      const pane = document.querySelector('.reading-pane');
      const sheet = pane.querySelector('.epub-sheet');
      const currentWidth = pane.clientWidth;
      return (pinned ? currentWidth < width : currentWidth === width) &&
        !pane.parentElement.getAnimations().length && sheet.clientWidth === sheet.querySelector('.epub-stage:not([inert]) .epub-container')?.clientWidth;
    }, { width, pinned });
  }
  await slowMotion.evaluate(style => style.remove());
  assert.equal(await page.locator('.reader-location').textContent(), originalSpread);
  await page.locator('.drawer-frame').getByTitle('Hide reading companion').click();

  await layout(page, 'Free scrolling');
  await page.waitForFunction(() => document.querySelector('.epub-stage:not([inert]) .epub-container')?.scrollHeight > document.querySelector('.epub-stage:not([inert]) .epub-container')?.clientHeight);
  const epubPosition = name => page.locator('.reader-location').filter({ hasText: name }).waitFor();
  const rail = page.getByRole('slider', { name: 'Book position' });
  await rail.waitFor();
  await rail.press('End');
  await epubPosition('Chapter 3');
  await page.waitForFunction(() => Number(document.querySelector('.epub-position-rail')?.value) >= 0.99);
  await pane.getByRole('button', { name: 'Show reading companion' }).press('Enter');
  await page.locator('.annotation-title').filter({ hasText: indexedProse }).click();
  await epubPosition('Chapter 2');
  assert.equal(await page.getByRole('alert').filter({ hasText: 'could not locate this EPUB passage' }).count(), 0);
  await pane.locator('.reader-epub-highlight').first().waitFor({ state: 'attached' });
  await page.waitForFunction(() => {
    const frame = [...document.querySelectorAll('.epub-stage:not([inert]) iframe')].find(node => node.contentDocument?.getElementById('index-prose'));
    const passage = frame?.contentDocument?.getElementById('index-prose');
    const header = document.querySelector('.reading-titlebar').getBoundingClientRect();
    return passage && frame.getBoundingClientRect().top + passage.getBoundingClientRect().top >= header.bottom &&
      frame.getBoundingClientRect().top + passage.getBoundingClientRect().bottom <= window.innerHeight;
  });
  await pane.getByRole('button', { name: 'Back to library' }).press('Enter');
  await library.getByRole('button', { name: /Garden journal/ }).click();
  await pane.locator('.epub-sheet[aria-busy="false"] .epub-stage:not([inert]) iframe').first().waitFor();
  assert.equal(await pane.getAttribute('data-layout'), 'scroll');
  await page.waitForFunction(() => document.querySelector('.reader-location')?.textContent.includes('Chapter 2'));
  await pane.locator('.reader-epub-highlight').first().waitFor({ state: 'attached' });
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
