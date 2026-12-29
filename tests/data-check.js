// Validates data/vocabulary.json and every data/signs/<id>.json. Run: node tests/data-check.js
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..", "data");
const vocab = JSON.parse(fs.readFileSync(path.join(root, "vocabulary.json"), "utf8"));
let fail = 0;
const check = (ok, msg) => { if (!ok) { fail++; console.log("FAIL " + msg); } };
const ids = new Set();
for (const s of vocab.signs) {
  check(!ids.has(s.id), s.id + ": duplicate id"); ids.add(s.id);
  check(/^[a-z0-9-]+$/.test(s.id), s.id + ": id must be lowercase a-z 0-9 -");
  check(s.en.length > 0 && s.ur.length > 0, s.id + ": needs English and Urdu words");
  check(["development", "reviewed", "approved"].includes(s.animation), s.id + ": bad animation state");
  const file = path.join(root, s.file);
  check(fs.existsSync(file), s.id + ": missing " + s.file);
  if (!fs.existsSync(file)) continue;
  check(fs.statSync(file).size < 200 * 1024, s.id + ": file over 200 KB");
  const d = JSON.parse(fs.readFileSync(file, "utf8"));
  check(d.id === s.id && d.frames.length === s.frames, s.id + ": index and file disagree");
  check(d.frames.length >= 20, s.id + ": fewer than 20 frames");
  let handFrames = 0;
  for (const f of d.frames) {
    check(f.length === 225 && f.every(v => Number.isInteger(v) && Math.abs(v) <= 3000), s.id + ": bad frame values");
    const has = b => f.slice(b * 3, (b + 21) * 3).some((v, i) => v !== f[b * 3 + (i % 3)]);
    if (has(33) || has(54)) handFrames++;
  }
  check(handFrames / d.frames.length >= 0.3, s.id + ": a hand is visible in under 30% of frames (" + handFrames + "/" + d.frames.length + ")");
}
console.log(`${vocab.signs.length} signs checked, ${fail} failures`);
process.exit(fail ? 1 : 0);
