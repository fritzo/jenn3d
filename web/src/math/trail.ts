/**
 * Flying Trail System in S^3 (Line, Ribbon, and Tube trails).
 * Ported from trail.C / trail.h (Fritz Obermeyer, 2001-2007).
 */

import {
  mat4Conj,
  mat4Create,
  mat4Inverse,
  mat4MulVec4,
  mat4Rot,
  type Mat4,
  type Vec4,
} from "./linalg.ts";
import type { TrailRenderData } from "../render/renderer.ts";

export type TrailStyle = "line" | "ribbon" | "tube";

const SWAY = 0.006;
const TUBE_DIAM = 0.005;
const SIDES = 4;
const ORIGIN: Vec4 = [0, 0, 0, 1];
const MAX_POINTS_PER_STRIP = 8000;

interface TrailStrip {
  points: Vec4[];
  times: number[];
}

export class TrailSystem {
  style: TrailStyle;
  active = true;
  paused = false;

  private strips: TrailStrip[] = [];
  private ribbonSide = false;
  private tubeSide = 0;

  private readonly itheta: Mat4 = mat4Create();
  private readonly rot1: Mat4 = mat4Create();
  private readonly rot2: Mat4 = mat4Create();
  private readonly rot3: Mat4 = mat4Create();

  constructor(style: TrailStyle = "ribbon") {
    this.style = style;
    this.newTrail();
  }

  newTrail(): void {
    this.strips.push({ points: [], times: [] });
  }

  addPoint(theta: Mat4, time: number): void {
    if (!this.active) return;
    if (this.strips.length === 0) this.newTrail();
    const strip = this.strips[this.strips.length - 1];
    if (strip.points.length >= MAX_POINTS_PER_STRIP) {
      strip.points.shift();
      strip.times.shift();
    }

    mat4Inverse(theta, this.itheta);
    let p: Vec4;
    if (this.style === "line") {
      p = mat4MulVec4(this.itheta, ORIGIN);
    } else if (this.style === "ribbon") {
      this.ribbonSide = !this.ribbonSide;
      mat4Rot(0, 3, this.ribbonSide ? SWAY : -SWAY, this.rot1);
      const q = mat4MulVec4(this.rot1, ORIGIN);
      p = mat4MulVec4(this.itheta, q);
    } else {
      const rho = (4 * Math.PI) / (2 * SIDES + 1);
      this.tubeSide = (this.tubeSide + 1) % (2 * SIDES + 1);
      mat4Rot(0, 3, TUBE_DIAM, this.rot1);
      mat4Rot(0, 1, rho * this.tubeSide, this.rot2);
      mat4Conj(this.rot2, this.rot1, this.rot3);
      const q = mat4MulVec4(this.rot3, ORIGIN);
      p = mat4MulVec4(this.itheta, q);
    }

    strip.points.push(p);
    strip.times.push(time);
  }

  buildRenderData(nowTime: number): TrailRenderData {
    const t = this.paused ? 0 : nowTime;
    const outStrips: Array<{ vertices: Float32Array; count: number }> = [];

    for (const strip of this.strips) {
      const N = strip.points.length;
      if (this.style === "tube") {
        if (N < 3 + SIDES) continue;
        const pairs = N - 2 - SIDES;
        const verts = new Float32Array(pairs * 2 * 5);
        let ptr = 0;
        for (let i = 0; i < pairs; ++i) {
          const pA = strip.points[i + SIDES];
          const pB = strip.points[i];
          verts[ptr++] = pA[0];
          verts[ptr++] = pA[1];
          verts[ptr++] = pA[2];
          verts[ptr++] = pA[3];
          verts[ptr++] = strip.times[i + SIDES];

          verts[ptr++] = pB[0];
          verts[ptr++] = pB[1];
          verts[ptr++] = pB[2];
          verts[ptr++] = pB[3];
          verts[ptr++] = strip.times[i];
        }
        outStrips.push({ vertices: verts, count: pairs * 2 });
      } else {
        if (N < 3) continue;
        const count = N - 2;
        const verts = new Float32Array(count * 5);
        let ptr = 0;
        for (let i = 0; i < count; ++i) {
          const p = strip.points[i];
          verts[ptr++] = p[0];
          verts[ptr++] = p[1];
          verts[ptr++] = p[2];
          verts[ptr++] = p[3];
          verts[ptr++] = strip.times[i];
        }
        outStrips.push({ vertices: verts, count });
      }
    }

    return {
      mode: this.style,
      strips: outStrips,
      time: t,
    };
  }
}
