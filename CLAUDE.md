# Sign Language Translation System — project instructions

Read this first in every session, then `git log --oneline -5` and `git status`.
The full owner specification is `PSL-Master-Prompt.md` (follow it; this file is the summary).

## Goal
Two-way PSL (Pakistan Sign Language) <-> English/Urdu web app for a Deaf person and a
hearing person. Direction A: sign (camera/video) -> English + Urdu text + voice.
Direction B: speech/text (Urdu, English) -> PSL shown by a code-generated 3D character.
Web only for now. Native apps later.

## Hard rules (owner decisions)
- Simplest correct code. KISS, YAGNI, no frameworks, no build step unless proven necessary.
- Local processing, free/open-source, no paid APIs, no cloud, no GPU requirement.
- **Blender is excluded.** Character must be lightweight and code-generated (Three.js or similar).
- Never show an invented translation; uncertainty must be visible. Dictionary clips,
  recognition results and experiments stay clearly separated.
- Privacy: no media leaves the device; no raw recordings stored; release camera/mic.
- **Approval workflow:** finish one phase -> run on the local server -> give the URL and a
  short report -> keep the server running -> STOP and wait for explicit approval. Fix
  requested corrections and show again. Never start the next phase on your own.
- Ask before: pushing to remote, public deployment, big downloads, destructive ops.
- Commit small checkpoints locally (`git commit`), never push.

## Target hardware (measured 2026-12-21)
Core i3-1115G4 (2 cores/4 threads), 15.7 GB RAM (often <3 GB free), Intel UHD iGPU,
165 GB free disk, Windows 10. Tools: Python 3.13, Node 24, ffmpeg 8, git, Chrome, Edge.
No `gh`. Playwright is not installed; headless Chrome via CDP works (see Testing).

## Architecture (static site, no build)
- `index.html` + `style.css`: two modes, PSL signs (default) and ASL letters.
- `psl.js`: camera, MediaPipe Holistic (local `vendor/holistic/`), 3.6 s "Record Sign",
  normalises 75 landmarks (pose 33 + 2 hands x 21) to shoulder-centre/shoulder-width,
  exports `window.PSL` API. Also owns the mode switch.
- `psl-matcher.js`: DTW (band 5) against `psl-templates.js` (28 frames x 150 numbers),
  mirrored copy for left-handers, threshold 0.30, margin 0.80, distractor rejection
  (9 other PSL signs), end-pose check. Node-testable via `module.exports`.
- `psl-video.js`: Record Video (MediaRecorder, 20 s max), Upload Video (100 MB max),
  Process Video frame by frame (0.04 s steps, 640 px), sample clips, answer + voice.
- `psl-robust.js`: gap filling, trimmed windows, joining split segments for Process Video.
- `recognition.js` + `app.js`: ASL A/B/L/V/Y from one photo with MediaPipe Hands + rules.
- `voice.js`: Web Speech TTS, Urdu -> Hindi voice -> English fallback.
- `ui.js`, `checks.js`: overlay, shortcuts, device checks, service worker registration.
- `sw.js`: precaches everything (~46 MB incl. both MediaPipe models) for offline use.
- Data: HFAD (Hamza Foundation Academy for the Deaf) PSL dictionary via
  sign-language-datasets, CC BY 4.0; one performer per sign. MediaPipe Apache 2.0.

## Run locally
`python -m http.server 8000 --bind 127.0.0.1 --directory <project>` then open
http://127.0.0.1:8000/ (or double-click `start-demo.bat`). `file://` disables the tracker.

## Testing
- Matcher baseline: `node tests/matcher-baseline.js .` (no deps). Loads
  `psl-templates.js` with `new Function`, requires `psl-matcher.js`.
- End to end: `node tests/e2e-headless.js` (server on :8000, Chrome at default path).
  Headless Chrome + CDP from Node, no deps.
  Use `--use-angle=swiftshader --enable-unsafe-swiftshader` for WebGL; it is ~7 s/frame,
  so real-GPU timings must come from a human run.

## Phase 1 baseline (2026-12-21, measured)
- Local project was older than the deployed site: missing `psl-robust.js` wiring and the
  fonts were in the wrong folder (`style.css` expects `fonts/`). Both fixed; now identical.
- Matcher synthetic tests: 15/15 pass (self-match, mirrored, 9 distractors rejected,
  noise up to 0.15, speed warps 0.7x/1.4x). ~3 ms per classification. Separation between
  the 3 signs: 0.35-0.49 DTW distance. Weak: distractor "doctor" scores 0.289 (< 0.30
  threshold), rejected only by the margin rule.
- Headless E2E: 0 HTTP errors, 0 JS exceptions, Urdu font loads, tracker ready in 10 s
  (software GL). Sample clips: thirst detected 0.074, welcome detected 0.139, help
  "incomplete" because software GL analysed only 11 of ~42 frames.
- First load: 46.4 MB served (service worker precaches both models). JS heap 24 MB.
- Self-match is NOT real-world accuracy: no independent signer recordings exist yet.

## Known defects / limitations found in Phase 1 (to fix in Phase 3)
1. Process Video cannot be cancelled: Clear Video is disabled while processing; a long
   upload (no duration limit, 100 MB) blocks the UI path until done or reload.
2. `walkFrames` watchdog (8 s no progress) ends silently and the partial result is
   presented as a normal answer; should be reported as "analysis stopped early".
3. `sw.js` CORE list omits `fonts/*.woff2`, `img/icon-512.png`; first offline start
   without a prior fetch shows fallback Urdu font.
4. Both MediaPipe models (hands + holistic, ~37 MB) load/precache even if ASL is never
   used; `hands.js` is loaded eagerly in `index.html`.
5. Single reference performer per sign; thresholds calibrated by code-level tests only.
6. Every result is auto-spoken; in two-way mode the mic must not capture this output.
7. Nothing exists yet for Direction B (mic, text input, meaning matching, character).

## Decisions (Phase 2, details in docs/DECISIONS.md)
Speech: Shruti-ONNX int8 Urdu model (53 MB, ~120 MB RAM, Apache-2.0) via onnxruntime-web
in a worker; Whisper-small Urdu fallback; Web Speech cloud only as explicit opt-in.
Character: Three.js (vendored, 0.8 MB) mannequin placed directly from HFAD 3D world
landmarks (788 signs, CC BY 4.0, 22 MB zip); no rig, no Kalidokit, no Blender.
Data: data/vocabulary.json + data/signs/<id>.json + data/expressions.json, no build.
Translation: whole-expression matching only. psl.org.pk/deafreach: all rights reserved,
not used without permission.

## State
Phase 1 approved. Phase 2 complete (decisions written), awaiting owner approval.
Next: Phase 3 (fix the defects above), then Phase 4 (two-way interface, typed replies).
