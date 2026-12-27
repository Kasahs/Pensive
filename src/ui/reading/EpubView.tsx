// Coordinates paged EPUB chapter surfaces, continuous scrolling and CFI-preserving layout changes.
import { memo, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import ePub, { EpubCFI, Rendition } from 'epubjs';
import type { Book, Contents } from 'epubjs';
import type { NavItem } from 'epubjs/types/navigation';
import type { Location } from 'epubjs/types/rendition';
import type Section from 'epubjs/types/section';
import type { ReadingLayout } from '../../shared/model.js';
import { documentPath, errorText, openLink } from '../api.js';
import { handleCommandShortcut } from '../commands.js';
import { listenForDismissal } from '../dismissal.js';
import { configureEpubContent, epubLink, epubLinkDestination } from './epubContent.js';
import { chapterWindow, type ChapterSurface } from './epubWindow.js';
import { readingScrollBehavior } from './motion.js';
import { pageTurn } from './navigation.js';
import type { ContentsEntry, PageTurn, ReadingViewProps } from './navigation.js';
import { containsPoint, nearby, selectionBox } from './selection.js';

type Chapter = ContentsEntry & { href: string };
type EpubNavigation = 'next' | 'previous' | 'jump' | 'reflow' | 'sidebar';
type EpubUpdate = (rendition: Rendition, open: (target: string) => Promise<void>) => void | Promise<void>;
type ScheduleUpdate = (navigation: EpubNavigation, update: EpubUpdate, failure?: string) => Promise<void>;
type TransitionPane = HTMLDivElement & { startViewTransition?: (options: StartViewTransitionOptions) => ViewTransition };

function chapterEntries(nodes: NavItem[], depth = 0, parent = ''): Chapter[] {
  return nodes.flatMap((node, index) => {
    const id = parent + ':' + index;
    return [{ id, title: node.label.trim() || 'Untitled section', href: node.href, depth }, ...chapterEntries(node.subitems ?? [], depth + 1, id)];
  });
}

function applyPalette(doc: Document) {
  const palette = getComputedStyle(window.document.documentElement);
  for (const token of ['ink', 'paper', 'accent-ink', 'mark']) {
    doc.documentElement.style.setProperty('--reader-' + token, palette.getPropertyValue('--' + token));
  }
}

function resizeToPane(rendition: Rendition, pane: HTMLDivElement, anchor?: string): boolean {
  const { clientWidth: width, clientHeight: height } = pane;
  if (!width || !height || (rendition.settings.width === width && rendition.settings.height === height)) return false;
  // epub.js forwards this optional CFI through its resize event to display().
  // Its bundled declaration only includes the first two arguments.
  const view = rendition as Rendition & { resize(width: number, height: number, cfi?: string): void };
  view.resize(width, height, anchor);
  return true;
}

async function displayTarget(rendition: Rendition, pane: HTMLDivElement | null, target?: string) {
  await rendition.display(target);
  const viewport = pane?.querySelector<HTMLElement>('.epub-container');
  if (!viewport || !target) return;
  const inset = parseFloat(getComputedStyle(viewport).scrollPaddingTop);
  if (!(inset > 0)) return;
  const section = rendition.book.spine.get(target);
  const frame = section && viewport.querySelector<HTMLIFrameElement>(`iframe[data-spine-index="${section.index}"]`);
  if (!frame) return;
  const fragment = target.split('#')[1];
  let destination = frame.getBoundingClientRect().top;
  if (target.startsWith('epubcfi(')) {
    try {
      const range = rendition.getRange(target);
      if (!range) return;
      destination += range.getBoundingClientRect().top;
    } catch { return; }
  } else if (fragment) {
    let id = fragment;
    try { id = decodeURIComponent(fragment); } catch { /* A literal percent sign can be part of an ID. */ }
    const node = frame.contentDocument?.getElementById(id) ?? frame.contentDocument?.getElementById(fragment);
    if (!node) return;
    destination += node.getBoundingClientRect().top;
  }
  const visibleTop = viewport.getBoundingClientRect().top + inset;
  if (destination < visibleTop) viewport.scrollBy({ top: destination - visibleTop, behavior: 'instant' });
}

export default memo(function EpubView(props: ReadingViewProps) {
  const { document, layout } = props;
  const [bytes, setBytes] = useState<ArrayBuffer>();
  const [problem, setProblem] = useState('');
  const location = useRef(document.position.cfi);
  const handledJump = useRef<number | undefined>(undefined);

  useEffect(() => {
    const abort = new AbortController();
    void fetch(documentPath(document.id), { signal: abort.signal }).then(response => {
      if (!response.ok) throw new Error('The EPUB is no longer available. Relink the original file.');
      return response.arrayBuffer();
    }).then(setBytes).catch(error => { if (!abort.signal.aborted) setProblem(errorText(error)); });
    return () => abort.abort();
  }, [document.id]);

  return <div className="epub-scroll">
    {bytes ? <EpubRendition key={layout === 'scroll' ? 'scrolling' : 'paged'} {...props} bytes={bytes} location={location} handledJump={handledJump} /> :
      problem ? <div className="reader-message" role="alert">{problem}</div> : <div className="reader-message reader-loading">Opening EPUB…</div>}
  </div>;
});

function EpubRendition({ bytes, location, handledJump, highlights, events, layout, sidebarWidth, scale, controls, onNavigation, navigationBlocked }: ReadingViewProps & {
  bytes: ArrayBuffer;
  location: RefObject<string | undefined>;
  handledJump: RefObject<number | undefined>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef<Rendition | undefined>(undefined);
  const scheduleUpdate = useRef<ScheduleUpdate | undefined>(undefined);
  const initialScale = useRef(scale);
  const activeLayout = useRef(layout);
  const previousSidebar = useRef(sidebarWidth);
  const sidebarAnchor = useRef<string | undefined>(undefined);
  const status = useRef({ events, layout, scale, navigationBlocked });
  const views = useRef<Rendition[]>([]);
  const marks = useRef(new Map<string, string>());
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState(false);
  const [bookPosition, setBookPosition] = useState(0);
  const [scrubPosition, setScrubPosition] = useState<number>();
  const scrubbing = useRef(false);
  const seekBook = useRef<(position: number) => void>(undefined);
  status.current = { events, layout, scale, navigationBlocked };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const abort = new AbortController();
    const book: Book = ePub(bytes);
    let renderer: Rendition | undefined;
    const surfaces: ChapterSurface[] = [];
    let paged: ReturnType<typeof chapterWindow> | undefined;
    let attached = false;
    let chapters: Chapter[] = [];
    let chosenChapter: Chapter | undefined;
    let lastSaved = location.current;
    let lastRelocated: string | undefined;
    let save: number | undefined;
    let putDown: number | undefined;
    let turnPending = false;
    let queuedTurn: PageTurn | undefined;
    let work = Promise.resolve();
    let transition: ViewTransition | undefined;
    let scrollingViewport: HTMLElement | undefined;
    let progressFrame = 0;
    let seekGeneration = 0;
    let seeking = false;
    const spine: Section[] = [];

    function sectionFrames() {
      return [...element!.querySelectorAll<HTMLIFrameElement>('iframe[data-spine-index]')];
    }

    function firstReadableFrame(viewport: HTMLElement) {
      const bounds = viewport.getBoundingClientRect();
      const inset = parseFloat(getComputedStyle(viewport).scrollPaddingTop) || 0;
      return sectionFrames().find(frame => frame.getBoundingClientRect().bottom > bounds.top + inset + 1 && frame.getBoundingClientRect().top < bounds.bottom);
    }

    function sectionScrollSpan(viewport: HTMLElement, bounds: DOMRect, index: number) {
      if (index < spine.length - 1) return bounds.height;
      // Include the scrollable clearance below the last section in the book's progress.
      const sectionTop = viewport.scrollTop + bounds.top - viewport.getBoundingClientRect().top;
      return Math.max(0, viewport.scrollHeight - viewport.clientHeight - sectionTop);
    }

    function updateBookPosition() {
      if (!scrollingViewport || seeking || !spine.length) return;
      const viewport = scrollingViewport.getBoundingClientRect();
      const frame = firstReadableFrame(scrollingViewport);
      if (!frame) return;
      const index = spine.findIndex(section => section.index === Number(frame.dataset.spineIndex));
      if (index < 0) return;
      const bounds = frame.getBoundingClientRect();
      const span = Math.max(1, sectionScrollSpan(scrollingViewport, bounds, index));
      const fraction = Math.max(0, Math.min(1, (viewport.top - bounds.top) / span));
      setBookPosition((index + fraction) / spine.length);
    }

    function updateBookPositionSoon() {
      cancelAnimationFrame(progressFrame);
      progressFrame = requestAnimationFrame(updateBookPosition);
    }

    function persistPosition() {
      save = undefined;
      if (lastRelocated && lastRelocated !== lastSaved) {
        lastSaved = lastRelocated;
        status.current.events.onPosition({ cfi: lastSaved });
      }
    }

    function chapterAt(href: string) {
      const file = href.split('#')[0];
      if (chosenChapter?.href.split('#')[0] === file) return chosenChapter;
      return chapters.find(chapter => chapter.href.split('#')[0] === file);
    }

    const schedule: ScheduleUpdate = (navigation, update, failure) => {
      if (navigation === 'jump') queuedTurn = undefined;
      // A reversal or a page command can cut the fade short. Wait for the
      // replacement iframe before releasing its previous paint.
      const running = transition;
      if (running?.types.has('epub-sidebar')) void running.ready.then(() => running.skipTransition(), () => {});
      work = work.then(async () => {
        const rendition = renderer;
        if (!rendition || abort.signal.aborted) return;
        const commit = async () => {
          if (abort.signal.aborted) return;
          if (navigation !== 'sidebar') sidebarAnchor.current = undefined;
          await update(rendition, target => paged ? paged.open(target) : displayTarget(rendition, element, target));
          // Resizing can enqueue a display. Let it finish and report its location before the next update.
          if (renderer !== rendition) return;
          await rendition.q.enqueue(() => undefined);
          if (!abort.signal.aborted && window.document.visibilityState === 'visible') {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          }
          if (!abort.signal.aborted && (navigation === 'reflow' || navigation === 'sidebar')) paged?.refresh(initialScale.current);
        };

        // Paged navigation swaps live surfaces. Only a layout change needs a snapshot.
        if (paged && navigation !== 'sidebar' && navigation !== 'reflow') {
          await commit();
          return;
        }
        // Capture the whole viewport for a sidebar change. The sheet has
        // already narrowed or widened, so a sheet snapshot would crop the old columns.
        const sidebar = navigation === 'sidebar';
        const pane = (sidebar ? element.parentElement : element) as TransitionPane | null;
        if (!pane?.startViewTransition || window.document.visibilityState !== 'visible') {
          await commit();
          return;
        }

        // Resize, continuous jumps and fixed-layout publications use the
        // original capture path. Only the sidebar dims the text.
        const fade = sidebar && window.document.documentElement.dataset.motion === 'full';
        transition = pane.startViewTransition({ types: [fade ? 'epub-sidebar' : 'epub-page-swap'], update: commit });
        // Reversing the drawer or leaving the document can skip the capture before ready.
        void transition.ready.catch(() => {});
        try { await transition.finished; }
        finally { transition = undefined; }
      }).catch(() => { if (!abort.signal.aborted && failure) status.current.events.onMissing(failure); });
      return work;
    };

    function turn(step: PageTurn) {
      if (!renderer || !element || abort.signal.aborted) return;
      if (turnPending) { queuedTurn = step; return; }
      const viewport = element.querySelector('.epub-container');
      const scrolling = status.current.layout === 'scroll' && viewport;
      const position = renderer.location;
      if (!scrolling && (step < 0 ? position?.atStart : position?.atEnd)) return;
      status.current.events.onSelection(null);
      element.querySelectorAll('iframe').forEach(frame => frame.contentWindow?.getSelection()?.removeAllRanges());
      if (scrolling) {
        const padding = getComputedStyle(scrolling);
        const clearance = (parseFloat(padding.scrollPaddingTop) || 0) + (parseFloat(padding.scrollPaddingBottom) || 0);
        scrolling.scrollBy({ top: step * Math.max(100, scrolling.clientHeight - clearance - 42), behavior: readingScrollBehavior() });
        return;
      }
      turnPending = true;
      void schedule(step < 0 ? 'previous' : 'next', rendition => {
        if (paged) return paged.turn(step);
        return step < 0 ? rendition.prev() : rendition.next();
      }, 'Reader could not turn this EPUB page.')
        .finally(() => {
          turnPending = false;
          const next = queuedTurn;
          queuedTurn = undefined;
          if (next && !status.current.navigationBlocked) turn(next);
        });
    }

    void book.opened.then(async () => {
      const manifest = await book.loaded.manifest;
      if (abort.signal.aborted) { book.destroy(); return; }
      configureEpubContent(book, manifest);
      book.spine.each((section: Section) => { if (section.linear) spine.push(section); });
      if (!spine.length) book.spine.each((section: Section) => spine.push(section));
      const initial = location.current;
      if (abort.signal.aborted) { book.destroy(); return; }
      const firstLayout = status.current.layout;
      const scrolling = firstLayout === 'scroll';
      const windowed = !scrolling && book.packaging.metadata.layout !== 'pre-paginated' &&
        (book as Book & { displayOptions?: { fixedLayout?: string } }).displayOptions?.fixedLayout !== 'true';
      activeLayout.current = firstLayout;
      initialScale.current = status.current.scale;

      function configure(rendition: Rendition) {
        rendition.themes.default({
          body: {
            'font-family': 'Georgia, serif !important', color: 'var(--reader-ink, #25241f) !important',
            'line-height': '1.65 !important', 'background-color': 'var(--reader-paper, #fffdf8) !important',
          },
          'a[*|href]': {
            color: 'var(--reader-accent-ink, #204d38) !important',
            'text-decoration-line': 'underline !important', 'text-underline-offset': '.15em',
          },
          'a[*|href]:focus-visible': { outline: '2px solid var(--reader-accent-ink, #204d38)', 'outline-offset': '2px' },
          '::selection': { background: 'var(--reader-mark, #f1d382) !important' },
        });
        rendition.themes.fontSize(`${Math.round(initialScale.current * 112)}%`);
        rendition.hooks.content.register((contents: Contents) => {
          applyPalette(contents.document);
          const frame = contents.window.frameElement;
          if (frame instanceof HTMLIFrameElement) frame.dataset.spineIndex = String(contents.sectionIndex);
          listenForDismissal(contents.document, frame);
          contents.document.addEventListener('pointermove', event => {
            if (!frame || event.buttons) { status.current.events.onHighlightHover?.(null); return; }
            const origin = frame.getBoundingClientRect();
            const x = origin.left + event.clientX;
            const y = origin.top + event.clientY;
            const marks = frame.parentElement?.querySelectorAll<SVGGElement>('.reader-epub-highlight');
            const mark = marks && Array.from(marks).findLast(item => Array.from(item.children).some(rect => containsPoint(rect.getClientRects(), x, y)));
            status.current.events.onHighlightHover?.(mark?.dataset.id ? { id: mark.dataset.id, x, y } : null);
          });
          contents.document.documentElement.addEventListener('pointerleave', () => status.current.events.onHighlightHover?.(null));
          function followLink(event: MouseEvent) {
            if (event.type === 'auxclick' && event.button !== 1) return;
            const target = (event.target as Element | null)?.closest?.('a');
            const address = target?.getAttribute('href') ?? target?.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
            if (address === undefined || address === null) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const link = epubLink(book, contents.sectionIndex, address);
            if (!link) { status.current.events.onMissing('This EPUB link is unavailable.'); return; }
            if (link instanceof URL) { openLink(link.href); return; }
            status.current.events.onSelection(null);
            void schedule('jump', async (_, open) => {
              chosenChapter = undefined;
              await open(await epubLinkDestination(book, link));
            }, 'This EPUB link’s destination is unavailable.');
          }
          contents.document.addEventListener('click', followLink, true);
          contents.document.addEventListener('auxclick', followLink, true);
          contents.document.addEventListener('keydown', event => {
            if (renderer !== rendition) return;
            if (handleCommandShortcut(event, status.current.events.onCommand)) return;
            if (status.current.navigationBlocked) return;
            const step = pageTurn(event, status.current.layout);
            if (step) { event.preventDefault(); turn(step); }
          });
        });
        rendition.on('selected', (cfi: string, contents: Contents) => {
          if (renderer !== rendition) return;
          const selected = contents.window.getSelection();
          const quote = selected?.toString().trim();
          if (!selected || !selected.rangeCount || !quote) return;
          const range = selected.getRangeAt(0);
          const chapter = chapterAt(rendition.location?.start?.href ?? '')?.title ?? 'EPUB passage';
          status.current.events.onSelection(selectionBox(range, { anchor: { kind: 'epub', cfi }, quote, location: chapter, ...nearby(contents.document.body, range) }, contents.window.frameElement ?? undefined));
        });
        rendition.on('relocated', (position: Location) => {
          if (renderer === rendition) relocated(rendition, position);
        });
      }

      function relocated(rendition: Rendition, position: Location) {
        if (abort.signal.aborted || !position.start?.cfi) return;
        const { start, end, atStart, atEnd } = position;
        const viewport = status.current.layout === 'scroll' ? element!.querySelector<HTMLElement>('.epub-container') : null;
        let { cfi, href, displayed: chapterPage } = start;
        // A sliver of the previous chapter behind the header is outside the reading area.
        const frame = viewport && firstReadableFrame(viewport);
        if (viewport && frame && Number(frame.dataset.spineIndex) !== start.index) {
          const section = book.spine.get(Number(frame.dataset.spineIndex));
          const body = frame.contentDocument?.body;
          const first = body?.firstElementChild ?? body;
          if (section && first) {
            cfi = section.cfiFromElement(first);
            href = section.href;
            chapterPage = { page: 1, total: Math.max(1, Math.ceil(frame.clientHeight / viewport.clientHeight)) };
          }
        }
        // Pagination rounds a target down to the start of a spread. Saving that
        // earlier word on every toggle would walk the reader backwards through
        // the book. Keep the original anchor only while it is still on screen.
        const anchor = sidebarAnchor.current;
        if (anchor && end?.cfi && rendition.epubcfi.compare(start.cfi, anchor) <= 0 && rendition.epubcfi.compare(anchor, end.cfi) <= 0) {
          cfi = anchor;
        } else sidebarAnchor.current = undefined;
        lastRelocated = cfi;
        location.current = cfi;
        const chapter = chapterAt(href);
        if (chosenChapter && chosenChapter !== chapter) chosenChapter = undefined;
        const page = status.current.layout === 'spread' && start.href === end.href && end.displayed.page > chapterPage.page
          ? chapterPage.page + '–' + end.displayed.page : String(chapterPage.page);
        const readingPosition = chapterPage.total > 1 ? page + ' / ' + chapterPage.total : '';
        const top = viewport?.scrollTop ?? 0;
        const bottom = viewport ? viewport.scrollHeight - viewport.clientHeight - top : 0;
        onNavigation({
          label: [chapter?.title, readingPosition].filter(Boolean).join(' · ') || 'EPUB',
          previous: !atStart || top > 2, next: !atEnd || bottom > 2,
          contents: chapters, current: chapter?.id,
        });
        updateBookPositionSoon();
        if (lastSaved === cfi) return;
        clearTimeout(save);
        save = window.setTimeout(persistPosition, 170);
      }

      const stages = Array.from({ length: windowed ? 3 : 1 }, (_, index) => {
        const host = window.document.createElement('div');
        host.className = 'epub-stage';
        host.inert = index !== 0;
        element.append(host);
        // Each Rendition registers the same publication metadata hook. Keep
        // one copy on the shared spine while retaining all per-view hooks.
        const hooks = book.spine.hooks.content;
        const before = hooks.list().length;
        const view = new Rendition(book, {
          width: element.clientWidth, height: element.clientHeight, resizeOnOrientationChange: false,
          manager: scrolling ? 'continuous' : 'default', flow: scrolling ? 'scrolled-continuous' : 'paginated',
          spread: firstLayout === 'spread' ? 'both' : 'none', minSpreadWidth: 1, allowScriptedContent: false,
        });
        if (index) for (const hook of hooks.list().slice(before)) hooks.deregister(hook);
        configure(view);
        surfaces.push({ view, host, scale: initialScale.current });
        return view.attachTo(host);
      });
      const rendition = surfaces[0].view;
      views.current = surfaces.map(slot => slot.view);
      current.current = renderer = rendition;
      await Promise.all(stages);
      attached = true;
      if (abort.signal.aborted) { await destroy(); return; }
      for (const { view } of surfaces) view.spread(firstLayout === 'spread' ? 'both' : 'none', 1);
      if (windowed) paged = chapterWindow(book, surfaces, abort.signal, view => {
        current.current = renderer = view;
        relocated(view, view.location);
      });

      const navigation = await book.loaded.navigation;
      if (abort.signal.aborted) return;
      chapters = chapterEntries(navigation.toc);
      if (!chapters.length) {
        book.spine.each((section: Section) => {
          if (section.linear) chapters.push({ id: String(section.index), title: 'Section ' + (chapters.length + 1), href: section.href, depth: 0 });
        });
      }
      try {
        if (paged && initial) await book.spine.get(initial).load(book.load.bind(book));
        await rendition.display(initial);
      } catch {
        await rendition.display();
      }
      await rendition.q.enqueue(() => undefined);
      if (abort.signal.aborted) return;
      paged?.refresh(initialScale.current);
      scheduleUpdate.current = schedule;
      if (scrolling) {
        scrollingViewport = element.querySelector<HTMLElement>('.epub-container') ?? undefined;
        scrollingViewport?.addEventListener('scroll', updateBookPositionSoon, { passive: true });
        updateBookPositionSoon();
        seekBook.current = value => {
          if (!spine.length || !scrollingViewport) return;
          const generation = ++seekGeneration;
          seeking = true;
          setBookPosition(value);
          const position = value * spine.length;
          const index = Math.min(spine.length - 1, Math.floor(position));
          const section = spine[index];
          void schedule('jump', async view => {
            await view.display(section.href);
            const viewport = scrollingViewport;
            const frame = sectionFrames().find(item => Number(item.dataset.spineIndex) === section.index);
            if (!viewport || !frame) return;
            const bounds = frame.getBoundingClientRect();
            const span = sectionScrollSpan(viewport, bounds, index);
            const top = viewport.scrollTop + bounds.top - viewport.getBoundingClientRect().top + (position - index) * span;
            viewport.scrollTo({ top: value === 0 ? 0 : top, behavior: 'instant' });
          }, 'Reader could not seek to this EPUB position.').finally(() => {
            if (generation !== seekGeneration || abort.signal.aborted) return;
            seeking = false;
            updateBookPositionSoon();
          });
        };
      }
      controls.current = {
        turn,
        goTo(id) {
          const chapter = chapters.find(entry => entry.id === id);
          if (!chapter) return;
          void schedule('jump', (_, open) => {
            chosenChapter = chapter;
            return open(chapter.href);
          }, 'This EPUB chapter is unavailable.');
        },
      };
      setReady(true);
    }).catch(error => { if (!abort.signal.aborted) setProblem(errorText(error)); });

    async function destroy() {
      await work;
      await paged?.stop();
      for (const { view, host } of surfaces) {
        view.destroy();
        host.remove();
      }
      book.destroy();
    }

    const palette = new MutationObserver(() => {
      for (const frame of element.querySelectorAll('iframe')) if (frame.contentDocument) applyPalette(frame.contentDocument);
    });
    palette.observe(window.document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // The sidebar reflows with the layout below. Debounce live window resizing
    // and catch a size change that happened while the book was opening.
    const resize = new ResizeObserver(() => {
      clearTimeout(putDown);
      putDown = window.setTimeout(() => {
        if (!renderer?.location || (renderer.settings.width === element.clientWidth && renderer.settings.height === element.clientHeight)) return;
        void schedule('reflow', view => { resizeToPane(view, element); });
      }, 260);
    });
    resize.observe(element);

    return () => {
      abort.abort();
      transition?.skipTransition();
      resize.disconnect();
      scrollingViewport?.removeEventListener('scroll', updateBookPositionSoon);
      cancelAnimationFrame(progressFrame);
      seekBook.current = undefined;
      palette.disconnect();
      clearTimeout(putDown);
      clearTimeout(save);
      persistPosition();
      controls.current = null;
      scheduleUpdate.current = undefined;
      current.current = undefined;
      marks.current.clear();
      views.current = [];
      if (attached) void destroy();
    };
  }, [bytes, controls, location, onNavigation]);

  useEffect(() => {
    const element = host.current;
    if (!ready || !element) return;
    const sidebar = previousSidebar.current !== sidebarWidth;
    previousSidebar.current = sidebarWidth;
    const needsLayout = activeLayout.current !== layout || initialScale.current !== scale;
    if (!needsLayout && (!sidebar || current.current?.settings.width === element.clientWidth)) return;
    void scheduleUpdate.current?.(sidebar ? 'sidebar' : 'reflow', async rendition => {
      if (activeLayout.current !== layout) {
        activeLayout.current = layout;
        rendition.spread(layout === 'spread' ? 'both' : 'none', 1);
      }
      if (initialScale.current !== scale) {
        initialScale.current = scale;
        rendition.themes.fontSize(`${Math.round(scale * 112)}%`);
      }
      // Resizing already redisplays the reported CFI. Only request one redraw.
      if (sidebar && layout !== 'scroll') sidebarAnchor.current ??= rendition.location?.start?.cfi;
      if (resizeToPane(rendition, element, sidebarAnchor.current) || !needsLayout || layout === 'scroll') return;
      rendition.clear();
      await rendition.display(location.current);
    });
  }, [layout, location, ready, scale, sidebarWidth]);

  useEffect(() => {
    if (!ready) return;
    const needed = new Set(highlights.flatMap(mark => mark.anchor.kind === 'epub' ? [mark.id] : []));
    for (const [id, cfi] of marks.current) if (!needed.has(id)) {
      for (const view of views.current) view.annotations.remove(cfi, 'highlight');
      marks.current.delete(id);
    }
    for (const mark of highlights) if (mark.anchor.kind === 'epub' && !marks.current.has(mark.id)) {
      const { cfi } = mark.anchor;
      try {
        for (const view of views.current) view.annotations.highlight(cfi, { id: mark.id }, () => status.current.events.onHighlight(mark.id), 'reader-epub-highlight', { fill: '#e4ac40', 'fill-opacity': '0.32', 'mix-blend-mode': 'multiply' });
        marks.current.set(mark.id, cfi);
      } catch {
        status.current.events.onMissing('Reader could not render a saved EPUB highlight.');
      }
    }
  }, [highlights, ready]);

  useEffect(() => {
    const jump = events.jump;
    const anchor = jump?.highlight.anchor;
    if (!ready || !jump || handledJump.current === jump.request || anchor?.kind !== 'epub') return;
    handledJump.current = jump.request;
    void scheduleUpdate.current?.('jump', async (_, open) => {
      const point = new EpubCFI(anchor.cfi);
      point.collapse(true);
      await open(point.toString());
    }, 'Reader could not locate this EPUB passage.');
  }, [events.jump, handledJump, ready]);

  return <>
    {problem && <div className="reader-message" role="alert">{problem}</div>}
    {!ready && !problem && <div className="reader-message reader-loading">Opening EPUB…</div>}
    <div className="epub-sheet" ref={host} aria-busy={!ready && !problem} />
    {ready && layout === 'scroll' && <input className="epub-position-rail" type="range" min={0} max={1} step={0.001} value={scrubPosition ?? bookPosition}
      aria-label="Book position" aria-valuetext={`${Math.round((scrubPosition ?? bookPosition) * 100)}% through the book`}
      onPointerDown={() => { scrubbing.current = true; setScrubPosition(bookPosition); }}
      onChange={event => {
        const value = event.target.valueAsNumber;
        if (scrubbing.current) setScrubPosition(value);
        else seekBook.current?.(value);
      }}
      onPointerUp={event => { scrubbing.current = false; seekBook.current?.(event.currentTarget.valueAsNumber); setScrubPosition(undefined); }}
      onPointerCancel={() => { scrubbing.current = false; setScrubPosition(undefined); }} />}
  </>;
}
