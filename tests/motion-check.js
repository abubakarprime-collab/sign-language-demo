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
let frames = 0, clamped = 0;
for (const id in signs) {
  const baked = M.bakeSign(signs[id]), seen = new Set();
  check(baked.length === signs[id].frames.length, id + ": frame count changed");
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
console.log(Object.keys(signs).length + " signs baked, " + frames + " frames (" + clamped + " where an arm at full reach gave up a body guard)");

// 2. Every expression makes a timeline that starts and ends at rest and has no jumps.
let longest = 0, worstStep = 0;
for (const e of expressions) {
  const tl = M.buildTimeline(e.signs.map(id => signs[id])), n = tl.frames.length, seen = new Set();
  check(tl.frames[0].every((v, i) => v === rest[i]) && tl.frames[n - 1].every((v, i) => v === rest[i]), e.id + ": does not start and end at rest");
  check(tl.marks.length === e.signs.length && tl.marks.every((m, i) => m.id === e.signs[i] && m.from > 0 && m.from <= m.to && m.to < n - 1 && (i === 0 || m.from > tl.marks[i - 1].to)), e.id + ": bad sign marks");
  check(Math.abs(tl.duration - (n - 1) / 25) < 1e-9 && tl.fps === 25, e.id + ": bad duration");
  for (let i = 0; i < n; i++) {
    frameProblems(tl.frames[i], 0.5).out.forEach(m => seen.add(m.replace(/[-\d.]+/g, "#")));
    if (i) worstStep = Math.max(worstStep, dist(pt(tl.frames[i], 15), pt(tl.frames[i - 1], 15)), dist(pt(tl.frames[i], 16), pt(tl.frames[i - 1], 16)));
  }
  // Between two frames a fast elbow shortens the bones a little (4.4 mm at most, measured).
  for (let t = 0.01; t < tl.duration; t += 0.02) frameProblems(M.sampleAt(tl, t), 5).out.forEach(m => seen.add("between frames: " + m.replace(/[-\d.]+/g, "#")));
  // A sign that is followed by another one ends with its last tracked hand: after I, the idle
  // left arm does not sweep across the belly (that is the performer after the sign, not the sign).
  if (e.signs[0] === "i" && e.signs.length > 1) check(tl.frames.slice(tl.marks[0].from, tl.marks[0].to + 1).every(f => dist(pt(f, 15), pt(rest, 15)) < 120), e.id + ": the idle arm moves at the end of I");
  seen.forEach(m => check(false, e.id + ": " + m));
  longest = Math.max(longest, tl.duration);
}
check(worstStep < 110, "wrist jumps " + worstStep.toFixed(0) + " mm in one frame");
console.log(expressions.length + " expressions: longest " + longest.toFixed(1) + " s, largest wrist step " + worstStep.toFixed(0) + " mm/frame");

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
