import * as THREE from 'three';
import { makeMetalTexture, type TextureQuality } from '../core/procedural-textures';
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

/**
 * Lente encendida.
 *
 * El problema que arregla esto: la lente era una esfera de color plano (`MeshBasicMaterial`) y el
 * resplandor que la rodeaba tenía 0,8 m de diámetro, más de tres veces la lente. El resultado, en
 * palabras del jugador, era que «la luz parece pintada»: un disco de color sin volumen, y el halo
 * tan ancho que se leía como un charco pegado a la carcasa.
 *
 * Aquí el color de la lente deja de ser plano y pasa a tener **cuerpo**: un núcleo casi blanco
 * (el filamento) que cae a color puro en la corona y se apaga en el borde, con un aro oscuro justo
 * dentro del filo que la separa de la carcasa. Es el aspecto de una lente de verdad: el centro va
 * saturado al blanco y los bordes se quedan en el color de la señal.
 *
 * Se calcula con la **normal** de la esfera: la parte lateral de la normal en espacio de vista
 * dice dónde cae cada punto dentro del disco que ve la cámara (0 en el centro del faro, 1 en el
 * filo). No hace falta geometría extra ni textura, y funciona desde cualquier ángulo.
 */
const lensVertex = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vInstance;
  void main() {
    #include <beginnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <project_vertex>
    #ifdef USE_INSTANCING_COLOR
      vInstance = instanceColor;
    #else
      vInstance = vec3(1.0);
    #endif
    vNormalV = normalize(normalMatrix * transformedNormal);
  }
`;

const lensFragment = /* glsl */ `
  varying vec3 vNormalV;
  varying vec3 vInstance;
  void main() {
    // Coordenada radial sobre el disco de la lente, en espacio de vista.
    //
    // En una esfera, la normal de un punto es su dirección desde el centro, así que la parte
    // **lateral** de la normal (x e y de la vista) dice dónde cae ese punto dentro del disco que ve
    // la cámara: 0 en el centro del faro y 1 en el filo. Sale bien desde cualquier ángulo, que era
    // el fallo de usar la posición local (solo valía mirando por el eje Z).
    vec3 n = normalize(vNormalV);
    float r = clamp(length(n.xy), 0.0, 1.0);
    // Cuerpo: el centro va saturado a blanco y cae al color de la señal hacia fuera.
    float core = smoothstep(0.85, 0.15, r);
    // Corona: dentro del filo el color se apaga, para que la lente no acabe en un borde duro.
    // Los bordes de smoothstep van de menor a mayor: al revés el resultado es indefinido.
    float rim = smoothstep(0.72, 1.0, r);
    // Aro oscuro al filo: separa la lente de la carcasa y le da el aspecto de un faro embutido.
    float ring = 1.0 - smoothstep(0.88, 1.0, r);
    vec3 color = mix(vInstance, vInstance * 0.35 + vec3(0.9), core);
    // La lente solo se ve de frente: de perfil se apaga, como un faro real.
    float vis = 1.0 - smoothstep(0.55, 1.0, r);
    gl_FragColor = vec4(color * (1.0 - 0.35 * rim) * ring * (0.3 + 0.7 * vis), 1.0);
    #include <colorspace_fragment>
  }
`;

/**
 * Halo de la lente: una esfera aditiva ceñida al faro.
 *
 * Antes medía 0,8 m de diámetro (más de tres veces la lente) y el jugador lo describió como un
 * charco demasiado grande junto al semáforo: «debería estar en el semáforo pero más pequeño, tan
 * sólo un poco más grande que los círculos donde van las luces». Ahora el radio es 0,24 m frente a
 * los 0,13 m de la lente, y el degradado es mucho más cerrado: el resplandor abraza el círculo de
 * la luz y se apaga enseguida.
 *
 * El factor de vista (`facing`) hace que el halo crezca al mirar la lente de frente y se apague
 * al mirarla de perfil, que es como se comporta un resplandor de verdad.
 */
const glowVertex = /* glsl */ `
  varying vec3 vColor;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying vec3 vLocal;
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
    vLocal = position;
    vNormalV = normalize(normalMatrix * transformedNormal);
    vViewV = -mvPosition.xyz;
  }
`;

const glowFragment = /* glsl */ `
  uniform float uIntensity;
  varying vec3 vColor;
  varying vec3 vNormalV;
  varying vec3 vViewV;
  varying vec3 vLocal;
  void main() {
    float facing = abs(dot(normalize(vNormalV), normalize(vViewV)));
    // La esfera unidad tiene el radio 0,5: la longitud de vLocal vale 0 en el centro del
    // resplandor y 0,5 en la superficie. El exponente alto mantiene la luz concentrada alrededor
    // de la lente en vez de repartirla por toda la esfera.
    float towardsCenter = 1.0 - clamp(length(vLocal) * 2.0, 0.0, 1.0);
    float density = pow(towardsCenter, 3.2) * (0.35 + 0.65 * facing);
    gl_FragColor = vec4(vColor * density * uIntensity, 1.0);
  }
`;

/**
 * Reflejo de la luz en el asfalto.
 *
 * Aquí está lo que el jugador pedía con «sólo desde el ángulo». El reflejo no es un charco fijo:
 * es un **brillo especular** que solo aparece cuando la vista, la luz y el suelo quedan alineados.
 * El Fresnel entre el suelo y la dirección de la vista lo enciende al mirar el semáforo de frente
 * y lo apaga en ángulo rasante; y el término de alineación lo apaga todavía más al alejarse del
 * centro de la mancha. Así que al pasar por delante del semáforo el asfalto se enciende y al
 * mirarlo desde lejos no hay ninguna mancha pintada.
 */
const poolVertex = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vInstance;
  void main() {
    #include <begin_vertex>
    #include <project_vertex>
    #ifdef USE_INSTANCING_COLOR
      vInstance = instanceColor;
    #else
      vInstance = vec3(1.0);
    #endif
    vUv = uv;
    // Posición de **mundo** de esta instancia. Sin la matriz de instancia todas las copias daban
    // el mismo punto (el origen) y el ángulo de visión era idéntico en todos los semáforos.
    #ifdef USE_INSTANCING
      vWorld = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
    #else
      vWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
    #endif
  }
`;

const poolFragment = /* glsl */ `
  uniform float uIntensity;
  // cameraPosition no se declara aquí: lo inyecta three en todos sus shaders.
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vInstance;
  void main() {
    // Mancha redonda: centro en la luz, borde suave.
    float d = length(vUv - 0.5) * 2.0;
    float spot = pow(1.0 - clamp(d, 0.0, 1.0), 2.4);
    vec3 viewDir = normalize(cameraPosition - vWorld);
    // Fresnel del suelo: el reflejo se ve de frente y se pierde en ángulo rasante. Es lo que hace
    // que la luz aparezca en el asfalto "sólo desde el ángulo".
    //
    // Con exponente 2: la vista normal del jugador (unos 30° sobre el suelo) se queda en ~0,25,
    // mirando en rasante baja a ~0,04 y no se ve. Sin término base a propósito: el reflejo tiene
    // que desaparecer del todo al mirar de lado, no quedarse en una mancha tenue pintada.
    float fresnel = pow(clamp(viewDir.y, 0.0, 1.0), 2.0);
    // Alineación vista-luz: con el ojo encima de la mancha el brillo sube; de escorzo baja.
    float align = pow(clamp(1.0 - d, 0.0, 1.0), 1.6);
    float strength = fresnel * align;
    gl_FragColor = vec4(vInstance * spot * strength * uIntensity, 1.0);
  }
`;

/**
 * Semáforos funcionales en los cruces de SIGNAL_INTERSECTIONS.
 * Cada aproximación tiene un mástil en la acera derecha con un brazo sobre su carril y tres
 * lentes en fila (rojo, naranja, verde). Las lentes iluminan hacia el vehículo que llega.
 */
export class TrafficSignalSystem {
  readonly root = new THREE.Group();
  private readonly controllers: Controller[] = [];
  private readonly lensMesh: THREE.InstancedMesh;
  private readonly glowMesh: THREE.InstancedMesh;
  private readonly poolMesh: THREE.InstancedMesh;
  private readonly glowMaterial: THREE.ShaderMaterial;
  private readonly lensMaterial: THREE.ShaderMaterial;
  private readonly poolMaterial: THREE.ShaderMaterial;
  private readonly lensCount: number;
  private nightness = 0;
  /** Brillo de la escena que fija el jugador en Ajustes (0.5–2); el semáforo lo respeta. */
  private brightness = 1;
  private appliedKey = '';

  constructor(quality: TextureQuality = 'high') {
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
    const lensPlacements: Array<{ lens: THREE.Vector3; normal: THREE.Vector3 }> = [];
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
            lensPlacements.push({ lens, normal: approach.normal.clone() });
          });
        }
      }
    }

    // Metal estructural con textura (mástil, brazo, carcasa): la textura de `Metal` da el acero
    // de la ciudad. Las **lentes** —que son la luz— son mallas aparte con shader y quedan sin
    // textura, así el metal no tape las luces del semáforo.
    const metalMap = makeMetalTexture(quality, 1);
    const metal = new THREE.MeshStandardMaterial({
      map: metalMap,
      color: 0xffffff,
      roughness: 0.42,
      metalness: 0.6,
    });
    const housingMaterial = new THREE.MeshStandardMaterial({
      map: metalMap,
      color: 0x8c9298,
      roughness: 0.5,
      metalness: 0.5,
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

    // Lente: esfera con el shader de cuerpo (núcleo blanco, corona de color y aro al filo).
    this.lensMaterial = new THREE.ShaderMaterial({
      vertexShader: lensVertex,
      fragmentShader: lensFragment,
      toneMapped: false,
    });
    this.lensMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.13, 20, 14),
      this.lensMaterial,
      this.lensCount,
    );
    lensMatrices.forEach((matrix, index) => this.lensMesh.setMatrixAt(index, matrix));
    this.lensMesh.frustumCulled = false;
    this.root.add(this.lensMesh);

    this.glowMaterial = new THREE.ShaderMaterial({
      uniforms: { uIntensity: { value: 0.9 } },
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    // Esfera unidad, escalada a un halo ceñido a cada lente (ver `placeGlow`).
    this.glowMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.5, 16, 12),
      this.glowMaterial,
      this.lensCount,
    );
    this.poolMaterial = new THREE.ShaderMaterial({
      uniforms: { uIntensity: { value: 0.9 } },
      vertexShader: poolVertex,
      fragmentShader: poolFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.poolMesh = new THREE.InstancedMesh(
      new THREE.PlaneGeometry(1, 1),
      this.poolMaterial,
      this.lensCount,
    );
    lensPlacements.forEach((placement, index) =>
      this.placeGlow(index, placement.lens, placement.normal, dummy),
    );
    this.glowMesh.renderOrder = 3;
    this.poolMesh.renderOrder = 3;
    this.root.add(this.glowMesh, this.poolMesh);

    for (const mesh of [this.lensMesh, this.glowMesh, this.poolMesh]) {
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
  update(delta: number, nightness: number, brightness = 1): void {
    this.nightness = nightness;
    this.brightness = brightness;
    // La clave incluye la noche y el brillo, no solo la fase: antes, al mover el control de
    // brillo en Ajustes, `applyColors` se lo saltaba porque los semáforos no habían cambiado de
    // estado y el halo se quedaba con la intensidad anterior.
    this.applyColors(false);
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
    this.lensMaterial.dispose();
    this.glowMaterial.dispose();
    this.poolMaterial.dispose();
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

  /**
   * Coloca el halo de una lente y el reflejo de la luz en el asfalto.
   *
   * **El halo.** Antes era una esfera de 0,8 m de diámetro alrededor de cada lente: más de tres
   * veces el tamaño del faro, y el jugador lo veía como un charco suelto junto al semáforo
   * («debería estar en el semáforo pero más pequeño, tan sólo un poco más grande que los círculos
   * donde van las luces»). Ahora el radio es solo ~1,8 veces el de la lente: el resplandor abraza
   * el círculo de la luz y se apaga enseguida. Sigue habiendo uno por lente, pero como las que no
   * están encendidas van en negro, en un semáforo solo se ve el de la luz activa.
   *
   * **El reflejo.** Antes era un disco de 4,2 m de diámetro tirado en el suelo, siempre visible.
   * Ahora es una mancha pequeña bajo el foco y, sobre todo, **dependiente del ángulo**: el shader
   * la enciende con el Fresnel del asfalto, así que aparece al mirar el semáforo desde cerca y de
   * frente y desaparece al verlo en ángulo rasante o de lejos.
   */
  private placeGlow(
    index: number,
    lens: THREE.Vector3,
    normal: THREE.Vector3,
    dummy: THREE.Object3D,
  ): void {
    // Halo ceñido a la lente: el radio de la esfera de la lente es 0,13 m, así que 0,24 m deja el
    // resplandor apenas un poco más grande que el círculo del faro.
    const glowRadius = 0.24;
    // Centrado en el foco y un pelín por delante, para que no quede enterrado en la carcasa.
    dummy.position.copy(lens).addScaledVector(normal, 0.05);
    dummy.quaternion.identity();
    dummy.scale.setScalar(glowRadius * 2);
    dummy.updateMatrix();
    this.glowMesh.setMatrixAt(index, dummy.matrix);

    // Reflejo en el asfalto: disco de 1,6 m de diámetro bajo la lente, levantado 7 cm del suelo
    // para no pelear con el pavimento.
    const reflectionRadius = 0.8;
    dummy.position.set(lens.x, 0.07, lens.z);
    dummy.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
    dummy.scale.set(reflectionRadius * 2, reflectionRadius * 2, 1);
    dummy.updateMatrix();
    this.poolMesh.setMatrixAt(index, dummy.matrix);
  }

  private applyColors(force: boolean): void {
    const key = `${this.controllers.map((controller) => controller.state).join('|')}|${this.nightness.toFixed(2)}|${this.brightness.toFixed(2)}`;
    if (!force && key === this.appliedKey) return;
    this.appliedKey = key;
    // De día el halo casi no se ve; de noche brilla, y siempre con el brillo que pide el jugador.
    this.glowMaterial.uniforms.uIntensity.value = (0.35 + this.nightness * 1.1) * this.brightness;
    // El reflejo del asfalto va más tenue que el halo: es luz rebotada, no el foco.
    this.poolMaterial.uniforms.uIntensity.value = (0.5 + this.nightness * 1.6) * this.brightness;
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
            // La lente lleva el color de la señal; el shader le añade el núcleo blanco y el aro.
            this.lensMesh.setColorAt(index, lit ? color : DIM);
            this.glowMesh.setColorAt(index, lit ? color : BLACK);
            this.poolMesh.setColorAt(index, lit ? color : BLACK);
            index += 1;
          }
        }
      }
    }
    for (const mesh of [this.lensMesh, this.glowMesh, this.poolMesh]) {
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
