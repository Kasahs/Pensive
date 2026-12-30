// Resolves the private service socket and provides the shared local HTTP client.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync } from 'node:fs';
import { request } from 'node:http';
import type { IncomingMessage } from 'node:http';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export function defaultProfile(): string {
  // Preserve the original profile location so the rebranded app opens existing libraries.
  return join(homedir(), 'Library', 'Application Support', 'Reader');
}

export function profileSocket(profile: string): string {
  const user = process.getuid?.() ?? 0;
  const folder = join('/tmp', `reader-${user}`);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const info = lstatSync(folder);
  if (!info.isDirectory() || info.uid !== user || (info.mode & 0o077)) throw new Error('Pensive’s local socket directory must be private to this user.');
  const digest = createHash('sha256').update(resolve(profile)).digest('hex').slice(0, 28);
  // macOS limits the length of Unix socket names even when the profile path is long.
  return join(folder, `${digest}.sock`);
}

export function localRequest(socketPath: string, path: string, method = 'GET', data?: Buffer, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<IncomingMessage> {
  return new Promise((done, reject) => {
    // A profile can restart at the same socket path while the desktop remains open.
    // A fresh connection avoids reusing an HTTP socket owned by the old service.
    const outgoing = request({ socketPath, path, method, agent: false, headers: { ...headers, ...(data ? { 'Content-Length': String(data.length) } : {}) }, signal }, done);
    outgoing.on('error', reject);
    outgoing.end(data);
  });
}

export async function localJson<T>(socket: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
  const response = await localRequest(socket, path, method, bytes, { 'Content-Type': 'application/json' });
  const parts: Buffer[] = [];
  for await (const part of response) parts.push(part as Buffer);
  const value = JSON.parse(Buffer.concat(parts).toString('utf8')) as T & { error?: string };
  if ((response.statusCode ?? 500) >= 400) throw new Error(value.error ?? 'The Pensive service returned an error.');
  return value;
}
