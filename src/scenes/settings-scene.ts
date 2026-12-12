import type { I18n } from '../core/i18n';
import { displayKey } from '../core/input';
import type {
  DeviceProfile,
  GraphicsSettings,
  InputAction,
  KeyBindings,
  Locale,
} from '../core/types';
import { settingsForPreset } from '../core/quality';
import { isFullscreenSupported, onFullscreenChange } from '../core/fullscreen';

export interface SettingsSceneCallbacks {
  /** El documento está a pantalla completa ahora mismo (lo sabe el navegador, no los ajustes). */
  fullscreen: boolean;
  /** Lo que pidió el jugador la última vez: sirve para volver a pedirlo al entrar. */
  fullscreenPreference: boolean;
  onFullscreenChange: (enabled: boolean) => void;
  onBack: () => void;
  onSettingsChange: (settings: GraphicsSettings) => void;
  onBindingsChange: (bindings: KeyBindings) => void;
  onLocaleChange: (locale: Locale) => void;
}

const actions: Array<{ action: InputAction; label: string }> = [
  { action: 'moveForward', label: 'settings.bindMoveForward' },
  { action: 'moveBackward', label: 'settings.bindMoveBackward' },
  { action: 'moveLeft', label: 'settings.bindMoveLeft' },
  { action: 'moveRight', label: 'settings.bindMoveRight' },
  { action: 'interact', label: 'settings.bindInteract' },
  { action: 'steal', label: 'settings.bindSteal' },
  { action: 'run', label: 'settings.bindRun' },
  { action: 'jump', label: 'settings.bindJump' },
  { action: 'attack', label: 'settings.bindAttack' },
  { action: 'useItem', label: 'settings.bindUseItem' },
];

const locales: Array<{ locale: Locale; labelKey: string }> = [
  { locale: 'es', labelKey: 'language.spanish' },
  { locale: 'fr', labelKey: 'language.french' },
  { locale: 'en', labelKey: 'language.english' },
  { locale: 'pt', labelKey: 'language.portuguese' },
];

export function mountSettingsScene(
  root: HTMLElement,
  i18n: I18n,
  initialSettings: GraphicsSettings,
  initialBindings: KeyBindings,
  locale: Locale,
  profile: DeviceProfile,
  callbacks: SettingsSceneCallbacks,
): () => void {
  let settings = { ...initialSettings };
  let bindings = { ...initialBindings };
  let listeningAction: InputAction | null = null;
  let disposed = false;
  /**
   * Estado de pantalla completa. La fuente de la verdad es el navegador: el usuario puede salir
   * con `Esc` o con el gesto del sistema sin tocar esta pantalla, así que se escucha
   * `fullscreenchange` y se repinta la fila.
   */
  let fullscreen = callbacks.fullscreen;
  const fullscreenSupported = isFullscreenSupported();

  /**
   * Fila de pantalla completa. Se oculta donde el navegador no la ofrece (iOS sin `requestFullscreen`)
   * en vez de enseñar un botón que no hace nada; en ese caso queda la nota del final.
   */
  const fullscreenRow = (): string => {
    if (!fullscreenSupported) {
      return `<div class="settings-tip settings-tip--fullscreen"><span aria-hidden="true">⛶</span><p>${i18n.t('settings.fullscreenUnavailable')}</p></div>`;
    }
    return `
      <div class="settings-field settings-field--fullscreen">
        <span class="settings-field__label">${i18n.t('settings.fullscreen')}<b>${fullscreen ? i18n.t('settings.fullscreenOn') : i18n.t('settings.fullscreenOff')}</b></span>
        <div class="settings-fullscreen-row">
          <button class="button button--ghost settings-fullscreen" type="button" data-fullscreen-toggle aria-pressed="${fullscreen}">${fullscreen ? i18n.t('settings.exitFullscreen') : i18n.t('settings.enterFullscreen')}</button>
          <small>${i18n.t('settings.fullscreenHint')}</small>
        </div>
      </div>`;
  };

  const render = (): void => {
    if (disposed) return;
    const presetLabel = i18n.t(`settings.preset.${profile.preset}`);
    root.innerHTML = `
      <section class="settings-screen">
        <div class="settings-topbar">
          <button class="icon-button" type="button" aria-label="${i18n.t('settings.back')}" data-settings-back>←</button>
          <div><p class="eyebrow">BB / ${i18n.t('ui.systemStamp')}</p><h1>${i18n.t('settings.title')}</h1></div>
          <span class="settings-topbar__status"><i></i>${i18n.t('settings.saved')}</span>
        </div>
        <div class="settings-layout">
          <section class="settings-card settings-card--wide">
            <div class="settings-section-title"><span class="section-index">01</span><div><h2>${i18n.t('settings.graphics')}</h2><p>${i18n.t('settings.recommended', { preset: presetLabel, gpu: profile.gpu })}</p></div></div>
            <div class="settings-grid settings-grid--two">
              ${selectRow(i18n.t('settings.quality'), 'preset', settings.preset, [
                ['auto', i18n.t('settings.preset.auto')],
                ['low', i18n.t('settings.preset.low')],
                ['medium', i18n.t('settings.preset.medium')],
                ['high', i18n.t('settings.preset.high')],
                ['ultra', i18n.t('settings.preset.ultra')],
              ])}
              ${selectRow(i18n.t('settings.shadows'), 'shadows', settings.shadows, [
                ['off', i18n.t('settings.shadows.off')],
                ['basic', i18n.t('settings.shadows.basic')],
                ['pcf', i18n.t('settings.shadows.pcf')],
              ])}
              ${rangeRow(i18n.t('settings.resolution'), 'resolutionScale', settings.resolutionScale, 0.55, 1.2, 0.05, `${Math.round(settings.resolutionScale * 100)}%`)}
              ${rangeRow(i18n.t('settings.brightness'), 'brightness', settings.brightness, 0.6, 1.6, 0.05, `${Math.round(settings.brightness * 100)}%`)}
              ${rangeRow(i18n.t('settings.drawDistance'), 'drawDistance', settings.drawDistance, 70, 260, 5, `${settings.drawDistance} m`)}
              ${rangeRow(i18n.t('settings.traffic'), 'trafficDensity', settings.trafficDensity, 0, 1, 0.05, `${Math.round(settings.trafficDensity * 100)}%`)}
              ${rangeRow(i18n.t('settings.pedestrians'), 'pedestrianDensity', settings.pedestrianDensity, 0, 1, 0.05, `${Math.round(settings.pedestrianDensity * 100)}%`)}
              ${selectRow(i18n.t('settings.post'), 'postEffect', settings.postEffect, [
                ['none', i18n.t('settings.post.none')],
                ['bloom', i18n.t('settings.post.bloom')],
                ['scanlines', i18n.t('settings.post.scanlines')],
                ['vignette', i18n.t('settings.post.vignette')],
              ])}
              ${selectRow(i18n.t('settings.textures'), 'textureQuality', settings.textureQuality, [
                ['low', i18n.t('settings.texture.low')],
                ['high', i18n.t('settings.texture.high')],
              ])}
              ${selectRow(i18n.t('settings.fps'), 'fpsTarget', String(settings.fpsTarget), [
                ['30', i18n.t('settings.fps30')],
                ['60', i18n.t('settings.fps60')],
              ])}
            </div>
            <div class="settings-toggles">
              ${toggleRow(i18n.t('settings.dynamic'), 'dynamicResolution', settings.dynamicResolution)}
              ${toggleRow(i18n.t('settings.debug'), 'debug', settings.debug)}
            </div>
          </section>
          <section class="settings-card settings-card--language">
            <div class="settings-section-title"><span class="section-index">02</span><div><h2>${i18n.t('settings.accessibility')}</h2><p>${i18n.t('settings.language')}</p></div></div>
            <label class="settings-field settings-field--select"><span>${i18n.t('settings.language')}</span><select data-locale>
              ${locales.map(({ locale: value, labelKey }) => `<option value="${value}" ${locale === value ? 'selected' : ''}>${i18n.t(labelKey)}</option>`).join('')}
            </select></label>
            ${fullscreenRow()}
            <div class="settings-tip"><span aria-hidden="true">✦</span><p>${i18n.t('settings.rebindHint')}</p></div>
            <button class="button button--ghost settings-reset" type="button" data-reset>${i18n.t('settings.reset')}</button>
          </section>
          <section class="settings-card settings-card--controls">
            <div class="settings-section-title"><span class="section-index">03</span><div><h2>${i18n.t('settings.controls')}</h2><p>${i18n.t('settings.rebindHint')}</p></div></div>
            <div class="controls-grid">
              ${actions
                .map(
                  ({ action, label }) => `
                    <div class="control-row"><span>${i18n.t(label)}</span><button type="button" class="key-rebind ${listeningAction === action ? 'is-listening' : ''}" data-bind="${action}">${listeningAction === action ? '…' : displayKey(bindings[action])}</button></div>`,
                )
                .join('')}
            </div>
            <button class="button button--ghost settings-reset" type="button" data-default-keys>${i18n.t('settings.defaultKeys')}</button>
          </section>
        </div>
        <footer class="settings-footer"><span>BB / 1985</span><button class="button button--primary" type="button" data-settings-done>${i18n.t('settings.back')} <span aria-hidden="true">↗</span></button></footer>
      </section>`;
    attachHandlers();
  };

  const syncControls = (): void => {
    root
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-setting]')
      .forEach((input) => {
        const key = input.dataset.setting as keyof GraphicsSettings;
        const value = settings[key];
        if (input instanceof HTMLInputElement && input.type === 'checkbox') {
          input.checked = Boolean(value);
        } else {
          input.value = String(value);
        }
        const output = root.querySelector<HTMLElement>(`[data-value-for="${key}"]`);
        if (output) {
          if (
            key === 'resolutionScale' ||
            key === 'trafficDensity' ||
            key === 'pedestrianDensity' ||
            key === 'brightness'
          ) {
            output.textContent = `${Math.round(Number(value) * 100)}%`;
          } else if (key === 'drawDistance') {
            output.textContent = `${value} m`;
          }
        }
      });
  };

  const attachHandlers = (): void => {
    root.querySelector('[data-settings-back]')?.addEventListener('click', callbacks.onBack);
    root.querySelector('[data-settings-done]')?.addEventListener('click', callbacks.onBack);
    root
      .querySelectorAll<HTMLInputElement | HTMLSelectElement>('[data-setting]')
      .forEach((input) => {
        const update = (): void => {
          const key = input.dataset.setting as keyof GraphicsSettings;
          if (key === 'preset') {
            settings = settingsForPreset(input.value as GraphicsSettings['preset'], profile);
            syncControls();
          } else if (input instanceof HTMLInputElement && input.type === 'checkbox') {
            settings = { ...settings, [key]: input.checked };
          } else if (
            key === 'resolutionScale' ||
            key === 'trafficDensity' ||
            key === 'pedestrianDensity'
          ) {
            settings = { ...settings, [key]: Number(input.value) };
          } else if (key === 'drawDistance') {
            settings = { ...settings, drawDistance: Number(input.value) };
          } else if (key === 'brightness') {
            settings = { ...settings, brightness: Number(input.value) };
          } else if (key === 'fpsTarget') {
            settings = { ...settings, fpsTarget: Number(input.value) as 30 | 60 };
          } else if (key === 'shadows' || key === 'postEffect' || key === 'textureQuality') {
            settings = { ...settings, [key]: input.value };
          }
          callbacks.onSettingsChange({ ...settings });
          syncControls();
        };
        input.addEventListener(
          input instanceof HTMLInputElement && input.type === 'range' ? 'input' : 'change',
          update,
        );
      });

    root.querySelector('[data-locale]')?.addEventListener('change', (event) => {
      const nextLocale = (event.currentTarget as HTMLSelectElement).value as Locale;
      callbacks.onLocaleChange(nextLocale);
      i18n.setLocale(nextLocale);
      render();
    });

    root.querySelector('[data-fullscreen-toggle]')?.addEventListener('click', () => {
      callbacks.onFullscreenChange(!fullscreen);
    });

    root.querySelector('[data-reset]')?.addEventListener('click', () => {
      settings = settingsForPreset('auto', profile);
      callbacks.onSettingsChange({ ...settings });
      render();
    });
    root.querySelector('[data-default-keys]')?.addEventListener('click', () => {
      bindings = {
        moveForward: 'KeyW',
        moveBackward: 'KeyS',
        moveLeft: 'KeyA',
        moveRight: 'KeyD',
        interact: 'KeyE',
        steal: 'KeyF',
        run: 'ShiftLeft',
        jump: 'Space',
        attack: 'KeyG',
        useItem: 'KeyQ',
      };
      callbacks.onBindingsChange({ ...bindings });
      render();
    });
    root.querySelectorAll<HTMLButtonElement>('[data-bind]').forEach((button) => {
      button.addEventListener('click', () => {
        listeningAction = button.dataset.bind as InputAction;
        render();
      });
    });
  };

  const onKeyCapture = (event: KeyboardEvent): void => {
    if (!listeningAction) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.code === 'Escape') {
      listeningAction = null;
      render();
      return;
    }
    if (event.code === 'Tab' || event.code === 'Enter') return;
    bindings = { ...bindings, [listeningAction]: event.code };
    listeningAction = null;
    callbacks.onBindingsChange({ ...bindings });
    render();
  };

  window.addEventListener('keydown', onKeyCapture, true);
  // Si el jugador pidió pantalla completa la última vez y el navegador la soltó (al cambiar de
  // pestaña, por ejemplo), se vuelve a pedir al entrar en Ajustes. Es la única forma de que la
  // opción «se recuerde» sin pelearse con el requisito de gesto del navegador.
  if (callbacks.fullscreenPreference && !fullscreen && fullscreenSupported) {
    callbacks.onFullscreenChange(true);
  }
  const stopWatchingFullscreen = onFullscreenChange((active) => {
    if (active === fullscreen) return;
    fullscreen = active;
    if (!disposed) render();
  });
  render();
  return () => {
    disposed = true;
    stopWatchingFullscreen();
    window.removeEventListener('keydown', onKeyCapture, true);
  };
}

function selectRow(
  label: string,
  key: string,
  value: string,
  options: Array<[string, string]>,
): string {
  return `<label class="settings-field settings-field--select"><span>${label}</span><select data-setting="${key}" id="setting-${key}">${options
    .map(
      ([optionValue, title]) =>
        `<option value="${optionValue}" ${value === optionValue ? 'selected' : ''}>${title}</option>`,
    )
    .join('')}</select></label>`;
}

function rangeRow(
  label: string,
  key: string,
  value: number,
  min: number,
  max: number,
  step: number,
  displayValue: string,
): string {
  return `<label class="settings-field settings-field--range"><span class="settings-field__label">${label}<b data-value-for="${key}">${displayValue}</b></span><input data-setting="${key}" type="range" min="${min}" max="${max}" step="${step}" value="${value}"></label>`;
}

function toggleRow(label: string, key: string, checked: boolean): string {
  return `<label class="toggle-row"><span>${label}</span><input data-setting="${key}" type="checkbox" ${checked ? 'checked' : ''}><i aria-hidden="true"></i></label>`;
}
