import { matchOrbDescriptors } from './orbMatching.js';

// OpenCV objects stay inside the worker. Every temporary Mat/vector is released;
// cached descriptors have an explicit LRU owner. No camera pixels are persisted.
export function createVisualGeometry(cv, { fullRune = false } = {}) {
  const width = 432, height = fullRune ? 600 : 336;
  const orb = new cv.ORB(700, 1.2, 8, 12, 0, 2, cv.ORB_HARRIS_SCORE, 31, 12);
  let runeTop;
  const matcher = new cv.BFMatcher(cv.NORM_HAMMING, false);
  const area = points => Math.abs(points.reduce((sum, p, i) => {
    const q = points[(i + 1) % points.length]; return sum + p.x * q.y - p.y * q.x;
  }, 0)) / 2;
  const hullArea = points => {
    const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
    const cross = (o, a, b) => (a.x-o.x)*(b.y-o.y)-(a.y-o.y)*(b.x-o.x);
    const half = values => { const out=[];for(const p of values){while(out.length>1&&cross(out.at(-2),out.at(-1),p)<=0)out.pop();out.push(p);}return out; };
    const lower=half(sorted),upper=half(sorted.reverse());return area([...lower.slice(0,-1),...upper.slice(0,-1)]);
  };
  const registeredArtwork = (source,reference,homography) => {
    const aligned=new cv.Mat(),valid=new cv.Mat();
    const cell=()=>({n:0,x:0,y:0,xx:0,yy:0,xy:0}),total=cell(),tiles=Array.from({length:16},cell);
    const add=(s,x,y)=>{s.n++;s.x+=x;s.y+=y;s.xx+=x*x;s.yy+=y*y;s.xy+=x*y;};
    const correlation=s=>{const vx=s.xx-s.x*s.x/Math.max(1,s.n),vy=s.yy-s.y*s.y/Math.max(1,s.n);
      return vx>0&&vy>0?(s.xy-s.x*s.y/s.n)/Math.sqrt(vx*vy):0;};
    try{
      cv.warpPerspective(source.image,aligned,homography,new cv.Size(width,height),cv.INTER_LINEAR);
      cv.warpPerspective(source.mask,valid,homography,new cv.Size(width,height),cv.INTER_NEAREST);
      // Mat.data crosses the JS/WASM boundary and constructs a view. Take
      // each view once after the warps, with no OpenCV allocations in the loop.
      const refMask = reference.mask.data, refImage = reference.image.data;
      const alignedMask = valid.data, alignedImage = aligned.data;
      let possible=0;
      for(let y=25;y<575;y+=3)for(let x=35;x<397;x+=3){
        const i=y*width+x;if(!refMask[i])continue;
        const b=refImage[i];if(b<8||b>247)continue;possible++;
        if(!alignedMask[i])continue;
        const a=alignedImage[i];if(a<8||a>247)continue;
        add(total,a,b);const row=Math.min(3,Math.floor((y-25)/550*4)),col=Math.min(3,Math.floor((x-35)/362*4));add(tiles[row*4+col],a,b);
      }
      const textured=tiles.map((s,i)=>({...s,i})).filter(s=>s.n>=100&&s.xx/s.n-(s.x/s.n)**2>=16&&s.yy/s.n-(s.y/s.n)**2>=16);
      const matched=textured.filter(s=>correlation(s)>=.8);
      return {correlation:correlation(total),validCoverage:total.n/Math.max(1,possible),tilesCompared:textured.length,tilesMatched:matched.length,
        outerTilesMatched:matched.filter(s=>s.i%4===0||s.i%4===3).length,columnsMatched:new Set(matched.map(s=>s.i%4)).size,
        rowsMatched:new Set(matched.map(s=>Math.floor(s.i/4))).size};
    }finally{aligned.delete();valid.delete();}
  };
  const extract = (image, { rune = false } = {}) => {
    let pixels, gray, mask, keys, descriptors;
    try {
      pixels = cv.matFromImageData(image);
      gray = new cv.Mat();
      // The .05-.55 card crop still contains the cost, might and frame. Those
      // shared graphics can produce dozens of geometrically perfect WRONG
      // matches. Keep both keypoints AND their descriptor patches inside art.
      mask = cv.Mat.zeros(height,width,cv.CV_8UC1);
      keys = new cv.KeyPointVector();
      descriptors = new cv.Mat();
      cv.rectangle(mask,new cv.Point(35,fullRune||rune ? 25 : 94),new cv.Point(397,fullRune ? 575 : 302),new cv.Scalar(255),-1);
      // Runes have illustration below the ordinary unit-art box. Exclude the
      // title strip, type ornament, frame and collector text from this view.
      if(fullRune)cv.rectangle(mask,new cv.Point(0,400),new cv.Point(width,515),new cv.Scalar(0),-1);
      cv.cvtColor(pixels, gray, cv.COLOR_RGBA2GRAY);
      // Foil speckle and compression make isolated corners unstable. Keep the
      // original interior and full-card measurements intact. Only the expanded
      // top view gets denoised, identically on the camera and every reference.
      if (rune && !fullRune) {
        cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 1);
        // 850 pairs of 32-byte rows plus 12 bytes of output per row fit
        // in the existing 64 KiB nearest-neighbor workspace.
        runeTop ??= new cv.ORB(850, 1.2, 8, 12, 0, 2, cv.ORB_HARRIS_SCORE, 31, 12);
        runeTop.detectAndCompute(gray, mask, keys, descriptors);
      } else {
        orb.detectAndCompute(gray, mask, keys, descriptors);
      }
      const points = Array.from({ length: keys.size() }, (_, i) => ({ ...keys.get(i).pt }));
      // Full-card registration owns these exact Mats until its descriptor is
      // released. Transfer ownership only after every extraction step succeeds.
      const owned = descriptors, retainedImage = fullRune ? gray : null, validMask = fullRune ? mask : null;
      const result = { points, descriptors, rune, fullRune, image: retainedImage, mask: validMask,
        dispose: () => { owned.delete(); retainedImage?.delete(); validMask?.delete(); } };
      descriptors = null;
      if (fullRune) gray = mask = null;
      return result;
    } finally {
      pixels?.delete(); gray?.delete(); mask?.delete(); keys?.delete(); descriptors?.delete();
    }
  };
  const compare = (source, reference, id, pairs = []) => {
    if (source.points.length < 32 || reference.points.length < 32) return { id, good: 0, inliers: 0 };
    const matches = matchOrbDescriptors(cv, matcher, source.descriptors, reference.descriptors);
    const seen = new Set();
    for (const {queryIdx, trainIdx, distance} of matches.sort((x, y) => x.distance - y.distance)) {
      if (seen.has(trainIdx)) continue;
      seen.add(trainIdx);
      pairs.push({ p: source.points[queryIdx], q: reference.points[trainIdx], distance });
    }
    return estimate(pairs, id, source, reference);
  };
  const combine = (ordinary, expanded, full, id, sourceHeight, referenceHeight) => {
    if (fullRune || ordinary.length < 8 || expanded.length < 8) return null;
    const pairs = distinctRunePairs(ordinary, expanded, full, sourceHeight, referenceHeight);
    if (pairs.length === ordinary.length) return null;
    return estimate(pairs, id, { rune: true });
  };
  const estimate = (good, id, source, reference) => {
    const empty = { id, good: good.length, inliers: 0 };
    if (good.length < 8) return empty;
    const mask = new cv.Mat();
    let a, b, homography;
    try {
      a = cv.matFromArray(good.length, 1, cv.CV_32FC2, good.flatMap(({p}) => [p.x, p.y]));
      b = cv.matFromArray(good.length, 1, cv.CV_32FC2, good.flatMap(({q}) => [q.x, q.y]));
      cv.setRNGSeed(1827);
      homography=cv.findHomography(a,b,cv.RANSAC,3,mask,1000,.995);
      if(homography.empty())return empty;
      // The dense artwork warps below can grow the WASM heap. Preserve the
      // nine coefficients before taking any more allocating OpenCV calls.
      const h=Array.from(homography.data64F), inlierMask=mask.data;
      const project=p=>{const z=h[6]*p.x+h[7]*p.y+h[8];return{x:(h[0]*p.x+h[1]*p.y+h[2])/z,y:(h[3]*p.x+h[4]*p.y+h[5])/z};};
      const inside=[],targets=[],errors=[];
      good.forEach(({p,q},i)=>{if(inlierMask[i]){const v=project(p);inside.push(p);targets.push(q);errors.push(Math.hypot(v.x-q.x,v.y-q.y));}});
      if(inside.length<4)return empty;
      const corners=[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}].map(project);
      const crosses=corners.map((p,i)=>{const q=corners[(i+1)%4],r=corners[(i+2)%4];return(q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x);});
      const projectedArea=area(corners)/(width*height);
      const validProjection=corners.every(p=>Number.isFinite(p.x+p.y)&&p.x>=-width&&p.x<=width*2&&p.y>=-height&&p.y<=height*2)&&
        crosses.every(v=>v>0)&&projectedArea>=.3&&projectedArea<=2.5;
      errors.sort((x,y)=>x-y);
      const span=(key,size)=>(Math.max(...inside.map(p=>p[key]))-Math.min(...inside.map(p=>p[key])))/size;
      const maskHeight = source.fullRune ? 550 : source.rune ? 277 : 208;
      return {id,good:good.length,inliers:inside.length,ratio:inside.length/good.length,
        coverage:hullArea(inside)/(362*maskHeight),referenceCoverage:hullArea(targets)/(362*maskHeight),
        spanX:span('x',362),spanY:span('y',maskHeight),error:errors[Math.floor(errors.length/2)],validProjection,
        ...(fullRune&&validProjection?{registeredArtwork:registeredArtwork(source,reference,homography),homography:h}:{})};
    } finally {mask.delete();a?.delete();b?.delete();homography?.delete();}
  };
  return {extract,compare,combine,dispose(){orb.delete();runeTop?.delete();matcher.delete();}};
}

// The top masks share coordinates. The full view covers 86% of card
// height instead of 50%, from the same origin. Map pixel centres and
// exclude everything below the shared illustration in BOTH images.
export function distinctRunePairs(ordinary, expanded, full, sourceHeight, referenceHeight) {
  // Both drawImage calls round the native crop height before resizing.
  // Reference and camera heights can differ even at identical aspect ratios.
  const scale = h => 336 * Math.round(h * .86) / (600 * Math.round(h * .5));
  const sourceScale = scale(sourceHeight), referenceScale = scale(referenceHeight);
  const convert = (p, factor) => ({ x: p.x, y: (p.y + .5) * factor - .5 });
  const extra = full.map(({p, q, distance}) => ({
    p: convert(p, sourceScale), q: convert(q, referenceScale), distance,
  })).filter(({p, q}) => p.y >= 25 && p.y <= 302 && q.y >= 25 && q.y <= 302);

  // Retain original pairs. Add new matches in Hamming distance order
  // only if neither endpoint repeats a corner within two pixels.
  const close = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= 4;
  const kept = [...ordinary];
  for (const pair of [...expanded, ...extra].sort((a, b) => a.distance - b.distance)) {
    if (!kept.some(other => close(other.p, pair.p) || close(other.q, pair.q))) kept.push(pair);
  }
  return kept;
}
