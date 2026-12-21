// Honors EPUB content types and resolves links and saved locations inside the publication.
import { EpubCFI } from 'epubjs';
import type { Book } from 'epubjs';
import type { PackagingManifestObject } from 'epubjs/types/packaging';
import type Section from 'epubjs/types/section';
import { webLink } from '../api.js';

const xhtml = 'application/xhtml+xml';
const xhtmlNamespace = 'http://www.w3.org/1999/xhtml';
const parserErrorNamespace = 'http://www.mozilla.org/newlayout/xml/parsererror.xml';
const publicationOrigin = 'https://reader-epub.invalid';

export function epubLink(book: Book, sectionIndex: number, href: string): URL | { section: Section; fragment: string } | undefined {
  const source = book.spine.get(sectionIndex);
  const base = source && URL.parse(source.url, publicationOrigin);
  const url = base && URL.parse(href, base);
  if (!url) return;
  // Resolve publication links against the spine, independent of the iframe's document URL.
  if (url.origin !== publicationOrigin) return webLink(url.href);
  const section = book.spine.get(book.path.relative(url.pathname));
  if (section) return { section, fragment: url.hash.slice(1) };
}

export async function epubLinkDestination(book: Book, { section, fragment }: { section: Section; fragment: string }): Promise<string> {
  if (!fragment) return section.href;
  let id = fragment;
  try { id = decodeURIComponent(fragment); } catch { /* A literal percent sign can be part of an ID. */ }
  if (id.startsWith('epubcfi(') && new EpubCFI(id).spinePos === section.index) return id;

  await section.load(book.load.bind(book));
  const doc = section.document;
  const target = doc.getElementById(id) ?? doc.getElementById(fragment) ??
    Array.from(doc.querySelectorAll('a[name]')).find(anchor => anchor.getAttribute('name') === id);
  if (!target) throw new Error('The target is missing from this EPUB section.');
  return section.cfiFromElement(target);
}

export function configureEpubContent(book: Book, manifest: PackagingManifestObject): void {
  const xhtmlFiles = new Set(Object.values(manifest).filter(item => item.type === xhtml).map(item => book.resolve(item.href)));
  const request = book.archive.request.bind(book.archive);
  book.archive.request = async (url, type) => {
    if (type || !xhtmlFiles.has(url)) return request(url, type);
    // epub.js otherwise infers text/html from .html. Its HTML parser expands empty XHTML anchors.
    const doc = await request(url, 'xhtml');
    if (doc instanceof Document && doc.documentElement?.namespaceURI === xhtmlNamespace &&
        !doc.getElementsByTagNameNS(parserErrorNamespace, 'parsererror').length) return doc;
    // A publication may declare XHTML while containing markup that needs HTML error recovery.
    return request(url, 'html');
  };
}
