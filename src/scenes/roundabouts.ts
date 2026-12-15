import * as THREE from 'three';
import {
  makeFoliageTexture,
  makeGroundTexture,
  makeStoneTexture,
} from '../core/procedural-textures';
import { RING, ROUNDABOUTS, type RoundaboutDefinition } from './city-layout';
import { createOrganicCrownGeometry } from './world-geometry';
import { Fountain } from './fountain';

export interface RoundaboutMaterials {
  asphalt: THREE.Material;
  curb: THREE.Material;
  grass: THREE.Material;
  stone: THREE.Material;
  /** Setos y macizos de la isla (la vegetación alta la planta `trees.ts` desde el GLB). */
  foliage: THREE.Material;
}

/** Materiales compartidos por las cinco rotondas: se crean una vez y no se duplican. */
export function roundaboutMaterials(base: {
  asphalt: THREE.Material;
  stone: THREE.Material;
}): RoundaboutMaterials {
  const stone = base.stone.clone() as THREE.MeshStandardMaterial;
  stone.map = makeStoneTexture();
  stone.needsUpdate = true;
  return {
    asphalt: base.asphalt,
    curb: stone,
    grass: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeGroundTexture('low'),
      roughness: 0.98,
    }),
    stone,
    foliage: new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: makeFoliageTexture(),
      roughness: 0.96,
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
  for (const definition of ROUNDABOUTS) {
    const group = buildRoundabout(definition, materials, fountains);
    root.add(group);
    groups.push(group);
  }
  return { groups, fountains };
}

function buildRoundabout(
  definition: RoundaboutDefinition,
  materials: RoundaboutMaterials,
  fountains: Fountain[],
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
    const fountain = new Fountain(materials.stone);
    group.add(fountain.root);
    fountains.push(fountain);
  } else {
    buildParterre(group, materials);
  }
  return group;
}

function buildParterre(group: THREE.Group, materials: RoundaboutMaterials): void {
  // Alcorque de tierra y macizo de setos bajos alrededor del árbol central. Los setos son una
  // sola malla instanciada (11 copias) y la copa no llega a la calzada.
  const bed = new THREE.Mesh(
    new THREE.CylinderGeometry(2.05, 2.15, 0.12, 28),
    new THREE.MeshStandardMaterial({ color: 0x4a3b2d, roughness: 1 }),
  );
  bed.position.y = 0.15;
  bed.receiveShadow = true;
  group.add(bed);

  const shrubs = new THREE.InstancedMesh(createOrganicCrownGeometry(), materials.foliage, 11);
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
