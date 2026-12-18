import * as THREE from 'three';
import {
  makeDirtTexture,
  makeFoliageTexture,
  makeLawnTexture,
  makeStoneTexture,
  type TextureQuality,
} from '../core/procedural-textures';
import { RING, ROUNDABOUTS, type RoundaboutDefinition } from './city-layout';
import { createOrganicCrownGeometry } from './world-geometry';
import { Fountain } from './fountain';

export interface RoundaboutMaterials {
  asphalt: THREE.Material;
  curb: THREE.Material;
  grass: THREE.Material;
  soil: THREE.Material;
  stone: THREE.Material;
  /** Setos y macizos de la isla (la vegetación alta la planta `trees.ts` desde el GLB). */
  foliage: THREE.Material;
  foliageAlt: THREE.Material;
}

/** Materiales compartidos por las cinco rotondas: se crean una vez y no se duplican. */
export function roundaboutMaterials(
  base: {
    asphalt: THREE.Material;
    stone: THREE.Material;
  },
  quality: TextureQuality = 'low',
): RoundaboutMaterials {
  const stone = base.stone.clone() as THREE.MeshStandardMaterial;
  stone.color.setHex(0xffffff);
  stone.map = makeStoneTexture('limestone', 2, 2);
  stone.needsUpdate = true;
  const curb = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: makeStoneTexture('granite', 14, 1),
    roughness: 0.92,
  });
  return {
    asphalt: base.asphalt,
    curb,
    grass: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeLawnTexture(quality, 3, 3),
      roughness: 0.98,
    }),
    soil: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeDirtTexture('soil', 2, 2),
      roughness: 1,
    }),
    stone,
    foliage: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeFoliageTexture(0),
      roughness: 0.96,
    }),
    foliageAlt: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeFoliageTexture(1),
      roughness: 0.95,
    }),
  };
}

/**
 * Construye las cinco rotondas. El anillo queda por encima del asfalto de las calles; la isla
 * central lleva fuente (centro) o parterre ajardinado (esquinas). El árbol de las ajardinadas
 * ya no es un polígono: `trees.ts` planta ahí el modelo GLB con sus niveles de detalle.
 *
 * Devuelve además las fuentes construidas, para que el mundo las anime (agua dinámica y chorrero).
 */
export function buildRoundabouts(
  root: THREE.Group,
  materials: RoundaboutMaterials,
): { groups: THREE.Group[]; fountains: Fountain[] } {
  const groups: THREE.Group[] = [];
  const fountains: Fountain[] = [];
  for (let index = 0; index < ROUNDABOUTS.length; index += 1) {
    const group = buildRoundabout(ROUNDABOUTS[index], materials, fountains, index);
    root.add(group);
    groups.push(group);
  }
  return { groups, fountains };
}

function buildRoundabout(
  definition: RoundaboutDefinition,
  materials: RoundaboutMaterials,
  fountains: Fountain[],
  index: number,
): THREE.Group {
  const group = new THREE.Group();
  group.position.set(definition.x, 0, definition.z);

  // Calzada circular: entre la isla y el bordillo exterior.
  const asphalt = new THREE.Mesh(
    new THREE.RingGeometry(RING.inner, RING.outer, 72, 1),
    materials.asphalt,
  );
  asphalt.rotation.x = -Math.PI / 2;
  asphalt.position.y = 0.09;
  asphalt.receiveShadow = true;
  group.add(asphalt);

  // Faldón exterior desde la cota de la rotonda (0,09) hasta bajo el terreno (-0,12).
  const outerSkirt = new THREE.Mesh(
    new THREE.CylinderGeometry(RING.outer, RING.outer, 0.21, 72, 1, true),
    materials.asphalt,
  );
  outerSkirt.position.y = -0.015;
  outerSkirt.receiveShadow = true;
  group.add(outerSkirt);

  // Solo la isla lleva un bordillo continuo: el exterior cortaría los accesos.
  {
    const radius = RING.inner;
    const curb = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.12, 6, 72), materials.curb);
    curb.rotation.x = Math.PI / 2;
    curb.position.y = 0.1;
    curb.castShadow = true;
    curb.receiveShadow = true;
    group.add(curb);
  }

  // Línea discontinua del carril central (marca de tráfico circular).
  const dashCount = 36;
  const dashes = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.22, 0.02, 1.1),
    new THREE.MeshStandardMaterial({ color: 0xd8cda9, roughness: 0.9 }),
    dashCount,
  );
  const dummy = new THREE.Object3D();
  for (let index = 0; index < dashCount; index += 1) {
    const angle = (index / dashCount) * Math.PI * 2;
    dummy.position.set(
      Math.cos(angle) * (RING.lane + 0.9),
      0.105,
      Math.sin(angle) * (RING.lane + 0.9),
    );
    dummy.rotation.set(0, -angle, 0);
    dummy.updateMatrix();
    dashes.setMatrixAt(index, dummy.matrix);
  }
  dashes.receiveShadow = true;
  group.add(dashes);

  // Isla central.
  const island = new THREE.Mesh(
    new THREE.CylinderGeometry(RING.inner - 0.05, RING.inner - 0.05, 0.16, 48),
    materials.grass,
  );
  island.position.y = 0.08;
  island.receiveShadow = true;
  group.add(island);

  if (definition.kind === 'fountain') {
    const fountain = new Fountain(materials.stone, { trim: materials.curb });
    fountain.root.position.y = 0.16;
    group.add(fountain.root);
    fountains.push(fountain);
  } else {
    buildParterre(group, materials, index);
  }
  return group;
}

function buildParterre(
  group: THREE.Group,
  materials: RoundaboutMaterials,
  roundaboutIndex: number,
): void {
  // Alcorque de tierra y macizo de setos bajos alrededor del árbol central. Los setos son una
  // sola malla instanciada (11 copias) y la copa no llega a la calzada.
  const bed = new THREE.Mesh(new THREE.CylinderGeometry(2.05, 2.15, 0.12, 28), materials.soil);
  bed.position.y = 0.15;
  bed.receiveShadow = true;
  group.add(bed);

  const shrubs = new THREE.InstancedMesh(
    createOrganicCrownGeometry(),
    roundaboutIndex % 2 === 0 ? materials.foliage : materials.foliageAlt,
    11,
  );
  const dummy = new THREE.Object3D();
  for (let index = 0; index < 11; index += 1) {
    // Anillo de setos con una copia extra descentrada: el conjunto no se ve clonado.
    const angle = (index / 11) * Math.PI * 2;
    const radius = index === 10 ? 1.15 : 2.55;
    dummy.position.set(Math.cos(angle) * radius, 0.34, Math.sin(angle) * radius);
    dummy.scale.set(0.6 + (index % 3) * 0.08, 0.42 + (index % 2) * 0.06, 0.6 + (index % 3) * 0.08);
    dummy.rotation.set(0, angle * 1.7, 0);
    dummy.updateMatrix();
    shrubs.setMatrixAt(index, dummy.matrix);
  }
  shrubs.instanceMatrix.needsUpdate = true;
  shrubs.castShadow = true;
  shrubs.receiveShadow = true;
  shrubs.frustumCulled = true;
  group.add(shrubs);
}
