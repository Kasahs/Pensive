// Owns the reader's chrome and companion state, independently of its controls and shortcuts.
import { useCallback, useState } from 'react';

export interface DrawerFocus {
  tab: 'highlights' | 'chats';
  chatList?: boolean;
  highlightId?: string;
  threadId?: string;
  note?: boolean;
  pendingHighlightId?: string;
}

interface Visibility {
  headerVisible: boolean;
  contentsOpen: boolean;
  companionOpen: boolean;
}

interface Workspace extends Visibility {
  focusRestore?: Visibility;
  companionFixed: boolean;
  focus: DrawerFocus;
}

export function useReadingWorkspace() {
  const [state, setState] = useState<Workspace>({
    headerVisible: true, contentsOpen: false, companionOpen: false, companionFixed: false,
    focus: { tab: 'highlights' },
  });

  function toggleFocusMode() {
    setState(current => {
      if (current.focusRestore) return { ...current, ...current.focusRestore, focusRestore: undefined };
      const { headerVisible, contentsOpen, companionOpen } = current;
      return { ...current, focusRestore: { headerVisible, contentsOpen, companionOpen }, headerVisible: false, contentsOpen: false, companionOpen: false };
    });
  }

  function toggleHeader() { setState(current => ({ ...current, headerVisible: !current.headerVisible })); }
  function toggleContents() { setState(current => ({ ...current, contentsOpen: !current.contentsOpen })); }
  function closeContents() { setState(current => current.contentsOpen ? { ...current, contentsOpen: false } : current); }
  function toggleCompanion() { setState(current => ({ ...current, companionOpen: !current.companionOpen })); }
  function closeCompanion() { setState(current => current.companionOpen ? { ...current, companionOpen: false } : current); }
  function toggleCompanionFixed() { setState(current => ({ ...current, companionFixed: !current.companionFixed })); }

  function setFocus(focus: DrawerFocus) { setState(current => ({ ...current, focus })); }

  function showCompanion(focus: DrawerFocus | ((previous: DrawerFocus) => DrawerFocus)) {
    setState(current => ({ ...current, companionOpen: true, focus: typeof focus === 'function' ? focus(current.focus) : focus }));
  }

  function openHighlights() { showCompanion(current => ({ ...current, tab: 'highlights', note: false })); }
  function openChats() { showCompanion(current => ({ ...current, tab: 'chats', chatList: true, note: false })); }

  const resetDocument = useCallback(() => {
    setState(current => ({
      ...current, contentsOpen: false, focus: { tab: 'highlights' },
      focusRestore: current.focusRestore && { ...current.focusRestore, contentsOpen: false },
    }));
  }, []);

  return {
    ...state, focusMode: Boolean(state.focusRestore),
    toggleFocusMode, toggleHeader, toggleContents, closeContents, toggleCompanion, closeCompanion,
    toggleCompanionFixed, setFocus, showCompanion, openHighlights, openChats, resetDocument,
  };
}
