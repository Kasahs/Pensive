// Shows the cached web page or its simplified view and exposes their controls in the reader toolbar.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { IpcMessageEvent, WebviewTag } from 'electron';
import { BookOpen, RotateCw } from 'lucide-react';
import type { DocumentRecord } from '../../shared/model.js';
import { errorText, openLink } from '../api.js';
import { commandForShortcut, shortcutChords } from '../commands.js';
import { dismissEscape, dismissOutside } from '../dismissal.js';
import { themeWebPage } from '../theme/web.js';
import ArticleView from './ArticleView.js';
import { readingScrollBehavior } from './motion.js';
import type { ReadingNavigation, ReadingViewProps } from './navigation.js';
import type { HighlightHover, SelectionBox } from './selection.js';

const noNavigation: ReadingNavigation = { label: 'Article', previous: false, next: false, contents: [] };

export default function WebArticle(props: ReadingViewProps & { themeSite: boolean; toolbar: HTMLDivElement | null; onDocumentUpdate(document: DocumentRecord): void }) {
  const item = props.document;
  const [readerMode, setReaderMode] = useState(() => item.position.articleMode === 'reader' && Boolean(item.readerCopy || item.offlineCopy));
  const [revision, setRevision] = useState(0);
  const [work, setWork] = useState<'cache' | 'reader'>();
  const [failed, setFailed] = useState(false);
  const viewport = useRef<HTMLDivElement>(null);
  const alive = useRef(false);
  const webOffset = useRef(item.position.webOffset ?? 0);
  const readerOffset = useRef(item.position.offset ?? 0);
  const readerReady = item.readerCopy && (!item.offlineCopy || item.readerGraphics);

  function clearPassage() {
    props.events.onSelection(null);
    props.events.onHighlightHover?.(null);
    props.onNavigation(noNavigation);
  }

  function showReader(next: boolean) {
    clearPassage();
    setReaderMode(next);
    props.events.onPosition({ articleMode: next ? 'reader' : 'web' });
  }

  async function prepareReader() {
    setWork('reader');
    try {
      const size = viewport.current?.getBoundingClientRect();
      const prepared = readerReady ? item : await window.desktop.prepareArticle(item.id, size?.width ?? 1000, size?.height ?? 750);
      if (!alive.current) return;
      if (prepared !== item) {
        props.onDocumentUpdate(prepared);
        setRevision(value => value + 1);
      }
      showReader(true);
    } catch (error) {
      if (!alive.current) return;
      if (readerMode) showReader(false);
      props.events.onMissing(errorText(error));
    } finally {
      if (alive.current) setWork(undefined);
    }
  }

  async function cachePage(reload: boolean, keepReader = readerMode) {
    setWork('cache');
    setFailed(false);
    try {
      const size = viewport.current?.getBoundingClientRect();
      let cached = await window.desktop.cacheArticle(item.id, reload, size?.width ?? 1000, size?.height ?? 750);
      if (!alive.current) return;
      if (keepReader && (!cached.readerCopy || !cached.readerGraphics)) {
        try { cached = await window.desktop.prepareArticle(item.id, size?.width ?? 1000, size?.height ?? 750); }
        catch (error) {
          if (!alive.current) return;
          showReader(false);
          props.events.onMissing(errorText(error));
        }
      }
      if (!alive.current) return;
      props.onDocumentUpdate(cached);
      clearPassage();
      setRevision(value => value + 1);
    } catch {
      if (!alive.current) return;
      if (item.offlineCopy || (keepReader && item.readerCopy)) {
        props.events.onMissing('Could not reload the page. Your saved copy is still available.');
      } else setFailed(true);
    } finally {
      if (alive.current) setWork(undefined);
    }
  }

  useEffect(() => {
    alive.current = true;
    if (readerMode && !readerReady) void prepareReader();
    else if (!readerMode && !item.offlineCopy) void cachePage(false);
    return () => { alive.current = false; };
  }, [item.id]); // Opening this article can fetch its first copy. Only Reload replaces a cache.

  const canToggle = Boolean(item.offlineCopy || item.readerCopy);
  return <div className="web-article" ref={viewport} data-mode={readerMode ? 'reader' : 'web'}>
    {props.toolbar && createPortal(<>
      <button className="icon-button reader-mode-button" aria-label="Reader mode" title={readerMode ? 'Show web page' : 'Reader mode'}
        aria-pressed={readerMode} disabled={Boolean(work) || !canToggle} onClick={() => {
          if (readerMode) {
            showReader(false);
            if (!item.offlineCopy) void cachePage(false, false);
          } else void prepareReader();
        }}><BookOpen size={16} /></button>
      <button className="icon-button article-reload" aria-label="Reload page" title={work === 'cache' ? 'Loading page…' : 'Reload page'}
        aria-busy={work === 'cache'} disabled={Boolean(work)} onClick={() => { void cachePage(true); }}><RotateCw size={16} /></button>
    </>, props.toolbar)}
    {readerMode && item.readerCopy ? <ArticleView key={revision} {...props} document={{ ...item, position: { ...item.position, offset: readerOffset.current } }}
      events={{ ...props.events, onPosition: position => { readerOffset.current = position.offset ?? readerOffset.current; props.events.onPosition(position); } }} /> :
      !readerMode && item.offlineCopy ? <CachedPage key={revision} {...props} themeSite={props.themeSite} offset={webOffset} /> :
      <div className="article-browser"><div className="article-browser-status" role={failed ? 'alert' : 'status'}>
        {failed ? 'The site couldn’t be loaded. Use Reload to try again.' : readerMode ? 'Preparing Reader mode…' : 'Opening page…'}
      </div></div>}
  </div>;
}

function CachedPage(props: ReadingViewProps & { themeSite: boolean; offset: RefObject<number> }) {
  const { document: item, offset } = props;
  const mount = useRef<HTMLDivElement>(null);
  const view = useRef<WebviewTag | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const latest = useRef(props);
  latest.current = props;

  useLayoutEffect(() => {
    const host = mount.current;
    if (!host) return;
    const frame = window.document.createElement('webview') as WebviewTag;
    frame.setAttribute('partition', 'reader-articles-offline');
    frame.setAttribute('aria-label', 'Web page');
    let mounted = true;
    let started = false;
    view.current = frame;

    function onMessage(event: IpcMessageEvent) {
      const value = event.args[0];
      const handlers = latest.current;
      switch (event.channel) {
        case 'article:outside': dismissOutside(frame); break;
        case 'article:escape': dismissEscape(true); break;
        case 'article:shortcut': {
          const command = typeof value === 'string' && commandForShortcut(value);
          if (command) handlers.events.onCommand(command);
          break;
        }
        case 'article:link': if (typeof value === 'string') openLink(value); break;
        case 'article:missing': handlers.events.onMissing('Pensive could not place this highlight on the page. Its quote and notes are still available.'); break;
        case 'article:navigation': handlers.onNavigation(value as ReadingNavigation); break;
        case 'article:position':
          if (Number.isInteger(value) && value >= 0 && value !== offset.current) {
            offset.current = value;
            handlers.events.onPosition({ webOffset: value });
          }
          break;
        case 'article:highlight-hover': {
          const hover = value as HighlightHover | null;
          const rect = frame.getBoundingClientRect();
          handlers.events.onHighlightHover?.(hover ? { id: hover.id, x: rect.left + hover.x * handlers.scale, y: rect.top + hover.y * handlers.scale } : null);
          break;
        }
        case 'article:selection': {
          const box = value as SelectionBox | null;
          if (!box) { handlers.events.onSelection(null); break; }
          if (handlers.navigationBlocked) break;
          const rect = frame.getBoundingClientRect();
          handlers.events.onSelection({ passage: box.passage, x: rect.left + box.x * handlers.scale, y: rect.top + box.y * handlers.scale });
          break;
        }
      }
    }

    function onReady() {
      if (started) return;
      started = true;
      void window.desktop.startArticle(frame.getWebContentsId(), item.id).then(() => {
        if (!mounted) return;
        const handlers = latest.current;
        frame.setZoomFactor(handlers.scale);
        const headerInset = parseFloat(getComputedStyle(frame).getPropertyValue('--reader-title-height'));
        void frame.send('article:setup', offset.current, headerInset, shortcutChords);
        handlers.controls.current = {
          turn: step => { void frame.send('article:turn', step, readingScrollBehavior()); },
          goTo: index => { void frame.send('article:heading', Number(index), readingScrollBehavior()); },
          clearSelection: () => { void frame.send('article:clear-selection'); },
        };
        setReady(true);
      }).catch(() => { if (mounted) setFailed(true); });
    }

    frame.addEventListener('ipc-message', onMessage);
    frame.addEventListener('dom-ready', onReady);
    frame.setAttribute('src', 'about:blank');
    host.append(frame);
    return () => {
      mounted = false;
      latest.current.controls.current = null;
      view.current = null;
      frame.remove();
    };
  }, [item.id, offset]);

  useEffect(() => {
    if (view.current && ready && props.themeSite) return themeWebPage(view.current, props.colours.palette);
  }, [ready, props.themeSite, props.colours.palette]);

  useEffect(() => {
    if (ready) view.current?.setZoomFactor(props.scale);
  }, [props.scale, ready]);

  useEffect(() => {
    if (ready) void view.current?.send('article:highlights', props.highlights);
  }, [props.highlights, ready]);

  useEffect(() => {
    if (ready && props.events.jump) void view.current?.send('article:jump', props.events.jump.highlight, readingScrollBehavior());
  }, [props.events.jump, ready]);

  return <div className="article-browser">
    <div className="article-page-slot" ref={mount} />
    {!ready && <div className="article-browser-status" role={failed ? 'alert' : 'status'}>
      {failed ? 'Pensive could not open the saved page. Use Reload to try again.' : 'Opening page…'}
    </div>}
  </div>;
}
