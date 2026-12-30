/**
 * Jenn3D Web Application Entry Point.
 * Connects the 4D Coxeter math engine, 6-DOF SO(4) animator, WebGL2 GPU renderer,
 * and floating HUD controls.
 */

import { Animator, TWIST_ANGLE } from "./math/animation.ts";
import {
  FKEY_SHORTCUTS,
  MODEL_BY_ID,
  MODEL_FAMILIES,
  presetToSpec,
  type ModelPreset,
} from "./math/catalog.ts";
import { GO_BLACK, GO_EMPTY, GO_WHITE, GoBoard } from "./math/go_game.ts";
import { TrailSystem, type TrailStyle } from "./math/trail.ts";
import {
  buildPolytopeGraph,
  decodePolytopeCode,
  type PolytopeGraph,
  type PolytopeSpec,
} from "./math/todd_coxeter.ts";
import { exportBinarySTL, exportGraphText } from "./render/exporter.ts";
import { JennRenderer, type RenderSettings } from "./render/renderer.ts";

const BORDER_RADIUS = 1.8;
const ZOOM_IN = 0.85;
const ZOOM_OUT = 1 / 0.85;

// Application state
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
const renderer = new JennRenderer(canvas);
const animator = new Animator();

const settings: RenderSettings = {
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
  eyeSeparation: TWIST_ANGLE,
  tubeRad: 0.04,
  coating: 0.05,
};

let currentGraph: PolytopeGraph;
let currentGo: GoBoard;
let currentTrail: TrailSystem | null = null;
let currentPresetId = "120-cell";
let currentModelName = "120-cell";
let paused = false;
let baseTubeRad = 0.04;

// Drag interaction mode for primary button / touch
type DragMode = "0" | "1" | "2" | "pan";
let activeDragMode: DragMode = "0";
let isPanning = false;
let panLastX = 0;
let panLastY = 0;

// DOM refs
const panelEl = document.getElementById("panel")!;
const btnPanel = document.getElementById("btn-panel")!;
const activeModelLabel = document.getElementById("active-model-label")!;
const statsBadge = document.getElementById("stats-badge")!;
const btnPause = document.getElementById("btn-pause")!;
const btnDrift = document.getElementById("btn-drift")!;
const modelListEl = document.getElementById("model-list")!;
const modelSearchEl = document.getElementById("model-search") as HTMLInputElement;
const sliderThickness = document.getElementById("slider-thickness") as HTMLInputElement;
const valThickness = document.getElementById("val-thickness")!;
const sliderAperture = document.getElementById("slider-aperture") as HTMLInputElement;
const valAperture = document.getElementById("val-aperture")!;
const sliderFocus = document.getElementById("slider-focus") as HTMLInputElement;
const valFocus = document.getElementById("val-focus")!;
const sliderEyeSep = document.getElementById("slider-eye-sep") as HTMLInputElement;
const valEyeSep = document.getElementById("val-eye-sep")!;
const valSpeed = document.getElementById("val-speed")!;
const valCoating = document.getElementById("val-coating")!;
const helpModal = document.getElementById("help-modal")!;

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function syncCustomInputs(spec: PolytopeSpec): void {
  for (let i = 0; i < 6; ++i) {
    const el = document.getElementById(`cx-${i}`) as HTMLInputElement | null;
    if (el) el.value = String(spec.coxeter[i]);
  }
  const stabSet = new Set(spec.vCogens.filter((w) => w.length === 1).map((w) => w[0]));
  for (let i = 0; i < 4; ++i) {
    const el = document.getElementById(`stab-${i}`) as HTMLInputElement | null;
    if (el) el.checked = stabSet.has(i);
    const wEl = document.getElementById(`wt-${i}`) as HTMLInputElement | null;
    if (wEl) wEl.value = String(spec.weights[i]);
  }
}

function loadPolytope(spec: PolytopeSpec, name: string, presetId?: string): void {
  const graph = buildPolytopeGraph(spec);
  currentGraph = graph;
  currentGo = new GoBoard(graph);
  currentModelName = name;
  currentPresetId = presetId ?? "custom";
  syncCustomInputs(spec);

  baseTubeRad = graph.defaultTubeRad;
  settings.tubeRad = baseTubeRad;
  sliderThickness.value = "0";
  valThickness.textContent = "1.0×";

  animator.reset(true);
  animator.setRadius0(graph.projectedRadius * BORDER_RADIUS);
  renderer.xCenter = 0;
  renderer.yCenter = 0;
  renderer.setPolytope(graph, currentGo, settings);

  activeModelLabel.textContent = name;
  highlightActiveModel();

  if (presetId) {
    history.replaceState(null, "", `#${presetId}`);
  } else {
    const stabStr = spec.vCogens
      .filter((w) => w.length === 1)
      .map((w) => w[0] + 1)
      .join(",");
    const hash = `custom=${spec.coxeter.join(",")}/${stabStr}/${spec.weights.join(",")}`;
    history.replaceState(null, "", `#${hash}`);
  }
}

function loadPreset(preset: ModelPreset): void {
  loadPolytope(presetToSpec(preset), preset.name, preset.id);
}

function loadByCode(code: number, label?: string): void {
  const found = MODEL_FAMILIES.flatMap((f) => f.models).find((m) => m.code === code && !m.edges);
  if (found) {
    loadPreset(found);
  } else {
    loadPolytope(decodePolytopeCode(code), label ?? `Code ${code}`);
  }
}

function setTubeScaleExp(expVal: number): void {
  const mult = Math.pow(2, expVal);
  const minR = 0.01 * currentGraph.rad0;
  const maxR = 0.8 * currentGraph.rad0;
  settings.tubeRad = Math.max(minR, Math.min(maxR, baseTubeRad * mult));
  sliderThickness.value = Math.log2(settings.tubeRad / baseTubeRad).toFixed(2);
  valThickness.textContent = `${(settings.tubeRad / baseTubeRad).toFixed(2)}×`;
  renderer.invalidateAccum();
}

function toggleTrailStyle(style: TrailStyle): void {
  if (currentTrail && currentTrail.style === style) {
    currentTrail = null;
  } else {
    currentTrail = new TrailSystem(style);
  }
  renderer.invalidateAccum();
  syncUI();
}

function doExportStl(): void {
  const buf = exportBinarySTL(currentGraph, currentGo, animator.theta, settings);
  triggerDownload(
    new Blob([buf], { type: "application/octet-stream" }),
    `jenn3d_${currentPresetId}.stl`,
  );
}

function doExportGraph(): void {
  const txt = exportGraphText(currentGraph);
  triggerDownload(
    new Blob([txt], { type: "text/plain;charset=utf-8" }),
    `jenn3d_${currentPresetId}.graph`,
  );
}

function syncUI(): void {
  document.body.classList.toggle("dark-hud", settings.reverseColors);
  document.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((btn) => {
    const key = btn.dataset.toggle as keyof RenderSettings;
    btn.classList.toggle("active", Boolean(settings[key]));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-trail]").forEach((btn) => {
    btn.classList.toggle("active", currentTrail?.style === btn.dataset.trail);
  });
  document
    .getElementById("btn-pause-trail")
    ?.classList.toggle("active", Boolean(currentTrail?.paused));
  btnPause.classList.toggle("active", paused);
  btnPause.textContent = paused ? "Resume" : "Pause";
  btnDrift.classList.toggle("active", !animator.stopped);
  document.getElementById("btn-brakes")?.classList.toggle("active", !animator.stopped);
  document.getElementById("btn-nodrag")?.classList.toggle("active", animator.drifting);
  document.getElementById("btn-spring")?.classList.toggle("active", animator.centered);
  document.getElementById("btn-flying")?.classList.toggle("active", animator.flying);
  valSpeed.textContent = `${animator.speed.toFixed(1)}×`;
  valAperture.textContent = settings.apertureSize.toFixed(3);
  sliderAperture.value = String(settings.apertureSize);
  valFocus.textContent = settings.focusDepth.toFixed(2);
  sliderFocus.value = String(settings.focusDepth);
  const sep = settings.eyeSeparation;
  const sepMode = Math.abs(sep) < 1e-4 ? "" : sep > 0 ? " (cross)" : " (parallel)";
  valEyeSep.textContent = `${sep > 0 ? "+" : ""}${sep.toFixed(3)}${sepMode}`;
  sliderEyeSep.value = String(sep);
  valCoating.textContent = settings.coating.toFixed(3);
}

// Build searchable model family accordion
function buildModelList(filter = ""): void {
  const q = filter.trim().toLowerCase();
  modelListEl.innerHTML = "";
  for (const fam of MODEL_FAMILIES) {
    const matches = q
      ? fam.models.filter(
          (m) =>
            m.name.toLowerCase().includes(q) ||
            m.family.toLowerCase().includes(q) ||
            m.id.toLowerCase().includes(q),
        )
      : fam.models;
    if (matches.length === 0) continue;

    const group = document.createElement("div");
    const isDefaultOpen = q.length > 0 || fam.id === "polychora" || fam.id === "bitrunc-chora";
    group.className = `family-group${isDefaultOpen ? " open" : ""}`;

    const hdr = document.createElement("button");
    hdr.className = "family-header";
    hdr.innerHTML = `<span>${fam.name}</span><span class="family-count">${matches.length}</span>`;
    hdr.addEventListener("click", () => group.classList.toggle("open"));
    group.appendChild(hdr);

    const items = document.createElement("div");
    items.className = "family-items";
    for (const m of matches) {
      const btn = document.createElement("button");
      btn.className = "model-item";
      btn.dataset.modelId = m.id;
      btn.innerHTML = `<span>${m.name}</span>${m.shortcut ? `<kbd>${m.shortcut}</kbd>` : ""}`;
      btn.addEventListener("click", () => {
        loadPreset(m);
        if (window.innerWidth < 720) panelEl.classList.add("collapsed");
      });
      items.appendChild(btn);
    }
    group.appendChild(items);
    modelListEl.appendChild(group);
  }
  highlightActiveModel();
}

function highlightActiveModel(): void {
  modelListEl.querySelectorAll<HTMLButtonElement>(".model-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.modelId === currentPresetId);
  });
}

// Tabs & Panel toggle
btnPanel.addEventListener("click", () => panelEl.classList.toggle("collapsed"));
document.querySelectorAll<HTMLButtonElement>(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tab = btn.dataset.tab!;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
    document.querySelectorAll<HTMLElement>(".tab-pane").forEach((p) => {
      p.classList.toggle("active", p.dataset.pane === tab);
    });
  });
});

modelSearchEl.addEventListener("input", () => buildModelList(modelSearchEl.value));

// Drag mode switcher
document.querySelectorAll<HTMLButtonElement>(".drag-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    activeDragMode = btn.dataset.drag as DragMode;
    document.querySelectorAll(".drag-btn").forEach((b) => b.classList.toggle("active", b === btn));
    canvas.classList.toggle("panning", activeDragMode === "pan");
  });
});

// Setting toggles
document.querySelectorAll<HTMLButtonElement>("[data-toggle]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.toggle as keyof RenderSettings;
    (settings[key] as boolean) = !settings[key];
    renderer.invalidateAccum();
    syncUI();
  });
});

// Sliders
sliderThickness.addEventListener("input", () => setTubeScaleExp(parseFloat(sliderThickness.value)));
document.getElementById("btn-thinner")!.addEventListener("click", () => {
  setTubeScaleExp(Math.log2(settings.tubeRad / baseTubeRad) - Math.log2(1.2));
});
document.getElementById("btn-fatter")!.addEventListener("click", () => {
  setTubeScaleExp(Math.log2(settings.tubeRad / baseTubeRad) + Math.log2(1.2));
});
sliderAperture.addEventListener("input", () => {
  settings.apertureSize = parseFloat(sliderAperture.value);
  renderer.invalidateAccum();
  syncUI();
});
sliderFocus.addEventListener("input", () => {
  settings.focusDepth = parseFloat(sliderFocus.value);
  renderer.invalidateAccum();
  syncUI();
});
sliderEyeSep.addEventListener("input", () => {
  settings.eyeSeparation = parseFloat(sliderEyeSep.value);
  renderer.invalidateAccum();
  syncUI();
});

// Top quick buttons
btnPause.addEventListener("click", () => {
  paused = !paused;
  renderer.invalidateAccum();
  syncUI();
});
btnDrift.addEventListener("click", () => {
  animator.toggleStopped();
  syncUI();
});
document.getElementById("btn-help")!.addEventListener("click", () => helpModal.classList.toggle("hidden"));
document.getElementById("btn-close-help")!.addEventListener("click", () => helpModal.classList.add("hidden"));
helpModal.addEventListener("click", (e) => {
  if (e.target === helpModal) helpModal.classList.add("hidden");
});

// Action buttons
document.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    switch (btn.dataset.action) {
      case "toggleStopped": animator.toggleStopped(); break;
      case "toggleDrifting": animator.toggleDrifting(); break;
      case "toggleCentered": animator.toggleCentered(); break;
      case "toggleFlying": animator.toggleFlying(); break;
      case "setCenter": animator.setCenter(); break;
      case "invert": animator.invert(); break;
      case "slowDown": animator.slowDown(); break;
      case "speedUp": animator.speedUp(); break;
      case "resetMotion":
        animator.reset();
        renderer.xCenter = 0;
        renderer.yCenter = 0;
        renderer.invalidateAccum();
        break;
      case "flyFwd": animator.accelFwd(0.1); break;
      case "flyBack": animator.accelFwd(-0.1); break;
      case "breakTrail":
        if (currentTrail) {
          currentTrail.active = !currentTrail.active;
          if (currentTrail.active) currentTrail.newTrail();
        }
        break;
      case "pauseTrail":
        if (currentTrail) currentTrail.paused = !currentTrail.paused;
        break;
      case "flipVisibility":
        settings.drawVerts = !settings.drawVerts;
        settings.drawEdges = !settings.drawEdges;
        settings.drawFaces = !settings.drawFaces;
        renderer.invalidateAccum();
        break;
      case "zoomIn": animator.zoom(ZOOM_IN); renderer.invalidateAccum(); break;
      case "zoomOut": animator.zoom(ZOOM_OUT); renderer.invalidateAccum(); break;
      case "resetLens":
        settings.motionBlur = false;
        settings.reverseColors = false;
        settings.highContrast = false;
        settings.inStereo = false;
        settings.apertureSize = 0.01;
        settings.focusDepth = -0.5;
        settings.eyeSeparation = TWIST_ANGLE;
        renderer.invalidateAccum();
        break;
      case "fullscreen":
        if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
        else document.exitFullscreen().catch(() => {});
        break;
    }
    syncUI();
  });
});

// Go undo/redo buttons
document.getElementById("btn-go-back")!.addEventListener("click", () => {
  currentGo.back();
  renderer.invalidateAccum();
});
document.getElementById("btn-go-fwd")!.addEventListener("click", () => {
  currentGo.forward();
  renderer.invalidateAccum();
});

// Trail style buttons
document.querySelectorAll<HTMLButtonElement>("[data-trail]").forEach((btn) => {
  btn.addEventListener("click", () => toggleTrailStyle(btn.dataset.trail as TrailStyle));
});

// STL & Graph export buttons
document.getElementById("btn-export-stl")!.addEventListener("click", doExportStl);
document.getElementById("btn-export-graph")!.addEventListener("click", doExportGraph);
document.getElementById("btn-coat-plus")!.addEventListener("click", () => {
  settings.coating = Math.min(1.0, settings.coating * 1.4);
  syncUI();
});
document.getElementById("btn-coat-minus")!.addEventListener("click", () => {
  settings.coating = Math.max(0.002, settings.coating / 1.4);
  syncUI();
});

// PNG capture buttons
document.querySelectorAll<HTMLButtonElement>("[data-capture]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const scale = parseInt(btn.dataset.capture!, 10) || 1;
    const trailData = currentTrail ? currentTrail.buildRenderData(animator.time) : null;
    const url = renderer.captureDataUrl(
      animator,
      settings,
      scale,
      performance.now() * 0.001,
      trailData,
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `jenn3d_${currentPresetId}_${scale}x.png`;
    a.click();
  });
});

// Custom Coxeter builder
document.getElementById("btn-apply-custom")!.addEventListener("click", () => {
  const errEl = document.getElementById("custom-error")!;
  errEl.textContent = "";
  try {
    const coxeter: [number, number, number, number, number, number] = [0, 1, 2, 3, 4, 5].map(
      (i) => parseInt((document.getElementById(`cx-${i}`) as HTMLInputElement).value, 10) || 2,
    ) as [number, number, number, number, number, number];
    const vCogens: number[][] = [];
    const eGens: number[][] = [];
    for (let i = 0; i < 4; ++i) {
      const checked = (document.getElementById(`stab-${i}`) as HTMLInputElement).checked;
      if (checked) vCogens.push([i]);
      else eGens.push([i]);
    }
    const fGens: number[][] = [];
    for (let i = 0; i < 4; ++i) {
      for (let j = i + 1; j < 4; ++j) fGens.push([i, j]);
    }
    const weights: [number, number, number, number] = [0, 1, 2, 3].map(
      (i) => parseInt((document.getElementById(`wt-${i}`) as HTMLInputElement).value, 10) || 1,
    ) as [number, number, number, number];

    const spec: PolytopeSpec = {
      coxeter,
      gens: [[0], [1], [2], [3]],
      vCogens,
      eGens,
      fGens,
      weights,
    };
    loadPolytope(spec, `Custom [${coxeter.join(",")}]`);
  } catch (err) {
    errEl.textContent = err instanceof Error ? err.message : String(err);
  }
});

// Pointer / Mouse / Touch interaction
function resolveChannel(e: PointerEvent): number | "pan" {
  if (e.ctrlKey) return "pan";
  if (e.shiftKey || e.button === 2) return 2; // XW / YW
  if (e.altKey || e.button === 1) return 1; // XY / ZW
  if (activeDragMode === "pan") return "pan";
  return parseInt(activeDragMode, 10);
}

const activePointers = new Map<number, { x: number; y: number }>();
let lastPinchDist = 0;

canvas.addEventListener("contextmenu", (e) => e.preventDefault());

canvas.addEventListener("pointerdown", (e) => {
  canvas.focus();
  canvas.setPointerCapture(e.pointerId);
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    animator.dragChannels = 0;
    isPanning = false;
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const lx = e.clientX - rect.left;
  const ly = e.clientY - rect.top;

  // Go board vertex click when enabled
  if (settings.gridOn) {
    const picked = renderer.pickVertex(lx, ly, animator, settings);
    if (picked >= 0) {
      const stone = e.button === 2 ? GO_WHITE : e.button === 1 ? GO_EMPTY : GO_BLACK;
      currentGo.play(picked, stone);
      renderer.invalidateAccum();
    }
  }

  const ch = resolveChannel(e);
  if (ch === "pan") {
    isPanning = true;
    panLastX = e.clientX;
    panLastY = e.clientY;
    canvas.classList.add("panning");
    return;
  }

  paused = false;
  const [wx, wy] = renderer.screenToWorld(lx, ly, animator, settings.inStereo);
  if (animator.dragChannels === 0) {
    animator.setDrag(wx, wy);
    animator.resetAccel();
  }
  animator.dragChannels |= 1 << ch;
  canvas.classList.add("dragging");
  syncUI();
});

canvas.addEventListener("pointermove", (e) => {
  if (!activePointers.has(e.pointerId)) return;
  activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

  if (activePointers.size === 2) {
    const pts = Array.from(activePointers.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (lastPinchDist > 0 && dist > 0) {
      animator.zoom(lastPinchDist / dist);
      renderer.invalidateAccum();
    }
    lastPinchDist = dist;
    return;
  }

  if (isPanning) {
    const rect = canvas.getBoundingClientRect();
    const W = settings.inStereo ? rect.width / 2 : rect.width;
    const dx = e.clientX - panLastX;
    const dy = e.clientY - panLastY;
    renderer.xCenter -= (animator.visRad * renderer.wFactor * 2 * dx) / W;
    renderer.yCenter += (animator.visRad * renderer.hFactor * 2 * dy) / rect.height;
    panLastX = e.clientX;
    panLastY = e.clientY;
    renderer.invalidateAccum();
    return;
  }

  if (animator.dragChannels) {
    const rect = canvas.getBoundingClientRect();
    const [wx, wy] = renderer.screenToWorld(
      e.clientX - rect.left,
      e.clientY - rect.top,
      animator,
      settings.inStereo,
    );
    animator.rotDrag(wx, wy);
  }
});

function endPointer(e: PointerEvent): void {
  activePointers.delete(e.pointerId);
  if (activePointers.size < 2) lastPinchDist = 0;
  if (activePointers.size === 0) {
    animator.dragChannels = 0;
    isPanning = false;
    canvas.classList.remove("dragging");
    canvas.classList.toggle("panning", activeDragMode === "pan");
  }
}

canvas.addEventListener("pointerup", endPointer);
canvas.addEventListener("pointercancel", endPointer);

canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    const factor = Math.exp(e.deltaY * 0.0014);
    animator.zoom(factor);
    renderer.invalidateAccum();
  },
  { passive: false },
);

// Keyboard shortcuts matching desktop Jenn3D
window.addEventListener("keydown", (e) => {
  if (
    document.activeElement instanceof HTMLInputElement ||
    document.activeElement instanceof HTMLTextAreaElement
  ) {
    return;
  }

  if (e.key === "Tab") {
    e.preventDefault();
    panelEl.classList.toggle("collapsed");
    return;
  }

  if (e.key === "Escape") {
    helpModal.classList.add("hidden");
    return;
  }

  // Function keys F1-F12 & Shift+F1-F12
  if (/^F([1-9]|1[0-2])$/.test(e.key)) {
    const fkey = e.shiftKey ? `Shift+${e.key}` : e.key;
    const code = FKEY_SHORTCUTS[fkey];
    if (code) {
      e.preventDefault();
      loadByCode(code);
      return;
    }
  }

  // Arrow keys
  if (e.key.startsWith("Arrow")) {
    e.preventDefault();
    if (e.shiftKey || e.ctrlKey) {
      const step = e.ctrlKey ? 1.0 : 0.0625;
      if (e.key === "ArrowLeft") renderer.xCenter -= animator.visRad * renderer.wFactor * 2 * step;
      if (e.key === "ArrowRight") renderer.xCenter += animator.visRad * renderer.wFactor * 2 * step;
      if (e.key === "ArrowUp") renderer.yCenter += animator.visRad * renderer.hFactor * 2 * step;
      if (e.key === "ArrowDown") renderer.yCenter -= animator.visRad * renderer.hFactor * 2 * step;
      renderer.invalidateAccum();
      return;
    }
    if (e.key === "ArrowUp") { animator.zoom(ZOOM_IN); renderer.invalidateAccum(); }
    if (e.key === "ArrowDown") { animator.zoom(ZOOM_OUT); renderer.invalidateAccum(); }
    if (e.key === "ArrowLeft") { currentGo.back(); renderer.invalidateAccum(); }
    if (e.key === "ArrowRight") { currentGo.forward(); renderer.invalidateAccum(); }
    return;
  }

  switch (e.key) {
    case " ":
      e.preventDefault();
      animator.toggleStopped();
      break;
    case "p":
      paused = !paused;
      renderer.invalidateAccum();
      break;
    case "?":
    case "k":
    case "h":
      helpModal.classList.toggle("hidden");
      break;
    case "v": settings.drawVerts = !settings.drawVerts; renderer.invalidateAccum(); break;
    case "e": settings.drawEdges = !settings.drawEdges; renderer.invalidateAccum(); break;
    case "f": settings.drawFaces = !settings.drawFaces; renderer.invalidateAccum(); break;
    case "d": settings.gridOn = !settings.gridOn; renderer.invalidateAccum(); break;
    case "l": settings.fancy = !settings.fancy; renderer.invalidateAccum(); break;
    case "L": settings.curved = !settings.curved; renderer.invalidateAccum(); break;
    case "w": settings.wireframe = !settings.wireframe; renderer.invalidateAccum(); break;
    case "H": settings.hazy = !settings.hazy; renderer.invalidateAccum(); break;
    case "q": settings.highQuality = !settings.highQuality; renderer.invalidateAccum(); break;
    case "b": settings.motionBlur = !settings.motionBlur; renderer.invalidateAccum(); break;
    case "r": settings.reverseColors = !settings.reverseColors; break;
    case "K": settings.highContrast = !settings.highContrast; break;
    case "1": settings.inStereo = false; renderer.invalidateAccum(); break;
    case "2": settings.inStereo = true; renderer.invalidateAccum(); break;
    case "a": settings.apertureSize /= Math.SQRT2; renderer.invalidateAccum(); break;
    case "A": settings.apertureSize *= Math.SQRT2; renderer.invalidateAccum(); break;
    case "n": settings.focusDepth -= 0.05; renderer.invalidateAccum(); break;
    case "N": settings.focusDepth += 0.05; renderer.invalidateAccum(); break;
    case "c": animator.toggleCentered(); break;
    case "C": animator.setCenter(); break;
    case "i": animator.invert(); break;
    case "s": animator.slowDown(); break;
    case "S": animator.speedUp(); break;
    case "D": animator.toggleDrifting(); break;
    case "y": animator.toggleFlying(); break;
    case "t": toggleTrailStyle("ribbon"); break;
    case "T":
      if (currentTrail) {
        currentTrail.active = !currentTrail.active;
        if (currentTrail.active) currentTrail.newTrail();
      }
      break;
    case "g": doExportStl(); break;
    case "G": doExportGraph(); break;
    case "m": animator.shiftChannels(); break;
    case "X":
      settings.motionBlur = false;
      settings.reverseColors = false;
      settings.highContrast = false;
      settings.inStereo = false;
      settings.apertureSize = 0.01;
      settings.focusDepth = -0.5;
      settings.eyeSeparation = TWIST_ANGLE;
      currentTrail = null;
      renderer.invalidateAccum();
      break;
    case "x":
      animator.reset();
      renderer.xCenter = 0;
      renderer.yCenter = 0;
      renderer.invalidateAccum();
      break;
    case "P":
      renderer.xCenter = 0;
      renderer.yCenter = 0;
      renderer.invalidateAccum();
      break;
    case "z": animator.zoom(ZOOM_IN); renderer.invalidateAccum(); break;
    case "Z": animator.zoom(ZOOM_OUT); renderer.invalidateAccum(); break;
    case "=":
    case "+":
      setTubeScaleExp(Math.log2(settings.tubeRad / baseTubeRad) + Math.log2(1.2));
      break;
    case "-":
      setTubeScaleExp(Math.log2(settings.tubeRad / baseTubeRad) - Math.log2(1.2));
      break;
    case "F":
      if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
      else document.exitFullscreen().catch(() => {});
      break;
    default:
      return;
  }
  syncUI();
});

// Resize handler (full native HiDPI)
function handleResize(): void {
  renderer.resize(window.innerWidth, window.innerHeight, 1);
}
window.addEventListener("resize", handleResize);
handleResize();

// Startup: load model from URL hash (preset slug or custom=c1..c6/stab/weights) or default to 120-cell
buildModelList();
function loadFromHash(): boolean {
  const hash = window.location.hash.replace(/^#/, "");
  if (!hash) return false;
  if (hash.startsWith("custom=")) {
    try {
      const parts = hash.slice(7).split("/");
      const cx = parts[0].split(",").map(Number);
      if (cx.length === 6 && cx.every((n) => n >= 2 && n <= 12)) {
        const stabNums = parts[1] ? parts[1].split(",").filter(Boolean).map(Number) : [];
        const stabSet = new Set(stabNums.map((n) => n - 1));
        const vCogens: number[][] = [];
        const eGens: number[][] = [];
        for (let i = 0; i < 4; ++i) {
          if (stabSet.has(i)) vCogens.push([i]);
          else eGens.push([i]);
        }
        const fGens: number[][] = [];
        for (let i = 0; i < 4; ++i) {
          for (let j = i + 1; j < 4; ++j) fGens.push([i, j]);
        }
        const wt = parts[2] ? parts[2].split(",").map(Number) : [1, 1, 1, 1];
        loadPolytope(
          {
            coxeter: cx as [number, number, number, number, number, number],
            gens: [[0], [1], [2], [3]],
            vCogens,
            eGens,
            fGens,
            weights: (wt.length === 4 ? wt : [1, 1, 1, 1]) as [number, number, number, number],
          },
          `Custom [${cx.join(",")}]`,
        );
        return true;
      }
    } catch {
      return false;
    }
  }
  const preset = MODEL_BY_ID.get(hash);
  if (preset) {
    loadPreset(preset);
    return true;
  }
  return false;
}

if (!loadFromHash()) {
  loadPreset(MODEL_BY_ID.get("120-cell")!);
}
animator.kickAmbientDrift();
// Collapse panel by default on narrow screens so polytope shines full-screen
if (window.innerWidth < 900) {
  panelEl.classList.add("collapsed");
}
syncUI();

// Main high-refresh-rate render loop
let lastFrameTime = performance.now();
let fpsFrames = 0;
let fpsAccum = 0;
let displayedFps = 0;

function tick(now: number): void {
  const dt = (now - lastFrameTime) * 0.001;
  lastFrameTime = now;

  fpsFrames++;
  fpsAccum += dt;
  if (fpsAccum >= 0.4) {
    displayedFps = Math.round(fpsFrames / fpsAccum);
    fpsFrames = 0;
    fpsAccum = 0;
    statsBadge.textContent = `${currentGraph.ord.toLocaleString()}v · ${currentGraph.numEdges.toLocaleString()}e · ${currentGraph.ordF.toLocaleString()}f · ${displayedFps} fps`;
  }

  if (!paused) {
    animator.drift(dt);
    if (currentTrail) {
      currentTrail.addPoint(animator.theta, animator.time);
    }
  }

  const trailData = currentTrail ? currentTrail.buildRenderData(animator.time) : null;
  renderer.render(animator, settings, paused, now * 0.001, trailData);
  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);

// Expose a clean debug/inspection handle on window for testing & console hacking
(window as unknown as Record<string, unknown>).jenn3d = {
  loadPresetById: (id: string) => {
    const p = MODEL_BY_ID.get(id);
    if (p) loadPreset(p);
  },
  settings,
  animator,
  renderer,
  getStats: () => ({
    model: currentModelName,
    verts: currentGraph.ord,
    edges: currentGraph.numEdges,
    faces: currentGraph.ordF,
    fps: displayedFps,
    width: renderer.width,
    height: renderer.height,
    dpr: renderer.dpr,
  }),
};
