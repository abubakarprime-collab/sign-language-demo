// Headless-Chrome end-to-end smoke test over CDP. node e2e.js
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = "http://127.0.0.1:8000/";
const prof = process.env.TEMP + "/psl-e2e-profile-" + process.pid; // fresh profile each run: no stale service-worker cache
const QUICK = process.argv.includes("--quick");   // skip the slow sample-clip runs
const ONLY = process.argv.includes("--only") && process.argv[process.argv.indexOf("--only") + 1];   // --only thirst: run one sample clip
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Browser.close leaves utility processes behind for a moment and chrome.kill() only ends
// the launcher, so kill every chrome process that uses this run's profile, then drop it.
const cleanup = () => {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${require("path").basename(prof)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  for (let i = 0; i < 15; i++) { try { fs.rmSync(prof, { recursive: true, force: true }); return; } catch { pause(1000); } }
};
// --gpu: the real graphics chip (sample clips in seconds, not minutes). Default: software GL, the same on every machine.
const GL = process.argv.includes("--gpu") ? ["--enable-gpu"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
  ...GL, "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
  "--mute-audio", "--window-size=1280,900", "--user-data-dir=" + prof, "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  // Chrome picks a free port and writes it to DevToolsActivePort in the profile.
  let port = 0;
  for (let i = 0; i < 80 && !port; i++) { try { port = Number(fs.readFileSync(prof + "/DevToolsActivePort", "utf8").split(/\r?\n/)[0]); } catch { await sleep(250); } }
  if (!port) throw new Error("Chrome did not start (no DevToolsActivePort)");
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); break; } catch { await sleep(250); } }
  const page = targets.find(t => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map(); const logs = [], bad = [];
  ws.onmessage = e => { const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Runtime.consoleAPICalled") logs.push(m.params.type + ": " + m.params.args.map(a => a.value ?? a.description ?? "").join(" ").slice(0, 200));
    if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === "Network.responseReceived" && m.params.response.status >= 400) bad.push(m.params.response.status + " " + m.params.response.url);
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => (await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true })).result?.result?.value;
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  const t0 = Date.now();
  await send("Page.navigate", { url: URL_ });
  await sleep(1500);
  console.log("page loaded in ~" + (Date.now() - t0) + " ms; title:", await ev("document.title"));
  console.log("webgl:", await ev("isWebGLAvailable()"));
  // wait for tracker check (up to 90 s)
  let st;
  for (let i = 0; i < 180; i++) { st = await ev("document.getElementById('chkTracker').getAttribute('data-state')"); if (st !== "wait") break; await sleep(500); }
  console.log("tracker check:", st, "after", Date.now() - t0, "ms");
  console.log("checks:", await ev("[...document.querySelectorAll('#checks li')].map(l=>l.id+'='+l.dataset.state+':'+l.textContent).join(' | ')"));
  console.log("urdu font loaded:", await ev("document.fonts.check('16px \"Noto Nastaliq Urdu\"')"), await ev("[...document.fonts].map(f=>f.family+':'+f.status).join(',')"));
  // Cancel test: Clear Video must work as Cancel while a video is being processed.
  await ev("window.__pslLastOutcomes = undefined; document.querySelector('[data-sample=\"thirst\"]').click(); 1");
  await sleep(2500);
  const clearState = await ev("JSON.stringify({busy: window.PSLVideo.isBusy(), clearEnabled: !document.getElementById('pslVideoClearBtn').disabled, label: document.getElementById('pslVideoClearBtn').textContent})");
  await ev("document.getElementById('pslVideoClearBtn').click(); 1");
  const c0 = Date.now(); let stillBusy = true;
  for (let i = 0; i < 80 && stillBusy; i++) { stillBusy = await ev("window.PSLVideo.isBusy()"); if (stillBusy) await sleep(500); }
  const after = await ev("JSON.stringify({answer: document.getElementById('pslAnswerEn').textContent, status: document.getElementById('pslStatusText').textContent, outcomes: window.__pslLastOutcomes === undefined, samplesEnabled: ![...document.querySelectorAll('.sample-btn')].some(b=>b.disabled), label: document.getElementById('pslVideoClearBtn').textContent})");
  const a = JSON.parse(after), cs = JSON.parse(clearState);
  const cancelOk = cs.busy && cs.clearEnabled && cs.label === "Cancel" && !stillBusy && a.answer === "No answer yet." && /cancelled/.test(a.status) && a.outcomes && a.samplesEnabled && a.label === "Clear Video";
  console.log((cancelOk ? "PASS" : "FAIL") + " cancel-while-processing (" + (Date.now() - c0) + " ms to stop):", clearState, after);
  // Conversation: typed replies (English, then Urdu), then clear.
  await ev("document.getElementById('replyText').value = 'Do you need water?'; document.getElementById('replyForm').requestSubmit(); 1");
  await ev("document.getElementById('replyText').value = 'کیا آپ کو پانی چاہیے؟'; document.getElementById('replyForm').requestSubmit(); 1");
  const conv = JSON.parse(await ev("JSON.stringify({n: document.querySelectorAll('#convLog .turn-typed').length, first: document.querySelector('#convLog .turn-en').textContent, urLang: document.querySelectorAll('#convLog .turn-en')[1].lang, cleared: document.getElementById('replyText').value === '', clearEnabled: !document.getElementById('convClearBtn').disabled, emptyHidden: document.getElementById('convEmpty').hidden})"));
  const convOk = conv.n === 2 && conv.first === "Do you need water?" && conv.urLang === "ur" && conv.cleared && conv.clearEnabled && conv.emptyHidden;
  console.log((convOk ? "PASS" : "FAIL") + " typed replies:", JSON.stringify(conv));
  // Signing character, before any expression matched: hidden, idle, and Three.js not downloaded by the page.
  const lazy = JSON.parse(await ev("JSON.stringify({hidden: document.getElementById('charPanel').hidden, status: window.Character.state().status, three: performance.getEntriesByType('resource').filter(e => /three/.test(e.name)).length})"));
  console.log((lazy.hidden && lazy.status === "idle" && lazy.three === 0 ? "PASS" : "FAIL") + " character not loaded before it is needed:", JSON.stringify(lazy));
  // Translation: exact expression, honest 'none' with choices, picking a choice, negation kept apart.
  await ev("['I need help.', 'I do not need help', 'مجھے پیاس لگی ہے'].forEach(t => { document.getElementById('replyText').value = t; document.getElementById('replyForm').requestSubmit(); }); 1");
  let psl = [];
  for (let i = 0; i < 20 && psl.length < 5; i++) { await sleep(250); psl = JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('#convLog .turn-psl')].map(b => ({id: b.getAttribute('data-psl'), gloss: (b.querySelector('.psl-gloss') || {}).textContent || '', choices: [...b.querySelectorAll('.psl-choice')].map(c => c.textContent)})))")); }
  await ev("document.querySelector('#convLog .psl-choice').click(); 1");
  const picked = JSON.parse(await ev("(function () { var b = document.querySelector('#convLog .turn-psl'); return JSON.stringify({id: b.getAttribute('data-psl'), head: b.querySelector('.psl-head').textContent, first: document.querySelector('#convLog .turn-en').textContent}); })()"));
  const pslOk = psl.length === 5 && psl[0].id === 'none' && psl[0].choices.length > 0 && !psl[0].choices.some(c => /water/i.test(c)) && psl[1].id === 'none' && psl[2].id === 'i-need-help' && psl[2].gloss === 'Signs: I \u2192 HELP' && psl[3].id === 'i-do-not-need-help' && /NOT \+ negation \(face and head: a developer's rule/.test(psl[3].gloss) && psl[4].id === 'i-am-thirsty'
    && picked.id !== 'none' && /chosen by the hearing person/.test(picked.head) && picked.first === 'Do you need water?';
  console.log((pslOk ? "PASS" : "FAIL") + " translation:", JSON.stringify(psl), JSON.stringify(picked));
  // Speech: the whole browser path (module worker, ORT wasm, decodeAudioData) on a known English clip.
  if (!QUICK || process.argv.includes("--speech")) {
    // Microphone hand-over with a stand-in microphone (headless Chrome has none): two fast clicks
    // open it once, typed words are kept, leaving PSL mode closes it.
    const mic = JSON.parse(await ev(`(async function () {
      let calls = 0, tracks = [];
      navigator.mediaDevices.getUserMedia = function () { calls++; return new Promise(function (ok) { setTimeout(function () {
        const st = new AudioContext().createMediaStreamDestination().stream; tracks = tracks.concat(st.getTracks()); ok(st); }, 300); }); };
      const btn = document.getElementById("micBtn"), wait = function (ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); };
      btn.click(); btn.click(); const whilePrompt = window.Speech.isRecording();
      await wait(800);
      const open = window.Speech.isRecording(), label = btn.textContent;
      document.getElementById("modeAslBtn").click(); await wait(300);
      const out = { calls: calls, whilePrompt: whilePrompt, open: open, label: label, afterLeaving: window.Speech.isRecording(), live: tracks.filter(function (t) { return t.readyState === "live"; }).length };
      document.getElementById("modePslBtn").click();
      return JSON.stringify(out);
    })()`));
    console.log((mic.calls === 1 && mic.whilePrompt && mic.open && /Stop/.test(mic.label) && !mic.afterLeaving && mic.live === 0 ? "PASS" : "FAIL") + " microphone opens once and closes on leaving PSL mode:", JSON.stringify(mic));
    for (let i = 0; i < 120 && await ev("document.getElementById('micBtn').disabled"); i++) await sleep(500);   // the stand-in recording is transcribed first
    const s0 = Date.now();
    const sp = JSON.parse(await ev("(async () => { try { const b = await (await fetch('tests/speech-clips/en_us-5.wav')).blob(); const r = await window.Speech.transcribeBlob(b); return JSON.stringify({text: r.text, language: r.language, ms: r.ms, loadMs: r.loadMs}); } catch (e) { return JSON.stringify({error: String(e)}); } })()"));
    const spOk = sp.language === "en" && /african islands/.test(sp.text || "");
    console.log((spOk ? "PASS" : "FAIL") + " speech transcription (" + (Date.now() - s0) + " ms total):", JSON.stringify(sp));
  }
  // The same picture on a 4:3, a wide and a tall canvas must give the same numbers
  // (landmarks are fractions of the frame, the reference signs are 4:3).
  const shape = JSON.parse(await ev(`(async function () {
    // A still with both hands up and inside the picture (video frames arrive late in software GL).
    const v = new Image(); v.src = "psl-help.jpg"; await v.decode();
    const tracker = await window.PSL.prepareTracker();
    const out = { gallery: window.PSL_GALLERY ? window.PSL_GALLERY.length : 0, diff: {} };
    out.picture = v.naturalWidth + "x" + v.naturalHeight; let base = null;
    for (const size of [[640, 480], [960, 480], [480, 800]]) {
      const c = document.createElement("canvas"); c.width = size[0]; c.height = size[1];
      const g = c.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height);
      const w = Math.min(c.width, 640), h = w * 0.75;
      g.drawImage(v, (c.width - w) / 2, (c.height - h) / 2, w, h);
      // The tracker follows the previous picture: give it the new one a few times and keep the last answer.
      let f = null; for (let i = 0; i < 4; i++) { f = await window.PSL.trackImage(tracker, c); }
      if (!f || !f.vec) { out.diff[size.join("x")] = null; continue; }
      const arms = [11, 12, 13, 14, 15, 16].map(function (p) { return [f.vec[p * 2], f.vec[p * 2 + 1]]; });
      if (!base) { base = arms; out.hand = f.hand; out.wristY = +f.vec[31].toFixed(2); continue; }
      out.diff[size.join("x")] = +Math.max.apply(null, arms.map(function (a, i) { return Math.max(Math.abs(a[0] - base[i][0]), Math.abs(a[1] - base[i][1])); })).toFixed(3);
    }
    return JSON.stringify(out);
  })()`));
  const shapeOk = shape.gallery === 785 * 28 * 88 && Object.keys(shape.diff).length === 2 && Object.values(shape.diff).every(d => d !== null && d < 0.2);   // uncorrected frames differ by 0.3 or more
  console.log((shapeOk ? "PASS" : "FAIL") + " rejection file loaded with the tracker; wide and tall frames give the same arm positions as 4:3 (largest difference, shoulder widths):", JSON.stringify(shape));
  const SAMPLES = QUICK && !ONLY ? [] : ["help", "thirst", "welcome"].filter(k => !ONLY || k === ONLY);
  for (const key of SAMPLES) {
    await ev("window.__pslLastOutcomes = undefined; document.querySelector('[data-sample=\"" + key + "\"]').click(); 1");
    const s = Date.now(); let out;
    for (let i = 0; i < 360; i++) { out = await ev("window.__pslLastOutcomes ? JSON.stringify(window.__pslLastOutcomes.map(o=>({status:o.status,sign:o.sign,reason:o.reason,score:+o.score.toFixed(3),window:o.window}))) : null"); if (out) break; await sleep(500); }
    console.log(`sample ${key}: ${(Date.now() - s)} ms ->`, out, "| answer:", await ev("document.getElementById('pslAnswerEn').textContent"), "/", await ev("document.getElementById('pslAnswerUr').textContent"));
    console.log("   progress:", await ev("document.getElementById('pslProgressText').textContent"));
    const got = JSON.parse(out || "[]");
    console.log((got.some(o => o.status === "detected" && o.sign !== key) ? "FAIL" : got.some(o => o.sign === key) ? "PASS" : "WARN") + " sample " + key + " recognised as itself (WARN = not recognised; software GL drops frames)");
  }
  if (!QUICK) {
    const sampleTurns = await ev("document.querySelectorAll('#convLog .turn-sample').length");
    console.log((sampleTurns === SAMPLES.length ? "PASS" : "FAIL") + " sample clips logged as sample turns, not messages:", sampleTurns, "of", SAMPLES.length);
  }
  // Signing character (software GL here: real frame rates need a human run).
  {
    const state = async () => JSON.parse(await ev("JSON.stringify(Object.assign(window.Character.state(), {now: document.getElementById('charNow').textContent}))"));
    const until = async (ok, ms) => { let st; for (const end = Date.now() + ms; ;) { st = await state(); if (ok(st) || Date.now() > end) return st; await sleep(150); } };
    const say = text => ev("document.getElementById('replyText').value = " + JSON.stringify(text) + "; document.getElementById('replyForm').requestSubmit(); 1");
    const click = id => ev("document.getElementById('" + id + "').click(); 1");
    const c0 = Date.now();
    // 1. An exact match plays all its signs to the end, with the development and face notices on screen.
    await say("I do not need help");
    const done = await until(st => st.status === "ended" || st.status === "error", 90000);
    await sleep(600); done.rendersAfterEnd = (await state()).renders - done.renders;      // nothing is drawn once it has finished
    const page = JSON.parse(await ev("JSON.stringify({badge: document.querySelector('.char-badge').textContent, face: document.getElementById('charFace').textContent, en: document.getElementById('charEn').textContent, shown: !document.getElementById('charPanel').hidden, playButtons: document.querySelectorAll('#convLog .psl-play').length, progress: document.getElementById('charProgress').value})"));
    const playOk = done.status === "ended" && done.error === null && done.expressionId === "i-do-not-need-help" && done.signCount === 3 && done.renders > 3 && done.rendersAfterEnd === 0 && /^Finished/.test(done.now)
      && /not reviewed by a Deaf PSL signer/.test(page.badge) && /^Negative/.test(page.face) && page.en === "I do not need help." && page.shown && page.playButtons > 0 && page.progress === 1;
    console.log((playOk ? "PASS" : "FAIL") + " character plays the matched expression (" + (Date.now() - c0) + " ms incl. first load):", JSON.stringify(done), JSON.stringify(page));
    // 2. Seek shows one moment, paused; the frame really has a figure with light hands in it.
    const mid = JSON.parse(await ev("(function () { var C = window.Character, cv = document.getElementById('charCanvas'); C.seek(C.state().duration / 2); var o = document.createElement('canvas'); o.width = cv.width; o.height = cv.height; var g = o.getContext('2d'); g.drawImage(cv, 0, 0); var d = g.getImageData(0, 0, o.width, o.height).data, hand = 0, body = 0; for (var i = 0; i < d.length; i += 4) { if (d[i] > 215 && d[i + 1] > 190) { hand++; } else if (d[i] + d[i + 1] + d[i + 2] > 180) { body++; } } var st = C.state(); return JSON.stringify({status: st.status, signId: st.signId, signIndex: st.signIndex, handPixels: hand, bodyPixels: body, canvas: cv.width + 'x' + cv.height, now: document.getElementById('charNow').textContent}); })()"));
    console.log((mid.status === "paused" && mid.signId === "help" && mid.signIndex === 1 && mid.handPixels > 100 && mid.bodyPixels > 5000 && /Sign 2 of 3: HELP/.test(mid.now) ? "PASS" : "FAIL") + " character seek and drawn frame:", JSON.stringify(mid));
    // 3. Speed, Replay, Pause, Resume.
    await ev("var s = document.getElementById('charSpeed'); s.value = '0.5'; s.dispatchEvent(new Event('change')); 1");
    await click("charReplayBtn"); const r0 = Date.now();
    await sleep(900);
    await click("charPauseBtn"); const elapsed = (Date.now() - r0) / 1000;
    const p1 = await state(); await sleep(600); const p2 = await state();
    await click("charPauseBtn");
    const p3 = await until(st => st.t > p2.t, 5000);
    const ctlOk = p1.speed === 0.5 && p1.status === "paused" && p1.t > 0 && p1.t <= elapsed * 0.5 + 0.05 && p2.t === p1.t && p2.renders === p1.renders && /paused/.test(p1.now) && p3.status === "playing" && p3.t > p2.t;
    console.log((ctlOk ? "PASS" : "FAIL") + " character speed, replay, pause, resume:", JSON.stringify({speed: p1.speed, paused: p1.status, t: +p1.t.toFixed(2), wall: +elapsed.toFixed(2), heldAt: +p2.t.toFixed(2), rendersWhilePaused: p2.renders - p1.renders, resumed: p3.status}));
    // 3b. A lost WebGL context (blank canvas): playback stops and the panel says so, Replay does not pretend to play; when the context is back, Replay plays.
    await ev("window.__lose = document.getElementById('charCanvas').getContext('webgl2').getExtension('WEBGL_lose_context'); window.__lose.loseContext(); 1");
    const gone = await until(st => /picture was lost/.test(st.now), 5000);
    await click("charReplayBtn"); await sleep(300);
    const goneReplay = await state();
    await ev("window.__lose.restoreContext(); 1");
    const back = await until(st => /^Sign \d/.test(st.now), 5000);
    await click("charReplayBtn");
    const backReplay = await until(st => st.status === "playing" && st.t > 0, 5000);
    const lostOk = gone.status === "paused" && /picture was lost/.test(gone.now) && goneReplay.status === "paused" && /picture was lost/.test(goneReplay.now) && back.status === "paused" && backReplay.status === "playing" && backReplay.t > 0;
    console.log((lostOk ? "PASS" : "FAIL") + " character says so when the 3D picture is lost:", JSON.stringify({lost: gone.status, now: gone.now, replayWhileLost: goneReplay.status, restored: back.now, replayAfter: backReplay.status}));
    // 4. A message with no PSL expression is never animated: the character goes back to rest.
    await say("Do you need water?");
    const none = await until(st => st.status === "idle", 5000);
    const noneEn = await ev("document.getElementById('charEn').textContent");
    console.log((none.status === "idle" && none.expressionId === null && /^No PSL expression/.test(none.now) && noneEn === "" ? "PASS" : "FAIL") + " character does not sign an unmatched message:", JSON.stringify({status: none.status, now: none.now, en: noneEn}));
    // 5. A sign file that fails to load: nothing is played (never a partial expression), the text stays.
    await ev("window.__fetch = window.fetch; window.fetch = function (u) { return /signs\\/forgive/.test(u) ? Promise.reject(new TypeError('test: blocked')) : window.__fetch.apply(this, arguments); }; 1");
    await say("sorry");
    const failed = await until(st => st.status === "error", 5000);
    await ev("window.fetch = window.__fetch; 1");
    const turn = await ev("document.querySelector('#convLog li:last-child .turn-en').textContent");
    console.log((failed.status === "error" && failed.error === "sign:forgive" && /could not be loaded/.test(failed.now) && turn === "sorry" ? "PASS" : "FAIL") + " character load failure is shown as text only:", JSON.stringify({status: failed.status, error: failed.error, now: failed.now}));
    // 6. Reduced motion: a new message does not start moving on its own; Replay still plays.
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await say("good");
    const still = await until(st => st.status === "paused", 5000);
    await click("charReplayBtn");
    const moving = await until(st => st.t > 0, 5000);
    await send("Emulation.setEmulatedMedia", { features: [] });
    console.log((still.status === "paused" && still.t === 0 && /Motion is reduced/.test(still.now) && moving.status === "playing" ? "PASS" : "FAIL") + " character respects reduced motion:", JSON.stringify({status: still.status, t: still.t, now: still.now, afterReplay: moving.status}));
    // 7. Face and head cues (a developer's rules, not recorded motion): the values the player works out (cue) and what the
    //    mannequin then shows (face: head tilt and turn in radians, eyebrow lift in metres, eye opening 0..1).
    //    Question: eyebrows and head tilt from the first sign until the hands of the last one go down, most on the last sign.
    //    Negative: a head shake to both sides while the hands are up for NOT only. Statement: neither. A blink only when the
    //    hands go down after the last sign and never with a cue. Every value depends on the time alone: the same moment gives
    //    the same value again.
    const cues = JSON.parse(await ev(`(async function () {
      var C = window.Character, list = (await (await fetch('data/expressions.json')).json()).expressions, out = {};
      for (var id of ['do-you-need-help', 'i-do-not-need-help', 'i-need-help']) {
        var e = list.find(function (x) { return x.id === id; });
        await C.play(e, false);
        var signs = await Promise.all(e.signs.map(function (k) { return fetch('data/signs/' + k + '.json').then(function (r) { return r.json(); }); }));
        var tl = window.SignMotion.buildTimeline(signs), m = tl.marks.map(function (k) { return { id: k.id, from: k.from / tl.fps, to: k.to / tl.fps, on: k.on / tl.fps, off: k.off / tl.fps }; });
        var last = m[m.length - 1], not = m.find(function (k) { return k.id === 'not'; }) || last;
        var at = function (t) { C.seek(t); return C.state().cue; }, mid = function (k) { return (k.from + k.to) / 2; };
        var r = out[id] = { face: document.getElementById('charFace').textContent, start: at(0), firstSign: at(mid(m[0])), lastSign: at(mid(last)), down: at(Math.min(last.off + 0.4, tl.duration)), end: at(tl.duration), again: at(mid(m[0])),
          maxQuestion: 0, shakeMin: 0, shakeMax: 0, shakeOutsideNot: 0, maxBlink: 0, blinkWithCue: 0, blinkBeforeEnd: 0, maxStep: 0, tilt: 0, brow: 0, turnMin: 0, turnMax: 0, eye: 1 }, prev = at(0);
        for (var t = 0.02; t < tl.duration; t += 0.02) {
          var c = at(t), f = C.state().face;
          r.tilt = Math.max(r.tilt, f.tilt); r.brow = Math.max(r.brow, f.brow); r.turnMin = Math.min(r.turnMin, f.turn); r.turnMax = Math.max(r.turnMax, f.turn); r.eye = Math.min(r.eye, f.eye);
          r.maxQuestion = Math.max(r.maxQuestion, c.question); r.shakeMin = Math.min(r.shakeMin, c.shake); r.shakeMax = Math.max(r.shakeMax, c.shake); r.maxBlink = Math.max(r.maxBlink, c.blink);
          if (t < not.on || t > not.off) { r.shakeOutsideNot = Math.max(r.shakeOutsideNot, Math.abs(c.shake)); }
          if (c.blink && (c.question || c.shake)) { r.blinkWithCue++; }
          if (c.blink && t < last.off) { r.blinkBeforeEnd++; }
          r.maxStep = Math.max(r.maxStep, Math.abs(c.question - prev.question), Math.abs(c.shake - prev.shake));   // eased: no jump between two moments 0.02 s apart
          prev = c;
        }
      }
      return JSON.stringify(out); })()`));
    const cq = cues["do-you-need-help"], cn = cues["i-do-not-need-help"], cs = cues["i-need-help"], brief = o => JSON.stringify(o, (k, v) => typeof v === "number" ? +v.toFixed(3) : v);
    const RULE = /rule written by a developer.* not taken from the recording .* not been reviewed by a Deaf PSL signer/;
    const qOk = /^Question: /.test(cq.face) && RULE.test(cq.face) && cq.start.question === 0 && cq.down.question === 0 && cq.end.question === 0 && cq.firstSign.question > 0.3 && cq.lastSign.question > 0.99 && cq.lastSign.question > cq.firstSign.question
      && cq.again.question === cq.firstSign.question && cq.shakeMin === 0 && cq.shakeMax === 0 && cq.maxBlink === 0 && cq.maxStep < 0.3
      && cq.tilt > 0.1 && cq.brow > 0.008 && cq.turnMin === 0 && cq.turnMax === 0 && cq.eye === 1;
    console.log((qOk ? "PASS" : "FAIL") + " question cue (eyebrows and head tilt) until the hands of the last sign go down, strongest on the last, and drawn:", brief(cq));
    const nOk = /^Negative: /.test(cn.face) && RULE.test(cn.face) && cn.maxQuestion === 0 && cn.shakeMax > 0.5 && cn.shakeMin < -0.5 && cn.shakeOutsideNot === 0 && cn.start.shake === 0 && cn.firstSign.shake === 0 && cn.end.shake === 0
      && cn.blinkWithCue === 0 && cn.end.blink === 0 && cn.maxStep < 0.3
      && cn.turnMax > 0.1 && cn.turnMin < -0.1 && cn.tilt === 0 && cn.brow === 0 && cn.eye < 0.3;
    console.log((nOk ? "PASS" : "FAIL") + " negation cue (head shake) while the hands are up for NOT only, and drawn:", brief(cn));
    const sOk = cs.face === "" && cs.maxQuestion === 0 && cs.shakeMin === 0 && cs.shakeMax === 0 && cs.maxBlink > 0.5 && cs.blinkBeforeEnd === 0 && cs.end.blink === 0
      && cs.tilt === 0 && cs.brow === 0 && cs.turnMin === 0 && cs.turnMax === 0 && cs.eye < 0.3;
    console.log((sOk ? "PASS" : "FAIL") + " statement has no question or negation cue, one blink as the hands go down after the last sign, and drawn:", brief(cs));
  }
  // Repeated turns: 20 signer turns and 20 replies. A signer turn must not move the page
  // (the signer is at the camera); the log follows the newest turn; the character follows the last reply.
  const turns = JSON.parse(await ev(`(async function () {
    const log = document.getElementById("convLog"), before = log.children.length, input = document.getElementById("replyText");
    window.scrollTo(0, 0); let moved = 0;
    for (let i = 0; i < 20; i++) {
      window.scrollTo(0, 0); window.Conversation.addSign({ en: "Help", ur: "مدد" }, "camera");
      moved = Math.max(moved, window.scrollY);
      input.value = i % 2 ? "Do you need help?" : "shukriya dost " + i; document.getElementById("replyForm").requestSubmit();
      await new Promise(function (ok) { setTimeout(ok, 30); });
    }
    await new Promise(function (ok) { setTimeout(ok, 500); });
    const st = window.Character.state();
    return JSON.stringify({ added: log.children.length - before, movedBySign: moved, atBottom: log.scrollTop + log.clientHeight >= log.scrollHeight - 2,
      lastPsl: log.lastElementChild.querySelector(".turn-psl").getAttribute("data-psl"), character: st.expressionId, boxEmpty: input.value === "" });
  })()`));
  console.log((turns.added === 40 && turns.movedBySign === 0 && turns.atBottom && turns.lastPsl === "do-you-need-help" && turns.character === "do-you-need-help" && turns.boxEmpty ? "PASS" : "FAIL") + " repeated turns:", JSON.stringify(turns));
  // Offline cache: the PSL side is stored without being used; the ASL hand model is not.
  let cached = {};
  for (let i = 0; i < 120; i++) {
    cached = JSON.parse(await ev("(async function () { const urls = []; for (const k of await caches.keys()) { for (const r of await (await caches.open(k)).keys()) urls.push(r.url); } const has = function (p) { return urls.some(function (u) { return u.indexOf(p) !== -1; }); }; return JSON.stringify({ n: urls.length, tracker: has('holistic_solution_packed_assets.data'), gallery: has('psl-gallery.bin'), aslLoader: has('vendor/hands/hands.js'), aslModel: has('hand_landmark_full.tflite') || has('hands_solution_packed_assets.data') }); })()"));
    if (cached.tracker && cached.gallery) break;
    await sleep(500);
  }
  console.log((cached.tracker && cached.gallery && cached.aslLoader && !cached.aslModel ? "PASS" : "FAIL") + " offline cache holds the PSL tracker and gallery, not the ASL hand model:", JSON.stringify(cached));
  // Phone width: nothing may stick out sideways, with turns and the character panel on the page.
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 800, deviceScaleFactor: 1, mobile: true });
  await sleep(500);
  const phone = JSON.parse(await ev("JSON.stringify({ page: document.documentElement.scrollWidth, wide: [].filter.call(document.querySelectorAll('#pslMode *, header *'), function (e) { var r = e.getBoundingClientRect(); return r.width > 0 && r.right > 391; }).slice(0, 5).map(function (e) { return e.tagName + '#' + e.id + '.' + e.className; }) })"));
  console.log((phone.page <= 390 && !phone.wide.length ? "PASS" : "FAIL") + " phone width 390: no sideways overflow:", JSON.stringify(phone));
  await send("Emulation.clearDeviceMetricsOverride", {});
  await ev("document.getElementById('convClearBtn').click(); 1");
  const clr = JSON.parse(await ev("JSON.stringify({n: document.querySelectorAll('#convLog li').length, emptyShown: !document.getElementById('convEmpty').hidden, clearDisabled: document.getElementById('convClearBtn').disabled, characterHidden: document.getElementById('charPanel').hidden, character: window.Character.state().status})"));
  console.log((clr.n === 0 && clr.emptyShown && clr.clearDisabled && clr.characterHidden && clr.character === "idle" ? "PASS" : "FAIL") + " clear conversation:", JSON.stringify(clr));
  const shotIdx = process.argv.indexOf("--shot");
  if (shotIdx > 0) {   // full-page screenshot for a visual check
    await ev("document.getElementById('replyText').value = 'Do you need water?'; document.getElementById('replyForm').requestSubmit(); document.getElementById('convTitle').scrollIntoView(); 1");
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
    fs.writeFileSync(process.argv[shotIdx + 1], Buffer.from(shot.result.data, "base64"));
    console.log("screenshot saved:", process.argv[shotIdx + 1]);
  }
  console.log("mem (MB):", await ev("performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : 'n/a'"));
  console.log("--- http errors ---"); bad.forEach(b => console.log(b)); if (!bad.length) console.log("(none)");
  console.log("--- console ---"); logs.slice(0, 40).forEach(l => console.log(l)); if (!logs.length) console.log("(none)");
  await send("Browser.close");
  ws.close();
  await new Promise(r => { chrome.once("exit", r); setTimeout(r, 5000); });
  cleanup(); process.exit(0);
})().catch(e => { console.error(e); cleanup(); process.exit(1); });
