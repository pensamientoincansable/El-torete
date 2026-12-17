import * as THREE from 'three';
import { isMobileDevice } from './quality';
import concreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_03-512x512.png';
import smoothConcreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_05-512x512.png';
import darkConcreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_06-512x512.png';
import lightConcreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_08-512x512.png';
import pavingTextureUrl from '../assets/texturas/Floor/PTP-Floor_05-512x512.png';
import terracottaCobbleTextureUrl from '../assets/texturas/Floor/PTP-Floor_08-512x512.png';
import brickCreamTextureUrl from '../assets/texturas/Bricks/Bricks_06-512x512.png';
import brickOchreTextureUrl from '../assets/texturas/Bricks/Bricks_08-512x512.png';
import brickRedTextureUrl from '../assets/texturas/Bricks/Bricks_22-512x512.png';
import brickBlockTextureUrl from '../assets/texturas/Bricks/Bricks_23-512x512.png';
import grassTextureUrl from '../assets/texturas/Grass/Grass_07-512x512.png';
import lawnTextureUrl from '../assets/texturas/Grass/Grass_08-512x512.png';
import gravelGroundTextureUrl from '../assets/texturas/Ground/PTP-Ground_09-512x512.png';
import soilGroundTextureUrl from '../assets/texturas/Ground/PTP-Ground_10-512x512.png';
import foliageTextureUrl from '../assets/texturas/Foliage/PTP-Foliage_04-512x512.png';
import foliageBrightTextureUrl from '../assets/texturas/Foliage/PTP-Foliage_02-512x512.png';
import stoneTextureUrl from '../assets/texturas/Stone/PTP-Stone_01-512x512.png';
import limestoneTextureUrl from '../assets/texturas/Stone/PTP-Stone_02-512x512.png';
import graniteTextureUrl from '../assets/texturas/Stone/PTP-Stone_08-512x512.png';
import sandstoneTextureUrl from '../assets/texturas/Stone/PTP-Stone_10-512x512.png';
import metalLampTextureUrl from '../assets/texturas/Metal/PTP-Metal_01-512x512.png';
import metalSignalTextureUrl from '../assets/texturas/Metal/PTP-Metal_06-512x512.png';
import metalRustTextureUrl from '../assets/texturas/Metal/PTP-Metal_07-512x512.png';
import metalShutterTextureUrl from '../assets/texturas/Metal/PTP-Metal_08-512x512.png';
import roofWarmTextureUrl from '../assets/texturas/Roofs/Roofs_05-512x512.png';
import roofTerracottaTextureUrl from '../assets/texturas/Roofs/Roofs_10-512x512.png';
import roofSlateTextureUrl from '../assets/texturas/Roofs/Roofs_19-512x512.png';
import doorWoodTextureUrl from '../assets/texturas/Wood/Wood_02-512x512.png';
import crateWoodTextureUrl from '../assets/texturas/Wood/Wood_06-512x512.png';
import benchWoodTextureUrl from '../assets/texturas/Wood/Wood_07-512x512.png';
import tileSidewalkTextureUrl from '../assets/texturas/Tile/Tile_15-512x512.png';
import grayCobbleTextureUrl from '../assets/texturas/Tile/PTP-Tile_08-512x512.png';
import hexCobbleTextureUrl from '../assets/texturas/Tile/Tile_18-512x512.png';
import waterCausticsTextureUrl from '../assets/texturas/Elements/PTP-Elements_08-512x512.png';
import fabricAwningTextureUrl from '../assets/texturas/Pattern/PTP-Pattern_01-512x512.png';

export type TextureQuality = 'low' | 'high';
export type StoneVariant = 'neutral' | 'limestone' | 'granite' | 'sandstone';
export type BrickVariant = 'cream' | 'ochre' | 'red' | 'block';
export type CobbleVariant = 'terracotta' | 'gray' | 'hex';

type Random = () => number;

function randomGenerator(seed: number): Random {
  let value = seed % 2147483647;
  if (value <= 0) value += 2147483646;
  return () => {
    value = (value * 16807) % 2147483647;
    return (value - 1) / 2147483646;
  };
}

/**
 * Rastreo de las cargas de las texturas superpuestas (los PNG que se superponen sobre los lienzos
 * de los materiales urbanos). La pantalla de carga espera a que terminen estas cargas, así el
 * material (hormigón, baldosas, metal, madera, piedra…) no aparece de repente despiece a despiece.
 *
 * Es un contador a nivel de módulo porque las texturas se cargan desde muchas funciones de creación
 * y no pasan por un único punto central. `whenTexturesReady` se enlaza a las cargas en curso.
 */
let pendingTextureLoads = 0;
const textureLoadWaiters: Array<() => void> = [];
const imageCache = new Map<string, Promise<CanvasImageSource | null>>();

/** Espera a que terminen de cargar las texturas superpuestas que estén en curso. */
export function whenTexturesReady(): Promise<void> {
  if (pendingTextureLoads === 0) return Promise.resolve();
  return new Promise<void>((resolve) => {
    textureLoadWaiters.push(resolve);
  });
}

/** Reinicia el contador; se llama al liberar el mundo para no enredar cargas entre partidas. */
export function resetTextureTracker(): void {
  pendingTextureLoads = 0;
  const waiters = textureLoadWaiters.splice(0);
  waiters.forEach((resolve) => resolve());
}

function beginTextureLoad(): void {
  pendingTextureLoads += 1;
}

function endTextureLoad(): void {
  pendingTextureLoads = Math.max(0, pendingTextureLoads - 1);
  if (pendingTextureLoads === 0) {
    const waiters = textureLoadWaiters.splice(0);
    waiters.forEach((resolve) => resolve());
  }
}

function loadCachedImage(url: string): Promise<CanvasImageSource | null> {
  const existing = imageCache.get(url);
  if (existing) return existing;
  const promise = new Promise<CanvasImageSource | null>((resolve) => {
    if (typeof Image !== 'undefined') {
      const image = new Image();
      image.decoding = 'async';
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
      image.src = url;
      return;
    }
    new THREE.TextureLoader().load(
      url,
      (source) => {
        const img = source.image as CanvasImageSource;
        source.dispose();
        resolve(img);
      },
      undefined,
      () => resolve(null),
    );
  });
  imageCache.set(url, promise);
  return promise;
}

function overlayTexture(
  texture: THREE.CanvasTexture,
  url: string,
  alpha: number,
  mode: GlobalCompositeOperation = 'multiply',
  tiles = 1,
): void {
  // World/layout tests run against a minimal DOM shim; skip browser image loading there.
  if (typeof document.createElementNS !== 'function' || !url) return;
  beginTextureLoad();
  void loadCachedImage(url).then((source) => {
    if (source) {
      const canvas = texture.image as HTMLCanvasElement;
      const context = canvas.getContext('2d');
      if (context) {
        context.save();
        context.globalAlpha = alpha;
        context.globalCompositeOperation = mode;
        const stepW = canvas.width / tiles;
        const stepH = canvas.height / tiles;
        for (let tx = 0; tx < tiles; tx += 1) {
          for (let ty = 0; ty < tiles; ty += 1) {
            context.drawImage(source, tx * stepW, ty * stepH, stepW, stepH);
          }
        }
        context.restore();
        texture.needsUpdate = true;
      }
    }
    endTextureLoad();
  });
}

function canvasTexture(
  width: number,
  height: number,
  paint: (context: CanvasRenderingContext2D, width: number, height: number) => void,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return new THREE.CanvasTexture(canvas);
  paint(context, width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = isMobileDevice() ? 1 : 4;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

const FACADES = [
  { base: '#c98e77', dark: '#855446', trim: '#ead9bd', shutter: '#5c746b' },
  { base: '#d4b584', dark: '#937146', trim: '#f0dfb9', shutter: '#6d7461' },
  { base: '#d29581', dark: '#77534a', trim: '#ded8bd', shutter: '#586b70' },
  { base: '#b8b0a4', dark: '#645e59', trim: '#d8c6b6', shutter: '#4e6664' },
  { base: '#d1a88e', dark: '#85614f', trim: '#ecd6af', shutter: '#6e6551' },
  { base: '#c8b99e', dark: '#7b6f5c', trim: '#d4d5b9', shutter: '#6a574b' },
  { base: '#d8c19d', dark: '#988163', trim: '#f0dfbd', shutter: '#536f6a' },
] as const;

const FACADE_OVERLAYS = [
  { url: brickCreamTextureUrl, alpha: 0.56, tiles: 2 },
  { url: brickOchreTextureUrl, alpha: 0.52, tiles: 2 },
  { url: brickRedTextureUrl, alpha: 0.58, tiles: 2 },
  { url: lightConcreteTextureUrl, alpha: 0.48, tiles: 2 },
  { url: brickOchreTextureUrl, alpha: 0.46, tiles: 2 },
  { url: sandstoneTextureUrl, alpha: 0.44, tiles: 2 },
  { url: brickRedTextureUrl, alpha: 0.5, tiles: 2 },
] as const;

/** Fachadas de barrio con pátina y revestimientos variados (ladrillo, hormigón y revoco). */
export function makeFacadeTexture(quality: TextureQuality, variant: number): THREE.CanvasTexture {
  const size = quality === 'high' ? 512 : 192;
  const index = Math.abs(variant) % FACADES.length;
  const palette = FACADES[index];
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(85 + variant * 97);
    context.fillStyle = palette.base;
    context.fillRect(0, 0, width, height);

    const stains = quality === 'high' ? 80 : 24;
    for (let i = 0; i < stains; i += 1) {
      const x = random() * width;
      const gradient = context.createLinearGradient(x, 0, x + width * 0.08, 0);
      gradient.addColorStop(0, 'rgba(62,45,38,0)');
      gradient.addColorStop(0.5, `rgba(62,45,38,${0.018 + random() * 0.04})`);
      gradient.addColorStop(1, 'rgba(62,45,38,0)');
      context.fillStyle = gradient;
      context.fillRect(x, 0, width * 0.08, height);
    }

    const grain = quality === 'high' ? 5200 : 650;
    for (let i = 0; i < grain; i += 1) {
      const light = random() > 0.52;
      context.fillStyle = light
        ? `rgba(255,244,219,${0.02 + random() * 0.055})`
        : `rgba(64,45,39,${0.018 + random() * 0.05})`;
      const cell = quality === 'high' ? 1 + Math.floor(random() * 3) : 1;
      context.fillRect(Math.floor(random() * width), Math.floor(random() * height), cell, cell);
    }

    // Las ventanas son geometría (scenes/facades.ts) y quedan alineadas con su hueco.
  });
  const overlay = FACADE_OVERLAYS[index];
  overlayTexture(texture, overlay.url, overlay.alpha, 'multiply', overlay.tiles);
  return texture;
}

/** Cubiertas madrileñas: 0 = teja terracota sobria, 1 = teja cálida, 2 = pizarra gris azulada. */
export function makeRoofTexture(quality: TextureQuality, variant = 0): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const bases = ['#a8684c', '#bd7a52', '#707782'] as const;
  const urls = [roofTerracottaTextureUrl, roofWarmTextureUrl, roofSlateTextureUrl] as const;
  const idx = Math.abs(variant) % urls.length;
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = bases[idx];
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, urls[idx], 0.9, 'source-over');
  texture.repeat.set(3, 3);
  return texture;
}

/** Fábrica de ladrillo o bloque para comercios, edificios cívicos, naves y muros. */
export function makeBrickWallTexture(
  quality: TextureQuality,
  variant: BrickVariant = 'red',
  repeatX = 2,
  repeatY = 2,
): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const config: Record<BrickVariant, { base: string; url: string }> = {
    cream: { base: '#d9cfc0', url: brickCreamTextureUrl },
    ochre: { base: '#ccb896', url: brickOchreTextureUrl },
    red: { base: '#c48370', url: brickRedTextureUrl },
    block: { base: '#9e9c96', url: brickBlockTextureUrl },
  };
  const chosen = config[variant];
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = chosen.base;
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, chosen.url, 0.86, 'source-over');
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

/** Hormigón rugoso oscuro (parkings, circuito de derrape) o claro (barreras, naves, azoteas). */
export function makeConcreteTexture(
  quality: TextureQuality,
  variant: 'dark' | 'light' = 'light',
  repeatX = 2,
  repeatY = 2,
): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const dark = variant === 'dark';
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = dark ? '#3f4246' : '#c6c3bc';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(
    texture,
    dark ? darkConcreteTextureUrl : lightConcreteTextureUrl,
    dark ? 0.62 : 0.72,
    'multiply',
  );
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

export function makeAsphaltTexture(quality: TextureQuality, alongX: boolean): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(alongX ? 410 : 411);
    context.fillStyle = '#383a3d';
    context.fillRect(0, 0, width, height);
    const grains = quality === 'high' ? 5200 : 900;
    for (let index = 0; index < grains; index += 1) {
      const shade = 42 + Math.floor(random() * 38);
      context.fillStyle = `rgba(${shade},${shade + 1},${shade + 3},${0.18 + random() * 0.34})`;
      const dot = quality === 'high' ? 1 + Math.floor(random() * 2) : 1;
      context.fillRect(random() * width, random() * height, dot, dot);
    }
    context.lineCap = 'round';
    for (let crack = 0; crack < (quality === 'high' ? 9 : 3); crack += 1) {
      let x = random() * width;
      let y = random() * height;
      context.beginPath();
      context.moveTo(x, y);
      for (let segment = 0; segment < 5; segment += 1) {
        x += (random() - 0.5) * width * 0.16;
        y += random() * height * 0.12;
        context.lineTo(x, y);
      }
      context.strokeStyle = 'rgba(16,18,21,0.32)';
      context.lineWidth = quality === 'high' ? 1.2 : 0.7;
      context.stroke();
    }
    for (let patch = 0; patch < 5; patch += 1) {
      context.fillStyle = `rgba(24,25,27,${0.03 + random() * 0.06})`;
      context.beginPath();
      context.ellipse(
        random() * width,
        random() * height,
        width * (0.05 + random() * 0.12),
        height * (0.03 + random() * 0.08),
        random() * Math.PI,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  });
  texture.repeat.set(alongX ? 20 : 2, alongX ? 2 : 20);
  // Asfalto urbano gastado: el concreto aporta grano y parches discretos, no un patrón de losas.
  overlayTexture(texture, concreteTextureUrl, 0.34);
  return texture;
}

/** Acera continua con pavimento arena neutro de grano fino. */
export function makeSidewalkTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(710);
    context.fillStyle = '#c4beb2';
    context.fillRect(0, 0, width, height);
    for (let patch = 0; patch < 6; patch += 1) {
      const shade = 168 + Math.floor(random() * 18);
      context.fillStyle = `rgba(${shade},${shade - 4},${shade - 12},${0.1 + random() * 0.12})`;
      context.beginPath();
      context.ellipse(
        random() * width,
        random() * height,
        width * (0.12 + random() * 0.22),
        height * (0.1 + random() * 0.18),
        random() * Math.PI,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
    const grains = quality === 'high' ? 900 : 220;
    for (let index = 0; index < grains; index += 1) {
      const shade = 150 + Math.floor(random() * 40);
      context.fillStyle = `rgba(${shade},${shade - 3},${shade - 10},${0.06 + random() * 0.1})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
  });
  texture.repeat.set(0.35, 0.35);
  overlayTexture(texture, pavingTextureUrl, 0.45);
  return texture;
}

/** Pavimento adoquinado para plazas, aceras céntricas secundarias y accesos a negocios. */
export function makeCobbleTexture(
  quality: TextureQuality,
  variant: CobbleVariant = 'gray',
  repeatX = 0.5,
  repeatY = 0.5,
): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const config: Record<CobbleVariant, { base: string; url: string; alpha: number }> = {
    terracotta: { base: '#c4b19e', url: terracottaCobbleTextureUrl, alpha: 0.72 },
    gray: { base: '#cbc6be', url: grayCobbleTextureUrl, alpha: 0.68 },
    hex: { base: '#d2cab6', url: hexCobbleTextureUrl, alpha: 0.72 },
  };
  const chosen = config[variant];
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = chosen.base;
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, chosen.url, chosen.alpha);
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

export function makeWaterTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(256, 256, (context, width, height) => {
    context.fillStyle = '#48aec2';
    context.fillRect(0, 0, width, height);
    for (let row = 0; row < 24; row += 1) {
      const y = row * 11 + 4;
      context.strokeStyle = `rgba(220,248,250,${0.18 + (row % 3) * 0.08})`;
      context.lineWidth = 1.8;
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= width; x += 12) context.lineTo(x, y + Math.sin(x * 0.09 + row) * 2.5);
      context.stroke();
    }
  });
  overlayTexture(texture, waterCausticsTextureUrl, 0.52, 'screen');
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

export function makeStoneTexture(
  variant: StoneVariant = 'neutral',
  repeatX = 1,
  repeatY = 1,
): THREE.CanvasTexture {
  const config: Record<StoneVariant, { base: string; url: string; alpha: number }> = {
    neutral: { base: '#c4bfb4', url: stoneTextureUrl, alpha: 0.45 },
    limestone: { base: '#d6d0c2', url: limestoneTextureUrl, alpha: 0.64 },
    granite: { base: '#d7d5cf', url: graniteTextureUrl, alpha: 0.62 },
    sandstone: { base: '#dfd2bc', url: sandstoneTextureUrl, alpha: 0.64 },
  };
  const chosen = config[variant];
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = chosen.base;
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, chosen.url, chosen.alpha);
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

/** Caja de madera con listones, marco perimetral, vetas reales y refuerzo diagonal. */
export function makeCrateTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(256, 256, (context, width, height) => {
    context.fillStyle = '#c4935e';
    context.fillRect(0, 0, width, height);
    const slats = 5;
    const slatH = height / slats;
    for (let i = 0; i < slats; i += 1) {
      context.fillStyle = i % 2 === 0 ? 'rgba(255,220,175,0.08)' : 'rgba(55,30,10,0.08)';
      context.fillRect(0, i * slatH, width, slatH);
      context.fillStyle = 'rgba(42,24,10,0.55)';
      context.fillRect(0, i * slatH, width, 3);
    }
    context.save();
    context.strokeStyle = '#a4703e';
    context.lineWidth = 24;
    context.beginPath();
    context.moveTo(26, height - 26);
    context.lineTo(width - 26, 26);
    context.stroke();
    context.strokeStyle = 'rgba(42,24,10,0.5)';
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(18, height - 34);
    context.lineTo(width - 34, 18);
    context.moveTo(34, height - 18);
    context.lineTo(width - 18, 34);
    context.stroke();
    context.restore();
    const border = 24;
    context.fillStyle = '#9c6938';
    context.fillRect(0, 0, width, border);
    context.fillRect(0, height - border, width, border);
    context.fillRect(0, 0, border, height);
    context.fillRect(width - border, 0, border, height);
    context.strokeStyle = 'rgba(38,22,10,0.65)';
    context.lineWidth = 3;
    context.strokeRect(border, border, width - border * 2, height - border * 2);
    context.strokeRect(1.5, 1.5, width - 3, height - 3);
    context.fillStyle = '#36322e';
    for (const cx of [12, width - 12]) {
      for (const cy of [12, height - 12]) {
        context.beginPath();
        context.arc(cx, cy, 3.2, 0, Math.PI * 2);
        context.fill();
      }
    }
  });
  overlayTexture(texture, crateWoodTextureUrl, 0.55);
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/**
 * Metal estructural:
 * - 0 = acero neutro (farolas y bancos)
 * - 1 = acero azulado (semáforos)
 * - 2 = chapa oxidada (chatarra y desguace)
 * - 3 = chapa pintada desgastada (persianas de taller, puertas de carga y fábrica)
 */
export function makeMetalTexture(quality: TextureQuality, variant = 0): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const bases = ['#5a6063', '#4f5a64', '#9e7052', '#7a8a84'] as const;
  const urls = [
    metalLampTextureUrl,
    metalSignalTextureUrl,
    metalRustTextureUrl,
    metalShutterTextureUrl,
  ] as const;
  const idx = Math.abs(variant) % urls.length;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(530 + idx * 17);
    context.fillStyle = bases[idx];
    context.fillRect(0, 0, width, height);
    const grains = quality === 'high' ? 1400 : 320;
    for (let index = 0; index < grains; index += 1) {
      const light = random() > 0.5;
      context.fillStyle = light
        ? `rgba(226,228,230,${0.02 + random() * 0.05})`
        : `rgba(40,42,46,${0.03 + random() * 0.07})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
    if (idx === 3) {
      // Lamas horizontales discretas para persianas metálicas y puertas de carga.
      const slats = 12;
      context.fillStyle = 'rgba(20,24,26,0.22)';
      for (let s = 1; s < slats; s += 1) {
        context.fillRect(0, Math.round((s / slats) * height), width, Math.max(1, size / 128));
      }
    }
  });
  texture.repeat.set(idx === 3 ? 1 : 2, idx === 3 ? 1 : 2);
  overlayTexture(texture, urls[idx], idx >= 2 ? 0.8 : 0.62, idx === 2 ? 'source-over' : 'multiply');
  return texture;
}

/** Madera oscura con veta para puertas de edificios cívicos, comercios y portales. */
export function makeWoodDoorTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = '#c9a685';
    context.fillRect(0, 0, width, height);
    // Cuarterón sutil de puerta clásica.
    context.strokeStyle = 'rgba(30,18,10,0.32)';
    context.lineWidth = Math.max(2, size / 64);
    context.strokeRect(width * 0.14, height * 0.08, width * 0.72, height * 0.36);
    context.strokeRect(width * 0.14, height * 0.52, width * 0.72, height * 0.38);
  });
  overlayTexture(texture, doorWoodTextureUrl, 0.72);
  return texture;
}

/** Tablones de madera para el asiento de los bancos. */
export function makeBenchWoodTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(318);
    context.fillStyle = '#9a6b3c';
    context.fillRect(0, 0, width, height);
    for (let vein = 0; vein < (quality === 'high' ? 26 : 10); vein += 1) {
      const x = (vein / (quality === 'high' ? 26 : 10)) * width + random() * 6;
      const shade = 120 + Math.floor(random() * 60);
      context.fillStyle = `rgba(${shade - 40},${shade - 55},${shade - 70},${0.05 + random() * 0.08})`;
      context.fillRect(x, 0, 1 + random() * 2, height);
    }
  });
  texture.repeat.set(3, 1);
  overlayTexture(texture, benchWoodTextureUrl, 0.72);
  return texture;
}

/** Soportes de piedra para los bancos. */
export function makeBenchStoneTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#8b887e';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, stoneTextureUrl, 0.6);
  texture.repeat.set(2, 2);
  return texture;
}

/** Acera céntrica con baldosas crema y juntas de tablero 4×4. */
export function makeTileSidewalkTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(642);
    context.fillStyle = '#d9d3c4';
    context.fillRect(0, 0, width, height);
    const tiles = 4;
    context.strokeStyle = 'rgba(120,112,98,0.5)';
    context.lineWidth = Math.max(1, size / 128);
    for (let index = 1; index < tiles; index += 1) {
      const pos = Math.round((index / tiles) * width);
      context.beginPath();
      context.moveTo(pos, 0);
      context.lineTo(pos, height);
      context.moveTo(0, pos);
      context.lineTo(width, pos);
      context.stroke();
    }
    for (let index = 0; index < 3; index += 1) {
      context.fillStyle = `rgba(150,140,120,${0.04 + random() * 0.06})`;
      context.fillRect(
        (Math.floor(random() * tiles) / tiles) * width,
        (Math.floor(random() * tiles) / tiles) * height,
        width / tiles,
        height / tiles,
      );
    }
  });
  texture.repeat.set(4, 4);
  overlayTexture(texture, tileSidewalkTextureUrl, 0.6);
  return texture;
}

/** Hormigón liso para las aceras de edificio. */
export function makeSmoothConcreteTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = '#b8b6b0';
    context.fillRect(0, 0, width, height);
    const grains = quality === 'high' ? 700 : 180;
    const random = randomGenerator(705);
    for (let index = 0; index < grains; index += 1) {
      const shade = 170 + Math.floor(random() * 36);
      context.fillStyle = `rgba(${shade},${shade - 2},${shade - 6},${0.03 + random() * 0.06})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
  });
  texture.repeat.set(3, 3);
  overlayTexture(texture, smoothConcreteTextureUrl, 0.5);
  return texture;
}

/** Lona/tela tramada neutra para toldos de comercios y puestos de mercado. */
export function makeFabricTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#f2eee6';
    context.fillRect(0, 0, width, height);
    // Rayas sutiles de toldo tradicional de barrio (se tiñe con `material.color`).
    context.fillStyle = 'rgba(255,255,255,0.45)';
    for (let x = 0; x < width; x += 32) {
      context.fillRect(x, 0, 14, height);
    }
  });
  overlayTexture(texture, fabricAwningTextureUrl, 0.42);
  texture.repeat.set(4, 1);
  return texture;
}

/** Tierra/grava compactada para el desguace y alcorques de parterres. */
export function makeDirtTexture(
  variant: 'gravel' | 'soil' = 'gravel',
  repeatX = 4,
  repeatY = 4,
): THREE.CanvasTexture {
  const gravel = variant === 'gravel';
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = gravel ? '#8a7f70' : '#574330';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(
    texture,
    gravel ? gravelGroundTextureUrl : soilGroundTextureUrl,
    0.85,
    'source-over',
  );
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

/** Césped fino para el campo de fútbol y las islas ajardinadas de las rotondas. */
export function makeLawnTexture(
  quality: TextureQuality,
  repeatX = 4,
  repeatY = 4,
): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 128;
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = '#5c7c48';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, lawnTextureUrl, 0.82, 'source-over');
  texture.repeat.set(repeatX, repeatY);
  return texture;
}

export function makeFoliageTexture(variant = 0): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = variant === 0 ? '#3f6b3a' : '#4f7a3e';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, variant === 0 ? foliageTextureUrl : foliageBrightTextureUrl, 0.72);
  texture.repeat.set(2, 1);
  return texture;
}

export function makeGroundTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(928);
    context.fillStyle = '#85876d';
    context.fillRect(0, 0, width, height);
    for (let index = 0; index < (quality === 'high' ? 3600 : 700); index += 1) {
      const green = random() > 0.48;
      context.fillStyle = green
        ? `rgba(70,91,58,${0.05 + random() * 0.13})`
        : `rgba(195,174,126,${0.04 + random() * 0.1})`;
      context.fillRect(random() * width, random() * height, 1 + random() * 2, 1 + random() * 2);
    }
  });
  texture.repeat.set(28, 28);
  overlayTexture(texture, grassTextureUrl, 0.34);
  return texture;
}

export function makeSignTexture(
  text: string,
  foreground = '#f4dfaa',
  background = '#253b3c',
): THREE.CanvasTexture {
  return canvasTexture(512, 128, (context, width, height) => {
    context.fillStyle = background;
    context.fillRect(0, 0, width, height);
    context.strokeStyle = foreground;
    context.globalAlpha = 0.55;
    context.lineWidth = 5;
    context.strokeRect(9, 9, width - 18, height - 18);
    context.globalAlpha = 1;
    context.fillStyle = foreground;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    const fontSize = text.length > 15 ? 45 : text.length > 10 ? 54 : 66;
    context.font = `700 ${fontSize}px 'Trebuchet MS', Arial, sans-serif`;
    context.fillText(text, width / 2, height / 2 + 3, width - 44);
  });
}

export function makeVehicleShadowTexture(): THREE.CanvasTexture {
  return canvasTexture(128, 128, (context, width, height) => {
    const gradient = context.createRadialGradient(
      width / 2,
      height / 2,
      width * 0.08,
      width / 2,
      height / 2,
      width * 0.48,
    );
    gradient.addColorStop(0, 'rgba(8,10,12,0.58)');
    gradient.addColorStop(0.55, 'rgba(8,10,12,0.32)');
    gradient.addColorStop(1, 'rgba(8,10,12,0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  });
}
