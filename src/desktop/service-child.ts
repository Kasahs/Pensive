// Hosts the standalone service inside Electron’s bundled Node runtime when the app owns it.
import { startService } from '../server/service.js';

const profile = process.argv.at(-1)!;
void startService(profile).then(service => {
  process.parentPort?.postMessage({ ready: true, socket: service.socket });
  process.parentPort?.on('message', (message: { data: unknown }) => {
    if (message.data === 'stop') void service.close().then(() => process.exit(0));
  });
}).catch(error => {
  process.parentPort?.postMessage({ error: error instanceof Error ? error.message : 'Pensive service failed to start.' });
  process.exit(1);
});
