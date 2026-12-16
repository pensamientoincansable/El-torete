import * as THREE from 'three';
import { isMobileDevice } from './quality';
import concreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_03-512x512.png';
import smoothConcreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_05-512x512.png';
import pavingTextureUrl from '../assets/texturas/Floor/PTP-Floor_04-512x512.png';
import brickTextureUrl from '../assets/texturas/Bricks/Bricks_06-512x512.png';
import grassTextureUrl from '../assets/texturas/Grass/Grass_07-512x512.png';
import foliageTextureUrl from '../assets/texturas/Foliage/PTP-Foliage_04-512x512.png';
import stoneTextureUrl from '../assets/texturas/Stone/PTP-Stone_01-512x512.png';
import metalLampTextureUrl from '../assets/texturas/Metal/PTP-Metal_01-512x512.png';
import metalSignalTextureUrl from '../assets/texturas/Metal/PTP-Metal_06-512x512.png';
import benchWoodTextureUrl from '../assets/texturas/Wood/Wood_07-512x512.png';
import tileSidewalkTextureUrl from '../assets/texturas/Tile/Tile_15-512x512.png';

export type TextureQuality = 'low' | 'high';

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

function overlayTexture(texture: THREE.CanvasTexture, url: string, alpha: number): void {
  // World/layout tests run against a minimal DOM shim; skip browser image loading there.
  if (typeof document.createElementNS !== 'function') return;
  beginTextureLoad();
  new THREE.TextureLoader().load(
    url,
    (source) => {
      const canvas = texture.image as HTMLCanvasElement;
      const context = canvas.getContext('2d');
      if (context) {
        context.save();
        context.globalAlpha = alpha;
        context.globalCompositeOperation = 'multiply';
        context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
        context.restore();
        texture.needsUpdate = true;
      }
      // Se libera la imagen en cualquier caso, también si el lienzo no tenía contexto 2D.
      source.dispose();
      endTextureLoad();
    },
    undefined,
    () => endTextureLoad(),
  );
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
  { base: '#b97861', dark: '#855446', trim: '#ead9bd', shutter: '#5c746b' },
  { base: '#c7a16c', dark: '#937146', trim: '#f0dfb9', shutter: '#6d7461' },
  { base: '#a7a28e', dark: '#777565', trim: '#ded8bd', shutter: '#586b70' },
  { base: '#8d747b', dark: '#645159', trim: '#d8c6b6', shutter: '#4e6664' },
  { base: '#b78b72', dark: '#85614f', trim: '#ecd6af', shutter: '#6e6551' },
  { base: '#828e83', dark: '#5c6b60', trim: '#d4d5b9', shutter: '#6a574b' },
  { base: '#cbb28a', dark: '#988163', trim: '#f0dfbd', shutter: '#536f6a' },
] as const;

/** Fachadas de barrio con ventanas, persianas, balcones y pátina; sin assets remotos. */
export function makeFacadeTexture(quality: TextureQuality, variant: number): THREE.CanvasTexture {
  const size = quality === 'high' ? 512 : 192;
  const palette = FACADES[Math.abs(variant) % FACADES.length];
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(85 + variant * 97);
    context.fillStyle = palette.base;
    context.fillRect(0, 0, width, height);

    const stains = quality === 'high' ? 80 : 24;
    for (let index = 0; index < stains; index += 1) {
      const x = random() * width;
      const gradient = context.createLinearGradient(x, 0, x + width * 0.08, 0);
      gradient.addColorStop(0, 'rgba(62,45,38,0)');
      gradient.addColorStop(0.5, `rgba(62,45,38,${0.018 + random() * 0.04})`);
      gradient.addColorStop(1, 'rgba(62,45,38,0)');
      context.fillStyle = gradient;
      context.fillRect(x, 0, width * 0.08, height);
    }

    const grain = quality === 'high' ? 5200 : 650;
    for (let index = 0; index < grain; index += 1) {
      const light = random() > 0.52;
      context.fillStyle = light
        ? `rgba(255,244,219,${0.02 + random() * 0.055})`
        : `rgba(64,45,39,${0.018 + random() * 0.05})`;
      const cell = quality === 'high' ? 1 + Math.floor(random() * 3) : 1;
      context.fillRect(Math.floor(random() * width), Math.floor(random() * height), cell, cell);
    }

    // Las ventanas son geometría (scenes/facades.ts) y quedan alineadas con su hueco.
  });
  // Ladrillo rojizo discreto en algunas fachadas, como edificios de barrio madrileño.
  if (Math.abs(variant) % 3 === 0) overlayTexture(texture, brickTextureUrl, 0.48);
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
  overlayTexture(texture, concreteTextureUrl, 0.3);
  return texture;
}

/**
 * Acera: una losa lisa, sin junquillos ni franjas. Antes llevaba 4×4 losetas con junta, grano y
 * dos variantes (eje X / eje Z), lo que producía un dibujo muy cargado y dos texturas. Ahora es
 * una sola textura de hormigón lavado con un veteado suave: de cerca se ve el grano y de lejos
 * se lee como una superficie continua.
 */
export function makeSidewalkTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(710);
    context.fillStyle = '#b3aea4';
    context.fillRect(0, 0, width, height);
    // Manchitas grandes y muy tenues: rompen el plano sin dibujar líneas.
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
    // Grano fino de hormigón.
    const grains = quality === 'high' ? 900 : 220;
    for (let index = 0; index < grains; index += 1) {
      const shade = 150 + Math.floor(random() * 40);
      context.fillStyle = `rgba(${shade},${shade - 3},${shade - 10},${0.06 + random() * 0.1})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
  });
  // Una repetición por losa: la textura cubre la acera entera sin baldosas visibles.
  texture.repeat.set(6, 1);
  // Losetas de acera sobrias, propias de una calle residencial de los ochenta.
  overlayTexture(texture, pavingTextureUrl, 0.22);
  return texture;
}

export function makeWaterTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#48aec2';
    context.fillRect(0, 0, width, height);
    for (let row = 0; row < 18; row += 1) {
      const y = row * 8 + 3;
      context.strokeStyle = `rgba(220,248,250,${0.22 + (row % 3) * 0.08})`;
      context.lineWidth = 1.6;
      context.beginPath();
      context.moveTo(0, y);
      for (let x = 0; x <= width; x += 12) context.lineTo(x, y + Math.sin(x * 0.09 + row) * 2);
      context.stroke();
    }
  });
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(2, 2);
  return texture;
}

export function makeStoneTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#c4bfb4';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, stoneTextureUrl, 0.36);
  return texture;
}

/** Caja de madera con listones, marco perimetral y refuerzo diagonal para el objeto interactivo. */
export function makeCrateTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(256, 256, (context, width, height) => {
    context.fillStyle = '#a87542';
    context.fillRect(0, 0, width, height);
    // Listones horizontales con ligera variación de tono y juntas oscuras.
    const slats = 5;
    const slatH = height / slats;
    for (let i = 0; i < slats; i += 1) {
      context.fillStyle = i % 2 === 0 ? 'rgba(255,220,175,0.08)' : 'rgba(55,30,10,0.08)';
      context.fillRect(0, i * slatH, width, slatH);
      context.fillStyle = 'rgba(42,24,10,0.55)';
      context.fillRect(0, i * slatH, width, 3);
    }
    // Refuerzo diagonal central.
    context.save();
    context.strokeStyle = '#926133';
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
    // Marco exterior de madera.
    const border = 24;
    context.fillStyle = '#8b5b2e';
    context.fillRect(0, 0, width, border);
    context.fillRect(0, height - border, width, border);
    context.fillRect(0, 0, border, height);
    context.fillRect(width - border, 0, border, height);
    context.strokeStyle = 'rgba(38,22,10,0.65)';
    context.lineWidth = 3;
    context.strokeRect(border, border, width - border * 2, height - border * 2);
    context.strokeRect(1.5, 1.5, width - 3, height - 3);
    // Clavos en las esquinas.
    context.fillStyle = '#36322e';
    for (const cx of [12, width - 12]) {
      for (const cy of [12, height - 12]) {
        context.beginPath();
        context.arc(cx, cy, 3.2, 0, Math.PI * 2);
        context.fill();
      }
    }
  });
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/**
 * Metal estructural: una base de acero neutro con grano y motas de patina, y por encima la
 * textura de la carpeta `Metal`. Se usa en las partes **estructurales** de farolas y semáforos
 * (mástil, brazo, carcasa, pantalla), nunca en la lente o la luminaria, que son la luz.
 *
 * `variant` elige el acero: 0 = tono calido (farolas de barrio), 1 = acero azulado (semáforos).
 * Ambos salen de la misma familia `PTP-Metal`, así que el metal de la ciudad se ve coherente.
 */
export function makeMetalTexture(quality: TextureQuality, variant = 0): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(variant === 0 ? 530 : 531);
    context.fillStyle = variant === 0 ? '#474c4f' : '#424c55';
    context.fillRect(0, 0, width, height);
    // Grano fino de acero y unas motas tenues de oxido/patina, sin dibujar un patrón marcado.
    const grains = quality === 'high' ? 1800 : 420;
    for (let index = 0; index < grains; index += 1) {
      const light = random() > 0.5;
      context.fillStyle = light
        ? `rgba(226,228,230,${0.02 + random() * 0.05})`
        : `rgba(40,42,46,${0.03 + random() * 0.07})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
    for (let patch = 0; patch < 4; patch += 1) {
      context.fillStyle = `rgba(${variant === 0 ? '74,52,36' : '44,54,66'},${0.03 + random() * 0.06})`;
      context.beginPath();
      context.ellipse(
        random() * width,
        random() * height,
        width * (0.1 + random() * 0.2),
        height * (0.08 + random() * 0.16),
        random() * Math.PI,
        0,
        Math.PI * 2,
      );
      context.fill();
    }
  });
  texture.repeat.set(2, 2);
  overlayTexture(texture, variant === 0 ? metalLampTextureUrl : metalSignalTextureUrl, 0.62);
  return texture;
}

/**
 * Tablones de madera para el asiento de los bancos: grano vertical y tono calido de madera
 * de barrio. La textura de `Wood` aporta las vetas; se repite en el sentido del largo del
 * asiento para que se lean varios tablones.
 */
export function makeBenchWoodTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(318);
    context.fillStyle = '#9a6b3c';
    context.fillRect(0, 0, width, height);
    // Vetas verticales discretas, como tablas de madera apiladas.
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

/** Soportes de piedra para los bancos: la misma piedra neutra de las rotondas, para coherencia. */
export function makeBenchStoneTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#8b887e';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, stoneTextureUrl, 0.6);
  texture.repeat.set(2, 2);
  return texture;
}

/**
 * Acera céntrica con baldosas: base crema y la textura de `Tile` (tablero de 4×4 con juntas),
 * propio del pavimento de las zonas céntricas. Se repite más que el hormigón para que los
 * cuadritos se lean a escala de acera.
 */
export function makeTileSidewalkTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(642);
    context.fillStyle = '#d9d3c4';
    context.fillRect(0, 0, width, height);
    // Juntas de baldosas: un tablero de 4×4 con líneas tenues, para que el dibujo de losetas
    // se vea claro aunque la textura de por sí sea suave.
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
    // Un par de baldosas más oscuras para que no todo sea igual.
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

/**
 * Hormigón liso para las aceras de edificio: una base gris uniforme con la textura de
 * `Concrete` (poca variación), así de lejos se lee como una superficie continua y lisa,
 * sin dibujo de losetas.
 */
export function makeSmoothConcreteTexture(quality: TextureQuality): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    context.fillStyle = '#b8b6b0';
    context.fillRect(0, 0, width, height);
    // Un grano muy fino, apenas visible: el hormigón liso no tiene dibujo.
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

export function makeFoliageTexture(): THREE.CanvasTexture {
  const texture = canvasTexture(128, 128, (context, width, height) => {
    context.fillStyle = '#3f6b3a';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, foliageTextureUrl, 0.72);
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
