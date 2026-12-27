// Defines the shared reading layout, navigation and format controls.
import type { RefObject } from 'react';
import type { DocumentRecord, Highlight, ReadingLayout } from '../../shared/model.js';
import type { ReadingEvents } from './selection.js';
import type { Palette } from '../theme/palette.js';

export interface ReadingColours {
  palette: Palette;
  original: boolean;
  dimImages: boolean;
}

export interface ContentsEntry { id: string; title: string; depth: number }
export type PageTurn = -1 | 1;

export interface ReadingNavigation {
  label: string;
  previous: boolean;
  next: boolean;
  contents: ContentsEntry[];
  current?: string;
  pages?: { current: number; count: number; first: number; last: number };
}

export interface ReadingControls {
  turn(step: PageTurn): void;
  goTo(id: string): void;
  openPage?(page: number): void;
  clearSelection?(): void;
}

export interface ReadingViewProps {
  colours: ReadingColours;
  document: DocumentRecord;
  highlights: Highlight[];
  events: ReadingEvents;
  layout: ReadingLayout;
  sidebarWidth: number;
  scale: number;
  controls: RefObject<ReadingControls | null>;
  onNavigation(navigation: ReadingNavigation): void;
  navigationBlocked: boolean;
}

export function pageTurn(event: KeyboardEvent, layout: ReadingLayout): PageTurn | undefined {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing) return;
  if ((event.target as Element | null)?.closest?.('input, textarea, select, [contenteditable], [role="textbox"], [role="dialog"], .drawer-frame')) return;
  if (event.key === 'ArrowLeft' || event.key === 'PageUp' || (layout !== 'scroll' && event.key === 'ArrowUp')) return -1;
  if (event.key === 'ArrowRight' || event.key === 'PageDown' || (layout !== 'scroll' && event.key === 'ArrowDown')) return 1;
}
