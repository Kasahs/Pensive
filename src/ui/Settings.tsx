// Edits local preferences, tests agent executables, and manages headless device pairing.
import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Circle, FolderOpen, Monitor, ShieldCheck, X } from 'lucide-react';
import { agentNames } from '../shared/model.js';
import type { AgentId, AgentStatus, Settings as Config } from '../shared/model.js';
import { api, errorText } from './api.js';
import Modal from './Modal.js';
import ThemePicker from './theme/ThemePicker.js';
import type { UpdateState } from '../shared/updates.js';

interface Device { id: string; name: string; expiresAt: number }

export default function Settings({ settings, onChange, onClose, update, onUpdates }: { settings: Config; onChange(config: Config): void; onClose(): void; update: UpdateState; onUpdates(): void }) {
  const [status, setStatus] = useState<Partial<Record<AgentId, AgentStatus>>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState<AgentId>();
  const [devices, setDevices] = useState<Device[]>([]);
  const [pairCode, setPairCode] = useState('');

  async function refresh() {
    const [agents, paired] = await Promise.all([api<Record<AgentId, AgentStatus>>('/agents'), api<Device[]>('/devices')]);
    setStatus(agents);
    setDevices(paired);
  }
  useEffect(() => { void refresh().catch(failure => setError(errorText(failure))); }, []);

  // Settings is a complete record. Order quick keyboard edits and appearance
  // switches so an older response can never replace a more recent choice.
  const queue = useRef(Promise.resolve());
  const saved = useRef(settings);
  const version = useRef(0);
  function save(config: Config) {
    const change = ++version.current;
    setError('');
    onChange(config);
    queue.current = queue.current.then(async () => {
      const pathsChanged = (['codex', 'grok'] as const).some(id => config.executables[id] !== saved.current.executables[id]);
      try { saved.current = await api<Config>('/settings', 'PATCH', config); }
      catch (failure) {
        if (change === version.current) { onChange(saved.current); setError(errorText(failure)); }
        return;
      }
      if (pathsChanged) await refresh().catch(failure => setError(errorText(failure)));
    });
    return queue.current;
  }

  async function setPath(agent: AgentId) {
    try {
      const path = await window.desktop.chooseExecutable();
      if (path) await save({ ...settings, executables: { ...settings.executables, [agent]: path } });
    } catch (failure) { setError(errorText(failure)); }
  }

  async function test(agent: AgentId, action: 'test' | 'login') {
    setPending(agent);
    setError('');
    try { await api(`/agents/${agent}/${action}`, 'POST'); }
    catch (failure) { setError(errorText(failure)); }
    finally { setPending(undefined); await refresh().catch(() => undefined); }
  }

  return <Modal title="Pensive settings" className="settings-modal" onClose={onClose}>
      <header><div><h2>Settings</h2><p>Pensive on this Mac</p></div><button className="icon-button" title="Close settings" onClick={onClose}><X size={18} /></button></header>
      {error && <div className="panel-error" role="alert">{error}</div>}
      <div className="setting-line"><span><Monitor size={17} /> Appearance</span><select aria-label="Appearance" autoFocus value={settings.theme} onChange={event => { void save({ ...settings, theme: event.target.value as Config['theme'] }); }}><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select></div>
      <ThemePicker tint={settings.tint} onChange={tint => { void save({ ...settings, tint }); }} />
      <div className="setting-line"><label htmlFor="motion">Animations</label><select id="motion" value={settings.motion} onChange={event => { void save({ ...settings, motion: event.target.value as Config['motion'] }); }}><option value="system">System</option><option value="full">Full motion</option><option value="reduced">Reduced motion</option></select></div>
      <div className="setting-line"><label htmlFor="default-agent">Default agent</label><select id="default-agent" value={settings.agent} onChange={event => { void save({ ...settings, agent: event.target.value as AgentId }); }}><option value="codex">Codex</option><option value="grok">Grok Build</option></select></div>
      {update.phase !== 'disabled' && <div className="setting-line"><span>Pensive {update.currentVersion}</span><button className="button small" onClick={onUpdates}>Check for updates</button></div>}
      <h3>Local agents</h3>
      {(['codex', 'grok'] as const).map(agent => {
        const state = status[agent];
        return <div className="agent-setting" key={agent}><div className="agent-heading"><strong>{agentNames[agent]}</strong><span>{state?.connected ? <CheckCircle2 size={13} /> : <Circle size={11} />} {state?.connected ? 'Connected' : state?.needsLogin ? 'Sign-in required' : state?.found ? 'Found' : 'Setup required'}</span></div>
          {state?.path ? <code className="agent-path" title={state.path}>{state.path}</code> : <code>{agent === 'codex' ? 'npm install -g @agentclientprotocol/codex-acp' : 'Install Grok Build and run grok login'}</code>}
          {agent === 'grok' && state?.needsLogin && <p>Run <code>grok login</code> in Terminal on this Mac.</p>}
          <div className="settings-actions"><button className="button small" onClick={() => { void setPath(agent); }}><FolderOpen size={14} /> Choose executable</button><button className="button small" disabled={!state?.found || pending !== undefined} onClick={() => { void test(agent, 'test'); }}>{pending === agent ? 'Connecting…' : 'Test connection'}</button>{agent === 'codex' && state?.needsLogin && <button className="button small" disabled={pending !== undefined} onClick={() => { void test(agent, 'login'); }}>Sign in</button>}</div>
        </div>;
      })}
      <h3><ShieldCheck size={16} /> Paired devices</h3><p className="setting-hint">Device codes are used with Pensive’s authenticated headless connection.</p>
      {devices.map(device => <div className="setting-line" key={device.id}><span>{device.name}</span><button className="text-button" onClick={() => { void api(`/devices/${device.id}`, 'DELETE').then(refresh).catch(failure => setError(errorText(failure))); }}>Revoke</button></div>)}
      {pairCode && <code className="pair-code" title="Single-use code, expires in three minutes">{pairCode}</code>}
      <button className="button small" onClick={() => { void api<{ code: string }>('/pair', 'POST').then(value => setPairCode(value.code)).catch(failure => setError(errorText(failure))); }}>Create pairing code</button>
  </Modal>;
}
