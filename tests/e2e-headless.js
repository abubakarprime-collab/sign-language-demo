// Headless-Chrome end-to-end smoke test over CDP. node e2e.js
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = "http://127.0.0.1:8000/";
const prof = process.env.TEMP + "/psl-e2e-profile-" + process.pid; // fresh profile each run: no stale service-worker cache
const QUICK = process.argv.includes("--quick");   // skip the slow sample-clip runs
const ONLY = process.argv[process.argv.indexOf("--only") + 1];   // --only thirst: run one sample clip
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
// Browser.close leaves utility processes behind for a moment and chrome.kill() only ends
// the launcher, so kill every chrome process that uses this run's profile, then drop it.
const cleanup = () => {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${require("path").basename(prof)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" });
  for (let i = 0; i < 15; i++) { try { fs.rmSync(prof, { recursive: true, force: true }); return; } catch { pause(1000); } }
};
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check",
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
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
  // Translation: exact expression, honest 'none' with choices, picking a choice, negation kept apart.
  await ev("['I need help.', 'I do not need help', 'مجھے پیاس لگی ہے'].forEach(t => { document.getElementById('replyText').value = t; document.getElementById('replyForm').requestSubmit(); }); 1");
  let psl = [];
  for (let i = 0; i < 20 && psl.length < 5; i++) { await sleep(250); psl = JSON.parse(await ev("JSON.stringify([...document.querySelectorAll('#convLog .turn-psl')].map(b => ({id: b.getAttribute('data-psl'), gloss: (b.querySelector('.psl-gloss') || {}).textContent || '', choices: [...b.querySelectorAll('.psl-choice')].map(c => c.textContent)})))")); }
  await ev("document.querySelector('#convLog .psl-choice').click(); 1");
  const picked = JSON.parse(await ev("(function () { var b = document.querySelector('#convLog .turn-psl'); return JSON.stringify({id: b.getAttribute('data-psl'), head: b.querySelector('.psl-head').textContent, first: document.querySelector('#convLog .turn-en').textContent}); })()"));
  const pslOk = psl.length === 5 && psl[0].id === 'none' && psl[0].choices.length > 0 && !psl[0].choices.some(c => /water/i.test(c)) && psl[1].id === 'none' && psl[2].id === 'i-need-help' && psl[2].gloss === 'Signs: I \u2192 HELP' && psl[3].id === 'i-do-not-need-help' && /NOT/.test(psl[3].gloss) && psl[4].id === 'i-am-thirsty'
    && picked.id !== 'none' && /chosen by the hearing person/.test(picked.head) && picked.first === 'Do you need water?';
  console.log((pslOk ? "PASS" : "FAIL") + " translation:", JSON.stringify(psl), JSON.stringify(picked));
  // Speech: the whole browser path (module worker, ORT wasm, decodeAudioData) on a known English clip.
  if (!QUICK || process.argv.includes("--speech")) {
    const s0 = Date.now();
    const sp = JSON.parse(await ev("(async () => { try { const b = await (await fetch('tests/speech-clips/en_us-5.wav')).blob(); const r = await window.Speech.transcribeBlob(b); return JSON.stringify({text: r.text, language: r.language, ms: r.ms, loadMs: r.loadMs}); } catch (e) { return JSON.stringify({error: String(e)}); } })()"));
    const spOk = sp.language === "en" && /african islands/.test(sp.text || "");
    console.log((spOk ? "PASS" : "FAIL") + " speech transcription (" + (Date.now() - s0) + " ms total):", JSON.stringify(sp));
  }
  const SAMPLES = QUICK ? [] : ["help", "thirst", "welcome"].filter(k => !ONLY || k === ONLY);
  for (const key of SAMPLES) {
    await ev("window.__pslLastOutcomes = undefined; document.querySelector('[data-sample=\"" + key + "\"]').click(); 1");
    const s = Date.now(); let out;
    for (let i = 0; i < 360; i++) { out = await ev("window.__pslLastOutcomes ? JSON.stringify(window.__pslLastOutcomes.map(o=>({status:o.status,sign:o.sign,reason:o.reason,score:+o.score.toFixed(3),window:o.window}))) : null"); if (out) break; await sleep(500); }
    console.log(`sample ${key}: ${(Date.now() - s)} ms ->`, out, "| answer:", await ev("document.getElementById('pslAnswerEn').textContent"), "/", await ev("document.getElementById('pslAnswerUr').textContent"));
    console.log("   progress:", await ev("document.getElementById('pslProgressText').textContent"));
  }
  if (!QUICK) {
    const sampleTurns = await ev("document.querySelectorAll('#convLog .turn-sample').length");
    console.log((sampleTurns === SAMPLES.length ? "PASS" : "FAIL") + " sample clips logged as sample turns, not messages:", sampleTurns, "of", SAMPLES.length);
  }
  await ev("document.getElementById('convClearBtn').click(); 1");
  const clr = JSON.parse(await ev("JSON.stringify({n: document.querySelectorAll('#convLog li').length, emptyShown: !document.getElementById('convEmpty').hidden, clearDisabled: document.getElementById('convClearBtn').disabled})"));
  console.log((clr.n === 0 && clr.emptyShown && clr.clearDisabled ? "PASS" : "FAIL") + " clear conversation:", JSON.stringify(clr));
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
