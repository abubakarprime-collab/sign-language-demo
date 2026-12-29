// Speech benchmark, no browser: Shruti Urdu int8 via onnxruntime-web (WASM, 1 thread) in Node.
//   node tests/speech-bench.mjs [beams]      (default 1 = greedy, as the app uses)
// Reports load time, memory, per-clip speed and word error rate on tests/speech-clips/.
// Run it on an idle machine: other CPU load makes every number worse.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const beams = Number(process.argv[2] || 1);
const ort = await import(pathToFileURL(path.join(root, "vendor/ort/ort.wasm.min.mjs")).href);
const { createShruti, decodeWav } = await import(pathToFileURL(path.join(root, "vendor/shruti/index.mjs")).href);
ort.env.wasm.numThreads = 1;
const mb = () => Math.round(process.memoryUsage().rss / 1e6);

let t0 = performance.now();
const asr = await createShruti({ ort, language: "ur", variant: "int8", baseUrl: path.join(root, "vendor/shruti/ur-int8") + "/" });
console.log(`model load ${Math.round(performance.now() - t0)} ms, process memory ${mb()} MB, beams ${beams}`);

const norm = (s) => s.toLowerCase().replace(/[.,،؟?!"'“”‘’:;()\-]/g, " ").replace(/\s+/g, " ").trim();
function wordErrors(ref, hyp) {   // Levenshtein over words
  const r = norm(ref).split(" "), h = norm(hyp).split(" ").filter(Boolean);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return [prev[h.length], r.length];
}

const dir = path.join(root, "tests/speech-clips");
const refs = JSON.parse(fs.readFileSync(path.join(dir, "refs.json"), "utf8"));
const tot = {};
let fails = 0;
for (const c of refs) {
  const wav = decodeWav(fs.readFileSync(path.join(dir, c.file)).buffer);
  t0 = performance.now();
  const { text, language } = await asr.transcribe(wav, { beams });
  const dt = (performance.now() - t0) / 1000;
  const [e, n] = wordErrors(c.text, text);
  const t = tot[c.lang] || (tot[c.lang] = { e: 0, n: 0, audio: 0, cpu: 0 });
  t.e += e; t.n += n; t.audio += c.seconds; t.cpu += dt;
  if (language !== c.lang) fails++;
  console.log(`${c.file} ${c.seconds} s audio -> ${dt.toFixed(1)} s (${(dt / c.seconds).toFixed(2)}x real time), language ${language}${language === c.lang ? "" : " WRONG"}, word errors ${e}/${n}, memory ${mb()} MB`);
  console.log(`  REF ${c.text}\n  HYP ${text}`);
}
for (const [l, t] of Object.entries(tot)) console.log(`${l}: WER ${(100 * t.e / t.n).toFixed(1)}% (${t.e}/${t.n} words), ${t.audio.toFixed(1)} s audio in ${t.cpu.toFixed(1)} s = ${(t.cpu / t.audio).toFixed(2)}x real time`);
console.log(fails ? `FAIL: language detected wrongly on ${fails} clip(s)` : "PASS: language detected on every clip");
process.exit(fails ? 1 : 0);
