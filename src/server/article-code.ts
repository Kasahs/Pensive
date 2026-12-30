// Normalizes publisher code widgets to their original source and applies Pensive's own syntax highlighting.
import { createRequire } from 'node:module';
import type { HLJSApi, LanguageFn } from 'highlight.js';

const require = createRequire(import.meta.url);
const highlighter = require('highlight.js/lib/common') as HLJSApi;
const aliases: Record<string, string> = {
  'c++': 'cpp', 'c#': 'csharp', 'f#': 'fsharp', golang: 'go', python3: 'python',
  shellsession: 'shell', 'shell-session': 'shell', console: 'shell', docker: 'dockerfile', ps1: 'powershell',
};
const plain = new Set(['text', 'txt', 'plain', 'plaintext', 'plain-text', 'none', 'nohighlight', 'no-highlight']);
const automatic = new Set(['default', 'generic', 'auto', 'raw']);
const chrome = '.toolbar, .code-toolbar__toolbar, .code-header, .code-block-toolbar, .copy-button, .copy-code-button, .copy-to-clipboard, .clipboard-button, .line-numbers-rows, .line-number, span.line-numbers, .linenumber, .lineno, .linenos, .gutter, .rouge-gutter, .hljs-ln-numbers, .enlighter-toolbar, .enlighter-tooltip';
const line = '.line, .code-line, .CodeMirror-line, [data-line], [data-line-number]';

function registeredLanguage(value: string, load = false): string | undefined {
  const name = value.trim().toLowerCase().replace(/^brush:\s*/, '').replace(/;$/, '');
  if (plain.has(name)) return 'plaintext';
  if (!name || automatic.has(name)) return;
  const language = aliases[name] ?? name;
  if (load && !highlighter.getLanguage(language) && /^[a-z0-9-]{1,40}$/.test(language)) {
    try { highlighter.registerLanguage(language, require(`highlight.js/lib/languages/${language}`) as LanguageFn); }
    catch { /* An unknown publisher language hint can be detected from the source instead. */ }
  }
  const grammar = highlighter.getLanguage(language);
  if (grammar) return highlighter.listLanguages().find(candidate => highlighter.getLanguage(candidate) === grammar) ?? language;
}

function languageHint(...elements: (Element | null | undefined)[]): string | undefined {
  for (const element of elements) {
    if (element?.closest('.nohighlight, .no-highlight')) return 'plaintext';
    for (let node = element; node && !node.matches('article, main, body'); node = node.parentElement) {
      for (const attr of ['data-reader-language', 'data-enlighter-language', 'data-language', 'data-lang', 'data-code-language']) {
        const language = registeredLanguage(node.getAttribute(attr) ?? '', true);
        if (language) return language;
      }
      const classes = node.getAttribute('class') ?? '';
      const brush = /(?:^|\s)brush:\s*([^;\s]+)/i.exec(classes)?.[1];
      if (brush) {
        const language = registeredLanguage(brush, true);
        if (language) return language;
      }
      const tokens = classes.split(/\s+/);
      for (const token of tokens) {
        const tagged = /^(?:language-|lang-|highlight-source-|enlighter-l-)(.+)$/i.exec(token)?.[1];
        if (tagged) {
          const language = registeredLanguage(tagged, true);
          if (language) return language;
        }
      }
      if (node.matches('pre, code')) {
        for (const token of tokens) {
          const language = registeredLanguage(token);
          if (language) return language;
        }
      }
    }
  }
}

function codeText(element: Element): string {
  const copy = element.cloneNode(true) as Element;
  for (const node of copy.querySelectorAll(chrome)) node.remove();
  // A highlighter's line-number table contains source cells and presentation-only gutters.
  const cells = copy.querySelectorAll('.hljs-ln-code');
  if (cells.length) return [...cells].map(cell => cell.textContent ?? '').join('\n');

  function text(node: Node): string {
    if (node.nodeType === 3) return node.nodeValue ?? '';
    if (node.nodeType !== 1) return '';
    const child = node as Element;
    if (child.tagName === 'BR') return '\n';
    const lines = [...child.children];
    if (lines.length && lines.every(item => item.matches(line) || (child.matches('ol.linenums') && item.tagName === 'LI')) &&
        ![...child.childNodes].some(item => item.nodeType === 3 && item.nodeValue?.includes('\n'))) {
      return lines.map(text).join('\n');
    }
    return [...child.childNodes].map(text).join('');
  }
  return text(copy);
}

function sourceBlock(document: Document, source: string, hint?: string): HTMLPreElement {
  const pre = document.createElement('pre');
  pre.setAttribute('data-reader-code', '');
  if (hint) pre.setAttribute('data-reader-language', hint);
  const code = document.createElement('code');
  code.textContent = source;
  pre.append(code);
  return pre;
}

export function normalizeArticleCode(document: Document): void {
  // Enlighter renders a second copy, a toolbar, and an internal raw view beside the author's original pre.
  for (const wrapper of document.querySelectorAll('.enlighter-default, .enlighter-codegroup-wrapper')) {
    if (!wrapper.isConnected || wrapper.parentElement?.closest('.enlighter-default, .enlighter-codegroup-wrapper')) continue;
    const groups = [...wrapper.querySelectorAll('.enlighter-code')];
    if (!groups.length) groups.push(wrapper);
    const originals: Element[] = [];
    let sibling = wrapper.nextElementSibling;
    while (sibling?.matches('pre.EnlighterJSRAW, pre.enlighter-origin') && originals.length < groups.length) {
      originals.push(sibling);
      sibling = sibling.nextElementSibling;
    }
    // Some integrations place their generated copy after the hidden source. Verify that pair by its raw text.
    if (!originals.length && groups.length === 1 && wrapper.previousElementSibling?.matches('pre.enlighter-origin, pre.EnlighterJSRAW')) {
      const previous = wrapper.previousElementSibling;
      const renderedRaw = groups[0].querySelector('.enlighter-raw');
      if (renderedRaw && codeText(previous).trim() === codeText(renderedRaw).trim()) originals.push(previous);
    }
    const blocks = groups.flatMap((group, index) => {
      const raw = originals[index] ?? group.querySelector('.enlighter-raw, pre');
      const rendered = group.querySelector('.enlighter');
      const source = raw ? codeText(raw) : rendered ? [...rendered.children].map(item => codeText(item).replace(/\u00a0/g, ' ')).join('\n') : '';
      return source.trim() ? [sourceBlock(document, source, languageHint(raw, group, wrapper))] : [];
    });
    if (blocks.length) {
      wrapper.replaceWith(...blocks);
      for (const original of originals) original.remove();
    }
  }

  // Prism, Rouge, Pygments, Highlight.js and SyntaxHighlighter use several different code and gutter layouts.
  const widgets = '.code-toolbar, .highlighter-rouge, .codehilite, .syntaxhighlighter, .highlighttable, .rouge-table, table.highlight, .gatsby-highlight, .sourceCode, .highlight, .code-block, .prism-code, .hljs, [class^="language-"], [class*=" language-"], [class*="highlight-source-"], [data-code-block], [role="code"]';
  for (const wrapper of [...document.querySelectorAll(widgets)].reverse()) {
    if (!wrapper.isConnected || !wrapper.matches('div, section, figure, table') || wrapper.closest('pre')) continue;
    const codeCells = wrapper.matches('table, .syntaxhighlighter') ?
      [...wrapper.querySelectorAll('td.rouge-code, td.code, td.blob-code')] : [];
    if (codeCells.length) {
      const sources = codeCells.map(cell => cell.querySelector('pre, .container, code') ?? cell);
      const content = sources.map(codeText).join('\n');
      if (content.trim()) wrapper.replaceWith(sourceBlock(document, content, languageHint(sources[0], wrapper)));
      continue;
    }
    const pre = wrapper.querySelector('pre');
    const code = wrapper.querySelector('code, .code-lines, .prism-code');
    const renderedLines = wrapper.querySelectorAll(line);
    if (!pre && !code && !renderedLines.length) continue;
    for (const element of wrapper.querySelectorAll(chrome)) element.remove();
    if (pre || wrapper.querySelector('figcaption, p, h1, h2, h3, h4')) continue;
    const source = code ?? wrapper;
    const content = codeText(source);
    if (content.trim()) wrapper.replaceWith(sourceBlock(document, content, languageHint(source, wrapper)));
  }

  for (const pre of document.querySelectorAll('pre')) {
    if (pre.hasAttribute('data-reader-code') || pre.closest('pre pre')) continue;
    if (pre.matches(chrome) || pre.closest('td.linenos, td.rouge-gutter, td.gutter, td.hljs-ln-numbers')) {
      pre.remove();
      continue;
    }
    if ((pre.matches('[hidden], [aria-hidden="true"]') || /display:\s*none/i.test(pre.getAttribute('style') ?? '')) &&
        !pre.matches('.EnlighterJSRAW, .enlighter-origin')) continue;
    const code = pre.querySelector(':scope > code') ?? pre;
    const content = codeText(code);
    if (content.trim()) pre.replaceWith(sourceBlock(document, content, languageHint(code, pre)));
  }
}

export function highlightArticleCode(root: Element): void {
  // Source-site classes must not survive the cleanup. Only generated syntax classes enter Pensive's HTML.
  for (const node of root.querySelectorAll('[class]')) node.removeAttribute('class');
  for (const pre of root.querySelectorAll('pre')) {
    const raw = pre.textContent ?? '';
    const code = root.ownerDocument.createElement('code');
    const supplied = registeredLanguage(pre.getAttribute('data-reader-language') ?? '', true);
    let language = supplied;
    if (!language && raw.length <= 120_000) {
      // Handle distinctive C++ templates and terminal prompts before statistical detection.
      if (/\btemplate\s*<|\b(?:public|private|protected)\s*:|\b(?:constexpr|reinterpret_cast|dynamic_cast|static_cast|decltype)\b/.test(raw)) language = 'cpp';
      else if (/^\s*\$\s+\S/m.test(raw)) language = 'shell';
      else {
        try {
          const result = highlighter.highlightAuto(raw.slice(0, 8192));
          if (result.relevance >= 2) language = result.language;
        } catch { /* Keep the complete source readable if a grammar cannot classify it. */ }
      }
    }
    if (language && language !== 'plaintext' && raw.length <= 120_000) {
      try {
        code.innerHTML = highlighter.highlight(raw, { language, ignoreIllegals: true }).value;
      } catch { code.textContent = raw; }
    }
    if (code.textContent !== raw) code.textContent = raw;
    code.className = `hljs language-${language ?? 'plaintext'}`;
    pre.replaceChildren(code);
  }
}
