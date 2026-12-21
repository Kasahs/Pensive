// Maps native browser selections to stable, format-specific passages and preview text.
import type { Highlight, Passage, Position } from '../../shared/model.js';
import type { CommandHandler } from '../commands.js';

export interface SelectionBox { passage: Passage; x: number; y: number }
export interface Jump { highlight: Highlight; request: number }
export interface HighlightHover { id: string; x: number; y: number }

export interface ReadingEvents {
  onSelection(selection: SelectionBox | null): void;
  onPosition(position: Position): void;
  onMissing(message: string): void;
  onHighlight(id: string): void;
  onCommand: CommandHandler;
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

function originalOffset(text: string, offset: number, separator: string, end = false): number {
  let removed = 0;
  for (const space of text.matchAll(/\s+/g)) {
    const compact = space.index - removed;
    if (compact > offset || (compact === offset && (separator || end))) break;
    removed += space[0].length - separator.length;
  }
  return offset + removed;
}

export function markedRange(root: Element, start: number, end: number, quote: string, context?: { before: string; after: string }): Range | undefined {
  const direct = rangeAt(root, start, end);
  const normal = (value: string) => value.replace(/\s+/g, ' ').trim();
  if (direct && normal(direct.toString()) === normal(quote)) return direct;
  const content = root.textContent ?? '';
  const found = content.indexOf(quote);
  if (found >= 0 && content.indexOf(quote, found + 1) < 0) return rangeAt(root, found, found + quote.length);
  if (!context) return;

  // Article cleanup can change whitespace and text offsets around code without changing the actual passage.
  const compact = content.replace(/\s+/g, ' ');
  const excerpt = normal(quote);
  const before = normal(context.before);
  const after = normal(context.after);
  let best = -1;
  let score = -1;
  if (excerpt) for (let index = compact.indexOf(excerpt); index >= 0; index = compact.indexOf(excerpt, index + 1)) {
    const left = compact.slice(Math.max(0, index - before.length - 1), index).trimEnd();
    const right = compact.slice(index + excerpt.length, index + excerpt.length + after.length + 1).trimStart();
    const confidence = (before && left.endsWith(before) ? before.length : 0) + (after && right.startsWith(after) ? after.length : 0);
    if (confidence > score) { score = confidence; best = index; }
    else if (confidence === score) best = -1;
  }
  if (best >= 0) return rangeAt(root, originalOffset(content, best, ' '), originalOffset(content, best + excerpt.length, ' ', true));

  // Older HTML highlighters could put adjacent source lines into separate elements with no newline.
  const codeQuote = quote.replace(/\s+/g, '');
  if (codeQuote.length < 12) return;
  let match: Range | undefined;
  for (const pre of root.querySelectorAll('pre')) {
    const text = pre.textContent ?? '';
    const code = text.replace(/\s+/g, '');
    const index = code.indexOf(codeQuote);
    if (index < 0) continue;
    if (match || code.indexOf(codeQuote, index + 1) >= 0) return;
    match = rangeAt(pre, originalOffset(text, index, ''), originalOffset(text, index + codeQuote.length, '', true));
  }
  return match;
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
