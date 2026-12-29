# Three.js files (vendored, served from this site)

- `three/three.module.js`, `three/three.core.js`: three.js 0.188.0 (three.js authors, MIT,
  `three/LICENSE`), 0.83 MB together. The minified builds served by jsDelivr,
  https://cdn.jsdelivr.net/npm/three@0.188.0/build/three.module.min.js and
  `three.core.min.js`, saved without `.min` in the name; `three.module.js` imports
  `./three.core.js` (see `three/VERSION.txt`). Otherwise unmodified.

Used only by `character-three.js` to draw the signing character. Loaded on the first
playback, not with the page. No model, texture or rig files: the character is built in code.
