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
//    it, and the panel always says so.
//  - The recordings hold no face data. The eyebrows and head move by rules written
//    here (setCue), from the expression's "nonmanual" field. They are a developer's
//    rules, not recorded and not reviewed, and the panel says so too.
//  - If WebGL, Three.js or a sign file is missing, the message stays as text and
//    the panel says why. A partial expression is never played (dropping NOT
//    would reverse the meaning). If the 3D picture is lost while in use, playback
//    stops and the panel says so.

(function () {
  function el(id) { return document.getElementById(id); }
  var panel = el("charPanel"), stage = el("charStage"), canvas = el("charCanvas"), nowText = el("charNow"), progress = el("charProgress");
  var replayBtn = el("charReplayBtn"), pauseBtn = el("charPauseBtn"), speedSel = el("charSpeed"), fullBtn = el("charFullBtn");
  var FACE = {
    question: "Question: the raised eyebrows and the forward head tilt are a rule written by a developer. They are not taken from the recording and have not been reviewed by a Deaf PSL signer.",
    negation: "Negative: the head shake is a rule written by a developer. It is not taken from the recording and has not been reviewed by a Deaf PSL signer."
  };
  var signFiles = {};          // sign id -> parsed file
  var mannequin = null, mannequinLoading = null;
  var expression = null, timeline = null, pose = new Float32Array(225);
  var status = "idle";         // idle | loading | playing | paused | ended | error
  var error = null;            // null | "webgl" | "three" | "sign:<id>"
  var t = 0, last = 0, raf = 0, token = 0, renders = 0;
  var lost = false;            // the WebGL context is gone: the canvas is blank until the browser gives it back
  var cue = { question: 0, shake: 0, blink: 0 };   // face and head as last drawn; all 0 = neutral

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
  // 0 up to a, 1 from b on, eased in between.
  function ramp(x, a, b) { var u = x <= a ? 0 : x >= b ? 1 : (x - a) / (b - a); return u * u * (3 - 2 * u); }
  // One smooth rise and fall between a and b, 0 outside.
  function bump(x, a, b) { return x > a && x < b ? Math.sin(Math.PI * (x - a) / (b - a)) : 0; }
  // Face and head at the time t. Rules written by a developer: not in the recordings and
  // not reviewed by a Deaf PSL signer. They depend on t only, so pause, seek, replay and
  // speed need nothing extra.
  //  - question: eyebrows up and head tilted forward from the first sign until the hands of
  //    the last one go down, at 60% until the last sign and in full on it;
  //  - negation: a head shake while the hands are up for the sign NOT, or for all the signs
  //    when there is no NOT;
  //  - one blink as the hands go back to rest, never while one of the two cues shows.
  // "The hands are up" is on..off of a sign's mark: without the raise from rest and the lowering.
  function setCue() {
    var m = timeline.marks, fps = timeline.fps, first = m[0].from / fps, lastFrom = m[m.length - 1].from / fps, end = m[m.length - 1].off / fps, a = m[0].on / fps, b = end, i;
    cue.question = cue.shake = 0;
    if (expression.nonmanual === "question") {
      cue.question = ramp(t, Math.max(0, first - 0.3), first) * (0.6 + 0.4 * ramp(t, lastFrom - 0.2, lastFrom + 0.2)) * (1 - ramp(t, end, Math.min(end + 0.4, timeline.duration)));
    } else if (expression.nonmanual === "negation") {
      for (i = 0; i < m.length; i++) { if (m[i].id === "not") { a = m[i].on / fps; b = m[i].off / fps; } }
      // About 1.5 shakes a second, in whole shakes, so the head starts and ends facing forward.
      cue.shake = bump(t, a, b) * Math.sin(2 * Math.PI * Math.max(1, Math.round((b - a) * 1.5)) * (t - a) / (b - a));
    }
    cue.blink = cue.question || cue.shake ? 0 : bump(t, end, Math.min(end + 0.2, timeline.duration));
  }
  function draw() {
    setCue();
    mannequin.setPose(window.SignMotion.sampleAt(timeline, t, pose), cue);
    mannequin.render();
    renders++;
    progress.value = t / timeline.duration;
  }
  // Neutral pose: shown when there is nothing to sign, so old signing is not read as the new message.
  function rest() {
    var f = window.SignMotion.restFrame();
    cue.question = cue.shake = cue.blink = 0;
    mannequin.fit([f]);
    mannequin.setPose(f, cue);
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
        signCount: timeline ? timeline.marks.length : 0, t: t, duration: timeline ? timeline.duration : 0, speed: Number(speedSel.value), renders: renders,
        cue: { question: cue.question, shake: cue.shake, blink: cue.blink }, face: mannequin && mannequin.face() };
    }
  };
})();
