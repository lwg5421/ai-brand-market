/*
 * 게임 계산 엔진. 화면(app.js)과 밸런스 시뮬레이터(tools/simulate.js)가 같은 코드를 씁니다.
 * 상태를 바꾸지 않는 순수 함수만 둡니다. 저장은 app.js가 합니다.
 *
 * 시세 = 기준가 × (업종 안 AI 점유율 + 바닥값, 흐름 반영)^민감도
 *   점유율 = 이 브랜드의 GenRank 점수 ÷ 그 주 업종 상위 50개 점수 합
 *   GenRank 점수는 같은 카테고리·같은 주 안에서만 비교할 수 있어서, 주마다 점유율로 바꿔 씁니다.
 *   민감도 = 업종마다 따로 (cfg.gammaByCat, data/balance.js). 업종마다 한 주 움직임 폭이 비슷해지게 맞춘 값이고,
 *   없으면 cfg.gamma를 씁니다.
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

  function createMarket(data, cfg) {
    const weeks = data.weeks;
    const last = weeks.length - 1;
    const catByKey = new Map(data.categories.map((c) => [c.key, c]));
    const stockById = new Map(data.stocks.map((s) => [s.id, s]));
    const stocksByCat = new Map();
    for (const s of data.stocks) {
      if (!stocksByCat.has(s.cat)) stocksByCat.set(s.cat, []);
      stocksByCat.get(s.cat).push(s);
    }
    const priceCache = new Map();

    // 업종 민감도: 순위가 잘 안 바뀌는 업종은 크게, 자주 바뀌는 업종은 작게 해서 업종마다 움직임 폭을 맞춥니다.
    function gammaOf(catKey) {
      const g = cfg.gammaByCat && cfg.gammaByCat[catKey];
      return typeof g === 'number' && g > 0 ? g : cfg.gamma;
    }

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
    function roundTick(p) {
      // below가 null이면 끝없음(Infinity): JSON으로 옮기면 Infinity가 null이 되므로 같은 뜻으로 읽습니다.
      const t = (cfg.ticks || [[Infinity, cfg.tick || 10]]).find(([below]) => below == null || p < below);
      const unit = t ? t[1] : 1;
      return Math.round(p / unit) * unit;
    }

    function price(stock, w) {
      const key = stock.id + '@' + w;
      if (priceCache.has(key)) return priceCache.get(key);
      const sh = fairShare(stock, w);
      let p = null;
      if (sh != null) {
        p = roundTick(cfg.basePrice * Math.pow(sh, gammaOf(stock.cat)));
        p = Math.max(cfg.minPrice, p);
      }
      priceCache.set(key, p);
      return p;
    }

    function change(stock, w) {
      if (w <= 0) return null;
      const a = price(stock, w - 1);
      const b = price(stock, w);
      if (a == null || b == null) return null;
      return b / a - 1;
    }

    function isOpen(catKey, w) {
      const c = catByKey.get(catKey);
      if (!c) return false;
      if (c.kind !== 'theme') return true;
      const open = data.themes[weeks[w]] || [];
      return open.includes(catKey);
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

    // AI 지수: 지난주 상장 종목을 똑같은 금액씩 샀을 때의 주간 수익률을 이어 붙인 값 (시작 1,000)
    function indexReturn(w) {
      if (w <= 0) return null;
      const prev = listed(w - 1);
      const rs = prev.map((s) => {
        const a = price(s, w - 1);
        const b = price(s, w);
        return a && b ? b / a - 1 : 0;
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
      share, priceShare, weeklyRate, rate4, hasWeekly, model: MODEL, logStep, expectedDrift, fairShare, gammaOf, windowOf, price, roundTick, change, isOpen, isListed, listed, ranking, openCategories,
      indexReturn, indexLevel,
    };
  }

  /* ---------- 포트폴리오 ----------
   * state = { cash, pos: { [stockId]: { qty, cost } }, tx: [], startWeek }
   * qty는 소수점까지 씁니다(금액으로 사기). cost는 산 금액의 합입니다.
   */
  function newPortfolio(cfg, startWeek) {
    return { cash: cfg.startCash, pos: {}, tx: [], startWeek };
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

  // 이 종목을 지금 최대 얼마까지 살 수 있는지 (현금, 종목당 최대 비중 중 작은 값)
  function maxBuy(m, state, id, w) {
    const total = totalValue(m, state, w);
    const room = m.cfg.maxWeight * total - positionValue(m, state, id, w);
    return Math.max(0, Math.floor(Math.min(state.cash / (1 + m.cfg.feeRate), room)));
  }

  function clone(state) {
    return JSON.parse(JSON.stringify(state));
  }

  // 결과: { ok: true, state, fill } 또는 { ok: false, reason }
  function buy(m, state, id, amount, w, now) {
    const s = m.stockById.get(id);
    if (!s) return { ok: false, reason: '없는 종목이에요.' };
    if (!m.isListed(s, w)) return { ok: false, reason: '지금은 이 종목을 살 수 없어요. 이번 주 상장 종목이 아니에요.' };
    amount = Math.floor(amount);
    if (!(amount > 0)) return { ok: false, reason: '살 금액을 입력해 주세요.' };
    const limit = maxBuy(m, state, id, w);
    if (amount > limit) {
      return amount > state.cash
        ? { ok: false, reason: '현금이 모자라요.' }
        : { ok: false, reason: '한 종목에는 총자산의 ' + Math.round(m.cfg.maxWeight * 100) + '%까지만 담을 수 있어요.' };
    }
    const pr = m.price(s, w);
    const fee = Math.round(amount * m.cfg.feeRate);
    const qty = amount / pr;
    const next = clone(state);
    const p = next.pos[id] || { qty: 0, cost: 0 };
    p.qty += qty;
    p.cost += amount;
    next.pos[id] = p;
    next.cash -= amount + fee;
    const fill = { w, id, side: 'buy', amount, qty, price: pr, fee, at: now || null };
    next.tx.push(fill);
    return { ok: true, state: next, fill };
  }

  // amount가 null이면 전부 팝니다.
  function sell(m, state, id, amount, w, now) {
    const s = m.stockById.get(id);
    const p = state.pos[id];
    if (!s || !p) return { ok: false, reason: '가지고 있지 않은 종목이에요.' };
    const pr = m.price(s, w);
    if (!pr) return { ok: false, reason: '이번 주 시세가 없어 팔 수 없어요.' };
    const have = p.qty * pr;
    let qty;
    if (amount == null || amount >= have - 1) qty = p.qty;
    else {
      amount = Math.floor(amount);
      if (!(amount > 0)) return { ok: false, reason: '팔 금액을 입력해 주세요.' };
      qty = amount / pr;
    }
    const gross = qty * pr;
    const fee = Math.round(gross * m.cfg.feeRate);
    const next = clone(state);
    const np = next.pos[id];
    const costPart = np.cost * (qty / np.qty);
    np.qty -= qty;
    np.cost -= costPart;
    if (np.qty < 1e-9) delete next.pos[id];
    next.cash += gross - fee;
    const fill = { w, id, side: 'sell', amount: Math.round(gross), qty, price: pr, fee, at: now || null };
    next.tx.push(fill);
    return { ok: true, state: next, fill };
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

  return { createMarket, newPortfolio, positionValue, totalValue, maxBuy, buy, sell, kstWeekday, isClosed, expectedWeek };
});
