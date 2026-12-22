// AI 브랜드 증시 서버 (Cloudflare Worker + D1)
// - /api/* 는 여기서 처리하고, 나머지 주소는 미리 만든 정적 사이트(_site/)를 그대로 돌려줍니다.
// - 가입이 없습니다. 닉네임으로 시작하면 기기마다 열쇠(무작위 32바이트)를 주고, 서버에는 그 해시만 둡니다.
// - 사고팔기는 서버가 같은 계산 코드(js/engine.js)로 직접 처리합니다. 기기가 보낸 자산 값은 믿지 않습니다.
// - 다른 기기 연결: 10분짜리 1회용 코드(QR 또는 직접 입력)로 같은 기록에 새 열쇠를 줍니다.
// - 주간 순위: 그 주 수익률로만 매깁니다. 거래 횟수는 보지 않습니다.
// - 평일 실시간 값: 종목마다 서버가 갖고(live_px), 체결도 이 값으로 합니다. 화면은 /api/live를 몇 초마다 받아 봅니다.
//
// 비밀 값: LIMIT_SALT 하나 (잦은 요청을 셀 때 접속 주소를 섞는 소금값). GenRank API 키는 서버에도 두지 않습니다
// (데이터는 배포할 때 data/market.js로 들어옴).
// 시험용: 로컬에서만 `--var NOW_OVERRIDE:2026-12-22T12:00:00+09:00`으로 서버 시각을 고정할 수 있습니다.

import { DATA, BALANCE, BY_CAT, VERSION } from './gen/market.mjs';
import * as C from './core.mjs';

const game = C.makeGame({ DATA, BALANCE, BY_CAT });
const { E, M, CFG, weeks, LAST } = game;

const LR = E.curve.rules(CFG); // 실시간 값 규칙 (한도, 깊이, 돌아가는 속도)
const LIVE_TTL = 2000;           // /api/live 결과를 이 서버 조각 안에서 다시 쓰는 시간 (모두가 몇 초마다 물어도 DB를 덜 읽게)
const HIST_TTL = 5000;
let liveCache = null;            // { at, week, data }
const histCache = new Map();     // '주|종목' → { at, data }
const kstDay = (t) => new Date(t + 9 * 3600 * 1000).toISOString().slice(0, 10);

const PAIR_TTL = 10 * 60 * 1000;
const CODE_ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // 헷갈리는 0, O, 1, I, L은 뺌 (31자)
const RANK_TTL = 5 * 60 * 1000;
const MAX_BODY = 64 * 1024;

class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}

const HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: HEADERS });

/* ---------- 작은 도구 ---------- */

function nowOf(env) {
  if (env.NOW_OVERRIDE) {
    const t = Date.parse(env.NOW_OVERRIDE);
    if (!Number.isNaN(t)) return new Date(t);
  }
  return new Date();
}

const enc = new TextEncoder();
async function sha256(s) {
  const b = await crypto.subtle.digest('SHA-256', enc.encode(s));
  return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');
}
function newToken() {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function newCode() {
  let s = '';
  while (s.length < 8) {
    for (const x of crypto.getRandomValues(new Uint8Array(16))) {
      if (x < 248 && s.length < 8) s += CODE_ABC[x % 31]; // 248 = 31 × 8, 치우침 없이
    }
  }
  return s;
}
const normCode = (s) => String(s || '').toUpperCase().replace(/[^0-9A-Z]/g, '');

// 보낸 내용 읽기: JSON만 받고(다른 사이트의 폼이 몰래 보내는 요청을 막음), 64KB까지만 읽습니다.
async function readBody(req) {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  if (!ct.startsWith('application/json')) throw new HttpError(415, '보낸 내용의 형식이 맞지 않아요.');
  const tooBig = new HttpError(413, '보낸 내용이 너무 커요.');
  if (Number(req.headers.get('content-length') || 0) > MAX_BODY) throw tooBig;
  let text = '';
  if (req.body) {
    const reader = req.body.getReader();
    const parts = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { try { await reader.cancel(); } catch (e) { /* 이미 닫힘 */ } throw tooBig; }
      parts.push(value);
    }
    const all = new Uint8Array(size);
    let off = 0;
    for (const p of parts) { all.set(p, off); off += p.byteLength; }
    text = new TextDecoder().decode(all);
  }
  if (!text) return {};
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
  } catch (e) {
    throw new HttpError(400, '보낸 내용을 읽지 못했어요.');
  }
}

// 접속 정보는 저장하지 않고, 잦은 요청을 막는 데만 소금값과 섞어 해시해서 씁니다.
// 소금값이 공개된 값이면 해시에서 주소를 거꾸로 찾을 수 있으므로, 배포한 서버에서는 LIMIT_SALT가 꼭 있어야 합니다.
async function clientKey(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  let salt = env.LIMIT_SALT;
  if (!salt) {
    const host = new URL(req.url).hostname;
    if (host !== 'localhost' && host !== '127.0.0.1') throw new HttpError(500, '서버 설정(LIMIT_SALT)이 빠져 있어서 지금은 시작할 수 없어요.');
    salt = 'local-only';
  }
  return (await sha256(salt + ':' + C.ipBucket(ip))).slice(0, 24);
}

// 횟수 세기와 확인을 한 문장으로 해서, 한꺼번에 몰려온 요청도 한도를 넘지 못하게 합니다.
async function limit(env, key, max, windowMs, t) {
  const row = await env.DB.prepare(`INSERT INTO limits (key, n, reset_at) VALUES (?1, 1, ?2 + ?3)
    ON CONFLICT(key) DO UPDATE SET
      n = CASE WHEN limits.reset_at <= ?2 THEN 1 ELSE limits.n + 1 END,
      reset_at = CASE WHEN limits.reset_at <= ?2 THEN ?2 + ?3 ELSE limits.reset_at END
    RETURNING n`).bind(key, t, windowMs).first();
  return !!row && row.n <= max;
}

const deviceLabel = (req) => (/Mobi|Android|iPhone|iPad/i.test(req.headers.get('user-agent') || '') ? '휴대폰' : 'PC');

function meOf(p) {
  return {
    nick: p.nick,
    public: !!p.public,
    joinedWeek: p.joined_week,
    live: JSON.parse(p.live),
    rev: p.rev,
    practice: p.practice ? JSON.parse(p.practice) : null,
    practiceAt: p.practice_at,
  };
}

async function getPlayer(env, id) {
  return env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(id).first();
}

async function auth(req, env, t, optional) {
  const h = req.headers.get('authorization') || '';
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(h);
  if (!m) {
    if (optional) return null;
    throw new HttpError(401, '이 기기에는 기록이 없어요. 첫 화면에서 시작하거나 다른 기기와 연결해 주세요.', { code: 'noToken' });
  }
  const th = await sha256(m[1]);
  const d = await env.DB.prepare('SELECT player_id, last_seen FROM devices WHERE token_hash = ?').bind(th).first();
  if (!d) {
    if (optional) return null;
    throw new HttpError(401, '이 기기의 연결이 끊겼어요. 다른 기기에서 연결 코드를 받아 다시 연결해 주세요.', { code: 'unlinked' });
  }
  const player = await getPlayer(env, d.player_id);
  if (!player) throw new HttpError(401, '기록을 찾지 못했어요.', { code: 'unlinked' });
  if (t - d.last_seen > 3600 * 1000) await env.DB.prepare('UPDATE devices SET last_seen = ? WHERE token_hash = ?').bind(t, th).run();
  return { player, tokenHash: th };
}

async function addDevice(env, req, playerId, t) {
  const token = newToken();
  await env.DB.prepare('INSERT INTO devices (token_hash, player_id, label, created_at, last_seen) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256(token), playerId, deviceLabel(req), t, t).run();
  return token;
}

/* ---------- 처리 ---------- */

const routes = {
  'GET /api/health': async (req, env, now) => json({
    ok: true,
    week: weeks[LAST],
    version: VERSION,
    market: C.marketState(game, now),
  }),

  // 시작하기. live가 있으면 이 기기에서 하던 기록을 서버에서 다시 해 보고, 맞으면 옮깁니다.
  // createKey: 기기가 만든 1회용 값. 응답을 못 받아 다시 보내도 같은 기록으로 이어 주고 두 번 만들지 않습니다.
  'POST /api/players': async (req, env, now, t) => {
    const body = await readBody(req);
    const ck = typeof body.createKey === 'string' && /^[A-Za-z0-9_-]{20,100}$/.test(body.createKey) ? await sha256('create:' + body.createKey) : null;
    const again = async () => {
      const ex = ck && await env.DB.prepare('SELECT * FROM players WHERE create_key = ?').bind(ck).first();
      return ex ? json({ token: await addDevice(env, req, ex.id, t), me: meOf(ex), again: true }) : null;
    };
    const prev = await again();
    if (prev) return prev;
    if (!(await limit(env, 'new:' + (await clientKey(req, env)), 50, 24 * 3600 * 1000, t))) {
      throw new HttpError(429, '이 연결에서 오늘 너무 많이 시작했어요. 내일 다시 해 주세요.');
    }
    const nick = C.cleanNick(body.nick) || '투자자';
    let live = E.newPortfolio(CFG, weeks[LAST]);
    let hold = C.holdOf(live), holdPrev = null, tradeWeek = null;
    if (body.live != null) {
      // 거래가 든 기록은 장이 열렸을 때만 받습니다. 휴장·결과 대기 중에는 새 결과를 보고 지난 시세의 거래를 꾸며 올릴 수 있어서.
      if (body.live && Array.isArray(body.live.tx) && body.live.tx.length) {
        const st = C.marketState(game, now);
        if (!st.open) throw new HttpError(409, st.reason + ' 장이 열리면 이 기기의 기록을 서버로 옮겨요.', { code: 'closed' });
      }
      const r = C.replay(game, body.live);
      if (r.err) throw new HttpError(400, '이 기기의 기록이 지금 시세 데이터와 맞지 않아 옮기지 못했어요.', { code: 'badState', detail: r.err });
      ({ live, hold, holdPrev, tradeWeek } = r);
    }
    const pr = C.practiceOf(game, body.practice);
    const practice = pr.err ? null : pr.practice;
    const id = crypto.randomUUID();
    try {
      await env.DB.prepare(`INSERT INTO players (id, nick, public, joined_week, live, hold, hold_prev, trade_week, create_key, rev, practice, practice_at, created_at, updated_at)
        VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`)
        .bind(id, nick, weeks[LAST], JSON.stringify(live), JSON.stringify(hold), holdPrev ? JSON.stringify(holdPrev) : null, tradeWeek, ck,
          practice ? JSON.stringify(practice) : null, practice ? t : 0, t, t).run();
    } catch (e) {
      const dup = /UNIQUE/i.test(String(e && e.message)) && await again(); // 같은 요청이 동시에 두 번 온 경우
      if (dup) return dup;
      throw e;
    }
    const token = await addDevice(env, req, id, t);
    return json({ token, me: meOf(await getPlayer(env, id)) }, 201);
  },

  'GET /api/me': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    return json({ me: meOf(player) });
  },

  // 닉네임, 순위표에 보이기
  'PATCH /api/me': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    const body = await readBody(req);
    if (!(await limit(env, 'patch:' + player.id, 30, 10 * 60 * 1000, t))) throw new HttpError(429, '너무 자주 바꿨어요. 잠시 뒤 다시 해 주세요.');
    const nick = body.nick != null ? C.cleanNick(body.nick) || player.nick : player.nick;
    const pub = body.public != null ? (body.public ? 1 : 0) : player.public;
    await env.DB.prepare('UPDATE players SET nick = ?, public = ?, updated_at = ? WHERE id = ?').bind(nick, pub, t, player.id).run();
    return json({ me: meOf(await getPlayer(env, player.id)) });
  },

  // 사고팔기: 종목의 지금 실시간 값(x)에서 출발해 체결하고, 참가자 기록과 종목 값을 한 묶음으로 바꿉니다.
  // 동시에 들어온 거래가 같은 x에서 출발해 서로 덮어쓰지 않게, 둘 다 rev가 그대로일 때만 바꾸고 아니면 다시 읽어 계산합니다.
  'POST /api/trade': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    const body = await readBody(req);
    if (!(await limit(env, 'trade:' + player.id, 120, 60 * 1000, t))) throw new HttpError(429, '거래를 너무 빨리 했어요. 잠시 뒤 다시 해 주세요.');
    const id = typeof body.id === 'string' ? body.id : '';
    const known = M.stockById.has(id);
    const week = weeks[LAST];
    const day = kstDay(t);
    let p = player;
    for (let i = 0; i < 6; i++) {
      if (i) p = await getPlayer(env, player.id);
      const row = known ? await env.DB.prepare('SELECT x, t, week, day, n, rev FROM live_px WHERE id = ?').bind(id).first() : null;
      const same = !!row && row.week === week;
      // 같이 들어온 거래가 먼저 저장돼 다시 계산할 때도 시각이 뒤로 가지 않게
      const tt = same && row.t > t ? row.t : t;
      const x0 = same ? E.curve.decay(row.x, tt - row.t, LR) : 0;
      const rev0 = row ? row.rev : 0;
      const cur = JSON.parse(p.live);
      const r = C.trade(game, cur, body, now, { x0, R: LR });
      if (!r.ok) throw new HttpError(r.status, r.reason, r.code === 'moved' ? { code: 'moved', live: liveItem(id, row, week, day, t) } : undefined);
      const live = JSON.stringify(r.state);
      // 이번 측정 주의 첫 거래면, 거래 직전에 가진 것을 남겨 둡니다(지난주 끝에 가진 것 = 이번 주 순위의 기준)
      const holdPrev = p.trade_week === week ? p.hold_prev : JSON.stringify(C.holdOf(cur));
      const op = crypto.randomUUID();
      const x1 = r.x1;
      const ours = '(SELECT op FROM live_px WHERE id = ?) = ?';
      const res = await env.DB.batch([
        env.DB.prepare('INSERT OR IGNORE INTO live_px (id, week, x, t, day, n, rev) VALUES (?, ?, 0, ?, ?, 0, 0)').bind(id, week, tt, day),
        env.DB.prepare(`UPDATE players SET live = ?, hold = ?, hold_prev = ?, trade_week = ?, rev = rev + 1, op = ?, updated_at = ?
          WHERE id = ? AND rev = ? AND (SELECT rev FROM live_px WHERE id = ?) = ?`)
          .bind(live, JSON.stringify(C.holdOf(r.state)), holdPrev, week, op, t, p.id, p.rev, id, rev0),
        env.DB.prepare('UPDATE live_px SET week = ?, x = ?, t = ?, rev = rev + 1, op = ? WHERE id = ? AND rev = ? AND (SELECT op FROM players WHERE id = ?) = ?')
          .bind(week, x1, tt, op, id, rev0, p.id, op),
        env.DB.prepare(`INSERT INTO live_ev (id, week, t, x, side) SELECT ?, ?, ?, ?, ? WHERE ${ours}`)
          .bind(id, week, tt, x1, body.side === 'buy' ? 1 : -1, id, op),
        env.DB.prepare(`INSERT OR IGNORE INTO live_who (id, day, player) SELECT ?, ?, ? WHERE ${ours}`).bind(id, day, p.id, id, op),
        env.DB.prepare('UPDATE live_px SET day = ?, n = (SELECT COUNT(*) FROM live_who WHERE id = ? AND day = ?) WHERE id = ? AND op = ? RETURNING n')
          .bind(day, id, day, id, op),
      ]);
      if (res[1].meta.changes === 1) {
        const got = res[5].results && res[5].results[0];
        liveCache = null; // 이 서버 조각에서 바로 다음 /api/live가 새 값을 보게
        histCache.delete(week + '|' + id);
        return json({ me: meOf({ ...p, live, rev: p.rev + 1 }), fill: r.fill, live: [id, x1, tt, got ? got.n : 1, rev0 + 1] });
      }
    }
    throw new HttpError(409, '거래가 몰려서 저장하지 못했어요. 다시 해 주세요.');
  },

  // 지금 실시간 값: 이번 주에 거래가 있었던 종목만 [종목, x, 마지막 거래 시각, 오늘 거래한 사람 수, rev(거래마다 1씩 느는 번호)].
  // x는 받은 쪽에서 시간에 따라 줄여 씁니다(js/engine.js curve.decay, 1분마다).
  'GET /api/live': async (req, env, now, t) => {
    const week = weeks[LAST];
    const rt = Date.now();
    if (!(liveCache && liveCache.week === week && rt - liveCache.at >= 0 && rt - liveCache.at < LIVE_TTL)) {
      const day = kstDay(t);
      const { results } = await env.DB.prepare('SELECT id, x, t, day, n, rev FROM live_px WHERE week = ?').bind(week).all();
      const items = [];
      for (const r of results) {
        const n = r.day === day ? r.n : 0;
        if (!n && Math.abs(E.curve.decay(r.x, t - r.t, LR)) < 1e-6) continue;
        items.push([r.id, r.x, r.t, n, r.rev]);
      }
      liveCache = { at: rt, week, data: { week, items } };
    }
    return json(Object.assign({ now: t, open: C.marketState(game, now).open }, liveCache.data));
  },

  // 한 종목의 이번 주 흐름 (차트용): [[시각, x, 그 1분 사이 거래 수], ...]
  'GET /api/live/hist': async (req, env, now, t) => {
    const id = new URL(req.url).searchParams.get('id') || '';
    if (!M.stockById.has(id)) throw new HttpError(404, '없는 종목이에요.');
    const week = weeks[LAST];
    const key = week + '|' + id;
    const rt = Date.now();
    const c = histCache.get(key);
    if (c && rt - c.at >= 0 && rt - c.at < HIST_TTL) return json(c.data);
    const { results } = await env.DB.prepare('SELECT t, x FROM live_ev WHERE week = ? AND id = ? ORDER BY t DESC LIMIT 5000').bind(week, id).all();
    results.reverse();
    const events = [];
    for (const r of results) {
      const last = events[events.length - 1];
      if (last && r.t - last[0] < 60000) events[events.length - 1] = [r.t, r.x, last[2] + 1]; // 화면 쪽 저장소와 같이 1분에 한 점
      else events.push([r.t, r.x, 1]);
    }
    const data = { week, id, events };
    if (histCache.size > 400) histCache.clear();
    histCache.set(key, { at: rt, data });
    return json(data);
  },

  // 실전 처음부터 다시: 1,000만 원으로, 순위는 다음 결과부터
  'POST /api/reset': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    if (!(await limit(env, 'reset:' + player.id, 10, 24 * 3600 * 1000, t))) throw new HttpError(429, '오늘은 처음부터 다시 하기를 너무 많이 했어요. 내일 다시 해 주세요.');
    const fresh = E.newPortfolio(CFG, weeks[LAST]);
    await env.DB.prepare('UPDATE players SET live = ?, hold = ?, hold_prev = NULL, trade_week = NULL, joined_week = ?, rev = rev + 1, updated_at = ? WHERE id = ?')
      .bind(JSON.stringify(fresh), JSON.stringify(C.holdOf(fresh)), weeks[LAST], t, player.id).run();
    return json({ me: meOf(await getPlayer(env, player.id)) });
  },

  // 연습 기록: 마지막으로 본 저장 시각(baseAt)보다 서버 것이 새로우면 덮어쓰지 않고 서버 것을 돌려줍니다.
  'PUT /api/practice': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    const body = await readBody(req);
    const chk = C.practiceOf(game, body.practice == null ? null : body.practice);
    if (chk.err) throw new HttpError(400, '연습 기록이 지금 시세 데이터와 맞지 않아요.', { code: 'badPractice' });
    const pr = chk.practice;
    const baseAt = Number(body.baseAt) || 0;
    if (player.practice_at > baseAt) {
      return json({ error: '다른 기기에서 한 연습 기록이 더 새로워요.', code: 'stale', practice: player.practice ? JSON.parse(player.practice) : null, practiceAt: player.practice_at }, 409);
    }
    const at = Math.max(t, player.practice_at + 1);
    const res = await env.DB.prepare('UPDATE players SET practice = ?, practice_at = ?, updated_at = ? WHERE id = ? AND practice_at = ?')
      .bind(pr ? JSON.stringify(pr) : null, at, t, player.id, player.practice_at).run();
    if (res.meta.changes !== 1) throw new HttpError(409, '다른 기기에서 동시에 저장했어요. 다시 해 주세요.', { code: 'race' });
    return json({ practiceAt: at });
  },

  // 다른 기기 연결 코드 만들기 (10분, 한 번만)
  'POST /api/pair': async (req, env, now, t) => {
    const { player } = await auth(req, env, t);
    if (!(await limit(env, 'pairnew:' + player.id, 12, 3600 * 1000, t))) throw new HttpError(429, '연결 코드를 너무 많이 만들었어요. 잠시 뒤 다시 해 주세요.');
    await env.DB.prepare('DELETE FROM pair_codes WHERE expires_at <= ? OR player_id = ?').bind(t, player.id).run();
    const code = newCode();
    await env.DB.prepare('INSERT INTO pair_codes (code_hash, player_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(code), player.id, t + PAIR_TTL).run();
    return json({ code, expiresAt: t + PAIR_TTL });
  },

  // 코드로 누구의 기록인지 미리 보기 (연결 전에 확인용)
  'POST /api/pair/peek': async (req, env, now, t) => {
    const p = await pairPlayer(req, env, t, false);
    const live = JSON.parse(p.live);
    return json({ nick: p.nick, value: E.totalValue(M, live, LAST), trades: live.tx.length, startWeek: live.startWeek });
  },

  'POST /api/pair/claim': async (req, env, now, t) => {
    const p = await pairPlayer(req, env, t, true);
    const token = await addDevice(env, req, p.id, t);
    return json({ token, me: meOf(p) });
  },

  'GET /api/devices': async (req, env, now, t) => {
    const { player, tokenHash } = await auth(req, env, t);
    const { results } = await env.DB.prepare('SELECT token_hash, label, created_at, last_seen FROM devices WHERE player_id = ? ORDER BY created_at')
      .bind(player.id).all();
    return json({ devices: results.map((d) => ({ label: d.label, createdAt: d.created_at, lastSeen: d.last_seen, current: d.token_hash === tokenHash })) });
  },

  // 이 기기만 남기고 다른 기기 연결 끊기 (잃어버린 휴대폰 등)
  'POST /api/devices/forget-others': async (req, env, now, t) => {
    const { player, tokenHash } = await auth(req, env, t);
    const res = await env.DB.prepare('DELETE FROM devices WHERE player_id = ? AND token_hash != ?').bind(player.id, tokenHash).run();
    await env.DB.prepare('DELETE FROM pair_codes WHERE player_id = ?').bind(player.id).run();
    return json({ removed: res.meta.changes });
  },

  // 주간 순위: 가장 최근 측정 주. 계산은 몇 분에 한 번(참가자 id와 수익률만 저장), 닉네임은 보여 줄 때 읽습니다.
  'GET /api/rank': async (req, env, now, t) => {
    const a = await auth(req, env, t, true);
    const w = LAST;
    let R;
    const cached = await env.DB.prepare('SELECT data, computed_at FROM rank_cache WHERE week = ?').bind(weeks[w]).first();
    if (cached && t - cached.computed_at < RANK_TTL) R = JSON.parse(cached.data);
    else if (w < 1) R = { week: weeks[w], index: 0, players: 0, list: [] };
    else {
      const { results } = await env.DB.prepare('SELECT id, joined_week, hold, hold_prev, trade_week FROM players WHERE joined_week <= ?').bind(weeks[w - 1]).all();
      R = C.weekRanking(game, results, w);
      await env.DB.prepare('INSERT INTO rank_cache (week, data, computed_at) VALUES (?, ?, ?) ON CONFLICT(week) DO UPDATE SET data = excluded.data, computed_at = excluded.computed_at')
        .bind(weeks[w], JSON.stringify(R), t).run();
    }
    const top = R.list.slice(0, 50);
    const names = new Map();
    if (top.length) {
      const { results } = await env.DB.prepare(`SELECT id, nick, public FROM players WHERE id IN (${top.map(() => '?').join(',')})`).bind(...top.map((e) => e.id)).all();
      for (const r of results) names.set(r.id, r);
    }
    const myId = a ? a.player.id : null;
    const view = (e) => {
      const n = names.get(e.id);
      return { rank: e.rank, nick: n && n.public ? n.nick : null, r: e.r, alpha: e.r - R.index, me: e.id === myId };
    };
    let me = null;
    if (a) {
      const fresh = !(w >= 1 && a.player.joined_week <= weeks[w - 1]); // 이번 결과가 나온 뒤에 시작(또는 다시 시작)함
      const mine = fresh ? null : R.list.find((e) => e.id === myId);
      me = mine ? { in: true, rank: mine.rank, r: mine.r, alpha: mine.r - R.index } : { in: false, why: fresh ? 'new' : 'noHoldings' };
    }
    return json({
      week: R.week,
      prevWeek: weeks[w - 1] || null,
      index: R.index,
      players: R.players,
      top: top.map(view),
      me,
      myPublic: a ? !!a.player.public : null,
    });
  },
};

// 거래를 거절할 때 같이 보내는 그 종목의 지금 값 (화면이 바로 맞추게)
function liveItem(id, row, week, day, t) {
  return row && row.week === week ? [id, row.x, row.t, row.day === day ? row.n : 0, row.rev] : [id, 0, t, 0, row ? row.rev : 0];
}

// 연결 코드 확인 (잦은 시도를 막고, claim이면 코드를 바로 지움)
async function pairPlayer(req, env, t, consume) {
  if (!(await limit(env, 'pair:' + (await clientKey(req, env)), 30, 10 * 60 * 1000, t))) {
    throw new HttpError(429, '코드를 너무 여러 번 넣었어요. 10분 뒤 다시 해 주세요.');
  }
  const body = await readBody(req);
  const code = normCode(body.code);
  const bad = new HttpError(404, '코드가 맞지 않거나 10분이 지났어요. 처음 기기에서 새 코드를 받아 주세요.', { code: 'badCode' });
  if (code.length !== 8) throw bad;
  const h = await sha256(code);
  const row = consume
    ? await env.DB.prepare('DELETE FROM pair_codes WHERE code_hash = ? AND expires_at > ? RETURNING player_id').bind(h, t).first()
    : await env.DB.prepare('SELECT player_id FROM pair_codes WHERE code_hash = ? AND expires_at > ?').bind(h, t).first();
  if (!row) throw bad;
  const p = await getPlayer(env, row.player_id);
  if (!p) throw bad;
  return p;
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const now = nowOf(env);
    const t = now.getTime();
    const handler = routes[`${req.method} ${url.pathname.replace(/\/+$/, '')}`];
    if (!handler) {
      const known = Object.keys(routes).some((k) => k.endsWith(' ' + url.pathname.replace(/\/+$/, '')));
      return json({ error: known ? '이 방법으로는 쓸 수 없는 주소예요.' : '없는 주소예요.' }, known ? 405 : 404);
    }
    try {
      const res = await handler(req, env, now, t);
      // 가끔 오래된 제한 기록과 지난 코드를 치웁니다.
      if (Math.random() < 0.02) {
        ctx.waitUntil(env.DB.batch([
          env.DB.prepare('DELETE FROM limits WHERE reset_at < ?').bind(t),
          env.DB.prepare('DELETE FROM pair_codes WHERE expires_at < ?').bind(t),
          env.DB.prepare('DELETE FROM live_ev WHERE week < ?').bind(weeks[LAST]),
          env.DB.prepare('DELETE FROM live_who WHERE day < ?').bind(kstDay(t - 2 * 86400000)),
        ]));
      }
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json(Object.assign({ error: e.message }, e.extra || {}), e.status);
      console.error(e && e.stack ? e.stack : e);
      return json({ error: '서버에서 문제가 생겼어요. 잠시 뒤 다시 해 주세요.' }, 500);
    }
  },
};
