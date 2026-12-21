// Drives the standalone CLI and public HTTP API through storage, pairing, and ACP workflows.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { localJson, localRequest } from '../dist/node/server/local.js';
import { launchReader, restoreReader } from './support/service.mjs';

test('the local library survives source moves and restores from verified bytes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'reader-library-'));
  const service = await launchReader(join(directory, 'profile'));
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const book = join(directory, 'Book.pdf');
  const bytes = Buffer.from('%PDF-1.7\nReader backup content\n');
  await writeFile(book, bytes);
  const post = (path, body) => localJson(service.socket, `/v1${path}`, 'POST', body);
  const document = await post('/documents/file', { path: book });
  const position = `/v1/documents/${document.id}/position`;
  await localJson(service.socket, position, 'PATCH', { page: 5 });
  await localJson(service.socket, position, 'PATCH', { layout: 'spread' });
  await localJson(service.socket, position, 'PATCH', { page: 7 });
  const passage = { quote: 'backup content', before: 'Reader', after: '', location: 'Page 1', anchor: { kind: 'pdf', pages: [{ page: 1, start: 7, end: 21, rectangles: [{ x: .1, y: .2, width: .2, height: .02 }] }] } };
  const highlight = await post(`/documents/${document.id}/highlights`, passage);
  assert.equal((await post(`/documents/${document.id}/highlights`, passage)).id, highlight.id);
  const second = await post(`/documents/${document.id}/highlights`, { ...passage, quote: 'Reader backup content', anchor: { ...passage.anchor, pages: [{ ...passage.anchor.pages[0], start: 0 }] } });
  const thread = await post(`/documents/${document.id}/threads`, { agent: 'codex', highlightId: highlight.id });
  await post(`/threads/${thread.id}/highlights`, { highlightId: second.id });
  await post(`/threads/${thread.id}/highlights`, { highlightId: second.id });
  const note = await post(`/highlights/${highlight.id}/notes`, { body: 'Keep these bytes' });
  await localJson(service.socket, `/v1/notes/${note.id}`, 'PATCH', { body: 'Keep this annotation', revision: 1 });
  await assert.rejects(localJson(service.socket, `/v1/notes/${note.id}`, 'PATCH', { body: 'Stale write', revision: 1 }), /changed in another window/);
  const moved = join(directory, 'Moved.pdf');
  await rename(book, moved);
  const archive = join(directory, 'Bundle.reader-backup');
  await assert.rejects(post('/backup', { destination: archive }), /Relink/);
  await post(`/documents/${document.id}/relink`, { path: moved });
  const settings = await localJson(service.socket, '/v1/settings');
  assert.equal(settings.motion, 'system');
  await localJson(service.socket, '/v1/settings', 'PATCH', { ...settings, theme: 'dark', motion: 'full' });
  await localJson(service.socket, '/v1/settings', 'PATCH', { agent: settings.agent, theme: 'dark', executables: settings.executables });
  await post('/backup', { destination: archive });
  const manifest = JSON.parse(await readFile(join(archive, 'manifest.json'), 'utf8'));
  assert.equal(manifest.files.length, 1);
  const restoredRoot = join(directory, 'restored');
  await rm(moved);
  await restoreReader(archive, restoredRoot);
  const restored = await launchReader(restoredRoot);
  try {
    const item = await localJson(restored.socket, `/v1/documents/${document.id}`);
    assert.equal(item.highlights.find(mark => mark.id === highlight.id).notes[0].body, 'Keep this annotation');
    assert.deepEqual(item.highlights.map(mark => mark.threadCount), [1, 1]);
    assert.deepEqual(new Set(item.threads[0].highlightIds), new Set([highlight.id, second.id]));
    assert.equal(item.document.retained, true);
    assert.deepEqual(item.document.position, { page: 7, layout: 'spread' });
    const restoredSettings = await localJson(restored.socket, '/v1/settings');
    assert.equal(restoredSettings.theme, 'dark');
    assert.equal(restoredSettings.motion, 'full');
    const range = await localRequest(restored.socket, `/v1/documents/${document.id}/file`, 'GET', undefined, { Range: 'bytes=0-7' });
    assert.equal(range.statusCode, 206);
    const chunks = [];
    for await (const chunk of range) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), bytes.subarray(0, 8));
  } finally { await restored.close(); }
});

test('opening a version 2 profile preserves the original highlight and chat link', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-chat-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = await launchReader(root);
  let doc, highlight, thread;
  try {
    doc = await localJson(service.socket, '/v1/documents/sample', 'POST');
    highlight = await localJson(service.socket, `/v1/documents/${doc.id}/highlights`, 'POST', {
      anchor: { kind: 'article', start: 0, end: 18 }, quote: 'There is a small p', before: '', after: '', location: 'Article',
    });
    thread = await localJson(service.socket, `/v1/documents/${doc.id}/threads`, 'POST', { agent: 'codex', highlightId: highlight.id });
  } finally { await service.close(); }
  const oldDatabase = new DatabaseSync(join(root, 'reader.sqlite'));
  try { oldDatabase.exec('DROP TABLE thread_highlights; ALTER TABLE documents DROP COLUMN reader_format; PRAGMA user_version=2;'); }
  finally { oldDatabase.close(); }

  const reopened = await launchReader(root);
  try {
    const detail = await localJson(reopened.socket, `/v1/documents/${doc.id}`);
    assert.equal(detail.highlights[0].threadCount, 1);
    assert.equal(detail.threads[0].id, thread.id);
    assert.deepEqual(detail.threads[0].highlightIds, [highlight.id]);
  } finally { await reopened.close(); }
});

test('an older Reader copy is regenerated from its cached article after a formatting upgrade', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-code-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const initial = await launchReader(root);
  const url = 'https://example.com/code-upgrade';
  const html = Buffer.from('<!doctype html><title>Code example</title><article><p>This is the article introducing the example. Its surrounding text, code and notes must remain available when an older library is opened with an updated Reader format.</p><pre class="language-python">def greet():\n    return \' data-reader-image="0"\'</pre><p>The original explanation follows the example and remains in the saved article.</p></article>');
  const digest = createHash('sha256').update(html).digest('hex');
  const article = await localJson(initial.socket, '/v1/documents/article', 'POST', { url });
  const path = `/v1/documents/${article.id}`;
  const snapshot = { url, resources: [{ url, status: 200, digest, headers: { 'content-type': 'text/html; charset=utf-8' } }] };
  const uploaded = await localRequest(initial.socket, `${path}/snapshot/${digest}`, 'PUT', html);
  for await (const _ of uploaded) {}
  assert.equal(uploaded.statusCode, 200);
  await localJson(initial.socket, `${path}/snapshot`, 'PUT', snapshot);
  const highlight = await localJson(initial.socket, `${path}/highlights`, 'POST', {
    quote: 'def greet()', before: '', after: '', location: 'Code example', anchor: { kind: 'article', start: 0, end: 11 },
  });
  await localJson(initial.socket, `/v1/highlights/${highlight.id}/notes`, 'POST', { body: 'Remember this function' });
  await initial.close();

  const old = Buffer.from('<p>Copy to clipboard</p><pre>def greet():\n    return "hello"</pre>');
  // Seed the old profile on disk; the actual service must upgrade it on the next launch.
  const oldDigest = createHash('sha256').update(old).digest('hex');
  const oldBlob = join(root, 'blobs', oldDigest.slice(0, 2), oldDigest);
  await mkdir(dirname(oldBlob), { recursive: true });
  await writeFile(oldBlob, old);
  const database = new DatabaseSync(join(root, 'reader.sqlite'));
  try {
    database.prepare('UPDATE documents SET digest=?,pinned=1,size=? WHERE id=?').run(oldDigest, old.length, article.id);
    database.exec('ALTER TABLE documents DROP COLUMN reader_format; ALTER TABLE thread_highlights DROP COLUMN added_at; PRAGMA user_version=3;');
  } finally { database.close(); }

  const service = await launchReader(root);
  try {
    const before = await localJson(service.socket, path);
    assert.equal(before.document.readerCopy, false);
    // An existing file consumer also receives the regenerated version, entirely from the saved bytes.
    const response = await localRequest(service.socket, `${path}/file`);
    const chunks = [];
    for await (const part of response) chunks.push(part);
    assert.equal(response.statusCode, 200);
    const repaired = Buffer.concat(chunks).toString();
    assert.match(repaired, /class="hljs language-python"/);
    assert.match(repaired, /data-reader-image="0"/);
    assert.doesNotMatch(repaired, /Copy to clipboard/);
    const after = await localJson(service.socket, path);
    assert.equal(after.document.readerCopy, true);
    assert.deepEqual(after.highlights, before.highlights);
    assert.deepEqual(await localJson(service.socket, `${path}/snapshot`), snapshot);
  } finally { await service.close(); }
});

test('web article entries and their saved resources survive a library backup', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'reader-web-backup-'));
  const service = await launchReader(join(directory, 'profile'));
  t.after(async () => { await service.close(); await rm(directory, { recursive: true, force: true }); });
  const url = 'https://example.com/original';
  const page = await localJson(service.socket, '/v1/documents/article', 'POST', { url });
  const online = await localJson(service.socket, '/v1/documents/article', 'POST', { url: 'https://example.com/online' });
  assert.equal(page.offlineCopy, false);
  assert.equal(page.readerCopy, false);
  const html = Buffer.from('<!doctype html><h1>Original page</h1>');
  const digest = createHash('sha256').update(html).digest('hex');
  const document = `/v1/documents/${page.id}`;
  const uploaded = await localRequest(service.socket, `${document}/snapshot/${digest}`, 'PUT', html);
  uploaded.resume();
  assert.equal(uploaded.statusCode, 200);
  const snapshot = { url, resources: [{ url, status: 200, digest, headers: { 'content-type': 'text/html' } }] };
  const saved = await localJson(service.socket, `${document}/snapshot`, 'PUT', snapshot);
  assert.equal(saved.offlineCopy, true);
  assert.equal(saved.readerCopy, false);

  const destination = join(directory, 'Web.reader-backup');
  await localJson(service.socket, '/v1/backup', 'POST', { destination });
  const restoredRoot = join(directory, 'restored');
  await restoreReader(destination, restoredRoot);
  const restored = await launchReader(restoredRoot);
  try {
    const { document } = await localJson(restored.socket, `/v1/documents/${online.id}`);
    assert.equal(document.available, true);
    assert.equal(document.offlineCopy, false);
    assert.deepEqual(await localJson(restored.socket, `/v1/documents/${page.id}/snapshot`), snapshot);
    const resource = await localRequest(restored.socket, `/v1/documents/${page.id}/assets/${digest}`);
    const chunks = [];
    for await (const chunk of resource) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), html);
  } finally { await restored.close(); }
});

test('headless pairing is single-use and revocation cuts off API access', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-device-'));
  const service = await launchReader(root, { port: 0, origin: 'https://reader-test.example' });
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${service.port}/v1`;
  assert.equal((await fetch(`${url}/library`)).status, 401);
  const { code } = await localJson(service.socket, '/v1/pair', 'POST');
  const options = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, name: 'Test phone' }) };
  const paired = await fetch(`${url}/pair`, options);
  assert.equal(paired.status, 201);
  const device = await paired.json();
  assert.equal((await fetch(`${url}/pair`, options)).status, 401);
  const auth = { headers: { Authorization: `Bearer ${device.token}` } };
  assert.equal((await fetch(`${url}/library`, auth)).status, 200);
  assert.equal((await fetch(`${url}/settings`, auth)).status, 403);
  await localJson(service.socket, `/v1/devices/${device.id}`, 'DELETE');
  assert.equal((await fetch(`${url}/library`, auth)).status, 401);
  await service.close();
  const restarted = await launchReader(root);
  try { assert.equal((await localJson(restarted.socket, '/v1/health')).ready, true); }
  finally { await restarted.close(); }
});

test('ACP streams saved rich output and preserves an interrupted reply', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-turn-'));
  const service = await launchReader(root);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const fixture = fileURLToPath(new URL('./fixtures/agent.mjs', import.meta.url));
  await localJson(service.socket, '/v1/settings', 'PATCH', { agent: 'codex', theme: 'light', executables: { codex: fixture } });
  const doc = await localJson(service.socket, '/v1/documents/sample', 'POST');
  const thread = await localJson(service.socket, `/v1/documents/${doc.id}/threads`, 'POST', { agent: 'codex' });
  const turnPath = `/v1/threads/${thread.id}`;
  const highlight = await localJson(service.socket, `/v1/documents/${doc.id}/highlights`, 'POST', {
    anchor: { kind: 'article', start: 0, end: 16 }, quote: 'There is a small', before: '', after: 'pause', location: 'Article',
  });
  async function waitFor(predicate) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const turns = await localJson(service.socket, turnPath);
      if (predicate(turns.at(-1))) return turns.at(-1);
      await setTimeout(40);
    }
    assert.fail('The turn did not reach its expected state.');
  }
  await assert.rejects(localJson(service.socket, `${turnPath}/turns`, 'POST', { question: 'Explain with a chart', highlightId: highlight.id }), /not attached/);
  await localJson(service.socket, `${turnPath}/highlights`, 'POST', { highlightId: highlight.id });
  await localJson(service.socket, `${turnPath}/turns`, 'POST', { question: 'Explain with a chart', highlightId: highlight.id, nearby: false });
  const finished = await waitFor(turn => turn?.status !== 'streaming');
  assert.equal(finished.status, 'completed', finished.error);
  assert.match(finished.reply, /```jsx/);
  assert.equal(finished.context.quote, 'There is a small');
  assert.equal(finished.context.highlightId, highlight.id);
  assert.equal(finished.context.after, '');
  assert.equal(finished.sources[0].url, 'https://www.rfc-editor.org/rfc/rfc9110.html');
  await localJson(service.socket, `${turnPath}/turns`, 'POST', { question: 'Wait for cancellation', highlightId: null });
  await waitFor(turn => turn?.reply.length > 0 && turn.status === 'streaming');
  await localJson(service.socket, `${turnPath}/stop`, 'POST');
  const stopped = await waitFor(turn => turn?.status !== 'streaming');
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.context.quote, '');
  assert.match(stopped.reply, /A highlight keeps/);
});

test('Grok ACP connects, denies permission requests and resumes a chat without a session mode option', async t => {
  const root = await mkdtemp(join(tmpdir(), 'reader-grok-turn-'));
  let service = await launchReader(root);
  t.after(async () => { await service.close(); await rm(root, { recursive: true, force: true }); });
  const fixture = fileURLToPath(new URL('./fixtures/agent.mjs', import.meta.url));
  await localJson(service.socket, '/v1/settings', 'PATCH', { agent: 'grok', theme: 'light', executables: { grok: fixture } });
  const status = await localJson(service.socket, '/v1/agents/grok/test', 'POST');
  assert.equal(status.connected, true);

  const document = await localJson(service.socket, '/v1/documents/sample', 'POST');
  const thread = await localJson(service.socket, `/v1/documents/${document.id}/threads`, 'POST', { agent: 'grok' });
  const path = `/v1/threads/${thread.id}`;
  async function send(question) {
    await localJson(service.socket, `${path}/turns`, 'POST', { question, highlightId: null });
    for (let attempt = 0; attempt < 100; attempt++) {
      const turn = (await localJson(service.socket, path)).at(-1);
      if (turn.status !== 'streaming') {
        assert.equal(turn.status, 'completed', turn.error);
        assert.equal(turn.model, 'grok-4.7');
        assert.match(turn.reply, /A highlight keeps/);
        return;
      }
      await setTimeout(40);
    }
    assert.fail('The Grok reply did not complete.');
  }
  function sessionId() {
    const database = new DatabaseSync(join(root, 'reader.sqlite'), { readOnly: true });
    try { return database.prepare('SELECT session_id FROM threads WHERE id=?').get(thread.id).session_id; }
    finally { database.close(); }
  }

  await send('Explain this example');
  const savedId = sessionId();
  assert.ok(savedId);
  await service.close();
  service = await launchReader(root);
  await send('Continue the explanation');
  assert.equal(sessionId(), savedId);
});
