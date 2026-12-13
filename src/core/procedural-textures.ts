import * as THREE from 'three';
import concreteTextureUrl from '../assets/texturas/Concrete/PTP-Concrete_03-512x512.png';
import pavingTextureUrl from '../assets/texturas/Floor/PTP-Floor_04-512x512.png';
import brickTextureUrl from '../assets/texturas/Bricks/Bricks_06-512x512.png';
import grassTextureUrl from '../assets/texturas/Grass/Grass_07-512x512.png';
import foliageTextureUrl from '../assets/texturas/Foliage/PTP-Foliage_04-512x512.png';
import stoneTextureUrl from '../assets/texturas/Stone/PTP-Stone_03-512x512.png';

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

function overlayTexture(texture: THREE.CanvasTexture, url: string, alpha: number): void {
  // World/layout tests run against a minimal DOM shim; skip browser image loading there.
  if (typeof document.createElementNS !== 'function') return;
  new THREE.TextureLoader().load(url, (source) => {
    const canvas = texture.image as HTMLCanvasElement;
    const context = canvas.getContext('2d');
    if (!context) return;
    context.save();
    context.globalAlpha = alpha;
    context.globalCompositeOperation = 'multiply';
    context.drawImage(source.image, 0, 0, canvas.width, canvas.height);
    context.restore();
    texture.needsUpdate = true;
    source.dispose();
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
  texture.anisotropy = 4;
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
    context.fillStyle = '#347d88';
    context.fillRect(0, 0, width, height);
    for (let row = 0; row < 18; row += 1) {
      const y = row * 8 + 3;
      context.strokeStyle = `rgba(190,225,218,${0.12 + (row % 3) * 0.05})`;
      context.lineWidth = 1.5;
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
    context.fillStyle = '#8b887e';
    context.fillRect(0, 0, width, height);
  });
  overlayTexture(texture, stoneTextureUrl, 0.58);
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
