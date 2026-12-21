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

/** req: { id, side: 'buy'|'sell', amount, all } → { ok, state, fill } | { ok: false, reason, status } */
export function trade(game, pf, req, now) {
  const st = marketState(game, now);
  if (!st.open) return { ok: false, reason: st.reason, status: 409 };
  const { M, E: En, LAST, weeks } = game;
  const id = typeof req.id === 'string' ? req.id : '';
  const side = req.side;
  if (side !== 'buy' && side !== 'sell') return { ok: false, reason: '사기인지 팔기인지 알 수 없어요.', status: 400 };
  const all = side === 'sell' && req.all === true;
  const amount = Number(req.amount);
  if (!all && !(Number.isFinite(amount) && amount > 0 && amount <= 1e12)) return { ok: false, reason: '금액을 확인해 주세요.', status: 400 };
  const res = side === 'buy'
    ? En.buy(M, pf, id, amount, LAST, now.getTime())
    : En.sell(M, pf, id, all ? null : amount, LAST, now.getTime());
  if (!res.ok) return { ok: false, reason: res.reason, status: 400 };
  res.fill.week = weeks[LAST]; // 화면과 같은 모양: 주는 날짜 문자열로
  delete res.fill.w;
  return { ok: true, state: res.state, fill: res.fill };
}

/* ---------- 들어온 기록 검사 ---------- */

const num = (x) => typeof x === 'number' && Number.isFinite(x) && x >= 0;

// 기기에서 올린 기록(처음 서버로 옮길 때, 연습 기록)을 믿지 않고 다시 계산해 봅니다.
// - 모양, 종목이 지금 데이터에 있는지
// - 거래마다 그 주의 실제 시세와 수수료로 체결됐는지
// - 거래를 처음부터 다시 해 보면 지금의 현금과 수량이 나오는지
export function checkPortfolio(game, pf, opts = {}) {
  const { M, CFG, weeks, weekIdx } = game;
  const lastW = opts.lastWeek != null ? opts.lastWeek : game.LAST;
  if (!pf || typeof pf !== 'object' || !num(pf.cash) || !pf.pos || typeof pf.pos !== 'object' || Array.isArray(pf.pos) || !Array.isArray(pf.tx)) return 'shape';
  if (!weekIdx.has(pf.startWeek) || weekIdx.get(pf.startWeek) > lastW) return 'startWeek';
  if (pf.tx.length > 5000) return 'tooMany';
  let cash = CFG.startCash;
  const qty = {};
  let prevW = weekIdx.get(pf.startWeek);
  for (const t of pf.tx) {
    if (!t || typeof t.id !== 'string' || (t.side !== 'buy' && t.side !== 'sell') || !num(t.amount) || !num(t.price) || !num(t.qty) || !num(t.fee)) return 'txShape';
    const w = weekIdx.get(t.week);
    if (w == null || w < prevW || w > lastW) return 'txWeek';
    prevW = w;
    const s = M.stockById.get(t.id);
    if (!s) return 'txStock';
    const pr = M.price(s, w);
    if (!pr || Math.abs(pr - t.price) > 0.5) return 'txPrice';
    if (t.side === 'buy') {
      if (Math.abs(t.qty * pr - t.amount) > 1 || t.fee !== Math.round(t.amount * CFG.feeRate)) return 'txMath';
      cash -= t.amount + t.fee;
      qty[t.id] = (qty[t.id] || 0) + t.qty;
    } else {
      if (Math.abs(Math.round(t.qty * pr) - t.amount) > 1 || Math.abs(t.fee - Math.round(t.qty * pr * CFG.feeRate)) > 1) return 'txMath';
      if ((qty[t.id] || 0) + 1e-6 < t.qty) return 'txOversell';
      cash += t.qty * pr - t.fee;
      qty[t.id] = (qty[t.id] || 0) - t.qty;
    }
    if (cash < -1) return 'txCash';
  }
  if (Math.abs(cash - pf.cash) > 2) return 'cash';
  const ids = new Set([...Object.keys(qty).filter((id) => qty[id] > 1e-9), ...Object.keys(pf.pos)]);
  for (const id of ids) {
    const p = pf.pos[id];
    const want = qty[id] || 0;
    if (want <= 1e-9 && !p) continue;
    if (!p || !num(p.qty) || !num(p.cost) || !M.stockById.has(id)) return 'pos';
    if (Math.abs(p.qty - want) > 1e-6 * Math.max(1, want)) return 'posQty';
  }
  return null;
}

export function checkPractice(game, pr) {
  if (pr == null) return null;
  const { weekIdx } = game;
  if (typeof pr !== 'object' || !weekIdx.has(pr.startWeek) || !weekIdx.has(pr.week)) return 'shape';
  if (weekIdx.get(pr.week) < weekIdx.get(pr.startWeek)) return 'week';
  return checkPortfolio(game, pr.pf, { lastWeek: weekIdx.get(pr.week) });
}

export function cleanPractice(pr) {
  return pr == null ? null : { startWeek: pr.startWeek, week: pr.week, pf: pr.pf, done: !!pr.done };
}

/* ---------- 주간 순위 ---------- */

// w주 결과의 수익률: w-1주 측정 뒤 거래가 끝났을 때 가진 것(거래 기록 중 w-1주까지)의 값이 w주 시세로 얼마나 바뀌었나.
// 그 주에 종목을 하나도 안 가졌으면 null (순위에 넣지 않음). 거래 횟수는 보지 않습니다.
export function weekReturn(game, pf, w) {
  const { M, CFG, weekIdx } = game;
  if (w < 1) return null;
  let cash = CFG.startCash;
  const pos = {};
  for (const t of pf.tx) {
    const tw = weekIdx.get(t.week);
    if (tw == null) continue; // 데이터에서 빠진 아주 오래된 주
    if (tw > w - 1) break;    // 거래 기록은 주 순서대로 쌓입니다
    if (t.side === 'buy') { cash -= t.amount + t.fee; pos[t.id] = (pos[t.id] || 0) + t.qty; }
    else { cash += t.amount - t.fee; pos[t.id] = (pos[t.id] || 0) - t.qty; }
  }
  let before = cash, after = cash, held = 0;
  for (const [id, q] of Object.entries(pos)) {
    if (q <= 1e-9) continue;
    const s = M.stockById.get(id);
    const p0 = s ? M.price(s, w - 1) : null;
    const p1 = s ? M.price(s, w) : null;
    if (!p0) continue;
    before += q * p0;
    after += q * (p1 || 0);
    held += q * p0;
  }
  if (held <= 0 || before <= 0) return null;
  return after / before - 1;
}

/**
 * rows: [{ id, nick, public, joined_week, live(JSON 문자열) }]
 * w주 순위에 드는 사람: w-1주(또는 그 전)에 들어와서, w-1주가 끝날 때 종목을 가진 사람.
 * (w주 결과가 나온 뒤에 들어온 사람은 그 주 순위에 넣지 않습니다. 결과를 보고 지난 거래를 만들어 넣을 수 없게)
 */
export function weekRanking(game, rows, w) {
  const { weekIdx, M } = game;
  const out = [];
  for (const r of rows) {
    const jw = weekIdx.get(r.joined_week);
    if (jw == null || jw > w - 1) continue;
    let pf;
    try { pf = typeof r.live === 'string' ? JSON.parse(r.live) : r.live; } catch (e) { continue; }
    const ret = weekReturn(game, pf, w);
    if (ret == null) continue;
    out.push({ id: r.id, nick: r.nick, public: !!r.public, r: ret });
  }
  out.sort((a, b) => b.r - a.r);
  let rank = 0;
  out.forEach((e, i) => {
    if (i === 0 || Math.abs(e.r - out[i - 1].r) > 1e-12) rank = i + 1;
    e.rank = rank;
  });
  return { week: game.weeks[w], index: M.indexReturn(w), players: out.length, list: out };
}
