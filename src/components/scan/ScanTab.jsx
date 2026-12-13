import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { Camera, Upload, Loader2, RotateCcw, ScanLine, Download, Plus, CheckSquare, Square, Trash2, ChevronsRight, ChevronDown, Search } from 'lucide-react';
import ScannerCamera from '../scanner/ScannerCamera.jsx';
import { AUTOMATIC_ARTWORK_MINIMUM } from '../../lib/scanAcceptance.js';
import CardCounter from '../scanner/CardCounter.jsx';
import ImageDropZone from '../identify/ImageDropZone.jsx';
import DetectionCanvas, { DETECTION_COLORS } from '../identify/DetectionCanvas.jsx';
import CardDetailPanel from '../identify/CardDetailPanel.jsx';
import { CardTextIndex } from '../../lib/cardTextIdentity.js';
import { recognizeCard, buildRecognitionResult, applyTextVerification, matchFromRanking } from '../../lib/cardRecognition.js';
import { getDetector } from '../../lib/yoloDetector.js';
import { getMatcher, filterCardsBySet } from '../../lib/cardMatcher.js';
import { downloadCSV, getExportWarning, validateForExport } from '../../lib/csvExporter.js';
import { formatPrice, getPriceValue as getRecordPriceValue } from '../../lib/priceFormat.js';
import { isFoilOnly } from '../../data/sampleCards.js';
import { resolveCardData } from '../../lib/cardData.js';
import { createCardEntry, matchesPendingScan } from '../../lib/collection.js';
import { canUseDetection, getSelectedDetectionEntries } from '../../lib/scanEntries.js';

const PENDING_SORT_OPTIONS = [
  { value: 'original', label: 'Original' },
  { value: 'card-id', label: 'Card ID' },
  { value: 'name', label: 'Name' },
  { value: 'confidence', label: 'Confidence' },
  { value: 'price', label: 'Price' },
  { value: 'amount', label: 'Amount' },
];

/** Resize image to fit within maxDim, returns a new Image element */
const MAX_IMAGE_DIM = 2048;
function resizeImage(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  if (w <= MAX_IMAGE_DIM && h <= MAX_IMAGE_DIM) return img;
  const scale = MAX_IMAGE_DIM / Math.max(w, h);
  const nw = Math.round(w * scale);
  const nh = Math.round(h * scale);
  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  canvas.getContext('2d').drawImage(img, 0, 0, nw, nh);
  const resized = new Image();
  resized.src = canvas.toDataURL('image/png');
  resized.width = nw;
  resized.height = nh;
  return resized;
}

/** Convert a pending card to CardDetailPanel's detection format */
function pendingToDetection(card) {
  const sim = card.similarity || card.confidence || 1;
  return {
    matchResult: {
      card: { id: card.cardData.id },
      similarity: sim,
      top3: [{
        id: card.cardData.id,
        name: card.cardData.name,
        collectorNumber: card.cardData.collectorNumber,
        code: card.cardData.code,
        set: card.cardData.set,
        setName: card.cardData.setName,
        domain: card.cardData.domain,
        domains: card.cardData.domains,
        rarity: card.cardData.rarity,
        type: card.cardData.type,
        energy: card.cardData.energy,
        might: card.cardData.might,
        tags: card.cardData.tags,
        illustrator: card.cardData.illustrator,
        text: card.cardData.text,
        imageUrl: card.cardData.imageUrl,
        sim: (sim * 100).toFixed(1),
        similarity: sim,
      }],
    },
    cropCanvas: null,
    confidence: card.confidence || 1,
  };
}

// --- Component ---

export default function ScanTab({
  camera,
  onCameraViewChange,
  detection,
  onSnapScan,
  pendingCards,
  recentPendingScanEvents = [],
  onAddPendingCard,
  onConfirmPending,
  onUpdatePendingCard,
  onConfirmAllPending,
  onRemovePending,
  onAdjustPendingQuantity,
  onClearPending,
  onAddCardToExport,
  onAddCardsToExport,
  showNotification,
  batchDefaults,
  scannerExperiments,
  onUpdateScannerExperiments,
  cropRefiner = null,
  textVerifier = null,
  autoScanEnabled,
  onToggleAutoScan,
  debugEnabled,
  onDebugChange,
  scanOverlayEnabled,
  onScanOverlayChange,
  debugCapture,
  scanRecording,
  onRetryDebugCapture,
  exportFormat,
  scanSetFilter,
  scanSetOptions,
  onUpdateScanSetFilter,
  priceByCardId,
  priceCurrency = 'EUR',
  priceExchangeRates,
}) {
  const [scanMode, setScanMode] = useState('camera');
  useEffect(() => { onCameraViewChange?.(scanMode === 'camera'); return () => onCameraViewChange?.(false); }, [scanMode, onCameraViewChange]);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [checkedPendingIds, setCheckedPendingIds] = useState(new Set());
  const [pendingSort, setPendingSort] = useState('original');
  const [manualCardQuery, setManualCardQuery] = useState('');
  const [manualSelectedCard, setManualSelectedCard] = useState(null);
  const [manualQuantity, setManualQuantity] = useState(1);
  const [manualFoil, setManualFoil] = useState(false);

  // Upload mode state
  const [uploadedImage, setUploadedImage] = useState(null);
  const [fileName, setFileName] = useState('');
  const [detections, setDetections] = useState([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedDetection, setSelectedDetection] = useState(null);
  const [checkedIndices, setCheckedIndices] = useState(new Set());

  const mobileDetectionRefs = useRef([]);
  const desktopDetectionRefs = useRef([]);
  const originalImageRef = useRef(null);
  const photoEpochRef = useRef(0);
  const photoUrlRef = useRef(null);
  const textIndexRef = useRef(null);
  const releasePhotoUrl = useCallback(() => {
    if (photoUrlRef.current) URL.revokeObjectURL(photoUrlRef.current);
    photoUrlRef.current = null;
  }, []);
  useEffect(() => () => {
    photoEpochRef.current++;
    releasePhotoUrl();
    textVerifier?.reset();
  }, [textVerifier, cropRefiner, scanSetFilter, releasePhotoUrl]);
  useEffect(() => { setIsProcessing(false); }, [textVerifier, cropRefiner, scanSetFilter]);

  const totalPending = pendingCards.reduce((sum, c) => sum + c.quantity, 0);
  const { pricedCopies, totalPendingValue } = useMemo(() => {
    let pricedCopies = 0, totalPendingValue = 0;
    for (const card of pendingCards) {
      const price = getRecordPriceValue(priceByCardId?.get(card.cardData.id));
      if (!Number.isFinite(price)) continue;
      pricedCopies += card.quantity;
      totalPendingValue += price * card.quantity;
    }
    return { pricedCopies, totalPendingValue };
  }, [pendingCards, priceByCardId]);
  const totalPendingValueLabel = pricedCopies
    ? formatPrice(totalPendingValue, priceCurrency, priceExchangeRates)
    : 'No prices';

  const recentPendingCards = useMemo(() => {
    if (recentPendingScanEvents.length > 0) {
      return recentPendingScanEvents
        .slice(-3)
        .reverse()
        .map((event) => {
          const card = pendingCards.find((entry) => matchesPendingScan(event, entry));
          if (!card) return null;
          return {
            ...card,
            recentScanTimestamp: event.scanTimestamp,
          };
        })
        .filter(Boolean)
        .slice(0, 3);
    }

    return [...pendingCards]
      .filter((card) => !card.manualAdded)
      .slice(-3)
      .reverse();
  }, [pendingCards, recentPendingScanEvents]);

  const manualCardResults = useMemo(() => {
    const matcher = getMatcher();
    if (!matcher.ready || !matcher.cards?.length) return [];

    const query = manualCardQuery.trim().toLowerCase();
    if (query.length < 2) return [];

    const candidates = filterCardsBySet(matcher.cards, scanSetFilter);
    const matches = candidates.filter((card) => {
      const fields = [card.name, card.id, card.code, card.set, card.setName, card.collectorNumber, String(card.number || '')];
      return fields.some((field) => String(field || '').toLowerCase().includes(query));
    });

    const scoreMatch = (card) => {
      const fields = [card.name, card.id, card.code, card.set, card.setName, card.collectorNumber, String(card.number || '')];
      return fields.some((field) => String(field || '').toLowerCase().startsWith(query)) ? 1 : 0;
    };

    return matches
      .sort((left, right) => {
        const scoreDelta = scoreMatch(right) - scoreMatch(left);
        if (scoreDelta !== 0) return scoreDelta;

        const nameDelta = left.name.localeCompare(right.name, undefined, { sensitivity: 'base' });
        if (nameDelta !== 0) return nameDelta;

        return String(left.id).localeCompare(String(right.id), undefined, { numeric: true, sensitivity: 'base' });
      })
      .slice(0, 12);
  }, [manualCardQuery, scanSetFilter]);

  const manualSelectedFoilOnly = manualSelectedCard ? isFoilOnly(manualSelectedCard) : false;

  const selectManualCard = useCallback((card) => {
    const cardData = resolveCardData(card);
    if (!cardData) return;
    setManualSelectedCard(cardData);
    setManualQuantity(1);
    setManualFoil(isFoilOnly(cardData));
    setManualCardQuery('');
  }, []);

  const clearManualSelection = useCallback(() => {
    setManualSelectedCard(null);
    setManualQuantity(1);
    setManualFoil(false);
  }, []);

  const handleManualAdd = useCallback(() => {
    if (!manualSelectedCard || !onAddPendingCard) return;
    const accepted = onAddPendingCard(manualSelectedCard, {
      quantity: manualQuantity,
      foil: manualFoil,
    });
    if (accepted !== false) clearManualSelection();
  }, [clearManualSelection, manualFoil, manualQuantity, manualSelectedCard, onAddPendingCard]);

  const manualAddPanel = (
    <div className="rounded-xl border border-gold-400/20 bg-rift-900/70 px-3 py-3 shadow-inner shadow-black/20">
      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-[10px] uppercase tracking-[0.22em] text-gold-300/80">
            Manual add
          </div>
          <div className="text-[11px] text-rift-400">
            Search by card name or ID, then set quantity and finish.
          </div>
        </div>
        {manualSelectedCard && (
          <button
            type="button"
            onClick={clearManualSelection}
            className="rounded-full border border-rift-600/40 bg-rift-800/60 px-2 py-0.5 text-[10px] font-medium text-rift-300 hover:text-rift-100"
          >
            Clear
          </button>
        )}
      </div>

      {!manualSelectedCard ? (
        <div className="mt-3 space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-rift-500" />
            <input
              type="text"
              value={manualCardQuery}
              onChange={(e) => setManualCardQuery(e.target.value)}
              placeholder="Search by name or ID"
              className="w-full rounded-lg border border-rift-600/40 bg-rift-800/70 py-2 pl-9 pr-3 text-sm text-rift-100 placeholder-rift-500 outline-none transition-colors focus:border-gold-400/50 focus:ring-1 focus:ring-gold-400/20"
            />
          </div>

          {manualCardQuery.trim().length >= 2 && manualCardResults.length === 0 && (
            <p className="text-[10px] text-rift-400">No cards found</p>
          )}
          {manualCardQuery.trim().length < 2 && (
            <p className="text-[10px] text-rift-400">Type at least 2 characters</p>
          )}

          {manualCardResults.length > 0 && (
            <div className="max-h-48 overflow-y-auto space-y-1 rounded-lg bg-rift-800/40 p-1.5">
              {manualCardResults.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => selectManualCard(card)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-rift-600/30 bg-rift-800/60 px-3 py-2 text-left transition-colors hover:border-gold-400/40 hover:bg-rift-700/70"
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-rift-100">{card.name}</div>
                    <div className="text-[10px] uppercase tracking-wider text-rift-400">
                      ID {card.id} · {card.setName || card.set}
                    </div>
                  </div>
                  <div className="shrink-0 rounded-full border border-rift-600/40 bg-rift-700/60 px-2 py-0.5 text-[10px] font-medium text-rift-300">
                    Select
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="mt-3 space-y-3 rounded-lg border border-rift-600/30 bg-rift-800/55 p-3">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-rift-100">{manualSelectedCard.name}</div>
              <div className="text-[10px] uppercase tracking-wider text-rift-400">
                ID {manualSelectedCard.id} · {manualSelectedCard.setName || manualSelectedCard.set}
              </div>
            </div>
            <div className="rounded-full border border-gold-400/20 bg-gold-400/10 px-2 py-0.5 text-[10px] font-medium text-gold-300">
              Selected
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <span className="text-[10px] uppercase tracking-wider text-rift-400">Qty</span>
              <button
                type="button"
                onClick={() => setManualQuantity((value) => Math.max(1, value - 1))}
                className="h-7 w-7 rounded-lg border border-rift-600/40 bg-rift-800/80 text-rift-300 transition-colors hover:bg-rift-700"
              >
                -
              </button>
              <input
                type="text"
                inputMode="numeric"
                value={manualQuantity}
                onChange={(e) => {
                  const nextValue = Number(e.target.value);
                  if (Number.isSafeInteger(nextValue) && nextValue > 0) setManualQuantity(nextValue);
                }}
                className="h-7 w-12 rounded-lg border border-rift-600/40 bg-rift-800/80 text-center text-xs font-mono text-rift-100 outline-none focus:border-gold-400/50"
              />
              <button
                type="button"
                onClick={() => setManualQuantity((value) => value + 1)}
                className="h-7 w-7 rounded-lg border border-rift-600/40 bg-rift-800/80 text-rift-300 transition-colors hover:bg-rift-700"
              >
                +
              </button>
            </div>

            <button
              type="button"
              onClick={() => !manualSelectedFoilOnly && setManualFoil((value) => !value)}
              disabled={manualSelectedFoilOnly}
              className={`h-7 rounded-lg border px-3 text-[10px] font-medium transition-colors ${
                manualFoil || manualSelectedFoilOnly
                  ? 'border-purple-400/40 bg-purple-500/20 text-purple-300'
                  : 'border-rift-600/40 bg-rift-800/80 text-rift-400 hover:bg-rift-700 hover:text-rift-200'
              } ${manualSelectedFoilOnly ? 'cursor-not-allowed opacity-70' : ''}`}
            >
              {manualFoil || manualSelectedFoilOnly ? 'Foil' : 'Non-foil'}
            </button>

            {manualSelectedFoilOnly && (
              <span className="text-[10px] text-rift-400">Foil only</span>
            )}
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleManualAdd}
              className="flex-1 rounded-xl bg-gradient-to-r from-gold-500 to-gold-400 px-3 py-2 text-xs font-semibold text-black transition-colors hover:brightness-105"
            >
              Add to pending
            </button>
            <button
              type="button"
              onClick={clearManualSelection}
              className="rounded-xl border border-rift-600/40 bg-rift-800/70 px-3 py-2 text-xs font-medium text-rift-300 transition-colors hover:text-rift-100"
            >
              Back
            </button>
          </div>
        </div>
      )}
    </div>
  );

  const pendingFooter = (
    <div className="flex-shrink-0 space-y-2 border-t border-rift-600/20 bg-rift-900/80 px-3 py-3 backdrop-blur-sm">
      {manualAddPanel}
      <div className="rounded-xl border border-rift-600/30 bg-rift-700/40 px-3 py-2 flex items-center justify-between gap-3">
        <span className="text-[10px] uppercase tracking-wider text-rift-400">
          Estimate{totalPending > 0 && ` · ${pricedCopies}/${totalPending} priced`}
        </span>
        <span className="text-sm font-semibold text-emerald-300">{totalPendingValueLabel}</span>
      </div>
    </div>
  );

  const getPendingCardPriceLabel = useCallback((card) => {
    const priceRecord = priceByCardId?.get(card.cardData.id);
    const priceValue = getRecordPriceValue(priceRecord);
    if (!Number.isFinite(priceValue)) {
      return null;
    }

    return formatPrice(priceValue, priceCurrency, priceExchangeRates);
  }, [priceByCardId, priceCurrency, priceExchangeRates]);

  const sortedPendingCards = useMemo(() => {
    if (pendingSort === 'original') {
      return [...pendingCards].reverse();
    }

    const getConfidence = (card) => Number(card.similarity ?? card.confidence ?? 0);
    const getPriceValue = (card) => {
      const priceRecord = priceByCardId?.get(card.cardData.id);
      return getRecordPriceValue(priceRecord) ?? Number.NEGATIVE_INFINITY;
    };
    const getCardId = (card) => String(card.cardData.id || '');

    return [...pendingCards].sort((left, right) => {
      if (pendingSort === 'card-id') {
        const idDelta = getCardId(left).localeCompare(getCardId(right), undefined, { numeric: true, sensitivity: 'base' });
        if (idDelta !== 0) return idDelta;
      }

      if (pendingSort === 'name') {
        const nameDelta = left.cardData.name.localeCompare(right.cardData.name, undefined, { sensitivity: 'base' });
        if (nameDelta !== 0) return nameDelta;
      }

      if (pendingSort === 'confidence') {
        const confidenceDelta = getConfidence(right) - getConfidence(left);
        if (confidenceDelta !== 0) return confidenceDelta;
      }

      if (pendingSort === 'price') {
        const priceDelta = getPriceValue(right) - getPriceValue(left);
        if (priceDelta !== 0) return priceDelta;
      }

      if (pendingSort === 'amount') {
        const amountDelta = (right.quantity || 0) - (left.quantity || 0);
        if (amountDelta !== 0) return amountDelta;
      }

      return left.cardData.name.localeCompare(right.cardData.name, undefined, { sensitivity: 'base' });
    });
  }, [pendingCards, pendingSort, priceByCardId]);

  const pendingCardIds = useMemo(
    () => new Set(pendingCards.map(card => card.entryId)),
    [pendingCards]
  );

  // Clear checked pending cards when the set changes
  useEffect(() => {
    setCheckedPendingIds(prev => {
      if (prev.size === 0) return prev;
      const next = new Set([...prev].filter(cardId => pendingCardIds.has(cardId)));
      return next.size === prev.size ? prev : next;
    });
  }, [pendingCardIds]);

  const togglePendingCheck = useCallback((cardId) => {
    setCheckedPendingIds(prev => {
      const next = new Set(prev);
      if (next.has(cardId)) next.delete(cardId);
      else next.add(cardId);
      return next;
    });
  }, []);

  const handleConfirmCheckedPending = useCallback(() => {
    onConfirmAllPending([...checkedPendingIds]);
    setCheckedPendingIds(new Set());
  }, [checkedPendingIds, onConfirmAllPending]);

  const removePendingLabel = checkedPendingIds.size
    ? `Remove selected pending rows (${checkedPendingIds.size} rows, ${pendingCards.reduce((sum, row) =>
      sum + (checkedPendingIds.has(row.entryId) ? row.quantity : 0), 0)} copies)`
    : `Clear all pending cards (${totalPending})`;
  const handleClearPending = () => {
    if (!window.confirm(`${removePendingLabel}?`)) return;
    if (checkedPendingIds.size) onClearPending([...checkedPendingIds]);
    else onClearPending();
    setCheckedPendingIds(new Set());
  };

  // Clean switch between modes
  const handleModeChange = useCallback((mode) => {
    if (mode === scanMode) return;
    photoEpochRef.current++;
    releasePhotoUrl();
    setIsProcessing(false);
    textVerifier?.reset();
    const wasActive = camera.isActive;
    camera.stopCamera();
    setScanMode(mode);
    onCameraViewChange?.(mode === 'camera');
    if (mode === 'camera' && wasActive) {
      camera.startCamera();
    }
  }, [camera, textVerifier, onCameraViewChange, releasePhotoUrl, scanMode]);

  // Scroll to selected detection (delayed to allow card expansion first)
  useEffect(() => {
    if (selectedDetection == null) return;
    const timer = setTimeout(() => {
      for (const refs of [desktopDetectionRefs, mobileDetectionRefs]) {
        const el = refs.current[selectedDetection];
        if (el && el.offsetParent !== null) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          break;
        }
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [selectedDetection]);

  // --- Upload mode handlers ---

  const handleImageSelected = (file) => {
    const selection = ++photoEpochRef.current;
    releasePhotoUrl();
    textVerifier?.reset();
    setIsProcessing(true);
    setFileName(file.name);
    setDetections([]);
    setSelectedDetection(null);
    setCheckedIndices(new Set());
    const img = new Image();
    img.onload = () => {
      if (selection !== photoEpochRef.current) return;
      releasePhotoUrl();
      originalImageRef.current = img;
      const resized = resizeImage(img);
      if (resized === img) {
        setUploadedImage(img);
        runDetection(img);
      } else {
        resized.onerror = img.onerror;
        resized.onload = () => {
          if (selection !== photoEpochRef.current) return;
          setUploadedImage(resized);
          runDetection(resized);
        };
      }
    };
    img.onerror = () => {
      if (selection !== photoEpochRef.current) return;
      releasePhotoUrl();
      setIsProcessing(false);
      originalImageRef.current = null;
      showNotification('Could not open this image. Try another image file.', 'error');
    };
    photoUrlRef.current = URL.createObjectURL(file);
    img.src = photoUrlRef.current;
  };

  const runDetection = async (imageElement) => {
    const epoch = ++photoEpochRef.current;
    const isCurrent = () => epoch === photoEpochRef.current;
    setIsProcessing(true);
    setDetections([]);
    setCheckedIndices(new Set());
    try {
      const canvas = document.createElement('canvas');
      canvas.width = imageElement.naturalWidth;
      canvas.height = imageElement.naturalHeight;
      canvas.getContext('2d').drawImage(imageElement, 0, 0);

      const detector = getDetector();
      if (detector.state !== 'ready') {
        showNotification('Detector not ready', 'error');
        setIsProcessing(false);
        return;
      }
      const rawDetections = await detector.detect(canvas, { isCurrent });
      if (!isCurrent()) return;
      if (!rawDetections || rawDetections.length === 0) {
        showNotification('No cards detected in the image', 'info');
        setIsProcessing(false);
        return;
      }

      // Crop from original full-resolution image for better matching quality
      const originalImage = originalImageRef.current || imageElement;
      const origW = originalImage.naturalWidth || originalImage.width;
      const dispW = imageElement.naturalWidth || imageElement.width;
      const cropScale = origW / dispW;

      const matcher = getMatcher();
      const matched = [];
      for (const [regionIndex, det] of rawDetections.entries()) {
        const recognition = await recognizeCard({ source: originalImage,
          detection: { box: { ...det.box, cx: det.box.cx * cropScale, cy: det.box.cy * cropScale,
            w: det.box.w * cropScale, h: det.box.h * cropScale } },
          matcher, setFilter: scanSetFilter, photo: true, cropRefiner, candidates: Boolean(textVerifier), isCurrent });
        if (!isCurrent()) return;
        const crop = recognition.crop;
        let matchResult = recognition.match;
        let textVerification = null;
        let recognitionResult = buildRecognitionResult(matchResult, recognition.quality, AUTOMATIC_ARTWORK_MINIMUM, { geometryConflict: recognition.geometryConflict });
        if (textVerifier && matchResult?.card) {
          if (textIndexRef.current?.cards !== matcher.cards) textIndexRef.current = new CardTextIndex(matcher.cards);
          textVerification = await textVerifier.verifyPhoto(recognition.textCrop, { hint: matchResult.card,
            alternativeCrops: recognition.alternateTextCrops,
            index: textIndexRef.current, frameId: `photo-${epoch}-${regionIndex}` });
          if (!isCurrent()) return;
          const result = applyTextVerification(recognitionResult, matchResult, textVerification, { photo: true });
          recognitionResult = result;
          textVerification = result.textVerification;
          const confirmed = matchResult.candidates?.find((entry) => entry.card.id === result.cardData?.id);
          if (confirmed && confirmed.card.id !== matchResult.card.id) {
            matchResult = { ...matchFromRanking([confirmed, ...matchResult.candidates.filter((entry) => entry.card.id !== confirmed.card.id)]), textVerification };
          } else matchResult = { ...matchResult, textVerification };
        }
        if (matcher.ready && !(matchResult && (recognitionResult.matched ||
            matchResult.similarity >= AUTOMATIC_ARTWORK_MINIMUM || recognition.geometryConflict ||
            textVerification?.status === 'conflict' || recognitionResult.ambiguousPrinting))) continue;
        const row = {
          cx: det.box.cx, cy: det.box.cy, w: det.box.w, h: det.box.h,
          angle: det.box.angle, confidence: det.confidence, cropCanvas: crop, matchResult,
          geometryConflict: recognition.geometryConflict, cropMethod: recognition.cropMethod, textVerification, recognitionResult,
          entry: matchResult?.card ? createCardEntry({
            cardData: resolveCardData(matchResult.card),
            confidence: det.confidence,
            similarity: matchResult.similarity,
          }, batchDefaults) : null,
        };
        // Append, never replace: the user may have reviewed earlier regions
        // while this region was still in text verification.
        matched.push(row);
        setDetections(previous => [...previous, row]);
        if (matched.length === 1) setSelectedDetection(0);
      }

      if (matched.length > 0) {
        const ready = matched.filter(canUseDetection).length;
        showNotification(`${ready} ready · ${matched.length - ready} to review`, 'info');
      }
    } catch (error) {
      detection?.syncDetectorFailure?.();
      if (!isCurrent()) return;
      console.error('[ScanTab] Detection error:', error);
      showNotification('Error during detection', 'error');
    }
    if (isCurrent()) setIsProcessing(false);
  };

  const handleReset = () => {
    photoEpochRef.current++; textVerifier?.reset(); setIsProcessing(false);
    releasePhotoUrl();
    setUploadedImage(null);
    setFileName('');
    setDetections([]);
    setSelectedDetection(null);
    setCheckedIndices(new Set());
    originalImageRef.current = null;
  };

  const readyIndices = useMemo(() => detections
    .map((det, index) => canUseDetection(det) ? index : -1)
    .filter(index => index >= 0), [detections]);
  const allChecked = readyIndices.length > 0 && readyIndices.every(index => checkedIndices.has(index));

  const toggleCheck = useCallback((idx) => {
    if (!canUseDetection(detections[idx])) return;
    setCheckedIndices(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  }, [detections]);

  const toggleSelectAll = useCallback(() => {
    setCheckedIndices(new Set(allChecked ? [] : readyIndices));
  }, [allChecked, readyIndices]);

  const addCheckedToExport = useCallback(() => {
    const entries = getSelectedDetectionEntries(detections, checkedIndices);
    if (entries.length > 0 && onAddCardsToExport(entries) !== false) setCheckedIndices(new Set());
  }, [checkedIndices, detections, onAddCardsToExport]);

  const exportCheckedCSV = useCallback(() => {
    const exportCards = getSelectedDetectionEntries(detections, checkedIndices);
    if (exportCards.length === 0) { showNotification('Select at least one card', 'error'); return; }
    const { valid, errors } = validateForExport(exportCards, exportFormat);
    if (!valid) { showNotification('Error: ' + errors[0], 'error'); return; }
    const warning = getExportWarning(exportCards, exportFormat);
    if (warning && !window.confirm(warning)) return;
    downloadCSV(exportCards, null, exportFormat);
    showNotification('CSV exported — ' + exportCards.length + ' card rows', 'success');
  }, [checkedIndices, detections, showNotification, exportFormat]);

  const handleDetectionEntryChange = useCallback((index, patch) => {
    setDetections((prev) => prev.map((det, i) => i === index
      ? { ...det, entry: createCardEntry({ ...det.entry, ...patch }),
          reviewedCardId: patch.cardData?.id ?? det.reviewedCardId }
      : det));
  }, []);

  // --- Shared JSX ---

  const bulkActionsBar = readyIndices.length > 0 && (
    <div className="flex items-center gap-2">
      <button onClick={toggleSelectAll} className="btn-ghost text-xs py-1.5 px-2.5 rounded-xl">
        {allChecked ? <CheckSquare className="w-3.5 h-3.5 text-gold-400" /> : <Square className="w-3.5 h-3.5" />}
        {allChecked ? 'Deselect' : readyIndices.length === detections.length ? 'Select all' : `Select ready (${readyIndices.length})`}
      </button>
      <div className="flex-1" />
      {checkedIndices.size > 0 && (
        <>
          <button onClick={addCheckedToExport} className="btn-primary text-xs py-1.5 px-3 rounded-xl">
            <Plus className="w-3.5 h-3.5" />
            Add ({checkedIndices.size})
          </button>
          <button onClick={exportCheckedCSV} className="btn-secondary text-xs py-1.5 px-3 rounded-xl">
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>
        </>
      )}
    </div>
  );

  const renderDetectionCards = (refsArray) => (
    <div className="space-y-2">
      {detections.map((det, idx) => {
        const color = DETECTION_COLORS[idx % DETECTION_COLORS.length];
        return (
          <div key={idx} ref={el => { if (refsArray) refsArray.current[idx] = el; }}>
            <CardDetailPanel
              detection={det}
              index={idx}
              onAddToScanner={(entry) => {
                if (canUseDetection(det) && entry.cardData.id === det.entry.cardData.id) onAddCardToExport(entry);
              }}
              onConfirmDetection={() => handleDetectionEntryChange(idx, { cardData: det.entry.cardData })}
              isChecked={checkedIndices.has(idx)}
              onToggleCheck={() => toggleCheck(idx)}
              entry={det.entry}
              onEntryChange={(patch) => handleDetectionEntryChange(idx, patch)}
              priceRecord={priceByCardId?.get(det.entry?.cardData.id) || null}
              priceCurrency={priceCurrency}
              priceExchangeRates={priceExchangeRates}
              color={color}
              isSelected={selectedDetection === idx}
              onSelect={() => setSelectedDetection(selectedDetection === idx ? null : idx)}
            />
          </div>
        );
      })}
    </div>
  );

  // --- Mode switcher ---

  const modeSwitcher = (
    <div className="flex gap-1 p-1 rounded-xl bg-rift-800/80 backdrop-blur-md border border-rift-600/30 w-fit flex-shrink-0">
      <button
        onClick={() => handleModeChange('camera')}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
          scanMode === 'camera'
            ? 'bg-gold-400/20 text-gold-400 border border-gold-400/30'
            : 'text-rift-400 hover:text-rift-200 border border-transparent'
        }`}
      >
        <Camera className="w-3.5 h-3.5" />
        Camera
      </button>
      <button
        onClick={() => handleModeChange('upload')}
        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
          scanMode === 'upload'
            ? 'bg-gold-400/20 text-gold-400 border border-gold-400/30'
            : 'text-rift-400 hover:text-rift-200 border border-transparent'
        }`}
      >
        <Upload className="w-3.5 h-3.5" />
        Upload
      </button>
    </div>
  );

  const selectedSetCodes = Array.isArray(scanSetFilter) ? scanSetFilter : [];
  const allSetsSelected = selectedSetCodes.length === 0;

  const toggleScanSet = (setCode) => {
    if (!onUpdateScanSetFilter || (setCode === 'all' && allSetsSelected)) return;
    // Keep an in-progress photo and its edits tied to one set selection.
    if (isProcessing || (uploadedImage && detections.length)) {
      showNotification('Finish your photo in Upload and choose New before changing sets.', 'info');
      return;
    }
    if (uploadedImage) handleReset();

    if (setCode === 'all') {
      onUpdateScanSetFilter([]);
      return;
    }

    const next = selectedSetCodes.includes(setCode)
      ? selectedSetCodes.filter((value) => value !== setCode)
      : [...selectedSetCodes, setCode];
    onUpdateScanSetFilter(next);
  };

  const setSelector = (
    <div className="rounded-xl border border-rift-600/30 bg-rift-800/80 px-3 py-2 backdrop-blur-md">
      <div className="mb-2 flex items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-rift-400">
            Sets
          </span>
          <span className="text-[9px] leading-tight text-rift-400">
            The archive sees more clearly when the pool is smaller.
          </span>
        </div>
        <button
          type="button"
          onClick={() => toggleScanSet('all')}
          className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
            allSetsSelected
              ? 'border-gold-400/40 bg-gold-400/15 text-gold-300'
              : 'border-rift-600/40 bg-rift-700/60 text-rift-400 hover:text-rift-200'
          }`}
        >
          All sets
        </button>
      </div>
      <div className="flex max-w-[18rem] flex-wrap gap-1.5">
        {scanSetOptions
          .filter((option) => option.value !== 'all')
          .map((option) => {
            const active = selectedSetCodes.includes(option.value);
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => toggleScanSet(option.value)}
                className={`rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors ${
                  active
                    ? 'border-gold-400/50 bg-gold-400/15 text-gold-300'
                    : 'border-rift-600/40 bg-rift-700/60 text-rift-400 hover:text-rift-200'
                }`}
                title={option.label}
              >
                {option.label}
              </button>
            );
          })}
      </div>
    </div>
  );

  // ═══════════════════════════════════════════
  // CAMERA MODE
  // ═══════════════════════════════════════════
  if (scanMode === 'camera') {
    return (
      <div key="camera" className="flex-1 relative overflow-hidden lg:flex lg:flex-row">
        {/* Camera area */}
        <div className="absolute inset-0 lg:relative lg:flex-1">
          <ScannerCamera
            videoRef={camera.videoRef}
            isActive={camera.isActive}
            error={camera.error}
            isProcessing={detection.isProcessing}
            lastDetection={detection.lastDetection}
            captureQuality={camera.captureQuality}
            onStartCamera={camera.startCamera}
            onStopCamera={camera.stopCamera}
            onToggleFacing={camera.toggleFacing}
            onSnapScan={onSnapScan}
            detectorState={detection.detectorState}
            hasTorch={camera.hasTorch}
            hasFocusControl={camera.hasFocusControl}
            torchOn={camera.torchOn}
            onToggleTorch={camera.toggleTorch}
            onRefocus={camera.refocus}
            autoScanEnabled={autoScanEnabled}
            onToggleAutoScan={onToggleAutoScan}
            debugEnabled={debugEnabled}
            onDebugChange={onDebugChange}
            scanOverlayEnabled={scanOverlayEnabled}
            onScanOverlayChange={onScanOverlayChange}
            debugCapture={debugCapture}
            scanRecording={scanRecording}
            onRetryDebugCapture={onRetryDebugCapture}
            scannerExperiments={scannerExperiments}
            onUpdateScannerExperiments={onUpdateScannerExperiments}
            captureFrame={camera.captureFrame}
            detectSingleFrame={detection.detectSingleFrame}
          />

          {/* Mode switcher floating on camera */}
          <div className="absolute top-3 left-3 z-10 flex flex-col gap-2">
            {setSelector}
            {modeSwitcher}
          </div>

          {/* Floating card counter (mobile only) */}
          {!sheetExpanded && totalPending > 0 && (
            <CardCounter
              count={totalPending}
              uniqueCount={pendingCards.length}
              onTap={() => setSheetExpanded(true)}
            />
          )}
        </div>

        {/* ── Backdrop to close sheet on mobile ── */}
        {pendingCards.length > 0 && sheetExpanded && (
          <div
            className="absolute inset-0 bg-black/40 z-20 backdrop-blur-sm lg:hidden transition-opacity duration-300 fade-in"
            onClick={() => setSheetExpanded(false)}
          />
        )}

        {/* ── Pending cards: mobile bottom overlay ── */}
        {pendingCards.length > 0 && (
          <div
            className="absolute bottom-0 left-0 right-0 z-30 bg-rift-800/95 backdrop-blur-xl border-t border-rift-600/30 rounded-t-2xl transition-[height] duration-300 ease-out flex flex-col lg:hidden"
            style={{ height: sheetExpanded ? '50dvh' : 56 }}
          >
            <div className="flex items-center justify-between px-4 py-3 flex-shrink-0 gap-3">
              <button
                type="button"
                onClick={() => setSheetExpanded((prev) => !prev)}
                className="relative flex flex-1 items-center justify-center py-1"
              >
              <div className="absolute top-1.5 left-1/2 -translate-x-1/2 w-10 h-1 rounded-full bg-rift-500/60" />
              <span className="text-sm font-semibold text-gold-400 mt-1">
                {totalPending} pending
              </span>
              </button>
              <div className="flex items-center gap-4 mt-1 flex-shrink-0">
                {checkedPendingIds.size > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleConfirmCheckedPending(); }}
                    className="btn-primary text-xs py-2 px-4 rounded-lg"
                  >
                    <ChevronsRight className="w-4 h-4" />
                    Add ({checkedPendingIds.size})
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onConfirmAllPending(); }}
                    className="btn-primary text-xs py-2 px-4 rounded-lg"
                  >
                    <ChevronsRight className="w-4 h-4" />
                    Add all
                  </button>
                )}
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); handleClearPending(); }}
                  aria-label={removePendingLabel}
                  title={removePendingLabel}
                  className="btn-ghost text-xs py-2 px-3 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-400/10"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {sheetExpanded && (
              <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="flex-1 min-h-0 overflow-y-auto px-3 pb-3 space-y-2">
                {recentPendingCards.length > 0 && (
                  <div className="rounded-xl border border-gold-400/20 bg-rift-900/70 px-3 py-3 shadow-inner shadow-black/20">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-[0.22em] text-gold-300/80">
                          Last 3 scanned
                        </div>
                        <div className="text-[11px] text-rift-400">
                          Most recent cards added to pending.
                        </div>
                      </div>
                      <span className="rounded-full border border-gold-400/20 bg-gold-400/10 px-2 py-0.5 text-[10px] font-medium text-gold-300">
                        {recentPendingCards.length}
                      </span>
                    </div>
                    <div className="mt-3 grid gap-2">
                      {recentPendingCards.map((card) => (
                        <div
                          key={`${card.entryId}-${card.recentScanTimestamp || card.scanTimestamp}`}
                          className="flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border border-rift-600/30 bg-rift-800/70 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="min-w-0 truncate text-sm font-medium text-rift-100">
                              {card.cardData.name}
                            </div>
                            <div className="text-[10px] uppercase tracking-wider text-rift-400">
                              ID {card.cardData.id}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-right">
                            <span className="rounded-full border border-rift-600/40 bg-rift-700/60 px-2 py-0.5 text-[10px] font-medium text-rift-300">
                              x{card.quantity}
                            </span>
                            <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                              {getPendingCardPriceLabel(card) || 'No price'}
                            </span>
                            <span className="text-[10px] text-gold-300/90">
                              {card.manualAdded ? 'Manual' : Number.isFinite(card.similarity) ? `${Math.round(card.similarity * 100)}%` : '—'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-gold-400/20 bg-gradient-to-r from-rift-900/80 to-rift-800/70 px-3 py-2 shadow-inner shadow-black/20">
                  <span className="text-[10px] uppercase tracking-[0.22em] text-gold-300/80 whitespace-nowrap">
                    Sort pending
                  </span>
                  <div className="relative flex-1 max-w-[180px]">
                    <select
                      value={pendingSort}
                      onChange={(e) => setPendingSort(e.target.value)}
                      className="w-full appearance-none rounded-lg border border-gold-400/20 px-3 py-1.5 pr-8 text-xs font-medium outline-none transition-colors focus:border-gold-300/50 focus:ring-1 focus:ring-gold-400/30"
                      style={{
                        backgroundColor: 'rgba(5, 10, 18, 0.82)',
                        color: '#f3d27a',
                        colorScheme: 'dark',
                        WebkitAppearance: 'none',
                        appearance: 'none',
                      }}
                      aria-label="Sort pending cards"
                    >
                      {PENDING_SORT_OPTIONS.map(option => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gold-300/80" />
                  </div>
                </div>

                {sortedPendingCards.map((card, index) => (
                  <CardDetailPanel
                    key={card.entryId}
                    detection={pendingToDetection(card)}
                    index={index}
                    entry={card}
                    onEntryChange={(patch) => onUpdatePendingCard(card.entryId, patch)}
                    onAddToScanner={() => onConfirmPending(card.entryId)}
                    onRemove={() => onRemovePending(card.entryId)}
                    onQuickAddDuplicate={() => onAdjustPendingQuantity?.(card.entryId, 1)}
                    onQuickRemoveDuplicate={() => onAdjustPendingQuantity?.(card.entryId, -1)}
                    quantity={card.quantity}
                    isChecked={checkedPendingIds.has(card.entryId)}
                    onToggleCheck={() => togglePendingCheck(card.entryId)}
                    priceRecord={priceByCardId?.get(card.cardData.id) || null}
                    priceCurrency={priceCurrency}
                    priceExchangeRates={priceExchangeRates}
                  />
                ))}
                </div>
                {pendingFooter}
              </div>
            )}
          </div>
        )}

        {/* ── Pending cards: desktop side panel ── */}
        <div className="hidden lg:flex flex-col w-[450px] flex-shrink-0 border-l border-rift-600/30 bg-rift-800/95 backdrop-blur-xl">
          <div className="flex items-center gap-2 px-4 py-3 flex-shrink-0 border-b border-rift-600/20">
            <h3 className="text-xs font-semibold text-gold-400 flex-1">
              Pending ({pendingCards.length})
            </h3>
            <div className="relative">
              <select
                value={pendingSort}
                onChange={(e) => setPendingSort(e.target.value)}
                className="appearance-none rounded-lg border border-gold-400/20 px-3 py-2 pr-8 text-xs font-medium outline-none transition-colors focus:border-gold-300/50 focus:ring-1 focus:ring-gold-400/30"
                style={{
                  backgroundColor: 'rgba(5, 10, 18, 0.82)',
                  color: '#f3d27a',
                  colorScheme: 'dark',
                  WebkitAppearance: 'none',
                  appearance: 'none',
                }}
                aria-label="Sort pending cards"
              >
                {PENDING_SORT_OPTIONS.map(option => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gold-300/80" />
            </div>
            {pendingCards.length > 0 && (
              <>
                {checkedPendingIds.size > 0 ? (
                  <button onClick={handleConfirmCheckedPending} className="btn-primary text-xs py-2 px-4 rounded-lg">
                    <ChevronsRight className="w-4 h-4" />
                    Add ({checkedPendingIds.size})
                  </button>
                ) : (
                  <button onClick={() => onConfirmAllPending()} className="btn-primary text-xs py-2 px-4 rounded-lg">
                    <ChevronsRight className="w-4 h-4" />
                    Add all
                  </button>
                )}
                <button onClick={handleClearPending} aria-label={removePendingLabel} title={removePendingLabel} className="btn-ghost text-xs py-2 px-3 rounded-lg text-red-400 hover:text-red-300 hover:bg-red-400/10">
                  <Trash2 className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 space-y-2">
            {pendingCards.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <p className="text-sm text-rift-400">No pending cards</p>
                <p className="text-xs text-rift-500 mt-1">Point the camera at a card to start</p>
              </div>
            ) : (
              <>
                {recentPendingCards.length > 0 && (
                  <div className="rounded-xl border border-gold-400/20 bg-rift-900/70 px-3 py-3 shadow-inner shadow-black/20">
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-[10px] uppercase tracking-[0.22em] text-gold-300/80">
                          Last 3 scanned
                        </div>
                        <div className="text-[11px] text-rift-400">
                          Most recent cards added to pending.
                        </div>
                      </div>
                      <span className="rounded-full border border-gold-400/20 bg-gold-400/10 px-2 py-0.5 text-[10px] font-medium text-gold-300">
                        {recentPendingCards.length}
                      </span>
                    </div>
                    <div className="mt-3 grid gap-2">
                      {recentPendingCards.map((card) => (
                        <div
                          key={`${card.entryId}-${card.recentScanTimestamp || card.scanTimestamp}`}
                          className="flex w-full min-w-0 items-center justify-between gap-3 rounded-lg border border-rift-600/30 bg-rift-800/70 px-3 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="min-w-0 truncate text-sm font-medium text-rift-100">
                              {card.cardData.name}
                            </div>
                            <div className="text-[10px] uppercase tracking-wider text-rift-400">
                              ID {card.cardData.id}
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 text-right">
                            <span className="rounded-full border border-rift-600/40 bg-rift-700/60 px-2 py-0.5 text-[10px] font-medium text-rift-300">
                              x{card.quantity}
                            </span>
                            <span className="rounded-full border border-emerald-400/20 bg-emerald-400/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                              {getPendingCardPriceLabel(card) || 'No price'}
                            </span>
                            <span className="text-[10px] text-gold-300/90">
                              {card.manualAdded ? 'Manual' : Number.isFinite(card.similarity) ? `${Math.round(card.similarity * 100)}%` : '—'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {sortedPendingCards.map((card, index) => (
                  <CardDetailPanel
                    key={card.entryId}
                    detection={pendingToDetection(card)}
                    index={index}
                    entry={card}
                    onEntryChange={(patch) => onUpdatePendingCard(card.entryId, patch)}
                    onAddToScanner={() => onConfirmPending(card.entryId)}
                    onRemove={() => onRemovePending(card.entryId)}
                    onQuickAddDuplicate={() => onAdjustPendingQuantity?.(card.entryId, 1)}
                    onQuickRemoveDuplicate={() => onAdjustPendingQuantity?.(card.entryId, -1)}
                    quantity={card.quantity}
                    isChecked={checkedPendingIds.has(card.entryId)}
                    onToggleCheck={() => togglePendingCheck(card.entryId)}
                    priceRecord={priceByCardId?.get(card.cardData.id) || null}
                    priceCurrency={priceCurrency}
                    priceExchangeRates={priceExchangeRates}
                  />
                ))}
              </>
            )}

            </div>
            {pendingFooter}
          </div>
        </div>
      </div>
    );
  }

  // ═══════════════════════════════════════════
  // UPLOAD MODE
  // ═══════════════════════════════════════════

  const desktopResultsContent = detections.length > 0 ? (
    <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold text-rift-100">Results ({detections.length})</h2>
        <button onClick={() => runDetection(uploadedImage)} disabled={isProcessing} className="btn-ghost text-xs py-1 px-2 rounded-lg">
          <RotateCcw className="w-3 h-3" />
          Re-detect
        </button>
      </div>
      {bulkActionsBar}
      {renderDetectionCards(desktopDetectionRefs)}
    </div>
  ) : (
    <div className="flex-1 flex items-center justify-center">
      <div className="text-center py-12">
        <p className="text-sm text-rift-400">No results yet</p>
        <p className="text-xs text-rift-500 mt-1">Upload an image to detect cards</p>
      </div>
    </div>
  );

  return (
    <div key="upload" className="flex-1 relative overflow-hidden lg:flex lg:flex-row">
      {/* Left column: upload + canvas + mobile results */}
      {/* Mode switcher - absolutely positioned to match camera mode */}
      <div className="absolute top-3 left-3 z-10">
        <div className="flex flex-col gap-2">
          {setSelector}
          {modeSwitcher}
        </div>
      </div>

      {/* Left column: upload + canvas + mobile results */}
      <div className={`h-full overflow-y-auto pb-4 lg:flex-1 lg:min-w-0 ${!uploadedImage ? 'flex flex-col' : ''}`}>
        <div className={`px-4 pt-14 pb-4 space-y-4 ${!uploadedImage ? 'flex-1 flex flex-col' : ''}`}>
          {/* Upload area or canvas */}
          {!uploadedImage ? (
            <div className="flex-1 flex items-center justify-center">
              <ImageDropZone onImageSelected={handleImageSelected} isProcessing={isProcessing} />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 min-w-0">
                  <ScanLine className="w-4 h-4 text-gold-400 flex-shrink-0" />
                  <span className="text-xs text-rift-300 truncate">{fileName}</span>
                </div>
                <button onClick={handleReset} className="btn-ghost text-xs py-1.5 px-3 rounded-xl flex-shrink-0">
                  <RotateCcw className="w-3.5 h-3.5" />
                  New
                </button>
              </div>

              <DetectionCanvas
                image={uploadedImage}
                detections={detections}
                selectedIndex={selectedDetection}
                onSelectDetection={(idx) => setSelectedDetection(idx)}
              />

              {isProcessing && (
                <div className="flex items-center justify-center gap-2 py-4">
                  <Loader2 className="w-5 h-5 text-gold-400 animate-spin" />
                  <span className="text-sm text-rift-300">Detecting cards...</span>
                </div>
              )}
            </div>
          )}

          {/* Detection results — mobile only */}
          {detections.length > 0 && (
            <div className="space-y-3 lg:hidden">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-rift-100">Results ({detections.length})</h2>
                <button onClick={() => runDetection(uploadedImage)} disabled={isProcessing} className="btn-ghost text-xs py-1 px-2 rounded-lg">
                  <RotateCcw className="w-3 h-3" />
                  Re-detect
                </button>
              </div>
              {bulkActionsBar}
              {renderDetectionCards(mobileDetectionRefs)}
            </div>
          )}

          {/* Empty detection state */}
          {uploadedImage && !isProcessing && detections.length === 0 && (
            <div className="text-center py-6">
              <p className="text-sm text-rift-400">No cards detected in this image</p>
              <p className="text-xs text-rift-500 mt-1">Try with a clearer image or better lighting</p>
            </div>
          )}
        </div>
      </div>

      {/* Desktop results panel */}
      <div className="hidden lg:flex flex-col w-[450px] flex-shrink-0 border-l border-rift-600/30 bg-rift-800/95 backdrop-blur-xl">
        {desktopResultsContent}
      </div>
    </div>
  );
}
