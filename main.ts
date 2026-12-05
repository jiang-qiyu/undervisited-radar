// Undervisited Radar — rank the next Roblox breakout.
//
// Reads one snapshot of game records and writes a ranked shortlist (at most
// 10 ids) of the games under 25,000 total visits most likely to pass 100,000
// visits within the following 30 days.
//
// I/O (per the kit's RULES.txt, which replaces the brief's stdin/stdout):
//   - Grader mode: the run is handed one case at /input/<id>.in; the answer
//     goes to /output/<id>.out. This program scans /input for the single
//     *.in file, so it needs no case id on the command line.
//   - Explicit mode: `node main.ts <input> <output>` reads that file and
//     writes that file (handy for local checks and for the kit's checker).
//   - Fallback: with no /input file and data on stdin, it reads the snapshot
//     from stdin and writes {"ranked": [...]} to stdout (the brief's mode).
//
// The answer is JSON {"ranked": [...]}: at most 10 ids, each once, each an
// eligible game (visits < 25,000) of this snapshot. An empty list is a valid
// answer and is the right one when nothing looks like a breakout.
//
// Determinism: no randomness, no clock, no network, no floats that depend on
// iteration order. Ties break by id ascending. Two runs on the same input
// write byte-identical output.
//
// ---------------------------------------------------------------------------
// How it ranks (see README.md for the full reasoning and the numbers)
// ---------------------------------------------------------------------------
// For each eligible game:
//   1. Work only with ACTIVE days (daily_visits > 0). Leading zeros are days
//      before release, not zero-traffic days: counting them makes a launch
//      ramp look like sustained growth.
//   2. Drop lone spike days (a day >= 2.5x the median of the other active
//      days). A one-day spike fades within days; it must not set the level
//      or the trend.
//   3. Level L = median of the last 3 surviving active days (robust to
//      day-to-day noise and to any spike that slipped through).
//   4. Trend: log-linear slope of daily visits over the surviving active
//      days. How much of the slope is assumed to persist grows with the
//      active days behind it: a slope over 14 days is proven sustained
//      growth (persists at 0.85); over 5 days it is a hint (persists at
//      0.60). A short history's steep slope is often a launch ramp or a
//      fading surge, not growth that lasts 30 days — the old single
//      persistence let 7-day-old games with steep slopes clear the gate
//      while proven 13-day growers sat just below it. For younger games
//      (< 5 active days) the slope is unmeasured noise, so a prior growth
//      rate (YOUNG_PRIOR) is used instead, scaled by quality and scaled
//      down by how few days back it (a 2-day-old game gets 70% of the
//      prior). Their level is also capped (YOUNG_LEVEL_CAP): a 2-4-day-old
//      game has only launch days in its window, so a daily level in the
//      thousands is launch inflation, not a sustainable rate — uncapped,
//      one such game clears the gate on a dead week all by itself.
//   5. Quality q from the favorites share and the session length, measured
//      against the population medians of this snapshot's eligible games.
//      Staying power shows, noisily, in these two fields; q scales the
//      growth rate, never the level, and is clamped so it can neither crown
//      nor bury a game on its own.
//   6. Week drift: the platform's own drift (big established games, last 3
//      days vs first 3) scales growth. Viral weeks drift up and grow faster;
//      quiet and no-breakout weeks drift down. This is what lets the gate
//      stay shut on a dead week.
//   7. Project 30 days: each day's visits grow at the (decaying) growth
//      rate from level L; projected total = visits + that 30-day sum.
// Rank by score descending; keep picks with score >= GATE (at most 10).
// The gate is the whole game on a no-breakout week: nothing clearing it
// means an empty list, which is the only answer that scores there. A high
// gate also stops the list diluting itself on quiet weeks, where only 2-4
// games break out and every extra pick shrinks the score.
//
// Tunable parameters — all in one place, all round numbers. They were fitted
// on the kit's 12 practice snapshots (see tests/eval.py) and checked to sit
// on a plateau, not a knife edge: neighbouring values score the same.
// ---------------------------------------------------------------------------

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// --- tunable parameters (see README.md for what each one does) ---
const MAX_SLOPE = 0.25; // fastest daily log-growth the model will believe
const DECAY = 0.97; // growth rate multiplies by this each projected day
const W_FAV = 8.0; // quality weight: favorites share vs population median
const W_SESS = 0.04; // quality weight: session minutes vs population median
const YOUNG_PRIOR = 0.06; // assumed daily growth for games with <5 active days
const YOUNG_LEVEL_CAP = 1500; // young games' launch days inflate the level: never believe a daily level above this for a game with <5 active days
const MIN_ACTIVE_FOR_SLOPE = 5; // active days needed before trusting a slope
const SPIKE_RATIO = 2.5; // a day >= this x the active median is a spike
const GATE = 1.1; // projected total / 100,000 a pick must clear
const MAX_PICKS = 10;
const ELIGIBLE_VISITS = 25000;
const BREAKOUT_VISITS = 100000;
const HORIZON_DAYS = 30;

interface Game {
  id: string;
  visits: number;
  favorites: number;
  avg_session_min: number;
  daily_visits: number[];
}

interface Scored {
  id: string;
  score: number;
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 === 1 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Active days as (day index, visits) pairs, with lone spike days dropped. */
function activeDays(daily: number[]): Array<[number, number]> {
  const active: Array<[number, number]> = [];
  for (let i = 0; i < daily.length; i++) {
    const v = daily[i];
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) active.push([i, v]);
  }
  if (active.length < 4) return active;
  const vals = active.map(([, v]) => v).sort((a, b) => a - b);
  const med = vals[vals.length >> 1];
  if (med <= 0) return active;
  const kept = active.filter(([, v]) => v < SPIKE_RATIO * med);
  return kept.length > 0 ? kept : active;
}

/** Log-linear slope per day over (index, value) pairs; 0 when unmeasurable. */
function logSlope(days: Array<[number, number]>): number {
  const n = days.length;
  if (n < 2) return 0;
  let sx = 0;
  let sy = 0;
  for (const [x, v] of days) {
    sx += x;
    sy += Math.log(Math.max(v, 1));
  }
  const mx = sx / n;
  const my = sy / n;
  let num = 0;
  let den = 0;
  for (const [x, v] of days) {
    const dx = x - mx;
    num += dx * (Math.log(Math.max(v, 1)) - my);
    den += dx * dx;
  }
  return den === 0 ? 0 : num / den;
}

/** Rank the snapshot's eligible games; returns the pick list (possibly []). */
export function rankGames(games: Game[]): string[] {
  const eligible: Game[] = [];
  for (const g of games) {
    if (
      g !== null &&
      typeof g === 'object' &&
      typeof g.id === 'string' &&
      typeof g.visits === 'number' &&
      Number.isFinite(g.visits) &&
      g.visits < ELIGIBLE_VISITS &&
      Array.isArray(g.daily_visits)
    ) {
      eligible.push(g);
    }
  }
  if (eligible.length === 0) return [];

  // Population medians (eligible games only) that quality is measured against.
  const favRatios = eligible
    .filter((g) => g.visits > 0 && Number.isFinite(g.favorites))
    .map((g) => Math.min(Math.max(g.favorites / g.visits, 0), 1));
  const sessions = eligible
    .filter((g) => Number.isFinite(g.avg_session_min))
    .map((g) => g.avg_session_min);
  const medFav = median(favRatios);
  const medSess = median(sessions);

  // Week drift from the big established games (all games, not just eligible):
  // last-3-days total vs first-3-days total. Viral weeks drift up, quiet
  // and dead weeks drift down. Falls back to 1 when there is nothing to read.
  let drift = 1;
  {
    let first = 0;
    let last = 0;
    for (const g of games) {
      if (!Array.isArray(g.daily_visits) || g.visits < ELIGIBLE_VISITS) continue;
      const d = g.daily_visits;
      if (d.length < 3) continue;
      for (let i = 0; i < 3; i++) first += d[i] || 0;
      for (let i = d.length - 3; i < d.length; i++) last += d[i] || 0;
    }
    if (first > 0) drift = Math.min(Math.max(last / first, 0.8), 1.3);
  }

  const scored: Scored[] = [];
  for (const g of eligible) {
    const days = activeDays(g.daily_visits);
    if (days.length === 0) continue; // no visits in the window: dead
    let level = median(days.slice(-3).map(([, v]) => v));
    if (days.length < MIN_ACTIVE_FOR_SLOPE && level > YOUNG_LEVEL_CAP) {
      // A 2-4-day-old game has only launch days in its window, so a huge
      // daily level is launch inflation, not a sustainable rate: cap it.
      level = YOUNG_LEVEL_CAP;
    }

    const fav = g.visits > 0 && Number.isFinite(g.favorites)
      ? Math.min(Math.max(g.favorites / g.visits, 0), 1)
      : 0;
    const sess = Number.isFinite(g.avg_session_min) ? g.avg_session_min : medSess;
    let quality = 1 + W_FAV * (fav - medFav) + W_SESS * (sess - medSess);
    quality = Math.min(Math.max(quality, 0.6), 1.5);

    let growth: number;
    if (days.length >= MIN_ACTIVE_FOR_SLOPE) {
      const slope = Math.min(Math.max(logSlope(days), -0.1), MAX_SLOPE);
      // Persistence grows with the days behind the slope: a slope over 14
      // days is proven sustained growth and persists at 0.85; over 5 days
      // it is a hint and persists at 0.60. A short history's steep slope is
      // often a launch ramp or a fading surge, not growth that lasts 30 days.
      const persist = Math.min(Math.max(0.45 + 0.03 * days.length, 0.45), 0.85);
      growth = Math.max(slope, 0) * persist * quality * drift;
    } else {
      // New launch: the slope over 2-4 days is launch noise, not a trend.
      // The prior is scaled down by how few days back it: a 2-day-old
      // game's launch level is the least proven, so it gets 70% of the
      // prior; a 4-day-old game gets 90%.
      growth = YOUNG_PRIOR * quality * drift * (0.5 + 0.5 * days.length / MIN_ACTIVE_FOR_SLOPE);
    }

    // Project 30 days from the level, growth decaying each day.
    let total = 0;
    let today = level;
    let rate = growth;
    for (let t = 0; t < HORIZON_DAYS; t++) {
      today = today * (1 + rate);
      total += today;
      rate *= DECAY;
    }
    const projected = g.visits + total;
    scored.push({ id: g.id, score: projected / BREAKOUT_VISITS });
  }

  // Rank: highest projected score first; id ascending breaks ties so the
  // output is byte-identical across runs.
  scored.sort((a, b) => (b.score - a.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const picks: string[] = [];
  for (const s of scored) {
    if (s.score < GATE) break;
    picks.push(s.id);
    if (picks.length >= MAX_PICKS) break;
  }
  return picks;
}

function parseSnapshot(text: string): Game[] {
  const snap = JSON.parse(text);
  if (snap === null || typeof snap !== 'object' || !Array.isArray(snap.games)) {
    throw new Error('snapshot has no games list');
  }
  return snap.games as Game[];
}

function main(): void {
  const [inArg, outArg] = process.argv.slice(2);
  let inputPath: string | null = null;
  let outputPath: string | null = null;
  let text: string | null = null;

  if (inArg !== undefined) {
    // Explicit mode: node main.ts <input> <output?> (output defaults to stdout).
    inputPath = inArg;
    outputPath = outArg ?? null;
    text = readFileSync(inputPath, 'utf8');
  } else {
    // Grader mode: one *.in file under the input dir, answer to the output
    // dir. In the server sandbox those are /input and /output; under the
    // kit's --driver process they arrive as MAKEFUN_INPUT_DIR and
    // MAKEFUN_OUTPUT_DIR, so read the env vars first.
    const inputDir = process.env.MAKEFUN_INPUT_DIR ?? '/input';
    const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
    let inFiles: string[] = [];
    try {
      inFiles = readdirSync(inputDir).filter((f) => f.endsWith('.in')).sort();
    } catch {
      inFiles = [];
    }
    if (inFiles.length > 0) {
      const name = inFiles[0];
      inputPath = join(inputDir, name);
      outputPath = join(outputDir, name.replace(/\.in$/, '.out'));
      text = readFileSync(inputPath, 'utf8');
    } else {
      // Fallback: snapshot on stdin, answer on stdout.
      text = readFileSync(0, 'utf8');
    }
  }

  const picks = rankGames(parseSnapshot(text));
  const out = `{"ranked":${JSON.stringify(picks)}}\n`;
  if (outputPath !== null) {
    writeFileSync(outputPath, out, 'utf8');
  } else {
    process.stdout.write(out);
  }
}

main();
