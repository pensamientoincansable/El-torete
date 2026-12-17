/**
 * Pantalla completa en horizontal.
 *
 * El botón vive en **Ajustes**, no en la barra del HUD: en el móvil la barra está justo donde el
 * pulgar apoya el dedo y el pulsador se comía toques del joystick. Aquí queda una sola función que
 * pide las dos cosas a la vez:
 *
 *  1. **Pantalla completa** (`requestFullscreen`). Sin ella, el navegador del móvil se queda con
 *     su barra de direcciones y el lienzo pierde entre 60 y 90 px de alto.
 *  2. **Bloqueo de orientación** (`screen.orientation.lock('landscape')`). Es lo que hace que el
 *     juego se vea ancho en vez de una columna estirada. No está en todos los navegadores (iOS no
 *     la implementa) y además solo funciona estando ya a pantalla completa, así que se pide
 *     después y su fallo no invalida el paso 1.
 *
 * Las dos cosas pueden fallar y no pasa nada: el juego ya está pensado para el hueco que haya.
 * `isFullscreenSupported` permite esconder la opción en navegadores que no la ofrecen.
 */

interface WebkitFullscreenDocument extends Document {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitFullscreenElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

/** Navegadores en los que `requestFullscreen` existe de verdad. */
export function isFullscreenSupported(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement as WebkitFullscreenElement;
  return Boolean(root.requestFullscreen || root.webkitRequestFullscreen);
}

/** ¿Está el documento a pantalla completa ahora mismo? */
export function isFullscreenActive(): boolean {
  if (typeof document === 'undefined') return false;
  const doc = document as WebkitFullscreenDocument;
  return Boolean(doc.fullscreenElement || doc.webkitFullscreenElement);
}

/** Mantiene sincronizada la clase `is-fullscreen` en `<html>` para ajustar el HUD móvil. */
export function syncFullscreenClass(): boolean {
  const active = isFullscreenActive();
  if (typeof document !== 'undefined') {
    document.documentElement?.classList?.toggle('is-fullscreen', active);
  }
  return active;
}

if (typeof document !== 'undefined') {
  const onDocFullscreenChange = (): void => {
    syncFullscreenClass();
  };
  document.addEventListener?.('fullscreenchange', onDocFullscreenChange);
  document.addEventListener?.('webkitfullscreenchange', onDocFullscreenChange);
  syncFullscreenClass();
}

/**
 * Pide pantalla completa e intenta fijar la orientación horizontal.
 *
 * Devuelve `true` si el navegador aceptó la pantalla completa. La orientación es un extra: si el
 * bloqueo de orientación no existe o el navegador lo rechaza (iOS, o escritorio sin sensor), se
 * ignora en silencio.
 */
export async function enterLandscapeFullscreen(): Promise<boolean> {
  if (!isFullscreenSupported()) return false;
  if (isFullscreenActive()) {
    syncFullscreenClass();
    await lockLandscape();
    return true;
  }
  try {
    const root = document.documentElement as WebkitFullscreenElement;
    if (root.requestFullscreen) {
      await root.requestFullscreen({ navigationUI: 'hide' });
    } else if (root.webkitRequestFullscreen) {
      await root.webkitRequestFullscreen();
    }
  } catch {
    return false;
  }
  syncFullscreenClass();
  await lockLandscape();
  return true;
}

/** Sale de pantalla completa y suelta el bloqueo de orientación si lo había. */
export async function exitFullscreen(): Promise<void> {
  unlockOrientation();
  if (!isFullscreenActive()) {
    syncFullscreenClass();
    return;
  }
  try {
    const doc = document as WebkitFullscreenDocument;
    if (doc.exitFullscreen) {
      await doc.exitFullscreen();
    } else if (doc.webkitExitFullscreen) {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Si el navegador ya la había soltado (Android al girar, por ejemplo), no hay nada que hacer.
  }
  syncFullscreenClass();
}

/**
 * La API de bloqueo de orientación está en borrador: Chrome y Android la traen, iOS no, y la
 * librería de tipos de TypeScript no la declara. Se describe aquí lo mínimo que se usa.
 */
interface LockableOrientation extends ScreenOrientation {
  lock?(orientation: string): Promise<void>;
}

/**
 * Fija la orientación horizontal si el navegador lo permite.
 *
 * `lock` devuelve una promesa que se rechaza cuando el navegador no puede cumplirla, y en algunos
 * navegadores ni siquiera existe: en los dos casos se ignora.
 */
async function lockLandscape(): Promise<void> {
  try {
    const orientation = screen.orientation as LockableOrientation | undefined;
    if (!orientation || typeof orientation.lock !== 'function') return;
    await orientation.lock('landscape');
  } catch {
    // iOS y algunos Android capados: la pantalla completa ya está pedida, esto era un extra.
  }
}

/** Suelta el bloqueo de orientación, sin fallar si no había o no se puede. */
function unlockOrientation(): void {
  try {
    screen.orientation?.unlock?.();
  } catch {
    // Nada que soltar.
  }
}

/**
 * Escucha los cambios de pantalla completa (el usuario puede salir con `Esc`, con el gesto del
 * sistema o girando el móvil). Devuelve la función para dejar de escuchar.
 */
export function onFullscreenChange(listener: (active: boolean) => void): () => void {
  if (typeof document === 'undefined') return () => undefined;
  const handler = (): void => listener(syncFullscreenClass());
  document.addEventListener('fullscreenchange', handler);
  document.addEventListener('webkitfullscreenchange', handler);
  return () => {
    document.removeEventListener('fullscreenchange', handler);
    document.removeEventListener('webkitfullscreenchange', handler);
  };
}
