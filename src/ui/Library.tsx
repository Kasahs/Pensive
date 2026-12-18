// Presents recent documents and restores the library scroll position after reading.
import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { ArrowDownToLine, ArrowRight, BookOpen, FileText, Globe2, Link2, Plus } from 'lucide-react';
import type { DocumentRecord } from '../shared/model.js';

const icons = { article: Globe2, pdf: FileText, epub: BookOpen };
const names = { article: 'Web article', pdf: 'PDF', epub: 'EPUB' };

export default function Library({ documents, scrollPosition, onOpen, onLink, onDocument, onSample, onBackup, loading }: {
  documents: DocumentRecord[]; onOpen(): void; onLink(): void; onDocument(id: string): void; onSample(): void; onBackup(): void; loading: boolean;
  scrollPosition: RefObject<number>;
}) {
  const surface = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (surface.current) surface.current.scrollTop = scrollPosition.current; }, [scrollPosition]);
  return <section className="library-page" aria-label="Library" ref={surface} onScroll={event => { scrollPosition.current = event.currentTarget.scrollTop; }}>
    <div className="library-content">
      <header className="library-heading"><div><h1>Library</h1><p className="library-intro">Your books, saved articles, and reading notes.</p></div>
        <div className="library-actions"><button className="button primary" onClick={onOpen}><Plus size={17} /> Open file</button><button className="button" onClick={onLink}><Link2 size={16} /> Open link</button></div>
      </header>
      <div className="library-rule" />
      <div className="recent-heading"><h2>Recent documents</h2>{documents.length > 0 && <button className="text-button" onClick={onBackup}><ArrowDownToLine size={15} /> Export backup</button>}</div>
      {loading && <div className="reader-message">Opening the local library…</div>}
      {!loading && documents.length === 0 && <div className="library-empty">
        <div className="empty-copy"><div className="empty-icon"><BookOpen size={25} strokeWidth={1.55} /></div><h3>Open something to read</h3><p>Drop a PDF or EPUB here, or paste a link to open a web article.</p></div>
        <button className="sample-card" onClick={onSample}><span className="sample-label"><FileText size={14} /> Sample article</span><strong>The art of<br />paying attention</strong><span className="sample-action">Open sample <ArrowRight size={15} /></span></button>
      </div>}
      {documents.length > 0 && <div className="recent-list">{documents.map(item => {
        const Icon = icons[item.kind];
        const status = !item.available ? 'Relink needed' : item.kind === 'article' ? (item.offlineCopy ? 'Saved offline' : '') : (item.retained ? 'Library copy' : '');
        return <button className="recent-row" key={item.id} onClick={() => onDocument(item.id)}><span className={`recent-icon ${item.kind}`}><Icon size={19} /></span>
          <span><strong>{item.title}</strong><small>{names[item.kind]}{status && ` · ${status}`}</small></span><ArrowRight size={16} /></button>;
      })}</div>}
    </div>
  </section>;
}
