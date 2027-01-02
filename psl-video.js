// psl-video.js
// PSL mode extras:
//  1. Record Video  - records the camera into a short video clip, kept in
//                     this page's memory only (never uploaded or saved).
//                     A video file can be uploaded instead.
//  2. Process Video - plays the clip and checks it frame by frame (25 frames
//                     per second of video) with the same
//                     MediaPipe Holistic tracker and DTW matcher used by
//                     Record Sign. Each separate performance in the clip
//                     (hands up, sign, hands down) is matched on its own,
//                     so a clip can hold more than one sign.
//  3. The answer is written in English and Urdu, and voice.js reads it
//     aloud in Urdu or English (Speak Answer button).
// It uses the small window.PSL API exported by psl.js.

(function () {
  var MAX_RECORD_MS = 20000;            // recordings stop by themselves after 20 s
  var MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
  var MAX_VIDEO_SECONDS = 60;            // longer uploads are refused (processing is ~real time or slower)
  var SAMPLE_STEP = 0.04;               // seconds of video between analysed frames (25 per second)
  var GAP_SECONDS = 0.5;                // hands lost for longer than this = next sign
  var MIN_SEGMENT_SECONDS = 0.5;        // shorter hand movements are ignored
  var CLOSEST_MAX = 0.55;               // the matcher's own distance limit (PSL_THRESHOLD)
  var PROCESS_WIDTH = 640;              // frames are scaled down to this width

  // Hindi-script spelling of the same spoken words, used only when a
  // device has no Urdu voice but has a Hindi one (they sound the same).
  var HINDI = { help: "मदद", thirst: "प्यास", thirsty: "प्यास", welcome: "ख़ुश आमदीद" };

  var TEXT = {
    noSign: {
      en: "No clear sign was seen in the video.",
      ur: "ویڈیو میں کوئی واضح اشارہ نظر نہیں آیا۔",
      hi: "वीडियो में कोई वाज़ेह इशारा नज़र नहीं आया।"
    },
    uncertain: {
      en: "Uncertain. The video did not clearly show Help, Thirsty or Welcome.",
      ur: "واضح نہیں۔ ویڈیو میں مدد، پیاس یا خوش آمدید کا واضح اشارہ نہیں ملا۔",
      hi: "वाज़ेह नहीं। वीडियो में मदद, प्यास या ख़ुश आमदीद का वाज़ेह इशारा नहीं मिला।"
    },
    unclearWord: { en: "(unclear sign)", ur: "(غیر واضح اشارہ)", hi: "(ग़ैर वाज़ेह इशारा)" }
  };

  var statusText = document.getElementById("pslStatusText");
  var recordBtn = document.getElementById("pslVideoRecordBtn");
  var processBtn = document.getElementById("pslVideoProcessBtn");
  var clearBtn = document.getElementById("pslVideoClearBtn");
  var upload = document.getElementById("pslVideoUpload");
  var area = document.getElementById("pslRecordedArea");
  var player = document.getElementById("pslRecordedVideo");
  var frameView = document.getElementById("pslFrameView");
  var progressText = document.getElementById("pslProgressText");
  var voice = window.createVoiceAnswer({ en: "pslAnswerEn", ur: "pslAnswerUr", speak: "pslSpeakBtn",
    langUr: "pslVoiceUr", langEn: "pslVoiceEn", note: "pslVoiceNote" });

  var recorder = null;
  var chunks = [];
  var recordStartedAt = 0;
  var recordTimer = null;
  var tickTimer = null;
  var videoUrl = null;
  var knownDuration = 0;        // seconds; MediaRecorder clips often report Infinity
  var loadingVideo = false;
  var processing = false;
  var runId = 0;
  var canvas = document.createElement("canvas");

  function setStatus(message) { statusText.textContent = message; }
  function setProgress(message) { progressText.textContent = message; }

  function refresh() {
    var api = window.PSL;
    var cameraOn = !!(api && api.getStream());
    var cameraBusy = api ? api.isCameraBusy() : false;
    var isRecording = !!recorder;
    var hasVideo = !!videoUrl;

    recordBtn.textContent = isRecording ? "⏹ Stop Recording" : "⏺ Record Video";
    recordBtn.classList.toggle("rec-on", isRecording);
    recordBtn.disabled = isRecording ? false : (!cameraOn || cameraBusy || processing || loadingVideo);
    processBtn.disabled = !hasVideo || isRecording || processing || loadingVideo || cameraBusy;
    clearBtn.disabled = !hasVideo || isRecording;
    clearBtn.textContent = processing ? "Cancel" : "Clear Video";
    upload.disabled = isRecording || processing || loadingVideo;
    var busyAll = isRecording || processing || loadingVideo || cameraBusy;
    Array.prototype.forEach.call(document.querySelectorAll(".sample-btn"), function (b) { b.disabled = busyAll; });
  }

  // --- Answer + voice ---

  // speakIt: read the answer aloud right away (Urdu by default).
  var answerCard = document.getElementById("pslAnswerCard");
  function setAnswer(a, speakIt) {
    answerCard.setAttribute("data-sample", a && a.sampleLabel ? "1" : "0");
    voice.setAnswer(a);
    if (a && speakIt) { voice.speakNow(); }
    // A final answer is also one turn of the conversation (conversation.js).
    if (a && speakIt && window.Conversation) { window.Conversation.addSign(a, sampleKey ? "sample" : "camera"); }
  }
  function stageSet(state, opts) { if (window.PSLStage) { window.PSLStage.set(state, opts); } }
  function stageProgress(pct) { if (window.PSLStage && window.PSLStage.progress) { window.PSLStage.progress(pct); } }
  var sampleKey = null;   // set while a bundled sample clip is being run

  function signWords(key) {
    var info = (window.PSL_TEMPLATES || {})[key] || {};
    return {
      en: info.english || key,
      ur: info.urdu || key,
      hi: HINDI[key] || HINDI[(info.english || "").toLowerCase()] || info.english || key
    };
  }

  // The closest supported sign of an uncertain outcome, if it is at
  // least roughly similar (score below CLOSEST_MAX); otherwise null.
  // Never when a different dictionary sign was as close: naming a supported
  // sign then would be a guess.
  function closestSign(o) {
    if (!o || !o.scores || o.reason === "other-sign") { return null; }
    var best = null;
    Object.keys(o.scores).forEach(function (k) {
      if (best === null || o.scores[k] < o.scores[best]) { best = k; }
    });
    return (best !== null && o.scores[best] < CLOSEST_MAX) ? best : null;
  }

  function closestAnswer(key) {
    var w = signWords(key);
    return {
      en: "Closest match: " + w.en + " (not fully sure)",
      ur: "قریب ترین اشارہ: " + w.ur + " (پوری طرح یقینی نہیں)",
      hi: "क़रीब-तरीन इशारा: " + w.hi + " (पूरी तरह यक़ीनी नहीं)",
      closest: true
    };
  }

  // Build the answer from a list of per-sign outcomes. A clear match is
  // shown as the sign; an unclear one as its closest sign, marked as
  // not fully sure; nothing similar at all as "Uncertain".
  function answerFromOutcomes(outcomes) {
    if (!outcomes.length) { return TEXT.noSign; }
    var anyDetected = outcomes.some(function (o) { return o.status === "detected"; });
    if (!anyDetected) {
      var bestO = null, bestKey = null;
      outcomes.forEach(function (o) {
        var k = closestSign(o);
        if (k && (!bestO || o.scores[k] < bestO.scores[bestKey])) { bestO = o; bestKey = k; }
      });
      return bestKey ? closestAnswer(bestKey) : TEXT.uncertain;
    }
    var en = [], ur = [], hi = [];
    outcomes.forEach(function (o) {
      var k = o.status === "detected" ? o.sign : closestSign(o);
      var w = k ? signWords(k) : TEXT.unclearWord;
      var mark = (o.status === "detected" || !k) ? "" : " (?)";
      en.push(w.en + mark); ur.push(w.ur + mark); hi.push(w.hi + mark);
    });
    return { en: en.join(", "), ur: ur.join("، "), hi: hi.join(", ") };
  }

  // --- Video source (recorded or uploaded) ---

  function clearVideo() {
    runId++;
    if (videoUrl) { if (videoUrl.indexOf("blob:") === 0) { URL.revokeObjectURL(videoUrl); } videoUrl = null; }
    frameView.hidden = true;
    player.hidden = false;
    player.loop = false;
    stageSet("idle");
    player.pause();
    player.removeAttribute("src");
    player.load();
    area.hidden = true;
    knownDuration = 0;
    setProgress("");
    refresh();
  }

  // source: a Blob (recorded / uploaded) or a URL string (bundled sample clip).
  function useVideo(source, durationSec, message, onReady) {
    clearVideo();
    sampleKey = null;
    videoUrl = typeof source === "string" ? source : URL.createObjectURL(source);
    knownDuration = durationSec || 0;
    loadingVideo = true;
    refresh();
    var myRun = runId;
    player.controls = true;
    player.muted = true;
    player.onloadeddata = function () {
      if (myRun !== runId) { return; }
      loadingVideo = false;
      player.onloadeddata = player.onerror = null;
      if (!knownDuration && isFinite(player.duration)) { knownDuration = player.duration; }
      // shortcut: files that report an Infinity duration (some WebM) skip this check; add a probe if long uploads appear
      if (knownDuration > MAX_VIDEO_SECONDS) {
        clearVideo();
        setStatus("That video is " + Math.round(knownDuration) + " s long. Please use a video of at most " + MAX_VIDEO_SECONDS + " s.");
        return;
      }
      area.hidden = false;
      setStatus(message);
      setProgress("");
      refresh();
      if (onReady) { onReady(); }
    };
    player.onerror = function () {
      if (myRun !== runId) { return; }
      loadingVideo = false;
      player.onloadeddata = player.onerror = null;
      clearVideo();
      setStatus("That video could not be opened in this browser. Try an MP4 or WebM video, or record one with Record Video.");
    };
    player.src = videoUrl;
    player.load();
  }

  upload.addEventListener("change", function () {
    var file = upload.files[0];
    upload.value = "";
    if (!file) { return; }
    if (file.type && file.type.indexOf("video/") !== 0) {
      setStatus("That file is not a video. Please choose an MP4 or WebM video.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setStatus("That video is very large (over 100 MB). Please choose a shorter video.");
      return;
    }
    setAnswer(null);
    useVideo(file, 0, "Video loaded. Tap Process Video to check it frame by frame.");
  });

  // --- Recording ---

  function pickMimeType() {
    var types = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4;codecs=avc1", "video/mp4"];
    if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) { return ""; }
    for (var i = 0; i < types.length; i++) {
      if (MediaRecorder.isTypeSupported(types[i])) { return types[i]; }
    }
    return "";
  }

  function startRecording() {
    var stream = window.PSL && window.PSL.getStream();
    if (!stream || recorder || processing) { return; }
    if (typeof MediaRecorder === "undefined") {
      setStatus("This browser cannot record video. Use Record Sign instead, or upload a video.");
      return;
    }
    var mime = pickMimeType();
    try {
      recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    } catch (e) {
      recorder = null;
      setStatus("Video recording could not start in this browser. Use Record Sign instead, or upload a video.");
      return;
    }
    clearVideo();
    setAnswer(null);
    chunks = [];
    var rec = recorder;
    rec.ondataavailable = function (e) { if (e.data && e.data.size) { chunks.push(e.data); } };
    rec.onstop = function () {
      var ms = Date.now() - recordStartedAt;
      clearRecordTimers();
      recorder = null;
      stageSet("idle");
      window.PSL.setExternalBusy(false);
      var blob = new Blob(chunks, { type: rec.mimeType || mime || "video/webm" });
      chunks = [];
      if (!blob.size) {
        setStatus("Nothing was recorded. Tap Record Video and try again.");
        refresh();
        return;
      }
      useVideo(blob, ms / 1000, "Video recorded (" + (ms / 1000).toFixed(1) + " s). Tap Process Video to check it frame by frame.");
    };
    recordStartedAt = Date.now();
    rec.start(250);
    window.PSL.setExternalBusy(true);
    stageSet("recording", { label: "Recording video", durationMs: MAX_RECORD_MS });
    setStatus("● Recording video… perform your sign(s). Between two signs, lower your hands fully for a second. Tap Stop Recording when done.");
    tickTimer = setInterval(function () {
      var left = Math.ceil((MAX_RECORD_MS - (Date.now() - recordStartedAt)) / 1000);
      setStatus("● Recording video… " + left + " s left (max 20 s). Between two signs, lower your hands fully for a second. Tap Stop Recording when done.");
    }, 500);
    recordTimer = setTimeout(stopRecording, MAX_RECORD_MS);
    // Prepare the tracker meanwhile, so Process Video starts quickly.
    window.PSL.prepareTracker().catch(function () {});
    refresh();
  }

  function clearRecordTimers() {
    if (recordTimer) { clearTimeout(recordTimer); recordTimer = null; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
  }

  function stopRecording() {
    clearRecordTimers();
    if (recorder && recorder.state !== "inactive") {
      try { recorder.stop(); } catch (e) { recorder = null; window.PSL.setExternalBusy(false); refresh(); }
    }
  }

  recordBtn.addEventListener("click", function () {
    if (recorder) { stopRecording(); } else { startRecording(); }
  });

  // --- Frame-by-frame processing ---

  // Plays the video and calls onSample(time) roughly every SAMPLE_STEP
  // seconds of video. The video is paused while each frame is analysed,
  // so every sampled frame is checked, however slow the device is.
  // (Plays instead of seeking: recorded WebM clips often cannot seek.)
  function walkFrames(video, myRun, onSample) {
    return new Promise(function (resolve) {
      var next = 0;
      var finished = false;
      var stalled = false;   // the tracker stopped answering: the result covers only part of the video
      var lastProgressAt = Date.now();
      var watchdog = setInterval(function () {
        if (Date.now() - lastProgressAt > 8000) { stalled = true; finish(); }
      }, 1000);
      function finish() {
        if (finished) { return; }
        finished = true;
        clearInterval(watchdog);
        video.onended = video.onemptied = null;
        video.pause();
        resolve({ stalled: stalled });
      }
      function handle(t) {
        if (finished) { return; }
        if (myRun !== runId) { finish(); return; }
        if (t + 0.0001 >= next) {
          video.pause();
          lastProgressAt = Date.now();
          onSample(t).then(function () {
            lastProgressAt = Date.now();
            if (myRun !== runId) { finish(); return; }
            next = t + SAMPLE_STEP;
            if (video.ended) { finish(); return; }
            schedule();
            var p = video.play();
            if (p && p.catch) { p.catch(function () { finish(); }); }
          });
          return;
        }
        schedule();
      }
      function schedule() {
        if (typeof video.requestVideoFrameCallback === "function") {
          video.requestVideoFrameCallback(function (now, meta) { handle(meta.mediaTime); });
        } else {
          setTimeout(function () { handle(video.currentTime); }, 30);
        }
      }
      video.onended = function () { setTimeout(finish, 50); };
      video.onemptied = finish;   // source removed (Cancel / Clear Video)
      schedule();
      var p = video.play();
      if (p && p.catch) { p.catch(function () { finish(); }); }
    });
  }

  // Show the analysed frame with the tracked points drawn on it, so you
  // can see the video being checked frame by frame.
  var POSE_LINES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24]];
  var HAND_LINES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],
    [9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  function drawFrameView(points) {
    if (frameView.hidden) { frameView.hidden = false; player.hidden = true; }
    frameView.width = canvas.width;
    frameView.height = canvas.height;
    var c = frameView.getContext("2d");
    c.drawImage(canvas, 0, 0);
    var W = canvas.width, H = canvas.height;
    function lines(lm, pairs, color) {
      if (!lm) { return; }
      c.strokeStyle = color; c.lineWidth = 3; c.beginPath();
      pairs.forEach(function (p) {
        if (!lm[p[0]] || !lm[p[1]]) { return; }
        c.moveTo(lm[p[0]].x * W, lm[p[0]].y * H); c.lineTo(lm[p[1]].x * W, lm[p[1]].y * H);
      });
      c.stroke();
      c.fillStyle = color;
      lm.forEach(function (p) { c.beginPath(); c.arc(p.x * W, p.y * H, 3, 0, 6.3); c.fill(); });
    }
    if (points) {
      lines(points.pose ? points.pose.slice(0, 25) : null, POSE_LINES, "#ffffff");
      lines(points.left, HAND_LINES, "#22c55e");
      lines(points.right, HAND_LINES, "#f59e0b");
    }
  }

  function rewind(video) {
    return new Promise(function (resolve) {
      if (video.currentTime === 0) { resolve(); return; }
      var done = false;
      function ok() { if (!done) { done = true; video.removeEventListener("seeked", ok); resolve(); } }
      video.addEventListener("seeked", ok);
      setTimeout(ok, 1500);
      try { video.currentTime = 0; } catch (e) { ok(); }
    });
  }

  // Split the tracked frames into separate performances: runs of frames
  // with a visible hand, allowing short gaps where tracking flickers.
  function splitPerformances(frames) {
    var segments = [];
    var start = -1, lastHand = -1;
    for (var i = 0; i < frames.length; i++) {
      if (!frames[i].hand) { continue; }
      if (start < 0) { start = i; }
      else if (frames[i].t - frames[lastHand].t > GAP_SECONDS) {
        segments.push([start, lastHand]);
        start = i;
      }
      lastHand = i;
    }
    if (start >= 0) { segments.push([start, lastHand]); }
    return segments.filter(function (s) { return frames[s[1]].t - frames[s[0]].t >= MIN_SEGMENT_SECONDS; })
      .map(function (s) { return frames.slice(Math.max(0, s[0] - 1), s[1] + 2); });
  }

  function processVideo() {
    if (!videoUrl || processing || recorder) { return; }
    var api = window.PSL;
    if (typeof isWebGLAvailable === "function" && !isWebGLAvailable()) {
      setStatus("This device or browser could not provide the WebGL graphics the sign tracker needs. Try a different browser or device.");
      return;
    }
    processing = true;
    api.setExternalBusy(true);
    var myRun = runId;
    voice.setBusy("Processing…", "جانچ ہو رہی ہے…");
    setStatus("Loading the sign tracker… (first time only, a few seconds)");
    setProgress("");
    stageSet("processing", { label: "Loading sign tracker…" });
    player.controls = false;

    var frames = [];
    var analysed = 0, withBody = 0, withHand = 0, lastTime = 0;
    var tracker;

    function done(message) {
      processing = false;
      stageSet("idle");
      api.setExternalBusy(false);
      player.controls = true;
      frameView.hidden = true;
      player.hidden = false;
      refresh();
      if (message) { setStatus(message); }
    }

    // Copy the video's current frame to the canvas the tracker reads.
    function drawFrame() {
      var w = player.videoWidth, h = player.videoHeight;
      if (!w || !h) { return false; }
      var scale = Math.min(1, PROCESS_WIDTH / w);
      canvas.width = Math.round(w * scale);
      canvas.height = Math.round(h * scale);
      canvas.getContext("2d").drawImage(player, 0, 0, canvas.width, canvas.height);
      return true;
    }

    api.prepareTracker().then(function (t) {
      tracker = t;
      if (myRun !== runId) { return null; }
      return rewind(player);
    }).then(function () {
      if (myRun !== runId) { return null; }
      // The tracker still follows the last camera picture. Showing it the first frame three
      // times lets it settle (0.3 s); tracker.reset() did the same by rebuilding it (2.3 s).
      if (!drawFrame()) { return null; }
      return api.trackImage(tracker, canvas).then(function () { return api.trackImage(tracker, canvas); })
        .then(function () { return api.trackImage(tracker, canvas); });
    }).then(function () {
      if (myRun !== runId) { return null; }
      setStatus("Processing the video frame by frame…");
      stageSet("processing", { label: "Analysing frame by frame" });
      var duration = knownDuration || (isFinite(player.duration) ? player.duration : 0);
      return walkFrames(player, myRun, function (time) {
        if (!drawFrame()) { return Promise.resolve(); }
        return api.trackImage(tracker, canvas).then(function (frame) {
          if (myRun !== runId) { return; }   // cancelled meanwhile: no UI writes
          analysed++;
          lastTime = time;
          if (frame) { drawFrameView(frame.points); }
          if (frame && !frame.none) {
            withBody++;
            if (frame.hand) { withHand++; }
            frame.t = time;
            delete frame.points;
            delete frame.none;
            frames.push(frame);
          }
          var pct = duration ? Math.min(100, Math.round(time / duration * 100)) : null;
          if (pct !== null) { stageProgress(pct); }
          setProgress("Analysing frame " + analysed + " (" + time.toFixed(2) + " s" +
            (pct !== null ? ", " + pct + "%" : "") + "): " +
            (frame && !frame.none ? (frame.hand ? "body and hand found" : "body found, no hand") : "no body found") + ".");
        });
      });
    }).then(function (walk) {
      if (myRun !== runId) { done(); return; }
      if (!analysed) {   // playback never delivered a frame: not a recognition result
        setAnswer(null);
        setProgress("");
        done("The video could not be analysed: no frames were read. Tap Process Video to try again.");
        return;
      }
      var partial = walk && walk.stalled
        ? " Analysis stopped early because the tracker stopped responding, so only the first " + lastTime.toFixed(1) + " s were checked."
        : "";
      var outcomes, filled = 0;
      if (window.PSLRobust) {
        // Stronger analysis: fills tracking gaps, tries trimmed windows,
        // joins split pieces (see psl-robust.js).
        var res = window.PSLRobust.analyse(frames);
        outcomes = res.outcomes; filled = res.filled;
      } else {
        var performances = splitPerformances(frames);
        outcomes = performances.map(function (seg) { return api.classifyFrames(seg); })
          .filter(function (o) { return o.status !== "no-sign"; });
        if (performances.length > 1 && !outcomes.some(function (o) { return o.status === "detected"; })) {
          var whole = api.classifyFrames(frames);
          if (whole.status === "detected") { outcomes = [whole]; }
          else if (whole.status !== "no-sign") { outcomes = outcomes.concat([whole]); }
        }
      }
      window.__pslLastOutcomes = outcomes; // for debugging in the browser console
      window.__pslLastFrames = frames;     // for debugging / testing
      var a = answerFromOutcomes(outcomes);
      setAnswer(a, true);
      setProgress("Analysed " + analysed + " frames one by one: body found in " + withBody + ", a hand in " + withHand +
        (filled ? " (" + filled + " short tracking gaps filled)" : "") + ". Found " + outcomes.length + " sign performance" + (outcomes.length === 1 ? "" : "s") + "." + partial);
      var detected = outcomes.filter(function (o) { return o.status === "detected"; }).length;
      done(partial ? "Done, but the video was only partly checked." + partial : detected
        ? "Done. The answer is shown and read aloud. Tap 🔊 Speak Answer to hear it again."
        : a.closest
          ? "Done. No sign matched clearly, so the closest sign is shown. For a sure match, copy the example video closely: same speed, whole movement, hands down at the end."
          : "Done, but no sign was recognised. Copy an example video closely, keep your head, shoulders and hands in the picture, and try again.");
    }).catch(function (error) {
      if (myRun !== runId) { done(); return; }
      if (sampleKey) { done(); sampleLabelFallback(sampleKey); return; }
      setAnswer(null);
      done(error && error.kind === "network"
        ? "The sign-tracking library could not be downloaded. Check your internet connection and tap Process Video to try again."
        : "The sign tracker failed to start on this device. Try a different browser or device.");
    });
  }

  // --- Backup demo: bundled sample clips ---

  // Used only when the tracker cannot run (opened as a file, or the
  // tracker failed): plays the clip and shows its KNOWN label, clearly
  // marked as a sample label, not as a recognition result.
  function sampleLabelFallback(key) {
    var w = signWords(key);
    player.controls = true;
    player.loop = true;
    var p = player.play();
    if (p && p.catch) { p.catch(function () {}); }
    setAnswer({ en: w.en, ur: w.ur, hi: w.hi, sampleLabel: true }, true);
    setProgress("Playback only: this is the clip's label, not a live recognition result.");
    setStatus(window.DEMO_IS_FILE
      ? "Live recognition needs the local server (start-demo). Playing the sample clip with its label."
      : "The sign tracker could not start on this device, so the sample clip plays with its label.");
  }

  function runSample(key) {
    if (!window.PSL_TEMPLATES || !window.PSL_TEMPLATES[key]) { return; }
    if (processing || recorder || loadingVideo) { return; }
    if (window.PSL && window.PSL.isCameraBusy()) { return; }
    setAnswer(null);
    var w = signWords(key);
    useVideo("psl-" + key + ".mp4", 0, "Sample clip: " + w.en + ".", function () {
      sampleKey = key;
      player.loop = false;
      var noTracker = window.DEMO_IS_FILE ||
        (typeof isWebGLAvailable === "function" && !isWebGLAvailable());
      if (noTracker) { sampleLabelFallback(key); return; }
      processVideo();
    });
  }

  window.PSLVideo = {
    runSample: runSample,
    reset: function () { if (!processing && !recorder) { clearVideo(); setAnswer(null); } },
    isBusy: function () { return processing || !!recorder || loadingVideo; }
  };

  processBtn.addEventListener("click", processVideo);
  clearBtn.addEventListener("click", function () {
    var wasProcessing = processing;
    clearVideo();   // bumps runId: the running analysis sees it and stops at the next frame
    if (wasProcessing) { setAnswer(null); }
    setStatus(wasProcessing ? "Processing cancelled and video cleared." : "Video cleared. Tap Record Video or upload a video.");
  });

  // --- Hooks from psl.js ---

  if (window.PSL) {
    window.PSL.on("change", refresh);
    // Camera stopped (Stop Camera, mode switch, page hidden): finish the
    // recording with what was captured so far.
    window.PSL.on("stop", function () { if (recorder) { stopRecording(); } });
    // A live Record Sign result also becomes the speakable answer.
    window.PSL.on("result", function (outcome) {
      if (!outcome) { return; }
      if (outcome.status === "no-sign") { setAnswer(TEXT.noSign, true); }
      else { setAnswer(answerFromOutcomes([outcome]), true); }
    });
  }

  refresh();
})();
