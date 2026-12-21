// Presents the command registry and the library through the same keyboard-driven picker.
import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Command, FileText, Globe2, Highlighter, ListTree, Maximize2, MessageCircle, PanelRight, PanelTop, Search, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { DocumentRecord } from '../shared/model.js';
import { commandDefinitions, shortcutLabel } from './commands.js';
import type { CommandHandler, CommandId } from './commands.js';
import Modal from './Modal.js';

interface PickerItem {
  id: string;
  label: string;
  Icon: LucideIcon;
  detail?: string;
  keywords?: string;
  shortcuts?: readonly string[];
  disabled?: boolean;
  select(): void;
}

const commandIcons: Record<CommandId, LucideIcon> = {
  focusMode: Maximize2, toggleHeader: PanelTop, backToLibrary: ArrowLeft, returnToReader: ArrowRight,
  openHighlights: Highlighter, openChats: MessageCircle, toggleLeftSidebar: ListTree, toggleRightSidebar: PanelRight,
  searchDocuments: Search, commandPalette: Command,
};
const documentIcons = { article: Globe2, pdf: FileText, epub: BookOpen };
const documentKinds = { article: 'Web article', pdf: 'PDF', epub: 'EPUB' };

export function CommandPalette({ run, enabled, onClose }: {
  run: CommandHandler; enabled(command: CommandId): boolean; onClose(): void;
}) {
  const items: PickerItem[] = commandDefinitions.filter(command => command.id !== 'commandPalette').map(command => ({
    id: command.id, label: command.title, keywords: command.keywords, shortcuts: command.shortcuts,
    Icon: commandIcons[command.id], disabled: !enabled(command.id), select: () => run(command.id),
  }));
  return <Picker title="Command palette" placeholder="Search commands…" items={items} empty="No matching commands." onClose={onClose} />;
}

export function DocumentSearch({ documents, loading, onSelect, onClose }: {
  documents: DocumentRecord[]; loading: boolean; onSelect(id: string): void; onClose(): void;
}) {
  const items: PickerItem[] = documents.map(item => ({
    id: item.id, label: item.title, Icon: documentIcons[item.kind],
    detail: [documentKinds[item.kind], item.byline || item.url, !item.available && 'Relink needed'].filter(Boolean).join(' · '),
    keywords: [item.title + (item.kind === 'article' ? '' : `.${item.kind}`), item.url, item.byline, documentKinds[item.kind]].filter(Boolean).join(' '),
    select: () => onSelect(item.id),
  }));
  const empty = loading ? 'Opening the library…' : documents.length ? 'No matching documents.' : 'Your library is empty.';
  return <Picker title="Search documents" placeholder="Search your library…" items={items} empty={empty} onClose={onClose} />;
}

function Picker({ title, placeholder, items, empty, onClose }: {
  title: string; placeholder: string; items: PickerItem[]; empty: string; onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>();
  const listId = useId();
  const list = useRef<HTMLUListElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const matches = items.filter(item => terms.every(term => `${item.label} ${item.keywords ?? ''}`.toLowerCase().includes(term)));
  const enabled = matches.filter(item => !item.disabled);
  const selected = enabled.find(item => item.id === selectedId) ?? enabled[0];
  const optionId = (id: string) => `${listId}-${id}`;

  useLayoutEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }, [selected?.id, query]);

  function keyboard(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!selected) return;
      const index = enabled.indexOf(selected);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setSelectedId(enabled[(index + step + enabled.length) % enabled.length].id);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      selected?.select();
    }
  }

  return <Modal title={title} className="picker-modal" onClose={onClose}>
    <div className="picker-input">
      <Search size={19} aria-hidden="true" />
      <input autoFocus role="combobox" aria-label={title === 'Command palette' ? 'Search commands' : 'Search documents'}
        aria-expanded="true" aria-controls={listId} aria-autocomplete="list" aria-activedescendant={selected && optionId(selected.id)}
        placeholder={placeholder} value={query} onChange={event => { setQuery(event.target.value); setSelectedId(undefined); }} onKeyDown={keyboard} />
      <button className="icon-button small" title="Close" aria-label={`Close ${title.toLowerCase()}`} onClick={onClose}><X size={17} /></button>
    </div>
    <ul className="picker-results" id={listId} ref={list} role="listbox" aria-label={title}>
      {matches.map(item => <li key={item.id} id={optionId(item.id)} role="option" aria-disabled={item.disabled || undefined}
        aria-selected={selected?.id === item.id} aria-keyshortcuts={item.shortcuts?.join(' ')}
        onMouseMove={() => { if (!item.disabled) setSelectedId(item.id); }} onMouseDown={event => event.preventDefault()}
        onClick={() => { if (!item.disabled) item.select(); }}>
        <item.Icon size={17} aria-hidden="true" />
        <span className="picker-result-copy"><strong>{item.label}</strong>{item.detail && <small>{item.detail}</small>}</span>
        {item.shortcuts && <span className="picker-shortcuts">{item.shortcuts.map(shortcut => <kbd key={shortcut}>{shortcutLabel(shortcut)}</kbd>)}</span>}
      </li>)}
    </ul>
    {!matches.length && <p className="picker-empty" role="status">{empty}</p>}
    <footer className="picker-footer"><span><kbd>↑</kbd> <kbd>↓</kbd> Navigate</span><span><kbd>↵</kbd> Select</span><span><kbd>Esc</kbd> Close</span></footer>
  </Modal>;
}
