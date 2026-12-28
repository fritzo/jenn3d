/**
 * Projective Go / Vertex Painting state with undo/redo & group highlighting.
 * Ported from go_game.C / go_game.h (Fritz Obermeyer, 2001-2007).
 */

import type { PolytopeGraph } from "./todd_coxeter.ts";

export const GO_EMPTY = 0;
export const GO_BLACK = 1;
export const GO_WHITE = 2;

interface DiffEntry {
  v: number;
  before: number;
  after: number;
}

export class GoBoard {
  readonly graph: PolytopeGraph;
  readonly states: Uint8Array;
  readonly highlighted: Uint8Array;
  private history: DiffEntry[][] = [];
  private cursor = 0;
  version = 0;

  constructor(graph: PolytopeGraph) {
    this.graph = graph;
    this.states = new Uint8Array(graph.ord);
    this.highlighted = new Uint8Array(graph.ord);

    // Fill initial history in lexicographic order (matching Drawing ctor)
    for (let i = 0; i < graph.ord; ++i) {
      this.play(graph.lexOrder[i], GO_BLACK);
    }
  }

  state(v: number): number {
    return this.states[v];
  }

  back(): boolean {
    if (this.cursor === 0) return false;
    this.cursor--;
    const diff = this.history[this.cursor];
    for (let i = 0; i < diff.length; ++i) {
      this.states[diff[i].v] = diff[i].before;
    }
    this.highlightNone();
    this.version++;
    return true;
  }

  forward(): boolean {
    if (this.cursor >= this.history.length) return false;
    const diff = this.history[this.cursor];
    for (let i = 0; i < diff.length; ++i) {
      this.states[diff[i].v] = diff[i].after;
    }
    this.cursor++;
    this.highlightNone();
    this.version++;
    return true;
  }

  play(v: number, s: number): void {
    const old = this.states[v];
    if (s === old) {
      this.toggleHighlightGroup(v);
      this.version++;
      return;
    }
    const target = old !== GO_EMPTY ? GO_EMPTY : s;

    this.history.length = this.cursor;
    const diff: DiffEntry[] = [];
    if (this.highlighted[v]) {
      for (let w = 0; w < this.graph.ord; ++w) {
        if (this.highlighted[w]) {
          diff.push({ v: w, before: this.states[w], after: target });
          this.states[w] = target;
        }
      }
    } else {
      diff.push({ v, before: old, after: target });
      this.states[v] = target;
    }
    this.history.push(diff);
    this.cursor++;
    this.highlightNone();
    this.version++;
  }

  private toggleHighlightGroup(seed: number): void {
    const targetState = this.states[seed];
    const newVal = this.highlighted[seed] ? 0 : 1;
    const visited = new Uint8Array(this.graph.ord);
    const queue = [seed];
    visited[seed] = 1;
    for (let i = 0; i < queue.length; ++i) {
      const u = queue[i];
      this.highlighted[u] = newVal;
      const neigh = this.graph.adj[u];
      for (let k = 0; k < neigh.length; ++k) {
        const w = neigh[k];
        if (!visited[w] && this.states[w] === targetState) {
          visited[w] = 1;
          queue.push(w);
        }
      }
    }
  }

  highlightNone(): void {
    this.highlighted.fill(0);
  }
}
