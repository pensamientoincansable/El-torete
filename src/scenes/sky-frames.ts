/**
 * Registro de los assets del firmamento (`src/assets/background`).
 *
 * Hay dos juegos de 25 imágenes, generados desde la misma escena:
 *
 *  - `Panorama_Sky_NN`: equirectangulares 2:1 con el ecuador en la fila central, así que
 *    `v = 0.5` es el horizonte. Es el formato que usa la cúpula del cielo (`sky-dome.ts`).
 *  - `Cubemap_Sky_NN`: atlas 4×3 en cruz con seis caras de cubo. La fila central son las cuatro
 *    caras laterales, la tesela superior es el cenit y la inferior el nadir; las dos esquinas
 *    superiores y las dos inferiores del atlas están en negro y no son caras. Se recortan en
 *    `cubemap-faces.ts` para el IBL.
 *
 * ## Qué se sirve: la copia optimizada, no el original
 *
 * Los originales se generaron a 2048×1024 (y 2048×1536 los atlas), lo que sumaba **49 MB** para
 * 50 imágenes: diez veces el resto del juego. A 1 px por grado de campo de visión, la cúpula del
 * cielo nunca mostraba más de ~1 024 px de ancho, así que la mitad de esos píxeles solo costaban
 * memoria, descarga y tiempo de subida a GPU — y al cambiar de hora el juego se paraba en cada
 * carga. Servimos una copia WebP a la mitad de resolución (1 024×512 y 1 024×768), que ocupa
 * **0,62 MB en total** (un 98,7 % menos: de 49,4 MB a 0,62 MB) y es indistinguible a pantalla
 * completa: el error medio medido contra el original reescalado es del 0,7 %.
 *
 * Los PNG originales se quedan en el repositorio como fuente de la copia (y por si algún día se
 * quiere una versión 4K para pantallas grandes), pero **no** entran en el bundle: solo se
 * importan los WebP. `scripts/optimize-sky.mjs` regenera la carpeta `optimized/`.
 *
 * ## Por qué las URLs se importan una a una
 *
 * Antes se usaba `import.meta.glob(...)` con una guarda `typeof import.meta.glob === 'function'`.
 * Vite sustituye esa llamada en tiempo de compilación, pero **no** define `import.meta.glob` en
 * el navegador, así que la guarda se evaluaba como falsa, el registro quedaba vacío y el cielo
 * se quedaba con el degradado de reserva (un color plano que cambiaba con la hora). Con un
 * `import ... from '?url'` por imagen el valor es una cadena en tiempo de ejecución y funciona
 * igual dentro de Vite, en la build de producción y en las pruebas de Node. A cambio hay que
 * mantener la tabla a mano: si se añade una imagen nueva, se añade aquí.
 */

import panorama01 from '../assets/background/optimized/Panorama_Sky_01.webp?url';
import panorama02 from '../assets/background/optimized/Panorama_Sky_02.webp?url';
import panorama03 from '../assets/background/optimized/Panorama_Sky_03.webp?url';
import panorama04 from '../assets/background/optimized/Panorama_Sky_04.webp?url';
import panorama05 from '../assets/background/optimized/Panorama_Sky_05.webp?url';
import panorama06 from '../assets/background/optimized/Panorama_Sky_06.webp?url';
import panorama07 from '../assets/background/optimized/Panorama_Sky_07.webp?url';
import panorama08 from '../assets/background/optimized/Panorama_Sky_08.webp?url';
import panorama09 from '../assets/background/optimized/Panorama_Sky_09.webp?url';
import panorama10 from '../assets/background/optimized/Panorama_Sky_10.webp?url';
import panorama11 from '../assets/background/optimized/Panorama_Sky_11.webp?url';
import panorama12 from '../assets/background/optimized/Panorama_Sky_12.webp?url';
import panorama13 from '../assets/background/optimized/Panorama_Sky_13.webp?url';
import panorama14 from '../assets/background/optimized/Panorama_Sky_14.webp?url';
import panorama15 from '../assets/background/optimized/Panorama_Sky_15.webp?url';
import panorama16 from '../assets/background/optimized/Panorama_Sky_16.webp?url';
import panorama17 from '../assets/background/optimized/Panorama_Sky_17.webp?url';
import panorama18 from '../assets/background/optimized/Panorama_Sky_18.webp?url';
import panorama19 from '../assets/background/optimized/Panorama_Sky_19.webp?url';
import panorama20 from '../assets/background/optimized/Panorama_Sky_20.webp?url';
import panorama21 from '../assets/background/optimized/Panorama_Sky_21.webp?url';
import panorama22 from '../assets/background/optimized/Panorama_Sky_22.webp?url';
import panorama23 from '../assets/background/optimized/Panorama_Sky_23.webp?url';
import panorama24 from '../assets/background/optimized/Panorama_Sky_24.webp?url';
import panorama25 from '../assets/background/optimized/Panorama_Sky_25.webp?url';

import cubemap01 from '../assets/background/optimized/Cubemap_Sky_01.webp?url';
import cubemap02 from '../assets/background/optimized/Cubemap_Sky_02.webp?url';
import cubemap03 from '../assets/background/optimized/Cubemap_Sky_03.webp?url';
import cubemap04 from '../assets/background/optimized/Cubemap_Sky_04.webp?url';
import cubemap05 from '../assets/background/optimized/Cubemap_Sky_05.webp?url';
import cubemap06 from '../assets/background/optimized/Cubemap_Sky_06.webp?url';
import cubemap07 from '../assets/background/optimized/Cubemap_Sky_07.webp?url';
import cubemap08 from '../assets/background/optimized/Cubemap_Sky_08.webp?url';
import cubemap09 from '../assets/background/optimized/Cubemap_Sky_09.webp?url';
import cubemap10 from '../assets/background/optimized/Cubemap_Sky_10.webp?url';
import cubemap11 from '../assets/background/optimized/Cubemap_Sky_11.webp?url';
import cubemap12 from '../assets/background/optimized/Cubemap_Sky_12.webp?url';
import cubemap13 from '../assets/background/optimized/Cubemap_Sky_13.webp?url';
import cubemap14 from '../assets/background/optimized/Cubemap_Sky_14.webp?url';
import cubemap15 from '../assets/background/optimized/Cubemap_Sky_15.webp?url';
import cubemap16 from '../assets/background/optimized/Cubemap_Sky_16.webp?url';
import cubemap17 from '../assets/background/optimized/Cubemap_Sky_17.webp?url';
import cubemap18 from '../assets/background/optimized/Cubemap_Sky_18.webp?url';
import cubemap19 from '../assets/background/optimized/Cubemap_Sky_19.webp?url';
import cubemap20 from '../assets/background/optimized/Cubemap_Sky_20.webp?url';
import cubemap21 from '../assets/background/optimized/Cubemap_Sky_21.webp?url';
import cubemap22 from '../assets/background/optimized/Cubemap_Sky_22.webp?url';
import cubemap23 from '../assets/background/optimized/Cubemap_Sky_23.webp?url';
import cubemap24 from '../assets/background/optimized/Cubemap_Sky_24.webp?url';
import cubemap25 from '../assets/background/optimized/Cubemap_Sky_25.webp?url';

/**
 * Las 25 panorámicas equirectangulares, indexadas por número de archivo (01 → índice 0).
 * Cada entrada es la URL que Vite emite para ese asset.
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

/** Tamaño de la copia servida de cada panorámica (mitad del original). */
export const PANORAMA_WIDTH = 1024;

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
