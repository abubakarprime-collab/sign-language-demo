// Measures the sign matcher (psl-matcher.js) on the HFAD dictionary itself. It is the
// source of the numbers in docs/RECOGNITION.md. It is NOT a test with other signers:
// every "different signer" here is a reference recording changed by rule (see perturb).
//
// Run:  node tools/recognition-study.js <folder with the image-landmark .csv files> [repeats]
//       (the same folder tools/build-gallery.js reads; takes several minutes)
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const matcher = require("../psl-matcher.js");

// A 3D sign file (data/signs/<id>.json, millimetres) seen from the front, in the numbers
// psl.js makes from a camera frame, cut to the frames with a hand like psl.js does.
// Same recording as the template, measured differently.
function project(sign) {
  const seq = [], hand = [];
  for (const f of sign.frames) {
    const P = i => [f[i * 3], f[i * 3 + 1] * 4 / 3];        // templates are on 4:3 video
    const cx = (P(11)[0] + P(12)[0]) / 2, cy = (P(11)[1] + P(12)[1]) / 2;
    const s = Math.hypot(P(11)[0] - P(12)[0], P(11)[1] - P(12)[1]);
    const v = [];
    let any = false;
    for (let i = 0; i < 33; i++) v.push((P(i)[0] - cx) / s, (P(i)[1] - cy) / s);
    for (const [b, w] of [[33, 15], [54, 16]]) {
      let seen = false;
      for (let j = 1; j < 21; j++) if (f[(b + j) * 3] !== f[b * 3] || f[(b + j) * 3 + 1] !== f[b * 3 + 1]) seen = true;
      any = any || seen;
      for (let j = 0; j < 21; j++) {
        const p = seen ? [P(w)[0] + f[(b + j) * 3] - f[b * 3], P(w)[1] + (f[(b + j) * 3 + 1] - f[b * 3 + 1]) * 4 / 3] : P(w);
        v.push((p[0] - cx) / s, (p[1] - cy) / s);
      }
    }
    seq.push(v);
    hand.push(any);
  }
  const first = Math.max(0, hand.indexOf(true) - 1), last = Math.min(seq.length - 1, hand.lastIndexOf(true) + 1);
  return resample(seq.slice(first, last + 1), 1);
}

function resample(seq, speed) {
  const out = [];
  for (let k = 0; k < matcher.FRAMES; k++) {
    const pos = Math.min(seq.length - 1, Math.pow(k / (matcher.FRAMES - 1), speed) * (seq.length - 1));
    const a = Math.floor(pos), b = Math.min(a + 1, seq.length - 1), t = pos - a;
    out.push(seq[a].map((x, i) => x + (seq[b][i] - x) * t));
  }
  return out;
}

let seed = 1;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.283 * rnd());

// A made-up "other signer". pos 1 = body proportions 8% different, each arm placed
// 0.1 shoulder widths away, timing 25% uneven, 0.015 tracking noise. shape 1 = each
// hand turned 20 degrees, 8 degrees of wobble, finger points moved by 12% of the hand
// size. These sizes are assumptions, not measurements of real people.
function perturb(frames, pos, shape) {
  const sx = 1 + 0.08 * pos * gauss(), sy = 1 + 0.08 * pos * gauss();
  const arm = [0, 1].map(() => [0.1 * pos * gauss(), 0.1 * pos * gauss()]);
  const turn = [20 * shape * gauss(), 20 * shape * gauss()];
  return resample(frames, Math.exp(0.25 * pos * gauss())).map(v => {
    v = v.slice();
    [33, 54].forEach((base, h) => {
      const wx = v[base * 2], wy = v[base * 2 + 1];
      let size = 0;
      for (let j = 1; j < 21; j++) size += Math.hypot(v[(base + j) * 2] - wx, v[(base + j) * 2 + 1] - wy);
      size /= 20;
      const ang = (turn[h] + 8 * shape * gauss()) * Math.PI / 180, c = Math.cos(ang), s = Math.sin(ang);
      for (let j = 1; j < 21; j++) {
        const dx = v[(base + j) * 2] - wx, dy = v[(base + j) * 2 + 1] - wy;
        v[(base + j) * 2] = wx + dx * c - dy * s + 0.12 * shape * size * gauss();
        v[(base + j) * 2 + 1] = wy + dx * s + dy * c + 0.12 * shape * size * gauss();
      }
    });
    for (let p = 0; p < 75; p++) {
      const side = ([13, 15, 17, 19, 21].includes(p) || (p >= 33 && p < 54)) ? 0 : ([14, 16, 18, 20, 22].includes(p) || p >= 54) ? 1 : -1;
      const off = side < 0 ? [0, 0] : arm[side];
      v[p * 2] = v[p * 2] * sx + off[0] + 0.015 * pos * gauss();
      v[p * 2 + 1] = v[p * 2 + 1] * sy + off[1] + 0.015 * pos * gauss();
    }
    return v;
  });
}

function loadTemplates() {
  const w = {};
  new Function("window", fs.readFileSync(path.join(root, "psl-templates.js"), "utf8"))(w);
  return w.PSL_TEMPLATES;
}

module.exports = { project, perturb, loadTemplates };
if (require.main === module) {
  const { sequence, readCsv, SUPPORTED } = require("./build-gallery.js");
  const dir = process.argv[2], reps = Number(process.argv[3]) || 25;
  if (!dir) { console.error("usage: node tools/recognition-study.js <folder with the .csv files> [repeats]"); process.exit(1); }
  const T = loadTemplates();
  const size = matcher.FRAMES * matcher.FEATURES;
  const others = fs.readdirSync(dir).filter(f => f.endsWith(".csv") && !SUPPORTED.includes(f.split(".landmarks")[0])).sort()
    .map(f => sequence(readCsv(path.join(dir, f))));
  const gallery = new Int8Array(others.length * size);
  others.forEach((s, i) => gallery.set(matcher.pslPack(s), i * size));
  const shipped = fs.readFileSync(path.join(root, "data", "psl-gallery.bin"));
  console.log("gallery rebuilt from the CSV files equals data/psl-gallery.bin:", Buffer.from(gallery.buffer).equals(shipped));
  const without = i => { const g = new Int8Array(gallery.length - size); g.set(gallery.subarray(0, i * size)); g.set(gallery.subarray((i + 1) * size), i * size); return g; };

  const CONDS = [["same take", 0, 0], ["position differs", 1, 0], ["hand shape differs", 0, 1], ["both differ", 1, 1], ["both differ a lot", 1.5, 1.5]];
  console.log(`\nsupported signs: the template recording and its 3D measurement, ${reps} made-up signers each`);
  console.log("unlisted signs: each of the " + others.length + " other dictionary signs, removed from the rejection list, one made-up signer each\n");
  let ms = 0, calls = 0, slowest = 0;
  const run = (seq, g) => { const t = process.hrtime.bigint(); const r = matcher.pslClassify(seq, T, g); const d = Number(process.hrtime.bigint() - t) / 1e6; ms += d; calls++; if (d > slowest) slowest = d; return r; };
  for (const [name, pos, shape] of CONDS) {
    seed = 21;
    const n = pos || shape ? reps : 1, why = {}, per = {};
    let right = 0, wrong = 0, total = 0;
    for (const k of Object.keys(T)) {
      per[k] = 0;
      const world = project(JSON.parse(fs.readFileSync(path.join(root, "data", "signs", k + ".json"), "utf8")));
      for (const src of [T[k].frames, world]) for (let i = 0; i < n; i++) {
        const r = run(pos || shape ? perturb(src, pos, shape) : src, gallery);
        total++;
        if (r.status === "detected" && r.sign === k) { right++; per[k]++; } else if (r.status === "detected") wrong++; else why[r.reason] = (why[r.reason] || 0) + 1;
      }
    }
    const accepted = [];
    others.forEach((s, i) => { const r = run(pos || shape ? perturb(s, pos, shape) : s, without(i)); if (r.status === "detected") accepted.push(i + ">" + r.sign); });
    console.log(name.padEnd(20), `supported recognised ${right}/${total} (${(100 * right / total).toFixed(0)}%), named as a wrong sign ${wrong}, per sign ${JSON.stringify(per)}, refused because ${JSON.stringify(why)}`);
    console.log(" ".repeat(20), `unlisted accepted ${accepted.length}/${others.length} (${(100 * accepted.length / others.length).toFixed(1)}%) ${accepted.join(" ")}`);
  }
  console.log(`\none classification: ${(ms / calls).toFixed(1)} ms on average, ${slowest.toFixed(0)} ms at most (${calls} calls)`);
}
