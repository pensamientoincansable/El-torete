import * as THREE from 'three';
import { RING, ROUNDABOUTS, type RoundaboutDefinition } from './city-layout';
import { createOrganicCrownGeometry } from './world-geometry';

export interface RoundaboutMaterials {
  asphalt: THREE.Material;
  curb: THREE.Material;
  grass: THREE.Material;
  stone: THREE.Material;
  trunk: THREE.Material;
  foliage: THREE.Material;
}

/**
 * Construye las cinco rotondas. El anillo queda por encima del asfalto de las calles;
 * la isla central lleva fuente (centro) o jardinera con árbol (esquinas).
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
    buildPlanter(group, materials);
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
      color: 0x3f8e96,
      roughness: 0.08,
      metalness: 0.1,
      clearcoat: 1,
      transparent: true,
      opacity: 0.9,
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

function buildPlanter(group: THREE.Group, materials: RoundaboutMaterials): void {
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 2.2, 10), materials.trunk);
  trunk.position.y = 1.2;
  trunk.castShadow = true;
  group.add(trunk);
  const crown = new THREE.Mesh(createOrganicCrownGeometry(), materials.foliage);
  crown.scale.set(2.3, 2.5, 2.3);
  crown.position.y = 3.4;
  crown.castShadow = true;
  crown.receiveShadow = true;
  group.add(crown);
  // Arbustos bajos alrededor del tronco.
  const shrubs = new THREE.InstancedMesh(createOrganicCrownGeometry(), materials.foliage, 10);
  const dummy = new THREE.Object3D();
  for (let index = 0; index < 10; index += 1) {
    const angle = (index / 10) * Math.PI * 2;
    dummy.position.set(Math.cos(angle) * 2.4, 0.35, Math.sin(angle) * 2.4);
    dummy.scale.setScalar(0.55 + (index % 3) * 0.1);
    dummy.updateMatrix();
    shrubs.setMatrixAt(index, dummy.matrix);
  }
  shrubs.castShadow = true;
  group.add(shrubs);
}
