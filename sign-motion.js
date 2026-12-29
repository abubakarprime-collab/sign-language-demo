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
//  - the body sways in depth (86 mm within a sign). Each frame is shifted in z
//    so the shoulder midpoint sits on the template; head and wrists shift
//    together, so hand-to-face distances are kept in depth;
//  - the shoulder line leans (its midpoint is up to 52 mm to one side of its
//    usual place and 21 mm above it, per clip) and the head leans with it. The
//    drawn shoulders do not, so the head is moved back by the same amount and
//    stays on the neck. The wrists stay: hanging wrists do not lean with the shoulders;
//  - in a few clips the performer stands turned away from the usual direction;
//    each clip is turned back first (see faceFront);
//  - the points jitter. Pose and hand shape are smoothed once over the clip;
//  - a hand is untracked in about 40% of frames, and a few tracked hands are
//    collapsed (palm under 50 mm). Gaps inside a sign are interpolated; before
//    the first and after the last tracked frame a relaxed hand is shown, so a
//    hand never vanishes;
//  - known limit, not repaired: a hand seen edge-on is recorded flat (knuckle
//    row 7-37 mm wide against a median of 58 for the whole hold of I and most
//    of the left hand of TEA; under 20 mm in 4.5% of all tracked hands). It is
//    drawn as recorded: the frames around it are as flat, so there is nothing
//    better to fill in from;
//  - in a few frames the tracker filed the signing hand under the idle side; such
//    a shape is taken off the hanging hand and given back to the signing hand. A
//    lone shape on a raised arm that points away from the pose's own hand is dropped;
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
    minPalm: 50,                           // a tracked hand with a shorter palm is a tracking failure
    depth: 0.3,                            // weight of a miss in depth against a miss in the picture when the elbow is placed
    turn: 11,                              // degrees the recorded shoulder line is turned from the camera in a typical clip (right shoulder back)
    lean: 16                               // mm the recorded shoulder midpoint is to the left of the hips in a typical clip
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
  // The vector x turned about the unit vector axis by an angle given as cos and sin.
  function turned(x, axis, cos, sin) { return add(add(add([0, 0, 0], x, cos), cross(axis, x), sin), axis, dot(axis, x) * (1 - cos)); }
  // A hand shape carried along by its forearm: turned the shortest way that takes the unit
  // vector a to the unit vector b.
  function swing(r, a, b) {
    var k = cross(a, b), sin = len(k), cos = dot(a, b), out = new Float32Array(63);
    k = unit(k) || across([0, 0, 1], a) || [1, 0, 0];      // a and b in line: any axis across them
    for (var j = 0; j < 63; j += 3) {
      var q = turned([r[j], r[j + 1], r[j + 2]], k, cos, sin);
      out[j] = q[0]; out[j + 1] = q[1]; out[j + 2] = q[2];
    }
    return out;
  }
  // Blend of two hand shapes. A straight blend of two differently turned hands shrinks (to
  // nothing when they point opposite ways), so the hand is turned from one orientation to
  // the other and only the positions of the points within the hand are blended.
  function blendHand(a, b, t) {
    var A = handAxes(a), B = handAxes(b), s = [0, 0, 0], c = -1, out = new Float32Array(63), i, j;
    // The turn from A to B: axis x 2 sin(angle) = sum of A[i] x B[i]; 1 + 2 cos(angle) = sum of A[i] . B[i].
    for (i = 0; i < 3; i++) { s = add(s, cross(A[i], B[i]), 1); c += dot(A[i], B[i]); }
    var axis = unit(s) || A[0], angle = Math.atan2(len(s), c) * t, cos = Math.cos(angle), sin = Math.sin(angle);
    var X = A.map(function (x) { return turned(x, axis, cos, sin); });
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
  // The tracker sometimes files a hand shape under the wrong side or invents one. Such a
  // shape points away from where the pose has that arm's own hand (index and pinky, points
  // 17-20): 46% of the shapes that are alone in time do, against 1.7% of those inside a
  // tracked run. Two cases are repaired:
  //  - on an arm that hangs at rest (seen from the front; the recorded depth sways) it is
  //    the signing hand filed under the idle side. The whole tracked run at rest is taken
  //    off the idle hand, which would flip up, and each shape is given to the other hand
  //    unless that has a shape of its own;
  //  - on a raised arm, a shape alone in time (no tracked frame before or after) is
  //    dropped, so the hand keeps turning between its tracked neighbours instead of
  //    flipping for one frame. Inside a tracked run such shapes change smoothly from frame
  //    to frame (WASHROOM f39-44, WELCOME f11-16): there the hand really turns and the
  //    coarse pose points lag, so they are left alone.
  function refile(F, rels) {
    var was = rels.map(function (rel) { return rel.slice(); }), n = F.length;
    ARMS.forEach(function (arm) {
      var rel = was[arm.side], mine = rels[arm.side], other = rels[1 - arm.side], rest = get(REST, arm.wr), idle = [], away = [], i, j;
      for (i = 0; i < n; i++) {
        var r = rel[i], w = get(F[i], arm.wr), own = sub(add(get(F[i], arm.wr + 2), get(F[i], arm.wr + 4), 1), add(w, w, 1));
        idle[i] = Math.sqrt((w[0] - rest[0]) * (w[0] - rest[0]) + (w[1] - rest[1]) * (w[1] - rest[1])) <= 120;
        away[i] = !!r && dot([r[27], r[28], r[29]], own) < 0;
      }
      for (i = 0; i < n; i = j) {
        j = i + 1;
        if (!rel[i]) { continue; }
        if (!idle[i]) { if (away[i] && !rel[i - 1] && !rel[i + 1]) { mine[i] = null; } continue; }
        var bad = away[i];
        while (j < n && rel[j] && idle[j]) { bad = bad || away[j]; j++; }
        for (; bad && i < j; i++) { other[i] = other[i] || rel[i]; mine[i] = null; }
      }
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
    var mid = add(shoulder, dir, x);       // the elbow lies on a circle around this point, radius h
    return { elbow: add(mid, pole, h), wrist: add(shoulder, dir, r), mid: mid };
  }
  // Is the point inside the drawn torso?
  function inTorso(p) {
    var s = p[1] / T.shoulder[0][1], k = T.torso.taper + (1 - T.torso.taper) * s;     // s: 0 at the hips, 1 at the shoulders
    var x = p[0] / (T.torso.halfW * k), z = (p[2] - T.shoulder[0][2] * s) / (T.torso.halfD * k);
    return s > 0 && s < 1 && x * x + z * z < 1;
  }
  // Arm of a recorded frame. The template arm is longer than the recorded one (the left
  // arm is recorded 35% short), so the elbow cannot be where it was recorded. It is put
  // where it looks most like the recording from the front: of all bends that reach the
  // wrist, the one whose elbow is nearest the recorded elbow, with a miss in depth counted
  // T.depth times as much as a miss in the picture (the recorded depth is the tracker's
  // guess; measured, 0.3 is as low as it goes before elbows start to swing from frame to
  // frame). An almost straight recorded arm says nothing about the bend, so the rule takes
  // over as the recorded elbow comes within 120 to 40 mm of the line from shoulder to
  // wrist. It also takes over as the wrist comes within 240 to 140 mm of its place at
  // rest, seen from the front: the template arm is 80 mm longer than a hanging recorded
  // one, and bent toward the recording its elbow stood out to the side (up to 136 mm
  // further than at rest). A bend that puts the forearm through the torso is moved toward
  // the rule in quarter steps until the forearm is out.
  function recordedArm(shoulder, wrist, elbow) {
    var s = solveArm(shoulder, wrist), dir = unit(sub(s.wrist, shoulder)), v = sub(elbow, s.mid), rule = unit(rulePole(shoulder, wrist)), k;
    var t = dot(v, dir) / (dir[0] * dir[0] + dir[1] * dir[1] + dir[2] * dir[2] / T.depth);
    var side = [v[0] - t * dir[0], v[1] - t * dir[1], v[2] - t * dir[2] / T.depth], rest = get(REST, shoulder[0] < 0 ? 16 : 15);
    var up = (Math.sqrt((wrist[0] - rest[0]) * (wrist[0] - rest[0]) + (wrist[1] - rest[1]) * (wrist[1] - rest[1])) - 140) / 100;
    var w = Math.max(0, Math.min(1, (len(side) - 40) / 80, up));
    for (var pass = 0; pass <= 4; pass++) {
      var u = w * (1 - pass / 4);
      s = solveArm(shoulder, wrist, add(add([0, 0, 0], rule, 1 - u), unit(side) || rule, u));
      for (k = 0; k <= 8 && !inTorso(add(s.elbow, sub(s.wrist, s.elbow), k / 8)); k++) { }
      if (k > 8) { break; }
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

  // In a few clips the performer stands turned away from the usual direction (I, DOCTOR and
  // QUICK about 18 degrees further, WAIT 40 degrees the other way; head, elbows and hanging
  // wrists turn with the shoulders). Drawn on a body that faces the viewer, the hands of such
  // a clip land beside the body instead of in front of it. So every clip is turned about the
  // vertical line through the shoulder midpoint until its shoulder line (median over the
  // clip) has the usual direction. The usual 11 degrees stay: the parts of the body do not
  // agree on them (hanging wrists show -10), so they may be the tracker, not the performer.
  // The head points (0-10) are only moved sideways: the head is recorded 140 mm in front of
  // the shoulders but swings sideways with the turn as if it were 32 mm in front, so turning
  // it on the recorded depth would move it off the neck.
  function faceFront(F) {
    var yaw = F.map(function (f) { return Math.atan2(f[38] - f[35], f[33] - f[36]); }).sort(function (a, b) { return a - b; });
    var a = yaw[yaw.length >> 1] - T.turn * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
    return F.map(function (f) {
      var out = Float32Array.from(f), mx = (f[33] + f[36]) / 2, mz = (f[35] + f[38]) / 2, c;
      for (c = 0; c < 33; c += 3) { out[c] = f[c] + 32 * sin; }
      for (c = 33; c < N; c += 3) {
        var x = f[c] - mx, z = f[c + 2] - mz;
        out[c] = mx + x * cos - z * sin; out[c + 2] = mz + x * sin + z * cos;
      }
      return out;
    });
  }

  // Sign file -> finished frames (one per recorded frame).
  function bakeSign(sign) {
    var F = faceFront(sign.frames), n = F.length, cols = [], frames = [], i, c;
    for (c = 0; c < 99; c++) {
      var x = new Float32Array(n);
      for (i = 0; i < n; i++) { x[i] = F[i][c]; }
      cols.push(conv(x, B3));
    }
    // Sway: how far the shoulder midpoint, smoothed harder, is from its usual place (x, y, z).
    var sway = [T.lean, T.shoulder[0][1], T.shoulder[0][2]].map(function (usual, k) {
      var s = new Float32Array(n);
      for (i = 0; i < n; i++) { s[i] = (cols[33 + k][i] + cols[36 + k][i]) / 2 - usual; }
      return conv(s, B5);
    });
    var rels = ARMS.map(function (arm) { return handRel(F, arm.hand); });
    refile(F, rels);
    var tracks = rels.map(handTrack);
    for (i = 0; i < n; i++) {
      var f = new Float32Array(N);
      // In depth every point follows the shoulders. Sideways and in height only the head does:
      // a hanging wrist does not move with a leaning shoulder line (r -0.2 over the 65 clips).
      for (c = 0; c < 99; c++) { f[c] = cols[c][i] - (c % 3 === 2 || c < 33 ? sway[c % 3][i] : 0); }
      var head = add(get(f, 7), sub(get(f, 8), get(f, 7)), 0.5);
      ARMS.forEach(function (arm) {
        var shoulder = T.shoulder[arm.side], rec = get(f, arm.el), s = recordedArm(shoulder, get(f, arm.wr), rec);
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
  // Direction of a forearm in a finished frame (its length is fixed, so never zero).
  function forearm(f, arm) { return unit(sub(get(f, arm.wr), get(f, arm.el))); }
  // Larger of the two wrist distances between two frames.
  function wristDist(a, b) { return Math.max(len(sub(get(a, 15), get(b, 15))), len(sub(get(a, 16), get(b, 16)))); }
  // A sign that follows another one starts where its own raise from rest ends, so the
  // hands come to it straight from the sign before. The raise of an arm ends at the first
  // frame, away from rest, where the wrist has slowed to half of its fastest speed so far
  // (measured: frame 10 to 15, the wrist 85-95% of the way to where it holds). Half, not
  // less: in AGAIN the raise runs on into the movement of the sign with only a small dip
  // in speed. The first two frames are skipped (the tracker settles: jumps of 60 mm). An
  // arm that moves less than half as far from rest as the other one is idle and has no
  // say (HOW: the idle arm shifts 150 mm). With two arms the sign starts when the first
  // has arrived, and then waits while the other one, if it is up by then, still goes away
  // from rest by more than 10 mm a frame. The speed test alone misses a slow raise
  // (BEVERAGE: the right wrist is at half speed in frame 10 and goes on rising until
  // frame 18; started at 10, the hand would dip to the waist and rise again). An arm that
  // leaves rest later keeps its recorded raise (WASHROOM: frame 11 and 32).
  function trimIn(frames) {
    function away(i, arm) { return len(sub(get(frames[i], arm.wr), get(REST, arm.wr))); }
    var far = ARMS.map(function (arm) { return Math.max.apply(null, frames.map(function (f, i) { return away(i, arm); })); });
    var ends = ARMS.map(function (arm) {
      if (far[arm.side] <= 120 || far[arm.side] < far[1 - arm.side] / 2) { return Infinity; }
      for (var i = 3, peak = 0; i < frames.length; i++) {
        var v = len(sub(get(frames[i], arm.wr), get(frames[i - 1], arm.wr)));
        peak = Math.max(peak, v);
        if (v <= peak / 2 && away(i, arm) > 120) { return i; }
      }
      return Infinity;
    });
    var first = ends[0] <= ends[1] ? 0 : 1, start = ends[first], other = ARMS[1 - first];
    if (start === Infinity) { return 0; }
    if (ends[1 - first] < Infinity) {
      while (start < frames.length - 1 && away(start, other) > 120 && away(start + 1, other) - away(start, other) > 10) { start++; }
    }
    return start;
  }
  // A sign that is followed by another one ends with its last tracked hand. What the
  // performer does after that is not part of the sign (in "i" the other arm crosses the belly).
  function trimOut(sign, start) {
    var a = handRel(sign.frames, ARMS[0].hand), b = handRel(sign.frames, ARMS[1].hand), i = sign.frames.length - 1;
    while (i > start && !a[i] && !b[i]) { i--; }
    return i;
  }

  // Sign files in order -> { fps, duration, frames, marks: [{ id, from, to, on, off }] }:
  // rest, sign 1, sign 2, ..., rest, joined by eased blends. Between two signs the blend
  // runs from the last tracked hand of one to the end of the raise of the next, so an arm
  // used in both does not go down to rest in between, and an arm the next sign does not
  // use is lowered by the blend. A blend lasts one frame for every 35 mm the wrists must
  // travel (at least 4 frames): its fastest step is then 52 mm, like the recording (raises
  // peak at 49 mm a frame, median). The joins are not recorded motion.
  // A mark holds the frames of its sign (from..to) and those in which the hands are up for
  // it (on..off): the first sign brings its raise from rest and the last one its lowering,
  // and those are not part of on..off.
  function buildTimeline(signs) {
    var frames = [REST], marks = [];
    function bridge(to) {
      var from = frames[frames.length - 1];
      // Each hand is carried by its forearm from both ends and blended between the two, so
      // it follows the arm instead of turning on its own (blended as it is, the hand of an
      // arm that rises from rest turns 176 degrees and its fingers pass through the torso).
      var hands = ARMS.map(function (arm) { return { a: shapeOf(from, arm.hand), b: shapeOf(to, arm.hand), u: forearm(from, arm), v: forearm(to, arm) }; });
      var n = Math.max(4, Math.round(wristDist(from, to) / 35));
      for (var k = 1; k < n; k++) {
        var t = k / n, e = t * t * (3 - 2 * t), f = fixArms(lerpFrame(from, to, e)), head = add(get(f, 7), sub(get(f, 8), get(f, 7)), 0.5);
        ARMS.forEach(function (arm) {
          var h = hands[arm.side], now = forearm(f, arm), r = blendHand(swing(h.a, h.u, now), swing(h.b, h.v, now), e), w = get(f, arm.wr), pts = [], j;
          for (j = 0; j < 21; j++) { pts.push(add(w, [r[j * 3], r[j * 3 + 1], r[j * 3 + 2]], 1)); }
          // The straight way between two signs can lead through the head or the chest: same guard as inside a sign.
          // shortcut: the guard pushes a hand out of the head but cannot lead it around, so a join between a hand
          // beside or behind the head (WHO, SAFE) and one in front of the body jumps: the wrist up to 245 mm in
          // one frame, or the elbow alone when the push flips sides (SAFE > FRIEND: elbow 528 mm, wrist 98 mm).
          // 109 of the 4160 ordered pairs of the 65 signs step over 110 mm, none of them in an expression (of
          // the signs the expressions use, only WORRY > YOU: elbow 110 mm). The wrist-step and elbow-step checks
          // in tests/motion-check.js fail on such an expression: route the join around the head when one is added.
          var off = clearBody(pts, head);
          put(f, arm.wr, add(w, off, 1));
          for (j = 0; j < 21; j++) { put(f, arm.hand + j, add(pts[j], off, 1)); }
        });
        frames.push(fixArms(f));
      }
    }
    signs.forEach(function (sign, si) {
      var baked = bakeSign(sign), up = trimIn(baked), down = trimOut(sign, up), start = si === 0 ? 0 : up, end = si === signs.length - 1 ? baked.length - 1 : down;
      bridge(baked[start]);
      marks.push({ id: sign.id, from: frames.length, to: frames.length + end - start, on: frames.length + up - start, off: frames.length + down - start });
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

  var api = { T: T, faceFront: faceFront, bakeSign: bakeSign, restFrame: restFrame, buildTimeline: buildTimeline, sampleAt: sampleAt, solveArm: solveArm, clearBody: clearBody };
  if (typeof module !== "undefined" && module.exports) { module.exports = api; } else { window.SignMotion = api; }
})();
