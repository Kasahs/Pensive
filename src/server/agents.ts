// Discovers the two supported agents and manages their ACP connections and reading modes.
import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { accessSync, constants, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import type { ClientConnection, InitializeResponse, LoadSessionResponse, NewSessionRequest, NewSessionResponse, SessionNotification } from '@agentclientprotocol/sdk';
import type { AgentId, AgentStatus } from '../shared/model.js';
import { agentNames } from '../shared/model.js';
import { readSettings } from './storage.js';
import type { Storage } from './storage.js';

interface RunningAgent {
  child: ChildProcessWithoutNullStreams;
  connection: ClientConnection;
  info: InitializeResponse;
  sessions: Map<string, string | undefined>;
  updates: Map<string, (update: SessionNotification['update']) => void>;
}

export interface Agents {
  pending: Map<AgentId, Promise<RunningAgent>>;
  running: Map<AgentId, RunningAgent>;
  needsLogin: Set<AgentId>;
  storage: Storage;
  cwd: string;
  onSessionTitle?(agent: AgentId, sessionId: string, title: string): void;
}

export function createAgents(storage: Storage): Agents {
  const cwd = join(storage.root, 'agent-workspace');
  mkdirSync(cwd, { recursive: true, mode: 0o700 });
  return { pending: new Map(), running: new Map(), needsLogin: new Set(), storage, cwd };
}

function searchPaths(): string[] {
  const home = homedir();
  const nvm = join(home, '.nvm', 'versions', 'node');
  const nvmPaths = (() => {
    try { return readdirSync(nvm).sort((a, b) => b.localeCompare(a, 'en', { numeric: true })).map(version => join(nvm, version, 'bin')); }
    catch { return []; }
  })();
  return [...new Set([
    ...(process.env.PATH ?? '').split(delimiter).filter(directory => directory.startsWith('/')),
    join(home, '.grok', 'bin'), join(home, '.local', 'bin'), join(home, '.npm-global', 'bin'),
    join(home, '.volta', 'bin'), ...nvmPaths, '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin',
  ])];
}

export function findAgent(agents: Agents, id: AgentId): string | undefined {
  const supplied = readSettings(agents.storage).executables[id];
  const executable = id === 'codex' ? 'codex-acp' : 'grok';
  const candidates = supplied ? [supplied] : searchPaths().map(path => join(path, executable));
  for (const candidate of candidates) {
    try { accessSync(candidate, constants.X_OK); return candidate; } catch { /* Continue to the next configured location. */ }
  }
}

export function agentStatus(agents: Agents, id: AgentId): AgentStatus {
  const path = findAgent(agents, id);
  return { found: Boolean(path), path, connected: agents.running.has(id) && !agents.needsLogin.has(id), needsLogin: agents.needsLogin.has(id) || undefined };
}

export function stopAgent(agents: Agents, id: AgentId): void {
  const current = agents.running.get(id);
  agents.running.delete(id);
  agents.pending.delete(id);
  if (!current) return;
  current.connection.close();
  current.child.stdin.end();
  if (current.child.pid && current.child.exitCode === null) {
    try { process.kill(-current.child.pid, 'SIGTERM'); } catch { current.child.kill(); }
  }
}

export function connectAgent(agents: Agents, id: AgentId): Promise<RunningAgent> {
  const current = agents.pending.get(id);
  if (current) return current;
  const connecting = launch(agents, id).catch(error => {
    if (agents.pending.get(id) === connecting) agents.pending.delete(id);
    throw error;
  });
  agents.pending.set(id, connecting);
  return connecting;
}

async function launch(agents: Agents, id: AgentId): Promise<RunningAgent> {
  const executable = findAgent(agents, id);
  if (!executable) throw new Error(id === 'codex' ? 'Codex ACP adapter missing. Install it or choose its executable in Settings.' : 'Grok Build CLI missing. Install it or choose its executable in Settings.');
  const { client, ndJsonStream } = await import('@agentclientprotocol/sdk');
  const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(HOME|USER|LOGNAME|TMPDIR|LANG|LC_[A-Z_]+|TERM|CODEX_HOME|GROK_HOME|CODEX_API_KEY|OPENAI_API_KEY|XAI_API_KEY|HTTPS_PROXY|HTTP_PROXY|NO_PROXY|SSL_CERT_FILE)$/.test(key)));
  environment.PATH = [...searchPaths(), '/usr/sbin', '/sbin'].join(delimiter);
  if (id === 'codex') {
    environment.INITIAL_AGENT_MODE = 'read-only';
    environment.CODEX_CONFIG = JSON.stringify({ web_search: 'live', sandbox_mode: 'read-only', approval_policy: 'never' });
  }
  const child = spawn(executable, id === 'grok' ? ['--no-auto-update', '--sandbox', 'read-only', '--permission-mode', 'default', 'agent', '--no-leader', 'stdio'] : [], {
    cwd: agents.cwd, env: environment, shell: false, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stderr.resume();
  const updates = new Map<string, (update: SessionNotification['update']) => void>();
  const connection = client()
    .onRequest('session/request_permission', ({ params }) => {
      const deny = params.options.find(option => option.kind === 'reject_once');
      return { outcome: deny ? { outcome: 'selected', optionId: deny.optionId } : { outcome: 'cancelled' } };
    })
    .onNotification('session/update', ({ params }) => {
      if (params.update.sessionUpdate === 'session_info_update' && params.update.title) {
        agents.onSessionTitle?.(id, params.sessionId, params.update.title);
      }
      updates.get(params.sessionId)?.(params.update);
    })
    .connect(ndJsonStream(Writable.toWeb(child.stdin) as WritableStream<Uint8Array>, Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>));
  child.on('error', error => connection.close(error));
  child.on('close', () => connection.close(new Error(`${agentNames[id]} disconnected.`)));
  let running: RunningAgent | undefined;
  try {
    const info = await connection.agent.request('initialize', {
      protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'pensive', title: 'Pensive', version: '0.1.0' },
    }, { cancellationSignal: AbortSignal.timeout(16000), stopWaitingOnCancel: true });
    if (info.protocolVersion !== 1) throw new Error(`${agentNames[id]} returned an incompatible ACP protocol version.`);
    running = { child, connection, info, updates, sessions: new Map() };
    agents.running.set(id, running);
  } catch (error) {
    connection.close();
    child.kill();
    throw error;
  }
  void connection.closed.then(() => {
    if (agents.running.get(id) === running) {
      agents.running.delete(id);
      agents.pending.delete(id);
    }
    child.stdin.end();
    if (child.exitCode === null) child.kill();
  });
  return running;
}

async function setReadingMode(connection: ClientConnection, agent: AgentId, sessionId: string, response: NewSessionResponse | LoadSessionResponse): Promise<void> {
  const mode = agent === 'codex' ? 'read-only' : 'ask';
  for (const config of response.configOptions ?? []) {
    if (config.type !== 'select' || (config.category !== 'mode' && config.id !== 'mode')) continue;
    const values = config.options.flatMap(option => 'options' in option ? option.options : [option]);
    const target = values.find(option => option.value.toLowerCase() === mode);
    if (!target) continue;
    if (config.currentValue !== target.value) {
      await connection.agent.request('session/set_config_option', { sessionId, configId: config.id, value: target.value }, { cancellationSignal: AbortSignal.timeout(12000), stopWaitingOnCancel: true });
    }
    return;
  }
  const target = response.modes?.availableModes.find(option => option.id.toLowerCase() === mode)?.id;
  if (target) {
    if (response.modes?.currentModeId !== target) {
      await connection.agent.request('session/set_mode', { sessionId, modeId: target }, { cancellationSignal: AbortSignal.timeout(12000), stopWaitingOnCancel: true });
    }
    return;
  }
  // Grok Build 1.0.112 advertises model and reasoning effort, without an ACP session mode.
  // Ask is optional for Grok because the read-only launch sandbox and permission handler
  // apply independently of ACP mode negotiation. Codex still requires its read-only mode.
  if (agent === 'grok') return;
  throw new Error(`${agentNames[agent]} did not offer Read-only mode. Use a compatible CLI build.`);
}

export async function readingSession(agents: Agents, id: AgentId, savedId?: string): Promise<{ agent: RunningAgent; sessionId: string; resumed: boolean; model?: string }> {
  const agent = await connectAgent(agents, id);
  const { connection } = agent;
  const settings = { cwd: agents.cwd, mcpServers: [] };
  if (savedId && agent.sessions.has(savedId)) return { agent, sessionId: savedId, resumed: true, model: agent.sessions.get(savedId) };
  try {
    if (savedId && agent.info.agentCapabilities?.loadSession) {
      try {
        const loaded = await connection.agent.request('session/load', { ...settings, sessionId: savedId }, { cancellationSignal: AbortSignal.timeout(18000), stopWaitingOnCancel: true });
        await setReadingMode(connection, id, savedId, loaded);
        const model = loaded.configOptions?.find(option => option.category === 'model')?.currentValue;
        agent.sessions.set(savedId, typeof model === 'string' ? model : undefined);
        agents.needsLogin.delete(id);
        return { agent, sessionId: savedId, resumed: true, model: agent.sessions.get(savedId) };
      } catch { /* The persistent Pensive transcript can start a fresh session. */ }
    }
    const created = await connection.agent.request<NewSessionResponse, NewSessionRequest>('session/new', settings, { cancellationSignal: AbortSignal.timeout(20000), stopWaitingOnCancel: true });
    await setReadingMode(connection, id, created.sessionId, created);
    agents.needsLogin.delete(id);
    const model = created.configOptions?.find(option => option.category === 'model')?.currentValue;
    agent.sessions.set(created.sessionId, typeof model === 'string' ? model : undefined);
    return { agent, sessionId: created.sessionId, resumed: false, model: agent.sessions.get(created.sessionId) };
  } catch (error) {
    if (isAuthError(error)) {
      agents.needsLogin.add(id);
      throw new Error(id === 'grok' ? 'Grok Build needs sign-in. Run grok login on this Mac, then resend your question.' : 'Codex needs sign-in. Connect your ChatGPT account in Pensive Settings, then resend.');
    }
    throw error;
  }
}

export function isAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const detail = error as { code?: number; message?: string };
  return detail.code === -32000 || /auth(?:entication)? required|sign[ -]in|not logged in|unauthorized|\b401\b/i.test(detail.message ?? '');
}

export async function signInCodex(agents: Agents): Promise<void> {
  const { connection, info } = await connectAgent(agents, 'codex');
  const method = info.authMethods?.find(option => option.id === 'chat-gpt');
  if (!method) throw new Error('The Codex adapter does not offer browser sign-in. Run codex login on this Mac.');
  await connection.agent.request('authenticate', { methodId: method.id }, { cancellationSignal: AbortSignal.timeout(180000), stopWaitingOnCancel: true });
  agents.needsLogin.delete('codex');
}
