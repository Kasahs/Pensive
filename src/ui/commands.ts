// Describes Pensive's commands and translates keyboard input into command IDs.
import { useCallback, useEffect, useRef } from 'react';

const primary = navigator.platform.includes('Mac') ? 'Meta' : 'Control';

export const commandDefinitions = [
  { id: 'focusMode', title: 'Toggle focus mode', keywords: 'distraction free reading', scope: 'reader', shortcuts: [`${primary}+Shift+F`] },
  { id: 'toggleHeader', title: 'Toggle header', keywords: 'toolbar titlebar top show hide', scope: 'reader', shortcuts: [`${primary}+Shift+T`] },
  { id: 'backToLibrary', title: 'Back to library', keywords: 'go back home', scope: 'reader', shortcuts: [`${primary}+[`, 'Backspace'] },
  { id: 'returnToReader', title: 'Return to reader', keywords: 'go forward resume reading last document', scope: 'library', shortcuts: [`${primary}+]`] },
  { id: 'openHighlights', title: 'Open highlights', keywords: 'annotations notes', scope: 'reader', shortcuts: [`${primary}+Shift+H`] },
  { id: 'openChats', title: 'Open chats', keywords: 'conversations ai agent', scope: 'reader', shortcuts: [`${primary}+Shift+C`] },
  { id: 'toggleLeftSidebar', title: 'Toggle left sidebar', keywords: 'contents chapters outline table of contents', scope: 'reader', shortcuts: [`${primary}+Shift+[`] },
  { id: 'toggleRightSidebar', title: 'Toggle right sidebar', keywords: 'reading companion highlights chats panel', scope: 'reader', shortcuts: [`${primary}+Shift+]`] },
  { id: 'searchDocuments', title: 'Search documents', keywords: 'file search quick open library books articles', scope: 'global', shortcuts: [`${primary}+P`] },
  { id: 'commandPalette', title: 'Command palette', keywords: '', scope: 'global', shortcuts: [`${primary}+Shift+P`] },
] as const;

export type CommandId = (typeof commandDefinitions)[number]['id'];
export type CommandHandler = (command: CommandId) => void;

const shortcutCommands = new Map<string, CommandId>();
for (const command of commandDefinitions) {
  for (const shortcut of command.shortcuts) shortcutCommands.set(shortcut, command.id);
}

// The isolated article preload receives these same bindings from the reader.
export const shortcutChords = [...shortcutCommands.keys()];

export function commandForShortcut(chord: string): CommandId | undefined {
  return shortcutCommands.get(chord);
}

export function shortcutLabel(chord: string): string {
  const names: Record<string, string> = { Meta: '⌘', Shift: '⇧', Alt: '⌥', Control: 'Ctrl', Backspace: '⌫' };
  return chord.split('+').map(part => names[part] ?? part).join(primary === 'Meta' ? '' : '+');
}

export function commandKeys(id: CommandId): string {
  return commandDefinitions.find(command => command.id === id)!.shortcuts.join(' ');
}

export function handleCommandShortcut(event: KeyboardEvent, run: CommandHandler): boolean {
  if (event.defaultPrevented || event.isComposing) return false;
  const target = event.composedPath()[0] as HTMLElement | undefined;
  if (!event.metaKey && !event.ctrlKey && !event.altKey &&
    (target?.isContentEditable || target?.closest?.('input, textarea, select, [role="textbox"], dialog'))) return false;

  const key = event.key === '{' ? '[' : event.key === '}' ? ']' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  const chord = [event.metaKey && 'Meta', event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+');
  const command = commandForShortcut(chord);
  if (!command) return false;
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) run(command);
  return true;
}

export function useCommandShortcuts(run: CommandHandler): CommandHandler {
  const latest = useRef(run);
  latest.current = run;
  const invoke = useCallback((command: CommandId) => latest.current(command), []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => handleCommandShortcut(event, invoke);
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [invoke]);
  return invoke;
}
