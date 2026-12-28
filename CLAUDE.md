# CLAUDE.md

Guidance for working in the Jenn3D repository.

## Web App (`web/`) — Cleanroom TypeScript + WebGL2

Zero runtime dependencies; only `typescript` and `esbuild` in `web/package.json`.

```bash
cd web
make install     # install typescript + esbuild
make test        # run math, physics, trail, and exporter tests (node test/math.test.ts)
make typecheck   # strict tsc --noEmit
make build       # bundle dist/jenn3d.js + static files (~10 ms)
make serve       # build and serve at http://localhost:8080
make deploy      # test + typecheck + build + copy to ../../fritzo.org/www/jenn3d/
```

### Web Source Layout
- `web/src/math/linalg.ts`: 4D vectors/matrices, Gram-Schmidt, `cross4`, `buildGeom`, `hopfPhase`
- `web/src/math/todd_coxeter.ts`: Flat-array Todd-Coxeter Coxeter group & polytope graph builder (with group caching)
- `web/src/math/catalog.ts`: All 21 families (~180 preset models) and F-key shortcuts
- `web/src/math/animation.ts`: 6-DOF $SO(4)$ motion, drag channels, spring, flying mode
- `web/src/math/go_game.ts`: Projective Go board state, group highlighting, undo/redo
- `web/src/math/trail.ts`: Line, ribbon, and tube flying trails in $S^3$
- `web/src/render/shaders.ts`: GLSL ES 3.00 shaders (sphere impostors, geodesic tubes, line-art ribbons, Beer-Lambert faces, trails, accumulation/DoF post-process)
- `web/src/render/geometry.ts`: Unit cylinder/ribbon templates and $S^3$ concentric face mesh builder
- `web/src/render/renderer.ts`: WebGL2 renderer with HiDPI MSAA, stereo, `RGBA16F` accumulation buffer, picking, and PNG capture
- `web/src/render/exporter.ts`: Client-side Binary STL and `.graph` exporters
- `web/src/main.ts`, `web/src/index.html`, `web/src/style.css`: Interactive floating-HUD app

## Legacy Native C++ Build (Repository Root)

```bash
# Edit Makefile to set COMPILE_TYPE, then:
make clean && make
```
