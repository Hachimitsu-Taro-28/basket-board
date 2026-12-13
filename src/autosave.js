// 段階⑤：作業中の自動の一時保存（Safariの中のデータベース IndexedDB を使う）
//
// 動画ごとに最新の作業内容を1つ残し、新しい順に10本分まで持つ。
// Safariのプライベートモードや容量不足などで使えないときは、何もしない（エラーは出さない）。
// ※ Safariは、7日ほど使わないサイトのデータを消すことがある。大事なものは「保存」でファイルにする。
import { pruneKeys } from './saveFile.js';

const DB_NAME = 'basket-board';
const STORE = 'autosave';
const KEEP = 10;

let dbPromise = null;
function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const store = req.result.createObjectStore(STORE, { keyPath: 'key' });
          store.createIndex('savedAt', 'savedAt');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
        req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function getAutosave(key) {
  const db = await openDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE).objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result ? req.result.data : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function putAutosave(key, data) {
  const db = await openDb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      store.put({ key, savedAt: Date.now(), data });
      // 古いものを消す（中身は読まずに、キーと保存時刻だけ見る）
      const entries = [];
      const cur = store.index('savedAt').openKeyCursor();
      cur.onsuccess = () => {
        const c = cur.result;
        if (c) { entries.push({ key: c.primaryKey, savedAt: c.key }); c.continue(); return; }
        for (const k of pruneKeys(entries, KEEP)) store.delete(k);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
