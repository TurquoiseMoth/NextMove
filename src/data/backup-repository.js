import { getDatabase, runTransaction } from "./database.js";
import { canonicalTask, validateStoredTask } from "../domain/task.js";
import { canonicalFocusSession, isValidFocusSession } from "../domain/focus-session.js";

const THEMES = new Set(["system", "light", "dark"]);

/**
 * Replaces tasks, focus sessions and the two portable preferences in one
 * IndexedDB transaction. A full replacement clears the active timer as part
 * of the settings store instead of leaving a stale timer from the old data.
 */
export async function replaceAllData({ tasks, focusSessions, settings }) {
  if (!Array.isArray(tasks) || !Array.isArray(focusSessions)) {
    throw new Error("The import data is incomplete.");
  }
  if (!settings || !THEMES.has(settings.theme) || typeof settings.focusSoundEnabled !== "boolean") {
    throw new Error("The imported settings are invalid.");
  }

  const canonicalTasks = tasks.map((task) => canonicalTask(task));
  if (!canonicalTasks.every((task) => validateStoredTask(task, { strict: true }))) {
    throw new Error("The import contains invalid task records.");
  }

  const canonicalSessions = focusSessions.map((session) => canonicalFocusSession(session));
  if (!canonicalSessions.every((session) => isValidFocusSession(session, { strict: true }))) {
    throw new Error("The import contains invalid focus session records.");
  }

  const db = await getDatabase();
  await runTransaction(
    db,
    ["tasks", "focusSessions", "settings"],
    "readwrite",
    (transaction) => {
      const taskStore = transaction.objectStore("tasks");
      const sessionStore = transaction.objectStore("focusSessions");
      const settingsStore = transaction.objectStore("settings");

      taskStore.clear();
      sessionStore.clear();
      for (const task of canonicalTasks) taskStore.put(task);
      for (const session of canonicalSessions) sessionStore.put(session);
      const readSettings = settingsStore.getAll();
      readSettings.onsuccess = () => {
        const independentSettings = readSettings.result.filter((item) =>
          typeof item.key === "string" &&
          (item.key.startsWith("signalRun") ||
            item.key === "accentColor" ||
            item.key === "appIcon"),
        );
        settingsStore.clear();
        settingsStore.put({ key: "theme", value: settings.theme });
        settingsStore.put({ key: "focusSoundEnabled", value: settings.focusSoundEnabled });
        for (const item of independentSettings) settingsStore.put(item);
      };
    },
  );
}
