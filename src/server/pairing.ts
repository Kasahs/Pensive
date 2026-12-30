// Issues single-use pairing codes and keeps revocable device credentials on this Mac.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { fail } from './library.js';

interface Device { id: string; name: string; digest: string; expiresAt: number }
export interface Pairing {
  codes: Map<string, number>;
  devices: Map<string, Device>;
  path: string;
  origin?: string;
  attempts: { reset: number; count: number };
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex');

export function openPairing(root: string, origin?: string): Pairing {
  const path = join(root, 'devices.json');
  let saved: Device[] = [];
  try { saved = JSON.parse(readFileSync(path, 'utf8')) as Device[]; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  return { codes: new Map(), devices: new Map(saved.filter(device => device.expiresAt > Date.now()).map(device => [device.id, device])), path, origin, attempts: { reset: 0, count: 0 } };
}

export function issuePairingCode(pairing: Pairing): { code: string; expiresAt: number } {
  for (const [key, expiry] of pairing.codes) if (expiry < Date.now()) pairing.codes.delete(key);
  if (pairing.codes.size >= 20) fail(429, 'Wait for an existing pairing code to expire.');
  const code = randomBytes(24).toString('base64url');
  const expiresAt = Date.now() + 180_000;
  pairing.codes.set(digest(code), expiresAt);
  return { code, expiresAt };
}

function saveDevices(pairing: Pairing): void {
  const temporary = `${pairing.path}.${randomUUID()}.part`;
  writeFileSync(temporary, JSON.stringify([...pairing.devices.values()]), { mode: 0o600, flag: 'wx', flush: true });
  renameSync(temporary, pairing.path);
}

export function pairDevice(pairing: Pairing, code: string, name: string): { id: string; token: string; expiresAt: number } {
  if (Date.now() > pairing.attempts.reset) pairing.attempts = { reset: Date.now() + 60000, count: 0 };
  if (++pairing.attempts.count > 16) fail(429, 'Wait before trying to pair again.');
  const key = digest(code);
  const expires = pairing.codes.get(key);
  if (!expires || expires < Date.now()) fail(401, 'The pairing code is invalid or expired.');
  const token = randomBytes(32).toString('base64url');
  const device = { id: randomUUID(), name, digest: digest(token), expiresAt: Date.now() + 90 * 86400_000 };
  pairing.devices.set(device.id, device);
  try { saveDevices(pairing); }
  catch (error) { pairing.devices.delete(device.id); throw error; }
  pairing.codes.delete(key);
  return { id: device.id, token, expiresAt: device.expiresAt };
}

export function revokeDevice(pairing: Pairing, id: string): void {
  const device = pairing.devices.get(id) ?? fail(404, 'The device is unavailable.');
  pairing.devices.delete(id);
  try { saveDevices(pairing); }
  catch (error) { pairing.devices.set(id, device); throw error; }
}

export function verifyOrigin(pairing: Pairing, request: IncomingMessage): void {
  const origin = request.headers.origin;
  if (origin && origin !== pairing.origin) fail(403, 'This browser origin is not paired with Pensive.');
}

export function requireDevice(pairing: Pairing, request: IncomingMessage): string {
  verifyOrigin(pairing, request);
  const header = request.headers.authorization?.match(/^Bearer ([\w-]{43})$/)?.[1];
  const cookie = pairing.origin && request.headers.cookie?.match(/(?:^|;\s*)__Host-reader=([\w-]{43})(?:;|$)/)?.[1];
  if (cookie && !header && !['GET', 'HEAD'].includes(request.method ?? '') && request.headers.origin !== pairing.origin) fail(403, 'Use the paired Pensive origin for this action.');
  const token = header || cookie;
  const key = token && digest(token);
  for (const device of pairing.devices.values()) if (device.digest === key && device.expiresAt > Date.now()) return device.id;
  return fail(401, 'Pair this device with Pensive on the Mac first.');
}
