import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { ScanDebugQueue } from './lib/scanDebugQueue.js';
import { listen } from '@tauri-apps/api/event';
import AppShell from './components/AppShell.jsx';
import BottomTabBar from './components/BottomTabBar.jsx';
import ToastNotification from './components/ToastNotification.jsx';
import LoadingScreen from './components/LoadingScreen.jsx';
import ManualScanReview from './components/scanner/ManualScanReview.jsx';
import ScanTab from './components/scan/ScanTab.jsx';
import ScanAddAnimation from './components/scan/ScanAddAnimation.jsx';
import CollectionTab from './components/collection/CollectionTab.jsx';
import SettingsTab from './components/settings/SettingsTab.jsx';
import { useCamera } from './hooks/useCamera.js';
import { useCardDetection } from './hooks/useCardDetection.js';
import { useAutoScan } from './hooks/useAutoScan.js';
import { useScanSound } from './hooks/useScanSound.js';
import { downloadCSV, validateForExport, getExportWarning, EXPORT_FORMATS } from './lib/csvExporter.js';
import { getMatcher, mergeCardDatabases } from './lib/cardMatcher.js';
import { buildScanSetOptions } from './lib/scanSets.js';
import { isDesktopRuntime } from './lib/runtime.js';
import { invokeDesktopCommand } from './lib/desktopBridge.js';
import { checkForAppUpdate, downloadAndInstallAppUpdate, relaunchApp } from './lib/appUpdater.js';
import { fetchExchangeRatesFromEcb, fetchPriceSnapshotCsvFromGithub, importPriceSnapshotCsv, loadStoredPriceMeta, isPriceSnapshotCurrent, PRICE_SOURCE_LABEL, PRICE_SOURCE_URL } from './lib/priceSync.js';
import { getPriceRecords, clearPriceCache } from './lib/indexedDB.js';
import { FALLBACK_EXCHANGE_RATE_DATE, normalizeExchangeRates, normalizePriceCurrency } from './lib/priceFormat.js';
import { isFoilOnly } from './data/sampleCards.js';
import { normalizeCameraProfile } from './lib/cameraControls.js';
import { isReliableScanResult } from './lib/scanQuality.js';
import { createCardEntry, createEntryId, getCardVariantKey, mergeCardEntries, matchesPendingScan } from './lib/collection.js';
import { downloadJson } from './lib/libraryStorage.js';
import { encodeBackup, decodeBackup, MAX_BACKUP_BYTES } from './lib/libraryBackup.js';
import { persistUserSnapshot } from './lib/userStorage.js';
import { SCAN_SOUND_STORAGE_KEY } from './lib/scanSound.js';
import { CardRectifier } from './lib/cardRectifier.js';
import { CardTextReader } from './lib/cardTextReader.js';
import { CardTextVerification } from './lib/cardTextVerification.js';
import { SCANNER_DEBUG_KEY, SCANNER_OVERLAY_KEY, SCANNER_DIAGNOSTICS_AVAILABLE, normalizeScannerExperiments } from './lib/scannerExperiments.js';
import { AUTOMATIC_ARTWORK_MINIMUM } from './lib/scanAcceptance.js';
import { saveAcceptedDebugScan } from './lib/debugScanCapture.js';
import { useScanSessionRecording } from './hooks/useScanSessionRecording.js';
import { emitScanDiagnostic } from './lib/scanDiagnostics.js';

// ─── State persistence helpers ──────────────────────────────
const STORAGE_KEYS = {
  BATCH_DEFAULTS: 'riftbound_batch_defaults',
  MODEL_PREFERENCE: 'riftbound_model_preference',
  EXPORT_FORMAT: 'riftbound_export_format',
  SCAN_SET_FILTER: 'riftbound_scan_set_filter',
  PRICE_CURRENCY: 'riftbound_price_currency',
  CAMERA_DEVICE_ID: 'riftbound_camera_device_id',
  CAMERA_PROFILES: 'riftbound_camera_profiles',
};

const SCAN_ADD_ANIMATION_MS = 980;
const CARD_DATABASE_PROGRESS_EVENT = 'card-database-progress';
const APP_UPDATE_IDLE_STATE = {
  status: 'idle',
  update: null,
  message: 'App update checks are available in the desktop build.',
  progress: null,
  checkedAt: null,
  error: null,
};
const APP_UPDATE_BUSY_STATUSES = new Set(['checking', 'downloading', 'installing', 'relaunching']);

function writePreference(key, data, onError) {
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    onError(true);
    console.warn('[Storage] Failed to save:', err);
  }
}

function loadFromStorage(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    return stored ? JSON.parse(stored) : fallback;
  } catch (err) {
    console.warn('[Storage] Failed to load:', err);
    return fallback;
  }
}

// Rapid edits may share one render. Only user edits keep the same origin.
// A scan, import or split creates a new row object even if the ID is reused.
const editOrigins = new WeakMap();
const editOrigin = entry => editOrigins.get(entry) ?? entry;

function editableRow(rows, visible) {
  const entry = rows.find(row => row.entryId === visible?.entryId);
  if (!entry || editOrigin(entry) !== editOrigin(visible)) {
    throw new Error('This row changed. Check its copies and try again.');
  }
  return entry;
}

function editEntry(entry, patch) {
  const { quantityDelta, ...fields } = patch;
  if (Number.isSafeInteger(quantityDelta)) fields.quantity = Math.max(1, entry.quantity + quantityDelta);
  const next = createCardEntry({ ...entry, ...fields, entryId: entry.entryId });
  editOrigins.set(next, editOrigin(entry));
  return next;
}

function addRecent(events, entry, scanTimestamp) {
  return [...events, {
    entryId: entry.entryId,
    cardId: entry.cardData.id,
    variantKey: getCardVariantKey(entry),
    scanTimestamp,
  }].slice(-12);
}

export default function App({ library }) {
  // ─── App State ─────────────────────────────────────────────
  const [isLoading, setIsLoading] = useState(true);
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadStage, setLoadStage] = useState('db');
  const [initError, setInitError] = useState(null);
  const [initErrorType, setInitErrorType] = useState(null);
  const [runtimeInfo, setRuntimeInfo] = useState(null);

  const [cards, setCards] = useState(library.current);
  const { scannedCards, pendingCards, recentPendingScanEvents } = cards;
  const [saveError, setSaveError] = useState(null);
  const [preferenceError, setPreferenceError] = useState(false);
  const saveToStorage = useCallback((key, data) => writePreference(key, data, setPreferenceError), []);
  const [undo, setUndo] = useState(null);
  const installing = useRef(false);

  // UI
  const [activeTab, setActiveTab] = useState('scan');
  const [notification, setNotification] = useState(null);
  const [scanAddAnimation, setScanAddAnimation] = useState(null);

  const [debugEnabled, setDebugEnabled] = useState(() => SCANNER_DIAGNOSTICS_AVAILABLE && loadFromStorage(SCANNER_DEBUG_KEY, false) === true);
  const [scanOverlayEnabled, setScanOverlayEnabled] = useState(() => loadFromStorage(SCANNER_OVERLAY_KEY, true) === true);
  const [debugCapture, setDebugCapture] = useState({ status: 'idle' });
  const lastDebugAcceptedRef = useRef(null);
  const debugSaveQueueRef = useRef(null);
  if (SCANNER_DIAGNOSTICS_AVAILABLE && !debugSaveQueueRef.current) debugSaveQueueRef.current = new ScanDebugQueue(pendingCount => setDebugCapture(previous => ({ ...previous, pendingCount })));
  const [scanCameraVisible, setScanCameraVisible] = useState(true);

  // Batch defaults
  const [batchDefaults, setBatchDefaults] = useState(() =>
    loadFromStorage(STORAGE_KEYS.BATCH_DEFAULTS, {
      condition: 'Near Mint',
      language: 'English',
      foil: false,
    })
  );

  // Model preference (normal or quantized)
  const [modelPreference, setModelPreference] = useState(() =>
    loadFromStorage(STORAGE_KEYS.MODEL_PREFERENCE, 'quantized')
  );

  const [exportFormat, setExportFormat] = useState(() =>
    loadFromStorage(STORAGE_KEYS.EXPORT_FORMAT, EXPORT_FORMATS.CARDNEXUS)
  );

  const [scanSetFilter, setScanSetFilter] = useState(() => {
    const stored = loadFromStorage(STORAGE_KEYS.SCAN_SET_FILTER, []);
    if (Array.isArray(stored)) {
      return stored
        .map((value) => String(value || '').trim().toUpperCase())
        .filter((value) => value && value !== 'ALL');
    }

    const normalized = String(stored || '').trim().toUpperCase();
    return normalized && normalized !== 'ALL' ? [normalized] : [];
  });
  const [scanSetOptions, setScanSetOptions] = useState([{ value: 'all', label: 'All sets' }]);

  const [priceSyncBusy, setPriceSyncBusy] = useState(false);
  const [cardDatabaseBusy, setCardDatabaseBusy] = useState(false);
  const [appUpdateState, setAppUpdateState] = useState(APP_UPDATE_IDLE_STATE);
  const [updateTask, setUpdateTask] = useState(null);
  const [priceSyncMeta, setPriceSyncMeta] = useState(null);
  const [priceRecords, setPriceRecords] = useState([]);
  const [priceCurrency, setPriceCurrency] = useState(() =>
    normalizePriceCurrency(loadFromStorage(STORAGE_KEYS.PRICE_CURRENCY, 'EUR'))
  );
  const [cameraDeviceId, setCameraDeviceId] = useState(() =>
    loadFromStorage(STORAGE_KEYS.CAMERA_DEVICE_ID, '')
  );
  const [cameraDevices, setCameraDevices] = useState([]);
  const [cameraProfiles, setCameraProfiles] = useState(() => loadFromStorage(STORAGE_KEYS.CAMERA_PROFILES, {}));
  const cameraProfileKey = cameraDeviceId || 'default';
  const cameraProfile = normalizeCameraProfile(cameraProfiles?.[cameraProfileKey]);

  // ─── Hooks ─────────────────────────────────────────────────
  // Recognition features start enabled, including profiles saved with the old
  // opt-in defaults. Debug overrides last only until debug closes or app exits.
  const [scannerExperiments, setScannerExperiments] = useState(() => normalizeScannerExperiments(null));
  const rectifierRef = useRef(null);
  const refineCardCrop = useCallback((source, box) => {
    if (!rectifierRef.current) rectifierRef.current = new CardRectifier();
    return rectifierRef.current.refine(source, box);
  }, []);
  useEffect(() => { if(SCANNER_DIAGNOSTICS_AVAILABLE)saveToStorage(SCANNER_DEBUG_KEY, debugEnabled); }, [debugEnabled]);
  useEffect(() => { saveToStorage(SCANNER_OVERLAY_KEY, scanOverlayEnabled); }, [scanOverlayEnabled]);
  useEffect(() => {
    if (!scannerExperiments.perspective) { rectifierRef.current?.dispose(); rectifierRef.current = null; }
    return () => { rectifierRef.current?.dispose(); rectifierRef.current = null; };
  }, [scannerExperiments.perspective]);

  const textVerifierRef = useRef(null);
  const textReaderRef = useRef(null);
  if (scannerExperiments.textVerification && !textVerifierRef.current) {
    if (!textReaderRef.current) textReaderRef.current = new CardTextReader();
    textVerifierRef.current = new CardTextVerification(textReaderRef.current);
  }
  const textVerifier = scannerExperiments.textVerification ? textVerifierRef.current : null;
  useEffect(() => {
    if (!scannerExperiments.textVerification) { textVerifierRef.current?.dispose(); textVerifierRef.current = null; }
    if (!scannerExperiments.textVerification) return undefined;
    const owned = textVerifier;
    // Loading belongs to the feature lifecycle, not to the first held card.
    owned?.reader.ensureReady?.().catch(() => {});
    return () => { owned?.dispose(); if (textVerifierRef.current === owned) textVerifierRef.current = null; };
  }, [scannerExperiments.textVerification, textVerifier]);

  const camera = useCamera({ deviceId: cameraDeviceId, profile: cameraProfile });
  const detection = useCardDetection({ scanSetFilter, cropRefiner: scannerExperiments.perspective ? refineCardCrop : null, textVerifier,
    recognitionContext: `${cameraDeviceId}:${cameraProfile}:${camera.facingMode}:${activeTab}:${modelPreference}`, cameraIsActive: camera.isActive });
  const scanSound = useScanSound(setPreferenceError);
  const cardDatabaseInputRef = useRef(null);

  const priceByCardId = useMemo(() => new Map(priceRecords.map((record) => [record.cardId, record])), [priceRecords]);
  const priceExchangeRates = normalizeExchangeRates(priceSyncMeta?.exchangeRates || (priceSyncMeta?.usdPerEurRate ? { USD: priceSyncMeta.usdPerEurRate } : null));
  const priceExchangeRateDate = priceSyncMeta?.exchangeRateDate || priceSyncMeta?.usdPerEurRateDate || FALLBACK_EXCHANGE_RATE_DATE;
  const priceExchangeRateFallback = priceSyncMeta ? Boolean(priceSyncMeta.exchangeRateFallback ?? priceSyncMeta.usdPerEurRateFallback) : true;
  const yieldToPaint = useCallback(() => new Promise((resolve) => requestAnimationFrame(() => resolve())), []);
  const matcher = getMatcher();
  const scanRecording = SCANNER_DIAGNOSTICS_AVAILABLE ? useScanSessionRecording({videoRef:camera.videoRef,
    active:debugEnabled && camera.isActive && activeTab === 'scan' && scanCameraVisible,
    contextKey:JSON.stringify([activeTab,scanCameraVisible,scanSetFilter,scannerExperiments,cameraDeviceId,cameraProfile,camera.facingMode,modelPreference,matcher.revision]),
    metadata:{...scannerExperiments,detectorModel:modelPreference,cameraProfile,setFilter:scanSetFilter,cameraSettings:camera.settings}}) : null;
  const cardDatabaseSourceLabel = detection.detectorState === 'ready'
    ? (matcher.databaseSource === 'local' ? 'Imported locally' : 'Bundled file')
    : 'Unknown';
  const cardDatabaseUpdatedAt = detection.detectorState === 'ready' ? matcher.databaseUpdatedAt : null;
  const cardDatabaseSetCoverage = detection.detectorState === 'ready'
    ? matcher.databaseSetCoverage
    : { count: 0, fullLabel: 'Unknown', label: 'Unknown' };
  const pricedCards = useMemo(() => matcher.cards.filter(card => priceByCardId.has(card.id)).length,
    [priceByCardId, matcher.revision]);
  const appUpdateBusy = APP_UPDATE_BUSY_STATUSES.has(appUpdateState.status);
  const userSnapshotRef = useRef(null);
  userSnapshotRef.current = {
    [STORAGE_KEYS.BATCH_DEFAULTS]: batchDefaults,
    [STORAGE_KEYS.MODEL_PREFERENCE]: modelPreference,
    [STORAGE_KEYS.EXPORT_FORMAT]: exportFormat,
    [STORAGE_KEYS.SCAN_SET_FILTER]: scanSetFilter,
    [STORAGE_KEYS.PRICE_CURRENCY]: priceCurrency,
    [STORAGE_KEYS.CAMERA_DEVICE_ID]: cameraDeviceId,
    [STORAGE_KEYS.CAMERA_PROFILES]: cameraProfiles,
    [SCAN_SOUND_STORAGE_KEY]: scanSound.settings,
    [SCANNER_DEBUG_KEY]: debugEnabled,
    [SCANNER_OVERLAY_KEY]: scanOverlayEnabled,
  };

  useEffect(() => {
    let cancelled = false;

    if (!isDesktopRuntime()) {
      setRuntimeInfo(null);
      return undefined;
    }

    invokeDesktopCommand('runtime_info')
      .then((info) => {
        if (!cancelled) {
          setRuntimeInfo(info);
        }
      })
      .catch((error) => {
        console.warn('[App] Desktop runtime info unavailable:', error);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.PRICE_CURRENCY, priceCurrency);
  }, [priceCurrency]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.CAMERA_DEVICE_ID, cameraDeviceId);
  }, [cameraDeviceId]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.CAMERA_PROFILES, cameraProfiles);
  }, [cameraProfiles]);

  const refreshCameraDevices = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
      setCameraDevices([]);
      return;
    }

    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = devices
        .filter((device) => device.kind === 'videoinput')
        .map((device, index) => ({
          deviceId: device.deviceId,
          label: device.label || `Camera ${index + 1}`,
        }));
      setCameraDevices(videoInputs);
    } catch (error) {
      console.warn('[App] Could not enumerate camera devices:', error);
      setCameraDevices([]);
    }
  }, []);

  useEffect(() => {
    refreshCameraDevices();
  }, [refreshCameraDevices, camera.isActive]);

  useEffect(() => {
    if (!navigator.mediaDevices?.addEventListener) return undefined;

    const handleDeviceChange = () => {
      refreshCameraDevices();
    };

    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshCameraDevices]);

  useEffect(() => {
    if (!cameraDeviceId || !cameraDevices.some(device => device.deviceId)) return;
    const deviceStillExists = cameraDevices.some((device) => device.deviceId === cameraDeviceId);
    if (!deviceStillExists) {
      setCameraDeviceId('');
    }
  }, [cameraDeviceId, cameraDevices]);

  // The scan tab owns the stream. Invalidate outstanding permission requests
  // as well, even if the camera has not started yet.
  const prevTabRef = useRef(activeTab);
  const resumeCamera = useRef(false);
  useEffect(() => {
    if (prevTabRef.current === 'scan' && activeTab !== 'scan') {
      resumeCamera.current = camera.isActive && scanCameraVisible;
      camera.stopCamera();
    } else if (activeTab === 'scan' && prevTabRef.current !== 'scan' && resumeCamera.current) {
      resumeCamera.current = false;
      camera.startCamera();
    }
    prevTabRef.current = activeTab;
  }, [activeTab, camera.isActive, camera.startCamera, camera.stopCamera, scanCameraVisible]);

  // ─── Notifications ─────────────────────────────────────────
  const notificationTimeoutRef = useRef(null);

  const showNotification = useCallback((message, type = 'info') => {
    setNotification({ message, type });
    if (notificationTimeoutRef.current) {
      clearTimeout(notificationTimeoutRef.current);
    }
    notificationTimeoutRef.current = setTimeout(() => {
      setNotification(null);
    }, 2000);
  }, []);

  useEffect(() => {
    if (!scanAddAnimation) return undefined;

    const timer = setTimeout(() => {
      setScanAddAnimation(null);
    }, SCAN_ADD_ANIMATION_MS);

    return () => clearTimeout(timer);
  }, [scanAddAnimation]);

  // ─── Initialization ────────────────────────────────────────
  const hasShownRestoreNotification = useRef(false);

  const processCardDatabase = useCallback(async (parsed) => {
    if (!parsed || !Array.isArray(parsed.cards) || parsed.cards.length === 0) {
      throw new Error('The selected file does not look like a valid card-hashes.json database.');
    }

    const matcher = getMatcher();
    await matcher.setDatabase(parsed);
    setScanSetOptions(buildScanSetOptions(matcher.cards));

    const loadedCount = parsed.cards.length;
    showNotification(`Card database updated — ${loadedCount} cards loaded`, 'success');

    if (initErrorType !== 'model') {
      setInitError(null);
      setInitErrorType(null);
    }
  }, [initErrorType, showNotification]);

  const processCardDatabaseText = useCallback(async (text) => {
    await processCardDatabase(JSON.parse(text));
  }, [processCardDatabase]);

  const refreshPriceCache = useCallback(async () => {
    try {
      const [meta, records] = await Promise.all([
        loadStoredPriceMeta(),
        getPriceRecords(),
      ]);

      const current = isPriceSnapshotCurrent(meta);
      setPriceSyncMeta(meta ? { ...meta, requiresRefresh: !current } : null);
      setPriceRecords(current ? records : []);
    } catch (error) {
      console.warn('[App] Price sync metadata unavailable:', error);
    }
  }, []);

  const formatInitError = useCallback((error) => {
    const message = error?.message || 'Initialization failed.';
    if (message.includes('card hash database') || message.includes('card-hashes.json')) {
      return {
        message: `${message}\n\nThe app cannot identify cards until the generated hash file exists.`,
        type: 'hashes',
      };
    }
    if (message.includes('/models/') || message.includes('model')) {
      return {
        message: `${message}\n\nThe detector weights are missing or unreadable.`,
        type: 'model',
      };
    }
    return { message, type: 'unknown' };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setInitError(null);
    setInitErrorType(null);
    setLoadStage('model');
    setLoadProgress(0.2);
    // Start after StrictMode's setup/cleanup cycle so its first teardown cannot
    // dispose the new visual worker while the model is warming.
    Promise.resolve().then(async () => {
      if (cancelled) return;
      const results = await Promise.allSettled([
        detection.initDetector(modelPreference),
        matcher.ready ? Promise.resolve() : matcher.initialize(),
      ]);
      if (cancelled) return;
      const failure = results.find(item => item.status === 'rejected');
      if (failure) {
        const formatted = formatInitError(failure.reason);
        setInitError(formatted.message);
        setInitErrorType(formatted.type);
      } else {
        setScanSetOptions(buildScanSetOptions(matcher.cards));
        setLoadStage('ready');
        setLoadProgress(1);
      }
      setIsLoading(false);
    });
    return () => { cancelled = true; };
  }, [detection.initDetector, formatInitError, modelPreference, matcher]);

  useEffect(() => {
    refreshPriceCache();
  }, [refreshPriceCache]);

  const handleUpdateCardDatabase = useCallback(async () => {
    if (cardDatabaseBusy) {
      return;
    }

    if (isDesktopRuntime()) {
      setCardDatabaseBusy(true);
      setUpdateTask({
        title: 'Updating card database',
        detail: 'Checking the Riot gallery for missing cards...',
        progress: 0.02,
      });
      await yieldToPaint();

      try {
        const matcher = getMatcher();
        const request = matcher.getUpdateRequest();
        const unlisten = await listen(CARD_DATABASE_PROGRESS_EVENT, (event) => {
          const progress = event.payload || {};
          const percent = Number(progress.percent);

          if (!Number.isFinite(percent)) {
            return;
          }

          setUpdateTask((current) => current ? {
            ...current,
            detail: progress.message || current.detail,
            progress: Math.max(current.progress, Math.min(1, percent)),
          } : current);
        });

        let text;
        try {
          text = await invokeDesktopCommand('update_card_database', request);
        } finally {
          unlisten();
        }

        const updateDatabase = JSON.parse(text);
        const mergedDatabase = mergeCardDatabases(matcher, updateDatabase);
        if (!mergedDatabase) {
          showNotification(updateDatabase.skippedCards > 0
            ? updateDatabase.skippedCards + ' cards could not be downloaded. Run the update again to retry.'
            : 'Card database is already up to date.', 'info');
          return;
        }
        setUpdateTask({
          title: 'Updating card database',
          detail: 'Importing the refreshed matcher database...',
          progress: 0.96,
        });
        await processCardDatabase(mergedDatabase);
        if (updateDatabase.skippedCards > 0) {
          showNotification(`${updateDatabase.skippedCards} cards could not be downloaded. Run Update Card Database again to retry them.`, 'info');
        }
        setUpdateTask({
          title: 'Updating card database',
          detail: 'Card database update complete.',
          progress: 1,
        });
        await new Promise((resolve) => setTimeout(resolve, 150));
        return;
      } catch (error) {
        console.error('[App] Desktop card database update error:', error);
        showNotification(`Card database update failed: ${error?.message || String(error)}`, 'error');
        return;
      } finally {
        setCardDatabaseBusy(false);
        setUpdateTask(null);
      }
    }

    cardDatabaseInputRef.current?.click();
  }, [cardDatabaseBusy, processCardDatabase, showNotification, yieldToPaint]);

  const handleImportCardDatabase = useCallback(() => {
    cardDatabaseInputRef.current?.click();
  }, []);

  const handleCardDatabaseFileSelected = useCallback(async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      const text = await file.text();
      await processCardDatabaseText(text);
    } catch (error) {
      console.error('[App] Card database import error:', error);
      showNotification(`Card database update failed: ${error?.message || String(error)}`, 'error');
    }
  }, [processCardDatabaseText, showNotification]);

  const handleClearPriceCache = async () => {
    if (priceSyncBusy || !window.confirm('Remove the downloaded price snapshot and exchange rates? You can download them again.')) return;
    setPriceSyncBusy(true);
    try {
      await clearPriceCache();
      setPriceRecords([]);
      setPriceSyncMeta(null);
      showNotification('Price cache cleared', 'success');
    } catch (error) {
      showNotification('Could not clear prices. ' + error.message, 'error');
    } finally { setPriceSyncBusy(false); }
  };

  const handleImportPriceSnapshot = useCallback(async () => {
    if (priceSyncBusy) {
      return;
    }

    setPriceSyncBusy(true);
    setUpdateTask({
      title: 'Updating price cache',
      detail: 'Fetching the latest cards.csv snapshot...',
      progress: 0.12,
    });
    await yieldToPaint();

    try {
      setUpdateTask({
        title: 'Updating price cache',
        detail: 'Refreshing currency conversion rates...',
        progress: 0.42,
      });
      const text = await fetchPriceSnapshotCsvFromGithub();
      let exchangeRateOptions = {};

      try {
        exchangeRateOptions = isDesktopRuntime()
          ? await invokeDesktopCommand('fetch_exchange_rates')
          : await fetchExchangeRatesFromEcb();
      } catch (error) {
        console.warn('[App] Retaining previous currency rates:', error);
        exchangeRateOptions = { exchangeRates: priceExchangeRates, exchangeRateDate: priceExchangeRateDate,
          exchangeRateSource: priceSyncMeta?.exchangeRateSource || 'bundled', exchangeRateFallback: true };
      }

      const result = await importPriceSnapshotCsv(text, {
        sourceHint: PRICE_SOURCE_URL,
        matcher: getMatcher(),
        ...exchangeRateOptions,
      });
      setUpdateTask({
        title: 'Updating price cache',
        detail: 'Saving matched price rows and FX metadata...',
        progress: 0.8,
      });
      await refreshPriceCache();
      const rateLabel = result.exchangeRate
        ? `, ${result.exchangeRate.exchangeRateFallback ? 'fallback' : 'ECB'} FX ${result.exchangeRate.exchangeRateDate || 'latest'}`
        : '';
      showNotification(`Price cache updated from GitHub — ${result.matchedRows}/${getMatcher().cards.length} database cards priced${rateLabel}`, 'success');
    } catch (error) {
      console.error('[App] Price import error:', error);
      showNotification(`Price update failed: ${error.message}`, 'error');
    } finally {
      setPriceSyncBusy(false);
      setUpdateTask(null);
    }
  }, [priceSyncBusy, refreshPriceCache, showNotification, priceExchangeRates, priceExchangeRateDate, priceSyncMeta]);

  const handleCheckAppUpdate = useCallback(async (options = {}) => {
    const silent = Boolean(options?.silent);

    if (!isDesktopRuntime()) {
      const nextState = {
        ...APP_UPDATE_IDLE_STATE,
        status: 'unavailable',
        message: 'App updates are only available in the Windows desktop build.',
        checkedAt: new Date().toISOString(),
      };
      setAppUpdateState(nextState);
      if (!silent) {
        showNotification(nextState.message, 'info');
      }
      return null;
    }

    setAppUpdateState((previous) => ({
      ...previous,
      status: 'checking',
      message: 'Checking for app updates...',
      error: null,
      progress: null,
    }));

    try {
      const update = await checkForAppUpdate();
      const checkedAt = new Date().toISOString();

      if (update) {
        setAppUpdateState({
          status: 'available',
          update,
          message: `Version ${update.version} is available.`,
          progress: null,
          checkedAt,
          error: null,
        });
        showNotification(`App update available: v${update.version}`, 'info');
        return update;
      }

      setAppUpdateState({
        status: 'current',
        update: null,
        message: 'Riftbound Scanner is up to date.',
        progress: null,
        checkedAt,
        error: null,
      });
      if (!silent) {
        showNotification('Riftbound Scanner is up to date', 'success');
      }
      return null;
    } catch (error) {
      const message = error?.message || 'Update check failed.';
      console.error('[App] App update check failed:', error);
      setAppUpdateState((previous) => ({
        ...previous,
        status: 'error',
        message,
        error: message,
        progress: null,
        checkedAt: new Date().toISOString(),
      }));
      if (!silent) {
        showNotification(`Update check failed: ${message}`, 'error');
      }
      return null;
    }
  }, [showNotification]);

  const handleInstallAppUpdate = useCallback(async () => {
    const update = appUpdateState.update;
    if (!update || appUpdateBusy) {
      return;
    }

    setAppUpdateState((previous) => ({
      ...previous,
      status: 'downloading',
      message: `Downloading version ${update.version}...`,
      progress: { percent: 0, downloadedBytes: 0, totalBytes: null },
      error: null,
    }));

    try {
      await downloadAndInstallAppUpdate(update, (progress) => {
        setAppUpdateState((previous) => ({
          ...previous,
          status: progress.status === 'installing' ? 'installing' : 'downloading',
          message: progress.status === 'installing'
            ? 'Installing update...'
            : `Downloading version ${update.version}...`,
          progress,
        }));
      }, { beforeInstall: async () => {
        installing.current = true;
        camera.stopCamera();
        await yieldToPaint();
        await library.flush();
        persistUserSnapshot(userSnapshotRef.current);
      } });

      setAppUpdateState((previous) => ({
        ...previous,
        status: 'relaunching',
        message: 'Update installed. Restarting Riftbound Scanner...',
        progress: { percent: 100 },
      }));
      showNotification('Update installed. Restarting...', 'success');
      await relaunchApp();
    } catch (error) {
      installing.current = false;
      const message = error?.message || 'Update installation failed.';
      console.error('[App] App update install failed:', error);
      setAppUpdateState((previous) => ({
        ...previous,
        status: 'error',
        message,
        error: message,
        progress: null,
      }));
      showNotification(`Update install failed: ${message}`, 'error');
    }
  }, [appUpdateBusy, appUpdateState.update, showNotification, camera.stopCamera, yieldToPaint, library]);

  const hasCheckedForAppUpdate = useRef(false);
  useEffect(() => {
    if ((isLoading && !initError) || hasCheckedForAppUpdate.current || !isDesktopRuntime()) {
      return undefined;
    }

    hasCheckedForAppUpdate.current = true;
    const timer = setTimeout(() => {
      handleCheckAppUpdate({ silent: true });
    }, 1600);

    return () => clearTimeout(timer);
  }, [handleCheckAppUpdate, initError, isLoading]);

  // Show notification if state was restored from previous session
  useEffect(() => {
    if (!isLoading && !hasShownRestoreNotification.current) {
      const restoredCount = scannedCards.length + pendingCards.length;
      if (restoredCount > 0) {
        setTimeout(() => {
          showNotification(`Session restored — ${restoredCount} card${restoredCount !== 1 ? 's' : ''} recovered`, 'success');
        }, 500);
      }
      hasShownRestoreNotification.current = true;
    }
  }, [isLoading, scannedCards.length, pendingCards.length, showNotification]);

  // ─── State persistence ───────────────────────────────────
  useEffect(() => {
    saveToStorage(STORAGE_KEYS.BATCH_DEFAULTS, batchDefaults);
  }, [batchDefaults]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.MODEL_PREFERENCE, modelPreference);
  }, [modelPreference]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.EXPORT_FORMAT, exportFormat);
  }, [exportFormat]);

  useEffect(() => {
    saveToStorage(STORAGE_KEYS.SCAN_SET_FILTER, scanSetFilter);
  }, [scanSetFilter]);

  useEffect(() => {
    if (scanSetFilter.length === 0 || scanSetOptions.length <= 1) return;

    const availableSets = new Set(scanSetOptions.filter((option) => option.value !== 'all').map((option) => option.value));
    const nextSelection = scanSetFilter.filter((setCode) => availableSets.has(setCode));
    if (nextSelection.length !== scanSetFilter.length) {
      setScanSetFilter(nextSelection);
    }
  }, [scanSetFilter, scanSetOptions]);

  useEffect(() => {
    const guard = event => {
      if (!library.dirty) return;
      event.preventDefault();
      event.returnValue = true;
    };
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [library]);

  const changeCards = useCallback((transform, onSaved, undoLabel, restorePreferences) => {
    if (installing.current) return false;
    try {
      return library.change(transform, (next, previous) => {
        setCards(next);
        setSaveError(null);
        setUndo(undoLabel ? { label: undoLabel, previous, next, restorePreferences } : null);
        onSaved?.(next, previous);
      }, setSaveError);
    } catch (error) {
      showNotification('Change rejected. ' + error.message, 'error');
      return false;
    }
  }, [library, showNotification]);

  const preferences = { batchDefaults, exportFormat, priceCurrency, scanSetFilter,
    scanSound: scanSound.settings, scanOverlayEnabled };
  const applyPreferences = values => {
    setBatchDefaults(values.batchDefaults);
    setExportFormat(values.exportFormat);
    setPriceCurrency(values.priceCurrency);
    setScanSetFilter(values.scanSetFilter);
    scanSound.updateSettings(values.scanSound);
    setScanOverlayEnabled(values.scanOverlayEnabled);
  };
  const backupCards = () => {
    try { downloadJson(encodeBackup(library.draft, preferences)); }
    catch (error) { window.alert('Could not create backup. ' + error.message); }
  };
  const restoreBackup = async file => {
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('Backup file is too large.');
      const backup = decodeBackup(await file.text(), matcher.cards);
      await library.flush();
      const { scannedCards: collection, pendingCards: pending } = backup.data;
      const count = rows => rows.reduce((total, entry) => total + entry.quantity, 0);
      if (!window.confirm('Replace your collection, pending cards and portable settings with this backup?\n' +
        count(collection) + ' collected and ' + count(pending) + ' pending copies.')) return;
      changeCards(() => backup.data, () => {
        applyPreferences(backup.preferences);
        showNotification('Backup restored', 'success');
      }, 'restore', preferences);
    } catch (error) {
      window.alert('Could not restore backup. ' + error.message);
    }
  };

  // ─── Refs for use in callbacks without stale closures ──
  const batchDefaultsRef = useRef(batchDefaults);
  useEffect(() => { batchDefaultsRef.current = batchDefaults; }, [batchDefaults]);
  const passesScanThreshold = useCallback((result) => {
    return isReliableScanResult(result, AUTOMATIC_ARTWORK_MINIMUM);
  }, []);

  const queuePendingEntry = useCallback((entry, afterSave) => changeCards(previous => {
    const pending = mergeCardEntries(previous.pendingCards, [entry]);
    const key = getCardVariantKey(entry);
    const target = pending.find(item => getCardVariantKey(item) === key);
    return {
      ...previous,
      pendingCards: pending,
      recentPendingScanEvents: addRecent(previous.recentPendingScanEvents, target, entry.scanTimestamp),
    };
  }, () => {
    setScanAddAnimation({
      key: entry.entryId,
      cardData: entry.cardData,
      priceRecord: priceByCardId.get(entry.cardData.id) || null,
    });
    showNotification('+ ' + entry.cardData.name + (entry.quantity > 1 ? ' x' + entry.quantity : ''), 'success');
    navigator.vibrate?.(50);
    afterSave?.();
  }), [changeCards, priceByCardId, showNotification]);

  const handleCardDetected = useCallback((result) => {
    if (result?.acceptedByFakeScan || !result?.cardData?.id || !passesScanThreshold(result)) return false;
    return queuePendingEntry(createCardEntry({
      cardData: result.cardData,
      confidence: result.confidence,
      similarity: result.similarity,
      scanTimestamp: result.timestamp,
    }, batchDefaultsRef.current), () => {
      scanSound.playScanAccepted();
      emitScanDiagnostic('queued', { result });
    });
  }, [passesScanThreshold, queuePendingEntry, scanSound.playScanAccepted]);

  const handleAddPendingCard = useCallback((cardData, options = {}) => {
    if (!cardData) return false;
    return queuePendingEntry(createCardEntry({ cardData, ...options, manualAdded: true }, batchDefaultsRef.current));
  }, [queuePendingEntry]);

  const captureAcceptedDebugScan = useCallback(result => {
    if(!SCANNER_DIAGNOSTICS_AVAILABLE)return;
    const queue = debugSaveQueueRef.current;
    if (queue.jobs.has(result.frameId)) return queue.jobs.get(result.frameId).promise;
    lastDebugAcceptedRef.current = result;
    setDebugCapture({ status: 'saving', card: result.cardData, frameId: result.frameId, pendingCount: queue.size + 1 });
    return queue.enqueue(result.frameId, async () => {
      emitScanDiagnostic('accepted-capture-start',{frameId:result.frameId});
      try {
        const saved = await saveAcceptedDebugScan(result, { ...scannerExperiments, detectorMode: detection.detectorMode, cameraProfile,
          setFilter: scanSetFilter, cameraSettings: camera.settings });
        if (lastDebugAcceptedRef.current === result) setDebugCapture({ status: 'saved', card: result.cardData, frameId: result.frameId, ...saved });
        emitScanDiagnostic('accepted-capture-saved',{frameId:result.frameId});
      } catch (error) {
        if (lastDebugAcceptedRef.current === result) setDebugCapture({ status: 'error', card: result.cardData, frameId: result.frameId, error: String(error?.message || error) });
        emitScanDiagnostic('accepted-capture-error',{frameId:result.frameId,error:String(error?.message || error)});
      }
    });
  }, [scannerExperiments, detection.detectorMode, cameraProfile, scanSetFilter, camera.settings]);

  const handleDebugChange = useCallback(value => {
    if(!SCANNER_DIAGNOSTICS_AVAILABLE)return;
    setDebugEnabled(value);
    if (!value) setScannerExperiments(normalizeScannerExperiments(null));
  }, []);

  const cameraReady = !saveError && camera.isActive && activeTab === 'scan' && scanCameraVisible;
  const scanContext = JSON.stringify([activeTab, scanCameraVisible, scanSetFilter, debugEnabled, scannerExperiments,
    cameraDeviceId, cameraProfile, camera.facingMode, modelPreference, matcher.revision]);
  const autoScan = useAutoScan({
    cameraIsActive: cameraReady,
    isProcessing: detection.isProcessing || (debugEnabled && debugCapture.pendingCount >= 3),
    detectSingleFrame: detection.detectSingleFrame,
    captureFrame: camera.captureFrame,
    onCardDetected: handleCardDetected,
    validateResult: passesScanThreshold,
    resetRecognition: detection.resetRecognition,
    debugEnabled,
    onDebugAccepted: captureAcceptedDebugScan,
    recognitionContext: scanContext,
  });

  const snapContext = cameraReady && !autoScan.autoScanEnabled && !autoScan.fakeScanEnabled ? scanContext : null;
  const snapJobRef = useRef(null);
  // Invalidate a pending frame or retry even if the user switches back before it finishes.
  if (snapJobRef.current && snapJobRef.current.context !== snapContext) snapJobRef.current = null;
  const [review, setManualScanReview] = useState(null);
  const manualScanReview = review?.context === snapContext ? review.result : null;
  useEffect(() => { setManualScanReview(null); }, [snapContext]);
  useEffect(() => () => { snapJobRef.current = null; }, []);

  const handleSnapScan = useCallback(async () => {
    if (!snapContext || detection.isProcessing || snapJobRef.current || manualScanReview) return;
    const job = { context: snapContext, revision: matcher.revision };
    snapJobRef.current = job;
    const isCurrent = () => snapJobRef.current === job && matcher.revision === job.revision;
    try {
      textVerifier?.reset();
      let result;
      const deadline = Date.now() + 2000;
      do {
        if (!isCurrent()) return;
        const frame = await detection.detectSingleFrame(camera.captureFrame, { includeCandidate: true, includeReview: true });
        if (!isCurrent()) return;
        if (!frame?.skipped) {
          result = frame;
          if (passesScanThreshold(result) || !textVerifier ||
            (result && result.textVerification?.status !== 'pending')) break;
        }
        if (Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 125));
      } while (Date.now() < deadline);

      if (!isCurrent()) return;
      if (result?.matched && handleCardDetected(result)) {
        autoScan.setLastCardId(result.cardData.id);
      } else if (result?.quality?.acceptable && result.reviewCandidates?.length) {
        setManualScanReview({ context: snapContext, result });
      } else {
        showNotification('No card accepted — hold the card steady or review it manually', 'info');
      }
    } finally {
      if (snapJobRef.current === job) snapJobRef.current = null;
    }
  }, [snapContext, matcher, camera.captureFrame, detection, handleCardDetected, showNotification, autoScan, textVerifier, manualScanReview, passesScanThreshold]);

  const handleUpdatePendingCard = useCallback((entryId, patch, recordDuplicate = false) => {
    const visible = pendingCards.find(row => row.entryId === entryId);
    changeCards(prev => {
      const card = editableRow(prev.pendingCards, visible);
      return {
        ...prev,
        pendingCards: prev.pendingCards.map(row => row === card ? editEntry(row, patch) : row),
        recentPendingScanEvents: recordDuplicate
          ? addRecent(prev.recentPendingScanEvents, card, Date.now()) : prev.recentPendingScanEvents,
      };
    });
  }, [changeCards, pendingCards]);

  const finishPending = useCallback((entryIds, confirmRows) => {
    // A scan queued for disk can change an existing row without changing its ID.
    // Only move the exact rows the user reviewed, preserving newer copies and recents.
    const ids = entryIds && new Set(entryIds);
    const visible = new Set(ids ? pendingCards.filter(row => ids.has(row.entryId)) : pendingCards);
    if (!visible.size) return;
    changeCards(prev => {
      const selected = prev.pendingCards.filter(entry => visible.has(entry));
      if (!selected.length) throw new Error('Pending rows changed. Review them and try again.');
      const removedIds = new Set(selected.map(row => row.entryId));
      return {
        scannedCards: confirmRows ? mergeCardEntries(prev.scannedCards, selected) : prev.scannedCards,
        pendingCards: prev.pendingCards.filter(entry => !visible.has(entry)),
        recentPendingScanEvents: prev.recentPendingScanEvents.filter(event => event.entryId
          ? !removedIds.has(event.entryId) : !selected.some(entry => matchesPendingScan(event, entry))),
      };
    }, (next, prev) => {
      const count = prev.pendingCards.length - next.pendingCards.length;
      if (count < visible.size) return showNotification('Changed rows kept pending. Review them and try again.');
      showNotification(count + (confirmRows ? ' rows added to collection' : ' pending rows removed'), 'success');
    }, confirmRows ? 'move to collection' : 'removal');
  }, [changeCards, pendingCards, showNotification]);

  const handleConfirmPending = useCallback(id => finishPending([id], true), [finishPending]);
  const handleConfirmAllPending = useCallback(ids => finishPending(ids, true), [finishPending]);
  const handleRemovePending = useCallback(id => finishPending([id], false), [finishPending]);
  const handleClearPending = useCallback(ids => finishPending(ids, false), [finishPending]);

  const handleAdjustPendingQuantity = useCallback((entryId, delta) => {
    const card = library.draft.pendingCards.find(entry => entry.entryId === entryId);
    if (!card || !Number.isSafeInteger(delta) || delta === 0) return;
    if (card.quantity + delta <= 0) return handleRemovePending(entryId);
    handleUpdatePendingCard(entryId, { quantityDelta: delta }, delta > 0);
  }, [library, handleUpdatePendingCard, handleRemovePending]);

  // Resolve indices against the rendered list, then mutate by stable row id.
  const handleUpdateCard = useCallback((index, updatedCard) => {
    changeCards(prev => {
      const card = editableRow(prev.scannedCards, scannedCards[index]);
      return { ...prev, scannedCards: prev.scannedCards.map(row => row === card ? editEntry(row, updatedCard) : row) };
    });
  }, [changeCards, scannedCards]);

  const removeCollected = useCallback((rows, label) => {
    const visible = new Set(rows);
    changeCards(prev => {
      const kept = prev.scannedCards.filter(row => !visible.has(row));
      if (kept.length === prev.scannedCards.length) throw new Error('Collection changed. Check the rows and try again.');
      return { ...prev, scannedCards: kept };
    }, (next, prev) => {
      if (prev.scannedCards.length - next.scannedCards.length < visible.size) {
        showNotification('Changed rows kept in collection. Review them and try again.');
      }
    }, label);
  }, [changeCards, showNotification]);

  const handleRemoveCard = useCallback(index => {
    removeCollected([scannedCards[index]], 'removal');
  }, [removeCollected, scannedCards]);

  const handleSplitCardVariant = useCallback(index => {
    changeCards(prev => {
      const card = editableRow(prev.scannedCards, scannedCards[index]);
      if (card.quantity < 2 || isFoilOnly(card.cardData)) return prev;
      const updated = prev.scannedCards.map(entry => entry === card ? { ...entry, quantity: entry.quantity - 1 } : entry);
      return { ...prev, scannedCards: mergeCardEntries(updated, [{
        ...card, entryId: createEntryId(), quantity: 1, foil: !card.foil, scanTimestamp: Date.now(),
      }]) };
    }, () => showNotification('Separated 1 copy into the other finish', 'info'), 'split');
  }, [changeCards, scannedCards, showNotification]);

  const handleClearAll = useCallback(() => {
    if (!scannedCards.length || !window.confirm('Delete all cards from the collection?')) return;
    removeCollected(scannedCards, 'clear collection');
  }, [removeCollected, scannedCards]);

  const handleAddCardsToExport = useCallback(payloads => {
    if (!payloads.length) return;
    const entries = payloads.map(payload => createCardEntry(payload, batchDefaultsRef.current));
    return changeCards(prev => ({ ...prev, scannedCards: mergeCardEntries(prev.scannedCards, entries) }),
      () => showNotification(entries.length + ' card rows added to collection', 'success'), 'addition');
  }, [changeCards, showNotification]);
  const handleAddCardToExport = useCallback(payload => handleAddCardsToExport([payload]), [handleAddCardsToExport]);

  // ─── CSV Export ────────────────────────────────────────────
  const handleExport = useCallback((rows = scannedCards) => {
    const { valid, errors } = validateForExport(rows, exportFormat);
    if (!valid) {
      showNotification(`Error: ${errors[0]}`, 'error');
      return;
    }

    const warning = getExportWarning(rows, exportFormat);
    if (warning && !window.confirm(warning)) return;
    const result = downloadCSV(rows, null, exportFormat);
    if (result.success) {
      showNotification(
        `CSV downloaded: ${result.filename} (${result.format}, ${rows.length} rows)`,
        'success'
      );
    }
  }, [scannedCards, showNotification, exportFormat]);

  // ─── Render ────────────────────────────────────────────────
  const cardDatabaseInput = (
    <input
      ref={cardDatabaseInputRef}
      type="file"
      accept="application/json,.json"
      className="hidden"
      onChange={handleCardDatabaseFileSelected}
    />
  );

  if (initError) {
    return (
      <>
        {cardDatabaseInput}
        <LoadingScreen
          progress={loadProgress}
          stage={loadStage}
          error={initError}
          onBackup={backupCards}
          onImportCardDatabase={initErrorType === 'hashes' ? handleImportCardDatabase : null}
          appUpdateState={appUpdateState}
          onCheckAppUpdate={isDesktopRuntime() ? handleCheckAppUpdate : null}
          onInstallAppUpdate={handleInstallAppUpdate}
        />
      </>
    );
  }

  if (isLoading) {
    return <LoadingScreen progress={loadProgress} stage={loadStage} />;
  }

  return (
    <AppShell>
      {cardDatabaseInput}
      {preferenceError && (
        <div role="alert" className="shrink-0 p-2 text-sm text-amber-200">
          Some settings could not be saved. They may reset when you reopen the app.
          <button className="btn-ghost px-3" onClick={() => {
            try { persistUserSnapshot(userSnapshotRef.current); setPreferenceError(false); }
            catch { setPreferenceError(true); }
          }}>Retry settings</button>
        </div>
      )}
      {saveError ? (
        <div role="alert" className="shrink-0 p-3 bg-red-950 text-white text-sm">
          Changes not saved. {String(saveError.message || saveError)} Keep this window open.
          <button className="btn-ghost px-3" onClick={() => library.retry()}>Retry saving</button>
          <button className="btn-ghost px-3" onClick={backupCards}>Back up unsaved changes</button>
        </div>
      ) : undo && (
        <button className="btn-ghost shrink-0 py-2 text-sm" onClick={() => {
          changeCards(prev => prev === undo.next ? undo.previous : prev, () => {
            if (undo.restorePreferences) applyPreferences(undo.restorePreferences);
            showNotification('Change undone', 'success');
          });
        }}>Undo last {undo.label}</button>
      )}
      {manualScanReview && <ManualScanReview result={manualScanReview} onClose={() => setManualScanReview(null)} onSelect={(card) => {
        const accepted = queuePendingEntry(createCardEntry({ cardData: card, similarity: card.similarity,
          confidence: manualScanReview.confidence, manualAdded: true, scanTimestamp: Date.now() }, batchDefaultsRef.current));
        if (accepted) {
          autoScan.setLastCardId(card.id);
          setManualScanReview(null);
        }
      }} />}

      {/* Tab content */}
      <div className="flex-1 flex flex-col min-h-0">
        {activeTab === 'scan' && (
          <ScanTab
            camera={camera}
            onCameraViewChange={setScanCameraVisible}
            detection={detection}
            onSnapScan={handleSnapScan}
            pendingCards={pendingCards}
            onAddPendingCard={handleAddPendingCard}
            onUpdatePendingCard={handleUpdatePendingCard}
            onConfirmPending={handleConfirmPending}
            onConfirmAllPending={handleConfirmAllPending}
            onRemovePending={handleRemovePending}
            onAdjustPendingQuantity={handleAdjustPendingQuantity}
            onClearPending={handleClearPending}
            onAddCardToExport={handleAddCardToExport}
            onAddCardsToExport={handleAddCardsToExport}
            showNotification={showNotification}
            batchDefaults={batchDefaults}
            scannerExperiments={scannerExperiments}
            onUpdateScannerExperiments={(patch) => setScannerExperiments(previous => normalizeScannerExperiments({ ...previous, ...patch }))}
            textVerifier={textVerifier}
            cropRefiner={scannerExperiments.perspective ? refineCardCrop : null}
            autoScanEnabled={autoScan.autoScanEnabled}
            onToggleAutoScan={autoScan.toggleAutoScan}
            debugEnabled={debugEnabled}
            onDebugChange={handleDebugChange}
            scanOverlayEnabled={scanOverlayEnabled}
            onScanOverlayChange={setScanOverlayEnabled}
            debugCapture={debugCapture}
            scanRecording={scanRecording}
            onRetryDebugCapture={() => { if (lastDebugAcceptedRef.current) captureAcceptedDebugScan(lastDebugAcceptedRef.current); }}
            exportFormat={exportFormat}
            scanSetFilter={scanSetFilter}
            scanSetOptions={scanSetOptions}
            onUpdateScanSetFilter={setScanSetFilter}
            recentPendingScanEvents={recentPendingScanEvents}
            priceByCardId={priceByCardId}
            priceCurrency={priceCurrency}
            priceExchangeRates={priceExchangeRates}
          />
        )}

        {activeTab === 'collection' && (
          <CollectionTab
            scannedCards={scannedCards}
            onUpdateCard={handleUpdateCard}
            onRemoveCard={handleRemoveCard}
            onSplitCard={handleSplitCardVariant}
            onClearAll={handleClearAll}
            onExport={handleExport}
            priceByCardId={priceByCardId}
            priceCurrency={priceCurrency}
            priceExchangeRates={priceExchangeRates}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsTab
            onBackup={backupCards}
            onRestoreBackup={restoreBackup}
            batchDefaults={batchDefaults}
            onUpdateDefaults={setBatchDefaults}
            scanSoundSettings={scanSound.settings}
            onUpdateScanSound={scanSound.updateSettings}
            onTestScanSound={async () => {
              const played = await scanSound.testSound();
              showNotification(played ? 'Test sound played' : 'Sound unavailable. Check your audio output and volume.', played ? 'success' : 'info');
            }}
            modelPreference={modelPreference}
            onUpdateModelPreference={setModelPreference}
            detectorMode={detection.detectorMode}
            exportFormat={exportFormat}
            onUpdateExportFormat={setExportFormat}
            onUpdateCardDatabase={handleUpdateCardDatabase}
            onUpdatePriceData={handleImportPriceSnapshot}
            onClearPriceCache={priceSyncMeta ? handleClearPriceCache : null}
            maintenanceBusy={priceSyncBusy || cardDatabaseBusy || appUpdateBusy}
            appUpdateState={appUpdateState}
            onCheckAppUpdate={handleCheckAppUpdate}
            onInstallAppUpdate={handleInstallAppUpdate}
            cardDatabaseLabel={cardDatabaseSourceLabel}
            cardDatabaseUpdatedAt={cardDatabaseUpdatedAt}
            cardDatabaseSetCoverage={cardDatabaseSetCoverage}
            priceCacheLabel={priceSyncMeta?.requiresRefresh ? 'Refresh prices to apply corrected card matching' : priceSyncMeta
              ? `${pricedCards}/${matcher.cards.length} database cards priced · FX ${priceExchangeRateDate}${priceSyncMeta.sourceHint ? ` · ${priceSyncMeta.sourceHint}` : ''}`
              : `${PRICE_SOURCE_LABEL} not imported yet`}
            priceCacheUpdatedAt={priceSyncMeta?.updatedAt || null}
            priceSourceDate={priceSyncMeta?.sourceNewestDate || null}
            storageInfo={runtimeInfo?.storage || null}
            onOpenStorageFolder={async (folder) => {
              try { await invokeDesktopCommand('open_storage_folder', { folder }); }
              catch (error) { showNotification(String(error?.message || error), 'error'); }
            }}
            priceCurrency={priceCurrency}
            priceExchangeRates={priceExchangeRates}
            priceExchangeRateDate={priceExchangeRateDate}
            priceExchangeRateFallback={priceExchangeRateFallback}
            onUpdatePriceCurrency={setPriceCurrency}
            cameraProfile={cameraProfile}
            onUpdateCameraProfile={(profile) => setCameraProfiles((previous) => ({ ...previous, [cameraProfileKey]: normalizeCameraProfile(profile) }))}
            cameraSettings={camera.settings}
            cameraDevices={cameraDevices}
            cameraDeviceId={cameraDeviceId}
            onUpdateCameraDeviceId={setCameraDeviceId}
            onRefreshCameraDevices={refreshCameraDevices}
            runtimeLabel={runtimeInfo ? `Desktop shell (${runtimeInfo.platform}/${runtimeInfo.arch})` : (isDesktopRuntime() ? 'Desktop shell' : 'Browser build')}
          />
        )}
      </div>

      {/* Bottom navigation */}
      <BottomTabBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        scannedCount={scannedCards.reduce((sum, c) => sum + c.quantity, 0)}
      />

      {scanAddAnimation && (
        <ScanAddAnimation
          key={scanAddAnimation.key}
          cardData={scanAddAnimation.cardData}
          priceRecord={scanAddAnimation.priceRecord}
          priceCurrency={priceCurrency}
          priceExchangeRates={priceExchangeRates}
        />
      )}

      {/* Toast */}
      <ToastNotification notification={notification} />

      {updateTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-rift-950/80 px-6 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-3xl border border-gold-400/20 bg-rift-900/95 p-5 shadow-2xl shadow-black/30">
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 animate-spin rounded-full border-4 border-gold-400/20 border-t-gold-400" />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-gold-300">
                  {updateTask.title}
                </div>
                <div className="mt-1 text-xs leading-relaxed text-rift-300">
                  {updateTask.detail}
                </div>
              </div>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-rift-700">
              <div
                className="h-full rounded-full bg-gradient-to-r from-gold-500 to-gold-400 transition-all duration-300"
                style={{ width: `${Math.round(updateTask.progress * 100)}%` }}
              />
            </div>
            <div className="mt-2 text-right text-[10px] text-rift-500">
              {Math.round(updateTask.progress * 100)}%
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
