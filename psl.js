// psl.js
// PSL Everyday Signs mode: camera-sequence recognition for three
// Pakistan Sign Language signs — Help, Thirsty, Welcome.
//
// How it works, honestly:
// 1. MediaPipe Holistic (loaded only when this mode is first used)
//    tracks the visitor's body and hands while they perform a sign
//    for about 3.5 seconds. Only landmark numbers are kept — the
//    video itself is never stored or sent anywhere.
// 2. The recorded landmark sequence is normalised and compared with
//    the reference sequences in psl-templates.js using the DTW
//    matcher in psl-matcher.js. Close match -> the sign's meaning.
//    No close match -> "Uncertain". The app never guesses.
//
// This file also handles the ASL/PSL mode switch at the top of the
// page: switching modes stops the other mode's camera and clears
// its result, so nothing stale can be shown.

(function () {
  var RECORD_MS = 3600;       // how long one performance is recorded
  var SAMPLE_MS = 100;        // landmark sampling interval
  var MIN_ACTIVE_FRAMES = 8;  // fewer than this = no clear sign seen
  var COUNTDOWN = 3;          // "3, 2, 1" before a live recording starts
  var HOLISTIC_LOCAL = "vendor/holistic/";
  var HOLISTIC_CDN = "https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/";
  var holisticBase = HOLISTIC_LOCAL;
  var countdownTimer = null;
  function stageSet(state, opts) { if (window.PSLStage) { window.PSLStage.set(state, opts); } }
  // Camera problems: point the presenter at the sample clips (backup demo).
  function suggestBackup() {
    var g = document.getElementById("backupGroup");
    if (!g) { return; }
    g.classList.remove("attention"); void g.offsetWidth; g.classList.add("attention");
  }

  var statusText = document.getElementById("pslStatusText");
  var resultText = document.getElementById("pslResultText");
  var video = document.getElementById("pslVideo");
  var startBtn = document.getElementById("pslStartBtn");
  var switchBtn = document.getElementById("pslSwitchBtn");
  var recordBtn = document.getElementById("pslRecordBtn");
  var stopBtn = document.getElementById("pslStopBtn");
  var noVideoText = document.getElementById("pslNoVideoText");
  var pslMode = document.getElementById("pslMode");

  var stream = null;
  var facingMode = "user";
  var holistic = null;
  var holisticLoading = null;
  var trackerReady = null;  // promise: model files downloaded + warmed up
  var startingCamera = false;
  var preparing = false;    // loading the tracker before recording
  var recording = false;
  var processing = false;
  var sendBusy = false;
  var frames = [];        // { vec: [150 numbers], hand: true/false }
  var recordTimer = null;
  var sampleTimer = null;
  var session = 0;        // bumped on every stop/abort; stale callbacks check it
  var externalBusy = false; // set by psl-video.js while it records/processes a video
  var frameHook = null;     // psl-video.js: receives Holistic results for one video frame
  var listeners = { change: [], stop: [], result: [] };
  function emit(name, arg) {
    listeners[name].forEach(function (fn) { try { fn(arg); } catch (e) {} });
  }

  var modeAslBtnEl = document.getElementById("modeAslBtn");
  var modePslBtnEl = document.getElementById("modePslBtn");

  function setStatus(message) { statusText.textContent = message; }
  function setResult(message) { resultText.textContent = message; }

  function refreshControls() {
    var cameraOn = !!stream;
    var busy = startingCamera || preparing || recording || processing || externalBusy;
    startBtn.disabled = cameraOn || busy;
    switchBtn.disabled = !cameraOn || busy;
    recordBtn.disabled = !cameraOn || busy;
    stopBtn.disabled = !cameraOn || startingCamera || processing;
    // Do not allow switching modes in the middle of a recording.
    var lock = preparing || recording || processing || externalBusy;
    if (modeAslBtnEl) { modeAslBtnEl.disabled = lock; }
    if (modePslBtnEl) { modePslBtnEl.disabled = lock; }
    emit("change");
  }

  // --- MediaPipe Holistic loading (only on first use of PSL mode) ---

  function loadHolisticLibrary() {
    if (typeof Holistic !== "undefined") { return Promise.resolve(); }
    if (holisticLoading) { return holisticLoading; }
    holisticLoading = new Promise(function (resolve, reject) {
      // The tracker files ship with the app (vendor/holistic), so this
      // works offline. The CDN copy is only a fallback.
      function add(src, onFail) {
        var script = document.createElement("script");
        script.src = src;
        script.onload = function () { resolve(); };
        script.onerror = function () { script.remove(); onFail(); };
        document.head.appendChild(script);
      }
      add(HOLISTIC_LOCAL + "holistic.js", function () {
        holisticBase = HOLISTIC_CDN;
        add(HOLISTIC_CDN + "holistic.js", function () {
          holisticLoading = null;
          var err = new Error("Holistic library failed to load (network).");
          err.kind = "network";
          reject(err);
        });
      });
    });
    return holisticLoading;
  }

  function getHolistic() {
    if (!holistic) {
      holistic = new Holistic({
        locateFile: function (file) {
          return holisticBase + file;
        }
      });
      holistic.setOptions({
        modelComplexity: 1,
        smoothLandmarks: true,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
      });
      holistic.onResults(handleHolisticResults);
    }
    return holistic;
  }

  // The other dictionary signs a performance is checked against (psl-matcher.js).
  // Without them nothing is recognised, so a failed download fails the tracker start.
  function loadGallery() {
    if (window.PSL_GALLERY) { return Promise.resolve(); }
    return fetch("data/psl-gallery.bin").then(function (r) {
      if (!r.ok) { throw new Error("gallery"); }
      return r.arrayBuffer();
    }).then(function (buf) { window.PSL_GALLERY = new Int8Array(buf); });
  }

  // FIX: the first holistic.send() downloads the model files (several MB)
  // and can take longer than the whole 3.6 s recording window, so the
  // first recording used to capture almost no frames ("No clear sign
  // seen"). We now download + warm up the tracker BEFORE the countdown.
  function prepareTracker() {
    if (trackerReady) { return trackerReady; }
    trackerReady = loadGallery().then(loadHolisticLibrary).then(function () {
      var tracker = getHolistic();
      var init = (typeof tracker.initialize === "function") ? tracker.initialize() : null;
      return Promise.resolve(init).then(function () {
        // One warm-up frame so the first real frame is fast.
        if (video.readyState >= 2) {
          sendBusy = true;
          return Promise.resolve(tracker.send({ image: video })).then(
            function () { sendBusy = false; },
            function () { sendBusy = false; });
        }
      }).then(function () { return tracker; });
    });
    trackerReady.catch(function () { trackerReady = null; }); // allow retry
    return trackerReady;
  }

  // --- Landmark handling (same layout + normalisation as the templates) ---

  // Build one normalised 150-number frame from a Holistic result.
  // Returns null when the body is not tracked well enough to use.
  function normaliseFrame(results) {
    var pose = results.poseLandmarks;
    if (!pose || pose.length < 33) { return null; }
    // Landmarks are fractions of the frame's own width and height, and the reference
    // signs were measured on 4:3 video. A frame of another shape (portrait phone, 16:9)
    // is brought to that shape first, or every sign would look stretched or squashed.
    var img = results.image;
    var ky = img && img.width && img.height ? (4 / 3) * img.height / img.width : 1;
    var cx = (pose[11].x + pose[12].x) / 2;
    var cy = (pose[11].y + pose[12].y) / 2 * ky;
    var dx = pose[11].x - pose[12].x;
    var dy = (pose[11].y - pose[12].y) * ky;
    var scale = Math.sqrt(dx * dx + dy * dy);
    if (scale < 0.02) { return null; }

    var left = results.leftHandLandmarks;
    var right = results.rightHandLandmarks;
    var vec = new Array(150);
    var i, p;
    for (i = 0; i < 33; i++) {
      vec[i * 2] = (pose[i].x - cx) / scale;
      vec[i * 2 + 1] = (pose[i].y * ky - cy) / scale;
    }
    for (i = 0; i < 21; i++) {
      p = left ? left[i] : pose[15];   // hand missing -> use its wrist
      vec[(33 + i) * 2] = (p.x - cx) / scale;
      vec[(33 + i) * 2 + 1] = (p.y * ky - cy) / scale;
    }
    for (i = 0; i < 21; i++) {
      p = right ? right[i] : pose[16];
      vec[(54 + i) * 2] = (p.x - cx) / scale;
      vec[(54 + i) * 2 + 1] = (p.y * ky - cy) / scale;
    }
    return { vec: vec, hand: !!(left || right) };
  }

  function handleHolisticResults(results) {
    sendBusy = false;
    if (frameHook) { var hook = frameHook; frameHook = null; hook(results); return; }
    if (!recording) { return; }
    var frame = normaliseFrame(results);
    if (frame) { frames.push(frame); }
  }

  // --- Camera ---

  function startCamera() {
    if (stream || startingCamera) { return; }  // FIX: no double camera on double tap
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus("Camera is not available here. The page must be opened over https:// (or localhost) in Chrome (Android) or Safari (iPhone). The sample clips below work without a camera.");
      suggestBackup();
      return;
    }
    startingCamera = true;
    refreshControls();
    setStatus("Starting camera… Please allow camera access if the browser asks.");
    var mySession = session;
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: facingMode, width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false
    }).then(function (mediaStream) {
      startingCamera = false;
      // User left PSL mode / stopped while the permission prompt was open.
      if (mySession !== session || pslMode.hidden) {
        mediaStream.getTracks().forEach(function (t) { t.stop(); });
        refreshControls();
        return;
      }
      stream = mediaStream;
      video.srcObject = mediaStream;
      video.hidden = false;
      noVideoText.hidden = true;
      var p = video.play();  // FIX: some browsers ignore autoplay
      if (p && typeof p.catch === "function") { p.catch(function () {}); }
      setStatus("Camera on. Frame your head, shoulders and hands like the example videos, then tap Record Sign.");
      if (window.DemoChecks) { window.DemoChecks.set("chkCamera", "ok", "Camera on"); }
      refreshControls();
      // Start downloading the tracker in the background now, so Record is quick.
      prepareTracker().catch(function () {});
    }).catch(function (error) {
      startingCamera = false;
      var name = error && error.name;
      if (name === "NotAllowedError") {
        setStatus("Camera permission was denied. Allow camera access for this site in the browser settings, then reload and try again.");
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        facingMode = "user";
        setStatus("That camera was not found on this device. Tap Start Camera to use the default camera.");
      } else if (name === "NotReadableError") {
        setStatus("The camera is being used by another app or tab. Close it, then try again.");
      } else {
        setStatus("Camera could not be started. Open this link directly in Chrome (Android) or Safari (iPhone) instead of inside another app.");
      }
      statusText.textContent += " Meanwhile, the sample clips below work without a camera.";
      suggestBackup();
      if (window.DemoChecks) { window.DemoChecks.set("chkCamera", "bad", "Camera: " + (name || "error")); }
      refreshControls();
    });
  }

  function clearTimers() {
    if (countdownTimer) { clearTimeout(countdownTimer); countdownTimer = null; }
    if (sampleTimer) { clearInterval(sampleTimer); sampleTimer = null; }
    if (recordTimer) { clearTimeout(recordTimer); recordTimer = null; }
  }

  // FIX: stopping the camera (Stop, mode switch, app goes to background)
  // now also cancels a recording that is in progress. Before, the timers
  // kept running on a dead camera and later showed a wrong result.
  function stopCamera() {
    session++;
    var wasBusy = preparing || recording;
    clearTimers();
    preparing = false;
    recording = false;
    frames = [];
    emit("stop");
    if (stream) {
      stream.getTracks().forEach(function (track) { track.stop(); });
      stream = null;
    }
    video.srcObject = null;
    video.hidden = true;
    noVideoText.hidden = false;
    stageSet("idle");
    refreshControls();
    return wasBusy;
  }
  window.pslStopCamera = stopCamera;

  // --- Recording + recognition ---

  function startRecording() {
    if (!stream || preparing || recording || processing) { return; }
    if (typeof isWebGLAvailable === "function" && !isWebGLAvailable()) {
      setResult("Recognition unavailable on this device.");
      setStatus("This device or browser could not provide the WebGL graphics the sign tracker needs. Try a different browser or device.");
      return;
    }
    var mySession = session;
    preparing = true;
    setResult("No sign processed yet.");
    setStatus("Loading the sign tracker… (first time only, a few seconds)");
    stageSet("loading", { label: "Loading sign tracker…" });
    refreshControls();

    prepareTracker().then(function (tracker) {
      if (mySession !== session) { return null; }
      // 3, 2, 1 so the signer is ready when recording starts.
      return new Promise(function (resolve) {
        var n = COUNTDOWN;
        (function step() {
          if (mySession !== session) { resolve(null); return; }
          if (n === 0) { resolve(tracker); return; }
          stageSet("countdown", { count: n, label: "Get ready" });
          setStatus("Get ready… " + n);
          n--;
          countdownTimer = setTimeout(step, 1000);
        })();
      });
    }).then(function (tracker) {
      if (!tracker || mySession !== session) { return; }   // camera was stopped meanwhile
      countdownTimer = null;
      preparing = false;
      frames = [];
      recording = true;
      sendBusy = false;
      refreshControls();
      var startedAt = Date.now();
      setStatus("Recording… perform ONE sign now, then let your hands come back down.");
      stageSet("recording", { label: "Sign now", durationMs: RECORD_MS });
      sampleTimer = setInterval(function () {
        if (mySession !== session) { clearTimers(); return; }
        if (!sendBusy && video.readyState >= 2) {
          sendBusy = true;
          try {
            var sent = tracker.send({ image: video });
            if (sent && typeof sent.catch === "function") {
              sent.catch(function () { sendBusy = false; });
            }
          } catch (e) {
            sendBusy = false;
          }
        }
        var left = Math.ceil((RECORD_MS - (Date.now() - startedAt)) / 1000);
        if (left > 0) {
          setStatus("Recording… perform ONE sign now. " + left + "…");
        }
      }, SAMPLE_MS);
      recordTimer = setTimeout(function () {
        if (mySession === session) { finishRecording(); }
      }, RECORD_MS);
    }).catch(function (error) {
      if (mySession !== session) { return; }
      preparing = false;
      recording = false;
      stageSet("idle");
      refreshControls();
      setResult("Recognition could not start.");
      suggestBackup();
      if (error && error.kind === "network") {
        setStatus("The sign-tracking library could not be downloaded. Check your internet connection and tap Record Sign to try again.");
      } else {
        setStatus("The sign tracker failed to start on this device. Try a different browser or device.");
      }
    });
  }

  function finishRecording() {
    recording = false;
    processing = true;
    clearTimers();
    refreshControls();
    setStatus("Checking your sign…");
    stageSet("idle");

    var outcome = classifyFrames(frames);
    if (outcome.status === "no-sign") {
      processing = false;
      refreshControls();
      setResult("No clear sign seen.");
      setStatus("No clear hand movement was seen (" + frames.length + " frames tracked). Make sure your head, shoulders and both hands are in the picture, in good light, and try again.");
      emit("result", outcome);
      return;
    }
    processing = false;
    refreshControls();

    if (outcome.status === "detected") {
      var info = window.PSL_TEMPLATES[outcome.sign];
      setResult("PSL sign: " + info.english + " (" + info.urdu + ")");
      setStatus("Sign recognised and read aloud. Tap Record Sign to try another.");
    } else if (outcome.reason === "other-sign") {
      setResult("Uncertain — that looked like a different sign.");
      setStatus("That movement matched a different Pakistan Sign Language sign more closely. This demo only knows Help, Thirsty and Welcome — try one of those.");
    } else if (outcome.reason === "incomplete") {
      setResult("Uncertain — the sign looked unfinished.");
      setStatus("Perform the whole movement, and let your hands come back down at the end before the recording finishes.");
    } else {
      setResult("Uncertain.");
      setStatus("That movement did not clearly match Help, Thirsty or Welcome. Watch an example video, copy it closely, and try again.");
    }
    emit("result", outcome);
  }

  // Classify one performance: frames = [{ vec, hand }].
  // Returns { status: "no-sign" } when too few hand frames were seen,
  // otherwise the pslClassify outcome.
  function classifyFrames(frames) {
    var first = -1, last = -1;
    for (var i = 0; i < frames.length; i++) {
      if (frames[i].hand) { if (first < 0) { first = i; } last = i; }
    }
    if (first < 0 || (last - first + 1) < MIN_ACTIVE_FRAMES) {
      return { status: "no-sign" };
    }
    var lo = Math.max(0, first - 1);
    var hi = Math.min(frames.length - 1, last + 1);
    var active = [];
    for (var j = lo; j <= hi; j++) { active.push(frames[j].vec); }

    // Resample to 28 frames by linear interpolation.
    var seq = [];
    for (var k = 0; k < 28; k++) {
      var pos = k * (active.length - 1) / 27;
      var a = Math.floor(pos);
      var b = Math.min(a + 1, active.length - 1);
      var t = pos - a;
      var row = new Array(150);
      for (var d = 0; d < 150; d++) {
        row[d] = active[a][d] + (active[b][d] - active[a][d]) * t;
      }
      seq.push(row);
    }
    try {
      return pslClassify(seq, window.PSL_TEMPLATES, window.PSL_GALLERY);
    } catch (e) {
      return { status: "uncertain", reason: "error" };
    }
  }

  // Send one image (video element or canvas) to the tracker and resolve
  // with its normalised frame ({ vec, hand }) or null.
  function trackImage(tracker, image) {
    return new Promise(function (resolve) {
      var done = false;
      frameHook = function (results) {
        if (done) { return; }
        done = true;
        var f = normaliseFrame(results);
        // Raw points (0..1 image coordinates), so the page can draw them.
        var points = { pose: results.poseLandmarks || null, left: results.leftHandLandmarks || null, right: results.rightHandLandmarks || null };
        resolve(f ? Object.assign(f, { points: points }) : { none: true, points: points });
      };
      sendBusy = true;
      Promise.resolve().then(function () { return tracker.send({ image: image }); })
        .then(function () {
          // send() resolves after onResults; if no results came, give up on this frame.
          if (!done) { done = true; frameHook = null; resolve(null); }
        }, function () {
          sendBusy = false;
          if (!done) { done = true; frameHook = null; resolve(null); }
        });
    });
  }

  // Small API for psl-video.js (record + process a whole video).
  window.PSL = {
    getStream: function () { return stream; },
    isCameraBusy: function () { return startingCamera || preparing || recording || processing; },
    setExternalBusy: function (flag) { externalBusy = !!flag; refreshControls(); },
    prepareTracker: prepareTracker,
    trackImage: trackImage,
    classifyFrames: classifyFrames,
    minActiveFrames: MIN_ACTIVE_FRAMES,
    on: function (name, fn) { listeners[name].push(fn); }
  };

  // --- Buttons ---

  startBtn.addEventListener("click", startCamera);
  stopBtn.addEventListener("click", function () {
    var cancelled = stopCamera();
    if (cancelled) { setResult("Recording cancelled."); }
    setStatus("Camera off. Tap Start Camera, or run a sample clip.");
  });
  switchBtn.addEventListener("click", function () {
    facingMode = (facingMode === "user") ? "environment" : "user";
    stopCamera();
    setStatus("Switching camera…");
    startCamera();
  });
  recordBtn.addEventListener("click", startRecording);

  document.addEventListener("visibilitychange", function () {
    if (document.hidden && (stream || startingCamera)) {
      var cancelled = stopCamera();
      if (cancelled) { setResult("Recording cancelled."); }
      setStatus("Camera stopped because the page went to the background. Tap Start Camera when you are ready.");
    }
  });

  refreshControls();

  // --- Mode switch (ASL letters / PSL signs) ---

  var modeAslBtn = modeAslBtnEl;
  var modePslBtn = modePslBtnEl;
  var aslMode = document.getElementById("aslMode");

  function setMode(usePsl) {
    aslMode.hidden = usePsl;
    pslMode.hidden = !usePsl;
    modeAslBtn.classList.toggle("mode-active", !usePsl);
    modePslBtn.classList.toggle("mode-active", usePsl);
    modeAslBtn.setAttribute("aria-pressed", String(!usePsl));
    modePslBtn.setAttribute("aria-pressed", String(usePsl));
    if (usePsl) {
      // Clear the ASL side properly: its Reset button clears its
      // image, result and camera in one go.
      var resetBtn = document.getElementById("resetBtn");
      var stopAslBtn = document.getElementById("stopCameraBtn");
      if (resetBtn && !resetBtn.disabled) { resetBtn.click(); }
      else if (stopAslBtn && !stopAslBtn.disabled) { stopAslBtn.click(); }
    } else {
      stopCamera();
      if (window.Speech) { window.Speech.stop(); }   // the reply box is hidden now: close the microphone
      if (window.PSLVideo && window.PSLVideo.reset) { window.PSLVideo.reset(); }
      setResult("No sign processed yet.");
      setStatus("Tap Start Camera, then Record Sign while you perform one sign.");
    }
  }
  modeAslBtn.addEventListener("click", function () { setMode(false); });
  modePslBtn.addEventListener("click", function () { setMode(true); });
})();
