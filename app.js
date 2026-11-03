// app.js - controls page behaviour
// Milestone 5: upload + webcam capture + recognition (A, B, L, V, Y)
// Public mobile update: front/back camera switching, in-app browser
// guidance, and stopping the camera if the page goes to the background.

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

let currentImageUrl = null;
let cameraStream = null;
let hasCurrentImage = false;
let isRecognising = false;
let currentFacingMode = "user"; // "user" = front camera, "environment" = back camera
let isStartingCamera = false;

function stopCameraStream() {
  if (cameraStream) {
    cameraStream.getTracks().forEach(function (track) { track.stop(); });
    cameraStream = null;
  }
  cameraVideo.srcObject = null;
  cameraVideo.hidden = true;
}

// --- Upload Image ---
imageUpload.addEventListener("change", function () {
  const file = imageUpload.files[0];
  if (!file) { return; }

  if (!file.type.startsWith("image/")) {
    statusText.textContent = "That file is not an image. Please choose a JPG or PNG photo.";
    resultText.textContent = "No image processed yet.";
    return;
  }

  stopCameraStream();
  if (currentImageUrl) { URL.revokeObjectURL(currentImageUrl); }

  currentImageUrl = URL.createObjectURL(file);
  previewImage.src = currentImageUrl;
  previewImage.hidden = false;
  noImageText.hidden = true;
  hasCurrentImage = true;

  statusText.textContent = "Image loaded. Click Recognise Sign to process it.";
  resultText.textContent = "No image processed yet.";
  startCameraBtn.disabled = false;
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;
  recogniseBtn.disabled = false;
  resetBtn.disabled = false;
});

// --- Camera start (used by Start Camera and by Switch Camera) ---
async function startCamera() {
  if (isStartingCamera || cameraStream) { return; }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    statusText.textContent = "Camera is not available in this browser or in-app viewer. Please open this page in Chrome (Android) or Safari (iPhone), then try again. You can still use Upload Image.";
    return;
  }

  isStartingCamera = true;
  startCameraBtn.disabled = true;
  switchCameraBtn.disabled = true;
  recogniseBtn.disabled = true;
  statusText.textContent = "Starting camera... Please allow camera access if the browser asks.";
  resultText.textContent = "No image processed yet.";

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: currentFacingMode },
      audio: false
    });

    cameraVideo.srcObject = cameraStream;
    cameraVideo.hidden = false;
    previewImage.hidden = true;
    noImageText.hidden = true;

    statusText.textContent = "Camera is on. Show your hand sign, then click Capture Photo.";
    captureBtn.disabled = false;
    switchCameraBtn.disabled = false;
    stopCameraBtn.disabled = false;
    resetBtn.disabled = false;
  } catch (error) {
    startCameraBtn.disabled = false;
    captureBtn.disabled = true;
    switchCameraBtn.disabled = true;
    stopCameraBtn.disabled = true;
    recogniseBtn.disabled = !hasCurrentImage;

    if (error.name === "NotAllowedError") {
      statusText.textContent = "Camera permission was denied. Please allow camera access for this site in your browser, then reload the page and try again. You can still use Upload Image.";
    } else if (error.name === "NotFoundError") {
      statusText.textContent = "No camera was found on this device. You can still use Upload Image.";
    } else if (error.name === "NotReadableError") {
      statusText.textContent = "The camera is already in use by another app. Close that app, then try again.";
    } else if (error.name === "OverconstrainedError") {
      statusText.textContent = "That camera is not available on this device. Try Start Camera again, or use Upload Image.";
      currentFacingMode = "user";
    } else {
      statusText.textContent = "The camera could not be started. You can still use Upload Image.";
    }
  }

  isStartingCamera = false;
}

startCameraBtn.addEventListener("click", startCamera);

// --- Switch Camera (front <-> back) ---
switchCameraBtn.addEventListener("click", async function () {
  if (!cameraStream) { return; }

  // Stop the current camera fully before opening the other one.
  stopCameraStream();
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;

  currentFacingMode = currentFacingMode === "user" ? "environment" : "user";
  statusText.textContent = "Switching camera...";
  await startCamera();
});

// --- Capture Photo ---
captureBtn.addEventListener("click", function () {
  if (!cameraStream) { return; }

  if (cameraVideo.videoWidth === 0) {
    statusText.textContent = "Camera is still warming up. Wait one second, then click Capture Photo again.";
    return;
  }

  captureCanvas.width = cameraVideo.videoWidth;
  captureCanvas.height = cameraVideo.videoHeight;
  const context = captureCanvas.getContext("2d");
  context.drawImage(cameraVideo, 0, 0, captureCanvas.width, captureCanvas.height);

  if (currentImageUrl) {
    URL.revokeObjectURL(currentImageUrl);
    currentImageUrl = null;
  }

  previewImage.src = captureCanvas.toDataURL("image/png");
  stopCameraStream();
  previewImage.hidden = false;
  noImageText.hidden = true;
  hasCurrentImage = true;

  statusText.textContent = "Photo captured. Click Recognise Sign to process it.";
  resultText.textContent = "No image processed yet.";
  startCameraBtn.disabled = false;
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;
  recogniseBtn.disabled = false;
  resetBtn.disabled = false;
});

// --- Stop Camera ---
stopCameraBtn.addEventListener("click", function () {
  stopCameraStream();
  startCameraBtn.disabled = false;
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;
  recogniseBtn.disabled = !hasCurrentImage;

  if (hasCurrentImage) {
    previewImage.hidden = false;
    noImageText.hidden = true;
    statusText.textContent = "Camera stopped. Your photo is shown above.";
    resetBtn.disabled = false;
  } else {
    noImageText.hidden = false;
    statusText.textContent = "Camera stopped. No image selected yet. Upload a photo or start the camera.";
    resetBtn.disabled = true;
  }
});

// If the visitor switches to another app while the camera is on,
// stop the camera. They can start it again when they come back.
document.addEventListener("visibilitychange", function () {
  if (!document.hidden || !cameraStream) { return; }

  stopCameraStream();
  startCameraBtn.disabled = false;
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;
  recogniseBtn.disabled = !hasCurrentImage;

  if (hasCurrentImage) {
    previewImage.hidden = false;
    noImageText.hidden = true;
    statusText.textContent = "Camera stopped because the page went to the background. Your photo is shown above.";
  } else {
    noImageText.hidden = false;
    statusText.textContent = "Camera stopped because the page went to the background. Tap Start Camera when you are ready.";
  }
});

// --- Recognise Sign ---
recogniseBtn.addEventListener("click", async function () {
  if (isRecognising) { return; }
  if (!hasCurrentImage || !previewImage.src) {
    statusText.textContent = "No image to process. Upload a photo or capture one first.";
    resultText.textContent = "No image processed yet.";
    return;
  }

  isRecognising = true;
  recogniseBtn.disabled = true;
  statusText.textContent = "Processing... The first time, this also loads the hand-tracking library from the internet, so it may take several seconds.";
  resultText.textContent = "Processing...";

  const outcome = await window.recogniseSignFromImage(previewImage);

  if (outcome.status === "detected") {
    resultText.textContent = "Letter " + outcome.letter + " — ASL fingerspelling";
    statusText.textContent = "Supported letter detected.";
  } else if (outcome.status === "no-hand") {
    resultText.textContent = "No hand detected.";
    statusText.textContent = "No hand was found in this photo. Show one whole hand clearly, in good light, and try again.";
  } else if (outcome.status === "uncertain") {
    resultText.textContent = "Uncertain — no clear match for A, B, L, V or Y.";
    statusText.textContent = "A hand was found, but it does not clearly match one of our five letters. Check the letter shapes in About This Demo and try again.";
  } else {
    resultText.textContent = "Recognition could not be completed.";
    statusText.textContent = "The recognition resources could not be loaded or timed out. Check your internet connection, reload the page, and try again.";
  }

  isRecognising = false;
  recogniseBtn.disabled = false;
});

// --- Reset ---
resetBtn.addEventListener("click", function () {
  if (isRecognising) { return; }
  stopCameraStream();
  imageUpload.value = "";
  previewImage.removeAttribute("src");
  previewImage.hidden = true;
  noImageText.hidden = false;
  hasCurrentImage = false;

  if (currentImageUrl) {
    URL.revokeObjectURL(currentImageUrl);
    currentImageUrl = null;
  }

  statusText.textContent = "No image selected yet. Upload a photo or start the camera.";
  resultText.textContent = "No image processed yet.";
  startCameraBtn.disabled = false;
  captureBtn.disabled = true;
  switchCameraBtn.disabled = true;
  stopCameraBtn.disabled = true;
  recogniseBtn.disabled = true;
  resetBtn.disabled = true;
});
