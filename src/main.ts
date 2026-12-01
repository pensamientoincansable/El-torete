import './style.css';
import { GameApp } from './core/app';
import { logger } from './core/logger';

const sceneRoot = document.querySelector<HTMLElement>('#scene-root');
const overlayRoot = document.querySelector<HTMLElement>('#overlay-root');
const errorRoot = document.querySelector<HTMLElement>('#error-root');

if (!sceneRoot || !overlayRoot || !errorRoot) {
  throw new Error('Required application roots are missing from index.html');
}

const app = new GameApp(sceneRoot, overlayRoot, errorRoot);

void app.init().catch((error: unknown) => {
  logger.error('Application boot failed.', error);
  window.dispatchEvent(
    new ErrorEvent('error', {
      message: error instanceof Error ? error.message : String(error),
      error,
    }),
  );
});
