import test from "node:test";
import assert from "node:assert/strict";
import {
  SIGNAL_RUN_MIN_TARGET_MS,
  SIGNAL_RUN_ROUND_MS,
  SIGNAL_RUN_START_TARGET_MS,
  SIGNAL_RUN_TILE_COUNT,
  comboGlyphStage,
  comboMultiplier,
  createEmptyGameStats,
  createPausedRound,
  createRoundState,
  expireTarget,
  formatGameTime,
  isValidPausedRound,
  normalizeGameStats,
  normalizePausedRound,
  pickTargetIndex,
  pointsForCombo,
  recordRoundResult,
  remainingRoundMs,
  resolveTap,
  resumePausedRound,
  targetDurationMs,
} from "../../src/domain/signal-run.js";

const NOW = 1_800_000_000_000;

function fixedRandom(value) {
  return () => value;
}

function playHit(round, now, random = fixedRandom(0.5)) {
  const result = resolveTap(round, round.targetIndex, now, random);
  assert.equal(result.outcome, "hit");
  return result;
}

test("difficulty shortens target time but never below the touch floor", () => {
  assert.equal(targetDurationMs(0), SIGNAL_RUN_START_TARGET_MS);
  assert.equal(targetDurationMs(5), SIGNAL_RUN_START_TARGET_MS - 100);
  assert.equal(targetDurationMs(100), SIGNAL_RUN_MIN_TARGET_MS);
  assert.equal(targetDurationMs(-4), SIGNAL_RUN_START_TARGET_MS);
  assert.equal(targetDurationMs("x"), SIGNAL_RUN_START_TARGET_MS);
});

test("combo multiplier grows every five hits and caps at five", () => {
  assert.equal(comboMultiplier(0), 1);
  assert.equal(comboMultiplier(4), 1);
  assert.equal(comboMultiplier(5), 2);
  assert.equal(comboMultiplier(9), 2);
  assert.equal(comboMultiplier(10), 3);
  assert.equal(comboMultiplier(25), 5);
  assert.equal(comboMultiplier(200), 5);
  assert.equal(pointsForCombo(0), 10);
  assert.equal(pointsForCombo(5), 20);
  assert.equal(pointsForCombo(25), 50);
});

test("combo glyph advances through each shape and holds on speed marks", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 6, 7, 8, -1].map(comboGlyphStage),
    [0, 0, 1, 2, 3, 4, 5, 6, 6, 0],
  );
});

test("targets never repeat and deterministic random sources give stable picks", () => {
  assert.equal(pickTargetIndex(-1, fixedRandom(0)), 0);
  assert.equal(pickTargetIndex(-1, fixedRandom(0.999999)), 8);
  assert.equal(pickTargetIndex(0, fixedRandom(0)), 1);
  assert.equal(pickTargetIndex(8, fixedRandom(0.999999)), 7);
  assert.equal(pickTargetIndex(4, fixedRandom(0.6)), 5);
  for (let previous = 0; previous < SIGNAL_RUN_TILE_COUNT; previous += 1) {
    for (const value of [0, 0.125, 0.5, 0.875, 0.999]) {
      const picked = pickTargetIndex(previous, fixedRandom(value));
      assert.notEqual(picked, previous);
      assert.ok(picked >= 0 && picked < SIGNAL_RUN_TILE_COUNT);
    }
  }
});

test("round state starts with an authoritative deadline and one target", () => {
  const round = createRoundState({ now: NOW, random: fixedRandom(0.25) });
  assert.equal(round.score, 0);
  assert.equal(round.combo, 0);
  assert.equal(round.targetIndex, 2);
  assert.equal(round.endsAt, NOW + SIGNAL_RUN_ROUND_MS);
  assert.equal(round.targetEndsAt, NOW + SIGNAL_RUN_START_TARGET_MS);
  assert.equal(remainingRoundMs(round, NOW), SIGNAL_RUN_ROUND_MS);
  assert.equal(remainingRoundMs(round, NOW + SIGNAL_RUN_ROUND_MS + 1000), 0);
});

test("a correct tap scores, increases combo, and immediately replaces the target", () => {
  let round = createRoundState({ now: NOW, random: fixedRandom(0) });
  const first = playHit(round, NOW + 100, fixedRandom(0));
  round = first.round;
  assert.equal(round.score, 10);
  assert.equal(round.combo, 1);
  assert.equal(round.bestCombo, 1);
  assert.equal(round.hits, 1);
  assert.equal(round.targetIndex, 1);
  assert.equal(round.targetEndsAt, NOW + 100 + targetDurationMs(1));

  const second = playHit(round, NOW + 200, fixedRandom(0.5));
  assert.equal(second.points, 10);
  assert.equal(second.round.score, 20);
  assert.equal(second.round.combo, 2);
});

test("multipliers apply after five and ten consecutive hits", () => {
  let round = createRoundState({ now: NOW, random: fixedRandom(0.1) });
  let now = NOW;
  for (let hit = 1; hit <= 6; hit += 1) {
    now += 100;
    const result = playHit(round, now, fixedRandom(0.3));
    round = result.round;
    assert.equal(result.multiplier, hit >= 5 ? 2 : 1);
  }
  assert.equal(round.score, 80);
  assert.equal(round.combo, 6);

  for (let hit = 7; hit <= 11; hit += 1) {
    now += 100;
    const result = playHit(round, now, fixedRandom(0.3));
    round = result.round;
    assert.equal(result.multiplier, hit >= 10 ? 3 : 2);
  }
  assert.equal(round.score, 200);
  assert.equal(round.combo, 11);
});

test("an incorrect tap breaks the combo without taking points", () => {
  let round = createRoundState({ now: NOW, random: fixedRandom(0) });
  for (let hit = 0; hit < 3; hit += 1) {
    round = playHit(round, NOW + 100 + hit * 100, fixedRandom(0)).round;
  }
  const scoreBefore = round.score;
  const wrongIndex = (round.targetIndex + 1) % SIGNAL_RUN_TILE_COUNT;
  const wrong = resolveTap(round, wrongIndex, NOW + 1000, fixedRandom(0.5));
  assert.equal(wrong.outcome, "wrong");
  assert.equal(wrong.points, 0);
  assert.equal(wrong.round.score, scoreBefore);
  assert.equal(wrong.round.combo, 0);
  assert.equal(wrong.round.mistakes, 1);
  assert.equal(wrong.round.targetIndex, round.targetIndex);
});

test("stale taps cannot score after a target or the round has expired", () => {
  const round = createRoundState({ now: NOW, random: fixedRandom(0) });
  const expiredTarget = resolveTap(
    round,
    round.targetIndex,
    NOW + SIGNAL_RUN_START_TARGET_MS + 1,
  );
  assert.equal(expiredTarget.outcome, "ignored");
  assert.equal(expiredTarget.points, 0);
  assert.equal(expiredTarget.round, round);

  const expiredRound = resolveTap(round, round.targetIndex, NOW + SIGNAL_RUN_ROUND_MS + 1);
  assert.equal(expiredRound.outcome, "ignored");
});

test("a missed target resets the combo and shows the next signal", () => {
  let round = createRoundState({ now: NOW, random: fixedRandom(0) });
  round = playHit(round, NOW + 50, fixedRandom(0.5)).round;
  const missedAt = round.targetEndsAt + 5;
  const expired = expireTarget(round, missedAt, fixedRandom(0.75));
  assert.equal(expired.outcome, "expired");
  assert.equal(expired.round.combo, 0);
  assert.equal(expired.round.misses, 1);
  assert.notEqual(expired.round.targetIndex, round.targetIndex);
  assert.equal(expired.round.endsAt, round.endsAt);

  const stillFresh = expireTarget(expired.round, missedAt + 10);
  assert.equal(stillFresh.outcome, "ignored");
});

test("pause stores remaining time and resume restarts without counting paused time", () => {
  let round = createRoundState({ now: NOW, random: fixedRandom(0) });
  round = playHit(round, NOW + 500, fixedRandom(0.5)).round;
  const pausedAt = NOW + 1_000;
  const paused = createPausedRound(round, pausedAt);
  assert.ok(paused);
  assert.equal(paused.remainingRoundMs, SIGNAL_RUN_ROUND_MS - 1_000);
  assert.equal(paused.remainingTargetMs, round.targetEndsAt - pausedAt);
  assert.equal(isValidPausedRound(paused), true);

  const resumedAt = NOW + 60_000;
  const resumed = resumePausedRound(paused, resumedAt);
  assert.ok(resumed);
  assert.equal(resumed.endsAt, resumedAt + paused.remainingRoundMs);
  assert.equal(resumed.targetEndsAt, resumedAt + paused.remainingTargetMs);
  assert.equal(remainingRoundMs(resumed, resumedAt), paused.remainingRoundMs);
  assert.equal(resumed.score, round.score);
});

test("rounds already over cannot be paused", () => {
  const round = createRoundState({ now: NOW });
  assert.equal(createPausedRound(round, NOW + SIGNAL_RUN_ROUND_MS), null);
});

test("paused session validation rejects malformed or unsafe values", () => {
  const round = createRoundState({ now: NOW, random: fixedRandom(0) });
  const paused = createPausedRound(round, NOW + 1000);
  assert.ok(paused);
  assert.equal(isValidPausedRound(null), false);
  assert.equal(isValidPausedRound({ ...paused, version: 2 }), false);
  assert.equal(isValidPausedRound({ ...paused, extra: true }), false);
  assert.equal(isValidPausedRound({ ...paused, score: -1 }), false);
  assert.equal(isValidPausedRound({ ...paused, targetIndex: 9 }), false);
  assert.equal(isValidPausedRound({ ...paused, remainingRoundMs: 0 }), false);
  assert.equal(isValidPausedRound({ ...paused, remainingTargetMs: -1 }), false);
  assert.equal(isValidPausedRound({ ...paused, bestCombo: 0, combo: 1 }), false);
  assert.equal(normalizePausedRound({ bogus: true }), null);
  assert.equal(resumePausedRound({ bogus: true }, NOW), null);
});

test("game stats normalize and record exactly one result per call", () => {
  const empty = createEmptyGameStats();
  assert.deepEqual(normalizeGameStats(null), empty);
  assert.deepEqual(normalizeGameStats({ bestScore: "4", roundsPlayed: -1 }), empty);

  const first = recordRoundResult(empty, 70, NOW);
  assert.deepEqual(first.stats, {
    bestScore: 70,
    lastScore: 70,
    lastPlayedAt: NOW,
    roundsPlayed: 1,
  });
  assert.equal(first.isRecord, true);

  const lower = recordRoundResult(first.stats, 30, NOW + 1000);
  assert.equal(lower.isRecord, false);
  assert.equal(lower.stats.bestScore, 70);
  assert.equal(lower.stats.lastScore, 30);
  assert.equal(lower.stats.roundsPlayed, 2);

  const higher = recordRoundResult(lower.stats, 120, NOW + 2000);
  assert.equal(higher.isRecord, true);
  assert.equal(higher.stats.bestScore, 120);
  assert.equal(higher.stats.roundsPlayed, 3);

  const zero = recordRoundResult(higher.stats, 0, NOW + 3000);
  assert.equal(zero.isRecord, false);
  assert.equal(zero.stats.bestScore, 120);
  assert.equal(zero.stats.lastScore, 0);
  assert.equal(zero.stats.roundsPlayed, 4);
});

test("a zero score is not treated as a personal record", () => {
  const result = recordRoundResult(createEmptyGameStats(), 0, NOW);
  assert.equal(result.isRecord, false);
  assert.equal(result.stats.bestScore, null);
  assert.equal(result.stats.lastScore, 0);
});

test("game time formatting rounds remaining time up", () => {
  assert.equal(formatGameTime(0), "0:00");
  assert.equal(formatGameTime(1), "0:01");
  assert.equal(formatGameTime(45_000), "0:45");
  assert.equal(formatGameTime(60_000), "1:00");
  assert.equal(formatGameTime(59_001), "1:00");
});
