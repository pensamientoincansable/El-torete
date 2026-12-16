/**
 * Cielo de 360º con las panorámicas equirectangulares de `src/assets/background`.
 *
 * Cada `Panorama_Sky_NN-512x512.png` es una imagen 2:1 (2048×1024) con la esfera completa:
 * el ecuador en la fila central (v = 0.5, el horizonte) y el cenit en el borde superior (v = 1).
 * La cúpula muestrea exactamente esa parametrización (`u` = longitud, `v` = latitud), de modo
 * que el horizonte de la foto cae en el horizonte del mundo y el sol de cada imagen aparece a
 * la altura real (hacia el oeste, en la misma dirección que la luz direccional del juego).
 *
 * Las 25 imágenes se reparten por la hora del juego para contar el ciclo día/noche: la 25 se
 * desvanece hacia la 01 para cerrar el bucle a medianoche. Solo se mantienen en GPU las dos
 * imágenes que se están mezclando (más una pequeña caché), así que la memoria es constante.
 *
 * Para que el fondo nunca se vea negro: mientras una imagen carga se dibuja un degradado
 * procedural con los colores del horizonte y el cenit de esa hora, y `uBrightness` solo
 * modula ligeramente las imágenes (la 11–15 ya son de noche).
 *
 * Las URLs salen de `sky-frames.ts`, que las importa una a una (nada de `import.meta.glob`).
 * Las `Cubemap_Sky_NN` de la misma carpeta no se dibujan aquí: alimentan el entorno IBL
 * (`sky-environment.ts`), así que los reflejos y la luz ambiente vienen del mismo cielo.
 */

import * as THREE from 'three';
import { PANORAMA_URLS } from './sky-frames';

/**
 * Las 25 panorámicas equirectangulares indexadas por número de archivo. Se leen de
 * `sky-frames.ts` (imports explícitos de Vite): cada entrada es la URL final del asset.
 */
export function skyFrameUrls(): readonly string[] {
  return PANORAMA_URLS;
}

/**
 * Orden de las 25 panorámicas a lo largo del día (0 → medianoche). No sigue el nombre del
 * archivo: se ha elegido por la luminosidad y el color medidos en cada imagen, para que el
 * ciclo pase de la noche cerrada al amanecer, el mediodía, el atardecer y vuelva a la noche.
 * Cada valor es el número que aparece en `Panorama_Sky_NN` y cada imagen se usa una vez.
 */
export const SKY_DAY_ORDER: readonly number[] = [
  15, // 00:00 noche cerrada (la más oscura de las 25)
  10, // 01:00 nubes plomizas y luz de luna
  14, // 02:00 aurora verde sobre el horizonte
  12, // 03:00 nubes moradas de noche
  11, // 04:00 noche azul violácea con luna
  18, // 05:00 horizonte pálido previo al alba
  22, // 06:00 resplandor rojo del amanecer
  8, // 07:00 nubes rosadas con sol bajo
  17, // 08:00 rosa y lila del alba
  3, // 09:00 sol dorado entre nubes
  21, // 10:00 naranjas de mañana
  2, // 11:00 sol brillante tras las nubes
  4, // 12:00 mediodía azul
  5, // 13:00 azul brillante
  6, // 14:00 azul intenso con nubes altas
  24, // 15:00 bruma dorada de la tarde
  9, // 16:00 banda dorada del sol bajo
  23, // 17:00 nubes rosadas
  20, // 18:00 bruma pálida y gris
  13, // 19:00 ocaso sepia
  19, // 20:00 nubes rojas del ocaso
  1, // 21:00 nubes oscuras con luz rosada
  7, // 22:00 cirros violetas
  16, // 23:00 azul de noche con luna
  25, // 23:50 nubes gris azuladas, funden con la medianoche
];

/** Textura del cielo como color (sRGB), repetible en longitud y sin mipmaps (es un fondo). */
function configureSkyTexture(texture: THREE.Texture): THREE.Texture {
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.anisotropy = 1;
  return texture;
}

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
  uniform float uHasA;
  uniform float uHasB;
  uniform float uBrightness;
  uniform float uCrossfade;
  uniform float uYaw;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  varying vec3 vDirection;

  void main() {
    vec3 d = normalize(vDirection);
    // Equirectangular estándar: u = longitud (0..1), v = latitud (0 = nadir, 0.5 = horizonte).
    // uYaw gira la panorámica para que el sol de la foto caiga en la dirección de la luz.
    float u = atan(d.z, d.x) / (2.0 * 3.14159265) + 0.5 + uYaw;
    float v = asin(clamp(d.y, -1.0, 1.0)) / 3.14159265 + 0.5;

    // Cielo de reserva: degradado horizonte → cenit con bruma sobre la línea del horizonte
    // y terreno oscuro por debajo, para que el fondo nunca sea negro mientras carga.
    vec3 sky = mix(uHorizonColor, uZenithColor, smoothstep(0.5, 1.0, v));
    float haze = smoothstep(0.5, 0.56, v) * (1.0 - smoothstep(0.6, 0.9, v));
    sky = mix(sky, uHorizonColor * 1.1, haze * 0.6);
    vec3 ground = uHorizonColor * mix(0.34, 0.12, smoothstep(0.5, 0.0, v));
    vec3 fallback = mix(ground, sky, smoothstep(0.485, 0.515, v));

    // La primera textura manda; la segunda solo entra durante el cruce. Su peso lo lleva un
    // reloj propio (uniforme de cruce), no la posición del reloj del mundo.
    vec3 a = uHasA > 0.5 ? texture2D(uFrameA, vec2(u, v)).rgb : fallback;
    vec3 b = uHasB > 0.5 ? texture2D(uFrameB, vec2(u, v)).rgb : a;
    float mixB = uHasB > 0.5 ? clamp(uCrossfade, 0.0, 1.0) : 0.0;
    vec3 color = mix(a, b, mixB);

    // Exposición del cielo. Las panorámicas nocturnas son casi negras: al bajar el brillo se
    // mezcla el degradado de esa hora para que el firmamento siga teniendo cielo y horizonte.
    vec3 lit = color * uBrightness;
    float lift = clamp((1.0 - uBrightness) * 1.1, 0.0, 0.55);
    color = mix(lit, fallback, lift);

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

interface SkyPalette {
  horizon: number;
  zenith: number;
}

/** Colores (sRGB) del cielo de reserva en cada tramo del día. */
const PALETTE: Record<'night' | 'dawn' | 'day' | 'dusk', SkyPalette> = {
  night: { horizon: 0x2b2f47, zenith: 0x0a0c1a },
  dawn: { horizon: 0xf29a5f, zenith: 0x4d5d94 },
  day: { horizon: 0xbcd7ec, zenith: 0x4a7fc4 },
  dusk: { horizon: 0xf07a4d, zenith: 0x33365e },
};

const horizonColor = new THREE.Color();
const zenithColor = new THREE.Color();
const scratch = new THREE.Color();

function mixPalette(from: SkyPalette, to: SkyPalette, t: number): void {
  horizonColor.set(from.horizon).lerp(scratch.set(to.horizon), t);
  zenithColor.set(from.zenith).lerp(scratch.set(to.zenith), t);
}

/** Horizonte y cenit del cielo de reserva para una hora del día (0–24). */
function fallbackColors(hours: number): void {
  const h = ((hours % 24) + 24) % 24;
  if (h < 5 || h >= 21.5) {
    mixPalette(PALETTE.night, PALETTE.night, 0);
  } else if (h < 7.5) {
    mixPalette(PALETTE.night, PALETTE.dawn, (h - 5) / 2.5);
  } else if (h < 10) {
    mixPalette(PALETTE.dawn, PALETTE.day, (h - 7.5) / 2.5);
  } else if (h < 17) {
    mixPalette(PALETTE.day, PALETTE.day, 0);
  } else if (h < 19.5) {
    mixPalette(PALETTE.day, PALETTE.dusk, (h - 17) / 2.5);
  } else {
    mixPalette(PALETTE.dusk, PALETTE.night, (h - 19.5) / 2);
  }
}

/**
 * Giro de la panorámica para que el sol de las fotos (a u ≈ 0.74) coincida con la dirección de
 * la luz direccional del juego (offset (-40, ·, 30) → u ≈ 0.90). Así las sombras y el sol del
 * cielo apuntan al mismo lado.
 */
const SKY_YAW = 0.157;

/**
 * Panorámicas que se guardan decodificadas a la vez. Cada una ocupa 1 024×512 en VRAM (2 MB en
 * RGBA): ocho son 16 MB, un precio bajo por no volver a descargar una imagen que se acaba de
 * soltar (con 25 imágenes y el reloj a 360× se usan todas en pocos minutos).
 */
const CACHE_LIMIT = 8;

/** Orden del ciclo: la tabla del día filtrada por las imágenes presentes en el bundle. */
function skyDayOrder(frameCount: number): readonly number[] {
  const valid = SKY_DAY_ORDER.filter((frame) => frame >= 1 && frame <= frameCount);
  if (!valid.length) return [];
  // Si faltara algún archivo, se completa con los que existan para no dejar huecos.
  const missing: number[] = [];
  for (let frame = 1; frame <= frameCount; frame += 1) {
    if (!valid.includes(frame)) missing.push(frame);
  }
  return [...valid, ...missing];
}

export class SkyDome {
  readonly mesh: THREE.Mesh;
  private readonly loaders = skyFrameUrls();
  private readonly loader = new THREE.TextureLoader();
  private readonly cache = new Map<number, THREE.Texture>();
  private readonly pending = new Map<number, Promise<THREE.Texture>>();
  private readonly uniforms = {
    uFrameA: { value: null as THREE.Texture | null },
    uFrameB: { value: null as THREE.Texture | null },
    uHasA: { value: 0 },
    uHasB: { value: 0 },
    uBrightness: { value: 1 },
    uCrossfade: { value: 0 },
    uYaw: { value: SKY_YAW },
    uHorizonColor: { value: new THREE.Color(0x2b2f47) },
    uZenithColor: { value: new THREE.Color(0x0a0c1a) },
  };
  /** Índice que cada ranura quiere mostrar (puede estar aún cargando). */
  private wantedA = -1;
  private wantedB = -1;
  /**
   * Cruce en curso (fundido entre una panorámica ya visible y la siguiente).
   *
   * El cielo no puede limitarse a mezclar `A` y `B` con la posición del reloj: con el tiempo
   * acelerado (hasta 360×, o sea una imagen cada cuatro segundos) la textura siguiente casi
   * nunca ha llegado cuando el reloj entra en su tramo. Al faltar, el shader dibujaba la de
   * reserva y, en cuanto llegaba, el cielo saltaba de golpe a media mezcla. Aquí el cruce va por
   * su propio reloj: arranca cuando la textura está disponible y avanza a ritmo constante, así
   * que nunca se mezcla con una imagen ausente ni se reinicia a mitad de fundido.
   */
  private crossfade: {
    from: THREE.Texture;
    fromSlot: number;
    to: THREE.Texture;
    toSlot: number;
    elapsed: number;
    duration: number;
  } | null = null;
  /** Segundos que dura el fundido entre panorámicas (se ajusta al ritmo del reloj). */
  private crossfadeSeconds = 1.1;

  /**
   * Textura de 1×1 que se deja enlazada mientras no hay panorama cargado: así los samplers
   * nunca son nulos (algunos drivers avisan al muestrear una textura vacía).
   */
  private readonly fallback = new THREE.DataTexture(new Uint8Array([32, 36, 54, 255]), 1, 1);

  constructor() {
    this.fallback.needsUpdate = true;
    // Las ranuras empiezan vacías (nulas): el shader ya sabe dibujar el degradado de reserva sin
    // textura. Si se dejara aquí la textura de 1×1, `select()` no podría distinguir «no hay
    // imagen todavía» de «hay una imagen» y el cielo se quedaría en el degradado para siempre.
    this.uniforms.uFrameA.value = null;
    this.uniforms.uFrameB.value = null;
    const material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader,
      fragmentShader,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 24), material);
    this.mesh.renderOrder = -1000;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'sky-dome';
    // La estrella del shader no depende de la luz: el cielo se pinta tal cual (con su brillo).
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = false;
  }

  get frameCount(): number {
    return this.loaders.length;
  }

  /** Imágenes ya decodificadas (para pruebas y depuración). */
  get loadedCount(): number {
    return this.cache.size;
  }

  /** Número de imagen usado en cada paso del ciclo. */
  private readonly order: readonly number[] = skyDayOrder(this.loaders.length);

  /**
   * Número de panorámica (1..25) que se está viendo ahora mismo: la de la ranura A, porque es
   * la que manda cuando el fundido acaba de empezar. El entorno IBL se sincroniza con este
   * valor para que los reflejos y el fondo cuenten la misma hora.
   */
  get currentFrame(): number {
    return this.order[this.wantedA] ?? this.order[0] ?? 1;
  }

  /**
   * Coloca el cielo para una hora del día (0 a 24). `brightness` modula la exposición del
   * cielo (0.5–1) sin llegar nunca al negro. La cúpula sigue a la cámara.
   */
  update(
    hours: number,
    brightness: number,
    cameraPosition: THREE.Vector3,
    delta = 1 / 60,
    timeScale = 60,
  ): void {
    this.mesh.position.copy(cameraPosition);
    this.uniforms.uBrightness.value = THREE.MathUtils.clamp(brightness, 0.68, 1.2);
    fallbackColors(hours);
    this.uniforms.uHorizonColor.value.copy(horizonColor);
    this.uniforms.uZenithColor.value.copy(zenithColor);

    const count = this.order.length;
    if (!count) return;
    // Duración de cada tramo en segundos reales: con el reloj muy acelerado (360×) cada imagen
    // dura menos de 10 s, así que el fundido se acorta para llegar entero al siguiente cambio.
    const slotSeconds = ((24 / count) * 3600) / Math.max(1, timeScale);
    this.crossfadeSeconds = THREE.MathUtils.clamp(slotSeconds * 0.35, 0.35, 1.4);
    const normalized = (((hours % 24) + 24) % 24) / 24;
    const slotNow = Math.floor(normalized * count) % count;

    // Primera imagen: se aplica en cuanto llega, sin fundido contra nada. Se pide **una sola
    // vez** (si se volviera a pedir cada fotograma, con el reloj acelerado la petición se
    // quedaría siempre a medio camino y el cielo no pasaría nunca del degradado).
    if (this.uniforms.uHasA.value === 0) {
      if (this.wantedA < 0) {
        this.wantedA = slotNow;
        this.select(slotNow, 'A');
      }
      const first = this.cache.get(this.wantedA);
      if (first) {
        this.uniforms.uFrameA.value = first;
        this.uniforms.uHasA.value = 1;
      }
      this.warmUp(slotNow, timeScale);
      return;
    }

    // Avance del cruce en curso: al terminar, la imagen de destino pasa a ser la principal.
    this.advanceCrossfade(delta);
    this.warmUp(slotNow, timeScale);
    if (this.crossfade) return;

    // Imagen visible y objetivo. Mientras el reloj esté dentro del tramo de la imagen visible no
    // hay nada que cambiar; en el primer fotograma del tramo siguiente (o si el reloj avanzó más
    // de un tramo de golpe) se inicia el cruce hacia la imagen de ese tramo.
    const current = this.wantedA;
    if (slotNow === current) return;
    const target = this.cache.get(slotNow) ?? this.cache.get((current + 1) % count);
    const targetSlot = this.cache.has(slotNow) ? slotNow : (current + 1) % count;
    if (target && target !== this.uniforms.uFrameA.value) {
      this.beginCrossfade(current, targetSlot, target);
    }
  }

  /**
   * Prepara las imágenes del entorno del tramo actual: la suya, la anterior (por si el ciclo
   * cierra en falso) y las dos siguientes. Cuando el reloj llegue a su tramo estarán listas, y
   * el fundido puede empezar de inmediato.
   */
  private warmUp(slotNow: number, timeScale: number): void {
    const count = this.order.length;
    const lookahead = timeScale > 200 ? 2 : 1;
    const wanted = [
      slotNow,
      this.wantedA,
      (this.wantedA + 1) % count,
      ...Array.from({ length: lookahead }, (_, index) => (this.wantedA + 2 + index) % count),
      (this.wantedA + count - 1) % count,
    ];
    for (const slot of wanted) {
      if (slot < 0 || this.cache.has(slot) || this.pending.has(slot)) continue;
      void this.load(slot);
    }
  }

  /** Arranca un fundido entre la imagen visible y la siguiente (ya cargada). */
  private beginCrossfade(fromSlot: number, toSlot: number, to: THREE.Texture): void {
    const from = this.uniforms.uFrameA.value;
    if (!from) {
      // Sin imagen previa (primer fotograma tras una recarga): cambio directo.
      this.uniforms.uFrameA.value = to;
      this.uniforms.uHasA.value = 1;
      this.wantedA = toSlot;
      this.uniforms.uCrossfade.value = 0;
      return;
    }
    this.uniforms.uFrameB.value = to;
    this.uniforms.uHasB.value = 1;
    this.wantedB = toSlot;
    this.uniforms.uCrossfade.value = 0;
    this.crossfade = {
      from,
      fromSlot,
      to,
      toSlot,
      elapsed: 0,
      duration: this.crossfadeSeconds,
    };
  }

  /** Avanza el fundido y lo cierra pasando la imagen de destino a la ranura principal. */
  private advanceCrossfade(delta: number): void {
    const fade = this.crossfade;
    if (!fade) return;
    fade.elapsed += Math.max(0, delta);
    const t = Math.min(1, fade.elapsed / fade.duration);
    // Curva suave: sin cambio brusco de velocidad al empezar ni al acabar.
    this.uniforms.uCrossfade.value = t * t * (3 - 2 * t);
    if (t < 1) return;
    this.crossfade = null;
    this.uniforms.uFrameA.value = fade.to;
    this.uniforms.uHasA.value = 1;
    this.uniforms.uFrameB.value = null;
    this.uniforms.uHasB.value = 0;
    this.uniforms.uCrossfade.value = 0;
    this.wantedA = fade.toSlot;
    this.wantedB = -1;
  }

  /** True si hay un fundido en curso (para pruebas y depuración). */
  get fading(): boolean {
    return this.crossfade !== null;
  }

  /** Precarga las dos imágenes de la hora indicada (evita el primer fotograma sin cielo). */
  preload(hours: number): void {
    const count = this.order.length;
    if (!count) return;
    const position = ((((hours % 24) + 24) % 24) / 24) * count;
    const slot = Math.floor(position) % count;
    // La actual, la siguiente para el primer cruce y la anterior por si el ciclo cierra en
    // falso (última del día → primera).
    void this.load(slot);
    void this.load((slot + 1) % count);
    void this.load((slot + count - 1) % count);
  }

  private select(slotIndex: number, slot: 'A' | 'B'): void {
    if (slot === 'A') this.wantedA = slotIndex;
    else this.wantedB = slotIndex;
    this.load(slotIndex)
      .then((texture) => {
        // El reloj puede haber avanzado mientras cargaba: solo se aplica si sigue siendo la
        // imagen que quiere esa ranura.
        if (slot === 'A' ? this.wantedA !== slotIndex : this.wantedB !== slotIndex) return;
        if (slot === 'A') {
          // La ranura principal solo se enlaza directamente si aún no había nada (primer
          // fotograma). El resto de cambios pasan por un cruce con su propio reloj.
          if (this.uniforms.uHasA.value === 0) {
            this.uniforms.uFrameA.value = texture;
            this.uniforms.uHasA.value = 1;
          }
        } else {
          this.uniforms.uFrameB.value = texture;
          this.uniforms.uHasB.value = 1;
        }
      })
      .catch(() => {
        // Una imagen que falle no rompe el cielo: el shader mantiene el degradado de reserva.
      });
  }

  private load(slotIndex: number): Promise<THREE.Texture> {
    const cached = this.cache.get(slotIndex);
    if (cached) return Promise.resolve(cached);
    const pending = this.pending.get(slotIndex);
    if (pending) return pending;
    // `slotIndex` es la posición dentro del ciclo; el número de archivo sale del orden del día.
    const frame = this.order[slotIndex] ?? this.order[0];
    const url = this.loaders[frame - 1];
    const promise = this.loader.loadAsync(url).then((texture) => {
      configureSkyTexture(texture);
      this.remember(slotIndex, texture);
      return texture;
    });
    this.pending.set(slotIndex, promise);
    promise.catch(() => this.pending.delete(slotIndex));
    return promise;
  }

  private remember(slotIndex: number, texture: THREE.Texture): void {
    this.cache.set(slotIndex, texture);
    if (this.cache.size <= CACHE_LIMIT) return;
    // Descarta la textura más alejada de las que se están mostrando (en horas circulares).
    const count = this.order.length;
    let victim = -1;
    let distance = -1;
    for (const key of this.cache.keys()) {
      if (key === this.wantedA || key === this.wantedB || key === slotIndex) continue;
      const raw = Math.abs(key - this.wantedA);
      const span = Math.min(raw, count - raw);
      if (span > distance) {
        distance = span;
        victim = key;
      }
    }
    if (victim < 0) return;
    const evicted = this.cache.get(victim);
    this.cache.delete(victim);
    this.pending.delete(victim);
    evicted?.dispose();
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
