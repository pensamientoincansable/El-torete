Los modelos, la vegetación, el tráfico y la lluvia se generan con geometría/materiales Three.js en cliente para evitar descargas externas, CORS y coste de almacenamiento.

## Assets locales

- `background/`: panorámicas y cubemaps del cielo **de origen** (PNG de 512², ~49 MB). No entran en
  el bundle; la aplicación sirve solo las copias optimizadas.
- `background/optimized/`: las 25 panorámicas y las 25 cubemaps del cielo en WebP (~0,65 MB en total).
  Las genera `scripts/optimize-sky.mjs`; `scripts/verify-build.mjs` comprueba que en `dist/assets`
  están las 25 de cada y que no se ha colado ningún PNG.
- `personajes/`: el original del personaje (`niño rizado.glb`) y las animaciones Mixamo en FBX.
- `personajes/optimized/`: lo que sirve el juego.
  - `character.glb`: malla del jugador y de los vecinos con esqueleto de 65 huesos (89 140 triángulos).
  - `animations.glb`: los seis clips retargeteados (idle, walk, run, jump, sit, talk).
  - `crowd-<pieza>.glb`: seis piezas rígidas de los peatones (`InstancedMesh`), con la pose del `idle`
    horneada, más `crowd-stats.json` con el pivote de cada una.
  - `color.webp`: la textura de color, compartida por todos los personajes.

  Todo lo de `personajes/optimized/` lo generan `scripts/build-character-mesh.mjs` y
  `scripts/build-character-animations.mjs`; no se edita a mano.
