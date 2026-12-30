// Configures repository protections and Pages without accessing the local signing key.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const cli = process.env.PENSIVE_GH ?? 'gh';
const { repository } = JSON.parse(readFileSync('config/release.json', 'utf8'));

function api(path, method = 'GET', value = undefined, allowMissing = false) {
  try {
    const output = execFileSync(cli, ['api', '--method', method, '-H', 'X-GitHub-Api-Version: 2022-11-28', `repos/${repository}${path}`, ...(value === undefined ? [] : ['--input', '-'])], {
      input: value === undefined ? undefined : JSON.stringify(value), encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'],
    });
    return output ? JSON.parse(output) : {};
  } catch (error) {
    if (allowMissing && /HTTP 404/.test(String(error.stderr))) return undefined;
    throw new Error(`GitHub ${method} ${path}: ${String(error.stderr).trim()}`);
  }
}

const repo = api('');
if (repo.private || repo.default_branch !== 'main' || !repo.permissions?.admin) throw new Error('GitHub admin access to the public Pensive main repository is required.');

const rulesets = api('/rulesets');
const admin = [{ actor_id: 5, actor_type: 'RepositoryRole', bypass_mode: 'always' }];
const desired = [
  { name: 'Pensive release tag creation', target: 'tag', enforcement: 'active', bypass_actors: admin, conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } }, rules: [{ type: 'creation' }] },
  { name: 'Pensive release tag protection', target: 'tag', enforcement: 'active', conditions: { ref_name: { include: ['refs/tags/v*'], exclude: [] } }, rules: [{ type: 'update' }, { type: 'deletion' }] },
  { name: 'Pensive main maintainers', target: 'branch', enforcement: 'active', bypass_actors: admin, conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } }, rules: [{ type: 'update' }] },
  { name: 'Pensive main history', target: 'branch', enforcement: 'active', conditions: { ref_name: { include: ['refs/heads/main'], exclude: [] } }, rules: [{ type: 'non_fast_forward' }, { type: 'deletion' }] },
];
for (const rule of desired) {
  const prior = rulesets.find(item => item.name === rule.name);
  if (!prior) api('/rulesets', 'POST', rule);
  else {
    const actual = api(`/rulesets/${prior.id}`);
    if (actual.enforcement !== 'active' || actual.target !== rule.target ||
        !rule.rules.every(expected => actual.rules?.some(item => item.type === expected.type)) ||
        !rule.conditions.ref_name.include.every(ref => actual.conditions?.ref_name?.include.includes(ref))) {
      throw new Error(`Existing ruleset ${rule.name} differs from the required protection. Review it in GitHub settings.`);
    }
  }
}

api('/actions/permissions/workflow', 'PUT', { default_workflow_permissions: 'read', can_approve_pull_request_reviews: false });
api('/immutable-releases', 'PUT');
const pages = api('/pages', 'GET', undefined, true);
if (!pages) api('/pages', 'POST', { build_type: 'workflow' });
else if (pages.build_type !== 'workflow') api('/pages', 'PUT', { build_type: 'workflow' });

process.stdout.write('Pensive repository rules, immutable releases and Pages are configured.\n');
