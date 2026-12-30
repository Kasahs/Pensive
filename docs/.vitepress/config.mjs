// Defines the documentation navigation and renders validated Mermaid source as local static assets.
import { defineConfig } from 'vitepress';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const base = process.env.PENSIVE_DOCS_BASE || '/';
const diagrams = JSON.parse(readFileSync(new URL('./diagram-cache.json', import.meta.url), 'utf8'));
const domains = {
  library: 'Library and search', 'file-access': 'File identity and recovery',
  'book-reading': 'PDF and EPUB reading', 'web-articles': 'Offline web articles',
  workspace: 'Workspace and commands', annotations: 'Highlights and notes',
  'agent-conversations': 'AI conversations', 'rich-replies': 'Rich replies',
  settings: 'Preferences and agents', 'backup-and-storage': 'Backup and storage',
  'private-access': 'Headless and private access', updates: 'Installation and updates',
};
const page = (text, link) => ({ text, link });

export default defineConfig({
  title: 'Pensive', description: 'Product, architecture and engineering reference',
  base, lastUpdated: true, cleanUrls: false,
  markdown: {
    config(md) {
      const fence = md.renderer.rules.fence;
      md.renderer.rules.fence = (tokens, index, options, env, self) => {
        const token = tokens[index];
        if (token.info.trim() !== 'mermaid') return fence(tokens, index, options, env, self);
        const source = token.content.trim();
        const id = createHash('sha256').update(source).digest('hex').slice(0, 16);
        if (!diagrams.includes(id)) throw new Error('Unvalidated Mermaid diagram: ' + id);
        const src = '/diagrams/' + id;
        const full = base + 'diagrams/' + id;
        return '<figure class="doc-diagram"><div class="doc-diagram-scroll">' +
          '<img class="diagram-light" src="' + src + '-light.svg" alt="Mermaid diagram, see source below">' +
          '<img class="diagram-dark" src="' + src + '-dark.svg" alt="Mermaid diagram, see source below">' +
          '</div><figcaption><a class="diagram-light" href="' + full + '-light.svg" target="_blank" rel="noopener">Open full-size diagram</a>' +
          '<a class="diagram-dark" href="' + full + '-dark.svg" target="_blank" rel="noopener">Open full-size diagram</a></figcaption>' +
          '<details><summary>Mermaid source</summary><pre v-pre><code>' +
          md.utils.escapeHtml(source) + '</code></pre></details></figure>\n';
      };
    }
  },
  themeConfig: {
    search: { provider: 'local' },
    nav: [page('Features', '/features/library/'), page('Architecture', '/architecture/overview'), page('Operations', '/operations/ci-cd-plan'), page('Decisions', '/decisions/')],
    sidebar: [
      { text: 'Getting started', items: [page('Overview', '/'), page('Installation', '/getting-started/installation'), page('Build from source', '/getting-started/building-from-source')] },
      { text: 'User stories & features', items: Object.entries(domains).map(([slug,title]) => ({
        text: title, collapsed: true, items: [page('User stories', '/features/'+slug+'/'),page('Flows and states','/features/'+slug+'/flows-and-states'),page('Internals and performance','/features/'+slug+'/internals-and-perf')]
      })) },
      { text: 'Architecture', items: [page('Overview','/architecture/overview'),page('C4 context','/architecture/c4-context'),page('C4 containers','/architecture/c4-containers'),page('C4 components','/architecture/c4-components'),page('Performance budget','/architecture/performance-budget'),page('Trust boundaries','/architecture/security')] },
      { text: 'Operations', items: [page('CI/CD and releases','/operations/ci-cd-plan'),page('Automated updates','/operations/automated-updates'),page('E2E evaluation','/operations/evaluation')] },
      { text: 'Decisions', items: [page('ADR index','/decisions/'),page('Documentation stack','/decisions/001-documentation-stack'),page('Identity compatibility','/decisions/002-identity-compatibility'),page('Distribution','/decisions/003-distribution'),page('Reading colours','/decisions/004-reading-colours'),page('EPUB chapter window','/decisions/005-epub-window'),page('Design history','/decisions/history')] },
      { text: 'Reference', items: [page('Original specification','/reference/product-specification'),page('Rebrand and migration','/reference/migration'),page('Contributing','/contributing'),page('Feature template','/features/_template')] },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/Kasahs/Pensive' }],
  }
});
