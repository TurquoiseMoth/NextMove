import { getDatabase, runTransaction } from "./database.js";
import {
  canonicalFocusSession,
  isValidActiveFocusTimer,
  isValidFocusSession,
} from "../domain/focus-session.js";

export const ACTIVE_TIMER_KEY = "activeFocusTimer";

export async function getFocusSessions() {
  const db = await getDatabase();
  return runTransaction(db, ["focusSessions"], "readonly", (transaction) => {
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore("focusSessions").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(new Error("Focus history could not be read from local storage."));
    });
  });
}

export async function getActiveFocusTimer() {
  const db = await getDatabase();
  return runTransaction(db, ["settings"], "readonly", (transaction) => {
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore("settings").get(ACTIVE_TIMER_KEY);
      request.onsuccess = () => resolve(request.result?.value ?? null);
      request.onerror = () =>
        reject(new Error("The active focus timer could not be read."));
    });
  });
}

export async function startActiveFocusTimer(timer) {
  if (!isValidActiveFocusTimer(timer)) {
    throw new Error("The focus timer state is invalid and was not saved.");
  }
  const db = await getDatabase();
  return runTransaction(db, ["settings"], "readwrite", (transaction) => {
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore("settings");
      const request = store.get(ACTIVE_TIMER_KEY);
      request.onsuccess = () => {
        if (request.result?.value) {
          resolve(false);
          return;
        }
        store.put({ key: ACTIVE_TIMER_KEY, value: timer });
        resolve(true);
      };
      request.onerror = () =>
        reject(new Error("A focus session could not be started."));
    });
  });
}

export async function updateActiveFocusTimer(timer, expectedSessionId) {
  if (!isValidActiveFocusTimer(timer)) {
    throw new Error("The focus timer state is invalid and was not saved.");
  }
  const db = await getDatabase();
  return runTransaction(db, ["settings"], "readwrite", (transaction) => {
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore("settings");
      const request = store.get(ACTIVE_TIMER_KEY);
      request.onsuccess = () => {
        if (request.result?.value?.sessionId !== expectedSessionId) {
          resolve(false);
          return;
        }
        store.put({ key: ACTIVE_TIMER_KEY, value: timer });
        resolve(true);
      };
      request.onerror = () =>
        reject(new Error("The focus session could not be updated."));
    });
  });
}

export async function clearActiveFocusTimer(expectedSessionId) {
  const db = await getDatabase();
  return runTransaction(db, ["settings"], "readwrite", (transaction) => {
    return new Promise((resolve, reject) => {
      const store = transaction.objectStore("settings");
      const request = store.get(ACTIVE_TIMER_KEY);
      request.onsuccess = () => {
        if (request.result?.value?.sessionId === expectedSessionId) {
          store.delete(ACTIVE_TIMER_KEY);
          resolve(true);
        } else {
          resolve(false);
        }
      };
      request.onerror = () =>
        reject(new Error("The active focus timer could not be updated."));
    });
  });
}

/**
 * Writes the final focus session and clears the active timer in one
 * transaction. Re-reads the active session id so a reload, a second tab, or a
 * duplicate completion cannot record the same session twice.
 */
export async function finishFocusSession(session, expectedSessionId) {
  const canonical = canonicalFocusSession(session);
  if (!isValidFocusSession(canonical, { strict: true })) {
    throw new Error("The focus session record is invalid and was not saved.");
  }
  const db = await getDatabase();
  return runTransaction(db, ["focusSessions", "settings"], "readwrite", (transaction) => {
    return new Promise((resolve, reject) => {
      const settings = transaction.objectStore("settings");
      const request = settings.get(ACTIVE_TIMER_KEY);
      request.onsuccess = () => {
        if (request.result?.value?.sessionId !== expectedSessionId) {
          resolve(false);
          return;
        }
        transaction.objectStore("focusSessions").put(canonical);
        settings.delete(ACTIVE_TIMER_KEY);
        resolve(true);
      };
      request.onerror = () =>
        reject(new Error("The focus session could not be finalized."));
    });
  });
}
