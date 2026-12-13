import test from 'node:test';
import assert from 'node:assert/strict';
import { strongVisualGeometry, selectVisualProof, visualIdentityAmbiguities, hasStrongVisualProof, canReuseVisualBox } from '../src/lib/cardVisualProof.js';
import { assessScanAcceptance } from '../src/lib/scanAcceptance.js';
import { createRuntime } from './helpers/runtime.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeCspOpenCv } from '../scripts/opencv-csp.mjs';
import { verifyVisualRuntime } from './helpers/visual-csp-runtime.mjs';
import { loadVisualReference } from '../src/lib/cardVisualReference.js';
import { createVisualGeometry, distinctRunePairs } from '../src/lib/cardVisualGeometry.js';

const card={id:'rad-099',name:'Suave Negotiator'};
const geometry={id:card.id,good:70,inliers:60,ratio:.85,coverage:.55,referenceCoverage:.51,spanX:.8,spanY:.8,error:.8,validProjection:true};
const proof=(frameId=1)=>selectVisualProof([geometry,{id:'other',inliers:7}],{frameId,uniqueIdentity:true});
const frame=(id)=>({cardData:card,frameId:id,capturedAt:id*100,confidence:.99,similarity:.76,similarityGap:.01,
  minSimilarity:.9,quality:{acceptable:true,score:.9},matched:true,visualVerification:proof(id),recognitionEpoch:'camera:1',
  textVerification:{status:'pending',sourceFrameIds:[]}});

test('a detector proposal cannot use coarse artwork alone, even with very high similarity',()=>{
  const coarse={...frame(1),detectorProposal:true,similarity:.99,similarityGap:.20,
    visualVerification:undefined,textVerification:undefined};
  assert.equal(assessScanAcceptance(coarse).reason,'detector-unconfirmed');
  assert.equal(assessScanAcceptance({...coarse,detectorProposal:false}).eligible,true);
  const verified={...coarse,visualVerification:proof(1)};
  assert.equal(assessScanAcceptance(verified).path,'verified-artwork-geometry');
  assert.equal(verified.similarity,.99);
  assert.equal(assessScanAcceptance({...verified,quality:{acceptable:false}}).eligible,false);
  assert.equal(assessScanAcceptance({...verified,textVerification:{status:'conflict'}}).eligible,false);
});

test('unique alternate rune art uses global printing geometry; shared art and hidden rivals still need text',async()=>{
  const alt={id:'rad-alt',name:'Order Rune',type:'rune',set:'RAD'},
    base={id:'rad-base',name:alt.name,type:'rune',set:'RAD'},
    foreign={id:'ogn-base',name:alt.name,type:'rune',set:'OGN'},
    background={id:'background',name:'Other Card',set:'RAD'};
  const ranked=[alt,background].map(card=>({card,similarity:.71,secondBestSim:.8}));
  const family=[alt,base,foreign].map(card=>({card,similarity:.71,secondBestSim:.8}));
  const runtime=createRuntime({globals:{document:{createElement:()=>({getContext:()=>({drawImage(){},
    getImageData:()=>({data:new Uint8ClampedArray(4)})})})}}});
  const {CardVisualVerifier}=runtime.load('src/lib/cardVisualVerifier.js');
  for(const scenario of ['unique','shared','other-mask','missing','foreign-winner','near-art-outside-family']){
    const all=[alt,base,foreign,background];
    if(scenario==='near-art-outside-family'){
      alt.f=new Float32Array([.1,.2,.4,.8,.3,.2]);
      all.push({id:'hidden-lookalike',name:'Different Name',f:new Float32Array(alt.f),set:'VEN'});
    }else delete alt.f;
    const verifier=new CardVisualVerifier();verifier.ready=true;const requests=[];
    verifier.request=async data=>{requests.push(data);return {id:requests.length,workerMs:1,comparisons:data.candidates
      .filter(c=>scenario!=='missing'||c.id!==foreign.id).map(c=>{
        if(c.id===alt.id)return {...geometry,id:c.id};
        if(scenario==='unique'&&c.id===background.id)return {id:c.id,inliers:27};
        if(scenario==='foreign-winner'&&c.id===foreign.id)return {...geometry,id:c.id,inliers:100};
        return {id:c.id,inliers:scenario==='shared'&&c.id===foreign.id?60:3,
          maxInliers:scenario==='other-mask'&&c.id===base.id?55:3};
      })};};
    const result=await verifier.verify({width:630,height:880},{matcher:{cards:all,
      rank:(_crop,options)=>options.requiredIds?family:ranked},setFilter:['RAD'],frameId:1});
    assert.equal(requests.length,2);
    assert.equal(requests[0].candidates.find(c=>c.id===alt.id).isRune,true);
    assert.equal(requests[0].frameId,1);
    assert.equal(requests[1].frameId,1);
    assert.equal(requests[1].interiorRequestId,1);
    assert.ok(requests[1].candidates.some(c=>c.id===foreign.id));
    if(scenario==='unique'){
      assert.equal(result.proof.status,'verified');assert.equal(result.match.card.id,alt.id);
      assert.equal(result.match.similarity,.71);assert.equal(result.match.secondBestSim,.8);
      assert.equal(result.proof.printingIdentity,'compared');
      assert.equal(result.proof.runnerCardId,background.id);assert.equal(result.proof.runnerInliers,27);
    }else{
      assert.notEqual(result.proof.status,'verified',scenario);assert.equal(result.match,undefined,scenario);
    }
  }
});

function texturedDocument() {
  const data = Uint8ClampedArray.from({ length: 64 * 88 * 4 }, (_, i) => i % 9 ? 50 : 210);
  return { createElement: () => ({ getContext: () => ({
    drawImage() {}, translate() {}, rotate() {}, getImageData: () => ({ width: 64, height: 88, data }),
  }) }) };
}

test('agreeing weak rune comparisons preserve a provisional printing without proving or accepting it', async () => {
  const runtime = createRuntime({ globals: { document: texturedDocument() } });
  const { CardVisualVerifier } = runtime.load('src/lib/cardVisualVerifier.js');
  const { recognizeCard, buildRecognitionResult } = runtime.load('src/lib/cardRecognition.js');
  const alt = { id: 'rad-alt', set: 'RAD', type: 'rune', name: 'Order Rune' };
  const base = { ...alt, id: 'rad-base' }, hidden = { ...alt, id: 'ogn-base', set: 'OGN' };
  const matcher = {
    ready: true, cards: [alt, base, hidden, card],
    rank: (_, options) => (options.requiredIds ? [base, alt, hidden] : [alt, card])
      .map(value => ({ card: value, similarity: value === alt ? .99 : .65, secondBestSim: value === alt ? .65 : .99 })),
  };
  const crop = { width: 300, height: 420 };
  for (const scenario of ['agree', 'disagree', 'incomplete', 'hidden-mask', 'weak-interior', 'invalid-projection']) {
    const verifier = new CardVisualVerifier();
    verifier.ready = true;
    verifier.request = async ({ rune, candidates }) => ({
      workerMs: 1, comparisons: candidates.filter(c => scenario !== 'incomplete' || c.id !== hidden.id).map(({ id }) => {
        if (id === alt.id) {
          const inliers = !rune && scenario === 'weak-interior' ? 19 : 20;
          return { ...geometry, id, good: 25, inliers, ratio: inliers / 25, validProjection: !(rune && scenario === 'invalid-projection') };
        }
        // The opposite printing wins the family pass by 2x, but lacks coverage for proof.
        if (scenario === 'disagree' && id === base.id) return { ...geometry, id, good: 50, inliers: 42, ratio: .84, coverage: .05 };
        return { id, inliers: 3, maxInliers: id === hidden.id && scenario === 'hidden-mask' ? 11 : 10 };
      }),
    });
    const result = await verifier.verify(crop, { matcher, setFilter: ['RAD'], frameId: 7 });
    assert.equal(result.proof.status, 'rune-artwork', scenario);
    assert.equal(result.proof.completeFamily, scenario !== 'incomplete');
    assert.ok(result.proof.candidates.every(c => !c.verified), scenario);
    assert.equal(result.match, undefined, scenario);
    if (scenario !== 'agree') {
      assert.equal(result.runeMatch, null, scenario);
      continue;
    }
    assert.equal(result.runeMatch.card.id, alt.id);
    assert.equal(result.runeMatch.similarity, .99);
    const recognized = await recognizeCard({ source: { frameId: 7 }, detection: { cropCanvas: crop }, matcher,
      visualVerifier: { verify: async () => result }, candidates: true });
    assert.equal(recognized.requiresTextConfirmation, true);
    const observation = buildRecognitionResult(recognized.match, recognized.quality, .9, { frameId: 7,
      visualVerification: recognized.visualVerification, requiresTextConfirmation: recognized.requiresTextConfirmation });
    assert.equal(hasStrongVisualProof(observation), false);
    assert.equal(observation.matched, false);
    assert.equal(assessScanAcceptance(observation).reason, 'reading-text');
  }
});

test('rune geometry adds distinct correspondences from shared pixels without duplicating either endpoint', () => {
  const pair = (x, y, distance) => ({ p: {x, y}, q: {x: x + 5, y}, distance });
  const ordinary = [pair(80, 120, 21)];
  const added = pair(180, 71, 20);
  const expanded = [added, pair(81, 120, 2), { ...added, q: ordinary[0].q }, { ...added, p: ordinary[0].p }];
  const full = [pair(50, 200, 3), pair(180, 74, 25), pair(95, 550, 5),
    { ...pair(65, 200, 1), q: { x: 70, y: 450 } }];
  const kept = distinctRunePairs(ordinary, expanded, full, 119, 1000);
  assert.equal(kept.length, 3);
  assert.equal(kept[0], ordinary[0]);
  assert.equal(kept[1].p.x, 50);
  assert.ok(Math.abs(kept[1].p.y - 190.376) < .001);
  assert.ok(Math.abs(kept[1].q.y - 192.6216) < .001);
  assert.equal(kept[2], added);
  assert.equal(ordinary.length, 1);
});

test('rune worker reuses the ordinary mask only on its own frame and compares every rival and mask', async () => {
  const calls = [], extracted = [], timers = new Set();
  const decoded = [], closed = [], pixels = [], referenceMasks = [];
  let reply;
  const self = { postMessage: value => { reply = value; } };
  const runtime = createRuntime({ globals: {
    self, performance: { now: () => 0 },
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn),
    OffscreenCanvas: class {
      getContext() {
        let key;
        return {
          drawImage(bitmap) { key = bitmap.key; },
          getImageData(x, y, width, height) {
            const image = { reference: true, key, height };
            pixels.push(image);
            return image;
          },
        };
      }
    },
  }, mocks: {
    '@techstark/opencv-js': { Mat: true },
    'src/lib/cardVisualReference.js': { loadVisualReference: async ({ key }) => {
      decoded.push(key);
      return { bitmap: { key, width: 400, height: 600, close() { closed.push(key); } } };
    } },
    'src/lib/cardVisualGeometry.js': { createVisualGeometry: (_cv, { fullRune } = {}) => ({
      extract(image, { rune } = {}) {
        const source = { mask: fullRune ? 'full' : rune ? 'expanded' : 'ordinary', releases: 0, dispose() { this.releases++; } };
        if (!image.reference) extracted.push(source);
        else referenceMasks.push({ image, mask: source.mask });
        return source;
      },
      compare(source, ref, id, points) {
        assert.equal(source.releases, 0);
        assert.equal(ref.releases, 0);
        assert.equal(source.mask, ref.mask);
        calls.push(source.mask + '/' + id);
        points.push(source.mask + '/' + id);
        const inliers = source.mask === 'ordinary' ? (id === 'base' ? 60 : 54) : 5;
        return { ...geometry, id, inliers };
      },
      combine(ordinary, expanded, full, id) {
        assert.equal(ordinary[0], 'ordinary/' + id);
        assert.equal(expanded[0], 'expanded/' + id);
        assert.equal(full[0], 'full/' + id);
        return { ...geometry, id, inliers: id === 'hidden' ? 58 : 66 };
      },
    }) },
  } });
  runtime.load('src/workers/cardVisual.worker.js');
  const base = { id: 'base', key: 'base:1', isRune: true };
  const other = { id: 'hidden', key: 'hidden:1', isRune: true };
  const send = async (id, frameId, followup = null, candidate = base) => {
    await self.onmessage({ data: { id, frameId, type: 'verify', image: {}, rune: followup != null,
      topImage: followup != null ? {} : undefined, interiorRequestId: followup,
      candidates: followup != null ? [candidate, other] : [base] } });
    assert.equal(reply.error, undefined);
    return JSON.parse(JSON.stringify(reply.comparisons));
  };
  await send(1, 10);
  const sameFrame = await send(2, 10, 1);
  assert.deepEqual(decoded, ['base:1', 'base:1', 'hidden:1'], 'a single decode per key in the follow-up');
  assert.deepEqual(closed, decoded);
  assert.deepEqual(pixels.filter(image => image.key === other.key).map(image => image.height), [600, 336]);
  const hidden = referenceMasks.filter(view => view.image.key === other.key);
  assert.deepEqual(hidden.map(view => view.mask), ['full', 'ordinary', 'expanded']);
  assert.equal(hidden[1].image, hidden[2].image);
  assert.deepEqual(calls, ['ordinary/base', 'full/base', 'full/hidden', 'ordinary/hidden', 'expanded/base', 'expanded/hidden']);
  assert.equal(extracted.length, 3);
  assert.equal(sameFrame[0].layout, 'rune-combined');
  assert.equal(sameFrame[1].maxInliers, 58);
  assert.equal(sameFrame[1].pairs, undefined);
  assert.equal(sameFrame[1].registeredGeometry.inliers, 5);
  assert.equal(timers.size, 0);
  for (const [frameId, requestId, candidate] of [[11, 3, base], [10, 99, base], [10, 3, { ...base, key: 'base:2' }]]) {
    calls.length = 0;
    await send(3, 10);
    assert.deepEqual(await send(4, frameId, requestId, candidate), sameFrame);
    assert.equal(calls.filter(call => call === 'ordinary/base').length, 2);
  }
  await send(5, 12);
  assert.equal(timers.size, 1);
  for (const expire of timers) expire();
  assert.ok(extracted.every(source => source.releases === 1), 'each source is released even when the frame is abandoned');
  assert.deepEqual(decoded, ['base:1', 'base:1', 'hidden:1', 'base:2'], 'only a changed revision causes a new decode');
  assert.deepEqual(closed, decoded);
});

test('a failed reference batch drains late decodes, rolls back new masks and keeps live cached views', async () => {
  const replies = [], decoded = [], closed = [], descriptors = [];
  let release, failMask = false;
  const slow = new Promise(resolve => { release = resolve; });
  const self = { postMessage: value => replies.push(value) };
  const runtime = createRuntime({ globals: {
    self, performance: { now: () => 0 },
    OffscreenCanvas: class {
      getContext() {
        let id;
        return { drawImage(bitmap) { id = bitmap.id; }, getImageData: () => ({ id }) };
      }
    },
  }, mocks: {
    '@techstark/opencv-js': { Mat: true },
    'src/lib/cardVisualReference.js': { loadVisualReference: async ({ id }) => {
      decoded.push(id);
      if (id === 'missing') throw Object.assign(new Error('missing bitmap'), { referenceId: id });
      if (id === 'late') await slow;
      return { source: id === 'fallback' ? 'bundled-fallback' : 'primary',
        bitmap: { id, width: 400, height: 600, close() { closed.push(id); } } };
    } },
    'src/lib/cardVisualGeometry.js': { createVisualGeometry: () => ({
      extract(image) {
        if (image.id === 'broken' && failMask) throw new Error('mask failure');
        const view = { id: image.id, releases: 0, dispose() { this.releases++; } };
        if (image.id) descriptors.push(view);
        return view;
      },
      compare(source, ref, id) {
        assert.equal(ref.releases, 0);
        assert.equal(ref.id, id);
        return { id, inliers: 1 };
      },
    }) },
  } });
  runtime.load('src/workers/cardVisual.worker.js');
  const send = async (ids, rune = false) => {
    await self.onmessage({ data: { id: replies.length, type: 'verify', image: {}, rune,
      topImage: rune ? {} : undefined, candidates: ids.map(id => ({ id, key: id })) } });
    return replies.at(-1);
  };
  const failed = send(['missing', 'late'], true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(replies.length, 0);
  release();
  assert.equal((await failed).referenceId, 'missing');
  assert.deepEqual(closed, ['late']);
  assert.equal(descriptors.length, 0);
  await send(['late']);
  failMask = true;
  assert.match((await send(['late', 'broken'], true)).error, /mask failure/);
  assert.deepEqual(descriptors.map(view => view.releases), [0, 1, 1]);
  assert.deepEqual(closed, ['late', 'late', 'late', 'broken']);
  failMask = false;
  const before = decoded.length;
  const retry = await send(['late', 'broken', 'fallback'], true);
  assert.equal(retry.error, undefined);
  assert.deepEqual(Array.from(retry.fallbackReferenceIds), ['fallback']);
  assert.deepEqual(decoded.slice(before), ['late', 'broken', 'fallback']);
  await send(['late', 'broken', 'fallback'], true);
  assert.equal(decoded.length, before + 3);
  for (let i = 0; i < 10; i++) {
    const result = await send(Array.from({ length: 10 }, (_, j) => 'entry-' + (i*10+j)));
    assert.equal(result.error, undefined);
  }
  assert.equal(descriptors.filter(view => !view.releases).length, 96);
  assert.ok(descriptors.slice(0, 11).every(view => view.releases === 1));
});

test('rune preparation is bounded and restarts only after a revision or a new worker', () => {
  const { CardVisualVerifier } = createRuntime().load('src/lib/cardVisualVerifier.js');
  const messages = [], verifier = new CardVisualVerifier();
  const matcher = { revision: 1, cards: [card, ...Array.from({ length: 60 }, (_, i) =>
    ({ id: 'rune-' + i, type: 'rune', set: i % 2 ? 'RAD' : 'VEN' }))] };
  const worker = { postMessage: message => messages.push(message), terminate() {} };
  verifier.worker = worker;
  verifier.prepareRunes(matcher);
  assert.equal(messages.length, 0);
  verifier.ready = true;
  verifier.prepareRunes(matcher);
  verifier.prepareRunes(matcher);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].type, 'prepare-runes');
  assert.equal(messages[0].candidates.length, 30);
  assert.ok(messages[0].candidates.every(entry => entry.isRune));
  assert.equal(messages[0].candidates[0].id, 'rune-0');
  matcher.revision++;
  verifier.prepareRunes(matcher);
  assert.notEqual(messages[0].candidates[0].key, messages[1].candidates[0].key);
  verifier.dispose();
  verifier.worker = worker;
  verifier.ready = true;
  verifier.prepareRunes(matcher);
  assert.equal(messages.length, 3);
});

test('background rune preparation yields to verification and discards a late bitmap', async () => {
  const timers = [], replies = [], decoded = [], closed = [];
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const self = { postMessage: value => replies.push(value) };
  const runtime = createRuntime({ globals: {
    self, performance: { now: () => 0 },
    setTimeout: fn => timers.push(fn),
    OffscreenCanvas: class {
      getContext() {
        let id;
        return { drawImage(bitmap) { id = bitmap.id; }, getImageData: () => ({ id }) };
      }
    },
  }, mocks: {
    '@techstark/opencv-js': { Mat: true },
    'src/lib/cardVisualReference.js': { loadVisualReference: async ({ id }) => {
      decoded.push(id);
      if (id === 'slow') await slow;
      if (id === 'missing') throw new Error('unavailable');
      return { source: 'primary', bitmap: { id, width: 400, height: 600, close() { closed.push(id); } } };
    } },
    'src/lib/cardVisualGeometry.js': { createVisualGeometry: () => ({
      extract: image => ({ id: image.id, dispose() {} }),
      compare: (_, ref, id) => { assert.equal(ref.id, id); return { id, inliers: 1 }; },
    }) },
  } });
  runtime.load('src/workers/cardVisual.worker.js');
  const entries = ids => ids.map(id => ({ id, key: id, isRune: true }));
  const verify = id => self.onmessage({ data: { id, type: 'verify', rune: true,
    topImage: {}, image: {}, candidates: entries([id]) } });
  await verify('first');
  await self.onmessage({ data: { type: 'prepare-runes', candidates: entries(['slow', 'missing', 'next']) } });
  assert.equal(timers.length, 1);
  const background = timers.shift()();
  await verify('live');
  assert.equal(replies.at(-1).id, 'live');
  release();
  await background;
  assert.ok(closed.includes('slow'));
  await timers.shift()();
  await timers.shift()();
  assert.equal(replies.length, 2, 'only a live request can generate a reply');
  await verify('next');
  await verify('slow');
  assert.deepEqual(decoded, ['first', 'slow', 'live', 'missing', 'next', 'slow']);
  assert.equal(timers.length, 0);
  assert.ok(replies.every(reply => !reply.error));
});

test('full rune extraction retains the original OpenCV Mats and releases all resources on failure', () => {
  const resources = [];
  const filters = [], limits = [], releases = [];
  let fail = false, originalGray, originalMask;
  class Mat {
    constructor() { resources.push(this); this.deletions = 0; }
    static zeros() { return new Mat(); }
    delete() { this.deletions++; }
    size() { return 0; }
  }
  const cv = {
    Mat, KeyPointVector: Mat, matFromImageData: () => new Mat(),
    Point: class {}, Scalar: class {}, rectangle() {}, cvtColor() {},
    Size: class { constructor(w, h) { this.w = w; this.h = h; } },
    GaussianBlur(src, dst, size, sigma) { assert.equal(src, dst); filters.push([size.w, size.h, sigma]); },
    ORB: class {
      constructor(maximum) { this.limit = maximum; }
      detectAndCompute(gray, mask) {
        limits.push(this.limit);
        originalGray = gray;
        originalMask = mask;
        if (fail) throw new Error('bad extraction');
      }
      delete() { releases.push(this.limit); }
    },
    BFMatcher: class { delete() {} },
  };
  for (const fullRune of [true, false]) {
    const engine = createVisualGeometry(cv, { fullRune });
    fail = false;
    const value = engine.extract({}, { rune: true });
    assert.equal(value.image, fullRune ? originalGray : null);
    assert.equal(value.mask, fullRune ? originalMask : null);
    assert.equal(resources.filter(item => item.deletions === 0).length, fullRune ? 3 : 1);
    value.dispose();
    fail = true;
    assert.throws(() => engine.extract({}), /bad extraction/);
    assert.ok(resources.every(item => item.deletions === 1));
    engine.dispose();
  }
  assert.deepEqual(filters, [[5,5,1]]);
  assert.deepEqual(limits, [700,700,850,700]);
  assert.deepEqual(releases, [700,700,850]);
});

test('the shipped WASM extractor verifies an actual projective image and rejects an unrelated one',async()=>{
  const cv=(await import('@techstark/opencv-js')).default;
  await verifyVisualRuntime(cv);
});

test('the pinned OpenCV adapter runs actual matching with all JavaScript code generation disabled',async()=>{
  const source=await fs.readFile(new URL('../node_modules/@techstark/opencv-js/dist/opencv.js',import.meta.url),'utf8');
  assert.throws(()=>makeCspOpenCv(source+'\n'),/source changed/);
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'riftbound-csp-')),file=path.join(directory,'opencv.cjs');
  try{
    await fs.writeFile(file,makeCspOpenCv(source));
    const child=spawnSync(process.execPath,['--disallow-code-generation-from-strings',fileURLToPath(new URL('./helpers/visual-csp-runtime.mjs',import.meta.url)),file],{encoding:'utf8',timeout:30000});
    assert.equal(child.status,0,child.stderr||child.stdout);
    const cv=(await import('@techstark/opencv-js')).default;
    assert.deepEqual(JSON.parse(child.stdout),await verifyVisualRuntime(cv),'Static bindings preserve the upstream matching result');
  }finally{await fs.rm(file,{force:true});await fs.rmdir(directory);}
});

test('keypoint geometry is independent of coarse scores and can bypass pending OCR',()=>{
  const result=frame(1),decision=assessScanAcceptance(result);
  assert.equal(decision.eligible,true);assert.equal(decision.path,'verified-artwork-geometry');
  assert.equal(result.similarity,.76);assert.equal(result.similarityGap,.01);
  for(const patch of [{quality:{acceptable:false,issue:'blurred'}},{geometryConflict:true},{textVerification:{status:'conflict'}},
    {frameId:2},{cardData:{id:'other'}},{visualVerification:{...proof(),uniqueIdentity:false}},
    {visualVerification:{...proof(),allReferencesAvailable:false}}])assert.equal(assessScanAcceptance({...result,...patch}).eligible,false);
});

test('clustered, weak, reflected, or ambiguous correspondences cannot verify identity',()=>{
  for(const patch of [{inliers:31},{ratio:.64},{coverage:.19},{referenceCoverage:.19},{spanX:.39},{spanY:.39},{error:1.6},{validProjection:false},
    {error:NaN},{coverage:NaN}])assert.equal(strongVisualGeometry({...geometry,...patch}),false);
  for(const options of [{uniqueIdentity:false},{allReferencesAvailable:false},{frameId:null}])
    assert.equal(selectVisualProof([geometry,{id:'b',inliers:2}],{frameId:1,uniqueIdentity:true,...options}).status,'unconfirmed');
  assert.equal(selectVisualProof([geometry,{id:'b',inliers:40}],{frameId:1,uniqueIdentity:true}).status,'unconfirmed');
  assert.equal(selectVisualProof([geometry],{frameId:1,uniqueIdentity:true}).status,'unconfirmed');
});

test('printing guards inspect other sets and preserve same-art or same-name ambiguity',()=>{
  const f=new Float32Array([0,.1,.3,.2,.9,.4,.8,.4,.1]);
  const base={...card,f};
  assert.deepEqual(visualIdentityAmbiguities(base,[base,{id:'other-set',name:'SUAVE  Negotiator!',set:'OGN'}]),['other-set']);
  assert.deepEqual(visualIdentityAmbiguities(base,[base,{id:'same-art',name:'A different name',f:new Float32Array(f)}]),['same-art']);
  assert.deepEqual(visualIdentityAmbiguities(base,[base,{id:'different',name:'Different Card',f:new Float32Array([.8,.1,.2,.1,.3,.8,.1,.8,.9])}]),[]);
  assert.deepEqual(visualIdentityAmbiguities({id:'nameless'},[]),['missing-name']);
});

test('a missing or undecodable cached image uses only that card\'s bundled reference',async()=>{
  const entry={id:'ven-r06',url:'asset:missing.webp',fallbackUrl:'http://localhost/cards/ven-r06.webp'},calls=[];
  const bitmap={close(){}};
  for(const failure of ['missing','fetch','decode']){
    calls.length=0;
    const result=await loadVisualReference(entry,{fetcher:async url=>{
      calls.push(url);if(url===entry.url&&failure==='fetch')throw new Error('Failed to fetch');
      return {ok:url!==entry.url||failure==='decode',status:404,blob:async()=>url};
    },decode:async blob=>{if(blob===entry.url)throw new Error('Invalid image');return bitmap;}});
    assert.equal(result.bitmap,bitmap);assert.equal(result.source,'bundled-fallback');assert.deepEqual(calls,[entry.url,entry.fallbackUrl]);
  }
  await assert.rejects(loadVisualReference(entry,{fetcher:async()=>({ok:false,status:404})}),error=>error.referenceId==='ven-r06');
});

test('same-name printings require actual geometry against every hidden rival; identical art still needs text',async()=>{
  const base={...card,set:'RAD'},alternate={id:'other-printing',name:card.name,set:'OGN'},background={id:'background',name:'Different',set:'RAD'};
  const ranked=[base,background].map(card=>({card,similarity:.75,secondBestSim:.8}));
  const all=[...ranked,{card:alternate,similarity:.7,secondBestSim:.8}];
  const runtime=createRuntime({globals:{document:{createElement:()=>({getContext:()=>({drawImage(){},getImageData:()=>({data:new Uint8ClampedArray(4)})})})}}});
  const {CardVisualVerifier}=runtime.load('src/lib/cardVisualVerifier.js');
  const matcher={cards:[base,alternate,background],rank:(_crop,options)=>options.requiredIds?all:ranked};
  for(const [rival,expected] of [[4,'verified'],[60,'unconfirmed'],[null,'unconfirmed']]){
    const verifier=new CardVisualVerifier();verifier.ready=true;const requests=[];
    verifier.request=async data=>{requests.push(data);return {workerMs:10,comparisons:data.candidates.filter(c=>rival!==null||c.id!==alternate.id).map(c=>
      c.id===base.id?{...geometry,id:base.id}:c.id===alternate.id?{...geometry,id:c.id,inliers:rival}:{id:c.id,inliers:1})};};
    const result=await verifier.verify({width:720,height:1000},{matcher,setFilter:['RAD'],frameId:1});
    assert.equal(result.proof.status,expected);assert.equal(requests.length,2);
    assert.ok(requests[1].candidates.some(c=>c.id===alternate.id),'The set filter cannot hide a printing rival');
    assert.ok(requests[1].candidates.every(c=>c.fallbackUrl.endsWith('/cards/'+c.id+'.webp')));
    if(expected==='verified'){assert.equal(result.match.card.id,base.id);assert.equal(result.match.similarity,.75);assert.equal(result.proof.printingIdentity,'compared');}
    else assert.equal(result.match,undefined);
  }
});

test('fast visual consensus needs two fresh verified sources; motion, conflict and duplicates cannot bypass it',async()=>{
  let now=0,run,result;const accepted=[];
  const runtime=createRuntime({globals:{Date:class extends Date{static now(){return now;}},setInterval:fn=>{run=fn;return 1;}}});
  const mounted=runtime.mount(runtime.load('src/hooks/useAutoScan.js').useAutoScan);
  mounted.render({cameraIsActive:true,isProcessing:false,debugEnabled:true,captureFrame:()=>({}),
    detectSingleFrame:async()=>result,onCardDetected:r=>{accepted.push(r);return true;}});
  const cleanups=mounted.runEffects();
  const tick=async value=>{result=value;now+=100;await run();};
  try{
    await tick(frame(1));assert.equal(accepted.length,0);
    for(let i=0;i<5;i++)await tick(frame(1));assert.equal(accepted.length,0);
    await tick({...frame(2),recognitionEpoch:'camera:2'});assert.equal(accepted.length,0);
    await tick({...frame(3),recognitionEpoch:'camera:2',textVerification:{status:'conflict'}});assert.equal(accepted.length,0);
    await tick({...frame(4),recognitionEpoch:'camera:2'});assert.equal(accepted.length,0);
    await tick({...frame(5),recognitionEpoch:'camera:2'});assert.equal(accepted.length,1);
    assert.deepEqual(Array.from(accepted[0].autoScanConsensus.sourceFrameIds),[4,5]);
    assert.equal(hasStrongVisualProof(accepted[0]),true);
    for(let i=6;i<15;i++)await tick(frame(i));assert.equal(accepted.length,1);
  }finally{cleanups.forEach(fn=>fn?.());}
});

test('geometry votes use capture intervals and reject stale image timestamps despite fast replies', async () => {
  async function scan(times) {
    let now, run, result;
    const accepted = [];
    const runtime = createRuntime({ globals: {
      Date: class extends Date { static now() { return now; } },
      setInterval: fn => { run = fn; return 1; },
    } });
    const mounted = runtime.mount(runtime.load('src/hooks/useAutoScan.js').useAutoScan);
    mounted.render({ cameraIsActive: true, isProcessing: false, debugEnabled: true, captureFrame: () => ({}),
      detectSingleFrame: async () => result, onCardDetected: r => { accepted.push(r); return true; } });
    const cleanups = mounted.runEffects();
    try {
      for (const [i, [capturedAt, finishedAt, epoch = 1]] of times.entries()) {
        now = finishedAt;
        result = { ...frame(i + 1), capturedAt, recognitionEpoch: 'camera:' + epoch };
        await run();
      }
      return accepted.map(r => Array.from(r.autoScanConsensus.sourceFrameIds));
    } finally { cleanups.forEach(fn => fn?.()); }
  }
  assert.deepEqual(await scan([[800, 1000], [1300, 2200]]), [[1, 2]], 'a slow second verification is still fresh');
  assert.deepEqual(await scan([[1000, 1900], [2300, 2350], [2500, 2600]]), [[2, 3]], 'a capture gap restarts voting');
  assert.deepEqual(await scan([[800, 1000], [1300, 2200, 2]]), [], 'motion breaks source continuity');
  for (const timestamp of [800, 799, 1301, NaN]) {
    assert.deepEqual(await scan([[800, 1000], [timestamp, 1300], [1320, 1330]]), [],
      'repeated, backward, future or invalid timestamps cannot seed the next pair');
  }
  assert.deepEqual(await scan([[800, 2000], [900, 2401]]), [], 'a stale result cannot complete a pair');
  assert.deepEqual(await scan([[undefined, 1000], [undefined, 1600]]), [[1, 2]]);
  assert.deepEqual(await scan([[undefined, 1000], [undefined, 2001]]), []);
});

test('cancelled comparisons never dispatch a second batch of printing or rune references', async () => {
  const runtime = createRuntime({ globals: { document: { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ data: new Uint8ClampedArray(4) }),
  }) }) } } });
  const { CardVisualVerifier } = runtime.load('src/lib/cardVisualVerifier.js');
  for (const type of ['rune', 'unit']) {
    const primary = { ...card, set: 'RAD', type };
    const background = { id: 'bg', name: 'Background', set: 'RAD' };
    const cards = [primary, background, { ...primary, set: 'OGN', id: 'hidden' }];
    let requests = 0, ranks = 0, current = true;
    const matcher = { cards, rank: () => { ranks++; return [primary, background].map(card => ({ card, similarity: .78 })); } };
    const verifier = new CardVisualVerifier();
    verifier.ready = true;
    verifier.request = async () => {
      requests++;
      current = false;
      return { comparisons: [geometry, { id: 'bg', inliers: 4 }] };
    };
    const check = () => verifier.verify({ width: 630, height: 880 },
      { matcher, frameId: 1, setFilter: ['RAD'], isCurrent: () => current });
    assert.equal(await check(), null);
    assert.equal(await check(), null);
    assert.equal(ranks, 1);
    assert.equal(requests, 1);
  }
});

test('cancelled visual and perspective requests do not start fallback matching on old pixels', async () => {
  const pixels = Uint8ClampedArray.from({ length: 64 * 88 * 4 }, (_, i) => i % 9 ? 50 : 210);
  const runtime = createRuntime({ globals: { document: { createElement: () => ({ getContext: () => ({
    drawImage() {}, getImageData: () => ({ width: 64, height: 88, data: pixels }),
  }) }) } } });
  const { recognizeCard } = runtime.load('src/lib/cardRecognition.js');
  for (const cancelAt of ['visual', 'perspective']) {
    let current = true, ranks = 0, refinements = 0;
    const source = { width: 300, height: 420, frameId: 10 };
    const result = await recognizeCard({
      source, detection: { cropCanvas: source, box: {} }, candidates: true, isCurrent: () => current,
      matcher: { ready: true, rank() { ranks++; return [{ card, similarity: .72 }]; } },
      visualVerifier: { async verify() {
        if (cancelAt === 'visual') current = false;
        return { proof: { status: 'unconfirmed' } };
      } },
      cropRefiner: async () => {
        refinements++;
        current = false;
        return { canvas: source, alternatives: [{ canvas: source }] };
      },
    });
    assert.equal(result, null);
    assert.equal(ranks, cancelAt === 'visual' ? 0 : 1);
    assert.equal(refinements, cancelAt === 'visual' ? 0 : 1);
  }
});

function noKeypoints(frameId) {
  return selectVisualProof([{ id: card.id, inliers: 0 }, { id: 'other', inliers: 0 }], { frameId, uniqueIdentity: true });
}

test('only a current, complete, zero-inlier comparison after a swap defers fallback work', async () => {
  const runtime = createRuntime({ globals: { document: texturedDocument() } });
  const { recognizeCard } = runtime.load('src/lib/cardRecognition.js');
  let matches = 0, refinements = 0;
  const recognize = (patch, options = {}) => recognizeCard({
    source: { frameId: 7 }, detection: { cropCanvas: { width: 300, height: 420 } }, afterCardChange: true,
    visualVerifier: { verify: async () => ({ proof: { ...noKeypoints(7), ...patch } }) },
    matcher: { ready: true, identify() { matches++; return { card, similarity: .84 }; } },
    cropRefiner: async () => { refinements++; return null; }, ...options,
  });
  const deferred = await recognize({});
  assert.equal(deferred.deferredAfterChange, true);
  assert.equal(deferred.visualVerification.sourceFrameId, 7);
  assert.equal(deferred.match, undefined);
  assert.deepEqual([matches, refinements], [0, 0]);
  const immediate = [
    [{}, { afterCardChange: false }], [{}, { textCorroboration: { cardId: card.id } }],
    [{ inliers: 1 }], [{ sourceFrameId: 6 }], [{ comparedCandidates: 1 }],
    [{ allReferencesAvailable: false }], [{ reason: 'printing-needs-text' }], [{ status: 'unavailable' }],
  ];
  for (const [patch, options] of immediate) {
    const result = await recognize(patch, options);
    assert.equal(result.match.card.id, card.id);
    assert.equal(result.deferredAfterChange, undefined);
  }
  assert.deepEqual([matches, refinements], [immediate.length, immediate.length]);
});

test('a swap retries a weak fallback from an unexamined rune family only once', async () => {
  const runtime = createRuntime({ globals: { document: texturedDocument() } });
  const { recognizeCard } = runtime.load('src/lib/cardRecognition.js');
  const rune = { ...card, type: 'rune' };
  const candidate = { card: rune, similarity: .62, secondBestSim: .73, localStructureSimilarity: .15 };
  const checked = [{ cardId: 'other', inliers: 8 }, { cardId: 'alternate', inliers: 6 }];
  const recognize = (entry = candidate, candidates = checked, afterCardChange = true) => recognizeCard({
    source: { frameId: 7 }, detection: { cropCanvas: { width: 300, height: 420 } }, afterCardChange,
    visualVerifier: { verify: async () => ({ proof: { status: 'rune-artwork', sourceFrameId: 7,
      completeFamily: true, candidates } }) },
    matcher: { ready: true, identify: () => entry },
  });
  assert.equal((await recognize()).retryReason, 'unsupported-rune-family');
  assert.equal((await recognize({ ...candidate, card })).retryReason, 'unsupported-rune-family');
  assert.equal((await recognize(candidate, checked.map(c => ({ ...c, inliers: 0 })))).retryReason, 'no-keypoint-support');
  assert.equal((await recognize(candidate, checked, false)).match.card.id, rune.id);
  assert.equal((await recognize({ ...candidate, localStructureSimilarity: .86 })).match.card.id, rune.id);
  assert.equal((await recognize({ ...candidate, similarity: .88 })).match.card.id, rune.id);
  assert.equal((await recognize(candidate, [...checked, { cardId: rune.id, inliers: 9 }])).match.card.id, rune.id);
});

test('inspection can only be reused for the identical camera source and winning box', async () => {
  const runtime = createRuntime({ globals: { document: texturedDocument() } });
  const { inspectCameraCrop, recognizeCard } = runtime.load('src/lib/cardRecognition.js');
  let comparisons = 0;
  const options = {
    source: { frameId: 2 }, detection: { box: { w: 300, h: 420 }, cropCanvas: { width: 300, height: 420 } },
    visualVerifier: { verify: async () => {
      comparisons++;
      return { proof: proof(2), match: { card, similarity: .9 } };
    } },
    matcher: { ready: true }, isCurrent: () => true,
  };
  const inspection = await inspectCameraCrop(options);
  const checked = { ...options, inspection };
  assert.equal((await recognizeCard(checked)).match.card.id, card.id);
  assert.equal(comparisons, 1);
  await recognizeCard({ ...checked, detection: { ...checked.detection, box: { ...checked.detection.box } } });
  await recognizeCard({ ...checked, source: { frameId: 3 } });
  assert.equal(comparisons, 3);
  assert.equal(await recognizeCard({ ...checked, isCurrent: () => false }), null);
});

test('a late inspection cannot expand its family or override a different winning detection', async () => {
  const proposal = { box: { cx: 400, cy: 450, w: 300, h: 420, angle: 0 },
    cropCanvas: { width: 300, height: 420 }, detectorProposal: true, confidence: .43 };
  const primary = { ...proposal, detectorProposal: false, box: { ...proposal.box }, confidence: .96 };
  const matcher = { ready: true, cards: [card], revision: 1 };
  const detector = { state: 'ready', initialize: async () => {}, detect: async (_, { inspectProposal }) => {
    inspectProposal(proposal);
    return [primary];
  } };
  const active = [];
  const runtime = createRuntime({ globals: { Worker: class {}, document: texturedDocument() }, mocks: {
    'src/lib/yoloDetector.js': { getDetector: () => detector, DetectorState: { READY: 'ready', ERROR: 'error' } },
    'src/lib/cardMatcher.js': { getMatcher: () => matcher },
    'src/lib/cardVisualVerifier.js': { CardVisualVerifier: class {
      ensureReady() { this.ready = true; }
      dispose() {}
      async verify(_, { frameId, isCurrent }) {
        await new Promise(resolve => setImmediate(resolve));
        active.push(isCurrent());
        return { proof: proof(frameId), match: { card, similarity: .84, secondBestSim: .6 } };
      }
    } },
  } });
  const mounted = runtime.mount(runtime.load('src/hooks/useCardDetection.js').useCardDetection);
  const camera = mounted.render({ cropRefiner: async () => null }), cleanups = mounted.runEffects();
  try {
    await camera.initDetector();
    const result = await camera.detectSingleFrame(() => ({ frameId: 7, capturedAt: Date.now() }), { includeCandidate: true });
    assert.deepEqual(active, [false, true]);
    assert.equal(result.confidence, primary.confidence);
    assert.equal(result.timings.overlapped, false);
  } finally { cleanups.forEach(fn => fn?.()); }
});

test('the camera postpones fallback for one comparison after a locked card moves and forgets the scene on reset', async () => {
  const motion = { epoch: 1 };
  let ranks = 0, reads = 0, resets = 0;
  const matcher = { ready: true, cards: [card], revision: 1,
    rank() { ranks++; return [{ card, similarity: .84, secondBestSim: .6 }]; } };
  const detector = { state: 'ready', initialize: async () => {}, detect: async () => [{
    confidence: .98, box: { cx: 400, cy: 450, w: 300, h: 420, angle: 0 }, cropCanvas: { width: 300, height: 420 },
  }] };
  const runtime = createRuntime({ globals: { Worker: class {}, document: texturedDocument() }, mocks: {
    'src/lib/yoloDetector.js': { getDetector: () => detector, DetectorState: { READY: 'ready', ERROR: 'error' } },
    'src/lib/cardMatcher.js': { getMatcher: () => matcher },
    'src/lib/cardVisualVerifier.js': { CardVisualVerifier: class {
      ensureReady() {} dispose() {}
      async verify(_, { frameId }) { return { proof: noKeypoints(frameId) }; }
    } },
  } });
  const textVerifier = { reset() { resets++; }, observe() { reads++; return { status: 'pending', trackId: 1 }; } };
  const mounted = runtime.mount(runtime.load('src/hooks/useCardDetection.js').useCardDetection);
  const render = () => mounted.render({ textVerifier });
  const camera = render(), cleanups = mounted.runEffects();
  const scan = (id, locked = true) => camera.detectSingleFrame(() => ({
    width: 800, height: 900, frameId: id, capturedAt: Date.now(), scanMotionContext: motion, scanMotionEpoch: motion.epoch,
  }), { includeCandidate: true, lockedCardId: locked ? 'saved-card' : null });
  try {
    await camera.initDetector();
    assert.equal((await scan(1)).cardData.id, card.id);
    const before = resets;
    motion.epoch++;
    assert.equal(await scan(2), null);
    assert.equal(render().lastDetection.reason, 'moving');
    assert.equal(render().lastDetection.visualVerification.sourceFrameId, 2);
    assert.equal(resets, before + 1);
    assert.deepEqual([ranks, reads], [1, 1]);
    assert.equal((await scan(3)).cardData.id, card.id);
    assert.deepEqual([ranks, reads], [2, 2]);
    motion.epoch++;
    assert.equal((await scan(4, false)).cardData.id, card.id, 'no lock means immediate matching');
    motion.epoch++;
    camera.resetRecognition();
    assert.equal(render().lastDetection, null);
    assert.equal((await scan(5)).cardData.id, card.id, 'reset clears the previous scene');
    assert.deepEqual([ranks, reads], [4, 4]);
  } finally { cleanups.forEach(fn => fn?.()); }
});

test('a failed visual worker returns to the original recognition path and ignores late replies',async()=>{
  let worker,expire;
  const runtime=createRuntime({globals:{setTimeout:fn=>{expire=fn;return 1;},clearTimeout(){}}});
  const {CardVisualVerifier}=runtime.load('src/lib/cardVisualVerifier.js');
  const verifier=new CardVisualVerifier({createWorker:()=>worker={postMessage(){},terminate(){this.terminated=true;}}});
  const pending=verifier.ensureReady();const reply=worker.onmessage;expire();
  assert.equal(await pending,false);assert.equal(worker.terminated,true);reply({data:{id:1,ready:true}});
  assert.equal(verifier.ready,false);
});

test('a late OpenCV request releases its slot without losing the cache or confirming another frame', async () => {
  const timers = new Map(), workers = [];
  const runtime = createRuntime({ globals: {
    setTimeout: (callback, delay) => { timers.set(delay, callback); return delay; },
    clearTimeout: id => timers.delete(id),
  } });
  const { CardVisualVerifier } = runtime.load('src/lib/cardVisualVerifier.js');
  const verifier = new CardVisualVerifier({ createWorker: () => {
    const worker = { postMessage(data) { this.job = data; }, terminate() { this.terminated = true; } };
    workers.push(worker);
    return worker;
  } });
  const ready = verifier.ensureReady(), worker = workers[0];
  worker.onmessage({ data: { id: worker.job.id, ready: true } });
  assert.equal(await ready, true);
  const first = verifier.request({ type: 'verify' });
  const staleHandler = worker.onmessage, stale = { data: { id: worker.job.id, comparisons: [geometry] } };
  timers.get(1500)();
  assert.equal(await first, null);
  assert.equal(verifier.ready, true);
  assert.equal((await verifier.verify({})).proof.reason, 'visual-worker-busy');
  assert.equal(workers.length, 1);
  staleHandler(stale);
  assert.equal(timers.size, 0);
  const next = verifier.request({ type: 'verify' });
  staleHandler(stale);
  worker.onmessage(stale);
  assert.equal(verifier.pending.id, worker.job.id);
  const current = { id: worker.job.id, comparisons: [{ id: 'current' }] };
  worker.onmessage({ data: current });
  assert.equal(await next, current);
  assert.equal(worker.terminated, undefined);
  const stuck = verifier.request({ type: 'verify' });
  timers.get(4000)();
  assert.equal(await stuck, null);
  assert.equal(worker.terminated, true);
  assert.equal(verifier.ready, false);
  const restarted = verifier.ensureReady();
  worker.onmessage({ data: { id: worker.job.id, ready: true } });
  assert.equal(verifier.ready, false);
  workers[1].onmessage({ data: { id: workers[1].job.id, ready: true } });
  assert.equal(await restarted, true);
  verifier.dispose();
});

test('a detector follow-up requires a newer frame in the same motion epoch and expires after 750 ms',()=>{
  const motion={epoch:7};
  const anchor={motionContext:motion,motionEpoch:7,epoch:2,revision:3,frameId:1,capturedAt:1000};
  const source={scanMotionContext:motion,scanMotionEpoch:7,frameId:2,capturedAt:1250};
  const context={epoch:2,revision:3,now:1400};
  assert.equal(canReuseVisualBox(anchor,source,context),true);
  for(const patch of [{scanMoving:true},{scanCancelled:true},{frameId:1},{capturedAt:1000},{scanMotionEpoch:8},{scanMotionContext:{epoch:7}}])
    assert.equal(canReuseVisualBox(anchor,{...source,...patch},context),false);
  for(const patch of [{epoch:3},{revision:4},{now:1751},{now:999}])assert.equal(canReuseVisualBox(anchor,source,{...context,...patch}),false);
  const stable = { ...context, now: 2000, stableRune: true };
  assert.equal(canReuseVisualBox(anchor,{...source,capturedAt:1920},stable),true);
  assert.equal(canReuseVisualBox(anchor,{...source,capturedAt:1920},{...stable,now:2001}),false);
  assert.equal(canReuseVisualBox(anchor,{...source,capturedAt:1849},stable),false);
  assert.equal(canReuseVisualBox(anchor,{...source,capturedAt:2001},stable),false);
  const paired = { ...anchor, verifiedRune: true };
  const late = { ...context, now: 2250, stableRune: true };
  assert.equal(canReuseVisualBox(paired,{...source,capturedAt:2000},late),true);
  assert.equal(canReuseVisualBox(paired,{...source,capturedAt:2001},late),false);
  assert.equal(canReuseVisualBox(paired,{...source,capturedAt:1899},late),false);
  assert.equal(canReuseVisualBox(paired,{...source,capturedAt:2000},{...late,stableRune:false}),false);
  assert.equal(canReuseVisualBox(anchor,{...source,capturedAt:2000},late),false);
  motion.epoch++;assert.equal(canReuseVisualBox(anchor,source,context),false);
});

test('distinct geometric identities may scan consecutively without the old one-second cooldown',async()=>{
  let now=0,run,result;const accepted=[];
  const runtime=createRuntime({globals:{Date:class extends Date{static now(){return now;}},setInterval:fn=>{run=fn;return 1;}}});
  const mounted=runtime.mount(runtime.load('src/hooks/useAutoScan.js').useAutoScan);
  mounted.render({cameraIsActive:true,isProcessing:false,debugEnabled:true,captureFrame:()=>({}),detectSingleFrame:async()=>result,
    onCardDetected:r=>{accepted.push(r);return true;}});
  const cleanups=mounted.runEffects();
  const tick=async value=>{result=value;now+=100;await run();};
  try{
    await tick(frame(1));await tick(frame(2));assert.equal(accepted.length,1);
    const next=id=>({...frame(id),cardData:{id:'different'},visualVerification:{...proof(id),cardId:'different'},recognitionEpoch:'camera:2'});
    await tick(next(3));await tick(next(4));assert.equal(accepted.length,2);
    assert.equal(now,400);assert.deepEqual(Array.from(accepted[1].autoScanConsensus.sourceFrameIds),[3,4]);
  }finally{cleanups.forEach(fn=>fn?.());}
});

test('the camera hook skips OCR for fresh visual proof and reuses a detector box only once',async()=>{
  let now=1000,detectCalls=0,textCalls=0,cancelDuringVerification=false;
  const motion={epoch:1},cards=[{...card,code:'RAD-099/167',set:'RAD'},{id:'other',name:'Other Card',code:'RAD-001/167',set:'RAD'}];
  const match={card:cards[0],similarity:.76,secondBestSim:.75,localStructureSimilarity:.8,
    candidates:[{card:cards[0],similarity:.76,localStructureSimilarity:.8},{card:cards[1],similarity:.75}]};
  const detector={state:'ready',initialize:async()=>{},detect:async()=>{detectCalls++;return[{confidence:.99,box:{cx:400,cy:450,w:300,h:420,angle:0},cropCanvas:{width:300,height:420}}];}};
  const data=new Uint8ClampedArray(64*88*4);for(let i=0;i<data.length;i+=4){const v=Math.floor((i/4)%64/4)%2?190:40;data[i]=data[i+1]=data[i+2]=v;data[i+3]=255;}
  const runtime=createRuntime({globals:{Date:class extends Date{static now(){return now;}},Worker:function(){},
    document:{createElement:()=>({width:300,height:420,getContext:()=>({translate(){},rotate(){},drawImage(){},getImageData:()=>({width:64,height:88,data})})})}},mocks:{
    'src/lib/yoloDetector.js':{getDetector:()=>detector,DetectorState:{READY:'ready',UNLOADED:'unloaded',LOADING:'loading',ERROR:'error'}},
    'src/lib/cardMatcher.js':{getMatcher:()=>({ready:true,revision:1,cards})},
    'src/lib/cardVisualVerifier.js':{CardVisualVerifier:class{ensureReady(){return Promise.resolve(true);}dispose(){}async verify(_crop,{frameId}){
      if (cancelDuringVerification) motion.epoch++;
      if (cancelDuringVerification === 'unconfirmed') return {proof:{status:'unconfirmed'}};
      return {proof:proof(frameId),match};
    }}},
  }});
  const {CardTextVerification}=runtime.load('src/lib/cardTextVerification.js');
  const verifier=new CardTextVerification({read:async()=>{textCalls++;throw new Error('OCR must not start');}});
  const mounted=runtime.mount(runtime.load('src/hooks/useCardDetection.js').useCardDetection);
  const detection=mounted.render({textVerifier:verifier,cropRefiner:()=>{throw new Error('No repeated geometry search');}});
  const cleanups=mounted.runEffects();
  const source=id=>({width:800,height:900,frameId:id,capturedAt:now-50,scanMotionEpoch:motion.epoch,scanMotionContext:motion});
  try{
    await detection.initDetector('quantized');
    const first=await detection.detectSingleFrame(()=>source(1));assert.equal(first.matched,true);assert.equal(first.textVerification.status,'not-required');
    const repeated=await detection.detectSingleFrame(({afterFrameId})=>{assert.equal(afterFrameId,1);return source(1);});
    assert.equal(repeated.skipped,true);assert.equal(detectCalls,1);
    now+=250;const second=await detection.detectSingleFrame(()=>source(2));assert.equal(second.matched,true);assert.equal(second.timings.detectorReused,true);assert.equal(detectCalls,1);
    now+=250;const third=await detection.detectSingleFrame(()=>source(3));assert.equal(third.timings.detectorReused,false);assert.equal(detectCalls,2);assert.equal(textCalls,0);
    cancelDuringVerification='unconfirmed';now+=250;
    assert.equal(await detection.detectSingleFrame(()=>source(4)),null,'Motion while the worker runs invalidates its late proof');
    assert.equal(detectCalls,2,'A stale follow-up cannot dispatch fallback YOLO');
    cancelDuringVerification='verified';now+=250;
    assert.equal(await detection.detectSingleFrame(()=>source(5)),null,'Stale positive proof is discarded too');
    assert.equal(await detection.detectSingleFrame(()=>({...source(6),scanCancelled:true})),null);
    assert.equal(detectCalls,3,'A cancelled capture never starts YOLO');
    cancelDuringVerification=false;
    const scan = (id, lockedCardId, change = false) => {
      now += 100;
      const fingerprint = Array.from({length:64}, (_, i) => change && i%2 ? 150 : 100);
      return detection.detectSingleFrame(() => ({...source(id), scanQuality:{fingerprint}}),
        {includeCandidate:true, lockedCardId});
    };
    assert.equal((await scan(7)).matched, true);
    assert.equal((await scan(8)).matched, true, 'uncommitted cards still get a fresh confirmation');
    const locked = cards[0].id;
    const initialCalls = detectCalls;
    for (const id of [9,10,11]) assert.equal((await scan(id,locked)).skipped, true);
    assert.equal(detectCalls, initialCalls);
    assert.equal((await scan(12,locked)).matched, true, 'short idle period cannot renew itself');
    assert.equal((await scan(13,locked,true)).matched, true, 'a visible change immediately resumes recognition');
    motion.epoch++;
    assert.equal((await scan(14,locked,true)).matched, true, 'a new scene invalidates the duplicate snapshot');
    assert.equal((await scan(15,'different',true)).matched, true);
  }finally{cleanups.forEach(fn=>fn?.());}
});
