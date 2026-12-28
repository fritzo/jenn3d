/**
 * Client-side 3D STL (Binary) and Graph Text Exporters for Jenn3D.
 * Matches export_stl() / export_graph() from drawing.C and todd_coxeter.C,
 * outputting compact standard Binary STL suitable for 3D printing & slicers.
 */

import { PROJ_W0, type Mat4 } from "../math/linalg.ts";
import type { PolytopeGraph } from "../math/todd_coxeter.ts";
import type { GoBoard } from "../math/go_game.ts";
import type { RenderSettings } from "./renderer.ts";

const SPH_FACTOR = 0.7;

/** Export polytope graph in Jenn3D's classic .graph text format. */
export function exportGraphText(graph: PolytopeGraph): string {
  const lines: string[] = [
    "GRAPH",
    `${graph.ord} VERTICES`,
    `${graph.numEdges} EDGES`,
  ];
  for (let e = 0; e < graph.numEdges; ++e) {
    lines.push(`${graph.edges[e * 2]} ${graph.edges[e * 2 + 1]} 1`);
  }
  lines.push("");
  return lines.join("\n");
}

function stereoProject3(
  x: number,
  y: number,
  z: number,
  w: number,
): [number, number, number, number] {
  const s = Math.abs(1 / (PROJ_W0 + w));
  return [s * x, s * y, s * z, s];
}

/**
 * Generates a Binary STL buffer of the currently projected polytope
 * (vertices as UV spheres + edges as bowed geodesic tubes, with optional
 * minimum-thickness `coating` for 3D printing).
 */
export function exportBinarySTL(
  graph: PolytopeGraph,
  goBoard: GoBoard,
  theta: Mat4,
  settings: RenderSettings,
): ArrayBuffer {
  const tris: number[] = []; // flat [x1,y1,z1, x2,y2,z2, x3,y3,z3, ...]

  const pushTri = (
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
  ) => {
    const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
    const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-10 || !Number.isFinite(nLen)) return;
    tris.push(
      nx / nLen, ny / nLen, nz / nLen,
      x1, y1, z1,
      x2, y2, z2,
      x3, y3, z3,
    );
  };

  // Pre-rotate all vertices into current 4D orientation
  const ord = graph.ord;
  const rotPts = new Float64Array(ord * 4);
  for (let v = 0; v < ord; ++v) {
    const i = v * 4;
    const x = graph.points[i], y = graph.points[i + 1], z = graph.points[i + 2], w = graph.points[i + 3];
    rotPts[i + 0] = theta[0] * x + theta[1] * y + theta[2] * z + theta[3] * w;
    rotPts[i + 1] = theta[4] * x + theta[5] * y + theta[6] * z + theta[7] * w;
    rotPts[i + 2] = theta[8] * x + theta[9] * y + theta[10] * z + theta[11] * w;
    rotPts[i + 3] = theta[12] * x + theta[13] * y + theta[14] * z + theta[15] * w;
  }

  const hq = settings.highQuality;
  const coating = settings.coating;
  const sphRadBase = Math.max(
    settings.tubeRad,
    SPH_FACTOR * settings.tubeRad * Math.sqrt(Math.max(1, graph.deg)),
  );

  // 1. Export vertex spheres
  if (settings.drawVerts) {
    const latSteps = hq ? 18 : 12;
    const lonSteps = hq ? 32 : 20;
    for (let v = 0; v < ord; ++v) {
      const st = goBoard.states[v];
      if (!settings.gridOn && st === 0) continue;
      const i = v * 4;
      const px = rotPts[i], py = rotPts[i + 1], pz = rotPts[i + 2], pw = rotPts[i + 3];
      const r = Math.min(1.4, sphRadBase * (st === 0 ? 0.25 : 1));
      const cr = Math.cos(r);
      const sr = Math.sin(r);
      const denom = cr + pw;
      if (denom <= 1e-3) continue;

      const cx = px / denom;
      const cy = py / denom;
      const cz = pz / denom;
      const rad = sr / denom + coating;
      if (rad > 1e4) continue;

      for (let a = 0; a < latSteps; ++a) {
        const phi0 = (Math.PI * a) / latSteps;
        const phi1 = (Math.PI * (a + 1)) / latSteps;
        const sp0 = Math.sin(phi0), cp0 = Math.cos(phi0);
        const sp1 = Math.sin(phi1), cp1 = Math.cos(phi1);
        for (let b = 0; b < lonSteps; ++b) {
          const th0 = (2 * Math.PI * b) / lonSteps;
          const th1 = (2 * Math.PI * (b + 1)) / lonSteps;
          const ct0 = Math.cos(th0), st0 = Math.sin(th0);
          const ct1 = Math.cos(th1), st1 = Math.sin(th1);

          const x00 = cx + rad * sp0 * ct0, y00 = cy + rad * sp0 * st0, z00 = cz + rad * cp0;
          const x01 = cx + rad * sp0 * ct1, y01 = cy + rad * sp0 * st1, z01 = cz + rad * cp0;
          const x10 = cx + rad * sp1 * ct0, y10 = cy + rad * sp1 * st0, z10 = cz + rad * cp1;
          const x11 = cx + rad * sp1 * ct1, y11 = cy + rad * sp1 * st1, z11 = cz + rad * cp1;

          if (a > 0) pushTri(x00, y00, z00, x10, y10, z10, x01, y01, z01);
          if (a < latSteps - 1) pushTri(x01, y01, z01, x10, y10, z10, x11, y11, z11);
        }
      }
    }
  }

  // 2. Export geodesic edge tubes
  if (settings.drawEdges) {
    const segU = !settings.curved ? 1 : hq ? 22 : 12;
    const segV = hq ? 22 : 14;
    const cosTab = new Float64Array(segV + 1);
    const sinTab = new Float64Array(segV + 1);
    for (let j = 0; j <= segV; ++j) {
      const ang = (2 * Math.PI * j) / segV;
      cosTab[j] = Math.cos(ang);
      sinTab[j] = Math.sin(ang);
    }

    const ringPrev = new Float64Array((segV + 1) * 3);
    const ringCurr = new Float64Array((segV + 1) * 3);

    for (let e = 0; e < graph.numEdges; ++e) {
      const u = graph.edges[e * 2];
      const v = graph.edges[e * 2 + 1];
      const su = goBoard.states[u];
      const sv = goBoard.states[v];
      if (!settings.gridOn && (su === 0 || su !== sv)) continue;

      const u4 = u * 4, v4 = v * 4;
      const p0x = rotPts[u4], p0y = rotPts[u4 + 1], p0z = rotPts[u4 + 2], p0w = rotPts[u4 + 3];
      const p1x = rotPts[v4], p1y = rotPts[v4 + 1], p1z = rotPts[v4 + 2], p1w = rotPts[v4 + 3];

      let pmx = p0x + p1x, pmy = p0y + p1y, pmz = p0z + p1z, pmw = p0w + p1w;
      const pmLen = Math.hypot(pmx, pmy, pmz, pmw);
      if (pmLen < 1e-6) continue;
      pmx /= pmLen; pmy /= pmLen; pmz /= pmLen; pmw /= pmLen;
      if (Math.min(p0w, p1w, pmw) < -0.995) continue;

      const [y0x, y0y, y0z, sc0] = stereoProject3(p0x, p0y, p0z, p0w);
      const [y1x, y1y, y1z, sc1] = stereoProject3(p1x, p1y, p1z, p1w);
      const [ymx, ymy, ymz] = stereoProject3(pmx, pmy, pmz, pmw);

      const chx = y1x - y0x, chy = y1y - y0y, chz = y1z - y0z;
      let plx = (ymy - y0y) * chz - (ymz - y0z) * chy;
      let ply = (ymz - y0z) * chx - (ymx - y0x) * chz;
      let plz = (ymx - y0x) * chy - (ymy - y0y) * chx;
      let plLen = Math.hypot(plx, ply, plz);
      if (plLen < 1e-8) {
        const upx = Math.abs(chx) < 0.8 * Math.hypot(chx, chy, chz) ? 1 : 0;
        const upy = 1 - upx;
        plx = chy * 0 - chz * upy;
        ply = chz * upx - chx * 0;
        plz = chx * upy - chy * upx;
        plLen = Math.hypot(plx, ply, plz);
      }
      if (plLen < 1e-10) continue;
      plx /= plLen; ply /= plLen; plz /= plLen;

      const r0 = settings.tubeRad * (su === 0 ? 0.25 : 1);
      const r1 = settings.tubeRad * (sv === 0 ? 0.25 : 1);

      let tx = p1x - p0x, ty = p1y - p0y, tz = p1z - p0z, tw = p1w - p0w;
      const tLen4 = Math.hypot(tx, ty, tz, tw);
      if (tLen4 < 1e-8) continue;
      tx /= tLen4; ty /= tLen4; tz /= tLen4; tw /= tLen4;

      for (let s = 0; s <= segU; ++s) {
        const t = s / segU;
        let cx: number, cy: number, cz: number, sc: number;
        let t3x: number, t3y: number, t3z: number;

        if (settings.curved) {
          let ptx = p0x * (1 - t) + p1x * t;
          let pty = p0y * (1 - t) + p1y * t;
          let ptz = p0z * (1 - t) + p1z * t;
          let ptw = p0w * (1 - t) + p1w * t;
          const ptLen = Math.hypot(ptx, pty, ptz, ptw);
          ptx /= ptLen; pty /= ptLen; ptz /= ptLen; ptw /= ptLen;
          [cx, cy, cz, sc] = stereoProject3(ptx, pty, ptz, ptw);
          const dot = ptx * tx + pty * ty + ptz * tz + ptw * tw;
          const pix = tx - dot * ptx;
          const piy = ty - dot * pty;
          const piz = tz - dot * ptz;
          const piw = tw - dot * ptw;
          t3x = pix - piw * cx;
          t3y = piy - piw * cy;
          t3z = piz - piw * cz;
        } else {
          cx = y0x * (1 - t) + y1x * t;
          cy = y0y * (1 - t) + y1y * t;
          cz = y0z * (1 - t) + y1z * t;
          sc = sc0 * (1 - t) + sc1 * t;
          t3x = chx; t3y = chy; t3z = chz;
        }

        const t3Len = Math.hypot(t3x, t3y, t3z);
        if (t3Len < 1e-9) continue;
        t3x /= t3Len; t3y /= t3Len; t3z /= t3Len;

        const d = plx * t3x + ply * t3y + plz * t3z;
        let nx = plx - d * t3x, ny = ply - d * t3y, nz = plz - d * t3z;
        const nLen = Math.hypot(nx, ny, nz);
        if (nLen < 1e-9) continue;
        nx /= nLen; ny /= nLen; nz /= nLen;

        const bx = t3y * nz - t3z * ny;
        const by = t3z * nx - t3x * nz;
        const bz = t3x * ny - t3y * nx;

        const rad = Math.hypot(t * r1, (1 - t) * r0) * sc + coating;

        for (let j = 0; j <= segV; ++j) {
          const c = cosTab[j], sn = sinTab[j];
          ringCurr[j * 3 + 0] = cx + rad * (c * nx + sn * bx);
          ringCurr[j * 3 + 1] = cy + rad * (c * ny + sn * by);
          ringCurr[j * 3 + 2] = cz + rad * (c * nz + sn * bz);
        }

        if (s > 0) {
          for (let j = 0; j < segV; ++j) {
            const j0 = j * 3;
            const j1 = (j + 1) * 3;
            pushTri(
              ringPrev[j0], ringPrev[j0 + 1], ringPrev[j0 + 2],
              ringPrev[j1], ringPrev[j1 + 1], ringPrev[j1 + 2],
              ringCurr[j0], ringCurr[j0 + 1], ringCurr[j0 + 2],
            );
            pushTri(
              ringPrev[j1], ringPrev[j1 + 1], ringPrev[j1 + 2],
              ringCurr[j1], ringCurr[j1 + 1], ringCurr[j1 + 2],
              ringCurr[j0], ringCurr[j0 + 1], ringCurr[j0 + 2],
            );
          }
        }
        ringPrev.set(ringCurr);
      }
    }
  }

  // Pack Binary STL: 80-byte header + 4-byte uint32 count + 50 bytes per triangle
  const numTris = tris.length / 12;
  const buf = new ArrayBuffer(84 + numTris * 50);
  const bytes = new Uint8Array(buf);
  const headerText = "Jenn3D WebGL2 Binary STL Export";
  for (let i = 0; i < headerText.length; ++i) {
    bytes[i] = headerText.charCodeAt(i);
  }
  const view = new DataView(buf);
  view.setUint32(80, numTris, true);

  let offset = 84;
  for (let t = 0; t < numTris; ++t) {
    const base = t * 12;
    for (let k = 0; k < 12; ++k) {
      view.setFloat32(offset, tris[base + k], true);
      offset += 4;
    }
    view.setUint16(offset, 0, true);
    offset += 2;
  }

  return buf;
}
