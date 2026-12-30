// Extracts article prose, code, and illustrations in their source order, then sanitizes the result.
import { parentPort, workerData } from 'node:worker_threads';
import { Readability } from '@mozilla/readability';
import createDOMPurify from 'dompurify';
import { JSDOM } from 'jsdom';
import { articleClutter } from '../shared/article-markup.js';
import { highlightArticleCode, normalizeArticleCode } from './article-code.js';

// A srcset URL can contain commas, including within a data URI. Descriptors end at the next comma.
function srcset(value: string): string[] {
  const sources: string[] = [];
  let remaining = value.trim();
  while (remaining) {
    remaining = remaining.replace(/^[\s,]+/, '');
    const token = /^\S+/.exec(remaining)?.[0];
    if (!token) break;
    sources.push(token.replace(/,+$/, ''));
    remaining = remaining.slice(token.length);
    if (token.endsWith(',')) continue;
    const comma = remaining.indexOf(',');
    if (comma === -1) break;
    remaining = remaining.slice(comma + 1);
  }
  return sources;
}

function imageSources(image: Element, base: string): string[] {
  const single = ['data-reader-current-src', 'data-src', 'data-lazy-src', 'data-original', 'data-lazy', 'data-reader-original-src'];
  const variants = ['srcset', 'data-srcset', 'data-lazy-srcset'];
  const values = single.map(name => image.getAttribute(name) ?? '');
  const source = image.getAttribute('src') ?? '';
  // A data SVG is often just an empty placeholder for a real lazy-loaded image.
  if (!source.startsWith('data:') || !values.some(value => value && !value.startsWith('data:'))) values.push(source);
  for (const name of variants) values.push(...srcset(image.getAttribute(name) ?? ''));
  for (const alternative of image.closest('picture')?.querySelectorAll('source') ?? []) {
    for (const name of variants) values.push(...srcset(alternative.getAttribute(name) ?? ''));
  }
  const urls = values.flatMap(value => {
    if (!value.trim()) return [];
    const url = URL.parse(value, base);
    if (!url || url.username || url.password) return [];
    if (['http:', 'https:'].includes(url.protocol) || /^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]/i.test(url.href)) return [url.href];
    return [];
  });
  return [...new Set(urls)];
}

const orderedBlocks = 'h1, h2, h3, h4, h5, h6, p, pre, table, figure';
const articleBody = 'article, [role="article"], [itemprop="articleBody"]';
const scope = (element: Element) => element.closest(articleBody) ?? element.closest('main, [role="main"]');
const placement = (element: Element) => element.closest('figure, table, pre') ?? element;

try {
  const { html, url, contentType } = workerData as { html: Uint8Array; url: string; contentType: string };
  const dom = new JSDOM(Buffer.from(html), { url, contentType });
  const document = dom.window.document;
  const purify = createDOMPurify(dom.window as unknown as Parameters<typeof createDOMPurify>[0]);
  normalizeArticleCode(document);
  for (const element of document.querySelectorAll(articleClutter)) element.remove();

  // The desktop captures styled SVGs as images. Also preserve self-contained SVGs in older or headless archives.
  for (const svg of document.querySelectorAll('svg')) {
    if (!scope(svg) && !svg.closest('figure')) continue;
    const width = Number(svg.getAttribute('width'));
    const height = Number(svg.getAttribute('height'));
    if (!svg.closest('figure') && width > 0 && width < 24 && height > 0 && height < 24) { svg.remove(); continue; }
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    const safeSvg = purify.sanitize(svg.outerHTML, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ['foreignObject'] });
    if (!safeSvg) continue;
    const image = document.createElement('img');
    image.src = `data:image/svg+xml;base64,${Buffer.from(safeSvg).toString('base64')}`;
    image.alt = svg.getAttribute('aria-label') ?? svg.querySelector('title')?.textContent ?? '';
    svg.replaceWith(image);
  }

  for (const image of document.querySelectorAll('img')) {
    const sources = imageSources(image, document.baseURI);
    const width = Number(image.getAttribute('width'));
    const height = Number(image.getAttribute('height'));
    if (!sources.length || (width > 0 && height > 0 && width <= 2 && height <= 2)) { image.remove(); continue; }
    image.setAttribute('data-reader-sources', JSON.stringify(sources));
    const picture = image.closest('picture');
    if (picture) picture.replaceWith(image);
  }
  // A gallery is one illustration, even when its image-to-text ratio is high.
  for (const div of [...document.querySelectorAll('div')].reverse()) {
    if (!scope(div) || div.closest('figure') || div.querySelector('figure, p, h1, h2, h3, h4, ul, ol, table, article') || div.textContent.trim().length > 180) continue;
    const images = div.querySelectorAll('img');
    if (!images.length) continue;
    const figure = document.createElement('figure');
    figure.replaceChildren(...div.childNodes);
    div.replaceWith(figure);
  }

  const blocks = [...document.querySelectorAll(orderedBlocks)];
  blocks.forEach((node, index) => node.setAttribute('data-reader-order', String(index)));
  const protectedBlocks = blocks.flatMap((node, order) =>
    (node.matches('pre[data-reader-code]') ||
      (node.tagName === 'FIGURE' && node.querySelector('img') && !node.parentElement?.closest('figure'))) ? [{ node, order }] : []);

  const article = new Readability(document.cloneNode(true) as Document, { maxElemsToParse: 45000 }).parse();
  if (!article?.content || article.length == null || article.length < 100) throw new Error('Pensive could not find a readable article on this page.');
  const output = document.createElement('div');
  output.innerHTML = article.content;
  const retained = new Map([...output.querySelectorAll('[data-reader-order]')].map(node => [Number(node.getAttribute('data-reader-order')), node]));
  for (const { node, order } of protectedBlocks) {
    const previous = retained.get(order);
    const existing = previous && output.contains(previous) ? previous : output.querySelector(`[data-reader-order="${order}"]`);
    if (node.tagName === 'PRE' && existing) {
      // Keep the exact original indentation and line breaks when Readability rewrites a block.
      const copy = node.cloneNode(true) as Element;
      existing.replaceWith(copy);
      retained.set(order, copy);
      continue;
    }
    const originalImages = [...node.querySelectorAll('img')].filter(image => !image.closest('noscript'));
    if (existing?.tagName === 'FIGURE') {
      if (existing.querySelectorAll('img').length < originalImages.length) {
        const copy = node.cloneNode(true) as Element;
        existing.replaceWith(copy);
        retained.set(order, copy);
      }
      continue;
    }
    // Restore code and figures inside the selected article beside their surviving paragraphs.
    const root = scope(node);
    const neighbors = [...retained.entries()].filter(([index, element]) => blocks[index] && scope(blocks[index]) === root && output.contains(element));
    const before = neighbors.filter(([index]) => index < order).sort((a, b) => b[0] - a[0])[0];
    const after = neighbors.filter(([index]) => index > order).sort((a, b) => a[0] - b[0])[0];
    if (!(before && after) && !(node.closest(articleBody) && (before || after))) continue;
    const copy = node.cloneNode(true) as Element;
    if (after) placement(after[1]).before(copy);
    else if (before) placement(before[1]).after(copy);
    retained.set(order, copy);
  }

  const images: string[][] = [];
  for (const image of output.querySelectorAll('img')) {
    const saved = image.getAttribute('data-reader-sources');
    const sources = saved ? JSON.parse(saved) as string[] : imageSources(image, document.baseURI);
    if (!sources.length) { image.remove(); continue; }
    image.removeAttribute('src');
    image.removeAttribute('srcset');
    image.setAttribute('data-reader-image', String(images.length));
    images.push(sources);
  }
  for (const link of output.querySelectorAll('a[href]')) {
    const href = URL.parse(link.getAttribute('href')!, document.baseURI);
    if (!href || !['https:', 'http:'].includes(href.protocol) || href.username || href.password) link.removeAttribute('href');
    else link.setAttribute('href', href.href);
  }
  highlightArticleCode(output);
  const clean = purify.sanitize(output.innerHTML, {
    ALLOWED_TAGS: ['a', 'abbr', 'article', 'b', 'blockquote', 'br', 'caption', 'code', 'dd', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'li', 'ol', 'p', 'pre', 'section', 'small', 'span', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tfoot', 'tr', 'ul'],
    ALLOWED_ATTR: ['alt', 'class', 'colspan', 'height', 'href', 'rowspan', 'title', 'width', 'data-reader-image'],
    ALLOW_DATA_ATTR: false,
  });
  parentPort?.postMessage({ title: article.title?.trim() || new URL(url).hostname, byline: article.byline, excerpt: article.excerpt, html: clean, images });
  dom.window.close();
} catch (error) {
  parentPort?.postMessage({ error: error instanceof Error ? error.message : 'Pensive could not extract the article.' });
}
