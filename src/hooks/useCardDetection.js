import { useState, useRef, useCallback, useEffect } from 'react';
import { getDetector, DetectorState } from '../lib/yoloDetector.js';
import { CardTextIndex } from '../lib/cardTextIdentity.js';
import { getMatcher } from '../lib/cardMatcher.js';
import { inspectCameraCrop, recognizeCard, buildRecognitionResult, applyTextVerification } from '../lib/cardRecognition.js';
import { hasLocalArtworkSupport } from '../lib/localArtwork.js';
import { selectGuideDetection, mapDetectionBox } from '../lib/scanGeometry.js';
import { attachScanEvidence, copyScanEvidence } from '../lib/scanEvidence.js';
import { emitScanDiagnostic } from '../lib/scanDiagnostics.js';
import { frameDifference, isScanFrameCancelled, isUnchangedLockedFrame } from '../lib/scanQuality.js';
import { CardVisualVerifier } from '../lib/cardVisualVerifier.js';
import { hasStrongVisualProof, canReuseVisualBox } from '../lib/cardVisualProof.js';
import { hasRuneArtwork } from '../lib/cardRuneVerification.js';

/**
 * Hook for single-frame card detection (tap to scan).
 *
 * Orchestrates:
 *   1. YOLO detection on a captured frame
 *   2. Card matching on detected crops (via CardMatcher)
 */
export function useCardDetection({ scanSetFilter = 'all', minSimilarity = 0.90, cropRefiner = null, textVerifier = null, recognitionContext = '', cameraIsActive = true } = {}) {
  const [detectorState, setDetectorState] = useState(DetectorState.UNLOADED);
  const [detectorMode, setDetectorMode] = useState('unloaded');
  const [isProcessing, setIsProcessing] = useState(false);
  const [lastDetection, setLastDetection] = useState(null);

  const detectorRef = useRef(null);
  const busyRef = useRef(false);
  const lastProcessedFrameRef = useRef(null);
  const minSimilarityRef = useRef(minSimilarity);
  const scanSetFilterRef = useRef(scanSetFilter);
  const cropRefinerRef = useRef(cropRefiner);
  const epochRef = useRef(0);
  const textVerifierRef = useRef(textVerifier);
  const textIndexRef = useRef(null);
  const visualVerifierRef = useRef(null);
  const visualFollowupRef = useRef(null);
  const lastMatchRef = useRef(null);
  const comparedSceneRef = useRef(null);

  const resetRecognition = useCallback(() => {
    epochRef.current++;
    visualFollowupRef.current = null;
    lastMatchRef.current = null;
    comparedSceneRef.current = null;
    textVerifierRef.current?.reset();
    setLastDetection(null);
  }, []);

  // Lower floor used only by auto-scan temporal voting.
  const CANDIDATE_SIMILARITY_FLOOR = 0.62;
  const TARGET_ASPECT_RATIO = 63 / 88;
  const MAX_ASPECT_DEVIATION = 0.22;

  useEffect(() => {
    scanSetFilterRef.current = scanSetFilter;
    minSimilarityRef.current = minSimilarity;
    cropRefinerRef.current = cropRefiner;
    textVerifierRef.current?.reset();
    textVerifierRef.current = textVerifier;
    epochRef.current++;
  }, [scanSetFilter, minSimilarity, cropRefiner, textVerifier, recognitionContext, cameraIsActive]);
  useEffect(() => () => { epochRef.current++; textVerifierRef.current?.reset(); visualVerifierRef.current?.dispose(); visualVerifierRef.current=null; }, []);

  /**
   * Initialize the YOLO detector
   */
  const initDetector = useCallback(async (modelPreference = 'normal') => {
    epochRef.current++;
    try {
      const detector = getDetector();
      detectorRef.current = detector;
      setDetectorState(DetectorState.LOADING);
      setDetectorMode('loading');

      if (typeof Worker !== 'undefined') {
        visualVerifierRef.current ||= new CardVisualVerifier();
        void visualVerifierRef.current.ensureReady();
      }

      await detector.initialize(modelPreference);
      setDetectorState(detector.state);
      setDetectorMode(detector.modelFormat || 'ready');
    } catch (error) {
      console.error('[Detection] Init failed:', error);
      setDetectorState(DetectorState.ERROR);
      setDetectorMode('error');
      throw error;
    }
  }, []);

  // The camera and photo importer share one detector. Failed worker recovery
  // affects both, even if the request that triggered it has been cancelled.
  const syncDetectorFailure = useCallback(() => {
    if (detectorRef.current?.state !== DetectorState.ERROR) return false;
    setDetectorState(DetectorState.ERROR);
    setDetectorMode('error');
    setLastDetection(null);
    return true;
  }, []);

  /**
   * Detect cards in a single frame (tap to scan).
   * Captures one frame, runs YOLO + matching, returns result.
   */
  const detectSingleFrame = useCallback(async (captureFrame, options = {}) => {
    if (busyRef.current || !detectorRef.current || detectorRef.current.state !== DetectorState.READY) return null;
    const matcher = getMatcher();
    if (!matcher.ready) return null;
    const afterFrameId = lastProcessedFrameRef.current;
    const followup = visualFollowupRef.current;
    const verifiedRune = options.includeCandidate && followup?.verifiedRune && followup.epoch === epochRef.current &&
      followup.revision === matcher.revision && followup.cardId !== options.lockedCardId ? followup : null;
    const frame = captureFrame?.({ afterFrameId, verifiedRune });
    if (!frame) return { skipped: true };
    const unusableFrame = frame.scanMoving || ['too-dark', 'too-bright'].includes(frame.scanQuality?.issue);
    if (frame.frameId != null && afterFrameId != null && frame.frameId <= afterFrameId) {
      return unusableFrame ? null : { skipped: true };
    }
    if (frame.frameId != null) lastProcessedFrameRef.current = frame.frameId;
    // Continue sampling for motion while a card that was already saved is
    // stationary. Never delay the first sighting or a confirmation frame.
    const previous = lastMatchRef.current;
    if (options.includeCandidate && !unusableFrame && previous?.cardId === options.lockedCardId &&
        previous?.epoch === epochRef.current && previous.revision === matcher.revision &&
        isUnchangedLockedFrame(previous, frame, Date.now())) {
      emitScanDiagnostic('detector-idle', { frameId: frame.frameId, cardId: options.lockedCardId });
      return { skipped: true };
    }
    lastMatchRef.current = null;
    busyRef.current = true;
    setIsProcessing(true);
    const observedAt = Date.now();
    const epoch = epochRef.current;
    const matcherRevision = matcher.revision;
    // The camera buffer keeps sampling while workers run. Once the scene or
    // settings change, stop before dispatching any further work on old pixels.
    const isCurrent = () => !isScanFrameCancelled(frame) && epoch === epochRef.current && matcher.revision === matcherRevision;
    const observation = { observedAt, frameId: frame.frameId, capturedAt: frame.capturedAt ?? observedAt,
      detectorModel:detectorRef.current.modelPreference, matcherRevision };
    const publish = result => { setLastDetection(result);emitScanDiagnostic('observation',{result}); };
    let inspectingBox;
    emitScanDiagnostic('processing-start',observation);
    try {
      if (!isCurrent()) return null;
      if (unusableFrame) {
        visualFollowupRef.current = null;
        textVerifierRef.current?.reset();
        publish({ ...observation, matched: false, reason: frame.scanMoving ? 'moving' : frame.scanQuality.issue });
        return null;
      }
      const compared = comparedSceneRef.current;
      const afterCardChange = Boolean(options.includeCandidate && options.lockedCardId && frame.scanMotionContext &&
        compared?.context === frame.scanMotionContext && compared.epoch === epoch && compared.revision === matcherRevision &&
        compared.motionEpoch !== frame.scanMotionEpoch);
      const visualVerifier = cropRefinerRef.current || textVerifierRef.current ? visualVerifierRef.current : null;
      const recognize = (detection, visualOnly = false, inspection = null) => recognizeCard({
        source: frame, detection, matcher, isCurrent, afterCardChange, inspection,
        setFilter: scanSetFilterRef.current, minSimilarity: minSimilarityRef.current,
        textCorroboration:textVerifierRef.current?.getGeometryHint?.({frame,context:`${epoch}:${matcherRevision||0}`,capturedAt:observation.capturedAt}),
        cropRefiner: cropRefinerRef.current, candidates: Boolean(textVerifierRef.current), visualOnly,
        visualVerifier });
      let recognition, bestDetection, detectorReused = false, detectedAt = observedAt, detectorMs = 0, followupMissMs = 0;
      const anchor = visualFollowupRef.current;visualFollowupRef.current = null;
      const stableRune = options.includeCandidate && anchor?.runeFingerprint?.length === 64 &&
        frame.scanQuality?.fingerprint?.length === 64 && frameDifference(anchor.runeFingerprint, frame.scanQuality.fingerprint) < .025;
      if ((!anchor?.rune || options.includeCandidate) &&
          canReuseVisualBox(anchor, frame, {epoch,revision:matcherRevision,now:observedAt,stableRune})) {
        const quick = await recognize(anchor.detection, true);
        if (!isCurrent()) return null;
        // Only the coordinates may be reused. A pending rune must qualify
        // again on the new crop, including all rivals and a fresh text read.
        const samePrinting = quick?.match?.card?.id === anchor.cardId &&
          (hasStrongVisualProof({ visualVerification: quick.visualVerification, cardData: quick.match.card, frameId: frame.frameId }) ||
            (anchor.rune && quick.requiresTextConfirmation && hasRuneArtwork(quick.visualVerification, anchor.cardId, frame.frameId)));
        if (samePrinting) {
          recognition = quick;bestDetection = anchor.detection;detectorReused = true;
        }
        else followupMissMs = Date.now() - observedAt;
      }
      let inspection;
      if (!bestDetection) {
        const detectorStart = Date.now();
        const detections = await detectorRef.current.detect(frame, {
          allowProposals: Boolean(visualVerifier), isCurrent,
          inspectProposal: options.includeCandidate && visualVerifier?.ready ? detection => {
            inspectingBox = detection.box;
            inspection = inspectCameraCrop({ source: frame, detection, matcher,
              isCurrent: () => inspectingBox === detection.box && isCurrent(),
              setFilter: scanSetFilterRef.current, visualVerifier }).catch(() => null);
          } : undefined,
        });
        detectedAt=Date.now();
        detectorMs = detectedAt - detectorStart;
        emitScanDiagnostic('detector-result',{frameId:frame.frameId,count:detections.length,detectorMs});
        bestDetection = selectGuideDetection(detections, frame.scanRegion?.guide);
      } else emitScanDiagnostic('detector-followup',{frameId:frame.frameId,anchorFrameId:anchor.frameId});
      if (!isCurrent()) return null;
      if (!bestDetection) {
        textVerifierRef.current?.reset();
        publish({ ...observation, matched: false, reason: 'outside-guide' });
        return null;
      }
      const box = mapDetectionBox(bestDetection.box, frame.scanRegion);
      const base = { ...observation, box, confidence: bestDetection.confidence, matched: false,
        ...(bestDetection.detectorProposal?{detectorProposal:true}:{}) };
      const boxRatio = bestDetection.box.w / Math.max(1, bestDetection.box.h);
      const normalizedRatio = Math.min(boxRatio, 1 / boxRatio);
      if (Math.abs(normalizedRatio - TARGET_ASPECT_RATIO) > MAX_ASPECT_DEVIATION) {
        publish({ ...base, reason: 'outside-guide' });
        return null;
      }
      // Drain the single visual worker before checking another box. A primary
      // or a different proposal must get its own crop and fresh comparison.
      if (!bestDetection.detectorProposal || bestDetection.box !== inspectingBox) inspectingBox = null;
      const checked = inspection && await inspection;
      if (!isCurrent()) return null;
      const overlapped = Boolean(bestDetection.detectorProposal && checked?.box === bestDetection.box);
      recognition ||= await recognize(bestDetection, false, overlapped ? checked : null);
      const recognizedAt=Date.now();
      if (!isCurrent() || !recognition) return null;
      const quality = recognition.quality;
      if (options.includeCandidate && frame.scanMotionContext && recognition.visualVerification?.sourceFrameId === frame.frameId) {
        comparedSceneRef.current = { context: frame.scanMotionContext, motionEpoch: frame.scanMotionEpoch, epoch, revision: matcherRevision };
      }
      if (recognition.deferredAfterChange) {
        textVerifierRef.current?.reset();
        emitScanDiagnostic('swap-retry', { frameId: frame.frameId, reason: recognition.retryReason });
        publish({ ...base, quality, reason: 'moving', visualVerification: recognition.visualVerification });
        return null;
      }
      if (frame.scanMoving) { quality.acceptable = false; quality.issue = 'moving'; }
      if (!quality.acceptable) {
        textVerifierRef.current?.reset();
        publish({ ...base, quality, reason: quality.issue });
        return null;
      }
      const matchResult = recognition.match;
      if (!matchResult?.card) {
        textVerifierRef.current?.reset();
        publish({ ...base, quality, reason: 'low-similarity' });
        return null;
      }
      let result = buildRecognitionResult(matchResult, quality, minSimilarityRef.current, { ...base,
        visualVerification:recognition.visualVerification,
        requiresTextConfirmation:recognition.requiresTextConfirmation,
        cropMethod: recognition.cropMethod, artworkSampling: recognition.artworkSampling, geometryConflict: recognition.geometryConflict, trackingFingerprint: recognition.trackingFingerprint,
        quad: recognition.refinement?.quad?.map((p) => ({ x: p.x + (frame.scanRegion?.x || 0), y: p.y + (frame.scanRegion?.y || 0) })),
        rectificationStatus: recognition.refinement?.status || 'disabled', rectificationReason: recognition.refinement?.reason });
      const verifier = textVerifierRef.current;
      if (verifier) {
        const filterKey = JSON.stringify(scanSetFilterRef.current);
        if (textIndexRef.current?.cards !== matcher.cards || textIndexRef.current?.filterKey !== filterKey) {
          verifier.reset();
          // Read identity against the full database: a set filter must not hide
          // clear text evidence that the physical card belongs to another set.
          textIndexRef.current = { cards: matcher.cards, filterKey, index: new CardTextIndex(matcher.cards) };
        }
        const context = `${epoch}:${matcher.revision || 0}`;
        const visualReady = hasStrongVisualProof(result);
        let observedText = verifier.observe(result, recognition.textCrop, { frame, context, index: textIndexRef.current.index,
          skipRead:visualReady,
          alternativeCrops: recognition.alternateTextCrops,
          candidates: matchResult.candidates, minSimilarity: minSimilarityRef.current });
        if (options.includeCandidate && !visualReady && result.visualVerification?.status === 'rune-artwork' &&
            observedText.confirmedReads === 1 && verifier.finishRuneFrame) {
          observedText = await verifier.finishRuneFrame(observedText, frame);
          if (!observedText || !isCurrent() || verifier !== textVerifierRef.current) return null;
        }
        const verification = visualReady && observedText.status === 'pending'
          ? { ...observedText, status: 'not-required', reason: 'verified-artwork-geometry' } : observedText;
        result = applyTextVerification(result, matchResult, verification);
        result.recognitionEpoch = `${context}:${verification.trackId || 0}`;
      }
      else result.recognitionEpoch = `${epoch}:${matcherRevision}:${frame.scanMotionEpoch ?? 0}`;
      const rune = options.includeCandidate && !bestDetection.detectorProposal && result.requiresTextConfirmation &&
        result.textVerification?.status === 'pending' && result.cardData?.type === 'rune' &&
        hasRuneArtwork(result.visualVerification, result.cardData.id, result.frameId);
      if (!detectorReused && (rune || (result.matched && hasStrongVisualProof(result)))) visualFollowupRef.current = {
        rune: Boolean(rune),
        verifiedRune: !rune && result.cardData.type === 'rune',
        runeFingerprint: result.cardData.type === 'rune' ? frame.scanQuality?.fingerprint : null,
        epoch,revision:matcherRevision,motionContext:frame.scanMotionContext,motionEpoch:frame.scanMotionEpoch,
        frameId:frame.frameId,capturedAt:frame.capturedAt,cardId:result.cardData.id,
        detection:{box:{...bestDetection.box},confidence:bestDetection.confidence,detectorProposal:bestDetection.detectorProposal} };
      result.timings={detectorReused,overlapped,detectorMs,followupMissMs,artworkMs:recognizedAt-detectedAt+followupMissMs,
        frameMs:Date.now()-observedAt,sourceAgeMs:Date.now()-observation.capturedAt};
      if (options.includeCandidate && result.matched && frame.scanMotionContext) {
        lastMatchRef.current = {
          cardId: result.cardData.id, epoch, revision: matcherRevision, completedAt: Date.now(),
          capturedAt: frame.capturedAt, motionContext: frame.scanMotionContext, motionEpoch: frame.scanMotionEpoch,
          fingerprint: frame.scanQuality?.fingerprint,
        };
      }
      if (options.retainEvidence) attachScanEvidence(result, { frame,
        candidates: (matchResult.candidates || [matchResult]).slice(0, 5).map(entry => ({
          id: entry.card.id, name: entry.card.name, code: entry.card.code, similarity: entry.similarity,
          colorSimilarity: entry.colorSimilarity, structureSimilarity: entry.structureSimilarity,
          localStructureSimilarity: entry.localStructureSimilarity, alignedArtworkSimilarity: entry.alignedArtworkSimilarity,
          artworkAlignment: entry.artworkAlignment, similarityGap: entry.similarity - (entry.secondBestSim ?? 0),
        })) });
      publish(result);
      if (options.includeReview) result = copyScanEvidence(result, { ...result, reviewCandidates: matchResult.top3 || [] });
      if (result.matched || (options.includeCandidate && (matchResult.similarity >= CANDIDATE_SIMILARITY_FLOOR || hasLocalArtworkSupport(matchResult)))) return result;
      return null;
    } catch (error) {
      const detectorFailed = syncDetectorFailure();
      if (!isCurrent()) return null;
      console.error('[Detection] Frame processing error:', error);
      if (!detectorFailed) publish({ ...observation, matched: false, reason: 'low-similarity' });
      emitScanDiagnostic('processing-error',{frameId:frame.frameId,error:String(error?.message||error)});
      return null;
    } finally {
      inspectingBox = null;
      busyRef.current = false;
      setIsProcessing(false);
    }
  }, [syncDetectorFailure]);

  return {
    detectorState,
    detectorMode,
    isProcessing,
    lastDetection,
    initDetector,
    syncDetectorFailure,
    detectSingleFrame,
    resetRecognition,
  };
}
