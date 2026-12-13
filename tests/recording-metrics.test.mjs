import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRecording, scoreLabeledRecording } from '../scripts/recording-metrics.mjs';

const observe = (id, tMs, videoMs = tMs) => ({ type: 'observation', id, tMs, videoMs });
const accept = (id, tMs, videoMs = tMs) => ({ type: 'accepted', id, tMs, videoMs });
const queue = (id, tMs, videoMs = tMs) => ({ type: 'queued', id, tMs, videoMs });
const label = (id, startMs, endMs) => ({ id, startMs, endMs });

test('labeled windows use video time, exact IDs and the first correct acceptance even after a wrong one', () => {
  const labels = Object.freeze([label('a', 100, 200), label('a', 200, 300), label('b', 400, 500)]);
  const replay = Object.freeze([accept('a', 1900, 180), accept('A', 2000, 100), accept('a', 4000, 140),
    accept('a', 4100, 200), accept('a', 4400, 300), accept('a', 4500, 411), queue('b', 5000, 450), observe('b', 460)]);
  const result = scoreLabeledRecording(labels, replay);
  assert.equal(result.windowCount, 3);
  assert.equal(result.correctCount, 2);
  assert.equal(result.missedCount, 1);
  assert.equal(result.duplicateCount, 1);
  assert.equal(result.wrongCount, 2);
  assert.equal(result.unscoredCount, 1);
  assert.deepEqual(result.windows[0], { ...labels[0], firstCorrectMs: 140, delayMs: 40, duplicateCount: 1,
    firstSuggestionId: null, firstSuggestionDelayMs: null, firstSuggestionCorrect: null,
    firstSuggestionSource: null, firstSuggestionSourceMs: null, firstSuggestionAgeMs: null,
    firstCandidateMs: null, candidateDelayMs: null, candidateToLockMs: null,
    wrong: [{ id: 'A', videoMs: 100 }] });
  assert.equal(result.windows[1].delayMs, 0);
  assert.equal(result.windows[2].firstCorrectMs, null);
  assert.equal(result.medianMs, 20);
  assert.equal(result.p95Ms, 40);
});

test('capture times explain first suggestions without altering publication order, exact candidates or locks', () => {
  const labels = [label('a', 0, 100), label('b', 100, 200), label('b', 200, 300),
    label('c', 300, 400), label('d', 400, 500), label('e', 500, 600)];
  const result = scoreLabeledRecording(labels, [
    { ...observe('a', 5000, 0), sourceVideoMs: 0 },
    { ...observe('a', 9000, 110), sourceVideoMs: 95 },
    { ...observe('b', 9100, 110), sourceVideoMs: 100 }, accept('b', 9200, 120),
    { ...observe('b', 15000, 205), sourceVideoMs: 199 },
    { ...observe('C', 20000, 310), sourceVideoMs: 300 },
    accept('d', 25000, 410), { ...observe('d', 25001, 410), sourceVideoMs: 405 },
    { ...observe('e', 30000, 510), sourceVideoMs: 500 },
  ], 550);
  assert.deepEqual(result.firstSuggestionSources, {
    earlier: { count: 2, correct: 1, wrong: 1 },
    current: { count: 2, correct: 1, wrong: 1 },
    unknown: { count: 0, correct: 0, wrong: 0 },
  });
  assert.deepEqual(result.windows.map(w => [w.firstSuggestionId, w.firstSuggestionCorrect,
    w.firstSuggestionSource, w.firstSuggestionSourceMs, w.firstSuggestionAgeMs]), [
    ['a', true, 'current', 0, 0], ['a', false, 'earlier', 95, 15], ['b', true, 'earlier', 199, 6],
    ['C', false, 'current', 300, 10], [null, null, null, null, null],
  ]);
  assert.equal(result.firstSuggestionCount, 4);
  assert.equal(result.wrongFirstSuggestionCount, 2);
  assert.equal(result.noSuggestionCount, 1);
  assert.equal(result.skippedPartialCount, 1);
  assert.equal(result.windows[1].firstSuggestionDelayMs, 10);
  assert.equal(result.windows[1].firstCandidateMs, 110);
  assert.equal(result.windows[1].firstCorrectMs, 120);
  assert.equal(result.windows[1].candidateToLockMs, 10);
  assert.equal(result.wrongCount, 0);
});

test('unknown capture times never fall back to wall clocks or later observations', () => {
  for (const sourceVideoMs of [null, undefined, -1, NaN, 111, '100']) {
    const result = scoreLabeledRecording([label('a', 100, 200), label('b', 200, 300)], [
      { ...observe('A', 99, 110), capturedAt: 95, sourceVideoMs },
      { ...observe('a', 100, 110), sourceVideoMs: 110 },
      observe('b', 205, 210),
    ]);
    assert.deepEqual(result.firstSuggestionSources.unknown, { count: 2, correct: 1, wrong: 1 });
    assert.equal(result.noSuggestionCount, 0);
    assert.equal(result.windows[0].firstSuggestionId, 'A');
    assert.equal(result.windows[0].firstSuggestionSource, 'unknown');
    assert.equal(result.windows[0].firstSuggestionSourceMs, null);
    assert.equal(result.windows[0].firstSuggestionAgeMs, null);
  }
});

test('a failed lock still measures the first exact candidate, excluding unmatched and partial windows', () => {
  const labels = [label('a', 100, 200), label('a', 200, 300), label('b', 300, 400), label('c', 400, 500)];
  const result = scoreLabeledRecording(labels, [
    observe('a', 40, 90), observe('A', 50, 100), observe('a', 800, 140), observe('a', 400, 120),
    accept('wrong', 500, 148), accept('a', 900, 165), observe('a', 1000, 250), accept('b', 1010, 295),
    observe('a', 1100, 300), accept('b', 1200, 350), observe('c', 1300, 405),
  ], 450);
  assert.equal(result.firstSuggestionCount, 3);
  assert.equal(result.wrongFirstSuggestionCount, 2);
  assert.equal(result.firstSuggestionMedianMs, 0);
  assert.equal(result.windows[0].firstSuggestionId, 'A');
  assert.equal(result.windows[0].firstSuggestionDelayMs, 0);
  assert.equal(result.candidateCount, 2);
  assert.equal(result.candidateMedianMs, 35);
  assert.equal(result.candidateP95Ms, 50);
  assert.equal(result.candidateToLockCount, 1);
  assert.equal(result.candidateToLockMedianMs, 45);
  assert.equal(result.windows[0].firstCandidateMs, 120);
  assert.equal(result.windows[0].candidateDelayMs, 20);
  assert.equal(result.windows[0].candidateToLockMs, 45);
  assert.equal(result.windows[1].firstCandidateMs, 250);
  assert.equal(result.windows[1].candidateToLockMs, null);
  assert.equal(result.windows[2].firstCandidateMs, null);
  assert.equal(result.windows[2].candidateToLockMs, null);
  assert.equal(result.unscoredCount, 0);
  assert.equal(result.wrongCount, 2);
});

test('a candidate must precede the first correct lock in publication order when video timestamps tie', () => {
  const result = scoreLabeledRecording([label('a', 0, 100), label('a', 100, 200)], [
    observe('a', 0), accept('a', 0), accept('a', 110), observe('a', 110), observe('a', 115), accept('a', 125),
  ]);
  assert.equal(result.candidateCount, 1);
  assert.equal(result.candidateToLockMedianMs, 0);
  assert.equal(result.windows[0].firstCandidateMs, 0);
  assert.equal(result.windows[0].candidateToLockMs, 0);
  assert.equal(result.windows[1].firstCandidateMs, null);
  assert.equal(result.windows[1].firstSuggestionId, null);
  assert.equal(result.windows[1].candidateDelayMs, null);
  assert.equal(result.windows[1].candidateToLockMs, null);
  assert.equal(result.duplicateCount, 1);
});

test('queued-only recordings can measure candidate delay without inventing missing observations', () => {
  const labels = [label('a', 0, 100)];
  const absent = scoreLabeledRecording(labels, [observe('other', 0), queue('a', 90)]);
  assert.equal(absent.candidateCount, 0);
  assert.equal(absent.candidateMedianMs, null);
  assert.equal(absent.candidateP95Ms, null);
  assert.equal(absent.candidateToLockMedianMs, null);
  assert.equal(absent.medianMs, 90);
  const measured = scoreLabeledRecording(labels, [observe('a', 130, 20), queue('a', 440, 90)]);
  assert.equal(measured.candidateMedianMs, 20);
  assert.equal(measured.candidateToLockMedianMs, 70);
});

test('partially viewed and future labels are skipped, outside events are unscored and later events are ignored', () => {
  const labels = [label('a', 10, 90), label('b', 100, 200), label('c', 200, 300)];
  const replay = [queue('a', 0), queue('a', 50), queue('b', 100), queue('d', 150), queue('c', 201)];
  const partial = scoreLabeledRecording(labels, replay, 150);
  assert.equal(partial.windowCount, 1);
  assert.equal(partial.correctCount, 1);
  assert.equal(partial.skippedPartialCount, 1);
  assert.equal(partial.skippedFutureCount, 1);
  assert.equal(partial.unscoredCount, 3);
  assert.equal(partial.wrongCount, 0);
  const exact = scoreLabeledRecording(labels, replay, 200);
  assert.equal(exact.windowCount, 2);
  assert.equal(exact.skippedPartialCount, 0);
  assert.equal(exact.skippedFutureCount, 1);
  assert.equal(exact.wrongCount, 1);
});

test('nearest rank p95 and median include correct windows only and require no wall clock', () => {
  const labels = Array.from({ length: 21 }, (_, i) => label('a', i * 100, (i + 1) * 100));
  const replay = labels.slice(0, 20).map(({ startMs }, i) => ({ type: 'accepted', id: 'a', videoMs: startMs + 20 - i }));
  const result = scoreLabeledRecording(labels, replay);
  assert.equal(result.medianMs, 10.5);
  assert.equal(result.p95Ms, 19);
  assert.equal(result.missedCount, 1);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
});

test('a missing correct acceptance has no delay, and empty labels leave all valid events unscored', () => {
  const result = scoreLabeledRecording([label('a', 0, 10)], [accept('b', 0), accept('a', 10)]);
  assert.equal(result.medianMs, null);
  assert.equal(result.p95Ms, null);
  assert.equal(result.windows[0].delayMs, null);
  assert.equal(result.wrongCount, 1);
  assert.equal(result.unscoredCount, 1);
  assert.equal(scoreLabeledRecording([], [accept('a', 0), accept('b', NaN)]).unscoredCount, 1);
});

test('recording labels reject missing fields, invalid bounds and overlap even after the replay limit', () => {
  for (const invalid of [null, {}, [null], [{}], [label('', 0, 1)], [label(' a', 0, 1)], [label(1, 0, 1)],
    [label('a', -1, 1)], [label('a', 2, 1)], [label('a', 1, 1)], [label('a', NaN, 1)], [label('a', 1, Infinity)],
    [label('a', 2, 4), label('b', 3, 5)], [label('b', 4, 5), label('a', 2, 3)]]) {
    assert.throws(() => scoreLabeledRecording(invalid, [], 0), TypeError);
  }
  for (const limit of [-1, NaN, '0', null]) assert.throws(() => scoreLabeledRecording([], [], limit), RangeError);
});

test('media time controls alignment and clipping, monotonic time controls confirmation delay', () => {
  const history = [observe('a', 0), observe('a', 99), accept('a', 100),
    observe('b', 500), accept('b', 1000), accept('c', 1001)];
  const replay = [observe('a', 2000, 0), queue('a', 2300, 100), accept('a', 2400, 110),
    observe('b', 5000, 600), accept('b', 5800, 1000), accept('c', 5801, 1001)];
  const result = compareRecording(history, replay, 1000);
  assert.equal(result.historicalCount, 2);
  assert.equal(result.replayCount, 2);
  assert.equal(result.matchedCount, 2);
  assert.deepEqual(result.matchedIds, ['a', 'b']);
  assert.equal(result.historicalMedianMs, 300);
  assert.equal(result.replayMedianMs, 600);
  assert.deepEqual(result, JSON.parse(JSON.stringify(result)));
});

test('an unmatched acceptance resets timing, missing observations never fabricate zero delay', () => {
  const history = [observe('a', 0), accept('old', 20), accept('a', 50), observe('b', 60), accept('b', 90)];
  const replay = [observe('a', 0), queue('a', 25), observe('b', 26), queue('extra', 29), queue('b', 90)];
  const result = compareRecording(history, replay);
  assert.deepEqual(result.matchedIds, ['a', 'b']);
  assert.equal(result.historicalTimedCount, 1);
  assert.equal(result.replayTimedCount, 1);
  assert.equal(result.historicalMedianMs, 30);
  assert.equal(result.replayMedianMs, 25);
  assert.deepEqual(result.missing, [{ id: 'old', tMs: 20 }]);
  assert.deepEqual(result.extras, [{ id: 'extra', videoMs: 29 }]);
});

test('matches retain repeated printings in order and never span distant appearances', () => {
  const history = [accept('a', 1000), accept('b', 2000), accept('a', 3000), accept('x', 5000)];
  const replay = [accept('a', 1100), accept('a', 1900), accept('b', 2050), accept('a', 3100), accept('x', 7001)];
  const result = compareRecording(history, replay);
  assert.deepEqual(result.matchedIds, ['a', 'b', 'a']);
  assert.deepEqual(result.missing, [{ id: 'x', tMs: 5000 }]);
  assert.deepEqual(result.extras, [{ id: 'a', videoMs: 1900 }, { id: 'x', videoMs: 7001 }]);
  assert.equal(result.historicalMedianMs, null);
  assert.equal(result.replayMedianMs, null);
});

test('ordered alignment prioritizes match count, then minimum total skew, and requires exact IDs', () => {
  const crossed = compareRecording([accept('a', 50), accept('b', 90)], [accept('b', 85), accept('a', 110)]);
  assert.deepEqual(crossed.matchedIds, ['b']);
  const result = compareRecording([accept('a', 0), accept('a', 1900), accept('b', 2900)],
    [accept('a', 1800), accept('b', 4900), accept('B', 4901)]);
  assert.deepEqual(result.matchedIds, ['a', 'b']);
  assert.deepEqual(result.missing, [{ id: 'a', tMs: 0 }]);
  assert.deepEqual(result.extras, [{ id: 'B', videoMs: 4901 }]);
});

test('unmatched latencies are excluded, examples are bounded and inputs are unchanged', () => {
  const history = Object.freeze([accept('a', 101), observe('a', 100),
    ...Array.from({ length: 15 }, (_, i) => accept('other', 1000 + i))]);
  const replay = [observe('a', 0), accept('a', 120), observe('extra', 121), accept('extra', 900)];
  const result = compareRecording(history, replay);
  assert.equal(result.historicalMedianMs, 1);
  assert.equal(result.replayMedianMs, 120);
  assert.equal(result.missingCount, 15);
  assert.equal(result.missing.length, 10);
  assert.equal(result.extraCount, 1);
  assert.equal(compareRecording([], []).matchedCount, 0);
  assert.throws(() => compareRecording([], [], -1), RangeError);
});

test('a newly faster scan can match in sequence without entering the two-second comparison', () => {
  const result = compareRecording([observe('a', 100), accept('a', 15000)], [observe('a', 150), accept('a', 350)]);
  assert.equal(result.sequenceCount, 1);
  assert.equal(result.sequenceTimedPairCount, 1);
  assert.equal(result.sequenceHistoricalMedianMs, 14900);
  assert.equal(result.sequenceReplayMedianMs, 200);
  assert.equal(result.matchedCount, 0);
  assert.equal(result.replayMedianMs, null);
  assert.deepEqual(result.sequenceTimings, [{ id: 'a', historicalAtMs: 15000, replayAtMs: 350,
    historicalDelayMs: 14900, replayDelayMs: 200 }]);
});

test('sequence medians compare only pairs with a measured delay on both runs', () => {
  const result = compareRecording(
    [observe('a', 0), accept('a', 200), accept('b', 500), observe('c', 501), accept('c', 510)],
    [observe('a', 0), accept('a', 180), observe('b', 300), accept('b', 590), accept('c', 790)]);
  assert.equal(result.sequenceCount, 3);
  assert.equal(result.sequenceTimedPairCount, 1);
  assert.equal(result.sequenceHistoricalMedianMs, 200);
  assert.equal(result.sequenceReplayMedianMs, 180);
});
