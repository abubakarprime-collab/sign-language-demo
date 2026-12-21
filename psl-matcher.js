// psl-matcher.js
// Template matching for the PSL Everyday Signs mode.
//
// How it works, honestly:
// 1. While the visitor performs a sign, MediaPipe Holistic in the
//    browser records a short sequence of body + hand landmarks
//    (the same 75-point layout as the reference dictionary data).
// 2. The sequence is normalised (shoulder centre as origin, shoulder
//    width as the unit) and resampled to 28 frames, exactly like the
//    reference templates in psl-templates.js.
// 3. We compare the visitor's sequence against each reference sign
//    using DTW (dynamic time warping), which tolerates people signing
//    a little faster or slower. We also compare against a mirrored
//    copy, so left-handed performers are treated fairly.
// 4. The closest sign is accepted ONLY if its distance is below a
//    fixed threshold AND clearly better than the runner-up.
//    Otherwise the result is "uncertain". We never force a guess.
//
// The reference templates come from the Hamza Foundation Academy for
// the Deaf (Lahore) PSL dictionary recordings, via the
// sign-language-datasets project (CC BY 4.0). One reference performer
// per sign.

var PSL_DTW_BAND = 5;          // Sakoe-Chiba band half-width (frames)
var PSL_THRESHOLD = 0.30;      // calibrated by code-level tests; see project notes
var PSL_MARGIN = 0.80;         // best must be < 80% of second-best distance
var PSL_END_MAX = 0.22;        // final-pose distance above this = sign looks unfinished

function pslFrameDistance(a, b) {
  var sum = 0;
  for (var i = 0; i < a.length; i++) {
    var d = a[i] - b[i];
    sum += d * d;
  }
  return Math.sqrt(sum / a.length);
}

// Dynamic time warping distance between two frame sequences,
// normalised by the total path length so scores are comparable.
function pslDtwDistance(seqA, seqB) {
  var n = seqA.length, m = seqB.length;
  var INF = Infinity;
  var prev = new Array(m).fill(INF);
  var curr = new Array(m).fill(INF);
  for (var i = 0; i < n; i++) {
    for (var j = 0; j < m; j++) {
      if (Math.abs(i - j) > PSL_DTW_BAND) { curr[j] = INF; continue; }
      var cost = pslFrameDistance(seqA[i], seqB[j]);
      if (i === 0 && j === 0) { curr[j] = cost; continue; }
      var best = INF;
      if (i > 0) { best = Math.min(best, prev[j]); }
      if (j > 0) { best = Math.min(best, curr[j - 1]); }
      if (i > 0 && j > 0) { best = Math.min(best, prev[j - 1]); }
      curr[j] = cost + best;
    }
    var tmp = prev; prev = curr; curr = tmp;
    curr.fill(INF);
  }
  return prev[m - 1] / (n + m);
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
// templates: window.PSL_TEMPLATES. distractors: window.PSL_DISTRACTORS —
// other real PSL signs kept only as rejection references, never outputs.
// Returns { status, sign?, reason, score, scores } where reason is one of
// "ok", "threshold", "margin", "other-sign", "incomplete".
function pslClassify(frames, templates, distractors) {
  var mirrored = pslMirrorSequence(frames);
  var scores = {};
  var endPose = {};
  var keys = Object.keys(templates);
  for (var k = 0; k < keys.length; k++) {
    var key = keys[k];
    var dNormal = pslDtwDistance(frames, templates[key].frames);
    var dMirror = pslDtwDistance(mirrored, templates[key].frames);
    var useMirror = dMirror < dNormal;
    scores[key] = Math.min(dNormal, dMirror);
    var oriented = useMirror ? mirrored : frames;
    endPose[key] = pslFrameDistance(pslAvgLast(oriented, 5), pslAvgLast(templates[key].frames, 5));
  }
  var ranked = keys.slice().sort(function (x, y) { return scores[x] - scores[y]; });
  var best = ranked[0], second = ranked[1];

  if (scores[best] >= PSL_THRESHOLD) {
    return { status: "uncertain", reason: "threshold", score: scores[best], scores: scores };
  }
  if (scores[best] >= PSL_MARGIN * scores[second]) {
    return { status: "uncertain", reason: "margin", score: scores[best], scores: scores };
  }
  // If the movement matches a different (unsupported) PSL sign better
  // than any supported sign, refuse to mislabel it.
  if (distractors) {
    var dKeys = Object.keys(distractors);
    for (var d = 0; d < dKeys.length; d++) {
      var dScore = Math.min(
        pslDtwDistance(frames, distractors[dKeys[d]].frames),
        pslDtwDistance(mirrored, distractors[dKeys[d]].frames));
      if (dScore <= scores[best]) {
        return { status: "uncertain", reason: "other-sign", score: scores[best], scores: scores };
      }
    }
  }
  // A performance that stops mid-sign keeps its hands up at the end,
  // while every reference sign ends with the hands lowered again.
  if (endPose[best] > PSL_END_MAX) {
    return { status: "uncertain", reason: "incomplete", score: scores[best], scores: scores };
  }
  return { status: "detected", sign: best, reason: "ok", score: scores[best], scores: scores };
}

// Node test hook (ignored in the browser).
if (typeof module !== "undefined" && module.exports) {
  module.exports = { pslClassify: pslClassify, pslDtwDistance: pslDtwDistance,
                     pslMirrorSequence: pslMirrorSequence,
                     setThreshold: function (t) { PSL_THRESHOLD = t; } };
}
