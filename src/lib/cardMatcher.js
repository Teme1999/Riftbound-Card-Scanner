/**
 * Card Matcher — Identifies cards using artwork color and spatial correlation.
 * Used by both camera mode (useCardDetection) and upload mode (ScanTab).
 */

import { convertFileSrc } from '@tauri-apps/api/core';
import { loadMatcherDatabase, saveMatcherDatabase } from './indexedDB.js';
import { isDesktopRuntime, resolveAppUrl } from './runtime.js';
import { describeFeatures, compareFeatures } from './cardSimilarity.js';
import { summarizeScanSetCoverage } from './scanSets.js';
import { areaColorGrid } from './cardFeatures.js';
import { describeLocalArtwork, compareLocalArtwork, compareAlignedArtwork, artworkDetailScore } from './localArtwork.js';

const HASHES_URL = resolveAppUrl(`/card-hashes.json?v=${__BUILD_TIME__}`);
const isDevelopment = import.meta.env.DEV;
const debugLog = (...args) => {
  if (isDevelopment) {
    console.log(...args);
  }
};

// Artwork crop region (portrait card) — excludes frame, name bar, text/stats
const ART_TOP = 0.05;
const ART_BOTTOM = 0.55;
const ART_LEFT = 0.05;
const ART_RIGHT = 0.95;

/**
 * Get the local image URL for a card by its ID.
 * @param {string} cardId - The card ID (e.g., "ogn-001-298")
 * @returns {string} - Local image path (e.g., "/cards/ogn-001-298.webp")
 */
export function getCardImageUrl(cardId) {
  return `/cards/${cardId}.webp`;
}

export function resolveCardImageSource(source, cardId = null) {
  const fallback = cardId ? getCardImageUrl(cardId) : '';
  const candidate = source || fallback;
  if (!candidate) return '';

  if (/^https?:/i.test(candidate)) {
    return fallback ? resolveAppUrl(fallback) : '';
  }

  if (/^(data:|blob:|asset:|tauri:)/i.test(candidate)) {
    return candidate;
  }

  if (candidate.startsWith('/')) {
    return resolveAppUrl(candidate);
  }

  if (isDesktopRuntime()) {
    return convertFileSrc(candidate);
  }

  return candidate;
}

export function normalizeScanSetFilter(setFilter) {
  if (!setFilter) return [];

  if (Array.isArray(setFilter)) {
    return setFilter
      .map((value) => String(value || '').trim().toUpperCase())
      .filter((value) => value && value !== 'ALL');
  }

  if (setFilter instanceof Set) {
    return [...setFilter]
      .map((value) => String(value || '').trim().toUpperCase())
      .filter((value) => value && value !== 'ALL');
  }

  const normalized = String(setFilter || '').trim().toUpperCase();
  if (!normalized || normalized === 'ALL') return [];
  return [normalized];
}

export function filterCardsBySet(cards, setFilter) {
  const selectedSets = normalizeScanSetFilter(setFilter);
  if (selectedSets.length === 0) {
    return cards;
  }

  const selectedSetLookup = new Set(selectedSets);
  return cards.filter((card) => selectedSetLookup.has(String(card.set || '').toUpperCase()));
}

// Validate the original values before Float32Array can coerce invalid JSON
// (e.g. null or numeric strings) into apparently valid feature samples.
function normalizeDatabase(database) {
  const { gridSize, cards } = database || {};
  if (!Number.isSafeInteger(gridSize) || gridSize < 3 || !Array.isArray(cards) || !cards.length) {
    throw new Error('Invalid card-hashes.json grid size or empty card list.');
  }
  const size = gridSize * gridSize * 3;
  const ids = new Set();
  const normalized = cards.map((card, index) => {
    if (typeof card?.id !== 'string' || !/^[a-z0-9][a-z0-9._-]{0,159}$/i.test(card.id) || ids.has(card.id)) {
      throw new Error('Invalid or duplicate card ID at row ' + (index + 1) + '.');
    }
    ids.add(card.id);
    if (typeof card.name !== 'string' || !card.name.trim() || typeof card.set !== 'string' || !card.set.trim() ||
      ['code', 'collectorNumber', 'rarity', 'type', 'imageUrl'].some(key => card[key] != null && typeof card[key] !== 'string')) {
      throw new Error('Invalid metadata for card ' + card.id + '.');
    }
    const { f, featureStats, localArtwork, broadArtwork, ...metadata } = card;
    if ((!Array.isArray(f) && !(f instanceof Float32Array)) || f.length !== size) {
      throw new Error('Wrong feature vector size for card ' + card.id + '.');
    }
    for (let i = 0; i < size; i++) {
      if (!Number.isFinite(f[i]) || f[i] < 0 || f[i] > 1) {
        throw new Error('Invalid feature sample for card ' + card.id + '.');
      }
    }
    // Drop descriptors from earlier desktop snapshots. They are derived from f.
    return { ...metadata, f: f instanceof Float32Array ? f : new Float32Array(f) };
  });
  return { gridSize, cards: normalized };
}

// Desktop updates contain only new cards and repaired image references.
export function mergeCardDatabases(existing, update) {
  if (existing.gridSize !== update?.gridSize) {
    throw new Error('Card database update uses an incompatible feature grid.');
  }
  if (Array.isArray(update.cards) && update.cards.length === 0) return null;
  const additions = normalizeDatabase(update);
  const byId = new Map(existing.cards.map(card => [card.id, card]));
  for (const card of additions.cards) {
    const current = byId.get(card.id);
    byId.set(card.id, current ? { ...current, imageUrl: card.imageUrl, f: card.f } : card);
  }
  return { gridSize: existing.gridSize, cards: [...byId.values()] };
}

// Supplement an imported database after an app update, preserving newer local
// records and image paths. Different feature grids cannot be mixed.
export function supplementWithBundledCards(local, bundled) {
  if (local.gridSize !== bundled.gridSize) return local;
  const remaining = new Map(bundled.cards.map(card => [card.id, card]));
  let refreshed = false;
  const cards = local.cards.map(card => {
    const packaged = remaining.get(card.id);
    remaining.delete(card.id);
    // HTTP gallery references resolve to the *bundled* WebP. Refresh its
    // feature grid with the image, without replacing imported metadata or
    // the features of locally downloaded images.
    if (!packaged || !/^https?:/i.test(card.imageUrl) ||
        !/^https?:/i.test(packaged.imageUrl) || card.imageUrl === packaged.imageUrl) return card;
    refreshed = true;
    return { ...card, imageUrl: packaged.imageUrl, f: packaged.f };
  });
  return refreshed || remaining.size ? { ...local, cards: [...cards, ...remaining.values()] } : local;
}

class CardMatcher {
  constructor() {
    this.cards = [];
    this.gridSize = 8;
    this.ready = false;
    this._tmpCanvas = null;
    this.databaseSource = 'bundled';
    this.databaseUpdatedAt = null;
    this.databaseSetCoverage = summarizeScanSetCoverage();
  }

  async initialize() {
    this.ready = false;
    this.cards = [];
    this.databaseSource = 'bundled';
    this.databaseUpdatedAt = null;
    this.databaseSetCoverage = summarizeScanSetCoverage();

    // Read independently, then derive descriptors only once for the final set.
    const [local, bundled] = await Promise.all([
      loadMatcherDatabase().then(record => record && {
        database: normalizeDatabase(record.database), updatedAt: record.updatedAt,
      }).catch(error => {
        console.warn('[CardMatcher] Could not load local database:', error);
        return null;
      }),
      fetch(HASHES_URL).then(async response => {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return normalizeDatabase(await response.json());
      }).catch(error => {
        console.warn('[CardMatcher] Could not load bundled database:', error);
        return null;
      }),
    ]);
    if (!local && !bundled) {
      throw new Error('Missing or invalid card hash database at /card-hashes.json. Import a generated card-hashes.json file from this PC.');
    }
    const selected = local && bundled
      ? supplementWithBundledCards(local.database, bundled)
      : local?.database || bundled;
    this._applyDatabase(selected);
    if (local) {
      this.databaseSource = 'local';
      this.databaseUpdatedAt = local.updatedAt || null;
      if (selected !== local.database) {
        try {
          const saved = await saveMatcherDatabase(selected);
          this.databaseUpdatedAt = saved.updatedAt || this.databaseUpdatedAt;
        } catch (error) {
          console.warn('[CardMatcher] Supplemented cards available for this session only:', error);
        }
      }
    }
  }

  getUpdateRequest() {
    // Only Windows filesystem paths refer to downloaded cache files. Bundled
    // gallery URLs and /cards/ paths must never trigger a cache repair.
    return {
      gridSize: this.gridSize,
      existingCardIds: this.cards.map(card => card.id),
      cachedCardIds: this.cards.filter(card => /^(?:[a-z]:[\\/]|\\\\)/i.test(card.imageUrl)).map(card => card.id),
    };
  }

  _applyDatabase(database) {
    this.revision = (this.revision || 0) + 1;
    this._tmpCanvas = null;
    this.gridSize = database.gridSize;
    this.cards = (database.cards || []).map((card) => {
      const f = card.f instanceof Float32Array ? card.f : new Float32Array(card.f);
      return { ...card, f, featureStats: describeFeatures(f), localArtwork: describeLocalArtwork(f, this.gridSize),
        broadArtwork: describeLocalArtwork(f,this.gridSize,{radius:Math.max(1,Math.round(this.gridSize/4))}) };
    });
    this.databaseSetCoverage = summarizeScanSetCoverage(this.cards);
    this.ready = true;
  }

  async setDatabase(database) {
    const normalized = normalizeDatabase(database);
    const savedRecord = await saveMatcherDatabase(normalized);
    this._applyDatabase(normalized);
    this.databaseSource = 'local';
    this.databaseUpdatedAt = savedRecord.updatedAt || null;
    debugLog(`[CardMatcher] Database updated locally (${this.cards.length} cards)`);
  }

  /**
   * Identify a card from a cropped canvas using the shared artwork ranking.
   *
   * @param {HTMLCanvasElement} cropCanvas - De-rotated card crop
   * @returns {{ card: object, similarity: number, secondBestSim: number } | null}
   */
  identify(cropCanvas, options = {}) {
    const ranked = this.rank(cropCanvas, { ...options, limit: 2 });
    return ranked.length ? { ...ranked[0], secondBestSim: ranked[0].secondBestSim ?? ranked[1]?.similarity ?? 0 } : null;
  }

  rank(cropCanvas, { areaSampling = false, ...options } = {}) {
    if (!this.ready || !this.cards.length) return [];
    return this.rankFeatures(this._computeColorGrid(this._cropArtwork(cropCanvas), { areaSampling }), options);
  }

  // A set-filtered search and a full-database printing check use exactly the
  // same pixels. The caller owns this function for one immutable camera crop.
  createCropRanker(cropCanvas) {
    if (!this.ready || !this.cards.length) return () => [];
    const revision = this.revision;
    const features = this._computeColorGrid(this._cropArtwork(cropCanvas), { areaSampling: true });
    return options => this.revision === revision ? this.rankFeatures(features, options) : [];
  }

  rankFeatures(features, { setFilter, limit = 3, localStructure = false, alignLocal = true, requiredIds = null } = {}) {
    if (!this.ready) return [];
    const featureStats = describeFeatures(features);
    if (!featureStats || featureStats.structureNorm < 1e-8) return [];
    let ranked = [];
    const required = requiredIds && new Set(requiredIds), requested = [];
    const local = localStructure ? describeLocalArtwork(features, this.gridSize) : null;
    const broad = local ? describeLocalArtwork(features,this.gridSize,{radius:Math.max(1,Math.round(this.gridSize/4))}) : null;
    const broadRanked=[],poolLimit=Math.max(32,limit);
    const insert=(list,entry,score,maximum)=>{
      const index=list.findIndex(candidate=>score(candidate)<score(entry));
      if(index>=0)list.splice(index,0,entry);else if(list.length<maximum)list.push(entry);
      if(list.length>maximum)list.length=maximum;
    };
    let bestLegacy = null, secondLegacy = 0;
    for (const card of filterCardsBySet(this.cards, setFilter)) {
      if (!card.featureStats || card.f.length !== features.length) continue;
      const scores = compareFeatures(features, card.f, featureStats, card.featureStats);
      const entry = { card, ...scores };
      if (required?.has(card.id)) requested.push(entry);
      if (local) {
        entry.localStructureSimilarity = compareLocalArtwork(local, card.localArtwork);
        entry.broadStructureSimilarity = compareLocalArtwork(broad,card.broadArtwork);
      }
      if (!bestLegacy || scores.similarity > bestLegacy.similarity) { secondLegacy = bestLegacy?.similarity ?? 0; bestLegacy = entry; }
      else secondLegacy = Math.max(secondLegacy, scores.similarity);
      if (required) continue;
      insert(ranked,entry,candidate=>local?candidate.localStructureSimilarity:candidate.similarity,local?poolLimit:limit);
      if(local)insert(broadRanked,entry,candidate=>candidate.broadStructureSimilarity,poolLimit);
    }
    if (required) return requested.map(entry => ({ ...entry, secondBestSim: entry.card.id === bestLegacy?.card.id ? secondLegacy : bestLegacy?.similarity || 0 }));
    if (local) {
      ranked=[...new Set([...ranked,...broadRanked])];
      for(const entry of ranked){
        const alignment=alignLocal ? compareAlignedArtwork(local,entry.card.localArtwork,broad,entry.card.broadArtwork,this.gridSize) : null;
        if(alignment){entry.alignedArtworkSimilarity=alignment.similarity;entry.artworkAlignment={dx:alignment.dx,dy:alignment.dy,overlap:alignment.overlap};}
        entry.secondBestSim=entry.card.id===bestLegacy.card.id?secondLegacy:bestLegacy.similarity;
      }
      const rankScore = entry => alignLocal ? artworkDetailScore(entry) : Math.max(entry.localStructureSimilarity, entry.broadStructureSimilarity);
      ranked.sort((a,b)=>rankScore(b)-rankScore(a));ranked.length=Math.min(limit,ranked.length);
    }
    return ranked;
  }

  _cropArtwork(canvas) {
    const w = canvas.width, h = canvas.height;
    const sx = Math.round(w * ART_LEFT);
    const sy = Math.round(h * ART_TOP);
    const sw = Math.round(w * (ART_RIGHT - ART_LEFT));
    const sh = Math.round(h * (ART_BOTTOM - ART_TOP));
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    c.getContext('2d').drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);
    return c;
  }

  _equalizeHistogram(data) {
    for (let ch = 0; ch < 3; ch++) {
      const hist = new Uint32Array(256);
      for (let i = ch; i < data.length; i += 4) hist[data[i]]++;
      const cdf = new Uint32Array(256);
      cdf[0] = hist[0];
      for (let i = 1; i < 256; i++) cdf[i] = cdf[i - 1] + hist[i];
      let cdfMin = 0;
      for (let i = 0; i < 256; i++) {
        if (cdf[i] > 0) { cdfMin = cdf[i]; break; }
      }
      const totalPixels = data.length / 4;
      const denom = totalPixels - cdfMin;
      if (denom > 0) {
        for (let i = ch; i < data.length; i += 4) {
          data[i] = ((cdf[data[i]] - cdfMin) * 255 / denom + 0.5) | 0;
        }
      }
    }
  }

  _computeColorGrid(canvas, { areaSampling = false } = {}) {
    const w = canvas.width, h = canvas.height;
    if (!this._eqCanvas) this._eqCanvas = document.createElement('canvas');
    this._eqCanvas.width = w;
    this._eqCanvas.height = h;
    const eqCtx = this._eqCanvas.getContext('2d');
    eqCtx.drawImage(canvas, 0, 0);
    const fullData = eqCtx.getImageData(0, 0, w, h);
    this._equalizeHistogram(fullData.data);
    if (areaSampling) return areaColorGrid(fullData, this.gridSize);
    eqCtx.putImageData(fullData, 0, 0);

    if (!this._tmpCanvas) {
      this._tmpCanvas = document.createElement('canvas');
      this._tmpCanvas.width = this.gridSize;
      this._tmpCanvas.height = this.gridSize;
    }
    const ctx = this._tmpCanvas.getContext('2d');
    ctx.drawImage(this._eqCanvas, 0, 0, this.gridSize, this.gridSize);
    const data = ctx.getImageData(0, 0, this.gridSize, this.gridSize).data;
    const features = new Float32Array(this.gridSize * this.gridSize * 3);
    for (let i = 0, j = 0; i < data.length; i += 4) {
      features[j++] = data[i] / 255;
      features[j++] = data[i + 1] / 255;
      features[j++] = data[i + 2] / 255;
    }
    return features;
  }

}

let matcherInstance = null;

export function getMatcher() {
  if (!matcherInstance) {
    matcherInstance = new CardMatcher();
  }
  return matcherInstance;
}


export default CardMatcher;
