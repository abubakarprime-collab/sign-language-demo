// character-three.js (module; loaded by character.js on the first playback)
// The signing character: a mannequin built in code from spheres and cylinders
// (Three.js, vendored). No model file, no rig. Each frame the parts are placed
// straight onto the joint positions that sign-motion.js prepared.
//  - Front view only: the recorded depth is too noisy for a side view.
//  - The viewer faces the signer: the signer's right hand is on the viewer's left
//    (same as tools/sign-viewer.html).
//  - The recordings hold no usable face data. The eyebrows, the head tilt, the head
//    shake and the blink are placed from the cue values character.js works out by
//    rule; with all of them 0 the face is neutral.
//  - Nothing is drawn until render() is called; there is no loop in here.

import * as THREE from "./vendor/three/three.module.js";

var HAND_BONES = [[0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16], [0, 17], [17, 18], [18, 19], [19, 20], [5, 9], [9, 13], [13, 17]];
// Radii in metres.
var R = { shoulder: 0.05, upper: 0.042, elbow: 0.043, fore: 0.036, wrist: 0.028, palm: 0.0125, finger: 0.0095, tip: 0.0085, neck: 0.036 };
var HEAD = { x: 0.082, y: 0.108, z: 0.095 };
// Light hands on darker clothes and a dark background: hand on background 13.8:1, on torso 5.5:1.
var COLOUR = { background: 0x0f1b2d, torso: 0x2f5d8a, sleeve: 0x24486b, skin: 0xb07a48, hand: 0xffe2b8, ink: 0x1a1a1a };
var MARGIN = 0.06, HALF_FOV = 15 * Math.PI / 180;
// A full cue: eyebrows up 10 mm with the head tilted 8 degrees forward, a head shake of 10 degrees to each side.
var BROW_Y = 0.042, BROW_UP = 0.01, EYE_H = 0.014, TILT = 8 * Math.PI / 180, SHAKE = 10 * Math.PI / 180;

// Returns { setPose, fit, render, face }, or throws when WebGL is not available.
export function createMannequin(canvas) {
  var torsoSize = window.SignMotion.T.torso;
  var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(COLOUR.background);
  var camera = new THREE.PerspectiveCamera(HALF_FOV * 2 * 180 / Math.PI, 1, 0.3, 8);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
  var sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(0.6, 1, 2);
  scene.add(sun);

  var sphere = new THREE.SphereGeometry(1, 16, 12), tube = new THREE.CylinderGeometry(1, 1, 1, 10, 1, true);
  var trunk = new THREE.CylinderGeometry(1, torsoSize.taper, 1, 24), taper = new THREE.CylinderGeometry(0.7, 1, 1, 12, 1, true);   // forearm: thinner at the wrist
  var mat = {};
  ["torso", "sleeve", "skin", "hand"].forEach(function (k) { mat[k] = new THREE.MeshLambertMaterial({ color: COLOUR[k] }); });
  mat.ink = new THREE.MeshBasicMaterial({ color: COLOUR.ink });
  function mesh(geometry, material, parent) { var o = new THREE.Mesh(geometry, material); (parent || scene).add(o); return o; }

  var torso = mesh(trunk, mat.torso), neck = mesh(tube, mat.skin), head = new THREE.Group();
  scene.add(head);
  mesh(sphere, mat.skin, head).scale.set(HEAD.x, HEAD.y, HEAD.z);
  // Face: simple marks so the viewer can see which way the character looks. Only the eyebrows and eyelids move.
  var eyes = [], brows = [];
  [-1, 1].forEach(function (s) {
    var eye = mesh(sphere, mat.ink, head); eye.position.set(s * 0.032, 0.012, 0.087); eye.scale.set(0.011, EYE_H, 0.006);
    var brow = mesh(sphere, mat.ink, head); brow.position.set(s * 0.033, BROW_Y, 0.086); brow.scale.set(0.02, 0.0045, 0.005);
    eyes.push(eye); brows.push(brow);
  });
  var mouth = mesh(sphere, mat.ink, head); mouth.position.set(0, -0.05, 0.08); mouth.scale.set(0.022, 0.004, 0.005);
  var nose = mesh(sphere, mat.skin, head); nose.position.set(0, -0.012, 0.096); nose.scale.set(0.011, 0.016, 0.012);
  var arms = [0, 1].map(function () {
    return { shoulder: mesh(sphere, mat.sleeve), upper: mesh(tube, mat.sleeve), elbow: mesh(sphere, mat.sleeve), fore: mesh(taper, mat.skin), wrist: mesh(sphere, mat.hand),
      bones: HAND_BONES.map(function () { return mesh(tube, mat.hand); }), joints: HAND_BONES.slice(0, 21).map(function () { return mesh(sphere, mat.hand); }) };
  });

  var P = [], UP = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), shoulders = new THREE.Vector3(), hips = new THREE.Vector3(), i;
  for (i = 0; i < 75; i++) { P.push(new THREE.Vector3()); }
  // Stretches a unit cylinder from p to q. p and q must not be the scratch vector a.
  function seg(o, p, q, rx, rz) {
    a.subVectors(q, p);
    var length = a.length();
    o.position.addVectors(p, q).multiplyScalar(0.5);
    if (length > 1e-6) { o.quaternion.setFromUnitVectors(UP, a.divideScalar(length)); }
    o.scale.set(rx, length, rz === undefined ? rx : rz);
  }
  function ball(o, p, r) { o.position.copy(p); o.scale.setScalar(r); }

  // f: one frame from sign-motion.js (225 numbers, mm, x = signer's left, y = down, z = away from the viewer).
  // cue: { question: 0..1, shake: -1..1, blink: 0..1 } from character.js.
  function setPose(f, cue) {
    for (i = 0; i < 75; i++) { P[i].set(f[i * 3] / 1000, -f[i * 3 + 1] / 1000, -f[i * 3 + 2] / 1000); }   // a half turn, not a mirror
    shoulders.addVectors(P[11], P[12]).multiplyScalar(0.5);
    hips.addVectors(P[23], P[24]).multiplyScalar(0.5);
    seg(torso, hips, shoulders, torsoSize.halfW / 1000, torsoSize.halfD / 1000);
    head.position.addVectors(P[7], P[8]).multiplyScalar(0.5);
    seg(neck, shoulders, head.position, R.neck);
    // The head turns about its own centre, so it stays inside the sphere sign-motion.js keeps the hands out of.
    head.rotation.set(cue.question * TILT, cue.shake * SHAKE, 0);
    for (i = 0; i < 2; i++) { brows[i].position.y = BROW_Y + cue.question * BROW_UP; eyes[i].scale.y = EYE_H * (1 - 0.9 * cue.blink); }
    [[11, 13, 15, 33], [12, 14, 16, 54]].forEach(function (k, s) {
      var arm = arms[s], hand = k[3], j;
      ball(arm.shoulder, P[k[0]], R.shoulder); seg(arm.upper, P[k[0]], P[k[1]], R.upper);
      ball(arm.elbow, P[k[1]], R.elbow); seg(arm.fore, P[k[1]], P[k[2]], R.fore); ball(arm.wrist, P[k[2]], R.wrist);
      // The palm is the four thick wrist-to-knuckle bones plus the knuckle row: they overlap into one solid shape.
      for (j = 0; j < HAND_BONES.length; j++) { seg(arm.bones[j], P[hand + HAND_BONES[j][0]], P[hand + HAND_BONES[j][1]], HAND_BONES[j][0] === 0 || j >= 20 ? R.palm : R.finger); }
      for (j = 0; j < 21; j++) { ball(arm.joints[j], P[hand + j], j % 4 === 0 && j > 0 ? R.tip : j < 2 || j % 4 === 1 ? R.palm : R.finger); }
    });
  }

  // What the face shows now (for the tests): head tilt and turn in radians, eyebrow lift in metres, eye opening 0..1.
  function face() { return { tilt: head.rotation.x, turn: head.rotation.y, brow: brows[0].position.y - BROW_Y, eye: eyes[0].scale.y / EYE_H }; }

  // Frames the camera on everything the given frames will show, so no hand leaves the picture.
  var shown = null;
  function fit(frames) {
    shown = frames;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) { return; }
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    var pts = [], minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, distance = 0, tan = Math.tan(HALF_FOV);
    frames.forEach(function (f) {
      for (var k = 7; k < 75; k++) {
        if (k > 8 && k < 11 || k > 16 && k < 23 || k > 24 && k < 33) { continue; }       // points that are not drawn
        var p = [f[k * 3] / 1000, -f[k * 3 + 1] / 1000, -f[k * 3 + 2] / 1000];
        pts.push(p);
        if (k < 9) { pts.push([p[0], p[1] + HEAD.y, p[2]]); }                              // ears: the skull reaches above them
      }
    });
    pts.forEach(function (p) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]); });
    var cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    // Far enough back that every point, at its own depth, is inside the picture with a margin.
    pts.forEach(function (p) {
      distance = Math.max(distance, (Math.abs(p[0] - cx) + MARGIN) / (tan * camera.aspect) + p[2], (Math.abs(p[1] - cy) + MARGIN) / tan + p[2]);
    });
    camera.position.set(cx, cy, distance);
    camera.lookAt(cx, cy, 0);
    camera.updateProjectionMatrix();
  }
  function render() { renderer.render(scene, camera); }
  // Follows the size of the canvas (window resize, full screen).
  new ResizeObserver(function () { if (shown) { fit(shown); render(); } }).observe(canvas);
  canvas.addEventListener("webglcontextrestored", render);

  return { setPose: setPose, fit: fit, render: render, face: face };
}
