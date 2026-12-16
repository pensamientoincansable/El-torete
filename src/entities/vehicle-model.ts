import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PlayableCharacter } from '../core/types';
import type { VehicleDefinition, DriverConfig } from '../data/vehicles';
import { makeVehicleShadowTexture } from '../core/procedural-textures';
import {
  CHARACTER_VARIANTS,
  createCharacter,
  createProtagonistModel,
  getSeatedMetrics,
  loadCharacterAssets,
  loadProtagonistAssets,
  type CharacterClip,
  type CharacterModel,
  type SeatedMetrics,
} from './character-model';
import { buildWorldPoseClip, MOTO_SIT_POSE } from './adventurer-model';
import { bakeVehicleMeshes } from './vehicle-bake';

export type DriverKind = PlayableCharacter | 'driver';
export type PlayerDriverOption = boolean | PlayableCharacter;

/** Conductor de un vehículo: un ancla que ya existe y el personaje que llega después. */
export interface VehicleDriver {
  root: THREE.Group;
  character: CharacterModel | null;
  kind: DriverKind;
  /** Escala local de `character.root` que corresponde a altura real (escala de conductor = 1). */
  baseScale: number;
  /** Métricas de la pose sentada a escala de conductor = 1 (metros). */
  metrics: SeatedMetrics;
  /** Aviso de que el personaje ya está montado (para refrescar la visibilidad). */
  onReady: (() => void) | null;
}

/** Posición y escala resultantes de sentar un conductor en un vehículo. */
export interface SeatedPlacement {
  seatX: number;
  seatY: number;
  seatZ: number;
  driverScale: number;
  recline: number;
  modelOffsetY: number;
  crownY: number;
}

/**
 * Calcula de forma determinista e idempotente la colocación de un conductor en su vehículo:
 * apoya la base de la pelvis sobre `seatY` y, si el vehículo tiene techo (`!driverOpen` y no moto),
 * reduce la escala lo mínimo necesario para mantener `headroomClearance` bajo `roofY`.
 */
export function computeDriverPlacement(
  definition: VehicleDefinition,
  metrics: SeatedMetrics,
  fallbackBounds?: THREE.Box3 | null,
): SeatedPlacement {
  const cfg = definition.driver ?? {};
  const motorcycle = definition.bodyStyle === 'motorcycle';
  const fallbackSizeY =
    fallbackBounds && !fallbackBounds.isEmpty()
      ? fallbackBounds.max.y - fallbackBounds.min.y
      : motorcycle
        ? 1.05
        : 1.4;
  const fallbackMinY = fallbackBounds && !fallbackBounds.isEmpty() ? fallbackBounds.min.y : 0;

  const seatX = cfg.seatX ?? (motorcycle ? 0 : -definition.width * 0.18);
  const seatY = cfg.seatY ?? fallbackMinY + fallbackSizeY * (motorcycle ? 0.48 : 0.3);
  const seatZ = cfg.seatZ ?? (motorcycle ? 0.16 : 0.15);
  const recline = cfg.recline ?? 0;

  let driverScale = cfg.scale ?? 1;
  const seatedSpan = Math.max(0.2, metrics.crownY - metrics.pelvisY);
  const closedRoof = !definition.driverOpen && !motorcycle;
  if (closedRoof) {
    const roofY =
      cfg.roofY ?? (fallbackBounds && !fallbackBounds.isEmpty() ? fallbackBounds.max.y : undefined);
    if (roofY !== undefined && Number.isFinite(roofY)) {
      const clearance = cfg.headroomClearance ?? 0.09;
      const available = Math.max(0.42, roofY - clearance - seatY);
      driverScale = Math.min(driverScale, available / seatedSpan);
    }
  } else if (!motorcycle && seatedSpan > 1.1) {
    // El reparto (`character.glb`) tiene cabeza estilizada muy alta (~1,19 m de pelvis a coronilla);
    // en descapotables se ajusta para que la cabeza quede proporcionada tras el parabrisas.
    driverScale = Math.min(driverScale, 0.78);
  }
  const modelOffsetY = -metrics.pelvisY * driverScale;
  const crownY = seatY + seatedSpan * driverScale;
  return { seatX, seatY, seatZ, driverScale, recline, modelOffsetY, crownY };
}

/** Aplica la colocación calculada al ancla y a la malla del conductor (si ya está cargada). */
export function applyDriverPlacement(
  driver: VehicleDriver,
  definition: VehicleDefinition,
  fallbackBounds?: THREE.Box3 | null,
): SeatedPlacement {
  const placement = computeDriverPlacement(definition, driver.metrics, fallbackBounds);
  driver.root.position.set(placement.seatX, placement.seatY, placement.seatZ);
  driver.root.rotation.order = 'YXZ';
  // `rotation.y = Math.PI` orienta el frente del modelo (`+Z`) hacia el morro del coche (`-Z`).
  // Un `-recline` en X inclina el torso suavemente hacia el respaldo (`+Z`).
  driver.root.rotation.set(-placement.recline, Math.PI, 0);
  if (driver.character) {
    driver.character.root.scale.setScalar(driver.baseScale * placement.driverScale);
    driver.character.root.position.y = placement.modelOffsetY;
    driver.character.update(0);
  }
  return placement;
}

export interface WheelRig {
  pivot: THREE.Group;
  spinner: THREE.Group;
  radius: number;
  front: boolean;
  /** Ángulo Y de reposo de la rueda (0 si apunta hacia delante). */
  restYaw?: number;
}

export interface BuiltVehicle {
  group: THREE.Group;
  body: THREE.Group;
  wheels: WheelRig[];
  driver: VehicleDriver | null;
  visual: THREE.LOD;
  cockpit: THREE.Group;
  eye: THREE.Vector3;
}

type Material = THREE.Material;
type VehicleAssembly = Omit<BuiltVehicle, 'visual' | 'cockpit' | 'eye'>;

function material(
  color: number,
  roughness: number,
  metalness: number,
  clearcoat = 0,
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: 0.24,
  });
}

function addMesh(
  parent: THREE.Object3D,
  geometry: THREE.BufferGeometry,
  surface: Material,
  position: [number, number, number],
  shadow = true,
  /** `false` deja la geometría como venga (las ruedas se hornearán en un pase aparte). */
  bakeable = false,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(...position);
  mesh.castShadow = shadow;
  mesh.receiveShadow = shadow;
  // La carrocería se fusiona por firma de sombreado: le conviene conservar el índice.
  if (!bakeable) mesh.userData.keepIndex = true;
  parent.add(mesh);
  return mesh;
}

function rounded(
  parent: THREE.Object3D,
  size: [number, number, number],
  radius: number,
  surface: Material,
  position: [number, number, number],
): THREE.Mesh {
  return addMesh(
    parent,
    new RoundedBoxGeometry(
      size[0],
      size[1],
      size[2],
      2,
      Math.min(radius, ...size.map((v) => v / 2)),
    ),
    surface,
    position,
  );
}

function rod(
  parent: THREE.Object3D,
  from: THREE.Vector3,
  to: THREE.Vector3,
  radius: number,
  surface: Material,
): THREE.Mesh {
  const direction = to.clone().sub(from);
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius * 0.82, radius, direction.length(), 7),
    surface,
  );
  mesh.position.copy(from).add(to).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function quad(parent: THREE.Object3D, points: THREE.Vector3[], surface: Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      points.flatMap((point) => [point.x, point.y, point.z]),
      3,
    ),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function createCabinGeometry(
  bottomWidth: number,
  topWidth: number,
  bottomLength: number,
  topLength: number,
  bottomY: number,
  height: number,
  centerZ: number,
): { geometry: THREE.BufferGeometry; points: Record<string, THREE.Vector3> } {
  const bottomFront = -bottomLength / 2 + centerZ;
  const bottomRear = bottomLength / 2 + centerZ;
  const topFront = -topLength / 2 + centerZ;
  const topRear = topLength / 2 + centerZ;
  const topY = bottomY + height;
  const points = {
    bfl: new THREE.Vector3(-bottomWidth / 2, bottomY, bottomFront),
    bfr: new THREE.Vector3(bottomWidth / 2, bottomY, bottomFront),
    brr: new THREE.Vector3(bottomWidth / 2, bottomY, bottomRear),
    brl: new THREE.Vector3(-bottomWidth / 2, bottomY, bottomRear),
    tfl: new THREE.Vector3(-topWidth / 2, topY, topFront),
    tfr: new THREE.Vector3(topWidth / 2, topY, topFront),
    trr: new THREE.Vector3(topWidth / 2, topY, topRear),
    trl: new THREE.Vector3(-topWidth / 2, topY, topRear),
  };
  const vertices = Object.values(points).flatMap((point) => [point.x, point.y, point.z]);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setIndex([
    0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7, 4, 5, 6, 4, 6, 7, 3, 2,
    1, 3, 1, 0,
  ]);
  geometry.computeVertexNormals();
  return { geometry, points };
}

function mergeStaticMeshes(root: THREE.Group): void {
  const buckets = new Map<
    string,
    { surface: THREE.Material; geometries: THREE.BufferGeometry[] }
  >();
  const meshes: THREE.Mesh[] = [];
  root.updateMatrixWorld(true);
  const inverseRoot = root.matrixWorld.clone().invert();
  root.traverse((object) => {
    if (object instanceof THREE.Mesh) meshes.push(object);
  });
  for (const mesh of meshes) {
    const relative = inverseRoot.clone().multiply(mesh.matrixWorld);
    const transformed = mesh.geometry.clone().applyMatrix4(relative);
    // Sin `keepIndex` el cuerpo se aplana (las ruedas comparten material y se mezclan mejor así);
    // con `keepIndex` conserva el índice, que es lo que necesita el horno por firma de sombreado.
    const flatten = !mesh.userData.keepIndex;
    const geometry = flatten && transformed.index ? transformed.toNonIndexed() : transformed;
    if (geometry !== transformed) transformed.dispose();
    geometry.deleteAttribute('uv');
    geometry.deleteAttribute('uv1');
    geometry.deleteAttribute('tangent');
    const surface = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    // `mergeGeometries` exige el mismo conjunto de atributos e índice: se agrupa por ambos.
    const key = `${surface.uuid}|${Object.keys(geometry.attributes).sort().join(',')}|${geometry.index ? 'i' : 'f'}`;
    const bucket = buckets.get(key) ?? { surface, geometries: [] };
    bucket.geometries.push(geometry);
    buckets.set(key, bucket);
  }
  if (buckets.size === 0) return;
  for (const mesh of meshes) {
    mesh.parent?.remove(mesh);
    mesh.geometry.dispose();
  }
  for (const { surface, geometries } of buckets.values()) {
    const merged = mergeGeometries(geometries, false);
    geometries.forEach((geometry) => geometry.dispose());
    if (!merged) continue;
    const mesh = new THREE.Mesh(merged, surface);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    root.add(mesh);
  }
}

function addWheel(
  parent: THREE.Group,
  x: number,
  y: number,
  z: number,
  radius: number,
  width: number,
  front: boolean,
  side: number,
  offroad: boolean,
): WheelRig {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  parent.add(pivot);
  const spinner = new THREE.Group();
  pivot.add(spinner);

  const rubber = material(0x191a1d, 0.96, 0.02);
  const rim = material(offroad ? 0x77786f : 0xb8b9b3, 0.3, 0.72);
  const tireGeometry = new THREE.CylinderGeometry(radius, radius, width, 18, 1, false);
  tireGeometry.rotateZ(Math.PI / 2);
  addMesh(spinner, tireGeometry, rubber, [0, 0, 0]);
  const rimGeometry = new THREE.CylinderGeometry(
    radius * 0.59,
    radius * 0.59,
    width + 0.018,
    12,
    1,
    false,
  );
  rimGeometry.rotateZ(Math.PI / 2);
  addMesh(spinner, rimGeometry, rim, [0, 0, 0]);
  const hubGeometry = new THREE.CylinderGeometry(radius * 0.17, radius * 0.17, width + 0.035, 10);
  hubGeometry.rotateZ(Math.PI / 2);
  addMesh(spinner, hubGeometry, rim, [0, 0, 0]);

  const outerX = side * (width * 0.5 + 0.012);
  for (let spoke = 0; spoke < 5; spoke += 1) {
    const angle = (spoke / 5) * Math.PI * 2;
    const spokeMesh = addMesh(
      spinner,
      new THREE.BoxGeometry(0.018, radius * 0.48, 0.045),
      rim,
      [outerX, Math.sin(angle) * radius * 0.28, Math.cos(angle) * radius * 0.28],
      false,
    );
    spokeMesh.rotation.x = angle;
  }

  if (offroad) {
    for (let tread = 0; tread < 12; tread += 1) {
      const angle = (tread / 12) * Math.PI * 2;
      const lug = addMesh(
        spinner,
        new THREE.BoxGeometry(width * 0.88, 0.055, 0.13),
        rubber,
        [0, Math.sin(angle) * radius, Math.cos(angle) * radius],
        false,
      );
      lug.rotation.x = angle;
    }
  }
  mergeStaticMeshes(spinner);
  return { pivot, spinner, radius, front };
}

/**
 * Conductor sentado en el asiento del vehículo.
 *
 * En los coches que puede conducir el jugador se usa el aventurero (variante `player`); el
 * tráfico y la policía conservan la variante `driver` del reparto. Ambos reproducen el clip
 * `sit`. El modelo se carga en segundo plano: hasta que llega, el asiento queda vacío y el coche
 * se conduce exactamente igual.
 *
 * El asiento se ancla en la **cadera** (`Hips` a 1,14 en el reparto, 0,922 en el aventurero
 * riggeado) y no en la planta de los pies, para que el cuerpo quede apoyado y no de pie dentro
 * del techo.
 */
const DRIVER_POSE_CLIPS = [
  'idle',
  'walk',
  'run',
  'jump',
  'sit',
  'talk',
  'crouch',
  'punch',
] as const;

function resolvePoseClip(clip?: string): CharacterClip {
  const name = clip ?? 'sit';
  if (DRIVER_POSE_CLIPS.includes(name as (typeof DRIVER_POSE_CLIPS)[number])) {
    return name as CharacterClip;
  }
  return 'sit' as CharacterClip;
}

function resolveDriverKind(playerDriver: PlayerDriverOption): DriverKind {
  if (playerDriver === false) return 'driver';
  if (playerDriver === true) return 'madrileno';
  return playerDriver;
}

function addDriver(
  body: THREE.Group,
  definition: VehicleDefinition,
  driverConfig: DriverConfig = {},
  playerDriver: PlayerDriverOption = false,
): VehicleDriver {
  const kind = resolveDriverKind(playerDriver);
  const metrics = getSeatedMetrics(kind);
  const root = new THREE.Group();
  root.name = 'driver';
  root.visible = false;
  body.add(root);

  // `onReady` lo llama `VehicleEntity` para volver a aplicar la visibilidad cuando el personaje
  // termina de cargar: si el jugador ya estaba conduciendo, el conductor debe aparecer solo.
  const driver: VehicleDriver = {
    root,
    character: null,
    kind,
    baseScale: 1,
    metrics,
    onReady: null,
  };
  applyDriverPlacement(driver, definition);

  const attach = (character: CharacterModel, restScene?: THREE.Group): void => {
    if (!root.parent) {
      character.dispose();
      return;
    }
    driver.baseScale = character.root.scale.y || 1;
    const poseClip = resolvePoseClip(driverConfig.poseClip);
    if (
      definition.bodyStyle === 'motorcycle' &&
      kind !== 'driver' &&
      restScene &&
      poseClip === 'sit'
    ) {
      const motoClip = buildWorldPoseClip(
        'sit',
        1,
        [0, 1],
        [MOTO_SIT_POSE, MOTO_SIT_POSE],
        restScene,
      );
      const motoAction = character.mixer.clipAction(motoClip);
      motoAction.enabled = true;
      character.actions.sit = motoAction;
    }
    character.play(poseClip, 0);
    character.update(0);
    root.add(character.root);
    // El clip `sit` de protagonistas y reparto (`animations.glb`) ya adelanta los brazos hacia el
    // volante; sobreescribir `rotation.x` en espacio local invertía los hombros en pose T/Y.
    driver.character = character;
    applyDriverPlacement(driver, definition);
    driver.onReady?.();
  };

  if (kind === 'driver') {
    void loadCharacterAssets()
      .then((assets) => {
        const variant =
          CHARACTER_VARIANTS[driverConfig.variantId ?? 'driver'] ?? CHARACTER_VARIANTS.driver;
        attach(createCharacter(variant, assets));
      })
      .catch(() => {
        // Sin modelo, el coche se conduce sin conductor visible.
      });
  } else {
    void loadProtagonistAssets(kind)
      .then((assets) => {
        attach(createProtagonistModel(kind, assets), assets.scene);
      })
      .catch(() => {
        // Sin modelo, el coche se conduce sin conductor visible.
      });
  }
  return driver;
}

function addShadow(group: THREE.Group, width: number, length: number): void {
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(width * 1.45, length * 1.18),
    new THREE.MeshBasicMaterial({
      map: makeVehicleShadowTexture(),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.13;
  shadow.renderOrder = 1;
  group.add(shadow);
}

function buildMotorcycle(
  definition: VehicleDefinition,
  withDriver: boolean,
  playerDriver: PlayerDriverOption,
): VehicleAssembly {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const wheels: WheelRig[] = [];
  const length = definition.length;
  const radius = 0.36;
  const paint = material(definition.paint, 0.3, 0.28, 0.8);
  const darkPaint = material(definition.roof, 0.48, 0.25, 0.35);
  const chrome = material(0xbec2bd, 0.25, 0.82);
  const rubber = material(0x191a1d, 0.96, 0.02);
  const seat = material(0x30292a, 0.92, 0);

  for (const [index, z] of [-length * 0.35, length * 0.35].entries()) {
    wheels.push(addWheel(group, 0, radius, z, radius, 0.14, index === 0, 1, false));
    const fender = addMesh(
      body,
      new THREE.TorusGeometry(radius * 1.1, 0.032, 5, 16, Math.PI),
      paint,
      [0, radius, z],
    );
    fender.rotation.y = Math.PI / 2;
    fender.rotation.x = -0.15;
  }

  const frontZ = -length * 0.35;
  const rearZ = length * 0.35;
  rod(body, new THREE.Vector3(0, 0.42, rearZ), new THREE.Vector3(0, 0.82, -0.12), 0.045, chrome);
  rod(body, new THREE.Vector3(0, 0.4, frontZ), new THREE.Vector3(0, 0.92, -0.3), 0.04, chrome);
  rod(
    body,
    new THREE.Vector3(-0.1, 0.43, 0.3),
    new THREE.Vector3(-0.1, 0.76, -0.38),
    0.035,
    chrome,
  );
  rod(body, new THREE.Vector3(0.1, 0.43, 0.3), new THREE.Vector3(0.1, 0.76, -0.38), 0.035, chrome);
  rounded(body, [0.36, 0.3, 0.62], 0.12, paint, [0, 0.86, -0.08]);
  const tank = addMesh(body, new THREE.SphereGeometry(0.31, 12, 8), paint, [0, 1.02, -0.2]);
  tank.scale.set(0.9, 0.7, 1.25);
  rounded(body, [0.4, 0.12, 0.74], 0.05, seat, [0, 0.97, 0.37]);
  rounded(body, [0.28, 0.17, 0.46], 0.05, darkPaint, [0, 0.64, 0.3]);
  rod(
    body,
    new THREE.Vector3(-0.36, 1.17, -0.45),
    new THREE.Vector3(0.36, 1.17, -0.45),
    0.025,
    chrome,
  );
  rod(
    body,
    new THREE.Vector3(-0.34, 1.17, -0.45),
    new THREE.Vector3(-0.4, 1.24, -0.45),
    0.035,
    rubber,
  );
  rod(
    body,
    new THREE.Vector3(0.34, 1.17, -0.45),
    new THREE.Vector3(0.4, 1.24, -0.45),
    0.035,
    rubber,
  );
  const headlight = addMesh(
    body,
    new THREE.SphereGeometry(0.13, 10, 7),
    material(0xffe4a6, 0.25, 0.1),
    [0, 1.03, -0.57],
  );
  headlight.scale.set(1, 0.9, 0.65);
  rod(body, new THREE.Vector3(0.16, 0.46, 0.48), new THREE.Vector3(0.2, 0.55, 0.77), 0.055, chrome);
  rounded(body, [0.1, 0.1, 0.35], 0.03, chrome, [0.2, 0.54, 0.76]);
  addShadow(group, 0.9, length);
  mergeStaticMeshes(body);
  // La carrocería se hornea, salvo las superficies que `setPaint` puede repintar en caliente.
  bakeVehicleMeshes(body, { preserve: [paint, darkPaint] });
  for (const wheel of wheels) bakeVehicleMeshes(wheel.spinner);
  // El conductor se cuelga **después** de hornear: si entrara antes, el horneado recorrería su
  // ancla y la daría por malla de carrocería.
  const driver = withDriver ? addDriver(body, definition, definition.driver, playerDriver) : null;
  return { group, body, wheels, driver };
}

function buildDetailed(
  definition: VehicleDefinition,
  withDriver: boolean,
  playerDriver: PlayerDriverOption,
): VehicleAssembly {
  if (definition.bodyStyle === 'motorcycle')
    return buildMotorcycle(definition, withDriver, playerDriver);

  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const wheels: WheelRig[] = [];
  const { width, length } = definition;
  const style = definition.bodyStyle;
  const van = style === 'van';
  const offroad = style === 'offroad';
  const pickup = style === 'pickup';
  const sport = style === 'sport' || style === 'super';
  const compact = style === 'utility';

  const wheelRadius = offroad ? 0.41 : van ? 0.37 : sport ? 0.31 : compact ? 0.29 : 0.33;
  const wheelWidth = offroad ? 0.27 : van ? 0.23 : 0.2;
  const bodyBase = wheelRadius + (offroad ? 0.3 : 0.2);
  const bodyHeight = van ? 1.0 : offroad ? 0.76 : sport ? 0.49 : compact ? 0.61 : 0.62;
  const bodyTop = bodyBase + bodyHeight;
  const cabinHeight = van ? 0.76 : offroad ? 0.75 : sport ? 0.48 : compact ? 0.64 : 0.65;
  const cabinLength = van ? length * 0.58 : pickup ? length * 0.38 : length * (sport ? 0.43 : 0.47);
  const cabinZ = van ? -length * 0.08 : pickup ? -length * 0.13 : length * 0.035;
  const cabinBottomWidth = width * (van ? 0.84 : 0.8);
  const cabinTopWidth = cabinBottomWidth * (sport ? 0.78 : 0.83);
  const cabinBottomLength = cabinLength;
  const cabinTopLength = cabinLength * (sport ? 0.64 : 0.7);

  const paint = material(definition.paint, 0.3, 0.24, 0.82);
  const roofPaint = material(definition.roof, 0.4, 0.2, 0.45);
  const trimPaint = material(definition.paint, 0.38, 0.2, 0.55);
  const glass = new THREE.MeshPhysicalMaterial({
    color: 0x193441,
    roughness: 0.12,
    metalness: 0.16,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    transparent: true,
    opacity: 0.94,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const chrome = material(0xb9b9b1, 0.28, 0.76);
  const black = material(0x202326, 0.76, 0.18);
  const grille = material(0x171b1d, 0.6, 0.35);
  const lamp = new THREE.MeshPhysicalMaterial({
    color: 0xffe6ae,
    emissive: 0x5c3c13,
    emissiveIntensity: 0.35,
    roughness: 0.2,
    metalness: 0.08,
    clearcoat: 0.8,
  });
  const tail = new THREE.MeshPhysicalMaterial({
    color: 0xc83235,
    emissive: 0x4b090b,
    emissiveIntensity: 0.4,
    roughness: 0.25,
    clearcoat: 0.8,
  });
  const amber = new THREE.MeshPhysicalMaterial({
    color: 0xe89231,
    emissive: 0x4c2105,
    emissiveIntensity: 0.3,
    roughness: 0.24,
    clearcoat: 0.7,
  });

  rounded(body, [width * 0.94, bodyHeight * 0.62, length * 0.92], 0.1, black, [
    0,
    bodyBase + bodyHeight * 0.25,
    0,
  ]);
  rounded(body, [width, bodyHeight * 0.62, length * 0.9], 0.1, paint, [
    0,
    bodyBase + bodyHeight * 0.43,
    0,
  ]);
  rounded(body, [width * 0.97, bodyHeight * 0.33, length * 0.79], 0.08, paint, [
    0,
    bodyTop - bodyHeight * 0.08,
    -length * 0.015,
  ]);

  if (pickup) {
    rounded(body, [width * 0.86, 0.12, length * 0.34], 0.035, roofPaint, [
      0,
      bodyTop + 0.02,
      length * 0.31,
    ]);
    rounded(body, [0.07, 0.36, length * 0.34], 0.025, trimPaint, [
      -width * 0.43,
      bodyTop + 0.17,
      length * 0.31,
    ]);
    rounded(body, [0.07, 0.36, length * 0.34], 0.025, trimPaint, [
      width * 0.43,
      bodyTop + 0.17,
      length * 0.31,
    ]);
    rounded(body, [width * 0.84, 0.3, 0.07], 0.025, trimPaint, [0, bodyTop + 0.13, length * 0.48]);
  } else if (!van) {
    rounded(body, [width * 0.91, 0.13, length * 0.27], 0.05, paint, [
      0,
      bodyTop + 0.015,
      -length * 0.33,
    ]);
    rounded(body, [width * 0.9, 0.16, length * 0.17], 0.05, paint, [0, bodyTop, length * 0.37]);
  }

  const cabin = createCabinGeometry(
    cabinBottomWidth,
    cabinTopWidth,
    cabinBottomLength,
    cabinTopLength,
    bodyTop - 0.02,
    cabinHeight,
    cabinZ,
  );
  addMesh(body, cabin.geometry, van ? roofPaint : paint, [0, 0, 0]);
  const p = cabin.points;
  quad(body, [p.bfl, p.bfr, p.tfr, p.tfl], glass);
  quad(body, [p.brl, p.trl, p.trr, p.brr], glass);
  quad(body, [p.tfl, p.tfr, p.trr, p.trl], van ? roofPaint : paint);

  const leftMidBottom = p.bfl.clone().lerp(p.brl, 0.53);
  const leftMidTop = p.tfl.clone().lerp(p.trl, 0.53);
  const rightMidBottom = p.bfr.clone().lerp(p.brr, 0.53);
  const rightMidTop = p.tfr.clone().lerp(p.trr, 0.53);
  quad(body, [p.bfl, leftMidBottom, leftMidTop, p.tfl], glass);
  quad(body, [leftMidBottom, p.brl, p.trl, leftMidTop], glass);
  quad(body, [rightMidBottom, p.bfr, p.tfr, rightMidTop], glass);
  quad(body, [p.brr, rightMidBottom, rightMidTop, p.trr], glass);
  rod(body, leftMidBottom, leftMidTop, 0.026, black);
  rod(body, rightMidBottom, rightMidTop, 0.026, black);
  rod(body, p.bfl, p.brl, 0.022, chrome);
  rod(body, p.bfr, p.brr, 0.022, chrome);

  for (const side of [-1, 1]) {
    const mirrorBase = new THREE.Vector3(
      side * cabinBottomWidth * 0.48,
      bodyTop + cabinHeight * 0.35,
      cabinZ - cabinLength * 0.3,
    );
    const mirrorTip = mirrorBase.clone().add(new THREE.Vector3(side * 0.18, 0.03, -0.02));
    rod(body, mirrorBase, mirrorTip, 0.018, black);
    rounded(body, [0.19, 0.12, 0.16], 0.045, trimPaint, [mirrorTip.x, mirrorTip.y, mirrorTip.z]);
    rounded(body, [0.035, 0.045, length * 0.58], 0.012, chrome, [
      side * width * 0.505,
      bodyBase + bodyHeight * 0.52,
      0,
    ]);
    rounded(body, [0.07, 0.065, 0.22], 0.018, black, [
      side * width * 0.51,
      bodyBase + bodyHeight * 0.42,
      length * 0.02,
    ]);
    for (const handleZ of [cabinZ + cabinLength * 0.13, cabinZ + cabinLength * 0.48]) {
      rounded(body, [0.026, 0.035, 0.17], 0.008, chrome, [
        side * width * 0.512,
        bodyTop - 0.12,
        handleZ,
      ]);
    }
  }

  const frontZ = -length * 0.5;
  const rearZ = length * 0.5;
  rounded(body, [width * 0.58, 0.2, 0.045], 0.025, grille, [
    0,
    bodyBase + bodyHeight * 0.42,
    frontZ - 0.015,
  ]);
  for (let slat = 0; slat < 5; slat += 1) {
    rounded(body, [width * 0.075, 0.026, 0.052], 0.006, chrome, [
      (slat - 2) * width * 0.105,
      bodyBase + bodyHeight * 0.43,
      frontZ - 0.045,
    ]);
  }
  for (const side of [-1, 1]) {
    rounded(body, [width * 0.24, sport ? 0.13 : 0.17, 0.06], 0.035, lamp, [
      side * width * 0.31,
      bodyBase + bodyHeight * 0.64,
      frontZ - 0.035,
    ]);
    rounded(body, [width * 0.18, 0.19, 0.06], 0.025, tail, [
      side * width * 0.32,
      bodyBase + bodyHeight * 0.61,
      rearZ + 0.03,
    ]);
    rounded(body, [width * 0.09, 0.07, 0.07], 0.015, amber, [
      side * width * 0.45,
      bodyBase + bodyHeight * 0.48,
      frontZ - 0.04,
    ]);
  }
  rounded(body, [width * 0.94, 0.11, 0.13], 0.035, chrome, [0, bodyBase + 0.09, frontZ - 0.035]);
  rounded(body, [width * 0.94, 0.11, 0.13], 0.035, chrome, [0, bodyBase + 0.09, rearZ + 0.035]);
  rounded(body, [width * 0.27, 0.12, 0.025], 0.008, material(0xe5e1cc, 0.65, 0.05), [
    0,
    bodyBase + 0.23,
    frontZ - 0.07,
  ]);
  rounded(body, [width * 0.27, 0.12, 0.025], 0.008, material(0xe5e1cc, 0.65, 0.05), [
    0,
    bodyBase + 0.23,
    rearZ + 0.07,
  ]);
  rounded(body, [width * 0.82, 0.08, 0.07], 0.018, black, [0, bodyBase - 0.02, frontZ - 0.025]);
  rounded(body, [width * 0.82, 0.08, 0.07], 0.018, black, [0, bodyBase - 0.02, rearZ + 0.025]);

  if (sport) {
    rounded(body, [width * 0.66, 0.055, 0.28], 0.02, black, [0, bodyBase - 0.01, frontZ - 0.11]);
    rounded(body, [width * 0.7, 0.07, 0.18], 0.02, roofPaint, [0, bodyTop + 0.18, length * 0.4]);
    rod(
      body,
      new THREE.Vector3(-width * 0.25, bodyTop + 0.04, length * 0.38),
      new THREE.Vector3(-width * 0.25, bodyTop + 0.2, length * 0.4),
      0.025,
      black,
    );
    rod(
      body,
      new THREE.Vector3(width * 0.25, bodyTop + 0.04, length * 0.38),
      new THREE.Vector3(width * 0.25, bodyTop + 0.2, length * 0.4),
      0.025,
      black,
    );
  }
  if (offroad) {
    rounded(body, [width * 1.02, 0.12, length * 0.65], 0.035, roofPaint, [
      0,
      bodyTop + cabinHeight + 0.02,
      cabinZ,
    ]);
    for (const side of [-1, 1]) {
      rounded(body, [0.09, 0.12, length * 0.62], 0.025, black, [
        side * width * 0.48,
        bodyBase + 0.13,
        0,
      ]);
    }
  }
  if (van) {
    for (const side of [-1, 1]) {
      rounded(body, [0.025, 0.48, length * 0.26], 0.008, glass, [
        side * width * 0.505,
        bodyTop + 0.35,
        length * 0.21,
      ]);
    }
  }

  const exhaust = addMesh(body, new THREE.CylinderGeometry(0.055, 0.065, 0.32, 9), chrome, [
    width * 0.31,
    bodyBase,
    rearZ + 0.12,
  ]);
  exhaust.rotation.x = Math.PI / 2;

  for (const side of [-1, 1]) {
    for (const [index, z] of [-length * 0.31, length * 0.31].entries()) {
      wheels.push(
        addWheel(
          group,
          side * width * 0.47,
          wheelRadius,
          z,
          wheelRadius,
          wheelWidth,
          index === 0,
          side,
          offroad,
        ),
      );
    }
  }

  addShadow(group, width, length);
  // Carrocería: una malla fusionada por firma de sombreado; las ruedas se hornean en un pase
  // aparte (2 mallas por rueda → 1) porque giran cada fotograma.
  mergeStaticMeshes(body);
  // La carrocería se hornea, salvo las superficies que `setPaint` puede repintar en caliente.
  bakeVehicleMeshes(body, { preserve: [paint, trimPaint] });
  for (const wheel of wheels) bakeVehicleMeshes(wheel.spinner);
  const driver = withDriver ? addDriver(body, definition, definition.driver, playerDriver) : null;
  return { group, body, wheels, driver };
}

function buildLowPoly(definition: VehicleDefinition): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);
  const paint = material(definition.paint, 0.46, 0.18, 0.35);
  const roof = material(definition.roof, 0.52, 0.12);
  const glass = material(0x233d49, 0.24, 0.25);
  const rubber = material(0x1b1c20, 0.95, 0);
  const motorcycle = definition.bodyStyle === 'motorcycle';
  const height = motorcycle ? 0.46 : definition.bodyStyle === 'van' ? 1.15 : 0.63;
  rounded(body, [definition.width, height, definition.length * 0.86], 0.09, paint, [
    0,
    motorcycle ? 0.65 : 0.66,
    0,
  ]);
  if (!motorcycle) {
    rounded(
      body,
      [
        definition.width * 0.76,
        definition.bodyStyle === 'van' ? 0.72 : 0.5,
        definition.length * 0.43,
      ],
      0.07,
      roof,
      [0, 1.15, definition.length * 0.02],
    );
    rounded(body, [definition.width * 0.66, 0.27, 0.035], 0.015, glass, [
      0,
      1.2,
      -definition.length * 0.21,
    ]);
  }
  const radius = definition.bodyStyle === 'offroad' ? 0.4 : 0.32;
  for (const side of motorcycle ? [0] : [-1, 1]) {
    for (const z of [-definition.length * 0.31, definition.length * 0.31]) {
      const wheel = addMesh(
        group,
        new THREE.CylinderGeometry(radius, radius, motorcycle ? 0.14 : 0.2, 10),
        rubber,
        [side * definition.width * 0.46, radius, z],
      );
      wheel.rotation.z = Math.PI / 2;
    }
  }
  mergeStaticMeshes(group);
  bakeVehicleMeshes(group, { preserve: [paint] });
  return group;
}

function createCockpit(
  definition: VehicleDefinition,
  withDriver: boolean,
): { cockpit: THREE.Group; eye: THREE.Vector3 } {
  const cockpit = new THREE.Group();
  const eye = new THREE.Vector3();
  cockpit.visible = false;
  if (!withDriver) return { cockpit, eye };

  const { width, length } = definition;
  const motorcycle = definition.bodyStyle === 'motorcycle';
  const dashboard = material(0x24252a, 0.82, 0.12);
  const trim = material(0x303238, 0.5, 0.48);
  const chrome = material(0xadb2ae, 0.28, 0.78);
  const instrument = new THREE.MeshStandardMaterial({
    color: 0x14242a,
    emissive: 0x3d8d87,
    emissiveIntensity: 0.36,
    roughness: 0.35,
  });

  if (motorcycle) {
    eye.set(0, 1.47, -0.14);
    rod(
      cockpit,
      new THREE.Vector3(-0.36, 1.17, -0.45),
      new THREE.Vector3(0.36, 1.17, -0.45),
      0.022,
      chrome,
    );
    rod(
      cockpit,
      new THREE.Vector3(-0.36, 1.17, -0.45),
      new THREE.Vector3(-0.38, 1.22, -0.5),
      0.032,
      dashboard,
    );
    rod(
      cockpit,
      new THREE.Vector3(0.36, 1.17, -0.45),
      new THREE.Vector3(0.38, 1.22, -0.5),
      0.032,
      dashboard,
    );
    const clock = addMesh(
      cockpit,
      new THREE.CylinderGeometry(0.07, 0.07, 0.026, 12),
      instrument,
      [0, 1.26, -0.43],
    );
    clock.rotation.x = Math.PI / 2;
    return { cockpit, eye };
  }

  const offroad = definition.bodyStyle === 'offroad';
  const van = definition.bodyStyle === 'van';
  const pickup = definition.bodyStyle === 'pickup';
  const sport = definition.bodyStyle === 'sport' || definition.bodyStyle === 'super';
  const compact = definition.bodyStyle === 'utility';
  const wheelRadius = offroad ? 0.41 : van ? 0.37 : sport ? 0.31 : compact ? 0.29 : 0.33;
  const bodyBase = wheelRadius + (offroad ? 0.3 : 0.2);
  const bodyHeight = van ? 1.0 : offroad ? 0.76 : sport ? 0.49 : compact ? 0.61 : 0.62;
  const bodyTop = bodyBase + bodyHeight;
  const cabinHeight = van ? 0.76 : offroad ? 0.75 : sport ? 0.48 : compact ? 0.64 : 0.65;
  const cabinLength = van ? length * 0.58 : pickup ? length * 0.38 : length * (sport ? 0.43 : 0.47);
  const cabinZ = van ? -length * 0.08 : pickup ? -length * 0.13 : length * 0.035;
  const bottomWidth = width * (van ? 0.84 : 0.8);
  const topWidth = bottomWidth * (sport ? 0.78 : 0.83);
  const topLength = cabinLength * (sport ? 0.64 : 0.7);
  const bottomFrontZ = cabinZ - cabinLength / 2;
  const topFrontZ = cabinZ - topLength / 2;

  eye.set(-width * 0.17, bodyTop + cabinHeight * 0.66, cabinZ - cabinLength * 0.1);

  const dashboardY = bodyTop + cabinHeight * 0.32;
  const dashboardZ = bottomFrontZ + 0.11;
  const dashboardMesh = rounded(cockpit, [bottomWidth * 0.84, 0.17, 0.25], 0.045, dashboard, [
    0,
    dashboardY,
    dashboardZ,
  ]);
  dashboardMesh.rotation.x = -0.1;

  const wheelX = -width * 0.17;
  const wheelY = dashboardY + cabinHeight * 0.22;
  const wheelZ = bottomFrontZ + 0.25;
  const steeringWheel = addMesh(
    cockpit,
    new THREE.TorusGeometry(Math.min(0.2, width * 0.095), 0.018, 6, 18),
    trim,
    [wheelX, wheelY, wheelZ],
  );
  steeringWheel.rotation.x = -0.38;
  rod(
    cockpit,
    new THREE.Vector3(wheelX, wheelY, wheelZ),
    new THREE.Vector3(wheelX, dashboardY, dashboardZ),
    0.024,
    trim,
  );

  const cluster = addMesh(cockpit, new THREE.BoxGeometry(0.2, 0.09, 0.025), instrument, [
    wheelX,
    wheelY + 0.055,
    wheelZ - 0.045,
  ]);
  cluster.rotation.x = -0.2;

  for (const side of [-1, 1]) {
    rod(
      cockpit,
      new THREE.Vector3(side * bottomWidth * 0.44, bodyTop + 0.06, bottomFrontZ),
      new THREE.Vector3(side * topWidth * 0.44, bodyTop + cabinHeight, topFrontZ),
      0.025,
      trim,
    );
  }
  rod(
    cockpit,
    new THREE.Vector3(-bottomWidth * 0.44, bodyTop + 0.07, bottomFrontZ),
    new THREE.Vector3(bottomWidth * 0.44, bodyTop + 0.07, bottomFrontZ),
    0.025,
    trim,
  );
  rod(
    cockpit,
    new THREE.Vector3(-topWidth * 0.44, bodyTop + cabinHeight, topFrontZ),
    new THREE.Vector3(topWidth * 0.44, bodyTop + cabinHeight, topFrontZ),
    0.026,
    trim,
  );
  rounded(cockpit, [0.24, 0.09, 0.06], 0.018, dashboard, [
    0,
    bodyTop + cabinHeight * 0.86,
    cabinZ - cabinLength * 0.3,
  ]);
  return { cockpit, eye };
}

export function buildVehicle(
  definition: VehicleDefinition,
  withDriver = true,
  playerDriver: PlayerDriverOption = false,
): BuiltVehicle {
  const detailed = buildDetailed(definition, withDriver, playerDriver);
  const lod = new THREE.LOD();
  lod.addLevel(detailed.group, 0);
  lod.addLevel(buildLowPoly(definition), 48);
  const { cockpit, eye } = createCockpit(definition, withDriver);
  if (definition.driver?.seatX !== undefined) eye.x = definition.driver.seatX;
  const wrapper = new THREE.Group();
  wrapper.add(lod, cockpit);
  return { ...detailed, group: wrapper, visual: lod, cockpit, eye };
}
