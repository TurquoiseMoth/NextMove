export const TASK_STATUSES = new Set(["open", "completed", "archived"]);
export const MAX_TITLE_LENGTH = 160;

const TASK_FIELDS = new Set([
  "id",
  "title",
  "status",
  "schedule",
  "recurrence",
  "createdAt",
  "updatedAt",
  "completedAt",
]);

const ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function createTaskId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `task-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function isTimestamp(value) {
  return Number.isFinite(value) && value >= 0 && value <= 8.64e15;
}

function parseLocalDateParts(dateValue) {
  const match = typeof dateValue === "string" ? dateValue.match(DATE_PATTERN) : null;
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

function parseLocalTimeParts(timeValue) {
  const match = typeof timeValue === "string" ? timeValue.match(TIME_PATTERN) : null;
  if (!match) return null;
  return { hours: Number(match[1]), minutes: Number(match[2]) };
}

/**
 * Validates capture input. A schedule is all-or-nothing: either no date/time
 * fields are provided (Inbox task) or all three describe one local date.
 */
export function validateTaskInput({ title, date, startTime, endTime }) {
  const trimmedTitle = typeof title === "string" ? title.trim() : "";
  if (!trimmedTitle) return { error: "Enter a task title." };
  if (trimmedTitle.length > MAX_TITLE_LENGTH) {
    return { error: `Keep the task title to ${MAX_TITLE_LENGTH} characters or fewer.` };
  }

  const dateValue = date ? String(date) : "";
  const startValue = startTime ? String(startTime) : "";
  const endValue = endTime ? String(endTime) : "";
  const suppliedCount = [dateValue, startValue, endValue].filter(Boolean).length;

  if (suppliedCount === 0) {
    return { value: { title: trimmedTitle, schedule: null } };
  }

  if (suppliedCount !== 3) {
    return {
      error: "Complete the date, start time and end time, or clear all three fields.",
    };
  }

  const dateParts = parseLocalDateParts(dateValue);
  const startParts = parseLocalTimeParts(startValue);
  const endParts = parseLocalTimeParts(endValue);
  if (!dateParts || !startParts || !endParts) {
    return { error: "Enter a valid date and time." };
  }

  const startAt = new Date(
    dateParts.year,
    dateParts.month - 1,
    dateParts.day,
    startParts.hours,
    startParts.minutes,
  ).getTime();
  const endAt = new Date(
    dateParts.year,
    dateParts.month - 1,
    dateParts.day,
    endParts.hours,
    endParts.minutes,
  ).getTime();

  if (!isTimestamp(startAt) || !isTimestamp(endAt)) {
    return { error: "Enter a valid date and time." };
  }
  if (endAt <= startAt) {
    return {
      error: "End time must be later than start time and remain on the selected date.",
    };
  }

  const startDate = new Date(startAt);
  const endDate = new Date(endAt);
  if (
    startDate.getFullYear() !== dateParts.year ||
    startDate.getMonth() !== dateParts.month - 1 ||
    startDate.getDate() !== dateParts.day ||
    endDate.getFullYear() !== dateParts.year ||
    endDate.getMonth() !== dateParts.month - 1 ||
    endDate.getDate() !== dateParts.day
  ) {
    return { error: "Overnight schedules are not supported. End time must be on the same date." };
  }

  return {
    value: {
      title: trimmedTitle,
      schedule: {
        startAt,
        endAt,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      },
    },
  };
}

function hasValidScheduleShape(schedule) {
  if (!isPlainObject(schedule)) return false;
  const keys = Object.keys(schedule);
  if (
    keys.length !== 3 ||
    !keys.includes("startAt") ||
    !keys.includes("endAt") ||
    !keys.includes("timeZone")
  ) {
    return false;
  }
  return (
    isTimestamp(schedule.startAt) &&
    isTimestamp(schedule.endAt) &&
    schedule.endAt > schedule.startAt &&
    typeof schedule.timeZone === "string" &&
    schedule.timeZone.length > 0 &&
    schedule.timeZone.length <= 64
  );
}

export function isValidTaskRecurrence(recurrence) {
  if (!isPlainObject(recurrence)) return false;
  const keys = Object.keys(recurrence);
  return (
    keys.length === 5 &&
    keys.includes("seriesId") &&
    keys.includes("interval") &&
    keys.includes("unit") &&
    keys.includes("index") &&
    keys.includes("nextIndex") &&
    typeof recurrence.seriesId === "string" &&
    ID_PATTERN.test(recurrence.seriesId) &&
    Number.isInteger(recurrence.interval) &&
    recurrence.interval >= 1 &&
    recurrence.interval <= 365 &&
    (recurrence.unit === "day" || recurrence.unit === "week") &&
    Number.isInteger(recurrence.index) &&
    recurrence.index >= 0 &&
    recurrence.index <= 1_000_000_000 &&
    Number.isInteger(recurrence.nextIndex) &&
    recurrence.nextIndex > recurrence.index &&
    recurrence.nextIndex <= 1_000_000_000
  );
}

/**
 * Validates a stored task. `strict` additionally rejects unknown top-level
 * fields and non-canonical state combinations; used for imports.
 */
export function validateStoredTask(task, { strict = false } = {}) {
  if (!isPlainObject(task)) return false;
  if (strict && Object.keys(task).some((key) => !TASK_FIELDS.has(key))) return false;

  if (typeof task.id !== "string" || !ID_PATTERN.test(task.id)) return false;
  if (typeof task.title !== "string") return false;
  const title = task.title.trim();
  if (!title || title.length > MAX_TITLE_LENGTH) return false;
  if (strict && title !== task.title) return false;

  if (!TASK_STATUSES.has(task.status)) return false;
  if (!isTimestamp(task.createdAt) || !isTimestamp(task.updatedAt)) return false;

  if (task.schedule !== null && !hasValidScheduleShape(task.schedule)) return false;
  if (
    task.recurrence !== undefined &&
    task.recurrence !== null &&
    (!hasValidScheduleShape(task.schedule) || !isValidTaskRecurrence(task.recurrence))
  ) {
    return false;
  }

  if (task.completedAt !== null && task.completedAt !== undefined) {
    if (!isTimestamp(task.completedAt)) return false;
  }
  if (strict) {
    if (!Object.hasOwn(task, "completedAt")) return false;
    if (task.status === "open" && task.completedAt !== null) return false;
    if (task.status === "completed" && !isTimestamp(task.completedAt)) return false;
  }
  return true;
}

/**
 * Converts records written by earlier builds into the canonical shape.
 * A legacy `targetDate` (date-only pseudo-schedule) is dropped: release 1
 * only stores scheduled or unscheduled tasks. Returns null when unreadable.
 */
export function normalizeStoredTask(task) {
  if (!isPlainObject(task)) return null;
  const normalized = {
    id: task.id,
    title: typeof task.title === "string" ? task.title.trim() : task.title,
    status: task.status,
    schedule: task.schedule ?? null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt ?? null,
  };
  if (Object.hasOwn(task, "recurrence")) {
    normalized.recurrence = task.recurrence === null ? null : { ...task.recurrence };
  }
  return validateStoredTask(normalized) ? normalized : null;
}

export function normalizeImportedTask(task, { legacy = false } = {}) {
  if (!isPlainObject(task)) return null;
  if (!legacy) {
    return validateStoredTask(task, { strict: true }) ? canonicalTask(task) : null;
  }
  const normalized = normalizeStoredTask(task);
  return normalized;
}

export function canonicalTask(task) {
  const canonical = {
    id: task.id,
    title: task.title,
    status: task.status,
    schedule: task.schedule
      ? {
          startAt: task.schedule.startAt,
          endAt: task.schedule.endAt,
          timeZone: task.schedule.timeZone,
        }
      : null,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt ?? null,
  };
  if (Object.hasOwn(task, "recurrence")) {
    canonical.recurrence = task.recurrence === null ? null : { ...task.recurrence };
  }
  return canonical;
}
