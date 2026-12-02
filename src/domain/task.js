export const TASK_STATUSES = new Set(["open", "completed", "archived"]);

export function createTaskId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export function validateTaskInput({ title, date, startTime, endTime }) {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return { error: "Enter a task title." };
  if (trimmedTitle.length > 160) return { error: "Keep the task title to 160 characters or fewer." };

  const hasDate = Boolean(date);
  const hasStart = Boolean(startTime);
  const hasEnd = Boolean(endTime);
  const scheduleSupplied = hasDate || hasStart || hasEnd;

  if (!scheduleSupplied) {
    return { value: { title: trimmedTitle, schedule: null, targetDate: null } };
  }

  /* Date-only tasks remain unscheduled in "Things to remember" with an optional target date */
  if (hasDate && !hasStart && !hasEnd) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { error: "Enter a valid date." };
    }
    return { value: { title: trimmedTitle, schedule: null, targetDate: date } };
  }

  if (!hasDate || !hasStart || !hasEnd) {
    return { error: "Complete the date, start time and end time, or clear the time fields." };
  }

  const [year, month, day] = date.split("-").map(Number);
  const [startHour, startMinute] = startTime.split(":").map(Number);
  const [endHour, endMinute] = endTime.split(":").map(Number);
  const startAt = new Date(year, month - 1, day, startHour, startMinute).getTime();
  const endAt = new Date(year, month - 1, day, endHour, endMinute).getTime();

  if (!Number.isFinite(startAt) || !Number.isFinite(endAt)) {
    return { error: "Enter a valid date and time." };
  }
  if (endAt <= startAt) {
    return { error: "End time must be later than start time and on the same date." };
  }
  if (new Date(startAt).getDate() !== day || new Date(endAt).getDate() !== day) {
    return { error: "Overnight schedules are not supported." };
  }

  return {
    value: {
      title: trimmedTitle,
      targetDate: null,
      schedule: {
        startAt,
        endAt,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    },
  };
}

export function validateStoredTask(task) {
  return (
    task &&
    typeof task.id === "string" &&
    typeof task.title === "string" &&
    TASK_STATUSES.has(task.status) &&
    typeof task.createdAt === "number" &&
    typeof task.updatedAt === "number" &&
    (task.targetDate === undefined ||
      task.targetDate === null ||
      (typeof task.targetDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(task.targetDate))) &&
    (task.schedule === null ||
      (task.schedule &&
        typeof task.schedule.startAt === "number" &&
        typeof task.schedule.endAt === "number" &&
        typeof task.schedule.timeZone === "string" &&
        task.schedule.endAt > task.schedule.startAt))
  );
}
