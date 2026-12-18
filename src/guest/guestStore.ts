// Persists the guest SQLite file in IndexedDB. The bytes are only read in this browser.

const databaseName = 'souvenir-ledger-guest'
const storeName = 'files'
const key = 'guest.sqlite'

function openStore() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(storeName)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const database = await openStore()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode)
      const request = action(transaction.objectStore(storeName))
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  } finally {
    database.close()
  }
}

export async function loadGuestBytes(): Promise<Uint8Array | undefined> {
  const stored = await withStore<unknown>('readonly', (store) => store.get(key))
  return stored instanceof Uint8Array ? stored : undefined
}

export async function saveGuestBytes(bytes: Uint8Array): Promise<void> {
  await withStore('readwrite', (store) => store.put(bytes, key))
}
