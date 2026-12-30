// Validates the Pensive HTTP contract and routes commands, file ranges, and event streams.
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { EventEmitter } from 'node:events';
import { z } from 'zod';
import { articleResourceBytes } from '../shared/model.js';
import type { ThreadEvent } from '../shared/model.js';
import { addArticle, addFile, addHighlight, addNote, addThread, fail, linkHighlight, openSample, prepareReaderCopy, relinkFile, requireDocument, retainFile, savePosition, sourceFile, touch, updateArticleTitle, updateNote } from './library.js';
import { articleDigest, requireWebArticle, saveSnapshot, saveSnapshotAsset, snapshotInput } from './article-snapshot.js';
import { exportLibrary } from './files.js';
import { agentStatus, readingSession, signInCodex, stopAgent } from './agents.js';
import { cancelTurn, startTurn, turnSnapshot } from './chat.js';
import type { Chat } from './chat.js';
import { blobPath, readDetail, readSettings, recentDocuments, saveSettings, threadRow } from './storage.js';
import type { Storage } from './storage.js';
import { issuePairingCode, pairDevice, requireDevice, revokeDevice, verifyOrigin } from './pairing.js';
import type { Pairing } from './pairing.js';

export interface Api { storage: Storage; chat: Chat; pairing: Pairing; streams: Map<string, Set<ServerResponse>> }
const identifier = z.uuid();
const shortText = z.string().trim().min(1).max(20000);
const filePath = z.string().min(1).max(4096).refine(path => path.startsWith('/') && !path.includes('\0'));
const agentId = z.enum(['codex', 'grok']);
const offset = z.number().int().min(0).max(50_000_000);
const page = z.number().int().min(1).max(200000);
const cfi = z.string().max(4096).regex(/^epubcfi\(.+\)$/);
const rect = z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), width: z.number().min(0).max(1), height: z.number().min(0).max(1) });
const passage = z.object({
  quote: z.string().min(1).max(120000), before: z.string().max(1000), after: z.string().max(1000), location: z.string().max(300),
  anchor: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('article'), start: offset, end: offset }),
    z.object({ kind: z.literal('epub'), cfi }),
    z.object({ kind: z.literal('pdf'), pages: z.array(z.object({ page, start: offset, end: offset, rectangles: z.array(rect).max(1500) })).min(1).max(20) }),
  ]),
});

async function readBytes(request: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) fail(413, 'This request is too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks, size);
}

async function input<T>(request: IncomingMessage, schema: z.ZodType<T>, limit = 1_500_000): Promise<T> {
  const bytes = await readBytes(request, limit);
  let parsed: unknown;
  try { parsed = JSON.parse(bytes.toString('utf8') || '{}'); } catch { fail(400, 'This request is not valid JSON.'); }
  const result = schema.safeParse(parsed);
  if (!result.success) fail(400, result.error.issues[0]?.path.length ? `Check the ${result.error.issues[0].path.join(' ')} field.` : 'Check the Pensive request.');
  return result.data;
}

function json(response: ServerResponse, value: unknown, status = 200): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

function localOnly(local: boolean): void {
  if (!local) fail(403, 'Make this change from Pensive on the Mac.');
}

export async function handle(api: Api, request: IncomingMessage, response: ServerResponse, local: boolean): Promise<void> {
  try { await route(api, request, response, local); }
  catch (error) {
    if (response.headersSent) { response.destroy(); return; }
    const message = error instanceof Error ? error.message : 'Pensive could not complete the request.';
    const status = error && typeof error === 'object' && 'status' in error && typeof error.status === 'number' ? error.status : 500;
    if (status >= 500) process.stderr.write(`Pensive API ${request.method ?? ''}: ${message}\n`);
    json(response, { error: status >= 500 && !local ? 'Pensive could not complete the request.' : message }, status);
  }
}

async function route(api: Api, request: IncomingMessage, response: ServerResponse, local: boolean): Promise<void> {
  const { storage, chat, pairing } = api;
  const method = request.method ?? 'GET';
  const url = new URL(request.url ?? '/', 'http://reader.invalid');
  const [version, resource, id, action, key, ...extra] = url.pathname.slice(1).split('/');
  if (version !== 'v1' || extra.length) fail(404, 'Pensive API route not found.');
  if (!local && resource === 'pair' && !id && method === 'POST') {
    verifyOrigin(pairing, request);
    const data = await input(request, z.object({ code: z.string().regex(/^[\w-]{32}$/), name: z.string().trim().min(1).max(80), browser: z.boolean().optional() }));
    if (data.browser && (!pairing.origin || request.headers.origin !== pairing.origin)) fail(403, 'Open Pensive from its paired HTTPS origin.');
    const paired = pairDevice(pairing, data.code, data.name);
    if (data.browser) {
      response.setHeader('Set-Cookie', `__Host-reader=${paired.token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=7776000`);
      json(response, { id: paired.id, expiresAt: paired.expiresAt }, 201);
    } else json(response, paired, 201);
    return;
  }
  const device = local ? undefined : requireDevice(pairing, request);
  if (resource === 'health' && !id && method === 'GET') { json(response, { ready: true, apiVersion: 1, service: 'reader' }); return; }
  if (resource === 'library' && !id && method === 'GET') { json(response, recentDocuments(storage)); return; }
  if (resource === 'documents') {
    if (method === 'POST' && !action) {
      if (id === 'file') {
        localOnly(local);
        const { path } = await input(request, z.object({ path: filePath }));
        json(response, await addFile(storage, path), 201);
        return;
      }
      if (id === 'article') {
        const { url: link } = await input(request, z.object({ url: z.string().trim().min(1).max(4096) }));
        json(response, addArticle(storage, link), 201);
        return;
      }
      if (id === 'sample') { json(response, await openSample(storage), 201); return; }
    }
    if (!identifier.safeParse(id).success) fail(404, 'This document is unavailable.');
    const document = requireDocument(storage, id);
    if (method === 'GET' && !action) { json(response, readDetail(storage, document)); return; }
    if (method === 'POST' && action === 'open' && !key) { json(response, touch(storage, document)); return; }
    if (action === 'reader' && !key) {
      requireWebArticle(document);
      if (method === 'POST') { json(response, await prepareReaderCopy(storage, document)); return; }
    }
    if (action === 'title' && method === 'PATCH' && !key) {
      localOnly(local);
      const { title } = await input(request, z.object({ title: z.string().trim().min(1).max(400) }));
      json(response, updateArticleTitle(storage, document, title)); return;
    }
    if (action === 'snapshot') {
      requireWebArticle(document);
      if (method === 'GET' && !key) {
        if (!document.article_snapshot) fail(404, 'This article has no offline copy yet.');
        json(response, JSON.parse(document.article_snapshot)); return;
      }
      if (method === 'PUT') {
        localOnly(local);
        if (key) { await saveSnapshotAsset(storage, key, await readBytes(request, articleResourceBytes)); json(response, { saved: true }); return; }
        const expected = request.headers['if-match'];
        if (expected !== undefined && (typeof expected !== 'string' || !articleDigest.test(expected))) fail(400, 'Invalid article version.');
        json(response, await saveSnapshot(storage, document, await input(request, snapshotInput, 4 * 1024 * 1024), expected)); return;
      }
    }
    if ((method === 'GET' || method === 'HEAD') && action === 'file' && !key) {
      await sendBytes(request, response, await sourceFile(storage, document), document.mime);
      return;
    }
    if ((method === 'GET' || method === 'HEAD') && action === 'assets' && key && /^[a-f0-9]{64}$/.test(key)) {
      const asset = storage.db.prepare('SELECT mime FROM assets WHERE document_id=? AND digest=?').get(id, key);
      if (!asset) fail(404, 'The attachment is unavailable.');
      await sendBytes(request, response, blobPath(storage.root, key), String(asset.mime));
      return;
    }
    if (method === 'PATCH' && action === 'position' && !key) {
      savePosition(storage, id, await input(request, z.object({
        page: page.optional(), cfi: cfi.optional(), offset: offset.optional(), webOffset: offset.optional(),
        articleMode: z.enum(['web', 'reader', 'online', 'offline']).optional(),
        layout: z.enum(['single', 'spread', 'scroll']).optional(),
      })));
      json(response, { saved: true }); return;
    }
    if (method === 'POST' && action === 'highlights' && !key) {
      const selected = await input(request, passage);
      json(response, { id: addHighlight(storage, id, selected) }, 201); return;
    }
    if (method === 'POST' && action === 'threads' && !key) {
      const data = await input(request, z.object({ agent: agentId, highlightId: identifier.optional() }));
      json(response, addThread(storage, id, data.highlightId, data.agent), 201); return;
    }
    if (method === 'POST' && action === 'relink' && !key) {
      localOnly(local);
      const { path } = await input(request, z.object({ path: filePath }));
      json(response, await relinkFile(storage, id, path)); return;
    }
    if (method === 'POST' && action === 'retain' && !key) { localOnly(local); json(response, await retainFile(storage, id)); return; }
  }
  if (resource === 'highlights' && action === 'notes' && !key && method === 'POST' && identifier.safeParse(id).success) {
    const { body } = await input(request, z.object({ body: shortText }));
    json(response, addNote(storage, id, body), 201); return;
  }
  if (resource === 'notes' && !action && method === 'PATCH' && identifier.safeParse(id).success) {
    const { revision, body } = await input(request, z.object({ revision: z.number().int().positive(), body: shortText }));
    json(response, updateNote(storage, id, revision, body)); return;
  }
  if (resource === 'threads' && identifier.safeParse(id).success && !key) {
    if (!threadRow(storage, id)) fail(404, 'This conversation is unavailable.');
    if (method === 'GET' && !action) { json(response, turnSnapshot(chat, id)); return; }
    if (method === 'GET' && action === 'events') {
      const initial: ThreadEvent = { type: 'snapshot', turns: turnSnapshot(chat, id) };
      subscribe(api, request, response, chat.events, id, device, initial);
      return;
    }
    if (method === 'POST' && action === 'turns') {
      const data = await input(request, z.object({ question: shortText, nearby: z.boolean().default(true), search: z.boolean().default(false), highlightId: identifier.nullable().optional() }));
      json(response, startTurn(chat, id, data.question, data.nearby, data.search, data.highlightId), 202); return;
    }
    if (method === 'POST' && action === 'highlights') {
      const { highlightId } = await input(request, z.object({ highlightId: identifier }));
      linkHighlight(storage, id, highlightId);
      json(response, { linked: true }); return;
    }
    if (method === 'POST' && action === 'stop') { await cancelTurn(chat, id); json(response, { stopped: true }); return; }
  }
  if (resource === 'settings' && !id) {
    localOnly(local);
    if (method === 'GET') { json(response, readSettings(storage)); return; }
    if (method === 'PATCH') {
      const changes = await input(request, z.object({
        agent: agentId, theme: z.enum(['system', 'light', 'dark']), motion: z.enum(['system', 'full', 'reduced']).optional(),
        tint: z.object({ hue: z.number().int().min(0).max(359), strength: z.number().int().min(0).max(100) }).optional(),
        executables: z.object({ codex: filePath.optional(), grok: filePath.optional() }),
      }));
      const before = readSettings(storage);
      const settings = { ...changes, motion: changes.motion ?? before.motion, tint: changes.tint ?? before.tint };
      for (const agent of ['codex', 'grok'] as const) if (before.executables[agent] !== settings.executables[agent]) {
        if ([...chat.active.values()].some(active => active.agentId === agent)) fail(409, 'Stop the active reply before changing its executable.');
        stopAgent(chat.agents, agent);
        chat.agents.needsLogin.delete(agent);
      }
      saveSettings(storage, settings);
      json(response, settings); return;
    }
  }
  if (resource === 'agents' && !id && method === 'GET') {
    json(response, { codex: agentStatus(chat.agents, 'codex'), grok: agentStatus(chat.agents, 'grok') }); return;
  }
  if (resource === 'agents' && (id === 'codex' || id === 'grok') && !key && method === 'POST') {
    localOnly(local);
    try {
      if (action === 'test') await readingSession(chat.agents, id);
      else if (id === 'codex' && action === 'login') await signInCodex(chat.agents);
      else fail(404, 'Agent action not found.');
    } catch (error) { fail(422, error instanceof Error ? error.message : 'The agent did not connect.'); }
    json(response, agentStatus(chat.agents, id)); return;
  }
  if (resource === 'backup' && !id && method === 'POST') {
    localOnly(local);
    const { destination } = await input(request, z.object({ destination: filePath }));
    try { await exportLibrary(storage, destination); }
    catch (error) { fail(409, error instanceof Error ? error.message : 'Pensive could not export the library.'); }
    json(response, { destination }); return;
  }
  if (resource === 'pair' && !id && method === 'POST') { localOnly(local); json(response, issuePairingCode(pairing), 201); return; }
  if (resource === 'devices' && !action) {
    localOnly(local);
    if (method === 'GET' && !id) { json(response, [...pairing.devices.values()].map(({ id, name, expiresAt }) => ({ id, name, expiresAt }))); return; }
    if (method === 'DELETE' && identifier.safeParse(id).success) {
      revokeDevice(pairing, id);
      for (const stream of api.streams.get(id) ?? []) stream.end();
      json(response, { revoked: true }); return;
    }
  }
  fail(404, 'Pensive API route not found.');
}

function subscribe(api: Api, request: IncomingMessage, response: ServerResponse, events: EventEmitter, name: string, device: string | undefined, initial?: ThreadEvent): void {
  response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  response.flushHeaders();
  const publish = (event: unknown) => {
    if (response.writableLength > 1_500_000) { response.destroy(); return; }
    if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`);
  };
  if (initial) publish(initial);
  events.on(name, publish);
  if (device) {
    let streams = api.streams.get(device);
    if (!streams) { streams = new Set(); api.streams.set(device, streams); }
    streams.add(response);
  }
  const heartbeat = setInterval(() => {
    if (device && (api.pairing.devices.get(device)?.expiresAt ?? 0) < Date.now()) response.end();
    else response.write(': reader\n\n');
  }, 15000);
  response.on('close', () => {
    clearInterval(heartbeat);
    events.off(name, publish);
    if (device) {
      const streams = api.streams.get(device);
      streams?.delete(response);
      if (!streams?.size) api.streams.delete(device);
    }
  });
  request.socket.setTimeout(0);
}

async function sendBytes(request: IncomingMessage, response: ServerResponse, path: string, mime: string): Promise<void> {
  const size = (await stat(path).catch(() => fail(404, 'The saved file is unavailable.'))).size;
  const range = request.headers.range;
  let start = 0;
  let end = size - 1;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (match && (match[1] || match[2])) {
      if (match[1]) { start = Number(match[1]); if (match[2]) end = Math.min(end, Number(match[2])); }
      else start = Math.max(0, size - Number(match[2]));
    }
    if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start >= size || start > end) {
      response.writeHead(416, { 'Content-Range': `bytes */${size}` }); response.end(); return;
    }
  }
  response.writeHead(range ? 206 : 200, {
    'Content-Type': mime, 'Content-Length': String(Math.max(0, end - start + 1)), 'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  if (request.method === 'HEAD' || !size) response.end();
  else await pipeline(createReadStream(path, { start, end }), response);
}
