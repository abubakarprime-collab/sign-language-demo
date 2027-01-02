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
- `psl-matcher.js`: per frame elbows + wrists and each hand's shape (88 int8 numbers, `pslPack`),
  DTW (band 5) against the 3 templates in `psl-templates.js` and the 785 other dictionary
  signs in `data/psl-gallery.bin` (1.9 MB, built by `tools/build-gallery.js`, fetched by
  `psl.js` with the tracker as `window.PSL_GALLERY`), mirrored copy for left-handers.
  Accept only if below 0.55, below 95% of every other sign, and the end pose matches;
  no gallery = nothing accepted. Node-testable via `module.exports`. Read
  `docs/RECOGNITION.md` before changing it.
- `psl-video.js`: Record Video (MediaRecorder, 20 s max), Upload Video (100 MB max),
  Process Video frame by frame (0.04 s steps, 640 px), sample clips, answer + voice.
- `psl-robust.js`: gap filling, trimmed windows, joining split segments for Process Video.
- `conversation.js`: conversation log in PSL mode. `psl-video.js` `setAnswer()` adds every
  final answer as a signer turn (sample clips marked as sample); typed replies (Urdu or
  English, `dir=auto`) are the hearing person's turns. In-page only, Clear wipes it.
- `recognition.js` + `app.js`: ASL A/B/L/V/Y from one photo with MediaPipe Hands + rules.
- `translate.js` + `data/expressions.json`: Direction B step 1. A sent reply is normalised
  (case, punctuation, Urdu marks, "please") and counts as PSL only when it equals a listed
  variant (English, Urdu, Roman Urdu) of one of 24 expressions; each maps to ordered sign ids
  from `vocabulary.json` plus an optional `nonmanual` (question/negation). Otherwise status
  "none" and up to 3 closest expressions (token Dice >= 0.4, never across negation) are
  offered as buttons; `conversation.js` renders both under the typed turn. Node-testable.
- `sign-motion.js` (pure, Node-testable): sign files -> smoothed drawable frames -> expression
  timeline (template torso, hands attached to wrists, misfiled/collapsed/missing hands
  repaired, elbows from the recording with a torso guard, head/chest guards, blends between
  signs, `sampleAt`). `character-three.js` (ES module): code-built Three.js mannequin,
  `createMannequin(canvas) -> { setPose, fit, render }`, no loop inside. `character.js`:
  player + panel (`#charPanel`): Replay, Pause, Speed 0.5/0.75/1, Full screen, reduced
  motion, lost WebGL context, load errors; `window.Character = { play, clear, seek, state }`.
  Three.js (`vendor/three/`, 0.188, 0.83 MB) and sign files load on the first matched reply.
  Face cues (Phase 9) are AUTHORED rules, not from the recording and not reviewed: question =
  raised brows + small forward head tilt, negation = one small head shake during NOT, one
  blink as the hands go down. The panel says so. `Character.state().face` reports them.
- `tools/psl-review.html` (developer tool, not linked): a Deaf PSL signer reviews the 24
  expressions and 22 signs and downloads a JSON; `tools/apply-review.js [--write]` turns it
  into validation states; procedure and open questions in `docs/VALIDATION.md`.
- `voice.js`: Web Speech TTS, Urdu -> Hindi voice -> English fallback. Does not speak while
  the microphone is open (`window.Speech.isRecording()`).
- `speech.js` + `speech-worker.js` (module worker): mic button in the Conversation panel,
  MediaRecorder up to 15 s -> OfflineAudioContext 16 kHz mono -> Shruti Urdu+English int8
  model (`vendor/shruti/ur-int8/`, 53.5 MB) on onnxruntime-web 1.30.0 WASM, one thread
  (`vendor/ort/`, 14 MB), greedy decoding via the vendored `shruti-onnx` 0.2.0 package
  (`vendor/shruti/index.mjs`). Transcript goes into the reply box for review, never sent on
  its own. Model loads on first click and is cached by the service worker on first use (not
  precached). Exposes `window.Speech = { transcribeBlob, isRecording }`.
- `ui.js`, `checks.js`: overlay, shortcuts, device checks, service worker registration.
- `sw.js`: precaches the PSL side (~32 MB incl. the Holistic model) for offline use; the ASL
  hand model (16 MB) and the speech model (68 MB) are cached on first use.
- `data/vocabulary.json` (index: id, label, en/ur/hi words, category, frames, hands,
  recognition flag, animation state) + `data/signs/<id>.json` (frames of 225 int16 mm:
  pose 33 + left 21 + right 21, xyz; hands centred on their own origin, attach to wrist
  15/16; missing hand = zeros). 65 signs, 2.2 MB, loaded lazily. Built by
  `tools/build_signs.py <world.zip> <mapping.json>` from the HFAD release (URLs in the
  script); raw data stays in `data/raw/` or scratch, never committed.
- `tools/sign-viewer.html`: developer stick-figure player for the sign files (not linked
  from the app).
- Data: HFAD (Hamza Foundation Academy for the Deaf) PSL dictionary via
  sign-language-datasets, CC BY 4.0; one performer per sign. MediaPipe Apache 2.0.

## Run locally
`python -m http.server 8000 --bind 127.0.0.1 --directory <project>` then open
http://127.0.0.1:8000/ (or double-click `start-demo.bat`). `file://` disables the tracker.

## Testing
- Matcher baseline: `node tests/matcher-baseline.js` (no deps, project files only): self,
  mirrored, the 3D measurement of the same recordings, the other 62 vocabulary signs
  rejected, no gallery, cut takes, speed.
- Recognition study: `node tools/recognition-study.js <csv folder>` (needs the HFAD
  image-landmark CSVs, 24.5 MB zip, URL in `tools/build-gallery.js`; about 2 minutes).
- Data files: `node tests/data-check.js` (schema, sizes, hand presence).
- Character motion: `node tests/motion-check.js` (all 65 signs and 24 expressions: bone
  lengths, no forearm in the torso, idle hand stays relaxed, wrist steps, no NaN).
- Review tools: `node tests/review-check.js` (apply-review on `tests/review-sample.json`).
- Translation: `node tests/translate-check.js` (expression schema, sign ids exist, no spelling
  shared by two expressions, the six spec section 12 sentences, negation never crossed).
- Speech: `node tests/speech-bench.mjs [beams]` (Node, no browser): load time, memory, speed
  and WER on `tests/speech-clips/` (4 FLEURS clips, CC BY 4.0). Run on an idle machine.
- End to end: `node tests/e2e-headless.js` (server on :8000, Chrome at default path);
  `--quick` skips the slow sample clips and the speech check (`--speech` adds it back).
  Without `--quick` the three sample clips take 4-5 minutes each in software GL.
  Headless Chrome + CDP from Node, no deps. Kills
  its own browser tree and profile on exit (an earlier version leaked Chrome processes).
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

## Phase 3 fixes (2026-12-22) and remaining limitations
Fixed: (1) Clear Video now reads "Cancel" during processing and stops the analysis;
uploads over 60 s are refused. (2) A tracker stall (8 s watchdog) is reported in the
progress text and status as a partial check instead of passing silently. (3) Offline
cache list now includes the Urdu fonts and the 512 px icon (cache name v4).
Also found and fixed: the Phase 1 sync had missed `psl-video.js`, so `psl-robust.js`
was loaded but never called locally; now identical to the deployed site.
Left as is: both MediaPipe models precache (~37 MB) even if ASL is unused; only
`hands.js` (45 KB) loads eagerly, the model files load on first use, so not worth a change.
Still open: single reference performer per sign and code-calibrated thresholds (Phase 10);
auto-spoken results must not be captured by the microphone (Phase 6); Direction B does not
exist yet (Phases 4-9).

## Decisions (Phase 2, details in docs/DECISIONS.md)
Speech: Shruti-ONNX int8 Urdu model (53 MB, ~120 MB RAM, Apache-2.0) via onnxruntime-web
in a worker; Whisper-small Urdu fallback; Web Speech cloud only as explicit opt-in.
Character: Three.js (vendored, 0.8 MB) mannequin placed directly from HFAD 3D world
landmarks (788 signs, CC BY 4.0, 22 MB zip); no rig, no Kalidokit, no Blender.
Data: data/vocabulary.json + data/signs/<id>.json + data/expressions.json, no build.
Translation: whole-expression matching only. psl.org.pk/deafreach: all rights reserved,
not used without permission.

## Phase 4 (2026-12-23): conversation strip with typed replies
Added `conversation.js` + a Conversation panel below the PSL workspace. Headless tests:
typed English and Urdu replies, clear, sample clips logged as "sample" turns. Not done on
purpose: no storage, no turn timer, no translation of typed text (Phase 7 maps it to
validated PSL expressions), no character (Phase 8). The panel sits below the fold; when
the character arrives it moves up as the signer's main view.
Also: Process Video with zero frames read now says "could not be analysed, try again"
instead of "no clear sign" (seen once under heavy load in headless; not reproduced).
`node tests/e2e-headless.js --only welcome` runs one clip.

## Phase 5 (2026-12-23): dataset organised, measured facts about HFAD world landmarks
788 signs, 27-169 frames (median 51 = 2.0 s at 25 fps). Hand block 33 = left, 54 = right
(verified against the pose's own wrist/index/pinky points). Missing hand = all zeros.
Hand blocks are centred on their own origin (centroid ~0), so players must move them to
the pose wrist. Right wrist jitter median 12.5 mm/frame, p90 42 mm: smoothing needed for
the character. Hands are "missing" in rest frames (hands down), present ~60% of frames.
Mapping file has 776 of 788 labels; one selected sign needed a manual word override.
Starter vocabulary: 65 everyday signs (need, health, person, question, response, time,
place, feeling), all `animation: development` (no Deaf-signer review yet).

## Phase 6 (2026-12-23): on-device Urdu/English speech recognition
Shruti int8 Urdu model (D1) vendored and wired as a Speak button. Measured on this laptop
while two other Claude sessions kept the CPU at 100% and free RAM at 76 MB, so all timings
are upper bounds: model load 34-57 s (graph optimisation "all"; "disabled" doubled it);
Node process ~250 MB RSS with the model; 12 FLEURS clips (6 ur, 6 en, 102 s) Urdu WER 28-29%,
English 21%; speed 1.5-2.8x real time while the CPU was shared, 0.56-0.86x real time (faster
than speech) when it was not; in headless Chrome a 4.4 s English clip took 3.9 s and was
transcribed word for word. Greedy and 5-beam gave the same WER, so greedy is used.
English words inside Urdu speech come out in Latin script (e.g. "infection"), which the
FLEURS WER counts as errors but is fine for expression matching. Language is auto-detected
(ur/en) per utterance. FLEURS is in the model's training data: these clips measure speed
and function only; real accuracy needs the team's own recordings (not done, needs people).
Not done on purpose: no streaming/partial results, no Whisper fallback (Shruti passed), no
Web Speech cloud opt-in, no translation of the transcript (Phase 7).

## Phase 7 (2026-12-29): whole-expression matching of typed/spoken replies
24 expressions built only from the 65 existing signs, all `validation: development`: the
sign ORDER is my proposal and has not been reviewed by a Deaf PSL signer; the UI says so on
every result. Exact (normalised) match only; no fuzzy auto-accept, no word-by-word gloss.
There is no WATER or WHERE sign in the starter vocabulary, so "Would you like water?" is
honestly "none" with the drink/tea questions offered. Known weak point: suggestions are
ranked by shared words, so "Do you need water?" lists "Do you need help?" first; the person
must pick, and the note says to pick only if it means the same. Not done on purpose: no
playback (Phase 8), no Roman Urdu spelling model (variants are listed by hand), no tense or
quantity handling beyond what a listed expression states.

## Phase 8 (2026-12-29): signing character prototype
Built with a 9-agent workflow (3 designs, build, 3 reviews, verify, fix); 8 of 15 review
findings were real and fixed. Cache name v8; the service worker also caches the 22 sign files
used by expressions. Measured: timeline build ~4 ms, durations 2.0-5.3 s, largest wrist step
73 mm/frame, JS heap 27 MB after the e2e, 7-8 fps in software GL (real GPU not measured).
Known limits: misfiled hand shapes are corrected only on an arm at rest (beverage f20,
washroom f35/39/40, emergency f38, welcome f12-13 left alone); elbows still ~100 mm off the
recording in doctor/tea/ambulance; the arm returns almost to rest between signs; in I around
1.0 s the forearm points at the viewer; full screen and context loss were only simulated;
only still frames were looked at, so motion on the Intel UHD, real full screen and offline
playback need a human run. No Deaf PSL signer has seen it: everything is "development".

## Phase 9 (2026-12-30): character animation; validation NOT done (no Deaf PSL signer)
8-agent workflow (3 builders, 3 reviewers, verify, fix); 19 of 21 findings real, all fixed
except one data limit. Motion: hands travel directly between signs (join mean 0.82 -> 0.32 s,
multi-sign expressions 58.8 -> 48.7 s in total), clips turned to face front (`faceFront`),
elbows closer to the recording (front-view mean 72 -> 60 mm), lone misfiled hand shapes
dropped, head re-centred on the template shoulders. Cache name v10.
First real-GPU number: 59-60 fps on the Intel UHD at 693x560 with ~1 ms script per frame,
measured while the CPU was at 100% from other sessions; nothing runs when paused or ended.
Known limits: the hand in I (and TEA left) is squashed flat in the recording itself, nothing
to repair from; WAIT idle arm looks akimbo; one-armed slow raises after another sign are not
covered (no current expression); elbow 3D error has a ~96 mm floor from fixed template bones;
motion was judged from still frames only; real full screen untested; face checks read
positions, not pixels. Under heavy load `python -m http.server` refused parallel requests
(14 of 20), which makes the e2e flaky and can leave a script unloaded until a page reload.
That machine reported 31.75 GB RAM (this file said 15.7 GB; not re-checked).
Every expression is still `validation: development`.

## Phase 10 (2027-01-02): recognition accuracy (details and table in docs/RECOGNITION.md)
Three faults fixed: frames that are not 4:3 were stretched (`normaliseFrame` now corrects
with `results.image` width/height); only 9 rejection signs (now the whole dictionary);
the distance ignored hand shape and counted legs. Dictionary study, old -> new: other
signs named as a supported sign 3.2% -> 0.1%; supported signs recognised with rule-made
signers 82% -> 90% (position differs), 99% -> 84% (hand shape differs), 82% -> 65% (both).
The limits 0.55 / 0.95 are provisional: D5 asked for recordings of other people before any
limit change and none exist. Thirsty is the weakest sign. Cache name v11.

## Phase 11 (2027-01-02): two-way conversation joined up
Audit of the hand-overs between camera, voice, microphone, reply box and character. Fixed:
a second click on Speak during the permission prompt opened the microphone twice; the
microphone stayed open when the page went to the background or the mode changed to ASL
(`Speech.stop`); a transcript overwrote words already typed (now added after them); every
signer turn scrolled the page down to the log, away from the camera (now only the log
scrolls); title and tagline said one direction. E2E additions: 20+20 repeated turns,
microphone hand-over with a stand-in microphone (runs with the speech part), phone width
390 without sideways overflow. Cache name v12. Left as is: camera analysis and speech
recognition may run at the same time (not measured on the i3); the conversation panel is
still below the camera, not beside it; a real microphone and a real two-person
conversation were not tried.

## Phase 12 (2027-01-02): performance (numbers and rejected ideas in docs/PERFORMANCE.md)
Measured with `node tests/perf-headless.js` (headless Chrome on the real Intel UHD works:
no swiftshader flags). First paint 0.6 s, 1.3 MB before any click, tracker 110 ms/frame
(first frame 18-21 s cold), classification 60 ms in the browser, Process Video 8-13 s for
the sample clips. Fixed a Phase 10 regression: Process Video froze up to 12 s after the
last frame (up to 98 dictionary scans per movement); now 0.5 s worst case (`endFirst` in
`pslClassify`, first recognised window wins in `psl-robust.js`, last rejecting sign tried
first). `tracker.reset()` before each video replaced by three settling frames. E2E:
`--gpu` uses the real chip (sample clips 30 s instead of 13 min), `--quick --only X` runs
one clip. Owner decision 2027-01-02: the 16 MB ASL hand model is no longer precached (cached
on first use in ASL mode); background download 48 -> 32 MB. Cache name v14.

## State
Phases 1-11 approved (Phase 11 on 2027-01-02; `main` still has Phases 1-8 only).
Phase 12 implemented, awaiting owner approval; on `development` only.
Owner direction 2027-01-02: go phase by phase, check everything professionally, report
after each phase; going live is decided together afterwards.
GitHub: origin = abubakarprime-collab/sign-language-demo (public). Completed phases are pushed
to `development` (owner instruction 2026-12-29). `main` is the live GitHub Pages site and has
Phases 1-8; pushing a later phase to `main` needs the owner's yes.
Next: Phase 13 (quality, accessibility, privacy and security verification). Linguistic validation stays open until a
Deaf PSL signer is available (run `tools/psl-review.html`, see `docs/VALIDATION.md`).
Note: a separate Claude session in Downloads/zelvastylegerman launches Godot windows;
unrelated to this project.
