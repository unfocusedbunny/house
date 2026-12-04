# Wachthaus: Finding my stuff

A cosy 3D map of our house: search for a thing and the camera flies to where it lives; add things with one line
(`winter boots → shoe rack`). Visitors get a demo with made-up items; the real list is behind a login.

Made by Mimi, built with Claude. Inspired by Louise de Sadeleer's
[build-your-own-apartment](https://github.com/louisedesadeleer/build-your-own-apartment) (MIT); no code or assets copied.

## Run it

```sh
npm install
npm run dev          # http://localhost:5173
npm run build        # what Vercel runs
```

## Update the house model

The model is made in Blender (scripts in the project files, `shell/blender-scripts/`). To put a new export in the app:

```sh
cp path/to/old-wacht-shell.glb model-src/house.glb
npm run model        # compresses + splits it into public/model/*.glb and writes manifest.json
```

Commit `public/model/`. File names carry a hash, so phones fetch the new model once and cache it for good.
Storage spots are matched to model objects by name in `src/data/spots.ts`.

The castle estate round the house (Schloss, outbuildings, walls, gardens) is its own small file that only loads
when you tap "See the estate". It's made by `estate/blender-scripts/estate.py` in the project files:

```sh
cp path/to/estate.glb model-src/estate.glb
node scripts/build-estate.mjs   # compresses it into public/model/estate-*.glb, adds it to manifest.json
```

## How it's built

- `src/three/HouseView.ts`: three.js view: floors, Sims-style walls (up / cutaway / down), spots, fly-to, marker.
  Draws only when something changes; shadows are re-drawn only when something in the scene changes.
- `src/data/`: spots, one-line parser, demo store, Supabase store (loaded only after login).
- `supabase/`: the database setup (paste in the Supabase SQL editor).
- `scripts/build-model.mjs`: model compression (meshopt + WebP) and the house / garden split.
- `scripts/build-estate.mjs`: the same for the estate (a "lazy" part: loaded on request, not at start).
