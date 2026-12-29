// character.js
// Player for the signing character (PSL mode, Conversation panel).
//  - conversation.js calls Character.play(expression) for an exact match or a
//    choice the hearing person clicked, and Character.clear() when a message has
//    no PSL expression. A message that matched nothing is never animated.
//  - The first playback loads Three.js and the mannequin (character-three.js,
//    0.8 MB) and the sign files of that expression; nothing 3D loads before.
//  - Motion comes from sign-motion.js: the recorded signs of the expression, one
//    after another, joined by blends. The clock is wall time, so a slow device
//    drops frames instead of slowing the signs down.
//  - Frames are drawn only while playing; a paused or finished character costs nothing.
//  - Every animation is a development prototype until a Deaf PSL signer reviews
//    it, and the panel always says so. The face does not move: questions and
//    negation are named in text, not signed.
//  - If WebGL, Three.js or a sign file is missing, the message stays as text and
//    the panel says why. A partial expression is never played (dropping NOT
//    would reverse the meaning). If the 3D picture is lost while in use, playback
//    stops and the panel says so.

(function () {
  function el(id) { return document.getElementById(id); }
  var panel = el("charPanel"), stage = el("charStage"), canvas = el("charCanvas"), nowText = el("charNow"), progress = el("charProgress");
  var replayBtn = el("charReplayBtn"), pauseBtn = el("charPauseBtn"), speedSel = el("charSpeed"), fullBtn = el("charFullBtn");
  var FACE = {
    question: "Question: in PSL a question is shown on the face. This character's face does not move, so the question is not signed.",
    negation: "Negative: the NOT sign is shown. The head and face part of a negative is not signed by this character."
  };
  var signFiles = {};          // sign id -> parsed file
  var mannequin = null, mannequinLoading = null;
  var expression = null, timeline = null, pose = new Float32Array(225);
  var status = "idle";         // idle | loading | playing | paused | ended | error
  var error = null;            // null | "webgl" | "three" | "sign:<id>"
  var t = 0, last = 0, raf = 0, token = 0, renders = 0;
  var lost = false;            // the WebGL context is gone: the canvas is blank until the browser gives it back

  function loadSign(id) {
    if (signFiles[id]) { return Promise.resolve(signFiles[id]); }
    return fetch("data/signs/" + id + ".json").then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.frames || !d.frames.length || d.frames[0].length !== 225) { throw new Error("bad sign file"); }
      signFiles[id] = d;
      return d;
    }).catch(function () { throw "sign:" + id; });
  }
  function loadMannequin() {
    mannequinLoading = mannequinLoading || import("./character-three.js").then(function (m) {
      try { mannequin = m.createMannequin(canvas); } catch (e) { throw "webgl"; }
    }, function () { mannequinLoading = null; throw "three"; });   // a failed download can be tried again
    return mannequinLoading;
  }

  // Index of the sign being shown: the blend before a sign already counts as that sign.
  function signIndex() {
    var frame = t * timeline.fps, i = 0;
    while (i < timeline.marks.length - 1 && frame > timeline.marks[i].to) { i++; }
    return i;
  }
  function draw() {
    mannequin.setPose(window.SignMotion.sampleAt(timeline, t, pose));
    mannequin.render();
    renders++;
    progress.value = t / timeline.duration;
  }
  // Neutral pose: shown when there is nothing to sign, so old signing is not read as the new message.
  function rest() {
    var f = window.SignMotion.restFrame();
    mannequin.fit([f]);
    mannequin.setPose(f);
    mannequin.render();
    progress.value = 0;
  }
  function show(text) {
    if (!text && timeline) {
      var i = signIndex();
      text = lost ? "The 3D picture was lost, so nothing is signed. Read the text."
        : status === "ended" ? "Finished. Press Replay to watch again."
        : "Sign " + (i + 1) + " of " + timeline.marks.length + ": " + timeline.marks[i].id.toUpperCase() + (status === "paused" ? " (paused)" : "");
    }
    if (nowText.textContent !== text) { nowText.textContent = text || ""; }
    replayBtn.disabled = !timeline;
    pauseBtn.disabled = status !== "playing" && status !== "paused";
    pauseBtn.textContent = status === "paused" ? "Resume" : "Pause";
  }
  function stop(newStatus) {
    if (raf) { cancelAnimationFrame(raf); raf = 0; }
    status = newStatus;
  }
  function tick(now) {
    raf = 0;
    // At most 0.25 s per frame: after a hidden tab or a stall the signs continue, they do not jump ahead.
    t += Math.max(0, Math.min(now - last, 250)) / 1000 * Number(speedSel.value);
    last = now;
    if (t >= timeline.duration) { t = timeline.duration; status = "ended"; }
    draw();
    show();
    if (status === "playing") { raf = requestAnimationFrame(tick); }
  }
  function start(from) {
    stop(lost ? "paused" : "playing");
    t = from;
    last = performance.now();
    show();
    if (!lost) { raf = requestAnimationFrame(tick); }
  }
  // Shows one moment, paused (also the hook the tests use).
  function seek(seconds) {
    if (!timeline) { return; }
    stop("paused");
    t = Math.max(0, Math.min(timeline.duration, seconds));
    draw();
    show();
  }

  // e: an entry of data/expressions.json. auto: started by a new message, not by a press on a play button.
  function play(e, auto) {
    var mine = ++token;
    stop("loading");
    expression = e; timeline = null; error = null;
    panel.hidden = false;
    stage.hidden = false;
    el("charEn").textContent = e.en;
    el("charUr").textContent = e.ur;
    el("charFace").textContent = FACE[e.nonmanual] || "";
    show("Loading the signing character\u2026");
    panel.scrollIntoView({ block: "nearest" });
    return Promise.all([loadMannequin()].concat(e.signs.map(loadSign))).then(function (loaded) {
      if (mine !== token) { return; }       // a newer message took over
      timeline = window.SignMotion.buildTimeline(loaded.slice(1));
      mannequin.fit(timeline.frames);
      if (auto && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        seek(0);
        show("Motion is reduced on this device. Press Replay to watch the signs.");
      } else { start(0); }
    }).catch(function (why) {
      if (mine !== token) { return; }
      stop("error");
      error = typeof why === "string" ? why : "three";
      if (mannequin) { rest(); } else { stage.hidden = true; }
      show(error === "webgl" ? "This device cannot draw the 3D character. Read the text instead."
        : error === "three" ? "The signing character could not be loaded. Read the text, or press Play signs to try again."
        : "The sign " + error.slice(5).toUpperCase() + " could not be loaded, so nothing is signed. Read the text, or press Play signs to try again.");
    });
  }
  // hide: the conversation was cleared. Otherwise the last message has no PSL expression.
  function clear(hide) {
    token++;
    stop("idle");
    expression = null; timeline = null; error = null;
    if (hide) { panel.hidden = true; }
    if (panel.hidden) { return; }
    el("charEn").textContent = ""; el("charUr").textContent = ""; el("charFace").textContent = "";
    if (mannequin) { rest(); } else { stage.hidden = true; }      // still loading: no empty stage
    show("No PSL expression for the last message. Read the text.");
  }
  // A lost WebGL context blanks the canvas: playback stops and the panel says so, instead of
  // naming signs that nobody saw. Three.js keeps the context restorable; when it is back the
  // parts are placed for the present moment and character-three.js renders them.
  canvas.addEventListener("webglcontextlost", function () {
    lost = true;
    if (timeline) { if (status === "playing") { stop("paused"); } show(); }
  });
  canvas.addEventListener("webglcontextrestored", function () {
    lost = false;
    if (timeline) { draw(); show(); }
  });

  replayBtn.addEventListener("click", function () { if (timeline) { start(0); } });
  pauseBtn.addEventListener("click", function () {
    if (status === "playing") { stop("paused"); show(); } else if (status === "paused") { start(t); }
  });
  if (!panel.requestFullscreen) { fullBtn.hidden = true; }
  fullBtn.addEventListener("click", function () {
    if (document.fullscreenElement === panel) { document.exitFullscreen(); } else { panel.requestFullscreen().catch(function () {}); }
  });
  document.addEventListener("fullscreenchange", function () {
    fullBtn.textContent = document.fullscreenElement === panel ? "Exit full screen" : "Full screen";
  });

  window.Character = {
    play: play, clear: clear, seek: seek,
    state: function () {
      var i = timeline ? signIndex() : -1;
      return { status: status, error: error, expressionId: expression && expression.id, signIndex: i, signId: timeline ? timeline.marks[i].id : null,
        signCount: timeline ? timeline.marks.length : 0, t: t, duration: timeline ? timeline.duration : 0, speed: Number(speedSel.value), renders: renders };
    }
  };
})();
