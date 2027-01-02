// conversation.js
// Two-way conversation strip (PSL mode).
//  - Every recognition answer (Record Sign, Process Video) is added as the
//    Deaf signer's turn. Sample clips are marked as such, never as a message.
//  - The hearing person speaks or types a reply (Urdu or English); it is
//    shown large for the signer to read.
//  - Each reply is checked against the validated PSL expressions (translate.js).
//    Only an exact listed meaning is shown as PSL; otherwise the text stays as
//    written and the closest supported expressions are offered as choices.
//  - A matched or chosen expression is also signed by the character (character.js).
//  - Nothing is stored: the log lives in this page only. Clear wipes it.

(function () {
  var MAX_REPLY_CHARS = 500;
  var log = document.getElementById("convLog");
  var empty = document.getElementById("convEmpty");
  var form = document.getElementById("replyForm");
  var input = document.getElementById("replyText");
  var clearBtn = document.getElementById("convClearBtn");
  var WHO = {
    camera: { en: "Signer (camera)", ur: "اشارہ کرنے والا" },
    sample: { en: "Sample clip (not a live result)", ur: "نمونہ ویڈیو" },
    typed: { en: "Hearing person (typed)", ur: "سننے والا" }
  };

  function add(source, kind, en, ur) {
    var li = document.createElement("li");
    li.className = "turn turn-" + source;
    li.setAttribute("data-kind", kind);
    var who = document.createElement("span");
    who.className = "turn-who";
    who.textContent = WHO[source].en;
    var pEn = document.createElement("p");
    pEn.className = "turn-en";
    pEn.dir = "auto";          // the browser picks RTL for Urdu text
    pEn.textContent = en;
    li.appendChild(who);
    li.appendChild(pEn);
    if (ur) {
      var pUr = document.createElement("p");
      pUr.className = "turn-ur";
      pUr.lang = "ur"; pUr.dir = "rtl";
      pUr.textContent = ur;
      li.appendChild(pUr);
    }
    log.appendChild(li);
    empty.hidden = true;
    clearBtn.disabled = false;
    // Scroll the log only. Moving the page would take the camera away from the signer.
    log.scrollTop = log.scrollHeight;
  }

  // a: the answer object from psl-video.js ({ en, ur, closest?, sampleLabel? }).
  function addSign(a, source) {
    if (!a) { return; }
    var kind = /^(Uncertain|No clear|No hand)/.test(a.en) ? "unclear" : a.closest ? "unsure" : "ok";
    add(a.sampleLabel ? "sample" : source, kind, a.en, a.ur);
  }

  function line(box, cls, text) {
    var p = document.createElement("p");
    p.className = cls;
    p.textContent = text;
    box.appendChild(p);
    return p;
  }

  function fillExpression(box, e, how) {
    box.textContent = "";
    box.setAttribute("data-psl", e.id);
    line(box, "psl-head", "PSL expression" + how + ": " + e.en);
    var ur = line(box, "psl-ur", e.ur);
    ur.lang = "ur"; ur.dir = "rtl";
    line(box, "psl-gloss", "Signs: " + e.signs.join(" \u2192 ").toUpperCase() +
      (e.nonmanual ? " + " + e.nonmanual + " (face and head: a developer's rule on the character, not reviewed)" : ""));
    if (e.validation === "development") {
      line(box, "psl-note", "Development: this sign order has not been reviewed by a Deaf PSL signer yet.");
    }
    var b = document.createElement("button");
    b.type = "button"; b.className = "btn btn-ghost psl-play";
    b.textContent = "Play signs";
    b.addEventListener("click", function () { window.Character.play(e, false); });
    box.appendChild(b);
    window.Character.play(e, true);
  }

  // r: result of Translate.match, or null when the expression list failed to load.
  function showPsl(turn, r) {
    var box = document.createElement("div");
    box.className = "turn-psl";
    if (r && r.status === "exact") { fillExpression(box, r.expression, ""); }
    else {
      box.setAttribute("data-psl", "none");
      window.Character.clear(false);
      line(box, "psl-head", r ? "No validated PSL expression for this message. It is shown as text only."
        : "The PSL expression list could not be loaded. The message is shown as text only.");
      if (r && r.alternatives.length) {
        line(box, "psl-note", "Closest supported expressions. Pick one only if it means the same:");
        r.alternatives.forEach(function (e) {
          var b = document.createElement("button");
          b.type = "button"; b.className = "btn btn-ghost psl-choice"; b.dir = "auto";
          b.textContent = e.en + " / " + e.ur;
          b.addEventListener("click", function () { fillExpression(box, e, " (chosen by the hearing person)"); });
          box.appendChild(b);
        });
      }
    }
    turn.appendChild(box);
    turn.scrollIntoView({ block: "nearest" });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim().slice(0, MAX_REPLY_CHARS);
    if (!text) { return; }
    var isUrdu = /[\u0600-\u06FF]/.test(text);
    add("typed", "ok", text, null);
    var turn = log.lastElementChild;
    if (isUrdu) { turn.querySelector(".turn-en").lang = "ur"; }
    window.Translate.match(text).then(function (r) { showPsl(turn, r); }, function () { showPsl(turn, null); });
    input.value = "";
    input.focus();
  });
  // Enter sends, Shift+Enter makes a new line.
  input.addEventListener("keydown", function (e) {
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); }
  });
  clearBtn.addEventListener("click", function () {
    log.textContent = "";
    empty.hidden = false;
    clearBtn.disabled = true;
    window.Character.clear(true);
  });

  window.Conversation = { addSign: addSign };
})();
