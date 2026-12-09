import * as THREE from 'three';
import {
  ROAD_HALF,
  ROAD_POSITIONS,
  isRoundabout,
  signalPhase,
  type Axis,
  type SignalPhase,
} from './city-layout';

interface SignalHead {
  axis: Axis;
  /** Posición de la carcasa y dirección hacia la que mira la lente. */
  center: THREE.Vector3;
  normal: THREE.Vector3;
}

const COLORS: Record<SignalPhase, THREE.Color> = {
  red: new THREE.Color(1.0, 0.13, 0.1),
  yellow: new THREE.Color(1.0, 0.5, 0.05),
  green: new THREE.Color(0.2, 1.0, 0.42),
};
/** Orden de las lentes de arriba abajo: rojo, ámbar, verde. */
const LENS_PHASE: SignalPhase[] = ['red', 'yellow', 'green'];
const LENS_Y = [0.3, 0, -0.3];
const DIM = new THREE.Color(0.06, 0.05, 0.05);
const BLACK = new THREE.Color(0, 0, 0);
const HEAD_Y = 3.7;
const POLE_HEIGHT = 4.3;
const GROUND_Y = 0.15;

const coneVertex = /* glsl */ `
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

/** Haz volumétrico: más denso junto a la lente, con borde suave (Fresnel) y desvanecido hacia el suelo. */
const coneFragment = /* glsl */ `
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
 * Semáforos funcionales en los 20 cruces con semáforo (las rotondas ceden el paso).
 * Cada esquina tiene dos cabezas: una para el tráfico del eje X y otra para el eje Z.
 * Cada lente emite un haz volumétrico y un charco de luz en el suelo; solo la lente activa se enciende.
 */
export class TrafficSignalSystem {
  readonly root = new THREE.Group();
  private readonly heads: SignalHead[] = [];
  private readonly lensMesh: THREE.InstancedMesh;
  private readonly coneMesh: THREE.InstancedMesh;
  private readonly poolMesh: THREE.InstancedMesh;
  private readonly coneMaterial: THREE.ShaderMaterial;
  private readonly poolTexture: THREE.DataTexture;
  private readonly time = { value: 0 };
  private phases: Record<Axis, SignalPhase> = { x: 'red', z: 'red' };
  private appliedKey = '';
  private readonly matrix = new THREE.Matrix4();
  private readonly quaternion = new THREE.Quaternion();
  private readonly scale = new THREE.Vector3();
  private readonly position = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly down = new THREE.Vector3(0, -1, 0);

  constructor() {
    const intersections: Array<{ x: number; z: number }> = [];
    for (const x of ROAD_POSITIONS) {
      for (const z of ROAD_POSITIONS) {
        if (!isRoundabout(x, z)) intersections.push({ x, z });
      }
    }

    const cornerCount = intersections.length * 4;
    const poles: THREE.Matrix4[] = [];
    const housings: THREE.Matrix4[] = [];
    const cornerMatrix = new THREE.Object3D();

    for (const { x, z } of intersections) {
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const corner = new THREE.Vector3(
            x + sx * (ROAD_HALF + 1.45),
            0,
            z + sz * (ROAD_HALF + 1.45),
          );
          cornerMatrix.position.set(corner.x, POLE_HEIGHT / 2, corner.z);
          cornerMatrix.rotation.set(0, 0, 0);
          cornerMatrix.scale.set(1, 1, 1);
          cornerMatrix.updateMatrix();
          poles.push(cornerMatrix.matrix.clone());
          // Cabeza X: mira hacia el cruce desde el lado sx. Cabeza Z: desde el lado sz.
          const headSpecs: Array<{ axis: Axis; normal: THREE.Vector3 }> = [
            { axis: 'x', normal: new THREE.Vector3(-sx, 0, 0) },
            { axis: 'z', normal: new THREE.Vector3(0, 0, -sz) },
          ];
          for (const spec of headSpecs) {
            const center = corner.clone().addScaledVector(spec.normal, 0.32).setY(HEAD_Y);
            this.heads.push({ axis: spec.axis, center, normal: spec.normal });
            cornerMatrix.position.copy(center);
            cornerMatrix.rotation.set(0, Math.atan2(spec.normal.x, spec.normal.z), 0);
            cornerMatrix.scale.set(1, 1, 1);
            cornerMatrix.updateMatrix();
            housings.push(cornerMatrix.matrix.clone());
          }
        }
      }
    }
    if (this.heads.length !== cornerCount * 2) throw new Error('Signal layout mismatch');

    const poleMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.075, 0.1, POLE_HEIGHT, 8),
      new THREE.MeshStandardMaterial({ color: 0x3a4045, roughness: 0.55, metalness: 0.4 }),
      poles.length,
    );
    poles.forEach((matrix, index) => poleMesh.setMatrixAt(index, matrix));
    poleMesh.castShadow = true;

    const housingMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.36, 1.0, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x1b1f22, roughness: 0.5, metalness: 0.2 }),
      housings.length,
    );
    housings.forEach((matrix, index) => housingMesh.setMatrixAt(index, matrix));
    housingMesh.castShadow = true;

    // Lentes: tres por cabeza, en el frente de la carcasa.
    const lensCount = this.heads.length * 3;
    this.lensMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.105, 12, 8),
      new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }),
      lensCount,
    );
    this.coneMaterial = new THREE.ShaderMaterial({
      uniforms: { uIntensity: { value: 0.9 } },
      vertexShader: coneVertex,
      fragmentShader: coneFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    this.coneMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.05, 1, 1, 16, 1, true),
      this.coneMaterial,
      lensCount,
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
      lensCount,
    );
    this.coneMesh.renderOrder = 3;
    this.poolMesh.renderOrder = 3;

    const lensMatrix = new THREE.Object3D();
    this.heads.forEach((head, headIndex) => {
      LENS_Y.forEach((offset, k) => {
        const index = headIndex * 3 + k;
        const lens = head.center
          .clone()
          .addScaledVector(head.normal, 0.17)
          .add(new THREE.Vector3(0, offset, 0));
        lensMatrix.position.copy(lens);
        lensMatrix.rotation.set(0, 0, 0);
        lensMatrix.scale.set(1, 1, 1);
        lensMatrix.updateMatrix();
        this.lensMesh.setMatrixAt(index, lensMatrix.matrix);
        this.setBeam(index, lens, head.normal);
        this.lensMesh.setColorAt(index, DIM);
        this.coneMesh.setColorAt(index, BLACK);
        this.poolMesh.setColorAt(index, BLACK);
      });
    });

    for (const mesh of [this.lensMesh, this.coneMesh, this.poolMesh]) {
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (mesh.instanceColor) mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
    }
    this.root.add(poleMesh, housingMesh, this.lensMesh, this.coneMesh, this.poolMesh);
    this.apply(true);
  }

  /** Fase actual del eje indicado: semáforo que afecta a los vehículos de ese eje. */
  phase(axis: Axis): SignalPhase {
    return this.phases[axis];
  }

  /** Actualiza fases y colores; solo reescribe instancias cuando cambia alguna fase. */
  update(time: number, nightness: number): void {
    this.time.value = time;
    this.coneMaterial.uniforms.uIntensity.value = 0.75 + nightness * 0.9;
    this.phases = { x: signalPhase('x', time), z: signalPhase('z', time) };
    this.apply(false);
  }

  dispose(): void {
    this.poolTexture.dispose();
    this.coneMaterial.dispose();
    this.root.traverse((object) => {
      if (object instanceof THREE.InstancedMesh) {
        object.geometry.dispose();
        const material = object.material as THREE.Material;
        material.dispose();
      }
    });
  }

  private setBeam(index: number, lens: THREE.Vector3, normal: THREE.Vector3): void {
    // El haz baja desde la lente hacia el cruce y cae sobre el asfalto.
    const direction = normal.clone().multiplyScalar(0.55).add(this.down).normalize();
    const length = (lens.y - GROUND_Y) / -direction.y;
    const radius = 0.2 * length + 0.2;
    this.quaternion.setFromUnitVectors(this.up, direction.clone().negate());
    this.position.copy(lens).addScaledVector(direction, length / 2);
    this.scale.set(radius, length, radius);
    this.matrix.compose(this.position, this.quaternion, this.scale);
    this.coneMesh.setMatrixAt(index, this.matrix);

    const ground = lens.clone().addScaledVector(direction, length);
    const poolRadius = radius * 1.35 + 0.6;
    this.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    this.position.set(ground.x, GROUND_Y + 0.02, ground.z);
    this.scale.set(poolRadius * 2, poolRadius * 2, 1);
    this.matrix.compose(this.position, this.quaternion, this.scale);
    this.poolMesh.setMatrixAt(index, this.matrix);
  }

  private apply(force: boolean): void {
    const key = `${this.phases.x}|${this.phases.z}`;
    if (!force && key === this.appliedKey) return;
    this.appliedKey = key;
    this.heads.forEach((head, headIndex) => {
      const phase = this.phases[head.axis];
      LENS_PHASE.forEach((lensPhase, k) => {
        const index = headIndex * 3 + k;
        const lit = lensPhase === phase;
        const color = COLORS[lensPhase];
        this.lensMesh.setColorAt(index, lit ? color.clone().multiplyScalar(2.6) : DIM);
        this.coneMesh.setColorAt(index, lit ? color : BLACK);
        this.poolMesh.setColorAt(index, lit ? color : BLACK);
      });
    });
    for (const mesh of [this.lensMesh, this.coneMesh, this.poolMesh]) {
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
  }
}
