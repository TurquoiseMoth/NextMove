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
