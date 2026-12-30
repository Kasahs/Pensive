// Checks publisher code fidelity by saving a web snapshot and reading its generated copy over the API.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { localJson, localRequest } from '../dist/node/server/local.js';
import { launchReader } from './support/service.mjs';

const cpp = 'template <typename T>\nclass Pool {\n    T* allocate() { return nullptr; }\n};\n';
const python = 'def greet(name):\n    print("Hello " + name)\n';
const rust = 'fn main() {\n    let count: u32 = 42;\n}';
const javascript = 'const answer = 42;\nreturn answer;';
const dockerfile = 'FROM alpine:3\nRUN echo "ready"';
const htmlExample = '<section>\n  <script>alert("literal code")</script>\n</section>';
const source = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('Pensive preserves code source and language across different publisher widgets', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'reader-code-'));
  let service;
  t.after(async () => {
    try { await service?.close(); }
    finally { await rm(profile, { recursive: true, force: true }); }
  });
  service = await launchReader(profile);
  const article = `<!doctype html><html><head><title>Code examples</title></head><body><main><article>
    <h1>Code examples</h1><p>These examples demonstrate several languages and the author has included each snippet alongside its explanation. Each example needs to keep the original formatting, including indentation and line breaks.</p>
    <p>First example.</p>
    <div class="enlighter-default enlighter-l-cpp"><div class="enlighter-toolbar">Plain text Copy to clipboard Open code in new window</div>
      <div class="enlighter-code"><div class="enlighter"><div><span>template &lt;typename T&gt;</span></div><div><span>class Pool {</span></div></div><div class="enlighter-raw">${source(cpp)}</div></div>
    </div><pre class="EnlighterJSRAW enlighter-origin" data-enlighter-language="generic" hidden>${source(cpp)}</pre>
    <p>Second example.</p><div class="code-toolbar"><pre class="line-numbers"><code class="language-python">${source(python)}<span class="line-numbers-rows"></span></code></pre><div class="toolbar"><span>Python</span><button>Copy to clipboard</button></div></div>
    <p>Third example.</p><div class="highlighter-rouge language-rust"><table class="rouge-table"><tbody><tr><td class="rouge-gutter"><pre>1\n2\n3</pre></td><td class="rouge-code"><pre class="highlight">${source(rust)}</pre></td></tr></tbody></table></div>
    <p>Fourth example.</p><div class="code-block" data-language="js"><div class="toolbar">Copy example</div><div class="line"><span class="line-number">1</span><span>const answer = 42;</span></div><div class="line"><span class="line-number">2</span><span>return answer;</span></div></div>
    <p>Fifth example.</p><div class="highlight-source-dockerfile"><pre><code>${source(dockerfile)}</code></pre></div>
    <p>Sixth example.</p><pre><code class="language-html">${source(htmlExample)}</code></pre>
    <p>Seventh example.</p><pre>{"count": 42, "enabled": true}</pre>
    <p>Eighth example.</p><pre><code class="language-plaintext">nothing needs highlighting here</code></pre>
    <p>Ninth example.</p><div class="enlighter-default enlighter-l-js"><div class="enlighter-toolbar">EnlighterJS 3 Syntax Highlighter</div><div class="enlighter-code"><div class="enlighter"><div>let x = 2;</div></div><div class="enlighter-raw">let x = 2;</div></div></div>
    <p>Tenth example.</p><table class="highlight highlight-source-typescript"><tbody><tr><td class="blob-num">1</td><td class="blob-code">const name: string = "Pensive";</td></tr><tr><td class="blob-num">2</td><td class="blob-code">console.log(name);</td></tr></tbody></table>
    <div class="ad-slot"><pre><code>SPONSORED CODE</code></pre></div>
    <p>The inline <code>count</code> is still part of this paragraph. The examples above are the article's actual content.</p></article></main></body></html>`;
  const url = 'https://example.com/code';
  const document = await localJson(service.socket, '/v1/documents/article', 'POST', { url });
  const path = `/v1/documents/${document.id}`;
  const bytes = Buffer.from(article);
  const digest = createHash('sha256').update(bytes).digest('hex');
  const uploaded = await localRequest(service.socket, `${path}/snapshot/${digest}`, 'PUT', bytes);
  for await (const _ of uploaded) {}
  assert.equal(uploaded.statusCode, 200);
  await localJson(service.socket, `${path}/snapshot`, 'PUT', {
    url, resources: [{ url, digest, status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }],
  });
  const prepared = await localJson(service.socket, `${path}/reader`, 'POST');
  assert.equal(prepared.readerCopy, true);
  const response = await localRequest(service.socket, `${path}/file`);
  assert.equal(response.statusCode, 200);
  const body = [];
  for await (const chunk of response) body.push(chunk);
  const dom = new JSDOM(Buffer.concat(body).toString('utf8'));
  const doc = dom.window.document;
  const codes = [...doc.querySelectorAll('pre > code')];
  assert.deepEqual(codes.map(code => code.textContent), [
    cpp, python, rust, javascript, dockerfile, htmlExample, '{"count": 42, "enabled": true}', 'nothing needs highlighting here', 'let x = 2;',
    'const name: string = "Pensive";\nconsole.log(name);',
  ]);
  assert.deepEqual(codes.map(code => [...code.classList].find(name => name.startsWith('language-'))), [
    'language-cpp', 'language-python', 'language-rust', 'language-javascript', 'language-dockerfile', 'language-xml', 'language-json', 'language-plaintext', 'language-javascript', 'language-typescript',
  ]);
  for (const [index, code] of codes.entries()) {
    assert.equal(Boolean(code.querySelector('span[class^="hljs-"]')), index !== 7, `code block ${index + 1}`);
  }
  assert.ok(doc.querySelector('p > code')?.textContent === 'count');
  assert.equal(doc.querySelectorAll('script, button').length, 0);
  assert.doesNotMatch(doc.body.textContent, /Copy to clipboard|Open code in new window|SPONSORED CODE|EnlighterJS 3 Syntax Highlighter/);
  const ordered = [...doc.querySelectorAll('p, pre')].map(node => node.textContent.trim());
  const first = ordered.indexOf('First example.');
  assert.ok(first >= 0 && first < ordered.indexOf(cpp.trim()));
  assert.ok(ordered.indexOf(python.trim()) < ordered.indexOf('Third example.'));
  dom.window.close();
});
