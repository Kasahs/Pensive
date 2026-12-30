// Captures the original responses Chromium used, including styles, scripts, fonts, and data.
import { createHash } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import type { WebContents } from 'electron';
import { articleArchiveBytes, articleResourceBytes, articleResourceCount } from '../shared/model.js';
import type { ArticleResource, ArticleSnapshot } from '../shared/model.js';

const redirects = new Set([301, 302, 303, 307, 308]);
const replayHeaders = new Set([
  'content-type', 'content-security-policy', 'cross-origin-resource-policy',
  'cross-origin-embedder-policy', 'cross-origin-opener-policy', 'x-content-type-options',
  'access-control-allow-origin', 'access-control-allow-credentials', 'access-control-expose-headers',
  'referrer-policy', 'timing-allow-origin', 'x-frame-options',
]);

export function responseUrl(raw: string): string | undefined {
  const url = URL.parse(raw);
  if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) return;
  url.hash = '';
  if (url.href.length <= 4096) return url.href;
}

interface ResponseInfo { url: string; status: number; mimeType: string; headers: Record<string, unknown> }
interface CapturedResponse extends ArticleResource { body?: Buffer }

export interface ArticleCapture { snapshot: ArticleSnapshot; bodies: Map<string, Buffer> }

export async function recordArticle(guest: WebContents) {
  const debuggerSession = guest.debugger;
  const requests = new Map<string, CapturedResponse | undefined>();
  const responses = new Map<string, CapturedResponse>();
  const pending = new Set<Promise<void>>();
  let size = 0;

  function keep(response: CapturedResponse) {
    const previous = responses.get(response.url);
    const change = (response.body?.length ?? 0) - (previous?.body?.length ?? 0);
    if (size + change > articleArchiveBytes || (!previous && responses.size >= articleResourceCount)) return;
    responses.set(response.url, response);
    size += change;
  }

  debuggerSession.attach('1.3');
  debuggerSession.on('message', (_event, name, params) => {
    const id = String(params.requestId);
    if (name === 'Network.requestWillBeSent') {
      const redirected = params.redirectResponse as ResponseInfo | undefined;
      const from = redirected && responseUrl(redirected.url);
      const to = responseUrl(params.request.url);
      if (requests.has(id) && redirected && from && to && redirects.has(redirected.status)) {
        keep({ url: from, status: redirected.status, headers: { location: to } });
      }
      if (params.request.method === 'GET' && to && requests.size < articleResourceCount) requests.set(id, undefined);
      else requests.delete(id);
    } else if (name === 'Network.responseReceived' && requests.has(id)) {
      const response = params.response as ResponseInfo;
      const url = responseUrl(response.url);
      if (!url || ![200, 204].includes(response.status)) { requests.delete(id); return; }
      const headers: Record<string, string> = {};
      for (const [name, value] of Object.entries(response.headers)) {
        const key = name.toLowerCase();
        if (typeof value === 'string' && replayHeaders.has(key) && value.length <= 16_384) headers[key] = value.replace(/[\r\n]+/g, ', ');
      }
      if (!headers['content-type']) headers['content-type'] = response.mimeType || 'application/octet-stream';
      requests.set(id, { url, headers, status: response.status });
    } else if (name === 'Network.loadingFinished') {
      const response = requests.get(id);
      requests.delete(id);
      if (!response) return;
      if (response.status === 204) { keep(response); return; }
      if (params.encodedDataLength > articleResourceBytes) return;
      const read = debuggerSession.sendCommand('Network.getResponseBody', { requestId: id }).then(({ body, base64Encoded }) => {
        const bytes = Buffer.from(body, base64Encoded ? 'base64' : 'utf8');
        if (bytes.length > articleResourceBytes) return;
        if (!base64Encoded) {
          // CDP returns decoded text as Unicode. Match the replay header to its stored bytes.
          response.headers['content-type'] = response.headers['content-type'].replace(/;\s*charset=[^;]+/i, '') + '; charset=utf-8';
        }
        keep({ ...response, body: bytes, digest: createHash('sha256').update(bytes).digest('hex') });
      }).catch(() => undefined);
      pending.add(read);
      void read.finally(() => pending.delete(read));
    } else if (name === 'Network.loadingFailed') requests.delete(id);
  });
  await debuggerSession.sendCommand('Network.enable', {
    maxTotalBufferSize: articleArchiveBytes, maxResourceBufferSize: articleResourceBytes, maxPostDataSize: 0,
  });
  await Promise.all([
    debuggerSession.sendCommand('Network.setCacheDisabled', { cacheDisabled: true }),
    debuggerSession.sendCommand('Network.setBypassServiceWorker', { bypass: true }),
  ]);

  return async function capture(url: string): Promise<ArticleCapture> {
    // Wait for resources that finish just after the page's load event.
    await setTimeout(320);
    await Promise.allSettled([...pending]);
    if (!responses.get(url)?.body) throw new Error('Pensive could not cache the page. Try reloading it.');
    const bodies = new Map<string, Buffer>();
    const resources = [...responses.values()].map(({ body, ...resource }) => {
      if (body && resource.digest) bodies.set(resource.digest, body);
      return resource;
    });
    return { snapshot: { url, resources }, bodies };
  };
}
