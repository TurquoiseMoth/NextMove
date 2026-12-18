import {
  completeTaskAndCreateNextOccurrence,
  deleteTask,
  getAllTasks,
  getAllTasksWithReport,
  saveTask,
} from "./src/data/task-repository.js";
import { getSetting, setSetting } from "./src/data/settings-repository.js";
import { getFocusSessions } from "./src/data/focus-repository.js";
import { replaceAllData } from "./src/data/backup-repository.js";
import { createTaskId, validateTaskInput } from "./src/domain/task.js";
import {
  createCustomRecurringTask,
  createNextRecurringTaskOccurrence,
  createRecurringTask,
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
  DEFAULT_ACCENT_COLOR,
  isAccentColor,
} from "./src/domain/appearance.js";
import {
  renderCalendar,
  scrollCalendarToInitialPosition,
} from "./src/features/calendar/calendar-view.js";
import { createFocusController } from "./src/features/focus/focus-controller.js";
import { createReviewView } from "./src/features/review/review-view.js";
import { createAppearanceService } from "./src/services/appearance-service.js";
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
import { createPwaService } from "./src/services/pwa-service.js";
import { createCheckSvg, createDeleteSvg, makeElement } from "./src/ui/dom.js";

const appShell = document.querySelector("#app-shell");
const sidebarToggle = document.querySelector("#sidebar-toggle");
const sidebarReopen = document.querySelector("#sidebar-reopen");
const tabButtons = document.querySelectorAll("[data-tab]");
const panels = document.querySelectorAll("[data-panel]");
const liveRegion = document.querySelector("#live-region");
const storageBanner = document.querySelector("#storage-banner");

let tasks = [];
let displayedDate = new Date();
let editingTaskId = null;
let openingControl = null;
let settingsReturnFocus = null;
let undoSnapshot = null;
let undoTimer = null;
const completionLocks = new Set();
let lastRenderedMinute = null;
let pendingImport = null;
let importReturnFocus = null;
let focusController = null;
let reviewView = null;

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

const appearanceService = createAppearanceService({ announce, showStorageError });

/* ------------------------------------------------------------------ */
/* Navigation                                                           */
/* ------------------------------------------------------------------ */

function setTab(tabName) {
  panels.forEach((panel) => {
    const active = panel.dataset.panel === tabName;
    panel.hidden = !active;
    panel.classList.toggle("is-active", active);
    if (active) {
      panel.classList.remove("tab-panel-enter");
      void panel.offsetWidth;
      panel.classList.add("tab-panel-enter");
    }
  });
  tabButtons.forEach((button) => {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  const viewName = tabName.charAt(0).toUpperCase() + tabName.slice(1);
  document.title = `${viewName} — NextMove`;
  announce(`${viewName} view opened`);
  const heading = [...panels].find((panel) => panel.dataset.panel === tabName)?.querySelector("h1");
  if (heading) {
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }
  window.scrollTo({
    top: 0,
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });
  if (tabName === "calendar") {
    window.requestAnimationFrame(() => {
      scrollCalendarToInitialPosition({ tasks, displayedDate });
    });
  }
  if (tabName === "focus") focusController?.render();
  if (tabName === "review") void reviewView?.render();
}

tabButtons.forEach((button) =>
  button.addEventListener("click", () => setTab(button.dataset.tab)),
);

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
  button.setAttribute("aria-label", `Delete ${task.title}`);
  button.title = "Delete task";
  button.append(createDeleteSvg());
  button.addEventListener("click", () => void permanentlyDelete(task, true));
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
    const repeatLabel =
      task.recurrence.interval === 1
        ? task.recurrence.unit === "day"
          ? "Repeats daily"
          : "Repeats weekly"
        : `Repeats every ${task.recurrence.interval} ${task.recurrence.unit}s`;
    statusText += ` · ${repeatLabel}`;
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

    const schedule = makeElement("button", "inbox-schedule-button", "Schedule");
    schedule.type = "button";
    schedule.setAttribute("aria-label", `Schedule ${task.title} in a suggested 30-minute slot`);
    schedule.addEventListener("click", (event) => {
      openTaskDialog(task, event.currentTarget, suggestScheduleSlot(displayedDate));
    });

    item.append(
      title,
      makeElement("span", "unscheduled-label", "Unscheduled"),
      schedule,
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
    let nextOccurrence = null;
    if (completing && task.recurrence) {
      nextOccurrence = createNextRecurringTaskOccurrence(tasks, updated, now);
    }

    if (completing) {
      const saved = await completeTaskAndCreateNextOccurrence(updated, nextOccurrence);
      if (!saved) {
        tasks = await getAllTasks();
        render();
        announce("This task was already updated elsewhere. The latest version was loaded.");
        return;
      }
    } else {
      await saveTask(updated);
    }

    tasks = tasks.map((item) => (item.id === task.id ? updated : item));
    if (nextOccurrence) tasks.push(nextOccurrence);
    render();
    if (settingsDialog.open) renderArchived();
    clearStorageError();
    announce(
      completing
        ? nextOccurrence
          ? "Task completed. The next occurrence is scheduled."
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
const repeatPatternSelect = document.querySelector("#task-repeat-pattern");
const repeatFieldset = document.querySelector(".repeat-fieldset");
const repeatNote = document.querySelector("#task-repeat-note");
const customRepeatControls = document.querySelector("#custom-repeat-controls");
const customRepeatInterval = document.querySelector("#custom-repeat-interval");
const customRepeatUnit = document.querySelector("#custom-repeat-unit");
const formError = document.querySelector("#task-form-error");
const durationNote = document.querySelector("#task-duration-note");
const deleteButton = document.querySelector("#delete-task");
const archiveButton = document.querySelector("#archive-task");
const reopenButton = document.querySelector("#reopen-task");
const taskKicker = document.querySelector("#task-dialog-kicker");

function updateRepeatHint() {
  customRepeatControls.hidden = repeatPatternSelect.value !== "custom";
  if (repeatFieldset.disabled) return;
  if (repeatPatternSelect.value === "custom") {
    const interval = Number(customRepeatInterval.value);
    const unit = customRepeatUnit.value === "week" ? "weeks" : "days";
    repeatNote.textContent =
      `The next task is created after completion, every ${interval} ${unit}.`;
  } else {
    repeatNote.textContent =
      "The next task is created only after you complete this one.";
  }
}

repeatPatternSelect.addEventListener("change", () => {
  updateRepeatHint();
});
customRepeatInterval.addEventListener("input", updateRepeatHint);
customRepeatUnit.addEventListener("change", updateRepeatHint);

function openTaskDialog(task = null, control = document.querySelector("#capture-button"), prefill = null) {
  openingControl = control;
  editingTaskId = task?.id ?? null;
  formError.textContent = "";
  deleteButton.hidden = !task;
  archiveButton.hidden = !task || task.status === "archived";
  reopenButton.hidden = task?.status !== "completed";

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
  taskKicker.hidden = !taskKicker.textContent;
  titleInput.value = task?.title ?? "";
  repeatPatternSelect.replaceChildren(
    new Option("Does not repeat", "none"),
    new Option("Every day", "daily"),
    new Option("Every week", "weekly"),
    new Option("Custom schedule", "custom"),
  );
  customRepeatInterval.value = "2";
  customRepeatUnit.value = "day";
  let repeatPattern = "none";
  if (task?.recurrence) {
    if (task.recurrence.interval === 1) {
      repeatPattern = task.recurrence.unit === "day" ? "daily" : "weekly";
    } else {
      repeatPattern = "custom";
      customRepeatInterval.value = String(task.recurrence.interval);
      customRepeatUnit.value = task.recurrence.unit;
    }
  }
  repeatPatternSelect.value = repeatPattern;
  customRepeatControls.hidden = repeatPattern !== "custom";
  const hasFollowingOpenOccurrence =
    task?.recurrence &&
    tasks.some(
      (item) =>
        item.status === "open" &&
        item.recurrence?.seriesId === task.recurrence.seriesId &&
        item.recurrence.index > task.recurrence.index,
    );
  repeatFieldset.disabled =
    task?.status === "completed" || hasFollowingOpenOccurrence;
  repeatNote.textContent =
    task?.status === "completed"
      ? "Reopen this task before changing its repeat schedule."
      : hasFollowingOpenOccurrence
        ? "Edit the next open occurrence to change its repeat schedule."
        : "The next task is created only after you complete this one.";
  updateRepeatHint();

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

  taskDialog.showModal();
  pwaService.updateReloadAvailability();
  titleInput.focus();
}

function closeTaskDialog() {
  if (taskDialog.open) taskDialog.close();
  if (openingControl?.isConnected) openingControl.focus();
}

function suggestScheduleSlot(date) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const today = new Date();
  const isToday =
    day.getFullYear() === today.getFullYear() &&
    day.getMonth() === today.getMonth() &&
    day.getDate() === today.getDate();
  const currentMinute = today.getHours() * 60 + today.getMinutes();
  const firstMinute = isToday ? (Math.floor(currentMinute / 30) + 1) * 30 : 9 * 60;

  for (let minute = firstMinute; minute + 30 < 24 * 60; minute += 30) {
    const startAt = new Date(
      day.getFullYear(),
      day.getMonth(),
      day.getDate(),
      Math.floor(minute / 60),
      minute % 60,
    ).getTime();
    const endAt = startAt + 30 * 60 * 1000;
    const overlaps = tasks.some(
      (task) =>
        task.status !== "archived" &&
        task.schedule &&
        task.schedule.startAt < endAt &&
        startAt < task.schedule.endAt,
    );
    if (!overlaps) {
      return {
        date: formatLocalDateInput(startAt),
        startTime: formatLocalTimeInput(startAt),
        endTime: formatLocalTimeInput(endAt),
      };
    }
  }

  const nextDay = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 9);
  return {
    date: formatLocalDateInput(nextDay.getTime()),
    startTime: "09:00",
    endTime: "09:30",
  };
}

const inboxQuickCapture = document.querySelector("#inbox-quick-capture");
const inboxQuickTitle = document.querySelector("#inbox-quick-title");
const inboxQuickError = document.querySelector("#inbox-quick-error");
inboxQuickCapture.addEventListener("submit", async (event) => {
  event.preventDefault();
  inboxQuickError.textContent = "";
  const validation = validateTaskInput({
    title: inboxQuickTitle.value,
    date: "",
    startTime: "",
    endTime: "",
  });
  if (validation.error) {
    inboxQuickError.textContent = validation.error;
    inboxQuickTitle.focus();
    return;
  }

  const now = Date.now();
  const task = {
    id: createTaskId(),
    title: validation.value.title,
    status: "open",
    schedule: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  try {
    await saveTask(task);
    tasks = [...tasks, task];
    inboxQuickTitle.value = "";
    clearStorageError();
    render();
    announce("Task added to Inbox");
  } catch (error) {
    showStorageError(error.message || "The task could not be saved.");
  }
});

document
  .querySelector("#capture-button")
  .addEventListener("click", (event) => {
    if (!document.querySelector("#today-panel").hidden) {
      inboxQuickTitle.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center",
      });
      inboxQuickTitle.focus();
      return;
    }
    openTaskDialog(null, event.currentTarget);
  });
document.querySelector("#close-task-dialog").addEventListener("click", closeTaskDialog);
document.querySelector("#cancel-task").addEventListener("click", closeTaskDialog);
taskDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeTaskDialog();
});

document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (taskDialog.open || settingsDialog.open || importDialog.open || onboardingDialog.open) return;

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
  const repeatPattern = repeatPatternSelect.value;
  const repeatInterval = Number(customRepeatInterval.value);
  if (
    repeatPattern === "custom" &&
    (!Number.isInteger(repeatInterval) || repeatInterval < 1 || repeatInterval > 365)
  ) {
    formError.textContent = "Choose a repeat interval from 1 to 365.";
    customRepeatInterval.focus();
    return;
  }
  if (repeatPattern !== "none" && !schedule) {
    formError.textContent = "Repeating tasks need a date and time.";
    repeatPatternSelect.focus();
    return;
  }
  if (schedule && schedule.startAt < Date.now()) {
    if (!window.confirm("This start time is in the past. Save it anyway?")) return;
  }
  if (hasOverlap(schedule, editingTaskId)) {
    if (!window.confirm("This task overlaps another task. Save it anyway?")) return;
  }

  try {
    const now = Date.now();
    const existing = tasks.find((task) => task.id === editingTaskId);
    let task = existing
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
    if (repeatPattern === "none") {
      const { recurrence, ...taskWithoutRecurrence } = task;
      task = taskWithoutRecurrence;
    } else if (repeatPattern === "daily" || repeatPattern === "weekly") {
      task = createRecurringTask(task, repeatPattern === "daily" ? "day" : "week");
    } else if (repeatPattern === "custom") {
      task = createCustomRecurringTask(task, repeatInterval, customRepeatUnit.value);
    } else {
      formError.textContent = "Choose a valid repeat schedule.";
      repeatPatternSelect.focus();
      return;
    }

    await saveTask(task);
    tasks = editingTaskId
      ? tasks.map((item) => (item.id === task.id ? task : item))
      : [...tasks, task];
    clearStorageError();
    closeTaskDialog();
    render();
    if (settingsDialog.open) renderArchived();
    announce(existing ? "Task saved" : "Task added");
  } catch (error) {
    showStorageError(error.message || "The task could not be saved.");
  }
});

deleteButton.addEventListener("click", () => {
  const existing = tasks.find((task) => task.id === editingTaskId);
  if (!existing) return;
  if (!window.confirm("Delete this task? You can undo this for 6 seconds.")) return;
  void permanentlyDelete(existing, true);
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
  settingsReturnFocus = trigger;
  appearanceService.syncControls();
  settingsSoundCheckbox.checked = isSoundEnabled();
  renderArchived();
  settingsDialog.showModal();
  pwaService.updateReloadAvailability();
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
  const [storedTasks, storedSessions, theme, soundEnabled, accentColor] = await Promise.all([
    getAllTasks(),
    getFocusSessions(),
    getSetting("theme"),
    getSetting("focusSoundEnabled"),
    getSetting("accentColor"),
  ]);
  return buildBackupPayload({
    tasks: storedTasks,
    focusSessions: storedSessions,
    settings: {
      theme: ["system", "light", "dark"].includes(theme)
        ? theme
        : appearanceService.getThemePreference(),
      focusSoundEnabled: soundEnabled === undefined ? true : soundEnabled === true,
      accentColor: isAccentColor(accentColor) ? accentColor : DEFAULT_ACCENT_COLOR,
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
      `Replacing will overwrite the current tasks, focus history, theme, accent color and sound preference. ` +
      `Export your current data first if you need a copy.`;
    document.querySelector("#import-dialog-note").textContent =
      `Theme: ${summary.theme} · Accent: ${summary.accentColor} · Completion sound: ${summary.focusSoundEnabled ? "on" : "off"}`;
    document
      .querySelectorAll("#replace-import, #cancel-import, #cancel-import-x, #export-before-import")
      .forEach((button) => {
        button.disabled = false;
      });
    importDialog.showModal();
    pwaService.updateReloadAvailability();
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
    appearanceService.applyTheme(importData.settings.theme);
    appearanceService.applyAccent(importData.settings.accentColor);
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

/* ------------------------------------------------------------------ */
/* Onboarding & PWA lifecycle                                           */
/* ------------------------------------------------------------------ */

const onboardingDialog = document.querySelector("#onboarding-dialog");
const onboardingSteps = [...document.querySelectorAll("[data-onboarding-step]")];
const onboardingProgress = document.querySelector("#onboarding-progress");
const onboardingBack = document.querySelector("#onboarding-back");
const onboardingNext = document.querySelector("#onboarding-next");
let onboardingStepIndex = 0;

const pwaService = createPwaService({
  announce,
  isDialogOpen: () =>
    taskDialog.open || settingsDialog.open || importDialog.open || onboardingDialog.open,
});

for (const dialog of [taskDialog, settingsDialog, importDialog, onboardingDialog]) {
  dialog.addEventListener("close", pwaService.updateReloadAvailability);
}

function renderOnboardingStep() {
  onboardingSteps.forEach((step, index) => {
    step.hidden = index !== onboardingStepIndex;
  });
  onboardingDialog.setAttribute("aria-labelledby", `onboarding-title${onboardingStepIndex ? `-${onboardingStepIndex + 1}` : ""}`);
  onboardingProgress.textContent = `Step ${onboardingStepIndex + 1} of ${onboardingSteps.length}`;
  onboardingBack.hidden = onboardingStepIndex === 0;
  onboardingNext.textContent =
    onboardingStepIndex === onboardingSteps.length - 1 ? "Start planning" : "Continue";
}

async function finishOnboarding() {
  try {
    await setSetting("onboardingComplete", true);
    onboardingDialog.close();
    announce("You’re ready to plan your day");
  } catch (error) {
    showStorageError(error.message || "Your onboarding preference could not be saved.");
  }
}

onboardingBack.addEventListener("click", () => {
  if (onboardingStepIndex === 0) return;
  onboardingStepIndex -= 1;
  renderOnboardingStep();
});
onboardingNext.addEventListener("click", () => {
  if (onboardingStepIndex === onboardingSteps.length - 1) {
    void finishOnboarding();
    return;
  }
  onboardingStepIndex += 1;
  renderOnboardingStep();
});
document.querySelector("#onboarding-skip").addEventListener("click", () => {
  void finishOnboarding();
});
onboardingDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  void finishOnboarding();
});

async function initializeOnboarding() {
  const completed = await getSetting("onboardingComplete");
  onboardingDialog.dataset.ready = "true";
  if (completed === true) return;
  if (tasks.length > 0) {
    await setSetting("onboardingComplete", true);
    return;
  }
  onboardingStepIndex = 0;
  renderOnboardingStep();
  onboardingDialog.showModal();
  pwaService.updateReloadAvailability();
}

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
  return Promise.all([focusController.init(), loadSoundPreference()]);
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
    await appearanceService.init();
  } catch (error) {
    appearanceService.applyTheme("system");
    appearanceService.applyAccent(DEFAULT_ACCENT_COLOR);
    showStorageError(error.message || "Appearance preferences could not be loaded.");
  }

  await initializeTasks();
  await createFeatures();
  try {
    await initializeOnboarding();
  } catch (error) {
    onboardingDialog.dataset.ready = "true";
    showStorageError(error.message || "Onboarding could not be loaded.");
  }

  tickClock();
  window.setInterval(tickClock, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      return;
    }
    tickClock();
    void refreshTasksFromStorage();
    void pwaService.checkForAppUpdate();
  });

  pwaService.init();
}

initialize();
