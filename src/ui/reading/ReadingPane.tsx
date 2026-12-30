// Centers the document at its target width inside the moving reader and hosts its controls.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, ArrowLeft, ArrowUpRight, BookOpen, Check, ChevronLeft, ChevronRight, Columns2, Command, Ellipsis, FileText, FileWarning, FolderOpen, Highlighter, Link2, ListTree, Maximize2, MessageCircle, MessageSquarePlus, Minus, NotebookPen, PanelRight, PanelTop, Plus, Rows3, Search, Settings2, X } from 'lucide-react';
import type { DocumentDetail, DocumentRecord, ReadingLayout } from '../../shared/model.js';
import { openLink } from '../api.js';
import { contrast } from '../theme/palette.js';
import type { Palette } from '../theme/palette.js';
import { commandKeys } from '../commands.js';
import { useDismissible } from '../dismissal.js';
import { pageTurn } from './navigation.js';
import type { PageTurn, ReadingControls, ReadingNavigation } from './navigation.js';
import { chatCountLabel } from './selection.js';
import type { HighlightHover, ReadingEvents, SelectionBox } from './selection.js';

const Article = lazy(() => import('./ArticleView.js'));
const WebArticle = lazy(() => import('./WebArticle.js'));
const Pdf = lazy(() => import('./PdfView.js'));
const Epub = lazy(() => import('./EpubView.js'));

export type PassageAction = 'highlight' | 'note' | 'chat' | 'attach';

export interface ReaderActions {
  library(): void;
  openFile(): void;
  openArticle(): void;
  exportLibrary(): void;
  relink(): void;
  retain(): void;
  settings(): void;
  toggleCompanion(): void;
  toggleContents(): void;
  closeContents(): void;
  toggleFocusMode(): void;
  toggleHeader(): void;
  searchDocuments(): void;
  commandPalette(): void;
}

const layouts = [
  { value: 'single', label: 'Single column', Icon: BookOpen },
  { value: 'spread', label: 'Two columns', Icon: Columns2 },
  { value: 'scroll', label: 'Free scrolling', Icon: Rows3 },
] as const;

function isWorkspaceControl(target: Node | null): boolean {
  return Boolean((target as Element | null)?.closest?.('.reading-titlebar, .reader-navigator, .drawer-frame'));
}

export default function ReadingPane({ palette, detail, events, selection, onAction, onDocumentUpdate, actions, companionOpen, contentsOpen, headerVisible, focusMode, modalOpen }: {
  palette: Palette;
  detail: DocumentDetail; events: ReadingEvents; selection: SelectionBox | null;
  onAction(action: PassageAction): void; onDocumentUpdate(document: DocumentRecord): void;
  actions: ReaderActions; companionOpen: boolean; contentsOpen: boolean; headerVisible: boolean; focusMode: boolean; modalOpen: boolean;
}) {
  const { document, highlights } = detail;
  const webArticle = document.kind === 'article' && Boolean(document.url);
  const Surface = document.kind === 'pdf' ? Pdf : document.kind === 'epub' ? Epub : Article;
  const [preferredLayout, setPreferredLayout] = useState<ReadingLayout>(document.position.layout ?? (document.kind === 'epub' ? 'single' : 'scroll'));
  const [scale, setScale] = useState(1);
  const [original, setOriginal] = useState(false);
  const [themeSite, setThemeSite] = useState(false);
  const [dim, setDim] = useState(true);
  const night = contrast(palette.paper, '#ffffff') > 4.5;
  const dimImages = dim && night && !original;
  const colours = useMemo(() => ({ palette, original, dimImages }), [palette, original, dimImages]);
  const [navigation, setNavigation] = useState<ReadingNavigation>();
  const [menu, setMenu] = useState<'appearance' | 'actions'>();
  const [fitsSpread, setFitsSpread] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(0);
  const [hover, setHover] = useState<HighlightHover | null>(null);
  const [articleToolbar, setArticleToolbar] = useState<HTMLDivElement | null>(null);
  const onHighlightHover = useCallback((next: HighlightHover | null) => {
    setHover(previous => previous?.id === next?.id ? previous : next);
  }, []);
  const surface = useRef<HTMLDivElement>(null);
  const controls = useRef<ReadingControls | null>(null);
  const contentsOpened = useRef(false);
  const contentsButton = useRef<HTMLButtonElement>(null);
  const appearanceButton = useRef<HTMLButtonElement>(null);
  const actionsButton = useRef<HTMLButtonElement>(null);
  const contentsPanel = useRef<HTMLElement>(null);
  const appearancePanel = useRef<HTMLDivElement>(null);
  const actionsPanel = useRef<HTMLDivElement>(null);
  const selectionPanel = useRef<HTMLDivElement>(null);
  const layout = document.kind === 'article' ? 'scroll' : preferredLayout === 'spread' && !fitsSpread ? 'single' : preferredLayout;
  const blocked = modalOpen || (headerVisible && Boolean(menu));

  useDismissible(contentsOpen, contentsPanel, actions.closeContents, contentsButton, isWorkspaceControl);
  useDismissible(headerVisible && menu === 'appearance', appearancePanel, () => setMenu(undefined), appearanceButton);
  useDismissible(headerVisible && menu === 'actions', actionsPanel, () => setMenu(undefined), actionsButton);
  useDismissible(Boolean(selection), selectionPanel, () => {
    window.getSelection()?.removeAllRanges();
    controls.current?.clearSelection?.();
    for (const frame of surface.current?.querySelectorAll<HTMLIFrameElement>('.epub-sheet iframe') ?? []) frame.contentDocument?.getSelection()?.removeAllRanges();
    events.onSelection(null);
  });

  useLayoutEffect(() => {
    const element = surface.current;
    if (!element) return;
    // Report the reserved width and spread fallback in the same render. A format
    // should never lay out two columns at a width already meant for one.
    const update = () => {
      const width = element.clientWidth;
      setFitsSpread(width >= 680);
      if (document.kind === 'epub') setSidebarWidth(window.innerWidth - width);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [document.kind]);

  useLayoutEffect(() => {
    if (!headerVisible || modalOpen) setMenu(undefined);
  }, [headerVisible, modalOpen]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (blocked || (event.target as Element | null)?.closest?.('.reader-contents')) return;
      const step = pageTurn(event, layout);
      if (step && controls.current) {
        event.preventDefault();
        events.onSelection(null);
        controls.current.turn(step);
      }
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [blocked, events.onSelection, layout]);

  function turn(step: PageTurn) {
    events.onSelection(null);
    controls.current?.turn(step);
  }

  const pdf = document.kind === 'pdf';
  const sizeLabel = pdf ? 'Zoom' : 'Text size';
  const minScale = pdf ? .55 : .7;
  const maxScale = pdf ? 2.5 : 1.7;
  const scaleStep = pdf ? .15 : .1;
  const outline = navigation?.contents ?? [];
  const pageCount = navigation?.pages?.count ?? 0;
  const currentEntry = navigation?.current;
  const currentPage = navigation?.pages?.current;
  useLayoutEffect(() => {
    if (!contentsOpen) return;
    contentsOpened.current = true;
    const list = contentsPanel.current?.querySelector('nav');
    const current = list?.querySelector('[aria-current="location"]');
    if (current) current.scrollIntoView({ block: 'center', behavior: 'instant' });
    else if (list) list.scrollTop = 0;
  }, [contentsOpen, currentEntry, currentPage, outline.length, pageCount]);

  const hoveredHighlight = !selection && !blocked && hover ? highlights.find(mark => mark.id === hover.id) : undefined;
  const viewProps = { document, colours, highlights, events: { ...events, onHighlightHover }, layout, sidebarWidth, scale, controls, onNavigation: setNavigation, navigationBlocked: blocked };
  const selectionInset = Math.min(186, window.innerWidth / 2);
  return <section className="reading-pane" aria-label="Reading pane" data-layout={layout} data-format={document.kind} data-web-article={webArticle || undefined}
    onPointerLeave={() => setHover(null)} onScrollCapture={() => setHover(null)}>
    <header className="reading-titlebar" aria-hidden={!headerVisible} inert={!headerVisible}>
      <div className="reader-control-group reader-control-start" role="group" aria-label="Pensive navigation">
        <button className="icon-button" aria-label="Back to library" title="Back to library" aria-keyshortcuts={commandKeys('backToLibrary')} onClick={actions.library}><ArrowLeft size={17} /></button>
        <button ref={contentsButton} className="icon-button" aria-expanded={contentsOpen} aria-controls="reader-contents" aria-label="Contents" title="Contents" aria-keyshortcuts={commandKeys('toggleLeftSidebar')}
          onClick={() => { actions.toggleContents(); setMenu(undefined); }}><ListTree size={17} /></button>
      </div>
      <div className="reader-title" title={document.title}>{document.title}</div>
      <div className="reader-window-grip" aria-hidden="true" />
      <div className="reader-control-group reader-control-end" role="group" aria-label="Reading tools">
        {webArticle && <div className="article-toolbar-slot" ref={setArticleToolbar} />}
        <button ref={appearanceButton} className="icon-button" aria-label="Reading options" title="Reading options" aria-expanded={menu === 'appearance'}
          onClick={() => setMenu(value => value === 'appearance' ? undefined : 'appearance')}><span className="reader-type-icon" aria-hidden="true">Aa</span></button>
        <button className="icon-button" aria-label={companionOpen ? 'Hide reading companion' : 'Show reading companion'} title={companionOpen ? 'Hide reading companion' : 'Show reading companion'}
          aria-pressed={companionOpen} aria-keyshortcuts={commandKeys('toggleRightSidebar')} onClick={() => { setMenu(undefined); actions.toggleCompanion(); }}><PanelRight size={16} /></button>
        <button ref={actionsButton} className="icon-button" aria-label="Document actions" title="Document actions" aria-expanded={menu === 'actions'}
          onClick={() => setMenu(value => value === 'actions' ? undefined : 'actions')}><Ellipsis size={17} /></button>
      </div>
      <div className="reader-popover" ref={appearancePanel} role="group" aria-label="Reading options" aria-hidden={menu !== 'appearance'} inert={menu !== 'appearance'}>
        <div className="reader-size">
          <span>{sizeLabel}</span>
          <button className="icon-button" aria-label={pdf ? 'Zoom out' : 'Smaller text'} title={pdf ? 'Zoom out' : 'Smaller text'} disabled={scale <= minScale}
            onClick={() => setScale(value => Math.max(minScale, value - scaleStep))}><Minus size={15} /></button>
          <button className="reader-reset" aria-label={`Reset ${sizeLabel.toLowerCase()}`} title={`Reset ${sizeLabel.toLowerCase()}`} onClick={() => setScale(1)}>{Math.round(scale * 100)}%</button>
          <button className="icon-button" aria-label={pdf ? 'Zoom in' : 'Larger text'} title={pdf ? 'Zoom in' : 'Larger text'} disabled={scale >= maxScale}
            onClick={() => setScale(value => Math.min(maxScale, value + scaleStep))}><Plus size={15} /></button>
        </div>
        {(document.kind !== 'article' || webArticle || night) && <fieldset className="reader-layout reader-colours">
          <legend>Colour</legend>
          {document.kind !== 'article' && <button aria-pressed={original} onClick={() => setOriginal(value => !value)}>
            Original colours {original && <Check className="reader-layout-check" size={14} />}</button>}
          {webArticle && <button className="site-colours" aria-pressed={themeSite} onClick={() => setThemeSite(value => !value)}>
            Theme web page {themeSite && <Check className="reader-layout-check" size={14} />}</button>}
          {!original && night && <button className="image-colours" aria-pressed={dim} onClick={() => setDim(value => !value)}>
            Dim bright images {dim && <Check className="reader-layout-check" size={14} />}</button>}
        </fieldset>}
        {document.kind !== 'article' && <fieldset className="reader-layout">
          <legend>Layout</legend>
          {layouts.map(({ value, label, Icon }) => <button key={value} aria-pressed={preferredLayout === value}
            onClick={() => {
              if (value === preferredLayout) return;
              events.onSelection(null);
              setPreferredLayout(value);
              events.onPosition({ layout: value });
            }}><Icon size={16} />{label}{preferredLayout === value && <Check className="reader-layout-check" size={14} />}</button>)}
          {preferredLayout === 'spread' && !fitsSpread && <p>Widen the reading pane to show two columns.</p>}
        </fieldset>}
      </div>
      <div className="reader-popover reader-action-list" ref={actionsPanel} role="group" aria-label="Document actions" aria-hidden={menu !== 'actions'} inert={menu !== 'actions'} onClick={() => setMenu(undefined)}>
        <button onClick={actions.commandPalette} aria-keyshortcuts={commandKeys('commandPalette')}><Command size={15} /> Command palette</button>
        <button onClick={actions.searchDocuments} aria-keyshortcuts={commandKeys('searchDocuments')}><Search size={15} /> Search documents</button>
        <button onClick={actions.toggleFocusMode} aria-pressed={focusMode} aria-keyshortcuts={commandKeys('focusMode')}><Maximize2 size={15} /> Toggle focus mode</button>
        <button onClick={actions.toggleHeader} aria-keyshortcuts={commandKeys('toggleHeader')}><PanelTop size={15} /> Hide header</button>
        <button onClick={actions.openFile}><FolderOpen size={15} /> Open file</button>
        <button onClick={actions.openArticle}><Link2 size={15} /> Open link</button>
        {document.url && <button onClick={() => openLink(document.url!)}><ArrowUpRight size={15} /> View original</button>}
        {document.kind !== 'article' && <button onClick={actions.relink}><Link2 size={15} /> Relink file</button>}
        {document.kind !== 'article' && !document.retained && <button onClick={actions.retain}><FileText size={15} /> Keep a library copy</button>}
        <button onClick={actions.exportLibrary}><ArrowDownToLine size={15} /> Export library</button>
        <button onClick={actions.settings}><Settings2 size={15} /> Settings</button>
      </div>
    </header>
    <div className="reading-surface" ref={surface}>
      {!document.available ? <div className="reader-message missing-file"><FileWarning size={26} /><h2>Locate the original file</h2><p>Relink an exact copy to restore its pages and highlights.</p><button className="button primary" onClick={actions.relink}>Relink file</button></div> :
        <Suspense fallback={<div className="reader-message">Opening document…</div>}>
          {webArticle ? <WebArticle {...viewProps} themeSite={themeSite} toolbar={articleToolbar} onDocumentUpdate={onDocumentUpdate} /> : <Surface {...viewProps} />}
        </Suspense>}
    </div>
    <aside id="reader-contents" className="reader-contents" ref={contentsPanel} aria-label="Contents" aria-hidden={!contentsOpen} inert={!contentsOpen}>
      <header><h2>Contents</h2><button className="icon-button" title="Close contents" aria-label="Close contents" onClick={() => { actions.closeContents(); if (headerVisible) contentsButton.current?.focus(); }}><X size={17} /></button></header>
      {(contentsOpen || contentsOpened.current) && <nav aria-label="Document contents">
        {outline.length ? outline.map(entry => <button key={entry.id} aria-current={navigation?.current === entry.id ? 'location' : undefined}
          style={{ paddingInlineStart: 12 + Math.min(entry.depth, 5) * 14 }}
          onClick={() => { actions.closeContents(); controls.current?.goTo(entry.id); }}>{entry.title}</button>) :
          pageCount ? Array.from({ length: pageCount }, (_, index) => {
            const number = index + 1;
            return <button key={number} aria-current={navigation?.pages?.current === number ? 'location' : undefined}
              onClick={() => { actions.closeContents(); controls.current?.openPage?.(number); }}>Page {number}</button>;
          }) : <p className="contents-empty">{navigation ? 'No headings in this document.' : 'Contents will appear when the document loads.'}</p>}
      </nav>}
    </aside>
    {navigation && document.available && <ReadingFooter navigation={navigation} onTurn={turn} onPage={page => controls.current?.openPage?.(page)} />}
    {hoveredHighlight && hover && <div className="highlight-tooltip" role="tooltip" style={{ left: Math.min(window.innerWidth - 60, Math.max(60, hover.x)), top: Math.max(52, hover.y - 31) }}><MessageCircle size={12} />{chatCountLabel(hoveredHighlight.threadCount)}</div>}
    {selection && createPortal(<div className="selection-tools" ref={selectionPanel} role="toolbar" aria-label="Selected passage" style={{ left: Math.min(window.innerWidth - selectionInset, Math.max(selectionInset, selection.x)), top: Math.max(58, selection.y - 53) }} onMouseDown={event => event.preventDefault()} onClick={() => controls.current?.clearSelection?.()}>
      <button onClick={() => onAction('highlight')}><Highlighter size={15} /> Highlight</button>
      <button onClick={() => onAction('note')}><NotebookPen size={15} /> Note</button>
      <button className="selection-ask" onClick={() => onAction('chat')}><MessageSquarePlus size={15} /> New AI chat</button>
      <button disabled={!detail.threads.length} title={detail.threads.length ? undefined : 'This document has no chats yet'} onClick={() => onAction('attach')}><MessageCircle size={15} /> Add to chat</button>
    </div>, window.document.body)}
  </section>;
}

function ReadingFooter({ navigation, onTurn, onPage }: { navigation: ReadingNavigation; onTurn(step: PageTurn): void; onPage(page: number): void }) {
  const [entry, setEntry] = useState<string>();
  const pages = navigation.pages;
  return <nav className="reader-navigator" aria-label="Reading position">
    <button className="icon-button" disabled={!navigation.previous} title="Previous page (←)" aria-label="Previous page" onClick={() => onTurn(-1)}><ChevronLeft size={16} /></button>
    {pages ? <form className="reader-page-field" onSubmit={event => {
      event.preventDefault();
      const number = Number(entry);
      if (entry?.trim() && Number.isFinite(number)) onPage(number);
      setEntry(undefined);
      const input = event.currentTarget.elements.namedItem('page');
      if (input instanceof HTMLInputElement) input.blur();
    }}>
      <input name="page" aria-label="Page number" inputMode="numeric" title="Enter a page number" value={entry ?? String(pages.current)} onChange={event => setEntry(event.target.value)} onBlur={() => setEntry(undefined)} />
      {entry === undefined && pages.current === pages.first && pages.last > pages.first && <span>–{pages.last}</span>}
      <span aria-label={`of ${pages.count} pages`}>/ {pages.count}</span>
    </form> : <span className="reader-location" title={navigation.label}>{navigation.label}</span>}
    <button className="icon-button" disabled={!navigation.next} title="Next page (→)" aria-label="Next page" onClick={() => onTurn(1)}><ChevronRight size={16} /></button>
  </nav>;
}
