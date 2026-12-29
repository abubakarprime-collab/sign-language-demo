// sign-motion.js
// Motion maths for the signing character: recorded sign files -> frames the
// character can draw. Pure functions, no DOM and no Three.js. Node-testable.
//
// The recorded landmarks are not drawn as they are, because (measured on the
// 65 sign files):
//  - the shoulders are lopsided in every frame (left 83 mm lower) and the arm
//    bones change length by 10-28%. So the torso is a fixed symmetric template
//    and each arm is solved from the shoulder to the recorded wrist with
//    constant bone lengths (the wrist carries the sign; the elbow bends the way
//    it was recorded where the recording can tell, otherwise by rule);
//  - the body sways in depth (86 mm within a sign; 17 mm sideways, left as it
//    is). Each frame is shifted in z so the shoulder midpoint sits on the
//    template; head and wrists shift together, so hand-to-face distances are kept;
//  - the points jitter. Pose and hand shape are smoothed once over the clip;
//  - a hand is untracked in about 40% of frames, and a few tracked hands are
//    collapsed (palm under 50 mm). Gaps inside a sign are interpolated; before
//    the first and after the last tracked frame a relaxed hand is shown, so a
//    hand never vanishes;
//  - in a few frames the tracker filed the signing hand under the idle side; such
//    a shape is taken off the hanging hand and given back to the signing hand;
//  - hands are pushed out of the head and in front of the chest.
// None of this makes the result validated PSL: every animation is "development".
//
// Units: millimetres. Axes as in the files: x = signer's left, y = down,
// z = away from the viewer; the hip centre is the origin.
// Frame layout as in the files: 225 numbers = pose 33 + left hand 21 + right
// hand 21 (xyz), with the hands already moved onto the wrists. Only the points
// the character draws are meaningful: ears 7, 8 (head position), shoulders
// 11, 12, elbows 13, 14, wrists 15, 16, hips 23, 24 and the two hands.

(function () {
  var N = 225, FPS = 25;
  var T = {
    shoulder: [[160, -450, -30], [-160, -450, -30]],   // left, right
    hip: [[95, 0, 0], [-95, 0, 0]],
    upper: 270, fore: 250,                 // arm bone lengths
    torso: { halfW: 165, halfD: 55, taper: 0.66 },   // drawn torso: half width and depth at the shoulders, hips = taper x that
    headR: 110,                            // hands stay outside this sphere around the ear midpoint
    chestZ: -105, backZ: 30, soft: 80,     // hands stay in front of chestZ over the torso, of backZ elsewhere, blended over soft mm
    fade: 4,                               // frames of cross-fade between a tracked and a relaxed hand
    minPalm: 50                            // a tracked hand with a shorter palm is a tracking failure
  };
  var ARMS = [
    { side: 0, out: 1, sh: 11, el: 13, wr: 15, hand: 33 },    // left
    { side: 1, out: -1, sh: 12, el: 14, wr: 16, hand: 54 }    // right
  ];
  var B3 = [0.25, 0.5, 0.25], B5 = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16];

  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
  function len(a) { return Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
  function unit(a) { var l = len(a); return l > 1e-6 ? [a[0] / l, a[1] / l, a[2] / l] : null; }
  // v with its part along the unit vector u removed, as a unit vector (null when v is parallel to u).
  function across(v, u) { return unit(add(v, u, -dot(v, u))); }
  function get(f, k) { return [f[k * 3], f[k * 3 + 1], f[k * 3 + 2]]; }
  function put(f, k, v) { f[k * 3] = v[0]; f[k * 3 + 1] = v[1]; f[k * 3 + 2] = v[2]; }

  // Zero-phase smoothing of one series with a symmetric kernel (ends repeat the edge value).
  function conv(x, kernel) {
    var h = (kernel.length - 1) / 2, n = x.length, out = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var s = 0;
      for (var j = -h; j <= h; j++) { s += x[Math.max(0, Math.min(n - 1, i + j))] * kernel[j + h]; }
      out[i] = s;
    }
    return out;
  }
  // 3-point median: removes single-frame spikes before the smoothing spreads them.
  function med3(x) {
    var out = Float32Array.from(x);
    for (var i = 1; i < x.length - 1; i++) {
      var a = x[i - 1], b = x[i], c = x[i + 1];
      out[i] = Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));
    }
    return out;
  }

  // Relaxed right hand, 21 points relative to the wrist, in forearm coordinates
  // (along the forearm, thumb side, palm normal). Median of the first and last
  // tracked frame of each sign (130 frames). The left hand is its mirror.
  var RELAX_R = [0,0,0, 27,19,-11, 50,26,-24, 76,25,-32, 97,20,-37, 91,16,-3, 105,15,-16, 103,18,-32, 95,15,-38, 90,0,0, 108,-3,-19,
    96,-1,-33, 79,3,-40, 87,-15,-1, 96,-17,-18, 85,-15,-33, 70,-11,-36, 73,-25,-3, 82,-28,-17, 77,-27,-31, 66,-21,-33];
  function relaxedHand(side, elbow, wrist) {
    var u = unit(sub(wrist, elbow)) || [0, 1, 0];
    var v = across([0, 0, -1], u) || across([0, -1, 0], u);   // thumb side faces the viewer when the arm hangs
    var w = cross(u, v), m = side === 0 ? -1 : 1, out = new Float32Array(63);
    for (var j = 0; j < 21; j++) {
      for (var k = 0; k < 3; k++) { out[j * 3 + k] = RELAX_R[j * 3] * u[k] + RELAX_R[j * 3 + 1] * v[k] + m * RELAX_R[j * 3 + 2] * w[k]; }
    }
    return out;
  }

  // Palm length of a hand shape (21 points relative to the wrist): wrist to middle knuckle.
  function palm(r) { return Math.sqrt(r[27] * r[27] + r[28] * r[28] + r[29] * r[29]); }
  // Orientation of a hand shape: unit vectors along the palm, across it (pinky to index
  // knuckle) and out of it.
  function handAxes(r) {
    var u = unit([r[27], r[28], r[29]]) || [0, 1, 0];
    var v = across([r[15] - r[51], r[16] - r[52], r[17] - r[53]], u) || across([0, 0, 1], u) || [1, 0, 0];
    return [u, v, cross(u, v)];
  }
  // Blend of two hand shapes. A straight blend of two differently turned hands shrinks (to
  // nothing when they point opposite ways), so the hand is turned from one orientation to
  // the other and only the positions of the points within the hand are blended.
  function blendHand(a, b, t) {
    var A = handAxes(a), B = handAxes(b), s = [0, 0, 0], c = -1, out = new Float32Array(63), i, j;
    // The turn from A to B: axis x 2 sin(angle) = sum of A[i] x B[i]; 1 + 2 cos(angle) = sum of A[i] . B[i].
    for (i = 0; i < 3; i++) { s = add(s, cross(A[i], B[i]), 1); c += dot(A[i], B[i]); }
    var axis = unit(s) || A[0], angle = Math.atan2(len(s), c) * t, cos = Math.cos(angle), sin = Math.sin(angle);
    var X = A.map(function (x) { return add(add(add([0, 0, 0], x, cos), cross(axis, x), sin), axis, dot(axis, x) * (1 - cos)); });
    for (j = 0; j < 63; j += 3) {
      var p = [a[j], a[j + 1], a[j + 2]], q = [b[j], b[j + 1], b[j + 2]], o = [0, 0, 0];
      for (i = 0; i < 3; i++) { o = add(o, X[i], dot(p, A[i]) * (1 - t) + dot(q, B[i]) * t); }
      out[j] = o[0]; out[j + 1] = o[1]; out[j + 2] = o[2];
    }
    return out;
  }

  // One hand block of a frame: 21 points relative to the hand's own wrist.
  function shapeOf(f, b) {
    var r = new Float32Array(63);
    for (var c = 0; c < 63; c++) { r[c] = f[b * 3 + c] - f[b * 3 + c % 3]; }
    return r;
  }
  // One hand block of a sign file -> the shape in each frame, or null. A missing hand is
  // all zeros in the file. A palm under 50 mm (median 94) is a tracking failure and counts
  // as missing too.
  function handRel(F, b) {
    return F.map(function (f) { var r = shapeOf(f, b); return palm(r) >= T.minPalm ? r : null; });
  }
  // The tracker sometimes files the signing hand under the other side: a hand shape on an
  // arm that hangs at rest (seen from the front; the recorded depth sways), pointing away
  // from where the pose has that arm's own hand (index and pinky, points 17-20). Such a
  // shape is taken off the idle hand, which would flip up, and given to the other hand
  // unless that has a shape of its own.
  function refile(F, rels) {
    F.forEach(function (f, i) {
      ARMS.forEach(function (arm) {
        var r = rels[arm.side][i], w = get(f, arm.wr), rest = get(REST, arm.wr), other = 1 - arm.side;
        if (!r || Math.sqrt((w[0] - rest[0]) * (w[0] - rest[0]) + (w[1] - rest[1]) * (w[1] - rest[1])) > 120) { return; }
        var own = sub(add(get(f, arm.wr + 2), get(f, arm.wr + 4), 1), add(w, w, 1));
        if (dot([r[27], r[28], r[29]], own) < 0) { rels[other][i] = rels[other][i] || r; rels[arm.side][i] = null; }
      });
    });
  }
  // One hand's shapes -> { first, last, rel }: the tracked span and, for each frame
  // inside it, the shape with gaps filled and smoothed.
  function handTrack(rel) {
    var n = rel.length, first = -1, last = -1, i, c;
    for (i = 0; i < n; i++) { if (rel[i]) { if (first < 0) { first = i; } last = i; } }
    if (first < 0) { return { first: -1, last: -1, rel: rel }; }
    for (i = first; i <= last; i++) {
      if (rel[i]) { continue; }
      var a = i - 1, z = i; while (!rel[z]) { z++; }      // rel[a] is tracked or already filled
      rel[i] = blendHand(rel[a], rel[z], 1 / (z - a));
    }
    for (c = 0; c < 63; c++) {
      var s = new Float32Array(last - first + 1);
      for (i = first; i <= last; i++) { s[i - first] = rel[i][c]; }
      s = conv(med3(s), B5);
      for (i = first; i <= last; i++) { rel[i][c] = s[i - first]; }
    }
    return { first: first, last: last, rel: rel };
  }
  // Hand shape for frame i: tracked inside the span, relaxed outside it, cross-faded at the edges.
  function handShape(track, i, side, elbow, wrist) {
    var d = track.first < 0 ? Infinity : i < track.first ? track.first - i : i > track.last ? i - track.last : 0;
    if (d === 0) { return track.rel[i]; }
    var relaxed = relaxedHand(side, elbow, wrist);
    if (d > T.fade) { return relaxed; }
    return blendHand(track.rel[i < track.first ? track.first : track.last], relaxed, d / (T.fade + 1));
  }

  // Authored rule for the elbow: it bends out and down, and more to the back the further
  // the wrist is out to the side (a hanging arm then looks straight from the front, and
  // no forearm crosses the torso).
  function rulePole(shoulder, wrist) {
    var out = shoulder[0] < 0 ? -1 : 1, beside = Math.max(0, Math.min(1, (out * wrist[0] - 130) / 100));
    return [out, 0.4, 0.3 + 2 * beside];
  }
  // Two-bone arm with fixed lengths. The wrist stays where it is asked to be (pulled in
  // only when out of reach). The elbow bends toward the given direction, by default the rule's.
  function solveArm(shoulder, wrist, toward) {
    var a = T.upper, b = T.fore;
    var d = sub(wrist, shoulder), dir = unit(d) || [0, 1, 0];
    var r = Math.max(Math.abs(a - b) + 1, Math.min(a + b - 1, len(d)));
    var x = (a * a - b * b + r * r) / (2 * r), h = Math.sqrt(Math.max(0, a * a - x * x));
    var pole = across(toward || rulePole(shoulder, wrist), dir) || [shoulder[0] < 0 ? -1 : 1, 0, 0];
    return { elbow: add(add(shoulder, dir, x), pole, h), wrist: add(shoulder, dir, r) };
  }
  // Is the point inside the drawn torso?
  function inTorso(p) {
    var s = p[1] / T.shoulder[0][1], k = T.torso.taper + (1 - T.torso.taper) * s;     // s: 0 at the hips, 1 at the shoulders
    var x = p[0] / (T.torso.halfW * k), z = (p[2] - T.shoulder[0][2] * s) / (T.torso.halfD * k);
    return s > 0 && s < 1 && x * x + z * z < 1;
  }
  // Arm of a recorded frame. The elbow bends the way it was recorded (rec: recorded
  // shoulder to recorded elbow) as far as the recording can tell: an almost straight
  // recorded arm says nothing about the bend, so the rule takes over as the recorded elbow
  // comes within 120 to 40 mm of the line from shoulder to wrist. The recorded depth is
  // noisy and can put the forearm through the torso (30 frames of "doctor"); the bend is
  // then moved half way to the rule, then all the way.
  function recordedArm(shoulder, wrist, rec) {
    var dir = unit(sub(wrist, shoulder)) || [0, 1, 0], side = add(rec, dir, -dot(rec, dir)), rule = unit(rulePole(shoulder, wrist));
    var w = Math.max(0, Math.min(1, (len(side) - 40) / 80)), s, k;
    for (var pass = 0; pass < 3; pass++) {
      s = solveArm(shoulder, wrist, add(add([0, 0, 0], rule, 1 - w), unit(side) || rule, w));
      for (k = 0; k <= 8 && !inTorso(add(s.elbow, sub(s.wrist, s.elbow), k / 8)); k++) { }
      if (k > 8) { break; }
      w = pass ? 0 : w / 2;
    }
    return s;
  }
  // Re-solves both arms of a frame, each bending toward its present elbow; the hands
  // follow the wrists. Restores the bone lengths after smoothing or blending.
  function fixArms(f) {
    ARMS.forEach(function (arm) {
      var shoulder = get(f, arm.sh), w = get(f, arm.wr), s = solveArm(shoulder, w, sub(get(f, arm.el), shoulder)), d = sub(s.wrist, w);
      put(f, arm.el, s.elbow);
      for (var j = -1; j < 21; j++) { var k = j < 0 ? arm.wr : arm.hand + j; put(f, k, add(get(f, k), d, 1)); }
    });
    return f;
  }

  // How far a hand (21 points) must move, as a whole, to be outside the head sphere and
  // in front of the chest. Both pushes grow smoothly from zero, so they cause no jumps.
  function clearBody(pts, headCentre) {
    var off = [0, 0, 0], middle = [0, 0, 0], j;
    for (j = 0; j < pts.length; j++) { middle = add(middle, pts[j], 1 / pts.length); }
    // For a hand between chin and chest one push can undo the other, so both are repeated.
    // Neither ever moves the hand away from the viewer, so this settles.
    for (var pass = 0; pass < 3; pass++) {
      // Head: along the line from the head centre to the middle of the hand, as far as the
      // deepest point needs to reach the sphere surface.
      var u = sub(add(middle, off, 1), headCentre), push = 0, over = 0;
      u[2] = Math.min(u[2], 0);
      u = unit(u) || [0, 0, -1];
      for (j = 0; j < pts.length; j++) {
        var q = sub(add(pts[j], off, 1), headCentre), inside = T.headR * T.headR - dot(q, q), along = dot(q, u);
        if (inside > 0) { push = Math.max(push, Math.sqrt(along * along + inside) - along); }
      }
      off = add(off, u, push);
      // Chest: the limit is chestZ inside the torso outline (seen from the front) and moves
      // back to backZ over T.soft mm outside it.
      for (j = 0; j < pts.length; j++) {
        var p = add(pts[j], off, 1), top = T.shoulder[0][1];
        var halfW = T.torso.halfW * (T.torso.taper + (1 - T.torso.taper) * Math.max(0, Math.min(1, p[1] / top)));
        var open = Math.max(Math.abs(p[0]) - halfW, p[1], top - p[1], 0) / T.soft;
        over = Math.max(over, p[2] - (T.chestZ + (T.backZ - T.chestZ) * Math.min(1, open)));
      }
      off[2] -= over;
    }
    return off;
  }

  // Sign file -> finished frames (one per recorded frame).
  function bakeSign(sign) {
    var F = sign.frames, n = F.length, cols = [], frames = [], i, c;
    for (c = 0; c < 99; c++) {
      var x = new Float32Array(n);
      for (i = 0; i < n; i++) { x[i] = F[i][c]; }
      cols.push(conv(x, B3));
    }
    // Depth sway: the z of the shoulder midpoint, smoothed harder, is moved onto the template.
    var sway = new Float32Array(n);
    for (i = 0; i < n; i++) { sway[i] = (cols[35][i] + cols[38][i]) / 2 - T.shoulder[0][2]; }
    sway = conv(sway, B5);
    var rels = ARMS.map(function (arm) { return handRel(F, arm.hand); });
    refile(F, rels);
    var tracks = rels.map(handTrack);
    for (i = 0; i < n; i++) {
      var f = new Float32Array(N);
      for (c = 0; c < 99; c++) { f[c] = cols[c][i] - (c % 3 === 2 ? sway[i] : 0); }
      var head = add(get(f, 7), sub(get(f, 8), get(f, 7)), 0.5);
      ARMS.forEach(function (arm) {
        var shoulder = T.shoulder[arm.side], rec = sub(get(f, arm.el), get(f, arm.sh)), s = recordedArm(shoulder, get(f, arm.wr), rec);
        var rel = handShape(tracks[arm.side], i, arm.side, s.elbow, s.wrist), pts = [], j;
        for (j = 0; j < 21; j++) { pts.push(add(s.wrist, [rel[j * 3], rel[j * 3 + 1], rel[j * 3 + 2]], 1)); }
        var off = clearBody(pts, head);
        if (len(off) > 0) { s = recordedArm(shoulder, add(s.wrist, off, 1), rec); }
        put(f, arm.el, s.elbow); put(f, arm.wr, s.wrist);
        for (j = 0; j < 21; j++) { put(f, arm.hand + j, add(s.wrist, [rel[j * 3], rel[j * 3 + 1], rel[j * 3 + 2]], 1)); }
      });
      put(f, 11, T.shoulder[0]); put(f, 12, T.shoulder[1]); put(f, 23, T.hip[0]); put(f, 24, T.hip[1]);
      frames.push(f);
    }
    // The elbow can swing fast when the wrist passes close to the shoulder: smooth the
    // solved elbows (points 13, 14), then restore the bone lengths.
    for (c = 39; c < 45; c++) {
      var e = new Float32Array(n);
      for (i = 0; i < n; i++) { e[i] = frames[i][c]; }
      e = conv(e, B5);
      for (i = 0; i < n; i++) { frames[i][c] = e[i]; }
    }
    frames.forEach(fixArms);
    return frames;
  }

  // Neutral pose (authored, symmetric): template torso, the median recorded head position,
  // arms hanging at the measured start position of the clips, relaxed hands.
  function restFrame() {
    var f = new Float32Array(N);
    put(f, 7, [77, -575, -184]); put(f, 8, [-77, -575, -184]);
    put(f, 11, T.shoulder[0]); put(f, 12, T.shoulder[1]); put(f, 23, T.hip[0]); put(f, 24, T.hip[1]);
    ARMS.forEach(function (arm) {
      var s = solveArm(T.shoulder[arm.side], [arm.out * 225, -8, -25]);
      var rel = relaxedHand(arm.side, s.elbow, s.wrist);
      put(f, arm.el, s.elbow); put(f, arm.wr, s.wrist);
      for (var j = 0; j < 21; j++) { put(f, arm.hand + j, add(s.wrist, [rel[j * 3], rel[j * 3 + 1], rel[j * 3 + 2]], 1)); }
    });
    return f;
  }
  var REST = restFrame();

  function lerpFrame(a, b, t, out) {
    out = out || new Float32Array(N);
    for (var c = 0; c < N; c++) { out[c] = a[c] + (b[c] - a[c]) * t; }
    return out;
  }
  // Larger of the two wrist distances between two frames.
  function wristDist(a, b) { return Math.max(len(sub(get(a, 15), get(b, 15))), len(sub(get(a, 16), get(b, 16)))); }
  // A sign that follows another one starts 2 frames before a wrist leaves the rest position.
  function trimIn(frames) {
    for (var i = 0; i < frames.length; i++) { if (wristDist(frames[i], REST) > 120) { return Math.max(0, i - 2); } }
    return 0;
  }
  // A sign that is followed by another one ends with its last tracked hand. What the
  // performer does after that is not part of the sign (in "i" the other arm crosses the belly).
  function trimOut(sign, start) {
    var a = handRel(sign.frames, ARMS[0].hand), b = handRel(sign.frames, ARMS[1].hand), i = sign.frames.length - 1;
    while (i > start && !a[i] && !b[i]) { i--; }
    return i;
  }

  // Sign files in order -> { fps, duration, frames, marks: [{ id, from, to }] }:
  // rest, sign 1, sign 2, ..., rest, joined by eased blends whose length follows the
  // distance the wrists must travel (4 to 15 frames). The joins are not recorded motion.
  function buildTimeline(signs) {
    var frames = [REST], marks = [];
    function bridge(to) {
      var from = frames[frames.length - 1], n = Math.max(4, Math.min(15, Math.round(wristDist(from, to) / 25)));
      for (var k = 1; k < n; k++) {
        var t = k / n, e = t * t * (3 - 2 * t), f = fixArms(lerpFrame(from, to, e));
        // The hands turn from one shape to the other (a sign cut at its last tracked frame
        // can end with the hand up, and the next one starts with it hanging).
        ARMS.forEach(function (arm) {
          var r = blendHand(shapeOf(from, arm.hand), shapeOf(to, arm.hand), e), w = get(f, arm.wr);
          for (var j = 0; j < 21; j++) { put(f, arm.hand + j, add(w, [r[j * 3], r[j * 3 + 1], r[j * 3 + 2]], 1)); }
        });
        frames.push(f);
      }
    }
    signs.forEach(function (sign, si) {
      var baked = bakeSign(sign), start = si === 0 ? 0 : trimIn(baked), end = si === signs.length - 1 ? baked.length - 1 : trimOut(sign, start);
      bridge(baked[start]);
      marks.push({ id: sign.id, from: frames.length, to: frames.length + end - start });
      for (var i = start; i <= end; i++) { frames.push(baked[i]); }
    });
    bridge(REST);
    frames.push(REST);
    return { fps: FPS, duration: (frames.length - 1) / FPS, frames: frames, marks: marks };
  }
  // Frame at a time in seconds, interpolated between two recorded frames (clamped at both ends).
  function sampleAt(timeline, seconds, out) {
    var last = timeline.frames.length - 1, x = Math.max(0, Math.min(last, seconds * timeline.fps)), i = Math.floor(x);
    return lerpFrame(timeline.frames[i], timeline.frames[Math.min(last, i + 1)], x - i, out);
  }

  var api = { T: T, bakeSign: bakeSign, restFrame: restFrame, buildTimeline: buildTimeline, sampleAt: sampleAt, solveArm: solveArm, clearBody: clearBody };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; } else { window.SignMotion = api; }
})();
