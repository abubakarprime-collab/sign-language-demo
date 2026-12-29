// Baseline test of the PSL DTW matcher. Run: node baseline.js <projectDir>
const path = require("path");
const fs = require("fs");
const dir = path.resolve(process.argv[2] || path.join(__dirname, ".."));
global.window = {};
new Function(fs.readFileSync(path.join(dir, "psl-templates.js"), "utf8"))();
const T = window.PSL_TEMPLATES, D = window.PSL_DISTRACTORS;
const m = require(path.join(dir, "psl-matcher.js"));
const keys = Object.keys(T);
const jitter = (seq, amp) => seq.map(f => f.map(v => v + (Math.random() * 2 - 1) * amp));
const speedWarp = (seq, factor) => { // resample at different speed, back to 28 frames
  const n = seq.length, out = [];
  for (let k = 0; k < 28; k++) {
    let pos = Math.min(n - 1, Math.pow(k / 27, factor) * (n - 1));
    const a = Math.floor(pos), b = Math.min(a + 1, n - 1), t = pos - a;
    out.push(seq[a].map((v, i) => v + (seq[b][i] - v) * t));
  }
  return out;
};
let pass = 0, fail = 0;
const check = (name, ok) => { (ok ? pass++ : fail++); console.log((ok ? "PASS " : "FAIL ") + name); };

console.log("== self-match (template vs itself; NOT real-world accuracy) ==");
for (const k of keys) { const r = m.pslClassify(T[k].frames, T, D); check(`self ${k} -> ${r.status} ${r.sign||r.reason} score=${r.score.toFixed(3)}`, r.status === "detected" && r.sign === k); }
console.log("== mirrored self-match (left-handed) ==");
for (const k of keys) { const r = m.pslClassify(m.pslMirrorSequence(T[k].frames), T, D); check(`mirror ${k} -> ${r.status} ${r.sign||r.reason}`, r.status === "detected" && r.sign === k); }
console.log("== distractors must be rejected (never labelled as a supported sign) ==");
for (const k of Object.keys(D)) { const r = m.pslClassify(D[k].frames, T, D); check(`distractor ${k} -> ${r.status} ${r.reason} score=${r.score.toFixed(3)}`, r.status !== "detected"); }
console.log("== robustness: noise + speed warps ==");
for (const k of keys) for (const amp of [0.05, 0.10, 0.15]) { let ok = 0; for (let i = 0; i < 20; i++) { const r = m.pslClassify(jitter(T[k].frames, amp), T, D); if (r.status === "detected" && r.sign === k) ok++; } console.log(`noise ${amp} ${k}: ${ok}/20 detected`); }
for (const k of keys) for (const f of [0.7, 1.4]) { const r = m.pslClassify(speedWarp(T[k].frames, f), T, D); console.log(`speedwarp ${f} ${k} -> ${r.status} ${r.sign||r.reason} ${r.score.toFixed(3)}`); }
console.log("== cross-template distances (how separable are the 3 signs) ==");
for (const a of keys) console.log(a, keys.map(b => m.pslDtwDistance(T[a].frames, T[b].frames).toFixed(3)).join("  "));
console.log("== timing ==");
let t0 = process.hrtime.bigint(); for (let i = 0; i < 50; i++) m.pslClassify(T.help.frames, T, D); let dt = Number(process.hrtime.bigint() - t0) / 1e6 / 50; console.log(`pslClassify avg ${dt.toFixed(2)} ms (3 templates + 9 distractors, mirrored)`);
console.log(`\n${pass} passed, ${fail} failed`);
