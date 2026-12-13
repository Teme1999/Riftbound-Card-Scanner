// A production-mode Vite build with a test-only diagnostics subscriber.
// Isolated Edge contexts never open the installed app's profile or webcam.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { playbackServer } from './playback-browser.mjs';

const printings = ['rad-099-167', 'rad-001-167', 'rad-065-167', 'rad-042-167', 'rad-034-167'];
const viewport = { width: 1280, height: 800 };
const server = await playbackServer();
const origin = new URL(server.resolvedUrls.local[0]).origin;

function installCamera(model) {
  localStorage.setItem('riftbound_model_preference', JSON.stringify(model));
  window.events = [];
  window.reportScan = (type, { result }) => {
    if (['observation', 'accepted', 'queued'].includes(type)) {
      window.events.push({ type, id: result?.cardData?.id, time: performance.now(), path: result?.acceptanceDecision?.path });
    }
  };
  const camera = window.cameraFixture = { image: new Image(), id: null };
  Object.defineProperty(navigator, 'mediaDevices', { value: {
    enumerateDevices: async () => [{ kind: 'videoinput', deviceId: 'fixture', label: 'Synthetic' }],
    getUserMedia: async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1920;
      canvas.height = 1080;
      const ctx = canvas.getContext('2d');
      const draw = () => {
        ctx.fillStyle = '#363943';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        if (!camera.id) return;
        ctx.drawImage(camera.image, 660, 120, 600, 838);
        if (!camera.drawn) {
          window.events.push({ type: 'show', id: camera.id, time: performance.now() });
          camera.drawn = true;
        }
      };
      draw();
      camera.stream = canvas.captureStream(30);
      const timer = setInterval(() => camera.stream.active ? draw() : clearInterval(timer), 34);
      return camera.stream;
    },
  } });
}

async function downloadBackup(page) {
  await page.locator('nav').getByText('Settings').click();
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByText('Download JSON backup', { exact: true }).click(),
  ]);
  const buffer = await readFile(await file.path());
  return { buffer, ...JSON.parse(buffer) };
}

async function testStorage(page) {
  await page.addInitScript(() => {
    if (localStorage.getItem('riftbound_library_migrated_v1')) return;
    const cardData = { id: 'rad-001-167', set: 'RAD', name: 'Fixture' };
    localStorage.setItem('riftbound_pending_cards', JSON.stringify([{ cardData, quantity: 5, foil: true }]));
    localStorage.setItem('riftbound_scan_set_filter', JSON.stringify(['RAD']));
  });
  await page.goto(origin);
  const before = await downloadBackup(page);
  assert.deepEqual(before.preferences.scanSetFilter, ['RAD']);
  assert.equal(before.data.pendingCards[0].quantity, 5);
  await page.locator('nav').getByText('Scan', { exact: true }).click();
  await page.getByRole('button', { name: 'Add all', exact: true }).click();
  await page.getByText('Undo last move to collection').waitFor();
  await page.reload();
  const after = await downloadBackup(page);
  assert.deepEqual(after.data.scannedCards, before.data.pendingCards);
  assert.equal(after.data.pendingCards.length, 0);
  page.once('dialog', dialog => dialog.accept());
  await page.locator('input[accept=".json,application/json"]').setInputFiles({
    name: 'restore.json', mimeType: 'application/json', buffer: before.buffer,
  });
  await page.getByText('Undo last restore').waitFor();
  await page.reload();
  const restored = await downloadBackup(page);
  assert.equal(restored.data.scannedCards.length, 0);
  assert.deepEqual(restored.data.pendingCards.map(row => [row.cardData.id, row.quantity, row.foil]), [['rad-001-167', 5, true]]);
  assert.deepEqual(restored.preferences, before.preferences);
  console.log('Verified migration, transfer, JSON restore and reload.');
}

async function testCamera(page, model) {
  await page.addInitScript(installCamera, model);
  const modelUrl = '/models/yolo11n-obb-riftbound' + (model === 'quantized' ? '-q8' : '') + '.onnx';
  const loaded = page.waitForResponse(response => response.url().endsWith(modelUrl) && response.ok());
  await page.goto(origin);
  await loaded;
  await page.getByText('Enable Camera', { exact: true }).click();
  await page.locator('button[title="Start auto-scan"]').click();
  await page.waitForTimeout(1000);
  for (const id of printings) {
    await page.evaluate(async printing => {
      const cam = window.cameraFixture;
      cam.image.src = '/cards/' + printing + '.webp';
      await cam.image.decode();
      cam.drawn = false;
      cam.id = printing;
    }, id);
    await page.waitForFunction(printing => window.events.some(e => e.id === printing && e.type === 'queued'), id,
      { timeout: 15000 });
    await page.evaluate(() => { window.cameraFixture.id = null; });
    await page.waitForTimeout(750);
  }
  const { data } = await downloadBackup(page);
  await page.waitForFunction(() => window.cameraFixture.stream.active === false);
  assert.deepEqual(data.pendingCards.map(row => [row.cardData.id, row.quantity]), printings.map(id => [id, 1]));
  const events = await page.evaluate(() => window.events);
  assert.deepEqual(events.filter(e => e.type === 'accepted').map(e => e.id), printings);
  return printings.map(id => {
    const at = type => events.find(e => e.type === type && e.id === id).time;
    return {
      model, id,
      firstCandidateMs: Math.round(at('observation') - at('show')),
      candidateToLockMs: Math.round(at('accepted') - at('observation')),
      displayToLockMs: Math.round(at('accepted') - at('show')),
      displayToCommitMs: Math.round(at('queued') - at('show')),
    };
  });
}

let browser;
try {
  browser = await chromium.launch({ channel: 'msedge', headless: true });
  const errors = [];
  const timings = [];
  for (const mode of ['storage', 'quantized', 'quantized', 'normal']) {
    const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      return url.origin === origin || url.protocol === 'data:' ? route.continue() : route.abort();
    });
    try {
      if (mode === 'storage') await testStorage(page);
      else {
        const rows = await testCamera(page, mode);
        timings.push(...rows);
        console.table(rows);
      }
    } catch (error) {
      console.error(mode, errors, await page.evaluate(() => window.events?.slice(-5)));
      throw error;
    } finally { await page.close(); }
  }
  for (const model of ['quantized', 'normal']) {
    const rows = timings.filter(row => row.model === model);
    const median = key => {
      const sorted = rows.map(row => row[key]).sort((a, b) => a - b);
      return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
    };
    console.log(model, 'median milliseconds', {
      candidateToLock: median('candidateToLockMs'), displayToLock: median('displayToLockMs'),
      displayToCommit: median('displayToCommitMs'), slowestLock: Math.max(...rows.map(row => row.displayToLockMs)),
    });
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await server.close();
}
