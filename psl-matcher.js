// psl-matcher.js
// Sign matching for the PSL Everyday Signs mode.
//
// How it works, honestly:
// 1. While the visitor performs a sign, MediaPipe Holistic in the
//    browser records a short sequence of body + hand landmarks
//    (the same 75-point layout as the reference dictionary data).
// 2. The sequence is normalised (shoulder centre as origin, shoulder
//    width as the unit) and resampled to 28 frames, exactly like the
//    reference signs.
// 3. Each frame is reduced to what carries a sign: where the elbows and
//    wrists are, and the shape of each hand (its 20 points relative to
//    the wrist, scaled by the hand's own size). The head, torso and legs
//    barely move and only added noise.
// 4. The sequence is compared with DTW (dynamic time warping, tolerant of
//    signing a little faster or slower) against the supported signs AND
//    against every other sign of the reference dictionary (785 signs,
//    data/psl-gallery.bin). A mirrored copy is compared too, so
//    left-handed performers are treated fairly.
// 5. A supported sign is accepted ONLY if it is the closest of all those
//    signs, below a fixed distance, and clearly closer than the next one.
//    Otherwise the result is "uncertain". We never force a guess.
//
// The numbers below were chosen in a study on the dictionary itself
// (docs/RECOGNITION.md, tools/recognition-study.js). They have NOT been
// confirmed with recordings of other signers yet.
//
// The reference signs come from the Hamza Foundation Academy for the
// Deaf (Lahore) PSL dictionary recordings, via the
// sign-language-datasets project (CC BY 4.0). One reference performer
// per sign.

var PSL_DTW_BAND = 5;          // Sakoe-Chiba band half-width (frames)
var PSL_THRESHOLD = 0.55;      // best sign must be closer than this
var PSL_MARGIN = 0.95;         // and below 95% of the distance to any other sign
var PSL_END_MAX = 0.22;        // final-pose distance above this = sign looks unfinished
var PSL_FRAMES = 28;
var PSL_FEATURES = 88;         // per frame: elbows + wrists (8), left hand shape (40), right hand shape (40)
var PSL_POS_STEP = 32;         // positions are stored as round(value * 32) in one signed byte
var PSL_SHAPE_STEP = 40;       // hand-shape numbers as round(value * 40)
var PSL_NO_HAND = -128;        // marks a hand the tracker did not see
var pslLastOther = 0;          // where in the gallery the last rejecting sign starts

// Whole-pose distance, used only for the end-of-sign check.
// The legs (pose points 23-32, numbers 46-65) are left out: they play no part in a sign
// and a webcam rarely shows them, so the tracker only guesses where they are.
function pslFrameDistance(a, b) {
  var sum = 0;
  for (var i = 0; i < a.length; i++) {
    if (i >= 46 && i < 66) { continue; }
    var d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / (a.length - 20));
}

function pslByte(x) { return Math.max(-127, Math.min(127, Math.round(x))); }

// frames: 150-number frames -> one Int8Array with PSL_FEATURES bytes per frame.
function pslPack(frames) {
  var out = new Int8Array(frames.length * PSL_FEATURES);
  var ARM = [13, 14, 15, 16];
  for (var f = 0; f < frames.length; f++) {
    var v = frames[f], o = f * PSL_FEATURES, i, j;
    for (i = 0; i < 4; i++) {
      out[o + i * 2] = pslByte(v[ARM[i] * 2] * PSL_POS_STEP);
      out[o + i * 2 + 1] = pslByte(v[ARM[i] * 2 + 1] * PSL_POS_STEP);
    }
    for (var h = 0; h < 2; h++) {
      var base = h ? 54 : 33, at = o + 8 + h * 40;
      var wx = v[base * 2], wy = v[base * 2 + 1], size = 0;
      for (j = 1; j < 21; j++) {
        size += Math.sqrt(Math.pow(v[(base + j) * 2] - wx, 2) + Math.pow(v[(base + j) * 2 + 1] - wy, 2));
      }
      size /= 20;
      // A missing hand arrives as 21 copies of its wrist, so it has no size.
      for (j = 1; j < 21; j++) {
        out[at + (j - 1) * 2] = size < 0.02 ? PSL_NO_HAND : pslByte((v[(base + j) * 2] - wx) / size * PSL_SHAPE_STEP);
        out[at + (j - 1) * 2 + 1] = size < 0.02 ? PSL_NO_HAND : pslByte((v[(base + j) * 2 + 1] - wy) / size * PSL_SHAPE_STEP);
      }
    }
  }
  return out;
}

// Distance between frame i of packed A and frame j of packed B (B starts at bOff):
// half the arm-position difference plus each hand's shape difference.
function pslPackedFrameDistance(A, i, B, bOff, j) {
  var a = i * PSL_FEATURES, b = bOff + j * PSL_FEATURES, k, d, sum = 0;
  for (k = 0; k < 8; k++) { d = A[a + k] - B[b + k]; sum += d * d; }
  var total = 0.5 * Math.sqrt(sum / 8) / PSL_POS_STEP;
  for (var h = 0; h < 2; h++) {
    var ha = a + 8 + h * 40, hb = b + 8 + h * 40;
    var noA = A[ha] === PSL_NO_HAND, noB = B[hb] === PSL_NO_HAND;
    if (noA || noB) { total += (noA && noB) ? 0 : 0.5; continue; }
    sum = 0;
    for (k = 0; k < 40; k++) { d = A[ha + k] - B[hb + k]; sum += d * d; }
    total += Math.sqrt(sum / 40) / PSL_SHAPE_STEP;
  }
  return total;
}

// DTW distance between packed A and the packed sequence at B[bOff...],
// normalised by the path length so scores are comparable. Gives up
// (returns Infinity) as soon as the result must be above `limit`.
function pslDtwDistance(A, B, bOff, limit) {
  var n = PSL_FRAMES, INF = Infinity;
  var stop = (limit === undefined ? INF : limit) * 2 * n;
  var prev = new Float64Array(n).fill(INF);
  var curr = new Float64Array(n).fill(INF);
  for (var i = 0; i < n; i++) {
    var rowMin = INF;
    for (var j = Math.max(0, i - PSL_DTW_BAND); j <= Math.min(n - 1, i + PSL_DTW_BAND); j++) {
      var best = (i === 0 && j === 0) ? 0 : INF;
      if (i > 0 && prev[j] < best) { best = prev[j]; }
      if (j > 0 && curr[j - 1] < best) { best = curr[j - 1]; }
      if (i > 0 && j > 0 && prev[j - 1] < best) { best = prev[j - 1]; }
      curr[j] = pslPackedFrameDistance(A, i, B, bOff || 0, j) + best;
      if (curr[j] < rowMin) { rowMin = curr[j]; }
    }
    if (rowMin > stop) { return INF; }
    var tmp = prev; prev = curr; curr = tmp;
    curr.fill(INF);
  }
  return prev[n - 1] / (2 * n);
}

var PSL_POSE_PAIRS = [[1,4],[2,5],[3,6],[7,8],[9,10],[11,12],[13,14],[15,16],
  [17,18],[19,20],[21,22],[23,24],[25,26],[27,28],[29,30],[31,32]];

// Mirror a sequence (for left-handed performers): negate x, swap the
// body's left/right landmark pairs, and swap the two hand blocks.
function pslMirrorSequence(seq) {
  return seq.map(function (v) {
    var w = new Array(v.length);
    var i, j, c, a, b;
    for (i = 0; i < 75; i++) { w[i * 2] = -v[i * 2]; w[i * 2 + 1] = v[i * 2 + 1]; }
    for (i = 0; i < PSL_POSE_PAIRS.length; i++) {
      a = PSL_POSE_PAIRS[i][0]; b = PSL_POSE_PAIRS[i][1];
      for (c = 0; c < 2; c++) {
        var t = w[a * 2 + c]; w[a * 2 + c] = w[b * 2 + c]; w[b * 2 + c] = t;
      }
    }
    for (j = 0; j < 21; j++) {
      for (c = 0; c < 2; c++) {
        var t2 = w[(33 + j) * 2 + c];
        w[(33 + j) * 2 + c] = w[(54 + j) * 2 + c];
        w[(54 + j) * 2 + c] = t2;
      }
    }
    return w;
  });
}

function pslAvgLast(frames, count) {
  var out = new Array(frames[0].length).fill(0);
  for (var i = frames.length - count; i < frames.length; i++) {
    for (var j = 0; j < out.length; j++) { out[j] += frames[i][j] / count; }
  }
  return out;
}

// frames: array of 28 normalised 150-number frames (visitor).
// templates: window.PSL_TEMPLATES, the supported signs.
// gallery: Int8Array, the other dictionary signs packed by pslPack
// (data/psl-gallery.bin). They are rejection references, never outputs.
// Without a gallery nothing is accepted.
// endFirst: check the end pose before the dictionary (cheap before costly). An unfinished
// movement is then reported as "incomplete" even if another sign was closer, so use it
// only where the reason is not shown (the trimmed windows of Process Video).
// Returns { status, sign?, reason, score, scores } where reason is one of
// "ok", "threshold", "margin", "other-sign", "incomplete", "error".
function pslClassify(frames, templates, gallery, endFirst) {
  var size = PSL_FRAMES * PSL_FEATURES;
  if (!gallery || !gallery.length || gallery.length % size) {
    return { status: "uncertain", reason: "error", score: Infinity, scores: {} };
  }
  var mirrored = pslMirrorSequence(frames);
  var q = pslPack(frames), qm = pslPack(mirrored);
  var scores = {}, useMirror = {};
  var keys = Object.keys(templates);
  for (var k = 0; k < keys.length; k++) {
    var t = templates[keys[k]];
    if (!t.packed) { t.packed = pslPack(t.frames); }
    var dNormal = pslDtwDistance(q, t.packed, 0);
    var dMirror = pslDtwDistance(qm, t.packed, 0);
    useMirror[keys[k]] = dMirror < dNormal;
    scores[keys[k]] = Math.min(dNormal, dMirror);
  }
  var ranked = keys.slice().sort(function (x, y) { return scores[x] - scores[y]; });
  var best = ranked[0];

  if (scores[best] >= PSL_THRESHOLD) {
    return { status: "uncertain", reason: "threshold", score: scores[best], scores: scores };
  }
  // The best supported sign must be clearly closer than every other sign:
  // first the other supported signs, then the rest of the dictionary.
  var limit = scores[best] / PSL_MARGIN;
  if (ranked.length > 1 && scores[ranked[1]] <= limit) {
    return { status: "uncertain", reason: "margin", score: scores[best], scores: scores };
  }
  // A performance that stops mid-sign keeps its hands up at the end,
  // while every reference sign ends like its recording.
  var oriented = useMirror[best] ? mirrored : frames;
  var unfinished = pslFrameDistance(pslAvgLast(oriented, 5), pslAvgLast(templates[best].frames, 5)) > PSL_END_MAX;
  if (unfinished && endFirst) {
    return { status: "uncertain", reason: "incomplete", score: scores[best], scores: scores };
  }
  // The sign that rejected the last performance is tried first: Process Video asks about
  // many overlapping windows of one movement, and the same sign usually rejects them all.
  var first = pslLastOther < gallery.length ? pslLastOther : 0;
  for (var n = 0; n < gallery.length; n += size) {
    var off = (first + n) % gallery.length;
    if (pslDtwDistance(q, gallery, off, limit) <= limit || pslDtwDistance(qm, gallery, off, limit) <= limit) {
      pslLastOther = off;
      return { status: "uncertain", reason: "other-sign", score: scores[best], scores: scores };
    }
  }
  if (unfinished) {
    return { status: "uncertain", reason: "incomplete", score: scores[best], scores: scores };
  }
  return { status: "detected", sign: best, reason: "ok", score: scores[best], scores: scores };
}

// Node test hook (ignored in the browser).
if (typeof module !== "undefined" && module.exports) {
  module.exports = { pslClassify: pslClassify, pslDtwDistance: pslDtwDistance, pslPack: pslPack,
                     pslMirrorSequence: pslMirrorSequence, FRAMES: PSL_FRAMES, FEATURES: PSL_FEATURES };
}
