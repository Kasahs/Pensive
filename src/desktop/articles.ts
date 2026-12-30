// Fetches articles into the local cache and displays them in an isolated, offline browser.
import { BrowserWindow, session, webContents } from 'electron';
import type { Session, WebContents } from 'electron';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { setTimeout } from 'node:timers/promises';
import { articleArchiveBytes, articleReaderBytes, articleReaderVersion } from '../shared/model.js';
import type { ArticleResource, ArticleSnapshot, DocumentDetail, DocumentRecord } from '../shared/model.js';
import { localJson, localRequest } from '../server/local.js';
import { publicUrl } from '../server/web.js';
import { recordArticle, responseUrl } from './article-capture.js';
import type { ArticleCapture } from './article-capture.js';
import { captureReaderGraphics, loadArticleImages } from './article-media.js';

const offlinePartition = 'reader-articles-offline';
const documentId = /^[a-f0-9-]{36}$/;
interface ArticleReplay { id: string; byUrl: Map<string, ArticleResource> }

async function recordResult<T>(response: IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of response) chunks.push(chunk as Buffer);
  const value = JSON.parse(Buffer.concat(chunks).toString()) as T & { error?: string };
  if ((response.statusCode ?? 500) >= 400) throw new Error(value.error ?? 'Pensive could not save this article.');
  return value;
}

export function createArticleBrowsers(preload: string, socket: () => Promise<string>) {
  const online = session.fromPartition('reader-articles-online', { cache: false });
  const offline = session.fromPartition(offlinePartition);
  const graphicsSession = session.fromPartition('reader-article-graphics', { cache: false });
  const started = new WeakSet<WebContents>();
  const caching = new Map<string, Promise<DocumentRecord>>();
  let replay: (ArticleReplay & { guest: WebContents }) | undefined;
  let graphicsReplay: ArticleReplay | undefined;
  let readerQueue: Promise<unknown> = Promise.resolve();

  for (const browserSession of [online, offline, graphicsSession]) {
    browserSession.setPermissionCheckHandler(() => false);
    browserSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
    browserSession.setDisplayMediaRequestHandler((_request, reply) => reply({}));
    browserSession.on('will-download', event => event.preventDefault());
    browserSession.webRequest.onBeforeRequest({ urls: ['<all_urls>', 'ws://*/*', 'wss://*/*'] }, (details, reply) => {
      const scheme = new URL(details.url).protocol;
      const allowed = ['http:', 'https:', 'data:', 'blob:', 'about:'].includes(scheme);
      reply({ cancel: !allowed && (browserSession !== online || !['ws:', 'wss:'].includes(scheme)) });
    });
  }
  async function archivedResponse(request: Request, record: ArticleReplay | undefined): Promise<Response> {
    const url = responseUrl(request.url);
    const resource = url && record?.byUrl.get(url);
    if (!record || !resource || !['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 404 });
    const headers = new Headers(resource.headers);
    headers.set('Cache-Control', 'no-store');
    if (!resource.digest) return new Response(null, { status: resource.status, headers });
    const range = request.headers.get('range');
    const asset = await localRequest(await socket(), `/v1/documents/${record.id}/assets/${resource.digest}`, request.method,
      undefined, range ? { Range: range } : {}, request.signal);
    if (asset.statusCode !== 200 && asset.statusCode !== 206) { asset.resume(); return new Response(null, { status: 404 }); }
    for (const key of ['content-length', 'content-range', 'accept-ranges']) {
      const value = asset.headers[key];
      if (value !== undefined) headers.set(key, String(value));
    }
    const body = request.method === 'HEAD' ? null : Readable.toWeb(asset) as ReadableStream<Uint8Array>;
    return new Response(body, { status: asset.statusCode, headers });
  }
  for (const [browserSession, loaded] of [[offline, () => replay], [graphicsSession, () => graphicsReplay]] as const) {
    browserSession.enableNetworkEmulation({ offline: true });
    for (const scheme of ['https', 'http']) browserSession.protocol.handle(scheme, request => archivedResponse(request, loaded()));
  }

  function restrictNavigation(guest: WebContents) {
    guest.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    guest.setWindowOpenHandler(() => ({ action: 'deny' }));
    guest.on('will-navigate', event => event.preventDefault());
    guest.on('will-redirect', event => {
      if (!event.isMainFrame) return;
      try { publicUrl(event.url); } catch { event.preventDefault(); }
    });
  }

  function hiddenPage(browserSession: Session, width: number, height: number) {
    const browser = new BrowserWindow({
      show: false, useContentSize: true, width, height, skipTaskbar: true,
      webPreferences: { session: browserSession, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, focusOnNavigation: false },
    });
    restrictNavigation(browser.webContents);
    browser.webContents.setAudioMuted(true);
    return browser;
  }

  function attachTo(owner: WebContents) {
    owner.on('will-attach-webview', (event, preferences, params) => {
      if (params.src !== 'about:blank' || params.partition !== offlinePartition) {
        event.preventDefault();
        return;
      }
      Object.assign(preferences, {
        preload, sandbox: true, contextIsolation: true, webSecurity: true, webviewTag: false, plugins: false,
        nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        allowRunningInsecureContent: false, navigateOnDragDrop: false,
      });
    });
    owner.on('did-attach-webview', (_event, guest) => {
      if (guest.session !== offline) { guest.close(); return; }
      restrictNavigation(guest);
      guest.once('destroyed', () => { if (replay?.guest === guest) replay = undefined; });
    });
  }

  async function start(owner: WebContents, guestId: number, id: string): Promise<void> {
    const guest = Number.isSafeInteger(guestId) ? webContents.fromId(guestId) : undefined;
    if (!guest || guest.session !== offline || guest.hostWebContents !== owner || guest.isDestroyed() || started.has(guest) ||
        typeof id !== 'string' || !documentId.test(id)) throw new Error('The article view is unavailable.');
    started.add(guest);
    const connection = await socket();
    const path = `/v1/documents/${id}`;
    const [snapshot, { document }] = await Promise.all([
      localJson<ArticleSnapshot>(connection, `${path}/snapshot`),
      localJson<DocumentDetail>(connection, path),
    ]);
    // Clear script storage before switching to a different archive at the same site.
    await offline.clearStorageData();
    if (guest.isDestroyed()) throw new Error('The article view has closed.');
    replay = { guest, id, byUrl: new Map(snapshot.resources.map(resource => [resource.url, resource])) };
    const url = new URL(snapshot.url);
    if (document.url) url.hash = new URL(document.url).hash;
    await guest.loadURL(url.href);
  }

  async function fetchPage(id: string, reload: boolean, width: number, height: number): Promise<DocumentRecord> {
    const connection = await socket();
    const path = `/v1/documents/${id}`;
    const { document } = await localJson<DocumentDetail>(connection, path);
    if (document.kind !== 'article' || !document.url) throw new Error('This document is not a web article.');
    if (document.offlineCopy && !reload) return document;
    publicUrl(document.url);
    const browser = hiddenPage(online, width, height);
    const guest = browser.webContents;
    let finalUrl: string | undefined;
    let captured: ArticleCapture;
    try {
      // Load an empty document so Chromium has a renderer for the network recorder.
      await guest.loadURL('about:blank');
      guest.once('did-navigate', (_event, url) => { finalUrl = responseUrl(url); });
      const capture = await recordArticle(guest);
      const readable = new Promise<void>(resolve => guest.once('dom-ready', resolve));
      const loaded = guest.loadURL(document.url);
      const timeout = setTimeout(20_000, undefined, { ref: false }).then(() => { throw new Error('The page took too long to load.'); });
      await Promise.race([readable, loaded, timeout]);
      await Promise.race([loaded, setTimeout(2500, undefined, { ref: false })]);
      if (!finalUrl) throw new Error('The web page is unavailable.');
      await loadArticleImages(guest);
      captured = await capture(finalUrl);
      const title = guest.getTitle().trim().slice(0, 400);
      if (title) captured.snapshot.title = title;
      const rendered: unknown = await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: 'document.documentElement.outerHTML' }]);
      if (typeof rendered === 'string' && Buffer.byteLength(rendered) <= articleReaderBytes) {
        const bytes = Buffer.from(rendered);
        const total = [...captured.bodies.values()].reduce((sum, body) => sum + body.length, 0);
        if (total + bytes.length <= articleArchiveBytes) {
          const digest = createHash('sha256').update(bytes).digest('hex');
          captured.bodies.set(digest, bytes);
          captured.snapshot.renderedDigest = digest;
        }
      }
    } finally { browser.destroy(); }
    return await writeSnapshot(connection, id, captured.snapshot, captured.bodies);
  }

  async function writeSnapshot(connection: string, id: string, snapshot: ArticleSnapshot, bodies: Map<string, Buffer>, expected?: string) {
    const path = `/v1/documents/${id}/snapshot`;
    const assets = [...bodies];
    for (let index = 0; index < assets.length; index += 6) {
      await Promise.all(assets.slice(index, index + 6).map(async ([digest, bytes]) => {
        await recordResult(await localRequest(connection, `${path}/${digest}`, 'PUT', bytes));
      }));
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (expected) headers['If-Match'] = expected;
    return await recordResult<DocumentRecord>(await localRequest(connection, path, 'PUT', Buffer.from(JSON.stringify(snapshot)), headers));
  }

  async function prepareGraphics(id: string, width: number, height: number): Promise<DocumentRecord> {
    const connection = await socket();
    const path = `/v1/documents/${id}`;
    const { document } = await localJson<DocumentDetail>(connection, path);
    if (document.readerCopy && (!document.offlineCopy || document.readerGraphics)) return document;
    const snapshot = await localJson<ArticleSnapshot>(connection, `${path}/snapshot`);
    if (snapshot.reader?.version !== articleReaderVersion) {
      const expected = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
      await graphicsSession.clearStorageData();
      graphicsReplay = { id, byUrl: new Map(snapshot.resources.map(resource => [resource.url, resource])) };
      const browser = hiddenPage(graphicsSession, width, height);
      let prepared: Awaited<ReturnType<typeof captureReaderGraphics>>;
      try {
        const guest = browser.webContents;
        await guest.loadURL('about:blank');
        await guest.loadURL(snapshot.url);
        await loadArticleImages(guest);
        prepared = await captureReaderGraphics(guest);
      } finally {
        browser.destroy();
        graphicsReplay = undefined;
      }
      // Prefer the publisher's captured text when no rendered diagram needed replacement.
      let digest = !prepared.graphics.length ? snapshot.renderedDigest : undefined;
      if (!digest) {
        const html = Buffer.from(prepared.html);
        if (html.length > articleReaderBytes) throw new Error('This article is too large to prepare its graphics.');
        digest = createHash('sha256').update(html).digest('hex');
        prepared.images.set(digest, html);
      }
      const upgraded = { ...snapshot, reader: { version: articleReaderVersion, digest, graphics: prepared.graphics } } satisfies ArticleSnapshot;
      await writeSnapshot(connection, id, upgraded, prepared.images, expected);
    }
    return await localJson<DocumentRecord>(connection, `${path}/reader`, 'POST');
  }

  async function prepare(id: string, width: number, height: number): Promise<DocumentRecord> {
    if (typeof id !== 'string' || !documentId.test(id) || !Number.isFinite(width) || !Number.isFinite(height)) {
      throw new Error('This web article is unavailable.');
    }
    const task = readerQueue.then(() => prepareGraphics(id, Math.max(320, Math.min(2560, Math.floor(width))), Math.max(280, Math.min(1800, Math.floor(height)))));
    readerQueue = task.catch(() => undefined);
    return await task;
  }

  async function cache(id: string, reload: boolean, width: number, height: number): Promise<DocumentRecord> {
    if (typeof id !== 'string' || !documentId.test(id) || typeof reload !== 'boolean' || !Number.isFinite(width) || !Number.isFinite(height)) {
      throw new Error('This web article is unavailable.');
    }
    const existing = caching.get(id);
    if (existing) return await existing;
    const task = fetchPage(id, reload, Math.max(320, Math.min(2560, Math.floor(width))), Math.max(280, Math.min(1800, Math.floor(height))));
    caching.set(id, task);
    try { return await task; }
    finally { caching.delete(id); }
  }

  return { attachTo, start, cache, prepare };
}
