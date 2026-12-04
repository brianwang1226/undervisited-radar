# Undervisited Radar: Rank the Next Roblox Breakout

[![make.fun](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![rank](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/brianwang1226/undervisited-radar/rank.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)
[![reward](https://make.fun/badge/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4/brianwang1226/undervisited-radar/reward.svg)](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4)

Entry for [make.fun's Undervisited Radar: Rank the Next Roblox Breakout](https://make.fun/bounty/u-janzen-madsen-2-undervisited-radar-rank-the-next-3384a9d4) ($500, top 15 paid).

`main.ts` (Node 22, standard library only) reads one Roblox snapshot per
`<id>.in` file from `MAKEFUN_INPUT_DIR` (default `/input`) and writes one
ranked shortlist `{"ranked": [...]}` per `<id>.out` file to `MAKEFUN_OUTPUT_DIR`
(default `/output`). It names at most 10 games with under 25,000 total visits
that it expects to pass 100,000 visits within the next 30 days, likeliest
first. Deterministic, no network, no clock, no randomness; ~25 ms per snapshot
against the 2-second cap.

## How it decides

1. **Eligibility is absolute**: only games under 25,000 visits may be named.
   One ineligible id fails the whole case.
2. **Spike removal.** A day over 3x the median of the previous 5 nonzero days
   is a spike, not growth. The spike day and its decay tail (later days still
   over 2x the pre-spike baseline) are dropped before any level or slope is
   measured. A smooth grower never jumps 3x in a day, so real growth survives
   and a fading spike cannot pose as a plateau.
3. **Sustained level and growth.** Level = median of the last 3 surviving
   days; growth = least-squares slope of log(daily + 1) over the surviving
   nonzero days, floored at -0.03 and capped at +0.22/day. The 30-day
   projection grows at that rate for 12 more days, then holds flat.
4. **Two tiers, ranked by predicted 30-day total**: Tier A, predicted total
   ≥ 95,000; Tier B, slope ≥ 0.09/day and predicted total ≥ 70,000 (a steady
   grower whose level is still low — the #2 breakout of a normal week lives
   here, while the look-alikes of a dead week have slopes of 0.06–0.08).
5. **List length tracks the estimated number of breakouts**: the top
   min(10, candidates) picks, nothing else. Extra picks past the true number
   of breakouts dilute the score; when no candidate clears either tier the
   answer is the empty list — the only answer that scores on a week where
   nothing breaks out.
6. **Games with fewer than 5 nonzero days are never picked.** A 1–4 day launch
   is a lottery ticket: its 2-day shape is nearly identical whether it breaks
   out or not, and adding such picks cost points in calibration.
7. **Favorites share and session length are not used.** Their signal is too
   weak/noisy: a quality nudge on the growth rate lowered the dev score in
   calibration. Names, creators, ids and dates carry no signal and are ignored.

## Verification (kit's own grader, local)

`grade-local --kit . --bot <repo> --driver process --worktree` on the kit's
13 public examples: **score 100, 13/13 tests passed** (valid, L1 reproduced).

| case | kind | breakouts | picks | correct | score | bar |
|------|------|-----------|-------|---------|-------|-----|
| ex1 | brief example | 1 | 1 | 1 | 1.000 | 1.0 |
| p01 | quiet | 2 | 2 | 1 | 0.613 | 0.4 |
| p02 | quiet | 2 | 1 | 1 | 0.613 | 0.4 |
| p03 | quiet | 3 | 3 | 2 | 0.765 | 0.4 |
| p04 | normal | 5 | 3 | 2 | 0.553 | 0.4 |
| p05 | normal | 4 | 7 | 2 | 0.448 | 0.4 |
| p06 | normal | 7 | 3 | 2 | 0.448 | 0.4 |
| p07 | viral | 15 | 10 | 7 | 0.546 | 0.4 |
| p08 | viral | 14 | 10 | 7 | 0.631 | 0.4 |
| p09 | viral | 16 | 10 | 6 | 0.658 | 0.4 |
| p10 | nothing broke out | 0 | 0 | — | 1.000 | 0.4 |
| p11 | nothing broke out | 0 | 0 | — | 1.000 | 0.4 |
| p12 | nothing broke out | 0 | 0 | — | 1.000 | 0.4 |

Mean score 0.714. Two runs produce byte-identical outputs. The parameters sit
in the middle of a wide plateau (gcap 0.18–0.26, bar 95k–100k, tier-B slope
0.09–0.10 all still give 100/100), so the result is not a knife-edge fit.
Known limits: a few games are flat at the snapshot and only start rising
later — nothing in the snapshot shows that, and no program can catch them;
and the weakest passes (p05, p06 at 0.448) would miss a 0.6 bar on the hidden
set, which also uses 0.2/0.4/0.6 bars.
