// Adapts simple PDF text at paint time, without filtering a page's photos, diagrams or selection overlay.
import { OPS } from 'pdfjs-dist';
import type { PDFPageProxy } from 'pdfjs-dist';
import type { StructTreeNode } from 'pdfjs-dist/types/src/display/api.js';
import type { ReadingColours } from '../reading/navigation.js';
import type { ColourRole } from './palette.js';
import { contrast, readableInk } from './palette.js';

const textOps = new Set<number>([OPS.showText, OPS.showSpacedText, OPS.nextLineShowText, OPS.nextLineSetSpacingShowText]);
const images = new Set<number>([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup, OPS.paintImageXObjectRepeat]);
const complex = new Set<number>([OPS.beginGroup, OPS.shadingFill, OPS.setFillColorN, OPS.setStrokeColorN, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectRepeat]);

function markedRoles(root: StructTreeNode | null) {
  const result = new Map<number, string>();
  const visit = (node: StructTreeNode, inherited: string) => {
    const role = /^(H[1-6]?|Code|Link|Caption|Note|Figure|Formula|Artifact)$/.test(node.role) ? node.role : inherited;
    for (const child of node.children) {
      if ('role' in child) visit(child, role);
      else if (child.type === 'content') {
        const id = /_mc(\d+)$/.exec(child.id);
        if (id) result.set(Number(id[1]), role);
      }
    }
  };
  if (root) visit(root, '');
  return result;
}

function textRole(tag: string): ColourRole | undefined {
  if (/^H[1-6]?$/.test(tag)) return 'ink';
  if (tag === 'Caption' || tag === 'Note') return 'muted';
  if (tag === 'Link') return 'accent-ink';
  if (tag === 'Code') return 'syntax-name';
  if (tag === 'Figure' || tag === 'Formula' || tag === 'Artifact') return undefined;
  return 'text';
}

export async function pdfColours(page: PDFPageProxy, canvas: HTMLCanvasElement, colours: ReadingColours) {
  if (colours.original) return {};
  const { palette } = colours;
  const { fnArray, argsArray } = await page.getOperatorList();
  const hasImage = fnArray.some(op => images.has(op));
  const hasText = fnArray.some(op => textOps.has(op));
  if (!hasText) return { scan: hasImage && !fnArray.includes(OPS.constructPath) };
  // Masks, layered transparency and dense illustrations need the exact
  // publisher surface. An invisible OCR layer doesn't identify printable ink.
  if (fnArray.some(op => complex.has(op))) return {};
  if (fnArray.some((op, i) => op === OPS.setTextRenderingMode && argsArray[i][0] === 3)) return { scan: hasImage };
  const tagged = fnArray.includes(OPS.beginMarkedContentProps);
  const roles = tagged ? markedRoles(await page.getStructTree().catch(() => null)) : new Map<number, string>();
  const stack: string[] = [];
  const paints = new Map<number, ColourRole>();
  let paths = 0;
  let glyphs = 0;
  for (const [index, op] of fnArray.entries()) {
    const args = argsArray[index];
    if (op === OPS.beginMarkedContentProps || op === OPS.beginMarkedContent) {
      stack.push(roles.get(args[1]) || args[0] || '');
    } else if (op === OPS.endMarkedContent) stack.pop();
    else if (textOps.has(op)) {
      if (stack.includes('Figure') || stack.includes('Formula')) continue;
      const tag = stack.findLast(value => value && value !== 'Span') ?? '';
      const role = textRole(tag);
      if (role) {
        paints.set(index, role);
        glyphs += args[0]?.length ?? 0;
      }
    } else if (op === OPS.constructPath) {
      paths++;
      const bounds = args[2] as number[] | null;
      if (!bounds || stack.includes('Figure')) continue;
      const [x, y, right, top] = bounds;
      // Distinguish a neutral page or text panel from general illustration
      // paths. PDF.js packs a rectangle as move + three lines + close.
      if (args[0] !== OPS.fill || args[1]?.[0]?.length !== 13) continue;
      const width = right - x;
      const height = top - y;
      if (width >= .95 * (page.view[2] - page.view[0]) && height >= .95 * (page.view[3] - page.view[1])) paints.set(index, 'paper');
      else if (width >= 60 && height >= 12) paints.set(index, 'soft');
      else if (Math.min(width, height) <= 2 && Math.max(width, height) >= 45) paints.set(index, 'rule');
    }
  }
  if (!glyphs || paths > 350 || (hasImage && glyphs < 40 && !roles.size)) return {};
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return {};
  const ctx = context;
  const matches = new Map<string, string>();
  function replacement(ink: string, role: ColourRole) {
    if (role === 'rule') return ink === '#000000' ? palette.rule : ink;
    if (role === 'paper' || role === 'soft') {
      const channels = [1, 3, 5].map(offset => parseInt(ink.slice(offset, offset + 2), 16));
      return Math.min(...channels) >= 220 && Math.max(...channels) - Math.min(...channels) <= 12 ? palette[role] : ink;
    }
    if (ink === '#000000') return palette[role];
    const surface = contrast(ink, palette.paper) < contrast(ink, palette.soft) ? palette.paper : palette.soft;
    return readableInk(ink, surface, palette[role]);
  }
  let previous: string | undefined;
  // PDF.js calls operationsFilter immediately before each operator. Change only
  // the paint of this one operation, restoring it before save/restore, shapes
  // or images. Returning true preserves every original glyph and transform.
  function operationsFilter(index: number) {
    if (previous !== undefined) { ctx.fillStyle = previous; previous = undefined; }
    const role = paints.get(index);
    if (!role) return true;
    const ink = ctx.fillStyle;
    if (typeof ink !== 'string' || !/^#[0-9a-f]{6}$/i.test(ink)) return true;
    const key = ink + role;
    const colour = matches.get(key) ?? replacement(ink, role);
    matches.set(key, colour);
    if (colour !== ink) {
      previous = ink;
      ctx.fillStyle = colour;
    }
    return true;
  }
  return { background: palette.paper, operationsFilter };
}
