import * as THREE from 'three';
import {
  makeBrickWallTexture,
  makeCobbleTexture,
  makeRoofTexture,
  makeSignTexture,
  makeStoneTexture,
  makeWoodDoorTexture,
  type TextureQuality,
} from '../core/procedural-textures';
import { CIVIC_SITES, lotByKey, LOT_HALF, type BuildingRecord } from './city-plan';

export interface CivicBuildResult {
  records: BuildingRecord[];
  dispose(): void;
}

/** Edificios públicos reconocibles a distancia, con pórtico, puerta, ventanas y rótulo legible. */
export function buildCivicBuildings(
  parent: THREE.Group,
  quality: TextureQuality = 'low',
): CivicBuildResult {
  const records: BuildingRecord[] = [];
  const owned: THREE.Object3D[] = [];
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  const trackMaterial = <T extends THREE.Material>(material: T): T => {
    materials.add(material);
    return material;
  };
  const trackTexture = <T extends THREE.Texture>(texture: T): T => {
    textures.add(texture);
    return texture;
  };
  const add = (
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true,
  ): THREE.Mesh => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    parent.add(mesh);
    owned.push(mesh);
    return mesh;
  };

  const doorMap = trackTexture(makeWoodDoorTexture(quality));
  const graniteMap = trackTexture(makeStoneTexture('granite', 3, 1));
  const limestoneMap = trackTexture(makeStoneTexture('limestone', 2, 2));
  const sandstoneMap = trackTexture(makeStoneTexture('sandstone', 2, 2));
  const brickMap = trackTexture(makeBrickWallTexture(quality, 'ochre', 2, 2));
  const slateRoofMap = trackTexture(makeRoofTexture(quality, 2));
  const tileRoofMap = trackTexture(makeRoofTexture(quality, 0));
  const plazaCobbleMap = trackTexture(makeCobbleTexture(quality, 'gray', 5, 5));

  const doorMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xb08b6a, map: doorMap, roughness: 0.72 }),
  );
  const frameMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0x3b3e42, map: graniteMap, roughness: 0.65 }),
  );
  const glassMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({
      color: 0x2b4554,
      roughness: 0.22,
      metalness: 0.35,
    }),
  );
  const stepMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xe6e0d4, map: graniteMap, roughness: 0.88 }),
  );
  const plazaMaterial = trackMaterial(
    new THREE.MeshStandardMaterial({ color: 0xe4dfd5, map: plazaCobbleMap, roughness: 0.94 }),
  );

  for (const site of CIVIC_SITES) {
    const lot = lotByKey(site.lot);
    const width = LOT_HALF * 2 - 0.45;
    const depth = LOT_HALF * 2 - 0.45;
    const { x, z } = lot;
    const height = site.height;
    const bodyWidth = site.kind === 'townhall' ? width * 0.84 : width;
    const bodyDepth = site.kind === 'townhall' ? depth * 0.84 : depth;
    const frontZ = z + bodyDepth / 2;
    records.push({ x, z, width, depth, height, color: site.color });

    const detailHex =
      site.kind === 'hospital' ? 0x9b3535 : site.kind === 'police' ? 0x273f58 : 0x4e493f;
    const facadeMap =
      site.kind === 'church' ? sandstoneMap : site.kind === 'townhall' ? limestoneMap : brickMap;
    const facadeColor = new THREE.Color(site.color).lerp(new THREE.Color(0xffffff), 0.32);
    const facade = trackMaterial(
      new THREE.MeshStandardMaterial({ color: facadeColor, map: facadeMap, roughness: 0.88 }),
    );
    const roof = trackMaterial(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: site.kind === 'church' ? tileRoofMap : slateRoofMap,
        roughness: 0.95,
      }),
    );
    const trim = trackMaterial(
      new THREE.MeshStandardMaterial({ color: 0xf0e6d0, map: graniteMap, roughness: 0.78 }),
    );
    const detail = trackMaterial(
      new THREE.MeshStandardMaterial({ color: detailHex, roughness: 0.78 }),
    );

    // Atrio adoquinado en torno a la Casa de la Villa.
    if (site.kind === 'townhall') {
      add(new THREE.BoxGeometry(width + 0.5, 0.08, depth + 0.5), plazaMaterial, x, 0.04, z, false);
    }

    if (site.kind === 'townhall') {
      // Volumen escalonado con torre central: distingue la Casa de la Villa del tejido residencial.
      add(new THREE.BoxGeometry(bodyWidth, height, bodyDepth), facade, x, height / 2, z);
      add(new THREE.BoxGeometry(width, 0.55, depth), roof, x, height + 0.27, z);
      add(
        new THREE.BoxGeometry(width * 0.48, height * 0.48, depth * 0.48),
        facade,
        x,
        height + height * 0.24,
        z,
      );
      add(
        new THREE.ConeGeometry(width * 0.34, 2.8, 4),
        roof,
        x,
        height + height * 0.48 + 1.4,
        z,
      ).rotation.y = Math.PI / 4;
      add(new THREE.BoxGeometry(0.14, 1.1, 0.14), trim, x, height + height * 0.48 + 3.25, z);
    } else {
      add(new THREE.BoxGeometry(bodyWidth, height, bodyDepth), facade, x, height / 2, z);
      add(new THREE.BoxGeometry(width * 1.04, 0.45, depth * 1.04), roof, x, height + 0.22, z);
    }

    // Zócalo perimetral y escalinata de entrada.
    add(new THREE.BoxGeometry(bodyWidth + 0.18, 0.48, bodyDepth + 0.18), stepMaterial, x, 0.24, z);
    add(new THREE.BoxGeometry(4.4, 0.16, 0.9), stepMaterial, x, 0.08, frontZ + 0.45, false);
    add(new THREE.BoxGeometry(3.5, 0.16, 0.55), stepMaterial, x, 0.24, frontZ + 0.27, false);

    // Puerta doble principal con marco y montante acristalado.
    add(new THREE.BoxGeometry(2.1, 2.55, 0.14), frameMaterial, x, 1.58, frontZ + 0.05, false);
    add(new THREE.BoxGeometry(0.84, 2.0, 0.08), doorMaterial, x - 0.46, 1.32, frontZ + 0.09, false);
    add(new THREE.BoxGeometry(0.84, 2.0, 0.08), doorMaterial, x + 0.46, 1.32, frontZ + 0.09, false);
    add(new THREE.BoxGeometry(1.76, 0.36, 0.08), glassMaterial, x, 2.56, frontZ + 0.09, false);

    // Ventanas simétricas en planta baja (flanqueando la puerta) y pisos superiores.
    const addWindow = (wx: number, wy: number, wz: number, rotY = 0): void => {
      const group = new THREE.Group();
      group.position.set(wx, wy, wz);
      group.rotation.y = rotY;
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.05, 1.38, 0.04), glassMaterial);
      const top = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.1, 0.12), trim);
      top.position.set(0, 0.72, 0.03);
      const sill = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.1, 0.2), trim);
      sill.position.set(0, -0.73, 0.07);
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.38, 0.06), trim);
      mullion.position.set(0, 0, 0.02);
      const left = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 0.08), trim);
      left.position.set(-0.56, 0, 0.02);
      const right = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.4, 0.08), trim);
      right.position.set(0.56, 0, 0.02);
      for (const part of [pane, top, sill, mullion, left, right]) {
        part.receiveShadow = true;
        group.add(part);
      }
      parent.add(group);
      owned.push(group);
    };

    const flankX = Math.min(2.6, bodyWidth * 0.34);
    for (const side of [-1, 1]) {
      addWindow(x + side * flankX, 1.85, frontZ + 0.02);
    }
    const upperCols = bodyWidth >= 8.2 ? [-2.7, 0, 2.7] : [-1.85, 0, 1.85];
    const maxWindowY = site.kind === 'cinema' ? height - 2.3 : height - 1.3;
    for (let floorY = 5.45; floorY <= maxWindowY; floorY += 2.6) {
      for (const colX of upperCols) {
        if (
          site.kind === 'hospital' &&
          Math.abs(colX) < 1 &&
          Math.abs(floorY - height * 0.72) < 1.5
        )
          continue;
        addWindow(x + colX, floorY, frontZ + 0.02);
      }
      for (const side of [-1, 1]) {
        for (const colZ of [-2.1, 2.1]) {
          addWindow(
            x + side * (bodyWidth / 2 + 0.02),
            floorY,
            z + colZ,
            side > 0 ? Math.PI / 2 : -Math.PI / 2,
          );
        }
      }
    }

    if (site.kind === 'church') {
      add(
        new THREE.BoxGeometry(2.15, 5.1, 2.15),
        facade,
        x - width * 0.27,
        height + 2.55,
        z - depth * 0.25,
      );
      add(
        new THREE.ConeGeometry(1.55, 2.2, 4),
        roof,
        x - width * 0.27,
        height + 6.2,
        z - depth * 0.25,
      ).rotation.y = Math.PI / 4;
      add(
        new THREE.BoxGeometry(0.12, 1.6, 0.12),
        trim,
        x - width * 0.27,
        height + 8.1,
        z - depth * 0.25,
      );
      add(
        new THREE.BoxGeometry(0.8, 0.12, 0.12),
        trim,
        x - width * 0.27,
        height + 8.35,
        z - depth * 0.25,
      );
    }
    if (site.kind === 'hospital') {
      add(new THREE.BoxGeometry(1.2, 2.5, 0.14), detail, x, height * 0.72, frontZ + 0.09, false);
      add(new THREE.BoxGeometry(2.5, 0.75, 0.14), detail, x, height * 0.72, frontZ + 0.09, false);
    }
    if (
      site.kind === 'police' ||
      site.kind === 'court' ||
      site.kind === 'townhall' ||
      site.kind === 'social-security'
    ) {
      for (const offset of [-3.1, -1.35, 1.35, 3.1]) {
        if (Math.abs(offset) > bodyWidth * 0.44) continue;
        add(
          new THREE.CylinderGeometry(0.14, 0.17, 3.15, 10),
          trim,
          x + offset,
          1.58,
          frontZ + 0.34,
        );
      }
      add(
        new THREE.BoxGeometry(Math.min(6.7, bodyWidth * 0.88), 0.36, 0.62),
        trim,
        x,
        3.25,
        frontZ + 0.28,
      );
    }
    if (site.kind === 'cinema') {
      add(
        new THREE.BoxGeometry(width * 0.72, 1.05, 0.18),
        detail,
        x,
        height - 1.1,
        frontZ + 0.13,
        false,
      );
      for (const offset of [-2.3, 0, 2.3])
        add(
          new THREE.SphereGeometry(0.11, 8, 6),
          trim,
          x + offset,
          height - 1.1,
          frontZ + 0.24,
          false,
        );
    }

    // Rótulo institucional legible con marco y textura frontal (sin espejar).
    const plaqueWidth = Math.min(5.9, bodyWidth * 0.82);
    const plaqueHeight = 0.78;
    const plaque = add(
      new THREE.BoxGeometry(plaqueWidth, plaqueHeight, 0.12),
      detail,
      x,
      3.92,
      frontZ + 0.12,
      false,
    );
    plaque.userData.siteLabel = site.title;
    const bgHex = `#${detailHex.toString(16).padStart(6, '0')}`;
    const signTexture = makeSignTexture(site.title, '#f5eedc', bgHex);
    textures.add(signTexture);
    const signMaterial = trackMaterial(
      new THREE.MeshBasicMaterial({ map: signTexture, side: THREE.FrontSide }),
    );
    const signFace = add(
      new THREE.PlaneGeometry(plaqueWidth - 0.08, plaqueHeight - 0.08),
      signMaterial,
      x,
      3.92,
      frontZ + 0.19,
      false,
    );
    signFace.castShadow = false;
  }

  return {
    records,
    dispose(): void {
      for (const object of owned) {
        object.removeFromParent();
        object.traverse((child) => {
          if (child instanceof THREE.Mesh) child.geometry.dispose();
        });
      }
      textures.forEach((texture) => texture.dispose());
      materials.forEach((material) => material.dispose());
    },
  };
}
