// Opt-in local benchmark. Select the same source frames independently of
// inference speed. This measures a detector + artwork pass, never auto-lock.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { build, preview } from 'vite';
import { compareFrames, median, readFrames, round, stages } from './compare-recording-frames.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'build-only': { type: 'boolean' }, 'run-only': { type: 'boolean' },
    tag: { type: 'string', default: 'current' }, src: { type: 'string', default: 'src' },
    compare: { type: 'string' },
  },
});
assert.match(values.tag, /^[a-zA-Z0-9_-]{1,48}$/);
assert.ok(!(values['build-only'] && values['run-only']), 'Choose either --build-only or --run-only.');
const outDir = 'src-tauri/target/recording-frames-' + values.tag;

async function buildFrames() {
  const source = await realpath(values.src);
  const local = relative(await realpath('.'), source);
  assert.ok(local && !isAbsolute(local) && !local.startsWith('..'), '--src must be inside this checkout.');
  await build({
    build: { outDir },
    resolve: { alias: { '@frame-source': source } },
    plugins: [{
      name: 'scanner-frame-benchmark', enforce: 'pre',
      transform(_, id) {
        if (id.endsWith('/src/main.jsx')) return "import '/scripts/recording-frame-browser.mjs';";
      },
    }],
  });
}

async function selectFrames() {
  const [source, list] = positionals;
  assert.ok(source && positionals.length <= 2,
    'Usage: node scripts/test-recording-frames.mjs <session-id or video path> [milliseconds,milliseconds,...]');
  const file = /^\d+$/.test(source) && process.env.LOCALAPPDATA
    ? join(process.env.LOCALAPPDATA, 'Teme1999', 'RiftboundScanner', 'data', 'debug-recordings',
      'riftbound-scan-session-' + source + '.webm')
    : resolve(source);
  assert.match(extname(file), /^\.(webm|mp4)$/i);
  const journal = (await readFile(file.slice(0, -extname(file).length) + '.jsonl', 'utf8'))
    .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
  const meta = journal.find(e => e.type === 'session-start')?.metadata;
  assert.equal(meta?.video?.content, 'camera-only', 'Expected a scanner session journal.');
  const camera = journal.filter(e => e.type === 'camera-frame' && e.region?.guide);
  assert.ok(camera.length, 'Missing recorded camera region.');
  const eventType = journal.some(e => e.type === 'accepted') ? 'accepted' : 'queued';
  const historical = journal.filter(e => e.type === eventType).slice(0, 20);
  const times = list == null ? historical.map(e => e.tMs) : list.split(',').map(t => t.trim() ? Number(t) : NaN);
  assert.ok(times.length && times.length <= 32 && times.every((ms, i) =>
    Number.isFinite(ms) && ms >= 0 && (i === 0 || ms > times[i-1])),
    'Provide 1 to 32 increasing nonnegative media timestamps in milliseconds.');
  const samples = times.map(ms => ({
    ms, region: (camera.findLast(e => e.tMs <= ms) ?? camera[0]).region,
  }));
  const python = process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python';
  // Decode before measuring. No server route, temp file or saved frame.
  const proc = spawnSync(existsSync(python) ? python : 'python', ['scripts/recording-frame-decode.py', file], {
    input: JSON.stringify(samples), encoding: 'utf8', windowsHide: true,
    maxBuffer: 256 * 1024 * 1024, timeout: 120000,
  });
  if (proc.error || proc.status !== 0) throw new Error(proc.error?.message ?? proc.stderr);
  const decoded = proc.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line));
  assert.equal(decoded.length, samples.length);
  const model = meta.detectorModel === 'normal' ? 'normal' : 'quantized';
  const setFilter = Array.isArray(meta.setFilter) ? meta.setFilter : [];
  return { samples, decoded, model, setFilter, historical: list == null ? historical : [] };
}

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

async function runFrames({ samples, decoded, model, setFilter, historical }) {
  const server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 } });
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  let browser;
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin || url.protocol === 'data:' ? route.continue() : route.abort();
    });
    await page.goto(origin);
    const cards = await page.evaluate(model => window.initFrameTest(model), model);
    console.log('Fixed camera frames', { tag: values.tag, cards, model, setFilter, count: samples.length });
    const rows = [];
    for (const [i, { ms, region }] of samples.entries()) {
      const { png, frameId, mediaMs, pixels } = decoded[i];
      const { evidence, ...result } = await page.evaluate(input => window.scanTestFrame(input), {
        png, frameId, region, setFilter,
      });
      const signature = digest([result.status, result.candidate, result.score, evidence]);
      const settings = digest([model, cards, setFilter, region]);
      const row = { ms: round(ms), mediaMs, frameId, pixels, settings, signature, ...result, historical: historical[i]?.result?.card?.id };
      for (const k of Object.keys(row)) if (k.endsWith('Ms') && Number.isFinite(row[k])) row[k] = round(row[k]);
      rows.push(row);
      console.log('FRAME', JSON.stringify(row));
    }
    assert.deepEqual(errors, []);
    console.log('Single-frame artwork results. Historical IDs are not independently labeled accuracy.');
    console.log('SUMMARY', JSON.stringify({
      count: rows.length, distinctFrames: new Set(rows.map(r => r.frameId)).size, candidates: rows.filter(r => r.candidate).length,
      verified: rows.filter(r => r.status === 'verified').length,
      runeArtwork: rows.filter(r => r.status === 'rune-artwork').length,
      historicalAgreement: historical.length ? rows.filter((r,i) => r.candidate && r.candidate === historical[i].result?.card?.id).length : null,
      medianMs: Object.fromEntries(stages.map(k => [k, median(rows.map(r => r[k]))])),
    }));
    if (values.compare) console.log('PAIRED', JSON.stringify(compareFrames(await readFrames(values.compare), rows)));
  } finally {
    await browser?.close();
    await server.close();
  }
}

const selection = values['build-only'] ? null : await selectFrames();
if (!values['run-only']) await buildFrames();
if (selection) await runFrames(selection);
