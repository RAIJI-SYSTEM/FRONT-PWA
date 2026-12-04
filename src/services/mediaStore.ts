/**
 * Cópias dos anexos do chat guardadas NESTE aparelho (IndexedDB: funciona no navegador e
 * no app Android). O S3 é só o "correio": guarda o arquivo por ~24 h para cada aparelho
 * baixar a sua cópia. Depois disso, quem já baixou continua vendo; quem não baixou vê
 * "expirado".
 *
 *   files     id do anexo -> arquivo (Blob)
 *   forgotten id do anexo -> quando a pessoa apagou deste aparelho (não baixa de novo sozinho)
 */
export interface MediaStore {
  get(id: string): Promise<Blob | null>;
  save(id: string, blob: Blob): Promise<void>;
  /** Apaga a cópia e lembra que foi a pessoa que apagou */
  forget(id: string): Promise<void>;
  isForgotten(id: string): Promise<boolean>;
  /** Desfaz o "apagar": o arquivo volta a ser baixado se ainda estiver no servidor */
  unforget(id: string): Promise<void>;
}

const DB_NAME = 'raiji-media';
const FILES = 'files';
const FORGOTTEN = 'forgotten';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES);
      if (!db.objectStoreNames.contains(FORGOTTEN)) db.createObjectStore(FORGOTTEN);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

function run<T>(storeNames: string[], mode: IDBTransactionMode, work: (tx: IDBTransaction) => IDBRequest<T> | void): Promise<T | undefined> {
  return openDb().then(
    (db) =>
      new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        const request = work(tx);
        tx.oncomplete = () => resolve(request ? request.result : undefined);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      }),
  );
}

let persistAsked = false;
/** Pede ao navegador para não apagar estes arquivos quando faltar espaço */
function askPersistence() {
  if (persistAsked) return;
  persistAsked = true;
  void navigator.storage?.persist?.().catch(() => undefined);
}

const indexedDbStore: MediaStore = {
  async get(id) {
    const value = await run<unknown>([FILES], 'readonly', (tx) => tx.objectStore(FILES).get(id));
    return value instanceof Blob ? value : null;
  },
  async save(id, blob) {
    askPersistence();
    await run([FILES, FORGOTTEN], 'readwrite', (tx) => {
      tx.objectStore(FORGOTTEN).delete(id);
      tx.objectStore(FILES).put(blob, id);
    });
  },
  async forget(id) {
    await run([FILES, FORGOTTEN], 'readwrite', (tx) => {
      tx.objectStore(FILES).delete(id);
      tx.objectStore(FORGOTTEN).put(Date.now(), id);
    });
  },
  async isForgotten(id) {
    const value = await run<unknown>([FORGOTTEN], 'readonly', (tx) => tx.objectStore(FORGOTTEN).get(id));
    return value !== undefined;
  },
  async unforget(id) {
    await run([FORGOTTEN], 'readwrite', (tx) => {
      tx.objectStore(FORGOTTEN).delete(id);
    });
  },
};

/** Sem IndexedDB (renderização no servidor, navegador muito antigo): nada fica guardado */
const noStore: MediaStore = {
  get: async () => null,
  save: async () => undefined,
  forget: async () => undefined,
  isForgotten: async () => false,
  unforget: async () => undefined,
};

export const mediaStore: MediaStore = typeof indexedDB === 'undefined' ? noStore : indexedDbStore;
