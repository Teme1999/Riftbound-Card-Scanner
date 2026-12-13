import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildVersions } from '../.github/scripts/bump-release-version.mjs';
import { prepareUpdateRelease } from '../.github/scripts/prepare-update-release.mjs';
import { validateUpdateFeed, validateSigningKey } from '../scripts/validate-update-feed.mjs';

const version = '26.10.2601', releaseVersion = '2026.10.26.1';
const installerBytes = 'test installer bytes';
function signingData({ id = 1, algorithm = 'ED', bytes = installerBytes } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const packet = (alg, data) => Buffer.concat([Buffer.from(alg), Buffer.alloc(8, id), data]).toString('base64');
  const wrap = lines => Buffer.from(['untrusted comment: test', ...lines, ''].join('\r\n')).toString('base64');
  const key = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  const message = algorithm === 'ED' ? createHash('blake2b512').update(bytes).digest() : Buffer.from(bytes);
  const raw = sign(null, message, privateKey);
  const comment = `timestamp:1778613797\tfile:Riftbound Scanner_${version}_x64_en-US.msi`;
  const global = sign(null, Buffer.concat([raw, Buffer.from(comment)]), privateKey);
  return {
    publicKey: wrap([packet('Ed', key)]),
    signature: wrap([packet(algorithm, raw), 'trusted comment: ' + comment, global.toString('base64')]),
  };
}

test('MSI and semantic versions increase for same-day releases and date boundaries', () => {
  const first = buildVersions({year:2026,month:10,day:26},1), second = buildVersions({year:2026,month:10,day:26},2);
  assert.equal(first.semver,version); assert.equal(first.wixVersion,version);
  assert.equal(second.semver,'26.10.2602');
  assert.equal(buildVersions({year:2026,month:10,day:27},1).semver,'26.10.2701');
  assert.equal(buildVersions({year:2026,month:11,day:1},1).semver,'26.11.101');
  assert.throws(() => buildVersions({year:2026,month:2,day:31},1));
  assert.throws(() => buildVersions({year:2026,month:10,day:26},100));
});

test('release bump updates both locks and only the app package in Cargo.lock', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'riftbound-version-test-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  });
  const files = ['package.json', 'package-lock.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock'];
  await fs.mkdir(path.join(root, 'src-tauri'));
  for (const file of files) {
    await fs.copyFile(new URL('../' + file, import.meta.url), path.join(root, file));
  }
  const read = file => fs.readFile(path.join(root, file), 'utf8');
  const lock = await read('src-tauri/Cargo.lock');
  const current = JSON.parse(await read('package.json')).version;
  const packageHeader = 'name = "riftbound_scanner"';
  const normalized = value => value.replaceAll('\r\n', '\n');
  const currentHeader = packageHeader + '\nversion = "' + current + '"';
  assert.ok(normalized(lock).includes(currentHeader), 'checked-in Cargo.lock should match package.json');
  const script = fileURLToPath(new URL('../.github/scripts/bump-release-version.mjs', import.meta.url));
  const bump = index => spawnSync(process.execPath, [script, '--date=2099-12-31', '--index=' + index], { cwd: root, encoding: 'utf8' });
  const run = bump(98);
  assert.equal(run.status, 0, run.stderr);
  const expected = '99.12.3198';
  for (const file of files.slice(0, 3)) {
    assert.equal(JSON.parse(await read(file)).version, expected);
  }
  assert.equal(JSON.parse(await read('package-lock.json')).packages[''].version, expected);
  assert.equal(JSON.parse(await read('src-tauri/tauri.conf.json')).bundle.windows.wix.version, expected);
  assert.ok(normalized(await read('src-tauri/Cargo.toml')).includes(packageHeader + '\nversion = "' + expected + '"'));
  assert.equal(normalized(await read('src-tauri/Cargo.lock')), normalized(lock).replace(currentHeader, packageHeader + '\nversion = "' + expected + '"'));

  // Validate lock structure before writing any file.
  await fs.writeFile(path.join(root, 'src-tauri/Cargo.lock'), lock.replace(packageHeader, 'name = "other"'));
  const before = await Promise.all(files.map(read));
  const failure = bump(99);
  assert.notEqual(failure.status, 0);
  assert.match(failure.stderr, /riftbound_scanner package/);
  assert.deepEqual(await Promise.all(files.map(read)), before);
});

test('PR validation is read-only and documentation pushes do not publish installers', async () => {
  const release = await fs.readFile(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
  assert.match(release, /push:\s+branches:\s+- main\s+paths-ignore:\s+- 'docs\/\*\*'\s+- '\*\*\/\*\.md'/);
  assert.match(release, /git add [^\r\n]*src-tauri\/Cargo\.toml src-tauri\/Cargo\.lock/);
  assert.ok(release.includes('npm run test:playback'));
  assert.ok(release.indexOf('npm run test:playback') < release.indexOf('npm run desktop:build'));
  const validation = await fs.readFile(new URL('../.github/workflows/validate.yml', import.meta.url), 'utf8');
  assert.match(validation, /on:\s+pull_request:/);
  assert.match(validation, /permissions:\s+contents: read/);
  assert.match(validation, /persist-credentials: false/);
  assert.match(validation, /run: npm test/);
  assert.match(validation, /run: cargo test --locked/);
  assert.match(validation, /python -m unittest/);
  assert.doesNotMatch(validation, /pull_request_target|secrets\.|: write|git push|gh release|desktop:build/);
});

test('updater signing metadata authenticates the trusted comment and the full key, not just its ID', () => {
  const { signature, publicKey } = signingData();
  validateSigningKey(signature, publicKey);
  assert.throws(() => validateSigningKey(signingData({ id: 2 }).signature, publicKey), /different signing key/);
  assert.throws(() => validateSigningKey(signingData().signature, publicKey), /trusted comment or signature/);
  const changed = Buffer.from(signature, 'base64').toString('utf8').replace('1778613797', '2778613797');
  assert.throws(() => validateSigningKey(Buffer.from(changed).toString('base64'), publicKey), /trusted comment/);
  assert.throws(() => validateSigningKey(signingData({ algorithm: 'no' }).signature, publicKey), /algorithm/);
  assert.throws(() => validateSigningKey(signature + '!', publicKey), /signing data/);
});

for (const algorithm of ['ED', 'Ed']) test(`release packaging verifies ${algorithm} signatures against installer bytes`, async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(),'riftbound-release-test-'));
  t.after(async () => {
    assert.equal(path.dirname(path.resolve(root)),path.resolve(os.tmpdir()));
    await fs.rm(root,{recursive:true,force:true});
  });
  const directory = path.join(root,'src-tauri/target/release/bundle/msi'), output=path.join(root,'output');
  await fs.mkdir(directory,{recursive:true});
  await fs.writeFile(path.join(root,'package.json'),JSON.stringify({version,releaseVersion}));
  const { signature, publicKey } = signingData({ algorithm });
  const configPath = path.join(root,'src-tauri/tauri.conf.json');
  const config = { version, productName: 'Riftbound Scanner', bundle: { windows: { wix: { version } } },
    plugins: { updater: { pubkey: publicKey } } };
  await fs.writeFile(configPath, JSON.stringify(config));
  const name = `Riftbound Scanner_${version}_x64_en-US.msi`;
  const previous = 'Riftbound Scanner_26.10.2501_x64_en-US.msi';
  const prepare = () => prepareUpdateRelease({ root, output, repository: 'owner/repo', tag: `v${releaseVersion}` });
  for (const other of [previous, name.replace('x64','arm64'), name.replace('en-US','fi-FI'), name.replace('Scanner','Other')]) {
    await fs.writeFile(path.join(directory, other), installerBytes);
    await fs.writeFile(path.join(directory, other + '.sig'), signature);
  }
  await fs.writeFile(path.join(directory,name), installerBytes);
  await assert.rejects(prepare(), /No signed MSI updater artifact for version/);
  await fs.writeFile(path.join(directory,`${name}.sig`), signature);
  await fs.writeFile(path.join(directory, name + '.zip'), installerBytes);
  await fs.writeFile(path.join(directory, name + '.zip.sig'), signature);
  await assert.rejects(prepare(), /Ambiguous updater artifacts/);
  await fs.unlink(path.join(directory, name + '.zip.sig'));
  await fs.writeFile(configPath, JSON.stringify({ ...config, plugins: {} }));
  await assert.rejects(prepare(), /Missing updater verification key/);
  await fs.writeFile(configPath, JSON.stringify({ ...config, bundle: { windows: { wix: { version: '26.10.2501' } } } }));
  await assert.rejects(prepare(), /version files/);
  await fs.writeFile(configPath, JSON.stringify(config));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version, releaseVersion: '2026.10.27.1' }));
  await assert.rejects(prepareUpdateRelease({ root, output, repository: 'owner/repo', tag: 'v2026.10.27.1' }), /version files/);
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ version, releaseVersion }));
  await prepare();
  await assert.rejects(prepare(), /must be empty/);
  const feed=JSON.parse(await fs.readFile(path.join(output,'latest.json'),'utf8'));
  const file = path.join(output, 'RiftboundScanner_2026.10.26.1_x64_en-US.msi');
  assert.equal(await fs.readFile(file,'utf8'), installerBytes);
  assert.ok(feed.platforms['windows-x86_64'].url.endsWith('RiftboundScanner_2026.10.26.1_x64_en-US.msi'));
  await validateUpdateFeed(feed,{ directory:output, version, publicKey });
  await assert.rejects(validateUpdateFeed(feed, { directory: output, publicKey, signedFilename: previous }), /different installer/);
  const broken=structuredClone(feed); broken.platforms['windows-x86_64'].url=broken.platforms['windows-x86_64'].url.replace('RiftboundScanner','Riftbound%20Scanner');
  await assert.rejects(validateUpdateFeed(broken),/normalization/);
  await fs.writeFile(file, 'best installer bytes');
  await assert.rejects(validateUpdateFeed(feed,{ directory:output, publicKey }), /signature for installer bytes/);
  await fs.writeFile(path.join(output,'RiftboundScanner_2026.10.26.1_x64_en-US.msi.sig'),'wrong signature');
  await assert.rejects(validateUpdateFeed(feed,{directory:output}),/sidecar/);
});
