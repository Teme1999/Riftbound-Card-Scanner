import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeBackup, encodeBackup, MAX_BACKUP_BYTES, normalizeLibrary } from '../src/lib/libraryBackup.js';
import { createCardEntry, getCardVariantKey, matchesPendingScan } from '../src/lib/collection.js';
import { resolveCardData } from '../src/lib/cardData.js';

const card = { id: 'rad-001', name: 'Sample', set: 'RAD', code: 'RAD-001/167', number: 1,
  imageUrl: 'C:\\Users\\Alice\\cards\\rad-001.webp', text: '<p>Local HTML</p>', rarity: 'common',
  domains: ['body'], tags: ['Dragon'], illustrator: 'A. Artist', energy: 2, might: 0 };
const standard = createCardEntry({ entryId: 'original', cardData: resolveCardData(card), scanTimestamp: 123,
  quantity: 5, condition: 'Damaged', language: 'Chinese', confidence: 0.9, similarity: 0.95 });
const foil = createCardEntry({ ...standard, entryId: 'pending', foil: true, promo: true, manualAdded: true });
const data = {
  scannedCards: [standard], pendingCards: [foil],
  recentPendingScanEvents: [{ entryId: foil.entryId, cardId: card.id, variantKey: getCardVariantKey(foil), scanTimestamp: 456 }],
};
const preferences = {
  batchDefaults: { condition: 'Lightly Played', language: 'Chinese', foil: true },
  exportFormat: 'piltover', scanSetFilter: ['RAD', 'OGN'], priceCurrency: 'JPY',
  scanSound: { enabled: false, volume: 0 }, scanOverlayEnabled: false,
};

test('portable backup restores row identities, variants, recent links and preferences using local cards', () => {
  const text = encodeBackup(data, preferences);
  assert.deepEqual(decodeBackup(text, [card]), { data, preferences });
  const local = { ...card, imageUrl: 'D:\\cards\\rad-001.webp', name: 'New local title', f: [1, 2, 3] };
  const imported = decodeBackup(text, [local]).data;
  assert.deepEqual(imported.scannedCards[0].cardData, resolveCardData(local));
  assert.equal(matchesPendingScan(imported.recentPendingScanEvents[0], imported.pendingCards[0]), true);
  assert.equal(matchesPendingScan(imported.recentPendingScanEvents[0], imported.scannedCards[0]), false);
  assert.equal(data.scannedCards[0].cardData.imageUrl, card.imageUrl);
});

test('portable backups exclude device data, paths, HTML and arbitrary fields even for unknown printings', () => {
  const text = encodeBackup({
    ...data, scannedCards: [{ ...standard, debugImage: 'private', cardData: { ...card, featureStats: 'private' } }],
  }, { ...preferences, cameraDeviceId: 'private', scannerDebug: true });
  assert.doesNotMatch(text, /private|Alice|imageUrl|HTML|featureStats|scannerDebug|cameraDeviceId/);
  const altered = JSON.parse(text);
  Object.assign(altered.data.scannedCards[0].cardData, { imageUrl: 'file:///foreign', text: '<b>foreign</b>', f: [1] });
  altered.data.scannedCards[0].unrelated = 'foreign';
  altered.preferences.cameraDeviceId = 'foreign';
  const restored = decodeBackup(JSON.stringify(altered));
  const unknown = restored.data.scannedCards[0].cardData;
  assert.equal(unknown.id, card.id);
  assert.equal(unknown.collectorNumber, '001');
  assert.deepEqual(unknown.tags, card.tags);
  assert.equal(unknown.might, 0);
  assert.equal(unknown.imageUrl, undefined);
  assert.equal(unknown.text, undefined);
  assert.equal(unknown.f, undefined);
  assert.doesNotMatch(JSON.stringify(restored), /foreign/);
  assert.deepEqual(restored.preferences, preferences);
});

test('local migration preserves cached paths, generates stable IDs and links legacy events to the right printing', () => {
  const legacy = { cardData: card, quantity: 2 };
  const local = normalizeLibrary({
    scannedCards: [legacy], pendingCards: [legacy, { ...legacy, foil: true, promo: true, language: 'Chinese', condition: 'Damaged' }],
    recentPendingScanEvents: [
      { cardId: card.id, scanTimestamp: 1 },
      { cardId: card.id, variantKey: getCardVariantKey(foil), scanTimestamp: 2 },
      { cardId: 'deleted', scanTimestamp: 3 },
    ],
  });
  assert.equal(local.scannedCards[0].cardData.imageUrl, card.imageUrl);
  assert.equal(local.scannedCards[0].cardData.text, card.text);
  assert.equal(local.scannedCards[0].quantity, 2);
  assert.notEqual(local.pendingCards[0].entryId, local.pendingCards[1].entryId);
  assert.deepEqual(local.recentPendingScanEvents.map(event => event.entryId), local.pendingCards.map(row => row.entryId));
  assert.deepEqual(normalizeLibrary(JSON.parse(JSON.stringify(local))), local);
  assert.deepEqual(normalizeLibrary({ scannedCards: [], pendingCards: [] }).recentPendingScanEvents, []);
  assert.equal(legacy.entryId, undefined);
});

test('malformed legacy storage is rejected instead of silently resetting user data', () => {
  for (const invalid of [null, {}, { ...data, scannedCards: {} }, { ...data, pendingCards: null },
    { ...data, recentPendingScanEvents: [null] }, { ...data, scannedCards: [null] },
    { ...data, scannedCards: [standard, standard] }, { ...data, pendingCards: [{ cardData: {} }] },
    { ...data, pendingCards: [{ ...foil, quantity: -1 }] }]) {
    assert.throws(() => normalizeLibrary(invalid), /Invalid Riftbound library/);
  }
});

test('backup parser rejects oversized files, malformed JSON, unknown schemas, broken rows and invalid preferences', () => {
  assert.throws(() => decodeBackup('x'.repeat(MAX_BACKUP_BYTES + 1)), /32 MiB/);
  assert.throws(() => decodeBackup('{'), /valid JSON/);
  const text = encodeBackup(data, preferences);
  for (const mutate of [
    b => { b.version++; },
    b => { b.format = 'unrelated'; },
    b => { delete b.data.pendingCards; },
    b => { delete b.data.scannedCards[0].entryId; },
    b => { delete b.data.scannedCards[0].quantity; },
    b => { delete b.data.recentPendingScanEvents; },
    b => { b.data.scannedCards[0].cardData.id = '../other'; },
    b => { b.data.scannedCards[0].cardData.domains = 'fury'; },
    b => { b.data.scannedCards[0].cardData.tags = [{}]; },
    b => { b.data.scannedCards[0].foil = 'false'; },
    b => { b.data.scannedCards[0].similarity = 2; },
    b => { b.data.recentPendingScanEvents = Array(13).fill({ cardId: card.id }); },
    b => { b.preferences.exportFormat = 'unknown'; },
    b => { b.preferences.scanSetFilter = ['bad/path']; },
    b => { b.preferences.scanSound.volume = 1.1; },
    b => { b.preferences.priceCurrency = 'XYZ'; },
    b => { b.preferences.batchDefaults.language = 'invalid'; },
    b => { b.preferences.scanOverlayEnabled = 1; },
    ...[0, 1.5, '2', null, Number.MAX_SAFE_INTEGER + 1].map(q => b => { b.data.scannedCards[0].quantity = q; }),
  ]) {
    const changed = JSON.parse(text);
    mutate(changed);
    assert.throws(() => decodeBackup(JSON.stringify(changed)), /Invalid Riftbound library|Unsupported Riftbound backup/);
  }
});
