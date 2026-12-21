// GenRank.com API에서 데이터를 받아 data/market.js 를 만듭니다.
// 출처: GenRank.com (https://www.genrank.com/data/api)
//
// 사용:
//   node tools/fetch_genrank.mjs --probe     # 요청 1번: 키·한도·최신 측정 주 확인
//   node tools/fetch_genrank.mjs --list      # 요청 1번: 카테고리 목록을 보여 줌 (업종 고르기용)
//   node tools/fetch_genrank.mjs             # 데이터 받기 → data/market.js
//   node tools/fetch_genrank.mjs --fresh     # 저장해 둔 응답을 쓰지 않고 새로 받기
//
// 키: 환경변수 GENRANK_API_KEY, 또는 C:\dev\genrank.env 의 GENRANK_API_KEY=grk_... 한 줄.
// 키는 화면에 출력하지 않고 저장소에 넣지 않습니다. 받은 응답은 tools/cache/ 에 저장합니다(.gitignore).
// 업종 선택은 tools/categories.json 이 있으면 그것을 따릅니다.

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, 'tools', 'cache');
const BASE = 'https://www.genrank.com/api/v2';
const LANG = 'ko';

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
const opt = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };

const WEEKS = Number(opt('--weeks', 26));     // 받을 주 수 (최대 104)
const STOCK_TOP = 15;                          // 이 순위 안에 한 번이라도 든 브랜드를 종목으로 둡니다
const CORE_MAX = 14;                           // 기본 업종 수
const THEME_POOL = 16;                         // 테마 업종 후보 수
const THEME_COUNT = 4;                         // 매주 여는 테마 수 (js/config.js themeCount 와 같게)
const MIN_BRANDS = 12;                         // 상장(10위)하려면 브랜드가 이만큼은 있어야
const Q_PER_CAT = 5;                           // 업종마다 질문 페이지를 만들 전국 질문 수 (검색량 점수가 높은 순)
const CACHE_HOURS = flag('--fresh') ? 0 : Number(opt('--cache-hours', 20));

/* ---------- 키 ---------- */

function loadKey() {
  if (process.env.GENRANK_API_KEY) return process.env.GENRANK_API_KEY.trim();
  const candidates = [opt('--env'), 'C:/dev/genrank.env', join(ROOT, '..', 'genrank.env')].filter(Boolean);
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
  console.error('API 키가 없습니다. C:\\dev\\genrank.env 에 GENRANK_API_KEY=grk_... 한 줄로 저장하거나 환경변수로 주세요.');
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

async function api(path, params = {}) {
  const q = new URLSearchParams({ language: LANG, ...params });
  const url = `${BASE}${path}?${q}`;
  const file = cacheFile(url);
  let cached = null;
  if (existsSync(file)) {
    cached = JSON.parse(readFileSync(file, 'utf8'));
    if (Date.now() - cached.savedAt < CACHE_HOURS * 3600e3) { stats.cached++; return cached.body; }
  }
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

// AI 답변 원문에서 브랜드가 나온 문장 하나를 그대로 잘라 옵니다(마크다운 기호만 지움).
function excerpt(text, names) {
  if (!text) return null;
  const clean = (s) => s
    .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, '$1')   // [글](주소) → 글
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\[\d+(?:,\s*\d+)*\]/g, '')                   // [1], [2, 3] 인용 표시
    .replace(/[*_`#>|]+/g, '')
    .replace(/^\s*(?:[-•·]|\d+[.)])\s*/, '')               // 목록 기호
    .replace(/\s+/g, ' ')
    .trim();
  const pieces = text.split(/\n+|(?<=[.!?。])\s+/).map(clean).filter((s) => s.length >= 8);
  const lower = (s) => s.toLowerCase();
  const hit = pieces.find((s) => names.some((n) => n && lower(s).includes(lower(n))));
  if (!hit) return null;
  return hit.length > 150 ? hit.slice(0, 148).replace(/\s+\S*$/, '') + '…' : hit;
}

/* ---------- 업종 고르기 ---------- */

// 기본 업종: 누구나 아는 업종을 이름으로 찾습니다(앞에 있을수록 먼저).
const CORE_NAMES = [
  '외식 프랜차이즈', '영상 스트리밍', '라이브 스트리밍', '은행', '신용카드', '이커머스',
  '장난감', '보드게임', '한국 영화', '트로트', '관광 명소', '암호화폐', '운동선수',
  '자동차', '커피', '치킨', '편의점', '배달', '항공', '스마트폰', '화장품', '웹사이트 빌더',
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
  const usable = cats.filter((c) => tree.isLeaf(c) && (c.brands || 0) >= MIN_BRANDS && (c.questions || 0) > 0 && c.geo_mode === 'country');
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

const KEY = loadKey();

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

async function main() {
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
  const weeks = [...weekSet].sort().slice(-WEEKS);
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
  const slugs = [...new Set(Object.values(questionsOf).flat().map((q) => q.slug).concat(Object.values(questionOf).map((q) => q.slug)))];
  const results = [];
  for (let i = 0; i < slugs.length; i += 50) {
    const r = await api('/questions/results', { slugs: slugs.slice(i, i + 50).join(',') });
    if (r && r.results) results.push(...r.results);
  }
  const resultBySlug = new Map(results.map((r) => [r.question.slug, r]));
  const weightOf = new Map(models.map((mo) => [mo.id, mo.weight]));
  const lastW = weeks.length - 1;
  for (const c of categories) {
    const q = questionOf[c.key];
    const res = q && resultBySlug.get(q.slug);
    if (!res) continue;
    const top = stocks.filter((s) => s.cat === c.key && s.ranks[lastW] != null)
      .sort((a, b) => a.ranks[lastW] - b.ranks[lastW]).slice(0, 3);
    for (const s of top) {
      const cands = (res.responses || []).filter((r) => r.status === 'ok' && (r.entities || []).some((e) => e.id === s.eid))
        .map((r) => ({ r, rank: r.entities.find((e) => e.id === s.eid).rank }))
        .sort((a, b) => a.rank - b.rank || (weightOf.get(b.r.model_id) || 0) - (weightOf.get(a.r.model_id) || 0));
      for (const { r } of cands) {
        const text = excerpt(r.response_text, [s.name]);
        if (text) { reports[s.id] = { q: res.question.text, slug: q.slug, model: r.model_id, text, week: r.week_start }; break; }
      }
    }
  }

  // 질문 페이지: AI마다 답에 나온 브랜드와 순서 (GenRank가 답에서 찾은 브랜드 그대로, 순서는 rank)
  const stockByEid = new Map(stocks.map((s) => [s.eid, s]));
  const questions = [];
  for (const c of categories) {
    for (const q of questionsOf[c.key] || []) {
      const res = resultBySlug.get(q.slug);
      if (!res) continue;
      const answers = [];
      for (const r of res.responses || []) {
        if (r.status !== 'ok') continue;
        const brands = (r.entities || []).slice().sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9)).map((e) => {
          const st = stockByEid.get(e.id);
          const name = (st && st.name) || e.name_ko || e.name;
          return name ? { id: st ? st.id : undefined, name, rank: e.rank } : null;
        }).filter(Boolean);
        answers.push({ model: r.model_id, brands, week: r.week_start });
      }
      if (!answers.length) continue;
      const week = answers.map((a) => a.week).filter(Boolean).sort().pop() || null;
      questions.push({ slug: q.slug, cat: c.key, text: res.question.text || q.text, intent: q.intent || null, week, answers: answers.map(({ model, brands }) => ({ model, brands })) });
    }
  }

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

  const out = join(ROOT, 'data', 'market.js');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out,
    '// 자동 생성 파일입니다. 직접 고치지 마세요. (tools/fetch_genrank.mjs)\n' +
    '// 출처: GenRank.com — https://www.genrank.com\n' +
    'window.MARKET_DATA = ' + JSON.stringify(data) + ';\n');
  console.log(`\n완료: 업종 ${categories.length}개(기본 ${categories.filter((c) => c.kind === 'core').length}, 테마 ${pool.length}), 종목 ${stocks.length}개, ${weeks[0]} ~ ${last} (${weeks.length}주), 리포트 ${Object.keys(reports).length}개, 질문 페이지 ${questions.length}개`);
  console.log(`요청: 새로 ${stats.network}번(그중 변경 없음 ${stats.notModified}), 저장분 사용 ${stats.cached}번. 한도: ${quotaLine()}`);
  console.log(`→ ${resolve(out)}`);
}

const run = flag('--probe') ? probe : flag('--list') ? list : main;
run().catch((e) => { console.error('\n실패: ' + e.message); process.exit(1); });
