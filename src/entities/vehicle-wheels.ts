import * as THREE from 'three';
import type { WheelRig } from './vehicle-model';

type CornerKey = 'FL' | 'FR' | 'RL' | 'RR';

interface WheelPivotMeta {
  radius: number;
  front: boolean;
  restYaw: number;
}

interface WheelAssembly {
  pivot: THREE.Group;
  spinner: THREE.Group;
}

interface CylinderWheelSpec {
  id: string;
  center: readonly [number, number, number];
  /** Radio físico aproximado en coordenadas unitarias (longitud total = 1). */
  radius: number;
  /** Radio del cilindro de extracción en coordenadas unitarias. */
  cutRadius: number;
  /** Distancia lateral mínima |X| para separar la rueda del paso de rueda/freno interior. */
  minAbsX: number;
  /** Signo lateral (-1 izquierda, +1 derecha). */
  side: -1 | 1;
  front: boolean;
}

interface CoaxialWheelSpec {
  id: string;
  center: THREE.Vector3;
  axis: THREE.Vector3;
  radius: number;
  maxAxial: number;
  maxRadius: number;
}

/**
 * Cilindros de extracción en espacio normalizado (longitud = 1, suelo en Y = 0, frente hacia -Z)
 * para `personal-car.glb`, cuyas ruedas y carrocería vienen en una sola malla.
 */
const PERSONAL_CAR_WHEELS: readonly CylinderWheelSpec[] = [
  {
    id: 'FL',
    center: [-0.2035, 0.0851, -0.2698],
    radius: 0.0851,
    cutRadius: 0.0868,
    minAbsX: 0.173,
    side: -1,
    front: true,
  },
  {
    id: 'FR',
    center: [0.2035, 0.0851, -0.2698],
    radius: 0.0851,
    cutRadius: 0.0868,
    minAbsX: 0.173,
    side: 1,
    front: true,
  },
  {
    id: 'RL',
    center: [-0.2035, 0.0905, 0.3267],
    radius: 0.089,
    cutRadius: 0.0905,
    minAbsX: 0.173,
    side: -1,
    front: false,
  },
  {
    id: 'RR',
    center: [0.2035, 0.0905, 0.3267],
    radius: 0.089,
    cutRadius: 0.0905,
    minAbsX: 0.173,
    side: 1,
    front: false,
  },
];

/**
 * Ejes reales en espacio normalizado de las dos ruedas de `vespa.glb`.
 * La horquilla, el guardabarros y el manillar vienen girados en pose de reposo (~27° a la
 * izquierda y ~11,6° de caída); el eje delantero se alinea con el buje real para rodar sin
 * bamboleo y no se tuerce (`front: false`) para no atravesar el guardabarros fijo.
 */
const VESPA_AXLES: readonly CoaxialWheelSpec[] = [
  {
    id: 'F',
    center: new THREE.Vector3(-0.02224, 0.12524, -0.37306),
    axis: new THREE.Vector3(0.87204, 0.20131, -0.44611).normalize(),
    radius: 0.132,
    maxAxial: 0.046,
    maxRadius: 0.136,
  },
  {
    id: 'R',
    center: new THREE.Vector3(-0.01156, 0.12549, 0.31706),
    axis: new THREE.Vector3(1, 0, 0),
    radius: 0.132,
    maxAxial: 0.046,
    maxRadius: 0.136,
  },
];

const CORNERS: readonly CornerKey[] = ['FL', 'FR', 'RL', 'RR'];

function primaryMaterialName(mesh: THREE.Mesh): string {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  return mat?.name ?? '';
}

function ancestorNamePath(object: THREE.Object3D): string {
  const names: string[] = [];
  let cursor: THREE.Object3D | null = object;
  while (cursor) {
    if (cursor.name) names.push(cursor.name);
    cursor = cursor.parent;
  }
  return names.join(' ');
}

function cornerOf(x: number, z: number): CornerKey {
  if (z < 0) return x < 0 ? 'FL' : 'FR';
  return x < 0 ? 'RL' : 'RR';
}

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((child) => {
    if (child instanceof THREE.Mesh) meshes.push(child);
  });
  return meshes;
}

function meshWorldBox(mesh: THREE.Mesh): THREE.Box3 {
  mesh.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const position = mesh.geometry.getAttribute('position');
  if (!position) return box;
  const index = mesh.geometry.getIndex();
  const count = index ? index.count : position.count;
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i += 1) {
    v.fromBufferAttribute(position, index ? index.getX(i) : i).applyMatrix4(mesh.matrixWorld);
    box.expandByPoint(v);
  }
  return box;
}

function createWheelAssembly(
  wrapper: THREE.Group,
  id: string,
  center: THREE.Vector3,
  radius: number,
  front: boolean,
  restYaw = 0,
): WheelAssembly {
  const pivot = new THREE.Group();
  pivot.name = `wheel_pivot_${id}`;
  pivot.position.copy(center);
  pivot.rotation.y = restYaw;
  pivot.userData.wheelPivot = {
    radius: Math.max(0.02, radius),
    front,
    restYaw,
  } satisfies WheelPivotMeta;

  const spinner = new THREE.Group();
  spinner.name = `wheel_spinner_${id}`;
  spinner.userData.wheelSpinner = true;
  pivot.add(spinner);
  wrapper.add(pivot);
  pivot.updateMatrixWorld(true);
  return { pivot, spinner };
}

/**
 * Calcula `boundingBox` y `boundingSphere` usando únicamente los vértices referenciados por
 * `indices` (en Three.js `computeBoundingBox()` recorre todo el atributo `position` aunque esté
 * compartido entre varias sub-mallas).
 */
function setIndexedBounds(geometry: THREE.BufferGeometry, indices: readonly number[]): void {
  const position = geometry.getAttribute('position');
  const box = new THREE.Box3();
  const sphere = new THREE.Sphere();
  if (position && indices.length > 0) {
    const v = new THREE.Vector3();
    for (let i = 0; i < indices.length; i += 1) {
      v.fromBufferAttribute(position, indices[i]);
      box.expandByPoint(v);
    }
    box.getCenter(sphere.center);
    let maxDistSq = 0;
    for (let i = 0; i < indices.length; i += 1) {
      v.fromBufferAttribute(position, indices[i]);
      const distSq = sphere.center.distanceToSquared(v);
      if (distSq > maxDistSq) maxDistSq = distSq;
    }
    sphere.radius = Math.sqrt(maxDistSq);
  }
  geometry.boundingBox = box;
  geometry.boundingSphere = sphere;
}

/**
 * Crea una sub-geometría que comparte todos los atributos de vértice del original y solo
 * sustituye el búfer de índices (sin duplicar posiciones, normales ni UVs en GPU).
 */
function cloneGeometryWithIndex(
  source: THREE.BufferGeometry,
  indices: number[],
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, attribute);
  }
  if (Object.keys(source.morphAttributes).length > 0) {
    geometry.morphAttributes = source.morphAttributes;
  }
  let maxIndex = 0;
  for (let i = 0; i < indices.length; i += 1) {
    if (indices[i] > maxIndex) maxIndex = indices[i];
  }
  const array = maxIndex > 65535 ? new Uint32Array(indices) : new Uint16Array(indices);
  geometry.setIndex(new THREE.BufferAttribute(array, 1));
  setIndexedBounds(geometry, indices);
  return geometry;
}

function buildSubMesh(
  source: THREE.Mesh,
  worldMatrix: THREE.Matrix4,
  indices: number[],
  suffix: string,
): THREE.Mesh {
  const sub = new THREE.Mesh(cloneGeometryWithIndex(source.geometry, indices), source.material);
  sub.name = `${source.name}_${suffix}`;
  sub.castShadow = source.castShadow;
  sub.receiveShadow = source.receiveShadow;
  sub.frustumCulled = true;
  sub.applyMatrix4(worldMatrix);
  return sub;
}

function splitIndexedMesh(
  mesh: THREE.Mesh,
  bucketCount: number,
  classify: (mx: number, my: number, mz: number) => number,
): number[][] | null {
  const index = mesh.geometry.getIndex();
  const position = mesh.geometry.getAttribute('position');
  if (!index || !position) return null;

  mesh.updateMatrixWorld(true);
  const worldMatrix = mesh.matrixWorld;
  const vertexCount = position.count;
  const wx = new Float32Array(vertexCount);
  const wy = new Float32Array(vertexCount);
  const wz = new Float32Array(vertexCount);
  const v = new THREE.Vector3();
  for (let i = 0; i < vertexCount; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(worldMatrix);
    wx[i] = v.x;
    wy[i] = v.y;
    wz[i] = v.z;
  }

  const buckets: number[][] = Array.from({ length: bucketCount }, () => []);
  const indexArray = index.array;
  const triCount = Math.floor(indexArray.length / 3);
  for (let t = 0; t < triCount; t += 1) {
    const a = indexArray[t * 3];
    const b = indexArray[t * 3 + 1];
    const c = indexArray[t * 3 + 2];
    const bucket = classify(
      (wx[a] + wx[b] + wx[c]) / 3,
      (wy[a] + wy[b] + wy[c]) / 3,
      (wz[a] + wz[b] + wz[c]) / 3,
    );
    buckets[bucket].push(a, b, c);
  }
  return buckets;
}

function rigHotrod(wrapper: THREE.Group): void {
  const pattern = /hotrod_(front|rear)_wheel_([LR])/i;
  for (const mesh of collectMeshes(wrapper)) {
    const match = pattern.exec(ancestorNamePath(mesh));
    if (!match) continue;
    const front = match[1].toLowerCase() === 'front';
    const side = match[2].toUpperCase();
    const box = meshWorldBox(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(size.y, size.z) * 0.5;
    const assembly = createWheelAssembly(
      wrapper,
      `${front ? 'F' : 'R'}${side}`,
      center,
      radius,
      front,
    );
    assembly.spinner.attach(mesh);
  }
}

function rigRayoGt(wrapper: THREE.Group): void {
  const meshes = collectMeshes(wrapper);
  const tires = new Map<CornerKey, THREE.Box3>();
  const spinMeshes: Array<{ mesh: THREE.Mesh; corner: CornerKey }> = [];
  const steerMeshes: Array<{ mesh: THREE.Mesh; corner: CornerKey }> = [];

  for (const mesh of meshes) {
    const mat = primaryMaterialName(mesh);
    if (!/^(zMI_Tyre|zMI_Brake|zgM_Rim)/i.test(mat)) continue;
    const box = meshWorldBox(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const corner = cornerOf(center.x, center.z);
    if (/^zMI_Tyre/i.test(mat)) {
      tires.set(corner, box);
      spinMeshes.push({ mesh, corner });
    } else if (/^zMI_Brake/i.test(mat) && /caliper/i.test(ancestorNamePath(mesh))) {
      steerMeshes.push({ mesh, corner });
    } else {
      spinMeshes.push({ mesh, corner });
    }
  }

  const assemblies = new Map<CornerKey, WheelAssembly>();
  for (const corner of CORNERS) {
    const tireBox = tires.get(corner);
    if (!tireBox) continue;
    const center = tireBox.getCenter(new THREE.Vector3());
    const size = tireBox.getSize(new THREE.Vector3());
    assemblies.set(
      corner,
      createWheelAssembly(
        wrapper,
        corner,
        center,
        Math.max(size.y, size.z) * 0.5,
        corner.startsWith('F'),
      ),
    );
  }
  for (const { mesh, corner } of spinMeshes) assemblies.get(corner)?.spinner.attach(mesh);
  for (const { mesh, corner } of steerMeshes) assemblies.get(corner)?.pivot.attach(mesh);
}

function rigFenixCobra(wrapper: THREE.Group): void {
  const meshes = collectMeshes(wrapper);
  const tireBoxes = new Map<CornerKey, THREE.Box3>();
  const spinMeshes: Array<{ mesh: THREE.Mesh; corner: CornerKey }> = [];

  for (const mesh of meshes) {
    const mat = primaryMaterialName(mesh);
    if (mat !== 'Pneu' && mat !== 'Pneu2') continue;
    const box = meshWorldBox(mesh);
    const center = box.getCenter(new THREE.Vector3());
    const corner = cornerOf(center.x, center.z);
    const existing = tireBoxes.get(corner);
    if (existing) existing.union(box);
    else tireBoxes.set(corner, box);
    spinMeshes.push({ mesh, corner });
  }

  const assemblies = new Map<CornerKey, WheelAssembly>();
  const centers = new Map<CornerKey, THREE.Vector3>();
  for (const corner of CORNERS) {
    const box = tireBoxes.get(corner);
    if (!box) continue;
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    centers.set(corner, center);
    assemblies.set(
      corner,
      createWheelAssembly(
        wrapper,
        corner,
        center,
        Math.max(size.y, size.z) * 0.5,
        corner.startsWith('F'),
      ),
    );
  }

  // Las 4 llantas cromadas con palomilla central son mallas `Chrome` compactas concéntricas a cada goma.
  for (const mesh of meshes) {
    if (primaryMaterialName(mesh) !== 'Chrome') continue;
    const box = meshWorldBox(mesh);
    const size = box.getSize(new THREE.Vector3());
    if (Math.max(size.y, size.z) > 0.15 || size.x > 0.15) continue;
    const center = box.getCenter(new THREE.Vector3());
    for (const [corner, tireCenter] of centers) {
      if (
        Math.sign(center.x) === Math.sign(tireCenter.x) &&
        Math.hypot(center.y - tireCenter.y, center.z - tireCenter.z) < 0.025
      ) {
        spinMeshes.push({ mesh, corner });
        break;
      }
    }
  }

  for (const { mesh, corner } of spinMeshes) assemblies.get(corner)?.spinner.attach(mesh);
}

function rigGolfMk2(wrapper: THREE.Group): void {
  const meshes = collectMeshes(wrapper);
  const splitTargets: Array<{ mesh: THREE.Mesh; role: 'tire' | 'spin' | 'steer' }> = [];
  for (const mesh of meshes) {
    const tag = `${ancestorNamePath(mesh)} ${primaryMaterialName(mesh)}`;
    if (/M_Tire_High/i.test(tag)) splitTargets.push({ mesh, role: 'tire' });
    else if (/M_Rim_High|M_BrakeDisc_High/i.test(tag)) splitTargets.push({ mesh, role: 'spin' });
    else if (/M_Caliper_High/i.test(tag)) splitTargets.push({ mesh, role: 'steer' });
  }
  const tireEntry = splitTargets.find((entry) => entry.role === 'tire');
  if (!tireEntry) return;

  const tireBuckets = splitIndexedMesh(tireEntry.mesh, 4, (mx, _my, mz) =>
    CORNERS.indexOf(cornerOf(mx, mz)),
  );
  if (!tireBuckets) return;

  const tireWorld = tireEntry.mesh.matrixWorld.clone();
  const assemblies = new Map<CornerKey, WheelAssembly>();
  CORNERS.forEach((corner, index) => {
    const indices = tireBuckets[index];
    if (indices.length === 0) return;
    const sub = buildSubMesh(tireEntry.mesh, tireWorld, indices, corner);
    wrapper.add(sub);
    const box = meshWorldBox(sub);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const assembly = createWheelAssembly(
      wrapper,
      corner,
      center,
      Math.max(size.y, size.z) * 0.5,
      corner.startsWith('F'),
    );
    assembly.spinner.attach(sub);
    assemblies.set(corner, assembly);
  });
  tireEntry.mesh.removeFromParent();

  for (const { mesh, role } of splitTargets) {
    if (role === 'tire') continue;
    const buckets = splitIndexedMesh(mesh, 4, (mx, _my, mz) => CORNERS.indexOf(cornerOf(mx, mz)));
    if (!buckets) continue;
    const worldMatrix = mesh.matrixWorld.clone();
    CORNERS.forEach((corner, index) => {
      const indices = buckets[index];
      const assembly = assemblies.get(corner);
      if (indices.length === 0 || !assembly) return;
      const sub = buildSubMesh(mesh, worldMatrix, indices, corner);
      wrapper.add(sub);
      sub.updateMatrixWorld(true);
      (role === 'steer' ? assembly.pivot : assembly.spinner).attach(sub);
    });
    mesh.removeFromParent();
  }
}

function rigByCylinders(wrapper: THREE.Group, specs: readonly CylinderWheelSpec[]): void {
  const prepared = specs.map((spec) => ({ spec, cutRadiusSq: spec.cutRadius * spec.cutRadius }));
  const assemblies = specs.map((spec) =>
    createWheelAssembly(
      wrapper,
      spec.id,
      new THREE.Vector3(spec.center[0], spec.center[1], spec.center[2]),
      spec.radius,
      spec.front,
    ),
  );
  const restBucket = specs.length;

  for (const mesh of collectMeshes(wrapper)) {
    const buckets = splitIndexedMesh(mesh, restBucket + 1, (mx, my, mz) => {
      for (let i = 0; i < prepared.length; i += 1) {
        const { spec, cutRadiusSq } = prepared[i];
        if (Math.sign(mx) !== spec.side || Math.abs(mx) < spec.minAbsX) continue;
        const dy = my - spec.center[1];
        const dz = mz - spec.center[2];
        if (dy * dy + dz * dz <= cutRadiusSq) return i;
      }
      return restBucket;
    });
    if (!buckets) continue;

    const worldMatrix = mesh.matrixWorld.clone();
    const restIndices = buckets[restBucket];
    if (restIndices.length > 0) {
      const restMesh = buildSubMesh(mesh, worldMatrix, restIndices, 'body');
      const parent = mesh.parent ?? wrapper;
      wrapper.add(restMesh);
      restMesh.updateMatrixWorld(true);
      parent.updateMatrixWorld(true);
      parent.attach(restMesh);
    }
    specs.forEach((spec, index) => {
      const indices = buckets[index];
      if (indices.length === 0) return;
      const wheelMesh = buildSubMesh(mesh, worldMatrix, indices, spec.id);
      wrapper.add(wheelMesh);
      wheelMesh.updateMatrixWorld(true);
      assemblies[index].spinner.attach(wheelMesh);
    });
    mesh.removeFromParent();
  }
}

function orientPivotToAxis(pivot: THREE.Group, axisX: THREE.Vector3): void {
  const axisZ = new THREE.Vector3().crossVectors(axisX, new THREE.Vector3(0, 1, 0)).normalize();
  const axisY = new THREE.Vector3().crossVectors(axisZ, axisX).normalize();
  pivot.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(axisX, axisY, axisZ));
  pivot.updateMatrixWorld(true);
}

/**
 * Extrae las ruedas de `vespa.glb` seleccionando únicamente las componentes conexas de
 * `Vespa_Wheel_0` coaxiales con cada eje (neumático, llantas, aros y tapacubos), dejando fijos
 * el muelle de suspensión, la bieleta de freno, el escape y el caballete.
 */
function rigVespa(wrapper: THREE.Group): void {
  const mesh = collectMeshes(wrapper).find((entry) => primaryMaterialName(entry) === 'Wheel');
  if (!mesh) return;
  const index = mesh.geometry.getIndex();
  const position = mesh.geometry.getAttribute('position');
  if (!index || !position) return;

  mesh.updateMatrixWorld(true);
  const worldMatrix = mesh.matrixWorld.clone();
  const vertexCount = position.count;
  const wx = new Float32Array(vertexCount);
  const wy = new Float32Array(vertexCount);
  const wz = new Float32Array(vertexCount);
  const v = new THREE.Vector3();
  for (let i = 0; i < vertexCount; i += 1) {
    v.fromBufferAttribute(position, i).applyMatrix4(worldMatrix);
    wx[i] = v.x;
    wy[i] = v.y;
    wz[i] = v.z;
  }

  const parent = Int32Array.from({ length: vertexCount }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) {
      parent[r] = parent[parent[r]];
      r = parent[r];
    }
    return r;
  };
  const indexArray = index.array;
  const triCount = Math.floor(indexArray.length / 3);
  for (let t = 0; t < triCount; t += 1) {
    const a = find(indexArray[t * 3]);
    parent[find(indexArray[t * 3 + 1])] = a;
    parent[find(indexArray[t * 3 + 2])] = a;
  }

  const comps = new Map<
    number,
    { sx: number; sy: number; sz: number; count: number; verts: number[] }
  >();
  for (let i = 0; i < vertexCount; i += 1) {
    const root = find(i);
    let comp = comps.get(root);
    if (!comp) {
      comp = { sx: 0, sy: 0, sz: 0, count: 0, verts: [] };
      comps.set(root, comp);
    }
    comp.sx += wx[i];
    comp.sy += wy[i];
    comp.sz += wz[i];
    comp.count += 1;
    comp.verts.push(i);
  }

  const restBucket = VESPA_AXLES.length;
  const rootBucket = new Map<number, number>();
  for (const [root, comp] of comps) {
    const mx = comp.sx / comp.count;
    const my = comp.sy / comp.count;
    const mz = comp.sz / comp.count;
    let assigned = restBucket;
    for (let s = 0; s < VESPA_AXLES.length; s += 1) {
      const spec = VESPA_AXLES[s];
      const ax = spec.axis.x;
      const ay = spec.axis.y;
      const az = spec.axis.z;
      const dx = mx - spec.center.x;
      const dy = my - spec.center.y;
      const dz = mz - spec.center.z;
      const proj = dx * ax + dy * ay + dz * az;
      const px = dx - ax * proj;
      const py = dy - ay * proj;
      const pz = dz - az * proj;
      const perp = Math.hypot(px, py, pz);
      const coaxial = perp <= 0.008 && Math.abs(proj) <= spec.maxAxial;
      // Las rejillas/aletas radiales simétricas de la llanta son islas pequeñas en anillo (r ≈ 0,05..0,07).
      const rimSpoke =
        comp.verts.length <= 16 && perp >= 0.042 && perp <= 0.072 && Math.abs(proj) <= 0.03;
      if (!coaxial && !rimSpoke) continue;
      const axialLimit = rimSpoke ? 0.034 : spec.maxAxial;
      const radialLimit = rimSpoke ? 0.078 : spec.maxRadius;
      let fits = true;
      for (let k = 0; k < comp.verts.length; k += 1) {
        const vi = comp.verts[k];
        const vdx = wx[vi] - spec.center.x;
        const vdy = wy[vi] - spec.center.y;
        const vdz = wz[vi] - spec.center.z;
        const vp = vdx * ax + vdy * ay + vdz * az;
        const vr = Math.hypot(vdx - ax * vp, vdy - ay * vp, vdz - az * vp);
        if (vr > radialLimit || Math.abs(vp) > axialLimit) {
          fits = false;
          break;
        }
      }
      if (fits) {
        assigned = s;
        break;
      }
    }
    rootBucket.set(root, assigned);
  }

  const buckets: number[][] = Array.from({ length: restBucket + 1 }, () => []);
  for (let t = 0; t < triCount; t += 1) {
    const a = indexArray[t * 3];
    const bucket = rootBucket.get(find(a)) ?? restBucket;
    buckets[bucket].push(a, indexArray[t * 3 + 1], indexArray[t * 3 + 2]);
  }

  const assemblies = VESPA_AXLES.map((spec) => {
    const assembly = createWheelAssembly(wrapper, spec.id, spec.center, spec.radius, false);
    orientPivotToAxis(assembly.pivot, spec.axis);
    return assembly;
  });

  if (buckets[restBucket].length > 0) {
    const restMesh = buildSubMesh(mesh, worldMatrix, buckets[restBucket], 'body');
    const host = mesh.parent ?? wrapper;
    wrapper.add(restMesh);
    restMesh.updateMatrixWorld(true);
    host.updateMatrixWorld(true);
    host.attach(restMesh);
  }
  VESPA_AXLES.forEach((spec, s) => {
    if (buckets[s].length === 0) return;
    const wheelMesh = buildSubMesh(mesh, worldMatrix, buckets[s], spec.id);
    wrapper.add(wheelMesh);
    wheelMesh.updateMatrixWorld(true);
    assemblies[s].spinner.attach(wheelMesh);
  });
  mesh.removeFromParent();
}

/**
 * Reorganiza las ruedas de una plantilla GLB ya normalizada (longitud = 1, Y = 0, frente -Z)
 * en pivotes de dirección (`pivot`) y ejes de rodadura (`spinner`). Se ejecuta una sola vez al
 * cachear el modelo; las instancias clonadas heredan los grupos y comparten las geometrías.
 */
export function rigVehicleWheels(wrapper: THREE.Group, modelUrl: string): void {
  wrapper.updateMatrixWorld(true);
  const file = modelUrl.split('/').pop()?.toLowerCase() ?? '';
  if (file === 'hotrod_texture_baked.glb') rigHotrod(wrapper);
  else if (file === '1972_nissan_fairlady_240zg_s30.glb') rigRayoGt(wrapper);
  else if (file === 'shelby_cobra__www.vecarz.com.glb') rigFenixCobra(wrapper);
  else if (file === '1992_volkswagen_golf_gti_mk2.glb') rigGolfMk2(wrapper);
  else if (file === 'personal-car.glb') rigByCylinders(wrapper, PERSONAL_CAR_WHEELS);
  else if (file === 'vespa.glb') rigVespa(wrapper);
  wrapper.updateMatrixWorld(true);
}

/** Recupera los pivotes de rueda de una instancia clonada, escalando el radio a metros reales. */
export function collectVehicleWheels(root: THREE.Object3D, vehicleLength: number): WheelRig[] {
  const wheels: WheelRig[] = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Group)) return;
    const meta = child.userData.wheelPivot as WheelPivotMeta | undefined;
    if (!meta) return;
    const spinner = child.children.find(
      (entry): entry is THREE.Group =>
        entry instanceof THREE.Group && entry.userData.wheelSpinner === true,
    );
    if (!spinner) return;
    wheels.push({
      pivot: child,
      spinner,
      radius: Math.max(0.05, meta.radius * vehicleLength),
      front: meta.front,
      restYaw: meta.restYaw,
    });
  });
  return wheels;
}

/**
 * Actualiza rodadura (en metros recorridos, positivo hacia -Z) y ángulo de dirección
 * (en radianes, positivo gira hacia la izquierda / -X) de un conjunto de ruedas.
 */
export function updateWheelRig(
  wheels: readonly WheelRig[],
  distance: number,
  steerAngle: number,
): void {
  for (const wheel of wheels) {
    if (distance !== 0) wheel.spinner.rotation.x -= distance / wheel.radius;
    if (wheel.front) wheel.pivot.rotation.y = (wheel.restYaw ?? 0) + steerAngle;
  }
}
