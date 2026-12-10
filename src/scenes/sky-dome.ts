/**
 * Cielo de 360º con las panorámicas de src/assets/background, en orden numérico ascendente.
 *
 * Las 25 imágenes (equirectangulares) se reparten a lo largo de las 24 horas del juego: cada
 * imagen ocupa una franja del día y se funde con la siguiente. Solo se cargan las dos que se
 * están mezclando, con una caché pequeña, para no mantener en memoria las 25 texturas.
 */

import * as THREE from 'three';

/** URLs de las panorámicas ordenadas por número (01 → 25). */
export function skyFrameUrls(): Array<() => Promise<string>> {
  // Vite resuelve import.meta.glob en el bundle; fuera de Vite (pruebas en Node) no hay cielo.
  const frameLoaders: Record<string, () => Promise<string>> =
    typeof import.meta.glob === 'function'
      ? import.meta.glob<string>('../assets/background/Panorama_Sky_*.png', {
          query: '?url',
          import: 'default',
        })
      : {};
  return Object.entries(frameLoaders)
    .map(([path, load]) => ({ number: Number(/Panorama_Sky_(\d+)/.exec(path)?.[1] ?? 0), load }))
    .filter((entry) => entry.number > 0)
    .sort((a, b) => a.number - b.number)
    .map((entry) => entry.load);
}

const CACHE_LIMIT = 4;

const vertexShader = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uFrameA;
  uniform sampler2D uFrameB;
  uniform float uMix;
  uniform float uBrightness;
  varying vec3 vDirection;
  void main() {
    vec3 d = normalize(vDirection);
    float u = atan(d.z, d.x) / (2.0 * 3.14159265) + 0.5;
    float v = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;
    vec3 a = texture2D(uFrameA, vec2(u, v)).rgb;
    vec3 b = texture2D(uFrameB, vec2(u, v)).rgb;
    gl_FragColor = vec4(mix(a, b, uMix) * uBrightness, 1.0);
  }
`;

export class SkyDome {
  readonly mesh: THREE.Mesh;
  private readonly loaders = skyFrameUrls();
  private readonly loader = new THREE.TextureLoader();
  private readonly cache = new Map<number, THREE.Texture>();
  private readonly pending = new Map<number, Promise<THREE.Texture>>();
  private readonly uniforms = {
    uFrameA: { value: null as THREE.Texture | null },
    uFrameB: { value: null as THREE.Texture | null },
    uMix: { value: 0 },
    uBrightness: { value: 1 },
  };
  private currentA = -1;
  private currentB = -1;
  private readonly fallback = new THREE.DataTexture(new Uint8Array([8, 10, 18, 255]), 1, 1);

  constructor() {
    this.fallback.needsUpdate = true;
    this.uniforms.uFrameA.value = this.fallback;
    this.uniforms.uFrameB.value = this.fallback;
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(60, 40, 20), material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
  }

  get frameCount(): number {
    return this.loaders.length;
  }

  /**
   * Coloca el cielo para una hora del día (0 a 24). `brightness` atenúa el cielo de noche.
   * Se llama en cada frame con la posición de la cámara para que la cúpula la siga.
   */
  update(hours: number, brightness: number, cameraPosition: THREE.Vector3): void {
    this.mesh.position.copy(cameraPosition);
    this.uniforms.uBrightness.value = brightness;
    const count = this.loaders.length;
    if (!count) return;
    const position = ((((hours % 24) + 24) % 24) / 24) * count;
    const indexA = Math.floor(position) % count;
    const indexB = (indexA + 1) % count;
    const fraction = position - Math.floor(position);
    this.uniforms.uMix.value = fraction;
    if (indexA !== this.currentA) this.select(indexA, 'A');
    if (indexB !== this.currentB) this.select(indexB, 'B');
  }

  private select(index: number, slot: 'A' | 'B'): void {
    const cached = this.cache.get(index);
    if (cached) {
      this.assign(index, slot, cached);
      return;
    }
    this.load(index).then((texture) => {
      if (slot === 'A' && this.currentA !== index) return;
      this.assign(index, slot, texture);
    });
  }

  private assign(index: number, slot: 'A' | 'B', texture: THREE.Texture): void {
    if (slot === 'A') {
      this.currentA = index;
      this.uniforms.uFrameA.value = texture;
    } else {
      this.currentB = index;
      this.uniforms.uFrameB.value = texture;
    }
  }

  private load(index: number): Promise<THREE.Texture> {
    const existing = this.pending.get(index);
    if (existing) return existing;
    const promise = this.loaders[index]()
      .then((url) => this.loader.loadAsync(url))
      .then((texture) => {
        texture.colorSpace = THREE.NoColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.anisotropy = 4;
        this.remember(index, texture);
        return texture;
      });
    this.pending.set(index, promise);
    return promise;
  }

  private remember(index: number, texture: THREE.Texture): void {
    this.cache.set(index, texture);
    if (this.cache.size <= CACHE_LIMIT) return;
    // Descarta la textura más alejada de las que se están mostrando.
    let victim = -1;
    let distance = -1;
    for (const key of this.cache.keys()) {
      if (key === this.currentA || key === this.currentB || key === index) continue;
      const span = Math.min(
        Math.abs(key - this.currentA),
        this.loaders.length - Math.abs(key - this.currentA),
      );
      if (span > distance) {
        distance = span;
        victim = key;
      }
    }
    if (victim >= 0) {
      this.cache.get(victim)?.dispose();
      this.cache.delete(victim);
      this.pending.delete(victim);
    }
  }

  dispose(): void {
    for (const texture of this.cache.values()) texture.dispose();
    this.cache.clear();
    this.pending.clear();
    this.fallback.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
