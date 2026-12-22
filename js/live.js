/*
 * 평일 실시간 시세
 * - 기준가: GenRank 주간 데이터로 정한 이번 주 시세 (engine.js price). 순위와 수익률은 이 값으로만 계산합니다.
 * - 평일에는 참가자가 사고팔 때마다 값이 움직입니다. 100만 원어치를 사면 약 1% 오릅니다(깊이 1억 원).
 * - 기준가에서 위아래 10%를 넘지 않고, 거래가 없으면 3시간마다 기준가와의 차이가 절반으로 줄어듭니다.
 * - 사서 바로 팔면 수수료를 빼고 정확히 제자리입니다(오른 길로 그대로 내려오며 팔림). 혼자 사고팔아 돈을 벌 수 없습니다.
 *
 * 이 파일: 계산(서버와 화면이 같이 씀), 화면 쪽 저장소(받은 값 보관과 알림), 미리보기(이 컴퓨터에서만 가짜 거래 흘리기)
 * 값 x = 기준가에서 벗어난 비율 (0.012 = 기준가보다 1.2% 높음)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LIVE = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function rules(cfg) {
    const L = (cfg && cfg.live) || {};
    return { cap: L.cap != null ? L.cap : 0.1, depth: L.depth || 1e8, half: (L.halfLifeMin || 180) * 60000 };
  }

  // 거래가 없는 동안 기준가 쪽으로 돌아감
  function decay(x, dt, R) {
    if (!x || !(dt > 0)) return x || 0;
    const v = x * Math.pow(0.5, dt / R.half);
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

  /* ---------- 화면 쪽 저장소 ---------- */

  // opts: { M, CFG, now: () => ms }
  function createStore(opts) {
    const { M, CFG } = opts;
    const now = opts.now || (() => Date.now());
    const R = rules(CFG);
    const LAST = M.last;
    const cur = new Map();   // id → { x, t, n }
    const hist = new Map();  // id → [[t, x], ...] 이번 주 거래 뒤 값
    const subs = new Set();
    let status = 'off';      // off: 실시간 없음, connecting, live, closed(휴장: 값은 보이지만 움직이지 않음)
    let source = null;       // 'preview' | 'server'
    let lastTrade = null;    // { id, side, t }

    const emit = (e) => { for (const f of subs) { try { f(e); } catch (err) { console.error(err); } } };
    const xOf = (id, at) => { const e = cur.get(id); return e ? decay(e.x, (at || now()) - e.t, R) : 0; };

    const api = {
      R,
      get status() { return status; },
      get source() { return source; },
      get lastTrade() { return lastTrade; },
      on(fn) { subs.add(fn); return () => subs.delete(fn); },
      setStatus(s, src) { status = s; if (src) source = src; emit({ type: 'status', status: s }); },
      // 화면에 실시간 값을 쓰는지
      active() { return status !== 'off'; },
      // 값 넣기 (서버나 미리보기에서). side가 있으면 방금 거래
      put(id, x, t, n, side) {
        cur.set(id, { x, t, n: n || 0 });
        if (!hist.has(id)) hist.set(id, []);
        const h = hist.get(id);
        if (h.length && t - h[h.length - 1][0] < 60000) h[h.length - 1] = [t, x, (h[h.length - 1][2] || 1) + 1]; // 1분에 한 점 (거래 수는 더함)
        else h.push([t, x, 1]);
        if (side) lastTrade = { id, side, t };
        emit({ type: 'tick', id, side: side || null });
      },
      setHistory(id, events) { hist.set(id, events.slice()); },
      clear() { cur.clear(); hist.clear(); lastTrade = null; },
      x: xOf,
      people(id) { const e = cur.get(id); return e ? e.n : 0; },
      base(s) { return M.price(s, LAST); },
      // 지금 값 (호가 단위로 맞춤). 실시간이 없으면 기준가
      price(s, at) {
        const B = M.price(s, LAST);
        if (B == null || status === 'off') return B;
        const x = xOf(s.id, at);
        return x ? Math.max(CFG.minPrice, M.roundTick(B * (1 + x))) : B;
      },
      // 지난주보다 (실시간 값 기준)
      change(s) {
        const p0 = LAST > 0 ? M.price(s, LAST - 1) : null;
        const p = api.price(s);
        return p0 && p ? p / p0 - 1 : null;
      },
      // 기준가보다
      dev(s) {
        const B = M.price(s, LAST);
        const p = api.price(s);
        return B && p ? p / B - 1 : 0;
      },
      // 지금 기준가에서 많이 벗어난 종목 (dir: 'up' | 'down')
      movers(n, dir) {
        const at = now();
        const L = [];
        for (const [id] of cur) {
          const s = M.stockById.get(id);
          if (!s || !M.isListed(s, LAST)) continue;
          const d = api.dev(s);
          if (dir === 'down' ? d < -0.0004 : d > 0.0004) L.push([s, d]);
        }
        L.sort((a, b) => (dir === 'down' ? a[1] - b[1] : b[1] - a[1]));
        return L.slice(0, n).map(([s]) => s);
      },
      // 이번 주 시세 흐름: 정한 시각(times, 오름차순)마다의 값 (거래 기록과 돌아가는 속도로 다시 계산)
      series(s, times) {
        const B = M.price(s, LAST);
        if (B == null) return [];
        const ev = hist.get(s.id) || [];
        const out = [];
        let k = -1;
        for (const t of times) {
          while (k + 1 < ev.length && ev[k + 1][0] <= t) k++;
          const x = k >= 0 ? decay(ev[k][1], t - ev[k][0], R) : 0;
          out.push({ t, v: x ? Math.max(CFG.minPrice, M.roundTick(B * (1 + x))) : B });
        }
        return out;
      },
      // 이번 주 봉: t0부터 bucket(ms)마다 시작·최고·최저·끝 값과 거래 수.
      // 값은 거래 때 뛰고 그 사이에는 기준가 쪽으로 돌아가기만 하므로, 최고·최저는 칸 처음·끝과 거래 바로 앞뒤 값 중에 있습니다.
      candles(s, t0, t1, bucket) {
        const B = M.price(s, LAST);
        if (B == null || !(bucket > 0)) return [];
        const ev = hist.get(s.id) || [];
        const px = (x) => (x ? Math.max(CFG.minPrice, M.roundTick(B * (1 + x))) : B);
        const xAt = (k, t) => (k >= 0 ? decay(ev[k][1], t - ev[k][0], R) : 0);
        const out = [];
        let k = -1;
        for (let a = t0; a < t1; a += bucket) {
          const b = Math.min(a + bucket, t1);
          while (k + 1 < ev.length && ev[k + 1][0] <= a) k++;
          const o = px(xAt(k, a));
          let h = o;
          let l = o;
          let n = 0;
          while (k + 1 < ev.length && ev[k + 1][0] <= b) {
            const e = ev[k + 1];
            const before = px(xAt(k, e[0]));
            const after = px(e[1]);
            h = Math.max(h, before, after);
            l = Math.min(l, before, after);
            n += e[2] || 1;
            k++;
          }
          const c = px(xAt(k, b));
          out.push({ t: a, o, h: Math.max(h, c), l: Math.min(l, c), c, n });
        }
        return out;
      },
    };
    return api;
  }

  /* ---------- 미리보기: 이 컴퓨터에서 화면 움직임을 보려고 흘리는 가짜 거래 ----------
   * 실제 참가자 거래가 아닙니다. 화면에는 늘 '미리보기'라고 표시합니다. 서버를 붙이면 쓰지 않습니다.
   */
  function startPreview(store, opts) {
    const { M } = opts;
    const now = opts.now || (() => Date.now());
    const LAST = M.last;
    const R = store.R;
    let seed = 20261222;
    const rand = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const listed = M.listed(LAST);
    if (!listed.length) return () => {};
    // 사람들이 자주 거래하는 종목: 업종 1~3위
    const hot = listed.filter((s) => (s.ranks[LAST] || 99) <= 3);
    const pick = () => (rand() < 0.7 && hot.length ? hot[Math.floor(rand() * hot.length)] : listed[Math.floor(rand() * listed.length)]);
    const n = new Map();
    const state = new Map(); // id → { x, t }
    const trade = (s, t) => {
      const B = M.price(s, LAST);
      if (!B) return null;
      const e = state.get(s.id) || { x: 0, t };
      const x0 = decay(e.x, t - e.t, R);
      // 기준가에서 멀어질수록 반대쪽 거래가 조금 더 많게
      const buy = rand() < 0.5 - x0 * 4;
      const amount = Math.round(Math.pow(10, 5 + rand() * 1.35) / 10000) * 10000; // 10만~220만 원
      let x1;
      if (buy) x1 = buyMove(B, x0, amount, R).x1;
      else x1 = sellMove(B, x0, amount / (B * (1 + x0)), R).x1;
      state.set(s.id, { x: x1, t });
      n.set(s.id, Math.max(1, (n.get(s.id) || 0) + (rand() < 0.6 ? 1 : 0)));
      return { x1, side: buy ? 'buy' : 'sell' };
    };
    // 내 거래도 값에 반영 (미리보기에서 내가 산 만큼 오르는 걸 보려고)
    const mine = (id, side, amount) => {
      const s = M.stockById.get(id);
      const B = s && M.price(s, LAST);
      if (!B) return;
      const t = now();
      const e = state.get(id) || { x: 0, t };
      const x0 = decay(e.x, t - e.t, R);
      const x1 = side === 'buy' ? buyMove(B, x0, amount, R).x1 : sellMove(B, x0, amount / (B * (1 + x0)), R).x1;
      state.set(id, { x: x1, t });
      n.set(id, (n.get(id) || 0) + 1);
      store.put(id, x1, t, n.get(id), side);
    };
    // 이번 주 월요일 0시(한국 시간)부터 지금까지의 거래를 먼저 만들어 둡니다(차트용)
    const t1 = now();
    const t0 = Math.min(t1 - 3600000, Date.parse(M.weeks[LAST] + 'T00:00:00+09:00') + 86400000);
    const events = Math.min(900, Math.round((t1 - t0) / 90000));
    const times = Array.from({ length: events }, () => t0 + rand() * (t1 - t0)).sort((a, b) => a - b);
    for (const t of times) {
      const s = pick();
      const r = trade(s, t);
      if (r) store.put(s.id, r.x1, t, n.get(s.id));
    }
    store.setStatus('live', 'preview');
    let timer = null;
    const step = () => {
      const s = pick();
      const r = trade(s, now());
      if (r) store.put(s.id, r.x1, now(), n.get(s.id), r.side);
      timer = setTimeout(step, 900 + rand() * 2200);
    };
    timer = setTimeout(step, 1200);
    return { stop() { clearTimeout(timer); }, mine };
  }

  return { rules, decay, buyMove, buyCost, sellMove, sellQty, createStore, startPreview };
});
