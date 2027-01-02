// psl-robust.js
// Stronger analysis of a whole recorded/uploaded video (used by Process Video).
//
// The tracker gives one frame every 0.04 s: { vec: [150 numbers], hand, t }.
// Before, each run of "hand visible" frames was matched once, as it was.
// That failed on real recordings for three reasons, fixed here:
//  1. Tracking flicker: a hand disappears for a few frames in the middle
//     of a sign. -> Short gaps are filled by interpolating that hand.
//  2. Extra movement before/after the sign (raising the hands slowly,
//     scratching, holding the pose too long). -> We try trimmed windows
//     of each performance and keep the window that matches best.
//  3. One sign split into two pieces by a tracking drop-out. -> Pieces
//     close together are also tried joined.
// Every window still has to pass the same strict test as before
// (pslClassify: threshold, margin over the other signs, not closer to
// a different PSL sign, hands lowered at the end). Nothing is forced.

(function (root) {
  var GAP_FILL_S = 0.36;       // hand missing for at most this long -> interpolate
  var SPLIT_GAP_S = 0.5;       // hands gone longer than this -> next performance
  var JOIN_GAP_S = 1.0;        // pieces closer than this are also tried joined
  var MIN_WINDOW_S = 0.6;      // shortest window that can be a sign
  var MIN_ACTIVE_FRAMES = 8;
  var TRIM_START_MAX = 0.4;    // try trimming up to 40% from the start...
  var TRIM_END_MAX = 0.3;      // ...and up to 30% from the end
  var STEPS = 6;               // trim positions tried at each end
  var SEQ_LEN = 28;

  function classify(seq, endFirst) {
    var fn = root.pslClassify || (typeof pslClassify === "function" ? pslClassify : null);
    return fn(seq, root.PSL_TEMPLATES, root.PSL_GALLERY, endFirst);
  }

  // A hand block (21 points) the tracker did not see is filled with the
  // wrist position, so all 21 points are equal.
  function handPresent(vec, block) {
    var b = block * 2, x0 = vec[b], y0 = vec[b + 1];
    for (var i = 1; i < 21; i++) {
      if (Math.abs(vec[b + i * 2] - x0) > 1e-6 || Math.abs(vec[b + i * 2 + 1] - y0) > 1e-6) { return true; }
    }
    return false;
  }

  // Fill short tracking gaps of each hand by linear interpolation.
  function fillGaps(frames) {
    var out = frames.map(function (f) { return { vec: f.vec.slice(), hand: f.hand, t: f.t }; });
    [33, 54].forEach(function (block) {
      var present = out.map(function (f) { return handPresent(f.vec, block); });
      var last = -1;
      for (var i = 0; i < out.length; i++) {
        if (!present[i]) { continue; }
        if (last >= 0 && i - last > 1 && out[i].t - out[last].t <= GAP_FILL_S) {
          for (var k = last + 1; k < i; k++) {
            var a = (out[k].t - out[last].t) / (out[i].t - out[last].t);
            for (var d = block * 2; d < (block + 21) * 2; d++) {
              out[k].vec[d] = out[last].vec[d] + (out[i].vec[d] - out[last].vec[d]) * a;
            }
            out[k].hand = true;
          }
        }
        last = i;
      }
    });
    return out;
  }

  // Runs of hand frames: [startIndex, endIndex].
  function segments(frames) {
    var segs = [], start = -1, lastHand = -1;
    for (var i = 0; i < frames.length; i++) {
      if (!frames[i].hand) { continue; }
      if (start < 0) { start = i; }
      else if (frames[i].t - frames[lastHand].t > SPLIT_GAP_S) { segs.push([start, lastHand]); start = i; }
      lastHand = i;
    }
    if (start >= 0) { segs.push([start, lastHand]); }
    return segs;
  }

  function resample(frames, lo, hi) {
    var n = hi - lo + 1, seq = [];
    for (var k = 0; k < SEQ_LEN; k++) {
      var pos = lo + k * (n - 1) / (SEQ_LEN - 1);
      var a = Math.floor(pos), b = Math.min(a + 1, hi), t = pos - a;
      var va = frames[a].vec, vb = frames[b].vec, row = new Array(va.length);
      for (var d = 0; d < va.length; d++) { row[d] = va[d] + (vb[d] - va[d]) * t; }
      seq.push(row);
    }
    return seq;
  }

  function countHands(frames, lo, hi) {
    var c = 0;
    for (var i = lo; i <= hi; i++) { if (frames[i].hand) { c++; } }
    return c;
  }

  // Match one performance [s, e]: the plain window first (same as before),
  // then trimmed windows. Returns the best outcome, plus where it was found.
  function matchSegment(frames, s, e) {
    var lo0 = Math.max(0, s - 1), hi0 = Math.min(frames.length - 1, e + 1);
    if (countHands(frames, s, e) < MIN_ACTIVE_FRAMES) { return null; }
    if (frames[hi0].t - frames[lo0].t < MIN_WINDOW_S) { return null; }
    var plain = classify(resample(frames, lo0, hi0));
    plain.window = [frames[lo0].t, frames[hi0].t];
    // A full comparison with the dictionary costs up to 0.2 s, so the first window that
    // is recognised is the answer; trimmed windows are only tried to rescue a miss.
    if (plain.status === "detected") { return plain; }
    var best = null;
    var len = e - s;
    for (var i = 0; i <= STEPS && !best; i++) {
      for (var j = 0; j <= STEPS && !best; j++) {
        if (i === 0 && j === 0) { continue; }
        var lo = s + Math.round(len * TRIM_START_MAX * i / STEPS);
        var hi = e - Math.round(len * TRIM_END_MAX * j / STEPS);
        lo = Math.max(0, lo - 1); hi = Math.min(frames.length - 1, hi + 1);
        if (frames[hi].t - frames[lo].t < MIN_WINDOW_S) { continue; }
        if (countHands(frames, lo, hi) < MIN_ACTIVE_FRAMES) { continue; }
        var o = classify(resample(frames, lo, hi), true);
        if (o.status === "detected") {
          o.window = [frames[lo].t, frames[hi].t];
          o.trimmed = true;
          best = o;
        }
      }
    }
    return best || plain;
  }

  // frames: [{ vec, hand, t }] from the tracker, in time order.
  // Returns { outcomes: [...], filled: number of frames repaired }.
  function analyse(frames) {
    if (!frames || !frames.length) { return { outcomes: [], filled: 0 }; }
    var before = frames.filter(function (f) { return f.hand; }).length;
    var f = fillGaps(frames);
    var filled = f.filter(function (x) { return x.hand; }).length - before;
    var segs = segments(f).filter(function (sg) { return f[sg[1]].t - f[sg[0]].t >= 0.5; });

    var results = segs.map(function (sg) { return matchSegment(f, sg[0], sg[1]); });

    // Neighbouring pieces that did not match on their own: try them joined.
    for (var i = 0; i + 1 < segs.length; i++) {
      var a = results[i], b = results[i + 1];
      if ((a && a.status === "detected") || (b && b.status === "detected")) { continue; }
      if (f[segs[i + 1][0]].t - f[segs[i][1]].t > JOIN_GAP_S) { continue; }
      var joined = matchSegment(f, segs[i][0], segs[i + 1][1]);
      if (joined && joined.status === "detected") {
        results[i] = joined; results[i + 1] = null; i++;
      }
    }
    var outcomes = results.filter(function (o) { return o; });

    // Nothing matched at all: try the whole video as one performance.
    if (!outcomes.some(function (o) { return o.status === "detected"; })) {
      var hands = f.map(function (x, k) { return x.hand ? k : -1; }).filter(function (k) { return k >= 0; });
      if (hands.length >= MIN_ACTIVE_FRAMES) {
        var whole = matchSegment(f, hands[0], hands[hands.length - 1]);
        if (whole && whole.status === "detected") { outcomes = [whole]; }
        else if (whole && !outcomes.length) { outcomes = [whole]; }
      }
    }
    return { outcomes: outcomes, filled: Math.max(0, filled) };
  }

  root.PSLRobust = { analyse: analyse, fillGaps: fillGaps };
  if (typeof module !== "undefined" && module.exports) { module.exports = root.PSLRobust; }
})(typeof window !== "undefined" ? window : globalThis);
