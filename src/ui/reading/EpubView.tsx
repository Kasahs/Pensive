// Renders EPUB pages and restores saved passages against the publisher's document structure.
import { memo, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import ePub from 'epubjs';
import type { Book, Contents, Rendition } from 'epubjs';
import type { NavItem } from 'epubjs/types/navigation';
import type { Location } from 'epubjs/types/rendition';
import type Section from 'epubjs/types/section';
import { epubCfiVersion } from '../../shared/model.js';
import type { Position, ReadingLayout } from '../../shared/model.js';
import { documentPath, errorText, openLink } from '../api.js';
import { listenForDismissal } from '../dismissal.js';
import { configureEpubContent, epubLink, epubLinkDestination, remapLegacyEpubCfi } from './epubContent.js';
import { readingScrollBehavior } from './motion.js';
import { pageTurn } from './navigation.js';
import type { ContentsEntry, PageTurn, ReadingViewProps } from './navigation.js';
import { containsPoint, nearby, selectionBox } from './selection.js';

type Chapter = ContentsEntry & { href: string };
type EpubNavigation = 'next' | 'previous' | 'jump' | 'reflow';
type EpubUpdate = (rendition: Rendition) => void | Promise<void>;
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

function resizeToPane(rendition: Rendition, pane: HTMLDivElement): boolean {
  const { clientWidth: width, clientHeight: height } = pane;
  if (!width || !height || (rendition.settings.width === width && rendition.settings.height === height)) return false;
  rendition.resize(width, height);
  return true;
}

export default memo(function EpubView(props: ReadingViewProps) {
  const { document, layout } = props;
  const [bytes, setBytes] = useState<ArrayBuffer>();
  const [problem, setProblem] = useState('');
  const location = useRef<Pick<Position, 'cfi' | 'cfiVersion'>>(document.position);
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

function EpubRendition({ bytes, location, handledJump, highlights, events, layout, scale, controls, onNavigation, navigationBlocked }: ReadingViewProps & {
  bytes: ArrayBuffer;
  location: RefObject<Pick<Position, 'cfi' | 'cfiVersion'>>;
  handledJump: RefObject<number | undefined>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const current = useRef<Rendition | undefined>(undefined);
  const scheduleUpdate = useRef<ScheduleUpdate | undefined>(undefined);
  const initialScale = useRef(scale);
  const activeLayout = useRef(layout);
  const status = useRef({ events, layout, scale, navigationBlocked });
  const marks = useRef(new Map<string, string>());
  const [problem, setProblem] = useState('');
  const [ready, setReady] = useState(false);
  status.current = { events, layout, scale, navigationBlocked };

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const abort = new AbortController();
    const book: Book = ePub(bytes);
    let renderer: Rendition | undefined;
    let attached = false;
    let chapters: Chapter[] = [];
    let chosenChapter: Chapter | undefined;
    let lastSaved = location.current.cfiVersion === epubCfiVersion ? location.current.cfi : undefined;
    let lastRelocated: string | undefined;
    let save: number | undefined;
    let putDown: number | undefined;
    let turnPending = false;
    let queuedTurn: PageTurn | undefined;
    let work = Promise.resolve();
    let transition: ViewTransition | undefined;

    function persistPosition() {
      save = undefined;
      if (lastRelocated && lastRelocated !== lastSaved) {
        lastSaved = lastRelocated;
        status.current.events.onPosition({ cfi: lastSaved, cfiVersion: epubCfiVersion });
      }
    }

    function chapterAt(href: string) {
      const file = href.split('#')[0];
      if (chosenChapter?.href.split('#')[0] === file) return chosenChapter;
      return chapters.find(chapter => chapter.href.split('#')[0] === file);
    }

    const schedule: ScheduleUpdate = (navigation, update, failure) => {
      if (navigation === 'jump') queuedTurn = undefined;
      work = work.then(async () => {
        const rendition = renderer;
        if (!rendition || abort.signal.aborted) return;
        const commit = async () => {
          if (abort.signal.aborted) return;
          await update(rendition);
          // Resizing can enqueue a display. Let it finish and report its location before the next update.
          await rendition.q.enqueue(() => undefined);
          if (!abort.signal.aborted && window.document.visibilityState === 'visible') {
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
          }
        };

        const { start, end } = rendition.location ?? {};
        const withinSection = (navigation === 'previous' && (start?.displayed?.page ?? 1) > 1) ||
          (navigation === 'next' && end?.displayed && end.displayed.page < end.displayed.total);
        const pane = element as TransitionPane;
        if (withinSection || !pane.startViewTransition || window.document.visibilityState !== 'visible') {
          await commit();
          return;
        }

        // Ordinary turns change the column offset directly. Hold the last paint only when
        // epub.js may dispose of the iframe, then show the replacement in a single paint.
        transition = pane.startViewTransition({ types: ['epub-page-swap'], update: commit });
        await transition.finished;
        transition = undefined;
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
        scrolling.scrollBy({ top: step * Math.max(100, scrolling.clientHeight - 42), behavior: readingScrollBehavior() });
        return;
      }
      turnPending = true;
      void schedule(step < 0 ? 'previous' : 'next', rendition => step < 0 ? rendition.prev() : rendition.next(), 'Reader could not turn this EPUB page.')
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
      const { cfi, cfiVersion } = location.current;
      const initial = cfi && cfiVersion !== epubCfiVersion
        ? (await remapLegacyEpubCfi(book, cfi).catch(() => undefined)) ?? book.spine.get(cfi)?.href
        : cfi;
      if (abort.signal.aborted) { book.destroy(); return; }
      const firstLayout = status.current.layout;
      const scrolling = firstLayout === 'scroll';
      // The continuous manager inserts and removes views around the current page.
      // In paged mode the default manager keeps each chapter's horizontal offset stable.
      const rendition = book.renderTo(element, {
        width: element.clientWidth, height: element.clientHeight, resizeOnOrientationChange: false,
        manager: scrolling ? 'continuous' : 'default', flow: scrolling ? 'scrolled-continuous' : 'paginated',
        spread: firstLayout === 'spread' ? 'both' : 'none', minSpreadWidth: 1, allowScriptedContent: false,
      });
      renderer = rendition;
      rendition.once('attached', () => {
        attached = true;
        // The EPUB manager has no stage to destroy until it attaches to the pane.
        if (abort.signal.aborted) book.destroy();
      });
      current.current = rendition;
      activeLayout.current = firstLayout;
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
      initialScale.current = status.current.scale;
      rendition.themes.fontSize(`${Math.round(initialScale.current * 112)}%`);
      rendition.hooks.content.register((contents: Contents) => {
        applyPalette(contents.document);
        const frame = contents.window.frameElement;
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
          void schedule('jump', async view => {
            chosenChapter = undefined;
            await view.display(await epubLinkDestination(book, link));
          }, 'This EPUB link’s destination is unavailable.');
        }
        contents.document.addEventListener('click', followLink, true);
        contents.document.addEventListener('auxclick', followLink, true);
        contents.document.addEventListener('keydown', event => {
          if (status.current.navigationBlocked) return;
          const step = pageTurn(event, status.current.layout);
          if (step) { event.preventDefault(); turn(step); }
        });
      });
      rendition.on('selected', (cfi: string, contents: Contents) => {
        const selected = contents.window.getSelection();
        const quote = selected?.toString().trim();
        if (!selected || !selected.rangeCount || !quote) return;
        const range = selected.getRangeAt(0);
        const chapter = chapterAt(rendition.location?.start?.href ?? '')?.title ?? 'EPUB passage';
        status.current.events.onSelection(selectionBox(range, { anchor: { kind: 'epub', cfi, cfiVersion: epubCfiVersion }, quote, location: chapter, ...nearby(contents.document.body, range) }, contents.window.frameElement ?? undefined));
      });
      rendition.on('relocated', (position: Location) => {
        if (abort.signal.aborted || !position.start?.cfi) return;
        const { start, end, atStart, atEnd } = position;
        lastRelocated = start.cfi;
        location.current = { cfi: start.cfi, cfiVersion: epubCfiVersion };
        const chapter = chapterAt(start.href);
        if (chosenChapter && chosenChapter !== chapter) chosenChapter = undefined;
        const chapterPage = start.displayed;
        const page = status.current.layout === 'spread' && start.href === end.href && end.displayed.page > chapterPage.page
          ? chapterPage.page + '–' + end.displayed.page : String(chapterPage.page);
        const readingPosition = chapterPage.total > 1 ? page + ' / ' + chapterPage.total : '';
        const viewport = status.current.layout === 'scroll' ? element.querySelector('.epub-container') : null;
        const top = viewport?.scrollTop ?? 0;
        const bottom = viewport ? viewport.scrollHeight - viewport.clientHeight - top : 0;
        onNavigation({
          label: [chapter?.title, readingPosition].filter(Boolean).join(' · ') || 'EPUB',
          previous: !atStart || top > 2, next: !atEnd || bottom > 2,
          contents: chapters, current: chapter?.id,
        });
        if (lastSaved === start.cfi) return;
        clearTimeout(save);
        save = window.setTimeout(persistPosition, 170);
      });
      const navigation = await book.loaded.navigation;
      if (abort.signal.aborted) return;
      chapters = chapterEntries(navigation.toc);
      if (!chapters.length) {
        book.spine.each((section: Section) => {
          if (section.linear) chapters.push({ id: String(section.index), title: 'Section ' + (chapters.length + 1), href: section.href, depth: 0 });
        });
      }
      await rendition.started;
      if (abort.signal.aborted) return;
      rendition.spread(firstLayout === 'spread' ? 'both' : 'none', 1);
      await rendition.display(initial).catch(() => rendition.display());
      if (abort.signal.aborted) return;
      scheduleUpdate.current = schedule;
      controls.current = {
        turn,
        goTo(id) {
          const chapter = chapters.find(entry => entry.id === id);
          if (!chapter) return;
          void schedule('jump', view => {
            chosenChapter = chapter;
            return view.display(chapter.href);
          }, 'This EPUB chapter is unavailable.');
        },
      };
      setReady(true);
    }).catch(error => { if (!abort.signal.aborted) setProblem(errorText(error)); });

    const palette = new MutationObserver(() => {
      for (const frame of element.querySelectorAll('iframe')) if (frame.contentDocument) applyPalette(frame.contentDocument);
    });
    palette.observe(window.document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // The pane size is the only resize source. Repaginate after it stops moving.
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
      palette.disconnect();
      clearTimeout(putDown);
      clearTimeout(save);
      persistPosition();
      controls.current = null;
      scheduleUpdate.current = undefined;
      current.current = undefined;
      marks.current.clear();
      if (attached) void work.then(() => book.destroy());
    };
  }, [bytes, controls, location, onNavigation]);

  useEffect(() => {
    const element = host.current;
    if (!ready || !element || (activeLayout.current === layout && initialScale.current === scale)) return;
    void scheduleUpdate.current?.('reflow', async rendition => {
      if (activeLayout.current !== layout) {
        activeLayout.current = layout;
        rendition.spread(layout === 'spread' ? 'both' : 'none', 1);
      }
      if (initialScale.current !== scale) {
        initialScale.current = scale;
        rendition.themes.fontSize(`${Math.round(scale * 112)}%`);
      }
      // Resizing already redisplays the reported CFI. Only request one redraw.
      if (resizeToPane(rendition, element) || layout === 'scroll') return;
      rendition.clear();
      await rendition.display(location.current.cfi);
    });
  }, [layout, location, ready, scale]);

  useEffect(() => {
    const rendition = current.current;
    if (!rendition || !ready) return;
    let active = true;
    const needed = new Set(highlights.flatMap(mark => mark.anchor.kind === 'epub' ? [mark.id] : []));
    for (const [id, cfi] of marks.current) if (!needed.has(id)) { rendition.annotations.remove(cfi, 'highlight'); marks.current.delete(id); }
    for (const mark of highlights) if (mark.anchor.kind === 'epub' && !marks.current.has(mark.id)) {
      const { cfi, cfiVersion } = mark.anchor;
      const resolved = cfiVersion === epubCfiVersion ? Promise.resolve(cfi) : remapLegacyEpubCfi(rendition.book, cfi, mark.quote);
      void resolved.then(anchor => {
        if (!active || !anchor) return;
        rendition.annotations.highlight(anchor, { id: mark.id }, () => status.current.events.onHighlight(mark.id), 'reader-epub-highlight', { fill: '#e4ac40', 'fill-opacity': '0.32', 'mix-blend-mode': 'multiply' });
        marks.current.set(mark.id, anchor);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [highlights, ready]);

  useEffect(() => {
    const jump = events.jump;
    const anchor = jump?.highlight.anchor;
    if (!ready || !jump || handledJump.current === jump.request || anchor?.kind !== 'epub') return;
    handledJump.current = jump.request;
    void scheduleUpdate.current?.('jump', async rendition => {
      const cfi = marks.current.get(jump.highlight.id) ?? (anchor.cfiVersion === epubCfiVersion
        ? anchor.cfi : await remapLegacyEpubCfi(rendition.book, anchor.cfi, jump.highlight.quote));
      if (!cfi) throw new Error('Saved passage could not be mapped.');
      await rendition.display(cfi);
    }, 'Reader could not locate this EPUB passage.');
  }, [events.jump, handledJump, ready]);

  return <>
    {problem && <div className="reader-message" role="alert">{problem}</div>}
    {!ready && !problem && <div className="reader-message reader-loading">Opening EPUB…</div>}
    <div className="epub-sheet" ref={host} aria-busy={!ready && !problem} />
  </>;
}
