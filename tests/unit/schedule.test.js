import test from "node:test";
import assert from "node:assert/strict";
import {
  addMinutesToTimeInput,
  belongsToLocalDate,
  chooseNextMove,
  computeOverlapLanes,
  formatLocalDateInput,
  formatRelativeTimeUntil,
  getWeekDates,
  isSameLocalDay,
  scheduledTaskState,
  sortScheduledTasks,
  startOfLocalDay,
} from "../../src/domain/schedule.js";

function at(year, month, day, hours = 0, minutes = 0) {
  return new Date(year, month - 1, day, hours, minutes).getTime();
}

function task(id, start, end, extra = {}) {
  return {
    id,
    title: id,
    status: "open",
    schedule: { startAt: start, endAt: end, timeZone: "UTC" },
    createdAt: start,
    updatedAt: start,
    completedAt: null,
    ...extra,
  };
}

test("local day boundaries include the whole day", () => {
  const date = new Date(2026, 11, 6);
  const sample = task("a", at(2026, 12, 6, 9), at(2026, 12, 6, 10));
  assert.equal(belongsToLocalDate(sample, date), true);
  assert.equal(belongsToLocalDate(task("b", at(2026, 12, 7, 0), at(2026, 12, 7, 1)), date), false);
  assert.equal(isSameLocalDay(new Date(2026, 11, 6, 1), new Date(2026, 11, 6, 23)), true);
  assert.equal(startOfLocalDay(at(2026, 12, 6, 23, 59)), startOfLocalDay(date));
  assert.equal(formatLocalDateInput(at(2026, 12, 6, 23, 59)), "2026-12-06");
});

test("Next Move prefers the earliest active task", () => {
  const now = at(2026, 12, 6, 10, 30);
  const activeEarly = task("active-early", at(2026, 12, 6, 10), at(2026, 12, 6, 11));
  const activeLate = task("active-late", at(2026, 12, 6, 10, 15), at(2026, 12, 6, 11, 15));
  const future = task("future", at(2026, 12, 6, 12), at(2026, 12, 6, 13));
  const selection = chooseNextMove([future, activeLate, activeEarly], now);
  assert.equal(selection.task.id, "active-early");
  assert.equal(selection.state, "active");
  assert.equal(selection.label, "In progress");
});

test("Next Move falls back to future tasks before past tasks", () => {
  const now = at(2026, 12, 6, 10, 30);
  const past = task("past", at(2026, 12, 6, 8), at(2026, 12, 6, 9));
  const future = task("future", at(2026, 12, 6, 12), at(2026, 12, 6, 13));
  assert.equal(chooseNextMove([past, future], now).task.id, "future");
  assert.equal(chooseNextMove([past], now).state, "past");
  assert.equal(chooseNextMove([], now), null);
});

test("Next Move ignores completed, archived and inbox tasks", () => {
  const now = at(2026, 12, 6, 10);
  const completed = task("done", at(2026, 12, 6, 10), at(2026, 12, 6, 11), {
    status: "completed",
    completedAt: now,
  });
  const archived = task("archived", at(2026, 12, 6, 10), at(2026, 12, 6, 11), {
    status: "archived",
  });
  const inbox = { ...task("inbox", 0, 0), schedule: null };
  assert.equal(chooseNextMove([completed, archived, inbox], now), null);
});

test("scheduled state uses inclusive start and exclusive end", () => {
  const sample = task("a", at(2026, 12, 6, 10), at(2026, 12, 6, 11));
  assert.equal(scheduledTaskState(sample, at(2026, 12, 6, 9, 59)), "upcoming");
  assert.equal(scheduledTaskState(sample, at(2026, 12, 6, 10)), "active");
  assert.equal(scheduledTaskState(sample, at(2026, 12, 6, 11)), "past");
  assert.equal(
    scheduledTaskState({ ...sample, status: "completed", completedAt: 1 }, at(2026, 12, 6, 10, 30)),
    "completed",
  );
});

test("sorts by start then creation", () => {
  const start = at(2026, 12, 6, 10);
  const a = task("b", start, start + 1000, { createdAt: 2 });
  const b = task("a", start, start + 1000, { createdAt: 1 });
  const c = task("c", start - 1000, start);
  assert.deepEqual(
    sortScheduledTasks([a, b, c]).map((item) => item.id),
    ["c", "a", "b"],
  );
});

test("relative time describes minutes, hours and days", () => {
  const now = at(2026, 12, 6, 10);
  assert.equal(formatRelativeTimeUntil(now, now), "In less than 1 minute");
  assert.equal(formatRelativeTimeUntil(now + 60_000, now), "In 1 minute");
  assert.equal(formatRelativeTimeUntil(now + 90 * 60_000, now), "In 1 hour and 30 minutes");
  assert.equal(formatRelativeTimeUntil(now + 24 * 60 * 60_000, now), "In 1 day");
  assert.equal(
    formatRelativeTimeUntil(now + (26 * 60 + 30) * 60_000, now),
    "In 1 day and 2 hours",
  );
});

test("overlap lanes separate concurrent tasks", () => {
  const base = at(2026, 12, 6, 9);
  const items = [
    task("a", base, base + 60 * 60_000),
    task("b", base + 30 * 60_000, base + 90 * 60_000),
    task("c", base + 2 * 60 * 60_000, base + 3 * 60 * 60_000),
  ];
  const lanes = computeOverlapLanes(items);
  const byId = Object.fromEntries(lanes.map((item) => [item.task.id, item]));
  assert.equal(byId.a.laneCount, 2);
  assert.equal(byId.a.laneIndex, 0);
  assert.equal(byId.b.laneCount, 2);
  assert.equal(byId.b.laneIndex, 1);
  assert.equal(byId.c.laneCount, 1);
  assert.equal(byId.c.laneIndex, 0);
  assert.equal(byId.a.startMinutes, 9 * 60);
});

test("overlap lanes pack sequential tasks into one lane", () => {
  const base = at(2026, 12, 6, 9);
  const lanes = computeOverlapLanes([
    task("a", base, base + 60 * 60_000),
    task("b", base + 60 * 60_000, base + 120 * 60_000),
  ]);
  assert.equal(lanes.every((item) => item.laneCount === 1 && item.laneIndex === 0), true);
});

test("week dates start on Monday", () => {
  const dates = getWeekDates(new Date(2026, 11, 6));
  assert.equal(dates.length, 7);
  assert.equal(dates[0].getDay(), 1);
  assert.equal(dates[6].getDay(), 0);
  assert.equal(formatLocalDateInput(dates[0].getTime()), "2026-11-30");
});

test("time input helpers clamp within one day", () => {
  assert.equal(addMinutesToTimeInput("10:00", 30), "10:30");
  assert.equal(addMinutesToTimeInput("23:45", 30), "23:59");
  assert.equal(addMinutesToTimeInput("00:10", -30), "00:00");
});
