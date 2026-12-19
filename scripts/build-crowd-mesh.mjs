#!/usr/bin/env node
/**
 * Hornea las seis piezas rígidas de los peatones (`crowd-{head,torso,armLeft,armRight,legLeft,legRight}.glb`)
 * a partir del aventurero riggeado con su pose `idle` aplicada.
 *
 * A diferencia de la cuantización espacial (vertex-clustering) antigua, que dejaba agujeros y caras
 * invertidas al colapsar costuras de UV de forma desigual (haciendo que los transeúntes se vieran
 * semi-transparentes), este script:
 *  1. Aplica la pose `idle` y alinea la planta de los pies en `y = 0`.
 *  2. Suelda únicamente por posición (0,5 mm) para obtener una malla cerrada y hermética.
 *  3. Simplifica con `MeshoptSimplifier` preservando la topología (~22 000 triángulos).
 *  4. Reasigna las UVs sin cruzar jamás el fondo negro entre islas del atlas `color.webp`.
 *  5. Recalcula normales exteriores suaves y divide en 6 piezas por centroide.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptSimplifier } from 'meshoptimizer';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sourceDir = join(root, 'src/assets/personajes');
const targetDir = join(sourceDir, 'optimized');
const TARGET_HEIGHT = 1.74;
const TARGET_TRIS = 22000;
const PIECES = ['head', 'torso', 'armLeft', 'armRight', 'legLeft', 'legRight'];

function installLoaderShims() {
  globalThis.self ??= globalThis;
  globalThis.window ??= globalThis;
  globalThis.URL ??= URL;
  const origCreate = URL.createObjectURL;
  const origRevoke = URL.revokeObjectURL;
  URL.createObjectURL = () => 'blob:crowd-build';
  URL.revokeObjectURL = () => {};
  globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close() {} });
  const fake = () => ({
    width: 1,
    height: 1,
    getContext: () => null,
    addEventListener() {},
    removeEventListener() {},
    style: {},
    setAttribute() {},
  });
  globalThis.document ??= { createElementNS: fake, createElement: fake };
  globalThis.Image ??= class {
    set src(_) {
      this.width = 1;
      this.height = 1;
      Promise.resolve().then(() => this.onload?.());
    }
  };
  return () => {
    URL.createObjectURL = origCreate;
    URL.revokeObjectURL = origRevoke;
  };
}

function loadGlb(path) {
  return new Promise((resolve, reject) => {
    const buffer = readFileSync(path);
    new GLTFLoader().parse(
      buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength),
      '',
      resolve,
      reject,
    );
  });
}

export async function buildCrowdMeshes() {
  await MeshoptSimplifier.ready;
  const restore = installLoaderShims();
  try {
    const charGltf = await loadGlb(
      join(sourceDir, 'aventurero/Ciudadano_aventurero_rigged.glb'),
    );
    const clip = charGltf.animations.find((entry) => entry.name === 'idle')?.clone();
    if (!clip) throw new Error('Falta la animación idle en el GLB del aventurero');

    let mesh = null;
    charGltf.scene.traverse((object) => {
      if (object.isSkinnedMesh && !mesh) mesh = object;
    });
    if (!mesh) throw new Error('No se encontró SkinnedMesh en el GLB del aventurero');

    const mixer = new THREE.AnimationMixer(charGltf.scene);
    mixer.clipAction(clip).play();
    mixer.update(0.001);
    charGltf.scene.updateMatrixWorld(true);

    let rootNode = mesh;
    while (rootNode.parent && rootNode.parent !== charGltf.scene) rootNode = rootNode.parent;
    const toMetres = new THREE.Matrix4().copy(rootNode.matrixWorld);

    const posAttr = mesh.geometry.attributes.position;
    const uvAttr = mesh.geometry.attributes.uv;
    const idxAttr = mesh.geometry.index;
    const vCount = posAttr.count;

    let rawMaxY = -Infinity;
    for (let i = 0; i < vCount; i += 1) {
      if (posAttr.getY(i) > rawMaxY) rawMaxY = posAttr.getY(i);
    }
    const heightScale = TARGET_HEIGHT / rawMaxY;

    const posedPos = new Float32Array(vCount * 3);
    const uvs = new Float32Array(vCount * 2);
    const vertex = new THREE.Vector3();
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < vCount; i += 1) {
      vertex.fromBufferAttribute(posAttr, i);
      mesh.applyBoneTransform(i, vertex);
      vertex.applyMatrix4(toMetres).multiplyScalar(heightScale);
      posedPos[i * 3] = vertex.x;
      posedPos[i * 3 + 1] = vertex.y;
      posedPos[i * 3 + 2] = vertex.z;
      if (vertex.y < minY) minY = vertex.y;
      if (vertex.y > maxY) maxY = vertex.y;
      uvs[i * 2] = uvAttr.getX(i);
      uvs[i * 2 + 1] = uvAttr.getY(i);
    }
    for (let i = 0; i < vCount; i += 1) posedPos[i * 3 + 1] -= minY;
    const height = maxY - minY;

    // Las articulaciones deben proceder del rig, no de un promedio de vértices en el borde de cada
    // recorte. Ese promedio variaba entre piezas y las separaba al bracear. Los huesos Mixamo dan
    // exactamente el mismo punto de unión a ambos lados de hombros, caderas y cuello.
    const pivotBones = {
      armLeft: 'LeftArm',
      armRight: 'RightArm',
      legLeft: 'LeftUpLeg',
      legRight: 'RightUpLeg',
    };
    const rigPivots = {};
    for (const [piece, boneName] of Object.entries(pivotBones)) {
      const bone = charGltf.scene.getObjectByName(boneName);
      if (!bone) throw new Error(`Falta el hueso ${boneName} para el pivote de ${piece}`);
      const point = bone.getWorldPosition(new THREE.Vector3()).multiplyScalar(heightScale);
      point.y -= minY;
      rigPivots[piece] = [point.x, point.y, point.z].map((value) => Number(value.toFixed(4)));
    }

    // Islas de UV (componentes conexas sobre índices originales) para no interpolar por bordes negros.
    const parent = new Int32Array(vCount);
    for (let i = 0; i < vCount; i += 1) parent[i] = i;
    const find = (x) => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]];
        x = parent[x];
      }
      return x;
    };
    const unite = (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[ra] = rb;
    };
    for (let i = 0; i < idxAttr.count; i += 3) {
      unite(idxAttr.getX(i), idxAttr.getX(i + 1));
      unite(idxAttr.getX(i + 1), idxAttr.getX(i + 2));
    }
    const islandId = new Int32Array(vCount);
    for (let i = 0; i < vCount; i += 1) islandId[i] = find(i);

    const cell = 0.025;
    const grid = new Map();
    const origTriCount = idxAttr.count / 3;
    const origCentPos = new Float32Array(origTriCount * 3);
    const origCentUv = new Float32Array(origTriCount * 2);
    for (let t = 0; t < origTriCount; t += 1) {
      const i0 = idxAttr.getX(t * 3);
      const i1 = idxAttr.getX(t * 3 + 1);
      const i2 = idxAttr.getX(t * 3 + 2);
      const cx = (posedPos[i0 * 3] + posedPos[i1 * 3] + posedPos[i2 * 3]) / 3;
      const cy = (posedPos[i0 * 3 + 1] + posedPos[i1 * 3 + 1] + posedPos[i2 * 3 + 1]) / 3;
      const cz = (posedPos[i0 * 3 + 2] + posedPos[i1 * 3 + 2] + posedPos[i2 * 3 + 2]) / 3;
      origCentPos[t * 3] = cx;
      origCentPos[t * 3 + 1] = cy;
      origCentPos[t * 3 + 2] = cz;
      origCentUv[t * 2] = (uvs[i0 * 2] + uvs[i1 * 2] + uvs[i2 * 2]) / 3;
      origCentUv[t * 2 + 1] = (uvs[i0 * 2 + 1] + uvs[i1 * 2 + 1] + uvs[i2 * 2 + 1]) / 3;
      const gk = `${Math.floor(cx / cell)},${Math.floor(cy / cell)},${Math.floor(cz / cell)}`;
      const bucket = grid.get(gk);
      if (bucket) bucket.push(t);
      else grid.set(gk, [t]);
    }
    const nearestOrigUv = (x, y, z) => {
      const gx = Math.floor(x / cell);
      const gy = Math.floor(y / cell);
      const gz = Math.floor(z / cell);
      let bestT = 0;
      let bestD = Infinity;
      for (let r = 0; r <= 3; r += 1) {
        for (let dx = -r; dx <= r; dx += 1) {
          for (let dy = -r; dy <= r; dy += 1) {
            for (let dz = -r; dz <= r; dz += 1) {
              if (Math.abs(dx) !== r && Math.abs(dy) !== r && Math.abs(dz) !== r) continue;
              const bucket = grid.get(`${gx + dx},${gy + dy},${gz + dz}`);
              if (!bucket) continue;
              for (const t of bucket) {
                const d =
                  (origCentPos[t * 3] - x) ** 2 +
                  (origCentPos[t * 3 + 1] - y) ** 2 +
                  (origCentPos[t * 3 + 2] - z) ** 2;
                if (d < bestD) {
                  bestD = d;
                  bestT = t;
                }
              }
            }
          }
        }
        if (bestD < Infinity) break;
      }
      return [origCentUv[bestT * 2], origCentUv[bestT * 2 + 1]];
    };

    const posMap = new Map();
    const origToWeld = new Uint32Array(vCount);
    const weldPosArr = [];
    const weldUvByIsland = [];
    for (let i = 0; i < vCount; i += 1) {
      const x = posedPos[i * 3];
      const y = posedPos[i * 3 + 1];
      const z = posedPos[i * 3 + 2];
      const key = `${Math.round(x * 2000)},${Math.round(y * 2000)},${Math.round(z * 2000)}`;
      let wi = posMap.get(key);
      if (wi === undefined) {
        wi = weldPosArr.length / 3;
        posMap.set(key, wi);
        weldPosArr.push(x, y, z);
        weldUvByIsland.push(new Map());
      }
      origToWeld[i] = wi;
      const isl = islandId[i];
      if (!weldUvByIsland[wi].has(isl)) {
        weldUvByIsland[wi].set(isl, [uvs[i * 2], uvs[i * 2 + 1]]);
      }
    }
    const weldPos = new Float32Array(weldPosArr);
    const weldIdxList = [];
    for (let i = 0; i < idxAttr.count; i += 3) {
      const a = origToWeld[idxAttr.getX(i)];
      const b = origToWeld[idxAttr.getX(i + 1)];
      const c = origToWeld[idxAttr.getX(i + 2)];
      if (a !== b && b !== c && a !== c) weldIdxList.push(a, b, c);
    }
    const [simpIdx] = MeshoptSimplifier.simplify(
      new Uint32Array(weldIdxList),
      weldPos,
      3,
      TARGET_TRIS * 3,
      0.015,
      [],
    );

    const weldNorm = new Float32Array(weldPos.length);
    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const ab = new THREE.Vector3();
    const ac = new THREE.Vector3();
    const fn = new THREE.Vector3();
    for (let i = 0; i < simpIdx.length; i += 3) {
      const i0 = simpIdx[i];
      const i1 = simpIdx[i + 1];
      const i2 = simpIdx[i + 2];
      va.set(weldPos[i0 * 3], weldPos[i0 * 3 + 1], weldPos[i0 * 3 + 2]);
      vb.set(weldPos[i1 * 3], weldPos[i1 * 3 + 1], weldPos[i1 * 3 + 2]);
      vc.set(weldPos[i2 * 3], weldPos[i2 * 3 + 1], weldPos[i2 * 3 + 2]);
      ab.subVectors(vb, va);
      ac.subVectors(vc, va);
      fn.crossVectors(ab, ac);
      for (const k of [i0, i1, i2]) {
        weldNorm[k * 3] += fn.x;
        weldNorm[k * 3 + 1] += fn.y;
        weldNorm[k * 3 + 2] += fn.z;
      }
    }
    for (let i = 0; i < weldNorm.length; i += 3) {
      const len = Math.hypot(weldNorm[i], weldNorm[i + 1], weldNorm[i + 2]) || 1;
      weldNorm[i] /= len;
      weldNorm[i + 1] /= len;
      weldNorm[i + 2] /= len;
    }

    const bestUvs = (a, b, c, cx, cy, cz) => {
      const ma = weldUvByIsland[a];
      const mb = weldUvByIsland[b];
      const mc = weldUvByIsland[c];
      for (const [isl, ua] of ma) {
        const ub = mb.get(isl);
        const uc = mc.get(isl);
        if (ub && uc) {
          const edge = Math.max(
            Math.hypot(ua[0] - ub[0], ua[1] - ub[1]),
            Math.hypot(ub[0] - uc[0], ub[1] - uc[1]),
            Math.hypot(uc[0] - ua[0], uc[1] - ua[1]),
          );
          if (edge < 0.08) return [ua, ub, uc];
        }
      }
      const fallback = nearestOrigUv(cx, cy, cz);
      return [fallback, fallback, fallback];
    };

    const pieceOf = (x, y) => {
      if (y > 0.88 * height) return 'head';
      if (y > 0.3 * height && y <= 0.88 * height && Math.abs(x) > 0.16) {
        return x > 0 ? 'armLeft' : 'armRight';
      }
      if (y > 0.5 * height) return 'torso';
      return x > 0 ? 'legLeft' : 'legRight';
    };

    const pMap = Object.fromEntries(PIECES.map((n) => [n, new Map()]));
    const pPos = Object.fromEntries(PIECES.map((n) => [n, []]));
    const pNorm = Object.fromEntries(PIECES.map((n) => [n, []]));
    const pUv = Object.fromEntries(PIECES.map((n) => [n, []]));
    const pIdx = Object.fromEntries(PIECES.map((n) => [n, []]));

    for (let i = 0; i < simpIdx.length; i += 3) {
      const a = simpIdx[i];
      const b = simpIdx[i + 1];
      const c = simpIdx[i + 2];
      const cx = (weldPos[a * 3] + weldPos[b * 3] + weldPos[c * 3]) / 3;
      const cy = (weldPos[a * 3 + 1] + weldPos[b * 3 + 1] + weldPos[c * 3 + 1]) / 3;
      const cz = (weldPos[a * 3 + 2] + weldPos[b * 3 + 2] + weldPos[c * 3 + 2]) / 3;
      const piece = pieceOf(cx, cy);
      const [ua, ub, uc] = bestUvs(a, b, c, cx, cy, cz);
      const map = pMap[piece];
      for (const [wi, uv] of [
        [a, ua],
        [b, ub],
        [c, uc],
      ]) {
        const key = `${wi}|${Math.round(uv[0] * 4096)}|${Math.round(uv[1] * 4096)}`;
        let li = map.get(key);
        if (li === undefined) {
          li = map.size;
          map.set(key, li);
          pPos[piece].push(weldPos[wi * 3], weldPos[wi * 3 + 1], weldPos[wi * 3 + 2]);
          pNorm[piece].push(weldNorm[wi * 3], weldNorm[wi * 3 + 1], weldNorm[wi * 3 + 2]);
          pUv[piece].push(uv[0], uv[1]);
        }
        pIdx[piece].push(li);
      }
    }

    const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
    const pieceStats = {};
    let totalVerts = 0;
    let totalTris = 0;
    for (const name of PIECES) {
      const lPos = new Float32Array(pPos[name]);
      const lNorm = new Float32Array(pNorm[name]);
      const lUv = new Float32Array(pUv[name]);
      const lIdx = new Uint16Array(pIdx[name]);
      const doc = new Document();
      const buffer = doc.createBuffer();
      const mat = doc
        .createMaterial('character')
        .setMetallicFactor(0)
        .setRoughnessFactor(0.84)
        .setDoubleSided(false);
      const prim = doc
        .createPrimitive()
        .setMaterial(mat)
        .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(lPos).setBuffer(buffer))
        .setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(lNorm).setBuffer(buffer))
        .setAttribute('TEXCOORD_0', doc.createAccessor().setType('VEC2').setArray(lUv).setBuffer(buffer))
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(lIdx).setBuffer(buffer));
      doc.createScene('scene').addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
      await io.write(join(targetDir, `crowd-${name}.glb`), doc);

      const nVerts = lPos.length / 3;
      let top = -Infinity;
      let bottom = Infinity;
      for (let i = 0; i < nVerts; i += 1) {
        const y = lPos[i * 3 + 1];
        if (y > top) top = y;
        if (y < bottom) bottom = y;
      }
      const mode = name === 'head' ? 'bottom' : name === 'torso' ? 'center' : 'top';
      const edge =
        mode === 'center' ? null : mode === 'bottom' ? bottom + (top - bottom) * 0.06 : top - (top - bottom) * 0.06;
      let px = 0;
      let py = 0;
      let pz = 0;
      let cnt = 0;
      for (let i = 0; i < nVerts; i += 1) {
        const y = lPos[i * 3 + 1];
        if (edge === null || (mode === 'bottom' ? y <= edge : y >= edge)) {
          px += lPos[i * 3];
          py += y;
          pz += lPos[i * 3 + 2];
          cnt += 1;
        }
      }
      pieceStats[name] = {
        triangles: lIdx.length / 3,
        vertices: nVerts,
        pivot:
          rigPivots[name] ??
          [px / cnt, py / cnt, pz / cnt].map((value) => Number(value.toFixed(4))),
      };
      totalVerts += nVerts;
      totalTris += lIdx.length / 3;
    }

    const statsPath = join(targetDir, 'crowd-stats.json');
    const existing = JSON.parse(readFileSync(statsPath, 'utf8'));
    existing.source = 'aventurero/Ciudadano_aventurero_rigged.glb';
    existing.sourceTriangles = 78190;
    existing.triangles = totalTris;
    existing.vertices = totalVerts;
    delete existing.degenerate;
    delete existing.regions;
    existing.pieces = pieceStats;
    writeFileSync(statsPath, `${JSON.stringify(existing, null, 2)}\n`);
    console.log(`Multitud hermética generada: ${totalTris} triángulos, ${totalVerts} vértices.`);
  } finally {
    restore();
  }
}

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  await buildCrowdMeshes();
}
