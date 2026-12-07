import {
  deleteTask,
  deleteTaskSeries,
  getAllTasks,
  getAllTasksWithReport,
  saveTasks,
  saveTask,
} from "./src/data/task-repository.js";
import { getSetting, setSetting } from "./src/data/settings-repository.js";
import { getFocusSessions } from "./src/data/focus-repository.js";
import { replaceAllData } from "./src/data/backup-repository.js";
import { createTaskId, validateTaskInput } from "./src/domain/task.js";
import {
  createNextRecurringTaskOccurrence,
  createRecurringTaskBatch,
  RECURRING_TASK_FUTURE_COUNT,
} from "./src/domain/task-recurrence.js";
import {
  belongsToLocalDate,
  chooseNextMove,
  formatLocalDateInput,
  formatLocalTime,
  formatLocalTimeInput,
  formatRelativeTimeUntil,
  scheduledTaskState,
  sortScheduledTasks,
  startOfLocalDay,
} from "./src/domain/schedule.js";
import {
  renderCalendar,
  scrollCalendarToInitialPosition,
} from "./src/features/calendar/calendar-view.js";
import { createFocusController } from "./src/features/focus/focus-controller.js";
import { createReviewView } from "./src/features/review/review-view.js";
import { createSignalRunController } from "./src/features/signal-run/signal-run-controller.js";
import {
  MAX_BACKUP_BYTES,
  buildBackupPayload,
  parseBackupText,
  summarizeBackup,
} from "./src/services/backup-service.js";
import {
  isSoundEnabled,
  loadSoundPreference,
  setSoundPreference,
  subscribeSoundPreference,
} from "./src/services/preferences-service.js";
import { prepareAudio } from "./src/services/audio-service.js";

const appShell = document.querySelector("#app-shell");
const sidebarToggle = document.querySelector("#sidebar-toggle");
const sidebarReopen = document.querySelector("#sidebar-reopen");
const tabButtons = document.querySelectorAll("[data-tab]");
const panels = document.querySelectorAll("[data-panel]");
const liveRegion = document.querySelector("#live-region");
const storageBanner = document.querySelector("#storage-banner");
const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

let tasks = [];
let displayedDate = new Date();
let editingTaskId = null;
let openingControl = null;
let settingsReturnFocus = null;
let undoSnapshot = null;
let undoTimer = null;
const completionLocks = new Set();
let lastRenderedMinute = null;
let currentThemePreference = "system";
let pendingImport = null;
let importReturnFocus = null;
let serviceWorkerRegistration = null;
let updateReloadRequested = false;
let focusController = null;
let reviewView = null;
let signalRunController = null;

/* ------------------------------------------------------------------ */
/* Shared feedback                                                      */
/* ------------------------------------------------------------------ */

function announce(message) {
  liveRegion.textContent = "";
  window.requestAnimationFrame(() => {
    liveRegion.textContent = message;
  });
}

function showStorageError(message) {
  storageBanner.textContent = message;
  storageBanner.hidden = false;
  announce(message);
}

function clearStorageError() {
  storageBanner.hidden = true;
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function createCheckSvg() {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "m5.5 12.5 4.2 4.2L18.5 7.5");
  icon.append(path);
  return icon;
}

function createDeleteSvg() {
  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute(
    "d",
    "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3",
  );
  icon.append(path);
  return icon;
}

/* ------------------------------------------------------------------ */
/* Navigation                                                           */
/* ------------------------------------------------------------------ */

function setTab(tabName) {
  const currentTab = [...panels].find((panel) => !panel.hidden)?.dataset.panel;
  if (currentTab === "game" && tabName !== "game") {
    signalRunController?.onNavigateAway();
  }
  panels.forEach((panel) => {
    const active = panel.dataset.panel === tabName;
    panel.hidden = !active;
    panel.classList.toggle("is-active", active);
  });
  document.body.classList.toggle("is-game-open", tabName === "game");
  tabButtons.forEach((button) => {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const viewName = tabName === "game" ? "Signal Run" : tabName.charAt(0).toUpperCase() + tabName.slice(1);
  document.title = `${viewName} — NextMove`;
  announce(`${viewName} view opened`);
  if (tabName === "calendar") {
    window.requestAnimationFrame(() => {
      scrollCalendarToInitialPosition({ tasks, displayedDate });
    });
  }
  if (tabName === "focus") focusController?.render();
  if (tabName === "review") void reviewView?.render();
  if (tabName === "game") signalRunController?.render();
}

tabButtons.forEach((button) =>
  button.addEventListener("click", () => setTab(button.dataset.tab)),
);
document.querySelectorAll("[data-open-game]").forEach((button) => {
  button.addEventListener("click", () => setTab("game"));
});

function closeSidebar() {
  appShell.classList.add("is-sidebar-closed");
  sidebarToggle.setAttribute("aria-expanded", "false");
  sidebarReopen.hidden = false;
  sidebarReopen.focus();
  announce("Sidebar closed");
}

function openSidebar() {
  appShell.classList.remove("is-sidebar-closed");
  sidebarToggle.setAttribute("aria-expanded", "true");
  sidebarReopen.hidden = true;
  sidebarToggle.focus();
  announce("Sidebar opened");
}

sidebarToggle.addEventListener("click", closeSidebar);
sidebarReopen.addEventListener("click", openSidebar);

/* ------------------------------------------------------------------ */
/* Theme                                                                */
/* ------------------------------------------------------------------ */

function updateThemeButtons(preference) {
  document.querySelectorAll(".theme-option").forEach((button) => {
    const active = button.dataset.themeValue === preference;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function applyTheme(preference) {
  const safePreference = ["system", "light", "dark"].includes(preference)
    ? preference
    : "system";
  currentThemePreference = safePreference;
  const resolved =
    safePreference === "system" ? (mediaQuery.matches ? "dark" : "light") : safePreference;
  document.documentElement.dataset.theme = resolved;
  updateThemeButtons(safePreference);
  document
    .querySelector('meta[name="theme-color"]')
    .setAttribute("content", resolved === "dark" ? "#151916" : "#F5F4EF");
}

async function initializeTheme() {
  let preference = await getSetting("theme");
  if (!["system", "light", "dark"].includes(preference)) {
    const legacy = localStorage.getItem("nextmove-theme");
    preference = legacy === "light" || legacy === "dark" ? legacy : "system";
    await setSetting("theme", preference);
    localStorage.removeItem("nextmove-theme");
  }
  applyTheme(preference);

  document.querySelector("#theme-segmented").addEventListener("click", async (event) => {
    const button = event.target.closest(".theme-option");
    if (!button) return;
    const next = button.dataset.themeValue;
    if (!["system", "light", "dark"].includes(next)) return;
    const previous = currentThemePreference;
    applyTheme(next);
    try {
      await setSetting("theme", next);
      announce(`Theme set to ${next}`);
    } catch {
      applyTheme(previous);
      showStorageError("The theme changed for this session, but the preference could not be saved.");
    }
  });
}

mediaQuery.addEventListener("change", () => {
  if (currentThemePreference === "system") applyTheme("system");
});

/* ------------------------------------------------------------------ */
/* Date header and clock                                                */
/* ------------------------------------------------------------------ */

const dateHeading = document.querySelector("#today-heading");
const dayName = document.querySelector("#day-name");
const jumpTodayButton = document.querySelector("#jump-today");
const dateFormatter = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });
const dayFormatter = new Intl.DateTimeFormat(undefined, { weekday: "long" });

function renderDate() {
  dateHeading.textContent = dateFormatter.format(displayedDate);
  dayName.textContent = dayFormatter.format(displayedDate);
  const isToday = startOfLocalDay(displayedDate) === startOfLocalDay(new Date());
  jumpTodayButton.hidden = isToday;
}

function moveDisplayedDate(deltaDays) {
  displayedDate.setDate(displayedDate.getDate() + deltaDays);
  render();
}

document.querySelector("#previous-day").addEventListener("click", () => moveDisplayedDate(-1));
document.querySelector("#next-day").addEventListener("click", () => moveDisplayedDate(1));
jumpTodayButton.addEventListener("click", () => {
  displayedDate = new Date();
  render();
});

function selectCalendarDate(nextDate, shouldScroll = true) {
  displayedDate = new Date(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate());
  render();
  if (shouldScroll) {
    window.requestAnimationFrame(() => {
      scrollCalendarToInitialPosition({ tasks, displayedDate });
    });
  }
}

document.querySelector("#calendar-prev-day").addEventListener("click", () => {
  const prev = new Date(displayedDate);
  prev.setDate(prev.getDate() - 1);
  selectCalendarDate(prev, true);
});
document.querySelector("#calendar-next-day").addEventListener("click", () => {
  const next = new Date(displayedDate);
  next.setDate(next.getDate() + 1);
  selectCalendarDate(next, true);
});
document.querySelector("#calendar-jump-today").addEventListener("click", () => {
  selectCalendarDate(new Date(), true);
});
document.querySelector("#calendar-date-picker").addEventListener("change", (event) => {
  const value = event.target.value;
  if (!value) return;
  const [year, month, day] = value.split("-").map(Number);
  if (year && month && day) {
    selectCalendarDate(new Date(year, month - 1, day), true);
  }
});

function tickClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const timeElement = document.querySelector("#current-time");
  if (timeElement) {
    timeElement.textContent = `${hh}:${mm}`;
    timeElement.dateTime = `${hh}:${mm}`;
    timeElement.setAttribute("aria-label", `Current time ${hh}:${mm}`);
  }

  const currentMinuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${hh}-${mm}`;
  if (lastRenderedMinute !== null && lastRenderedMinute !== currentMinuteKey) {
    render();
  }
  lastRenderedMinute = currentMinuteKey;
}

/* ------------------------------------------------------------------ */
/* Today: Next Move, Dayline, Inbox                                     */
/* ------------------------------------------------------------------ */

function formatRange(task) {
  return `${formatLocalTime(task.schedule.startAt)}–${formatLocalTime(task.schedule.endAt)}`;
}

function openScheduledTasksForDisplayedDate() {
  return sortScheduledTasks(
    tasks.filter(
      (task) =>
        task.status === "open" &&
        task.schedule &&
        belongsToLocalDate(task, displayedDate),
    ),
  );
}

function renderNextMove() {
  const container = document.querySelector("#next-move-task");
  container.replaceChildren();
  const selection = chooseNextMove(openScheduledTasksForDisplayedDate());

  if (!selection) {
    container.append(makeElement("p", "next-move-empty", "No open scheduled tasks"));
    return;
  }

  const details = makeElement("div", "next-move-details");
  const label = makeElement("p", `state-label is-${selection.state}`);
  const dot = makeElement("span", "state-dot");
  dot.setAttribute("aria-hidden", "true");
  label.append(dot, document.createTextNode(` ${selection.label}`));
  details.append(label, makeElement("h2", "next-move-title", selection.task.title));

  const time = makeElement("time", "next-move-time", formatRange(selection.task));
  time.dateTime = new Date(selection.task.schedule.startAt).toISOString();
  container.append(details, time);
}

function buildCheckButton(task) {
  const isCompleted = task.status === "completed";
  const check = makeElement("button", `check-button${isCompleted ? " is-checked" : ""}`);
  check.type = "button";
  check.setAttribute("aria-label", `${isCompleted ? "Reopen" : "Complete"}: ${task.title}`);
  if (isCompleted) check.append(createCheckSvg());
  check.addEventListener("click", () => void toggleCompletion(task));
  return check;
}

function buildRowDeleteButton(task) {
  const button = makeElement("button", "row-delete-button");
  button.type = "button";
  button.setAttribute(
    "aria-label",
    task.recurrence ? `Manage repeating task ${task.title}` : `Delete ${task.title}`,
  );
  button.title = task.recurrence ? "Delete this occurrence or its series" : "Delete task";
  button.append(createDeleteSvg());
  button.addEventListener("click", (event) => {
    if (task.recurrence) openTaskDialog(task, event.currentTarget);
    else void permanentlyDelete(task, true);
  });
  return button;
}

function buildDaylineItem(task, { isCompletedSection = false, marker = "upcoming", now }) {
  const item = makeElement(
    "li",
    `dayline-item is-${marker}${isCompletedSection ? " is-completed" : ""}`,
  );
  if (task.status === "completed") item.classList.add("is-completed");

  const waypoint = makeElement("span", "waypoint");
  waypoint.setAttribute("aria-hidden", "true");
  if (marker === "current" || marker === "next") {
    waypoint.append(makeElement("span", "waypoint-core"));
  }
  const time = makeElement("time", "dayline-time", formatLocalTime(task.schedule.startAt));
  time.dateTime = new Date(task.schedule.startAt).toISOString();

  const row = makeElement("article", "task-row");
  const title = makeElement("button", "task-title", task.title);
  title.type = "button";
  title.setAttribute("aria-label", `Edit ${task.title}`);
  title.addEventListener("click", (event) => openTaskDialog(task, event.currentTarget));

  let statusText;
  if (task.status === "completed") {
    statusText = `Completed · ${formatRange(task)}`;
  } else if (marker === "current" || marker === "active") {
    statusText = `In progress · ${formatRange(task)}`;
  } else if (marker === "past") {
    statusText = `Past due · ${formatRange(task)}`;
  } else {
    statusText = `${formatRelativeTimeUntil(task.schedule.startAt, now)} · ${formatRange(task)}`;
  }

  if (task.recurrence) {
    const pattern =
      task.recurrence.unit === "day"
        ? `every ${task.recurrence.interval} ${task.recurrence.interval === 1 ? "day" : "days"}`
        : `every ${task.recurrence.interval} ${task.recurrence.interval === 1 ? "week" : "weeks"}`;
    statusText += ` · Repeats ${pattern}`;
  }
  const status = makeElement("span", "task-state", statusText);
  const del = buildRowDeleteButton(task);
  const check = buildCheckButton(task);

  row.append(title, status, del, check);
  item.append(waypoint, time, row);
  return item;
}

function renderDayline(nextMoveSelection) {
  const list = document.querySelector("#dayline");
  list.replaceChildren();

  const scheduled = tasks.filter(
    (task) => task.status !== "archived" && task.schedule && belongsToLocalDate(task, displayedDate),
  );
  const sorted = sortScheduledTasks(scheduled);
  const openTasks = sorted.filter((task) => task.status === "open");
  const completedTasks = sorted.filter((task) => task.status === "completed");

  const countParts = [`${openTasks.length} open`];
  if (completedTasks.length) countParts.push(`${completedTasks.length} completed`);
  document.querySelector("#dayline-count").textContent =
    sorted.length === 0 ? "0 tasks" : countParts.join(" · ");

  if (!sorted.length) {
    list.append(makeElement("li", "dayline-empty", "No scheduled tasks for this day."));
    return;
  }

  if (!openTasks.length) {
    list.append(
      makeElement(
        "li",
        "dayline-empty dayline-empty-open",
        "No open scheduled tasks for this day.",
      ),
    );
  }

  const now = Date.now();
  for (const task of openTasks) {
    const state = scheduledTaskState(task, now);
    let marker = state;
    if (nextMoveSelection?.task.id === task.id) {
      marker =
        nextMoveSelection.state === "active"
          ? "current"
          : nextMoveSelection.state === "future"
            ? "next"
            : nextMoveSelection.state;
    }
    list.append(buildDaylineItem(task, { marker, now }));
  }

  if (completedTasks.length) {
    const heading = makeElement("li", "dayline-group-heading");
    heading.append(makeElement("h3", "", `Completed (${completedTasks.length})`));
    list.append(heading);
    for (const task of completedTasks) {
      list.append(buildDaylineItem(task, { isCompletedSection: true, marker: "completed", now }));
    }
  }
}

function renderInbox() {
  const list = document.querySelector("#inbox-list");
  list.replaceChildren();
  const inbox = tasks
    .filter((task) => task.status === "open" && task.schedule === null)
    .sort((a, b) => b.createdAt - a.createdAt);

  document.querySelector("#inbox-count").textContent = `${inbox.length} open`;

  if (!inbox.length) {
    list.append(makeElement("li", "inbox-empty", "Nothing waiting in the Inbox."));
    return;
  }

  inbox.forEach((task) => {
    const item = makeElement("li", "inbox-item");
    item.dataset.taskId = task.id;

    const title = makeElement("button", "task-title", task.title);
    title.type = "button";
    title.setAttribute("aria-label", `Edit ${task.title}`);
    title.addEventListener("click", (event) => openTaskDialog(task, event.currentTarget));

    item.append(
      title,
      makeElement("span", "unscheduled-label", "Unscheduled"),
      buildRowDeleteButton(task),
      buildCheckButton(task),
    );
    list.append(item);
  });
}

function render() {
  const nextMoveSelection = chooseNextMove(openScheduledTasksForDisplayedDate());
  renderNextMove();
  renderDayline(nextMoveSelection);
  renderInbox();
  renderDate();
  renderCalendar({
    tasks,
    displayedDate,
    onSelectDate: (dateObj) => selectCalendarDate(dateObj, true),
    onOpenTaskDialog: openTaskDialog,
  });
}

/* ------------------------------------------------------------------ */
/* Task mutations                                                       */
/* ------------------------------------------------------------------ */

async function toggleCompletion(task) {
  if (completionLocks.has(task.id)) return;
  completionLocks.add(task.id);
  const now = Date.now();
  const completing = task.status !== "completed";
  const updated = completing
    ? { ...task, status: "completed", completedAt: now, updatedAt: now }
    : { ...task, status: "open", completedAt: null, updatedAt: now };

  try {
    let updatedTasks = [updated];
    let addedNextOccurrence = false;
    if (completing && task.recurrence) {
      const seriesTasks = tasks
        .filter((item) => item.recurrence?.seriesId === task.recurrence.seriesId)
        .map((item) => (item.id === task.id ? updated : item));
      const next = createNextRecurringTaskOccurrence(seriesTasks, updated, now);
      if (next) {
        updatedTasks = [...next.updates, next.task];
        addedNextOccurrence = true;
      }
    }
    if (updatedTasks.length === 1) await saveTask(updated);
    else await saveTasks(updatedTasks);
    const savedById = new Map(updatedTasks.map((item) => [item.id, item]));
    tasks = tasks.map((item) => savedById.get(item.id) ?? item);
    for (const item of updatedTasks) {
      if (!tasks.some((existing) => existing.id === item.id)) tasks.push(item);
    }
    render();
    if (settingsDialog.open) renderArchived();
    clearStorageError();
    announce(
      completing
        ? addedNextOccurrence
          ? "Task completed. The next repeating task was added."
          : "Task completed"
        : "Task reopened",
    );
  } catch (error) {
    showStorageError(error.message || "The task state could not be saved.");
  } finally {
    completionLocks.delete(task.id);
  }
}

async function permanentlyDelete(task, allowUndo) {
  try {
    await deleteTask(task.id);
    tasks = tasks.filter((item) => item.id !== task.id);
    if (taskDialog.open) closeTaskDialog();
    render();
    if (settingsDialog.open) renderArchived();
    clearStorageError();
    announce("Task deleted");
    if (allowUndo) showUndo(task);
  } catch (error) {
    showStorageError(error.message || "The task could not be deleted.");
  }
}

function showUndo(snapshot) {
  window.clearTimeout(undoTimer);
  undoSnapshot = snapshot;
  const toast = document.querySelector("#undo-toast");
  document.querySelector("#undo-message").textContent = `Deleted "${snapshot.title}"`;
  toast.hidden = false;
  undoTimer = window.setTimeout(() => {
    toast.hidden = true;
    undoSnapshot = null;
  }, 6000);
}

document.querySelector("#undo-delete").addEventListener("click", async () => {
  if (!undoSnapshot) return;
  const snapshot = undoSnapshot;
  try {
    await saveTask(snapshot);
    tasks = [snapshot, ...tasks.filter((item) => item.id !== snapshot.id)];
    document.querySelector("#undo-toast").hidden = true;
    window.clearTimeout(undoTimer);
    undoSnapshot = null;
    render();
    if (settingsDialog.open) renderArchived();
    announce("Task restored");
  } catch (error) {
    showStorageError(error.message || "The deleted task could not be restored.");
  }
});

/* ------------------------------------------------------------------ */
/* Task editor                                                          */
/* ------------------------------------------------------------------ */

const taskDialog = document.querySelector("#task-dialog");
const taskForm = document.querySelector("#task-form");
const titleInput = document.querySelector("#task-title");
const dateInput = document.querySelector("#task-date");
const startInput = document.querySelector("#task-start");
const endInput = document.querySelector("#task-end");
const formError = document.querySelector("#task-form-error");
const durationNote = document.querySelector("#task-duration-note");
const deleteButton = document.querySelector("#delete-task");
const archiveButton = document.querySelector("#archive-task");
const reopenButton = document.querySelector("#reopen-task");
const deleteSeriesButton = document.querySelector("#delete-task-series");
const taskKicker = document.querySelector("#task-dialog-kicker");
const repeatFieldset = document.querySelector("#task-repeat-fieldset");
const repeatPatternSelect = document.querySelector("#task-repeat-pattern");
const repeatIntervalControls = document.querySelector("#task-repeat-interval-controls");
const repeatIntervalInput = document.querySelector("#task-repeat-interval");
const repeatUnitSelect = document.querySelector("#task-repeat-unit");
const repeatNote = document.querySelector("#task-repeat-note");

function updateRepeatControls() {
  const task = tasks.find((item) => item.id === editingTaskId);
  const recurrence = task?.recurrence;
  const pattern = repeatPatternSelect.value;
  repeatIntervalControls.hidden = pattern !== "interval";
  if (recurrence) {
    repeatNote.hidden = false;
    repeatNote.textContent =
      "This is one occurrence. Editing changes only this date; the repeat pattern stays the same.";
  } else if (task?.status === "completed") {
    repeatNote.hidden = false;
    repeatNote.textContent = "Reopen this task before converting it to a repeating series.";
  } else if (pattern === "none") {
    repeatNote.hidden = true;
  } else {
    repeatNote.hidden = false;
    repeatNote.textContent =
      `The next ${RECURRING_TASK_FUTURE_COUNT} occurrences are pre-created. ` +
      "Completing the last one adds the next; delete one occurrence to skip it or delete the series to stop.";
  }
}

function configureRepeatControls(task) {
  const recurrence = task?.recurrence;
  if (recurrence) {
    repeatPatternSelect.value =
      recurrence.interval === 1
        ? recurrence.unit === "day"
          ? "daily"
          : "weekly"
        : "interval";
    repeatIntervalInput.value = String(recurrence.interval);
    repeatUnitSelect.value = recurrence.unit;
  } else {
    repeatPatternSelect.value = "none";
    repeatIntervalInput.value = "2";
    repeatUnitSelect.value = "day";
  }
  repeatFieldset.disabled = Boolean(recurrence || task?.status === "completed");
  updateRepeatControls();
}

function selectedRepeatPattern() {
  switch (repeatPatternSelect.value) {
    case "none":
      return null;
    case "daily":
      return { interval: 1, unit: "day" };
    case "weekly":
      return { interval: 1, unit: "week" };
    case "interval": {
      const interval = Number(repeatIntervalInput.value);
      if (!Number.isInteger(interval) || interval < 1 || interval > 365) {
        return { error: "Choose a repeat interval from 1 to 365." };
      }
      if (repeatUnitSelect.value !== "day" && repeatUnitSelect.value !== "week") {
        return { error: "Choose days or weeks for the repeat interval." };
      }
      return { interval, unit: repeatUnitSelect.value };
    }
    default:
      return { error: "Choose a valid repeat pattern." };
  }
}

function openTaskDialog(task = null, control = document.querySelector("#capture-button"), prefill = null) {
  signalRunController?.pauseForOverlay();
  openingControl = control;
  editingTaskId = task?.id ?? null;
  formError.textContent = "";
  deleteButton.hidden = !task;
  deleteButton.textContent = task?.recurrence ? "Delete this occurrence" : "Delete";
  deleteSeriesButton.hidden = !task?.recurrence;
  archiveButton.hidden = !task || task.status === "archived";
  reopenButton.hidden = task?.status !== "completed";
  configureRepeatControls(task);

  document.querySelector("#task-dialog-title").textContent = task ? "Edit task" : "Add a task";
  if (task) {
    taskKicker.textContent =
      task.status === "completed"
        ? "Completed task"
        : task.schedule
          ? "Scheduled task"
          : "Inbox task";
  } else if (prefill) {
    taskKicker.textContent = "New scheduled task";
  } else {
    taskKicker.textContent = "";
  }
  taskKicker.hidden = false;
  titleInput.value = task?.title ?? "";

  if (task?.schedule) {
    dateInput.value = formatLocalDateInput(task.schedule.startAt);
    startInput.value = formatLocalTimeInput(task.schedule.startAt);
    endInput.value = formatLocalTimeInput(task.schedule.endAt);
    durationNote.hidden = true;
  } else if (prefill) {
    dateInput.value = prefill.date ?? "";
    startInput.value = prefill.startTime ?? "";
    endInput.value = prefill.endTime ?? "";
    durationNote.hidden = false;
    durationNote.textContent =
      "A 30-minute end time is suggested. Adjust it or confirm by saving; nothing is saved until you do.";
  } else {
    dateInput.value = "";
    startInput.value = "";
    endInput.value = "";
    durationNote.hidden = true;
  }

  repeatPatternSelect.addEventListener("change", updateRepeatControls);
  repeatIntervalInput.addEventListener("input", updateRepeatControls);
  repeatUnitSelect.addEventListener("change", updateRepeatControls);

  taskDialog.showModal();
  titleInput.focus();
}

function closeTaskDialog() {
  if (taskDialog.open) taskDialog.close();
  if (openingControl?.isConnected) openingControl.focus();
}

document
  .querySelector("#capture-button")
  .addEventListener("click", (event) => openTaskDialog(null, event.currentTarget));
document.querySelector("#close-task-dialog").addEventListener("click", closeTaskDialog);
document.querySelector("#cancel-task").addEventListener("click", closeTaskDialog);
taskDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeTaskDialog();
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (taskDialog.open || settingsDialog.open || importDialog.open) return;

  const target = event.target;
  const tagName = target?.tagName;
  if (
    tagName === "INPUT" ||
    tagName === "TEXTAREA" ||
    tagName === "SELECT" ||
    target?.isContentEditable
  ) {
    return;
  }

  if (event.key === "n" || event.key === "N") {
    event.preventDefault();
    openTaskDialog(null, document.querySelector("#capture-button"));
  }
});

function hasOverlap(schedule, excludeId) {
  if (!schedule) return false;
  return tasks.some(
    (task) =>
      task.id !== excludeId &&
      task.status !== "archived" &&
      task.schedule &&
      task.schedule.startAt < schedule.endAt &&
      schedule.startAt < task.schedule.endAt,
  );
}

taskForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  formError.textContent = "";
  const validation = validateTaskInput({
    title: titleInput.value,
    date: dateInput.value,
    startTime: startInput.value,
    endTime: endInput.value,
  });
  if (validation.error) {
    formError.textContent = validation.error;
    titleInput.focus();
    return;
  }

  const { title, schedule } = validation.value;
  const existing = tasks.find((task) => task.id === editingTaskId);
  const repeatPattern = existing?.recurrence ? null : selectedRepeatPattern();
  if (repeatPattern?.error) {
    formError.textContent = repeatPattern.error;
    repeatIntervalInput.focus();
    return;
  }
  if (repeatPattern && !schedule) {
    formError.textContent = "Repeating tasks need a date, start time and end time.";
    dateInput.focus();
    return;
  }
  if (schedule && schedule.startAt < Date.now()) {
    if (!window.confirm("This start time is in the past. Save it anyway?")) return;
  }
  if (hasOverlap(schedule, editingTaskId)) {
    if (!window.confirm("This task overlaps another task. Save it anyway?")) return;
  }

  const now = Date.now();
  const task = existing
    ? {
        ...existing,
        title,
        schedule,
        status: existing.status === "archived" ? "open" : existing.status,
        completedAt: existing.status === "archived" ? null : existing.completedAt,
        updatedAt: now,
      }
    : {
        id: createTaskId(),
        title,
        status: "open",
        schedule,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };

  try {
    let taskBatch = null;
    if (repeatPattern) {
      taskBatch = createRecurringTaskBatch(task, repeatPattern.interval, repeatPattern.unit);
      if (
        taskBatch.some((item) =>
          hasOverlap(item.schedule, item.id === task.id ? editingTaskId : undefined),
        ) &&
        !window.confirm("One or more repeating tasks overlap existing tasks. Save them anyway?")
      ) {
        return;
      }
      await saveTasks(taskBatch);
      const savedById = new Map(taskBatch.map((item) => [item.id, item]));
      tasks = tasks.map((item) => savedById.get(item.id) ?? item);
      for (const item of taskBatch) {
        if (!tasks.some((existingTask) => existingTask.id === item.id)) tasks.push(item);
      }
    } else {
      await saveTask(task);
      tasks = editingTaskId
        ? tasks.map((item) => (item.id === task.id ? task : item))
        : [...tasks, task];
    }
    clearStorageError();
    closeTaskDialog();
    render();
    if (settingsDialog.open) renderArchived();
    announce(
      taskBatch
        ? existing
          ? "Repeating task series saved"
          : `Repeating task added with ${RECURRING_TASK_FUTURE_COUNT} upcoming occurrences`
        : existing
          ? "Task saved"
          : "Task added",
    );
  } catch (error) {
    showStorageError(error.message || "The task could not be saved.");
  }
});

deleteButton.addEventListener("click", () => {
  const existing = tasks.find((task) => task.id === editingTaskId);
  if (!existing) return;
  const message = existing.recurrence
    ? "Delete this occurrence only? Other dates in the series will remain."
    : "Delete this task? You can undo this for 6 seconds.";
  if (!window.confirm(message)) return;
  void permanentlyDelete(existing, true);
});

deleteSeriesButton.addEventListener("click", async () => {
  const existing = tasks.find((task) => task.id === editingTaskId);
  if (!existing?.recurrence) return;
  const shouldDelete = window.confirm(
    "Delete every open occurrence in this series? Completed occurrences will stay in Review.",
  );
  if (!shouldDelete) return;
  try {
    const result = await deleteTaskSeries(existing.recurrence.seriesId);
    const deletedIds = new Set(result.deletedIds);
    const updatedById = new Map(result.updatedTasks.map((task) => [task.id, task]));
    tasks = tasks
      .filter((task) => !deletedIds.has(task.id))
      .map((task) => updatedById.get(task.id) ?? task);
    closeTaskDialog();
    render();
    clearStorageError();
    announce("Repeating series deleted. Completed occurrences were kept.");
  } catch (error) {
    showStorageError(error.message || "The repeating series could not be deleted.");
  }
});

archiveButton.addEventListener("click", async () => {
  const existing = tasks.find((task) => task.id === editingTaskId);
  if (!existing || existing.status === "archived") return;
  const archived = {
    ...existing,
    status: "archived",
    updatedAt: Date.now(),
  };
  try {
    await saveTask(archived);
    tasks = tasks.map((item) => (item.id === archived.id ? archived : item));
    closeTaskDialog();
    render();
    if (settingsDialog.open) renderArchived();
    clearStorageError();
    announce("Task archived. Restore it from Settings.");
  } catch (error) {
    showStorageError(error.message || "The task could not be archived.");
  }
});

reopenButton.addEventListener("click", async () => {
  const existing = tasks.find((task) => task.id === editingTaskId);
  if (!existing || existing.status !== "completed") return;
  const reopened = {
    ...existing,
    status: "open",
    completedAt: null,
    updatedAt: Date.now(),
  };
  try {
    await saveTask(reopened);
    tasks = tasks.map((item) => (item.id === reopened.id ? reopened : item));
    closeTaskDialog();
    render();
    if (settingsDialog.open) renderArchived();
    void reviewView?.render();
    clearStorageError();
    announce("Task reopened");
  } catch (error) {
    showStorageError(error.message || "The task could not be reopened.");
  }
});

/* ------------------------------------------------------------------ */
/* Settings: appearance, sound, archived items, backup, app info        */
/* ------------------------------------------------------------------ */

const settingsDialog = document.querySelector("#settings-dialog");
const importDialog = document.querySelector("#import-dialog");
const settingsSoundCheckbox = document.querySelector("#settings-sound");

function openSettingsDialog(trigger) {
  signalRunController?.pauseForOverlay();
  settingsReturnFocus = trigger;
  updateThemeButtons(currentThemePreference);
  settingsSoundCheckbox.checked = isSoundEnabled();
  renderArchived();
  settingsDialog.showModal();
}

function closeSettingsDialog() {
  if (settingsDialog.open) settingsDialog.close();
  if (settingsReturnFocus?.isConnected) settingsReturnFocus.focus();
}

document
  .querySelector("#open-settings")
  .addEventListener("click", (event) => openSettingsDialog(event.currentTarget));
document
  .querySelector("#mobile-settings-btn")
  .addEventListener("click", (event) => openSettingsDialog(event.currentTarget));
document.querySelector("#close-settings-dialog").addEventListener("click", closeSettingsDialog);
settingsDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeSettingsDialog();
});

settingsSoundCheckbox.addEventListener("change", async () => {
  const next = settingsSoundCheckbox.checked;
  const previous = !next;
  try {
    if (next) await prepareAudio();
    await setSoundPreference(next);
    clearStorageError();
    announce(next ? "Completion sound enabled" : "Completion sound disabled");
  } catch (error) {
    settingsSoundCheckbox.checked = previous;
    showStorageError(error.message || "The sound preference could not be saved.");
  }
});

subscribeSoundPreference((enabled) => {
  settingsSoundCheckbox.checked = enabled;
});

const archivedDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function renderArchived() {
  const list = document.querySelector("#archived-list");
  list.replaceChildren();
  const archived = tasks
    .filter((task) => task.status === "archived")
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (!archived.length) {
    list.append(makeElement("li", "archived-empty", "No archived tasks."));
    return;
  }

  archived.forEach((task) => {
    const item = makeElement("li", "archived-item");
    const meta = makeElement("div", "archived-meta");
    meta.append(makeElement("span", "archived-title", task.title));
    const scheduleNote = task.schedule ? ` · ${formatRange(task)}` : "";
    meta.append(
      makeElement(
        "span",
        "archived-time",
        `Archived ${archivedDateFormatter.format(task.updatedAt)}${scheduleNote}`,
      ),
    );

    const restore = makeElement("button", "text-button", "Restore");
    restore.type = "button";
    restore.setAttribute("aria-label", `Restore ${task.title}`);
    restore.addEventListener("click", async () => {
      const restored = {
        ...task,
        status: "open",
        completedAt: null,
        updatedAt: Date.now(),
      };
      try {
        await saveTask(restored);
        tasks = tasks.map((itemTask) => (itemTask.id === task.id ? restored : itemTask));
        render();
        renderArchived();
        clearStorageError();
        announce("Task restored");
      } catch (error) {
        showStorageError(error.message || "The task could not be restored.");
      }
    });

    const remove = makeElement("button", "text-button danger-button", "Delete");
    remove.type = "button";
    remove.setAttribute("aria-label", `Permanently delete ${task.title}`);
    remove.addEventListener("click", () => {
      if (!window.confirm(`Permanently delete "${task.title}"? This cannot be undone.`)) return;
      void permanentlyDelete(task, false);
    });

    item.append(meta, restore, remove);
    list.append(item);
  });
}

/* ------------------------------------------------------------------ */
/* Backup export / import                                               */
/* ------------------------------------------------------------------ */

async function gatherBackupData() {
  const [storedTasks, storedSessions, theme, soundEnabled] = await Promise.all([
    getAllTasks(),
    getFocusSessions(),
    getSetting("theme"),
    getSetting("focusSoundEnabled"),
  ]);
  return buildBackupPayload({
    tasks: storedTasks,
    focusSessions: storedSessions,
    settings: {
      theme: ["system", "light", "dark"].includes(theme) ? theme : currentThemePreference,
      focusSoundEnabled: soundEnabled === true,
    },
  });
}

async function exportBackupFile() {
  try {
    const payload = await gatherBackupData();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `nextmove-backup-${formatLocalDateInput(Date.now())}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    clearStorageError();
    announce("Backup exported");
    return true;
  } catch (error) {
    showStorageError(error.message || "The backup could not be exported.");
    return false;
  }
}

document.querySelector("#export-backup").addEventListener("click", () => void exportBackupFile());
document.querySelector("#import-backup-trigger").addEventListener("click", () => {
  document.querySelector("#import-backup-input").click();
});

document.querySelector("#import-backup-input").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  if (file.size > MAX_BACKUP_BYTES) {
    showStorageError("Backup file exceeds the 5 MB limit.");
    return;
  }

  try {
    const text = await file.text();
    pendingImport = parseBackupText(text);
    importReturnFocus = document.querySelector("#import-backup-trigger");
    const summary = summarizeBackup(pendingImport);
    document.querySelector("#import-dialog-summary").textContent =
      `This backup contains ${summary.tasks} ${summary.tasks === 1 ? "task" : "tasks"} and ` +
      `${summary.focusSessions} ${summary.focusSessions === 1 ? "focus session" : "focus sessions"}. ` +
      `Replacing will overwrite the current tasks, focus history, theme and sound preference. ` +
      `Export your current data first if you need a copy.`;
    document.querySelector("#import-dialog-note").textContent =
      `Theme: ${summary.theme} · Completion sound: ${summary.focusSoundEnabled ? "on" : "off"}`;
    document
      .querySelectorAll("#replace-import, #cancel-import, #cancel-import-x, #export-before-import")
      .forEach((button) => {
        button.disabled = false;
      });
    importDialog.showModal();
  } catch (error) {
    pendingImport = null;
    showStorageError(error.message || "The backup file could not be read.");
  }
});

function closeImportDialog() {
  if (importDialog.open) importDialog.close();
  pendingImport = null;
  if (importReturnFocus?.isConnected) importReturnFocus.focus();
}

document.querySelector("#cancel-import").addEventListener("click", closeImportDialog);
document.querySelector("#cancel-import-x").addEventListener("click", closeImportDialog);
document.querySelector("#export-before-import").addEventListener("click", () => {
  void exportBackupFile();
});
importDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeImportDialog();
});

document.querySelector("#replace-import").addEventListener("click", async () => {
  if (!pendingImport) return;
  const importData = pendingImport;
  const buttons = document.querySelectorAll(
    "#replace-import, #cancel-import, #cancel-import-x, #export-before-import",
  );
  buttons.forEach((button) => {
    button.disabled = true;
  });

  try {
    await replaceAllData(importData);
    tasks = await getAllTasks();
    applyTheme(importData.settings.theme);
    await setSoundPreference(importData.settings.focusSoundEnabled);
    closeImportDialog();
    closeSettingsDialog();
    render();
    void focusController?.refresh();
    void reviewView?.render();
    clearStorageError();
    announce(
      `Backup imported: ${importData.tasks.length} tasks and ${importData.focusSessions.length} focus sessions`,
    );
  } catch (error) {
    buttons.forEach((button) => {
      button.disabled = false;
    });
    showStorageError(error.message || "The backup could not be imported. Existing data was not changed.");
  }
});

/* App information: version, offline readiness, storage persistence */
const storageStatusEl = document.querySelector("#app-storage-status");
const offlineStatusEl = document.querySelector("#app-offline-status");

async function initializeStorageInfo() {
  if (!("storage" in navigator) || typeof navigator.storage.persist !== "function") {
    storageStatusEl.textContent = "Persistence API unavailable";
    return;
  }
  try {
    let persisted = false;
    if (typeof navigator.storage.persisted === "function") {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted) {
      persisted = await navigator.storage.persist();
    }
    storageStatusEl.textContent = persisted
      ? "Persistent storage granted"
      : "Best effort — the browser may clear data under pressure";
  } catch {
    storageStatusEl.textContent = "Persistence status unavailable";
  }
}

function setOfflineStatus(text) {
  offlineStatusEl.textContent = text;
}

/* ------------------------------------------------------------------ */
/* Service worker                                                       */
/* ------------------------------------------------------------------ */

function showUpdateBanner() {
  const banner = document.querySelector("#update-banner");
  banner.hidden = false;
  announce("A new version of NextMove is ready. Reload when convenient.");
}

document.querySelector("#update-reload").addEventListener("click", () => {
  if (taskDialog.open || settingsDialog.open || importDialog.open) {
    const proceed = window.confirm(
      "A NextMove form or settings dialog is open. Reloading now may discard unsaved changes. Reload anyway?",
    );
    if (!proceed) return;
  }
  const waiting = serviceWorkerRegistration?.waiting;
  if (!waiting) {
    window.location.reload();
    return;
  }
  updateReloadRequested = true;
  waiting.postMessage({ type: "SKIP_WAITING" });
});

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || window.location.protocol === "file:") {
    setOfflineStatus("Unavailable — serve the app over localhost or HTTPS");
    return;
  }

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (updateReloadRequested) {
      updateReloadRequested = false;
      window.location.reload();
    }
  });

  navigator.serviceWorker
    .register("./sw.js")
    .then((registration) => {
      serviceWorkerRegistration = registration;
      setOfflineStatus("Preparing app shell cache");
      void navigator.serviceWorker.ready.then(() => {
        setOfflineStatus("Ready offline after this load");
      });

      if (registration.waiting) showUpdateBanner();
      registration.addEventListener("updatefound", () => {
        const installing = registration.installing;
        if (!installing) return;
        installing.addEventListener("statechange", () => {
          if (installing.state === "installed" && navigator.serviceWorker.controller) {
            showUpdateBanner();
          }
        });
      });
    })
    .catch(() => {
      setOfflineStatus("Service worker registration failed");
    });
}

window.addEventListener("online", () => {
  if (navigator.serviceWorker?.controller) setOfflineStatus("Ready offline after this load");
});
window.addEventListener("offline", () => {
  announce("You are offline. NextMove continues to work.");
});

/* ------------------------------------------------------------------ */
/* Focus and Review                                                     */
/* ------------------------------------------------------------------ */

function createFeatures() {
  focusController = createFocusController({
    announce,
    showStorageError,
    clearStorageError,
  });
  reviewView = createReviewView({
    showStorageError,
    onOpenTask: (task, control) => openTaskDialog(task, control),
  });
  signalRunController = createSignalRunController({
    announce,
    showStorageError,
    onExit: () => setTab("today"),
  });
  return Promise.all([
    focusController.init(),
    loadSoundPreference(),
    signalRunController.init(),
  ]);
}

/* ------------------------------------------------------------------ */
/* Startup                                                              */
/* ------------------------------------------------------------------ */

async function initializeTasks() {
  try {
    const { tasks: storedTasks, invalidCount } = await getAllTasksWithReport();
    tasks = storedTasks;
    if (invalidCount > 0) {
      showStorageError(
        `${invalidCount} stored task ${invalidCount === 1 ? "record was" : "records were"} invalid and not shown. Export a backup to review the data.`,
      );
    } else {
      clearStorageError();
    }
  } catch (error) {
    showStorageError(error.message || "Tasks could not be loaded from local storage.");
  }
  render();
}

async function refreshTasksFromStorage() {
  if (taskDialog.open || importDialog.open) return;
  try {
    const { tasks: storedTasks, invalidCount } = await getAllTasksWithReport();
    tasks = storedTasks;
    if (invalidCount > 0) {
      showStorageError(
        `${invalidCount} stored task ${invalidCount === 1 ? "record was" : "records were"} invalid and not shown.`,
      );
    }
    render();
    if (settingsDialog.open) renderArchived();
  } catch (error) {
    showStorageError(error.message || "Tasks could not be refreshed.");
  }
}

async function initialize() {
  try {
    await initializeTheme();
  } catch (error) {
    applyTheme("system");
    showStorageError(error.message || "The theme preference could not be loaded.");
  }

  await initializeTasks();
  await createFeatures();

  tickClock();
  window.setInterval(tickClock, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      signalRunController?.pauseOnHidden();
      return;
    }
    tickClock();
    void refreshTasksFromStorage();
  });
  window.addEventListener("pagehide", () => signalRunController?.pauseOnHidden());

  void initializeStorageInfo();
  registerServiceWorker();
}

initialize();
