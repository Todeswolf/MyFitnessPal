// Persistence in the browser: the SQLite file is stored as one value in
// IndexedDB. After every write the whole (small) database is saved again,
// so a crash can at most lose the very last change, never corrupt the file.

const DB_NAME = "myfintesspal";
const STORE = "kv";

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let conn: Promise<IDBDatabase> | null = null;
const getConn = () => (conn ??= idb());

export async function kvGet<T>(key: string): Promise<T | undefined> {
  const db = await getConn();
  return new Promise((resolve, reject) => {
    const req = db.transaction(STORE, "readonly").objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Writes all entries in one IndexedDB transaction (all or nothing). */
export async function kvSet(entries: Record<string, unknown>): Promise<void> {
  const db = await getConn();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const st = tx.objectStore(STORE);
    for (const [k, v] of Object.entries(entries)) st.put(v, k);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB-Transaktion abgebrochen"));
  });
}

/** Ask the browser not to evict our data under storage pressure. */
export async function requestPersistence(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}

export async function storageInfo(): Promise<{ persisted: boolean | null; usage: number | null }> {
  try {
    const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null;
    const est = navigator.storage?.estimate ? await navigator.storage.estimate() : null;
    return { persisted, usage: est?.usage ?? null };
  } catch {
    return { persisted: null, usage: null };
  }
}

/** Hold an exclusive lock for the lifetime of the page. Two tabs with their
 *  own in-memory copy would overwrite each other's changes. */
export function acquireSingleTabLock(): Promise<boolean> {
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  if (!locks) return Promise.resolve(true);
  return new Promise((resolve) => {
    void locks.request("myfintesspal-db", { ifAvailable: true }, (lock) => {
      resolve(lock !== null);
      return lock ? new Promise<void>(() => {}) : undefined; // keep it until the page closes
    });
  });
}
