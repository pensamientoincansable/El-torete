#!/usr/bin/env node
/**
 * Convierte la malla del personaje original (`niño rizado.glb`) en los assets que usa el juego.
 *
 * El archivo de origen tiene 96 047 triángulos y su textura es un **mosaico de colores** de 2048²:
 * el modelo no guarda zonas (pelo, camiseta, pantalón) en canales distintos, sino que cada isla de
 * UV cae en una tesela de color. Eso obliga a **separar la malla por regiones** para poder teñir a
 * cada personaje con su propia ropa y su propio pelo.
 *
 * Hay dos salidas, con requisitos distintos:
 *
 *  - **`character.glb`** (reparto y conductores del tráfico): malla reducida con su
 *    esqueleto de 65 huesos, una sola primitiva con el reparto por regiones en un atributo
 *    (`aregion`) y **sin textura dentro** (el juego carga `color.webp` aparte). Un draw call.
 *  - **`crowd-<pieza>.glb`** (peatones): un `SkinnedMesh` no se puede instanciar en WebGL2, así que
 *    los peatones usan la malla recortada en seis piezas —cabeza, torso, dos brazos, dos piernas—
 *    que sí son `InstancedMesh`. La malla va **con la pose del `idle` horneada**: la pose de reposo
 *    es una A con los brazos abiertos 1,5 m, que como peatón canta. Misma silueta del reparto,
 *    con el coste de dibujo de las seis piezas.
 *
 * La reducción agrupa vértices por celda espacial **y atributos** (UV y pesos de piel), de modo que
 * no se fusionan vértices de islas distintas ni de huesos distintos (eso rompería la pintura y la
 * deformación). Los triángulos que quedan degenerados se descartan.
 *
 * Uso:
 *   node scripts/build-character-mesh.mjs [celda]          → character.glb (celda 0,2 por defecto)
 *   node scripts/build-character-mesh.mjs --lod=crowd [celda] → crowd-*.glb (celda 0,06)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = join(root, 'src/assets/personajes');
const targetDir = join(sourceDir, 'optimized');

// El LOD de multitud se ve a 10–60 m, así que se reduce mucho más que el del jugador, que está a
// menos de 5 m de la cámara.
const lodFlag = process.argv.find((argument) => argument.startsWith('--lod='));
const lod = lodFlag ? lodFlag.slice(6) : 'player';
if (lod === 'crowd') {
  // Delega al horneado hermético con MeshoptSimplifier (evita los agujeros del vertex-clustering).
  const { buildCrowdMeshes } = await import('./build-crowd-mesh.mjs');
  await buildCrowdMeshes();
  process.exit(0);
}
const cellArgument = process.argv.find((argument) => /^[\d.]+$/.test(argument));
const cellSize = Number(cellArgument ?? (lod === 'crowd' ? 0.06 : 0.2));
const statsName = lod === 'crowd' ? 'crowd-stats.json' : 'character-stats.json';
// Altura real del personaje: el modelo viene en unidades arbitrarias (4,88 de alto) y la escala se
// hornea en los vértices para que el juego no tenga que encoger nada y las animaciones (que van en
// las mismas unidades) sigan cuadrando.
const TARGET_HEIGHT = 1.74;
const REGIONS = ['head', 'torso', 'legs'];

// --- Leer el GLB de origen -------------------------------------------------------------------
const data = readFileSync(join(sourceDir, 'niño rizado.glb'));
const total = data.readUInt32LE(8);
let offset = 12;
let json = null;
let bin = null;
while (offset < total) {
  const length = data.readUInt32LE(offset);
  const type = data.readUInt32LE(offset + 4);
  const chunk = data.subarray(offset + 8, offset + 8 + length);
  if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
  if (type === 0x004e4942) bin = chunk;
  offset += 8 + length;
}

const primitive = json.meshes[0].primitives[0];
const TYPES = {
  5120: Int8Array,
  5121: Uint8Array,
  5122: Int16Array,
  5123: Uint16Array,
  5125: Uint32Array,
  5126: Float32Array,
};
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
function readAccessor(index) {
  const accessor = json.accessors[index];
  const view = json.bufferViews[accessor.bufferView];
  const Type = TYPES[accessor.componentType];
  const components = COMPONENTS[accessor.type];
  const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  return {
    array: new Type(bin.buffer, bin.byteOffset + start, accessor.count * components),
    count: accessor.count,
    components,
  };
}

const position = readAccessor(primitive.attributes.POSITION);
const indices = readAccessor(primitive.indices);
const rawMaxY = position.array.reduce(
  (max, value, index) => (index % 3 === 1 ? Math.max(max, value) : max),
  0,
);
/**
 * Altura con la que se escribe cada GLB.
 *
 * El del jugador conserva las unidades del original a propósito: su esqueleto trae un nodo
 * `Armature` con rotación a Y-arriba y escala 0,01, y las matrices inversas de piel están
 * calculadas en ese espacio. Reescalar la geometría sin reescribir el esqueleto deja al personaje
 * a 400 m (pasó). El juego lo escala en su raíz, que no cuesta nada.
 *
 * Los peatones se escriben ya en metros porque son piezas sueltas sin esqueleto.
 */
const heightScale = lod === 'crowd' ? TARGET_HEIGHT / rawMaxY : 1;
const rawY = new Float32Array(position.count);
for (let vertex = 0; vertex < position.count; vertex += 1) {
  rawY[vertex] = position.array[vertex * 3 + 1];
}
if (heightScale !== 1) {
  for (let index = 0; index < position.array.length; index += 1) {
    position.array[index] *= heightScale;
  }
}

// --- Agrupar vértices ------------------------------------------------------------------------
// La clave lleva posición cuantizada, UV y los cuatro huesos/pesos que influyen en el vértice. Sin
// la UV se fusionarían islas distintas que comparten sitio (y la pintura se corrompe); sin los
// huesos se fusionarían vértices que deben moverse con huesos distintos (y la piel se rompe).
const attributes = Object.keys(primitive.attributes);
const foldUV = lod === 'crowd';
const keyOf = (vertex) => {
  const parts = [
    Math.round(position.array[vertex * 3] / cellSize),
    Math.round(position.array[vertex * 3 + 1] / cellSize),
    Math.round(position.array[vertex * 3 + 2] / cellSize),
  ];
  const skin = [];
  for (const name of attributes) {
    if (name === 'POSITION' || name === 'NORMAL') continue;
    const accessor = readAccessor(primitive.attributes[name]);
    // En el LOD de multitud basta con separar islas que caen en teselas de color distintas (1/32
    // de la textura) y con pesos de piel a 1/8: a 20 m no se distingue, y así sí se fusionan
    // vértices. En el modelo del jugador se conserva el detalle de 1/512 y los pesos exactos.
    const scale =
      name === 'TEXCOORD_0' ? (foldUV ? 32 : 512) : foldUV && name === 'WEIGHTS_0' ? 8 : 1000;
    for (let component = 0; component < accessor.components; component += 1) {
      const value = Math.round(accessor.array[vertex * accessor.components + component] * scale);
      if (name === 'JOINTS_0' || name === 'WEIGHTS_0') skin.push(value);
      else parts.push(value);
    }
  }
  parts.push(...skin);
  return parts.join(',');
};
const firstVertex = new Map();
const remap = new Uint32Array(position.count);
for (let vertex = 0; vertex < position.count; vertex += 1) {
  const key = keyOf(vertex);
  if (!firstVertex.has(key)) firstVertex.set(key, vertex);
  remap[vertex] = firstVertex.get(key);
}

const kept = [];
let degenerate = 0;
for (let i = 0; i < indices.count; i += 3) {
  const a = remap[indices.array[i]];
  const b = remap[indices.array[i + 1]];
  const c = remap[indices.array[i + 2]];
  if (a === b || b === c || a === c) {
    degenerate += 1;
    continue;
  }
  kept.push(a, b, c);
}

// --- Regiones --------------------------------------------------------------------------------
// Reparto por altura: el 13,5 % superior es la cabeza (pelo y cara), el tramo siguiente el torso y
// el resto piernas y zapatos. `position` ya está en metros, así que la referencia es la altura real.
const usedVertices = [...new Set(kept)].sort((a, b) => a - b);
const compactIndex = new Map(usedVertices.map((vertex, index) => [vertex, index]));
const newIndices = new Uint32Array(kept.map((vertex) => compactIndex.get(vertex)));
const vertexRegion = new Uint8Array(usedVertices.length);
usedVertices.forEach((vertex, index) => {
  // Fracción de altura sobre el modelo original (antes de escalar), así el reparto no cambia
  // entre el LOD del jugador y el de la multitud.
  const y = rawY[vertex] / rawMaxY;
  vertexRegion[index] = y > 0.865 ? 0 : y > 0.58 ? 1 : 2;
});
const regionTriangles = [0, 0, 0];
for (let i = 0; i < newIndices.length; i += 3) {
  const region = vertexRegion[newIndices[i]];
  regionTriangles[region] += 1;
}
// Los índices se ordenan por región: cada tramo del buffer es una región homogénea y las cachés de
// vértices del GPU no saltan de la cabeza a los pies en cada triángulo.
const bucket = [[], [], []];
for (let i = 0; i < newIndices.length; i += 3) {
  const region = vertexRegion[newIndices[i]];
  bucket[region].push(newIndices[i], newIndices[i + 1], newIndices[i + 2]);
}
const orderedIndices = bucket.flat();

// --- Serializar ------------------------------------------------------------------------------
// La textura NO va dentro: el juego carga `optimized/color.webp` aparte (más ligero y
// reemplazable) y asigna el `map` a mano. El GLB lleva solo malla y esqueleto.
const chunks = [];
let cursor = 0;
const views = [];
const accessors = [];
function write(array, type, target) {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  while (cursor % 4 !== 0) {
    chunks.push(Buffer.alloc(1));
    cursor += 1;
  }
  const min = [];
  const max = [];
  if (type === 'VEC3' && array instanceof Float32Array) {
    min.push(Infinity, Infinity, Infinity);
    max.push(-Infinity, -Infinity, -Infinity);
    for (let i = 0; i < array.length; i += 3) {
      for (let axis = 0; axis < 3; axis += 1) {
        min[axis] = Math.min(min[axis], array[i + axis]);
        max[axis] = Math.max(max[axis], array[i + axis]);
      }
    }
  }
  views.push({ buffer: 0, byteOffset: cursor, byteLength: bytes.length, target });
  chunks.push(bytes);
  cursor += bytes.length;
  accessors.push({
    bufferView: views.length - 1,
    componentType: {
      Float32Array: 5126,
      Uint8Array: 5121,
      Uint16Array: 5123,
      Uint32Array: 5125,
    }[array.constructor.name],
    count: array.length / COMPONENTS[type],
    type,
    ...(min.length ? { min, max } : {}),
  });
  return accessors.length - 1;
}

// Se recuerda el nombre glTF de cada atributo para poder reubicarlo después.
const newAttributes = {};
const newAttributeTypes = {};
for (const [name, index] of Object.entries(primitive.attributes)) {
  const accessor = readAccessor(index);
  const copy = new accessor.array.constructor(usedVertices.length * accessor.components);
  usedVertices.forEach((vertex, target) => {
    for (let c = 0; c < accessor.components; c += 1) {
      copy[target * accessor.components + c] = accessor.array[vertex * accessor.components + c];
    }
  });
  newAttributes[name] = write(copy, json.accessors[index].type, 34962);
  newAttributeTypes[name] = json.accessors[index].type;
}
// GLTFLoader pasa los nombres de atributo a minúsculas: `aregion` es `aRegion` en el shader.
newAttributes.aregion = write(Float32Array.from(vertexRegion), 'SCALAR', 34962);
newAttributeTypes.aregion = 'SCALAR';

const meshPrimitives = [
  {
    attributes: newAttributes,
    indices: write(new Uint32Array(orderedIndices), 'SCALAR', 34963),
    material: 0,
    extras: { regions: REGIONS },
  },
];

// --- Documento del jugador -------------------------------------------------------------------
// Se conserva la jerarquía del original (nodo `Armature` → malla + huesos): el esqueleto vive en
// su espacio, y el `Armature` lleva la rotación a Y-arriba y la escala 0,01. Lo único que se
// rehace es la malla (reducida, con `aregion`) y los nombres de hueso, que se limpian igual que
// los de `animations.glb` (`mixamorig:Hips` → `Hips`) para que las animaciones encuentren sus
// nodos. Sin esto, `AnimationMixer` no engancha ni una pista.
const nodes = json.nodes.map((node) => {
  const copy = { ...node };
  if (copy.name) copy.name = copy.name.replace(/^mixamorig:?/, '');
  return copy;
});
// Las matrices inversas de piel se copian al buffer nuevo. Heredar `skins[0]` sin copiarlas las
// deja apuntando a accessors que ya no existen, y el personaje se desarma (los vértices se van a
// cientos de metros).
const inverseBindSource = readAccessor(json.skins[0].inverseBindMatrices);
const inverseBindAccessor = write(new Float32Array(inverseBindSource.array), 'MAT4');
const document = {
  asset: { version: '2.0', generator: 'El-torete · scripts/build-character-mesh.mjs' },
  scene: json.scene ?? 0,
  scenes: json.scenes,
  nodes,
  meshes: [{ name: 'character', primitives: meshPrimitives }],
  skins: [{ ...json.skins[0], inverseBindMatrices: inverseBindAccessor }],
  materials: [
    {
      name: 'character',
      doubleSided: false,
      pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.84 },
    },
  ],
  accessors,
  bufferViews: views,
  buffers: [{ byteLength: 0 }],
};

const binOut = Buffer.concat(chunks);
const binChunk = Buffer.concat([binOut, Buffer.alloc((4 - (binOut.length % 4)) % 4, 0)]);
document.buffers[0].byteLength = binChunk.length;

/** Empaqueta un documento glTF y su binario en un GLB de un solo buffer. */
function packGlb(gltf, binary) {
  const jsonText = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonChunk = Buffer.concat([jsonText, Buffer.alloc((4 - (jsonText.length % 4)) % 4, 0x20)]);
  const binaryChunk = Buffer.concat([binary, Buffer.alloc((4 - (binary.length % 4)) % 4, 0)]);
  gltf.buffers[0].byteLength = binaryChunk.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + binaryChunk.length, 8);
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunk.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4);
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binaryChunk.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4);
  return Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binaryChunk]);
}

const summary = {
  lod,
  cell: cellSize,
  sourceTriangles: indices.count / 3,
  triangles: newIndices.length / 3,
  vertices: usedVertices.length,
  degenerate,
  regions: Object.fromEntries(REGIONS.map((region, index) => [region, regionTriangles[index]])),
};
mkdirSync(targetDir, { recursive: true });

/**
 * three dentro de Node, solo para hornear la pose de reposo que llevan los peatones.
 *
 * Se carga con esbuild igual que hacen las pruebas: three toca `self`, `window` y el DOM al
 * cargar los GLB, y aquí no hay ninguno de los tres.
 */
async function loadThree() {
  const fake = () => ({
    width: 1,
    height: 1,
    addEventListener() {},
    removeEventListener() {},
    style: {},
    getContext: () => null,
    src: '',
    setAttribute() {},
  });
  globalThis.window ??= globalThis;
  globalThis.self ??= globalThis;
  globalThis.ProgressEvent ??= class ProgressEvent {};
  globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
  globalThis.document ??= { createElementNS: () => fake(), createElement: () => fake() };
  globalThis.Image ??= class {
    constructor() {
      Object.assign(this, fake());
    }
  };
  const bundle = await build({
    stdin: {
      contents: `export * as THREE from 'three';
        export { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';`,
      resolveDir: root,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  return import(
    'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64')
  );
}

/**
 * Devuelve las posiciones de la malla del jugador **con la pose del `idle` aplicada**, en metros.
 *
 * Sin esto, los peatones salen en la pose de reposo del modelo, que es una **A**: los brazos
 * abiertos 45° se ven como un espantapájaros de 1,5 m de ancho andando por la acera. La pose del
 * `idle` (de pie, brazos caídos) es la que tendría el jugador quieto y la que se espera de un
 * peatón; como las piezas son rígidas, basta con hornear un fotograma.
 *
 * La pose se calcula con `applyBoneTransform`, que devuelve el resultado **en el espacio de la
 * malla** (la del esqueleto, ×100), y luego se baja con la matriz del `Armature` (escala 0,01).
 * Es la misma cuenta que hace `three` al dibujar el personaje.
 *
 * Necesita `animations.glb`; si no existe, los peatones se recortan de la pose de reposo (se
 * ven peor, con los brazos abiertos, pero siguen funcionando).
 */
async function idlePosePositions(usedVertices, compactIndex, heightScale) {
  const animationsPath = join(targetDir, 'animations.glb');
  if (!existsSync(animationsPath)) return null;
  try {
    const { THREE, GLTFLoader } = await loadThree();
    const load = (path) =>
      new Promise((resolve, reject) => {
        const data = readFileSync(path);
        new GLTFLoader().parse(
          data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength),
          '',
          resolve,
          reject,
        );
      });
    // La pose se hornea sobre el **modelo original**, que es de donde salen las piezas: sus
    // 73 617 vértices son los índices de `usedVertices`. `character.glb` es otro LOD (68 779) y
    // sus índices no cuadran con los de este script.
    const character = await load(join(sourceDir, 'niño rizado.glb'));
    const animations = await load(animationsPath);
    const clip = animations.animations.find((entry) => entry.name === 'idle')?.clone();
    if (!clip) return null;
    // Los clips se retargetearon a los nombres sin prefijo del GLB optimizado (`Hips`); el
    // original los llama `mixamorigHips`.
    for (const track of clip.tracks) {
      const parts = track.name.split('.');
      parts[0] = `mixamorig${parts[0]}`;
      track.name = parts.join('.');
    }
    let mesh = null;
    character.scene.traverse((object) => {
      if (object.isSkinnedMesh && !mesh) mesh = object;
    });
    if (!mesh) return null;
    const mixer = new THREE.AnimationMixer(character.scene);
    mixer.clipAction(clip).play();
    mixer.update(0.001);
    character.scene.updateMatrixWorld(true);
    // `applyBoneTransform` devuelve el vértice en el espacio del esqueleto: el original mide ~488
    // unidades y está tumbado, con el eje z como altura. La matriz del `Armature` (rotación a
    // Y-arriba y escala 0,01) lo pone derecho y en metros del modelo; `heightScale` lo lleva a la
    // altura de juego, igual que el resto del script.
    let root = mesh;
    while (root.parent && root.parent !== character.scene) root = root.parent;
    const toMetres = new THREE.Matrix4().copy(root.matrixWorld);
    const poses = new Float32Array(usedVertices.length * 3);
    const vector = new THREE.Vector3();
    const sourceAttribute = mesh.geometry.attributes.position;
    // La posición de partida se lee del **original** en el índice original: las de `restPositions`
    // ya vienen compactadas y escaladas, y `applyBoneTransform` espera la malla sin tocar.
    usedVertices.forEach((sourceVertex) => {
      const vertex = compactIndex.get(sourceVertex);
      vector.fromBufferAttribute(sourceAttribute, sourceVertex);
      mesh.applyBoneTransform(sourceVertex, vector);
      vector.applyMatrix4(toMetres);
      vector.multiplyScalar(heightScale);
      poses[vertex * 3] = vector.x;
      poses[vertex * 3 + 1] = vector.y;
      poses[vertex * 3 + 2] = vector.z;
    });
    return poses;
  } catch (error) {
    console.warn(`  (sin pose de idle, se usará la de reposo: ${error.message})`);
    return null;
  }
}

if (lod === 'crowd') {
  // Los peatones son `InstancedMesh`: se recortan seis piezas del mismo modelo, ya con la pose del
  // `idle` horneada. Los rangos salen de medir la malla (pies en y = 0, brazos a más de 0,16 m del
  // eje con los brazos caídos).
  const attributeArrays = Object.fromEntries(
    Object.entries(newAttributes).map(([name, accessorIndex]) => {
      const accessor = accessors[accessorIndex];
      const view = views[accessor.bufferView];
      return [
        name,
        {
          array: new TYPES[accessor.componentType](
            binOut.buffer,
            binOut.byteOffset + view.byteOffset,
            accessor.count * COMPONENTS[newAttributeTypes[name]],
          ),
          type: newAttributeTypes[name],
        },
      ];
    }),
  );
  // Altura de referencia del recorte: la real de la pose (en metros). No vale TARGET_HEIGHT a
  // secas, porque la pose se mide en la malla del esqueleto, que mide 4,87 y no 1,74.
  // Cada triángulo va a **una sola** pieza (se decide por su centroide), así las seis piezas no se
  // solapan: un triángulo repetido en dos piezas sería z-fighting al dibujarlas superpuestas.
  const PIECES = ['head', 'torso', 'armLeft', 'armRight', 'legLeft', 'legRight'];
  const pieceOf = (x, y) => {
    if (y > 0.88 * H) return 'head';
    // Brazos: cuelgan a partir de 0,16 m del eje y entre el 30 % y el 88 % de la altura.
    if (y > 0.3 * H && y <= 0.88 * H && Math.abs(x) > 0.16) return x > 0 ? 'armLeft' : 'armRight';
    // Torso: el resto por encima de la cintura.
    if (y > 0.5 * H) return 'torso';
    return x > 0 ? 'legLeft' : 'legRight';
  };
  const pieceVertices = Object.fromEntries(PIECES.map((name) => [name, new Map()]));
  const pieceIndices = Object.fromEntries(PIECES.map((name) => [name, []]));
  const restPositions = attributeArrays.POSITION.array;
  // Posiciones con la pose del `idle` aplicada: es la pose que llevan los peatones. Se guardan en
  // el atributo de posición de las piezas y se usan también para repartir y para los pivotes.
  const posePositions = await idlePosePositions(usedVertices, compactIndex, heightScale);
  const positions = posePositions ?? restPositions;
  if (posePositions) attributeArrays.POSITION.array.set(posePositions);
  // Altura real de la pose en metros: el recorte por tramos de altura se hace sobre ella. Con el
  // `idle` horneado los hombros bajan, así que el tramo de brazos (30–88 % de la altura) y el
  // umbral de 0,16 m del eje se miden sobre la pose, no sobre la A del reposo.
  let H = 0;
  for (let vertex = 0; vertex < positions.length / 3; vertex += 1) {
    H = Math.max(H, positions[vertex * 3 + 1]);
  }
  for (let i = 0; i < orderedIndices.length; i += 3) {
    const triangle = [orderedIndices[i], orderedIndices[i + 1], orderedIndices[i + 2]];
    let cx = 0;
    let cy = 0;
    for (const vertex of triangle) {
      cx += positions[vertex * 3] / 3;
      cy += positions[vertex * 3 + 1] / 3;
    }
    const piece = pieceOf(cx, cy);
    const map = pieceVertices[piece];
    for (const vertex of triangle) {
      if (!map.has(vertex)) map.set(vertex, map.size);
      pieceIndices[piece].push(map.get(vertex));
    }
  }
  const pieceStats = {};
  for (const name of PIECES) {
    const vertexMap = pieceVertices[name];
    const pieceIndexList = pieceIndices[name];
    const vertices = [...vertexMap.keys()];
    const localViews = [];
    const localAccessors = [];
    const localChunks = [];
    let localCursor = 0;
    const push = (array) => {
      const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
      while (localCursor % 4 !== 0) {
        localChunks.push(Buffer.alloc(1));
        localCursor += 1;
      }
      localViews.push({
        buffer: 0,
        byteOffset: localCursor,
        byteLength: bytes.length,
        target: 34962,
      });
      localChunks.push(bytes);
      localCursor += bytes.length;
      return localViews.length - 1;
    };
    const pieceAttributes = {};
    for (const [attributeName, source] of Object.entries(attributeArrays)) {
      const components = COMPONENTS[source.type];
      const copy = new Float32Array(vertices.length * components);
      vertices.forEach((vertex, target) => {
        for (let c = 0; c < components; c += 1) {
          copy[target * components + c] = source.array[vertex * components + c];
        }
      });
      const view = push(copy);
      pieceAttributes[attributeName] = localAccessors.length;
      const entry = {
        bufferView: view,
        componentType: 5126,
        count: vertices.length,
        type: source.type,
      };
      if (attributeName === 'POSITION') {
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < copy.length; i += 3) {
          for (let axis = 0; axis < 3; axis += 1) {
            min[axis] = Math.min(min[axis], copy[i + axis]);
            max[axis] = Math.max(max[axis], copy[i + axis]);
          }
        }
        entry.min = min;
        entry.max = max;
      }
      localAccessors.push(entry);
    }
    const indexView = push(new Uint32Array(pieceIndexList));
    const indexAccessor = localAccessors.length;
    localAccessors.push({
      bufferView: indexView,
      componentType: 5125,
      count: pieceIndexList.length,
      type: 'SCALAR',
    });
    const pieceDocument = {
      asset: { version: '2.0', generator: 'El-torete · scripts/build-character-mesh.mjs' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name, mesh: 0 }],
      meshes: [
        {
          name,
          primitives: [{ attributes: pieceAttributes, indices: indexAccessor, material: 0 }],
        },
      ],
      materials: [
        {
          name: 'character',
          doubleSided: false,
          pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.84 },
        },
      ],
      accessors: localAccessors,
      bufferViews: localViews,
      buffers: [{ byteLength: 0 }],
    };
    // La geometría se queda en coordenadas del modelo; el pivote de la articulación viaja en las
    // estadísticas y el runtime gira alrededor de él (`T(pivote)·R·T(−pivote)`), que es la misma
    // cuenta que hornearlo pero sin duplicar vértices.
    const pieceGlb = packGlb(pieceDocument, Buffer.concat(localChunks));
    writeFileSync(join(targetDir, `crowd-${name}.glb`), pieceGlb);
    // El pivote de giro es la articulación, y se calcula de la propia geometría de la pieza: la
    // media de los vértices de su borde de unión (arriba en brazos y piernas, abajo en la cabeza,
    // centro en el torso). Así el hombro, la cadera y el cuello caen donde tocan sin depender de
    // cómo venga el esqueleto del archivo original.
    const pivotMode = name === 'head' ? 'bottom' : name === 'torso' ? 'center' : 'top';
    const ys = vertices.map((vertex) => positions[vertex * 3 + 1]);
    const top = Math.max(...ys);
    const bottom = Math.min(...ys);
    const edge =
      pivotMode === 'center'
        ? null
        : pivotMode === 'bottom'
          ? bottom + (top - bottom) * 0.06
          : top - (top - bottom) * 0.06;
    const edgeVertices =
      edge === null
        ? vertices
        : vertices.filter((vertex) => {
            const y = positions[vertex * 3 + 1];
            return pivotMode === 'bottom' ? y <= edge : y >= edge;
          });
    const pivot = [0, 0, 0];
    for (const vertex of edgeVertices) {
      pivot[0] += positions[vertex * 3] / edgeVertices.length;
      pivot[1] += positions[vertex * 3 + 1] / edgeVertices.length;
      pivot[2] += positions[vertex * 3 + 2] / edgeVertices.length;
    }
    pieceStats[name] = {
      triangles: pieceIndexList.length / 3,
      vertices: vertices.length,
      pivot: pivot.map((value) => Number(value.toFixed(4))),
    };
    console.log(
      `Pieza ${name}: ${pieceIndexList.length / 3} triángulos, ${vertices.length} vértices, ` +
        `${(pieceGlb.length / 1024).toFixed(0)} KB.`,
    );
  }
  summary.pieces = pieceStats;
} else {
  const glb = packGlb(document, binOut);
  writeFileSync(join(targetDir, 'character.glb'), glb);
  console.log(
    `Personaje: ${summary.sourceTriangles} → ${summary.triangles} triángulos ` +
      `(${((summary.triangles / summary.sourceTriangles) * 100).toFixed(0)} %), ` +
      `${summary.vertices} vértices, ${(glb.length / 1024 / 1024).toFixed(2)} MB. ` +
      `Regiones: ${REGIONS.map((region, index) => `${region} ${regionTriangles[index]}`).join(', ')}.`,
  );
}

writeFileSync(join(targetDir, statsName), JSON.stringify(summary, null, 2));
