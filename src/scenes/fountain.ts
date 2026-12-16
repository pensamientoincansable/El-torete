/**
 * Fuente de plaza: pilón hueco con lámina de agua dinámica, taza superior con agua y chorrero
 * animado con caída en cascada.
 *
 * El pilón y la taza se modelan como perfiles `LatheGeometry` huecos para que las láminas de agua
 * queden siempre visibles por encima del fondo y ligeramente por debajo del brocal (antes un
 * cilindro macizo de altura 0,50 m ocultaba el disco de agua en y = 0,445 m).
 */

import * as THREE from 'three';
import { makeWaterTexture } from '../core/procedural-textures';

/** Nivel de la lámina de agua en la taza superior y en el pilón inferior (metros). */
export const FOUNTAIN_BASIN_FLOOR_Y = 0.34;
export const FOUNTAIN_WATER_LEVEL = 0.5;
export const FOUNTAIN_RIM_Y = 0.58;
const BOWL_WATER_Y = 2.13;
const BOWL_RIM_RADIUS = 0.72;
/** Velocidad inicial del surtidor central y gravedad (m/s). */
const DROP_SPEED = 2.75;
const GRAVITY = 9.8;
/** Número de gotas repartidas entre el surtidor superior y la cascada desde la taza. */
const DROP_COUNT = 120;

function basinProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(1.94, 0),
    new THREE.Vector2(1.86, 0.22),
    new THREE.Vector2(1.82, FOUNTAIN_RIM_Y),
    new THREE.Vector2(1.62, FOUNTAIN_RIM_Y),
    new THREE.Vector2(1.58, FOUNTAIN_BASIN_FLOOR_Y),
    new THREE.Vector2(0, FOUNTAIN_BASIN_FLOOR_Y),
  ];
}

function bowlProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0.22, 1.88),
    new THREE.Vector2(0.46, 1.94),
    new THREE.Vector2(0.84, 2.12),
    new THREE.Vector2(0.82, 2.2),
    new THREE.Vector2(BOWL_RIM_RADIUS, 2.2),
    new THREE.Vector2(0.58, 2.04),
    new THREE.Vector2(0.14, 2.0),
    new THREE.Vector2(0, 2.0),
  ];
}

export class Fountain {
  readonly root = new THREE.Group();
  private readonly waterMaterial: THREE.MeshPhysicalMaterial;
  private readonly streamMaterial: THREE.MeshPhysicalMaterial;
  private readonly waterMap: THREE.Texture;
  private readonly drops: THREE.Points;
  private readonly dropPositions: Float32Array;
  private readonly dropVelocities: Float32Array;

  constructor(stone: THREE.Material) {
    // Pilón hueco de piedra con brocal redondeado.
    const basin = new THREE.Mesh(new THREE.LatheGeometry(basinProfile(), 32), stone);
    basin.name = 'fountain-basin';
    basin.castShadow = true;
    basin.receiveShadow = true;
    this.root.add(basin);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.105, 10, 36), stone);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = FOUNTAIN_RIM_Y;
    rim.castShadow = true;
    rim.receiveShadow = true;
    this.root.add(rim);

    // Pedestal escalonado y fuste central.
    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.56, 0.28, 20), stone);
    plinth.position.y = FOUNTAIN_BASIN_FLOOR_Y + 0.14;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    this.root.add(plinth);

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.3, 1.32, 20), stone);
    column.position.y = 1.24;
    column.castShadow = true;
    column.receiveShadow = true;
    this.root.add(column);

    // Taza superior hueca y remate del surtidor.
    const bowl = new THREE.Mesh(new THREE.LatheGeometry(bowlProfile(), 28), stone);
    bowl.name = 'fountain-bowl';
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    this.root.add(bowl);

    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.13, 0.22, 14), stone);
    nozzle.position.y = BOWL_WATER_Y + 0.04;
    nozzle.castShadow = true;
    this.root.add(nozzle);

    // Láminas de agua dinámicas (pilón inferior y taza superior).
    this.waterMap = makeWaterTexture();
    this.waterMap.repeat.set(3, 3);
    this.waterMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x74d4ea,
      emissive: 0x1a566a,
      emissiveIntensity: 0.42,
      map: this.waterMap,
      roughness: 0.1,
      metalness: 0.16,
      clearcoat: 0.85,
      transparent: true,
      opacity: 0.92,
    });
    const lowerWater = new THREE.Mesh(new THREE.CircleGeometry(1.66, 36), this.waterMaterial);
    lowerWater.name = 'fountain-water';
    lowerWater.rotation.x = -Math.PI / 2;
    lowerWater.position.y = FOUNTAIN_WATER_LEVEL;
    lowerWater.receiveShadow = true;
    this.root.add(lowerWater);

    const upperWater = new THREE.Mesh(new THREE.CircleGeometry(0.74, 28), this.waterMaterial);
    upperWater.name = 'fountain-upper-water';
    upperWater.rotation.x = -Math.PI / 2;
    upperWater.position.y = BOWL_WATER_Y;
    this.root.add(upperWater);

    // Chorro central continuo: clonar CanvasTexture requiere `needsUpdate = true` para subirlo a GPU.
    const streamMap = this.waterMap.clone();
    streamMap.wrapS = streamMap.wrapT = THREE.RepeatWrapping;
    streamMap.repeat.set(1, 3.5);
    streamMap.needsUpdate = true;
    this.streamMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xbaf0fa,
      emissive: 0x2b7e96,
      emissiveIntensity: 0.35,
      map: streamMap,
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
    });
    const stream = new THREE.Mesh(
      new THREE.CylinderGeometry(0.035, 0.085, 0.72, 12),
      this.streamMaterial,
    );
    stream.position.y = BOWL_WATER_Y + 0.38;
    this.root.add(stream);

    // Gotas escalonadas desde el primer fotograma (surtidor superior + cascada del borde de taza).
    this.dropPositions = new Float32Array(DROP_COUNT * 3);
    this.dropVelocities = new Float32Array(DROP_COUNT * 3);
    for (let index = 0; index < DROP_COUNT; index += 1) {
      this.respawnDrop(index);
      const warmup = (index / DROP_COUNT) * 0.75;
      const ix = index * 3;
      this.dropPositions[ix] += this.dropVelocities[ix] * warmup;
      this.dropPositions[ix + 1] +=
        this.dropVelocities[ix + 1] * warmup - 0.5 * GRAVITY * warmup * warmup;
      this.dropPositions[ix + 2] += this.dropVelocities[ix + 2] * warmup;
      this.dropVelocities[ix + 1] -= GRAVITY * warmup;
      if (this.dropPositions[ix + 1] < FOUNTAIN_WATER_LEVEL) this.respawnDrop(index);
    }
    const dropGeometry = new THREE.BufferGeometry();
    dropGeometry.setAttribute('position', new THREE.BufferAttribute(this.dropPositions, 3));
    const dropTexture = radialDropTexture();
    this.drops = new THREE.Points(
      dropGeometry,
      new THREE.PointsMaterial({
        map: dropTexture,
        color: 0xd6f6fc,
        size: 0.095,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.root.add(this.drops);
  }

  /** Avanza el agua y el chorrero un fotograma. */
  update(delta: number): void {
    this.waterMap.offset.x += delta * 0.16;
    this.waterMap.offset.y += delta * 0.09;
    const streamMap = this.streamMaterial.map as THREE.Texture;
    streamMap.offset.y -= delta * 1.1;

    const positions = this.drops.geometry.attributes.position as THREE.BufferAttribute;
    for (let index = 0; index < DROP_COUNT; index += 1) {
      const ix = index * 3;
      this.dropVelocities[ix + 1] -= GRAVITY * delta;
      this.dropPositions[ix] += this.dropVelocities[ix] * delta;
      this.dropPositions[ix + 1] += this.dropVelocities[ix + 1] * delta;
      this.dropPositions[ix + 2] += this.dropVelocities[ix + 2] * delta;
      const floor = index % 2 === 0 ? BOWL_WATER_Y : FOUNTAIN_WATER_LEVEL;
      if (this.dropPositions[ix + 1] < floor) this.respawnDrop(index);
    }
    positions.needsUpdate = true;
  }

  /** Alterna gotas del chorro central (caen a la taza) y rebose perimetral (caen al pilón). */
  private respawnDrop(index: number): void {
    const ix = index * 3;
    const angle = Math.random() * Math.PI * 2;
    if (index % 2 === 0) {
      const radius = Math.random() * 0.05;
      this.dropPositions[ix] = Math.cos(angle) * radius;
      this.dropPositions[ix + 1] = BOWL_WATER_Y + 0.12;
      this.dropPositions[ix + 2] = Math.sin(angle) * radius;
      const outSpeed = 0.55 + Math.random() * 0.45;
      this.dropVelocities[ix] = Math.cos(angle) * outSpeed;
      this.dropVelocities[ix + 1] = DROP_SPEED * (0.85 + Math.random() * 0.35);
      this.dropVelocities[ix + 2] = Math.sin(angle) * outSpeed;
    } else {
      const radius = BOWL_RIM_RADIUS + 0.04;
      this.dropPositions[ix] = Math.cos(angle) * radius;
      this.dropPositions[ix + 1] = 2.18;
      this.dropPositions[ix + 2] = Math.sin(angle) * radius;
      const outSpeed = 0.55 + Math.random() * 0.42;
      this.dropVelocities[ix] = Math.cos(angle) * outSpeed;
      this.dropVelocities[ix + 1] = 0.45 + Math.random() * 0.35;
      this.dropVelocities[ix + 2] = Math.sin(angle) * outSpeed;
    }
  }

  dispose(): void {
    this.waterMap.dispose();
    (this.streamMaterial.map as THREE.Texture).dispose();
    this.waterMaterial.dispose();
    this.streamMaterial.dispose();
    this.drops.geometry.dispose();
    (this.drops.material as THREE.PointsMaterial).map?.dispose();
    (this.drops.material as THREE.PointsMaterial).dispose();
    this.root.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
  }
}

/** Textura de gota: un círculo blando con degradado radial, para que las gotas no sean cuadradas. */
function radialDropTexture(): THREE.Texture {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  if (context) {
    const gradient = context.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.7)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
