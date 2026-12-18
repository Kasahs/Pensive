// Mounts a generated React component inside the verified, opaque-origin widget frame.
import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './widget.css';

const appOrigin = 'reader://app';
const token = location.hash.slice(1);
const send = (value: object) => window.parent.postMessage({ ...value, token }, appOrigin);
let mounted = false;

// CSP blocks request APIs. Disable uncovered peer-to-peer entry points before evaluating JSX.
for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) {
  Object.defineProperty(window, key, { value: undefined, writable: false, configurable: false });
}

function Ready({ Component }: { Component: React.ComponentType }) {
  useEffect(() => { send({ kind: 'mounted' }); }, []);
  return <Component />;
}

window.addEventListener('message', (event: MessageEvent<{ token?: string; code?: string; dark?: boolean }>) => {
  if (event.source !== window.parent || event.origin !== appOrigin || event.data?.token !== token || mounted || typeof event.data.code !== 'string') return;
  mounted = true;
  document.documentElement.dataset.theme = event.data.dark ? 'dark' : 'light';
  try {
    const exports: { default?: React.ComponentType } = {};
    const imports = (name: string) => {
      if (name === 'react') return React;
      throw new Error('This component can import React. Include chart data in the reply.');
    };
    // Evaluation happens only in this renderer, after the host confirmed process isolation.
    const run = new Function('React', 'require', 'exports', event.data.code);
    run(React, imports, exports);
    if (typeof exports.default !== 'function') throw new Error('Export a default React component.');
    const node = document.getElementById('widget')!;
    const report = (error: unknown) => send({ kind: 'error', message: error instanceof Error ? error.message : 'The component could not render.' });
    createRoot(node, { onUncaughtError: report, onCaughtError: report }).render(<Ready Component={exports.default} />);
    new ResizeObserver(() => send({ kind: 'size', height: Math.ceil(node.getBoundingClientRect().height) + 2 })).observe(node);
  } catch (error) {
    send({ kind: 'error', message: error instanceof Error ? error.message : 'The component could not render.' });
  }
});

send({ kind: 'ready' });
