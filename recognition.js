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
//
// Reliability notes (review update):
// - Every request gets an ID. Only the newest request may deliver a
//   result; a late callback from an older request is ignored, so a
//   result can never appear against a newer photo.
// - The promise returned by hands.send() is always caught, so engine
//   failures resolve immediately with a specific error kind instead
//   of surfacing only when the 30s timeout fires.
// - Timers and pending state are cleaned up on success, failure and
//   timeout alike.
// - Possible outcomes: detected / no-hand / uncertain / stale, or
//   error with kind: "network" (library download problem),
//   "webgl" (device/browser cannot provide WebGL graphics),
//   "timeout", or "engine" (any other recognition-engine failure).

let handsInstance = null;
let requestCounter = 0;
let pendingRequest = null; // { id, resolve, timer }

function getHands() {
  if (typeof Hands === "undefined") {
    // The library script itself failed to load: a download problem.
    const err = new Error("MediaPipe Hands library failed to load (network).");
    err.kindHint = "network";
    throw err;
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

// The MediaPipe engine needs WebGL on many devices/browsers. Check for
// it up front so the visitor gets a clear message instead of a hang or
// an unexplained failure.
function isWebGLAvailable() {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!context) { return false; }
    const loseExt = context.getExtension && context.getExtension("WEBGL_lose_context");
    if (loseExt) { loseExt.loseContext(); }
    return true;
  } catch (e) {
    return false;
  }
}

function classifyEngineError(error) {
  if (error && error.kindHint) { return error.kindHint; }
  const message = String((error && error.message) || error || "").toLowerCase();
  if (message.indexOf("webgl") !== -1) { return "webgl"; }
  if (
    message.indexOf("fetch") !== -1 ||
    message.indexOf("network") !== -1 ||
    message.indexOf("failed to load") !== -1 ||
    message.indexOf("load failed") !== -1 ||
    message.indexOf("404") !== -1 ||
    message.indexOf("url") !== -1
  ) { return "network"; }
  return "engine";
}

function clearPending() {
  if (pendingRequest && pendingRequest.timer) {
    clearTimeout(pendingRequest.timer);
  }
  pendingRequest = null;
}

function settleRequest(id, outcome) {
  if (!pendingRequest || pendingRequest.id !== id) { return false; }
  const resolve = pendingRequest.resolve;
  clearPending();
  resolve(outcome);
  return true;
}

function handleHandResults(results) {
  if (!pendingRequest) { return; } // Late callback: nobody is waiting. Ignore.
  const id = pendingRequest.id;

  let allLandmarks = null;
  if (results.multiHandWorldLandmarks && results.multiHandWorldLandmarks.length > 0) {
    allLandmarks = results.multiHandWorldLandmarks;
  } else if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
    allLandmarks = results.multiHandLandmarks;
  }

  if (!allLandmarks) {
    settleRequest(id, { status: "no-hand" });
    return;
  }

  const letter = classifyASLLetter(allLandmarks[0]);
  if (letter) {
    settleRequest(id, { status: "detected", letter: letter });
  } else {
    settleRequest(id, { status: "uncertain" });
  }
}

// Called by app.js when the user clicks Recognise Sign.
window.recogniseSignFromImage = function (imageElement) {
  const id = ++requestCounter;

  return new Promise(function (resolve) {
    // A newer request supersedes any older one still waiting: resolve
    // the old one as "stale" so its caller knows to ignore it.
    if (pendingRequest) {
      const oldResolve = pendingRequest.resolve;
      clearPending();
      oldResolve({ status: "stale" });
    }

    if (!isWebGLAvailable()) {
      resolve({ status: "error", kind: "webgl" });
      return;
    }

    const timer = setTimeout(function () {
      settleRequest(id, { status: "error", kind: "timeout" });
    }, 30000);

    pendingRequest = { id: id, resolve: resolve, timer: timer };

    let sendResult;
    try {
      const hands = getHands();
      sendResult = hands.send({ image: imageElement });
    } catch (error) {
      settleRequest(id, { status: "error", kind: classifyEngineError(error) });
      return;
    }

    // hands.send() returns a promise in this library version. Catch any
    // asynchronous rejection (download failure, WebGL failure, engine
    // failure) instead of leaving it unhandled until the timeout.
    if (sendResult && typeof sendResult.catch === "function") {
      sendResult.catch(function (error) {
        settleRequest(id, { status: "error", kind: classifyEngineError(error) });
      });
    }
  });
};

// --- Our letter rules (unchanged) ---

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
