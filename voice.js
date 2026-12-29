// voice.js
// Shared "Speak Answer" control for both modes (ASL letters and PSL signs).
// Uses the browser's own text-to-speech (Web Speech API). On-device voices
// work offline. Urdu voice -> Urdu text; no Urdu voice but a Hindi one ->
// the same spoken words in Hindi script (they sound the same); otherwise
// English or the default voice.
//
// createVoiceAnswer({ en, ur, speak, langUr, langEn, note }) takes element
// ids and returns { setAnswer(answer|null), setBusy(text) }.
// An answer is { en: "...", ur: "...", hi: "..." }.

(function () {
  var hasTTS = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  var current = null; // the control that is speaking now
  var VOLUME = 0.8;    // medium-loud: not too high, not too low (0 to 1, relative to the device volume)
  if (hasTTS) { window.speechSynthesis.getVoices(); } // starts loading the voice list

  function voicesFor(prefix) {
    var list = hasTTS ? window.speechSynthesis.getVoices() : [];
    var matches = list.filter(function (v) {
      return (v.lang || "").toLowerCase().replace("_", "-").indexOf(prefix) === 0;
    });
    // Prefer on-device voices (work offline), then the Pakistan / US voice.
    matches.sort(function (a, b) {
      var la = a.localService ? 0 : 1, lb = b.localService ? 0 : 1;
      if (la !== lb) { return la - lb; }
      var pa = /-(pk|us)$/i.test(a.lang) ? 0 : 1, pb = /-(pk|us)$/i.test(b.lang) ? 0 : 1;
      return pa - pb;
    });
    return matches;
  }

  window.createVoiceAnswer = function (ids) {
    var enEl = document.getElementById(ids.en);
    var urEl = document.getElementById(ids.ur);
    var speakBtn = document.getElementById(ids.speak);
    var urBtn = document.getElementById(ids.langUr);
    var enBtn = document.getElementById(ids.langEn);
    var noteEl = document.getElementById(ids.note);
    var emptyEn = enEl.textContent, emptyUr = urEl.textContent;
    var answer = null;
    var lang = "ur";
    var speaking = false;
    var speakTurn = 0;

    function stop() {
      speakTurn++;
      if (speaking && hasTTS) { window.speechSynthesis.cancel(); }
    }
    function setLabel() { speakBtn.textContent = speaking ? "⏹ Stop Voice" : "🔊 Speak Answer"; }

    function setLang(l) {
      lang = l;
      urBtn.classList.toggle("mode-active", l === "ur");
      enBtn.classList.toggle("mode-active", l === "en");
      urBtn.setAttribute("aria-pressed", String(l === "ur"));
      enBtn.setAttribute("aria-pressed", String(l === "en"));
      noteEl.textContent = "";
    }

    // A speech failure must never break recognition: catch everything.
    function speak(force) {
      try { speakInner(force); } catch (e) { speaking = false; setLabel(); }
    }
    function speakInner(force) {
      if (!answer || !hasTTS) { return; }
      if (window.Speech && window.Speech.isRecording()) { return; } // the microphone is open: do not speak into it
      var synth = window.speechSynthesis;
      if (speaking && !force) { synth.cancel(); return; }
      synth.cancel();
      var text, uLang, voice = null, note = "";
      if (lang === "en") {
        voice = voicesFor("en")[0] || null;
        text = answer.en; uLang = voice ? voice.lang : "en-US";
      } else {
        voice = voicesFor("ur")[0] || null;
        if (voice) {
          text = answer.ur; uLang = voice.lang;
        } else if (answer.hi && voicesFor("hi")[0]) {
          voice = voicesFor("hi")[0];
          text = answer.hi; uLang = voice.lang;
          note = "This device has no Urdu voice installed, so a Hindi voice reads the same Urdu words. For a real Urdu voice, add Urdu in your device's text-to-speech settings.";
        } else if (voicesFor("en")[0]) {
          // No Urdu or Hindi voice: read it in English so the answer is
          // always heard, instead of silence.
          voice = voicesFor("en")[0];
          text = answer.en; uLang = voice.lang;
          note = "No Urdu voice on this device, so the answer was read in English. To hear Urdu, add Urdu in the computer's or phone's text-to-speech settings.";
        } else {
          text = answer.ur; uLang = "ur-PK";
          note = "This device may not have an Urdu voice installed. If you hear nothing, add Urdu in your phone's or computer's text-to-speech settings, or switch to English.";
        }
      }
      var u = new SpeechSynthesisUtterance(text);
      u.lang = uLang;
      if (voice) { try { u.voice = voice; } catch (e) {} }
      u.rate = 0.9;
      u.volume = VOLUME;
      u.onstart = function () { speaking = true; current = api; setLabel(); };
      u.onend = u.onerror = function () { speaking = false; setLabel(); };
      noteEl.textContent = note;
      // Chrome can silently drop a speak() that follows cancel() at once,
      // so wait a moment, and un-pause the engine in case it got stuck.
      var myTurn = ++speakTurn;
      setTimeout(function () {
        if (myTurn !== speakTurn || answer === null) { return; }
        try { synth.resume(); synth.speak(u); } catch (e) { speaking = false; setLabel(); }
      }, 120);
    }

    var api = {
      setAnswer: function (a) {
        stop();
        answer = a;
        enEl.textContent = a ? a.en : emptyEn;
        urEl.textContent = a ? a.ur : emptyUr;
        speakBtn.disabled = !a || !hasTTS;
      },
      // Shows a temporary text (e.g. "Processing…") with no speakable answer.
      setBusy: function (en, ur) {
        stop();
        answer = null;
        enEl.textContent = en;
        urEl.textContent = ur;
        speakBtn.disabled = true;
      },
      // Speaks the current answer right away (used when a result is ready),
      // in the selected language: Urdu unless English was chosen.
      speakNow: function () {
        if (!answer || !hasTTS) { return; }
        if (window.speechSynthesis.getVoices().length) { speak(true); return; }
        // The voice list loads late in some browsers: wait for it briefly.
        var started = false;
        function go() { if (!started) { started = true; window.speechSynthesis.removeEventListener("voiceschanged", go); speak(true); } }
        window.speechSynthesis.addEventListener("voiceschanged", go);
        setTimeout(go, 1000);
      },
      stop: stop
    };

    speakBtn.addEventListener("click", function () { speak(false); });
    urBtn.addEventListener("click", function () { setLang("ur"); });
    enBtn.addEventListener("click", function () { setLang("en"); });
    setLang("ur");
    speakBtn.disabled = true;
    if (!hasTTS) { noteEl.textContent = "This browser cannot speak answers aloud. The written answer still works."; }
    return api;
  };
})();
