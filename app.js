import {
  getAllTasks,
  saveTask,
  deleteTask,
  replaceAllTasks,
} from "./src/data/task-repository.js";
import { getSetting, setSetting } from "./src/data/settings-repository.js";
import { createTaskId, validateTaskInput, validateStoredTask } from "./src/domain/task.js";
import {
  belongsToLocalDate,
  formatLocalDateInput,
  formatLocalTime,
  formatLocalTimeInput,
  formatRelativeTimeUntil,
  groupDaylineBranches,
  startOfLocalDay,
} from "./src/domain/schedule.js";
import {
  renderCalendar,
  scrollCalendarToInitialPosition,
} from "./src/features/calendar/calendar-view.js";

const appShell = document.querySelector("#app-shell");
const sidebarToggle = document.querySelector("#sidebar-toggle");
const sidebarReopen = document.querySelector("#sidebar-reopen");
const tabButtons = document.querySelectorAll("[data-tab]");
const panels = document.querySelectorAll("[data-panel]");
const liveRegion = document.querySelector("#live-region");
const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

let tasks = [];
let displayedDate = new Date();
let editingTaskId = null;
let openingControl = null;
let settingsReturnFocus = null;
let undoSnapshot = null;
let undoTimer = null;
let completionLocks = new Set();
let justCompletedTaskId = null;
let lastRenderedMinute = null;
let currentThemePreference = "system";

function setTab(tabName) {
  panels.forEach((panel) => {
    const active = panel.dataset.panel === tabName;
    panel.hidden = !active;
    panel.classList.toggle("is-active", active);
  });
  tabButtons.forEach((button) => {
    const active = button.dataset.tab === tabName;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  document.title = `${tabName.charAt(0).toUpperCase() + tabName.slice(1)} — NextMove`;
  announce(`${tabName.charAt(0).toUpperCase() + tabName.slice(1)} view opened`);
  if (tabName === "calendar") {
    window.requestAnimationFrame(() => {
      scrollCalendarToInitialPosition({ tasks, displayedDate });
    });
  }
}

tabButtons.forEach((button) => button.addEventListener("click", () => setTab(button.dataset.tab)));

/* Sidebar collapse/open: tapping NextMove closes the sidebar */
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

/* Theme management (moved into Settings) */
function updateThemeButtons(preference) {
  document.querySelectorAll(".theme-option").forEach((button) => {
    const active = button.dataset.themeValue === preference;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function applyTheme(preference) {
  currentThemePreference = preference;
  const resolved = preference === "system" ? (mediaQuery.matches ? "dark" : "light") : preference;
  document.documentElement.dataset.theme = resolved;
  updateThemeButtons(preference);
  document.querySelector('meta[name="theme-color"]').setAttribute(
    "content",
    resolved === "dark" ? "#101620" : "#F3F6FB",
  );
}

async function initializeTheme() {
  let preference = await getSetting("theme");
  if (!preference) {
    const legacy = localStorage.getItem("nextmove-theme");
    if (legacy === "light" || legacy === "dark") preference = legacy;
    else preference = "system";
    await setSetting("theme", preference);
  }
  applyTheme(preference);

  document.querySelector("#theme-segmented").addEventListener("click", async (event) => {
    const button = event.target.closest(".theme-option");
    if (!button) return;
    const next = button.dataset.themeValue;
    applyTheme(next);
    try {
      await setSetting("theme", next);
      localStorage.removeItem("nextmove-theme");
      announce(`Theme set to ${next}`);
    } catch {
      showStorageError("The theme changed for this session, but the preference could not be saved.");
    }
  });
}

mediaQuery.addEventListener("change", () => {
  if (currentThemePreference === "system") applyTheme("system");
});

function announce(message) {
  liveRegion.textContent = "";
  window.requestAnimationFrame(() => { liveRegion.textContent = message; });
}

function showStorageError(message) {
  const banner = document.querySelector("#storage-banner");
  banner.textContent = message;
  banner.hidden = false;
  announce(message);
}

function clearStorageError() {
  document.querySelector("#storage-banner").hidden = true;
}

function sortScheduled(tasksToSort) {
  return [...tasksToSort].sort((a, b) => {
    const startDifference = a.schedule.startAt - b.schedule.startAt;
    return startDifference || a.createdAt - b.createdAt;
  });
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
  path.setAttribute("d", "M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3");
  icon.append(path);
  return icon;
}

function formatRange(task) {
  return `${formatLocalTime(task.schedule.startAt)}–${formatLocalTime(task.schedule.endAt)}`;
}

/**
 * Selects the next actionable scheduled task using Spec 2.1 rules:
 * active task first, otherwise next future task (with relative countdown),
 * otherwise earliest past-due task.
 */
function chooseNextMove(scheduledOpenTasks) {
  const now = Date.now();
  const sorted = sortScheduled(scheduledOpenTasks);
  const current = sorted.filter(
    (task) => task.schedule.startAt <= now && now < task.schedule.endAt,
  );
  if (current.length) return { task: current[0], label: "In progress" };

  const future = sorted.filter((task) => task.schedule.startAt > now);
  if (future.length) {
    return {
      task: future[0],
      label: formatRelativeTimeUntil(future[0].schedule.startAt, now),
    };
  }

  const past = sorted.filter((task) => task.schedule.endAt <= now);
  if (past.length) return { task: past[0], label: "Past due" };

  return null;
}

function renderNextMove(scheduledOpenTasks) {
  const container = document.querySelector("#next-move-task");
  container.replaceChildren();
  const selection = chooseNextMove(scheduledOpenTasks);

  if (!selection) {
    const empty = makeElement("div", "");
    empty.append(makeElement("h2", "", "No open scheduled tasks"));
    container.append(empty);
    return;
  }

  const details = makeElement("div", "");
  const label = makeElement("p", "state-label");
  const dot = makeElement("span", "");
  dot.setAttribute("aria-hidden", "true");
  label.append(dot, document.createTextNode(` ${selection.label}`));
  details.append(label, makeElement("h2", "", selection.task.title));

  const time = makeElement("time", "", formatRange(selection.task));
  time.dateTime = new Date(selection.task.schedule.startAt).toISOString();
  container.append(details, time);
}

function taskState(task, now = Date.now()) {
  if (task.status === "completed") return "completed";
  if (task.schedule.startAt <= now && now < task.schedule.endAt) return "current";
  if (task.schedule.endAt <= now) return "past";
  return "upcoming";
}

function buildCheckButton(task) {
  const isCompleted = task.status === "completed";
  const justCompleted = isCompleted && task.id === justCompletedTaskId;
  const check = makeElement(
    "button",
    `check-button${isCompleted ? " is-checked" : ""}${justCompleted ? " just-completed" : ""}`,
  );
  check.type = "button";
  check.setAttribute(
    "aria-label",
    `${isCompleted ? "Reopen" : "Complete"}: ${task.title}`,
  );
  if (isCompleted) check.append(createCheckSvg());
  check.addEventListener("click", () => toggleCompletion(task));
  return check;
}

function buildRowDeleteButton(task) {
  const del = makeElement("button", "row-delete-button");
  del.type = "button";
  del.setAttribute("aria-label", `Delete ${task.title}`);
  del.title = "Delete task";
  del.append(createDeleteSvg());
  del.addEventListener("click", () => void permanentlyDelete(task, true));
  return del;
}

function renderDayline() {
  const list = document.querySelector("#dayline");
  list.replaceChildren();

  const scheduled = tasks.filter(
    (task) => task.status !== "archived" && belongsToLocalDate(task, displayedDate),
  );
  const sorted = sortScheduled(scheduled);
  document.querySelector("#dayline-count").textContent =
    `${sorted.length} ${sorted.length === 1 ? "task" : "tasks"}`;

  if (!sorted.length) {
    list.append(makeElement("li", "dayline-empty", "No scheduled tasks for this day."));
    return;
  }

  const now = Date.now();
  const openCurrent = sortScheduled(sorted.filter(
    (task) => task.status === "open" && task.schedule.startAt <= now && now < task.schedule.endAt,
  ))[0];

  /* Group concurrent or near-simultaneous tasks into trunk + sub-branch clusters */
  const clusters = groupDaylineBranches(sorted);

  clusters.forEach((cluster) => {
    const isBranchCluster = cluster.length > 1;

    cluster.forEach((task, indexInCluster) => {
      let state = taskState(task, now);
      if (state === "current" && openCurrent?.id !== task.id) state = "upcoming";

      const isSubbranch = isBranchCluster && indexInCluster > 0;
      const isLastSubbranch = isBranchCluster && indexInCluster === cluster.length - 1;
      const classes = [
        "dayline-item",
        `is-${state}`,
        isBranchCluster && indexInCluster === 0 ? "has-branch" : "",
        isSubbranch ? "is-subbranch" : "",
        isLastSubbranch ? "is-subbranch-last" : "",
      ].filter(Boolean).join(" ");

      const item = makeElement("li", classes);
      const waypoint = makeElement("div", "waypoint");
      const waypointLabel =
        state === "completed" ? "Completed" :
        state === "current" ? "In progress" :
        state === "past" ? "Past due" :
        formatRelativeTimeUntil(task.schedule.startAt, now);
      waypoint.setAttribute(
        "aria-label",
        isSubbranch ? `Parallel branch, ${waypointLabel}` : waypointLabel,
      );
      if (state === "current") waypoint.append(makeElement("span", ""));

      const time = makeElement("time", "", formatLocalTime(task.schedule.startAt));
      time.dateTime = new Date(task.schedule.startAt).toISOString();

      const row = makeElement("article", "task-row");
      const title = makeElement("button", "task-title", task.title);
      title.type = "button";
      title.setAttribute("aria-label", `Edit ${task.title}`);
      title.addEventListener("click", (event) => openTaskDialog(task, event.currentTarget));

      const statusText =
        task.status === "completed" ? "Completed" :
        state === "current" ? `In progress · ${formatRange(task)}` :
        state === "past" ? `Past due · ${formatRange(task)}` :
        `${formatRelativeTimeUntil(task.schedule.startAt, now)} · ${formatRange(task)}`;

      const status = makeElement("span", "task-state", statusText);
      if (isBranchCluster && indexInCluster === 0) {
        status.append(makeElement("span", "branch-badge", `${cluster.length} parallel`));
      } else if (isSubbranch) {
        status.append(makeElement("span", "branch-badge", "Branch"));
      }

      const del = buildRowDeleteButton(task);
      const check = buildCheckButton(task);

      row.append(title, status, del, check);
      item.append(waypoint, time, row);
      list.append(item);
    });
  });
}

const shortDateFormatter = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function formatTargetDateLabel(dateStr) {
  if (!dateStr) return "Unscheduled";
  const [year, month, day] = dateStr.split("-").map(Number);
  const dateObj = new Date(year, month - 1, day);
  return Number.isNaN(dateObj.getTime()) ? "Unscheduled" : `For ${shortDateFormatter.format(dateObj)}`;
}

function renderInbox() {
  const list = document.querySelector("#inbox-list");
  list.replaceChildren();
  const inbox = tasks
    .filter((task) => task.status === "open" && task.schedule === null)
    .sort((a, b) => b.createdAt - a.createdAt);

  document.querySelector("#inbox-count").textContent = `${inbox.length} open`;

  if (!inbox.length) {
    list.append(makeElement("li", "inbox-empty", "Nothing to remember yet."));
    return;
  }

  inbox.forEach((task) => {
    const item = makeElement("li");
    item.dataset.taskId = task.id;
    const title = makeElement("button", "task-title", task.title);
    title.type = "button";
    title.setAttribute("aria-label", `Edit ${task.title}`);
    title.addEventListener("click", (event) => openTaskDialog(task, event.currentTarget));

    const del = buildRowDeleteButton(task);
    const check = buildCheckButton(task);

    item.append(
      title,
      makeElement("span", "unscheduled-label", formatTargetDateLabel(task.targetDate)),
      del,
      check,
    );
    list.append(item);
  });
}

function selectCalendarDate(nextDate, shouldScroll = true) {
  displayedDate = new Date(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate());
  render();
  if (shouldScroll) {
    window.requestAnimationFrame(() => {
      scrollCalendarToInitialPosition({ tasks, displayedDate });
    });
  }
}

function render() {
  const scheduledOpen = tasks.filter(
    (task) =>
      task.status === "open" &&
      task.schedule &&
      belongsToLocalDate(task, displayedDate),
  );
  renderNextMove(scheduledOpen);
  renderDayline();
  renderInbox();
  renderDate();
  renderCalendar({
    tasks,
    displayedDate,
    onSelectDate: (dateObj) => selectCalendarDate(dateObj, true),
    onOpenTaskDialog: openTaskDialog,
  });
}

async function toggleCompletion(task) {
  if (completionLocks.has(task.id)) return;
  completionLocks.add(task.id);
  const now = Date.now();
  const completing = task.status !== "completed";
  const updated = completing
    ? { ...task, status: "completed", completedAt: now, updatedAt: now }
    : { ...task, status: "open", completedAt: null, updatedAt: now };

  try {
    await saveTask(updated);
    tasks = tasks.map((item) => item.id === task.id ? updated : item);
    if (completing) {
      justCompletedTaskId = task.id;
      window.setTimeout(() => {
        if (justCompletedTaskId === task.id) justCompletedTaskId = null;
      }, 320);
    }

    const inboxRow = completing && !task.schedule
      ? document.querySelector(`#inbox-list li[data-task-id="${CSS.escape(task.id)}"]`)
      : null;

    if (inboxRow) {
      inboxRow.classList.add("is-completing");
      const check = inboxRow.querySelector(".check-button");
      if (check) {
        check.classList.add("is-checked", "just-completed");
        check.setAttribute("aria-label", `Reopen: ${task.title}`);
        if (!check.querySelector("svg")) check.append(createCheckSvg());
      }
      announce("Task completed");
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      await new Promise((resolve) => window.setTimeout(resolve, reducedMotion ? 0 : 240));
    }

    render();
    if (settingsDialog.open) renderHistory();
    clearStorageError();
    if (!inboxRow) {
      announce(updated.status === "completed" ? "Task completed" : "Task reopened");
    }
  } catch (error) {
    showStorageError(error.message || "The task state could not be saved.");
  } finally {
    completionLocks.delete(task.id);
  }
}

/* Date header & Flip Clock */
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

document.querySelector("#previous-day").addEventListener("click", () => {
  displayedDate.setDate(displayedDate.getDate() - 1);
  render();
});
document.querySelector("#next-day").addEventListener("click", () => {
  displayedDate.setDate(displayedDate.getDate() + 1);
  render();
});
jumpTodayButton.addEventListener("click", () => {
  displayedDate = new Date();
  render();
});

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
  const val = event.target.value;
  if (!val) return;
  const [year, month, day] = val.split("-").map(Number);
  if (year && month && day) {
    selectCalendarDate(new Date(year, month - 1, day), true);
  }
});

const flipSlots = {
  h1: document.querySelector('[data-slot="h1"]'),
  h2: document.querySelector('[data-slot="h2"]'),
  m1: document.querySelector('[data-slot="m1"]'),
  m2: document.querySelector('[data-slot="m2"]'),
  s1: document.querySelector('[data-slot="s1"]'),
  s2: document.querySelector('[data-slot="s2"]'),
};
const clockSrText = document.querySelector("#clock-sr-text");
const flipCardStates = new Map();

/**
 * Hydrates a split-flap card with static top/bottom halves and two animated
 * 3D folding flaps so digit transitions physically flip top-to-bottom.
 */
function ensureFlipCard(card, initialDigit) {
  if (flipCardStates.has(card)) return flipCardStates.get(card);

  const top = makeElement("span", "flip-half flip-top");
  const topSpan = makeElement("span", "", initialDigit);
  top.append(topSpan);

  const bottom = makeElement("span", "flip-half flip-bottom");
  const bottomSpan = makeElement("span", "", initialDigit);
  bottom.append(bottomSpan);

  const flapTop = makeElement("span", "flip-flap flip-flap-top");
  const flapTopSpan = makeElement("span", "", initialDigit);
  flapTop.append(flapTopSpan);

  const flapBottom = makeElement("span", "flip-flap flip-flap-bottom");
  const flapBottomSpan = makeElement("span", "", initialDigit);
  flapBottom.append(flapBottomSpan);

  card.replaceChildren(top, bottom, flapTop, flapBottom);
  const state = {
    current: initialDigit,
    topSpan,
    bottomSpan,
    flapTopSpan,
    flapBottomSpan,
    timer: null,
  };
  flipCardStates.set(card, state);
  return state;
}

function updateFlipDigit(slotElement, nextValue) {
  if (!slotElement) return;
  const state = ensureFlipCard(slotElement, nextValue);
  if (state.current === nextValue) return;

  window.clearTimeout(state.timer);
  const prevValue = state.current;
  state.current = nextValue;

  state.flapTopSpan.textContent = prevValue;
  state.topSpan.textContent = nextValue;
  state.bottomSpan.textContent = prevValue;
  state.flapBottomSpan.textContent = nextValue;

  slotElement.classList.remove("is-flipping");
  void slotElement.offsetWidth;
  slotElement.classList.add("is-flipping");

  state.timer = window.setTimeout(() => {
    state.bottomSpan.textContent = nextValue;
    state.flapTopSpan.textContent = nextValue;
    slotElement.classList.remove("is-flipping");
  }, 420);
}

function tickClock() {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, "0");
  const mm = String(now.getMinutes()).padStart(2, "0");
  const ss = String(now.getSeconds()).padStart(2, "0");

  updateFlipDigit(flipSlots.h1, hh[0]);
  updateFlipDigit(flipSlots.h2, hh[1]);
  updateFlipDigit(flipSlots.m1, mm[0]);
  updateFlipDigit(flipSlots.m2, mm[1]);
  updateFlipDigit(flipSlots.s1, ss[0]);
  updateFlipDigit(flipSlots.s2, ss[1]);
  if (clockSrText) clockSrText.textContent = `${hh}:${mm}:${ss}`;

  /* Refresh countdown labels ("In X hours and Y minutes") once per minute */
  const currentMinuteKey = `${now.getFullYear()}-${now.getMonth()}-${now.getDate()}-${hh}-${mm}`;
  if (lastRenderedMinute !== null && lastRenderedMinute !== currentMinuteKey) {
    render();
  }
  lastRenderedMinute = currentMinuteKey;
}

/* Task Add / Edit Modal */
const taskDialog = document.querySelector("#task-dialog");
const taskForm = document.querySelector("#task-form");
const titleInput = document.querySelector("#task-title");
const dateInput = document.querySelector("#task-date");
const startInput = document.querySelector("#task-start");
const endInput = document.querySelector("#task-end");
const formError = document.querySelector("#task-form-error");
const deleteButton = document.querySelector("#delete-task");
const taskKicker = document.querySelector("#task-dialog-kicker");

function openTaskDialog(
  task = null,
  control = document.querySelector("#capture-button"),
  prefill = null,
) {
  openingControl = control;
  editingTaskId = task?.id ?? null;
  formError.textContent = "";
  deleteButton.hidden = !task;

  document.querySelector("#task-dialog-title").textContent = task ? "Edit task" : "Add a task";
  if (task?.schedule) {
    taskKicker.textContent = "Scheduled task";
    taskKicker.hidden = false;
  } else {
    taskKicker.textContent = "";
    taskKicker.hidden = true;
  }
  titleInput.value = task?.title ?? "";

  if (task?.schedule) {
    dateInput.value = formatLocalDateInput(task.schedule.startAt);
    startInput.value = formatLocalTimeInput(task.schedule.startAt);
    endInput.value = formatLocalTimeInput(task.schedule.endAt);
  } else if (prefill) {
    dateInput.value = prefill.date ?? "";
    startInput.value = prefill.startTime ?? "";
    endInput.value = prefill.endTime ?? "";
  } else {
    dateInput.value = task?.targetDate ?? "";
    startInput.value = "";
    endInput.value = "";
  }

  taskDialog.showModal();
  titleInput.focus();
}

function closeTaskDialog() {
  if (taskDialog.open) taskDialog.close();
  if (openingControl?.isConnected) openingControl.focus();
}

document.querySelector("#capture-button").addEventListener("click", (event) =>
  openTaskDialog(null, event.currentTarget));
document.querySelector("#close-task-dialog").addEventListener("click", closeTaskDialog);
document.querySelector("#cancel-task").addEventListener("click", closeTaskDialog);
taskDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeTaskDialog();
});

/* Keyboard shortcut: press N to open Add Task modal when not typing */
document.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  if (taskDialog.open || settingsDialog.open) return;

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
  return tasks.some((task) =>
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
  const input = {
    title: titleInput.value,
    date: dateInput.value,
    startTime: startInput.value,
    endTime: endInput.value,
  };
  const validation = validateTaskInput(input);
  if (validation.error) {
    formError.textContent = validation.error;
    titleInput.focus();
    return;
  }

  const { title, schedule, targetDate } = validation.value;
  if (schedule && schedule.startAt < Date.now()) {
    if (!window.confirm("This time is in the past. Save it anyway?")) return;
  }
  if (hasOverlap(schedule, editingTaskId)) {
    if (!window.confirm("This task overlaps another task. Save it anyway?")) return;
  }

  const now = Date.now();
  const existing = tasks.find((task) => task.id === editingTaskId);
  const task = existing
    ? {
        ...existing,
        title,
        schedule,
        targetDate,
        status: existing.status === "archived" ? "open" : existing.status,
        updatedAt: now,
      }
    : {
        id: createTaskId(),
        title,
        status: "open",
        schedule,
        targetDate,
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      };

  try {
    await saveTask(task);
    tasks = editingTaskId
      ? tasks.map((item) => item.id === task.id ? task : item)
      : [...tasks, task];
    clearStorageError();
    closeTaskDialog();
    render();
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

async function permanentlyDelete(task, allowUndo) {
  try {
    await deleteTask(task.id);
    tasks = tasks.filter((item) => item.id !== task.id);
    closeTaskDialog();
    render();
    if (settingsDialog.open) renderHistory();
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
    tasks = [...tasks, snapshot];
    document.querySelector("#undo-toast").hidden = true;
    window.clearTimeout(undoTimer);
    undoSnapshot = null;
    render();
    if (settingsDialog.open) renderHistory();
    announce("Task restored");
  } catch (error) {
    showStorageError(error.message || "The deleted task could not be restored.");
  }
});

/* Settings Dialog: Appearance, History (completed tasks), and Backup */
const settingsDialog = document.querySelector("#settings-dialog");
const historyDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function renderHistory() {
  const list = document.querySelector("#history-list");
  const clearBtn = document.querySelector("#clear-history-btn");
  list.replaceChildren();

  const historyTasks = tasks
    .filter((task) => task.status === "completed" || task.status === "archived")
    .sort((a, b) => (b.completedAt ?? b.updatedAt) - (a.completedAt ?? a.updatedAt));

  clearBtn.hidden = historyTasks.length === 0;

  if (!historyTasks.length) {
    list.append(makeElement("li", "history-empty", "No completed tasks in history yet."));
    return;
  }

  historyTasks.forEach((task) => {
    const item = makeElement("li");
    const meta = makeElement("div", "history-meta");
    meta.append(makeElement("span", "history-title", task.title));

    const timestamp = task.completedAt ?? task.updatedAt;
    const prefix = task.status === "archived" ? "Archived" : "Completed";
    const scheduleNote = task.schedule ? ` · ${formatRange(task)}` : "";
    meta.append(
      makeElement("span", "history-time", `${prefix} ${historyDateFormatter.format(timestamp)}${scheduleNote}`),
    );

    const reopen = makeElement("button", "text-button", "Reopen");
    reopen.type = "button";
    reopen.addEventListener("click", async () => {
      const restored = {
        ...task,
        status: "open",
        completedAt: null,
        updatedAt: Date.now(),
      };
      try {
        await saveTask(restored);
        tasks = tasks.map((itemTask) => itemTask.id === task.id ? restored : itemTask);
        render();
        renderHistory();
        announce("Task reopened");
      } catch (error) {
        showStorageError(error.message || "The task could not be reopened.");
      }
    });

    const remove = makeElement("button", "text-button danger-button", "Delete");
    remove.type = "button";
    remove.addEventListener("click", () => {
      if (!window.confirm("Permanently delete this task from history?")) return;
      void permanentlyDelete(task, false);
    });

    item.append(meta, reopen, remove);
    list.append(item);
  });
}

document.querySelector("#clear-history-btn").addEventListener("click", async () => {
  const historyTasks = tasks.filter(
    (task) => task.status === "completed" || task.status === "archived",
  );
  if (!historyTasks.length) return;
  if (!window.confirm(`Permanently clear ${historyTasks.length} history item(s)?`)) return;

  const remaining = tasks.filter(
    (task) => task.status !== "completed" && task.status !== "archived",
  );
  try {
    await replaceAllTasks(remaining);
    tasks = remaining;
    render();
    renderHistory();
    clearStorageError();
    announce("History cleared");
  } catch (error) {
    showStorageError(error.message || "History could not be cleared.");
  }
});

function openSettingsDialog(trigger) {
  settingsReturnFocus = trigger;
  updateThemeButtons(currentThemePreference);
  renderHistory();
  settingsDialog.showModal();
}

function closeSettingsDialog() {
  if (settingsDialog.open) settingsDialog.close();
  if (settingsReturnFocus?.isConnected) settingsReturnFocus.focus();
}

document.querySelector("#open-settings").addEventListener("click", (event) =>
  openSettingsDialog(event.currentTarget));
document.querySelector("#mobile-settings-btn").addEventListener("click", (event) =>
  openSettingsDialog(event.currentTarget));
document.querySelector("#close-settings-dialog").addEventListener("click", closeSettingsDialog);
settingsDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  closeSettingsDialog();
});

/* JSON Backup Export & Import (Spec 4.4 / 7.2) */
function exportBackupFile() {
  const payload = {
    version: 1,
    exportedAt: new Date().toISOString(),
    tasks,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `nextmove-backup-${formatLocalDateInput(Date.now())}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
  announce("Backup exported");
}

document.querySelector("#export-backup").addEventListener("click", exportBackupFile);
document.querySelector("#import-backup-trigger").addEventListener("click", () => {
  document.querySelector("#import-backup-input").click();
});

document.querySelector("#import-backup-input").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  if (!file) return;

  if (file.size > 5 * 1024 * 1024) {
    showStorageError("Backup file exceeds the 5 MB limit.");
    return;
  }

  try {
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tasks)) {
      throw new Error("Invalid backup format.");
    }
    if (parsed.tasks.length > 5000) {
      throw new Error("Backup contains too many tasks.");
    }
    if (!parsed.tasks.every(validateStoredTask)) {
      throw new Error("Backup contains invalid task records.");
    }

    if (tasks.length > 0) {
      const confirmReplace = window.confirm(
        `Importing will replace your current ${tasks.length} task(s). Continue? (Tip: Export a backup first.)`,
      );
      if (!confirmReplace) return;
    }

    await replaceAllTasks(parsed.tasks);
    tasks = parsed.tasks;
    render();
    renderHistory();
    clearStorageError();
    announce(`Imported ${tasks.length} task(s)`);
  } catch (error) {
    showStorageError(error.message || "The backup file could not be imported.");
  }
});

async function initializeTasks() {
  try {
    tasks = await getAllTasks();
    clearStorageError();
  } catch (error) {
    showStorageError(error.message || "Tasks could not be loaded from local storage.");
  }
  render();
}

async function initialize() {
  try {
    await initializeTheme();
  } catch (error) {
    applyTheme("system");
    showStorageError(error.message || "The theme preference could not be loaded.");
  }
  await initializeTasks();
  tickClock();
  window.setInterval(tickClock, 1000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      tickClock();
      render();
    }
  });
}

initialize();
