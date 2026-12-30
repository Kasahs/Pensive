// Builds ad-hoc-signed native or universal Pensive bundles and optional distributable assets.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { packager } from '@electron/packager';

const arch = process.env.PENSIVE_ARCH ?? process.arch;
const output = resolve(process.env.PENSIVE_PACKAGE_OUT ?? 'release');
const releaseVersion = process.env.PENSIVE_RELEASE_VERSION;
const configurationFile = process.env.PENSIVE_RELEASE_CONFIG;
const withUpdater = Boolean(releaseVersion);
const version = releaseVersion ?? JSON.parse(await readFile('package.json', 'utf8')).version;
if (!['arm64', 'x64', 'universal'].includes(arch) || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid package architecture or release version.');
const configuration = withUpdater ? JSON.parse(await readFile(configurationFile ?? 'config/release.json', 'utf8')) : undefined;
const bundleID = configuration?.fixtureBase ? 'com.reader.desktop.update-fixture' : 'com.reader.desktop';
if (configuration?.fixtureBase && !configurationFile) throw new Error('Fixture configuration is only allowed explicitly.');
const exec = (file, args) => execFileSync(file, args, { stdio: 'inherit' });
const sign = path => exec('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', '--preserve-metadata=entitlements,flags,runtime', path]);
const verify = path => exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', path]);

// Allowlist runtime files. Never copy a profile, a local signing key, Git config, or arbitrary root files.
const electronVersion = JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version;
const checksums = JSON.parse(await readFile('node_modules/electron/checksums.json', 'utf8'));
const temporary = await mkdtemp(join(tmpdir(), 'pensive-package-'));
try {
  const zipDirectory = process.env.PENSIVE_ELECTRON_ZIP_DIR ?? process.env.READER_ELECTRON_ZIP_DIR ?? temporary;
  for (const target of arch === 'universal' ? ['arm64', 'x64'] : [arch]) {
    const filename = `electron-v${electronVersion}-darwin-${target}.zip`;
    const zip = join(zipDirectory, filename);
    if (zipDirectory === temporary) {
      const response = await fetch(`https://github.com/electron/electron/releases/download/v${electronVersion}/${filename}`, { signal: AbortSignal.timeout(300000) });
      if (!response.ok || !response.body) throw new Error('Electron download failed.');
      await pipeline(Readable.fromWeb(response.body), createWriteStream(zip));
    }
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(zip)) digest.update(chunk);
    if (digest.digest('hex') !== checksums[filename]) throw new Error('Electron distribution checksum mismatch.');
  }
  const [release] = await packager({
    dir: '.', name: 'Pensive', appBundleId: bundleID,
    platform: 'darwin', arch, out: output, overwrite: true, asar: true,
    appVersion: version, buildVersion: version,
    electronVersion, electronZipDir: zipDirectory,
    ignore: file => Boolean(file && !/^\/(dist|node_modules|package\.json|package-lock\.json)(\/|$)/.test(file)),
    afterCopy: [async ({ buildPath }) => {
      const path = join(buildPath, 'package.json');
      const pkg = JSON.parse(await readFile(path, 'utf8'));
      pkg.version = version;
      await writeFile(path, JSON.stringify(pkg));
    }],
    ...(configuration ? { extendInfo: {
      SUPublicEDKey: configuration.publicKey, SUVerifyUpdateBeforeExtraction: true,
      SUAllowsKeyRotationBeforeExtraction: false, SUAllowsPackageUpdates: false,
      SUEnableAutomaticChecks: false,
    }} : {}),
  });
  const bundle = join(release, 'Pensive.app');
  if (configuration) {
    // The official Sparkle distribution is independently pinned by version and SHA-256.
    const sparkleVersion = '2.11.1';
    const expected = 'd1ab0b72bb04127d1bc3c530a65521a69399149c772d18937e4b5a18a73ade98';
    const archive = process.env.PENSIVE_SPARKLE_ARCHIVE ?? join(temporary, 'sparkle.tar.xz');
    if (!process.env.PENSIVE_SPARKLE_ARCHIVE) {
      const response = await fetch(`https://github.com/sparkle-project/Sparkle/releases/download/${sparkleVersion}/Sparkle-${sparkleVersion}.tar.xz`, { signal: AbortSignal.timeout(120000) });
      if (!response.ok || !response.body) throw new Error('Sparkle download failed.');
      await pipeline(Readable.fromWeb(response.body), createWriteStream(archive));
    }
    const digest = createHash('sha256');
    for await (const chunk of createReadStream(archive)) digest.update(chunk);
    if (digest.digest('hex') !== expected) throw new Error('Sparkle distribution checksum mismatch.');
    exec('/usr/bin/tar', ['-xf', archive, '-C', temporary, './Sparkle.framework', './LICENSE']);
    const resources = join(bundle, 'Contents/Resources');
    const helper = join(resources, 'PensiveInstaller.app');
    const contents = join(helper, 'Contents');
    await mkdir(join(contents, 'MacOS'), { recursive: true });
    await mkdir(join(contents, 'Frameworks'), { recursive: true });
    exec('/usr/bin/ditto', [join(temporary, 'Sparkle.framework'), join(contents, 'Frameworks/Sparkle.framework')]);
    await cp(join(temporary, 'LICENSE'), join(contents, 'Resources-Sparkle-LICENSE'));
    await writeFile(join(contents, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${bundleID}.update-installer</string><key>CFBundleExecutable</key><string>PensiveInstaller</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleVersion</key><string>${version}</string><key>LSUIElement</key><true/></dict></plist>`);
    exec('/usr/bin/xcrun', ['clang', `-DPENSIVE_BUNDLE_ID=@"${bundleID}"`, '-fobjc-arc', '-fblocks', '-O2', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=13.0', '-F', temporary, '-framework', 'Sparkle', '-framework', 'Cocoa', '-Wl,-rpath,@executable_path/../Frameworks', 'scripts/native/update-installer.m', '-o', join(contents, 'MacOS/PensiveInstaller')]);
    await writeFile(join(resources, 'pensive-release.json'), JSON.stringify(configuration));
    sign(helper);
    verify(helper);
  }
  sign(bundle);
  verify(bundle);
  exec('/usr/bin/lipo', [join(bundle, 'Contents/MacOS/Pensive'), '-verify_arch', ...(arch === 'universal' ? ['arm64', 'x86_64'] : [arch === 'x64' ? 'x86_64' : arch])]);
  if (process.env.PENSIVE_RELEASE_ASSETS === '1') {
    const assets = join(output, 'assets');
    await mkdir(assets, { recursive: true });
    if (arch !== 'universal') exec('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', bundle, join(assets, `Pensive-${version}-mac-${arch}.zip`)]);
    const staging = join(temporary, 'dmg');
    await mkdir(staging);
    exec('/usr/bin/ditto', [bundle, join(staging, 'Pensive.app')]);
    await symlink('/Applications', join(staging, 'Applications'));
    exec('/usr/bin/hdiutil', ['create', '-ov', '-format', 'UDZO', '-fs', 'HFS+', '-volname', 'Pensive', '-srcfolder', staging, join(assets, `Pensive-mac-${arch}.dmg`)]);
  }
  process.stdout.write(`Built ${bundle}\n`);
} finally {
  await rm(temporary, { recursive: true, force: true });
}
