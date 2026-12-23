// speech-worker.js (module worker)
// Runs the Shruti Urdu+English speech model with onnxruntime-web (WASM, one
// thread) off the page thread. Everything is served from this site: no audio
// or text leaves the device.
// Messages in:  { type: "load" } | { type: "transcribe", id, samples: Float32Array (16 kHz mono) }
// Messages out: { type: "loaded", ms } | { type: "result", id, text, language, ms } | { type: "error", id?, message }
import * as ort from "./vendor/ort/ort.wasm.min.mjs";
import { createShruti } from "./vendor/shruti/index.mjs";

ort.env.wasm.wasmPaths = new URL("./vendor/ort/", self.location.href).href;
ort.env.wasm.numThreads = 1; // more threads need cross-origin isolation headers

var asr = null;

async function load() {
  if (asr) { return; }
  var t0 = performance.now();
  asr = await createShruti({ ort, language: "ur", variant: "int8", baseUrl: new URL("./vendor/shruti/ur-int8/", self.location.href).href });
  postMessage({ type: "loaded", ms: Math.round(performance.now() - t0) });
}

self.onmessage = async function (e) {
  var m = e.data;
  try {
    if (m.type === "load") { await load(); return; }
    if (m.type === "transcribe") {
      await load();
      var t0 = performance.now();
      // Greedy decoding: same word error rate as 5 beams on our test clips, less work.
      var r = await asr.transcribe(m.samples, { beams: 1 });
      postMessage({ type: "result", id: m.id, text: r.text, language: r.language, ms: Math.round(performance.now() - t0) });
    }
  } catch (err) {
    postMessage({ type: "error", id: m.id, message: String(err && err.message || err) });
  }
};
