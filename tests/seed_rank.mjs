// 로컬 시험용: 지난주에 시작한 가짜 참가자 12명을 만들어 주간 순위표가 채워진 모습을 봅니다.
// 실제 서버(--remote)에는 쓰지 마세요.
//   npm run build
//   node tests/seed_rank.mjs > .wrangler/seed.sql
//   npx wrangler d1 execute ai-brand-market --local --file .wrangler/seed.sql
// 마지막 줄에 나오는 열쇠(TOKEN)는 '순위 3등' 참가자의 것으로, 브라우저 시험에서 그 사람으로 들어가 볼 때 씁니다.
import { createHash, randomBytes } from 'node:crypto';
import * as G from '../server/gen/market.mjs';
import * as C from '../server/core.mjs';

const game = C.makeGame(G);
const { M, E, CFG, weeks, LAST } = game;
const prev = LAST - 1;
const now = Date.parse('2026-12-15T10:00:00+09:00');

// 같은 결과가 나오게 고정한 난수
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);

const listed = game.DATA.stocks.filter((s) => M.isListed(s, prev) && M.price(s, prev));
const nicks = ['주말투자자', '차트보는곰', '느긋한개미', '브랜드헌터', '점수부자', '오늘도매수', '가치찾기', '조용한고래', '첫걸음', '라면값벌기', '분산왕', '한종목만'];
const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";

const out = ['DELETE FROM rank_cache;'];
let myToken = '';
nicks.forEach((nick, i) => {
  let pf = E.newPortfolio(CFG, weeks[prev]);
  const n = i === nicks.length - 1 ? 1 : 2 + Math.floor(rnd() * 4);
  for (let k = 0; k < n; k++) {
    const s = listed[Math.floor(rnd() * listed.length)];
    const amt = Math.floor(E.maxBuy(M, pf, s.id, prev) * (0.5 + rnd() * 0.5));
    const r = E.buy(M, pf, s.id, amt, prev, now);
    if (!r.ok) continue;
    r.fill.week = weeks[prev];
    delete r.fill.w;
    pf = r.state;
  }
  const id = 'seed-' + String(i + 1).padStart(2, '0');
  const pub = i === 4 ? 0 : 1; // 한 명은 닉네임을 숨김
  const hold = JSON.stringify(C.holdOf(pf));
  out.push(`INSERT OR REPLACE INTO players (id, nick, public, joined_week, live, hold, hold_prev, trade_week, rev, practice, practice_at, created_at, updated_at) VALUES (${q(id)}, ${q(nick)}, ${pub}, ${q(weeks[prev])}, ${q(JSON.stringify(pf))}, ${q(hold)}, NULL, ${q(weeks[prev])}, 0, NULL, 0, ${now}, ${now});`);
  if (i === 2) {
    myToken = randomBytes(32).toString('base64url');
    const h = createHash('sha256').update(myToken).digest('hex');
    out.push(`INSERT OR REPLACE INTO devices (token_hash, player_id, label, created_at, last_seen) VALUES (${q(h)}, ${q(id)}, 'PC', ${now}, ${now});`);
  }
});
console.log(out.join('\n'));
console.log(`-- TOKEN ${myToken}`);
