// Configures the public repository's tag-only release environment, protections, and Pages using an authenticated GitHub CLI.
import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';

const cli = process.env.PENSIVE_GH ?? 'gh';
const { repository, publicKey } = JSON.parse(readFileSync('config/release.json', 'utf8'));
const keyPath = '.release-keys/update.key';
if (statSync(keyPath).mode & 0o077) throw new Error('Offline key permissions must be 0600.');
const seed = readFileSync(keyPath, 'utf8').trim();
const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(seed, 'base64')]), format: 'der', type: 'pkcs8' });
if (createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') !== publicKey) throw new Error('Offline release key does not match the packaged public key.');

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

const existing = api('/environments/release', 'GET', undefined, true);
if (existing && existing.protection_rules?.some(rule => rule.type !== 'branch_policy')) throw new Error('Existing release environment has custom protection rules. Preserve and review them before configuring it.');
api('/environments/release', 'PUT', { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } });
const policyPath = '/environments/release/deployment-branch-policies';
const policies = api(policyPath).branch_policies ?? [];
if (policies.some(policy => policy.name !== 'v*' || policy.type !== 'tag')) throw new Error('Existing release environment allows other refs. Review its deployment policies first.');
if (!policies.length) api(policyPath, 'POST', { name: 'v*', type: 'tag' });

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

// Use stdin so the Ed25519 seed is never placed in command-line arguments or logs.
execFileSync(cli, ['secret', 'set', 'PENSIVE_UPDATE_SIGNING_KEY', '--env', 'release', '--repo', repository], { input: seed, stdio: ['pipe', 'inherit', 'inherit'] });
process.stdout.write('Pensive release environment, repository rules, immutable releases, Pages and update signing are configured.\n');
