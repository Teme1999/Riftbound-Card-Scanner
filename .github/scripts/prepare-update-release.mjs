import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateUpdateFeed } from '../../scripts/validate-update-feed.mjs';
import { buildVersions } from './bump-release-version.mjs';

export async function prepareUpdateRelease({ root = process.cwd(), output, repository, tag, now = new Date() }) {
  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const config = JSON.parse(await fs.readFile(path.join(root, 'src-tauri/tauri.conf.json'), 'utf8'));
  const [year, month, day, index] = String(pkg.releaseVersion).split('.').map(Number);
  const expected = buildVersions({ year, month, day }, index);
  if (expected.releaseVersion !== pkg.releaseVersion || tag !== `v${expected.releaseVersion}` ||
      pkg.version !== expected.semver || config.version !== expected.semver ||
      config.bundle?.windows?.wix?.version !== expected.wixVersion) {
    throw new Error('Release version files/tag disagree.');
  }
  if (!config.plugins?.updater?.pubkey) throw new Error('Missing updater verification key.');
  // This app ships a direct x64 MSI. Never relabel an unrelated build, another
  // architecture, or a stale v1-compatible archive as the current installer.
  const directory = path.join(root, 'src-tauri/target/release/bundle/msi');
  const files = (await fs.readdir(directory, { withFileTypes: true })).filter(f => f.isFile()).map(f => f.name);
  const name = `${config.productName}_${pkg.version}_x64_en-US.msi`;
  if (!files.includes(name) || !files.includes(`${name}.sig`)) {
    throw new Error(`No signed MSI updater artifact for version ${pkg.version} was produced. Expected ${name}.`);
  }
  if (files.includes(`${name}.zip`) && files.includes(`${name}.zip.sig`)) {
    throw new Error('Ambiguous updater artifacts. Remove the obsolete signed MSI archive before packaging.');
  }
  const installer = path.join(directory, name);
  await fs.mkdir(output, { recursive:true });
  if ((await fs.readdir(output)).length) throw new Error('Release output directory must be empty.');
  const base = `RiftboundScanner_${pkg.releaseVersion}_x64_en-US.msi`;
  await fs.copyFile(installer, path.join(output, base));
  await fs.copyFile(`${installer}.sig`, path.join(output, `${base}.sig`));
  const signature = (await fs.readFile(path.join(output, `${base}.sig`), 'utf8')).trim();
  const entry = { signature, url:`https://github.com/${repository}/releases/download/${tag}/${base}` };
  const feed = { version:pkg.version, notes:'See the GitHub release notes for this version.', pub_date:now.toISOString(),
    platforms:{ 'windows-x86_64':entry, 'windows-x86_64-msi':entry } };
  await validateUpdateFeed(feed, { directory: output, version: pkg.version, repository, tag,
    publicKey: config.plugins.updater.pubkey, signedFilename: name });
  await fs.writeFile(path.join(output, 'latest.json'), `${JSON.stringify(feed, null, 2)}\n`);
  return { dir:output, artifact_name:`riftbound-installer-${pkg.releaseVersion}`, files:`${output}/*` };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = Object.fromEntries(process.argv.slice(2).map((arg) => {
    const index = arg.indexOf('='); return [arg.slice(2,index), arg.slice(index+1)];
  }));
  const result = await prepareUpdateRelease(args);
  if (process.env.GITHUB_OUTPUT) {
    await fs.appendFile(process.env.GITHUB_OUTPUT, Object.entries(result).map(([key,value]) => `${key}=${value}\n`).join(''));
  }
  console.log('Signed release artifacts and updater manifest validated.');
}
