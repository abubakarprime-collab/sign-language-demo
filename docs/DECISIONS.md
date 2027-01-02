# Architecture decisions (Phase 2, 2026-12-21)

Short records. Each one says what we chose, why, what we rejected, and what must
still be measured. "Measured" means checked by us; "reported" means read from a source.

## D1. Speech recognition: Shruti-ONNX (int8) in the browser, Whisper as fallback

Chosen: `udgamlabs/Shruti-ONNX`, Urdu model, `onnx-int8/` build, run with
`onnxruntime-web` in a Web Worker. Apache-2.0 (model), MIT (runtime).
- Covers Urdu, English and mixed Urdu-English in one 55M-parameter model (reported).
- Download: 53 MB model + 14 MB WASM runtime. RAM after load about 120 MB (reported
  on Hindi; the non-int8 build needs about 1 GB and is rejected for our laptop).
- Browser demo exists and works offline after first load (Space `udgamlabs/shruti-browser`).
- Unknown: Urdu word error rate (the card gives none), speed on a Core i3. Phase 6
  starts with a benchmark on 10 real Urdu and 10 English clips recorded by the team.
- Measured 2026-12-23 (Phase 6, CPU shared with other work): 12 FLEURS clips, Urdu WER
  28-29%, English 21%, 1.5-2.8x real time in Node, faster than real time in Chrome on one
  clip; load 44-57 s; ~200 MB for the model. Greedy = 5-beam WER, greedy kept. Decoding
  code is the vendored `shruti-onnx` 0.2.0 package (Apache-2.0), not a reimplementation.
  Team recordings are still needed for a real accuracy figure.

Fallback: Whisper small fine-tuned for Urdu (community models report ~28-33% WER;
zero-shot small 33.7%, base 53.7%, tiny 67.1% reported), ~180-250 MB, WASM speed
2-3x real time for tiny/base, slower for small. Used only if Shruti fails the benchmark.

Rejected: Vosk (no Urdu model exists). Browser Web Speech API as primary: Chrome's
on-device list has Hindi but not Urdu, so Urdu audio would go to Google's cloud; it may
be offered later only as an explicit opt-in with a visible "sent to cloud" notice.

## D2. Signing character: Three.js mannequin driven directly by 3D landmarks

Chosen: Three.js (MIT, r188, 0.8 MB total as two minified modules, vendored locally),
a code-generated capsule/sphere "mannequin" (torso, head, arms, 21-joint hands) whose
joints are placed from 3D landmark positions each frame, smoothed. No rig file, no
Blender, no retargeting library.
- Motion source: HFAD PSL dictionary MediaPipe *world* landmarks (33 pose + 2x21 hand
  points in metres per frame) for 788 signs, CC BY 4.0, 22 MB zip (checked). Hands have
  full finger articulation in the data. Face is not included, so facial grammar must be
  authored separately (eyebrow/head rules per expression type).
- Storage: one sign is about 60 frames x 75 points x 3 int16 = 27 KB; we ship only the
  validated vocabulary, loaded lazily per sign.
- Rejected: Kalidokit (MIT but unmaintained since 2022, VRM-specific, reported
  inaccurate hands); GLB avatars from Ready Player Me or Mixamo (licence terms, large
  files, rig retargeting work); pre-rendered video per sign (HFAD raw videos are 315 MB,
  show real people with privacy edits, and cannot be re-timed or recombined).
- Later upgrade path if needed: skinned mesh with bone rotations computed from the same
  landmark positions; the data pipeline does not change.
- Validation rule: every animated sign is "development" until a fluent Deaf PSL signer
  approves it; the UI must show that state.

## D3. Vocabulary and dataset structure: plain JSON, one file per sign

- `data/vocabulary.json`: index of signs with id, English, Urdu, category, source,
  licence, validation state, version, and the recognition/animation availability flags.
- `data/signs/<id>.json`: motion frames (int16 millimetres, world coordinates) plus
  per-sign metadata. Loaded on demand.
- `data/expressions.json`: validated whole-expression meanings (English, Urdu, Roman
  Urdu variants) mapped to an ordered list of sign ids. Negation and questions are
  separate expressions, never derived by word substitution.
- Private team recordings stay in a folder listed in `.gitignore` and never ship.
- Rejected: a database or build step (nothing here needs one yet).

## D4. Translation: whole-expression matching first

Phase 7 implements exact and fuzzy matching of the normalised transcript against
`expressions.json` only. No word-by-word gloss. Unmatched input shows the transcript,
says plainly that no validated PSL expression exists, and offers the closest supported
expressions as choices. This follows the master spec section 12.

## D5. Recognition improvements (Phase 10 inputs)

- Use the HFAD world (3D) landmarks instead of the current 2D image templates; richer
  distances, same DTW.
- Use the whole 788-sign dictionary as the rejection set (quantised), replacing the
  9 hand-picked distractors; the "doctor" near-miss (0.289) shows why.
- Signer-independent accuracy needs recordings from other people. The 12-person
  replication set is still "coming soon" upstream, so the team records a small consented
  test set (3 signs x 3 people x 3 takes) before any threshold change.

Phase 10 outcome (2027-01-02, details in `docs/RECOGNITION.md`): the whole dictionary is
the rejection set. The templates stay 2D: the matcher compares 2D camera landmarks, and
the 3D data is used as a second measurement of the same recordings in the tests. The
distance changed (elbows, wrists, hand shape), so the old limits no longer applied; the
new ones were set on the dictionary with rule-made signers. The recordings of other
people asked for above do not exist yet, so the limits are unconfirmed.

## D6. Data sources and permissions

- HFAD via sign-language-datasets: CC BY 4.0, usable, attribution already in the app.
- psl.org.pk and deafreach.com (FESF): 7,500+ signs but "All rights reserved", no licence
  stated. Not used without written permission; contact form at psl.org.pk/contact.
- Nothing is downloaded from YouTube.

## D7. Two-way interface (Phase 4 shape)

One page, two turn panels: "Signer" (camera, existing recognition) and "Speaker"
(text input now, microphone in Phase 6, character playback in Phase 8). Shared
conversation strip with clear/reset. Existing PSL and ASL modes stay reachable.

## Sources
- Shruti-ONNX: https://huggingface.co/udgamlabs/Shruti-ONNX , https://github.com/udgamlabs/shruti
- Web Speech on-device explainer: https://github.com/WebAudio/web-speech-api/blob/main/explainers/on-device-speech-recognition.md
- Whisper Urdu figures: https://arxiv.org/abs/2508.09865 , https://arxiv.org/abs/2409.11252
- whisper.wasm: https://github.com/ggml-org/whisper.cpp/tree/master/examples/whisper.wasm
- HFAD dataset: https://github.com/sign-language-translator/sign-language-datasets (releases v0.0.2-v0.0.4)
- Three.js: https://www.npmjs.com/package/three ; Kalidokit: https://www.npmjs.com/package/kalidokit
- PSL sites: https://psl.org.pk/ , https://deafreach.com/pakistan-sign-language/
