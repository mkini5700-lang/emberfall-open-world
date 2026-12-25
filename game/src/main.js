// main.js — AURALIS: Crown of the Nine Winds. Game state, input, quests, actors, HUD,
// minimap + route map, synthesized sound, screenshot staging (?shot=cover|skiff|shrine|map)
// and a headless self-test (?test=1) that exercises movement, collision, the skiff and quests.
import { Geo, Renderer, col, mixCol, clamp, lerp, smooth, rng, dist2d, TAU, perspective, lookAt, multiply } from './engine.js';
import { HALF, WATER_Y, LANDMARKS, ROAD_LINES, heightAt, groundColor, placeAt, buildWorld } from './world.js';

const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const R = rng(987654);
const world = buildWorld();
const renderer = new Renderer($('gl'));
renderer.upload('static', world.geo);
renderer.upload('water', world.water);

// sky dome: gradient + sun, fog-exempt (emissive 0.99), wound inward
{
  const sky = new Geo(), seg = 28, rings = 12, rad = 2400;
  const top = col('#2f7fd0'), mid = col('#7ec3ee'), low = col('#ffd9a0');
  const P = (p, a) => [Math.sin(p) * Math.sin(a) * rad, Math.cos(p) * rad, Math.sin(p) * Math.cos(a) * rad];
  const C = p => { const t = Math.cos(p); return t > 0.25 ? mixCol(mid, top, smooth(0.25, 0.95, t)) : mixCol(low, mid, smooth(-0.12, 0.25, t)); };
  for (let j = 0; j < rings; j++) {
    const p0 = j / rings * Math.PI, p1 = (j + 1) / rings * Math.PI;
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU, c = C((p0 + p1) / 2);
      sky.quad(P(p0, a0), P(p0, a1), P(p1, a1), P(p1, a0), c, 0.99);
    }
  }
  const sunDir = renderer.sun;
  sky.sphere({ x: sunDir[0] * 2150, y: sunDir[1] * 2150, z: sunDir[2] * 2150 }, 95, col('#fff3c4'), 0.99, 16, 10);
  sky.sphere({ x: sunDir[0] * 2150, y: sunDir[1] * 2150, z: sunDir[2] * 2150 }, 160, col('#ffe9ad'), 0.97, 16, 10);
  renderer.upload('sky', sky);
}

// ------------------------------------------------------------------ state
const QUESTS = [
  { title: "The Elder's Summons", text: 'Speak with Elder Mira by the Lumenford fountain.', target: () => [6, 108], place: 'Lumenford' },
  { title: 'Motes of the Bloomwood', text: 'Gather 5 wind motes — they drift along roads and through the pink Bloomwood, east of town.', target: () => [300, 55], place: 'Bloomwood' },
  { title: 'Across the Coral Lagoon', text: 'Ride your hover-skiff (F) south-west across the lagoon and light the Beacon Isle brazier.', target: () => [-466, 436], place: 'Beacon Isle' },
  { title: 'The Sunseed Delivery', text: 'Carry the sunseed east to Keeper Bram at the Dune Windmill.', target: () => [426, 306], place: 'Dune Windmill' },
  { title: 'The Frost Shard', text: 'North to the Frostfall Shrine. Its stone sentinel does not share — sword ready (click).', target: () => [65, -385], place: 'Frostfall Shrine' },
  { title: 'Wake the Cinder Beacon', text: 'East across the peaks to the Cinder Flats. Light the beacon and take its shard.', target: () => [466, -356], place: 'Cinder Beacon' },
  { title: 'Crown the Colossus', text: 'Bring the three shards to the Crown Colossus and set them in the altar. The winds are watching.', target: () => [-65, -218], place: 'Crown Colossus' },
  { title: 'The Nine Winds Sing', text: 'Auralis is whole again. Roam free: find all 40 motes and 6 chests, or start a new journey (R).', target: () => [-65, -245], place: 'Crown Colossus' },
];
const state = {};
function reset() {
  Object.assign(state, {
    mode: 'title', time: 0, elapsed: 0, quest: 0, questMotes: 0, motes: 0, shards: 0,
    hearts: 5, maxHearts: 5, hurtT: 0, swingT: 0, swingCd: 0, bannerT: 0, won: false,
    beacons: { lagoon: false, cinder: false }, mapOpen: false, startedAt: 0,
    player: { x: 0, z: 300, y: heightAt(0, 300), vy: 0, face: Math.PI, speed: 0, grounded: true, walk: 0, riding: false },
    skiff: { x: 9, z: 291, y: heightAt(9, 291) + 1.1, face: Math.PI - 0.4, vx: 0, vz: 0, lean: 0 },
    cam: { yaw: Math.PI, pitch: 0.34, dist: 27 },
    particles: [], floaters: [],
  });
  for (const m of world.motes) m.taken = false;
  for (const c of world.chests) c.opened = false;
  npcs.forEach((n, i) => { n.x = n.home[0]; n.z = n.home[1]; n.tx = n.home[0]; n.tz = n.home[1]; n.wait = i * 0.7; });
  sentinels.forEach(s => { s.x = s.home[0]; s.z = s.home[1]; s.hp = 3; s.dead = false; s.atkCd = 0; s.flash = 0; });
  updateQuestCard();
}
const npcs = [
  { name: 'Elder Mira', home: [6, 108], robe: '#7a5fd0', hat: '#5a4a9e', elder: true, wander: 7 },
  { name: 'Keeper Bram', home: [426, 306], robe: '#c96a3a', hat: '#e8b84b', wander: 9 },
  ...Array.from({ length: 9 }, (_, i) => ({
    name: 'Villager', home: [Math.sin(i * 2.4) * 34, 120 + Math.cos(i * 2.4) * 34],
    robe: ['#2e9db4', '#c94f7c', '#4f9e57', '#e8873a', '#d9534f'][i % 5],
    hat: ['#e8b84b', '#8a5a34', '#f4f6ff'][i % 3], wander: 30,
  })),
].map(n => ({ ...n, x: n.home[0], z: n.home[1], tx: n.home[0], tz: n.home[1], face: R() * TAU, wait: R() * 3, walk: R() * 9 }));
const sentinels = [
  { home: [52, -362] }, { home: [84, -398] }, { home: [452, -338] }, { home: [498, -392] }, { home: [-38, -205] },
].map(s => ({ ...s, x: s.home[0], z: s.home[1], face: 0, hp: 3, dead: false, atkCd: 0, flash: 0, walk: 0 }));
const grazers = Array.from({ length: 11 }, (_, i) => {
  const bloom = i > 7;
  return { x: bloom ? 280 + R() * 120 : -150 + R() * 300, z: bloom ? R() * 120 - 20 : 60 + R() * 260,
    face: R() * TAU, tx: 0, tz: 0, wait: R() * 4, walk: R() * 9, graze: R() };
});
const birds = Array.from({ length: 16 }, (_, i) => ({
  cx: LANDMARKS[i % LANDMARKS.length].x, cz: LANDMARKS[i % LANDMARKS.length].z,
  r: 55 + R() * 90, h: 52 + R() * 38, a: R() * TAU, sp: 0.05 + R() * 0.06, flap: R() * 9,
}));
const isles = [
  { x: -215, z: -30, y: 128, s: 1.15 }, { x: 230, z: -150, y: 142, s: 1.4 }, { x: 360, z: 130, y: 112, s: 0.95 },
  { x: -390, z: 60, y: 138, s: 1.05 }, { x: 30, z: -320, y: 158, s: 1.25 },
];
const clouds = Array.from({ length: 34 }, () => ({
  x: (R() * 2 - 1) * 1100, y: 175 + R() * 90, z: (R() * 2 - 1) * 1100, s: 26 + R() * 46, sp: 1.2 + R() * 1.6,
}));

// ------------------------------------------------------------------ audio (synthesized, starts on first gesture)
let audio = null;
function ensureAudio() {
  if (audio) { audio.ctx.resume(); return; }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const master = ctx.createGain(); master.gain.value = 0.5; master.connect(ctx.destination);
    audio = { ctx, master };
    // soft wind: filtered noise
    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 420;
    const wg = ctx.createGain(); wg.gain.value = 0.05;
    src.connect(filt).connect(wg).connect(master); src.start();
    // slow pad chords
    const chords = [[220, 261.6, 329.6], [174.6, 220, 261.6], [196, 246.9, 293.7], [164.8, 220, 329.6]];
    let ci = 0;
    const pad = () => {
      if (!audio) return;
      for (const f of chords[ci++ % chords.length]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o.frequency.value = f;
        g.gain.setValueAtTime(0, ctx.currentTime);
        g.gain.linearRampToValueAtTime(0.028, ctx.currentTime + 2.4);
        g.gain.linearRampToValueAtTime(0, ctx.currentTime + 6.4);
        o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + 6.6);
      }
      setTimeout(pad, 5200);
    };
    pad();
  } catch { audio = null; }
}
function tone(freq, dur = 0.18, type = 'sine', vol = 0.16, slide = 0) {
  if (!audio) return;
  const { ctx, master } = audio, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, ctx.currentTime);
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), ctx.currentTime + dur);
  g.gain.setValueAtTime(vol, ctx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
  o.connect(g).connect(master); o.start(); o.stop(ctx.currentTime + dur + 0.02);
}
const sfx = {
  mote: () => { tone(880, 0.16, 'sine', 0.14); tone(1318, 0.22, 'sine', 0.1); },
  quest: () => [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => tone(f, 0.34, 'triangle', 0.16), i * 115)),
  swing: () => tone(620, 0.12, 'sawtooth', 0.045, -420),
  hit: () => tone(140, 0.16, 'square', 0.12, -60),
  hurt: () => tone(220, 0.24, 'sawtooth', 0.13, -110),
  chest: () => [659, 880, 1174].forEach((f, i) => setTimeout(() => tone(f, 0.26, 'triangle', 0.14), i * 90)),
  mount: () => tone(392, 0.2, 'triangle', 0.13, 196),
  beacon: () => [392, 523, 659, 784, 1046, 1318].forEach((f, i) => setTimeout(() => tone(f, 0.5, 'sine', 0.15), i * 130)),
};

// ------------------------------------------------------------------ input
const keys = {};
let drag = null, clickAt = 0;
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'KeyM') toggleMap();
  if (e.code === 'KeyE') interact();
  if (e.code === 'KeyF') toggleMount();
  if (e.code === 'KeyR' && state.won) { reset(); state.mode = 'play'; banner('A NEW JOURNEY', 'THE WINDS REMEMBER YOU'); }
  if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys[e.code] = false);
const canvas = $('gl');
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, moved: 0 }; clickAt = performance.now(); ensureAudio(); });
addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
  drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
  state.cam.yaw -= dx * 0.0052;
  state.cam.pitch = clamp(state.cam.pitch + dy * 0.004, 0.04, 1.15);
});
addEventListener('pointerup', () => {
  if (drag && drag.moved < 6 && performance.now() - clickAt < 350 && state.mode === 'play') swing();
  drag = null;
});
addEventListener('wheel', e => { state.cam.dist = clamp(state.cam.dist + Math.sign(e.deltaY) * 2.4, 11, 46); }, { passive: true });
$('title').addEventListener('click', () => {
  ensureAudio();
  $('title').style.display = 'none';
  if (state.mode === 'title') { state.mode = 'play'; state.startedAt = performance.now(); banner('AURALIS', 'FOLLOW THE GOLDEN ROAD'); }
});
function inputVec() {
  let f = 0, s = 0;
  if (keys.KeyW || keys.ArrowUp) f += 1;
  if (keys.KeyS || keys.ArrowDown) f -= 1;
  if (keys.KeyD || keys.ArrowRight) s += 1;
  if (keys.KeyA || keys.ArrowLeft) s -= 1;
  return { f, s, sprint: keys.ShiftLeft || keys.ShiftRight, jump: keys.Space };
}

// ------------------------------------------------------------------ gameplay
function burst(x, y, z, hex, n = 16, speed = 7, up = 6, life = 0.9, size = 0.42) {
  for (let i = 0; i < n; i++) {
    const a = R() * TAU, v = speed * (0.35 + R() * 0.85);
    state.particles.push({ x, y, z, vx: Math.sin(a) * v, vy: up * (0.4 + R()), vz: Math.cos(a) * v,
      life: life * (0.6 + R() * 0.8), maxLife: life, color: col(hex), size: size * (0.7 + R() * 0.7) });
  }
}
function banner(big, small = '') {
  const b = $('banner');
  b.querySelector('.big').textContent = big;
  b.querySelector('.small').textContent = small;
  b.style.opacity = 1; state.bannerT = 3.4;
}
function announce(msg) { $('status').textContent = msg; }
function updateQuestCard() {
  const q = QUESTS[state.quest];
  $('questStep').textContent = state.quest >= 7 ? 'JOURNEY COMPLETE' : `QUEST ${state.quest + 1} / 7 · ${q.place.toUpperCase()}`;
  $('questTitle').textContent = q.title;
  $('questText').textContent = q.text + (state.quest === 1 ? ` (${state.questMotes}/5 gathered)` : '');
  $('motes').textContent = `${state.motes} / 40`;
  $('shards').textContent = `${state.shards} / 3`;
  $('hearts').textContent = '♥'.repeat(state.hearts) + '♡'.repeat(state.maxHearts - state.hearts);
}
function advanceQuest(msg, small) {
  state.quest++;
  sfx.quest();
  banner(msg, small);
  announce(`${msg}. ${QUESTS[state.quest].text}`);
  updateQuestCard();
}
function groundY(x, z) { return heightAt(x, z); }
function collide(p, radius) {
  for (const c of world.colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), min = c.r + radius;
    if (d < 0.001) { p.x = c.x + min; } else if (d < min) { p.x = c.x + dx / d * min; p.z = c.z + dz / d * min; }
  }
  const rim = Math.hypot(p.x, p.z);
  if (rim > 668) { p.x *= 668 / rim; p.z *= 668 / rim; }
}
function toggleMount() {
  if (state.mode !== 'play') return;
  const p = state.player, s = state.skiff;
  if (p.riding) {
    p.riding = false;
    p.x = s.x + Math.cos(s.face) * 4; p.z = s.z - Math.sin(s.face) * 4;
    p.y = Math.max(groundY(p.x, p.z), WATER_Y - 0.4);
    announce('You step off the hover-skiff.');
  } else if (dist2d(p.x, p.z, s.x, s.z) < 11) {
    p.riding = true; sfx.mount();
    burst(s.x, s.y + 1, s.z, '#8fe3ff', 18, 6, 4);
    announce('Aboard the hover-skiff. It skims road and lagoon alike.');
  } else announce('Your hover-skiff is too far away.');
}
function swing() {
  if (state.swingCd > 0 || state.player.riding) return;
  state.swingT = 0.34; state.swingCd = 0.42; sfx.swing();
  const p = state.player;
  for (const s of sentinels) {
    if (s.dead) continue;
    const d = dist2d(p.x, p.z, s.x, s.z);
    if (d > 8.5) continue;
    let da = Math.atan2(s.x - p.x, s.z - p.z) - p.face;
    while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
    if (Math.abs(da) > 1.25) continue;
    s.hp--; s.flash = 0.22; sfx.hit();
    s.x += Math.sin(p.face) * 3.2; s.z += Math.cos(p.face) * 3.2;
    burst(s.x, groundY(s.x, s.z) + 5, s.z, '#ffd97a', 20, 8, 7);
    if (s.hp <= 0) {
      s.dead = true;
      burst(s.x, groundY(s.x, s.z) + 4, s.z, '#cdbcf5', 46, 11, 11, 1.4, 0.6);
      state.motes = Math.min(40, state.motes + 2);
      if (state.hearts < state.maxHearts) state.hearts++;
      banner('SENTINEL FELLED', '+2 WIND MOTES · +1 HEART');
      updateQuestCard();
    }
  }
}
function nearestInteract() {
  const p = state.player;
  const spots = [
    { x: 6, z: 108, label: 'Speak with Elder Mira', id: 'elder' },
    { x: -466, z: 436, label: state.beacons.lagoon ? 'Beacon Isle brazier (lit)' : 'Light the Beacon Isle brazier', id: 'lagoon' },
    { x: 426, z: 306, label: 'Give the sunseed to Keeper Bram', id: 'keeper' },
    { x: 65, z: -385, label: 'Claim the Frost Shard', id: 'frost' },
    { x: 466, z: -356, label: state.beacons.cinder ? 'Cinder brazier (lit)' : 'Light the Cinder Beacon', id: 'cinder' },
    { x: -65, z: -218, label: 'Set the shards in the altar', id: 'altar' },
  ];
  for (const c of world.chests) if (!c.opened) spots.push({ x: c.x, z: c.z, label: 'Open the wind chest', id: 'chest', chest: c });
  let best = null, bd = 13;
  for (const s of spots) { const d = dist2d(p.x, p.z, s.x, s.z); if (d < bd) { bd = d; best = s; } }
  return best;
}
function interact() {
  if (state.mode !== 'play') return;
  const it = nearestInteract();
  if (!it) return;
  const y = groundY(it.x, it.z);
  if (it.id === 'elder' && state.quest === 0) {
    burst(it.x, y + 4, it.z, '#cdbcf5', 26, 6, 8);
    advanceQuest('THE ROAD OPENS', 'ELDER MIRA BLESSES YOUR SKIFF');
  } else if (it.id === 'lagoon' && !state.beacons.lagoon) {
    state.beacons.lagoon = true; state.shards++; sfx.beacon();
    burst(it.x, y + 8, it.z, '#8fe3ff', 70, 9, 16, 1.8, 0.55);
    if (state.quest === 2) advanceQuest('BEACON LIT', 'LAGOON SHARD CLAIMED · 1 OF 3');
    else { banner('BEACON LIT', 'LAGOON SHARD CLAIMED'); updateQuestCard(); }
  } else if (it.id === 'keeper' && state.quest === 3) {
    burst(it.x, y + 4, it.z, '#ffd93d', 30, 6, 9);
    advanceQuest('SUNSEED PLANTED', 'BRAM POINTS NORTH, TO THE PEAKS');
  } else if (it.id === 'frost' && state.quest === 4) {
    state.shards++; sfx.beacon();
    burst(it.x, y + 9, it.z, '#dff4ff', 70, 9, 15, 1.8, 0.55);
    advanceQuest('FROST SHARD CLAIMED', '2 OF 3 · EAST TO THE CINDER FLATS');
  } else if (it.id === 'cinder' && !state.beacons.cinder) {
    state.beacons.cinder = true; state.shards++; sfx.beacon();
    burst(it.x, y + 10, it.z, '#ff8a5c', 80, 10, 18, 1.9, 0.6);
    if (state.quest === 5) advanceQuest('CINDER BEACON WAKES', '3 OF 3 · TO THE COLOSSUS');
    else { banner('CINDER BEACON WAKES', 'CINDER SHARD CLAIMED'); updateQuestCard(); }
  } else if (it.id === 'altar' && state.quest === 6 && state.shards >= 3) {
    state.won = true;
    advanceQuest('♛ CROWN OF THE NINE WINDS ♛', 'AURALIS IS WHOLE AGAIN');
    for (let i = 0; i < 6; i++) setTimeout(() => {
      const a = R() * TAU;
      burst(-65 + Math.sin(a) * 40, groundY(-65, -245) + 62 + R() * 22, -245 + Math.cos(a) * 40,
        ['#ffd93d', '#ff6b9d', '#8fe3ff', '#c77dff'][i % 4], 60, 13, 4, 2.2, 0.6);
      sfx.beacon();
    }, i * 420);
  } else if (it.id === 'chest') {
    it.chest.opened = true; sfx.chest();
    state.motes = Math.min(40, state.motes + 3);
    if (state.hearts < state.maxHearts) state.hearts++;
    burst(it.x, y + 3, it.z, '#ffd93d', 40, 8, 10, 1.3, 0.5);
    banner('WIND CHEST', '+3 MOTES · +1 HEART');
    updateQuestCard();
  } else {
    const lines = {
      elder: 'Elder Mira: "Follow the gold, courier. The road remembers."',
      keeper: 'Keeper Bram: "Mind the sentinels up north, eh?"',
      frost: 'The shard hums, cold as a held breath.',
      altar: `The altar waits for three shards. You carry ${state.shards}.`,
      lagoon: 'The beacon burns steady over the lagoon.',
      cinder: 'Embers rise like slow fireflies.',
    };
    announce(lines[it.id] || '');
    banner('', '');
    $('banner').querySelector('.small').textContent = lines[it.id] || '';
    $('banner').style.opacity = 1; state.bannerT = 2.6;
  }
}
function hurtPlayer(fromX, fromZ) {
  if (state.hurtT > 0 || state.won) return;
  state.hearts--; state.hurtT = 1.1; sfx.hurt();
  $('hurt').style.opacity = 1;
  const p = state.player, a = Math.atan2(p.x - fromX, p.z - fromZ);
  p.x += Math.sin(a) * 6; p.z += Math.cos(a) * 6;
  burst(p.x, p.y + 3, p.z, '#ff7d9c', 18, 6, 6);
  updateQuestCard();
  if (state.hearts <= 0) {
    state.hearts = state.maxHearts;
    p.x = 0; p.z = 150; p.y = groundY(0, 150); p.riding = false;
    state.skiff.x = 9; state.skiff.z = 158;
    banner('THE WINDS CARRY YOU HOME', 'YOU WAKE IN LUMENFORD');
  }
}

function update(dt, input = inputVec()) {
  state.time += dt;
  if (state.mode === 'play') state.elapsed += dt;
  const p = state.player, s = state.skiff;
  state.swingCd = Math.max(0, state.swingCd - dt);
  state.swingT = Math.max(0, state.swingT - dt);
  state.hurtT = Math.max(0, state.hurtT - dt);
  if ($('hurt').style.opacity > 0) $('hurt').style.opacity = Math.max(0, $('hurt').style.opacity - dt * 1.6);
  if (state.bannerT > 0) { state.bannerT -= dt; if (state.bannerT <= 0) $('banner').style.opacity = 0; }

  const yaw = state.cam.yaw;
  const fwd = [Math.sin(yaw), Math.cos(yaw)], right = [-Math.cos(yaw), Math.sin(yaw)];
  let mx = fwd[0] * input.f + right[0] * input.s;
  let mz = fwd[1] * input.f + right[1] * input.s;
  const ml = Math.hypot(mx, mz);
  if (ml > 0) { mx /= ml; mz /= ml; }
  const inWater = groundY(p.x, p.z) < WATER_Y - 0.6;

  if (p.riding) {
    const accel = input.sprint ? 46 : 34;
    s.vx += mx * accel * dt; s.vz += mz * accel * dt;
    const dragK = Math.exp(-dt * (ml > 0 ? 0.55 : 1.5));
    s.vx *= dragK; s.vz *= dragK;
    const sp = Math.hypot(s.vx, s.vz), max = input.sprint ? 52 : 38;
    if (sp > max) { s.vx *= max / sp; s.vz *= max / sp; }
    s.x += s.vx * dt; s.z += s.vz * dt;
    collide(s, 2.6);
    if (sp > 2) {
      const targetFace = Math.atan2(s.vx, s.vz);
      let da = targetFace - s.face;
      while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      s.face += da * Math.min(1, dt * 3.2);
      s.lean = lerp(s.lean, clamp(-da * sp * 0.012, -0.4, 0.4), dt * 4);
    }
    const hoverY = Math.max(groundY(s.x, s.z), WATER_Y) + 1.25 + Math.sin(state.time * 2.6) * 0.22;
    s.y = lerp(s.y, hoverY, Math.min(1, dt * 5));
    p.x = s.x; p.z = s.z; p.y = s.y + 1.1; p.face = s.face; p.speed = sp;
    if (sp > 9 && R() < 0.85) { // wake / wind trail
      const back = 4.6;
      state.particles.push({ x: s.x - Math.sin(s.face) * back + (R() - 0.5) * 2.4, y: s.y + 0.3,
        z: s.z - Math.cos(s.face) * back + (R() - 0.5) * 2.4,
        vx: -s.vx * 0.16, vy: 1.6 + R() * 2.2, vz: -s.vz * 0.16,
        life: 0.85, maxLife: 0.85, color: col(groundY(s.x, s.z) < WATER_Y ? '#dff8ff' : '#ffe9ad'), size: 0.5 + R() * 0.5 });
    }
  } else {
    const speed = (inWater ? 6.5 : input.sprint ? 21 : 13.5);
    p.speed = ml > 0 ? speed : 0;
    if (ml > 0) {
      const targetFace = Math.atan2(mx, mz);
      let da = targetFace - p.face;
      while (da > Math.PI) da -= TAU; while (da < -Math.PI) da += TAU;
      p.face += da * Math.min(1, dt * 11);
      p.x += mx * speed * dt; p.z += mz * speed * dt;
      p.walk += dt * speed * 0.62;
    }
    collide(p, 1.15);
    const gy = Math.max(groundY(p.x, p.z), WATER_Y - 0.55);
    if (input.jump && p.grounded && !inWater) { p.vy = 11.5; p.grounded = false; }
    if (!p.grounded) {
      p.vy -= 30 * dt; p.y += p.vy * dt;
      if (p.y <= gy) { p.y = gy; p.vy = 0; p.grounded = true; burst(p.x, gy + 0.4, p.z, '#e8d9ae', 8, 4, 2.5, 0.5, 0.34); }
    } else p.y = lerp(p.y, gy, Math.min(1, dt * 14));
    if (inWater && ml > 0 && R() < 0.4)
      state.particles.push({ x: p.x + (R() - 0.5) * 2, y: WATER_Y + 0.25, z: p.z + (R() - 0.5) * 2,
        vx: 0, vy: 1.4, vz: 0, life: 0.6, maxLife: 0.6, color: col('#dff8ff'), size: 0.42 });
    // idle skiff bobs where parked
    s.y = lerp(s.y, Math.max(groundY(s.x, s.z), WATER_Y) + 1.25 + Math.sin(state.time * 2.6) * 0.22, Math.min(1, dt * 5));
  }

  // motes
  for (const m of world.motes) {
    if (m.taken) continue;
    if (dist2d(p.x, p.z, m.x, m.z) < 4.6 && Math.abs(p.y + 2.4 - m.y) < 6) {
      m.taken = true; state.motes++; sfx.mote();
      burst(m.x, m.y, m.z, '#ffe9ad', 22, 6, 7, 1.0, 0.45);
      if (state.quest === 1) {
        state.questMotes++;
        if (state.questMotes >= 5) advanceQuest('THE BLOOMWOOD SINGS', 'SOUTH-WEST, TO THE LAGOON DOCK');
      }
      updateQuestCard();
    }
  }
  // NPCs wander
  for (const n of npcs) {
    const d = dist2d(n.x, n.z, n.tx, n.tz);
    if (d < 2.5) {
      n.wait -= dt;
      if (n.wait <= 0) {
        const a = R() * TAU, r = R() * n.wander;
        n.tx = n.home[0] + Math.sin(a) * r; n.tz = n.home[1] + Math.cos(a) * r;
        n.wait = 1.5 + R() * 3.5;
      }
    } else {
      const sp = 3.4, a = Math.atan2(n.tx - n.x, n.tz - n.z);
      n.face = a; n.x += Math.sin(a) * sp * dt; n.z += Math.cos(a) * sp * dt; n.walk += dt * sp * 0.7;
    }
  }
  // grazers
  for (const gr of grazers) {
    const pd = dist2d(gr.x, gr.z, p.x, p.z);
    if (pd < 15) { gr.tx = gr.x + (gr.x - p.x) * 2.2; gr.tz = gr.z + (gr.z - p.z) * 2.2; gr.wait = 0; }
    const d = dist2d(gr.x, gr.z, gr.tx, gr.tz);
    if (d < 3) {
      gr.wait -= dt; gr.graze = Math.min(1, gr.graze + dt);
      if (gr.wait <= 0) { gr.tx = gr.x + (R() - 0.5) * 90; gr.tz = gr.z + (R() - 0.5) * 90; gr.wait = 2 + R() * 4; gr.graze = 0; }
    } else {
      const sp = pd < 15 ? 11 : 4.2, a = Math.atan2(gr.tx - gr.x, gr.tz - gr.z);
      gr.face = a; gr.x += Math.sin(a) * sp * dt; gr.z += Math.cos(a) * sp * dt; gr.walk += dt * sp * 0.55;
    }
  }
  // sentinels
  for (const sn of sentinels) {
    if (sn.dead) continue;
    sn.flash = Math.max(0, sn.flash - dt);
    sn.atkCd = Math.max(0, sn.atkCd - dt);
    const pd = dist2d(sn.x, sn.z, p.x, p.z);
    const homeD = dist2d(sn.x, sn.z, sn.home[0], sn.home[1]);
    let tx = null, tz = null, sp = 6.4;
    if (pd < 58 && homeD < 95) { tx = p.x; tz = p.z; }
    else if (homeD > 6) { tx = sn.home[0]; tz = sn.home[1]; sp = 4; }
    if (tx !== null && pd > 5.2) {
      const a = Math.atan2(tx - sn.x, tz - sn.z);
      sn.face = a; sn.x += Math.sin(a) * sp * dt; sn.z += Math.cos(a) * sp * dt; sn.walk += dt * sp * 0.5;
    } else if (pd <= 6.4 && sn.atkCd <= 0 && state.mode === 'play') {
      sn.atkCd = 1.5; hurtPlayer(sn.x, sn.z);
    }
  }
  for (const b of birds) { b.a += b.sp * dt; b.flap += dt * 7; }
  for (const c of clouds) { c.x += c.sp * dt; if (c.x > 1250) c.x = -1250; }
  // beacon flame particles
  if (state.beacons.lagoon && R() < 0.7) burst(-466, groundY(-466, 436) + 7.5, 436, '#8fe3ff', 2, 1.6, 7, 1.1, 0.5);
  if (state.beacons.cinder && R() < 0.7) burst(466, groundY(466, -356) + 9.5, -356, '#ff8a5c', 2, 1.8, 8, 1.1, 0.55);
  // particles
  for (let i = state.particles.length - 1; i >= 0; i--) {
    const q = state.particles[i];
    q.life -= dt;
    if (q.life <= 0) { state.particles.splice(i, 1); continue; }
    q.vy -= 5.5 * dt;
    q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt;
  }
}

// ------------------------------------------------------------------ actor drawing
function drawPerson(g, x, y, z, face, walk, moving, opt) {
  const sw = moving ? Math.sin(walk) : 0, bob = moving ? Math.abs(Math.cos(walk)) * 0.22 : Math.sin(state.time * 2 + x) * 0.05;
  const robe = col(opt.robe), trim = col(opt.trim || '#ffd97a'), skin = col(opt.skin || '#f2c49b');
  const L = (lx, ly, lz, rx = 0, rz = 0) => ({
    x: x + lx * Math.cos(face) + lz * Math.sin(face), y: y + ly + bob,
    z: z - lx * Math.sin(face) + lz * Math.cos(face), ry: face, rx, rz,
  });
  g.disc(x, Math.max(groundY(x, z), WATER_Y - 0.3) + 0.18, z, 1.7, col('#1c2a1c'), 0, 12);
  // legs (boots) swing under the robe
  g.box(L(-0.42, 1.05, sw * 0.75, sw * 0.55), 0.62, 2.1, 0.72, col('#4a3520'));
  g.box(L(0.42, 1.05, -sw * 0.75, -sw * 0.55), 0.62, 2.1, 0.72, col('#4a3520'));
  // robe: tapered frustum + chest + belt + cloak
  g.frustum(L(0, 2.9, 0), 1.28, 0.82, 3.6, 9, robe);
  g.box(L(0, 5.15, 0), 1.85, 1.7, 1.15, robe);
  g.box(L(0, 4.42, 0), 1.95, 0.42, 1.25, trim, 0.2);
  g.box(L(0, 4.1, -0.85, 0.24 + (moving ? 0.22 : 0)), 1.95, 4.5, 0.34, col(opt.cloak || '#c94f7c'));
  g.box(L(0, 2.05, -1.28, 0.24 + (moving ? 0.22 : 0)), 1.95, 0.5, 0.36, trim, 0.3);
  g.box(L(0, 5.95, 0.32), 1.5, 0.5, 0.9, trim, 0.25); // scarf
  // arms
  const armSwing = opt.swing ? -2.4 + (0.34 - opt.swing) * 9 : sw * 0.6;
  g.box(L(-1.28, 5.0, -sw * 0.5, -sw * 0.55), 0.55, 2.3, 0.6, robe);
  g.box(L(1.28, 5.0, opt.swing ? 0.9 : sw * 0.5, armSwing), 0.55, 2.3, 0.6, robe);
  g.sphere(L(-1.28, 3.8, -sw * 1.05), 0.34, skin, 0, 7, 5);
  g.sphere(L(1.28, opt.swing ? 6.1 : 3.8, opt.swing ? 1.9 : sw * 1.05), 0.34, skin, 0, 7, 5);
  if (opt.sword) {
    const t = opt.swing ? L(1.28, 6.6, 2.6, -1.9 + (0.34 - opt.swing) * 8) : L(1.5, 3.4, 0.7, 0.7);
    g.box(t, 0.3, 3.9, 0.62, col('#e8f2ff'), 0.7);
    g.box(L(1.28, opt.swing ? 6.0 : 3.75, opt.swing ? 1.85 : 0.55), 0.85, 0.22, 0.3, col('#f0b93c'), 0.4);
  }
  // head, hood / hat
  g.sphere(L(0, 6.85, 0.08), 0.78, skin, 0, 10, 7);
  g.sphere(L(-0.3, 6.95, 0.78), 0.13, col('#26203a'), 0.3, 6, 4);
  g.sphere(L(0.3, 6.95, 0.78), 0.13, col('#26203a'), 0.3, 6, 4);
  if (opt.hood) {
    g.cone(L(0, 7.6, -0.28, 0.42), 1.08, 1.85, 9, robe);
    g.frustum(L(0, 7.32, -0.05), 1.02, 0.94, 0.34, 9, trim, 0.35);
    g.frustum(L(0, 7.15, -0.1), 0.98, 0.86, 0.85, 9, mixCol(robe, col('#000000'), 0.12));
  } else {
    g.cyl(L(0, 7.42, 0), 1.18, 0.24, 12, col(opt.hat || '#e8b84b'));
    g.cone(L(0, 8.35, 0, 0.1), 0.78, 1.9, 9, col(opt.hat || '#e8b84b'));
  }
  if (opt.marker) { // quest "!" bobbing overhead
    const my = y + 10.6 + Math.sin(state.time * 3.2) * 0.45;
    g.box({ x, y: my, z, ry: state.time * 1.6 }, 0.55, 2.3, 0.55, col('#ffd93d'), 0.95);
    g.sphere({ x, y: my - 1.9, z }, 0.5, col('#ffd93d'), 0.95, 8, 6);
  }
}
function drawSkiff(g, alpha) {
  const s = state.skiff, p = state.player;
  const hull = col('#7a4a8e'), trimC = col('#ffd97a'), wood = col('#8a5a34');
  const L = (lx, ly, lz, rx = 0, rz = 0) => ({
    x: s.x + lx * Math.cos(s.face) + lz * Math.sin(s.face), y: s.y + ly,
    z: s.z - lx * Math.sin(s.face) + lz * Math.cos(s.face), ry: s.face, rx, rz: rz + s.lean,
  });
  g.disc(s.x, Math.max(groundY(s.x, s.z), WATER_Y - 0.25) + 0.16, s.z, 4.6, col('#1c2a1c'), 0, 16);
  g.box(L(0, 0.75, 0), 4.3, 1.25, 9.8, hull);                      // hull
  g.box(L(0, 1.5, 0), 4.8, 0.55, 10.3, trimC, 0.3);                // rim
  g.frustum(L(0, 0.85, 5.1, Math.PI / 2), 1.75, 0.25, 3.4, 8, hull); // prow
  g.sphere(L(0, 1.9, 6.4), 0.62, col('#8fe3ff'), 0.95, 9, 6);      // prow lantern
  g.box(L(0, 0.85, -4.9, -0.5), 3.2, 1.9, 0.5, hull);              // stern fin base
  g.panel(L(0, 3.1, -5.3), 0.4, 3.6, col('#c94f7c'), 0.15);        // tail banner
  g.cyl(L(0, 4.9, 1.9), 0.3, 8.2, 7, wood);                        // mast
  const sail = L(0, 6.1, 1.72);
  g.panel({ ...sail, rz: s.lean + Math.sin(state.time * 2.2) * 0.05 }, 5.0, 5.2, col('#fff3dc'), 0.42);
  g.panel({ ...L(0, 6.1, 1.86), rz: s.lean }, 1.6, 5.2, col('#7a5fd0'), 0.45);
  g.panel({ ...L(0, 6.1, 1.58), rz: s.lean }, 1.6, 5.2, col('#c94f7c'), 0.45);
  g.panel({ ...L(0, 8.35, 1.86), rz: s.lean }, 5.0, 0.85, col('#f0b93c'), 0.5);
  g.panel({ ...L(0, 8.35, 1.58), rz: s.lean }, 5.0, 0.85, col('#f0b93c'), 0.5);
  g.box(L(0, 1.85, -2.2), 2.7, 0.7, 2.2, wood);                    // seat
  for (const side of [-1, 1]) {                                    // side hover-crystals
    g.frustum(L(side * 2.35, 0.5, -2.6, 0, side * 0.5), 0.62, 0.1, 2.6, 6, col('#8fe3ff'), 0.85);
    g.frustum(L(side * 2.35, 0.5, 2.4, 0, side * 0.5), 0.62, 0.1, 2.6, 6, col('#8fe3ff'), 0.85);
  }
  if (p.riding) drawPerson(g, s.x - Math.sin(s.face) * 2.2, s.y + 1.55, s.z - Math.cos(s.face) * 2.2,
    s.face, 0, false, { robe: '#1f8ac0', trim: '#ffd97a', hood: true });
}
function drawGrazer(g, gr) {
  const y = groundY(gr.x, gr.z), moving = dist2d(gr.x, gr.z, gr.tx, gr.tz) >= 3;
  const sw = moving ? Math.sin(gr.walk) : 0;
  const body = col('#c98d5e'), cream = col('#f7e3c2');
  const L = (lx, ly, lz, rx = 0, rz = 0) => ({
    x: gr.x + lx * Math.cos(gr.face) + lz * Math.sin(gr.face), y: y + ly,
    z: gr.z - lx * Math.sin(gr.face) + lz * Math.cos(gr.face), ry: gr.face, rx, rz,
  });
  g.disc(gr.x, y + 0.16, gr.z, 2.3, col('#1c2a1c'), 0, 12);
  g.box(L(0, 3.5, 0), 2.1, 2.1, 4.6, body);
  g.box(L(0, 3.1, 0), 1.9, 1.1, 4.2, cream);
  for (const [lx, lz, ph] of [[-0.75, 1.7, 0], [0.75, 1.7, Math.PI], [-0.75, -1.7, Math.PI], [0.75, -1.7, 0]])
    g.box(L(lx, 1.5, lz + Math.sin(gr.walk + ph) * (moving ? 0.7 : 0), Math.sin(gr.walk + ph) * (moving ? 0.5 : 0)), 0.52, 3, 0.52, mixCol(body, col('#000000'), 0.15));
  const neckPitch = gr.graze > 0.4 && !moving ? 0.95 : 0.35;
  g.box(L(0, 4.9, 2.7, neckPitch), 1.05, 2.7, 1.05, body);
  const hy = gr.graze > 0.4 && !moving ? 3.1 : 6.1, hz = gr.graze > 0.4 && !moving ? 4.3 : 3.5;
  g.box(L(0, hy, hz, neckPitch * 0.5), 1.15, 1.25, 1.9, cream);
  g.sphere(L(-0.62, hy + 0.25, hz + 0.5), 0.16, col('#26203a'), 0.3, 6, 4);
  g.sphere(L(0.62, hy + 0.25, hz + 0.5), 0.16, col('#26203a'), 0.3, 6, 4);
  for (const side of [-1, 1]) { // antlers
    g.cyl(L(side * 0.62, hy + 1.5, hz - 0.3, -0.35, side * 0.45), 0.13, 2.6, 5, cream);
    g.cyl(L(side * 1.15, hy + 2.1, hz - 0.55, -0.2, side * 0.9), 0.1, 1.5, 5, cream);
  }
  g.cone(L(0, 4.1, -2.6, -0.7), 0.55, 1.6, 6, cream);
}
function drawSentinel(g, sn) {
  const y = groundY(sn.x, sn.z);
  const stone = sn.flash > 0 ? col('#ffe9ad') : col('#9a92b8');
  const dark = mixCol(stone, col('#000000'), 0.25);
  const sw = Math.sin(sn.walk);
  const L = (lx, ly, lz, rx = 0, rz = 0) => ({
    x: sn.x + lx * Math.cos(sn.face) + lz * Math.sin(sn.face), y: y + ly,
    z: sn.z - lx * Math.sin(sn.face) + lz * Math.cos(sn.face), ry: sn.face, rx, rz,
  });
  g.disc(sn.x, y + 0.18, sn.z, 3.4, col('#14101f'), 0, 14);
  g.box(L(-1.5, 2.4, sw * 0.8, sw * 0.4), 1.9, 4.8, 2.1, dark);
  g.box(L(1.5, 2.4, -sw * 0.8, -sw * 0.4), 1.9, 4.8, 2.1, dark);
  g.box(L(0, 7.3, 0), 5.6, 5.2, 3.4, stone);
  g.box(L(0, 7.6, 1.85), 2.2, 2.2, 0.5, col('#ff5c5c'), 0.9); // core
  g.box(L(-3.9, 7.2, -sw * 0.9, -sw * 0.45), 1.9, 6.4, 2.1, stone);
  g.box(L(3.9, 7.2, sw * 0.9, sw * 0.45), 1.9, 6.4, 2.1, stone);
  g.box(L(-3.9, 3.7, -sw * 1.7), 2.3, 1.9, 2.4, dark);
  g.box(L(3.9, 3.7, sw * 1.7), 2.3, 1.9, 2.4, dark);
  g.box(L(0, 11.2, 0), 3.1, 2.7, 3.1, stone);
  g.box(L(-0.8, 11.5, 1.6), 0.7, 0.55, 0.3, col('#ff5c5c'), 0.95);
  g.box(L(0.8, 11.5, 1.6), 0.7, 0.55, 0.3, col('#ff5c5c'), 0.95);
  g.cone(L(0, 13.6, 0), 1.1, 2.6, 6, col('#c77dff'), 0.6);
  // hp pips
  for (let i = 0; i < sn.hp; i++)
    g.sphere({ x: sn.x + (i - (sn.hp - 1) / 2) * 1.7, y: y + 15.6, z: sn.z }, 0.55, col('#ff5c5c'), 0.9, 7, 5);
}
function drawChest(g, c) {
  const y = c.y, ry = Math.atan2(-c.x, -c.z);
  g.box({ x: c.x, y: y + 1.1, z: c.z, ry }, 3.6, 2.2, 2.5, col('#8a5a34'));
  g.roof({ x: c.x, y: y + 2.2, z: c.z, ry: ry + Math.PI / 2 }, 2.7, 1.3, 3.8, c.opened ? col('#65401f') : col('#a9713f'));
  g.box({ x: c.x + Math.sin(ry) * 1.32, y: y + 1.7, z: c.z + Math.cos(ry) * 1.32, ry }, 0.8, 1.1, 0.3, col('#ffd93d'), c.opened ? 0.1 : 0.8);
  if (!c.opened) g.sphere({ x: c.x, y: y + 4.6 + Math.sin(state.time * 2.6 + c.x) * 0.4, z: c.z }, 0.55, col('#ffe9ad'), 0.95, 8, 6);
}

// ------------------------------------------------------------------ render
function render() {
  renderer.resize();
  const p = state.player, cam = state.cam;
  const focus = [p.x, p.y + 5.2, p.z];
  const eye = [
    focus[0] - Math.sin(cam.yaw) * Math.cos(cam.pitch) * cam.dist,
    focus[1] + Math.sin(cam.pitch) * cam.dist,
    focus[2] - Math.cos(cam.yaw) * Math.cos(cam.pitch) * cam.dist,
  ];
  eye[1] = Math.max(eye[1], groundY(eye[0], eye[2]) + 2.2, WATER_Y + 1.6);
  const mvp = multiply(perspective(1.02, renderer.aspect, 0.5, 5200), lookAt(eye, focus, [0, 1, 0]));
  renderer.begin(mvp, eye);
  renderer.draw('sky');
  renderer.draw('static');

  const g = new Geo(), alpha = new Geo();
  // clouds
  for (const c of clouds) {
    const cc = col('#ffffff');
    g.sphere({ x: c.x, y: c.y, z: c.z }, c.s, cc, 0.96, 10, 6, 0.34);
    g.sphere({ x: c.x + c.s * 0.85, y: c.y - c.s * 0.08, z: c.z + c.s * 0.3 }, c.s * 0.68, cc, 0.96, 9, 5, 0.36);
    g.sphere({ x: c.x - c.s * 0.8, y: c.y - c.s * 0.05, z: c.z - c.s * 0.25 }, c.s * 0.6, cc, 0.96, 9, 5, 0.36);
  }
  // floating isles with waterfalls
  isles.forEach((isle, i) => {
    const bobY = isle.y + Math.sin(state.time * 0.35 + i * 1.7) * 2.4, s = isle.s;
    g.frustum({ x: isle.x, y: bobY - 9 * s, z: isle.z }, 2.5 * s, 17 * s, 19 * s, 9, col('#8d87a8'));
    g.cyl({ x: isle.x, y: bobY + 0.8 * s, z: isle.z }, 17.5 * s, 2.2 * s, 12, col('#57b84e'));
    g.cone({ x: isle.x - 6 * s, y: bobY + 9 * s, z: isle.z + 3 * s }, 4.6 * s, 11 * s, 8, col('#2e7d4f'));
    g.sphere({ x: isle.x + 7 * s, y: bobY + 7.5 * s, z: isle.z - 4 * s }, 5.4 * s, col('#ff9ecf'), 0, 9, 6, 0.88);
    g.frustum({ x: isle.x + 2 * s, y: bobY + 5 * s, z: isle.z + 8 * s, rz: 0.2 }, 1.3 * s, 0.15, 7 * s, 6, col('#8fe3ff'), 0.6);
    alpha.panel({ x: isle.x + 15.5 * s, y: bobY - 17 * s, z: isle.z, ry: Math.PI / 2 }, 5.5 * s, 36 * s, col('#9fe8ff'), 0.55);
  });
  // quest target beam + dotted golden route on the ground
  const [qx, qz] = QUESTS[state.quest].target();
  const qy = Math.max(groundY(qx, qz), WATER_Y);
  alpha.frustum({ x: qx, y: qy + 46, z: qz }, 5.2, 2.2, 92, 14, col('#ffd93d'), 0.8);
  g.sphere({ x: qx, y: qy + 13 + Math.sin(state.time * 2.8) * 1.1, z: qz }, 1.7, col('#ffd93d'), 0.98, 10, 7);
  const routeD = dist2d(p.x, p.z, qx, qz);
  const dots = Math.min(46, Math.floor(routeD / 17));
  for (let i = 1; i <= dots; i++) {
    const t = i / (dots + 1), dx = lerp(p.x, qx, t), dz = lerp(p.z, qz, t);
    const dy = Math.max(groundY(dx, dz), WATER_Y) + 0.55 + Math.sin(state.time * 4 - i * 0.7) * 0.3;
    g.sphere({ x: dx, y: dy, z: dz }, 0.85, col('#ffd93d'), 0.92, 7, 5, 0.6);
  }
  // motes
  for (const m of world.motes) {
    if (m.taken || dist2d(p.x, p.z, m.x, m.z) > 340) continue;
    const my = m.y + Math.sin(state.time * 2.4 + m.x * 0.4) * 0.7;
    g.sphere({ x: m.x, y: my, z: m.z }, 1.05, col('#ffe9ad'), 0.97, 9, 6);
    g.sphere({ x: m.x, y: my, z: m.z }, 1.75, col('#ffd93d'), 0.55, 9, 6);
  }
  for (const c of world.chests) drawChest(g, c);
  // braziers at the two beacons
  for (const [bx, bz, lit, hex] of [[-466, 436, state.beacons.lagoon, '#8fe3ff'], [466, -356, state.beacons.cinder, '#ff8a5c']]) {
    const by = groundY(bx, bz);
    g.frustum({ x: bx, y: by + 2.6, z: bz }, 1.5, 2.5, 5.2, 8, col('#3c3554'));
    g.cyl({ x: bx, y: by + 5.6, z: bz }, 3.1, 1.1, 10, col('#65401f'));
    if (lit) {
      const fl = 1 + Math.sin(state.time * 9 + bx) * 0.16;
      g.cone({ x: bx, y: by + 9.4 * fl, z: bz }, 2.3, 7.6 * fl, 9, col(hex), 0.92);
      g.cone({ x: bx, y: by + 8.2 * fl, z: bz }, 1.35, 5.2 * fl, 8, col('#fff3c4'), 0.98);
    } else g.sphere({ x: bx, y: by + 6.6, z: bz }, 1.15, col('#8d87a8'), 0.25, 8, 6, 0.7);
  }
  // frost shard floating over its altar (until claimed)
  if (state.quest <= 4) {
    const fy = groundY(65, -385);
    g.frustum({ x: 65, y: fy + 13.5 + Math.sin(state.time * 2) * 0.8, z: -385, ry: state.time * 0.9 }, 1.5, 0.12, 6.4, 6, col('#dff4ff'), 0.9);
    g.frustum({ x: 65, y: fy + 10.6 + Math.sin(state.time * 2) * 0.8, z: -385, ry: state.time * 0.9, rx: Math.PI }, 1.5, 0.12, 3.6, 6, col('#8fe3ff'), 0.9);
  }
  // actors
  drawSkiff(g);
  if (!p.riding) drawPerson(g, p.x, p.y, p.z, p.face, p.walk, p.speed > 0.5,
    { robe: '#1f8ac0', trim: '#ffd97a', hood: true, sword: true, swing: state.swingT > 0 ? state.swingT : 0 });
  for (const n of npcs) {
    if (dist2d(p.x, p.z, n.x, n.z) > 330) continue;
    const moving = dist2d(n.x, n.z, n.tx, n.tz) >= 2.5;
    drawPerson(g, n.x, groundY(n.x, n.z), n.z, n.face, n.walk, moving,
      { robe: n.robe, hat: n.hat, marker: (n.elder && state.quest === 0) || (n.name === 'Keeper Bram' && state.quest === 3) });
  }
  for (const gr of grazers) if (dist2d(p.x, p.z, gr.x, gr.z) < 330) drawGrazer(g, gr);
  for (const sn of sentinels) if (!sn.dead && dist2d(p.x, p.z, sn.x, sn.z) < 380) drawSentinel(g, sn);
  // birds
  for (const b of birds) {
    const bx = b.cx + Math.sin(b.a) * b.r, bz = b.cz + Math.cos(b.a) * b.r;
    const by = Math.max(groundY(bx, bz) + 34, b.h);
    const flap = Math.sin(b.flap) * 0.75, face = b.a + Math.PI / 2;
    g.box({ x: bx, y: by, z: bz, ry: face }, 0.7, 0.6, 2.3, col('#3c3554'));
    g.box({ x: bx + Math.cos(face) * 2.1, y: by + flap, z: bz - Math.sin(face) * 2.1, ry: face, rz: flap * 0.8 }, 4.2, 0.22, 1.5, col('#5a4a9e'));
    g.box({ x: bx - Math.cos(face) * 2.1, y: by + flap, z: bz + Math.sin(face) * 2.1, ry: face, rz: -flap * 0.8 }, 4.2, 0.22, 1.5, col('#5a4a9e'));
  }
  // particles
  for (const q of state.particles) {
    const t = q.life / q.maxLife;
    g.sphere({ x: q.x, y: q.y, z: q.z }, q.size * (0.5 + t * 0.7), q.color, 0.85, 6, 4);
  }
  renderer.upload('dyn', g, true);
  renderer.draw('dyn');
  renderer.draw('water', 0.84);
  renderer.upload('alpha', alpha, true);
  renderer.draw('alpha', 0.34);
}

// ------------------------------------------------------------------ HUD: minimap, map, compass
function terrainImage(w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'), img = ctx.createImageData(w, h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = (i / w * 2 - 1) * HALF, z = (j / h * 2 - 1) * HALF;
    const hh = heightAt(x, z);
    const cc = hh < WATER_Y ? mixCol(col('#2fb9d8'), col('#1a7fa8'), clamp((WATER_Y - hh) / 16, 0, 1)) : groundColor(x, z, hh);
    const k = (j * w + i) * 4;
    img.data[k] = cc[0] * 255; img.data[k + 1] = cc[1] * 255; img.data[k + 2] = cc[2] * 255; img.data[k + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}
let miniTerrain = null, bigTerrain = null;
function drawMap(ctx, W, H, labels) {
  if (labels && !bigTerrain) bigTerrain = terrainImage(430, 320);
  if (!labels && !miniTerrain) miniTerrain = terrainImage(196, 196);
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(labels ? bigTerrain : miniTerrain, 0, 0, W, H);
  const X = x => (x / HALF * 0.5 + 0.5) * W, Y = z => (z / HALF * 0.5 + 0.5) * H;
  // golden road
  ctx.strokeStyle = 'rgba(255,233,173,0.95)'; ctx.lineWidth = labels ? 3.4 : 2; ctx.lineJoin = 'round';
  for (const line of ROAD_LINES) {
    ctx.beginPath();
    line.forEach(([x, z], i) => i ? ctx.lineTo(X(x), Y(z)) : ctx.moveTo(X(x), Y(z)));
    ctx.stroke();
  }
  // quest route
  const p = state.player, [qx, qz] = QUESTS[state.quest].target();
  ctx.strokeStyle = '#ffd93d'; ctx.lineWidth = labels ? 3 : 2.2; ctx.setLineDash([7, 6]);
  ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.z)); ctx.lineTo(X(qx), Y(qz)); ctx.stroke();
  ctx.setLineDash([]);
  // landmarks
  ctx.textAlign = 'center';
  for (const l of LANDMARKS) {
    ctx.fillStyle = l.color;
    ctx.beginPath(); ctx.arc(X(l.x), Y(l.z), labels ? 7 : 4.4, 0, TAU); ctx.fill();
    ctx.strokeStyle = 'rgba(30,20,60,0.8)'; ctx.lineWidth = 1.6; ctx.stroke();
    ctx.fillStyle = '#26203a'; ctx.font = `bold ${labels ? 13 : 9}px Georgia`;
    ctx.fillText(l.icon, X(l.x), Y(l.z) + (labels ? 4.5 : 3.2));
    if (labels) {
      ctx.font = 'bold 15px Georgia'; ctx.fillStyle = '#fff8e7';
      ctx.shadowColor = 'rgba(20,12,50,0.9)'; ctx.shadowBlur = 5;
      ctx.fillText(l.name, X(l.x), Y(l.z) - 13);
      ctx.shadowBlur = 0;
    }
  }
  // biome labels on the big map
  if (labels) {
    ctx.font = 'italic 16px Georgia'; ctx.fillStyle = 'rgba(255,248,231,0.95)';
    ctx.shadowColor = 'rgba(20,12,50,0.85)'; ctx.shadowBlur = 5;
    for (const [t, x, z] of [['Frostfall Peaks', 150, -500], ['Cinder Flats', 400, -240], ['Bloomwood', 330, 130],
      ['Amber Dunes', 400, 440], ['Coral Lagoon', -420, 330], ['Verdant Vale', -90, 210], ['Skyspire Wilds', -360, -160]]) {
      if (t === 'Frostfall Peaks') ctx.fillStyle = '#4a6fb5';
      ctx.fillText(t, X(x), Y(z));
      ctx.fillStyle = 'rgba(255,248,231,0.95)';
    }
    ctx.shadowBlur = 0;
  }
  // quest diamond
  const pulse = 1 + Math.sin(state.time * 4) * 0.18;
  ctx.save(); ctx.translate(X(qx), Y(qz)); ctx.rotate(Math.PI / 4); ctx.scale(pulse, pulse);
  ctx.fillStyle = '#ffd93d'; const ds = labels ? 9 : 6.4;
  ctx.fillRect(-ds / 2, -ds / 2, ds, ds);
  ctx.strokeStyle = '#7a4a00'; ctx.lineWidth = 1.6; ctx.strokeRect(-ds / 2, -ds / 2, ds, ds);
  ctx.restore();
  // skiff + player arrow
  ctx.fillStyle = '#c94f7c';
  ctx.beginPath(); ctx.arc(X(state.skiff.x), Y(state.skiff.z), labels ? 5 : 3.6, 0, TAU); ctx.fill();
  ctx.save(); ctx.translate(X(p.x), Y(p.z)); ctx.rotate(Math.atan2(Math.sin(p.face), -Math.cos(p.face)));
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#26203a'; ctx.lineWidth = 1.6;
  const as = labels ? 11 : 8;
  ctx.beginPath(); ctx.moveTo(0, -as); ctx.lineTo(as * 0.62, as * 0.8); ctx.lineTo(0, as * 0.38); ctx.lineTo(-as * 0.62, as * 0.8); ctx.closePath();
  ctx.fill(); ctx.stroke(); ctx.restore();
  if (!labels) { // north marker
    ctx.fillStyle = '#ffe3a1'; ctx.font = 'bold 13px Georgia';
    ctx.fillText('N', W / 2, 15);
  }
}
function toggleMap() {
  state.mapOpen = !state.mapOpen;
  $('mapOverlay').style.display = state.mapOpen ? 'flex' : 'none';
  if (state.mapOpen) drawMap($('bigmap').getContext('2d'), 860, 640, true);
}
const COMPASS = 'N · · NE · · E · · SE · · S · · SW · · W · · NW · · ';
$('compassStrip').textContent = COMPASS.repeat(3);
let hudT = 0;
function updateHud(dt) {
  hudT -= dt;
  const p = state.player, [qx, qz] = QUESTS[state.quest].target();
  $('questDist').textContent = `◆ ${Math.round(dist2d(p.x, p.z, qx, qz))} m to ${QUESTS[state.quest].place}` +
    (p.riding ? ' · aboard skiff' : '');
  const strip = $('compassStrip');
  const heading = Math.atan2(Math.sin(state.cam.yaw), -Math.cos(state.cam.yaw));
  const frac = ((heading / TAU) % 1 + 1) % 1;
  const repeatW = strip.scrollWidth / 3 || 612;
  strip.style.transform = `translateX(${170 - frac * repeatW - repeatW}px)`;
  if (hudT <= 0) {
    hudT = 0.12;
    drawMap($('minimap').getContext('2d'), 196, 196, false);
    $('place').textContent = placeAt(p.x, p.z);
    const mm = Math.floor(state.elapsed / 60), ss = Math.floor(state.elapsed % 60);
    $('clock').textContent = `${mm}:${String(ss).padStart(2, '0')}`;
    const it = state.mode === 'play' ? nearestInteract() : null;
    const prompt = $('prompt');
    if (it) { prompt.innerHTML = `<b>E</b>${it.label}`; prompt.style.display = 'block'; }
    else if (!p.riding && dist2d(p.x, p.z, state.skiff.x, state.skiff.z) < 11 && state.mode === 'play') {
      prompt.innerHTML = '<b>F</b>Ride the hover-skiff'; prompt.style.display = 'block';
    } else if (p.riding) { prompt.innerHTML = '<b>F</b>Step off the skiff'; prompt.style.display = 'block'; }
    else prompt.style.display = 'none';
    if (state.mapOpen) drawMap($('bigmap').getContext('2d'), 860, 640, true);
  }
}

// ------------------------------------------------------------------ screenshot staging + self-test
function stageShot(name) {
  reset();
  $('title').style.display = 'none';
  state.mode = 'play';
  const p = state.player;
  if (name === 'skiff') {
    state.quest = 2; state.questMotes = 5; state.motes = 9;
    p.riding = true;
    state.skiff.x = -302; state.skiff.z = 352;
    state.skiff.face = Math.atan2(-475 + 302, 445 - 352);
    state.cam.yaw = state.skiff.face; state.cam.pitch = 0.22; state.cam.dist = 38;
    for (let i = 0; i < 62; i++) update(1 / 60, { f: 1, s: 0, sprint: true, jump: false });
    state.cam.yaw = state.skiff.face + 0.44;
  } else if (name === 'shrine') {
    state.quest = 4; state.motes = 17; state.shards = 1; state.beacons.lagoon = true;
    p.x = 36; p.z = -336; p.y = groundY(p.x, p.z);
    p.face = Math.atan2(65 - p.x, -385 - p.z);
    state.cam.yaw = p.face - 0.3; state.cam.pitch = 0.33; state.cam.dist = 40;
    state.swingT = 0.2;
    const sn = sentinels[0]; sn.x = 57; sn.z = -366; sn.face = Math.atan2(p.x - sn.x, p.z - sn.z);
    for (let i = 0; i < 40; i++) update(1 / 60, { f: 0, s: 0, sprint: false, jump: false });
    state.swingT = 0.2;
    burst(57, groundY(57, -366) + 6, -366, '#ffd97a', 16, 7, 6, 1.2, 0.45);
  } else if (name === 'map') {
    state.quest = 1; state.questMotes = 2; state.motes = 6;
    p.x = 8; p.z = 238; p.y = groundY(p.x, p.z); p.face = Math.PI;
    state.cam.yaw = Math.PI + 0.14; state.cam.pitch = 0.33; state.cam.dist = 28;
    for (let i = 0; i < 50; i++) update(1 / 60, { f: 0, s: 0, sprint: false, jump: false });
    toggleMap();
  } else { // cover: the vale, town, spire, colossus and peaks in one frame
    p.x = 3; p.z = 264; p.y = groundY(p.x, p.z); p.face = Math.PI + 0.24;
    state.skiff.x = 17; state.skiff.z = 255; state.skiff.face = Math.PI - 0.55;
    state.cam.yaw = Math.PI + 0.24; state.cam.pitch = 0.31; state.cam.dist = 31;
    for (let i = 0; i < 70; i++) update(1 / 60, { f: 0, s: 0, sprint: false, jump: false });
  }
  updateQuestCard();
  let painted = 0;
  const paint = () => {
    render(); updateHud(1);
    painted++;
    if (painted < 3) requestAnimationFrame(paint);
    else window.__shotReady = true;
  };
  requestAnimationFrame(paint);
}
function selfTest() {
  const results = [];
  const check = (name, ok, detail = '') => results.push(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
  reset(); state.mode = 'play'; $('title').style.display = 'none';
  const p = state.player;
  // 1. walking forward moves the courier north
  const z0 = p.z;
  for (let i = 0; i < 90; i++) update(1 / 60, { f: 1, s: 0, sprint: false, jump: false });
  check('walk', p.z < z0 - 12, `z ${z0.toFixed(0)} -> ${p.z.toFixed(0)}`);
  // 2. collision: the Skyspire pushes the player out of its radius
  p.x = -185; p.z = -70;
  for (let i = 0; i < 10; i++) update(1 / 60, { f: 0, s: 0, sprint: false, jump: false });
  check('collision', dist2d(p.x, p.z, -185, -70) >= 14, `dist ${dist2d(p.x, p.z, -185, -70).toFixed(1)}`);
  // 3. quest 1: talk to Elder Mira
  p.x = 8; p.z = 112;
  interact();
  check('quest-talk', state.quest === 1, `quest=${state.quest}`);
  // 4. mount the skiff and outrun walking speed
  p.x = state.skiff.x + 3; p.z = state.skiff.z;
  toggleMount();
  check('mount', p.riding === true);
  state.cam.yaw = Math.PI;
  for (let i = 0; i < 240; i++) update(1 / 60, { f: 1, s: 0, sprint: true, jump: false });
  check('skiff-speed', p.speed > 30, `speed ${p.speed.toFixed(1)} m/s`);
  toggleMount();
  check('dismount', p.riding === false);
  // 5. mote pickup
  const m = world.motes.find(mo => !mo.taken);
  p.x = m.x; p.z = m.z; p.y = m.y - 2.4;
  const before = state.motes;
  update(1 / 60, { f: 0, s: 0, sprint: false, jump: false });
  check('mote', state.motes === before + 1, `motes=${state.motes}`);
  // 6. sword damages a sentinel
  const sn = sentinels[0];
  p.x = sn.x; p.z = sn.z + 6; p.face = Math.PI; state.swingCd = 0;
  swing();
  check('sword', sn.hp === 2, `sentinel hp=${sn.hp}`);
  // 7. beacon quest gate: lighting lagoon beacon grants a shard
  state.quest = 2; p.x = -466; p.z = 436;
  interact();
  check('beacon-shard', state.shards === 1 && state.quest === 3, `shards=${state.shards} quest=${state.quest}`);
  // 8. route target exists for every quest
  check('route', QUESTS.every(q => q.target().every(Number.isFinite)));
  // 9. terrain/biomes: lagoon is under water, peaks are high, town pad is flat
  check('terrain', heightAt(-405, 415) < WATER_Y && heightAt(210, -500) > 55 && Math.abs(heightAt(0, 120) - 7) < 1.5,
    `lagoon ${heightAt(-405, 415).toFixed(1)} peak ${heightAt(210, -500).toFixed(0)} town ${heightAt(0, 120).toFixed(1)}`);
  const text = results.join('\n');
  document.title = results.every(r => r.startsWith('PASS')) ? 'TESTS PASS' : 'TESTS FAIL';
  const pre = document.createElement('pre');
  pre.id = 'testResults'; pre.textContent = text;
  document.body.appendChild(pre);
  window.__testResults = text;
  render();
}

// ------------------------------------------------------------------ boot
reset();
window.__auralis = { state, world, heightAt, QUESTS };
if (params.get('test')) selfTest();
else if (params.get('shot')) stageShot(params.get('shot'));
else {
  let last = performance.now(), acc = 0;
  const frame = now => {
    requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000, 0.1); last = now;
    acc += dt;
    while (acc > 1 / 60) { update(1 / 60); acc -= 1 / 60; }
    render();
    updateHud(dt);
  };
  requestAnimationFrame(frame);
  announce('AURALIS. Click to begin the journey.');
}
