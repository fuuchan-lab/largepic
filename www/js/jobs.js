// 動画取り込みの「途中経過」を端末に残す。
// 別のアプリを見ている間にブラウザがページを止めたり破棄したりしても、
// 戻ったときに、途中から続きを取り込める（動画ファイルと、選んだコマの一覧を保存しておく）。
import { database } from './idb.js';

const run = database('largepic-jobs', (db) => db.createObjectStore('kv'));

let current = null;

export const jobs = {
  // 取り込みを始めるとき。保存できなければ false（再開はできないが、取り込み自体は続ける）
  async start(meta, blob) {
    try {
      current = { ...meta, next: 0, savedAt: Date.now() };
      await run('kv', 'readwrite', (t) => { const kv = t.objectStore('kv'); kv.put(blob, 'video'); kv.put(current, 'meta'); });
      return true;
    } catch (e) {
      console.warn('途中経過を保存できません', e);
      current = null;
      return false;
    }
  },
  // 次に取り込むコマの番号を記録する
  async progress(next) {
    if (!current) return;
    current.next = next;
    try {
      await run('kv', 'readwrite', (t) => t.objectStore('kv').put(current, 'meta'));
    } catch { /* 無視 */ }
  },
  async load() {
    try {
      const meta = await run('kv', 'readonly', (t) => t.objectStore('kv').get('meta'));
      if (!meta) return null;
      const blob = await run('kv', 'readonly', (t) => t.objectStore('kv').get('video'));
      return blob ? { meta, blob } : null;
    } catch { return null; }
  },
  async clear() {
    current = null;
    try {
      await run('kv', 'readwrite', (t) => t.objectStore('kv').clear());
    } catch { /* 無視 */ }
  },
};
