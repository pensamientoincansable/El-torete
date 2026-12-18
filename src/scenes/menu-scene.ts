import type { I18n } from '../core/i18n';
import { SLOTS_PER_CHARACTER } from '../core/save';
import { PLAYABLE_CHARACTERS, type GameSave, type PlayableCharacter } from '../core/types';
import { bindClick } from '../ui/menus';
import portraitMadrilenoUrl from '../assets/personajes/optimized/portrait-madrileno.jpg?url';
import portraitMadrilenaUrl from '../assets/personajes/optimized/portrait-madrilena.jpg?url';

export type ArcadeStage = 'attract' | 'menu' | 'launching';
export type JoystickDirection = 'center' | 'up' | 'down' | 'left' | 'right';

export interface MenuSceneCallbacks {
  onStart: () => void;
  onNewGame: (character: PlayableCharacter) => void;
  onSlots: () => void;
  onSettings: () => void;
  onCredits: () => void;
  /**
   * Recibe la capa de la máquina arcade cuando el jugador elige empezar/continuar partida, para
   * mantenerla por encima mientras `GameScene` carga en paralelo, ampliar la pantalla CRT y
   * desvanecer el efecto retro.
   */
  onLaunchTransition?: (overlay: HTMLElement, triggerZoom: () => void) => void;
}

export interface MenuSceneOptions {
  /** Si es `true`, entra ya ampliado sobre la pantalla y los controles (p. ej. al volver de Ajustes). */
  startZoomed?: boolean;
}

export interface BoxSlice {
  top: number;
  width: number;
  height: number;
}

const PORTRAITS: Record<PlayableCharacter, string> = {
  madrileno: portraitMadrilenoUrl,
  madrilena: portraitMadrilenaUrl,
};

/**
 * Calcula `scale` y `translateY` de la cámara arcade para encuadrar con exactitud cada fase en
 * cualquier relación de aspecto (escritorio 16:9, móvil vertical y móvil apaisado).
 */
export function computeArcadeCamera(
  stage: ArcadeStage,
  viewportW: number,
  viewportH: number,
  cabW: number,
  cabH: number,
  focus: BoxSlice,
  screen: BoxSlice,
): { scale: number; translateY: number } {
  const vw = Math.max(240, viewportW);
  const vh = Math.max(200, viewportH);
  const cw = Math.max(1, cabW);
  const ch = Math.max(1, cabH);

  if (stage === 'attract') {
    const scale = Math.min((vw - 36) / cw, (vh - 28) / ch);
    return { scale: Math.max(0.22, scale), translateY: 0 };
  }

  if (stage === 'menu') {
    const scale = Math.min(
      (vw - 18) / Math.max(1, focus.width),
      (vh - 16) / Math.max(1, focus.height),
    );
    const focusCenterY = focus.top + focus.height * 0.5;
    const clamped = Math.max(0.28, scale);
    return { scale: clamped, translateY: (ch * 0.5 - focusCenterY) * clamped };
  }

  // `launching`: amplía la pantalla CRT hasta cubrir por completo el viewport.
  const scale = Math.max(vw / Math.max(1, screen.width), vh / Math.max(1, screen.height)) * 1.18;
  const screenCenterY = screen.top + screen.height * 0.5;
  return { scale, translateY: (ch * 0.5 - screenCenterY) * scale };
}

/** Mide `top` acumulado de un elemento respecto a su ancestro `ancestor` (sin incluir `transform`). */
function relativeSlice(element: HTMLElement, ancestor: HTMLElement): BoxSlice {
  let top = 0;
  let node: HTMLElement | null = element;
  while (node && node !== ancestor) {
    top += node.offsetTop;
    node = node.offsetParent as HTMLElement | null;
  }
  return {
    top,
    width: element.offsetWidth,
    height: element.offsetHeight,
  };
}

export function mountMenuScene(
  root: HTMLElement,
  i18n: I18n,
  hasSave: boolean,
  callbacks: MenuSceneCallbacks,
  slotCounts: Record<PlayableCharacter, number> = { madrileno: 0, madrilena: 0 },
  options: MenuSceneOptions = {},
): () => void {
  let stage: ArcadeStage = options.startZoomed ? 'menu' : 'attract';
  let selectedCharacter: PlayableCharacter = 'madrileno';
  let activeIndex = 0;
  let disposed = false;
  let launching = false;
  let joyResetTimer = 0;
  let touchActionTimer = 0;
  let btnTimer = 0;

  root.innerHTML = `
    <section
      class="landing landing--menu arcade-stage"
      data-arcade-stage="${stage}"
      aria-label="${i18n.t('arcade.cabinetLabel')}"
    >
      <div class="arcade-room" aria-hidden="true">
        <div class="arcade-room__glow"></div>
        <div class="arcade-room__neighbor arcade-room__neighbor--left"></div>
        <div class="arcade-room__neighbor arcade-room__neighbor--right"></div>
        <div class="arcade-room__floor"></div>
      </div>

      <div class="arcade-camera is-instant" data-arcade-camera>
        <div
          class="arcade-cabinet"
          data-arcade-cabinet
          role="button"
          tabindex="${stage === 'attract' ? '0' : '-1'}"
          aria-label="${i18n.t('arcade.cabinetLabel')}"
        >
          <span class="arcade-cabinet__edge arcade-cabinet__edge--left" aria-hidden="true"></span>
          <span class="arcade-cabinet__edge arcade-cabinet__edge--right" aria-hidden="true"></span>

          <header class="arcade-marquee">
            <span class="arcade-marquee__sub">${i18n.t('arcade.marqueeSub')}</span>
            <h1 class="arcade-marquee__title" data-arcade-marquee>${i18n.t('arcade.marqueeTitle')}</h1>
            <span class="arcade-marquee__stripe" aria-hidden="true"></span>
          </header>

          <div class="arcade-speaker" aria-hidden="true"></div>

          <div class="arcade-focus" data-arcade-focus>
            <div class="arcade-bezel">
              <div class="arcade-screen" data-arcade-screen>
                <!-- Vista 1: pantalla demo frente a la máquina -->
                <div class="arcade-view arcade-view--attract" aria-hidden="${stage !== 'attract'}">
                  <div class="arcade-attract__top">
                    <span>1UP 001985</span>
                    <span>HI-SCORE 850000</span>
                  </div>
                  <div class="arcade-attract__sun" aria-hidden="true"></div>
                  <svg
                    class="arcade-attract__skyline"
                    viewBox="0 0 364 76"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path
                      fill="#120920"
                      d="M0 76V46h22V30h18v16h14V22h10l6-12 6 12h10v24h18V34h26v12h12V18h20v8h12v20h16V26h14V10l8-8 8 8v16h14v20h16V32h24v14h16V20h22v26h14V36h20v40Z"
                    />
                  </svg>
                  <div class="arcade-attract__road" aria-hidden="true"></div>
                  <div class="arcade-attract__hero">
                    <p class="arcade-attract__eyebrow">${i18n.t('arcade.marqueeSub')}</p>
                    <p class="arcade-attract__title">${i18n.t('arcade.marqueeTitle')}</p>
                  </div>
                  <div class="arcade-attract__prompt">
                    <span class="arcade-attract__tap">${i18n.t('arcade.tapToPlay')}</span>
                    <span class="arcade-attract__coin">${i18n.t('arcade.insertCoin')}</span>
                  </div>
                </div>

                <!-- Vista 2: menú principal interactivo dentro del CRT -->
                <div class="arcade-view arcade-view--menu" aria-hidden="${stage !== 'menu'}">
                  <div class="arcade-crt-head">
                    <div class="arcade-crt-head__brand">
                      <strong>${i18n.t('arcade.marqueeTitle')}</strong>
                      <span>${i18n.t('arcade.marqueeSub')}</span>
                    </div>
                    <button
                      type="button"
                      class="arcade-crt-back"
                      data-arcade-zoom-out
                    >← ${i18n.t('arcade.zoomOut')}</button>
                  </div>
                  <nav class="arcade-menu-list" aria-label="${i18n.t('arcade.marqueeTitle')}">
                    <button
                      class="arcade-menu-item is-active"
                      type="button"
                      data-menu-start
                      data-menu-index="0"
                    >
                      <span class="arcade-menu-item__cursor" aria-hidden="true">▸</span>
                      <span>${hasSave ? i18n.t('menu.continue') : i18n.t('menu.start')}</span>
                      <span class="arcade-menu-item__tag">1P</span>
                    </button>
                    <button
                      class="arcade-menu-item"
                      type="button"
                      data-menu-new
                      data-menu-index="1"
                    >
                      <span class="arcade-menu-item__cursor" aria-hidden="true">▸</span>
                      <span>${i18n.t('menu.newGame')}</span>
                    </button>
                    <button
                      class="arcade-menu-item"
                      type="button"
                      data-menu-slots
                      data-menu-index="2"
                    >
                      <span class="arcade-menu-item__cursor" aria-hidden="true">▸</span>
                      <span>${i18n.t('menu.slots')}</span>
                    </button>
                    <button
                      class="arcade-menu-item"
                      type="button"
                      data-menu-settings
                      data-menu-index="3"
                    >
                      <span class="arcade-menu-item__cursor" aria-hidden="true">▸</span>
                      <span>${i18n.t('menu.settings')}</span>
                    </button>
                    <button
                      class="arcade-menu-item"
                      type="button"
                      data-menu-credits
                      data-menu-index="4"
                    >
                      <span class="arcade-menu-item__cursor" aria-hidden="true">▸</span>
                      <span>${i18n.t('credits.title')}</span>
                    </button>
                  </nav>
                  <div class="arcade-crt-foot">
                    <span>${i18n.t('arcade.navHint')}</span>
                    <strong>CR 01</strong>
                  </div>
                </div>

                <!-- Vista 3: carga mientras la pantalla se amplía y desaparece el efecto retro -->
                <div
                  class="arcade-view arcade-view--loading"
                  role="status"
                  aria-live="polite"
                  aria-hidden="true"
                >
                  <div class="arcade-loading__mark" aria-hidden="true">BB<small>1985</small></div>
                  <p class="arcade-loading__title">${i18n.t('loading.title')}</p>
                  <p class="arcade-loading__sub">${i18n.t('loading.subtitle')}</p>
                  <div class="arcade-loading__bar" aria-hidden="true"><span></span></div>
                </div>

                <!-- Capa de efecto retro CRT (se desvanece a opacity: 0 en launching) -->
                <div class="arcade-crt-fx" data-arcade-crt-fx aria-hidden="true"></div>
              </div>
              <div class="arcade-bezel__label" aria-hidden="true">
                <span>COLOR CRT · 15KHZ</span>
                <span>BB-85 STEREO</span>
              </div>
            </div>

            <!-- Panel de control con joysticks y botones -->
            <div class="arcade-deck" data-arcade-deck>
              <div class="arcade-deck__starts">
                <button type="button" class="arcade-start-btn" data-arcade-btn-start aria-label="1P START">1P</button>
                <button type="button" class="arcade-start-btn" tabindex="-1" aria-hidden="true">2P</button>
              </div>
              <div class="arcade-deck__controls">
                <div class="arcade-player-pod">
                  <div
                    class="arcade-stick"
                    data-arcade-joystick="p1"
                    data-joy-dir="center"
                    aria-hidden="true"
                  >
                    <div class="arcade-stick__plate"></div>
                    <button type="button" class="arcade-stick__dir arcade-stick__dir--up" data-joy-step="-1" tabindex="-1" aria-label="▲">▲</button>
                    <button type="button" class="arcade-stick__dir arcade-stick__dir--down" data-joy-step="1" tabindex="-1" aria-label="▼">▼</button>
                    <div class="arcade-stick__dust"></div>
                    <div class="arcade-stick__shaft"></div>
                    <div class="arcade-stick__knob"></div>
                  </div>
                  <div class="arcade-buttons">
                    <button type="button" class="arcade-btn arcade-btn--cyan" data-arcade-btn-a tabindex="-1" aria-label="A">A</button>
                    <button type="button" class="arcade-btn arcade-btn--pink" data-arcade-btn-b tabindex="-1" aria-label="B">B</button>
                  </div>
                </div>
                <div class="arcade-player-pod" aria-hidden="true">
                  <div class="arcade-stick arcade-stick--p2">
                    <div class="arcade-stick__plate"></div>
                    <div class="arcade-stick__dust"></div>
                    <div class="arcade-stick__shaft"></div>
                    <div class="arcade-stick__knob"></div>
                  </div>
                  <div class="arcade-buttons">
                    <button type="button" class="arcade-btn arcade-btn--amber" tabindex="-1"></button>
                    <button type="button" class="arcade-btn arcade-btn--pink" tabindex="-1"></button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Mueble inferior con monedero iluminado -->
          <div class="arcade-lower" aria-hidden="true">
            <div class="arcade-lower__badge">BARRIO BAJO · 1985</div>
            <div class="arcade-coin-door">
              <div class="arcade-coin-slots">
                <span class="arcade-coin-slot">25 PTAS</span>
                <span class="arcade-coin-slot">25 PTAS</span>
              </div>
              <div class="arcade-coin-returns">
                <span></span>
                <i></i>
                <span></span>
              </div>
            </div>
            <div class="arcade-lower__vent"></div>
          </div>
        </div>
      </div>

      <div class="credits-layer" data-credits-layer hidden>
        <div class="dialog-card dialog-card--credits" role="dialog" aria-modal="true" aria-labelledby="credits-title">
          <span class="eyebrow">BB / 1985</span><h2 id="credits-title">${i18n.t('credits.title')}</h2>
          <p>${i18n.t('credits.body')}</p><button class="button button--primary" type="button" data-credits-close>${i18n.t('credits.close')}</button>
        </div>
      </div>
      <div class="credits-layer character-layer" data-character-layer hidden>
        <div class="dialog-card dialog-card--character" role="dialog" aria-modal="true" aria-labelledby="character-title">
          <div class="character-picker__header">
            <div>
              <span class="eyebrow">BB / 1985</span>
              <h2 id="character-title">${i18n.t('character.chooseTitle')}</h2>
            </div>
            <button class="icon-button" type="button" aria-label="${i18n.t('character.cancel')}" data-character-close>×</button>
          </div>
          <p class="character-picker__subtitle">${i18n.t('character.chooseSubtitle')}</p>
          <div class="character-grid" role="radiogroup" aria-label="${i18n.t('character.chooseTitle')}">
            ${PLAYABLE_CHARACTERS.map((id) => {
              const count = slotCounts[id] ?? 0;
              const isSelected = id === selectedCharacter;
              return `
                <button
                  class="character-card ${isSelected ? 'is-selected' : ''}"
                  type="button"
                  role="radio"
                  aria-checked="${isSelected ? 'true' : 'false'}"
                  data-pick-character="${id}"
                >
                  <span class="character-card__portrait">
                    <img src="${PORTRAITS[id]}" alt="${i18n.t('character.' + id)}" width="320" height="400" />
                    <span class="character-card__slots">${i18n.t('character.slotsCount', { used: count, total: SLOTS_PER_CHARACTER })}</span>
                  </span>
                  <span class="character-card__info">
                    <span class="character-card__name">${i18n.t('character.' + id)}</span>
                    <span class="character-card__desc">${i18n.t('character.' + id + '.desc')}</span>
                  </span>
                </button>`;
            }).join('')}
          </div>
          <p class="character-picker__note">${i18n.t('character.singleNote')}</p>
          <div class="character-picker__actions">
            <button class="button button--ghost" type="button" data-character-close>${i18n.t('character.cancel')}</button>
            <button class="button button--primary" type="button" data-character-confirm>
              <span data-character-confirm-label>${i18n.t('character.playAs', { name: i18n.t('character.madrileno') })}</span>
              <span class="button__arrow" aria-hidden="true">↗</span>
            </button>
          </div>
        </div>
      </div>
    </section>`;

  const stageEl = root.querySelector<HTMLElement>('.arcade-stage')!;
  const cameraEl = root.querySelector<HTMLElement>('[data-arcade-camera]')!;
  const cabinetEl = root.querySelector<HTMLElement>('[data-arcade-cabinet]')!;
  const focusEl = root.querySelector<HTMLElement>('[data-arcade-focus]')!;
  const screenEl = root.querySelector<HTMLElement>('[data-arcade-screen]')!;
  const joystickEl = root.querySelector<HTMLElement>('[data-arcade-joystick="p1"]');
  const btnA = root.querySelector<HTMLButtonElement>('[data-arcade-btn-a]');
  const btnB = root.querySelector<HTMLButtonElement>('[data-arcade-btn-b]');
  const btnStart = root.querySelector<HTMLButtonElement>('[data-arcade-btn-start]');
  const menuItems = Array.from(root.querySelectorAll<HTMLButtonElement>('[data-menu-index]'));
  const attractView = root.querySelector<HTMLElement>('.arcade-view--attract');
  const menuView = root.querySelector<HTMLElement>('.arcade-view--menu');
  const loadingView = root.querySelector<HTMLElement>('.arcade-view--loading');
  const characterLayer = root.querySelector<HTMLElement>('[data-character-layer]');
  const confirmLabel = root.querySelector<HTMLElement>('[data-character-confirm-label]');
  const cards = root.querySelectorAll<HTMLButtonElement>('[data-pick-character]');
  const credits = root.querySelector<HTMLElement>('[data-credits-layer]');

  const isDialogOpen = (): boolean =>
    Boolean((characterLayer && !characterLayer.hidden) || (credits && !credits.hidden));

  const applyCamera = (targetStage: ArcadeStage, instant = false): void => {
    const vw = stageEl.clientWidth || window.innerWidth || 1024;
    const vh = stageEl.clientHeight || window.innerHeight || 768;
    const cabW = cabinetEl.offsetWidth || 440;
    const cabH = cabinetEl.offsetHeight || 820;
    const focus = relativeSlice(focusEl, cabinetEl);
    const screen = relativeSlice(screenEl, cabinetEl);
    if (!focus.width || !focus.height) {
      focus.top = 128;
      focus.width = 440;
      focus.height = 448;
    }
    if (!screen.width || !screen.height) {
      screen.top = 148;
      screen.width = 364;
      screen.height = 264;
    }
    const { scale, translateY } = computeArcadeCamera(
      targetStage,
      vw,
      vh,
      cabW,
      cabH,
      focus,
      screen,
    );
    if (instant) cameraEl.classList.add('is-instant');
    cameraEl.style.setProperty('--cam-scale', scale.toFixed(4));
    cameraEl.style.setProperty('--cam-y', `${translateY.toFixed(2)}px`);
    if (instant) {
      void cameraEl.offsetWidth;
      cameraEl.classList.remove('is-instant');
    }
  };

  const setStage = (next: ArcadeStage, instant = false): void => {
    stage = next;
    stageEl.dataset.arcadeStage = next;
    cabinetEl.setAttribute('tabindex', next === 'attract' ? '0' : '-1');
    attractView?.setAttribute('aria-hidden', String(next !== 'attract'));
    menuView?.setAttribute('aria-hidden', String(next !== 'menu'));
    loadingView?.setAttribute('aria-hidden', String(next !== 'launching'));
    applyCamera(next, instant);
    if (next === 'menu' && !isDialogOpen()) {
      window.setTimeout(() => {
        if (!disposed && stage === 'menu' && !isDialogOpen()) {
          menuItems[activeIndex]?.focus({ preventScroll: true });
        }
      }, 120);
    }
  };

  const restingJoyY = (): number => {
    if (menuItems.length <= 1) return 0;
    const mid = (menuItems.length - 1) * 0.5;
    return ((activeIndex - mid) / mid) * 0.42;
  };

  const setJoystickPose = (jx: number, jy: number, dir: JoystickDirection): void => {
    if (!joystickEl) return;
    const dx = jx * 18;
    const dy = -6 + jy * 14;
    const len = Math.max(0.18, Math.min(1.05, Math.hypot(dx, dy) / 28));
    // Limita el giro de la varilla a un arco natural para evitar vueltas bruscas de 180°.
    const ang = Math.atan2(dx, Math.max(4, -dy)) * (180 / Math.PI);
    joystickEl.style.setProperty('--jx', jx.toFixed(3));
    joystickEl.style.setProperty('--jy', jy.toFixed(3));
    joystickEl.style.setProperty('--j-ang', `${ang.toFixed(1)}deg`);
    joystickEl.style.setProperty('--j-len', len.toFixed(3));
    joystickEl.dataset.joyDir = dir;
  };

  const nudgeJoystick = (jx: number, jy: number, dir: JoystickDirection): void => {
    window.clearTimeout(joyResetTimer);
    setJoystickPose(jx, jy, dir);
    joyResetTimer = window.setTimeout(() => {
      if (disposed || launching) return;
      const restY = stage === 'menu' ? restingJoyY() : 0;
      const restDir: JoystickDirection = restY < -0.15 ? 'up' : restY > 0.15 ? 'down' : 'center';
      setJoystickPose(0, restY, restDir);
    }, 190);
  };

  const pressButton = (button: HTMLElement | null): void => {
    if (!button) return;
    window.clearTimeout(btnTimer);
    button.classList.add('is-pressed');
    btnTimer = window.setTimeout(() => button.classList.remove('is-pressed'), 160);
  };

  const setActiveIndex = (nextIndex: number, animateStick = true): void => {
    const count = menuItems.length;
    if (!count) return;
    const wrapped = ((nextIndex % count) + count) % count;
    const delta = wrapped - activeIndex;
    activeIndex = wrapped;
    menuItems.forEach((item, index) => {
      item.classList.toggle('is-active', index === activeIndex);
    });
    if (animateStick && delta !== 0) {
      const goingDown = (delta > 0 && delta < count - 1) || (delta === -(count - 1) && count > 2);
      nudgeJoystick(0, goingDown ? 1 : -1, goingDown ? 'down' : 'up');
    }
  };

  const updateSelection = (character: PlayableCharacter, animateStick = true): void => {
    const changed = selectedCharacter !== character;
    selectedCharacter = character;
    cards.forEach((card) => {
      const active = card.dataset.pickCharacter === character;
      card.classList.toggle('is-selected', active);
      card.setAttribute('aria-checked', active ? 'true' : 'false');
    });
    if (confirmLabel) {
      confirmLabel.textContent = i18n.t('character.playAs', {
        name: i18n.t(`character.${character}`),
      });
    }
    if (animateStick && changed) {
      const left = character === 'madrileno';
      nudgeJoystick(left ? -1 : 1, 0, left ? 'left' : 'right');
    }
  };

  const closePicker = (): void => {
    if (characterLayer) characterLayer.hidden = true;
    menuItems[activeIndex]?.focus({ preventScroll: true });
  };

  const openPicker = (): void => {
    if (!characterLayer) return;
    characterLayer.hidden = false;
    root.querySelector<HTMLButtonElement>('[data-pick-character].is-selected')?.focus();
  };

  const closeCredits = (): void => {
    if (credits) credits.hidden = true;
    menuItems[activeIndex]?.focus({ preventScroll: true });
  };

  const launchGame = (action: () => void): void => {
    if (launching) return;
    launching = true;
    pressButton(btnA);
    if (characterLayer) characterLayer.remove();
    if (credits) credits.remove();
    cleanupListeners();
    if (callbacks.onLaunchTransition) {
      // Mantiene el encuadre actual congelado al mover la capa a `#app`, y en el siguiente frame
      // inicia el zoom total sobre el CRT y el desvanecimiento del efecto retro.
      applyCamera(stage, true);
      stageEl.classList.add('arcade-stage--transition');
      callbacks.onLaunchTransition(stageEl, () => {
        stageEl.dataset.arcadeStage = 'launching';
        attractView?.setAttribute('aria-hidden', 'true');
        menuView?.setAttribute('aria-hidden', 'true');
        loadingView?.setAttribute('aria-hidden', 'false');
        applyCamera('launching', false);
      });
      action();
    } else {
      setStage('launching');
      action();
    }
  };

  const activateCurrent = (): void => {
    if (stage === 'attract') {
      pressButton(btnStart);
      setStage('menu');
      setJoystickPose(0, restingJoyY(), 'up');
      return;
    }
    if (stage !== 'menu' || launching) return;
    pressButton(btnA);
    menuItems[activeIndex]?.click();
  };

  const runWithTouchFeedback = (event: Event, index: number, fn: () => void): void => {
    if (stage !== 'menu' || launching) return;
    const isTouch = 'pointerType' in event && (event as PointerEvent).pointerType === 'touch';
    if (activeIndex !== index) setActiveIndex(index, true);
    pressButton(btnA);
    if (isTouch) {
      window.clearTimeout(touchActionTimer);
      touchActionTimer = window.setTimeout(() => {
        if (!disposed && !launching) fn();
      }, 150);
    } else {
      fn();
    }
  };

  // Clic o toque en la máquina entera (estado attract) → zoom a pantalla y joysticks.
  const onCabinetClick = (event: MouseEvent): void => {
    if (stage !== 'attract' || launching) return;
    event.stopPropagation();
    pressButton(btnStart);
    setStage('menu');
    setJoystickPose(0, restingJoyY(), 'up');
  };
  cabinetEl.addEventListener('click', onCabinetClick);

  root.querySelector('[data-arcade-zoom-out]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    pressButton(btnB);
    setStage('attract');
    nudgeJoystick(0, 0, 'center');
  });

  // Navegación con el joystick y botones físicos del panel de control.
  root.querySelectorAll<HTMLButtonElement>('[data-joy-step]').forEach((dirBtn) => {
    dirBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (stage === 'attract') {
        setStage('menu');
        return;
      }
      if (stage !== 'menu' || isDialogOpen()) return;
      const step = Number(dirBtn.dataset.joyStep) || 0;
      setActiveIndex(activeIndex + step, true);
      menuItems[activeIndex]?.focus({ preventScroll: true });
    });
  });

  if (joystickEl) {
    let dragStartY = 0;
    let dragStartX = 0;
    let dragging = false;
    joystickEl.addEventListener('pointerdown', (event) => {
      if (stage !== 'menu') return;
      dragging = true;
      dragStartX = event.clientX;
      dragStartY = event.clientY;
      joystickEl.setPointerCapture?.(event.pointerId);
    });
    joystickEl.addEventListener('pointermove', (event) => {
      if (!dragging || stage !== 'menu') return;
      const dx = event.clientX - dragStartX;
      const dy = event.clientY - dragStartY;
      if (Math.abs(dy) >= 18) {
        const step = dy > 0 ? 1 : -1;
        dragStartY = event.clientY;
        setActiveIndex(activeIndex + step, true);
        menuItems[activeIndex]?.focus({ preventScroll: true });
      } else if (Math.abs(dx) >= 22 && characterLayer && !characterLayer.hidden) {
        dragStartX = event.clientX;
        updateSelection(dx < 0 ? 'madrileno' : 'madrilena', true);
      }
    });
    const endDrag = (): void => {
      dragging = false;
    };
    joystickEl.addEventListener('pointerup', endDrag);
    joystickEl.addEventListener('pointercancel', endDrag);
  }

  btnA?.addEventListener('click', (event) => {
    event.stopPropagation();
    activateCurrent();
  });
  btnStart?.addEventListener('click', (event) => {
    event.stopPropagation();
    activateCurrent();
  });
  btnB?.addEventListener('click', (event) => {
    event.stopPropagation();
    pressButton(btnB);
    if (characterLayer && !characterLayer.hidden) closePicker();
    else if (credits && !credits.hidden) closeCredits();
    else if (stage === 'menu') {
      setStage('attract');
      nudgeJoystick(0, 0, 'center');
    }
  });

  // Hover/focus sobre cada opción del menú inclina el joystick hacia ella.
  menuItems.forEach((item, index) => {
    item.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse' && stage === 'menu') setActiveIndex(index, true);
    });
    item.addEventListener('focus', () => {
      if (stage === 'menu') setActiveIndex(index, true);
    });
  });

  bindClick(root, '[data-menu-start]', (event) => {
    event.stopPropagation();
    runWithTouchFeedback(event, 0, () => {
      if (hasSave) launchGame(callbacks.onStart);
      else openPicker();
    });
  });
  root.querySelector('[data-menu-new]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    runWithTouchFeedback(event, 1, openPicker);
  });
  root.querySelector('[data-menu-slots]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    runWithTouchFeedback(event, 2, callbacks.onSlots);
  });
  root.querySelector('[data-menu-settings]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    runWithTouchFeedback(event, 3, callbacks.onSettings);
  });
  root.querySelector('[data-menu-credits]')?.addEventListener('click', (event) => {
    event.stopPropagation();
    runWithTouchFeedback(event, 4, () => {
      if (credits) credits.hidden = false;
    });
  });

  cards.forEach((card) => {
    card.addEventListener('click', () => {
      const pick = card.dataset.pickCharacter;
      if (pick === 'madrileno' || pick === 'madrilena') updateSelection(pick, true);
    });
    card.addEventListener('dblclick', () => {
      const pick = card.dataset.pickCharacter;
      if (pick === 'madrileno' || pick === 'madrilena') {
        selectedCharacter = pick;
        launchGame(() => callbacks.onNewGame(selectedCharacter));
      }
    });
  });

  root.querySelectorAll('[data-character-close]').forEach((button) => {
    button.addEventListener('click', closePicker);
  });
  characterLayer?.addEventListener('click', (event) => {
    if (event.target === characterLayer) closePicker();
  });
  root.querySelector('[data-character-confirm]')?.addEventListener('click', () => {
    launchGame(() => callbacks.onNewGame(selectedCharacter));
  });
  root.querySelector('[data-credits-close]')?.addEventListener('click', closeCredits);
  credits?.addEventListener('click', (event) => {
    if (event.target === credits) closeCredits();
  });

  const onKeyDown = (event: KeyboardEvent): void => {
    if (disposed || launching) return;
    if (characterLayer && !characterLayer.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePicker();
      } else if (event.key === 'ArrowLeft' || event.key === 'a' || event.key === 'A') {
        event.preventDefault();
        updateSelection('madrileno', true);
      } else if (event.key === 'ArrowRight' || event.key === 'd' || event.key === 'D') {
        event.preventDefault();
        updateSelection('madrilena', true);
      }
      return;
    }
    if (credits && !credits.hidden) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCredits();
      }
      return;
    }
    if (stage === 'attract') {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        pressButton(btnStart);
        setStage('menu');
        setJoystickPose(0, restingJoyY(), 'up');
      }
      return;
    }
    if (stage === 'menu') {
      if (event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W') {
        event.preventDefault();
        setActiveIndex(activeIndex - 1, true);
        menuItems[activeIndex]?.focus({ preventScroll: true });
      } else if (event.key === 'ArrowDown' || event.key === 's' || event.key === 'S') {
        event.preventDefault();
        setActiveIndex(activeIndex + 1, true);
        menuItems[activeIndex]?.focus({ preventScroll: true });
      } else if (
        (event.key === 'Enter' || event.key === ' ') &&
        document.activeElement !== menuItems[activeIndex]
      ) {
        event.preventDefault();
        activateCurrent();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        pressButton(btnB);
        setStage('attract');
        nudgeJoystick(0, 0, 'center');
      }
    }
  };

  const onResize = (): void => {
    if (disposed || launching) return;
    applyCamera(stage, true);
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);

  const cleanupListeners = (): void => {
    window.clearTimeout(joyResetTimer);
    window.clearTimeout(touchActionTimer);
    window.clearTimeout(btnTimer);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('orientationchange', onResize);
  };

  // Encuadre inicial inmediato (sin salto visual) y pose inicial del joystick.
  applyCamera(stage, true);
  setJoystickPose(0, stage === 'menu' ? restingJoyY() : 0, stage === 'menu' ? 'up' : 'center');
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => {
      if (!disposed && !launching) applyCamera(stage, true);
    });
  }

  return () => {
    disposed = true;
    cleanupListeners();
  };
}

export function slotChapterLabel(i18n: I18n, save: GameSave | null): string {
  return save ? i18n.t('slots.chapter', { number: save.chapter }) : i18n.t('slots.empty');
}
