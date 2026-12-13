import * as THREE from 'three';

/** Cuatro parkings vecinales de cuatro plazas: quedan siempre 2–3 plazas vacías por recinto. */
export const PARKING_LOTS = [
  { x: -88, z: 84, yaw: 0 },
  { x: 88, z: 84, yaw: 0 },
  { x: -88, z: -84, yaw: 0 },
  { x: 88, z: -84, yaw: 0 },
] as const;
export const PARKING_SPOTS = PARKING_LOTS.flatMap((lot) =>
  [-4.5, -1.5, 1.5, 4.5].map((offset) => ({
    x: lot.x + offset,
    z: lot.z,
    yaw: lot.yaw,
  })),
);

export function buildParkingLots(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'neighborhood-parking-lots';
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x4a4b49, roughness: 0.97 });
  const marking = new THREE.MeshStandardMaterial({ color: 0xe0d6b9, roughness: 0.9 });
  const curb = new THREE.MeshStandardMaterial({ color: 0x8b877d, roughness: 1 });
  for (const lot of PARKING_LOTS) {
    const pad = new THREE.Mesh(new THREE.BoxGeometry(15, 0.12, 9), asphalt);
    pad.position.set(lot.x, 0.02, lot.z);
    pad.receiveShadow = true;
    group.add(pad);
    const border = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(15, 0.13, 9)),
      new THREE.LineBasicMaterial({ color: 0x8b877d }),
    );
    border.position.set(lot.x, 0.09, lot.z);
    group.add(border);
    for (let slot = 0; slot < 4; slot += 1) {
      const x = lot.x - 6 + slot * 4;
      for (const zOffset of [-3.15, 3.15]) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.018, 2.7), marking);
        stripe.position.set(x, 0.09, lot.z + zOffset);
        group.add(stripe);
      }
      const stop = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.018, 0.07), marking);
      stop.position.set(x + 1.5, 0.09, lot.z);
      group.add(stop);
    }
    // Bordillo bajo y rebajado visualmente en el acceso central.
    for (const side of [-1, 1]) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(15, 0.16, 0.18), curb);
      edge.position.set(lot.x, 0.08, lot.z + side * 4.5);
      group.add(edge);
    }
  }
  return group;
}
