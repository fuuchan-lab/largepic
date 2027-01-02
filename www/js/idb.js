// IndexedDB を使うときの共通部分（作業中の画像・途中経過・ライブラリで使う）
export function database(name, upgrade) {
  let dbp = null;
  const open = () => {
    dbp ||= new Promise((res, rej) => {
      const r = indexedDB.open(name, 1);
      r.onupgradeneeded = () => upgrade(r.result);
      r.onsuccess = () => {
        const db = r.result;
        db.onclose = () => { dbp = null; };   // 端末に接続を切られた：次に使うときに開き直す
        res(db);
      };
      r.onerror = () => { dbp = null; rej(r.error); };   // 失敗を覚えたままにしない
    });
    return dbp;
  };
  const begin = async (stores, mode) => (await open()).transaction(stores, mode);

  // stores を使う処理 fn(t) を1つの取引で行う。fn が IDBRequest を返せば、その結果を返す。書き込みが済む（失敗する）まで待つ
  return async (stores, mode, fn) => {
    let t;
    try {
      t = await begin(stores, mode);
    } catch (e) {
      // iPhone では、裏に置いている間に接続が切れ、知らせが来ないことがある。開き直して1回だけやり直す
      if (e?.name !== 'InvalidStateError') throw e;
      dbp = null;
      t = await begin(stores, mode);
    }
    return new Promise((res, rej) => {
      let out;
      t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out);
      t.onerror = (e) => rej(e.target.error || t.error);
      t.onabort = () => rej(t.error || new Error('端末に保存できませんでした'));
      out = fn(t);
    });
  };
}
