// Renders PDF.js link annotations and resolves their destinations for Pensive's page controls.
import { AnnotationLayer, AnnotationType } from 'pdfjs-dist';
import type { PageViewport, PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { AnnotationLayerParameters } from 'pdfjs-dist/types/src/display/annotation_layer';
import { openLink, webLink } from '../api.js';

export type PdfOutline = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>;
export type PdfDestination = NonNullable<PdfOutline[number]['dest']>;
export type PdfLocation = { page: number; x?: number; y?: number };

export const pdfPageActions = ['NextPage', 'PrevPage', 'FirstPage', 'LastPage', 'GoBack', 'GoForward'] as const;
export type PdfPageAction = typeof pdfPageActions[number];
export interface PdfLinkActions {
  destination(destination: PdfDestination): void;
  pageAction(action: PdfPageAction): void;
}

async function readPdfDestination(pdf: PDFDocumentProxy, destination: PdfDestination) {
  const resolved = typeof destination === 'string' ? await pdf.getDestination(destination) : destination;
  if (!resolved?.length) throw new Error('Missing PDF destination.');
  const [reference] = resolved;
  const page = 1 + (typeof reference === 'number' ? reference : await pdf.getPageIndex(reference));
  if (!Number.isInteger(page) || page < 1 || page > pdf.numPages) throw new Error('Invalid PDF destination.');
  return { page, resolved };
}

export async function pdfDestinationPage(pdf: PDFDocumentProxy, destination: PdfDestination): Promise<number> {
  return (await readPdfDestination(pdf, destination)).page;
}

export async function resolvePdfDestination(pdf: PDFDocumentProxy, destination: PdfDestination): Promise<PdfLocation> {
  const { page, resolved } = await readPdfDestination(pdf, destination);
  const kind = resolved[1];
  let left: number | undefined;
  let top: number | undefined;
  switch (kind?.name) {
    case 'XYZ': left = resolved[2]; top = resolved[3]; break;
    case 'FitR': left = resolved[2]; top = resolved[5]; break;
    case 'FitH':
    case 'FitBH': top = resolved[2]; break;
    case 'FitV':
    case 'FitBV': left = resolved[2]; break;
  }
  const hasX = typeof left === 'number' && Number.isFinite(left);
  const hasY = typeof top === 'number' && Number.isFinite(top);
  if (!hasX && !hasY) return { page };

  const target = await pdf.getPage(page);
  const viewport = target.getViewport({ scale: 1 });
  const [x, y] = viewport.convertToViewportPoint(hasX ? left! : target.view[0], hasY ? top! : target.view[3]);
  const clamp = (value: number) => Math.max(0, Math.min(1, value));
  // Rotated pages exchange the horizontal and vertical PDF axes.
  const turned = viewport.rotation % 180 !== 0;
  return { page, x: (turned ? hasY : hasX) ? clamp(x / viewport.width) : undefined, y: (turned ? hasX : hasY) ? clamp(y / viewport.height) : undefined };
}

export async function renderPdfLinks(host: HTMLElement, page: PDFPageProxy, viewport: PageViewport, actions: PdfLinkActions, signal: AbortSignal): Promise<void> {
  const annotations = (await page.getAnnotations({ intent: 'display' })).flatMap(item => {
    if (item.annotationType !== AnnotationType.LINK) return [];
    const url = typeof item.url === 'string' ? webLink(item.url)?.href : undefined;
    const dest = (typeof item.dest === 'string' || Array.isArray(item.dest)) ? item.dest : undefined;
    const action = pdfPageActions.find(name => name === item.action);
    if (!url && !dest && !action) return [];
    // Give the PDF.js layer only web links and reading destinations.
    return [{ ...item, url, dest, action, attachment: undefined, setOCGState: undefined }];
  });
  if (signal.aborted || !annotations.length) return;

  const linkMethods: Pick<AnnotationLayerParameters['linkService'], 'getDestinationHash' | 'getAnchorUrl' | 'goToDestination' | 'executeNamedAction' | 'addLinkAttributes'> = {
    getDestinationHash: () => '#',
    getAnchorUrl: () => '#',
    async goToDestination(destination: PdfDestination) { actions.destination(destination); },
    executeNamedAction(action: string) {
      const supported = pdfPageActions.find(name => name === action);
      if (supported) actions.pageAction(supported);
    },
    addLinkAttributes(link: HTMLAnchorElement, url: string) {
      link.href = url;
      link.rel = 'noopener noreferrer';
      const open = (event: MouseEvent) => {
        if (event.type === 'auxclick' && event.button !== 1) return;
        event.preventDefault();
        openLink(url);
      };
      link.addEventListener('click', open);
      link.addEventListener('auxclick', open);
    },
  };
  const linkService = linkMethods as AnnotationLayerParameters['linkService'];
  const layer = host.ownerDocument.createElement('div');
  layer.className = 'pdf-link-overlay';
  layer.style.setProperty('--total-scale-factor', String(viewport.scale * viewport.userUnit));
  const unflipped = viewport.clone({ dontFlip: true });
  const renderer = new AnnotationLayer({ div: layer, page, viewport: unflipped, linkService, accessibilityManager: null,
    annotationCanvasMap: null, annotationEditorUIManager: null, structTreeLayer: null, commentManager: null, annotationStorage: null });
  await renderer.render({ div: layer, page, viewport: unflipped, linkService, annotations, renderForms: false });
  if (signal.aborted) return;
  const annotationsById = new Map(annotations.map(item => [item.id, item]));
  for (const link of layer.querySelectorAll<HTMLAnchorElement>('a')) {
    const annotation = annotationsById.get(link.dataset.elementId);
    const label = annotation?.alternativeText || annotation?.overlaidText || annotation?.url || 'Go to PDF destination';
    link.setAttribute('aria-label', label);
    link.draggable = false;
  }
  host.replaceChildren(layer);
}
