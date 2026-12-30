// Starts the built Pensive CLI and keeps each end-to-end service lifecycle bounded.
import { execFile, spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../../dist/node/server/cli.js', import.meta.url));
const execute = promisify(execFile);

export async function launchReader(profile, { port, origin } = {}) {
  const args = [cli, 'serve', '--data-dir', profile];
  if (port !== undefined) args.push('--listen', String(port));
  if (origin) args.push('--origin', origin);
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '';
  let stderr = '';
  let closing;
  const exited = new Promise(resolve => child.once('close', (code, signal) => resolve({ code, signal })));

  child.stderr.setEncoding('utf8').on('data', text => { stderr = (stderr + text).slice(-16000); });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Pensive did not start: ${stderr}`)), 12000);
    child.stdout.setEncoding('utf8').on('data', text => {
      stdout = (stdout + text).slice(-16000);
      const socket = /^Pensive is ready at ([^\r\n]+)\r?\n/m.exec(stdout)?.[1];
      const listener = /^Authenticated API on http:\/\/127\.0\.0\.1:(\d+)\r?\n/m.exec(stdout)?.[1];
      if (!socket || (port !== undefined && !listener)) return;
      clearTimeout(timer);
      resolve({ socket, port: listener ? Number(listener) : undefined });
    });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    void exited.then(({ code, signal }) => {
      clearTimeout(timer);
      reject(new Error(`Pensive exited before becoming ready (${code ?? signal}): ${stderr}`));
    });
  });

  function close() {
    return closing ??= (async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
      const result = await Promise.race([exited, delay(8000, null, { ref: false })]);
      if (!result) {
        child.kill('SIGKILL');
        await exited;
        throw new Error(`Pensive did not shut down cleanly: ${stderr}`);
      }
      if (result.code !== 0) throw new Error(`Pensive exited with ${result.code ?? result.signal}: ${stderr}`);
    })();
  }

  try { return { ...await ready, close }; }
  catch (error) { await close().catch(() => undefined); throw error; }
}

export async function restoreReader(archive, profile) {
  await execute(process.execPath, [cli, 'restore', archive, '--data-dir', profile], { timeout: 30000 });
}
