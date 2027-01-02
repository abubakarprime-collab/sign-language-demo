# Sign Language Translator: polished stage demo

PSL (Help, Thirsty, Welcome) and ASL (A, B, L, V, Y) recognition in the browser,
with English and Urdu answers read aloud. Everything, including the MediaPipe
tracker files (vendor/) and fonts, ships in this folder, so it runs with no internet.

## Run it
- Windows: double-click `start-demo.bat` (needs Python). Mac/Linux: `start-demo.command`.
  It opens http://localhost:8000. Keep the black window open during the demo.
- Or upload the folder to GitHub Pages. After one visit, the PSL mode also works offline; ASL letters and the Speak button work offline after their first use online.
- Opening index.html directly as a file only plays the sample clips (with their labels).

## On stage
- Top bar dots: Camera, Tracker, Voice (green = Urdu voice found), Offline. Check them before you start.
- Live: Start Camera, then Record Sign (or Space). A 3-2-1 countdown, then 3.6 s of recording.
- Backup demo: the three sample clips (keys 1, 2, 3) run the real recogniser on the bundled
  reference clips, no camera needed. If the tracker cannot run, the clip plays and the card
  shows "Sample clip label" so it is never presented as a live result.
- F = full screen.
- Conversation panel (below the camera): recognised signs appear as the signer's turns;
  the hearing person types a reply in Urdu or English and it is shown large. Nothing is saved.
- PSL expressions: a sent reply is matched to a short validated list (24 expressions) only
  when it means exactly the same; otherwise it stays text and the closest ones are offered.
- Signing character (Conversation panel): a matched expression is signed by a simple 3D
  character built in code (Three.js, 0.8 MB, loaded on first use). It replays dictionary
  recordings of the single signs one after another, with Replay, Pause, speed (0.5x to 1x)
  and Full screen. Development prototype: its eyebrow and head movements and its blink are
  rules written by a developer, not part of the recordings, and no Deaf PSL signer has
  reviewed it; the panel says so. A message with no match is never signed.
- Speak button (Conversation panel): records up to 15 s of Urdu or English speech and
  recognises it on this device (Shruti model, 68 MB, loaded on first use). The words appear
  in the reply box for checking before you send them; no audio leaves the device.
- Review by a Deaf PSL signer (not done yet, no reviewer available): open `tools/psl-review.html` on the local server; procedure and open questions in `docs/VALIDATION.md`.

Credits: PSL reference clips and templates, Hamza Foundation Academy for the Deaf (CC BY 4.0).
MediaPipe (Apache 2.0). Inter and Noto Nastaliq Urdu fonts (SIL OFL). Speech recognition:
Shruti by Udgam Labs (Apache 2.0) on onnxruntime-web (MIT); test clips from Google FLEURS (CC BY 4.0).
Signing character: movements from the Hamza Foundation dictionary recordings (CC BY 4.0), drawn with three.js (MIT).
