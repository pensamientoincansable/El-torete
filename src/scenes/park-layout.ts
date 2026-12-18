/**
 * Trazado geométrico puro (sin Three.js) de los parques con fuente y la Plaza del Ayuntamiento.
 * Se comparte entre `ground-height.ts` (alturas de suelo), `parks.ts` (construcción 3D),
 * `benches.ts` (bancos de parque), `world.ts` (colisiones y despeje de árboles/farolas) y `hud.ts`
 * (dibujo en el minimapa y el mapa completo).
 */

export const PLAZA_Y = 0.08;
export const FOUNTAIN_COLLISION_RIM_Y = 0.58;

export interface ParkPlazaDefinition {
  id: string;
  label: string;
  x: number;
  z: number;
  /** Radio de la plazoleta adoquinada circular (metros). */
  radius: number;
  /** Escala uniforme de la fuente circular central (`Fountain`). */
  fountainScale: number;
  /** Número de bancos repartidos en el borde de la plazoleta mirando hacia la fuente. */
  benchCount: number;
  /** Ángulo inicial (radianes) de reparto de los bancos. */
  benchPhase: number;
}

export interface RectPlaza {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** Cinco claros verdes amplios verificados sin solapes con calles, edificios, rotondas ni aparcamientos. */
export const PARK_PLAZAS: readonly ParkPlazaDefinition[] = [
  {
    id: 'sol-opera',
    label: 'Jardines de Ópera',
    x: -20,
    z: 4,
    radius: 4.6,
    fountainScale: 0.92,
    benchCount: 4,
    benchPhase: Math.PI / 4,
  },
  {
    id: 'retiro-huertas',
    label: 'Parque de Huertas',
    x: 34,
    z: -28,
    radius: 4.6,
    fountainScale: 0.92,
    benchCount: 4,
    benchPhase: 0,
  },
  {
    id: 'lavapies-mayor',
    label: 'Plaza de Lavapiés',
    x: -8,
    z: -24,
    radius: 4.5,
    fountainScale: 0.88,
    benchCount: 4,
    benchPhase: Math.PI / 4,
  },
  {
    id: 'opera-oriente',
    label: 'Jardines de Oriente',
    x: -40,
    z: 28,
    radius: 4.3,
    fountainScale: 0.84,
    benchCount: 3,
    benchPhase: 0.3,
  },
  {
    id: 'recoletos',
    label: 'Parque de Recoletos',
    x: 62,
    z: 38,
    radius: 4.2,
    fountainScale: 0.82,
    benchCount: 3,
    benchPhase: 0.9,
  },
];

/** Explanada adoquinada frente al Ayuntamiento (Casa de la Villa), junto a la rotonda de Plaza de la Villa. */
export const TOWN_HALL_PLAZA: RectPlaza = { x: -71.0, z: 15.6, width: 8.2, depth: 11.4 };

/** Pasillo adoquinado que une la escalinata de la Casa de la Villa con la Plaza del Ayuntamiento. */
export const TOWN_HALL_APPROACH: RectPlaza = { x: -73.6, z: 9.6, width: 5.0, depth: 2.6 };

/** Fuente rectangular monumental centrada en la Plaza del Ayuntamiento. */
export const TOWN_HALL_FOUNTAIN: RectPlaza = { x: -70.8, z: 16.0, width: 2.7, depth: 5.0 };

/** Punto de interacción y baliza del Ayuntamiento (entre la fachada y la fuente rectangular). */
export const TOWN_HALL_MARKER = { x: -72.0, z: 11.2 } as const;

export interface FountainCollider {
  kind: 'circle' | 'rect';
  x: number;
  z: number;
  /** Radio (si `kind === 'circle'`). */
  radius: number;
  /** Anchura en X (si `kind === 'rect'`). */
  width: number;
  /** Profundidad en Z (si `kind === 'rect'`). */
  depth: number;
  /** Cota superior del brocal en coordenadas del mundo (metros). */
  topY: number;
}

/** Colisionadores de todas las fuentes exteriores (los 5 parques + la fuente rectangular del Ayuntamiento). */
export const EXTERIOR_FOUNTAIN_COLLIDERS: readonly FountainCollider[] = [
  ...PARK_PLAZAS.map<FountainCollider>((park) => ({
    kind: 'circle',
    x: park.x,
    z: park.z,
    // Incluye el pilón y el basamento octogonal (`2.12 * scale`).
    radius: 2.08 * park.fountainScale,
    width: 0,
    depth: 0,
    topY: PLAZA_Y + FOUNTAIN_COLLISION_RIM_Y * park.fountainScale,
  })),
  {
    kind: 'rect',
    x: TOWN_HALL_FOUNTAIN.x,
    z: TOWN_HALL_FOUNTAIN.z,
    radius: 0,
    width: TOWN_HALL_FOUNTAIN.width + 0.12,
    depth: TOWN_HALL_FOUNTAIN.depth + 0.12,
    topY: PLAZA_Y + FOUNTAIN_COLLISION_RIM_Y,
  },
];

/** Indica si `(x, z)` cae sobre alguna plazoleta de parque o la Plaza del Ayuntamiento. */
export function isOnPlaza(x: number, z: number): boolean {
  if (
    Math.abs(x - TOWN_HALL_PLAZA.x) <= TOWN_HALL_PLAZA.width * 0.5 &&
    Math.abs(z - TOWN_HALL_PLAZA.z) <= TOWN_HALL_PLAZA.depth * 0.5
  ) {
    return true;
  }
  if (
    Math.abs(x - TOWN_HALL_APPROACH.x) <= TOWN_HALL_APPROACH.width * 0.5 &&
    Math.abs(z - TOWN_HALL_APPROACH.z) <= TOWN_HALL_APPROACH.depth * 0.5
  ) {
    return true;
  }
  for (let i = 0; i < PARK_PLAZAS.length; i += 1) {
    const park = PARK_PLAZAS[i];
    const dx = x - park.x;
    const dz = z - park.z;
    if (dx * dx + dz * dz <= park.radius * park.radius) return true;
  }
  return false;
}

/** Rectángulos de despeje para evitar que árboles, farolas o peatones aparezcan sobre fuentes o plazas. */
export function plazaClearanceRects(includeWalkway = true): RectPlaza[] {
  const rects: RectPlaza[] = [];
  for (const park of PARK_PLAZAS) {
    const r = includeWalkway ? park.radius + 0.9 : 2.35 * park.fountainScale;
    rects.push({ x: park.x, z: park.z, width: r * 2, depth: r * 2 });
  }
  if (includeWalkway) {
    rects.push(
      {
        x: TOWN_HALL_PLAZA.x,
        z: TOWN_HALL_PLAZA.z,
        width: TOWN_HALL_PLAZA.width + 0.8,
        depth: TOWN_HALL_PLAZA.depth + 0.8,
      },
      {
        x: TOWN_HALL_APPROACH.x,
        z: TOWN_HALL_APPROACH.z,
        width: TOWN_HALL_APPROACH.width + 0.4,
        depth: TOWN_HALL_APPROACH.depth + 0.4,
      },
    );
  } else {
    rects.push({
      x: TOWN_HALL_FOUNTAIN.x,
      z: TOWN_HALL_FOUNTAIN.z,
      width: TOWN_HALL_FOUNTAIN.width + 1.0,
      depth: TOWN_HALL_FOUNTAIN.depth + 1.0,
    });
  }
  return rects;
}

/** Posiciones y orientaciones (`+Z` hacia el centro) de los bancos de los parques y el Ayuntamiento. */
export function parkBenchAnchors(): Array<{ x: number; z: number; yaw: number; y: number }> {
  const anchors: Array<{ x: number; z: number; yaw: number; y: number }> = [];
  for (const park of PARK_PLAZAS) {
    const dist = park.radius - 0.78;
    for (let i = 0; i < park.benchCount; i += 1) {
      const a = park.benchPhase + (i * Math.PI * 2) / park.benchCount;
      const x = park.x + Math.cos(a) * dist;
      const z = park.z + Math.sin(a) * dist;
      // Orientación `+Z` mirando hacia la fuente central.
      const yaw = Math.atan2(park.x - x, park.z - z);
      anchors.push({ x, z, yaw, y: PLAZA_Y });
    }
  }
  // Tres bancos en la Plaza del Ayuntamiento (lado sur hacia la puerta queda abierto).
  anchors.push(
    { x: -73.75, z: 16.0, yaw: Math.PI / 2, y: PLAZA_Y },
    { x: -67.85, z: 16.0, yaw: -Math.PI / 2, y: PLAZA_Y },
    { x: -70.8, z: 20.1, yaw: Math.PI, y: PLAZA_Y },
  );
  return anchors;
}
