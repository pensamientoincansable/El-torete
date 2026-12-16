import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { isMobileDevice } from './quality';
import type { GraphicsSettings } from './types';

/** Configura el contexto una sola vez y evita el antialias caro en perfiles bajos o móvil. */
export function createRenderer(settings: GraphicsSettings): THREE.WebGLRenderer {
  const renderer = new THREE.WebGLRenderer({
    antialias: !isMobileDevice() && settings.resolutionScale >= 0.95,
    alpha: false,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true,
    preserveDrawingBuffer: false,
  });
  renderer.setClearColor(0x8dbec3);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  configureRenderer(renderer, settings);
  return renderer;
}

/** Entorno de estudio procedural para reflejos de carrocería y cristales. */
export function createEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const target = pmrem.fromScene(room, 0.045);
  room.dispose();
  pmrem.dispose();
  return target;
}

export function configureRenderer(renderer: THREE.WebGLRenderer, settings: GraphicsSettings): void {
  renderer.shadowMap.enabled = settings.shadows !== 'off';
  renderer.shadowMap.type =
    settings.shadows === 'pcf' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
}

export function resizeRenderer(
  renderer: THREE.WebGLRenderer,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  pixelRatio: number,
  farDistance: number,
): void {
  renderer.setPixelRatio(Math.max(0.5, pixelRatio));
  renderer.setSize(width, height, false);
  camera.aspect = width / Math.max(1, height);
  camera.far = farDistance;
  camera.updateProjectionMatrix();
}
