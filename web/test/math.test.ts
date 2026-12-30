import test from "node:test";
import assert from "node:assert/strict";
import {
  CoxeterGroup,
  buildPolytopeGraph,
  decodePolytopeCode,
} from "../src/math/todd_coxeter.ts";
import { ALL_MODELS, MODEL_BY_ID, presetToSpec } from "../src/math/catalog.ts";
import { Animator } from "../src/math/animation.ts";
import { GoBoard, GO_BLACK, GO_WHITE } from "../src/math/go_game.ts";
import { TrailSystem } from "../src/math/trail.ts";
import { exportBinarySTL, exportGraphText } from "../src/render/exporter.ts";
import { buildFaceMesh } from "../src/render/geometry.ts";

test("Coxeter groups have exact orders and satisfy all relations", () => {
  const cases: Array<[string, number[], number]> = [
    ["2-2-2 (A1^4)", [2, 2, 2, 2, 2, 2], 16],
    ["2-3-3 (A1 x A3)", [3, 2, 2, 3, 2, 2], 48],
    ["2-3-4 (A1 x B3)", [4, 2, 2, 3, 2, 2], 96],
    ["2-3-5 (A1 x H3)", [5, 2, 2, 3, 2, 2], 240],
    ["3-3-3 (A4)", [3, 2, 2, 3, 2, 3], 120],
    ["Y (D4)", [3, 3, 3, 2, 2, 2], 192],
    ["3-3-4 (B4)", [4, 2, 2, 3, 2, 3], 384],
    ["3-4-3 (F4)", [3, 2, 2, 4, 2, 3], 1152],
    ["3-3-5 (H4)", [5, 2, 2, 3, 2, 3], 14400],
  ];

  for (const [name, coxeter, expectedOrd] of cases) {
    const t0 = performance.now();
    const g = new CoxeterGroup(coxeter);
    const ms = (performance.now() - t0).toFixed(1);
    assert.equal(g.ord, expectedOrd, `${name} order mismatch`);

    // Verify involutions s_j^2 = 1 and inverses g * g^-1 = 1
    for (let x = 0; x < g.ord; ++x) {
      for (let j = 0; j < 4; ++j) {
        assert.equal(g.left(g.left(x, j), j), x, `${name}: s_${j}^2 != 1`);
      }
      assert.equal(g.inv[g.inv[x]], x, `${name}: inv(inv(x)) != x`);
    }

    // Verify pairwise relations (s_i s_j)^m_ij = 1 on sampled elements
    let idx = 0;
    for (let i = 0; i < 3; ++i) {
      for (let j = i + 1; j < 4; ++j) {
        const m = coxeter[idx++];
        const step = Math.max(1, Math.floor(g.ord / 64));
        for (let x = 0; x < g.ord; x += step) {
          let cur = x;
          for (let k = 0; k < m; ++k) {
            cur = g.left(g.left(cur, i), j);
          }
          assert.equal(cur, x, `${name}: relation (${i},${j})^${m} failed`);
        }
      }
    }

    console.log(`  [CoxeterGroup] ${name}: order=${g.ord} built in ${ms} ms`);
  }
});

test("Regular polychora have exact combinatorial & S^3 geometric counts", () => {
  // [id, V, E, F, deg]
  const expected: Array<[string, number, number, number, number]> = [
    ["5-cell", 5, 10, 10, 4],
    ["8-cell", 16, 32, 24, 4],
    ["16-cell", 8, 24, 32, 6],
    ["24-cell", 24, 96, 96, 8],
    ["120-cell", 600, 1200, 720, 4],
    ["600-cell", 120, 720, 1200, 12],
    ["bt-120-cell", 3600, 7200, 4320, 4],
    ["18x18", 324, 648, 360, 4],
    ["cayley-335", 14400, 28800, 17040, 4],
  ];

  for (const [id, V, E, F, deg] of expected) {
    const preset = MODEL_BY_ID.get(id);
    assert.ok(preset, `Preset ${id} not found`);
    const t0 = performance.now();
    const graph = buildPolytopeGraph(presetToSpec(preset));
    const ms = (performance.now() - t0).toFixed(1);

    assert.equal(graph.ord, V, `${id} vertices`);
    assert.equal(graph.numEdges, E, `${id} edges`);
    assert.equal(graph.ordF, F, `${id} faces`);
    assert.equal(graph.deg, deg, `${id} degree`);

    // Check every vertex lies on unit S^3
    for (let v = 0; v < graph.ord; ++v) {
      const x = graph.points[v * 4 + 0];
      const y = graph.points[v * 4 + 1];
      const z = graph.points[v * 4 + 2];
      const w = graph.points[v * 4 + 3];
      const len = Math.hypot(x, y, z, w);
      assert.ok(Math.abs(len - 1) < 1e-4, `${id} vertex ${v} norm=${len}`);
    }

    // Check face normals are unit length and orthogonal to all vertices on face
    const faceStep = Math.max(1, Math.floor(graph.ordF / 200));
    for (let f = 0; f < graph.ordF; f += faceStep) {
      const nx = graph.faceNormals[f * 4 + 0];
      const ny = graph.faceNormals[f * 4 + 1];
      const nz = graph.faceNormals[f * 4 + 2];
      const nw = graph.faceNormals[f * 4 + 3];
      const nLen = Math.hypot(nx, ny, nz, nw);
      assert.ok(Math.abs(nLen - 1) < 1e-4, `${id} face ${f} normal len=${nLen}`);

      for (const v of graph.faces[f]) {
        const dot =
          nx * graph.points[v * 4 + 0] +
          ny * graph.points[v * 4 + 1] +
          nz * graph.points[v * 4 + 2] +
          nw * graph.points[v * 4 + 3];
        assert.ok(Math.abs(dot) < 1e-3, `${id} face ${f} dot=${dot}`);
      }
    }

    console.log(
      `  [Polytope] ${id}: V=${graph.ord}, E=${graph.numEdges}, F=${graph.ordF} (${ms} ms)`,
    );
  }
});

test("Solids, Mazes, and sample catalog presets build cleanly", () => {
  assert.ok(ALL_MODELS.length > 150, `Expected >150 presets, got ${ALL_MODELS.length}`);
  const sampleIds = [
    "tetrahedron",
    "dodecahedron",
    "t-icosa",
    "solid-torus",
    "solid-cubes",
    "solid-12hedra",
    "maze-35",
    "maze-343",
    "maze-335a",
  ];
  for (const id of sampleIds) {
    const preset = MODEL_BY_ID.get(id);
    assert.ok(preset, `Missing preset ${id}`);
    const g = buildPolytopeGraph(presetToSpec(preset));
    assert.ok(g.ord > 0 && g.numEdges > 0, `${id} should have vertices & edges`);
  }
});

test("Animator keeps theta strictly in SO(4) over 1000 frames", () => {
  const anim = new Animator();
  anim.kickAmbientDrift();
  anim.toggleCentered();
  for (let i = 0; i < 500; ++i) {
    anim.drift(1 / 120);
  }
  anim.toggleFlying();
  anim.dragChannels = 1;
  anim.setDrag(0, 0);
  for (let i = 0; i < 500; ++i) {
    anim.rotDrag(Math.sin(i * 0.05) * 0.1, Math.cos(i * 0.05) * 0.1);
    anim.drift(1 / 120);
  }

  // Verify theta * theta^T == I
  const m = anim.theta;
  for (let i = 0; i < 4; ++i) {
    for (let j = 0; j < 4; ++j) {
      let dot = 0;
      for (let k = 0; k < 4; ++k) dot += m[i * 4 + k] * m[j * 4 + k];
      const target = i === j ? 1 : 0;
      assert.ok(Math.abs(dot - target) < 1e-6, `SO(4) drift at (${i},${j}): ${dot}`);
    }
  }
});

test("GoBoard supports stone placement, group highlighting, and undo/redo", () => {
  const graph = buildPolytopeGraph(decodePolytopeCode(322423234)); // 24-cell
  const go = new GoBoard(graph);
  assert.equal(go.state(0), GO_BLACK);
  assert.equal(go.back(), true);
  assert.equal(go.forward(), true);
  // Click vertex 0 with WHITE -> removes BLACK stone to EMPTY, then WHITE places stone
  go.play(0, GO_WHITE);
  assert.equal(go.state(0), 0);
  go.play(0, GO_WHITE);
  assert.equal(go.state(0), GO_WHITE);
  go.back();
  assert.equal(go.state(0), 0);
});

test("TrailSystem builds valid line, ribbon, and tube vertex buffers", () => {
  const anim = new Animator();
  anim.toggleFlying();
  for (const style of ["line", "ribbon", "tube"] as const) {
    const trail = new TrailSystem(style);
    for (let i = 0; i < 20; ++i) {
      anim.drift(1 / 60);
      trail.addPoint(anim.theta, anim.time);
    }
    const data = trail.buildRenderData(anim.time);
    assert.equal(data.mode, style);
    assert.equal(data.strips.length, 1);
    assert.ok(data.strips[0].count > 10, `${style} trail should have >10 verts`);
    assert.equal(data.strips[0].vertices.length, data.strips[0].count * 5);
  }
});

test("Binary STL and Graph exporters produce valid output", () => {
  const graph = buildPolytopeGraph(decodePolytopeCode(322323234)); // 5-cell
  const go = new GoBoard(graph);
  const anim = new Animator();

  const txt = exportGraphText(graph);
  assert.ok(txt.startsWith("GRAPH\n5 VERTICES\n10 EDGES\n"));

  const buf = exportBinarySTL(graph, go, anim.theta, {
    drawVerts: true,
    drawEdges: true,
    drawFaces: true,
    fancy: true,
    curved: true,
    wireframe: false,
    hazy: false,
    highQuality: false,
    gridOn: false,
    inStereo: false,
    motionBlur: false,
    highContrast: false,
    reverseColors: false,
    apertureSize: 0.01,
    focusDepth: -0.5,
    eyeSeparation: 0.0625,
    tubeRad: graph.defaultTubeRad,
    coating: 0.05,
  });
  const view = new DataView(buf);
  const numTris = view.getUint32(80, true);
  assert.ok(numTris > 1000, `Expected >1000 triangles in 5-cell STL, got ${numTris}`);
  assert.equal(buf.byteLength, 84 + numTris * 50);
});

test("Face wireframe indices match exact unique triangle edges", () => {
  const graph = buildPolytopeGraph(decodePolytopeCode(322323234)); // 5-cell: 10 triangular faces
  for (const subdivs of [1, 3, 7]) {
    const mesh = buildFaceMesh(graph, subdivs);
    const triEdges = new Set<string>();
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i], b = mesh.indices[i + 1], c = mesh.indices[i + 2];
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        triEdges.add(u < v ? `${u},${v}` : `${v},${u}`);
      }
    }
    const wireEdges = new Set<string>();
    for (let i = 0; i < mesh.wireIndices.length; i += 2) {
      const u = mesh.wireIndices[i], v = mesh.wireIndices[i + 1];
      wireEdges.add(u < v ? `${u},${v}` : `${v},${u}`);
    }
    assert.equal(mesh.wireIndices.length / 2, wireEdges.size, `subdivs=${subdivs}: no duplicate wire edges`);
    assert.equal(wireEdges.size, triEdges.size, `subdivs=${subdivs}: wire edges == tri edges`);
    for (const e of triEdges) {
      assert.ok(wireEdges.has(e), `subdivs=${subdivs}: missing wire edge ${e}`);
    }
  }
});
