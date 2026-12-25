# AURALIS — Crown of the Nine Winds · build notes

Entry for make.fun "Make the best open world game"
(`best-open-world-game-20261224-0000`, $175, 50 paid places, closes 2026-12-27T00:00Z).
Repo name is `emberfall-open-world` per the sweep assignment; the game itself is titled
AURALIS to stand apart from the many "Ember…" titles already in the field.

## Design decisions

- **Hand-rolled WebGL, no library.** One shader (vertex colour + lambert sun + distance fog +
  emissive packed in colour alpha), a geometry builder that bakes transformed primitives.
  Static world (terrain, road, town, landmarks, ~980 trees/rocks/crystals, flowers, coral)
  is baked once; actors rebake per frame. Total game source ≈ 92 KiB, fully offline.
- **Judged by screenshots + source outline**, so the first frame must read "open world":
  courier + hover-skiff in the foreground, golden road into a colourful town, Skyspire and
  Crown Colossus behind it, snow peaks on the horizon, quest card + compass + minimap HUD.
- **Six biomes, eight named landmarks, one golden road** linking them, so map / character /
  route / landmarks / task / vehicle are all visible in the four screenshots.
- **Quest chain of 7** forces crossing the whole map both ways: on foot (vale, Bloomwood,
  peaks) and by skiff (lagoon), ending at the Colossus with a fireworks finale + free roam.
- Deterministic seeded world; screenshot scenes (`?shot=cover|skiff|shrine|map`) stage real
  game state and simulate the real update loop (the skiff shot sails under power, wake and
  all) before rendering — no mock or composite images.

## Play-test

Headless Chromium (Playwright cache build, SwiftShader WebGL), served by `node serve.ts`.

- `?test=1` self-test drives the real update loop — **11/11 PASS**: walk, landmark
  collision, quest-talk (Elder Mira), mount, skiff speed (52 m/s sprint vs 13.5 walk),
  dismount, mote pickup, sword damage on sentinel, beacon shard gate, route targets,
  terrain (lagoon −12.1, peak 120, town pad 7.0).
- Visual iteration (4 rounds, each screenshot inspected):
  1. Washed-out fog/pastel palette, blank grey sail hiding the rider, dark courier,
     compass and map arrow pointing wrong, collision failing at a collider's exact centre.
  2. Lighting factor >1.3 on up-facing surfaces → retuned; camera for the skiff shot was
     being steered by the simulation → swing to 3/4 view after simulating.
  3. Water pale because fog interpolated from one giant quad's corners → subdivided water
     grid; shrine plateau green → snow by latitude as well as height; per-vertex terrain
     colours for smoother biome gradients.
  4. Framing: cover on the road with skiff beside the courier; skiff shot repositioned so
     lighthouse, dock, coral and wake share the frame; Frostfall map label recoloured.

## Screenshots (1280×720 JPEG, real renders)

- `screenshots/1-cover.jpg` — vale vista: courier, skiff, road, Lumenford, Skyspire, Colossus.
- `screenshots/2-skiff.jpg` — riding the hover-skiff across Coral Lagoon toward Beacon Isle.
- `screenshots/3-shrine.jpg` — Frostfall Shrine, stone sentinel, sword drawn, snow pines.
- `screenshots/4-map.jpg` — full route map: golden road, quest route, 8 labelled landmarks.

## Honest weaknesses

- No real shadow mapping (blob shadows + directional shading only); interiors are not
  enterable; NPC dialogue is one-line banners rather than a dialogue tree.
- Skiff handling is arcade (WASD + inertia + lean), not a sailing model; swimming is a
  slow wade rather than a swim stroke.
- Bloomwood reads pink through its trees more than its ground; the Cinder Flats are the
  sparsest biome. Day is fixed at golden morning (no day/night cycle) to keep every
  screenshot legible.
- Pointer-lock mouse-look was traded for drag-look so screenshots and casual play never
  trap the cursor; keyboard turning is via WASD relative to camera.
