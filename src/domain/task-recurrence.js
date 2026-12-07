import { createTaskId, isValidTaskRecurrence } from "./task.js";

export const RECURRING_TASK_FUTURE_COUNT = 12;

function isValidInterval(interval, unit) {
  return (
    Number.isInteger(interval) &&
    interval >= 1 &&
    interval <= 365 &&
    (unit === "day" || unit === "week")
  );
}

function addIntervals(schedule, interval, unit, count) {
  const firstStart = new Date(schedule.startAt);
  const dayOffset = interval * count * (unit === "week" ? 7 : 1);
  const startAt = new Date(
    firstStart.getFullYear(),
    firstStart.getMonth(),
    firstStart.getDate() + dayOffset,
    firstStart.getHours(),
    firstStart.getMinutes(),
    firstStart.getSeconds(),
    firstStart.getMilliseconds(),
  ).getTime();
  return {
    ...schedule,
    startAt,
    endAt: startAt + (schedule.endAt - schedule.startAt),
  };
}

export function createRecurringTaskBatch(task, interval, unit, makeId = createTaskId) {
  if (!task?.schedule || !isValidInterval(interval, unit)) {
    throw new Error("A repeating task needs a schedule and a valid repeat interval.");
  }
  const seriesId = makeId();
  const nextIndex = RECURRING_TASK_FUTURE_COUNT + 1;
  return Array.from({ length: RECURRING_TASK_FUTURE_COUNT + 1 }, (_, index) => {
    const recurrence = {
      seriesId,
      interval,
      unit,
      index,
      nextIndex,
    };
    return {
      ...task,
      id: index === 0 ? task.id : makeId(),
      schedule: addIntervals(task.schedule, interval, unit, index),
      status: "open",
      completedAt: null,
      recurrence,
    };
  });
}

export function createNextRecurringTaskOccurrence(
  seriesTasks,
  completedTask,
  now = Date.now(),
  makeId = createTaskId,
) {
  const recurrence = completedTask?.recurrence;
  if (!isValidTaskRecurrence(recurrence) || !Array.isArray(seriesTasks)) return null;

  const series = seriesTasks.filter(
    (task) => task.recurrence?.seriesId === recurrence.seriesId,
  );
  if (
    series.some(
      (task) => task.status === "open" && task.recurrence.index > recurrence.index,
    )
  ) {
    return null;
  }

  const latest = series.reduce(
    (current, task) => (task.recurrence.index > current.recurrence.index ? task : current),
    series[0],
  );
  if (!latest || !latest.schedule) return null;

  const nextIndex = Math.max(...series.map((task) => task.recurrence.nextIndex));
  const steps = nextIndex - latest.recurrence.index;
  if (steps < 1 || !Number.isInteger(now) || now < 0) return null;

  const nextTask = {
    ...latest,
    id: makeId(),
    schedule: addIntervals(
      latest.schedule,
      latest.recurrence.interval,
      latest.recurrence.unit,
      steps,
    ),
    status: "open",
    completedAt: null,
    createdAt: now,
    updatedAt: now,
    recurrence: {
      ...latest.recurrence,
      index: nextIndex,
      nextIndex: nextIndex + 1,
    },
  };
  const updates = series.map((task) => ({
    ...task,
    recurrence: {
      ...task.recurrence,
      nextIndex: nextIndex + 1,
    },
  }));
  return { task: nextTask, updates };
}
