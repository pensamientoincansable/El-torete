/**
 * Entorno IBL del cielo a partir de las cubemaps del juego.
 *
 * Cada `Cubemap_Sky_NN` es un atlas en cruz (ver `cubemap-faces.ts`). El proceso por hora es:
 *
 *  1. descargar el atlas con `createImageBitmap` (fuera del hilo de texturas, sin bloquear);
 *  2. recortar sus seis caras y orientarlas en un canvas 3×2 en el orden que espera three
 *     (+X, −X, +Y, −Y, +Z, −Z);
 *  3. subirlo como `CubeTexture` y prefiltrarlo con `PMREMGenerator` para obtener el mapa de
 *     irradiancia/reflejos que usa `scene.environment`.
 *
 * Solo se guardan en GPU el mapa de la hora actual y, mientras dura el fundido, el de la hora
 * siguiente. El resto se libera: la memoria es constante aunque haya 25 cubemaps.
 *
 * Mientras llega el mapa nuevo se mantiene el anterior, de modo que el entorno nunca se queda
 * sin luz (antes, al cambiar de hora, el material recibía un mapa a medio actualizar y la escena
 * parpadeaba o se veía plana).
 */

import * as THREE from 'three';
import { CUBEMAP_URLS, SKY_FRAME_COUNT } from './sky-frames';
import {
  CUBEMAP_ATLAS_HEIGHT,
  CUBEMAP_ATLAS_WIDTH,
  CUBE_FACE_ORDER,
  CUBE_FACE_SIZE,
  CUBE_FACE_TRANSFORM,
  faceRect,
  validateAtlas,
} from './cubemap-faces';

/** Lo mínimo que se usa de `THREE.PMREMGenerator` (se sustituye en las pruebas). */
export interface PmremLike {
  compileCubemapShader?(): void;
  fromCubemap(texture: THREE.CubeTexture): { texture: THREE.Texture; dispose(): void };
  dispose(): void;
}

export interface SkyEnvironmentOptions {
  /** Fábrica del prefiltrtado; por defecto, `THREE.PMREMGenerator`. */
  createPmrem?: (renderer: THREE.WebGLRenderer) => PmremLike;
  /** URL del atlas de una hora (número de archivo 1..25). */
  urlFor?: (frame: number) => string;
  /** Petición de `createImageBitmap`; se sustituye en las pruebas. */
  decode?: (url: string) => Promise<IImageBitmapSource>;
}

/** Lo mínimo que necesita el recorte: algo con ancho/alto que `drawImage` acepte. */
export interface IImageBitmapSource {
  width: number;
  height: number;
}

type Canvas2D = OffscreenCanvas | HTMLCanvasElement;

/** Destino del prefiltrtado: la textura que consume `scene.environment`. */
export type PmremTarget = { texture: THREE.Texture; dispose(): void };

function createCanvas(width: number, height: number): Canvas2D {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

/**
 * Compone el atlas en cruz en una tira 3×2 con las caras ya orientadas según
 * `CUBE_FACE_TRANSFORM`. Devuelve el canvas listo para subir como textura.
 *
 * `atlasWidth`/`atlasHeight` son el tamaño **real de la imagen cargada**: el atlas se sirve a la
 * mitad que el original (1 024×768 en vez de 2 048×1 536) y los rectángulos de cada cara se
 * calculan por proporción. Sin pasarlos, `faceRect` usaría el tamaño del original y recortaría
 * cada cara fuera de sitio (la mitad de la imagen vecina).
 */
export function buildFaceCanvas(
  atlas: IImageBitmapSource,
  atlasWidth: number = CUBEMAP_ATLAS_WIDTH,
  atlasHeight: number = CUBEMAP_ATLAS_HEIGHT,
): Canvas2D {
  const canvas = createCanvas(CUBE_FACE_SIZE * 3, CUBE_FACE_SIZE * 2);
  const context = canvas.getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!context) throw new Error('No se pudo crear el contexto 2D para las caras del cubo.');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';

  const { flipS, quarterTurns } = CUBE_FACE_TRANSFORM;
  const turns = ((quarterTurns % 4) + 4) % 4;

  CUBE_FACE_ORDER.forEach((face, index) => {
    const rect = faceRect(face, atlasWidth, atlasHeight);
    const column = index % 3;
    const row = Math.floor(index / 3);
    context.save();
    // Cada cara ocupa su celda; dentro de ella se aplica el giro y el volteo medidos.
    context.translate(column * CUBE_FACE_SIZE, row * CUBE_FACE_SIZE);
    context.translate(CUBE_FACE_SIZE / 2, CUBE_FACE_SIZE / 2);
    context.rotate((turns * Math.PI) / 2);
    context.scale(flipS ? -1 : 1, 1);
    context.drawImage(
      atlas as CanvasImageSource,
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      -CUBE_FACE_SIZE / 2,
      -CUBE_FACE_SIZE / 2,
      CUBE_FACE_SIZE,
      CUBE_FACE_SIZE,
    );
    context.restore();
  });
  return canvas;
}

export class SkyEnvironment {
  private readonly pmrem: PmremLike;
  private readonly urlFor: (frame: number) => string;
  private readonly decode: (url: string) => Promise<IImageBitmapSource>;
  private readonly cache = new Map<number, PmremTarget>();
  private readonly pending = new Map<number, Promise<PmremTarget>>();
  /** Cubemaps que no se pudieron cargar: no se reintentan en cada fotograma. */
  private readonly failed = new Set<number>();
  private wanted = -1;
  private current: PmremTarget | null = null;
  private currentFrame = -1;
  private disposed = false;

  constructor(renderer: THREE.WebGLRenderer, options: SkyEnvironmentOptions = {}) {
    const createPmrem = options.createPmrem ?? ((target) => new THREE.PMREMGenerator(target));
    this.pmrem = createPmrem(renderer);
    this.pmrem.compileCubemapShader?.();
    this.urlFor =
      options.urlFor ??
      ((frame) => {
        const url = CUBEMAP_URLS[frame - 1];
        if (!url) throw new Error(`Cubemap de cielo desconocida: ${frame}`);
        return url;
      });
    this.decode = options.decode ?? ((url) => loadBitmap(url));
  }

  /** Textura del entorno actual (puede ser `null` hasta que llega la primera cubemap). */
  get texture(): THREE.Texture | null {
    return this.current?.texture ?? null;
  }

  /** Número de cubemap aplicado (1..25), o −1 si aún no hay ninguna. */
  get frame(): number {
    return this.currentFrame;
  }

  /**
   * Pide el entorno de la hora indicada. Si la cubemap ya está en caché se aplica al momento;
   * si no, se carga en segundo plano y se sigue usando la anterior mientras tanto.
   */
  setFrame(frame: number): void {
    if (this.disposed) return;
    const clamped = Math.min(SKY_FRAME_COUNT, Math.max(1, Math.round(frame)));
    if (clamped === this.wanted && this.current) return;
    // Ya conocemos el resultado de esta hora (aplicada o fallida): no repetir la petición.
    if (this.currentFrame === clamped) return;
    if (this.failed.has(clamped) && this.wanted === clamped) return;
    this.wanted = clamped;
    const cached = this.cache.get(clamped);
    if (cached) {
      this.apply(cached, clamped);
      return;
    }
    this.load(clamped)
      .then((target) => {
        if (this.disposed || this.wanted !== clamped) return;
        this.apply(target, clamped);
      })
      .catch(() => {
        // Sin cubemap se mantiene el entorno anterior y no se reintenta: la escena nunca se
        // queda sin luz y una imagen rota no genera una petición por fotograma.
        this.failed.add(clamped);
      });
  }

  private apply(target: PmremTarget, frame: number): void {
    this.current = target;
    this.currentFrame = frame;
  }

  private load(frame: number): Promise<PmremTarget> {
    const existing = this.pending.get(frame);
    if (existing) return existing;
    const promise = (async () => {
      const bitmap = await this.decode(this.urlFor(frame));
      const problems = validateAtlas(bitmap.width, bitmap.height);
      if (problems.length) throw new Error(problems.join(' '));
      const canvas = buildFaceCanvas(bitmap, bitmap.width, bitmap.height);
      const texture = new THREE.CubeTexture();
      const source = canvas as unknown as { width: number; height: number };
      const cell = CUBE_FACE_SIZE;
      const faces: HTMLCanvasElement[] = [];
      // `CubeTexture` acepta cualquier objeto dibujable por imagen; se usan seis vistas del
      // canvas compuesto recortando cada celda con un canvas pequeño (three sube cada imagen).
      for (let index = 0; index < 6; index += 1) {
        const face = createCanvas(cell, cell) as HTMLCanvasElement;
        const faceContext = face.getContext('2d') as CanvasRenderingContext2D | null;
        if (!faceContext) throw new Error('No se pudo crear el contexto 2D de una cara.');
        faceContext.drawImage(
          canvas as CanvasImageSource,
          (index % 3) * cell,
          Math.floor(index / 3) * cell,
          cell,
          cell,
          0,
          0,
          cell,
          cell,
        );
        faces.push(face);
      }
      if (!source.width) throw new Error('El canvas de caras quedó vacío.');
      texture.images = faces;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.needsUpdate = true;
      const target = this.pmrem.fromCubemap(texture);
      texture.dispose();
      this.cache.set(frame, target);
      this.trim();
      return target;
    })();
    this.pending.set(frame, promise);
    promise.catch(() => this.pending.delete(frame));
    return promise;
  }

  /** Deja en GPU solo las dos cubemaps más cercanas a la hora actual. */
  private trim(): void {
    if (this.cache.size <= 2) return;
    const frames = [...this.cache.keys()].sort(
      (a, b) => Math.abs(a - this.wanted) - Math.abs(b - this.wanted),
    );
    for (const frame of frames.slice(2)) {
      if (frame === this.currentFrame) continue;
      this.cache.get(frame)?.dispose();
      this.cache.delete(frame);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const target of this.cache.values()) target.dispose();
    this.cache.clear();
    this.pending.clear();
    this.failed.clear();
    this.current = null;
    this.pmrem.dispose();
  }
}

/** Descarga una imagen y la decodifica fuera del hilo principal. */
async function loadBitmap(url: string): Promise<ImageBitmap> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`No se pudo descargar ${url} (${response.status}).`);
  const blob = await response.blob();
  return createImageBitmap(blob, { colorSpaceConversion: 'none' });
}
