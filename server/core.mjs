// 서버의 게임 규칙: 화면과 같은 계산 코드(js/engine.js)로 사고팔기를 서버가 직접 처리합니다.
// 저장(D1)과 HTTP는 worker.mjs가 맡고, 이 파일은 저장소 없이 시험할 수 있는 순수 함수만 둡니다.
//
// 왜 서버가 계산하나: 순위표가 있으니, 기기에서 보낸 자산 값을 그대로 믿으면 숫자를 고쳐 1등을 할 수 있습니다.
// 그래서 기기는 "무엇을 얼마나 사고판다"만 보내고, 값과 수수료와 한도는 서버가 같은 규칙으로 다시 계산합니다.

import E from '../js/engine.js';

/** data: { DATA, BALANCE, BY_CAT } (tools/build_server_data.mjs가 만든 값) */
export function makeGame({ DATA, BALANCE, BY_CAT }) {
  const CFG = Object.assign({}, BALANCE, { gammaByCat: (BY_CAT && BY_CAT.gamma) || {} });
  const M = E.createMarket(DATA, CFG);
  const weeks = M.weeks;
  const LAST = M.last;
  const weekIdx = new Map(weeks.map((w, i) => [w, i]));
  return { DATA, CFG, M, E, weeks, LAST, weekIdx };
}

/* ---------- 닉네임 ---------- */

// 앞뒤 공백, 보이지 않는 글자(제어 문자, 폭 없는 공백, 방향 바꾸는 글자)를 지우고 12자까지
export function cleanNick(s) {
  const t = String(s == null ? '' : s)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(t).slice(0, 12).join('');
}

/* ---------- 잦은 요청 막기 ---------- */

// IPv6는 앞 64비트(/64)로 묶습니다. 한 집·한 기기가 보통 /64 하나를 통째로 받아서, 주소를 바꿔 가며 제한을 피하지 못하게.
export function ipBucket(ip) {
  if (ip.includes('.')) return ip.slice(ip.lastIndexOf(':') + 1); // IPv4 (::ffff:1.2.3.4 꼴 포함)
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::');
  const h = head ? head.split(':') : [];
  const tl = tail != null ? (tail ? tail.split(':') : []) : null;
  const full = tl ? [...h, ...Array(Math.max(0, 8 - h.length - tl.length)).fill('0'), ...tl] : h;
  return full.slice(0, 4).map((x) => (x || '0').toLowerCase().replace(/^0+(?=.)/, '')).join(':') + '::/64';
}

/* ---------- 장이 열렸는지 ---------- */

// 일요일(한국 시간)은 측정하는 날이라 휴장. 새 측정 결과가 늦게 들어오면 그동안도 멈춥니다.
// (멈추지 않으면 GenRank.com에서 새 순위를 먼저 보고 지난 시세로 사는 사람이 이깁니다)
export function marketState(game, now) {
  const { CFG, E: En, weeks, LAST } = game;
  if (En.isClosed(CFG, now)) return { open: false, reason: '일요일은 AI가 측정하는 날이라 휴장이에요. 월요일에 결과가 나와요.' };
  if (weeks[LAST] < En.expectedWeek(CFG, now)) {
    return { open: false, stale: true, reason: '이번 주 측정 결과를 받는 중이라 거래를 잠시 멈췄어요. 결과가 들어오면 바로 열려요.' };
  }
  return { open: true, reason: '' };
}

/* ---------- 사고팔기 ---------- */

export const MAX_TX = 2000; // 한 사람의 거래 기록 한도 (기록이 너무 커지면 서버가 느려짐)

// 순위 계산에 쓰는 가벼운 보유 내역: { c: 현금, q: { 종목: 수량 }, d: 배당을 받은 주(현금에 어느 주 배당까지 들었는지) }
export function holdOf(pf) {
  const q = {};
  for (const [id, p] of Object.entries(pf.pos)) if (p.qty > 1e-9) q[id] = p.qty;
  const h = { c: pf.cash, q };
  if (pf.divWeek != null) h.d = pf.divWeek;
  return h;
}

// AI 첫 답 배당: 기록을 읽을 때마다 지금 주 결과까지 받은 상태로 (그 주에 사고팔기 전에. engine.js payDividends)
export function settle(game, pf) {
  return game.E.payDividends(game.M, pf, game.LAST).state;
}

// 종목 차트용 이번 주 흐름 (GET /api/live/hist): 같은 1분(0~59초)마다 그 분의 마지막 거래 [시각, x, 그 분 거래 수].
// 한 종목의 거래는 값 순서(rev)대로 들어가 rowid가 클수록 나중 거래 (같은 시각이어도). 화면 쪽 저장소(js/live.js put)와 같은 묶음입니다.
export const LIVE_HIST_SQL = `SELECT e.t AS t, e.x AS x, g.c AS c
  FROM (SELECT max(rowid) AS r, count(*) AS c FROM live_ev WHERE week = ? AND id = ? GROUP BY CAST(t / 60000 AS INTEGER)) g
  JOIN live_ev e ON e.rowid = g.r
 ORDER BY e.t, e.rowid`;

// 사기 창에 보인 1주 평균 가격(px)보다 이만큼 넘게 나빠졌으면 체결하지 않고 다시 확인하게 합니다
// (창을 보는 사이 다른 참가자의 거래로 값이 움직였을 때). 좋아진 쪽은 그대로 체결합니다.
export const SLIP = 0.01;
export const MOVED_REASON = '그사이 값이 바뀌었어요. 바뀐 금액을 확인하고 다시 눌러 주세요.';

/** req: { id, side: 'buy'|'sell', amount | qty, all, px } → { ok, state, fill, x1 } | { ok: false, reason, status, code }
 *  qty: 1주 단위 수량(정수), amount: 금액(원, 수수료 빼기 전), all: 전부 팔기
 *  live: { x0, R } 이면 평일 실시간 값으로 체결합니다(사는 만큼 오르고 파는 만큼 내리는 길을 따라). 없으면 그 주 시세로.
 *  px: 화면에 보인 1주 평균 가격. 그보다 SLIP 넘게 나쁘면 거절(code: 'moved'). */
export function trade(game, pf, req, now, live) {
  const st = marketState(game, now);
  if (!st.open) return { ok: false, reason: st.reason, status: 409 };
  const { M, E: En, LAST, weeks } = game;
  const id = typeof req.id === 'string' ? req.id : '';
  const side = req.side;
  if (side !== 'buy' && side !== 'sell') return { ok: false, reason: '사기인지 팔기인지 알 수 없어요.', status: 400 };
  const all = side === 'sell' && req.all === true;
  let spec;
  if (all) spec = { all: true };
  else if (req.qty != null) {
    const q = req.qty;
    if (!(typeof q === 'number' && Number.isInteger(q) && q > 0 && q <= 1e9)) return { ok: false, reason: '수량을 확인해 주세요.', status: 400 };
    spec = { qty: q };
  } else {
    // 금액은 숫자로만 받습니다 ("0x10", "1e3" 같은 글자를 숫자로 바꿔 받지 않게. 수량과 같은 기준)
    const amount = typeof req.amount === 'number' ? req.amount : NaN;
    if (!(Number.isFinite(amount) && amount > 0 && amount <= 1e12)) return { ok: false, reason: '금액을 확인해 주세요.', status: 400 };
    spec = { amount };
  }
  const px = req.px;
  if (px != null && !(typeof px === 'number' && Number.isFinite(px) && px > 0 && px <= 1e12)) return { ok: false, reason: '가격을 확인해 주세요.', status: 400 };
  if (pf.tx.length >= MAX_TX) return { ok: false, reason: TX_FULL, status: 400 };
  const light = lightOf(pf);
  const q = En.quote(M, light, id, side, spec, LAST, live || null);
  if (!q.ok) return { ok: false, reason: q.reason, status: 400 };
  if (px != null && (side === 'buy' ? q.price > px * (1 + SLIP) : q.price < px * (1 - SLIP))) {
    return { ok: false, reason: MOVED_REASON, status: 409, code: 'moved' };
  }
  // 체결: 위와 같은 계산(같은 x)이라 미리 본 값 그대로 반영됩니다
  const done = side === 'buy'
    ? En.buy(M, light, id, spec.amount, LAST, now.getTime(), { qty: spec.qty, live: live || null })
    : En.sell(M, light, id, spec.all ? null : spec.amount, LAST, now.getTime(), { qty: spec.qty, live: live || null });
  if (!done.ok) return { ok: false, reason: done.reason, status: 400 };
  done.fill.week = weeks[LAST]; // 화면과 같은 모양: 주는 날짜 문자열로
  delete done.fill.w;
  return { ok: true, state: withTx(pf, done.state, done.fill), fill: done.fill, x1: done.x1 };
}

const TX_FULL = `거래 기록이 ${MAX_TX.toLocaleString('ko-KR')}건이 됐어요. 더 거래하려면 내 자산에서 처음부터 다시 해 주세요.`;

// 거래 기록(tx)은 빼고 가볍게 계산합니다(엔진이 상태를 통째로 복사하므로, 긴 기록을 매번 복사하지 않게). 걸어 둔 주문은 같이 넘깁니다.
function lightOf(pf) {
  return { cash: pf.cash, pos: pf.pos, tx: [], startWeek: pf.startWeek, orders: pf.orders || [], orderLog: pf.orderLog || [] };
}
// 계산한 상태에 원래 거래 기록(+ 새 체결)을 다시 붙여 저장할 모양으로
function withTx(pf, st, fill) {
  const out = { cash: st.cash, pos: st.pos, tx: fill ? pf.tx.concat([fill]) : pf.tx, startWeek: pf.startWeek };
  if (pf.divWeek != null) out.divWeek = pf.divWeek;
  if (pf.div && pf.div.length) out.div = pf.div;
  if (st.orders && st.orders.length) out.orders = st.orders;
  if (st.orderLog && st.orderLog.length) out.orderLog = st.orderLog;
  return out;
}

/* ---------- 걸어 두는 주문 (지정가, 예약) ----------
 * 규칙과 계산은 js/engine.js orders (화면과 같은 코드). 주문은 참가자 기록(live.orders)에 두고, 끝난 주문은 live.orderLog에 남깁니다.
 * worker.mjs가 종목별 목록(orders 표)을 같은 묶음으로 맞춰 두고, 거래가 있을 때와 1분마다 체결될 수 있는 주문을 찾습니다.
 */
const bad = (reason) => ({ ok: false, reason, status: 400 });
const posInt = (v) => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 1e9;

/** req: { kind: 'limit'|'next', side, id, qty | amount | all, px } → { ok, state, order } | { ok: false, reason, status, code }
 *  지정가: qty(1주 단위, 팔기는 all도), px(1주 가격, 원). 장이 열렸을 때만. 예약: 사기는 amount(원), 팔기는 qty 또는 all. 휴장일에도 */
export function placeOrder(game, pf, req, now, oid) {
  const { M, E: En, LAST, weeks } = game;
  const kind = req.kind;
  if (kind !== 'limit' && kind !== 'next') return bad('주문 종류를 알 수 없어요.');
  if (req.side !== 'buy' && req.side !== 'sell') return bad('사기인지 팔기인지 알 수 없어요.');
  if (kind === 'limit') {
    const st = marketState(game, now);
    if (!st.open) return { ok: false, reason: st.reason + ' 지정가 주문은 장이 열렸을 때 걸 수 있어요. 지금은 예약 주문을 걸 수 있어요.', status: 409, code: 'closed' };
  }
  const r0 = { kind, side: req.side, id: typeof req.id === 'string' ? req.id : '', oid };
  if (kind === 'next' && req.side === 'buy') {
    const a = req.amount;
    if (!(typeof a === 'number' && Number.isFinite(a) && a >= 1 && a <= 1e12)) return bad('금액을 확인해 주세요.');
    r0.amount = Math.floor(a);
  } else if (req.side === 'sell' && req.all === true) r0.all = true;
  else if (posInt(req.qty)) r0.qty = req.qty;
  else return bad('수량을 확인해 주세요.');
  if (kind === 'limit') {
    if (!posInt(req.px)) return bad('1주 가격을 확인해 주세요.');
    r0.px = req.px;
  }
  // 걸어 둔 주문이 모두 체결돼도 거래 기록 한도를 넘지 않게
  if (pf.tx.length + (pf.orders || []).length >= MAX_TX) return bad(TX_FULL);
  const light = lightOf(pf);
  const r = En.orders.make(M, light, r0, LAST, now.getTime(), weeks[LAST]);
  if (!r.ok) return bad(r.reason);
  return { ok: true, state: withTx(pf, Object.assign(light, { orders: light.orders.concat([r.order]) })), order: r.order };
}

/** 걸어 둔 주문을 지금 체결: live는 trade와 같음. 결과: { ok, state, fill, x1 }
 *  | { ok: false, wait } 아직(값이 안 됨, 장이 닫힘, 예약은 새 결과 전) | { ok: false, gone } 없는 주문 | { ok: false, reason } 체결할 수 없음 */
export function fillOrder(game, pf, oid, now, live) {
  const { M, E: En, LAST, weeks } = game;
  const o = (pf.orders || []).find((x) => x.oid === oid);
  if (!o) return { ok: false, gone: true };
  if (!marketState(game, now).open) return { ok: false, wait: true };
  if (En.orders.expired(o, weeks[LAST], now.getTime())) return { ok: false, wait: true }; // 끝내는 것은 expireOrders
  if (o.kind === 'next' && !En.orders.due(o, weeks[LAST])) return { ok: false, wait: true };
  if (pf.tx.length >= MAX_TX) return { ok: false, reason: TX_FULL };
  const r = En.orders.fill(M, lightOf(pf), oid, LAST, now.getTime(), live || null, weeks[LAST]);
  if (!r.ok) return r;
  return { ok: true, state: withTx(pf, r.state, r.fill), fill: r.fill, x1: r.x1 };
}

// 주문 끝내기: end 'cancelled' 취소, 'failed' 체결할 수 없었음(reason). 없는 주문이면 null
export function closeOrder(game, pf, oid, end, t, reason) {
  const next = game.E.orders.close(lightOf(pf), oid, end, t, reason);
  return next ? withTx(pf, next) : null;
}

// 이번 주 장이 끝났거나 새 주가 된 지정가를 끝냄. 결과: { state, gone: [oid] } 또는 null (끝낼 것이 없음)
export function expireOrders(game, pf, t) {
  const { E: En, weeks, LAST } = game;
  let st = lightOf(pf);
  const gone = [];
  for (const o of st.orders) {
    if (!En.orders.expired(o, weeks[LAST], t)) continue;
    st = En.orders.close(st, o.oid, 'expired', t);
    gone.push(o.oid);
  }
  return gone.length ? { state: withTx(pf, st), gone } : null;
}

/* ---------- 들어온 기록 검사 ---------- */

const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// 기기에서 올린 기록(처음 서버로 옮길 때, 연습 기록)은 믿지 않고, 거래를 처음부터 서버에서 다시 해 봅니다.
// 사고팔기와 똑같은 엔진 함수로 다시 하므로, 그때 상장된 종목인지, 한 종목 비중 한도, 현금, 시세, 수수료를
// 모두 같은 규칙으로 봅니다. 결과가 기기의 기록과 맞으면 서버가 다시 계산한 값을 저장합니다.
// 결과: { err } 또는 { live, hold, holdPrev, tradeWeek }
export function replay(game, pf, opts = {}) {
  const { M, E: En, CFG, weekIdx, weeks } = game;
  const lastW = opts.lastWeek != null ? opts.lastWeek : game.LAST;
  if (!pf || typeof pf !== 'object' || !num(pf.cash) || !pf.pos || typeof pf.pos !== 'object' || Array.isArray(pf.pos) || !Array.isArray(pf.tx)) return { err: 'shape' };
  if (!weekIdx.has(pf.startWeek) || weekIdx.get(pf.startWeek) > lastW) return { err: 'startWeek' };
  if (pf.tx.length > MAX_TX) return { err: 'tooMany' };
  // AI 첫 답 배당: 기기가 받았다고 적은 주(div)만, 그 주 첫 거래 전에 서버가 같은 규칙으로 다시 계산해 맞을 때 넣습니다.
  // 적지 않은 주는 넣지 않습니다(배당이 생기기 전의 예전 기록). 기기는 새 결과를 처음 볼 때 사고팔기 전에 받으므로 순서가 같습니다.
  // 서버 데이터보다 새 주(기기가 새 데이터를 먼저 받은 경우)의 배당은 여기서 넣지 않고 현금 비교에서도 뺍니다.
  // 서버가 그 주 데이터를 받으면 settle(engine.js payDividends)이 같은 규칙으로 줍니다. 주는 날짜 글자로 견줍니다.
  const topWeek = weeks[lastW];
  if (pf.div != null && (!Array.isArray(pf.div) || pf.div.length > MAX_TX)) return { err: 'divShape' };
  const claimed = new Map();
  const seenDiv = new Set();
  let aheadCash = 0;
  for (const d of pf.div || []) {
    if (!d || typeof d !== 'object' || typeof d.week !== 'string' || !num(d.amount) || seenDiv.has(d.week)) return { err: 'divShape' };
    seenDiv.add(d.week);
    if (d.week > topWeek) { aheadCash += d.amount; continue; }
    if (!weekIdx.has(d.week)) return { err: 'divShape' };
    claimed.set(d.week, d.amount);
  }
  let divW = null; // 기기가 받은 것으로 적은 주 (서버 데이터보다 새 주면 서버의 마지막 주까지로)
  if (pf.divWeek != null) {
    if (typeof pf.divWeek === 'string' && pf.divWeek > topWeek) divW = lastW;
    else if (weekIdx.has(pf.divWeek)) divW = weekIdx.get(pf.divWeek);
    else return { err: 'divWeek' };
  }
  // 배당을 받은 것으로 확정된 주: divWeek와 마지막 거래 주 가운데 늦은 쪽 (engine.js settledWeek와 같은 규칙).
  // 적은 배당이 그보다 뒤 주면 아래에서 서버가 마저 줄 때 두 번 주게 되므로 받지 않습니다.
  const lastTxW = pf.tx.reduce((a, t) => Math.max(a, t && weekIdx.has(t.week) ? weekIdx.get(t.week) : -1), -1);
  const settledW = Math.max(divW != null ? divW : -1, lastTxW, weekIdx.get(pf.startWeek));
  if ([...claimed.keys()].some((wk) => weekIdx.get(wk) > settledW)) return { err: 'divWeek' };
  let st = En.newPortfolio(CFG, pf.startWeek);
  delete st.divWeek; // 아래에서 맞춤
  let prevW = weekIdx.get(pf.startWeek);
  let paidW = prevW;
  const divs = [];
  const payTo = (w) => {
    for (let k = paidW + 1; k <= w; k++) {
      if (!claimed.has(weeks[k])) continue;
      const r = En.dividendOf(M, st.pos, k);
      if (!near(claimed.get(weeks[k]), r.amount, 1)) return 'divMath';
      claimed.delete(weeks[k]);
      if (r.amount > 0) { st.cash += r.amount; divs.push({ week: weeks[k], amount: r.amount, items: r.items }); }
    }
    paidW = Math.max(paidW, w);
    return null;
  };
  let tradeWeek = null;
  let holdPrev = null;
  const tx = [];
  for (const t of pf.tx) {
    if (!t || typeof t.id !== 'string' || (t.side !== 'buy' && t.side !== 'sell') || !num(t.amount) || !num(t.price) || !num(t.qty) || !num(t.fee)) return { err: 'txShape' };
    const w = weekIdx.get(t.week);
    if (w == null || w < prevW || w > lastW) return { err: 'txWeek' };
    prevW = w;
    if (!M.stockById.has(t.id)) return { err: 'txStock' };
    const de = payTo(w);
    if (de) return { err: de };
    if (t.week !== tradeWeek) { tradeWeek = t.week; holdPrev = holdOf(st); }
    const at = num(t.at) ? t.at : null;
    const r = t.side === 'buy' ? En.buy(M, st, t.id, t.amount, w, at) : En.sell(M, st, t.id, t.amount, w, at);
    if (!r.ok) return { err: 'txRule', detail: r.reason };
    const f = r.fill;
    if (!near(f.price, t.price, 0.5) || !near(f.amount, t.amount, 1) || !near(f.fee, t.fee, 1) || !near(f.qty, t.qty, 1e-6 * Math.max(1, f.qty))) return { err: 'txMath' };
    f.week = t.week;
    delete f.w;
    tx.push(f);
    st = r.state;
    st.tx = []; // 기록은 위 tx에 따로 모음 (엔진이 매번 상태를 복사하므로)
  }
  const de = payTo(lastW);
  if (de) return { err: de };
  if (claimed.size) return { err: 'divWeek' }; // 시작 주나 그 전 주의 배당을 적음
  // 예전 엔진은 판 금액의 원 아래 끝수를 현금에 남겼으므로 팔기마다 0.5원씩 더 봐줌 (저장은 위에서 다시 계산한 값)
  const sells = pf.tx.filter((t) => t.side === 'sell').length;
  if (!near(st.cash, pf.cash - aheadCash, 2 + 0.5 * sells)) return { err: 'cash' };
  const ids = new Set([...Object.keys(st.pos), ...Object.keys(pf.pos)]);
  for (const id of ids) {
    const want = st.pos[id] ? st.pos[id].qty : 0;
    const p = pf.pos[id];
    if (!p) { if (want > 1e-9) return { err: 'pos' }; continue; }
    if (!num(p.qty) || !near(p.qty, want, 1e-6 * Math.max(1, want))) return { err: 'posQty' };
  }
  // 기기가 아직 받지 않은 주의 배당은 서버가 마저 줍니다 (divWeek가 없는 예전 기록은 마지막 거래 주 다음부터)
  let live = { cash: st.cash, pos: st.pos, tx, startWeek: pf.startWeek };
  if (divW != null) live.divWeek = weeks[divW];
  if (divs.length) live.div = divs;
  live = En.payDividends(M, live, lastW).state;
  return { live, hold: holdOf(live), holdPrev, tradeWeek };
}

export function checkPortfolio(game, pf, opts = {}) {
  return replay(game, pf, opts).err || null;
}

// 연습 기록: 같은 방법으로 다시 해 보고, 맞으면 서버가 계산한 값으로 바꿔 돌려줍니다. 결과: { err } 또는 { practice }
export function practiceOf(game, pr) {
  const { weekIdx } = game;
  if (pr == null) return { practice: null };
  if (typeof pr !== 'object' || !weekIdx.has(pr.startWeek) || !weekIdx.has(pr.week)) return { err: 'shape' };
  if (weekIdx.get(pr.week) < weekIdx.get(pr.startWeek)) return { err: 'week' };
  const r = replay(game, pr.pf, { lastWeek: weekIdx.get(pr.week) });
  if (r.err) return { err: r.err };
  return { practice: { startWeek: pr.startWeek, week: pr.week, pf: r.live, done: !!pr.done } };
}

/* ---------- 주간 순위 ---------- */

// w주 결과의 수익률: w-1주가 끝날 때 가진 것(현금 + 종목)의 값이 w주 시세와 w주 AI 첫 답 배당으로 얼마나 바뀌었나.
// 그 주에 종목을 하나도 안 가졌으면 null (순위에 넣지 않음). 거래 횟수는 보지 않습니다.
export function holdReturn(game, h, w) {
  const { M, E: En, weekIdx } = game;
  // 현금은 예전 엔진의 반올림 끝수로 -1원 미만까지 내려갔을 수 있어 그만큼은 받아 줌 (순위에서 빠지지 않게)
  if (w < 1 || !h || !(typeof h.c === 'number' && Number.isFinite(h.c) && h.c > -1) || !h.q) return null;
  // 배당: 이 내역 뒤로 가진 주식은 그대로라, 현금을 w-1주가 끝날 때로 맞춥니다(d 다음 주부터 w-1주까지 받은 배당을 더하고,
  // d가 w주 이후면 이미 들어 있는 w주부터의 배당을 뺌). w주 배당은 결과 쪽에 더합니다. d가 없는 예전 내역은 그대로.
  const pos = {};
  for (const [id, q] of Object.entries(h.q)) pos[id] = { qty: q };
  const dW = h.d != null && weekIdx.has(h.d) ? weekIdx.get(h.d) : null;
  let cash = h.c;
  if (dW != null) {
    for (let k = dW + 1; k < w; k++) cash += En.dividendOf(M, pos, k).amount;
    for (let k = w; k <= dW; k++) cash -= En.dividendOf(M, pos, k).amount;
  }
  let before = cash, after = cash + En.dividendOf(M, pos, w).amount, held = 0;
  for (const [id, q] of Object.entries(h.q)) {
    if (!(q > 1e-9)) continue;
    const s = M.stockById.get(id);
    const p0 = s ? M.price(s, w - 1) : null;
    if (!p0) continue;
    const p1 = M.price(s, w);
    before += q * p0;
    after += q * (p1 || 0);
    held += q * p0;
  }
  if (held <= 0 || before <= 0) return null;
  return after / before - 1;
}

// 사람마다 w-1주가 끝날 때 가진 것: 가장 최근 거래가 w주(지금 주)면 그 주 첫 거래 직전 것(hold_prev), 아니면 지금 것(hold)
export function holdAt(game, row, w) {
  const pick = row.trade_week === game.weeks[w] ? row.hold_prev : row.hold;
  if (pick == null) return null;
  try { return typeof pick === 'string' ? JSON.parse(pick) : pick; } catch (e) { return null; }
}

/**
 * rows: [{ id, joined_week, hold, hold_prev, trade_week }]
 * w주 순위에 드는 사람: w-1주(또는 그 전)에 들어와서, w-1주가 끝날 때 종목을 가진 사람.
 * (w주 결과가 나온 뒤에 들어온 사람은 그 주 순위에 넣지 않습니다. 결과를 보고 지난 거래를 만들어 넣을 수 없게)
 * 닉네임은 여기 넣지 않습니다. 보여 줄 때 그때그때 읽어서, 숨기기를 바로 반영합니다.
 */
export function weekRanking(game, rows, w) {
  const { M, weeks } = game;
  const out = [];
  for (const r of rows) {
    if (!(typeof r.joined_week === 'string' && r.joined_week <= weeks[w - 1])) continue; // 데이터 창보다 오래전에 들어온 사람도 포함
    const ret = holdReturn(game, holdAt(game, r, w), w);
    if (ret == null) continue;
    out.push({ id: r.id, r: ret });
  }
  out.sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1));
  let rank = 0;
  out.forEach((e, i) => {
    if (i === 0 || Math.abs(e.r - out[i - 1].r) > 1e-12) rank = i + 1;
    e.rank = rank;
  });
  return { week: weeks[w], index: M.indexReturn(w), players: out.length, list: out };
}
