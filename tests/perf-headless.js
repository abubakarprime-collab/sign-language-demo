// Measures the first load (requests, bytes, paint), the tracker (first frame, per frame) and
// one classification in headless Chrome. Server on :8000. node tests/perf-headless.js [soft]
// Default: the real graphics chip; soft = software GL. Service-worker downloads are not counted.
const { spawn, spawnSync } = require("child_process"); const fs = require("fs");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe"; const URL_ = "http://127.0.0.1:8000/";
const prof = process.env.TEMP + "/psl-perf-profile-" + process.pid; const GPU = process.argv[2] !== "soft";
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const cleanup = () => { const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*${require("path").basename(prof)}*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`;
  spawnSync("powershell", ["-NoProfile", "-Command", ps], { stdio: "ignore" }); for (let i = 0; i < 15; i++) { try { fs.rmSync(prof, { recursive: true, force: true }); return; } catch { pause(1000); } } };
const flags = GPU ? ["--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"];
spawn(CHROME, ["--headless=new", "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", ...flags, "--autoplay-policy=no-user-gesture-required", "--mute-audio", "--window-size=1280,900", "--user-data-dir=" + prof, "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let port = 0; for (let i = 0; i < 80 && !port; i++) { try { port = Number(fs.readFileSync(prof + "/DevToolsActivePort", "utf8").split(/\r?\n/)[0]); } catch { await sleep(250); } }
  let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:" + port + "/json")).json(); break; } catch { await sleep(250); } }
  const ws = new WebSocket(targets.find(t => t.type === "page").webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map(); const reqs = {}; let t0 = 0;
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    if (m.method === "Network.requestWillBeSent") reqs[m.params.requestId] = { url: m.params.request.url.replace(URL_, ""), at: Date.now() - t0, init: m.params.initiator.type };
    if (m.method === "Network.loadingFinished" && reqs[m.params.requestId]) { reqs[m.params.requestId].bytes = m.params.encodedDataLength; reqs[m.params.requestId].done = Date.now() - t0; } };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => { const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }); return r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails || r); };
  await send("Runtime.enable"); await send("Network.enable"); await send("Page.enable");
  t0 = Date.now(); await send("Page.navigate", { url: URL_ });
  await sleep(2500);
  console.log("renderer:", await ev("(function(){var c=document.createElement('canvas').getContext('webgl');var e=c.getExtension('WEBGL_debug_renderer_info');return e?c.getParameter(e.UNMASKED_RENDERER_WEBGL):'?'})()"));
  console.log("timing:", await ev("JSON.stringify((function(){var n=performance.getEntriesByType('navigation')[0];var p=performance.getEntriesByType('paint').map(function(x){return x.name+' '+Math.round(x.startTime)});return {dcl:Math.round(n.domContentLoadedEventEnd),load:Math.round(n.loadEventEnd),paint:p}})())"));
  const snap = label => { const list = Object.values(reqs).filter(r => r.bytes !== undefined); console.log(label, list.length, "requests,", (list.reduce((a, r) => a + r.bytes, 0) / 1e6).toFixed(2), "MB"); return list; };
  snap("after 2.5 s:");
  let st; for (let i = 0; i < 240; i++) { st = await ev("document.getElementById('chkTracker').getAttribute('data-state')"); if (st !== "wait") break; await sleep(250); }
  console.log("tracker check:", st, "at", Date.now() - t0, "ms"); snap("at tracker check:");
  for (let i = 0; i < 120; i++) { if ((await ev("document.getElementById('chkOffline').getAttribute('data-state')")) !== "wait") break; await sleep(500); }
  console.log("offline check:", await ev("document.getElementById('chkOffline').textContent + ' ' + document.getElementById('chkOffline').getAttribute('data-state')"), "at", Date.now() - t0, "ms");
  await sleep(3000);
  const all = snap("after offline cache:");
  all.sort((a, b) => b.bytes - a.bytes); console.log(all.slice(0, 22).map(r => (r.bytes / 1e6).toFixed(2).padStart(6) + " MB  at " + String(r.at).padStart(6) + " ms  " + r.init.padEnd(7) + r.url).join("\n"));
  // tracker speed on a still and matcher speed in the browser
  console.log("tracker:", await ev(`(async function () { const v = new Image(); v.src = "psl-help.jpg"; await v.decode(); const c = document.createElement("canvas"); c.width = 640; c.height = 480; c.getContext("2d").drawImage(v, 0, 0, 640, 480);
    const t = performance.now(); const tr = await window.PSL.prepareTracker(); const ready = performance.now() - t; const ms = [];
    for (let i = 0; i < 25; i++) { const a = performance.now(); await window.PSL.trackImage(tr, c); ms.push(performance.now() - a); }
    const afterReset = []; for (let i = 0; i < 3; i++) { tr.reset(); const a = performance.now(); await window.PSL.trackImage(tr, c); afterReset.push(Math.round(performance.now() - a)); }
    ms.sort(function (a, b) { return a - b; }); const frames = []; const f = await window.PSL.trackImage(tr, c);
    for (let i = 0; i < 40; i++) frames.push({ vec: f.vec, hand: true, t: i * 0.04 });
    const a = performance.now(); let o; for (let i = 0; i < 20; i++) o = window.PSL.classifyFrames(frames); const cl = (performance.now() - a) / 20;
    return JSON.stringify({ prepareMs: Math.round(ready), frameMedianMs: Math.round(ms[12]), frameP90Ms: Math.round(ms[22]), firstMs: Math.round(ms[24]), firstAfterResetMs: afterReset, classifyMs: +cl.toFixed(1), outcome: o.status + " " + (o.reason || ""), heapMB: Math.round(performance.memory.usedJSHeapSize / 1e6) }); })()`));
  ws.close(); cleanup(); process.exit(0);
})().catch(e => { console.error(e); cleanup(); process.exit(1); });
