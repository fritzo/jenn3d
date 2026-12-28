/**
 * Fast flat-array Todd-Coxeter Coxeter group & polytope graph builder.
 * Ported and optimized from todd_coxeter.C (Fritz Obermeyer, 2001-2007).
 *
 * Key optimizations over the original pointer-chasing C++ implementation:
 * - Flat Int32Array union-find + coincidence queue (zero per-vertex heap objects).
 * - Built Coxeter Group tables are cached by Coxeter matrix, so switching
 *   between polytopes in the same family (e.g. 120-cell <-> bt. 120-cell <-> 600-cell)
 *   reuses the H4 group (order 14,400) instantaneously.
 */

import {
  buildGeom,
  cross4,
  hopfPhase,
  mat4MulVec4,
  normalize4,
  stereoScale,
  type Vec4,
} from "./linalg.ts";

const UNDEFINED = -1;
const IDENTITY = 4;

export type Word = number[];

export interface PolytopeSpec {
  /** Upper triangle of 4x4 Coxeter matrix: [c12, c13, c14, c23, c24, c34] */
  coxeter: [number, number, number, number, number, number];
  /** Subgroup generators (default [[0],[1],[2],[3]]) */
  gens: Word[];
  /** Vertex stabilizer generators (words over 0..3) */
  vCogens: Word[];
  /** Edge generators (words over 0..3) */
  eGens: Word[];
  /** Face generator pairs (words over 0..3) */
  fGens: Word[];
  /** Fundamental chamber vertex weights */
  weights: [number, number, number, number];
}

export interface PolytopeGraph {
  /** Number of vertices */
  ord: number;
  /** Vertex degree (number of neighbors per vertex) */
  deg: number;
  /** Number of undirected edges */
  numEdges: number;
  /** Number of faces */
  ordF: number;
  /** Flat adjacency list: adj[v] is array of neighbor indices */
  adj: number[][];
  /** Deduplicated undirected edges: [u0, v0, u1, v1, ...] */
  edges: Uint32Array;
  /** 4D unit coordinates on S^3: Float32Array(ord * 4) */
  points: Float32Array;
  /** Hopf phase angle per vertex: Float32Array(ord) */
  phases: Float32Array;
  /** Face vertex index rings */
  faces: number[][];
  /** 4D unit face centers on S^3: Float32Array(ordF * 4) */
  faceCenters: Float32Array;
  /** 4D unit face normals on S^3: Float32Array(ordF * 4) */
  faceNormals: Float32Array;
  /** Standard half-edge length in R^4 */
  rad0: number;
  /** Default tube radius for visual fill density */
  defaultTubeRad: number;
  /** Bounding radius under initial stereographic projection */
  projectedRadius: number;
  /** Initial Go-board lexicographic vertex ordering */
  lexOrder: Uint32Array;
}

/**
 * Finite Coxeter group on 4 involutory generators {0,1,2,3},
 * built via flat-array Todd-Coxeter coset enumeration.
 */
export class CoxeterGroup {
  readonly ord: number;
  /** Left multiplication table: leftTable[g * 4 + j] = s_j * g */
  readonly leftTable: Int32Array;
  /** Group inverse table: inv[g] = g^-1 */
  readonly inv: Int32Array;
  /** Minimum-length parse table from BFS */
  readonly whence: Int8Array;

  constructor(coxeterUpper: readonly number[]) {
    // Build the 6 pairwise relation words sorted by length (shortest first)
    const words: Word[] = [];
    let wIdx = 0;
    for (let i = 0; i < 3; ++i) {
      for (let j = i + 1; j < 4; ++j) {
        const m = coxeterUpper[wIdx++];
        const word: number[] = [];
        for (let n = 0; n < m; ++n) {
          word.push(i, j);
        }
        words.push(word);
      }
    }
    words.sort((a, b) => a.length - b.length);

    // Dynamic flat arrays for Todd-Coxeter enumeration
    let cap = 2048;
    let adj = new Int32Array(cap * 4).fill(-1);
    let rep = new Int32Array(cap);
    let alive = new Uint8Array(cap);
    let state = new Uint8Array(cap);
    let numCreated = 0;

    // Coincidence queue (pair of vertex ids)
    let qCap = 1024;
    let qA = new Int32Array(qCap);
    let qB = new Int32Array(qCap);
    let qHead = 0;
    let qTail = 0;

    const ensureCap = (needed: number) => {
      if (needed <= cap) return;
      const nextCap = cap * 2;
      const nAdj = new Int32Array(nextCap * 4).fill(-1);
      nAdj.set(adj);
      adj = nAdj;

      const nRep = new Int32Array(nextCap);
      nRep.set(rep);
      rep = nRep;

      const nAlive = new Uint8Array(nextCap);
      nAlive.set(alive);
      alive = nAlive;

      const nState = new Uint8Array(nextCap);
      nState.set(state);
      state = nState;

      cap = nextCap;
    };

    const allocVertex = (): number => {
      const id = numCreated++;
      ensureCap(numCreated);
      rep[id] = id;
      alive[id] = 1;
      state[id] = 0;
      return id;
    };

    const find = (x: number): number => {
      let r = x;
      while (rep[r] !== r) r = rep[r];
      let c = x;
      while (rep[c] !== r) {
        const p = rep[c];
        rep[c] = r;
        c = p;
      }
      return r;
    };

    const pushCoinc = (a: number, b: number) => {
      if (qTail >= qCap) {
        const nextQ = qCap * 2;
        const na = new Int32Array(nextQ);
        const nb = new Int32Array(nextQ);
        na.set(qA);
        nb.set(qB);
        qA = na;
        qB = nb;
        qCap = nextQ;
      }
      qA[qTail] = a;
      qB[qTail] = b;
      qTail++;
    };

    const merge = (a: number, b: number) => {
      if (a === b) return;
      qHead = 0;
      qTail = 0;
      pushCoinc(a, b);

      while (qHead < qTail) {
        let r1 = find(qA[qHead]);
        let r2 = find(qB[qHead]);
        qHead++;
        if (r1 === r2) continue;

        // Always keep the smaller index alive (guarantees identity 0 survives)
        if (r1 > r2) {
          const tmp = r1;
          r1 = r2;
          r2 = tmp;
        }

        rep[r2] = r1;
        alive[r2] = 0;
        state[r1] |= state[r2];

        const base2 = r2 * 4;
        const base1 = r1 * 4;
        for (let g = 0; g < 4; ++g) {
          const n2 = adj[base2 + g];
          if (n2 === -1) continue;
          adj[base2 + g] = -1;

          // Clear back-pointer from n2 if it pointed to r2
          if (adj[n2 * 4 + g] === r2) {
            adj[n2 * 4 + g] = -1;
          }

          const t = find(n2);
          const e1 = adj[base1 + g];
          const e2 = adj[t * 4 + g];

          if (e1 !== -1 || e2 !== -1) {
            if (e1 !== -1) pushCoinc(e1, t);
            if (e2 !== -1) pushCoinc(e2, r1);
          } else {
            adj[base1 + g] = t;
            adj[t * 4 + g] = r1;
          }
        }
      }
    };

    // Seed identity element 0
    allocVertex();

    // Main Todd-Coxeter scan
    for (let v = 0; v < numCreated; ++v) {
      if (!alive[v]) continue;
      for (let w = 0; w < 6; ++w) {
        if (!alive[v]) break;
        const bit = 1 << w;
        if (state[v] & bit) continue;

        const word = words[w];
        let curr = v;
        for (let i = 0; i < word.length; ++i) {
          const j = word[i];
          state[curr] |= bit;
          let nxt = adj[curr * 4 + j];
          if (nxt === -1) {
            nxt = allocVertex();
            adj[curr * 4 + j] = nxt;
            adj[nxt * 4 + j] = curr;
          }
          curr = nxt;
        }
        merge(v, curr);
      }
    }

    // Compact live vertices to [0 .. ord-1]
    const idMap = new Int32Array(numCreated).fill(-1);
    let ord = 0;
    for (let v = 0; v < numCreated; ++v) {
      if (alive[v]) {
        idMap[v] = ord++;
      }
    }
    this.ord = ord;

    // Build left multiplication table
    const leftTable = new Int32Array(ord * 4);
    for (let v = 0; v < numCreated; ++v) {
      const id = idMap[v];
      if (id === -1) continue;
      const base = v * 4;
      const dst = id * 4;
      for (let j = 0; j < 4; ++j) {
        leftTable[dst + j] = idMap[find(adj[base + j])];
      }
    }
    this.leftTable = leftTable;

    // Build BFS parse table (whence) and inverse table
    const whence = new Int8Array(ord).fill(UNDEFINED);
    const reached = new Int32Array(ord);
    let rCount = 0;
    whence[0] = IDENTITY;
    reached[rCount++] = 0;

    for (let i = 0; i < rCount; ++i) {
      const v = reached[i];
      const base = v * 4;
      for (let j = 0; j < 4; ++j) {
        const g = leftTable[base + j];
        if (whence[g] === UNDEFINED) {
          whence[g] = j;
          reached[rCount++] = g;
        }
      }
    }
    this.whence = whence;

    const inv = new Int32Array(ord).fill(UNDEFINED);
    for (let g = 0; g < ord; ++g) {
      if (inv[g] !== UNDEFINED) continue;
      let g1 = g;
      let g1Inv = 0;
      while (g1 !== 0) {
        const j = whence[g1];
        g1Inv = leftTable[g1Inv * 4 + j];
        g1 = leftTable[g1 * 4 + j];
      }
      inv[g] = g1Inv;
      inv[g1Inv] = g;
    }
    this.inv = inv;
  }

  left(v: number, j: number): number {
    return this.leftTable[v * 4 + j];
  }

  right(v: number, j: number): number {
    return this.inv[this.leftTable[this.inv[v] * 4 + j]];
  }

  leftWord(v: number, word: readonly number[]): number {
    let g = v;
    for (let t = 0; t < word.length; ++t) {
      g = this.leftTable[g * 4 + word[t]];
    }
    return g;
  }

  rightWord(v: number, word: readonly number[]): number {
    let g = v;
    for (let t = word.length - 1; t >= 0; --t) {
      g = this.inv[this.leftTable[this.inv[g] * 4 + word[t]]];
    }
    return g;
  }

  parse(v: number): Word {
    const result: number[] = [];
    let curr = this.inv[v];
    for (let j = this.whence[curr]; j !== IDENTITY; j = this.whence[curr]) {
      result.push(j);
      curr = this.leftTable[curr * 4 + j];
    }
    return result;
  }
}

// Cache constructed Coxeter groups by their 6-entry matrix key
const groupCache = new Map<string, CoxeterGroup>();

export function getCoxeterGroup(coxeterUpper: readonly number[]): CoxeterGroup {
  const key = coxeterUpper.join(",");
  let group = groupCache.get(key);
  if (!group) {
    group = new CoxeterGroup(coxeterUpper);
    groupCache.set(key, group);
  }
  return group;
}

/**
 * Decodes Jenn3D's classic 9-digit polytope code (CCCCCCGGG) plus edge/face/weight
 * masks into a PolytopeSpec. Matches Polytope::select() in polytopes.C.
 */
export function decodePolytopeCode(
  code: number,
  edgesMask = 1111,
  facesMask = 111111,
  weightsCode = 1111,
): PolytopeSpec {
  let c = code;
  const g3 = c % 10; c = Math.floor(c / 10);
  const g2 = c % 10; c = Math.floor(c / 10);
  const g1 = c % 10; c = Math.floor(c / 10);

  const c34 = c % 10; c = Math.floor(c / 10);
  const c24 = c % 10; c = Math.floor(c / 10);
  const c23 = c % 10; c = Math.floor(c / 10);
  const c14 = c % 10; c = Math.floor(c / 10);
  const c13 = c % 10; c = Math.floor(c / 10);
  const c12 = c % 10;

  const coxeter: [number, number, number, number, number, number] = [
    c12, c13, c14, c23, c24, c34,
  ];

  const stab = [false, false, false, false, false];
  stab[g1] = true;
  stab[g2] = true;
  stab[g3] = true;

  const gens: Word[] = [[0], [1], [2], [3]];
  const vCogens: Word[] = [];
  for (let i = 0; i < 4; ++i) {
    if (stab[i + 1]) vCogens.push([i]);
  }

  const eGens: Word[] = [];
  let e = edgesMask;
  for (let i = 0; i < 4; ++i) {
    if (!stab[i + 1] && e % 10 !== 0) {
      eGens.push([i]);
    }
    e = Math.floor(e / 10);
  }

  const fGens: Word[] = [];
  let f = facesMask;
  for (let i = 0; i < 4; ++i) {
    for (let j = i + 1; j < 4; ++j) {
      if (f % 10 !== 0) {
        fGens.push([i, j]);
      }
      f = Math.floor(f / 10);
    }
  }

  const weights: [number, number, number, number] = [1, 1, 1, 1];
  let w = weightsCode;
  for (let i = 0; i < 4; ++i) {
    weights[3 - i] = w % 10;
    w = Math.floor(w / 10);
  }

  return { coxeter, gens, vCogens, eGens, fGens, weights };
}

function canonicalRingKey(ring: readonly number[]): string {
  const copy = ring.slice().sort((a, b) => a - b);
  return copy.join(",");
}

/**
 * Builds the full 4D Coxeter polytope graph (vertices on S^3, edges, faces, normals).
 */
export function buildPolytopeGraph(spec: PolytopeSpec): PolytopeGraph {
  const { coxeter, gens, vCogens, eGens, fGens, weights } = spec;
  const group = getCoxeterGroup(coxeter);
  const gOrd = group.ord;

  // Build subgroup
  const inSubgroup = new Uint8Array(gOrd);
  const subgroup: number[] = [0];
  inSubgroup[0] = 1;
  for (let idx = 0; idx < subgroup.length; ++idx) {
    const g0 = subgroup[idx];
    for (let j = 0; j < gens.length; ++j) {
      const g1 = group.leftWord(g0, gens[j]);
      if (!inSubgroup[g1]) {
        inSubgroup[g1] = 1;
        subgroup.push(g1);
      }
    }
  }

  // Build vertex cosets
  const coset = new Int32Array(gOrd).fill(-1);
  let ord = 0;
  for (let idx = 0; idx < subgroup.length; ++idx) {
    const g0 = subgroup[idx];
    if (coset[g0] !== -1) continue;

    const c0 = ord++;
    coset[g0] = c0;
    const members: number[] = [g0];
    for (let i = 0; i < members.length; ++i) {
      const g1 = members[i];
      for (let w = 0; w < vCogens.length; ++w) {
        const g2 = group.leftWord(g1, vCogens[w]);
        if (coset[g2] !== -1) continue;
        coset[g2] = c0;
        members.push(g2);
      }
    }
  }

  // Build symmetric edge lists
  const neighSets: Set<number>[] = Array.from({ length: ord }, () => new Set());
  for (let idx = 0; idx < subgroup.length; ++idx) {
    const g0 = subgroup[idx];
    const c0 = coset[g0];
    for (let w = 0; w < eGens.length; ++w) {
      const g1 = group.leftWord(g0, eGens[w]);
      const c1 = coset[g1];
      if (c0 !== c1) {
        neighSets[c0].add(c1);
        neighSets[c1].add(c0);
      }
    }
  }

  const adj: number[][] = new Array(ord);
  let totalHalfEdges = 0;
  for (let c = 0; c < ord; ++c) {
    const arr = Array.from(neighSets[c]).sort((a, b) => a - b);
    adj[c] = arr;
    totalHalfEdges += arr.length;
  }
  const deg = ord > 0 ? adj[0].length : 0;
  const numEdges = totalHalfEdges / 2;

  const edges = new Uint32Array(numEdges * 2);
  let ePtr = 0;
  for (let u = 0; u < ord; ++u) {
    const nu = adj[u];
    for (let k = 0; k < nu.length; ++k) {
      const v = nu[k];
      if (u < v) {
        edges[ePtr++] = u;
        edges[ePtr++] = v;
      }
    }
  }

  // Build faces via right-action orbit of basic face loops
  const faces: number[][] = [];
  for (let fg = 0; fg < fGens.length; ++fg) {
    const fGen = fGens[fg];
    if (fGen.length === 0) continue;

    // Basic face cycle in group
    const basic: number[] = [0];
    let g0 = 0;
    for (let c = 0; ; ++c) {
      g0 = group.left(g0, fGen[c % fGen.length]);
      if (c >= fGen.length && g0 === 0) break;
      if (inSubgroup[g0] && g0 !== basic[basic.length - 1]) {
        basic.push(g0);
      }
    }

    // Orbit of basic face under right action of gens
    const facesG: number[][] = [basic];
    const seenG = new Set<string>([canonicalRingKey(basic)]);
    for (let i = 0; i < facesG.length; ++i) {
      const f = facesG[i];
      for (let j = 0; j < gens.length; ++j) {
        const fj = new Array<number>(f.length);
        for (let c = 0; c < f.length; ++c) {
          fj[c] = group.rightWord(f[c], gens[j]);
        }
        const key = canonicalRingKey(fj);
        if (!seenG.has(key)) {
          seenG.add(key);
          facesG.push(fj);
        }
      }
    }

    // Project faces down to quotient graph
    const seenQ = new Set<string>();
    for (let i = 0; i < facesG.length; ++i) {
      const fgRing = facesG[i];
      const qFace: number[] = [coset[fgRing[0]]];
      for (let k = 1; k < fgRing.length; ++k) {
        const c = coset[fgRing[k]];
        if (c !== qFace[qFace.length - 1] && c !== qFace[0]) {
          qFace.push(c);
        }
      }
      if (qFace.length < 3) continue;
      const key = canonicalRingKey(qFace);
      if (!seenQ.has(key)) {
        seenQ.add(key);
        faces.push(qFace);
      }
    }
  }
  const ordF = faces.length;

  // Vertex coset words (only needed if vCogens has multi-letter words)
  const needsCosetWords = vCogens.some((w) => w.length > 1);
  const vertexCoset: Word[] = [];
  if (needsCosetWords) {
    for (let idx = 0; idx < subgroup.length; ++idx) {
      const g0 = subgroup[idx];
      if (coset[g0] === 0) vertexCoset.push(group.parse(g0));
    }
  }

  // Build 4D geometry
  const { genReps, origin } = buildGeom(coxeter, vertexCoset, gens, vCogens, weights);
  const points64: Vec4[] = new Array(ord);
  const pointed = new Uint8Array(ord);
  points64[0] = origin;
  pointed[0] = 1;

  // Propagate vertex coordinates via right action of subgroup generators
  const isReached = new Uint8Array(gOrd);
  const reached: number[] = [0];
  isReached[0] = 1;
  for (let idx = 0; idx < reached.length; ++idx) {
    const g0 = reached[idx];
    const c0 = coset[g0];
    for (let j = 0; j < gens.length; ++j) {
      const g1 = group.rightWord(g0, gens[j]);
      if (!isReached[g1]) {
        const c1 = coset[g1];
        if (!pointed[c1]) {
          points64[c1] = mat4MulVec4(genReps[j], points64[c0]);
          pointed[c1] = 1;
        }
        isReached[g1] = 1;
        reached.push(g1);
      }
    }
  }

  // Pack vertex points into Float32Array + compute Hopf phases & projected radius
  const points = new Float32Array(ord * 4);
  const phases = new Float32Array(ord);
  let projectedRadius = 0;
  for (let v = 0; v < ord; ++v) {
    const p = points64[v];
    points[v * 4 + 0] = p[0];
    points[v * 4 + 1] = p[1];
    points[v * 4 + 2] = p[2];
    points[v * 4 + 3] = p[3];
    phases[v] = hopfPhase(p[0], p[1], p[2], p[3]);

    const s = stereoScale(p[3]);
    const r = s * Math.hypot(p[0], p[1], p[2]);
    if (r > projectedRadius) projectedRadius = r;
  }

  // Compute face centers and 4D face normals
  const faceCenters = new Float32Array(ordF * 4);
  const faceNormals = new Float32Array(ordF * 4);
  for (let f = 0; f < ordF; ++f) {
    const ring = faces[f];
    const a = points64[ring[0]];
    const b = points64[ring[1]];
    const c = points64[ring[2]];
    const n = normalize4(cross4(a, b, c));
    faceNormals[f * 4 + 0] = n[0];
    faceNormals[f * 4 + 1] = n[1];
    faceNormals[f * 4 + 2] = n[2];
    faceNormals[f * 4 + 3] = n[3];

    const ctr: Vec4 = [0, 0, 0, 0];
    for (let k = 0; k < ring.length; ++k) {
      const p = points64[ring[k]];
      ctr[0] += p[0];
      ctr[1] += p[1];
      ctr[2] += p[2];
      ctr[3] += p[3];
    }
    normalize4(ctr);
    faceCenters[f * 4 + 0] = ctr[0];
    faceCenters[f * 4 + 1] = ctr[1];
    faceCenters[f * 4 + 2] = ctr[2];
    faceCenters[f * 4 + 3] = ctr[3];
  }

  // Standard half-edge length rad0 and default tube radius (matching drawing.C)
  let rad0 = 0.25;
  if (ord > 0 && adj[0].length > 0) {
    const p0 = points64[0];
    const p1 = points64[adj[0][0]];
    rad0 =
      0.5 *
      Math.hypot(p0[0] - p1[0], p0[1] - p1[1], p0[2] - p1[2], p0[3] - p1[3]);
  }
  const fillFactor = 0.35;
  const totTubeLen = Math.max(1e-6, ord * Math.max(1, deg) * rad0);
  const rawTubeRad = fillFactor / Math.sqrt(totTubeLen);
  const defaultTubeRad = Math.max(0.01 * rad0, Math.min(0.8 * rad0, rawTubeRad));

  // Lexicographic vertex ordering for Go-board history playback (matching drawing.C)
  const indexed = new Array<{ level: number; idx: number }>(ord);
  for (let i = 0; i < ord; ++i) {
    const p = points64[i];
    let level = p[0];
    for (let j = 1; j < 4; ++j) {
      level = p[j] + 0.01 * level;
    }
    indexed[i] = { level: -level, idx: i };
  }
  indexed.sort((a, b) => a.level - b.level);
  const lexOrder = new Uint32Array(ord);
  for (let i = 0; i < ord; ++i) lexOrder[i] = indexed[i].idx;

  return {
    ord,
    deg,
    numEdges,
    ordF,
    adj,
    edges,
    points,
    phases,
    faces,
    faceCenters,
    faceNormals,
    rad0,
    defaultTubeRad,
    projectedRadius: Math.max(0.2, projectedRadius),
    lexOrder,
  };
}
