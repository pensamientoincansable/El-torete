/**
 * Fuentes ornamentales madrileñas (circular neoclásica de doble taza y rectangular monumental
 * para la Plaza del Ayuntamiento).
 *
 * Todas las fuentes comparten `AnimatedFountain`, marcan `root.userData.dynamic = true` para
 * no fundirse en `batchStaticGeometry` y usan `MeshStandardMaterial` con un número moderado de
 * partículas para mantener >= 30 FPS en dispositivos Android.
 */

import * as THREE from 'three';
import { makeWaterTexture } from '../core/procedural-textures';
import { isMobileDevice } from '../core/quality';

/** Cotas base del pilón circular (metros sobre la base de la fuente). */
export const FOUNTAIN_BASIN_FLOOR_Y = 0.28;
export const FOUNTAIN_WATER_LEVEL = 0.49;
export const FOUNTAIN_RIM_Y = 0.58;
export const FOUNTAIN_OUTER_RADIUS = 1.98;

const LOWER_BOWL_WATER_Y = 1.88;
const LOWER_BOWL_RIM_RADIUS = 0.88;
const UPPER_BOWL_WATER_Y = 2.68;
const UPPER_BOWL_RIM_RADIUS = 0.46;
const GRAVITY = 9.8;

export interface AnimatedFountain {
  readonly root: THREE.Group;
  update(delta: number): void;
  dispose(): void;
}

export interface FountainOptions {
  /** Escala uniforme del conjunto (1 por defecto). */
  scale?: number;
  /** Material de granito oscuro para zócalos y bolardos (opcional). */
  trim?: THREE.Material;
  /** Material de bronce envejecido para caños y remates (opcional). */
  bronze?: THREE.Material;
}

interface DropParticle {
  age: number;
  life: number;
  ox: number;
  oy: number;
  oz: number;
  vx: number;
  vy: number;
  vz: number;
}

function createWaterMaterial(
  repeatX = 2.4,
  repeatY = 2.4,
): { material: THREE.MeshStandardMaterial; texture: THREE.Texture } {
  const texture = makeWaterTexture();
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.needsUpdate = true;
  const material = new THREE.MeshStandardMaterial({
    color: 0x3fa3be,
    map: texture,
    roughness: 0.1,
    metalness: 0.26,
    emissive: 0x0d3847,
    emissiveIntensity: 0.4,
    transparent: true,
    opacity: 0.88,
  });
  return { material, texture };
}

function createJetMaterial(opacity = 0.72): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    color: 0xdff6ff,
    transparent: true,
    opacity,
    depthWrite: false,
  });
}

function createDefaultTrim(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x6f7378,
    roughness: 0.84,
    metalness: 0.08,
  });
}

function createDefaultBronze(): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: 0x455249,
    roughness: 0.36,
    metalness: 0.72,
  });
}

/** Construye un tubo fino parabólico entre un caño y su punto de caída sobre la lámina de agua. */
function makeWaterArcGeometry(
  start: THREE.Vector3,
  end: THREE.Vector3,
  apexY: number,
  radius = 0.024,
  segments = 10,
): THREE.TubeGeometry {
  const mid = start.clone().lerp(end, 0.48);
  mid.y = apexY;
  const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
  return new THREE.TubeGeometry(curve, segments, radius, 5, false);
}

function makeDropTexture(): THREE.CanvasTexture {
  const size = 24;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
    grad.addColorStop(0.55, 'rgba(205, 244, 255, 0.65)');
    grad.addColorStop(1, 'rgba(205, 244, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function basinProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0, 0.14),
    new THREE.Vector2(1.96, 0.14),
    new THREE.Vector2(1.92, 0.24),
    new THREE.Vector2(1.8, 0.34),
    new THREE.Vector2(1.88, 0.5),
    new THREE.Vector2(1.98, 0.54),
    new THREE.Vector2(1.98, FOUNTAIN_RIM_Y),
    new THREE.Vector2(1.62, FOUNTAIN_RIM_Y),
    new THREE.Vector2(1.58, 0.52),
    new THREE.Vector2(1.54, FOUNTAIN_BASIN_FLOOR_Y),
    new THREE.Vector2(0, FOUNTAIN_BASIN_FLOOR_Y),
  ];
}

function balusterProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0.52, FOUNTAIN_BASIN_FLOOR_Y),
    new THREE.Vector2(0.48, 0.52),
    new THREE.Vector2(0.36, 0.68),
    new THREE.Vector2(0.42, 0.92),
    new THREE.Vector2(0.38, 1.18),
    new THREE.Vector2(0.24, 1.38),
    new THREE.Vector2(0.32, 1.56),
    new THREE.Vector2(0.18, 1.66),
    new THREE.Vector2(0.24, 1.98),
    new THREE.Vector2(0.16, 2.24),
    new THREE.Vector2(0.2, 2.48),
    new THREE.Vector2(0.13, 2.6),
    new THREE.Vector2(0.16, 2.76),
    new THREE.Vector2(0.06, 2.94),
    new THREE.Vector2(0, 3.0),
  ];
}

function lowerBowlProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0.18, 1.58),
    new THREE.Vector2(0.46, 1.64),
    new THREE.Vector2(0.84, 1.76),
    new THREE.Vector2(0.96, 1.88),
    new THREE.Vector2(0.92, 1.93),
    new THREE.Vector2(0.8, 1.91),
    new THREE.Vector2(0.58, 1.8),
    new THREE.Vector2(0.2, 1.76),
  ];
}

function upperBowlProfile(): THREE.Vector2[] {
  return [
    new THREE.Vector2(0.12, 2.48),
    new THREE.Vector2(0.34, 2.54),
    new THREE.Vector2(0.52, 2.66),
    new THREE.Vector2(0.49, 2.71),
    new THREE.Vector2(0.41, 2.69),
    new THREE.Vector2(0.26, 2.62),
    new THREE.Vector2(0.12, 2.6),
  ];
}

/** Fuente circular clásica de doble taza con basamento octogonal, bolardos y caños de bronce. */
export class Fountain implements AnimatedFountain {
  readonly root = new THREE.Group();
  private readonly waterTexture: THREE.Texture;
  private readonly jetMaterial: THREE.MeshBasicMaterial;
  private readonly foamMaterial: THREE.MeshBasicMaterial;
  private readonly dropTexture: THREE.CanvasTexture;
  private readonly dropMaterial: THREE.PointsMaterial;
  private readonly dropPositions: Float32Array;
  private readonly dropGeometry: THREE.BufferGeometry;
  private readonly drops: DropParticle[] = [];
  private readonly centralJet: THREE.Mesh;
  private readonly foamRings: THREE.Mesh[] = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private elapsed = 0;

  constructor(stone: THREE.Material, options: FountainOptions = {}) {
    this.root.name = 'fountain';
    this.root.userData.dynamic = true;
    const scale = options.scale ?? 1;
    this.root.scale.setScalar(scale);

    const trim = options.trim ?? createDefaultTrim();
    if (!options.trim) this.ownedMaterials.push(trim);
    const bronze = options.bronze ?? createDefaultBronze();
    if (!options.bronze) this.ownedMaterials.push(bronze);

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.ownedGeometries.push(g);
      return g;
    };

    // Basamento octogonal escalonado de granito.
    const plinth = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(2.18, 2.26, 0.14, 8)), trim);
    plinth.position.y = 0.07;
    plinth.receiveShadow = true;
    this.root.add(plinth);

    // Pilón hueco moldurado de caliza.
    const radial = isMobileDevice() ? 18 : 28;
    const basin = new THREE.Mesh(trackGeo(new THREE.LatheGeometry(basinProfile(), radial)), stone);
    basin.name = 'fountain-basin';
    basin.castShadow = true;
    basin.receiveShadow = true;
    this.root.add(basin);

    // Fondo interior oscuro del pilón para realzar el azul turquesa del agua.
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x1b4d5c, roughness: 0.9 });
    this.ownedMaterials.push(floorMat);
    const floor = new THREE.Mesh(trackGeo(new THREE.CircleGeometry(1.56, radial)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FOUNTAIN_BASIN_FLOOR_Y + 0.012;
    this.root.add(floor);

    // 4 pilastras decorativas en el brocal con remate esférico de bronce.
    const postGeo = trackGeo(new THREE.BoxGeometry(0.28, 0.44, 0.28));
    const capGeo = trackGeo(new THREE.SphereGeometry(0.11, 10, 8));
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const r = 1.8;
      const post = new THREE.Mesh(postGeo, trim);
      post.position.set(Math.cos(a) * r, 0.44, Math.sin(a) * r);
      post.rotation.y = -a;
      post.castShadow = true;
      const cap = new THREE.Mesh(capGeo, bronze);
      cap.position.set(Math.cos(a) * r, 0.72, Math.sin(a) * r);
      this.root.add(post, cap);
    }

    // Pedestal balaustrado central y doble taza.
    const pedestal = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(balusterProfile(), radial)),
      stone,
    );
    pedestal.castShadow = true;
    const lowerBowl = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(lowerBowlProfile(), radial)),
      stone,
    );
    lowerBowl.name = 'fountain-bowl';
    lowerBowl.castShadow = true;
    const upperBowl = new THREE.Mesh(
      trackGeo(new THREE.LatheGeometry(upperBowlProfile(), Math.max(14, radial - 4))),
      stone,
    );
    upperBowl.castShadow = true;
    // Remate de piña/florón en bronce en la cúspide.
    const finial = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.12, 10, 8)), bronze);
    finial.scale.set(1, 1.45, 1);
    finial.position.y = 3.02;
    this.root.add(pedestal, lowerBowl, upperBowl, finial);

    // Láminas de agua en el pilón y en ambas tazas.
    const { material: waterMaterial, texture: waterTexture } = createWaterMaterial(2.6, 2.6);
    this.waterTexture = waterTexture;
    this.ownedMaterials.push(waterMaterial);

    const lowerWater = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(1.62, radial)),
      waterMaterial,
    );
    lowerWater.name = 'fountain-water';
    lowerWater.rotation.x = -Math.PI / 2;
    lowerWater.position.y = FOUNTAIN_WATER_LEVEL;

    const midWater = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(LOWER_BOWL_RIM_RADIUS, radial)),
      waterMaterial,
    );
    midWater.name = 'fountain-upper-water';
    midWater.rotation.x = -Math.PI / 2;
    midWater.position.y = LOWER_BOWL_WATER_Y;

    const topWater = new THREE.Mesh(
      trackGeo(new THREE.CircleGeometry(UPPER_BOWL_RIM_RADIUS, Math.max(12, radial - 6))),
      waterMaterial,
    );
    topWater.rotation.x = -Math.PI / 2;
    topWater.position.y = UPPER_BOWL_WATER_Y;
    this.root.add(lowerWater, midWater, topWater);

    // 4 caños de bronce en el pedestal con sus arcos de agua hacia el pilón inferior.
    this.jetMaterial = createJetMaterial(0.7);
    this.ownedMaterials.push(this.jetMaterial);
    this.foamMaterial = createJetMaterial(0.42);
    this.ownedMaterials.push(this.foamMaterial);

    const spoutGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.052, 0.18, 6));
    spoutGeo.rotateX(Math.PI / 2);
    const ringGeo = trackGeo(new THREE.RingGeometry(0.1, 0.19, 14));
    ringGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const spout = new THREE.Mesh(spoutGeo, bronze);
      spout.position.set(cos * 0.42, 1.06, sin * 0.42);
      spout.rotation.y = Math.atan2(cos, sin);
      this.root.add(spout);

      const arc = new THREE.Mesh(
        trackGeo(
          makeWaterArcGeometry(
            new THREE.Vector3(cos * 0.49, 1.06, sin * 0.49),
            new THREE.Vector3(cos * 1.18, FOUNTAIN_WATER_LEVEL + 0.01, sin * 1.18),
            1.28,
            0.024,
            8,
          ),
        ),
        this.jetMaterial,
      );
      this.root.add(arc);

      const foam = new THREE.Mesh(ringGeo, this.foamMaterial);
      foam.position.set(cos * 1.18, FOUNTAIN_WATER_LEVEL + 0.014, sin * 1.18);
      this.root.add(foam);
      this.foamRings.push(foam);
    }

    // 4 hilos finos cayendo desde la taza superior a la intermedia.
    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const cos = Math.cos(a);
      const sin = Math.sin(a);
      const spill = new THREE.Mesh(
        trackGeo(
          makeWaterArcGeometry(
            new THREE.Vector3(cos * 0.47, UPPER_BOWL_WATER_Y, sin * 0.47),
            new THREE.Vector3(cos * 0.68, LOWER_BOWL_WATER_Y + 0.01, sin * 0.68),
            UPPER_BOWL_WATER_Y + 0.04,
            0.016,
            6,
          ),
        ),
        this.jetMaterial,
      );
      this.root.add(spill);
    }

    // Chorro vertical principal.
    const jetGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.056, 0.88, 6));
    this.centralJet = new THREE.Mesh(jetGeo, this.jetMaterial);
    this.centralJet.position.y = 3.5;
    this.root.add(this.centralJet);

    // Anillo de espuma alrededor de la cascada de la taza principal.
    const mainFoam = new THREE.Mesh(
      trackGeo(new THREE.RingGeometry(0.92, 1.06, 20)),
      this.foamMaterial,
    );
    mainFoam.rotation.x = -Math.PI / 2;
    mainFoam.position.y = FOUNTAIN_WATER_LEVEL + 0.014;
    this.root.add(mainFoam);
    this.foamRings.push(mainFoam);

    // Partículas ligeras de gotas (reducidas en móvil).
    const count = isMobileDevice() ? 42 : 84;
    this.dropPositions = new Float32Array(count * 3);
    this.dropGeometry = trackGeo(new THREE.BufferGeometry());
    for (let i = 0; i < count; i += 1) {
      const p = this.spawnDrop(i, count);
      p.age = Math.random() * p.life;
      this.drops.push(p);
      this.writeDrop(i, p);
    }
    this.dropGeometry.setAttribute('position', new THREE.BufferAttribute(this.dropPositions, 3));
    this.dropTexture = makeDropTexture();
    this.dropMaterial = new THREE.PointsMaterial({
      color: 0xe6f8ff,
      map: this.dropTexture,
      size: 0.14 * scale,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
    });
    this.ownedMaterials.push(this.dropMaterial);
    const points = new THREE.Points(this.dropGeometry, this.dropMaterial);
    points.frustumCulled = false;
    this.root.add(points);
  }

  private spawnDrop(index: number, total: number): DropParticle {
    const angle = ((index * 2.39996) % (Math.PI * 2)) + (Math.random() - 0.5) * 0.25;
    if (index < total * 0.45) {
      // Surtidor superior cayendo hacia la taza superior / intermedia.
      const speed = 2.6 + Math.random() * 0.85;
      const spread = 0.45 + Math.random() * 0.55;
      return {
        age: 0,
        life: 0.55 + Math.random() * 0.28,
        ox: 0,
        oy: 3.12,
        oz: 0,
        vx: Math.cos(angle) * spread,
        vy: speed,
        vz: Math.sin(angle) * spread,
      };
    }
    // Cascada desde el borde de la taza intermedia al pilón inferior.
    const r = LOWER_BOWL_RIM_RADIUS + 0.04;
    const outward = 0.36 + Math.random() * 0.34;
    return {
      age: 0,
      life: 0.52 + Math.random() * 0.18,
      ox: Math.cos(angle) * r,
      oy: LOWER_BOWL_WATER_Y + 0.02,
      oz: Math.sin(angle) * r,
      vx: Math.cos(angle) * outward,
      vy: 0.22 + Math.random() * 0.25,
      vz: Math.sin(angle) * outward,
    };
  }

  private writeDrop(index: number, p: DropParticle): void {
    const t = p.age;
    const base = index * 3;
    this.dropPositions[base] = p.ox + p.vx * t;
    this.dropPositions[base + 1] = Math.max(
      FOUNTAIN_WATER_LEVEL + 0.01,
      p.oy + p.vy * t - 0.5 * GRAVITY * t * t,
    );
    this.dropPositions[base + 2] = p.oz + p.vz * t;
  }

  update(delta: number): void {
    const dt = Math.min(delta, 0.05);
    this.elapsed += dt;
    this.waterTexture.offset.set(this.elapsed * 0.09, -this.elapsed * 0.06);
    const pulse = 1 + Math.sin(this.elapsed * 6.4) * 0.08;
    this.centralJet.scale.set(1, pulse, 1);
    for (let i = 0; i < this.foamRings.length; i += 1) {
      const s = 0.92 + 0.16 * Math.sin(this.elapsed * 4.2 + i * 1.1);
      this.foamRings[i].scale.set(s, s, 1);
    }
    const total = this.drops.length;
    for (let i = 0; i < total; i += 1) {
      const p = this.drops[i];
      p.age += dt;
      if (p.age >= p.life) {
        const fresh = this.spawnDrop(i, total);
        this.drops[i] = fresh;
        this.writeDrop(i, fresh);
      } else {
        this.writeDrop(i, p);
      }
    }
    (this.dropGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.waterTexture.dispose();
    this.dropTexture.dispose();
    this.ownedGeometries.forEach((g) => g.dispose());
    this.ownedMaterials.forEach((m) => m.dispose());
  }
}

export interface RectangularFountainOptions extends FountainOptions {
  /** Anchura exterior en X (metros). */
  width: number;
  /** Profundidad exterior en Z (metros). */
  depth: number;
}

/**
 * Fuente monumental rectangular para la Plaza del Ayuntamiento: zócalo escalonado de granito,
 * pilón hueco con brocal moldurado de caliza, cuatro pilastras con remate de bronce, tres
 * surtidores centrales en línea y seis caños laterales con arcos parabólicos de agua.
 */
export class RectangularFountain implements AnimatedFountain {
  readonly root = new THREE.Group();
  readonly width: number;
  readonly depth: number;
  private readonly waterTexture: THREE.Texture;
  private readonly jetMaterial: THREE.MeshBasicMaterial;
  private readonly foamMaterial: THREE.MeshBasicMaterial;
  private readonly dropTexture: THREE.CanvasTexture;
  private readonly dropGeometry: THREE.BufferGeometry;
  private readonly dropPositions: Float32Array;
  private readonly drops: DropParticle[] = [];
  private readonly jets: THREE.Mesh[] = [];
  private readonly foamRings: THREE.Mesh[] = [];
  private readonly nozzleOffsets: Array<{ x: number; y: number; z: number; high: boolean }> = [];
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private elapsed = 0;

  constructor(stone: THREE.Material, options: RectangularFountainOptions) {
    this.root.name = 'rectangular-fountain';
    this.root.userData.dynamic = true;
    const { width, depth } = options;
    this.width = width;
    this.depth = depth;

    const trim = options.trim ?? createDefaultTrim();
    if (!options.trim) this.ownedMaterials.push(trim);
    const bronze = options.bronze ?? createDefaultBronze();
    if (!options.bronze) this.ownedMaterials.push(bronze);

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      this.ownedGeometries.push(g);
      return g;
    };

    const wallThick = 0.28;
    const wallHeight = 0.44;
    const plinthHeight = 0.14;
    const rimY = plinthHeight + wallHeight; // 0.58 m
    const waterY = rimY - 0.09; // 0.49 m
    const innerW = width - wallThick * 2;
    const innerD = depth - wallThick * 2;

    // Zócalo inferior de granito.
    const plinth = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(width + 0.34, plinthHeight, depth + 0.34)),
      trim,
    );
    plinth.position.y = plinthHeight * 0.5;
    plinth.receiveShadow = true;
    this.root.add(plinth);

    // 4 muros perimetrales + brocal superior saliente.
    const sideWallGeo = trackGeo(new THREE.BoxGeometry(wallThick, wallHeight, depth));
    const endWallGeo = trackGeo(new THREE.BoxGeometry(innerW, wallHeight, wallThick));
    const sideCopingGeo = trackGeo(new THREE.BoxGeometry(wallThick + 0.1, 0.09, depth + 0.1));
    const endCopingGeo = trackGeo(new THREE.BoxGeometry(innerW + 0.04, 0.09, wallThick + 0.1));

    for (const sign of [-1, 1] as const) {
      const side = new THREE.Mesh(sideWallGeo, stone);
      side.position.set(sign * (width * 0.5 - wallThick * 0.5), plinthHeight + wallHeight * 0.5, 0);
      side.castShadow = true;
      side.receiveShadow = true;
      const sideCap = new THREE.Mesh(sideCopingGeo, stone);
      sideCap.position.set(sign * (width * 0.5 - wallThick * 0.5), rimY - 0.02, 0);
      sideCap.castShadow = true;

      const end = new THREE.Mesh(endWallGeo, stone);
      end.position.set(0, plinthHeight + wallHeight * 0.5, sign * (depth * 0.5 - wallThick * 0.5));
      end.castShadow = true;
      end.receiveShadow = true;
      const endCap = new THREE.Mesh(endCopingGeo, stone);
      endCap.position.set(0, rimY - 0.02, sign * (depth * 0.5 - wallThick * 0.5));
      endCap.castShadow = true;
      this.root.add(side, sideCap, end, endCap);
    }

    // 4 pilastras de esquina con bola de bronce.
    const postGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.72, 0.42));
    const ballGeo = trackGeo(new THREE.SphereGeometry(0.14, 10, 8));
    for (const sx of [-1, 1] as const) {
      for (const sz of [-1, 1] as const) {
        const px = sx * (width * 0.5 - 0.12);
        const pz = sz * (depth * 0.5 - 0.12);
        const post = new THREE.Mesh(postGeo, trim);
        post.position.set(px, 0.38, pz);
        post.castShadow = true;
        const ball = new THREE.Mesh(ballGeo, bronze);
        ball.position.set(px, 0.84, pz);
        this.root.add(post, ball);
      }
    }

    // Fondo oscuro y lámina de agua rectangular.
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x164452, roughness: 0.92 });
    this.ownedMaterials.push(floorMat);
    const floor = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(innerW, innerD)), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = plinthHeight + 0.08;

    const { material: waterMaterial, texture: waterTexture } = createWaterMaterial(
      Math.max(1.5, innerW * 1.1),
      Math.max(1.5, innerD * 1.1),
    );
    this.waterTexture = waterTexture;
    this.ownedMaterials.push(waterMaterial);
    const water = new THREE.Mesh(
      trackGeo(new THREE.PlaneGeometry(innerW + 0.04, innerD + 0.04)),
      waterMaterial,
    );
    water.name = 'rectangular-fountain-water';
    water.rotation.x = -Math.PI / 2;
    water.position.y = waterY;
    this.root.add(floor, water);

    this.jetMaterial = createJetMaterial(0.74);
    this.foamMaterial = createJetMaterial(0.45);
    this.ownedMaterials.push(this.jetMaterial, this.foamMaterial);

    // 3 surtidores alineados en el eje largo (el central más alto con pedestal y taza).
    const alongZ = depth >= width;
    const span = alongZ ? innerD : innerW;
    const offsets = [-span * 0.28, 0, span * 0.28];
    const foamGeo = trackGeo(new THREE.RingGeometry(0.14, 0.24, 14));
    foamGeo.rotateX(-Math.PI / 2);

    for (let i = 0; i < offsets.length; i += 1) {
      const off = offsets[i];
      const cx = alongZ ? 0 : off;
      const cz = alongZ ? off : 0;
      const isCenter = i === 1;
      const baseH = isCenter ? 1.18 : 0.62;
      const col = new THREE.Mesh(
        trackGeo(
          new THREE.CylinderGeometry(isCenter ? 0.2 : 0.14, isCenter ? 0.34 : 0.22, baseH, 10),
        ),
        stone,
      );
      col.position.set(cx, plinthHeight + baseH * 0.5, cz);
      col.castShadow = true;
      this.root.add(col);

      let nozzleY = plinthHeight + baseH + 0.12;
      if (isCenter) {
        const cup = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.62, 0.22, 0.26, 16)),
          stone,
        );
        cup.position.set(cx, plinthHeight + baseH + 0.1, cz);
        cup.castShadow = true;
        const cupWater = new THREE.Mesh(
          trackGeo(new THREE.CircleGeometry(0.54, 14)),
          waterMaterial,
        );
        cupWater.rotation.x = -Math.PI / 2;
        cupWater.position.set(cx, plinthHeight + baseH + 0.22, cz);
        const crown = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.12, 10, 8)), bronze);
        crown.position.set(cx, plinthHeight + baseH + 0.3, cz);
        this.root.add(cup, cupWater, crown);
        nozzleY = plinthHeight + baseH + 0.38;
      } else {
        const nozzle = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.05, 0.09, 0.18, 8)),
          bronze,
        );
        nozzle.position.set(cx, plinthHeight + baseH + 0.09, cz);
        this.root.add(nozzle);
      }

      const jetH = isCenter ? 1.05 : 0.68;
      const jet = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.022, isCenter ? 0.058 : 0.042, jetH, 6)),
        this.jetMaterial,
      );
      jet.position.set(cx, nozzleY + jetH * 0.5, cz);
      this.root.add(jet);
      this.jets.push(jet);
      this.nozzleOffsets.push({ x: cx, y: nozzleY + jetH * 0.2, z: cz, high: isCenter });

      const foam = new THREE.Mesh(foamGeo, this.foamMaterial);
      foam.position.set(cx, waterY + 0.015, cz);
      if (isCenter) foam.scale.setScalar(1.9);
      this.root.add(foam);
      this.foamRings.push(foam);
    }

    // 6 caños laterales de bronce (3 por lado largo) lanzando arcos hacia el centro.
    const spoutGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.04, 0.14, 6));
    const sidePos = (alongZ ? innerW : innerD) * 0.5;
    for (const off of [-span * 0.32, 0, span * 0.32]) {
      for (const sign of [-1, 1] as const) {
        const sx = alongZ ? sign * (sidePos - 0.02) : off;
        const sz = alongZ ? off : sign * (sidePos - 0.02);
        const ex = alongZ ? sign * 0.28 : off;
        const ez = alongZ ? off : sign * 0.28;
        const spout = new THREE.Mesh(spoutGeo, bronze);
        spout.position.set(sx, rimY - 0.02, sz);
        spout.rotation.z = alongZ ? Math.PI / 2 : 0;
        spout.rotation.x = alongZ ? 0 : Math.PI / 2;
        this.root.add(spout);

        const arc = new THREE.Mesh(
          trackGeo(
            makeWaterArcGeometry(
              new THREE.Vector3(sx, rimY - 0.01, sz),
              new THREE.Vector3(ex, waterY + 0.01, ez),
              rimY + 0.42,
              0.019,
              7,
            ),
          ),
          this.jetMaterial,
        );
        this.root.add(arc);
      }
    }

    // Gotas animadas sobre los 3 surtidores.
    const count = isMobileDevice() ? 36 : 72;
    this.dropPositions = new Float32Array(count * 3);
    this.dropGeometry = trackGeo(new THREE.BufferGeometry());
    for (let i = 0; i < count; i += 1) {
      const p = this.spawnDrop(i);
      p.age = Math.random() * p.life;
      this.drops.push(p);
      this.writeDrop(i, p);
    }
    this.dropGeometry.setAttribute('position', new THREE.BufferAttribute(this.dropPositions, 3));
    this.dropTexture = makeDropTexture();
    const dropMat = new THREE.PointsMaterial({
      color: 0xe6f8ff,
      map: this.dropTexture,
      size: 0.14,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
    });
    this.ownedMaterials.push(dropMat);
    const points = new THREE.Points(this.dropGeometry, dropMat);
    points.frustumCulled = false;
    this.root.add(points);
  }

  private spawnDrop(index: number): DropParticle {
    const nozzle = this.nozzleOffsets[index % this.nozzleOffsets.length];
    const angle = Math.random() * Math.PI * 2;
    const spread = nozzle.high ? 0.35 + Math.random() * 0.55 : 0.22 + Math.random() * 0.32;
    return {
      age: 0,
      life: nozzle.high ? 0.62 + Math.random() * 0.24 : 0.46 + Math.random() * 0.18,
      ox: nozzle.x,
      oy: nozzle.y,
      oz: nozzle.z,
      vx: Math.cos(angle) * spread,
      vy: nozzle.high ? 2.8 + Math.random() * 0.8 : 2.1 + Math.random() * 0.6,
      vz: Math.sin(angle) * spread,
    };
  }

  private writeDrop(index: number, p: DropParticle): void {
    const t = p.age;
    const base = index * 3;
    this.dropPositions[base] = p.ox + p.vx * t;
    this.dropPositions[base + 1] = Math.max(0.5, p.oy + p.vy * t - 0.5 * GRAVITY * t * t);
    this.dropPositions[base + 2] = p.oz + p.vz * t;
  }

  update(delta: number): void {
    const dt = Math.min(delta, 0.05);
    this.elapsed += dt;
    this.waterTexture.offset.set(0, -this.elapsed * 0.085);
    for (let i = 0; i < this.jets.length; i += 1) {
      const pulse = 1 + Math.sin(this.elapsed * 6.0 + i * 1.4) * 0.09;
      this.jets[i].scale.set(1, pulse, 1);
    }
    for (let i = 0; i < this.foamRings.length; i += 1) {
      const base = i === 1 ? 1.85 : 1;
      const s = base * (0.94 + 0.14 * Math.sin(this.elapsed * 4.0 + i * 1.2));
      this.foamRings[i].scale.set(s, s, 1);
    }
    for (let i = 0; i < this.drops.length; i += 1) {
      const p = this.drops[i];
      p.age += dt;
      if (p.age >= p.life) {
        const fresh = this.spawnDrop(i);
        this.drops[i] = fresh;
        this.writeDrop(i, fresh);
      } else {
        this.writeDrop(i, p);
      }
    }
    (this.dropGeometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.waterTexture.dispose();
    this.dropTexture.dispose();
    this.ownedGeometries.forEach((g) => g.dispose());
    this.ownedMaterials.forEach((m) => m.dispose());
  }
}
