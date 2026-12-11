import * as THREE from 'three';
import type { Input } from './input';
import { RUN_SPEED, type Player } from './player';
import type { Fx } from './fx';
import { sfx } from './audio';

export type HitPart = 'head' | 'body' | 'legs';

/** Attached to bot hitbox meshes via userData so weapons can resolve damage. */
export interface Hittable {
  hitPart: HitPart;
  ownerId: number;
}

export interface ShotResult {
  ownerId: number | null;
  part: HitPart | null;
  damage: number;
  weapon: string;
  knife?: 'light' | 'heavy';
}

type Part = [number, number, number, number, number, number, number];

interface GunSpec {
  name: string;
  auto: boolean;
  rate: number;
  mag: number;
  reload: number;
  equip: number;
  /** Run speed while holding (m/s). */
  run: number;
  dmg: Record<HitPart, number>;
  /** Per-shot vertical climb in degrees. */
  pattern: number[];
  maxPitch: number;
  /** Standing first-shot error in degrees. */
  base: number;
  alt: 'zoom' | 'burst';
  pitch: number;
  model: Part[];
}

const VANDAL: GunSpec = {
  name: 'Vandal', auto: true, rate: 9.75, mag: 25, reload: 2.5, equip: 1, run: 5.4,
  dmg: { head: 150, body: 40, legs: 30 },
  pattern: [0, 0.25, 0.5, 0.7, 0.85, 0.9, 0.85, 0.7, 0.5, 0.35, 0.25], maxPitch: 6.5, base: 0, alt: 'zoom', pitch: 1,
  model: [
    [0.06, 0.08, 0.42, 0, 0, 0, 0x2b2f36], [0.035, 0.035, 0.22, 0, 0.012, -0.3, 0x1b1e22],
    [0.045, 0.12, 0.07, 0, -0.09, -0.04, 0xff4655], [0.05, 0.1, 0.06, 0, -0.07, 0.15, 0x3a3f47],
    [0.03, 0.04, 0.1, 0, 0.06, 0.02, 0x111111],
  ],
};

const CLASSIC: GunSpec = {
  name: 'Classic', auto: false, rate: 6.75, mag: 12, reload: 1.75, equip: 0.75, run: 5.73,
  dmg: { head: 78, body: 26, legs: 22 },
  pattern: [0.4, 0.7, 0.9, 1, 1.1], maxPitch: 4, base: 0.4, alt: 'burst', pitch: 1.45,
  model: [
    [0.045, 0.06, 0.22, 0, 0, -0.05, 0x3a3f47], [0.04, 0.12, 0.06, 0, -0.08, 0.03, 0x1b1e22],
    [0.02, 0.02, 0.04, 0, 0.04, -0.14, 0xff4655],
  ],
};

const DEG = Math.PI / 180;
const CAMERA_KICK = 0.4;
const HOME = new THREE.Vector3(0.2, -0.19, -0.5);
const ADS_HOME = new THREE.Vector3(0, -0.125, -0.32);

function buildModel(parts: Part[], group: THREE.Group) {
  for (const [w, h, d, x, y, z, c] of parts) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color: c, depthTest: false }));
    m.position.set(x, y, z);
    m.renderOrder = 999;
    group.add(m);
  }
}

class Gun {
  ammo: number;
  reloading = 0;
  shotIndex = 0;
  recoilPitch = 0;
  recoilYaw = 0;
  ads = false;
  private adsT = 0;
  private burst = 0;
  private cooldown = 0;
  private sinceShot = 1;
  private emptyClicked = false;
  private vmKick = 0;
  readonly vm = new THREE.Group();
  private readonly model = new THREE.Group();
  private readonly muzzle = new THREE.Object3D();
  private readonly flash: THREE.Mesh;
  private readonly raycaster = new THREE.Raycaster();

  constructor(readonly spec: GunSpec, private camera: THREE.PerspectiveCamera, private fx: Fx) {
    this.ammo = spec.mag;
    buildModel(spec.model, this.model);
    this.model.scale.setScalar(0.8);
    const tip = spec.model[1][5] - spec.model[1][2] / 2;
    this.flash = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), new THREE.MeshBasicMaterial({ color: 0xffe27a, depthTest: false }));
    this.flash.renderOrder = 1000;
    this.flash.visible = false;
    this.flash.position.set(0, 0.012, tip);
    this.muzzle.position.set(0, 0.012, tip);
    this.model.add(this.flash, this.muzzle);
    this.vm.add(this.model);
  }

  reset() {
    this.ammo = this.spec.mag;
    this.reloading = this.burst = this.shotIndex = this.recoilPitch = this.recoilYaw = 0;
    this.ads = false;
  }

  /** Movement and firing error in degrees. */
  spreadParts(player: Player) {
    const hs = player.horizontalSpeed;
    let move = Math.max(0, Math.min(1, (hs - 1.3) / (this.spec.run - 1.3))) * 5;
    if (!player.grounded) move += 9;
    let fire = this.spec.base + (this.shotIndex >= 2 ? Math.min((this.shotIndex - 1) * 0.3, 2.5) : 0);
    if (this.burst > 0) fire += 2.2;
    const k = (player.crouch > 0.5 ? 0.85 : 1) * (this.ads ? 0.8 : 1);
    return { move: move * k, fire: fire * k };
  }

  startReload() {
    if (this.reloading > 0 || this.ammo === this.spec.mag) return;
    this.reloading = this.spec.reload;
    this.burst = 0;
    sfx.reload(this.spec.reload);
  }

  update(dt: number, input: Input, player: Player, targets: THREE.Object3D[], ready: boolean): ShotResult[] {
    const shots: ShotResult[] = [];
    const s = this.spec;
    this.cooldown -= dt;
    this.sinceShot += dt;
    if (this.sinceShot > (1 / s.rate) * 1.6 && this.burst === 0) {
      const k = Math.exp(-9 * dt);
      this.recoilPitch *= k;
      this.recoilYaw *= k;
      this.shotIndex = Math.max(0, this.shotIndex - dt * 30);
    }
    if (this.reloading > 0) {
      this.reloading -= dt;
      if (this.reloading <= 0) {
        this.reloading = 0;
        this.ammo = s.mag;
        this.shotIndex = 0;
      }
    } else if (ready && input.hit('reload')) this.startReload();

    const wasAds = this.ads;
    this.ads = ready && s.alt === 'zoom' && input.down('alt') && this.reloading === 0 && player.alive;
    if (this.ads !== wasAds) sfx.ads(this.ads);
    if (ready && s.alt === 'burst' && input.hit('alt') && this.cooldown <= 0 && !this.reloading && !this.burst) this.burst = 3;
    if (!input.down('fire')) this.emptyClicked = false;

    let want = ready && (this.burst > 0 || (s.auto ? input.down('fire') : input.hit('fire')));
    while (want && player.alive && this.reloading === 0 && this.cooldown <= 0) {
      if (this.ammo === 0) {
        if (!this.emptyClicked) sfx.empty();
        this.emptyClicked = true;
        this.startReload();
        break;
      }
      shots.push(this.fire(player, targets));
      if (this.burst > 0) {
        this.burst--;
        this.cooldown = Math.max(this.cooldown, -dt) + (this.burst ? 0.06 : 0.45);
      } else this.cooldown = Math.max(this.cooldown, -dt) + 1 / s.rate;
      want = this.burst > 0 || (s.auto && input.down('fire'));
    }

    this.adsT += ((this.ads ? 1 : 0) - this.adsT) * Math.min(1, dt * 16);
    this.vmKick = Math.max(0, this.vmKick - dt * 12);
    const dip = this.reloading > 0 ? Math.sin((1 - this.reloading / s.reload) * Math.PI) * 0.15 : 0;
    this.vm.position.lerpVectors(HOME, ADS_HOME, this.adsT);
    this.vm.position.y -= dip;
    this.vm.position.z += this.vmKick * 0.05 * (1 - this.adsT * 0.6);
    this.vm.rotation.x = this.vmKick * 0.08 + dip * 2;
    this.flash.visible = this.sinceShot < 0.035;
    if (this.flash.visible) this.flash.rotation.z = Math.random() * Math.PI;
    return shots;
  }

  private fire(player: Player, targets: THREE.Object3D[]): ShotResult {
    const { move, fire } = this.spreadParts(player);
    const spread = (move + fire) * DEG;
    const euler = new THREE.Euler(player.pitch + this.recoilPitch * DEG, player.yaw + this.recoilYaw * DEG, 0, 'YXZ');
    const r = Math.tan(Math.sqrt(Math.random()) * spread);
    const a = Math.random() * Math.PI * 2;
    const dir = new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, -1).applyEuler(euler).normalize();

    this.raycaster.set(this.camera.position, dir);
    this.raycaster.far = 300;
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    const end = hit ? hit.point.clone() : this.camera.position.clone().addScaledVector(dir, 300);
    this.fx.tracer(this.muzzle.getWorldPosition(new THREE.Vector3()), end);

    // Recoil advances after the shot so the first bullet goes exactly where aimed.
    const i = Math.floor(this.shotIndex);
    const p = this.spec.pattern;
    const k = this.ads ? 0.85 : 1;
    this.recoilPitch = Math.min(this.spec.maxPitch, this.recoilPitch + (p[i] ?? p[p.length - 1]) * k);
    if (i >= 6) this.recoilYaw += Math.sin(i * 0.55) * 0.55 * k;
    this.shotIndex += 1;
    this.sinceShot = 0;
    this.ammo--;
    this.vmKick = 1;
    sfx.shot(this.spec.pitch);

    const h = hit?.object.userData as Partial<Hittable> | undefined;
    if (h?.hitPart !== undefined && h.ownerId !== undefined) {
      this.fx.impact(end, h.hitPart === 'head' ? 0xffffff : 0xff4655, 0.25);
      return { ownerId: h.ownerId, part: h.hitPart, damage: this.spec.dmg[h.hitPart], weapon: this.spec.name };
    }
    if (hit) this.fx.impact(end);
    return { ownerId: null, part: null, damage: 0, weapon: this.spec.name };
  }
}

class Knife {
  readonly vm = new THREE.Group();
  private readonly model = new THREE.Group();
  private cooldown = 0;
  private swing = 0;
  private dir = 1;
  private pendingHeavy = -1;
  private readonly raycaster = new THREE.Raycaster();

  constructor(private camera: THREE.PerspectiveCamera, private fx: Fx) {
    buildModel([
      [0.03, 0.035, 0.11, 0, 0, 0.05, 0x1b1e22], [0.05, 0.015, 0.02, 0, 0, -0.01, 0xff4655],
      [0.012, 0.045, 0.24, 0, 0.005, -0.13, 0xdfe3e8],
    ], this.model);
    this.model.rotation.set(0.25, 0.25, -0.35);
    this.vm.add(this.model);
    this.vm.position.copy(HOME).add(new THREE.Vector3(0.02, 0.02, 0.08));
  }

  update(dt: number, input: Input, player: Player, targets: THREE.Object3D[], ready: boolean): ShotResult[] {
    this.cooldown -= dt;
    this.swing = Math.max(0, this.swing - dt * 3.2);
    const out: ShotResult[] = [];
    if (this.pendingHeavy >= 0 && (this.pendingHeavy -= dt) < 0) out.push(this.strike(player, targets, true));
    if (ready && player.alive && this.cooldown <= 0) {
      if (input.down('fire')) {
        this.dir = -this.dir;
        this.swing = 1;
        this.cooldown = 0.45;
        sfx.knife(false);
        out.push(this.strike(player, targets, false));
      } else if (input.down('alt')) {
        // Heavy stab has a short wind-up before it connects.
        this.swing = 1;
        this.dir = 0;
        this.cooldown = 1;
        this.pendingHeavy = 0.2;
        sfx.knife(true);
      }
    }
    const s = Math.sin(this.swing * Math.PI);
    this.model.rotation.set(0.25 - (this.dir === 0 ? s * 0.6 : s * 0.3), 0.25 + this.dir * s * 1.1, -0.35 + this.dir * s * 0.8);
    this.model.position.set(-this.dir * s * 0.12, s * 0.03, this.dir === 0 ? -s * 0.18 : 0);
    return out;
  }

  /** Several short rays in a small cone so melee isn't pixel-precise. */
  private strike(player: Player, targets: THREE.Object3D[], heavy: boolean): ShotResult {
    const euler = new THREE.Euler(player.pitch, player.yaw, 0, 'YXZ');
    let wall: THREE.Vector3 | null = null;
    for (const [ox, oy] of [[0, 0], [0.07, 0], [-0.07, 0], [0, 0.06], [0, -0.07]]) {
      const dir = new THREE.Vector3(ox, oy, -1).applyEuler(euler).normalize();
      this.raycaster.set(this.camera.position, dir);
      this.raycaster.far = heavy ? 2.2 : 2.4;
      const hit = this.raycaster.intersectObjects(targets, false)[0];
      const h = hit?.object.userData as Partial<Hittable> | undefined;
      if (h?.ownerId !== undefined && h.hitPart) {
        this.fx.impact(hit!.point, 0xff4655, 0.3);
        return { ownerId: h.ownerId, part: h.hitPart, damage: heavy ? 75 : 50, weapon: 'Knife', knife: heavy ? 'heavy' : 'light' };
      }
      if (hit && !wall) wall = hit.point;
    }
    if (wall) {
      this.fx.impact(wall);
      sfx.knifeWall();
    }
    return { ownerId: null, part: null, damage: 0, weapon: 'Knife', knife: heavy ? 'heavy' : 'light' };
  }
}

/** Primary (Vandal), secondary (Classic) and melee (Knife) with Valorant-style switching. */
export class Arsenal {
  readonly guns: Gun[];
  readonly knife: Knife;
  slot = 0;
  private equipT = 0;
  private equipMax = 1;
  private inspectT = 0;
  private readonly holder = new THREE.Group();

  constructor(camera: THREE.PerspectiveCamera, fx: Fx) {
    this.guns = [new Gun(VANDAL, camera, fx), new Gun(CLASSIC, camera, fx)];
    this.knife = new Knife(camera, fx);
    this.holder.add(this.guns[0].vm, this.guns[1].vm, this.knife.vm);
    camera.add(this.holder);
    this.show();
  }

  get gun(): Gun | null {
    return this.slot < 2 ? this.guns[this.slot] : null;
  }

  get name() {
    return this.gun?.spec.name ?? 'Knife';
  }

  /** Movement speed multiplier relative to knife run speed. */
  get runScale() {
    const g = this.gun;
    return g ? (g.spec.run * (g.ads ? 0.76 : 1)) / RUN_SPEED : 1;
  }

  get zoom() {
    return this.gun?.ads ? 1.25 : 1;
  }

  spreadParts(player: Player) {
    return this.gun?.spreadParts(player) ?? { move: 0, fire: 0 };
  }

  reset() {
    for (const g of this.guns) g.reset();
    this.slot = 0;
    this.equipT = 0;
    this.show();
  }

  equip(slot: number) {
    if (slot === this.slot) return;
    const g = this.gun;
    if (g) {
      g.reloading = 0;
      g.ads = false;
    }
    this.slot = slot;
    this.equipMax = this.equipT = this.gun?.spec.equip ?? 0.75;
    this.inspectT = 0;
    sfx.equip(slot === 2, this.equipMax);
    this.show();
  }

  update(dt: number, input: Input, player: Player, targets: THREE.Object3D[]): ShotResult[] {
    if (player.alive) {
      if (input.hit('primary')) this.equip(0);
      if (input.hit('secondary')) this.equip(1);
      if (input.hit('melee')) this.equip(2);
      if (input.hit('next')) this.equip((this.slot + 1) % 3);
      if (input.hit('prev')) this.equip((this.slot + 2) % 3);
      if (input.hit('inspect') && !this.gun?.reloading) this.inspectT = 2.2;
    }
    if (input.down('fire') || input.down('alt') || input.hit('reload')) this.inspectT = 0;
    this.equipT = Math.max(0, this.equipT - dt);
    this.inspectT = Math.max(0, this.inspectT - dt);
    const ready = this.equipT === 0;
    const g = this.gun;
    const shots = g ? g.update(dt, input, player, targets, ready) : this.knife.update(dt, input, player, targets, ready);
    player.kickPitch = g ? g.recoilPitch * CAMERA_KICK * DEG : 0;
    player.kickYaw = g ? g.recoilYaw * CAMERA_KICK * DEG : 0;

    // Equip flair, t: 0 → 1. Guns rise then get racked; the knife is flipped in hand.
    const t = 1 - this.equipT / this.equipMax;
    const rise = Math.pow(1 - Math.min(1, t / 0.45), 2);
    const rack = t > 0.5 && t < 0.85 ? Math.sin(((t - 0.5) / 0.35) * Math.PI) : 0;
    const spin = this.slot === 2 && this.equipT > 0 ? (1 - Math.pow(1 - Math.min(1, t / 0.8), 3)) * Math.PI * 4 : 0;
    this.knife.vm.rotation.set(spin, 0, 0);
    const ins = Math.sin((1 - this.inspectT / 2.2) * Math.PI) * +(this.inspectT > 0);
    const r = this.slot === 2 ? 0 : rack;
    this.holder.position.set(-ins * 0.12 - r * 0.04, -rise * 0.35 + ins * 0.04 + r * 0.03, r * 0.07);
    this.holder.rotation.set(rise * 0.6 + r * 0.15, ins * 0.9 + r * 0.2, ins * 0.5 + r * 0.55);
    return shots;
  }

  private show() {
    this.guns.forEach((g, i) => (g.vm.visible = i === this.slot));
    this.knife.vm.visible = this.slot === 2;
  }
}
