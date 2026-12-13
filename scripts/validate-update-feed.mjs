import { createHash, createPublicKey, verify } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

// Node accepts non-base64 characters by default. Tauri's updater rejects them.
function decodeBase64(value, size) {
  const bytes = Buffer.from(value || '', 'base64');
  if (!bytes.length || bytes.toString('base64') !== value || (size && bytes.length !== size)) {
    throw new Error('Invalid updater signing data.');
  }
  return bytes;
}

function minisign(value, size) {
  const lines = new TextDecoder('utf-8', { fatal: true }).decode(decodeBase64(value)).split(/\r?\n/);
  const packet = decodeBase64(lines[1], size);
  const algorithm = packet.toString('latin1', 0, 2);
  if (!['Ed', 'ED'].includes(algorithm)) throw new Error('Unsupported updater signing algorithm.');
  return { algorithm, lines, id: packet.subarray(2, 10), data: packet.subarray(10) };
}

export function validateSigningKey(signature, publicKey) {
  const key = minisign(publicKey, 42), signed = minisign(signature, 74);
  if (!key.id.equals(signed.id)) {
    throw new Error('Updater signature uses a different signing key from tauri.conf.json.');
  }
  const prefix = 'trusted comment: ';
  if (!signed.lines[2]?.startsWith(prefix)) throw new Error('Missing updater trusted comment.');
  const comment = signed.lines[2].slice(prefix.length);
  const globalSignature = decodeBase64(signed.lines[3], 64);
  const verifier = createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: key.data.toString('base64url') }, format: 'jwk',
  });
  // Minisign authenticates the raw signature followed by the UTF-8 comment.
  if (!verify(null, Buffer.concat([signed.data, Buffer.from(comment)]), verifier, globalSignature)) {
    throw new Error('Invalid updater trusted comment or signature.');
  }
  return { verifier, algorithm: signed.algorithm, signature: signed.data, comment };
}

async function verifyArtifact(filename, { verifier, algorithm, signature }) {
  // Match Tauri's minisign-verify policy for both current and legacy signatures.
  let message;
  if (algorithm === 'ED') {
    const hash = createHash('blake2b512');
    for await (const chunk of createReadStream(filename)) hash.update(chunk);
    message = hash.digest();
  } else {
    message = await fs.readFile(filename);
  }
  if (!verify(null, message, verifier, signature)) throw new Error('Invalid updater signature for installer bytes.');
}

export async function validateUpdateFeed(feed, { directory, publicKey, version, repository, tag, signedFilename } = {}) {
  if (!feed?.version || (version && feed.version !== version)) throw new Error('Updater version mismatch.');
  const entries = Object.entries(feed.platforms || {});
  if (!entries.some(([key]) => key === 'windows-x86_64')) throw new Error('Missing Windows x64 updater target.');
  const verified = new Set();
  for (const [, entry] of entries) {
    const url = new URL(entry.url);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com') throw new Error('Unexpected updater URL.');
    if (repository && tag && !url.pathname.startsWith(`/${repository}/releases/download/${tag}/`)) throw new Error('Updater release URL mismatch.');
    const name = decodeURIComponent(url.pathname.split('/').at(-1));
    if (!/^[A-Za-z0-9_.-]+$/.test(name)) throw new Error('Updater filename must survive GitHub asset name normalization.');
    const signed = publicKey && validateSigningKey(entry.signature, publicKey);
    // Tauri records the native filename before we rename it for GitHub.
    const signedFile = signed?.comment?.split('\t').find(field => field.startsWith('file:'));
    if (signedFilename && signedFile && signedFile.slice(5) !== signedFilename) {
      throw new Error('Updater trusted comment names a different installer.');
    }
    if (directory) {
      const filename = path.join(directory, name);
      const artifact = await fs.stat(filename);
      if (!artifact.isFile() || !artifact.size) throw new Error('Empty updater artifact.');
      const signature = (await fs.readFile(`${filename}.sig`, 'utf8')).trim();
      if (signature !== entry.signature) throw new Error('Updater signature does not match its artifact sidecar.');
      // The x64 and x64-msi targets normally point to the same large installer.
      if (signed && !verified.has(filename)) {
        await verifyArtifact(filename, signed);
        verified.add(filename);
      }
    }
  }
  return feed;
}
