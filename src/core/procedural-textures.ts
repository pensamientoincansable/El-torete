import * as THREE from 'three';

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
  return canvasTexture(size, size, (context, width, height) => {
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

    const columns = 4;
    const rows = 5;
    const marginX = width * 0.09;
    const top = height * 0.1;
    const floorHeight = (height * 0.74) / rows;
    const columnWidth = (width - marginX * 2) / columns;
    const windowWidth = columnWidth * 0.43;
    const windowHeight = floorHeight * 0.5;

    context.fillStyle = palette.dark;
    context.globalAlpha = 0.45;
    context.fillRect(0, height * 0.91, width, height * 0.09);
    context.globalAlpha = 1;
    context.fillStyle = palette.trim;
    context.fillRect(0, height * 0.055, width, Math.max(2, height * 0.018));
    context.fillStyle = palette.dark;
    context.globalAlpha = 0.5;
    context.fillRect(0, height * 0.075, width, Math.max(1, height * 0.009));
    context.globalAlpha = 1;

    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const x = marginX + column * columnWidth + (columnWidth - windowWidth) / 2;
        const y = top + row * floorHeight + floorHeight * 0.18;
        const shutter = (row + column + variant) % 3 === 0;
        const balcony = row > 0 && (column + row + variant) % 4 === 0;

        context.fillStyle = 'rgba(54,42,38,0.24)';
        context.fillRect(x + width * 0.008, y + height * 0.01, windowWidth, windowHeight);
        context.fillStyle = palette.trim;
        context.fillRect(
          x - width * 0.012,
          y - height * 0.01,
          windowWidth + width * 0.024,
          windowHeight + height * 0.02,
        );
        const glass = context.createLinearGradient(x, y, x + windowWidth, y + windowHeight);
        glass.addColorStop(0, '#314751');
        glass.addColorStop(0.48, '#20343e');
        glass.addColorStop(0.5, '#789096');
        glass.addColorStop(1, '#1a2b34');
        context.fillStyle = glass;
        context.fillRect(x, y, windowWidth, windowHeight);
        context.fillStyle = 'rgba(226,235,219,0.5)';
        context.fillRect(x + windowWidth * 0.48, y, Math.max(1, width * 0.004), windowHeight);
        context.fillRect(x, y + windowHeight * 0.48, windowWidth, Math.max(1, height * 0.004));

        if (shutter) {
          context.fillStyle = palette.shutter;
          const shutterWidth = windowWidth * 0.28;
          context.fillRect(x - shutterWidth - width * 0.012, y, shutterWidth, windowHeight);
          context.fillRect(x + windowWidth + width * 0.012, y, shutterWidth, windowHeight);
          context.fillStyle = 'rgba(30,35,31,0.25)';
          for (let slat = 1; slat < 5; slat += 1) {
            context.fillRect(
              x - shutterWidth - width * 0.012,
              y + (windowHeight * slat) / 5,
              shutterWidth,
              Math.max(1, height * 0.003),
            );
            context.fillRect(
              x + windowWidth + width * 0.012,
              y + (windowHeight * slat) / 5,
              shutterWidth,
              Math.max(1, height * 0.003),
            );
          }
        }

        if (balcony) {
          const railY = y + windowHeight + floorHeight * 0.12;
          context.fillStyle = palette.trim;
          context.fillRect(x - width * 0.025, railY, windowWidth + width * 0.05, height * 0.009);
          context.fillStyle = '#3f4645';
          context.fillRect(x - width * 0.02, railY, windowWidth + width * 0.04, height * 0.006);
          for (let bar = 0; bar <= 4; bar += 1) {
            context.fillRect(
              x - width * 0.018 + ((windowWidth + width * 0.036) * bar) / 4,
              railY,
              Math.max(1, width * 0.004),
              floorHeight * 0.13,
            );
          }
        }

        context.fillStyle = palette.trim;
        context.fillRect(
          x - width * 0.018,
          y + windowHeight + height * 0.008,
          windowWidth + width * 0.036,
          Math.max(1, height * 0.009),
        );
      }
    }
  });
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
  return texture;
}

export function makeSidewalkTexture(quality: TextureQuality, alongX: boolean): THREE.CanvasTexture {
  const size = quality === 'high' ? 256 : 96;
  const texture = canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(alongX ? 710 : 711);
    context.fillStyle = '#b5a88f';
    context.fillRect(0, 0, width, height);
    const tiles = 4;
    const step = width / tiles;
    for (let y = 0; y < tiles; y += 1) {
      for (let x = 0; x < tiles; x += 1) {
        const variation = Math.floor((random() - 0.5) * 10);
        context.fillStyle = `rgb(${181 + variation},${168 + variation},${143 + variation})`;
        context.fillRect(x * step + 1, y * step + 1, step - 2, step - 2);
      }
    }
    context.strokeStyle = 'rgba(92,81,67,0.48)';
    context.lineWidth = Math.max(1, width / 180);
    for (let line = 0; line <= tiles; line += 1) {
      context.beginPath();
      context.moveTo(line * step, 0);
      context.lineTo(line * step, height);
      context.stroke();
      context.beginPath();
      context.moveTo(0, line * step);
      context.lineTo(width, line * step);
      context.stroke();
    }
    const grains = quality === 'high' ? 1700 : 300;
    for (let index = 0; index < grains; index += 1) {
      context.fillStyle = `rgba(71,60,47,${0.02 + random() * 0.08})`;
      context.fillRect(random() * width, random() * height, 1, 1);
    }
  });
  texture.repeat.set(alongX ? 24 : 2, alongX ? 2 : 24);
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

/**
 * Mapa de emisión de las fachadas: solo las ventanas con luz cálida interior aparecen.
 * Usa la misma rejilla que `makeFacadeTexture` para que las luces caigan en los huecos.
 */
export function makeFacadeEmissiveTexture(
  quality: TextureQuality,
  variant: number,
): THREE.CanvasTexture {
  const size = quality === 'high' ? 512 : 192;
  return canvasTexture(size, size, (context, width, height) => {
    const random = randomGenerator(4321 + variant * 131);
    context.fillStyle = '#000000';
    context.fillRect(0, 0, width, height);
    const columns = 4;
    const rows = 5;
    const marginX = width * 0.09;
    const top = height * 0.1;
    const floorHeight = (height * 0.74) / rows;
    const columnWidth = (width - marginX * 2) / columns;
    const windowWidth = columnWidth * 0.43;
    const windowHeight = floorHeight * 0.5;
    const blur = quality === 'high' && 'filter' in context;
    if (blur) context.filter = `blur(${Math.max(1, width / 220).toFixed(1)}px)`;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const lit = random() > 0.46;
        const warmth = random();
        if (!lit) continue;
        const x = marginX + column * columnWidth + (columnWidth - windowWidth) / 2;
        const y = top + row * floorHeight + floorHeight * 0.18;
        const glow = context.createLinearGradient(x, y, x, y + windowHeight);
        glow.addColorStop(
          0,
          `rgba(255,${200 + Math.round(warmth * 30)},${120 + Math.round(warmth * 60)},1)`,
        );
        glow.addColorStop(1, 'rgba(255,140,60,0.85)');
        context.fillStyle = glow;
        context.fillRect(x, y, windowWidth, windowHeight);
      }
    }
    if (blur) context.filter = 'none';
  });
}
