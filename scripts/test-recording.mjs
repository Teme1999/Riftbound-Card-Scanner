// Local, opt-in replay. Only a selected camera recording is provided to Edge.
// The sibling journal is for comparison and is never supplied to recognition.
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { compareRecording, scoreLabeledRecording } from './recording-metrics.mjs';
import { playbackServer } from './playback-browser.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { labels: { type: 'string' } } });
const [source, duration = '60', speed = '1'] = positionals;
const seconds = Number(duration);
const rate = Number(speed);
if (!source || positionals.length > 3 || !(seconds > 0 && seconds <= 300) || ![0.5, 1].includes(rate)) {
  throw new Error('Usage: npm run test:recording -- <session-id or video path> [seconds, up to 300] [1 or 0.5] [--labels file.json]');
}
let labels;
if (values.labels !== undefined) {
  // Validate inputs before launching Edge. Labels never enter the page.
  labels = JSON.parse((await readFile(values.labels, 'utf8')).replace(/^\uFEFF/, ''));
  assert.ok(scoreLabeledRecording(labels, [], seconds * 1000).windowCount,
    'No complete labeled window in the requested duration.');
}
const file = /^\d+$/.test(source) && process.env.LOCALAPPDATA
  ? join(process.env.LOCALAPPDATA, 'Teme1999', 'RiftboundScanner', 'data', 'debug-recordings',
    'riftbound-scan-session-' + source + '.webm')
  : resolve(source);
const extension = extname(file);
assert.ok(/^\.(webm|mp4)$/i.test(extension) && (await stat(file)).isFile(), 'Select a WebM or MP4 recording.');
const journal = (await readFile(file.slice(0, -extension.length) + '.jsonl', 'utf8'))
  .split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line));
const meta = journal.find(e => e.type === 'session-start')?.metadata;
assert.equal(meta?.video?.content, 'camera-only', 'Expected a scanner session journal.');
const model = meta.detectorModel === 'normal' ? 'normal' : 'quantized';
const sets = Array.isArray(meta.setFilter) ? meta.setFilter : [];
const expectedRegion = journal.find(event => event.type === 'camera-frame')?.region;

function installRecording({ model, sets, seconds, rate }) {
  localStorage.setItem('riftbound_model_preference', JSON.stringify(model));
  localStorage.setItem('riftbound_scan_set_filter', JSON.stringify(sets));
  const video = document.createElement('video');
  video.defaultPlaybackRate = rate;
  video.muted = true;
  video.playsInline = true;
  const state = window.playback = { video, events: [], start: null, region: null };
  const captureTimes = new Map();
  window.reportScan = (type, { result, region, frameId, reason, cardId, reading, durationMs, resultGapMs, captureGapMs, processingMs, continuousMotion }) => {
    if (state.start === null) return;
    if (type === 'camera-frame') {
      state.region ??= region;
      // The captured stream has its own clock. Sample the original video at
      // both ends of processing, even when replay runs at a different speed.
      if (Number.isSafeInteger(frameId)) {
        captureTimes.set(frameId, video.currentTime * 1000);
        if (captureTimes.size > 128) captureTimes.delete(captureTimes.keys().next().value);
      }
      return;
    }
    if (!['observation', 'accepted', 'queued', 'processing-error', 'ocr-timeout', 'ocr-error', 'ocr-reset',
      'ocr-result', 'ocr-discarded', 'auto-decision', 'ocr-gap', 'swap-retry', 'ocr-frame-confirmed'].includes(type)) return;
    state.events.push({
      type, id: result?.cardData?.id ?? cardId ?? reading?.cardId,
      tMs: performance.now() - state.start, videoMs: video.currentTime * 1000,
      reason: reason ?? reading?.status ?? result?.reason ?? (result?.matched ? 'matched' : 'unknown'),
      ...(type === 'ocr-gap' && { resultGapMs, captureGapMs, processingMs, continuousMotion }),
      ...(type === 'observation' && { sourceVideoMs: captureTimes.get(result?.frameId ?? frameId) ?? null,
        timings: result?.timings, rune: result?.cardData?.type === 'rune' }),
      ...(type === 'ocr-result' && { durationMs, failure: reading?.reason }),
    });
  };
  Object.defineProperty(navigator, 'mediaDevices', {
    value: {
      enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'replay', label: 'Recorded video' }],
      getUserMedia: async () => {
        if (!video.src || state.start !== null) throw new Error('Unexpected camera request');
        video.playbackRate = rate;
        state.start = performance.now();
        await video.play();
        const stream = video.captureStream();
        state.stream = stream;
        const stop = () => {
          if (video.currentTime >= seconds) video.pause();
          else if (!video.ended) video.requestVideoFrameCallback(stop);
        };
        video.requestVideoFrameCallback(stop);
        return new MediaStream(stream.getVideoTracks());
      },
    },
  });
}

const server = await playbackServer();
const origin = new URL(server.resolvedUrls.local[0]).origin;
let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.stack || error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.origin === origin || url.protocol === 'data:' ? route.continue() : route.abort();
  });
  await page.addInitScript(installRecording, { model, sets, seconds, rate });
  await page.goto(origin);
  const enable = page.getByText('Enable Camera', { exact: true });
  await enable.waitFor();
  // Load a File into a private browser context rather than serving a directory.
  const input = await page.evaluateHandle(() => {
    const element = document.createElement('input');
    element.type = 'file';
    return element;
  });
  await input.setInputFiles(file);
  await input.evaluate(async element => {
    const video = window.playback.video;
    let timer;
    const ready = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Timed out loading selected video.')), 30000);
      video.onloadeddata = resolve;
      video.onerror = () => reject(new Error('Cannot decode selected video.'));
    });
    video.src = URL.createObjectURL(element.files[0]);
    try { await ready; }
    finally { clearTimeout(timer); }
  });
  console.log('Replay', basename(file), { model, sets, seconds, rate });
  await enable.click();
  await page.locator('button[title="Start auto-scan"]').click();
  await page.waitForFunction(() => window.playback.video.ended || window.playback.video.paused, null,
    { timeout: (seconds / rate + 30) * 1000 });
  await page.locator('nav').getByText('Settings').click();
  await page.waitForFunction(() => {
    const { stream, events } = window.playback;
    return !stream.active && events.filter(e => e.type === 'accepted').length === events.filter(e => e.type === 'queued').length;
  }, null, { timeout: 5000 });
  const { events, elapsed, region } = await page.evaluate(() => {
    const { video, events, region } = window.playback;
    URL.revokeObjectURL(video.src);
    return { events, elapsed: video.currentTime * 1000, region };
  });
  assert.ok(region && events.some(event => event.type === 'observation'), 'No recording frames processed.');
  if (expectedRegion) {
    for (const key of ['x', 'y', 'width', 'height']) assert.equal(region[key], expectedRegion[key], 'ROI mismatch for ' + key);
  }
  const limitMs = Math.min(elapsed, seconds * 1000);
  console.log('Replayed', Math.round(limitMs), 'ms at', rate + 'x, camera region', region.width, 'x', region.height);
  if (rate !== 1) console.log('Slow motion diagnostic. Do not compare elapsed delays with normal playback.');
  const history = journal.map(e => ({ type: e.type, id: e.result?.card?.id, tMs: e.tMs }));
  const live = events.filter(event => event.videoMs <= limitMs);
  if (labels) {
    const { windows, ...scores } = scoreLabeledRecording(labels, live, limitMs);
    console.log('Labeled windows in video time (ms)', scores);
    const displayMs = value => value == null ? null : Math.round(value * 10) / 10;
    console.table(windows.map(window => ({
      id: window.id, startMs: window.startMs, firstSuggestionId: window.firstSuggestionId,
      firstSuggestionDelayMs: displayMs(window.firstSuggestionDelayMs),
      firstSuggestionCorrect: window.firstSuggestionCorrect, firstSuggestionSource: window.firstSuggestionSource,
      firstSuggestionSourceMs: displayMs(window.firstSuggestionSourceMs), firstSuggestionAgeMs: displayMs(window.firstSuggestionAgeMs),
    })));
    console.table(windows.map(window => ({
      id: window.id, startMs: window.startMs, endMs: window.endMs,
      firstCandidateMs: displayMs(window.firstCandidateMs), candidateDelayMs: displayMs(window.candidateDelayMs),
      firstCorrectMs: displayMs(window.firstCorrectMs), delayMs: displayMs(window.delayMs),
      candidateToLockMs: displayMs(window.candidateToLockMs), duplicateCount: window.duplicateCount,
      wrong: window.wrong.map(scan => scan.id + ' @ ' + Math.round(scan.videoMs)).join(', '),
    })));
    assert.ok(scores.windowCount, 'No complete labeled window before the end of this video.');
  }
  console.log('Session comparison, not independently labeled accuracy');
  const { sequenceTimings, ...comparison } = compareRecording(history, live, limitMs);
  console.log(comparison);
  console.table(sequenceTimings);
  console.log('Replay acceptance order', live.filter(e => e.type === 'accepted').map(e => e.id));
  const committed = events.filter(e => e.type === 'queued');
  assert.deepEqual(committed.map(e => e.id), events.filter(e => e.type === 'accepted').map(e => e.id),
    'A replay scan failed to reach durable storage');
  console.log('Replay observations', live.filter(e => e.type === 'observation').length,
    'OCR timeouts', live.filter(e => e.type === 'ocr-timeout').length,
    'discarded OCR replies', live.filter(e => e.type === 'ocr-discarded').length);
  const gaps = live.filter(e => e.type === 'ocr-gap');
  const reads = live.filter(e => e.type === 'ocr-result' && Number.isFinite(e.durationMs));
  console.log('Mean completed OCR ms', reads.length ? Math.round(reads.reduce((sum,e) => sum + e.durationMs, 0) / reads.length) : null,
    'runes confirmed on completing frame', live.filter(e => e.type === 'ocr-frame-confirmed').length);
  const failures = new Map();
  for (const { failure } of reads) {
    if (failure) failures.set(failure, (failures.get(failure) ?? 0) + 1);
  }
  if (failures.size) console.log('OCR reasons', Object.fromEntries(failures));
  if (gaps.length) console.table(gaps.map(({ videoMs, resultGapMs, captureGapMs, processingMs, continuousMotion }) =>
    ({ videoMs: Math.round(videoMs), resultGapMs, captureGapMs, processingMs, continuousMotion })));
  for (const rune of [true, false]) {
    const rows = live.filter(e => e.type === 'observation' && e.rune === rune && e.timings);
    if (!rows.length) continue;
    const avg = key => Math.round(rows.reduce((sum, e) => sum + e.timings[key], 0) / rows.length);
    console.log(rune ? 'Rune' : 'Other', rows.length, 'mean ms', { detector: avg('detectorMs'), artwork: avg('artworkMs'), frame: avg('frameMs') });
    console.log('Follow-ups using previous coordinates', rows.filter(e => e.timings.detectorReused).length,
      'requiring redetection', rows.filter(e => e.timings.followupMissMs > 0).length,
      'artwork started during detector retry', rows.filter(e => e.timings.overlapped).length);
  }
  for (const type of ['observation', 'ocr-result', 'ocr-reset', 'auto-decision', 'swap-retry']) {
    const counts = new Map();
    for (const event of live) {
      if (event.type === type) counts.set(event.reason, (counts.get(event.reason) ?? 0) + 1);
    }
    console.log(type, Object.fromEntries(counts));
  }
  assert.deepEqual(errors, []);
  assert.ok(!events.some(event => event.type === 'processing-error' || event.type === 'ocr-error'),
    'Recognition raised processing or OCR errors.');
} finally {
  await browser?.close();
  await server.close();
}
