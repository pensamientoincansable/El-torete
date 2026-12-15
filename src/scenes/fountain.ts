/**
 * Fuente de plaza: la base acuosa con textura de agua **dinámica** y un **chorrero de agua**.
 *
 * ## Efectos
 * - **Base acuosa dinámica**: el agua del cuenco lleva una textura de agua (`makeWaterTexture`)
 *   que se desplaza cada fotograma (`map.offset`), así las ondas se mueven y el agua no parece
 *   un disco fijo. Usa `MeshPhysicalMaterial` para mantener el reflejo y la translucidez del agua
 *   con la iluminación del escena.
 * - **Chorrero de agua**: un flujo continuo (cilindro translúcido con la textura de agua desplazándose
 *   hacia arriba) y una nube de gotas (`Points`) que salen del cuenco, suben y caen por gravedad,
 *   renaciendo en la base. Es el efecto de chorro de agua que pide la fuente.
 */

import * as THREE from 'three';
import { makeWaterTexture } from '../core/procedural-textures';

/** Altura del cuenco (donde nace el chorrero) y nivel del agua de la base. */
const BOWL_Y = 2.05;
const WATER_LEVEL = 0.44;
/** Velocidad inicial de las gotas y gravedad (m/s). */
const DROP_SPEED = 3.4;
const GRAVITY = 9.8;
/** Número de gotas del chorrero. */
const DROP_COUNT = 90;

export class Fountain {
  readonly root = new THREE.Group();
  private readonly waterMaterial: THREE.MeshPhysicalMaterial;
  private readonly streamMaterial: THREE.MeshPhysicalMaterial;
  private readonly waterMap: THREE.Texture;
  private readonly drops: THREE.Points;
  private readonly dropPositions: Float32Array;
  private readonly dropVelocities: Float32Array;
  private elapsed = 0;

  constructor(stone: THREE.Material) {
    // Cuenco y columna de piedra (textura Stone, como el resto de la rotonda).
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.9, 0.5, 24), stone);
    basin.position.y = 0.25;
    basin.castShadow = true;
    basin.receiveShadow = true;
    this.root.add(basin);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.1, 8, 32), stone);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.52;
    this.root.add(rim);

    const column = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 1.4, 16), stone);
    column.position.y = 1.2;
    column.castShadow = true;
    this.root.add(column);

    const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.3, 0.22, 24), stone);
    bowl.position.y = 2.0;
    bowl.castShadow = true;
    this.root.add(bowl);

    // Base acuosa: disco con la textura de agua. Se anima el offset en `update`.
    this.waterMap = makeWaterTexture();
    this.waterMap.repeat.set(3, 3);
    this.waterMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: this.waterMap,
      roughness: 0.12,
      metalness: 0.05,
      clearcoat: 0.8,
      transparent: true,
      opacity: 0.92,
    });
    const water = new THREE.Mesh(new THREE.CircleGeometry(1.55, 32), this.waterMaterial);
    water.rotation.x = -Math.PI / 2;
    water.position.y = WATER_LEVEL + 0.005;
    this.root.add(water);

    // Chorrero continuo: cilindro estrecho con la textura de agua desplazándose hacia arriba.
    const streamMap = this.waterMap.clone();
    streamMap.repeat.set(1, 4);
    this.streamMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: streamMap,
      roughness: 0.1,
      metalness: 0.05,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.09, 0.7, 12), this.streamMaterial);
    stream.position.y = BOWL_Y + 0.35;
    this.root.add(stream);

    // Gotas del chorrero.
    this.dropPositions = new Float32Array(DROP_COUNT * 3);
    this.dropVelocities = new Float32Array(DROP_COUNT * 3);
    for (let index = 0; index < DROP_COUNT; index += 1) {
      this.respawnDrop(index);
    }
    const dropGeometry = new THREE.BufferGeometry();
    dropGeometry.setAttribute('position', new THREE.BufferAttribute(this.dropPositions, 3));
    const dropTexture = radialDropTexture();
    this.drops = new THREE.Points(
      dropGeometry,
      new THREE.PointsMaterial({
        map: dropTexture,
        color: 0xcdeef2,
        size: 0.07,
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        sizeAttenuation: true,
      }),
    );
    this.root.add(this.drops);
  }

  /** Avanza el agua y el chorrero un fotograma. */
  update(delta: number): void {
    this.elapsed += delta;
    // Agua dinámica: la textura se desplaza en dos direcciones, así las ondas se mueven.
    this.waterMap.offset.x += delta * 0.18;
    this.waterMap.offset.y += delta * 0.1;
    // El chorrero continuo fluye hacia arriba.
    const streamMap = this.streamMaterial.map as THREE.Texture;
    streamMap.offset.y -= delta * 0.8;

    const positions = this.drops.geometry.attributes.position as THREE.BufferAttribute;
    for (let index = 0; index < DROP_COUNT; index += 1) {
      const ix = index * 3;
      this.dropVelocities[ix + 1] -= GRAVITY * delta;
      this.dropPositions[ix] += this.dropVelocities[ix] * delta;
      this.dropPositions[ix + 1] += this.dropVelocities[ix + 1] * delta;
      this.dropPositions[ix + 2] += this.dropVelocities[ix + 2] * delta;
      // La gota cae al nivel del agua: nace otra vez en el cuenco con velocidad de lanzamiento.
      if (this.dropPositions[ix + 1] < WATER_LEVEL) this.respawnDrop(index);
    }
    positions.needsUpdate = true;
  }

  /** Lanza una gota desde el cuenco con velocidad hacia arriba y una dispersión radial pequeña. */
  private respawnDrop(index: number): void {
    const ix = index * 3;
    const angle = Math.random() * Math.PI * 2;
    const radius = Math.random() * 0.12;
    this.dropPositions[ix] = Math.cos(angle) * radius;
    this.dropPositions[ix + 1] = BOWL_Y;
    this.dropPositions[ix + 2] = Math.sin(angle) * radius;
    const speed = DROP_SPEED * (0.85 + Math.random() * 0.4);
    this.dropVelocities[ix] = Math.cos(angle) * 0.25;
    this.dropVelocities[ix + 1] = speed;
    this.dropVelocities[ix + 2] = Math.sin(angle) * 0.25;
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
      // Las gotas son `Points` y se liberan arriba; aquí solo las mallas (cuenco, columna, agua…).
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
      }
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
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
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
