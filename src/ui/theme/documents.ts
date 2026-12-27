// Maps HTML, EPUB structural roles and highlighter tokens to the same reading palette.
// The scoped stylesheet only changes paint. EPUB CFIs and article offsets depend on the original text nodes.
import type { ColourRole } from './palette.js';

const syntax: [ColourRole, string][] = [
  ['syntax-keyword', '.hljs-keyword,.hljs-selector-tag,.hljs-doctag,.hljs-operator,.keyword,.operator,.k,.kd,.kn,.kt,.ow'],
  ['syntax-string', '.hljs-string,.hljs-regexp,.hljs-addition,.string,.str,.s,.s1,.s2,.sr,.se,.sh,.sx'],
  ['syntax-name', '.hljs-title,.hljs-type,.hljs-built_in,.hljs-tag,.hljs-name,.hljs-section,.hljs-selector-class,.hljs-selector-id,.function,.class-name,.builtin,.nf,.nc,.nt'],
  ['syntax-variable', '.hljs-variable,.hljs-selector-attr,.hljs-deletion,.variable,.attr-name,.nv,.na'],
  ['syntax-number', '.hljs-number,.hljs-symbol,.hljs-meta,.hljs-bullet,.number,.literal,.num,.m,.mf,.mi,.mh'],
  ['syntax-comment', '.hljs-comment,.hljs-quote,.comment,.c,.c1,.cm,.cp,.cs'],
  // A literal may contain a nested keyword, e.g. JSON false in highlight.js.
  ['syntax-keyword', '.boolean,.bool,.constant,.hljs-literal,.kc'],
  ['syntax-name', '.hljs-attr,.hljs-attribute,.property,.key'],
];

export function documentStyles(root: 'body' | '.article-body', publisher = false) {
  const important = publisher ? ' !important' : '';
  const code = ':is(pre,code,kbd,samp,[role="code"],[data-type="programlisting"],[epub\\:type~="code"],.highlight,.codehilite,.programlisting)';
  const heading = ':is(h1,h2,h3,h4,h5,h6,[role="heading"],[epub\\:type~="title"],[data-type="title"])';
  const rule = (target: string, property: string, role: ColourRole) =>
    root + ' ' + target + ' { ' + property + ':var(--' + role + ')' + important + ' }';
  const paint = (target: string, role: ColourRole) => rule(target, 'color', role);
  return [
    root + ' {color:var(--text)' + important + ';background-color:var(--paper)' + important + '}',
    rule(':is(hr,th,td,thead,tr,h1,h2,h3,h4,h5,h6,blockquote)', 'border-color', 'rule'),
    paint(heading, 'ink'),
    paint(':is(figcaption,caption,[role="doc-footnote"],[epub\\:type~="footnote"],[epub\\:type~="endnote"])', 'muted'),
    paint(':is(a[*|href],[role="link"],[epub\\:type~="noteref"])', 'accent-ink'),
    rule(code, 'background-color', 'soft'),
    paint(code, 'text'),
    ...syntax.map(([role, selector]) => paint(code + ' :is(' + selector + '), ' + root + ' ' + code + ' :is(' + selector + ') :where(span,b,i,em,strong)', role)),
    root + ' ::selection {color:var(--ink) !important; background:var(--mark) !important}',
    root + ' img[data-pensive-dim]:not([data-pensive-full]) {filter:brightness(.72)' + important + '}',
    root + ' img[data-pensive-dim] {cursor:pointer}',
  ].join('\n');
}

// Sample only downscaled, opaque, predominantly white monochrome illustrations.
// Skip tainted, coloured or transparent artwork. Never alter pixels in the cache.
export function isBrightPaper(image: HTMLImageElement | HTMLCanvasElement) {
  const context = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
  if (!context) return false;
  try {
    context.drawImage(image, 0, 0, 32, 32);
    const pixels = context.getImageData(0, 0, 32, 32).data;
    let bright = 0;
    let coloured = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      if (pixels[i + 3] < 250 || Math.max(r, g, b) - Math.min(r, g, b) > 18) coloured++;
      if (r >= 225 && g >= 225 && b >= 225) bright++;
    }
    return bright > 512 && coloured < 6;
  } catch { return false; }
}

export function watchIllustrations(root: HTMLElement): () => void {
  const doc = root.ownerDocument;
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) if (entry.isIntersecting) {
      const image = entry.target as HTMLImageElement;
      if (!image.complete) continue;
      observer.unobserve(image);
      if (image.naturalWidth < 120 && image.naturalHeight < 120) continue;
      if (isBrightPaper(image)) image.setAttribute('data-pensive-dim', '');
    }
  }, { rootMargin: '240px' });
  const loaded = (event: Event) => {
    const image = event.target as HTMLImageElement;
    if (image.localName === 'img') observer.observe(image);
  };
  const inspect = (event: MouseEvent) => {
    const image = event.target as HTMLImageElement;
    if (!event.isTrusted || !image.hasAttribute('data-pensive-dim') || image.closest('a[*|href],button')) return;
    image.toggleAttribute('data-pensive-full');
  };
  root.querySelectorAll('img').forEach(image => observer.observe(image));
  root.addEventListener('click', inspect);
  root.addEventListener('load', loaded, true);
  return () => {
    root.removeEventListener('load', loaded, true);
    observer.disconnect();
    root.removeEventListener('click', inspect);
    for (const node of root.querySelectorAll('img[data-pensive-dim]')) {
      node.removeAttribute('data-pensive-dim');
      node.removeAttribute('data-pensive-full');
    }
  };
}
