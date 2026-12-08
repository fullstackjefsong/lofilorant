import * as THREE from 'three';
import type { Physics, RAPIER } from '../engine/physics';

/** [x, z, width(x), depth(z), height] */
type Box = [number, number, number, number, number];

const HALF = 30;
const WALL_H = 5;

// Classic gray-box: mirrored mid walls, lanes and crates for peeks.
const CLASSIC: Box[] = [
  [0, 0, 6, 6, 3],
  [-12, 0, 0.6, 14, 3.5], [12, 0, 0.6, 14, 3.5],
  [-6, -12, 10, 0.6, 3], [6, 12, 10, 0.6, 3],
  [-20, -14, 8, 0.6, 3.5], [20, 14, 8, 0.6, 3.5],
  [-20, 14, 0.6, 8, 3], [20, -14, 0.6, 8, 3],
  [-5, 20, 1.6, 1.6, 1.4], [5, -20, 1.6, 1.6, 1.4],
  [-24, 0, 2, 2, 1.8], [24, 0, 2, 2, 1.8],
  [8, 5, 1.4, 1.4, 1.1], [-8, -5, 1.4, 1.4, 1.1],
  [16, -24, 2.5, 1.5, 2], [-16, 24, 2.5, 1.5, 2],
  [-3, -6, 1.2, 1.2, 1.2], [3, 6, 1.2, 1.2, 1.2],
];
const CLASSIC_SPAWNS = [
  [0, 26, 0], [-10, 26, 0], [10, 26, 0], [0, -26, Math.PI], [-26, 8, -Math.PI / 2], [26, -8, Math.PI / 2],
];

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(arr: T[], rng: () => number) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export class Arena {
  /** Meshes bullets can hit (walls, floor, crates). */
  readonly meshes: THREE.Mesh[] = [];
  readonly waypoints: THREE.Vector3[] = [];
  name = 'Classic';
  seed: number | null = null;
  private readonly group = new THREE.Group();
  private colliders: RAPIER.Collider[] = [];
  private boxes: Box[] = [];
  private botSpawns: THREE.Vector3[] = [];
  private playerSpawns: number[][] = [];
  private readonly geo = new THREE.BoxGeometry(1, 1, 1);

  constructor(private scene: THREE.Scene, private physics: Physics) {
    scene.add(this.group);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.6));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(20, 40, 10);
    scene.add(sun);
  }

  /** null = Classic layout; a number = seeded random symmetric map. */
  build(seed: number | null) {
    for (const c of this.colliders) this.physics.world.removeCollider(c, false);
    this.colliders = [];
    for (const m of this.meshes) (m.material as THREE.Material).dispose();
    this.group.clear();
    this.meshes.length = 0;
    this.seed = seed;

    const rng = mulberry32(seed ?? 7);
    let wall = 0xe8e8e8;
    let crate = 0x9aa3ad;
    let floor = 0x6b6f75;
    let sky = 0xbfc8d2;
    if (seed === null) {
      this.name = 'Classic';
      this.boxes = CLASSIC.slice();
      this.playerSpawns = CLASSIC_SPAWNS;
    } else {
      this.name = `Proc-${seed.toString(36).toUpperCase().padStart(4, '0').slice(-4)}`;
      this.boxes = this.generate(rng);
      const hue = rng();
      wall = new THREE.Color().setHSL(hue, 0.15, 0.85).getHex();
      crate = new THREE.Color().setHSL((hue + 0.5) % 1, 0.35, 0.55).getHex();
      floor = new THREE.Color().setHSL(hue, 0.08, 0.38).getHex();
      sky = new THREE.Color().setHSL((hue + 0.1) % 1, 0.3, 0.75).getHex();
    }
    this.scene.background = new THREE.Color(sky);
    this.scene.fog = new THREE.Fog(sky, 50, 120);

    this.addBox(0, -0.5, 0, HALF * 2, 1, HALF * 2, floor);
    for (const [x, z, w, d] of [[0, -HALF, HALF * 2, 1], [0, HALF, HALF * 2, 1], [-HALF, 0, 1, HALF * 2], [HALF, 0, 1, HALF * 2]])
      this.addBox(x, WALL_H / 2, z, w, WALL_H, d, wall);
    for (const [x, z, w, d, h] of this.boxes) this.addBox(x, h / 2, z, w, h, d, h > 2.4 ? wall : crate);

    this.waypoints.length = 0;
    for (let x = -26; x <= 26; x += 4)
      for (let z = -26; z <= 26; z += 4) if (this.free(x, z, 1)) this.waypoints.push(new THREE.Vector3(x, 0, z));
    this.botSpawns = shuffle(this.waypoints, seed === null ? mulberry32(7) : rng).slice(0, 24);
    if (seed !== null) {
      // Random-map player spawns: free edge points facing the centre.
      this.playerSpawns = shuffle(this.waypoints.filter((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) > 20), rng)
        .slice(0, 6)
        .map((p) => [p.x, p.z, Math.atan2(p.x, p.z)]);
    }
  }

  playerSpawn() {
    const s = this.playerSpawns[(Math.random() * this.playerSpawns.length) | 0] ?? [0, 0, 0];
    return { x: s[0], z: s[1], yaw: s[2] };
  }

  /** Deterministic-by-index spawn among those far from `from`. */
  botSpawn(i: number, from: THREE.Vector3) {
    let list = this.botSpawns.filter((p) => p.distanceTo(from) > 22);
    if (list.length < 4) list = this.botSpawns.slice().sort((a, b) => b.distanceTo(from) - a.distanceTo(from)).slice(0, 8);
    return list[i % list.length].clone();
  }

  randomWaypoint() {
    return this.waypoints[(Math.random() * this.waypoints.length) | 0].clone();
  }

  private free(x: number, z: number, margin: number) {
    return this.boxes.every(([bx, bz, w, d]) => Math.abs(x - bx) > w / 2 + margin || Math.abs(z - bz) > d / 2 + margin);
  }

  private generate(rng: () => number): Box[] {
    const out: Box[] = [];
    const fits = (b: Box, gap: number) =>
      Math.abs(b[0]) + b[2] / 2 < HALF - 2 && Math.abs(b[1]) + b[3] / 2 < HALF - 2 &&
      out.every(([x, z, w, d]) => Math.abs(b[0] - x) > (b[2] + w) / 2 + gap || Math.abs(b[1] - z) > (b[3] + d) / 2 + gap);
    // Point-symmetric pairs keep both halves fair.
    const tryAdd = (b: Box) => {
      const m: Box = [-b[0], -b[1], b[2], b[3], b[4]];
      if (Math.hypot(b[0], b[1]) < 3 || !fits(b, 2.5)) return false;
      out.push(b);
      if (!fits(m, 2.5)) return !!out.pop() && false;
      out.push(m);
      return true;
    };
    if (rng() < 0.6) out.push([0, 0, 3 + rng() * 4, 3 + rng() * 4, 2.6 + rng() * 1.2]);
    for (let n = 0, tries = 0; n < 4 && tries < 200; tries++) {
      const len = 6 + rng() * 9;
      const horiz = rng() < 0.5;
      if (tryAdd([(rng() * 2 - 1) * 22, (rng() * 2 - 1) * 22, horiz ? len : 0.6, horiz ? 0.6 : len, 3 + rng()])) n++;
    }
    for (let n = 0, tries = 0; n < 10 && tries < 400; tries++) {
      const s = 1 + rng() * 1.6;
      if (tryAdd([(rng() * 2 - 1) * 25, (rng() * 2 - 1) * 25, s * (0.8 + rng() * 0.6), s, 1 + rng() * 1.3])) n++;
    }
    return out;
  }

  private addBox(x: number, y: number, z: number, w: number, h: number, d: number, color: number) {
    const m = new THREE.Mesh(this.geo, new THREE.MeshLambertMaterial({ color }));
    m.position.set(x, y, z);
    m.scale.set(w, h, d);
    this.group.add(m);
    this.meshes.push(m);
    this.colliders.push(this.physics.addBox(x, y, z, w / 2, h / 2, d / 2));
  }
}
