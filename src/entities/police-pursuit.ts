import * as THREE from 'three';
import { soundFX } from '../core/sound';

interface HelicopterUnit {
  root: THREE.Group;
  mainRotor: THREE.Mesh;
  tailRotor: THREE.Mesh;
  angle: number;
  cycleTimer: number;
  shotCooldown: number;
}

interface TankUnit {
  root: THREE.Group;
  turret: THREE.Group;
  fireTimer: number;
  angle: number;
}

interface Projectile {
  mesh: THREE.Mesh;
  velocity: THREE.Vector3;
  life: number;
  isMissile: boolean;
}

interface Explosion {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

/** Helicópteros de policía (3+ estrellas) y tanques (5 estrellas). */
export class PolicePursuitSystem {
  readonly root = new THREE.Group();
  private readonly helicopters: HelicopterUnit[] = [];
  private readonly tanks: TankUnit[] = [];
  private readonly projectiles: Projectile[] = [];
  private readonly explosions: Explosion[] = [];

  private readonly bulletGeo = new THREE.BoxGeometry(0.12, 0.12, 0.9);
  private readonly bulletMat = new THREE.MeshBasicMaterial({ color: 0xffe066 });
  private readonly missileGeo = new THREE.CylinderGeometry(0.12, 0.16, 0.95, 6);
  private readonly missileMat = new THREE.MeshStandardMaterial({
    color: 0xff5522,
    emissive: 0xff3300,
    emissiveIntensity: 1.2,
  });
  private readonly explosionGeo = new THREE.SphereGeometry(1, 10, 8);

  constructor() {
    this.missileGeo.rotateX(Math.PI / 2);
    for (let i = 0; i < 2; i += 1) {
      const heli = this.createHelicopter(i * Math.PI);
      heli.root.visible = false;
      this.root.add(heli.root);
      this.helicopters.push(heli);

      const tank = this.createTank(i * Math.PI + Math.PI / 2);
      tank.root.visible = false;
      this.root.add(tank.root);
      this.tanks.push(tank);
    }
  }

  private createHelicopter(angle: number): HelicopterUnit {
    const root = new THREE.Group();
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x1d2b3a, roughness: 0.5 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x76b5d9,
      roughness: 0.2,
      metalness: 0.3,
    });
    const rotorMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 });

    const fuselage = new THREE.Mesh(new THREE.BoxGeometry(1.7, 1.35, 3.8), bodyMat);
    fuselage.position.y = 0.7;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 1.4), glassMat);
    cabin.position.set(0, 0.85, 1.35);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.42, 2.8), bodyMat);
    tail.position.set(0, 0.9, -2.9);

    const mainRotor = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.08, 0.28), rotorMat);
    mainRotor.position.set(0, 1.55, 0);
    const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.1, 0.16), rotorMat);
    tailRotor.position.set(0.24, 1.0, -4.1);

    root.add(fuselage, cabin, tail, mainRotor, tailRotor);
    return {
      root,
      mainRotor,
      tailRotor,
      angle,
      cycleTimer: angle * 0.5,
      shotCooldown: 0,
    };
  }

  private createTank(angle: number): TankUnit {
    const root = new THREE.Group();
    const armorMat = new THREE.MeshStandardMaterial({ color: 0x4b563c, roughness: 0.85 });
    const trackMat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.95 });

    const hull = new THREE.Mesh(new THREE.BoxGeometry(2.8, 1.05, 4.4), armorMat);
    hull.position.y = 0.75;
    const leftTrack = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 4.6), trackMat);
    leftTrack.position.set(-1.35, 0.38, 0);
    const rightTrack = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.75, 4.6), trackMat);
    rightTrack.position.set(1.35, 0.38, 0);

    const turret = new THREE.Group();
    turret.position.set(0, 1.45, 0);
    const turretBody = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.75, 2.1), armorMat);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.15, 2.9, 8), armorMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.05, 1.9);
    turret.add(turretBody, barrel);

    root.add(hull, leftTrack, rightTrack, turret);
    return {
      root,
      turret,
      fireTimer: 1.5,
      angle,
    };
  }

  update(delta: number, playerPosition: THREE.Vector3, heat: number): void {
    const showHelis = heat >= 3;
    const showTanks = heat >= 5;

    // 1. Update helicopters (3+ stars): fire 3s every 5s (2s reload)
    for (let i = 0; i < this.helicopters.length; i += 1) {
      const heli = this.helicopters[i];
      heli.root.visible = showHelis;
      if (!showHelis) continue;

      heli.angle += delta * 0.55;
      const radius = 16 + i * 5;
      const targetX = playerPosition.x + Math.cos(heli.angle) * radius;
      const targetZ = playerPosition.z + Math.sin(heli.angle) * radius;
      heli.root.position.lerp(
        new THREE.Vector3(targetX, 17 + i * 2, targetZ),
        Math.min(1, delta * 2.5),
      );
      heli.root.lookAt(playerPosition.x, 1.2, playerPosition.z);
      heli.mainRotor.rotation.y += delta * 24;
      heli.tailRotor.rotation.x += delta * 28;

      heli.cycleTimer = (heli.cycleTimer + delta) % 5;
      const isFiring = heli.cycleTimer < 3;
      if (isFiring) {
        heli.shotCooldown -= delta;
        if (heli.shotCooldown <= 0) {
          heli.shotCooldown = 0.14;
          this.spawnProjectile(
            heli.root.position.clone().add(new THREE.Vector3(0, -0.5, 0)),
            playerPosition
              .clone()
              .add(
                new THREE.Vector3((Math.random() - 0.5) * 2.5, 0.8, (Math.random() - 0.5) * 2.5),
              ),
            48,
            false,
          );
          soundFX.playMachineGun();
        }
      }
    }

    // 2. Update tanks (5 stars): fire missile every 3 seconds
    for (let i = 0; i < this.tanks.length; i += 1) {
      const tank = this.tanks[i];
      tank.root.visible = showTanks;
      if (!showTanks) continue;

      tank.angle += delta * 0.22;
      const desiredRadius = 22 + i * 4;
      const targetX = playerPosition.x + Math.cos(tank.angle) * desiredRadius;
      const targetZ = playerPosition.z + Math.sin(tank.angle) * desiredRadius;
      tank.root.position.x = THREE.MathUtils.lerp(
        tank.root.position.x,
        targetX,
        Math.min(1, delta * 0.8),
      );
      tank.root.position.z = THREE.MathUtils.lerp(
        tank.root.position.z,
        targetZ,
        Math.min(1, delta * 0.8),
      );
      tank.root.lookAt(targetX, 0, targetZ);
      tank.turret.lookAt(playerPosition.x, 1.2, playerPosition.z);

      tank.fireTimer -= delta;
      if (tank.fireTimer <= 0) {
        tank.fireTimer = 3.0;
        const muzzlePos = new THREE.Vector3(0, 1.5, 2.8).applyMatrix4(tank.root.matrixWorld);
        this.spawnProjectile(
          muzzlePos,
          playerPosition.clone().add(new THREE.Vector3(0, 0.8, 0)),
          32,
          true,
        );
        soundFX.playExplosion();
      }
    }

    // 3. Update projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const proj = this.projectiles[i];
      proj.mesh.position.addScaledVector(proj.velocity, delta);
      proj.life -= delta;
      if (proj.mesh.position.y <= 0.2 || proj.life <= 0) {
        if (proj.isMissile) {
          this.spawnExplosion(proj.mesh.position.clone());
          soundFX.playExplosion();
        }
        this.root.remove(proj.mesh);
        this.projectiles.splice(i, 1);
      }
    }

    // 4. Update explosions
    for (let i = this.explosions.length - 1; i >= 0; i -= 1) {
      const exp = this.explosions[i];
      exp.life -= delta;
      const progress = 1 - exp.life / exp.maxLife;
      exp.mesh.scale.setScalar(0.5 + progress * 3.8);
      (exp.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - progress);
      if (exp.life <= 0) {
        this.root.remove(exp.mesh);
        (exp.mesh.material as THREE.Material).dispose();
        this.explosions.splice(i, 1);
      }
    }
  }

  private spawnProjectile(
    from: THREE.Vector3,
    to: THREE.Vector3,
    speed: number,
    isMissile: boolean,
  ): void {
    const mesh = new THREE.Mesh(
      isMissile ? this.missileGeo : this.bulletGeo,
      isMissile ? this.missileMat : this.bulletMat,
    );
    mesh.position.copy(from);
    mesh.lookAt(to);
    const velocity = to.clone().sub(from).normalize().multiplyScalar(speed);
    this.root.add(mesh);
    this.projectiles.push({ mesh, velocity, life: 2.5, isMissile });
  }

  private spawnExplosion(pos: THREE.Vector3): void {
    const mat = new THREE.MeshBasicMaterial({
      color: 0xff7722,
      transparent: true,
      opacity: 0.9,
    });
    const mesh = new THREE.Mesh(this.explosionGeo, mat);
    mesh.position.copy(pos);
    mesh.position.y = Math.max(0.4, mesh.position.y);
    this.root.add(mesh);
    this.explosions.push({ mesh, life: 0.45, maxLife: 0.45 });
  }

  dispose(): void {
    this.bulletGeo.dispose();
    this.bulletMat.dispose();
    this.missileGeo.dispose();
    this.missileMat.dispose();
    this.explosionGeo.dispose();
  }
}
