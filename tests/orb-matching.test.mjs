import test from 'node:test';
import assert from 'node:assert/strict';
import cv from '@techstark/opencv-js';
import { matchOrbDescriptors, nearestOrbPairs } from '../src/lib/orbMatching.js';

await new Promise(resolve => {
  if (cv.Mat) resolve();
  else cv.onRuntimeInitialized = () => resolve();
});

function compareBoth(queries, references) {
  const mat = rows => cv.matFromArray(rows.length, 32, cv.CV_8UC1, Uint8Array.from(rows.flat()));
  const query = mat(queries), train = mat(references);
  const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const pairs = new cv.DMatchVectorVector();
  try {
    const fast = nearestOrbPairs(query, train);
    assert.ok(fast);
    matcher.knnMatch(query, train, pairs, 2);
    assert.equal(pairs.size(), queries.length);
    for (let i = 0; i < pairs.size(); i++) {
      const pair = pairs.get(i);
      try {
        const first = pair.get(0);
        assert.deepEqual(Array.from(fast.subarray(i * 3, i * 3 + 3)),
          [first.trainIdx, first.distance, pair.get(1).distance], 'query ' + i);
      } finally { pair.delete(); }
    }
    const matches = matchOrbDescriptors(cv, matcher, query, train);
    assert.deepEqual(matches, matchOrbDescriptors(cv, matcher, query, train, () => null));
    return matches;
  } finally { pairs.delete(); matcher.delete(); train.delete(); query.delete(); }
}

for (const count of [700, 850]) test(`ORB matches OpenCV for ${count} descriptors including the last word`, () => {
  let seed = 41;
  const row = () => Array.from({ length: 32 }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
  const queries = Array.from({ length: count }, row);
  const references = Array.from({ length: count }, row);
  for (let i = 0; i < 350; i++) {
    references[count - 1 - i] = queries[i].slice();
    references[count - 1 - i][31] ^= 128;
  }
  const matches = compareBoth(queries, references);
  assert.equal(matches.length, 350);
  assert.deepEqual(matches[0], { queryIdx: 0, trainIdx: count - 1, distance: 1 });
});

test('nearest-neighbor ties, ratio boundary and distance cutoff preserve OpenCV behavior', () => {
  const bits = n => Array.from({ length: 32 }, (_, i) => (1 << Math.min(8, Math.max(0, n - i * 8))) - 1);
  for (const [first, second, accepted] of [
    [0, 0, false], [0, 256, true], [256, 256, false], [18, 25, false],
    [17, 25, true], [55, 80, true], [56, 80, false], [20, 20, false],
  ]) {
    assert.equal(compareBoth([bits(0)], [bits(first), bits(second)]).length, Number(accepted));
  }
});

test('unsupported shapes and non-contiguous descriptors stay on the OpenCV path', () => {
  const mat = { rows: 700, cols: 32, isContinuous: () => true };
  for (const change of [{ cols: 31 }, { rows: 0 }, { rows: 2000 }, { isContinuous: () => false }]) {
    assert.equal(nearestOrbPairs({ ...mat, ...change }, mat), null);
    assert.equal(nearestOrbPairs(mat, { ...mat, ...change }), null);
  }
  assert.equal(nearestOrbPairs(mat, { ...mat, rows: 1 }), null);
});
