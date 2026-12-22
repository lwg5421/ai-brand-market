// 서버 규칙 시험: npm run test:server   (먼저 node tools/build_server_data.mjs)
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../core.mjs';
import * as D from '../gen/market.mjs';

const g = C.makeGame(D);
const TUE = new Date('2026-12-22T12:00:00+09:00'); // 최근 측정 주(12/20) 다음 화요일
const SUN = new Date('2026-12-27T12:00:00+09:00');
const LATE_MON = new Date('2026-12-28T12:00:00+09:00'); // 12/27 결과가 아직 안 들어온 월요일
const firstListed = (w) => g.M.listed(w)[0];

test('장: 평일은 열고, 일요일과 결과가 늦은 날은 닫음', () => {
  assert.equal(C.marketState(g, TUE).open, true);
  assert.equal(C.marketState(g, SUN).open, false);
  const late = C.marketState(g, LATE_MON);
  assert.equal(late.open, false);
  assert.equal(late.stale, true);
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
  assert.ok(Math.abs(r.hold.c - pf.cash) < 1e-6);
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
  const expect = (10_000_000 - fee + 3_000_000 * pr) / (10_000_000 - fee) - 1;
  assert.ok(Math.abs(a.r - expect) < 1e-9, `${a.r} vs ${expect}`);
  if (pr > 0) assert.ok(['a', 'e'].includes(R.list[0].id));
  assert.equal(R.index, g.M.indexReturn(w));
});
