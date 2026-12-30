// Talks to Pensive’s local HTTP contract and exposes only the desktop actions used by views.
import type { UpdateState } from '../shared/updates.js';
import type { DocumentDetail, DocumentRecord } from '../shared/model.js';

declare global {
  interface Window {
    desktop: {
      chooseFile(): Promise<string | null>;
      chooseExecutable(): Promise<string | null>;
      chooseBackup(): Promise<string | null>;
      filePath(file: File): string;
      openExternal(url: string): Promise<void>;
      widgetIsolated(token: string): Promise<boolean>;
      setWindowButtonsVisible(visible: boolean): Promise<void>;
      startArticle(guestId: number, id: string): Promise<void>;
      cacheArticle(id: string, reload: boolean, width: number, height: number): Promise<DocumentRecord>;
      prepareArticle(id: string, width: number, height: number): Promise<DocumentRecord>;
      updateState(): Promise<UpdateState>;
      checkForUpdates(): Promise<void>;
      installUpdate(): Promise<void>;
      quitForUpdate(): Promise<void>;
      onUpdate(callback: (state: UpdateState) => void): () => void;
      onAction(callback: (action: string, path?: string) => void): () => void;
    };
  }
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const response = await fetch(`/v1${path}`, {
    method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  if (!response.ok) throw new Error(value.error ?? 'Pensive could not complete the request.');
  return value as T;
}

export function documentPath(id: string): string { return `/v1/documents/${id}/file`; }
export function assetPath(id: string, digest: string): string { return `/v1/documents/${id}/assets/${digest}`; }

export const library = () => api<DocumentRecord[]>('/library');
export const detail = (id: string) => api<DocumentDetail>(`/documents/${id}`);

export function webLink(href: string): URL | undefined {
  const url = URL.parse(href);
  if (url && ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url;
}

export function openLink(href: string): void {
  const url = webLink(href);
  if (url) void window.desktop.openExternal(url.href);
}

export function errorText(error: unknown): string { return error instanceof Error ? error.message : 'Pensive could not complete the action.'; }
