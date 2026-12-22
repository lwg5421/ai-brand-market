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

// 사고팔기 (서버가 계산)
const C = await import('../server/core.mjs');
const g = C.makeGame(await import('../server/gen/market.mjs'));
const s = g.M.listed(g.LAST)[0];
const b = await call('POST', '/api/trade', { id: s.id, side: 'buy', amount: 1_000_000, price: 1 }, A);
check(b.status === 200 && b.data.fill.price === g.M.price(s, g.LAST), '사면 서버가 그 주 시세로 체결 (보낸 가격은 무시)');
check(b.data.me.live.cash === 10_000_000 - 1_000_000 - Math.round(1_000_000 * g.CFG.feeRate), '현금이 금액과 수수료만큼 줄어듦');
const q3 = await call('POST', '/api/trade', { id: s.id, side: 'buy', qty: 3 }, A);
check(q3.status === 200 && q3.data.fill.qty === 3 && q3.data.fill.amount === 3 * g.M.price(s, g.LAST), '1주 단위로 사면 딱 그 수량 (금액 = 수량 × 그 주 시세)');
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

// 처음 시작할 때 이 기기 기록 옮기기: 고친 기록은 거절
const forged = structuredClone(meA.data.me.live);
forged.cash += 5_000_000;
const f = await call('POST', '/api/players', { nick: '조작', live: forged });
check(f.status === 400 && f.data.code === 'badState', '숫자를 고친 기록으로는 시작할 수 없음');
const honest = await call('POST', '/api/players', { nick: '옮김', live: meA.data.me.live });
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
