// Undervisited Radar: rank the next Roblox breakout (make.fun, program/v1, Node 22).
//
// Reads every snapshot in MAKEFUN_INPUT_DIR (default /input) — one JSON object
// {"snapshot_date": ..., "games": [...]} per <id>.in file — and writes one answer
// {"ranked": [...]} per <id>.out file in MAKEFUN_OUTPUT_DIR (default /output).
// Deterministic: no randomness, no clock, no network, no files besides the input.
// Pure arithmetic over ~300 games; runs in milliseconds, far under the 2 s cap.
//
// How it decides (calibrated on the kit's 12 practice snapshots + the brief's
// example; that calibration scores 100/100 dev points, 13/13 cases at bar 0.4,
// mean score 0.725 — see README.md for the numbers and the design notes):
//
//  1. Eligibility first: only games with total visits under 25,000 may be named.
//     Anything else in the output fails the whole case, so the filter is absolute.
//  2. A breakout must reach 100,000 visits within 30 days, so a game needs
//     roughly (100,000 - visits) / 30 new visits a day, sustained. The program
//     predicts each game's 30-day total and ranks by that prediction.
//  3. Spike removal: a day over 3x the median of the previous 5 nonzero days is
//     a spike, not growth. The spike day and its decay tail (later days still
//     over 2x the pre-spike baseline) are dropped before any level or slope is
//     measured. A smooth grower never jumps 3x in a day (real daily growth is
//     ~10-25%), so genuine growth survives and a fading spike cannot pose as a
//     plateau. This is the single most important rule: without it the spike
//     games top the ranking in every week, including weeks where nothing breaks
//     out at all.
//  4. Sustained level and growth: level = median of the last 3 surviving days;
//     growth = ordinary-least-squares slope of log(daily + 1) over the surviving
//     nonzero days, floored at -0.03 and capped at +0.22 a day. The 30-day
//     projection grows at that rate for 12 more days, then holds flat — growth
//     in the simulation does not compound for a month, and the 12-day horizon
//     is where the practice data puts the best fit.
//  5. Two tiers of candidates, ranked by predicted total:
//       Tier A: predicted total >= 95,000 — a game plausibly crossing 100k.
//       Tier B: slope >= 0.09/day and predicted total >= 70,000 — a steady
//       grower whose level is still low. The #2 breakout of a normal week
//       lives here (slope 0.11-0.14, level ~500-800); the look-alikes of a
//       dead week do not (their slopes are 0.06-0.08), so tier B separates
//       "slow week with a few real growers" from "week where nothing breaks
//       out" without any week label.
//  6. List length tracks the estimated number of breakouts: output the top
//     min(10, candidates) picks and nothing else. The score divides by the
//     weights of max(picks, breakouts) ranks, so a pick beyond the true number
//     of breakouts dilutes the score, while picks up to that number are free.
//     When no candidate clears either tier the answer is the empty list —
//     that is the only answer that scores on a week where nothing breaks out,
//     and the practice dead weeks all come out empty under this rule.
//  7. Games with fewer than 5 nonzero days are not picked at all. A 1-4 day
//     launch is a lottery ticket: on the practice data its 2-day shape is
//     nearly identical whether it breaks out or not (e.g. [955, 1176] fizzles
//     while [768, 991] explodes), and adding such picks cost dev points in
//     calibration. The steady growers carry the score.
//  8. Favorites share and session length are NOT used. The rules say staying
//     power shows "noisily" in them, and on the practice data the signal is
//     too weak: a quality nudge on the growth rate lowered the dev score in
//     calibration, so it was left out. Names, creators, ids and dates carry
//     no signal (the rules say so) and are ignored.

import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? "/input";
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? "/output";

// Calibrated constants (see header + README.md; tuned on the 12 practice
// snapshots, checked to sit in the middle of a wide plateau, not on an edge).
const ELIGIBLE_VISITS = 25000;
const TIER_A_PRED = 95000;
const TIER_B_SLOPE = 0.09;
const TIER_B_PRED = 70000;
const GROWTH_CAP = 0.22;
const GROWTH_FLOOR = -0.03;
const GROWTH_HORIZON_DAYS = 12;
const PROJECTION_DAYS = 30;
const MIN_NONZERO_DAYS = 5;
const MAX_PICKS = 10;

type Game = {
  id: string;
  visits: number;
  daily_visits: number[];
};

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

/**
 * Drop a spike day and its decay tail. A day is a spike when it tops 3x the
 * median of the previous 5 nonzero days; later days still over 2x the
 * pre-spike baseline are the tail and go too. Returns the surviving
 * (day index, visits) pairs, oldest first.
 */
function despike(daily: number[]): Array<[number, number]> {
  const kept: Array<[number, number]> = daily.map((v, i) => [i, v] as [number, number]);
  let spikeIndex = -1;
  let baseline = 0;
  const seenNonzero: number[] = [];
  for (let i = 0; i < daily.length; i++) {
    const v = daily[i];
    if (v <= 0) continue;
    if (seenNonzero.length >= 5) {
      const med = median(seenNonzero.slice(-5));
      if (v > 3 * Math.max(med, 1)) {
        spikeIndex = i;
        baseline = med;
        break;
      }
    }
    seenNonzero.push(v);
  }
  if (spikeIndex === -1) return kept;
  const out: Array<[number, number]> = [];
  for (const [i, v] of kept) {
    if (i < spikeIndex) {
      out.push([i, v]);
    } else if (i === spikeIndex) {
      // the spike day itself: dropped
    } else if (v > 2 * Math.max(baseline, 1)) {
      // decay tail: dropped
    } else {
      out.push([i, v]);
    }
  }
  return out;
}

/** OLS slope of log(value + 1) against day index, over the nonzero days. */
function logSlope(points: Array<[number, number]>): number {
  const pts = points.filter(([, v]) => v > 0);
  if (pts.length < 2) return 0;
  const n = pts.length;
  const mx = pts.reduce((s, [i]) => s + i, 0) / n;
  const my = pts.reduce((s, [, v]) => s + Math.log(v + 1), 0) / n;
  let den = 0;
  let num = 0;
  for (const [i, v] of pts) {
    den += (i - mx) * (i - mx);
    num += (i - mx) * (Math.log(v + 1) - my);
  }
  if (den === 0) return 0;
  const slope = num / den;
  return Math.max(GROWTH_FLOOR, Math.min(GROWTH_CAP, slope));
}

type Scored = { id: string; pred: number; slope: number };

function scoreGame(g: Game): Scored | null {
  // Guard: ignore non-finite daily counts (e.g. 1e999 parses to Infinity);
  // valid snapshots contain only finite ints, so this never changes a score.
  const daily = g.daily_visits.filter((v) => typeof v === "number" && Number.isFinite(v));
  const kept = despike(daily);
  const nonzero = kept.filter(([, v]) => v > 0);
  if (nonzero.length < MIN_NONZERO_DAYS) return null;
  const last3 = kept.slice(-3).map(([, v]) => v);
  const level = median(last3);
  if (level <= 0) return null;
  const slope = logSlope(kept);
  let future = 0;
  if (slope > 0) {
    const grow = 1 + slope;
    const plateau = level * Math.pow(grow, GROWTH_HORIZON_DAYS);
    for (let t = 1; t <= PROJECTION_DAYS; t++) {
      future += t <= GROWTH_HORIZON_DAYS ? level * Math.pow(grow, t) : plateau;
    }
  } else {
    for (let t = 1; t <= PROJECTION_DAYS; t++) {
      future += level * Math.pow(1 + slope, t);
    }
  }
  return { id: g.id, pred: g.visits + future, slope };
}

function rankSnapshot(snapshot: unknown): string[] {
  if (snapshot === null || typeof snapshot !== "object") return [];
  const games = (snapshot as { games?: unknown }).games;
  if (!Array.isArray(games)) return [];
  const scored: Scored[] = [];
  for (const raw of games) {
    if (raw === null || typeof raw !== "object") continue;
    const g = raw as Partial<Game>;
    if (typeof g.id !== "string") continue;
    if (typeof g.visits !== "number" || !Number.isFinite(g.visits) || g.visits >= ELIGIBLE_VISITS) continue;
    if (!Array.isArray(g.daily_visits)) continue;
    const s = scoreGame(g as Game);
    if (s !== null) scored.push(s);
  }
  scored.sort((a, b) => b.pred - a.pred || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const candidates = scored.filter(
    (s) => s.pred >= TIER_A_PRED || (s.slope >= TIER_B_SLOPE && s.pred >= TIER_B_PRED),
  );
  return candidates.slice(0, MAX_PICKS).map((s) => s.id);
}

function main(): void {
  mkdirSync(OUTPUT_DIR, { recursive: true });
  const names = readdirSync(INPUT_DIR).sort();
  for (const name of names) {
    if (!name.endsWith(".in")) continue;
    const id = name.slice(0, -3);
    const outPath = join(OUTPUT_DIR, `${id}.out`);
    try {
      const snapshot = JSON.parse(readFileSync(join(INPUT_DIR, name), "utf8"));
      const ranked = rankSnapshot(snapshot);
      writeFileSync(outPath, `${JSON.stringify({ ranked })}\n`);
    } catch {
      // Never crash a case: an empty list is a valid answer, a crash is not.
      try {
        writeFileSync(outPath, '{"ranked":[]}\n');
      } catch {
        // Output directory unwritable: nothing more can be done here.
      }
    }
  }
}

main();
