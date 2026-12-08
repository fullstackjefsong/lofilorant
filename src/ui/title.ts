import * as THREE from 'three';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Title-screen 3D scene: an original low-poly agent holding a rifle, idling over floating cubes. */
export class TitleScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);
  private agent = new THREE.Group();
  private head = new THREE.Group();
  private cubes: THREE.Mesh[] = [];
  private t = 0;

  constructor() {
    const mat = (color: number, emissive = 0) => new THREE.MeshStandardMaterial({ color, emissive, roughness: 0.7, flatShading: true });
    const jacket = mat(0x1a1d24);
    const dark = mat(0x0c0d10);
    const skin = mat(0xc99a7c);
    const red = mat(0xff4655, 0x5a0d14);
    const glow = mat(0xff4655, 0xff4655);
    const metal = mat(0x2b2f36);

    const box = (w: number, h: number, d: number, m: THREE.Material, p: THREE.Vector3, parent: THREE.Object3D = this.agent) => {
      const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      b.position.copy(p);
      parent.add(b);
      return b;
    };
    // Limb as a box stretched between two points.
    const limb = (a: THREE.Vector3, b: THREE.Vector3, t: number, m: THREE.Material) => {
      const l = box(t, t, a.distanceTo(b), m, a.clone().lerp(b, 0.5));
      l.lookAt(this.agent.localToWorld(b.clone()));
      return l;
    };

    // Legs and boots
    limb(V(-0.14, 0.95, 0), V(-0.2, 0.5, 0.05), 0.17, dark);
    limb(V(-0.2, 0.5, 0.05), V(-0.22, 0.08, 0), 0.15, dark);
    limb(V(0.14, 0.95, 0), V(0.22, 0.5, -0.08), 0.17, dark);
    limb(V(0.22, 0.5, -0.08), V(0.26, 0.08, 0.02), 0.15, dark);
    box(0.17, 0.1, 0.3, metal, V(-0.22, 0.05, 0.05));
    box(0.17, 0.1, 0.3, metal, V(0.26, 0.05, 0.07));
    // Torso, belt, jacket tail, red accents
    box(0.5, 0.6, 0.28, jacket, V(0, 1.3, 0));
    box(0.52, 0.08, 0.3, metal, V(0, 1.0, 0));
    box(0.46, 0.35, 0.06, jacket, V(0, 0.8, -0.13));
    box(0.06, 0.55, 0.02, red, V(0.12, 1.3, 0.15));
    box(0.18, 0.06, 0.3, red, V(-0.3, 1.52, 0));
    // Scarf
    box(0.36, 0.12, 0.32, red, V(0, 1.63, 0));
    box(0.1, 0.5, 0.04, red, V(-0.12, 1.4, -0.2)).rotation.x = 0.25;
    // Head with hood and glowing visor
    this.head.position.set(0, 1.8, 0);
    this.agent.add(this.head);
    box(0.24, 0.26, 0.24, skin, V(0, 0, 0), this.head);
    box(0.3, 0.2, 0.3, dark, V(0, 0.1, -0.03), this.head);
    box(0.26, 0.05, 0.04, glow, V(0, 0.02, 0.13), this.head);
    // Arms holding the rifle across the body
    const shR = V(0.3, 1.52, 0);
    const shL = V(-0.3, 1.52, 0);
    const handR = V(0.12, 1.12, 0.3);
    const handL = V(-0.18, 1.32, 0.42);
    limb(shR, V(0.35, 1.2, 0.12), 0.13, jacket);
    limb(V(0.35, 1.2, 0.12), handR, 0.11, jacket);
    limb(shL, V(-0.36, 1.25, 0.25), 0.13, jacket);
    limb(V(-0.36, 1.25, 0.25), handL, 0.11, jacket);
    box(0.09, 0.09, 0.09, dark, handR);
    box(0.09, 0.09, 0.09, dark, handL);
    // Rifle
    const gun = new THREE.Group();
    gun.position.set(-0.02, 1.25, 0.36);
    gun.rotation.set(0.35, -0.2, 0.75);
    this.agent.add(gun);
    box(0.07, 0.1, 0.75, metal, V(0, 0, 0), gun);
    box(0.04, 0.04, 0.35, dark, V(0, 0.015, 0.52), gun);
    box(0.05, 0.16, 0.08, red, V(0, -0.12, 0.08), gun);
    box(0.06, 0.12, 0.2, metal, V(0, -0.02, -0.42), gun);
    box(0.03, 0.05, 0.12, glow, V(0, 0.08, 0.05), gun);

    this.agent.rotation.y = -0.45;
    this.scene.add(this.agent);

    const cubeMat = [mat(0xff4655, 0x330005), mat(0x111317), mat(0xece8e1)];
    for (let i = 0; i < 14; i++) {
      const s = 0.08 + Math.random() * 0.25;
      const c = new THREE.Mesh(new THREE.BoxGeometry(s, s, s), cubeMat[i % 3]);
      c.position.set((Math.random() - 0.5) * 4, Math.random() * 3, -0.5 - Math.random() * 2);
      c.rotation.set(Math.random() * 3, Math.random() * 3, 0);
      c.userData.speed = 0.2 + Math.random() * 0.5;
      this.cubes.push(c);
      this.scene.add(c);
    }

    this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(2, 3, 4);
    const rim = new THREE.PointLight(0xff4655, 30, 10);
    rim.position.set(-1.5, 2, -1.5);
    const rim2 = new THREE.PointLight(0xff2233, 12, 8);
    rim2.position.set(1.5, 0.5, -1);
    this.scene.add(key, rim, rim2);
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / h;
    // Agent on the right on wide screens; smaller and lower-right on narrow ones.
    const wide = w / h > 1.2;
    const shift = wide ? -0.75 : -0.55;
    this.camera.position.set(shift, 1.25, wide ? 4.6 : 7.5);
    this.camera.lookAt(shift, wide ? 1.15 : 2.3, 0);
    this.camera.updateProjectionMatrix();
  }

  update(dt: number) {
    this.t += dt;
    const t = this.t;
    this.agent.position.y = Math.sin(t * 1.5) * 0.015;
    this.agent.rotation.y = -0.45 + Math.sin(t * 0.4) * 0.08;
    this.head.rotation.set(Math.sin(t * 0.7) * 0.05, Math.sin(t * 0.5) * 0.15, 0);
    for (const c of this.cubes) {
      c.position.y += dt * c.userData.speed;
      if (c.position.y > 3.2) c.position.y = -0.2;
      c.rotation.x += dt * c.userData.speed;
      c.rotation.y += dt * 0.3;
    }
  }
}
