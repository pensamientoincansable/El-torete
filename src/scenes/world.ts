import * as THREE from 'three';
import type { GraphicsSettings } from '../core/types';
import { WORLD_MARKERS, type WorldMarkerDefinition } from '../data/missions';
import { VEHICLES } from '../data/vehicles';
import { CrowdSystem } from '../entities/crowd';
import { TrafficSystem } from '../entities/traffic';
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
  return new THREE.MeshStandardMaterial({ color, roughness, flatShading: true });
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

export class World {
  readonly scene = new THREE.Scene();
  readonly crowd: CrowdSystem;
  readonly traffic: TrafficSystem;
  private readonly buildingBounds: BuildingRecord[] = [];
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
  private readonly dayColor = new THREE.Color(0x8dbec3);
  private readonly nightColor = new THREE.Color(0x18192d);
  private readonly dayFog = new THREE.Color(0x96b9b4);
  private readonly nightFog = new THREE.Color(0x28263a);
  private buildingMaterial: THREE.MeshStandardMaterial | null = null;
  private facadeTexture: THREE.CanvasTexture | null = null;

  constructor(settings: GraphicsSettings) {
    this.settings = settings;
    this.scene.background = this.dayColor.clone();
    this.scene.fog = new THREE.Fog(this.dayFog.clone(), 28, settings.drawDistance);
    this.scene.add(this.worldRoot);

    this.ambient = new THREE.HemisphereLight(0xc5dcdf, 0x5b5041, 0.75);
    this.scene.add(this.ambient);
    this.sun = new THREE.DirectionalLight(0xffe0b0, 1.35);
    this.sun.position.set(-40, 62, 26);
    this.sun.castShadow = settings.shadows !== 'off';
    this.sun.shadow.mapSize.set(
      settings.shadows === 'pcf' ? 1024 : 512,
      settings.shadows === 'pcf' ? 1024 : 512,
    );
    this.sun.shadow.camera.left = -88;
    this.sun.shadow.camera.right = 88;
    this.sun.shadow.camera.top = 88;
    this.sun.shadow.camera.bottom = -88;
    this.sun.shadow.bias = -0.0004;
    this.scene.add(this.sun);

    this.buildGroundAndRoads();
    this.buildCityBlocks();
    this.buildLandmarks();
    this.buildVegetation();
    this.buildMarkers();

    this.traffic = new TrafficSystem();
    this.scene.add(this.traffic.root);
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
    if (previousTextureQuality !== settings.textureQuality && this.buildingMaterial) {
      this.replaceFacadeTexture(settings.textureQuality);
    }
    this.traffic.setDensity(settings.trafficDensity);
    this.crowd.setDensity(settings.pedestrianDensity);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.far = settings.drawDistance;
    this.sun.castShadow = settings.shadows !== 'off';
    this.sun.shadow.mapSize.set(
      settings.shadows === 'pcf' ? 1024 : 512,
      settings.shadows === 'pcf' ? 1024 : 512,
    );
  }

  add(object: THREE.Object3D): void {
    this.scene.add(object);
  }

  update(delta: number, playerPosition: THREE.Vector3, heat: number): void {
    this.elapsed += delta;
    this.traffic.update(delta);
    this.crowd.update(delta);
    this.updateClockAndLighting();
    this.traffic.setDensity(this.settings.trafficDensity * (this.isNight ? 0.45 : 1));
    this.updateMarkers();
    this.updateRain(delta, playerPosition);
    this.updatePolice(delta, playerPosition, heat);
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
    return true;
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
    materials.forEach((material) => material.dispose());
    this.facadeTexture?.dispose();
    this.sun.shadow.map?.dispose();
  }

  private buildGroundAndRoads(): void {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(232, 232), standard(0x87907b));
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(0, -0.08, 0);
    ground.receiveShadow = true;
    this.worldRoot.add(ground);

    const roadMaterial = standard(0x393940);
    const sidewalkMaterial = standard(0xb3a791);
    const edgeLine = standard(0xd3bd7c);
    const roadWidth = 9.5;
    for (const line of ROAD_POSITIONS) {
      addBox(this.worldRoot, [220, 0.055, roadWidth], roadMaterial, [0, 0.005, line]);
      addBox(this.worldRoot, [roadWidth, 0.055, 220], roadMaterial, [line, 0.005, 0]);
      for (const side of [-1, 1]) {
        const offset = roadWidth / 2 + 1.55;
        addBox(this.worldRoot, [220, 0.1, 2.7], sidewalkMaterial, [0, 0.02, line + offset * side]);
        addBox(this.worldRoot, [2.7, 0.1, 220], sidewalkMaterial, [line + offset * side, 0.02, 0]);
      }
      addBox(this.worldRoot, [220, 0.025, 0.08], edgeLine, [0, 0.04, line - roadWidth / 2 + 0.3]);
    }

    // Línea central discontinua instanciada para no disparar el número de llamadas de dibujo.
    const dashes: Array<{ x: number; z: number; yaw: number }> = [];
    for (const line of ROAD_POSITIONS) {
      for (let offset = -104; offset < 104; offset += 8) {
        dashes.push({ x: offset, z: line, yaw: 0 });
        dashes.push({ x: line, z: offset, yaw: Math.PI / 2 });
      }
    }
    const dashMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(2.6, 0.035, 0.11),
      standard(0xd5ba78),
      dashes.length,
    );
    const dashObject = new THREE.Object3D();
    dashes.forEach((dash, index) => {
      dashObject.position.set(dash.x, 0.06, dash.z);
      dashObject.rotation.y = dash.yaw;
      dashObject.updateMatrix();
      dashMesh.setMatrixAt(index, dashObject.matrix);
    });
    dashMesh.frustumCulled = true;
    this.worldRoot.add(dashMesh);

    // Una plaza abierta rompe la cuadrícula y sirve de punto de encuentro inicial.
    addBox(this.worldRoot, [19, 0.12, 19], standard(0xc7b895), [0, 0.045, 0]);
    const fountain = new THREE.Mesh(
      new THREE.CylinderGeometry(1.25, 1.6, 0.52, 8),
      standard(0x726d70),
    );
    fountain.position.set(2.5, 0.32, -2.4);
    fountain.castShadow = true;
    this.worldRoot.add(fountain);
    const water = new THREE.Mesh(
      new THREE.CylinderGeometry(1.08, 1.08, 0.08, 12),
      standard(0x438b91),
    );
    water.position.set(2.5, 0.61, -2.4);
    this.worldRoot.add(water);

    // La carretera de salida continúa hasta el descampado del borde sur.
    addBox(this.worldRoot, [13, 0.06, 40], roadMaterial, [0, 0.02, -89]);
    for (let x = -5; x <= 5; x += 2) {
      addBox(this.worldRoot, [0.15, 0.04, 3], standard(0xd6c278), [x, 0.08, -75]);
    }
  }

  private buildCityBlocks(): void {
    const records: BuildingRecord[] = [];
    const palette = [0xb97861, 0xc9a56e, 0xa7a28e, 0x8c737c, 0xb68b73, 0x828b81, 0xd0bc91];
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
            color: palette[Math.floor(random() * palette.length)],
          });
        }
      }
    }
    this.buildingBounds.push(...records);
    if (!records.length) return;

    const cube = new THREE.BoxGeometry(1, 1, 1);
    this.facadeTexture = this.makeFacadeTexture(this.settings.textureQuality);
    this.buildingMaterial = new THREE.MeshStandardMaterial({
      map: this.facadeTexture ?? undefined,
      roughness: 0.96,
      flatShading: true,
    });
    const buildings = new THREE.InstancedMesh(cube, this.buildingMaterial, records.length);
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    const object = new THREE.Object3D();
    records.forEach((building, index) => {
      object.position.set(building.x, building.height / 2, building.z);
      object.scale.set(building.width, building.height, building.depth);
      object.updateMatrix();
      buildings.setMatrixAt(index, object.matrix);
      buildings.setColorAt(index, new THREE.Color(building.color));
    });
    buildings.instanceMatrix.needsUpdate = true;
    buildings.frustumCulled = true;
    this.worldRoot.add(buildings);

    const windowPositions: Array<{ x: number; y: number; z: number }> = [];
    for (const building of records) {
      for (let y = 2.2; y < building.height - 1; y += 2.25) {
        for (let x = -building.width / 2 + 1.4; x < building.width / 2 - 0.8; x += 2.7) {
          windowPositions.push({
            x: building.x + x,
            y,
            z: building.z - building.depth / 2 - 0.055,
          });
          windowPositions.push({
            x: building.x + x,
            y,
            z: building.z + building.depth / 2 + 0.055,
          });
        }
      }
    }
    const windowMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 0.075),
      standard(0x334047, 0.6),
      windowPositions.length,
    );
    const windowObject = new THREE.Object3D();
    windowPositions.forEach((window, index) => {
      windowObject.position.set(window.x, window.y, window.z);
      windowObject.scale.set(0.82, 0.92, 1);
      windowObject.updateMatrix();
      windowMesh.setMatrixAt(index, windowObject.matrix);
    });
    windowMesh.frustumCulled = true;
    this.worldRoot.add(windowMesh);

    const rooftop = new THREE.Group();
    for (const [index, building] of records.entries()) {
      if (index % 4 !== 0) continue;
      addBox(
        rooftop,
        [building.width * 0.5, 1.2, building.depth * 0.28],
        standard(index % 2 ? 0x918875 : 0x73766f),
        [building.x + 0.7, building.height + 0.6, building.z],
      );
    }
    this.worldRoot.add(rooftop);
  }

  private buildLandmarks(): void {
    // Taller nodos reconocibles; el resto de la ciudad conserva una silueta baja y legible.
    const workshop = this.addLandmarkBuilding(-16, 13, 11, 7.5, 8.5, 0x966746);
    addBox(workshop, [11.4, 0.28, 7.9], 0x574e49, [-16, 8.1, 13]);
    addBox(workshop, [3.4, 3.7, 0.18], 0x465055, [-15, 1.95, 9.2]);
    addBox(workshop, [1.4, 2.2, 0.08], 0xe2b54f, [-10.5, 1.2, 9.1]);

    const orphanage = this.addLandmarkBuilding(-43, 8, -47, 10, 9, 0xb18b72);
    addBox(orphanage, [3.5, 2.6, 0.1], 0x43555c, [-43, 1.5, -52.1]);
    addBox(orphanage, [2.2, 1.3, 0.12], 0xd8c58d, [-43, 8.7, -47]);
    addBox(orphanage, [0.28, 1.5, 0.28], 0x608177, [-47, 0.8, -42]);
    addBox(orphanage, [0.28, 1.5, 0.28], 0x608177, [-39, 0.8, -42]);

    const eastWorkshop = this.addLandmarkBuilding(38, 9, 32, 11, 8, 0x866c55);
    addBox(eastWorkshop, [3.4, 3.9, 0.18], 0x3e4b4f, [38, 1.95, 26.9]);
    addBox(eastWorkshop, [1.6, 2.1, 0.08], 0xe0b153, [31.8, 1.2, 27]);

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
      new THREE.DodecahedronGeometry(1, 1),
      new THREE.MeshStandardMaterial({ roughness: 0.96, flatShading: true }),
      treeSpots.length,
    );
    const trunkObject = new THREE.Object3D();
    const crownObject = new THREE.Object3D();
    treeSpots.forEach((spot, index) => {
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

  private buildMarkers(): void {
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
      ring.position.y = 0.09;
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

  private makeFacadeTexture(quality: 'low' | 'high'): THREE.CanvasTexture | null {
    const size = quality === 'high' ? 256 : 64;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = '#f4ecdc';
    context.fillRect(0, 0, size, size);
    let seed = 85;
    const random = (): number => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const grainCount = quality === 'high' ? 1800 : 180;
    for (let index = 0; index < grainCount; index += 1) {
      const alpha = 0.025 + random() * 0.055;
      context.fillStyle =
        random() > 0.5 ? `rgba(85, 66, 57, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;
      context.fillRect(
        Math.floor(random() * size),
        Math.floor(random() * size),
        1 + Math.floor(random() * 2),
        1,
      );
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    return texture;
  }

  private replaceFacadeTexture(quality: 'low' | 'high'): void {
    this.facadeTexture?.dispose();
    this.facadeTexture = this.makeFacadeTexture(quality);
    this.buildingMaterial!.map = this.facadeTexture;
    this.buildingMaterial!.needsUpdate = true;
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
    this.sun.position.set(-40, 22 + daylight * 48, 30);
    this.ambient.intensity = 0.24 + daylight * 0.62;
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
        new THREE.BoxGeometry(0.28, 0.18, 0.2),
        new THREE.MeshBasicMaterial({ color: 0xf04155 }),
      );
      const blue = new THREE.Mesh(
        new THREE.BoxGeometry(0.28, 0.18, 0.2),
        new THREE.MeshBasicMaterial({ color: 0x48b8ff }),
      );
      red.position.set(-0.18, 1.22, -0.04);
      blue.position.set(0.18, 1.22, -0.04);
      root.add(red, blue);
      root.visible = false;
      this.scene.add(root);
      this.policeCars.push({ root, red, blue, phase: index });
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
      if (distance > 4) {
        const speed = 3.4 + heat * 0.75 + (this.isNight ? 1.2 : 0);
        const step = Math.min(distance, speed * delta);
        police.root.position.x += (dx / distance) * step;
        police.root.position.z += (dz / distance) * step;
        police.root.rotation.y = Math.atan2(-dx, -dz);
      }
    });
  }
}
