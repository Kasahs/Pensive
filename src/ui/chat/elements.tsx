// Adapts the Vercel AI Elements Chat, Message, Prompt Input, and Sources patterns for Pensive.
// The shadcn/ui patterns are editable React source: https://ui.shadcn.com/docs/ai-elements
import { createContext, useContext, useLayoutEffect } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { ArrowDown, ArrowUp, ArrowUpRight, Globe2, Square } from 'lucide-react';
import type { Source } from '../../shared/model.js';
import { openLink } from '../api.js';
import { readingScrollBehavior } from '../reading/motion.js';

export function Conversation({ children, passageJump }: { children: ReactNode; passageJump?: { highlightId: string } }) {
  return <StickToBottom className="chat-transcript" initial="instant" resize="smooth" role="log" aria-label="Conversation">
    <StickToBottom.Content className="chat-transcript-content">{children}</StickToBottom.Content><PassageJump request={passageJump} /><ScrollToLatest />
  </StickToBottom>;
}

function PassageJump({ request }: { request?: { highlightId: string } }) {
  const { scrollRef, stopScroll } = useStickToBottomContext();
  useLayoutEffect(() => {
    const viewport = scrollRef.current;
    const passage = request && viewport?.querySelector(`[data-highlight-id="${CSS.escape(request.highlightId)}"]`);
    if (!viewport || !passage) return;
    stopScroll();
    viewport.scrollTo({ top: viewport.scrollTop + passage.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 12, behavior: readingScrollBehavior() });
  }, [request, scrollRef, stopScroll]);
  return null;
}

function ScrollToLatest() {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  return <button hidden={isAtBottom} className="icon-button chat-scroll-latest" aria-label="Scroll to latest reply" onClick={() => { void scrollToBottom(); }}><ArrowDown size={16} /></button>;
}

const MessageRole = createContext<'user' | 'assistant'>('assistant');

export function Message({ role, children }: { role: 'user' | 'assistant'; children: ReactNode }) {
  return <MessageRole.Provider value={role}><div className={`chat-message ${role}`} data-message-role={role}>{children}</div></MessageRole.Provider>;
}

export function MessageContent({ children }: { children: ReactNode }) {
  return <div className={useContext(MessageRole) === 'user' ? 'message-bubble' : 'message-reply'}>{children}</div>;
}

export function PromptInput({ value, onChange, onSend, onStop, busy, disabled, search, onSearch, footer }: {
  value: string; onChange(value: string): void; onSend(): void; onStop(): void;
  busy: boolean; disabled: boolean; search: boolean; onSearch(value: boolean): void; footer: ReactNode;
}) {
  function submit(event: FormEvent) { event.preventDefault(); if (value.trim() && !busy && !disabled) onSend(); }
  function keyboard(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (value.trim() && !busy && !disabled) onSend();
    }
  }
  return <form className="prompt-input" onSubmit={submit}>
    <textarea value={value} disabled={disabled} onChange={event => onChange(event.target.value)} onKeyDown={keyboard} placeholder="Ask about what you’re reading…" aria-label="Question for the agent" maxLength={20000} rows={2} />
    <div className="prompt-footer"><div className="prompt-options">{footer}<button type="button" className="prompt-search" aria-pressed={search} onClick={() => onSearch(!search)} title="Search web"><Globe2 size={15} /><span>Web</span></button></div>
      {busy ? <button type="button" className="prompt-send primary" onClick={onStop} title="Stop reply"><Square size={13} fill="currentColor" /></button> : <button type="submit" className="prompt-send primary" disabled={!value.trim() || disabled} title="Send question"><ArrowUp size={18} /></button>}
    </div>
  </form>;
}

export function Sources({ items }: { items: Source[] }) {
  if (!items.length) return null;
  return <details className="message-sources" open><summary>Sources <span>{items.length}</span></summary><div>
    {items.map(link => <a href={link.url} key={link.url} onClick={event => { event.preventDefault(); openLink(link.url); }}>
      <Globe2 size={14} /><span><b>{link.title}</b><small>{new URL(link.url).hostname}</small></span><ArrowUpRight size={13} />
    </a>)}
  </div></details>;
}
