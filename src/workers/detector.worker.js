import * as ort from 'onnxruntime-web/wasm';

// Run only inference here. The camera, image sampling, proposal thresholds
// and all acceptance rules remain in the existing detector and scan hooks.
let session;
self.onmessage = async ({ data: { id, modelUrl, wasmPath, input, dims } }) => {
  try {
    if (modelUrl) {
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmPaths = wasmPath;
      session = await ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm'], graphOptimizationLevel: 'all',
      });
      self.postMessage({ id, ready: true });
      return;
    }
    const images = new ort.Tensor('float32', input, dims);
    const results = await session.run({ images });
    const output = results.output0 ?? Object.values(results)[0];
    // Output may be a view into runtime-owned memory. Only transfer buffers
    // we own, including the original 640x640 input for the next invocation.
    const values = output.data.slice();
    self.postMessage({ id, input, values, dims: output.dims }, [input.buffer, values.buffer]);
  } catch (error) {
    self.postMessage({ id, error: String(error?.message || error) });
  }
};
