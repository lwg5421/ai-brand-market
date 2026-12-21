// 밸런스 시뮬레이터. docs/기준.md 의 B1~B5를 검사하고 docs/밸런스_결과.md 에 씁니다.
//
// 사용:
//   node tools/simulate.js                      # data/market.js 로 검사
//   node tools/simulate.js --set gamma=0.5      # 규칙 값을 바꿔서 검사 (여러 번 줄 수 있음)
//   node tools/simulate.js --no-write           # 결과 파일을 쓰지 않음
//   node tools/simulate.js --data 다른.js        # 다른 데이터로 검사
//   node tools/simulate.js --calibrate --lags 4 # 흐름 반영 계수를 데이터에서 계산
//
// 화면과 같은 엔진(js/engine.js)과 규칙(js/config.js)을 씁니다.

'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const Engine = require(path.join(ROOT, 'js', 'engine.js'));
const cfg = Object.assign({}, require(path.join(ROOT, 'js', 'config.js')));

// --set key=value
const args = process.argv.slice(2);
const overrides = {};
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--set') {
    const [k, v] = args[++i].split('=');
    if (!(k in cfg)) throw new Error('없는 규칙 값: ' + k);
    cfg[k] = Number(v);
    overrides[k] = Number(v);
  }
}
const WRITE = !args.includes('--no-write');

function loadData(file) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
  return ctx.window.MARKET_DATA;
}

// --data 파일 : 다른 데이터로 검사합니다 (기본 data/market.js)
const di = args.indexOf('--data');
const DATA_FILE = di >= 0 ? path.resolve(args[di + 1]) : path.join(ROOT, 'data', 'market.js');
const data = loadData(DATA_FILE);

// --trend a,b,c : 흐름 반영 계수를 직접 줍니다
const ti = args.indexOf('--trend');
if (ti >= 0) {
  cfg.trend = args[ti + 1].split(',').map(Number);
  overrides.trend = args[ti + 1];
}

// --calibrate : 데이터에서 흐름 반영 계수를 계산합니다.
// 점유율 로그 변화 d(w+1)를 d(w), d(w-1), d(w-2)로 설명하는 최소제곱(절편 없음, 전 종목 합쳐서).
if (args.includes('--calibrate')) {
  const raw = Engine.createMarket(data, Object.assign({}, cfg, { trend: [] }));
  const li = args.indexOf("--lags");
  const K = li >= 0 ? Number(args[li + 1]) : 3;
  const XtX = Array.from({ length: K }, () => new Array(K).fill(0));
  const Xty = new Array(K).fill(0);
  let n = 0;
  for (const s of data.stocks) {
    for (let w = K; w < raw.weeks.length - 1; w++) {
      if (!raw.isListed(s, w)) continue; // 실제로 사고팔 수 있는 종목만
      const x = [];
      for (let k = 0; k < K; k++) x.push(raw.logStep(s, w - k));
      const y = raw.logStep(s, w + 1);
      for (let i = 0; i < K; i++) {
        Xty[i] += x[i] * y;
        for (let j = 0; j < K; j++) XtX[i][j] += x[i] * x[j];
      }
      n++;
    }
  }
  // 가우스 소거
  const A = XtX.map((r, i) => r.concat([Xty[i]]));
  for (let i = 0; i < K; i++) {
    let p = i;
    for (let r = i + 1; r < K; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    for (let r = 0; r < K; r++) {
      if (r === i) continue;
      const f = A[r][i] / A[i][i];
      for (let c = i; c <= K; c++) A[r][c] -= f * A[i][c];
    }
  }
  const b = A.map((r, i) => Math.round((r[K] / r[i]) * 100) / 100);
  console.log(`흐름 반영 계수 (표본 ${n}개): trend: [${b.join(', ')}]`);
  cfg.trend = b;
  overrides.trend = b.join(',');
}

const m = Engine.createMarket(data, cfg);
const W = m.weeks.length;

// 재현 가능한 난수
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);

const ret = (s, w) => {
  const a = m.price(s, w), b = m.price(s, w + 1);
  return a && b ? b / a - 1 : 0;
};
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
};
const quantile = (xs, q) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.floor(q * (s.length - 1))))];
};
const pct = (x, d = 1) => (x * 100).toFixed(d);

// 전략: 주 w에 고를 종목 목록을 돌려줍니다(같은 금액씩). 빈 목록이면 그 주는 건너뜁니다.
const pickTop = (arr, k, key) => arr.slice().sort((a, b) => key(b) - key(a)).slice(0, k);
const STRATEGIES = {
  '업종 1위만': (w, L) => L.filter((s) => s.ranks[w] === 1),
  '오른 종목 5개': (w, L) => pickTop(L.filter((s) => m.change(s, w) != null), 5, (s) => m.change(s, w)),
  '내린 종목 5개': (w, L) => pickTop(L.filter((s) => m.change(s, w) != null), 5, (s) => -m.change(s, w)),
  '새로 들어온 종목': (w, L) => L.filter((s) => !m.isListed(s, w - 1)),
  '하위권(8~10위)': (w, L) => L.filter((s) => s.ranks[w] >= 8),
  '순위 오른 종목': (w, L) => L.filter((s) => s.ranks[w - 1] != null && s.ranks[w] < s.ranks[w - 1]),
};
const MECHANICAL = ['오른 종목 5개', '내린 종목 5개', '새로 들어온 종목', '하위권(8~10위)', '순위 오른 종목'];

// 주마다: 시장 수익률(상장 종목 균등), 전략 수익률
const results = {};
for (const name of Object.keys(STRATEGIES)) results[name] = [];
const marketRets = [];
const absMoves = [];
const oracleExcess = [];

// 수수료: 지난주와 다른 종목으로 갈아탄 비율만큼 팔고 사므로 2 × 수수료 × 교체 비율을 뺍니다.
// 시장(비교 기준)은 사서 들고 있는 것으로 보고 수수료를 빼지 않습니다.
const prevPicks = {};
const turnoverCost = (name, picks) => {
  const prev = prevPicks[name] || new Set();
  const fresh = picks.filter((s) => !prev.has(s.id)).length / picks.length;
  prevPicks[name] = new Set(picks.map((s) => s.id));
  return 2 * cfg.feeRate * fresh;
};
let prevOracle = new Set();

for (let w = 1; w < W - 1; w++) {
  const L = m.listed(w);
  if (!L.length) continue;
  const bench = mean(L.map((s) => ret(s, w)));
  marketRets.push(bench);
  for (const s of L) absMoves.push(Math.abs(ret(s, w)));
  for (const [name, f] of Object.entries(STRATEGIES)) {
    const picks = f(w, L);
    if (!picks.length) { prevPicks[name] = new Set(); continue; }
    const r = mean(picks.map((s) => ret(s, w))) - turnoverCost(name, picks);
    results[name].push({ w, r, ex: r - bench });
  }
  // 완벽한 예측: 다음 주 수익률 상위 3개 (수수료 포함)
  const best = pickTop(L, 3, (s) => ret(s, w));
  const fresh = best.filter((s) => !prevOracle.has(s.id)).length / best.length;
  prevOracle = new Set(best.map((s) => s.id));
  oracleExcess.push(mean(best.map((s) => ret(s, w))) - 2 * cfg.feeRate * fresh - bench);
}

// 초보: 무작위 5종목(20%씩)을 4주 들고 있기
const random4w = [];
for (let w = 0; w + 4 < W; w++) {
  const L = m.listed(w);
  if (L.length < 5) continue;
  for (let t = 0; t < 2000; t++) {
    const picks = new Set();
    while (picks.size < 5) picks.add(L[Math.floor(rnd() * L.length)]);
    let v = 0;
    for (const s of picks) {
      const a = m.price(s, w), b = m.price(s, w + 4);
      v += 0.2 * (a && b ? b / a : 1);
    }
    random4w.push(v - 1);
  }
}

// 표 만들기
const rows = Object.entries(results).map(([name, rs]) => ({
  name,
  weeks: rs.length,
  ex: mean(rs.map((x) => x.ex)),
  win: rs.length ? rs.filter((x) => x.ex > 0).length / rs.length : NaN,
  worst: rs.length ? Math.min(...rs.map((x) => x.r)) : NaN,
}));
const byName = Object.fromEntries(rows.map((r) => [r.name, r]));

const top1 = byName['업종 1위만'];
const mech = MECHANICAL.map((n) => byName[n]).filter((r) => r.weeks > 0);
const worstMech = mech.reduce((a, b) => (Math.max(b.win, 0) > Math.max(a.win, 0) ? b : a), mech[0]);
const bestMechEx = mech.reduce((a, b) => (b.ex > a.ex ? b : a), mech[0]);
const medMove = median(absMoves);
const p5 = quantile(random4w, 0.05);
const oracle = mean(oracleExcess);

const checks = [
  {
    id: 'B1', name: '뻔한 전략은 시장 평균',
    pass: Math.abs(top1.ex) <= 0.01,
    value: `업종 1위만: 주간 초과수익 ${pct(top1.ex, 2)}%p`,
    target: '−1%p ~ +1%p',
  },
  {
    id: 'B2', name: '지름길 없음',
    pass: mech.every((r) => r.win <= 0.65 && r.ex <= 0.02),
    value: `가장 자주 이긴 전략: ${worstMech.name} ${pct(worstMech.win, 0)}% · 평균 초과수익 최고: ${bestMechEx.name} ${pct(bestMechEx.ex, 2)}%p`,
    target: '이긴 주 ≤ 65%, 초과수익 ≤ +2%p/주',
  },
  {
    id: 'B3', name: '살아 있는 시장',
    pass: medMove >= 0.02 && medMove <= 0.12,
    value: `주간 등락률(절댓값) 중앙값 ${pct(medMove, 2)}%`,
    target: '2% ~ 12%',
  },
  {
    id: 'B4', name: '초보 보호',
    pass: p5 > -0.25,
    value: `무작위 5종목 4주 수익률 하위 5%: ${pct(p5, 1)}%`,
    target: '−25%보다 높음',
  },
  {
    id: 'B5', name: '실력의 여지',
    pass: oracle >= 0.10,
    value: `완벽한 예측 상위 3종목: 주간 초과수익 ${pct(oracle, 1)}%p`,
    target: '+10%p 이상',
  },
];

// 출력
const line = (cols) => '| ' + cols.join(' | ') + ' |';
const out = [];
out.push('# 밸런스 결과');
out.push('');
out.push(`- 데이터: **${data.source === 'sample' ? '예시 데이터 (실제 GenRank 아님)' : 'GenRank.com'}**, ${data.weeks[0]} ~ ${data.weeks[W - 1]} (${W}주), 종목 ${data.stocks.length}개`);
out.push(`- 실행: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC, \`node tools/simulate.js${Object.keys(overrides).length ? ' ' + Object.entries(overrides).map(([k, v]) => (k === 'trend' ? `--trend ${v}` : `--set ${k}=${v}`)).join(' ') : ''}\``);
out.push(`- 규칙: gamma ${cfg.gamma}, 흐름 반영 [${(cfg.trend || []).join(', ')}] × ${cfg.trendHorizon}주, 상장 ${cfg.listTop}위, 순위권 밖 ${cfg.offListFactor}, 종목당 최대 ${pct(cfg.maxWeight, 0)}%, 수수료 ${pct(cfg.feeRate, 2)}%`);
out.push('');
out.push('## 기준');
out.push('');
out.push(line(['', '기준', '결과', '목표']));
out.push(line(['---', '---', '---', '---']));
for (const c of checks) out.push(line([(c.pass ? '✅ ' : '❌ ') + c.id, c.name, c.value, c.target]));
out.push('');
out.push('## 전략별 성적 (주마다 같은 금액씩 사고 한 주 뒤 결과)');
out.push('');
out.push(line(['전략', '주 수', '시장 대비 초과수익(평균)', '시장을 이긴 주', '가장 나쁜 주']));
out.push(line(['---', '---:', '---:', '---:', '---:']));
for (const r of rows) out.push(line([r.name, r.weeks, pct(r.ex, 2) + '%p', pct(r.win, 0) + '%', pct(r.worst, 1) + '%']));
out.push('');
out.push(`시장(상장 종목 균등) 주간 수익률 평균 ${pct(mean(marketRets), 2)}%, 무작위 5종목 4주 수익률 중앙값 ${pct(median(random4w), 1)}%.`);

const text = out.join('\n') + '\n';
console.log(text);
if (WRITE) {
  fs.writeFileSync(path.join(ROOT, 'docs', '밸런스_결과.md'), text);
  console.log('→ docs/밸런스_결과.md');
}
process.exitCode = checks.every((c) => c.pass) ? 0 : 1;
