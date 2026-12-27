// Renders visible PDF pages, keeping text selection, links and annotations independent of colour changes.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { getDocument, GlobalWorkerOptions, TextLayer } from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { Highlight, PdfRange, ReadingLayout } from '../../shared/model.js';
import { documentPath, errorText, openLink, webLink } from '../api.js';
import { pdfColours } from '../theme/pdf.js';
import { isBrightPaper } from '../theme/documents.js';
import { readingScrollBehavior } from './motion.js';
import type { ContentsEntry, ReadingViewProps } from './navigation.js';
import { pdfDestinationPage, renderPdfLinks, resolvePdfDestination } from './pdfLinks.js';
import type { PdfDestination, PdfLinkActions, PdfLocation, PdfOutline } from './pdfLinks.js';
import { containsPoint, nearby, offsets, selectionBox } from './selection.js';

GlobalWorkerOptions.workerSrc = workerUrl;

const limit = (p: number) => Math.max(0, Math.min(1, p));
const defaultAspect = 612 / 792;
const topInset = 65;
type PdfChapter = ContentsEntry & ({ destination: PdfDestination; page?: number } | { url: string });
type PdfTarget = PdfLocation & { animate?: boolean };

function outlineEntries(nodes: PdfOutline, depth = 0, parent = ''): PdfChapter[] {
  return nodes.flatMap((node, index) => {
    const id = parent + ':' + index;
    const children = outlineEntries(node.items, depth + 1, id);
    const title = node.title.trim() || 'Untitled section';
    const url = node.url && webLink(node.url)?.href;
    if (url) return [{ id, depth, title, url }, ...children];
    const first = children[0];
    const destination = node.dest ?? (first && 'destination' in first ? first.destination : undefined);
    return destination ? [{ id, depth, title, destination }, ...children] : children;
  });
}

function placePage(viewport: HTMLElement, target: PdfTarget, layout: ReadingLayout): boolean {
  const page = viewport.querySelector<HTMLElement>(`[data-page="${target.page}"]`);
  if (!page || page.closest('[inert]')) return false;
  const pane = viewport.getBoundingClientRect();
  const bounds = page.getBoundingClientRect();
  const top = layout !== 'scroll' && target.y === undefined ? 0 :
    viewport.scrollTop + bounds.top - pane.top - topInset + (target.y ?? 0) * bounds.height;
  const left = target.x === undefined ? undefined : viewport.scrollLeft + bounds.left - pane.left - 20 + target.x * bounds.width;
  viewport.scrollTo({ top, left, behavior: target.animate && layout === 'scroll' ? readingScrollBehavior() : 'instant' });
  return true;
}

function currentLocation(viewport: HTMLElement | null, page: number): PdfLocation {
  const surface = viewport?.querySelector<HTMLElement>(`[data-page="${page}"]`);
  if (!viewport || !surface) return { page };
  const pane = viewport.getBoundingClientRect();
  const bounds = surface.getBoundingClientRect();
  return {
    page,
    x: viewport.scrollLeft ? limit((pane.left + 20 - bounds.left) / bounds.width) : 0,
    y: limit((pane.top + topInset - bounds.top) / bounds.height),
  };
}

export default memo(function PdfView({ document, colours, highlights, events, layout, scale, controls, onNavigation }: ReadingViewProps) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [problem, setProblem] = useState('');
  const [outline, setOutline] = useState<PdfChapter[]>([]);
  const [section, setSection] = useState<string>();
  const [aspect, setAspect] = useState(defaultAspect);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [page, setPage] = useState(document.position.page ?? 1);
  const [visible, setVisible] = useState(() => new Set([document.position.page ?? 1]));
  const scroll = useRef<HTMLDivElement>(null);
  const saved = useRef(document.position.page ?? 1);
  const pending = useRef<PdfTarget | undefined>(undefined);
  const placedLayout = useRef<ReadingLayout | undefined>(undefined);
  const requestedScroll = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const selectionPages = useRef(new Set<number>());
  const handledJump = useRef<number | undefined>(undefined);
  const navigationRequest = useRef(0);
  const linkHistory = useRef<{ back: PdfLocation[]; forward: PdfLocation[] }>({ back: [], forward: [] });
  const handlers = useRef(events);
  handlers.current = events;
  const count = pdf?.numPages ?? 0;
  const stride = layout === 'spread' ? 2 : 1;
  const first = Math.floor((page - 1) / stride) * stride + 1;
  const last = Math.min(count, first + stride - 1);
  const maxWidth = Math.max(150, Math.floor(Math.min((size.width - (stride === 2 ? 76 : 50)) / stride, layout === 'scroll' ? 790 : 1020)));
  const maxHeight = layout === 'scroll' ? Infinity : Math.max(120, size.height - 122);
  const allPages = useMemo(() => Array.from({ length: count }, (_, index) => index + 1), [count]);

  useEffect(() => {
    const task = getDocument({
      url: documentPath(document.id), rangeChunkSize: 65536, disableAutoFetch: true, disableStream: true,
      enableXfa: false, cMapUrl: '/pdf/cmaps/', cMapPacked: true,
      standardFontDataUrl: '/pdf/standard_fonts/', wasmUrl: '/pdf/wasm/',
    });
    let alive = true;
    void task.promise.then(async loaded => {
      const first = await loaded.getPage(1);
      if (!alive) return;
      const viewport = first.getViewport({ scale: 1 });
      setAspect(viewport.width / viewport.height);
      saved.current = Math.min(saved.current, loaded.numPages);
      setPage(saved.current);
      setPdf(loaded);
      void loaded.getOutline().then(async nodes => {
        if (!alive || !nodes) return;
        const chapters = outlineEntries(nodes);
        setOutline(chapters);
        const located = await Promise.all(chapters.map(async chapter => {
          if ('url' in chapter) return chapter;
          const page = await pdfDestinationPage(loaded, chapter.destination).catch(() => undefined);
          return { ...chapter, page };
        }));
        if (alive) setOutline(located);
      }).catch(() => undefined);
    }).catch(error => { if (alive) setProblem(errorText(error)); });
    return () => {
      alive = false;
      navigationRequest.current++;
      if (timer.current !== undefined) {
        clearTimeout(timer.current);
        timer.current = undefined;
        handlers.current.onPosition({ page: saved.current });
      }
      void task.destroy().catch(() => undefined);
    };
  }, [document.id]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!viewport) return;
    const update = () => setSize({ width: viewport.clientWidth, height: viewport.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const root = scroll.current;
    if (!root || !pdf || layout !== 'scroll') return;
    const visiblePages = new Set<number>();
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const number = Number((entry.target as HTMLElement).dataset.page);
        if (entry.isIntersecting) visiblePages.add(number);
        else visiblePages.delete(number);
      }
      setVisible(new Set(visiblePages));
    }, { root, rootMargin: '850px 0px' });
    for (const el of root.querySelectorAll('[data-page]')) observer.observe(el);
    return () => observer.disconnect();
  }, [layout, pdf]);

  useLayoutEffect(() => {
    const viewport = scroll.current;
    if (!pdf || !viewport) return;
    const changedLayout = placedLayout.current !== layout;
    placedLayout.current = layout;
    const target = pending.current ?? (changedLayout ? { page: saved.current } : undefined);
    if (!target || !placePage(viewport, target, layout)) return;
    pending.current = undefined;
  }, [page, pdf, layout]);

  const go = useCallback((location: PdfLocation) => {
    if (!pdf || !scroll.current) return;
    const bounded = Math.max(1, Math.min(pdf.numPages, Math.round(location.page) || 1));
    const target: PdfTarget = { ...location, page: bounded, animate: true };
    clearTimeout(timer.current);
    timer.current = undefined;
    if (layout === 'scroll') {
      const viewport = scroll.current;
      const before = viewport.scrollTop;
      requestedScroll.current = placePage(viewport, target, layout) &&
        (readingScrollBehavior() === 'smooth' || viewport.scrollTop !== before);
    } else if (Math.floor((bounded - 1) / stride) === Math.floor((saved.current - 1) / stride)) {
      placePage(scroll.current, target, layout);
    } else {
      pending.current = target;
    }
    saved.current = bounded;
    setPage(bounded);
    handlers.current.onPosition({ page: bounded });
  }, [layout, pdf, stride]);

  const followDestination = useCallback((destination: PdfDestination, chapter?: string) => {
    if (!pdf) return;
    const request = ++navigationRequest.current;
    void resolvePdfDestination(pdf, destination).then(location => {
      if (request !== navigationRequest.current) return;
      linkHistory.current.back.push(currentLocation(scroll.current, saved.current));
      linkHistory.current.forward.length = 0;
      window.getSelection()?.removeAllRanges();
      handlers.current.onSelection(null);
      setSection(chapter);
      go(location);
    }).catch(() => {
      if (request === navigationRequest.current) handlers.current.onMissing('This PDF link’s destination is unavailable.');
    });
  }, [go, pdf]);

  const linkActions = useMemo<PdfLinkActions>(() => ({
    destination: followDestination,
    pageAction(action) {
      if (!pdf) return;
      navigationRequest.current++;
      setSection(undefined);
      const position = currentLocation(scroll.current, saved.current);
      const history = linkHistory.current;
      if (action === 'GoBack' || action === 'GoForward') {
        const back = action === 'GoBack';
        const destination = (back ? history.back : history.forward).pop();
        if (!destination) return;
        (back ? history.forward : history.back).push(position);
        go(destination);
        return;
      }
      const page = { NextPage: position.page + 1, PrevPage: position.page - 1, FirstPage: 1, LastPage: pdf.numPages }[action];
      if (page !== position.page && page >= 1 && page <= pdf.numPages) {
        history.back.push(position);
        history.forward.length = 0;
        go({ page });
      }
    },
  }), [followDestination, go, pdf]);

  useEffect(() => {
    if (!pdf) return;
    controls.current = {
      turn: step => {
        const current = saved.current;
        const startOfSpread = Math.floor((current - 1) / stride) * stride + 1;
        const target = startOfSpread + step * stride;
        if (target < 1 || target > pdf.numPages) return;
        navigationRequest.current++;
        setSection(undefined);
        window.getSelection()?.removeAllRanges();
        go({ page: target });
      },
      goTo: id => {
        const entry = outline.find(item => item.id === id);
        if (!entry) return;
        if ('url' in entry) openLink(entry.url);
        else followDestination(entry.destination, id);
      },
      openPage: number => {
        navigationRequest.current++;
        setSection(undefined);
        go({ page: number });
      },
    };
    return () => { controls.current = null; };
  }, [controls, followDestination, go, outline, pdf, stride]);

  useEffect(() => {
    const jump = events.jump;
    const anchor = jump?.highlight.anchor;
    if (!pdf || !jump || jump.request === handledJump.current || anchor?.kind !== 'pdf') return;
    handledJump.current = jump.request;
    navigationRequest.current++;
    setSection(undefined);
    const target = anchor.pages[0];
    if (target.page > pdf.numPages) { handlers.current.onMissing('This page is unavailable. The saved highlight is still in the panel.'); return; }
    go({ page: target.page, y: target.rectangles[0]?.y });
  }, [events.jump, go, pdf]);

  const currentSection = useMemo(() => {
    if (section) return section;
    let current: string | undefined;
    let nearest = 0;
    for (const chapter of outline) if ('destination' in chapter && chapter.page !== undefined && chapter.page <= page && chapter.page >= nearest) {
      nearest = chapter.page;
      current = chapter.id;
    }
    return current;
  }, [outline, page, section]);

  useEffect(() => {
    if (!count) return;
    onNavigation({
      label: `Page ${page} of ${count}`, pages: { current: page, count, first, last },
      previous: first > 1, next: last < count, current: currentSection, contents: outline,
    });
  }, [count, currentSection, first, last, onNavigation, outline, page]);

  function handleScroll() {
    const el = scroll.current;
    if (layout !== 'scroll' || requestedScroll.current || !el || !visible.size) return;
    const top = el.getBoundingClientRect().top + topInset + 2;
    const now = [...visible].sort((a, b) => a - b).find(number => (el.querySelector(`[data-page="${number}"]`)?.getBoundingClientRect().bottom ?? 0) > top);
    if (now && now !== saved.current) {
      saved.current = now;
      setPage(now);
      setSection(undefined);
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        timer.current = undefined;
        handlers.current.onPosition({ page: saved.current });
      }, 200);
    }
  }

  function select() {
    const selection = window.getSelection();
    if (!selection || !selection.rangeCount || selection.isCollapsed || !scroll.current) {
      selectionPages.current.clear();
      events.onSelection(null);
      return;
    }
    const range = selection.getRangeAt(0);
    const quote = selection.toString().trim();
    if (!quote || !scroll.current.contains(range.startContainer) || !scroll.current.contains(range.endContainer)) return;
    const pages: PdfRange[] = [];
    const roots: HTMLDivElement[] = [];
    const rects = [...range.getClientRects()];
    for (const element of scroll.current.querySelectorAll<HTMLDivElement>('.pdf-text-layer')) {
      if (!range.intersectsNode(element)) continue;
      const box = element.getBoundingClientRect();
      const rectangles = rects.filter(rect => rect.width > 1 && rect.height > 1 && rect.top >= box.top - 2 && rect.bottom <= box.bottom + 2 && rect.left < box.right && rect.right > box.left)
        .map(rect => ({ x: limit((rect.left - box.left) / box.width), y: limit((rect.top - box.top) / box.height), width: limit(rect.width / box.width), height: limit(rect.height / box.height) }));
      if (!rectangles.length) continue;
      pages.push({ page: Number(element.closest<HTMLElement>('[data-page]')!.dataset.page), ...offsets(element, range), rectangles });
      roots.push(element);
    }
    if (!pages.length) return;
    if (pages.length > 20) { events.onMissing('Select up to 20 nearby pages at a time.'); return; }
    selectionPages.current = new Set(pages.map(part => part.page));
    const first = pages[0].page;
    const last = pages.at(-1)!.page;
    const location = first === last ? `Page ${first}` : `Pages ${first}–${last}`;
    events.onSelection(selectionBox(range, {
      location, quote, anchor: { kind: 'pdf', pages },
      before: nearby(roots[0], range).before, after: nearby(roots.at(-1)!, range).after,
    }));
  }

  function renderPage(number: number, active: boolean) {
    return <PdfPage key={number} colours={colours} pdf={pdf!} page={number} maxWidth={maxWidth} maxHeight={maxHeight} scale={scale}
      initialAspect={aspect} active={active} highlights={highlights} onHighlight={events.onHighlight} linkActions={linkActions} />;
  }

  return <div className="reading-scroll pdf-scroll" ref={scroll} onScroll={handleScroll}
    onScrollEnd={() => { requestedScroll.current = false; }} onWheel={() => { requestedScroll.current = false; }}
    onPointerDown={() => { requestedScroll.current = false; events.onHighlightHover?.(null); }}
    onPointerMove={event => {
      const { clientX: x, clientY: y, buttons } = event;
      const page = (event.target as Element).closest('.pdf-page');
      const mark = buttons || !page ? undefined : Array.from(page.querySelectorAll<HTMLElement>('[data-highlight-id]'))
        .findLast(element => containsPoint(element.getClientRects(), x, y));
      events.onHighlightHover?.(mark?.dataset.highlightId ? { id: mark.dataset.highlightId, x, y } : null);
    }} onPointerLeave={() => events.onHighlightHover?.(null)} onMouseUp={select} onKeyUp={select}>
    {problem ? <div className="reader-message" role="alert">{problem}</div> : !pdf ? <div className="reader-message reader-loading">Opening PDF…</div> :
      layout === 'scroll' ? <div className="pdf-pages">{allPages.map(number => renderPage(number, visible.has(number) || selectionPages.current.has(number)))}</div> :
        <div className="pdf-spreads">{/* Pre-render neighbours so a finished page can replace the current one directly. */}
          {[first - stride, first, first + stride].filter(start => start >= 1 && start <= count).map(start => (
          <div className={start === first ? 'pdf-pages pdf-spread-current' : 'pdf-pages pdf-spread-buffer'} key={start} inert={start !== first} aria-hidden={start !== first}>
            {allPages.slice(start - 1, start - 1 + stride).map(number => renderPage(number, true))}
          </div>
        ))}</div>}
  </div>;
});

const PdfPage = memo(function PdfPage({ pdf, page, colours, maxWidth, maxHeight, scale, initialAspect, active, highlights, onHighlight, linkActions }: {
  colours: ReadingViewProps['colours'];
  pdf: PDFDocumentProxy; page: number; maxWidth: number; maxHeight: number; scale: number;
  initialAspect: number; active: boolean; highlights: Highlight[]; onHighlight(id: string): void; linkActions: PdfLinkActions;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const links = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(initialAspect);
  const width = Math.floor(Math.min(maxWidth, maxHeight * aspect) * scale);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!active || !canvas.current) return;
    const abort = new AbortController();
    let rendering: ReturnType<PDFPageProxy['render']> | undefined;
    const node = canvas.current;
    setError('');
    void pdf.getPage(page).then(async data => {
      if (abort.signal.aborted) return;
      const natural = data.getViewport({ scale: 1 });
      const viewport = data.getViewport({ scale: width / natural.width });
      const density = Math.min(2, devicePixelRatio || 1);
      setAspect(natural.width / natural.height);
      // A failed optional inspection must never prevent opening the original.
      const paint = await pdfColours(data, node, colours).catch(() => ({ scan: false }));
      if (abort.signal.aborted) return;
      node.width = Math.ceil(viewport.width * density);
      node.height = Math.ceil(viewport.height * density);
      node.style.removeProperty('filter');
      rendering = data.render({ canvas: node, viewport, ...paint, transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0] });
      await rendering.promise;
      if (!abort.signal.aborted && colours.dimImages && paint.scan && isBrightPaper(node)) node.style.filter = 'brightness(.72)';
    }).catch(problem => { if (!abort.signal.aborted) setError(errorText(problem)); });
    return () => { abort.abort(); rendering?.cancel(); };
  }, [pdf, page, width, active, colours]);

  useEffect(() => {
    if (!active || !text.current || !links.current) return;
    const abort = new AbortController();
    let textLayer: TextLayer | undefined;
    const layer = text.current;
    const linkLayer = links.current;
    linkLayer.replaceChildren();
    void pdf.getPage(page).then(async data => {
      if (abort.signal.aborted) return;
      const viewport = data.getViewport({ scale: width / data.getViewport({ scale: 1 }).width });
      layer.style.setProperty('--total-scale-factor', String(viewport.scale));
      layer.replaceChildren();
      textLayer = new TextLayer({ textContentSource: data.streamTextContent(), container: layer, viewport });
      void renderPdfLinks(linkLayer, data, viewport, linkActions, abort.signal).catch(() => undefined);
      await textLayer.render();
    }).catch(problem => { if (!abort.signal.aborted) setError(errorText(problem)); });
    return () => { abort.abort(); textLayer?.cancel(); };
  }, [pdf, page, width, active, linkActions]);

  const places = highlights.flatMap(mark => mark.anchor.kind === 'pdf' ? mark.anchor.pages.filter(range => range.page === page).flatMap(range => range.rectangles.map((rect, index) => ({ rect, index, id: mark.id }))) : []);
  return <section className="pdf-page" data-page={page} style={{ width, aspectRatio: aspect }} aria-label={`PDF page ${page}`}>
    {active && <><canvas ref={canvas} className="pdf-canvas" /><div ref={text} className="textLayer pdf-text-layer" /><div ref={links} className="pdf-link-layer" />{error && <p className="pdf-failure">{error}</p>}</>}
    {active && places.map(({ rect, index, id }) => <button key={`${id}-${index}`} className="pdf-mark" tabIndex={-1} data-highlight-id={id} title="Saved highlight" onClick={() => onHighlight(id)} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.width * 100}%`, height: `${rect.height * 100}%` } as CSSProperties} />)}
  </section>;
});
