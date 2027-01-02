// sw.js - offline support when the demo is hosted on https:// (e.g. GitHub Pages).
// Everything the demo needs, including the MediaPipe tracker files in
// vendor/, is cached on the first visit, so the stage demo keeps
// working if the venue Wi-Fi drops.
// - vendor/, videos, images: cache first (they never change); the speech model
//   (vendor/shruti, 68 MB) is not precached, it is cached on first use
// - page code (html/css/js): network first with a 3 s limit, then cache
var CACHE = "psl-polished-v11";
var CORE = [
  "./", "./index.html", "./style.css", "./ui.js", "./checks.js", "./app.js", "./recognition.js",
  "./psl.js", "./psl-video.js", "./translate.js", "./conversation.js", "./sign-motion.js", "./character.js", "./character-three.js", "./speech.js", "./speech-worker.js", "./voice.js", "./psl-matcher.js", "./psl-robust.js", "./psl-templates.js",
  "./manifest.webmanifest", "./data/expressions.json", "./data/psl-gallery.bin",
  "./fonts/noto-nastaliq-urdu-arabic-400-normal.woff2", "./fonts/noto-nastaliq-urdu-arabic-700-normal.woff2",
  "./img/logo-mark.png", "./img/favicon.png", "./img/icon-192.png", "./img/icon-512.png",
  "./asl-a.svg", "./asl-b.svg", "./asl-l.svg", "./asl-v.svg", "./asl-y.svg",
  "./psl-help.jpg", "./psl-thirst.jpg", "./psl-welcome.jpg",
  "./psl-help.mp4", "./psl-thirst.mp4", "./psl-welcome.mp4",
  "./vendor/holistic/holistic.js", "./vendor/holistic/holistic.binarypb",
  "./vendor/holistic/holistic_solution_packed_assets_loader.js",
  "./vendor/holistic/holistic_solution_packed_assets.data",
  "./vendor/holistic/holistic_solution_simd_wasm_bin.js",
  "./vendor/holistic/holistic_solution_simd_wasm_bin.wasm",
  "./vendor/holistic/pose_landmark_full.tflite",
  "./vendor/hands/hands.js", "./vendor/hands/hands.binarypb",
  "./vendor/hands/hands_solution_packed_assets_loader.js",
  "./vendor/hands/hands_solution_packed_assets.data",
  "./vendor/hands/hands_solution_simd_wasm_bin.js",
  "./vendor/hands/hands_solution_simd_wasm_bin.wasm",
  "./vendor/hands/hand_landmark_full.tflite",
  "./vendor/three/three.module.js", "./vendor/three/three.core.js"
];

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    // One by one, so a single failure does not break the install.
    return Promise.all(CORE.map(function (url) {
      return cache.add(url).catch(function () {});
    })).then(function () {
      // The sign files the PSL expressions use (about 0.8 MB), so the character works offline.
      return fetch("./data/expressions.json").then(function (r) { return r.json(); }).then(function (d) {
        var ids = {};
        d.expressions.forEach(function (e) { e.signs.forEach(function (id) { ids[id] = true; }); });
        return Promise.all(Object.keys(ids).map(function (id) { return cache.add("./data/signs/" + id + ".json").catch(function () {}); }));
      }).catch(function () {});
    });
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

function isStatic(path) {
  return path.indexOf("/vendor/") !== -1 || /\.(mp4|jpg|png|svg|woff2|wasm|data|tflite|binarypb)$/i.test(path);
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error("timeout")); }, ms);
    promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
  });
}

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") { return; }
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) { return; }
  var key = url.origin + url.pathname; // ignore Range headers and queries

  function save(res) {
    if (res && res.status === 200) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(key, copy); });
    }
    return res;
  }

  if (isStatic(url.pathname)) {
    // Videos use Range requests; a full cached copy still plays fine.
    event.respondWith(caches.match(key, { ignoreVary: true }).then(function (hit) {
      return hit || fetch(req).then(save);
    }));
    return;
  }

  event.respondWith(withTimeout(fetch(req), 3000).then(save).catch(function () {
    return caches.match(key, { ignoreVary: true }).then(function (hit) {
      return hit || caches.match(url.origin + url.pathname.replace(/[^/]*$/, "") + "index.html");
    });
  }));
});
