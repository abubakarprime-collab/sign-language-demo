// Builds data/psl-gallery.bin: every sign of the HFAD dictionary except the supported
// ones, in the matcher's packed form (psl-matcher.js pslPack), 28 frames per sign.
//
// Input: the folder of CSV files from
//   https://github.com/sign-language-translator/sign-language-datasets/releases/download/v0.0.4/pk-hfad-1.landmarks-mediapipe-image-csv.zip
//   (24.5 MB, CC BY 4.0). Unzip it outside the project; raw data is never committed.
// Run:  node tools/build-gallery.js <folder with the .csv files>
const fs = require("fs"), path = require("path");
const matcher = require("../psl-matcher.js");
const SUPPORTED = ["pk-hfad-1_help", "pk-hfad-1_thirst", "pk-hfad-1_welcome(reception)"];

// One CSV row (75 points x [x, y, z, visibility, presence], image coordinates) -> the
// same 150 numbers psl.js normaliseFrame makes from a camera frame. The dictionary
// videos are 4:3, which is the shape psl.js brings every camera frame to.
function frame(row) {
  const X = i => row[i * 5], Y = i => row[i * 5 + 1];
  const cx = (X(11) + X(12)) / 2, cy = (Y(11) + Y(12)) / 2, scale = Math.hypot(X(11) - X(12), Y(11) - Y(12));
  if (!(scale >= 0.02)) return null;
  const vec = [];
  for (let i = 0; i < 33; i++) vec.push((X(i) - cx) / scale, (Y(i) - cy) / scale);
  let hand = false;
  for (const [base, wrist] of [[33, 15], [54, 16]]) {
    let seen = false;                                    // a hand the tracker missed is all zeros
    for (let j = 0; j < 21; j++) if (X(base + j) || Y(base + j)) seen = true;
    hand = hand || seen;
    for (let j = 0; j < 21; j++) { const p = seen ? base + j : wrist; vec.push((X(p) - cx) / scale, (Y(p) - cy) / scale); }
  }
  return { vec, hand };
}

// Same trimming and resampling as psl.js classifyFrames: from one frame before the
// first frame with a hand to one frame after the last, stretched to 28 frames.
function sequence(rows) {
  const frames = rows.map(frame).filter(Boolean);
  let first = -1, last = -1;
  frames.forEach((f, i) => { if (f.hand) { if (first < 0) first = i; last = i; } });
  if (first < 0 || last - first < 4) return null;
  const active = frames.slice(Math.max(0, first - 1), Math.min(frames.length - 1, last + 1) + 1).map(f => f.vec);
  const seq = [];
  for (let k = 0; k < matcher.FRAMES; k++) {
    const pos = k * (active.length - 1) / (matcher.FRAMES - 1), a = Math.floor(pos), b = Math.min(a + 1, active.length - 1), t = pos - a;
    seq.push(active[a].map((x, d) => x + (active[b][d] - x) * t));
  }
  return seq;
}

function readCsv(file) {
  return fs.readFileSync(file, "utf8").trim().split("\n").slice(1).map(l => l.split(",").map(Number));
}

module.exports = { sequence, readCsv, SUPPORTED };
if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) { console.error("usage: node tools/build-gallery.js <folder with the .csv files>"); process.exit(1); }
  const files = fs.readdirSync(dir).filter(f => f.endsWith(".csv")).sort();
  const parts = [], skipped = [];
  for (const f of files) {
    const label = f.split(".landmarks")[0];
    if (SUPPORTED.includes(label)) continue;
    const seq = sequence(readCsv(path.join(dir, f)));
    if (seq) parts.push(Buffer.from(matcher.pslPack(seq).buffer)); else skipped.push(label);
  }
  const out = path.join(__dirname, "..", "data", "psl-gallery.bin");
  fs.writeFileSync(out, Buffer.concat(parts));
  console.log(`${parts.length} signs written to data/psl-gallery.bin (${fs.statSync(out).size} bytes); skipped ${skipped.length} ${skipped.join(" ")}`);
}
