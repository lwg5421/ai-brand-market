/*
 * 게임 계산 엔진. 화면(app.js)과 밸런스 시뮬레이터(tools/simulate.js)가 같은 코드를 씁니다.
 * 상태를 바꾸지 않는 순수 함수만 둡니다. 저장은 app.js가 합니다.
 *
 * 시세 = 기준가 × (업종 안 AI 점유율 + 바닥값, 흐름 반영)^민감도
 *   점유율 = 이 브랜드의 GenRank 점수 ÷ 그 주 업종 상위 50개 점수 합
 *   GenRank 점수는 같은 카테고리·같은 주 안에서만 비교할 수 있어서, 주마다 점유율로 바꿔 씁니다.
 *   민감도 = 업종마다 따로 (cfg.gammaByCat, data/balance.js). 업종마다 한 주 움직임 폭이 비슷해지게 맞춘 값이고,
 *   없으면 cfg.gamma를 씁니다.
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

    // 시세 점유율의 주간 변화(로그)
    function logStep(stock, w) {
      if (w <= 0) return 0;
      const a = priceShare(stock, w - 1);
      const b = priceShare(stock, w);
      return a && b ? Math.log(b / a) : 0;
    }

    // 흐름 반영: GenRank 순위는 최근 4주를 합쳐 계산해서, 오르기 시작한 브랜드는 몇 주 더 오릅니다.
    // 누구나 볼 수 있는 이 흐름은 시세에 미리 넣습니다. 그래야 "오른 종목 사기"가 정답이 되지 않습니다.
    // 지난 변화들(cfg.trend = AR 계수)로 앞으로 몇 주의 변화를 예상해 더합니다.
    function expectedDrift(stock, w) {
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
      return Math.max(-cfg.trendCap, Math.min(cfg.trendCap, drift));
    }

    // 게임 안의 기준 점유율 = 이번 주 점유율 × e^(예상 흐름)
    function fairShare(stock, w) {
      const sh = priceShare(stock, w);
      if (sh == null) return null;
      return sh * Math.exp(expectedDrift(stock, w));
    }

    // 호가 단위: 한국거래소처럼 값이 클수록 단위가 큽니다 (cfg.ticks = [[이 값 미만이면, 단위], ...]).
    // 고정 10원 단위면 2,000원짜리 종목은 반올림만으로 0.5%가 움직이지만, 이 방식은 0.25% 안쪽입니다.
    function roundTick(p) {
      const t = (cfg.ticks || [[Infinity, cfg.tick || 10]]).find(([below]) => p < below);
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
      share, priceShare, logStep, expectedDrift, fairShare, gammaOf, price, change, isOpen, isListed, listed, ranking, openCategories,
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
