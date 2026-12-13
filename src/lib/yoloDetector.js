import * as ort from 'onnxruntime-web/wasm';
import { resolveAppUrl } from './runtime.js';
import { getDetectorLetterbox, selectGuideDetection, cropCardBox } from './scanGeometry.js';
import { isScanFrameCancelled } from './scanQuality.js';
import { createDetectorWorker } from './detectorWorker.js';

const MODEL_URLS = {
  normal: resolveAppUrl('/models/yolo11n-obb-riftbound.onnx'),
  quantized: resolveAppUrl('/models/yolo11n-obb-riftbound-q8.onnx'),
};
// Rotate only the retry after complete misses in a continuous camera view.
// Always start with the trained context and return to native scale regularly.
const RETRY_SCALES = [1, .7, .925];

ort.env.wasm.wasmPaths = resolveAppUrl('/ort/');
ort.env.wasm.numThreads = 1;

const isDevelopment = import.meta.env.DEV;
const debugLog = (...args) => {
  if (isDevelopment) {
    console.log(...args);
  }
};

export const DetectorState = {
  UNLOADED: 'unloaded',
  LOADING: 'loading',
  WARMING: 'warming',
  READY: 'ready',
  ERROR: 'error',
};

function getSourceSize(source) {
  return {
    width: source?.width || source?.videoWidth || source?.naturalWidth || 0,
    height: source?.height || source?.videoHeight || source?.naturalHeight || 0,
  };
}

class YOLODetector {
  constructor() {
    this.onnxSession = null;
    this.loadGeneration = 0;
    this.state = DetectorState.UNLOADED;
    this.inputSize = 640;
    this.confidenceThreshold = 0.75;
    this.iouThreshold = 0.45;
    this.modelFormat = 'onnx';
    this.modelPreference = 'quantized';
    this._warmupComplete = false;
  }

  async initialize(modelPreference = 'quantized') {
    const generation = ++this.loadGeneration;
    this.missedView = null;
    this.state = DetectorState.LOADING;
    let candidate;
    this.modelPreference = modelPreference === 'normal' ? 'normal' : 'quantized';

    try {
      const modelUrl = MODEL_URLS[this.modelPreference];
      debugLog('[YOLO] Loading ONNX model:', modelUrl);

      if (!this.disableWorker && typeof Worker !== 'undefined') {
        try {
          candidate = await createDetectorWorker(modelUrl, resolveAppUrl('/ort/'));
          if (this.loadGeneration !== generation) return;
          this.state = DetectorState.WARMING;
          await this._warmup(candidate);
        } catch (error) {
          await this._release(candidate);
          candidate = null;
          if (this.loadGeneration !== generation) return;
          this.disableWorker = true;
          console.warn('[YOLO] Using local inference after worker setup failed', error);
        }
      }
      if (!candidate) {
        candidate = await ort.InferenceSession.create(modelUrl, {
          executionProviders: ['wasm'],
          graphOptimizationLevel: 'all',
        });
        if (this.loadGeneration !== generation) return;
        this.state = DetectorState.WARMING;
        await this._warmup(candidate);
      }
      if (this.loadGeneration !== generation) return;
      const previous = this.onnxSession;
      this.onnxSession = candidate;
      candidate = null;
      this._warmupComplete = true;
      if (previous) void this._release(previous);

      this.state = DetectorState.READY;
      debugLog('[YOLO] Detector ready:', this.modelPreference);
    } catch (error) {
      if (this.loadGeneration !== generation) return;
      this.state = DetectorState.ERROR;
      const message = error?.message || String(error);
      throw new Error(`Failed to load ONNX detector model from /models/: ${message}`);
    } finally {
      if (candidate) await this._release(candidate);
    }
  }

  async _release(session) {
    try { await session?.release?.(); }
    catch (error) { console.warn('[YOLO] Could not release model', error); }
  }

  async _warmup(session) {

    const dummyData = new Float32Array(this.inputSize * this.inputSize * 3).fill(0.5);
    const dummyTensor = new ort.Tensor('float32', dummyData, [1, 3, this.inputSize, this.inputSize]);
    await session.run({ images: dummyTensor });
  }

  async detect(source, { allowProposals = false, inspectProposal, isCurrent = () => true } = {}) {
    if (this.state !== DetectorState.READY || !this.onnxSession) {
      return [];
    }

    const { width, height } = getSourceSize(source);
    if (!width || !height) {
      return [];
    }

    if (!source.scanRegion) return this._onnxDetect(source, width, height, 1, isCurrent);
    // A tight camera ROI can make a close card larger than the detector's
    // training distribution. Leave context, then retry only when the guide
    // contains no primary detection. Matching still crops natively.
    const generation = this.loadGeneration;
    const previous = this.missedView;
    this.missedView = null;
    const detections = await this._onnxDetect(source, width, height, 0.85);
    // The camera can advance or the model can change during inference. Never
    // pay for a second pass on an invalid frame or combine two model outputs.
    if (generation !== this.loadGeneration || isScanFrameCancelled(source) || !isCurrent()) return [];
    if(selectGuideDetection(detections, source.scanRegion.guide))return detections;
    // Single-threaded ORT can resolve without yielding to the camera timer.
    // Give motion and configuration changes a chance to cancel a costly retry.
    if (source.scanMotionContext && !this.onnxSession?.workerBacked) {
      await new Promise(resolve => setTimeout(resolve, 0));
      if (generation !== this.loadGeneration || isScanFrameCancelled(source) || !isCurrent()) return [];
    }
    const { scanMotionContext: context, scanMotionEpoch: epoch, capturedAt, frameId } = source;
    const track = allowProposals && context && context.epoch === epoch && !source.scanMoving &&
      Number.isFinite(capturedAt) && Number.isFinite(frameId);
    // A foil surface can stay invisible at the same two scales for seconds.
    // Spend the existing second inference on another scale, never a third
    // pass. Keep the native retry when this frame already has a proposal.
    const firstProposal = selectGuideDetection(detections.proposals || [], source.scanRegion.guide);
    const retry = track && previous?.context === context && previous.epoch === epoch &&
      previous.generation === generation && previous.frameId < frameId &&
      capturedAt > previous.capturedAt && capturedAt - previous.capturedAt <= 1000 &&
      !firstProposal ? previous.next : 0;
    const inference = this._onnxDetect(source, width, height, RETRY_SCALES[retry]);
    // Start artwork verification only on a stable camera frame while the
    // other worker checks the native scale. The retry still has priority.
    if (track && firstProposal && inspectProposal && this.onnxSession?.workerBacked) {
      inspectProposal(this._withCrop({ ...firstProposal, detectorProposal: true }, source, width, height));
    }
    const fallback = await inference;
    if (generation !== this.loadGeneration || isScanFrameCancelled(source) || !isCurrent()) return [];
    if(selectGuideDetection(fallback,source.scanRegion.guide)||!allowProposals)return fallback;
    // Borderless art may lack a confident detector box. Preserve its actual
    // score and require independent visual/text verification downstream.
    const proposals=this._nmsOBB([...(detections.proposals||[]),...(fallback.proposals||[])])
      .filter(proposal=>selectGuideDetection([proposal],source.scanRegion.guide)).slice(0,3);
    if (track && !proposals.length) this.missedView = {
      context, epoch, capturedAt, frameId, generation, next: (retry + 1) % RETRY_SCALES.length,
    };
    return proposals.map(proposal => this._withCrop({ ...proposal, detectorProposal: true }, source, width, height));
  }

  _withCrop(detection, source, width, height) {
    // Defer pixel work until a surviving box is actually selected for matching.
    const { cx, cy, w, h, angle } = detection.box;
    Object.defineProperty(detection, 'cropCanvas', {
      configurable: true,
      get: () => {
        const value = this._cropRotated(source, width, height, cx, cy, w, h, angle);
        Object.defineProperty(detection, 'cropCanvas', { value });
        return value;
      },
    });
    return detection;
  }

  async _onnxDetect(source, srcW, srcH, contextScale = 1, retryPhotoIfCurrent) {
    const { scale, newW, newH, padX, padY } = getDetectorLetterbox(srcW, srcH, this.inputSize, contextScale);

    const canvas = this.inputCanvas ??= document.createElement('canvas');
    if (canvas.width !== this.inputSize) canvas.width = this.inputSize;
    if (canvas.height !== this.inputSize) canvas.height = this.inputSize;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    ctx.fillStyle = '#727272';
    ctx.fillRect(0, 0, this.inputSize, this.inputSize);
    ctx.drawImage(source, 0, 0, srcW, srcH, padX, padY, newW, newH);

    // Keep the original draw and alpha blending. Read the complete projected
    // rectangle, including fractional edge pixels and a one-pixel guard band.
    // Outside that band every channel is the opaque letterbox grey.
    const left = Math.max(0, Math.floor(padX) - 1);
    const top = Math.max(0, Math.floor(padY) - 1);
    const width = this.inputSize - 2 * left, bottom = this.inputSize - top;
    const data = ctx.getImageData(left, top, width, bottom - top).data;
    const planeSize = this.inputSize * this.inputSize;
    const inputData = this.inputBuffer?.length === 3 * planeSize ? this.inputBuffer : new Float32Array(3 * planeSize);
    this.inputBuffer = null; // Another invocation may overlap session.run().
    if (left || top) inputData.fill(114 / 255);
    let pixel = 0;
    for (let y = top; y < bottom; y++) {
      const start = y * this.inputSize + left;
      for (let i = start; i < start + width; i++, pixel += 4) {
        inputData[i] = data[pixel] / 255;
        inputData[planeSize + i] = data[pixel + 1] / 255;
        inputData[2 * planeSize + i] = data[pixel + 2] / 255;
      }
    }

    const tensor = new ort.Tensor('float32', inputData, [1, 3, this.inputSize, this.inputSize]);
    const generation = this.loadGeneration;
    const session = this.onnxSession;
    let results;
    try {
      results = await session.run({ images: tensor });
    } catch (error) {
      if (generation !== this.loadGeneration) return [];
      if (!session.workerBacked) throw error;
      // Retire the broken worker even if creating the local model fails.
      this.disableWorker = true;
      this.onnxSession = null;
      this._warmupComplete = false;
      void this._release(session);
      console.warn('[YOLO] Recovering from background inference failure', error);
      const recovery = this.initialize(this.modelPreference);
      const recoveryGeneration = this.loadGeneration;
      await recovery;
      // The tensor may be detached, but an uploaded photo can be drawn
      // afresh once. Live scans must wait for a new camera observation.
      if (recoveryGeneration !== this.loadGeneration || !retryPhotoIfCurrent?.() ||
          source.scanMotionContext || source.frameId != null || source.videoWidth || isScanFrameCancelled(source)) return [];
      return this._onnxDetect(source, srcW, srcH, contextScale);
    } finally {
      const reusable = results?.recycledInput ?? inputData;
      if (generation === this.loadGeneration && reusable.byteLength) this.inputBuffer = reusable;
    }
    if (generation !== this.loadGeneration) return [];
    const output = results.output0 || results[Object.keys(results)[0]];
    const outputData = output.data;

    const detections = [],proposals=[];
    const numDetections = output.dims?.[2] || 8400;

    for (let i = 0; i < numDetections; i += 1) {
      const conf = outputData[4 * numDetections + i];
      if (conf < Math.min(.25,this.confidenceThreshold)) {
        continue;
      }

      // Map from YOLO letterbox space back into the original source coordinates.
      const cx = (outputData[0 * numDetections + i] - padX) / scale;
      const cy = (outputData[1 * numDetections + i] - padY) / scale;
      const w = outputData[2 * numDetections + i] / scale;
      const h = outputData[3 * numDetections + i] / scale;
      const angle = outputData[5 * numDetections + i];
      if(conf<this.confidenceThreshold){
        const ratio=Math.min(w,h)/Math.max(w,h);
        if(ratio>=.5&&ratio<=.94)proposals.push({box:{cx,cy,w,h,angle},confidence:conf});
        continue;
      }
      detections.push({ box: { cx, cy, w, h, angle }, confidence: conf });
    }

    const primary = this._nmsOBB(detections).map(item => this._withCrop(item, source, srcW, srcH));
    Object.defineProperty(primary,'proposals',{value:this._nmsOBB(proposals)});
    return primary;
  }

  _cropRotated(source, sourceWidth, sourceHeight, cx, cy, w, h, angle) {
    return cropCardBox(source, { cx, cy, w, h, angle });
  }

  _nmsOBB(detections) {
    if (detections.length <= 1) return detections;

    detections.sort((a, b) => b.confidence - a.confidence);
    const kept = [];

    for (const det of detections) {
      let dominated = false;
      for (const keptDet of kept) {
        if (this._computeOBBIoU(det.box, keptDet.box) > this.iouThreshold) {
          dominated = true;
          break;
        }
      }
      if (!dominated) kept.push(det);
    }

    return kept;
  }

  _computeOBBIoU(box1, box2) {
    const x1 = Math.max(box1.cx - box1.w / 2, box2.cx - box2.w / 2);
    const y1 = Math.max(box1.cy - box1.h / 2, box2.cy - box2.h / 2);
    const x2 = Math.min(box1.cx + box1.w / 2, box2.cx + box2.w / 2);
    const y2 = Math.min(box1.cy + box1.h / 2, box2.cy + box2.h / 2);

    const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    const area1 = box1.w * box1.h;
    const area2 = box2.w * box2.h;
    const union = area1 + area2 - intersection;

    return union > 0 ? intersection / union : 0;
  }

  dispose() {
    this.loadGeneration++;
    this.missedView = null;
    void this._release(this.onnxSession);
    this.onnxSession = null;
    this.inputCanvas = null;
    this.inputBuffer = null;
    this.state = DetectorState.UNLOADED;
    this._warmupComplete = false;
  }
}

let detectorInstance = null;

export function getDetector() {
  if (!detectorInstance) {
    detectorInstance = new YOLODetector();
  }
  return detectorInstance;
}

export default YOLODetector;
