Los decorados, la vegetación, el tráfico y la lluvia se generan con geometría/materiales Three.js en cliente para evitar descargas externas, CORS y coste de almacenamiento. Los personajes sí usan GLB locales optimizados.

## Assets locales

- `background/`: panorámicas y cubemaps del cielo **de origen** (PNG de 512², ~49 MB). No entran en
  el bundle; la aplicación sirve solo las copias optimizadas.
- `background/optimized/`: las 25 panorámicas y las 25 cubemaps del cielo en WebP (~0,65 MB en total).
  Las genera `scripts/optimize-sky.mjs`; `scripts/verify-build.mjs` comprueba que en `dist/assets`
  están las 25 de cada y que no se ha colado ningún PNG.
- `personajes/`: el original del reparto (`niño rizado.glb`) y las animaciones Mixamo en FBX.
- `personajes/aventurero/`: el GLB sin riggear (`Ciudadano aventurero.glb`), tres PNG de referencia
  y el modelo que usa el juego, `Ciudadano_aventurero_rigged.glb` (~8,8 MB, Grab3D Auto-Rig Studio,
  esqueleto Mixamo y siete clips CC0). Ninguno entra directamente en el bundle.
- `personajes/female/`: fuente FBX del personaje jugable femenino (`madrileña`,
  `Meshy_AI_T_Pose_Explorer_20261216_animated_mixamo_60fps_All_animation.fbx` y mapas de origen).
  No entra directamente en el bundle.
- `personajes/optimized/`: lo que sirve el juego.
  - `aventurero.glb`: el protagonista masculino (`madrileño`), riggeado, con 78 190 triángulos,
    45 280 vértices, tres texturas, 22 huesos y siete animaciones. Se comprime sin simplificar, sin
    soldar vértices, sin remuestrear clips y sin tocar las imágenes con `EXT_meshopt_compression` y
    `KHR_mesh_quantization` (~6,4 MB); `GLTFLoader` registra el decodificador de Three al cargarlo.
    Lo genera `scripts/build-adventurer-player.mjs`; `src/entities/adventurer-model.ts` reutiliza
    cinco clips del GLB y crea `sit`, `crouch` y `punch` sobre los mismos huesos.
    `aventurero-stats.json` guarda las cifras del horneado.
  - `madrilena.glb`: el personaje jugable femenino (`madrileña`), con 64 476 triángulos (37 485
    vértices soldados), tres texturas PBR (`baseColor`, `normal` y `metallicRoughness` empaquetada),
    28 huesos Mixamo (27 joints) y cinco clips (`idle`, `walk`, `run`, `jump`, `talk`) comprimidos
    con `EXT_meshopt_compression` y `KHR_mesh_quantization` (~1,8 MB). Lo genera
    `scripts/build-madrilena-player.mjs` (`npm run build:madrilena`); `src/entities/madrilena-model.ts`
    añade `sit`, `crouch` y `punch` y lo escala a 1,68 m en juego.
    `madrilena-stats.json` guarda las cifras del horneado.
  - `portrait-madrileno.jpg` y `portrait-madrilena.jpg`: retratos ligeros (320×400) para el
    selector de personaje al iniciar una nueva partida.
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
