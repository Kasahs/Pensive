// Dismisses Pensive's transient surfaces from the app or one of its reading frames.
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';

interface Overlay {
  panel: RefObject<HTMLElement | null>;
  trigger?: RefObject<HTMLElement | null>;
  keepOpen?(target: Node | null): boolean;
  dismiss(): void;
}

const openOverlays: Overlay[] = [];

export function useDismissible(open: boolean, panel: Overlay['panel'], dismiss: () => void, trigger?: Overlay['trigger'], keepOpen?: Overlay['keepOpen']): void {
  const close = useRef(dismiss);
  close.current = dismiss;
  useLayoutEffect(() => {
    if (!open) return;
    const overlay: Overlay = { panel, trigger, keepOpen, dismiss: () => close.current() };
    openOverlays.push(overlay);
    return () => {
      const index = openOverlays.indexOf(overlay);
      if (index >= 0) openOverlays.splice(index, 1);
    };
  }, [open, panel, trigger, keepOpen]);
}

export function dismissOutside(target: Node | null): void {
  if (document.querySelector('dialog:modal')) return;
  for (const overlay of openOverlays.slice().reverse()) {
    if (overlay.panel.current?.contains(target) || overlay.trigger?.current?.contains(target) || overlay.keepOpen?.(target)) return;
    overlay.dismiss();
  }
}

export function dismissEscape(restoreFocus = false): boolean {
  if (document.querySelector('dialog:modal')) return false;
  const overlay = openOverlays.at(-1);
  if (!overlay) return false;
  overlay.dismiss();
  if (restoreFocus || overlay.panel.current?.contains(document.activeElement)) overlay.trigger?.current?.focus({ preventScroll: true });
  return true;
}

export function listenForDismissal(doc: Document, frame?: Element | null): () => void {
  function onPointer(event: PointerEvent) {
    if (openOverlays.length && event.button === 0) dismissOutside(frame ?? event.target as Node | null);
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || !dismissEscape(Boolean(frame))) return;
    event.preventDefault();
    event.stopPropagation();
  }

  // Pointer events inside an isolated response frame do not reach its parent.
  function onBlur() {
    requestAnimationFrame(() => {
      const focused = doc.activeElement;
      if (focused?.matches('.rich-widget iframe')) dismissOutside(focused);
    });
  }

  doc.addEventListener('pointerdown', onPointer, true);
  doc.addEventListener('keydown', onKey);
  if (!frame) doc.defaultView?.addEventListener('blur', onBlur);
  return () => {
    doc.removeEventListener('pointerdown', onPointer, true);
    doc.removeEventListener('keydown', onKey);
    if (!frame) doc.defaultView?.removeEventListener('blur', onBlur);
  };
}
