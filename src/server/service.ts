// Starts one Pensive service per profile and owns orderly shutdown of its local resources.
import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { openStorage, recoverTurns } from './storage.js';
import { createAgents, stopAgent } from './agents.js';
import { createChat } from './chat.js';
import { handle } from './api.js';
import { profileSocket } from './local.js';
import { openPairing } from './pairing.js';

export interface Service {
  socket: string;
  port?: number;
  close(): Promise<void>;
}

function profileLock(root: string): () => void {
  const file = join(root, 'service.lock');
  const owner = JSON.stringify({ pid: process.pid, id: randomUUID() });
  try { writeFileSync(file, owner, { flag: 'wx', mode: 0o600 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    const original = lstatSync(file);
    const previous = JSON.parse(readFileSync(file, 'utf8')) as { pid: number };
    if (!Number.isInteger(previous.pid) || previous.pid < 2) throw new Error('Pensive could not verify the profile lock.');
    try {
      process.kill(previous.pid, 0);
      throw new Error('Pensive is already running for this profile.');
    } catch (signalError) {
      if ((signalError as NodeJS.ErrnoException).code !== 'ESRCH') throw signalError;
    }
    if (lstatSync(file).ino !== original.ino) throw new Error('Another Pensive service is starting.');
    unlinkSync(file);
    writeFileSync(file, owner, { flag: 'wx', mode: 0o600 });
  }
  return () => { if (existsSync(file) && readFileSync(file, 'utf8') === owner) unlinkSync(file); };
}

async function listen(server: Server, options: Parameters<Server['listen']>[0] | { path: string } | { port: number; host: string }): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options as { path: string }, () => { server.off('error', reject); resolve(); });
  });
}

export async function startService(profile: string, options: { port?: number; origin?: string } = {}): Promise<Service> {
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  const root = realpathSync(profile);
  const release = profileLock(root);
  const socket = profileSocket(root);
  const requests = new Set<Promise<void>>();
  let storage: ReturnType<typeof openStorage> | undefined;
  let local: Server | undefined;
  let remote: Server | undefined;
  try {
    storage = openStorage(root);
    recoverTurns(storage);
    const agents = createAgents(storage);
    const chat = createChat(agents);
    const api = { storage, chat, pairing: openPairing(root, options.origin), streams: new Map() };
    function server(isLocal: boolean): Server {
      return createServer({ requestTimeout: 30000, headersTimeout: 12000, maxHeaderSize: 12000 }, (req, res) => {
        const work = handle(api, req, res, isLocal);
        requests.add(work);
        void work.finally(() => requests.delete(work));
      });
    }
    if (existsSync(socket)) {
      if (!lstatSync(socket).isSocket()) throw new Error('Pensive’s socket path is occupied.');
      unlinkSync(socket);
    }
    local = server(true);
    await listen(local, { path: socket });
    chmodSync(socket, 0o600);
    if (options.port !== undefined) {
      remote = server(false);
      await listen(remote, { port: options.port, host: '127.0.0.1' });
    }
    const address = remote?.address();
    let closing: Promise<void> | undefined;
    return {
      socket, port: address && typeof address === 'object' ? address.port : undefined,
      close: () => closing ??= (async () => {
        // A stopped turn must finish its final checkpoint before SQLite closes.
        const listeners = [local, remote].map(listener => new Promise<void>(resolve => {
          if (!listener) { resolve(); return; }
          listener.close(() => resolve());
          listener.closeAllConnections();
        }));
        for (const active of chat.active.values()) active.stopped = true;
        for (const id of ['codex', 'grok'] as const) stopAgent(agents, id);
        await Promise.allSettled([...chat.active.values()].map(active => active.finished));
        await Promise.allSettled(listeners);
        await Promise.allSettled(requests);
        storage!.db.close();
        release();
      })(),
    };
  } catch (error) {
    local?.close();
    remote?.close();
    storage?.db.close();
    release();
    throw error;
  }
}
