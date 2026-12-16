import type { DeviceProfile, GraphicsSettings, QualityPreset } from './types';
import { DEFAULT_SETTINGS } from './store';

/** Indica si se ejecuta en un dispositivo móvil (Android/iOS), seguro en Node sin `navigator`. */
export function isMobileDevice(): boolean {
  if (typeof navigator !== 'undefined' && /Android|Mobile|iPhone|iPad/i.test(navigator.userAgent)) {
    return true;
  }
  return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
}

export function detectDeviceProfile(): DeviceProfile {
  const canvas = document.createElement('canvas');
  const gl =
    canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ??
    canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
  const mobile = isMobileDevice();
  let gpu = 'GPU WebGL';
  let webgl = Boolean(gl);

  if (gl) {
    try {
      const extension = gl.getExtension('WEBGL_debug_renderer_info');
      if (extension) {
        gpu = String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) || gpu)
          .replace(/\s+/g, ' ')
          .slice(0, 38);
      }
      webgl = gl.getParameter(gl.MAX_TEXTURE_SIZE) >= 2048;
    } catch {
      gpu = 'GPU WebGL';
    }
  }

  if (gl) {
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // La inspección de capacidades no debe impedir crear el renderer principal.
    }
  }

  const navigatorWithMemory = navigator as Navigator & { deviceMemory?: number };
  const memory = navigatorWithMemory.deviceMemory ?? 4;
  const cores = navigator.hardwareConcurrency || 4;
  const weakGpu = /mali[- ]?(4|5|6)|adreno\s?(3|4)|powervr|swiftshader|llvmpipe/i.test(gpu);
  const strongGpu = /geforce|radeon rx|apple m[1-9]|rtx|arc a/i.test(gpu);
  let preset: DeviceProfile['preset'] = 'medium';

  if (!webgl || (mobile && (memory <= 2 || cores <= 4 || weakGpu))) {
    preset = 'low';
  } else if (mobile) {
    preset = memory >= 8 && cores >= 8 && strongGpu ? 'high' : 'medium';
  } else if (strongGpu && memory >= 12 && cores >= 8) {
    preset = 'ultra';
  } else if (memory >= 8 && cores >= 6) {
    preset = 'high';
  }

  return { preset, gpu, mobile, webgl };
}

export function settingsForPreset(
  preset: QualityPreset,
  detected: DeviceProfile,
): GraphicsSettings {
  const resolved = preset === 'auto' ? detected.preset : preset;
  const common: GraphicsSettings = { ...DEFAULT_SETTINGS, preset };

  switch (resolved) {
    case 'low':
      return {
        ...common,
        resolutionScale: 0.65,
        drawDistance: 88,
        shadows: 'off',
        trafficDensity: 0.28,
        pedestrianDensity: 0.35,
        postEffect: 'none',
        textureQuality: 'low',
        fpsTarget: 30,
        dynamicResolution: true,
      };
    case 'medium':
      return {
        ...common,
        resolutionScale: detected.mobile ? 0.78 : 0.82,
        drawDistance: detected.mobile ? 112 : 128,
        shadows: 'off',
        trafficDensity: 0.5,
        pedestrianDensity: 0.55,
        postEffect: 'vignette',
        textureQuality: 'low',
        fpsTarget: detected.mobile ? 60 : 30,
        dynamicResolution: true,
      };
    case 'high':
      return {
        ...common,
        resolutionScale: 1,
        drawDistance: 175,
        shadows: 'basic',
        trafficDensity: 0.8,
        pedestrianDensity: 0.8,
        postEffect: 'bloom',
        textureQuality: 'high',
        fpsTarget: 60,
        dynamicResolution: true,
      };
    case 'ultra':
      return {
        ...common,
        resolutionScale: 1.15,
        drawDistance: 250,
        shadows: 'pcf',
        trafficDensity: 1,
        pedestrianDensity: 1,
        postEffect: 'bloom',
        textureQuality: 'high',
        fpsTarget: 60,
        dynamicResolution: false,
      };
  }
}

export function resolvedPreset(settings: GraphicsSettings, profile: DeviceProfile): string {
  return settings.preset === 'auto' ? profile.preset : settings.preset;
}
