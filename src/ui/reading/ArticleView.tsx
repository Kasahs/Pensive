// Displays the simplified Reader mode with heading navigation and text-offset highlights.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import { assetPath, documentPath, errorText, openLink } from '../api.js';
import { documentStyles, watchIllustrations } from '../theme/documents.js';
import { readingScrollBehavior } from './motion.js';
import { containsPoint, markedRange, nearby, offsets, selectionBox } from './selection.js';
import type { ReadingViewProps } from './navigation.js';

const readingStyles = documentStyles('.article-body');
const headingSelector = 'h1, h2, h3, h4, h5, h6';

export default function ArticleView({ document: item, colours, highlights, events, scale, controls, onNavigation }: ReadingViewProps) {
  const scroll = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const marks = useRef<{ id: string; range: Range }[]>([]);
  const firstPosition = useRef(item.position.offset ?? 0);
  const [html, setHtml] = useState('');
  const [problem, setProblem] = useState('');
  const handlers = useRef(events);
  handlers.current = events;
  const clean = useMemo(() => {
    if (!html) return '';
    const body = window.document.createElement('div');
    body.innerHTML = DOMPurify.sanitize(html, { USE_PROFILES: { html: true }, FORBID_TAGS: ['style', 'form', 'iframe', 'script', 'video', 'audio'], FORBID_ATTR: ['style', 'src', 'srcset'] });
    for (const image of body.querySelectorAll('img')) {
      const digest = image.dataset.readerAsset;
      if (digest && /^[a-f0-9]{64}$/.test(digest)) { image.src = assetPath(item.id, digest); image.loading = 'lazy'; }
      else {
        const placeholder = window.document.createElement('span');
        placeholder.className = 'article-missing-image';
        placeholder.setAttribute('role', 'img');
        const label = image.alt ? `${image.alt} · Image unavailable` : 'Image unavailable in saved page';
        placeholder.setAttribute('aria-label', label);
        placeholder.dataset.label = label;
        placeholder.title = 'Use Reload to save missing images.';
        image.replaceWith(placeholder);
      }
    }
    return body.innerHTML;
  }, [html, item.id]);
  // Keep the text nodes and the saved highlight ranges attached across companion updates.
  const markup = useMemo(() => ({ __html: clean }), [clean]);

  useLayoutEffect(() => {
    if (clean && content.current && colours.dimImages) return watchIllustrations(content.current);
  }, [clean, colours.dimImages]);

  useEffect(() => {
    const abort = new AbortController();
    fetch(documentPath(item.id), { signal: abort.signal }).then(response => {
      if (!response.ok) throw new Error('The saved article is unavailable.');
      return response.text();
    }).then(setHtml).catch(error => { if (!abort.signal.aborted) setProblem(errorText(error)); });
    return () => abort.abort();
  }, [item.id]);

  useLayoutEffect(() => {
    const root = content.current;
    const viewport = scroll.current;
    if (!root || !viewport || !clean) return;
    const headings = [...root.querySelectorAll(headingSelector)].filter(heading => heading.textContent?.trim());
    const firstLevel = Math.min(...headings.map(heading => Number(heading.tagName[1])));
    const contents = headings.map((heading, index) => ({ id: String(index), title: heading.textContent!.trim(), depth: Number(heading.tagName[1]) - firstLevel }));
    let save: number | undefined;
    let previousLabel = '';
    let previousSection = '';

    function update() {
      if (!viewport) return;
      const position = viewport.scrollTop;
      const distance = viewport.scrollHeight - viewport.clientHeight;
      const threshold = viewport.getBoundingClientRect().top + 125;
      const current = String(headings.findLastIndex(heading => heading.getBoundingClientRect().top <= threshold));
      const percent = distance <= 1 ? 100 : Math.min(100, Math.round(position / distance * 100));
      const previous = position > 1;
      const next = distance - position > 1;
      const label = percent + '% read';
      const status = label + previous + next;
      if (status === previousLabel && current === previousSection) return;
      previousLabel = status;
      previousSection = current;
      onNavigation({ label, previous, next, contents, current });
    }

    function savePosition() {
      save = undefined;
      handlers.current.onPosition({ offset: Math.round(viewport!.scrollTop) });
    }

    function onScroll() {
      update();
      clearTimeout(save);
      save = window.setTimeout(savePosition, 200);
    }

    viewport.scrollTop = firstPosition.current;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    observer.observe(viewport);
    viewport.addEventListener('scroll', onScroll, { passive: true });
    controls.current = {
      turn: step => viewport.scrollBy({ top: step * (viewport.clientHeight - 100), behavior: readingScrollBehavior() }),
      goTo: id => {
        const heading = headings[Number(id)];
        if (heading) viewport.scrollBy({ top: heading.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 76, behavior: readingScrollBehavior() });
      },
    };
    return () => {
      observer.disconnect();
      viewport.removeEventListener('scroll', onScroll);
      if (save !== undefined) { clearTimeout(save); savePosition(); }
      controls.current = null;
    };
  }, [clean, controls, onNavigation]);

  useEffect(() => {
    if (!content.current || !clean || !CSS.highlights) return;
    const ranges: { id: string; range: Range }[] = [];
    for (const saved of highlights) if (saved.anchor.kind === 'article') {
      const mark = markedRange(content.current, saved.anchor.start, saved.anchor.end, saved.quote, saved);
      if (mark) ranges.push({ id: saved.id, range: mark });
    }
    marks.current = ranges;
    CSS.highlights.set('reader-saved', new Highlight(...ranges.map(mark => mark.range)));
    return () => { marks.current = []; CSS.highlights.delete('reader-saved'); };
  }, [clean, highlights]);

  useEffect(() => {
    if (!content.current || !scroll.current || !events.jump || !clean) return;
    const { anchor, quote } = events.jump.highlight;
    if (anchor.kind !== 'article') return;
    const range = markedRange(content.current, anchor.start, anchor.end, quote, events.jump.highlight);
    if (!range) { events.onMissing('Pensive could not place this highlight. Its saved quote and notes are still available.'); return; }
    const bounding = scroll.current.getBoundingClientRect();
    scroll.current.scrollTo({ top: scroll.current.scrollTop + range.getBoundingClientRect().top - bounding.top - 100, behavior: readingScrollBehavior() });
  }, [events.jump, clean]); // The jump request identifies a navigation action, independent of feedback callbacks.

  function select() {
    const root = content.current;
    const current = window.getSelection();
    if (!root || !current || !current.rangeCount || current.isCollapsed) { events.onSelection(null); return; }
    const range = current.getRangeAt(0);
    if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return;
    const quote = range.toString().trim();
    if (!quote) return;
    const location = [...root.querySelectorAll('h2, h3, h4')].reverse().find(heading => heading.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)?.textContent?.trim() || 'Article';
    const anchor = { kind: 'article' as const, ...offsets(root, range) };
    events.onSelection(selectionBox(range, { quote, location, anchor, ...nearby(root, range) }));
  }

  return <div className="reading-scroll article-scroll" ref={scroll}>
      <style>{readingStyles}</style>
      {problem ? <div className="reader-message" role="alert">{problem}</div> : !clean ? <div className="reader-message reader-loading">Opening article…</div> : <article className="article-sheet" style={{ '--reading-size': String(scale) } as React.CSSProperties}>
        <header className="article-heading"><div className="article-source">{item.url ? new URL(item.url).hostname.replace(/^www\./, '') : 'Pensive sample'}</div><h1>{item.title}</h1>{item.byline && <p className="article-byline">{item.byline}</p>}</header>
        <div ref={content} className="article-body" onMouseUp={select} onKeyUp={select} onPointerMove={event => {
          const { clientX: x, clientY: y, buttons } = event;
          const mark = buttons ? undefined : marks.current.findLast(({ range }) => containsPoint(range.getClientRects(), x, y));
          events.onHighlightHover?.(mark ? { id: mark.id, x, y } : null);
        }} onPointerLeave={() => events.onHighlightHover?.(null)} onClick={event => {
          const link = (event.target as Element).closest('a[href]');
          if (link) { event.preventDefault(); openLink(link.getAttribute('href') ?? ''); }
        }} dangerouslySetInnerHTML={markup} />
      </article>}
    </div>;
}
