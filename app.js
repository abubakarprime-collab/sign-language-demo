// app.js - controls page behaviour
// Upload + webcam capture + recognition (A, B, L, V, Y)
// Review update:
// - An uploaded file only becomes the current image AFTER the browser
//   has successfully decoded it (damaged files, non-images and very
//   large images are rejected with a clear message).
// - Every input change (upload, capture, reset) bumps an input version
//   number. A recognition result is only shown if it still belongs to
//   the current input; stale results are discarded.
// - While recognition is running, all controls that could change the
//   input are disabled, and a single refreshControls() function
//   restores them reliably when it finishes (success or failure).

const imageUpload = document.getElementById("imageUpload");
const previewImage = document.getElementById("previewImage");
const noImageText = document.getElementById("noImageText");
const statusText = document.getElementById("statusText");
const resultText = document.getElementById("resultText");
const cameraVideo = document.getElementById("cameraVideo");
const captureCanvas = document.getElementById("captureCanvas");
const startCameraBtn = document.getElementById("startCameraBtn");
const captureBtn = document.getElementById("captureBtn");
const switchCameraBtn = document.getElementById("switchCameraBtn");
const recogniseBtn = document.getElementById("recogniseBtn");
const resetBtn = document.getElementById("resetBtn");
const stopCameraBtn = document.getElementById("stopCameraBtn");

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const MAX_IMAGE_SIDE = 10000; // pixels, either side

let currentImageUrl = null;
let cameraStream = null;
let hasCurrentImage = false;
let isRecognising = false;
let isValidating = false;
let isStartingCamera = false;
let currentFacingMode = "user"; // "user" = front camera, "environment" = back camera
let inputVersion = 0; // bumped whenever the current input changes

function setStatus(message) { statusText.textContent = message; }
// Written + spoken answer (English and Urdu), see voice.js.
const aslVoice = window.createVoiceAnswer({ en: "aslAnswerEn", ur: "aslAnswerUr", speak: "aslSpeakBtn",
  langUr: "aslVoiceUr", langEn: "aslVoiceEn", note: "aslVoiceNote" });
// How each letter's name is said: Urdu script, and Hindi script for
// devices that only have a Hindi voice (same pronunciation).
const ASL_LETTER_NAMES = {
  A: { ur: "اے", hi: "ए" }, B: { ur: "بی", hi: "बी" }, L: { ur: "ایل", hi: "एल" },
  V: { ur: "وی", hi: "वी" }, Y: { ur: "وائی", hi: "वाई" }
};
const ASL_ANSWERS = {
  noHand: { en: "No hand detected.", ur: "کوئی ہاتھ نظر نہیں آیا۔", hi: "कोई हाथ नज़र नहीं आया।" },
  uncertain: { en: "Uncertain. No clear match for A, B, L, V or Y.",
               ur: "واضح نہیں۔ اے، بی، ایل، وی یا وائی سے کوئی واضح مماثلت نہیں ملی۔",
               hi: "वाज़ेह नहीं। ए, बी, एल, वी या वाई से कोई वाज़ेह मुमासिलत नहीं मिली।" }
};
function aslLetterAnswer(letter) {
  const n = ASL_LETTER_NAMES[letter] || { ur: letter, hi: letter };
  return { en: "Letter " + letter, ur: "حرف " + n.ur, hi: "हर्फ़ " + n.hi };
}

// Every result change clears the spoken answer unless a new one is given.
function setResult(message, answer) {
  resultText.textContent = message;
  if (answer === "busy") { aslVoice.setBusy("Processing…", "جانچ ہو رہی ہے…"); }
  else {
    aslVoice.setAnswer(answer || null);
    if (answer) { aslVoice.speakNow(); } // a new result is read aloud right away (Urdu by default)
  }
}

// Single place that decides which controls are usable, from the
// current state. Called after every state change.
function refreshControls() {
  const busy = isRecognising || isValidating || isStartingCamera;
  const cameraOn = !!cameraStream;

  imageUpload.disabled = busy;
  startCameraBtn.disabled = busy || cameraOn;
  captureBtn.disabled = busy || !cameraOn;
  switchCameraBtn.disabled = busy || !cameraOn;
  stopCameraBtn.disabled = busy || !cameraOn;
  recogniseBtn.disabled = busy || !hasCurrentImage || cameraOn;
  resetBtn.disabled = busy || (!hasCurrentImage && !cameraOn);
}

function stopCameraStream() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(function (track) { track.stop(); });
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraVideo.hidden = true;
}

function clearCurrentImage() {
  if (currentImageUrl) {
    URL.revokeObjectURL(currentImageUrl);
    currentImageUrl = null;
  }
  previewImage.removeAttribute("src");
  previewImage.hidden = true;
  noImageText.hidden = false;
  hasCurrentImage = false;
}

// --- Upload Image (with decode validation) ---
imageUpload.addEventListener("change", async function () {
  const file = imageUpload.files[0];
  if (!file) { return; }

  // This selection is a new input: anything still showing belongs to
  // the old input, and any older result must not survive.
  const myVersion = ++inputVersion;
  stopCameraStream();
  setResult("No image processed yet.");

  if (file.type && !file.type.startsWith("image/")) {
    clearCurrentImage();
    setStatus("That file is not an image. Please choose a JPG or PNG photo of a hand.");
    refreshControls();
    return;
  }

  if (file.size > MAX_FILE_BYTES) {
    clearCurrentImage();
    setStatus("That image file is very large (over 25 MB). Please choose a smaller photo.");
    refreshControls();
    return;
  }

  isValidating = true;
  setStatus("Checking your image...");
  refreshControls();

  const url = URL.createObjectURL(file);
  let probe;
  try {
    probe = await decodeImage(url);
  } catch (error) {
    URL.revokeObjectURL(url);
    if (myVersion !== inputVersion) { isValidating = false; refreshControls(); return; }
    isValidating = false;
    clearCurrentImage();
    setStatus("That image could not be read — the file may be damaged, or a format this browser cannot open (for example HEIC). Please try a JPG or PNG photo.");
    refreshControls();
    return;
  }

  // A newer input arrived while we were decoding: discard silently.
  if (myVersion !== inputVersion) {
    URL.revokeObjectURL(url);
    isValidating = false;
    refreshControls();
    return;
  }

  isValidating = false;

  if (!probe.naturalWidth || !probe.naturalHeight) {
    URL.revokeObjectURL(url);
    clearCurrentImage();
    setStatus("That image appears to be empty or damaged (it has no width or height). Please choose a different photo.");
    refreshControls();
    return;
  }

  if (probe.naturalWidth > MAX_IMAGE_SIDE || probe.naturalHeight > MAX_IMAGE_SIDE) {
    URL.revokeObjectURL(url);
    clearCurrentImage();
    setStatus("That image is unusually large (" + probe.naturalWidth + " x " + probe.naturalHeight + "). Please resize it or choose a smaller photo.");
    refreshControls();
    return;
  }

  if (currentImageUrl) { URL.revokeObjectURL(currentImageUrl); }
  currentImageUrl = url;
  previewImage.src = url;
  previewImage.hidden = false;
  noImageText.hidden = true;
  hasCurrentImage = true;

  setStatus("Image loaded. Click Recognise Sign to process it.");
  refreshControls();
});

// Loads an image fully and resolves only when the browser has decoded
// it; rejects for damaged or unreadable files.
function decodeImage(url) {
  return new Promise(function (resolve, reject) {
    const probe = new Image();
    probe.onload = function () {
      if (typeof probe.decode === "function") {
        probe.decode().then(function () { resolve(probe); }, function () { resolve(probe); });
      } else {
        resolve(probe);
      }
    };
    probe.onerror = function () { reject(new Error("Image failed to decode.")); };
    probe.src = url;
  });
}

// --- Camera start (used by Start Camera and by Switch Camera) ---
async function startCamera() {
  if (isStartingCamera || cameraStream || isRecognising || isValidating) { return; }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("Camera is not available in this browser or in-app viewer. Please open this page in Chrome (Android) or Safari (iPhone), then try again. You can still use Upload Image.");
    return;
  }

  isStartingCamera = true;
  refreshControls();
  setStatus("Starting camera... Please allow camera access if the browser asks.");
  setResult("No image processed yet.");

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentFacingMode },
      audio: false
    });

    cameraVideo.srcObject = cameraStream;
    cameraVideo.hidden = false;
    previewImage.hidden = true;
    noImageText.hidden = true;

    setStatus("Camera is on. Show your hand sign, then click Capture Photo.");
  } catch (error) {
    cameraStream = null;
    if (error.name === "NotAllowedError") {
      setStatus("Camera permission was denied. Please allow camera access for this site in your browser, then reload the page and try again. You can still use Upload Image.");
    } else if (error.name === "NotFoundError") {
      setStatus("No camera was found on this device. You can still use Upload Image.");
    } else if (error.name === "NotReadableError") {
      setStatus("The camera is already in use by another app. Close that app, then try again.");
    } else if (error.name === "OverconstrainedError") {
      setStatus("That camera is not available on this device. Try Start Camera again, or use Upload Image.");
      currentFacingMode = "user";
    } else {
      setStatus("The camera could not be started. You can still use Upload Image.");
    }
  }

  isStartingCamera = false;
  refreshControls();
}

startCameraBtn.addEventListener("click", startCamera);

// --- Switch Camera (front <-> back) ---
switchCameraBtn.addEventListener("click", async function () {
  if (!cameraStream || isRecognising || isValidating) { return; }

  // Stop the current camera fully before opening the other one.
  stopCameraStream();
  refreshControls();

  currentFacingMode = currentFacingMode === "user" ? "environment" : "user";
  setStatus("Switching camera...");
  await startCamera();
});

// --- Capture Photo ---
captureBtn.addEventListener("click", function () {
  if (!cameraStream || isRecognising || isValidating) { return; }

  if (cameraVideo.videoWidth === 0) {
    setStatus("Camera is still warming up. Wait one second, then click Capture Photo again.");
    return;
  }

  captureCanvas.width = cameraVideo.videoWidth;
  captureCanvas.height = cameraVideo.videoHeight;
  const context = captureCanvas.getContext("2d");
  context.drawImage(cameraVideo, 0, 0, captureCanvas.width, captureCanvas.height);

  // A capture is a new input: older results must not survive.
  inputVersion++;
  if (currentImageUrl) {
    URL.revokeObjectURL(currentImageUrl);
    currentImageUrl = null;
  }

  previewImage.src = captureCanvas.toDataURL("image/png");
  stopCameraStream();
  previewImage.hidden = false;
  noImageText.hidden = true;
  hasCurrentImage = true;

  setStatus("Photo captured. Click Recognise Sign to process it.");
  setResult("No image processed yet.");
  refreshControls();
});

// --- Stop Camera ---
stopCameraBtn.addEventListener("click", function () {
  if (isRecognising || isValidating) { return; }
  stopCameraStream();

  if (hasCurrentImage) {
    previewImage.hidden = false;
    noImageText.hidden = true;
    setStatus("Camera stopped. Your photo is shown above.");
  } else {
    noImageText.hidden = false;
    setStatus("Camera stopped. No image selected yet. Upload a photo or start the camera.");
  }
  refreshControls();
});

// If the visitor switches to another app while the camera is on,
// stop the camera. They can start it again when they come back.
document.addEventListener("visibilitychange", function () {
  if (!document.hidden || !cameraStream) { return; }

  stopCameraStream();

  if (hasCurrentImage) {
    previewImage.hidden = false;
    noImageText.hidden = true;
    setStatus("Camera stopped because the page went to the background. Your photo is shown above.");
  } else {
    noImageText.hidden = false;
    setStatus("Camera stopped because the page went to the background. Tap Start Camera when you are ready.");
  }
  refreshControls();
});

// --- Recognise Sign ---
recogniseBtn.addEventListener("click", async function () {
  if (isRecognising || isValidating) { return; }
  if (!hasCurrentImage || !previewImage.src) {
    setStatus("No image to process. Upload a photo or capture one first.");
    setResult("No image processed yet.");
    return;
  }

  const myVersion = inputVersion;
  isRecognising = true;
  refreshControls();
  setStatus("Processing... The first time, this also loads the hand-tracking library from the internet, so it may take several seconds.");
  setResult("Processing...", "busy");

  let outcome;
  try {
    outcome = await window.recogniseSignFromImage(previewImage);
  } catch (error) {
    outcome = { status: "error", kind: "engine" };
  }

  isRecognising = false;
  refreshControls();

  // The input changed while processing (or recognition.js reports
  // this request was superseded): never show the result against the
  // current photo.
  if (myVersion !== inputVersion || (outcome && outcome.status === "stale")) {
    setResult("No image processed yet.");
    setStatus("The photo changed while processing, so that result was discarded. Click Recognise Sign to process the current photo.");
    return;
  }

  if (outcome.status === "detected") {
    setResult("Letter " + outcome.letter + " — ASL fingerspelling", aslLetterAnswer(outcome.letter));
    setStatus("Supported letter detected.");
  } else if (outcome.status === "no-hand") {
    setResult("No hand detected.", ASL_ANSWERS.noHand);
    setStatus("No hand was found in this photo. Show one whole hand clearly, in good light, and try again.");
  } else if (outcome.status === "uncertain") {
    setResult("Uncertain — no clear match for A, B, L, V or Y.", ASL_ANSWERS.uncertain);
    setStatus("A hand was found, but it does not clearly match one of our five letters. Check the letter shapes in The Five Letters section and try again.");
  } else if (outcome.kind === "network") {
    setResult("Recognition could not be completed.");
    setStatus("The hand-tracking library could not be downloaded. Check your internet connection, then click Recognise Sign to try again.");
  } else if (outcome.kind === "webgl") {
    setResult("Recognition is not available on this device or browser.");
    setStatus("This browser could not start the graphics (WebGL) that the hand-tracking library needs. Try updating your browser, or open this page in Chrome (Android) or Safari (iPhone). If it still fails, please try another device.");
  } else if (outcome.kind === "timeout") {
    setResult("Recognition could not be completed.");
    setStatus("Recognition took too long and was stopped. Check your internet connection, then click Recognise Sign to try again.");
  } else {
    setResult("Recognition could not be completed.");
    setStatus("Something went wrong inside the recognition engine. Reload the page, then click Recognise Sign to try again.");
  }
});

// --- Reset ---
resetBtn.addEventListener("click", function () {
  if (isRecognising || isValidating) { return; }

  inputVersion++;
  stopCameraStream();
  imageUpload.value = "";
  clearCurrentImage();

  setStatus("No image selected yet. Upload a photo or start the camera.");
  setResult("No image processed yet.");
  refreshControls();
});

// Initial control states.
refreshControls();
