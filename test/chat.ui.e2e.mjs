// Follows passages through a pending question, a follow-up and two linked chats.
import assert from 'node:assert/strict';
import { realpath } from 'node:fs/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { localJson, profileSocket } from '../dist/node/server/local.js';
import { desktop } from './support/desktop.mjs';

test('a highlight opens only its linked chats and can be attached without sending a turn', async t => {
  const { page, profile } = await desktop(t);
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
  await composer.fill('Follow-up without a passage');
  await panel.getByRole('button', { name: 'Send question', exact: true }).click();
  await transcript.getByText('Follow-up without a passage', { exact: true }).waitFor();
  assert.equal((await localJson(socket, `/v1/threads/${firstThread}`)).at(-1).context.quote, '');
  assert.equal(await transcript.locator('.passage-message').count(), 1);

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
});
