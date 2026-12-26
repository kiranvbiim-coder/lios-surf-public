// The pictures added and not sent in a tab: they stay with their tab also after reopening. Too big for localStorage, so IndexedDB.
import type { Attachment } from "../ipc";
import { orElse, quiet } from "../failed";

const DB = "lios.groupsurf", STORE = "pictures";
function store<T>(mode: IDBTransactionMode, what: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => void open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result, ask = what(db.transaction(STORE, mode).objectStore(STORE));
      ask.onsuccess = () => { resolve(ask.result); db.close(); };
      ask.onerror = () => { reject(ask.error); db.close(); };
    };
  });
}
export const savePictures = (chat: string, list: Attachment[]): void => void store("readwrite", (s) => (list.length ? s.put(list, chat) : s.delete(chat)) as IDBRequest<unknown>).catch(quiet("the pictures then last as long as the window"));
export const readPictures = (chat: string): Promise<Attachment[]> => store<Attachment[] | undefined>("readonly", (s) => s.get(chat) as IDBRequest<Attachment[] | undefined>).then((l) => l ?? [], orElse([] as Attachment[], "the box then shows none"));
