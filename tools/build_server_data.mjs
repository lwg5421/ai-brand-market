// 서버(Cloudflare Worker)가 쓸 시세 데이터 모듈을 만듭니다: server/gen/market.mjs
//   node tools/build_server_data.mjs
// 화면과 같은 data/market.js, data/balance.js, js/config.js를 그대로 담아, 서버와 화면이 같은 시세로 계산하게 합니다.
// 결과 파일은 만들어 쓰는 것이라 저장소에 올리지 않습니다(.gitignore).

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (file, name) => {
  const f = path.join(ROOT, file);
  if (!fs.existsSync(f)) return null;
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(f, 'utf8'), ctx);
  return ctx.window[name];
};

const DATA = load('data/market.js', 'MARKET_DATA');
if (!DATA || !Array.isArray(DATA.weeks) || !DATA.weeks.length) throw new Error('data/market.js가 비어 있어요.');
const BY_CAT = load('data/balance.js', 'BALANCE_BY_CAT');
const BALANCE = require('../js/config.js');

const out = path.join(ROOT, 'server', 'gen', 'market.mjs');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, `// 자동 생성 파일 (node tools/build_server_data.mjs). 고치지 마세요.
export const DATA = ${JSON.stringify(DATA)};
export const BALANCE = ${JSON.stringify(BALANCE)};
export const BY_CAT = ${JSON.stringify(BY_CAT)};
export const VERSION = ${JSON.stringify(DATA.generatedAt + '/' + DATA.weeks[DATA.weeks.length - 1])};
`);
console.log(`server/gen/market.mjs: ${DATA.weeks.length}주, 최근 ${DATA.weeks[DATA.weeks.length - 1]}`);
