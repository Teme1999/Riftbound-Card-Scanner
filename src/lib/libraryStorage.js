import { normalizeLibrary } from './libraryBackup.js';
import { createEntryId } from './collection.js';

const LEGACY_KEYS = {
  scannedCards: 'riftbound_scanned_cards',
  pendingCards: 'riftbound_pending_cards',
  recentPendingScanEvents: 'riftbound_recent_pending_scan_events',
};
const FIELDS = Object.keys(LEGACY_KEYS);
const MIGRATED = 'riftbound_library_migrated_v1';
const STORE = 'library';

export function legacyValues(storage) {
  return Object.fromEntries(FIELDS.map(field => [field, storage.getItem(LEGACY_KEYS[field])]));
}

export function readLegacy(storage) {
  const values = legacyValues(storage);
  for (const field of FIELDS) {
    try {
      values[field] = values[field] === null ? [] : JSON.parse(values[field]);
    } catch {
      throw new Error('Unreadable saved data in ' + LEGACY_KEYS[field] + '. Original data retained.');
    }
  }
  // Some older exports contain bare card metadata or copied row identifiers.
  // Never combine them by card id: two rows may have different finishes.
  for (const field of ['pendingCards', 'scannedCards']) {
    if (!Array.isArray(values[field])) continue;
    const ids = new Set();
    values[field] = values[field].map(value => {
      let row = value?.id && !value.cardData ? { ...value, cardData: value } : value;
      if (row?.entryId && ids.has(row.entryId)) row = { ...row, entryId: createEntryId() };
      if (row?.entryId) ids.add(row.entryId);
      return row;
    });
  }
  return normalizeLibrary(values);
}

function connect(factory) {
  return new Promise((resolve, reject) => {
    const request = factory.open('riftbound-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Close other scanner windows and try again.'));
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}

// Read the revision inside the same transaction as the writes. A second window
// may have committed since this session loaded. Never overwrite its changes.
function transaction(db, mode, action) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode, { durability: 'strict' });
    const store = tx.objectStore(STORE);
    let result, failure;
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(failure || tx.error || new Error('Card storage interrupted.'));
    const request = store.get('revision');
    request.onsuccess = () => {
      try {
        result = action(store, request.result);
      } catch (error) {
        failure = error;
        tx.abort();
      }
    };
  });
}

async function readDatabase(db) {
  const { revision, requests } = await transaction(db, 'readonly', (store, revision) => ({
    revision, requests: FIELDS.map(field => store.get(field)),
  }));
  const values = requests.map(request => request.result);
  if (revision === undefined && values.every(value => value === undefined)) return null;
  if (!Number.isSafeInteger(revision) || revision < 1 || values.some(value => !Array.isArray(value))) {
    throw new Error('Incomplete collection. Your saved data has been left untouched.');
  }
  return { revision, data: normalizeLibrary(Object.fromEntries(FIELDS.map((field, i) => [field, values[i]]))) };
}

export function commitLibrary(db, expected, before, after) {
  return transaction(db, 'readwrite', (store, revision) => {
    if (revision !== expected) throw new Error('Collection changed in another window. Back up these changes and reopen the app.');
    for (const field of FIELDS) {
      if (before?.[field] !== after[field]) store.put(after[field], field);
    }
    const next = (revision ?? 0) + 1;
    store.put(next, 'revision');
    return next;
  });
}

// Serialize writes, including rapid successive scans. Expose only committed
// rows to the screen. On abort retain the exact draft for retry or download.
export function createLibrarySession(initial, persist, validate) {
  let committed = initial, draft = initial;
  let running, failed;
  const queue = [];
  async function drain() {
    while (queue.length) {
      const { next, onSaved, onFailure } = queue[0];
      try {
        await persist(committed, next);
      } catch (error) {
        failed = error;
        onFailure(error);
        return;
      }
      const previous = committed;
      committed = next;
      queue.shift();
      try { onSaved(next, previous); }
      catch (error) { console.error('[Library] Post-save notification failed', error); }
    }
  }
  function start() {
    if (!running && queue.length && !failed) {
      running = drain().finally(() => { running = null; start(); });
    }
  }
  return {
    get current() { return committed; },
    get draft() { return draft; },
    get dirty() { return queue.length > 0; },
    change(transform, onSaved, onFailure) {
      if (failed) return false;
      const next = transform(draft);
      if (next === draft) return false;
      validate?.(draft, next);
      queue.push({ next, onSaved, onFailure });
      draft = next;
      start();
      return true;
    },
    retry() {
      failed = null;
      start();
    },
    async flush() {
      while (running) await running;
      if (failed) throw failed;
    },
  };
}

// Validate newly created or edited rows against the same schema used at next
// launch. Never traverse the collection for a pending-only update.
function validateChanges(previous, next) {
  const changedRows = field => {
    if (previous[field] === next[field]) return [];
    const ids = new Set();
    const unchanged = new Set(previous[field]);
    return next[field].filter(row => {
      if (!row.entryId || ids.has(row.entryId)) throw new Error('Invalid row identity.');
      ids.add(row.entryId);
      return !unchanged.has(row);
    });
  };
  normalizeLibrary({
    scannedCards: changedRows('scannedCards'),
    pendingCards: changedRows('pendingCards'),
    recentPendingScanEvents: next.recentPendingScanEvents,
  });
}

export async function openLibrary(factory = indexedDB, storage = localStorage, recovery = null) {
  const db = await connect(factory);
  try {
    let saved = await readDatabase(db);
    if (!saved) {
      if (!recovery && storage.getItem(MIGRATED)) throw new Error('Collection is missing. Automatic import of an outdated copy was blocked.');
      const legacy = recovery ? normalizeLibrary(recovery) : readLegacy(storage);
      await commitLibrary(db, undefined, null, legacy);
      saved = await readDatabase(db);
    }
    // Leave the original keys untouched, including if migration fails. A full
    // localStorage must not prevent use of the successfully verified database.
    try { storage.setItem(MIGRATED, '1'); } catch (error) { console.warn('[Library] Migration marker unavailable', error); }
    let revision = saved.revision;
    return createLibrarySession(saved.data, async (before, after) => {
      revision = await commitLibrary(db, revision, before, after);
    }, validateChanges);
  } catch (error) {
    db.close();
    throw error;
  }
}

export function downloadJson(text, title = 'riftbound-backup') {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = title + '-' + new Date().toISOString().replaceAll(':', '-') + '.json';
  try { link.click(); }
  finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
}
