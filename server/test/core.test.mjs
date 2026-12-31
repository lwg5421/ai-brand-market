// 서버 규칙 시험: npm run test:server   (먼저 node tools/build_server_data.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.mjs';
import * as D from '../gen/market.mjs';

const g = C.makeGame(D);
// 날짜는 데이터의 최근 측정 주(일요일)에서 셉니다 (새 주를 받아도 그대로 맞게)
const at = (d) => { const t = new Date(`${g.weeks[g.LAST]}T12:00:00+09:00`); t.setUTCDate(t.getUTCDate() + d); return t; };
const TUE = at(2); // 최근 측정 주 다음 화요일
const SUN = at(7); // 다음 측정일(휴장)
const LATE_MON = at(8); // 그 측정 결과가 아직 안 들어온 월요일
const SUN0 = at(7).getTime() - 12 * 3600_000; // 이번 주 장이 끝나는 일요일 0시
const firstListed = (w) => g.M.listed(w)[0];

test('장: 평일은 열고, 일요일과 결과가 늦은 날은 닫음', () => {
  assert.equal(C.marketState(g, TUE).open, true);
  assert.equal(C.marketState(g, SUN).open, false);
  const late = C.marketState(g, LATE_MON);
  assert.equal(late.open, false);
  assert.equal(late.stale, true);
});

test('주간 시세: 한 주에 ±30%까지, 기준 주 값은 식 그대로, 측정이 없는 주에는 지난주 값 그대로', () => {
  const { M, CFG, weeks, DATA } = g;
  for (const s of DATA.stocks) {
    const first = Math.max(s.scores.findIndex((v) => v != null), DATA.totals[s.cat].findIndex((v) => v));
    weeks.forEach((_, w) => assert.equal(M.price(s, w) != null, w >= first, `${s.id} ${weeks[w]}: 처음 순위에 든 주부터 늘 값이 있음`));
    for (let w = 1; w <= g.LAST; w++) {
      const c = M.change(s, w);
      if (c == null) continue;
      assert.ok(Math.abs(c) <= CFG.weekCap, `${s.id} ${weeks[w]} ${c}`);
      if (!M.isOpen(s.cat, w)) assert.equal(c, 0, `${s.id} ${weeks[w]}: 측정이 없으면 그대로`);
      const f = [w - 1, w].map((x) => M.fairShare(s, x));
      if (f[0] && f[1] && Math.abs(c) < CFG.weekCap - 0.01) assert.ok(Math.abs((1 + c) / (f[1] / f[0]) ** M.gammaOf(s.cat) - 1) < 0.01, `${s.id} ${weeks[w]}: 지난주 값 × 점유율 배수^민감도`);
    }
  }
  const a = weeks.indexOf(CFG.anchorWeek);
  if (a >= 0) for (const s of M.listed(a)) assert.equal(M.price(s, a), Math.max(CFG.minPrice, M.roundTick(CFG.basePrice * M.fairShare(s, a) ** CFG.levelByCat[s.cat])), `${s.id} 기준 주`);
  assert.equal(M.openCategories(g.LAST).length, DATA.categories.filter((c) => DATA.totals[c.key][g.LAST]).length, '측정이 있는 업종은 모두 사고팖');
  assert.ok(M.featured(g.LAST).length > 0 && M.featured(g.LAST).length <= CFG.themeCount && M.featured(g.LAST).every((c) => c.kind === 'theme'));
});

test('사기: 서버가 시세·수수료를 계산하고, 휴장일과 한도를 지킴', () => {
  const pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);
  const s = firstListed(g.LAST);
  const ok = C.trade(g, pf, { id: s.id, side: 'buy', amount: 1_000_000 }, TUE);
  assert.equal(ok.ok, true);
  assert.equal(ok.fill.week, g.weeks[g.LAST]);
  assert.equal(ok.fill.price, g.M.price(s, g.LAST));
  assert.equal(ok.state.cash, 10_000_000 - 1_000_000 - Math.round(1_000_000 * g.CFG.feeRate));
  assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', amount: 1_000_000 }, SUN).ok, false);
  const over = C.trade(g, pf, { id: s.id, side: 'buy', amount: 5_000_000 }, TUE);
  assert.equal(over.ok, false);
  assert.match(over.reason, /30%/);
  assert.equal(C.trade(g, pf, { id: 'nope', side: 'buy', amount: 1000 }, TUE).ok, false);
  assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', amount: -5 }, TUE).ok, false);
  for (const a of ['0x10', '1000', '1e3', ' 1000 ', [1000], true]) assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', amount: a }, TUE).ok, false, `금액 ${JSON.stringify(a)}`);
  assert.equal(C.trade(g, pf, { id: s.id, side: 'steal', amount: 5 }, TUE).ok, false);
  const sold = C.trade(g, ok.state, { id: s.id, side: 'sell', all: true }, TUE);
  assert.equal(sold.ok, true);
  assert.equal(Object.keys(sold.state.pos).length, 0);
});

test('1주 단위 주문: 수량 × 그 주 시세로 딱 그 수량을 사고팖', () => {
  const pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);
  const s = firstListed(g.LAST);
  const pr = g.M.price(s, g.LAST);
  const b = C.trade(g, pf, { id: s.id, side: 'buy', qty: 3 }, TUE);
  assert.equal(b.ok, true);
  assert.equal(b.fill.qty, 3);
  assert.equal(b.fill.amount, 3 * pr);
  assert.equal(b.state.cash, 10_000_000 - 3 * pr - Math.round(3 * pr * g.CFG.feeRate));
  const sold = C.trade(g, b.state, { id: s.id, side: 'sell', qty: 2 }, TUE);
  assert.equal(sold.ok, true);
  assert.equal(sold.state.pos[s.id].qty, 1);
  assert.equal(C.checkPortfolio(g, sold.state), null); // 1주 단위 기록도 서버 검사를 통과
  for (const bad of [0, -1, 1.5, '3', 1e10, true]) assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', qty: bad }, TUE).ok, false);
  assert.equal(C.trade(g, pf, { id: 'nope', side: 'buy', qty: 1 }, TUE).ok, false);
  assert.match(C.trade(g, pf, { id: s.id, side: 'buy', qty: Math.floor(5_000_000 / pr) }, TUE).reason, /30%/);
  assert.match(C.trade(g, pf, { id: s.id, side: 'buy', qty: 100000 }, TUE).reason, /현금/);
});

test('옮겨 온 기록 검사: 진짜 거래는 받고, 고친 값은 받지 않음', () => {
  let pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST - 3]);
  for (const w of [g.LAST - 3, g.LAST - 2, g.LAST - 1]) {
    const s = firstListed(w);
    const r = g.E.buy(g.M, pf, s.id, 500_000, w, 1);
    assert.equal(r.ok, true);
    r.fill.week = g.weeks[w];
    delete r.fill.w;
    pf = r.state;
  }
  assert.equal(C.checkPortfolio(g, pf), null);
  const richer = structuredClone(pf);
  richer.cash += 1_000_000;
  assert.equal(C.checkPortfolio(g, richer), 'cash');
  const cheap = structuredClone(pf);
  cheap.tx[0].price = Math.round(cheap.tx[0].price / 2);
  assert.equal(C.checkPortfolio(g, cheap), 'txMath');
  const more = structuredClone(pf);
  const id = Object.keys(more.pos)[0];
  more.pos[id].qty *= 2;
  assert.equal(C.checkPortfolio(g, more), 'posQty');
  const future = structuredClone(pf);
  future.tx[0].week = '2099-01-01';
  assert.equal(C.checkPortfolio(g, future), 'txWeek');
  assert.equal(C.checkPortfolio(g, { cash: 1 }), 'shape');
  // 서버가 다시 계산한 값을 저장 (기기가 보낸 다른 칸은 버림)
  const junk = structuredClone(pf);
  junk.tx[0].note = '<script>';
  const r = C.replay(g, junk);
  assert.equal(r.err, undefined);
  assert.equal(r.live.tx[0].note, undefined);
  assert.equal(r.tradeWeek, g.weeks[g.LAST - 1]);
  // 마지막 거래가 지난주라, 이번 주 결과의 AI 첫 답 배당은 서버가 마저 줌
  assert.ok(Math.abs(r.hold.c - (pf.cash + g.E.dividendOf(g.M, pf.pos, g.LAST).amount)) < 1e-6);
});

// 거래 기록을 사고팔기 규칙을 거치지 않고 직접 만들어 봄 (공격자가 올리는 기록)
function forge(startW, buys) {
  const pf = { cash: g.CFG.startCash, pos: {}, tx: [], startWeek: g.weeks[startW] };
  for (const [w, s, amount] of buys) {
    const price = g.M.price(s, w);
    const fee = Math.round(amount * g.CFG.feeRate);
    const qty = amount / price;
    pf.tx.push({ week: g.weeks[w], id: s.id, side: 'buy', amount, qty, price, fee, at: 1 });
    pf.cash -= amount + fee;
    const p = pf.pos[s.id] || { qty: 0, cost: 0 };
    p.qty += qty; p.cost += amount;
    pf.pos[s.id] = p;
  }
  return pf;
}

test('옮겨 온 기록 검사: 사고팔기 규칙(한 종목 30%, 상장 종목만)도 똑같이 봄', () => {
  const w = g.LAST - 1;
  const s = firstListed(w);
  assert.equal(C.checkPortfolio(g, forge(w, [[w, s, 2_000_000]])), null);
  assert.equal(C.checkPortfolio(g, forge(w, [[w, s, 9_000_000]])), 'txRule'); // 한 종목에 90%
  const unlisted = g.DATA.stocks.find((x) => g.M.price(x, w) && !g.M.isListed(x, w));
  assert.ok(unlisted, '상장 밖 종목이 데이터에 있어야 시험할 수 있음');
  assert.equal(C.checkPortfolio(g, forge(w, [[w, unlisted, 1_000_000]])), 'txRule');
});

test('거래 기록 한도', () => {
  const pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);
  pf.tx = new Array(C.MAX_TX).fill({});
  const r = C.trade(g, pf, { id: firstListed(g.LAST).id, side: 'buy', amount: 1000 }, TUE);
  assert.equal(r.ok, false);
  assert.match(r.reason, /처음부터 다시/);
});

test('잦은 요청 막기: IPv6는 /64로 묶음', () => {
  assert.equal(C.ipBucket('1.2.3.4'), '1.2.3.4');
  assert.equal(C.ipBucket('::ffff:1.2.3.4'), '1.2.3.4');
  assert.equal(C.ipBucket('2001:db8:abcd:12:1:2:3:4'), C.ipBucket('2001:db8:abcd:12::ffff'));
  assert.notEqual(C.ipBucket('2001:db8:abcd:12::1'), C.ipBucket('2001:db8:abcd:13::1'));
});

test('닉네임: 보이지 않는 글자를 지우고 12자까지', () => {
  assert.equal(C.cleanNick('  순위​탐험대  '), '순위탐험대');
  assert.equal(C.cleanNick('가나다라마바사아자차카타파하'), '가나다라마바사아자차카타');
  assert.equal(C.cleanNick('‮evil'), 'evil');
  assert.equal(C.cleanNick(null), '');
});

test('주간 순위: 그 주 수익률로만, 결과가 나온 뒤 들어온 사람은 그 주에서 뺌', () => {
  const w = g.LAST;
  const s = firstListed(w - 1);
  const mk = (startW, amount) => {
    let pf = g.E.newPortfolio(g.CFG, g.weeks[startW]);
    if (amount) pf = g.E.buy(g.M, pf, s.id, amount, w - 1, 1).state;
    return JSON.stringify(C.holdOf(pf));
  };
  const cashOnly = JSON.stringify(C.holdOf(g.E.newPortfolio(g.CFG, g.weeks[w - 1])));
  const rows = [
    { id: 'a', joined_week: g.weeks[w - 1], hold: mk(w - 1, 3_000_000), hold_prev: null, trade_week: g.weeks[w - 1] },
    { id: 'b', joined_week: g.weeks[w - 1], hold: mk(w - 1, 1_000_000), hold_prev: null, trade_week: g.weeks[w - 1] },
    { id: 'c', joined_week: g.weeks[w - 1], hold: cashOnly, hold_prev: null, trade_week: null },
    { id: 'd', joined_week: g.weeks[w], hold: mk(w - 1, 3_000_000), hold_prev: null, trade_week: g.weeks[w - 1] },
    // 이번 주에 다 팔았어도, 지난주 끝에 가진 것(hold_prev)으로 매김
    { id: 'e', joined_week: '2020-01-05', hold: cashOnly, hold_prev: mk(w - 1, 3_000_000), trade_week: g.weeks[w] },
  ];
  const R = C.weekRanking(g, rows, w);
  assert.deepEqual(R.list.map((e) => e.id).sort(), ['a', 'b', 'e']);
  assert.equal(R.list.find((e) => e.id === 'e').r, R.list.find((e) => e.id === 'a').r);
  assert.equal(R.list[0].nick, undefined); // 닉네임은 보여 줄 때 읽음
  const pr = g.M.price(s, w) / g.M.price(s, w - 1) - 1;
  const fee = Math.round(3_000_000 * g.CFG.feeRate);
  const a = R.list.find((e) => e.id === 'a');
  const da = Math.round(3_000_000 / g.M.price(s, w - 1) * g.M.dividend(s, w)); // 그 주 AI 첫 답 배당
  const expect = (10_000_000 - fee + 3_000_000 * pr + da) / (10_000_000 - fee) - 1;
  assert.ok(Math.abs(a.r - expect) < 1e-9, `${a.r} vs ${expect}`);
  if (pr > 0) assert.ok(['a', 'e'].includes(R.list[0].id));
  assert.equal(R.index, g.M.indexReturn(w));
});

/* ---------- AI 첫 답 배당 ---------- */
// 다음 주(w+1) 결과에서 AI가 첫 번째로 가장 많이 말한 w주 상장 종목 (배당이 생기는 종목)
const divStock = (w) => g.M.listed(w).filter((s) => g.M.firstCount(s, w + 1) > 0)
  .sort((a, b) => g.M.firstCount(b, w + 1) - g.M.firstCount(a, w + 1))[0];
const buyAt = (pf, s, amount, w) => {
  const r = g.E.buy(g.M, pf, s.id, amount, w, 1);
  assert.equal(r.ok, true, r.reason);
  r.fill.week = g.weeks[w];
  delete r.fill.w;
  return r.state;
};

test('AI 첫 답 배당: 그 주 AI가 첫 번째로 말한 횟수(함께 첫 번째는 나눠 셈) 1번마다 그 전 주 1주 값의 0.03%', () => {
  const w = g.LAST;
  const s = divStock(w - 1);
  assert.ok(s, '배당이 생기는 종목이 있어야 함');
  let cnt = 0;
  for (const q of g.DATA.questions) {
    for (const row of q.first ? q.first.m : []) {
      const v = row ? row[w] : null;
      if (v == null || v === -1) continue;
      const arr = Array.isArray(v) ? v : [v];
      for (const i of arr) if (q.first.e[i] && q.first.e[i].id === s.id && q.cat === s.cat) cnt += 1 / arr.length;
    }
  }
  assert.ok(cnt > 0 && Math.abs(g.M.firstCount(s, w) - cnt) < 1e-9);
  assert.ok(Math.abs(g.DATA.divCounts[g.weeks[w]][s.id] - cnt) < 1e-6, '배당 장부에 같은 횟수');
  assert.equal(g.CFG.divRate, 0.0003);
  assert.ok(Math.abs(g.M.dividend(s, w) - 0.0003 * cnt * g.M.price(s, w - 1)) < 1e-9);
  assert.equal(g.M.dividend(s, 0), 0);
  assert.equal(g.M.dividend(s, w + 1), 0); // 아직 재지 않은 주
});

test('AI 첫 답 배당 받기: 그 전 주가 끝날 때 가진 주식에, 한 번만, 예전 기록은 마지막 거래 주 다음부터', () => {
  const w0 = g.LAST - 3;
  const s = divStock(w0);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[w0]);
  pf = buyAt(pf, s, 2_000_000, w0);
  const qty = pf.pos[s.id].qty;
  const want = [w0 + 1, w0 + 2, w0 + 3].map((k) => Math.round(qty * g.M.dividend(s, k)));
  const r = g.E.payDividends(g.M, pf, g.LAST);
  assert.deepEqual(r.paid.map((d) => d.amount), want.filter((x) => x > 0));
  assert.equal(r.state.cash, pf.cash + want.reduce((a, b) => a + b, 0));
  assert.equal(r.state.divWeek, g.weeks[g.LAST]);
  assert.equal(g.E.dividendSum(g.M, r.state), want.reduce((a, b) => a + b, 0));
  assert.equal(g.E.payDividends(g.M, r.state, g.LAST).state, r.state); // 다시 불러도 그대로
  assert.equal(C.settle(g, r.state), r.state);
  const old = structuredClone(pf);
  delete old.divWeek; // 배당이 생기기 전 기록: 마지막 거래 주(w0) 다음부터
  assert.equal(g.E.payDividends(g.M, old, g.LAST).state.cash, r.state.cash);
  // 배당을 받지 않고 나중 주에 거래한 기록: 거래한 주까지는 받은 것으로 봄 (지난 주 배당을 지금 가진 주식으로 셈하지 않게)
  const late = buyAt(pf, firstListed(g.LAST - 1), 100_000, g.LAST - 1);
  const lr = g.E.payDividends(g.M, late, g.LAST);
  assert.deepEqual(lr.paid.map((d) => d.week), g.E.dividendOf(g.M, late.pos, g.LAST).amount > 0 ? [g.weeks[g.LAST]] : []);
});

test('옮겨 온 기록의 배당: 서버가 다시 계산해 맞을 때만 받고, 덜 받은 주는 서버가 마저 줌', () => {
  const w0 = g.LAST - 3;
  const s = divStock(w0);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[w0]);
  pf = buyAt(pf, s, 2_000_000, w0);
  pf = g.E.payDividends(g.M, pf, g.LAST - 1).state; // 화면: 그 전 주 결과까지 배당을 받고
  pf = buyAt(pf, firstListed(g.LAST - 1), 500_000, g.LAST - 1); // 그 주에 또 삼
  const honest = g.E.payDividends(g.M, pf, g.LAST).state;
  assert.ok(honest.div.length >= 2);
  const r = C.replay(g, honest);
  assert.equal(r.err, undefined);
  assert.ok(Math.abs(r.live.cash - honest.cash) < 1e-6);
  assert.deepEqual(r.live.div.map((d) => [d.week, d.amount]), honest.div.map((d) => [d.week, d.amount]));
  assert.equal(r.live.divWeek, g.weeks[g.LAST]);
  // 지난주 결과까지만 받은 기록: 이번 주 배당은 서버가 마저 줌
  const r2 = C.replay(g, pf);
  assert.equal(r2.err, undefined);
  assert.ok(Math.abs(r2.live.cash - honest.cash) < 1e-6);
  // 배당 금액을 고치면 거절
  const forged = structuredClone(honest);
  forged.div[0].amount += 10_000;
  forged.cash += 10_000;
  assert.equal(C.checkPortfolio(g, forged), 'divMath');
  // 받지 않은 배당을 현금에만 더하면 거절
  const richer = structuredClone(honest);
  richer.cash += 5_000;
  assert.equal(C.checkPortfolio(g, richer), 'cash');
  // 받았다고 확정하지 않은 주(divWeek 뒤)의 배당을 적으면 거절 (서버가 마저 줄 때 두 번 주게 되므로)
  const ahead = structuredClone(pf);
  ahead.div = structuredClone(honest.div);
  ahead.cash = honest.cash;
  assert.equal(C.checkPortfolio(g, ahead), 'divWeek');
  // 예전 기록(배당 칸 없음)도 받고, 마지막 거래 주 다음부터 서버가 줌
  const old = structuredClone(pf);
  old.cash -= g.E.dividendSum(g.M, pf);
  delete old.divWeek;
  delete old.div;
  const r3 = C.replay(g, old);
  assert.equal(r3.err, undefined);
  assert.equal(r3.live.cash, old.cash + g.E.dividendOf(g.M, old.pos, g.LAST).amount);
});

test('배당 장부: 장부에 있는 주는 장부대로(다시 받아도 그대로), 첫 답은 질문과 같은 업종 종목만 셈', () => {
  const w = g.LAST;
  const s = divStock(w - 1);
  const D2 = structuredClone(g.DATA);
  D2.divCounts = { [g.weeks[w]]: { [s.id]: 5 } };
  const M2 = g.E.createMarket(D2, g.CFG);
  assert.equal(M2.firstCount(s, w), 5);
  assert.ok(Math.abs(M2.dividend(s, w) - 0.0003 * 5 * M2.price(s, w - 1)) < 1e-9);
  assert.equal(M2.firstCount(s, w - 1), g.M.firstCount(s, w - 1)); // 장부에 없는 주는 질문 기록에서
  const other = g.DATA.stocks.find((x) => x.cat !== s.cat);
  const q = { cat: s.cat, first: { e: [{ id: s.id }, { id: other.id }], m: [[0], [1], [[0, 1]], [null], [-1]] } };
  const cnt = g.E.countFirsts([q], 0, g.M.stockById);
  assert.equal(cnt.get(s.id), 1.5); // 혼자 1번 + 함께 첫 번째 0.5번
  assert.equal(cnt.has(other.id), false); // 다른 업종 종목은 세지 않음
});

test('데이터에 없는 주가 적힌 기록: 두 번 주지 않고, divWeek를 뒤로 돌리지 않고, 멈추지 않음', () => {
  const w0 = g.LAST - 3;
  const s = divStock(w0);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[w0]);
  pf = buyAt(pf, s, 2_000_000, w0);
  const paid = g.E.payDividends(g.M, pf, g.LAST).state;
  const newer = structuredClone(paid);
  newer.divWeek = at(7).toISOString().slice(0, 10); // 더 새 데이터로 받은 기록 (최근 측정 주 다음 일요일)
  assert.equal(g.E.payDividends(g.M, newer, g.LAST).state, newer);
  const older = g.E.payDividends(g.M, paid, g.LAST - 1); // 예전 데이터로 연 화면
  assert.equal(older.paid.length, 0);
  assert.equal(older.state.divWeek, g.weeks[g.LAST]);
  const gone = { cash: 1_000_000, pos: { [s.id]: { qty: 10, cost: 100_000 } }, tx: [], startWeek: '2020-01-05', divWeek: '2020-01-05' };
  const want = [];
  for (let k = 1; k <= g.LAST; k++) { const a = g.E.dividendOf(g.M, gone.pos, k).amount; if (a > 0) want.push(a); }
  const rg = g.E.payDividends(g.M, gone, g.LAST); // 시작 주가 데이터 목록에서 빠질 만큼 오래된 기록
  assert.ok(want.length > 0);
  assert.deepEqual(rg.paid.map((d) => d.amount), want);
  assert.equal(rg.state.divWeek, g.weeks[g.LAST]);
});

test('기기가 서버보다 새 데이터로 받은 배당: 거절하지 않고, 서버가 그 주 데이터를 받으면 같은 금액을 줌', () => {
  const w0 = g.LAST - 3;
  const s = divStock(w0);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[w0]);
  pf = buyAt(pf, s, 2_000_000, w0);
  const dev = g.E.payDividends(g.M, pf, g.LAST).state;
  const lastAmt = g.E.dividendOf(g.M, pf.pos, g.LAST).amount;
  assert.ok(lastAmt > 0);
  const r = C.replay(g, dev, { lastWeek: g.LAST - 1 }); // 서버 데이터가 한 주 늦음
  assert.equal(r.err, undefined);
  assert.equal(r.live.divWeek, g.weeks[g.LAST - 1]);
  assert.ok(Math.abs(r.live.cash - (dev.cash - lastAmt)) < 1e-6);
  const later = g.E.payDividends(g.M, r.live, g.LAST).state; // 서버가 새 주 데이터를 받은 뒤
  assert.ok(Math.abs(later.cash - dev.cash) < 1e-6);
  assert.deepEqual(later.div.map((d) => [d.week, d.amount]), dev.div.map((d) => [d.week, d.amount]));
  const twice = structuredClone(dev);
  twice.div.push(structuredClone(twice.div[twice.div.length - 1])); // 같은 주를 두 번 적으면 거절
  assert.equal(C.checkPortfolio(g, twice, { lastWeek: g.LAST - 1 }), 'divShape');
});

test('주간 순위 수익률에 그 주 AI 첫 답 배당이 들어감 (배당을 받기 전 내역이든 받은 뒤 내역이든 같게)', () => {
  const w = g.LAST;
  const s = divStock(w - 1);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[w - 1]);
  pf = buyAt(pf, s, 3_000_000, w - 1);
  const qty = pf.pos[s.id].qty;
  const D = Math.round(qty * g.M.dividend(s, w));
  assert.ok(D > 0);
  const v0 = pf.cash + qty * g.M.price(s, w - 1);
  const v1 = pf.cash + qty * g.M.price(s, w) + D;
  const before = C.holdReturn(g, C.holdOf(pf), w);
  const after = C.holdReturn(g, C.holdOf(C.settle(g, pf)), w);
  assert.ok(Math.abs(before - (v1 / v0 - 1)) < 1e-12, `${before} vs ${v1 / v0 - 1}`);
  assert.ok(Math.abs(after - before) < 1e-12, `${after} vs ${before}`);
  // AI 지수도 배당을 넣은 수익률
  const L0 = g.M.listed(w - 1);
  const idx = L0.reduce((a, x) => {
    const p0 = g.M.price(x, w - 1), p1 = g.M.price(x, w);
    return a + (p0 && p1 ? (p1 + g.M.dividend(x, w)) / p0 - 1 : 0);
  }, 0) / L0.length;
  assert.ok(Math.abs(g.M.indexReturn(w) - idx) < 1e-12);
});

/* ---------- 평일 실시간 값으로 체결 (사는 만큼 오르고 파는 만큼 내림) ---------- */
const LR = g.E.curve.rules(g.CFG);
const L = (x0) => ({ x0, R: LR });
const newPf = () => g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);

test('실시간 값: 거래가 없으면 1분마다만 기준가 쪽으로 돌아감 (3시간이면 절반)', () => {
  const { decay } = g.E.curve;
  assert.equal(decay(0.05, 59_999, LR), 0.05); // 1분 안에는 그대로라 사기 창에 보인 값으로 체결
  assert.ok(decay(0.05, 60_000, LR) < 0.05);
  assert.equal(decay(0.05, 60_000, LR), decay(0.05, 119_999, LR));
  assert.ok(Math.abs(decay(0.05, 180 * 60_000, LR) - 0.025) < 1e-12);
  assert.equal(decay(0.05, -5, LR), 0.05); // 기기 시계가 조금 뒤여도 그대로
});

test('실시간 체결: 사기 창에 보인 금액(quote) 그대로 체결하고, 수량으로 사면 딱 그 수량', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  for (const x0 of [0, 0.03, -0.04]) {
    const pf = newPf();
    const q = g.E.quote(g.M, pf, s.id, 'buy', { qty: 7 }, g.LAST, L(x0));
    assert.equal(q.ok, true);
    assert.ok(Number.isInteger(q.amount), '수량으로 살 때 금액은 원 단위');
    const r = C.trade(g, pf, { id: s.id, side: 'buy', qty: 7, px: q.price }, TUE, L(x0));
    assert.equal(r.ok, true);
    assert.equal(r.fill.qty, 7);
    assert.equal(r.fill.amount, q.amount);
    assert.equal(r.fill.fee, q.fee);
    assert.equal(r.state.cash, pf.cash - q.amount - q.fee);
    assert.equal(r.x1, q.x1);
    // 사는 만큼 값이 오르고, 1주 평균 가격은 출발 값과 끝 값 사이
    assert.ok(q.x1 > x0 && q.price > B * (1 + x0) && q.price < B * (1 + q.x1));
    const qa = g.E.quote(g.M, pf, s.id, 'buy', { amount: 1_234_567 }, g.LAST, L(x0));
    const ra = C.trade(g, pf, { id: s.id, side: 'buy', amount: 1_234_567, px: qa.price }, TUE, L(x0));
    assert.equal(ra.fill.amount, 1_234_567);
    assert.equal(ra.fill.qty, qa.qty);
    assert.equal(ra.state.cash, pf.cash - 1_234_567 - qa.fee);
    // 팔기: 수량, 전부. 산 만큼 다 팔면 값이 출발한 자리로 돌아옴
    const qs = g.E.quote(g.M, r.state, s.id, 'sell', { qty: 3 }, g.LAST, L(r.x1));
    const rs = C.trade(g, r.state, { id: s.id, side: 'sell', qty: 3, px: qs.price }, TUE, L(r.x1));
    assert.equal(rs.fill.qty, 3);
    assert.ok(Math.abs(rs.state.cash - (r.state.cash + qs.amount - qs.fee)) < 1e-6);
    const qall = g.E.quote(g.M, rs.state, s.id, 'sell', { all: true }, g.LAST, L(rs.x1));
    const rall = C.trade(g, rs.state, { id: s.id, side: 'sell', all: true, px: qall.price }, TUE, L(rs.x1));
    assert.equal(Object.keys(rall.state.pos).length, 0);
    assert.ok(Math.abs(rall.x1 - x0) < 1e-12, `${rall.x1} vs ${x0}`);
  }
});

test('혼자 사고팔아 돈을 벌 수 없음: 바로 되팔면 수수료만 빠지고, 기다렸다 팔면 더 잃음', () => {
  const s = firstListed(g.LAST);
  const { decay } = g.E.curve;
  const pf = newPf();
  const b = C.trade(g, pf, { id: s.id, side: 'buy', amount: 2_000_000 }, TUE, L(0));
  const now = C.trade(g, b.state, { id: s.id, side: 'sell', all: true }, TUE, L(b.x1));
  assert.ok(Math.abs(now.fill.amount - 2_000_000) <= 1, `바로 되판 금액 ${now.fill.amount}`);
  assert.ok(Math.abs(now.state.cash - (pf.cash - b.fill.fee - now.fill.fee)) < 1e-6);
  const later = C.trade(g, b.state, { id: s.id, side: 'sell', all: true }, TUE, L(decay(b.x1, 30 * 60_000, LR)));
  assert.ok(later.state.cash < now.state.cash, '30분 뒤에 팔면 더 적게 받음');
  // 잘게 여러 번 사고팔아도 현금이 늘지 않음
  let st = pf;
  let x = 0;
  for (let i = 0; i < 20; i++) {
    const r1 = C.trade(g, st, { id: s.id, side: 'buy', amount: 100_000 + i * 7_919 }, TUE, L(x));
    const r2 = C.trade(g, r1.state, { id: s.id, side: 'sell', all: true }, TUE, L(r1.x1));
    assert.ok(r2.state.cash < st.cash);
    st = r2.state;
    x = r2.x1;
  }
});

test('혼자 움직일 수 있는 값: 한 종목 30% 한도라 약 3%까지, 한도는 기준가로 잼', () => {
  const s = firstListed(g.LAST);
  const pf = newPf();
  const lim = g.E.buyLimit(g.M, pf, s.id, g.LAST, L(0));
  const r = C.trade(g, pf, { id: s.id, side: 'buy', amount: lim.amount }, TUE, L(0));
  assert.equal(r.ok, true);
  assert.ok(r.x1 > 0.02 && r.x1 <= 0.031, `혼자 올린 값 ${r.x1}`);
  const B = g.M.price(s, g.LAST);
  const qMax = Math.floor((g.CFG.maxWeight * g.E.totalValue(g.M, pf, g.LAST)) / B);
  assert.equal(g.E.quote(g.M, pf, s.id, 'buy', { qty: qMax }, g.LAST, L(0.05)).ok, true);
  const over = g.E.quote(g.M, pf, s.id, 'buy', { qty: qMax + 1 }, g.LAST, L(0.05));
  assert.equal(over.ok, false);
  assert.match(over.reason, /30%/);
  assert.ok(over.amount > 0 && over.qty === qMax + 1, '한도를 넘어도 금액은 계산해 줌(사기 창에 보여 주려고)');
  const poor = g.E.quote(g.M, pf, s.id, 'buy', { amount: 20_000_000 }, g.LAST, L(0));
  assert.equal(poor.ok, false);
  assert.match(poor.reason, /현금/);
});

test('그사이 값이 바뀌면 거절: 보인 1주 평균 가격보다 1% 넘게 나쁘면 다시 확인, 좋아지면 체결', () => {
  const s = firstListed(g.LAST);
  const pf = newPf();
  const q = g.E.quote(g.M, pf, s.id, 'buy', { qty: 5 }, g.LAST, L(0));
  const up = C.trade(g, pf, { id: s.id, side: 'buy', qty: 5, px: q.price }, TUE, L(0.02)); // 다른 참가자가 2% 올려 놓음
  assert.equal(up.ok, false);
  assert.equal(up.status, 409);
  assert.equal(up.code, 'moved');
  assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', qty: 5, px: q.price }, TUE, L(0.005)).ok, true);
  assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', qty: 5, px: q.price }, TUE, L(-0.03)).ok, true);
  const held = C.trade(g, pf, { id: s.id, side: 'buy', qty: 5 }, TUE, L(0)).state;
  const qs = g.E.quote(g.M, held, s.id, 'sell', { all: true }, g.LAST, L(0));
  assert.equal(C.trade(g, held, { id: s.id, side: 'sell', all: true, px: qs.price }, TUE, L(-0.02)).code, 'moved');
  assert.equal(C.trade(g, held, { id: s.id, side: 'sell', all: true, px: qs.price }, TUE, L(0.02)).ok, true);
  for (const bad of [-1, 0, '100', NaN, Infinity]) assert.equal(C.trade(g, pf, { id: s.id, side: 'buy', qty: 1, px: bad }, TUE, L(0)).status, 400, `px ${bad}`);
});

test('차트 흐름: 거래가 쉬지 않고 이어져도 1분에 한 점, 화면 쪽 저장소와 서버 SQL이 같은 점을 만듦', async () => {
  const { createRequire } = await import('node:module');
  const { readFileSync } = await import('node:fs');
  const { DatabaseSync } = await import('node:sqlite');
  const LV = createRequire(import.meta.url)('../../js/live.js');
  const g = C.makeGame(D);
  const s = g.M.listed(g.LAST)[0];
  const B = g.M.price(s, g.LAST);
  const week = g.weeks[g.LAST];
  const t0 = Date.parse(week + 'T00:00:00+09:00') + 86400000 + 9 * 3600000 + 15000; // 월요일 9:00:15
  // 30초마다 2시간 (240번), 오르내리며
  const trades = [];
  let x = 0;
  for (let i = 0; i < 240; i++) { x += i % 3 === 2 ? -0.002 : 0.003; trades.push([t0 + i * 30000, Math.round(x * 1e6) / 1e6]); }
  // 같은 밀리초에 세 번: 나중에 들어온 값이 그 분의 값
  const tie = t0 + 240 * 30000 + 5000;
  trades.push([tie, 0.01], [tie, 0.02], [tie, 0.015]);
  const at = tie;
  const mk = () => { const st = LV.createStore({ M: g.M, CFG: g.CFG, now: () => at }); st.setStatus('live', 'server'); return st; };

  // 이 기기: 거래를 하나씩 받음
  const local = mk();
  trades.forEach(([t, v], i) => local.sync(s.id, v, t, 1, i + 1));
  assert.notEqual(local.series(s, [t0 + 3600000 + 1000])[0].v, B, '1시간 뒤에도 그때 값이 보임 (하루가 한 점으로 뭉치지 않음)');

  // 서버: 같은 거래를 live_ev에 넣고 GET /api/live/hist의 SQL로 읽음
  const db = new DatabaseSync(':memory:');
  const mig = readFileSync(new URL('../migrations/0002_live.sql', import.meta.url), 'utf8');
  db.exec(mig.match(/CREATE TABLE live_ev[\s\S]*?\);/)[0]);
  db.exec(mig.match(/CREATE INDEX live_ev_stock[^;]*;/)[0]);
  const ins = db.prepare('INSERT INTO live_ev (id, week, t, x, side) VALUES (?, ?, ?, ?, 1)');
  for (const [t, v] of trades) ins.run(s.id, week, t, v);
  ins.run('other', week, t0 + 1000, 0.5); // 다른 종목
  ins.run(s.id, g.weeks[g.LAST - 1], t0 + 2000, 0.5); // 지난주
  const rows = db.prepare(C.LIVE_HIST_SQL).all(week, s.id).map((r) => [r.t, r.x, r.c]);
  assert.equal(rows.length, 121, '2시간 = 120분, 그리고 같은 밀리초 세 번이 든 1분');
  assert.ok(rows.slice(0, 120).every((r) => r[2] === 2), '1분마다 거래 2번');
  assert.deepEqual(rows[120], [tie, 0.015, 3], '같은 시각이면 나중에 들어온 값');
  for (let i = 1; i < rows.length; i++) assert.ok(rows[i][0] > rows[i - 1][0], '시각 순서');

  // 서버 흐름을 받은 기기(지금 값을 받고 흐름으로 바꿈) = 거래를 하나씩 받은 기기: 1분마다 같은 값
  const remote = mk();
  const [lt, lx] = trades[trades.length - 1];
  remote.sync(s.id, lx, lt, 1, trades.length);
  remote.setHistory(s.id, rows);
  const probe = [];
  for (let t = t0 - 60000; t <= tie + 3 * 3600000; t += 60000) probe.push(t);
  assert.deepEqual(remote.series(s, probe), local.series(s, probe), '서버 흐름으로 그린 차트 = 이 기기가 쌓은 차트');
  const hour = 3600000;
  assert.deepEqual(remote.candles(s, t0 - 15000, tie + hour, 5 * 60000), local.candles(s, t0 - 15000, tie + hour, 5 * 60000), '5분 봉도 같음');
});

test('현금은 0 아래로 가지 않음: 원 아래 끝수가 있는 현금으로 "최대"를 사도, 실시간이든 그 주 시세든', () => {
  const g = C.makeGame(D);
  const R = g.E.curve.rules(g.CFG);
  const L = g.M.listed(g.LAST);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  let n = 0;
  for (let i = 0; i < 10000; i++) {
    const s = L[Math.floor(rnd() * L.length)];
    const big = L[(L.indexOf(s) + 1) % L.length];
    const cash = 1000 + rnd() * 3_000_000; // 예전 엔진에서 판 뒤처럼 원 아래 끝수가 있는 현금
    const pf = { cash, pos: { [big.id]: { qty: (cash * 20) / g.M.price(big, g.LAST), cost: 1 } }, tx: [], startWeek: g.weeks[g.LAST] };
    const live = rnd() < 0.5 ? null : { x0: (rnd() - 0.5) * 0.2, R };
    const lim = g.E.buyLimit(g.M, pf, s.id, g.LAST, live);
    if (!(lim.amount > 0)) continue;
    const r = g.E.buy(g.M, pf, s.id, lim.amount, g.LAST, 1, { live });
    assert.equal(r.ok, true, `최대 금액은 살 수 있어야 함 (${s.id}, 현금 ${cash})`);
    assert.ok(r.state.cash >= 0, `현금 ${r.state.cash} (${s.id}, 현금 ${cash}, ${lim.amount} + ${r.fill.fee})`);
    n++;
  }
  assert.ok(n > 9000);
  // 1원이라도 넘으면 거절
  const s = L[3];
  const pf = { cash: 100_000.4, pos: { [L[4].id]: { qty: 2_000_000 / g.M.price(L[4], g.LAST), cost: 1 } }, tx: [], startWeek: g.weeks[g.LAST] };
  const lim = g.E.buyLimit(g.M, pf, s.id, g.LAST, null);
  assert.ok(lim.amount < lim.room, '현금이 먼저 걸리는 경우');
  const q = g.E.quote(g.M, pf, s.id, 'buy', { amount: lim.amount + 1 }, g.LAST, null);
  assert.equal(q.ok, false);
  assert.match(q.reason, /현금/);
});

test('팔면 현금이 정확히 판 금액 - 수수료만큼 늘고, 판 금액은 원 단위 (보인 금액 = 기록 = 현금)', () => {
  const g = C.makeGame(D);
  const R = g.E.curve.rules(g.CFG);
  const s = g.M.listed(g.LAST)[5];
  for (const x0 of [null, 0.031, -0.047]) {
    const live = x0 == null ? null : { x0, R };
    let pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);
    pf = g.E.buy(g.M, pf, s.id, 1_234_567, g.LAST, 1, { live }).state; // 금액으로 사서 수량에 소수
    for (const spec of [{ qty: 3 }, { amount: 100_001 }, { all: true }]) {
      const q = g.E.quote(g.M, pf, s.id, 'sell', spec, g.LAST, live);
      const r = g.E.sell(g.M, pf, s.id, spec.all ? null : spec.amount, g.LAST, 1, { qty: spec.qty, live });
      assert.equal(r.ok, true);
      assert.ok(Number.isInteger(r.fill.amount), `판 금액 ${r.fill.amount}`);
      assert.equal(r.fill.amount, q.amount, '창에 보인 금액 = 기록');
      assert.equal(r.state.cash - pf.cash, r.fill.amount - r.fill.fee, '현금 = 판 금액 - 수수료');
      assert.ok(Number.isInteger(r.state.cash), `현금 ${r.state.cash}`);
      pf = r.state;
    }
  }
});

test('예전 엔진 기록(팔 때 원 아래 끝수가 현금에 남음)도 옮길 수 있고, 순위에서 빠지지 않음', () => {
  const g = C.makeGame(D);
  const L = g.M.listed(g.LAST);
  let pf = g.E.newPortfolio(g.CFG, g.weeks[g.LAST]);
  let sells = 0;
  for (let i = 0; i < 12; i++) {
    const s = L[10 + i];
    pf = g.E.buy(g.M, pf, s.id, 333_333, g.LAST, 1).state;
    pf = g.E.sell(g.M, pf, s.id, 111_111, g.LAST, 1).state;
    sells++;
  }
  const rec = structuredClone(pf);
  for (const t of rec.tx) { t.week = g.weeks[g.LAST]; delete t.w; }
  rec.cash += 0.45 * sells; // 팔기마다 원 아래 끝수 (예전 엔진)
  assert.equal(C.checkPortfolio(g, rec), null, '팔기마다 0.5원까지는 받아 줌');
  rec.cash += 3 + 0.1 * sells;
  assert.equal(C.checkPortfolio(g, rec), 'cash', '그보다 많이 다르면 거절');
  const h = { c: -0.3, q: { [L[0].id]: 10 } };
  assert.notEqual(C.holdReturn(g, h, g.LAST), null, '현금 -0.3원(예전 반올림 끝수)이어도 순위에 듦');
  assert.equal(C.holdReturn(g, { c: -5, q: h.q }, g.LAST), null);
});

test('차트 거래 수: 흐름을 먼저 받고 같은 거래를 지금 값으로 나중에 받아도 두 번 세지 않음', async () => {
  const { createRequire } = await import('node:module');
  const LV = createRequire(import.meta.url)('../../js/live.js');
  const g = C.makeGame(D);
  const s = g.M.listed(g.LAST)[0];
  const t0 = Date.parse(g.weeks[g.LAST] + 'T00:00:00+09:00') + 86400000 + 9 * 3600000;
  const st = LV.createStore({ M: g.M, CFG: g.CFG, now: () => t0 + 600000 });
  st.setStatus('live', 'server');
  st.sync(s.id, 0.01, t0 + 5000, 1, 1);                            // 첫 거래를 받음
  st.setHistory(s.id, [[t0 + 20000, 0.02, 2]]);                    // 흐름을 받는 사이 두 번째 거래가 들어옴 (서버는 1분에 한 점: 마지막 값, 거래 2번)
  st.sync(s.id, 0.02, t0 + 20000, 2, 2);                           // 그 거래를 지금 값으로 나중에 받음
  const c = st.candles(s, t0, t0 + 60000, 60000);
  assert.equal(c[0].n, 2, '1분 봉 거래 수 = 실제 거래 2번');
  assert.equal(st.x(s.id, t0 + 30000), 0.02);
  st.sync(s.id, 0.03, t0 + 30000, 2, 3);                           // 새 거래는 그대로 더함
  assert.equal(st.candles(s, t0, t0 + 60000, 60000)[0].n, 3);
});

/* ---------- 걸어 두는 주문: 지정가, 예약 ---------- */
const O = g.E.orders;
const WK = g.weeks[g.LAST];
const place = (pf, req, now = TUE, oid = 'o' + Math.random().toString(36).slice(2, 10)) => C.placeOrder(g, pf, req, now, oid);
const bought = (qty) => C.trade(g, newPf(), { id: firstListed(g.LAST).id, side: 'buy', qty }, TUE, L(0)).state;

test('지정가 걸기: 수량·가격을 숫자로만 받고, 이번 주에 닿을 수 없는 가격은 받지 않음', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  const pf = newPf();
  const ok = place(pf, { kind: 'limit', side: 'buy', id: s.id, qty: 3, px: Math.round(B * 0.97) });
  assert.equal(ok.ok, true);
  assert.equal(ok.order.week, WK);
  assert.equal(ok.order.until, SUN0, '이번 주 장이 끝나는 일요일 0시까지');
  assert.equal(ok.state.orders.length, 1);
  assert.equal(ok.state.cash, pf.cash, '현금은 그대로 두고 묶기만 함');
  for (const qty of [0, -1, 1.5, '3', 1e10, true, null]) assert.equal(place(pf, { kind: 'limit', side: 'buy', id: s.id, qty, px: B }).status, 400, `qty ${qty}`);
  for (const px of [0, -1, 1.5, '100', NaN, Infinity, null]) assert.equal(place(pf, { kind: 'limit', side: 'buy', id: s.id, qty: 1, px }).status, 400, `px ${px}`);
  assert.match(place(pf, { kind: 'limit', side: 'buy', id: s.id, qty: 1, px: Math.floor(B * 0.85) }).reason, /아래로 내려가지 않아요/);
  assert.match(place(pf, { kind: 'limit', side: 'buy', id: s.id, qty: 1, px: Math.ceil(B * 1.15) }).reason, /오르지 않아요/);
  assert.equal(place(pf, { kind: 'limit', side: 'sell', id: s.id, qty: 1, px: B }).ok, false, '없는 종목은 팔기 주문도 못 함');
  assert.equal(place(pf, { kind: 'market', side: 'buy', id: s.id, qty: 1, px: B }).ok, false);
  assert.equal(place(pf, { kind: 'limit', side: 'buy', id: 'nope', qty: 1, px: B }).ok, false);
  // 일요일: 지정가는 못 걸고 예약은 걸 수 있음
  const sun = place(pf, { kind: 'limit', side: 'buy', id: s.id, qty: 1, px: B }, SUN);
  assert.equal(sun.status, 409);
  assert.equal(sun.code, 'closed');
  assert.equal(place(pf, { kind: 'next', side: 'buy', id: s.id, amount: 500_000 }, SUN).ok, true);
  assert.equal(place(pf, { kind: 'next', side: 'buy', id: s.id, amount: 500_000 }, LATE_MON).ok, true, '결과를 기다리는 동안에도 예약은 됨');
  for (const amount of [0, -5, '1000', NaN, 1e13]) assert.equal(place(pf, { kind: 'next', side: 'buy', id: s.id, amount }).ok, false, `amount ${amount}`);
});

test('묶어 두기: 걸어 둔 사기 주문의 현금, 팔기 주문의 수량은 다른 주문·사고팔기에 못 씀', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  const px = Math.round(B * 0.98);
  const fee = g.CFG.feeRate;
  const a = place(newPf(), { kind: 'limit', side: 'buy', id: s.id, qty: 50, px });
  const need = 50 * px + Math.round(50 * px * fee);
  assert.equal(O.held(g.M, a.state).cash, need);
  const lim = g.E.buyLimit(g.M, a.state, s.id, g.LAST, L(0));
  assert.ok(lim.cash <= a.state.cash - need, '살 수 있는 현금에서 묶인 현금을 뺌');
  // 다른 종목을 남은 현금보다 많이 사려 하면 묶인 현금 때문이라고 알려 줌
  const other = g.M.listed(g.LAST)[1];
  const amt = Math.floor((a.state.cash - need / 2) / (1 + fee)); // 묶인 현금이 없으면 살 수 있는 금액
  const big = place(a.state, { kind: 'next', side: 'buy', id: other.id, amount: amt });
  assert.equal(big.ok, false);
  assert.match(big.reason, /묶인 현금/);
  const q = g.E.quote(g.M, a.state, other.id, 'buy', { amount: a.state.cash - need + 1000 }, g.LAST, L(0));
  assert.equal(q.ok, false);
  assert.match(q.reason, /묶인 현금/);
  // 같은 종목: 걸어 둔 지정가 사기 수량도 비중 한도에 넣음
  const room = g.CFG.maxWeight * g.E.totalValue(g.M, a.state, g.LAST);
  const more = Math.floor(room / B) - 50 + 1;
  assert.match(place(a.state, { kind: 'limit', side: 'buy', id: s.id, qty: more, px }).reason, /30%/);
  assert.equal(place(a.state, { kind: 'limit', side: 'buy', id: s.id, qty: more - 1, px }).ok, true);
  // 팔기: 10주 가진 사람이 6주 팔기 주문을 걸면 4주만 더 팔 수 있음, '전부'도 4주
  const h = bought(10);
  const sOrd = place(h, { kind: 'limit', side: 'sell', id: s.id, qty: 6, px: Math.round(B * 1.02) });
  assert.equal(sOrd.ok, true);
  assert.match(g.E.quote(g.M, sOrd.state, s.id, 'sell', { qty: 5 }, g.LAST, L(0)).reason, /묶인 수량/);
  assert.equal(g.E.quote(g.M, sOrd.state, s.id, 'sell', { all: true }, g.LAST, L(0)).qty, 4);
  assert.match(place(sOrd.state, { kind: 'next', side: 'sell', id: s.id, qty: 5 }).reason, /묶인 수량/);
  const rest = place(sOrd.state, { kind: 'next', side: 'sell', id: s.id, all: true });
  assert.equal(rest.order.qty, 4);
  assert.match(g.E.quote(g.M, rest.state, s.id, 'sell', { all: true }, g.LAST, L(0)).reason, /모두 걸어 둔 팔기 주문에 묶여/);
  // 사고팔기를 해도 걸어 둔 주문은 그대로 남음
  const t2 = C.trade(g, a.state, { id: other.id, side: 'buy', qty: 1 }, TUE, L(0));
  assert.equal(t2.ok, true);
  assert.deepEqual(t2.state.orders, a.state.orders);
});

test('지정가 체결: 1주 평균 가격이 정한 값에 닿을 때만, 정한 수량을 한 번에 (사는 만큼 오르는 값까지 넣어서)', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  const px = Math.round(B * 1.01);
  const a = place(newPf(), { kind: 'limit', side: 'buy', id: s.id, qty: 40, px }, TUE, 'b1');
  const o = a.state.orders[0];
  assert.equal(O.ready(g.M, o, g.LAST, L(0.03)), false, '지금 값이 더 높으면 기다림');
  assert.equal(C.fillOrder(g, a.state, 'b1', TUE, L(0.03)).wait, true);
  // 값이 1%에 딱 닿아도 40주를 사면 평균이 1%를 넘으니 아직 아님
  assert.equal(O.ready(g.M, o, g.LAST, L(0.01)), false);
  const r = C.fillOrder(g, a.state, 'b1', TUE, L(0));
  assert.equal(r.ok, true);
  assert.equal(r.fill.qty, 40);
  assert.equal(r.fill.oid, 'b1');
  assert.equal(r.fill.kind, 'limit');
  assert.ok(r.fill.price <= px, `평균 ${r.fill.price} ≤ ${px}`);
  assert.equal(r.state.cash, a.state.cash - r.fill.amount - r.fill.fee);
  assert.equal((r.state.orders || []).length, 0);
  assert.equal(r.state.orderLog.at(-1).end, 'filled');
  assert.equal(O.held(g.M, r.state).cash, 0, '체결되면 묶인 현금이 풀림');
  assert.equal(C.fillOrder(g, r.state, 'b1', TUE, L(0)).gone, true, '같은 주문을 두 번 체결하지 않음');
  assert.equal(C.fillOrder(g, a.state, 'b1', SUN, L(0)).wait, true, '휴장일에는 체결하지 않음');
  // 팔기: 평균이 정한 값 이상일 때
  const h = bought(30);
  const sp = Math.round(B * 1.02);
  const sOrd = place(h, { kind: 'limit', side: 'sell', id: s.id, qty: 30, px: sp }, TUE, 's1');
  assert.equal(C.fillOrder(g, sOrd.state, 's1', TUE, L(0.02)).wait, true, '30주를 팔면 평균이 2% 아래');
  const rs = C.fillOrder(g, sOrd.state, 's1', TUE, L(0.03));
  assert.equal(rs.ok, true);
  assert.ok(rs.fill.price >= sp);
  assert.ok(!rs.state.pos[s.id], '30주 다 팔림');
  assert.ok(Math.abs(rs.state.cash - (h.cash + rs.fill.amount - rs.fill.fee)) < 1e-6);
});

test('지정가는 이번 주 장이 끝나면(일요일 0시) 저절로 끝나고, 취소하면 묶인 것이 바로 풀림', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  const a = place(newPf(), { kind: 'limit', side: 'buy', id: s.id, qty: 5, px: Math.round(B * 0.95) }, TUE, 'e1');
  const b = place(a.state, { kind: 'next', side: 'buy', id: s.id, amount: 100_000 }, TUE, 'n1');
  const end = SUN0;
  assert.equal(C.expireOrders(g, b.state, end - 1), null);
  const x = C.expireOrders(g, b.state, end);
  assert.deepEqual(x.gone, ['e1'], '예약은 남음');
  assert.equal(x.state.orders.length, 1);
  assert.equal(x.state.orderLog.at(-1).end, 'expired');
  const c = C.closeOrder(g, b.state, 'n1', 'cancelled', TUE.getTime());
  assert.equal(c.orders.length, 1);
  assert.equal(c.orderLog.at(-1).end, 'cancelled');
  assert.equal(O.held(g.M, c).cash, 5 * Math.round(B * 0.95) + Math.round(5 * Math.round(B * 0.95) * g.CFG.feeRate));
  assert.equal(C.closeOrder(g, c, 'n1', 'cancelled', TUE.getTime()), null, '이미 끝난 주문');
  // 지난주에 건 지정가는 새 주가 되면 끝남
  const old = { ...a.state, orders: a.state.orders.map((o) => ({ ...o, week: g.weeks[g.LAST - 1] })) };
  assert.deepEqual(C.expireOrders(g, old, TUE.getTime()).gone, ['e1']);
});

test('예약: 다음 결과가 나온 뒤 첫 장에 그때 값으로 체결 (먼저 건 것부터), 그 전에는 기다림', () => {
  const s = firstListed(g.LAST);
  const h = bought(10);
  const a = place(h, { kind: 'next', side: 'buy', id: s.id, amount: 300_000 }, TUE, 'n1');
  const b = place(a.state, { kind: 'next', side: 'sell', id: s.id, qty: 4 }, TUE, 'n2');
  assert.equal(C.fillOrder(g, b.state, 'n1', TUE, L(0)).wait, true, '이번 주에는 체결하지 않음');
  // 지난주에 건 것으로 바꿔 봄 = 새 결과가 나온 뒤
  const lastWeek = { ...b.state, orders: b.state.orders.map((o) => ({ ...o, week: g.weeks[g.LAST - 1] })) };
  assert.equal(C.fillOrder(g, lastWeek, 'n1', SUN, L(0)).wait, true, '휴장일에는 기다림');
  const r = C.fillOrder(g, lastWeek, 'n1', TUE, L(0));
  assert.equal(r.ok, true);
  assert.equal(r.fill.amount, 300_000);
  assert.equal(r.fill.kind, 'next');
  const run = O.run(g.M, lastWeek, g.LAST, TUE.getTime(), WK, true, () => L(0));
  assert.deepEqual(run.events.map((e) => [e.type, e.order.oid]), [['filled', 'n1'], ['filled', 'n2']]);
  assert.equal((run.state.orders || []).length, 0);
  assert.ok(Math.abs(run.state.pos[s.id].qty - (10 + r.fill.qty - 4)) < 1e-9);
  const closed = O.run(g.M, lastWeek, g.LAST, SUN.getTime(), WK, false, () => L(0));
  assert.equal(closed.events.length, 0, '장이 닫혀 있으면 그대로');
});

test('주문 여러 개: 사기는 높은 가격부터, 체결할 때마다 값이 움직인 채로 다음 주문을 봄, 못 하는 주문은 이유와 함께 끝냄', () => {
  const s = firstListed(g.LAST);
  const B = g.M.price(s, g.LAST);
  let st = newPf();
  st = place(st, { kind: 'limit', side: 'buy', id: s.id, qty: 30, px: Math.round(B * 1.005) }, TUE, 'lo').state;
  st = place(st, { kind: 'limit', side: 'buy', id: s.id, qty: 30, px: Math.round(B * 1.02) }, new Date(TUE.getTime() + 1000), 'hi').state;
  const run = O.run(g.M, st, g.LAST, TUE.getTime(), WK, true, () => L(0));
  const types = run.events.map((e) => e.order.oid);
  assert.equal(types[0], 'hi', '높은 가격이 먼저');
  if (types.length === 2) assert.ok(run.events[1].fill.price <= Math.round(B * 1.005));
  // 우선순위: 같은 가격이면 먼저 건 것
  const p = O.pick([{ oid: 'a', kind: 'limit', side: 'buy', px: 100, at: 2 }, { oid: 'b', kind: 'limit', side: 'buy', px: 100, at: 1 }, { oid: 'c', kind: 'limit', side: 'buy', px: 99, at: 0 }]);
  assert.equal(p.oid, 'b');
  assert.equal(O.pick([{ oid: 'x', kind: 'limit', side: 'sell', px: 100, at: 5 }, { oid: 'n', kind: 'next', side: 'buy', amount: 1, at: 9 }]).oid, 'n', '예약이 먼저');
  // 예약 사기가 다음 주 비중 한도를 넘으면 체결하지 않고 이유를 남김
  const big = place(newPf(), { kind: 'next', side: 'buy', id: s.id, amount: 5_000_000 }, TUE, 'nb').state;
  const lastWeek = { ...big, orders: big.orders.map((o) => ({ ...o, week: g.weeks[g.LAST - 1] })) };
  const fr = O.run(g.M, lastWeek, g.LAST, TUE.getTime(), WK, true, () => L(0));
  assert.equal(fr.events[0].type, 'failed');
  assert.match(fr.events[0].reason, /30%/);
  assert.equal(fr.state.orderLog.at(-1).end, 'failed');
  assert.equal(O.held(g.M, fr.state).cash, 0);
});

test('주문은 20개까지, 거래 기록 한도까지 생각해서 받음', () => {
  const s = firstListed(g.LAST);
  let st = newPf();
  for (let i = 0; i < 20; i++) st = place(st, { kind: 'next', side: 'buy', id: s.id, amount: 1000 }, TUE, 'k' + i).state;
  assert.match(place(st, { kind: 'next', side: 'buy', id: s.id, amount: 1000 }).reason, /20개/);
  const full = { ...newPf(), tx: new Array(C.MAX_TX).fill(null) };
  assert.equal(place(full, { kind: 'next', side: 'buy', id: s.id, amount: 1000 }).ok, false);
});

test('묶어 둔 덕에 현금이 0 아래로 가지 않음: 주문과 사고팔기를 마구 섞어도', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const ids = g.M.listed(g.LAST).slice(0, 6).map((s) => s.id);
  for (let run = 0; run < 150; run++) {
    let st = newPf();
    let x = Object.fromEntries(ids.map((id) => [id, (rnd() - 0.5) * 0.1]));
    let n = 0;
    for (let step = 0; step < 40; step++) {
      const id = ids[Math.floor(rnd() * ids.length)];
      const B = g.M.price(g.M.stockById.get(id), g.LAST);
      const k = rnd();
      let r;
      if (k < 0.3) r = place(st, { kind: 'limit', side: 'buy', id, qty: 1 + Math.floor(rnd() * 40), px: Math.round(B * (0.92 + rnd() * 0.16)) }, TUE, 'r' + n++);
      else if (k < 0.45) r = place(st, { kind: 'next', side: 'buy', id, amount: Math.floor(rnd() * 3_000_000) + 1 }, TUE, 'r' + n++);
      else if (k < 0.6 && st.pos[id]) r = place(st, { kind: 'limit', side: 'sell', id, all: rnd() < 0.3, qty: 1 + Math.floor(rnd() * 5), px: Math.round(B * (0.92 + rnd() * 0.16)) }, TUE, 'r' + n++);
      else if (k < 0.8) {
        const lim = g.E.buyLimit(g.M, st, id, g.LAST, L(x[id]));
        r = C.trade(g, st, { id, side: 'buy', amount: Math.max(1, Math.floor(lim.amount * rnd())) }, TUE, L(x[id]));
        if (r.ok) x[id] = r.x1;
      } else if (st.pos[id]) {
        r = C.trade(g, st, { id, side: 'sell', all: true }, TUE, L(x[id]));
        if (r.ok) x[id] = r.x1;
      }
      if (r && r.ok) st = r.state;
      // 값이 아무렇게나 움직인 뒤 체결될 수 있는 주문을 모두 체결
      for (const v of ids) x[v] = Math.max(-0.1, Math.min(0.1, x[v] + (rnd() - 0.5) * 0.06));
      const done = O.run(g.M, st, g.LAST, TUE.getTime(), WK, true, (v) => L(x[v]));
      st = done.state;
      for (const e of done.events) if (e.x1 != null) x[e.order.id] = e.x1;
      assert.ok(st.cash >= -1e-6, `현금 ${st.cash}`);
      assert.ok(st.cash - O.held(g.M, st).cash >= -1e-6, `묶이지 않은 현금 ${st.cash - O.held(g.M, st).cash}`);
      for (const [id, p] of Object.entries(st.pos)) assert.ok(p.qty - (O.held(g.M, st).qty[id] || 0) >= -1e-9, '팔기 주문이 가진 수량보다 많이 묶지 않음');
    }
  }
});
