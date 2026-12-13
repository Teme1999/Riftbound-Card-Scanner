import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compareFrames } from '../scripts/compare-recording-frames.mjs';

test('optional replay entry points parse without launching a browser or requiring recordings', () => {
  for (const name of ['test-playback', 'playback-browser', 'test-recording', 'test-recording-frames', 'recording-frame-browser']) {
    const path = fileURLToPath(new URL('../scripts/' + name + '.mjs', import.meta.url));
    execFileSync(process.execPath, ['--check', path], { windowsHide: true });
  }
});

const row = (frameId, totalMs, extra = {}) => ({
  frameId, mediaMs: frameId * 32, pixels: 'pixel-' + frameId, signature: 'proof-' + frameId,
  candidate: 'card-' + frameId, settings: 'set', workerMs: 18, totalMs, ...extra,
});

test('paired frame comparisons require identical source images in the same order', () => {
  const baseline = [row(3, 60), row(7, 50)];
  for (const patch of [{ frameId: 8 }, { mediaMs: 225 }, { pixels: 'different' }, { settings: 'different' }]) {
    assert.throws(() => compareFrames(baseline, [baseline[0], row(7, 55, patch)]));
  }
  assert.throws(() => compareFrames(baseline, [...baseline].reverse()));
  for (const key of ['settings', 'pixels', 'signature', 'frameId', 'mediaMs']) {
    const incomplete = [{ ...baseline[0], [key]: undefined }];
    assert.throws(() => compareFrames(incomplete, incomplete));
  }
  assert.throws(() => compareFrames(baseline, []));
  assert.throws(() => compareFrames([], []));
});

test('paired timings exclude misses and evidence changes and compute the median of individual differences', () => {
  const missed = { candidate: null, workerMs: null };
  const before = [row(1, 200), row(2, 250), row(3, 800), row(4, 500), row(5, 550), row(6, 600, missed)];
  const after = [row(1, 180), row(2, 210), row(3, 790), row(4, 50, { signature: 'changed' }),
    row(5, 60, { signature: 'missing', ...missed }), row(6, 60, missed)];
  const result = compareFrames(before, after);
  assert.deepEqual(result.changedCandidates, [5]);
  assert.deepEqual(result.changedEvidence, [4, 5]);
  assert.deepEqual(result.pairedMedianMs.totalMs, { count: 3, before: 250, after: 210, delta: -20 });
  assert.deepEqual(result.pairedMedianMs.detectorMs, { count: 0, before: null, after: null, delta: null });
});

test('adjacent timestamps that decode to one physical frame are reported separately from unique images', () => {
  const frames = [row(2, 40), row(2, 45)];
  const result = compareFrames(frames, frames);
  assert.equal(result.count, 2);
  assert.equal(result.distinctFrames, 1);
  assert.equal(result.pairedMedianMs.workerMs.delta, 0);
});
