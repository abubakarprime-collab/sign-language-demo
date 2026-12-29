// tools/apply-review.js
// Turns review files exported by tools/psl-review.html into validation states.
// Rules are in docs/VALIDATION.md. Run:
//   node tools/apply-review.js <review.json> [more.json ...]            prints the changes, writes nothing
//   node tools/apply-review.js <review.json> [more.json ...] --write    also changes the two data files
// Give ALL review files that still count, every time (docs/reviews/*.json): every state
// is worked out again from the files given and from nothing else. An item that no given
// file calls correct goes back to "development"; "approved" needs both reviewers' files.
//  - sign:       "animation" in data/vocabulary.json
//  - expression: "validation" in data/expressions.json
// The sign order and the sign recordings are never changed here: a developer
// fixes what a reviewer found by hand, and the fixed item is reviewed again.
const fs = require("fs"), path = require("path");
const root = path.join(__dirname, "..");
const STATES = ["development", "reviewed", "approved"];
const VERDICTS = ["correct", "wrong-order", "wrong-sign", "unclear-movement", "face-needed"];

// What a verdict was given on. A verdict on other content than today's does not count.
const expressionContent = e => JSON.stringify([e.signs, e.nonmanual || null]);
const signContent = s => JSON.stringify([s.label, s.frames]);

function checkReview(r, name) {
  const bad = why => { throw new Error(name + ": " + why); };
  if (!r || r.format !== "psl-review" || r.version !== 1) { bad("not a version 1 review file from tools/psl-review.html"); }
  if (typeof r.reviewer !== "string" || !r.reviewer.trim()) { bad("no reviewer name"); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date)) { bad("date must be YYYY-MM-DD"); }
  if (!Array.isArray(r.expressions) || !Array.isArray(r.signs)) { bad("needs the lists 'expressions' and 'signs'"); }
  for (const x of r.expressions.concat(r.signs)) {
    if (typeof x.id !== "string" || !(x.verdict === null || VERDICTS.includes(x.verdict))) { bad("bad entry " + JSON.stringify(x).slice(0, 80)); }
  }
}

// expressions, signs: the lists from the two data files. reviews: parsed review files.
// Returns { changes: [{ kind, id, from, to, why }], notes: [text] }. Changes nothing.
function plan(expressions, signs, reviews) {
  const changes = [], notes = [];
  reviews = reviews.slice().sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);   // oldest first; each reviewer's last verdict counts

  // State of one item from the verdicts on its present content.
  function decide(kind, item, content) {
    const latest = new Map();
    for (const r of reviews) {
      for (const x of r[kind + "s"]) {
        if (x.id !== item.id) { continue; }
        const said = (x.note ? " Note: " + x.note : "") + (x.order ? " Suggested order: " + x.order : "");
        const who = r.reviewer.trim() + " (" + r.date + ")";
        if (!x.verdict) { if (said) { notes.push(kind + " " + x.id + ": no verdict from " + who + "." + said); } continue; }
        const reviewed = kind === "sign" ? signContent(x) : expressionContent(x);
        if (reviewed !== content) { notes.push(kind + " " + x.id + ": changed since " + who + " saw it, that verdict (" + x.verdict + ") does not count"); continue; }
        // One person is one reviewer however the name was typed: only its letters and digits count ("HT" = "h.t.").
        latest.set(r.reviewer.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ""), { verdict: x.verdict, who: who, said: said });
      }
    }
    const all = [...latest.values()], problems = all.filter(v => v.verdict !== "correct");
    for (const p of problems) { notes.push(kind + " " + item.id + ": " + p.verdict + ", " + p.who + "." + p.said); }
    for (const v of all) { if (v.verdict === "correct" && v.said) { notes.push(kind + " " + item.id + ": correct, " + v.who + "." + v.said); } }
    if (problems.length) { return { state: "development", why: problems.map(p => p.verdict + " by " + p.who).join("; ") }; }
    if (!all.length) { return { state: "development", why: "no verdict on its present form in the files given" }; }
    return { state: STATES[Math.min(all.length, 2)], why: "correct by " + all.map(v => v.who).join(" and ") };
  }
  function known(kind, list) {
    const ids = new Set(list.map(x => x.id));
    for (const r of reviews) { for (const x of r[kind + "s"]) { if (!ids.has(x.id)) { notes.push(kind + " " + x.id + ": not in the data, ignored (" + r.reviewer.trim() + ", " + r.date + ")"); } } }
  }

  known("sign", signs);
  known("expression", expressions);
  const signState = {};
  for (const s of signs) {
    const d = decide("sign", s, signContent(s));
    signState[s.id] = d.state;
    if (d.state !== s.animation) { changes.push({ kind: "sign", id: s.id, from: s.animation, to: d.state, why: d.why }); }
  }
  for (const e of expressions) {
    const d = decide("expression", e, expressionContent(e));
    let state = d.state, why = d.why;
    // An expression is never above the weakest sign in it.
    for (const id of e.signs) {
      if (STATES.indexOf(signState[id]) < STATES.indexOf(state)) { state = signState[id]; why += "; but its sign " + id + " is " + state; }
    }
    if (state !== e.validation) { changes.push({ kind: "expression", id: e.id, from: e.validation, to: state, why: why }); }
    else if (d.state !== state) { notes.push("expression " + e.id + ": stays " + state + " (" + why + ")"); }
  }
  return { changes: changes, notes: notes };
}

// The file text with the state of one entry replaced; the rest of the text is untouched.
function setState(text, id, field, state) {
  const at = text.indexOf('"id": ' + JSON.stringify(id));
  const re = new RegExp('"' + field + '": "[a-z]+"', "g");
  re.lastIndex = Math.max(at, 0);
  const m = re.exec(text);
  if (at < 0 || !m) { throw new Error("cannot find " + field + " of " + id); }
  return text.slice(0, m.index) + '"' + field + '": "' + state + '"' + text.slice(m.index + m[0].length);
}

function main(args) {
  const write = args.includes("--write"), files = args.filter(a => a !== "--write");
  if (!files.length) { console.log("Usage: node tools/apply-review.js <review.json> [more.json ...] [--write]"); return 1; }
  const exprPath = path.join(root, "data/expressions.json"), vocabPath = path.join(root, "data/vocabulary.json");
  let exprText = fs.readFileSync(exprPath, "utf8"), vocabText = fs.readFileSync(vocabPath, "utf8");
  const expressions = JSON.parse(exprText).expressions, signs = JSON.parse(vocabText).signs;
  const reviews = files.map(f => { const r = JSON.parse(fs.readFileSync(f, "utf8")); checkReview(r, f); return r; });
  for (const r of reviews) {
    console.log("Review by " + JSON.stringify(r.reviewer.trim()) + " on " + r.date + ": " + r.expressions.length + " expressions, " + r.signs.length + " signs" + (r.test ? " (TEST FILE, made up)" : ""));
  }
  const p = plan(expressions, signs, reviews);
  for (const c of p.changes) { console.log(c.kind.padEnd(11) + c.id.padEnd(28) + (c.from + " -> " + c.to).padEnd(27) + c.why); }
  if (p.notes.length) { console.log("Notes:"); p.notes.forEach(n => console.log("  " + n)); }
  if (!write) { console.log(p.changes.length + " changes. Nothing written (add --write to change the data files)."); return 0; }
  // Made-up reviewers must never reach the data (master spec: never fabricate reviewers).
  if (reviews.some(r => r.test)) { console.log("Refused: a test file cannot be written to the data."); return 1; }
  for (const c of p.changes) {
    if (c.kind === "sign") { vocabText = setState(vocabText, c.id, "animation", c.to); } else { exprText = setState(exprText, c.id, "validation", c.to); }
  }
  // Read the new text back: exactly the planned states, or nothing is written.
  const want = (kind, x, field) => (p.changes.find(c => c.kind === kind && c.id === x.id) || { to: x[field] }).to;
  const ok = JSON.parse(exprText).expressions.every((e, i) => e.validation === want("expression", expressions[i], "validation"))
    && JSON.parse(vocabText).signs.every((s, i) => s.animation === want("sign", signs[i], "animation"));
  if (!ok) { console.log("Refused: the edited text does not match the plan. Nothing written."); return 1; }
  fs.writeFileSync(exprPath, exprText);
  fs.writeFileSync(vocabPath, vocabText);
  console.log(p.changes.length + " changes written. Now run: node tests/translate-check.js ; node tests/data-check.js");
  return 0;
}

if (require.main === module) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.log("Error: " + e.message); process.exit(1); }
} else { module.exports = { plan: plan, setState: setState, checkReview: checkReview, VERDICTS: VERDICTS }; }
