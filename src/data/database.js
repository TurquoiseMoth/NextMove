const DATABASE_NAME = "nextmove";
const DATABASE_VERSION = 1;

export function openDatabase() {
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
        tasks.createIndex("status", "status", { unique: false });
        tasks.createIndex("scheduleStartAt", "schedule.startAt", { unique: false });
      }
      if (!database.objectStoreNames.contains("settings")) {
        database.createObjectStore("settings", { keyPath: "key" });
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => reject(request.error || new Error("The local database could not be opened."));
    request.onblocked = () => {
      reject(new Error("Another NextMove tab is blocking a database update. Close or refresh it, then try again."));
    };
  });
}

export function runTransaction(database, storeNames, mode, operation) {
  return new Promise((resolve, reject) => {
    let result;
    const transaction = database.transaction(storeNames, mode);
    let failedError = null;

    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error || failedError || new Error("The database change was cancelled."));
    transaction.onerror = () => {
      failedError = transaction.error || new Error("The database transaction failed.");
    };

    try {
      result = operation(transaction);
    } catch (error) {
      failedError = error;
      transaction.abort();
    }
  });
}
