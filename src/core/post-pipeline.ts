import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

export interface PostOptions {
  /** Bloom, AO y gradación completa. Sin esto solo hay niebla atmosférica y viñeta. */
  cinematic: boolean;
  /** Oclusión ambiental (GTAO); cara en perfiles altos. */
  ambientOcclusion: boolean;
  /** Muestras MSAA del búfer HDR. */
  samples: number;
  /** Modo ligero (móvil): evita los 22 muestreos de rayos solares y el grano por píxel. */
  lightweight?: boolean;
}

const ATMOSPHERE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uInvProjection: { value: new THREE.Matrix4() },
    uCameraWorld: { value: new THREE.Matrix4() },
    uCameraPos: { value: new THREE.Vector3() },
    uFogColor: { value: new THREE.Color(0xb6c3b3) },
    uSunColor: { value: new THREE.Color(0xffdfad) },
    uSunDir: { value: new THREE.Vector3(-0.5, 0.7, 0.4).normalize() },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVisible: { value: 0 },
    uDensity: { value: 0.008 },
    uHeightFalloff: { value: 0.09 },
    uShaftStrength: { value: 0.32 },
    uSaturation: { value: 1.12 },
    uContrast: { value: 1.05 },
    uShadowTint: { value: new THREE.Color(0.86, 1.0, 1.04) },
    uHighlightTint: { value: new THREE.Color(1.05, 0.99, 0.9) },
    uVignette: { value: 0.32 },
    uGrain: { value: 0.025 },
    uNightness: { value: 0 },
    uTime: { value: 0 },
    uResolution: { value: new THREE.Vector2(1, 1) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tDepth;
    uniform mat4 uInvProjection;
    uniform mat4 uCameraWorld;
    uniform vec3 uCameraPos;
    uniform vec3 uFogColor;
    uniform vec3 uSunColor;
    uniform vec3 uSunDir;
    uniform vec2 uSunScreen;
    uniform float uSunVisible;
    uniform float uDensity;
    uniform float uHeightFalloff;
    uniform float uShaftStrength;
    uniform float uSaturation;
    uniform float uContrast;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uNightness;
    uniform float uTime;
    uniform vec2 uResolution;
    varying vec2 vUv;

    float hash(vec2 p) {
      p = fract(p * vec2(443.897, 441.423));
      p += dot(p, p.yx + 19.19);
      return fract((p.x + p.y) * p.x);
    }

    vec3 worldFromDepth(vec2 uv, float depth) {
      vec4 ndc = vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
      vec4 view = uInvProjection * ndc;
      view /= view.w;
      return (uCameraWorld * vec4(view.xyz, 1.0)).xyz;
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      float depth = texture2D(tDepth, vUv).x;
      vec3 color = base.rgb;

      // Niebla volumétrica de altura: se densifica cerca del suelo y dispersa la luz del sol.
      if (depth < 0.9999) {
        vec3 world = worldFromDepth(vUv, depth);
        vec3 toPoint = world - uCameraPos;
        float dist = length(toPoint);
        vec3 dir = toPoint / max(dist, 0.001);
        float heightAvg = (world.y + uCameraPos.y) * 0.5;
        float column = exp(-uHeightFalloff * max(heightAvg, 0.0));
        float opticalDepth = uDensity * column * dist * (1.0 - exp(-dist * 0.004));
        float fog = 1.0 - exp(-opticalDepth);
        float sunAmount = pow(max(dot(dir, normalize(uSunDir)), 0.0), 6.0);
        vec3 scatter = mix(uFogColor, uSunColor, sunAmount * 0.55);
        color = mix(color, scatter, clamp(fog, 0.0, 0.92));
      }

      // Rayos de sol radiales: muestreo hacia la posición del sol en pantalla, solo sobre zonas brillantes.
      if (uSunVisible > 0.5 && uShaftStrength > 0.0) {
        vec2 delta = (uSunScreen - vUv) / 22.0;
        vec2 coord = vUv;
        vec3 shaft = vec3(0.0);
        float weight = 1.0;
        for (int i = 0; i < 22; i++) {
          coord += delta;
          vec3 s = texture2D(tDiffuse, clamp(coord, 0.001, 0.999)).rgb;
          float bright = max(max(s.r, s.g), s.b);
          shaft += uSunColor * smoothstep(0.8, 1.6, bright) * weight;
          weight *= 0.93;
        }
        color += shaft * uShaftStrength * 0.045 * (1.0 - uNightness);
      }

      // Gradación: contraste suave, saturación y split-toning cálido/frío.
      float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
      color = mix(vec3(luma), color, uSaturation);
      color = (color - 0.5) * uContrast + 0.5;
      float highlight = smoothstep(0.25, 0.9, luma);
      color *= mix(uShadowTint, uHighlightTint, highlight);

      // Viñeta y grano de película, muy contenidos para no volver al look retro.
      vec2 centered = vUv - 0.5;
      float vignette = 1.0 - uVignette * pow(length(centered * vec2(1.25, 1.0)) * 1.35, 2.2);
      color *= clamp(vignette, 0.0, 1.0);
      float grain = hash(vUv * uResolution + fract(uTime) * 91.7) - 0.5;
      color += grain * uGrain;

      gl_FragColor = vec4(max(color, 0.0), base.a);
    }
  `,
};

/** Pase de atmósfera y gradación; lee profundidad del búfer HDR para niebla física. */
class AtmospherePass extends Pass {
  private readonly material: THREE.ShaderMaterial;
  private readonly quad: FullScreenQuad;
  private readonly sunWorld = new THREE.Vector3();
  private readonly projected = new THREE.Vector3();

  constructor() {
    super();
    this.material = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(ATMOSPHERE_SHADER.uniforms),
      vertexShader: ATMOSPHERE_SHADER.vertexShader,
      fragmentShader: ATMOSPHERE_SHADER.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.material);
  }

  get uniforms(): Record<string, THREE.IUniform> {
    return this.material.uniforms;
  }

  /** Actualiza matrices, niebla y posición del sol para el fotograma actual. */
  prepare(
    camera: THREE.PerspectiveCamera,
    sunDirection: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    nightness: number,
    time: number,
    size: THREE.Vector2,
  ): void {
    // Matrices al día antes de reconstruir profundidad y proyectar el sol.
    camera.updateMatrixWorld();
    const u = this.material.uniforms;
    u.uInvProjection.value.copy(camera.projectionMatrixInverse);
    u.uCameraWorld.value.copy(camera.matrixWorld);
    u.uCameraPos.value.copy(camera.position);
    u.uSunDir.value.copy(sunDirection).normalize();
    u.uSunColor.value.copy(sunColor);
    u.uFogColor.value.copy(fogColor);
    u.uNightness.value = nightness;
    u.uTime.value = time;
    u.uResolution.value.copy(size);
    // Posición del sol en pantalla (si está delante de la cámara).
    this.sunWorld.copy(camera.position).addScaledVector(u.uSunDir.value, 400);
    this.projected.copy(this.sunWorld).project(camera);
    const inFront = this.projected.z < 1 && this.projected.z > -1;
    u.uSunVisible.value = inFront ? 1 : 0;
    u.uSunScreen.value.set(this.projected.x * 0.5 + 0.5, this.projected.y * 0.5 + 0.5);
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    this.material.uniforms.tDiffuse.value = readBuffer.texture;
    this.material.uniforms.tDepth.value = readBuffer.depthTexture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    if (this.clear) renderer.clear();
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.material.dispose();
    this.quad.dispose();
  }
}

/**
 * Cadena de post-proceso cinematográfica: niebla volumétrica → AO → bloom → gradación → salida.
 * `GTAOPass` y `UnrealBloomPass` se crean de forma diferida solo cuando se activan para no
 * reservar decenas de render targets en VRAM móvil sin usarlos.
 */
export class PostPipeline {
  private readonly composer: EffectComposer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly renderPass: RenderPass;
  private readonly atmosphere: AtmospherePass;
  private bloom: UnrealBloomPass | null = null;
  private ao: GTAOPass | null = null;
  private readonly output: OutputPass;
  private readonly size = new THREE.Vector2(1, 1);
  private readonly sunDirection = new THREE.Vector3(-40, 62, 26);
  private readonly sunColor = new THREE.Color(0xffdfad);
  private readonly fogColor = new THREE.Color(0xb6c3b3);

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    options: PostOptions,
  ) {
    this.scene = scene;
    this.camera = camera;
    const target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: options.samples,
      depthBuffer: true,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    this.composer = new EffectComposer(renderer, target);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.atmosphere = new AtmospherePass();
    this.composer.addPass(this.atmosphere);
    this.output = new OutputPass();
    this.composer.addPass(this.output);
    this.configure(options);
  }

  private insertBeforeOutput(pass: Pass): void {
    const outputIndex = this.composer.passes.indexOf(this.output);
    this.composer.insertPass(pass, outputIndex >= 0 ? outputIndex : this.composer.passes.length);
  }

  configure(options: PostOptions): void {
    const wantAo = options.cinematic && options.ambientOcclusion;
    if (wantAo && !this.ao) {
      this.ao = new GTAOPass(this.scene, this.camera, this.size.x, this.size.y);
      this.ao.output = GTAOPass.OUTPUT.Default;
      this.insertBeforeOutput(this.ao);
    }
    if (this.ao) this.ao.enabled = wantAo;

    if (options.cinematic && !this.bloom) {
      this.bloom = new UnrealBloomPass(
        new THREE.Vector2(Math.max(1, this.size.x >> 1), Math.max(1, this.size.y >> 1)),
        0.3,
        0.55,
        0.92,
      );
      this.insertBeforeOutput(this.bloom);
    }
    if (this.bloom) this.bloom.enabled = options.cinematic;

    const light = Boolean(options.lightweight);
    this.atmosphere.uniforms.uSaturation.value = options.cinematic ? 1.12 : 1.04;
    this.atmosphere.uniforms.uShaftStrength.value = light ? 0 : options.cinematic ? 0.32 : 0.12;
    this.atmosphere.uniforms.uVignette.value = options.cinematic ? 0.32 : 0.18;
    this.atmosphere.uniforms.uGrain.value = light ? 0 : 0.025;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.floor(width * pixelRatio));
    const h = Math.max(1, Math.floor(height * pixelRatio));
    this.size.set(w, h);
    this.composer.setPixelRatio(1);
    this.composer.setSize(w, h);
    this.bloom?.setSize(Math.max(1, w >> 1), Math.max(1, h >> 1));
    this.ao?.setSize(w, h);
    this.atmosphere.uniforms.uResolution.value.set(w, h);
  }

  /** Dirección del sol (desde el objetivo hacia el sol), color y oscuridad nocturna. */
  setLighting(
    sunPosition: THREE.Vector3,
    sunColor: THREE.Color,
    fogColor: THREE.Color,
    nightness: number,
  ): void {
    this.sunDirection.copy(sunPosition).normalize();
    this.sunColor.copy(sunColor);
    this.fogColor.copy(fogColor);
    this.lastNightness = nightness;
  }

  private lastNightness = 0;

  render(camera: THREE.PerspectiveCamera, elapsed: number): void {
    this.atmosphere.prepare(
      camera,
      this.sunDirection,
      this.sunColor,
      this.fogColor,
      this.lastNightness,
      elapsed,
      this.size,
    );
    this.composer.render();
  }

  dispose(): void {
    this.composer.dispose();
    this.atmosphere.dispose();
    this.bloom?.dispose();
    this.ao?.dispose();
    this.output.dispose();
  }
}
