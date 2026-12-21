// Bridges text selections, saved ranges, and page controls from an isolated article world.
const { ipcRenderer, webFrame } = require('electron') as typeof import('electron');
type ArticlePassage = import('../shared/model.js').Passage;
type ArticleHighlight = import('../shared/model.js').Highlight;

if (process.isMainFrame && ['https:', 'http:'].includes(location.protocol)) {
  const headingSelector = 'h1, h2, h3, h4, h5, h6';
  const blockSelector = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, pre, td';
  const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
  let headings: HTMLElement[] = [];
  let highlights: ArticleHighlight[] = [];
  let marks: { id: string; range: Range }[] = [];
  let hovered: string | undefined;
  let previousStatus = '';
  let updateTimer: number | undefined;
  let pendingJump: number | undefined;
  let configured = false;
  let headerInset = 0;
  let shortcuts = new Set<string>();

  function send(name: string, value?: unknown) {
    ipcRenderer.sendToHost(`article:${name}`, value);
  }

  function findRange(saved: ArticlePassage): Range | undefined {
    if (saved.anchor.kind !== 'article' || !document.body) return;
    const text = document.body.textContent ?? '';
    let { start, end } = saved.anchor;
    if (normalize(text.slice(start, end)) !== normalize(saved.quote)) {
      let found = text.indexOf(saved.quote);
      if (found < 0) return;
      if (text.indexOf(saved.quote, found + 1) >= 0) {
        let best = 0;
        start = -1;
        while (found >= 0) {
          const before = normalize(text.slice(Math.max(0, found - 1100), found));
          const after = normalize(text.slice(found + saved.quote.length, found + saved.quote.length + 1100));
          const score = (saved.before && before.endsWith(saved.before) ? saved.before.length : 0) +
            (saved.after && after.startsWith(saved.after) ? saved.after.length : 0);
          if (score > best) { best = score; start = found; }
          else if (score === best) start = -1;
          found = text.indexOf(saved.quote, found + saved.quote.length);
        }
        if (start < 0) return;
      } else start = found;
      end = start + saved.quote.length;
    }
    const result = document.createRange();
    const nodes = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let position = 0;
    let started = false;
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const finish = position + (node.textContent?.length ?? 0);
      if (!started && start < finish) { result.setStart(node, start - position); started = true; }
      if (started && end <= finish) { result.setEnd(node, end - position); return result; }
      position = finish;
    }
  }

  function paint() {
    if (!CSS.highlights) return;
    marks = highlights.flatMap(highlight => {
      const range = findRange(highlight);
      return range ? [{ id: highlight.id, range }] : [];
    });
    CSS.highlights.set('reader-article', new Highlight(...marks.map(mark => mark.range)));
  }

  function clearHover() {
    if (!hovered) return;
    hovered = undefined;
    send('highlight-hover', null);
  }

  function select() {
    if (!configured) return;
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.rangeCount || !document.body) { send('selection', null); return; }
    const range = selection.getRangeAt(0);
    if (!document.body.contains(range.startContainer) || !document.body.contains(range.endContainer)) return;
    const quote = range.toString().trim();
    if (!quote || quote.length > 120_000) return;
    const preceding = document.createRange();
    preceding.selectNodeContents(document.body);
    preceding.setEnd(range.startContainer, range.startOffset);
    const start = preceding.toString().length;
    const beforeWithinBlock = range.startContainer.parentElement?.closest(blockSelector);
    const afterWithinBlock = range.endContainer.parentElement?.closest(blockSelector);
    let before = '';
    let after = '';
    if (beforeWithinBlock) {
      preceding.setStartBefore(beforeWithinBlock);
      before = normalize(preceding.toString().slice(-1000));
      if (!before) before = normalize((beforeWithinBlock.previousElementSibling as HTMLElement | null)?.innerText?.slice(-1000) ?? '');
    }
    if (afterWithinBlock) {
      const following = document.createRange();
      following.setStart(range.endContainer, range.endOffset);
      following.setEndAfter(afterWithinBlock);
      after = normalize(following.toString().slice(0, 1000));
      if (!after) after = normalize((afterWithinBlock.nextElementSibling as HTMLElement | null)?.innerText?.slice(0, 1000) ?? '');
    }
    const heading = headings.findLast(node => node.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING);
    const passage: ArticlePassage = {
      quote, before, after, location: (heading?.innerText.trim() || 'Article').slice(0, 300),
      anchor: { kind: 'article', start, end: start + range.toString().length },
    };
    const rect = range.getBoundingClientRect();
    send('selection', { passage, x: rect.left + rect.width / 2, y: rect.top });
  }

  function status() {
    const viewport = document.scrollingElement;
    if (!configured || !viewport) return;
    const position = Math.round(viewport.scrollTop);
    const distance = viewport.scrollHeight - viewport.clientHeight;
    const percent = distance <= 1 ? 100 : Math.min(100, Math.max(0, Math.round(position / distance * 100)));
    const first = Math.min(...headings.map(heading => Number(heading.tagName[1])));
    const navigation = {
      label: `${percent}% read`, previous: position > 1, next: distance - position > 1,
      contents: headings.map((node, index) => ({ id: String(index), title: normalize(node.innerText).slice(0, 300), depth: Number(node.tagName[1]) - first })),
      current: String(headings.findLastIndex(heading => heading.getBoundingClientRect().top <= 150)),
    };
    const serialized = JSON.stringify(navigation);
    if (previousStatus !== serialized) { send('navigation', navigation); previousStatus = serialized; }
    send('position', Math.max(0, position));
  }

  function updatePage() {
    clearTimeout(updateTimer);
    updateTimer = window.setTimeout(() => {
      headings = Array.from(document.querySelectorAll<HTMLElement>(headingSelector))
        .filter(heading => heading.getClientRects().length && heading.innerText.trim()).slice(0, 350);
      paint();
      status();
    }, 140);
  }

  function scrollBehavior(requested: unknown): ScrollBehavior {
    return requested === 'smooth' ? 'smooth' : 'instant';
  }

  window.addEventListener('DOMContentLoaded', () => {
    void webFrame.insertCSS('::highlight(reader-article) { background-color: #ffcf49a6; }', { cssOrigin: 'user' });
    document.documentElement.addEventListener('pointerleave', clearHover);
    new MutationObserver(updatePage).observe(document.body, { childList: true, subtree: true, characterData: true });
    new ResizeObserver(updatePage).observe(document.body);
  }, { once: true });
  document.addEventListener('pointerdown', event => { if (event.isTrusted && event.button === 0) send('outside'); }, true);
  document.addEventListener('pointermove', event => {
    if (!event.isTrusted || !configured || event.buttons) { clearHover(); return; }
    const { clientX: x, clientY: y } = event;
    const id = marks.findLast(({ range }) => Array.from(range.getClientRects()).some(rect =>
      x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom))?.id;
    if (id === hovered) return;
    hovered = id;
    send('highlight-hover', id ? { id, x, y } : null);
  }, true);
  document.addEventListener('pointerup', event => { if (event.isTrusted && event.button === 0) requestAnimationFrame(select); }, true);
  window.addEventListener('keydown', event => {
    if (!event.isTrusted || event.defaultPrevented || event.isComposing) return;
    if (event.key === 'Escape' && !event.repeat) { send('escape'); return; }
    const target = event.composedPath()[0] as HTMLElement | undefined;
    if (!event.metaKey && !event.ctrlKey && !event.altKey &&
      (target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], dialog'))) return;
    // The sandboxed preload receives the current bindings and forwards only matching key chords.
    const key = event.key === '{' ? '[' : event.key === '}' ? ']' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
    const chord = [event.metaKey && 'Meta', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
    if (!shortcuts.has(chord)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) send('shortcut', chord);
  }, true);
  document.addEventListener('keyup', event => { if (event.isTrusted && (event.shiftKey || event.key === 'Shift')) select(); });
  let scrollTimer: number | undefined;
  document.addEventListener('scroll', () => {
    clearHover();
    clearTimeout(scrollTimer);
    scrollTimer = window.setTimeout(status, 150);
  }, { passive: true });
  function follow(event: MouseEvent) {
    if (!event.isTrusted || event.defaultPrevented || (event.type === 'auxclick' && event.button !== 1)) return;
    const anchor = (event.target as HTMLElement | null)?.closest?.<HTMLAnchorElement>('a[href]');
    const target = anchor && URL.parse(anchor.href);
    if (!target || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) return;
    if (target.origin === location.origin && target.pathname === location.pathname && target.search === location.search && target.hash && (!anchor.target || anchor.target === '_self')) return;
    event.preventDefault();
    send('link', target.href);
  }
  document.addEventListener('click', follow);
  document.addEventListener('auxclick', follow);

  ipcRenderer.on('article:setup', (_event, offset: number, inset: number, bindings: string[]) => {
    shortcuts = new Set(bindings);
    if (Number.isFinite(inset) && inset > 0) {
      headerInset = inset;
      const root = document.documentElement;
      const original = getComputedStyle(root);
      const padding = parseFloat(original.paddingTop) || 0;
      const scrollPadding = parseFloat(original.scrollPaddingTop) || 0;
      const applyInset = () => {
        const clearance = headerInset / webFrame.getZoomFactor();
        root.style.setProperty('padding-top', `${padding + clearance}px`, 'important');
        root.style.setProperty('scroll-padding-top', `${Math.max(scrollPadding, clearance)}px`, 'important');
      };
      applyInset();
      window.addEventListener('resize', applyInset);
    }
    configured = true;
    if (offset > 0) window.scrollTo({ top: offset, behavior: 'instant' });
    updatePage();
  });
  ipcRenderer.on('article:highlights', (_event, saved: ArticleHighlight[]) => { highlights = saved; paint(); });
  ipcRenderer.on('article:clear-selection', () => window.getSelection()?.removeAllRanges());
  ipcRenderer.on('article:turn', (_event, step: number, behavior: unknown) => window.scrollBy({ top: step * (window.innerHeight - headerInset / webFrame.getZoomFactor()) * .86, behavior: scrollBehavior(behavior) }));
  ipcRenderer.on('article:heading', (_event, index: number, behavior: unknown) => headings[index]?.scrollIntoView({ block: 'start', behavior: scrollBehavior(behavior) }));
  ipcRenderer.on('article:jump', (_event, highlight: ArticleHighlight, behavior: unknown) => {
    clearTimeout(pendingJump);
    function place() {
      const range = findRange(highlight);
      if (!range) return false;
      window.scrollBy({ top: range.getBoundingClientRect().top - window.innerHeight * .22, behavior: scrollBehavior(behavior) });
      return true;
    }
    if (!place()) pendingJump = window.setTimeout(() => { if (!place()) send('missing'); }, 700);
  });
}
