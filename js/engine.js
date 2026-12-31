/*
 * 게임 계산 엔진. 화면(app.js)과 밸런스 시뮬레이터(tools/simulate.js)가 같은 코드를 씁니다.
 * 상태를 바꾸지 않는 순수 함수만 둡니다. 저장은 app.js가 합니다.
 *
 * 시세 = 기준가 × (업종 안 AI 점유율 + 바닥값, 흐름 반영)^민감도
 *   점유율 = 이 브랜드의 GenRank 점수 ÷ 그 주 업종 상위 50개 점수 합
 *   GenRank 점수는 같은 카테고리·같은 주 안에서만 비교할 수 있어서, 주마다 점유율로 바꿔 씁니다.
 *   민감도 = 업종마다 따로 (cfg.gammaByCat, data/balance.js). 업종마다 한 주 움직임 폭이 비슷해지게 맞춘 값이고,
 *   없으면 cfg.gamma를 씁니다.
 *   위 식으로는 한 주의 값(cfg.anchorWeek)만 매기고, 나머지 주는 지난주 값 × (점유율 변화)^민감도로 잇습니다. 한 주에 위아래 cfg.weekCap까지만 움직입니다.
 *   흐름 반영 = cfg.priceModel
 *     'window4': GenRank 점수는 4주 합산이라 (1) 꾸준한 변화는 몇 주에 나눠 들어오고 (2) 한 주짜리 우연은 4주 뒤 빠집니다.
 *                점유율을 "꾸준한 수준 + 한 주짜리 우연"의 4주 평균으로 보고, 칼만 필터로 지금의 꾸준한 수준을 추정해 씁니다.
 *                (관측된 값에서 일시적인 잡음을 걸러 낸 '효율적 가격'을 쓰는 시장 미시구조 연구와 같은 생각입니다)
 *     'ar':      지난 변화들(cfg.trend = AR 계수)로 앞으로 몇 주의 변화를 예상해 더합니다 (예전 방식).
 *     'blend':   'ar'과 'window4'를 (1−blend) : blend로 섞습니다 (Bates & Granger 1969의 예측 결합).
 *     'weekly':  4주 합산 대신 그 주 한 주치 언급(stock.weekly, data.weeklyTotals)으로 점유율을 내고 칼만 필터로 걸러 씁니다.
 *                4주 합산을 거치지 않으니 '4주 뒤 빠지는 몫'이라는 공략 거리 자체가 없습니다. 한 주치 데이터가 없으면 cfg.fallbackModel.
 */
(function (root, factory) {
  const E = factory();
  if (typeof module === 'object' && module.exports) module.exports = E;
  else root.Engine = E;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // 질문 기록에서 w주(주 번호) AI 첫 답 횟수를 셉니다: 질문과 같은 업종의 종목만, 함께 첫 번째면 나눠 셈.
  // 결과: Map(종목 id → 횟수). 시장(createMarket)과 배당 장부를 만드는 도구(tools/fetch_genrank.mjs)가 같이 씁니다.
  function countFirsts(questions, w, stockById) {
    const cnt = new Map();
    for (const q of questions || []) {
      if (!q || !q.first || !Array.isArray(q.first.m) || !Array.isArray(q.first.e)) continue;
      for (const row of q.first.m) {
        const v = row ? row[w] : null;
        if (v == null || v === -1) continue;
        const arr = Array.isArray(v) ? v : [v];
        for (const i of arr) {
          const e = q.first.e[i];
          const s = e && e.id ? stockById.get(e.id) : null;
          if (s && s.cat === q.cat) cnt.set(e.id, (cnt.get(e.id) || 0) + 1 / arr.length);
        }
      }
    }
    return cnt;
  }

  // 규칙 값 + 업종마다 맞춘 값(data/balance.js). 화면, 서버, 도구가 모두 이것으로 같은 규칙을 만듭니다.
  function rules(balance, byCat) {
    return Object.assign({}, balance, { gammaByCat: (byCat && byCat.gamma) || {}, levelByCat: (byCat && byCat.level) || {} });
  }

  // 미리 계산해 둔 값(data/pre.js)을 써도 되는지 가리는 열쇠: 데이터를 받은 때 + 규칙 값 전체. 하나라도 다르면 쓰지 않고 직접 셉니다.
  function preKey(data, cfg) {
    const s = JSON.stringify([data.generatedAt, data.asOf, data.stocks.length, cfg]);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return `${(h >>> 0).toString(36)}-${s.length}`;
  }

  // pre: 사이트를 만들 때(tools/build_site.mjs) 이 코드로 미리 매긴 시세. 첫 화면에서 종목 수백 개의 시세를 다시 매기지 않게 합니다.
  function createMarket(data, cfg, pre) {
    const weeks = data.weeks;
    const last = weeks.length - 1;
    const catByKey = new Map(data.categories.map((c) => [c.key, c]));
    const stockById = new Map(data.stocks.map((s) => [s.id, s]));
    const stocksByCat = new Map();
    for (const s of data.stocks) {
      if (!stocksByCat.has(s.cat)) stocksByCat.set(s.cat, []);
      stocksByCat.get(s.cat).push(s);
    }
    const PRICED = pre && Array.isArray(pre.price) && pre.price.length === data.stocks.length && pre.key === preKey(data, cfg)
      ? new Map(data.stocks.map((s, i) => [s, pre.price[i]])) : null;

    // 업종 민감도: 순위가 잘 안 바뀌는 업종은 크게, 자주 바뀌는 업종은 작게 해서 업종마다 움직임 폭을 맞춥니다.
    function gammaOf(catKey) {
      const g = cfg.gammaByCat && cfg.gammaByCat[catKey];
      return typeof g === 'number' && g > 0 ? g : cfg.gamma;
    }
    // 기준 주의 값에 쓰는 민감도: 민감도를 새로 맞춘 업종도 그날 값은 예전 민감도로 매긴 그대로 둡니다 (움직이는 폭만 새 민감도)
    const levelOf = (catKey) => (cfg.levelByCat && cfg.levelByCat[catKey] > 0 ? cfg.levelByCat[catKey] : gammaOf(catKey));

    function share(stock, w) {
      const total = data.totals[stock.cat] && data.totals[stock.cat][w];
      if (!total) return null;
      const score = stock.scores[w];
      if (score != null) return score / total;
      const floor = data.floors[stock.cat] && data.floors[stock.cat][w];
      if (floor == null) return null;
      return (floor * cfg.offListFactor) / total;
    }

    // 시세에 쓰는 점유율 = 점유율 + 바닥값(cfg.shareAdd).
    // 언급이 적은 하위권 브랜드는 숫자가 우연히 크게 출렁였다 돌아옵니다. 바닥값이 그 출렁임을 줄입니다.
    function priceShare(stock, w) {
      const sh = share(stock, w);
      return sh == null ? null : sh + (cfg.shareAdd || 0);
    }

    // 한 주치 데이터 (priceModel 'weekly'): stock.weekly[w] = 그 주 언급 × AI 가중치 × 10, data.weeklyTrials[업종][w] = AI마다 그 주 답 수.
    // 언급률 p = 가중 언급 ÷ 가중 답 수 ("답 N개 중 M번"), 유효 표본 수 N = (Σ가중치×답)² ÷ Σ가중치²×답 (Kish).
    const hasWeekly = !!data.weeklyTrials && data.stocks.some((s) => Array.isArray(s.weekly));
    const modelWeight = (data.models || []).map((m) => m.weight * 10);
    function weeklyRate(stock, w) {
      const t = hasWeekly && data.weeklyTrials[stock.cat] && data.weeklyTrials[stock.cat][w];
      const v = stock.weekly && stock.weekly[w];
      if (!t || v == null) return null;
      let W = 0;
      let W2 = 0;
      t.forEach((n, m) => { const k = modelWeight[m] || 0; W += k * n; W2 += k * k * n; });
      return W > 0 ? { p: v / W, n: (W * W) / W2, W } : null;
    }
    // 실제로 쓰는 흐름 반영 방식: 'weekly'인데 한 주치 데이터가 없으면 cfg.fallbackModel
    const MODEL = cfg.priceModel === 'weekly' && !hasWeekly ? (cfg.fallbackModel || 'blend') : cfg.priceModel;

    // 시세 점유율의 주간 변화(로그)
    function logStep(stock, w) {
      if (w <= 0) return 0;
      const a = priceShare(stock, w - 1);
      const b = priceShare(stock, w);
      return a && b ? Math.log(b / a) : 0;
    }

    // 4주 합산 모형 (cfg.priceModel === 'window4')
    //   관측: z_t = log(시세 점유율_t) = (u_t + u_{t−1} + u_{t−2} + u_{t−3}) / 4,  u = 수준 ℓ + 한 주짜리 우연 e
    //   수준: ℓ_t = ℓ_{t−1} + η_t,  우연: e_t (주마다 독립)
    //   AI 답변 속 언급은 표본이라 언급이 적은 브랜드일수록 우연이 큽니다(이항분포: 점유율 s의 분산 ∝ s).
    //   시세 점유율은 s + a(바닥값)이므로 로그로 옮기면
    //     수준 변화의 분산 = levelVar × g(s),  우연의 분산 = noiseVar × g(s) / s,  g(s) = (s / (s + a))²
    //   상태 [ℓ_t, ℓ_{t−1}, ℓ_{t−2}, ℓ_{t−3}, e_t, e_{t−1}, e_{t−2}, e_{t−3}], 그 주까지의 값만 씁니다.
    const levelCache = new Map();
    const SRC = [0, 0, 1, 2, -1, 4, 5, 6]; // 한 주 지나면 상태가 한 칸씩 밀립니다 (−1 = 새로 생김)
    // 점유율 s에서의 주당 분산 (위 설명의 g(s))
    function varsAt(wv, s) {
      const a = cfg.shareAdd || 0;
      const sh = Math.max(s == null ? 0.01 : s, 1e-4);
      const g = Math.pow(sh / (sh + a), 2);
      return { qL: wv.levelVar * g, qE: (wv.noiseVar * g) / sh };
    }
    // 업종마다 따로 맞춘 값(cfg.windowByCat, data/balance.js)이 있으면 그 값, 없으면 cfg 값
    function windowOf(catKey) {
      const v = cfg.windowByCat && cfg.windowByCat[catKey];
      return v && v.levelVar > 0 && v.noiseVar > 0 ? v : cfg;
    }
    function levels(stock) {
      if (levelCache.has(stock.id)) return levelCache.get(stock.id);
      const wv = windowOf(stock.cat);
      const out = new Array(weeks.length).fill(null);
      let x = null;
      let P = null;
      let sLast = null;
      for (let t = 0; t < weeks.length; t++) {
        const ps = priceShare(stock, t);
        const z = ps ? Math.log(ps) : null;
        const sh = share(stock, t);
        if (sh != null) sLast = sh;
        const v = varsAt(wv, sLast);
        if (!x) {
          if (z == null) continue;
          // 처음: 수준은 이 값 근처지만 모름(크게), 우연은 평소 크기
          x = [z, z, z, z, 0, 0, 0, 0];
          P = Array.from({ length: 8 }, (_, i) => Array.from({ length: 8 }, (_, j) => (i < 4 && j < 4 ? 1 : i === j ? v.qE : 0)));
        } else {
          const xp = SRC.map((k) => (k < 0 ? 0 : x[k]));
          const Pp = SRC.map((a) => SRC.map((b) => (a < 0 || b < 0 ? 0 : P[a][b])));
          Pp[0][0] += v.qL;
          Pp[4][4] += v.qE;
          x = xp;
          P = Pp;
        }
        if (z != null) {
          const innov = z - x.reduce((a, v) => a + v, 0) / 4;
          // 큰 사건: 예상 밖의 움직임이 표준편차의 jumpZ배를 넘으면, 넘는 만큼은 우연이 아니라 수준이 바뀐 것으로 봅니다.
          // (출시·이슈처럼 진짜 변화는 가끔 크게 옵니다. 큰 변화를 우연으로 보면 4주 뒤 되돌림을 과하게 예상합니다)
          const c = cfg.jumpZ;
          if (c > 0) {
            const S0 = P.reduce((a, row) => a + row.reduce((b, v) => b + v, 0), 0) / 16 + 1e-8;
            if (innov * innov > c * c * S0) P[0][0] += 16 * (innov * innov / (c * c) - S0);
          }
          const PH = P.map((row) => row.reduce((a, v) => a + v, 0) / 4);
          const S = PH.reduce((a, v) => a + v, 0) / 4 + 1e-8;
          x = x.map((v, i) => v + (PH[i] / S) * innov);
          P = P.map((row, i) => row.map((v, j) => v - (PH[i] * PH[j]) / S));
        }
        out[t] = x[0];
      }
      levelCache.set(stock.id, out);
      return out;
    }

    // 한 주치 모형 (cfg.priceModel === 'weekly'): 이항분포 관측의 동적 모형 (West & Harrison 1997의 동적 일반화 선형 모형)
    //   관측: y_t = logit(언급률_t) (반 번 보정), 수준: x_t = x_{t−1} + η_t,  η의 분산 = weeklyLevelVar (맞추는 값은 이것 하나)
    //   y의 우연 분산 = κ / (N × p × (1 − p))  ← 답 수 N에서 나옵니다(이항분포). κ = weeklyNoiseScale: AI마다 언급 확률이 달라 실제 우연은 계산보다 작아서 데이터로 맞춥니다.
    //   4주 합산을 거치지 않으므로 '4주 뒤 빠지는 몫'이라는 공략 거리 자체가 없습니다.
    //   큰 움직임 규칙(jumpZ)은 쓰지 않습니다. 우연의 크기를 답 수로 알기 때문에 필요 없고, 켜면 큰 움직임 뒤 따라 오르는 흐름이 생겼습니다(변동성 높은 종목 사기가 주 +3%p).
    const logit = (p) => Math.log(p / (1 - p));
    const weeklyCache = new Map();
    function weeklyLevels(stock) {
      if (weeklyCache.has(stock.id)) return weeklyCache.get(stock.id);
      const out = new Array(weeks.length).fill(null);
      let x = null;
      let P = 0;
      for (let t = 0; t < weeks.length; t++) {
        const r = weeklyRate(stock, t);
        if (x != null) P += cfg.weeklyLevelVar;
        if (r) {
          const m = r.p * r.n;
          const y = Math.log((m + 0.5) / (r.n - m + 0.5));
          const pp = x == null ? (m + 0.5) / (r.n + 1) : 1 / (1 + Math.exp(-x));
          const pc = Math.min(1 - 0.5 / r.n, Math.max(0.5 / r.n, pp));
          const R = (cfg.weeklyNoiseScale || 1) / (r.n * pc * (1 - pc));
          if (x == null) {
            x = y;
            P = R;
          } else {
            const innov = y - x;
            const K = P / (P + R);
            x += K * innov;
            P -= K * P;
          }
        }
        out[t] = x == null ? null : 1 / (1 + Math.exp(-x));
      }
      weeklyCache.set(stock.id, out);
      return out;
    }
    // 최근 4주 언급률 (GenRank 4주 점수와 같은 구간)
    function rate4(stock, w) {
      let v = 0;
      let W = 0;
      for (let k = 0; k < 4 && w - k >= 0; k++) {
        const r = weeklyRate(stock, w - k);
        if (r) { v += r.p * r.W; W += r.W; }
      }
      return W > 0 ? v / W : null;
    }
    // 4주 점유율을 '지금 언급률 수준'으로 고치는 몫 (로그) = log(걸러 낸 이번 주 언급률 ÷ 최근 4주 언급률)
    function weeklyDrift(stock, w) {
      const lv = weeklyLevels(stock)[w];
      const r4 = rate4(stock, w);
      return lv == null || !r4 ? 0 : Math.log(lv / r4);
    }

    // 흐름 반영: GenRank 순위는 최근 4주를 합쳐 계산해서, 오르기 시작한 브랜드는 몇 주 더 오르고 한 주만 튄 숫자는 4주 뒤 빠집니다.
    // 누구나 알 수 있는 이 흐름은 시세에 미리 넣습니다. 그래야 "오른 종목 사기"나 "빠질 숫자 노리기"가 정답이 되지 않습니다.
    // 반환값: log(기준 점유율 ÷ 이번 주 시세 점유율)
    function expectedDrift(stock, w) {
      let d;
      if (MODEL === 'weekly') d = weeklyDrift(stock, w);
      else if (MODEL === 'window4') d = windowDrift(stock, w);
      else if (MODEL === 'blend') d = (1 - cfg.blend) * arDrift(stock, w) + cfg.blend * windowDrift(stock, w);
      else d = arDrift(stock, w);
      return Math.max(-cfg.trendCap, Math.min(cfg.trendCap, d));
    }
    // 4주 합산 모형이 보는 꾸준한 수준과 이번 주 값의 차이 (로그)
    function windowDrift(stock, w) {
      const lv = levels(stock)[w];
      const ps = priceShare(stock, w);
      return lv == null || !ps ? 0 : lv - Math.log(ps);
    }
    // 지난 변화들(cfg.trend = AR 계수)로 앞으로 trendHorizon주의 변화를 예상해 더한 값 (로그)
    function arDrift(stock, w) {
      const b = cfg.trend || [];
      if (!b.length) return 0;
      const hist = [];
      for (let k = 0; k < b.length; k++) hist.push(logStep(stock, w - k)); // hist[0] = 이번 주 변화
      let drift = 0;
      for (let h = 0; h < cfg.trendHorizon; h++) {
        let next = 0;
        for (let k = 0; k < b.length; k++) next += b[k] * hist[k];
        drift += next;
        hist.unshift(next);
        hist.length = b.length;
      }
      return drift;
    }

    // 게임 안의 기준 점유율 = 이번 주 점유율 × e^(예상 흐름)
    // 'weekly'에서는 업종 점유율 대신 걸러 낸 언급률 그대로(+ 바닥값)를 씁니다.
    // 점유율은 업종 4주 합계로 나누므로 4주 합산의 흔적이 분모로 다시 들어옵니다. 언급률은 다른 브랜드와 상관없는 이 브랜드만의 숫자입니다.
    function fairShare(stock, w) {
      if (MODEL === 'weekly') {
        const lv = weeklyLevels(stock)[w];
        return lv == null ? null : lv + (cfg.rateAdd == null ? cfg.shareAdd || 0 : cfg.rateAdd);
      }
      const sh = priceShare(stock, w);
      if (sh == null) return null;
      return sh * Math.exp(expectedDrift(stock, w));
    }

    // 호가 단위: 한국거래소처럼 값이 클수록 단위가 큽니다 (cfg.ticks = [[이 값 미만이면, 단위], ...]).
    // 고정 10원 단위면 2,000원짜리 종목은 반올림만으로 0.5%가 움직이지만, 이 방식은 0.25% 안쪽입니다.
    function unitAt(p) {
      // below가 null이면 끝없음(Infinity): JSON으로 옮기면 Infinity가 null이 되므로 같은 뜻으로 읽습니다.
      const t = (cfg.ticks || [[Infinity, cfg.tick || 10]]).find(([below]) => below == null || p < below);
      return t ? t[1] : 1;
    }
    function roundTick(p) {
      const unit = unitAt(p);
      return Math.round(p / unit) * unit;
    }
    // p를 [lo, hi] 안의 호가로 (반올림해서 한도를 넘으면 한 단위 안쪽으로)
    function tickIn(p, lo, hi) {
      const r = Math.max(cfg.minPrice, roundTick(Math.min(hi, Math.max(lo, p))));
      return r > hi ? Math.max(cfg.minPrice, r - unitAt(r)) : r < lo ? r + unitAt(r) : r;
    }

    // 한 종목의 모든 주 값. 처음 순위에 든 주부터 있고(한 번도 못 들었으면 첫 측정부터), 업종 측정이 없는 주에는 앞 주 값을 그대로 둡니다.
    const CAP = cfg.weekCap > 0 ? cfg.weekCap - 1e-9 : Infinity;
    const ANCHOR = cfg.anchorWeek ? weeks.indexOf(cfg.anchorWeek) : -1;
    const pathCache = new Map();
    function pricePath(stock) {
      if (pathCache.has(stock.id)) return pathCache.get(stock.id);
      const out = new Array(weeks.length).fill(null);
      const at = []; // 측정이 있는 주
      const f = [];
      for (let w = Math.max(0, stock.scores.findIndex((v) => v != null)); w < weeks.length; w++) {
        const v = fairShare(stock, w);
        if (v != null) { at.push(w); f.push(v); }
      }
      if (at.length) {
        const g = gammaOf(stock.cat);
        let k = ANCHOR < 0 ? 0 : at.length - 1;
        while (k > 0 && at[k] > ANCHOR) k--;
        out[at[k]] = Math.max(cfg.minPrice, roundTick(cfg.basePrice * Math.pow(f[k], levelOf(stock.cat))));
        for (let i = k + 1; i < at.length; i++) {
          const p = out[at[i - 1]];
          out[at[i]] = tickIn(p * Math.pow(f[i] / f[i - 1], g), p * (1 - CAP), p * (1 + CAP));
        }
        for (let i = k - 1; i >= 0; i--) {
          const p = out[at[i + 1]];
          out[at[i]] = tickIn(p / Math.pow(f[i + 1] / f[i], g), p / (1 + CAP), CAP < 1 ? p / (1 - CAP) : Infinity);
        }
        for (let w = at[0] + 1; w < weeks.length; w++) if (out[w] == null) out[w] = out[w - 1];
      }
      pathCache.set(stock.id, out);
      return out;
    }

    function price(stock, w) {
      if (!(w >= 0 && w < weeks.length)) return null;
      return ((PRICED && PRICED.get(stock)) || pricePath(stock))[w];
    }

    function change(stock, w) {
      if (w <= 0) return null;
      const a = price(stock, w - 1);
      const b = price(stock, w);
      if (a == null || b == null) return null;
      return b / a - 1;
    }

    // 그 주에 GenRank.com 측정이 있는 업종은 모두 사고팔 수 있습니다
    function isOpen(catKey, w) {
      return catByKey.has(catKey) && !!(data.totals[catKey] && data.totals[catKey][w]);
    }

    // 이번 주 테마주: 테마 업종을 매주 몇 곳씩 돌아가며 골라 보여 줍니다. 사고파는 데는 상관없습니다.
    function featured(w) {
      const keys = (data.themes && data.themes[weeks[w]]) || [];
      return data.categories.filter((c) => keys.includes(c.key) && isOpen(c.key, w));
    }

    function isListed(stock, w) {
      const r = stock.ranks[w];
      return r != null && r <= cfg.listTop && isOpen(stock.cat, w);
    }

    function listed(w) {
      return data.stocks.filter((s) => isListed(s, w));
    }

    function ranking(catKey, w) {
      return (stocksByCat.get(catKey) || [])
        .filter((s) => s.ranks[w] != null)
        .sort((a, b) => a.ranks[w] - b.ranks[w]);
    }

    function openCategories(w) {
      return data.categories.filter((c) => isOpen(c.key, w));
    }

    /* ---------- AI 첫 답 배당 ----------
     * GenRank.com은 매주 같은 질문을 AI마다 다시 묻습니다. data.questions[].first.m[AI][주]가 그 주 AI의 첫 번째 답입니다
     * (null = 재지 않음, -1 = 보기 밖 브랜드, 배열 = 함께 첫 번째). w주 측정에서 AI가 이 종목을 첫 번째로 말한 횟수(질문 × AI,
     * 함께 첫 번째면 나눠 셈)만큼, w-1주가 끝날 때 가진 1주마다 w-1주 값의 cfg.divRate씩 배당을 줍니다.
     * 다음 주 AI의 답 맞히기(predict.js)는 바로 이 첫 답을 미리 사는 시장이라, 그 값으로 다음 배당을 내다볼 수 있습니다.
     * 횟수는 데이터의 배당 장부(data.divCounts[주])를 먼저 씁니다. 한 번 낸 주는 데이터를 다시 받아도 바뀌지 않아서
     * (tools/fetch_genrank.mjs), 이미 받은 배당과 서버의 기록 검사가 어긋나지 않습니다. 장부에 없는 주만 질문 기록에서 셉니다.
     */
    const firstQs = (data.questions || []).filter((q) => q.first && Array.isArray(q.first.m) && Array.isArray(q.first.e));
    const ledger = data.divCounts && typeof data.divCounts === 'object' ? data.divCounts : null;
    const firstCache = new Map();
    function firstCounts(w) {
      if (firstCache.has(w)) return firstCache.get(w);
      const row = ledger && ledger[weeks[w]];
      let cnt;
      if (row && typeof row === 'object') {
        cnt = new Map();
        for (const [id, n] of Object.entries(row)) if (stockById.has(id) && Number.isFinite(n) && n > 0) cnt.set(id, n);
      } else cnt = countFirsts(firstQs, w, stockById);
      firstCache.set(w, cnt);
      return cnt;
    }
    // w주 측정에서 AI가 이 종목을 첫 번째로 말한 횟수 (함께 첫 번째면 0.5번처럼 나눠 셈)
    function firstCount(stock, w) {
      return w >= 0 && w <= last ? firstCounts(w).get(stock.id) || 0 : 0;
    }
    // w주 결과와 함께 주는 1주당 배당 (원, 끝수 그대로). 받는 사람은 w-1주가 끝날 때 가진 사람입니다.
    function dividend(stock, w) {
      if (!(cfg.divRate > 0) || w < 1 || w > last) return 0;
      const n = firstCount(stock, w);
      const p = n ? price(stock, w - 1) : null;
      return p ? cfg.divRate * n * p : 0;
    }

    // AI 지수: 지난주 상장 종목을 똑같은 금액씩 샀을 때의 주간 수익률(배당 포함)을 이어 붙인 값 (시작 1,000)
    function indexReturn(w) {
      if (w <= 0) return null;
      const prev = listed(w - 1);
      const rs = prev.map((s) => {
        const a = price(s, w - 1);
        const b = price(s, w);
        return a && b ? (b + dividend(s, w)) / a - 1 : 0;
      });
      return rs.length ? rs.reduce((x, y) => x + y, 0) / rs.length : 0;
    }

    function indexLevel(w) {
      let level = 1000;
      for (let i = 1; i <= w; i++) level *= 1 + indexReturn(i);
      return level;
    }

    return {
      data, cfg, weeks, last,
      stockById, catByKey, stocksByCat,
      share, priceShare, weeklyRate, rate4, hasWeekly, model: MODEL, logStep, expectedDrift, fairShare, gammaOf, windowOf, price, roundTick, change, isOpen, featured, isListed, listed, ranking, openCategories,
      indexReturn, indexLevel, firstCount, dividend,
    };
  }

  /* ---------- 포트폴리오 ----------
   * state = { cash, pos: { [stockId]: { qty, cost } }, tx: [], startWeek, divWeek, div: [] }
   * qty는 소수점까지 씁니다(금액으로 사기). cost는 산 금액의 합입니다.
   * divWeek: AI 첫 답 배당을 어느 주 결과까지 받았는지. div: 받은 배당 [{ week, amount, items: [[종목, 수량, 1주당, 첫 답 횟수]] }]
   */
  function newPortfolio(cfg, startWeek) {
    return { cash: cfg.startCash, pos: {}, tx: [], startWeek, divWeek: startWeek };
  }

  /* ---------- AI 첫 답 배당 받기 ----------
   * 새 측정 결과를 처음 볼 때, 그 주에 사고팔기 전에 받습니다. 그래서 그때 가진 주식이 곧 그 전 주가 끝날 때 가진 주식입니다
   * (화면, 연습, 서버가 모두 이 순서를 지킵니다). 결과를 여러 주 건너뛰어도 그사이 가진 주식은 그대로라 같은 계산입니다.
   * 거래한 주까지는 이미 받은 것으로 봅니다(받은 뒤에 사고팔았으니). 그래서 divWeek가 없는 예전 기록은 마지막 거래 주
   * (없으면 시작 주)까지 받은 것이 되고, 지난 주의 배당을 지금 가진 주식으로 잘못 셈하는 일이 없습니다.
   * 주는 날짜 글자(YYYY-MM-DD, 글자 순서가 곧 날짜 순서)로 견줍니다. 지금 데이터에 없는 주(더 새 데이터를 받은 다른 탭·기기의
   * 기록, 오래되어 목록에서 빠진 주)가 있어도 두 번 주거나, divWeek를 뒤로 돌리거나, 배당이 멈추지 않습니다.
   */
  function settledWeek(state) {
    let s = typeof state.startWeek === 'string' ? state.startWeek : '';
    if (typeof state.divWeek === 'string' && state.divWeek > s) s = state.divWeek;
    for (const t of state.tx || []) if (t && typeof t.week === 'string' && t.week > s) s = t.week;
    return s;
  }
  // pos를 w-1주가 끝날 때 가진 주식으로 보고, w주 결과의 배당: { amount(원), items }
  function dividendOf(m, pos, w) {
    const items = [];
    let sum = 0;
    for (const id of Object.keys(pos).sort()) {
      const qty = pos[id] && pos[id].qty;
      const s = m.stockById.get(id);
      if (!s || !(qty > 1e-9)) continue;
      const per = m.dividend(s, w);
      if (!(per > 0)) continue;
      items.push([id, qty, per, m.firstCount(s, w)]);
      sum += qty * per;
    }
    return { amount: Math.round(sum), items };
  }
  // toW주 결과까지 배당을 받은 상태. 결과: { state, paid: [이번에 받은 기록] } (받을 것도 맞출 것도 없으면 state는 그대로)
  function payDividends(m, state, toW) {
    const done = settledWeek(state);
    const top = m.weeks[toW];
    if (!done || !top) return { state, paid: [] };
    const divWeek = top > done ? top : done; // 뒤로 돌아가지 않음
    let from = m.weeks.findIndex((wk) => wk > done); // 아직 받지 않은 첫 주
    if (from < 0) from = m.weeks.length;
    if (from > toW && state.divWeek === divWeek) return { state, paid: [] };
    const next = clone(state);
    const paid = [];
    for (let w = Math.max(from, 1); w <= toW; w++) {
      const r = dividendOf(m, next.pos, w);
      if (r.amount <= 0) continue;
      const rec = { week: m.weeks[w], amount: r.amount, items: r.items };
      next.cash += r.amount;
      next.div = (next.div || []).concat([rec]);
      paid.push(rec);
    }
    next.divWeek = divWeek;
    return { state: next, paid };
  }
  // 받은 배당 합계 (fromW주 < 주 ≤ toW주, 없는 쪽은 끝까지). 주는 날짜 글자로 견줍니다
  function dividendSum(m, state, fromW, toW) {
    const lo = fromW == null ? null : m.weeks[fromW], hi = toW == null ? null : m.weeks[toW];
    let sum = 0;
    for (const d of state.div || []) {
      if ((lo == null || d.week > lo) && (hi == null || d.week <= hi)) sum += d.amount;
    }
    return sum;
  }

  function positionValue(m, state, id, w) {
    const p = state.pos[id];
    if (!p) return 0;
    const s = m.stockById.get(id);
    const pr = s ? m.price(s, w) : null;
    return pr ? p.qty * pr : 0;
  }

  function totalValue(m, state, w) {
    let v = state.cash;
    for (const id of Object.keys(state.pos)) v += positionValue(m, state, id, w);
    return v;
  }

  /* ---------- 평일 실시간 값 (참가자 거래로 움직이는 값) ----------
   * x = 기준가(그 주 시세) B에서 벗어난 비율. 지금 1주 값은 B × (1 + x)입니다.
   * 사는 동안 값이 오르고 파는 동안 내려서, 그 길을 따라 평균 가격으로 체결합니다. 깊이(depth)가 1억 원이면
   * 100만 원어치에 약 1% 움직입니다. 기준가에서 위아래 cap까지만 움직이고, 넘는 몫은 한도 가격으로 체결합니다.
   * 거래가 없으면 half(ms)마다 기준가와의 차이가 절반으로 줄어듭니다. 줄어드는 것은 마지막 거래 뒤 1분(step)마다 한 번씩이라,
   * 그 사이에는 값이 그대로입니다(사기 창에 보인 금액과 체결 금액이 원 단위까지 같게).
   * 사서 바로 팔면 같은 길로 내려와 수수료만 빠집니다. 혼자 사고팔아 돈을 벌 수 없습니다.
   * 화면(js/live.js, app.js)과 서버(server/core.mjs)가 이 계산을 같이 씁니다.
   */
  function liveRules(cfg) {
    const L = (cfg && cfg.live) || {};
    return { cap: L.cap != null ? L.cap : 0.1, depth: L.depth || 1e8, half: (L.halfLifeMin || 180) * 60000, step: (L.stepSec || 60) * 1000 };
  }

  // 거래가 없는 동안 기준가 쪽으로 돌아감: 마지막 거래 뒤 1분(step)이 지날 때마다 한 번씩
  function decay(x, dt, R) {
    if (!x || !(dt > 0)) return x || 0;
    const step = R.step || 60000;
    const k = Math.floor(dt / step);
    if (!k) return x;
    const v = x * Math.pow(0.5, (k * step) / R.half);
    return Math.abs(v) < 1e-7 ? 0 : v;
  }

  // 살 때: 금액(수수료 빼고) → 받는 수량과 움직인 뒤 x. 위 한도를 넘는 몫은 한도 가격에 삽니다.
  function buyMove(B, x0, amount, R) {
    const L = R.depth;
    const a1 = Math.min(amount, L * Math.max(0, R.cap - x0));
    const x1 = x0 + a1 / L;
    let qty = (L / B) * Math.log((1 + x1) / (1 + x0));
    if (amount > a1) qty += (amount - a1) / (B * (1 + x1));
    return { qty, x1 };
  }

  // 살 때: 수량 → 드는 돈(수수료 빼기 전)과 움직인 뒤 x. buyMove의 거꾸로입니다(1주 단위로 살 때).
  function buyCost(B, x0, qty, R) {
    const L = R.depth;
    const room = Math.max(0, R.cap - x0);
    const qFull = room > 0 ? (L / B) * Math.log((1 + R.cap) / (1 + x0)) : 0;
    if (qty <= qFull) {
      const x1 = (1 + x0) * Math.exp((qty * B) / L) - 1;
      return { amount: L * (x1 - x0), x1 };
    }
    const xTop = x0 + room;
    return { amount: L * room + (qty - qFull) * B * (1 + xTop), x1: xTop };
  }

  // 팔 때: 수량 → 받는 돈(수수료 빼기 전)과 움직인 뒤 x. 아래 한도를 넘는 몫은 한도 가격에 팝니다.
  function sellMove(B, x0, qty, R) {
    const L = R.depth;
    const floor = -R.cap;
    const qFull = x0 > floor ? (L / B) * Math.log((1 + x0) / (1 + floor)) : 0;
    if (qty <= qFull) {
      const x1 = (1 + x0) * Math.exp((-qty * B) / L) - 1;
      return { gross: L * (x0 - x1), x1 };
    }
    return { gross: L * Math.max(0, x0 - floor) + (qty - qFull) * B * (1 + floor), x1: floor };
  }

  // 팔 때: 받고 싶은 돈 → 팔아야 하는 수량
  function sellQty(B, x0, amount, R) {
    const L = R.depth;
    const floor = -R.cap;
    const aFull = L * Math.max(0, x0 - floor);
    if (amount <= aFull) return (L / B) * Math.log((1 + x0) / (1 + x0 - amount / L));
    const qFull = x0 > floor ? (L / B) * Math.log((1 + x0) / (1 + floor)) : 0;
    return qFull + (amount - aFull) / (B * (1 + floor));
  }

  /* ---------- 사고팔기 ----------
   * live = { x0, R }(지금 x와 위 규칙)를 주면 실시간 값으로 체결하고, 없으면 그 주 시세 그대로 체결합니다.
   * 사기 창의 미리 보기와 실제 체결이 같은 함수(quote)를 쓰므로, 같은 x에서는 보인 금액과 낸 돈이 같습니다.
   */

  // 걸어 둔 주문(아래 '걸어 두는 주문')에 묶인 것: { cash: 현금, qty: { 종목: 팔기 주문 수량 }, buy: { 종목: 지정가 사기 수량 } }
  // 묶인 현금·수량은 다른 주문이나 사고팔기에 쓰지 못합니다(증권사처럼). 지정가 사기는 그 종목의 비중 한도도 미리 잡아 둡니다.
  function orderCash(m, o) {
    if (o.side !== 'buy') return 0;
    const a = o.kind === 'limit' ? o.qty * o.px : o.amount;
    return a + Math.round(a * m.cfg.feeRate);
  }
  function held(m, state) {
    const h = { cash: 0, qty: {}, buy: {} };
    for (const o of state.orders || []) {
      if (o.side === 'buy') {
        h.cash += orderCash(m, o);
        if (o.kind === 'limit') h.buy[o.id] = (h.buy[o.id] || 0) + o.qty;
      } else h.qty[o.id] = (h.qty[o.id] || 0) + o.qty;
    }
    return h;
  }

  // 이 종목을 지금 최대 얼마까지 살 수 있는지: { amount: 원(수수료 빼기 전), qty: 주, cash, room }.
  // 현금(수수료까지 낼 수 있는 금액)과 종목당 최대 비중 중 작은 쪽. 비중은 기준가로 잽니다(순위와 같은 값).
  // 걸어 둔 주문에 묶인 현금과, 이 종목에 걸어 둔 지정가 사기 몫의 비중은 빼고 셉니다.
  function buyLimit(m, state, id, w, live) {
    const s = m.stockById.get(id);
    const B = s ? m.price(s, w) : null;
    const h = held(m, state);
    const free = state.cash - h.cash;
    let cash = Math.max(0, Math.floor(free / (1 + m.cfg.feeRate)));
    while (cash > 0 && cash + Math.round(cash * m.cfg.feeRate) > free + 1e-9) cash--; // 수수료를 반올림해도 현금을 넘지 않게
    const room = Math.max(0, m.cfg.maxWeight * totalValue(m, state, w) - positionValue(m, state, id, w) - (B && h.buy[id] ? h.buy[id] * B : 0));
    if (!B) return { amount: 0, qty: 0, cash, room };
    if (!live) {
      const amount = Math.floor(Math.min(cash, room));
      return { amount, qty: amount / B, cash, room };
    }
    const qRoom = room / B;
    const qCash = buyMove(B, live.x0, cash, live.R).qty;
    if (qCash <= qRoom) return { amount: cash, qty: qCash, cash, room };
    return { amount: Math.floor(buyCost(B, live.x0, qRoom, live.R).amount), qty: qRoom, cash, room };
  }

  function maxBuy(m, state, id, w, live) {
    return buyLimit(m, state, id, w, live).amount;
  }

  function clone(state) {
    return JSON.parse(JSON.stringify(state));
  }

  const fail = (reason) => ({ ok: false, reason });
  const weightMsg = (m) => '한 종목에는 총자산의 ' + Math.round(m.cfg.maxWeight * 100) + '%까지만 담을 수 있어요.';
  const HELD_CASH = '걸어 둔 주문에 묶인 현금을 빼면 현금이 모자라요.';
  const HELD_QTY = '걸어 둔 팔기 주문에 묶인 수량을 빼면 그만큼 팔 수 없어요.';
  const HELD_ALL = '이 종목은 모두 걸어 둔 팔기 주문에 묶여 있어요. 주문을 취소하면 팔 수 있어요.';

  // 주문 계산 (체결하지 않음). spec: { amount } 금액(원, 수수료 빼기 전) | { qty } 수량 | { all: true } 전부 팔기
  // 결과: { ok: true, side, qty, amount, fee, price, x1 } 또는 { ok: false, reason }
  //   amount: 산 금액·판 금액(수수료 빼기 전), price: 1주 평균 체결 가격, x1: 거래 뒤 x (실시간일 때)
  //   현금·한도·가진 수량을 넘는 주문은 ok: false와 이유에 더해, 그 주문의 금액·수량도 줍니다(사기 창이 얼마인지 보여 주게).
  function quote(m, state, id, side, spec, w, live) {
    spec = spec || {};
    const s = m.stockById.get(id);
    const over = (q, reason) => Object.assign(q, { ok: false, reason });
    if (side === 'buy') {
      if (!s) return fail('없는 종목이에요.');
      if (!m.isListed(s, w)) return fail('지금은 이 종목을 살 수 없어요. 이번 주 상장 종목이 아니에요.');
      const B = m.price(s, w);
      let qty;
      let amount;
      let x1 = null;
      if (spec.qty != null) {
        qty = spec.qty;
        if (!(qty > 0)) return fail('살 수량을 입력해 주세요.');
        if (live) {
          const r = buyCost(B, live.x0, qty, live.R);
          amount = Math.ceil(r.amount - 1e-6); // 원 단위로 올림 (그 수량을 다 받게)
          x1 = r.x1;
        } else amount = qty * B;
      } else {
        amount = Math.floor(spec.amount);
        if (!(amount > 0)) return fail('살 금액을 입력해 주세요.');
        if (live) ({ qty, x1 } = buyMove(B, live.x0, amount, live.R));
        else qty = amount / B;
      }
      const q = { ok: true, side, qty, amount, fee: Math.round(amount * m.cfg.feeRate), price: live ? amount / qty : B, x1 };
      const lim = buyLimit(m, state, id, w, live);
      const free = state.cash - held(m, state).cash;
      if (amount > lim.cash || amount + q.fee > free + 1e-9) {
        return over(q, free < state.cash && amount + q.fee <= state.cash + 1e-9 ? HELD_CASH : '현금이 모자라요.');
      }
      if (spec.qty != null ? qty * B > lim.room + 1e-6 : amount > lim.amount) return over(q, weightMsg(m));
      return q;
    }
    if (side !== 'sell') return fail('사기인지 팔기인지 알 수 없어요.');
    const p = state.pos[id];
    if (!s || !p) return fail('가지고 있지 않은 종목이에요.');
    const B = m.price(s, w);
    if (!B) return fail('이번 주 시세가 없어 팔 수 없어요.');
    // 판 금액은 원 단위로 반올림: 창에 보인 금액 = 기록 = 들어오는 현금 (원 아래 끝수가 현금에 남지 않게)
    const out = (qty) => {
      const r = live ? sellMove(B, live.x0, qty, live.R) : { gross: qty * B, x1: null };
      const amount = Math.round(r.gross);
      return { ok: true, side, qty, amount, fee: Math.round(amount * m.cfg.feeRate), price: live ? r.gross / qty : B, x1: r.x1 };
    };
    // 걸어 둔 팔기 주문에 묶인 수량은 빼고 팝니다 ('전부'도 묶이지 않은 만큼)
    const hq = held(m, state).qty[id] || 0;
    const avail = hq ? Math.max(0, p.qty - hq) : p.qty;
    if (hq && !(avail > 1e-9)) return fail(HELD_ALL);
    let qty;
    if (spec.all) qty = avail;
    else if (spec.qty != null) {
      if (!(spec.qty > 0)) return fail('팔 수량을 입력해 주세요.');
      if (spec.qty > avail + 1e-9) return over(out(spec.qty), hq ? HELD_QTY : '가진 수량보다 많이 팔 수 없어요.');
      qty = spec.qty >= avail - 1e-9 ? avail : spec.qty;
    } else {
      const have = out(avail).amount;
      if (spec.amount == null || spec.amount >= have - 1) qty = avail;
      else {
        const a = Math.floor(spec.amount);
        if (!(a > 0)) return fail('팔 금액을 입력해 주세요.');
        qty = Math.min(avail, live ? sellQty(B, live.x0, a, live.R) : a / B);
      }
    }
    return out(qty);
  }

  // 계산한 주문을 상태에 반영. 결과: { ok: true, state, fill, x1 }
  function apply(state, id, q, w, now) {
    const next = clone(state);
    let fill;
    if (q.side === 'buy') {
      const p = next.pos[id] || { qty: 0, cost: 0 };
      p.qty += q.qty;
      p.cost += q.amount;
      next.pos[id] = p;
      next.cash -= q.amount + q.fee;
      fill = { w, id, side: 'buy', amount: q.amount, qty: q.qty, price: q.price, fee: q.fee, at: now || null };
    } else {
      const np = next.pos[id];
      const costPart = np.cost * (q.qty / np.qty);
      np.qty -= q.qty;
      np.cost -= costPart;
      if (np.qty < 1e-9) delete next.pos[id];
      next.cash += q.amount - q.fee;
      fill = { w, id, side: 'sell', amount: q.amount, qty: q.qty, price: q.price, fee: q.fee, at: now || null };
    }
    next.tx.push(fill);
    return { ok: true, state: next, fill, x1: q.x1 };
  }

  // 결과: { ok: true, state, fill, x1 } 또는 { ok: false, reason }. opts: { qty: 수량으로 살 때, live }
  function buy(m, state, id, amount, w, now, opts) {
    const o = opts || {};
    const q = quote(m, state, id, 'buy', o.qty != null ? { qty: o.qty } : { amount }, w, o.live);
    return q.ok ? apply(state, id, q, w, now) : q;
  }

  // amount가 null이면 전부 팝니다. opts: { qty: 수량으로 팔 때, live }
  function sell(m, state, id, amount, w, now, opts) {
    const o = opts || {};
    const q = quote(m, state, id, 'sell', o.qty != null ? { qty: o.qty } : amount == null ? { all: true } : { amount }, w, o.live);
    return q.ok ? apply(state, id, q, w, now) : q;
  }

  /* ---------- 시간 ---------- */

  // 한국 시간 요일 (0 = 일요일)
  function kstWeekday(date) {
    return new Date(date.getTime() + 9 * 3600 * 1000).getUTCDay();
  }

  function isClosed(cfg, date) {
    return kstWeekday(date) === cfg.closedWeekday;
  }

  // 지금쯤 나와 있어야 할 가장 최근 측정 주(일요일, YYYY-MM-DD, 한국 시간).
  // 일요일 당일에 측정한 결과는 다음 날 나오므로, 일요일에는 한 주 전을 돌려줍니다.
  function expectedWeek(cfg, date) {
    const dow = kstWeekday(date);
    const back = dow === cfg.closedWeekday ? 7 : (dow - cfg.closedWeekday + 7) % 7;
    return new Date(date.getTime() + 9 * 3600 * 1000 - back * 86400000).toISOString().slice(0, 10);
  }

  /* ---------- 걸어 두는 주문: 지정가, 예약 ----------
   * order = { oid, kind, side, id, qty | amount, px, week, at, until }
   *   지정가(kind 'limit'): 1주 평균 가격이 px 이하(사기)·이상(팔기)이 되면 qty주를 한 번에 체결합니다(나눠서 체결하지 않음).
   *     이번 주 장이 끝나면(until: 다음 휴장일 0시) 저절로 끝납니다. 장이 열렸을 때만 걸 수 있어요.
   *   예약(kind 'next'): 다음 측정 결과가 나온 뒤 첫 장에 그때 값으로 체결합니다. 사기는 금액(amount), 팔기는 수량(qty). 휴장일에도 걸 수 있어요.
   * 걸어 둔 동안 필요한 현금·수량은 묶어 둡니다(위 held). 체결은 사고팔기와 같은 계산(quote, apply)이라 값도 수수료도 같습니다.
   * 끝난 주문(체결, 취소, 만료, 못 함)은 orderLog에 최근 것만 남깁니다. 서버(server/core.mjs)와 화면이 이 함수들을 같이 씁니다.
   */
  const MAX_ORDERS = 20; // 한 사람이 걸어 둘 수 있는 주문 수
  const ORDER_LOG = 30;  // 끝난 주문을 남겨 두는 수
  const wonText = (v) => Math.round(v).toLocaleString('ko-KR') + '원';

  // 이번 주 장이 끝나는 때(ms): 다음 휴장일(일요일) 0시, 한국 시간
  function marketEnd(cfg, t) {
    const day = Math.floor((t + 9 * 3600 * 1000) / 86400000);
    const dow = (day + 4) % 7; // 1970-01-01은 목요일
    const add = (cfg.closedWeekday - dow + 7) % 7 || 7;
    return (day + add) * 86400000 - 9 * 3600 * 1000;
  }

  // 지정가로 정할 수 있는 1주 가격: 이번 주 값이 움직일 수 있는 범위(기준가 위아래 한도)
  function limitRange(m, s, w) {
    const B = s ? m.price(s, w) : null;
    if (!B) return null;
    const R = liveRules(m.cfg);
    return { lo: Math.ceil(B * (1 - R.cap)), hi: Math.floor(B * (1 + R.cap)), B };
  }

  // 걸 수 있는 주문인지 보고 저장할 모양으로 만듭니다. req: { kind, side, id, qty, amount, all, px, oid }
  // w: 지금 측정 주 번호, now: ms, wk: 지금 측정 주(문자열). 결과: { ok: true, order } 또는 { ok: false, reason }
  function makeOrder(m, state, req, w, now, wk) {
    const kind = req.kind;
    const side = req.side;
    if (kind !== 'limit' && kind !== 'next') return fail('주문 종류를 알 수 없어요.');
    if (side !== 'buy' && side !== 'sell') return fail('사기인지 팔기인지 알 수 없어요.');
    const s = m.stockById.get(req.id);
    if (!s) return fail('없는 종목이에요.');
    if ((state.orders || []).length >= MAX_ORDERS) return fail(`주문은 ${MAX_ORDERS}개까지 걸어 둘 수 있어요. 걸어 둔 주문을 취소하고 다시 걸어 주세요.`);
    const h = held(m, state);
    // 건 순서: 같은 사람이 같은 1/1000초에 여러 개를 걸어도 먼저 건 것이 먼저 체결되게 시각을 하나씩 늘림
    const last = (state.orders || []).reduce((a, x) => Math.max(a, x.at || 0), 0);
    const o = { oid: req.oid, kind, side, id: req.id, week: wk, at: Math.max(now, last + 1) };
    if (side === 'sell') {
      const p = state.pos[req.id];
      if (!p) return fail('가지고 있지 않은 종목이에요.');
      const avail = p.qty - (h.qty[req.id] || 0);
      if (!(avail > 1e-9)) return fail(HELD_ALL);
      if (req.all) o.qty = avail;
      else {
        if (!(Number.isInteger(req.qty) && req.qty > 0)) return fail('팔 수량을 입력해 주세요.');
        if (req.qty > avail + 1e-9) return fail(h.qty[req.id] ? HELD_QTY : '가진 수량보다 많이 팔 수 없어요.');
        o.qty = req.qty;
      }
    } else if (kind === 'limit') {
      if (!m.isListed(s, w)) return fail('지금은 이 종목을 살 수 없어요. 이번 주 상장 종목이 아니에요.');
      if (!(Number.isInteger(req.qty) && req.qty > 0)) return fail('살 수량을 입력해 주세요.');
      o.qty = req.qty;
    } else {
      const a = Math.floor(req.amount);
      if (!(a > 0)) return fail('살 금액을 입력해 주세요.');
      o.amount = a;
    }
    if (kind === 'limit') {
      const r = limitRange(m, s, w);
      if (!r) return fail('이번 주 시세가 없어요.');
      const px = req.px;
      if (!(Number.isInteger(px) && px > 0)) return fail('1주 가격을 입력해 주세요.');
      // 이번 주에 닿을 수 없는 가격은 받지 않습니다 (영영 체결되지 않거나, 묶어 둘 현금만 커짐)
      if (side === 'buy' && px < r.lo) return fail(`이번 주에는 1주 값이 ${wonText(r.lo)} 아래로 내려가지 않아요. ${wonText(r.lo)} 이상으로 정해 주세요.`);
      if (side === 'buy' && px > r.hi) return fail(`이번 주에는 1주 값이 ${wonText(r.hi)}보다 오르지 않아요. ${wonText(r.hi)} 이하로 정해 주세요.`);
      if (side === 'sell' && px > r.hi) return fail(`이번 주에는 1주 값이 ${wonText(r.hi)}보다 오르지 않아요. ${wonText(r.hi)} 이하로 정해 주세요.`);
      if (side === 'sell' && px < r.lo) return fail(`이번 주에는 1주 값이 ${wonText(r.lo)} 아래로 내려가지 않아요. ${wonText(r.lo)} 이상으로 정해 주세요.`);
      o.px = px;
      o.until = marketEnd(m.cfg, now);
    }
    if (side === 'buy') {
      const free = state.cash - h.cash;
      if (orderCash(m, o) > free + 1e-9) return fail(h.cash > 0 ? HELD_CASH : '현금이 모자라요.');
      // 한 종목 비중: 가진 것과 이 종목에 걸어 둔 지정가 사기를 모두 체결했을 때 기준 (예약은 다음 주 값으로 체결할 때 봄)
      if (kind === 'limit' && o.qty * m.price(s, w) > buyLimit(m, state, o.id, w).room + 1e-6) return fail(weightMsg(m));
    }
    return { ok: true, order: o };
  }

  // 지금 x에서 이 지정가 주문이 체결될 값인지 (참가자 기록 없이 주문만으로 빨리 봄). 체결할 때는 fillOrder가 기록까지 다시 봅니다.
  function orderReady(m, o, w, live) {
    if (o.kind !== 'limit') return true;
    const s = m.stockById.get(o.id);
    const B = s ? m.price(s, w) : null;
    if (!B || !(o.qty > 0)) return false;
    if (o.side === 'buy') {
      const amount = live ? Math.ceil(buyCost(B, live.x0, o.qty, live.R).amount - 1e-6) : o.qty * B;
      return amount / o.qty <= o.px + 1e-9;
    }
    const gross = live ? sellMove(B, live.x0, o.qty, live.R).gross : o.qty * B;
    return gross / o.qty >= o.px - 1e-9;
  }

  // 주문을 지금 체결합니다. 결과: { ok: true, state, fill, x1 }
  //   또는 { ok: false, wait: true } 아직 그 값이 아님 | { ok: false, reason } 현금·한도 등으로 체결할 수 없음 | { ok: false, gone: true } 없는 주문
  function fillOrder(m, state, oid, w, now, live, wk) {
    const list = state.orders || [];
    const o = list.find((x) => x.oid === oid);
    if (!o) return { ok: false, gone: true };
    const rest = Object.assign({}, state, { orders: list.filter((x) => x !== o) }); // 이 주문에 묶어 둔 것은 풀고 계산
    const q = quote(m, rest, o.id, o.side, o.amount != null ? { amount: o.amount } : { qty: o.qty }, w, live);
    if (!q.ok) return { ok: false, reason: q.reason };
    if (o.kind === 'limit' && (o.side === 'buy' ? q.price > o.px + 1e-9 : q.price < o.px - 1e-9)) return { ok: false, wait: true };
    const r = apply(rest, o.id, q, w, now);
    r.fill.oid = o.oid;
    r.fill.kind = o.kind;
    if (wk) { r.fill.week = wk; delete r.fill.w; }
    const log = Object.assign({}, o, { end: 'filled', endAt: now, price: q.price, amount: q.amount, filled: q.qty, fee: q.fee });
    r.state.orderLog = (rest.orderLog || []).concat([log]).slice(-ORDER_LOG);
    return r;
  }

  // 주문을 끝냄: end 'cancelled' 취소 | 'expired' 이번 주 장이 끝남 | 'failed' 체결할 수 없었음(reason). 없는 주문이면 null
  function closeOrder(state, oid, end, now, reason) {
    const list = state.orders || [];
    const o = list.find((x) => x.oid === oid);
    if (!o) return null;
    const log = Object.assign({}, o, { end, endAt: now });
    if (reason) log.reason = reason;
    return Object.assign({}, state, { orders: list.filter((x) => x !== o), orderLog: (state.orderLog || []).concat([log]).slice(-ORDER_LOG) });
  }

  // 지정가: 이번 주 장이 끝났거나 새 주가 됨. 예약: 새 결과가 나와 체결할 차례
  const orderExpired = (o, wk, now) => o.kind === 'limit' && (o.week !== wk || !(now < o.until));
  const orderDue = (o, wk) => o.kind === 'next' && o.week < wk;

  // 먼저 체결할 주문: 예약은 먼저 건 것부터. 지정가는 사기는 높은 가격, 팔기는 낮은 가격이 먼저(같으면 먼저 건 것),
  // 사기와 팔기가 함께 체결될 수 있으면 먼저 건 쪽부터. list는 지금 체결될 수 있는 주문만.
  function pickOrder(list) {
    let n = null, b = null, s = null;
    const first = (a, c) => a.at < c.at || (a.at === c.at && a.oid < c.oid);
    for (const o of list) {
      if (o.kind === 'next') { if (!n || first(o, n)) n = o; continue; }
      if (o.side === 'buy') { if (!b || o.px > b.px || (o.px === b.px && first(o, b))) b = o; }
      else if (!s || o.px < s.px || (o.px === s.px && first(o, s))) s = o;
    }
    if (n) return n;
    if (b && s) return first(s, b) ? s : b;
    return b || s;
  }

  // 한 사람의 주문을 지금 값으로 처리합니다 (서버가 없을 때 화면이 씀. 서버는 종목마다 여러 사람의 주문을 같은 규칙으로 처리).
  // open: 장이 열렸는지, liveOf(id) → { x0, R } | null(그 주 시세로). 체결하면 그 종목 값이 움직인 채로 다음 주문을 봅니다.
  // 결과: { state, events: [{ type: 'filled' | 'expired' | 'failed', order, fill, x1, reason }] }
  function runOrders(m, state, w, now, wk, open, liveOf) {
    let st = state;
    const events = [];
    for (const o of state.orders || []) {
      if (orderExpired(o, wk, now)) { st = closeOrder(st, o.oid, 'expired', now); events.push({ type: 'expired', order: o }); }
    }
    if (!open) return { state: st, events };
    const xs = {};
    const lv = (id) => {
      const L = liveOf ? liveOf(id) : null;
      return L && xs[id] != null ? Object.assign({}, L, { x0: xs[id] }) : L;
    };
    const skip = new Set();
    for (let i = 0; i < 2 * MAX_ORDERS; i++) {
      const ready = (st.orders || []).filter((o) => !skip.has(o.oid) && (o.kind === 'next' ? orderDue(o, wk) : orderReady(m, o, w, lv(o.id))));
      const o = pickOrder(ready);
      if (!o) break;
      const r = fillOrder(m, st, o.oid, w, now, lv(o.id), wk);
      if (r.ok) {
        st = r.state;
        if (r.x1 != null) xs[o.id] = r.x1;
        events.push({ type: 'filled', order: o, fill: r.fill, x1: r.x1 });
      } else if (r.wait) skip.add(o.oid);
      else {
        st = closeOrder(st, o.oid, 'failed', now, r.reason);
        events.push({ type: 'failed', order: o, reason: r.reason });
      }
    }
    return { state: st, events };
  }

  const orders = {
    MAX: MAX_ORDERS, LOG: ORDER_LOG, held, cash: orderCash, end: marketEnd, range: limitRange,
    make: makeOrder, ready: orderReady, fill: fillOrder, close: closeOrder, expired: orderExpired, due: orderDue, pick: pickOrder, run: runOrders,
  };

  const curve = { rules: liveRules, decay, buyMove, buyCost, sellMove, sellQty };
  return { createMarket, rules, preKey, countFirsts, newPortfolio, positionValue, totalValue, payDividends, dividendOf, dividendSum, maxBuy, buyLimit, quote, buy, sell, kstWeekday, isClosed, expectedWeek, curve, orders };
});
