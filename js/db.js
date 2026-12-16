// Lưu trữ bằng IndexedDB. Không dùng localStorage cho dữ liệu hay ảnh.
//   projects: { code, data (hồ sơ khảo sát), base_version, loaded_at, updated_at, exported_at, dirty }
//   files:    { id, code, kind ('photo' | 'sketch_png' | 'sketch_strokes'), name, element_id, dim_id, blob, taken_at }

const DB_NAME = "phieu-do";
const DB_VERSION = 1;
let dbPromise = null;

function open() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("projects")) db.createObjectStore("projects", { keyPath: "code" });
      if (!db.objectStoreNames.contains("files")) {
        const s = db.createObjectStore("files", { keyPath: "id", autoIncrement: true });
        s.createIndex("code", "code");
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    Promise.resolve(fn(s)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error("Giao dịch bị hủy"));
  }));
}

const req2p = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export const listProjects = () => tx("projects", "readonly", (s) => req2p(s.getAll()));
export const getProject = (code) => tx("projects", "readonly", (s) => req2p(s.get(code)));
export const putProject = (p) => tx("projects", "readwrite", (s) => req2p(s.put(p)));

export async function deleteProject(code) {
  const files = await listFiles(code);
  await tx("files", "readwrite", (s) => Promise.all(files.map((f) => req2p(s.delete(f.id)))));
  await tx("projects", "readwrite", (s) => req2p(s.delete(code)));
}

export const addFile = (f) => tx("files", "readwrite", (s) => req2p(s.add(f)));
export const putFile = (f) => tx("files", "readwrite", (s) => req2p(s.put(f)));
export const deleteFile = (id) => tx("files", "readwrite", (s) => req2p(s.delete(id)));
export const listFiles = (code) => tx("files", "readonly", (s) => req2p(s.index("code").getAll(code)));

/** Xin trình duyệt giữ dữ liệu lâu dài (Safari có thể xóa dữ liệu trang web không dùng 7 ngày). */
export async function persist() {
  if (!navigator.storage) return { persisted: false, supported: false };
  let persisted = navigator.storage.persisted ? await navigator.storage.persisted() : false;
  if (!persisted && navigator.storage.persist) persisted = await navigator.storage.persist();
  const est = navigator.storage.estimate ? await navigator.storage.estimate() : {};
  return { persisted, supported: true, usage: est.usage, quota: est.quota };
}
