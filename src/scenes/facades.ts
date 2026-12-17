import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeConcreteTexture, makeStoneTexture } from '../core/procedural-textures';
import { isMobileDevice } from '../core/quality';
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';

export interface FacadeRecord {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  /** `full`: ventanas, puerta, balcones y número. `plate`: solo número (edificios con fachada propia). */
  mode: 'full' | 'plate';
}

export interface FacadeFront {
  x: number;
  z: number;
  nx: number;
  nz: number;
  yaw: number;
}

export interface BuildingDetails {
  fronts: FacadeFront[];
  /** Brillo nocturno de las ventanas iluminadas (0 de día, 1 de noche). */
  /**
   * Enciende las ventanas. `nightness` (0 de día, 1 de noche) y `brightness` (el ajuste del
   * jugador) modulan el emisivo: antes solo lo hacía la noche, así que subir el brillo no se
   * notaba en las ventanas iluminadas.
   */
  update(nightness: number, brightness?: number): void;
  dispose(): void;
}

/**
 * Proporciones de fachada a escala real: planta de 2,9 m, ventanas de 1,15×1,35 m y alféizar a
 * 0,9 m. Antes la planta era de 3,1 m y el alféizar quedaba a 1,75 m, así que el edificio medio
 * (11,6 m) apenas tenía tres plantas y las ventanas flotaban demasiado altas.
 */
const FLOOR_HEIGHT = 2.9;
const WINDOW_W = 1.15;
const WINDOW_H = 1.35;
const WINDOW_BASE = 1.35;
const DOOR_COLORS = [0x3d6b6a, 0x7a2f2b, 0x2e4d3f, 0x3f4f7a, 0x5a3b2a, 0x6d5a2e];
const TRIM = 0xe9dcc2;
const STONE = 0x9d9a90;
const PLATE_COUNT_X = 8;
const PLATE_COUNT_Y = 6;

interface Face {
  cx: number;
  cz: number;
  nx: number;
  nz: number;
  length: number;
  tx: number;
  tz: number;
}

function lcg(seed: number): () => number {
  let value = seed;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

function facesOf(record: FacadeRecord): Face[] {
  return [
    {
      cx: record.x,
      cz: record.z + record.depth / 2,
      nx: 0,
      nz: 1,
      length: record.width,
      tx: 1,
      tz: 0,
    },
    {
      cx: record.x,
      cz: record.z - record.depth / 2,
      nx: 0,
      nz: -1,
      length: record.width,
      tx: 1,
      tz: 0,
    },
    {
      cx: record.x + record.width / 2,
      cz: record.z,
      nx: 1,
      nz: 0,
      length: record.depth,
      tx: 0,
      tz: 1,
    },
    {
      cx: record.x - record.width / 2,
      cz: record.z,
      nx: -1,
      nz: 0,
      length: record.depth,
      tx: 0,
      tz: 1,
    },
  ];
}

/** La fachada de acceso es la que mira a la calle más próxima. */
function frontIndexOf(faces: Face[]): number {
  let best = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  faces.forEach((face, index) => {
    for (const route of MADRID_STREETS) {
      for (let segment = 1; segment < route.points.length; segment += 1) {
        const a = streetJunction(route.points[segment - 1]);
        const b = streetJunction(route.points[segment]);
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const lengthSq = dx * dx + dz * dz;
        const t = Math.max(
          0,
          Math.min(1, ((face.cx - a.x) * dx + (face.cz - a.z) * dz) / lengthSq),
        );
        const distance = Math.hypot(face.cx - a.x - dx * t, face.cz - a.z - dz * t);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = index;
        }
      }
    }
  });
  return best;
}

function yawOf(face: Face): number {
  return Math.atan2(face.nx, face.nz);
}

/** Punto de la fachada en coordenadas de mundo: `t` a lo largo de la fachada, `y` en altura. */
function pointOn(face: Face, t: number, y: number): THREE.Vector3 {
  return new THREE.Vector3(face.cx + face.tx * t, y, face.cz + face.tz * t);
}

function matrixAt(point: THREE.Vector3, yaw: number): THREE.Matrix4 {
  return new THREE.Matrix4().makeRotationY(yaw).setPosition(point);
}

function coloredGeometry(
  geometry: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  color: number,
): THREE.BufferGeometry {
  const placed = geometry.clone().applyMatrix4(matrix);
  const count = placed.attributes.position.count;
  const colors = new Float32Array(count * 3);
  const c = new THREE.Color(color);
  for (let index = 0; index < count; index += 1) {
    colors[index * 3] = c.r;
    colors[index * 3 + 1] = c.g;
    colors[index * 3 + 2] = c.b;
  }
  placed.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return placed;
}

/** Unidad de ventana con marco, parteluz y alféizar. Origen en el plano de la fachada, mira a +Z. */
function windowFrameGeometry(): THREE.BufferGeometry {
  const w = WINDOW_W;
  const h = WINDOW_H;
  const parts = [
    new THREE.BoxGeometry(w + 0.16, 0.08, 0.1).translate(0, h / 2 + 0.04, 0.05),
    new THREE.BoxGeometry(w + 0.16, 0.08, 0.1).translate(0, -h / 2 - 0.04, 0.05),
    new THREE.BoxGeometry(0.08, h, 0.1).translate(-w / 2 - 0.04, 0, 0.05),
    new THREE.BoxGeometry(0.08, h, 0.1).translate(w / 2 + 0.04, 0, 0.05),
    new THREE.BoxGeometry(0.04, h, 0.06).translate(0, 0, 0.05),
    new THREE.BoxGeometry(w + 0.3, 0.05, 0.22).translate(0, -h / 2 - 0.085, 0.11),
  ];
  const merged = mergeGeometries(parts, false);
  parts.forEach((part) => part.dispose());
  if (!merged) throw new Error('Window frame merge failed');
  return merged;
}

function glassGeometry(): THREE.BufferGeometry {
  return new THREE.BoxGeometry(WINDOW_W, WINDOW_H, 0.02).translate(0, 0, 0.02);
}

function balconyGeometry(): THREE.BufferGeometry {
  const slab = new THREE.BoxGeometry(1.5, 0.12, 0.8).translate(0, -0.06, 0.4);
  const rail = new THREE.BoxGeometry(1.5, 0.45, 0.04).translate(0, 0.16, 0.78);
  const merged = mergeGeometries([slab, rail], false);
  slab.dispose();
  rail.dispose();
  if (!merged) throw new Error('Balcony merge failed');
  return merged;
}

/** Número de plantas: la planta baja deja sitio a la puerta; se deja un remate arriba. */
function floorCount(height: number): number {
  let floors = 0;
  while (WINDOW_BASE + floors * FLOOR_HEIGHT + WINDOW_H / 2 + 0.2 <= height - 0.8) floors += 1;
  return Math.max(1, floors);
}

/** Atlas de números de portal: una celda por número (1..48). */
function numberAtlas(): THREE.CanvasTexture {
  const cell = 128;
  const canvas = document.createElement('canvas');
  canvas.width = cell * PLATE_COUNT_X;
  canvas.height = cell * PLATE_COUNT_Y;
  const context = canvas.getContext('2d');
  if (context) {
    for (let index = 0; index < PLATE_COUNT_X * PLATE_COUNT_Y; index += 1) {
      const col = index % PLATE_COUNT_X;
      const row = Math.floor(index / PLATE_COUNT_X);
      const x = col * cell;
      const y = row * cell;
      context.fillStyle = '#efe6cf';
      context.fillRect(x, y, cell, cell);
      context.strokeStyle = '#1d3557';
      context.lineWidth = 8;
      context.strokeRect(x + 6, y + 6, cell - 12, cell - 12);
      context.fillStyle = '#1d3557';
      context.font = "700 74px 'Courier New', monospace";
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(String(index + 1), x + cell / 2, y + cell / 2 + 4);
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = isMobileDevice() ? 1 : 4;
  return texture;
}

/** Placa de número con UV apuntando a su celda del atlas. */
function plateGeometry(number: number, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const geometry = new THREE.PlaneGeometry(0.42, 0.26).applyMatrix4(matrix);
  const index = (number - 1) % (PLATE_COUNT_X * PLATE_COUNT_Y);
  const col = index % PLATE_COUNT_X;
  const row = Math.floor(index / PLATE_COUNT_X);
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < uv.count; i += 1) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    uv.setXY(i, (col + u) / PLATE_COUNT_X, 1 - (row + 1) / PLATE_COUNT_Y + v / PLATE_COUNT_Y);
  }
  return geometry;
}

/**
 * Detalles de fachada: ventanas con marco que encajan en el hueco (instanciadas),
 * puertas con escalón, balcones en la fachada de acceso y placas de número de portal.
 */
export function buildBuildingDetails(
  root: THREE.Group,
  records: FacadeRecord[],
  startNumber = 1,
): BuildingDetails {
  const random = lcg(7);
  const frameMatrices: THREE.Matrix4[] = [];
  const litMatrices: THREE.Matrix4[] = [];
  const darkMatrices: THREE.Matrix4[] = [];
  const balconyMatrices: THREE.Matrix4[] = [];
  const doorParts: THREE.BufferGeometry[] = [];
  const plateParts: THREE.BufferGeometry[] = [];
  const fronts: FacadeFront[] = [];
  let number = startNumber;

  for (const record of records) {
    const faces = facesOf(record);
    const frontIndex = frontIndexOf(faces);
    const front = faces[frontIndex];
    fronts.push({ x: front.cx, z: front.cz, nx: front.nx, nz: front.nz, yaw: yawOf(front) });

    if (record.mode === 'full') {
      const floors = floorCount(record.height);
      faces.forEach((face, faceIndex) => {
        const columns = Math.max(1, Math.floor((face.length - 0.9) / 2.3));
        const spacing = face.length / columns;
        for (let floor = 0; floor < floors; floor += 1) {
          const y = WINDOW_BASE + floor * FLOOR_HEIGHT;
          for (let column = 0; column < columns; column += 1) {
            const t = -face.length / 2 + spacing * (column + 0.5);
            // La planta baja de la fachada de acceso queda para la puerta y el rótulo.
            if (faceIndex === frontIndex && floor === 0) continue;
            const matrix = matrixAt(pointOn(face, t, y), yawOf(face));
            frameMatrices.push(matrix);
            if (random() < 0.42) litMatrices.push(matrix);
            else darkMatrices.push(matrix);
            if (faceIndex === frontIndex && floor >= 1 && (column + floor) % 3 === 0) {
              balconyMatrices.push(matrixAt(pointOn(face, t, y - WINDOW_H / 2 - 0.2), yawOf(face)));
            }
          }
        }
      });

      const doorColor = DOOR_COLORS[Math.floor(random() * DOOR_COLORS.length)];
      const yaw = yawOf(front);
      const at = (t: number, y: number): THREE.Matrix4 => matrixAt(pointOn(front, t, y), yaw);
      doorParts.push(
        coloredGeometry(
          new THREE.BoxGeometry(1.0, 2.15, 0.06).translate(0, 1.075 + 0.16, 0.1),
          at(0, 0),
          doorColor,
        ),
        coloredGeometry(
          new THREE.BoxGeometry(0.12, 2.42, 0.14).translate(-0.56, 1.21, 0.1),
          at(0, 0),
          TRIM,
        ),
        coloredGeometry(
          new THREE.BoxGeometry(0.12, 2.42, 0.14).translate(0.56, 1.21, 0.1),
          at(0, 0),
          TRIM,
        ),
        coloredGeometry(
          new THREE.BoxGeometry(1.24, 0.12, 0.14).translate(0, 2.36, 0.1),
          at(0, 0),
          TRIM,
        ),
        coloredGeometry(
          new THREE.BoxGeometry(1.5, 0.16, 0.6).translate(0, 0.08, 0.3),
          at(0, 0),
          STONE,
        ),
      );
      const plateMatrix = matrixAt(
        pointOn(front, Math.min(0.95, front.length / 2 - 0.3), 2.05),
        yaw,
      );
      plateMatrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.03));
      plateParts.push(plateGeometry(number, plateMatrix));
      number += 1;
    } else {
      // Edificio con fachada propia: solo número de portal en el extremo de la fachada de acceso.
      const yaw = yawOf(front);
      const t = -front.length / 2 + 0.9;
      const plateMatrix = matrixAt(pointOn(front, t, 2.05), yaw);
      plateMatrix.multiply(new THREE.Matrix4().makeTranslation(0, 0, 0.03));
      plateParts.push(plateGeometry(number, plateMatrix));
      number += 1;
    }
  }

  const frameMaterial = new THREE.MeshStandardMaterial({
    color: TRIM,
    map: makeConcreteTexture('low', 'light', 1, 1),
    roughness: 0.72,
  });
  // Las ventanas van pegadas a fachadas opacas: usar `transmission` obligaba a Three.js a
  // renderizar toda la escena una segunda vez (con mipmaps HalfFloat) cada fotograma sin nada
  // detrás que refractar. `MeshStandardMaterial` reflectante conserva el brillo del cielo a mitad
  // de coste en móvil.
  const glassMaterial = new THREE.MeshStandardMaterial({
    color: 0x6f8d9c,
    roughness: 0.1,
    metalness: 0.35,
    transparent: true,
    opacity: 0.78,
    envMapIntensity: 1.45,
    depthWrite: false,
  });
  const litMaterial = new THREE.MeshStandardMaterial({
    color: 0x8ea4ad,
    roughness: 0.14,
    metalness: 0.28,
    transparent: true,
    opacity: 0.82,
    envMapIntensity: 1.25,
    depthWrite: false,
    emissive: 0xffb866,
    emissiveIntensity: 0,
  });
  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0xd6cec0,
    map: makeStoneTexture('granite', 2, 1),
    roughness: 0.84,
  });
  const meshes: THREE.Object3D[] = [];

  const instanced = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
  ): THREE.InstancedMesh | null => {
    if (!matrices.length) {
      geometry.dispose();
      return null;
    }
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    meshes.push(mesh);
    return mesh;
  };

  const frame = instanced(windowFrameGeometry(), frameMaterial, frameMatrices);
  instanced(glassGeometry(), glassMaterial, darkMatrices);
  instanced(glassGeometry(), litMaterial, litMatrices);
  const balconies = instanced(balconyGeometry(), trimMaterial, balconyMatrices);
  if (balconies) balconies.castShadow = true;
  if (frame) frame.castShadow = true;

  if (doorParts.length) {
    const merged = mergeGeometries(doorParts, false);
    doorParts.forEach((part) => part.dispose());
    if (merged) {
      const doors = new THREE.Mesh(
        merged,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
      );
      doors.castShadow = true;
      doors.receiveShadow = true;
      meshes.push(doors);
    }
  }
  if (plateParts.length) {
    const merged = mergeGeometries(plateParts, false);
    plateParts.forEach((part) => part.dispose());
    if (merged) {
      const atlas = numberAtlas();
      const plates = new THREE.Mesh(
        merged,
        new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.45, metalness: 0 }),
      );
      meshes.push(plates);
    }
  }

  for (const mesh of meshes) root.add(mesh);

  return {
    fronts,
    update(nightness: number, brightness = 1): void {
      litMaterial.emissiveIntensity = nightness * 1.5 * brightness;
    },
    dispose(): void {
      for (const mesh of meshes) {
        mesh.removeFromParent();
        if (mesh instanceof THREE.InstancedMesh || mesh instanceof THREE.Mesh) {
          mesh.geometry.dispose();
          const material = mesh.material as THREE.Material & { map?: THREE.Texture | null };
          material.map?.dispose();
          material.dispose();
        }
      }
    },
  };
}
