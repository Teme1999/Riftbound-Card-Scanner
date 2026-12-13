import test from 'node:test';
import assert from 'node:assert/strict';
import { createCardEntry, restoreCardEntries, mergeCardEntries, matchesPendingScan, getCardVariantKey } from '../src/lib/collection.js';
import { resolveCardData } from '../src/lib/cardData.js';
import { getSelectedDetectionEntries, canUseDetection } from '../src/lib/scanEntries.js';
import { generateCSV, getExportWarning, validateForExport, EXPORT_FORMATS } from '../src/lib/csvExporter.js';
import { button, componentProps, createRuntime, nodes } from './helpers/runtime.mjs';
import { createLibrarySession } from '../src/lib/libraryStorage.js';

const card = { id: 'fixture-001', name: 'Fixture Card', code: 'FIX-001/100', set: 'FIX', rarity: 'common' };
const entry = (overrides = {}) => createCardEntry({ cardData: resolveCardData(card), ...overrides });

test('standard and foil copies stay separate while identical copies combine', () => {
  const rows = mergeCardEntries([], [entry(), entry({ foil: true }), entry()]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((row) => [row.foil, row.quantity]), [[false, 2], [true, 1]]);
});

test('condition, language and promo each identify separate collection rows', () => {
  const rows = mergeCardEntries([], [entry(), entry({ condition: 'Damaged' }), entry({ language: 'Chinese' }), entry({ promo: true })]);
  assert.equal(rows.length, 4);
  assert.equal(rows.reduce((sum, row) => sum + row.quantity, 0), 4);
});

test('merging copies preserves the existing stable row id', () => {
  const original = entry({ quantity: 5 });
  const rows = mergeCardEntries([original], [entry({ quantity: 3 })]);
  assert.equal(rows[0].entryId, original.entryId);
  assert.equal(rows[0].quantity, 8);
  assert.equal(original.quantity, 5);
});

test('older saved rows retain their quantities and traits with unique persistent ids', () => {
  const old = [{ cardData: card, quantity: 5, foil: true, language: 'Chinese', condition: 'Damaged', scanTimestamp: 100 }, { cardData: card, quantity: 2, scanTimestamp: 100 }];
  const restored = restoreCardEntries(old);
  assert.notEqual(restored[0].entryId, restored[1].entryId);
  assert.equal(restored[0].quantity, 5);
  assert.equal(restored[0].foil, true);
  assert.equal(restored[0].language, 'Chinese');
  assert.equal(restored[0].condition, 'Damaged');
  assert.equal(restored[0].scanTimestamp, 100);
  assert.deepEqual(restoreCardEntries(JSON.parse(JSON.stringify(restored))), restored);
  assert.equal(old[0].entryId, undefined);
});

test('a split cannot reuse the source row id', () => {
  const original = entry({ quantity: 2 });
  const rows = mergeCardEntries([original], [{ ...original, quantity: 1, foil: true }]);
  assert.notEqual(rows[0].entryId, rows[1].entryId);
});

test('recent scans distinguish finishes and still resolve older card-id-only events', () => {
  const standard = entry(), foil = entry({ foil: true });
  const event = { variantKey: getCardVariantKey(foil), cardId: card.id };
  assert.equal(matchesPendingScan(event, foil), true);
  assert.equal(matchesPendingScan(event, standard), false);
  assert.equal(matchesPendingScan({ cardId: card.id }, standard), true);
});

test('card metadata conversion retains a desktop cached image and variant number', () => {
  const imageUrl = 'C:\\AppData\\cards\\fixture.webp';
  const data = resolveCardData({ ...card, code: 'FIX-001a/100', imageUrl });
  assert.equal(data.collectorNumber, '001a');
  assert.equal(data.imageUrl, imageUrl);
});

test('bulk selection includes manually corrected cards outside the original top three', () => {
  const reviewed = entry({ cardData: { ...resolveCardData(card), id: 'manually-corrected' }, quantity: 5, foil: true, promo: true });
  const rows = getSelectedDetectionEntries([{ matchResult: { top3: [{ id: 'wrong' }] }, entry: reviewed }], new Set([0, 99]));
  assert.deepEqual(rows, [reviewed]);
  assert.equal(rows[0].quantity, 5);
  assert.equal(rows[0].foil, true);
  assert.equal(rows[0].promo, true);
});

test('bulk CSV uses the reviewed quantity, finish, promo and other row metadata', () => {
  const reviewed = entry({ quantity: 5, foil: true, promo: true, language: 'Chinese', condition: 'Damaged' });
  const rows = getSelectedDetectionEntries([{ entry: reviewed }], new Set([0]));
  assert.equal(validateForExport(rows).valid, true);
  const csv = generateCSV(rows, EXPORT_FORMATS.PILTOVER);
  assert.match(csv, /Promo/);
  assert.match(csv, /true,5,Chinese,Damaged/);
});

test('foil-only normalization is identical for direct and bulk CSV paths', () => {
  const rare = entry({ cardData: resolveCardData({ ...card, rarity: 'rare' }), foil: false });
  assert.equal(rare.foil, true);
  assert.match(generateCSV(getSelectedDetectionEntries([{ entry: rare }], new Set([0]))), /Foil$/);
});

test('merge preserves legacy rows and finds newly inserted variants by stable identity', () => {
  const first = entry(), second = entry();
  const result = mergeCardEntries([first, second], [entry(), { ...first, foil: true }, entry({ foil: true })]);
  assert.deepEqual(result.map(row => row.quantity), [2, 1, 2]);
  assert.equal(result[0].entryId, first.entryId);
  assert.equal(result[1].entryId, second.entryId);
  assert.equal(new Set(result.map(row => row.entryId)).size, 3);
});

test('both quantity editors increment merged rows above 99 without discarding copies', () => {
  const runtime = createRuntime();
  const [merged] = mergeCardEntries([], [entry({ quantity: 99 }), entry({ quantity: 21 })]);
  const row = runtime.mount(runtime.load('src/components/scanner/ScannerCardRow.jsx').default);
  const panel = runtime.mount(runtime.load('src/components/identify/CardDetailPanel.jsx').default, [true]);
  let edited;
  const apply = patch => { edited = patch.quantity ?? edited + patch.quantityDelta; };
  for (const tree of [
    row.render({ card: merged, onUpdate: (_, next) => apply(next) }),
    panel.render({ entry: merged, quantity: merged.quantity, detection: {}, onEntryChange: apply }),
    panel.render({ entry: merged, detection: {}, onEntryChange: apply }),
  ]) {
    edited = merged.quantity;
    nodes(tree, node => node.props?.['aria-label']?.startsWith('Increase quantity'))[0].props.onClick();
    assert.equal(edited, 121);
    nodes(tree, node => node.props?.inputMode === 'numeric')[0].props.onChange({ target: { value: '234' } });
    assert.equal(edited, 234);
  }
});

test('rapid edits to pending and collection rows compose before the first save completes', async () => {
  const runtime = createRuntime();
  const app = runtime.mount(runtime.load('src/App.jsx').default, [false]);
  const pending = entry({ quantity: 5 }), collected = entry({ quantity: 5 });
  let release;
  const blocked = new Promise(resolve => { release = resolve; });
  const library = createLibrarySession({
    scannedCards: [collected], pendingCards: [pending], recentPendingScanEvents: [],
  }, () => blocked);
  const render = () => app.render({ library });
  const scan = componentProps(render(), 'ScanTab');
  const pendingPanel = runtime.mount(runtime.load('src/components/identify/CardDetailPanel.jsx').default, [true])
    .render({ entry: pending, quantity: pending.quantity, detection: {},
      onEntryChange: patch => scan.onUpdatePendingCard(pending.entryId, patch) });
  componentProps(render(), 'BottomTabBar').onTabChange('collection');
  const collection = componentProps(render(), 'CollectionTab');
  const row = runtime.mount(runtime.load('src/components/scanner/ScannerCardRow.jsx').default)
    .render({ card: collected, index: 0, onUpdate: collection.onUpdateCard });
  for (const tree of [pendingPanel, row]) {
    const increment = nodes(tree, node => node.props?.['aria-label']?.startsWith('Increase quantity'))[0].props.onClick;
    increment();
    increment();
  }
  nodes(row, node => node.type === 'select')[0].props.onChange({ target: { value: 'Damaged' } });
  assert.equal(library.current.scannedCards[0].quantity, 5);
  release();
  await library.flush();
  assert.equal(library.current.scannedCards[0].quantity, 7);
  assert.equal(library.current.scannedCards[0].condition, 'Damaged');
  assert.equal(library.current.pendingCards[0].quantity, 7);
  assert.equal('quantityDelta' in library.current.pendingCards[0], false);
  assert.equal('quantityDelta' in library.current.scannedCards[0], false);
});

test('CardNexus warns before losing printing details while preserving the external schema', () => {
  const star = entry({ cardData: resolveCardData({ ...card, code: 'FIX-001*/100', id: 'star' }) });
  const regular = entry({ foil: true });
  assert.equal(generateCSV([star]), generateCSV([regular]));
  assert.match(getExportWarning([star]), /Star variants/);
  assert.match(getExportWarning([entry({ promo: true })]), /OGNX/);
  assert.equal(getExportWarning([regular]), null);
  assert.equal(getExportWarning([star], EXPORT_FORMATS.PILTOVER), null);
  assert.match(generateCSV([star], EXPORT_FORMATS.PILTOVER), /FIX-001\*/);
});

test('collection CSV exports only search results or the whole collection with explicit copy counts', () => {
  const runtime = createRuntime();
  const view = runtime.mount(runtime.load('src/components/collection/CollectionTab.jsx').default);
  const rows = [entry({ quantity: 3 }), entry({ quantity: 2, foil: true }),
    entry({ cardData: resolveCardData({ ...card, id: 'other', code: 'FIX-002/100' }) })];
  const calls = [];
  const render = () => view.render({ scannedCards: rows, onExport: (...args) => calls.push(args) });
  const search = value => nodes(render(), node => node.type === 'input')[0].props.onChange({ target: { value } });
  assert.throws(() => button(render(), 'CSV · results (6)'), /Button missing/);
  search('fix-001');
  button(render(), 'CSV · results (5)').onClick({ type: 'click' });
  assert.deepEqual(calls[0], [rows.slice(0, 2)]);
  button(render(), 'CSV · all (6)').onClick({ type: 'click' });
  assert.deepEqual(calls[1], []);
  search('unknown');
  assert.equal(button(render(), 'CSV · results (0)').disabled, true);
  assert.equal(button(render(), 'CSV · all (6)').disabled, false);
  search('    ');
  assert.throws(() => button(render(), 'CSV · results (6)'), /Button missing/);
});

test('unverified photos require review of the exact selected printing, even after quantity edits', () => {
  const candidate = entry({ quantity: 6 });
  for (const reason of ['ambiguous', 'geometry-conflict', 'text-conflict', 'too-dark']) {
    const detection = { entry: candidate, matchResult: { similarity: 0.99 },
      recognitionResult: { cardData: candidate.cardData, matched: false, reason } };
    assert.deepEqual(getSelectedDetectionEntries([detection], new Set([0])), []);
    assert.equal(canUseDetection({ ...detection, reviewedCardId: 'other' }), false);
    assert.equal(canUseDetection({ ...detection, reviewedCardId: card.id }), true);
  }
});

test('photo conflicts are not selectable until reviewed, with one OCR index per database', async () => {
  const indexes = [], revoked = [], added = [], messages = [], filters = [];
  let accepting = false, finishLast;
  const lastRegion = new Promise(resolve => { finishLast = resolve; });
  const matcher = { ready: true, cards: [card] };
  const recognition = createRuntime().load('src/lib/cardRecognition.js');
  const runtime = createRuntime({
    mocks: {
      'src/lib/cardMatcher.js': { getMatcher: () => matcher, resolveCardImageSource: () => '' },
      'src/lib/yoloDetector.js': { getDetector: () => ({ state: 'ready',
        detect: async () => [0, 1].map(cx => ({ box: { cx, cy: 1, w: 1, h: 2 }, confidence: 0.98 })) }) },
      'src/lib/cardRecognition.js': { ...recognition, recognizeCard: async () => ({
        match: recognition.matchFromRanking([{ card, similarity: 0.97 }]), quality: { acceptable: true },
      }) },
    },
    globals: {
      Image: class { naturalWidth = 2; naturalHeight = 2; set src(_) { this.onload(); } },
      URL: class extends URL { static createObjectURL() { return 'blob:photo'; } static revokeObjectURL(url) { revoked.push(url); } },
      document: { createElement: () => ({ getContext: () => ({ drawImage() {} }) }) },
    },
  });
  const view = runtime.mount(runtime.load('src/components/scan/ScanTab.jsx').default, ['upload']);
  const render = () => view.render({ pendingCards: [], scanSetOptions: [{ value: 'RAD', label: 'RAD' }],
    scanSetFilter: ['FIX'], onUpdateScanSetFilter: next => filters.push(next), showNotification: (...args) => messages.push(args),
    onAddCardToExport: row => added.push(row), onAddCardsToExport: rows => accepting && added.push(...rows),
    textVerifier: { reset() {}, verifyPhoto: async (_, { index }) => {
      indexes.push(index);
      if (indexes.length === 2) await lastRegion;
      return { status: indexes.length === 1 ? 'unavailable' : 'conflict' };
    } },
  });
  componentProps(render(), 'ImageDropZone').onImageSelected({ name: 'photo.png' });
  await new Promise(resolve => setImmediate(resolve));
  const first = componentProps(render(), 'CardDetailPanel');
  first.onEntryChange({ quantity: 6 });
  button(render(), 'All sets').onClick();
  assert.equal(filters.length, 0);
  assert.match(messages.pop()[0], /choose New/);
  finishLast();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(componentProps(render(), 'CardDetailPanel').entry.quantity, 6);
  assert.deepEqual(revoked, ['blob:photo']);
  assert.equal(indexes.length, 2);
  assert.equal(indexes[0], indexes[1]);
  assert.deepEqual(messages, [['1 ready · 1 to review', 'info']]);
  const conflict = () => nodes(render(), node => node.type?.name === 'CardDetailPanel' && node.props.index === 1)[0].props;
  assert.equal(conflict().detection.recognitionResult.reason, 'text-conflict');
  conflict().onAddToScanner(conflict().entry);
  conflict().onEntryChange({ quantity: 3 });
  button(render(), 'Select ready (1)').onClick();
  button(render(), 'Add (1)').onClick();
  assert.equal(added.length, 0);
  accepting = true;
  button(render(), 'Add (1)').onClick();
  assert.equal(added.length, 1);
  assert.equal(messages.length, 1);
  const detail = runtime.mount(runtime.load('src/components/identify/CardDetailPanel.jsx').default, [true]);
  button(detail.render(conflict()), 'Confirm card').onClick();
  assert.equal(added.length, 1);
  button(detail.render(conflict()), 'Add to collection').onClick();
  assert.equal(added[1].quantity, 3);
  assert.ok(button(render(), 'Select all'));
  button(render(), 'RAD').onClick();
  assert.equal(filters.length, 0);
  assert.equal(componentProps(render(), 'CardDetailPanel').entry.quantity, 6);
  button(render(), 'New').onClick();
  button(render(), 'All sets').onClick();
  assert.equal(filters.length, 1);
  assert.equal(filters[0].length, 0);
});

test('pending batch actions scope removal and confirmation to selected row IDs', () => {
  const removed = [], confirmed = [];
  let allow = false;
  const runtime = createRuntime({ globals: { window: { location: { origin: 'http://localhost' }, confirm: () => allow } } });
  const view = runtime.mount(runtime.load('src/components/scan/ScanTab.jsx').default);
  const pendingCards = [entry(), entry({ foil: true })];
  const render = () => view.render({ pendingCards, scanSetOptions: [], camera: {}, detection: {},
    onClearPending: ids => removed.push(ids), onConfirmAllPending: ids => confirmed.push(ids) });
  const trash = () => nodes(render(), node => node.props?.title?.includes('pending'))[0].props.onClick({ stopPropagation() {} });
  const select = () => componentProps(render(), 'CardDetailPanel').onToggleCheck();
  select();
  trash();
  assert.equal(removed.length, 0);
  allow = true;
  trash();
  assert.deepEqual([...removed[0]], [pendingCards[1].entryId]);
  select();
  button(render(), 'Add (1)').onClick({ stopPropagation() {} });
  assert.deepEqual([...confirmed[0]], [pendingCards[1].entryId]);
  trash();
  assert.equal(removed[1], undefined);
  assert.equal(removed.length, 2);
});
