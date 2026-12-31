// 밸런스 시뮬레이터. docs/기준.md 2장의 B1~B10을 검사하고 docs/밸런스_결과.md 에 씁니다.
//
// 판정은 두 번 합니다.
//   1) 전체 기간: 게임에 실제로 쓰는 규칙 값(js/config.js, data/balance.js) 그대로
//   2) 앞뒤 나누기: 앞 절반의 주만으로 흐름 계수와 업종 민감도를 다시 맞추고, 뒤 절반에서 판정
//      (맞출 때 본 데이터에서만 통과하는 규칙을 걸러 냅니다. 금융에서 전략을 검증하는 방식과 같습니다)
// 둘 다 통과해야 통과입니다.
//
// 공략법과 검정 방법은 금융 논문에서 시험된 것을 주 단위로 옮겼습니다. 출처는 docs/근거_논문.md에 있습니다.
// 판정 조건은 결과를 보기 전에 정해 두었습니다(바꾸면 docs/기준.md에 이유를 남깁니다).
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
if (opt('--model')) {
  cfg.priceModel = opt('--model');
  overrides.push(`--model ${cfg.priceModel}`);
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

const sd = (xs) => {
  if (xs.length < 2) return NaN;
  const mu = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - mu) * (x - mu), 0) / (xs.length - 1));
};
const corr = (pairs) => {
  if (pairs.length < 10) return NaN;
  let xy = 0, xx = 0, yy = 0;
  for (const [x, y] of pairs) { xy += x * y; xx += x * x; yy += y * y; }
  return xx > 0 && yy > 0 ? xy / Math.sqrt(xx * yy) : NaN;
};

// 재현되는 난수 (mulberry32). 같은 데이터면 언제 돌려도 같은 결과가 나옵니다.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// 정상 부트스트랩 (Politis & Romano 1994): 평균 blockMean주짜리 블록을 이어 붙여 주 순서를 다시 뽑습니다.
// 붙어 있는 주끼리의 관계(흐름)를 지키면서 "운이었다면 어땠을지"를 여러 번 만들어 봅니다.
function stationaryIndex(n, blockMean, rnd) {
  const idx = new Array(n);
  let t = Math.floor(rnd() * n);
  for (let i = 0; i < n; i++) {
    if (i > 0) t = rnd() < 1 / blockMean ? Math.floor(rnd() * n) : (t + 1) % n;
    idx[i] = t;
  }
  return idx;
}

// SPA 검정 (Hansen 2005, White 2000 리얼리티 체크를 고친 것).
// 공략법을 많이 시험하면 가장 좋은 것은 운만으로도 좋아 보입니다. 공략법들이 서로 닮은 정도까지 반영해서
// "이 많은 공략법 중 가장 좋은 것이 이만큼 좋을 확률"을 부트스트랩으로 잽니다. p는 일관 p값(SPA_c)입니다.
// d: 공략법마다 주별 초과수익 (길이 n으로 맞춤). 반환: { p, stat, best(가장 뚜렷한 공략법의 번호) }
function spa(d, reps = 2000, blockMean = 4, seed = 2005) {
  const k = d.length;
  const n = k ? d[0].length : 0;
  if (!k || n < 5) return { p: NaN, stat: NaN, best: -1 };
  const dbar = d.map(mean);
  const rnd = rng(seed);
  const bm = [];
  for (let b = 0; b < reps; b++) {
    const idx = stationaryIndex(n, blockMean, rnd);
    bm.push(d.map((row) => idx.reduce((a, t) => a + row[t], 0) / n));
  }
  // 표준오차는 부트스트랩 평균들의 흩어짐으로 잽니다 (Hansen 2005 권장 방식)
  const omega = dbar.map((m0, j) => Math.sqrt(bm.reduce((a, row) => a + n * (row[j] - m0) * (row[j] - m0), 0) / reps));
  const tj = dbar.map((m0, j) => (omega[j] > 0 ? (Math.sqrt(n) * m0) / omega[j] : -Infinity));
  let best = 0;
  for (let j = 1; j < k; j++) if (tj[j] > tj[best]) best = j;
  const stat = Math.max(0, tj[best]);
  // 크게 지는 공략법은 "운이 좋았다면"의 분포를 부풀리지 않게 중심을 옮기지 않습니다 (문턱 √(2·ln ln n))
  const thr = Math.sqrt(2 * Math.log(Math.log(n)));
  const center = dbar.map((m0, j) => (tj[j] >= -thr ? m0 : 0));
  let hits = 0;
  for (const row of bm) {
    let tb = 0;
    for (let j = 0; j < k; j++) if (omega[j] > 0) tb = Math.max(tb, (Math.sqrt(n) * (row[j] - center[j])) / omega[j]);
    if (tb > stat) hits++;
  }
  return { p: hits / reps, stat, best };
}

// 표준정규분포의 역함수 (Acklam 근사, 오차 1e-9 안쪽)
function normInv(p) {
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const lo = 0.02425;
  if (p < lo || p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(p < lo ? p : 1 - p));
    const x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    return p < lo ? x : -x;
  }
  const q = p - 0.5;
  const r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// N개 중 위 k개를 고를 때 고른 것들의 평균이 표준편차 몇 배 위에 있는지 (블롬 근사)
const topMeanZ = (N, k) => mean(Array.from({ length: k }, (_, i) => normInv(1 - (i + 1 - 0.375) / (N + 0.25))));

// 분산비 (Lo & MacKinlay 1988): q주 수익의 분산이 한 주 분산의 q배인지 봅니다. 무작위로 걸으면 1입니다.
// 겹치는 구간으로 재고 치우침을 고친 값, z는 분산이 주마다 달라도 쓸 수 있는 z*(q)입니다. r은 로그 수익률.
function varianceRatio(r, q) {
  const n = r.length;
  if (n < 2 * q) return null;
  const mu = mean(r);
  const dev = r.map((x) => x - mu);
  const ss = dev.reduce((a, x) => a + x * x, 0);
  let sc = 0;
  for (let t = q - 1; t < n; t++) {
    let s = 0;
    for (let j = 0; j < q; j++) s += dev[t - j];
    sc += s * s;
  }
  sc /= q * (n - q + 1) * (1 - q / n);
  const vr = sc / (ss / (n - 1));
  let theta = 0;
  for (let j = 1; j < q; j++) {
    let num = 0;
    for (let t = j; t < n; t++) num += dev[t] * dev[t] * dev[t - j] * dev[t - j];
    theta += Math.pow((2 * (q - j)) / q, 2) * ((n * num) / (ss * ss));
  }
  return { vr, z: theta > 0 ? (Math.sqrt(n) * (vr - 1)) / Math.sqrt(theta) : NaN };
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
cfg.levelByCat = has('--no-cat') ? {} : Object.assign({}, balance.level);
cfg.windowByCat = has('--no-cat') || !has('--cat-window') ? {} : Object.assign({}, balance.window || {});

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

// 4주 합산 모형 맞추기 (priceModel 'window4'). until 주 전까지의 상장 종목 점유율 로그 변화 Δz로 두 값을 거꾸로 구합니다 (적률법).
// 모형에서 Δz_t·Δz_{t−k}의 기댓값은
//   k = 1, 2, 3: levelVar × g(s) × (4−k)/16   (꾸준한 변화가 몇 주에 나눠 들어와 같은 방향으로 이어짐)
//   k = 4:      −noiseVar × g(s)/s / 16       (한 주짜리 우연이 4주 뒤 합산에서 빠지며 반대로 움직임)
// 이므로, 곱을 오른쪽 식에 원점을 지나는 직선으로 맞춥니다. g(s) = (s/(s+a))², s = 그 주 점유율, a = 바닥값.
// GenRank 점수가 실제로 있는 주끼리의 변화만 씁니다(50위 밖의 바닥값은 쓰지 않음).
function fitWindow(until, catKey) {
  const raw = Engine.createMarket(data, Object.assign({}, cfg, { priceModel: 'ar', trend: [] }));
  const a = cfg.shareAdd || 0;
  const g = (sh) => Math.pow(sh / (sh + a), 2);
  const step = (s, w) => {
    if (w < 1 || s.scores[w] == null || s.scores[w - 1] == null) return null;
    const x = raw.priceShare(s, w - 1);
    const y = raw.priceShare(s, w);
    return x && y ? Math.log(y / x) : null;
  };
  let lxy = 0, lxx = 0, nxy = 0, nxx = 0, n = 0;
  for (const s of data.stocks) {
    if (catKey && s.cat !== catKey) continue;
    for (let w = 1; w < until; w++) {
      if (!raw.isListed(s, w)) continue;
      const d0 = step(s, w);
      if (d0 == null) continue;
      n++;
      for (let k = 1; k <= 4; k++) {
        const dk = step(s, w - k);
        const sh = raw.share(s, w - k);
        if (dk == null || !sh) continue;
        if (k < 4) {
          const x = (g(sh) * (4 - k)) / 16;
          lxy += d0 * dk * x;
          lxx += x * x;
        } else {
          const x = -g(sh) / Math.max(sh, 1e-4) / 16;
          nxy += d0 * dk * x;
          nxx += x * x;
        }
      }
    }
  }
  const sig3 = (x) => Number(x.toPrecision(3));
  return {
    levelVar: sig3(Math.max(1e-6, lxx ? lxy / lxx : 0)),
    noiseVar: sig3(Math.max(1e-7, nxx ? nxy / nxx : 0)),
    n,
  };
}

// 한 주치 모형 맞추기 (priceModel 'weekly', 적률법). y = logit(언급률), R = 1 / (N p (1 − p)) (답 수로 계산한 이항분포 우연)일 때 모형에서
//   E[Δy_t · Δy_{t−1}] = −κ R_{t−1}                   (한 주짜리 우연은 다음 주에 되돌아감)
//   E[Δy_t²]           = weeklyLevelVar + κ (R_t + R_{t−1})
// κ는 '실제 우연 ÷ 이항분포 계산'입니다. AI마다 언급 확률이 달라서 실제 우연은 계산보다 작습니다(κ < 1).
// 첫 식으로 κ를, 둘째 식으로 weeklyLevelVar를 구합니다. 상장 종목만 씁니다.
function fitWeekly(until) {
  const raw = Engine.createMarket(data, Object.assign({}, cfg, { priceModel: 'ar', trend: [] }));
  const yr = (s, w) => {
    const r = w >= 0 ? raw.weeklyRate(s, w) : null;
    if (!r) return null;
    const m = r.p * r.n;
    const p = (m + 0.5) / (r.n + 1);
    return { y: Math.log((m + 0.5) / (r.n - m + 0.5)), R: 1 / (r.n * p * (1 - p)) };
  };
  let cov = 0, rsum = 0, v = 0, r2 = 0, n = 0;
  for (const s of data.stocks) {
    for (let w = 2; w < until; w++) {
      if (!raw.isListed(s, w)) continue;
      const a = yr(s, w - 2), b = yr(s, w - 1), c = yr(s, w);
      if (!a || !b || !c) continue;
      cov += (c.y - b.y) * (b.y - a.y);
      rsum += b.R;
      v += (c.y - b.y) ** 2;
      r2 += c.R + b.R;
      n++;
    }
  }
  const kappa = Math.min(1.5, Math.max(0.2, rsum ? -cov / rsum : 1));
  const sig3 = (x) => Number(x.toPrecision(3));
  return { weeklyLevelVar: sig3(Math.max(1e-5, n ? (v - kappa * r2) / n : 0)), weeklyNoiseScale: sig3(kappa), n };
}

// 두 예측 섞기 (priceModel 'blend', Bates & Granger 1969의 예측 결합):
//   흐름 계수(AR)는 4주 뒤 빠지는 몫을 덜 반영하고(4주 상관 −), 4주 합산 모형은 더 반영합니다(4주 상관 +).
//   두 값을 (1−blend) : blend로 섞되, blend는 맞춤 기간 안에서 "걸러 낸 시세의 4주 전 움직임과 다음 주 움직임의 상관"이 0이 되는 값으로 정합니다.
//   시세가 지난 움직임으로 예측되지 않아야 한다는 조건(마팅게일, Samuelson 1965)을 그대로 맞추는 것입니다.
function lag4Rho(c0, until) {
  const m = Engine.createMarket(data, Object.assign({}, c0, { gammaByCat: {} }));
  const step = (s, w) => {
    const a = m.fairShare(s, w);
    const b = m.fairShare(s, w + 1);
    return a && b ? Math.log(b / a) : null;
  };
  const pairs = [];
  // 처음 4주는 4주 합산 모형이 아직 자리를 잡는 중이라(시작 값을 모름) 4주 전 움직임이 그 뒤인 주만 씁니다
  for (let w = 8; w + 1 < until; w++) {
    const both = m.listed(w).filter((s) => m.isListed(s, w - 4));
    const xs = [];
    for (const s of both) {
      const a = step(s, w - 4);
      const b = step(s, w);
      if (a != null && b != null) xs.push([a, b]);
    }
    if (xs.length < 3) continue;
    const ma = mean(xs.map((x) => x[0]));
    const mb = mean(xs.map((x) => x[1]));
    for (const [a, b] of xs) pairs.push([a - ma, b - mb]);
  }
  return corr(pairs);
}
function tuneBlend(c0, until) {
  const at = (a) => lag4Rho(Object.assign({}, c0, { priceModel: 'blend', blend: a }), until);
  const r0 = at(0);
  const r1 = at(1);
  if (!(r0 < 0 && r1 > 0)) return Math.abs(r0) <= Math.abs(r1) ? 0 : 1; // 한쪽으로만 치우치면 더 나은 끝값
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid) < 0) lo = mid; else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 100) / 100;
}

// 업종별 4주 합산 모형: 업종마다 순위가 바뀌는 정도가 달라서 업종마다 따로 맞추고, 업종 민감도처럼 전체 값 쪽으로 당깁니다.
// 표본(변화 쌍)이 200개보다 적은 업종은 전체 값을 씁니다. keep에 있는 업종은 그대로 둡니다.
function fitWindowCats(c0, until, keep) {
  const out = Object.assign({}, keep);
  const wgt = c0.catWeight == null ? 1 : c0.catWeight;
  const shrink = (g, c) => Number(Math.exp((1 - wgt) * Math.log(g) + wgt * Math.log(c)).toPrecision(3));
  for (const c of data.categories) {
    if (out[c.key]) continue;
    const r = fitWindow(until, c.key);
    if (r.n < 200) continue;
    out[c.key] = { levelVar: shrink(c0.levelVar, r.levelVar), noiseVar: shrink(c0.noiseVar, r.noiseVar) };
  }
  return out;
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
const fix = (x, d) => (x == null || !isFinite(x) ? '–' : x.toFixed(d));

// 미리 정해 둔 기계적 공략법 (공개된 정보만 씀). 시장 전체에서 한 번, 업종 안에서 한 번씩 봅니다.
// [이름, 근거, 고르는 규칙]. 근거는 같은 생각을 주식시장에서 시험한 논문입니다 (docs/근거_논문.md).
function strategies(m) {
  const px = (s, w) => (w >= 0 ? m.price(s, w) : null);
  const chgK = (k) => (s, w) => {
    const a = px(s, w - k);
    const b = px(s, w);
    return a && b ? b / a - 1 : null;
  };
  const chg = chgK(1);
  const chg4 = chgK(4);
  const path = (s, w, k) => { // w−k+1 … w 주의 시세
    const out = [];
    for (let i = w - k + 1; i <= w; i++) {
      const p = px(s, i);
      if (!p) return null;
      out.push(p);
    }
    return out;
  };
  const weekly = (s, w, k) => { // 최근 k주의 주간 수익률
    const p = path(s, w, k + 1);
    if (!p) return null;
    const r = [];
    for (let i = 1; i < p.length; i++) r.push(p[i] / p[i - 1] - 1);
    return r;
  };
  const vol8 = (s, w) => { const r = weekly(s, w, 8); return r ? sd(r) : null; };
  const max4 = (s, w) => { const r = weekly(s, w, 4); return r ? Math.max(...r) : null; };
  const absChg = (s, w) => { const c = chg(s, w); return c == null ? null : Math.abs(c); };
  const atHigh = (s, w) => { const p = path(s, w, Math.min(12, w + 1)); return !!p && p[p.length - 1] >= Math.max(...p); };
  const aboveMA = (s, w) => { const p = path(s, w, 4); return !!p && p[3] > mean(p); };
  const by = (k, f) => (w, L) => pickTop(L.filter((s) => f(s, w) != null), k, (s) => f(s, w));
  const byNeg = (k, f) => (w, L) => pickTop(L.filter((s) => f(s, w) != null), k, (s) => -f(s, w));
  const from = (w0, g) => (w, L) => (w >= w0 ? g(w, L) : []);
  // 업종 고르기: 상장 종목이 3개 이상인 업종 중 지난 k주 평균 수익률이 가장 높은(sign 1) / 낮은(sign −1) 업종의 상장 종목 전부
  const catPick = (k, sign) => (w, L) => {
    const groups = new Map();
    for (const s of L) {
      if (!groups.has(s.cat)) groups.set(s.cat, []);
      groups.get(s.cat).push(s);
    }
    let best = null;
    let bestV = -Infinity;
    for (const g of groups.values()) {
      if (g.length < 3) continue;
      const rs = g.map((s) => chgK(k)(s, w)).filter((x) => x != null);
      if (rs.length < 3) continue;
      const v = sign * mean(rs);
      if (v > bestV) { bestV = v; best = g; }
    }
    return best || [];
  };
  const isNew = (w, L) => L.filter((s) => !m.isListed(s, w - 1));
  const rankUp = (w, L) => L.filter((s) => s.ranks[w - 1] != null && s.ranks[w] < s.ranks[w - 1]);
  const lowRank = (w, L) => L.filter((s) => s.ranks[w] >= 8);
  // GenRank는 4주를 합쳐 점수를 내므로, w+1주에는 w−3주에 들어온 숫자가 빠집니다. 그 주(w−4 → w−3)의 움직임으로 고릅니다.
  const dropWeek = (s, w) => (w >= 4 ? chg(s, w - 3) : null);
  const highs = (w, L) => L.filter((s) => atHigh(s, w));
  // AI 첫 답 배당: w주 측정에서 AI가 첫 번째로 말한 횟수. 첫 답은 주마다 꽤 이어져서(같은 답 유지) 다음 배당을 어느 정도 내다볼 수 있습니다.
  // 질문별 첫 답이 없는 데이터(개발용 세계 등)에서는 고를 근거가 없어 이 공략법을 쉽니다.
  const hasFirst = (m.data.questions || []).some((q) => q.first);
  const firstN = (s, w) => (hasFirst ? m.firstCount(s, w) : null);
  const aboveAvg = (w, L) => L.filter((s) => aboveMA(s, w));
  return {
    market: [
      ['업종 1위만', '규모 효과 (Banz 1981)', (w, L) => L.filter((s) => s.ranks[w] === 1)],
      ['오른 종목 5개 (1주)', '단기 반전 (Lehmann 1990, Jegadeesh 1990)', by(5, chg)],
      ['내린 종목 5개 (1주)', '단기 반전 (Lehmann 1990, Jegadeesh 1990)', byNeg(5, chg)],
      ['오른 종목 5개 (4주)', '모멘텀 (Jegadeesh & Titman 1993)', from(4, by(5, chg4))],
      ['내린 종목 5개 (4주)', '과잉 반응 (De Bondt & Thaler 1985)', from(4, byNeg(5, chg4))],
      ['새로 들어온 종목', '신규 상장 (Ritter 1991)', isNew],
      ['하위권(8~10위)', '규모 효과 (Banz 1981)', lowRank],
      ['순위 오른 종목', '이 게임 고유', rankUp],
      ['12주 최고가 종목', '최고가 근처 (George & Hwang 2004)', from(4, highs)],
      ['4주 평균보다 높은 종목', '이동평균 (Brock, Lakonishok & LeBaron 1992)', from(3, aboveAvg)],
      ['크게 움직인 종목 5개 (방향 무관)', '관심 끄는 종목 (Barber & Odean 2008)', by(5, absChg)],
      ['변동성 낮은 종목 5개 (8주)', '변동성 (Ang, Hodrick, Xing & Zhang 2006)', from(8, byNeg(5, vol8))],
      ['변동성 높은 종목 5개 (8주)', '변동성 (Ang, Hodrick, Xing & Zhang 2006)', from(8, by(5, vol8))],
      ['한 주 급등이 컸던 종목 5개 (4주)', '복권형 종목 (Bali, Cakici & Whitelaw 2011)', from(4, by(5, max4))],
      ['가장 오른 업종 (1주)', '업종 모멘텀 (Moskowitz & Grinblatt 1999)', catPick(1, 1)],
      ['가장 오른 업종 (4주)', '업종 모멘텀 (Moskowitz & Grinblatt 1999)', from(4, catPick(4, 1))],
      ['가장 내린 업종 (1주)', '업종 모멘텀의 반대', catPick(1, -1)],
      ['가장 내린 업종 (4주)', '업종 모멘텀의 반대', from(4, catPick(4, -1))],
      ['곧 빠질 주에 오른 종목 5개', 'GenRank 4주 합산 (이 게임 고유)', by(5, dropWeek)],
      ['곧 빠질 주에 내린 종목 5개', 'GenRank 4주 합산 (이 게임 고유)', byNeg(5, dropWeek)],
      ['AI 첫 답이 많은 종목 5개', '배당 수익률 (Litzenberger & Ramaswamy 1979), AI 첫 답 배당 (이 게임 고유)', by(5, firstN)],
    ],
    inCat: [
      ['1위만', '규모 효과 (Banz 1981)', (w, L) => L.filter((s) => s.ranks[w] === 1)],
      ['상위 3개', '규모 효과 (Banz 1981)', (w, L) => L.filter((s) => s.ranks[w] <= 3)],
      ['오른 3개 (1주)', '단기 반전 (Lehmann 1990, Jegadeesh 1990)', by(3, chg)],
      ['내린 3개 (1주)', '단기 반전 (Lehmann 1990, Jegadeesh 1990)', byNeg(3, chg)],
      ['오른 3개 (4주)', '모멘텀 (Jegadeesh & Titman 1993)', from(4, by(3, chg4))],
      ['내린 3개 (4주)', '과잉 반응 (De Bondt & Thaler 1985)', from(4, byNeg(3, chg4))],
      ['새로 들어온 종목', '신규 상장 (Ritter 1991)', isNew],
      ['하위권(8~10위)', '규모 효과 (Banz 1981)', lowRank],
      ['순위 오른 종목', '이 게임 고유', rankUp],
      ['12주 최고가 종목', '최고가 근처 (George & Hwang 2004)', from(4, highs)],
      ['4주 평균보다 높은 종목', '이동평균 (Brock, Lakonishok & LeBaron 1992)', from(3, aboveAvg)],
      ['크게 움직인 3개 (방향 무관)', '관심 끄는 종목 (Barber & Odean 2008)', by(3, absChg)],
      ['변동성 낮은 3개 (8주)', '변동성 (Ang, Hodrick, Xing & Zhang 2006)', from(8, byNeg(3, vol8))],
      ['변동성 높은 3개 (8주)', '변동성 (Ang, Hodrick, Xing & Zhang 2006)', from(8, by(3, vol8))],
      ['한 주 급등이 컸던 3개 (4주)', '복권형 종목 (Bali, Cakici & Whitelaw 2011)', from(4, by(3, max4))],
      ['곧 빠질 주에 오른 3개', 'GenRank 4주 합산 (이 게임 고유)', by(3, dropWeek)],
      ['곧 빠질 주에 내린 3개', 'GenRank 4주 합산 (이 게임 고유)', byNeg(3, dropWeek)],
      ['AI 첫 답이 많은 3개', '배당 수익률 (Litzenberger & Ramaswamy 1979), AI 첫 답 배당 (이 게임 고유)', by(3, firstN)],
    ],
  };
}

// 시장 타이밍: AI 지수를 통째로 들고 있을지, 현금으로 쉴지만 고릅니다. 비교 대상은 "계속 들고 있기".
// r(w) = w주 → w+1주 AI 지수 수익률. w주에 결정할 때는 w주까지 나온 값만 씁니다.
const TIMING = [
  ['시장이 오른 다음 주만 들고 있기', '시계열 모멘텀 (Moskowitz, Ooi & Pedersen 2012)', (w, r) => {
    const x = r(w - 1);
    return x == null ? null : x > 0;
  }],
  ['시장이 내린 다음 주만 들고 있기', '시계열 모멘텀의 반대', (w, r) => {
    const x = r(w - 1);
    return x == null ? null : x < 0;
  }],
  ['4주 동안 시장이 오른 때만 들고 있기', '시계열 모멘텀 (Moskowitz, Ooi & Pedersen 2012)', (w, r) => {
    if (w < 4) return null;
    let v = 1;
    for (let k = 1; k <= 4; k++) {
      const x = r(w - k);
      if (x == null) return null;
      v *= 1 + x;
    }
    return v > 1;
  }],
];
const LAGS = 4;           // 자기상관을 볼 지연 (GenRank가 4주를 합쳐 계산하므로 4주까지)
const RHO_MAX = 0.1;      // B9 문턱: 상관 0.1이면 위 5개 고르기 공략법의 이득이 B2 문턱(1%p) 크기가 됩니다
const MIN_N = 8;          // 판정에 필요한 최소 주 수(공략법 결과, B9 지연마다). 이보다 짧으면 값은 참고로만 보이고 판정은 보류합니다
const MIN_WF_WEEKS = 16;  // 앞뒤 나누기는 맞추기 8주 + 판정 8주가 될 때부터 합니다
const SPA_REPS = 2000;    // B10 부트스트랩 횟수
const SPA_BLOCK = 4;      // B10 평균 블록 길이(주)

// [from, to) 주 구간에서 판정합니다. 주 w에 고르고 w+1에 결과를 봅니다(w+1 < to).
function evaluate(c0, from, to) {
  const m = Engine.createMarket(data, c0);
  // w → w+1 수익률: 시세 변화 + w+1주 결과의 AI 첫 답 배당 (게임 안에서 받는 그대로)
  const ret = (s, w) => {
    const a = m.price(s, w);
    const b = m.price(s, w + 1);
    return a && b ? (b + m.dividend(s, w + 1)) / a - 1 : 0;
  };
  // AI 지수와 같은 방식: w주 상장 종목을 같은 금액씩 들고 있을 때 w → w+1 수익률
  const idxCache = new Map();
  const idxRet = (w) => {
    if (w < 0 || w + 1 >= W) return null;
    if (!idxCache.has(w)) {
      const L = m.listed(w);
      idxCache.set(w, L.length ? mean(L.map((s) => ret(s, w))) : null);
    }
    return idxCache.get(w);
  };
  const S = strategies(m);
  const w0 = Math.max(1, from);
  const nW = Math.max(0, to - 1 - w0);
  const series = new Map(); // "범위|이름" → { scope, name, src, xs: 주별 초과수익(없으면 null) }
  const add = (scope, [name, src]) => series.set(`${scope}|${name}`, { scope, name, src, xs: new Array(nW).fill(null) });
  S.market.forEach((x) => add('시장 전체', x));
  S.inCat.forEach((x) => add('업종 안', x));
  TIMING.forEach((x) => add('시장 타이밍', x));
  const put = (scope, name, w, v) => { series.get(`${scope}|${name}`).xs[w - w0] = v; };

  // 거래 비용: 지난주와 다른 종목으로 갈아탄 비율만큼 팔고 삽니다 → 2 × 수수료 × 교체 비율
  const prev = {};
  const cost = (key, picks) => {
    const before = prev[key] || new Set();
    const fresh = picks.filter((s) => !before.has(s.id)).length / picks.length;
    prev[key] = new Set(picks.map((s) => s.id));
    return 2 * c0.feeRate * fresh;
  };
  const prevIn = {};
  const absMoves = [];
  const marketRets = [];
  const oracle = [];
  const luck = [];
  const demeaned = [];
  let prevOracle = new Set();
  let listedSum = 0;
  const catMoves = new Map(data.categories.map((c) => [c.key, []]));
  const catWeeks = new Map(data.categories.map((c) => [c.key, 0]));
  const catBest = new Map(data.categories.map((c) => [c.key, {}]));
  const lagPairs = Array.from({ length: LAGS }, () => []); // 지연 k: (k주 전 수익, 이번 주 수익), 주마다 평균을 뺀 값
  const lagWeeks = new Array(LAGS).fill(0); // 지연 k의 상관에 들어간 주 수
  const rndLuck = rng(11);

  for (let w = w0; w + 1 < to; w++) {
    const L = m.listed(w);
    if (!L.length) continue;
    const bench = idxRet(w);
    marketRets.push(bench);
    listedSum += L.length;
    for (const s of L) {
      absMoves.push(Math.abs(ret(s, w)));
      demeaned.push(ret(s, w) - bench);
    }
    for (const [name, , f] of S.market) {
      const picks = f(w, L);
      const key = '시장 전체|' + name;
      if (!picks.length) { prev[key] = new Set(); continue; }
      put('시장 전체', name, w, mean(picks.map((s) => ret(s, w))) - cost(key, picks) - bench);
    }
    // 업종 안: 업종마다 그 업종 평균과 비교하고, 그 주에 열린 업종들의 평균을 냅니다 (업종 중립)
    const inCatWeek = {};
    for (const c of data.categories) {
      const Lc = L.filter((s) => s.cat === c.key);
      if (Lc.length < 3) {
        for (const [k] of S.inCat) prev[`${c.key}|${k}`] = new Set();
        continue;
      }
      const bc = mean(Lc.map((s) => ret(s, w)));
      catWeeks.set(c.key, catWeeks.get(c.key) + 1);
      for (const s of Lc) catMoves.get(c.key).push(Math.abs(ret(s, w)));
      for (const [name, , f] of S.inCat) {
        const picks = f(w, Lc);
        const key = `${c.key}|${name}`;
        if (!picks.length) { prev[key] = new Set(); continue; }
        const ex = mean(picks.map((s) => ret(s, w))) - cost(key, picks) - bc;
        (inCatWeek[name] = inCatWeek[name] || []).push(ex);
        const cb = catBest.get(c.key);
        (cb[name] = cb[name] || []).push(ex);
      }
    }
    for (const [name, xs] of Object.entries(inCatWeek)) put('업종 안', name, w, mean(xs));
    // 시장 타이밍: 들어가고 나올 때마다 수수료 한 번
    for (const [name, , f] of TIMING) {
      const go = f(w, idxRet);
      if (go == null) continue;
      const key = '시장 타이밍|' + name;
      const was = prevIn[key] == null ? 1 : prevIn[key];
      const now = go ? 1 : 0;
      prevIn[key] = now;
      put('시장 타이밍', name, w, now * bench - c0.feeRate * Math.abs(now - was) - bench);
    }
    // 다음 주를 아는 사람: 다음 주 수익률 상위 3개 (거래 비용 포함)
    const best = pickTop(L, 3, (s) => ret(s, w));
    const fresh = best.filter((s) => !prevOracle.has(s.id)).length / best.length;
    prevOracle = new Set(best.map((s) => s.id));
    oracle.push(mean(best.map((s) => ret(s, w))) - 2 * c0.feeRate * fresh - bench);
    // 자기상관: k주 전에도 상장이었던 종목의 (k주 전 수익, 이번 주 수익)
    for (let k = 1; k <= LAGS; k++) {
      if (w - k < 0) continue;
      const both = L.filter((s) => m.isListed(s, w - k));
      if (both.length < 3) continue;
      const a = both.map((s) => ret(s, w - k));
      const b = both.map((s) => ret(s, w));
      const ma = mean(a);
      const mb = mean(b);
      for (let i = 0; i < both.length; i++) lagPairs[k - 1].push([a[i] - ma, b[i] - mb]);
      lagWeeks[k - 1]++;
    }
    // 운의 크기: 무작위 5종목(20%씩)의 이번 주 초과수익
    if (L.length >= 5) {
      for (let t = 0; t < 400; t++) {
        const picks = new Set();
        while (picks.size < 5) picks.add(L[Math.floor(rndLuck() * L.length)]);
        luck.push(mean([...picks].map((s) => ret(s, w))) - bench);
      }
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
  const tests = [...series.values()].map((x) => {
    const vals = x.xs.filter((v) => v != null);
    const t = nwT(vals);
    return {
      scope: x.scope, name: x.name, src: x.src, xs: x.xs, n: vals.length,
      ex: mean(vals), win: vals.filter((v) => v > 0).length / vals.length, t, p: pUpper(t, vals.length - 1),
      judged: vals.length >= MIN_N,
    };
  }).filter((x) => x.n >= 3);
  // 판정은 결과가 MIN_N주 이상인 공략법만 합니다(홀름 보정도 그 묶음 안에서). 짧은 것은 값만 참고로 보입니다.
  const judged = tests.filter((x) => x.judged);
  const rej = holm(judged.map((x) => x.p), 0.05);
  tests.forEach((x) => { x.sig = false; x.edge = false; });
  judged.forEach((x, i) => {
    x.sig = rej[i];
    // 이기는 공식: 평균 +1%p를 넘으면서 뚜렷함(홀름 보정 5%), 또는 뚜렷함과 상관없이 평균 +3%p를 넘음
    // (13주 표본에서는 표준오차가 1~1.5%p라 +2%p는 우연으로도 나옵니다. +3%p는 몇 주만 해 봐도 누구나 느낄 크기입니다)
    x.edge = (x.ex > 0.01 && x.sig) || x.ex > 0.03;
  });
  // SPA: 신호가 없던 주는 0 (그 주는 AI 지수를 그대로 들고 있는 것과 같음). 판정하는 공략법만 넣습니다.
  const spaR = judged.length ? spa(judged.map((x) => x.xs.map((v) => (v == null ? 0 : v))), SPA_REPS, SPA_BLOCK) : { p: NaN, best: -1 };
  const spaBest = spaR.best >= 0 ? judged[spaR.best] : null;

  const top1 = tests.find((x) => x.scope === '시장 전체' && x.name === '업종 1위만');
  const mk = tests.filter((x) => x.scope === '시장 전체' && x.name !== '업종 1위만');
  const ic = tests.filter((x) => x.scope === '업종 안');
  const tm = tests.filter((x) => x.scope === '시장 타이밍');
  const strongest = (xs) => xs.filter((x) => isFinite(x.t)).reduce((a, b) => (a == null || b.t > a.t ? b : a), null);
  const strongText = (xs) => {
    const s = strongest(xs);
    return s ? `가장 뚜렷한 것: ${s.name} ${pct(s.ex, 2)}%p, t ${s.t.toFixed(1)}` : '–';
  };
  // 공략법 묶음 판정: 결과가 MIN_N주 이상인 것만 판정하고, 하나도 없으면 보류
  const group = (xs) => {
    const j = xs.filter((x) => x.judged);
    const held = j.length === 0;
    const k = xs.length - j.length;
    const note = held ? ` (참고: 결과가 ${MIN_N}주 미만)` : k ? ` (결과 ${MIN_N}주 미만 ${k}개는 보류)` : '';
    return { pass: j.every((x) => !x.edge), held, value: strongText(held ? xs : j) + note };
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
  const rhos = lagPairs.map(corr);
  // 상관 0.1이 돈으로 얼마인지: 지난 움직임 위 5개를 고르면 0.1 × (한 주 수익 표준편차) × (위 5개가 평균보다 몇 표준편차 위인지)
  const sigma = sd(demeaned);
  const avgListed = marketRets.length ? listedSum / marketRets.length : NaN;
  const rhoMoney = RHO_MAX * sigma * topMeanZ(avgListed, 5);
  const logIdx = marketRets.map((r) => Math.log(1 + r));
  const vr = { 2: varianceRatio(logIdx, 2), 4: varianceRatio(logIdx, 4) };

  const medMove = median(absMoves);
  const p5 = quantile(random4w, 0.05);
  const orc = mean(oracle);
  const checks = {
    B1: { pass: !!top1 && Math.abs(top1.ex) <= 0.01, held: !top1 || !top1.judged, value: top1 ? `${pct(top1.ex, 2)}%p${top1.judged ? '' : ` (참고: 결과 ${top1.n}주)`}` : '–' },
    B2: group(mk),
    B3: { pass: medMove >= 0.02 && medMove <= 0.12, value: `${pct(medMove, 2)}%` },
    B4: { pass: p5 > -0.25, value: `${pct(p5, 1)}%` },
    B5: { pass: orc >= 0.1, value: `${pct(orc, 1)}%p` },
    B6: {
      pass: moving.length > 0 && moving.every((x) => x.move >= 0.015 && x.move <= 0.12) && hi.move / lo.move <= 2.5,
      value: moving.length ? `${pct(lo.move, 1)}%(${lo.c.name}) ~ ${pct(hi.move, 1)}%(${hi.c.name}), ${(hi.move / lo.move).toFixed(2)}배` : '–',
    },
    B7: group(ic),
    B8: group(tm),
    B9: {
      // 지연마다 상관에 들어간 주가 MIN_N주 이상일 때만 판정합니다
      pass: rhos.every((r, i) => lagWeeks[i] < MIN_N || (isFinite(r) && Math.abs(r) <= RHO_MAX)),
      held: lagWeeks.every((n) => n < MIN_N),
      value: rhos.map((r, i) => `${i + 1}주 ${fix(r, 3)}${lagWeeks[i] < MIN_N ? `(${lagWeeks[i]}주, 보류)` : ''}`).join(', '),
    },
    B10: {
      pass: !spaBest || !(spaR.p < 0.05) || spaBest.ex <= 0.01,
      held: !judged.length,
      value: spaBest ? `p ${fix(spaR.p, 3)} (가장 뚜렷한 것: ${spaBest.name}, ${spaBest.scope}, ${pct(spaBest.ex, 2)}%p)` : judged.length ? '–' : `– (결과가 ${MIN_N}주 이상인 공략법 없음)`,
    },
  };
  return {
    from, to, checks, tests, cats, rhos, rhoMoney, sigma, avgListed, vr, spa: spaR, spaBest, lagWeeks,
    pass: Object.values(checks).every((x) => x.held || x.pass),
    held: Object.keys(checks).filter((k) => checks[k].held),
    marketMean: mean(marketRets), random4wMed: median(random4w), luckSd: sd(luck), weeks: marketRets.length,
  };
}

/* ---------- 실행 ---------- */

// 실제 게임에 쓸 값 맞추기 (전체 기간)
const MODEL = Engine.createMarket(data, cfg).model; // 'weekly'인데 한 주치 데이터가 없으면 대신 쓰는 방식
if (has('--calibrate') && MODEL === 'weekly') {
  const r = fitWeekly(W);
  cfg.weeklyLevelVar = r.weeklyLevelVar;
  cfg.weeklyNoiseScale = r.weeklyNoiseScale;
  overrides.push(`--set weeklyLevelVar=${cfg.weeklyLevelVar} --set weeklyNoiseScale=${cfg.weeklyNoiseScale}`);
  log(`한 주치 모형 (표본 ${r.n}개): weeklyLevelVar: ${cfg.weeklyLevelVar}, weeklyNoiseScale: ${cfg.weeklyNoiseScale}  → 쓰려면 js/config.js를 고치세요.`);
}
if (has('--calibrate') && MODEL !== 'weekly') {
  if (cfg.priceModel !== 'window4') {
    const K = opt('--lags') ? Number(opt('--lags')) : (cfg.trend || []).length || 4;
    const r = fitTrend(K, W);
    cfg.trend = r.coef;
    overrides.push(`--trend ${r.coef.join(',')}`);
    log(`흐름 반영 계수 (표본 ${r.n}개): trend: [${r.coef.join(', ')}]  → 쓰려면 js/config.js의 trend를 고치세요.`);
  }
  if (cfg.priceModel === 'window4' || cfg.priceModel === 'blend') {
    const r = fitWindow(W);
    cfg.levelVar = r.levelVar;
    cfg.noiseVar = r.noiseVar;
    overrides.push(`--set levelVar=${cfg.levelVar} --set noiseVar=${cfg.noiseVar}`);
    log(`4주 합산 모형 (표본 ${r.n}개): levelVar: ${cfg.levelVar}, noiseVar: ${cfg.noiseVar}  → 쓰려면 js/config.js를 고치세요.`);
  }
  // 섞는 비중은 규칙 값입니다(js/config.js). 13주처럼 짧은 기간에서 다시 맞추면 4주 전 움직임 표본이 몇 주뿐이라 크게 흔들려
  // 뒤 절반을 망쳤습니다(처음 보는 세계 2/10). 그래서 여러 개발 세계에서 맞춘 값의 평균으로 고정하고, --tune-blend일 때만 다시 맞춥니다.
  if (cfg.priceModel === 'blend' && has('--tune-blend')) {
    cfg.blend = tuneBlend(cfg, W);
    overrides.push(`--set blend=${cfg.blend}`);
    log(`두 예측 섞기: blend: ${cfg.blend} (4주 합산 모형 비중)  → 쓰려면 js/config.js를 고치세요.`);
  }
}
if (has('--calibrate-cats')) {
  if (cfg.priceModel !== 'ar' && has('--cat-window')) {
    cfg.windowByCat = fitWindowCats(cfg, W, has('--refit') ? {} : cfg.windowByCat);
    log(`업종별 4주 합산 모형: ${Object.keys(cfg.windowByCat).length}개 업종`);
  }
  const r = fitCats(cfg, W, has('--refit') ? {} : cfg.gammaByCat);
  // 민감도를 새로 정해도 기준 주(cfg.anchorWeek)의 값은 그대로: 그 값은 예전 민감도로 매깁니다
  for (const k of Object.keys(r.gamma)) if (!cfg.levelByCat[k]) cfg.levelByCat[k] = cfg.gammaByCat[k] || cfg.gamma;
  cfg.gammaByCat = r.gamma;
  log(r.added.length ? `업종 민감도를 정했어요 (${r.added.length}개): ${r.added.join(', ')}` : '새로 정할 업종이 없어요.');
  if (WRITE && (DEFAULT_DATA || opt('--balance'))) {
    const body = { version: 1, generatedAt: new Date().toISOString(), target: cfg.catMove, gamma: r.gamma, level: cfg.levelByCat, window: cfg.windowByCat };
    fs.writeFileSync(BAL_FILE, '// 자동 생성 파일입니다. 직접 고치지 마세요. (node tools/simulate.js --calibrate-cats)\n'
      + '// gamma: 업종마다 한 주 움직임 폭이 비슷해지도록 정한 시세 민감도. level: 기준 주(js/config.js anchorWeek)의 값을 매긴 민감도.\n'
      + '// 한 번 정한 값은 바꾸지 않습니다(지난 시세가 바뀌지 않게).\n'
      + 'window.BALANCE_BY_CAT = ' + JSON.stringify(body) + ';\n');
    log('→ ' + path.relative(ROOT, BAL_FILE));
  }
}

const full = evaluate(cfg, 0, W);

// 앞뒤 나누기: 앞 절반으로 흐름 계수와 업종 민감도를 다시 맞추고 뒤 절반에서 판정
let wf = null;
let wfCfg = null;
if (SPLIT > 0 && W >= MIN_WF_WEEKS) {
  const cut = Math.floor(W * SPLIT);
  wfCfg = Object.assign({}, cfg);
  if (MODEL === 'weekly') {
    const r = fitWeekly(cut);
    wfCfg.weeklyLevelVar = r.weeklyLevelVar;
    wfCfg.weeklyNoiseScale = r.weeklyNoiseScale;
  }
  else if (cfg.priceModel !== 'window4') {
    const K = (cfg.trend || []).length;
    if (K) wfCfg.trend = fitTrend(K, cut).coef;
  }
  if (cfg.priceModel === 'window4' || cfg.priceModel === 'blend') {
    const r = fitWindow(cut);
    wfCfg.levelVar = r.levelVar;
    wfCfg.noiseVar = r.noiseVar;
    if (!has('--no-cat') && has('--cat-window')) wfCfg.windowByCat = fitWindowCats(wfCfg, cut, {});
  }
  if (cfg.priceModel === 'blend' && has('--tune-blend')) wfCfg.blend = tuneBlend(wfCfg, cut);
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
  B8: ['사고팔 때를 맞히는 공식 없음', 'B2와 같은 조건을 시장 타이밍 공략법에 (비교 대상: AI 지수 계속 들고 있기)'],
  B9: ['지난 움직임으로 다음 움직임을 못 맞힘', `1~${LAGS}주 전 수익과 이번 주 수익의 상관이 모두 −${RHO_MAX} ~ +${RHO_MAX} (종목마다, 주마다 평균을 뺀 값)`],
  B10: ['많이 시험해도 우연을 넘는 공식 없음', '모든 공략법을 함께 본 SPA 검정 p ≥ 5%, 또는 가장 뚜렷한 공략법의 평균이 +1%p 이하'],
};

if (JSON_OUT) {
  const brief = (r) => r && {
    pass: r.pass,
    checks: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, v.held || v.pass])),
    held: r.held,
    values: Object.fromEntries(Object.entries(r.checks).map(([k, v]) => [k, v.value])),
    maxT: Math.max(...r.tests.filter((x) => x.name !== '업종 1위만' && isFinite(x.t)).map((x) => x.t)),
    maxEx: Math.max(...r.tests.filter((x) => x.name !== '업종 1위만').map((x) => x.ex)),
    rhos: r.rhos, spaP: r.spa.p,
  };
  const params = (c) => c && { trend: c.trend, levelVar: c.levelVar, noiseVar: c.noiseVar, blend: c.blend, weeklyLevelVar: c.weeklyLevelVar, weeklyNoiseScale: c.weeklyNoiseScale };
  console.log(JSON.stringify({ pass: PASS, full: brief(full), wf: brief(wf), model: cfg.priceModel, params: params(cfg), wfParams: params(wfCfg) }));
} else {
  const line = (cols) => '| ' + cols.join(' | ') + ' |';
  const mark = (ok) => (ok ? '✅' : '❌');
  const out = [];
  out.push('# 밸런스 결과');
  out.push('');
  const heldAll = [...new Set([...full.held, ...((wf && wf.held) || [])])];
  out.push(`**${!PASS ? '통과하지 못한 기준이 있음' : heldAll.length ? `판정할 수 있는 기준은 모두 통과 (보류 ${heldAll.length}개: ${heldAll.join(', ')}, 기록이 짧음)` : '모든 기준 통과'}**`);
  out.push('');
  out.push(`- 데이터: ${data.source === 'genrank' ? 'GenRank.com' : '**예시 데이터 (실제 GenRank 아님)**'}, ${data.weeks[0]} ~ ${data.weeks[W - 1]} (${W}주), 업종 ${data.categories.length}개, 종목 ${data.stocks.length}개`);
  out.push(`- 실행: \`node tools/simulate.js${overrides.length ? ' ' + overrides.join(' ') : ''}\` (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`);
  const arText = (c) => `흐름 반영 [${(c.trend || []).join(', ')}] × ${c.trendHorizon}주 (최대 ${c.trendCap})`;
  const w4Text = (c) => `4주 합산 모형(꾸준한 변화 ${c.levelVar}, 한 주 우연 ${c.noiseVar})`;
  const model = (c) => (MODEL === 'weekly' ? `한 주치 언급률을 이항 관측 칼만 필터로 걸러 씀(꾸준한 변화 ${c.weeklyLevelVar}, 우연은 답 수로 계산한 값의 ${c.weeklyNoiseScale}배), 언급률 바닥값 ${pct(c.rateAdd, 1)}%p`
    : c.priceModel === 'window4' ? w4Text(c)
    : c.priceModel === 'blend' ? `${arText(c)}와 ${w4Text(c)}를 ${Math.round((1 - c.blend) * 100)} : ${Math.round(c.blend * 100)}로 섞음`
      : arText(c));
  out.push(`- 규칙: ${model(cfg)}, 시세 바닥값 ${pct(cfg.shareAdd, 1)}%p, 상장 ${cfg.listTop}위까지, 종목당 최대 ${pct(cfg.maxWeight, 0)}%, 거래 비용 ${pct(cfg.feeRate, 1)}% (살 때·팔 때)`);
  const g = Object.values(cfg.gammaByCat || {});
  out.push(`- 업종 민감도: ${g.length ? `${g.length}개 업종 ${Math.min(...g)} ~ ${Math.max(...g)} (목표 한 주 움직임 ${pct(cfg.catMove, 1)}%), 없는 업종은 ${cfg.gamma}` : `모든 업종 ${cfg.gamma}`}`);
  if (wf) out.push(`- 앞뒤 나누기: ${data.weeks[0]} ~ ${data.weeks[wf.from - 1]}로 다시 맞추고 (${model(wfCfg)}), ${data.weeks[wf.from]} ~ ${data.weeks[W - 1]}에서 판정`);
  else if (SPLIT > 0) out.push(`- 앞뒤 나누기: 기록이 ${W}주라 하지 않음 (맞추기 8주 + 판정 8주, ${MIN_WF_WEEKS}주부터)`);
  out.push(`- 최소 표본: 공략법은 결과가 ${MIN_N}주 이상, B9는 지연마다 ${MIN_N}주 이상일 때 판정합니다. 짧으면 값은 참고로 보이고 ⏸ 보류로 둡니다.`);
  out.push('');
  out.push('## 판정');
  out.push('');
  out.push(line(['', '기준', '전체 기간', ...(wf ? ['앞 절반으로 맞추고 뒤 절반에서'] : []), '통과 조건']));
  out.push(line(wf ? ['---', '---', '---', '---', '---'] : ['---', '---', '---', '---']));
  for (const id of Object.keys(CRIT)) {
    const a = full.checks[id];
    const b = wf && wf.checks[id];
    const cell = (x) => (x.held ? '⏸' : mark(x.pass));
    const ok = (x) => !x || x.held || x.pass;
    const rowMark = !ok(a) || !ok(b) ? '❌' : a.held && (!b || b.held) ? '⏸' : '✅';
    out.push(line([`${rowMark} ${id}`, CRIT[id][0], `${cell(a)} ${a.value}`, ...(wf ? [b ? `${cell(b)} ${b.value}` : '–'] : []), CRIT[id][1]]));
  }
  out.push('');
  out.push(`B9 문턱의 뜻: 상관이 ${RHO_MAX}이면 지난 움직임 위 5개를 고르는 공략법의 기대 이득이 약 ${pct(full.rhoMoney, 2)}%p입니다 (${RHO_MAX} × 한 주 수익 표준편차 ${pct(full.sigma, 1)}% × 상장 ${Math.round(full.avgListed)}개 중 위 5개가 평균보다 ${fix(topMeanZ(full.avgListed, 5), 2)} 표준편차 위). B2의 +1%p 문턱과 같은 크기입니다.`);
  out.push('');
  out.push('## 공략법별 성적');
  out.push('');
  out.push('매주 같은 금액씩 사서 한 주 뒤 결과를 봅니다. 거래 비용을 빼고, 같은 주의 비교 대상(시장 전체는 AI 지수, 업종 안은 그 업종 평균, 시장 타이밍은 AI 지수를 계속 들고 있기)과의 차이를 냅니다. "업종 안"은 모든 업종에 같은 공식을 적용해 업종마다 그 업종 평균과 비교한 뒤 평균을 냅니다. t는 뉴이-웨스트 표준오차, p는 스튜던트 t분포 한쪽 값이고, 뚜렷함은 모든 공략법을 한 묶음으로 홀름 보정해 5%에서 판정합니다. 근거는 같은 생각을 주식시장에서 시험한 논문입니다(docs/근거_논문.md).');
  out.push('');
  const verdict = (x) => (!x ? '–' : !x.judged ? '⏸ 보류(결과 ' + x.n + '주)' : x.name === '업종 1위만' ? 'B1로 판정' : x.edge ? '❌ 이기는 공식' : x.sig ? '뚜렷하지만 작음' : '이득 없음');
  const cols = ['범위', '공략법', '근거', '전체: 주 수', '평균 초과수익', '이긴 주', 't', 'p', '판정'];
  if (wf) cols.push('뒤 절반: 평균 초과수익', 't', '판정');
  out.push(line(cols));
  out.push(line(cols.map((c, i) => (i < 3 || c === '판정' ? '---' : '---:'))));
  for (const x of full.tests) {
    const y = wf && wf.tests.find((z) => z.scope === x.scope && z.name === x.name);
    const row = [x.scope, x.name, x.src, x.n, `${pct(x.ex, 2)}%p`, `${pct(x.win, 0)}%`, fix(x.t, 2), fix(x.p, 3), verdict(x)];
    if (wf) row.push(y ? `${pct(y.ex, 2)}%p` : '–', y ? fix(y.t, 2) : '–', verdict(y));
    out.push(line(row));
  }
  out.push('');
  out.push('## 무작위로 걷는가');
  out.push('');
  const rhoRow = (r) => (r ? r.rhos.map((x) => fix(x, 3)).join(' / ') : '–');
  out.push(`- 종목: 1~${LAGS}주 전 수익과 이번 주 수익의 상관 (주마다 평균을 뺀 값) 전체 ${rhoRow(full)}${wf ? `, 뒤 절반 ${rhoRow(wf)}` : ''}. 0에 가까울수록 지난 움직임으로 다음 움직임을 맞히기 어렵습니다.`);
  const vrText = (r) => [2, 4].map((q) => (r.vr[q] ? `VR(${q}) ${fix(r.vr[q].vr, 2)} (z* ${fix(r.vr[q].z, 2)})` : `VR(${q}) –`)).join(', ');
  out.push(`- AI 지수: 분산비(Lo & MacKinlay 1988) 전체 ${vrText(full)}${wf ? `, 뒤 절반 ${vrText(wf)}` : ''}. 무작위로 걸으면 1이고, |z*|가 2를 넘으면 1과 뚜렷하게 다릅니다. 주 수가 적어 참고로만 보고, 판정은 B8(시장 타이밍)로 합니다.`);
  out.push(`- SPA(Hansen 2005): 공략법 ${full.tests.length}개를 함께 본 p 전체 ${fix(full.spa.p, 3)}${wf ? `, 뒤 절반 ${fix(wf.spa.p, 3)}` : ''}. 정상 부트스트랩(Politis & Romano 1994) ${SPA_REPS}번, 평균 블록 ${SPA_BLOCK}주. p가 작을수록 "가장 좋은 공략법이 운만으로는 설명되지 않음"입니다.`);
  out.push('');
  out.push('## 운의 크기');
  out.push('');
  out.push(`무작위 5종목(20%씩)의 한 주 초과수익 표준편차는 ${pct(full.luckSd, 2)}%p입니다. 한 주 성적은 대부분 운이고, 여러 주를 이어 봐야 실력이 드러납니다(주 수의 제곱근만큼 운의 폭이 줄어듭니다: 8주면 약 ${pct(full.luckSd / Math.sqrt(8), 2)}%p).`);
  out.push(`시장(상장 종목 균등) 주간 수익률 평균 ${pct(full.marketMean, 2)}%, 무작위 5종목 4주 수익률 중앙값 ${pct(full.random4wMed, 1)}%.`);
  out.push('');
  out.push('## 업종별 (전체 기간)');
  out.push('');
  out.push(line(['업종', '종류', '열린 주', '민감도', '한 주 움직임 중앙값', '이 업종에서 가장 나았던 공략법 (참고)']));
  out.push(line(['---', '---', '---:', '---:', '---:', '---']));
  for (const x of full.cats) {
    const b = x.best ? `${x.best.name} ${pct(x.best.ex, 2)}%p (t ${fix(x.best.t, 1)}, ${x.best.n}주)` : '–';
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
