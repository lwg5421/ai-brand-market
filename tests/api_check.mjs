// 서버 API를 실제로 불러 봅니다. 로컬 서버를 먼저 켭니다:
//   npm run build && npm run db:local
//   npx wrangler dev --port 8787 --var NOW_OVERRIDE:2026-12-22T12:00:00+09:00
//   node tests/api_check.mjs [http://127.0.0.1:8787]
const BASE = (process.argv[2] || 'http://127.0.0.1:8787').replace(/\/$/, '');
let problems = 0;
const check = (cond, msg) => { console.log(`  ${cond ? '통과' : '실패'}  ${msg}`); if (!cond) problems++; };

// 실행마다 다른 접속 주소인 척 합니다(로컬 서버는 이 머리글을 그대로 씀). 여러 번 돌려도 하루 시작 한도에 걸리지 않게.
const rnd = () => 1 + Math.floor(Math.random() * 250);
const RUN_IP = `10.${rnd()}.${rnd()}.${rnd()}`;
async function call(method, path, body, token, ua, ip = RUN_IP) {
  const headers = { 'content-type': 'application/json', 'cf-connecting-ip': ip };
  if (token) headers.authorization = 'Bearer ' + token;
  if (ua) headers['user-agent'] = ua;
  const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch (e) { /* 빈 응답 */ }
  return { status: res.status, data };
}

const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile';

const h = await call('GET', '/api/health');
check(h.status === 200 && h.data.ok && h.data.market.open, `서버가 켜져 있고 장이 열림 (${h.data.week})`);

// 시작하기
const a = await call('POST', '/api/players', { nick: '  API​시험  ' });
check(a.status === 201 && a.data.token && a.data.me.nick === 'API시험', '닉네임만으로 시작하면 열쇠를 받음 (보이지 않는 글자는 지움)');
const A = a.data.token;
check(a.data.me.live.cash === 10_000_000 && a.data.me.joinedWeek === h.data.week, '1,000만 원, 이번 주에 들어온 것으로 기록');
check((await call('GET', '/api/me')).status === 401, '열쇠 없이 내 기록을 볼 수 없음');
check((await call('GET', '/api/me', null, 'x'.repeat(43))).status === 401, '틀린 열쇠로 볼 수 없음');

// 사고팔기 (서버가 계산): 종목의 지금 실시간 값에서 출발해, 사는 만큼 오르고 파는 만큼 내리는 길을 따라 체결
const C = await import('../server/core.mjs');
const g = C.makeGame(await import('../server/gen/market.mjs'));
const LR = g.E.curve.rules(g.CFG);
const s = g.M.listed(g.LAST)[0];
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));
// 화면처럼 /api/live로 지금 값을 받아 둠
async function liveOf(id) {
  const d = (await call('GET', '/api/live')).data;
  const it = d.items.find((x) => x[0] === id);
  return { x: it ? g.E.curve.decay(it[1], d.now - it[2], LR) : 0, n: it ? it[3] : 0, rev: it ? it[4] : 0, d };
}
const l0 = await liveOf(s.id);
check(typeof l0.d.now === 'number' && l0.d.week === h.data.week && l0.d.open === true && Array.isArray(l0.d.items), '/api/live: 서버 시각, 측정 주, 장 열림, 종목마다 지금 값');
const qb = g.E.quote(g.M, g.E.newPortfolio(g.CFG, h.data.week), s.id, 'buy', { amount: 1_000_000 }, g.LAST, { x0: l0.x, R: LR });
const b = await call('POST', '/api/trade', { id: s.id, side: 'buy', amount: 1_000_000, price: 1 }, A);
check(b.status === 200 && near(b.data.fill.price, qb.price) && near(b.data.fill.qty, qb.qty), '사면 서버가 지금 실시간 값에서 체결하고, 화면이 미리 계산한 값과 같음 (보낸 가격은 무시)');
check(b.data.me.live.cash === 10_000_000 - 1_000_000 - Math.round(1_000_000 * g.CFG.feeRate), '현금이 금액과 수수료만큼 줄어듦');
check(Array.isArray(b.data.live) && b.data.live[0] === s.id && near(b.data.live[1], qb.x1) && b.data.live[1] > l0.x && b.data.live[4] === l0.rev + 1, '산 만큼 값이 오르고, 거래 뒤 값과 거래 번호를 돌려줌');
const qq = g.E.quote(g.M, b.data.me.live, s.id, 'buy', { qty: 3 }, g.LAST, { x0: b.data.live[1], R: LR });
const q3 = await call('POST', '/api/trade', { id: s.id, side: 'buy', qty: 3, px: qq.price }, A);
check(q3.status === 200 && q3.data.fill.qty === 3 && q3.data.fill.amount === qq.amount, `1주 단위로 사면 딱 그 수량, 금액은 화면이 미리 계산한 그대로 (${qq.amount}원)`);
const mv = await call('POST', '/api/trade', { id: s.id, side: 'buy', qty: 1, px: 1 }, A);
check(mv.status === 409 && mv.data.code === 'moved' && Array.isArray(mv.data.live) && mv.data.live[0] === s.id, '창에 보인 1주 평균 가격보다 1% 넘게 비싸졌으면 체결하지 않고 지금 값을 돌려줌');
check((await call('POST', '/api/trade', { id: s.id, side: 'buy', qty: 1, px: 'abc' }, A)).status === 400, '가격이 숫자가 아니면 거절');
const l1 = await liveOf(s.id);
check(near(l1.x, q3.data.live[1]) && l1.rev === l0.rev + 2 && l1.n >= 1, '/api/live: 거래한 종목의 지금 값, 거래 번호, 오늘 거래한 사람 수');
const hist = await call('GET', '/api/live/hist?id=' + encodeURIComponent(s.id));
check(hist.status === 200 && hist.data.events.length >= 1 && near(hist.data.events[hist.data.events.length - 1][1], q3.data.live[1]), '/api/live/hist: 종목 차트용 이번 주 흐름 (마지막 값 = 지금 값)');
check((await call('GET', '/api/live/hist?id=nope')).status === 404, '없는 종목의 흐름은 404');
const over = await call('POST', '/api/trade', { id: s.id, side: 'buy', amount: 5_000_000 }, A);
check(over.status === 400 && /30%/.test(over.data.error), '종목당 30% 한도를 넘으면 거절');
const bad = await call('POST', '/api/trade', { id: s.id, side: 'buy', amount: 'lots' }, A);
check(bad.status === 400, '금액이 숫자가 아니면 거절');

// 다른 기기 연결
const p = await call('POST', '/api/pair', null, A);
check(p.status === 200 && /^[2-9A-HJKMNP-Z]{8}$/.test(p.data.code), `연결 코드 8자리 (${p.data.code})`);
const code = p.data.code.slice(0, 4) + '-' + p.data.code.slice(4).toLowerCase();
const peek = await call('POST', '/api/pair/peek', { code });
check(peek.status === 200 && peek.data.nick === 'API시험' && peek.data.trades === 2, '코드로 누구의 기록인지 미리 봄 (대시·소문자 괜찮음)');
const cl = await call('POST', '/api/pair/claim', { code }, null, PHONE);
check(cl.status === 200 && cl.data.token && cl.data.token !== A, '코드로 연결하면 이 기기의 새 열쇠를 받음');
const B = cl.data.token;
check((await call('POST', '/api/pair/claim', { code })).status === 404, '코드는 한 번만 쓸 수 있음');
const sold = await call('POST', '/api/trade', { id: s.id, side: 'sell', all: true }, B);
check(sold.status === 200, '연결한 기기에서 팔기');
check(near(sold.data.live[1], l0.x), '산 만큼 다 팔면 값이 처음 자리로 돌아옴 (혼자 사고팔아 값을 올려 둘 수 없음)');
const meA = await call('GET', '/api/me', null, A);
check(Object.keys(meA.data.me.live.pos).length === 0 && meA.data.me.live.tx.length === 3, '처음 기기에서도 판 기록이 보임 (기록이 같이 움직임)');
const dev = await call('GET', '/api/devices', null, A);
check(dev.data.devices.length === 2 && dev.data.devices.some((d) => d.label === '휴대폰'), '연결된 기기 2대 (PC, 휴대폰)');

// 연습 기록: 새로운 쪽이 이김
const prac = { startWeek: g.weeks[g.LAST - 3], week: g.weeks[g.LAST - 3], pf: g.E.newPortfolio(g.CFG, g.weeks[g.LAST - 3]), done: false };
const p1 = await call('PUT', '/api/practice', { practice: prac, baseAt: 0 }, A);
check(p1.status === 200 && p1.data.practiceAt > 0, '연습 기록 저장');
const p2 = await call('PUT', '/api/practice', { practice: null, baseAt: 0 }, B);
check(p2.status === 409 && p2.data.practice && p2.data.practice.startWeek === prac.startWeek, '옛 기록으로 덮어쓰려 하면 거절하고 새 기록을 돌려줌');
const cheat = structuredClone(prac);
cheat.pf.cash = 99_000_000;
check((await call('PUT', '/api/practice', { practice: cheat, baseAt: p1.data.practiceAt }, A)).status === 400, '숫자를 고친 연습 기록은 받지 않음');

// 처음 시작할 때 이 기기 기록 옮기기: 서버 없는 판에서 하던 기록(그 주 시세로 체결)은 다시 계산해 맞으면 받고, 고친 기록은 거절
let old = g.E.newPortfolio(g.CFG, h.data.week);
for (const [side, spec] of [['buy', { amount: 1_000_000 }], ['buy', { qty: 3 }], ['sell', { all: true }]]) {
  const t = side === 'buy' ? g.E.buy(g.M, old, s.id, spec.amount, g.LAST, 1, { qty: spec.qty }) : g.E.sell(g.M, old, s.id, null, g.LAST, 1);
  t.fill.week = g.weeks[g.LAST];
  delete t.fill.w;
  old = t.state;
}
const forged = structuredClone(old);
forged.cash += 5_000_000;
const f = await call('POST', '/api/players', { nick: '조작', live: forged });
check(f.status === 400 && f.data.code === 'badState', '숫자를 고친 기록으로는 시작할 수 없음');
const honest = await call('POST', '/api/players', { nick: '옮김', live: old });
check(honest.status === 201 && honest.data.me.live.tx.length === 3, '진짜 기록은 그대로 옮겨짐 (1주 단위 거래 포함)');
// 사고팔기 규칙을 거치지 않고 만든 기록: 한 종목에 90%
const w1 = g.LAST - 1;
const s1 = g.M.listed(w1)[0];
const pr1 = g.M.price(s1, w1);
const amt = 9_000_000;
const heavy = { cash: 10_000_000 - amt - Math.round(amt * g.CFG.feeRate), pos: { [s1.id]: { qty: amt / pr1, cost: amt } }, startWeek: g.weeks[w1],
  tx: [{ week: g.weeks[w1], id: s1.id, side: 'buy', amount: amt, qty: amt / pr1, price: pr1, fee: Math.round(amt * g.CFG.feeRate), at: 1 }] };
const hv = await call('POST', '/api/players', { nick: '몰빵', live: heavy });
check(hv.status === 400 && hv.data.code === 'badState' && hv.data.detail === 'txRule', '한 종목 30% 한도를 넘는 기록은 옮길 수 없음 (사고팔기와 같은 규칙)');

// 응답을 못 받아 다시 보내도 두 번 만들지 않음
const key = 'k' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2) + 'xyz';
const k1 = await call('POST', '/api/players', { nick: '한번만', createKey: key });
const k2 = await call('POST', '/api/players', { nick: '한번만', createKey: key });
check(k1.status === 201 && k2.status === 200 && k2.data.again === true && k2.data.token !== k1.data.token, '같은 시작 요청을 다시 보내면 같은 기록에 새 열쇠를 줌');
const kd = await call('GET', '/api/devices', null, k2.data.token);
check(kd.data.devices.length === 2, '두 번째 요청은 기록을 새로 만들지 않고 기기만 더함');

// 순위표, 이름 숨기기
const r = await call('GET', '/api/rank', null, A);
check(r.status === 200 && r.data.week === h.data.week && r.data.me && r.data.me.in === false && r.data.me.why === 'new', '이번 주에 들어온 사람은 다음 결과부터 순위에 듦');
const hide = await call('PATCH', '/api/me', { public: false, nick: '새이름' }, A);
check(hide.status === 200 && hide.data.me.public === false && hide.data.me.nick === '새이름', '닉네임 바꾸기, 순위표에서 숨기기');

// 다른 기기 연결 끊기
const fo = await call('POST', '/api/devices/forget-others', null, A);
check(fo.status === 200 && fo.data.removed === 1, '이 기기만 남기고 연결 끊기');
const gone = await call('GET', '/api/me', null, B);
check(gone.status === 401 && gone.data.code === 'unlinked', '끊긴 기기는 더 이상 기록을 못 봄');

// 걸어 두는 주문: 지정가(그 가격이 되면 서버가 체결, 기기가 꺼져 있어도), 예약(다음 결과가 나온 뒤 첫 장). 걸어 둔 동안 현금·수량을 묶어 둠
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 1주 2만 원 언저리 종목 (주문 수량이 값을 너무 많이 움직이지 않게)
const s2 = g.M.listed(g.LAST).filter((x) => x.id !== s.id).sort((x, y) => Math.abs(g.M.price(x, g.LAST) - 20000) - Math.abs(g.M.price(y, g.LAST) - 20000))[0];
const B2 = g.M.price(s2, g.LAST);
const oA = (await call('POST', '/api/players', { nick: '주문시험' })).data.token;
const oP = (await call('POST', '/api/players', { nick: '다른참가자' })).data.token;
const meOf = async (tok) => (await call('GET', '/api/me', null, tok)).data.me;
// 서버는 응답한 뒤에 그 종목의 지정가 주문을 확인하므로 잠깐 기다리며 봄
async function waitFilled(tok, oid) {
  let me = null;
  for (let i = 0; i < 40; i++) {
    me = await meOf(tok);
    if (!(me.live.orders || []).some((o) => o.oid === oid)) break;
    await sleep(150);
  }
  return me;
}
const up = await call('POST', '/api/trade', { id: s2.id, side: 'buy', amount: 2_000_000 }, oP);
const xUp = up.data.live[1];
const pxLow = Math.floor(B2 * (1 + xUp / 2)); // 지금 값보다 낮게: 다른 참가자가 팔면 닿는 값
const lo = await call('POST', '/api/orders', { kind: 'limit', side: 'buy', id: s2.id, qty: 10, px: pxLow }, oA);
check(lo.status === 200 && lo.data.order.kind === 'limit' && lo.data.me.live.orders.length === 1 && lo.data.me.live.cash === 10_000_000 && lo.data.live === null,
  `지정가 사기 걸기: 지금 값보다 낮으면 걸어 두고 현금은 묶기만 함 (${pxLow}원 이하에 10주)`);
const reserve = 10 * pxLow + Math.round(10 * pxLow * g.CFG.feeRate);
const nb = await call('POST', '/api/orders', { kind: 'next', side: 'buy', id: s.id, amount: Math.floor((10_000_000 - reserve) * 0.9) }, oA);
check(nb.status === 200 && nb.data.order.kind === 'next' && nb.data.me.live.orders.length === 2, '예약 사기 걸기 (다음 결과가 나오면 첫 장에 그때 값으로)');
const blockedBuy = await call('POST', '/api/trade', { id: s.id, side: 'buy', amount: 2_000_000 }, oA);
check(blockedBuy.status === 400 && /묶인 현금/.test(blockedBuy.data.error), '걸어 둔 주문에 묶인 현금은 사고팔기에 못 씀');
const cx = await call('POST', '/api/orders/cancel', { oid: nb.data.order.oid }, oA);
check(cx.status === 200 && cx.data.me.live.orders.length === 1 && cx.data.me.live.orderLog.at(-1).end === 'cancelled', '예약 취소: 묶인 현금이 풀리고 끝난 주문에 남음');
const cx2 = await call('POST', '/api/orders/cancel', { oid: nb.data.order.oid }, oA);
check(cx2.status === 404 && cx2.data.code === 'noOrder' && cx2.data.me, '이미 끝난 주문은 다시 취소할 수 없고, 지금 기록을 돌려줌');
await call('POST', '/api/trade', { id: s2.id, side: 'sell', all: true }, oP);
const m1 = await waitFilled(oA, lo.data.order.oid);
const f1 = m1.live.tx.find((t) => t.oid === lo.data.order.oid);
check(!!f1 && f1.qty === 10 && f1.price <= pxLow && m1.live.orderLog.some((o) => o.oid === lo.data.order.oid && o.end === 'filled'),
  `다른 참가자가 팔아 값이 내려오자 서버가 지정가 사기를 체결 (평균 ${f1 ? Math.round(f1.price) : '-'}원 ≤ ${pxLow}원)`);
check(!!f1 && m1.live.cash === 10_000_000 - f1.amount - f1.fee, '체결된 금액과 수수료만 빠지고 묶였던 나머지 현금은 풀림');
const lv2 = await liveOf(s2.id);
const pxHi = Math.min(Math.floor(B2 * 1.1), Math.ceil(B2 * (1 + lv2.x) * 1.03)); // 지금 값보다 높게: 걸자마자 체결
const im = await call('POST', '/api/orders', { kind: 'limit', side: 'buy', id: s2.id, qty: 5, px: pxHi }, oA);
check(im.status === 200 && !(im.data.me.live.orders || []).length && im.data.me.live.tx.at(-1).oid === im.data.order.oid && Array.isArray(im.data.live) && im.data.live[0] === s2.id,
  '지금 값으로 체결될 수 있는 지정가는 걸자마자 체결하고 그 종목의 새 값을 돌려줌');
const have = im.data.me.live.pos[s2.id].qty;
const pxS = Math.floor(B2 * (1 + im.data.live[1] + 0.005)); // 지금보다 조금 높게
const ls = await call('POST', '/api/orders', { kind: 'limit', side: 'sell', id: s2.id, all: true, px: pxS }, oA);
check(ls.status === 200 && ls.data.order.qty === have && ls.data.me.live.orders.length === 1, `지정가 팔기 걸기: 가진 ${have}주 전부, ${pxS}원 이상에`);
const heldSell = await call('POST', '/api/trade', { id: s2.id, side: 'sell', qty: 1 }, oA);
check(heldSell.status === 400 && /묶여/.test(heldSell.data.error), '팔기 주문에 묶인 수량은 따로 팔 수 없음');
await call('POST', '/api/trade', { id: s2.id, side: 'buy', amount: 2_500_000 }, oP);
const m2 = await waitFilled(oA, ls.data.order.oid);
const f2 = m2.live.tx.find((t) => t.oid === ls.data.order.oid);
check(!!f2 && f2.price >= pxS && !m2.live.pos[s2.id], `다른 참가자가 사서 값이 오르자 지정가 팔기를 체결 (평균 ${f2 ? Math.round(f2.price) : '-'}원 ≥ ${pxS}원)`);
for (const [body, why] of [
  [{ kind: 'limit', side: 'buy', id: s2.id, qty: 1, px: String(B2) }, '가격이 숫자가 아님'],
  [{ kind: 'limit', side: 'buy', id: s2.id, qty: 1.5, px: B2 }, '수량이 정수가 아님'],
  [{ kind: 'stop', side: 'buy', id: s2.id, qty: 1, px: B2 }, '없는 주문 종류'],
  [{ kind: 'limit', side: 'buy', id: 'nope', qty: 1, px: B2 }, '없는 종목'],
  [{ kind: 'limit', side: 'buy', id: s2.id, qty: 1, px: Math.floor(B2 * 0.8) }, '이번 주에 닿을 수 없는 가격'],
  [{ kind: 'next', side: 'buy', id: s2.id, amount: 'lots' }, '금액이 숫자가 아님'],
]) check((await call('POST', '/api/orders', body, oA)).status === 400, `주문 거절: ${why}`);
check((await call('POST', '/api/orders', { kind: 'next', side: 'buy', id: s2.id, amount: 1000 })).status === 401, '열쇠 없이 주문할 수 없음');
await call('POST', '/api/trade', { id: s2.id, side: 'sell', all: true }, oP); // 다른 참가자 정리 (값이 처음 자리로)
await call('POST', '/api/orders', { kind: 'next', side: 'buy', id: s2.id, amount: 100_000 }, oA);
const rsO = await call('POST', '/api/reset', null, oA);
check(rsO.status === 200 && !(rsO.data.me.live.orders || []).length, '처음부터 다시 하면 걸어 둔 주문도 없어짐');

// 처음부터 다시
const rs = await call('POST', '/api/reset', null, A);
check(rs.status === 200 && rs.data.me.live.tx.length === 0 && rs.data.me.live.cash === 10_000_000, '처음부터 다시 하면 1,000만 원');

// 잘못된 요청
check((await call('GET', '/api/nope')).status === 404, '없는 API 주소는 404');
check((await call('GET', '/api/trade')).status === 405, '방법이 틀리면 405');
const big = await fetch(BASE + '/api/players', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nick: 'x', pad: 'x'.repeat(70000) }) });
check(big.status === 413, '너무 큰 요청은 거절');
const chunks = new ReadableStream({ start(c) { for (let i = 0; i < 10; i++) c.enqueue(new TextEncoder().encode('x'.repeat(10000))); c.close(); } });
const big2 = await fetch(BASE + '/api/players', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': RUN_IP }, body: chunks, duplex: 'half' });
check(big2.status === 413, '크기를 알리지 않고 나눠 보낸 큰 요청도 끝까지 읽지 않고 거절');
const form = await fetch(BASE + '/api/players', { method: 'POST', headers: { 'content-type': 'text/plain', 'cf-connecting-ip': RUN_IP }, body: JSON.stringify({ nick: '몰래' }) });
check(form.status === 415, '다른 사이트가 폼처럼 몰래 보내는 요청(JSON이 아닌 것)은 거절');
// 한꺼번에 몰려온 요청도 한도(10분에 30번)를 넘지 못함
const burstIp = `10.${rnd()}.${rnd()}.${rnd()}`;
const burst = await Promise.all(Array.from({ length: 45 }, () => call('POST', '/api/pair/peek', { code: 'AAAA2222' }, null, null, burstIp)));
const blocked = burst.filter((x) => x.status === 429).length;
check(blocked === 15, `동시에 45번 보내면 30번만 받고 15번은 막음 (막음 ${blocked})`);
const page = await fetch(BASE + '/');
check(page.status === 200 && (await page.text()).includes('window.SITE'), '첫 화면은 정적 페이지 그대로, 서버 사용 표시 포함');

console.log();
console.log('결과:', problems ? `실패 ${problems}개` : '모두 통과');
process.exit(problems ? 1 : 0);
