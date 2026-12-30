// Presents verified changelogs, download progress, and explicit installation consent.
import { useState } from 'react';
import type { UpdateState } from '../shared/updates.js';
import Modal from './Modal.js';

export default function UpdateDialog({ state, onClose, onInstall, onQuit }: {
  state: UpdateState; onClose(): void; onInstall(): Promise<void>; onQuit(): Promise<void>;
}) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const required = state.required && state.phase === 'ready';
  const locked = Boolean(required || busy || state.phase === 'installing');
  async function act(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setBusy(false); }
  }
  const title = required ? 'Critical update required' : state.version ? `Pensive ${state.version}` : 'Pensive updates';
  return <Modal title={title} className="link-modal update-modal" onClose={() => { if (!locked) onClose(); }}>
    <header><h2>{title}</h2></header>
    <p>Installed version {state.currentVersion}</p>
    {state.phase === 'checking' && <p role="status">Checking for updates…</p>}
    {state.phase === 'downloading' && <><p role="status">Downloading update in the background… {state.progress}%</p><progress max={100} value={state.progress ?? 0} /></>}
    {state.phase === 'ready' && <p>{required ? 'This update includes a critical fix. Install it or quit Pensive.' : 'Your verified update is ready.'} Open chats and unsent drafts will close on restart.</p>}
    {state.phase === 'installing' && <p role="status">Installing update and preparing to restart Pensive…</p>}
    {state.message && <p role={state.phase === 'error' ? 'alert' : 'status'}>{state.message}</p>}
    {error && <div className="panel-error" role="alert">{error}</div>}
    {state.changes?.length ? <section className="update-changes" aria-label="Release notes">{state.changes.map(change => <div key={change.version}><h3>{change.version}</h3><pre>{change.notes || 'Maintenance release.'}</pre></div>)}</section> : null}
    <div className="modal-actions">
      {required ? <button className="button" disabled={busy} onClick={() => { void act(onQuit); }}>Quit Pensive</button> : <button className="button" disabled={locked} onClick={onClose}>{state.phase === 'ready' ? 'Later' : 'Close'}</button>}
      {state.phase === 'ready' && <button className="button primary" disabled={busy} onClick={() => { void act(onInstall); }}>Update &amp; Relaunch</button>}
      {state.phase === 'error' && <button className="button primary" onClick={() => { void window.desktop.checkForUpdates(); }}>Retry</button>}
    </div>
  </Modal>;
}
