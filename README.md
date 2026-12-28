# Jenn3D

Jenn is a toy for playing with quotients of Cayley graphs of finite Coxeter
groups on four generators. Jenn builds the graphs using the Todd-Coxeter
algorithm, embeds them into the 3-sphere ($S^3 \subset \mathbb{R}^4$), and
stereographically projects them onto Euclidean 3-space (so straight geodesics
in $S^3$ appear curved in flat 3-space).

Live web app: **[https://fritzo.org/jenn3d](https://fritzo.org/jenn3d)**

---

## Web App (TypeScript + WebGL2)

The `web/` directory contains a cleanroom, zero-runtime-dependency TypeScript +
WebGL2 implementation of Jenn3D designed for native HiDPI 60–120 FPS rendering
even on the 14,400-vertex $H_4$ (`3-3-5`) Cayley graph.

### Architecture
- **Math (`web/src/math/`)**: Flat-array Todd-Coxeter group builder with
  Coxeter-matrix caching, 4D linear algebra (`buildGeom`), full 180+ preset
  polytope catalog, 6-DOF $SO(4)$ physics (`Animator`), Projective Go board,
  and $S^3$ flying trails.
- **GPU Renderer (`web/src/render/`)**: Static 4D geometry uploaded once per
  polytope; all 4D rotation, stereographic projection, and shading run on the
  GPU in ~3–4 draw calls per frame:
  - Instanced analytic raycasted sphere impostors for vertices (exact `gl_FragDepth`).
  - Instanced GPU-projected geodesic tubes (and screen-space line-art ribbons).
  - Pre-subdivided $S^3$ face meshes with per-pixel Beer-Lambert optical opacity.
  - MSAA + `RGBA16F` ping-pong accumulation buffer for motion blur, wide-aperture
    depth-of-field, progressive still-frame shooting, high contrast, and color inversion.
  - Client-side high-res PNG capture, Binary STL (3D printing), and `.graph` export.

### Build, Test & Deploy (Zero-Maintenance Toolchain)

Requires only **Node.js (v22+)** and **2 devDependencies** (`typescript` and
`esbuild`; zero runtime dependencies, zero bundler config files).

```bash
cd web

# One-time install of typescript + esbuild
make install

# Run math, physics, trail, and STL/graph exporter unit tests (Node built-in runner)
make test

# Strict TypeScript type check
make typecheck

# Bundle static site into web/dist/ (~87 KB minified JS, builds in ~10 ms)
make build

# Build and serve locally at http://localhost:8080
make serve

# Test, typecheck, build, and copy static assets into ../../fritzo.org/www/jenn3d/
# (automatically archives legacy index.html -> about.html on first deploy)
make deploy
```

You can override the target directory with:
```bash
make deploy FRITZO_ORG_DIR=/path/to/fritzo.org/www/jenn3d
```

The deployed output is completely static (`index.html`, `style.css`, `jenn3d.js`,
`jenn3d.js.map`, `favicon.ico`) and requires no server-side runtime.

---

## Native C++ / OpenGL Version (Legacy)

The original 2001–2010 C++ / OpenGL / GLUT implementation remains in the
repository root.

To compile natively:
1. Edit `Makefile` and uncomment your `COMPILE_TYPE` (`linux`, `mac`, `cygwin`, etc.).
2. Run `make`.
3. Run `./jenn` (or `./jenn.exe`).

Dependencies on Debian/Ubuntu:
```bash
sudo apt-get install freeglut3-dev libpng-dev
```

### Example Native CLI Arguments

    # free polytopes
    -c 5 2 2 3 2 3 # (3,3,5)-polytope
    -c 3 2 2 4 2 3 # (3,4,3)-polytope
    -c 4 2 2 3 2 3 # (3,3,4)-polytope
    -c 3 2 2 3 2 3 # (3,3,3)-polytope

    # regular polychora with faces
    -c 4 2 2 3 2 3 -v 1 2 3 -e 0 -f 01 # hypercube (8-cell)
    -c 5 2 2 3 2 3 -v 1 2 3 -e 0 -f 01 # 120-cell
    -c 3 2 2 3 2 5 -v 1 2 3 -e 0 -f 01 # 600-cell

    # glass mazes
    -c 3 2 2 5 2 2 -e 0 1 2 3 -f 01 02 13 23 # prairie of glass
    -c 3 2 2 3 2 3 -e 0 1 2 3 -f 02 03 12 13 # house of glass
    -c 4 2 2 3 2 3 -e 0 1 2 3 -f 02 03 12 13 # block of glass
    -c 3 2 2 4 2 3 -e 0 1 2 3 -f 01 02 13 23 # town of glass
    -c 5 2 2 3 2 3 -e 0 2 1 3 -f 02 03 12 13 -w 2 1 1 1 # world of glass

## License

Copyright (c) 2001–2026 Fritz Obermeyer  
Licensed under the [GNU General Public License version 2](http://www.gnu.org/copyleft/gpl.html).
