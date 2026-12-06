export function startOfLocalDay(date) {
  const localDate = date instanceof Date ? date : new Date(date);
  return new Date(localDate.getFullYear(), localDate.getMonth(), localDate.getDate()).getTime();
}

export function endOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime();
}

export function isSameLocalDay(a, b) {
  return startOfLocalDay(a) === startOfLocalDay(b);
}

export function belongsToLocalDate(task, date) {
  if (!task?.schedule) return false;
  const start = task.schedule.startAt;
  return start >= startOfLocalDay(date) && start <= endOfLocalDay(date);
}

export function formatLocalTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(timestamp);
}

export function formatLocalDateInput(timestamp) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatLocalTimeInput(timestamp) {
  const date = new Date(timestamp);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

export function localDateTimeToTimestamp(dateValue, timeValue) {
  if (!dateValue || !timeValue) return null;
  const [year, month, day] = dateValue.split("-").map(Number);
  const [hours, minutes] = timeValue.split(":").map(Number);
  return new Date(year, month - 1, day, hours, minutes).getTime();
}

/**
 * Formats the time until a future start as a concise countdown so the
 * Next Move row states a fact rather than a generic label.
 */
export function formatRelativeTimeUntil(targetMs, nowMs = Date.now()) {
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 1) return "In less than 1 minute";

  if (totalMinutes >= 24 * 60) {
    const days = Math.floor(totalMinutes / (24 * 60));
    const remainderHours = Math.floor((totalMinutes % (24 * 60)) / 60);
    const dayText = days === 1 ? "1 day" : `${days} days`;
    if (remainderHours === 0) return `In ${dayText}`;
    const hourText = remainderHours === 1 ? "1 hour" : `${remainderHours} hours`;
    return `In ${dayText} and ${hourText}`;
  }

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const hourText = hours === 1 ? "1 hour" : `${hours} hours`;
  const minuteText = minutes === 1 ? "1 minute" : `${minutes} minutes`;

  if (hours > 0 && minutes > 0) return `In ${hourText} and ${minuteText}`;
  if (hours > 0) return `In ${hourText}`;
  return `In ${minuteText}`;
}

/**
 * Sorts scheduled tasks chronologically, breaking equal starts by creation
 * time so two tasks at the same minute keep a stable order.
 */
export function sortScheduledTasks(taskList) {
  return [...taskList].sort((a, b) => {
    const startDifference = a.schedule.startAt - b.schedule.startAt;
    return startDifference || a.createdAt - b.createdAt;
  });
}

/**
 * Spec 2.1 Next Move selection:
 * 1. active open task with the earliest startAt;
 * 2. otherwise earliest future open task;
 * 3. otherwise earliest past-due open task;
 * 4. otherwise null ("No open scheduled tasks").
 */
export function chooseNextMove(openScheduledTasks, now = Date.now()) {
  const sorted = sortScheduledTasks(
    openScheduledTasks.filter((task) => task.status === "open" && task.schedule),
  );

  const active = sorted.find(
    (task) => task.schedule.startAt <= now && now < task.schedule.endAt,
  );
  if (active) return { task: active, state: "active", label: "In progress" };

  const future = sorted.find((task) => task.schedule.startAt > now);
  if (future) {
    return {
      task: future,
      state: "future",
      label: formatRelativeTimeUntil(future.schedule.startAt, now),
    };
  }

  const past = sorted.find((task) => task.schedule.endAt <= now);
  if (past) return { task: past, state: "past", label: "Past due" };

  return null;
}

/**
 * Visual/accessible state for a scheduled task in the Dayline:
 * completed, active (contains now), past, or upcoming.
 */
export function scheduledTaskState(task, now = Date.now()) {
  if (task.status === "completed") return "completed";
  if (task.status === "archived") return "archived";
  if (task.schedule.startAt <= now && now < task.schedule.endAt) return "active";
  if (task.schedule.endAt <= now) return "past";
  return "upcoming";
}

export function formatLocalDateLong(date) {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(date);
}

export function minutesSinceStartOfDay(timestamp) {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
}

export function addMinutesToTimeInput(timeValue, deltaMinutes = 30) {
  const [hours, minutes] = timeValue.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, Math.max(0, hours * 60 + minutes + deltaMinutes));
  const nextHours = String(Math.floor(total / 60)).padStart(2, "0");
  const nextMinutes = String(total % 60).padStart(2, "0");
  return `${nextHours}:${nextMinutes}`;
}

export function getWeekDates(anchorDate) {
  const base = new Date(anchorDate.getFullYear(), anchorDate.getMonth(), anchorDate.getDate());
  const dayOfWeek = base.getDay();
  const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const monday = new Date(base.getFullYear(), base.getMonth(), base.getDate() + mondayOffset);
  return Array.from({ length: 7 }, (_, index) =>
    new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index),
  );
}

/**
 * Assigns non-overlapping lane indices for concurrent tasks in a single-day
 * vertical timeline.
 */
export function computeOverlapLanes(scheduledTasks) {
  const sorted = sortScheduledTasks(scheduledTasks);

  const clusters = [];
  for (const task of sorted) {
    const current = clusters[clusters.length - 1];
    if (!current || task.schedule.startAt >= current.maxEndAt) {
      clusters.push({ maxEndAt: task.schedule.endAt, items: [task] });
    } else {
      current.items.push(task);
      current.maxEndAt = Math.max(current.maxEndAt, task.schedule.endAt);
    }
  }

  const placements = [];
  for (const cluster of clusters) {
    const laneEndTimes = [];
    const clusterPlacements = [];

    cluster.items.forEach((task, stackIndex) => {
      let laneIndex = laneEndTimes.findIndex((endAt) => endAt <= task.schedule.startAt);
      if (laneIndex === -1) {
        laneIndex = laneEndTimes.length;
        laneEndTimes.push(task.schedule.endAt);
      } else {
        laneEndTimes[laneIndex] = task.schedule.endAt;
      }

      clusterPlacements.push({
        task,
        startMinutes: minutesSinceStartOfDay(task.schedule.startAt),
        endMinutes: Math.max(
          minutesSinceStartOfDay(task.schedule.startAt) + 1,
          minutesSinceStartOfDay(task.schedule.endAt),
        ),
        laneIndex,
        stackIndex,
      });
    });

    const laneCount = Math.max(1, laneEndTimes.length);
    for (const item of clusterPlacements) {
      placements.push({ ...item, laneCount });
    }
  }

  return placements;
}
