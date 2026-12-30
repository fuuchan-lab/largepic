// オフライン用の一覧（sw.js の FILES）に、アプリのファイルが漏れなく入っているか
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import vm from 'node:vm';
const www = new URL('../www/', import.meta.url);
const ctx = { self: { addEventListener() {} } };
const files = vm.runInNewContext(readFileSync(new URL('sw.js', www), 'utf8') + ';FILES', ctx);
const missing = readdirSync(new URL('js/', www)).map((f) => 'js/' + f).filter((f) => !files.includes(f));
const gone = [...files].filter((f) => f !== './' && !existsSync(new URL(f, www)));
if (missing.length || gone.length) { console.log('NG', { missing, gone }); process.exit(1); }
console.log('OK オフライン用の一覧に漏れがない', files.length);
