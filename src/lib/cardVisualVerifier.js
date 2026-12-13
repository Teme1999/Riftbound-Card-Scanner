import { resolveCardImageSource, filterCardsBySet } from './cardMatcher.js';
import { resolveAppUrl } from './runtime.js';
import { matchFromRanking } from './cardRecognition.js';
import { selectVisualProof, printingRivals, strongVisualGeometry, VISUAL_PROOF_LIMITS } from './cardVisualProof.js';
import { buildRuneArtworkProof } from './cardRuneVerification.js';
import { normalizeCardName } from './cardTextIdentity.js';

const VERIFY_TIMEOUT_MS = 1500;
const RUNE_TIMEOUT_MS = 1000;
const STALLED_WORKER_MS = 4000;

function referenceEntry(card, revision) {
  const url = resolveCardImageSource(card.imageUrl, card.id);
  return { id: card.id, isRune: card.type === 'rune', url,
    fallbackUrl: resolveAppUrl(`/cards/${encodeURIComponent(card.id)}.webp`),
    key: `${card.id}:${revision || 0}:${url}` };
}

export class CardVisualVerifier {
  constructor({createWorker=()=>new Worker(new URL('../workers/cardVisual.worker.js',import.meta.url),{type:'module'})}={}) {
    this.createWorker=createWorker;this.worker=null;this.pending=null;this.sequence=0;this.ready=false;
  }
  dispose(){this.pending?.finish(null);this.worker?.terminate();this.worker=null;this.ready=false;this.warming=null;this.preparedRevision=null;}
  prepareRunes(matcher) {
    if (!this.ready || !this.worker || this.preparedRevision === (matcher.revision || 0)) return;
    // Only after seeing a rune. A regular scan incurs no extra image work.
    // Include other sets because the printing check will need them too.
    this.preparedRevision = matcher.revision || 0;
    try {
      const candidates = matcher.cards.filter(card => card.type === 'rune').slice(0, 30)
        .map(card => referenceEntry(card, matcher.revision));
      this.worker.postMessage({ type: 'prepare-runes', candidates });
    } catch { /* Optional preparation. Verification loads missing images on demand. */ }
  }
  request(data, timeout = VERIFY_TIMEOUT_MS) {
    const worker = this.worker;
    if (this.pending || !worker) return Promise.resolve(null);
    return new Promise(resolve => {
      const id = ++this.sequence;
      const current = () => this.worker === worker && this.pending?.id === id;
      const deadline = Date.now() + timeout;
      const fail = () => { if (current()) this.dispose(); };
      // Return control to OCR at the soft deadline. Keep the worker busy
      // until it drains this one request, preserving cached ORB descriptors.
      // A late reply only releases the slot. Never apply it to a new frame.
      const soft = data.type === 'warm' ? null : setTimeout(() => resolve(null), timeout);
      const hard = setTimeout(fail, data.type === 'warm' ? timeout : STALLED_WORKER_MS);
      const finish = value => {
        if (!current()) return;
        clearTimeout(soft);
        clearTimeout(hard);
        this.pending = null;
        resolve(Date.now() < deadline ? value : null);
      };
      this.pending = { id, finish };
      worker.onmessage = ({ data: value }) => {
        if (value?.id === id) finish(value);
      };
      worker.onerror = fail;
      worker.onmessageerror = fail;
      try {
        worker.postMessage({ ...data, id }, [data.image, data.topImage].filter(Boolean).map(image => image.data.buffer));
      } catch {
        fail();
      }
    });
  }
  ensureReady(){
    if(this.ready)return Promise.resolve(true);
    if(this.warming && this.worker)return this.warming;
    try{this.worker ||= this.createWorker();}catch{return Promise.resolve(false);}
    const owned=this.worker;
    this.warming=this.request({type:'warm'},10000).then(reply=>{
      if(this.worker!==owned)return false;
      if(!reply?.ready){this.dispose();return false;}
      this.ready=true;
      return true;
    });
    return this.warming;
  }
  async verify(crop,{matcher,setFilter,frameId,isCurrent = () => true}={}){
    if (!isCurrent()) return null;
    if(!this.ready){void this.ensureReady();return {proof:{status:'unavailable',reason:'visual-worker-loading'}};}
    if(this.pending)return {proof:{status:'unavailable',reason:'visual-worker-busy'}};
    // One cheap global search replaces repeated local alignment/homography
    // searches only AFTER independent keypoint geometry has verified identity.
    const rank = matcher.createCropRanker?.(crop) ?? (options => matcher.rank(crop, { ...options, areaSampling: true }));
    const ranked=rank({setFilter,limit:8,localStructure:true,alignLocal:false});
    if(ranked.length<2)return {proof:{status:'unconfirmed',reason:'insufficient-candidates'}};
    const canvas=document.createElement('canvas');canvas.width=432;canvas.height=336;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(crop,Math.round(crop.width*.05),Math.round(crop.height*.05),Math.round(crop.width*.9),Math.round(crop.height*.5),0,0,432,336);
    const compare=(entries,rune=false,interiorRequestId=null)=>{
      // Each request transfers its own buffer to the worker.
      let image = ctx.getImageData(0, 0, 432, 336), topImage;
      if(rune){const full=document.createElement('canvas');full.width=432;full.height=600;const fullContext=full.getContext('2d',{willReadFrequently:true});
        fullContext.drawImage(crop,Math.round(crop.width*.05),Math.round(crop.height*.05),Math.round(crop.width*.9),Math.round(crop.height*.86),0,0,432,600);
        topImage=image;image=fullContext.getImageData(0,0,432,600);}
      return this.request({type:'verify',rune,image,topImage,frameId,interiorRequestId,cropHeight:crop.height,
        candidates:entries.map(entry=>referenceEntry(entry.card,matcher.revision))},rune?RUNE_TIMEOUT_MS:VERIFY_TIMEOUT_MS);
    };
    const reply=await compare(ranked);
    if (!isCurrent()) return null;
    if(!reply?.comparisons)return {proof:{status:'unavailable',reason:reply?.error?'visual-worker-error':'visual-worker-timeout',
      workerError:reply?.error,referenceId:reply?.referenceId}};
    const best=[...reply.comparisons].sort((a,b)=>b.inliers-a.inliers)[0];
    const winner=ranked.find(entry=>entry.card.id===best?.id);
    if(!winner)return {proof:{status:'unconfirmed',reason:'no-visual-match'}};
    if(winner.card.type==='rune'){
      const family=matcher.cards.filter(card=>card.type==='rune'&&normalizeCardName(card.name)===normalizeCardName(winner.card.name));
      if(family.length>12)return {proof:{status:'unconfirmed',reason:'rune-family-too-large'}};
      const familyRanked=rank({requiredIds:family.map(c=>c.id),localStructure:false});
      const runeReply=await compare(familyRanked,true,reply.id);
      if (!isCurrent()) return null;
      if(!runeReply?.comparisons)return {proof:{status:'unavailable',reason:'rune-worker-unavailable',workerError:runeReply?.error,referenceId:runeReply?.referenceId}};
      const proof={...buildRuneArtworkProof(runeReply.comparisons,family,frameId),workerMs:reply.workerMs+runeReply.workerMs,
        fallbackReferenceIds:runeReply.fallbackReferenceIds};
      if (proof.candidates.some(candidate => candidate.verified)) this.prepareRunes(matcher);
      const allowed=new Set(filterCardsBySet(family,setFilter).map(card=>card.id));
      const identityProof=selectVisualProof(runeReply.comparisons,{frameId,uniqueIdentity:proof.completeFamily});
      const identity=familyRanked.find(entry=>entry.card.id===identityProof.cardId);
      const rivals = [...runeReply.comparisons, ...reply.comparisons].filter(c => c.id !== identityProof.cardId);
      const support = c => c.maxInliers ?? c.inliers;
      const closest = rivals.reduce((a, b) => !a || support(b) > support(a) ? b : a, null);
      const runner = closest ? support(closest) : 0;
      const separated = identityProof.inliers >= Math.max(1, runner) * VISUAL_PROOF_LIMITS.runnerRatio;
      if (identityProof.status === 'verified' && identity && allowed.has(identity.card.id) &&
          separated && identityProof.inliers - runner >= VISUAL_PROOF_LIMITS.separation &&
          printingRivals(identity.card,matcher.cards).every(id=>family.some(card=>card.id===id))){
          return {proof:{...identityProof,runnerInliers:runner,runnerCardId:closest?.id,workerMs:proof.workerMs,fallbackReferenceIds:proof.fallbackReferenceIds,
            printingReferenceIds:family.filter(card=>card.id!==identity.card.id).map(card=>card.id),printingIdentity:'compared'},
            match:matchFromRanking([identity,...familyRanked.filter(entry=>entry!==identity)])};
      }
      const entries=familyRanked.filter(entry=>allowed.has(entry.card.id)).sort((a,b)=>Number(proof.candidates.find(c=>c.cardId===b.card.id)?.verified)-Number(proof.candidates.find(c=>c.cardId===a.card.id)?.verified)||
        (runeReply.comparisons.find(c=>c.id===b.card.id)?.inliers||0)-(runeReply.comparisons.find(c=>c.id===a.card.id)?.inliers||0));
      const runeMatch = entries.some(entry => proof.candidates.find(c => c.cardId === entry.card.id)?.verified);
      // When both searches agree but the result is still below the proof
      // threshold, preserve a provisional rune instead of substituting an
      // unrelated color match. Never upgrade geometry or skip text checks.
      const provisional = !runeMatch && proof.completeFamily && identity && identity === entries[0] &&
        identity.card.id === best.id && best.inliers >= 20 && identityProof.inliers >= 20 &&
        identityProof.validProjection && identityProof.error <= VISUAL_PROOF_LIMITS.error &&
        identityProof.ratio >= VISUAL_PROOF_LIMITS.ratio && separated;
      return {proof, runeMatch: runeMatch || provisional ? matchFromRanking(entries) : null};
    }
    const ambiguousIds=printingRivals(winner.card,matcher.cards);
    let verifiedReply=reply,verifiedRanked=ranked,identityComplete=ambiguousIds.length===0;
    if(ambiguousIds.length&&ambiguousIds.length<=24&&strongVisualGeometry(best)){
      // A shared name is a request to compare printings, not proof that their
      // illustrations are identical. Include rivals hidden by the set filter.
      const requiredIds=[...new Set([...ranked.map(entry=>entry.card.id),...ambiguousIds])];
      if(!requiredIds.every(id=>reply.comparisons.some(c=>c.id===id))){
        const expanded=rank({requiredIds,localStructure:false});
        if(requiredIds.every(id=>expanded.some(entry=>entry.card.id===id))){
          const expandedReply=await compare(expanded);
          if (!isCurrent()) return null;
          if(expandedReply?.comparisons){verifiedReply=expandedReply;verifiedRanked=expanded.map(entry=>ranked.find(old=>old.card.id===entry.card.id)||entry);}
          else return {proof:{status:'unavailable',reason:'printing-worker-unavailable',workerError:expandedReply?.error,referenceId:expandedReply?.referenceId}};
        }
      }
      const resolved=verifiedRanked.find(entry=>entry.card.id===[...verifiedReply.comparisons].sort((a,b)=>b.inliers-a.inliers)[0]?.id);
      identityComplete=Boolean(resolved&&requiredIds.every(id=>verifiedReply.comparisons.some(c=>c.id===id))&&
        printingRivals(resolved.card,matcher.cards).every(id=>verifiedReply.comparisons.some(c=>c.id===id))&&
        filterCardsBySet([resolved.card],setFilter).length);
    }
    const proof={...selectVisualProof(verifiedReply.comparisons,{frameId,uniqueIdentity:identityComplete}),
      workerMs:reply.workerMs+(verifiedReply===reply?0:verifiedReply.workerMs),
      ...(ambiguousIds.length?{printingReferenceIds:ambiguousIds,printingIdentity:identityComplete?'compared':'unresolved'}:{}),
      fallbackReferenceIds:verifiedReply.fallbackReferenceIds};
    if(ambiguousIds.length&&proof.status!=='verified')proof.reason='printing-needs-text';
    if(proof.status!=='verified')return {proof};
    const resolved=verifiedRanked.find(entry=>entry.card.id===proof.cardId);
    const entries=[resolved,...verifiedRanked.filter(entry=>entry!==resolved)];
    const match=matchFromRanking(entries.map(entry=>({...entry,secondBestSim:entry.secondBestSim ?? Math.max(0,...verifiedRanked.filter(other=>other!==entry).map(other=>other.similarity))})));
    return {proof,match};
  }
}
