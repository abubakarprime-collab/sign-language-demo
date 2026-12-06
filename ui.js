// ui.js - presentation layer for the polished demo.
// - Stage overlay (loading / 3-2-1 countdown / recording / processing)
// - Answer cards change colour and "pop" when a new answer arrives
// - Full screen button, presenter keyboard shortcuts, sample-clip buttons
// - Warning banner when the page is opened as a file:// (no tracker there)
// Recognition logic lives in the other files and is unchanged in spirit.

(function () {
  var isFile = location.protocol === "file:";
  window.DEMO_IS_FILE = isFile;
  if (isFile) { document.getElementById("fileBanner").hidden = false; }

  // ---------- Stage overlay ----------
  var stage = document.getElementById("pslStage");
  var ovCount = document.getElementById("pslOverlayCount");
  var ovLabel = document.getElementById("pslOverlayLabel");
  var ovBar = document.getElementById("pslOverlayBar");
  var barTimer = null;

  // state: idle | loading | countdown | recording | processing
  window.PSLStage = {
    set: function (state, opts) {
      opts = opts || {};
      stage.setAttribute("data-state", state);
      ovCount.textContent = opts.count != null ? String(opts.count) : "";
      ovLabel.textContent = opts.label || "";
      if (barTimer) { cancelAnimationFrame(barTimer); barTimer = null; }
      ovBar.style.width = "0%";
      if (opts.durationMs) {
        var start = performance.now();
        var tick = function (now) {
          var p = Math.min(1, (now - start) / opts.durationMs);
          ovBar.style.width = (p * 100).toFixed(1) + "%";
          if (p < 1) { barTimer = requestAnimationFrame(tick); }
        };
        barTimer = requestAnimationFrame(tick);
      }
    },
    progress: function (pct) { ovBar.style.width = Math.max(0, Math.min(100, pct)) + "%"; }
  };

  // ---------- Answer cards ----------
  function watchAnswer(cardId, enId) {
    var card = document.getElementById(cardId);
    var en = document.getElementById(enId);
    var last = en.textContent;
    function kindOf(t) {
      if (card.getAttribute("data-sample") === "1") { return "sample"; }
      if (/^No answer yet/.test(t)) { return "empty"; }
      if (/^Processing/.test(t)) { return "busy"; }
      if (/^(Uncertain|No clear|No hand|Closest)/.test(t) || t.indexOf("(?)") !== -1 || /unclear/i.test(t)) { return "warn"; }
      return "ok";
    }
    new MutationObserver(function () {
      var t = en.textContent;
      if (t === last) { return; }
      last = t;
      var k = kindOf(t);
      card.setAttribute("data-kind", k);
      if (k === "ok" || k === "warn" || k === "sample") {
        card.classList.remove("pop");
        void card.offsetWidth; // restart the animation
        card.classList.add("pop");
      }
    }).observe(en, { childList: true, characterData: true, subtree: true });
  }
  watchAnswer("pslAnswerCard", "pslAnswerEn");
  watchAnswer("aslAnswerCard", "aslAnswerEn");

  // ---------- Full screen ----------
  var fsBtn = document.getElementById("fullscreenBtn");
  function toggleFullscreen() {
    var d = document;
    if (!d.fullscreenElement && d.documentElement.requestFullscreen) {
      d.documentElement.requestFullscreen().catch(function () {});
    } else if (d.fullscreenElement && d.exitFullscreen) {
      d.exitFullscreen().catch(function () {});
    }
  }
  if (!document.documentElement.requestFullscreen) { fsBtn.hidden = true; }
  fsBtn.addEventListener("click", toggleFullscreen);

  // ---------- Sample clips (backup demo) ----------
  function runSample(key) {
    if (document.getElementById("pslMode").hidden) { document.getElementById("modePslBtn").click(); }
    if (window.PSLVideo) { window.PSLVideo.runSample(key); }
  }
  Array.prototype.forEach.call(document.querySelectorAll(".sample-btn"), function (b) {
    b.addEventListener("click", function () { runSample(b.getAttribute("data-sample")); });
  });

  // ---------- Presenter shortcuts ----------
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) { return; }
    var tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") { return; }
    var pslOn = !document.getElementById("pslMode").hidden;
    if (e.key === "f" || e.key === "F") { toggleFullscreen(); e.preventDefault(); return; }
    if (!pslOn) { return; }
    if (e.key === "1" || e.key === "2" || e.key === "3") {
      var btns = document.querySelectorAll(".sample-btn");
      var b = btns[Number(e.key) - 1];
      if (b && !b.disabled) { b.click(); }
      e.preventDefault();
      return;
    }
    if (e.key === " " && tag !== "BUTTON" && tag !== "VIDEO") {
      var rec = document.getElementById("pslRecordBtn");
      var start = document.getElementById("pslStartBtn");
      if (!rec.disabled) { rec.click(); } else if (!start.disabled) { start.click(); }
      e.preventDefault();
    }
  });
})();
