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

export async function completeTaskAndCreateNextOccurrence(completedTask, nextTask = null) {
  const completed = canonicalTask(completedTask);
  const next = nextTask ? canonicalTask(nextTask) : null;
  if (
    !validateStoredTask(completed, { strict: true }) ||
    completed.status !== "completed" ||
    (next &&
      (!validateStoredTask(next, { strict: true }) ||
        next.status !== "open" ||
        next.id === completed.id))
  ) {
    throw new Error("The task completion contains invalid data and was not saved.");
  }

  const db = await getDatabase();
  return runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    const store = transaction.objectStore("tasks");
    return new Promise((resolve, reject) => {
      const request = store.get(completed.id);
      request.onsuccess = () => {
        const existing = normalizeStoredTask(request.result);
        if (!existing || existing.status !== "open") {
          resolve(false);
          return;
        }
        store.put(completed);
        if (next) store.add(next);
        resolve(true);
      };
      request.onerror = () => reject(new Error("The task could not be checked before completion."));
    });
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
