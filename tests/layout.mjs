/**
 * Comprueba el layout del HUD en los tamaños que de verdad importan.
 *
 * El fallo que motiva este test: en el móvil apaisado, al entrar en **pantalla completa**, el ancho
 * pasa de ~664 a ~844 px y el alto se queda en 320. El menú de pausa medía ~480 px y desbordaba
 * sin scroll, así que los botones de abajo quedaban fuera y el juego se trababa.
 *
 * Aquí se lee `style.css` y se evalúa la cascada con las media queries, para fijar que:
 *  1. En pantalla baja de móvil apaisado, el panel de pausa es compacto (una rejilla) y menor que
 *     la pantalla, y los botones son bajos (no de tablet).
 *  2. El desenfoque de fondo del modal tiene scroll de seguridad, así que nunca se pierde acceso.
 *  3. En escritorio y en móvil vertical no se toca el diseño de siempre.
 */
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const css = readFileSync('src/style.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** Aplana el CSS en reglas { selectors, decls, media }. */
function parse(source) {
  const rules = [];
  let i = 0;
  const mediaStack = [];
  let buffer = '';
  while (i < source.length) {
    const ch = source[i];
    if (ch === '{') {
      const selectorText = buffer.trim();
      buffer = '';
      if (selectorText.startsWith('@media')) {
        mediaStack.push(selectorText.slice(6).trim());
        i += 1;
        continue;
      }
      const close = source.indexOf('}', i);
      const body = source.slice(i + 1, close);
      const decls = {};
      if (!selectorText.startsWith('@')) {
        for (const part of body.split(';')) {
          const colon = part.indexOf(':');
          if (colon === -1) continue;
          const prop = part.slice(0, colon).trim();
          if (prop) decls[prop] = part.slice(colon + 1).trim();
        }
        rules.push({
          selectors: selectorText.split(',').map((s) => s.trim()),
          decls,
          media: mediaStack.length ? mediaStack[mediaStack.length - 1] : null,
        });
      }
      i = close + 1;
      continue;
    }
    if (ch === '}') {
      mediaStack.pop();
      i += 1;
      continue;
    }
    buffer += ch;
    i += 1;
  }
  return rules;
}

/** ¿Casa la media query con este viewport? */
function matches(query, view) {
  return query.split(' and ').every((part) => {
    const q = part.trim();
    if (q === '(pointer: coarse)') return view.coarse;
    if (q === '(pointer: fine)') return !view.coarse;
    let m = q.match(/^\(max-width:\s*(\d+)px\)$/);
    if (m) return view.w <= +m[1];
    m = q.match(/^\(min-width:\s*(\d+)px\)$/);
    if (m) return view.w >= +m[1];
    m = q.match(/^\(max-height:\s*(\d+)px\)$/);
    if (m) return view.h <= +m[1];
    m = q.match(/^\(min-height:\s*(\d+)px\)$/);
    if (m) return view.h >= +m[1];
    m = q.match(/^\(orientation:\s*(landscape|portrait)\)$/);
    if (m) return m[1] === 'landscape' ? view.w > view.h : view.w <= view.h;
    return false;
  });
}

function specificity(selector) {
  const ids = (selector.match(/#[\w-]+/g) ?? []).length;
  const classes = (selector.match(/\.[\w-]+|\[[^\]]+\]|:[\w-]+(?!:)/g) ?? []).length;
  const elements = (selector.match(/(^|[\s>+~])[a-z][\w-]*/g) ?? []).length;
  return ids * 10000 + classes * 100 + elements;
}

const rules = parse(css);

function computed(view, selector, props) {
  const winners = {};
  for (const rule of rules) {
    if (rule.media && !matches(rule.media, view)) continue;
    if (!rule.selectors.includes(selector)) continue;
    const spec = specificity(selector);
    for (const [prop, value] of Object.entries(rule.decls)) {
      if (!props.includes(prop)) continue;
      if (!winners[prop] || spec >= winners[prop].spec) winners[prop] = { value, spec };
    }
  }
  return Object.fromEntries(props.map((prop) => [prop, winners[prop]?.value]));
}

const COARSE_LANDSCAPE = { w: 844, h: 320, coarse: true };
const COARSE_PORTRAIT = { w: 390, h: 664, coarse: true };
const DESKTOP = { w: 1366, h: 768, coarse: false };

// 1) El modal siempre se puede desplazar: ninguna pantalla se queda sin acceso a los botones.
for (const [name, view] of [
  ['paisaje', COARSE_LANDSCAPE],
  ['retrato', COARSE_PORTRAIT],
  ['escritorio', DESKTOP],
]) {
  assert.equal(
    computed(view, '.dialog-shade', ['overflow-y'])['overflow-y'],
    'auto',
    `el modal debe poder desplazarse en ${name}`,
  );
}

// 2) En móvil apaisado y pantalla completa, el menú de pausa es compacto y cabe.
const landscapeCard = computed(COARSE_LANDSCAPE, '.pause-card', [
  'display',
  'grid-template-columns',
  'max-height',
]);
assert.equal(landscapeCard.display, 'grid', 'el menú de pausa debe ser rejilla en apaisado');
assert.match(
  landscapeCard['grid-template-columns'] ?? '',
  /168px/,
  'el menú de pausa debe tener dos columnas en apaisado',
);
const landscapeButton = computed(COARSE_LANDSCAPE, '.pause-actions .button', ['min-height']);
assert.equal(
  landscapeButton['min-height'],
  '34px',
  'los botones del menú de pausa deben ser bajos en apaisado (no de tablet)',
);

// 3) Retrato y escritorio conservan el diseño de siempre.
for (const [name, view] of [
  ['retrato', COARSE_PORTRAIT],
  ['escritorio', DESKTOP],
]) {
  const card = computed(view, '.pause-card', ['display', 'grid-template-columns']);
  assert.equal(card.display, undefined, `${name} no debe recibir el layout compacto`);
  const button = computed(view, '.pause-actions .button', ['min-height']);
  assert.equal(button['min-height'], undefined, `${name} no debe reducir los botones`);
}

// 4) El ajuste de pantalla completa no puede cambiar el diseño de golpe.
//    El caso que fallaba: 664x320 (con barra) contra 844x320 (a pantalla completa).
for (const [selector, props] of [
  ['.settings-layout', ['grid-template-columns', 'margin-top']],
  ['.settings-card', ['padding']],
  ['.pause-card', ['display', 'grid-template-columns']],
  ['.pause-actions .button', ['min-height']],
]) {
  const withBar = { w: 664, h: 320, coarse: true };
  const fullscreen = { w: 844, h: 320, coarse: true };
  const a = computed(withBar, selector, props);
  const b = computed(fullscreen, selector, props);
  assert.deepEqual(
    a,
    b,
    `${selector} debe verse igual con barra del navegador y a pantalla completa`,
  );
}

// 5) En móvil apaisado y pantalla completa (incluso con alto > 540 px en móviles de DPR bajo),
//    los controles táctiles permanecen compactos y el botón de salir no pisa los pedales.
for (const view of [
  { w: 664, h: 320, coarse: true },
  { w: 844, h: 390, coarse: true },
  { w: 915, h: 412, coarse: true },
  { w: 980, h: 552, coarse: true },
]) {
  const stack = computed(view, '.touch-action-stack', ['grid-template-columns', 'width']);
  assert.ok(
    stack['grid-template-columns']?.includes('repeat(3'),
    `en ${view.w}x${view.h} la botonera debe ir en 3 columnas para ocupar menos alto`,
  );
  const action = computed(view, '.touch-action', ['min-height']);
  assert.ok(
    action['min-height']?.startsWith('clamp('),
    `en ${view.w}x${view.h} .touch-action debe usar clamp() compacto (actual: ${action['min-height']})`,
  );
  const pedal = computed(view, '.drive-pedal--throttle', ['width']);
  assert.ok(
    pedal.width?.startsWith('clamp('),
    `en ${view.w}x${view.h} el acelerador no puede quedar en tamaño fijo de tablet`,
  );
  const driveStack = computed(view, '.game-hud.is-driving .touch-action-stack', ['bottom']);
  assert.notEqual(
    driveStack.bottom,
    '0',
    `en ${view.w}x${view.h} el botón de salir no debe solaparse con los pedales (bottom: 0)`,
  );
}

console.log(
  'Layout: modal con desplazamiento, menú de pausa compacto, ajustes iguales a pantalla completa y diseño intacto.',
);
