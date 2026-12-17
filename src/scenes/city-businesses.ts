/**
 * Construcción de los negocios, el desguace, la fábrica y las naves exteriores.
 *
 * Cada negocio se levanta en su parcela de city-plan.ts: la puerta y el rótulo van en la
 * fachada que da a la calle, y el marcador de servicio queda en la acera delante de la puerta.
 */

import * as THREE from 'three';
import {
  makeBrickWallTexture,
  makeCobbleTexture,
  makeConcreteTexture,
  makeDirtTexture,
  makeFabricTexture,
  makeLawnTexture,
  makeMetalTexture,
  makeRoofTexture,
  makeSignTexture,
  makeStoneTexture,
  makeWoodDoorTexture,
  type TextureQuality,
} from '../core/procedural-textures';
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

const materials = new Map<string, THREE.MeshStandardMaterial>();

interface BusinessPalette {
  brickRed: THREE.CanvasTexture;
  brickOchre: THREE.CanvasTexture;
  brickCream: THREE.CanvasTexture;
  brickBlock: THREE.CanvasTexture;
  limestone: THREE.CanvasTexture;
  sandstone: THREE.CanvasTexture;
  concrete: THREE.CanvasTexture;
  roofTile: THREE.CanvasTexture;
  roofSlate: THREE.CanvasTexture;
  woodDoor: THREE.CanvasTexture;
  fabric: THREE.CanvasTexture;
  gravel: THREE.CanvasTexture;
  cobble: THREE.CanvasTexture;
  rust: THREE.CanvasTexture;
  shutter: THREE.CanvasTexture;
  metal: THREE.CanvasTexture;
  lawn: THREE.CanvasTexture;
}

type SurfaceKind = keyof Omit<BusinessPalette, 'lawn' | 'gravel' | 'cobble'>;

let activePalette: BusinessPalette | null = null;

function createBusinessPalette(quality: TextureQuality): BusinessPalette {
  return {
    brickRed: makeBrickWallTexture(quality, 'red', 2, 2),
    brickOchre: makeBrickWallTexture(quality, 'ochre', 2, 2),
    brickCream: makeBrickWallTexture(quality, 'cream', 2, 2),
    brickBlock: makeBrickWallTexture(quality, 'block', 2, 2),
    limestone: makeStoneTexture('limestone', 2, 2),
    sandstone: makeStoneTexture('sandstone', 2, 2),
    concrete: makeConcreteTexture(quality, 'light', 2, 2),
    roofTile: makeRoofTexture(quality, 0),
    roofSlate: makeRoofTexture(quality, 2),
    woodDoor: makeWoodDoorTexture(quality),
    fabric: makeFabricTexture(),
    gravel: makeDirtTexture('gravel', 6, 6),
    cobble: makeCobbleTexture(quality, 'terracotta', 4, 4),
    rust: makeMetalTexture(quality, 2),
    shutter: makeMetalTexture(quality, 3),
    metal: makeMetalTexture('low', 0),
    lawn: makeLawnTexture(quality, 5, 5),
  };
}

function material(color: number, surface?: SurfaceKind): THREE.MeshStandardMaterial {
  const key = surface ? `${color}:${surface}` : String(color);
  let found = materials.get(key);
  if (!found) {
    const map = surface && activePalette ? activePalette[surface] : undefined;
    const tinted = map ? new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.38) : color;
    const metallic = surface === 'metal' || surface === 'shutter';
    found = new THREE.MeshStandardMaterial({
      color: tinted,
      roughness: metallic ? 0.56 : surface === 'rust' ? 0.88 : 0.92,
      metalness: metallic ? 0.45 : surface === 'rust' ? 0.2 : 0,
      ...(map ? { map } : {}),
    });
    materials.set(key, found);
  }
  return found;
}

function box(
  parent: THREE.Object3D,
  size: [number, number, number],
  color: number,
  position: [number, number, number],
  rotationY = 0,
  surface?: SurfaceKind,
): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material(color, surface));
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
  spec: {
    along: number;
    y: number;
    width: number;
    height: number;
    dOut: number;
    color: number;
    surface?: SurfaceKind;
  },
): void {
  const p = onFacade(lot, side, spec.dOut / 2, spec.along);
  const horizontal = side === 'E' || side === 'W';
  const size: [number, number, number] = horizontal
    ? [spec.dOut, spec.height, spec.width]
    : [spec.width, spec.height, spec.dOut];
  box(parent, size, spec.color, [p.x, spec.y, p.z], 0, spec.surface);
}

/** Rótulo exento de doble cara: se lee al derecho desde ambos lados, nunca espejado. */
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
  const holder = new THREE.Group();
  holder.position.set(spec.x, spec.y, spec.z);
  holder.rotation.y = spec.yaw;
  const backing = new THREE.Mesh(
    new THREE.BoxGeometry(spec.width + 0.08, spec.height + 0.08, 0.08),
    material(0x2f3130),
  );
  backing.castShadow = true;
  backing.receiveShadow = true;
  holder.add(backing);

  const faceMaterial = new THREE.MeshBasicMaterial({
    map: makeSignTexture(spec.text, spec.fg, spec.bg),
    side: THREE.FrontSide,
  });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(spec.width, spec.height), faceMaterial);
  front.position.z = 0.045;
  holder.add(front);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(spec.width, spec.height), faceMaterial);
  back.position.z = -0.045;
  back.rotation.y = Math.PI;
  holder.add(back);
  parent.add(holder);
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
      side: THREE.FrontSide,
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
  wallSurface: SurfaceKind = 'brickOchre',
  roofSurface: SurfaceKind = 'roofTile',
): BuildingRecord {
  const width = footprint?.width ?? 9.5;
  const depth = footprint?.depth ?? 9.5;
  const x = footprint?.x ?? lot.x;
  const z = footprint?.z ?? lot.z;
  const record: BuildingRecord = { x, z, width, depth, height, color };
  box(parent, [width, height, depth], color, [x, height / 2, z], 0, wallSurface);
  box(parent, [width * 1.03, 0.45, depth * 1.03], 0xdad6ce, [x, height + 0.2, z], 0, roofSurface);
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

function door(parent: THREE.Object3D, lot: Lot, side: Side, along = 0, color = 0x7c5d43): void {
  frontBox(parent, lot, side, {
    along,
    y: 1.1,
    width: 1.0,
    height: 2.2,
    dOut: 0.12,
    color,
    surface: 'woodDoor',
  });
}

function buildWorkshop(
  parent: THREE.Object3D,
  definition: BusinessDefinition,
  build: BusinessBuild,
): void {
  const lot = lotByKey(definition.lot);
  build.records.push(
    building(
      parent,
      lot,
      definition.side,
      definition.height ?? 8,
      definition.color ?? 0x966746,
      undefined,
      'brickRed',
      'roofSlate',
    ),
  );
  // Puerta de taller: persiana metálica de garaje, con el rótulo encima.
  frontBox(parent, lot, definition.side, {
    along: 0,
    y: 1.5,
    width: 4.2,
    height: 2.8,
    dOut: 0.14,
    color: 0x6f7f82,
    surface: 'shutter',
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
  const wallPool: SurfaceKind[] = ['brickRed', 'brickOchre', 'brickCream', 'sandstone'];
  const wall = wallPool[Math.abs(Math.round(lot.x + lot.z)) % wallPool.length];
  build.records.push(
    building(parent, lot, definition.side, definition.height ?? 7.5, color, undefined, wall),
  );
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
    color: 0xc2545a,
    surface: 'fabric',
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
  build.records.push(
    building(
      parent,
      lot,
      definition.side,
      height,
      definition.color ?? 0xb18b72,
      undefined,
      'sandstone',
      'roofTile',
    ),
  );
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
  build.records.push(
    building(
      parent,
      lot,
      definition.side,
      height,
      definition.color ?? 0x8b8274,
      undefined,
      'limestone',
      'roofSlate',
    ),
  );
  // Pórtico de columnas con cornisa y, bajo ella, la puerta principal.
  for (const along of [-3.2, -1.1, 1.1, 3.2]) {
    frontBox(parent, lot, definition.side, {
      along,
      y: 2.7,
      width: 0.5,
      height: 5.2,
      dOut: 0.7,
      color: 0xe6e1d2,
      surface: 'limestone',
    });
  }
  frontBox(parent, lot, definition.side, {
    along: 0,
    y: 5.6,
    width: 8.4,
    height: 0.36,
    dOut: 1.5,
    color: 0xe6e1d2,
    surface: 'limestone',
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
  box(parent, [4.0, 0.3, 7.0], 0xe6e0d0, [canopyX, 4.6, lot.z], 0, 'concrete');
  for (const dz of [-3.1, 3.1]) {
    box(parent, [0.2, 4.4, 0.2], 0x5c6668, [canopyX - 1.7, 2.2, lot.z + dz], 0, 'metal');
    box(parent, [0.2, 4.4, 0.2], 0x5c6668, [canopyX + 1.7, 2.2, lot.z + dz], 0, 'metal');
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
  if (activePalette) {
    const pad = new THREE.Mesh(
      new THREE.BoxGeometry(5.6, 0.04, 6.2),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: activePalette.cobble,
        roughness: 0.94,
      }),
    );
    pad.position.set(lot.x, 0.02, lot.z);
    pad.receiveShadow = true;
    parent.add(pad);
  }
  box(parent, [1.4, 0.95, 4.9], 0x8a654a, [stallX - 1.1, 0.48, lot.z], 0, 'woodDoor');
  for (let index = 0; index < 5; index += 1) {
    box(
      parent,
      [2.5, 0.12, 0.8],
      index % 2 ? 0xf3e1bd : 0xc2545a,
      [stallX - 0.9, 2.6, lot.z - 2.0 + index * 1.0],
      0,
      'fabric',
    );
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
  // Solera de tierra/grava compactada para que la chatarra no repose sobre césped.
  const pad = new THREE.Mesh(
    new THREE.BoxGeometry(20.4, 0.04, 20.4),
    new THREE.MeshStandardMaterial({
      color: activePalette ? 0xffffff : 0x5c574d,
      ...(activePalette ? { map: activePalette.gravel } : {}),
      roughness: 0.98,
    }),
  );
  pad.position.set(YARD_BLOCK.x, 0.02, YARD_BLOCK.z);
  pad.receiveShadow = true;
  parent.add(pad);
  const segment = (ax: number, az: number, bx: number, bz: number): void => {
    const length = Math.hypot(bx - ax, bz - az);
    const cx = (ax + bx) / 2;
    const cz = (az + bz) / 2;
    const yaw = Math.atan2(bz - az, bx - ax);
    for (const railY of [0.62, 1.24]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(length, 0.08, 0.08), material(fenceColor));
      rail.position.set(cx, railY, cz);
      rail.rotation.y = -yaw;
      parent.add(rail);
    }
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

  // Coches donantes y montones de chatarra con proporciones reales y ruedas apoyadas en el suelo.
  const { x: cx, z: cz } = YARD_BLOCK;
  const cars: Array<{ x: number; z: number; color: number; yaw: number }> = [
    { x: cx - 5.5, z: cz - 6, color: 0x626b5d, yaw: 0.08 },
    { x: cx - 1.2, z: cz - 6.1, color: 0x805c44, yaw: -0.1 },
    { x: cx + 3.4, z: cz - 5.8, color: 0x455b63, yaw: 0.05 },
    { x: cx - 5.1, z: cz + 5.6, color: 0x73544d, yaw: -0.07 },
    { x: cx - 0.4, z: cz + 5.4, color: 0x55644b, yaw: 0.12 },
  ];
  const wheelGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.2, 10);
  wheelGeo.rotateZ(Math.PI / 2);
  for (const car of cars) {
    const group = new THREE.Group();
    // Carrocería baja, capó y cabina con parabrisas oscuro.
    box(group, [1.85, 0.48, 4.1], car.color, [0, 0.48, 0]);
    box(group, [1.62, 0.44, 1.9], car.color, [0, 0.92, -0.18]);
    box(group, [1.64, 0.28, 1.68], 0x26292e, [0, 0.93, -0.18]);
    box(group, [1.9, 0.14, 0.18], 0x3b3d3e, [0, 0.34, 2.04]);
    box(group, [1.9, 0.14, 0.18], 0x3b3d3e, [0, 0.34, -2.04]);
    for (const wx of [-0.88, 0.88]) {
      for (const wz of [-1.25, 1.25]) {
        const wheel = new THREE.Mesh(wheelGeo, material(0x1f2022));
        wheel.position.set(wx, 0.28, wz);
        wheel.castShadow = true;
        group.add(wheel);
      }
    }
    group.position.set(car.x, 0.04, car.z);
    group.rotation.y = car.yaw;
    parent.add(group);
    build.solids.push({ x: car.x, z: car.z, width: 2.1, depth: 4.3 });
  }
  const scrapColors = [0x615b52, 0x735647, 0x4c5457, 0x6b675b];
  for (let index = 0; index < 4; index += 1) {
    const h = 0.65 + (index % 3) * 0.28;
    const sx = cx + 2.4 + (index % 2) * 1.95;
    const sz = cz + 0.6 + Math.floor(index / 2) * 1.85;
    box(parent, [1.55, h, 1.25], scrapColors[index], [sx, h / 2 + 0.04, sz], index * 0.22, 'rust');
    if (index % 2 === 0) {
      box(
        parent,
        [1.05, 0.42, 0.9],
        scrapColors[(index + 1) % 4],
        [sx + 0.08, h + 0.25, sz],
        -0.35,
        'rust',
      );
    }
  }
  // Cobertizo de chatarra en la esquina norte del recinto, con puerta metálica.
  build.records.push({ x: cx + 6, z: cz + 7, width: 6, depth: 4, height: 3.6, color: 0x6d6a63 });
  box(parent, [6, 3.6, 4], 0x8f887d, [cx + 6, 1.8, cz + 7], 0, 'rust');
  box(parent, [6.2, 0.22, 4.2], 0x6d6a6c, [cx + 6, 3.7, cz + 7], 0, 'roofSlate');
  box(parent, [0.1, 2.35, 2.2], 0x606b6d, [cx + 2.98, 1.18, cz + 7], 0, 'shutter');

  // Pórtico metálico de acceso sosteniendo el rótulo (nunca flotando) y legible por ambas caras.
  for (const gz of [gate.z0, gate.z1]) {
    box(parent, [0.18, 3.15, 0.18], 0x5d6264, [bounds.x0 - 0.06, 1.58, gz], 0, 'metal');
  }
  box(
    parent,
    [0.14, 0.14, gate.z1 - gate.z0 + 0.18],
    0x5d6264,
    [bounds.x0 - 0.06, 3.12, YARD_BLOCK.z],
    0,
    'metal',
  );
  planeAt(parent, {
    x: bounds.x0 - 0.06,
    y: 2.62,
    z: YARD_BLOCK.z,
    yaw: -Math.PI / 2,
    width: 5.8,
    height: 0.88,
    text: definition.name,
    fg: '#f0d29b',
    bg: '#3f504c',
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
  box(parent, [width, height, depth], 0x9c8e82, [x, height / 2, z], 0, 'brickRed');
  for (let tooth = 0; tooth < 5; tooth += 1) {
    box(
      parent,
      [3.6, 1.6, depth - 1.4],
      0x868c90,
      [x - 7.92 + tooth * 3.96, height + 0.8, z],
      0,
      'roofSlate',
    );
  }
  box(parent, [1.8, 22, 1.8], 0x7d7670, [x + 8, 11, z - 5], 0, 'brickBlock');
  // Puerta de carga grande en la fachada sur (hacia la ciudad).
  box(parent, [5.0, 3.2, 0.14], 0x6f7f82, [x, 1.6, z + depth / 2 + 0.07], 0, 'shutter');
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
    const wallSurface: SurfaceKind = random() > 0.5 ? 'brickBlock' : 'concrete';
    build.records.push({ x, z, width, depth, height, color });
    box(parent, [width, height, depth], color, [x, height / 2, z], 0, wallSurface);
    box(parent, [width * 1.02, 0.4, depth * 1.02], 0x9c999c, [x, height + 0.2, z], 0, 'roofSlate');
    // Puerta de carga hacia la ciudad (lado contrario al borde del mapa).
    if (side === 'W') {
      box(parent, [0.14, 3.0, 4.0], 0x6f7f82, [x + width / 2 + 0.07, 1.5, z], 0, 'shutter');
    } else {
      // N mira hacia +Z (la ciudad), S hacia -Z.
      const inward = side === 'N' ? 1 : -1;
      box(
        parent,
        [4.0, 3.0, 0.14],
        0x6f7f82,
        [x, 1.5, z + inward * (depth / 2 + 0.07)],
        0,
        'shutter',
      );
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
    new THREE.MeshStandardMaterial({
      color: activePalette ? 0xd8e2cf : 0x4e6846,
      ...(activePalette ? { map: activePalette.lawn } : {}),
      roughness: 1,
    }),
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
export function buildBusinesses(
  parent: THREE.Group,
  quality: TextureQuality = 'low',
): BusinessBuild {
  // Reinicia la caché local en cada partida: `World.dispose()` libera materiales y texturas del
  // mundo anterior, y reusarlos aquí dejaría mallas sin textura al volver a jugar.
  materials.clear();
  activePalette = createBusinessPalette(quality);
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

  activePalette = null;
  return build;
}
