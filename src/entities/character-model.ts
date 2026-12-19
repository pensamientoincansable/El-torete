/**
 * Protagonista y reparto, a partir de los modelos 3D del repositorio.
 *
 * ## Piezas
 *
 *  - `src/assets/personajes/optimized/aventurero.glb`: el protagonista, comprimido desde
 *    `el lucas/El lucas_animated_mixamo_60fps_All_animation.fbx`, con 63 894 triángulos,
 *    tres texturas, 34 huesos Mixamo y cinco clips. `adventurer-model.ts` reutiliza `idle`, `walk`, `run`,
 *    `jump` y `wave` (como `talk`) y genera `sit`, `crouch` y `punch` sobre el mismo esqueleto.
 *  - `src/assets/personajes/optimized/character.glb`: malla del reparto, reducida del original
 *    (96 047 → 89 140 triángulos) con su esqueleto de 65 huesos (mismos nodos y `Armature` que
 *    el original, nombres limpios) y sin textura dentro.
 *  - `src/assets/personajes/optimized/color.webp`: la textura de color del reparto, a 1 024²
 *    (la de 2 048² pesaba el triple para un modelo que en pantalla mide ~200 px).
 *  - `src/assets/personajes/optimized/animations.glb`: las animaciones Mixamo de los FBX,
 *    retargeteadas y con los nombres de hueso limpios (`Hips`, `Spine`…). Generadas por
 *    `scripts/build-character-animations.mjs`.
 *
 * ## Variantes sin duplicar malla
 *
 * La variante `player` usa el aventurero. Los vecinos, peatones y conductores del tráfico
 * comparten la otra malla, el otro esqueleto y la textura del reparto: su silueta es idéntica.
 * Lo que cambia entre ellos es el color de cada región (`head`, `torso`, `legs`, que el horneado
 * separó en tres primitivas) mediante el color del material, que multiplica la textura. Así un
 * vecino con otra chaqueta y otro pelo no cuesta ni un byte de descarga ni una malla más.
 *
 * La textura del reparto es un mosaico de colores (cada isla de UV cae en una tesela), de ahí
 * que el tinte por región funcione tan bien: tiñe la isla entera, no un degradado.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { isMobileDevice } from '../core/quality';
import characterUrl from '../assets/personajes/optimized/character.glb?url';
import animationsUrl from '../assets/personajes/optimized/animations.glb?url';
import colorUrl from '../assets/personajes/optimized/color.webp?url';
import { DEFAULT_CHARACTER, type PlayableCharacter } from '../core/types';
import {
  createAdventurerModel,
  disposeAdventurerAssets,
  loadAdventurerAssets,
  type AdventurerAssets,
} from './adventurer-model';
import {
  createMadrilenaModel,
  disposeMadrilenaAssets,
  loadMadrilenaAssets,
  MADRILENA_GAME_HEIGHT,
  type MadrilenaAssets,
} from './madrilena-model';

/** Altura real del personaje en el juego. */
export const CHARACTER_HEIGHT = 1.74;
/**
 * Altura del modelo dentro de su GLB. El esqueleto del original vive en su propio espacio (bajo
 * un nodo `Armature` con escala 0,01 y rotación a Y-arriba), así que la malla se guarda tal cual
 * y es el runtime quien la lleva a metros. Escalar dentro del horneado dejaría el esqueleto y las
 * matrices inversas de piel en espacios distintos.
 */
export const MODEL_HEIGHT = 4.867;

/** Regiones en que el horneado separó la malla del reparto, en el orden de las primitivas. */
export const CHARACTER_REGIONS = ['head', 'torso', 'legs'] as const;

export type CharacterRegion = (typeof CHARACTER_REGIONS)[number];

/** Colores de una variante: uno por región. */
export type CharacterPalette = Record<CharacterRegion, number>;

/**
 * Variantes del juego. `player` selecciona el aventurero; las demás comparten la silueta del
 * reparto y cambian el peinado (color de la región de la cabeza, que incluye el pelo) y la ropa.
 */
export interface CharacterVariant {
  id: string;
  palette: CharacterPalette;
  /** Altura del personaje en metros: los vecinos tienen alturas distintas. */
  height: number;
}

export const CHARACTER_VARIANTS: Record<string, CharacterVariant> = {
  player: {
    id: 'player',
    // El aventurero lleva el color horneado; la paleta queda solo como dato de la variante.
    palette: { head: 0xffffff, torso: 0xffffff, legs: 0xffffff },
    height: CHARACTER_HEIGHT,
  },
  madrilena: {
    id: 'madrilena',
    palette: { head: 0xffffff, torso: 0xffffff, legs: 0xffffff },
    height: MADRILENA_GAME_HEIGHT,
  },
  neighbor: {
    id: 'neighbor',
    palette: { head: 0xffd9b3, torso: 0xc4553d, legs: 0x3f3a35 },
    height: 1.71,
  },
  courier: {
    id: 'courier',
    palette: { head: 0x8a5a3b, torso: 0x7f9b5a, legs: 0x2f3540 },
    height: 1.68,
  },
  driver: {
    id: 'driver',
    palette: { head: 0xffffff, torso: 0x4d5a60, legs: 0x30323a },
    height: CHARACTER_HEIGHT,
  },
};

/** Nombre de clip → nombre en el GLB de animaciones. */
export type CharacterClip = 'idle' | 'walk' | 'run' | 'jump' | 'sit' | 'talk' | 'crouch' | 'punch';

interface CharacterAssets {
  scene: THREE.Group;
  clips: THREE.AnimationClip[];
  texture: THREE.Texture;
  adventurer: AdventurerAssets;
}

export type ProtagonistAssets = AdventurerAssets | MadrilenaAssets;

/** Alturas medidas en metros de la pose `sit` a escala 1 del personaje (para apoyar en el cojín). */
export interface SeatedMetrics {
  /** Base de la pelvis/muslos (punto que apoya sobre el asiento). */
  pelvisY: number;
  /** Coronilla de la cabeza en la pose `sit`. */
  crownY: number;
  /** Altura de la vista en primera persona sentado, medida desde la base del cojín. */
  eyeAboveSeat: number;
}

/** Devuelve la altura total en el juego (metros) para un protagonista. */
export function getProtagonistHeight(character: PlayableCharacter): number {
  return character === 'madrilena' ? MADRILENA_GAME_HEIGHT : CHARACTER_HEIGHT;
}

/**
 * Métricas medidas sobre la malla skinned en la pose `sit` (a altura real del juego):
 * garantizan apoyar las caderas justo sobre el cojín y evitar sobresalir del techo.
 */
export function getSeatedMetrics(kind: PlayableCharacter | 'driver'): SeatedMetrics {
  if (kind === 'madrilena') {
    return { pelvisY: 0.704, crownY: 1.577, eyeAboveSeat: 0.74 };
  }
  if (kind === 'madrileno') {
    return { pelvisY: 0.633, crownY: 1.626, eyeAboveSeat: 0.82 };
  }
  // Reparto del tráfico/policía (malla `character.glb`, escalada a 1,74 m): cabeza estilizada alta.
  return { pelvisY: 0.545, crownY: 1.737, eyeAboveSeat: 0.88 };
}

let assets: Promise<CharacterAssets> | null = null;
const protagonistCache: Partial<Record<PlayableCharacter, Promise<ProtagonistAssets>>> = {};
/** Referencias vivas: mientras haya un mundo montado, los assets **no** se liberan. */
let assetsInUse = 0;

/**
 * Carga bajo demanda (y cachea por sesión) el GLB del protagonista solicitado (`madrileño` o
 * `madrileña`), tanto para el jugador como para el PNJ encarnado por el modelo no seleccionado.
 */
export function loadProtagonistAssets(
  character: PlayableCharacter = DEFAULT_CHARACTER,
): Promise<ProtagonistAssets> {
  const cached = protagonistCache[character];
  if (cached) return cached;
  const pending = character === 'madrilena' ? loadMadrilenaAssets() : loadAdventurerAssets();
  protagonistCache[character] = pending;
  pending.catch(() => {
    if (protagonistCache[character] === pending) delete protagonistCache[character];
  });
  return pending;
}

/** Crea una instancia con esqueleto propio del protagonista elegido a su altura real. */
export function createProtagonistModel(
  character: PlayableCharacter,
  loaded: ProtagonistAssets,
  height = getProtagonistHeight(character),
): CharacterModel {
  if (character === 'madrilena') {
    return createMadrilenaModel(loaded as MadrilenaAssets, height);
  }
  return createAdventurerModel(loaded as AdventurerAssets, height);
}

/**
 * Carga (una sola vez) los modelos del reparto, las animaciones y la textura. Las peticiones van
 * en paralelo; las instancias comparten las mallas, la textura y los clips, que son inmutables.
 */
export function loadCharacterAssets(): Promise<CharacterAssets> {
  if (assets) return assets;
  assets = (async () => {
    const loader = new GLTFLoader();
    const [character, animations, texture, adventurer] = await Promise.all([
      loader.loadAsync(characterUrl),
      loader.loadAsync(animationsUrl),
      new THREE.TextureLoader().loadAsync(colorUrl),
      loadProtagonistAssets('madrileno'),
    ]);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.flipY = false;
    texture.anisotropy = isMobileDevice() ? 1 : 4;
    // La malla trae tres primitivas (una por región) que comparten material y textura.
    character.scene.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      object.castShadow = true;
      object.receiveShadow = true;
      object.frustumCulled = true;
      // Geometría y textura compartidas y cacheadas: el `dispose` de `World` no debe liberarlas
      // (el material sí es de cada instancia y lo libera `CharacterModel.dispose`).
      object.userData.sharedGeometry = true;
      object.userData.sharedTexture = true;
    });
    return {
      scene: character.scene,
      clips: animations.animations,
      texture,
      adventurer,
    };
  })();
  assets.catch(() => {
    assets = null;
  });
  return assets;
}

/**
 * Sujeta los assets mientras haya un mundo en pantalla.
 *
 * El `dispose` de `World` libera las geometrías y las texturas de la escena, y entre ellas caen
 * las de estos assets, que se sirven desde un caché **de módulo**: al salir al menú y volver a
 * jugar, el segundo mundo recibía la malla y la textura ya destruidas (personajes negros). Con
 * este contador, el último mundo que se va es el único que libera de verdad, y el que llega
 * encuentra el caché intacto.
 */
export function acquireCharacterAssets(): void {
  assetsInUse += 1;
}

/** Mundos que retienen los assets (solo para pruebas). */
export function characterAssetsInUse(): number {
  return assetsInUse;
}

/** Suelta la referencia de un mundo; los assets se liberan cuando no queda ninguno. */
export function releaseCharacterAssets(): void {
  assetsInUse = Math.max(0, assetsInUse - 1);
  if (assetsInUse > 0) return;
  const current = assets;
  assets = null;
  if (current) {
    // `.catch` explícito: si la carga falló (o aún no había terminado y falla), no hay nada que
    // liberar y no debe quedar un rechazo sin manejar.
    void current
      .then((loaded) => {
        loaded.scene.traverse((object) => {
          if (object instanceof THREE.Mesh) object.geometry.dispose();
        });
        loaded.texture.dispose();
      })
      .catch(() => undefined);
  }
  const madrileno = protagonistCache.madrileno;
  delete protagonistCache.madrileno;
  if (madrileno) {
    void madrileno.then((loaded) => disposeAdventurerAssets(loaded)).catch(() => undefined);
  }
  const madrilena = protagonistCache.madrilena;
  delete protagonistCache.madrilena;
  if (madrilena) {
    void madrilena.then((loaded) => disposeMadrilenaAssets(loaded)).catch(() => undefined);
  }
}

export interface CharacterModel {
  root: THREE.Group;
  /** Material del personaje (el del reparto lleva el tinte por región dentro del shader). */
  material: THREE.MeshStandardMaterial;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<CharacterClip, THREE.AnimationAction>>;
  /** Cambia el tinte de una región; no hace nada en el aventurero, que ya va coloreado. */
  setRegionColor(region: CharacterRegion, color: number): void;
  /**
   * Cambia a otro clip con un fundido corto (no reinicia si ya está sonando).
   *
   * `once` deja el clip en `LoopOnce` y sujeto en el último fotograma: es lo que necesita el
   * salto, que dura menos que su clip y no debe repetirse mientras el personaje sigue en el aire.
   * Con `once` **sí reinicia** aunque ya esté sonando: cada salto vuelve a empezar de cero.
   */
  play(clip: CharacterClip, fade?: number, once?: boolean): void;
  /** `true` cuando el clip de un solo disparo ya terminó (o no había ninguno). */
  get finished(): boolean;
  /** Clip que suena ahora mismo. */
  get current(): CharacterClip | null;
  update(delta: number): void;
  dispose(): void;
}

/**
 * Material del reparto: un `MeshStandardMaterial` normal al que se le inyecta el atributo
 * `aregion` (0 cabeza, 1 torso, 2 piernas que escribe el horneado) y el color de la variante.
 *
 * Por qué así y no tres materiales: tres materiales por personaje son tres draw calls, y con
 * vecinos repartidos por la ciudad eso se nota. Con un solo material y el reparto en el shader,
 * cada personaje se dibuja en una llamada y el color de cada variante son 9 floats en una
 * `uniform` (lo que además permite retintar en caliente sin tocar la textura).
 */
function createCharacterMaterial(
  texture: THREE.Texture,
  palette: CharacterPalette,
): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.84,
    metalness: 0,
    // Relleno muy tenue: conserva el sombreado direccional, pero evita que la textura del
    // personaje se hunda en negro bajo la luz nocturna o en caras opuestas al sol.
    emissive: 0x28231d,
    emissiveIntensity: 0.28,
    side: THREE.FrontSide,
  });
  const colors = [
    new THREE.Color(palette.head),
    new THREE.Color(palette.torso),
    new THREE.Color(palette.legs),
  ];
  const uniforms = {
    uRegionHead: { value: colors[0] },
    uRegionTorso: { value: colors[1] },
    uRegionLegs: { value: colors[2] },
  };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute float aregion;\nvarying float vRegion;',
      )
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRegion = aregion;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vRegion;\nuniform vec3 uRegionHead;\nuniform vec3 uRegionTorso;\nuniform vec3 uRegionLegs;',
      )
      // `color_fragment` es donde el material aplica `diffuseColor *= vColor`; el tinte de región
      // entra ahí mismo, antes de la iluminación, para que se comporte como un color de material.
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 regionColor = vRegion < 0.5 ? uRegionHead : (vRegion < 1.5 ? uRegionTorso : uRegionLegs);
        diffuseColor.rgb *= regionColor;`,
      );
  };
  // Clave estable: sin esto three recompila el shader cada vez que aparece una variante nueva.
  material.customProgramCacheKey = () => 'character-region-tint';
  material.name = 'character';
  // Guarda una referencia para poder retintar después (`setRegionColor`).
  material.userData.regionUniforms = uniforms;
  // `color.webp` la comparten todos los personajes: su dueño es el caché de assets, no la escena.
  material.userData.sharedTexture = true;
  return material;
}

/**
 * Construye una instancia del personaje con la paleta indicada. `player` sale del GLB del
 * aventurero; el resto clona la malla del reparto.
 *
 * `SkeletonUtils.clone` duplica el esqueleto (cada instancia tiene sus huesos) pero **comparte**
 * geometría y texturas: tres vecinos ocupan lo de una malla en memoria de GPU.
 */
export function createCharacter(
  variant: CharacterVariant = CHARACTER_VARIANTS.player,
  loaded: CharacterAssets,
): CharacterModel {
  if (variant.id === 'player') {
    return createAdventurerModel(loaded.adventurer, variant.height);
  }
  const root = cloneSkinned(loaded.scene) as THREE.Group;
  const material = createCharacterMaterial(loaded.texture, variant.palette);
  const uniforms = material.userData.regionUniforms as Record<string, { value: THREE.Color }>;
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    object.material = material;
    object.castShadow = true;
    object.receiveShadow = true;
  });
  root.scale.setScalar(variant.height / MODEL_HEIGHT);

  const mixer = new THREE.AnimationMixer(root);
  const actions: Partial<Record<CharacterClip, THREE.AnimationAction>> = {};
  for (const clip of loaded.clips) {
    const action = mixer.clipAction(clip);
    action.enabled = true;
    actions[clip.name as CharacterClip] = action;
  }
  let current: CharacterClip | null = null;
  let oneShot: THREE.AnimationAction | null = null;
  const model: CharacterModel = {
    root,
    material,
    mixer,
    actions,
    setRegionColor(region, color) {
      const key = `uRegion${region[0].toUpperCase()}${region.slice(1)}`;
      uniforms[key].value.set(color);
    },
    get current() {
      return current;
    },
    get finished() {
      return oneShot ? oneShot.time >= oneShot.getClip().duration : true;
    },
    play(clip, fade = 0.18, once = false) {
      const next = actions[clip];
      if (!next) return;
      // Un clip de un solo disparo se puede repetir aunque sea el actual: cada salto empieza de
      // cero. Los clips en bucle, en cambio, no se reinician si ya están sonando.
      if (current === clip && !once) return;
      const previous = current && current !== clip ? actions[current] : null;
      if (once) {
        next.setLoop(THREE.LoopOnce, 1);
        next.clampWhenFinished = true;
        next.reset();
        oneShot = next;
      } else {
        next.setLoop(THREE.LoopRepeat, Infinity);
        next.clampWhenFinished = false;
        if (current !== clip) next.reset();
      }
      next.setEffectiveWeight(1).fadeIn(fade).play();
      if (previous) previous.fadeOut(fade);
      current = clip;
    },
    update(delta) {
      mixer.update(delta);
    },
    dispose() {
      this.mixer.stopAllAction();
      this.material.dispose();
      this.root.removeFromParent();
    },
  };
  // Por defecto, respiración: el personaje nunca queda en la pose de reposo congelada.
  model.play('idle', 0);
  return model;
}
