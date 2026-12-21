// 밸런스 시뮬레이터. docs/기준.md 2장의 B1~B7을 검사하고 docs/밸런스_결과.md 에 씁니다.
//
// 판정은 두 번 합니다.
//   1) 전체 기간: 게임에 실제로 쓰는 규칙 값(js/config.js, data/balance.js) 그대로
//   2) 앞뒤 나누기: 앞 절반의 주만으로 흐름 계수와 업종 민감도를 다시 맞추고, 뒤 절반에서 판정
//      (맞출 때 본 데이터에서만 통과하는 규칙을 걸러 냅니다. 금융에서 전략을 검증하는 방식과 같습니다)
// 둘 다 통과해야 통과입니다.
//
// 사용:
//   node tools/simulate.js                          # data/market.js 로 검사
//   node tools/simulate.js --set gamma=0.5          # 규칙 값을 바꿔서 검사 (여러 번 줄 수 있음)
//   node tools/simulate.js --trend 0.1,0.1,0,-0.4   # 흐름 반영 계수를 직접 줌
//   node tools/simulate.js --calibrate              # 흐름 반영 계수를 전체 데이터에서 다시 계산 (출력만, config는 직접 고침)
//   node tools/simulate.js --calibrate-cats         # 업종 민감도가 없는 업종만 정해서 data/balance.js에 더함
//   node tools/simulate.js --calibrate-cats --refit # 모든 업종 민감도를 다시 정함 (지난 시세가 바뀝니다)
//   node tools/simulate.js --no-cat                 # 업종 민감도 없이 기본 gamma로만 검사
//   node tools/simulate.js --split 0.5              # 앞뒤를 나누는 비율 (기본 0.5, 0이면 나누지 않음)
//   node tools/simulate.js --data 다른.js            # 다른 데이터로 검사
//   node tools/simulate.js --balance 파일.js         # 다른 업종 민감도 파일을 읽고 씀 (실험용)
//   node tools/simulate.js --no-write               # 아무 파일도 쓰지 않음
//   node tools/simulate.js --no-docs --json         # 결과 문서 대신 판정만 JSON으로 (실험용)
//
// 화면과 같은 엔진(js/engine.js)과 규칙(js/config.js)을 씁니다.

'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const Engine = require(path.join(ROOT, 'js', 'engine.js'));
const BASE = require(path.join(ROOT, 'js', 'config.js'));

/* ---------- 명령줄 ---------- */

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const opt = (f) => {
  const i = args.indexOf(f);
  return i >= 0 ? args[i + 1] : null;
};
const cfg = Object.assign({}, BASE);
const overrides = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '--set') continue;
  const [k, v] = args[++i].split('=');
  if (!(k in cfg)) throw new Error('없는 규칙 값: ' + k);
  cfg[k] = Number(v);
  overrides.push(`--set ${k}=${v}`);
}
if (opt('--trend')) {
  cfg.trend = opt('--trend').split(',').map(Number);
  overrides.push(`--trend ${opt('--trend')}`);
}
const WRITE = !has('--no-write');
const DOCS = WRITE && !has('--no-docs');
const JSON_OUT = has('--json');
const SPLIT = opt('--split') != null ? Number(opt('--split')) : 0.5;
const log = (...a) => { if (!JSON_OUT) console.log(...a); };

/* ---------- 통계 ---------- */

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = (xs) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : NaN;
};
const quantile = (xs, q) => {
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.max(0, Math.min(s.length - 1, Math.floor(q * (s.length - 1))))];
};

// 뉴이-웨스트 t값: 주마다의 성적이 서로 조금 이어져 있어도 뚜렷함이 부풀려지지 않게 표준오차를 고칩니다.
// 지연 수는 흔히 쓰는 규칙 floor(4·(n/100)^(2/9)), 작은 표본 보정 n/(n−1).
function nwT(xs) {
  const n = xs.length;
  if (n < 3) return NaN;
  const mu = mean(xs);
  const d = xs.map((x) => x - mu);
  const L = Math.floor(4 * Math.pow(n / 100, 2 / 9));
  let s = d.reduce((a, x) => a + x * x, 0) / n;
  for (let l = 1; l <= L; l++) {
    let g = 0;
    for (let i = l; i < n; i++) g += d[i] * d[i - l];
    s += 2 * (1 - l / (L + 1)) * (g / n);
  }
  s *= n / (n - 1);
  return s > 0 ? mu / Math.sqrt(s / n) : NaN;
}

// 스튜던트 t분포의 한쪽 p값 (정규분포보다 꼬리가 두꺼워 작은 표본에서 공정합니다)
function lgamma(z) {
  const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
    -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < 9; i++) x += c[i] / (z + i);
  const t = z + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a, b, x) {
  const TINY = 1e-300;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < TINY) d = TINY;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= 300; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < TINY) d = TINY;
    c = 1 + aa / c; if (Math.abs(c) < TINY) c = TINY;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 3e-14) break;
  }
  return h;
}
function ibeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b;
}
// 진짜로는 이득이 없는데 이만큼 큰 t값이 우연히 나올 확률
function pUpper(t, df) {
  if (!isFinite(t)) return isNaN(t) ? 1 : t > 0 ? 0 : 1;
  const tail = 0.5 * ibeta(df / (df + t * t), df / 2, 0.5);
  return t >= 0 ? tail : 1 - tail;
}
// 홀름-본페로니: 여러 공략법을 한꺼번에 검정하면 우연히 하나쯤 뚜렷해 보이므로, 검정 수만큼 문턱을 높입니다.
function holm(ps, alpha) {
  const order = ps.map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  const out = new Array(ps.length).fill(false);
  for (let k = 0; k < order.length; k++) {
    if (order[k][0] <= alpha / (order.length - k)) out[order[k][1]] = true;
    else break;
  }
  return out;
}

/* ---------- 데이터 ---------- */

function loadJs(file, name) {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
  return ctx.window[name];
}
const DATA_FILE = opt('--data') ? path.resolve(opt('--data')) : path.join(ROOT, 'data', 'market.js');
const DEFAULT_DATA = DATA_FILE === path.join(ROOT, 'data', 'market.js');
const data = loadJs(DATA_FILE, 'MARKET_DATA');
const W = data.weeks.length;

const BAL_FILE = opt('--balance') ? path.resolve(opt('--balance')) : path.join(ROOT, 'data', 'balance.js');
const balance = fs.existsSync(BAL_FILE) ? loadJs(BAL_FILE, 'BALANCE_BY_CAT') || { gamma: {} } : { gamma: {} };
cfg.gammaByCat = has('--no-cat') ? {} : Object.assign({}, balance.gamma);

/* ---------- 맞추기 ---------- */

// 흐름 반영 계수: 점유율 로그 변화 d(w+1)를 d(w)…d(w−K+1)로 설명하는 최소제곱 (절편 없음, 상장 종목 전부 합쳐서).
// until 주 전까지의 데이터만 씁니다.
function fitTrend(K, until) {
  const raw = Engine.createMarket(data, Object.assign({}, cfg, { trend: [] }));
  const XtX = Array.from({ length: K }, () => new Array(K).fill(0));
  const Xty = new Array(K).fill(0);
  let n = 0;
  for (const s of data.stocks) {
    for (let w = K; w + 1 < until; w++) {
      if (!raw.isListed(s, w)) continue;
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
  return { coef: A.map((r, i) => Math.round((r[K] / r[i]) * 100) / 100), n };
}

// 업종 민감도: 업종마다 한 주 움직임 중앙값이 cfg.catMove가 되는 값을 찾습니다 (until 주 전까지의 데이터로).
// keep에 있는 업종은 그대로 둡니다(지난 시세가 바뀌지 않게).
function fitCats(c0, until, keep) {
  const raw = Engine.createMarket(data, Object.assign({}, c0, { gammaByCat: {} }));
  const out = Object.assign({}, keep);
  const added = [];
  for (const c of data.categories) {
    if (out[c.key] != null) continue;
    const deltas = [];
    for (let w = 1; w + 1 < until; w++) {
      if (!raw.isOpen(c.key, w)) continue;
      for (const s of raw.stocksByCat.get(c.key) || []) {
        if (!raw.isListed(s, w)) continue;
        const a = raw.fairShare(s, w);
        const b = raw.fairShare(s, w + 1);
        if (a && b) deltas.push(Math.log(b / a));
      }
    }
    if (deltas.length < 30) continue; // 표본이 적으면 기본 gamma
    const move = (g) => median(deltas.map((d) => Math.abs(Math.exp(g * d) - 1)));
    let lo = c0.catGammaMin;
    let hi = c0.catGammaMax;
    let g;
    if (move(lo) >= c0.catMove) g = lo;
    else if (move(hi) <= c0.catMove) g = hi;
    else {
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (move(mid) < c0.catMove) lo = mid; else hi = mid;
      }
      g = (lo + hi) / 2;
    }
    // 수축: 표본이 적은 업종 값이 우연에 끌려가지 않게 기본 gamma 쪽으로 당깁니다 (catWeight 1이면 그대로)
    const wgt = c0.catWeight == null ? 1 : c0.catWeight;
    g = Math.exp((1 - wgt) * Math.log(c0.gamma) + wgt * Math.log(g));
    out[c.key] = Math.round(g * 1000) / 1000;
    added.push(`${c.name} ${out[c.key]}`);
  }
  return { gamma: out, added };
}

/* ---------- 판정 ---------- */

const pickTop = (arr, k, key) => arr.slice().sort((a, b) => key(b) - key(a)).slice(0, k);
const MIN_CAT_WEEKS = 6; // 업종별 움직임을 볼 최소 주 수
const pct = (x, d = 1) => (x == null || isNaN(x) ? '–' : (x * 100).toFixed(d));

// 미리 정해 둔 기계적 공략법 (공개된 정보만 씀). 시장 전체에서 한 번, 업종 안에서 한 번씩 봅니다.
function strategies(m) {
  const chg = (s, w) => m.change(s, w);
  const chg4 = (s, w) => {
    const a = m.price(s, w - 4);
    const b = m.price(s, w);
    return a && b ? b / a - 1 : null;
  };
  const by = (k, f) => (w, L) => pickTop(L.filter((s) => f(s, w) != null), k, (s) => f(s, w));
  const byNeg = (k, f) => (w, L) => pickTop(L.filter((s) => f(s, w) != null), k, (s) => -f(s, w));
  return {
    market: {
      '업종 1위만': (w, L) => L.filter((s) => s.ranks[w] === 1),
      '오른 종목 5개 (1주)': by(5, chg),
      '내린 종목 5개 (1주)': byNeg(5, chg),
      '오른 종목 5개 (4주)': (w, L) => (w >= 4 ? by(5, chg4)(w, L) : []),
      '내린 종목 5개 (4주)': (w, L) => (w >= 4 ? byNeg(5, chg4)(w, L) : []),
      '새로 들어온 종목': (w, L) => L.filter((s) => !m.isListed(s, w - 1)),
      '하위권(8~10위)': (w, L) => L.filter((s) => s.ranks[w] >= 8),
      '순위 오른 종목': (w, L) => L.filter((s) => s.ranks[w - 1] != null && s.ranks[w] < s.ranks[w - 1]),
    },
    inCat: {
      '1위만': (w, L) => L.filter((s) => s.ranks[w] === 1),
      '상위 3개': (w, L) => L.filter((s) => s.ranks[w] <= 3),
      '오른 3개 (1주)': by(3, chg),
      '내린 3개 (1주)': byNeg(3, chg),
      '오른 3개 (4주)': (w, L) => (w >= 4 ? by(3, chg4)(w, L) : []),
      '내린 3개 (4주)': (w, L) => (w >= 4 ? byNeg(3, chg4)(w, L) : []),
      '새로 들어온 종목': (w, L) => L.filter((s) => !m.isListed(s, w - 1)),
      '하위권(8~10위)': (w, L) => L.filter((s) => s.ranks[w] >= 8),
      '순위 오른 종목': (w, L) => L.filter((s) => s.ranks[w - 1] != null && s.ranks[w] < s.ranks[w - 1]),
    },
  };
}

// [from, to) 주 구간에서 판정합니다. 주 w에 고르고 w+1에 결과를 봅니다(w+1 < to).
function evaluate(c0, from, to) {
  const m = Engine.createMarket(data, c0);
  const ret = (s, w) => {
    const a = m.price(s, w);
    const b = m.price(s, w + 1);
    return a && b ? b / a - 1 : 0;
  };
  const S = strategies(m);
  // 거래 비용: 지난주와 다른 종목으로 갈아탄 비율만큼 팔고 삽니다 → 2 × 수수료 × 교체 비율
  const prev = {};
  const cost = (key, picks) => {
    const before = prev[key] || new Set();
    const fresh = picks.filter((s) => !before.has(s.id)).length / picks.length;
    prev[key] = new Set(picks.map((s) => s.id));
    return 2 * c0.feeRate * fresh;
  };
  const series = {}; // 공략법 → 주마다 초과수익
  for (const k of Object.keys(S.market)) series['시장 전체|' + k] = [];
  for (const k of Object.keys(S.inCat)) series['업종 안|' + k] = [];
  const absMoves = [];
  const marketRets = [];
  const oracle = [];
  let prevOracle = new Set();
  const catMoves = new Map(data.categories.map((c) => [c.key, []]));
  const catWeeks = new Map(data.categories.map((c) => [c.key, 0]));
  const catBest = new Map(data.categories.map((c) => [c.key, {}]));
  const pairs = []; // 자기상관용 (지난주, 이번 주) 수익, 주마다 평균을 뺀 값

  for (let w = Math.max(1, from); w + 1 < to; w++) {
    const L = m.listed(w);
    if (!L.length) continue;
    const bench = mean(L.map((s) => ret(s, w)));
    marketRets.push(bench);
    for (const s of L) absMoves.push(Math.abs(ret(s, w)));
    for (const [name, f] of Object.entries(S.market)) {
      const picks = f(w, L);
      const key = '시장 전체|' + name;
      if (!picks.length) { prev[key] = new Set(); continue; }
      series[key].push(mean(picks.map((s) => ret(s, w))) - cost(key, picks) - bench);
    }
    // 업종 안: 업종마다 그 업종 평균과 비교하고, 그 주에 열린 업종들의 평균을 냅니다 (업종 중립)
    const inCatWeek = {};
    for (const c of data.categories) {
      const Lc = L.filter((s) => s.cat === c.key);
      if (Lc.length < 3) {
        for (const k of Object.keys(S.inCat)) prev[`${c.key}|${k}`] = new Set();
        continue;
      }
      const bc = mean(Lc.map((s) => ret(s, w)));
      catWeeks.set(c.key, catWeeks.get(c.key) + 1);
      for (const s of Lc) catMoves.get(c.key).push(Math.abs(ret(s, w)));
      for (const [name, f] of Object.entries(S.inCat)) {
        const picks = f(w, Lc);
        const key = `${c.key}|${name}`;
        if (!picks.length) { prev[key] = new Set(); continue; }
        const ex = mean(picks.map((s) => ret(s, w))) - cost(key, picks) - bc;
        (inCatWeek[name] = inCatWeek[name] || []).push(ex);
        const cb = catBest.get(c.key);
        (cb[name] = cb[name] || []).push(ex);
      }
    }
    for (const [name, xs] of Object.entries(inCatWeek)) series['업종 안|' + name].push(mean(xs));
    // 다음 주를 아는 사람: 다음 주 수익률 상위 3개 (거래 비용 포함)
    const best = pickTop(L, 3, (s) => ret(s, w));
    const fresh = best.filter((s) => !prevOracle.has(s.id)).length / best.length;
    prevOracle = new Set(best.map((s) => s.id));
    oracle.push(mean(best.map((s) => ret(s, w))) - 2 * c0.feeRate * fresh - bench);
    // 자기상관: 지난주에도 상장이었던 종목의 (지난주 수익, 이번 주 수익)
    if (w - 1 >= Math.max(1, from)) {
      const both = L.filter((s) => m.isListed(s, w - 1));
      const a = both.map((s) => ret(s, w - 1));
      const b = both.map((s) => ret(s, w));
      const ma = mean(a);
      const mb = mean(b);
      for (let i = 0; i < both.length; i++) pairs.push([a[i] - ma, b[i] - mb]);
    }
  }

  // 초보: 무작위 5종목(20%씩)을 4주 들고 있기
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const random4w = [];
  for (let w = from; w + 4 < to; w++) {
    const L = m.listed(w);
    if (L.length < 5) continue;
    for (let t = 0; t < 2000; t++) {
      const picks = new Set();
      while (picks.size < 5) picks.add(L[Math.floor(rnd() * L.length)]);
      let v = 0;
      for (const s of picks) {
        const a = m.price(s, w);
        const b = m.price(s, w + 4);
        v += 0.2 * (a && b ? b / a : 1);
      }
      random4w.push(v - 1);
    }
  }

  // 공략법 검정 (모두 한 묶음으로 홀름 보정)
  const tests = Object.entries(series).filter(([, xs]) => xs.length >= 3).map(([key, xs]) => {
    const [scope, name] = key.split('|');
    const t = nwT(xs);
    return { scope, name, n: xs.length, ex: mean(xs), win: xs.filter((x) => x > 0).length / xs.length, t, p: pUpper(t, xs.length - 1) };
  });
  const rej = holm(tests.map((x) => x.p), 0.05);
  tests.forEach((x, i) => {
    x.sig = rej[i];
    // 이기는 공식: 평균 +1%p를 넘으면서 뚜렷함(홀름 보정 5%), 또는 뚜렷함과 상관없이 평균 +3%p를 넘음
    // (13주 표본에서는 표준오차가 1~1.5%p라 +2%p는 우연으로도 나옵니다. +3%p는 몇 주만 해 봐도 누구나 느낄 크기입니다)
    x.edge = (x.ex > 0.01 && x.sig) || x.ex > 0.03;
  });
  const top1 = tests.find((x) => x.scope === '시장 전체' && x.name === '업종 1위만');
  const mk = tests.filter((x) => x.scope === '시장 전체' && x.name !== '업종 1위만');
  const ic = tests.filter((x) => x.scope === '업종 안');
  const strongest = (xs) => xs.reduce((a, b) => (a == null || b.t > a.t ? b : a), null);
  const strongText = (xs) => {
    const s = strongest(xs);
    return s ? `가장 뚜렷한 것: ${s.name} ${pct(s.ex, 2)}%p, t ${s.t.toFixed(1)}` : '–';
  };

  const cats = data.categories.map((c) => {
    const best = Object.entries(catBest.get(c.key)).filter(([, xs]) => xs.length >= 3)
      .map(([name, xs]) => ({ name, ex: mean(xs), t: nwT(xs), n: xs.length }))
      .reduce((a, b) => (a == null || b.ex > a.ex ? b : a), null);
    return { c, weeks: catWeeks.get(c.key), move: median(catMoves.get(c.key)), gamma: m.gammaOf(c.key), best };
  });
  const moving = cats.filter((x) => x.weeks >= MIN_CAT_WEEKS && !isNaN(x.move));
  const lo = moving.reduce((a, b) => (b.move < a.move ? b : a), moving[0]);
  const hi = moving.reduce((a, b) => (b.move > a.move ? b : a), moving[0]);
  const rho = pairs.length > 10
    ? pairs.reduce((a, [x, y]) => a + x * y, 0) / Math.sqrt(pairs.reduce((a, [x]) => a + x * x, 0) * pairs.reduce((a, [, y]) => a + y * y, 0))
    : NaN;

  const medMove = median(absMoves);
  const p5 = quantile(random4w, 0.05);
  const orc = mean(oracle);
  const checks = {
    B1: { pass: !!top1 && Math.abs(top1.ex) <= 0.01, value: top1 ? `${pct(top1.ex, 2)}%p` : '–' },
    B2: { pass: mk.every((x) => !x.edge), value: strongText(mk) },
    B3: { pass: medMove >= 0.02 && medMove <= 0.12, value: `${pct(medMove, 2)}%` },
    B4: { pass: p5 > -0.25, value: `${pct(p5, 1)}%` },
    B5: { pass: orc >= 0.1, value: `${pct(orc, 1)}%p` },
    B6: {
      pass: moving.length > 0 && moving.every((x) => x.move >= 0.015 && x.move <= 0.12) && hi.move / lo.move <= 2.5,
      value: moving.length ? `${pct(lo.move, 1)}%(${lo.c.name}) ~ ${pct(hi.move, 1)}%(${hi.c.name}), ${(hi.move / lo.move).toFixed(2)}배` : '–',
    },
    B7: { pass: ic.every((x) => !x.edge), value: strongText(ic) },
  };
  return {
    from, to, checks, tests, cats, rho,
    pass: Object.values(checks).every((x) => x.pass),
    marketMean: mean(marketRets), random4wMed: median(random4w), weeks: marketRets.length,
  };
}

/* ---------- 실행 ---------- */

// 실제 게임에 쓸 값 맞추기 (전체 기간)
if (has('--calibrate')) {
  const K = opt('--lags') ? Number(opt('--lags')) : (cfg.trend || []).length || 4;
  const r = fitTrend(K, W);
  cfg.trend = r.coef;
  overrides.push(`--trend ${r.coef.join(',')}`);
  log(`흐름 반영 계수 (표본 ${r.n}개): trend: [${r.coef.join(', ')}]  → 쓰려면 js/config.js의 trend를 고치세요.`);
}
if (has('--calibrate-cats')) {
  const r = fitCats(cfg, W, has('--refit') ? {} : cfg.gammaByCat);
  cfg.gammaByCat = r.gamma;
  log(r.added.length ? `업종 민감도를 정했어요 (${r.added.length}개): ${r.added.join(', ')}` : '새로 정할 업종이 없어요.');
  if (WRITE && (DEFAULT_DATA || opt('--balance'))) {
    const body = { version: 1, generatedAt: new Date().toISOString(), target: cfg.catMove, gamma: r.gamma };
    fs.writeFileSync(BAL_FILE, '// 자동 생성 파일입니다. 직접 고치지 마세요. (node tools/simulate.js --calibrate-cats)\n'
      + '// 업종마다 한 주 움직임 폭이 비슷해지도록 정한 시세 민감도입니다. 한 번 정한 값은 바꾸지 않습니다(지난 시세가 바뀌지 않게).\n'
      + 'window.BALANCE_BY_CAT = ' + JSON.stringify(body) + ';\n');
    log('→ ' + path.relative(ROOT, BAL_FILE));
  }
}

const full = evaluate(cfg, 0, W);

// 앞뒤 나누기: 앞 절반으로 흐름 계수와 업종 민감도를 다시 맞추고 뒤 절반에서 판정
let wf = null;
let wfCfg = null;
if (SPLIT > 0) {
  const cut = Math.floor(W * SPLIT);
  wfCfg = Object.assign({}, cfg);
  const K = (cfg.trend || []).length;
  if (K) wfCfg.trend = fitTrend(K, cut).coef;
  if (!has('--no-cat')) wfCfg.gammaByCat = fitCats(wfCfg, cut, {}).gamma;
  wf = evaluate(wfCfg, cut, W);
}
const PASS = full.pass && (!wf || wf.pass);

/* ---------- 출력 ---------- */

const CRIT = {
  B1: ['1위만 사면 시장 평균', '주간 초과수익 −1%p ~ +1%p'],
  B2: ['시장 전체: 공개 정보로 이기는 공식 없음', '+1%p 넘으면서 뚜렷한(홀름 보정 5%) 공략법 없음, +3%p 넘는 공략법 없음'],
  B3: ['살아 있는 시장', '상장 종목 한 주 움직임 중앙값 2% ~ 12%'],
  B4: ['초보 보호', '무작위 5종목 4주 수익률 하위 5%가 −25%보다 높음'],
  B5: ['실력의 여지', '다음 주를 아는 사람의 상위 3종목 주간 초과수익 +10%p 이상'],
  B6: ['업종마다 비슷한 움직임', '모든 업종 1.5% ~ 12%, 가장 큰 곳이 가장 작은 곳의 2.5배 이내'],
  B7: ['업종 안에서도 공식 없음', 'B2와 같은 조건을 업종 중립 공략법에'],
};

if (JSON_OUT) {
  const brief = (r) => r && {
    pass: r.pass,
    checks: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, v.pass])),
    values: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, v.value])),
    maxT: Math.max(...r.tests.filter((x) => x.name !== '업종 1위만').map((x) => x.t)),
    maxEx: Math.max(...r.tests.filter((x) => x.name !== '업종 1위만').map((x) => x.ex)),
    rho: r.rho,
  };
  console.log(JSON.stringify({ pass: PASS, full: brief(full), wf: brief(wf), trend: cfg.trend, wfTrend: wfCfg && wfCfg.trend }));
} else {
  const line = (cols) => '| ' + cols.join(' | ') + ' |';
  const mark = (ok) => (ok ? '✅' : '❌');
  const out = [];
  out.push('# 밸런스 결과');
  out.push('');
  out.push(`**${PASS ? '모든 기준 통과' : '통과하지 못한 기준이 있음'}**`);
  out.push('');
  out.push(`- 데이터: ${data.source === 'genrank' ? 'GenRank.com' : '**예시 데이터 (실제 GenRank 아님)**'}, ${data.weeks[0]} ~ ${data.weeks[W - 1]} (${W}주), 업종 ${data.categories.length}개, 종목 ${data.stocks.length}개`);
  out.push(`- 실행: \`node tools/simulate.js${overrides.length ? ' ' + overrides.join(' ') : ''}\` (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`);
  out.push(`- 규칙: 흐름 반영 [${(cfg.trend || []).join(', ')}] × ${cfg.trendHorizon}주 (최대 ${cfg.trendCap}), 시세 바닥값 ${pct(cfg.shareAdd, 1)}%p, 상장 ${cfg.listTop}위까지, 종목당 최대 ${pct(cfg.maxWeight, 0)}%, 거래 비용 ${pct(cfg.feeRate, 1)}% (살 때·팔 때)`);
  const g = Object.values(cfg.gammaByCat || {});
  out.push(`- 업종 민감도: ${g.length ? `${g.length}개 업종 ${Math.min(...g)} ~ ${Math.max(...g)} (목표 한 주 움직임 ${pct(cfg.catMove, 1)}%), 없는 업종은 ${cfg.gamma}` : `모든 업종 ${cfg.gamma}`}`);
  if (wf) out.push(`- 앞뒤 나누기: ${data.weeks[0]} ~ ${data.weeks[wf.from - 1]}로 다시 맞추고 (흐름 반영 [${wfCfg.trend.join(', ')}]), ${data.weeks[wf.from]} ~ ${data.weeks[W - 1]}에서 판정`);
  out.push('');
  out.push('## 판정');
  out.push('');
  out.push(line(['', '기준', '전체 기간', wf ? '앞 절반으로 맞추고 뒤 절반에서' : '', '통과 조건']));
  out.push(line(['---', '---', '---', '---', '---']));
  for (const id of Object.keys(CRIT)) {
    const a = full.checks[id];
    const b = wf && wf.checks[id];
    out.push(line([`${mark(a.pass && (!b || b.pass))} ${id}`, CRIT[id][0], `${mark(a.pass)} ${a.value}`, b ? `${mark(b.pass)} ${b.value}` : '', CRIT[id][1]]));
  }
  out.push('');
  out.push('## 공략법별 성적');
  out.push('');
  out.push('매주 같은 금액씩 사서 한 주 뒤 결과를 봅니다. 거래 비용을 빼고, 같은 주의 비교 대상(시장 전체 또는 그 업종 평균)과의 차이를 냅니다. "업종 안"은 모든 업종에 같은 공식을 적용해 업종마다 그 업종 평균과 비교한 뒤 평균을 냅니다. t는 뉴이-웨스트 표준오차, p는 스튜던트 t분포 한쪽 값이고, 뚜렷함은 모든 공략법을 한 묶음으로 홀름 보정해 5%에서 판정합니다.');
  out.push('');
  const verdict = (x) => (!x ? '–' : x.name === '업종 1위만' ? 'B1로 판정' : x.edge ? '❌ 이기는 공식' : x.sig ? '뚜렷하지만 작음' : '이득 없음');
  const cols = ['범위', '공략법', '전체: 주 수', '평균 초과수익', '이긴 주', 't', 'p', '판정'];
  if (wf) cols.push('뒤 절반: 평균 초과수익', 't', '판정');
  out.push(line(cols));
  out.push(line(cols.map((c, i) => (i < 2 || c === '판정' ? '---' : '---:'))));
  for (const x of full.tests) {
    const y = wf && wf.tests.find((z) => z.scope === x.scope && z.name === x.name);
    const row = [x.scope, x.name, x.n, `${pct(x.ex, 2)}%p`, `${pct(x.win, 0)}%`, x.t.toFixed(2), x.p.toFixed(3), verdict(x)];
    if (wf) row.push(y ? `${pct(y.ex, 2)}%p` : '–', y ? y.t.toFixed(2) : '–', verdict(y));
    out.push(line(row));
  }
  out.push('');
  out.push(`참고: 지난주 수익과 이번 주 수익의 상관(주마다 평균을 뺀 값) ${isNaN(full.rho) ? '–' : full.rho.toFixed(3)}. 0에 가까울수록 지난 움직임으로 다음 움직임을 맞히기 어렵습니다.`);
  out.push(`시장(상장 종목 균등) 주간 수익률 평균 ${pct(full.marketMean, 2)}%, 무작위 5종목 4주 수익률 중앙값 ${pct(full.random4wMed, 1)}%.`);
  out.push('');
  out.push('## 업종별 (전체 기간)');
  out.push('');
  out.push(line(['업종', '종류', '열린 주', '민감도', '한 주 움직임 중앙값', '이 업종에서 가장 나았던 공략법 (참고)']));
  out.push(line(['---', '---', '---:', '---:', '---:', '---']));
  for (const x of full.cats) {
    const b = x.best ? `${x.best.name} ${pct(x.best.ex, 2)}%p (t ${x.best.t.toFixed(1)}, ${x.best.n}주)` : '–';
    out.push(line([x.c.name, x.c.kind === 'theme' ? '테마' : '기본', x.weeks, x.gamma, isNaN(x.move) ? '–' : pct(x.move, 1) + '%', b]));
  }
  out.push('');
  out.push('업종 하나만 떼어 보면 표본이 10주 안팎이라 우연이 큽니다. 그래서 판정(B7)은 같은 공식을 모든 업종에 적용해 합친 성적으로 하고, 이 표는 참고로만 둡니다.');
  const text = out.join('\n') + '\n';
  console.log(text);
  if (DOCS) {
    fs.writeFileSync(path.join(ROOT, 'docs', '밸런스_결과.md'), text);
    console.log('→ docs/밸런스_결과.md');
  }
}
process.exitCode = PASS ? 0 : 1;
