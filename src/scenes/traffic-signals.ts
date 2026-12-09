import * as THREE from 'three';
import {
  CLEAR_SECONDS,
  GREEN_SECONDS,
  LANE_OFFSET,
  PEDESTRIAN_WAIT_SECONDS,
  ROAD_HALF,
  STOP_LINE,
  SIGNAL_INTERSECTIONS,
  type Axis,
  type SignalPhase,
} from './city-layout';

/**
 * Estados de un cruce: 20 s verde para un eje, 3 s de rojo de despeje y luego el otro eje.
 * Si un peatón espera junto al paso de cebra durante 3 s con el eje en verde, el semáforo
 * pasa a rojo durante 3 s para que pueda cruzar.
 */
type CrossState = 'X_GREEN' | 'X_CLEAR' | 'Z_GREEN' | 'Z_CLEAR';

interface Controller {
  x: number;
  z: number;
  state: CrossState;
  timer: number;
  /** Segundos que lleva un peatón esperando para cruzar cada eje (0 si nadie espera). */
  waiting: Record<Axis, number>;
  /** Marca por fotograma: hay peatones pidiendo cruzar este eje. */
  requested: Record<Axis, boolean>;
}

const DURATION: Record<CrossState, number> = {
  X_GREEN: GREEN_SECONDS,
  X_CLEAR: CLEAR_SECONDS,
  Z_GREEN: GREEN_SECONDS,
  Z_CLEAR: CLEAR_SECONDS,
};
const NEXT: Record<CrossState, CrossState> = {
  X_GREEN: 'X_CLEAR',
  X_CLEAR: 'Z_GREEN',
  Z_GREEN: 'Z_CLEAR',
  Z_CLEAR: 'X_GREEN',
};

const COLORS = {
  red: new THREE.Color(1.0, 0.12, 0.08),
  amber: new THREE.Color(1.0, 0.55, 0.08),
  green: new THREE.Color(0.2, 1.0, 0.42),
};
/** Orden de izquierda a derecha sobre el carril: rojo, naranja, verde. */
const LAMP_ORDER: Array<keyof typeof COLORS> = ['red', 'amber', 'green'];
const LAMP_SPACING = 0.62;
/** El ámbar no forma parte de la regla de tiempos (verde 20 s, rojo de despeje 3 s); su lente queda apagada. */
const MAST_HEIGHT = 5.4;
/** Carcasa horizontal sobre el carril: contiene las tres lentes en fila. */
const HOUSING_WIDTH = 2 * LAMP_SPACING + 0.5;
const HOUSING_HEIGHT = 0.5;
const HOUSING_DEPTH = 0.32;
/** Eje vertical de la carcasa: su cara superior queda a la altura del mástil. */
const HOUSING_Y = MAST_HEIGHT - HOUSING_HEIGHT / 2;
/** Borde exterior de la carcasa, medido desde el centro de la calzada. */
const HOUSING_OUTER = LANE_OFFSET + HOUSING_WIDTH / 2;
const HEAD_OFFSET = STOP_LINE + 2.2;
const SIDEWALK_LATERAL = ROAD_HALF + 1.6;
const DIM = new THREE.Color(0.05, 0.05, 0.05);
const BLACK = new THREE.Color(0, 0, 0);

const beamVertex = /* glsl */ `
  varying vec3 vColor;
  varying float vHeight;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  void main() {
    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <project_vertex>
    #ifdef USE_INSTANCING_COLOR
      vColor = instanceColor;
    #else
      vColor = vec3(1.0);
    #endif
    vHeight = position.y;
    vNormalV = normalize(normalMatrix * transformedNormal);
    vViewV = -mvPosition.xyz;
  }
`;

/** Haz volumétrico: más denso junto a la lente, con borde suave y desvanecido hacia el suelo. */
const beamFragment = /* glsl */ `
  uniform float uIntensity;
  varying vec3 vColor;
  varying float vHeight;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewV)));
    float soft = pow(facing, 1.35);
    float fromLens = clamp(vHeight + 0.5, 0.0, 1.0);
    float density = soft * (0.25 + 0.75 * pow(fromLens, 1.4));
    gl_FragColor = vec4(vColor * density * uIntensity, 1.0);
  }
`;

function radialTexture(): THREE.DataTexture {
  const size = 64;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const d = Math.min(1, Math.hypot(dx, dy) * 2);
      const value = Math.round(Math.pow(1 - d, 2.2) * 255);
      const index = (y * size + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Semáforos funcionales en los cruces de SIGNAL_INTERSECTIONS.
 * Cada aproximación tiene un mástil en la acera derecha con un brazo sobre su carril y tres
 * lentes en fila (rojo, naranja, verde). Las lentes iluminan hacia el vehículo que llega.
 */
export class TrafficSignalSystem {
  readonly root = new THREE.Group();
  private readonly controllers: Controller[] = [];
  private readonly lensMesh: THREE.InstancedMesh;
  private readonly beamMesh: THREE.InstancedMesh;
  private readonly poolMesh: THREE.InstancedMesh;
  private readonly beamMaterial: THREE.ShaderMaterial;
  private readonly poolTexture: THREE.DataTexture;
  private readonly lensCount: number;
  private nightness = 0;
  private appliedKey = '';

  constructor() {
    for (const { x, z } of SIGNAL_INTERSECTIONS) {
      this.controllers.push({
        x,
        z,
        state: 'X_GREEN',
        timer: 0,
        waiting: { x: 0, z: 0 },
        requested: { x: false, z: false },
      });
    }
    // Cuatro aproximaciones por cruce: eje, sentido de marcha.
    const approaches = this.controllers.length * 4;
    this.lensCount = approaches * LAMP_ORDER.length;

    const mastMatrices: THREE.Matrix4[] = [];
    const armMatrices: THREE.Matrix4[] = [];
    const housingMatrices: THREE.Matrix4[] = [];
    const lensMatrices: THREE.Matrix4[] = [];
    const beamPlacements: Array<{ lens: THREE.Vector3; normal: THREE.Vector3 }> = [];
    const dummy = new THREE.Object3D();

    for (const controller of this.controllers) {
      for (const axis of ['x', 'z'] as const) {
        for (const dir of [1, -1] as const) {
          const approach = this.approach(controller, axis, dir);
          // Mástil en la acera derecha del sentido de marcha.
          dummy.position.copy(approach.at(HEAD_OFFSET, SIDEWALK_LATERAL));
          dummy.position.y = MAST_HEIGHT / 2;
          dummy.rotation.set(0, 0, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          mastMatrices.push(dummy.matrix.clone());
          // Brazo horizontal desde el mástil hasta el borde exterior de la carcasa.
          const armCenter = approach.at(HEAD_OFFSET, (SIDEWALK_LATERAL + HOUSING_OUTER) / 2);
          armCenter.y = HOUSING_Y;
          dummy.position.copy(armCenter);
          dummy.rotation.set(0, approach.laneYaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          armMatrices.push(dummy.matrix.clone());
          // Carcasa con tres lentes en fila, sobre el carril.
          const housingCenter = approach.at(HEAD_OFFSET, LANE_OFFSET);
          housingCenter.y = HOUSING_Y;
          dummy.position.copy(housingCenter);
          dummy.rotation.set(0, approach.yaw, 0);
          dummy.updateMatrix();
          housingMatrices.push(dummy.matrix.clone());

          LAMP_ORDER.forEach((_, k) => {
            const lateral = LANE_OFFSET + (k - 1) * LAMP_SPACING;
            // Las lentes van en la cara delantera de la carcasa, que mira al coche que llega.
            const lens = approach.at(HEAD_OFFSET + HOUSING_DEPTH / 2 + 0.04, lateral);
            lens.y = HOUSING_Y;
            dummy.position.copy(lens);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            lensMatrices.push(dummy.matrix.clone());
            beamPlacements.push({ lens, normal: approach.normal.clone() });
          });
        }
      }
    }

    const metal = new THREE.MeshStandardMaterial({
      color: 0x33393e,
      roughness: 0.55,
      metalness: 0.4,
    });
    const housingMaterial = new THREE.MeshStandardMaterial({
      color: 0x1b1f22,
      roughness: 0.5,
      metalness: 0.2,
    });
    this.root.add(
      this.instanced(
        new THREE.CylinderGeometry(0.1, 0.14, MAST_HEIGHT, 8),
        metal,
        mastMatrices,
        true,
      ),
    );
    this.root.add(
      this.instanced(
        new THREE.BoxGeometry(0.1, 0.1, SIDEWALK_LATERAL - HOUSING_OUTER + 0.1),
        metal,
        armMatrices,
        true,
      ),
    );
    this.root.add(
      this.instanced(
        new THREE.BoxGeometry(HOUSING_WIDTH, HOUSING_HEIGHT, HOUSING_DEPTH),
        housingMaterial,
        housingMatrices,
        true,
      ),
    );

    this.lensMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.12, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      this.lensCount,
    );
    lensMatrices.forEach((matrix, index) => this.lensMesh.setMatrixAt(index, matrix));
    this.lensMesh.frustumCulled = false;
    this.root.add(this.lensMesh);

    this.beamMaterial = new THREE.ShaderMaterial({
      uniforms: { uIntensity: { value: 0.9 } },
      vertexShader: beamVertex,
      fragmentShader: beamFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.beamMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.05, 1, 1, 16, 1, true),
      this.beamMaterial,
      this.lensCount,
    );
    this.poolTexture = radialTexture();
    this.poolMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: this.poolTexture,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
      this.lensCount,
    );
    beamPlacements.forEach((placement, index) =>
      this.placeBeam(index, placement.lens, placement.normal, dummy),
    );
    this.beamMesh.renderOrder = 3;
    this.poolMesh.renderOrder = 3;
    this.root.add(this.beamMesh, this.poolMesh);

    for (const mesh of [this.lensMesh, this.beamMesh, this.poolMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
    this.applyColors(true);
  }

  /** Fase que ve un vehículo que cruza (x, z) en el eje `axis`; 'none' si el cruce no tiene semáforo. */
  phase(x: number, z: number, axis: Axis): SignalPhase {
    const controller = this.controllerAt(x, z);
    if (!controller) return 'none';
    return controller.state === `${axis.toUpperCase()}_GREEN` ? 'green' : 'red';
  }

  /** Un peatón espera para cruzar la calle del eje `axis` en el cruce (x, z). */
  requestCrossing(x: number, z: number, axis: Axis): void {
    const controller = this.controllerAt(x, z);
    if (controller) controller.requested[axis] = true;
  }

  /** Avanza los relojes de los cruces; se llama una vez por fotograma. */
  update(delta: number, nightness: number): void {
    this.nightness = nightness;
    for (const controller of this.controllers) {
      controller.timer += delta;
      for (const axis of ['x', 'z'] as const) {
        if (controller.requested[axis]) controller.waiting[axis] += delta;
        else controller.waiting[axis] = 0;
        controller.requested[axis] = false;
      }
      const greenAxis: Axis | null =
        controller.state === 'X_GREEN' ? 'x' : controller.state === 'Z_GREEN' ? 'z' : null;
      // Peatón esperando con el eje en verde: a los 3 s el semáforo pasa a rojo durante 3 s.
      if (greenAxis && controller.waiting[greenAxis] >= PEDESTRIAN_WAIT_SECONDS) {
        controller.state = greenAxis === 'x' ? 'X_CLEAR' : 'Z_CLEAR';
        controller.timer = 0;
        controller.waiting[greenAxis] = 0;
      }
      if (controller.timer >= DURATION[controller.state]) {
        controller.timer -= DURATION[controller.state];
        controller.state = NEXT[controller.state];
      }
    }
    this.applyColors(false);
  }

  dispose(): void {
    this.poolTexture.dispose();
    this.beamMaterial.dispose();
    this.root.traverse((object) => {
      if (object instanceof THREE.InstancedMesh || object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const material = object.material as THREE.Material;
        material.dispose();
      }
    });
  }

  private controllerAt(x: number, z: number): Controller | undefined {
    return this.controllers.find((controller) => controller.x === x && controller.z === z);
  }

  /** Sistema de coordenadas de una aproximación: `at(s, lateral, up)` con s hacia el cruce. */
  private approach(
    controller: Controller,
    axis: Axis,
    dir: 1 | -1,
  ): {
    at: (s: number, lateral: number) => THREE.Vector3;
    normal: THREE.Vector3;
    yaw: number;
    laneYaw: number;
  } {
    // El vehículo viaja en `dir` por el eje; su carril derecho está en +lateral.
    // s es la distancia al centro del cruce en sentido de marcha (negativa antes del cruce).
    const sign = dir;
    if (axis === 'x') {
      return {
        at: (s, lateral) =>
          new THREE.Vector3(controller.x - sign * s, 0, controller.z + sign * lateral),
        normal: new THREE.Vector3(sign, 0, 0),
        yaw: sign > 0 ? Math.PI / 2 : -Math.PI / 2,
        laneYaw: 0,
      };
    }
    return {
      at: (s, lateral) =>
        new THREE.Vector3(controller.x - sign * lateral, 0, controller.z - sign * s),
      normal: new THREE.Vector3(0, 0, sign),
      yaw: sign > 0 ? 0 : Math.PI,
      laneYaw: Math.PI / 2,
    };
  }

  private placeBeam(
    index: number,
    lens: THREE.Vector3,
    normal: THREE.Vector3,
    dummy: THREE.Object3D,
  ): void {
    // El haz sale de la lente hacia el coche que llega (sentido contrario a la marcha) y cae al carril.
    const direction = normal
      .clone()
      .negate()
      .multiplyScalar(0.7)
      .add(new THREE.Vector3(0, -1, 0))
      .normalize();
    const length = lens.y / -direction.y;
    const radius = 0.12 * length + 0.12;
    const ground = lens.clone().addScaledVector(direction, length);
    dummy.position.copy(lens).addScaledVector(direction, length / 2);
    dummy.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.clone().negate());
    dummy.scale.set(radius, length, radius);
    dummy.updateMatrix();
    this.beamMesh.setMatrixAt(index, dummy.matrix);

    const poolRadius = radius * 1.2 + 0.4;
    dummy.position.set(ground.x, 0.09, ground.z);
    dummy.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    dummy.scale.set(poolRadius * 2, poolRadius * 2, 1);
    dummy.updateMatrix();
    this.poolMesh.setMatrixAt(index, dummy.matrix);
  }

  private applyColors(force: boolean): void {
    const key = this.controllers.map((controller) => controller.state).join('|');
    if (!force && key === this.appliedKey) return;
    this.appliedKey = key;
    this.beamMaterial.uniforms.uIntensity.value = 0.7 + this.nightness * 0.9;
    // Mismo orden que la construcción: controlador → eje → sentido → lentes.
    let index = 0;
    for (const controller of this.controllers) {
      for (const axis of ['x', 'z'] as const) {
        for (let direction = 0; direction < 2; direction += 1) {
          const phase = this.phase(controller.x, controller.z, axis);
          for (const lamp of LAMP_ORDER) {
            const lit =
              (lamp === 'red' && phase === 'red') || (lamp === 'green' && phase === 'green');
            const color = COLORS[lamp];
            this.lensMesh.setColorAt(index, lit ? color.clone().multiplyScalar(2.6) : DIM);
            this.beamMesh.setColorAt(index, lit ? color : BLACK);
            this.poolMesh.setColorAt(index, lit ? color : BLACK);
            index += 1;
          }
        }
      }
    }
    for (const mesh of [this.lensMesh, this.beamMesh, this.poolMesh]) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }

  private instanced(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    matrices: THREE.Matrix4[],
    cast: boolean,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length);
    matrices.forEach((matrix, index) => mesh.setMatrixAt(index, matrix));
    mesh.castShadow = cast;
    mesh.receiveShadow = true;
    return mesh;
  }
}
