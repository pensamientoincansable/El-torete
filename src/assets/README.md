Los decorados, la vegetación, el tráfico y la lluvia se generan con geometría/materiales Three.js en cliente para evitar descargas externas, CORS y coste de almacenamiento. Los personajes sí usan GLB locales optimizados.

## Assets locales

- `background/`: panorámicas y cubemaps del cielo **de origen** (PNG de 512², ~49 MB). No entran en
  el bundle; la aplicación sirve solo las copias optimizadas.
- `background/optimized/`: las 25 panorámicas y las 25 cubemaps del cielo en WebP (~0,65 MB en total).
  Las genera `scripts/optimize-sky.mjs`; `scripts/verify-build.mjs` comprueba que en `dist/assets`
  están las 25 de cada y que no se ha colado ningún PNG.
- `personajes/`: el original del reparto (`niño rizado.glb`) y las animaciones Mixamo en FBX.
- `personajes/aventurero/`: el GLB original del protagonista, `Ciudadano aventurero.glb` (~7,1 MB),
  más tres PNG de referencia (frente en T, perfil y espalda con mochila). Es el archivo de origen
  y no entra en el bundle.
- `personajes/optimized/`: lo que sirve el juego.
  - `aventurero.glb`: el protagonista, con los 78 190 triángulos, 45 280 vértices y tres texturas
    del original (color, normales y metallic/roughness). No tiene esqueleto. Se comprime sin
    simplificar, sin soldar vértices y sin tocar las imágenes con `EXT_meshopt_compression` y
    `KHR_mesh_quantization` (~5,3 MB); `GLTFLoader` registra el decodificador de Three al cargarlo.
    Lo genera `scripts/build-adventurer-player.mjs`; `src/entities/adventurer-model.ts` crea seis
    clips de cuerpo rígido sobre un grupo hijo para conservar frente, perfil y espalda.
    `aventurero-stats.json` guarda las cifras del horneado.
  - `character.glb`: malla del reparto y de los conductores del tráfico con esqueleto de 65 huesos
    (89 140 triángulos).
  - `animations.glb`: los seis clips retargeteados del reparto (idle, walk, run, jump, sit, talk).
  - `crowd-<pieza>.glb`: seis piezas rígidas de los peatones (`InstancedMesh`), con la pose del
    `idle` horneada, más `crowd-stats.json` con el pivote de cada una.
  - `color.webp`: la textura de color del reparto, compartida por todos sus personajes.

  Todo lo de `personajes/optimized/` lo generan `scripts/build-adventurer-player.mjs`,
  `scripts/build-character-mesh.mjs` y `scripts/build-character-animations.mjs`; no se edita a
  mano. El primero necesita las dependencias de `@gltf-transform/*` y `meshoptimizer` del
  `package.json`: `npm run build:aventurero`.
