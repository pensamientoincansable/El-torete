/**
 * Registro de los assets del firmamento (`src/assets/background`).
 *
 * Hay dos juegos de 25 imágenes, generados desde la misma escena:
 *
 *  - `Panorama_Sky_NN-512x512.png`: equirectangulares 2:1 (2048×1024). El ecuador de la esfera
 *    está en la fila central, así que `v = 0.5` es el horizonte. Es el formato que usa la cúpula
 *    del cielo (`sky-dome.ts`).
 *  - `Cubemap_Sky_NN-512x512.png`: atlas 4×3 de 512 px (2048×1536) con seis caras de cubo
 *    dispuestas en cruz. La fila central son las cuatro caras laterales, la tesela superior es
 *    el cenit y la inferior el nadir; las dos esquinas superiores y las dos inferiores del atlas
 *    están en negro y no son caras. Se recortan en `cubemap-faces.ts` para el IBL.
 *
 * ## Por qué las URLs se importan una a una
 *
 * Antes se usaba `import.meta.glob(...)` con una guarda `typeof import.meta.glob === 'function'`.
 * Vite sustituye esa llamada en tiempo de compilación, pero **no** define `import.meta.glob` en
 * el navegador, así que la guarda se evaluaba como falsa, el registro quedaba vacío y el cielo
 * se quedaba con el degradado de reserva (un color plano que cambiaba con la hora).
 *
 * Con un `import ... from '?url'` por imagen el valor es una cadena en tiempo de ejecución y
 * funciona igual dentro de Vite, en la build de producción y en las pruebas de Node. A cambio
 * hay que mantener la tabla a mano: si se añade una imagen nueva, se añade aquí.
 */

import panorama01 from '../assets/background/Panorama_Sky_01-512x512.png?url';
import panorama02 from '../assets/background/Panorama_Sky_02-512x512.png?url';
import panorama03 from '../assets/background/Panorama_Sky_03-512x512.png?url';
import panorama04 from '../assets/background/Panorama_Sky_04-512x512.png?url';
import panorama05 from '../assets/background/Panorama_Sky_05-512x512.png?url';
import panorama06 from '../assets/background/Panorama_Sky_06-512x512.png?url';
import panorama07 from '../assets/background/Panorama_Sky_07-512x512.png?url';
import panorama08 from '../assets/background/Panorama_Sky_08-512x512.png?url';
import panorama09 from '../assets/background/Panorama_Sky_09-512x512.png?url';
import panorama10 from '../assets/background/Panorama_Sky_10-512x512.png?url';
import panorama11 from '../assets/background/Panorama_Sky_11-512x512.png?url';
import panorama12 from '../assets/background/Panorama_Sky_12-512x512.png?url';
import panorama13 from '../assets/background/Panorama_Sky_13-512x512.png?url';
import panorama14 from '../assets/background/Panorama_Sky_14-512x512.png?url';
import panorama15 from '../assets/background/Panorama_Sky_15-512x512.png?url';
import panorama16 from '../assets/background/Panorama_Sky_16-512x512.png?url';
import panorama17 from '../assets/background/Panorama_Sky_17-512x512.png?url';
import panorama18 from '../assets/background/Panorama_Sky_18-512x512.png?url';
import panorama19 from '../assets/background/Panorama_Sky_19-512x512.png?url';
import panorama20 from '../assets/background/Panorama_Sky_20-512x512.png?url';
import panorama21 from '../assets/background/Panorama_Sky_21-512x512.png?url';
import panorama22 from '../assets/background/Panorama_Sky_22-512x512.png?url';
import panorama23 from '../assets/background/Panorama_Sky_23-512x512.png?url';
import panorama24 from '../assets/background/Panorama_Sky_24-512x512.png?url';
import panorama25 from '../assets/background/Panorama_Sky_25-512x512.png?url';

import cubemap01 from '../assets/background/Cubemap_Sky_01-512x512.png?url';
import cubemap02 from '../assets/background/Cubemap_Sky_02-512x512.png?url';
import cubemap03 from '../assets/background/Cubemap_Sky_03-512x512.png?url';
import cubemap04 from '../assets/background/Cubemap_Sky_04-512x512.png?url';
import cubemap05 from '../assets/background/Cubemap_Sky_05-512x512.png?url';
import cubemap06 from '../assets/background/Cubemap_Sky_06-512x512.png?url';
import cubemap07 from '../assets/background/Cubemap_Sky_07-512x512.png?url';
import cubemap08 from '../assets/background/Cubemap_Sky_08-512x512.png?url';
import cubemap09 from '../assets/background/Cubemap_Sky_09-512x512.png?url';
import cubemap10 from '../assets/background/Cubemap_Sky_10-512x512.png?url';
import cubemap11 from '../assets/background/Cubemap_Sky_11-512x512.png?url';
import cubemap12 from '../assets/background/Cubemap_Sky_12-512x512.png?url';
import cubemap13 from '../assets/background/Cubemap_Sky_13-512x512.png?url';
import cubemap14 from '../assets/background/Cubemap_Sky_14-512x512.png?url';
import cubemap15 from '../assets/background/Cubemap_Sky_15-512x512.png?url';
import cubemap16 from '../assets/background/Cubemap_Sky_16-512x512.png?url';
import cubemap17 from '../assets/background/Cubemap_Sky_17-512x512.png?url';
import cubemap18 from '../assets/background/Cubemap_Sky_18-512x512.png?url';
import cubemap19 from '../assets/background/Cubemap_Sky_19-512x512.png?url';
import cubemap20 from '../assets/background/Cubemap_Sky_20-512x512.png?url';
import cubemap21 from '../assets/background/Cubemap_Sky_21-512x512.png?url';
import cubemap22 from '../assets/background/Cubemap_Sky_22-512x512.png?url';
import cubemap23 from '../assets/background/Cubemap_Sky_23-512x512.png?url';
import cubemap24 from '../assets/background/Cubemap_Sky_24-512x512.png?url';
import cubemap25 from '../assets/background/Cubemap_Sky_25-512x512.png?url';

/**
 * Las 25 panorámicas equirectangulares, indexadas por número de archivo (01 → índice 0).
 * Cada entrada es la URL que Vite emite para ese asset (`/assets/Panorama_Sky_NN-<hash>.png`).
 */
export const PANORAMA_URLS: readonly string[] = [
  panorama01,
  panorama02,
  panorama03,
  panorama04,
  panorama05,
  panorama06,
  panorama07,
  panorama08,
  panorama09,
  panorama10,
  panorama11,
  panorama12,
  panorama13,
  panorama14,
  panorama15,
  panorama16,
  panorama17,
  panorama18,
  panorama19,
  panorama20,
  panorama21,
  panorama22,
  panorama23,
  panorama24,
  panorama25,
];

/**
 * Las 25 cubemaps (atlas 4×3 en cruz), indexadas por número de archivo. Se usan para el
 * entorno IBL: reflejos y luz ambiente de los materiales, además de respaldo del cielo.
 */
export const CUBEMAP_URLS: readonly string[] = [
  cubemap01,
  cubemap02,
  cubemap03,
  cubemap04,
  cubemap05,
  cubemap06,
  cubemap07,
  cubemap08,
  cubemap09,
  cubemap10,
  cubemap11,
  cubemap12,
  cubemap13,
  cubemap14,
  cubemap15,
  cubemap16,
  cubemap17,
  cubemap18,
  cubemap19,
  cubemap20,
  cubemap21,
  cubemap22,
  cubemap23,
  cubemap24,
  cubemap25,
];

/** Número de imágenes disponibles en cada juego (01..25). */
export const SKY_FRAME_COUNT = 25;

/** URL de la panorámica `frame` (1..25). Lanza si el número está fuera de rango. */
export function panoramaUrl(frame: number): string {
  const url = PANORAMA_URLS[frame - 1];
  if (!url) throw new Error(`Panorámica de cielo desconocida: ${frame}`);
  return url;
}

/** URL de la cubemap `frame` (1..25). Lanza si el número está fuera de rango. */
export function cubemapUrl(frame: number): string {
  const url = CUBEMAP_URLS[frame - 1];
  if (!url) throw new Error(`Cubemap de cielo desconocida: ${frame}`);
  return url;
}
