// Resolves lazy artwork and preserves rendered diagrams as local images in Reader mode.
import { createHash } from 'node:crypto';
import type { WebContents } from 'electron';
import { articleClutter } from '../shared/article-markup.js';
import { articleGraphicsBytes, articleResourceBytes, articleResourceCount } from '../shared/model.js';

// These routines execute in Chromium's isolated world. They have no access to the desktop bridge.
async function loadImages(limit: number) {
  for (const source of document.querySelectorAll<HTMLSourceElement>('picture source[data-srcset], picture source[data-lazy-srcset]')) {
    source.srcset = source.getAttribute('data-srcset') || source.getAttribute('data-lazy-srcset') || source.srcset;
  }
  const images = Array.from(document.images).slice(0, limit);
  for (const image of images) {
    const lazy = image.getAttribute('data-src') || image.getAttribute('data-lazy-src') || image.getAttribute('data-original');
    const srcset = image.getAttribute('data-srcset') || image.getAttribute('data-lazy-srcset');
    if (lazy && !/^(?:javascript|file):/i.test(lazy)) image.src = lazy;
    if (srcset) image.srcset = srcset;
    const sizes = image.getAttribute('data-sizes');
    if (sizes && sizes !== 'auto') image.sizes = sizes;
    if (image.loading === 'lazy') image.loading = 'eager';
  }
  await Promise.race([
    Promise.allSettled(images.map(image => image.decode())),
    new Promise(resolve => setTimeout(resolve, 5000)),
  ]);
}

export async function loadArticleImages(guest: WebContents): Promise<void> {
  await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: `(${loadImages.toString()})(${articleResourceCount})` }]);
}

function findGraphics(clutter: string) {
  const visual = new Set<Element>();
  const root = document.querySelector('main, [role="main"]') ?? document.querySelector('article') ?? document.body;
  const visible = (element: Element) => {
    const rect = element.getBoundingClientRect();
    return rect.width >= 32 && rect.height >= 16 && getComputedStyle(element).visibility !== 'hidden' && !element.closest(clutter);
  };
  function add(element: Element) {
    if (visible(element)) visual.add(element);
  }
  for (const element of root.querySelectorAll('svg, canvas')) add(element);
  for (const element of root.querySelectorAll('[role="img"], .diagram, .chart, .plot, .mermaid, .visualization, [data-diagram], [data-chart]')) {
    if (!element.matches('img, picture, figure, a') && !element.querySelector('img, picture, table, figcaption, article') &&
        element.querySelectorAll('p').length < 4 && (element.textContent?.length ?? 0) < 4500) add(element);
  }
  for (const figure of root.querySelectorAll('figure')) {
    for (const block of figure.children) {
      if (block.matches('img, picture, svg, canvas, p, figcaption, table, pre') || block.querySelector('figcaption, img, picture, svg, canvas, table, pre')) continue;
      // HTML charts can consist entirely of styled boxes, with no image or canvas element.
      const painted = [block, ...block.querySelectorAll('div, span, i, b')].some(node => {
        const rect = node.getBoundingClientRect();
        if (rect.width < 5 || rect.height < 3) return false;
        const style = getComputedStyle(node);
        return style.backgroundImage !== 'none' || (node !== block && !node.textContent?.trim() &&
          style.backgroundColor !== 'transparent' && style.backgroundColor !== 'rgba(0, 0, 0, 0)');
      });
      if (painted) add(block);
    }
  }
  // Prefer a complete chart over one of its component SVGs or its individual cells.
  const graphics = [...visual].filter(element => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) if (visual.has(parent)) return false;
    return true;
  }).sort((left, right) => left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  graphics.forEach((element, index) => element.setAttribute('data-reader-capture', String(index)));
  return graphics.length;
}

async function graphicBounds(index: number) {
  const element = document.querySelector(`[data-reader-capture="${index}"]`);
  if (!element) return;
  element.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
  await Promise.race([new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))), new Promise(resolve => setTimeout(resolve, 160))]);
  const rect = element.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return;
  const x = Math.max(0, Math.floor(rect.left + window.scrollX));
  const y = Math.max(0, Math.floor(rect.top + window.scrollY));
  const width = Math.ceil(rect.width);
  const height = Math.ceil(rect.height);
  const alt = (element.getAttribute('aria-label') || element.querySelector('title')?.textContent ||
    element.closest('figure')?.querySelector('figcaption')?.textContent || 'Article illustration').trim().slice(0, 500);
  return { x, y, width, height, alt };
}

interface Graphic {
  index: number;
  url: string;
  digest: string;
  width: number;
  height: number;
  alt: string;
}

function serializeIllustrations(graphics: Graphic[]) {
  const copy = document.documentElement.cloneNode(true) as HTMLElement;
  const sourceImages = Array.from(document.images);
  const copyImages = copy.querySelectorAll('img');
  sourceImages.forEach((image, index) => {
    const target = copyImages[index];
    if (target && image.currentSrc) target.setAttribute('data-reader-current-src', image.currentSrc);
  });
  for (const graphic of graphics) {
    const target = copy.querySelector(`[data-reader-capture="${graphic.index}"]`);
    if (!target) continue;
    const image = document.createElement('img');
    image.src = graphic.url;
    image.alt = graphic.alt;
    image.width = graphic.width;
    image.height = graphic.height;
    target.replaceWith(image);
  }
  for (const element of copy.querySelectorAll('[data-reader-capture]')) element.removeAttribute('data-reader-capture');
  for (const element of copy.querySelectorAll('script, style, link')) element.remove();
  return copy.outerHTML;
}

export async function captureReaderGraphics(guest: WebContents) {
  const count: number = await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: `(${findGraphics.toString()})(${JSON.stringify(articleClutter)})` }]);
  const images = new Map<string, Buffer>();
  const graphics: Graphic[] = [];
  let bytes = 0;
  if (count) {
    guest.debugger.attach('1.3');
    try {
      for (let index = 0; index < Math.min(count, articleResourceCount) && bytes < articleGraphicsBytes; index++) {
        try {
          const bounds: Awaited<ReturnType<typeof graphicBounds>> = await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: `(${graphicBounds.toString()})(${index})` }]);
          if (!bounds) continue;
          const { alt, ...clip } = bounds;
          const scale = Math.min(1, Math.sqrt(4_000_000 / (clip.width * clip.height)));
          const { data } = await guest.debugger.sendCommand('Page.captureScreenshot', {
            format: 'png', fromSurface: true, captureBeyondViewport: true, clip: { ...clip, scale },
          });
          const image = Buffer.from(data, 'base64');
          if (!image.length || image.length > articleResourceBytes || bytes + image.length > articleGraphicsBytes) continue;
          const digest = createHash('sha256').update(image).digest('hex');
          images.set(digest, image);
          bytes += image.length;
          graphics.push({ index, url: `https://reader-graphics.invalid/${digest}.png`, digest, width: clip.width, height: clip.height, alt });
        } catch { /* Let the article extractor preserve any media the browser could not capture. */ }
      }
    } finally {
      if (!guest.isDestroyed() && guest.debugger.isAttached()) guest.debugger.detach();
    }
  }
  const html: string = await guest.executeJavaScriptInIsolatedWorld(1001, [{ code: `(${serializeIllustrations.toString()})(${JSON.stringify(graphics)})` }]);
  return { html, images, graphics: graphics.map(({ url, digest }) => ({ url, digest })) };
}
