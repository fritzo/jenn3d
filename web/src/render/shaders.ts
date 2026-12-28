/**
 * WebGL2 GLSL ES 3.00 Shaders for Jenn3D.
 *
 * All 4D rotation (uTheta), stereographic projection S^3 -> R^3, depth clamping,
 * conformal normal pushforward, and per-pixel shading run entirely on the GPU.
 */

const COMMON_HEADER = `#version 300 es
precision highp float;
precision highp int;

const float PI = 3.14159265358979323846;
const float INV_HALF_PI = 0.6366197723675814; // 2 / PI
const float PROJ_W0 = 1.0000001;

float clampDepth(float z) {
  return INV_HALF_PI * atan(0.5 * z);
}

vec3 applyFog(vec3 col, float zClamped, vec3 bgColor, float fogEnabled) {
  if (fogEnabled < 0.5) return col;
  // Matches drawing.C: GL_LINEAR fog from 0.0 to 2.0 in eye space where dist = 1 - zClamped
  float f = clamp(0.5 * (1.0 + zClamped), 0.0, 1.0);
  return mix(bgColor, col, f);
}

vec2 worldToNdc(vec2 xy, vec4 bounds) {
  // bounds = vec4(w0, w1, h0, h1)
  return vec2(
    2.0 * (xy.x - bounds.x) / (bounds.y - bounds.x) - 1.0,
    2.0 * (xy.y - bounds.z) / (bounds.w - bounds.z) - 1.0
  );
}
`;

/**
 * 1. ANALYTIC RAYCASTED SPHERE IMPOSTOR SHADER (Vertices)
 *
 * Each vertex on S^3 is a geodesic ball of angular radius r. Under conformal
 * stereographic projection S^3 -> R^3, it maps EXACTLY to a Euclidean sphere
 * centered at c = p.xyz / (cos(r) + p.w) with radius R = sin(r) / (cos(r) + p.w).
 * Rendered as 1 instanced billboard quad with exact gl_FragDepth and per-pixel shading.
 */
export const SPHERE_VERT = `${COMMON_HEADER}

// Per-quad vertex: (-1,-1), (1,-1), (-1,1), (1,1)
layout(location = 0) in vec2 aCorner;
// Per-instance attributes
layout(location = 1) in vec4 aPos4;
layout(location = 2) in float aPhase;
layout(location = 3) in float aState;     // 0=empty, 1=black, 2=white
layout(location = 4) in float aHighlight; // 0 or 1

uniform mat4 uTheta;
uniform vec4 uBounds;       // (w0, w1, h0, h1)
uniform float uSphRad;      // base sphere angular radius on S^3
uniform float uFancy;       // 1.0 = solid 3D sphere, 0.0 = 2D line-art bulb
uniform float uGridOn;      // 1.0 = draw empty state-0 vertices
uniform float uTime;

out vec2 vLocal;
out float vCenterZ;
out float vRadius;
out float vState;
out float vInverted;

void main() {
  if (aState < 0.5 && uGridOn < 0.5) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 p = uTheta * aPos4;

  // Vertex radius modulation (matching drawing.C update_vertex)
  float r = uSphRad;
  if (uFancy > 0.5) {
    if (aState < 0.5) r *= 0.25; // TINY_FACTOR
  } else {
    r *= 0.8; // LOUSY_FACTOR
  }
  if (aHighlight > 0.5) {
    float ph = aPhase + (aState > 1.5 ? PI : 0.0);
    r *= 1.0 + 0.16 * sin(3.0 * PI * uTime + ph);
  }
  // Clamp angular radius to safe range
  r = clamp(r, 1e-4, 1.45);

  float cr = cos(r);
  float sr = sin(r);
  float denom = cr + p.w;

  // Skip spheres whose cap encloses the south pole (inverted / infinite)
  if (denom <= 1e-4) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec3 center = p.xyz / denom;
  float radius = sr / denom;

  // Frustum cull outside viewport bounds
  if (
    center.x + radius < uBounds.x || center.x - radius > uBounds.y ||
    center.y + radius < uBounds.z || center.y - radius > uBounds.w
  ) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Slight pad (+2%) for smooth antialiased rim
  vec2 worldXY = center.xy + aCorner * (radius * 1.03);
  vec2 ndc = worldToNdc(worldXY, uBounds);
  float zc = clampDepth(center.z);

  gl_Position = vec4(ndc, -zc, 1.0);
  vLocal = aCorner * 1.03;
  vCenterZ = center.z;
  vRadius = radius;
  vState = aState;
  vInverted = 0.0;
}
`;

export const SPHERE_FRAG = `${COMMON_HEADER}

in vec2 vLocal;
in float vCenterZ;
in float vRadius;
in float vState;
in float vInverted;

uniform float uFancy;
uniform float uWireframe;
uniform float uFog;
uniform vec3 uBgColor;

out vec4 fragColor;

void main() {
  float r2 = dot(vLocal, vLocal);
  float aa = max(fwidth(r2), 0.002);
  if (r2 > 1.0 + aa) discard;

  // Determine foreground (rim) and fill (core) colors from Go state
  vec3 colorFg;
  vec3 colorFl;
  float alpha = 1.0;
  if (vState < 0.5) {
    colorFg = vec3(0.5);
    colorFl = vec3(0.5);
    alpha = uFancy > 0.5 ? 1.0 : 0.15;
  } else if (vState < 1.5) {
    // Black stone: white rim, black core
    colorFg = vec3(1.0);
    colorFl = vec3(0.0);
    alpha = uFancy > 0.5 ? 1.0 : 0.7;
  } else {
    // White stone: black rim, white core
    colorFg = vec3(0.0);
    colorFl = vec3(1.0);
    alpha = uFancy > 0.5 ? 1.0 : 0.7;
  }

  float r = sqrt(min(r2, 1.0));
  float nz = sqrt(max(0.0, 1.0 - r2));

  if (uFancy > 0.5) {
    float z = vCenterZ + vRadius * nz;
    float zc = clampDepth(z);
    gl_FragDepth = 0.5 * (1.0 - zc);

    if (uWireframe > 0.5) {
      // Analytic wireframe contour lines on sphere
      float lat = abs(fract(acos(nz) * 3.8197) - 0.5);
      float lon = abs(fract(atan(vLocal.y, vLocal.x) * 1.90986) - 0.5);
      float line = min(lat / max(fwidth(lat), 0.01), lon / max(fwidth(lon), 0.01));
      if (line > 1.2 && r < 0.94) discard;
      vec3 col = mix(colorFg, colorFl, nz);
      col = applyFog(col, zc, uBgColor, uFog);
      fragColor = vec4(col, 1.0);
      return;
    }

    vec3 col = mix(colorFg, colorFl, nz);
    col = applyFog(col, zc, uBgColor, uFog);
    // Crisp antialiased edge falloff
    float edgeMask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r2);
    if (edgeMask < 0.02) discard;
    fragColor = vec4(col, edgeMask);
  } else {
    // Line-art 2D bulb mode (_draw_bulb)
    float zc = clampDepth(vCenterZ);
    gl_FragDepth = 0.5 * (1.0 - zc);
    float ringT = smoothstep(0.88, 0.92, r);
    vec3 col = mix(colorFl, colorFg, ringT);
    col = applyFog(col, zc, uBgColor, uFog);
    float edgeMask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa, r2);
    if (edgeMask < 0.02) discard;
    fragColor = vec4(col, alpha * edgeMask);
  }
}
`;

/**
 * 2. GPU-PROJECTED INSTANCED GEODESIC TUBE SHADER (Edges - Solid Mode)
 *
 * Each edge instance passes endpoints (p0, p1) on S^3, radii, and endpoint states.
 * The vertex shader interpolates along the S^3 geodesic, stereographically projects
 * the centerline and a twist-free conformal normal frame (N, B), and displaces the
 * unit cylinder mesh. The fragment shader computes Jenn3D's exact contrast rim shading.
 */
export const TUBE_VERT = `${COMMON_HEADER}

// Unit cylinder template vertex: u in [0,1], angle in [0, 2*PI)
layout(location = 0) in vec2 aUV;
// Per-instance edge data
layout(location = 1) in vec4 aP0;
layout(location = 2) in vec4 aP1;
layout(location = 3) in vec2 aStates;     // (state0, state1)
layout(location = 4) in vec2 aHighlights; // (hl0, hl1)
layout(location = 5) in vec2 aPhases;     // (phase0, phase1)

uniform mat4 uTheta;
uniform vec4 uBounds;
uniform float uTubeRad;
uniform float uCurved;
uniform float uGridOn;
uniform float uTime;

out vec3 vNormal3;
out float vMaxZ;
out float vZClamped;
out float vEdgeType; // 0=grid gray, 1=black-black, 2=white-white

vec3 stereoProj(vec4 p, out float scale) {
  scale = abs(1.0 / (PROJ_W0 + p.w));
  return scale * p.xyz;
}

void main() {
  float s0 = aStates.x;
  float s1 = aStates.y;

  // Hide edges between different/empty states when grid is off
  if (uGridOn < 0.5 && (s0 < 0.5 || abs(s0 - s1) > 0.5)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 p0 = uTheta * aP0;
  vec4 p1 = uTheta * aP1;

  // Reject edges that pass straight through the south pole singularity
  vec4 pm = normalize(p0 + p1);
  if (min(min(p0.w, p1.w), pm.w) < -0.9995) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Per-endpoint radius modulation (Go highlighting / empty tiny factor)
  float r0 = uTubeRad * (s0 > 0.5 ? 1.0 : 0.25);
  float r1 = uTubeRad * (s1 > 0.5 ? 1.0 : 0.25);
  if (aHighlights.x > 0.5) {
    r0 *= 1.0 + 0.16 * sin(3.0 * PI * uTime + aPhases.x + (s0 > 1.5 ? PI : 0.0));
  }
  if (aHighlights.y > 0.5) {
    r1 *= 1.0 + 0.16 * sin(3.0 * PI * uTime + aPhases.y + (s1 > 1.5 ? PI : 0.0));
  }

  float sc0, sc1, scm;
  vec3 y0 = stereoProj(p0, sc0);
  vec3 y1 = stereoProj(p1, sc1);
  vec3 ym = stereoProj(pm, scm);

  // Conservative screen-space frustum cull (only when not spanning huge pole arc)
  float maxR = max(max(sc0 * r0, sc1 * r1), scm * max(r0, r1)) * 1.5;
  float minX = min(min(y0.x, y1.x), ym.x) - maxR;
  float maxX = max(max(y0.x, y1.x), ym.x) + maxR;
  float minY = min(min(y0.y, y1.y), ym.y) - maxR;
  float maxY = max(max(y0.y, y1.y), ym.y) + maxR;
  if (maxX < uBounds.x || minX > uBounds.y || maxY < uBounds.z || minY > uBounds.w) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float u = aUV.x;
  float ang = aUV.y;

  // Constant twist-free reference plane normal for this edge's projected arc
  vec3 chord = y1 - y0;
  vec3 planeN = cross(ym - y0, chord);
  if (dot(planeN, planeN) < 1e-10) {
    vec3 up = abs(chord.x) < 0.8 * length(chord) ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    planeN = cross(chord, up);
  }
  planeN = normalize(planeN);

  vec3 center;
  vec3 tHat;
  float scale;

  if (uCurved > 0.5) {
    vec4 pt = normalize(mix(p0, p1, u));
    vec4 tang4 = normalize(p1 - p0);
    vec4 pi4 = tang4 - dot(pt, tang4) * pt;
    center = stereoProj(pt, scale);
    vec3 t3 = pi4.xyz - pi4.w * center;
    tHat = normalize(t3);
  } else {
    center = mix(y0, y1, u);
    scale = mix(sc0, sc1, u);
    tHat = normalize(chord);
  }

  // Twist-free orthonormal cross-section basis (N, B) perpendicular to tHat
  vec3 N = planeN - dot(planeN, tHat) * tHat;
  float nLen = length(N);
  if (nLen < 1e-5) {
    vec3 up = abs(tHat.x) < 0.8 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
    N = normalize(cross(tHat, up));
  } else {
    N /= nLen;
  }
  vec3 B = cross(tHat, N);

  // Bowed radius profile matching #define BOWED in drawing.C
  float rad = sqrt((u * r1) * (u * r1) + ((1.0 - u) * r0) * ((1.0 - u) * r0));

  vec3 normal3 = cos(ang) * N + sin(ang) * B;
  vec3 pos3 = center + (scale * rad) * normal3;

  float zc = clampDepth(pos3.z);
  vec2 ndc = worldToNdc(pos3.xy, uBounds);

  gl_Position = vec4(ndc, -zc, 1.0);
  vNormal3 = normal3;
  // Exact equivalent of drawing.C max_z(du, dv, scale) / scale
  vMaxZ = 0.83 * sqrt(max(0.0, 1.0 - tHat.z * tHat.z)) + 0.17;
  vZClamped = zc;

  if (s0 > 0.5 && s0 < 1.5 && s1 > 0.5 && s1 < 1.5) vEdgeType = 1.0;
  else if (s0 > 1.5 && s1 > 1.5) vEdgeType = 2.0;
  else vEdgeType = 0.0;
}
`;

export const TUBE_FRAG = `${COMMON_HEADER}

in vec3 vNormal3;
in float vMaxZ;
in float vZClamped;
in float vEdgeType;

uniform float uFog;
uniform vec3 uBgColor;

out vec4 fragColor;

void main() {
  vec3 colorFg;
  vec3 colorFl;
  if (vEdgeType > 1.5) {
    colorFg = vec3(0.0);
    colorFl = vec3(1.0);
  } else if (vEdgeType > 0.5) {
    colorFg = vec3(1.0);
    colorFl = vec3(0.0);
  } else {
    colorFg = uBgColor;
    colorFl = vec3(0.5);
  }

  vec3 n = normalize(vNormal3);
  float t = clamp(abs(n.z) / max(vMaxZ, 0.05), 0.0, 1.0);
  // Matches CONTRAST_FACTOR = 0.3 in drawing.C get_color()
  float s = clamp(1.3 * t - 0.3, 0.0, 1.0);
  vec3 col = mix(colorFg, colorFl, s);
  col = applyFog(col, vZClamped, uBgColor, uFog);

  fragColor = vec4(col, 1.0);
}
`;

/**
 * 3. SCREEN-SPACE VARIABLE-WIDTH LINE-ART ARC SHADER (Edges - Line-Art Mode)
 *
 * Replaces OpenGL glLineWidth (clamped to 1px in WebGL) with smooth screen-space
 * extruded geodesic ribbons with dark/light core & border outlines.
 */
export const LINE_ART_VERT = `${COMMON_HEADER}

// Ribbon strip template: x = u in [0,1], y = side (-1 or +1)
layout(location = 0) in vec2 aRibbon;
layout(location = 1) in vec4 aP0;
layout(location = 2) in vec4 aP1;
layout(location = 3) in vec2 aStates;

uniform mat4 uTheta;
uniform vec4 uBounds;
uniform vec2 uViewport; // (W, H) in physical pixels
uniform float uDpr;
uniform float uLineScale;
uniform float uCurved;
uniform float uGridOn;
uniform float uHasFaces;

out float vSide;
out float vZClamped;
out float vEdgeType;

vec3 stereoProj(vec4 p, out float scale) {
  scale = abs(1.0 / (PROJ_W0 + p.w));
  return scale * p.xyz;
}

void main() {
  float s0 = aStates.x;
  float s1 = aStates.y;
  if (uGridOn < 0.5 && (s0 < 0.5 || abs(s0 - s1) > 0.5)) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  vec4 p0 = uTheta * aP0;
  vec4 p1 = uTheta * aP1;
  vec4 pm = normalize(p0 + p1);
  if (min(min(p0.w, p1.w), pm.w) < -0.999) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  float u = aRibbon.x;
  float side = aRibbon.y;

  float sc;
  vec3 pos3;
  vec2 tan2;

  if (uCurved > 0.5) {
    vec4 pt = normalize(mix(p0, p1, u));
    vec4 tang4 = normalize(p1 - p0);
    vec4 pi4 = tang4 - dot(pt, tang4) * pt;
    pos3 = stereoProj(pt, sc);
    tan2 = (pi4.xyz - pi4.w * pos3).xy;
  } else {
    float sc0, sc1;
    vec3 y0 = stereoProj(p0, sc0);
    vec3 y1 = stereoProj(p1, sc1);
    pos3 = mix(y0, y1, u);
    sc = mix(sc0, sc1, u);
    tan2 = (y1 - y0).xy;
  }

  float tanLen = length(tan2);
  vec2 perp = tanLen > 1e-6 ? vec2(-tan2.y, tan2.x) / tanLen : vec2(0.0, 1.0);

  // Screen-space thickness in pixels (matching drawing.C _draw_arc / _draw_arc2)
  float widthFactor = clamp(uLineScale * sc, 0.12, 1.0);
  float basePx = uHasFaces > 0.5 ? 2.6 : 4.5;
  float halfWidthPx = max(0.75 * uDpr, 0.5 * basePx * widthFactor * uDpr);

  vec2 ndc = worldToNdc(pos3.xy, uBounds);
  vec2 pxToNdc = 2.0 / uViewport;
  // Project world perp direction properly through aspect ratio
  vec2 worldScale = vec2(uBounds.y - uBounds.x, uBounds.w - uBounds.z);
  vec2 screenTan = tan2 / worldScale * uViewport;
  float stLen = length(screenTan);
  vec2 screenPerp = stLen > 1e-6 ? vec2(-screenTan.y, screenTan.x) / stLen : perp;

  ndc += screenPerp * (side * halfWidthPx * pxToNdc);
  float zc = clampDepth(pos3.z);

  gl_Position = vec4(ndc, -zc, 1.0);
  vSide = side;
  vZClamped = zc;
  if (s0 > 0.5 && s0 < 1.5 && s1 > 0.5 && s1 < 1.5) vEdgeType = 1.0;
  else if (s0 > 1.5 && s1 > 1.5) vEdgeType = 2.0;
  else vEdgeType = 0.0;
}
`;

export const LINE_ART_FRAG = `${COMMON_HEADER}

in float vSide;
in float vZClamped;
in float vEdgeType;

uniform float uHasFaces;
uniform float uFog;
uniform vec3 uBgColor;

out vec4 fragColor;

void main() {
  float a = abs(vSide);
  float aa = max(fwidth(a), 0.04);
  float edgeAlpha = 1.0 - smoothstep(1.0 - aa, 1.0, a);
  if (edgeAlpha < 0.02) discard;

  vec3 colorFg;
  vec3 colorFl;
  if (vEdgeType > 1.5) {
    colorFg = vec3(0.0);
    colorFl = vec3(1.0);
  } else if (vEdgeType > 0.5) {
    colorFg = vec3(1.0);
    colorFl = vec3(0.0);
  } else {
    colorFg = uBgColor;
    colorFl = vec3(0.5);
  }

  vec3 col;
  if (uHasFaces > 0.5) {
    col = colorFl;
  } else {
    float border = smoothstep(0.55 - aa, 0.55 + aa, a);
    col = mix(colorFl, colorFg, border);
  }
  col = applyFog(col, vZClamped, uBgColor, uFog);
  fragColor = vec4(col, edgeAlpha);
}
`;

/**
 * 4. PER-PIXEL BEER-LAMBERT TRANSLUCENT FACE SHADER (Spherical-Cap Membranes)
 *
 * Pre-subdivided 4D face vertices on S^3 + 4D face normal are uploaded ONCE.
 * The vertex shader rotates by uTheta and stereographically projects both position
 * and conformal surface normal. The fragment shader computes Beer-Lambert optical
 * density: alpha = 1 - exp(-baseDensity / |n.z|), producing Jenn3D's iconic
 * glowing blue soap-bubble shells with zero CPU sorting (order-independent!).
 */
export const FACE_VERT = `${COMMON_HEADER}

layout(location = 0) in vec4 aPos4;
layout(location = 1) in vec4 aNormal4;

uniform mat4 uTheta;
uniform vec4 uBounds;

out vec3 vNormal3;
out float vZClamped;
out float vPoleMask;

void main() {
  vec4 p = uTheta * aPos4;
  vec4 n = uTheta * aNormal4;

  // Fade out triangles extremely close to the stereographic south pole
  vPoleMask = smoothstep(-0.999, -0.97, p.w);

  float s = abs(1.0 / (PROJ_W0 + p.w));
  vec3 y = s * p.xyz;

  // Conformal Jacobian pushforward of 4D normal to 3D surface normal
  vec3 n3 = n.xyz - n.w * y;
  float nLen = length(n3);
  vNormal3 = nLen > 1e-6 ? n3 / nLen : vec3(0.0, 0.0, 1.0);

  float zc = clampDepth(y.z);
  vec2 ndc = worldToNdc(y.xy, uBounds);

  gl_Position = vec4(ndc, -zc, 1.0);
  vZClamped = zc;
}
`;

export const FACE_FRAG = `${COMMON_HEADER}

in vec3 vNormal3;
in float vZClamped;
in float vPoleMask;

uniform float uBaseDensity;
uniform vec3 uFaceColor;
uniform float uWireframe;
uniform float uFog;
uniform vec3 uBgColor;

out vec4 fragColor;

void main() {
  if (vPoleMask < 0.01) discard;

  vec3 n = normalize(vNormal3);
  float invCos = 1.0 / max(abs(n.z), 0.025);
  float alpha = (1.0 - exp(-uBaseDensity * invCos)) * vPoleMask;

  if (uWireframe > 0.5) {
    alpha = max(alpha, 0.45) * vPoleMask;
  }

  vec3 col = applyFog(uFaceColor, vZClamped, uBgColor, uFog);
  fragColor = vec4(col, alpha);
}
`;

/**
 * 5. FLYING TRAIL SHADER (Line / Ribbon / Tube trails in S^3)
 */
export const TRAIL_VERT = `${COMMON_HEADER}

layout(location = 0) in vec4 aPos4;
layout(location = 1) in float aTime;

uniform mat4 uTheta;
uniform vec4 uBounds;
uniform float uNow;
uniform float uRate;

out vec4 vColor;
out float vZClamped;

void main() {
  vec4 p = uTheta * aPos4;
  float s = abs(1.0 / (PROJ_W0 + p.w));
  vec3 y = s * p.xyz;
  float zc = clampDepth(y.z);
  vec2 ndc = worldToNdc(y.xy, uBounds);
  gl_Position = vec4(ndc, -zc, 1.0);

  // Matches trail.C get_color(phi)
  float phi = uRate * (aTime - uNow);
  float offset = 2.0 * PI / 3.0;
  float s1 = (1.0 - cos(phi)) / 3.0;
  float s2 = (1.0 - cos(phi - offset)) / 3.0;
  float s3 = (1.0 - cos(phi + offset)) / 3.0;
  vec3 c = s1 * vec3(1.0, 0.0, 0.0) + s2 * vec3(0.0, 0.0, 0.0) + s3 * vec3(1.0, 1.0, 1.1);
  float halfCos = 0.5 * (1.0 + cos(phi));
  float alpha = 1.0 - halfCos * halfCos;
  vColor = vec4(c, alpha);
  vZClamped = zc;
}
`;

export const TRAIL_FRAG = `${COMMON_HEADER}

in vec4 vColor;
in float vZClamped;

uniform float uFog;
uniform vec3 uBgColor;

out vec4 fragColor;

void main() {
  vec3 col = applyFog(vColor.rgb, vZClamped, uBgColor, uFog);
  fragColor = vec4(col, vColor.a);
}
`;

/**
 * 6. FULLSCREEN POST-PROCESS & ACCUMULATION BUFFER SHADERS
 * Restores desktop Jenn3D's glAccum effects: motion blur, wide-aperture DoF,
 * progressive still-frame accumulation, high contrast, and color inversion.
 */
export const QUAD_VERT = `#version 300 es
precision highp float;

out vec2 vUV;

void main() {
  // Fullscreen triangle (no VBO needed!)
  vec2 pos = vec2((gl_VertexID & 1) * 4 - 1, (gl_VertexID & 2) * 2 - 1);
  vUV = pos * 0.5 + 0.5;
  gl_Position = vec4(pos, 0.0, 1.0);
}
`;

export const ACCUM_FRAG = `#version 300 es
precision highp float;

in vec2 vUV;

uniform sampler2D uCurrent;
uniform sampler2D uPrev;
uniform float uWeightCurrent;
uniform float uWeightPrev;

out vec4 fragColor;

void main() {
  vec4 cur = texture(uCurrent, vUV);
  vec4 prev = texture(uPrev, vUV);
  fragColor = cur * uWeightCurrent + prev * uWeightPrev;
}
`;

export const DISPLAY_FRAG = `#version 300 es
precision highp float;

in vec2 vUV;

uniform sampler2D uTex;
uniform float uReverse;
uniform float uHighContrast;

out vec4 fragColor;

void main() {
  vec3 col = texture(uTex, vUV).rgb;
  if (uReverse > 0.5) {
    col = 1.0 - col;
  }
  if (uHighContrast > 0.5) {
    col = clamp((col - 0.25) * 2.0, 0.0, 1.0);
  }
  fragColor = vec4(col, 1.0);
}
`;
