// Renders streaming Markdown, inline Mermaid and HTML, and isolated React reply blocks.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createMermaidPlugin } from '@streamdown/mermaid';
import DOMPurify from 'dompurify';
import { ArrowUpRight, Code2 } from 'lucide-react';
import { Streamdown } from 'streamdown';
import type { Components, CustomRendererProps } from 'streamdown';
import { openLink } from '../api.js';

const widgetOrigin = 'https://reader-widgets.invalid';
const mermaid = createMermaidPlugin({ config: { securityLevel: 'strict', startOnLoad: false, maxTextSize: 26000 } });

function HtmlBlock({ code, isIncomplete }: CustomRendererProps) {
  const markup = useMemo(() => !isIncomplete && code.length <= 60000 ? DOMPurify.sanitize(code, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'iframe', 'input', 'button', 'video', 'audio', 'img'],
    FORBID_ATTR: ['style', 'target', 'ping'],
  }) : '', [code, isIncomplete]);
  if (isIncomplete) return <PendingBlock label="Formatting HTML…" />;
  return markup.trim() ? <div className="rich-html" onClick={event => {
    const link = (event.target as Element).closest('a[href]');
    if (link) { event.preventDefault(); openLink(link.getAttribute('href') ?? ''); }
  }} dangerouslySetInnerHTML={{ __html: markup }} /> : <SourceBlock code={code} message="HTML source" />;
}

function JsxBlock({ code, isIncomplete }: CustomRendererProps) {
  if (isIncomplete) return <PendingBlock label="Preparing component…" />;
  return <ComponentFrame code={code} />;
}

function PendingBlock({ label }: { label: string }) {
  return <div className="rich-pending"><Code2 size={15} />{label}</div>;
}

function SourceBlock({ code, message }: { code: string; message: string }) {
  return <details className="rich-source"><summary>{message}</summary><pre>{code}</pre></details>;
}

function ComponentFrame({ code }: { code: string }) {
  const container = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [token] = useState(() => crypto.randomUUID());
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(98);
  const [problem, setProblem] = useState('');
  const [rendered, setRendered] = useState(false);
  useEffect(() => {
    if (!container.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0]?.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '250px' });
    observer.observe(container.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    let compiled: string | undefined;
    let isolated = false;
    let submitted = false;
    const worker = new Worker(new URL('./compile.ts', import.meta.url), { type: 'module' });
    const timeout = window.setTimeout(() => setProblem('Component preview timed out'), 6500);
    function mount() {
      if (!alive || !isolated || compiled === undefined || submitted || !frame.current?.contentWindow) return;
      submitted = true;
      frame.current.contentWindow.postMessage({ token, code: compiled, dark: document.documentElement.dataset.theme === 'dark' }, '*');
    }
    function receive(event: MessageEvent<{ token?: string; kind?: string; height?: number; message?: string }>) {
      if (event.source !== frame.current?.contentWindow || event.origin !== 'null' || event.data?.token !== token) return;
      if (event.data.kind === 'ready') {
        void window.desktop.widgetIsolated(token).then(ok => {
          if (!alive) return;
          if (ok) { isolated = true; mount(); }
          else setProblem('Pensive could not isolate this component');
        }).catch(() => setProblem('Pensive could not isolate this component'));
      } else if (event.data.kind === 'size' && typeof event.data.height === 'number') setHeight(Math.max(45, Math.min(620, event.data.height)));
      else if (event.data.kind === 'mounted') { setRendered(true); clearTimeout(timeout); }
      else if (event.data.kind === 'error') setProblem((event.data.message ?? 'Component preview failed').slice(0, 160));
    }
    window.addEventListener('message', receive);
    worker.onmessage = (event: MessageEvent<{ error?: string; code?: string }>) => {
      if (event.data.error) setProblem(event.data.error.slice(0, 160));
      else { compiled = event.data.code; mount(); }
      worker.terminate();
    };
    worker.onerror = () => setProblem('Component compilation failed');
    worker.postMessage(code);
    if (frame.current) frame.current.src = `${widgetOrigin}/widget.html#${token}`;
    return () => {
      alive = false;
      window.removeEventListener('message', receive);
      clearTimeout(timeout);
      worker.terminate();
    };
  }, [code, token, visible]);
  return <div className="rich-widget" ref={container}>{problem ? <SourceBlock code={code} message={problem} /> : <>
    {visible && <iframe ref={frame} sandbox="allow-scripts" title="Interactive response component" style={{ height, visibility: rendered ? 'visible' : 'hidden' }} />}
    {!rendered && <PendingBlock label="Preparing component…" />}
  </>}</div>;
}

const components: Components = {
  a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? <a href={href} className="inline-source" onClick={event => { event.preventDefault(); openLink(href); }}>{children}<ArrowUpRight size={11} /></a> : <span>{children}</span>,
  img: ({ alt }) => alt ? <span>{alt}</span> : null,
};
const plugins = { mermaid, renderers: [{ language: 'html', component: HtmlBlock }, { language: 'jsx', component: JsxBlock }] };

export default function RichReply({ text, streaming }: { text: string; streaming: boolean }) {
  const open = useMemo(() => incompleteRichFence(text), [text]);
  return <>
    <Streamdown className="reply-markdown" components={components} plugins={plugins} mode={streaming ? 'streaming' : 'static'} isAnimating={streaming} linkSafety={{ enabled: false }}>{open ? text.slice(0, open.start) : text}</Streamdown>
    {open && (streaming ? <PendingBlock label={`Preparing ${open.language}…`} /> : <SourceBlock code={text.slice(open.start)} message="Incomplete response block" />)}
  </>;
}

function incompleteRichFence(text: string): { start: number; marker: string; language: string } | undefined {
  // Markdown still renders an unclosed fence at end of input. Withhold executable previews until the agent closes it.
  let pending: { start: number; marker: string; language: string } | undefined;
  for (const match of text.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)$/gm)) {
    const [, marker, suffix] = match;
    if (!pending) pending = { start: match.index, marker, language: suffix.trim().split(/\s/, 1)[0].toLowerCase() };
    else if (!suffix.trim() && marker[0] === pending.marker[0] && marker.length >= pending.marker.length) pending = undefined;
  }
  return pending && ['mermaid', 'html', 'jsx'].includes(pending.language) ? pending : undefined;
}
