// world.js — the continent of AURALIS: heightfield terrain with six biomes, the golden road,
// eight named landmarks, the town of Lumenford, and every tree, rock, lamp and crystal baked
// into one static geometry. Also exports colliders, collectible spots and place names.
import { Geo, col, mixCol, clamp, lerp, smooth, rng, dist2d, TAU } from './engine.js';

export const HALF = 700;            // world is 1400 x 1400 metres
export const WATER_Y = 1.6;

export const LANDMARKS = [
  { id: 'town',    name: 'Lumenford',      x: 0,    z: 120,  icon: '⌂', color: '#ffd97a' },
  { id: 'spire',   name: 'The Skyspire',   x: -185, z: -70,  icon: '♜', color: '#cdbcf5' },
  { id: 'beacon',  name: 'Beacon Isle',    x: -475, z: 445,  icon: '✦', color: '#8fe3ff' },
  { id: 'arch',    name: 'The Sunken Arch',x: -295, z: 490,  icon: '∩', color: '#7fe8d8' },
  { id: 'mill',    name: 'Dune Windmill',  x: 435,  z: 295,  icon: '✿', color: '#ffb37a' },
  { id: 'shrine',  name: 'Frostfall Shrine', x: 65, z: -385, icon: '❄', color: '#dff4ff' },
  { id: 'cinder',  name: 'Cinder Beacon',  x: 475,  z: -365, icon: '♨', color: '#ff8a5c' },
  { id: 'colossus',name: 'Crown Colossus', x: -65,  z: -245, icon: '♛', color: '#ffe9ad' },
];

// Flattened pads under settlements and landmarks: [x, z, radius, height]
const PADS = [
  [0, 120, 120, 7], [0, 300, 70, 8], [-185, -70, 55, 16], [-475, 445, 62, 6],
  [435, 295, 60, 12], [65, -385, 62, 34], [475, -365, 66, 26], [-65, -245, 78, 20],
  [-295, 490, 46, 2], [300, 55, 90, 10], [-330, 330, 46, 4], [250, 215, 50, 9],
];

// ------------------------------------------------------------------ noise
function hash(ix, iz) {
  let n = (ix * 374761393 + iz * 668265263) | 0;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}
function vnoise(x, z, scale) {
  const gx = x / scale, gz = z / scale;
  const ix = Math.floor(gx), iz = Math.floor(gz);
  const fx = gx - ix, fz = gz - iz;
  const sx = fx * fx * (3 - 2 * fx), sz = fz * fz * (3 - 2 * fz);
  return lerp(lerp(hash(ix, iz), hash(ix + 1, iz), sx), lerp(hash(ix, iz + 1), hash(ix + 1, iz + 1), sx), sz);
}
const fbm = (x, z) => vnoise(x, z, 190) * 0.55 + vnoise(x, z, 85) * 0.3 + vnoise(x, z, 34) * 0.15;

/** Terrain height at (x,z). The one source of truth for rendering, walking and the map. */
export function heightAt(x, z) {
  let h = 4 + fbm(x, z) * 15;
  // Frostfall Peaks: a high northern ridge
  const north = smooth(-210, -520, z);
  h += north * north * (52 + vnoise(x, z, 130) * 46);
  h += Math.exp(-((x - 210) ** 2 + (z + 500) ** 2) / 26000) * 58;   // east peak
  h += Math.exp(-((x + 260) ** 2 + (z + 480) ** 2) / 30000) * 52;   // west peak
  // Cinder Flats plateau, north-east
  const cinder = smooth(180, 420, x) * smooth(-90, -300, z);
  h = lerp(h, 24 + vnoise(x, z, 46) * 9, cinder * 0.85);
  // Amber Dunes, south-east: smooth wind ridges
  const dunes = smooth(150, 400, x) * smooth(60, 320, z);
  h = lerp(h, 9 + Math.sin(x * 0.021 + z * 0.013) * 5.5 + vnoise(x, z, 90) * 7, dunes * 0.9);
  // Coral Lagoon, south-west: a drowned bowl
  const lag = Math.exp(-((x + 405) ** 2 + (z - 415) ** 2) / 52000);
  h = lerp(h, -13 + vnoise(x, z, 70) * 4, clamp(lag * 1.25, 0, 1));
  // Bloomwood rise, east
  h += Math.exp(-((x - 320) ** 2 + (z - 40) ** 2) / 42000) * 9;
  // The sea takes the rim of the continent
  const rim = Math.hypot(x, z);
  h = lerp(h, -20, smooth(600, 720, rim));
  // Settlement pads
  for (const [px, pz, pr, ph] of PADS) {
    const d = dist2d(x, z, px, pz);
    if (d < pr) h = lerp(ph, h, smooth(pr * 0.45, pr, d));
  }
  return h;
}

const C = {
  valeA: col('#35924a'), valeB: col('#6cb84a'), valeC: col('#2f8f4e'),
  bloomA: col('#7ab86a'), bloomB: col('#d9a8d8'),
  sand: col('#f2cf8b'), dune: col('#eebd72'), duneShade: col('#dfa558'),
  rock: col('#8d87a8'), rockDark: col('#6a6488'), snow: col('#f4f9ff'),
  cinder: col('#4a3a44'), cinderRed: col('#7a4038'), ash: col('#6e5a5e'),
  lagoonFloor: col('#d9e6a8'), beach: col('#f7e3ac'),
};
const region = (x, z, cx, cz, r) => clamp(1 - dist2d(x, z, cx, cz) / r, 0, 1);

/** Ground colour by biome, height, slope and a little noise so fields never look flat. */
export function groundColor(x, z, h) {
  const n = vnoise(x, z, 26), n2 = vnoise(x + 500, z - 300, 60);
  let c = mixCol(C.valeA, C.valeB, n);
  c = mixCol(c, C.valeC, smooth(0.62, 0.85, n2) * 0.7);
  const bloom = region(x, z, 320, 40, 300);
  c = mixCol(c, mixCol(C.bloomA, C.bloomB, n), bloom * 0.85);
  const dune = smooth(90, 330, x) * smooth(20, 260, z);
  c = mixCol(c, mixCol(C.duneShade, C.dune, n), clamp(dune * 1.25, 0, 1));
  const cinder = smooth(120, 370, x) * smooth(-40, -260, z);
  c = mixCol(c, mixCol(C.cinder, C.cinderRed, smooth(0.45, 0.8, n2)), clamp(cinder * 1.3, 0, 1));
  c = mixCol(c, C.ash, cinder * smooth(0.7, 0.95, n) * 0.6);
  const slope = Math.abs(heightAt(x + 7, z) - h) + Math.abs(heightAt(x, z + 7) - h);
  c = mixCol(c, C.rock, smooth(4.5, 9, slope) * 0.85);
  c = mixCol(c, C.rockDark, smooth(26, 48, h) * 0.55);
  c = mixCol(c, C.snow, Math.max(smooth(40, 58, h + n * 10), smooth(-255, -355, z) * smooth(14, 24, h)));
  c = mixCol(c, C.beach, smooth(4.6, 2.6, h));
  c = mixCol(c, C.lagoonFloor, smooth(1.8, -4, h));
  const v = 0.94 + n * 0.12;
  return [c[0] * v, c[1] * v, c[2] * v];
}

/** Name of the biome / place the player is standing in, for the HUD. */
export function placeAt(x, z) {
  for (const l of LANDMARKS) if (dist2d(x, z, l.x, l.z) < 78) return l.name;
  if (z < -280) return 'Frostfall Peaks';
  if (x > 240 && z < -140) return 'Cinder Flats';
  if (x > 210 && z > 170) return 'Amber Dunes';
  if (x < -230 && z > 230) return 'Coral Lagoon';
  if (x > 190 && z > -170 && z < 200) return 'Bloomwood';
  if (x < -190 && z < 60) return 'Skyspire Wilds';
  return 'Verdant Vale';
}

// ------------------------------------------------------------------ the golden road
const ROADS = [
  [[0, 430], [0, 320], [2, 215], [0, 130], [-40, 60], [-120, 0], [-175, -55]],
  [[0, 130], [90, 105], [185, 80], [285, 58], [345, 30]],
  [[-10, 150], [-110, 215], [-215, 275], [-318, 332]],
  [[15, 160], [120, 205], [240, 255], [345, 292], [425, 296]],
  [[-30, 70], [-48, -40], [-58, -140], [-64, -225]],
  [[-58, -255], [-10, -320], [40, -368], [62, -382]],
  [[80, -392], [210, -398], [340, -388], [462, -368]],
  [[345, 20], [405, -110], [445, -245], [468, -348]],
  [[-330, 345], [-405, 395], [-462, 432]],
];
function catmull(pts, samplesPerSeg = 14) {
  const out = [];
  const P = i => pts[clamp(i, 0, pts.length - 1)];
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = 0; j < samplesPerSeg; j++) {
      const t = j / samplesPerSeg, t2 = t * t, t3 = t2 * t;
      const f = k => 0.5 * ((2 * P(i)[k]) + (-P(i - 1)[k] + P(i + 1)[k]) * t +
        (2 * P(i - 1)[k] - 5 * P(i)[k] + 4 * P(i + 1)[k] - P(i + 2)[k]) * t2 +
        (-P(i - 1)[k] + 3 * P(i)[k] - 3 * P(i + 1)[k] + P(i + 2)[k]) * t3);
      out.push([f(0), f(1)]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
export const ROAD_LINES = ROADS.map(r => catmull(r));
const ROAD_PTS = ROAD_LINES.flat();
export function roadDist(x, z) {
  let m = 1e9;
  for (let i = 0; i < ROAD_PTS.length; i += 2) {
    const d = (ROAD_PTS[i][0] - x) ** 2 + (ROAD_PTS[i][1] - z) ** 2;
    if (d < m) m = d;
  }
  return Math.sqrt(m);
}

// ------------------------------------------------------------------ building blocks
const WALLS = ['#fff3dc', '#ffe3c2', '#f7dcc4', '#e8f0ff', '#ffe9ec', '#e6f5df'];
const ROOFS = ['#d9534f', '#7a5fd0', '#2e9db4', '#e8873a', '#c94f7c', '#4f9e57'];
const WOOD = col('#8a5a34'), WOOD_D = col('#65401f'), STONE = col('#b9b3c9'), STONE_D = col('#8d87a8');

function house(g, colliders, x, z, ry, s, wallHex, roofHex, R) {
  const y = heightAt(x, z);
  const w = 11 * s, d = 9 * s, h = 6.5 * s;
  g.box({ x, y: y + h / 2, z, ry }, w, h, d, col(wallHex));
  g.box({ x, y: y + 0.5, z, ry }, w + 0.8, 1, d + 0.8, STONE);
  g.roof({ x, y: y + h, z, ry }, w + 1.6, 4.2 * s, d + 1.6, col(roofHex));
  // door + glowing windows on the facing side
  const fx = Math.sin(ry), fz = Math.cos(ry), rx = Math.cos(ry), rz = -Math.sin(ry);
  const at = (side, up, out) => ({ x: x + rx * side + fx * out, y: y + up, z: z + rz * side + fz * out, ry });
  g.box(at(0, 2.1 * s, d / 2 + 0.12), 2 * s, 4.2 * s, 0.3, WOOD_D);
  for (const side of [-3.2 * s, 3.2 * s]) {
    g.box(at(side, 3.6 * s, d / 2 + 0.12), 1.7 * s, 1.9 * s, 0.25, col('#ffd97a'), 0.75);
    g.box(at(side, 3.6 * s, -d / 2 - 0.12), 1.7 * s, 1.9 * s, 0.25, col('#ffd97a'), 0.6);
  }
  if (R() < 0.6) { // chimney with a smoke-grey cap
    const c = at(w * 0.28, h + 3.4 * s, 0);
    g.box(c, 1.4 * s, 3.4 * s, 1.4 * s, STONE_D);
  }
  colliders.push({ x, z, r: Math.max(w, d) * 0.62 });
}
function pine(g, colliders, x, z, s, tint) {
  const y = heightAt(x, z);
  g.cyl({ x, y: y + 2.2 * s, z }, 0.55 * s, 4.4 * s, 6, WOOD_D);
  const c1 = mixCol(col('#2e7d4f'), col('#57b84e'), tint);
  g.cone({ x, y: y + 6.4 * s, z }, 3.6 * s, 7 * s, 8, c1);
  g.cone({ x, y: y + 10 * s, z }, 2.7 * s, 6 * s, 8, mixCol(c1, col('#8fd45e'), 0.35));
  g.cone({ x, y: y + 13.2 * s, z }, 1.8 * s, 5 * s, 8, mixCol(c1, col('#b8e986'), 0.5));
  colliders.push({ x, z, r: 1.1 * s });
}
function roundTree(g, colliders, x, z, s, palette, R) {
  const y = heightAt(x, z);
  g.cyl({ x, y: y + 2.6 * s, z, rz: (R() - 0.5) * 0.14 }, 0.7 * s, 5.2 * s, 6, WOOD);
  const c = col(palette[Math.floor(R() * palette.length)]);
  g.sphere({ x, y: y + 8.2 * s, z }, 4.6 * s, c, 0, 9, 6, 0.88);
  g.sphere({ x: x + 2.8 * s, y: y + 6.6 * s, z: z + 1.2 * s }, 3.1 * s, mixCol(c, col('#ffffff'), 0.14), 0, 8, 5, 0.9);
  g.sphere({ x: x - 2.6 * s, y: y + 7 * s, z: z - 1.4 * s }, 2.8 * s, mixCol(c, col('#000000'), 0.1), 0, 8, 5, 0.9);
  colliders.push({ x, z, r: 1.2 * s });
}
function palm(g, colliders, x, z, s, R) {
  const y = heightAt(x, z), lean = (R() - 0.5) * 0.5, ry = R() * TAU;
  const topX = x + Math.sin(ry) * lean * 9 * s, topZ = z + Math.cos(ry) * lean * 9 * s;
  g.frustum({ x: (x + topX) / 2, y: y + 4.6 * s, z: (z + topZ) / 2, ry, rx: lean }, 0.55 * s, 0.38 * s, 9.4 * s, 6, col('#a97c50'));
  for (let i = 0; i < 7; i++) {
    const a = i / 7 * TAU + R() * 0.4;
    g.cone({ x: topX + Math.sin(a) * 3.4 * s, y: y + 9.6 * s, z: topZ + Math.cos(a) * 3.4 * s, ry: a, rx: 1.85 },
      1.05 * s, 7.6 * s, 5, mixCol(col('#2fae6e'), col('#8fe388'), R()));
  }
  g.sphere({ x: topX, y: y + 9.2 * s, z: topZ }, 0.9 * s, col('#8a5a34'), 0, 7, 5);
  colliders.push({ x, z, r: 1 * s });
}
function cactus(g, colliders, x, z, s, R) {
  const y = heightAt(x, z), c = col('#3f9e57');
  g.cyl({ x, y: y + 3.4 * s, z }, 0.95 * s, 6.8 * s, 8, c);
  g.sphere({ x, y: y + 6.8 * s, z }, 0.95 * s, c, 0, 8, 4, 0.7);
  for (const side of [-1, 1]) if (R() < 0.8) {
    g.cyl({ x: x + side * 1.7 * s, y: y + 3.6 * s, z, rz: side * 1.35 }, 0.55 * s, 2.2 * s, 7, c);
    g.cyl({ x: x + side * 2.6 * s, y: y + 4.9 * s, z }, 0.55 * s, 2.8 * s, 7, mixCol(c, col('#8fd45e'), 0.3));
  }
  g.sphere({ x, y: y + 7.5 * s, z }, 0.5 * s, col('#ff7d9c'), 0.35, 7, 4);
  colliders.push({ x, z, r: 1.2 * s });
}
function rock(g, colliders, x, z, s, tintHex, R) {
  const y = heightAt(x, z);
  g.sphere({ x, y: y + s * 0.55, z, ry: R() * TAU }, s * 1.7, col(tintHex), 0, 7, 5, 0.72);
  g.sphere({ x: x + s * 1.2, y: y + s * 0.35, z: z + s * 0.5 }, s, mixCol(col(tintHex), col('#ffffff'), 0.1), 0, 7, 4, 0.7);
  if (s > 1.6) colliders.push({ x, z, r: s * 1.55 });
}
function lamp(g, x, z) {
  const y = heightAt(x, z);
  g.cyl({ x, y: y + 2.6, z }, 0.22, 5.2, 6, col('#3c3554'));
  g.sphere({ x, y: y + 5.6, z }, 0.85, col('#ffe9ad'), 0.95, 8, 5);
  g.cone({ x, y: y + 6.7, z }, 1.15, 1.3, 6, col('#3c3554'));
}
function crystal(g, x, z, s, hex) {
  const y = heightAt(x, z);
  g.frustum({ x, y: y + 2.6 * s, z, rz: 0.16 }, 1.15 * s, 0.12 * s, 5.6 * s, 6, col(hex), 0.55);
  g.frustum({ x: x + 1.6 * s, y: y + 1.6 * s, z: z + 0.7 * s, rz: -0.3 }, 0.8 * s, 0.08 * s, 3.6 * s, 6, mixCol(col(hex), col('#ffffff'), 0.25), 0.55);
  g.frustum({ x: x - 1.4 * s, y: y + 1.2 * s, z: z - 0.5 * s, rx: 0.28 }, 0.65 * s, 0.06 * s, 2.8 * s, 6, col(hex), 0.45);
}

// ------------------------------------------------------------------ landmarks
function buildTown(g, colliders, R) {
  const spots = [
    [-34, 84, 0.4], [-16, 76, 0.1], [14, 74, -0.2], [36, 86, -0.5], [-46, 118, 1.2], [48, 120, -1.3],
    [-38, 156, 2.6], [40, 158, -2.7], [-18, 172, 3.0], [20, 174, 3.3], [-62, 92, 0.9], [64, 96, -0.9],
    [-58, 148, 2.1], [60, 150, -2.2], [0, 58, 0], [-84, 122, 1.5], [86, 124, -1.6],
  ];
  spots.forEach(([x, z, ry], i) => house(g, colliders, x, z, ry, 0.95 + R() * 0.5, WALLS[i % WALLS.length], ROOFS[i % ROOFS.length], R));
  // fountain plaza
  const fy = heightAt(0, 120);
  g.cyl({ x: 0, y: fy + 0.9, z: 120 }, 7.5, 1.8, 18, STONE);
  g.disc(0, fy + 1.85, 120, 6.8, col('#5fd4e8'), 0.35, 18);
  g.cyl({ x: 0, y: fy + 3.6, z: 120 }, 0.8, 5.4, 8, STONE_D);
  g.cyl({ x: 0, y: fy + 5.2, z: 120 }, 3.1, 0.7, 14, STONE);
  g.sphere({ x: 0, y: fy + 7.6, z: 120 }, 1.5, col('#8fe3ff'), 0.8, 10, 6);
  colliders.push({ x: 0, z: 120, r: 8.2 });
  // market stalls with striped awnings
  for (const [x, z, ry, hex] of [[-22, 104, 0.5, '#e8873a'], [24, 102, -0.4, '#7a5fd0'], [-26, 138, 2.7, '#2e9db4'], [27, 140, -2.8, '#c94f7c']]) {
    const y = heightAt(x, z);
    g.box({ x, y: y + 1.4, z, ry }, 7, 2.8, 3.4, WOOD);
    g.roof({ x, y: y + 3.4, z, ry }, 8.4, 2.2, 5, col(hex));
    for (let i = -2; i <= 2; i++) g.sphere({ x: x + Math.cos(ry) * i * 1.4, y: y + 3.1, z: z - Math.sin(ry) * i * 1.4 }, 0.62,
      col(['#ff6b6b', '#ffd93d', '#6bcb77', '#ff9f45', '#c77dff'][i + 2]), 0.15, 7, 5);
    colliders.push({ x, z, r: 4.4 });
  }
  // bunting poles + lamps around the plaza, flower planters
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU, x = Math.sin(a) * 17, z = 120 + Math.cos(a) * 17;
    lamp(g, x, z);
    const bx = Math.sin(a + 0.4) * 17, bz = 120 + Math.cos(a + 0.4) * 17;
    for (let j = 1; j < 6; j++) {
      const t = j / 6, px = lerp(x, bx, t), pz = lerp(z, bz, t);
      g.panel({ x: px, y: heightAt(px, pz) + 5.9 - Math.sin(t * Math.PI) * 0.9, z: pz, ry: a + 0.2 }, 1.1, 1.5,
        col(['#ff6b6b', '#ffd93d', '#6bcb77', '#4d96ff', '#c77dff'][(i + j) % 5]), 0.1);
    }
  }
}
function buildSkyspire(g, colliders, R) {
  const x = -185, z = -70, y = heightAt(x, z);
  g.frustum({ x, y: y + 26, z }, 13, 8.5, 52, 10, col('#cfc6ea'));
  g.frustum({ x, y: y + 55, z }, 9.5, 6, 10, 10, col('#a99ad6'));
  g.cone({ x, y: y + 74, z }, 8.5, 30, 10, col('#5a4a9e'));
  g.sphere({ x, y: y + 91, z }, 2.6, col('#cdbcf5'), 0.95, 10, 6);
  for (let i = 0; i < 7; i++) { // spiral glowing windows
    const a = i * 1.15, wy = y + 10 + i * 6.4, r = 12.4 - i * 0.62;
    g.box({ x: x + Math.sin(a) * r, y: wy, z: z + Math.cos(a) * r, ry: a }, 2.2, 3.4, 0.5, col('#ffe9ad'), 0.85);
  }
  for (let i = 0; i < 4; i++) { // buttress fins
    const a = i / 4 * TAU + 0.4;
    g.box({ x: x + Math.sin(a) * 13, y: y + 9, z: z + Math.cos(a) * 13, ry: a, rx: 0.32 }, 3.4, 22, 7, col('#a99ad6'));
  }
  g.box({ x, y: y + 4.5, z: z + 13.2 }, 5, 9, 1, WOOD_D);
  crystal(g, x + 20, z + 14, 1.5, '#b79cff'); crystal(g, x - 22, z + 8, 1.1, '#8fe3ff');
  colliders.push({ x, z, r: 13.5 });
}
function buildLighthouse(g, colliders) {
  const x = -475, z = 445, y = heightAt(x, z);
  for (let i = 0; i < 5; i++)
    g.frustum({ x, y: y + 4 + i * 8, z }, 7.5 - i * 0.7, 6.8 - i * 0.7, 8, 12, col(i % 2 ? '#f4f6ff' : '#e04f5f'));
  g.cyl({ x, y: y + 45, z }, 5.6, 2, 12, col('#3c3554'));
  g.cyl({ x, y: y + 49.5, z }, 3.6, 7, 10, col('#ffe9ad'), 0.95);
  g.cone({ x, y: y + 57, z }, 5.4, 8, 10, col('#3c3554'));
  g.box({ x, y: y + 4, z: z - 7.4 }, 4, 8, 1, WOOD_D);
  house(g, colliders, x + 22, z + 10, -0.7, 0.9, '#fff3dc', '#2e9db4', rng(7));
  colliders.push({ x, z, r: 8 });
}
function buildArch(g, colliders) {
  const x = -295, z = 490;
  for (const side of [-1, 1]) {
    const px = x + side * 26;
    g.frustum({ x: px, y: 12, z, rz: -side * 0.1 }, 8, 5.5, 30, 8, col('#cfd8dc'));
    g.sphere({ x: px, y: 2, z: z + 6 }, 6, col('#b8c4cc'), 0, 8, 5, 0.7);
    colliders.push({ x: px, z, r: 8 });
  }
  for (let i = 0; i <= 10; i++) { // the arch span, segment by segment
    const t = i / 10, a = Math.PI * t;
    const px = x - Math.cos(a) * 26, py = 26 + Math.sin(a) * 17;
    g.box({ x: px, y: py, z, rz: a - Math.PI / 2 }, 11, 6.5, 9, mixCol(col('#cfd8dc'), col('#8fe3ff'), Math.sin(a) * 0.35));
  }
  crystal(g, x, z - 14, 1.2, '#5fd4e8');
}
function buildWindmill(g, colliders, R) {
  const x = 435, z = 295, y = heightAt(x, z);
  g.frustum({ x, y: y + 15, z }, 10.5, 6.5, 30, 10, col('#f7e3c2'));
  g.cone({ x, y: y + 36, z }, 8.6, 13, 10, col('#c96a3a'));
  g.box({ x, y: y + 4.5, z: z + 10.2 }, 5, 9, 1, WOOD_D);
  for (let i = 0; i < 3; i++) g.box({ x: x + (i - 1) * 5.5, y: y + 13 + i * 6, z: z + 8.6 - i * 0.8 }, 2.4, 3.2, 0.5, col('#ffd97a'), 0.8);
  colliders.push({ x, z, r: 11 });
  house(g, colliders, x - 30, z + 22, 0.8, 1.0, '#ffe3c2', '#e8873a', R);
  for (let i = 0; i < 26; i++) { // wheat field
    const wx = x - 55 + R() * 60, wz = z - 34 + R() * 30;
    g.cone({ x: wx, y: heightAt(wx, wz) + 1.7, z: wz }, 1.5, 3.6, 6, mixCol(col('#e8b84b'), col('#ffd97a'), R()));
  }
}
function buildShrine(g, colliders, R) {
  const x = 65, z = -385, y = heightAt(x, z);
  g.cyl({ x, y: y + 1.2, z }, 19, 2.4, 20, col('#aebfe0'));
  g.cyl({ x, y: y + 3.2, z }, 14.5, 2, 20, col('#cfdff5'));
  for (let i = 0; i < 8; i++) {
    const a = i / 8 * TAU, px = x + Math.sin(a) * 13.5, pz = z + Math.cos(a) * 13.5;
    g.cyl({ x: px, y: y + 11, z: pz }, 1.5, 15, 8, col('#e8f2ff'));
    g.box({ x: px, y: y + 19.2, z: pz, ry: a }, 3.6, 1.6, 3.6, col('#aebfe0'));
    colliders.push({ x: px, z: pz, r: 1.9 });
  }
  g.frustum({ x, y: y + 22.5, z }, 16.5, 13, 3.4, 20, col('#8fb6dd'));
  g.cone({ x, y: y + 30, z }, 13.5, 12, 20, col('#5a7fc9'));
  g.sphere({ x, y: y + 37.5, z }, 2.2, col('#dff4ff'), 0.95, 10, 6);
  crystal(g, x, z, 2.6, '#8fe3ff'); // the Frost Shard altar crystal (dynamic shard floats above in main)
  for (let i = 0; i < 9; i++) {
    const a = R() * TAU, d = 26 + R() * 44;
    crystal(g, x + Math.sin(a) * d, z + Math.cos(a) * d, 0.8 + R() * 1.3, i % 2 ? '#8fe3ff' : '#cdbcf5');
  }
  colliders.push({ x, z, r: 4.5 });
}
function buildCinderBeacon(g, colliders, R) {
  const x = 475, z = -365, y = heightAt(x, z);
  g.frustum({ x, y: y + 13, z }, 11, 6, 26, 8, col('#4a3a44'));
  g.frustum({ x, y: y + 30, z }, 6.4, 8.6, 8, 8, col('#6e4a44'));
  g.cyl({ x, y: y + 35.5, z }, 7.6, 3, 10, col('#3a2c34'));
  for (let i = 0; i < 6; i++) {
    const a = i / 6 * TAU;
    g.frustum({ x: x + Math.sin(a) * 8.5, y: y + 40, z: z + Math.cos(a) * 8.5, rz: Math.cos(a) * 0.35, rx: -Math.sin(a) * 0.35 },
      1.3, 0.15, 9, 6, col('#ff8a5c'), 0.5);
  }
  for (let i = 0; i < 7; i++) { // lava pools
    const a = R() * TAU, d = 30 + R() * 95, px = x + Math.sin(a) * d, pz = z + Math.cos(a) * d;
    g.disc(px, heightAt(px, pz) + 0.35, pz, 5 + R() * 8, col('#ff6a2a'), 0.85, 14);
    g.disc(px, heightAt(px, pz) + 0.5, pz, 2.6 + R() * 3.6, col('#ffd93d'), 0.95, 12);
  }
  colliders.push({ x, z, r: 11.5 });
}
function buildColossus(g, colliders) {
  const x = -65, z = -245, y = heightAt(x, z), ry = 0.25;
  const stone = col('#9a92b8'), stoneL = col('#c3bce0'), gold = col('#f0b93c');
  g.cyl({ x, y: y + 2, z }, 24, 4, 20, STONE_D);
  g.cyl({ x, y: y + 5, z }, 18, 2.4, 20, STONE);
  const B = (lx, ly, lz, w, h, d, c, e = 0, rx = 0, rz = 0) => {
    const wx = x + lx * Math.cos(ry) + lz * Math.sin(ry), wz = z - lx * Math.sin(ry) + lz * Math.cos(ry);
    g.box({ x: wx, y: y + ly, z: wz, ry, rx, rz }, w, h, d, c, e);
  };
  B(-6, 17, 0, 7.5, 24, 8.5, stone); B(6, 17, 0, 7.5, 24, 8.5, stone);          // legs
  B(-6, 5.5, 2.5, 8.5, 3, 13, stoneL); B(6, 5.5, 2.5, 8.5, 3, 13, stoneL);       // feet
  B(0, 37, 0, 21, 18, 11, stoneL);                                                // torso
  B(0, 31, 5.8, 22, 3.4, 1.2, gold, 0.35);                                        // belt
  B(0, 42, 5.9, 9, 9, 1.2, col('#8fe3ff'), 0.8);                                  // heart crystal
  B(-15.5, 38, 0, 6, 26, 7, stone, 0, 0, 0.1); B(15.5, 38, 0, 6, 26, 7, stone, 0, 0, -0.1); // arms
  B(-17, 23.5, 1, 7, 6, 8, stoneL); B(17, 23.5, 1, 7, 6, 8, stoneL);              // fists
  B(0, 51.5, 0, 11, 10, 10, stoneL);                                              // head
  B(-2.8, 52.5, 5.1, 2.2, 1.6, 0.6, col('#ffe9ad'), 0.95); B(2.8, 52.5, 5.1, 2.2, 1.6, 0.6, col('#ffe9ad'), 0.95); // eyes
  B(0, 48.6, 5.1, 5.5, 1.1, 0.6, stone);                                          // mouth
  for (let i = -2; i <= 2; i++) B(i * 4.4, 59.5 + (2 - Math.abs(i)) * 1.6, 0, 2.6, 6 + (2 - Math.abs(i)) * 3, 2.6, gold, 0.45, 0, i * 0.13); // crown spikes
  B(0, 57.4, 0, 13.5, 2.6, 11.5, gold, 0.4);                                      // crown band
  colliders.push({ x, z, r: 17 });
}

// ------------------------------------------------------------------ assemble
export function buildWorld() {
  const R = rng(20261224);
  const g = new Geo(), colliders = [];

  // terrain
  const STEP = 10, N = Math.floor(HALF * 2 / STEP);
  const heights = new Float32Array((N + 1) * (N + 1));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++)
    heights[j * (N + 1) + i] = heightAt(-HALF + i * STEP, -HALF + j * STEP);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * STEP, z = -HALF + j * STEP;
    const P = (di, dj) => [x + di * STEP, heights[(j + dj) * (N + 1) + i + di], z + dj * STEP];
    const c00 = groundColor(x, z, heights[j * (N + 1) + i]);
    const c01 = groundColor(x, z + STEP, heights[(j + 1) * (N + 1) + i]);
    const c11 = groundColor(x + STEP, z + STEP, heights[(j + 1) * (N + 1) + i + 1]);
    const c10 = groundColor(x + STEP, z, heights[j * (N + 1) + i + 1]);
    g.triC(P(0, 0), P(0, 1), P(1, 1), c00, c01, c11);
    g.triC(P(0, 0), P(1, 1), P(1, 0), c00, c11, c10);
  }

  // golden road ribbons + edge stones + lamps
  const roadC = col('#e8d9ae'), roadEdge = col('#c9a86a');
  for (const line of ROAD_LINES) {
    for (let i = 0; i < line.length - 1; i++) {
      const [ax, az] = line[i], [bx, bz] = line[i + 1];
      if (heightAt(ax, az) < WATER_Y + 0.4 && heightAt(bx, bz) < WATER_Y + 0.4) continue; // lagoon crossing is by skiff
      const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, w = 4.6;
      const lift = (px, pz) => Math.max(heightAt(px, pz), WATER_Y - 0.4) + 0.32;
      g.quad([ax + nx * w, lift(ax + nx * w, az + nz * w), az + nz * w],
             [bx + nx * w, lift(bx + nx * w, bz + nz * w), bz + nz * w],
             [bx - nx * w, lift(bx - nx * w, bz - nz * w), bz - nz * w],
             [ax - nx * w, lift(ax - nx * w, az - nz * w), az - nz * w], i % 2 ? roadC : mixCol(roadC, roadEdge, 0.35));
    }
    for (let i = 6; i < line.length; i += 16) {
      const [lx, lz] = line[i];
      if (heightAt(lx, lz) > WATER_Y + 1) lamp(g, lx + 6.5, lz + 2);
    }
  }
  // wooden dock at the lagoon shore
  for (let i = 0; i < 9; i++) {
    const x = -322 - i * 4.4, z = 336 + i * 3.1;
    g.box({ x, y: WATER_Y + 1.1, z, ry: 0.95 }, 5.4, 0.7, 4.2, WOOD);
    g.cyl({ x: x + 2, y: WATER_Y - 0.6, z: z + 1.4 }, 0.4, 4.4, 6, WOOD_D);
    g.cyl({ x: x - 2, y: WATER_Y - 0.6, z: z - 1.4 }, 0.4, 4.4, 6, WOOD_D);
  }

  buildTown(g, colliders, R);
  buildSkyspire(g, colliders, R);
  buildLighthouse(g, colliders);
  buildArch(g, colliders);
  buildWindmill(g, colliders, R);
  buildShrine(g, colliders, R);
  buildCinderBeacon(g, colliders, R);
  buildColossus(g, colliders);

  // vegetation & props scattered by biome
  let placed = 0, guard = 0;
  while (placed < 980 && guard++ < 9000) {
    const x = (R() * 2 - 1) * 660, z = (R() * 2 - 1) * 660;
    const h = heightAt(x, z);
    if (h < WATER_Y + 0.7 || h > 52) continue;
    if (roadDist(x, z) < 13) continue;
    if (LANDMARKS.some(l => dist2d(x, z, l.x, l.z) < 52)) continue;
    if (dist2d(x, z, 0, 120) < 105) continue;
    const slope = Math.abs(heightAt(x + 6, z) - h) + Math.abs(heightAt(x, z + 6) - h);
    if (slope > 7.5) continue;
    const s = 0.8 + R() * 0.9;
    const dune = smooth(150, 400, x) * smooth(60, 320, z);
    const cinder = smooth(180, 420, x) * smooth(-90, -300, z);
    const bloom = region(x, z, 320, 40, 300);
    const shore = h < 5.5 && x < -160 && z > 180;
    const roll = R();
    if (cinder > 0.45) { if (roll < 0.4) rock(g, colliders, x, z, 1.4 + R() * 2.2, '#4a3a44', R); else if (roll < 0.62) crystal(g, x, z, 0.7 + R(), '#ff8a5c'); else continue; }
    else if (dune > 0.45) { if (roll < 0.55) cactus(g, colliders, x, z, s, R); else if (roll < 0.8) rock(g, colliders, x, z, 1 + R() * 1.8, '#d9a86a', R); else continue; }
    else if (shore) { if (roll < 0.75) palm(g, colliders, x, z, s, R); else rock(g, colliders, x, z, 1 + R() * 1.6, '#cfd8dc', R); }
    else if (bloom > 0.4 && roll < 0.82) roundTree(g, colliders, x, z, s * 1.15, ['#ff9ecf', '#ffb7dd', '#c77dff', '#ff8fab', '#f9c6ff'], R);
    else if (z < -180 || h > 24) { if (roll < 0.8) pine(g, colliders, x, z, s, R() * 0.3); else rock(g, colliders, x, z, 1.6 + R() * 2.4, '#8d87a8', R); }
    else if (roll < 0.52) roundTree(g, colliders, x, z, s, ['#57b84e', '#7ec850', '#a8d86a', '#3f9e57'], R);
    else if (roll < 0.86) pine(g, colliders, x, z, s, R());
    else rock(g, colliders, x, z, 1 + R() * 2, '#9a94b0', R);
    placed++;
  }
  // flower drifts + grass tufts in the vale and bloomwood
  const FLOWERS = ['#ff6b9d', '#ffd93d', '#ffffff', '#c77dff', '#ff9f45'];
  for (let i = 0; i < 1500; i++) {
    const cx = R() < 0.55 ? (R() * 2 - 1) * 330 : 320 + (R() * 2 - 1) * 230;
    const cz = R() < 0.55 ? 130 + (R() * 2 - 1) * 300 : 40 + (R() * 2 - 1) * 230;
    const h = heightAt(cx, cz);
    if (h < WATER_Y + 1 || h > 26 || roadDist(cx, cz) < 6) continue;
    if (R() < 0.55) g.sphere({ x: cx, y: h + 0.55, z: cz }, 0.55 + R() * 0.4, col(FLOWERS[i % 5]), 0.25, 6, 4, 0.7);
    else g.cone({ x: cx, y: h + 0.8, z: cz }, 0.75, 1.7, 5, mixCol(col('#57b84e'), col('#b8e986'), R()));
  }
  // coral heads poking out of the lagoon + lily pads
  for (let i = 0; i < 90; i++) {
    const x = -405 + (R() * 2 - 1) * 235, z = 415 + (R() * 2 - 1) * 215;
    if (heightAt(x, z) > WATER_Y - 1) continue;
    if (R() < 0.5) g.sphere({ x, y: WATER_Y + 0.15, z }, 1.4 + R() * 2.2, col(['#ff8fab', '#ff9f45', '#c77dff', '#ff6b6b'][i % 4]), 0.2, 7, 4, 0.55);
    else g.disc(x, WATER_Y + 0.22, z, 1.6 + R() * 1.8, col('#4f9e57'), 0, 9);
  }
  // snow pines dusted white on the high ridge, boulders everywhere
  for (let i = 0; i < 130; i++) {
    const x = (R() * 2 - 1) * 600, z = -300 - R() * 330, h = heightAt(x, z);
    if (h < 18 || h > 66 || roadDist(x, z) < 14) continue;
    pine(g, colliders, x, z, 0.9 + R() * 0.8, R() * 0.15);
    g.cone({ x, y: h + 12.6, z }, 1.5, 3.4, 8, col('#f4f9ff'));
  }

  // collectibles: 40 wind motes strung along roads, shores and secret corners
  const motes = [];
  const moteSpots = [
    [0, 265], [-30, 190], [40, 150], [-90, 40], [-150, -30], [120, 92], [210, 72], [300, 30], [330, 95], [265, 130],
    [355, -40], [400, -150], [440, -260], [180, 225], [290, 272], [380, 330], [470, 350], [500, 250], [-140, 240],
    [-255, 300], [-360, 375], [-430, 420], [-380, 500], [-295, 455], [-520, 380], [-60, -90], [-62, -175], [-20, -290],
    [118, -338], [120, -420], [230, -400], [360, -385], [520, -320], [430, -430], [-260, -160], [-330, -40], [-120, 300],
    [90, 300], [150, -60], [-40, -470],
  ];
  for (const [x, z] of moteSpots) motes.push({ x, z, y: Math.max(heightAt(x, z), WATER_Y) + 2.6, taken: false });
  const chests = [
    { x: -215, z: -105 }, { x: 345, z: 120 }, { x: -520, z: 470 }, { x: 505, z: 385 },
    { x: 150, z: -440 }, { x: 535, z: -300 },
  ].map(c => ({ ...c, y: heightAt(c.x, c.z), opened: false }));

  // water: one big translucent sheet (the sea + lagoon share a level)
  const water = new Geo();
  const WN = 26, WEXT = HALF + 420, WSTEP = WEXT * 2 / WN;
  for (let j = 0; j < WN; j++) for (let i = 0; i < WN; i++) {
    const x = -WEXT + i * WSTEP, z = -WEXT + j * WSTEP;
    const shade = 0.94 + vnoise(x, z, 150) * 0.12;
    const wc = col('#1493c4', shade);
    water.quad([x, WATER_Y, z], [x, WATER_Y, z + WSTEP], [x + WSTEP, WATER_Y, z + WSTEP], [x + WSTEP, WATER_Y, z], wc, 0.22);
  }

  return { geo: g, water, colliders, motes, chests };
}
