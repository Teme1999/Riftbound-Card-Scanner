// One isolated ONNX runtime per initialized model. The caller can switch
// models while a request is pending, so every response belongs to a job.
export async function createDetectorWorker(modelUrl, wasmPath,
  makeWorker = () => new Worker(new URL('../workers/detector.worker.js', import.meta.url), { type: 'module' })) {
  const worker = makeWorker();
  const jobs = new Map();
  let nextId = 0, closed = false;
  function close(reason) {
    if (closed) return;
    closed = true;
    worker.terminate();
    for (const job of jobs.values()) {
      clearTimeout(job.timer);
      job.reject(reason);
    }
    jobs.clear();
  }
  worker.onerror = worker.onmessageerror = () => close(new Error('Detector worker failed'));
  worker.onmessage = ({ data }) => {
    const job = jobs.get(data.id);
    if (!job) return;
    if (data.error) return close(new Error(data.error));
    jobs.delete(data.id);
    clearTimeout(job.timer);
    job.resolve(data);
  };
  function request(message, transfer = []) {
    if (closed) return Promise.reject(new Error('Detector worker closed'));
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => close(new Error('Detector worker timed out')), message.modelUrl ? 15000 : 5000);
      jobs.set(id, { resolve, reject, timer });
      try { worker.postMessage({ id, ...message }, transfer); }
      catch (error) { close(error); }
    });
  }
  await request({ modelUrl, wasmPath });
  return {
    workerBacked: true,
    async run({ images }) {
      const input = images.data;
      const result = await request({ input, dims: images.dims }, [input.buffer]);
      return { output0: { data: result.values, dims: result.dims }, recycledInput: result.input };
    },
    release() { close(new Error('Detector model released')); },
  };
}
