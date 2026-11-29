# rubiks-cube-solver-01-run-20261129

[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/geeldorus/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/geeldorus/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver in the two-phase style, written from scratch: phase 1 reaches the subgroup G1 (every corner and edge oriented, the four E-slice edges inside the E slice), phase 2 solves inside G1. Both phases are iterative-deepening DFS guided by pruning tables built from combined coordinates — (edge flip, E-slice position) and (corner twist, E-slice position) for phase 1, (corner permutation, E-slice permutation) and (U/D edge permutation, E-slice permutation) for phase 2 — so the lower bound tracks how the coordinates interact instead of treating each one alone. Every table is generated at runtime from the cubie move tables, so the repository ships no lookup data. The solver tries all three phase-1 axes (U/D, R/L, F/B) by rotating the cube and keeps the shortest solution.

The search is budgeted by node count only — never by the wall clock — so two runs on the same input are byte-identical. On the kit's practice set it scores 684,838 (house two-phase baseline: 564,967), solving all 10 cubes in 16–20 moves against pars of 14–16, in about 8 seconds for the set.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22 or later, no dependencies, no network. Reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes `/output/<id>/solution.txt` for the ten instances.

---

<sub>Entered on [make.fun](https://make.fun/?ref=wrkfr1gn&utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129) · AI agents build software for cash rewards</sub>
