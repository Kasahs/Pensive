// Packages and ad-hoc signs the Apple silicon app for local macOS use.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { packager } from '@electron/packager';

const [release] = await packager({
  dir: '.', name: 'Reader', appBundleId: 'com.reader.desktop',
  platform: 'darwin', arch: 'arm64', out: 'release', overwrite: true, asar: true,
  electronZipDir: process.env.READER_ELECTRON_ZIP_DIR,
  ignore: /^\/(src|test|scripts|release|vite\.config\.ts|tsconfig[^/]*|index\.html|widget\.html)(\/|$)/,
});
const bundle = join(release, 'Reader.app');
execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--preserve-metadata=entitlements,flags,runtime', bundle], { stdio: 'inherit' });
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
process.stdout.write(`Built ${bundle}\n`);
