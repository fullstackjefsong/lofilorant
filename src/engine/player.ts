import * as THREE from 'three';
import type { Input } from './input';
import { CENTER_OFFSET, type Character, type Physics } from './physics';
import { sfx } from './audio';

// Tuned toward Valorant's feel: 6.75 m/s run, near-instant stops, strong counter-strafe.
export const RUN_SPEED = 6.75;
const WALK_SPEED = 3.7;
const CROUCH_SPEED = 3.4;
const GROUND_ACCEL = 11;
const AIR_ACCEL = 1.5;
const FRICTION = 9;
const STOP_SPEED = 2.5;
const COUNTER_STRAFE_BOOST = 1.8;
const GRAVITY = 20;
const JUMP_VELOCITY = 6.6;
const STAND_EYE = 1.6;
const CROUCH_EYE = 1.15;
const DEG = Math.PI / 180;

export class Player {
  readonly ch: Character;
  readonly vel = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  /** Visual-only camera kick from recoil (radians). */
  kickPitch = 0;
  kickYaw = 0;
  grounded = false;
  crouch = 0;
  walking = false;
  health = 150;
  alive = true;
  /** Spawn protection seconds; bots hold fire while > 0. */
  protect = 0;
  sensitivity = 0.5;
  /** Extra sensitivity multiplier (ADS / scoped). */
  sensScale = 1;
  invertY = false;
  walkToggle = false;
  crouchToggle = false;
  /** Max run speed multiplier from the held weapon. */
  speedScale = 1;
  crouching = false;
  /** Called with (position, radius) when the player makes audible noise. */
  onNoise: (p: THREE.Vector3, r: number) => void = () => {};
  private jumpBuffer = 0;
  private stepDist = 0;
  private wasGrounded = true;
  private readonly wish = new THREE.Vector3();

  constructor(private physics: Physics, readonly camera: THREE.PerspectiveCamera) {
    this.ch = physics.createCharacter(0, 0, 0);
  }

  get feet() {
    const t = this.ch.body.translation();
    return new THREE.Vector3(t.x, t.y - CENTER_OFFSET, t.z);
  }

  get eyeHeight() {
    return STAND_EYE + (CROUCH_EYE - STAND_EYE) * this.crouch;
  }

  get horizontalSpeed() {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  spawn(x: number, z: number, yaw: number) {
    this.physics.teleport(this.ch, x, 0.05, z);
    this.vel.set(0, 0, 0);
    this.yaw = yaw;
    this.pitch = 0;
    this.health = 150;
    this.alive = true;
    this.protect = 1.5;
    this.crouch = 0;
    this.crouching = this.walking = false;
  }

  look(input: Input) {
    // Valorant sensitivity scale: 0.07° per mouse count × sens.
    const k = this.sensitivity * this.sensScale * 0.07 * DEG;
    this.yaw -= input.mouseDX * k;
    const dy = this.invertY ? -input.mouseDY : input.mouseDY;
    this.pitch = Math.max(-89 * DEG, Math.min(89 * DEG, this.pitch - dy * k));
  }

  update(dt: number, input: Input) {
    if (!this.alive) return;
    this.protect -= dt;
    this.look(input);

    if (this.crouchToggle) {
      if (input.hit('crouch')) this.crouching = !this.crouching;
    } else this.crouching = input.down('crouch');
    if (this.walkToggle) {
      if (input.hit('walk')) this.walking = !this.walking;
    } else this.walking = input.down('walk');
    const crouching = this.crouching;
    this.crouch += ((crouching ? 1 : 0) - this.crouch) * Math.min(1, dt * 14);

    const axes = input.moveAxes();
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    // forward = (-sin, 0, -cos), right = (cos, 0, -sin)
    this.wish.set(axes.x * cos - axes.y * sin, 0, -axes.x * sin - axes.y * cos);
    const wishLen = Math.min(1, this.wish.length());
    if (wishLen > 0) this.wish.normalize();
    const stateSpeed = crouching ? CROUCH_SPEED : this.walking ? WALK_SPEED : RUN_SPEED;
    const maxSpeed = Math.min(stateSpeed, RUN_SPEED * this.speedScale) * wishLen;

    if (input.hit('jump')) this.jumpBuffer = 0.12;
    this.jumpBuffer -= dt;

    if (this.grounded) {
      this.applyFriction(dt);
      let accel = GROUND_ACCEL;
      // Counter-strafing: pressing against current velocity bites much harder.
      if (wishLen > 0 && this.vel.x * this.wish.x + this.vel.z * this.wish.z < 0) accel *= COUNTER_STRAFE_BOOST;
      this.accelerate(maxSpeed, accel, dt);
      if (this.jumpBuffer > 0) {
        this.vel.y = JUMP_VELOCITY;
        this.grounded = false;
        this.jumpBuffer = 0;
        sfx.jump();
      }
    } else {
      this.accelerate(Math.min(maxSpeed, RUN_SPEED), AIR_ACCEL, dt);
    }
    this.vel.y -= GRAVITY * dt;

    const want = this.vel.clone().multiplyScalar(dt);
    const m = this.physics.move(this.ch, want.x, want.y, want.z);
    if (dt > 0) {
      // Keep velocity consistent with what actually happened (no speed build-up into walls).
      this.vel.x = m.x / dt;
      this.vel.z = m.z / dt;
    }
    if (this.vel.y > 0 && m.y < want.y * 0.5) this.vel.y = 0;
    this.grounded = m.grounded && this.vel.y <= 0;
    if (this.grounded) this.vel.y = 0;

    if (this.grounded && !this.wasGrounded) {
      sfx.land();
      this.onNoise(this.feet, 10);
    }
    this.wasGrounded = this.grounded;

    // Footsteps only when running (shift-walk and crouch are silent, like Valorant).
    const hs = this.horizontalSpeed;
    if (this.grounded && !this.walking && !crouching && hs > 4.5) {
      this.stepDist += hs * dt;
      if (this.stepDist > 2.4) {
        this.stepDist = 0;
        sfx.step();
        this.onNoise(this.feet, 14);
      }
    }
  }

  /** Call after physics.step so the camera uses this frame's resolved position. */
  syncCamera() {
    const f = this.feet;
    this.camera.position.set(f.x, f.y + this.eyeHeight, f.z);
    this.camera.rotation.set(this.pitch + this.kickPitch, this.yaw + this.kickYaw, 0, 'YXZ');
  }

  damage(amount: number) {
    if (!this.alive) return false;
    this.health = Math.max(0, this.health - amount);
    if (this.health <= 0) this.alive = false;
    return !this.alive;
  }

  private applyFriction(dt: number) {
    const speed = Math.hypot(this.vel.x, this.vel.z);
    if (speed < 0.05) {
      this.vel.x = this.vel.z = 0;
      return;
    }
    const drop = Math.max(speed, STOP_SPEED) * FRICTION * dt;
    const s = Math.max(0, speed - drop) / speed;
    this.vel.x *= s;
    this.vel.z *= s;
  }

  private accelerate(wishSpeed: number, accel: number, dt: number) {
    if (wishSpeed <= 0) return;
    const current = this.vel.x * this.wish.x + this.vel.z * this.wish.z;
    const add = wishSpeed - current;
    if (add <= 0) return;
    const a = Math.min(add, accel * Math.max(wishSpeed, RUN_SPEED * 0.5) * dt);
    this.vel.x += this.wish.x * a;
    this.vel.z += this.wish.z * a;
  }
}
