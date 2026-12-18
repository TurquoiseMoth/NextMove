import test from "node:test";
import assert from "node:assert/strict";
import {
  buildFocusSession,
  currentFocusElapsedMs,
  currentFocusRemainingMs,
  formatTimerTime,
  getTimerMode,
  isValidActiveFocusTimer,
  isValidFocusSession,
  migrateActiveFocusTimer,
} from "../../src/domain/focus-session.js";

const NOW = 1_800_000_000_000;

function runningTimer(overrides = {}) {
  return {
    sessionId: "focus-1",
    plannedMs: 25 * 60_000,
    state: "running",
    startedAtMs: NOW - 5 * 60_000,
    runStartedAtMs: NOW - 5 * 60_000,
    endsAtMs: NOW + 20 * 60_000,
    elapsedBeforeCurrentRunMs: 0,
    pausedRemainingMs: null,
    ...overrides,
  };
}

function pausedTimer(overrides = {}) {
  return {
    sessionId: "focus-1",
    plannedMs: 25 * 60_000,
    state: "paused",
    startedAtMs: NOW - 10 * 60_000,
    runStartedAtMs: null,
    endsAtMs: null,
    elapsedBeforeCurrentRunMs: 5 * 60_000,
    pausedRemainingMs: 20 * 60_000,
    ...overrides,
  };
}

test("validates running and paused timer states", () => {
  assert.equal(isValidActiveFocusTimer(runningTimer()), true);
  assert.equal(isValidActiveFocusTimer(pausedTimer()), true);
  assert.equal(isValidActiveFocusTimer(runningTimer({ mode: "break", plannedMs: 5 * 60_000, endsAtMs: NOW })), true);
  assert.equal(isValidActiveFocusTimer(runningTimer({ mode: "nap" })), false);
  assert.equal(getTimerMode(runningTimer()), "focus");
  assert.equal(getTimerMode(runningTimer({ mode: "break" })), "break");
  assert.equal(isValidActiveFocusTimer(runningTimer({ plannedMs: 30_000 })), false);
  assert.equal(isValidActiveFocusTimer(runningTimer({ state: "paused" })), false);
  assert.equal(isValidActiveFocusTimer(pausedTimer({ pausedRemainingMs: 21 * 60_000 })), false);
});

test("validates focus session records", () => {
  const session = {
    id: "focus-1",
    startedAt: NOW - 25 * 60_000,
    endedAt: NOW,
    plannedSeconds: 1500,
    actualSeconds: 1500,
    outcome: "completed",
  };
  assert.equal(isValidFocusSession(session, { strict: true }), true);
  assert.equal(isValidFocusSession({ ...session, actualSeconds: 1499 }, { strict: true }), false);
  assert.equal(isValidFocusSession({ ...session, extra: true }, { strict: true }), false);
  assert.equal(isValidFocusSession({ ...session, outcome: "ended-early" }, { strict: true }), false);
  assert.equal(
    isValidFocusSession(
      { ...session, endedAt: session.startedAt + 1499 * 1000, outcome: "ended-early" },
      { strict: true },
    ),
    false,
  );
});

test("remaining and elapsed time derive from timestamps", () => {
  const timer = runningTimer();
  assert.equal(currentFocusRemainingMs(timer, NOW), 20 * 60_000);
  assert.equal(currentFocusElapsedMs(timer, NOW), 5 * 60_000);
  assert.equal(currentFocusRemainingMs(pausedTimer(), NOW), 20 * 60_000);
  assert.equal(currentFocusElapsedMs(pausedTimer(), NOW), 5 * 60_000);
  assert.equal(currentFocusRemainingMs(timer, NOW + 60 * 60_000), 0);
  assert.equal(currentFocusElapsedMs(timer, NOW + 60 * 60_000), 25 * 60_000);
});

test("time formatter rounds remaining milliseconds up", () => {
  assert.equal(formatTimerTime(0), "00:00");
  assert.equal(formatTimerTime(1), "00:01");
  assert.equal(formatTimerTime(59_001), "01:00");
  assert.equal(formatTimerTime(25 * 60_000), "25:00");
});

test("natural completion records the full planned duration once", () => {
  const session = buildFocusSession(runningTimer(), "completed", NOW);
  assert.equal(session.outcome, "completed");
  assert.equal(session.actualSeconds, 1500);
  assert.equal(session.endedAt, NOW + 20 * 60_000);
  assert.equal(session.startedAt, NOW - 5 * 60_000);
});

test("ending a live session early records elapsed whole seconds", () => {
  const session = buildFocusSession(runningTimer(), "ended-early", NOW);
  assert.equal(session.outcome, "ended-early");
  assert.equal(session.actualSeconds, 300);
  assert.equal(session.endedAt, NOW);
});

test("ending early after the deadline becomes completed", () => {
  const timer = runningTimer();
  const session = buildFocusSession(timer, "ended-early", NOW + 30 * 60_000);
  assert.equal(session.outcome, "completed");
  assert.equal(session.actualSeconds, 1500);
  assert.equal(session.endedAt, timer.endsAtMs);
});

test("paused session ending early excludes paused time", () => {
  const timer = pausedTimer();
  const session = buildFocusSession(timer, "ended-early", NOW);
  assert.equal(session.outcome, "ended-early");
  assert.equal(session.actualSeconds, 300);
  assert.equal(session.endedAt, NOW);
});

test("legacy timers migrate to the canonical shape", () => {
  const migrated = migrateActiveFocusTimer({
    sessionId: "focus-1",
    status: "paused",
    durationMs: 25 * 60_000,
    remainingMs: 20 * 60_000,
    startedAtMs: NOW - 10 * 60_000,
    runStartedAtMs: NOW - 10 * 60_000,
    endsAtMs: NOW + 10 * 60_000,
    elapsedBeforeCurrentRunMs: 5 * 60_000,
  });
  assert.equal(migrated.state, "paused");
  assert.equal(migrated.runStartedAtMs, null);
  assert.equal(migrated.endsAtMs, null);
  assert.equal(migrated.pausedRemainingMs, 20 * 60_000);
  assert.equal(isValidActiveFocusTimer(migrated), true);
  assert.equal(migrateActiveFocusTimer({ bogus: true }), null);
});
