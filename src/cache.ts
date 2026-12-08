/** Only original bytes and metadata are cached. Session tokens and signed URLs never enter this DB. */
const ArchiverCache = (() => {
  class BrowserCache implements MediaCache {
    private database?: Promise<IDBDatabase>;
    private open(): Promise<IDBDatabase> {
      return this.database ??= new Promise((resolve, reject) => {
        const request = indexedDB.open('chatgpt-project-archiver-assets', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('assets');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('Media cache could not open.'));
        request.onblocked = () => reject(new Error('Media cache is blocked by another extension tab.'));
      });
    }
    private async transact<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction('assets', mode);
        const request = operation(transaction.objectStore('assets'));
        // A successful write request can still be rolled back before commit.
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error ?? new Error('Media cache transaction aborted.'));
        transaction.onerror = () => reject(transaction.error ?? new Error('Media cache transaction failed.'));
      });
    }
    get(key: string): Promise<DownloadedMedia | undefined> { return this.transact('readonly', store => store.get(key)); }
    async put(key: string, value: DownloadedMedia): Promise<void> { await this.transact('readwrite', store => store.put(value, key)); }
    async clear(): Promise<void> { await this.transact('readwrite', store => store.clear()); }
  }
  return { BrowserCache };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ArchiverCache;
