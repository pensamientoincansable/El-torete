import * as THREE from 'three';
import { animateHumanoid, createHumanoid, type HumanoidRig } from './humanoid';

type MovementInput = { x: number; z: number };

export class PlayerEntity {
  readonly rig: HumanoidRig;
  readonly position: THREE.Vector3;
  private phase = 0;
  private punchTimer = 0;
  private jumpTimer = 0;

  constructor(position: { x: number; z: number; yaw: number }) {
    this.rig = createHumanoid({ jacket: 0x3b4850, trousers: 0x393540, hair: 0x28252b });
    this.position = this.rig.root.position;
    this.position.set(position.x, 0, position.z);
    this.rig.root.rotation.y = position.yaw;
  }

  move(
    delta: number,
    movement: MovementInput,
    cameraYaw: number,
    running: boolean,
    canMoveTo: (x: number, z: number) => boolean,
  ): number {
    const length = Math.hypot(movement.x, movement.z);
    if (length < 0.02) {
      this.punchTimer = Math.max(0, this.punchTimer - delta);
      animateHumanoid(this.rig, this.phase, 0, false, this.punchTimer > 0);
      this.updateJump(delta);
      return 0;
    }

    const forwardX = -Math.sin(cameraYaw);
    const forwardZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);
    const dirX = rightX * movement.x + forwardX * -movement.z;
    const dirZ = rightZ * movement.x + forwardZ * -movement.z;
    const magnitude = Math.hypot(dirX, dirZ) || 1;
    const normalizedX = dirX / magnitude;
    const normalizedZ = dirZ / magnitude;
    const speed = running ? 6.4 : 3.9;
    const distance = speed * delta;
    const nextX = this.position.x + normalizedX * distance;
    const nextZ = this.position.z + normalizedZ * distance;

    if (canMoveTo(nextX, this.position.z)) this.position.x = nextX;
    if (canMoveTo(this.position.x, nextZ)) this.position.z = nextZ;
    this.rig.root.rotation.y = Math.atan2(-normalizedX, -normalizedZ);
    this.phase += delta * (running ? 13 : 8.5);
    this.punchTimer = Math.max(0, this.punchTimer - delta);
    animateHumanoid(this.rig, this.phase, length, running, this.punchTimer > 0);
    this.updateJump(delta);
    return distance;
  }

  punch(): void {
    this.punchTimer = 0.32;
  }

  jump(): void {
    if (this.jumpTimer <= 0) this.jumpTimer = 0.48;
  }

  face(yaw: number): void {
    this.rig.root.rotation.y = yaw;
  }

  setVisible(visible: boolean): void {
    this.rig.root.visible = visible;
  }

  private updateJump(delta: number): void {
    if (this.jumpTimer <= 0) return;
    const progress = 1 - this.jumpTimer / 0.48;
    this.rig.root.position.y += Math.sin(progress * Math.PI) * 0.74;
    this.jumpTimer = Math.max(0, this.jumpTimer - delta);
  }

  serialize(): { x: number; z: number; yaw: number } {
    return {
      x: this.position.x,
      z: this.position.z,
      yaw: this.rig.root.rotation.y,
    };
  }

  dispose(): void {
    this.rig.root.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        materials.forEach((material) => material.dispose());
      }
    });
  }
}
