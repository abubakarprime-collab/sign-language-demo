// speech.js
// Microphone button for the hearing person: records a short utterance (Urdu
// or English), transcribes it on this device with the Shruti model in
// speech-worker.js, and puts the text into the reply box for review. The
// person checks the words and presses Send; nothing is sent on its own.
// Privacy: the microphone is released after every recording, the audio is
// kept only in memory while it is transcribed, and nothing leaves the device.

(function () {
  var MAX_SECONDS = 15;          // one utterance; the model works on windows of up to 30 s
  var btn = document.getElementById("micBtn");
  var status = document.getElementById("speechStatus");
  var input = document.getElementById("replyText");
  var supported = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder && window.Worker && window.OfflineAudioContext);
  if (!supported) {
    btn.disabled = true;
    status.textContent = "Speech input needs a browser with microphone recording (Chrome or Edge).";
    return;
  }

  var worker = null, loaded = false, loadMs = 0, nextId = 1, waiting = {};
  var recorder = null, stream = null, chunks = [], stopTimer = 0, startedAt = 0;
  var starting = false;          // waiting for the microphone (permission prompt)

  function say(text) { status.textContent = text; }
  function setLabel() { btn.textContent = recorder ? "⏹ Stop and transcribe" : "🎤 Speak (Urdu / English)"; }

  function getWorker() {
    if (worker) { return worker; }
    worker = new Worker("speech-worker.js", { type: "module" });
    worker.onmessage = function (e) {
      var m = e.data;
      if (m.type === "loaded") { loaded = true; loadMs = m.ms; return; }
      var w = waiting[m.id]; delete waiting[m.id];
      if (!w) { return; }
      if (m.type === "error") { w.reject(new Error(m.message)); }
      else { m.loadMs = loadMs; w.resolve(m); }
    };
    worker.onerror = function (e) {
      say("The speech model could not start: " + (e.message || "worker error") + ".");
      worker = null;
    };
    worker.postMessage({ type: "load" });
    return worker;
  }

  // Blob (any format the browser can decode) -> 16 kHz mono -> transcript.
  function transcribeBlob(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var ctx = new OfflineAudioContext(1, 1, 16000);   // decodeAudioData resamples to 16 kHz
      return ctx.decodeAudioData(buf);
    }).then(function (audio) {
      var samples = audio.getChannelData(0);
      return new Promise(function (resolve, reject) {
        var id = nextId++;
        waiting[id] = { resolve: resolve, reject: reject };
        getWorker().postMessage({ type: "transcribe", id: id, samples: samples }, [samples.buffer]);
      });
    });
  }

  function releaseMic() {
    if (stream) { stream.getTracks().forEach(function (t) { t.stop(); }); stream = null; }
    recorder = null;
    clearTimeout(stopTimer);
    setLabel();
  }

  function start() {
    if (starting) { return; }      // a second click while the permission prompt is open
    starting = true;
    // Never record the app's own voice output; the mic is for the person.
    if (window.speechSynthesis) { window.speechSynthesis.cancel(); }
    if (!loaded) { say("Loading the speech model (68 MB the first time, then from the offline cache)…"); }
    getWorker();
    navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (s) {
      starting = false;
      // The page went to the background or left PSL mode while the prompt was open.
      if (document.hidden || btn.offsetParent === null) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s;
      chunks = [];
      recorder = new MediaRecorder(s);
      recorder.ondataavailable = function (e) { if (e.data.size) { chunks.push(e.data); } };
      recorder.onstop = function () {
        var seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
        var blob = new Blob(chunks, { type: recorder.mimeType });
        releaseMic();
        btn.disabled = true;
        say("Transcribing " + seconds + " s of speech on this device…");
        transcribeBlob(blob).then(function (r) {
          if (!r.text) { say("Nothing was heard. Speak closer to the microphone and try again."); return; }
          // Keep what was already typed: the words are added after it.
          input.value = (input.value.trim() ? input.value.trim() + " " : "") + r.text;
          input.dir = "auto";
          input.focus();
          say("Heard " + (r.language === "ur" ? "Urdu" : "English") + " in " + (r.ms / 1000).toFixed(1) + " s. Check the words, correct them if needed, then press Send reply.");
        }).catch(function (err) {
          say("Speech recognition failed: " + err.message);
        }).then(function () { btn.disabled = false; });
      };
      recorder.start();
      startedAt = Date.now();
      setLabel();
      say("Listening… speak now, then press Stop (stops by itself after " + MAX_SECONDS + " s).");
      stopTimer = setTimeout(stop, MAX_SECONDS * 1000);
    }).catch(function (err) {
      starting = false;
      say("Microphone not available: " + (err.name === "NotAllowedError" ? "permission was refused." : err.message));
      releaseMic();
    });
  }

  function stop() {
    if (recorder && recorder.state === "recording") { recorder.stop(); } else { releaseMic(); }
  }

  btn.addEventListener("click", function () { if (recorder) { stop(); } else { start(); } });
  window.addEventListener("pagehide", releaseMic);
  // Never listen in the background: stop, and transcribe what was said so far.
  document.addEventListener("visibilitychange", function () { if (document.hidden) { stop(); } });
  setLabel();

  window.Speech = {
    transcribeBlob: transcribeBlob,
    stop: stop,
    isRecording: function () { return starting || !!recorder; }
  };
})();
