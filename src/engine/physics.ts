import RAPIER from '@dimforge/rapier3d-compat';

export { RAPIER };

export interface Character {
  body: RAPIER.RigidBody;
  collider: RAPIER.Collider;
  controller: RAPIER.KinematicCharacterController;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export const CAPSULE_RADIUS = 0.35;
export const CAPSULE_HALF = 0.55;
/** Distance from feet to capsule center (total height 1.8 m). */
export const CENTER_OFFSET = CAPSULE_HALF + CAPSULE_RADIUS;

export class Physics {
  world!: RAPIER.World;
  private ray!: RAPIER.Ray;

  async init() {
    await RAPIER.init();
    this.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    this.ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  }

  addBox(x: number, y: number, z: number, hx: number, hy: number, hz: number) {
    return this.world.createCollider(RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(x, y, z));
  }

  createCharacter(x: number, feetY: number, z: number): Character {
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, feetY + CENTER_OFFSET, z),
    );
    const collider = this.world.createCollider(RAPIER.ColliderDesc.capsule(CAPSULE_HALF, CAPSULE_RADIUS), body);
    const controller = this.world.createCharacterController(0.02);
    controller.setUp({ x: 0, y: 1, z: 0 });
    controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
    controller.enableSnapToGround(0.25);
    controller.enableAutostep(0.35, 0.15, false);
    controller.setSlideEnabled(true);
    return { body, collider, controller };
  }

  /** Collide-and-slide a character; returns the applied delta and grounded state. */
  move(ch: Character, dx: number, dy: number, dz: number) {
    ch.controller.computeColliderMovement(ch.collider, { x: dx, y: dy, z: dz });
    const m = ch.controller.computedMovement();
    const t = ch.body.translation();
    ch.body.setNextKinematicTranslation({ x: t.x + m.x, y: t.y + m.y, z: t.z + m.z });
    return { x: m.x, y: m.y, z: m.z, grounded: ch.controller.computedGrounded() };
  }

  teleport(ch: Character, x: number, feetY: number, z: number) {
    const p = { x, y: feetY + CENTER_OFFSET, z };
    ch.body.setTranslation(p, true);
    ch.body.setNextKinematicTranslation(p);
  }

  castRay(o: Vec3, d: Vec3, maxDist: number, exclude?: RAPIER.RigidBody) {
    this.ray.origin = o;
    this.ray.dir = d;
    const hit = this.world.castRay(this.ray, maxDist, true, undefined, undefined, undefined, exclude);
    return hit ? { dist: hit.timeOfImpact, collider: hit.collider } : null;
  }

  step(dt: number) {
    this.world.timestep = dt;
    this.world.step();
  }
}
