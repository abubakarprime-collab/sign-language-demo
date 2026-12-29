# Linguistic validation of the signing character

State on 2026-12-29: **no review has taken place and no reviewer is available.** All 24
expressions are `validation: development` and all 65 signs are `animation: development`.
The review page has only been driven by an automated test. Nothing in the app may claim
correct PSL, and the visible development notices stay.

This file is the procedure for the day a reviewer is available, and the list of questions
that are already known and that only a signer can answer.

## 1. What a review checks, and what it does not

Checked: for each of the 24 expressions, whether the character signs that meaning the way
PSL signers do (which signs, in which order, with which face and head movement), and for
each of the 22 single signs used, whether it is the PSL sign for its words and is readable.

Not checked by this procedure:
- Whether a Deaf person understands the character without being told the meaning first.
  The reviewer sees the English and Urdu text before the signs. A blind test with other
  Deaf users is a separate step (master spec section 14: validate usability with actual users).
- The 43 vocabulary signs that no expression uses. They stay `development`.
- Camera recognition (Direction A). That is Phase 10 and needs recordings, not opinions.

## 2. The three states

| State | Meaning | Who can give it |
|---|---|---|
| `development` | Nobody qualified has confirmed it, or a reviewer found a problem, or it changed after its review. | default |
| `reviewed` | Exactly one qualified reviewer marked it **correct** in its present form. | one reviewer |
| `approved` | Two different qualified reviewers, in separate sittings, each without seeing the other's verdicts, marked it **correct** in its present form, and no reviewer's latest verdict on it is a problem. | two reviewers |

Rules that hold for every state:
- A state belongs to a form: for an expression the sign ids in order plus the face marker
  (`nonmanual`); for a sign its dictionary recording (label and frame count). A verdict on
  an older form does not count.
- An expression is never above the weakest sign in it. "Correct" on *I need help* gives
  `reviewed` only if I and HELP are `reviewed` too.
- One problem verdict from any reviewer puts the item back to `development`. If the fix
  leaves the form as it was (a change in the motion code or a face rule), it stays there
  until that same reviewer marks the item correct in a later review. If the fix changes
  the form (another sign order, sign or marker), the verdict was given on the old form and
  no longer counts: the new form starts with no verdict at all, and other reviewers alone
  can bring it to `reviewed` or `approved`.
- The same person reviewing twice is one reviewer. The script can only compare the typed
  names: it ignores capitals, spaces and punctuation ("HT" and "H.T." are one reviewer),
  but "HT" and "Hamza T" count as two. Before any `--write`, the maintainer reads the
  "Review by ..." lines the script prints, checks them against the log in section 8, and
  makes the name identical in every file from the same person.
- `approved` is the rule proposed here (2026-12-29). The master spec asks for the three
  states but does not define them; the owner can change the rule before the first review.
- `approved` means approved by these reviewers for their variety of PSL (see 6.F). It is
  never "correct PSL everywhere".

## 3. Who can review

A reviewer must be all of this:
- Deaf, and a fluent everyday PSL signer (PSL is their first or main language).
- Preferably someone who teaches PSL or works at a Deaf school or Deaf organisation.
- Not one of the people who built this app.

A hearing interpreter or family member can help with reading the English or Urdu text and
with the computer, but the verdict is the Deaf reviewer's. A hearing person's opinion, a
dictionary, a video from the internet or an AI model never gives `reviewed`.

Before the review, tell the reviewer (in PSL through an interpreter if possible, or in
writing) what the app is, that the character is unfinished, and that the file with their
name or initials will be kept in the project, which is public on GitHub. Initials are
enough. Never invent a reviewer, a verdict or a date (master spec section 18).

The tools cannot check who a reviewer is. The maintainer is responsible for that and
records it in the log at the end of this file.

## 4. How to run a review (about 45 to 60 minutes for 46 items; not measured)

Developer, before the reviewer arrives:
1. A laptop with Chrome or Edge in a normal window; a wide screen shows the character and
   the verdicts side by side.
2. Start the local server (`start-demo.bat`) and open
   `http://127.0.0.1:8000/tools/psl-review.html`. The first item must play. The page runs
   the app's own player, so it shows what the app shows.
3. Run `node tests/review-check.js`. It fails if the page no longer fits the player.
4. Do not explain the expected answer for any item.

Reviewer, on the page:
1. For each item: watch (Replay, Pause, Speed 0.5x to 1x, Full screen), choose one verdict,
   add a note if wanted, press Next (or Enter). Notes can be in Urdu or English.
2. First the 24 expressions, then the 22 single signs. The lists below the player show
   what is done; any item can be opened again and changed.
3. At the end: type name or initials and the date, press "Download review file".

Nothing is uploaded or stored by the page. The answers exist only in the open page until
the file is downloaded, so the page must not be closed or reloaded before that (the
browser asks before leaving). A review cannot be continued from a downloaded file.

Developer, afterwards:
1. With the reviewer's agreement, put the file in `docs/reviews/` (create the folder) and
   add a line to the log in section 8.
2. `node tools/apply-review.js docs/reviews/*.json` prints the state changes and every
   problem and note. It writes nothing.
3. Fix what was found (section 5). Changed items need a new review.
4. Only after the owner agrees, and after checking the reviewer names (section 2): add
   `--write` to change the states in
   `data/expressions.json` and `data/vocabulary.json`, then run
   `node tests/translate-check.js` and `node tests/data-check.js`.
5. Before the first `--write`: the app's notices are fixed text today. The character panel
   always says "Development: not reviewed by a Deaf PSL signer" and the conversation note
   only knows `development`. They must first be made to follow the state of the item shown,
   so that a `reviewed` item says "reviewed by one Deaf PSL signer" and nothing stronger.
   This is not built, because there is nothing reviewed to show.

## 5. The five verdicts

Choose the most serious one; name any other problem in the note. An item with a problem
always comes back for another review after the fix, so nothing is lost by choosing one.

| Verdict (key in the file) | Reviewer means | What the developer does |
|---|---|---|
| Correct (`correct`) | PSL signers sign it this way and would understand it. | Nothing. Counts towards `reviewed` / `approved`. |
| Wrong order (`wrong-order`) | Right signs, wrong order. The right order is in the "correct sign order" box. | Change `signs` in `data/expressions.json` by hand. New review. |
| Wrong sign (`wrong-sign`) | A sign does not mean this, or a sign is missing or too many. On a single sign: it is not the PSL sign for its words. | Use another dictionary sign, or remove the expression until a correct sign exists. Never patch it with a similar word. New review. |
| Unclear movement (`unclear-movement`) | Right signs, but the character's hands or arms are hard to read. | Fix the motion code or the recording (`sign-motion.js`, `tools/build_signs.py`). New review of every item that looks different afterwards. |
| Face or head needed (`face-needed`) | The hands are right, but the face or head movement the meaning needs is missing or wrong. | Change the face rule in `character.js`, or mark the expression as not signable by this character. New review. |

Single signs have no "wrong order". A note without a verdict changes no state but is
printed by the script.

`tools/apply-review.js` never changes a sign order or a recording. It only sets states.
It works every state out again from the review files it is given and from nothing else:
give it all files that still count, every time. A file that is left out lowers what it
alone supported (the dry run shows this before anything is written).

If the motion code changes after a review so that reviewed items look different, the
script cannot see that. Move the outdated review files to `docs/reviews/superseded/`
(do not delete them) and run the script again without them.

The file `tests/review-sample.json` is made up for the test. The script refuses to write it.

## 6. Questions only a signer can answer (known on 2026-12-29)

The sign order of every expression was proposed by a hearing developer from the Urdu and
English wording. None of it has been confirmed.

### A. Sign order and sign choice of each expression

14 of the 24 expressions have more than one sign; their order is the first thing to check.

| Expression | Signs the character makes | Open question |
|---|---|---|
| I need help. | I + HELP | Is a NEED or WANT sign required? Is I signed, and first? |
| Do you need help? | YOU + HELP (question) | Order. Is the question carried by the face alone? |
| I do not need help. | I + HELP + NOT (negation) | Where does NOT go? Is NOT the right negative for "do not need"? |
| Can I help you? | I + YOU + HELP (question) | Does HELP move from the signer to the other person instead of signing I and YOU? The recording is the dictionary form with no direction. |
| I am thirsty. | I + THIRST | Is I signed? |
| Would you like something to drink? | YOU + BEVERAGE (question) | Does the dictionary sign BEVERAGE (Urdu: sharbat) mean any drink, or one kind? Is a DRINK or WANT sign needed? |
| Would you like tea? | YOU + TEA (question) | Same: is DRINK or WANT needed? |
| What is your name? | one recorded phrase | The dictionary recorded the whole phrase as one clip. Is it natural? The face of that recording is not shown and no face rule is applied. |
| How are you? | YOU + HOW (question) | See B. Is there a fixed greeting sign instead? |
| I am fine. | I + GOOD | Is GOOD what people sign for "fine"? |
| Please wait. | WAIT | Is one sign a polite request? |
| Please repeat. | AGAIN | Same. |
| I am ill. | I + ILL | The vocabulary also has UNWELL and PATIENT. Which one is everyday use? |
| Do you need a doctor? | YOU + DOCTOR (question) | Is the dictionary's "doctor (physician)" the everyday DOCTOR? |
| It is an emergency. | EMERGENCY | Understood as a statement on its own? |
| Call an ambulance. | AMBULANCE | Is a CALL sign needed? |
| I need the washroom. | I + WASHROOM | Order; NEED or GO required? |
| Good. | GOOD | Shown for the Urdu "theek hai" (OK). Is GOOD the sign for agreeing? |
| No. | NOT (negation) | Is NOT also the answer "no", or is there a separate NO sign? |
| Sorry. | FORGIVE | Is FORGIVE what a person signs to apologise? |
| Welcome. | WELCOME | The dictionary label is "welcome (reception)", Urdu "istiqbal". Is it the greeting? |
| Hurry. | HURRY | The vocabulary also has QUICK. Which one is the request? |
| I am worried. | I + WORRY | Is I signed? |
| I am sad. | I + UNHAPPY | Is UNHAPPY the sign for sad (udaas)? |

Also: the character uses the formal YOU (dictionary label "aap"). The vocabulary has an
informal one ("tm") too. Which should a stranger use?

### B. The masculine HOW sign

The only HOW in the dictionary selection is labelled "kesa" (masculine singular in Urdu;
Urdu also has "kaisi" and "kaise"). "How are you?" (Urdu "aap kaise hain") uses it.
Does PSL have one HOW sign for everyone? Is this that sign? Is it used in the greeting?

### C. No WATER sign and no WHERE sign

The 65-sign starter vocabulary has neither. So "Would you like water?" and "Where is the
washroom?" cannot be signed; the app says there is no PSL expression and offers the drink
and tea questions. Needed from a signer: the PSL signs for WATER and WHERE. Needed from a
developer first: check whether the full dictionary (788 signs) has them under another
label (not checked for this file). A missing sign is never replaced by a similar one.

### D. Question marking

The recordings contain no face. The character raises the eyebrows and tilts the head
forward by a developer's rule on the 6 expressions marked `question` (all yes/no
questions plus "How are you?"). The rule starts as the hands rise for the first sign, is
strongest on the last sign, and ends when the hands of the last sign start to go down.
"What is your name?" has no rule at all.
- How does PSL mark a yes/no question, and how a question with WHAT, HOW, WHERE?
  (In several sign languages the two differ; the rule here treats them alike.)
- From which sign to which sign does the marking last? Is the last sign held?
- Is a question sign (for example KYA) added at the start or the end?
- Can this simple face show it at all, or do these expressions need a real face?

### E. Negation

"I do not need help." and "No." use the dictionary sign NOT, and the character shakes its
head by a developer's rule while the hands are up for NOT (not while they rise or go down).
- Is the head shake needed, optional or wrong? Over which signs? Does it start and end
  with the hands, or earlier or later?
- Does NOT come last? Is there a different sign for "do not need / do not want"?

### F. Regional variation

All recordings are from one school (Hamza Foundation Academy for the Deaf, Lahore) and one
performer per sign. PSL differs between cities and schools.
- Where did the reviewer learn PSL (city, school)? Record it in the log.
- For each "wrong sign": is it wrong, or is it a Lahore sign the reviewer's region signs
  differently? Ask the reviewer to say so in the note.
- A second reviewer from another region is worth more than a second one from the same school.

### G. Movement

- The character blinks once when the hands go down after the last sign (never in a
  question), by a developer's rule. The review page says so on every item it applies to.
  Is a blink there neutral, or does it mean something in PSL (for example the end of a
  phrase)? Should it be removed?
- Are the joins between two signs natural, or do the hands rest too long in between?
- Is 1x speed natural? Too fast for a learner?
- Mouth patterns are not shown at all. Which of these signs need one?
- The character signs with the hands as recorded and cannot switch hands. Does any sign
  look left-handed or mirrored?

## 7. Limits of this procedure

- One reviewer is one opinion. `reviewed` says exactly that.
- The reviewer judges a mannequin with stick fingers and a rule-driven face, knowing the
  meaning in advance. "Correct" means "this is how it is signed", not "everyone will
  understand this character".
- Some recorded hands are flat: where the performer's hand was edge-on to the camera the
  tracker lost its width (the pointing hand of I for the whole sign, the left hand of TEA,
  parts of WELCOME). The character shows them as a thin hand with the fingers in one line.
  This is in the recordings and is not repaired; "unclear movement" is the verdict for it.
- The Urdu labels on the review page were written by the developer and have not been
  checked by a native Urdu reader.
- The review page was tested in headless Chrome with software rendering only. A person has
  not yet done a review with it.

## 8. Review log

| Date | Reviewer (name or initials) | Deaf PSL signer, where learned | File in `docs/reviews/` | Result |
|---|---|---|---|---|
| (none yet) | | | | |
