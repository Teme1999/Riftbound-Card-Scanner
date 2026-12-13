// Only imported by the fixed-frame test build. No camera, collection, text
// verification or acceptance loop is started by this entry point.
import { getDetector } from '@frame-source/lib/yoloDetector.js';
import { getMatcher } from '@frame-source/lib/cardMatcher.js';
import { CardVisualVerifier } from '@frame-source/lib/cardVisualVerifier.js';
import { selectGuideDetection } from '@frame-source/lib/scanGeometry.js';
import { recognizeCard } from '@frame-source/lib/cardRecognition.js';

const detector = getDetector(), matcher = getMatcher(), visualVerifier = new CardVisualVerifier();
const now = () => performance.now();
let rankMs = 0;
const rankFeatures = matcher.rankFeatures.bind(matcher);
matcher.rankFeatures = (...args) => {
  const start = now();
  try { return rankFeatures(...args); }
  finally { rankMs += now() - start; }
};

window.initFrameTest = async model => {
  const [, , ready] = await Promise.all([detector.initialize(model), matcher.initialize(), visualVerifier.ensureReady()]);
  if (!ready || !matcher.ready) throw new Error('Could not initialize the visual verifier and reference database.');
  return matcher.cards.length;
};

window.scanTestFrame = async ({ frameId, png, region, setFilter }) => {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(png), c => c.charCodeAt(0))], { type: 'image/png' }));
  const source = Object.assign(document.createElement('canvas'), {
    width: bitmap.width, height: bitmap.height, scanRegion: region, frameId,
  });
  source.getContext('2d').drawImage(bitmap, 0, 0);
  bitmap.close();
  // An expired job still owns its slot until the worker replies. Do not let
  // one timeout silently skip the next sample's geometry verification.
  const deadline = now() + 5000;
  while (visualVerifier.pending && now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
  if (visualVerifier.pending || !await visualVerifier.ensureReady()) throw new Error('Visual worker stalled.');
  const start = now();
  const detections = await detector.detect(source, { allowProposals: true });
  const detection = selectGuideDetection(detections, region.guide);
  const detectedAt = now(), detectorMs = detectedAt - start;
  if (!detection) return { status: 'outside-guide', detectorMs, totalMs: detectorMs };
  const ratio = detection.box.w / Math.max(1, detection.box.h);
  if (Math.abs(Math.min(ratio, 1 / ratio) - 63 / 88) > .22) {
    return { status: 'aspect-rejected', detectorMs, totalMs: detectorMs };
  }
  rankMs = 0;
  const result = await recognizeCard({ source, detection, matcher, setFilter, visualVerifier, candidates: true });
  const end = now(), proof = result.visualVerification, match = result.match;
  const candidate = match?.card?.id;
  const geometry = proof?.candidates?.find(entry => entry.cardId === candidate) ?? proof;
  // Keep the full precision evidence for hashing, omitting only runtime data.
  const { workerMs, ...evidence } = proof ?? {};
  return {
    status: proof?.reason || proof?.status || result.quality?.issue || 'no-proof',
    candidate, inliers: geometry?.inliers, score: match?.similarity,
    detectorMs, rankMs, workerMs, visualMs: end - detectedAt, totalMs: end - start,
    evidence: { box: detection.box, confidence: detection.confidence, proposal: detection.detectorProposal,
      evidence, candidates: match?.candidates?.map(({ card, similarity, secondBestSim }) => [card.id, similarity, secondBestSim]) },
  };
};
