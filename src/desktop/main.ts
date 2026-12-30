// Owns the macOS window, private service bridge, and isolated web surfaces, and the signed desktop updater.
import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, shell, utilityProcess } from 'electron';
import type { IpcMainInvokeEvent, UtilityProcess } from 'electron';
import { mkdir, readFile, realpath } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { defaultProfile, localRequest, profileSocket } from '../server/local.js';
import { createArticleBrowsers } from './articles.js';
import { createUpdates } from './updates.js';

const appOrigin = 'reader://app';
const widgetOrigin = 'https://reader-widgets.invalid';
const ui = fileURLToPath(new URL('../../ui/', import.meta.url));
const desktop = fileURLToPath(new URL('./', import.meta.url));
const profileIndex = process.argv.indexOf('--data-dir');
const profile = resolve(profileIndex >= 0 && process.argv[profileIndex + 1] ? process.argv[profileIndex + 1] : defaultProfile());
let window: BrowserWindow | undefined;
let service: Promise<string> | undefined;
let child: UtilityProcess | undefined;
let pendingOpen: string | undefined;
let quitting = false;
let articles: ReturnType<typeof createArticleBrowsers>;
const updates = createUpdates(profile, state => {
  if (window && !window.isDestroyed()) window.webContents.send('reader:update-state', state);
});

app.setName('Pensive');
app.setPath('userData', profile);
app.commandLine.appendSwitch('site-per-process');
protocol.registerSchemesAsPrivileged([{ scheme: 'reader', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);

async function ensureService(): Promise<string> {
  await mkdir(profile, { recursive: true, mode: 0o700 });
  const canonical = await realpath(profile);
  const socket = profileSocket(canonical);
  const check = () => localRequest(socket, '/v1/health', 'GET', undefined, {}, AbortSignal.timeout(800)).then(async response => {
    let body = '';
    for await (const chunk of response) body += String(chunk);
    return response.statusCode === 200 && JSON.parse(body).service === 'reader';
  }).catch(() => false);
  if (await check()) return socket;
  return await new Promise<string>((done, reject) => {
    const processChild = utilityProcess.fork(join(desktop, 'service-child.js'), [canonical], { serviceName: 'Pensive Library' });
    child = processChild;
    const timer = setTimeout(() => { processChild.kill(); reject(new Error('The local Pensive service did not start.')); }, 10000);
    processChild.on('message', (message: { ready?: boolean; socket?: string; error?: string }) => {
      clearTimeout(timer);
      if (message.ready && message.socket === socket) done(socket);
      else if (message.error) void check().then(ready => ready ? done(socket) : reject(new Error(message.error)));
    });
    processChild.on('exit', () => {
      clearTimeout(timer);
      if (child === processChild) { child = undefined; service = undefined; }
      void check().then(ready => ready ? done(socket) : reject(new Error('The local Pensive service stopped.')));
    });
  });
}

const readerCsp = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; style-src 'self' 'unsafe-inline' blob:; img-src 'self' blob: data:; media-src 'self' blob:; font-src 'self' blob: data:; frame-src 'self' blob: https://reader-widgets.invalid; object-src 'none'; base-uri 'self'; form-action 'none'";
const widgetCsp = "default-src 'none'; script-src https://reader-widgets.invalid 'unsafe-eval'; style-src https://reader-widgets.invalid 'unsafe-inline'; img-src data: blob:; frame-src 'none'; object-src 'none'; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors reader://app";
const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf' };

async function staticAsset(url: URL, widget: boolean): Promise<Response> {
  const path = url.pathname === '/' ? '/index.html' : url.pathname;
  if (widget && path !== '/widget.html' && !path.startsWith('/assets/')) return new Response(null, { status: 404 });
  const file = resolve(ui, `.${decodeURIComponent(path)}`);
  if (!file.startsWith(`${resolve(ui)}${sep}`)) return new Response(null, { status: 404 });
  try {
    const bytes = await readFile(file);
    return new Response(new Uint8Array(bytes), { headers: {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy': widget ? widgetCsp : readerCsp,
      'X-Content-Type-Options': 'nosniff', 'X-DNS-Prefetch-Control': 'off', 'Referrer-Policy': 'no-referrer',
      ...(widget ? { 'Access-Control-Allow-Origin': '*', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), usb=(), payment=()' } : {}),
    } });
  } catch { return new Response(null, { status: 404 }); }
}

function configureSession() {
  const isolated = session.fromPartition('reader-local');
  isolated.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on('will-download', event => event.preventDefault());
  isolated.webRequest.onBeforeRequest((details, callback) => {
    const url = new URL(details.url);
    const frame = details.frame?.url ?? '';
    if (url.protocol === 'reader:') {
      callback({ cancel: url.hostname !== 'app' || frame.startsWith(widgetOrigin) });
    } else if (url.protocol === 'https:') callback({ cancel: url.origin !== widgetOrigin });
    else callback({ cancel: !['blob:', 'data:', 'about:'].includes(url.protocol) });
  });
  isolated.protocol.handle('https', request => {
    const url = new URL(request.url);
    return url.origin === widgetOrigin && request.method === 'GET' ? staticAsset(url, true) : new Response(null, { status: 403 });
  });
  isolated.protocol.handle('reader', async request => {
    const url = new URL(request.url);
    if (url.hostname !== 'app') return new Response(null, { status: 403 });
    if (!url.pathname.startsWith('/v1/')) return staticAsset(url, false);
    const origin = request.headers.get('origin');
    if ((origin && origin !== appOrigin) || request.headers.get('sec-fetch-site') === 'cross-site') return new Response(null, { status: 403 });
    try {
      const socket = await (service ??= ensureService());
      const data = request.body ? Buffer.from(await request.arrayBuffer()) : undefined;
      const headers: Record<string, string> = {};
      for (const name of ['content-type', 'range', 'accept']) {
        const value = request.headers.get(name);
        if (value) headers[name] = value;
      }
      const result = await localRequest(socket, url.pathname + url.search, request.method, data, headers, request.signal);
      const resultHeaders = new Headers();
      for (const [name, value] of Object.entries(result.headers)) if (typeof value === 'string' && !['transfer-encoding', 'connection', 'keep-alive'].includes(name)) resultHeaders.set(name, value);
      return new Response(request.method === 'HEAD' ? null : Readable.toWeb(result) as ReadableStream<Uint8Array>, { status: result.statusCode ?? 500, headers: resultHeaders });
    } catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : 'The local Pensive service is unavailable.' }, { status: 503 });
    }
  });
  return isolated;
}

function trustedWindow(event: IpcMainInvokeEvent): BrowserWindow {
  if (!window || event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || !event.senderFrame.url.startsWith(`${appOrigin}/`)) throw new Error('This Pensive action requires the desktop window.');
  return window;
}

function registerActions(): void {
  ipcMain.handle('reader:update-state', event => { trustedWindow(event); return updates.state(); });
  ipcMain.handle('reader:update-check', event => { trustedWindow(event); void updates.check(); });
  ipcMain.handle('reader:update-install', event => { trustedWindow(event); return updates.install(); });
  ipcMain.handle('reader:update-quit', event => { trustedWindow(event); if (updates.state().required) app.quit(); });
  ipcMain.handle('reader:choose-file', async event => {
    const pick = await dialog.showOpenDialog(trustedWindow(event), { properties: ['openFile'], filters: [{ name: 'Books and documents', extensions: ['pdf', 'epub'] }] });
    return pick.canceled ? null : pick.filePaths[0];
  });
  ipcMain.handle('reader:choose-executable', async event => {
    const pick = await dialog.showOpenDialog(trustedWindow(event), { title: 'Choose agent executable', properties: ['openFile', 'showHiddenFiles'] });
    return pick.canceled ? null : pick.filePaths[0];
  });
  ipcMain.handle('reader:choose-backup', async event => {
    const day = new Date().toISOString().slice(0, 10);
    const pick = await dialog.showSaveDialog(trustedWindow(event), { title: 'Export Pensive library', defaultPath: `Pensive ${day}.reader-backup` });
    return pick.canceled ? null : pick.filePath;
  });
  ipcMain.handle('reader:external', async (event, value: string) => {
    trustedWindow(event);
    const link = new URL(value);
    if ((link.protocol === 'https:' || link.protocol === 'http:') && !link.username && !link.password) await shell.openExternal(link.href);
  });
  ipcMain.handle('reader:widget-isolated', (event, token: string) => {
    const root = trustedWindow(event).webContents.mainFrame;
    if (!/^[a-f0-9-]{36}$/.test(token)) return false;
    return root.frames.some(frame => frame.url === `${widgetOrigin}/widget.html#${token}` && frame.processId !== root.processId);
  });
  ipcMain.handle('reader:window-buttons', (event, visible: boolean) => {
    const browser = trustedWindow(event);
    if (process.platform === 'darwin' && typeof visible === 'boolean') browser.setWindowButtonVisibility(visible);
  });
  ipcMain.handle('reader:article-start', (event, guestId: number, id: string) => articles.start(trustedWindow(event).webContents, guestId, id));
  ipcMain.handle('reader:article-cache', (event, id: string, reload: boolean, width: number, height: number) => {
    trustedWindow(event);
    return articles.cache(id, reload, width, height);
  });
  ipcMain.handle('reader:article-prepare', (event, id: string, width: number, height: number) => {
    trustedWindow(event);
    return articles.prepare(id, width, height);
  });
}

function createWindow() {
  const browser = new BrowserWindow({
    width: 1380, height: 900, minWidth: 780, minHeight: 550, show: false,
    title: 'Pensive', titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 17 },
    backgroundColor: '#f5f2eb',
    webPreferences: { session: session.fromPartition('reader-local'), contextIsolation: true, nodeIntegration: false, sandbox: true, webviewTag: true, preload: join(desktop, 'preload.cjs') },
  });
  window = browser;
  if (process.platform === 'darwin') {
    const restoreButtons = () => { if (!browser.isDestroyed()) browser.setWindowButtonVisibility(true); };
    browser.webContents.on('did-navigate', restoreButtons);
    browser.webContents.on('render-process-gone', restoreButtons);
  }
  articles.attachTo(browser.webContents);
  browser.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  browser.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  browser.webContents.on('will-navigate', event => event.preventDefault());
  browser.webContents.on('will-frame-navigate', event => {
    if (event.isMainFrame || !/^(https:\/\/reader-widgets\.invalid\/widget\.html(?:#|$)|blob:reader:\/\/app\/|about:)/.test(event.url)) event.preventDefault();
  });
  browser.once('ready-to-show', () => browser.show());
  browser.on('closed', () => { if (window === browser) window = undefined; });
  void browser.loadURL(`${appOrigin}/index.html`).then(() => {
    if (pendingOpen) { browser.webContents.send('reader:action', 'file', pendingOpen); pendingOpen = undefined; }
  });
}

app.on('open-file', (event, path) => {
  event.preventDefault();
  if (window && !window.webContents.isLoading()) window.webContents.send('reader:action', 'file', path);
  else pendingOpen = path;
});

void app.whenReady().then(() => {
  configureSession();
  articles = createArticleBrowsers(join(desktop, 'article-preload.cjs'), () => service ??= ensureService());
  registerActions();
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { label: 'File', submenu: [
      { label: 'Open File…', accelerator: 'CommandOrControl+O', click: () => window?.webContents.send('reader:action', 'open') },
      { label: 'Open Link…', accelerator: 'CommandOrControl+Shift+O', click: () => window?.webContents.send('reader:action', 'link') },
      { type: 'separator' }, { role: 'close' },
    ] },
    { role: 'editMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' },
  ]));
  createWindow();
  setTimeout(() => { void updates.initialize(); }, 1500).unref();
  app.on('activate', () => { if (!window) createWindow(); });
});

app.on('before-quit', event => {
  updates.stop();
  if (!child || quitting) return;
  event.preventDefault();
  quitting = true;
  child.postMessage('stop');
  child.once('exit', () => app.quit());
  const timer = setTimeout(() => { child?.kill(); app.quit(); }, 2500);
  timer.unref();
});
