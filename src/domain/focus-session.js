export const FOCUS_OUTCOMES = new Set(["completed", "ended-early"]);
export const FOCUS_OUTCOME_COMPLETED = "completed";
export const FOCUS_OUTCOME_ENDED_EARLY = "ended-early";
export const FOCUS_MODES = new Set(["focus", "break"]);
export const FOCUS_MODE_FOCUS = "focus";
export const FOCUS_MODE_BREAK = "break";
export const FOCUS_MIN_MINUTES = 1;
export const FOCUS_MAX_MINUTES = 180;
export const BREAK_MAX_MINUTES = 60;
export const FOCUS_MIN_PLANNED_MS = FOCUS_MIN_MINUTES * 60 * 1000;
export const FOCUS_MAX_PLANNED_MS = FOCUS_MAX_MINUTES * 60 * 1000;

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const SESSION_FIELDS = new Set([
  "id",
  "startedAt",
  "endedAt",
  "plannedSeconds",
  "actualSeconds",
  "outcome",
]);
const TIMER_FIELDS = new Set([
  "sessionId",
  "mode",
  "plannedMs",
  "state",
  "startedAtMs",
  "runStartedAtMs",
  "endsAtMs",
  "elapsedBeforeCurrentRunMs",
  "pausedRemainingMs",
]);

function isTimestamp(value) {
  return Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

function isPlannedMs(value) {
  return (
    Number.isFinite(value) &&
    value >= FOCUS_MIN_PLANNED_MS &&
    value <= FOCUS_MAX_PLANNED_MS
  );
}

export function makeFocusSessionId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `focus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function isValidFocusSession(session, { strict = false } = {}) {
  if (!session || typeof session !== "object" || Array.isArray(session)) return false;
  if (strict && Object.keys(session).some((key) => !SESSION_FIELDS.has(key))) return false;
  if (typeof session.id !== "string" || !ID_PATTERN.test(session.id)) return false;
  if (!isTimestamp(session.startedAt) || !isTimestamp(session.endedAt)) return false;
  if (session.endedAt < session.startedAt) return false;
  if (!Number.isInteger(session.plannedSeconds)) return false;
  if (session.plannedSeconds < FOCUS_MIN_MINUTES * 60) return false;
  if (session.plannedSeconds > FOCUS_MAX_MINUTES * 60) return false;
  if (!Number.isInteger(session.actualSeconds)) return false;
  if (session.actualSeconds < 0 || session.actualSeconds > session.plannedSeconds) return false;
  if (!FOCUS_OUTCOMES.has(session.outcome)) return false;

  if (session.endedAt - session.startedAt + 1000 < session.actualSeconds * 1000) return false;
  if (session.outcome === FOCUS_OUTCOME_COMPLETED) {
    if (session.actualSeconds !== session.plannedSeconds) return false;
    if (session.endedAt - session.startedAt + 1000 < session.plannedSeconds * 1000) {
      return false;
    }
  }
  if (
    session.outcome === FOCUS_OUTCOME_ENDED_EARLY &&
    session.actualSeconds >= session.plannedSeconds
  ) {
    return false;
  }
  return true;
}

export function canonicalFocusSession(session) {
  return {
    id: session.id,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    plannedSeconds: session.plannedSeconds,
    actualSeconds: session.actualSeconds,
    outcome: session.outcome,
  };
}

export function getTimerMode(timer) {
  return timer?.mode === FOCUS_MODE_BREAK ? FOCUS_MODE_BREAK : FOCUS_MODE_FOCUS;
}

export function isValidActiveFocusTimer(timer) {
  if (!timer || typeof timer !== "object" || Array.isArray(timer)) return false;
  if (Object.keys(timer).some((key) => !TIMER_FIELDS.has(key))) return false;
  if (timer.mode !== undefined && !FOCUS_MODES.has(timer.mode)) return false;
  if (typeof timer.sessionId !== "string" || !ID_PATTERN.test(timer.sessionId)) return false;
  if (!isPlannedMs(timer.plannedMs)) return false;
  if (!isTimestamp(timer.startedAtMs)) return false;
  if (!Number.isFinite(timer.elapsedBeforeCurrentRunMs) || timer.elapsedBeforeCurrentRunMs < 0) {
    return false;
  }
  if (timer.elapsedBeforeCurrentRunMs > timer.plannedMs) return false;

  if (timer.state === "running") {
    if (timer.pausedRemainingMs !== null) return false;
    if (!isTimestamp(timer.runStartedAtMs) || !isTimestamp(timer.endsAtMs)) return false;
    if (timer.runStartedAtMs < timer.startedAtMs) return false;
    if (timer.endsAtMs <= timer.runStartedAtMs) return false;
    if (Math.abs(timer.endsAtMs - timer.runStartedAtMs - (timer.plannedMs - timer.elapsedBeforeCurrentRunMs)) > 2) {
      return false;
    }
    return true;
  }

  if (timer.state === "paused") {
    if (timer.runStartedAtMs !== null || timer.endsAtMs !== null) return false;
    if (!Number.isFinite(timer.pausedRemainingMs) || timer.pausedRemainingMs < 0) return false;
    if (timer.pausedRemainingMs > timer.plannedMs) return false;
    if (
      Math.abs(
        timer.elapsedBeforeCurrentRunMs + timer.pausedRemainingMs - timer.plannedMs,
      ) > 2
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/**
 * Upgrades the pre-release timer shape (`status`/`durationMs`/`remainingMs`)
 * to the canonical record from the specification. Returns null if unusable.
 */
export function migrateActiveFocusTimer(raw) {
  if (!raw || typeof raw !== "object") return null;
  if (raw.state) return isValidActiveFocusTimer(raw) ? raw : null;

  const plannedMs = raw.durationMs;
  const pausedRemainingMs = raw.status === "paused" ? raw.remainingMs : null;
  const migrated = {
    sessionId: raw.sessionId,
    plannedMs,
    state: raw.status,
    startedAtMs: raw.startedAtMs,
    runStartedAtMs: raw.status === "running" ? raw.runStartedAtMs : null,
    endsAtMs: raw.status === "running" ? raw.endsAtMs : null,
    elapsedBeforeCurrentRunMs: raw.elapsedBeforeCurrentRunMs,
    pausedRemainingMs,
  };
  return isValidActiveFocusTimer(migrated) ? migrated : null;
}

export function currentFocusRemainingMs(timer, now = Date.now()) {
  if (!timer) return 0;
  if (timer.state === "running") return Math.max(0, timer.endsAtMs - now);
  return Math.max(0, timer.pausedRemainingMs);
}

export function currentFocusElapsedMs(timer, now = Date.now()) {
  if (!timer) return 0;
  if (timer.state === "running") {
    const currentRun = Math.max(0, now - timer.runStartedAtMs);
    return Math.min(timer.plannedMs, timer.elapsedBeforeCurrentRunMs + currentRun);
  }
  return Math.min(timer.plannedMs, timer.elapsedBeforeCurrentRunMs);
}

export function formatTimerTime(milliseconds) {
  const seconds = Math.ceil(Math.max(0, milliseconds) / 1000);
  const minutesText = String(Math.floor(seconds / 60)).padStart(2, "0");
  return `${minutesText}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * Builds the session record for natural or early completion. If an "early"
 * request arrives after the deadline, it is treated as a natural completion
 * because the planned time has already elapsed.
 */
export function buildFocusSession(timer, requestedOutcome, now = Date.now()) {
  if (!isValidActiveFocusTimer(timer)) {
    throw new Error("The active focus session is invalid.");
  }
  const remainingMs = currentFocusRemainingMs(timer, now);
  const outcome =
    requestedOutcome === FOCUS_OUTCOME_ENDED_EARLY && remainingMs > 0
      ? FOCUS_OUTCOME_ENDED_EARLY
      : FOCUS_OUTCOME_COMPLETED;

  const plannedSeconds = Math.round(timer.plannedMs / 1000);
  if (outcome === FOCUS_OUTCOME_COMPLETED) {
    const naturalEnd =
      timer.state === "running" ? timer.endsAtMs : now;
    return {
      id: timer.sessionId,
      startedAt: timer.startedAtMs,
      endedAt: Math.max(timer.startedAtMs, naturalEnd),
      plannedSeconds,
      actualSeconds: plannedSeconds,
      outcome,
    };
  }

  const actualSeconds = Math.max(
    0,
    Math.min(plannedSeconds, Math.floor(currentFocusElapsedMs(timer, now) / 1000)),
  );
  return {
    id: timer.sessionId,
    startedAt: timer.startedAtMs,
    endedAt: Math.max(timer.startedAtMs, now),
    plannedSeconds,
    actualSeconds,
    outcome: FOCUS_OUTCOME_ENDED_EARLY,
  };
}
