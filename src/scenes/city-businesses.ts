/**
 * Construcción de los negocios, el desguace, la fábrica y las naves exteriores.
 *
 * Cada negocio se levanta en su parcela de city-plan.ts: la puerta y el rótulo van en la
 * fachada que da a la calle, y el marcador de servicio queda en la acera delante de la puerta.
 */

import * as THREE from 'three';
import { makeSignTexture } from '../core/procedural-textures';
import {
  BUSINESSES,
  LOTS,
  LOT_HALF,
  BLOCK_HALF,
  rectClearOfRoads,
  SHOPS,
  businessFrontSide,
  SIDE_DIRECTION,
  YARD_BLOCK,
  exteriorRects,
  facadeCenter,
  facadeYaw,
  lotByKey,
  type BuildingRecord,
  type BusinessDefinition,
  type Lot,
  type Rect,
  type Side,
} from './city-plan';

/** Caja sólida para colisiones (vallas, cobertizos y el resto de obstáculos no residenciales). */
export interface SolidBox {
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface BusinessBuild {
  root: THREE.Group;
  records: BuildingRecord[];
  solids: SolidBox[];
  signs: Array<{ text: string; x: number; z: number }>;
}

const materials = new Map<number, THREE.MeshStandardMaterial>();

function material(color: number): THREE.MeshStandardMaterial {
  let found = materials.get(color);
  if (!found) {
    found = new THREE.MeshStandardMaterial({ color, roughness: 0.92 });
    materials.set(color, found);
  }
  return found;
}

function box(
  parent: THREE.Object3D,
  size: [number, number, number],
  color: number,
  position: [number, number, number],
  rotationY = 0,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color));
  mesh.position.set(...position);
  mesh.rotation.y = rotationY;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

/** Punto situado `out` metros fuera de la fachada y `along` metros a lo largo de ella. */
function onFacade(lot: Lot, side: Side, out: number, along: number): { x: number; z: number } {
  const face = facadeCenter(lot, side);
  const d = SIDE_DIRECTION[side];
  const tangent = side === 'E' || side === 'W' ? { x: 0, z: 1 } : { x: 1, z: 0 };
  return {
    x: face.x + d.x * out + tangent.x * along,
    z: face.z + d.z * out + tangent.z * along,
  };
}

/** Caja adosada a una fachada: `width` a lo largo de ella, `dOut` hacia fuera. */
function frontBox(
  parent: THREE.Object3D,
  lot: Lot,
  side: Side,
  spec: { along: number; y: number; width: number; height: number; dOut: number; color: number },
): void {
  const p = onFacade(lot, side, spec.dOut / 2, spec.along);
  const horizontal = side === 'E' || side === 'W';
  const size: [number, number, number] = horizontal
    ? [spec.dOut, spec.height, spec.width]
    : [spec.width, spec.height, spec.dOut];
  box(parent, size, spec.color, [p.x, spec.y, p.z]);
}

/** Rótulo suelto en un punto, mirando hacia `yaw`. */
function planeAt(
  parent: THREE.Object3D,
  spec: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    width: number;
    height: number;
    text: string;
    fg: string;
    bg: string;
  },
): void {
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.width, spec.height),
    new THREE.MeshBasicMaterial({
      map: makeSignTexture(spec.text, spec.fg, spec.bg),
      side: THREE.DoubleSide,
    }),
  );
  plane.position.set(spec.x, spec.y, spec.z);
  plane.rotation.y = spec.yaw;
  parent.add(plane);
}

function sign(
  parent: THREE.Object3D,
  lot: Lot,
  side: Side,
  spec: {
    text: string;
    y: number;
    width: number;
    height: number;
    along?: number;
    fg: string;
    bg: string;
  },
): void {
  // Mantén el rótulo por delante de los cristales y marcos instanciados de la fachada.
  const p = onFacade(lot, side, 0.24, spec.along ?? 0);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(spec.width, spec.height),
    new THREE.MeshBasicMaterial({
      map: makeSignTexture(spec.text, spec.fg, spec.bg),
      side: THREE.DoubleSide,
    }),
  );
  plane.position.set(p.x, spec.y, p.z);
  plane.rotation.y = facadeYaw(side);
  parent.add(plane);
}

/** Edificio de una parcela: cuerpo, cubierta y ventanas en los pisos superiores de la fachada. */
function building(
  parent: THREE.Object3D,
  lot: Lot,
  side: Side,
  height: number,
  color: number,
  footprint?: { width: number; depth: number; x?: number; z?: number },
): BuildingRecord {
  const width = footprint?.width ?? 9.5;
  const depth = footprint?.depth ?? 9.5;
  const x = footprint?.x ?? lot.x;
  const z = footprint?.z ?? lot.z;
  const record: BuildingRecord = { x, z, width, depth, height, color };
  box(parent, [width, height, depth], color, [x, height / 2, z]);
  box(parent, [width * 1.03, 0.45, depth * 1.03], 0x4b494b, [x, height + 0.2, z]);
  // Ventanas de los pisos superiores, en la fachada que da a la calle (solo en parcelas completas).
  if (footprint) return record;
  for (let y = 3.6; y < height - 1.2; y += 2.6) {
    for (const along of [-2.9, 0, 2.9]) {
      frontBox(parent, lot, side, {
        along,
        y,
        width: 1.3,
        height: 1.1,
        dOut: 0.1,
        color: 0x3c5057,
      });
    }
  }
  return record;
}

function door(parent: THREE.Object3D, lot: Lot, side: Side, along = 0, color = 0x4a3a2c): void {
  frontBox(parent, lot, side, { along, y: 1.1, width: 1.0, height: 2.2, dOut: 0.12, color });
}

function buildWorkshop(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  build.records.push(
    building(parent, lot, definition.side, definition.height ?? 8, definition.color ?? 0x966746),
  );
  // Puerta de taller: persiana metálica de garaje, con el rótulo encima.
  frontBox(parent, lot, definition.side, {
    along: 0,
    y: 1.5,
    width: 4.2,
    height: 2.8,
    dOut: 0.14,
    color: 0x465055,
  });
  frontBox(parent, lot, definition.side, {
    along: 3.4,
    y: 1.1,
    width: 0.9,
    height: 2.2,
    dOut: 0.12,
    color: 0x3c5057,
  });
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 3.7,
    width: 6.4,
    height: 1.0,
    fg: '#f1d393',
    bg: '#763f32',
  });
}

function buildShop(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  const color = definition.color ?? 0x85453e;
  build.records.push(building(parent, lot, definition.side, definition.height ?? 7.5, color));
  door(parent, lot, definition.side, 0);
  // Escaparates a ambos lados de la puerta.
  for (const along of [-2.9, 2.9]) {
    frontBox(parent, lot, definition.side, {
      along,
      y: 1.5,
      width: 2.6,
      height: 1.9,
      dOut: 0.1,
      color: 0x2f4a52,
    });
  }
  // Toldo de rayas sobre el escaparate.
  frontBox(parent, lot, definition.side, {
    along: 0,
    y: 3.25,
    width: 9.2,
    height: 0.22,
    dOut: 1.1,
    color: 0xb64d53,
  });
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 4.0,
    width: 6.6,
    height: 0.9,
    fg: '#f6e3b8',
    bg: '#3b3430',
  });
}

function buildOrphanage(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  const height = definition.height ?? 9;
  build.records.push(building(parent, lot, definition.side, height, definition.color ?? 0xb18b72));
  // Espadaña con cruz sobre la cubierta.
  box(parent, [2.2, 2.4, 2.2], 0xd8c58d, [lot.x, height + 1.4, lot.z]);
  box(parent, [0.22, 1.4, 0.22], 0x43555c, [lot.x, height + 3.2, lot.z]);
  box(parent, [0.8, 0.22, 0.22], 0x43555c, [lot.x, height + 3.5, lot.z]);
  door(parent, lot, definition.side, 0, 0x43555c);
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 4.5,
    width: 6.8,
    height: 0.95,
    fg: '#f1dfb3',
    bg: '#526b64',
  });
}

function buildBank(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  const height = definition.height ?? 9.5;
  build.records.push(building(parent, lot, definition.side, height, definition.color ?? 0x8b8274));
  // Pórtico de columnas con cornisa y, bajo ella, la puerta principal.
  for (const along of [-3.2, -1.1, 1.1, 3.2]) {
    frontBox(parent, lot, definition.side, {
      along,
      y: 2.7,
      width: 0.5,
      height: 5.2,
      dOut: 0.7,
      color: 0xd9d4c4,
    });
  }
  frontBox(parent, lot, definition.side, {
    along: 0,
    y: 5.6,
    width: 8.4,
    height: 0.36,
    dOut: 1.5,
    color: 0xd9d4c4,
  });
  door(parent, lot, definition.side, 0, 0x3e4b4f);
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 6.35,
    width: 7.4,
    height: 0.9,
    fg: '#f7f1dd',
    bg: '#2f3e46',
  });
}

function buildJewelry(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  build.records.push(
    building(parent, lot, definition.side, definition.height ?? 7.5, definition.color ?? 0x9c7c74),
  );
  door(parent, lot, definition.side, 0);
  // Escaparates de joyería con luz cálida.
  for (const along of [-2.9, 2.9]) {
    frontBox(parent, lot, definition.side, {
      along,
      y: 1.6,
      width: 3.2,
      height: 2.2,
      dOut: 0.1,
      color: 0xd8c27a,
    });
  }
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 4.05,
    width: 6.6,
    height: 0.9,
    fg: '#f8e4a2',
    bg: '#5b3b4a',
  });
}

function buildHouse(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  build.records.push(
    building(parent, lot, definition.side, definition.height ?? 9, definition.color ?? 0xa98a6a),
  );
  door(parent, lot, definition.side, 0, 0x5b3a2a);
  // Placa de numeración junto a la puerta.
  sign(parent, lot, definition.side, {
    text: definition.name,
    y: 2.9,
    width: 1.5,
    height: 0.5,
    along: 2.6,
    fg: '#f4ead2',
    bg: '#2c3136',
  });
}

function buildFuel(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  // Marquesina sobre los surtidores, en la mitad de la parcela que da a la calle.
  const canopyX = lot.x - 1.9;
  box(parent, [4.0, 0.3, 7.0], 0xe6e0d0, [canopyX, 4.6, lot.z]);
  for (const dz of [-3.1, 3.1]) {
    box(parent, [0.2, 4.4, 0.2], 0x3d4647, [canopyX - 1.7, 2.2, lot.z + dz]);
    box(parent, [0.2, 4.4, 0.2], 0x3d4647, [canopyX + 1.7, 2.2, lot.z + dz]);
  }
  for (const dz of [-1.9, 1.9]) {
    box(parent, [0.8, 1.2, 0.6], 0xc84f3c, [canopyX, 0.6, lot.z + dz]);
  }
  // Pequeño edificio de caja y tienda, en el fondo de la parcela.
  const kioskX = lot.x + 2.6;
  build.records.push(
    building(parent, lot, definition.side, 3.4, 0xe9e0c8, {
      width: 3.6,
      depth: 3.4,
      x: kioskX,
      z: lot.z,
    }),
  );
  planeAt(parent, {
    x: canopyX - 2.07,
    y: 4.5,
    z: lot.z,
    yaw: -Math.PI / 2,
    width: 5.8,
    height: 0.7,
    text: definition.name,
    fg: '#f6e8c9',
    bg: '#a34132',
  });
}

function buildStall(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  // Puesto abierto: no es un edificio, pero bloquea el paso con su mostrador.
  const stallX = lot.x + 2.2;
  box(parent, [1.4, 0.95, 4.9], 0x654739, [stallX - 1.1, 0.48, lot.z]);
  for (let index = 0; index < 5; index += 1) {
    box(parent, [2.5, 0.12, 0.8], index % 2 ? 0xf3e1bd : 0xb64d53, [
      stallX - 0.9,
      2.6,
      lot.z - 2.0 + index * 1.0,
    ]);
  }
  for (const dz of [-2.4, 2.4]) {
    box(parent, [0.12, 2.6, 0.12], 0x574941, [stallX - 2.2, 1.3, lot.z + dz]);
    box(parent, [0.12, 2.6, 0.12], 0x574941, [stallX + 0.1, 1.3, lot.z + dz]);
  }
  const fruitColors = [0xc94641, 0xd6a441, 0x6c8d54, 0xd0c58f];
  const fruitGeo = new THREE.IcosahedronGeometry(0.2, 1);
  const fruitMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const fruits = new THREE.InstancedMesh(fruitGeo, fruitMat, 8);
  const fruitDummy = new THREE.Object3D();
  for (let item = 0; item < 8; item += 1) {
    fruitDummy.position.set(
      stallX - 1.5 + (item % 2) * 0.7,
      1.1,
      lot.z - 1.6 + Math.floor(item / 2) * 1.1,
    );
    fruitDummy.scale.setScalar(0.85 + (item % 3) * 0.12);
    fruitDummy.updateMatrix();
    fruits.setMatrixAt(item, fruitDummy.matrix);
    fruits.setColorAt(item, new THREE.Color(fruitColors[item % 4]));
  }
  fruits.instanceMatrix.needsUpdate = true;
  if (fruits.instanceColor) fruits.instanceColor.needsUpdate = true;
  fruits.castShadow = true;
  fruits.frustumCulled = true;
  parent.add(fruits);
  // Rótulo en el faldón del toldo, de cara a la acera.
  planeAt(parent, {
    x: stallX + 0.4,
    y: 2.25,
    z: lot.z,
    yaw: Math.PI / 2,
    width: 4.6,
    height: 0.6,
    text: definition.name,
    fg: '#f5dfad',
    bg: '#9a4b43',
  });
  build.solids.push({ x: stallX - 0.6, z: lot.z, width: 1.5, depth: 5.0 });
}

/**
 * Desguace de Julián: la manzana entera (54, -18) cerrada con valla y con una sola puerta
 * hacia la calle x = 36. Los coches donantes y la chatarra quedan dentro del recinto.
 */
function buildYard(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const inset = 0.25;
  const bounds = {
    x0: YARD_BLOCK.x - 10.35 + inset,
    x1: YARD_BLOCK.x + 10.35 - inset,
    z0: YARD_BLOCK.z - 10.35 + inset,
    z1: YARD_BLOCK.z + 10.35 - inset,
  };
  const gate = { z0: YARD_BLOCK.z - 3, z1: YARD_BLOCK.z + 3 };
  const fenceColor = 0x6d6a63;
  const segment = (ax: number, az: number, bx: number, bz: number): void => {
    const length = Math.hypot(bx - ax, bz - az);
    const cx = (ax + bx) / 2;
    const cz = (az + bz) / 2;
    const yaw = Math.atan2(bz - az, bx - ax);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.08, 0.08), material(fenceColor));
    rail.position.set(cx, 1.2, cz);
    rail.rotation.y = -yaw;
    parent.add(rail);
    for (let step = 0; step <= length; step += 2) {
      const t = length === 0 ? 0 : step / length;
      box(parent, [0.12, 1.5, 0.12], fenceColor, [ax + (bx - ax) * t, 0.75, az + (bz - az) * t]);
    }
    build.solids.push({
      x: cx,
      z: cz,
      width: Math.abs(bx - ax) || 0.3,
      depth: Math.abs(bz - az) || 0.3,
    });
  };
  // Lado oeste con hueco de acceso.
  segment(bounds.x0, bounds.z0, bounds.x0, gate.z0);
  segment(bounds.x0, gate.z1, bounds.x0, bounds.z1);
  segment(bounds.x0, bounds.z1, bounds.x1, bounds.z1);
  segment(bounds.x1, bounds.z1, bounds.x1, bounds.z0);
  segment(bounds.x1, bounds.z0, bounds.x0, bounds.z0);

  // Coches donantes y montones de chatarra, siempre dentro del recinto.
  const { x: cx, z: cz } = YARD_BLOCK;
  const cars: Array<{ x: number; z: number; color: number; yaw: number }> = [
    { x: cx + -5.5, z: cz + -6, color: 0x798274, yaw: 0 },
    { x: cx + -0.5, z: cz + -6, color: 0x9e7659, yaw: 0 },
    { x: cx + 4.5, z: cz + -6, color: 0x57717a, yaw: 0 },
    { x: cx + -5, z: cz + 5.5, color: 0x8d6b63, yaw: 0 },
    { x: cx + 0.5, z: cz + 5.5, color: 0x6a7b5e, yaw: 0 },
  ];
  for (const car of cars) {
    const group = new THREE.Group();
    box(group, [3.3, 0.6, 5.0], car.color, [0, 0.55, 0]);
    box(group, [2.6, 0.45, 2.3], 0x37363d, [0, 1.05, -0.2]);
    group.position.set(car.x, 0, car.z);
    group.rotation.y = car.yaw;
    parent.add(group);
    build.solids.push({ x: car.x, z: car.z, width: 3.3, depth: 5.0 });
  }
  for (let index = 0; index < 4; index += 1) {
    box(parent, [1.6, 1.1, 1.6], 0x777166, [
      cx + 2 + (index % 2) * 1.8,
      0.55,
      cz + 1 + Math.floor(index / 2) * 1.8,
    ]);
  }
  // Cobertizo de chatarra en la esquina norte del recinto.
  build.records.push({ x: cx + 6, z: cz + 7, width: 6, depth: 4, height: 3.6, color: 0x6d6a63 });
  box(parent, [6, 3.6, 4], 0x6d6a63, [cx + 6, 1.8, cz + 7]);
  box(parent, [6.2, 0.2, 4.2], 0x4b494b, [cx + 6, 3.7, cz + 7]);

  // Rótulo sobre la puerta (en el lateral oeste, mirando a la calle).
  planeAt(parent, {
    x: bounds.x0 - 0.06,
    y: 2.6,
    z: YARD_BLOCK.z,
    yaw: -Math.PI / 2,
    width: 6,
    height: 0.9,
    text: definition.name,
    fg: '#f0d29b',
    bg: '#4e5d59',
  });
}

/** Fábrica de Fundiciones Luna: ocupa la franja norte entre dos calles, con cubierta de dientes de sierra. */
function buildFactory(parent: THREE.Object3D, build: BusinessBuild): void {
  const x = -18;
  const z = -89.55;
  const width = 19.8;
  const depth = 17.9;
  const height = 12.5;
  const color = 0x7b776d;
  build.records.push({ x, z, width, depth, height, color });
  box(parent, [width, height, depth], color, [x, height / 2, z]);
  for (let tooth = 0; tooth < 5; tooth += 1) {
    box(parent, [3.6, 1.6, depth - 1.4], 0x5a6064, [x - 7.92 + tooth * 3.96, height + 0.8, z]);
  }
  box(parent, [1.8, 22, 1.8], 0x4e4b48, [x + 8, 11, z - 5]);
  // Puerta de carga grande en la fachada sur (hacia la ciudad).
  box(parent, [5.0, 3.2, 0.14], 0x465055, [x, 1.6, z + depth / 2 + 0.07]);
  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(14, 1.6),
    new THREE.MeshBasicMaterial({
      map: makeSignTexture('FUNDICIONES LUNA', '#f2dfb0', '#5b4b3f'),
      side: THREE.DoubleSide,
    }),
  );
  plane.position.set(x, 9.4, z + depth / 2 + 0.08);
  parent.add(plane);
}

/** Naves exteriores: una por parcela de cada franja, con la puerta hacia la ciudad. */
function buildExteriorWarehouses(
  parent: THREE.Object3D,
  build: BusinessBuild,
  skipFactory: (rect: Rect) => boolean,
): void {
  let seed = 41;
  const random = (): number => {
    seed = (seed * 9301 + 49297) % 233280;
    return seed / 233280;
  };
  for (const { side, rect } of exteriorRects()) {
    const occupied = (site: { x: number; z: number }, half: number) =>
      site.x + half > rect.x0 &&
      site.x - half < rect.x1 &&
      site.z + half > rect.z0 &&
      site.z - half < rect.z1;
    if (
      skipFactory(rect) ||
      !rectClearOfRoads(rect) ||
      occupied(YARD_BLOCK, BLOCK_HALF) ||
      LOTS.some((lot) => occupied(lot, LOT_HALF))
    )
      continue;
    const width = rect.x1 - rect.x0 - 1.8;
    const depth = rect.z1 - rect.z0 - 1.8;
    const x = (rect.x0 + rect.x1) / 2;
    const z = (rect.z0 + rect.z1) / 2;
    const height = 6.5 + Math.floor(random() * 3) * 1.2;
    const color = [0x6f6a62, 0x7a7266, 0x656b6e][Math.floor(random() * 3)];
    build.records.push({ x, z, width, depth, height, color });
    box(parent, [width, height, depth], color, [x, height / 2, z]);
    box(parent, [width * 1.02, 0.4, depth * 1.02], 0x4b494b, [x, height + 0.2, z]);
    // Puerta de carga hacia la ciudad (lado contrario al borde del mapa).
    if (side === 'W') {
      box(parent, [0.14, 3.0, 4.0], 0x465055, [x + width / 2 + 0.07, 1.5, z]);
    } else {
      // N mira hacia +Z (la ciudad), S hacia -Z.
      const inward = side === 'N' ? 1 : -1;
      box(parent, [4.0, 3.0, 0.14], 0x465055, [x, 1.5, z + inward * (depth / 2 + 0.07)]);
    }
  }
}

/** Campo de fútbol de barrio en el borde sur, sustituyendo las naves de esa parcela exterior. */
function buildFootballPitch(parent: THREE.Group, bounds: Rect): void {
  const width = bounds.x1 - bounds.x0;
  const depth = bounds.z1 - bounds.z0;
  const x = (bounds.x0 + bounds.x1) / 2;
  const z = (bounds.z0 + bounds.z1) / 2;
  const grass = new THREE.Mesh(
    new THREE.PlaneGeometry(width, depth),
    new THREE.MeshStandardMaterial({ color: 0x4e6846, roughness: 1 }),
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.set(x, 0.035, z);
  grass.receiveShadow = true;
  parent.add(grass);
  const lineMaterial = new THREE.MeshBasicMaterial({ color: 0xd9d2b7 });
  const line = (w: number, h: number, px: number, pz: number): void => {
    const marking = new THREE.Mesh(new THREE.PlaneGeometry(w, h), lineMaterial);
    marking.rotation.x = -Math.PI / 2;
    marking.position.set(px, 0.045, pz);
    parent.add(marking);
  };
  line(width - 1.2, 0.12, x, bounds.z0 + 0.6);
  line(width - 1.2, 0.12, x, bounds.z1 - 0.6);
  line(0.12, depth - 1.2, bounds.x0 + 0.6, z);
  line(0.12, depth - 1.2, bounds.x1 - 0.6, z);
  line(0.12, depth - 1.2, x, z);
  const center = new THREE.Mesh(new THREE.TorusGeometry(1.15, 0.08, 5, 24), lineMaterial);
  center.rotation.x = Math.PI / 2;
  center.position.set(x, 0.05, z);
  parent.add(center);
}

/** Construye todos los negocios y elementos fijos de parcela. */
export function buildBusinesses(parent: THREE.Group): BusinessBuild {
  const build: BusinessBuild = { root: parent, records: [], solids: [], signs: [] };

  for (const definition of BUSINESSES) {
    const frontage =
      definition.kind === 'yard'
        ? definition
        : { ...definition, side: businessFrontSide(lotByKey(definition.lot)) };
    switch (frontage.kind) {
      case 'workshop':
        buildWorkshop(parent, frontage, build);
        break;
      case 'stall':
        buildStall(parent, frontage, build);
        break;
      case 'orphanage':
        buildOrphanage(parent, frontage, build);
        break;
      case 'fuel':
        buildFuel(parent, frontage, build);
        break;
      case 'house':
        buildHouse(parent, frontage, build);
        break;
      case 'bank':
        buildBank(parent, frontage, build);
        break;
      case 'jewelry':
        buildJewelry(parent, frontage, build);
        break;
      case 'shop':
        buildShop(parent, frontage, build);
        break;
      case 'yard':
        buildYard(parent, frontage, build);
        break;
    }
  }
  for (const shop of SHOPS) {
    buildShop(parent, { ...shop, side: businessFrontSide(lotByKey(shop.lot)) }, build);
  }

  // La fábrica ocupa la franja norte entre las calles x = -36 y x = 0.
  const isFactoryRect = (rect: Rect): boolean => rect.x0 < -18 && rect.x1 > -18 && rect.z0 < -90;
  const pitch = { x0: -26.5, x1: -9.5, z0: 80.5, z1: 97.5 };
  const occupiedByPitch = (rect: Rect): boolean =>
    rect.x0 < pitch.x1 && rect.x1 > pitch.x0 && rect.z0 < pitch.z1 && rect.z1 > pitch.z0;
  buildFactory(parent, build);
  buildExteriorWarehouses(parent, build, (rect) => isFactoryRect(rect) || occupiedByPitch(rect));
  buildFootballPitch(parent, pitch);

  return build;
}
