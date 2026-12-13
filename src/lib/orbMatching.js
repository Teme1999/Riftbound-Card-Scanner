import { orbKernel } from './orbKernel.generated.js';

const DESCRIPTOR_BYTES = 32;
const RESULT_BYTES = 3 * Int32Array.BYTES_PER_ELEMENT;

// Compile once in the visual worker. The two ORB masks share this fixed
// workspace. Its contents are fully overwritten for every synchronous call.
let kernel;
function getKernel() {
  if (kernel === undefined) {
    try {
      const { memory, nearest } = new WebAssembly.Instance(new WebAssembly.Module(orbKernel)).exports;
      kernel = { bytes: new Uint8Array(memory.buffer), nearest };
    } catch {
      // Keep using OpenCV when a webview disallows an additional WASM module.
      kernel = null;
    }
  }
  return kernel;
}

// A view into scratch memory, consumed before the next comparison. Rows
// contain the winning index and both distances, in original query order.
export function nearestOrbPairs(query, train) {
  if (query.cols !== DESCRIPTOR_BYTES || train.cols !== DESCRIPTOR_BYTES ||
      query.rows < 1 || train.rows < 2 || !query.isContinuous() || !train.isContinuous()) return null;
  const workspace = getKernel();
  const split = query.rows * DESCRIPTOR_BYTES;
  const output = split + train.rows * DESCRIPTOR_BYTES;
  if (!workspace || output + query.rows * RESULT_BYTES > workspace.bytes.length) return null;
  const source = query.data, reference = train.data;
  if (source.length !== split || reference.length !== output - split) return null;
  workspace.bytes.set(source, 0);
  workspace.bytes.set(reference, split);
  workspace.nearest(split, output);
  return new Int32Array(workspace.bytes.buffer, output, query.rows * 3);
}

export function matchOrbDescriptors(cv, matcher, query, train, nearest = nearestOrbPairs) {
  const matches = [];
  const consider = (queryIdx, trainIdx, distance, next) => {
    if (distance < .72 * next && distance <= 55) matches.push({ queryIdx, trainIdx, distance });
  };
  const rows = nearest(query, train);
  if (rows) {
    for (let i = 0; i < query.rows; i++) {
      const p = i * 3;
      consider(i, rows[p], rows[p + 1], rows[p + 2]);
    }
    return matches;
  }
  const pairs = new cv.DMatchVectorVector();
  try {
    matcher.knnMatch(query, train, pairs, 2);
    for (let i = 0, count = pairs.size(); i < count; i++) {
      const pair = pairs.get(i);
      try {
        if (pair.size() >= 2) {
          const first = pair.get(0);
          consider(first.queryIdx, first.trainIdx, first.distance, pair.get(1).distance);
        }
      } finally { pair.delete(); }
    }
    return matches;
  } finally { pairs.delete(); }
}
