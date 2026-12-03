import * as THREE from 'three';
import { animateHumanoid, createHumanoid, type HumanoidRig } from './humanoid';

type MovementInput = { x: number; z: number };

export class PlayerEntity {
  readonly rig: HumanoidRig;
  readonly position: THREE.Vector3;
  private phase = 0;
  private punchTimer = 0;
  private verticalVelocity = 0;
  private jumpHeight = 0;
  private velocityX = 0;
  private velocityZ = 0;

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
    const length = Math.min(1, Math.hypot(movement.x, movement.z));
    const forwardX = -Math.sin(cameraYaw);
    const forwardZ = -Math.cos(cameraYaw);
    const rightX = Math.cos(cameraYaw);
    const rightZ = -Math.sin(cameraYaw);
    const dirX = rightX * movement.x + forwardX * -movement.z;
    const dirZ = rightZ * movement.x + forwardZ * -movement.z;
    const magnitude = Math.hypot(dirX, dirZ) || 1;
    const speed = (running ? 6.4 : 3.9) * length;
    const blend = 1 - Math.exp(-(length > 0.02 ? 10 : 14) * delta);
    this.velocityX += ((dirX / magnitude) * speed - this.velocityX) * blend;
    this.velocityZ += ((dirZ / magnitude) * speed - this.velocityZ) * blend;
    const oldX = this.position.x;
    const oldZ = this.position.z;
    const nextX = oldX + this.velocityX * delta;
    const nextZ = oldZ + this.velocityZ * delta;
    if (canMoveTo(nextX, oldZ)) this.position.x = nextX;
    else this.velocityX = 0;
    if (canMoveTo(this.position.x, nextZ)) this.position.z = nextZ;
    else this.velocityZ = 0;
    const actualSpeed =
      Math.hypot(this.position.x - oldX, this.position.z - oldZ) / Math.max(delta, 0.001);
    if (length > 0.02) {
      const target = Math.atan2(-dirX, -dirZ);
      const difference = Math.atan2(
        Math.sin(target - this.rig.root.rotation.y),
        Math.cos(target - this.rig.root.rotation.y),
      );
      this.rig.root.rotation.y += difference * (1 - Math.exp(-12 * delta));
    }
    this.phase += delta * actualSpeed * 2.1;
    this.punchTimer = Math.max(0, this.punchTimer - delta);
    animateHumanoid(this.rig, this.phase, actualSpeed / 3.9, running, this.punchTimer > 0);
    this.updateJump(delta);
    return actualSpeed * delta;
  }

  punch(): void {
    this.punchTimer = 0.32;
  }

  jump(): void {
    if (this.jumpHeight === 0) this.verticalVelocity = 5.2;
  }

  face(yaw: number): void {
    this.rig.root.rotation.y = yaw;
  }

  setVisible(visible: boolean): void {
    this.rig.root.visible = visible;
  }

  private updateJump(delta: number): void {
    this.verticalVelocity -= 18 * delta;
    this.jumpHeight = Math.max(0, this.jumpHeight + this.verticalVelocity * delta);
    if (this.jumpHeight === 0) this.verticalVelocity = 0;
    this.rig.root.position.y += this.jumpHeight;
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
