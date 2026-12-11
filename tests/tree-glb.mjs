/**
 * Valida el GLB de los árboles (`src/assets/decorativos/trees/tree.glb`).
 *
 * El exportador (`scripts/build-tree-glb.py`) declara el accessor de índices como `uint16` o
 * `uint32` según el número de vértices, pero durante un tiempo empaquetó siempre `uint32`. En
 * LOD0 (35.734 vértices → accessor `uint16`) el GPU leía los datos con el ancho equivocado y
 * media malla quedaba degenerada: las hojas se veían como radios estirados, «hojas de palmera».
 *
 * Estas comprobaciones se hacen sobre el binario real, sin Three.js, para que un GLB mal
 * empaquetado rompa la CI en lugar de descubrirse mirando la pantalla.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import console from 'node:console';

const GLB_PATH = resolve('src/assets/decorativos/trees/tree.glb');

/** Lee un GLB y devuelve su JSON y su buffer binario. */
function readGlb(path) {
  const data = readFileSync(path);
  assert.equal(data.readUInt32LE(0), 0x46546c67, 'el archivo no es un GLB (magic glTF)');
  let offset = 12;
  let json = null;
  let binary = null;
  while (offset < data.length) {
    const length = data.readUInt32LE(offset);
    const type = data.readUInt32LE(offset + 4);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) binary = chunk;
    offset += 8 + length + ((4 - (length % 4)) % 4);
  }
  assert.ok(json, 'el GLB no tiene chunk JSON');
  assert.ok(binary, 'el GLB no tiene chunk BIN');
  return { json, binary };
}

const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const READERS = {
  5120: [(view, i) => view.getInt8(i), 1],
  5121: [(view, i) => view.getUint8(i), 1],
  5122: [(view, i) => view.getInt16(i, true), 2],
  5123: [(view, i) => view.getUint16(i, true), 2],
  5125: [(view, i) => view.getUint32(i, true), 4],
  5126: [(view, i) => view.getFloat32(i, true), 4],
};

/** Extrae un accessor como array de tuplas. */
function accessor(glb, index) {
  const meta = glb.json.accessors[index];
  const view = glb.json.bufferViews[meta.bufferView];
  // DataView sobre el binario completo: se indexa con los offsets absolutos del accessor.
  const data = new DataView(
    glb.binary.buffer,
    glb.binary.byteOffset,
    glb.binary.byteLength,
  );
  const [read, size] = READERS[meta.componentType];
  const components = COMPONENTS[meta.type];
  const start = (view.byteOffset ?? 0) + (meta.byteOffset ?? 0);
  const stride = view.byteStride ?? components * size;
  const end = start + (meta.count - 1) * stride + components * size;
  assert.ok(
    end <= glb.binary.length,
    `el accessor ${index} se sale del buffer (${end} > ${glb.binary.length})`,
  );
  const out = [];
  for (let item = 0; item < meta.count; item += 1) {
    const base = start + item * stride;
    const values = [];
    for (let c = 0; c < components; c += 1) values.push(read(data, base + c * size));
    out.push(components === 1 ? values[0] : values);
  }
  return out;
}

const glb = readGlb(GLB_PATH);
assert.ok(glb.json.meshes.length >= 1, 'el GLB no tiene mallas');

const materials = glb.json.materials.map((material) => material.name ?? '');
let triangleCount = 0;

for (const mesh of glb.json.meshes) {
  for (const [primitiveIndex, primitive] of mesh.primitives.entries()) {
    const label = `${mesh.name} prim${primitiveIndex}`;
    const positions = accessor(glb, primitive.attributes.POSITION);
    const indices = accessor(glb, primitive.indices);
    const material = materials[primitive.material] ?? '';
    const isLeaf = /leaf/i.test(material);

    assert.equal(indices.length % 3, 0, `${label}: los índices no forman triángulos`);
    triangleCount += indices.length / 3;

    let degenerate = 0;
    const aspects = [];
    for (let t = 0; t < indices.length; t += 3) {
      const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
      assert.ok(
        a < positions.length && b < positions.length && c < positions.length,
        `${label}: índice fuera de rango (${a},${b},${c} de ${positions.length})`,
      );
      if (a === b || b === c || a === c) {
        degenerate += 1;
        continue;
      }
      const pa = positions[a];
      const pb = positions[b];
      const pc = positions[c];
      const edge = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      const edges = [edge(pa, pb), edge(pb, pc), edge(pc, pa)].sort((x, y) => x - y);
      if (edges[0] < 1e-9) {
        degenerate += 1;
        continue;
      }
      aspects.push(edges[2] / edges[0]);
    }

    assert.equal(
      degenerate,
      0,
      `${label}: ${degenerate} triángulos degenerados (accessor de índices mal empaquetado)`,
    );

    if (isLeaf) {
      aspects.sort((x, y) => x - y);
      const p90 = aspects[Math.floor(aspects.length * 0.9)];
      // Las tarjetas de hoja son cuadradas: si el aspecto medio se dispara, los índices no
      // están alineados con los vértices (triángulos basura con forma de radios).
      assert.ok(
        p90 < 5,
        `${label}: aspecto de hoja p90 = ${p90.toFixed(2)} (se esperaba < 5)`,
      );
    }
  }
}

assert.ok(triangleCount > 20000, `el GLB tiene muy pocos triángulos (${triangleCount})`);

console.log(
  `Tree GLB OK: ${triangleCount} triángulos, ${glb.json.meshes.length} niveles de detalle sin degenerados.`,
);
process.exit(0);
