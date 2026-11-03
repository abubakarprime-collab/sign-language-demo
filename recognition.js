// recognition.js
// Recognition for 5 ASL fingerspelling letters: A, B, L, V, Y
//
// How it works, honestly:
// 1. Google's MediaPipe Hands library (pretrained, not trained by us)
//    finds 21 landmarks (points) on the hand in the photo.
// 2. OUR rules below check which fingers are extended or folded,
//    plus where the thumb is, and match that pattern to one letter.
// 3. If the pattern matches no letter exactly, we return "uncertain".
//    We never guess the closest letter.

let handsInstance = null;
let pendingResolve = null;
let pendingTimer = null;

function getHands() {
  if (typeof Hands === "undefined") {
    throw new Error("MediaPipe Hands library is not loaded.");
  }
  if (!handsInstance) {
    handsInstance = new Hands({
      locateFile: function (file) {
        return "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/" + file;
      }
    });
    handsInstance.setOptions({
      maxNumHands: 1,
      modelComplexity: 1,
      minDetectionConfidence: 0.5,
      minTrackingConfidence: 0.5
    });
    handsInstance.onResults(handleHandResults);
  }
  return handsInstance;
}

function handleHandResults(results) {
  if (!pendingResolve) { return; }
  const resolve = pendingResolve;
  pendingResolve = null;
  if (pendingTimer) { clearTimeout(pendingTimer); pendingTimer = null; }

  let allLandmarks = null;
  if (results.multiHandWorldLandmarks && results.multiHandWorldLandmarks.length > 0) {
    allLandmarks = results.multiHandWorldLandmarks;
  } else if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    allLandmarks = results.multiHandLandmarks;
  }

  if (!allLandmarks) {
    resolve({ status: "no-hand" });
    return;
  }

  const letter = classifyASLLetter(allLandmarks[0]);
  if (letter) {
    resolve({ status: "detected", letter: letter });
  } else {
    resolve({ status: "uncertain" });
  }
}

// Called by app.js when the user clicks Recognise Sign.
window.recogniseSignFromImage = function (imageElement) {
  return new Promise(function (resolve) {
    try {
      const hands = getHands();
      pendingResolve = resolve;
      pendingTimer = setTimeout(function () {
        if (pendingResolve) {
          pendingResolve = null;
          resolve({ status: "error" });
        }
      }, 30000);
      hands.send({ image: imageElement });
    } catch (error) {
      if (pendingTimer) { clearTimeout(pendingTimer); pendingTimer = null; }
      pendingResolve = null;
      resolve({ status: "error" });
    }
  });
};

// --- Our letter rules ---

function distance(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = (a.z || 0) - (b.z || 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

// A finger is extended if its tip is clearly farther from the wrist
// than both of its middle joints.
function isFingerExtended(lm, tipIndex, pipIndex, dipIndex) {
  const wrist = lm[0];
  return distance(lm[tipIndex], wrist) > distance(lm[pipIndex], wrist) * 1.08
      && distance(lm[tipIndex], wrist) > distance(lm[dipIndex], wrist);
}

function classifyASLLetter(lm) {
  if (!lm || lm.length < 21) { return null; }

  const handSize = distance(lm[0], lm[9]); // wrist to middle-finger base
  if (handSize === 0) { return null; }

  const indexExtended  = isFingerExtended(lm, 8, 6, 7);
  const middleExtended = isFingerExtended(lm, 12, 10, 11);
  const ringExtended   = isFingerExtended(lm, 16, 14, 15);
  const pinkyExtended  = isFingerExtended(lm, 20, 18, 19);

  // Thumb: compare how far the thumb TIP (4) is from the little-finger
  // base (17) versus the thumb's own middle joint (3).
  // Thumb folded across the palm  -> tip moves TOWARD the little finger (low ratio)
  // Thumb up alongside / out      -> tip moves AWAY from it (high ratio)
  const thumbRatio = distance(lm[4], lm[17]) / distance(lm[3], lm[17]);

  // V needs the two raised fingers clearly separated (not a "U").
  const vSpread = distance(lm[8], lm[12]) > handSize * 0.22;

  // Letter A: all fingers folded, thumb up alongside the fist
  if (!indexExtended && !middleExtended && !ringExtended && !pinkyExtended) {
    return thumbRatio > 1.05 ? "A" : null;
  }

  // Letter B: all four fingers extended, thumb folded across the palm
  if (indexExtended && middleExtended && ringExtended && pinkyExtended) {
    return thumbRatio <= 1.05 ? "B" : null;
  }

  // Letter L: index only, thumb out to the side
  if (indexExtended && !middleExtended && !ringExtended && !pinkyExtended) {
    return thumbRatio > 1.10 ? "L" : null;
  }

  // Letter V: index + middle extended and separated, thumb not out
  if (indexExtended && middleExtended && !ringExtended && !pinkyExtended) {
    return (thumbRatio <= 1.10 && vSpread) ? "V" : null;
  }

  // Letter Y: little finger only, thumb out to the side
  if (!indexExtended && !middleExtended && !ringExtended && pinkyExtended) {
    return thumbRatio > 1.10 ? "Y" : null;
  }

  // Any other finger pattern is not one of our 5 letters
  return null;
}
