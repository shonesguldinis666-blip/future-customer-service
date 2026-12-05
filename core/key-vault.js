// Extension-origin IndexedDB: persistent, not exposed through chrome.storage to content scripts.
// This is local storage, not an OS-encrypted credential vault.
globalThis.yushuKeyVault = {
  async access(mode, value) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("yushu-private-credentials", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("credentials");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return new Promise((resolve, reject) => {
      const tx = db.transaction("credentials", mode === "get" ? "readonly" : "readwrite");
      const store = tx.objectStore("credentials");
      const request = mode === "get" ? store.get("gemini") : mode === "set" ? store.put(value, "gemini") : store.delete("gemini");
      tx.oncomplete = () => { db.close(); resolve(request.result); };
      tx.onabort = tx.onerror = () => { db.close(); reject(tx.error || new Error("credential_storage_error")); };
    });
  }
};
