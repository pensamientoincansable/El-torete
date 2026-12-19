import './style.css';
import './ui/arcade-menu.css';
import { GameApp } from './core/app';
import { logger } from './core/logger';

declare global {
  interface Window {
    /** Marca que el bundle arrancó; la pantalla de arranque de index.html la consulta. */
    __barrioBajoBooted?: boolean;
  }
}

const BOOT_SCREEN_TIMEOUT_MS = 15000;

/** Retira la pantalla de arranque estática definida en index.html. */
function dismissBootScreen(): void {
  window.__barrioBajoBooted = true;
  const screen = document.getElementById('boot-screen');
  if (!screen) return;
  screen.classList.add('is-leaving');
  const remove = (): void => screen.remove();
  screen.addEventListener('transitionend', remove, { once: true });
  window.setTimeout(remove, 400);
}

/** Deja visible en la pantalla de arranque el motivo del fallo. */
function failBootScreen(reason: string): void {
  const screen = document.getElementById('boot-screen');
  if (!screen) return;
  screen.classList.add('is-failed');
  const status = screen.querySelector<HTMLElement>('[data-boot-status]');
  if (status) {
    status.textContent = `No se ha podido iniciar el juego: ${reason}. Recarga la página para intentarlo de nuevo.`;
  }
}

const sceneRoot = document.querySelector<HTMLElement>('#scene-root');
const overlayRoot = document.querySelector<HTMLElement>('#overlay-root');
const errorRoot = document.querySelector<HTMLElement>('#error-root');

if (!sceneRoot || !overlayRoot || !errorRoot) {
  logger.error('Required application roots are missing from index.html');
  failBootScreen('falta el contenedor de la interfaz');
  throw new Error('Required application roots are missing from index.html');
}

// La pantalla de arranque nunca debe quedarse tapando el juego si el init se cuelga.
const bootWatchdog = window.setTimeout(() => {
  if (!window.__barrioBajoBooted) failBootScreen('el arranque ha tardado demasiado');
}, BOOT_SCREEN_TIMEOUT_MS);

const app = new GameApp(sceneRoot, overlayRoot, errorRoot);

void app
  .init()
  .then(() => {
    window.clearTimeout(bootWatchdog);
    dismissBootScreen();
  })
  .catch((error: unknown) => {
    window.clearTimeout(bootWatchdog);
    logger.error('Application boot failed.', error);
    failBootScreen(error instanceof Error ? error.message : String(error));
    window.dispatchEvent(
      new ErrorEvent('error', {
        message: error instanceof Error ? error.message : String(error),
        error,
      }),
    );
  });
