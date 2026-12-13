import cv from '@techstark/opencv-js';
import { createVisualGeometry } from '../lib/cardVisualGeometry.js';
import { strongVisualGeometry } from '../lib/cardVisualProof.js';
import { loadVisualReference } from '../lib/cardVisualReference.js';

// OpenCV 4's module is a thenable, not a Promise. Awaiting it directly can
// recursively assimilate the module forever. Resolve readiness without a value.
const ready = new Promise(resolve => { if(cv.Mat)resolve();else cv.onRuntimeInitialized=()=>resolve(); });
let engine,fullRuneEngine;
const references = new Map();
const MAX_REFERENCES = 96;
// A rune follow-up compares the identical top crop with two different masks.
// Hand off only the ordinary mask's descriptors and scores to the immediate
// next request. The expanded mask and full card still need fresh extraction.
let interior;
function takeInterior(data) {
  const saved = interior;
  if (!saved) return null;
  interior = null;
  clearTimeout(saved.timer);
  if (data.rune && data.topImage && data.frameId === saved.frameId && data.interiorRequestId === saved.id) return saved;
  saved.source.dispose();
  return null;
}
function saveInterior(data, source, comparisons, pairs) {
  const scores = new Map(data.candidates.map((entry, index) => {
    const { layout, ...score } = comparisons[index];
    return [entry.key, { score, pairs: pairs[index] }];
  }));
  const saved = { id: data.id, frameId: data.frameId, source, scores };
  // The verifier may abandon a frame on timeout or a camera change.
  saved.timer = setTimeout(() => {
    if (interior === saved) {
      interior = null;
      saved.source.dispose();
    }
  }, 1500);
  interior = saved;
}
function referencePixels(bitmap, full) {
  const height = full ? 600 : 336;
  const ctx = new OffscreenCanvas(432, height).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, Math.round(bitmap.width*.05), Math.round(bitmap.height*.05),
    Math.round(bitmap.width*.9), Math.round(bitmap.height*(full ? .86 : .5)), 0, 0, 432, height);
  return ctx.getImageData(0, 0, 432, height);
}

async function prepareReferences(data, fullRune, saved, stillIdle = null) {
  const requested = new Map(), missing = new Map();
  function requireView(entry, layout) {
    const key = JSON.stringify([entry.id, entry.key || entry.url, entry.fallbackUrl]);
    const cacheKey = key + ':' + layout;
    if (requested.has(cacheKey)) return requested.get(cacheKey);
    const view = { layout, value: references.get(cacheKey) };
    requested.set(cacheKey, view);
    if (!view.value) {
      if (!missing.has(key)) missing.set(key, { entry, views: [] });
      missing.get(key).views.push(view);
    }
    return view;
  }
  const refs = data.candidates.map(entry => {
    const score = entry.key && saved?.scores.get(entry.key);
    const ordinaryScore = score?.score.id === entry.id ? score : null;
    return { entry, ordinaryScore,
      primary: requireView(entry, fullRune ? 'full' : data.rune ? 'expanded' : 'ordinary'),
      ordinary: data.rune && !ordinaryScore ? requireView(entry, 'ordinary') : null,
      expanded: fullRune ? requireView(entry, 'expanded') : null };
  });
  // All descriptors used by a single request must fit at the MRU end together.
  if (requested.size > MAX_REFERENCES) throw new Error('Too many visual reference descriptors');
  if (stillIdle && (!missing.size || references.size + requested.size > MAX_REFERENCES)) return;
  if (missing.size) {
    const groups = [...missing.values()];
    // Fetches never touch the cache. Wait for every bitmap so a late decode
    // cannot leak or mutate the next request's references after a failure.
    const decoded = await Promise.allSettled(groups.map(group => loadVisualReference(group.entry)));
    try {
      // A foreground request may have used or evicted those references
      // during the fetch. Never publish stale cache entries or touch its Mats.
      if (stillIdle && !stillIdle()) return;
      const failure = decoded.find(item => item.status === 'rejected');
      if (failure) throw failure.reason;
      for (const [i, group] of groups.entries()) {
        const { bitmap, source } = decoded[i].value;
        let topPixels;
        for (const view of group.views) {
          const full = view.layout === 'full';
          // Ordinary and expanded masks sample identical top pixels. Keep
          // distinct descriptors and compute the full view at its own scale.
          const image = full ? referencePixels(bitmap, true) : (topPixels ??= referencePixels(bitmap, false));
          view.value = (full ? fullRuneEngine : engine).extract(image, { rune: view.layout !== 'ordinary' });
          view.value.referenceSource = source;
          if (full) view.value.referenceHeight = bitmap.height;
        }
      }
    } catch (error) {
      for (const { views } of groups) for (const view of views) view.value?.dispose();
      throw error;
    } finally {
      for (const item of decoded) if (item.status === 'fulfilled') item.value.bitmap.close();
    }
  }
  for (const [key, view] of requested) {
    references.delete(key);
    references.set(key, view.value);
  }
  while (references.size > MAX_REFERENCES) {
    const [old, item] = references.entries().next().value;
    references.delete(old);
    item.dispose();
  }
  return refs;
}

// Use the gaps between comparisons to prepare one local rune at a time.
// The foreground never awaits speculative I/O. Only descriptor extraction
// (synchronous for one card) can overlap the arrival of the next message.
let generation = 0, busy = false, preparing = false, queue = [], timer;
function schedulePreparation() {
  if (busy || preparing || !queue.length || timer != null) return;
  timer = setTimeout(async () => {
    timer = null;
    if (busy || !queue.length) return;
    const current = generation, entry = queue.shift();
    preparing = true;
    try {
      await prepareReferences({ rune: true, candidates: [entry] }, true, null, () => current === generation);
    } catch { /* Missing references must still be checked in the actual comparison. */ }
    finally {
      preparing = false;
      schedulePreparation();
    }
  }, 35);
}
self.onmessage=async({data})=>{
  generation++;
  if (data.type === 'prepare-runes') {
    queue = data.candidates;
    schedulePreparation();
    return;
  }
  busy = true;
  const saved = takeInterior(data);
  let source,alternate=saved?.source,top;
  try {
    await ready;engine ||= createVisualGeometry(cv);
    if(data.type==='warm'){self.postMessage({id:data.id,ready:true});return;}
    const start=performance.now();
    const fullRune=Boolean(data.rune&&data.topImage);
    if(fullRune)fullRuneEngine ||= createVisualGeometry(cv,{fullRune:true});
    const owned=fullRune?fullRuneEngine:engine;
    // Prepare references concurrently; the descriptor comparisons themselves
    // are serial and deterministic. The caller owns the one-job queue.
    const refs = await prepareReferences(data, fullRune, saved);
    source=owned.extract(data.image,{rune:data.rune});
    const pairs = refs.map(({entry, ordinaryScore}) => ordinaryScore?.pairs || (entry.isRune ? [] : undefined));
    const fullPairs = fullRune ? refs.map(() => []) : null;
    let comparisons = refs.map(({entry, primary}, i) => ({
      ...owned.compare(source, primary.value, entry.id, data.rune ? fullPairs?.[i] : pairs[i]),
      layout: fullRune ? 'rune-full' : 'interior',
    }));
    if (data.rune) {
      alternate ||= engine.extract(data.topImage || data.image);
      const original = refs.map(({entry, ordinaryScore, ordinary}, i) =>
        ordinaryScore?.score || engine.compare(alternate, ordinary.value, entry.id, pairs[i]));
      if (fullRune) top = engine.extract(data.topImage, { rune: true });
      comparisons = comparisons.map((value, i) => {
        const choices = [value, original[i]];
        if (fullRune) {
          const additional = [];
          choices.push({ ...engine.compare(top, refs[i].expanded.value, value.id, additional), layout: 'rune-top' });
          if (pairs[i]?.length && additional.length) {
            const combined = engine.combine(pairs[i], additional, fullPairs[i], value.id,
              data.cropHeight, refs[i].primary.value.referenceHeight);
            if (combined) choices.push({ ...combined, layout: 'rune-combined' });
          }
        }
        choices.sort((a,b) => Number(strongVisualGeometry(b)) - Number(strongVisualGeometry(a)) || b.inliers - a.inliers);
        return {...choices[0],maxInliers:Math.max(...choices.map(c=>c.inliers)),
          registeredGeometry:fullRune?value:undefined,registeredArtwork:value.registeredArtwork};
      });
    } else if (data.frameId != null && comparisons.length) {
      const best = comparisons.reduce((a, b) => b.inliers > a.inliers ? b : a);
      if (data.candidates.some(entry => entry.id === best.id && entry.isRune)) {
        saveInterior(data, source, comparisons, pairs);
        source = null;
      }
    }
    self.postMessage({id:data.id,comparisons,workerMs:performance.now()-start,
      fallbackReferenceIds:refs.filter(ref=>ref.primary.value.referenceSource==='bundled-fallback').map(ref=>ref.entry.id)});
  }catch(error){self.postMessage({id:data.id,error:String(error?.message||error),referenceId:error?.referenceId});}
  finally{
    source?.dispose();alternate?.dispose();top?.dispose();
    busy = false;
    schedulePreparation();
  }
};
