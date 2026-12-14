import * as THREE from 'three';
import { CIVIC_SITES, lotByKey, LOT_HALF, type BuildingRecord } from './city-plan';

export interface CivicBuildResult {
  records: BuildingRecord[];
  dispose(): void;
}

/** Edificios públicos reconocibles a distancia, con accesorios sencillos y huellas sin invadir parcelas. */
export function buildCivicBuildings(parent: THREE.Group): CivicBuildResult {
  const records: BuildingRecord[] = [];
  const owned: THREE.Object3D[] = [];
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

  for (const site of CIVIC_SITES) {
    const lot = lotByKey(site.lot);
    const width = LOT_HALF * 2 - 0.45;
    const depth = LOT_HALF * 2 - 0.45;
    const { x, z } = lot;
    const height = site.height;
    records.push({ x, z, width, depth, height, color: site.color });
    const facade = new THREE.MeshStandardMaterial({ color: site.color, roughness: 0.88 });
    const roof = new THREE.MeshStandardMaterial({
      color: site.kind === 'church' ? 0x665b4d : 0x77736b,
      roughness: 0.95,
    });
    const trim = new THREE.MeshStandardMaterial({ color: 0xe0d4ba, roughness: 0.76 });
    const detail = new THREE.MeshStandardMaterial({
      color: site.kind === 'hospital' ? 0x9b3535 : site.kind === 'police' ? 0x273f58 : 0x4e493f,
      roughness: 0.78,
    });

    if (site.kind === 'townhall') {
      // Volumen escalonado con torre central: distingue la Casa de la Villa del tejido residencial.
      add(new THREE.BoxGeometry(width * 0.84, height, depth * 0.84), facade, x, height / 2, z);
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
      add(new THREE.BoxGeometry(width, height, depth), facade, x, height / 2, z);
      add(new THREE.BoxGeometry(width * 1.04, 0.45, depth * 1.04), roof, x, height + 0.22, z);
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
      add(
        new THREE.BoxGeometry(1.2, 2.5, 0.12),
        detail,
        x,
        height * 0.72,
        z + depth / 2 + 0.08,
        false,
      );
      add(
        new THREE.BoxGeometry(2.5, 0.75, 0.12),
        detail,
        x,
        height * 0.72,
        z + depth / 2 + 0.08,
        false,
      );
    }
    if (
      site.kind === 'police' ||
      site.kind === 'court' ||
      site.kind === 'townhall' ||
      site.kind === 'social-security'
    ) {
      for (const offset of [-2.65, -0.9, 0.9, 2.65]) {
        add(
          new THREE.CylinderGeometry(0.13, 0.16, 3.15, 8),
          trim,
          x + offset,
          1.58,
          z + depth / 2 + 0.12,
        );
      }
      add(new THREE.BoxGeometry(6.1, 0.35, 0.3), trim, x, 3.25, z + depth / 2 + 0.12);
    }
    if (site.kind === 'cinema') {
      add(
        new THREE.BoxGeometry(width * 0.72, 1.05, 0.18),
        detail,
        x,
        height - 1.1,
        z + depth / 2 + 0.13,
        false,
      );
      for (const offset of [-2.3, 0, 2.3])
        add(
          new THREE.SphereGeometry(0.11, 8, 6),
          trim,
          x + offset,
          height - 1.1,
          z + depth / 2 + 0.24,
          false,
        );
    }

    // Rótulo como placa lisa: evita letras diminutas de textura y se lee como hito desde la calle.
    const plaque = add(
      new THREE.BoxGeometry(Math.min(5.7, width * 0.78), 0.72, 0.12),
      detail,
      x,
      3.9,
      z + depth / 2 + 0.12,
      false,
    );
    plaque.userData.siteLabel = site.title;
  }

  return {
    records,
    dispose(): void {
      for (const object of owned) {
        object.removeFromParent();
        if (object instanceof THREE.Mesh) object.geometry.dispose();
      }
    },
  };
}
