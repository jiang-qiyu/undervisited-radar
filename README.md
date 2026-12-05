# Undervisited Radar — Rank the Next Roblox Breakout

Preliminary version (not final). A Node.js 22 program that reads one snapshot
of Roblox game records and writes a ranked shortlist of the games under
25,000 total visits most likely to pass 100,000 visits within 30 days.

## Run it

```sh
# Grader mode (what the server does): one case at /input/<id>.in
node main.ts            # reads /input/<id>.in, writes /output/<id>.out
# (under the kit's --driver process the same paths arrive as
#  MAKEFUN_INPUT_DIR / MAKEFUN_OUTPUT_DIR; main.ts reads those first)

# Explicit files (local checks):
node main.ts <input.json> [output.json]

# Snapshot on stdin, answer on stdout (the brief's mode, fallback):
node main.ts < snapshot.json
```

No dependencies, no network, no randomness, no clock. Node 22 runs `main.ts`
as it is (erasable TypeScript); Node 24 works the same. Each case takes
~0.3–0.5 s including interpreter start (cap is 2 s).

## How it ranks

Score per eligible game = projected 30-day total visits / 100,000. Rank
highest first; keep picks scoring ≥ 1.1, at most 10; empty list when nothing
clears the gate.

1. **Active days only.** `daily_visits > 0`. Leading zeros are days before
   release, not zero traffic — counting them makes a launch ramp look like
   sustained growth.
2. **Drop lone spikes.** A day ≥ 2.5× the median of the other active days is
   removed before the level or the trend is computed. One huge day that fades
   is the trap the task warns about.
3. **Level** = median of the last 3 surviving active days.
4. **Trend** = log-linear slope over the surviving active days (clipped to
   ±0.25/day, damped: only 70% is assumed to persist, decaying 3% a day).
   Games with fewer than 5 active days get no measured slope — 2–4 days of
   launch is noise, not a trend — and use a prior growth rate of 6%/day
   instead, scaled by quality. New launches are lottery tickets; the
   snapshot cannot show their latent growth, and the practice data says a
   3-day-old game at ~1,000/day breaks out only about 1 time in 5.
5. **Quality** scales the growth rate (never the level): favorites share and
   session length vs the population medians of this snapshot's eligible
   games, clamped to 0.6–1.5. Staying power shows, noisily, in these fields.
6. **Week drift** scales growth: big established games' last-3-days vs
   first-3-days total. Viral weeks drift up and grow faster; quiet and
   no-breakout weeks drift down. This is what keeps the gate shut on a dead
   week.
7. **Project 30 days** from the level at the decaying growth rate;
   projected total = current visits + that sum.

The gate is the whole game on a no-breakout week (only an empty list scores
there) and it stops the list diluting itself on quiet weeks, where only 2–4
games break out and every extra pick shrinks the score. Parameters live in
one block at the top of `main.ts`; they were fitted on the kit's 12 practice
snapshots and sit on a plateau, not a knife edge (see `tests/eval.py`).

## Validation (all measured, none guessed)

Official `grade-local --driver process` on the kit's 13 dev examples:
**68/100 points, 9/13 cases passed**, L1 regrade reproduced byte for byte
(deterministic). Per-case scores: ex1 1.000, p01 0.613, p02 0.000, p03 0.765,
p04 0.339, p05 0.559, p06 0.398, p07 0.523, p08 0.797, p09 0.794, p10 1.000,
p11 1.000, p12 0.000 (bar 0.4, 1.0 for ex1). See `tests/kit-results.md`.

Synthetic snapshots (`python3 tests/synthetic_test.py`): steady-grower,
spike-then-fade, fading launch, new launch with traction, dead week — all 5
pass: correct top pick each time, empty list on the dead week, every run
deterministic and < 0.8 s, outputs always valid (≤ 10 picks, eligible ids
only, no repeats).

Known misses (see STATUS.md): p02 (both breakouts missed — a 4-day launch
and a steady grower crowded out by young high-level faders), p04 (0.339),
p06 (0.398, misses the 0.4 bar by 0.002), p12 (a dead week where one young
game at ~2,700/day clears the gate).

## Files

- `main.ts` — the whole program, one file, no imports beyond `node:fs`/`node:path`.
- `tests/eval.py` — the Python model used to fit parameters + the checker
  score, run over the 12 practice snapshots.
- `tests/analyze.py` — exploratory feature comparison (breakouts vs the rest).
- `tests/synthetic_test.py` + `tests/synthetic/` — the five hand-made snapshots.
- `tests/run_kit_tests.sh` — runs `main.ts` on all 13 kit examples through
  the kit's own checker, plus a determinism check per case.
- `tests/kit-results.md` — the recorded results of those runs.
- `requirements.json` — the competition's requirements as served by the API
  (deliverables, checks, deadlines, payout curve).
- `rules.md` — the rules as they stand, distilled from the kit's RULES.txt.
- `STATUS.md` — status, self-test results, gaps, blockers.
- `SUBMIT_CHECKLIST.md` — exact submit steps and what is still missing.
- `BUILD_LOG.md` — append-only build record; do not edit or delete.

## Submitting

The submitted repository should ship only `main.ts`, `LICENSE` and this
README (the grader counts the whole repo toward the size tie-break; the
`tests/` directory is dev tooling, not part of the entry). See
`SUBMIT_CHECKLIST.md` for the exact steps. The build must be re-run under a
live `record` before it can be submitted — see STATUS.md.
