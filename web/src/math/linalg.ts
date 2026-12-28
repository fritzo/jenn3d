/**
 * 4D Linear Algebra & Coxeter Geometry for Jenn3D.
 * Ported and modernized from linalg.C / linalg.h (Fritz Obermeyer, 2001-2007).
 *
 * Conventions:
 * - 4-vectors are [x, y, z, w]: x,y = screen plane, z = depth, w = 4th dimension.
 * - 4x4 matrices are stored in row-major Float64Array(16) (mat[i*4 + j] = M[i][j]).
 * - Stereographic projection: pi(x,y,z,w) = (x,y,z) / (PROJ_W0 + w).
 */

export type Vec4 = [number, number, number, number];
export type Mat4 = Float64Array; // 16 elements, row-major

export const PROJ_W0 = 1.0000001;

export function mat4Create(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

export function mat4Zero(m: Mat4): void {
  m.fill(0);
}

export function mat4Identity(m: Mat4): void {
  m.fill(0);
  m[0] = m[5] = m[10] = m[15] = 1;
}

export function mat4Copy(src: Mat4, dst: Mat4): void {
  dst.set(src);
}

export function mat4ScaleInPlace(m: Mat4, s: number): void {
  for (let i = 0; i < 16; ++i) m[i] *= s;
}

export function mat4AddInPlace(a: Mat4, b: Mat4): void {
  for (let i = 0; i < 16; ++i) a[i] += b[i];
}

export function mat4SubInPlace(a: Mat4, b: Mat4): void {
  for (let i = 0; i < 16; ++i) a[i] -= b[i];
}

export function mat4Mult(a: Mat4, b: Mat4, out: Mat4): void {
  for (let i = 0; i < 4; ++i) {
    const row = i * 4;
    const a0 = a[row], a1 = a[row + 1], a2 = a[row + 2], a3 = a[row + 3];
    for (let j = 0; j < 4; ++j) {
      out[row + j] = a0 * b[j] + a1 * b[4 + j] + a2 * b[8 + j] + a3 * b[12 + j];
    }
  }
}

export function mat4Transpose(a: Mat4, out: Mat4): void {
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      out[j * 4 + i] = a[i * 4 + j];
    }
  }
}

/** Computes a^T * b * a (matches original mat_conj in linalg.C). */
export function mat4Conj(a: Mat4, b: Mat4, out: Mat4): void {
  const tmp = new Float64Array(16);
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      tmp[i * 4 + j] =
        a[i] * b[j] +
        a[4 + i] * b[4 + j] +
        a[8 + i] * b[8 + j] +
        a[12 + i] * b[12 + j];
    }
  }
  for (let i = 0; i < 4; ++i) {
    const row = i * 4;
    for (let j = 0; j < 4; ++j) {
      out[row + j] =
        tmp[row] * a[j] +
        tmp[row + 1] * a[4 + j] +
        tmp[row + 2] * a[8 + j] +
        tmp[row + 3] * a[12 + j];
    }
  }
}

/** Rotates coordinate i toward coordinate j by angle theta. */
export function mat4Rot(i: number, j: number, theta: number, out: Mat4): void {
  mat4Identity(out);
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  out[i * 4 + i] = c;
  out[j * 4 + j] = c;
  out[j * 4 + i] = s;
  out[i * 4 + j] = -s;
}

/** Gram-Schmidt row orthonormalization. */
export function mat4MakeOrtho(m: Mat4): void {
  for (let i = 0; i < 4; ++i) {
    const ri = i * 4;
    for (let j = 0; j < i; ++j) {
      const rj = j * 4;
      const dot =
        m[ri] * m[rj] +
        m[ri + 1] * m[rj + 1] +
        m[ri + 2] * m[rj + 2] +
        m[ri + 3] * m[rj + 3];
      m[ri] -= dot * m[rj];
      m[ri + 1] -= dot * m[rj + 1];
      m[ri + 2] -= dot * m[rj + 2];
      m[ri + 3] -= dot * m[rj + 3];
    }
    const norm = Math.hypot(m[ri], m[ri + 1], m[ri + 2], m[ri + 3]);
    if (norm > 0) {
      const inv = 1 / norm;
      m[ri] *= inv;
      m[ri + 1] *= inv;
      m[ri + 2] *= inv;
      m[ri + 3] *= inv;
    }
  }
}

/** Projects a matrix onto its skew-symmetric part: 0.5 * (M - M^T). */
export function mat4MakeAsym(m: Mat4): void {
  for (let i = 0; i < 4; ++i) {
    m[i * 4 + i] = 0;
    for (let j = i + 1; j < 4; ++j) {
      const diff = 0.5 * (m[i * 4 + j] - m[j * 4 + i]);
      m[i * 4 + j] = diff;
      m[j * 4 + i] = -diff;
    }
  }
}

/** Gauss-Jordan 4x4 matrix inversion with partial pivoting. */
export function mat4Inverse(a: Mat4, out: Mat4): void {
  const m = new Float64Array(32); // 4x8 augmented matrix
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      m[i * 8 + j] = a[i * 4 + j];
      m[i * 8 + j + 4] = i === j ? 1 : 0;
    }
  }
  for (let i = 0; i < 4; ++i) {
    // Partial pivot for numerical stability
    let pivotRow = i;
    let maxVal = Math.abs(m[i * 8 + i]);
    for (let r = i + 1; r < 4; ++r) {
      const v = Math.abs(m[r * 8 + i]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (pivotRow !== i) {
      for (let k = i; k < 8; ++k) {
        const tmp = m[i * 8 + k];
        m[i * 8 + k] = m[pivotRow * 8 + k];
        m[pivotRow * 8 + k] = tmp;
      }
    }
    const diag = m[i * 8 + i];
    for (let k = i + 1; k < 8; ++k) {
      m[i * 8 + k] /= diag;
    }
    m[i * 8 + i] = 1;
    for (let r = i + 1; r < 4; ++r) {
      const f = m[r * 8 + i];
      for (let k = i + 1; k < 8; ++k) {
        m[r * 8 + k] -= f * m[i * 8 + k];
      }
      m[r * 8 + i] = 0;
    }
  }
  for (let i = 3; i > 0; --i) {
    for (let r = i - 1; r >= 0; --r) {
      const f = m[r * 8 + i];
      for (let k = i + 1; k < 8; ++k) {
        m[r * 8 + k] -= f * m[i * 8 + k];
      }
      m[r * 8 + i] = 0;
    }
  }
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      out[i * 4 + j] = m[i * 8 + j + 4];
    }
  }
}

/** Converts row-major Float64 Mat4 to column-major Float32Array(16) for WebGL uniforms. */
export function mat4ToColumnMajorF32(m: Mat4, out: Float32Array): Float32Array {
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      out[j * 4 + i] = m[i * 4 + j];
    }
  }
  return out;
}

export function mat4MulVec4(m: Mat4, v: Vec4): Vec4 {
  const x = v[0], y = v[1], z = v[2], w = v[3];
  return [
    m[0] * x + m[1] * y + m[2] * z + m[3] * w,
    m[4] * x + m[5] * y + m[6] * z + m[7] * w,
    m[8] * x + m[9] * y + m[10] * z + m[11] * w,
    m[12] * x + m[13] * y + m[14] * z + m[15] * w,
  ];
}

export function normalize4(v: Vec4): Vec4 {
  const n = Math.hypot(v[0], v[1], v[2], v[3]);
  if (n > 0) {
    v[0] /= n;
    v[1] /= n;
    v[2] /= n;
    v[3] /= n;
  }
  return v;
}

/** 4D triple cross product (Hodge dual of a ^ b ^ c). */
export function cross4(a: Vec4, b: Vec4, c: Vec4): Vec4 {
  const d: Vec4 = [0, 0, 0, 0];
  let sign = 1;
  for (let i1 = 0; i1 < 4; ++i1) {
    const i2 = (i1 + 1) & 3;
    const i3 = (i2 + 1) & 3;
    const i4 = (i3 + 1) & 3;
    d[i1] =
      sign *
      (a[i2] * (b[i3] * c[i4] - b[i4] * c[i3]) +
        a[i3] * (b[i4] * c[i2] - b[i2] * c[i4]) +
        a[i4] * (b[i2] * c[i3] - b[i3] * c[i2]));
    sign = -sign;
  }
  return d;
}

/** Hopf fibration phase angle for vertex animation/pulsing. */
export function hopfPhase(x: number, y: number, z: number, w: number): number {
  const re = x * z + y * w;
  const im = y * z - x * w;
  return Math.atan2(im, re);
}

/** Box-Muller standard normal sample. */
let gaussSpare: number | null = null;
export function randGauss(): number {
  if (gaussSpare !== null) {
    const v = gaussSpare;
    gaussSpare = null;
    return v;
  }
  const u1 = Math.max(1e-12, 1 - Math.random());
  const u2 = Math.random();
  const r = Math.sqrt(-2 * Math.log(u1));
  const theta = 2 * Math.PI * u2;
  gaussSpare = r * Math.sin(theta);
  return r * Math.cos(theta);
}

export function randAsymMat4(out: Mat4, sigma: number): void {
  const scale = Math.SQRT2 * sigma;
  for (let i = 0; i < 4; ++i) {
    out[i * 4 + i] = 0;
    for (let j = 0; j < i; ++j) {
      const t = scale * randGauss();
      out[i * 4 + j] = t;
      out[j * 4 + i] = -t;
    }
  }
}

function gSqrt(x: number): number {
  return x > 0 ? Math.sqrt(x) : 0;
}

export interface GeomResult {
  genReps: Mat4[];
  origin: Vec4;
}

/**
 * Constructs 4D orthogonal reflection matrices for the Coxeter group and the
 * initial vertex `origin` on S^3, faithfully matching build_geom() in linalg.C.
 */
export function buildGeom(
  coxeterUpper: readonly number[],
  vertexCoset: readonly (readonly number[])[],
  gens: readonly (readonly number[])[],
  vCogens: readonly (readonly number[])[],
  weights: readonly number[],
): GeomResult {
  // 4x4 symmetric Coxeter matrix
  const coxeter: number[][] = [
    [1, 1, 1, 1],
    [1, 1, 1, 1],
    [1, 1, 1, 1],
    [1, 1, 1, 1],
  ];
  let idx = 0;
  for (let i = 0; i < 4; ++i) {
    for (let j = i + 1; j < 4; ++j) {
      const v = coxeterUpper[idx++];
      coxeter[i][j] = coxeter[j][i] = v;
    }
  }

  // Cosines between reflection hyperplanes
  const cosine: number[][] = Array.from({ length: 4 }, (_, i) =>
    Array.from({ length: 4 }, (_, j) => Math.cos(Math.PI / coxeter[i][j])),
  );

  // Reflection normal vectors (lower triangular)
  const axis = mat4Create();
  mat4Zero(axis);
  axis[0 * 4 + 0] = 1;
  axis[1 * 4 + 0] = cosine[1][0];
  axis[1 * 4 + 1] = gSqrt(1 - axis[1 * 4 + 0] ** 2);

  axis[2 * 4 + 0] = cosine[2][0];
  axis[2 * 4 + 1] =
    (cosine[2][1] - axis[2 * 4 + 0] * axis[1 * 4 + 0]) / axis[1 * 4 + 1];
  axis[2 * 4 + 2] = gSqrt(1 - axis[2 * 4 + 0] ** 2 - axis[2 * 4 + 1] ** 2);

  axis[3 * 4 + 0] = cosine[3][0];
  axis[3 * 4 + 1] =
    (cosine[3][1] - axis[3 * 4 + 0] * axis[1 * 4 + 0]) / axis[1 * 4 + 1];
  axis[3 * 4 + 2] =
    (cosine[3][2] -
      axis[3 * 4 + 0] * axis[2 * 4 + 0] -
      axis[3 * 4 + 1] * axis[2 * 4 + 1]) /
    axis[2 * 4 + 2];
  axis[3 * 4 + 3] = gSqrt(
    1 - axis[3 * 4 + 0] ** 2 - axis[3 * 4 + 1] ** 2 - axis[3 * 4 + 2] ** 2,
  );

  // Dual basis (fundamental chamber vertices)
  const ortho = mat4Create();
  mat4Inverse(axis, ortho);

  // Realign to make chamber angles acute
  for (let i = 0; i < 4; ++i) {
    for (let j = i + 1; j < 4; ++j) {
      let ip = 0;
      for (let k = 0; k < 4; ++k) {
        ip += ortho[k * 4 + i] * ortho[k * 4 + j];
      }
      if (ip >= -1e-5) continue;
      for (let k = 0; k < 4; ++k) {
        ortho[k * 4 + j] *= -1;
        axis[j * 4 + k] *= -1;
      }
    }
  }

  const verts = mat4Create();
  mat4Transpose(ortho, verts);

  // Householder reflection matrices: R_l = I - 2 * n_l * n_l^T
  // (Mathematically identical to the Gram-Schmidt construction in linalg.C)
  const reflectors: Mat4[] = [];
  for (let letter = 0; letter < 4; ++letter) {
    const r = mat4Create();
    const nx = axis[letter * 4 + 0];
    const ny = axis[letter * 4 + 1];
    const nz = axis[letter * 4 + 2];
    const nw = axis[letter * 4 + 3];
    const n = [nx, ny, nz, nw];
    for (let i = 0; i < 4; ++i) {
      for (let j = 0; j < 4; ++j) {
        r[i * 4 + j] = (i === j ? 1 : 0) - 2 * n[i] * n[j];
      }
    }
    reflectors.push(r);
  }

  // Matrix representations of subgroup generators
  const genReps: Mat4[] = gens.map((word) => {
    const g = mat4Create();
    mat4Copy(reflectors[word[0]], g);
    const tmp = mat4Create();
    for (let w = 1; w < word.length; ++w) {
      mat4Mult(g, reflectors[word[w]], tmp);
      mat4Copy(tmp, g);
    }
    return g;
  });

  // Compute initial vertex origin on S^3
  const origin: Vec4 = [0, 0, 0, 0];
  const included = [0, 0, 0, 0];
  let simpleBasis = true;
  for (const word of vCogens) {
    if (word.length > 1) {
      simpleBasis = false;
      break;
    }
    for (const letter of word) {
      included[letter] = 1;
    }
  }

  if (simpleBasis) {
    for (let i = 0; i < 4; ++i) {
      if (included[i]) continue;
      const wi = weights[i];
      for (let j = 0; j < 4; ++j) {
        origin[j] += wi * verts[i * 4 + j];
      }
    }
  } else {
    for (const word of vertexCoset) {
      for (let i = 0; i < 4; ++i) {
        let term: Vec4 = [
          verts[i * 4 + 0],
          verts[i * 4 + 1],
          verts[i * 4 + 2],
          verts[i * 4 + 3],
        ];
        for (let t = 0; t < word.length; ++t) {
          term = mat4MulVec4(reflectors[word[t]], term);
        }
        origin[0] += term[0];
        origin[1] += term[1];
        origin[2] += term[2];
        origin[3] += term[3];
      }
    }
  }

  normalize4(origin);
  return { genReps, origin };
}

/** Stereographic scale factor 1 / (PROJ_W0 + w). */
export function stereoScale(w: number): number {
  return Math.abs(1 / (PROJ_W0 + w));
}

/** Depth clamping function matching drawing.C: (2/pi) * atan(0.5 * z). */
export function clampDepth(z: number): number {
  return (2 / Math.PI) * Math.atan(0.5 * z);
}
