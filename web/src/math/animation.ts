/**
 * 6-DOF SO(4) Motion & Physics Engine.
 * Ported from animation.C / animation.h (Fritz Obermeyer, 2001-2007).
 */

import {
  mat4AddInPlace,
  mat4Copy,
  mat4Create,
  mat4Identity,
  mat4MakeAsym,
  mat4MakeOrtho,
  mat4Mult,
  mat4Rot,
  mat4ScaleInPlace,
  mat4SubInPlace,
  mat4Transpose,
  mat4Zero,
  randAsymMat4,
  type Mat4,
} from "./linalg.ts";

const SPEED_FACTOR = 1.5;
const ACCEL_FACTOR = 4.0;
const MIN_RADIUS = 0.1;
const MAX_RADIUS = 100.0;

export const TWIST_ANGLE = 0.0625;

export class Animator {
  // Position, equilibrium center, angular velocity, equilibrium velocity
  readonly theta: Mat4 = mat4Create();
  readonly theta0: Mat4 = mat4Create();
  readonly omega: Mat4 = mat4Create();
  readonly omega0: Mat4 = mat4Create();
  readonly alpha0: Mat4 = mat4Create(); // mouse drag impulse
  readonly alpha1: Mat4 = mat4Create(); // continuous force

  private readonly tmp1: Mat4 = mat4Create();
  private readonly tmp2: Mat4 = mat4Create();
  private readonly delta: Mat4 = mat4Create();

  visRad0 = 1.0;
  visRad = 1.0;
  time = 0.0;
  speed = 1.0;

  // Physics constants matching animation.C
  private readonly noise0 = 0.005;
  private readonly noise1 = 0.0005;
  private readonly decay0 = 0.05;
  private readonly decay1 = 0.5;
  private readonly decay2 = 10.0;
  private readonly decay3 = 0.3;
  private readonly strength0 = 2.0;
  private readonly strength1 = 0.1;
  private readonly strengthC = 4.0;

  stopped = true; // high drag ("brakes")
  centered = false; // spring to center
  flying = false;
  drifting = false; // zero drag

  dragChannels = 0; // bitmask of active drag channels (1, 2, 4)
  channelShift = 0;
  private dragX = 0;
  private dragY = 0;

  constructor() {
    this.reset(false);
  }

  twistTheta(twist: number, out: Mat4): Mat4 {
    mat4Rot(2, 0, twist, this.tmp1);
    mat4Mult(this.tmp1, this.theta, out);
    return out;
  }

  toggleStopped(): void {
    if (this.stopped) mat4Copy(this.omega, this.omega0);
    else mat4Zero(this.omega0);
    this.stopped = !this.stopped;
  }

  toggleDrifting(): void {
    this.drifting = !this.drifting;
  }

  toggleCentered(): void {
    this.centered = !this.centered;
  }

  accelFwd(dv = 0.05): void {
    this.omega[2 * 4 + 3] += dv;
    this.omega[3 * 4 + 2] -= dv;
  }

  toggleFlying(): void {
    this.flying = !this.flying;
    this.drifting = this.flying;
    if (this.flying) this.accelFwd();
  }

  shiftChannels(): void {
    this.channelShift = (this.channelShift + 1) % 3;
  }

  slowDown(): void {
    this.speed /= 1.5;
  }

  speedUp(): void {
    this.speed *= 1.5;
  }

  resetPos(): void {
    mat4Identity(this.theta);
    mat4Identity(this.theta0);
  }

  resetVeloc(): void {
    mat4Zero(this.omega);
    mat4Zero(this.omega0);
  }

  resetAccel(): void {
    mat4Zero(this.alpha0);
    mat4Zero(this.alpha1);
  }

  reset(stateOnly = false): void {
    this.time = 0;
    this.resetPos();
    this.resetVeloc();
    this.resetAccel();
    this.speed = 1.0;

    if (!stateOnly) {
      this.stopped = true;
      this.centered = false;
      this.flying = false;
      this.drifting = false;
    }

    if (this.flying) this.accelFwd();
  }

  setRadius0(rad: number): void {
    this.visRad0 = rad;
    this.setRadius(rad);
  }

  setRadius(rad: number): void {
    this.visRad = Math.max(MIN_RADIUS, Math.min(MAX_RADIUS, rad));
  }

  zoom(factor: number): void {
    this.setRadius(this.visRad * factor);
  }

  setCenter(): void {
    mat4Copy(this.theta, this.theta0);
  }

  invert(): void {
    mat4ScaleInPlace(this.theta0, -1.0);
  }

  setDrag(x: number, y: number): void {
    this.dragX = x / this.visRad;
    this.dragY = y / this.visRad;
    if (this.flying) this.resetAccel();
  }

  rotDrag(x: number, y: number): void {
    const dx = x - this.visRad * this.dragX;
    const dy = y - this.visRad * this.dragY;
    this.setDrag(x, y);

    const rotScale = 1.0 / this.visRad;
    const transScale = 2.0 / (1.0 + this.visRad * this.visRad);

    const channels =
      ((this.dragChannels << this.channelShift) |
        (this.dragChannels >> (3 - this.channelShift))) &
      7;

    if (!this.flying) {
      if (channels & 1) {
        this.alpha0[0 * 4 + 2] += dx * rotScale;
        this.alpha0[2 * 4 + 0] -= dx * rotScale;
        this.alpha0[1 * 4 + 2] += dy * rotScale;
        this.alpha0[2 * 4 + 1] -= dy * rotScale;
      }
      if (channels & 2) {
        this.alpha0[0 * 4 + 1] += dx * rotScale;
        this.alpha0[1 * 4 + 0] -= dx * rotScale;
        this.alpha0[3 * 4 + 2] += dy * transScale;
        this.alpha0[2 * 4 + 3] -= dy * transScale;
      }
      if (channels & 4) {
        this.alpha0[0 * 4 + 3] += dx * transScale;
        this.alpha0[3 * 4 + 0] -= dx * transScale;
        this.alpha0[1 * 4 + 3] += dy * transScale;
        this.alpha0[3 * 4 + 1] -= dy * transScale;
      }
    } else {
      if (channels & 1) {
        this.alpha0[0 * 4 + 2] += dx * rotScale;
        this.alpha0[2 * 4 + 0] -= dx * rotScale;
        this.alpha0[1 * 4 + 2] += dy * rotScale;
        this.alpha0[2 * 4 + 1] -= dy * rotScale;
      }
      if (channels & 2) {
        this.alpha0[0 * 4 + 3] += dx * transScale;
        this.alpha0[3 * 4 + 0] -= dx * transScale;
        this.alpha0[1 * 4 + 3] += dy * transScale;
        this.alpha0[3 * 4 + 1] -= dy * transScale;
      }
      if (channels & 4) {
        this.alpha0[0 * 4 + 1] -= dx * rotScale;
        this.alpha0[1 * 4 + 0] += dx * rotScale;
        this.alpha0[3 * 4 + 2] -= dy * transScale;
        this.alpha0[2 * 4 + 3] += dy * transScale;
      }
    }
  }

  /** Give the polytope a gentle initial ambient drift on startup. */
  kickAmbientDrift(): void {
    this.omega[0 * 4 + 2] = 0.14;
    this.omega[2 * 4 + 0] = -0.14;
    this.omega[1 * 4 + 3] = 0.09;
    this.omega[3 * 4 + 1] = -0.09;
    this.omega[0 * 4 + 3] = 0.06;
    this.omega[3 * 4 + 0] = -0.06;
    mat4Copy(this.omega, this.omega0);
    this.stopped = false;
  }

  drift(rawDt: number): void {
    const dt = Math.min(rawDt, 0.1) * this.speed;
    if (dt <= 0) return;
    this.time += dt;

    if (!(this.drifting || this.flying)) {
      mat4SubInPlace(this.omega, this.omega0);
      const noise = Math.sqrt(dt) * (this.stopped ? this.noise1 : this.noise0);
      randAsymMat4(this.tmp1, noise);
      mat4AddInPlace(this.omega, this.tmp1);

      const decay = this.stopped ? this.decay1 : this.decay0;
      mat4ScaleInPlace(this.omega, Math.exp(-dt * decay));
      mat4AddInPlace(this.omega, this.omega0);
    }

    if (this.centered && !this.flying) {
      mat4Transpose(this.theta, this.tmp1);
      mat4Mult(this.theta0, this.tmp1, this.tmp2);
      mat4MakeAsym(this.tmp2);
      mat4ScaleInPlace(this.tmp2, this.strengthC * dt);
      mat4AddInPlace(this.omega, this.tmp2);
    }

    mat4Copy(this.alpha1, this.tmp1);
    mat4ScaleInPlace(this.tmp1, this.strength1 * dt);
    mat4AddInPlace(this.omega, this.tmp1);

    if (this.dragChannels) {
      if (!this.flying) {
        const strength = this.strength0 * this.decay2;
        mat4ScaleInPlace(this.alpha0, strength);
        mat4AddInPlace(this.omega, this.alpha0);
        mat4Zero(this.alpha0);

        mat4ScaleInPlace(this.omega, Math.exp(-dt * this.decay2));
      } else {
        const spd =
          SPEED_FACTOR * Math.sqrt(Math.abs(this.omega[2 * 4 + 3]) * this.visRad);
        mat4Copy(this.alpha0, this.delta);
        this.delta[0 * 4 + 2] *= spd;
        this.delta[2 * 4 + 0] *= spd;
        this.delta[1 * 4 + 2] *= spd;
        this.delta[2 * 4 + 1] *= spd;

        mat4ScaleInPlace(this.delta, ACCEL_FACTOR);
        mat4AddInPlace(this.omega, this.delta);

        const factor = Math.exp(-dt * this.decay3);
        for (let i = 0; i < 4; ++i) {
          for (let j = 0; j < 4; ++j) {
            if (i * j !== 6) this.omega[i * 4 + j] *= factor;
          }
        }
      }
    }

    // Integrate: theta' = ortho(theta + dt * omega * theta)
    mat4Mult(this.omega, this.theta, this.delta);
    mat4ScaleInPlace(this.delta, dt);
    mat4AddInPlace(this.theta, this.delta);
    mat4MakeOrtho(this.theta);
  }
}
