import { FOCUS_OUTCOME_COMPLETED, FOCUS_OUTCOME_ENDED_EARLY } from "./focus-session.js";

export function startOfLocalDayMs(value) {
  const date = value instanceof Date ? value : new Date(value);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function addLocalDays(startMs, days) {
  const date = new Date(startMs);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime();
}

function sessionIsInRange(session, startAt, endAt) {
  return session.endedAt >= startAt && session.endedAt < endAt;
}

function taskIsCompletedInRange(task, startAt, endAt) {
  return (
    Number.isFinite(task.completedAt) &&
    task.completedAt >= startAt &&
    task.completedAt < endAt &&
    (task.status === "completed" || task.status === "archived")
  );
}

function summarizeSessions(sessions) {
  let actualSeconds = 0;
  let finished = 0;
  let endedEarly = 0;
  for (const session of sessions) {
    actualSeconds += session.actualSeconds;
    if (session.outcome === FOCUS_OUTCOME_COMPLETED) finished += 1;
    if (session.outcome === FOCUS_OUTCOME_ENDED_EARLY) endedEarly += 1;
  }
  return {
    focusMinutes: Math.round(actualSeconds / 60),
    actualSeconds,
    finishedSessions: finished,
    endedEarlySessions: endedEarly,
    sessionCount: sessions.length,
  };
}

export function focusMinutesForDays(sessions, days, now = Date.now()) {
  const endAt = addLocalDays(startOfLocalDayMs(now), 1);
  const startAt = addLocalDays(endAt, -days);
  const scoped = sessions.filter((session) => sessionIsInRange(session, startAt, endAt));
  return summarizeSessions(scoped).focusMinutes;
}

/**
 * Pure Review aggregation. Focus time is attributed to the local day on which
 * a session ended; tasks are counted by completedAt. Only stored records are
 * used; empty days stay in the history as empty days.
 */
export function summarizeActivity({ tasks, sessions, days = 7, now = Date.now() }) {
  const safeDays = Number.isInteger(days) && days >= 1 && days <= 365 ? days : 7;
  const todayStart = startOfLocalDayMs(now);
  const periodEnd = addLocalDays(todayStart, 1);
  const periodStart = addLocalDays(periodEnd, -safeDays);

  const scopedSessions = sessions.filter((session) =>
    sessionIsInRange(session, periodStart, periodEnd),
  );
  const scopedTasks = tasks.filter((task) =>
    taskIsCompletedInRange(task, periodStart, periodEnd),
  );
  const totals = summarizeSessions(scopedSessions);

  const history = [];
  for (let index = 0; index < safeDays; index += 1) {
    const dayStart = addLocalDays(periodStart, index);
    const dayEnd = addLocalDays(dayStart, 1);
    const daySessions = sessions.filter((session) =>
      sessionIsInRange(session, dayStart, dayEnd),
    );
    const daySummary = summarizeSessions(daySessions);
    const completedTasks = tasks.filter((task) =>
      taskIsCompletedInRange(task, dayStart, dayEnd),
    ).length;
    history.push({
      dayStart,
      dayEnd,
      completedTasks,
      ...daySummary,
    });
  }

  return {
    days: safeDays,
    periodStart,
    periodEnd,
    focusMinutes: totals.focusMinutes,
    finishedSessions: totals.finishedSessions,
    endedEarlySessions: totals.endedEarlySessions,
    sessionCount: totals.sessionCount,
    completedTasks: scopedTasks.length,
    focusMinutes7Days: focusMinutesForDays(sessions, 7, now),
    focusMinutes30Days: focusMinutesForDays(sessions, 30, now),
    history,
  };
}
