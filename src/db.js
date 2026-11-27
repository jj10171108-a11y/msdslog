// IndexedDB: 대장 메타데이터(글자)만 저장한다. PDF 바이트는 저장하지 않는다.
const DB_NAME = 'msdslog';
const DB_VER = 1;
let dbp = null;

function openDb(){
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject)=>{
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('documents')) db.createObjectStore('documents', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn){
  return openDb().then(db => new Promise((resolve, reject)=>{
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; }).catch(reject);
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export async function loadDocs(){
  try {
    return await tx('documents', 'readonly', s => new Promise((res, rej)=>{
      const r = s.getAll();
      r.onsuccess = () => res(r.result || []);
      r.onerror = () => rej(r.error);
    }));
  } catch(e){ console.warn('IndexedDB load failed', e); return []; }
}

export async function putDoc(doc){
  const copy = { ...doc };
  delete copy._bytes; // 안전장치
  try { await tx('documents', 'readwrite', s => s.put(copy)); } catch(e){ console.warn('putDoc failed', e); }
}

export async function removeDoc(id){
  try { await tx('documents', 'readwrite', s => s.delete(id)); } catch(e){ console.warn('removeDoc failed', e); }
}

export async function clearDocs(){
  try { await tx('documents', 'readwrite', s => s.clear()); } catch(e){ console.warn('clearDocs failed', e); }
}

export async function loadMeta(key, fallback){
  try {
    const row = await tx('meta', 'readonly', s => new Promise((res, rej)=>{
      const r = s.get(key);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    }));
    return row ? row.v : fallback;
  } catch(e){ return fallback; }
}

export async function saveMeta(key, value){
  try { await tx('meta', 'readwrite', s => s.put({ k: key, v: value })); } catch(e){ console.warn('saveMeta failed', e); }
}
