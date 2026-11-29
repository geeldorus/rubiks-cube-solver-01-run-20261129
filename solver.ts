// solver.ts — a Rubik's Cube solver in the two-phase style.
//
// Phase 1 reaches the subgroup G1 (every corner and edge oriented, the four
// E-slice edges inside the E slice, in any order). Phase 2 solves inside G1,
// where only U, D quarter turns and R, L, F, B half turns are needed. Both
// phases are iterative-deepening DFS guided by pruning tables built from
// COMBINED coordinates — (edge flip, E-slice position) and (corner twist,
// E-slice position) for phase 1, (corner permutation, E-slice permutation)
// and (U/D edge permutation, E-slice permutation) for phase 2 — so the
// lower bound tracks the interaction between the coordinates instead of
// treating each one alone. Every table is generated at runtime from the
// cubie move tables, so the repository ships no lookup data.
//
// The search is budgeted by node count only — never by the wall clock — so
// two runs on the same input are byte-identical. Written from the
// algorithm's principles; no code from any existing solver is used.

export const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// Cubie model. Faces U R F D L B, corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR. A move number is face * 3 + power
// (0 quarter turn, 1 half turn, 2 counter-quarter).
// ---------------------------------------------------------------------------

const CP_BASIC: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO_BASIC: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_BASIC: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO_BASIC: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

export function moveName(m: number): string {
  return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
}

function isOpposite(f1: number, f2: number): boolean {
  return ((f1 - f2 + 6) % 6) === 3;
}

// The 18 moves as cubie tables, composed from the six face turns.
const M_CP: number[][] = [];
const M_CO: number[][] = [];
const M_EP: number[][] = [];
const M_EO: number[][] = [];
for (let m = 0; m < 18; m++) {
  const f = (m / 3) | 0;
  let cp = [0, 1, 2, 3, 4, 5, 6, 7];
  let co = [0, 0, 0, 0, 0, 0, 0, 0];
  let ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  let eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  for (let k = 0; k <= m % 3; k++) {
    const ncp = new Array<number>(8);
    const nco = new Array<number>(8);
    for (let i = 0; i < 8; i++) {
      ncp[i] = cp[CP_BASIC[f][i]];
      nco[i] = (co[CP_BASIC[f][i]] + CO_BASIC[f][i]) % 3;
    }
    const nep = new Array<number>(12);
    const neo = new Array<number>(12);
    for (let i = 0; i < 12; i++) {
      nep[i] = ep[EP_BASIC[f][i]];
      neo[i] = (eo[EP_BASIC[f][i]] + EO_BASIC[f][i]) % 2;
    }
    cp = ncp;
    co = nco;
    ep = nep;
    eo = neo;
  }
  M_CP.push(cp);
  M_CO.push(co);
  M_EP.push(ep);
  M_EO.push(eo);
}

/** A cube in cubie form. */
export interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

export function solvedCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

export function applyMoveInPlace(c: Cubie, m: number): void {
  const cpM = M_CP[m];
  const coM = M_CO[m];
  const epM = M_EP[m];
  const eoM = M_EO[m];
  const ncp = new Array<number>(8);
  const nco = new Array<number>(8);
  for (let i = 0; i < 8; i++) {
    ncp[i] = c.cp[cpM[i]];
    nco[i] = (c.co[cpM[i]] + coM[i]) % 3;
  }
  const nep = new Array<number>(12);
  const neo = new Array<number>(12);
  for (let i = 0; i < 12; i++) {
    nep[i] = c.ep[epM[i]];
    neo[i] = (c.eo[epM[i]] + eoM[i]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
}

export function applyMoves(c: Cubie, moves: number[]): void {
  for (const m of moves) applyMoveInPlace(c, m);
}

export function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

export function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// ---------------------------------------------------------------------------
// Facelet string parsing (Kociemba order: faces U R F D L B, nine facelets
// each, row by row as seen from outside with U up).
// ---------------------------------------------------------------------------

const FIDX = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [FIDX('U', 9), FIDX('R', 1), FIDX('F', 3)],
  [FIDX('U', 7), FIDX('F', 1), FIDX('L', 3)],
  [FIDX('U', 1), FIDX('L', 1), FIDX('B', 3)],
  [FIDX('U', 3), FIDX('B', 1), FIDX('R', 3)],
  [FIDX('D', 3), FIDX('F', 9), FIDX('R', 7)],
  [FIDX('D', 1), FIDX('L', 9), FIDX('F', 7)],
  [FIDX('D', 7), FIDX('B', 9), FIDX('L', 7)],
  [FIDX('D', 9), FIDX('R', 9), FIDX('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [FIDX('U', 6), FIDX('R', 2)],
  [FIDX('U', 8), FIDX('F', 2)],
  [FIDX('U', 4), FIDX('L', 2)],
  [FIDX('U', 2), FIDX('B', 2)],
  [FIDX('D', 6), FIDX('R', 8)],
  [FIDX('D', 2), FIDX('F', 8)],
  [FIDX('D', 4), FIDX('L', 8)],
  [FIDX('D', 8), FIDX('B', 8)],
  [FIDX('F', 6), FIDX('R', 4)],
  [FIDX('F', 4), FIDX('L', 6)],
  [FIDX('B', 6), FIDX('L', 4)],
  [FIDX('B', 4), FIDX('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The cube a 54-letter facelet string names, or null when it names none. */
export function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------------------
// Coordinates.
// ---------------------------------------------------------------------------

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

/** Factorial (Lehmer) index of a permutation of 0..n-1. */
export function permIndex(p: number[]): number {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n - 1; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}

/** The permutation of 0..n-1 with the given factorial index. */
export function permFromIndex(idx: number, n: number): number[] {
  const rem: number[] = [];
  for (let i = 0; i < n; i++) rem.push(i);
  const out: number[] = [];
  let r = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const k = (r / f) | 0;
    r %= f;
    out.push(rem[k]);
    rem.splice(k, 1);
  }
  return out;
}

export function twistOf(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}

export function setTwist(t: number, co: number[]): void {
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
}

export function flipOf(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}

export function setFlip(f: number, eo: number[]): void {
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = s % 2;
}

/**
 * E-slice coordinate: the combination index of the positions of the four
 * E-slice edges (FR FL BL BR) times 24, plus their permutation. The phase-1
 * goal only needs the combination part: the edges inside the slice, in any
 * order.
 */
export function sliceOf(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let rank = 0;
  for (let j = 0; j < 4; j++) rank += binom(pos[j], j + 1);
  const vals = pos.map((p) => ep[p] - 8);
  return rank * 24 + permIndex(vals);
}

export function setSlice(s: number, ep: number[]): void {
  const perm = s % 24;
  let rank = (s / 24) | 0;
  const pos = [0, 0, 0, 0];
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (binom(p + 1, j + 1) <= rank) p++;
    pos[j] = p;
    rank -= binom(p, j + 1);
  }
  const edges = permFromIndex(perm, 4).map((x) => 8 + x);
  let u = 0;
  let si = 0;
  for (let i = 0; i < 12; i++) {
    if (si < 4 && pos[si] === i) {
      ep[i] = edges[si];
      si++;
    } else {
      ep[i] = u;
      u++;
    }
  }
}

const SLICE_POS_SOLVED = (sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) / 24) | 0;

// Phase-2 moves: U U2 U' D D2 D' R2 L2 F2 B2 (move numbers).
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const IN_P2 = new Uint8Array(18);
for (const m of P2) IN_P2[m] = 1;

// Moves allowed after a move of face f (6 = start): no face twice running,
// opposite faces only in the order U D, R L, F B. NEXT2IDX lists phase-2
// moves by their index into P2.
const NEXT1: number[][] = [];
const NEXT2: number[][] = [];
const NEXT2IDX: number[][] = [];
for (let last = 0; last <= 6; last++) {
  const n1: number[] = [];
  const n2: number[] = [];
  const n2i: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last !== 6 && (face === last || face === last - 3)) continue;
    for (let p = 0; p < 3; p++) n1.push(face * 3 + p);
  }
  for (let mi = 0; mi < P2.length; mi++) {
    const m = P2[mi];
    const face = (m / 3) | 0;
    if (last !== 6 && (face === last || face === last - 3)) continue;
    n2.push(m);
    n2i.push(mi);
  }
  NEXT1.push(n1);
  NEXT2.push(n2);
  NEXT2IDX.push(n2i);
}

// ---------------------------------------------------------------------------
// Move tables and pruning tables, generated at runtime.
// ---------------------------------------------------------------------------

let TWIST_MOVE: Uint16Array = new Uint16Array(0);
let FLIP_MOVE: Uint16Array = new Uint16Array(0);
let SLICE_MOVE: Uint16Array = new Uint16Array(0);
let SLICEPOS_MOVE: Uint16Array = new Uint16Array(0);
let CORNER_MOVE: Uint16Array = new Uint16Array(0);
let EDGE_MOVE: Uint16Array = new Uint16Array(0);
let SLICEPERM_MOVE: Uint8Array = new Uint8Array(0);

// Combined pruning tables: (flip, slicePos), (twist, slicePos) for phase 1;
// (cornerPerm, slicePerm), (edgePerm, slicePerm) for phase 2.
let PRUNE_SLICEFLIP: Uint8Array = new Uint8Array(0);
let PRUNE_SLICETWIST: Uint8Array = new Uint8Array(0);
let PRUNE_CORNERSLICE: Uint8Array = new Uint8Array(0);
let PRUNE_EDGESLICE: Uint8Array = new Uint8Array(0);

let tablesReady = false;

/**
 * Breadth-first distances to the solved pair, over a combined coordinate
 * (a, b) indexed a * sizeB + b. moveA/moveB are the two coordinates' move
 * tables; the pair moves by both at once.
 */
function buildPrune2(
  moveA: Uint16Array | Uint8Array,
  sizeA: number,
  moveB: Uint16Array | Uint8Array,
  sizeB: number,
  nMoves: number,
  startA: number,
  startB: number,
): Uint8Array {
  const total = sizeA * sizeB;
  const prune = new Uint8Array(total).fill(255);
  const queue = new Int32Array(total);
  const start = startA * sizeB + startB;
  prune[start] = 0;
  queue[0] = start;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = prune[s];
    const a = (s / sizeB) | 0;
    const b = s - a * sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (prune[ns] === 255) {
        prune[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return prune;
}

export function initTables(): void {
  if (tablesReady) return;
  // Twist move table.
  TWIST_MOVE = new Uint16Array(2187 * 18);
  {
    const co = new Array<number>(8);
    const nco = new Array<number>(8);
    for (let t = 0; t < 2187; t++) {
      setTwist(t, co);
      for (let m = 0; m < 18; m++) {
        for (let i = 0; i < 8; i++) nco[i] = (co[M_CP[m][i]] + M_CO[m][i]) % 3;
        TWIST_MOVE[t * 18 + m] = twistOf(nco);
      }
    }
  }
  // Flip move table.
  FLIP_MOVE = new Uint16Array(2048 * 18);
  {
    const eo = new Array<number>(12);
    const neo = new Array<number>(12);
    for (let f = 0; f < 2048; f++) {
      setFlip(f, eo);
      for (let m = 0; m < 18; m++) {
        for (let i = 0; i < 12; i++) neo[i] = (eo[M_EP[m][i]] + M_EO[m][i]) % 2;
        FLIP_MOVE[f * 18 + m] = flipOf(neo);
      }
    }
  }
  // Slice move table (full 11880 coordinate, used to derive the position part).
  SLICE_MOVE = new Uint16Array(11880 * 18);
  {
    const ep = new Array<number>(12);
    const nep = new Array<number>(12);
    for (let s = 0; s < 11880; s++) {
      setSlice(s, ep);
      for (let m = 0; m < 18; m++) {
        for (let i = 0; i < 12; i++) nep[i] = ep[M_EP[m][i]];
        SLICE_MOVE[s * 18 + m] = sliceOf(nep);
      }
    }
  }
  // E-slice position move table: the combination part of the slice coordinate.
  // The new positions depend only on the old positions, not on the permutation,
  // so the permutation-0 representative gives the right transition.
  SLICEPOS_MOVE = new Uint16Array(495 * 18);
  for (let p = 0; p < 495; p++) {
    for (let m = 0; m < 18; m++) {
      SLICEPOS_MOVE[p * 18 + m] = (SLICE_MOVE[p * 24 * 18 + m] / 24) | 0;
    }
  }
  // Phase-2 move tables (corner permutation, U/D edge permutation, E-slice
  // permutation), over the ten phase-2 moves only.
  CORNER_MOVE = new Uint16Array(40320 * 10);
  EDGE_MOVE = new Uint16Array(40320 * 10);
  SLICEPERM_MOVE = new Uint8Array(24 * 10);
  {
    const cp = new Array<number>(8);
    const ncp = new Array<number>(8);
    for (let idx = 0; idx < 40320; idx++) {
      const p = permFromIndex(idx, 8);
      for (let i = 0; i < 8; i++) cp[i] = p[i];
      for (let mi = 0; mi < 10; mi++) {
        const m = P2[mi];
        for (let i = 0; i < 8; i++) ncp[i] = cp[M_CP[m][i]];
        CORNER_MOVE[idx * 10 + mi] = permIndex(ncp);
      }
    }
  }
  {
    const ep = new Array<number>(12);
    const nep = new Array<number>(12);
    for (let idx = 0; idx < 40320; idx++) {
      const p = permFromIndex(idx, 8);
      for (let i = 0; i < 8; i++) ep[i] = p[i];
      for (let i = 8; i < 12; i++) ep[i] = i;
      for (let mi = 0; mi < 10; mi++) {
        const m = P2[mi];
        for (let i = 0; i < 12; i++) nep[i] = ep[M_EP[m][i]];
        EDGE_MOVE[idx * 10 + mi] = permIndex(nep.slice(0, 8));
      }
    }
  }
  {
    const ep = new Array<number>(12);
    const nep = new Array<number>(12);
    for (let i = 0; i < 8; i++) ep[i] = i;
    for (let sp = 0; sp < 24; sp++) {
      const p = permFromIndex(sp, 4);
      for (let i = 0; i < 4; i++) ep[8 + i] = 8 + p[i];
      for (let mi = 0; mi < 10; mi++) {
        const m = P2[mi];
        for (let i = 0; i < 12; i++) nep[i] = ep[M_EP[m][i]];
        SLICEPERM_MOVE[sp * 10 + mi] = permIndex([nep[8] - 8, nep[9] - 8, nep[10] - 8, nep[11] - 8]);
      }
    }
  }
  // Combined pruning tables (breadth-first distance to the solved pair).
  PRUNE_SLICEFLIP = buildPrune2(FLIP_MOVE, 2048, SLICEPOS_MOVE, 495, 18, 0, SLICE_POS_SOLVED);
  PRUNE_SLICETWIST = buildPrune2(TWIST_MOVE, 2187, SLICEPOS_MOVE, 495, 18, 0, SLICE_POS_SOLVED);
  PRUNE_CORNERSLICE = buildPrune2(CORNER_MOVE, 40320, SLICEPERM_MOVE, 24, 10, 0, 0);
  PRUNE_EDGESLICE = buildPrune2(EDGE_MOVE, 40320, SLICEPERM_MOVE, 24, 10, 0, 0);
  tablesReady = true;
}

// Test hook: read-only access to the generated tables.
export function debugTables(): {
  TWIST_MOVE: Uint16Array;
  FLIP_MOVE: Uint16Array;
  SLICE_MOVE: Uint16Array;
  SLICEPOS_MOVE: Uint16Array;
  CORNER_MOVE: Uint16Array;
  EDGE_MOVE: Uint16Array;
  SLICEPERM_MOVE: Uint8Array;
  PRUNE_SLICEFLIP: Uint8Array;
  PRUNE_SLICETWIST: Uint8Array;
  PRUNE_CORNERSLICE: Uint8Array;
  PRUNE_EDGESLICE: Uint8Array;
  SLICE_POS_SOLVED: number;
  P2: number[];
} {
  return {
    TWIST_MOVE,
    FLIP_MOVE,
    SLICE_MOVE,
    SLICEPOS_MOVE,
    CORNER_MOVE,
    EDGE_MOVE,
    SLICEPERM_MOVE,
    PRUNE_SLICEFLIP,
    PRUNE_SLICETWIST,
    PRUNE_CORNERSLICE,
    PRUNE_EDGESLICE,
    SLICE_POS_SOLVED,
    P2,
  };
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, for trying different phase-1 axes. A rotation is a
// 3D rotation of the cube, applied to the facelet string; the colours are
// then relabelled so the centres match their faces again, which turns a
// different face pair into the U/D axis. Solutions are mapped back through
// the inverse face map (a rotation preserves the sense of a turn).
// ---------------------------------------------------------------------------

// Facelet (face, row, col) -> 3D position (x right, y up, z out of the front).
function rotPosOf(face: number, r: number, c: number): number[] {
  if (face === 0) return [c - 1, 1, r - 1]; // U
  if (face === 3) return [c - 1, -1, 1 - r]; // D
  if (face === 2) return [c - 1, 1 - r, 1]; // F
  if (face === 5) return [1 - c, 1 - r, -1]; // B
  if (face === 1) return [1, 1 - r, 1 - c]; // R
  return [-1, 1 - r, c - 1]; // L
}

// 3D position + outward normal -> (face, row, col).
function rotFaceletOf(p: number[], n: number[]): number[] {
  const [x, y, z] = p;
  if (n[1] === 1) return [0, z + 1, x + 1]; // U
  if (n[1] === -1) return [3, 1 - z, x + 1]; // D
  if (n[2] === 1) return [2, 1 - y, x + 1]; // F
  if (n[2] === -1) return [5, 1 - y, 1 - x]; // B
  if (n[0] === 1) return [1, 1 - y, 1 - z]; // R
  return [4, 1 - y, z + 1]; // L
}

const ROT_NORMALS = [
  [0, 1, 0],
  [1, 0, 0],
  [0, 0, 1],
  [0, -1, 0],
  [-1, 0, 0],
  [0, 0, -1],
];

function rotApply(p: number[], rot: number): number[] {
  if (rot === 0) return p;
  if (rot === 1) return [-p[1], p[0], p[2]]; // R -> U
  return [p[0], p[2], -p[1]]; // F -> U
}

// Old face -> new face under the rotation.
function rotFaceMap(rot: number): number[] {
  const m: number[] = [];
  for (let f = 0; f < 6; f++) {
    const n = rotApply(ROT_NORMALS[f], rot);
    m.push(ROT_NORMALS.findIndex((v) => v[0] === n[0] && v[1] === n[1] && v[2] === n[2]));
  }
  return m;
}

/** The facelet string of the cube rotated by `rot`, colours relabelled. */
export function rotateFacelets(s: string, rot: number): string {
  if (rot === 0) return s;
  const fm = rotFaceMap(rot);
  const moved = new Array<string>(54);
  for (let f = 0; f < 6; f++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const p = rotPosOf(f, r, c);
        const n = ROT_NORMALS[f];
        const [f2, r2, c2] = rotFaceletOf(rotApply(p, rot), rotApply(n, rot));
        moved[9 * f2 + r2 * 3 + c2] = s[9 * f + r * 3 + c];
      }
    }
  }
  return moved.map((ch) => FACES[fm[FACES.indexOf(ch)]]).join('');
}

/** Map moves solved in the rotated frame back to the original frame. */
export function unrotateMoves(moves: number[], rot: number): number[] {
  if (rot === 0) return moves;
  const fm = rotFaceMap(rot);
  const inv = new Array<number>(6);
  for (let f = 0; f < 6; f++) inv[fm[f]] = f;
  return moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
}

// ---------------------------------------------------------------------------
// Search. The driver runs phase 1 by iterative deepening over its depth d1
// and, for every G1 state it reaches, phase 2 by iterative deepening over
// its depth d2, keeping the shortest solution found until the node budget
// (counted nodes, never the clock) is spent, so the run is deterministic.
// ---------------------------------------------------------------------------

const PER_CUBE_NODES = 15000000;
const MAX_LENGTH = 30;

export interface SolveStats {
  nodes: number;
  nodes1: number;
  nodes2: number;
  g1Leaves: number;
  p2Attempts: number;
}

interface RunResult {
  moves: number[] | null;
  stats: SolveStats;
}

function runSolve(cube: Cubie, budget: number): RunResult {
  initTables();
  const flip0 = flipOf(cube.eo);
  const twist0 = twistOf(cube.co);
  const slicePos0 = (sliceOf(cube.ep) / 24) | 0;

  const stats: SolveStats = { nodes: 0, nodes1: 0, nodes2: 0, g1Leaves: 0, p2Attempts: 0 };
  const path = new Array<number>(32);
  let best: number[] | null = null;
  let bestLen = MAX_LENGTH + 1;
  let solvedDepth = -1;
  let stop = false;

  const dist1 = (flip: number, twist: number, slicePos: number): number =>
    Math.max(PRUNE_SLICEFLIP[flip * 495 + slicePos], PRUNE_SLICETWIST[twist * 495 + slicePos]);
  const dist2 = (cp: number, ep8: number, sp: number): number =>
    Math.max(PRUNE_CORNERSLICE[cp * 24 + sp], PRUNE_EDGESLICE[ep8 * 24 + sp]);

  function phase2(depth: number, togo: number, cp: number, ep8: number, sp: number, last: number): boolean {
    if (stop) return false;
    if (++stats.nodes > budget) {
      stop = true;
      return false;
    }
    stats.nodes2++;
    if (cp === 0 && ep8 === 0 && sp === 0) {
      solvedDepth = depth;
      return true;
    }
    if (togo === 0) return false;
    if (dist2(cp, ep8, sp) > togo) return false;
    const next = NEXT2[last];
    const nextIdx = NEXT2IDX[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      const mi = nextIdx[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, CORNER_MOVE[cp * 10 + mi], EDGE_MOVE[ep8 * 10 + mi], SLICEPERM_MOVE[sp * 10 + mi], (m / 3) | 0)) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    // Replay the phase-1 moves to get the phase-2 coordinates.
    const c = cloneCubie(cube);
    for (let i = 0; i < d1; i++) applyMoveInPlace(c, path[i]);
    const cp = permIndex(c.cp);
    const ep8 = permIndex(c.ep.slice(0, 8));
    const sp = permIndex([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]);
    stats.g1Leaves++;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(cp, ep8, sp);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      stats.p2Attempts++;
      if (phase2(d1, d2, cp, ep8, sp, last)) {
        best = path.slice(0, solvedDepth);
        bestLen = solvedDepth;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slicePos: number, last: number): void {
    if (stop) return;
    if (++stats.nodes > budget) {
      stop = true;
      return;
    }
    stats.nodes1++;
    if (togo === 0) {
      // In G1. Skip when the last phase-1 move is itself a phase-2 move: the
      // same solution is found with a one-shorter phase-1 part.
      if (dist1(flip, twist, slicePos) === 0 && (depth === 0 || IN_P2[path[depth - 1]] === 0)) {
        startPhase2(depth);
      }
      return;
    }
    if (dist1(flip, twist, slicePos) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        FLIP_MOVE[flip * 18 + m],
        TWIST_MOVE[twist * 18 + m],
        SLICEPOS_MOVE[slicePos * 18 + m],
        (m / 3) | 0,
      );
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 <= 12 && d1 < bestLen && !stop; d1++) {
    phase1(0, d1, flip0, twist0, slicePos0, 6);
  }
  return { moves: best, stats };
}

/**
 * Solve one cube. The solver runs once per phase-1 axis (U/D, R/L, F/B),
 * each with a third of the node budget, and keeps the shortest solution.
 * Returns the move numbers, or null when no solution was found inside the
 * node budget (the caller then writes an empty answer).
 */
export function solveCube(facelets: string, budget: number = PER_CUBE_NODES): number[] | null {
  const cube = fromFacelets(facelets);
  if (cube === null) return null;
  const perAxis = Math.floor(budget / 3);
  let best: number[] | null = null;
  for (let rot = 0; rot < 3; rot++) {
    const rcube = fromFacelets(rotateFacelets(facelets, rot));
    if (rcube === null) continue;
    const { moves } = runSolve(rcube, perAxis);
    if (moves === null) continue;
    const back = unrotateMoves(moves, rot);
    // Defensive self-check: replay the mapped-back moves on the cube.
    const check = cloneCubie(cube);
    applyMoves(check, back);
    if (!isSolved(check)) continue;
    if (best === null || back.length < best.length) best = back;
  }
  return best;
}

/** Solve one cube with node statistics, for tuning (not used by main.ts). */
export function solveCubeStats(
  facelets: string,
  budget: number = PER_CUBE_NODES,
): { moves: number[] | null; perAxis: number[] } & SolveStats {
  const cube = fromFacelets(facelets);
  if (cube === null) {
    return { moves: null, perAxis: [], nodes: 0, nodes1: 0, nodes2: 0, g1Leaves: 0, p2Attempts: 0 };
  }
  const perAxis = Math.floor(budget / 3);
  const stats: SolveStats = { nodes: 0, nodes1: 0, nodes2: 0, g1Leaves: 0, p2Attempts: 0 };
  const lens: number[] = [];
  let best: number[] | null = null;
  for (let rot = 0; rot < 3; rot++) {
    const rcube = fromFacelets(rotateFacelets(facelets, rot));
    if (rcube === null) continue;
    const { moves, stats: st } = runSolve(rcube, perAxis);
    stats.nodes += st.nodes;
    stats.nodes1 += st.nodes1;
    stats.nodes2 += st.nodes2;
    stats.g1Leaves += st.g1Leaves;
    stats.p2Attempts += st.p2Attempts;
    if (moves === null) continue;
    const back = unrotateMoves(moves, rot);
    const check = cloneCubie(cube);
    applyMoves(check, back);
    if (!isSolved(check)) continue;
    lens.push(back.length);
    if (best === null || back.length < best.length) best = back;
  }
  return { moves: best, perAxis: lens, ...stats };
}
