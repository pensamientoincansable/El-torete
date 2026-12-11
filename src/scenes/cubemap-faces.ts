/**
 * Recorte de las cubemaps en cruz (`Cubemap_Sky_NN-512x512.png`) a caras de cubo.
 *
 * El atlas mide 2048×1536 = 4×3 teselas de 512 px con esta disposición:
 *
 *     ┌─────┬─────┬─────┬─────┐
 *     │     │ +Y  │     │     │   fila 0: solo la columna 1 (cenit)
 *     ├─────┼─────┼─────┼─────┤
 *     │ -X  │ +Z  │ +X  │ -Z  │   fila 1: las cuatro caras laterales
 *     ├─────┼─────┼─────┼─────┤
 *     │     │ -Y  │     │     │   fila 2: solo la columna 1 (nadir)
 *     └─────┴─────┴─────┴─────┘
 *
 * Las cuatro esquinas están en negro y no contienen imagen. La comprobación se hizo midiendo
 * continuidad entre teselas vecinas (los bordes de −X/+Z/+X/−Z coinciden píxel a píxel, y el
 * borde inferior de +Y coincide con el superior de +Z).
 *
 * ## Orientación (importante)
 *
 * Una cubemap de WebGL tiene su propia convención de ejes, y este atlas **no** la cumple: los
 * datos se generaron aplicando un giro. Contrastando las cuatro caras laterales con la
 * panorámica equivalente (el error medio por canal baja de 23,5 a 9,7 con el ajuste) se obtuvo:
 *
 *  - `s` crece hacia la **izquierda** de la cara (signo invertido respecto a la convención
 *    `three`), mientras que `t` crece hacia abajo igual que en ella;
 *  - el conjunto está girado **+90°** en longitud (el +Z de la convención coincide con el +X
 *    real del panorama).
 *
 * Eso es exactamente lo que codifica `CUBE_FACE_TRANSFORM`, y es lo que hay que pasarle a
 * `WebGLCubeRenderTarget.fromEquirectangularTexture` para que el entorno IBL quede orientado
 * igual que la cúpula del cielo. Las caras +Y y −Y encajan con la convención estándar (error
 * medio 0,64 y 0,54), así que solo se invierte su eje `s`.
 */

/** Caras en el orden que espera `THREE.CubeTexture`: +X, −X, +Y, −Y, +Z, −Z. */
export const CUBE_FACE_ORDER = ['px', 'nx', 'py', 'ny', 'pz', 'nz'] as const;

export type CubeFace = (typeof CUBE_FACE_ORDER)[number];

export interface FaceRect {
  /** Columna de la tesela en el atlas (0..3). */
  column: number;
  /** Fila de la tesela en el atlas (0..2). */
  row: number;
}

/** Tesela del atlas que corresponde a cada cara. */
export const CUBE_FACE_RECTS: Readonly<Record<CubeFace, FaceRect>> = {
  px: { column: 2, row: 1 },
  nx: { column: 0, row: 1 },
  py: { column: 1, row: 0 },
  ny: { column: 1, row: 2 },
  pz: { column: 1, row: 1 },
  nz: { column: 3, row: 1 },
};

/** Lado de una tesela del atlas (px) y tamaño del atlas completo. */
export const CUBE_FACE_SIZE = 512;
export const CUBEMAP_ATLAS_WIDTH = 4 * CUBE_FACE_SIZE;
export const CUBEMAP_ATLAS_HEIGHT = 3 * CUBE_FACE_SIZE;

/**
 * Transformación medida entre la convención de ejes de `three` y los datos del atlas.
 * `flipS` invierte el eje horizontal; `quarterTurns` gira la esfera (+1 = +90° en longitud).
 */
export const CUBE_FACE_TRANSFORM = { flipS: true, quarterTurns: 1 } as const;

/** Rectángulo en píxeles de una cara dentro del atlas. */
export function faceRect(face: CubeFace): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
  const tile = CUBE_FACE_RECTS[face];
  return {
    x: tile.column * CUBE_FACE_SIZE,
    y: tile.row * CUBE_FACE_SIZE,
    width: CUBE_FACE_SIZE,
    height: CUBE_FACE_SIZE,
  };
}

/**
 * Comprueba que los recortes caben en la imagen y no se solapan entre caras.
 * Devuelve la lista de problemas (vacía si el atlas es válido).
 */
export function validateAtlas(width: number, height: number): string[] {
  const problems: string[] = [];
  if (width !== CUBEMAP_ATLAS_WIDTH || height !== CUBEMAP_ATLAS_HEIGHT) {
    problems.push(
      `El atlas mide ${width}×${height}; se esperaban ${CUBEMAP_ATLAS_WIDTH}×${CUBEMAP_ATLAS_HEIGHT}.`,
    );
  }
  const used = new Set<string>();
  for (const face of CUBE_FACE_ORDER) {
    const { x, y, width: w, height: h } = faceRect(face);
    if (x + w > width || y + h > height) {
      problems.push(`La cara ${face} (${x},${y}) se sale del atlas.`);
    }
    const key = `${x}:${y}`;
    if (used.has(key)) problems.push(`Dos caras comparten la tesela ${key}.`);
    used.add(key);
  }
  return problems;
}
