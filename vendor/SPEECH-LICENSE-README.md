# Speech recognition files (vendored, served from this site)

- `ort/`: onnxruntime-web 1.30.0 (Microsoft, MIT, `ort/LICENSE`): `ort.wasm.min.mjs`,
  `ort-wasm-simd-threaded.mjs`, `ort-wasm-simd-threaded.wasm` (14.2 MB). From
  https://www.npmjs.com/package/onnxruntime-web . Unmodified.
- `shruti/index.mjs`: shruti-onnx 0.2.0 (Udgam Labs, Apache-2.0, `shruti/LICENSE`), the
  decoding code for the model. From https://www.npmjs.com/package/shruti-onnx . Unmodified.
- `shruti/ur-int8/`: Shruti Urdu+English speech model, int8 build (Udgam Labs, Apache-2.0;
  a retrained Cactus Whistle, see `shruti/ur-int8/NOTICE`): `frontend.onnx`, `encoder.onnx`,
  `decoder.onnx`, `shruti.json` (53.5 MB). From
  https://huggingface.co/udgamlabs/Shruti-ONNX (folder `ur/onnx-int8`). Unmodified.

All speech processing runs in the browser (WebAssembly, one thread) in `speech-worker.js`.
No audio or text is sent anywhere.
