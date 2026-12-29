// translate.js
// Direction B, step 1: a typed or spoken message -> a validated PSL expression.
// Whole-expression matching only (master spec section 12, docs/DECISIONS.md D4):
//  - A message counts as translated only when, after normalising spelling and
//    punctuation, it IS one of the listed variants of an expression.
//  - Anything else is "none": the caller shows the text as written and offers
//    the closest supported expressions as choices for the person to pick.
//  - No word-by-word glossing, so "I need help" can never stand in for
//    "I do not need help".
// Node-testable: module.exports = { normalise, createMatcher }.

(function () {
  var NEGATION = /^(no|not|dont|doesnt|didnt|cant|wont|never|nahi|nahin|nai|mat|نہیں|نہ|مت)$/;

  function normalise(text) {
    return String(text).normalize("NFC").toLowerCase()
      .replace(/ي/g, "ی").replace(/ك/g, "ک")              // Arabic keyboard letters -> Urdu
      .replace(/[\u064B-\u0652\u0670]/g, "")              // short-vowel marks
      .replace(/['’‘`]/g, "")                             // don't -> dont, i'm -> im
      .replace(/[^a-z0-9\u0600-\u06FF]+|[؟،۔؛٪]/g, " ")   // punctuation -> space
      .replace(/(^| )(please|plz|kindly|براہ کرم|براہ مہربانی|جی)(?= |$)/g, " ")
      .replace(/ +/g, " ").trim();
  }

  function dice(a, b) {
    var common = a.filter(function (t) { return b.indexOf(t) !== -1; }).length;
    return 2 * common / (a.length + b.length);
  }

  function createMatcher(expressions) {
    var prepared = expressions.map(function (e) {
      return { e: e, variants: e.variants.map(function (v) { var n = normalise(v); return { text: n, tokens: n.split(" ") }; }) };
    });
    function match(text) {
      var q = normalise(text);
      if (!q) { return { status: "none", alternatives: [] }; }
      var tokens = q.split(" "), negated = tokens.some(function (t) { return NEGATION.test(t); });
      var scored = [];
      for (var i = 0; i < prepared.length; i++) {
        var p = prepared[i], best = 0;
        for (var j = 0; j < p.variants.length; j++) {
          if (p.variants[j].text === q) { return { status: "exact", expression: p.e }; }
          best = Math.max(best, dice(tokens, p.variants[j].tokens));
        }
        // Never offer a positive expression for a negated message, or the reverse.
        if (best >= 0.4 && negated === (p.e.nonmanual === "negation")) { scored.push({ expression: p.e, score: best }); }
      }
      scored.sort(function (a, b) { return b.score - a.score; });
      return { status: "none", alternatives: scored.slice(0, 3).map(function (s) { return s.expression; }) };
    }
    return { match: match };
  }

  if (typeof module !== "undefined" && module.exports) { module.exports = { normalise: normalise, createMatcher: createMatcher }; return; }
  var ready = null;
  window.Translate = {
    // Loads the 12 KB expression list on first use.
    match: function (text) {
      ready = ready || fetch("data/expressions.json").then(function (r) { return r.json(); })
        .then(function (d) { return createMatcher(d.expressions); });
      ready.catch(function () { ready = null; });
      return ready.then(function (m) { return m.match(text); });
    }
  };
})();
