/**
 * Construcción 3D de los parques urbanos (plazoletas adoquinadas con fuentes circulares
 * rediseñadas y bordillos de granito) y la Plaza del Ayuntamiento con su fuente rectangular.
 */

import * as THREE from 'three';
import { makeCobbleTexture, type TextureQuality } from '../core/procedural-textures';
import { Fountain, RectangularFountain, type AnimatedFountain } from './fountain';
import {
  PARK_PLAZAS,
  PLAZA_Y,
  TOWN_HALL_APPROACH,
  TOWN_HALL_FOUNTAIN,
  TOWN_HALL_PLAZA,
} from './park-layout';
import type { RoundaboutMaterials } from './roundabouts';

const SLAB_THICKNESS = 0.18;

/**
 * Añade al grupo `parent` las plazoletas adoquinadas, bordillos, las cinco fuentes circulares
 * de los parques y la fuente rectangular de la Plaza del Ayuntamiento.
 */
export function buildParksAndTownHallPlaza(
  parent: THREE.Group,
  materials: Pick<RoundaboutMaterials, 'stone' | 'curb'>,
  textureQuality: TextureQuality,
): AnimatedFountain[] {
  const fountains: AnimatedFountain[] = [];

  const parkCobbleTex = makeCobbleTexture(textureQuality, 'hex', 4, 4);
  const parkCobbleMat = new THREE.MeshStandardMaterial({
    color: 0xd8d0c2,
    map: parkCobbleTex,
    roughness: 0.88,
    metalness: 0.04,
  });
  const hallCobbleTex = makeCobbleTexture(textureQuality, 'terracotta', 4, 6);
  const hallCobbleMat = new THREE.MeshStandardMaterial({
    color: 0xddd4c4,
    map: hallCobbleTex,
    roughness: 0.86,
    metalness: 0.05,
  });
  const planterMat = new THREE.MeshStandardMaterial({
    color: 0x3b6e38,
    roughness: 0.94,
  });

  // Cinco parques con plazoleta circular adoquinada, bordillo y fuente neoclásica.
  for (const park of PARK_PLAZAS) {
    const group = new THREE.Group();
    group.name = `park-${park.id}`;
    group.position.set(park.x, 0, park.z);

    // Losa adoquinada cuya cara superior coincide exactamente con `PLAZA_Y`.
    const slab = new THREE.Mesh(
      new THREE.CylinderGeometry(park.radius, park.radius + 0.12, SLAB_THICKNESS, 32),
      parkCobbleMat,
    );
    slab.position.y = PLAZA_Y - SLAB_THICKNESS * 0.5;
    slab.receiveShadow = true;
    group.add(slab);

    // Bordillo perimetral fino de granito.
    const curb = new THREE.Mesh(
      new THREE.RingGeometry(park.radius - 0.16, park.radius + 0.08, 32),
      materials.curb,
    );
    curb.rotation.x = -Math.PI / 2;
    curb.position.y = PLAZA_Y + 0.006;
    curb.receiveShadow = true;
    group.add(curb);

    // Anillo ornamental interior de piedra rodeando la fuente.
    const innerRing = new THREE.Mesh(
      new THREE.RingGeometry(2.15 * park.fountainScale, 2.38 * park.fountainScale, 24),
      materials.curb,
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = PLAZA_Y + 0.008;
    group.add(innerRing);

    parent.add(group);

    // La fuente se añade directamente al grupo con posición mundial para facilitar el culling.
    const fountain = new Fountain(materials.stone, {
      scale: park.fountainScale,
      trim: materials.curb,
    });
    fountain.root.position.set(park.x, PLAZA_Y, park.z);
    parent.add(fountain.root);
    fountains.push(fountain);
  }

  // Plaza del Ayuntamiento: explanada rectangular + pasillo de enlace + bordillo + parterres de esquina.
  const plazaGroup = new THREE.Group();
  plazaGroup.name = 'townhall-plaza';

  const mainSlab = new THREE.Mesh(
    new THREE.BoxGeometry(TOWN_HALL_PLAZA.width, SLAB_THICKNESS, TOWN_HALL_PLAZA.depth),
    hallCobbleMat,
  );
  mainSlab.position.set(TOWN_HALL_PLAZA.x, PLAZA_Y - SLAB_THICKNESS * 0.5, TOWN_HALL_PLAZA.z);
  mainSlab.receiveShadow = true;
  plazaGroup.add(mainSlab);

  const approachSlab = new THREE.Mesh(
    new THREE.BoxGeometry(TOWN_HALL_APPROACH.width, SLAB_THICKNESS, TOWN_HALL_APPROACH.depth),
    hallCobbleMat,
  );
  approachSlab.position.set(
    TOWN_HALL_APPROACH.x,
    PLAZA_Y - SLAB_THICKNESS * 0.5,
    TOWN_HALL_APPROACH.z,
  );
  approachSlab.receiveShadow = true;
  plazaGroup.add(approachSlab);

  // Marco de granito perimetral y pequeño tapiz verde ornamental en las 2 esquinas exteriores.
  const border = 0.22;
  const hw = TOWN_HALL_PLAZA.width * 0.5;
  const hd = TOWN_HALL_PLAZA.depth * 0.5;
  const sideCurbGeo = new THREE.BoxGeometry(border, 0.04, TOWN_HALL_PLAZA.depth + border);
  const endCurbGeo = new THREE.BoxGeometry(TOWN_HALL_PLAZA.width + border, 0.04, border);
  for (const sign of [-1, 1] as const) {
    const sc = new THREE.Mesh(sideCurbGeo, materials.curb);
    sc.position.set(TOWN_HALL_PLAZA.x + sign * hw, PLAZA_Y - 0.005, TOWN_HALL_PLAZA.z);
    sc.receiveShadow = true;
    plazaGroup.add(sc);
  }
  const northCurb = new THREE.Mesh(endCurbGeo, materials.curb);
  northCurb.position.set(TOWN_HALL_PLAZA.x, PLAZA_Y - 0.005, TOWN_HALL_PLAZA.z + hd);
  northCurb.receiveShadow = true;
  plazaGroup.add(northCurb);

  // Dos jardineras rasantes bajas en las esquinas lejanas (no obstaculizan el paso ni los bancos).
  const bedGeo = new THREE.BoxGeometry(1.15, 0.08, 1.15);
  for (const sx of [-1, 1] as const) {
    const bed = new THREE.Mesh(bedGeo, planterMat);
    bed.position.set(
      TOWN_HALL_PLAZA.x + sx * (hw - 0.9),
      PLAZA_Y + 0.02,
      TOWN_HALL_PLAZA.z + hd - 0.9,
    );
    bed.receiveShadow = true;
    plazaGroup.add(bed);
  }
  parent.add(plazaGroup);

  // Fuente rectangular monumental en la Plaza del Ayuntamiento.
  const rectFountain = new RectangularFountain(materials.stone, {
    width: TOWN_HALL_FOUNTAIN.width,
    depth: TOWN_HALL_FOUNTAIN.depth,
    trim: materials.curb,
  });
  rectFountain.root.position.set(TOWN_HALL_FOUNTAIN.x, PLAZA_Y, TOWN_HALL_FOUNTAIN.z);
  parent.add(rectFountain.root);
  fountains.push(rectFountain);

  return fountains;
}
