// Validates data/expressions.json and the whole-expression matcher. Run: node tests/translate-check.js
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const { normalise, createMatcher } = require(path.join(root, "translate.js"));
const vocab = JSON.parse(fs.readFileSync(path.join(root, "data/vocabulary.json"), "utf8"));
const data = JSON.parse(fs.readFileSync(path.join(root, "data/expressions.json"), "utf8"));
let fail = 0;
const check = (ok, msg) => { if (!ok) { fail++; console.log("FAIL " + msg); } };

const signIds = new Set(vocab.signs.map(s => s.id)), ids = new Set(), owner = new Map();
for (const e of data.expressions) {
  check(!ids.has(e.id), e.id + ": duplicate id"); ids.add(e.id);
  check(e.en && /[\u0600-\u06FF]/.test(e.ur), e.id + ": needs English and Urdu text");
  check(e.signs.length > 0 && e.signs.every(s => signIds.has(s)), e.id + ": unknown sign id in " + e.signs);
  check(["development", "reviewed", "approved"].includes(e.validation), e.id + ": bad validation state");
  check([undefined, "question", "negation"].includes(e.nonmanual), e.id + ": bad nonmanual");
  for (const v of e.variants.concat(e.en, e.ur)) {
    const n = normalise(v);
    check(n, e.id + ": empty variant");
    // One spelling must never mean two different expressions.
    check(!owner.has(n) || owner.get(n) === e.id, `"${v}" is in both ${owner.get(n)} and ${e.id}`);
    owner.set(n, e.id);
  }
  check(e.variants.map(normalise).includes(normalise(e.en)) && e.variants.map(normalise).includes(normalise(e.ur)), e.id + ": en/ur display text must also be a variant");
}

const m = createMatcher(data.expressions);
const exact = (text, id) => { const r = m.match(text); check(r.status === "exact" && r.expression.id === id, `"${text}" -> ${r.status} ${r.expression ? r.expression.id : ""}, expected ${id}`); };
const none = (text, allowed) => { const r = m.match(text), got = r.alternatives.map(e => e.id); check(r.status === "none" && got.every(id => allowed.includes(id)), `"${text}" -> ${r.status} [${got}], allowed only [${allowed}]`); return got; };
// The six sentences from master spec section 12.
exact("I need help.", "i-need-help");
exact("Do you need help?", "do-you-need-help");
exact("I do not need help.", "i-do-not-need-help");
exact("Can I help you?", "can-i-help-you");
exact("I am thirsty.", "i-am-thirsty");
check(none("Would you like water?", ["would-you-like-a-drink", "would-you-like-tea"]).length > 0, "water question should offer the drink questions");
// Spelling, case, punctuation, politeness, Urdu and Roman Urdu.
exact("  i DON'T need help!! ", "i-do-not-need-help");
exact("Please wait", "please-wait");
exact("مجھے مدد چاہیے۔", "i-need-help");
exact("مجھے مدد نہیں چاہیے", "i-do-not-need-help");
exact("کیا آپ کو مدد چاہیے؟", "do-you-need-help");
exact("mujhe madad chahiye", "i-need-help");
exact("آپ کا نام کیا ہے؟", "what-is-your-name");
// Negation is never crossed: a negated message gets no positive suggestion and the reverse.
none("I do not need a doctor", ["i-do-not-need-help", "no"]);
none("I really need help now", ["i-need-help", "do-you-need-help", "can-i-help-you"]);
none("مجھے ڈاکٹر نہیں چاہیے", ["i-do-not-need-help", "no"]);
// Unsupported messages stay untranslated.
check(m.match("The weather is nice in Lahore").alternatives.length === 0, "unrelated sentence must have no suggestions");
check(m.match("   ").status === "none", "empty text");

console.log(`${data.expressions.length} expressions, ${owner.size} spellings checked, ${fail} failures`);
process.exit(fail ? 1 : 0);
