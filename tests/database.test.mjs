import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createRuntime } from './helpers/runtime.mjs';

const features = (size = 16) => Array.from({ length: size * size * 3 }, (_, i) => (i % 7) / 7);
const card = (id, extra = {}) => ({
  id, name: id, set: id.split('-')[0].toUpperCase(), code: id.toUpperCase(), f: features(), ...extra,
});
function fixture(local, bundled, { fetchError, saveError } = {}) {
  const saved = [];
  const runtime = createRuntime({
    mocks: { 'src/lib/indexedDB.js': {
      loadMatcherDatabase: async () => local && ({ database: local, updatedAt: 'old' }),
      saveMatcherDatabase: async (database) => {
        if (saveError) throw new Error('Storage full');
        saved.push(database);
        return { updatedAt: 'new' };
      },
    } },
    globals: { fetch: async () => {
      if (fetchError) throw new Error('Offline');
      return { ok: true, json: async () => bundled };
    }, console: { ...console, warn() {} } },
  });
  const { default: Matcher, mergeCardDatabases } = runtime.load('src/lib/cardMatcher.js');
  return { matcher: new Matcher(), saved, mergeCardDatabases };
}

test('a bundled update supplements later reveals inside an already imported set', async () => {
  const { matcher, saved } = fixture(
    { gridSize: 16, cards: [card('rad-001', { imageUrl: 'C:/cards/local.webp', name: 'Local' })] },
    { gridSize: 16, cards: [card('rad-001', { name: 'Old bundle' }), card('rad-219'), card('ven-001')] },
  );
  await matcher.initialize();
  assert.deepEqual(Array.from(matcher.cards, (c) => c.id), ['rad-001', 'rad-219', 'ven-001']);
  assert.equal(matcher.cards[0].imageUrl, 'C:/cards/local.webp');
  assert.equal(matcher.cards[0].name, 'Local');
  assert.equal(matcher.databaseUpdatedAt, 'new');
  assert.equal(saved.length, 1);
  assert.equal(matcher.revision, 1);
});

test('a replaced bundled WebP refreshes its previous gallery features once and preserves local metadata', async () => {
  const local = { gridSize: 16, cards: [
    card('rad-001', { name: 'Local name', imageUrl: 'https://images.example/old.webp' }),
    card('rad-002', { imageUrl: 'C:/cards/local.webp' }),
  ] };
  const bundle = { gridSize: 16, cards: local.cards.map(({ id }) =>
    card(id, { imageUrl: 'https://images.example/new.webp', f: features().fill(0.5) })) };
  const { matcher, saved } = fixture(local, bundle);
  await matcher.initialize();
  assert.equal(matcher.cards[0].f[0], 0.5);
  assert.equal(matcher.cards[0].name, 'Local name');
  assert.equal(matcher.cards[1].imageUrl, 'C:/cards/local.webp');
  assert.equal(matcher.cards[1].f[0], 0);
  assert.equal(saved.length, 1);
  const reopened = fixture(saved[0], bundle);
  await reopened.matcher.initialize();
  assert.equal(reopened.saved.length, 0);
});

test('a current local database is not rewritten at every startup', async () => {
  const db = { gridSize: 16, cards: [card('rad-001')] };
  const { matcher, saved } = fixture(db, db);
  await matcher.initialize();
  assert.equal(saved.length, 0);
  assert.equal(matcher.databaseUpdatedAt, 'old');
});

test('incompatible feature grids are not mixed', async () => {
  const { matcher, saved } = fixture({ gridSize: 8, cards: [card('ogn-001', { f: features(8) })] }, { gridSize: 16, cards: [card('rad-001')] });
  await matcher.initialize();
  assert.equal(matcher.gridSize, 8);
  assert.equal(matcher.cards.length, 1);
  assert.equal(saved.length, 0);
});

test('missing bundled data retains the usable local database', async () => {
  const { matcher } = fixture({ gridSize: 16, cards: [card('rad-001')] }, null, { fetchError: true });
  await matcher.initialize();
  assert.equal(matcher.ready, true);
  assert.equal(matcher.cards[0].id, 'rad-001');
});

test('storage failure still makes new bundled cards available for this session', async () => {
  const { matcher } = fixture({ gridSize: 16, cards: [card('rad-001')] }, { gridSize: 16, cards: [card('rad-002')] }, { saveError: true });
  await matcher.initialize();
  assert.equal(matcher.ready, true);
  assert.deepEqual(Array.from(matcher.cards, c => c.id), ['rad-001', 'rad-002']);
  assert.equal(matcher.databaseUpdatedAt, 'old');
});

test('a new installation uses the bundled database without a local import', async () => {
  const { matcher, saved } = fixture(null, { gridSize: 16, cards: [card('rad-001')] });
  await matcher.initialize();
  assert.equal(matcher.cards[0].id, 'rad-001');
  assert.equal(matcher.databaseSource, 'bundled');
  assert.equal(saved.length, 0);
});

test('an unreadable local payload falls back to bundled cards', async () => {
  const { matcher } = fixture({ gridSize: 16, cards: {} }, { gridSize: 16, cards: [card('rad-001')] });
  await matcher.initialize();
  assert.equal(matcher.cards[0].id, 'rad-001');
  assert.equal(matcher.databaseSource, 'bundled');
});

test('invalid imports leave both the saved and active database unchanged', async () => {
  const good = card('rad-001');
  const { matcher, saved } = fixture(null, { gridSize: 16, cards: [good] });
  await matcher.initialize();
  const original = matcher.cards;
  for (const invalid of [
    { gridSize: 16.5, cards: [good] },
    { gridSize: 16, cards: [] },
    { gridSize: 16, cards: [good, good] },
    ...[null, card(''), card('../outside'), card('a'.repeat(161)), { ...good, name: ' ' }, { ...good, set: null },
      { ...good, code: 123 }, { ...good, f: features(8) }, { ...good, f: { length: 768 } },
      ...[null, '0', NaN, Infinity, -0.01, 1.01].map(value => ({ ...good, f: [value, ...good.f.slice(1)] })),
    ].map(bad => ({ gridSize: 16, cards: [bad] })),
  ]) {
    await assert.rejects(matcher.setDatabase(invalid), /Invalid|Wrong feature/);
  }
  assert.equal(matcher.cards, original);
  assert.equal(matcher.revision, 1);
  assert.equal(saved.length, 0);
});

test('malformed local vectors fall back to the bundle and bad bundles cannot replace usable local cards', async () => {
  const good = { gridSize: 16, cards: [card('rad-001')] };
  const bad = { gridSize: 16, cards: [card('rad-002', { f: features(8) })] };
  for (const [local, bundled, source] of [[bad, good, 'bundled'], [good, bad, 'local']]) {
    const { matcher, saved } = fixture(local, bundled);
    await matcher.initialize();
    assert.equal(matcher.databaseSource, source);
    assert.deepEqual(Array.from(matcher.cards, c => c.id), ['rad-001']);
    assert.equal(saved.length, 0);
  }
  const { matcher } = fixture(bad, bad);
  await assert.rejects(matcher.initialize(), /card-hashes.json/);
  assert.equal(matcher.ready, false);
});

test('desktop updates report only file-backed references for repair', async () => {
  const { matcher } = fixture(null, { gridSize: 16, cards: [
    card('rad-001', { imageUrl: 'https://example.test/one.webp' }),
    card('rad-002', { imageUrl: '/cards/rad-002.webp' }),
    card('rad-003', { imageUrl: 'C:\\cards\\rad-003.webp' }),
    card('rad-004', { imageUrl: 'C:/cards/rad-004.webp' }),
    card('rad-005'),
  ] });
  await matcher.initialize();
  const request = matcher.getUpdateRequest();
  assert.deepEqual(Array.from(request.existingCardIds), ['rad-001', 'rad-002', 'rad-003', 'rad-004', 'rad-005']);
  assert.deepEqual(Array.from(request.cachedCardIds), ['rad-003', 'rad-004']);
  assert.equal(request.gridSize, 16);
});

test('empty updates skip the write and incompatible updates cannot silently replace the grid', async () => {
  const { matcher, saved, mergeCardDatabases } = fixture(null, { gridSize: 16, cards: [card('rad-001')] });
  await matcher.initialize();
  assert.equal(mergeCardDatabases(matcher, { gridSize: 16, cards: [], skippedCards: 2 }), null);
  assert.throws(() => mergeCardDatabases(matcher, { gridSize: 8, cards: [] }), /incompatible/);
  assert.throws(() => mergeCardDatabases(matcher, { gridSize: 8, cards: [card('old', { f: features(8) })] }), /incompatible/);
  assert.throws(() => mergeCardDatabases(matcher, { gridSize: 16, cards: [card('dup'), card('dup')] }), /duplicate/);
  assert.equal(matcher.gridSize, 16);
  assert.equal(matcher.revision, 1);
  assert.equal(saved.length, 0);
});

test('desktop repair preserves metadata and only persists the feature vector, not derived descriptors', async () => {
  const local = { gridSize: 16, cards: [
    card('rad-001', { name: 'Local name', featureStats: {}, localArtwork: [0], broadArtwork: [0] }),
  ] };
  const { matcher, saved, mergeCardDatabases } = fixture(local, { gridSize: 16, cards: [card('rad-002')] });
  await matcher.initialize();
  const replacement = card('rad-001', { imageUrl: 'C:/cards/rad-001.webp', f: features().reverse() });
  await matcher.setDatabase(mergeCardDatabases(matcher, { gridSize: 16, cards: [replacement, card('rad-003')] }));
  assert.equal(saved.length, 2);
  for (const snapshot of saved) {
    for (const row of snapshot.cards) {
      assert.ok(row.f instanceof Float32Array);
      for (const field of ['featureStats', 'localArtwork', 'broadArtwork']) assert.equal(Object.hasOwn(row, field), false);
    }
  }
  const repaired = matcher.cards[0];
  assert.equal(matcher.cards.length, 3);
  assert.equal(repaired.name, 'Local name');
  assert.equal(repaired.imageUrl, replacement.imageUrl);
  assert.deepEqual(repaired.f, new Float32Array(replacement.f));
  assert.ok(repaired.featureStats && repaired.localArtwork && repaired.broadArtwork);
});

test('parallel matcher and price reads share the open and can retry a failed connection', async () => {
  const factory = new IDBFactory();
  let attempts = 0;
  const indexedDB = { open(...args) {
    if (++attempts === 1) throw new Error('Storage unavailable');
    return factory.open(...args);
  } };
  const db = createRuntime({ globals: { indexedDB } }).load('src/lib/indexedDB.js');
  const readAll = () => Promise.all([db.loadMatcherDatabase(), db.getPriceRecords(), db.loadPriceSyncMeta()]);
  await assert.rejects(readAll(), /Storage unavailable/);
  assert.equal(attempts, 1);
  assert.deepEqual(await readAll(), [null, [], null]);
  assert.deepEqual(await readAll(), [null, [], null]);
  assert.equal(attempts, 2);
});

test('price cache clearing rolls back on abort and never touches the matcher snapshot', async () => {
  const db = createRuntime({ globals: { indexedDB: new IDBFactory() } }).load('src/lib/indexedDB.js');
  await db.saveMatcherDatabase({ gridSize: 16, cards: [card('rad-001', { f: new Float32Array(features()) })] });
  const matcher = await db.loadMatcherDatabase();
  const prices = [{ cardId: 'rad-001', marketPrice: 1.25 }, { cardId: 'rad-002', marketPrice: 2 }];
  await db.replacePriceSnapshot(prices, { source: 'test' });
  const meta = await db.loadPriceSyncMeta();
  const clear = IDBObjectStore.prototype.clear;
  try {
    IDBObjectStore.prototype.clear = function() {
      const request = clear.call(this);
      if (this.name === 'price_sync_meta') request.onsuccess = () => this.transaction.abort();
      return request;
    };
    await assert.rejects(db.clearPriceCache(), /aborted/);
  } finally { IDBObjectStore.prototype.clear = clear; }
  assert.deepEqual(await db.getPriceRecords(), prices);
  assert.deepEqual(await db.loadPriceSyncMeta(), meta);
  assert.deepEqual(await db.loadMatcherDatabase(), matcher);
  await db.clearPriceCache();
  assert.deepEqual(await db.getPriceRecords(), []);
  assert.equal(await db.loadPriceSyncMeta(), null);
  assert.deepEqual(await db.loadMatcherDatabase(), matcher);
});
