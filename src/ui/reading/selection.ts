// Maps native browser selections to stable, format-specific passages and preview text.
import type { Highlight, Passage, Position } from '../../shared/model.js';

export interface SelectionBox { passage: Passage; x: number; y: number }
export interface Jump { highlight: Highlight; request: number }
export interface HighlightHover { id: string; x: number; y: number }

export interface ReadingEvents {
  onSelection(selection: SelectionBox | null): void;
  onPosition(position: Position): void;
  onMissing(message: string): void;
  onHighlight(id: string): void;
  onHighlightHover?(hover: HighlightHover | null): void;
  jump: Jump | null;
}

export function chatCountLabel(count: number): string {
  return `${count} ${count === 1 ? 'chat' : 'chats'}`;
}

export function containsPoint(rects: Iterable<DOMRect>, x: number, y: number): boolean {
  for (const rect of rects) {
    if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return true;
  }
  return false;
}

export function offsets(root: Element, selection: Range): { start: number; end: number } {
  const before = root.ownerDocument.createRange();
  before.selectNodeContents(root);
  if (root.contains(selection.startContainer)) before.setEnd(selection.startContainer, selection.startOffset);
  else before.collapse(true);
  const start = before.toString().length;
  if (root.contains(selection.endContainer)) before.setEnd(selection.endContainer, selection.endOffset);
  else before.selectNodeContents(root);
  return { start, end: before.toString().length };
}

export function rangeAt(root: Element, start: number, end: number): Range | undefined {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = root.ownerDocument.createRange();
  let cursor = 0;
  let from = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0;
    if (!from && start >= cursor && start <= cursor + length) { range.setStart(node, start - cursor); from = true; }
    if (from && end >= cursor && end <= cursor + length) { range.setEnd(node, end - cursor); return range; }
    cursor += length;
  }
}

export function markedRange(root: Element, start: number, end: number, quote: string): Range | undefined {
  const direct = rangeAt(root, start, end);
  const normal = (value: string) => value.replace(/\s+/g, ' ').trim();
  if (direct && normal(direct.toString()) === normal(quote)) return direct;
  const content = root.textContent ?? '';
  const found = content.indexOf(quote);
  if (found >= 0 && content.indexOf(quote, found + 1) < 0) return rangeAt(root, found, found + quote.length);
}

export function nearby(root: Element, range: Range): { before: string; after: string } {
  const text = root.textContent ?? '';
  const { start, end } = offsets(root, range);
  // Preserve meaningful paragraph boundaries when a format supplies them.
  const side = (node: Node, boundary: number, prior: boolean) => {
    const element = node instanceof Element ? node : node.parentElement;
    const block = element?.closest('p, li, blockquote, h1, h2, h3, h4, pre, td');
    const local = block?.textContent ?? '';
    const scope = block && root.contains(block) && local.trim() ? offsets(root, (() => {
      const blockRange = root.ownerDocument.createRange();
      blockRange.selectNodeContents(block);
      return blockRange;
    })()) : undefined;
    let result = prior ? text.slice(Math.max(0, boundary - 1000), boundary) : text.slice(boundary, boundary + 1000);
    if (scope && prior) result = text.slice(Math.max(scope.start, boundary - 1000), boundary);
    if (scope && !prior) result = text.slice(boundary, Math.min(scope.end, boundary + 1000));
    if (!result.trim() && scope && block) {
      const neighbor = prior ? block.previousElementSibling : block.nextElementSibling;
      if (neighbor && root.contains(neighbor)) result = prior ? (neighbor.textContent ?? '').slice(-1000) : (neighbor.textContent ?? '').slice(0, 1000);
    }
    return result.replace(/\s+/g, ' ').trim();
  };
  return { before: side(range.startContainer, start, true), after: side(range.endContainer, end, false) };
}

export function selectionBox(range: Range, passage: Passage, frame?: Element): SelectionBox {
  const rect = range.getBoundingClientRect();
  const origin = frame?.getBoundingClientRect();
  return { passage, x: rect.left + rect.width / 2 + (origin?.left ?? 0), y: rect.top + (origin?.top ?? 0) };
}
