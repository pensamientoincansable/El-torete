/** Red peatonal topológica generada desde las calles vectoriales de Madrid. */
import { MADRID_STREETS, streetJunction } from '../data/madrid-street-plan';
import { CROSSWALK_OFFSET, RING, ROUNDABOUTS, SIGNAL_INTERSECTIONS } from '../scenes/city-layout';

export interface WalkLink {
  to: number;
  length: number;
  crosswalk: boolean;
  crossing?: { x: number; z: number };
}
export interface WalkNode {
  x: number;
  z: number;
  links: WalkLink[];
}
export interface SidewalkGraph {
  nodes: WalkNode[];
  nearest(x: number, z: number): number;
  blocks(x: number, z: number): boolean;
  isRoad(x: number, z: number): boolean;
}

export const SIDEWALK_LANE = 4.15;
const SIDEWALK_HALF = 1.2;
const ROUND = (value: number): number => Math.round(value * 100) / 100;
const pointKey = (x: number, z: number): string => `${ROUND(x)},${ROUND(z)}`;

interface Endpoint {
  junction: string;
  route: string;
  left: number;
  right: number;
}

/** Offset por vértice con unión a inglete; evita huecos en los quiebros de una misma calle. */
function offsetRoute(points: Array<{ x: number; z: number }>, side: 1 | -1, distance: number) {
  return points.map((point, index) => {
    const previous = points[Math.max(0, index - 1)];
    const next = points[Math.min(points.length - 1, index + 1)];
    const beforeLength = Math.hypot(point.x - previous.x, point.z - previous.z) || 1;
    const afterLength = Math.hypot(next.x - point.x, next.z - point.z) || 1;
    const n1 = {
      x: -(point.z - previous.z) / beforeLength,
      z: (point.x - previous.x) / beforeLength,
    };
    const n2 = { x: -(next.z - point.z) / afterLength, z: (next.x - point.x) / afterLength };
    let mx = n1.x + n2.x;
    let mz = n1.z + n2.z;
    const length = Math.hypot(mx, mz);
    if (length < 1e-4) {
      mx = n2.x;
      mz = n2.z;
    } else {
      mx /= length;
      mz /= length;
    }
    const denominator = Math.max(0.45, Math.abs(mx * n2.x + mz * n2.z));
    const miter = Math.min(distance / denominator, distance * 2.2) * side;
    return { x: ROUND(point.x + mx * miter), z: ROUND(point.z + mz * miter) };
  });
}

export function buildSidewalkGraph(): SidewalkGraph {
  const nodes: WalkNode[] = [];
  const indices = new Map<string, number>();
  const routeEdges: Array<{ a: number; b: number; length: number }> = [];
  const endpoints: Endpoint[] = [];
  const roads: Array<{ a: { x: number; z: number }; b: { x: number; z: number }; half: number }> =
    [];

  const addNode = (x: number, z: number): number => {
    const key = pointKey(x, z);
    const existing = indices.get(key);
    if (existing !== undefined) return existing;
    const index = nodes.length;
    nodes.push({ x: ROUND(x), z: ROUND(z), links: [] });
    indices.set(key, index);
    return index;
  };

  for (const route of MADRID_STREETS) {
    const center = route.points.map((id) => streetJunction(id));
    for (let i = 1; i < center.length; i += 1)
      roads.push({ a: center[i - 1], b: center[i], half: route.width / 2 });
    const sidewalkOffset = route.width / 2 + SIDEWALK_HALF + 0.35;
    const left = offsetRoute(center, 1, sidewalkOffset);
    const right = offsetRoute(center, -1, sidewalkOffset);
    const leftIds = left.map((point) => addNode(point.x, point.z));
    const rightIds = right.map((point) => addNode(point.x, point.z));
    for (let i = 1; i < center.length; i += 1) {
      routeEdges.push({
        a: leftIds[i - 1],
        b: leftIds[i],
        length: Math.hypot(left[i].x - left[i - 1].x, left[i].z - left[i - 1].z),
      });
      routeEdges.push({
        a: rightIds[i - 1],
        b: rightIds[i],
        length: Math.hypot(right[i].x - right[i - 1].x, right[i].z - right[i - 1].z),
      });
    }
    route.points.forEach((junction, index) => {
      endpoints.push({ junction, route: route.id, left: leftIds[index], right: rightIds[index] });
    });
  }

  function isRoad(x: number, z: number): boolean {
    const onRoundabout = ROUNDABOUTS.some((roundabout) => {
      const radius = Math.hypot(x - roundabout.x, z - roundabout.z);
      return radius >= RING.inner - 0.05 && radius <= RING.outer + 0.05;
    });
    return (
      onRoundabout ||
      roads.some(({ a, b, half }) => {
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
        return Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t)) < half + 0.05;
      })
    );
  }
  // En algunos nudos oblicuos la acera de una calle cae dentro de la calzada de otra. Desplaza
  // esos vértices al punto libre más cercano antes de enlazar la red; así no nacen peatones sobre
  // el asfalto y tampoco se abren aristas por el centro de un cruce.
  for (const node of nodes) {
    if (!isRoad(node.x, node.z)) continue;
    let found = false;
    for (let radius = 0.4; radius <= 6 && !found; radius += 0.4) {
      for (let angle = 0; angle < Math.PI * 2; angle += Math.PI / 16) {
        const x = node.x + Math.cos(angle) * radius;
        const z = node.z + Math.sin(angle) * radius;
        if (isRoad(x, z)) continue;
        node.x = ROUND(x);
        node.z = ROUND(z);
        found = true;
        break;
      }
    }
  }

  const addLink = (
    a: number,
    b: number,
    requestedCrosswalk = false,
    requestedCrossing?: { x: number; z: number },
    trustedSidewalk = false,
  ): void => {
    if (a === b || nodes[a].links.some((link) => link.to === b)) return;
    const from = nodes[a];
    const to = nodes[b];
    const length = Math.hypot(from.x - to.x, from.z - to.z);
    if (length < 0.25) return;
    const middle = { x: (from.x + to.x) / 2, z: (from.z + to.z) / 2 };
    const sampleCount = Math.max(2, Math.ceil(length / 0.35));
    let crossesStreet = false;
    for (let sample = 1; sample < sampleCount; sample += 1) {
      const t = sample / sampleCount;
      if (isRoad(from.x + (to.x - from.x) * t, from.z + (to.z - from.z) * t)) {
        crossesStreet = true;
        break;
      }
    }
    // Nunca conviertas automáticamente una diagonal entre esquinas en paso de cebra. Solo los
    // enlaces creados expresamente como cruce pueden tocar asfalto; esta era la causa de que los
    // peatones atravesaran glorietas y calzadas por cualquier punto.
    if (crossesStreet && !requestedCrosswalk && !trustedSidewalk) return;
    // Un tramo longitudinal desplazado por la corrección geométrica solo se convierte en cebra si
    // realmente toca calzada; el resto de conexiones jamás adquiere esa condición por accidente.
    const crosswalk = requestedCrosswalk || (trustedSidewalk && crossesStreet);
    const crossing = requestedCrossing ?? (crosswalk ? middle : undefined);
    nodes[a].links.push({ to: b, length, crosswalk, crossing });
    nodes[b].links.push({ to: a, length, crosswalk, crossing });
  };
  for (const edge of routeEdges) addLink(edge.a, edge.b, false, undefined, true);

  const byJunction = new Map<string, Endpoint[]>();
  for (const endpoint of endpoints) {
    const group = byJunction.get(endpoint.junction) ?? [];
    group.push(endpoint);
    byJunction.set(endpoint.junction, group);
    const junction = streetJunction(endpoint.junction);
    // Cruce de cebra mínimo entre las dos esquinas de cada calle que desemboca en la plaza.
    addLink(endpoint.left, endpoint.right, true, { x: junction.x, z: junction.z });
  }
  for (const [junctionId, group] of byJunction) {
    // Unen las esquinas peatonales que quedan contiguas en la misma plaza; la cebra propia de
    // cada calle es la única conexión que cruza su calzada.
    for (let a = 0; a < group.length; a += 1) {
      for (let b = a + 1; b < group.length; b += 1) {
        if (group[a].route === group[b].route) continue;
        const candidates = [
          [group[a].left, group[b].left],
          [group[a].left, group[b].right],
          [group[a].right, group[b].left],
          [group[a].right, group[b].right],
        ] as const;
        let best: readonly [number, number] | null = null;
        let distance = 18;
        for (const pair of candidates) {
          const length = Math.hypot(
            nodes[pair[0]].x - nodes[pair[1]].x,
            nodes[pair[0]].z - nodes[pair[1]].z,
          );
          if (length > 0.3 && length < distance) {
            distance = length;
            best = pair;
          }
        }
        // Si la unión entre dos esquinas toca asfalto, es un cruce urbano explícito situado en el
        // nudo; nunca una diagonal improvisada a mitad de calle.
        if (best) {
          const junction = streetJunction(junctionId);
          addLink(best[0], best[1], true, { x: junction.x, z: junction.z });
        }
      }
    }
    void junctionId;
  }

  // Cebas en cruces con semáforo: los peatones pueden cruzar cuando el semáforo los permite.
  // Para cada cruce señalizado, localiza los nodos de acera más próximos y abre una conexión
  // de cebra entre las dos orillas de cada calle que pasa por el cruce.
  for (const { x: signalX, z: signalZ } of SIGNAL_INTERSECTIONS) {
    // Recoge los nodos de acera que rodean el cruce (dentro del banda de cebra).
    const nearby: number[] = [];
    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const dx = node.x - signalX;
      const dz = node.z - signalZ;
      // La acera está a CROSSWALK_OFFSET del centro del cruce; toleramos ±1 m por laGeometría
      // de las calles oblicuas.
      const dist = Math.hypot(dx, dz);
      if (dist > CROSSWALK_OFFSET + 1.2 || dist < CROSSWALK_OFFSET - 1.2) continue;
      // El nodo debe estar sobre acera, no sobre la calzada.
      if (isRoad(node.x, node.z)) continue;
      nearby.push(i);
    }
    if (nearby.length < 2) continue;

    // Agrupa por calle: dos nodos pertenecen a la misma calle si la longitud del vínculo entre
    // ellos es coherente con la anchura de calle + acera.
    const linked = new Set<number>();
    for (let a = 0; a < nearby.length; a += 1) {
      if (linked.has(nearby[a])) continue;
      const group: number[] = [nearby[a]];
      linked.add(nearby[a]);
      for (let b = a + 1; b < nearby.length; b += 1) {
        if (linked.has(nearby[b])) continue;
        const na = nodes[nearby[a]];
        const nb = nodes[nearby[b]];
        const dist = Math.hypot(na.x - nb.x, na.z - nb.z);
        // Nodos de la misma acera (mismo lado de la calle) suelen estar cerca (~4-8 m).
        if (dist < 9) {
          group.push(nearby[b]);
          linked.add(nearby[b]);
        }
      }
      // La acera agrupada tiene dos extremos; si hay suficientes nodos, el grupo representa una
      // acera completa. Conectamos con la acera opuesta si existe.
      if (group.length < 2) continue;
      // El punto medio del grupo como referencia de la acera.
      const midX = group.reduce((s, i) => s + nodes[i].x, 0) / group.length;
      const midZ = group.reduce((s, i) => s + nodes[i].z, 0) / group.length;
      // Busca la acera opuesta: los nodos que están al otro lado del cruce (distancia ~2*CROSSWALK_OFFSET).
      for (let b = 0; b < nearby.length; b += 1) {
        if (linked.has(nearby[b])) continue;
        const nb = nodes[nearby[b]];
        const dx = nb.x - midX;
        const dz = nb.z - midZ;
        const dist = Math.hypot(dx, dz);
        // Distancia típica entre aceras opuestas en un cruce de semáforo.
        if (dist > CROSSWALK_OFFSET * 1.3 && dist < CROSSWALK_OFFSET * 2.2) {
          // Abre la cebra entre el extremo del grupo y este nodo opuesto.
          const bestInGroup = group.reduce<{ i: number; d: number } | null>((best, i) => {
            const d = Math.hypot(nodes[i].x - nb.x, nodes[i].z - nb.z);
            if (!best || d < best.d) return { i, d };
            return best;
          }, null);
          if (bestInGroup && bestInGroup.d < 12) {
            addLink(bestInGroup.i, nearby[b], true, { x: signalX, z: signalZ });
          }
        }
      }
    }
  }

  return {
    nodes,
    nearest(x, z): number {
      let closest = 0;
      let closestDistance = Infinity;
      nodes.forEach((node, index) => {
        const distance = Math.hypot(node.x - x, node.z - z);
        if (distance < closestDistance) {
          closest = index;
          closestDistance = distance;
        }
      });
      return closest;
    },
    blocks: (x, z) => isRoad(x, z),
    isRoad,
  };
}
