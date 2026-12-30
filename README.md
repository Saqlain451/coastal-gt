# Coastal GT

A realistic browser-based coastal highway driving simulator built with **Three.js**, **TypeScript**, **Vite**, and **Jolt Physics WASM**.

## Features

- **Jolt Physics WASM Vehicle Simulation** (`src/physics.ts`)
  - Dynamic 1,420 kg GT chassis rigid body with lowered center of mass, static guardrail boundary walls, and kinematic traffic colliders.
  - 120 Hz fixed-timestep simulation with render pose interpolation (`lerp`/`slerp`) and low-pass filtered coilover suspension (asymmetric compression/rebound damping, progressive bump stops, anti-roll bars).
  - Simplified Pacejka combined-slip tire model, flat-6 torque curve, 6-speed auto/manual gearbox + reverse, aerodynamic drag/downforce, and soft rev limiter.
  - Real toggleable **ABS (`1`)**, **TCS (`2`)**, and **ESC (`3`)** with live amber intervention indicators.
  - **Automatic scenario-based drifting** (no arcade toggle): handbrake initiation, power oversteer, wet-road hydroplaning slip, trail-braking/lift-off oversteer, shoulder/mud drop, and high-G lateral excess — with subtle counter-steer stabilization and continuous rubber skidmarks.
- **Coastal Highway World** (`src/road.ts`, `src/world.ts`, `src/textures.ts`)
  - ~3.6 km closed Pacific Coast loop with sweeping curves, mountain tunnel with amber sodium lights, bay suspension bridge, and 14 cruising AI traffic vehicles.
  - Procedural PBR textures: weathered asphalt, concrete, granite cliffs, chaparral hillside, wet mud shoulder verge, fibrous wet bark, and 2×2 carbon-fiber weave.
  - GPU `InstancedMesh` batching for multi-tiered fluted coastal pines, boulders, shrubs, curvature-placed curve-warning chevrons, cat-eye road studs, guardrail posts, lamps, and falling rain streaks.
  - Custom GLSL `onBeforeCompile` **wet-asphalt puddle & raindrop ripple shader** paired with a matching CPU `samplePuddleDepth()` query for hydrodynamic drag, asymmetric puddle pulling, V-shaped water splash plumes, and glassy concentric wake rings.
  - Real **CC0 storm clouds HDRI** (`RGBELoader` + `PMREMGenerator`), texel-snapped `2048×2048` `PCFSoftShadowMap`, volumetric sea mist, headlight beam scatter cones, and post-processing **Bloom + filmic Color Grading** (`EffectComposer`).
- **Ferrari 458 Spider & Driver** (`src/car.ts`)
  - Local Draco-compressed `ferrari.glb` with clearcoat metallic paint switcher (`P`), articulated steering/suspension/spinning wheels, heated glowing carbon-ceramic brake discs, active taillights & CHMSL, exhaust backfire flashes, and animated wipers in `Storm` mode.
  - Live animated cockpit instruments: sweeping yellow analog tachometer needle, flanking dual TFT LCD screens (speed, gear, live drift scenario, boost, brake temp, peak speed), and F1-style steering wheel shift LEDs.
  - Seated photoscanned human driver (`LeePerrySmith.glb`) with real skin color/normal/specular maps, sunglasses, tailored racing jacket, and live apex head tracking / G-force torso lean.
- **Procedural Web Audio** (`src/audio.ts`)
  - Multi-harmonic flat-6 engine synth, turbo spool & blow-off flutter, tire squeal tied to slip, wind/road roar, hydrodynamic puddle splash whoosh, shift clunk, impact thud, and automatic tunnel convolution reverb.

## Controls

| Key | Action |
| :--- | :--- |
| `W` `A` `S` `D` / Arrows | Throttle, Steer, Brake / Reverse |
| `Space` | Handbrake |
| `Q` / `E` | Manual shift down / up |
| `M` | Toggle Auto / Manual gearbox |
| `C` | Cycle camera (`Chase`, `Cockpit`, `Hood`, `Bumper`) |
| `1` / `2` / `3` | Toggle `ABS` / `TCS` / `ESC` |
| `T` | Cycle lighting (`Storm`, `Sunset`, `Day`, `Night`) |
| `P` | Cycle car paint |
| `L` | Toggle headlights |
| `V` | Mute / unmute audio |
| `R` | Reset car to highway |

## Running Locally

```bash
npm install
npm run dev
```

Build for production:

```bash
npm run build
```

## Asset Credits

- **Ferrari 458 Italia (`ferrari.glb`)** by `vicent091036` (CC BY 4.0, via Three.js examples)
- **2012 Dodge Charger R/T Sedan (`charger_sedan.glb`)** by `Ddiaz Design` (CC BY-NC-SA 4.0, via Sketchfab)
- **2013 Jeep Grand Cherokee SRT8 (`cherokee_suv.glb`)** by `Galaxy Car Showroom` (CC BY 4.0, via Sketchfab)
- **2005 BMW M3 GTR (`bmw_coupe.glb`)** by `OUTPISTON` (CC BY-NC-SA 4.0, via Sketchfab)
- **Head Scan (`LeePerrySmith.glb`)** by Lee Perry-Smith (via Three.js examples)
- **Storm Clouds HDRI (`approaching_storm_2k.hdr`)** from [Poly Haven](https://polyhaven.com/) (CC0)
