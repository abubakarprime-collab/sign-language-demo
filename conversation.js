// conversation.js
// Two-way conversation strip (PSL mode).
//  - Every recognition answer (Record Sign, Process Video) is added as the
//    Deaf signer's turn. Sample clips are marked as such, never as a message.
//  - The hearing person types a reply (Urdu or English); it is shown large
//    for the signer to read. A signing character will replace the text later.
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
    li.scrollIntoView({ block: "nearest" });
  }

  // a: the answer object from psl-video.js ({ en, ur, closest?, sampleLabel? }).
  function addSign(a, source) {
    if (!a) { return; }
    var kind = /^(Uncertain|No clear|No hand)/.test(a.en) ? "unclear" : a.closest ? "unsure" : "ok";
    add(a.sampleLabel ? "sample" : source, kind, a.en, a.ur);
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var text = input.value.trim().slice(0, MAX_REPLY_CHARS);
    if (!text) { return; }
    var isUrdu = /[\u0600-\u06FF]/.test(text);
    add("typed", "ok", text, null);
    var last = log.lastElementChild.querySelector(".turn-en");
    if (isUrdu) { last.lang = "ur"; }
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
  });

  window.Conversation = { addSign: addSign };
})();
