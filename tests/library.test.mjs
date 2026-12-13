import test from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { openLibrary, createLibrarySession } from '../src/lib/libraryStorage.js';
import { decodeBackup, encodeBackup } from '../src/lib/libraryBackup.js';
import { componentProps, createRuntime, button } from './helpers/runtime.mjs';

const cardData = { id: 'rad-001-167', name: 'Test card', set: 'RAD' };
const row = { cardData, quantity: 5, foil: true };
const originals = {
  riftbound_pending_cards: [row],
  riftbound_recent_pending_scan_events: [{ cardId: cardData.id, scanTimestamp: 12 }],
};
function storage(data = originals) {
  const values = new Map(Object.entries(data).map(([key, value]) => [key, JSON.stringify(value)]));
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
function fixture(library) {
  const runtime = createRuntime({ globals: { window: { location: { origin: 'http://localhost' }, confirm: () => true } } });
  const app = runtime.mount(runtime.load('src/App.jsx').default, [false]);
  const render = () => app.render({ library });
  const scan = () => componentProps(render(), 'ScanTab');
  return { render, scan };
}
const noop = () => {};

test('migration verifies the new copy, retains originals and never imports stale legacy data over a newer revision', async () => {
  const factory = new IDBFactory(), old = storage();
  const library = await openLibrary(factory, old);
  const id = library.current.pendingCards[0].entryId;
  assert.ok(id);
  assert.equal(library.current.recentPendingScanEvents[0].entryId, id);
  const { scan } = fixture(library);
  scan().onConfirmAllPending();
  assert.equal(library.dirty, true);
  assert.equal(scan().pendingCards.length, 1, 'a pending transaction is not yet a success');
  await library.flush();
  assert.equal(scan().pendingCards.length, 0);
  assert.equal(old.getItem('riftbound_pending_cards'), JSON.stringify([row]));
  const reopened = await openLibrary(factory, old);
  assert.deepEqual(reopened.current.scannedCards.map(entry => [entry.entryId, entry.quantity, entry.foil]), [[id, 5, true]]);
  assert.equal(reopened.current.pendingCards.length, 0);
  assert.equal(reopened.current.recentPendingScanEvents.length, 0);
});

test('missing database after migration and malformed legacy storage never silently open as empty', async () => {
  const old = storage(), factory = new IDBFactory();
  old.setItem('riftbound_pending_cards', '{broken');
  await assert.rejects(openLibrary(factory, old), /Unreadable/);
  assert.equal(old.getItem('riftbound_pending_cards'), '{broken');
  old.setItem('riftbound_pending_cards', JSON.stringify([row]));
  const library = await openLibrary(factory, old);
  const emptyFactory = new IDBFactory();
  await assert.rejects(openLibrary(emptyFactory, old), /missing/);
  const recovered = await openLibrary(emptyFactory, old, library.current);
  assert.equal(recovered.current.pendingCards[0].quantity, 5);
});

test('aborting after each individual write rolls back both lists, preserves unsaved backup and retries exactly once', async t => {
  for (const failAt of ['scannedCards', 'pendingCards', 'recentPendingScanEvents', 'revision']) {
    await t.test(failAt, async () => {
      const factory = new IDBFactory(), old = storage();
      const library = await openLibrary(factory, old);
      const { render, scan } = fixture(library);
      const put = IDBObjectStore.prototype.put;
      try {
        IDBObjectStore.prototype.put = function(value, key) {
          const request = put.call(this, value, key);
          if (key === failAt) request.onsuccess = () => this.transaction.abort();
          return request;
        };
        scan().onConfirmAllPending();
        await assert.rejects(library.flush(), /interrupted/);
      } finally { IDBObjectStore.prototype.put = put; }
      assert.equal(scan().pendingCards[0].quantity, 5);
      assert.equal(library.current.scannedCards.length, 0);
      assert.equal(componentProps(render(), 'ToastNotification').notification?.type === 'success', false);
      const saved = (await openLibrary(factory, old)).current;
      assert.deepEqual(saved, library.current);
      const backup = decodeBackup(encodeBackup(library.draft, {}));
      assert.equal(backup.data.scannedCards[0].quantity, 5);
      assert.equal(backup.data.pendingCards.length, 0);
      scan().onConfirmAllPending(); // blocked during error
      button(render(), 'Retry saving').onClick();
      library.retry();
      await library.flush();
      const reopened = (await openLibrary(factory, old)).current;
      assert.deepEqual(reopened.scannedCards.map(entry => entry.quantity), [5]);
      assert.equal(reopened.pendingCards.length, 0);
      assert.equal(reopened.recentPendingScanEvents.length, 0);
      assert.equal(library.dirty, false);
    });
  }
});

test('a stale window cannot overwrite another window or retry over its revision', async () => {
  const factory = new IDBFactory(), old = storage();
  const a = await openLibrary(factory, old), b = await openLibrary(factory, old);
  fixture(a).scan().onConfirmAllPending();
  await a.flush();
  fixture(b).scan().onClearPending();
  await assert.rejects(b.flush(), /another window/);
  b.retry();
  await assert.rejects(b.flush(), /another window/);
  assert.deepEqual((await openLibrary(factory, old)).current, structuredClone(a.current));
});

test('a rejected write blocks later work, keeps its exact draft and delivers callbacks only on committed retry', async () => {
  let fail = true;
  const events = [];
  const library = createLibrarySession({ count: 0 }, async () => {
    if (fail) throw new DOMException('No space', 'QuotaExceededError');
  });
  const add = value => library.change(prev => ({ count: prev.count + value }),
    next => events.push(next.count), error => events.push(error.name));
  add(2);
  add(3);
  await assert.rejects(library.flush(), /No space/);
  assert.deepEqual(events, ['QuotaExceededError']);
  assert.equal(library.draft.count, 5);
  assert.equal(library.current.count, 0);
  assert.equal(add(9), false);
  fail = false;
  library.retry();
  await library.flush();
  assert.deepEqual(events, ['QuotaExceededError', 2, 5]);
  assert.equal(library.current.count, 5);
  assert.equal(library.change(prev => prev, noop, noop), false);
});

test('selected pending operations affect only their ids and undo restores both lists even after a merge', async () => {
  const factory = new IDBFactory(), old = storage({
    ...originals, riftbound_pending_cards: [row, { ...row, foil: false }],
    riftbound_scanned_cards: [row],
  });
  const library = await openLibrary(factory, old);
  const { render, scan } = fixture(library);
  const before = library.current;
  const id = before.pendingCards[0].entryId;
  scan().onConfirmAllPending([id]);
  await library.flush();
  assert.equal(library.current.scannedCards[0].quantity, 10);
  assert.deepEqual(scan().pendingCards.map(item => item.foil), [false]);
  button(render(), 'Undo last move to collection').onClick();
  await library.flush();
  assert.deepEqual((await openLibrary(factory, old)).current, before);
  scan().onClearPending([id]);
  await library.flush();
  assert.deepEqual(scan().pendingCards.map(item => item.foil), [false]);
  assert.equal(library.current.scannedCards[0].quantity, 5);
});

test('rapid updates use the newest draft and clear cannot silently remove a scan still in flight', async () => {
  const library = await openLibrary(new IDBFactory(), storage());
  const { scan } = fixture(library);
  const old = scan(), id = old.pendingCards[0].entryId;
  old.onUpdatePendingCard(id, { quantityDelta: 1 });
  old.onUpdatePendingCard(id, { quantityDelta: 1 });
  old.onUpdatePendingCard(id, { condition: 'Damaged' });
  await library.flush();
  assert.equal(scan().pendingCards[0].quantity, 7);
  assert.equal(scan().pendingCards[0].condition, 'Damaged');
  const snapshot = scan();
  snapshot.onAddPendingCard({ ...cardData, id: 'rad-002-167' });
  snapshot.onClearPending();
  await library.flush();
  assert.deepEqual([...library.current.pendingCards].map(row => row.cardData.id), ['rad-002-167']);
});

test('a same-printing scan protects that pending row and its recent events during confirmation or removal', async () => {
  for (const confirm of [true, false]) {
    const factory = new IDBFactory(), old = storage({
      ...originals, riftbound_pending_cards: [row, { ...row, foil: false }],
    });
    const library = await openLibrary(factory, old);
    const { scan, render } = fixture(library);
    const snapshot = scan(), id = snapshot.pendingCards[0].entryId;
    snapshot.onAddPendingCard(cardData, { foil: true, quantity: 2 });
    snapshot.onUpdatePendingCard(id, { quantity: 1 });
    snapshot.onUpdatePendingCard(id, { cardData: { ...cardData, id: 'rad-002-167' } });
    snapshot.onAdjustPendingQuantity(id, -1);
    snapshot.onRemovePending(id);
    snapshot.onConfirmPending(id);
    if (confirm) snapshot.onConfirmAllPending();
    else snapshot.onClearPending();
    await library.flush();
    const saved = (await openLibrary(factory, old)).current;
    assert.deepEqual(saved.pendingCards.map(r => [r.entryId, r.cardData.id, r.quantity]), [[id, cardData.id, 7]]);
    assert.deepEqual(saved.recentPendingScanEvents.map(event => event.entryId), [id, id]);
    assert.deepEqual(saved.scannedCards.map(r => [r.foil, r.quantity]), confirm ? [[false, 5]] : []);
    assert.match(componentProps(render(), 'ToastNotification').notification.message, /kept pending/);
    // Reviewing the now-visible row allows normal edits and confirmation.
    scan().onUpdatePendingCard(id, { quantity: 8 });
    await library.flush();
    scan().onConfirmPending(id);
    await library.flush();
    assert.equal(library.current.scannedCards.at(-1).quantity, 8);
    assert.equal(library.current.pendingCards.length, 0);
    assert.equal(library.current.recentPendingScanEvents.length, 0);
  }
});

test('rapid manual edits compose, then a merged scan invalidates the old editor without losing the edits', async () => {
  const library = await openLibrary(new IDBFactory(), storage());
  const { scan } = fixture(library);
  const snapshot = scan(), id = snapshot.pendingCards[0].entryId;
  const corrected = { ...cardData, id: 'rad-002-167' };
  snapshot.onUpdatePendingCard(id, { cardData: corrected });
  snapshot.onUpdatePendingCard(id, { quantity: 3 });
  snapshot.onAdjustPendingQuantity(id, 1);
  snapshot.onAdjustPendingQuantity(id, 1);
  snapshot.onAddPendingCard(corrected, { foil: true });
  snapshot.onUpdatePendingCard(id, { quantity: 1 });
  snapshot.onUpdatePendingCard(id, { cardData });
  snapshot.onClearPending();
  await library.flush();
  const [saved] = scan().pendingCards;
  assert.equal(scan().pendingCards.length, 1);
  assert.equal(saved.quantity, 6);
  assert.equal(saved.cardData.id, corrected.id);
  assert.equal(scan().recentPendingScanEvents.length, 4);
});

test('collection operations cannot overwrite or remove new copies merged after the visible snapshot', async () => {
  const factory = new IDBFactory(), old = storage({
    ...originals, riftbound_scanned_cards: [row, { ...row, foil: false }],
  });
  const library = await openLibrary(factory, old);
  const { render, scan } = fixture(library);
  scan().onConfirmAllPending();
  componentProps(render(), 'BottomTabBar').onTabChange('collection');
  const snapshot = componentProps(render(), 'CollectionTab');
  const id = snapshot.scannedCards[0].entryId;
  snapshot.onUpdateCard(0, { quantity: 1 });
  snapshot.onUpdateCard(0, { foil: false });
  snapshot.onSplitCard(0);
  snapshot.onRemoveCard(0);
  snapshot.onClearAll();
  await library.flush();
  const saved = (await openLibrary(factory, old)).current;
  assert.deepEqual(saved.scannedCards.map(r => [r.entryId, r.foil, r.quantity]), [[id, true, 10]]);
  assert.equal(saved.pendingCards.length, 0);
  assert.match(componentProps(render(), 'ToastNotification').notification.message, /kept in collection/);
  button(render(), 'Undo last clear collection').onClick();
  await library.flush();
  assert.deepEqual([...library.current.scannedCards].map(r => r.quantity), [10, 5]);
  componentProps(render(), 'CollectionTab').onRemoveCard(0);
  await library.flush();
  assert.deepEqual([...library.current.scannedCards].map(r => r.quantity), [5]);
});

test('legacy flat cards and copied row ids migrate without collapsing copies', async () => {
  const old = storage({ riftbound_pending_cards: [
    { ...cardData, quantity: 3 }, { ...row, entryId: 'old' }, { ...row, entryId: 'old' },
  ] });
  const library = await openLibrary(new IDBFactory(), old);
  assert.deepEqual(library.current.pendingCards.map(item => item.quantity), [3, 5, 5]);
  assert.equal(new Set(library.current.pendingCards.map(item => item.entryId)).size, 3);
});

test('invalid edits cannot poison the next launch or block the next valid edit', async () => {
  const factory = new IDBFactory(), old = storage(), library = await openLibrary(factory, old);
  const { scan } = fixture(library);
  const id = scan().pendingCards[0].entryId;
  scan().onUpdatePendingCard(id, { condition: 'Invalid condition' });
  assert.equal(library.dirty, false);
  scan().onUpdatePendingCard(id, { quantityDelta: 1 });
  await library.flush();
  assert.equal((await openLibrary(factory, old)).current.pendingCards[0].quantity, 6);
});
