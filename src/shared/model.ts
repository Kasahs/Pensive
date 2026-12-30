// Shared data records for the Pensive service and its clients.
export type AgentId = 'codex' | 'grok';
export type DocumentKind = 'pdf' | 'epub' | 'article';
export type ReadingLayout = 'single' | 'spread' | 'scroll';
// Older libraries used separate online and offline values for the web view.
export type ArticleMode = 'web' | 'reader' | 'online' | 'offline';

export interface ArticleResource {
  url: string;
  digest?: string;
  status: number;
  headers: Record<string, string>;
}

export interface ArticleSnapshot {
  url: string;
  title?: string;
  renderedDigest?: string;
  resources: ArticleResource[];
  reader?: { version: typeof articleReaderVersion; digest: string; graphics: { url: string; digest: string }[] };
}

export const articleArchiveBytes = 64 * 1024 * 1024;
export const articleResourceBytes = 12 * 1024 * 1024;
export const articleResourceCount = 768;
export const articleReaderBytes = 6 * 1024 * 1024;
export const articleGraphicsBytes = 32 * 1024 * 1024;
export const articleReaderVersion = 1;
// Version of the simplified article HTML, independent of the cached web page and its graphics.
export const articleReaderFormatVersion = 1;

export const agentNames: Record<AgentId, string> = { codex: 'Codex', grok: 'Grok Build' };
export interface Position {
  page?: number;
  cfi?: string;
  offset?: number;
  webOffset?: number;
  articleMode?: ArticleMode;
  layout?: ReadingLayout;
}

export interface PdfRange {
  page: number;
  start: number;
  end: number;
  rectangles: { x: number; y: number; width: number; height: number }[];
}

export type Anchor =
  | { kind: 'pdf'; pages: PdfRange[] }
  | { kind: 'epub'; cfi: string }
  | { kind: 'article'; start: number; end: number };

export interface Passage {
  anchor: Anchor;
  location: string;
  quote: string;
  before: string;
  after: string;
}

export interface DocumentRecord {
  id: string;
  kind: DocumentKind;
  title: string;
  byline?: string;
  url?: string;
  offlineCopy?: boolean;
  readerCopy?: boolean;
  readerGraphics?: boolean;
  excerpt?: string;
  position: Position;
  retained: boolean;
  available: boolean;
  createdAt: string;
  openedAt: string;
}

export interface Highlight extends Passage {
  id: string;
  documentId: string;
  createdAt: string;
  notes: Note[];
  threadCount: number;
}

export interface Note {
  id: string;
  highlightId: string;
  body: string;
  revision: number;
  updatedAt: string;
}

export interface Thread {
  id: string;
  documentId: string;
  highlightId?: string;
  highlightIds: string[];
  highlightLinks: { highlightId: string; addedAt?: string }[];
  agent: AgentId;
  title: string;
  createdAt: string;
}

export interface Source {
  url: string;
  title: string;
}

export interface AgentResult {
  id: string;
  title: string;
  status?: string;
  text?: string;
  files?: { digest: string; mime: string; name?: string }[];
}

export interface Turn {
  id: string;
  threadId: string;
  question: string;
  context: { quote: string; before: string; after: string; location: string; highlightId?: string };
  search: boolean;
  model?: string;
  agentVersion?: string;
  status: 'streaming' | 'completed' | 'stopped' | 'failed';
  reply: string;
  sources: Source[];
  results: AgentResult[];
  error?: string;
  createdAt: string;
}

export interface DocumentDetail {
  document: DocumentRecord;
  highlights: Highlight[];
  threads: Thread[];
}

export interface ThemeTint { hue: number; strength: number }
export const defaultTint: ThemeTint = { hue: 145, strength: 35 };

export interface Settings {
  agent: AgentId;
  executables: Partial<Record<AgentId, string>>;
  theme: 'system' | 'light' | 'dark';
  tint: ThemeTint;
  motion: 'system' | 'full' | 'reduced';
}

export interface AgentStatus { found: boolean; path?: string; connected: boolean; needsLogin?: boolean }
export type ThreadEvent =
  | { type: 'snapshot'; turns: Turn[] }
  | { type: 'turn'; turn: Turn }
  | { type: 'chunk'; id: string; offset: number; text: string }
  | { type: 'search'; active: boolean }
  | { type: 'title'; title: string };
