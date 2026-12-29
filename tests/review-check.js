// Checks the review tools: tools/apply-review.js (rules of docs/VALIDATION.md) and that
// tools/psl-review.html still fits the app's player. Run: node tests/review-check.js
// tests/review-sample.json is MADE UP (no reviewer exists yet); it must never be written to the data.
const fs = require("fs"), path = require("path"), { spawnSync } = require("child_process");
const root = path.join(__dirname, "..");
const { plan, setState, checkReview, VERDICTS } = require(path.join(root, "tools/apply-review.js"));
const read = f => fs.readFileSync(path.join(root, f), "utf8");
let fail = 0;
const check = (ok, msg) => { if (!ok) { fail++; console.log("FAIL " + msg); } };

// Own small copy of the data, all "development", so the test does not depend on later reviews of the real data.
const sign = (id, label, frames) => ({ id: id, label: "pk-hfad-1_" + label, frames: frames, animation: "development" });
const expr = (id, signs, nonmanual) => ({ id: id, signs: signs, nonmanual: nonmanual, validation: "development" });
const signs = [sign("i", "i(me)", 41), sign("help", "help", 42), sign("wait", "wait", 36), sign("thirst", "thirst", 61), sign("forgive", "forgive", 47),
  sign("you", "aap", 40), sign("not", "not", 39), sign("welcome", "welcome(reception)", 42), sign("how", "kesa", 56)];
const expressions = [expr("please-wait", ["wait"]), expr("i-need-help", ["i", "help"]), expr("i-do-not-need-help", ["i", "help", "not"], "negation"),
  expr("do-you-need-help", ["you", "help"], "question"), expr("i-am-thirsty", ["i", "thirst"]), expr("welcome", ["welcome"]),
  expr("how-are-you", ["you", "how"], "question"), expr("sorry", ["forgive"])];
const sample = JSON.parse(read("tests/review-sample.json"));
checkReview(sample, "sample");
const line = c => c.kind + " " + c.id + " " + c.from + ">" + c.to;
const same = (got, want, msg) => check(JSON.stringify(got.slice().sort()) === JSON.stringify(want.slice().sort()), msg + ": got " + JSON.stringify(got));

// 1. One reviewer: "correct" gives "reviewed", and only where every sign of the expression is reviewed too.
const one = plan(expressions, signs, [sample]);
same(one.changes.map(line), ["sign i development>reviewed", "sign help development>reviewed", "sign wait development>reviewed",
  "expression please-wait development>reviewed", "expression i-need-help development>reviewed"], "one reviewer");
const note = re => one.notes.some(n => re.test(n));
check(note(/i-do-not-need-help: wrong-order.*Suggested order: i not help/), "the wrong order and the suggested order are listed");
check(note(/do-you-need-help: face-needed/) && note(/sign thirst: unclear-movement/) && note(/sign forgive: wrong-sign/), "every problem is listed");
check(note(/i-am-thirsty: stays development .*sign thirst is development/), "an expression with an unclear sign stays development");
check(note(/welcome: stays development .*sign welcome is development/), "an expression with an unreviewed sign stays development");
check(note(/how-are-you: changed since/), "a verdict on an older sign order does not count");
check(note(/no-such-expression: not in the data/), "an unknown id is reported");
check(note(/sorry: no verdict.*made-up note without a verdict/), "a note without a verdict is kept visible");

// 2. Two different reviewers: "approved". The same reviewer twice: still "reviewed".
const second = Object.assign({}, sample, { reviewer: "TEST-B (made up)", date: "2027-02-01" });
same(plan(expressions, signs, [sample, second]).changes.filter(c => c.to === "approved").map(c => c.id), ["i", "help", "wait", "please-wait", "i-need-help"], "two reviewers");
for (const name of [" test-a (MADE UP) ", "T.E.S.T. A, made up"]) {
  const again = Object.assign({}, sample, { reviewer: name, date: "2027-02-01" });
  check(plan(expressions, signs, [sample, again]).changes.every(c => c.to === "reviewed"), "one reviewer twice is one reviewer, also typed as " + JSON.stringify(name));
}

// 3. A problem found later takes the state back to development, also from approved, and takes the expressions with it.
const approved = { expressions: expressions.map(e => Object.assign({}, e, { validation: "approved" })), signs: signs.map(s => Object.assign({}, s, { animation: "approved" })) };
const third = { format: "psl-review", version: 1, reviewer: "TEST-C (made up)", date: "2027-03-01", expressions: [],
  signs: [{ id: "help", label: "pk-hfad-1_help", frames: 42, verdict: "wrong-sign", note: "" }] };
same(plan(approved.expressions, approved.signs, [sample, second, third]).changes.filter(c => /help/.test(c.id)).map(line),
  ["sign help approved>development", "expression i-need-help approved>development", "expression i-do-not-need-help approved>development", "expression do-you-need-help approved>development"], "later problem");
// The same reviewer's newer verdict replaces the older one, whatever the order of the files.
const fixed = Object.assign({}, third, { date: "2027-04-01", signs: [Object.assign({}, third.signs[0], { verdict: "correct" })] });
check(!plan(approved.expressions, approved.signs, [fixed, sample, third, second]).changes.some(c => c.id === "help"), "a newer verdict replaces the older one");
// States come from the files given and from nothing else: a missing file lowers what it alone supported.
const alone = plan(approved.expressions, approved.signs, [sample]).changes.map(line);
check(alone.includes("sign wait approved>reviewed") && alone.includes("sign you approved>development") && alone.includes("expression sorry approved>development"), "a missing review file lowers the state: " + alone.length + " changes");
// A sign whose recording changed after the review goes back to development.
const rebuilt = approved.signs.map(s => s.id === "wait" ? Object.assign({}, s, { frames: 37 }) : s);
check(plan(approved.expressions, rebuilt, [sample, second]).changes.some(c => line(c) === "sign wait approved>development"), "a changed recording loses its state");

// 4. Bad files are refused.
[{}, Object.assign({}, sample, { reviewer: " " }), Object.assign({}, sample, { date: "10/01/2027" }), Object.assign({}, sample, { signs: [{ id: "i", verdict: "fine" }] })].forEach((bad, i) => {
  let threw = false;
  try { checkReview(bad, "bad"); } catch (e) { threw = true; }
  check(threw, "bad review file " + i + " must be refused");
});

// 5. Writing a state changes that one word of the real file text and nothing else.
const exprText = read("data/expressions.json"), vocabText = read("data/vocabulary.json");
const e2 = JSON.parse(setState(exprText, "good", "validation", "approved")).expressions, e1 = JSON.parse(exprText).expressions;
check(e2.find(e => e.id === "good").validation === "approved" && e2.every((e, i) => e.id === "good" || JSON.stringify(e) === JSON.stringify(e1[i])), "setState changes only the expression 'good'");
const v2 = JSON.parse(setState(vocabText, "i", "animation", "reviewed")).signs, v1 = JSON.parse(vocabText).signs;
check(v2.find(s => s.id === "i").animation === "reviewed" && v2.every((s, i) => s.id === "i" || JSON.stringify(s) === JSON.stringify(v1[i])), "setState changes only the sign 'i'");
check(setState(vocabText, "i", "animation", v1.find(s => s.id === "i").animation) === vocabText, "setState keeps the rest of the text byte for byte");

// 6. The command prints and writes nothing; with --write it refuses the made-up file.
const run = args => spawnSync(process.execPath, [path.join(root, "tools/apply-review.js")].concat(args), { encoding: "utf8" });
const dry = run([path.join(root, "tests/review-sample.json")]), wet = run([path.join(root, "tests/review-sample.json"), "--write"]);
check(dry.status === 0 && /Nothing written/.test(dry.stdout), "dry run: " + dry.stdout.slice(-200) + dry.stderr);
check(wet.status === 1 && /Refused: a test file/.test(wet.stdout), "--write must refuse a test file: " + wet.stdout.slice(-200));
check(read("data/expressions.json") === exprText && read("data/vocabulary.json") === vocabText, "the data files must be untouched");

// 7. tools/psl-review.html hosts the app's own player (character.js): every element the player looks up
//    must exist on the review page, and the page must offer exactly the verdicts the script knows.
const page = read("tools/psl-review.html"), ids = [...read("character.js").matchAll(/\bel\("(\w+)"\)/g)].map(m => m[1]);
check(ids.length >= 9, "character.js element ids not found (did el() change?)");
for (const id of new Set(ids)) { check(page.includes('id="' + id + '"'), "tools/psl-review.html has no element #" + id + " that character.js needs"); }
same([...page.matchAll(/\{ key: "([a-z-]+)"/g)].map(m => m[1]), VERDICTS, "verdicts on the review page");

console.log(`review tools: ${one.changes.length} changes and ${one.notes.length} notes from the made-up sample, ${new Set(ids).size} player elements checked, ${fail} failures`);
process.exit(fail ? 1 : 0);
