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
