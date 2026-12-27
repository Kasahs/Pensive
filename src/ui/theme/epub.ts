// Colours one epub.js frame, preserving its DOM and any legible, intentional publisher colours.
import type { ReadingColours } from '../reading/navigation.js';
import { properties, readableInk } from './palette.js';
import { documentStyles, watchIllustrations } from './documents.js';

const chapterRules = documentStyles('body', true);
const frames = new WeakMap<Document, () => void>();

// Most authors use sRGB. Leave gradients, custom colour spaces and artwork
// alone when we cannot establish the effective paper behind a text run.
function rgb(value: string): string | undefined {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(value);
  if (channels) return '#' + channels.slice(1).map(x => Number(x).toString(16).padStart(2, '0')).join('');
}

export function colourChapter(doc: Document, { palette, original, dimImages }: ReadingColours) {
  frames.get(doc)?.();
  frames.delete(doc);
  const { body, defaultView: view } = doc;
  if (!body || !view) return;
  const style = doc.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  if (original) {
    // A transparent chapter expects the default light browser canvas behind it.
    style.textContent = ':where(html) { color-scheme:light; background-color:Canvas }';
    doc.head.append(style);
    frames.set(doc, () => style.remove());
    return;
  }
  style.textContent = `
    :root { ${properties(palette)} background-color:var(--paper) !important; }
    body { background-image:none !important; }
    body :is(h1,h2,h3,h4,h5,h6,[role=heading],pre,code) :is(span,font,b,i,strong,em) {
      color:inherit !important; background-color:transparent !important;
    }
    body :is(pre,code) { background-image:none !important; }
    body a[*|href]:focus-visible { outline:2px solid var(--accent-ink); outline-offset:2px; }
    ${chapterRules}
  `;
  doc.head.append(style);
  const stopImages = dimImages ? watchIllustrations(body) : undefined;
  const repairs: Array<{ element: HTMLElement; color: string; priority: string }> = [];
  let frame = 0;
  // A publisher can put inline styles on any tag, including deeply nested spans.
  // Batch computed reads before paint-only writes. Keep work bounded on long chapters.
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_ELEMENT, {
    acceptNode: element => ['svg', 'math', 'script', 'style', 'canvas'].includes((element as Element).localName) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT,
  });
  const backgrounds = new WeakMap<Element, string | undefined>();
  backgrounds.set(body, palette.paper);
  const checked = new Map<string, string>();
  const repair = () => {
    const changes: { element: HTMLElement; colour: string }[] = [];
    let remaining = 650;
    while (remaining-- > 0) {
      const element = walker.nextNode() as HTMLElement | null;
      if (!element) break;
      const computed = view.getComputedStyle(element);
      const surface = computed.backgroundImage !== 'none' ? undefined :
        computed.backgroundColor === 'rgba(0, 0, 0, 0)' ? backgrounds.get(element.parentElement!) : rgb(computed.backgroundColor);
      backgrounds.set(element, surface);
      if (!surface || !Array.prototype.some.call(element.childNodes, (child: Node) => child.nodeType === Node.TEXT_NODE && child.textContent?.trim())) continue;
      const ink = rgb(computed.color);
      if (!ink) continue;
      const preferred = element.closest('a[*|href]') ? palette['accent-ink'] :
        element.closest('h1,h2,h3,h4,h5,h6,[role="heading"]') ? palette.ink : palette.text;
      const key = ink + surface + preferred;
      const colour = checked.get(key) ?? readableInk(ink, surface, preferred);
      checked.set(key, colour);
      if (colour !== ink) changes.push({ element, colour });
    }
    for (const { element, colour } of changes) {
      repairs.push({ element, color: element.style.getPropertyValue('color'), priority: element.style.getPropertyPriority('color') });
      element.style.setProperty('color', colour, 'important');
    }
    if (remaining < 0) frame = view.requestAnimationFrame(repair);
  };
  repair();
  frames.set(doc, () => {
    view.cancelAnimationFrame(frame);
    stopImages?.();
    style.remove();
    for (const { element, color, priority } of repairs) element.style.setProperty('color', color, priority);
  });
}
