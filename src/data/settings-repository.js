import { getDatabase, runTransaction } from "./database.js";

export async function getSetting(key) {
  const db = await getDatabase();
  return runTransaction(db, ["settings"], "readonly", (transaction) => {
    return new Promise((resolve, reject) => {
      const request = transaction.objectStore("settings").get(key);
      request.onsuccess = () => resolve(request.result?.value ?? null);
      request.onerror = () => reject(new Error("A preference could not be read."));
    });
  });
}

export async function setSetting(key, value) {
  const db = await getDatabase();
  await runTransaction(db, ["settings"], "readwrite", (transaction) => {
    transaction.objectStore("settings").put({ key, value });
  });
}
