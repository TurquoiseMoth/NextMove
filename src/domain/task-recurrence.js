import { createTaskId, isTimestamp, isValidTaskRecurrence } from "./task.js";

function intervalDays(recurrence) {
  return recurrence.interval * (recurrence.unit === "week" ? 7 : 1);
}

function addIntervals(schedule, recurrence, count) {
  const firstStart = new Date(schedule.startAt);
  const startAt = new Date(
    firstStart.getFullYear(),
    firstStart.getMonth(),
    firstStart.getDate() + intervalDays(recurrence) * count,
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

function localDayNumber(timestamp) {
  const date = new Date(timestamp);
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

export function createRecurringTask(task, unit, makeId = createTaskId) {
  if (!task?.schedule || (unit !== "day" && unit !== "week")) {
    throw new Error("A repeating task needs a scheduled date and a daily or weekly pattern.");
  }
  const recurrence = isValidTaskRecurrence(task.recurrence)
    ? { ...task.recurrence, interval: 1, unit }
    : { seriesId: makeId(), interval: 1, unit, index: 0, nextIndex: 1 };
  return { ...task, recurrence };
}

export function createCustomRecurringTask(task, interval, unit, makeId = createTaskId) {
  if (!task?.schedule || (unit !== "day" && unit !== "week")) {
    throw new Error("A custom repeating task needs a schedule and a valid unit.");
  }
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
    throw new Error("A custom repeat interval must be between 1 and 365.");
  }
  const recurrence = isValidTaskRecurrence(task.recurrence)
    ? { ...task.recurrence, interval, unit }
    : { seriesId: makeId(), interval, unit, index: 0, nextIndex: 1 };
  return { ...task, recurrence };
}

export function createNextRecurringTaskOccurrence(
  seriesTasks,
  completedTask,
  now = Date.now(),
  makeId = createTaskId,
) {
  const recurrence = completedTask?.recurrence;
  if (!isValidTaskRecurrence(recurrence)) return null;
  if (!completedTask.schedule || !Array.isArray(seriesTasks) || !isTimestamp(now)) {
    throw new Error("The next repeating task could not be calculated from valid task data.");
  }

  const series = seriesTasks.filter(
    (task) => task.recurrence?.seriesId === recurrence.seriesId,
  );
  if (!series.some((task) => task.id === completedTask.id)) series.push(completedTask);
  if (
    series.some(
      (task) =>
        task.status === "open" &&
        task.recurrence.index > recurrence.index,
    )
  ) {
    return null;
  }

  const latest = series.reduce((current, task) =>
    task.recurrence.index > current.recurrence.index ? task : current,
  );
  if (!latest.schedule) {
    throw new Error("The next repeating task could not be created without its schedule.");
  }

  let nextIndex = series.reduce(
    (max, task) => Math.max(max, task.recurrence.nextIndex),
    0,
  );
  let steps = nextIndex - latest.recurrence.index;
  if (!Number.isSafeInteger(nextIndex) || steps < 1) {
    throw new Error("The next repeating task index is invalid.");
  }

  let schedule = addIntervals(latest.schedule, latest.recurrence, steps);
  if (schedule.startAt <= now) {
    const daysBehind = localDayNumber(now) - localDayNumber(schedule.startAt);
    const skipped = Math.max(0, Math.floor(daysBehind / intervalDays(latest.recurrence)));
    if (skipped > 0) {
      steps += skipped;
      nextIndex += skipped;
      schedule = addIntervals(latest.schedule, latest.recurrence, steps);
    }
    if (schedule.startAt <= now) {
      steps += 1;
      nextIndex += 1;
      schedule = addIntervals(latest.schedule, latest.recurrence, steps);
    }
  }
  if (
    !isTimestamp(schedule.startAt) ||
    !isTimestamp(schedule.endAt) ||
    !Number.isSafeInteger(nextIndex + 1)
  ) {
    throw new Error("The next repeating task date is outside the supported range.");
  }

  return {
    ...latest,
    id: makeId(),
    schedule,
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
}