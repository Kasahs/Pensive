#!/usr/bin/env node
// Supplies deterministic ACP updates for Reader’s transport and reply rendering checks.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';

const mode = process.argv.includes('agent') ? 'ask' : 'read-only';
const titled = new Set();
let active;
const send = value => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`);
const reply = (id, result) => send({ id, result });
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });

for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') reply(id, { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {} }, agentInfo: { name: 'reader-test', version: '1.0.0' }, authMethods: [] });
  else if (method === 'session/new' || method === 'session/load') reply(id, { sessionId: params.sessionId ?? randomUUID(), modes: { currentModeId: mode, availableModes: [{ id: mode, name: mode }] } });
  else if (method === 'session/prompt') {
    const text = params.prompt[0]?.text ?? '';
    const waiting = text.includes('Wait for cancellation');
    const result = [
      'A highlight keeps the question attached to its source passage.\n\n',
      '```mermaid\nflowchart LR\n  A[Read] --> B[Reflect]\n```\n\n',
      '```html\n<details><summary>Reading notes</summary><p>Write one observation.</p></details>\n```\n\n',
      '```jsx\nexport default function Card() { const [count, set] = React.useState(1); return <button onClick={() => set(count + 1)}>Marks: {count}</button>; }\n```\n\n',
      'Read [the RFC](https://www.rfc-editor.org/rfc/rfc9110.html) for more.\n',
    ];
    if (waiting) result.splice(1);
    for (let i = 0; i < result.length; i++) {
      update(params.sessionId, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: result[i] } });
    }
    if (waiting) active = id;
    else {
      reply(id, { stopReason: 'end_turn' });
      const question = text.match(/^Reader’s question: (.+)$/m)?.[1];
      if (question && !titled.has(params.sessionId)) {
        titled.add(params.sessionId);
        setTimeout(() => update(params.sessionId, { sessionUpdate: 'session_info_update', title: `Reading chat: ${question}` }), 100);
      }
    }
  } else if (method === 'session/cancel' && active !== undefined) {
    reply(active, { stopReason: 'cancelled' });
    active = undefined;
  } else if (id !== undefined) send({ id, error: { code: -32601, message: 'Unsupported fixture method' } });
}
