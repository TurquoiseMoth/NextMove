import { getDatabase, runTransaction } from "./database.js";
import {
  canonicalTask,
  normalizeStoredTask,
  validateStoredTask,
} from "../domain/task.js";

export async function getAllTasksWithReport() {
  const db = await getDatabase();
  return runTransaction(db, ["tasks"], "readonly", (transaction) => {
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore("tasks").getAll();
      request.onsuccess = () => {
        const tasks = [];
        let invalidCount = 0;
        for (const record of request.result) {
          const task = normalizeStoredTask(record);
          if (task) tasks.push(task);
          else invalidCount += 1;
        }
        resolve({ tasks, invalidCount });
      };
      request.onerror = () =>
        reject(new Error("Tasks could not be read from local storage."));
    });
  });
}

export async function getAllTasks() {
  const { tasks } = await getAllTasksWithReport();
  return tasks;
}

export async function saveTask(task) {
  const canonical = canonicalTask(task);
  if (!validateStoredTask(canonical, { strict: true })) {
    throw new Error("The task contains invalid data and was not saved.");
  }
  const db = await getDatabase();
  return runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    transaction.objectStore("tasks").put(canonical);
  });
}

export async function saveTasks(tasks) {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    throw new Error("The task batch is empty or invalid.");
  }
  const canonical = tasks.map((task) => canonicalTask(task));
  const ids = new Set(canonical.map((task) => task.id));
  if (
    ids.size !== canonical.length ||
    !canonical.every((task) => validateStoredTask(task, { strict: true }))
  ) {
    throw new Error("The task batch contains invalid or duplicate records.");
  }
  const db = await getDatabase();
  await runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    const store = transaction.objectStore("tasks");
    for (const task of canonical) store.put(task);
  });
}

export async function deleteTask(taskId) {
  if (typeof taskId !== "string" || !taskId) {
    throw new Error("The task could not be deleted because its id is invalid.");
  }
  const db = await getDatabase();
  await runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    transaction.objectStore("tasks").delete(taskId);
  });
}

export async function deleteTaskSeries(seriesId) {
  if (typeof seriesId !== "string" || !seriesId) {
    throw new Error("The repeating series could not be deleted because its id is invalid.");
  }
  const db = await getDatabase();
  return runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore("tasks");
      const request = store.getAll();
      request.onsuccess = () => {
        const deletedIds = [];
        const updatedTasks = [];
        for (const record of request.result) {
          const task = normalizeStoredTask(record);
          if (task?.recurrence?.seriesId !== seriesId) continue;
          if (task.status === "completed") {
            delete task.recurrence;
            store.put(task);
            updatedTasks.push(task);
          } else {
            store.delete(task.id);
            deletedIds.push(task.id);
          }
        }
        resolve({ deletedIds, updatedTasks });
      };
      request.onerror = () => reject(new Error("The repeating series could not be read."));
    });
  });
}

/**
 * Replaces the entire tasks store in a single atomic transaction after
 * validating every incoming record. Used only by maintenance operations.
 */
export async function replaceAllTasks(nextTasks) {
  if (!Array.isArray(nextTasks)) {
    throw new Error("The replacement data is not a task list.");
  }
  const canonical = nextTasks.map((task) => canonicalTask(task));
  if (!canonical.every((task) => validateStoredTask(task, { strict: true }))) {
    throw new Error("The replacement contains invalid task records.");
  }
  const db = await getDatabase();
  await runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    const store = transaction.objectStore("tasks");
    store.clear();
    for (const task of canonical) store.put(task);
  });
}
