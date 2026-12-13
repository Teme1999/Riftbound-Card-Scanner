const MAX_SKEW_MS = 2000;
const MAX_EXAMPLES = 10;

function scanKind(events) {
  // The app can emit both notifications for one scan. Older traces may
  // contain only queued events. Pick one convention for the whole trace.
  return events.some(event => event.type === 'accepted') ? 'accepted' : 'queued';
}

function acceptances(events, clock, limitMs) {
  const kind = scanKind(events);
  const ordered = events.filter(event =>
    (event.type === kind || event.type === 'observation') &&
    typeof event.id === 'string' && event.id.length > 0 &&
    Number.isFinite(event.tMs) && Number.isFinite(event[clock]) &&
    event[clock] >= 0 && event[clock] <= limitMs
  ).sort((a, b) => a.tMs - b.tMs);

  const firstSeen = new Map(), scans = [];
  for (const event of ordered) {
    if (event.type === 'observation') {
      if (!firstSeen.has(event.id)) firstSeen.set(event.id, event.tMs);
      continue;
    }
    const first = firstSeen.get(event.id);
    scans.push({ id: event.id, time: event[clock], latency: first == null ? null : event.tMs - first });
    // Even an unmatched acceptance starts a new observation window.
    firstSeen.clear();
  }
  return scans;
}

// Longest common subsequence subject to a media-time window. For equal
// counts prefer the closest timestamps so repeated copies stay distinct.
function align(history, replay, maxSkewMs) {
  const empty = { count: 0, skew: 0 };
  const better = (a, b) => a.count > b.count || (a.count === b.count && a.skew <= b.skew) ? a : b;
  let row = Array(replay.length + 1).fill(empty);
  for (let i = history.length - 1; i >= 0; i--) {
    const below = row;
    row = Array(replay.length + 1).fill(empty);
    for (let j = replay.length - 1; j >= 0; j--) {
      row[j] = better(below[j], row[j + 1]);
      const original = history[i], current = replay[j];
      const skew = Math.abs(original.time - current.time);
      if (original.id !== current.id || skew > maxSkewMs) continue;
      const next = below[j + 1];
      row[j] = better({ original, current, next, count: next.count + 1, skew: next.skew + skew }, row[j]);
    }
  }
  const pairs = [];
  for (let pair = row[0]; pair.count; pair = pair.next) pairs.push(pair);
  return pairs;
}

function sortedMedian(values) {
  if (!values.length) return null;
  const mid = Math.floor(values.length / 2);
  const ms = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
  return Math.round(ms * 10) / 10;
}

const median = values => sortedMedian(values.sort((a, b) => a - b));
const sortedP95 = values => values.length ? Math.round(values[Math.ceil(values.length * 0.95) - 1] * 10) / 10 : null;

function checkLimit(limitMs) {
  if (!(limitMs === Infinity || (Number.isFinite(limitMs) && limitMs >= 0))) {
    throw new RangeError('Recording limit must be a non-negative number of milliseconds.');
  }
}

// Each independently labeled interval [startMs, endMs) expects one printing.
// Score in media time; no wall-clock timestamp or historical result is needed.
export function scoreLabeledRecording(labels, replay, limitMs = Infinity) {
  checkLimit(limitMs);
  if (!Array.isArray(labels)) throw new TypeError('Expected an array of recording labels.');
  const kind = scanKind(replay);
  // Stable sort preserves publication order within one video tick. An
  // observation emitted after a lock cannot earn a zero-delay confirmation.
  const events = replay.filter(event => (event.type === kind || event.type === 'observation') &&
    typeof event.id === 'string' && event.id &&
    Number.isFinite(event.videoMs) && event.videoMs >= 0 && event.videoMs <= limitMs)
    .sort((a, b) => a.videoMs - b.videoMs);
  const scanCount = events.filter(event => event.type === kind).length;
  const windows = [], delays = [], suggestionDelays = [], candidateDelays = [], confirmations = [];
  const firstSuggestionSources = {
    earlier: { count: 0, correct: 0, wrong: 0 },
    current: { count: 0, correct: 0, wrong: 0 },
    unknown: { count: 0, correct: 0, wrong: 0 },
  };
  let wrongFirstSuggestionCount = 0;
  let prevEnd = 0, cursor = 0, wrongCount = 0, duplicateCount = 0;
  let skippedPartialCount = 0, skippedFutureCount = 0;
  for (const [index, label] of labels.entries()) {
    const { id, startMs, endMs } = label ?? {};
    if (typeof id !== 'string' || !id || id.trim() !== id || !Number.isFinite(startMs) ||
        !Number.isFinite(endMs) || startMs < prevEnd || endMs <= startMs) {
      throw new TypeError('Invalid label at index ' + index + '. Expected a printing ID and ordered, non-overlapping time intervals.');
    }
    prevEnd = endMs;
    if (startMs >= limitMs) { skippedFutureCount++; continue; }
    if (endMs > limitMs) { skippedPartialCount++; continue; }
    while (cursor < events.length && events[cursor].videoMs < startMs) cursor++;
    const wrong = [];
    let firstSuggestionId = null, firstSuggestionDelayMs = null;
    let firstSuggestionCorrect = null, firstSuggestionSource = null;
    let firstSuggestionSourceMs = null, firstSuggestionAgeMs = null;
    let firstCandidateMs = null, firstCorrectMs = null, duplicates = 0;
    while (cursor < events.length && events[cursor].videoMs < endMs) {
      const scan = events[cursor++];
      if (scan.type === 'observation') {
        if (firstCorrectMs !== null) continue;
        // A fast but incorrect suggestion must be visible separately from
        // both the first exact printing and an actual wrong acceptance.
        if (firstSuggestionId === null) {
          firstSuggestionId = scan.id;
          firstSuggestionDelayMs = scan.videoMs - startMs;
          suggestionDelays.push(firstSuggestionDelayMs);
          firstSuggestionCorrect = scan.id === id;
          if (!firstSuggestionCorrect) wrongFirstSuggestionCount++;
          // Source time explains a late publication without moving it into
          // a different window or replacing it with a later suggestion.
          firstSuggestionSource = 'unknown';
          if (Number.isFinite(scan.sourceVideoMs) && scan.sourceVideoMs >= 0 && scan.sourceVideoMs <= scan.videoMs) {
            firstSuggestionSourceMs = scan.sourceVideoMs;
            firstSuggestionAgeMs = scan.videoMs - scan.sourceVideoMs;
            firstSuggestionSource = scan.sourceVideoMs < startMs ? 'earlier' : 'current';
          }
          const source = firstSuggestionSources[firstSuggestionSource];
          source.count++;
          source[firstSuggestionCorrect ? 'correct' : 'wrong']++;
        }
        if (scan.id === id) firstCandidateMs ??= scan.videoMs;
        continue;
      }
      if (scan.id !== id) wrong.push({ id: scan.id, videoMs: scan.videoMs });
      else if (firstCorrectMs === null) firstCorrectMs = scan.videoMs;
      else duplicates++;
    }
    const candidateDelayMs = firstCandidateMs === null ? null : firstCandidateMs - startMs;
    const delayMs = firstCorrectMs === null ? null : firstCorrectMs - startMs;
    const candidateToLockMs = firstCandidateMs === null || firstCorrectMs === null ? null : firstCorrectMs - firstCandidateMs;
    if (candidateDelayMs !== null) candidateDelays.push(candidateDelayMs);
    if (delayMs !== null) delays.push(delayMs);
    if (candidateToLockMs !== null) confirmations.push(candidateToLockMs);
    wrongCount += wrong.length;
    duplicateCount += duplicates;
    windows.push({ id, startMs, endMs, firstSuggestionId, firstSuggestionDelayMs, firstSuggestionCorrect,
      firstSuggestionSource, firstSuggestionSourceMs, firstSuggestionAgeMs,
      firstCandidateMs, candidateDelayMs, firstCorrectMs, delayMs, candidateToLockMs, duplicateCount: duplicates, wrong });
  }
  delays.sort((a, b) => a - b);
  candidateDelays.sort((a, b) => a - b);
  return {
    windowCount: windows.length, skippedPartialCount, skippedFutureCount,
    correctCount: delays.length, missedCount: windows.length - delays.length, wrongCount, duplicateCount,
    unscoredCount: scanCount - delays.length - wrongCount - duplicateCount,
    medianMs: sortedMedian(delays), p95Ms: sortedP95(delays),
    firstSuggestionCount: suggestionDelays.length, firstSuggestionMedianMs: median(suggestionDelays), wrongFirstSuggestionCount,
    firstSuggestionSources, noSuggestionCount: windows.length - suggestionDelays.length,
    candidateCount: candidateDelays.length, candidateMedianMs: sortedMedian(candidateDelays),
    candidateP95Ms: sortedP95(candidateDelays), candidateToLockCount: confirmations.length,
    candidateToLockMedianMs: median(confirmations),
    windows,
  };
}

/**
 * Compare two scanner outputs. Historical IDs are not ground-truth labels.
 * Both streams use monotonic tMs for elapsed time. The replay's videoMs
 * identifies the position in the original recording, including at slow speed.
 */
export function compareRecording(history, replay, limitMs = Infinity) {
  checkLimit(limitMs);
  const old = acceptances(history, 'tMs', limitMs);
  const fresh = acceptances(replay, 'videoMs', limitMs);
  const pairs = align(old, fresh, MAX_SKEW_MS);
  // A different latency may move an otherwise identical scan outside the time
  // window. Report that weaker sequence comparison separately, never as accuracy.
  const sequence = align(old, fresh, Infinity);
  const timedSequence = sequence.filter(({ original, current }) =>
    Number.isFinite(original.latency) && Number.isFinite(current.latency));
  const matchedOld = new Set(pairs.map(pair => pair.original));
  const matchedFresh = new Set(pairs.map(pair => pair.current));
  const historicalTimes = pairs.map(pair => pair.original.latency).filter(Number.isFinite);
  const replayTimes = pairs.map(pair => pair.current.latency).filter(Number.isFinite);
  const missing = old.filter(scan => !matchedOld.has(scan));
  const extras = fresh.filter(scan => !matchedFresh.has(scan));
  return {
    historicalCount: old.length, replayCount: fresh.length, matchedCount: pairs.length,
    sequenceCount: sequence.length,
    sequenceTimedPairCount: timedSequence.length,
    sequenceHistoricalMedianMs: median(timedSequence.map(pair => pair.original.latency)),
    sequenceReplayMedianMs: median(timedSequence.map(pair => pair.current.latency)),
    sequenceTimings: sequence.map(({ original, current }) => ({
      id: original.id, historicalAtMs: Math.round(original.time), replayAtMs: Math.round(current.time),
      historicalDelayMs: original.latency == null ? null : Math.round(original.latency),
      replayDelayMs: current.latency == null ? null : Math.round(current.latency),
    })),
    matchedIds: pairs.map(pair => pair.original.id), maxSkewMs: MAX_SKEW_MS,
    historicalTimedCount: historicalTimes.length, replayTimedCount: replayTimes.length,
    historicalMedianMs: median(historicalTimes), replayMedianMs: median(replayTimes),
    missingCount: missing.length, extraCount: extras.length,
    missing: missing.slice(0, MAX_EXAMPLES).map(scan => ({ id: scan.id, tMs: scan.time })),
    extras: extras.slice(0, MAX_EXAMPLES).map(scan => ({ id: scan.id, videoMs: scan.time })),
  };
}
