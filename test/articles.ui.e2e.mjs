// Exercises automatic article caching, both toolbar controls, and offline reopen after a refresh.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright';

const quote = 'Field notes travel with the original page.';
const codeQuote = 'const snapshot = 42;\nreturn snapshot;';
const snippet = codeQuote + '\nconst longLine = "' + 'x'.repeat(160) + '";';
const generatedCode = '<div class="enlighter-default enlighter-l-cpp"><div class="enlighter-toolbar">Copy to clipboard</div><div class="enlighter-code"><div class="enlighter"><div>const snapshot = 42;</div><div>return snapshot;</div><div>const longLine</div></div><div class="enlighter-raw">' + snippet + '</div></div></div>' +
  '<pre class="EnlighterJSRAW enlighter-origin" data-enlighter-language="cpp" hidden>' + snippet + '</pre>';
const illustrations = '<p>Before the illustrated examples, note the distinction between the visual layout and the article prose.</p>' +
  '<figure><noscript><img src="/custom.svg" alt="Custom lazy diagram"></noscript><img width="96" height="60" alt="Custom lazy diagram" src="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20/%3E" data-src="/custom.svg">' +
  '<figcaption>Custom lazy figure caption</figcaption></figure>' +
  '<figure><picture><source media="(min-width: 500px)" srcset="/responsive.svg"><img src="/fallback.svg" alt="Responsive diagram"></picture><figcaption>Responsive caption</figcaption></figure>' +
  '<figure><figcaption>The CSS diagram</figcaption><div class="disk-diagram" role="img" aria-label="CSS diagram"><div class="disk-cell"></div><div class="disk-cell"></div></div><p>The two cells explain the layout.</p></figure>' +
  '<div class="ad-slot"><p>SPONSORED ADVERTISEMENT</p><img src="/diagram.svg" alt="Ad picture"></div>' +
  '<figure><svg width="120" height="48" aria-label="Vector diagram"><rect width="120" height="48" fill="#0069bd"/></svg><figcaption>Vector caption</figcaption></figure>' +
  '<figure><canvas width="120" height="48" id="chart-canvas" aria-label="Canvas chart"></canvas><figcaption>Canvas caption</figcaption></figure>' +
  '<figure><img alt="Embedded image" src="data:image/svg+xml,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20width=%2260%22%20height=%2230%22%3E%3Crect%20width=%2260%22%20height=%2230%22%20fill=%22green%22/%3E%3C/svg%3E"><figcaption>Embedded caption</figcaption></figure>' +
  '<figure>' + Array.from({ length: 15 }, (_, n) => `<img alt="Illustration ${n + 1}" src="/diagram.svg">`).join('') + '<figcaption>Gallery caption</figcaption></figure>' +
  '<p>After the illustrated examples, the author continues the explanation in prose.</p>' +
  '<aside><figure><img src="/diagram.svg" alt="Unrelated sidebar image"><figcaption>Unrelated sidebar section</figcaption></figure></aside>';
const article = '<!doctype html><meta charset="utf-8"><title>Field notes</title>' +
  '<link rel="stylesheet" href="/site.css"><script defer src="/site.js"></script>' +
  '<main><article><h1>Field notes</h1><p id="quote">' + quote + '</p>' +
  '<p>There is always more on the page than the prose. The author also chose the type, the color of the paper, the visual hierarchy, and the diagrams.</p>' +
  '<h2>At the desk</h2><p>The original design should survive a trip outside an internet connection, and a note belongs to the same passage whichever layout the reader chooses.</p>' +
  '<img alt="A small diagram" src="/diagram.svg"><p id="dynamic"></p>' + illustrations + '<h3>Further notes</h3><p>The source code has three lines.</p>' + generatedCode +
  '<img id="lazy-diagram" loading="lazy" width="53" height="35" style="margin-top: 4500px" alt="A larger diagram" src="/lazy.svg"></article></main>';
const fixture = {
  '/article': ['text/html; charset=utf-8', article],
  '/site.css': ['text/css', '@import "/colors.css"; article { max-width: 58rem; margin: auto; } #quote { font-size: 27px; } .disk-diagram { display: flex; width: 200px; height: 60px; } .disk-cell { flex: 1; background: rgb(220,20,60); }'],
  '/colors.css': ['text/css', 'body { background: rgb(220, 238, 255); }'],
  '/site.js': ['text/javascript', 'document.body.dataset.script = "ran"; fetch("/data.json").then(r => r.json()).then(value => document.querySelector("#dynamic").textContent = value.text); const context = document.querySelector("#chart-canvas").getContext("2d"); context.fillStyle = "#119955"; context.fillRect(0, 0, 120, 48);'],
  '/data.json': ['application/json', '{"text":"Loaded by the original script"}'],
  '/diagram.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="32"><circle cx="16" cy="16" r="12" fill="navy"/></svg>'],
  '/lazy.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="53" height="35"><rect width="53" height="35" fill="navy"/></svg>'],
  '/custom.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="60"><rect width="96" height="60" fill="purple"/></svg>'],
  '/responsive.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="50"><rect width="90" height="50" fill="blue"/></svg>'],
  '/fallback.svg': ['image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="gray"/></svg>'],
};

test('a web article is cached on first open and only Reload fetches a new copy', { timeout: 70_000 }, async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const temporary = await mkdtemp(join(tmpdir(), 'reader-article-'));
  const profile = join(temporary, 'profile');
  const requests = [];
  let version = 1;
  let failReload = false;
  const server = createServer((request, response) => {
    requests.push(request.url);
    if (failReload && request.url === '/article') { response.writeHead(503, { 'Content-Type': 'text/html' }).end('<p>Unavailable</p>'); return; }
    const resource = fixture[request.url];
    if (!resource) { response.writeHead(404).end(); return; }
    let body = resource[1];
    if (version === 2) {
      body = body.replace('At the desk', 'At the revised desk')
        .replace('220, 238, 255', '240, 230, 220')
        .replace('Loaded by the original script', 'Loaded by the revised page');
    }
    response.writeHead(200, { 'Content-Type': resource[0], 'Cache-Control': 'public, max-age=3600, immutable' });
    response.end(body);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    if (!server.listening) return;
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  });
  t.after(() => rm(temporary, { recursive: true, force: true }));
  const packaged = process.env.READER_APP;
  const options = {
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', profile, '--no-proxy-server',
      '--host-resolver-rules=MAP article.reader.test 127.0.0.1:' + server.address().port],
  };
  let app = await _electron.launch(options);
  try {
    let page = await app.firstWindow();
    if (process.platform === 'darwin') await app.evaluate(({ BrowserWindow }) => {
      const browser = BrowserWindow.getAllWindows()[0];
      const setVisibility = browser.setWindowButtonVisibility.bind(browser);
      globalThis.articleWindowButtons = { visible: true, changes: [] };
      browser.setWindowButtonVisibility = visible => {
        globalThis.articleWindowButtons.visible = visible;
        globalThis.articleWindowButtons.changes.push(visible);
        setVisibility(visible);
      };
    });
    const tools = () => page.getByRole('group', { name: 'Reading tools' });
    const reader = () => tools().getByRole('button', { name: 'Reader mode', exact: true });
    const reload = () => tools().getByRole('button', { name: 'Reload page', exact: true });
    const guest = code => app.evaluate(async ({ webContents }, source) => {
      const contents = webContents.getAllWebContents().find(view => view.getType() === 'webview' && view.getURL().includes('/article'));
      return contents && contents.executeJavaScript(source);
    }, code);
    const original = `(() => ({
      background: getComputedStyle(document.body).backgroundColor,
      size: getComputedStyle(document.querySelector('#quote')).fontSize,
      script: document.body.dataset.script,
      dynamic: document.querySelector('#dynamic').textContent,
      image: document.querySelector('img').naturalWidth,
    }))()`;
    const expected = { background: 'rgb(220, 238, 255)', size: '27px', script: 'ran', dynamic: 'Loaded by the original script', image: 48 };
    const revised = { ...expected, background: 'rgb(240, 230, 220)', dynamic: 'Loaded by the revised page' };
    async function waitFor(predicate) {
      for (let count = 0; count < 80; count++) {
        const value = await predicate();
        if (value) return value;
        await setTimeout(100);
      }
      assert.fail('The article did not reach the expected state.');
    }

    async function checkContentsScroll(readScript) {
      await readScript(`(() => {
        const viewport = document.querySelector('.article-scroll') ?? document.scrollingElement;
        const target = viewport === document.scrollingElement ? document : viewport;
        const samples = [viewport.scrollTop];
        window.readerScrollTest = { samples, done: false };
        target.addEventListener('scroll', () => samples.push(viewport.scrollTop), { passive: true });
        target.addEventListener('scrollend', () => { window.readerScrollTest.done = true; }, { once: true });
      })()`);
      await page.getByRole('button', { name: 'Contents', exact: true }).press('Enter');
      await page.getByRole('navigation', { name: 'Document contents' }).getByRole('button', { name: 'Further notes', exact: true }).click();
      const samples = await waitFor(async () => {
        const result = await readScript('window.readerScrollTest');
        return result?.done && result.samples.at(-1) > result.samples[0] && result.samples;
      });
      assert.ok(samples.some(value => value > samples[0] + 1 && value < samples.at(-1) - 1), 'The contents jump scrolls through intermediate positions');
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByLabel('Animations').selectOption('full');
    await page.waitForFunction(() => document.documentElement.dataset.motion === 'full');
    await page.keyboard.press('Escape');

    await page.getByRole('region', { name: 'Library', exact: true }).getByRole('button', { name: 'Open link', exact: true }).click();
    await page.getByLabel('Article URL').fill('http://article.reader.test/article');
    await page.getByRole('button', { name: 'Open article', exact: true }).click();
    await reader().waitFor();
    await reload().waitFor();
    assert.equal(await reader().getAttribute('aria-pressed'), 'false');
    assert.equal(await page.getByRole('button', { name: 'Read offline', exact: true }).count(), 0);
    await page.locator('.article-browser-status').waitFor({ state: 'hidden', timeout: 10000 });
    assert.deepEqual(await waitFor(async () => { const state = await guest(original); return state?.dynamic && state.image && state; }), expected);
    assert.ok(await page.locator('.article-page-slot webview').evaluate(view => view.getBoundingClientRect().top === view.closest('.reading-pane').getBoundingClientRect().top));
    assert.ok(await waitFor(() => guest('document.querySelector("h1").getBoundingClientRect().top >= 54')));
    assert.deepEqual(await guest('[typeof window.desktop, typeof require]'), ['undefined', 'undefined']);
    assert.equal((await page.evaluate(() => fetch('/v1/library').then(r => r.json())))[0].offlineCopy, true);
    assert.ok(requests.includes('/lazy.svg'), 'The first cache included a below-the-fold image');
    assert.ok(requests.includes('/custom.svg'), 'Custom lazy-loader images are cached as well');
    assert.ok(requests.includes('/responsive.svg'));
    assert.equal(requests.filter(path => path === '/article').length, 1);

    // Native input inside the isolated webview uses the same command registry as the reader.
    const guestShortcut = (keyCode, shift = false) => app.evaluate(({ webContents }, input) => {
      const contents = webContents.getAllWebContents().find(view => view.getType() === 'webview');
      contents.focus();
      contents.sendInputEvent({ type: 'keyDown', ...input });
      contents.sendInputEvent({ type: 'keyUp', ...input });
    }, { keyCode, modifiers: [process.platform === 'darwin' ? 'meta' : 'control', ...(shift ? ['shift'] : [])] });
    await guestShortcut('P', true);
    const commandPalette = page.getByRole('dialog', { name: 'Command palette' });
    await commandPalette.waitFor();
    await page.keyboard.press('Escape');
    await commandPalette.waitFor({ state: 'hidden' });
    await guestShortcut('F', true);
    await page.locator('.reading-titlebar').waitFor({ state: 'hidden' });
    await guestShortcut('F', true);
    await page.locator('.reading-titlebar').waitFor();
    await guestShortcut('P');
    const documentSearch = page.getByRole('dialog', { name: 'Search documents' });
    await documentSearch.waitFor();
    await page.keyboard.press('Escape');
    await documentSearch.waitFor({ state: 'hidden' });

    // Web articles have the widest toolbar. Check every top button at the minimum window width.
    const originalSize = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize());
    const originalWidth = await page.evaluate(() => innerWidth);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(780, 650));
    await page.waitForFunction(() => innerWidth <= 800);
    const titlebar = page.locator('.reading-titlebar');
    const drawer = page.locator('.drawer-frame');
    const pin = drawer.getByRole('button', { name: 'Fixed sidebar' });
    const waitForDrawer = open => page.waitForFunction(open => {
      const workspace = document.querySelector('.reading-workspace');
      return workspace.classList.contains('drawer-is-open') === open &&
        [workspace, workspace.querySelector('.reading-titlebar'), workspace.querySelector('.drawer-frame')].every(node => node.getAnimations().length === 0);
    }, open);
    const revealTools = async () => {
      await titlebar.hover({ position: { x: 200, y: 20 } });
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.reader-control-end')).opacity === '1');
    };
    for (const fixed of [false, true]) {
      await revealTools();
      await tools().getByRole('button', { name: 'Show reading companion' }).click();
      await waitForDrawer(true);
      if (fixed) { await pin.click(); await waitForDrawer(true); }
      assert.equal(await pin.getAttribute('aria-pressed'), String(fixed));
      await revealTools();
      const geometry = await page.evaluate(() => {
        const title = document.querySelector('.reader-title').getBoundingClientRect();
        const start = document.querySelector('.reader-control-start').getBoundingClientRect();
        const end = document.querySelector('.reader-control-end').getBoundingClientRect();
        const sidebar = document.querySelector('.drawer-frame').getBoundingClientRect();
        const buttons = [...document.querySelectorAll('.reader-control-group button, .panel-heading-actions button')];
        return {
          clearTitle: title.left >= start.right && title.right <= end.left,
          clearSidebar: end.right < sidebar.left,
          covered: buttons.filter(button => {
            const bounds = button.getBoundingClientRect();
            return document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)?.closest('button') !== button;
          }).map(button => button.title),
        };
      });
      assert.deepEqual(geometry, { clearTitle: true, clearSidebar: true, covered: [] });
      if (process.platform === 'darwin') {
        await waitFor(() => app.evaluate(() => globalThis.articleWindowButtons.visible));
        const from = await app.evaluate(() => globalThis.articleWindowButtons.changes.length);
        for (const button of [reader(), reload(), tools().getByRole('button', { name: 'Reading options', exact: true })]) {
          await button.hover();
          await setTimeout(100);
        }
        assert.deepEqual(await app.evaluate((_electron, from) => globalThis.articleWindowButtons.changes.slice(from), from), [], 'Moving between the portal buttons and reader tools keeps the native traffic lights visible');
      }
      for (const name of ['Reading options', 'Document actions']) {
        await tools().getByRole('button', { name, exact: true }).click();
        const menu = titlebar.getByRole('group', { name, exact: true });
        await menu.waitFor();
        const bounds = await menu.boundingBox();
        const sidebar = await drawer.boundingBox();
        assert.ok(bounds.x + bounds.width < sidebar.x, `${name} stays outside the companion`);
        await page.keyboard.press('Escape');
      }
      await revealTools();
      await tools().getByRole('button', { name: 'Hide reading companion' }).click();
      await waitForDrawer(false);
      if (fixed) {
        await revealTools();
        await tools().getByRole('button', { name: 'Show reading companion' }).click();
        await waitForDrawer(true);
        assert.equal(await pin.getAttribute('aria-pressed'), 'true');
        await pin.click();
        await waitForDrawer(true);
        await revealTools();
        await tools().getByRole('button', { name: 'Hide reading companion' }).click();
        await waitForDrawer(false);
      }
    }
    await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), originalSize);
    await page.waitForFunction(width => innerWidth === width, originalWidth);

    await checkContentsScroll(guest);
    await guest('window.scrollTo({top: 0, behavior: "instant"})');

    const toolbar = page.getByRole('toolbar', { name: 'Selected passage' });
    await app.evaluate(async ({ webContents }) => {
      const contents = webContents.getAllWebContents().find(view => view.getType() === 'webview');
      contents.focus();
      await contents.executeJavaScript(`(() => {
        const selection = getSelection();
        selection.removeAllRanges();
        selection.selectAllChildren(document.querySelector('#quote'));
      })()`);
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' });
    });
    await toolbar.getByRole('button', { name: 'Highlight', exact: true }).click({ timeout: 7000 });
    await waitFor(() => guest('CSS.highlights.get("reader-article")?.size === 1'));
    await app.evaluate(async ({ webContents }) => {
      const contents = webContents.getAllWebContents().find(view => view.getType() === 'webview');
      contents.focus();
      await contents.executeJavaScript(`(() => {
        const displayed = document.querySelector('.enlighter');
        displayed.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(displayed.children[0], 0);
        range.setEnd(displayed.children[1], 1);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
      })()`);
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' });
    });
    await toolbar.getByRole('button', { name: 'Highlight', exact: true }).click({ timeout: 7000 });
    await waitFor(() => guest('CSS.highlights.get("reader-article")?.size === 2'));

    version = 2;
    const requestCount = requests.length;
    await guest('document.querySelector("#lazy-diagram").scrollIntoView()');
    await waitFor(() => guest('document.querySelector("#lazy-diagram").naturalWidth === 53'));
    await guest('fetch("/uncaptured").catch(() => undefined)');
    assert.equal(requests.length, requestCount, 'Viewing the cache makes no network requests');

    await reader().press('Enter');
    await page.locator('.article-sheet .article-body p').first().waitFor({ timeout: 12000 });
    assert.equal(await reader().getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.article-sheet .article-body p').first().textContent(), quote);
    assert.equal(await page.locator('.article-body h2').textContent(), 'At the desk');
    assert.match(await page.locator('.article-body').textContent(), /Loaded by the original script/);
    await checkContentsScroll(script => page.evaluate(script));
    const readerBody = page.locator('.article-body');
    const renderedCode = readerBody.locator('pre > code.language-cpp');
    assert.equal(await renderedCode.count(), 1);
    assert.equal(await renderedCode.textContent(), snippet);
    assert.doesNotMatch(await readerBody.textContent(), /Copy to clipboard/);
    const codeStyles = await renderedCode.evaluate(code => {
      const root = document.documentElement;
      const previous = root.dataset.theme;
      const result = {};
      try {
        for (const theme of ['light', 'dark']) {
          root.dataset.theme = theme;
          const pre = code.parentElement;
          result[theme] = {
            font: getComputedStyle(code).fontFamily,
            whiteSpace: getComputedStyle(pre).whiteSpace,
            horizontalScroll: pre.scrollWidth > pre.clientWidth,
            foreground: getComputedStyle(code).color,
            keyword: getComputedStyle(code.querySelector('.hljs-keyword')).color,
          };
        }
      } finally { if (previous) root.dataset.theme = previous; else delete root.dataset.theme; }
      return result;
    });
    for (const theme of ['light', 'dark']) {
      assert.match(codeStyles[theme].font, /monospace/i);
      assert.equal(codeStyles[theme].whiteSpace, 'pre');
      assert.ok(codeStyles[theme].horizontalScroll, 'Long source lines scroll horizontally');
      assert.notEqual(codeStyles[theme].keyword, codeStyles[theme].foreground, `${theme} syntax colors are visible`);
    }
    assert.notEqual(codeStyles.light.keyword, codeStyles.dark.keyword, 'Code colors follow the selected theme');
    const media = await readerBody.evaluate(root => [...root.querySelectorAll('img,figcaption,p')].map(node => node.tagName === 'IMG' ? node.alt : node.textContent));
    for (const expected of ['Custom lazy diagram', 'Custom lazy figure caption', 'Responsive diagram', 'Responsive caption', 'CSS diagram', 'Vector diagram', 'Canvas chart', 'Embedded image', 'Gallery caption']) {
      assert.ok(media.includes(expected), `Reader mode preserved ${expected}`);
    }
    assert.equal(media.filter(item => item === 'Custom lazy diagram').length, 1, 'The noscript fallback does not duplicate the image');
    assert.equal(await readerBody.locator('img[alt^="Illustration "]').count(), 15, 'An article gallery is not truncated to twelve images');
    assert.ok(media.indexOf('Custom lazy diagram') < media.indexOf('Custom lazy figure caption'));
    assert.ok(media.indexOf('Responsive caption') < media.indexOf('The CSS diagram'));
    assert.ok(media.indexOf('CSS diagram') < media.indexOf('Vector diagram') && media.indexOf('Vector diagram') < media.indexOf('Canvas chart'));
    assert.ok(!media.some(item => /SPONSORED ADVERTISEMENT|Unrelated sidebar|Ad picture/.test(item ?? '')));
    for (const [alt, pixel] of [['CSS diagram', [220, 20, 60]], ['Vector diagram', [0, 105, 189]], ['Canvas chart', [17, 153, 85]]]) {
      const rendered = await readerBody.locator(`img[alt="${alt}"]`).evaluate(async image => {
        image.loading = 'eager';
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 1;
        const context = canvas.getContext('2d');
        context.drawImage(image, Math.floor(image.naturalWidth / 2), Math.floor(image.naturalHeight / 2), 1, 1, 0, 0, 1, 1);
        return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
      });
      assert.ok(rendered.every((channel, index) => Math.abs(channel - pixel[index]) <= 3), `${alt} retained its rendered artwork (${rendered})`);
    }
    await waitFor(() => page.evaluate(() => CSS.highlights.get('reader-saved')?.size === 2));
    assert.ok(await page.evaluate(expected => [...CSS.highlights.get('reader-saved')].some(range => range.toString() === expected), codeQuote),
      'A saved code selection follows the source when generated line wrappers disappear');
    assert.equal(requests.length, requestCount, 'Reader mode uses the saved article and its saved images');
    await reader().press('Enter');
    await page.locator('.article-browser-status').waitFor({ state: 'hidden', timeout: 10000 });
    await page.getByRole('button', { name: 'Back to library', exact: true }).press('Enter');
    await page.getByRole('button', { name: /Field notes/ }).click();
    await page.locator('.article-browser-status').waitFor({ state: 'hidden', timeout: 10000 });
    assert.deepEqual(await waitFor(async () => { const state = await guest(original); return state?.dynamic && state.image && state; }), expected);
    assert.equal(requests.length, requestCount, 'Reopening serves the prior version even when the source is online');

    await reader().press('Enter');
    await page.locator('.article-body h2').waitFor();
    await reload().press('Enter');
    await page.locator('.article-body h2').filter({ hasText: 'At the revised desk' }).waitFor({ timeout: 12000 });
    assert.equal(await reader().getAttribute('aria-pressed'), 'true');
    await waitFor(() => page.evaluate(() => CSS.highlights.get('reader-saved')?.size === 2));
    assert.equal(requests.filter(path => path === '/article').length, 2);
    await reader().press('Enter');
    await page.locator('.article-browser-status').waitFor({ state: 'hidden', timeout: 10000 });
    assert.deepEqual(await waitFor(async () => { const state = await guest(original); return state?.dynamic && state.image && state; }), revised);

    failReload = true;
    await reload().press('Enter');
    await page.getByRole('alert').filter({ hasText: 'Your saved copy is still available' }).waitFor({ timeout: 12000 });
    assert.deepEqual(await guest(original), revised, 'A failed reload preserves the last saved page');

    await app.close();
    await new Promise(resolve => server.close(resolve));
    app = await _electron.launch(options);
    page = await app.firstWindow();
    await page.getByRole('button', { name: /Field notes/ }).click();
    await page.locator('.web-article[data-mode="web"]').waitFor();
    await page.locator('.article-browser-status').waitFor({ state: 'hidden', timeout: 10000 });
    assert.deepEqual(await waitFor(async () => { const state = await guest(original); return state?.dynamic && state.image && state; }), revised);
    assert.equal(await waitFor(() => guest('CSS.highlights.get("reader-article")?.size === 2')), true);
  } finally { await app.close(); }
});
