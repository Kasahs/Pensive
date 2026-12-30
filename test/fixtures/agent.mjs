#!/usr/bin/env node
// Supplies deterministic ACP updates for Pensive’s transport and reply rendering checks.
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';

const grok = process.argv.includes('agent');
if (grok) {
  assert.equal(process.argv[process.argv.indexOf('--sandbox') + 1], 'read-only');
  assert.equal(process.argv[process.argv.indexOf('--permission-mode') + 1], 'default');
  assert.ok(process.argv.includes('--no-leader'));
}
const sessionOptions = grok ? {
  configOptions: [
    { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: 'grok-4.7', options: [{ value: 'grok-4.7', name: 'Grok 4.7' }] },
    { id: 'reasoning_effort', name: 'Reasoning Effort', category: 'thought_level', type: 'select', currentValue: 'high', options: [{ value: 'high', name: 'High' }] },
  ],
} : { modes: { currentModeId: 'read-only', availableModes: [{ id: 'read-only', name: 'Read-only' }] } };
const titled = new Set();
let active;
let permissionPrompt;
const send = value => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`);
const reply = (id, result) => send({ id, result });
const update = (sessionId, value) => send({ method: 'session/update', params: { sessionId, update: value } });

for await (const line of createInterface({ input: process.stdin })) {
  let { id, method, params, result } = JSON.parse(line);
  if (grok && method === 'session/prompt') {
    permissionPrompt = { id, method, params };
    send({ id: 'grok-permission', method: 'session/request_permission', params: {
      sessionId: params.sessionId,
      toolCall: { toolCallId: 'write-test', title: 'Write a file', kind: 'edit', status: 'pending' },
      options: [
        { optionId: 'allow', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'deny', name: 'Reject once', kind: 'reject_once' },
      ],
    } });
    continue;
  }
  if (id === 'grok-permission') {
    assert.deepEqual(result?.outcome, { outcome: 'selected', optionId: 'deny' });
    ({ id, method, params } = permissionPrompt);
    permissionPrompt = undefined;
  }
  if (method === 'initialize') reply(id, { protocolVersion: 1, agentCapabilities: { loadSession: true, promptCapabilities: {} }, agentInfo: { name: 'reader-test', version: '1.0.0' }, authMethods: [] });
  else if (method === 'session/new') reply(id, { sessionId: randomUUID(), ...sessionOptions });
  else if (method === 'session/load') reply(id, sessionOptions);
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
      const question = text.match(/^Pensive’s question: (.+)$/m)?.[1];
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
