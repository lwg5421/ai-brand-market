// 서로 다른 참가자 100명이 실제 GenRank.com 주간 데이터로 시장을 이어서 하면 어떻게 되는지 돌려 봅니다.
// 사고팔기·주문·배당·주간 순위는 서버와 같은 코드(server/core.mjs, js/engine.js), 다음 주 답의 값과 정산은 js/predict.js를 그대로 씁니다.
// 참가자는 지어낸 것이고(정해 둔 난수), 시세와 AI 답은 실제 측정값입니다. 그 주까지 나온 값만 보고 고릅니다.
//
//   node tools/play100.mjs                 # 결과 요약
//   node tools/play100.mjs --seeds 20      # 난수를 바꿔 20번 더 (결과가 우연인지)
//   node tools/play100.mjs --json 파일     # 사람마다의 기록까지
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import E from '../js/engine.js';
import CFG0 from '../js/config.js';
import Predict from '../js/predict.js';
import * as C from '../server/core.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (f, n) => { const c = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), c); return c.window[n]; };
const DATA = load('data/market.js', 'MARKET_DATA');
const BY_CAT = load('data/balance.js', 'BALANCE_BY_CAT');
const game = C.makeGame({ DATA, BALANCE: CFG0, BY_CAT });
const { M, CFG } = game;
const PD = Predict.create({ DATA, M });
const LAST = M.last, LR = E.curve.rules(CFG), HOUR = 3600e3;
const at = (w) => Object.assign({}, game, { LAST: w }); // w주까지만 나온 때의 서버
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

const rng = (s) => () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const mean = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const median = (a) => { const b = a.slice().sort((x, y) => x - y); return b.length ? (b[(b.length - 1) >> 1] + b[b.length >> 1]) / 2 : NaN; };
const quant = (a, q) => a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];
const tOf = (a) => { const m = mean(a), s = Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / (a.length - 1)); return s ? m / (s / Math.sqrt(a.length)) : 0; };

/* ---------- 고르는 방법 20가지 (한 방법에 5명) ---------- */
const chg = (s, w, k = 1) => { const a = w >= k ? M.price(s, w - k) : null, b = M.price(s, w); return a && b ? b / a - 1 : null; };
const top = (L, f, n) => L.map((s) => [f(s), s]).filter((x) => x[0] != null).sort((a, b) => b[0] - a[0] || (a[1].id < b[1].id ? -1 : 1)).slice(0, n).map((x) => x[1]);
const shuffle = (L, r) => { const a = L.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const STYLES = [
  ['1위만 사서 들고 있기', { keep: 1, pick: (p, w, L) => shuffle(L.filter((s) => s.ranks[w] === 1), p.r).slice(0, p.n) }],
  ['매주 1위로 갈아타기', { pick: (p, w, L) => top(L.filter((s) => s.ranks[w] === 1), (s) => p.like(s), p.n) }],
  ['지난주 오른 종목 따라 사기', { pick: (p, w, L) => top(L, (s) => chg(s, w), p.n) }],
  ['지난주 내린 종목 줍기', { pick: (p, w, L) => top(L, (s) => { const c = chg(s, w); return c == null ? null : -c; }, p.n) }],
  ['AI 첫 답이 많은 종목(배당)', { pick: (p, w, L) => top(L, (s) => M.firstCount(s, w), p.n) }],
  ['하위권 싼 종목', { pick: (p, w, L) => top(L.filter((s) => s.ranks[w] >= 8), (s) => -M.price(s, w), p.n) }],
  ['좋아하는 업종 하나만', { keep: 1, one: 1, pick: (p, w, L) => top(L, (s) => -s.ranks[w], p.n) }],
  ['골고루 많이 담기', { keep: 1, wide: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, 20) }],
  ['유명한 브랜드만', { keep: 1, pick: (p, w, L) => top(L, (s) => M.price(s, w), p.n) }],
  ['아무거나 사고 잊기', { keep: 1, once: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, p.n) }],
  ['사자마자 팔기(단타)', { day: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, 2) }],
  ['절반은 현금', { frac: 0.5, pick: (p, w, L) => top(L, (s) => p.like(s), p.n) }],
  ['세 종목에 몰빵', { frac: 0.9, big: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, 3) }],
  ['오르면 팔고 내리면 버리기', { stop: 1, keep: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, p.n) }],
  ['새로 상장한 종목', { pick: (p, w, L) => shuffle(w ? L.filter((s) => !M.isListed(s, w - 1)) : L, p.r).slice(0, p.n) }],
  ['AI가 따라갈 종목', { pick: (p, w, L) => { const n = new Map(); if (w >= 2) for (const x of PD.spreading(w + 1, 3)) if (x.o.id) n.set(x.o.id, (n.get(x.o.id) || 0) + x.k); return top(L.filter((s) => n.has(s.id)), (s) => n.get(s.id), p.n); } }],
  ['지정가로만 사기', { limit: 1, keep: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, p.n) }],
  ['예약 주문으로만 사기', { next: 1, keep: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, p.n) }],
  ['지금 오르는 종목 쫓아가기', { chase: 1, pick: (p, w, L) => shuffle(L, p.r).slice(0, p.n) }],
  ['짜고 올렸다 팔기(작전)', { gang: 1, pick: () => [] }],
];
const GUESS = [
  ['지난주와 같은 답', (mk) => { const f = PD.firstAt(mk.q, mk.mi, mk.T - 1); return f && mk.opts.find((o) => f.includes(o.k)); }],
  ['가장 비싼 보기', (mk) => mk.opts.slice().sort((a, b) => b.px - a.px)[0]],
  ['가장 싼 보기', (mk) => mk.opts.slice().sort((a, b) => a.px - b.px)[0]],
  ['다른 AI를 따라', (mk) => { const s = PD.spreadOpt ? PD.spreadOpt(mk, 3) : null; return s && s.o; }],
  ["'다른 답'만", (mk) => mk.opts.find((o) => o.k === PD.OTHER)],
  ['느낌대로', (mk, r) => mk.opts[Math.floor(r() * mk.opts.length)]],
];

function people(seed) {
  const cats = DATA.categories.map((c) => c.key);
  return Array.from({ length: 100 }, (_, i) => {
    const r = rng(seed * 1009 + i * 7919 + 1), style = STYLES[Math.floor(i / 5)], s = style[1];
    const lk = new Map();
    const p = {
      no: i + 1, style: style[0], s, r, n: s.wide ? 20 : 3 + (i % 5) + Math.floor(r() * 3), frac: s.frac || [0.4, 0.6, 0.75, 0.9, 0.97][i % 5],
      join: [0, 0, 0, 1, 2 + Math.floor(r() * 3)][Math.floor(r() * 5)],
      days: shuffle([1, 2, 3, 4, 5, 6], r).slice(0, 1 + Math.floor(r() * 5)).sort(), hour: 7 + r() * 16,
      taste: s.wide || s.gang ? null : new Set(shuffle(cats, r).slice(0, s.one ? 3 : 6 + Math.floor(r() * 12))),
      like: (x) => { if (!lk.has(x.id)) lk.set(x.id, r()); return lk.get(x.id); },
      guess: GUESS[i % 6], guesses: [0, 1, 2, 3, 5, 8, 12][Math.floor(r() * 7)],
      v: [], picks: [], fees: 0, refused: 0, dayTrip: [],
    };
    if (s.gang) { p.join = 0; p.days = [2]; }
    if (s.chase) { p.days = [2, 4]; p.hour = 13.2 + (i % 5) * 0.06; } // 작전이 있는 때에 쫓아 들어오는 가장 나쁜 경우
    return p;
  });
}

/* ---------- 한 판: 9주를 이어서. live=false면 공개 사이트처럼 주간 값만, true면 서버판처럼 평일에도 값이 움직임 ---------- */
function run(seed, live) {
  const P = people(seed), rs = rng(seed + 5);
  const S = { move: [], capHit: 0, trades: 0, peak: [], winners: [], gang: 0, orders: { put: 0, filled: 0, expired: 0 }, sample: null };
  for (const p of P) p.pf = null;
  for (let w = 0; w <= LAST; w++) {
    const g = at(w), sun = Date.parse(DATA.weeks[w] + 'T00:00:00+09:00');
    if (w > 0) {
      const rows = P.filter((p) => p.pf).map((p) => ({ id: p.no, joined_week: p.joined, hold: C.holdOf(p.pf), trade_week: null }));
      const R = C.weekRanking(g, rows, w);
      if (R.list.length) S.winners.push([w, R.list[0].id, R.list[0].r, R.players]);
    }
    for (const p of P) {
      if (p.pf) { p.pf = C.settle(g, p.pf); p.v.push(E.totalValue(M, p.pf, w)); }
      else if (p.join === w && w < LAST) { p.pf = E.newPortfolio(CFG, DATA.weeks[w]); p.joined = DATA.weeks[w]; p.v = [CFG.startCash]; }
      for (const k of p.picks) if (k.T === w) { const s = PD.settle(k.q, k.mi, w, k.o); k.got = s ? s.pay[k.k] || 0 : k.px; k.void = !s; }
    }
    if (w === LAST) break;
    const L = M.listed(w), px = new Map(), trail = new Map(), byWeek = new Set();
    const x = (id, t) => { const o = px.get(id); return o && live ? E.curve.decay(o.x, t - o.t, LR) : 0; };
    const lv = (id, t) => (live ? { x0: x(id, t), R: LR } : null);
    const hit = (id, t, r, p) => {
      p.fees += r.fill.fee; S.trades++;
      if (!live) return;
      byWeek.add(id); px.set(id, { x: r.x1, t });
      if (!trail.has(id)) trail.set(id, []);
      trail.get(id).push([t, r.x1]);
      if (Math.abs(r.x1) >= LR.cap - 1e-9) S.capHit++;
    };
    const doTrade = (p, req, t) => { const r = C.trade(g, p.pf, req, new Date(t), lv(req.id, t)); if (r.ok) { p.pf = r.state; hit(req.id, t, r, p); sweep(t, req.id); } else p.refused++; return r; };
    const sweep = (t, id) => { // 서버의 processStock: 값이 맞은 지정가를 우선순위대로
      if (!live) return;
      for (let guard = 0; guard < 40; guard++) {
        const own = [];
        for (const p of P) if (p.pf) for (const o of p.pf.orders || []) if (o.kind === 'limit' && (!id || o.id === id) && E.orders.ready(M, o, w, lv(o.id, t))) own.push([o, p]);
        const o = E.orders.pick(own.map((y) => y[0])); if (!o) break;
        const p = own.find((y) => y[0] === o)[1], r = C.fillOrder(g, p.pf, o.oid, new Date(t), lv(o.id, t));
        if (!r.ok) { p.pf = C.closeOrder(g, p.pf, o.oid, 'failed', t, r.reason || '') || p.pf; continue; }
        p.pf = r.state; S.orders.filled++; hit(o.id, t, r, p);
      }
    };
    const ev = [];
    for (const p of P) {
      if (!p.pf || p.join > w) continue;
      p.days.forEach((d, i) => ev.push([sun + d * 24 * HOUR + (p.hour + p.r() * 0.05) * HOUR, p, i]));
      const n = w + 1 >= 3 ? p.guesses : 0; // 값은 그 AI를 3주 넘게 잰 질문부터
      const seen = new Set();
      let left = Predict.WEEK; // 답을 살 돈은 매주 5만 원: 남은 돈보다 비싼 답은 사지 못함 (js/predict.js left와 같은 규칙)
      for (let k = 0, tries = 0; k < n && tries < 60; tries++) {
        const q = PD.questions[Math.floor(p.r() * PD.questions.length)], mi = Math.floor(p.r() * DATA.models.length), key = q.slug + mi;
        if (seen.has(key)) continue; seen.add(key);
        const mk = PD.market(q, mi, w + 1), o = mk && p.guess[1](mk, p.r);
        if (!o || o.px > left) continue;
        left -= o.px;
        k++; p.picks.push({ q, mi, T: w + 1, k: o.k, px: o.px, name: o.name, o: mk.opts.filter((y) => y.k !== PD.OTHER).map((y) => y.k) });
      }
    }
    if (P.some((p) => p.s.gang)) { // 작전: 화요일 13시에 싼 종목 하나를 5명이 함께 사고, 45분 뒤 함께 팖
      const cheap = top(L, (s) => -M.price(s, w), 30), tgt = cheap[Math.floor(rs() * cheap.length)];
      P.filter((p) => p.s.gang).forEach((p, i) => { p.tgt = tgt.id; ev.push([sun + 2 * 24 * HOUR + 13.75 * HOUR + i * 20e3, p, 'out']); });
      for (const e of ev) if (e[1].s.gang && e[2] !== 'out') e[0] = sun + 2 * 24 * HOUR + 13 * HOUR + (e[1].no % 5) * 20e3;
    }
    for (const p of P) if (p.pf && w > p.join) for (const o of (p.pf.orders || []).filter((y) => y.kind === 'next')) { // 예약: 월요일 첫 장
      const t = sun + 24 * HOUR + 1000, r = C.fillOrder(g, p.pf, o.oid, new Date(t), lv(o.id, t));
      if (r.ok) { p.pf = r.state; S.orders.filled++; hit(o.id, t, r, p); } else p.pf = C.closeOrder(g, p.pf, o.oid, 'failed', t, r.reason || '') || p.pf;
    }
    ev.sort((a, b) => a[0] - b[0] || a[1].no - b[1].no);
    for (const [t, p, sess] of ev) {
      sweep(t);
      const val = () => E.totalValue(M, p.pf, w), mine = Object.keys(p.pf.pos);
      const spend = (id, amt) => { const a = Math.floor(Math.min(amt, E.maxBuy(M, p.pf, id, w, lv(id, t)))); if (a >= 1000) return doTrade(p, { id, side: 'buy', amount: a }, t); return null; };
      if (p.s.gang) {
        if (sess === 'out') { doTrade(p, { id: p.tgt, side: 'sell', all: true }, t); p.dayTrip.push(p.pf.cash - p.cash0); }
        else { p.cash0 = p.pf.cash; spend(p.tgt, p.pf.cash); }
        continue;
      }
      const pool = p.taste ? L.filter((s) => p.taste.has(s.cat)) : L;
      if (p.s.day) {
        for (const s of p.s.pick(p, w, pool)) { const c0 = p.pf.cash; if (spend(s.id, val() * p.frac / 2)) { doTrade(p, { id: s.id, side: 'sell', all: true }, t + 5000); p.dayTrip.push(p.pf.cash - c0); } }
        continue;
      }
      if (p.s.chase && live) { // 지금 가장 많이 오른 종목을 사고, 지난번에 산 것은 팖
        for (const id of mine) doTrade(p, { id, side: 'sell', all: true }, t);
        const hot = L.map((s) => [x(s.id, t), s]).filter((y) => y[0] > 0.005).sort((a, b) => b[0] - a[0])[0];
        if (hot) spend(hot[1].id, val() * Math.min(p.frac, 0.3));
        continue;
      }
      if (p.s.stop) for (const id of mine) { const q = p.pf.pos[id], v = E.positionValue(M, p.pf, id, w); if (v > q.cost * 1.08 || v < q.cost * 0.92) doTrade(p, { id, side: 'sell', all: true }, t); }
      if (sess !== 0 || (p.s.once && w > p.join)) continue; // 나머지는 한 주에 한 번 고름
      if (p.s.keep && Object.keys(p.pf.pos).length >= p.n * 0.7) continue;
      const want = p.s.pick(p, w, pool); if (!want.length) continue;
      const ids = new Set(want.map((s) => s.id));
      if (!p.s.keep) for (const id of mine) if (!ids.has(id)) doTrade(p, { id, side: 'sell', all: true }, t);
      const each = val() * p.frac / want.length;
      for (const s of want) {
        const amt = each - E.positionValue(M, p.pf, s.id, w); if (amt < each * 0.2) continue;
        if (p.s.next) { const r = C.placeOrder(g, p.pf, { kind: 'next', side: 'buy', id: s.id, amount: Math.floor(amt) }, new Date(t), `${p.no}-${w}-${s.id}`); if (r.ok) { p.pf = r.state; S.orders.put++; } else p.refused++; }
        else if (p.s.limit && live) { const B = M.price(s, w), lim = Math.max(E.orders.range(M, s, w).lo, Math.floor(B * (1 - 0.002 * (p.no % 5)))); const r = C.placeOrder(g, p.pf, { kind: 'limit', side: 'buy', id: s.id, qty: Math.max(1, Math.floor(amt / B / 3)), px: lim }, new Date(t), `${p.no}-${w}-${s.id}`); if (r.ok) { p.pf = r.state; S.orders.put++; } else p.refused++; }
        else spend(s.id, amt);
      }
    }
    const end = sun + 7 * 24 * HOUR;
    for (const p of P) if (p.pf) { const r = C.expireOrders(g, p.pf, end); if (r) { p.pf = r.state; S.orders.expired += r.gone.length; } }
    for (const id of byWeek) { const m = Math.max(...trail.get(id).map((y) => Math.abs(y[1]))); S.peak.push(m); if (!S.sample || trail.get(id).length > S.sample.n) S.sample = { id, w, n: trail.get(id).length, x: trail.get(id) }; }
  }
  return { P, S };
}

/* ---------- 재기 ---------- */
function judge({ P, S }) {
  const lev = Array.from({ length: LAST + 1 }, (_, w) => M.indexLevel(w));
  for (const p of P) { p.ret = p.v[p.v.length - 1] / CFG.startCash - 1; p.idx = lev[LAST] / lev[p.join] - 1; p.paid = p.picks.reduce((a, k) => a + k.px, 0); p.got = p.picks.reduce((a, k) => a + k.got, 0); p.hits = p.picks.filter((k) => !k.void && k.got > 0).length; }
  const styles = STYLES.map(([name]) => {
    const Q = P.filter((p) => p.style === name), wk = [];
    for (let w = 1; w <= LAST; w++) { const a = Q.filter((p) => p.join < w).map((p) => { const i = w - p.join; return p.v[i] / p.v[i - 1] - 1 - M.indexReturn(w); }); if (a.length) wk.push(mean(a)); }
    return { name, ret: mean(Q.map((p) => p.ret)), ex: mean(wk), t: tOf(wk), fees: mean(Q.map((p) => p.fees)) };
  });
  const paid = P.reduce((a, p) => a + p.paid, 0), got = P.reduce((a, p) => a + p.got, 0), G = P.flatMap((p) => p.picks).filter((k) => !k.void);
  const by = GUESS.map(([name]) => { const K = P.filter((p) => p.guess[0] === name).flatMap((p) => p.picks); return { name, n: K.length, hit: K.filter((k) => k.got > 0).length / K.length, roi: K.reduce((a, k) => a + k.got, 0) / K.reduce((a, k) => a + k.px, 0) - 1 }; });
  const gang = P.filter((p) => p.s.gang).reduce((a, p) => a + p.v[p.v.length - 1] - CFG.startCash, 0);
  const day = P.filter((p) => p.s.day);
  const players = P.filter((p) => p.guesses > 0);
  return { styles, by, paid, got, roi: got / paid - 1, nPick: G.length, hit: G.filter((k) => k.got > 0).length / G.length, beat: P.filter((p) => p.ret > p.idx).length, rets: P.map((p) => p.ret), gang, gangWeeks: P.filter((p) => p.s.gang)[0].dayTrip.map((_, i) => P.filter((p) => p.s.gang).reduce((a, p) => a + p.dayTrip[i], 0)), dayGain: day.filter((p) => p.ret >= 0).length, dayMean: mean(day.map((p) => p.ret)), changed: S.winners.filter((x, i) => i && x[1] !== S.winners[i - 1][1]).length, wins: S.winners, hitOnce: players.filter((p) => p.hits > 0).length / players.length, guessers: players.length, peakOk: S.peak.length ? S.peak.filter((v) => v > 0.005).length / S.peak.length : null, peakMed: median(S.peak), cap: S.capHit / S.trades, trades: S.trades, orders: S.orders };
}
function prices() {
  const all = [], cat = new Map();
  for (let w = 1; w <= LAST; w++) for (const s of M.listed(w)) { const c = chg(s, w); if (c == null) continue; all.push([Math.abs(c), c, s, w]); if (!cat.has(s.cat)) cat.set(s.cat, []); cat.get(s.cat).push(Math.abs(c)); }
  const cm = [...cat].map(([k, a]) => [M.catByKey.get(k).name, median(a), a.length]).sort((a, b) => b[1] - a[1]), abs = all.map((a) => a[0]);
  return { n: all.length, med: median(abs), p90: quant(abs, 0.9), over30: abs.filter((v) => v > 0.3).length, cm, top: all.sort((a, b) => b[0] - a[0]).slice(0, 8).map((a) => [a[2].name, M.catByKey.get(a[2].cat).name, DATA.weeks[a[3]], a[1]]), flat: abs.filter((v) => v < 0.001).length };
}

const pc = (v, d = 1) => (v >= 0 ? '+' : '') + (v * 100).toFixed(d) + '%';
const SEED = 20261231, A = run(SEED, false), B = run(SEED, true), ja = judge(A), jb = judge(B), pr = prices();
for (const [n, j] of [['공개 사이트(주간 값)', ja], ['서버판(평일에도 움직임)', jb]]) {
  const r = j.rets.slice().sort((a, b) => a - b);
  console.log(`\n== ${n}: 거래 ${j.trades}건 · 수익률 최저 ${pc(r[0])} 가운데 ${pc(median(r))} 최고 ${pc(r[99])} · 지수를 이긴 사람 ${j.beat}명`);
  for (const s of j.styles.slice().sort((a, b) => b.ex - a.ex)) console.log(`  ${s.name.padEnd(18)} 수익 ${pc(s.ret)}  지수보다 주 ${pc(s.ex, 2)}  t ${s.t.toFixed(2)}  수수료 ${Math.round(s.fees).toLocaleString()}원`);
  console.log(`  작전 5명 합계 ${Math.round(j.gang).toLocaleString()}원, 주마다 ${j.gangWeeks.map((v) => Math.round(v / 1000) + '천').join(' ')} · 단타 평균 ${pc(j.dayMean)} (이득 ${j.dayGain}명)`);
  console.log(`  주간 1등: ${j.wins.map((x) => `${x[1]}번 ${pc(x[2])}`).join(', ')} → 바뀐 주 ${j.changed}/${j.wins.length - 1} · 주문 ${JSON.stringify(j.orders)}`);
  if (j.peakOk != null) console.log(`  평일 움직임: 0.5% 넘게 움직인 종목 ${pc(j.peakOk)} (가운데 ${pc(j.peakMed)}) · 한도에 닿은 거래 ${pc(j.cap)}`);
}
console.log(`\n== 다음 주 답: ${ja.guessers}명이 ${ja.nPick}개, 맞은 비율 ${pc(ja.hit)}, 산 돈 ${ja.paid.toLocaleString()}원 → 받은 돈 ${Math.round(ja.got).toLocaleString()}원 (${pc(ja.roi)}) · 한 번이라도 맞힌 사람 ${pc(ja.hitOnce)}`);
for (const b of ja.by) console.log(`  ${b.name}: ${b.n}개, 맞은 비율 ${pc(b.hit)}, 손익 ${pc(b.roi)}`);
console.log(`\n== 주가: ${pr.n}번 · 한 주 움직임 가운데 ${pc(pr.med, 2)}, 큰 쪽 10%는 ${pc(pr.p90)} 넘음 · ±30% 넘음 ${pr.over30}번(${pc(pr.over30 / pr.n, 2)}) · 거의 그대로 ${pr.flat}번`);
console.log('  업종별 가운데값:', pr.cm.map((c) => `${c[0]} ${(c[1] * 100).toFixed(1)}`).join(', '));
console.log('  가장 크게:', pr.top.map((t) => `${t[0]}(${t[1]}) ${t[2]} ${pc(t[3])}`).join(', '));
// 지난 시장 전부에서 한 가지 보기만 계속 샀다면 (사람 몇 명의 우연이 아니라 값 자체에 빈틈이 있는지)
{
  const acc = GUESS.slice(0, 5).map(() => []);
  for (let T = 3; T <= LAST; T++) for (const q of PD.questions) for (let mi = 0; mi < DATA.models.length; mi++) {
    const mk = PD.market(q, mi, T), s = mk && PD.settle(q, mi, T, mk.opts.filter((o) => o.k !== PD.OTHER).map((o) => o.k));
    if (s) GUESS.slice(0, 5).forEach((g, i) => { const o = g[1](mk); if (o) { const a = acc[i][T] = acc[i][T] || [0, 0, 0]; a[0]++; a[1] += o.px; a[2] += s.pay[o.k] || 0; } });
  }
  console.log('\n== 지난 시장 전부에서 한 가지만 계속 샀다면');
  acc.forEach((v, i) => { const a = v.filter(Boolean), r = a.map((x) => x[2] / x[1] - 1), sum = (k) => a.reduce((x, y) => x + y[k], 0); console.log(`  ${GUESS[i][0]}: ${sum(0)}번, 손익 ${pc(sum(2) / sum(1) - 1)}, t ${tOf(r).toFixed(1)}, 주마다 ${r.map((x) => pc(x, 0)).join(' ')}`); });
}
const N = Number(arg('--seeds') || 0);
if (N) {
  const J = Array.from({ length: N }, (_, i) => [judge(run(i + 1, false)), judge(run(i + 1, true))]);
  const rg = (f) => { const a = J.map(f); return `${median(a).toFixed(3)} (${Math.min(...a).toFixed(3)} ~ ${Math.max(...a).toFixed(3)})`; };
  console.log(`\n== 난수 ${N}번: 지수를 이긴 사람 ${rg((j) => j[0].beat)} · 서버판 ${rg((j) => j[1].beat)} · 답 손익 ${rg((j) => j[0].roi)} · 작전 합계(서버판) ${rg((j) => j[1].gang)} · t>2 방법 수 ${rg((j) => j[0].styles.filter((s) => s.t > 2).length)} / 서버판 ${rg((j) => j[1].styles.filter((s) => s.t > 2).length)}`);
  const cnt = {}; for (const j of J) for (const k of [0, 1]) for (const s of j[k].styles) if (s.t > 2) { const n = (k ? '서버판 ' : '') + s.name; cnt[n] = (cnt[n] || 0) + 1; } console.log('  t>2가 나온 횟수', JSON.stringify(cnt));
}
if (arg('--json')) {
  const row = (p) => ({ no: p.no, style: p.style, join: p.join, n: p.n, frac: p.frac, days: p.days.join(''), guess: p.guess[0], v: p.v.map(Math.round), ret: p.ret, idx: p.idx, trades: p.pf.tx.length, fees: p.fees, refused: p.refused, picks: p.picks.map((k) => ({ s: k.q.slug, m: DATA.models[k.mi].id, w: DATA.weeks[k.T], k: k.k, n: k.name, px: k.px, o: k.o, got: k.got, void: !!k.void })) });
  fs.writeFileSync(arg('--json'), JSON.stringify({ weeks: DATA.weeks, index: DATA.weeks.map((_, w) => M.indexLevel(w)), public: A.P.map(row), server: B.P.map(row), judge: [ja, jb], prices: pr, sample: B.S.sample }));
}
