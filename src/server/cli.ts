#!/usr/bin/env node
// Provides the standalone Pensive service and local backup and pairing commands.
import { existsSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { restoreLibrary } from './files.js';
import { defaultProfile, localJson, profileSocket } from './local.js';
import { startService } from './service.js';

function argumentsFor(argv: string[]) {
  const command = argv.shift();
  let profile = defaultProfile();
  let port: number | undefined;
  let origin: string | undefined;
  const rest: string[] = [];
  while (argv.length) {
    const item = argv.shift()!;
    if (item === '--data-dir') {
      const folder = argv.shift();
      if (!folder || folder.startsWith('--')) throw new Error('Specify a profile directory after --data-dir.');
      profile = resolve(folder);
    } else if (item === '--listen') {
      const value = argv.shift();
      port = value === undefined ? NaN : Number(value);
      if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Specify a loopback port between 0 and 65535.');
    } else if (item === '--origin') {
      const url = new URL(argv.shift() ?? '');
      if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Specify a private HTTPS origin.');
      origin = url.origin;
    } else rest.push(item);
  }
  return { command, profile, port, origin, rest };
}

async function main() {
  const { command, profile, port, origin, rest } = argumentsFor(process.argv.slice(2));
  if (command === 'serve') {
    const service = await startService(profile, { port, origin });
    process.stdout.write(`Pensive is ready at ${service.socket}\n${service.port === undefined ? '' : `Authenticated API on http://127.0.0.1:${service.port}\n`}`);
    const shutdown = () => { void service.close().then(() => { process.exitCode = 0; }); };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
    return;
  }
  if (command === 'restore' && rest[0]) {
    await restoreLibrary(resolve(rest[0]), profile);
    process.stdout.write(`Restored Pensive profile at ${profile}\n`);
    return;
  }
  const socket = profileSocket(existsSync(profile) ? realpathSync(profile) : profile);
  if (command === 'pair') {
    const pairing = await localJson<{ code: string; expiresAt: number }>(socket, '/v1/pair', 'POST');
    process.stdout.write(`${pairing.code}\n`);
  } else if (command === 'devices') process.stdout.write(`${JSON.stringify(await localJson(socket, '/v1/devices'), null, 2)}\n`);
  else if (command === 'revoke' && rest[0]) await localJson(socket, `/v1/devices/${encodeURIComponent(rest[0])}`, 'DELETE');
  else if (command === 'backup' && rest[0]) {
    await localJson(socket, '/v1/backup', 'POST', { destination: resolve(rest[0]) });
    process.stdout.write(`Saved complete library backup at ${resolve(rest[0])}\n`);
  } else {
    process.stdout.write(`Pensive commands\n  pensive serve [--data-dir PATH] [--listen PORT] [--origin HTTPS_ORIGIN]\n  pensive backup DESTINATION [--data-dir PATH]\n  pensive restore BACKUP --data-dir NEW_PROFILE\n  pensive pair | devices | revoke DEVICE_ID [--data-dir PATH]\n`);
    if (command && !['help', '--help'].includes(command)) process.exitCode = 1;
  }
}

void main().catch(error => {
  process.stderr.write(`Pensive: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
