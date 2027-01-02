# Performance: what was measured and what was changed (Phase 12, 2027-01-02)

Machine: the development laptop (Core i3-1115G4, Intel UHD), Chrome headless with the
real graphics chip, local server. Other programs were using the CPU during the runs, so
the times are upper bounds and vary by 1 to 2 seconds from run to run.
Measure again with `node tests/perf-headless.js` (add `soft` for software GL).

## Numbers

| What | Measured |
|---|---|
| First paint | 0.6 s |
| Page load event | 1.3 to 2.3 s |
| Downloaded by the page before any click | 46 requests, 1.3 MB |
| Downloaded in the background for offline use | about 48 MB (tracker 30 MB, ASL hand model 16 MB, gallery 1.9 MB, clips 1.2 MB, character 1.6 MB) |
| Speech model, first click on Speak only | 68 MB, load 18 to 27 s |
| Tracker, first frame after a cold start | 18 to 21 s |
| Tracker, each later frame | 107 to 112 ms (about 9 per second) |
| One classification against the whole dictionary, in the browser | 58 to 64 ms |
| Process Video, 1.7 s sample clip (42 frames) | 8 to 9 s |
| Process Video, 2.4 s sample clip (61 frames) | 11 to 13 s |
| Character | 59 to 60 frames per second (Phase 9) |
| JS heap after the whole browser test | 26 to 36 MB |

## Changed

1. **Process Video froze for up to 12 s after the last frame.** Since Phase 10 every
   classification compares with 785 dictionary signs, and the whole-video analysis
   asked up to 98 times per movement. Now: the first recognised window is the answer;
   trimmed windows check the cheap end pose before the dictionary; the sign that
   rejected the last window is tried first. Same 48 test clips: worst case 11.7 s to
   0.5 s, median 0.15 s. The recognition study gives the same numbers as before.
   `tests/matcher-baseline.js` now fails if a clip needs more than 10 classifications.
2. **The tracker was rebuilt before every Process Video** (`tracker.reset()`, 2.3 s
   measured alone). It now gets the first frame three times instead (0.3 s). The three
   sample clips keep their scores. In the whole run the gain is inside the noise.
3. The browser test can use the real graphics chip (`--gpu`): the three sample clips
   take 30 s instead of 13 minutes. `--quick --only thirst` runs one clip.

## Measured and left alone

- **Analysing every second video frame** (0.08 s steps): 25 to 30% faster, but Welcome
  moved from 0.31 to 0.35 (limit 0.55) with only 12 hand frames. Not worth the risk.
- **Where Process Video spends its time:** about 110 ms tracking and 90 ms play, pause
  and copy per frame. The play-and-pause walk exists because recorded WebM clips cannot
  seek, so it stays.
- **The 16 MB ASL hand model in the offline download.** A visitor who never opens ASL
  mode still downloads it. Dropping it from the precache would save a third of the
  background download; ASL mode would then work offline only after one online use.
  This is an owner decision.
- **A lighter tracker model** would be faster but the reference signs were measured
  with the full model; not tried without recordings to check accuracy.

## Not measured

Phone hardware, battery use, a camera running for a long time, and the speech model and
the tracker working at the same moment.
