/**
 * Static GPU geometry builders for Jenn3D WebGL2 renderer.
 *
 * Generates:
 * - Unit cylinder templates (coarse / medium / fine) for instanced geodesic tubes
 * - Screen-space ribbon template for line-art arcs
 * - Pre-subdivided S^3 barycentric face meshes (curved + flat + wireframe indices)
 */

import type { PolytopeGraph } from "../math/todd_coxeter.ts";

export interface TubeTemplate {
  vertices: Float32Array; // [u, angle, ...]
  indices: Uint16Array;
  wireIndices: Uint16Array;
}

/** Builds a unit cylinder template with segU axial steps and segV radial sides. */
export function buildTubeTemplate(segU: number, segV: number): TubeTemplate {
  const numVerts = (segU + 1) * (segV + 1);
  const vertices = new Float32Array(numVerts * 2);
  let ptr = 0;
  for (let s = 0; s <= segU; ++s) {
    const u = s / segU;
    for (let j = 0; j <= segV; ++j) {
      const ang = (2 * Math.PI * j) / segV;
      vertices[ptr++] = u;
      vertices[ptr++] = ang;
    }
  }

  const indices = new Uint16Array(segU * segV * 6);
  const wireIndices = new Uint16Array(segU * segV * 4);
  let iPtr = 0;
  let wPtr = 0;
  const stride = segV + 1;
  for (let s = 0; s < segU; ++s) {
    for (let j = 0; j < segV; ++j) {
      const a = s * stride + j;
      const b = a + 1;
      const c = (s + 1) * stride + j;
      const d = c + 1;

      indices[iPtr++] = a;
      indices[iPtr++] = b;
      indices[iPtr++] = c;
      indices[iPtr++] = b;
      indices[iPtr++] = d;
      indices[iPtr++] = c;

      wireIndices[wPtr++] = a;
      wireIndices[wPtr++] = b;
      wireIndices[wPtr++] = a;
      wireIndices[wPtr++] = c;
    }
  }

  return { vertices, indices, wireIndices };
}

export interface RibbonTemplate {
  vertices: Float32Array; // [u, side]
  indices: Uint16Array;
}

/** Builds a subdivided ribbon strip for curved line-art arcs. */
export function buildRibbonTemplate(segU: number): RibbonTemplate {
  const vertices = new Float32Array((segU + 1) * 2 * 2);
  let ptr = 0;
  for (let s = 0; s <= segU; ++s) {
    const u = s / segU;
    vertices[ptr++] = u;
    vertices[ptr++] = -1;
    vertices[ptr++] = u;
    vertices[ptr++] = 1;
  }

  const indices = new Uint16Array(segU * 6);
  let iPtr = 0;
  for (let s = 0; s < segU; ++s) {
    const a = s * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices[iPtr++] = a;
    indices[iPtr++] = c;
    indices[iPtr++] = b;
    indices[iPtr++] = b;
    indices[iPtr++] = c;
    indices[iPtr++] = d;
  }
  return { vertices, indices };
}

export interface FaceMeshData {
  /** Interleaved [px, py, pz, pw, nx, ny, nz, nw] on S^3 */
  vertices: Float32Array;
  /** Triangle indices for curved subdivided faces */
  indices: Uint32Array;
  /** Line indices for wireframe mode */
  wireIndices: Uint32Array;
  /** Per-face index range [offset, count] for Go visibility filtering */
  faceRanges: Uint32Array;
  /** Triangle count */
  triCount: number;
  /** Subdivision depth used */
  subdivs: number;
}

/**
 * Chooses optimal concentric subdivision depth per face based on face count
 * and quality setting so GPU triangle count stays fast even on 17,040-face H4 graphs.
 */
export function chooseFaceSubdivs(
  ordF: number,
  highQuality: boolean,
  curved: boolean,
): number {
  if (!curved) return 1;
  if (ordF <= 120) return highQuality ? 20 : 14;
  if (ordF <= 1400) return highQuality ? 14 : 10;
  if (ordF <= 5000) return highQuality ? 10 : 7;
  return highQuality ? 6 : 4;
}

/**
 * Builds static S^3 concentric-ring face mesh (matching drawing.C _draw_face).
 * Because Beer-Lambert opacity is computed per-fragment in the shader, even
 * moderate subdivision (4-8 rings) produces ultra-smooth spherical caps.
 */
export function buildFaceMesh(
  graph: PolytopeGraph,
  subdivs: number,
  visibleFaceMask?: Uint8Array,
): FaceMeshData {
  const { faces, points, faceCenters, faceNormals, ordF } = graph;

  // First pass: count vertices and triangles
  let totalVerts = 0;
  let totalTris = 0;
  let totalLines = 0;

  for (let f = 0; f < ordF; ++f) {
    if (visibleFaceMask && !visibleFaceMask[f]) continue;
    const N = faces[f].length;
    if (subdivs <= 1) {
      totalVerts += 1 + N;
      totalTris += N;
      totalLines += 2 * N;
    } else {
      // Center (1) + rings s=1..subdivs each having N*s vertices
      const vertsF = 1 + (N * subdivs * (subdivs + 1)) / 2;
      // Ring 0->1 has N tris; ring s->s+1 has N*(2*s + 1) tris -> total N * subdivs^2
      const trisF = N * subdivs * subdivs;
      totalVerts += vertsF;
      totalTris += trisF;
      // Exact unique triangle edges of the face mesh: N * (3*subdivs^2 + subdivs) / 2
      totalLines += (N * (3 * subdivs * subdivs + subdivs)) / 2;
    }
  }

  const vertices = new Float32Array(totalVerts * 8);
  const indices = new Uint32Array(totalTris * 3);
  const wireIndices = new Uint32Array(totalLines * 2);
  const faceRanges = new Uint32Array(ordF * 2);

  let vCursor = 0;
  let iCursor = 0;
  let wCursor = 0;

  const pushVert = (
    x: number,
    y: number,
    z: number,
    w: number,
    nx: number,
    ny: number,
    nz: number,
    nw: number,
  ): number => {
    const id = vCursor++;
    const o = id * 8;
    vertices[o + 0] = x;
    vertices[o + 1] = y;
    vertices[o + 2] = z;
    vertices[o + 3] = w;
    vertices[o + 4] = nx;
    vertices[o + 5] = ny;
    vertices[o + 6] = nz;
    vertices[o + 7] = nw;
    return id;
  };

  for (let f = 0; f < ordF; ++f) {
    faceRanges[f * 2 + 0] = iCursor;
    if (visibleFaceMask && !visibleFaceMask[f]) {
      faceRanges[f * 2 + 1] = 0;
      continue;
    }

    const ring = faces[f];
    const N = ring.length;

    const cx = faceCenters[f * 4 + 0];
    const cy = faceCenters[f * 4 + 1];
    const cz = faceCenters[f * 4 + 2];
    const cw = faceCenters[f * 4 + 3];

    const nx = faceNormals[f * 4 + 0];
    const ny = faceNormals[f * 4 + 1];
    const nz = faceNormals[f * 4 + 2];
    const nw = faceNormals[f * 4 + 3];

    const centerIdx = pushVert(cx, cy, cz, cw, nx, ny, nz, nw);

    if (subdivs <= 1) {
      const base = vCursor;
      for (let n = 0; n < N; ++n) {
        const vi = ring[n] * 4;
        pushVert(
          points[vi + 0],
          points[vi + 1],
          points[vi + 2],
          points[vi + 3],
          nx,
          ny,
          nz,
          nw,
        );
      }
      for (let n = 0; n < N; ++n) {
        const a = base + n;
        const b = base + ((n + 1) % N);
        indices[iCursor++] = centerIdx;
        indices[iCursor++] = a;
        indices[iCursor++] = b;
        wireIndices[wCursor++] = a;
        wireIndices[wCursor++] = b;
        wireIndices[wCursor++] = centerIdx;
        wireIndices[wCursor++] = a;
      }
      faceRanges[f * 2 + 1] = N * 3;
      continue;
    }

    // Ring offsets: ringStarts[s] is first vertex index of ring s (s = 1..subdivs)
    const ringStarts = new Int32Array(subdivs + 1);
    for (let s = 1; s <= subdivs; ++s) {
      ringStarts[s] = vCursor;
      const a0 = subdivs - s;
      for (let n = 0; n < N; ++n) {
        const lOff = ring[n] * 4;
        const rOff = ring[(n + 1) % N] * 4;
        const lx = points[lOff + 0], ly = points[lOff + 1], lz = points[lOff + 2], lw = points[lOff + 3];
        const rx = points[rOff + 0], ry = points[rOff + 1], rz = points[rOff + 2], rw = points[rOff + 3];

        for (let t = 0; t < s; ++t) {
          const a2 = t;
          const a1 = s - t;
          let px = a0 * cx + a1 * lx + a2 * rx;
          let py = a0 * cy + a1 * ly + a2 * ry;
          let pz = a0 * cz + a1 * lz + a2 * rz;
          let pw = a0 * cw + a1 * lw + a2 * rw;
          const invLen = 1 / Math.hypot(px, py, pz, pw);
          px *= invLen;
          py *= invLen;
          pz *= invLen;
          pw *= invLen;
          pushVert(px, py, pz, pw, nx, ny, nz, nw);
        }
      }
    }

    // Center fan -> ring 1
    const r1 = ringStarts[1];
    for (let n = 0; n < N; ++n) {
      const a = r1 + n;
      const b = r1 + ((n + 1) % N);
      indices[iCursor++] = centerIdx;
      indices[iCursor++] = a;
      indices[iCursor++] = b;
      wireIndices[wCursor++] = centerIdx;
      wireIndices[wCursor++] = a;
    }

    // Concentric ring perimeters for all rings s = 1..subdivs
    for (let s = 1; s <= subdivs; ++s) {
      const start = ringStarts[s];
      const len = N * s;
      for (let k = 0; k < len; ++k) {
        wireIndices[wCursor++] = start + k;
        wireIndices[wCursor++] = start + ((k + 1) % len);
      }
    }

    // Concentric annuli between ring s (len N*s) and ring s+1 (len N*(s+1))
    for (let s = 1; s < subdivs; ++s) {
      const innerStart = ringStarts[s];
      const outerStart = ringStarts[s + 1];
      const innerTotal = N * s;
      const outerTotal = N * (s + 1);

      for (let n = 0; n < N; ++n) {
        // Corner spoke for this sector
        wireIndices[wCursor++] = innerStart + n * s;
        wireIndices[wCursor++] = outerStart + n * (s + 1);

        for (let t = 0; t < s; ++t) {
          const in0 = innerStart + (n * s + t);
          const in1 = innerStart + ((n * s + t + 1) % innerTotal);
          const out0 = outerStart + (n * (s + 1) + t);
          const out1 = outerStart + (n * (s + 1) + t + 1);
          const out2 = outerStart + ((n * (s + 1) + t + 2) % outerTotal);

          // First triangle: (out0, out1, in0)
          indices[iCursor++] = out0;
          indices[iCursor++] = out1;
          indices[iCursor++] = in0;
          // Second triangle: (in0, out1, in1)
          indices[iCursor++] = in0;
          indices[iCursor++] = out1;
          indices[iCursor++] = in1;

          // Unique cross-ring triangle edges
          wireIndices[wCursor++] = in0;
          wireIndices[wCursor++] = out1;
          wireIndices[wCursor++] = in1;
          wireIndices[wCursor++] = out1;

          // Final extra triangle at the corner of each sector
          if (t === s - 1) {
            indices[iCursor++] = out1;
            indices[iCursor++] = out2;
            indices[iCursor++] = in1;
          }
        }
      }
    }

    faceRanges[f * 2 + 1] = iCursor - faceRanges[f * 2 + 0];
  }

  return {
    vertices,
    indices,
    wireIndices,
    faceRanges,
    triCount: totalTris,
    subdivs,
  };
}
