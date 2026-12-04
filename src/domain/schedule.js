export function startOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function endOfLocalDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 59, 999).getTime();
}

export function belongsToLocalDate(task, date) {
  if (!task.schedule) return false;
  const start = task.schedule.startAt;
  return start >= startOfLocalDay(date) && start <= endOfLocalDay(date);
}

export function formatLocalTime(timestamp) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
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
 * Formats a future start timestamp into a concise relative countdown
 * ("In X hours and Y minutes") so upcoming items avoid generic labels.
 */
export function formatRelativeTimeUntil(targetMs, nowMs = Date.now()) {
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 1) return "In less than 1 minute";

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const hourText = hours === 1 ? "1 hour" : `${hours} hours`;
  const minuteText = minutes === 1 ? "1 minute" : `${minutes} minutes`;

  if (hours > 0 && minutes > 0) return `In ${hourText} and ${minuteText}`;
  if (hours > 0) return `In ${hourText}`;
  return `In ${minuteText}`;
}

/**
 * Groups chronologically sorted scheduled tasks into route clusters.
 * Tasks that overlap in duration or start within `proximityMs` (default 5 min)
 * of the cluster's anchor start time are grouped as a branch and sub-branches.
 */
export function groupDaylineBranches(sortedTasks, proximityMs = 5 * 60 * 1000) {
  const clusters = [];

  for (const task of sortedTasks) {
    const currentCluster = clusters[clusters.length - 1];
    if (!currentCluster) {
      clusters.push({
        anchorStartAt: task.schedule.startAt,
        maxEndAt: task.schedule.endAt,
        tasks: [task],
      });
      continue;
    }

    const overlapsCluster = task.schedule.startAt < currentCluster.maxEndAt;
    const startsRoughlyTogether =
      Math.abs(task.schedule.startAt - currentCluster.anchorStartAt) <= proximityMs;

    if (overlapsCluster || startsRoughlyTogether) {
      currentCluster.tasks.push(task);
      currentCluster.maxEndAt = Math.max(currentCluster.maxEndAt, task.schedule.endAt);
    } else {
      clusters.push({
        anchorStartAt: task.schedule.startAt,
        maxEndAt: task.schedule.endAt,
        tasks: [task],
      });
    }
  }

  return clusters.map((cluster) => cluster.tasks);
}

/**
 * Returns local minutes elapsed since 00:00 on the timestamp's local date.
 */
export function minutesSinceStartOfDay(timestamp) {
  const date = new Date(timestamp);
  return date.getHours() * 60 + date.getMinutes();
}

/**
 * Adds `deltaMinutes` to a "HH:MM" string, clamped to "23:59" so proposed
 * durations from the Calendar grid stay on the same local date.
 */
export function addMinutesToTimeInput(timeValue, deltaMinutes = 30) {
  const [hours, minutes] = timeValue.split(":").map(Number);
  const total = Math.min(23 * 60 + 59, Math.max(0, hours * 60 + minutes + deltaMinutes));
  const nextHours = String(Math.floor(total / 60)).padStart(2, "0");
  const nextMinutes = String(total % 60).padStart(2, "0");
  return `${nextHours}:${nextMinutes}`;
}

/**
 * Returns the 7 local Date objects (Monday through Sunday) for the week
 * containing `anchorDate`.
 */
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
 * vertical timeline, plus cluster stack indices for narrow-screen overlap stacks.
 */
export function computeOverlapLanes(scheduledTasks) {
  const sorted = [...scheduledTasks].sort((a, b) =>
    (a.schedule.startAt - b.schedule.startAt) ||
    (a.schedule.endAt - b.schedule.endAt) ||
    (a.createdAt - b.createdAt),
  );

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
