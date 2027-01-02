// checks.js - small pre-flight check shown in the top bar, so the
// presenter can see at a glance that camera, tracker, voice and offline
// support are ready before going on stage. Also registers the service
// worker and warms up the sign tracker in the background.

(function () {
  function set(id, state, text, tip) {
    var el = document.getElementById(id);
    if (!el) { return; }
    el.setAttribute("data-state", state); // ok | warn | bad | wait
    if (text) { el.textContent = text; }
    el.title = tip || text || "";
  }
  window.DemoChecks = { set: set };
  var isFile = location.protocol === "file:";

  // Camera
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    set("chkCamera", "bad", "No camera", "Camera needs https:// or localhost in Chrome or Safari. Use the sample clips.");
  } else if (navigator.mediaDevices.enumerateDevices) {
    navigator.mediaDevices.enumerateDevices().then(function (list) {
      var cams = list.filter(function (d) { return d.kind === "videoinput"; }).length;
      if (cams) { set("chkCamera", "ok", "Camera", cams + " camera" + (cams > 1 ? "s" : "") + " found"); }
      else { set("chkCamera", "bad", "No camera", "No camera found. Use the sample clips."); }
    }, function () { set("chkCamera", "warn", "Camera", "Could not list cameras"); });
  }

  // Sign tracker (MediaPipe Holistic): warm it up so the first sign is quick.
  var webgl = typeof isWebGLAvailable === "function" ? isWebGLAvailable() : true;
  if (isFile) {
    set("chkTracker", "bad", "Tracker", "Opened as a file: start the local server (start-demo) for live recognition.");
  } else if (!webgl) {
    set("chkTracker", "bad", "Tracker", "This browser has no WebGL, so the tracker cannot run. Sample clips will play with labels.");
  } else if (window.PSL && window.PSL.prepareTracker) {
    set("chkTracker", "wait", "Tracker…", "Loading the sign tracker");
    setTimeout(function () {
      window.PSL.prepareTracker().then(function () {
        set("chkTracker", "ok", "Tracker", "Sign tracker loaded and ready");
      }, function () {
        set("chkTracker", "bad", "Tracker", "Sign tracker failed to load");
      });
    }, 800);
  }

  // Voice
  function checkVoices() {
    if (!("speechSynthesis" in window)) { set("chkVoice", "bad", "No voice", "This browser cannot speak answers. Text still works."); return; }
    var v = window.speechSynthesis.getVoices();
    if (!v.length) { return false; }
    function has(prefix) { return v.some(function (x) { return (x.lang || "").toLowerCase().replace("_", "-").indexOf(prefix) === 0; }); }
    if (has("ur")) { set("chkVoice", "ok", "Urdu voice", "Urdu text-to-speech voice found"); }
    else if (has("hi")) { set("chkVoice", "warn", "Voice", "No Urdu voice; a Hindi voice will read the same words"); }
    else if (has("en")) { set("chkVoice", "warn", "English voice", "No Urdu voice installed: switch the answer voice to English, or add Urdu in system speech settings"); }
    else { set("chkVoice", "warn", "Voice", "Default voice only"); }
    return true;
  }
  if (!checkVoices() && "speechSynthesis" in window) {
    window.speechSynthesis.addEventListener("voiceschanged", checkVoices);
    setTimeout(function () { if (!checkVoices()) { set("chkVoice", "warn", "Voice", "No speech voices reported yet"); } }, 3000);
  }

  // Offline: every file ships with the app. On https the service worker
  // caches them after the first visit; on localhost they are local anyway.
  var local = location.hostname === "localhost" || location.hostname === "127.0.0.1";
  if (isFile) {
    set("chkOffline", "warn", "Offline", "Opened as a file");
  } else if ("serviceWorker" in navigator && (location.protocol === "https:" || local)) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").then(function () {
        return navigator.serviceWorker.ready;
      }).then(function () {
        set("chkOffline", "ok", "Offline ready", "PSL signs work without internet. ASL letters and Speak work offline after their first use online");
      }).catch(function () {
        set("chkOffline", local ? "ok" : "warn", local ? "Offline ready" : "Online only", local ? "Served from this computer" : "Offline cache unavailable");
      });
    });
  } else {
    set("chkOffline", local ? "ok" : "warn", local ? "Offline ready" : "Online only");
  }
})();
