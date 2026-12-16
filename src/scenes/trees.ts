/**
 * Vegetación de la ciudad con los assets de `src/assets/decorativos/trees`.
 *
 * El modelo `tree.glb` se genera con `scripts/build-tree-glb.py` a partir de `SM_HP_Tree.FBX`
 * (árbol de Unreal, en centímetros y Z-arriba) y contiene tres niveles de detalle:
 *
 *  - `tree_lod0`: 9 265 triángulos (todas las tarjetas de hoja).
 *  - `tree_lod1`: 6 985 triángulos (~62 % del follaje).
 *  - `tree_lod2`: 3 460 triángulos (~30 % del follaje, conservando la silueta).
 *
 * Cada nivel trae dos primitivas (corteza y copa) con sus materiales. Las texturas van
 * embebidas en el GLB —hoja recortada con alfa, corteza y su mapa de normales— y se comparten
 * entre todas las copias: un árbol instanciado solo añade una matriz de 4×4.
 *
 * Las copias se agrupan en celdas de `CLUSTER_SIZE` metros para que el descarte por frustum y
 * el nivel de detalle se resuelvan por zona: solo se dibuja el nivel que toca según la
 * distancia de la cámara, con dos llamadas de dibujo por celda y nivel.
 */

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { isMobileDevice } from '../core/quality';
// `?url` deja que Vite empaquete el GLB y devuelva su ruta final (con hash) en producción.
import treeModelUrl from '../assets/decorativos/trees/tree.glb?url';

/** Altura del árbol en metros (coincide con el bounding box del GLB). */
export const MODEL_HEIGHT = 27.46;

/** Lado de la celda de agrupación para descarte y LOD (metros). */
const CLUSTER_SIZE = 62;
/** Distancias (m) a las que cada nivel deja paso al siguiente (escritorio y móvil). */
const LOD_DISTANCES_DESKTOP = [70, 130] as const;
const LOD_DISTANCES_MOBILE = [42, 85] as const;

export interface TreeSpot {
  x: number;
  z: number;
  /** Escala vertical respecto al modelo original. */
  scale: number;
  /** Giro alrededor de Y para variar la silueta entre copias. */
  yaw: number;
  /** Tinte multiplicativo de la copa. */
  tint: THREE.ColorRepresentation;
  /** Semilla 0..1 para variar el giro interno de la copa y el muestreo de la textura. */
  seed: number;
}

/** Una primitiva del GLB: geometría compartida + material (corteza o copa). */
interface LevelPart {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  castShadow: boolean;
}

export interface TreeTemplate {
  /** Niveles de detalle, de más a menos detalle. */
  levels: LevelPart[][];
  /** Radio de la copa en metros con escala 1. */
  crownRadius: number;
  /** Radio del tronco en metros con escala 1. */
  trunkRadius: number;
}

export interface PlantedTrees {
  root: THREE.Group;
  count: number;
  clusters: number;
  /** Ajusta el nivel de detalle y la visibilidad de cada celda según la cámara. */
  update(cameraPosition: THREE.Vector3, maxDistance?: number): void;
  dispose(): void;
}

/**
 * Carga la plantilla y prepara los materiales: la copa usa `alphaTest` (recorte de las hojas)
 * en vez de transparencia, así se dibuja sin ordenación y proyecta sombra correcta.
 */
export function loadTreeTemplate(url = treeModelUrl): Promise<TreeTemplate> {
  return new Promise<TreeTemplate>((resolve, reject) => {
    new GLTFLoader().load(
      url,
      (gltf) => {
        gltf.scene.updateMatrixWorld(true);
        const levels: LevelPart[][] = [];
        for (const levelName of ['tree_lod0', 'tree_lod1', 'tree_lod2']) {
          const node = gltf.scene.getObjectByName(levelName);
          if (!node) continue;
          const parts: LevelPart[] = [];
          node.traverse((child) => {
            if (!(child instanceof THREE.Mesh)) return;
            const material = child.material as THREE.MeshStandardMaterial;
            const isLeaf = /leaf/i.test(material.name ?? '');
            const copy = material.clone();
            copy.side = THREE.DoubleSide;
            if (isLeaf) {
              copy.alphaTest = 0.4;
              copy.transparent = false;
              copy.depthWrite = true;
              copy.roughness = 0.72;
              copy.metalness = 0;
            } else {
              copy.roughness = 0.9;
              copy.metalness = 0;
            }
            parts.push({
              geometry: child.geometry,
              material: copy,
              castShadow: true,
            });
          });
          if (parts.length) levels.push(parts);
        }
        if (!levels.length) {
          reject(new Error('tree.glb no contiene niveles de detalle utilizables'));
          return;
        }

        const trunkPart = levels[0].find((part) => !/leaf/i.test(part.material.name ?? ''));
        const crownPart = levels[0].find((part) => /leaf/i.test(part.material.name ?? ''));
        crownPart?.geometry.computeBoundingBox();
        const crownBox = crownPart?.geometry.boundingBox;
        const crownRadius = crownBox
          ? Math.max(crownBox.max.x, -crownBox.min.x, crownBox.max.z, -crownBox.min.z)
          : 9;
        trunkPart?.geometry.computeBoundingBox();
        const trunkBox = trunkPart?.geometry.boundingBox;
        // Radio aproximado del tronco a la altura de la cintura del jugador.
        const trunkRadius = trunkBox ? Math.max(trunkBox.max.x, -trunkBox.min.x) * 0.45 : 1.2;

        resolve({ levels, crownRadius, trunkRadius });
      },
      undefined,
      (error) => reject(error),
    );
  });
}

interface Cluster {
  center: THREE.Vector3;
  layers: Array<{ level: number; meshes: THREE.InstancedMesh[] }>;
}

/**
 * Instancia los árboles: agrupa las posiciones en celdas y crea, por celda, un
 * `InstancedMesh` por primitiva y nivel de detalle compartiendo geometría y texturas.
 */
export function plantTrees(
  parent: THREE.Object3D,
  template: TreeTemplate,
  spots: TreeSpot[],
): PlantedTrees {
  const root = new THREE.Group();
  root.name = 'trees';
  parent.add(root);

  // --- agrupación por celdas -------------------------------------------------
  const buckets = new Map<string, TreeSpot[]>();
  for (const spot of spots) {
    const key = `${Math.floor(spot.x / CLUSTER_SIZE)}:${Math.floor(spot.z / CLUSTER_SIZE)}`;
    const list = buckets.get(key) ?? [];
    list.push(spot);
    buckets.set(key, list);
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const clusters: Cluster[] = [];

  for (const group of buckets.values()) {
    const center = new THREE.Vector3();
    for (const spot of group) {
      center.x += spot.x;
      center.z += spot.z;
    }
    center.divideScalar(group.length);

    const layers: Cluster['layers'] = [];
    template.levels.forEach((parts, levelIndex) => {
      const meshes: THREE.InstancedMesh[] = [];
      for (const part of parts) {
        const isLeaf = /leaf/i.test(part.material.name ?? '');
        const material = part.material.clone();
        applyInstanceShader(material, isLeaf);

        // Se clona la geometría (comparte buffers GPU de posición/UV/normal) para no mezclar
        // `aSeed`/`aTint` entre celdas ni liberar la plantilla dos veces en `dispose()`.
        const geometry = part.geometry.clone();
        const mesh = new THREE.InstancedMesh(geometry, material, group.length);
        mesh.name = `trees-lod${levelIndex}-${isLeaf ? 'leaf' : 'trunk'}-${clusters.length}`;
        mesh.userData.level = levelIndex;
        mesh.castShadow = levelIndex === 0;
        mesh.receiveShadow = true;
        mesh.frustumCulled = true;
        mesh.visible = levelIndex === 0;

        const seeds = new Float32Array(group.length);
        const tints = new Float32Array(group.length * 3);
        group.forEach((spot, index) => {
          seeds[index] = spot.seed;
          tint.set(spot.tint);
          tints[index * 3] = tint.r;
          tints[index * 3 + 1] = tint.g;
          tints[index * 3 + 2] = tint.b;
          dummy.position.set(spot.x, 0, spot.z);
          dummy.rotation.set(0, spot.yaw, 0);
          // El tronco se afina un poco para que la base no parezca un tocón.
          dummy.scale.set(spot.scale * 0.95, spot.scale, spot.scale * 0.95);
          dummy.updateMatrix();
          mesh.setMatrixAt(index, dummy.matrix);
        });
        mesh.geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
        mesh.geometry.setAttribute('aTint', new THREE.InstancedBufferAttribute(tints, 3));
        mesh.instanceMatrix.needsUpdate = true;
        mesh.computeBoundingSphere();
        root.add(mesh);
        meshes.push(mesh);
      }
      layers.push({ level: levelIndex, meshes });
    });
    clusters.push({ center, layers });
  }

  const lodDistances = isMobileDevice() ? LOD_DISTANCES_MOBILE : LOD_DISTANCES_DESKTOP;

  return {
    root,
    count: spots.length,
    clusters: clusters.length,
    update(cameraPosition: THREE.Vector3, maxDistance = Infinity) {
      const cullDistance = maxDistance + CLUSTER_SIZE * 0.6;
      for (const cluster of clusters) {
        const distance = cameraPosition.distanceTo(cluster.center);
        const inRange = distance <= cullDistance;
        // Nivel elegido: primer umbral que la distancia no supera (el último si está lejos).
        let level = 0;
        if (inRange) {
          while (level < lodDistances.length && distance > lodDistances[level]) level += 1;
        }
        for (const layer of cluster.layers) {
          const visible = inRange && layer.level === level;
          for (const mesh of layer.meshes) {
            if (mesh.visible !== visible) mesh.visible = visible;
            const shadows = visible && level === 0;
            if (mesh.castShadow !== shadows) mesh.castShadow = shadows;
          }
        }
      }
    },
    dispose() {
      for (const cluster of clusters) {
        for (const layer of cluster.layers) {
          for (const mesh of layer.meshes) {
            // El clon comparte los buffers con la plantilla: solo se libera el clon.
            mesh.geometry.dispose();
            mesh.dispose();
            (mesh.material as THREE.Material).dispose();
          }
        }
      }
      for (const level of template.levels) {
        for (const part of level) {
          part.geometry.dispose();
          part.material.dispose();
        }
      }
      root.removeFromParent();
    },
  };
}

/**
 * Inyecta los atributos por instancia: tinte de la copa y giro interno de 0/90/180/270°.
 * Cada copia gira sus hojas para que el atlas no muestre la misma silueta repetida.
 */
function applyInstanceShader(material: THREE.Material, isLeaf: boolean): void {
  const standard = material as THREE.MeshStandardMaterial;
  standard.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aSeed;\nattribute vec3 aTint;\nvarying vec3 vTreeTint;',
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTreeTint = aTint;
        #ifdef TREE_LEAF
          float spin = floor(aSeed * 4.0) * 1.57079632679;
          float spinSin = sin(spin);
          float spinCos = cos(spin);
          transformed.xz = mat2(spinCos, spinSin, -spinSin, spinCos) * transformed.xz;
        #endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTreeTint;')
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        #ifdef TREE_LEAF
          diffuseColor.rgb *= vTreeTint;
        #endif`,
      );
  };
  standard.defines = { ...(standard.defines ?? {}) };
  if (isLeaf) standard.defines.TREE_LEAF = '';
  standard.customProgramCacheKey = () => (isLeaf ? 'tree-leaf-instanced' : 'tree-trunk-instanced');
}

/** Radio de colisión del tronco (m) para un árbol con la escala indicada. */
export function treeTrunkRadius(spot: TreeSpot, template: TreeTemplate): number {
  return Math.max(0.32, template.trunkRadius * spot.scale * 0.95);
}

/** Separación horizontal mínima entre dos copias (m). */
export const TREE_MIN_GAP = 2.6;
