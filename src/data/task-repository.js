import { openDatabase, runTransaction } from "./database.js";
import { validateStoredTask } from "../domain/task.js";

let databasePromise;

function database() {
  if (!databasePromise) databasePromise = openDatabase();
  return databasePromise;
}

export async function getAllTasks() {
  const db = await database();
  return runTransaction(db, ["tasks"], "readonly", (transaction) => {
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore("tasks").getAll();
      request.onsuccess = () => resolve(request.result.filter(validateStoredTask));
      request.onerror = () => reject(new Error("Tasks could not be read from local storage."));
    });
  });
}

export async function saveTask(task) {
  if (!validateStoredTask(task)) throw new Error("The task contains invalid data.");
  const db = await database();
  return runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    transaction.objectStore("tasks").put(task);
  });
}

export async function deleteTask(taskId) {
  const db = await database();
  await runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    transaction.objectStore("tasks").delete(taskId);
  });
}

/**
 * Replaces the entire tasks store in a single atomic IndexedDB transaction
 * after validating every incoming record.
 */
export async function replaceAllTasks(nextTasks) {
  if (!Array.isArray(nextTasks) || !nextTasks.every(validateStoredTask)) {
    throw new Error("The backup contains invalid task records.");
  }
  const db = await database();
  await runTransaction(db, ["tasks"], "readwrite", (transaction) => {
    const store = transaction.objectStore("tasks");
    store.clear();
    for (const task of nextTasks) {
      store.put(task);
    }
  });
}
