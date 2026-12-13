import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildVersions } from '../.github/scripts/bump-release-version.mjs';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');

test('checked-in release date and index match npm, Cargo, Tauri, both locks and the MSI', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  const config = JSON.parse(await read('src-tauri/tauri.conf.json'));
  const [year, month, day, index] = pkg.releaseVersion.split('.').map(Number);
  const versions = buildVersions({ year, month, day }, index);
  assert.equal(versions.releaseVersion, pkg.releaseVersion);
  assert.equal(config.bundle.windows.wix.version, versions.wixVersion);
  for (const version of [pkg.version, lock.version, lock.packages[''].version, config.version]) {
    assert.equal(version, versions.semver);
  }
  for (const file of ['src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']) {
    const matches = [...(await read(file)).matchAll(/^name = "riftbound_scanner"\r?\nversion = "([^"]+)"$/gm)];
    assert.deepEqual(matches.map(match => match[1]), [versions.semver], file);
  }
});

test('release CLI rejects a partly numeric index before reading or modifying any project files', () => {
  const cli = fileURLToPath(new URL('../.github/scripts/bump-release-version.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, '--index=1oops'], {
    cwd: fileURLToPath(new URL('./', import.meta.url)), encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Expected --index/);
});
