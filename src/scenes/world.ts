import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GraphicsSettings } from '../core/types';
import {
  makeAsphaltTexture,
  makeFacadeEmissiveTexture,
  makeFacadeTexture,
  makeGroundTexture,
  makeSidewalkTexture,
  makeSignTexture,
} from '../core/procedural-textures';
import { WORLD_MARKERS, type WorldMarkerDefinition } from '../data/missions';
import { VEHICLES, type VehicleDefinition } from '../data/vehicles';
import { CrowdSystem } from '../entities/crowd';
import { PolicePursuitSystem } from '../entities/police-pursuit';
import { createHumanoid } from '../entities/humanoid';
import { TrafficSystem } from '../entities/traffic';
import { ExhaustSmokeSystem, type ExhaustEmitterState } from '../entities/exhaust-smoke';
import { createTrafficCar } from '../entities/vehicle';

interface BuildingRecord {
  x: number;
  z: number;
  width: number;
  depth: number;
  height: number;
  color: number;
}

interface MarkerVisual {
  definition: WorldMarkerDefinition;
  root: THREE.Group;
  ring: THREE.Mesh;
  beamMaterial: THREE.MeshBasicMaterial;
}

interface PoliceCar {
  root: THREE.Group;
  red: THREE.Mesh;
  blue: THREE.Mesh;
  phase: number;
  definition: VehicleDefinition;
  exhaust: ExhaustEmitterState;
}

interface RainData {
  points: THREE.Points;
  positions: Float32Array;
  elapsed: number;
}

const ROAD_POSITIONS = [-72, -36, 0, 36, 72];
const CITY_LIMIT = 105;
const POI_POSITIONS = WORLD_MARKERS.map(({ x, z }) => ({ x, z }));

function standard(color: number, roughness = 0.92): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

function basic(color: number, opacity = 1): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color,
    transparent: opacity < 1,
    opacity,
    side: THREE.DoubleSide,
  });
}

function addBox(
  parent: THREE.Object3D,
  size: [number, number, number],
  color: number | THREE.Material,
  position: [number, number, number],
  options: { castShadow?: boolean; receiveShadow?: boolean; rotationY?: number } = {},
): THREE.Mesh {
  const material = typeof color === 'number' ? standard(color) : color;
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (options.rotationY !== undefined) mesh.rotation.y = options.rotationY;
  mesh.castShadow = options.castShadow ?? false;
  mesh.receiveShadow = options.receiveShadow ?? true;
  mesh.frustumCulled = true;
  parent.add(mesh);
  return mesh;
}

/** Copa de árbol con irregularidad orgánica: esfera icosaédrica con ruido radial estable. */
function createOrganicCrownGeometry(): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1, 3);
  base.deleteAttribute('normal');
  base.deleteAttribute('uv');
  // Fusiona vértices duplicados para que las normales sean suaves y no facetadas.
  const geometry = mergeVertices(base);
  base.dispose();
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const vertex = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    vertex.fromBufferAttribute(position, index);
    const seed = Math.sin(vertex.x * 12.9898 + vertex.y * 78.233 + vertex.z * 37.719) * 43758.5453;
    const noise = (seed - Math.floor(seed)) * 2 - 1;
    const lobes = Math.sin(vertex.x * 5.1) * 0.5 + Math.cos(vertex.z * 4.3 + vertex.y * 2.2) * 0.5;
    vertex.multiplyScalar(1 + noise * 0.1 + lobes * 0.07);
    position.setXYZ(index, vertex.x, vertex.y, vertex.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

export class World {
  readonly scene = new THREE.Scene();
  readonly crowd: CrowdSystem;
  readonly traffic: TrafficSystem;
  readonly exhaust = new ExhaustSmokeSystem();
  private readonly pursuit: PolicePursuitSystem;
  private readonly buildingBounds: BuildingRecord[] = [];
  private readonly treeBounds: Array<{ x: number; z: number; radius: number }> = [];
  private readonly markerVisuals = new Map<string, MarkerVisual>();
  private readonly policeCars: PoliceCar[] = [];
  private readonly rain: RainData;
  private readonly sun: THREE.DirectionalLight;
  private readonly ambient: THREE.HemisphereLight;
  private readonly worldRoot = new THREE.Group();
  private readonly clockLabel = { hours: 16, minutes: 0 };
  private elapsed = 0;
  private settings: GraphicsSettings;
  private activeMarker = 'mechanic';
  private readonly dayColor = new THREE.Color(0x91b8c4);
  private readonly nightColor = new THREE.Color(0x121526);
  private readonly dayFog = new THREE.Color(0xb6c3b3);
  private readonly nightFog = new THREE.Color(0x27263a);
  private buildingMaterials: THREE.MeshStandardMaterial[] = [];
  private lampMaterial: THREE.MeshStandardMaterial | null = null;
  private readonly follow = new THREE.Vector3();
  private nightness = 0;
  private readonly sunOffset = new THREE.Vector3(-40, 62, 26);

  constructor(settings: GraphicsSettings) {
    this.settings = settings;
    this.scene.background = this.dayColor.clone();
    this.scene.fog = new THREE.Fog(this.dayFog.clone(), 28, settings.drawDistance);
    this.scene.add(this.worldRoot);

    this.ambient = new THREE.HemisphereLight(0xd5e4df, 0x67533e, 1.05);
    this.scene.add(this.ambient);
    this.sun = new THREE.DirectionalLight(0xffdfad, 2.15);
    this.scene.environmentIntensity = 0.72;
    this.sun.position.set(-40, 62, 26);
    this.sun.castShadow = settings.shadows !== 'off';
    this.applyShadowSettings(settings);
    // Cámara de sombra de rango corto que sigue al jugador: sombras nítidas donde se mira.
    this.sun.shadow.camera.left = -46;
    this.sun.shadow.camera.right = 46;
    this.sun.shadow.camera.top = 46;
    this.sun.shadow.camera.bottom = -46;
    this.sun.shadow.camera.near = 8;
    this.sun.shadow.camera.far = 170;
    this.sun.shadow.bias = -0.00035;
    this.sun.shadow.normalBias = 0.035;
    this.sun.shadow.radius = 2.5;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    this.buildGroundAndRoads();
    this.buildCityBlocks();
    this.buildLandmarks();
    this.buildVegetation();
    this.buildStreetFurniture();
    this.buildMarkers();

    this.traffic = new TrafficSystem();
    this.scene.add(this.traffic.root);
    this.scene.add(this.exhaust.points);
    this.pursuit = new PolicePursuitSystem();
    this.scene.add(this.pursuit.root);
    this.crowd = new CrowdSystem();
    this.scene.add(this.crowd.root);
    this.setSettings(settings);
    this.rain = this.createRain();
    this.scene.add(this.rain.points);
    this.createPoliceCars();
  }

  get timeLabel(): string {
    return `${String(this.clockLabel.hours).padStart(2, '0')}:${String(this.clockLabel.minutes).padStart(2, '0')}`;
  }

  get isNight(): boolean {
    return this.clockLabel.hours >= 21 || this.clockLabel.hours < 7;
  }

  get weather(): 'clear' | 'rain' | 'night' {
    if (this.elapsed % 105 > 72) return 'rain';
    return this.isNight ? 'night' : 'clear';
  }

  setSettings(settings: GraphicsSettings): void {
    const previousTextureQuality = this.settings.textureQuality;
    this.settings = { ...settings };
    if (previousTextureQuality !== settings.textureQuality && this.buildingMaterials.length) {
      this.replaceFacadeTextures(settings.textureQuality);
    }
    this.traffic.setDensity(settings.trafficDensity);
    this.crowd.setDensity(settings.pedestrianDensity);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.far = settings.drawDistance;
    this.sun.castShadow = settings.shadows !== 'off';
    this.applyShadowSettings(settings);
  }

  private applyShadowSettings(settings: GraphicsSettings): void {
    const size = settings.shadows === 'pcf' ? 2048 : settings.shadows === 'basic' ? 1024 : 512;
    if (this.sun.shadow.map && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.map.dispose();
      this.sun.shadow.map = null;
    }
    this.sun.shadow.mapSize.set(size, size);
  }

  /** Iluminación actual para la capa de post-proceso (dirección hacia el sol, color, noche). */
  get atmosphere(): {
    sunDirection: THREE.Vector3;
    sunColor: THREE.Color;
    fogColor: THREE.Color;
    nightness: number;
  } {
    return {
      sunDirection: this.sunOffset.clone(),
      sunColor: this.sun.color,
      fogColor: this.scene.fog instanceof THREE.Fog ? this.scene.fog.color : this.dayFog,
      nightness: this.nightness,
    };
  }

  add(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  update(
    delta: number,
    playerPosition: THREE.Vector3,
    heat: number,
    options?: { colliderRadius?: number; onPedestrianKilled?: () => void },
  ): void {
    this.elapsed += delta;
    this.follow.set(playerPosition.x, 0, playerPosition.z);
    this.sun.target.position.copy(this.follow);
    this.traffic.update(delta, this.exhaust, playerPosition);
    this.crowd.update(
      delta,
      { x: playerPosition.x, z: playerPosition.z, radius: options?.colliderRadius },
      (x, z) => this.canMoveTo(x, z, 0.3),
      options?.onPedestrianKilled,
    );
    this.updateClockAndLighting();
    this.traffic.setDensity(this.settings.trafficDensity * (this.isNight ? 0.45 : 1));
    this.updateMarkers();
    this.updateRain(delta, playerPosition);
    this.updatePolice(delta, playerPosition, heat);
    this.pursuit.update(delta, playerPosition, heat);
    this.exhaust.update(delta);
  }

  setActiveMarker(markerId: string): void {
    this.activeMarker = markerId;
    for (const [id, visual] of this.markerVisuals) {
      const isActive = id === markerId;
      visual.beamMaterial.opacity = isActive ? 0.2 : 0.065;
      visual.ring.scale.setScalar(isActive ? 1.15 : 0.82);
    }
  }

  markerPosition(markerId: string): THREE.Vector3 | null {
    const visual = this.markerVisuals.get(markerId);
    return visual ? new THREE.Vector3(visual.definition.x, 0, visual.definition.z) : null;
  }

  nearestMarker(
    position: THREE.Vector3,
  ): { marker: WorldMarkerDefinition; distance: number } | null {
    let nearest: { marker: WorldMarkerDefinition; distance: number } | null = null;
    for (const marker of WORLD_MARKERS) {
      const distance = Math.hypot(marker.x - position.x, marker.z - position.z);
      if (!nearest || distance < nearest.distance) nearest = { marker, distance };
    }
    return nearest;
  }

  canMoveTo(x: number, z: number, radius = 0.52): boolean {
    if (Math.abs(x) > CITY_LIMIT || z > CITY_LIMIT || z < -100) return false;
    for (const building of this.buildingBounds) {
      const nearestX = Math.max(
        building.x - building.width / 2,
        Math.min(x, building.x + building.width / 2),
      );
      const nearestZ = Math.max(
        building.z - building.depth / 2,
        Math.min(z, building.z + building.depth / 2),
      );
      if (Math.hypot(x - nearestX, z - nearestZ) < radius) return false;
    }
    for (const tree of this.treeBounds) {
      if (Math.hypot(x - tree.x, z - tree.z) < radius + tree.radius) return false;
    }
    return true;
  }

  vehicleCollision(x: number, z: number, radius: number): boolean {
    if (this.traffic.collides(x, z, radius)) return true;
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      if (Math.hypot(police.root.position.x - x, police.root.position.z - z) < radius + 1.02) {
        return true;
      }
    }
    return false;
  }

  nearestPoliceDistance(position: THREE.Vector3): number {
    let nearest = Number.POSITIVE_INFINITY;
    for (const police of this.policeCars) {
      if (!police.root.visible) continue;
      nearest = Math.min(nearest, police.root.position.distanceTo(position));
    }
    return nearest;
  }

  policePositions(): Array<{ x: number; z: number }> {
    return this.policeCars
      .filter((police) => police.root.visible)
      .map((police) => ({ x: police.root.position.x, z: police.root.position.z }));
  }

  scarePedestrians(x: number, z: number): boolean {
    return this.crowd.scareNear(x, z);
  }

  crimeReported(position: THREE.Vector3): void {
    this.policeCars.forEach((police, index) => {
      police.root.visible = true;
      police.root.position.set(position.x + (index ? -26 : 24), 0, position.z + (index ? 22 : -24));
      police.phase = index * 1.7;
    });
  }

  dispose(): void {
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    this.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Points)) return;
      geometries.add(object.geometry);
      const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
      objectMaterials.forEach((material) => materials.add(material));
    });
    geometries.forEach((geometry) => geometry.dispose());
    const textures = new Set<THREE.Texture>();
    materials.forEach((material) => {
      const mapped = material as THREE.MeshStandardMaterial;
      if (mapped.map) textures.add(mapped.map);
      if (mapped.bumpMap) textures.add(mapped.bumpMap);
      if (mapped.emissiveMap) textures.add(mapped.emissiveMap);
      material.dispose();
    });
    textures.forEach((texture) => texture.dispose());
    this.exhaust.dispose();
    this.sun.shadow.map?.dispose();
  }

  private buildGroundAndRoads(): void {
    const groundMaterial = standard(0xffffff);
    groundMaterial.map = makeGroundTexture(this.settings.textureQuality);
    groundMaterial.roughness = 1;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(232, 232), groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.08, 0);
    ground.receiveShadow = true;
    this.worldRoot.add(ground);

    const roadXMaterial = standard(0xffffff);
    roadXMaterial.map = makeAsphaltTexture(this.settings.textureQuality, true);
    roadXMaterial.roughness = 0.96;
    const roadZMaterial = standard(0xffffff);
    roadZMaterial.map = makeAsphaltTexture(this.settings.textureQuality, false);
    roadZMaterial.roughness = 0.96;
    const sidewalkXMaterial = standard(0xffffff);
    sidewalkXMaterial.map = makeSidewalkTexture(this.settings.textureQuality, true);
    const sidewalkZMaterial = standard(0xffffff);
    sidewalkZMaterial.map = makeSidewalkTexture(this.settings.textureQuality, false);
    const roadWidth = 9.5;
    for (const line of ROAD_POSITIONS) {
      addBox(this.worldRoot, [220, 0.055, roadWidth], roadXMaterial, [0, 0.005, line]);
      addBox(this.worldRoot, [roadWidth, 0.055, 220], roadZMaterial, [line, 0.005, 0]);
      for (const side of [-1, 1]) {
        const offset = roadWidth / 2 + 1.55;
        addBox(this.worldRoot, [220, 0.11, 2.7], sidewalkXMaterial, [
          0,
          0.025,
          line + offset * side,
        ]);
        addBox(this.worldRoot, [2.7, 0.11, 220], sidewalkZMaterial, [
          line + offset * side,
          0.025,
          0,
        ]);
        addBox(this.worldRoot, [220, 0.15, 0.16], standard(0x9d947f), [
          0,
          0.07,
          line + side * (roadWidth / 2 + 0.12),
        ]);
        addBox(this.worldRoot, [0.16, 0.15, 220], standard(0x9d947f), [
          line + side * (roadWidth / 2 + 0.12),
          0.07,
          0,
        ]);
      }
    }

    const dashes: Array<{ x: number; z: number; yaw: number }> = [];
    for (const line of ROAD_POSITIONS) {
      for (let offset = -104; offset < 104; offset += 8) {
        if (ROAD_POSITIONS.some((cross) => Math.abs(offset - cross) < 8)) continue;
        dashes.push({ x: offset, z: line, yaw: 0 });
        dashes.push({ x: line, z: offset, yaw: Math.PI / 2 });
      }
    }
    const dashMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.8, 0.025, 0.11),
      standard(0xd8cda9),
      dashes.length,
    );
    const dashObject = new THREE.Object3D();
    dashes.forEach((dash, index) => {
      dashObject.position.set(dash.x, 0.055, dash.z);
      dashObject.rotation.y = dash.yaw;
      dashObject.updateMatrix();
      dashMesh.setMatrixAt(index, dashObject.matrix);
    });
    dashMesh.receiveShadow = true;
    dashMesh.frustumCulled = true;
    this.worldRoot.add(dashMesh);

    const crosswalkTransforms: Array<{ x: number; z: number; yaw: number }> = [];
    for (const x of ROAD_POSITIONS) {
      for (const z of ROAD_POSITIONS) {
        for (const side of [-1, 1]) {
          for (let stripe = -3; stripe <= 3; stripe += 1) {
            crosswalkTransforms.push({
              x: x + side * 6.2 + stripe * 0.48,
              z,
              yaw: 0,
            });
            crosswalkTransforms.push({
              x,
              z: z + side * 6.2 + stripe * 0.48,
              yaw: Math.PI / 2,
            });
          }
        }
      }
    }
    const crosswalks = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.9, 0.025, 0.28),
      standard(0xd7d3bd),
      crosswalkTransforms.length,
    );
    crosswalkTransforms.forEach((entry, index) => {
      dashObject.position.set(entry.x, 0.062, entry.z);
      dashObject.rotation.y = entry.yaw;
      dashObject.updateMatrix();
      crosswalks.setMatrixAt(index, dashObject.matrix);
    });
    crosswalks.receiveShadow = true;
    this.worldRoot.add(crosswalks);

    // La plaza conserva el punto de encuentro, pero con pavimento y fuente más cuidados.
    addBox(this.worldRoot, [19, 0.13, 19], standard(0xc5b493), [0, 0.055, 0]);
    for (let line = -8; line <= 8; line += 2) {
      addBox(this.worldRoot, [0.035, 0.015, 18.4], standard(0xaa9a7d), [line, 0.13, 0]);
      addBox(this.worldRoot, [18.4, 0.015, 0.035], standard(0xaa9a7d), [0, 0.13, line]);
    }
    const fountain = new THREE.Mesh(
      new THREE.CylinderGeometry(1.25, 1.6, 0.52, 12),
      standard(0x77716c),
    );
    fountain.position.set(2.5, 0.36, -2.4);
    fountain.castShadow = true;
    this.worldRoot.add(fountain);
    const fountainRim = new THREE.Mesh(
      new THREE.TorusGeometry(1.28, 0.12, 6, 18),
      standard(0x969087),
    );
    fountainRim.rotation.x = Math.PI / 2;
    fountainRim.position.set(2.5, 0.64, -2.4);
    this.worldRoot.add(fountainRim);
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(1.08, 1.08, 0.07, 18),
      new THREE.MeshPhysicalMaterial({
        color: 0x438d94,
        roughness: 0.16,
        metalness: 0.12,
        clearcoat: 0.8,
        transparent: true,
        opacity: 0.88,
      }),
    );
    water.position.set(2.5, 0.63, -2.4);
    this.worldRoot.add(water);

    addBox(this.worldRoot, [13, 0.06, 40], roadXMaterial, [0, 0.02, -89]);
    for (let x = -5; x <= 5; x += 2) {
      addBox(this.worldRoot, [0.15, 0.035, 3], standard(0xd6c278), [x, 0.08, -75]);
    }
  }

  private buildCityBlocks(): void {
    const records: BuildingRecord[] = [];
    let seed = 13;
    const random = (): number => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    const centers = [-54, -18, 18, 54];
    for (const x of centers) {
      for (const z of centers) {
        if (POI_POSITIONS.some((point) => Math.hypot(point.x - x, point.z - z) < 18)) continue;
        const placement = [
          { x: x - 7, z: z + 5, width: 11 + random() * 2, depth: 12 + random() * 2 },
          { x: x + 7, z: z - 5, width: 10 + random() * 2, depth: 12 + random() * 2 },
        ];
        for (const entry of placement) {
          records.push({
            ...entry,
            height: 7.5 + Math.floor(random() * 6) * 1.9,
            color: records.length % 7,
          });
        }
      }
    }
    this.buildingBounds.push(...records);
    if (!records.length) return;

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const variantCount = 7;
    this.buildingMaterials = Array.from({ length: variantCount }, (_, variant) => {
      const facade = makeFacadeTexture(this.settings.textureQuality, variant);
      return new THREE.MeshStandardMaterial({
        map: facade,
        emissiveMap: makeFacadeEmissiveTexture(this.settings.textureQuality, variant),
        emissive: 0xffb866,
        emissiveIntensity: 0,
        roughness: 0.9,
        metalness: 0.01,
      });
    });
    const roofMaterial = standard(0x777168);
    roofMaterial.roughness = 1;
    const object = new THREE.Object3D();
    for (let variant = 0; variant < variantCount; variant += 1) {
      const subset = records
        .map((record, index) => ({ record, index }))
        .filter(({ index }) => index % variantCount === variant);
      if (!subset.length) continue;
      const facade = this.buildingMaterials[variant];
      const buildings = new THREE.InstancedMesh(
        cube,
        [facade, facade, roofMaterial, roofMaterial, facade, facade],
        subset.length,
      );
      buildings.castShadow = true;
      buildings.receiveShadow = true;
      subset.forEach(({ record }, index) => {
        object.position.set(record.x, record.height / 2, record.z);
        object.scale.set(record.width, record.height, record.depth);
        object.rotation.set(0, 0, 0);
        object.updateMatrix();
        buildings.setMatrixAt(index, object.matrix);
      });
      buildings.instanceMatrix.needsUpdate = true;
      buildings.frustumCulled = true;
      this.worldRoot.add(buildings);
    }

    const windows: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    const balconies: Array<{ x: number; y: number; z: number; yaw: number }> = [];
    for (const [buildingIndex, building] of records.entries()) {
      for (let y = 2.2; y < building.height - 0.8; y += 2.25) {
        for (let x = -building.width / 2 + 1.4; x < building.width / 2 - 0.8; x += 2.7) {
          windows.push({
            x: building.x + x,
            y,
            z: building.z - building.depth / 2 - 0.055,
            yaw: Math.PI,
          });
          windows.push({
            x: building.x + x,
            y,
            z: building.z + building.depth / 2 + 0.055,
            yaw: 0,
          });
          if ((buildingIndex + Math.round(y)) % 7 === 0) {
            balconies.push({
              x: building.x + x,
              y: y - 0.62,
              z: building.z - building.depth / 2 - 0.35,
              yaw: 0,
            });
          }
        }
        for (let z = -building.depth / 2 + 1.5; z < building.depth / 2 - 0.8; z += 2.8) {
          windows.push({
            x: building.x - building.width / 2 - 0.055,
            y,
            z: building.z + z,
            yaw: -Math.PI / 2,
          });
          windows.push({
            x: building.x + building.width / 2 + 0.055,
            y,
            z: building.z + z,
            yaw: Math.PI / 2,
          });
        }
      }
    }
    const glassMaterial = new THREE.MeshStandardMaterial({
      color: 0x29434e,
      roughness: 0.32,
      metalness: 0.28,
    });
    const windowMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.9, 0.98, 0.075),
      glassMaterial,
      windows.length,
    );
    windows.forEach((window, index) => {
      object.position.set(window.x, window.y, window.z);
      object.rotation.set(0, window.yaw, 0);
      object.scale.set(1, 1, 1);
      object.updateMatrix();
      windowMesh.setMatrixAt(index, object.matrix);
    });
    windowMesh.frustumCulled = true;
    this.worldRoot.add(windowMesh);

    if (balconies.length) {
      const balconyMesh = new THREE.InstancedMesh(
        new THREE.BoxGeometry(1.5, 0.11, 0.75),
        standard(0x55544f),
        balconies.length,
      );
      balconies.forEach((balcony, index) => {
        object.position.set(balcony.x, balcony.y, balcony.z);
        object.rotation.set(0, balcony.yaw, 0);
        object.updateMatrix();
        balconyMesh.setMatrixAt(index, object.matrix);
      });
      balconyMesh.castShadow = true;
      balconyMesh.receiveShadow = true;
      this.worldRoot.add(balconyMesh);
    }

    const rooftop = new THREE.Group();
    for (const [index, building] of records.entries()) {
      if (index % 4 !== 0) continue;
      addBox(
        rooftop,
        [building.width * 0.5, 1.2, building.depth * 0.28],
        standard(index % 2 ? 0x918875 : 0x73766f),
        [building.x + 0.7, building.height + 0.6, building.z],
      );
      addBox(rooftop, [0.12, 1.8, 0.12], standard(0x55565a), [
        building.x - building.width * 0.25,
        building.height + 0.9,
        building.z,
      ]);
    }
    this.worldRoot.add(rooftop);
  }

  private buildLandmarks(): void {
    // Taller nodos reconocibles; el resto de la ciudad conserva una silueta baja y legible.
    const workshop = this.addLandmarkBuilding(-16, 13, 11, 7.5, 8.5, 0x966746);
    addBox(workshop, [11.4, 0.28, 7.9], 0x574e49, [-16, 8.1, 13]);
    addBox(workshop, [3.4, 3.7, 0.18], 0x465055, [-15, 1.95, 9.2]);
    addBox(workshop, [1.4, 2.2, 0.08], 0xe2b54f, [-10.5, 1.2, 9.1]);
    this.addSign('TALLER LOLO', -16, 5.7, 9.08, 5.5, 1.05, Math.PI, '#f1d393', '#763f32');

    const orphanage = this.addLandmarkBuilding(-43, 8, -47, 10, 9, 0xb18b72);
    addBox(orphanage, [3.5, 2.6, 0.1], 0x43555c, [-43, 1.5, -52.1]);
    addBox(orphanage, [2.2, 1.3, 0.12], 0xd8c58d, [-43, 8.7, -47]);
    addBox(orphanage, [0.28, 1.5, 0.28], 0x608177, [-47, 0.8, -42]);
    addBox(orphanage, [0.28, 1.5, 0.28], 0x608177, [-39, 0.8, -42]);
    this.addSign('HOGAR SANTA MARÍA', -43, 5.4, -52.05, 5.2, 0.95, Math.PI, '#f1dfb3', '#526b64');

    const eastWorkshop = this.addLandmarkBuilding(38, 9, 32, 11, 8, 0x866c55);
    addBox(eastWorkshop, [3.4, 3.9, 0.18], 0x3e4b4f, [38, 1.95, 26.9]);
    addBox(eastWorkshop, [1.6, 2.1, 0.08], 0xe0b153, [31.8, 1.2, 27]);
    this.addSign('RECAMBIOS · PINTURA', 38, 5.5, 26.88, 5.8, 0.95, Math.PI, '#efd18a', '#514d49');

    // Mercado abierto con toldo, cajones y fruta geométrica.
    const stall = new THREE.Group();
    addBox(stall, [4.2, 0.2, 1.55], 0x654739, [-29, 1.03, -20]);
    addBox(stall, [4.9, 0.19, 2.3], 0xe6bc58, [-29, 2.7, -20]);
    for (let stripe = 0; stripe < 5; stripe += 1) {
      addBox(stall, [0.45, 0.22, 2.34], stripe % 2 ? 0xf3e1bd : 0xb64d53, [
        -31 + stripe * 1.05,
        2.67,
        -20,
      ]);
    }
    addBox(stall, [0.35, 2.1, 0.35], 0x574941, [-30.7, 1.8, -20.75]);
    addBox(stall, [0.35, 2.1, 0.35], 0x574941, [-27.3, 1.8, -20.75]);
    for (let item = 0; item < 8; item += 1) {
      const colors = [0xc94641, 0xd6a441, 0x6c8d54, 0xd0c58f];
      const fruit = new THREE.Mesh(
        new THREE.IcosahedronGeometry(0.22, 0),
        standard(colors[item % colors.length]),
      );
      fruit.position.set(-30.5 + (item % 4) * 0.72, 1.28, -20 + Math.floor(item / 4) * 0.46);
      stall.add(fruit);
    }
    this.worldRoot.add(stall);
    this.addSign('PUESTO DE LA PURI', -29, 3.28, -20, 4.4, 0.72, 0, '#f5dfad', '#9a4b43');

    // Desguace: coches donantes, bidones y una valla abierta hacia la calle.
    const yard = new THREE.Group();
    for (const [x, z, color] of [
      [32, -31, 0x798274],
      [42, -31, 0x9e7659],
      [43, -21, 0x57717a],
    ] as Array<[number, number, number]>) {
      addBox(yard, [3.3, 0.58, 5.1], color, [x, 0.52, z]);
      addBox(yard, [2.6, 0.42, 2.2], 0x37363d, [x, 0.98, z]);
    }
    for (const x of [29, 34, 39, 44, 49]) {
      addBox(yard, [0.15, 1.2, 0.15], 0x777166, [x, 0.6, -36]);
      addBox(yard, [0.15, 1.2, 0.15], 0x777166, [x, 0.6, -18]);
    }
    addBox(yard, [20, 0.12, 0.12], 0x787369, [39, 1.05, -36]);
    addBox(yard, [20, 0.12, 0.12], 0x787369, [39, 1.05, -18]);
    this.worldRoot.add(yard);
    this.addSign('DESGUACE JULIÁN', 39, 2.3, -36, 6.4, 1.05, 0, '#f0d29b', '#4e5d59');

    // Bancos, farolas y cubos visten la plaza sin texturas externas.
    for (const [x, z] of [
      [-5, 4],
      [6, 5],
      [-6, -6],
      [6, -6],
    ] as Array<[number, number]>) {
      addBox(this.worldRoot, [2.2, 0.22, 0.58], 0x6e5543, [x, 0.63, z]);
      addBox(this.worldRoot, [0.12, 0.62, 0.14], 0x47464b, [x - 0.8, 0.31, z]);
      addBox(this.worldRoot, [0.12, 0.62, 0.14], 0x47464b, [x + 0.8, 0.31, z]);
    }
  }

  private addLandmarkBuilding(
    x: number,
    width: number,
    z: number,
    depth: number,
    height: number,
    color: number,
  ): THREE.Group {
    const group = new THREE.Group();
    addBox(group, [width, height, depth], color, [x, height / 2, z]);
    addBox(group, [width * 1.04, 0.5, depth * 1.04], 0x4b494b, [x, height + 0.22, z]);
    for (const side of [-1, 1]) {
      for (let level = 1; level < Math.floor(height / 2.6); level += 1) {
        addBox(group, [1.35, 1.1, 0.08], 0x3c5057, [
          x + side * width * 0.27,
          level * 2.4,
          z - depth / 2 - 0.06,
        ]);
      }
    }
    this.worldRoot.add(group);
    this.buildingBounds.push({ x, z, width, depth, height, color });
    return group;
  }

  private buildVegetation(): void {
    const treeSpots: Array<{ x: number; z: number; scale: number; tint: number }> = [];
    for (const road of ROAD_POSITIONS) {
      for (let index = -3; index <= 3; index += 1) {
        const x = index * 24;
        for (const side of [-1, 1]) {
          const z = road + side * 8.3;
          if (Math.hypot(x + 29, z + 20) < 12 || Math.hypot(x + 34, z + 39) < 10) continue;
          treeSpots.push({
            x,
            z,
            scale: 0.75 + ((index + 5) % 4) * 0.12,
            tint: 0x4a7454 + ((index + 3) % 3) * 0x080800,
          });
        }
      }
    }
    const trunk = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.18, 0.24, 1.55, 6),
      standard(0x68503a),
      treeSpots.length,
    );
    const crown = new THREE.InstancedMesh(
      createOrganicCrownGeometry(),
      new THREE.MeshStandardMaterial({ roughness: 0.96 }),
      treeSpots.length,
    );
    const trunkObject = new THREE.Object3D();
    const crownObject = new THREE.Object3D();
    treeSpots.forEach((spot, index) => {
      this.treeBounds.push({ x: spot.x, z: spot.z, radius: 0.34 * spot.scale });
      trunkObject.position.set(spot.x, 0.78 * spot.scale, spot.z);
      trunkObject.scale.set(spot.scale, spot.scale, spot.scale);
      trunkObject.updateMatrix();
      trunk.setMatrixAt(index, trunkObject.matrix);
      crownObject.position.set(spot.x, 2.25 * spot.scale, spot.z);
      crownObject.scale.set(1.35 * spot.scale, 1.55 * spot.scale, 1.35 * spot.scale);
      crownObject.updateMatrix();
      crown.setMatrixAt(index, crownObject.matrix);
      crown.setColorAt(index, new THREE.Color(spot.tint));
    });
    trunk.frustumCulled = true;
    crown.frustumCulled = true;
    this.worldRoot.add(trunk, crown);
  }

  private buildStreetFurniture(): void {
    const lampSpots: Array<{ x: number; z: number; yaw: number }> = [];
    for (const road of ROAD_POSITIONS) {
      for (let position = -84; position <= 84; position += 28) {
        if (Math.hypot(position, road) < 13) continue;
        lampSpots.push({ x: position, z: road - 6.15, yaw: 0 });
        lampSpots.push({ x: road + 6.15, z: position, yaw: Math.PI / 2 });
      }
    }
    const poleMaterial = standard(0x3d4647, 0.62);
    const poles = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.055, 0.11, 4.8, 6),
      poleMaterial,
      lampSpots.length,
    );
    const lampHeadGeometry = new THREE.BoxGeometry(0.38, 0.17, 0.24);
    this.lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xe6d4a7,
      emissive: 0xffb45d,
      emissiveIntensity: 0,
      roughness: 0.4,
    });
    const lamps = new THREE.InstancedMesh(lampHeadGeometry, this.lampMaterial, lampSpots.length);
    const object = new THREE.Object3D();
    lampSpots.forEach((spot, index) => {
      object.position.set(spot.x, 2.4, spot.z);
      object.rotation.set(0, spot.yaw, 0);
      object.scale.set(1, 1, 1);
      object.updateMatrix();
      poles.setMatrixAt(index, object.matrix);
      object.position.set(spot.x, 4.78, spot.z);
      object.updateMatrix();
      lamps.setMatrixAt(index, object.matrix);
    });
    poles.castShadow = true;
    this.worldRoot.add(poles, lamps);

    const shopNames = ['BAR', 'ESTANCO', 'FARMACIA', 'ULTRAMARINOS', 'PANADERÍA', 'CERVECERÍA'];
    let shopIndex = 0;
    for (const [index, building] of this.buildingBounds.entries()) {
      if (index % 4 !== 0 || shopIndex >= shopNames.length * 2) continue;
      const front = building.z - building.depth / 2;
      const name = shopNames[shopIndex % shopNames.length];
      const colors =
        name === 'FARMACIA'
          ? { fg: '#e7f0d5', bg: '#39705a' }
          : name === 'ESTANCO'
            ? { fg: '#f5d891', bg: '#875331' }
            : { fg: '#f1d6a0', bg: shopIndex % 2 ? '#344e55' : '#85453e' };
      this.addSign(
        name,
        building.x,
        2.65,
        front - 0.07,
        Math.min(4.6, building.width * 0.55),
        0.85,
        Math.PI,
        colors.fg,
        colors.bg,
      );
      addBox(
        this.worldRoot,
        [Math.min(4.4, building.width * 0.52), 0.16, 1.1],
        shopIndex % 2 ? 0xd6c6a2 : 0xa84f47,
        [building.x, 3.25, front - 0.52],
      );
      shopIndex += 1;
    }

    for (const [index, position] of [
      [-33, -12],
      [-20, -40],
      [15, -27],
      [45, 8],
      [65, -42],
      [-58, 42],
    ].entries()) {
      const container = new THREE.Group();
      addBox(container, [1.15, 0.9, 0.72], index % 2 ? 0x3f6e62 : 0x42617b, [0, 0.55, 0]);
      addBox(container, [1.2, 0.1, 0.77], 0x2d3538, [0, 1.03, 0]);
      container.position.set(position[0], 0, position[1]);
      container.rotation.y = (index % 3) * 0.4;
      this.worldRoot.add(container);
    }
  }

  private addSign(
    text: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    rotationY: number,
    foreground: string,
    background: string,
  ): void {
    const texture = makeSignTexture(text, foreground, background);
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(width, height),
      new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }),
    );
    sign.position.set(x, y, z);
    sign.rotation.y = rotationY;
    this.worldRoot.add(sign);
  }

  private buildMarkers(): void {
    // Fachadas sencillas y puntos de servicio, colocados junto a las calles.
    for (const [x, z, label, color] of [
      [13, 43, 'BANCO CENTRAL', 0x8b8274],
      [13, -29, 'JOYERÍA LUNA', 0x9c7c74],
      [-45, 11, 'TALLER PACO', 0x886452],
    ] as Array<[number, number, string, number]>) {
      this.addLandmarkBuilding(x, 7, z, 6, 6, color);
      this.addSign(label, x, 4, z - 3.06, 5.5, 0.8, 0, '#f4deb2', '#453d39');
    }
    addBox(this.worldRoot, [1.2, 2, 0.8], 0xc84f3c, [39, 1, 7]);
    addBox(this.worldRoot, [0.8, 0.55, 0.06], 0xe4d9b9, [39, 1.55, 6.58]);
    this.addSign('GASOLINA', 39, 3.6, 7, 3.5, 0.7, 0, '#f6e8c9', '#a34132');
    for (const [x, z, jacket] of [
      [36, 42, 0x5d6f48],
      [-36, 36, 0x9b6550],
    ] as Array<[number, number, number]>) {
      const npc = createHumanoid({ jacket });
      npc.root.position.set(x + 1.5, 0, z + 1.5);
      this.worldRoot.add(npc.root);
    }
    for (const definition of WORLD_MARKERS) {
      const root = new THREE.Group();
      root.position.set(definition.x, 0, definition.z);
      const beamMaterial = new THREE.MeshBasicMaterial({
        color: definition.color,
        transparent: true,
        opacity: 0.06,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.75, 4.8, 7, 1, true),
        beamMaterial,
      );
      beam.position.y = 2.45;
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(definition.radius * 0.46, 0.065, 6, 28),
        new THREE.MeshBasicMaterial({ color: definition.color, transparent: true, opacity: 0.85 }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.16;
      const inner = new THREE.Mesh(
        new THREE.ConeGeometry(0.48, 0.8, 5),
        basic(definition.color, 0.9),
      );
      inner.position.y = 4.65;
      root.add(beam, ring, inner);
      this.worldRoot.add(root);
      this.markerVisuals.set(definition.id, { definition, root, ring, beamMaterial });
    }
    this.setActiveMarker(this.activeMarker);
  }

  private replaceFacadeTextures(quality: 'low' | 'high'): void {
    this.buildingMaterials.forEach((buildingMaterial, variant) => {
      buildingMaterial.map?.dispose();
      buildingMaterial.map = makeFacadeTexture(quality, variant);
      buildingMaterial.emissiveMap?.dispose();
      buildingMaterial.emissiveMap = makeFacadeEmissiveTexture(quality, variant);
      buildingMaterial.needsUpdate = true;
    });
  }

  private createRain(): RainData {
    const count = 260;
    const positions = new Float32Array(count * 3);
    for (let index = 0; index < count; index += 1) {
      positions[index * 3] = (Math.random() - 0.5) * 38;
      positions[index * 3 + 1] = Math.random() * 24;
      positions[index * 3 + 2] = (Math.random() - 0.5) * 38;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const points = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ color: 0x9bc4ce, size: 0.075, transparent: true, opacity: 0.7 }),
    );
    points.visible = false;
    return { points, positions, elapsed: 0 };
  }

  private updateRain(delta: number, playerPosition: THREE.Vector3): void {
    this.rain.elapsed += delta;
    this.rain.points.position.set(playerPosition.x, 0, playerPosition.z);
    this.rain.points.visible = this.weather === 'rain';
    if (!this.rain.points.visible) return;
    for (let index = 0; index < this.rain.positions.length / 3; index += 1) {
      const heightIndex = index * 3 + 1;
      this.rain.positions[heightIndex] -= delta * 13;
      if (this.rain.positions[heightIndex] < 0) {
        this.rain.positions[heightIndex] = 15 + Math.random() * 8;
        this.rain.positions[index * 3] = (Math.random() - 0.5) * 38;
        this.rain.positions[index * 3 + 2] = (Math.random() - 0.5) * 38;
      }
    }
    (this.rain.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateClockAndLighting(): void {
    const totalSeconds = (16 * 3600 + this.elapsed * 60) % 86400;
    this.clockLabel.hours = Math.floor(totalSeconds / 3600);
    this.clockLabel.minutes = Math.floor((totalSeconds % 3600) / 60);
    const angle = ((this.clockLabel.hours + this.clockLabel.minutes / 60 - 6) / 24) * Math.PI * 2;
    const daylight = THREE.MathUtils.clamp((Math.sin(angle) + 1) / 2, 0, 1);
    const light = Math.max(0.14, daylight * 1.2);
    this.sun.intensity = light;
    this.sun.color.set(daylight > 0.45 ? 0xffe0b0 : 0x909ac7);
    this.sunOffset.set(-40, 22 + daylight * 48, 30);
    this.sun.position.set(
      this.follow.x + this.sunOffset.x,
      this.sunOffset.y,
      this.follow.z + this.sunOffset.z,
    );
    this.ambient.intensity = 0.3 + daylight * 0.82;
    this.scene.environmentIntensity = 0.28 + daylight * 0.5;
    // Anochecer: las ventanas y farolas se encienden de forma gradual.
    this.nightness = THREE.MathUtils.clamp(1 - daylight * 1.6, 0, 1);
    for (const material of this.buildingMaterials) {
      material.emissiveIntensity = this.nightness * 1.25 * (this.weather === 'rain' ? 1.15 : 1);
    }
    if (this.lampMaterial) {
      this.lampMaterial.emissiveIntensity = THREE.MathUtils.clamp(1.15 - daylight * 1.7, 0, 1.15);
      this.lampMaterial.color.set(daylight < 0.3 ? 0xffd594 : 0xe6d4a7);
    }
    if (this.scene.background instanceof THREE.Color) {
      this.scene.background.copy(this.nightColor).lerp(this.dayColor, daylight);
    }
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.color.copy(this.nightFog).lerp(this.dayFog, daylight);
      this.scene.fog.far = this.settings.drawDistance;
    }
  }

  private updateMarkers(): void {
    for (const [id, visual] of this.markerVisuals) {
      const wave = Math.sin(this.elapsed * 2.5 + visual.definition.x) * 0.07;
      visual.root.position.y = wave;
      visual.ring.rotation.z = this.elapsed * (id === this.activeMarker ? 0.12 : 0.04);
      if (id === this.activeMarker) {
        visual.ring.scale.setScalar(1.12 + Math.sin(this.elapsed * 3.5) * 0.08);
      }
    }
  }

  private createPoliceCars(): void {
    for (let index = 0; index < 2; index += 1) {
      const policeDefinition = {
        ...VEHICLES[0],
        id: `police-${index}`,
        paint: 0x252a30,
        roof: 0xd9d8cd,
        bodyStyle: 'sedan' as const,
      };
      const root = createTrafficCar(policeDefinition);
      const red = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.14, 0.22),
        new THREE.MeshBasicMaterial({ color: 0xf04155 }),
      );
      const blue = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.14, 0.22),
        new THREE.MeshBasicMaterial({ color: 0x48b8ff }),
      );
      red.position.set(-0.2, 1.82, -0.04);
      blue.position.set(0.2, 1.82, -0.04);
      root.add(red, blue);
      root.visible = false;
      this.scene.add(root);
      this.policeCars.push({
        root,
        red,
        blue,
        phase: index,
        definition: policeDefinition,
        exhaust: { accumulator: 0 },
      });
    }
  }

  private updatePolice(delta: number, playerPosition: THREE.Vector3, heat: number): void {
    this.policeCars.forEach((police, index) => {
      const visible = heat > 0 && (index === 0 || this.isNight || heat >= 3);
      police.root.visible = visible;
      if (!visible) return;
      police.phase += delta * 8;
      police.red.visible = Math.sin(police.phase) > 0;
      police.blue.visible = !police.red.visible;
      const targetX = playerPosition.x + (index === 0 ? 5 : -5);
      const targetZ = playerPosition.z + 9;
      const dx = targetX - police.root.position.x;
      const dz = targetZ - police.root.position.z;
      const distance = Math.hypot(dx, dz);
      let speed = 0;
      if (distance > 4) {
        speed = 3.4 + heat * 0.75 + (this.isNight ? 1.2 : 0);
        const step = Math.min(distance, speed * delta);
        police.root.position.x += (dx / distance) * step;
        police.root.position.z += (dz / distance) * step;
        police.root.rotation.y = Math.atan2(-dx, -dz);
      }
      this.exhaust.emitVehicle(
        police.definition,
        police.root.position.x,
        police.root.position.z,
        police.root.rotation.y,
        speed > 0 ? 0.7 : 0.05,
        speed,
        delta,
        police.exhaust,
      );
    });
  }
}
