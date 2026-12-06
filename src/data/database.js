const DATABASE_NAME = "nextmove";
const DATABASE_VERSION = 3;

let databasePromise = null;

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!("indexedDB" in window)) {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }

    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      let tasks;
      if (!database.objectStoreNames.contains("tasks")) {
        tasks = database.createObjectStore("tasks", { keyPath: "id" });
      } else {
        tasks = request.transaction.objectStore("tasks");
      }
      if (!tasks.indexNames.contains("status")) {
        tasks.createIndex("status", "status", { unique: false });
      }
      if (!tasks.indexNames.contains("scheduleStartAt")) {
        tasks.createIndex("scheduleStartAt", "schedule.startAt", { unique: false });
      }
      if (!database.objectStoreNames.contains("settings")) {
        database.createObjectStore("settings", { keyPath: "key" });
      }
      if (!database.objectStoreNames.contains("focusSessions")) {
        const sessions = database.createObjectStore("focusSessions", { keyPath: "id" });
      }
      const sessions = database.objectStoreNames.contains("focusSessions")
        ? request.transaction.objectStore("focusSessions")
        : null;
      if (sessions && !sessions.indexNames.contains("startedAt")) {
        sessions.createIndex("startedAt", "startedAt", { unique: false });
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () =>
      reject(request.error || new Error("The local database could not be opened."));
    request.onblocked = () => {
      reject(
        new Error(
          "Another NextMove tab is blocking a database update. Close or refresh it, then try again.",
        ),
      );
    };
  });
}

export function getDatabase() {
  if (!databasePromise) {
    databasePromise = openDatabase().catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

export function runTransaction(database, storeNames, mode, operation) {
  return new Promise((resolve, reject) => {
    let result;
    let failedError = null;
    const transaction = database.transaction(storeNames, mode);

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () =>
      reject(
        failedError ||
          transaction.error ||
          new Error("The database change was cancelled. Nothing was saved."),
      );
    transaction.onerror = () => {
      failedError = transaction.error || new Error("The database transaction failed.");
    };

    try {
      result = operation(transaction);
    } catch (error) {
      failedError = error;
      try {
        transaction.abort();
      } catch {
        /* transaction already finished */
      }
    }
  });
}
