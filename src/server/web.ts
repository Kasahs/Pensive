// Validates article addresses and extracts Reader mode from locally cached HTML.
import { Worker } from 'node:worker_threads';
import ipaddr from 'ipaddr.js';

export interface ArticleBody {
  title: string;
  byline?: string;
  excerpt?: string;
  html: string;
  images: string[][];
}

export function publicUrl(raw: string, base?: string): URL {
  const url = new URL(raw, base);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port || !url.hostname.includes('.') || url.hostname.endsWith('.local')) {
    throw new Error('Enter a public HTTP or HTTPS article link.');
  }
  if (ipaddr.isValid(url.hostname) && ipaddr.process(url.hostname).range() !== 'unicast') throw new Error('Pensive imports from public web addresses.');
  url.hash = '';
  return url;
}

export async function extractArticle(downloaded: { url: URL; content: Buffer; mime?: string }): Promise<ArticleBody> {
  const worker = new Worker(new URL('./article-worker.js', import.meta.url), {
    workerData: { html: downloaded.content, url: downloaded.url.href, contentType: downloaded.mime || 'text/html; charset=utf-8' },
    resourceLimits: { maxOldGenerationSizeMb: 192 },
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    return await new Promise<ArticleBody>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The article took too long to process.')), 10000);
      worker.once('message', (result: ArticleBody | { error: string }) => {
        if ('error' in result) reject(new Error(result.error));
        else resolve(result);
      });
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('The article could not be processed.')));
    });
  } finally {
    clearTimeout(timer);
    await worker.terminate();
  }
}
