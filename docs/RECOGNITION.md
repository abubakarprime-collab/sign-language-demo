# Sign recognition: how it decides and what was measured (Phase 10, 2027-01-02)

Read this before changing anything in `psl-matcher.js`.

## What is not known

No recording of any other signer exists in this project. Every number below comes from
the HFAD dictionary itself: one performer per sign. "Different signer" means a reference
recording changed by rule (`perturb` in `tools/recognition-study.js`); the sizes of those
changes are assumptions. Real accuracy is unknown until the team records consented takes
of other people (`docs/DECISIONS.md` D5). The limits below were set without them.

## What was wrong before

1. **Frame shape.** MediaPipe gives landmarks as fractions of the frame's width and
   height. The reference signs were measured on 4:3 video, so a 16:9 webcam or a portrait
   phone video made every sign look stretched or squashed. `psl.js` `normaliseFrame` now
   brings every frame to the 4:3 proportions first.
2. **Too few rejection signs.** Only 9 hand-picked PSL signs stood between "some other
   sign" and a result. Of the 785 other dictionary signs, the old matcher named 25 (3.2%)
   as Help, Thirsty or Welcome when given the dictionary recording itself.
3. **The distance looked at the wrong things.** All 75 points counted equally, legs
   included, and the hands only by where they were, not by their shape. The PSL sign NAME
   scored 0.079 against a supported sign (limit 0.30) and was rejected only because it
   happened to be one of the 9.

## How it decides now

- Per frame: elbows and wrists (position), plus each hand's 20 points relative to its
  wrist, divided by the hand's own size (shape). Distance = half the position difference
  + the shape difference of each hand; a hand seen on one side only costs 0.5.
- DTW (band 5) over 28 frames, as before, also on a mirrored copy.
- `data/psl-gallery.bin`: the 785 other dictionary signs in that packed form
  (785 x 28 frames x 88 bytes = 1.9 MB, built by `tools/build-gallery.js`, loaded with the
  tracker, cached for offline use). They are never shown as results.
- A supported sign is accepted only if its distance is below 0.55, below 95% of the
  distance to every other sign (supported or not), and the final pose matches the
  reference (unchanged rule, 0.22). Without the gallery file nothing is accepted.
- An uncertain result no longer names a "closest sign" when another dictionary sign was
  as close (`psl-video.js` `closestSign`).

## Measured (run `node tools/recognition-study.js <csv folder>`)

Supported signs: the 3 template recordings and their independent 3D measurement, 25
rule-made signers each (150 trials; 6 for "same take"). Unlisted signs: each of the 785
other signs, taken out of the gallery, one rule-made signer each.

| Condition | Old: recognised | Old: unlisted accepted | New: recognised | New: unlisted accepted |
|---|---|---|---|---|
| Same take | 100% | 25 (3.2%) | 100% | 1 (0.1%) |
| Arm position, proportions, timing differ | 82% | 20 (2.5%) | 90% | 0 |
| Hand turned, fingers differ | 99% | 28 (3.6%) | 84% | 1 (0.1%) |
| Both differ | 82% | 27 (3.4%) | 65% | 0 |
| Both differ a lot | 58% | 19 (2.4%) | 30% | 0 |

No trial named a wrong supported sign, old or new. One classification takes 7 ms on
average and 227 ms at most in Node on the development laptop.

Reading it honestly: wrong answers for other signs fell from about 3% to about 0.1%.
The price is more "Uncertain" when the hand shape differs from the reference performer,
because the hand shape is now what tells signs apart. Thirsty is the weakest (19 of 50
when both differ): a one-handed sign at the throat that many dictionary signs resemble.
Looser limits were tried (margin 1.0 gives 67% when both differ) but accepted 3 to 4
unlisted signs per 785, so they were not used.

Other findings kept for later work:
- The same recording measured in 2D and in 3D agrees to 0.07-0.15 on the new distance
  once the 4:3 correction is applied, so the 3D sign files work as a second measurement
  in `tests/matcher-baseline.js`.
- The end-of-sign rule cannot catch a Thirsty that stops early: the hand is at the
  throat from start to end.
- The dictionary sign CELEBRATION is accepted as Help when it is removed from
  the gallery. In the app it is in the gallery, so it is rejected.

## Next, when people are available

Record 3 signs x 3 people x 3 takes (landmarks only, with consent), run them through
`pslClassify`, and only then move the limits. Until then treat 0.55 / 0.95 as provisional.
