// Shows a document’s annotations and threads, and streams the active conversation.
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, ChevronDown, ChevronRight, Highlighter, MessageCircle, MessageSquarePlus, NotebookPen, PanelRightClose, Pin, PinOff, Plus, Sparkles, WandSparkles, X } from 'lucide-react';
import { agentNames } from '../../shared/model.js';
import type { AgentId, DocumentDetail, Highlight, Note, Thread, ThreadEvent, Turn } from '../../shared/model.js';
import { api, assetPath, errorText } from '../api.js';
import { useDismissible } from '../dismissal.js';
import { chatCountLabel } from '../reading/selection.js';
import { commandKeys } from '../commands.js';
import type { DrawerFocus } from '../workspace.js';
import { Conversation, Message, MessageContent, PromptInput, Sources } from './elements.js';

const RichReply = lazy(() => import('../rich/RichReply.js'));

function turnHighlight(turn: Turn, highlights: Highlight[]): string | undefined {
  if (turn.context.highlightId) return turn.context.highlightId;
  // Older transcripts only recorded the passage text and location.
  const matches = highlights.filter(mark => mark.quote === turn.context.quote && mark.location === turn.context.location);
  return matches.find(mark => (!turn.context.before || turn.context.before === mark.before) && (!turn.context.after || turn.context.after === mark.after))?.id ?? matches[0]?.id;
}

export default function SidePanel({ detail, focus, defaultAgent, visible, fixed, savingPassage, onFocus, onOpenHighlights, onOpenChats, onToggleFixed, onClose, onJump, onRefresh, onAttach, onSettings }: {
  detail: DocumentDetail; focus: DrawerFocus; defaultAgent: AgentId; visible: boolean; fixed: boolean; savingPassage: boolean;
  onFocus(focus: DrawerFocus): void; onOpenHighlights(): void; onOpenChats(): void; onToggleFixed(): void; onClose(): void; onJump(highlight: Highlight): void; onRefresh(): Promise<void>; onAttach(highlightId: string): void; onSettings(): void;
}) {
  const activeHighlight = detail.highlights.find(mark => mark.id === focus.highlightId);
  const pendingHighlight = detail.highlights.find(mark => mark.id === focus.pendingHighlightId);
  const thread = detail.threads.find(item => item.id === focus.threadId);
  const chatHighlights = (thread?.highlightIds ?? []).flatMap(id => detail.highlights.filter(mark => mark.id === id));
  if (pendingHighlight && !chatHighlights.some(mark => mark.id === pendingHighlight.id)) chatHighlights.push(pendingHighlight);
  const [agent, setAgent] = useState(defaultAgent);
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState(false);
  const [nearby, setNearby] = useState(true);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [newNote, setNewNote] = useState(false);
  const [passageJump, setPassageJump] = useState<{ highlightId: string }>();
  const noteBox = useRef<HTMLTextAreaElement>(null);
  const lastFocus = useRef(focus);
  const latestFocus = useRef(focus);
  const createdThread = useRef<string | undefined>(undefined);
  latestFocus.current = focus;
  const threadId = focus.threadId;
  const highlightId = activeHighlight?.id;
  const relatedThreads = highlightId ? detail.threads.filter(item => item.highlightIds.includes(highlightId)) : [];
  const threadTurns = turns.filter(turn => turn.threadId === threadId);
  const current = threadTurns.at(-1);
  const busy = sending || current?.status === 'streaming';
  const turnHighlights = new Map(threadTurns.map(turn => [turn.id, turnHighlight(turn, chatHighlights)]));
  const transcript = threadTurns.map(turn => ({ time: turn.createdAt, content: <TurnView key={turn.id} turn={turn} highlightId={turnHighlights.get(turn.id)} agent={thread?.agent ?? agent} searching={searching && turn.id === current?.id} documentId={detail.document.id} onSettings={onSettings} /> }));
  for (const mark of chatHighlights) {
    if (mark.id === pendingHighlight?.id) continue;
    const firstUse = threadTurns.find(turn => turnHighlights.get(turn.id) === mark.id);
    const addedAt = thread?.highlightLinks?.find(link => link.highlightId === mark.id)?.addedAt;
    if (firstUse && (!addedAt || !threadTurns.some(turn => turn.createdAt >= addedAt && turn.createdAt < firstUse.createdAt))) continue;
    transcript.push({ time: addedAt ?? '9999-12-31', content: <PassageMessage key={mark.id} context={mark} highlightId={mark.id} /> });
  }
  transcript.sort((a, b) => a.time.localeCompare(b.time));

  useLayoutEffect(() => {
    const previous = lastFocus.current;
    setProblem('');
    if (previous.threadId !== focus.threadId) setPassageJump(undefined);
    if (previous.threadId !== focus.threadId && (!focus.threadId || createdThread.current !== focus.threadId)) setDraft('');
    if (!focus.threadId && focus.pendingHighlightId && previous.pendingHighlightId !== focus.pendingHighlightId) setDraft('');
    if (previous.pendingHighlightId !== focus.pendingHighlightId) setNearby(true);
    if (createdThread.current === focus.threadId) createdThread.current = undefined;
    setNewNote(Boolean(focus.note));
    lastFocus.current = focus;
  }, [focus]);

  useEffect(() => { if (newNote) noteBox.current?.focus(); }, [newNote]);

  useEffect(() => {
    setTurns([]);
    setSearching(false);
    if (!threadId) return;
    const stream = new EventSource(`/v1/threads/${threadId}/events`);
    stream.onmessage = (message: MessageEvent<string>) => {
      const event = JSON.parse(message.data) as ThreadEvent;
      if (event.type === 'snapshot') setTurns(event.turns);
      else if (event.type === 'turn') setTurns(saved => saved.some(item => item.id === event.turn.id) ? saved.map(item => item.id === event.turn.id ? event.turn : item) : [...saved, event.turn]);
      else if (event.type === 'chunk') setTurns(saved => saved.map(item => {
        if (item.id !== event.id || event.offset > item.reply.length) return item;
        // A fresh snapshot can already contain a chunk waiting in the batching timer.
        const reply = item.reply.slice(0, event.offset) + event.text + item.reply.slice(event.offset + event.text.length);
        return { ...item, reply };
      }));
      else if (event.type === 'search') setSearching(event.active);
      else if (event.type === 'title') void onRefresh().catch(() => undefined);
    };
    stream.addEventListener('error', () => {
      void api<Turn[]>(`/threads/${threadId}`).then(saved => { if (stream.readyState !== EventSource.CLOSED) setTurns(saved); }).catch(() => undefined);
    });
    return () => stream.close();
  }, [threadId, onRefresh]);

  function chooseThread(next?: Thread) {
    setProblem('');
    setDraft('');
    setNearby(true);
    onFocus({ tab: 'chats', highlightId: next?.highlightId, threadId: next?.id, pendingHighlightId: next && next.id === threadId ? focus.pendingHighlightId : undefined });
  }

  async function send() {
    if (!draft.trim() || busy) return;
    setProblem('');
    setSending(true);
    let targetId = threadId;
    try {
      if (!targetId) {
        const target = await api<Thread>(`/documents/${detail.document.id}/threads`, 'POST', { highlightId: focus.pendingHighlightId, agent });
        targetId = target.id;
        if (latestFocus.current === focus) {
          createdThread.current = targetId;
          const next = { ...focus, threadId: targetId };
          latestFocus.current = next;
          onFocus(next);
        }
        void onRefresh().catch(() => undefined);
      }
      const accepted = await api<Turn>(`/threads/${targetId}/turns`, 'POST', { question: draft.trim(), nearby, search, highlightId: focus.pendingHighlightId ?? null });
      if (latestFocus.current.threadId === targetId) {
        setTurns(saved => saved.some(item => item.id === accepted.id) ? saved : [...saved, accepted]);
        setDraft(current => current === draft ? '' : current);
        const latest = latestFocus.current;
        if (latest.pendingHighlightId && latest.pendingHighlightId === focus.pendingHighlightId) {
          const next = { ...latest, pendingHighlightId: undefined };
          latestFocus.current = next;
          onFocus(next);
          setNearby(true);
        }
      }
    } catch (error) {
      if (latestFocus.current.threadId === targetId) setProblem(errorText(error));
    }
    finally { setSending(false); }
  }

  async function note(body: string) {
    if (!activeHighlight || !body.trim()) return;
    await api(`/highlights/${activeHighlight.id}/notes`, 'POST', { body });
    setNewNote(false);
    await onRefresh();
  }

  return <aside className="assistant-panel" aria-label="Highlights and AI chats">
    <div className="panel-heading"><div className="panel-heading-icon"><Sparkles size={17} /></div><div><h2>Reading companion</h2><p title={detail.document.title}>{detail.document.title}</p></div>
      <div className="panel-heading-actions">
        <button className="icon-button" aria-label="Fixed sidebar" aria-pressed={fixed} title={fixed ? 'Switch to floating sidebar' : 'Switch to fixed sidebar'} onClick={onToggleFixed}>{fixed ? <PinOff size={16} /> : <Pin size={16} />}</button>
        <button className="icon-button" title="Hide reading companion" onClick={onClose}><PanelRightClose size={17} /></button>
      </div>
    </div>
    <nav className="panel-tabs" aria-label="Reading companion tabs">
      <button className={focus.tab === 'highlights' ? 'selected' : ''} aria-keyshortcuts={commandKeys('openHighlights')} onClick={onOpenHighlights}><Highlighter size={15} /> Highlights <small>{detail.highlights.length}</small></button>
      <button className={focus.tab === 'chats' ? 'selected' : ''} aria-keyshortcuts={commandKeys('openChats')} onClick={onOpenChats}><MessageCircle size={15} /> Chats <small>{detail.threads.length}</small></button>
    </nav>
    {focus.tab === 'highlights' ? <div className="annotation-list">
      {detail.highlights.length === 0 && <div className="panel-empty"><Highlighter size={26} /><h3>Keep a passage</h3><p>Select text in the reading pane to highlight it, write a note, or ask an agent.</p></div>}
      {detail.highlights.map(mark => <section className={`annotation-card ${activeHighlight?.id === mark.id ? 'active' : ''}`} key={mark.id}>
        <button className="annotation-title" aria-expanded={mark.id === activeHighlight?.id} onClick={() => { onFocus({ ...focus, tab: 'highlights', highlightId: mark.id === activeHighlight?.id ? undefined : mark.id, note: false }); onJump(mark); }}>
          <span className="mark-line"><span><Highlighter size={12} /> {mark.location}</span><ArrowUpRight size={14} /></span><span className="annotation-quote">{mark.quote}</span>
          <span className="annotation-meta">{mark.notes.length} {mark.notes.length === 1 ? 'note' : 'notes'} <span>·</span><span className="annotation-chat-count"><MessageCircle size={11} />{chatCountLabel(mark.threadCount)}</span></span>
        </button>
        {activeHighlight?.id === mark.id && <div className="annotation-details">
          {mark.notes.map(entry => <NoteEditor key={entry.id} note={entry} onSaved={onRefresh} />)}
          {newNote && <NoteEditor inputRef={noteBox} onNew={note} onCancel={() => setNewNote(false)} />}
          <div className="annotation-actions">
            <button className="text-button" onClick={() => setNewNote(true)}><Plus size={15} /> Add note</button>
            <button className="text-button accent" onClick={() => { setDraft(''); onFocus({ tab: 'chats', highlightId: mark.id, pendingHighlightId: mark.id }); }}><MessageSquarePlus size={15} /> New AI chat</button>
            <button className="text-button" disabled={!detail.threads.length} onClick={() => onAttach(mark.id)}><MessageCircle size={15} /> Add to chat</button>
          </div>
          {relatedThreads.length > 0 && <ul className="linked-chats" aria-label="Chats linked to this highlight">
            {relatedThreads.map(item => <li key={item.id}><button className="chat-list-item" onClick={() => onFocus({ tab: 'chats', highlightId: mark.id, threadId: item.id, pendingHighlightId: item.id === threadId ? focus.pendingHighlightId : undefined })}>
              <MessageCircle size={14} /><span><strong>{item.title}</strong><small>{agentNames[item.agent]}</small></span>
            </button></li>)}
          </ul>}
        </div>}
      </section>)}
    </div> : focus.chatList ? <>
      <div className="thread-toolbar"><span>Conversations</span><button className="text-button accent" onClick={() => chooseThread()}><Plus size={15} /> New chat</button></div>
      <div className="thread-list" aria-label="Conversations">
        {[...detail.threads].reverse().map(item => <button className="chat-list-item thread-list-item" key={item.id} aria-current={item.id === threadId || undefined} onClick={() => chooseThread(item)}>
          <MessageCircle size={16} /><span><strong>{item.title}</strong><small>{agentNames[item.agent]} · {item.highlightIds.length} {item.highlightIds.length === 1 ? 'highlight' : 'highlights'}</small></span><ChevronRight size={14} />
        </button>)}
        {!detail.threads.length && <div className="panel-empty"><MessageCircle size={26} /><h3>Start a conversation</h3><p>Ask a question about this document or select a passage.</p></div>}
      </div>
    </> : <>
      <div className="thread-toolbar thread-heading">
        <button className="icon-button small" title="Back to conversations" onClick={() => onFocus({ ...focus, chatList: true })}><ArrowLeft size={16} /></button>
        <strong title={thread?.title ?? 'New conversation'}>{thread?.title ?? 'New conversation'}</strong>
      </div>
      <Conversation key={threadId ?? 'draft'} passageJump={passageJump}>
        {!transcript.length && !pendingHighlight && <div className="panel-empty chat-empty"><WandSparkles size={25} /><h3>Ask as you read</h3><p>Talk through an idea with Codex or Grok Build.</p></div>}
        {transcript.map(item => item.content)}
        {pendingHighlight && <PassageMessage key={pendingHighlight.id} context={pendingHighlight} highlightId={pendingHighlight.id}
          onJump={() => onJump(pendingHighlight)} onRemove={() => onFocus({ ...focus, pendingHighlightId: undefined })}
          nearby={nearby} onNearby={setNearby} />}
      </Conversation>
      <div className="chat-compose">
        <ChatHighlights key={threadId ?? 'draft'} highlights={chatHighlights} visible={visible} onJump={mark => setPassageJump({ highlightId: mark.id })} />
        {problem && <div className="panel-error" role="alert">{problem}</div>}
        <PromptInput value={draft} onChange={setDraft} onSend={() => { void send(); }} busy={Boolean(busy)} disabled={savingPassage} search={search} onSearch={setSearch} onStop={() => { if (threadId) void api(`/threads/${threadId}/stop`, 'POST').catch(error => setProblem(errorText(error))); }} footer={
          <label className="agent-select"><Sparkles size={14} /><select value={thread?.agent ?? agent} disabled={Boolean(thread)} aria-label="AI agent" onChange={event => setAgent(event.target.value as AgentId)}><option value="codex">Codex</option><option value="grok">Grok Build</option></select></label>
        } />
      </div>
    </>}
  </aside>;
}

function ChatHighlights({ highlights, visible, onJump }: { highlights: Highlight[]; visible: boolean; onJump(highlight: Highlight): void }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  useDismissible(open && visible, panel, () => setOpen(false), trigger);
  useEffect(() => { if (!visible) setOpen(false); }, [visible]);
  return <div className="chat-highlight-control">
    <button className="chat-highlight-trigger" ref={trigger} aria-expanded={open} aria-controls="chat-highlight-list" onClick={() => setOpen(value => !value)}>
      <Highlighter size={14} /><span>{highlights.length} {highlights.length === 1 ? 'highlight' : 'highlights'}</span><ChevronDown size={13} />
    </button>
    {open && <section className="chat-highlight-popover" id="chat-highlight-list" ref={panel} aria-label="Highlights in this chat">
      {highlights.length ? <ul>
        {highlights.map(mark => <li key={mark.id}><button title="Go to passage in conversation" onClick={() => { onJump(mark); setOpen(false); trigger.current?.focus({ preventScroll: true }); }}>
          <span className="highlight-popover-location"><Highlighter size={12} />{mark.location}<ChevronRight size={13} /></span>
          <span className="highlight-popover-quote">{mark.quote}</span>
        </button></li>)}
      </ul> : <p>No highlights in this chat yet.</p>}
    </section>}
  </div>;
}

function PassageMessage({ context, highlightId, onJump, onRemove, nearby, onNearby }: {
  context: Turn['context']; highlightId?: string; onJump?: () => void; onRemove?: () => void; nearby?: boolean; onNearby?(value: boolean): void;
}) {
  const location = context.location || 'Highlighted passage';
  return <Message role="user">
    <div className={`passage-message${onRemove ? ' pending' : ''}`} data-highlight-id={highlightId} aria-label={onRemove ? 'Passage for next question' : 'Highlighted passage'}>
      <div className="passage-heading">
        {onJump ? <button className="text-button passage-location" onClick={onJump}><Highlighter size={13} />{location}<ArrowUpRight size={12} /></button> :
          <span className="passage-location"><Highlighter size={13} />{location}</span>}
        {onRemove && <button className="icon-button small" title="Remove passage from this prompt" onClick={onRemove}><X size={13} /></button>}
      </div>
      <blockquote>{context.quote}</blockquote>
      {(context.before || context.after) && <details className="passage-nearby">
        <summary>Nearby text</summary>
        {onNearby && <label><input type="checkbox" checked={nearby} onChange={event => onNearby(event.target.checked)} /> Include nearby text</label>}
        {(nearby || !onNearby) && <div>{context.before && <p>{context.before}</p>}{context.after && <p>{context.after}</p>}</div>}
      </details>}
    </div>
  </Message>;
}

function NoteEditor({ note, inputRef, onSaved, onNew, onCancel }: {
  note?: Note; inputRef?: React.Ref<HTMLTextAreaElement>; onSaved?: () => Promise<void>;
  onNew?: (body: string) => Promise<void>; onCancel?: () => void;
}) {
  const [editing, setEditing] = useState(!note);
  const [body, setBody] = useState(note?.body ?? '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    setError('');
    try {
      if (note) { await api(`/notes/${note.id}`, 'PATCH', { revision: note.revision, body }); await onSaved?.(); }
      else await onNew?.(body);
      setEditing(false);
    } catch (failure) { setError(errorText(failure)); }
    finally { setSaving(false); }
  }
  return editing ? <form className="note-editor" onSubmit={event => { event.preventDefault(); void save(); }}><textarea ref={inputRef} value={body} onChange={event => setBody(event.target.value)} aria-label="Note" placeholder="What stood out to you?" rows={3} maxLength={20000} />
    {error && <p role="alert">{error}</p>}<div><button type="button" className="text-button" onClick={() => { if (note) setEditing(false); else onCancel?.(); }}>Cancel</button><button className="button primary small" disabled={!body.trim() || saving}>Save note</button></div></form> :
    <div className="saved-note"><NotebookPen size={14} /><p>{note?.body}</p><button className="text-button" onClick={() => { setBody(note?.body ?? ''); setEditing(true); }}>Edit</button></div>;
}

function TurnView({ turn, highlightId, agent, searching, documentId, onSettings }: { turn: Turn; highlightId?: string; agent: AgentId; searching: boolean; documentId: string; onSettings(): void }) {
  return <>
    {turn.context.quote && <PassageMessage context={turn.context} highlightId={highlightId} />}
    <Message role="user"><MessageContent>{turn.question}</MessageContent></Message>
    <Message role="assistant"><div className="reply-attribution"><Sparkles size={13} />{agentNames[agent]}</div><MessageContent>
      {turn.reply ? <Suspense fallback={<div className="plain-reply">{turn.reply}</div>}><RichReply text={turn.reply} streaming={turn.status === 'streaming'} /></Suspense> : turn.status === 'streaming' && <div className="waiting-reply" role="status"><span />{searching ? 'Searching the web…' : 'Waiting for the agent…'}</div>}
      <Sources items={turn.sources} />
      {turn.results.filter(result => result.files?.length || result.text).length > 0 && <details className="agent-results"><summary>Agent results</summary>{turn.results.map(item => <div key={item.id} className="agent-result"><b>{item.title}</b>{item.text && <pre>{item.text}</pre>}{item.files?.map(file => /^(image\/(?:png|jpeg|webp|avif|gif))$/.test(file.mime) ? <img key={file.digest} src={assetPath(documentId, file.digest)} alt={item.title} loading="lazy" /> : /^audio\/(?:mpeg|ogg|wav)$/.test(file.mime) ? <audio key={file.digest} controls src={assetPath(documentId, file.digest)} /> : <small key={file.digest}>Saved attachment · {file.mime}</small>)}</div>)}</details>}
      {turn.status === 'stopped' && <p className="reply-status">{turn.error || 'Stopped'}</p>}
      {turn.status === 'failed' && <div className="panel-error" role="alert">{turn.error || 'The reply was interrupted.'} <button className="text-button" onClick={onSettings}>Agent settings</button></div>}
    </MessageContent></Message>
  </>;
}
