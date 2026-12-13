import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

export const stages = ['detectorMs', 'rankMs', 'workerMs', 'visualMs', 'totalMs'];
export const round = value => Math.round(value * 10) / 10;

export function median(values) {
  const times = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!times.length) return null;
  return round((times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2);
}

export async function readFrames(path) {
  const bytes = await readFile(path);
  // Windows PowerShell may redirect native stdout as UTF-16LE.
  const log = bytes.toString(bytes[0] === 255 && bytes[1] === 254 ? 'utf16le' : 'utf8');
  const lines = log.replace(/^\uFEFF/, '').split(/\r?\n/);
  const summaries = lines.filter(line => line.startsWith('SUMMARY '));
  assert.equal(summaries.length, 1, 'Expected one completed frame benchmark per file.');
  const rows = lines.filter(line => line.startsWith('FRAME ')).map(line => JSON.parse(line.slice(6)));
  assert.equal(rows.length, JSON.parse(summaries[0].slice(8)).count, 'Incomplete frame log.');
  return rows;
}

export function compareFrames(before, after) {
  assert.ok(before.length && before.length === after.length, 'Expected two logs with the same nonzero frame count.');
  const changedEvidence = [], changedCandidates = [], comparable = [];
  for (const [i, a] of before.entries()) {
    const b = after[i];
    assert.ok(a.pixels && a.signature && b.signature && a.settings && b.settings, 'Missing pixel, settings or evidence hash.');
    assert.ok(Number.isInteger(a.frameId) && a.frameId > 0 && Number.isFinite(a.mediaMs), 'Missing decoded frame identity.');
    assert.deepEqual([b.frameId, b.mediaMs, b.pixels], [a.frameId, a.mediaMs, a.pixels], 'Different source frame at index ' + i);
    assert.equal(a.settings, b.settings, 'Model, guide, set filter or card count changed.');
    if (a.candidate !== b.candidate) changedCandidates.push(a.frameId);
    if (a.signature !== b.signature) changedEvidence.push(a.frameId);
    // Missing detections, different results and timeouts cannot speed up the
    // paired comparison. They remain visible in each run and the change lists.
    else if (a.candidate && a.candidate === b.candidate && Number.isFinite(a.workerMs) && Number.isFinite(b.workerMs)) {
      comparable.push([a, b]);
    }
  }
  const pairedMedianMs = {};
  for (const key of stages) {
    const pairs = comparable.filter(([a,b]) => Number.isFinite(a[key]) && Number.isFinite(b[key]));
    pairedMedianMs[key] = {
      count: pairs.length, before: median(pairs.map(([a]) => a[key])), after: median(pairs.map(([,b]) => b[key])),
      delta: median(pairs.map(([a,b]) => b[key] - a[key])),
    };
  }
  return { count: before.length, distinctFrames: new Set(before.map(row => row.frameId)).size,
    changedCandidates, changedEvidence, pairedMedianMs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 4, 'Usage: node scripts/compare-recording-frames.mjs before.log after.log');
  console.log('PAIRED', JSON.stringify(compareFrames(await readFrames(process.argv[2]), await readFrames(process.argv[3]))));
}
