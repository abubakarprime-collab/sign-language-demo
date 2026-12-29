// Checks sign-motion.js on every sign file and every expression. Run: node tests/motion-check.js
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const M = require(path.join(root, "sign-motion.js")), T = M.T;
const read = p => JSON.parse(fs.readFileSync(path.join(root, p), "utf8"));
const vocab = read("data/vocabulary.json"), expressions = read("data/expressions.json").expressions;
const signs = {};
for (const s of vocab.signs) signs[s.id] = read("data/" + s.file);
let fail = 0;
const check = (ok, msg) => { if (!ok) { fail++; console.log("FAIL " + msg); } };
const pt = (f, k) => [f[k * 3], f[k * 3 + 1], f[k * 3 + 2]];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) / (Math.hypot(...a) * Math.hypot(...b))))) * 180 / Math.PI;
const from = (a, b) => [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
const inTorso = p => { const s = p[1] / T.shoulder[0][1], k = T.torso.taper + (1 - T.torso.taper) * s; return s > 0 && s < 1 && (p[0] / (T.torso.halfW * k)) ** 2 + ((p[2] - T.shoulder[0][2] * s) / (T.torso.halfD * k)) ** 2 < 1; };
const rest = M.restFrame();
const ARMS = [[11, 13, 15, 33], [12, 14, 16, 54]];
const DRAWN = [7, 8, 11, 12, 13, 14, 15, 16, 23, 24].concat([...Array(42).keys()].map(i => 33 + i));

// Worst values of one frame. tol: allowed bone-length error in mm.
function frameProblems(f, tol) {
  const out = [];
  if (!DRAWN.every(k => pt(f, k).every(Number.isFinite))) out.push("value not finite");
  [[11, T.shoulder[0]], [12, T.shoulder[1]], [23, T.hip[0]], [24, T.hip[1]]].forEach(([k, v]) => { if (dist(pt(f, k), v) > 0.01) out.push("torso point " + k + " off the template"); });
  const head = pt(f, 7).map((v, i) => (v + pt(f, 8)[i]) / 2);
  for (const [sh, el, wr, hand] of ARMS) {
    if (Math.abs(dist(pt(f, sh), pt(f, el)) - T.upper) > tol) out.push("upper arm length " + dist(pt(f, sh), pt(f, el)).toFixed(1));
    if (Math.abs(dist(pt(f, el), pt(f, wr)) - T.fore) > tol) out.push("forearm length " + dist(pt(f, el), pt(f, wr)).toFixed(1));
    if (dist(pt(f, hand), pt(f, wr)) > tol) out.push("hand is off the wrist by " + dist(pt(f, hand), pt(f, wr)).toFixed(1));
    if (dist(pt(f, hand), pt(f, hand + 9)) < 40) out.push("hand collapsed (palm " + dist(pt(f, hand), pt(f, hand + 9)).toFixed(1) + " mm long)");
  }
  return { out, head };
}
// The forearm (9 points from elbow to wrist) stays out of the drawn torso.
const armInTorso = f => ARMS.some(([, el, wr]) => [...Array(9).keys()].some(k => inTorso(pt(f, el).map((v, c) => v + (f[wr * 3 + c] - v) * k / 8))));
// Body guards hold exactly on baked frames only (blends and re-solved arms move a hand a little).
function guardProblems(f, head) {
  const out = [];
  for (const [, , , hand] of ARMS) {
    for (let j = 0; j < 21; j++) {
      const p = pt(f, hand + j);
      if (dist(p, head) < T.headR - 1) out.push("hand point inside the head (" + dist(p, head).toFixed(1) + " mm from its centre)");
      if (Math.abs(p[0]) < T.torso.halfW * T.torso.taper && p[1] > T.shoulder[0][1] && p[1] < 0 && p[2] > T.chestZ + 1) out.push("hand point behind the chest plane (z " + p[2].toFixed(1) + ")");
    }
  }
  return out;
}

// 1. Every sign bakes into drawable frames.
let frames = 0, clamped = 0, idleOut = 0;
const elbowOff = { all: [], doctor: [] };      // raised arms: baked elbow to recorded elbow, seen from the front, mm
const median = a => a.slice().sort((x, y) => x - y)[a.length >> 1];
for (const id in signs) {
  const baked = M.bakeSign(signs[id]), seen = new Set(), turned = M.faceFront(signs[id].frames);
  check(baked.length === signs[id].frames.length, id + ": frame count changed");
  // The head stays on the neck: the shoulder line leans in some clips (DOCTOR 39 mm, WAIT 52 mm the other way)
  // and the head with it, but the drawn shoulders do not (the head was up to 30 mm beside the neck).
  const headX = median(baked.map(f => (f[21] + f[24]) / 2));
  check(Math.abs(headX) < 25, id + ": the head is " + headX.toFixed(0) + " mm to the side of the neck");
  baked.forEach((f, i) => ARMS.forEach(([, el, wr], side) => {
    // An arm that hangs at rest hangs straight: bent toward the recorded elbow it stood out to the side (136 mm at most).
    if (Math.hypot(f[wr * 3] - rest[wr * 3], f[wr * 3 + 1] - rest[wr * 3 + 1]) <= 120) idleOut = Math.max(idleOut, (f[el * 3] - rest[el * 3]) * (side ? -1 : 1));
    if (dist(pt(f, wr), pt(rest, wr)) < 120) return;
    const off = Math.hypot(f[el * 3] - turned[i][el * 3], f[el * 3 + 1] - turned[i][el * 3 + 1]);
    elbowOff.all.push(off);
    if (id === "doctor" && side === 1) elbowOff.doctor.push(off);
  }));
  baked.forEach((f, i) => {
    frames++;
    const r = frameProblems(f, 0.5);
    r.out.forEach(m => seen.add(m.replace(/[-\d.]+/g, "#")));
    if (armInTorso(f)) seen.add("forearm inside the torso");
    // A wrist beyond the arm's reach is pulled in, which may break a guard: count, do not fail.
    const g = guardProblems(f, r.head);
    if (g.length) { if (ARMS.some(([sh, , wr]) => dist(pt(f, sh), pt(f, wr)) > T.upper + T.fore - 2)) clamped++; else seen.add(g[0].replace(/[-\d.]+/g, "#")); }
  });
  seen.forEach(m => check(false, id + ": " + m));
  // An arm that hangs at rest for the whole sign keeps a hanging hand. A hand bent back past a right
  // angle on its forearm is the signing hand, filed under the idle side by the tracker.
  for (const [, el, wr, hand] of ARMS) {
    if (!baked.every(f => dist(pt(f, wr), pt(rest, wr)) < 120)) continue;
    const bend = Math.max(...baked.map(f => angle(from(pt(f, el), pt(f, wr)), from(pt(f, wr), pt(f, hand + 9)))));
    check(bend < 90, id + ": idle hand bent " + bend.toFixed(0) + " degrees on its forearm");
  }
}
// The elbow follows the recording where that is clear: in HELP both forearms stand under the hands
// (placed by the rule alone, the elbows were 190 mm further out than the hands).
{
  const f = M.bakeSign(signs.help)[20];
  check(ARMS.every(([, el, wr]) => Math.abs(f[el * 3]) - Math.abs(f[wr * 3]) < 80), "help: an elbow is far outside its hand");
}
// The elbow is drawn where the recording shows it from the front, as far as the longer template arm allows
// (bent toward the recorded direction only: 72 mm on average, 138 mm on the right arm of DOCTOR).
{
  const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
  check(mean(elbowOff.all) < 65, "elbows are " + mean(elbowOff.all).toFixed(0) + " mm from the recording on average, seen from the front");
  check(mean(elbowOff.doctor) < 110, "doctor: the right elbow is " + mean(elbowOff.doctor).toFixed(0) + " mm from the recording, seen from the front");
}
// A clip in which the performer stands turned (I 27 degrees, DOCTOR 30, QUICK 31, WAIT -29; usual 11) is turned
// to the usual direction before it is used. Unturned, the pointing hand of I is outside the right shoulder.
{
  const yaw = F => F.map(f => Math.atan2(f[38] - f[35], f[33] - f[36]) * 180 / Math.PI).sort((a, b) => a - b)[F.length >> 1];
  for (const id of ["i", "doctor", "quick", "wait"]) check(Math.abs(yaw(M.faceFront(signs[id].frames)) - T.turn) < 0.5, id + ": the clip is not turned to the usual direction");
  const tip = M.bakeSign(signs.i).slice(18, 31).map(f => f[(54 + 8) * 3]);
  check(tip.every(x => x > T.shoulder[1][0]), "i: the pointing finger is outside the shoulder (x " + Math.min(...tip).toFixed(0) + ")");
}
// A hand shape that is alone in time and points away from the pose's own hand is a tracking error, also on a
// raised arm (BEVERAGE frame 20, EMERGENCY frame 38, left hand): the hand does not turn toward it.
for (const [id, first, last] of [["beverage", 13, 24], ["emergency", 33, 44]]) {
  const baked = M.bakeSign(signs[id]), turned = M.faceFront(signs[id].frames);
  const off = Math.max(...baked.slice(first, last + 1).map((f, i) => {
    const t = turned[first + i], own = pt(t, 17).map((v, c) => v + t[19 * 3 + c] - 2 * t[15 * 3 + c]);
    return angle(from(pt(f, 33), pt(f, 33 + 9)), own);
  }));
  check(off < 70, id + ": the left hand turns " + off.toFixed(0) + " degrees away from the pose's own hand");
}
check(idleOut < 80, "the elbow of a hanging arm stands " + idleOut.toFixed(0) + " mm further out than at rest");
console.log(Object.keys(signs).length + " signs baked, " + frames + " frames (" + clamped + " where an arm at full reach gave up a body guard)");

// 2. Every expression makes a timeline that starts and ends at rest and has no jumps.
let longest = 0, worstStep = 0, worstElbow = 0;
for (const e of expressions) {
  const tl = M.buildTimeline(e.signs.map(id => signs[id])), n = tl.frames.length, seen = new Set();
  check(tl.frames[0].every((v, i) => v === rest[i]) && tl.frames[n - 1].every((v, i) => v === rest[i]), e.id + ": does not start and end at rest");
  check(tl.marks.length === e.signs.length && tl.marks.every((m, i) => m.id === e.signs[i] && m.from > 0 && m.from <= m.to && m.to < n - 1 && (i === 0 || m.from > tl.marks[i - 1].to)), e.id + ": bad sign marks");
  // on..off of a mark (the face and head cues follow it): the hands are up, without the raise from rest
  // before the first sign and the lowering after the last one (the head shake ran on for 0.4 s while the hand of NOT went down).
  const away = i => Math.max(...ARMS.map(([, , wr]) => dist(pt(tl.frames[i], wr), pt(rest, wr)))), first = tl.marks[0], last = tl.marks[tl.marks.length - 1];
  check(tl.marks.every((m, i) => m.from <= m.on && m.on < m.off && m.off <= m.to && away(m.on) > 120 && away(m.off) > 120 && (i === 0 || m.on === m.from) && (m === last || m.off === m.to)), e.id + ": bad on..off in the sign marks");
  check(first.on - first.from >= 8 && away(first.from) < away(first.on) && last.to - last.off >= 4 && away(last.to) < away(last.off), e.id + ": on..off includes the raise from rest or the lowering to rest");
  check(Math.abs(tl.duration - (n - 1) / 25) < 1e-9 && tl.fps === 25, e.id + ": bad duration");
  for (let i = 0; i < n; i++) {
    frameProblems(tl.frames[i], 0.5).out.forEach(m => seen.add(m.replace(/[-\d.]+/g, "#")));
    if (i) worstStep = Math.max(worstStep, dist(pt(tl.frames[i], 15), pt(tl.frames[i - 1], 15)), dist(pt(tl.frames[i], 16), pt(tl.frames[i - 1], 16)));
    if (i) worstElbow = Math.max(worstElbow, dist(pt(tl.frames[i], 13), pt(tl.frames[i - 1], 13)), dist(pt(tl.frames[i], 14), pt(tl.frames[i - 1], 14)));
  }
  // Between two frames a fast elbow shortens the bones a little (4.4 mm at most, measured).
  for (let t = 0.01; t < tl.duration; t += 0.02) frameProblems(M.sampleAt(tl, t), 5).out.forEach(m => seen.add("between frames: " + m.replace(/[-\d.]+/g, "#")));
  // A sign that is followed by another one ends with its last tracked hand: after I, the idle
  // left arm does not sweep across the belly (that is the performer after the sign, not the sign).
  if (e.signs[0] === "i" && e.signs.length > 1) check(tl.frames.slice(tl.marks[0].from, tl.marks[0].to + 1).every(f => dist(pt(f, 15), pt(rest, 15)) < 120), e.id + ": the idle arm moves at the end of I");
  // Between two signs an arm that is up at the end of the first and raised by the second goes straight there
  // (it used to be lowered to rest and raised again) without a dip (into BEVERAGE the right hand went down
  // 132 mm to the waist and up again, because the sign was started in the middle of a slow raise), the head
  // does not hop (YOU to DOCTOR: 46 mm in 4 frames), and the body guards hold on the way. A hand in a join is
  // carried by its forearm (blended on its own it bent back 131 degrees on the forearm).
  for (let j = 0; j + 1 < tl.marks.length; j++) {
    const a = tl.marks[j], b = tl.marks[j + 1], next = tl.frames.slice(b.from, b.to + 1);
    const far = ARMS.map(([, , wr]) => Math.max(...next.map(f => dist(pt(f, wr), pt(rest, wr)))));
    ARMS.forEach(([, , wr], side) => {
      if (dist(pt(tl.frames[a.to], wr), pt(rest, wr)) < 120 || far[side] < 120 || far[side] < far[1 - side] / 2) return;
      const low = Math.min(...tl.frames.slice(a.to, b.from + 1).map(f => dist(pt(f, wr), pt(rest, wr))));
      check(low > 120, e.id + ": between " + a.id + " and " + b.id + " a hand used in both goes down to " + low.toFixed(0) + " mm from rest");
      const ys = tl.frames.slice(a.to, Math.min(b.to, b.from + 10) + 1).map(f => f[wr * 3 + 1]), lowY = Math.max(...ys);
      const dip = Math.min(lowY - ys[0], lowY - Math.min(...ys.slice(ys.indexOf(lowY))));
      check(dip < 50, e.id + ": between " + a.id + " and " + b.id + " a hand goes down " + dip.toFixed(0) + " mm and up again");
    });
    const hop = Math.hypot(...[0, 1].map(c => (tl.frames[b.from][21 + c] + tl.frames[b.from][24 + c] - tl.frames[a.to][21 + c] - tl.frames[a.to][24 + c]) / 2));
    check(hop < 30, e.id + ": between " + a.id + " and " + b.id + " the head moves " + hop.toFixed(0) + " mm");
    for (let i = a.to + 1; i < b.from; i++) {
      const f = tl.frames[i], g = guardProblems(f, pt(f, 7).map((v, c) => (v + f[8 * 3 + c]) / 2));
      if (g.length) seen.add("in a join: " + g[0].replace(/[-\d.]+/g, "#"));
      if (armInTorso(f)) seen.add("in a join: forearm inside the torso");
      if (ARMS.some(([, el, wr, hand]) => angle(from(pt(f, el), pt(f, wr)), from(pt(f, wr), pt(f, hand + 9))) > 90)) seen.add("in a join: hand bent back on its forearm");
    }
  }
  seen.forEach(m => check(false, e.id + ": " + m));
  longest = Math.max(longest, tl.duration);
}
check(worstStep < 110, "wrist jumps " + worstStep.toFixed(0) + " mm in one frame");
// The elbow can jump on its own when a join is pushed around the head (SAFE to FRIEND: 528 mm with a wrist step of 98).
check(worstElbow < 110, "elbow jumps " + worstElbow.toFixed(0) + " mm in one frame");
console.log(expressions.length + " expressions: longest " + longest.toFixed(1) + " s, largest wrist step " + worstStep.toFixed(0) + " mm/frame, largest elbow step " + worstElbow.toFixed(0) + " mm/frame");

// 3. A gap in the hand tracking is filled, not shown as a vanished or collapsed hand.
{
  const src = signs.help, hasR = src.frames.map(f => f.slice(162, 225).some(v => v !== 0));
  const mid = hasR.findIndex((h, i) => h && hasR.slice(i, i + 12).every(Boolean)) + 4;
  const gap = { id: "gap", frames: src.frames.map((f, i) => i >= mid && i < mid + 5 ? f.map((v, c) => c >= 162 ? 0 : v) : f) };
  const a = M.bakeSign(src), b = M.bakeSign(gap);
  let worst = 0;
  for (let i = mid; i < mid + 5; i++) for (let j = 0; j < 21; j++) worst = Math.max(worst, dist(pt(a[i], 54 + j), pt(b[i], 54 + j)));
  check(mid >= 4 && worst < 40, "gap fill: filled hand is " + worst.toFixed(0) + " mm from the recorded one");
}

// 4. Smoothing: a still clip stays still; a one-frame 40 mm spike in a fingertip is reduced below 10 mm.
{
  const still = { id: "still", frames: Array.from({ length: 30 }, () => signs.help.frames[30].slice()) };
  const a = M.bakeSign(still);
  check(a.every(f => DRAWN.every(k => dist(pt(f, k), pt(a[0], k)) < 0.01)), "smoothing: a still clip moves");
  const spike = { id: "spike", frames: still.frames.map(f => f.slice()) };
  spike.frames[15][(54 + 8) * 3] += 40;
  const b = M.bakeSign(spike);
  const moved = Math.max(...b.map((f, i) => dist(pt(f, 62), pt(a[i], 62))));
  check(moved < 10, "smoothing: a 40 mm spike still moves the fingertip " + moved.toFixed(1) + " mm");
}

// 5. sampleAt clamps at both ends and interpolates between frames.
{
  const tl = M.buildTimeline([signs.help]), n = tl.frames.length;
  check(M.sampleAt(tl, -1).every((v, i) => v === tl.frames[0][i]) && M.sampleAt(tl, 99).every((v, i) => v === tl.frames[n - 1][i]), "sampleAt: not clamped");
  const h = M.sampleAt(tl, 10.5 / 25);
  check(h.every((v, i) => Math.abs(v - (tl.frames[10][i] + tl.frames[11][i]) / 2) < 0.01), "sampleAt: halfway is not the mean");
}

// 6. solveArm: a target out of reach is pulled onto the reach sphere; a nearly straight arm keeps its elbow side.
{
  const sh = T.shoulder[1], far = M.solveArm(sh, [-900, -450, -30]);
  check(Math.abs(dist(sh, far.wrist) - (T.upper + T.fore - 1)) < 0.01, "solveArm: out-of-reach wrist not clamped");
  const a = M.solveArm(sh, [-160, 60, -30]), b = M.solveArm(sh, [-161, 60, -30]);
  check(dist(a.elbow, b.elbow) < 5 && a.elbow[0] < sh[0], "solveArm: elbow flips for a 1 mm wrist move, or bends inward");
}

console.log(fail + " failures");
process.exit(fail ? 1 : 0);
