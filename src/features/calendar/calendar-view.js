import {
  addMinutesToTimeInput,
  belongsToLocalDate,
  computeOverlapLanes,
  formatLocalDateInput,
  formatLocalTime,
  formatRelativeTimeUntil,
  getWeekDates,
  minutesSinceStartOfDay,
  startOfLocalDay,
} from "../../domain/schedule.js";
import { makeElement } from "../../ui/dom.js";

export const CALENDAR_HOUR_HEIGHT = 88;
const SLOT_MINUTES = 30;
const SLOTS_PER_DAY = 48;

const fullDateFormatter = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
});
const weekdayLongFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
});
const weekdayShortFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
});

function getTaskVisualState(task, now = Date.now()) {
  if (task.status === "completed") return "completed";
  if (task.schedule.startAt <= now && now < task.schedule.endAt)
    return "current";
  if (task.schedule.endAt <= now) return "past";
  return "upcoming";
}

function formatSlotTime(slotIndex) {
  const totalMinutes = slotIndex * SLOT_MINUTES;
  const hours = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const minutes = String(totalMinutes % 60).padStart(2, "0");
  return `${hours}:${minutes}`;
}

/**
 * Renders the single-day 24-hour Calendar view, compact week strip,
 * date picker, and overlapping task lanes from the shared task list.
 */
export function renderCalendar({
  tasks,
  displayedDate,
  onSelectDate,
  onOpenTaskDialog,
}) {
  const dayNameEl = document.querySelector("#calendar-day-name");
  const headingEl = document.querySelector("#calendar-heading");
  const summaryEl = document.querySelector("#calendar-summary");
  const jumpTodayBtn = document.querySelector("#calendar-jump-today");
  const datePicker = document.querySelector("#calendar-date-picker");
  const stripEl = document.querySelector("#calendar-week-strip");
  const gutterEl = document.querySelector("#calendar-hours-gutter");
  const slotsLayer = document.querySelector("#calendar-slots-layer");
  const eventsLayer = document.querySelector("#calendar-events-layer");
  const nowLine = document.querySelector("#calendar-now-line");

  if (!headingEl || !slotsLayer || !eventsLayer) return;

  const isViewingToday =
    startOfLocalDay(displayedDate) === startOfLocalDay(new Date());
  dayNameEl.textContent = weekdayLongFormatter.format(displayedDate);
  headingEl.textContent = fullDateFormatter.format(displayedDate);
  jumpTodayBtn.hidden = isViewingToday;
  datePicker.value = formatLocalDateInput(displayedDate.getTime());

  const activeTasks = tasks.filter(
    (task) => task.status !== "archived" && task.schedule,
  );
  const dayTasks = activeTasks.filter((task) =>
    belongsToLocalDate(task, displayedDate),
  );
  summaryEl.textContent = `${dayTasks.length} scheduled ${dayTasks.length === 1 ? "task" : "tasks"}`;

  /* Compact 7-day strip */
  stripEl.replaceChildren();
  const weekDates = getWeekDates(displayedDate);
  const selectedDayKey = startOfLocalDay(displayedDate);
  const todayKey = startOfLocalDay(new Date());

  weekDates.forEach((dateObj) => {
    const dayKey = startOfLocalDay(dateObj);
    const isSelected = dayKey === selectedDayKey;
    const isToday = dayKey === todayKey;
    const dayTaskCount = activeTasks.filter((task) =>
      belongsToLocalDate(task, dateObj),
    ).length;
    const hasTasks = dayTaskCount > 0;
    const taskCountLabel = hasTasks
      ? `, ${dayTaskCount} scheduled ${dayTaskCount === 1 ? "task" : "tasks"}`
      : ", no scheduled tasks";

    const chip = makeElement(
      "button",
      `calendar-day-chip${isSelected ? " is-selected" : ""}${isToday ? " is-today" : ""}`,
    );
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(isSelected));
    chip.setAttribute(
      "aria-label",
      `${fullDateFormatter.format(dateObj)}${taskCountLabel}`,
    );

    chip.append(
      makeElement("span", "chip-daynum", String(dateObj.getDate())),
      makeElement(
        "span",
        "chip-weekday",
        weekdayShortFormatter.format(dateObj),
      ),
    );
    const dot = makeElement("span", `chip-dot${hasTasks ? " has-tasks" : ""}`);
    dot.setAttribute("aria-hidden", "true");
    chip.append(dot);

    chip.addEventListener("click", () => onSelectDate(dateObj));
    stripEl.append(chip);
  });

  /* Build hour labels once */
  if (!gutterEl.childElementCount) {
    for (let hour = 0; hour < 24; hour += 1) {
      const label = makeElement(
        "div",
        "calendar-hour-label",
        `${String(hour).padStart(2, "0")}:00`,
      );
      gutterEl.append(label);
    }
  }

  /* 48 interactive 30-minute empty slots (44px tall each) */
  slotsLayer.replaceChildren();
  const selectedDateInput = formatLocalDateInput(displayedDate.getTime());
  for (let slot = 0; slot < SLOTS_PER_DAY; slot += 1) {
    const startTime = formatSlotTime(slot);
    const endTime = addMinutesToTimeInput(startTime, 30);
    const isHalfHour = slot % 2 === 1;

    const slotBtn = makeElement(
      "button",
      `calendar-slot${isHalfHour ? " is-half-hour" : ""}`,
    );
    slotBtn.type = "button";
    slotBtn.setAttribute(
      "aria-label",
      `Schedule task on ${fullDateFormatter.format(displayedDate)} at ${startTime}`,
    );
    slotBtn.append(makeElement("span", "calendar-slot-hint", `+ ${startTime}`));
    slotBtn.addEventListener("click", (event) => {
      onOpenTaskDialog(null, event.currentTarget, {
        date: selectedDateInput,
        startTime,
        endTime,
      });
    });
    slotsLayer.append(slotBtn);
  }

  /* Current time "Now" line when viewing today */
  const now = Date.now();
  if (isViewingToday) {
    const nowMinutes = minutesSinceStartOfDay(now);
    nowLine.style.top = `${(nowMinutes / 60) * CALENDAR_HOUR_HEIGHT}px`;
    nowLine.hidden = false;
  } else {
    nowLine.hidden = true;
  }

  /* Scheduled task blocks with separate lanes & narrow-screen stack data */
  eventsLayer.replaceChildren();
  const placements = computeOverlapLanes(dayTasks);

  placements.forEach(
    ({ task, startMinutes, endMinutes, laneIndex, laneCount, stackIndex }) => {
      const durationMinutes = Math.max(15, endMinutes - startMinutes);
      const topPx = (startMinutes / 60) * CALENDAR_HOUR_HEIGHT;
      const heightPx = Math.max(
        36,
        (durationMinutes / 60) * CALENDAR_HOUR_HEIGHT - 2,
      );
      const state = getTaskVisualState(task, now);
      const isCompact = heightPx < 52;

      const card = makeElement(
        "button",
        `calendar-event is-${state}${laneCount > 1 ? " has-overlap" : ""}${isCompact ? " is-compact" : ""}`,
      );
      card.type = "button";
      card.title = `${task.title} · ${formatLocalTime(task.schedule.startAt)}–${formatLocalTime(task.schedule.endAt)}`;
      card.style.top = `${topPx}px`;
      card.style.height = `${heightPx}px`;
      card.style.setProperty("--lane-index", String(laneIndex));
      card.style.setProperty("--lane-count", String(laneCount));
      card.style.setProperty("--stack-index", String(stackIndex));

      const rangeText = `${formatLocalTime(task.schedule.startAt)}–${formatLocalTime(task.schedule.endAt)}`;
      const stateLabel =
        state === "completed"
          ? "Completed"
          : state === "current"
            ? "In progress"
            : state === "past"
              ? "Past due"
              : formatRelativeTimeUntil(task.schedule.startAt, now);

      card.setAttribute(
        "aria-label",
        `${task.title}, ${rangeText}, ${stateLabel}`,
      );
      card.append(
        makeElement("span", "calendar-event-title", task.title),
        makeElement(
          "span",
          "calendar-event-meta",
          `${rangeText} · ${stateLabel}`,
        ),
      );
      card.addEventListener("click", (event) =>
        onOpenTaskDialog(task, event.currentTarget),
      );
      eventsLayer.append(card);
    },
  );
}

/**
 * Scrolls the 24-hour timeline to the current time when viewing today,
 * or to the earliest scheduled task (or 00:00) for another date.
 */
export function scrollCalendarToInitialPosition({ tasks, displayedDate }) {
  const scrollContainer = document.querySelector("#calendar-scroll");
  if (!scrollContainer) return;

  const isViewingToday =
    startOfLocalDay(displayedDate) === startOfLocalDay(new Date());

  if (isViewingToday) {
    const nowMinutes = minutesSinceStartOfDay(Date.now());
    const targetTop = Math.max(
      0,
      (nowMinutes / 60) * CALENDAR_HOUR_HEIGHT - 132,
    );
    scrollContainer.scrollTop = targetTop;
    return;
  }

  const dayTasks = tasks
    .filter(
      (task) =>
        task.status !== "archived" &&
        task.schedule &&
        belongsToLocalDate(task, displayedDate),
    )
    .sort((a, b) => a.schedule.startAt - b.schedule.startAt);

  if (dayTasks.length) {
    const firstMinutes = minutesSinceStartOfDay(dayTasks[0].schedule.startAt);
    scrollContainer.scrollTop = Math.max(
      0,
      (firstMinutes / 60) * CALENDAR_HOUR_HEIGHT - 44,
    );
  } else {
    scrollContainer.scrollTop = 0;
  }
}
