// Connects the library, document workspace, and companion drawer to the local service.
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BookMarked, Check, FileText, FolderOpen, LibraryBig, Link2, Settings2, X } from 'lucide-react';
import type { DocumentDetail, DocumentRecord, Highlight, Position, Settings as Config } from '../shared/model.js';
import { api, detail, errorText, library } from './api.js';
import { listenForDismissal } from './dismissal.js';
import Library from './Library.js';
import Modal from './Modal.js';
import type { DrawerFocus } from './chat/SidePanel.js';
import type { Jump, SelectionBox } from './reading/selection.js';
import type { PassageAction } from './reading/ReadingPane.js';
import { readingScrollBehavior } from './reading/motion.js';

const loadReader = () => import('./reading/ReadingPane.js');
const ReaderPane = lazy(loadReader);
const SidePanel = lazy(() => import('./chat/SidePanel.js'));
const Settings = lazy(() => import('./Settings.js'));

function changeView(type: 'book-open' | 'book-close', update: () => void) {
  if (document.visibilityState !== 'visible' || readingScrollBehavior() === 'instant' || !document.startViewTransition) { update(); return; }
  const transition = document.startViewTransition({ types: [type], update: () => flushSync(update) });
  void transition.finished.catch(() => undefined);
}

export default function App() {
  const [recent, setRecent] = useState<DocumentRecord[]>([]);
  const [active, setActive] = useState<DocumentDetail>();
  const [settings, setSettings] = useState<Config>({ agent: 'codex', theme: 'system', executables: {} });
  const [loading, setLoading] = useState(true);
  const [drawer, setDrawer] = useState(false);
  const [focus, setFocus] = useState<DrawerFocus>({ tab: 'highlights' });
  const [selection, setSelection] = useState<SelectionBox | null>(null);
  const [jump, setJump] = useState<Jump | null>(null);
  const [dialog, setDialog] = useState<'link' | 'settings' | null>(null);
  const [articleUrl, setArticleUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [dragging, setDragging] = useState(false);
  const activeId = useRef<string | undefined>(undefined);
  const openNonce = useRef(0);
  const dragDepth = useRef(0);
  const noticeTimer = useRef<number>(0);
  const libraryScroll = useRef(0);

  useEffect(() => listenForDismissal(window.document), []);

  const report = useCallback((message: string, error = true) => {
    setNotice({ message, error });
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(undefined), error ? 12000 : 5000);
  }, []);

  const recents = useCallback(async () => setRecent(await library()), []);

  const openDocument = useCallback(async (id: string) => {
    const nonce = ++openNonce.current;
    try {
      await Promise.all([loadReader(), api(`/documents/${id}/open`, 'POST')]);
      const data = await detail(id);
      if (nonce !== openNonce.current) return;
      const open = () => {
        if (nonce !== openNonce.current) return;
        activeId.current = id;
        setActive(data);
        setFocus({ tab: 'highlights' });
        setSelection(null);
        setJump(null);
      };
      if (id !== activeId.current) changeView('book-open', open);
      else open();
      void recents().catch(() => undefined);
    } catch (error) { report(errorText(error)); }
  }, [recents, report]);

  const importFile = useCallback(async (path?: string) => {
    try {
      const source = path || await window.desktop.chooseFile();
      if (!source) return;
      const opened = await api<DocumentRecord>('/documents/file', 'POST', { path: source });
      await openDocument(opened.id);
    } catch (error) { report(errorText(error)); }
  }, [openDocument, report]);

  const showLibrary = () => {
    const reading = Boolean(activeId.current);
    activeId.current = undefined;
    openNonce.current++;
    const close = () => { setActive(undefined); setSelection(null); };
    if (reading) changeView('book-close', close);
    else close();
    void recents().catch(error => report(errorText(error)));
  };

  useEffect(() => {
    let alive = true;
    void Promise.all([library(), api<Config>('/settings')]).then(([items, config]) => {
      if (!alive) return;
      setRecent(items);
      setSettings(config);
    }).catch(error => { if (alive) report(errorText(error)); }).finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; clearTimeout(noticeTimer.current); };
  }, [report]);

  useEffect(() => window.desktop.onAction((action, path) => {
    if (action === 'link') setDialog('link');
    else if (action === 'open' || action === 'file') void importFile(path);
  }), [importFile]);

  useEffect(() => {
    const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
    const setTheme = () => { document.documentElement.dataset.theme = settings.theme === 'dark' || (settings.theme === 'system' && darkMode.matches) ? 'dark' : 'light'; };
    setTheme();
    darkMode.addEventListener('change', setTheme);
    return () => darkMode.removeEventListener('change', setTheme);
  }, [settings.theme]);

  const refreshActive = useCallback(async () => {
    const id = activeId.current;
    if (!id) return;
    const update = await detail(id);
    if (id === activeId.current) setActive(update);
  }, []);

  async function openArticle() {
    if (!articleUrl.trim() || importing) return;
    setImporting(true);
    try {
      const source = /^https?:/i.test(articleUrl.trim()) ? articleUrl.trim() : `https://${articleUrl.trim()}`;
      const opened = await api<DocumentRecord>('/documents/article', 'POST', { url: source });
      setDialog(current => current === 'link' ? null : current);
      setArticleUrl('');
      await openDocument(opened.id);
    } catch (error) { report(errorText(error)); }
    finally { setImporting(false); }
  }

  async function example() {
    try { const item = await api<DocumentRecord>('/documents/sample', 'POST'); await openDocument(item.id); }
    catch (error) { report(errorText(error)); }
  }

  async function relink() {
    const id = activeId.current;
    if (!id) return;
    try {
      const path = await window.desktop.chooseFile();
      if (!path) return;
      await api(`/documents/${id}/relink`, 'POST', { path });
      await refreshActive();
      report('Original file relinked', false);
    } catch (error) { report(errorText(error)); }
  }

  async function retain() {
    const id = activeId.current;
    if (!id) return;
    try { await api(`/documents/${id}/retain`, 'POST'); await refreshActive(); report('Library copy saved', false); }
    catch (error) { report(errorText(error)); }
  }

  async function backup() {
    try {
      const destination = await window.desktop.chooseBackup();
      if (!destination) return;
      report('Exporting your library…', false);
      await api('/backup', 'POST', { destination });
      report('Complete library backup saved', false);
    } catch (error) { report(errorText(error)); }
  }

  async function savePassage(action: PassageAction) {
    const id = activeId.current;
    if (!id || !selection) return;
    const passage = selection.passage;
    setSelection(null);
    window.getSelection()?.removeAllRanges();
    try {
      const highlight = await api<{ id: string }>(`/documents/${id}/highlights`, 'POST', passage);
      if (id !== activeId.current) return;
      if (action !== 'highlight') {
        setDrawer(true);
        setFocus({ tab: action === 'ask' ? 'chats' : 'highlights', highlightId: highlight.id, note: action === 'note' });
      } else report('Highlight saved', false);
      await refreshActive();
    } catch (error) { report(errorText(error)); }
  }

  const setPosition = useCallback((id: string, position: Position) => {
    void api(`/documents/${id}/position`, 'PATCH', position).catch(() => undefined);
  }, []);

  const goTo = (highlight: Highlight) => setJump({ highlight, request: performance.now() });
  function updateArticle(update: DocumentRecord) {
    setActive(current => current?.document.id === update.id ? { ...current, document: update } : current);
    void recents().catch(() => undefined);
  }
  return <div className="app-shell" onDragEnter={event => {
    if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); dragDepth.current++; setDragging(true); }
  }} onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }} onDragLeave={() => {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }} onDrop={event => {
    event.preventDefault(); dragDepth.current = 0; setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file) { const path = window.desktop.filePath(file); if (path) void importFile(path); }
  }}>
    {!active && <header className="app-toolbar"><div className="app-brand"><BookMarked size={17} /><span>Reader</span></div>
      <div className="top-navigation"><button className="text-button" onClick={showLibrary}><LibraryBig size={15} /> Library</button><span className="toolbar-divider" /><button className="text-button toolbar-file" onClick={() => { void importFile(); }}><FolderOpen size={15} /><span>Open file</span></button><button className="text-button toolbar-link" onClick={() => setDialog('link')}><Link2 size={15} /><span>Open link</span></button></div>
      <div className="toolbar-end"><button className="icon-button" title="Settings" onClick={() => setDialog('settings')}><Settings2 size={17} /></button></div>
    </header>}
    {active ? <div className={`reading-workspace ${drawer ? 'drawer-is-open' : ''}`}>
      <Suspense fallback={<div className="reader-message">Opening document…</div>}>
        <ReaderPane key={active.document.id} detail={active} selection={selection} onDocumentUpdate={updateArticle} onAction={action => { void savePassage(action); }}
          companionOpen={drawer} modalOpen={Boolean(dialog)} actions={{
            library: showLibrary, openFile: () => { void importFile(); }, openArticle: () => setDialog('link'),
            exportLibrary: () => { void backup(); }, relink: () => { void relink(); }, retain: () => { void retain(); },
            settings: () => setDialog('settings'), toggleCompanion: () => setDrawer(value => !value),
          }} events={{ onSelection: setSelection, onPosition: position => setPosition(active.document.id, position), onMissing: report, onHighlight: id => { setDrawer(true); setFocus({ tab: 'highlights', highlightId: id }); }, jump }} />
      </Suspense>
      <div className="drawer-frame" aria-hidden={!drawer} inert={!drawer}><Suspense fallback={null}>
        <SidePanel key={active.document.id} detail={active} focus={focus} defaultAgent={settings.agent} onFocus={setFocus} onClose={() => setDrawer(false)} onJump={goTo} onRefresh={refreshActive} onSettings={() => setDialog('settings')} />
      </Suspense></div>
    </div> : <Library documents={recent} scrollPosition={libraryScroll} onOpen={() => { void importFile(); }} onLink={() => setDialog('link')} onDocument={id => { void openDocument(id); }} onSample={() => { void example(); }} onBackup={() => { void backup(); }} loading={loading} />}
    {dragging && <div className="drop-overlay"><FileText size={30} /><strong>Drop a PDF or EPUB</strong></div>}
    {notice && <div className={`notice ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{!notice.error && <Check size={16} />}<span>{notice.message}</span><button className="icon-button small" title="Dismiss message" onClick={() => setNotice(undefined)}><X size={15} /></button></div>}
    {dialog === 'settings' && <Suspense fallback={null}><Settings settings={settings} onChange={setSettings} onClose={() => setDialog(null)} /></Suspense>}
    {dialog === 'link' && <Modal title="Open article link" className="link-modal" onClose={() => setDialog(null)}>
      <form onSubmit={event => { event.preventDefault(); void openArticle(); }}>
        <header><div><h2>Open a web article</h2><p>Read and highlight the original page.</p></div><button className="icon-button" type="button" title="Close link dialog" onClick={() => setDialog(null)}><X size={18} /></button></header>
        <label htmlFor="article-url">Article URL</label><input id="article-url" type="text" inputMode="url" placeholder="https://example.com/article" autoFocus value={articleUrl} onChange={event => setArticleUrl(event.target.value)} />
        <div className="modal-actions"><button type="button" className="button" onClick={() => setDialog(null)}>{importing ? 'Close' : 'Cancel'}</button><button className="button primary" disabled={!articleUrl.trim() || importing}>{importing ? 'Opening…' : 'Open article'}</button></div>
      </form>
    </Modal>}
  </div>;
}
