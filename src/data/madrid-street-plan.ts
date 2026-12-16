/**
 * Trazado vectorial de referencia (coordenadas locales, metros aproximados) inspirado en el
 * Madrid centro del plano de 1985. Los vértices son cruces/plazas; las polilíneas preservan las
 * alineaciones quebradas y diagonales del casco histórico en vez de una retícula cartesiana.
 *
 * Este módulo es la fuente de verdad de la siguiente migración de calzadas y routing. Las calles
 * aquí descritas aún no se deben interpretar como coordenadas geodésicas exactas.
 */
export interface StreetJunction {
  id: string;
  x: number;
  z: number;
  place?: string;
  signal?: boolean;
}

export interface StreetRoute {
  id: string;
  name: string;
  width: number;
  tier: 'avenue' | 'street' | 'lane';
  points: readonly string[];
}

export const MADRID_JUNCTIONS: readonly StreetJunction[] = [
  { id: 'plaza-villa', x: -58, z: 13, place: 'Plaza de la Villa' },
  { id: 'bailen-mayor', x: -48, z: 4 },
  { id: 'palacio', x: -58, z: 43, place: 'Palacio Real' },
  { id: 'opera', x: -30, z: 36, place: 'Ópera' },
  { id: 'granvia-west', x: -48, z: 69 },
  { id: 'callao', x: -18, z: 58, place: 'Callao', signal: true },
  { id: 'granvia-east', x: 20, z: 51 },
  { id: 'alcala-west', x: 42, z: 35 },
  { id: 'cibeles', x: 69, z: 17, place: 'Cibeles' },
  { id: 'sol', x: 0, z: 0, place: 'Puerta del Sol' },
  { id: 'plaza-mayor', x: -27, z: -20, place: 'Plaza Mayor' },
  { id: 'atocha-north', x: 16, z: -24 },
  // Fondo de saco: sin semáforo ni paso de cebra en la glorieta de giro final.
  { id: 'atocha-south', x: 36, z: -62, place: 'Atocha' },
  { id: 'latin-west', x: -47, z: -38 },
  { id: 'segovia', x: -67, z: -22 },
  { id: 'lavapies-north', x: -12, z: -42 },
  { id: 'lavapies', x: -1, z: -69, place: 'Lavapiés' },
  { id: 'retiro-north', x: 65, z: -23 },
  { id: 'retiro-west', x: 52, z: -52 },
  { id: 'chueca', x: 25, z: 30 },
  { id: 'malasana-south', x: -20, z: 28 },
  { id: 'malasana-north', x: -31, z: 45 },
  { id: 'huertas', x: 16, z: -9 },
  { id: 'cortes', x: 43, z: -5 },
  { id: 'embajadores', x: -25, z: -74 },
  { id: 'arguelles', x: -73, z: 64 },
  { id: 'granvia-north', x: 1, z: 77 },
  { id: 'recoletos', x: 80, z: 48, signal: true },
  { id: 'atocha-east', x: 74, z: -67 },
];

/** Cruces singularizados: prioridad semafórica sólo donde se encuentran ejes de alto tráfico. */
export const MADRID_STREETS: readonly StreetRoute[] = [
  {
    id: 'mayor',
    name: 'Calle Mayor',
    width: 9,
    tier: 'avenue',
    points: [
      'palacio',
      'bailen-mayor',
      'plaza-villa',
      'plaza-mayor',
      'sol',
      'huertas',
      'cortes',
      'cibeles',
    ],
  },
  {
    id: 'bailen',
    name: 'Calle de Bailén',
    width: 9,
    tier: 'avenue',
    points: ['arguelles', 'palacio', 'plaza-villa', 'bailen-mayor', 'segovia'],
  },
  {
    id: 'gran-via',
    name: 'Gran Vía',
    width: 11,
    tier: 'avenue',
    points: ['granvia-west', 'callao', 'granvia-east', 'alcala-west', 'cibeles'],
  },
  {
    id: 'alcala',
    name: 'Calle de Alcalá',
    width: 9,
    tier: 'avenue',
    points: ['sol', 'huertas', 'cortes', 'cibeles', 'recoletos'],
  },
  {
    id: 'atocha',
    name: 'Calle de Atocha',
    width: 8,
    tier: 'avenue',
    points: ['plaza-mayor', 'sol', 'atocha-north', 'atocha-south'],
  },
  {
    id: 'segovia',
    name: 'Calle de Segovia',
    width: 8,
    tier: 'avenue',
    points: ['palacio', 'plaza-villa', 'segovia', 'latin-west'],
  },
  {
    id: 'toledo',
    name: 'Calle de Toledo',
    width: 8,
    tier: 'avenue',
    points: ['plaza-mayor', 'latin-west', 'lavapies-north', 'embajadores'],
  },
  {
    id: 'princesa',
    name: 'Calle de la Princesa',
    width: 8,
    tier: 'avenue',
    points: ['arguelles', 'malasana-north', 'malasana-south', 'opera'],
  },
  {
    id: 'fuencarral',
    name: 'Calle de Fuencarral',
    width: 6,
    tier: 'street',
    points: ['granvia-north', 'callao', 'malasana-north', 'malasana-south'],
  },
  {
    id: 'hortaleza',
    name: 'Calle de Hortaleza',
    width: 6,
    tier: 'street',
    points: ['granvia-east', 'chueca', 'alcala-west'],
  },
  {
    id: 'serrano',
    name: 'Calle de Serrano',
    width: 7,
    tier: 'street',
    points: ['recoletos', 'cibeles', 'cortes', 'retiro-north', 'atocha-east'],
  },
  {
    id: 'huertas-lavapies',
    name: 'Eje Huertas–Lavapiés',
    width: 6,
    tier: 'street',
    points: ['huertas', 'atocha-north', 'lavapies-north', 'lavapies', 'embajadores'],
  },
  {
    id: 'latin',
    name: 'Calles de La Latina',
    width: 5,
    tier: 'lane',
    points: ['plaza-villa', 'plaza-mayor', 'segovia', 'latin-west', 'lavapies-north'],
  },
  {
    id: 'malasana',
    name: 'Calles de Malasaña',
    width: 5,
    tier: 'lane',
    points: ['granvia-west', 'malasana-north', 'opera', 'malasana-south', 'sol'],
  },
  {
    id: 'chueca-cortes',
    name: 'Calles de Chueca y Cortes',
    width: 5,
    tier: 'lane',
    points: ['granvia-east', 'chueca', 'huertas', 'cortes', 'retiro-west'],
  },
  {
    id: 'atocha-retiro',
    name: 'Eje Atocha–Retiro',
    width: 6,
    tier: 'street',
    points: ['atocha-north', 'cortes', 'retiro-north', 'retiro-west', 'atocha-east'],
  },
  {
    id: 'north-link',
    name: 'Calles del norte histórico',
    width: 5,
    tier: 'lane',
    points: ['arguelles', 'granvia-west', 'granvia-north', 'callao', 'granvia-east', 'recoletos'],
  },
];

const junctionById = new Map(MADRID_JUNCTIONS.map((junction) => [junction.id, junction]));
export function streetJunction(id: string): StreetJunction {
  const junction = junctionById.get(id);
  if (!junction) throw new Error(`Cruce desconocido en el plano de Madrid: ${id}`);
  return junction;
}

/** Distancia de un punto a la calzada de cualquier polilínea del plan. */
export function isMadridRoad(x: number, z: number, margin = 0): boolean {
  return MADRID_STREETS.some((route) => {
    for (let index = 1; index < route.points.length; index += 1) {
      const a = streetJunction(route.points[index - 1]);
      const b = streetJunction(route.points[index]);
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const lengthSq = dx * dx + dz * dz;
      if (lengthSq === 0) continue;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / lengthSq));
      if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < route.width / 2 + margin) return true;
    }
    return false;
  });
}

export function validateMadridStreetPlan(): string[] {
  const issues: string[] = [];
  const used = new Set<string>();
  for (const route of MADRID_STREETS) {
    if (route.points.length < 2) issues.push(`${route.id}: necesita al menos dos vértices`);
    for (const id of route.points) {
      if (!junctionById.has(id)) issues.push(`${route.id}: vértice inexistente ${id}`);
      used.add(id);
    }
    if (!(route.width >= 4 && route.width <= 12)) issues.push(`${route.id}: ancho fuera de rango`);
  }
  const isolated = MADRID_JUNCTIONS.filter((junction) => !used.has(junction.id));
  for (const junction of isolated) issues.push(`Cruce aislado: ${junction.id}`);
  return issues;
}
