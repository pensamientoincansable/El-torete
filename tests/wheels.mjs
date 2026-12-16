import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import * as THREE from 'three';

/**
 * Prueba en Node (sin navegador) para el montaje y giro de ruedas en los 6 GLB de vehículos:
 *  - Número de ruedas y ejes directrices (4/2 en coches, 2/0 en `avispa-125`).
 *  - Conservación exacta de triángulos y caja envolvente en reposo.
 *  - Radios físicos realistas y ausencia de bamboleo vertical al rodar.
 *  - Sentido correcto de rodadura (avance hacia -Z) y dirección (giro derecho hacia +X).
 *  - Independencia entre instancias clonadas y `sharedGeometry === true`.
 */
globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = {
  createElementNS: () => ({ getContext: () => null, style: {}, setAttribute: () => {} }),
};
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close: () => {} });
globalThis.Image = class {
  set src(_value) {
    Promise.resolve().then(() => {
      this.width = 1;
      this.height = 1;
      this.onload?.();
    });
  }
};
if (!globalThis.URL.createObjectURL) {
  globalThis.URL.createObjectURL = () => 'blob:mock';
  globalThis.URL.revokeObjectURL = () => {};
}

const outDir = resolve('.cache/test-wheels');
mkdirSync(outDir, { recursive: true });

await build({
  entryPoints: [
    'src/entities/vehicle-model-cache.ts',
    'src/entities/vehicle-wheels.ts',
    'src/data/vehicles.ts',
  ],
  outdir: outDir,
  outbase: 'src',
  bundle: true,
  format: 'esm',
  platform: 'node',
  external: ['three'],
  plugins: [
    {
      name: 'stub-assets',
      setup(pluginBuild) {
        pluginBuild.onResolve({ filter: /\.(png|jpe?g|webp|glb)$/i }, (args) => ({
          path: args.path,
          namespace: 'stub',
        }));
        pluginBuild.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({
          contents: 'export default "";',
          loader: 'js',
        }));
      },
    },
  ],
});

const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { normalizeVehicleTemplate, instantiateVehicleModel } = await import(
  pathToFileURL(resolve(outDir, 'entities/vehicle-model-cache.js')).href
);
const { updateWheelRig } = await import(
  pathToFileURL(resolve(outDir, 'entities/vehicle-wheels.js')).href
);
const { VEHICLES } = await import(pathToFileURL(resolve(outDir, 'data/vehicles.js')).href);

function countTriangles(root) {
  let total = 0;
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const { index, attributes } = object.geometry;
    total += index ? index.count / 3 : attributes.position.count / 3;
  });
  return total;
}

function exactBounds(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const pos = object.geometry.attributes.position;
    const idx = object.geometry.index;
    const count = idx ? idx.count : pos.count;
    for (let i = 0; i < count; i += 1) {
      v.fromBufferAttribute(pos, idx ? idx.getX(i) : i).applyMatrix4(object.matrixWorld);
      box.expandByPoint(v);
    }
  });
  return box;
}

function collectGeometries(root) {
  const list = [];
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) list.push(object.geometry);
  });
  return list;
}

const loader = new GLTFLoader();

try {
  for (const definition of VEHICLES) {
    assert.ok(definition.modelUrl, `${definition.id} must define modelUrl`);
    const bytes = readFileSync(resolve('public', definition.modelUrl));
    const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    const gltf = await new Promise((resolveGltf, rejectGltf) =>
      loader.parse(arrayBuffer, '', resolveGltf, rejectGltf),
    );

    const yaw = definition.modelYaw ?? Math.PI;
    const reference = normalizeVehicleTemplate(gltf.scene.clone(true), yaw, '');
    const trisBefore = countTriangles(reference);
    const boxBefore = exactBounds(reference);

    const template = normalizeVehicleTemplate(gltf.scene, yaw, definition.modelUrl);
    const trisAfter = countTriangles(template);
    const boxAfter = exactBounds(template);
    assert.equal(trisAfter, trisBefore, `${definition.id}: triangle count changed`);
    assert.ok(
      boxBefore.min.distanceTo(boxAfter.min) < 1e-4 &&
        boxBefore.max.distanceTo(boxAfter.max) < 1e-4,
      `${definition.id}: rest bounding box drifted after wheel rigging`,
    );

    const instanceA = instantiateVehicleModel(template, definition);
    const instanceB = instantiateVehicleModel(template, definition);
    const expectedWheels = definition.id === 'avispa-125' ? 2 : 4;
    const expectedFront = definition.id === 'avispa-125' ? 0 : 2;
    assert.equal(instanceA.wheels.length, expectedWheels, `${definition.id}: wheel count`);
    assert.equal(
      instanceA.wheels.filter((w) => w.front).length,
      expectedFront,
      `${definition.id}: front wheel count`,
    );

    // Geometrías compartidas y marcadas para no destruirse en `dispose()`.
    const geosA = collectGeometries(instanceA.model);
    const geosB = collectGeometries(instanceB.model);
    assert.equal(geosA.length, geosB.length, `${definition.id}: geometry list length`);
    for (let i = 0; i < geosA.length; i += 1) {
      assert.equal(geosA[i], geosB[i], `${definition.id}: geometry ${i} must be shared`);
    }
    instanceA.model.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        assert.equal(
          object.userData.sharedGeometry,
          true,
          `${definition.id}: mesh ${object.name} missing sharedGeometry flag`,
        );
      }
    });

    // Independencia de pivotes y comprobación de radios y bamboleo vertical.
    for (let i = 0; i < instanceA.wheels.length; i += 1) {
      const wheelA = instanceA.wheels[i];
      const wheelB = instanceB.wheels[i];
      assert.notEqual(wheelA.pivot, wheelB.pivot, `${definition.id}: shared pivot`);
      assert.notEqual(wheelA.spinner, wheelB.spinner, `${definition.id}: shared spinner`);
      assert.ok(
        wheelA.radius >= 0.2 && wheelA.radius <= 0.48,
        `${definition.id}: unexpected wheel radius ${wheelA.radius}`,
      );
      assert.ok(countTriangles(wheelA.spinner) >= 1000, `${definition.id}: wheel spinner empty`);

      let minY = Infinity;
      let maxY = -Infinity;
      for (let step = 0; step < 8; step += 1) {
        wheelA.spinner.rotation.x = -(step * Math.PI) / 4;
        const y = exactBounds(wheelA.spinner).min.y;
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y);
      }
      assert.ok(
        maxY - minY < 0.025,
        `${definition.id} ${wheelA.pivot.name}: excessive spin wobble ${(maxY - minY).toFixed(4)}m`,
      );
      wheelA.spinner.rotation.x = 0;
    }

    // Sentido de rodadura y dirección (y conservación de la instancia B).
    const beforeQuats = instanceA.wheels.map((w) => w.pivot.quaternion.clone());
    updateWheelRig(instanceA.wheels, 0.25, -0.35);
    instanceA.wheels.forEach((wheel, index) => {
      assert.ok(
        Math.abs(wheel.spinner.rotation.x + 0.25 / wheel.radius) < 1e-6,
        `${definition.id}: spin angle mismatch`,
      );
      assert.ok(
        Math.abs(instanceB.wheels[index].spinner.rotation.x) < 1e-9,
        `${definition.id}: B mutated`,
      );
      if (wheel.front) {
        const heading = new THREE.Vector3(0, 0, -1).applyEuler(wheel.pivot.rotation);
        assert.ok(heading.x > 0.3, `${definition.id}: negative steerAngle must turn right (+X)`);
      } else {
        assert.ok(
          wheel.pivot.quaternion.angleTo(beforeQuats[index]) < 1e-6,
          `${definition.id}: non-steerable wheel pivot rotated`,
        );
      }
    });

    // Sin materiales con `transmission` (evita la doble pasada HalfFloat de Three.js por fotograma).
    let meshCount = 0;
    template.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      meshCount += 1;
      for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
        if (mat instanceof THREE.MeshPhysicalMaterial) {
          assert.equal(mat.transmission, 0, `${definition.id}: unexpected transmission > 0`);
        }
      }
    });
    if (definition.id === 'rayo-gt') {
      assert.ok(meshCount <= 60, `rayo-gt: expected merged static meshes <= 60, got ${meshCount}`);
    }

    if (definition.id === 'madrid-1500' || definition.id === 'rayo-gt') {
      const caliperTris = instanceA.wheels.reduce(
        (sum, w) => sum + (countTriangles(w.pivot) - countTriangles(w.spinner)),
        0,
      );
      assert.ok(caliperTris > 0, `${definition.id}: expected brake calipers on pivot`);
    }

    console.log(
      `wheels OK: ${definition.id} (${instanceA.wheels.length} wheels, ${expectedFront} steer, ${trisAfter} tris)`,
    );
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
