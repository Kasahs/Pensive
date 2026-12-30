// Connects the library, document workspace, and companion drawer to the local service.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { BookMarked, Check, Command, FileText, FolderOpen, LibraryBig, Link2, MessageCircle, Search, Settings2, X } from 'lucide-react';
import { agentNames, defaultTint } from '../shared/model.js';
import type { DocumentDetail, DocumentRecord, Highlight, Position, Settings as Config } from '../shared/model.js';
import { api, detail, errorText, library } from './api.js';
import { commandDefinitions, commandKeys, useCommandShortcuts } from './commands.js';
import type { CommandId } from './commands.js';
import { CommandPalette, DocumentSearch } from './CommandPalette.js';
import { listenForDismissal } from './dismissal.js';
import Library from './Library.js';
import { createPalette, properties } from './theme/palette.js';
import Modal from './Modal.js';
import UpdateDialog from './UpdateDialog.js';
import type { UpdateState } from '../shared/updates.js';
import type { Jump, SelectionBox } from './reading/selection.js';
import type { PassageAction } from './reading/ReadingPane.js';
import { readingScrollBehavior, watchMotionPreference } from './reading/motion.js';
import { useReadingWorkspace } from './workspace.js';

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
  const [settings, setSettings] = useState<Config>({ agent: 'codex', theme: 'system', tint: defaultTint, motion: 'system', executables: {} });
  const [loading, setLoading] = useState(true);
  const workspace = useReadingWorkspace();
  const { companionOpen: drawer, companionFixed: drawerFixed, focus, resetDocument } = workspace;
  const [selection, setSelection] = useState<SelectionBox | null>(null);
  const [savingPassage, setSavingPassage] = useState(false);
  const [jump, setJump] = useState<Jump | null>(null);
  const [dialog, setDialog] = useState<'link' | 'settings' | null>(null);
  const [picker, setPicker] = useState<'commands' | 'documents' | null>(null);
  const [attachHighlight, setAttachHighlight] = useState<string>();
  const [attaching, setAttaching] = useState(false);
  const [attachProblem, setAttachProblem] = useState('');
  const [articleUrl, setArticleUrl] = useState('');
  const [importing, setImporting] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean }>();
  const [dragging, setDragging] = useState(false);
  const [update, setUpdate] = useState<UpdateState>({ phase: 'disabled', currentVersion: '' });
  const [updateOpen, setUpdateOpen] = useState(false);
  const [dismissedUpdate, setDismissedUpdate] = useState('');
  const criticalUpdate = update.phase === 'ready' && update.required;
  const updateModal = updateOpen || (criticalUpdate && !dialog && !picker && !attachHighlight && !savingPassage);
  useEffect(() => {
    const stop = window.desktop.onUpdate(setUpdate);
    void window.desktop.updateState().then(setUpdate);
    return stop;
  }, []);
  useEffect(() => {
    if (((update.phase === 'ready' && !update.required) || (update.phase === 'error' && update.version)) &&
      dismissedUpdate !== update.version && !dialog && !picker && !attachHighlight && !savingPassage) setUpdateOpen(true);
  }, [update, dismissedUpdate, dialog, picker, attachHighlight, savingPassage]);
  const activeId = useRef<string | undefined>(undefined);
  const lastDocumentId = useRef<string | undefined>(undefined);
  const openNonce = useRef(0);
  const positionSaves = useRef(new Map<string, Promise<void>>());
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
      await positionSaves.current.get(id);
      const data = await detail(id);
      if (nonce !== openNonce.current) return;
      const open = () => {
        if (nonce !== openNonce.current) return;
        activeId.current = id;
        if (lastDocumentId.current !== id) resetDocument();
        lastDocumentId.current = id;
        setActive(data);
        setSelection(null);
        setJump(null);
        setAttachHighlight(undefined);
      };
      if (id !== activeId.current) changeView('book-open', open);
      else open();
      void recents().catch(() => undefined);
    } catch (error) { if (nonce === openNonce.current) report(errorText(error)); }
  }, [recents, report, resetDocument]);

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
    const close = () => {
      if (activeId.current) return;
      setActive(undefined);
      setSelection(null);
      setAttachHighlight(undefined);
    };
    if (reading) changeView('book-close', close);
    else close();
    void recents().catch(error => report(errorText(error)));
  };

  const resumeId = lastDocumentId.current ?? recent[0]?.id;
  function returnToReader() {
    if (!activeId.current && resumeId) void openDocument(resumeId);
  }

  function showDocumentSearch() {
    setPicker(current => current === 'documents' ? null : 'documents');
    void recents().catch(error => report(errorText(error)));
  }

  function showCommandPalette() { setPicker(current => current === 'commands' ? null : 'commands'); }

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

  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = settings.theme === 'system' ? systemDark : settings.theme === 'dark';
  const palettes = useMemo(() => ({
    light: createPalette(settings.tint, false), dark: createPalette(settings.tint, true),
  }), [settings.tint.hue, settings.tint.strength]);

  useLayoutEffect(() => { document.documentElement.dataset.theme = dark ? 'dark' : 'light'; }, [dark]);
  useEffect(() => {
    const darkMode = window.matchMedia('(prefers-color-scheme: dark)');
    const setTheme = () => setSystemDark(darkMode.matches);
    setTheme();
    darkMode.addEventListener('change', setTheme);
    return () => darkMode.removeEventListener('change', setTheme);
  }, []);

  useLayoutEffect(() => watchMotionPreference(settings.motion), [settings.motion]);

  const windowButtonsVisible = !active || workspace.headerVisible;
  useLayoutEffect(() => {
    void window.desktop.setWindowButtonsVisible(windowButtonsVisible).catch(() => undefined);
  }, [windowButtonsVisible]);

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
    if (!id || !selection || savingPassage) return;
    const passage = selection.passage;
    setSavingPassage(true);
    setSelection(null);
    window.getSelection()?.removeAllRanges();
    try {
      const highlight = await api<{ id: string }>(`/documents/${id}/highlights`, 'POST', passage);
      if (id !== activeId.current) return;
      if (action === 'attach') {
        openChatPicker(highlight.id);
      } else if (action !== 'highlight') {
        if (action === 'chat') workspace.showCompanion({ tab: 'chats', highlightId: highlight.id, pendingHighlightId: highlight.id });
        else workspace.showCompanion(current => ({ ...current, tab: 'highlights', highlightId: highlight.id, note: true }));
      } else report('Highlight saved', false);
      await refreshActive();
    } catch (error) { report(errorText(error)); }
    finally { setSavingPassage(false); }
  }

  function openChatPicker(highlightId: string) {
    setAttachProblem('');
    setAttachHighlight(highlightId);
  }

  async function attachToChat(threadId: string) {
    const documentId = activeId.current;
    const highlightId = attachHighlight;
    if (!highlightId || attaching) return;
    setAttaching(true);
    setAttachProblem('');
    try {
      await api(`/threads/${threadId}/highlights`, 'POST', { highlightId });
      if (activeId.current !== documentId) return;
      await refreshActive();
      if (activeId.current !== documentId) return;
      setAttachHighlight(undefined);
      workspace.showCompanion({ tab: 'chats', highlightId, threadId, pendingHighlightId: highlightId });
    } catch (error) { setAttachProblem(errorText(error)); }
    finally { setAttaching(false); }
  }

  const setPosition = useCallback((id: string, position: Position) => {
    const previous = positionSaves.current.get(id) ?? Promise.resolve();
    const save = previous.then(() => api(`/documents/${id}/position`, 'PATCH', position)).then(() => undefined, () => undefined);
    positionSaves.current.set(id, save);
    void save.then(() => { if (positionSaves.current.get(id) === save) positionSaves.current.delete(id); });
  }, []);

  const goTo = (highlight: Highlight) => setJump({ highlight, request: performance.now() });
  function updateArticle(update: DocumentRecord) {
    setActive(current => current?.document.id === update.id ? { ...current, document: update } : current);
    void recents().catch(() => undefined);
  }

  const commandHandlers: Record<CommandId, () => void> = {
    focusMode: workspace.toggleFocusMode, toggleHeader: workspace.toggleHeader,
    backToLibrary: showLibrary, returnToReader, openHighlights: workspace.openHighlights, openChats: workspace.openChats,
    toggleLeftSidebar: workspace.toggleContents, toggleRightSidebar: workspace.toggleCompanion,
    searchDocuments: showDocumentSearch, commandPalette: showCommandPalette,
  };

  function commandEnabled(id: CommandId): boolean {
    const scope = commandDefinitions.find(command => command.id === id)?.scope;
    return scope === 'global' || (scope === 'reader' ? Boolean(active) : !active && Boolean(resumeId));
  }

  function dispatchCommand(id: CommandId) {
    if (dialog || attachHighlight || updateModal || !commandEnabled(id)) return;
    if (id !== 'searchDocuments' && id !== 'commandPalette') setPicker(null);
    commandHandlers[id]();
  }

  const runCommand = useCommandShortcuts(dispatchCommand);

  function selectDocument(id: string) {
    setPicker(null);
    if (activeId.current !== id) void openDocument(id);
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
    <style>{`:root{${properties(palettes.light)}}:root[data-theme="dark"]{${properties(palettes.dark)}}`}</style>
    {!active && <header className="app-toolbar"><div className="app-brand"><BookMarked size={17} /><span>Pensive</span></div>
      <div className="top-navigation"><button className="text-button" onClick={showLibrary}><LibraryBig size={15} /> Library</button><span className="toolbar-divider" /><button className="text-button toolbar-file" onClick={() => { void importFile(); }}><FolderOpen size={15} /><span>Open file</span></button><button className="text-button toolbar-link" onClick={() => setDialog('link')}><Link2 size={15} /><span>Open link</span></button></div>
      <div className="toolbar-end"><button className="icon-button" title="Search documents" aria-keyshortcuts={commandKeys('searchDocuments')} onClick={commandHandlers.searchDocuments}><Search size={17} /></button><button className="icon-button" title="Command palette" aria-keyshortcuts={commandKeys('commandPalette')} onClick={commandHandlers.commandPalette}><Command size={17} /></button><button className="icon-button" title="Settings" onClick={() => setDialog('settings')}><Settings2 size={17} /></button></div>
    </header>}
    {active ? <div className={`reading-workspace${drawer ? ' drawer-is-open' : ''}${drawerFixed ? ' drawer-is-fixed' : ''}`}>
      <Suspense fallback={<div className="reader-message">Opening document…</div>}>
        <ReaderPane palette={dark ? palettes.dark : palettes.light} key={active.document.id} detail={active} selection={selection} onDocumentUpdate={updateArticle} onAction={action => { void savePassage(action); }}
          companionOpen={drawer} contentsOpen={workspace.contentsOpen} headerVisible={workspace.headerVisible} focusMode={workspace.focusMode} modalOpen={Boolean(dialog || attachHighlight || picker)} actions={{
            library: commandHandlers.backToLibrary, openFile: () => { void importFile(); }, openArticle: () => setDialog('link'),
            exportLibrary: () => { void backup(); }, relink: () => { void relink(); }, retain: () => { void retain(); },
            settings: () => setDialog('settings'), toggleCompanion: commandHandlers.toggleRightSidebar, toggleContents: commandHandlers.toggleLeftSidebar, closeContents: workspace.closeContents,
            toggleFocusMode: commandHandlers.focusMode, toggleHeader: commandHandlers.toggleHeader, searchDocuments: commandHandlers.searchDocuments, commandPalette: commandHandlers.commandPalette,
          }} events={{ onSelection: setSelection, onPosition: position => setPosition(active.document.id, position), onMissing: report, onHighlight: id => workspace.showCompanion(current => ({ ...current, tab: 'highlights', highlightId: id, note: false })), onCommand: runCommand, jump }} />
      </Suspense>
      <div className="drawer-frame" aria-hidden={!drawer} inert={!drawer}><Suspense fallback={null}>
        <SidePanel key={active.document.id} detail={active} focus={focus} defaultAgent={settings.agent} visible={drawer} fixed={drawerFixed} savingPassage={savingPassage} onFocus={workspace.setFocus} onOpenHighlights={commandHandlers.openHighlights} onOpenChats={commandHandlers.openChats} onToggleFixed={workspace.toggleCompanionFixed} onClose={workspace.closeCompanion} onJump={goTo} onRefresh={refreshActive} onAttach={openChatPicker} onSettings={() => setDialog('settings')} />
      </Suspense></div>
    </div> : <Library documents={recent} scrollPosition={libraryScroll} onOpen={() => { void importFile(); }} onLink={() => setDialog('link')} onDocument={id => { void openDocument(id); }} onSample={() => { void example(); }} onBackup={() => { void backup(); }} loading={loading} />}
    {dragging && <div className="drop-overlay"><FileText size={30} /><strong>Drop a PDF or EPUB</strong></div>}
    {notice && <div className={`notice ${notice.error ? 'error' : ''}`} role={notice.error ? 'alert' : 'status'}>{!notice.error && <Check size={16} />}<span>{notice.message}</span><button className="icon-button small" title="Dismiss message" onClick={() => setNotice(undefined)}><X size={15} /></button></div>}
    {picker === 'commands' && <CommandPalette run={runCommand} enabled={commandEnabled} onClose={() => setPicker(null)} />}
    {picker === 'documents' && <DocumentSearch documents={recent} loading={loading} onSelect={selectDocument} onClose={() => setPicker(null)} />}
    {dialog === 'settings' && <Suspense fallback={null}><Settings settings={settings} onChange={setSettings} onClose={() => setDialog(null)} update={update} onUpdates={() => { setDialog(null); setUpdateOpen(true); void window.desktop.checkForUpdates(); }} /></Suspense>}
    {updateModal && <UpdateDialog state={update} onClose={() => { setUpdateOpen(false); setDismissedUpdate(update.version ?? ''); }}
      onInstall={async () => {
        ++openNonce.current;
        activeId.current = undefined;
        flushSync(() => setActive(undefined));
        await Promise.all(positionSaves.current.values());
        await window.desktop.installUpdate();
      }}
      onQuit={async () => {
        ++openNonce.current;
        activeId.current = undefined;
        flushSync(() => setActive(undefined));
        await Promise.all(positionSaves.current.values());
        await window.desktop.quitForUpdate();
      }} />}
    {active && attachHighlight && <Modal title="Add to chat" className="link-modal" onClose={() => { if (!attaching) setAttachHighlight(undefined); }}>
      <header><h2>Add to chat</h2><button className="icon-button" title="Close chat picker" disabled={attaching} onClick={() => setAttachHighlight(undefined)}><X size={18} /></button></header>
      <div className="attach-chat-list" aria-label="Chats for this document">
        {[...active.threads].sort((a, b) => Number(b.id === focus.threadId) - Number(a.id === focus.threadId)).map(thread => (
          <button className="chat-list-item" key={thread.id} disabled={attaching} onClick={() => { void attachToChat(thread.id); }}>
            <MessageCircle size={15} /><span><strong>{thread.title}</strong><small>{agentNames[thread.agent]}{thread.id === focus.threadId && ' · Current chat'}{thread.highlightIds.includes(attachHighlight) && ' · Already linked'}</small></span>
          </button>
        ))}
        {active.threads.length === 0 && <p>This document has no chats yet.</p>}
      </div>
      {attachProblem && <div className="panel-error" role="alert">{attachProblem}</div>}
    </Modal>}
    {dialog === 'link' && <Modal title="Open article link" className="link-modal" onClose={() => setDialog(null)}>
      <form onSubmit={event => { event.preventDefault(); void openArticle(); }}>
        <header><div><h2>Open a web article</h2><p>Read and highlight the original page.</p></div><button className="icon-button" type="button" title="Close link dialog" onClick={() => setDialog(null)}><X size={18} /></button></header>
        <label htmlFor="article-url">Article URL</label><input id="article-url" type="text" inputMode="url" placeholder="https://example.com/article" autoFocus value={articleUrl} onChange={event => setArticleUrl(event.target.value)} />
        <div className="modal-actions"><button type="button" className="button" onClick={() => setDialog(null)}>{importing ? 'Close' : 'Cancel'}</button><button className="button primary" disabled={!articleUrl.trim() || importing}>{importing ? 'Opening…' : 'Open article'}</button></div>
      </form>
    </Modal>}
  </div>;
}
