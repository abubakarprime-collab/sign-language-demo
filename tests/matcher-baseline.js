// Baseline test of the PSL sign matcher. Run: node tests/matcher-baseline.js [projectDir]
// Uses only files in the project. Numbers with made-up signers: tools/recognition-study.js.
const path = require("path");
const fs = require("fs");
const dir = path.resolve(process.argv[2] || path.join(__dirname, ".."));
const m = require(path.join(dir, "psl-matcher.js"));
const study = require(path.join(dir, "tools", "recognition-study.js"));
const T = study.loadTemplates();
const G = new Int8Array(fs.readFileSync(path.join(dir, "data", "psl-gallery.bin")));
const keys = Object.keys(T);
const world = id => study.project(JSON.parse(fs.readFileSync(path.join(dir, "data", "signs", id + ".json"), "utf8")));
let pass = 0, fail = 0;
const check = (name, ok) => { (ok ? pass++ : fail++); console.log((ok ? "PASS " : "FAIL ") + name); };
const show = r => `${r.status} ${r.sign || r.reason} score=${r.score.toFixed(3)}`;

check(`rejection file holds whole signs (${G.length / (m.FRAMES * m.FEATURES)} signs)`, G.length > 0 && G.length % (m.FRAMES * m.FEATURES) === 0);
console.log("== self-match (template vs itself; NOT real-world accuracy) ==");
for (const k of keys) { const r = m.pslClassify(T[k].frames, T, G); check(`self ${k} -> ${show(r)}`, r.status === "detected" && r.sign === k); }
console.log("== mirrored self-match (left-handed) ==");
for (const k of keys) { const r = m.pslClassify(m.pslMirrorSequence(T[k].frames), T, G); check(`mirror ${k} -> ${show(r)}`, r.status === "detected" && r.sign === k); }
console.log("== same recording, measured in 3D and seen from the front ==");
for (const k of keys) { const r = m.pslClassify(world(k), T, G); check(`3D ${k} -> ${show(r)}`, r.status === "detected" && r.sign === k); }
console.log("== the other vocabulary signs must never be named as a supported sign ==");
const vocab = JSON.parse(fs.readFileSync(path.join(dir, "data", "vocabulary.json"), "utf8"));
let named = [];
for (const s of vocab.signs || vocab) { if (keys.includes(s.id)) continue; const q = world(s.id); for (const seq of [q, m.pslMirrorSequence(q)]) { const r = m.pslClassify(seq, T, G); if (r.status === "detected") named.push(s.id + ">" + r.sign); } }
check(`other vocabulary signs rejected, as recorded and mirrored ${named.join(" ")}`, named.length === 0);
console.log("== nothing is accepted without the rejection file ==");
for (const g of [undefined, new Int8Array(0), new Int8Array(7)]) { const r = m.pslClassify(T.help.frames, T, g); check(`no rejection file -> ${r.status} ${r.reason}`, r.status === "uncertain" && r.reason === "error"); }
console.log("== a performance that stops with the hands up is unfinished ==");
// Not thirst: its hand stays at the throat the whole time, so a cut take ends like a whole one.
for (const k of ["help", "welcome"]) { const f = T[k].frames, cut = f.slice(0, 20).concat(Array(8).fill(f[14])); const r = m.pslClassify(cut, T, G); check(`cut ${k} -> ${show(r)}`, r.status !== "detected"); }
console.log("== speed warps ==");
const warp = (seq, factor) => seq.map((_, k) => { const pos = Math.min(27, Math.pow(k / 27, factor) * 27), a = Math.floor(pos), b = Math.min(a + 1, 27), t = pos - a; return seq[a].map((v, i) => v + (seq[b][i] - v) * t); });
for (const k of keys) for (const f of [0.7, 1.4]) { const r = m.pslClassify(warp(T[k].frames, f), T, G); check(`speed x${f} ${k} -> ${show(r)}`, r.status === "detected" && r.sign === k); }
console.log("== Process Video: a whole clip is answered with few dictionary scans ==");
{
  let calls = 0;
  Object.assign(globalThis, { PSL_TEMPLATES: T, PSL_GALLERY: G, pslClassify: (a, b, c, d) => { calls++; return m.pslClassify(a, b, c, d); } });
  const robust = require(path.join(dir, "psl-robust.js"));
  for (const k of keys) {
    const seq = world(k), rest = { vec: seq[0].map((x, i) => i >= 66 ? seq[0][(i < 108 ? 15 : 16) * 2 + i % 2] : x), hand: false };
    const clip = [];
    for (let i = 0; i < 70; i++) { const p = Math.min(27, Math.max(0, (i - 10) * 27 / 49)), a = Math.floor(p), b = Math.min(a + 1, 27); clip.push(i < 10 || i >= 60 ? { ...rest, t: i * 0.04 } : { vec: seq[a].map((x, d) => x + (seq[b][d] - x) * (p - a)), hand: true, t: i * 0.04 }); }
    calls = 0;
    const t = Date.now(), out = robust.analyse(clip).outcomes;
    check(`clip ${k} -> ${out.map(o => o.status + " " + (o.sign || o.reason)).join(", ")} in ${calls} classifications, ${Date.now() - t} ms`, out.length === 1 && out[0].sign === k && calls <= 10);
  }
}
console.log("== timing ==");
let t0 = process.hrtime.bigint(); for (const k of keys) m.pslClassify(world(k), T, G); console.log(`pslClassify avg ${(Number(process.hrtime.bigint() - t0) / 1e6 / keys.length).toFixed(1)} ms (3 templates + ${G.length / (m.FRAMES * m.FEATURES)} rejection signs, both orientations)`);
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
