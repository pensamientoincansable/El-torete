import type { PostEffect } from '../core/types';

const effectClasses: Record<PostEffect, string | null> = {
  none: null,
  bloom: 'fx-bloom',
  scanlines: 'fx-scanlines',
  vignette: 'fx-vignette',
};

export function applyRetroEffect(element: HTMLElement, effect: PostEffect): void {
  element.classList.remove('fx-bloom', 'fx-scanlines', 'fx-vignette');
  const className = effectClasses[effect];
  if (className) element.classList.add(className);
}
