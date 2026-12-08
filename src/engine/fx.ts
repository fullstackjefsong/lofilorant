import * as THREE from 'three';

interface Fading {
  obj: THREE.Mesh | THREE.Line;
  life: number;
  max: number;
}

/** Short-lived tracers and impact marks. */
export class Fx {
  private items: Fading[] = [];
  private impactGeo = new THREE.BoxGeometry(0.07, 0.07, 0.07);

  tracers = true;

  constructor(private scene: THREE.Scene) {}

  tracer(from: THREE.Vector3, to: THREE.Vector3, color = 0xfff2a8, life = 0.07) {
    if (!this.tracers) return;
    const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
    const mat = new THREE.LineBasicMaterial({ color, transparent: true });
    this.add(new THREE.Line(geo, mat), life);
  }

  impact(point: THREE.Vector3, color = 0x222222, life = 1.5) {
    const mesh = new THREE.Mesh(this.impactGeo, new THREE.MeshBasicMaterial({ color, transparent: true }));
    mesh.position.copy(point);
    this.add(mesh, life);
  }

  private add(obj: THREE.Mesh | THREE.Line, life: number) {
    this.scene.add(obj);
    this.items.push({ obj, life, max: life });
  }

  update(dt: number) {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.life -= dt;
      const mat = it.obj.material as THREE.Material;
      mat.opacity = Math.max(0, it.life / it.max);
      if (it.life <= 0) {
        this.scene.remove(it.obj);
        if (it.obj instanceof THREE.Line) it.obj.geometry.dispose();
        mat.dispose();
        this.items.splice(i, 1);
      }
    }
  }
}
