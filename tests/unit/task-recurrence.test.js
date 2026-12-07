import test from "node:test";
import assert from "node:assert/strict";
import {
  createNextRecurringTaskOccurrence,
  createRecurringTask,
} from "../../src/domain/task-recurrence.js";

function scheduledTask(overrides = {}) {
  const startAt = new Date(2026, 0, 1, 9).getTime();
  return {
    id: "task-1",
    title: "Morning walk",
    status: "open",
    schedule: {
      startAt,
      endAt: startAt + 30 * 60_000,
      timeZone: "UTC",
    },
    createdAt: startAt - 60_000,
    updatedAt: startAt - 60_000,
    completedAt: null,
    ...overrides,
  };
}

test("repeating tasks require a schedule and keep a stable series identity", () => {
  const task = scheduledTask();
  const first = createRecurringTask(task, "day", () => "series-1");
  assert.deepEqual(first.recurrence, {
    seriesId: "series-1",
    interval: 1,
    unit: "day",
    index: 0,
    nextIndex: 1,
  });
  assert.equal(createRecurringTask(first, "week").recurrence.seriesId, "series-1");
  assert.throws(() => createRecurringTask({ ...task, schedule: null }, "day"), /scheduled date/);
  assert.throws(() => createRecurringTask(task, "month"), /daily or weekly/);
});

test("completion creates one daily occurrence at the same local time", () => {
  const task = createRecurringTask(scheduledTask(), "day", () => "series-1");
  const completed = { ...task, status: "completed", completedAt: task.updatedAt, updatedAt: task.updatedAt };
  const now = new Date(2026, 0, 1, 9, 5).getTime();
  const next = createNextRecurringTaskOccurrence([task], completed, now, () => "task-2");

  assert.equal(next.id, "task-2");
  assert.equal(next.schedule.startAt, new Date(2026, 0, 2, 9).getTime());
  assert.equal(next.schedule.endAt - next.schedule.startAt, 30 * 60_000);
  assert.deepEqual(next.recurrence, {
    seriesId: "series-1",
    interval: 1,
    unit: "day",
    index: 1,
    nextIndex: 2,
  });
  assert.equal(next.status, "open");
  assert.equal(next.completedAt, null);
});

test("completion skips missed weekly dates instead of creating overdue duplicates", () => {
  const task = createRecurringTask(scheduledTask(), "week", () => "series-1");
  const completed = { ...task, status: "completed", completedAt: task.updatedAt, updatedAt: task.updatedAt };
  const now = new Date(2026, 0, 10, 10).getTime();
  const next = createNextRecurringTaskOccurrence([task], completed, now, () => "task-2");

  assert.equal(next.schedule.startAt, new Date(2026, 0, 15, 9).getTime());
  assert.equal(next.recurrence.index, 2);
  assert.ok(next.schedule.startAt > now);
});

test("an already-created future occurrence prevents duplicate generation", () => {
  const task = createRecurringTask(scheduledTask(), "day", () => "series-1");
  const completed = { ...task, status: "completed", completedAt: task.updatedAt, updatedAt: task.updatedAt };
  const future = {
    ...task,
    id: "task-2",
    status: "open",
    recurrence: { ...task.recurrence, index: 1, nextIndex: 2 },
  };
  const next = createNextRecurringTaskOccurrence(
    [task, future],
    completed,
    new Date(2026, 0, 1, 10).getTime(),
    () => "task-3",
  );
  assert.equal(next, null);
});
