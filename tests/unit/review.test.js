import test from "node:test";
import assert from "node:assert/strict";
import { focusMinutesForDays, summarizeActivity } from "../../src/domain/review.js";

function at(year, month, day, hours = 0, minutes = 0) {
  return new Date(year, month - 1, day, hours, minutes).getTime();
}

function session(overrides = {}) {
  return {
    id: "focus-1",
    startedAt: at(2026, 12, 6, 9),
    endedAt: at(2026, 12, 6, 9, 25),
    plannedSeconds: 1500,
    actualSeconds: 1500,
    outcome: "completed",
    ...overrides,
  };
}

function completedTask(overrides = {}) {
  return {
    id: "task-1",
    title: "Done",
    status: "completed",
    schedule: null,
    createdAt: at(2026, 12, 1),
    updatedAt: at(2026, 12, 6, 10),
    completedAt: at(2026, 12, 6, 10),
    ...overrides,
  };
}

test("Review counts focus minutes and completed tasks in the period", () => {
  const now = at(2026, 12, 6, 12);
  const summary = summarizeActivity({
    tasks: [completedTask()],
    sessions: [session()],
    days: 7,
    now,
  });
  assert.equal(summary.focusMinutes, 25);
  assert.equal(summary.completedTasks, 1);
  assert.equal(summary.finishedSessions, 1);
  assert.equal(summary.endedEarlySessions, 0);
  assert.equal(summary.sessionCount, 1);
  assert.equal(summary.history.length, 7);
  assert.equal(summary.history[6].focusMinutes, 25);
  assert.equal(summary.history[6].completedTasks, 1);
});

test("Review counts early-ended sessions separately", () => {
  const now = at(2026, 12, 6, 12);
  const summary = summarizeActivity({
    tasks: [],
    sessions: [
      session({
        id: "early",
        plannedSeconds: 3000,
        actualSeconds: 200,
        outcome: "ended-early",
      }),
    ],
    days: 7,
    now,
  });
  assert.equal(summary.focusMinutes, 3);
  assert.equal(summary.finishedSessions, 0);
  assert.equal(summary.endedEarlySessions, 1);
});

test("Review counts archived tasks only when completedAt is present", () => {
  const now = at(2026, 12, 6, 12);
  const summary = summarizeActivity({
    tasks: [
      completedTask({ id: "archived-completed", status: "archived" }),
      completedTask({ id: "archived-open", status: "archived", completedAt: null }),
      completedTask({ id: "open", status: "open", completedAt: null }),
    ],
    sessions: [],
    days: 7,
    now,
  });
  assert.equal(summary.completedTasks, 1);
});

test("Review attributes focus to the local day the session ended", () => {
  const now = at(2026, 12, 6, 12);
  const crossingMidnight = session({
    startedAt: at(2026, 12, 5, 23, 50),
    endedAt: at(2026, 12, 6, 0, 15),
    plannedSeconds: 1500,
    actualSeconds: 1500,
  });
  const summary = summarizeActivity({ tasks: [], sessions: [crossingMidnight], days: 2, now });
  assert.equal(summary.history[0].focusMinutes, 0);
  assert.equal(summary.history[1].focusMinutes, 25);
});

test("Review period excludes entries outside the rolling day window", () => {
  const now = at(2026, 12, 6, 12);
  const outside = session({
    id: "old",
    startedAt: at(2026, 11, 20),
    endedAt: at(2026, 11, 20, 0, 25),
  });
  const oldTask = completedTask({ id: "old-task", completedAt: at(2026, 11, 20) });
  const summary = summarizeActivity({ tasks: [oldTask], sessions: [outside], days: 7, now });
  assert.equal(summary.focusMinutes, 0);
  assert.equal(summary.completedTasks, 0);
});

test("Review exposes fixed 7-day and 30-day focus totals", () => {
  const now = at(2026, 12, 6, 12);
  const recent = session({ endedAt: at(2026, 12, 5, 9) });
  const older = session({
    id: "older",
    startedAt: at(2026, 11, 20, 9),
    endedAt: at(2026, 11, 20, 9, 30),
    plannedSeconds: 1800,
    actualSeconds: 1800,
  });
  const veryOld = session({
    id: "very-old",
    startedAt: at(2026, 10, 1, 9),
    endedAt: at(2026, 10, 1, 9, 10),
    plannedSeconds: 600,
    actualSeconds: 600,
  });
  const summary = summarizeActivity({
    tasks: [],
    sessions: [recent, older, veryOld],
    days: 7,
    now,
  });
  assert.equal(summary.focusMinutes7Days, 25);
  assert.equal(summary.focusMinutes30Days, 55);
  assert.equal(focusMinutesForDays([recent, older, veryOld], 7, now), 25);
  assert.equal(focusMinutesForDays([recent, older, veryOld], 30, now), 55);
});

test("Review keeps empty days in history", () => {
  const now = at(2026, 12, 6, 12);
  const summary = summarizeActivity({ tasks: [], sessions: [], days: 7, now });
  assert.equal(summary.history.length, 7);
  assert.equal(summary.history.every((day) => day.focusMinutes === 0 && day.completedTasks === 0), true);
});
