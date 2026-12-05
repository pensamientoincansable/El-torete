import * as THREE from 'three';
import type { VehicleDefinition } from '../data/vehicles';

/** Estado por emisor: resto fraccional de partículas pendientes entre fotogramas. */
export interface ExhaustEmitterState {
  accumulator: number;
}

interface Particle {
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  startSize: number;
  endSize: number;
  startAlpha: number;
}

const SCRATCH_OFFSET = new THREE.Vector3();

const VERTEX_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aShade;
  uniform float uHeight;
  varying float vAlpha;
  varying float vShade;
  #include <fog_pars_vertex>
  void main() {
    vAlpha = aAlpha;
    vShade = aShade;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float pixels = aSize * projectionMatrix[1][1] * uHeight * 0.5 / max(0.05, -mvPosition.z);
    gl_PointSize = aAlpha > 0.001 ? min(pixels, 420.0) : 0.0;
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uMap;
  uniform vec3 uLight;
  uniform vec3 uDark;
  varying float vAlpha;
  varying float vShade;
  #include <fog_pars_fragment>
  void main() {
    float mask = texture2D(uMap, gl_PointCoord).a;
    float alpha = mask * vAlpha;
    if (alpha < 0.004) discard;
    vec3 color = mix(uLight, uDark, vShade);
    gl_FragColor = vec4(color, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    #include <fog_fragment>
  }
`;

/** Disco suave generado en memoria (sin canvas) para que funcione también en Node/tests. */
function makeSmokeTexture(size = 64): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = size / 2;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5 - half) / half;
      const dy = (y + 0.5 - half) / half;
      const distance = Math.min(1, Math.hypot(dx, dy));
      // Núcleo denso y borde difuminado, con algo de irregularidad radial.
      const wobble = 0.92 + 0.08 * Math.sin(Math.atan2(dy, dx) * 5);
      const falloff = Math.pow(Math.max(0, 1 - distance / wobble), 1.7);
      const index = (y * size + x) * 4;
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = Math.round(falloff * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Humo de tubos de escape para todos los vehículos: un único sistema de partículas en
 * coordenadas de mundo (el humo se queda atrás cuando el coche avanza) y una sola
 * llamada de dibujo. Los emisores llaman a `emitVehicle` cada fotograma.
 */
export class ExhaustSmokeSystem {
  readonly points: THREE.Points;
  private readonly capacity: number;
  private readonly particles: Particle[] = [];
  private readonly positions: Float32Array;
  private readonly sizes: Float32Array;
  private readonly alphas: Float32Array;
  private readonly shades: Float32Array;
  private readonly material: THREE.ShaderMaterial;
  private readonly texture: THREE.DataTexture;
  private readonly bufferSize = new THREE.Vector2();
  private cursor = 0;
  private alive = 0;

  constructor(capacity = 320) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 3);
    this.sizes = new Float32Array(capacity);
    this.alphas = new Float32Array(capacity);
    this.shades = new Float32Array(capacity);
    for (let index = 0; index < capacity; index += 1) {
      this.particles.push({
        life: 0,
        maxLife: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        startSize: 0,
        endSize: 0,
        startAlpha: 0,
      });
      this.positions[index * 3 + 1] = -50;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(this.sizes, 1));
    geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alphas, 1));
    geometry.setAttribute('aShade', new THREE.BufferAttribute(this.shades, 1));
    this.texture = makeSmokeTexture();
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        {
          uMap: { value: null },
          uHeight: { value: 720 },
          uLight: { value: new THREE.Color(0x9ea3a6) },
          uDark: { value: new THREE.Color(0x3c3d41) },
        },
      ]),
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      fog: true,
    });
    this.material.uniforms.uMap.value = this.texture;
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.points.visible = false;
    this.points.onBeforeRender = (renderer): void => {
      renderer.getDrawingBufferSize(this.bufferSize);
      this.material.uniforms.uHeight.value = this.bufferSize.y;
    };
  }

  /** Punto de salida del tubo de escape en coordenadas locales del vehículo (morro hacia -Z). */
  static exhaustOffset(definition: VehicleDefinition, target: THREE.Vector3): THREE.Vector3 {
    if (definition.bodyStyle === 'motorcycle') {
      return target.set(0.17, 0.38, definition.length * 0.36);
    }
    const offroad = definition.bodyStyle === 'offroad';
    const van = definition.bodyStyle === 'van';
    const wheelRadius = offroad ? 0.41 : van ? 0.37 : 0.32;
    return target.set(
      definition.width * 0.31,
      wheelRadius + (offroad ? 0.3 : 0.2),
      definition.length * 0.5 + 0.2,
    );
  }

  /**
   * Emite humo según el régimen del motor. `throttle` en -1..1 y `speed` en m/s.
   * A ralentí sale un hilo tenue; al acelerar a fondo desde parado, bocanadas densas.
   */
  emitVehicle(
    definition: VehicleDefinition,
    x: number,
    z: number,
    yaw: number,
    throttle: number,
    speed: number,
    delta: number,
    state: ExhaustEmitterState,
  ): void {
    const load = Math.min(1, Math.abs(throttle));
    const crawl = THREE.MathUtils.clamp(1 - Math.abs(speed) / 9, 0, 1);
    const surge = load * crawl; // arrancadas: motor a tope con el coche casi parado
    const rate = 4.5 + load * 18 + surge * 22;
    state.accumulator += rate * delta;
    if (state.accumulator < 1) return;

    const offset = ExhaustSmokeSystem.exhaustOffset(definition, SCRATCH_OFFSET);
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    const originX = x + offset.x * cos + offset.z * sin;
    const originZ = z - offset.x * sin + offset.z * cos;
    // Hacia atrás en mundo = +Z local girado por yaw.
    const backX = sin;
    const backZ = cos;
    const density = 0.5 + load * 0.5 + surge * 0.6;
    while (state.accumulator >= 1) {
      state.accumulator -= 1;
      this.spawn(originX, offset.y, originZ, backX, backZ, speed, density, surge);
    }
  }

  update(delta: number): void {
    if (this.alive === 0) {
      this.points.visible = false;
      return;
    }
    this.points.visible = true;
    const damping = Math.exp(-1.7 * delta);
    for (let index = 0; index < this.capacity; index += 1) {
      const particle = this.particles[index];
      if (particle.life <= 0) continue;
      particle.life -= delta;
      if (particle.life <= 0) {
        this.alive -= 1;
        this.alphas[index] = 0;
        this.sizes[index] = 0;
        this.positions[index * 3 + 1] = -50;
        continue;
      }
      const t = 1 - particle.life / particle.maxLife;
      particle.vx *= damping;
      particle.vz *= damping;
      particle.vy = particle.vy * damping + 0.55 * delta;
      const base = index * 3;
      this.positions[base] += particle.vx * delta;
      this.positions[base + 1] += particle.vy * delta;
      this.positions[base + 2] += particle.vz * delta;
      this.sizes[index] = THREE.MathUtils.lerp(particle.startSize, particle.endSize, Math.sqrt(t));
      const fadeIn = Math.min(1, t * 9);
      this.alphas[index] = particle.startAlpha * fadeIn * (1 - t) * (1 - t * 0.35);
    }
    const geometry = this.points.geometry;
    (geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
    (geometry.attributes.aShade as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
    this.texture.dispose();
  }

  private spawn(
    x: number,
    y: number,
    z: number,
    backX: number,
    backZ: number,
    speed: number,
    density: number,
    surge: number,
  ): void {
    const index = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    const particle = this.particles[index];
    if (particle.life <= 0) this.alive += 1;
    const jitter = (): number => (Math.random() - 0.5) * 0.4;
    const push = 1.1 + density * 1.3 + Math.random() * 0.4;
    // Arrastre del aire: el humo sale hacia atrás pero el coche en marcha lo deja atrás.
    const drift = Math.min(1.2, Math.abs(speed) * 0.06);
    particle.maxLife = 0.9 + Math.random() * 0.8 + surge * 0.3;
    particle.life = particle.maxLife;
    particle.vx = backX * (push + drift) + jitter();
    particle.vz = backZ * (push + drift) + jitter();
    particle.vy = 0.25 + Math.random() * 0.3;
    particle.startSize = 0.16 + Math.random() * 0.1;
    particle.endSize = 0.75 + density * 0.6 + Math.random() * 0.3;
    particle.startAlpha = 0.16 + density * 0.2;
    const base = index * 3;
    this.positions[base] = x + jitter() * 0.2;
    this.positions[base + 1] = y;
    this.positions[base + 2] = z + jitter() * 0.2;
    this.sizes[index] = particle.startSize;
    this.alphas[index] = 0;
    this.shades[index] = THREE.MathUtils.clamp(0.25 + surge * 0.7 + Math.random() * 0.15, 0, 1);
  }
}
