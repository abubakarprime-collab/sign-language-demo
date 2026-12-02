// sw.js - lets the demo open WITHOUT internet after it has been used
// once ONLINE on that same device (both modes tried once).
// Strategy: page files = network first, fall back to cache.
//           MediaPipe files from cdn.jsdelivr.net = cache first.
var CACHE = "sld-v2";
var CORE = [
  "./", "./index.html", "./style.css", "./app.js", "./recognition.js",
  "./psl.js", "./psl-video.js", "./voice.js", "./psl-matcher.js", "./psl-templates.js",
  "./asl-a.svg", "./asl-b.svg", "./asl-l.svg", "./asl-v.svg", "./asl-y.svg",
  "./psl-help.jpg", "./psl-thirst.jpg", "./psl-welcome.jpg",
  "./psl-help.mp4", "./psl-thirst.mp4", "./psl-welcome.mp4",
  "https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.js",
  "https://cdn.jsdelivr.net/npm/@mediapipe/holistic@0.5.1675471629/holistic.js"
];

self.addEventListener("install", function (event) {
  event.waitUntil(caches.open(CACHE).then(function (cache) {
    // Add one by one so a single failure does not break install.
    return Promise.all(CORE.map(function (url) {
      return cache.add(url).catch(function () {});
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (event) {
  event.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== CACHE; })
      .map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (event) {
  var req = event.request;
  if (req.method !== "GET") { return; }
  // Videos use Range requests; let the browser handle those normally
  // when online, and serve the full cached file when offline.
  var url = new URL(req.url);
  var isCdn = url.hostname === "cdn.jsdelivr.net";
  var isSelf = url.origin === self.location.origin;
  if (!isCdn && !isSelf) { return; }

  if (isCdn) {
    event.respondWith(caches.match(req, { ignoreVary: true }).then(function (hit) {
      return hit || fetch(req).then(function (res) {
        if (res && (res.ok || res.type === "opaque")) {
          var copy = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, copy); });
        }
        return res;
      });
    }));
    return;
  }

  var cacheKey = url.origin + url.pathname; // ignore Range/query
  event.respondWith(fetch(req).then(function (res) {
    if (res && res.status === 200) {
      var copy = res.clone();
      caches.open(CACHE).then(function (c) { c.put(cacheKey, copy); });
    }
    return res;
  }).catch(function () {
    return caches.match(cacheKey, { ignoreVary: true }).then(function (hit) {
      return hit || caches.match("./index.html");
    });
  }));
});
