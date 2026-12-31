# Elevation files (public/h)

Grid: every tile has 129 x 129 samples (128 intervals, edges shared with neighbours).
Sample (i, j) of tile z/x/y lies at tileOrigin + (i, j) * tileSize(z) / 128. Row-major, j = south.
Levels z8..z13 (838 m .. 26 m). Coarser levels are pure subsampling of finer ones:
sample (2i, 2j) of the 257 x 257 grid formed by the four children equals sample (i, j) of the parent.

`root.bin` contains the 12 root tiles (z8, x 132..135, y 89..91) as one 513 x 385 grid.
`{z}/{x}/{y}.bin` belongs to PARENT tile z (8..12) and refines it to the 257 x 257 grid of its
children (z+1). Only odd samples are stored, as residuals against bilinear prediction.
`index.bin` says which files exist (a missing file = the children are pure interpolation).
All files are raw-deflate compressed (DecompressionStream('deflate-raw')).

Files may carry a signed distance field to the lake shore (metres, positive = water, clamped to
±127) on the same 257 x 257 grid. Byte layout, prediction, quantisation: see height-codec.ts,
which is the single source of truth and is used by both the bake script and the browser.
