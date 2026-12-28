/**
 * Complete preset polytope catalog ported from menus.C.
 * Includes all 21 families (~180 models) + keyboard shortcuts + URL slug support.
 */

import { decodePolytopeCode, type PolytopeSpec } from "./todd_coxeter.ts";

export interface ModelPreset {
  id: string;
  name: string;
  family: string;
  code: number;
  edges?: number;
  faces?: number;
  weights?: number;
  shortcut?: string;
}

export interface ModelFamily {
  id: string;
  name: string;
  models: ModelPreset[];
}

const FAM_LABELS = [
  "full", "1", "2", "3", "4",
  "1,2", "1,3", "1,4", "2,3", "2,4", "3,4",
  "1,2,3", "1,2,4", "1,3,4", "2,3,4",
];

function makeQuotientFamily(
  id: string,
  name: string,
  prefix: string,
  nums: number[],
): ModelFamily {
  return {
    id,
    name,
    models: nums.map((code, idx) => ({
      id: `${id}-${idx === 0 ? "full" : FAM_LABELS[idx].replace(/,/g, "")}`,
      name: idx === 0 ? prefix : `${prefix} (${FAM_LABELS[idx]})`,
      family: name,
      code,
    })),
  };
}

export const MODEL_FAMILIES: ModelFamily[] = [
  {
    id: "polychora",
    name: "Regular Polychora",
    models: [
      { id: "5-cell", name: "5-cell (Simplex)", family: "Regular Polychora", code: 322323234, shortcut: "F1" },
      { id: "8-cell", name: "8-cell (Hypercube)", family: "Regular Polychora", code: 422323234, shortcut: "F2" },
      { id: "16-cell", name: "16-cell (Orthoplex)", family: "Regular Polychora", code: 322324234, shortcut: "F3" },
      { id: "24-cell", name: "24-cell", family: "Regular Polychora", code: 322423234, shortcut: "F4" },
      { id: "120-cell", name: "120-cell", family: "Regular Polychora", code: 522323234, shortcut: "F5" },
      { id: "600-cell", name: "600-cell", family: "Regular Polychora", code: 322325234, shortcut: "F6" },
    ],
  },
  {
    id: "bitrunc-chora",
    name: "Bitruncated Polychora",
    models: [
      { id: "bt-5-cell", name: "bt. 5-cell", family: "Bitruncated Polychora", code: 322323014 },
      { id: "bt-8-cell", name: "bt. 8-cell", family: "Bitruncated Polychora", code: 422323014 },
      { id: "bt-24-cell", name: "bt. 24-cell", family: "Bitruncated Polychora", code: 322423014 },
      { id: "bt-120-cell", name: "bt. 120-cell", family: "Bitruncated Polychora", code: 522323014, shortcut: "Shift+F6" },
    ],
  },
  {
    id: "trunc-chora",
    name: "Truncated Polychora",
    models: [
      { id: "t-5-cell", name: "t. 5-cell", family: "Truncated Polychora", code: 322323034 },
      { id: "t-8-cell", name: "t. 8-cell", family: "Truncated Polychora", code: 422323034 },
      { id: "t-16-cell", name: "t. 16-cell", family: "Truncated Polychora", code: 322324034 },
      { id: "t-24-cell", name: "t. 24-cell", family: "Truncated Polychora", code: 322423034 },
      { id: "t-120-cell", name: "t. 120-cell", family: "Truncated Polychora", code: 522323034, shortcut: "Shift+F3" },
      { id: "t-600-cell", name: "t. 600-cell", family: "Truncated Polychora", code: 322325034 },
    ],
  },
  {
    id: "edge-trunc-chora",
    name: "Edge-Truncated Polychora",
    models: [
      { id: "et-5-cell", name: "e.t. 5-cell", family: "Edge-Truncated Polychora", code: 322323024 },
      { id: "et-8-cell", name: "e.t. 8-cell", family: "Edge-Truncated Polychora", code: 422323024 },
      { id: "et-16-cell", name: "e.t. 16-cell", family: "Edge-Truncated Polychora", code: 322324024 },
      { id: "et-24-cell", name: "e.t. 24-cell", family: "Edge-Truncated Polychora", code: 322423024 },
      { id: "et-120-cell", name: "e.t. 120-cell", family: "Edge-Truncated Polychora", code: 522323024, shortcut: "Shift+F4" },
      { id: "et-600-cell", name: "e.t. 600-cell", family: "Edge-Truncated Polychora", code: 322325024 },
    ],
  },
  {
    id: "polyhedra",
    name: "Regular Polyhedra",
    models: [
      { id: "tetrahedron", name: "Tetrahedron", family: "Regular Polyhedra", code: 322322234 },
      { id: "cube", name: "Cube", family: "Regular Polyhedra", code: 422322234 },
      { id: "octahedron", name: "Octahedron", family: "Regular Polyhedra", code: 322422234 },
      { id: "dodecahedron", name: "Dodecahedron", family: "Regular Polyhedra", code: 522322234 },
      { id: "icosahedron", name: "Icosahedron", family: "Regular Polyhedra", code: 322522234 },
    ],
  },
  {
    id: "trunc-hedra",
    name: "Truncated Polyhedra",
    models: [
      { id: "t-tetra", name: "t. Tetrahedron", family: "Truncated Polyhedra", code: 322322034 },
      { id: "t-cube", name: "t. Cube", family: "Truncated Polyhedra", code: 422322034 },
      { id: "t-octa", name: "t. Octahedron", family: "Truncated Polyhedra", code: 322422034 },
      { id: "t-icosa", name: "t. Icosahedron (Buckyball)", family: "Truncated Polyhedra", code: 322522034 },
      { id: "t-dodeca", name: "t. Dodecahedron", family: "Truncated Polyhedra", code: 522322034 },
    ],
  },
  {
    id: "edge-trunc-hedra",
    name: "Edge-Truncated Polyhedra",
    models: [
      { id: "et-tetra", name: "e.t. Tetrahedron", family: "Edge-Truncated Polyhedra", code: 322322024 },
      { id: "et-cube", name: "e.t. Cube", family: "Edge-Truncated Polyhedra", code: 422322024 },
      { id: "et-octa", name: "e.t. Octahedron", family: "Edge-Truncated Polyhedra", code: 322422024 },
      { id: "et-dodeca", name: "e.t. Dodecahedron", family: "Edge-Truncated Polyhedra", code: 522322024 },
      { id: "et-icosa", name: "e.t. Icosahedron", family: "Edge-Truncated Polyhedra", code: 322522024 },
    ],
  },
  {
    id: "duoprisms",
    name: "Duoprisms (Tori)",
    models: [
      { id: "3x3", name: "3×3 Torus", family: "Duoprisms (Tori)", code: 322223014 },
      { id: "4x4", name: "4×4 Torus", family: "Duoprisms (Tori)", code: 222222000 },
      { id: "4x5", name: "4×5 Torus", family: "Duoprisms (Tori)", code: 222225004 },
      { id: "4x6", name: "4×6 Torus", family: "Duoprisms (Tori)", code: 222223000 },
      { id: "5x5", name: "5×5 Torus", family: "Duoprisms (Tori)", code: 522225014 },
      { id: "4x10", name: "4×10 Torus", family: "Duoprisms (Tori)", code: 222225000 },
      { id: "12x12", name: "12×12 Torus", family: "Duoprisms (Tori)", code: 622226000 },
      { id: "18x18", name: "18×18 Torus", family: "Duoprisms (Tori)", code: 922229000, shortcut: "F7" },
    ],
  },
  {
    id: "cayley",
    name: "Cayley Graphs",
    models: [
      { id: "cayley-222", name: "2-2-2", family: "Cayley Graphs", code: 222222000 },
      { id: "cayley-223", name: "2-2-3", family: "Cayley Graphs", code: 322222000 },
      { id: "cayley-225", name: "2-2-5", family: "Cayley Graphs", code: 522222000 },
      { id: "cayley-229", name: "2-2-9", family: "Cayley Graphs", code: 922222000 },
      { id: "cayley-233", name: "2-3-3", family: "Cayley Graphs", code: 322322000 },
      { id: "cayley-234", name: "2-3-4", family: "Cayley Graphs", code: 422322000 },
      { id: "cayley-235", name: "2-3-5", family: "Cayley Graphs", code: 522322000 },
      { id: "cayley-333", name: "3-3-3 (A4)", family: "Cayley Graphs", code: 322323000, shortcut: "F8" },
      { id: "cayley-Y", name: "Y (D4)", family: "Cayley Graphs", code: 333222000, shortcut: "F9" },
      { id: "cayley-334", name: "3-3-4 (B4)", family: "Cayley Graphs", code: 422323000, shortcut: "F10" },
      { id: "cayley-343", name: "3-4-3 (F4)", family: "Cayley Graphs", code: 322423000, shortcut: "F11" },
      { id: "cayley-335", name: "3-3-5 (H4, 14.4k)", family: "Cayley Graphs", code: 522323000, shortcut: "F12" },
    ],
  },
  {
    id: "solids",
    name: "Solids",
    models: [
      { id: "solid-torus", name: "Torus", family: "Solids", code: 722227000, edges: 81111, faces: 8011110, weights: 1111 },
      { id: "solid-cubes", name: "Cubes", family: "Solids", code: 422323023, edges: 80001, faces: 8000001, weights: 1111 },
      { id: "solid-8hedra", name: "Octahedra", family: "Solids", code: 322324034, edges: 80010, faces: 8001000, weights: 1111 },
      { id: "solid-12hedra", name: "Dodecahedra", family: "Solids", code: 522323023, edges: 80001, faces: 8000001, weights: 1222 },
      { id: "solid-20hedra", name: "Icosahedra", family: "Solids", code: 322325034, edges: 80010, faces: 8001000, weights: 2333 },
      { id: "solid-4hedra", name: "Tetrahedra", family: "Solids", code: 522323034, edges: 80010, faces: 8001000, weights: 1111 },
      { id: "solid-6prisms", name: "Hexagonal Prisms", family: "Solids", code: 322423000, edges: 81011, faces: 8010101, weights: 1111 },
      { id: "solid-8prisms", name: "Octagonal Prisms", family: "Solids", code: 422323000, edges: 81011, faces: 8010101, weights: 1111 },
    ],
  },
  {
    id: "mazes",
    name: "Glass Mazes",
    models: [
      { id: "maze-35", name: "{3,5} Prairie of Glass", family: "Glass Mazes", code: 322522000, edges: 1111, faces: 8110011, weights: 1111 },
      { id: "maze-333", name: "{3,3,3} House of Glass", family: "Glass Mazes", code: 322323000, edges: 1111, faces: 8011110, weights: 1111 },
      { id: "maze-334", name: "{3,3,4} Block of Glass", family: "Glass Mazes", code: 422323000, edges: 1111, faces: 8011110, weights: 1111 },
      { id: "maze-343", name: "{3,4,3} Town of Glass", family: "Glass Mazes", code: 322423000, edges: 1111, faces: 8110011, weights: 1111 },
      { id: "maze-335a", name: "{3,3,5}a City of Glass 0", family: "Glass Mazes", code: 522323013, edges: 1111, faces: 8011000, weights: 2111 },
      { id: "maze-335b", name: "{3,3,5}b City of Glass 1", family: "Glass Mazes", code: 522323004, edges: 1111, faces: 8011110, weights: 1111 },
      { id: "maze-335c", name: "{3,3,5}c City of Glass 2", family: "Glass Mazes", code: 522323003, edges: 1111, faces: 8011110, weights: 1111 },
      { id: "maze-335d", name: "{3,3,5}d World of Glass", family: "Glass Mazes", code: 522323000, edges: 1111, faces: 8011110, weights: 2111 },
    ],
  },
  makeQuotientFamily("fam-222", "2-2-2 Family", "2-2-2", [
    222222000, 222222001, 222222002, 222222003, 222222004,
    222222012, 222222013, 222222014, 222222023, 222222024,
    222222034, 222222123, 222222124, 222222134, 222222234,
  ]),
  makeQuotientFamily("fam-227", "2-2-7 Family", "2-2-7", [
    722222000, 722222001, 722222002, 722222003, 722222004,
    722222012, 722222013, 722222014, 722222023, 722222024,
    722222034, 722222123, 722222124, 722222134, 722222234,
  ]),
  makeQuotientFamily("fam-233", "2-3-3 Family", "2-3-3", [
    322322000, 322322001, 322322002, 322322003, 322322004,
    322322012, 322322013, 322322014, 322322023, 322322024,
    322322034, 322322123, 322322124, 322322134, 322322234,
  ]),
  makeQuotientFamily("fam-234", "2-3-4 Family", "2-3-4", [
    422322000, 422322001, 422322002, 422322003, 422322004,
    422322012, 422322013, 422322014, 422322023, 422322024,
    422322034, 422322123, 422322124, 422322134, 422322234,
  ]),
  makeQuotientFamily("fam-235", "2-3-5 Family", "2-3-5", [
    522322000, 522322001, 522322002, 522322003, 522322004,
    522322012, 522322013, 522322014, 522322023, 522322024,
    522322034, 522322123, 522322124, 522322134, 522322234,
  ]),
  makeQuotientFamily("fam-Y", "Y (D4) Family", "Y", [
    333222000, 333222001, 333222002, 333222003, 333222004,
    333222012, 333222013, 333222014, 333222023, 333222024,
    333222034, 333222123, 333222124, 333222134, 333222234,
  ]),
  makeQuotientFamily("fam-333", "3-3-3 (A4) Family", "3-3-3", [
    322323000, 322323001, 322323002, 322323003, 322323004,
    322323012, 322323013, 322323014, 322323023, 322323024,
    322323034, 322323123, 322323124, 322323134, 322323234,
  ]),
  makeQuotientFamily("fam-334", "3-3-4 (B4) Family", "3-3-4", [
    422323000, 422323001, 422323002, 422323003, 422323004,
    422323012, 422323013, 422323014, 422323023, 422323024,
    422323034, 322324234, 422323124, 422323134, 422323234,
  ]),
  makeQuotientFamily("fam-343", "3-4-3 (F4) Family", "3-4-3", [
    322423000, 322423001, 322423002, 322423003, 322423004,
    322423012, 322423013, 322423014, 322423023, 322423024,
    322423034, 322423123, 322423124, 322423134, 322423234,
  ]),
  makeQuotientFamily("fam-335", "3-3-5 (H4) Family", "3-3-5", [
    522323000, 522323001, 522323002, 522323003, 522323004,
    522323012, 522323013, 522323014, 522323023, 522323024,
    522323034, 322325234, 522323124, 522323134, 522323234,
  ]),
];

export const ALL_MODELS: ModelPreset[] = MODEL_FAMILIES.flatMap((f) => f.models);
export const MODEL_BY_ID = new Map<string, ModelPreset>(
  ALL_MODELS.map((m) => [m.id, m]),
);

/** F1-F12 and Shift+F1-F12 shortcuts matching main.C. */
export const FKEY_SHORTCUTS: Record<string, number> = {
  F1: 322323234, // 5-cell
  F2: 422323234, // 8-cell
  F3: 322324234, // 16-cell
  F4: 322423234, // 24-cell
  F5: 522323234, // 120-cell
  F6: 322325234, // 600-cell
  F7: 922229000, // 18x18 torus
  F8: 322323000, // 3-3-3
  F9: 333222000, // Y
  F10: 422323000, // 3-3-4
  F11: 322423000, // 3-4-3
  F12: 522323000, // 3-3-5
  "Shift+F1": 522323134,
  "Shift+F2": 522323124,
  "Shift+F3": 522323034,
  "Shift+F4": 522323024,
  "Shift+F5": 522323023,
  "Shift+F6": 522323014,
  "Shift+F7": 522323013,
  "Shift+F8": 522323012,
  "Shift+F9": 522323004,
  "Shift+F10": 522323003,
  "Shift+F11": 522323002,
  "Shift+F12": 522323001,
};

export function presetToSpec(preset: ModelPreset): PolytopeSpec {
  return decodePolytopeCode(
    preset.code,
    preset.edges ?? 1111,
    preset.faces ?? 111111,
    preset.weights ?? 1111,
  );
}
