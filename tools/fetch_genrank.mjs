// GenRank.com API에서 데이터를 받아 data/market.js 를 만듭니다.
// 출처: GenRank.com (https://www.genrank.com/data/api)
//
// 사용:
//   node tools/fetch_genrank.mjs --probe     # 요청 1번: 키·한도·최신 측정 주 확인
//   node tools/fetch_genrank.mjs --list      # 요청 1번: 카테고리 목록을 보여 줌 (업종 고르기용)
//   node tools/fetch_genrank.mjs             # 데이터 받기 → data/market.js
//   node tools/fetch_genrank.mjs --fresh     # 저장해 둔 응답을 쓰지 않고 새로 받기
//   node tools/fetch_genrank.mjs --if-new    # 새 측정 결과가 있을 때만 받기 (매주 자동 갱신용)
//   node tools/fetch_genrank.mjs --offline   # 저장해 둔 응답만으로 다시 만들기 (키·네트워크 없이, 저장분에 없는 요청이 있으면 멈춤)
//
// 키: 환경변수 GENRANK_API_KEY, 또는 저장소 바로 바깥 폴더의 genrank.env 에 GENRANK_API_KEY=grk_... 한 줄 (--env 파일 로도 지정).
// 키는 화면에 출력하지 않고 저장소에 넣지 않습니다. 받은 응답은 tools/cache/ 에 저장합니다(.gitignore).
// 업종 선택은 tools/categories.json 이 있으면 그것을 따릅니다. 이 파일로 업종을 고정해 두어야
// 매주 새로 받아도 참가자가 가진 종목이 데이터에서 빠지지 않습니다. 예전에 있던 종목이 빠지면
// data/market.js 를 바꾸지 않고 멈춥니다(일부러 빼려면 --allow-drop).

import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { excerpt } from './quote.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, 'tools', 'cache');
const BASE = 'https://www.genrank.com/api/v2';
const LANG = 'ko';

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };

const WEEKS = Number(opt('--weeks', 26));     // 받을 주 수 (최대 104)
const STOCK_TOP = 15;                          // 이 순위 안에 한 번이라도 든 브랜드를 종목으로 둡니다
const CORE_MAX = Number(opt('--core', 12));    // 기본 업종 수 (예시 데이터와 같게)
const THEME_POOL = Number(opt('--themes', 8)); // 테마 업종 후보 수 (예시 데이터와 같게)
const THEME_COUNT = 4;                         // 매주 여는 테마 수 (js/config.js themeCount 와 같게)
const MIN_BRANDS = 12;                         // 상장(10위)하려면 브랜드가 이만큼은 있어야
const Q_PER_CAT = Number(opt('--questions', 8)); // 업종마다 질문 페이지를 만들 전국 질문 수 (검색량 점수가 높은 순)
const HIST_WEEKS = 12;                         // 질문별 AI 첫 번째 답 기록을 받을 주 수 (data의 주 목록에 있는 주만 씀)
const CACHE_HOURS = flag('--fresh') ? 0 : Number(opt('--cache-hours', 20));
const OFFLINE = flag('--offline');

/* ---------- 키 ---------- */

function loadKey() {
  if (process.env.GENRANK_API_KEY) return process.env.GENRANK_API_KEY.trim();
  const candidates = [opt('--env'), join(ROOT, '..', 'genrank.env')].filter(Boolean);
  for (const f of candidates) {
    if (!existsSync(f)) continue;
    // 한 줄 안에서만 읽습니다(키 칸이 비어 있을 때 다음 줄을 키로 읽지 않게)
    const m = readFileSync(f, 'utf8').replace(/^\uFEFF/, '').match(/^[ \t]*GENRANK_API_KEY[ \t]*=[ \t]*"?([^"\s]*)"?[ \t]*$/m);
    if (m && m[1].startsWith('grk_')) return m[1];
    if (m) {
      console.error(`API 키 칸이 비어 있거나 grk_로 시작하지 않습니다: ${f} 의 GENRANK_API_KEY= 뒤에 키를 넣어 주세요.`);
      process.exit(2);
    }
  }
  console.error('API 키가 없습니다. 저장소 바로 바깥 폴더의 genrank.env 에 GENRANK_API_KEY=grk_... 한 줄로 저장하거나 환경변수로 주세요.');
  process.exit(2);
}

/* ---------- 요청 (한도, 저장, 재시도) ---------- */

const stats = { network: 0, cached: 0, notModified: 0 };
let limitPerMin = 10;
let lastAt = 0;
let lastHeaders = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cacheFile(url) {
  return join(CACHE_DIR, createHash('sha1').update(url).digest('hex').slice(0, 20) + '.json');
}

async function api(path, params = {}, { fresh = false } = {}) {
  const q = new URLSearchParams({ language: LANG, ...params });
  const url = `${BASE}${path}?${q}`;
  const file = cacheFile(url);
  let cached = null;
  if (existsSync(file)) {
    cached = JSON.parse(readFileSync(file, 'utf8'));
    if (OFFLINE || (!fresh && Date.now() - cached.savedAt < CACHE_HOURS * 3600e3)) { stats.cached++; return cached.body; }
  }
  if (OFFLINE) throw new Error(`저장해 둔 응답이 없어요(--offline): ${path}?${q}\ndata/market.js는 그대로 둡니다.`);
  for (let attempt = 0; attempt < 6; attempt++) {
    // 분당 한도에 맞춰 간격을 둡니다
    const gap = Math.ceil(60000 / limitPerMin) + 150;
    const wait = lastAt + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();

    const headers = { Authorization: `Bearer ${KEY}`, Accept: 'application/json' };
    if (cached && cached.etag) headers['If-None-Match'] = cached.etag;
    let res;
    try {
      res = await fetch(url, { headers });
    } catch (e) {
      console.warn(`  연결 실패, 다시 시도: ${path} (${e.message})`);
      await sleep(3000 * (attempt + 1));
      continue;
    }
    stats.network++;
    lastHeaders = Object.fromEntries([...res.headers].filter(([k]) => k.startsWith('x-')));
    const lim = Number(res.headers.get('x-ratelimit-limit'));
    if (lim > 0) limitPerMin = lim;

    if (res.status === 304 && cached) {
      stats.notModified++;
      cached.savedAt = Date.now();
      writeFileSync(file, JSON.stringify(cached));
      return cached.body;
    }
    if (res.ok) {
      const body = await res.json();
      mkdirSync(CACHE_DIR, { recursive: true });
      writeFileSync(file, JSON.stringify({ url: path + '?' + q, etag: res.headers.get('etag'), savedAt: Date.now(), body }));
      return body;
    }
    let err = {};
    try { err = await res.json(); } catch { /* 본문 없음 */ }
    const retryAfter = Number(res.headers.get('retry-after') || err.retry_after_seconds || 10);
    if (res.status === 429 && err.code === 'QUOTA_EXCEEDED') {
      throw new Error(`오늘(또는 이번 달) 요청 한도를 다 썼습니다. ${err.error || ''}\n저장해 둔 응답은 남아 있으니, 한도가 풀린 뒤 같은 명령을 다시 실행하면 이어서 받습니다.`);
    }
    if (res.status === 429 || res.status === 503) {
      console.warn(`  ${res.status} ${err.code || ''}: ${retryAfter}초 기다렸다가 다시 시도합니다 (${path})`);
      await sleep((retryAfter + 1) * 1000);
      continue;
    }
    if (res.status === 401) throw new Error('키가 맞지 않습니다(401). genrank.env 의 키를 확인해 주세요.');
    if (res.status === 404) return null;
    throw new Error(`${res.status} ${err.code || ''} ${err.error || ''} (${path})`);
  }
  throw new Error(`여러 번 시도했지만 받지 못했습니다: ${path}`);
}

function quotaLine() {
  const h = lastHeaders;
  const parts = [];
  if (h['x-ratelimit-limit']) parts.push(`분당 ${h['x-ratelimit-limit']}`);
  if (h['x-quota-limit']) parts.push(`오늘 ${h['x-quota-remaining']}/${h['x-quota-limit']} 남음`);
  if (h['x-quota-month-limit']) parts.push(`이번 달 ${h['x-quota-month-remaining']}/${h['x-quota-month-limit']} 남음`);
  return parts.join(', ') || '(한도 정보 없음)';
}

/* ---------- 도움 함수 ---------- */

// 질문 기록(/questions/{slug}/history) → { e: [{ id?, name }], m: [AI마다 [주마다 첫 번째 답]] }
// 첫 번째 답: e의 번호. 여럿이 함께 1번째면 번호 배열, 상위 10개 밖의 브랜드를 먼저 말했거나 아무도 안 꼽았으면 -1, 그 주에 그 AI를 재지 않았으면 null.
// AI 순서는 data.models, 주 순서는 data.weeks와 같습니다.
function firstAnswers(h, cat, { models, weeks, wIndex, stockByEid, stockByEidCat }) {
  if (!h || !Array.isArray(h.points) || !h.points.length) return null;
  const e = [];
  const at = new Map();
  const nameOf = new Map((h.entities || []).map((x) => [x.id, x.name]));
  const idx = (eid) => {
    if (!at.has(eid)) {
      const st = stockByEidCat.get(`${eid}|${cat}`) || stockByEid.get(eid);
      at.set(eid, e.length);
      e.push(st ? { id: st.id, name: st.name } : { name: nameOf.get(eid) || '?' });
    }
    return at.get(eid);
  };
  for (const x of h.entities || []) idx(x.id);
  const cell = new Map();
  for (const p of h.points) {
    if (!p.model_id || !wIndex.has(p.week_start)) continue;
    const k = `${p.week_start}|${p.model_id}`;
    if (!cell.has(k)) cell.set(k, []);
    cell.get(k).push(p);
  }
  const m = models.map((mo) => weeks.map((wk) => {
    const ps = cell.get(`${wk}|${mo.id}`);
    if (!ps) return null;
    const top = ps.filter((p) => p.mentioned && p.rank === 1).map((p) => idx(p.entity_id)).sort((a, b) => a - b);
    return top.length === 0 ? -1 : top.length === 1 ? top[0] : top;
  }));
  if (m.every((row) => row.every((v) => v === null))) return null;
  return { e, m };
}

// 주 시작(일요일) 날짜의 ISO 주 번호: 월요일 기준. GenRank의 "2026-52 주"와 같습니다.
function isoWeek(weekStart) {
  const d = new Date(weekStart + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + 1); // 월요일
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return { year: d.getUTCFullYear(), week: Math.ceil(((d - y0) / 86400000 + 1) / 7) };
}

const weeksSince = (weekStart) => Math.round((new Date(weekStart + 'T00:00:00Z') - new Date('2026-01-04T00:00:00Z')) / (7 * 86400000));

// AI 답변 원문에서 브랜드가 나온 문장 고르기: tools/quote.mjs

/* ---------- 업종 고르기 ---------- */

// 기본 업종: 누구나 아는 업종을 이름으로 찾습니다(앞에 있을수록 먼저).
const CORE_NAMES = [
  '외식 프랜차이즈', '영상 스트리밍', '라이브 스트리밍', '은행', '신용카드', '이커머스',
  '장난감', '보드게임', '한국 영화', '트로트', '관광 명소', '암호화폐', '운동선수',
  '승용차', '커피', '치킨', '편의점', '배달', '항공', '스마트폰', '화장품', '웹사이트 빌더',
];
// 테마 업종: 아무도 답을 모르는 쪽의 섹터
const THEME_SECTORS = ['개념 및 지식', '동물 및 자연', '활동 및 실천', '이벤트 및 경험', '조직'];

function buildTree(cats) {
  const byKey = new Map(cats.map((c) => [c.key, c]));
  const hasChild = new Set(cats.map((c) => c.parent_key).filter(Boolean));
  const rootOf = (c) => {
    let cur = c;
    for (let i = 0; i < 20 && cur.parent_key && byKey.has(cur.parent_key); i++) cur = byKey.get(cur.parent_key);
    return cur;
  };
  return { byKey, isLeaf: (c) => !hasChild.has(c.key), rootOf };
}

function chooseCategories(cats, tree) {
  const manual = join(ROOT, 'tools', 'categories.json');
  if (existsSync(manual)) {
    const j = JSON.parse(readFileSync(manual, 'utf8'));
    console.log('업종 선택: tools/categories.json 을 따릅니다.');
    return { core: j.core.filter((k) => tree.byKey.has(k)), theme: j.theme.filter((k) => tree.byKey.has(k)) };
  }
  // questions는 그 업종의 전국 질문 수입니다. geo_mode는 language=ko 목록에서 비어 있을 때가 있어서, 도시·광역 업종만 뺍니다.
  const usable = cats.filter((c) => tree.isLeaf(c) && (c.brands || 0) >= MIN_BRANDS && (c.questions || 0) > 0 && c.geo_mode !== 'city' && c.geo_mode !== 'metro');
  const core = [];
  for (const name of CORE_NAMES) {
    if (core.length >= CORE_MAX) break;
    const hits = usable.filter((c) => (c.name_ko || '').includes(name) && !core.includes(c.key))
      .sort((a, b) => b.questions - a.questions);
    if (hits.length) core.push(hits[0].key);
  }
  const themeSector = (c) => THEME_SECTORS.includes(tree.rootOf(c).name_ko);
  if (core.length < 10) {
    for (const c of usable.filter((c) => !themeSector(c)).sort((a, b) => b.questions - a.questions)) {
      if (core.length >= 10) break;
      if (!core.includes(c.key)) core.push(c.key);
    }
  }
  const theme = usable.filter((c) => themeSector(c) && !core.includes(c.key))
    .sort((a, b) => b.questions - a.questions || a.key.localeCompare(b.key))
    .slice(0, THEME_POOL).map((c) => c.key);
  return { core, theme };
}

/* ---------- 실행 ---------- */

const KEY = OFFLINE ? '' : loadKey();

async function probe() {
  const runs = await api('/runs', { weeks: 4 });
  console.log('키: 정상');
  console.log('한도:', quotaLine());
  for (const r of (runs && runs.runs) || []) {
    console.log(`  ${r.week_start} ${r.scope} ${r.status} ${r.questions_completed}/${r.questions_total}`);
  }
}

async function list() {
  const { categories } = await api('/categories', { limit: 1000 });
  const tree = buildTree(categories);
  const rows = categories.filter((c) => tree.isLeaf(c))
    .map((c) => ({ sector: tree.rootOf(c).name_ko, key: c.key, name: c.name_ko, brands: c.brands, questions: c.questions, geo: c.geo_mode }))
    .sort((a, b) => a.sector.localeCompare(b.sector) || b.questions - a.questions);
  for (const r of rows) console.log(`${r.sector}\t${r.key}\t${r.name}\t브랜드 ${r.brands}\t질문 ${r.questions}\t${r.geo}`);
  console.log(`\n잎 카테고리 ${rows.length}개 / 전체 ${categories.length}개. 한도: ${quotaLine()}`);
}

// GitHub Actions에 결과를 알려 줍니다 (다른 곳에서는 아무 일도 하지 않음)
function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

// 지금 data/market.js 의 마지막 측정 주와 종목 목록
function currentData() {
  const f = join(ROOT, 'data', 'market.js');
  if (!existsSync(f)) return null;
  const m = readFileSync(f, 'utf8').match(/window\.MARKET_DATA = (\{.*\});\s*$/s);
  if (!m) return null;
  const d = JSON.parse(m[1]);
  return { asOf: d.asOf, ids: new Set(d.stocks.map((s) => s.id)), divCounts: d.source === 'genrank' && d.divCounts && typeof d.divCounts === 'object' ? d.divCounts : null };
}

async function main() {
  const before = currentData();
  if (flag('--if-new')) {
    const runs = await api('/runs', { weeks: 2 }, { fresh: true });
    const done = ((runs && runs.runs) || []).filter((r) => r.scope === 'national' && r.status === 'completed').map((r) => r.week_start).sort();
    const latest = done[done.length - 1];
    if (!latest || (before && latest <= before.asOf)) {
      console.log(`새 측정 결과가 없어요. 지금 데이터 ${before ? before.asOf : '없음'}, GenRank.com 최신 완료 ${latest || '없음'}`);
      setOutput('changed', 'false');
      return;
    }
    console.log(`새 측정 결과: ${latest} (지금 데이터 ${before ? before.asOf : '없음'})`);
  }
  console.log('GenRank.com 데이터 받기 시작');
  const modelsRes = await api('/models');
  const models = (modelsRes.models || []).slice().sort((a, b) => b.weight - a.weight)
    .map((x) => ({ id: x.model_id, name: x.name, weight: x.weight }));
  console.log(`AI ${models.length}곳: ${models.map((x) => x.name).join(', ')}`);

  const { categories: allCats } = await api('/categories', { limit: 1000 });
  const tree = buildTree(allCats);
  const pick = chooseCategories(allCats, tree);
  console.log(`기본 업종 ${pick.core.length}개, 테마 후보 ${pick.theme.length}개`);
  const chosen = [...pick.core.map((k) => [k, 'core']), ...pick.theme.map((k) => [k, 'theme'])];
  if (flag('--plan')) {
    for (const [k, kind] of chosen) { const c = tree.byKey.get(k); console.log(`  ${kind === 'core' ? '기본' : '테마'}\t${tree.rootOf(c).name_ko}\t${c.name_ko}\t(${k}) 브랜드 ${c.brands}, 질문 ${c.questions}`); }
    console.log(`요청 예상: ${chosen.length * 4}번. 한도: ${quotaLine()}`);
    return;
  }

  if (!chosen.length) throw new Error('고를 수 있는 업종이 없습니다. /categories 응답 모양을 확인해 주세요. (data/market.js는 그대로 둡니다)');
  // 요청 수 미리 세기: 업종마다 3번(이력, AI별 언급, 질문 목록) + 대표 질문 답변(질문 하나가 1번으로 셈).
  // 질문을 더 받는 몫은 남은 한도 안에서만 씁니다. 오늘 한도가 모자라면 시작하지 않습니다.
  const need = chosen.length * 4;
  const left = Number(lastHeaders['x-quota-remaining']);
  console.log(`이번에 쓸 요청: 최대 ${need}번 (저장해 둔 응답은 다시 받지 않음). 한도: ${quotaLine()}`);
  if (Number.isFinite(left) && left < need && !flag('--force')) {
    throw new Error(`오늘 남은 요청(${left}번)이 모자랄 수 있습니다. 업종 수를 줄이거나(--core, --themes) 내일 다시 실행해 주세요. 저장해 둔 응답은 이어서 씁니다.`);
  }

  // 업종별 이력·AI별 언급·질문
  const perCat = {};
  for (const [i, [key, kind]] of chosen.entries()) {
    const c = tree.byKey.get(key);
    process.stdout.write(`  (${i + 1}/${chosen.length}) ${c.name_ko} ... `);
    const history = await api(`/categories/${key}/history`, { weeks: WEEKS, top: 50 });
    const matrix = await api(`/categories/${key}/matrix`, { limit: STOCK_TOP });
    const qs = await api(`/categories/${key}/questions`, { limit: 50 });
    perCat[key] = { kind, cat: c, history, matrix, qs };
    console.log(`${history ? history.weeks.length : 0}주`);
  }

  // 모든 업종의 주를 합쳐 하나의 주 목록으로
  const weekSet = new Set();
  const methodology = {};
  for (const { history } of Object.values(perCat)) {
    for (const w of (history && history.weeks) || []) { weekSet.add(w.week_start); methodology[w.week_start] = w.methodology_version; }
  }
  // 측정 방식 버전이 없는 주는 측정을 시작하던 덜 찬 주라서 뺍니다(2026-10-18: 점수 합이 다른 주의 절반, 다음 주 순위가 평균 16칸 바뀜).
  const dropped = [...weekSet].filter((w) => !methodology[w]).sort();
  if (dropped.length) console.log(`측정 방식 버전이 없는 주 ${dropped.length}개는 뺍니다: ${dropped.join(', ')}`);
  const weeks = [...weekSet].filter((w) => methodology[w]).sort().slice(-WEEKS);
  const wIndex = new Map(weeks.map((w, i) => [w, i]));
  const empty = () => weeks.map(() => null);

  const sectorsMap = new Map();
  const categories = [];
  const stocks = [];
  const totals = {};
  const floors = {};
  const ai = {};
  const aiTrials = {};
  const questionOf = {};
  const questionsOf = {}; // 업종 → 질문 페이지를 만들 질문들

  for (const [key, { kind, cat, history, matrix, qs }] of Object.entries(perCat)) {
    if (!history || !history.points || !history.points.length) { console.warn(`  건너뜀(이력 없음): ${cat.name_ko}`); continue; }
    const root = tree.rootOf(cat);
    sectorsMap.set(root.key, root.name_ko);

    // 화면에 보여 줄 대표 질문: 전국 질문 중 검색량 점수가 가장 높은 것
    const activeQs = ((qs && qs.questions) || []).filter((q) => q.status === 'active' && !q.region_id);
    activeQs.sort((a, b) => ((b.rank && b.rank.score) || 0) - ((a.rank && a.rank.score) || 0));
    const q0 = activeQs[0] || null;
    if (q0) questionOf[key] = q0;
    questionsOf[key] = activeQs.slice(0, Q_PER_CAT);
    categories.push({ key, name: cat.name_ko, sector: root.key, kind, question: q0 ? q0.text : null });

    // 주마다 상위 50개 점수 합(점유율의 분모)과 마지막 점수
    totals[key] = empty();
    floors[key] = empty();
    const byWeek = new Map();
    for (const p of history.points) {
      if (!wIndex.has(p.week_start)) continue;
      if (!byWeek.has(p.week_start)) byWeek.set(p.week_start, []);
      byWeek.get(p.week_start).push(p);
    }
    for (const [wk, pts] of byWeek) {
      const i = wIndex.get(wk);
      totals[key][i] = Math.round(pts.reduce((a, p) => a + p.score, 0) * 1000) / 1000;
      floors[key][i] = Math.min(...pts.map((p) => p.score));
    }

    // 종목: 기간 안에 한 번이라도 STOCK_TOP 안에 든 브랜드
    const best = new Map();
    for (const p of history.points) best.set(p.entity_id, Math.min(best.get(p.entity_id) ?? 1e9, p.rank));
    const entById = new Map(history.entities.map((e) => [e.id, e]));
    const mRows = new Map(((matrix && matrix.rows) || []).map((r) => [r.id, r]));
    if (matrix && matrix.rows && matrix.rows.length) {
      const cells = matrix.rows[0].cells;
      aiTrials[key] = models.map((mo) => { const c = cells.find((x) => x.model_id === mo.id); return c ? c.trials : 0; });
    }
    for (const [eid, r] of best) {
      if (r > STOCK_TOP) continue;
      const e = entById.get(eid);
      if (!e) continue;
      const id = `${key}:${e.slug}`;
      const ranks = empty();
      const scores = empty();
      for (const p of history.points) {
        if (p.entity_id !== eid || !wIndex.has(p.week_start)) continue;
        ranks[wIndex.get(p.week_start)] = p.rank;
        scores[wIndex.get(p.week_start)] = p.score;
      }
      stocks.push({ id, cat: key, name: e.name, slug: e.slug, eid, ranks, scores });
      const row = mRows.get(eid);
      if (row) {
        ai[id] = models.map((mo) => { const c = row.cells.find((x) => x.model_id === mo.id); return c ? c.mentions : 0; });
      }
    }
  }

  // 종목 리포트: 대표 질문의 AI 답변 원문에서 브랜드가 나온 문장
  // 같은 요청으로 질문 페이지(AI마다 꼽은 브랜드와 순서)에 쓸 답도 받습니다. 50개씩 한 번에.
  const reports = {};
  // /questions/results는 질문 하나를 요청 1번으로 셉니다. 대표 질문을 먼저 넣고, 남은 한도(5번 남김) 안에서 업종마다 돌아가며 더 넣습니다.
  const rep = Object.values(questionOf).map((q) => q.slug);
  const leftNow = Number(lastHeaders['x-quota-remaining']);
  // 한도를 모르면(모두 저장분에서 읽은 경우) 다 넣습니다. 넘치면 GenRank가 통째로 거절하고 그 요청은 세지 않습니다.
  const qBudget = Number.isFinite(leftNow) ? Math.max(0, leftNow - 5) : Infinity;
  const slugs = rep.slice(0, qBudget);
  for (let k = 1; k < Q_PER_CAT && slugs.length < qBudget; k++) {
    for (const list of Object.values(questionsOf)) {
      if (slugs.length >= qBudget) break;
      if (list[k] && !slugs.includes(list[k].slug)) slugs.push(list[k].slug);
    }
  }
  console.log(`질문 답변: ${slugs.length}개 (대표 ${Math.min(rep.length, qBudget)}개 + 추가 ${Math.max(0, slugs.length - rep.length)}개, 남은 한도 ${Number.isFinite(leftNow) ? leftNow : '?'})`);
  const results = [];
  for (let i = 0; i < slugs.length; i += 50) {
    const r = await api('/questions/results', { slugs: slugs.slice(i, i + 50).join(',') });
    if (r && r.results) results.push(...r.results);
  }
  const resultBySlug = new Map(results.map((r) => [r.question.slug, r]));
  const weightOf = new Map(models.map((mo) => [mo.id, mo.weight]));
  const lastW = weeks.length - 1;
  // 상장 종목(그 주 상위 10위)마다: 업종의 질문 답변 가운데 그 브랜드가 나온 답에서 가장 좋은 문장 하나.
  // 좋은 문장 = 문장으로 읽히고(tools/quote.mjs), 브랜드가 앞에 나오고, 그 답에서 브랜드를 앞 순서로 꼽은 것. 같으면 비중 큰 AI.
  const LIST_TOP = 10;
  for (const c of categories) {
    const resList = [questionOf[c.key], ...(questionsOf[c.key] || [])].filter(Boolean)
      .map((q) => resultBySlug.get(q.slug)).filter(Boolean)
      .filter((r, i, a) => a.findIndex((x) => x.question.slug === r.question.slug) === i);
    if (!resList.length) continue;
    const top = stocks.filter((s) => s.cat === c.key && s.ranks[lastW] != null && s.ranks[lastW] <= LIST_TOP);
    for (const s of top) {
      let best = null;
      for (const res of resList) {
        for (const r of res.responses || []) {
          if (r.status !== 'ok') continue;
          const ent = (r.entities || []).find((e) => e.id === s.eid);
          if (!ent) continue;
          const hit = excerpt(r.response_text, [s.name, ent.name]);
          if (!hit) continue;
          const sc = hit.score + 0.05 * Math.min(10, (ent.rank || 1) - 1) - 0.02 * (weightOf.get(r.model_id) || 0);
          if (!best || sc < best.sc) best = { sc, q: res.question, model: r.model_id, text: hit.text, week: r.week_start };
        }
      }
      if (best) reports[s.id] = { q: best.q.text, slug: best.q.slug, model: best.model, text: best.text, week: best.week };
    }
  }

  // 질문 페이지: AI마다 답에 나온 브랜드와 순서 (GenRank가 답에서 찾은 브랜드 그대로, 순서는 rank)
  // 같은 브랜드가 여러 업종에 상장돼 있으면(예: 넷플릭스는 영상 스트리밍 앱과 미디어 및 엔터테인먼트) 질문의 업종에 있는 종목으로 잇습니다.
  // 그 업종에 없을 때만 다른 업종의 종목으로 잇습니다(예전처럼 마지막에 나온 것).
  const stockByEid = new Map(stocks.map((s) => [s.eid, s]));
  const stockByEidCat = new Map(stocks.map((s) => [`${s.eid}|${s.cat}`, s]));
  const questions = [];
  for (const c of categories) {
    for (const q of questionsOf[c.key] || []) {
      const res = resultBySlug.get(q.slug);
      if (!res) continue;
      const answers = [];
      const domains = new Map(); // 출처 도메인 → 그 도메인을 인용한 답 수
      for (const r of res.responses || []) {
        if (r.status !== 'ok') continue;
        for (const d of new Set((r.citations || []).map((c) => c.domain).filter(Boolean))) domains.set(d, (domains.get(d) || 0) + 1);
        const brands = (r.entities || []).slice().sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)).map((e) => {
          const st = stockByEidCat.get(`${e.id}|${c.key}`) || stockByEid.get(e.id);
          const name = (st && st.name) || e.name_ko || e.name;
          return name ? { id: st ? st.id : undefined, name, rank: e.rank } : null;
        }).filter(Boolean);
        // 첫 번째로 꼽은 브랜드가 나온 문장(다음 주 AI 답 예측의 '지난주 시장으로 해 보기'에서 실제 답으로 보여 줌)
        const b0 = brands[0];
        const hit = b0 && b0.rank === 1 ? excerpt(r.response_text, [b0.name, ...((r.entities || []).filter((e) => e.rank === 1).map((e) => e.name))], { first: true }) : null;
        answers.push({ model: r.model_id, brands, week: r.week_start, say: hit ? hit.text : undefined });
      }
      if (!answers.length) continue;
      const week = answers.map((a) => a.week).filter(Boolean).sort().pop() || null;
      const sources = [...domains].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([domain, n]) => ({ domain, n }));
      questions.push({ slug: q.slug, cat: c.key, text: res.question.text || q.text, intent: q.intent || null, week, answers: answers.map(({ model, brands, say }) => ({ model, brands, say })), sources });
    }
  }

  // 질문마다 AI별·주별 첫 번째 답: GET /questions/{slug}/history (질문 하나에 요청 1번).
  // 그 질문의 상위 10개 브랜드가 주마다 AI별로 답의 몇 번째에 나왔는지 줍니다. 순서가 1인 브랜드가 그 주 그 AI의 첫 번째 답입니다.
  // 다음 주 AI 답 예측(값과 정산)과 시황의 '첫 번째 답은 매주 바뀐다'에 씁니다.
  // 한도가 모자라면 받은 데까지만 쓰고(나머지 질문은 예측을 열지 않음), 저장분만 쓸 때(--offline) 없는 질문은 건너뜁니다.
  let histGot = 0;
  for (const q of questions) {
    let h = null;
    try { h = await api(`/questions/${q.slug}/history`, { weeks: HIST_WEEKS }); }
    catch (e) {
      if (OFFLINE) continue;
      if (/한도/.test(e.message)) { console.warn(`  한도가 모자라 질문 기록은 ${histGot}개까지만 받았어요. 나머지 질문은 예측을 열지 않아요.`); break; }
      throw e;
    }
    const first = firstAnswers(h, q.cat, { models, weeks, wIndex, stockByEid, stockByEidCat });
    if (first) { q.first = first; histGot++; }
  }
  console.log(`질문별 AI 첫 번째 답 기록: ${histGot}개`);

  // 테마 일정: 주 번호로 돌아가며 THEME_COUNT 개씩. 다시 받아도 같은 주에는 같은 테마입니다.
  const pool = categories.filter((c) => c.kind === 'theme').map((c) => c.key);
  const themes = {};
  for (const wk of weeks) {
    const k = weeksSince(wk);
    const open = [];
    for (let j = 0; j < Math.min(THEME_COUNT, pool.length); j++) open.push(pool[(((k * THEME_COUNT + j) % pool.length) + pool.length) % pool.length]);
    themes[wk] = [...new Set(open)];
  }

  const sectors = [...sectorsMap].map(([key, name]) => ({ key, name }));
  const last = weeks[weeks.length - 1];
  const iw = isoWeek(last);
  const data = {
    version: 1,
    source: 'genrank',
    generatedAt: new Date().toISOString(),
    asOf: last,
    weekLabel: `${iw.year}-${iw.week}`,
    weeks,
    methodology: weeks.map((w) => methodology[w] || null),
    models,
    sectors,
    categories,
    themes,
    totals,
    floors,
    stocks,
    ai,
    aiTrials,
    reports,
    questions,
  };
  // 다음 주 AI의 답 맞히기: 값이 맞는지(값대별로 실제로 맞은 비율)와 답이 이어지는 정도를 미리 세어 둡니다.
  // 브라우저가 첫 화면을 열 때마다 시장 수천 개를 다시 만들지 않게. 값 규칙이 바뀌면 key가 달라져 브라우저가 다시 셉니다.
  if (questions.some((q) => q.first)) {
    const Predict = createRequire(import.meta.url)('../js/predict.js');
    const PD = Predict.create({ DATA: data, M: { weeks, last: weeks.length - 1, catByKey: new Map(categories.map((c) => [c.key, c])) } });
    data.predictStats = { key: Predict.STATS_KEY, calibration: PD.calibration(), streaks: PD.streaks(), spreadCalib: PD.spreadCalib(), spreadRecord: PD.spreadRecord() };
  }
  // AI 첫 답 배당 장부: 주마다 AI가 종목을 첫 번째로 말한 횟수 (js/engine.js countFirsts와 같은 셈).
  // 한 번 낸 주는 다시 받아도 바꾸지 않습니다. 참가자가 이미 받은 배당과 서버의 기록 검사가 어긋나지 않게
  // (질문 기록은 HIST_WEEKS주만 받고, 질문 목록도 한도나 검색량에 따라 달라질 수 있어서). 새 주만 지금 질문 기록으로 셉니다.
  {
    const Engine = createRequire(import.meta.url)('../js/engine.js');
    const byId = new Map(stocks.map((s) => [s.id, s]));
    const old = (before && before.divCounts) || {};
    const divCounts = {};
    let kept = 0;
    weeks.forEach((wk, w) => {
      if (old[wk]) { divCounts[wk] = old[wk]; kept++; return; }
      const cnt = Engine.countFirsts(questions, w, byId);
      if (cnt.size) divCounts[wk] = Object.fromEntries([...cnt].sort((a, b) => a[0].localeCompare(b[0])).map(([id, n]) => [id, Math.round(n * 1e6) / 1e6]));
    });
    if (Object.keys(divCounts).length) data.divCounts = divCounts;
    console.log(`AI 첫 답 배당 장부: ${Object.keys(divCounts).length}주 (예전 그대로 ${kept}주)`);
  }

  if (!categories.length || !stocks.length) throw new Error(`받은 데이터가 비었습니다(업종 ${categories.length}개, 종목 ${stocks.length}개). data/market.js는 그대로 둡니다.`);
  if (before && !flag('--allow-drop')) {
    const now = new Set(stocks.map((s) => s.id));
    const gone = [...before.ids].filter((id) => !now.has(id));
    if (gone.length) throw new Error(`예전 데이터에 있던 종목 ${gone.length}개가 빠집니다(예: ${gone.slice(0, 3).join(', ')}). 참가자가 가진 종목일 수 있어 data/market.js는 그대로 둡니다. tools/categories.json 을 확인하거나, 일부러 빼려면 --allow-drop 을 붙이세요.`);
  }
  const out = join(ROOT, 'data', 'market.js');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out,
    '// 자동 생성 파일입니다. 직접 고치지 마세요. (tools/fetch_genrank.mjs)\n' +
    '// 출처: GenRank.com — https://www.genrank.com\n' +
    'window.MARKET_DATA = ' + JSON.stringify(data) + ';\n');
  console.log(`\n완료: 업종 ${categories.length}개(기본 ${categories.filter((c) => c.kind === 'core').length}, 테마 ${pool.length}), 종목 ${stocks.length}개, ${weeks[0]} ~ ${last} (${weeks.length}주), 리포트 ${Object.keys(reports).length}개, 질문 페이지 ${questions.length}개`);
  console.log(`요청: 새로 ${stats.network}번(그중 변경 없음 ${stats.notModified}), 저장분 사용 ${stats.cached}번. 한도: ${quotaLine()}`);
  console.log(`→ ${resolve(out)}`);
  setOutput('changed', before && before.asOf === last ? 'false' : 'true');
  setOutput('week', last);
}

const run = flag('--probe') ? probe : flag('--list') ? list : main;
run().catch((e) => { console.error('\n실패: ' + e.message); process.exit(1); });
