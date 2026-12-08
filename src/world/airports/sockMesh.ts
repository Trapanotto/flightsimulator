// Windsock + pole template mesh (pure data). Vertex = (s, angle, kind, band); deformation happens in SOCK_VS.
const RADIAL = 12;
const BANDS = 5;
const SUB = 2;

export function buildSockMesh(): { vertices: Float32Array; indices: Uint16Array } {
  const v: number[] = [];
  const idx: number[] = [];
  const ring = (s: number, kind: number, band: number) => {
    const base = v.length / 4;
    for (let j = 0; j <= RADIAL; j++) v.push(s, (j / RADIAL) * Math.PI * 2, kind, band);
    return base;
  };
  const strip = (a: number, b: number) => {
    for (let j = 0; j < RADIAL; j++) idx.push(a + j, b + j, a + j + 1, a + j + 1, b + j, b + j + 1);
  };
  // pole: 6 stripes of 1 m
  for (let k = 0; k < 6; k++) strip(ring(k / 6, 0, k % 2), ring((k + 1) / 6, 0, k % 2));
  // sock: BANDS stripes (orange / white), each SUB segments
  for (let b = 0; b < BANDS; b++) {
    let prev = ring(b / BANDS, 1, b % 2);
    for (let i = 1; i <= SUB; i++) {
      const cur = ring((b + i / SUB) / BANDS, 1, b % 2);
      strip(prev, cur);
      prev = cur;
    }
  }
  return { vertices: new Float32Array(v), indices: new Uint16Array(idx) };
}
