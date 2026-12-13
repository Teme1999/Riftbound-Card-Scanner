import { CONDITIONS, LANGUAGES } from '../data/sampleCards.js';
import { resolveCardData } from './cardData.js';
import { getCardVariantKey, restoreCardEntries } from './collection.js';
import { EXPORT_FORMATS } from './csvExporter.js';
import { PRICE_CURRENCY_OPTIONS } from './priceFormat.js';
import { DEFAULT_SCAN_SOUND } from './scanSound.js';

const FORMAT = 'riftbound-scanner-library';
const VERSION = 1;
export const MAX_BACKUP_BYTES = 32 * 1024 * 1024;
const MAX_ROWS = 100_000;
const MAX_RECENT = 12;

function check(valid, field) {
  if (!valid) throw new Error('Invalid Riftbound library data (' + field + ').');
}

const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,159}$/i.test(value);
const label = value => typeof value === 'string' && value.length <= 512 && !/[\u0000-\u001f]/.test(value);
const fraction = value => Number.isFinite(value) && value >= 0 && value <= 1;
const timestamp = value => Number.isSafeInteger(value) && value >= 0;

function readTraits({ condition = 'Near Mint', language = 'English', foil = false }) {
  check(CONDITIONS.some(item => item.value === condition), 'condition');
  check(LANGUAGES.some(item => item.value === language), 'language');
  check(typeof foil === 'boolean', 'foil');
  return { condition, language, foil };
}

function readPreferences(value = {}) {
  check(record(value), 'preferences');
  const { batchDefaults = {}, exportFormat = EXPORT_FORMATS.CARDNEXUS, scanSetFilter = [],
    priceCurrency = 'EUR', scanSound = DEFAULT_SCAN_SOUND, scanOverlayEnabled = true } = value;
  check(record(batchDefaults), 'batch defaults');
  check(Object.values(EXPORT_FORMATS).includes(exportFormat), 'export format');
  check(Array.isArray(scanSetFilter) && scanSetFilter.length <= 512 && scanSetFilter.every(identifier), 'set filter');
  check(PRICE_CURRENCY_OPTIONS.some(item => item.value === priceCurrency), 'price currency');
  check(record(scanSound) && typeof scanSound.enabled === 'boolean' && fraction(scanSound.volume), 'scan sound');
  check(typeof scanOverlayEnabled === 'boolean', 'scan overlay');
  return {
    batchDefaults: readTraits(batchDefaults), exportFormat, priceCurrency, scanOverlayEnabled,
    scanSetFilter: [...new Set(scanSetFilter.map(code => code.toUpperCase()).filter(code => code !== 'ALL'))],
    scanSound: { enabled: scanSound.enabled, volume: scanSound.volume },
  };
}

function readCard(card, portable, knownCards) {
  check(record(card) && identifier(card.id), 'card ID');
  // An import cannot override a local printing's metadata or its image source.
  const known = knownCards?.get(card.id);
  if (known) return resolveCardData(known);
  check(label(card.name) && card.name.trim(), 'card name');
  for (const key of ['code', 'set', 'setName', 'domain', 'rarity', 'type', 'illustrator']) {
    check(card[key] == null || label(card[key]), key);
  }
  for (const key of ['number', 'collectorNumber', 'energy', 'might']) {
    check(card[key] == null || label(card[key]) || Number.isFinite(card[key]), key);
  }
  for (const key of ['tags', 'domains']) {
    const list = card[key];
    check(list == null || (Array.isArray(list) && list.length <= 128 && list.every(label)), key);
  }
  const resolved = resolveCardData(card);
  resolved.collectorNumber = String(resolved.collectorNumber);
  if (portable) {
    // Unknown cards retain display and export metadata. HTML and filesystem
    // paths belong to the local database and never travel with the backup.
    delete resolved.imageUrl;
    delete resolved.text;
  } else {
    check(card.imageUrl == null || typeof card.imageUrl === 'string', 'card image');
    check(card.text == null || typeof card.text === 'string', 'card text');
  }
  return resolved;
}

function readRows(rows, portable, knownCards) {
  const ids = new Set();
  return restoreCardEntries(rows.map(row => {
    check(record(row), 'row');
    if (knownCards) {
      // Only local legacy rows can omit these fields. A truncated versioned
      // backup must not silently change a stack to one copy or another finish.
      check(['quantity', 'condition', 'language', 'foil', 'promo', 'scanTimestamp'].every(key => Object.hasOwn(row, key)), 'incomplete row');
    }
    const { entryId, quantity = 1, promo = false, scanTimestamp } = row;
    // Legacy profiles predate stable row IDs. Versioned backups include them.
    if (knownCards || entryId !== undefined) {
      check(identifier(entryId) && !ids.has(entryId), 'missing or duplicate row ID');
      ids.add(entryId);
    }
    check(Number.isSafeInteger(quantity) && quantity > 0, 'quantity');
    check(typeof promo === 'boolean', 'promo');
    check(scanTimestamp === undefined || timestamp(scanTimestamp), 'scan time');
    const entry = {
      entryId, quantity, promo, scanTimestamp, ...readTraits(row),
      cardData: readCard(row.cardData, portable, knownCards),
    };
    if (row.manualAdded !== undefined) {
      check(typeof row.manualAdded === 'boolean', 'manual entry');
      entry.manualAdded = row.manualAdded;
    }
    for (const key of ['confidence', 'similarity']) {
      if (row[key] == null) continue;
      check(fraction(row[key]), key);
      entry[key] = row[key];
    }
    return entry;
  }));
}

function readLibrary(data, portable, knownCards) {
  check(record(data) && Array.isArray(data.scannedCards) && Array.isArray(data.pendingCards), 'collection and pending lists');
  if (portable) check(data.scannedCards.length + data.pendingCards.length <= MAX_ROWS, 'too many rows');
  if (knownCards) check(Array.isArray(data.recentPendingScanEvents), 'missing recent scans');
  const scannedCards = readRows(data.scannedCards, portable, knownCards);
  const pendingCards = readRows(data.pendingCards, portable, knownCards);
  const { recentPendingScanEvents: events = [] } = data;
  check(Array.isArray(events) && events.length <= MAX_RECENT, 'recent scans');
  const recentPendingScanEvents = [];
  for (const event of events) {
    check(record(event) && (identifier(event.entryId) || identifier(event.cardId)), 'recent scan ID');
    check(event.entryId === undefined || identifier(event.entryId), 'recent row ID');
    check(event.cardId === undefined || identifier(event.cardId), 'recent card ID');
    check(event.variantKey === undefined || label(event.variantKey), 'recent variant');
    check(event.scanTimestamp === undefined || timestamp(event.scanTimestamp), 'recent scan time');
    // Older versions linked recents by variant or card alone. A later edit
    // may leave an orphan event. Never use it to create a pending row.
    const row = pendingCards.find(entry => event.entryId ? event.entryId === entry.entryId
      : event.variantKey ? event.variantKey === getCardVariantKey(entry) : event.cardId === entry.cardData.id);
    if (!row) continue;
    recentPendingScanEvents.push({
      entryId: row.entryId, cardId: row.cardData.id, variantKey: getCardVariantKey(row),
      scanTimestamp: event.scanTimestamp ?? row.scanTimestamp,
    });
  }
  return { scannedCards, pendingCards, recentPendingScanEvents };
}

// For existing local profiles only. Imported files must go through decodeBackup.
export function normalizeLibrary(data) {
  return readLibrary(data, false);
}

function checkSize(text) {
  const valid = typeof text === 'string' && text.length <= MAX_BACKUP_BYTES &&
    (text.length <= MAX_BACKUP_BYTES / 3 || new TextEncoder().encode(text).length <= MAX_BACKUP_BYTES);
  if (!valid) throw new Error('Backup must be a JSON text file no larger than 32 MiB.');
}

export function encodeBackup(data, preferences) {
  const text = JSON.stringify({
    format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
    data: readLibrary(data, true), preferences: readPreferences(preferences),
  });
  checkSize(text);
  return text;
}

export function decodeBackup(text, cards = []) {
  checkSize(text);
  let backup;
  try { backup = JSON.parse(text); }
  catch { throw new Error('The selected file is not valid JSON.'); }
  if (backup?.format !== FORMAT || backup.version !== VERSION) throw new Error('Unsupported Riftbound backup format or version.');
  check(record(backup.preferences), 'preferences');
  const knownCards = new Map(cards.map(card => [card.id, card]));
  return { data: readLibrary(backup.data, true, knownCards), preferences: readPreferences(backup.preferences) };
}
