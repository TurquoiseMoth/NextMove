import { getAllTasks } from "../../data/task-repository.js";
import { getFocusSessions } from "../../data/focus-repository.js";
import { isValidFocusSession } from "../../domain/focus-session.js";
import { summarizeActivity } from "../../domain/review.js";
import { formatLocalDateInput, isSameLocalDay } from "../../domain/schedule.js";

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function createReviewView({ showStorageError, onOpenTask }) {
  const focus7 = document.querySelector("#review-focus-7");
  const focus30 = document.querySelector("#review-focus-30");
  const sessionCount = document.querySelector("#review-session-count");
  const taskCount = document.querySelector("#review-task-count");
  const periodLabel = document.querySelector("#review-period-label");
  const list = document.querySelector("#review-day-list");
  let days = 7;
  let renderToken = 0;

  document.querySelectorAll(".review-period-option").forEach((button) => {
    button.addEventListener("click", () => {
      const next = Number(button.dataset.reviewDays);
      if (next !== 7 && next !== 30) return;
      days = next;
      document.querySelectorAll(".review-period-option").forEach((option) => {
        const selected = option === button;
        option.classList.toggle("is-selected", selected);
        option.setAttribute("aria-pressed", String(selected));
      });
      void render();
    });
  });

  async function render() {
    const token = ++renderToken;
    try {
      const [tasks, storedSessions] = await Promise.all([getAllTasks(), getFocusSessions()]);
      if (token !== renderToken) return;
      const sessions = storedSessions.filter((session) => isValidFocusSession(session));
      const summary = summarizeActivity({ tasks, sessions, days });

      focus7.textContent = `${summary.focusMinutes7Days} min`;
      focus30.textContent = `${summary.focusMinutes30Days} min`;
      sessionCount.textContent = String(summary.finishedSessions);
      taskCount.textContent = String(summary.completedTasks);
      periodLabel.textContent = `Last ${days} days`;

      list.replaceChildren();
      const ordered = [...summary.history].reverse();
      for (const day of ordered) {
        const item = makeElement("li", "review-day");
        const dateBlock = makeElement("div", "review-day-dateblock");
        const date = makeElement("time", "review-day-date", dateFormatter.format(day.dayStart));
        date.dateTime = formatLocalDateInput(day.dayStart);
        dateBlock.append(date);
        if (isSameLocalDay(day.dayStart, new Date())) {
          dateBlock.append(makeElement("span", "review-day-today", "Today"));
        }

        const body = makeElement("div", "review-day-body");
        const metrics = makeElement("p", "review-day-metrics");
        metrics.append(
          makeElement(
            "span",
            "review-day-metric",
            `${day.focusMinutes} min focus`,
          ),
          makeElement(
            "span",
            "review-day-metric",
            `${day.completedTasks} ${day.completedTasks === 1 ? "task" : "tasks"} completed`,
          ),
        );

        const detailParts = [];
        detailParts.push(
          `${day.finishedSessions} ${day.finishedSessions === 1 ? "completed session" : "completed sessions"}`,
        );
        if (day.endedEarlySessions > 0) {
          detailParts.push(
            `${day.endedEarlySessions} ended early`,
          );
        }
        const detail = makeElement(
          "p",
          "review-day-detail",
          day.sessionCount === 0 && day.completedTasks === 0
            ? "No recorded activity"
            : detailParts.join(" · "),
        );
        body.append(metrics, detail);

        const dayCompletedTasks = tasks
          .filter(
            (task) =>
              task.status === "completed" &&
              Number.isFinite(task.completedAt) &&
              task.completedAt >= day.dayStart &&
              task.completedAt < day.dayEnd,
          )
          .sort((a, b) => a.completedAt - b.completedAt);
        if (dayCompletedTasks.length) {
          const taskList = makeElement("ul", "review-day-tasks");
          for (const task of dayCompletedTasks) {
            const taskItem = makeElement("li", "review-day-task");
            const taskButton = makeElement("button", "review-task-link", task.title);
            taskButton.type = "button";
            taskButton.setAttribute("aria-label", `Open completed task: ${task.title}`);
            taskButton.addEventListener("click", () =>
              onOpenTask?.(task, taskButton),
            );
            taskItem.append(taskButton);
            taskList.append(taskItem);
          }
          body.append(taskList);
        }

        item.append(dateBlock, body);
        list.append(item);
      }
    } catch (error) {
      showStorageError(error.message || "Review data could not be loaded.");
    }
  }

  return { render };
}
