import * as THREE from 'three';
import {
  makeFoliageTexture,
  makeGroundTexture,
  makeStoneTexture,
  makeWaterTexture,
} from '../core/procedural-textures';
import { RING, ROUNDABOUTS, type RoundaboutDefinition } from './city-layout';
import { createOrganicCrownGeometry } from './world-geometry';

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
 */
export function buildRoundabouts(root: THREE.Group, materials: RoundaboutMaterials): THREE.Group[] {
  const groups: THREE.Group[] = [];
  for (const definition of ROUNDABOUTS) {
    const group = buildRoundabout(definition, materials);
    root.add(group);
    groups.push(group);
  }
  return groups;
}

function buildRoundabout(
  definition: RoundaboutDefinition,
  materials: RoundaboutMaterials,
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

  // Bordillos interior y exterior (toros tumbados de sección pequeña).
  for (const radius of [RING.inner, RING.outer]) {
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
    buildFountain(group, materials);
  } else {
    buildParterre(group, materials);
  }
  return group;
}

function buildFountain(group: THREE.Group, materials: RoundaboutMaterials): void {
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.9, 0.5, 24), materials.stone);
  basin.position.y = 0.25;
  basin.castShadow = true;
  basin.receiveShadow = true;
  group.add(basin);

  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.72, 0.1, 8, 32), materials.stone);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.52;
  group.add(rim);

  const water = new THREE.Mesh(
    new THREE.CylinderGeometry(1.55, 1.55, 0.05, 32),
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      map: makeWaterTexture(),
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.65,
      transparent: false,
      opacity: 1,
    }),
  );
  water.position.y = 0.44;
  group.add(water);

  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.32, 1.4, 16), materials.stone);
  column.position.y = 1.2;
  column.castShadow = true;
  group.add(column);

  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.3, 0.22, 24), materials.stone);
  bowl.position.y = 2.0;
  bowl.castShadow = true;
  group.add(bowl);

  // Chorro: esfera de agua sobre el cuenco.
  const jet = new THREE.Mesh(
    new THREE.SphereGeometry(0.22, 12, 10),
    new THREE.MeshPhysicalMaterial({ color: 0xbfe6ea, roughness: 0.05, transmission: 0.2 }),
  );
  jet.position.y = 2.3;
  group.add(jet);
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
