import * as THREE from 'three';

interface ParticleItem {
  active: boolean;
  sprite: THREE.Sprite;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  gravity: number;
}

function createRadialTexture(innerColor: string, midColor: string, outerColor: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 62);
  grad.addColorStop(0, innerColor);
  grad.addColorStop(0.42, midColor);
  grad.addColorStop(1, outerColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ParticleSystem {
  public readonly group = new THREE.Group();
  private pool: ParticleItem[] = [];
  private steamTex: THREE.CanvasTexture;
  private emberTex: THREE.CanvasTexture;
  private sparkTex: THREE.CanvasTexture;

  constructor(maxParticles = 240) {
    this.steamTex = createRadialTexture('rgba(248,250,252,0.92)', 'rgba(226,232,238,0.45)', 'rgba(226,232,238,0)');
    this.emberTex = createRadialTexture('rgba(255,238,160,1)', 'rgba(255,108,24,0.7)', 'rgba(255,60,0,0)');
    this.sparkTex = createRadialTexture('rgba(235,248,255,1)', 'rgba(86,186,255,0.85)', 'rgba(30,100,255,0)');

    for (let i = 0; i < maxParticles; i++) {
      const mat = new THREE.SpriteMaterial({
        map: this.steamTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.group.add(sprite);
      this.pool.push({
        active: false,
        sprite,
        velocity: new THREE.Vector3(),
        age: 0,
        maxAge: 1,
        startScale: 0.2,
        endScale: 1,
        baseOpacity: 0.6,
        gravity: 0,
      });
    }
  }

  private acquire(): ParticleItem | null {
    for (const item of this.pool) {
      if (!item.active) return item;
    }
    return null;
  }

  public spawnSteam(
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    options?: {
      startScale?: number;
      endScale?: number;
      maxAge?: number;
      opacity?: number;
      tint?: number;
    }
  ): void {
    const item = this.acquire();
    if (!item) return;
    item.active = true;
    item.age = 0;
    item.maxAge = options?.maxAge ?? 1.8 + Math.random() * 0.8;
    item.startScale = options?.startScale ?? 0.25;
    item.endScale = options?.endScale ?? 1.65;
    item.baseOpacity = options?.opacity ?? 0.65;
    item.gravity = 0.25;
    item.velocity.copy(vel);

    item.sprite.position.copy(pos);
    item.sprite.scale.setScalar(item.startScale);
    item.sprite.material.map = this.steamTex;
    item.sprite.material.color.setHex(options?.tint ?? 0xf3f5f8);
    item.sprite.material.blending = THREE.NormalBlending;
    item.sprite.material.opacity = item.baseOpacity;
    item.sprite.visible = true;
  }

  public spawnEmber(pos: THREE.Vector3, vel: THREE.Vector3): void {
    const item = this.acquire();
    if (!item) return;
    item.active = true;
    item.age = 0;
    item.maxAge = 0.5 + Math.random() * 0.45;
    item.startScale = 0.07 + Math.random() * 0.05;
    item.endScale = 0.02;
    item.baseOpacity = 0.95;
    item.gravity = 0.4;
    item.velocity.copy(vel);

    item.sprite.position.copy(pos);
    item.sprite.scale.setScalar(item.startScale);
    item.sprite.material.map = this.emberTex;
    item.sprite.material.color.setHex(0xffffff);
    item.sprite.material.blending = THREE.AdditiveBlending;
    item.sprite.material.opacity = 1;
    item.sprite.visible = true;
  }

  public spawnElectricSpark(pos: THREE.Vector3, vel: THREE.Vector3, scale = 0.28): void {
    const item = this.acquire();
    if (!item) return;
    item.active = true;
    item.age = 0;
    item.maxAge = 0.16 + Math.random() * 0.12;
    item.startScale = scale;
    item.endScale = scale * 0.25;
    item.baseOpacity = 1;
    item.gravity = -1.6;
    item.velocity.copy(vel);

    item.sprite.position.copy(pos);
    item.sprite.scale.setScalar(item.startScale);
    item.sprite.material.map = this.sparkTex;
    item.sprite.material.color.setHex(0xffffff);
    item.sprite.material.blending = THREE.AdditiveBlending;
    item.sprite.material.opacity = 1;
    item.sprite.visible = true;
  }

  public update(dt: number, worldWindX: number): void {
    for (const item of this.pool) {
      if (!item.active) continue;
      item.age += dt;
      if (item.age >= item.maxAge) {
        item.active = false;
        item.sprite.visible = false;
        continue;
      }

      const t = item.age / item.maxAge;
      item.velocity.y += item.gravity * dt;
      // Steam trails backward smoothly at train speed while dissipating
      item.sprite.position.x += (item.velocity.x + worldWindX) * dt;
      item.sprite.position.y += item.velocity.y * dt;
      item.sprite.position.z += item.velocity.z * dt;

      const s = item.startScale + (item.endScale - item.startScale) * t;
      item.sprite.scale.setScalar(s);
      item.sprite.material.opacity = item.baseOpacity * (1 - t * t);
    }
  }

  public clear(): void {
    for (const item of this.pool) {
      item.active = false;
      item.sprite.visible = false;
    }
  }

  public dispose(): void {
    this.steamTex.dispose();
    this.emberTex.dispose();
    this.sparkTex.dispose();
    for (const item of this.pool) {
      item.sprite.material.dispose();
    }
  }
}
