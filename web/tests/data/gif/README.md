GIF regression fixtures for TAKT-793:

- `disposal.gif`: four indexed Pillow frames with transparency, variable delays,
  disposal 1/2/3 and optimized subrectangles. `disposal.json` contains the complete
  RGBA pixels independently decoded by Pillow 13.0.0.
- `background.gif`: hand-built GIF89a, a 2×2 logical screen with a single 1×1
  image and a white palette background. `background.json` records native Chromium
  canvas output: the untouched logical screen stays transparent. Pillow differs
  for this case, so this fixture deliberately follows the web platform.

`opaque-disposal.gif` supplies the same disposal variants without transparency;
`gif-browser.mjs` compares every fixture frame against native ImageDecoder.
