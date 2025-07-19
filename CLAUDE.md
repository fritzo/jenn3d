# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build Commands

### Native Build
```bash
# Edit Makefile to set appropriate COMPILE_TYPE (currently set to linux)
make clean
make
```

### Web/WASM Build
```bash
cd web
make clean
make
```

### CMake Build (Alternative)
```bash
# Release build
cmake -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build

# Debug build  
cmake -B build -DCMAKE_BUILD_TYPE=Debug
cmake --build build

# WebAssembly build
cd web
mkdir -p build
emcmake cmake -S .. -B build
cmake --build build -j
```

## Architecture Overview

Jenn3D is a C++ application for visualizing quotients of Cayley graphs of finite Coxeter groups. The core architecture consists of:

### Mathematical Engine
- **todd_coxeter.C/h**: Implements Todd-Coxeter algorithm for building graphs from Coxeter group presentations
- **linalg.C/h**: Linear algebra operations for 4D hypersphere embedding
- **polytopes.C/h**: Manages polytope definitions and properties

### Graphics Pipeline
- **projection.C/h**: Stereographic projection from 4D hypersphere to 3D euclidean space
- **drawing.C/h**: OpenGL rendering with support for vertices, edges, faces, and solid rendering
- **animation.C/h**: Handles 6-degree-of-freedom rotations in 4D space
- **trail.C/h**: Motion trail visualization

### User Interface
- **main.C/h**: GLUT-based main loop and event handling
- **menus.C/h**: Interactive menu system
- **go_game.C/h**: Game-like interaction modes

### Platform Support
- **glut_wasm.h**: WebAssembly/Emscripten compatibility layer
- **aligned_alloc.C/h**: Memory alignment utilities for performance
- **aligned_vect.h**: Vectorized operations support

### Key Data Flow
1. Coxeter group parameters → Todd-Coxeter algorithm → Graph structure
2. Graph embedding → 4D hypersphere coordinates  
3. 4D coordinates → Stereographic projection → 3D visualization
4. User input → 4D rotations → Real-time animation updates

## Development Notes

- Primary language: C++ with OpenGL/GLUT for graphics
- Supports both native compilation and WebAssembly via Emscripten
- libpng dependency is optional (controlled by HAVE_PNG in Makefile)
- Debug builds use DEBUG_LEVEL=2, release builds use DEBUG_LEVEL=0
- The web version builds to `web/jenn3d.js` and `web/jenn3d.wasm`