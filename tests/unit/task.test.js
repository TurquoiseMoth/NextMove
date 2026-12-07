import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_TITLE_LENGTH,
  canonicalTask,
  normalizeImportedTask,
  normalizeStoredTask,
  validateStoredTask,
  validateTaskInput,
} from "../../src/domain/task.js";

function localDate(year, month, day, hours = 0, minutes = 0) {
  return new Date(year, month - 1, day, hours, minutes).getTime();
}

function storedTask(overrides = {}) {
  return {
    id: "task-1",
    title: "Write the plan",
    status: "open",
    schedule: null,
    createdAt: 1_000,
    updatedAt: 1_000,
    completedAt: null,
    ...overrides,
  };
}

test("capture accepts an inbox task with no schedule", () => {
  const result = validateTaskInput({ title: "  Buy paper  ", date: "", startTime: "", endTime: "" });
  assert.deepEqual(result.value.title, "Buy paper");
  assert.equal(result.value.schedule, null);
});

test("capture rejects blank and overlong titles", () => {
  assert.match(validateTaskInput({ title: "   " }).error, /Enter a task title/);
  const overlong = validateTaskInput({ title: "a".repeat(MAX_TITLE_LENGTH + 1) });
  assert.match(overlong.error, /160 characters/);
});

test("capture requires an all-or-nothing schedule", () => {
  const partial = validateTaskInput({
    title: "Task",
    date: "2026-12-06",
    startTime: "10:00",
    endTime: "",
  });
  assert.match(partial.error, /Complete the date/);

  const dateOnly = validateTaskInput({ title: "Task", date: "2026-12-06" });
  assert.match(dateOnly.error, /Complete the date/);
});

test("capture rejects impossible dates and invalid times", () => {
  assert.match(
    validateTaskInput({
      title: "Task",
      date: "2026-02-30",
      startTime: "10:00",
      endTime: "11:00",
    }).error,
    /valid date and time/,
  );
  assert.match(
    validateTaskInput({
      title: "Task",
      date: "2026-12-06",
      startTime: "24:00",
      endTime: "25:00",
    }).error,
    /valid date and time/,
  );
});

test("capture rejects overnight and backwards schedules", () => {
  const backwards = validateTaskInput({
    title: "Task",
    date: "2026-12-06",
    startTime: "11:00",
    endTime: "10:00",
  });
  assert.match(backwards.error, /End time must be later/);

  const overnight = validateTaskInput({
    title: "Task",
    date: "2026-12-06",
    startTime: "23:00",
    endTime: "01:00",
  });
  assert.match(overnight.error, /End time must be later|Overnight schedules are not supported/);
});

test("capture builds one local schedule", () => {
  const result = validateTaskInput({
    title: "Deep work",
    date: "2026-12-06",
    startTime: "09:30",
    endTime: "10:45",
  });
  assert.equal(result.value.schedule.startAt, localDate(2026, 12, 6, 9, 30));
  assert.equal(result.value.schedule.endAt, localDate(2026, 12, 6, 10, 45));
  assert.equal(typeof result.value.schedule.timeZone, "string");
});

test("stored task validation rejects malformed schedules", () => {
  assert.equal(validateStoredTask(storedTask()), true);
  assert.equal(
    validateStoredTask(storedTask({ schedule: { startAt: 20, endAt: 10, timeZone: "UTC" } })),
    false,
  );
  assert.equal(
    validateStoredTask(
      storedTask({ schedule: { startAt: 10, endAt: 20, timeZone: "UTC", extra: true } }),
    ),
    false,
  );
  assert.equal(validateStoredTask(storedTask({ title: "   " })), false);
  assert.equal(validateStoredTask(storedTask({ status: "done" })), false);
});

test("stored, canonical and imported tasks preserve valid repeat metadata", () => {
  const task = storedTask({
    schedule: { startAt: 10, endAt: 20, timeZone: "UTC" },
    recurrence: {
      seriesId: "series-1",
      interval: 1,
      unit: "week",
      index: 0,
      nextIndex: 1,
    },
  });
  assert.equal(validateStoredTask(task, { strict: true }), true);
  assert.deepEqual(normalizeStoredTask(task), task);
  assert.deepEqual(canonicalTask(task), task);
  assert.deepEqual(normalizeImportedTask(task), task);
  assert.equal(
    validateStoredTask(
      { ...task, recurrence: { ...task.recurrence, unit: "month" } },
      { strict: true },
    ),
    false,
  );
  assert.equal(
    validateStoredTask({ ...task, schedule: null }, { strict: true }),
    false,
  );
});

test("strict stored validation rejects unknown fields and incoherent completion", () => {
  assert.equal(
    validateStoredTask(storedTask({ targetDate: "2026-12-06" }), { strict: true }),
    false,
  );
  assert.equal(
    validateStoredTask(storedTask({ status: "completed", completedAt: null }), { strict: true }),
    false,
  );
  assert.equal(
    validateStoredTask(storedTask({ status: "open", completedAt: 2000 }), { strict: true }),
    false,
  );
  assert.equal(
    validateStoredTask(storedTask({ status: "completed", completedAt: 2000 }), { strict: true }),
    true,
  );
});

test("legacy records drop targetDate and keep canonical fields only", () => {
  const normalized = normalizeStoredTask({
    ...storedTask({ status: "completed", completedAt: 2000 }),
    targetDate: "2026-12-06",
    unknownLegacyField: "ignored",
  });
  assert.deepEqual(normalized, storedTask({ status: "completed", completedAt: 2000 }));
  assert.equal(Object.hasOwn(normalized, "targetDate"), false);
});

test("unreadable stored records normalize to null", () => {
  assert.equal(normalizeStoredTask({ ...storedTask(), title: "" }), null);
  assert.equal(normalizeStoredTask(null), null);
});

test("strict imports reject unknown fields while canonical tasks pass", () => {
  const task = storedTask();
  assert.deepEqual(canonicalTask(task), task);
  assert.deepEqual(normalizeImportedTask(task), task);
  assert.equal(normalizeImportedTask({ ...task, extra: true }), null);
  assert.equal(
    normalizeImportedTask({ ...task, targetDate: "2026-12-06" }, { legacy: true }).targetDate,
    undefined,
  );
});
