import type { InputAction, KeyBindings } from './types';

type Movement = { x: number; z: number };

/** Combina teclado, ratón y controles táctiles sin depender del tipo de dispositivo. */
export class InputManager {
  private readonly held = new Set<InputAction>();
  private readonly pressed = new Set<InputAction>();
  private readonly pressedCodes = new Set<string>();
  private bindings: KeyBindings;
  private virtualX = 0;
  private virtualZ = 0;
  private lookX = 0;
  private lookY = 0;
  private pedalThrottle = 0;
  private pedalBrake = 0;
  private enabled = true;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (!this.enabled || this.isTypingTarget(event.target)) return;
    if (!event.repeat) this.pressedCodes.add(event.code);
    const action = this.actionForCode(event.code);
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) this.pressed.add(action);
    this.held.add(action);
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.pressedCodes.delete(event.code);
    const action = this.actionForCode(event.code);
    if (action) this.held.delete(action);
  };

  private readonly onBlur = (): void => this.clear();

  constructor(bindings: KeyBindings) {
    this.bindings = { ...bindings };
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
  }

  setBindings(bindings: KeyBindings): void {
    this.bindings = { ...bindings };
    this.clear();
  }

  getBindings(): KeyBindings {
    return { ...this.bindings };
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) this.clear();
  }

  movement(): Movement {
    let x = Number(this.held.has('moveRight')) - Number(this.held.has('moveLeft'));
    let z = Number(this.held.has('moveBackward')) - Number(this.held.has('moveForward'));
    x += this.virtualX;
    z += this.virtualZ;
    const length = Math.hypot(x, z);
    if (length > 1) {
      x /= length;
      z /= length;
    }
    return { x, z };
  }

  isDown(action: InputAction): boolean {
    return this.held.has(action);
  }

  consume(action: InputAction): boolean {
    const result = this.pressed.has(action);
    this.pressed.delete(action);
    return result;
  }

  consumeCode(code: string): boolean {
    const result = this.pressedCodes.has(code);
    this.pressedCodes.delete(code);
    return result;
  }

  setVirtualAction(action: InputAction, down: boolean): void {
    if (!this.enabled) return;
    if (down && !this.held.has(action)) this.pressed.add(action);
    if (down) this.held.add(action);
    else this.held.delete(action);
  }

  setVirtualMovement(x: number, z: number): void {
    this.virtualX = Math.max(-1, Math.min(1, x));
    this.virtualZ = Math.max(-1, Math.min(1, z));
  }

  /** Stick derecho táctil: deflexión normalizada (-1..1) que gira la cámara a velocidad proporcional. */
  setVirtualLook(x: number, y: number): void {
    this.lookX = Math.max(-1, Math.min(1, x));
    this.lookY = Math.max(-1, Math.min(1, y));
  }

  look(): { x: number; y: number } {
    return { x: this.lookX, y: this.lookY };
  }

  setVirtualPedals(throttle: number, brake: number): void {
    this.pedalThrottle = Math.max(0, Math.min(1, throttle));
    this.pedalBrake = Math.max(0, Math.min(1, brake));
  }

  driving(): { throttle: number; brake: number } {
    return { throttle: this.pedalThrottle, brake: this.pedalBrake };
  }

  clear(): void {
    this.held.clear();
    this.pressed.clear();
    this.pressedCodes.clear();
    this.virtualX = 0;
    this.virtualZ = 0;
    this.lookX = 0;
    this.lookY = 0;
    this.pedalThrottle = 0;
    this.pedalBrake = 0;
  }

  dispose(): void {
    this.clear();
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
  }

  private actionForCode(code: string): InputAction | undefined {
    return (Object.keys(this.bindings) as InputAction[]).find(
      (action) => this.bindings[action] === code,
    );
  }

  private isTypingTarget(target: EventTarget | null): boolean {
    return (
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
    );
  }
}

export function displayKey(code: string): string {
  if (code === 'Space') return 'SPACE';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.endsWith('Left') || code.endsWith('Right')) return code.replace(/Left|Right/, '');
  return code.replace('Arrow', '');
}
