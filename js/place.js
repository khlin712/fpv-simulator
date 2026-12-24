// Which place the simulator builds, and the lie of the land there. One place
// is built per page load; choosing another one reloads the page.
const read = () => {
  try {
    const asked = new URLSearchParams(location.search).get('place');
    return asked || JSON.parse(localStorage.getItem('neoSimSettings') || '{}').place;
  } catch {
    return null; // tests outside a browser
  }
};
export const PLACES = [
  { id: 'field', name: '訓練場', sub: '山谷' },
  { id: 'f1', name: 'F1 賽車場', sub: 'Interlagos 1:1' },
  { id: 'ntu', name: '台大校園', sub: '實際地圖 1:1' },
];
export const PLACE = PLACES.find((p) => p.id === read())?.id ?? 'field';
export const F1 = PLACE === 'f1';
export const NTU = PLACE === 'ntu';
export const WIDE = F1 || NTU; // more than a kilometre across
// circle the pilot has to stay in, and the square covered by the baked map
export const BOUNDS = F1 ? { x: 137, z: -218, r: 600 } : NTU ? { x: 34, z: 13, r: 690 } : { x: 0, z: 0, r: 250 };
export const FIELD = F1 ? 1240 : NTU ? 1560 : 520;
// which way the drone looks on the pad (0 = north, + = left): on the campus
// west, down Royal Palm Boulevard
export const START_YAW = NTU ? Math.PI / 2 : 0;

// the campus map (art/campus.py)
export const campus = {};

// Real terrain (art/circuit.py), Int16: a coarse and a fine grid of heights in
// metres above the launch pad, plus the centre line of the circuit.
export const land = { high: null };
export function adoptLand(buf) {
  const v = new Int16Array(buf);
  const [n, side, cell, x, z, wide, wideCell] = v;
  let o = 8;
  const [lx, lz, lr, ly] = v.slice(o, (o += 4));
  const line = v.slice(o, (o += n * 2));
  const rise = v.slice(o, (o += n));
  const fine = Float32Array.from(v.slice(o, (o += side * side)), (q) => q / 100);
  const far = Float32Array.from(v.slice(o, o + wide * wide), (q) => q / 10);
  Object.assign(land, {
    mid: [x, z],
    fine: { side, cell, h: fine },
    far: { side: wide, cell: wideCell, h: far },
    lake: { x: lx / 10, z: lz / 10, r: lr / 10, y: ly / 10 },
    track: Array.from({ length: n }, (_, i) => [line[i * 2] / 20, rise[i] / 100, line[i * 2 + 1] / 20]),
  });
}
function sample({ side, cell, h }, x, z) {
  const u = (x - land.mid[0]) / cell + (side - 1) / 2;
  const v = (z - land.mid[1]) / cell + (side - 1) / 2;
  const i = Math.floor(u);
  const j = Math.floor(v);
  if (i < 0 || j < 0 || i >= side - 1 || j >= side - 1) return null;
  const a = u - i;
  const b = v - j;
  const k = j * side + i;
  return (h[k] * (1 - a) + h[k + 1] * a) * (1 - b) + (h[k + side] * (1 - a) + h[k + side + 1] * a) * b;
}
// height of the ground at a place
export const groundAt = F1 ? (x, z) => (land.fine ? (sample(land.fine, x, z) ?? sample(land.far, x, z) ?? 0) : 0) : () => 0;
