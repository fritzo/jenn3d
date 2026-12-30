/**
 * High-performance WebGL2 Renderer for Jenn3D.
 *
 * Architecture:
 * - Static 4D geometry on S^3 uploaded once per polytope.
 * - 1 instanced draw call for analytic raycasted sphere impostors (vertices).
 * - 1 instanced draw call for GPU-projected geodesic tubes (or screen-space line-art ribbons).
 * - 1 static VBO draw call for per-pixel Beer-Lambert translucent spherical-cap faces.
 * - Optional MSAA + RGBA16F ping-pong accumulation buffer for motion blur, wide-aperture DoF,
 *   progressive still-frame shooting, high-contrast, and color inversion.
 */

import {
  mat4Conj,
  mat4Create,
  mat4Identity,
  mat4Mult,
  mat4Rot,
  mat4ToColumnMajorF32,
  type Mat4,
} from "../math/linalg.ts";
import type { PolytopeGraph } from "../math/todd_coxeter.ts";
import type { GoBoard } from "../math/go_game.ts";
import { Animator } from "../math/animation.ts";
import {
  buildFaceMesh,
  buildRibbonTemplate,
  buildTubeTemplate,
  chooseFaceSubdivs,
} from "./geometry.ts";
import {
  ACCUM_FRAG,
  DISPLAY_FRAG,
  FACE_FRAG,
  FACE_VERT,
  LINE_ART_FRAG,
  LINE_ART_VERT,
  QUAD_VERT,
  SPHERE_FRAG,
  SPHERE_VERT,
  TRAIL_FRAG,
  TRAIL_VERT,
  TUBE_FRAG,
  TUBE_VERT,
} from "./shaders.ts";

const SPH_FACTOR = 0.7;
const BASE_DENSITY = 0.1;
const LINE_SCALE = 0.004;
const RHO = (Math.sqrt(5) - 1) / 2; // golden ratio conjugate for Vogel disk
const RHO2 = Math.sqrt(3) - 1;

export interface RenderSettings {
  drawVerts: boolean;
  drawEdges: boolean;
  drawFaces: boolean;
  fancy: boolean; // true = solid 3D spheres/tubes, false = line-art
  curved: boolean;
  wireframe: boolean;
  hazy: boolean;
  highQuality: boolean;
  gridOn: boolean;

  inStereo: boolean;
  motionBlur: boolean;
  highContrast: boolean;
  reverseColors: boolean;
  apertureSize: number;
  focusDepth: number;
  eyeSeparation: number;
  tubeRad: number;
  coating: number;
}

export interface TrailRenderData {
  mode: "line" | "ribbon" | "tube";
  strips: Array<{ vertices: Float32Array; count: number }>;
  time: number;
}

interface ProgramInfo {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  src: string,
): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error("Failed to create shader");
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(sh) ?? "unknown error";
    gl.deleteShader(sh);
    throw new Error(`Shader compile error:\n${info}`);
  }
  return sh;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string,
  uniformNames: string[],
): ProgramInfo {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Failed to create program");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) ?? "unknown error";
    gl.deleteProgram(prog);
    throw new Error(`Program link error:\n${info}`);
  }
  const u: Record<string, WebGLUniformLocation | null> = {};
  for (const name of uniformNames) {
    u[name] = gl.getUniformLocation(prog, name);
  }
  return { prog, u };
}

export class JennRenderer {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;

  // Shader programs
  private readonly sphereProg: ProgramInfo;
  private readonly tubeProg: ProgramInfo;
  private readonly lineArtProg: ProgramInfo;
  private readonly faceProg: ProgramInfo;
  private readonly trailProg: ProgramInfo;
  private readonly accumProg: ProgramInfo;
  private readonly displayProg: ProgramInfo;

  // Empty VAO for fullscreen triangle passes
  private readonly quadVao: WebGLVertexArrayObject;

  // Sphere impostor buffers
  private readonly sphereVao: WebGLVertexArrayObject;
  private readonly sphereQuadVbo: WebGLBuffer;
  private readonly spherePosVbo: WebGLBuffer;
  private readonly spherePhaseVbo: WebGLBuffer;
  private readonly sphereStateVbo: WebGLBuffer;
  private readonly sphereHighlightVbo: WebGLBuffer;

  // Tube & line-art template + instance buffers
  private readonly tubeVao: WebGLVertexArrayObject;
  private readonly tubeMeshVbo: WebGLBuffer;
  private readonly tubeIdxBuf: WebGLBuffer;
  private readonly tubeWireIdxBuf: WebGLBuffer;
  private tubeIdxCount = 0;
  private tubeWireIdxCount = 0;
  private tubeSegU = 0;
  private tubeSegV = 0;

  private readonly lineArtVao: WebGLVertexArrayObject;
  private readonly ribbonMeshVbo: WebGLBuffer;
  private readonly ribbonIdxBuf: WebGLBuffer;
  private ribbonIdxCount = 0;
  private ribbonSegU = 0;

  // Shared edge instance buffers
  private readonly edgeP0Vbo: WebGLBuffer;
  private readonly edgeP1Vbo: WebGLBuffer;
  private readonly edgeStatesVbo: WebGLBuffer;
  private readonly edgeHighlightsVbo: WebGLBuffer;
  private readonly edgePhasesVbo: WebGLBuffer;

  // Face mesh buffers
  private readonly faceVao: WebGLVertexArrayObject;
  private readonly faceVbo: WebGLBuffer;
  private readonly faceIdxBuf: WebGLBuffer;
  private readonly faceWireIdxBuf: WebGLBuffer;
  private faceIdxCount = 0;
  private faceWireIdxCount = 0;
  private faceBuiltSubdivs = 0;
  private faceBuiltGoVersion = -1;

  // Dynamic trail buffer
  private readonly trailVao: WebGLVertexArrayObject;
  private readonly trailVbo: WebGLBuffer;

  // Offscreen MSAA + accumulation FBOs
  private readonly supportsFloatFbo: boolean;
  private fboWidth = 0;
  private fboHeight = 0;
  private msaaFbo: WebGLFramebuffer | null = null;
  private msaaColorRb: WebGLRenderbuffer | null = null;
  private msaaDepthRb: WebGLRenderbuffer | null = null;
  private resolveFbo: WebGLFramebuffer | null = null;
  private resolveTex: WebGLTexture | null = null;
  private accumFbos: [WebGLFramebuffer | null, WebGLFramebuffer | null] = [null, null];
  private accumTexs: [WebGLTexture | null, WebGLTexture | null] = [null, null];
  private accumIdx = 0;
  private accumDirty = true;

  // Current polytope & Go board
  private graph: PolytopeGraph | null = null;
  private goBoard: GoBoard | null = null;
  private syncedGoVersion = -1;

  // Viewport & pan state
  width = 1;
  height = 1;
  dpr = 1;
  xCenter = 0;
  yCenter = 0;
  wFactor = 1;
  hFactor = 1;

  // Scratch matrices
  private readonly tiltMat: Mat4 = mat4Create();
  private readonly tmpMat1: Mat4 = mat4Create();
  private readonly tmpMat2: Mat4 = mat4Create();
  private readonly viewTheta: Mat4 = mat4Create();
  private readonly thetaF32 = new Float32Array(16);

  // Stochastic DoF sample counters
  private randThetaIdx = 0;
  private randPhiIdx = 0;
  stillSampleCount = 0;
  readonly stillTargetSamples = 128;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: true,
      depth: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true, // allows instant PNG capture
      powerPreference: "high-performance",
    });
    if (!gl) {
      throw new Error("WebGL2 is required but not available in this browser.");
    }
    this.gl = gl;

    // Check float render target support for high-precision accumulation buffer
    const extFloat = gl.getExtension("EXT_color_buffer_float");
    const extHalfFloat = gl.getExtension("EXT_color_buffer_half_float");
    this.supportsFloatFbo = Boolean(extFloat || extHalfFloat);

    // Compile shader programs
    this.sphereProg = linkProgram(gl, SPHERE_VERT, SPHERE_FRAG, [
      "uTheta", "uBounds", "uSphRad", "uFancy", "uGridOn", "uTime",
      "uWireframe", "uFog", "uBgColor",
    ]);
    this.tubeProg = linkProgram(gl, TUBE_VERT, TUBE_FRAG, [
      "uTheta", "uBounds", "uTubeRad", "uCurved", "uGridOn", "uTime",
      "uFog", "uBgColor",
    ]);
    this.lineArtProg = linkProgram(gl, LINE_ART_VERT, LINE_ART_FRAG, [
      "uTheta", "uBounds", "uViewport", "uDpr", "uLineScale",
      "uCurved", "uGridOn", "uHasFaces", "uFog", "uBgColor",
    ]);
    this.faceProg = linkProgram(gl, FACE_VERT, FACE_FRAG, [
      "uTheta", "uBounds", "uBaseDensity", "uFaceColor", "uWireframe",
      "uFog", "uBgColor",
    ]);
    this.trailProg = linkProgram(gl, TRAIL_VERT, TRAIL_FRAG, [
      "uTheta", "uBounds", "uNow", "uRate", "uFog", "uBgColor",
    ]);
    this.accumProg = linkProgram(gl, QUAD_VERT, ACCUM_FRAG, [
      "uCurrent", "uPrev", "uWeightCurrent", "uWeightPrev",
    ]);
    this.displayProg = linkProgram(gl, QUAD_VERT, DISPLAY_FRAG, [
      "uTex", "uReverse", "uHighContrast",
    ]);

    this.quadVao = gl.createVertexArray()!;

    // Sphere impostor VAO
    this.sphereVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.sphereVao);
    this.sphereQuadVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sphereQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.spherePosVbo = gl.createBuffer()!;
    this.spherePhaseVbo = gl.createBuffer()!;
    this.sphereStateVbo = gl.createBuffer()!;
    this.sphereHighlightVbo = gl.createBuffer()!;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.spherePosVbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.spherePhaseVbo);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.sphereStateVbo);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.sphereHighlightVbo);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 1, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(4, 1);

    // Shared edge instance buffers
    this.edgeP0Vbo = gl.createBuffer()!;
    this.edgeP1Vbo = gl.createBuffer()!;
    this.edgeStatesVbo = gl.createBuffer()!;
    this.edgeHighlightsVbo = gl.createBuffer()!;
    this.edgePhasesVbo = gl.createBuffer()!;

    // Tube VAO
    this.tubeVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.tubeVao);
    this.tubeMeshVbo = gl.createBuffer()!;
    this.tubeIdxBuf = gl.createBuffer()!;
    this.tubeWireIdxBuf = gl.createBuffer()!;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.tubeMeshVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP0Vbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP1Vbo);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeStatesVbo);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeHighlightsVbo);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 2, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(4, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePhasesVbo);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 2, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(5, 1);

    // Line-art ribbon VAO
    this.lineArtVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.lineArtVao);
    this.ribbonMeshVbo = gl.createBuffer()!;
    this.ribbonIdxBuf = gl.createBuffer()!;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonMeshVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP0Vbo);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP1Vbo);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(2, 1);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeStatesVbo);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 2, gl.UNSIGNED_BYTE, false, 0, 0);
    gl.vertexAttribDivisor(3, 1);

    // Face mesh VAO
    this.faceVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.faceVao);
    this.faceVbo = gl.createBuffer()!;
    this.faceIdxBuf = gl.createBuffer()!;
    this.faceWireIdxBuf = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.faceVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);

    // Trail VAO
    this.trailVao = gl.createVertexArray()!;
    gl.bindVertexArray(this.trailVao);
    this.trailVbo = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trailVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 20, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 20, 16);

    gl.bindVertexArray(null);
  }

  /** Resize canvas & offscreen FBOs to full native HiDPI resolution. */
  resize(cssWidth: number, cssHeight: number, scaleFactor = 1): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const w = Math.max(1, Math.round(cssWidth * this.dpr * scaleFactor));
    const h = Math.max(1, Math.round(cssHeight * this.dpr * scaleFactor));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.width = w;
    this.height = h;
    this.invalidateAccum();
  }

  invalidateAccum(): void {
    this.accumDirty = true;
    this.stillSampleCount = 0;
  }

  /** Upload a newly constructed polytope's static 4D geometry to the GPU. */
  setPolytope(graph: PolytopeGraph, goBoard: GoBoard, settings: RenderSettings): void {
    this.graph = graph;
    this.goBoard = goBoard;
    this.syncedGoVersion = -1;
    this.faceBuiltSubdivs = 0;
    this.faceBuiltGoVersion = -1;

    const gl = this.gl;

    // Upload vertex positions & Hopf phases
    gl.bindBuffer(gl.ARRAY_BUFFER, this.spherePosVbo);
    gl.bufferData(gl.ARRAY_BUFFER, graph.points, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.spherePhaseVbo);
    gl.bufferData(gl.ARRAY_BUFFER, graph.phases, gl.STATIC_DRAW);

    // Upload edge endpoints & phases
    const E = graph.numEdges;
    const p0Data = new Float32Array(E * 4);
    const p1Data = new Float32Array(E * 4);
    const phaseData = new Float32Array(E * 2);
    for (let e = 0; e < E; ++e) {
      const u = graph.edges[e * 2 + 0];
      const v = graph.edges[e * 2 + 1];
      const u4 = u * 4;
      const v4 = v * 4;
      const e4 = e * 4;
      p0Data[e4 + 0] = graph.points[u4 + 0];
      p0Data[e4 + 1] = graph.points[u4 + 1];
      p0Data[e4 + 2] = graph.points[u4 + 2];
      p0Data[e4 + 3] = graph.points[u4 + 3];

      p1Data[e4 + 0] = graph.points[v4 + 0];
      p1Data[e4 + 1] = graph.points[v4 + 1];
      p1Data[e4 + 2] = graph.points[v4 + 2];
      p1Data[e4 + 3] = graph.points[v4 + 3];

      phaseData[e * 2 + 0] = graph.phases[u];
      phaseData[e * 2 + 1] = graph.phases[v];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP0Vbo);
    gl.bufferData(gl.ARRAY_BUFFER, p0Data, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeP1Vbo);
    gl.bufferData(gl.ARRAY_BUFFER, p1Data, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgePhasesVbo);
    gl.bufferData(gl.ARRAY_BUFFER, phaseData, gl.STATIC_DRAW);

    this.syncGoBuffers();
    this.ensureTemplates(settings);
    this.ensureFaceMesh(settings);
    this.invalidateAccum();
  }

  private syncGoBuffers(): void {
    if (!this.graph || !this.goBoard) return;
    if (this.syncedGoVersion === this.goBoard.version) return;
    this.syncedGoVersion = this.goBoard.version;

    const gl = this.gl;
    const { states, highlighted } = this.goBoard;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.sphereStateVbo);
    gl.bufferData(gl.ARRAY_BUFFER, states, gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.sphereHighlightVbo);
    gl.bufferData(gl.ARRAY_BUFFER, highlighted, gl.DYNAMIC_DRAW);

    const E = this.graph.numEdges;
    const eStates = new Uint8Array(E * 2);
    const eHl = new Uint8Array(E * 2);
    for (let e = 0; e < E; ++e) {
      const u = this.graph.edges[e * 2 + 0];
      const v = this.graph.edges[e * 2 + 1];
      eStates[e * 2 + 0] = states[u];
      eStates[e * 2 + 1] = states[v];
      eHl[e * 2 + 0] = highlighted[u];
      eHl[e * 2 + 1] = highlighted[v];
    }

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeStatesVbo);
    gl.bufferData(gl.ARRAY_BUFFER, eStates, gl.DYNAMIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.edgeHighlightsVbo);
    gl.bufferData(gl.ARRAY_BUFFER, eHl, gl.DYNAMIC_DRAW);
  }

  private ensureTemplates(settings: RenderSettings): void {
    if (!this.graph) return;
    const E = this.graph.numEdges;
    const hq = settings.highQuality;

    // Adaptive tube tessellation (~2x polygon density across both low and high quality)
    let segU: number;
    let segV: number;
    if (!settings.curved) {
      segU = 1;
      segV = hq ? 24 : 16;
    } else if (E <= 1500) {
      segU = hq ? 40 : 24;
      segV = hq ? 26 : 18;
    } else if (E <= 8000) {
      segU = hq ? 24 : 14;
      segV = hq ? 20 : 14;
    } else {
      segU = hq ? 14 : 9;
      segV = hq ? 14 : 12;
    }

    const gl = this.gl;
    if (segU !== this.tubeSegU || segV !== this.tubeSegV) {
      const tpl = buildTubeTemplate(segU, segV);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.tubeMeshVbo);
      gl.bufferData(gl.ARRAY_BUFFER, tpl.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tubeIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tpl.indices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tubeWireIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tpl.wireIndices, gl.STATIC_DRAW);
      this.tubeIdxCount = tpl.indices.length;
      this.tubeWireIdxCount = tpl.wireIndices.length;
      this.tubeSegU = segU;
      this.tubeSegV = segV;
    }

    const rSegU = !settings.curved ? 1 : E <= 4000 ? (hq ? 34 : 20) : hq ? 18 : 12;
    if (rSegU !== this.ribbonSegU) {
      const rTpl = buildRibbonTemplate(rSegU);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonMeshVbo);
      gl.bufferData(gl.ARRAY_BUFFER, rTpl.vertices, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIdxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, rTpl.indices, gl.STATIC_DRAW);
      this.ribbonIdxCount = rTpl.indices.length;
      this.ribbonSegU = rSegU;
    }
  }

  private ensureFaceMesh(settings: RenderSettings): void {
    if (!this.graph || !this.goBoard || this.graph.ordF === 0) {
      this.faceIdxCount = 0;
      this.faceWireIdxCount = 0;
      return;
    }
    const subdivs = chooseFaceSubdivs(
      this.graph.ordF,
      settings.highQuality,
      settings.curved,
    );
    if (
      subdivs === this.faceBuiltSubdivs &&
      this.faceBuiltGoVersion === this.goBoard.version
    ) {
      return;
    }

    // Build visibility mask (in Jenn3D, a face is drawn only when all its vertices are non-empty)
    const ordF = this.graph.ordF;
    const visMask = new Uint8Array(ordF);
    const states = this.goBoard.states;
    let allVisible = true;
    for (let f = 0; f < ordF; ++f) {
      const ring = this.graph.faces[f];
      let ok = 1;
      for (let k = 0; k < ring.length; ++k) {
        if (states[ring[k]] === 0) {
          ok = 0;
          allVisible = false;
          break;
        }
      }
      visMask[f] = ok;
    }

    const mesh = buildFaceMesh(
      this.graph,
      subdivs,
      allVisible ? undefined : visMask,
    );

    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.faceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.vertices, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faceIdxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faceWireIdxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.wireIndices, gl.STATIC_DRAW);

    this.faceIdxCount = mesh.indices.length;
    this.faceWireIdxCount = mesh.wireIndices.length;
    this.faceBuiltSubdivs = subdivs;
    this.faceBuiltGoVersion = this.goBoard.version;
  }

  private ensureFbos(): void {
    if (this.fboWidth === this.width && this.fboHeight === this.height && this.msaaFbo) {
      return;
    }
    const gl = this.gl;
    this.disposeFbos();

    const w = this.width;
    const h = this.height;
    this.fboWidth = w;
    this.fboHeight = h;

    const internalFmt = this.supportsFloatFbo ? gl.RGBA16F : gl.RGBA8;
    const texType = this.supportsFloatFbo ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE;
    const maxSamples = gl.getParameter(gl.MAX_SAMPLES) as number;
    const samples = Math.min(4, maxSamples || 1);

    // 1. Multisampled scene FBO
    this.msaaFbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo);

    this.msaaColorRb = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaColorRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, internalFmt, w, h);
    gl.framebufferRenderbuffer(
      gl.FRAMEBUFFER,
      gl.COLOR_ATTACHMENT0,
      gl.RENDERBUFFER,
      this.msaaColorRb,
    );

    this.msaaDepthRb = gl.createRenderbuffer()!;
    gl.bindRenderbuffer(gl.RENDERBUFFER, this.msaaDepthRb);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, w, h);
    gl.framebufferRenderbuffer(
      gl.FRAMEBUFFER,
      gl.DEPTH_ATTACHMENT,
      gl.RENDERBUFFER,
      this.msaaDepthRb,
    );

    // 2. Resolved single-sample scene texture FBO
    const makeTexFbo = (): [WebGLFramebuffer, WebGLTexture] => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, gl.RGBA, texType, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(
        gl.FRAMEBUFFER,
        gl.COLOR_ATTACHMENT0,
        gl.TEXTURE_2D,
        tex,
        0,
      );
      return [fbo, tex];
    };

    [this.resolveFbo, this.resolveTex] = makeTexFbo();
    const [aFbo0, aTex0] = makeTexFbo();
    const [aFbo1, aTex1] = makeTexFbo();
    this.accumFbos = [aFbo0, aFbo1];
    this.accumTexs = [aTex0, aTex1];

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    this.accumDirty = true;
    this.stillSampleCount = 0;
  }

  private disposeFbos(): void {
    const gl = this.gl;
    if (this.msaaFbo) gl.deleteFramebuffer(this.msaaFbo);
    if (this.msaaColorRb) gl.deleteRenderbuffer(this.msaaColorRb);
    if (this.msaaDepthRb) gl.deleteRenderbuffer(this.msaaDepthRb);
    if (this.resolveFbo) gl.deleteFramebuffer(this.resolveFbo);
    if (this.resolveTex) gl.deleteTexture(this.resolveTex);
    for (let i = 0; i < 2; ++i) {
      if (this.accumFbos[i]) gl.deleteFramebuffer(this.accumFbos[i]);
      if (this.accumTexs[i]) gl.deleteTexture(this.accumTexs[i]);
    }
    this.msaaFbo = null;
    this.resolveFbo = null;
    this.accumFbos = [null, null];
    this.accumTexs = [null, null];
  }

  /** Compute viewport world bounds matching projection.C _bound_image(). */
  computeBounds(
    animator: Animator,
    inStereo: boolean,
    xShift = 0,
    yShift = 0,
  ): [number, number, number, number] {
    const W = inStereo ? this.width / 2 : this.width;
    const H = this.height;
    const size = Math.sqrt(0.5 * (W * W + H * H));
    this.wFactor = W / size;
    this.hFactor = H / size;
    const wBound = this.wFactor * animator.visRad;
    const hBound = this.hFactor * animator.visRad;
    return [
      this.xCenter - wBound - xShift,
      this.xCenter + wBound - xShift,
      this.yCenter - hBound - yShift,
      this.yCenter + hBound - yShift,
    ];
  }

  /** Convert CSS pixel coordinates inside canvas to world (x, y) coordinates. */
  screenToWorld(
    cssX: number,
    cssY: number,
    animator: Animator,
    inStereo: boolean,
  ): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const W = inStereo ? rect.width / 2 : rect.width;
    const H = rect.height;
    const lx = inStereo && cssX > W ? cssX - W : cssX;
    const size = Math.sqrt(0.5 * (W * W + H * H));
    const wf = W / size;
    const hf = H / size;
    const x = this.xCenter + animator.visRad * wf * ((2 * lx) / W - 1);
    const y = this.yCenter + animator.visRad * hf * (1 - (2 * cssY) / H);
    return [x, y];
  }

  /** Pick front-most vertex under cursor for Go stone placement. */
  pickVertex(
    cssX: number,
    cssY: number,
    animator: Animator,
    settings: RenderSettings,
  ): number {
    if (!this.graph || !this.goBoard || !settings.gridOn) return -1;
    const rect = this.canvas.getBoundingClientRect();
    const halfW = rect.width / 2;
    let theta = animator.theta;
    if (settings.inStereo) {
      theta = animator.twistTheta(
        cssX > halfW ? settings.eyeSeparation : -settings.eyeSeparation,
        this.tmpMat2,
      );
    }
    const [wx, wy] = this.screenToWorld(cssX, cssY, animator, settings.inStereo);

    const sphRadBase = Math.max(
      settings.tubeRad,
      SPH_FACTOR * settings.tubeRad * Math.sqrt(Math.max(1, this.graph.deg)),
    );
    const pts = this.graph.points;
    const states = this.goBoard.states;

    let bestV = -1;
    let bestZ = -Infinity;
    for (let v = 0; v < this.graph.ord; ++v) {
      const i = v * 4;
      const x = pts[i], y = pts[i + 1], z = pts[i + 2], w = pts[i + 3];
      const px = theta[0] * x + theta[1] * y + theta[2] * z + theta[3] * w;
      const py = theta[4] * x + theta[5] * y + theta[6] * z + theta[7] * w;
      const pz = theta[8] * x + theta[9] * y + theta[10] * z + theta[11] * w;
      const pw = theta[12] * x + theta[13] * y + theta[14] * z + theta[15] * w;

      let r = sphRadBase;
      if (settings.fancy) {
        if (states[v] === 0) r *= 0.25;
      } else {
        r *= 0.8;
      }
      const cr = Math.cos(r);
      const sr = Math.sin(r);
      const denom = cr + pw;
      if (denom <= 1e-4) continue;
      const cx = px / denom;
      const cy = py / denom;
      const cz = pz / denom;
      const rad = sr / denom;

      const dx = wx - cx;
      const dy = wy - cy;
      if (dx * dx + dy * dy <= rad * rad && cz > bestZ) {
        bestZ = cz;
        bestV = v;
      }
    }
    return bestV;
  }

  private setTilt(thetaAngle: number, phi: number, focusDepth: number): [number, number] {
    if (phi === 0) {
      mat4Identity(this.tiltMat);
      return [0, 0];
    }
    mat4Rot(2, 0, phi, this.tmpMat1);
    mat4Rot(0, 1, thetaAngle, this.tmpMat2);
    mat4Conj(this.tmpMat2, this.tmpMat1, this.tiltMat);
    const psi = 2.0 * phi * Math.tan(focusDepth);
    return [psi * Math.cos(thetaAngle), -psi * Math.sin(thetaAngle)];
  }

  /** Render one complete frame (handling live animation, DoF accumulation, and post-FX). */
  render(
    animator: Animator,
    settings: RenderSettings,
    paused: boolean,
    elapsedSec: number,
    trailData?: TrailRenderData | null,
  ): void {
    if (!this.graph || !this.goBoard) return;
    this.syncGoBuffers();
    this.ensureTemplates(settings);
    this.ensureFaceMesh(settings);

    const usePost =
      settings.motionBlur || settings.reverseColors || settings.highContrast;

    if (!usePost) {
      // Fast direct path to default multisampled backbuffer (zero extra copies!)
      mat4Identity(this.tiltMat);
      const bounds = this.computeBounds(animator, settings.inStereo, 0, 0);
      this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
      this.renderScene(animator, settings, bounds, elapsedSec, trailData);
      return;
    }

    // Post-process / Accumulation path (MSAA -> resolveTex -> ping-pong accum -> display)
    this.ensureFbos();
    const gl = this.gl;

    if (paused && settings.motionBlur) {
      // Progressive still-frame wide-aperture DoF accumulation (4 samples per rAF!)
      const target = settings.highQuality
        ? this.stillTargetSamples
        : this.stillTargetSamples / 4;
      const batch = this.stillSampleCount < target ? 4 : 0;

      for (let b = 0; b < batch && this.stillSampleCount < target; ++b) {
        const n = this.stillSampleCount;
        const T = n + 0.5;
        const thetaA = 2 * Math.PI * RHO * T;
        const phi = settings.apertureSize * Math.sqrt(T / target);
        const [xs, ys] = this.setTilt(thetaA, phi, settings.focusDepth);
        const bounds = this.computeBounds(animator, settings.inStereo, xs, ys);

        this.renderSceneToResolve(animator, settings, bounds, elapsedSec, trailData);

        const wCur = 1 / (n + 1);
        const wPrev = n === 0 ? 0 : n / (n + 1);
        this.accumulatePass(wCur, wPrev);
        this.stillSampleCount++;
      }
      this.displayPostPass(settings);
      return;
    }

    // Live frame with optional stochastic aperture blur + temporal accumulation
    let xs = 0;
    let ys = 0;
    if (settings.motionBlur) {
      this.randThetaIdx = (this.randThetaIdx + 1) % 4096;
      this.randPhiIdx = (this.randPhiIdx + 1) % 4096;
      const thetaA = 2 * Math.PI * ((RHO * this.randThetaIdx) % 1);
      const phi = settings.apertureSize * Math.sqrt((RHO2 * this.randPhiIdx) % 1);
      [xs, ys] = this.setTilt(thetaA, phi, settings.focusDepth);
    } else {
      mat4Identity(this.tiltMat);
    }
    const bounds = this.computeBounds(animator, settings.inStereo, xs, ys);
    this.renderSceneToResolve(animator, settings, bounds, elapsedSec, trailData);

    if (settings.motionBlur && !this.accumDirty) {
      let wCur: number;
      if (animator.dragChannels) wCur = 0.35;
      else if (settings.highQuality) wCur = 0.06;
      else wCur = 0.16;
      this.accumulatePass(wCur, 1 - wCur);
    } else {
      this.accumulatePass(1.0, 0.0);
      this.accumDirty = false;
    }

    this.displayPostPass(settings);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private renderSceneToResolve(
    animator: Animator,
    settings: RenderSettings,
    bounds: [number, number, number, number],
    elapsedSec: number,
    trailData?: TrailRenderData | null,
  ): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaaFbo);
    this.renderScene(animator, settings, bounds, elapsedSec, trailData);

    // Resolve MSAA color buffer -> resolveTex
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaaFbo);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.resolveFbo);
    gl.blitFramebuffer(
      0, 0, this.width, this.height,
      0, 0, this.width, this.height,
      gl.COLOR_BUFFER_BIT,
      gl.NEAREST,
    );
  }

  private accumulatePass(wCur: number, wPrev: number): void {
    const gl = this.gl;
    const readIdx = this.accumIdx;
    const writeIdx = 1 - this.accumIdx;

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.accumFbos[writeIdx]);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.useProgram(this.accumProg.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.resolveTex);
    gl.uniform1i(this.accumProg.u.uCurrent, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.accumTexs[readIdx]);
    gl.uniform1i(this.accumProg.u.uPrev, 1);

    gl.uniform1f(this.accumProg.u.uWeightCurrent, wCur);
    gl.uniform1f(this.accumProg.u.uWeightPrev, wPrev);

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.accumIdx = writeIdx;
  }

  private displayPostPass(settings: RenderSettings): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    gl.useProgram(this.displayProg.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.accumTexs[this.accumIdx]);
    gl.uniform1i(this.displayProg.u.uTex, 0);
    gl.uniform1f(this.displayProg.u.uReverse, settings.reverseColors ? 1 : 0);
    gl.uniform1f(this.displayProg.u.uHighContrast, settings.highContrast ? 1 : 0);

    gl.bindVertexArray(this.quadVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private renderScene(
    animator: Animator,
    settings: RenderSettings,
    bounds: [number, number, number, number],
    elapsedSec: number,
    trailData?: TrailRenderData | null,
  ): void {
    const gl = this.gl;
    gl.viewport(0, 0, this.width, this.height);
    gl.clearColor(1, 1, 1, 1);
    gl.clearDepth(1);
    gl.depthMask(true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    if (settings.inStereo) {
      const halfW = Math.floor(this.width / 2);

      // Right eye (left half - cross-eyed stereo when eyeSeparation > 0, parallel when < 0)
      gl.viewport(0, 0, halfW, this.height);
      const rightTheta = animator.twistTheta(-settings.eyeSeparation, this.tmpMat2);
      mat4Mult(this.tiltMat, rightTheta, this.viewTheta);
      this.drawPolytopePass(
        this.viewTheta,
        animator,
        settings,
        bounds,
        halfW,
        this.height,
        elapsedSec,
        trailData,
      );

      // Left eye (right half)
      gl.viewport(halfW, 0, this.width - halfW, this.height);
      const leftTheta = animator.twistTheta(settings.eyeSeparation, this.tmpMat2);
      mat4Mult(this.tiltMat, leftTheta, this.viewTheta);
      this.drawPolytopePass(
        this.viewTheta,
        animator,
        settings,
        bounds,
        this.width - halfW,
        this.height,
        elapsedSec,
        trailData,
      );
    } else {
      gl.viewport(0, 0, this.width, this.height);
      mat4Mult(this.tiltMat, animator.theta, this.viewTheta);
      this.drawPolytopePass(
        this.viewTheta,
        animator,
        settings,
        bounds,
        this.width,
        this.height,
        elapsedSec,
        trailData,
      );
    }
  }

  private drawPolytopePass(
    theta: Mat4,
    animator: Animator,
    settings: RenderSettings,
    bounds: [number, number, number, number],
    vpW: number,
    vpH: number,
    elapsedSec: number,
    trailData?: TrailRenderData | null,
  ): void {
    if (!this.graph) return;
    const gl = this.gl;
    mat4ToColumnMajorF32(theta, this.thetaF32);

    const fogVal = settings.hazy ? 1 : 0;
    const gridVal = settings.gridOn ? 1 : 0;
    const curvedVal = settings.curved ? 1 : 0;
    const wireVal = settings.wireframe ? 1 : 0;
    const fancyVal = settings.fancy ? 1 : 0;

    // 1. EDGES (Solid geodesic tubes OR screen-space line-art ribbons)
    if (settings.drawEdges && this.graph.numEdges > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);

      if (settings.fancy) {
        gl.disable(gl.BLEND);
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);

        const p = this.tubeProg;
        gl.useProgram(p.prog);
        gl.uniformMatrix4fv(p.u.uTheta, false, this.thetaF32);
        gl.uniform4f(p.u.uBounds, bounds[0], bounds[1], bounds[2], bounds[3]);
        gl.uniform1f(p.u.uTubeRad, settings.tubeRad);
        gl.uniform1f(p.u.uCurved, curvedVal);
        gl.uniform1f(p.u.uGridOn, gridVal);
        gl.uniform1f(p.u.uTime, elapsedSec);
        gl.uniform1f(p.u.uFog, fogVal);
        gl.uniform3f(p.u.uBgColor, 1, 1, 1);

        gl.bindVertexArray(this.tubeVao);
        if (settings.wireframe) {
          gl.disable(gl.CULL_FACE);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tubeWireIdxBuf);
          gl.drawElementsInstanced(
            gl.LINES,
            this.tubeWireIdxCount,
            gl.UNSIGNED_SHORT,
            0,
            this.graph.numEdges,
          );
        } else {
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.tubeIdxBuf);
          gl.drawElementsInstanced(
            gl.TRIANGLES,
            this.tubeIdxCount,
            gl.UNSIGNED_SHORT,
            0,
            this.graph.numEdges,
          );
        }
        gl.disable(gl.CULL_FACE);
      } else {
        // Screen-space variable-width line-art ribbons
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.disable(gl.CULL_FACE);

        const scale = ((vpW + vpH) / this.dpr) / animator.visRad;
        const qScale = (settings.highQuality ? 4 : 1) * scale;
        const p = this.lineArtProg;
        gl.useProgram(p.prog);
        gl.uniformMatrix4fv(p.u.uTheta, false, this.thetaF32);
        gl.uniform4f(p.u.uBounds, bounds[0], bounds[1], bounds[2], bounds[3]);
        gl.uniform2f(p.u.uViewport, vpW, vpH);
        gl.uniform1f(p.u.uDpr, this.dpr);
        gl.uniform1f(p.u.uLineScale, LINE_SCALE * qScale * this.graph.rad0);
        gl.uniform1f(p.u.uCurved, curvedVal);
        gl.uniform1f(p.u.uGridOn, gridVal);
        gl.uniform1f(
          p.u.uHasFaces,
          settings.drawFaces && this.graph.ordF > 0 ? 1 : 0,
        );
        gl.uniform1f(p.u.uFog, fogVal);
        gl.uniform3f(p.u.uBgColor, 1, 1, 1);

        gl.bindVertexArray(this.lineArtVao);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIdxBuf);
        gl.drawElementsInstanced(
          gl.TRIANGLES,
          this.ribbonIdxCount,
          gl.UNSIGNED_SHORT,
          0,
          this.graph.numEdges,
        );
      }
    }

    // 2. VERTICES (Analytic raycasted sphere impostors)
    if (settings.drawVerts && this.graph.ord > 0) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.CULL_FACE);

      const sphRad = Math.max(
        settings.tubeRad,
        SPH_FACTOR * settings.tubeRad * Math.sqrt(Math.max(1, this.graph.deg)),
      );

      const p = this.sphereProg;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uTheta, false, this.thetaF32);
      gl.uniform4f(p.u.uBounds, bounds[0], bounds[1], bounds[2], bounds[3]);
      gl.uniform1f(p.u.uSphRad, sphRad);
      gl.uniform1f(p.u.uFancy, fancyVal);
      gl.uniform1f(p.u.uGridOn, gridVal);
      gl.uniform1f(p.u.uTime, elapsedSec);
      gl.uniform1f(p.u.uWireframe, wireVal);
      gl.uniform1f(p.u.uFog, fogVal);
      gl.uniform3f(p.u.uBgColor, 1, 1, 1);

      gl.bindVertexArray(this.sphereVao);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.graph.ord);
    }

    // 3. FLYING TRAILS (if active)
    if (trailData && trailData.strips.length > 0) {
      this.drawTrails(trailData, bounds, fogVal);
    }

    // 4. FACES (Order-independent per-pixel Beer-Lambert translucent spherical caps)
    if (
      settings.drawFaces &&
      this.faceIdxCount > 0 &&
      !(settings.wireframe && !settings.curved)
    ) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.depthFunc(gl.LESS);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.disable(gl.CULL_FACE);

      const baseDensity =
        settings.fancy || !settings.curved ? BASE_DENSITY : 2.0 * BASE_DENSITY;

      const p = this.faceProg;
      gl.useProgram(p.prog);
      gl.uniformMatrix4fv(p.u.uTheta, false, this.thetaF32);
      gl.uniform4f(p.u.uBounds, bounds[0], bounds[1], bounds[2], bounds[3]);
      gl.uniform1f(p.u.uBaseDensity, baseDensity);
      gl.uniform3f(p.u.uFaceColor, 0.4, 0.7, 1.0);
      gl.uniform1f(p.u.uWireframe, wireVal);
      gl.uniform1f(p.u.uFog, fogVal);
      gl.uniform3f(p.u.uBgColor, 1, 1, 1);

      gl.bindVertexArray(this.faceVao);
      if (settings.wireframe) {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faceWireIdxBuf);
        gl.drawElements(gl.LINES, this.faceWireIdxCount, gl.UNSIGNED_INT, 0);
      } else {
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.faceIdxBuf);
        gl.drawElements(gl.TRIANGLES, this.faceIdxCount, gl.UNSIGNED_INT, 0);
      }
      gl.depthMask(true);
    }

    gl.bindVertexArray(null);
  }

  private drawTrails(
    trailData: TrailRenderData,
    bounds: [number, number, number, number],
    fogVal: number,
  ): void {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.disable(gl.CULL_FACE);

    const rate =
      trailData.mode === "line" ? 36.0 : trailData.mode === "ribbon" ? 24.0 : 8.0;
    const prim = trailData.mode === "line" ? gl.LINE_STRIP : gl.TRIANGLE_STRIP;

    const p = this.trailProg;
    gl.useProgram(p.prog);
    gl.uniformMatrix4fv(p.u.uTheta, false, this.thetaF32);
    gl.uniform4f(p.u.uBounds, bounds[0], bounds[1], bounds[2], bounds[3]);
    gl.uniform1f(p.u.uNow, trailData.time);
    gl.uniform1f(p.u.uRate, rate);
    gl.uniform1f(p.u.uFog, fogVal);
    gl.uniform3f(p.u.uBgColor, 1, 1, 1);

    gl.bindVertexArray(this.trailVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.trailVbo);
    for (const strip of trailData.strips) {
      if (strip.count < 2) continue;
      gl.bufferData(gl.ARRAY_BUFFER, strip.vertices, gl.STREAM_DRAW);
      gl.drawArrays(prim, 0, strip.count);
    }
  }

  /** Capture high-resolution PNG via tiled or scaled offscreen render. */
  captureDataUrl(
    animator: Animator,
    settings: RenderSettings,
    scaleFactor: number,
    elapsedSec: number,
    trailData?: TrailRenderData | null,
  ): string {
    const prevW = this.width;
    const prevH = this.height;
    const rect = this.canvas.getBoundingClientRect();
    const maxTex = this.gl.getParameter(this.gl.MAX_RENDERBUFFER_SIZE) as number;
    const desiredW = Math.round(rect.width * this.dpr * scaleFactor);
    const desiredH = Math.round(rect.height * this.dpr * scaleFactor);
    const clampedScale = Math.min(
      scaleFactor,
      (maxTex * 0.9) / Math.max(rect.width * this.dpr, 1),
      (maxTex * 0.9) / Math.max(rect.height * this.dpr, 1),
    );

    if (desiredW !== prevW || desiredH !== prevH) {
      this.resize(rect.width, rect.height, clampedScale);
    }

    const captureSettings: RenderSettings = {
      ...settings,
      highQuality: true,
    };

    if (settings.motionBlur) {
      // Render full golden-ratio aperture accumulation into high-res canvas
      this.ensureFbos();
      const target = 64;
      for (let n = 0; n < target; ++n) {
        const T = n + 0.5;
        const thetaA = 2 * Math.PI * RHO * T;
        const phi = settings.apertureSize * Math.sqrt(T / target);
        const [xs, ys] = this.setTilt(thetaA, phi, settings.focusDepth);
        const bounds = this.computeBounds(animator, settings.inStereo, xs, ys);
        this.renderSceneToResolve(animator, captureSettings, bounds, elapsedSec, trailData);
        this.accumulatePass(1 / (n + 1), n === 0 ? 0 : n / (n + 1));
      }
      this.displayPostPass(captureSettings);
    } else {
      this.render(animator, captureSettings, true, elapsedSec, trailData);
    }

    this.gl.finish();
    const dataUrl = this.canvas.toDataURL("image/png");

    // Restore live resolution
    this.resize(rect.width, rect.height, 1);
    return dataUrl;
  }
}
