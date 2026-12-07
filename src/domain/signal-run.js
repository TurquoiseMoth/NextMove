export const SIGNAL_RUN_ROUND_MS = 45_000;
export const SIGNAL_RUN_TILE_COUNT = 9;
export const SIGNAL_RUN_BASE_POINTS = 10;
export const SIGNAL_RUN_COMBO_STEP = 5;
export const SIGNAL_RUN_MAX_MULTIPLIER = 5;
export const SIGNAL_RUN_START_TARGET_MS = 1_200;
export const SIGNAL_RUN_MIN_TARGET_MS = 850;
export const SIGNAL_RUN_DIFFICULTY_STEP_MS = 20;

const PAUSED_ROUND_FIELDS = new Set([
  "version",
  "startedAt",
  "score",
  "combo",
  "bestCombo",
  "hits",
  "misses",
  "mistakes",
  "targetIndex",
  "remainingRoundMs",
  "remainingTargetMs",
  "pausedAt",
]);

const GAME_STATS_FIELDS = new Set(["bestScore", "lastScore", "lastPlayedAt", "roundsPlayed"]);

function nonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function timestamp(value) {
  return Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

function safeRandom(random) {
  return typeof random === "function" ? random : Math.random;
}

export function targetDurationMs(hits) {
  const safeHits = nonNegativeInteger(hits) ? hits : 0;
  return Math.max(
    SIGNAL_RUN_MIN_TARGET_MS,
    SIGNAL_RUN_START_TARGET_MS - safeHits * SIGNAL_RUN_DIFFICULTY_STEP_MS,
  );
}

export function comboMultiplier(combo) {
  const safeCombo = nonNegativeInteger(combo) ? combo : 0;
  return Math.min(
    SIGNAL_RUN_MAX_MULTIPLIER,
    1 + Math.floor(safeCombo / SIGNAL_RUN_COMBO_STEP),
  );
}

export function comboIconName(combo) {
  const safeCombo = nonNegativeInteger(combo) ? combo : 0;
  if (safeCombo <= 1) return "line";
  if (safeCombo === 2) return "caret";
  if (safeCombo === 3) return "triangle";
  if (safeCombo === 4) return "square";
  if (safeCombo === 5) return "pentagon";
  if (safeCombo === 6) return "hexagon";
  return "speed";
}

export function pointsForCombo(combo) {
  return SIGNAL_RUN_BASE_POINTS * comboMultiplier(combo);
}

/**
 * Picks a tile while never repeating the previous target. Passing an invalid
 * previous index picks freely. The random source is injectable so tests can
 * guarantee the same sequence every time.
 */
export function pickTargetIndex(previousIndex, random = Math.random) {
  const validPrevious =
    Number.isInteger(previousIndex) &&
    previousIndex >= 0 &&
    previousIndex < SIGNAL_RUN_TILE_COUNT;
  const source = safeRandom(random);
  const roll = source();
  const boundedRoll = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0;
  const size = validPrevious ? SIGNAL_RUN_TILE_COUNT - 1 : SIGNAL_RUN_TILE_COUNT;
  let index = Math.floor(boundedRoll * size);
  if (validPrevious && index >= previousIndex) index += 1;
  return index;
}

export function createRoundState({ now = Date.now(), random = Math.random } = {}) {
  const startedAt = Number.isFinite(now) ? now : Date.now();
  const targetIndex = pickTargetIndex(-1, random);
  const duration = targetDurationMs(0);
  return {
    startedAt,
    endsAt: startedAt + SIGNAL_RUN_ROUND_MS,
    score: 0,
    combo: 0,
    bestCombo: 0,
    hits: 0,
    misses: 0,
    mistakes: 0,
    targetIndex,
    targetStartedAt: startedAt,
    targetEndsAt: startedAt + duration,
  };
}

export function remainingRoundMs(round, now = Date.now()) {
  if (!round) return 0;
  return Math.max(0, round.endsAt - now);
}

export function remainingTargetMs(round, now = Date.now()) {
  if (!round) return 0;
  return Math.max(0, round.targetEndsAt - now);
}

/**
 * Resolves a tap against the current target. Duplicate or stale taps cannot
 * score twice because a hit immediately replaces the target and its deadline.
 */
export function resolveTap(round, index, now = Date.now(), random = Math.random) {
  if (!round || now >= round.endsAt) {
    return { round, outcome: "ignored", points: 0, multiplier: 1 };
  }
  if (now >= round.targetEndsAt) {
    return { round, outcome: "ignored", points: 0, multiplier: 1 };
  }
  if (!Number.isInteger(index) || index < 0 || index >= SIGNAL_RUN_TILE_COUNT) {
    return { round, outcome: "ignored", points: 0, multiplier: 1 };
  }
  if (index !== round.targetIndex) {
    return {
      round: { ...round, combo: 0, mistakes: round.mistakes + 1 },
      outcome: "wrong",
      points: 0,
      multiplier: comboMultiplier(0),
    };
  }

  const combo = round.combo + 1;
  const multiplier = comboMultiplier(combo);
  const points = SIGNAL_RUN_BASE_POINTS * multiplier;
  const hits = round.hits + 1;
  return {
    round: {
      ...round,
      score: round.score + points,
      combo,
      bestCombo: Math.max(round.bestCombo, combo),
      hits,
      targetIndex: pickTargetIndex(round.targetIndex, random),
      targetStartedAt: now,
      targetEndsAt: now + targetDurationMs(hits),
    },
    outcome: "hit",
    points,
    multiplier,
  };
}

export function expireTarget(round, now = Date.now(), random = Math.random) {
  if (!round || now >= round.endsAt || now < round.targetEndsAt) {
    return { round, outcome: "ignored" };
  }
  return {
    round: {
      ...round,
      combo: 0,
      misses: round.misses + 1,
      targetIndex: pickTargetIndex(round.targetIndex, random),
      targetStartedAt: now,
      targetEndsAt: now + targetDurationMs(round.hits),
    },
    outcome: "expired",
  };
}

export function createPausedRound(round, now = Date.now()) {
  if (!round) return null;
  const roundRemaining = remainingRoundMs(round, now);
  if (roundRemaining <= 0) return null;
  return {
    version: 1,
    startedAt: round.startedAt,
    score: round.score,
    combo: round.combo,
    bestCombo: round.bestCombo,
    hits: round.hits,
    misses: round.misses,
    mistakes: round.mistakes,
    targetIndex: round.targetIndex,
    remainingRoundMs: roundRemaining,
    remainingTargetMs: remainingTargetMs(round, now),
    pausedAt: now,
  };
}

export function isValidPausedRound(snapshot) {
  if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) return false;
  if (Object.keys(snapshot).some((key) => !PAUSED_ROUND_FIELDS.has(key))) return false;
  if (snapshot.version !== 1) return false;
  if (!timestamp(snapshot.startedAt) || !timestamp(snapshot.pausedAt)) return false;
  if (snapshot.pausedAt < snapshot.startedAt) return false;
  if (!nonNegativeInteger(snapshot.score)) return false;
  if (!nonNegativeInteger(snapshot.combo)) return false;
  if (!nonNegativeInteger(snapshot.bestCombo)) return false;
  if (snapshot.bestCombo < snapshot.combo) return false;
  if (!nonNegativeInteger(snapshot.hits)) return false;
  if (!nonNegativeInteger(snapshot.misses)) return false;
  if (!nonNegativeInteger(snapshot.mistakes)) return false;
  if (
    !Number.isInteger(snapshot.targetIndex) ||
    snapshot.targetIndex < 0 ||
    snapshot.targetIndex >= SIGNAL_RUN_TILE_COUNT
  ) {
    return false;
  }
  if (
    !Number.isFinite(snapshot.remainingRoundMs) ||
    snapshot.remainingRoundMs <= 0 ||
    snapshot.remainingRoundMs > SIGNAL_RUN_ROUND_MS
  ) {
    return false;
  }
  if (
    !Number.isFinite(snapshot.remainingTargetMs) ||
    snapshot.remainingTargetMs < 0 ||
    snapshot.remainingTargetMs > SIGNAL_RUN_START_TARGET_MS
  ) {
    return false;
  }
  return true;
}

export function normalizePausedRound(snapshot) {
  return isValidPausedRound(snapshot) ? { ...snapshot } : null;
}

export function resumePausedRound(snapshot, now = Date.now()) {
  if (!isValidPausedRound(snapshot)) return null;
  const safeNow = Number.isFinite(now) ? now : Date.now();
  const targetRemaining = Math.max(
    0,
    Math.min(snapshot.remainingTargetMs, targetDurationMs(snapshot.hits)),
  );
  return {
    startedAt: snapshot.startedAt,
    endsAt: safeNow + snapshot.remainingRoundMs,
    score: snapshot.score,
    combo: snapshot.combo,
    bestCombo: snapshot.bestCombo,
    hits: snapshot.hits,
    misses: snapshot.misses,
    mistakes: snapshot.mistakes,
    targetIndex: snapshot.targetIndex,
    targetStartedAt: safeNow,
    targetEndsAt: safeNow + (targetRemaining > 0 ? targetRemaining : targetDurationMs(snapshot.hits)),
  };
}

export function createEmptyGameStats() {
  return {
    bestScore: null,
    lastScore: null,
    lastPlayedAt: null,
    roundsPlayed: 0,
  };
}

export function normalizeGameStats(raw) {
  const empty = createEmptyGameStats();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return empty;
  if (Object.keys(raw).some((key) => !GAME_STATS_FIELDS.has(key))) return empty;
  const bestScore = nonNegativeInteger(raw.bestScore) ? raw.bestScore : null;
  const lastScore = nonNegativeInteger(raw.lastScore) ? raw.lastScore : null;
  const lastPlayedAt = timestamp(raw.lastPlayedAt) ? raw.lastPlayedAt : null;
  const roundsPlayed = nonNegativeInteger(raw.roundsPlayed) ? raw.roundsPlayed : 0;
  if (bestScore === null && lastScore !== null) {
    return { ...empty, lastScore, lastPlayedAt, roundsPlayed };
  }
  return { bestScore, lastScore, lastPlayedAt, roundsPlayed };
}

/**
 * Merges one finished round into the stored record. This function is pure and
 * expected to be called exactly once per round; callers own the guard that
 * prevents a duplicate finish event from saving the same round twice.
 */
export function recordRoundResult(stats, score, now = Date.now()) {
  const current = normalizeGameStats(stats);
  const safeScore = nonNegativeInteger(score) ? score : 0;
  const playedAt = Number.isFinite(now) ? now : Date.now();
  const isRecord =
    safeScore > 0 && (current.bestScore === null || safeScore > current.bestScore);
  return {
    stats: {
      bestScore: isRecord ? safeScore : current.bestScore,
      lastScore: safeScore,
      lastPlayedAt: playedAt,
      roundsPlayed: current.roundsPlayed + 1,
    },
    isRecord,
  };
}

export function formatGameTime(milliseconds) {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
