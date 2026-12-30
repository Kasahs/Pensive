// Authenticates Apple silicon release metadata before trusting versions, policy, changelogs, or archives.
import { createPublicKey, verify } from 'node:crypto';
import { z } from 'zod';

const version = z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/).refine(value => value.split('.').every(part => part === String(Number(part))));
const base64 = (bytes: number) => z.string().refine(value => Buffer.from(value, 'base64').length === bytes && Buffer.from(value, 'base64').toString('base64') === value);
const asset = z.object({
  size: z.number().int().positive().max(2_000_000_000),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  signature: base64(64),
}).strict();
const schema = z.object({
  version,
  minimumVersion: version,
  changes: z.array(z.object({ version, notes: z.string().max(100_000) }).strict()).max(100),
  assets: z.object({ arm64: asset }).strict(),
}).strict();
const envelope = z.object({ payload: z.string(), signature: base64(64) }).strict();
export type ReleaseManifest = z.infer<typeof schema>;

export function compareVersions(left: string, right: string): number {
  const a = version.parse(left).split('.').map(Number);
  const b = version.parse(right).split('.').map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function readManifest(bytes: string, publicKey: string): ReleaseManifest {
  const signed = envelope.parse(JSON.parse(bytes));
  const payload = Buffer.from(signed.payload, 'base64');
  const key = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), Buffer.from(base64(32).parse(publicKey), 'base64')]), format: 'der', type: 'spki' });
  if (!verify(null, payload, key, Buffer.from(signed.signature, 'base64'))) throw new Error('Release metadata signature is invalid.');
  const manifest = schema.parse(JSON.parse(payload.toString('utf8')));
  if (compareVersions(manifest.minimumVersion, manifest.version) > 0 || manifest.changes[0]?.version !== manifest.version ||
      manifest.changes.some((change, index) => index > 0 && compareVersions(manifest.changes[index - 1].version, change.version) <= 0)) {
    throw new Error('Release version history is invalid.');
  }
  return manifest;
}
