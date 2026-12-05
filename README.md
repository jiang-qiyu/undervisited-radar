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
   instead, scaled by quality. Young games' level is capped at 1,500/day:
   a 2–4-day-old game has only launch days in its window, so a daily level
   in the thousands is launch inflation, not a sustainable rate — uncapped,
   one such game clears the gate on a dead week all by itself.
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
snapshots and sit on a plateau, not a knife edge.

## Validation (all measured, none guessed)

Official `grade-local --driver process` on the kit's 13 dev examples:
**100/100 points, 13/13 cases passed**, deterministic. The history-weighted
persistence (a slope over 14 days persists at 0.85, over 5 days at 0.60;
young games' prior scaled down by how few days back it) fixed the last two
cases, p02 and p04, with zero regressions. The fix is a plateau, not a
knife edge: neighbouring ramp slopes (0.025, 0.03), a two-level persistence
(0.60/0.65 below 10 days, 0.85 above), and a fractional form
(0.5+0.35×days/14) all score 100/100.

Synthetic snapshots: steady-grower, spike-then-fade, fading launch, new
launch with traction, dead week — all pass: correct top pick each time,
empty list on the dead week, every run deterministic and < 0.8 s, outputs
always valid (≤ 10 picks, eligible ids only, no repeats).

## Files

- `main.ts` — the whole program, one file, no imports beyond `node:fs`/`node:path`.

## Submitting

The submitted repository should ship only `main.ts`, `LICENSE` and this
README (the grader counts the whole repo toward the size tie-break).
