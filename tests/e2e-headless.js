// Headless-Chrome end-to-end smoke test over CDP. node e2e.js
const { spawn } = require("child_process");
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const URL_ = "http://127.0.0.1:8000/";
const prof = process.env.TEMP + "/psl-e2e-profile";
const chrome = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9333", "--no-first-run", "--no-default-browser-check",
  "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--autoplay-policy=no-user-gesture-required",
  "--mute-audio", "--window-size=1280,900", "--user-data-dir=" + prof, "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let targets;
  for (let i = 0; i < 40; i++) { try { targets = await (await fetch("http://127.0.0.1:9333/json")).json(); break; } catch { await sleep(250); } }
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
  for (const key of ["help", "thirst", "welcome"]) {
    await ev("window.__pslLastOutcomes = undefined; document.querySelector('[data-sample=\"" + key + "\"]').click(); 1");
    const s = Date.now(); let out;
    for (let i = 0; i < 360; i++) { out = await ev("window.__pslLastOutcomes ? JSON.stringify(window.__pslLastOutcomes.map(o=>({status:o.status,sign:o.sign,reason:o.reason,score:+o.score.toFixed(3),window:o.window}))) : null"); if (out) break; await sleep(500); }
    console.log(`sample ${key}: ${(Date.now() - s)} ms ->`, out, "| answer:", await ev("document.getElementById('pslAnswerEn').textContent"), "/", await ev("document.getElementById('pslAnswerUr').textContent"));
    console.log("   progress:", await ev("document.getElementById('pslProgressText').textContent"));
  }
  console.log("mem (MB):", await ev("performance.memory ? Math.round(performance.memory.usedJSHeapSize/1048576) : 'n/a'"));
  console.log("--- http errors ---"); bad.forEach(b => console.log(b)); if (!bad.length) console.log("(none)");
  console.log("--- console ---"); logs.slice(0, 40).forEach(l => console.log(l)); if (!logs.length) console.log("(none)");
  ws.close(); chrome.kill();
  process.exit(0);
})().catch(e => { console.error(e); chrome.kill(); process.exit(1); });
