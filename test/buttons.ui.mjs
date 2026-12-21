// Checks rendered Reader button contrast through rest, hover, press, focus, and disabled states.
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright';
import { localJson, profileSocket } from '../dist/node/server/local.js';

test('interactive colors stay readable across Reader surfaces in both themes', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const profile = await mkdtemp(join(tmpdir(), 'reader-controls-'));
  const packaged = process.env.READER_APP;
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = await _electron.launch({
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', profile],
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const library = page.getByRole('region', { name: 'Library', exact: true });
    await library.getByRole('button', { name: /Open sample/ }).waitFor();
    for (const theme of ['light', 'dark']) {
      await changeTheme(page, theme);
      const primary = library.getByRole('button', { name: 'Open file', exact: true });
      await checkButton(page, primary, `${theme} primary file action`);
      await checkButton(page, library.getByRole('button', { name: 'Open link', exact: true }), `${theme} secondary action`);
      await checkButton(page, library.getByRole('button', { name: /Open sample/ }), `${theme} sample card`);

      await page.keyboard.press('Tab');
      await primary.focus();
      const focused = await appearance(primary);
      assert.ok(focused.focusVisible && focused.outlineWidth >= 2, `${theme} primary action has a visible keyboard focus ring`);
      assertReadable(focused, `${theme} primary focus`);

      await library.getByRole('button', { name: 'Open link', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Open article link' });
      const address = dialog.getByLabel('Article URL');
      await address.clear();
      const save = dialog.getByRole('button', { name: 'Open article', exact: true });
      await checkDisabled(page, save, `${theme} disabled article submit`);
      await address.fill('https://example.com/article');
      await checkButton(page, save, `${theme} article submit`);
      await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    }

    await library.getByRole('button', { name: /Open sample/ }).click();
    const paragraph = page.locator('.article-body p').first();
    await paragraph.waitFor();
    assert.equal(await page.getByRole('button', { name: /^(Reader mode|Reload page)$/ }).count(), 0);
    await paragraph.evaluate(node => {
      const range = document.createRange();
      range.setStart(node.firstChild, 0);
      range.setEnd(node.firstChild, 52);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    });
    const toolbar = page.getByRole('toolbar', { name: 'Selected passage' });
    for (const theme of ['light', 'dark']) {
      await changeTheme(page, theme);
      await checkButton(page, toolbar.getByRole('button', { name: 'Note', exact: true }), `${theme} selection action`);
      await checkButton(page, toolbar.getByRole('button', { name: 'New AI chat', exact: true }), `${theme} selection primary`);
    }
    await toolbar.getByRole('button', { name: 'Note', exact: true }).click();
    const note = page.getByRole('textbox', { name: 'Note', exact: true });
    const saveNote = page.getByRole('button', { name: 'Save note', exact: true });
    for (const theme of ['light', 'dark']) {
      await changeTheme(page, theme);
      await checkDisabled(page, saveNote, `${theme} disabled note submit`);
      await note.fill('A note for the control state test.');
      await checkButton(page, saveNote, `${theme} note submit`);
      await note.clear();
    }
    await note.fill('A note for the control state test.');
    await saveNote.click();
    await page.getByRole('button', { name: 'New AI chat', exact: true }).click();
    const query = page.getByRole('textbox', { name: 'Question for the agent' });
    const send = page.getByRole('button', { name: 'Send question', exact: true });
    const web = page.getByRole('button', { name: 'Web', exact: true });
    await web.click();
    for (const theme of ['light', 'dark']) {
      await changeTheme(page, theme);
      await checkButton(page, web, `${theme} selected web toggle`);
      await checkDisabled(page, send, `${theme} disabled send`);
      await query.fill('Check the composer without sending this question.');
      await checkButton(page, send, `${theme} send`);
      await query.clear();
    }
  } finally { await app.close(); }
});

test('a highlight opens only its linked chats and can be attached without sending a turn', async t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const profile = await mkdtemp(join(tmpdir(), 'reader-highlight-chats-'));
  const packaged = process.env.READER_APP;
  t.after(() => rm(profile, { recursive: true, force: true }));
  const app = await _electron.launch({
    executablePath: packaged ? join(packaged, 'Contents', 'MacOS', 'Reader') : electronPath,
    args: [...(packaged ? [] : [root]), '--data-dir', profile],
  });
  try {
    const page = await app.firstWindow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    page.setDefaultTimeout(10000);
    const sample = page.getByRole('button', { name: /Open sample/ });
    await sample.waitFor();
    const socket = profileSocket(await realpath(profile));
    const fixture = fileURLToPath(new URL('./fixtures/agent.mjs', import.meta.url));
    await localJson(socket, '/v1/settings', 'PATCH', { agent: 'codex', theme: 'light', executables: { codex: fixture } });
    await sample.click();

    const paragraphs = page.locator('.article-body p');
    const toolbar = page.getByRole('toolbar', { name: 'Selected passage' });
    const panel = page.getByRole('complementary', { name: 'Highlights and AI chats' });
    const transcript = panel.getByRole('log', { name: 'Conversation' });
    const composer = panel.getByRole('textbox', { name: 'Question for the agent' });
    const heading = panel.locator('.thread-heading strong');
    await paragraphs.first().waitFor();
    const documentId = (await localJson(socket, '/v1/library'))[0].id;
    async function select(index, action) {
      await paragraphs.nth(index).evaluate(node => {
        node.scrollIntoView({ block: 'center' });
        const range = document.createRange();
        range.setStart(node.firstChild, 0);
        range.setEnd(node.firstChild, 35);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(range);
        node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      });
      await toolbar.getByRole('button', { name: action, exact: true }).click();
    }
    async function ask(question) {
      await composer.fill(question);
      await panel.getByRole('button', { name: 'Send question', exact: true }).click();
      const title = `Reading chat: ${question}`;
      await heading.filter({ hasText: title }).waitFor();
      const detail = await localJson(socket, `/v1/documents/${documentId}`);
      return detail.threads.find(thread => thread.title === title).id;
    }

    await select(0, 'New AI chat');
    await transcript.getByLabel('Passage for next question').waitFor();
    assert.match(await transcript.locator('.passage-message blockquote').textContent(), /There is a small pause/);
    const firstThread = await ask('First passage');
    await transcript.getByLabel('Highlighted passage').waitFor();
    assert.equal(await transcript.locator('.passage-message.pending').count(), 0);
    assert.match(await transcript.locator('.chat-message.user').first().textContent(), /There is a small pause/);
    assert.match(await transcript.locator('.chat-message.user').nth(1).textContent(), /First passage/);
    const firstCount = panel.getByRole('button', { name: '1 highlight', exact: true });
    for (const theme of ['light', 'dark']) {
      await changeTheme(page, theme);
      assertReadable(await appearance(firstCount), `${theme} highlight count`);
      await firstCount.click();
      const list = panel.getByRole('region', { name: 'Highlights in this chat' });
      await list.getByRole('button', { name: /There is a small pause/ }).waitFor();
      const surface = await list.evaluate(node => {
        const style = getComputedStyle(node);
        return { shadow: style.boxShadow, blur: style.backdropFilter, overflow: getComputedStyle(node.querySelector('ul')).overflowY };
      });
      assert.notEqual(surface.shadow, 'none');
      assert.match(surface.blur, /blur/);
      assert.equal(surface.overflow, 'auto');
      await page.keyboard.press('Escape');
      await list.waitFor({ state: 'hidden' });
    }
    await composer.fill('Follow-up without a passage');
    await panel.getByRole('button', { name: 'Send question', exact: true }).click();
    await transcript.getByText('Follow-up without a passage', { exact: true }).waitFor();
    assert.equal((await localJson(socket, `/v1/threads/${firstThread}`)).at(-1).context.quote, '');
    assert.equal(await transcript.locator('.passage-message').count(), 1);

    const passage = transcript.getByLabel('Highlighted passage');
    await transcript.locator('.chat-transcript-content').evaluate(node => { node.parentElement.scrollTop = node.parentElement.scrollHeight; });
    const readerOffset = await page.locator('.article-scroll').evaluate(node => node.scrollTop);
    await firstCount.click();
    await panel.getByRole('region', { name: 'Highlights in this chat' }).getByRole('button', { name: /There is a small pause/ }).click();
    await page.waitForFunction(() => {
      const target = document.querySelector('.passage-message');
      const viewport = document.querySelector('.chat-transcript-content')?.parentElement;
      return target && viewport && Math.abs(target.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12) < 3;
    });
    assert.equal(await page.locator('.article-scroll').evaluate(node => node.scrollTop), readerOffset);
    assert.equal(await passage.evaluate(node => getComputedStyle(node).borderLeftWidth), '1px');
    assert.equal(await panel.getByRole('combobox', { name: 'Conversation' }).count(), 0);

    await select(1, 'Add to chat');
    const dialog = page.getByRole('dialog', { name: 'Add to chat' });
    await dialog.getByRole('button', { name: /First passage.*Current chat/ }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.match(await heading.textContent(), /First passage/);
    assert.equal((await localJson(socket, `/v1/threads/${firstThread}`)).length, 2);
    assert.match(await transcript.locator('.passage-message.pending blockquote').textContent(), /A margin gives the pause/);
    await panel.getByRole('button', { name: '2 highlights', exact: true }).click();
    const attached = panel.getByRole('region', { name: 'Highlights in this chat' });
    assert.equal(await attached.getByRole('button').count(), 2);
    await page.keyboard.press('Escape');
    await attached.waitFor({ state: 'hidden' });

    await select(1, 'New AI chat');
    await heading.filter({ hasText: 'New conversation' }).waitFor();
    const secondThread = await ask('Second passage');
    assert.notEqual(secondThread, firstThread);
    await panel.getByRole('button', { name: 'Back to conversations' }).click();
    const conversations = panel.locator('.thread-list');
    assert.equal(await conversations.getByRole('button').count(), 2);
    await conversations.getByRole('button', { name: /Second passage/ }).click();
    await heading.filter({ hasText: 'Second passage' }).waitFor();
    await panel.getByRole('button', { name: /^Highlights/ }).click();
    const first = panel.getByRole('button', { name: /There is a small pause.*1 chat/ });
    await first.click();
    const linked = panel.getByRole('list', { name: 'Chats linked to this highlight' });
    assert.equal(await linked.getByRole('button').count(), 1);
    await linked.getByRole('button', { name: /First passage/ }).click();
    await heading.filter({ hasText: 'First passage' }).waitFor();
    await panel.getByText('First passage', { exact: true }).waitFor();
    assert.equal(await transcript.locator('.passage-message.pending').count(), 0);
    await transcript.locator('.passage-message').filter({ hasText: 'A margin gives the pause' }).waitFor();

    await paragraphs.nth(1).scrollIntoViewIfNeeded();
    const point = await paragraphs.nth(1).evaluate(async node => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const range = document.createRange();
      range.setStart(node.firstChild, 0);
      range.setEnd(node.firstChild, 10);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    });
    await page.mouse.move(point.x, point.y);
    await page.getByRole('tooltip').filter({ hasText: '2 chats' }).waitFor();
  } finally { await app.close(); }
});

async function changeTheme(page, theme) {
  await page.evaluate(value => { document.documentElement.dataset.theme = value; }, theme);
}

async function checkButton(page, button, label) {
  await page.mouse.move(3, 3);
  const rest = await appearance(button);
  assertReadable(rest, `${label} at rest`);
  await button.hover();
  const hover = await appearance(button);
  assert.notEqual(hover.background, rest.background, `${label} has hover feedback (hovered: ${hover.hovered})`);
  assertReadable(hover, `${label} on hover`);
  await page.mouse.down();
  try {
    const pressed = await appearance(button);
    assert.notEqual(pressed.background, hover.background, `${label} has press feedback`);
    assertReadable(pressed, `${label} while pressed`);
  } finally {
    // Release outside the control to cover pointer-down feedback without triggering its action.
    await page.mouse.move(3, 3);
    await page.mouse.up();
  }
}

async function checkDisabled(page, button, label) {
  await page.mouse.move(3, 3);
  assert.equal(await button.isDisabled(), true, label);
  const before = await appearance(button);
  await button.hover();
  const hover = await appearance(button);
  assert.equal(hover.background, before.background, `${label} has no hover fill`);
  assert.equal(hover.cursor, 'default', `${label} has a neutral cursor`);
  assertReadable(hover, label);
}

function assertReadable(appearance, label) {
  assert.ok(appearance.contrast >= 4.5, `${label} contrast ${appearance.contrast.toFixed(2)} (${appearance.foreground} on ${appearance.background})`);
}

function appearance(button) {
  return button.evaluate(async element => {
    // Native pointer events and the next theme paint can arrive on separate frames.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const pixel = canvas.getContext('2d', { willReadFrequently: true });
    const color = css => {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = css;
      pixel.fillRect(0, 0, 1, 1);
      return [...pixel.getImageData(0, 0, 1, 1).data].map(value => value / 255);
    };
    const overlay = (top, bottom) => bottom.map((value, i) => top[i] * top[3] + value * (1 - top[3]));
    const luminance = rgb => rgb.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      .reduce((value, channel, i) => value + channel * [.2126, .7152, .0722][i], 0);
    const ancestors = [];
    for (let item = element; item; item = item.parentElement) ancestors.unshift(item);
    const background = ancestors.reduce((base, item) => overlay(color(getComputedStyle(item).backgroundColor), base), [1, 1, 1]);
    const style = getComputedStyle(element);
    const foreground = overlay(color(style.color), background);
    const [dark, light] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
    return { contrast: (light + .05) / (dark + .05), foreground: style.color, background: style.backgroundColor, cursor: style.cursor, hovered: element.matches(':hover'), outlineWidth: parseFloat(style.outlineWidth), focusVisible: element.matches(':focus-visible') };
  });
}
