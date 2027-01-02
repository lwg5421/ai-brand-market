/*
 * AI 브랜드 증시 — 화면 동작
 * 서버와 같이 배포한 사이트(window.SITE.api)에서는 기록을 서버에 두고 이 기기에는 사본과 열쇠만 둡니다.
 * 서버가 없는 사이트(GitHub Pages, 파일로 열기)에서는 이 기기(localStorage)에만 저장합니다.
 * 계산은 engine.js, 규칙 값은 config.js, 그리기는 views.js, 서버는 server/worker.mjs.
 *
 * 페이지마다 window.PAGE가 있습니다 (tools/build_site.mjs가 넣음).
 *   { kind: 'home' | 'cat' | 'stock' | 'question', key, id, slug, root }
 * 업종·종목·질문 페이지는 내용이 HTML에 미리 들어 있고(검색엔진과 처음 온 사람용), 이 파일이 내 기록에 맞춰 다시 그립니다.
 * 첫 화면 안에서는 #/me(내 자산), #/practice(연습, js/practice.js), #/community(커뮤니티), #/rank(순위)로 움직입니다.
 */
(function () {
  'use strict';

  const DATA = window.MARKET_DATA;
  // 규칙 값 + 업종 민감도(data/balance.js, 없으면 모든 업종 기본값)
  const E = window.Engine;
  const CFG = window.BALANCE && E && E.rules(window.BALANCE, window.BALANCE_BY_CAT);
  const app = document.getElementById('app');
  const sheetRoot = document.getElementById('sheet-root');
  const toastEl = document.getElementById('toast');

  if (!DATA || !CFG || !E || !window.Views) {
    // 미리 그려 둔 내용이 있으면 그대로 두고 알림만 띄웁니다.
    const msg = '<p class="notice" role="alert">데이터를 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요.</p>';
    if (app.children.length) app.insertAdjacentHTML('afterbegin', msg); else app.innerHTML = msg;
    document.documentElement.dataset.ready = '0'; // 못 받은 것으로 끝남: '받는 중' 알림(tools/build_site.mjs SLOW_NOTE)은 거둠
    const waiting = document.getElementById('slow-note');
    if (waiting) waiting.remove();
    // 미리 그려 둔 버튼(다음 주 답 보기, 사기)을 누르면 왜 안 되는지 알려 줍니다
    let failTimer = 0;
    const cannot = () => {
      if (!toastEl) return;
      toastEl.textContent = '데이터를 불러오지 못해 지금은 고를 수 없어요. 페이지를 새로 고쳐 주세요.';
      toastEl.classList.add('show');
      clearTimeout(failTimer);
      failTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
    };
    app.addEventListener('click', (ev) => {
      if (!ev.target.closest('button[data-action], a[href$="#buy"]')) return;
      ev.preventDefault();
      cannot();
    });
    if (window.EARLY) { window.EARLY.classList.remove('is-wait'); cannot(); } // 받는 동안 누른 것이 있으면 바로 알림
    return;
  }

  const PAGE = window.PAGE || { kind: 'home', root: './' };
  const FILE_MODE = location.protocol === 'file:';
  const SERVER = !!(window.SITE && window.SITE.api) && !FILE_MODE;
  // 사이트를 만들 때 같은 코드로 미리 센 값(data/pre.js). 데이터나 규칙이 다르면 쓰지 않고 여기서 직접 셉니다.
  const PREP = window.MARKET_PRE && E.preKey && window.MARKET_PRE.key === E.preKey(DATA, CFG) ? window.MARKET_PRE : null;
  const M = E.createMarket(DATA, CFG, PREP);
  // 미리보기: 이 컴퓨터(localhost)에서 ?preview=1로 열면 가짜 거래와 예시 글로 실시간 화면과 커뮤니티를 봅니다.
  // 화면에 늘 '미리보기'라고 보이고, 배포한 사이트에서는 켜지지 않습니다. ?preview=0이면 끕니다.
  const PREVIEW = (() => {
    if (FILE_MODE || !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return false;
    const q = new URLSearchParams(location.search).get('preview');
    try {
      if (q != null) sessionStorage.setItem('abm.preview', q === '0' ? '' : '1');
      return sessionStorage.getItem('abm.preview') === '1';
    } catch (e) { return q === '1'; }
  })();
  const LV = window.LIVE;
  const LS = LV ? LV.createStore({ M, CFG }) : null; // 평일 실시간 값 (서버 또는 미리보기에서 받음)
  const COMMUNITY = PREVIEW && !!window.Community;   // 서버 커뮤니티를 붙이면 SERVER일 때도 켭니다
  let comm = null;
  const V = window.Views.create({ DATA, CFG, E, M, pre: PREP && PREP.predict, root: PAGE.root || './', fileMode: FILE_MODE, server: SERVER, community: COMMUNITY });
  const { esc, won, num, sign, pct, qtyFmt, weekDate, ICON, link } = V;
  const LAST = M.last;
  const IS_SAMPLE = V.IS_SAMPLE;
  const STORE_KEY = 'ai-brand-market.v1';

  /* ---------- 저장 ---------- */

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.v === 1) return s;
    } catch (e) { /* 저장된 값이 깨졌으면 새로 시작 */ }
    return null;
  }
  let S = load();
  // 저장이 막힌 브라우저(시크릿 창 등)인지. 막혔으면 다른 페이지로 넘어가는 순간 기록이 사라지니 알려 줍니다.
  let storageBroken = false;
  const STORAGE_MSG = '이 브라우저에서는 저장할 수 없어요. 시크릿 창이면 일반 창에서 열어 주세요.';
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); storageBroken = false; } catch (e) { storageBroken = true; toast(STORAGE_MSG); }
  }

  /* ---------- 서버 ---------- */

  const API = (PAGE.root || './') + 'api/';
  class ApiError extends Error {
    constructor(message, status, data) { super(message); this.status = status; this.data = data || {}; }
  }
  async function api(path, method = 'GET', body) {
    const headers = { 'content-type': 'application/json' };
    if (S && S.server && S.server.token) headers.authorization = 'Bearer ' + S.server.token;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 12000);
    let res;
    try {
      res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctrl.signal, cache: 'no-store' });
    } catch (e) {
      throw new ApiError('서버에 닿지 않아요. 인터넷 연결을 확인하고 다시 해 주세요.', 0);
    } finally {
      clearTimeout(timer);
    }
    let data = {};
    try { data = await res.json(); } catch (e) { /* 빈 응답 */ }
    if (!res.ok) throw new ApiError(data.error || `서버에서 문제가 생겼어요 (${res.status}). 잠시 뒤 다시 해 주세요.`, res.status, data);
    return data;
  }
  const linked = () => !!(S && S.server && S.server.token);
  // 시작 요청에 붙이는 1회용 값: 응답을 못 받아 다시 보내도 서버가 기록을 두 번 만들지 않습니다.
  const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  let startKey = null;
  const serverPlay = () => SERVER && linked();

  // 서버가 보낸 내 기록을 이 기기 사본에 반영
  // quiet: 이 기기에서 방금 걸거나 취소한 주문 (그 화면이 따로 알리므로 아래 알림에서 뺌)
  function applyMe(me, quiet) {
    if (!S) return; // 응답을 기다리는 사이 다른 탭에서 연결을 끊었음
    const prev = S.live;
    S.nick = me.nick;
    S.live = me.live;
    S.public = me.public;
    S.joinedWeek = me.joinedWeek;
    save();
    orderNews(prev, S.live, quiet);
  }

  // 다른 기기에서 연결을 끊었거나 기록이 없어졌을 때: 이 기기의 사본을 지우고 첫 화면으로
  function handleUnlinked(e) {
    S = null;
    try { localStorage.removeItem(STORE_KEY); } catch (x) { /* 저장소를 못 쓰는 브라우저 */ }
    closeSheet();
    render();
    toast(e.message);
  }

  // 화면을 열 때, 다시 볼 때: 서버의 내 기록으로 맞춥니다.
  // 서버가 생기기 전에 이 기기에서만 하던 기록이면 서버로 옮깁니다(서버가 거래를 다시 계산해 확인).
  let lastSync = -Infinity;
  let toldOffline = false;
  let toldClosed = false;
  let syncing = false;
  async function syncFromServer() {
    if (!SERVER || !S || (S.server && S.server.local) || syncing) return;
    syncing = true;
    try { await syncOnce(); } finally { syncing = false; }
  }
  async function syncOnce() {
    lastSync = performance.now();
    const before = JSON.stringify([S.nick, S.live, S.public]);
    try {
      if (!linked()) {
        if (!S.createKey) { S.createKey = newKey(); save(); }
        const r = await api('players', 'POST', { nick: S.nick, live: S.live, createKey: S.createKey });
        if (!S) return; // 기다리는 사이 다른 탭에서 기록을 지웠음
        S.server = { token: r.token };
        delete S.createKey;
        applyMe(r.me);
        toast('이 기기의 기록을 서버에 올렸어요. 이제 다른 기기와 연결할 수 있어요.');
      } else {
        const r = await api('me');
        applyMe(r.me);
      }
    } catch (e) {
      if (e.status === 401 && (e.data.code === 'unlinked' || e.data.code === 'noToken')) { handleUnlinked(e); return; }
      if (e.data && e.data.code === 'closed') { // 휴장·결과 대기: 장이 열리면 다시 옮김
        if (!toldClosed) { toldClosed = true; toast(e.message); }
        return;
      }
      if (e.data && e.data.code === 'badState') {
        S.server = { local: true };
        save();
        toast('이 기기의 기록이 지금 시세와 맞지 않아 서버로 옮기지 못했어요. 이 기기에서만 이어 가요.');
        return;
      }
      if (!toldOffline) { toldOffline = true; toast('서버에 닿지 않아 이 기기에 저장된 기록을 보여 드려요.'); }
      return;
    }
    if (S && JSON.stringify([S.nick, S.live, S.public]) !== before && !sheetRoot.querySelector('.sheet')) render();
  }
  const weekIndex = V.weekIndex;

  /* ---------- 관심 종목(♡)과 최근 본 종목: 이 기기에만 저장 (종목 id, 최근 것이 앞) ---------- */
  const WATCH_KEY = 'abm.watch';
  const RECENT_KEY = 'abm.recent';
  const readIds = (k) => {
    try {
      const v = JSON.parse(localStorage.getItem(k) || '[]');
      return Array.isArray(v) ? [...new Set(v.filter((id) => typeof id === 'string' && M.stockById.has(id)))] : [];
    } catch (e) { return []; }
  };
  const writeIds = (k, ids) => { try { localStorage.setItem(k, JSON.stringify(ids)); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ } };
  const watchIds = () => readIds(WATCH_KEY);
  const recentIds = () => readIds(RECENT_KEY);
  function toggleWatch(id) {
    const ids = watchIds();
    const on = !ids.includes(id);
    writeIds(WATCH_KEY, on ? [id, ...ids].slice(0, 200) : ids.filter((x) => x !== id));
    return on;
  }
  // 종목 화면을 열 때마다 맨 앞으로 (20개까지)
  if (PAGE.kind === 'stock' && M.stockById.has(PAGE.id)) writeIds(RECENT_KEY, [PAGE.id, ...recentIds().filter((x) => x !== PAGE.id)].slice(0, 20));

  /* ---------- 실전 ---------- */

  // 실전: 최신 측정 주, 일요일(한국 시간)은 휴장
  function liveCtx() {
    const closed = V.isClosed();
    const stopped = V.tradeStopped();
    return Object.assign({
      mode: 'live',
      w: LAST,
      pf: S.live,
      nick: S.nick,
      canTrade: !stopped,
      closedReason: closed ? V.CLOSED_REASON : stopped ? V.STALE_REASON : '',
      watch: watchIds(),
      setPf(pf) { S.live = pf; save(); },
      // 더 살 수 있는 금액: 사기 창과 같은 계산 (실시간으로 체결하면 실시간 값으로)
      room(s) { return E.maxBuy(M, S.live, s.id, LAST, liveFills() ? { x0: LS.x(s.id), R: LS.R } : null); },
      canOrder: !!orderWhere(),           // 지정가·예약을 걸 수 있는지 (서버에 올리는 중이면 잠시 못 함)
      quickBuy: (s) => quickQuote(s.id),  // 1주 바로 사기 버튼의 금액
    }, liveHooks(S.live));
  }
  const newGame = (nick, live) => ({ v: 1, nick, createdAt: new Date().toISOString(), live, seenWeek: M.weeks[LAST] });
  // 처음 사는 사람(서버가 없는 사이트): 닉네임 창 없이 사기 창부터 엽니다. 사는 순간 1,000만 원으로 시작한 것이 되고, 그냥 닫으면 아무것도 남지 않습니다.
  const firstCtx = () => Object.assign({
    mode: 'live', first: true, w: LAST, pf: E.newPortfolio(CFG, M.weeks[LAST]), canTrade: true,
    setPf(pf) { S = newGame(suggestNick(), pf); save(); },
  }, liveHooks(null));
  // 둘러보는 사람도 실시간 값을 봅니다
  const guestLive = () => Object.assign(V.guestCtx(), { watch: watchIds() }, liveHooks(null));
  // 연습(js/practice.js): 지난 몇 주의 실제 결과로 한 주씩 넘겨 보는 모드. 기록은 실전과 따로, 시작 전에도 할 수 있어요.
  const PR = window.Practice ? window.Practice.create({
    M, E, V, CFG,
    nick: () => (S ? S.nick : null),
    watch: () => watchIds(),
    started: () => !!S,
    openSheet: (...a) => openSheet(...a),
    render: () => render(),
    toast: (...a) => toast(...a),
    countUp: (el) => countUp(el),
    shareWithCard: (...a) => shareWithCard(...a),
    shareUrl: () => shareUrl(),
  }) : null;
  // 지금 연습 중인 화면인지 (첫 화면의 #/practice…)
  const inPractice = () => !!PR && (!PAGE.kind || PAGE.kind === 'home') && route()[0] === 'practice' && PR.active();
  const pageCtx = () => (inPractice() ? PR.ctx() : S ? liveCtx() : guestLive());

  /* ---------- 평일 실시간 값 (js/live.js) ---------- */

  let liveTab = 'up';     // 지금 움직이는 종목: 오르는 중 / 내리는 중
  // 종목 차트의 봉 단위: '1'·'5'·'30'·'60'(분) 또는 'week'(주간). 고른 것은 이 기기에 기억
  const CHART_KEY = 'abm.chart';
  const chartTabOk = (v) => V.CHART_TABS.some(([k]) => k === v);
  let chartTab = (() => { try { const v = localStorage.getItem(CHART_KEY); return chartTabOk(v) ? v : '30'; } catch (e) { return '30'; } })();
  let scrubbing = false;  // 차트를 훑는 동안에는 큰 숫자를 바꾸지 않음
  let previewCtl = null;
  let renderAfterSheet = false; // 창이 열려 있는 동안 실시간 표시가 켜지거나 꺼졌으면, 창을 닫은 뒤 다시 그림

  function liveView() {
    return {
      status: LS.status,
      preview: LS.source === 'preview',
      base: (s) => LS.base(s),
      dev: (s) => LS.dev(s),
      people: (id) => LS.people(id),
      movers: (n, d) => LS.movers(n, d),
      candles: (s) => weekLive(s),             // 이번 주 전체 (범위 막대, 주간 차트의 이번 주 막대)
      candlesAt: (s, m) => liveCandles(s, m),  // 고른 봉 단위로 최근 몇십 개
    };
  }
  // 실전·둘러보기 화면에 넘기는 도구
  function liveHooks(pf) {
    if (!LS || !LS.active()) return {};
    const h = { px: (s) => LS.price(s), chg: (s) => LS.change(s), live: liveView(), liveTab, chartTab };
    if (pf) h.value = () => liveValue(pf);
    return h;
  }
  function liveValue(pf) {
    let v = pf.cash;
    for (const [id, p] of Object.entries(pf.pos)) {
      const s = M.stockById.get(id);
      const pr = s ? LS.price(s) : null;
      if (pr) v += p.qty * pr;
    }
    return v;
  }
  const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
  // 이번 주 전체 봉: 월요일 0시(한국 시간)부터 지금까지, 막대가 40개 안쪽이 되는 간격. 눈금은 0시(요일)와 몇 시간마다.
  // (범위 막대와 주간 차트의 이번 주 막대에 씀. 화면의 실시간 차트는 아래 liveCandles)
  function weekLive(s) {
    const t1 = LS.now();
    const t0 = Date.parse(M.weeks[LAST] + 'T00:00:00+09:00') + 86400000;
    const span = t1 - t0;
    if (!(span > 10 * 60000)) return [];
    const mins = [10, 15, 20, 30, 60, 120, 180, 240, 360, 720].find((m) => span / (m * 60000) <= 40) || 1440;
    const every = span <= 14 * 3600e3 ? 3 : span <= 40 * 3600e3 ? 6 : span <= 4 * 86400e3 ? 12 : 24;
    const hh = (n) => String(n).padStart(2, '0');
    return LS.candles(s, t0, t1, mins * 60000).map((c) => {
      const d = new Date(c.t + 9 * 3600e3);
      const h = d.getUTCHours();
      const m = d.getUTCMinutes();
      const onGrid = m === 0 && h % every === 0;
      return Object.assign(c, {
        v: c.c,
        mins,
        label: `${DAYS[d.getUTCDay()]} ${hh(h)}:${hh(m)}`,
        tick: onGrid ? (h === 0 ? DAYS[d.getUTCDay()] + '요일' : `${h}시`) : null,
      });
    });
  }

  // 화면의 숫자만 바꿉니다(다시 그리지 않음). 값이 바뀐 칸은 잠깐 빨강·파랑으로 깜빡입니다. id가 없으면 보이는 것 모두.
  const reduceMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let calm = false; // 페이지를 열고 처음 받은 값으로 맞출 때는 깜빡이지 않음 (그 순간 값이 바뀐 게 아니라서)
  function flash(el, dir) {
    if (!dir || calm || reduceMotion()) return;
    el.classList.remove('flash-up', 'flash-down');
    void el.offsetWidth; // 같은 칸이 연달아 바뀌어도 다시 깜빡이게
    el.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
  }
  const digits = (t) => Number(String(t).replace(/[^\d]/g, '')) || 0;
  function setMoney(el, v) {
    const text = won(v);
    if (el.textContent === text) return;
    const before = digits(el.textContent);
    el.textContent = text;
    flash(el, Math.sign(Math.round(v) - before));
  }
  function patchLive(id) {
    if (!LS || !LS.active()) return;
    const each = (attr, fn) => document.querySelectorAll(id ? `[${attr}="${CSS.escape(id)}"]` : `[${attr}]`).forEach((el) => {
      const s = M.stockById.get(el.getAttribute(attr));
      if (s) fn(el, s);
    });
    const html = (el, h) => { if (el.innerHTML !== h) el.innerHTML = h; };
    each('data-px', (el, s) => { if (!(scrubbing && el.id === 'big-price')) setMoney(el, LS.price(s)); });
    each('data-pc', (el, s) => { const c = LS.change(s); html(el, c == null ? '<span class="flat">새로 상장</span>' : V.changeText(c)); });
    each('data-pd', (el, s) => html(el, V.changeText(LS.dev(s), 2)));
    each('data-pdiff', (el, s) => { if (!scrubbing) html(el, V.diffText(LS.price(s), M.price(s, LAST - 1), 2)); });
    each('data-live-line', (el, s) => html(el, V.liveLine(liveView(), s)));
    if (!S || !S.live) return;
    const posOf = (s) => S.live.pos[s.id];
    each('data-pv', (el, s) => { const p = posOf(s); if (p) setMoney(el, p.qty * LS.price(s)); });
    each('data-pr', (el, s) => {
      const p = posOf(s);
      if (!p) return;
      const v = p.qty * LS.price(s);
      const r = v / p.cost - 1;
      el.className = `${sign(r)} num`;
      el.textContent = `${won(v - p.cost)} (${pct(r, 2)})`;
    });
    each('data-hr', (el, s) => { const p = posOf(s); if (p) html(el, V.changeText((p.qty * LS.price(s)) / p.cost - 1, 2)); });
    if (tipFor && !tipFor.isConnected) hideTip();
    const total = liveValue(S.live);
    document.querySelectorAll('[data-live-total]').forEach((el) => setMoney(el, total));
    const r = total / CFG.startCash - 1;
    document.querySelectorAll('[data-live-ret]').forEach((el) => { el.className = `${sign(r)} num`; el.textContent = pct(r, 2); });
    document.querySelectorAll('[data-live-stocks]').forEach((el) => setMoney(el, total - S.live.cash));
    document.querySelectorAll('[data-live-gain]').forEach((el) => { el.className = `${sign(r)} num`; el.textContent = gainText(total); });
  }

  // 지금 움직이는 종목 목록과 실시간 차트는 조금 모아서 다시 그립니다
  let moversTimer = null;
  function refreshMovers() {
    if (moversTimer) return;
    moversTimer = setTimeout(() => {
      moversTimer = null;
      const slot = app.querySelector('[data-slot="live-movers-list"]');
      if (slot && LS.active() && !slot.contains(document.activeElement)) slot.innerHTML = V.liveMoversList(pageCtx(), liveTab);
    }, 1500);
  }
  // 실시간 값이 바뀌면 종목 차트(실시간·주간 모두)와 범위 막대를 다시 그립니다. 훑는 중이거나 차트에 키보드가 있으면 건너뜀.
  function redrawLiveChart() {
    if (PAGE.kind !== 'stock' || scrubbing || !LS || !LS.active()) return;
    const svg = app.querySelector('[data-chart="stock-live"], [data-chart="stock"]');
    if (!svg || document.activeElement === svg) return;
    const s = M.stockById.get(PAGE.id);
    if (!s) return;
    const isLive = svg.dataset.chart === 'stock-live';
    const all = weekLive(s);
    const now = LS.price(s);
    const cs = isLive ? liveCandles(s, Number(chartTab)) : V.stockWeekCandles(s, LAST, all, now);
    if (cs.length < 2) return;
    const pf = S ? S.live : null;
    const tmp = document.createElement('div');
    tmp.innerHTML = isLive ? V.candleSvg(cs, V.liveCandleOpts(s, pf)) : V.weekSvg(cs, V.weekOpts(s, pf));
    const next = tmp.firstElementChild;
    svg.replaceWith(next);
    bindStockChart(next, cs, isLive);
    const tb = !isLive && document.getElementById('tbl');
    if (tb) tb.innerHTML = V.candleTable(cs); // 표의 이번 주 줄도 지금 값으로
  }

  // 고른 봉 단위(분)로 최근 막대 몇십 개: PC 60개, 휴대폰 40개. 월요일 0시(한국 시간)보다 앞은 없음.
  // 1분이면 최근 1시간, 5분이면 5시간, 30분이면 30시간, 1시간이면 60시간(PC). 눈금은 단위에 맞춰 10분·1시간·6시간·12시간마다.
  const TICK_MIN = { 1: 10, 5: 60, 30: 360, 60: 720 };
  function liveCandles(s, mins) {
    const m = TICK_MIN[mins] ? mins : 30;
    const t1 = LS.now();
    const week0 = Date.parse(M.weeks[LAST] + 'T00:00:00+09:00') + 86400000;
    if (!(t1 - week0 > 60000)) return [];
    const bucket = m * 60000;
    const bars = window.matchMedia('(min-width: 1024px)').matches ? 60 : 40;
    const cur = week0 + Math.floor((t1 - week0) / bucket) * bucket; // 지금 막대의 시작
    const t0 = Math.max(week0, cur - (bars - 1) * bucket);
    const hh = (n) => String(n).padStart(2, '0');
    return LS.candles(s, t0, t1, bucket).map((c) => {
      const d = new Date(c.t + 9 * 3600e3);
      const h = d.getUTCHours();
      const mm = d.getUTCMinutes();
      const day = h * 60 + mm;
      const tick = day % TICK_MIN[m] === 0 ? (day === 0 ? DAYS[d.getUTCDay()] + '요일' : mm === 0 ? `${h}시` : `${hh(h)}:${hh(mm)}`) : null;
      return Object.assign(c, { v: c.c, mins: m, label: `${DAYS[d.getUTCDay()]} ${hh(h)}:${hh(mm)}`, tick });
    });
  }

  /* ---------- 자산 계산 ---------- */

  const pfValue = V.pfValue;
  const indexReturn = V.indexReturn;

  // 시작부터 w까지 주마다 자산 (거래 기록과 받은 배당을 다시 적용)
  function valueHistory(pf, fromW, toW) {
    const out = [];
    const txs = pf.tx.slice();
    const divs = pf.div || [];
    let cash = CFG.startCash;
    const pos = {};
    let k = 0;
    let d = 0;
    for (let w = fromW; w <= toW; w++) {
      while (d < divs.length && weekIndex(divs[d].week) <= w) cash += divs[d++].amount;
      while (k < txs.length && weekIndex(txs[k].week) <= w) {
        const t = txs[k++];
        if (t.side === 'buy') { cash -= t.amount + t.fee; pos[t.id] = (pos[t.id] || 0) + t.qty; }
        else { cash += t.amount - t.fee; pos[t.id] = (pos[t.id] || 0) - t.qty; }
      }
      let v = cash;
      for (const [id, q] of Object.entries(pos)) {
        const s = M.stockById.get(id);
        const p = s ? M.price(s, w) : null;
        if (p && q > 1e-9) v += q * p;
      }
      out.push({ w, v });
    }
    return out;
  }

  /* ---------- 차트에 손가락·마우스·방향키 연결 ----------
   * onPick(i)로 위의 큰 숫자를 그 주 값으로 바꿉니다(null이면 원래대로).
   */
  function bindChart(svg, series, onPick) {
    if (!svg || series.length < 2) return;
    const W0 = svg.viewBox.baseVal.width || 360;
    const { W, vals, x, y, ix } = svg.dataset.kind === 'week' ? V.weekGeom(series, W0, svg.dataset.fit ? [Number(svg.dataset.fit)] : []) // 평단가까지 넓힌 세로 범위 (그릴 때와 같게)
      : svg.dataset.kind === 'candle' ? V.candleGeom(series, W0, svg.dataset.vol === '1') : V.chartGeom(series, W0);
    const cross = svg.querySelector('.cross');
    const vline = cross.querySelector('line');
    const dot = cross.querySelector('circle');
    let cur = null;
    const show = (i) => {
      if (i == null) { cross.setAttribute('visibility', 'hidden'); cur = null; onPick(null); return; }
      cur = Math.max(0, Math.min(series.length - 1, i));
      cross.setAttribute('visibility', 'visible');
      vline.setAttribute('x1', x(cur));
      vline.setAttribute('x2', x(cur));
      dot.setAttribute('cx', x(cur));
      dot.setAttribute('cy', y(vals[cur]));
      onPick(cur);
    };
    const fromEvent = (ev) => {
      const r = svg.getBoundingClientRect();
      return ix(((ev.clientX - r.left) / r.width) * W);
    };
    svg.addEventListener('pointermove', (ev) => show(fromEvent(ev)));
    svg.addEventListener('pointerdown', (ev) => show(fromEvent(ev)));
    svg.addEventListener('pointerleave', () => show(null));
    svg.addEventListener('blur', () => show(null));
    svg.addEventListener('keydown', (ev) => {
      if (ev.key === 'ArrowLeft') { show(cur == null ? series.length - 1 : cur - 1); ev.preventDefault(); }
      else if (ev.key === 'ArrowRight') { show(cur == null ? series.length - 1 : cur + 1); ev.preventDefault(); }
      else if (ev.key === 'Escape') show(null);
    });
  }

  let headObserver = null;
  function afterStock(ctx, id) {
    const s = M.stockById.get(id);
    if (!s) return;
    // 큰 가격이 화면 위로 지나가면 머리글 제목 옆에 작은 가격을 보입니다 (토스처럼)
    if (headObserver) headObserver.disconnect();
    const bigEl = document.getElementById('big-price');
    const bar = app.querySelector('.topbar');
    if (bigEl && bar && 'IntersectionObserver' in window) {
      headObserver = new IntersectionObserver(([e]) => bar.classList.toggle('show-price', !e.isIntersecting && e.boundingClientRect.top < 80), { rootMargin: '-56px 0px 0px 0px' });
      headObserver.observe(bigEl);
    }
    const liveSvg = app.querySelector('[data-chart="stock-live"]');
    const svg = liveSvg || app.querySelector('[data-chart="stock"]');
    const live = ctx.px && ctx.live;
    if (svg) bindStockChart(svg, liveSvg ? liveCandles(s, Number(chartTab)) : V.stockWeekCandles(s, ctx.w, live ? weekLive(s) : null, live ? ctx.px(s) : null), !!liveSvg);
  }

  // 차트를 훑으면 위의 큰 숫자가 그때 값으로 바뀌고, 손을 떼면 지금 값으로 돌아옵니다.
  function bindStockChart(svg, series, isLive) {
    const big = document.getElementById('big-price');
    const chg = document.getElementById('big-chg');
    let saved = null;
    bindChart(svg, series, (i) => {
      if (i == null) {
        scrubbing = false;
        if (saved) { big.innerHTML = saved[0]; chg.innerHTML = saved[1]; saved = null; }
        if (PAGE.kind === 'stock') patchLive(PAGE.id);
        return;
      }
      if (!saved) saved = [big.innerHTML, chg.innerHTML];
      scrubbing = true;
      const pt = series[i];
      big.textContent = won(pt.v);
      const since = series[series.length - 1].v / pt.v - 1;
      chg.innerHTML = `<span class="muted">${esc(pt.label)}${isLive ? '' : ' 주'}</span>${i === series.length - 1 ? '' : ` <span class="stock-when">그 뒤로</span> ${V.changeText(since, isLive ? 2 : 1)}`}`;
    });
  }

  /* ---------- 용어 설명: ⓘ에 마우스를 대면(휴대폰은 누르면) 말풍선 ---------- */

  const tip = document.createElement('div');
  tip.className = 'term-pop';
  tip.setAttribute('role', 'status'); // 화면 읽기 프로그램이 설명을 읽어 줌
  tip.hidden = true;
  document.body.appendChild(tip);
  let tipFor = null;
  let tipMode = null; // hover: 마우스를 떼면 닫힘, focus: 키보드로 떠나면 닫힘, click: 다시 누르거나 바깥을 누를 때까지
  function hideTip() {
    if (!tipFor) return;
    tipFor.setAttribute('aria-expanded', 'false');
    tipFor = null;
    tipMode = null;
    tip.hidden = true;
    tip.innerHTML = '';
  }
  function showTip(btn, mode) {
    if (tipFor === btn) { if (mode === 'click') tipMode = 'click'; return; }
    hideTip();
    const t = V.termText(btn.dataset.term, { live: !!(LS && LS.active()) });
    if (!t) return;
    tip.innerHTML = `<strong>${esc(t[0])}</strong><span>${esc(t[1])}</span>`;
    tip.hidden = false;
    tipFor = btn;
    tipMode = mode;
    btn.setAttribute('aria-expanded', 'true');
    placeTip();
  }
  // 말풍선 자리: 아이콘 아래(자리가 없으면 위), 화면 밖으로 나가지 않게
  function placeTip() {
    const btn = tipFor;
    const r = btn.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const w = Math.min(288, vw - 24);
    tip.style.width = w + 'px';
    const left = Math.max(12, Math.min(r.left + r.width / 2 - w / 2, vw - w - 12));
    tip.style.left = left + 'px';
    tip.style.setProperty('--tip-x', `${Math.round(r.left + r.width / 2 - left)}px`);
    const h = tip.offsetHeight;
    const below = r.bottom + 10 + h <= window.innerHeight - 8 || r.top - 10 - h < 8;
    tip.style.top = `${Math.round(below ? r.bottom + 10 : r.top - 10 - h)}px`;
    tip.dataset.side = below ? 'below' : 'above';
  }
  document.addEventListener('pointerover', (ev) => {
    if (ev.pointerType !== 'mouse') return;
    const b = ev.target.closest && ev.target.closest('.info');
    if (b) showTip(b, 'hover');
  });
  document.addEventListener('pointerout', (ev) => {
    if (ev.pointerType !== 'mouse' || tipMode !== 'hover') return;
    const b = ev.target.closest && ev.target.closest('.info');
    if (b && b === tipFor && !b.contains(ev.relatedTarget)) hideTip();
  });
  document.addEventListener('focusin', (ev) => {
    const b = ev.target.closest && ev.target.closest('.info');
    if (b && b.matches(':focus-visible')) showTip(b, 'focus');
  });
  document.addEventListener('focusout', (ev) => { if (tipMode === 'focus' && ev.target === tipFor) hideTip(); });
  // Esc는 말풍선부터 닫습니다(열린 시트는 그대로).
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && tipFor) { hideTip(); ev.stopImmediatePropagation(); } }, true);
  // 스크롤하면 말풍선이 아이콘을 따라가고, 아이콘이 화면 밖으로 나가면 닫힘
  let tipRaf = 0;
  window.addEventListener('scroll', () => {
    if (!tipFor || tipRaf) return;
    tipRaf = requestAnimationFrame(() => {
      tipRaf = 0;
      if (!tipFor) return;
      const r = tipFor.getBoundingClientRect();
      if (!tipFor.isConnected || r.bottom < 0 || r.top > window.innerHeight) hideTip();
      else placeTip();
    });
  }, { passive: true, capture: true });
  window.addEventListener('resize', () => { if (tipFor) hideTip(); });

  /* ---------- 사기·팔기 시트 ---------- */

  let sheetCleanup = null;
  function closeSheet() {
    hideTip();
    sheetRoot.innerHTML = '';
    if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
    placeToast();
    if (renderAfterSheet) { renderAfterSheet = false; render(); }
  }

  function openSheet(html, onOpen, returnFocus, onClose) {
    if (sheetCleanup) closeSheet();
    toastEl.classList.remove('show');
    sheetRoot.innerHTML = `<div class="scrim" data-action="close-sheet"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title"><div class="sheet-grip" aria-hidden="true"></div>${html}</div>`;
    const sheet = sheetRoot.querySelector('.sheet');
    const onKey = (ev) => {
      if (ev.key === 'Escape') closeSheet();
      if (ev.key === 'Tab') {
        const f = [...sheet.querySelectorAll('button, input, textarea, a[href]')].filter((el) => !el.disabled && el.getClientRects().length);
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (!sheet.contains(document.activeElement)) { (ev.shiftKey ? last : first).focus(); ev.preventDefault(); } // 창이 막 열려 초점이 아직 밖에 있을 때
        else if (ev.shiftKey && document.activeElement === first) { last.focus(); ev.preventDefault(); }
        else if (!ev.shiftKey && document.activeElement === last) { first.focus(); ev.preventDefault(); }
      }
    };
    document.addEventListener('keydown', onKey);
    sheetCleanup = () => {
      document.removeEventListener('keydown', onKey);
      if (onClose) onClose();
      if (returnFocus && returnFocus.isConnected) returnFocus.focus();
    };
    if (onOpen) onOpen(sheet);
  }

  /* ---------- 종목 검색 (휴대폰: 화면 전체, PC: 위쪽 창, / 키) ---------- */
  // 적는 대로 결과가 바뀌고, ↓↑로 결과 사이를 옮기고, Enter는 맨 위 결과를 엽니다. 결과 줄의 값은 실시간으로 바뀝니다(data-px).
  function openSearch(opener) {
    const ctx = Object.assign(pageCtx(), { recent: recentIds() });
    let sayTimer = null;
    openSheet(`<h2 id="sheet-title" class="visually-hidden">종목 검색</h2>
      <form class="search-top" role="search" data-form="search">
        <label class="search-field">${ICON.search}<input id="search-q" type="search" placeholder="브랜드나 업종 이름" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" aria-label="브랜드나 업종 이름" aria-controls="search-results" aria-describedby="search-say"></label>
        <button type="button" class="link-btn search-close" data-action="close-sheet">닫기</button>
      </form>
      <p class="visually-hidden" id="search-say" aria-live="polite"></p>
      <div class="search-results" id="search-results">${V.searchResults(ctx, '').html}</div>`, (sheet) => {
      sheet.classList.add('search-sheet');
      const input = sheet.querySelector('#search-q');
      const box = sheet.querySelector('#search-results');
      const sayEl = sheet.querySelector('#search-say');
      const rows = () => [...box.querySelectorAll('a.row')];
      // 최근 본 종목 지우기: 빈 칸 안내만 남기고 검색 칸으로
      box.addEventListener('click', (ev) => {
        if (!ev.target.closest('[data-action="recent-clear"]')) return;
        ctx.recent = [];
        box.innerHTML = V.searchResults(ctx, input.value).html;
        input.focus();
      });
      input.addEventListener('input', () => {
        const r = V.searchResults(ctx, input.value);
        box.innerHTML = r.html;
        box.scrollTop = 0;
        // 화면 읽기 프로그램에는 치는 동안 매번이 아니라 잠깐 멈췄을 때 한 번 알려 줌
        clearTimeout(sayTimer);
        sayTimer = setTimeout(() => { sayEl.textContent = r.say; }, 500);
      });
      sheet.querySelector('form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const first = rows()[0];
        if (first) first.click();
      });
      sheet.addEventListener('keydown', (ev) => {
        if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
        const list = rows();
        if (!list.length) return;
        const i = list.indexOf(document.activeElement);
        if (document.activeElement === input) {
          if (ev.key === 'ArrowDown') { ev.preventDefault(); list[0].focus(); }
          return;
        }
        if (i < 0) return;
        ev.preventDefault();
        if (ev.key === 'ArrowDown') (list[i + 1] || list[i]).focus();
        else (i === 0 ? input : list[i - 1]).focus();
      });
      input.focus();
    }, opener, () => clearTimeout(sayTimer));
  }

  // 사고파는 단위: 'qty' 수량(1주씩, 기본) | 'won' 금액. 바꾸면 이 화면에 있는 동안은 그대로예요.
  let tradeUnit = 'qty';
  const STEP_ICON = {
    minus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 12h12"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>',
  };

  // 사기 창이 실시간 값으로 계산하고 체결하는지. 창에 보인 금액과 실제 체결이 같은 계산(E.quote)과 같은 값을 씁니다.
  // 서버판: 서버에 올린 기록은 서버가 실시간 값으로 체결하고, 이 기기에만 두기로 한 기록도 실시간 값으로 계산합니다.
  //   아직 서버에 올리지 않은 기록은 그 주 시세로 체결합니다(올릴 때 서버가 그 주 시세로 다시 계산해 확인하므로).
  // 서버 없는 판: 미리보기일 때만 (이 기기 안의 가짜 거래와 같이 움직임).
  const liveFills = () => !!(LS && LS.active()) && (SERVER ? serverPlay() || !!(S && S.server && S.server.local) : !!previewCtl);
  const MOVED_MSG = '그사이 값이 바뀌었어요. 바뀐 금액을 확인하고 다시 눌러 주세요.';
  const sameQuote = (a, b) => Math.round(a.amount) === Math.round(b.amount) && a.fee === b.fee && Math.abs(a.qty - b.qty) <= 1e-9 * Math.max(1, b.qty);

  /* ---------- 걸어 두는 주문 (지정가, 예약)과 1주 바로 사기 ----------
   * 규칙과 계산은 js/engine.js orders (서버와 같은 코드). 서버가 있으면 서버가 체결하고(화면을 닫아 둬도),
   * 서버가 없는 판에서는 이 기기가 같은 규칙으로 체결합니다(runLocalOrders).
   */
  const O = E.orders;
  // 주문을 어디서 처리하나: 'server' 서버가 체결 | 'local' 이 기기가 체결 | null 기록을 서버에 올리는 중이라 잠시 못 함
  const orderWhere = () => (!S ? null : !SERVER ? 'local' : serverPlay() ? 'server' : S.server && S.server.local ? 'local' : null);
  const UPLOADING = '기록을 서버에 올리는 중이에요. 잠시 뒤 다시 해 주세요.';
  const KIND_NAME = { market: '시장가', limit: '지정가', next: '예약' };
  // 주문 방식 고르기: 지정가는 값이 움직이는 판(실시간 체결)에서만, 휴장에는 예약만
  function kindSeg(cur) {
    const stopped = V.tradeStopped();
    const items = [['market', !stopped]];
    if (liveFills()) items.push(['limit', !stopped && !!orderWhere()]);
    items.push(['next', !!orderWhere()]);
    return `<div class="kind-row"><div class="seg kind-seg" role="group" aria-label="주문 방식">${items.map(([k, on]) => `<button type="button" data-kind="${k}" aria-pressed="${k === cur}"${on ? '' : ' disabled'}>${KIND_NAME[k]}</button>`).join('')}</div>${V.info('orderKind')}</div>`;
  }
  const tickOf = (p) => { const t = (CFG.ticks || [[Infinity, CFG.tick || 10]]).find(([below]) => below == null || p < below); return t ? t[1] : 1; };
  const newOid = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (x) => x.toString(16).padStart(2, '0')).join('');
  const stockName = (id) => { const s = M.stockById.get(id); return s ? s.name : id; };
  const orderWhat = (o, fill) => (o.side === 'buy' && o.amount != null ? `${won(fill ? fill.amount : o.amount)}어치` : `${qtyFmt(fill ? fill.qty : o.qty)}주`);
  const placedMsg = (o) => (o.kind === 'limit'
    ? `지정가 주문을 걸었어요. 1주 ${won(o.px)} ${o.side === 'buy' ? '이하가' : '이상이'} 되면 ${qtyFmt(o.qty)}주를 ${o.side === 'buy' ? '사요' : '팔아요'}.`
    : `예약을 걸었어요. ${V.nextOpenText()} ${orderWhat(o)} ${o.side === 'buy' ? '사요' : '팔아요'}.`);
  const filledMsg = (o, f) => `${stockName(o.id)} ${orderWhat(o, f)} ${o.side === 'buy' ? '샀어요' : '팔았어요'} (${KIND_NAME[o.kind]}, 1주 평균 ${won(f.price)})`;
  function newsText(o) {
    if (o.end === 'filled') return `${KIND_NAME[o.kind]} 주문이 체결됐어요: ${stockName(o.id)} ${orderWhat(o, { amount: o.amount, qty: o.filled })} ${o.side === 'buy' ? '샀어요' : '팔았어요'}, 1주 평균 ${won(o.price)}`;
    if (o.end === 'expired') return `${stockName(o.id)} 지정가 주문이 이번 주 장이 끝나 취소됐어요. 묶여 있던 것이 풀렸어요.`;
    return `${stockName(o.id)} ${KIND_NAME[o.kind]} 주문을 체결하지 못해 취소했어요. ${o.reason || ''}`;
  }
  // 걸어 둔 주문이 끝났으면(체결, 장이 끝나 취소, 체결할 수 없어 취소) 알려 줍니다. 다른 기기에서 한 취소는 알리지 않음
  // later: 방금 사고판 알림을 먼저 보이고 그 뒤에 알릴 때 (ms)
  function orderNews(prev, next, quiet, later) {
    if (!prev || !next) return;
    const had = new Set((prev.orders || []).map((o) => o.oid));
    const seen = new Set((prev.orderLog || []).map((o) => o.oid + ':' + o.end));
    const news = (next.orderLog || []).filter((o) => had.has(o.oid) && !seen.has(o.oid + ':' + o.end) && o.oid !== quiet && o.end !== 'cancelled');
    if (!news.length) return;
    const say = () => toast(news.length === 1 ? newsText(news[0]) : `걸어 둔 주문 ${news.length}개가 끝났어요. 내 자산에서 확인해 보세요.`, 4500);
    if (later) setTimeout(say, later);
    else say();
  }
  // AI 첫 답 배당: 서버판은 서버가 주고, 그 밖에는 이 기기가 같은 규칙(engine.js payDividends)으로 받습니다.
  // 새 결과를 처음 볼 때, 그 주에 사고팔거나 주문이 체결되기 전에 받아야 해서 화면을 열자마자 부릅니다. 결과: 이번에 받은 기록
  function payLocalDividends() {
    if (!S || !S.live || serverPlay()) return [];
    const r = E.payDividends(M, S.live, LAST);
    if (r.state === S.live) return [];
    S.live = r.state;
    save();
    return r.paid;
  }
  // 서버가 없는 판: 이 기기가 같은 규칙으로 체결하고, 이번 주 장이 끝난 지정가를 끝냅니다. 결과: 일어난 일 목록
  function runLocalOrders(quiet, later) {
    if (orderWhere() !== 'local' || !(S.live.orders || []).length) return [];
    const L = liveFills();
    const res = O.run(M, S.live, LAST, Date.now(), M.weeks[LAST], !V.tradeStopped(), L ? (id) => ({ x0: LS.x(id), R: LS.R }) : null);
    if (!res.events.length) return [];
    const prev = S.live;
    S.live = res.state;
    save();
    for (const e of res.events) if (e.type === 'filled' && previewCtl && L && e.x1 != null) previewCtl.mine(e.order.id, e.order.side, e.x1);
    orderNews(prev, S.live, quiet, later);
    if (!quiet) { if (sheetRoot.querySelector('.sheet')) renderAfterSheet = true; else render(); }
    return res.events;
  }
  // 내가 사고판 뒤: 값이 움직였으니 걸어 둔 주문을 다시 봄 (서버는 거래 뒤에 확인하므로 잠시 뒤 기록을 받음)
  let syncSoon = null;
  function syncAfter(ms) {
    if (!serverPlay() || syncSoon) return;
    syncSoon = setTimeout(() => { syncSoon = null; syncFromServer(); }, ms);
  }
  function afterOwnTrade() {
    if (!S || !(S.live.orders || []).length) return;
    if (orderWhere() === 'server') syncAfter(1500);
    else runLocalOrders(null, 1500); // 체결은 바로, 알림은 방금 사고판 알림 뒤에
  }

  async function cancelOrder(oid, btn) {
    const where = orderWhere();
    if (!S || !oid) return;
    if (!where) { toast(UPLOADING); return; }
    if (btn) btn.disabled = true;
    if (where === 'server') {
      try {
        applyMe((await api('orders/cancel', 'POST', { oid })).me, oid);
        toast('주문을 취소했어요. 묶여 있던 것이 풀렸어요.');
      } catch (e) {
        if (e.status === 401) { handleUnlinked(e); return; }
        if (e.data && e.data.me) applyMe(e.data.me);
        toast(e.message);
      }
    } else {
      const next = O.close(S.live, oid, 'cancelled', Date.now());
      if (next) { S.live = next; save(); toast('주문을 취소했어요. 묶여 있던 것이 풀렸어요.'); } else toast('이미 체결됐거나 끝난 주문이에요.');
    }
    if (sheetRoot.querySelector('.sheet')) renderAfterSheet = true;
    else render();
  }

  // 1주 바로 사기: 처음 누르면 낼 금액을 보여 주고(5초), 한 번 더 누르면 그 금액으로 삽니다.
  // 버튼의 금액 = 사기 창과 같은 계산(E.quote) = 실제로 낼 금액. 누르는 사이 값이 바뀌면 바뀐 금액을 보여 주고 다시 누르게 합니다.
  let armed = null; // { id, q, timer }
  const quickQuote = (id) => E.quote(M, S.live, id, 'buy', { qty: 1 }, LAST, liveFills() ? { x0: LS.x(id), R: LS.R } : null);
  function quickPaint(btn, q, on, moved) {
    btn.classList.toggle('armed', on);
    const label = btn.querySelector('.qb-label');
    const amt = btn.querySelector('.qb-amt');
    const lt = on ? (moved ? '값이 바뀌었어요. 한 번 더 누르면 사요' : '한 번 더 누르면 사요') : '1주 바로 사기';
    const at = on ? `1주 ${won(q.amount)} + 수수료 ${won(q.fee)}` : won(q.amount);
    if (label.textContent !== lt) label.textContent = lt;
    if (amt.textContent !== at) amt.textContent = at;
  }
  function quickRefresh() {
    if (!S) return;
    app.querySelectorAll('.quick-buy').forEach((btn) => {
      const q = quickQuote(btn.dataset.id);
      btn.disabled = !q.ok;
      if (!q.ok) return;
      const on = !!armed && armed.id === btn.dataset.id;
      if (on && !sameQuote(q, armed.q)) { armed.q = q; quickPaint(btn, q, true, true); } // 값이 바뀌면 버튼의 금액도 바로 바꿈
      else quickPaint(btn, q, on, false);
    });
  }
  function disarm() {
    if (!armed) return;
    clearTimeout(armed.timer);
    armed = null;
    quickRefresh();
  }
  async function quickBuy(btn) {
    const id = btn.dataset.id;
    const s = M.stockById.get(id);
    if (!S || !s) return;
    if (V.tradeStopped()) { toast(V.isClosed() ? V.CLOSED_REASON : V.STALE_REASON); return; }
    const q = quickQuote(id);
    if (!q.ok) { disarm(); toast(q.reason); return; }
    if (!armed || armed.id !== id || !sameQuote(q, armed.q)) {
      const moved = !!armed && armed.id === id;
      if (armed) clearTimeout(armed.timer);
      armed = { id, q, timer: setTimeout(disarm, 5000) };
      quickPaint(btn, q, true, moved);
      return;
    }
    clearTimeout(armed.timer);
    armed = null;
    btn.disabled = true;
    let fill;
    if (serverPlay()) {
      try {
        const r = await api('trade', 'POST', { id, side: 'buy', qty: 1, px: q.price });
        applyMe(r.me);
        fill = r.fill;
        if (LS && Array.isArray(r.live)) LS.sync(r.live[0], r.live[1], r.live[2], r.live[3], r.live[4], 'buy');
      } catch (e) {
        btn.disabled = false;
        if (e.status === 401) { handleUnlinked(e); return; }
        if (e.data && e.data.code === 'moved' && LS && Array.isArray(e.data.live)) LS.sync(e.data.live[0], e.data.live[1], e.data.live[2], e.data.live[3], e.data.live[4]);
        quickRefresh();
        toast(e.message);
        return;
      }
    } else {
      const L = liveFills() ? { x0: LS.x(id), R: LS.R } : null;
      const res = E.buy(M, S.live, id, null, LAST, Date.now(), { qty: 1, live: L });
      if (!res.ok) { btn.disabled = false; toast(res.reason); return; }
      fill = res.fill;
      fill.week = M.weeks[LAST];
      delete fill.w;
      S.live = res.state;
      save();
      if (previewCtl && L) previewCtl.mine(id, 'buy', res.x1);
    }
    toast(`${s.name} 1주 샀어요${Math.round(fill.amount) !== Math.round(q.amount) ? ` (그사이 값이 바뀌어 ${won(fill.amount)})` : ''}`);
    render();
    afterOwnTrade();
  }

  // 걸어 두는 주문 창. kind 'limit' 지정가: 1주 가격과 수량 | 'next' 예약: 사기는 금액, 팔기는 수량
  function openOrder(ctx, id, side, kind, opener) {
    const s = M.stockById.get(id);
    const w = ctx.w;
    const isBuy = side === 'buy';
    const isLimit = kind === 'limit';
    const byAmount = !isLimit && isBuy; // 다음 주 값은 아직 모르니 예약 사기는 금액으로
    const live = !!ctx.px && liveFills();
    const B = M.price(s, w);
    const nowPx = () => (live ? ctx.px(s) : B);
    const liveArg = () => (live ? { x0: LS.x(id), R: LS.R } : null);
    const fee = CFG.feeRate;
    const range = O.range(M, s, w);
    const held = () => O.held(M, S.live);
    const avail = () => { const p = S.live.pos[id]; return p ? Math.max(0, p.qty - (held().qty[id] || 0)) : 0; };
    const freeCash = () => S.live.cash - held().cash;
    const qtyQuick = isBuy ? [['10%', 0.1], ['25%', 0.25], ['50%', 0.5], ['최대', 'max']] : [['10%', 0.1], ['25%', 0.25], ['50%', 0.5], ['전부', 'all']];
    const p0 = nowPx();
    const html = `<h2 id="sheet-title">${esc(s.name)} ${isLimit ? (isBuy ? '얼마에 살까요?' : '얼마에 팔까요?') : (isBuy ? '예약해서 살까요?' : '예약해서 팔까요?')}</h2>
      <p class="sheet-sub num">1주 <span${live ? ` data-px="${esc(id)}"` : ''}>${p0 != null ? won(p0) : '–'}</span>${live ? ` ${V.livePill(ctx.live)}` : ''}</p>
      ${kindSeg(kind)}
      <form data-form="order" novalidate>
        ${isLimit ? `<label class="field-label" for="opx">1주 가격${V.info('limit')}</label>
        <div class="amount"><input id="opx" name="opx" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="o-when order-err"><span>원</span>
          <span class="stepper"><button type="button" data-pstep="-1" aria-label="가격 한 단계 내리기">${STEP_ICON.minus}</button><button type="button" data-pstep="1" aria-label="가격 한 단계 올리기">${STEP_ICON.plus}</button></span></div>
        <div class="quick">${(isBuy ? [['지금 값', 0], ['-1%', -0.01], ['-3%', -0.03], ['-5%', -0.05]] : [['지금 값', 0], ['+1%', 0.01], ['+3%', 0.03], ['+5%', 0.05]]).map(([l, v]) => `<button type="button" data-pq="${v}">${esc(l)}</button>`).join('')}</div>` : ''}
        <label class="field-label" for="oamt">${byAmount ? '금액' : '수량'}${isLimit ? '' : V.info('next')}</label>
        <div class="amount"><input id="oamt" name="oamt" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="o-when order-err"><span>${byAmount ? '원' : '주'}</span>
          ${byAmount ? '' : `<span class="stepper"><button type="button" data-step="-1" aria-label="1주 빼기">${STEP_ICON.minus}</button><button type="button" data-step="1" aria-label="1주 더하기">${STEP_ICON.plus}</button></span>`}</div>
        <div class="quick">${(byAmount ? [['+10만', 100000], ['+50만', 500000], ['+100만', 1000000], ['최대', 'max']] : qtyQuick).map(([l, v]) => `<button type="button" data-q="${v}">${esc(l)}</button>`).join('')}</div>
        <ul class="info-rows" id="order-info">
          ${isLimit ? '<li><span>주문 금액</span><strong class="num" id="o-sum">0원</strong></li>' : ''}
          ${isBuy ? `<li><span>수수료 ${(fee * 100).toFixed(1)}%${V.info('fee')}</span><strong class="num" id="o-fee">0원</strong></li>
          <li><span>묶이는 현금${V.info('held')}</span><strong class="num" id="o-held">0원</strong></li>
          <li><span>주문에 쓸 수 있는 현금</span><strong class="num" id="o-free">${won(freeCash())}</strong></li>`
          : `<li><span>묶이는 수량${V.info('heldQty')}</span><strong class="num" id="o-held">0주</strong></li>
          <li><span>팔 수 있는 수량</span><strong class="num" id="o-free">${esc(qtyFmt(avail()))}주</strong></li>`}
        </ul>
        <p class="order-when" id="o-when" aria-live="polite"></p>
        <p class="form-error" id="order-err" role="alert"></p>
        <button class="btn block${isBuy ? ' buy' : ''}" type="submit" id="order-go" disabled>${isLimit ? '지정가 주문 걸기' : '예약 걸기'}</button>
      </form>`;
    let cleanup = null;
    openSheet(html, (sheet) => {
      const form = sheet.querySelector('form');
      const $ = (sel) => sheet.querySelector(sel);
      const setText = (sel, t) => { const el = $(sel); if (el && el.textContent !== t) el.textContent = t; };
      const pxIn = $('#opx');
      const amtIn = $('#oamt');
      let sellAll = false; // '전부': 묶이지 않은 수량을 소수점까지 모두
      let busy = false;
      const readInt = (el) => Number(String(el.value).replace(/[^\d]/g, '')) || 0;
      const putInt = (el, v) => { const t = v > 0 ? num(v) : ''; if (el.value !== t) el.value = t; };
      const clampPx = (v) => Math.max(range.lo, Math.min(range.hi, v));
      // 지금 입력으로 만든 주문 요청 (서버에 보내는 모양 그대로)
      const reqNow = () => {
        const r = { kind, side, id };
        if (isLimit) r.px = readInt(pxIn);
        if (byAmount) r.amount = readInt(amtIn);
        else if (sellAll) r.all = true;
        else r.qty = readInt(amtIn);
        return r;
      };
      // 살 수 있는 최대 수량 (지정가 사기): 쓸 수 있는 현금과 한 종목 비중 한도 중 작은 쪽
      const maxBuyQty = (px) => {
        if (!(px > 0)) return 0;
        let n = Math.floor(freeCash() / (px * (1 + fee)));
        while (n > 0 && n * px + Math.round(n * px * fee) > freeCash()) n--;
        return Math.max(0, Math.min(n, Math.floor((E.buyLimit(M, S.live, id, w).room + 1e-6) / B)));
      };
      const update = () => {
        const r = reqNow();
        if (sellAll) amtIn.value = qtyFmt(avail());
        const q = sellAll ? avail() : r.qty || 0;
        if (isBuy) {
          const a = isLimit ? q * (r.px || 0) : r.amount || 0;
          if (isLimit) setText('#o-sum', won(a));
          setText('#o-fee', won(Math.round(a * fee)));
          setText('#o-held', won(a + Math.round(a * fee)));
          setText('#o-free', won(freeCash()));
        } else {
          setText('#o-held', `${qtyFmt(q)}주`);
          setText('#o-free', `${qtyFmt(avail())}주`);
        }
        const typed = (isLimit ? r.px > 0 : true) && (byAmount ? r.amount > 0 : q > 0);
        const chk = typed ? O.make(M, S.live, Object.assign({ oid: 'check' }, r), w, Date.now(), M.weeks[LAST]) : null;
        let when = '';
        if (chk && chk.ok) {
          const o = chk.order;
          if (isLimit && O.ready(M, o, w, liveArg())) {
            const qq = E.quote(M, S.live, id, side, { qty: o.qty }, w, liveArg());
            when = `지금 값으로 바로 체결돼요${qq.ok ? ` (1주 평균 ${won(qq.price)})` : ''}.`;
          } else if (isLimit) {
            // 지금 값으로 걸어도 사면 값이 오르고 팔면 내리므로, 지금 사고팔 때의 평균 가격을 같이 보여 줌
            const qq = E.quote(M, S.live, id, side, { qty: o.qty }, w, liveArg());
            when = `1주 평균 가격이 ${won(o.px)} ${isBuy ? '이하가' : '이상이'} 되면 ${qtyFmt(o.qty)}주를 한 번에 ${isBuy ? '사요' : '팔아요'}. ${V.endText(o.until)}까지 기다려요.${qq.ok ? ` 지금 ${isBuy ? '사면' : '팔면'} 1주 평균 ${won(qq.price)}이에요.` : ''}`;
          }
          else when = `${V.nextOpenText()} 그때 값으로 ${isBuy ? `${won(o.amount)}어치 사요` : `${qtyFmt(o.qty)}주 팔아요`}.`;
        }
        setText('#o-when', when);
        setText('#order-err', chk && !chk.ok ? chk.reason : '');
        $('#order-go').disabled = busy || !(chk && chk.ok);
        return chk;
      };
      // 처음 값: 지정가는 지금 값, 수량은 1주 (1주보다 적게 가졌으면 전부)
      if (isLimit && p0 != null) putInt(pxIn, clampPx(M.roundTick(p0)));
      if (!byAmount) {
        if (!isBuy && avail() < 1) sellAll = avail() > 1e-9;
        else if (isBuy ? maxBuyQty(readInt(pxIn) || p0) >= 1 || !isLimit : true) amtIn.value = '1';
      }
      sheet.addEventListener('click', (ev) => {
        const t = ev.target;
        const k = t.closest('[data-kind]');
        if (k) {
          if (k.disabled || k.dataset.kind === kind) return;
          if (k.dataset.kind === 'market') openTrade(liveCtx(), id, side, opener);
          else openOrder(liveCtx(), id, side, k.dataset.kind, opener);
          return;
        }
        const pq = t.closest('[data-pq]');
        const ps = t.closest('[data-pstep]');
        const qb = t.closest('.quick button[data-q]');
        const st = t.closest('[data-step]');
        if (pq) { const v = nowPx(); if (v != null) putInt(pxIn, clampPx(M.roundTick(v * (1 + Number(pq.dataset.pq))))); }
        else if (ps) { const v = readInt(pxIn) || M.roundTick(nowPx()); putInt(pxIn, clampPx(v + Number(ps.dataset.pstep) * tickOf(v))); }
        else if (qb) {
          const v = qb.dataset.q;
          sellAll = v === 'all';
          if (byAmount) {
            let max = Math.floor(freeCash() / (1 + fee));
            while (max > 0 && max + Math.round(max * fee) > freeCash()) max--;
            putInt(amtIn, v === 'max' ? max : Math.min(max, readInt(amtIn) + Number(v)));
          } else if (!sellAll) {
            const top = isBuy ? (isLimit ? maxBuyQty(readInt(pxIn)) : 0) : Math.floor(avail() + 1e-9);
            putInt(amtIn, v === 'max' ? top : Math.min(top, Math.max(1, Math.floor(top * Number(v)))));
          }
        } else if (st) {
          const cur = sellAll ? avail() : readInt(amtIn);
          sellAll = false;
          putInt(amtIn, Math.max(0, (Number(st.dataset.step) < 0 ? Math.ceil(cur - 1e-9) - 1 : Math.floor(cur + 1e-9) + 1)));
        } else if (t.closest('.amount') && !t.closest('button, input')) { t.closest('.amount').querySelector('input').focus(); return; }
        else return;
        update();
      });
      form.addEventListener('input', (ev) => {
        if (ev.target === amtIn) sellAll = false;
        if (ev.target === pxIn || ev.target === amtIn) putInt(ev.target, readInt(ev.target));
        update();
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const chk = update();
        if (!chk || !chk.ok) return;
        const where = orderWhere();
        if (!where) { setText('#order-err', UPLOADING); return; }
        if (isLimit && V.tradeStopped()) { setText('#order-err', V.isClosed() ? V.CLOSED_REASON : V.STALE_REASON); return; }
        const r = reqNow();
        busy = true;
        $('#order-go').disabled = true;
        let msg;
        if (where === 'server') {
          try {
            const res = await api('orders', 'POST', r);
            applyMe(res.me, res.order.oid);
            if (LS && Array.isArray(res.live)) LS.sync(res.live[0], res.live[1], res.live[2], res.live[3], res.live[4], side);
            const f = (res.me.live.tx || []).find((x) => x.oid === res.order.oid);
            msg = f ? filledMsg(res.order, f) : placedMsg(res.order);
          } catch (e) {
            busy = false;
            if (e.status === 401) { handleUnlinked(e); return; }
            $('#order-go').disabled = false;
            setText('#order-err', e.message);
            return;
          }
        } else {
          const oid = newOid();
          const made = O.make(M, S.live, Object.assign({ oid }, r), w, Date.now(), M.weeks[LAST]);
          if (!made.ok) { busy = false; setText('#order-err', made.reason); update(); return; }
          S.live = Object.assign({}, S.live, { orders: (S.live.orders || []).concat([made.order]) });
          save();
          const done = runLocalOrders(oid).find((e) => e.order.oid === oid && e.type === 'filled');
          msg = done ? filledMsg(made.order, done.fill) : placedMsg(made.order);
        }
        closeSheet();
        toast(msg, 4000);
        render();
      });
      // 값이 움직이면 '바로 체결돼요' 안내를 다시 계산
      if (live) {
        let lastX = LS.x(id);
        const tick = () => { const x = LS.x(id); if (x !== lastX && !busy && form.isConnected) { lastX = x; update(); } };
        const off = LS.on((e) => { if (e.type === 'tick' && e.id === id) tick(); });
        const timer = setInterval(tick, 1000);
        cleanup = () => { off(); clearInterval(timer); };
      }
      update();
      setTimeout(() => { const i = isLimit ? pxIn : amtIn; if (i) i.focus(); }, 50);
    }, opener, () => { if (cleanup) cleanup(); });
  }

  const FIRST_BUY = CFG && CFG.startCash / 10; // 처음 사는 사람에게 미리 넣어 두는 금액
  // again: 창을 다시 열 때 이어 받을 입력 { value, all, msg } (창을 연 뒤 체결하는 곳이 바뀌었을 때)
  function openTrade(ctx, id, side, opener, again) {
    const s = M.stockById.get(id);
    const w = ctx.w;
    // 실시간이면 사는 만큼 오르고 파는 만큼 내리는 값으로 계산하고 체결합니다 (서버도 같은 계산)
    const live = ctx.mode === 'live' && !!ctx.px && liveFills();
    const B = M.price(s, w);                       // 그 주 시세(기준가): 실시간 값이 출발하는 값
    const liveArg = () => (live ? { x0: LS.x(id), R: LS.R } : null);
    const nowPx = () => (live ? ctx.px(s) : B);    // 지금 1주 값
    const pos = ctx.pf.pos[id];
    const isBuy = side === 'buy';
    const fee = CFG.feeRate;
    const capPct = Math.round(CFG.maxWeight * 100);
    const avg0 = pos && pos.qty > 1e-9 ? pos.cost / pos.qty : null; // 지금 평단가 (가진 종목만)
    // 한도: 실시간이면 값이 움직일 때마다 다시 계산합니다
    let lim = null;        // 살 때: E.buyLimit (amount 살 수 있는 금액, qty 수량, cash 현금으로 낼 수 있는 금액)
    let have = 0;          // 팔 때: 전부 팔면 받는 금액(수수료 빼기 전)
    let maxQty = 0;        // 살 수 있는 수량·가진 수량 (소수점까지)
    let top = 0;           // 1주씩 고를 수 있는 가장 큰 수
    let byWeight = false;  // 살 때 한도가 현금이 아니라 한 종목 비중 때문인지
    let heldQty = 0;       // 팔 때: 걸어 둔 팔기 주문에 묶인 수량
    let heldAll = '';      // 팔 때: 모두 묶여 있으면 그 이유
    const limits = () => {
      const L = liveArg();
      if (isBuy) {
        lim = E.buyLimit(M, ctx.pf, id, w, L);
        byWeight = lim.amount < lim.cash;
        maxQty = lim.qty;
        top = Math.floor(maxQty + 1e-9);
        // 금액을 원 단위로 올려 받으므로 한도 경계에서는 1주 적을 수 있어, 실제로 살 수 있는 수로 맞춥니다
        while (top > 0 && !E.quote(M, ctx.pf, id, 'buy', { qty: top }, w, L).ok) top--;
      } else {
        // 걸어 둔 팔기 주문에 묶인 수량은 빼고
        heldQty = pos ? O.held(M, ctx.pf).qty[id] || 0 : 0;
        maxQty = pos ? Math.max(0, pos.qty - heldQty) : 0;
        top = Math.floor(maxQty + 1e-9);
        const qa = pos ? E.quote(M, ctx.pf, id, 'sell', { all: true }, w, L) : null;
        have = qa && qa.ok ? qa.amount : 0;
        heldAll = heldQty > 0 && !(maxQty > 1e-9) && qa && !qa.ok ? qa.reason : ''; // 모두 팔기 주문에 묶임: 이유를 바로 보여 줌
      }
    };
    limits();
    const overMsg = () => (byWeight ? `한 종목에는 총자산의 ${capPct}%까지만 담을 수 있어요.` : '현금이 모자라요.');
    // 맨 윗줄: 살 수 있는 최대, 가진 수량, 팔 수 있는 금액
    const headRow = (byQty) => (isBuy
      ? [`살 수 있는 최대 ${byQty ? '수량' : '금액'}${byWeight ? ` (한 종목 최대 ${capPct}%)${V.info('cap')}` : ''}`, byQty ? `${num(top)}주` : won(lim.amount)]
      : (byQty ? (heldQty > 0 ? ['팔 수 있는 수량', `${qtyFmt(maxQty)}주`] : ['가진 수량', `${qtyFmt(pos.qty)}주`]) : ['팔 수 있는 금액', won(Math.floor(have))]));
    let headWeight = byWeight; // 맨 윗줄 이름을 그릴 때의 한도 이유

    const formHtml = (unit) => {
      const byQty = unit === 'qty';
      const quick = isBuy && !byQty
        ? [['+10만', 100000], ['+50만', 500000], ['+100만', 1000000], ['최대', 'max']]
        : [['10%', 0.1], ['25%', 0.25], ['50%', 0.5], isBuy ? ['최대', 'max'] : ['전부', 'all']];
      const head = headRow(byQty);
      headWeight = byWeight;
      return `<div class="amount">
          <label class="visually-hidden" for="amt">${isBuy ? '살' : '팔'} ${byQty ? '수량' : '금액'}</label>
          <input id="amt" name="amt" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="trade-info trade-err"><span>${byQty ? '주' : '원'}</span>
          ${byQty ? `<span class="stepper"><button type="button" data-step="-1" aria-label="1주 빼기">${STEP_ICON.minus}</button><button type="button" data-step="1" aria-label="1주 더하기">${STEP_ICON.plus}</button></span>` : ''}
        </div>
        <div class="quick">${quick.map(([l, v]) => `<button type="button" data-q="${v}">${esc(l)}</button>`).join('')}</div>
        <ul class="info-rows" id="trade-info">
          <li><span id="lim-k">${head[0]}</span><strong class="num" id="lim">${esc(head[1])}</strong></li>
          ${isBuy ? `<li><span>가진 현금</span><strong class="num">${won(ctx.pf.cash)}</strong></li>` : ''}
          ${byQty ? '<li><span>주문 금액</span><strong class="num" id="sum">0원</strong></li>' : ''}
          <li><span>수수료 ${(fee * 100).toFixed(1)}%${V.info('fee')}</span><strong class="num" id="fee">0원</strong></li>
          ${byQty ? '' : `<li><span>${isBuy ? '받을 수량' : '팔 수량'}</span><strong class="num" id="qty">0주</strong></li>`}
          ${avg0 != null ? `<li><span>평단가${V.info('avgCost')}</span><strong class="num" id="avgc">${won(avg0)}</strong></li>` : ''}
          ${!isBuy && avg0 != null ? '<li><span>팔면 수익</span><strong class="num" id="pnl">–</strong></li>' : ''}
          ${live ? `<li><span>예상 평균 가격${V.info('avg')}</span><strong class="num" id="avg">–</strong></li>
          <li><span>주문 뒤 가격${V.info('after')}</span><strong class="num" id="after">–</strong></li>` : ''}
        </ul>
        <p class="form-error" id="trade-err" role="alert"></p>
        <button class="btn block${isBuy ? ' buy' : ' sell'}" type="submit" id="trade-go" disabled>${isBuy ? '사기' : '팔기'}</button>`;
    };

    const p0 = nowPx();
    const html = `<h2 id="sheet-title">${esc(s.name)} ${isBuy ? '얼마나 살까요?' : '얼마나 팔까요?'}</h2>
      <p class="sheet-sub num">1주 <span${live ? ` data-px="${esc(id)}"` : ''}>${won(p0)}</span>${pos ? `, 가진 금액 <span${live ? ` data-pv="${esc(id)}"` : ''}>${won(pos.qty * p0)}</span>` : ''}${live ? ` ${V.livePill(ctx.live)}` : ''}</p>
      ${ctx.mode === 'practice' ? '<p class="small muted practice-kind">연습에서는 그 주의 시세로 바로 사고팔아요.</p>'
        : ctx.first ? `<p class="small muted practice-kind">가상 돈 1,000만 원을 받고 사요. 가입은 없어요. 우선 ${num(FIRST_BUY / 10000)}만&nbsp;원어치쯤 넣어 두었어요.</p>` : kindSeg('market')}
      <div class="seg unit-seg" role="group" aria-label="주문 단위">
        <button type="button" data-unit="qty" aria-pressed="${tradeUnit === 'qty'}">수량</button>
        <button type="button" data-unit="won" aria-pressed="${tradeUnit === 'won'}">금액</button>
      </div>
      <form data-form="trade" novalidate>${formHtml(tradeUnit)}</form>`;
    let cleanup = null;
    openSheet(html, (sheet) => {
      const form = sheet.querySelector('form');
      const $ = (sel) => sheet.querySelector(sel);
      const setText = (sel, t) => { const el = $(sel); if (el && el.textContent !== t) el.textContent = t; };
      let unit = tradeUnit;
      let sellAll = false; // '전부': 소수점까지 모두 팖
      let hint = '';       // 1주씩 더하다 한도에 닿았을 때 한 번 보여 줄 말
      let busy = false;
      let shown = null;    // 지금 창에 보인 주문(E.quote 결과). 누르면 다시 계산해 이것과 같을 때만 체결합니다
      // 입력 읽기: 수량은 1주 단위 정수, 금액은 원
      const read = () => {
        const v = $('#amt').value;
        return unit === 'qty' ? parseInt(v.replace(/[^\d.]/g, ''), 10) || 0 : Number(v.replace(/[^\d]/g, '')) || 0;
      };
      // 지금 입력으로 낼 주문: { qty } | { amount } | { all: true } | null
      const specNow = () => {
        if (sellAll) return { all: true };
        const v = read();
        if (!(v > 0)) return null;
        return unit === 'qty' ? { qty: v } : { amount: v };
      };
      // 실시간: 예상 평균 가격과 주문 뒤 가격
      const liveRows = (q) => {
        if (!live) return;
        if (!q || !(q.qty > 0) || q.x1 == null) { setText('#avg', '–'); setText('#after', '–'); return; }
        const after = Math.max(CFG.minPrice, M.roundTick(B * (1 + q.x1)));
        setText('#avg', won(q.price));
        const el = $('#after');
        const h = `${won(after)} ${V.changeText(after / nowPx() - 1, 2)}`;
        if (el.innerHTML !== h) el.innerHTML = h;
      };
      // 가진 종목: 사면 바뀔 평단가, 팔면 수익(수수료 뺌). 체결과 같은 계산(q)으로 보여 줍니다.
      const costRows = (q) => {
        if (avg0 == null) return;
        if (isBuy) {
          const ok = !!(q && q.qty > 0 && q.amount > 0);
          const nv = ok ? (pos.cost + q.amount) / (pos.qty + q.qty) : avg0;
          setText('#avgc', Math.round(nv) === Math.round(avg0) ? won(avg0) : `${won(avg0)} → ${won(nv)}`); // 그대로면 화살표 없이
          return;
        }
        const el = $('#pnl');
        if (!(q && q.ok)) { el.className = 'num'; setText('#pnl', '–'); return; }
        const part = pos.cost * (Math.min(q.qty, pos.qty) / pos.qty);
        const net = q.amount - q.fee;
        const g = Math.round(net - part);
        const r = net / part - 1;
        el.className = `${sign(r)} num`;
        setText('#pnl', `${g > 0 ? '+' : g < 0 ? '-' : ''}${won(Math.abs(g))} (${pct(r, 2)})`);
      };
      // keep: 입력 칸은 그대로 두고 금액만 다시 계산 (값이 움직였을 때)
      const update = (keep) => {
        const input = $('#amt');
        if (sellAll || !keep) {
          const v = read();
          const text = sellAll ? (unit === 'qty' ? qtyFmt(maxQty) : num(Math.floor(have))) : v ? num(v) : '';
          if (input.value !== text) input.value = text;
        }
        const spec = specNow();
        const q = spec ? E.quote(M, ctx.pf, id, side, spec, w, liveArg()) : null;
        const has = !!(q && q.amount != null); // 한도를 넘어도 금액은 계산해 보여 줌
        if (unit === 'qty') setText('#sum', won(has ? q.amount : 0));
        else setText('#qty', qtyFmt(has ? q.qty : 0) + '주');
        setText('#fee', won(has ? q.fee : 0));
        liveRows(has ? q : null);
        costRows(has ? q : null);
        let msg = '';
        // 1주보다 적게 남았을 때(금액으로 샀거나 정수만 팔고 남은 조각): 1주 단위로는 못 파니 '전부'를 알려 줌
        if (heldAll) msg = heldAll;
        else if (unit === 'qty' && !isBuy && top < 1 && !sellAll) msg = `${heldQty > 0 ? '팔 수 있는' : '가진'} 수량이 ${qtyFmt(maxQty)}주라 1주씩은 팔 수 없어요. ‘전부’를 누르면 모두 팔아요.`;
        else if (unit === 'won' && !isBuy && !sellAll && read() > Math.floor(have)) msg = '가진 금액보다 많이 팔 수 없어요.';
        else if (q && !q.ok) msg = q.reason;
        // 1주도 못 살 때: 한도 때문이면 한도를, 현금 때문이면 금액으로 조금 사는 길을 알려 줌
        else if (unit === 'qty' && isBuy && top < 1) msg = lim.amount > 0 && !byWeight ? '1주 값이 가진 현금보다 커요. ‘금액’으로 바꾸면 1주보다 적게 살 수 있어요.' : overMsg();
        shown = q && q.ok && !msg ? q : null;
        setText('#trade-err', msg || hint);
        hint = '';
        $('#trade-go').disabled = !shown;
      };
      // 값이 움직였을 때(다른 참가자의 거래, 1분마다 기준가 쪽으로): 한도와 금액을 다시 계산. 입력 칸은 그대로
      const recalc = () => {
        limits();
        const h = headRow(unit === 'qty');
        if (byWeight !== headWeight) {
          headWeight = byWeight;
          $('#lim-k').innerHTML = h[0];
          if (tipFor && !tipFor.isConnected) hideTip();
        }
        setText('#lim', h[1]);
        update(true);
      };
      let lastX = live ? LS.x(id) : 0;
      const refresh = () => {
        if (busy || !form.isConnected) return;
        const x = LS.x(id);
        if (x === lastX) return;
        lastX = x;
        recalc();
      };
      if (live) {
        const off = LS.on((e) => { if (e.type === 'tick' && e.id === id) refresh(); });
        const timer = setInterval(refresh, 1000);
        cleanup = () => { off(); clearInterval(timer); };
      }
      // − / + : 1주씩
      const step = (d) => {
        if (sellAll && d > 0) { hint = `가진 수량은 ${qtyFmt(pos.qty)}주예요.`; update(); return; }
        const cur = sellAll ? pos.qty : read();
        const want = d < 0 ? Math.ceil(cur - 1e-9) - 1 : Math.floor(cur + 1e-9) + 1;
        if (d > 0 && want > top && top >= 1) hint = isBuy ? `최대 ${num(top)}주까지 살 수 있어요.` : `가진 수량은 ${qtyFmt(pos.qty)}주예요.`;
        const n = Math.max(0, Math.min(top, want));
        sellAll = false;
        $('#amt').value = n ? String(n) : '';
        update();
      };
      const quick = (q) => {
        const input = $('#amt');
        sellAll = q === 'all';
        if (unit === 'qty') {
          if (q === 'max') input.value = top ? String(top) : '';
          else if (q !== 'all') {
            const n = Math.min(top, Math.max(1, Math.floor(maxQty * Number(q))));
            input.value = n ? String(n) : '';
          }
        } else {
          const max = isBuy ? lim.amount : Math.floor(have);
          let a = read();
          if (q === 'max' || q === 'all') a = max;
          else if (!isBuy) a = Math.floor(have * Number(q));
          else a = Math.min(max, a + Number(q));
          input.value = String(a);
        }
        update();
      };
      const setUnit = (u) => {
        if (u === unit) return;
        unit = tradeUnit = u;
        sellAll = false;
        hideTip();
        sheet.querySelectorAll('[data-unit]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.unit === u)));
        form.innerHTML = formHtml(u);
        update();
        $('#amt').focus();
      };
      sheet.addEventListener('click', (ev) => {
        const t = ev.target;
        const k = t.closest('[data-kind]');
        if (k) { if (!k.disabled && k.dataset.kind !== 'market') openOrder(liveCtx(), id, side, k.dataset.kind, opener); return; }
        const u = t.closest('[data-unit]');
        const st = t.closest('[data-step]');
        const q = t.closest('.quick button[data-q]');
        if (u) setUnit(u.dataset.unit);
        else if (st) step(Number(st.dataset.step));
        else if (q) quick(q.dataset.q);
        else if (t.closest('.amount') && !t.closest('button, input')) $('#amt').focus();
      });
      form.addEventListener('input', (ev) => { if (ev.target.id === 'amt') { sellAll = false; update(); } });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        // 창을 열어 둔 사이 휴장이 됐으면(토요일 밤 자정을 넘김 등) 사고팔지 않습니다
        if (ctx.mode === 'live' && V.tradeStopped()) {
          setText('#trade-err', V.isClosed() ? V.CLOSED_REASON : V.STALE_REASON);
          $('#trade-go').disabled = true;
          return;
        }
        // 창을 연 뒤 체결하는 곳이 바뀌었으면(서버에 올리기가 끝남, 실시간이 끊김) 그 기준으로 새로 열어 다시 보여 줍니다
        if (live !== (ctx.mode === 'live' && liveFills())) {
          openTrade(S ? liveCtx() : firstCtx(), id, side, opener, { value: $('#amt').value, all: sellAll, msg: MOVED_MSG });
          return;
        }
        const spec = specNow();
        const L = liveArg();
        const q = spec ? E.quote(M, ctx.pf, id, side, spec, w, L) : null;
        if (!q || !q.ok || !shown) { update(true); return; }
        // 누르기 직전에 값이 움직여 보인 금액과 달라졌으면, 새 금액을 보여 주고 다시 누르게 합니다 (보인 금액으로만 체결)
        if (!sameQuote(q, shown)) {
          lastX = L ? L.x0 : 0;
          recalc();
          setText('#trade-err', MOVED_MSG);
          return;
        }
        const byQty = unit === 'qty';
        let fill;
        if (ctx.mode === 'live' && serverPlay()) {
          // 실전은 서버가 같은 계산으로 다시 해서 체결합니다(순위표가 있으니 기기 계산을 그대로 믿지 않음).
          // 서버의 지금 값이 창에 보인 1주 평균 가격(px)보다 1% 넘게 나빠졌으면 체결하지 않고 알려 줍니다.
          busy = true;
          $('#trade-go').disabled = true;
          const body = { id, side, px: q.price };
          if (spec.all) body.all = true;
          else if (spec.qty != null) body.qty = spec.qty;
          else body.amount = spec.amount;
          try {
            const r = await api('trade', 'POST', body);
            applyMe(r.me);
            fill = r.fill;
            if (LS && Array.isArray(r.live)) LS.sync(r.live[0], r.live[1], r.live[2], r.live[3], r.live[4], side);
          } catch (e) {
            busy = false;
            if (e.status === 401) { handleUnlinked(e); return; }
            if (e.data && e.data.code === 'moved') {
              // 그사이 다른 참가자의 거래로 값이 움직임: 서버의 지금 값으로 다시 계산해 보여 줌
              const it = e.data.live;
              if (LS && Array.isArray(it)) LS.sync(it[0], it[1], it[2], it[3], it[4]);
              lastX = LS ? LS.x(id) : 0;
              recalc();
              setText('#trade-err', e.message);
              return;
            }
            $('#trade-go').disabled = false;
            setText('#trade-err', e.message);
            return;
          }
        } else {
          const res = isBuy
            ? E.buy(M, ctx.pf, id, spec.amount, w, Date.now(), { qty: spec.qty, live: L })
            : E.sell(M, ctx.pf, id, spec.all ? null : spec.amount, w, Date.now(), { qty: spec.qty, live: L });
          if (!res.ok) { setText('#trade-err', res.reason); return; }
          fill = res.fill;
          fill.week = M.weeks[w];
          delete fill.w;
          ctx.setPf(res.state);
          if (previewCtl && live) previewCtl.mine(id, side, res.x1); // 미리보기: 내 거래도 값에 반영 (체결 계산이 정한 값 그대로)
        }
        closeSheet();
        // 서버의 값이 1% 안에서 움직여 보인 것과 다르게 체결됐으면 실제로 바뀐 것을 알려 줌: 금액, 또는 금액으로 사고팔 때는 수량
        const moved = Math.round(fill.amount) !== Math.round(q.amount) ? won(fill.amount)
          : qtyFmt(fill.qty) !== qtyFmt(q.qty) ? `${qtyFmt(fill.qty)}주` : '';
        toast(`${ctx.mode === 'practice' ? '연습: ' : ''}${s.name} ${byQty ? `${qtyFmt(fill.qty)}주` : `${won(fill.amount)}어치`} ${isBuy ? '샀어요' : '팔았어요'}${moved ? ` (그사이 값이 바뀌어 ${moved})` : ''}`);
        render();
        if (ctx.mode === 'live') afterOwnTrade();
      });
      update();
      if (ctx.first && !again) again = { value: unit === 'qty' ? String(Math.max(1, Math.floor(FIRST_BUY / p0))) : String(FIRST_BUY) };
      if (again) {
        sellAll = !!again.all;
        $('#amt').value = again.value || '';
        update();
        if (again.msg) setText('#trade-err', again.msg);
      }
      setTimeout(() => { const i = $('#amt'); if (i) i.focus(); }, 50);
    }, opener, () => { if (cleanup) cleanup(); });
  }

  /* ---------- 휴대폰과 PC 연결 (서버) ---------- */

  const publicSwitch = () => `<label class="switch-row"><span>순위표에 내 닉네임 보이기<small>끄면 '이름 숨김'으로 보여요.</small></span>
    <input type="checkbox" role="switch" data-toggle="public" ${S && S.public === false ? '' : 'checked'}></label>`;

  function pairSection() {
    if (!linked()) {
      return `<section class="sec"><h2 class="sec-title">휴대폰과 PC 연결</h2>
        <p class="sec-sub" style="margin:0">이 기기의 기록은 서버로 옮기지 못해 이 기기에만 있어요. 처음부터 다시 하면 서버에 새로 저장되고 다른 기기와 연결할 수 있어요.</p></section>`;
    }
    return `<section class="sec">
      <h2 class="sec-title">휴대폰과 PC 연결</h2>
      <p class="sec-sub" style="margin:0 0 14px">연결하면 어느 기기에서 사고팔아도 기록이 같이 바뀌어요. 가입 없이 10분짜리 1회용 코드로 연결해요.</p>
      <button class="btn block soft" data-action="pair-out">다른 기기 연결하기</button>
      <p class="small" style="margin:12px 0 0"><button class="link-btn small" type="button" data-action="pair-in">다른 기기에서 받은 코드 넣기</button></p>
      <div id="devices" class="devices small"></div>
    </section>
    <section class="sec">
      <h2 class="sec-title">주간 순위표</h2>
      ${publicSwitch()}
    </section>`;
  }

  async function loadDevices() {
    const box = document.getElementById('devices');
    if (!box || !serverPlay()) return;
    try {
      const { devices } = await api('devices');
      if (!box.isConnected) return;
      const names = devices.map((d) => d.label + (d.current ? '(이 기기)' : '')).join(', ');
      box.innerHTML = `<p style="margin:14px 0 0;color:var(--ink-2)">연결된 기기 ${devices.length}대: ${esc(names)}</p>
        ${devices.length > 1 ? '<p style="margin:4px 0 0"><button class="link-btn small" type="button" data-action="forget-others">이 기기만 남기고 연결 끊기</button></p>' : ''}`;
    } catch (e) {
      if (e.status === 401) handleUnlinked(e);
    }
  }

  async function drawQrInto(box, url) {
    if (!box) return;
    try {
      const qr = (await loadQr())(0, 'L');
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
    } catch (e) {
      const fig = box.closest('.qr-box');
      if (fig) fig.remove();
    }
  }

  const pairLeft = (at) => {
    const m = Math.ceil((at - Date.now()) / 60000);
    return m > 0 ? `${m}분 동안, 한 번만 쓸 수 있어요.` : '시간이 지났어요. 닫고 새 코드를 받아 주세요.';
  };

  async function openPairOut(opener) {
    let r;
    try { r = await api('pair', 'POST'); } catch (e) { toast(e.message); if (e.status === 401) handleUnlinked(e); return; }
    const url = homeUrl() + '#pair=' + r.code;
    openSheet(`<h2 id="sheet-title">다른 기기 연결하기</h2>
      <p class="sheet-sub">연결할 기기에서 이 QR을 찍거나, 첫 화면의 "연결 코드로 이어 하기"에 코드를 넣으세요.</p>
      ${FILE_MODE ? '' : '<figure class="qr-box"><div id="qr" role="img" aria-label="기기 연결 QR 코드"></div><figcaption>휴대폰 카메라로 찍으면 바로 열려요.</figcaption></figure>'}
      <p class="pair-code num" aria-label="연결 코드 ${esc(r.code.split('').join(' '))}">${esc(r.code.slice(0, 4))} ${esc(r.code.slice(4))}</p>
      <p class="small muted pair-exp" id="pair-exp">${esc(pairLeft(r.expiresAt))}</p>
      <div class="move-actions">
        <button class="btn soft" type="button" data-action="pair-copy">링크 복사</button>
        <button class="btn" type="button" data-action="close-sheet">다 했어요</button>
      </div>
      <ul class="plain small move-notes">
        <li>연결한 뒤에는 두 기기 어디서 사고팔아도 같은 기록이에요.</li>
        <li>코드를 다른 사람에게 보여 주지 마세요. 코드를 넣은 기기가 이 기록으로 사고팔 수 있어요.</li>
        <li>잃어버린 기기는 내 자산의 "이 기기만 남기고 연결 끊기"로 끊을 수 있어요.</li>
      </ul>`, (sheet) => {
      sheet.dataset.url = url;
      sheet.querySelector('.move-actions .btn').focus();
      const timer = setInterval(() => {
        const el = sheet.querySelector('#pair-exp');
        if (!el || !el.isConnected) { clearInterval(timer); return; }
        el.textContent = pairLeft(r.expiresAt);
      }, 15000);
      drawQrInto(sheet.querySelector('#qr'), url);
    }, opener, () => { loadDevices(); });
  }

  function openPairIn(opener) {
    openSheet(`<h2 id="sheet-title">연결 코드로 이어 하기</h2>
      <p class="sheet-sub">하던 기기의 내 자산에서 ‘다른 기기 연결하기’를 누르면 나오는 8자리 코드를 넣으세요.</p>
      <form data-form="pair-in" novalidate>
        <div class="field">
          <label for="pair-code">연결 코드</label>
          <input id="pair-code" name="code" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="11" placeholder="예: K7Q2 M9XD">
        </div>
        <p class="form-error" id="pair-err" role="alert"></p>
        <button class="btn block" type="submit">확인</button>
      </form>`, (sheet) => {
      const input = sheet.querySelector('#pair-code');
      const err = sheet.querySelector('#pair-err');
      setTimeout(() => input.focus(), 50);
      sheet.querySelector('form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const code = input.value.toUpperCase().replace(/[^0-9A-Z]/g, '');
        if (code.length !== 8) { err.textContent = '코드 8자리를 넣어 주세요.'; return; }
        askPair(code, err);
      });
    }, opener);
  }

  // 코드로 누구의 기록인지 먼저 보여 주고, 연결할지 묻습니다.
  let pendingPair = null;
  async function askPair(code, errEl) {
    let info;
    try { info = await api('pair/peek', 'POST', { code }); } catch (e) {
      if (errEl && errEl.isConnected) errEl.textContent = e.message; else toast(e.message);
      return;
    }
    const mine = S ? `<p class="move-warn">이 기기에서 하던 ${esc(S.nick)}님의 기록(${won(V.pfValue(S.live, LAST))})은 이 기기에서 빠져요.${linked() ? ' 다른 기기에 연결해 두지 않았다면 다시 열 수 없어요.' : ''}</p>` : '';
    openSheet(`<h2 id="sheet-title">이 기기를 연결할까요?</h2>
      <p class="sheet-sub">연결하면 두 기기의 기록이 같이 움직여요.</p>
      <ul class="info-rows">
        <li><span>닉네임</span><strong>${esc(info.nick)}</strong></li>
        <li><span>자산</span><strong class="num">${won(info.value)}</strong></li>
        <li><span>거래</span><strong class="num">${Number(info.trades) || 0}건</strong></li>
      </ul>
      ${mine}
      <div class="move-actions">
        <button class="btn soft" type="button" data-action="close-sheet">연결하지 않기</button>
        <button class="btn" type="button" data-action="pair-claim">연결하기</button>
      </div>`, (sheet) => sheet.querySelector('.move-actions .btn').focus(), null, () => { pendingPair = null; });
    pendingPair = code;
  }

  function goMe() {
    if (PAGE.kind && PAGE.kind !== 'home') render();
    else if (location.hash === '#/me') render();
    else location.hash = '#/me';
  }

  async function claimPair(btn) {
    const code = pendingPair;
    if (!code) return;
    btn.disabled = true;
    let r;
    try {
      r = await api('pair/claim', 'POST', { code });
    } catch (e) {
      btn.disabled = false;
      toast(e.message);
      return;
    }
    // 연결에 성공한 뒤에만 이 기기의 사본을 바꿉니다.
    S = { v: 1, nick: r.me.nick, createdAt: new Date().toISOString(), live: r.me.live, seenWeek: M.weeks[LAST], server: { token: r.token } };
    applyMe(r.me);
    pendingPair = null;
    closeSheet();
    goMe();
    toast(`${S.nick}님 기록에 연결했어요. 이제 두 기기의 기록이 같이 움직여요.`);
  }

  function handlePairHash() {
    const code = location.hash.slice('#pair='.length).toUpperCase().replace(/[^0-9A-Z]/g, '');
    history.replaceState(null, '', location.pathname + location.search);
    lastHash = location.hash;
    render();
    if (!SERVER) { toast('이 주소에서는 기기 연결을 쓸 수 없어요.'); return; }
    if (code.length === 8) askPair(code, null); else toast('연결 코드가 잘못됐어요. 하던 기기에서 새 코드를 받아 주세요.');
  }

  /* ---------- 화면: 주간 순위 (서버) ---------- */

  function viewRank() {
    return `${V.topbar('주간 순위', null)}${V.sampleNotice()}
    ${V.cols(`<section class="sec" id="rank-box" aria-live="polite"><p class="empty">순위를 불러오는 중이에요.</p></section>`,
    `<section class="sec">
      <h2 class="sec-title">순위는 이렇게 매겨요</h2>
      <ul class="plain small">
        <li>지난 측정 뒤에 가진 종목이 이번 측정에서 얼마나 오르고 내렸는지, 그 주 수익률로만 매겨요. 거래 횟수는 보지 않아요.</li>
        <li>측정 결과가 나온 뒤에 시작했거나 처음부터 다시 한 사람은 그다음 결과부터 들어가요. 결과를 보고 지난 거래를 만들 수 없게요.</li>
        <li>그 주에 종목을 하나도 안 가졌으면 순위에 넣지 않아요.</li>
        <li>사고팔기는 서버가 같은 규칙으로 계산해요. 기기에서 숫자를 고쳐도 순위는 바뀌지 않아요.</li>
      </ul>
      ${linked() ? publicSwitch() : ''}
    </section>`)}
    ${V.footer()}${V.tabbar('rank')}`;
  }

  function rankHtml(R) {
    const next = weekDate(new Date(Date.parse(M.weeks[LAST] + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10));
    let mine;
    if (!R.me) mine = `<p class="rank-me">시작하면 다음 결과부터 순위에 들어요. <a href="${esc(link.start(''))}" data-action="start">1,000만 원 받고 시작하기</a></p>`;
    else if (R.me.in) mine = `<p class="rank-me"><strong>내 순위 ${R.me.rank}위</strong> / ${R.players}명, 그 주 수익률 ${V.changeText(R.me.r, 2)}</p>`;
    else if (R.me.why === 'new') mine = `<p class="rank-me">${esc(next)} 측정 결과부터 순위에 들어요. 그 전에 종목을 사 두세요.</p>`;
    else mine = '<p class="rank-me">지난 측정 뒤에 가진 종목이 없어서 이번 순위에는 없어요.</p>';
    const rows = R.top.map((e) => `<li class="rank-row${e.me ? ' me' : ''}">
        <span class="rank-no num">${e.rank}</span>
        <span class="rank-name">${e.nick ? esc(e.nick) : '<span class="muted">이름 숨김</span>'}${e.me ? ' <span class="badge">나</span>' : ''}</span>
        <span class="rank-r">${V.changeText(e.r, 2)}<small class="num">AI 지수보다 ${esc(V.pp(e.alpha, 2))}</small></span>
      </li>`).join('');
    return `<div class="week-head"><h2 class="week-name">${R.prevWeek ? `${esc(weekDate(R.prevWeek))} → ` : ''}${esc(weekDate(R.week))} 측정</h2><span class="week-date">${R.players}명</span></div>
      <p class="small" style="margin:6px 0 0;color:var(--ink-2)">같은 주 AI 지수 ${V.changeText(R.index, 2)}</p>
      ${mine}
      ${rows ? `<ol class="rank-list">${rows}</ol>` : '<p class="empty">아직 이번 주 순위에 든 사람이 없어요. 지난 측정 전에 시작해서 종목을 가진 사람부터 들어가요.</p>'}`;
  }

  async function loadRank() {
    const box = document.getElementById('rank-box');
    if (!box) return;
    try {
      const R = await api('rank');
      if (box.isConnected) box.innerHTML = rankHtml(R);
    } catch (e) {
      if (box.isConnected) box.innerHTML = `<p class="empty">${esc(e.message)}</p><button class="btn soft block" type="button" data-action="rank-retry">다시 불러오기</button>`;
    }
  }

  /* ---------- 화면: 내 자산 ---------- */

  // 가진 종목: 평가 금액이 큰 순서
  function holdingRows(ctx) {
    return Object.keys(ctx.pf.pos).map((id) => {
      const s = M.stockById.get(id);
      const pos = ctx.pf.pos[id];
      const p = s ? (ctx.px ? ctx.px(s) : M.price(s, ctx.w)) : null;
      const val = p ? pos.qty * p : 0;
      return { s, pos, val, r: pos.cost ? val / pos.cost - 1 : 0 };
    }).filter((x) => x.s).sort((a, b) => b.val - a.val);
  }

  function holdingsList(ctx) {
    const rows = holdingRows(ctx);
    if (!rows.length) return '<p class="empty">아직 가진 종목이 없어요. 시장에서 첫 종목을 골라 보세요.</p>';
    const live = !!ctx.px;
    return `<ul class="list">${rows.map(({ s, pos, val, r }) => `<li><a class="row" href="${esc(V.stockHref(ctx, s))}">
      ${V.pic(s.cat)}
      <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(qtyFmt(pos.qty))}주 · 평단 ${won(pos.cost / pos.qty)}</span></span>
      <span class="row-end"><span class="row-price num"${live ? ` data-pv="${esc(s.id)}"` : ''}>${won(val)}</span><span class="row-chg"${live ? ` data-hr="${esc(s.id)}"` : ''}>${V.changeText(r, 2)}</span></span>
    </a></li>`).join('')}</ul>`;
  }

  const mePredict = () => `<div data-slot="pd-mine"></div><p class="small muted" style="margin:8px 0 0">답은 매주 드리는 가상 돈 ${PD.WEEK / 10000}만 원으로 사고, 브랜드 주식의 1,000만 원과 따로 세요. 맞으면 하나에 1만 원이고, 기록은 이 기기에 남아요.</p>`;
  // 시작 전 '내 자산': 브랜드 주식 시작 안내와, 이미 고른 예측(1,000만 원과 따로). 시장 화면에 머물지 않게
  function viewMeGuest() {
    const n = PD ? PD.mine().length : 0;
    return `${V.topbar('내 자산', null)}${V.sampleNotice()}
    ${V.cols(`<section class="sec" id="me-start" aria-labelledby="me-start-title">
      <h2 class="sec-title" id="me-start-title">브랜드 주식</h2>
      <p class="sec-sub" style="margin:0 0 14px">아직 시작 전이에요. 가상 돈 1,000만 원을 받으면, AI 답에 자주 나올수록 값이 오르는 브랜드 주식을 사고팔 수 있어요.</p>
      <a class="btn block" href="${esc(link.start(''))}" data-action="start">가상 돈 1,000만 원 받기</a>
    </section>`, PD ? `<section class="sec" id="me-predict" aria-labelledby="me-predict-title">
      <h2 class="sec-title" id="me-predict-title">다음 주 AI의 답 맞히기${V.info('predict')}</h2>
      ${n ? mePredict()
        : `<p class="empty" style="margin:0 0 12px">아직 고른 예측이 없어요. ${esc(V.churnLine())}</p>
      <a class="btn block soft" href="${esc(link.home())}#predict">다음 주 AI의 답 고르러 가기</a>`}
    </section>` : '')}
    ${V.footer()}${V.tabbar('wallet')}`;
  }
  function viewMe() {
    const ctx = liveCtx();
    const pf = S.live;
    const startW = weekIndex(pf.startWeek);
    const hist = valueHistory(pf, startW, LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v, w: p.w }));
    // 거래 내역: 사고판 기록과 받은 배당을 시간 순서로 (배당은 그 주 결과가 나올 때라 그 주 거래보다 앞)
    const txs = pf.tx.map((t, i) => ({ t, w: weekIndex(t.week), o: 1, i }))
      .concat((pf.div || []).map((d, i) => ({ d, w: weekIndex(d.week), o: 0, i })))
      .sort((a, b) => a.w - b.w || a.o - b.o || a.i - b.i).reverse().slice(0, 30);
    const divTotal = E.dividendSum(M, pf);
    const orders = pf.orders || [];
    const heldCash = O.held(M, pf).cash;
    // 최근 끝난 주문 (체결은 거래 내역에도 있으니, 장이 끝나 취소되거나 체결하지 못한 것까지 한눈에)
    const ended = (pf.orderLog || []).slice(-5).reverse();
    const END_NAME = { filled: '체결', expired: '이번 주 장이 끝나 취소', cancelled: '취소', failed: '체결하지 못해 취소' };
    return `${V.topbar('내 자산', null)}${V.sampleNotice()}
    ${V.cols(`${V.assetCard(ctx, null)}
    ${hist.length >= 2 ? `<div class="chart-wrap">${V.chartSvg(hist, { id: 'asset', label: '내 자산', fmt: won })}</div>`
      : `<section class="sec"><p class="small muted" style="margin:0">${esc(weekDate(M.weeks[startW]))} 주에 시작했어요. 다음 결과가 나오면 자산 그래프가 그려져요.</p>
        ${PR && V.practiceWeeks() > 0 ? `<a class="btn block soft" style="margin-top:12px" href="${esc(link.practice())}">기다리는 동안 지난 ${V.practiceWeeks()}주로 연습하기</a>` : ''}</section>`}
    <section class="sec">
      <h2 class="sec-title">가진 종목</h2>
      ${holdingsList(ctx)}
      <div class="row" style="min-height:52px"><span class="pic" data-fam="stone" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.4"/><path d="M6.5 9.5v5M17.5 9.5v5"/></svg></span><span class="row-main"><span class="row-name">현금</span>${heldCash > 0 || divTotal > 0 ? `<span class="row-sub">${[heldCash > 0 ? `주문에 묶인 ${won(heldCash)}` : '', divTotal > 0 ? `받은 배당 ${won(divTotal)} 포함` : ''].filter(Boolean).join(', ')}</span>` : ''}</span><span class="row-end"><span class="row-price num">${won(pf.cash)}</span></span></div>
    </section>
    ${PD ? `<section class="sec" id="me-predict" aria-labelledby="me-predict-title">
      <h2 class="sec-title" id="me-predict-title">다음 주 AI의 답 맞히기${V.info('predict')}</h2>
      ${PD.mine().length ? mePredict()
        : `<p class="empty" style="margin:0 0 12px">아직 고른 예측이 없어요. ${esc(V.churnLine())}</p>
      <a class="btn block soft" href="${esc(link.home())}#predict">다음 주 AI의 답 고르러 가기</a>`}
    </section>` : ''}
    ${orders.length ? `<section class="sec" id="me-orders">
      <h2 class="sec-title">걸어 둔 주문 <span class="sec-count num">${orders.length}</span>${V.info('orderKind')}</h2>
      ${V.orderList(ctx, orders.slice().sort((a, b) => a.at - b.at), { names: true })}
    </section>` : ''}
    ${ended.length ? `<section class="sec">
      <h2 class="sec-title">최근 끝난 주문</h2>
      <ul class="list">${ended.map((o) => {
        const t = V.orderText(o);
        return `<li class="row" style="grid-template-columns:1fr auto;min-height:52px"><span class="row-main"><span class="row-name">${esc(stockName(o.id))} <span class="${o.side === 'buy' ? 'up' : 'down'}">${t.kind} ${t.side}</span> ${esc(o.end === 'filled' ? orderWhat(o, { amount: o.amount, qty: o.filled }) : t.what)}</span><span class="row-sub">${esc(END_NAME[o.end] || '')}${o.end === 'failed' && o.reason ? `: ${esc(o.reason)}` : ''}</span></span><span class="row-end"><span class="row-price num">${o.end === 'filled' ? won(o.amount) : ''}</span></span></li>`;
      }).join('')}</ul>
    </section>` : ''}`, `<section class="sec">
      <button class="btn block soft" data-action="share-live">${ICON.share}<span>내 수익률 공유하기</span></button>
    </section>
    ${SERVER ? pairSection() : `<section class="sec">
      <h2 class="sec-title">다른 기기에서 이어 하기</h2>
      <p class="sec-sub" style="margin:0 0 14px">휴대폰과 PC에서 같은 기록으로 하려면 기록을 옮기세요. 가입 없이 링크 하나에 담아 옮겨요.</p>
      <button class="btn block soft" data-action="move-out">기록 옮기기</button>
    </section>`}
    <section class="sec">
      <h2 class="sec-title">거래 내역</h2>
      ${txs.length ? `<ul class="list">${txs.map(({ t, d }) => {
        if (d) {
          const one = d.items.length === 1 ? d.items[0] : null;
          const name = one ? stockName(one[0]) : d.items.length ? `${stockName(d.items[0][0])} 외 ${d.items.length - 1}종목` : 'AI 첫 답';
          const sub = one ? `${qtyFmt(one[1])}주 × 1주당 ${won(one[2])} (AI 첫 답 ${V.countText(one[3])})` : `AI 첫 답 ${d.items.map((it) => `${stockName(it[0])} ${V.countText(it[3])}`).join(', ')}`;
          return `<li class="row" style="grid-template-columns:1fr auto;min-height:52px"><span class="row-main"><span class="row-name">${esc(name)} <span class="div-tag">배당 받았어요</span></span><span class="row-sub">${esc(sub)}</span><span class="row-when">${esc(weekDate(d.week))} 주 결과</span></span><span class="row-end"><span class="row-price num">+${won(d.amount)}</span></span></li>`;
        }
        const s = M.stockById.get(t.id);
        return `<li class="row" style="grid-template-columns:1fr auto;min-height:52px"><span class="row-main"><span class="row-name">${esc(s ? s.name : t.id)} ${t.side === 'buy' ? '<span class="up">샀어요</span>' : '<span class="down">팔았어요</span>'}${t.kind ? ` <span class="badge">${KIND_NAME[t.kind] || ''}</span>` : ''}</span><span class="row-sub">${esc(qtyFmt(t.qty))}주 × ${won(t.price)}</span><span class="row-when">${esc(weekDate(t.week))} 주</span></span><span class="row-end"><span class="row-price num">${won(t.amount)}</span></span></li>`;
      }).join('')}</ul>` : '<p class="empty">아직 거래가 없어요.</p>'}
    </section>
    <section class="sec me-links">
      ${SERVER ? '' : '<button class="link-btn" data-action="rename">닉네임 바꾸기</button>'}
      <button class="link-btn" data-action="tour">사용법 보기</button>
      <button class="link-btn" data-action="reset-live">처음부터 다시 하기</button>
    </section>`)}
    ${V.footer()}${V.tabbar('wallet')}`;
  }

  /* ---------- 월요일 결과: 지난번에 본 뒤 새 측정 결과가 나왔으면 한 창에 보여 줍니다 ---------- */
  // 브랜드 주식(수익률, AI 첫 답 배당)과 정산된 예측(AI가 실제로 첫 번째로 한 답)을 함께 보여 주고,
  // 바로 할 일(같은 질문의 다음 주 답 고르기, 결과 공유)로 잇습니다.

  // 브랜드 주식 결과: 보여 줄 것이 없으면 ''
  // 이름 뒤 '을/를' (마지막 글자에 받침이 있으면 을. 한글이 아니면 를: UNICEF를)
  const withEul = (w) => { const c = w.charCodeAt(w.length - 1); return w + (c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? '을' : '를'); };
  function revealStock() {
    if (!S || !S.live || !S.seenWeek) return '';
    const prevW = M.weeks.indexOf(S.seenWeek);
    if (prevW < 0 || prevW >= LAST) { S.seenWeek = M.weeks[LAST]; save(); return ''; }
    // 그사이 받은 AI 첫 답 배당은 이미 현금에 들어 있어서, 지난번 자산에서는 빼고 셈합니다.
    // 서버판은 서버가 기록을 읽을 때 배당을 주므로(아직 받기 전일 수 있음), 같은 규칙으로 받은 뒤의 모습을 보여 줍니다.
    const pf = serverPlay() ? E.payDividends(M, S.live, LAST).state : S.live;
    const got = E.dividendSum(M, pf, prevW, LAST);
    const before = pfValue(pf, prevW) - got;
    const after = pfValue(pf, LAST);
    S.seenWeek = M.weeks[LAST];
    save();
    if (!Object.keys(pf.pos).length) return '';
    const r = after / before - 1;
    const idx = indexReturn(prevW, LAST);
    // 배당의 근거를 앞에: 가장 많이 받은 종목을 그 주 AI가 몇 번 중 몇 번 첫 번째로 말했는지
    // (배당 기록 items: [종목 id, 주 수, 1주 배당, 첫 답 횟수], 몇 번 중은 그 업종 질문을 잰 (질문, AI) 수)
    let top = null, items = 0;
    for (const d of pf.div || []) {
      if (!(d.week > M.weeks[prevW] && d.week <= M.weeks[LAST])) continue;
      for (const it of d.items || []) {
        items++;
        if (!top || it[1] * it[2] > top.amt) top = { id: it[0], amt: it[1] * it[2], fc: it[3], w: M.weeks.indexOf(d.week) };
      }
    }
    const ts = top && top.fc > 0 ? M.stockById.get(top.id) : null;
    const pairs = ts && top.w >= 0 ? V.firstPairs(ts.cat, top.w) : 0;
    const why = ts ? `AI가 ${pairs ? `${pairs}번 중 ` : ''}${V.countText(top.fc)} ${withEul(ts.name)} 첫 번째로 말${items > 1 ? '하는 등' : '해'}, ` : '';
    return `<p class="reveal-num ${sign(r)} num" data-count="${r}">${esc(pct(r, 2))}</p>
        <p class="reveal-sub">내 자산 ${won(after)}. AI 지수는 ${esc(pct(idx, 2))}.</p>
        ${got > 0 ? `<p class="reveal-div">${esc(why)}AI 첫 답 배당 <strong class="num">${won(got)}</strong>을 현금으로 받았어요</p>` : ''}`;
  }

  // 새 결과로 정산된 예측: 없으면 null. 한 번 보여 준 예측은 다시 보여 주지 않습니다(ann).
  function revealPredict() {
    if (!PD) return null;
    const list = PD.mine().filter((x) => x.state !== 'wait' && !x.pick.ann);
    // 친구와 내기: 결과가 나왔는데 아직 보여 주지 않은 것
    const dl = PD.duels().filter((r) => r.state !== 'wait' && !r.d.ann);
    if (!list.length && !dl.length) return null;
    const s = PD.load();
    for (const x of list) { const p = PD.pickOf(s, x.pick.s, x.pick.m, x.pick.w); if (p) p.ann = 1; }
    PD.save(s);
    if (dl.length) {
      const ds = PD.duelLoad();
      for (const r of dl) { const d = PD.duelOf(ds, r.d.s, r.d.m, r.d.w); if (d) d.ann = 1; }
      PD.duelSave(ds);
    }
    const win = list.filter((x) => x.state === 'win').length;
    const pnl = list.reduce((a, x) => a + x.pnl, 0);
    const vsOf = (x) => dl.find((r) => r.d.s === x.pick.s && r.d.m === x.pick.m && r.d.w === x.pick.w) || null;
    const vsLine = (r) => `<span class="rv-vs">친구가 고른 답 ${esc(r.d.n)} → <strong>${esc(V.duelText(r))}</strong></span>`;
    // 내 예측 줄에 함께 보이지 않는 내기(내가 안 골랐거나 이미 알린 예측)는 따로 한 줄
    const solo = dl.filter((r) => !list.some((x) => vsOf(x) === r));
    // 실제 첫 번째 답의 이름 (기록에 이름이 없는 '다른 답'은 답변 원문의 첫 브랜드로)
    const realNames = (r) => { const on = r.q && r.mi >= 0 && r.state === 'done' ? PD.outName(r.q, r.mi, r.T) : null; return (r.first || []).map((n) => (n === '다른 답' ? on || '보기에 없는 브랜드' : n)); };
    // 결과 창은 발견을 먼저: 그 AI가 실제로 한 첫 번째 답과, 지난주 첫 번째 답에서 바뀌었는지 (돈은 그 아래 줄)
    // 바뀜: { changed, prev } (지난주 기록이 없거나 '다른 답'이면 null)
    const flipOf = (q, mi, T, names) => {
      if (!q || mi < 0 || !names.length) return null;
      const prev = PD.strip(q, mi, T, 1)[0];
      const pn = prev && prev.names ? prev.names : null;
      if (!pn || pn.includes('다른 답')) return null;
      return { changed: !names.some((n) => pn.includes(n)), prev: pn };
    };
    const flipNote = (q, mi, T, names) => {
      const f = flipOf(q, mi, T, names);
      return !f ? '' : f.changed ? `, 지난주 ${f.prev.join('·')}에서 바뀜` : ', 지난주와 같은 답';
    };
    const realLine = (q, mi, T, names) => (names.length ? `실제 첫 번째 답 <strong>${esc(names.join('·'))}</strong>${esc(flipNote(q, mi, T, names))}` : '');
    const soloRow = (r) => {
      const who = r.mi >= 0 ? V.aiName(r.mi) : r.d.m;
      const names = realNames(r);
      return `<li>
          <span class="rv-q">${r.q ? `‘${esc(r.q.text)}’ ` : ''}<strong>${esc(who)}</strong></span>
          ${names.length ? `<span class="rv-a">${realLine(r.q, r.mi, r.T, names)}</span>` : ''}
          <span class="rv-res">${r.mine ? `내 답 ${esc(r.mine.n)}, ` : ''}친구가 고른 답 ${esc(r.d.n)} → <strong>${esc(V.duelText(r))}</strong></span>
        </li>`;
    };
    // 실제 첫 번째 답의 이름. 상위 10개 밖이라 기록에 이름이 없으면 답변 원문의 첫 브랜드로 (해 보기와 같은 규칙)
    const pickNames = (x) => { const on = x.q && x.mi >= 0 ? PD.outName(x.q, x.mi, x.T) : null; return (x.first || []).map((n) => (n === '다른 답' ? on || '보기에 없는 브랜드' : n)); };
    // 머리줄은 발견: 정산한 예측에서 AI가 지난주 첫 번째 답을 바꿨는지. 돈(맞힌 수와 손익)은 목록 아래 줄
    const flips = list.filter((x) => x.state !== 'void').map((x) => flipOf(x.q, x.mi, x.T, pickNames(x))).filter(Boolean);
    const kc = flips.filter((f) => f.changed).length;
    const flipHead = !flips.length ? `지난 예측 ${list.length}개의 결과예요`
      : flips.length === 1 ? `AI가 지난주와 ${kc ? '다른' : '같은'} 첫 번째 답을 했어요`
        : kc ? `예측 ${flips.length}개 가운데 ${kc}개는 AI가 지난주와 다른 첫 번째 답을 했어요` : `예측 ${flips.length}개 모두 AI가 지난주와 같은 첫 번째 답을 했어요`;
    const row = (x) => {
      const who = x.mi >= 0 ? V.aiName(x.mi) : x.pick.m;
      const names = pickNames(x);
      const said = x.q && x.mi >= 0 && x.state !== 'void' ? PD.said(x.q, x.mi, x.T) : null;
      const res = x.state === 'void' ? '이 주에는 측정이 없어 산 값을 돌려받았어요'
        : `${x.state === 'win' ? '맞혔어요' : '틀렸어요'} <strong class="num">${x.pnl > 0 ? '+' : ''}${won(x.pnl)}</strong>`;
      return `<li>
          <span class="rv-q">${x.q ? `‘${esc(x.q.text)}’ ` : ''}<strong>${esc(who)}</strong></span>
          ${names.length ? `<span class="rv-a">${realLine(x.q, x.mi, x.T, names)}</span>` : ''}
          ${said && said.say ? `<span class="pdt-say">‘${esc(said.say)}’</span>` : ''}
          <span class="rv-res ${x.state === 'win' ? 'up' : x.state === 'lose' ? 'down' : ''}">내 답 ${esc(x.pick.n)} ${won(x.pick.px)} → ${res}</span>
          ${vsOf(x) ? vsLine(vsOf(x)) : ''}
        </li>`;
    };
    const first = list.find((x) => x.q) || dl.find((r) => r.q) || null;
    const fq = first ? first.q : null;
    const qs = [...new Map(list.filter((x) => x.q).map((x) => [x.q.slug, x.q]).concat(dl.filter((r) => r.q).map((r) => [r.q.slug, r.q]))).values()];
    const vs1 = dl.find((r) => r.state === 'done') || null;
    return {
      html: `<section class="rv-pd" aria-label="지난 예측 결과">
          <p class="rv-pd-head">${esc(list.length ? flipHead : `친구와 내기 ${dl.length}판의 결과가 나왔어요`)}</p>
          <ul class="rv-pd-list">${list.slice(0, 3).map(row).join('')}${solo.slice(0, Math.max(0, 3 - Math.min(3, list.length))).map(soloRow).join('')}</ul>
          ${list.length ? `<p class="rv-pd-sum">지난 예측 ${list.length}개 중 <strong>${win}개</strong> 맞혔어요 <strong class="num ${pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''}">${pnl > 0 ? '+' : ''}${won(pnl)}</strong></p>` : ''}
          ${list.length > 3 ? `<p class="rv-note">나머지 ${list.length - 3}개는 첫 화면 '내 예측'에 있어요.</p>` : ''}
          <p class="rv-note">GenRank.com이 다시 물은 AI의 실제 첫 번째 답으로 정산했어요.</p>
          ${V.srcLine({}, 'GenRank.com 근거', qs.slice(0, 3).map((q) => [V.genrank.question(q.slug), `‘${q.text}’`]))}
        </section>`,
      // 바로 할 일: 같은 질문의 다음 주 시장 (그 질문 페이지의 보기)
      next: fq ? link.question(fq.slug) + '#predict' : null,
      shareText: vs1 ? `AI의 다음 답으로 친구와 한 내기: ${V.duelText(vs1)}. ‘${vs1.q ? vs1.q.text : ''}’ 실제 첫 번째 답은 ${realNames(vs1).join('·')}. 다음 주에도 내기해요. (AI 브랜드 증시, 출처: GenRank.com)`
        : `지난주 AI의 첫 번째 답 ${list.length}개 중 ${win}개를 맞혔어요. 다음 주 AI는 누구를 먼저 말할까요? (AI 브랜드 증시, 출처: GenRank.com)`,
    };
  }

  function mondayResults() {
    const stock = revealStock();
    const pd = revealPredict();
    if (!stock && !pd) return;
    const next = PD && V.pdTarget() != null ? (pd && pd.next) || link.home() + '#predict' : null;
    const go = (href) => {
      closeSheet();
      const u = new URL(href, location.href);
      const sec = u.pathname === location.pathname ? document.getElementById('predict') : null;
      if (!sec) { location.href = u.href; return; }
      sec.scrollIntoView({ block: 'start' });
      const f = sec.querySelector('.pd-opt:not([disabled])');
      if (f) f.focus({ preventScroll: true });
    };
    openSheet(`<div class="reveal">
        <p class="reveal-week" id="sheet-title">${esc(weekDate(M.weeks[LAST]))} 측정 결과가 나왔어요</p>
        ${stock}${pd ? pd.html : ''}
      </div>
      <div class="reveal-acts">
        ${next ? '<button class="btn block" type="button" data-rv="next">다음 주 AI의 답 고르기</button>' : ''}
        ${pd ? '<button class="btn block soft" type="button" data-rv="share">결과 공유하기</button>' : ''}
        <button class="${next ? 'link-btn small rv-close' : 'btn block'}" type="button" data-action="close-sheet">${next ? '닫기' : '확인'}</button>
      </div>`, (sheet) => {
      const c = sheet.querySelector('[data-count]');
      if (c) countUp(c);
      sheet.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-rv]');
        if (!b) return;
        if (b.dataset.rv === 'next') go(next);
        else if (b.dataset.rv === 'share' && pd) share(pd.shareText);
      });
    });
  }

  /* ---------- 다음 주 AI의 답 맞히기 (js/predict.js): 이 기기에만 저장, 1,000만 원 자산과 따로 ---------- */

  const PD = V.PD;
  // 보기를 누르면 고름(산 줄을 누르면 물림). 시작(닉네임) 전에도 됩니다.
  const shortMsg = (T) => `이번 주 가상 돈이 ${won(PD.left(T))} 남아서 살 수 없어요. 산 답을 취소하면 그 돈이 돌아와요`;
  function pickAnswer(el) {
    if (!PD || el.disabled) return;
    const slug = el.dataset.q, mi = Number(el.dataset.m), k = el.dataset.k;
    const model = DATA.models[mi];
    if (!model) return;
    const T = V.pdTarget();
    if (T == null) { toast(V.pdClosed()); return; }
    // 고르는 주가 막 바뀌었는데(일요일 0시 직후) 화면이 아직 예전 주면, 예전 예측을 취소하려던 것이 새 주에 사는 것이 되지 않게 먼저 다시 그림
    if (T !== wasTarget) { wasTarget = T; render(); toast('고르는 주가 바뀌었어요. 새 보기에서 다시 골라 주세요.'); return; }
    const cur = PD.pickOf(PD.load(), slug, model.id, PD.weekOf(T));
    if (cur && cur.k === k) {
      PD.cancel(slug, mi, T);
      toast('예측을 취소했어요');
    } else {
      const p = PD.choose(slug, mi, k, T);
      if (!p || p.short) { toast(p ? shortMsg(T) : STORAGE_MSG); return; }
      const d = PD.duelOf(PD.duelLoad(), slug, model.id, p.w);
      // 첫 화면·업종 화면의 답 상자는 그 자리가 '샀어요'와 영수증으로 바로 바뀌므로 알림으로 화면을 가리지 않음 (앞서 보인 '취소했어요'도 치움)
      if (!d && el.closest('.predict')) toastEl.classList.remove('show');
      else toast(d ? `‘${p.n}’ ${won(p.px)}에 샀어요. ${d.k === p.k ? '친구와 같은 답이에요' : `친구는 ‘${d.n}’, ${V.pdMonday()} 월요일에 판가름 나요`}`
        : `‘${p.n}’ ${won(p.px)}에 샀어요. 결과는 ${V.pdMonday()}에 나와요`);
    }
    afterPredict();
  }
  // AI 변덕 지수 선물: 다음 측정의 지수가 지금 지수보다 오를지 내릴지 (이 기기에만, PD.vixChoose). 산 쪽은 [취소].
  function pickVix(el) {
    if (!PD || el.disabled) return;
    const T = V.pdTarget();
    if (T == null) { toast(V.pdClosed()); return; }
    if (T !== wasTarget) { wasTarget = T; render(); toast('고르는 주가 바뀌었어요. 새 보기에서 다시 골라 주세요.'); return; }
    const k = el.dataset.k;
    const cur = PD.vixPickOf(T);
    if (cur && cur.k === k) {
      PD.vixCancel(T);
      toast('지수 선물을 취소했어요');
    } else {
      const p = PD.vixChoose(k, T);
      if (!p || p.short) { toast(p ? shortMsg(T) : STORAGE_MSG); return; }
      toast(`‘${k === 'up' ? '오른다' : '내린다'}’ ${won(p.px)}에 샀어요. 결과는 ${V.pdMonday()}에 나와요`);
    }
    afterPredict(); // 지수 선물도 같은 5만 원에서 사므로 답 버튼과 남은 돈도 함께
  }
  function afterVix() {
    if (!PD || !app.querySelector('[data-action="vix-pick"]')) return;
    const T = V.pdTarget();
    const cur = T == null ? null : PD.vixPickOf(T), left = T == null ? Infinity : PD.left(T);
    app.querySelectorAll('.pd-opt[data-action="vix-pick"]').forEach((b) => markPick(b, cur, left));
    app.querySelectorAll('[data-slot="vix-mine"]').forEach((slot) => { slot.innerHTML = V.vixMine(PD.vixMine()); });
  }
  // 위 '뒤로'(<): 이 사이트의 다른 화면에서 왔으면 온 곳으로(브라우저 뒤로), 링크로 바로 열었으면 한 단계 위 화면으로
  const LOAD_LEN = history.length;
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('.topbar a.icon-btn[aria-label="뒤로"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    let ref = null;
    try { ref = document.referrer ? new URL(document.referrer) : null; } catch (err) { ref = null; }
    const root = new URL(link.home(), location.href).pathname;
    if (ref && ref.origin === location.origin && ref.pathname.startsWith(root) && ref.pathname !== location.pathname && history.length > 1 && history.length === LOAD_LEN) {
      e.preventDefault();
      history.back();
    }
  });
  // 보기 줄 하나. cur: 그 시장에서 산 것(없으면 null). 산 줄은 '4,500원에 샀어요'와 [다시 고르기](답 판)나 [취소](목록), 나머지는 누르면 그 답으로 바뀌므로 [4,600원에 바꿔 사기]
  function markPick(b, cur, left) {
    const on = !!cur && cur.k === b.dataset.k;
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('is-swap', !!cur && !on);
    const t = b.querySelector('.pd-buy'), got = b.querySelector('.pd-got');
    if (t) t.textContent = on ? (b.closest('.pd-card') ? V.PD_AGAIN : V.PD_UNDO) : cur ? V.PD_SWAP : V.PD_GO;
    // 남은 돈으로 못 사는 답은 버튼을 흐리게 (눌러 보면 얼마 남았는지 알려 줌)
    b.classList.toggle('is-short', !on && Number(b.querySelector('.pd-go')?.dataset.cost) > left + (cur ? cur.px : 0));
    if (got) got.textContent = on ? `${won(cur.px)}에 샀어요` : '';
  }
  // 이번 주 답을 살 돈이 얼마나 남았는지. 규칙 줄의 '매주 가상 돈 5만 원을 드려요.'는 답을 하나라도 산 뒤부터 '남은 가상 돈 45,500원.'
  function leftNow() {
    const T = V.pdTarget();
    if (T == null) return Infinity;
    const n = PD.left(T);
    app.querySelectorAll('[data-slot="pd-left"]').forEach((e) => { e.textContent = V.pdLeft(n); });
    return n;
  }
  // 화면의 보기에 내가 고른 것을 표시하고, 내 예측 목록을 채웁니다 (질문 화면은 그 질문의 예측만)
  function afterPredict() {
    if (!PD) return;
    const s = PD.load();
    const wk = V.pdWeek(), left = leftNow();
    app.querySelectorAll('.pd-opt[data-action="pick"]').forEach((b) => {
      const m = DATA.models[Number(b.dataset.m)];
      const p = m ? PD.pickOf(s, b.dataset.q, m.id, wk) : null;
      markPick(b, p, left);
    });
    // 답 상자(첫 화면, 업종 화면)는 산 답 한 줄만 남기고 그 아래가 영수증이 됨 (css .has-pick). [다시 고르기]를 누르면 보기가 다시 나옴
    app.querySelectorAll('.pd-card').forEach((c) => c.classList.toggle('has-pick', !!c.querySelector('.pd-opt[aria-pressed="true"]')));
    markDuels(s, wk);
    markDaily();
    afterVix();
    const slots = app.querySelectorAll('[data-slot="pd-mine"]');
    if (!slots.length) return;
    const all = PD.mine();
    slots.forEach((slot) => {
      const list = PAGE.kind === 'question' ? all.filter((x) => x.pick.s === PAGE.slug) : all;
      const b = slot.closest('.predict') && slot.parentElement.querySelector('.pd-opt[data-action="pick"]');
      slot.innerHTML = V.predictMine(list, b ? { q: b.dataset.q, m: Number(b.dataset.m) } : null);
    });
  }
  // 친구와 내기: 친구가 링크로 보낸 답이 있는 시장은 그 보기에 '친구'를 붙이고 보기 위에 한 줄을 둡니다
  const monOf = (w) => V.md(new Date(Date.parse(w + 'T00:00:00Z') + 86400000));
  function markDuels(s, wk) {
    const ds = PD.duelLoad();
    app.querySelectorAll('.pd-opts').forEach((g) => {
      const b0 = g.querySelector('.pd-opt[data-action="pick"]');
      if (!b0) return;
      const m = DATA.models[Number(b0.dataset.m)];
      const d = m ? PD.duelOf(ds, b0.dataset.q, m.id, wk) : null;
      const old = g.previousElementSibling && g.previousElementSibling.classList.contains('pd-vs') ? g.previousElementSibling : null;
      g.querySelectorAll('.pd-friend').forEach((x) => x.remove());
      if (!d) { if (old) old.remove(); return; }
      const fb = [...g.querySelectorAll('.pd-opt')].find((b) => b.dataset.k === d.k);
      if (fb) fb.querySelector('.pd-name').insertAdjacentHTML('beforeend', '<small class="pd-friend">친구</small>');
      const mine = PD.pickOf(s, d.s, d.m, d.w);
      const tail = mine ? (mine.k === d.k ? '나도 같은 답을 골랐어요.' : `${esc(monOf(d.w))} 월요일에 둘 중 누가 맞혔는지 나와요.`) : '다른 답을 골라 내기해 보세요.';
      const qt = PAGE.kind === 'question' ? (PD.bySlug.get(d.s) || {}).text : '';
      const html = `${qt ? `<small class="pd-vs-q">‘${esc(qt)}’</small>` : ''}친구가 고른 답: <strong>‘${esc(d.n)}’</strong> ${won(d.px)}. ${tail}`;
      if (old) old.innerHTML = html;
      else g.insertAdjacentHTML('beforebegin', `<p class="pd-vs">${html}</p>`);
    });
  }
  // 친구와 내기 링크(?vs=…)로 질문 페이지를 열면: 친구가 고른 답을 이 기기에 적어 두고(결과 전인 주만) 주소에서는 지웁니다
  function takeDuelLink() {
    if (!PD || PAGE.kind !== 'question' || !/[?&]vs=/.test(location.search)) return null;
    const d = PD.duelFrom(new URLSearchParams(location.search), PAGE.slug);
    const u = new URL(location.href);
    ['vs', 'vw', 'vk'].forEach((k) => u.searchParams.delete(k));
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    if (!d) return { bad: true };
    if (d.T > PD.LAST) PD.duelAdd(d);
    return d;
  }
  // 오늘의 5문제 공유 글의 주소(?daily=1)로 열면: 주소에서 지우고, 그린 뒤 오늘의 5문제를 바로 엽니다
  function takeDailyLink() {
    if (!/[?&]daily=1/.test(location.search)) return false;
    const u = new URL(location.href);
    u.searchParams.delete('daily');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
    return !!PD;
  }
  // 그린 뒤: 지금 고를 수 있는 주면 그 AI의 보기로, 이미 측정 중이거나 결과가 나온 주면 한 줄 알림
  function showDuelLink(d) {
    if (!d) return;
    if (d.bad) { toast('친구가 보낸 내기를 읽지 못했어요. 이 질문의 보기에서 바로 골라 보세요'); return; }
    if (d.T > PD.LAST && d.w === V.pdWeek()) {
      const b = app.querySelector(`.pd-opt[data-q="${CSS.escape(d.s)}"][data-m="${d.mi}"]`);
      const row = b && (b.closest('.pd-row') || b.closest('.predict'));
      if (row) { row.scrollIntoView({ block: 'start' }); const vs = row.querySelector('.pd-vs'); if (vs) { vs.tabIndex = -1; vs.focus({ preventScroll: true }); } }
      return;
    }
    if (d.T > PD.LAST) { toast(`친구가 고른 ‘${d.n}’: ${monOf(d.w)} 월요일 결과로 판가름 나요. 지금은 그다음 주 답을 골라 내기를 보내 보세요`); return; }
    const r = PD.duelResult(d);
    toast(r.state === 'done' ? `친구가 고른 ‘${d.n}’: ${r.friend ? '맞혔어요' : '틀렸어요'} (실제 첫 번째 답 ${r.first.join('·')}). 이번 주 답으로 다시 내기해 보세요`
      : '그 주에는 이 AI를 재지 않았어요. 이번 주 답으로 내기해 보세요');
  }
  // 친구와 내기: 가장 최근에 고른 (정산 전) 예측 하나를, 받는 사람이 같은 질문에서 바로 다른 답을 고를 수 있게 그 질문 페이지 주소와 함께
  function sharePredict() {
    let wait = PD ? PD.mine().filter((x) => x.state === 'wait' && x.q) : [];
    // 질문 페이지에서는 그 질문의 예측부터 (그 페이지의 '내 예측'에는 그 질문 것만 보이므로)
    if (PAGE.kind === 'question') { const here = wait.filter((x) => x.pick.s === PAGE.slug); if (here.length) wait = here; }
    if (!wait.length) return;
    const x = wait.slice().sort((a, b) => String(b.pick.at || '').localeCompare(String(a.pick.at || '')))[0];
    const m = DATA.models[x.mi];
    const who = m ? V.MODEL_NAME.get(m.id) || m.id : x.pick.m;
    const more = wait.length > 1 ? ` 그 밖에 ${wait.length - 1}개도 골랐어요.` : '';
    // 링크에 내 답(AI, 주, 보기)을 담아, 받은 사람의 같은 보기에 '친구'가 보이게
    const u = /^https?:/.test(location.protocol) ? new URL(link.question(x.q.slug), location.href) : null;
    if (u) u.search = PD.duelParams(x.pick);
    share(`‘${x.q.text}’ 다음 주 ${who}의 첫 번째 답은? 저는 ${x.pick.n}에 ${won(x.pick.px)} 걸었어요. 링크에서 다른 답을 골라 내기해요(가상 돈, 맞으면 1만 원). ${monOf(x.pick.w)} 월요일, GenRank.com이 다시 물어본 실제 답으로 판가름 나요.${more} (AI 브랜드 증시)`, u ? u.href : '');
  }
  // 'AI끼리 따라가는 답' 공유: 찾은 사실과 이번 주 따라갈 답 하나, 첫 화면의 그 칸 주소
  function shareSpread() {
    const t = V.spreadShare();
    if (!t) return;
    const u = shareUrl();
    share(t, u ? `${u.split('#')[0].split('?')[0]}spread/` : ''); // 따로 열리는 따라가는 답 페이지 (제목·설명·공유 그림이 이 사실)
  }
  // 월요일 아침 알림: 캘린더 파일(.ics)을 이 기기에서 만들어 받습니다. 열면 휴대폰 캘린더에 정산일 오전 8시 알림이 들어갑니다(서버 없음).
  function addCalendar(el) {
    if (!PD) return;
    const wk = (el && el.dataset && el.dataset.w) || V.pdWeek(); // 가장 먼저 정산하는 예측의 주
    const mon = new Date(Date.parse(wk + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
    const start = new Date(Date.parse(mon + 'T08:00:00+09:00'));
    const end = new Date(start.getTime() + 15 * 60000);
    const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const text = (s) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');
    const url = location.href.split('#')[0];
    const enc = new TextEncoder();
    const fold = (line) => { // 한 줄 75바이트 넘으면 접기 (RFC 5545)
      let out = '', cur = '', n = 0;
      for (const ch of line) {
        const b = enc.encode(ch).length;
        if (n + b > 73) { out += cur + '\r\n '; cur = ''; n = 1; }
        cur += ch; n += b;
      }
      return out + cur;
    };
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ai-brand-market//predict//KO', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      `UID:abm-predict-${mon}@lwg5421.github.io`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`,
      `SUMMARY:${text('AI 브랜드 증시: 다음 주 AI의 답 정산')}`,
      `DESCRIPTION:${text(`지난주에 고른 AI의 첫 번째 답이 맞았는지 확인해요. ${url}`)}`, `URL:${url}`,
      'BEGIN:VALARM', 'TRIGGER:PT0M', 'ACTION:DISPLAY', `DESCRIPTION:${text('AI 브랜드 증시 정산')}`, 'END:VALARM',
      'END:VEVENT', 'END:VCALENDAR'];
    const blob = new Blob([lines.map(fold).join('\r\n') + '\r\n'], { type: 'text/calendar;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `ai-brand-market-${mon}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    toast(`${Number(mon.slice(5, 7))}월 ${Number(mon.slice(8, 10))}일 월요일 오전 8시 알림 파일을 받았어요. 열면 캘린더에 들어가요`);
  }

  /* ---------- 오늘의 5문제: 지난주 시장의 문제가 날마다(한국 시간 0시) 바뀌고, 같은 날에는 누구나 같은 문제.
     하루 한 번(풀던 곳부터 이어서), 이어 푼 날 수, 맞힌 칸 공유. 이 기기에만 저장('abm.daily') ---------- */
  const DAILY_KEY = 'abm.daily';
  const DAY_MS = 86400000;
  const dayKey = (t = Date.now()) => new Date(t + 9 * 3600000).toISOString().slice(0, 10);
  const dayName = (k) => `${Number(k.slice(5, 7))}월 ${Number(k.slice(8, 10))}일`;
  function dailyLoad() {
    try {
      const s = JSON.parse(localStorage.getItem(DAILY_KEY) || 'null');
      return s && typeof s === 'object' && s.days && typeof s.days === 'object' ? s : { days: {} };
    } catch (e) { return { days: {} }; }
  }
  function dailySave(s) {
    const keys = Object.keys(s.days).sort();
    while (keys.length > 60) delete s.days[keys.shift()];
    try { localStorage.setItem(DAILY_KEY, JSON.stringify(s)); } catch (e) { /* 저장하지 못해도 이번 판은 그대로 */ }
  }
  // 오늘까지(오늘 아직 다 못 풀었으면 어제까지) 하루도 빠지지 않고 다 푼 날 수
  function dailyStreak(s, today) {
    const done = (k) => { const r = s.days[k]; return !!r && typeof r.m === 'string' && r.m.length >= (r.n || 5); };
    let t = Date.parse(today + 'T00:00:00Z');
    if (!done(today)) t -= DAY_MS;
    let c = 0;
    while (done(new Date(t).toISOString().slice(0, 10))) { c++; t -= DAY_MS; }
    return c;
  }
  // 날짜로 정해지는 섞기: 같은 날, 같은 데이터면 누구나 같은 순서
  function seeded(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    let a = h >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // 홈 화면에 추가: 안드로이드 크롬은 설치 창을 바로 띄우고, 아이폰은 방법을 알려 줌 (이미 홈 화면에서 열었으면 없음)
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
  const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function installHint() {
    if (isStandalone()) return '';
    if (installEvt) return '<button class="btn block soft" type="button" data-pdt="install">홈 화면에 추가</button>';
    if (/iphone|ipad|ipod/i.test(navigator.userAgent)) return '<p class="pd-note">아이폰은 아래 공유 버튼에서 ‘홈 화면에 추가’를 누르면 내일 바로 열 수 있어요.</p>';
    return '';
  }

  // 메뉴의 '오늘의 5문제'(와 고르기를 멈춘 동안의 버튼): 오늘 풀던 중이면 '이어 풀기', 다 풀었으면 맞힌 수,
  // 이틀 넘게 이어 풀었으면 그 날 수 (다시 올 이유가 메뉴에 보이게)
  function markDaily() {
    const els = app.querySelectorAll('[data-action="pd-try"]');
    if (!els.length || !PD) return;
    const s = dailyLoad(), today = dayKey(), r = s.days[today];
    const m = r && r.w === M.weeks[PD.LAST] && typeof r.m === 'string' ? r.m : '';
    const n = (r && r.n) || 5, st = dailyStreak(s, today);
    const hit = `${(r && r.r) || 0}/${n} 맞힘`;
    els.forEach((e) => {
      const t = e.closest('.tabbar') && e.querySelector('span'); // 메뉴: 그림 아래 짧은 이름
      if (!t) { e.textContent = (!m ? '오늘의 5문제 풀기' : m.length >= n ? `오늘의 5문제 ${hit}` : '오늘의 5문제 이어 풀기') + (st >= 2 ? ` · ${st}일째` : ''); return; }
      t.innerHTML = (!m ? '오늘의 5문제' : m.length >= n ? `오늘 ${hit}` : '5문제 이어 풀기') + (st >= 2 ? ` <b class="tab-streak">${st}일째</b>` : '');
    });
  }

  // 오늘의 5문제(지난주 시장으로 해 보기): 지난주 전까지의 답만 보고 지난주 AI의 첫 번째 답을 고르면, 바로 실제 답(GenRank.com 측정)과 맞춰 봅니다.
  // 질문 다섯 개, 기록은 남기지 않습니다.
  function openPredictTry(opener) {
    if (!PD) return;
    // 어디서 열든 같은 오늘의 5문제. 첫 문제는 첫 화면 카드의 질문(지난주 시점으로 다시 만든 값)인데, 카드에는 그 AI의
    // 지난주 답이 보이므로 같은 질문의 다른 AI로 (실제 답이 보기에 있고 그 AI가 한 문장이 있는 것들을 날마다 돌아가며).
    const hm = V.heroMarket() || null;
    const q0 = hm ? hm.q : null;
    const m0 = hm ? hm.mi : -1;
    const today = dayKey();
    const wk = M.weeks[PD.LAST];
    // 그 AI가 그 주에 한 문장이 있으면 0 (실제 답 옆에 그 문장도 보여 줄 수 있는 것부터)
    const noSay = (mk) => { const s = PD.said(mk.q, mk.mi, mk.T); return s && s.say ? 0 : 1; };
    const cmp = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    const alts = [];
    if (q0) {
      for (let mi = 0; mi < DATA.models.length; mi++) {
        if (mi === m0) continue;
        const mk = PD.market(q0, mi, PD.LAST);
        const named = mk ? mk.opts.filter((o) => o.k !== PD.OTHER) : [];
        const r = named.length >= 2 ? PD.settle(q0, mi, PD.LAST, named.map((o) => o.k)) : null;
        if (!r) continue;
        // 실제 답이 보기에 있는 것, 그 AI가 한 문장이 있는 것, 값이 고르게 나뉜 것 순서로
        alts.push({ mk, key: [r.winners.includes(PD.OTHER) ? 1 : 0, noSay(mk), Math.max(...mk.opts.map((o) => o.px))] });
      }
    }
    alts.sort((a, b) => cmp(a.key, b.key));
    const good = alts.filter((a) => !a.key[0] && !a.key[1]);
    const pool = good.length ? good : alts.slice(0, 1);
    const first = pool.length ? pool[Math.floor(Date.parse(`${today}T00:00:00Z`) / DAY_MS) % pool.length].mk : null;
    const shown = (mk) => q0 && mk.q === q0 && (mk.mi === m0 || (first && mk.mi === first.mi));
    // 나머지 넷: 업종마다 하나씩 뽑은 후보(그 AI가 한 문장이 있는 것, 모자라면 전부)를 날짜로 섞어서
    const cands = PD.featured(PD.LAST, 40).filter((mk) => !shown(mk) && mk.q !== q0);
    const withSay = cands.filter((mk) => !noSay(mk));
    const rest = (withSay.length >= 8 ? withSay : cands).slice();
    const rnd = seeded(`${today}|${wk}`);
    for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
    // 섞은 순서대로 고르되 되도록 서로 다른 AI로 (AI 6곳이 고루 나오게), 모자라면 남은 것으로
    const used = new Set(first ? [first.mi] : []), pick = [];
    for (const mk of rest) if (pick.length < 4 && !used.has(mk.mi)) { pick.push(mk); used.add(mk.mi); }
    for (const mk of rest) if (pick.length < 4 && !pick.includes(mk)) pick.push(mk);
    const list = (first ? [first] : []).concat(pick).slice(0, 5);
    if (!list.length) { toast('오늘 풀 질문이 없어요'); return; }
    const wkName = weekDate(M.weeks[PD.LAST]);
    let at = 0, right = 0, spent = 0, got = 0;
    const rec0 = dailyLoad().days[today];
    if (rec0 && rec0.w === wk && typeof rec0.m === 'string') {
      at = Math.min(rec0.m.length, list.length); right = rec0.r || 0; spent = rec0.s || 0; got = rec0.g || 0;
    }
    const marksOf = () => { const r = dailyLoad().days[today]; return r && r.w === wk && typeof r.m === 'string' ? [...r.m] : []; };
    const stepText = () => (at < list.length ? `${dayName(today)} · ${at + 1}/${list.length} · 맞힌 수 ${right}` : dayName(today));
    const OTHER = PD.OTHER;
    // 문제 하나: 첫 화면과 같은 물음과 답 판. 고르기 전에는 물음 아래에 그 주 전까지 이 AI가 한 답
    const ask = (mk, rows, clue) => `<div class="pd-box">${V.askCard(mk, clue, rows, { past: `${esc(wkName)} 주` })}</div>`;
    const body = () => {
      if (at >= list.length) {
        const pnl = got - spent;
        const marks = marksOf();
        const st = dailyStreak(dailyLoad(), today);
        return `<div class="pdt-end">
          <p class="pdt-sum">${list.length}문제 중 <strong>${right}개</strong> 맞혔어요</p>
          ${marks.length ? `<p class="pdt-marks" role="img" aria-label="문제별 결과: ${marks.map((c) => (c === 'o' ? '맞힘' : c === 'x' ? '틀림' : '측정 없음')).join(', ')}">${marks.map((c) => `<span class="pdt-mark${c === 'o' ? ' is-hit' : c === '-' ? ' is-void' : ''}"></span>`).join('')}</p>` : ''}
          <p class="pdt-calc">산 값 ${won(spent)}, 받은 돈 ${won(got)} → <strong class="${pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''}">${pnl > 0 ? '+' : ''}${won(pnl)}</strong>. 연습이라 내 자산에는 더하지 않아요.</p>
          <p class="pd-note">${st >= 2 ? `${st}일째 이어서 풀었어요. ` : ''}내일 0시에 새 문제를 뽑아요. 같은 날에는 누구나 같은 문제라 친구와 맞힌 수를 견줘 볼 수 있어요.</p>
          <p class="pd-note">이번엔 다음 주 답을 맞혀 보세요. ${V.pdTarget() == null ? '다음 주 시장은 이번 주 결과가 들어오면 다시 열려요.' : `결과는 ${esc(V.pdMonday())} 월요일에 나와요.`}</p>
          <button class="btn block" type="button" data-pdt="done">다음 주 답 맞히러 가기</button>
          <button class="btn block soft" type="button" data-pdt="share">결과 공유하기</button>
          ${installHint()}
        </div>`;
      }
      const mk = list[at];
      return `${ask(mk, V.pdOpts(mk, { act: 'pdt-pick', card: true }), V.pdPastSay(mk))}
        <p class="pd-note">이미 나온 ${esc(wkName)} 주 답을 맞혀요. 값은 ${esc(weekDate(M.weeks[PD.LAST - 1]))} 주까지의 답만 보고 정했고, 맞으면 1만 원.</p>`;
    };
    const reveal = (mk, k) => {
      const r = PD.settle(mk.q, mk.mi, mk.T, mk.opts.filter((o) => o.k !== OTHER).map((o) => o.k));
      const o = mk.opts.find((x) => x.k === k);
      const pay = r ? r.pay[k] || 0 : o.px; // 재지 않은 주면 돌려받음
      spent += o.px; got += pay;
      if (pay > 0 && r) right++;
      const ds = dailyLoad();
      const rec = ds.days[today] && ds.days[today].w === wk && typeof ds.days[today].m === 'string' ? ds.days[today] : { w: wk, n: list.length, m: '', r: 0, s: 0, g: 0 };
      if (rec.m.length === at) { rec.m += !r ? '-' : pay > 0 ? 'o' : 'x'; rec.r = right; rec.s = spent; rec.g = got; ds.days[today] = rec; dailySave(ds); }
      const said = PD.said(mk.q, mk.mi, mk.T);
      const pnl = pay - o.px;
      const who = V.aiName(mk.mi);
      // 실제 첫 번째 답의 이름. 상위 10개 밖이라 기록에 이름이 없으면 답변 원문의 첫 브랜드로 (보기와 헷갈리는 이름이면 '보기에 없는 브랜드')
      const on = PD.outName(mk.q, mk.mi, mk.T);
      const optName = new Set(mk.opts.filter((x) => x.k !== OTHER).map((x) => x.name));
      const names = r ? r.first.map((n) => (n === '다른 답' ? on || '보기에 없는 브랜드' : n)) : [];
      // 실제 답이 보기 이름과 겹치면(고무나무·뱅갈고무나무) GenRank.com 기록에서 다른 브랜드라는 것을 밝힘
      const pp = (w, a, b) => { const c = String(w).trim().slice(-1).charCodeAt(0); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 ? a : b; };
      const near = names.filter((n) => !optName.has(n)).map((n) => [n, [...optName].find((o) => o !== n && (o.includes(n) || n.includes(o)))]).find((x) => x[1]);
      const actual = !r ? '이 주에는 이 AI를 재지 않았어요'
        : `첫 번째로 <strong>${esc(names.join('·'))}</strong>${r.winners.length > 1 ? ' (함께 첫 번째라 나눠 받아요)' : names.some((n) => !optName.has(n)) ? (near ? esc(` (‘${near[0]}’${pp(near[0], '은', '는')} GenRank.com 기록에서 ‘${near[1]}’${pp(near[1], '과', '와')} 다른 브랜드라 ‘다른 답’이 맞아요)`) : ' (보기에 없어 ‘다른 답’이 맞아요)') : ''}`;
      // 답이 나온 뒤의 보기 줄: 실제 답과 내가 산 답을 꼬리표로
      const row = (x) => {
        const win = !!(r && r.pay[x.k]), mine = x.k === k;
        const tag = [win ? '실제 답' : '', mine ? '내가 산 답' : ''].filter(Boolean).join(', ');
        return `<span class="pd-opt${mine ? ' is-pick' : ''}${win ? ' is-win' : ''}"><span class="pd-nm"><span class="pd-name">${esc(x.name)}</span>${tag ? `<small class="pd-tag">${tag}</small>` : ''}</span><span class="pd-px">${won(x.px)}</span></span>`;
      };
      return `${ask(mk, `<div class="pd-opts is-done">${mk.opts.map(row).join('')}</div>`, '')}
        <p class="pdt-res ${pnl > 0 ? 'up' : pnl < 0 ? 'down' : ''}">${!r ? '이 주에는 측정이 없어 돌려받았어요' : pay > 0 ? '맞혔어요' : '틀렸어요'} <strong>${pnl > 0 ? '+' : ''}${won(pnl)}</strong></p>
        <blockquote class="pdt-said"><small>${esc(who)}의 ${esc(wkName)} 주 실제 답 (${V.genrank.question(mk.q.slug) ? `<a href="${esc(V.genrank.question(mk.q.slug))}" target="_blank" rel="noopener">GenRank.com 측정</a>` : 'GenRank.com 측정'})</small>${actual}${said && said.say ? `<span class="pdt-say">‘${esc(said.say)}’</span>` : ''}</blockquote>
        <p class="pdt-calc">‘${esc(o.name)}’ ${won(o.px)}에 샀다면 ${won(pay)}을 받아요.</p>
        <div class="pdt-next"><button class="btn block" type="button" data-pdt="next">${at + 1 < list.length ? '다음 질문' : '결과 보기'}</button></div>`;
    };
    openSheet(`<div class="pdt">
        <div class="pdt-head"><h2 id="sheet-title">오늘의 5문제</h2><span class="pdt-step" data-slot="pdt-step"></span></div>
        <div class="pdt-body" data-slot="pdt-body"></div>
        <button type="button" class="link-btn small pdt-close" data-action="close-sheet">닫기</button>
      </div>`, (sheet) => {
      sheet.classList.add('pdt-sheet');
      const box = sheet.querySelector('[data-slot="pdt-body"]');
      const step = sheet.querySelector('[data-slot="pdt-step"]');
      const paint = (html) => {
        box.innerHTML = html;
        step.textContent = stepText();
        const f = box.querySelector('button:not([disabled])');
        if (f) f.focus({ preventScroll: true });
        box.scrollTop = 0;
      };
      paint(body());
      sheet.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-action="pdt-pick"], [data-pdt]');
        if (!b || !box.contains(b)) return;
        ev.stopPropagation();
        if (b.dataset.action === 'pdt-pick') { paint(reveal(list[at], b.dataset.k)); step.textContent = stepText(); markDaily(); }
        else if (b.dataset.pdt === 'next') { at++; paint(body()); }
        else if (b.dataset.pdt === 'share') {
          const sq = marksOf().map((c) => (c === 'o' ? '■' : '□')).join('');
          const st = dailyStreak(dailyLoad(), today);
          share(`AI 브랜드 증시 오늘의 ${list.length}문제 (${dayName(today)})\n${sq} ${right}/${list.length}${st >= 2 ? `, ${st}일째` : ''}\n지난주 AI가 첫 번째로 말한 브랜드 맞히기. 같은 날엔 누구나 같은 문제예요. (출처: GenRank.com)`, shareUrl() ? `${shareUrl()}?daily=1` : '');
        }
        else if (b.dataset.pdt === 'install' && installEvt) {
          const ev = installEvt;
          ev.prompt();
          ev.userChoice.finally(() => { installEvt = null; paint(body()); });
        }
        else if (b.dataset.pdt === 'done') {
          closeSheet();
          const sec = document.getElementById('predict');
          if (sec) { sec.scrollIntoView({ block: 'start' }); const f = sec.querySelector('.pd-opt:not([disabled])'); if (f) f.focus({ preventScroll: true }); }
          else location.href = link.home() + '#predict';
        }
      });
    }, opener);
  }

  // 결과 숫자가 0에서 올라가며 드러나는 한 번의 움직임 (움직임 줄이기 설정이면 바로 표시)
  function countUp(el) {
    if (!el) return;
    const target = Number(el.dataset.count);
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const t0 = performance.now();
    const dur = 900;
    const step = (t) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = 1 - Math.pow(1 - k, 3);
      el.textContent = pct(target * e, 2);
      if (k < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* ---------- 공유 ---------- */

  // 공유 주소는 첫 화면 (내 기록은 이 기기에만 있으니 받는 사람은 첫 화면에서 시작합니다)
  function shareUrl() {
    if (!/^https?:/.test(location.protocol)) return '';
    return new URL(PAGE.root || './', location.href).href;
  }
  async function share(text, url = shareUrl()) {
    const full = url ? `${text}\n${url}` : text;
    try {
      if (navigator.share) { await navigator.share({ title: 'AI 브랜드 증시', text, url: url || undefined }); return; }
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(full);
      toast('공유할 글을 복사했어요. 붙여 넣어 보내세요.');
    } catch (e) {
      window.prompt('아래 글을 복사해 보내세요.', full);
    }
  }

  // 결과 카드를 보여 주고, 이미지 보내기·저장·글로 보내기 중에서 고르게 합니다.
  // (바로 공유 창을 띄우지 않는 까닭: 카드를 그리는 동안 브라우저가 '사용자가 누른 직후'로 보지 않을 수 있어서)
  async function shareWithCard(card, text, opener) {
    let blob = null;
    if (window.ResultCard) {
      try { blob = await window.ResultCard.toBlob(await window.ResultCard.draw(card)); } catch (e) { blob = null; }
    }
    if (!blob) { share(text); return; }
    const file = typeof File === 'function' ? new File([blob], 'ai-brand-market.png', { type: 'image/png' }) : null;
    const canFile = !!(file && navigator.canShare && navigator.canShare({ files: [file] }));
    const href = URL.createObjectURL(blob);
    openSheet(`<h2 id="sheet-title">결과 이미지</h2>
      <p class="sheet-sub">${canFile ? '이미지로 보내거나 저장할 수 있어요.' : '이미지를 저장해서 보내 보세요.'}</p>
      <img class="card-preview" src="${href}" width="${window.ResultCard.W}" height="${window.ResultCard.H}" alt="${esc(text)}">
      <div class="sheet-actions">
        ${canFile ? '<button class="btn block" type="button" data-card="file">이미지 보내기</button>' : ''}
        <a class="btn block${canFile ? ' soft' : ''}" href="${href}" download="ai-brand-market.png">이미지 저장하기</a>
        <button class="link-btn" type="button" data-card="text">글로 보내기</button>
      </div>`, (sheet) => {
      sheet.addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-card]');
        if (!b) return;
        if (b.dataset.card === 'text') { share(text); return; }
        const url = shareUrl();
        try { await navigator.share({ files: [file], text: url ? `${text}\n${url}` : text }); }
        catch (e) { if (!e || e.name !== 'AbortError') toast('이미지를 보내지 못했어요. 저장해서 보내 주세요.'); }
      });
    }, opener, () => URL.revokeObjectURL(href));
  }

  /* ---------- 알림 ---------- */

  let toastTimer = null;
  // 휴대폰은 늘 화면 위(css .toast): 방금 산 보기, '내 예측' 칸, 아래 사기 버튼을 가리지 않게.
  // PC(1024px 이상)는 화면 아래 가운데이고, 창이 열려 있는 동안만 위로 옮깁니다.
  const DESKTOP = window.matchMedia('(min-width: 1024px)');
  function placeToast() {
    toastEl.classList.toggle('up', DESKTOP.matches && !!sheetRoot.querySelector('.sheet'));
  }
  function toast(msg, ms = 2600) {
    placeToast();
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  /* ---------- 길 찾기 ---------- */

  // 업종·종목·질문 페이지는 주소가 곧 화면입니다. 첫 화면에서만 #/me, #/community, #/rank를 봅니다.
  function route() {
    if (PAGE.kind && PAGE.kind !== 'home') return [PAGE.kind];
    const h = location.hash.replace(/^#/, '') || '/';
    return h.split('/').filter(Boolean).map(decodeURIComponent);
  }

  // 예전 주소(#/cat/…, #/stock/…)로 들어오면 새 주소로 옮깁니다. 공유된 옛 링크가 끊기지 않게.
  function redirectOld(parts) {
    if (parts[0] === 'cat' && parts[1] && M.catByKey.has(parts[1])) { location.replace(link.cat(parts[1])); return true; }
    if (parts[0] === 'stock' && parts[1] && M.stockById.has(parts[1])) { location.replace(link.stock(M.stockById.get(parts[1]))); return true; }
    return false;
  }

  // 시작한 뒤 돌아갈 곳 (?next=c/업종/브랜드/). 이 사이트 안의 업종·종목·질문 경로만 받습니다.
  function nextPath() {
    const n = new URLSearchParams(location.search).get('next');
    return n && /^(c|q)\/[^?#:\\]+\/$/.test(n) && !n.includes('..') ? n : null;
  }

  // 처음 그릴 때는 미리 그려 둔 HTML(tools/build_site.mjs)과 견줘 다른 칸만 바꿉니다. 처음 온 사람은 요일 표시 말고는 거의 같아서,
  // 느린 휴대폰이 같은 화면을 두 번 계산하지 않습니다. 그다음부터는 통째로 그립니다.
  let painted = false;
  function paint(html) {
    const note = document.getElementById('slow-note');
    if (note) note.remove();
    if (painted || !app.children.length) { painted = true; app.classList.remove('settling'); app.innerHTML = html; return; }
    painted = true;
    const t = document.createElement('template');
    t.innerHTML = html;
    patchKids(app, t.content, 8);
    settle();
  }
  // 처음에는 보이는 칸만 계산해 보여 줬으니(css .settling), 한가할 때마다 아래 칸을 하나씩 계산해 둡니다
  function settle() {
    if (!app.classList.contains('settling')) return;
    const rest = [...app.querySelectorAll('.col-a > :nth-child(n+2), .buy-now ~ .cols .col-a > *, .col-b > .sec')].concat([...app.children].filter((e, i) => (i > 1 && e.matches('.sec')) || e.matches('.foot')));
    const idle = window.requestIdleCallback ? (f) => requestIdleCallback(f, { timeout: 400 }) : (f) => setTimeout(f, 60);
    const step = () => {
      const el = app.classList.contains('settling') ? rest.shift() : null;
      if (el) { el.style.contentVisibility = 'visible'; el.getBoundingClientRect(); idle(step); return; }
      app.classList.remove('settling');
      app.querySelectorAll('[style*="content-visibility"]').forEach((e) => { e.style.contentVisibility = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); });
    };
    idle(step);
  }
  const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join('\n');
  function patchKids(a, b, depth) {
    if (a.children.length !== b.children.length || ownText(a) !== ownText(b)) { a.replaceChildren(...b.childNodes); return; }
    const kids = [...b.children];
    [...a.children].forEach((x, i) => patchNode(x, kids[i], depth));
  }
  function patchNode(x, y, depth) {
    if (x.isEqualNode(y)) return;
    if (depth < 1 || x.tagName !== y.tagName || !x.children.length) { x.replaceWith(y); return; }
    for (const { name } of [...x.attributes]) if (!y.hasAttribute(name)) x.removeAttribute(name);
    for (const { name, value } of [...y.attributes]) if (x.getAttribute(name) !== value) x.setAttribute(name, value);
    patchKids(x, y, depth - 1);
  }

  let moversTab = 'up';
  let lastHash = null;
  function render() {
    hideTip();
    const parts = route();
    let html;
    let after = null;
    let hasCta = false;
    let pageAttr = PAGE.kind === 'stock' ? 'stock' : parts[0] === 'community' ? 'community' : '';
    if (PAGE.kind === 'cat') {
      html = V.viewCategory(S ? liveCtx() : guestLive(), PAGE.key);
    } else if (PAGE.kind === 'stock') {
      const ctx = S ? liveCtx() : guestLive();
      html = V.viewStock(ctx, PAGE.id);
      after = () => afterStock(ctx, PAGE.id);
      hasCta = true;
    } else if (PAGE.kind === 'question') {
      html = V.viewQuestion(PAGE.slug);
    } else if (PAGE.kind === 'vix') {
      html = V.viewVix(S ? liveCtx() : guestLive());
    } else if (PAGE.kind === 'spread') {
      html = V.viewSpread(S ? liveCtx() : guestLive());
    } else if (redirectOld(parts)) {
      return;
    } else if (parts[0] === 'rank' && SERVER) {
      html = viewRank();
      after = loadRank;
    } else if (parts[0] === 'community' && comm) {
      html = comm.view(parts);
      after = () => comm.after(app, parts);
    } else if (parts[0] === 'practice' && PR) {
      const r = PR.view(parts, moversTab);
      html = r.html;
      hasCta = r.hasCta;
      if (r.page) pageAttr = r.page;
      if (r.stock) { const ctx = PR.ctx(); after = () => afterStock(ctx, r.stock); }
    } else if (!S && parts[0] === 'me') {
      html = viewMeGuest();
    } else if (!S) {
      html = V.viewHomeGuest({ tab: moversTab, next: nextPath(), ctx: guestLive() });
    } else if (parts[0] === 'me') {
      html = viewMe();
      after = () => {
        bindChart(app.querySelector('[data-chart="asset"]'),
          valueHistory(S.live, weekIndex(S.live.startWeek), LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v })), () => {});
        loadDevices();
      };
    } else {
      html = V.viewMarket(Object.assign(liveCtx(), { practice: PR ? PR.status() : null }), moversTab);
    }
    // 같은 화면을 다시 그릴 때(사고판 뒤 등)는 키보드 초점을 같은 자리에 돌려놓습니다
    const fa = document.activeElement;
    let refocus = null;
    if (fa && fa !== document.body && app.contains(fa) && location.hash === lastHash) {
      if (fa.id) refocus = '#' + CSS.escape(fa.id);
      else {
        const attrs = ['data-action', 'data-side', 'data-id', 'data-tab', 'data-term'].filter((a) => fa.hasAttribute(a));
        if (attrs.length) refocus = fa.tagName.toLowerCase() + attrs.map((a) => `[${a}="${CSS.escape(fa.getAttribute(a))}"]`).join('');
      }
    }
    paint(html);
    app.classList.toggle('has-cta', hasCta);
    // 종목 화면(휴대폰)은 토스처럼 아래 탭 대신 사기·팔기 버튼만 둡니다
    app.dataset.page = pageAttr;
    if (after) after();
    afterCommon();
    if (armed) quickRefresh();
    placeToast();
    if (refocus) { const el = app.querySelector(refocus); if (el) el.focus({ preventScroll: true }); }
    if (location.hash !== lastHash) {
      if (location.hash === '#start') {
        // 시작 링크(#start)로 들어오면 시작 창을 엽니다. 주소에서 #start는 지워 둡니다(닫은 뒤 다시 그려도 또 열리지 않게).
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 파일로 열면 막힐 수 있음 */ }
        openStart(null);
      } else if (location.hash === '#buy' && PAGE.kind === 'stock') {
        // 첫 화면·시황의 [사기](#buy)로 들어오면 바로 사기 창을 엽니다. #buy도 지워 둡니다.
        try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* 파일로 열면 막힐 수 있음 */ }
        openBuy();
      } else if (lastHash !== null && hashSpot()) {
        hashSpot().scrollIntoView({ block: 'start' });
      } else if (lastHash !== null) {
        window.scrollTo(0, 0);
        const h1 = app.querySelector('h1');
        if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      }
      lastHash = location.hash;
    }
  }

  // 주소의 #이름이 지금 화면 안의 칸(#ai-index, #predict 등)이면 그 칸
  function hashSpot() {
    const e = location.hash.length > 1 ? document.getElementById(location.hash.slice(1)) : null;
    return e && app.contains(e) ? e : null;
  }
  // 어느 화면이든: PC 맨 위 막대의 내 자산 요약, AI 지수 차트 반응
  function afterCommon() {
    document.documentElement.dataset.ready = '1'; // 데이터를 받아 한 번 이상 그렸음 (화면 시험이 기다리는 표시)
    if (comm) comm.after(app, null); // 종목 화면의 '이 종목 이야기'
    const slot = app.querySelector('[data-slot="side-asset"]');
    if (slot) slot.innerHTML = V.sideAsset(S ? liveCtx() : null);
    afterPredict();
    renderPanel();
    const svg = app.querySelector('[data-chart="index"]');
    if (svg) {
      const series = V.indexSeries(LAST);
      const val = document.getElementById('idx-value');
      const chg = document.getElementById('idx-chg');
      const v0 = val.innerHTML, c0 = chg.innerHTML;
      bindChart(svg, series, (i) => {
        if (i == null || i === series.length - 1) { val.innerHTML = v0; chg.innerHTML = c0; return; }
        const since = series[series.length - 1].v / series[i].v - 1;
        val.textContent = V.idxFmt(series[i].v);
        chg.innerHTML = `<span>${esc(series[i].label)} 주</span> <span class="stock-when">그 뒤로</span> ${V.changeText(since, 2)}`;
      });
    }
  }

  /* ---------- PC 오른쪽 '보유 종목' 칸: 토스처럼 오른쪽 막대의 버튼으로 열고 닫습니다 (1024px 이상) ---------- */
  // 1600px 이상은 열면 내용을 옆으로 밀고(연 상태를 기억), 그보다 좁으면 내용 위에 겹쳐 엽니다(처음엔 닫힘).
  // (12/24: 1440px에서 열린 채 밀면 내용 칸이 730px 남짓으로 좁아져 1600px로 올림. 1440·1536 노트북은 처음엔 닫힌 채 넓게)
  // 첫 화면이 흔들리지 않게 페이지 머리의 짧은 스크립트(tools/build_site.mjs)가 같은 규칙으로 자리를 먼저 잡아 둡니다.
  const PANEL_KEY = 'abm.panel';
  const docEl = document.documentElement;
  const pcMin = window.matchMedia('(min-width: 1024px)');
  const pcWide = window.matchMedia('(min-width: 1600px)');
  const panelPref = () => { try { return localStorage.getItem(PANEL_KEY); } catch (e) { return null; } };
  let panelOpen = pcWide.matches && panelPref() !== 'closed';
  // 막대 버튼: 보유 / 관심 / 최근 본 (맨 위 메뉴의 '내 자산' 화면과 이름이 겹치지 않게 '보유'). 누른 버튼의 내용을 칸에 보여 주고, 열린 버튼을 다시 누르면 닫음 (고른 것은 기억)
  const PANEL_TABS = [['asset', '보유', '보유 종목', ICON.wallet], ['watch', '관심', '관심 종목', ICON.heart], ['recent', '최근 본', '최근 본 종목', ICON.clock]];
  const PANEL_TAB_KEY = 'abm.panelTab';
  const tabOk = (v) => PANEL_TABS.some(([k]) => k === v);
  let panelTab = (() => { try { const v = localStorage.getItem(PANEL_TAB_KEY); return tabOk(v) ? v : 'asset'; } catch (e) { return 'asset'; } })();
  const tabTitle = () => PANEL_TABS.find(([k]) => k === panelTab)[2];
  // 키보드: 막대는 도구 막대 하나처럼 Tab 한 번(고른 버튼)에 머물고 버튼 사이는 ↑↓로 옮깁니다.
  // 그래서 버튼에서 Tab을 누르면 바로 칸 안(닫기 버튼)으로 갑니다.
  const rail = document.createElement('div');
  rail.className = 'rp-rail';
  rail.setAttribute('role', 'toolbar');
  rail.setAttribute('aria-label', '오른쪽 칸 메뉴');
  rail.setAttribute('aria-orientation', 'vertical');
  rail.innerHTML = PANEL_TABS.map(([k, short, , ic]) => `<button type="button" class="rp-toggle" data-action="rpanel" data-tab="${k}" aria-controls="rpanel" aria-expanded="false">${ic}<span>${short}</span>${k === 'asset' ? '<span class="rp-mini" data-slot="rail-ret"></span>' : ''}</button>`).join('');
  const panelEl = document.createElement('aside');
  panelEl.id = 'rpanel';
  panelEl.className = 'rpanel';
  panelEl.setAttribute('aria-label', tabTitle());
  panelEl.hidden = true;
  document.body.append(rail, panelEl);
  const railBtns = [...rail.querySelectorAll('.rp-toggle')];
  const tabBtn = () => railBtns.find((b) => b.dataset.tab === panelTab) || railBtns[0]; // 칸을 닫으면 초점이 돌아갈 버튼
  rail.addEventListener('keydown', (ev) => {
    const i = railBtns.indexOf(document.activeElement);
    const n = railBtns.length;
    const j = i < 0 ? -1 : ev.key === 'ArrowDown' ? (i + 1) % n : ev.key === 'ArrowUp' ? (i + n - 1) % n : ev.key === 'Home' ? 0 : ev.key === 'End' ? n - 1 : -1;
    if (j < 0) return;
    ev.preventDefault();
    railBtns.forEach((b, k) => { b.tabIndex = k === j ? 0 : -1; });
    railBtns[j].focus();
  });
  const overlayMode = () => pcMin.matches && !pcWide.matches; // 겹쳐 여는 폭

  // 처음보다 +12,345원 (+0.12%)
  function gainText(total) {
    const g = Math.round(total - CFG.startCash);
    return `${g > 0 ? '+' : g < 0 ? '-' : ''}${won(Math.abs(g))} (${pct(total / CFG.startCash - 1, 2)})`;
  }

  function panelHtml(ctx, tab) {
    const head = `<div class="rp-head"><h2 class="rp-title">${tabTitle()}</h2><button type="button" class="icon-btn rp-close" data-action="rpanel-close" aria-label="${tabTitle()} 칸 닫기">${ICON.close}</button></div>`;
    if (tab === 'watch' || tab === 'recent') {
      // 시작 전이어도 담고 볼 수 있음
      const rows = V.idRows(ctx || guestLive(), tab === 'watch' ? watchIds() : recentIds());
      if (tab === 'watch') return `${head}${rows || '<p class="empty">종목 화면에서 \'관심\'을 누르면 여기에 모여요.</p>'}`;
      return `${head}${rows ? `${rows}<button type="button" class="link-btn small rp-clear" data-action="recent-clear">최근 본 종목 지우기</button>` : '<p class="empty">종목 화면을 열면 여기에 차례로 남아요.</p>'}`;
    }
    if (!ctx) {
      return `${head}<div class="rp-guest"><p>시작하면 여기서 내 자산과 가진 종목을 바로 볼 수 있어요.</p>
        <a class="btn block" href="${esc(link.start(''))}" data-action="start">1,000만 원 받고 시작하기</a></div>`;
    }
    const pf = ctx.pf;
    const live = !!ctx.value;
    const total = live ? ctx.value() : V.pfValue(pf, ctx.w);
    const r = total / CFG.startCash - 1;
    const rows = holdingRows(ctx);
    return `${head}
      <p class="rp-label">${esc(ctx.nick)}님의 자산</p>
      <p class="rp-total num"${live ? ' data-live-total' : ''}>${won(total)}</p>
      <p class="rp-gain"><span class="rp-k">처음보다</span><span class="${sign(r)} num"${live ? ' data-live-gain' : ''}>${esc(gainText(total))}</span></p>
      <dl class="rp-split">
        <div><dt>주식</dt><dd class="num"${live ? ' data-live-stocks' : ''}>${won(total - pf.cash)}</dd></div>
        <div><dt>현금</dt><dd class="num">${won(pf.cash)}</dd></div>
      </dl>
      <h3 class="rp-sub">가진 종목<span class="num">${rows.length}</span></h3>
      ${rows.length ? `<ul class="list">${rows.map(({ s, pos, val, r: hr }) => `<li><a class="row" href="${esc(V.stockHref(ctx, s))}">
        ${V.pic(s.cat)}
        <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(qtyFmt(pos.qty))}주 · 평단 ${won(pos.cost / pos.qty)}</span></span>
        <span class="row-end"><span class="row-price num"${live ? ` data-pv="${esc(s.id)}"` : ''}>${won(val)}</span><span class="row-chg"${live ? ` data-hr="${esc(s.id)}"` : ''}>${V.changeText(hr, 2)}</span></span>
      </a></li>`).join('')}</ul>` : '<p class="empty">아직 가진 종목이 없어요. 종목 화면에서 사기를 눌러 보세요.</p>'}
      <a class="btn block soft rp-more" href="${esc(link.me())}">내 자산 화면 열기</a>
      <p class="rp-note">${live ? `${V.livePill(liveView())}<span>참가자 거래로 움직이는 값으로 계산해요.</span>` : `${esc(weekDate(M.weeks[ctx.w]))} 주 시세로 계산해요.`}</p>`;
  }

  // 오른쪽 막대는 담을 것이 생긴 뒤부터: 시작했거나, 관심에 담았거나, 종목을 연 적이 있으면. 처음 온 사람의 PC 첫 화면에 빈 칸을 세워 두지 않습니다.
  // 페이지를 열 때의 자리는 페이지 머리의 짧은 스크립트(tools/build_site.mjs PANEL_BOOT)가 정합니다. 종목을 연 것만으로는 그 화면이 옆으로 밀리지 않게 다음 화면부터.
  let railOn = docEl.classList.contains('has-rail');
  // 열림 상태를 문서 맨 위(html)의 표시와 버튼에 반영
  function panelState() {
    railOn = railOn || !!S || watchIds().length > 0;
    const on = railOn && panelOpen && pcMin.matches;
    docEl.classList.toggle('has-rail', railOn);
    docEl.classList.toggle('rp-open', on);
    docEl.classList.toggle('rp-push', on && pcWide.matches);
    railBtns.forEach((b) => {
      b.setAttribute('aria-expanded', String(on && b.dataset.tab === panelTab));
      b.tabIndex = b.dataset.tab === panelTab ? 0 : -1;
    });
    panelEl.setAttribute('aria-label', tabTitle());
    panelEl.hidden = !on;
    return on;
  }

  function renderPanel() {
    const on = panelState();
    const ctx = S ? liveCtx() : null;
    const r = ctx ? (ctx.value ? ctx.value() : V.pfValue(ctx.pf, ctx.w)) / CFG.startCash - 1 : null;
    rail.querySelector('[data-slot="rail-ret"]').innerHTML = r == null ? ''
      : `<span class="${sign(r)} num"${ctx.value ? ' data-live-ret' : ''}>${esc(pct(r, 2))}</span>`;
    // 다시 그려도 키보드로 머물던 곳을 잃지 않게
    const f = panelEl.contains(document.activeElement) ? document.activeElement : null;
    const key = f && (f.getAttribute('href') || f.dataset.action);
    panelEl.innerHTML = on ? panelHtml(ctx, panelTab) : '';
    if (!f) return;
    const back = on && ([...panelEl.querySelectorAll('a[href], button')].find((el) => (el.getAttribute('href') || el.dataset.action) === key) || panelEl.querySelector('.rp-close'));
    (back || tabBtn()).focus({ preventScroll: true });
  }

  // 칸을 열고 닫아 내용 폭이 바뀌면 차트를 그 폭에 맞춰 다시 그립니다 (창 크기를 바꿀 때와 같은 규칙)
  function refitChart() {
    const svg = app.querySelector('svg.chart');
    if (!svg || sheetRoot.querySelector('.sheet')) return;
    const drawn = svg.viewBox.baseVal.width, now = svg.getBoundingClientRect().width;
    if (now && Math.abs(now - drawn) / drawn > 0.06) { const y = window.scrollY; render(); window.scrollTo(0, y); }
  }

  function togglePanel(open, tab) {
    if (tabOk(tab) && tab !== panelTab) {
      panelTab = tab;
      try { localStorage.setItem(PANEL_TAB_KEY, tab); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
    }
    panelOpen = typeof open === 'boolean' ? open : !panelOpen;
    if (pcWide.matches) try { localStorage.setItem(PANEL_KEY, panelOpen ? 'open' : 'closed'); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
    renderPanel();
    refitChart();
  }
  pcWide.addEventListener('change', () => { panelOpen = pcWide.matches && panelPref() !== 'closed'; renderPanel(); });
  pcMin.addEventListener('change', renderPanel);
  panelState();

  // / 키: 어디서든 종목 검색 (글을 쓰는 칸 안이거나 다른 창이 열려 있으면 그대로 / 글자)
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== '/' || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.defaultPrevented) return;
    const t = ev.target;
    if (t instanceof Element && (t.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]'))) return;
    if (sheetRoot.querySelector('.sheet')) return;
    ev.preventDefault();
    openSearch(document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null);
  });

  // 겹쳐 연 칸: Esc, 내용 쪽 누르기, 칸 안의 링크로 다른 화면 가기로 닫힘 (누른 것은 그대로 동작)
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape' || !panelOpen || !overlayMode() || sheetRoot.querySelector('.sheet')) return;
    const inside = panelEl.contains(document.activeElement);
    togglePanel(false);
    if (inside) tabBtn().focus();
  });
  document.addEventListener('pointerdown', (ev) => {
    if (panelOpen && overlayMode() && ev.target instanceof Node && app.contains(ev.target)) togglePanel(false);
  });
  panelEl.addEventListener('click', (ev) => {
    const a = ev.target.closest('a[href]');
    if (a && !a.dataset.action && overlayMode()) togglePanel(false);
  });

  /* ---------- 다른 기기로 기록 옮기기 (서버 없이, 주소의 # 뒤에 담아서) ---------- */
  // # 뒤는 서버로 보내지지 않습니다. 압축(deflate) 후 base64url. 맨 앞 글자: 1 = 압축, 0 = 압축 없음.

  const b64url = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const fromB64url = (str) => {
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  async function packState(st) {
    const bytes = new TextEncoder().encode(JSON.stringify(st));
    if (window.CompressionStream) {
      const z = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
      return '1' + b64url(new Uint8Array(await new Response(z).arrayBuffer()));
    }
    return '0' + b64url(bytes);
  }
  async function unpackState(str) {
    const bytes = fromB64url(str.slice(1));
    if (str[0] === '1') {
      const z = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return JSON.parse(await new Response(z).text());
    }
    if (str[0] === '0') return JSON.parse(new TextDecoder().decode(bytes));
    throw new Error('형식');
  }

  // 링크로 들어온 값은 믿지 않고 모양을 확인합니다. 지금 데이터에 없는 종목이 있으면 받지 않습니다.
  function checkState(o) {
    const n = (x) => typeof x === 'number' && isFinite(x) && x >= 0;
    const okTx = (t) => t && typeof t.id === 'string' && (t.side === 'buy' || t.side === 'sell') && n(t.amount) && n(t.price) && n(t.qty);
    const okItem = (it) => Array.isArray(it) && it.length >= 4 && M.stockById.has(it[0]) && n(it[1]) && n(it[2]) && n(it[3]);
    const okDiv = (d) => d && M.weeks.includes(d.week) && n(d.amount) && Array.isArray(d.items) && d.items.length > 0 && d.items.every(okItem);
    const okPf = (pf) => pf && n(pf.cash) && pf.pos && typeof pf.pos === 'object' && Array.isArray(pf.tx) && M.weeks.includes(pf.startWeek)
      && Object.entries(pf.pos).every(([id, q]) => M.stockById.has(id) && q && n(q.qty) && n(q.cost))
      && pf.tx.every(okTx)
      && (pf.divWeek == null || M.weeks.includes(pf.divWeek)) && (pf.div == null || (Array.isArray(pf.div) && pf.div.every(okDiv)));
    if (!o || o.v !== 1 || typeof o.nick !== 'string' || !okPf(o.live)) throw new Error('모양');
    return {
      v: 1,
      nick: o.nick.trim().slice(0, 12) || '투자자',
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
      live: o.live,
      seenWeek: M.weeks.includes(o.seenWeek) ? o.seenWeek : M.weeks[LAST],
    };
  }

  function homeUrl() {
    const base = new URL(PAGE.root || './', location.href);
    if (FILE_MODE) base.pathname += 'index.html';
    base.search = '';
    base.hash = '';
    return base.href;
  }
  async function moveUrl() {
    return homeUrl() + '#move=' + (await packState(S));
  }

  let qrLib = null;
  function loadQr() {
    if (window.qrcode) return Promise.resolve(window.qrcode);
    if (!qrLib) {
      qrLib = new Promise((ok, fail) => {
        const sc = document.createElement('script');
        sc.src = (PAGE.root || './') + 'js/vendor/qrcode.js';
        sc.onload = () => ok(window.qrcode);
        sc.onerror = () => { qrLib = null; fail(new Error('QR')); };
        document.head.appendChild(sc);
      });
    }
    return qrLib;
  }

  async function openMoveOut(opener) {
    let url;
    try { url = await moveUrl(); } catch (e) { toast('기록을 링크로 만들지 못했어요. 다시 해 주세요.'); return; }
    const withQr = url.length <= 2000 && !FILE_MODE; // 너무 길면 휴대폰 카메라가 읽기 어려움
    openSheet(`<h2 id="sheet-title">다른 기기로 기록 옮기기</h2>
      <p class="sheet-sub">지금 기록(${esc(S.nick)}님, ${won(V.pfValue(S.live, LAST))}, 거래 ${S.live.tx.length}건)을 그대로 옮겨요.</p>
      ${withQr ? '<figure class="qr-box"><div id="qr" role="img" aria-label="기록 옮기기 QR 코드"></div><figcaption>휴대폰 카메라로 찍으면 바로 열려요.</figcaption></figure>' : ''}
      <div class="move-actions">
        <button class="btn soft" type="button" data-action="move-copy">링크 복사</button>
        ${navigator.share ? '<button class="btn" type="button" data-action="move-share">보내기</button>' : ''}
      </div>
      <ul class="plain small move-notes">
        <li>링크를 연 기기의 기록이 이 기록으로 바뀌어요.</li>
        <li>옮긴 다음에는 두 기기의 기록이 따로 움직여요. 다시 맞추려면 한 번 더 옮기세요.</li>
        <li>링크에는 닉네임과 거래 기록이 들어 있어요. 다른 사람에게 보내면 그 사람도 이 기록을 복사할 수 있어요.</li>
      </ul>`, async (sheet) => {
      sheet.dataset.url = url;
      sheet.querySelector('.move-actions .btn').focus();
      if (!withQr) return;
      const box = sheet.querySelector('#qr');
      try {
        const qr = (await loadQr())(0, 'L');
        qr.addData(url);
        qr.make();
        box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      } catch (e) {
        box.closest('.qr-box').remove();
      }
    }, opener);
  }

  async function copyMoveLink() {
    const sheet = sheetRoot.querySelector('.sheet');
    const url = sheet && sheet.dataset.url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast('링크를 복사했어요. 다른 기기의 브라우저에서 열어 주세요.');
    } catch (e) {
      window.prompt('아래 링크를 복사해 다른 기기에서 여세요.', url);
    }
  }
  async function shareMoveLink() {
    const sheet = sheetRoot.querySelector('.sheet');
    const url = sheet && sheet.dataset.url;
    if (!url) return;
    try { await navigator.share({ title: 'AI 브랜드 증시 기록 옮기기', url }); } catch (e) { /* 닫으면 그대로 */ }
  }

  // #move= 로 열렸을 때: 주소창에서 기록을 바로 지우고, 가져올지 물어봅니다.
  let pendingMove = null;
  async function handleMove() {
    const raw = location.hash.slice('#move='.length);
    history.replaceState(null, '', location.pathname + location.search);
    lastHash = location.hash;
    let st;
    try {
      if (!raw || raw.length > 20000) throw new Error('길이');
      st = checkState(await unpackState(raw));
    } catch (e) {
      render();
      toast('기록 링크가 잘못됐거나 일부가 잘렸어요. 처음 기기에서 링크를 다시 복사해 주세요.');
      return;
    }
    render();
    pendingMove = st;
    openSheet(`<h2 id="sheet-title">이 기록을 가져올까요?</h2>
      <p class="sheet-sub">다른 기기에서 옮겨 온 기록이에요.</p>
      <ul class="info-rows">
        <li><span>닉네임</span><strong>${esc(st.nick)}</strong></li>
        <li><span>자산</span><strong class="num">${won(V.pfValue(st.live, LAST))}</strong></li>
        <li><span>거래</span><strong class="num">${st.live.tx.length}건</strong></li>
        <li><span>시작한 주</span><strong>${esc(weekDate(st.live.startWeek))}</strong></li>
      </ul>
      ${S ? `<p class="move-warn">이 기기에 있는 ${esc(S.nick)}님의 기록(${won(V.pfValue(S.live, LAST))})은 지워지고 가져온 기록으로 바뀌어요.</p>` : ''}
      <div class="move-actions">
        <button class="btn soft" type="button" data-action="close-sheet">가져오지 않기</button>
        <button class="btn" type="button" data-action="move-in">가져오기</button>
      </div>`, (sheet) => sheet.querySelector('.move-actions .btn').focus(), null, () => { pendingMove = null; });
  }
  function acceptMove() {
    if (!pendingMove) return;
    S = pendingMove;
    pendingMove = null;
    save();
    payLocalDividends();
    if (SERVER) syncFromServer(); // 서버가 있는 사이트면 가져온 기록을 서버에 새로 저장
    closeSheet();
    const nick = S.nick;
    if (!PAGE.kind || PAGE.kind === 'home') location.hash = '#/me';
    else render();
    toast(`${nick}님의 기록을 가져왔어요`);
  }

  /* ---------- 동작 ---------- */

  /* ---------- 처음 시작: 사용법 몇 장(시세가 왜·어떻게 바뀌는지) → 닉네임 ---------- */

  // 처음 온 사람에게 시작 창을 저절로 띄우지 않습니다. 첫 화면에서 설명을 읽지 않고 바로 종목을 보고 [사기]를 누를 수 있게.
  // 닉네임은 미리 채워 두어 한 번 누르면 시작합니다(바꿔도 됨).
  const suggestNick = () => '개미' + String(1000 + Math.floor(Math.random() * 9000));

  // then: 시작한 뒤 할 일. 'buy:<종목 id>'면 보던 종목의 사기 창을 바로 엽니다(서버가 없는 사이트에서는 시작 창도 없이).
  // mode: 'quick'(기본) 닉네임 장부터 엽니다. 시세 설명은 그 장의 '시세가 어떻게 움직이는지 먼저 보기'로 봅니다.
  //       'tour' 설명 첫 장부터(첫 화면 '이렇게 해요'의 그림 보기), 'review' 이미 시작한 사람이 설명만 다시 봄(닉네임 장 없음)
  function openStart(opener, then, mode = 'quick') {
    const review = mode === 'review';
    if (S && !review) { if (!PAGE.kind || PAGE.kind === 'home') location.hash = '#/'; return; }
    const buyS = then && then.startsWith('buy:') ? M.stockById.get(then.slice(4)) : null;
    if (buyS && !SERVER && !V.tradeStopped()) { openTrade(firstCtx(), buyS.id, 'buy', opener); return; }
    const cta = buyS ? (buyS.name.length <= 12 ? `1,000만 원 받고 ${buyS.name} 사 보기` : '1,000만 원 받고 바로 사기') : '1,000만 원 받고 시작하기';
    openSheet(V.tour({ live: !!(LS && LS.active()), review, nick: review ? '' : suggestNick() }), (sheet) => {
      sheet.classList.add('tour-sheet');
      const steps = [...sheet.querySelectorAll('.tour-step')];
      const dots = [...sheet.querySelectorAll('.tour-dots li')];
      const prev = sheet.querySelector('[data-tour="back"]');
      const nextBtn = sheet.querySelector('[data-tour="next"]');
      const skip = sheet.querySelector('[data-tour="skip"]');
      const why = sheet.querySelector('[data-tour="first"]'); // 닉네임 장에서 설명 첫 장으로 (다시 보기에는 없음)
      const form = sheet.querySelector('form[data-form="start"]'); // 다시 보기에는 없음
      const motion = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      let at = 0;
      let seenFirst = mode !== 'quick'; // 설명 첫 장을 봤으면 닉네임 장의 '먼저 보기'를 감춤
      const show = (n, anim = true) => {
        if (n < 0 || n >= steps.length || n === at) return;
        if (n === 0) seenFirst = true;
        const dir = n > at ? 'tour-in' : 'tour-back';
        steps[at].hidden = true;
        steps[at].querySelector('h2').removeAttribute('id');
        at = n;
        const cur = steps[at];
        const h = cur.querySelector('h2');
        h.id = 'sheet-title';
        cur.hidden = false;
        if (motion && anim) { cur.classList.remove('tour-in', 'tour-back'); void cur.offsetWidth; cur.classList.add(dir); }
        dots.forEach((d, i) => d.classList.toggle('on', i === at));
        prev.hidden = at === 0;
        // 마지막 장(닉네임)에서는 같은 자리의 버튼이 시작하기가 됩니다. 버튼이 움직이지 않게.
        const last = at === steps.length - 1;
        if (form) {
          nextBtn.type = last ? 'submit' : 'button';
          if (last) nextBtn.setAttribute('form', form.id); else nextBtn.removeAttribute('form');
          nextBtn.textContent = last ? cta : '다음';
        } else nextBtn.textContent = last ? '다 봤어요' : '다음';
        // 닉네임 장: 설명을 아직 안 봤으면 건너뛰기 자리에 '먼저 보기'를, 봤으면 자리만 남겨 위 버튼이 움직이지 않게
        const offerWhy = !!(why && last && !seenFirst);
        if (why) why.hidden = !offerWhy;
        skip.hidden = offerWhy;
        skip.style.visibility = last ? 'hidden' : '';
        cur.scrollTop = 0;
        // 바로 연 닉네임 장은 닉네임이 채워져 있으니 시작 버튼에 초점 (휴대폰에서 자판이 저절로 올라오지 않게)
        if (last && form) setTimeout(() => (anim ? form.nick : nextBtn).focus({ preventScroll: true }), 60);
        else h.focus({ preventScroll: true });
      };
      sheet.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-tour]');
        if (!b) return;
        // 마지막 장이 아니면 이 누름이 폼 제출로 이어지지 않게 막습니다(누르는 사이에 버튼이 '시작하기'로 바뀌므로).
        if (b.dataset.tour === 'next') {
          if (at < steps.length - 1) { ev.preventDefault(); show(at + 1); } else if (!form) closeSheet();
        } else if (b.dataset.tour === 'back') show(at - 1);
        else if (b.dataset.tour === 'first') show(0);
        else if (b.dataset.tour === 'skip') { if (form) show(steps.length - 1); else closeSheet(); }
      });
      // 휴대폰: 옆으로 밀어 넘기기
      let x0 = null, y0 = null;
      sheet.addEventListener('touchstart', (ev) => { const t = ev.touches[0]; x0 = t.clientX; y0 = t.clientY; }, { passive: true });
      sheet.addEventListener('touchend', (ev) => {
        if (x0 == null || ev.target.closest('input, textarea')) { x0 = null; return; }
        const t = ev.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0;
        x0 = null;
        if (Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.5) show(at + (dx < 0 ? 1 : -1));
      }, { passive: true });
      if (form) form.addEventListener('submit', (ev) => { ev.preventDefault(); startGame(form, then, nextBtn); });
      if (mode === 'quick' && form && steps.length > 1) show(steps.length - 1, false);
      else setTimeout(() => steps[0].querySelector('h2').focus({ preventScroll: true }), 50);
    }, opener);
  }

  // 닉네임 바꾸기: 바로 사서 시작한 사람은 닉네임이 '개미1234'처럼 정해져 있습니다
  function openRename(opener) {
    openSheet(`<h2 id="sheet-title">닉네임 바꾸기</h2>
      <form data-form="rename" novalidate>
        <div class="field"><label for="nick">닉네임</label><input id="nick" name="nick" maxlength="12" autocomplete="nickname" enterkeyhint="done" value="${esc(S.nick)}" aria-describedby="rename-err"></div>
        <p class="form-error" id="rename-err" role="alert"></p>
        <button class="btn block" type="submit">바꾸기</button>
      </form>`, (sheet) => {
      const f = sheet.querySelector('form');
      f.addEventListener('submit', (ev) => {
        ev.preventDefault();
        const nick = f.nick.value.trim();
        if (!nick) { sheet.querySelector('.form-error').textContent = '닉네임을 넣어 주세요.'; f.nick.focus(); return; }
        S.nick = nick;
        save();
        closeSheet();
        render();
        if (!storageBroken) toast(`${nick}님으로 바꿨어요`);
      });
      setTimeout(() => f.nick.select(), 50);
    }, opener);
  }

  // 종목 화면에서 바로 사기(#buy): 바로 사기 창 (휴장이면 예약 창, 서버가 있는 사이트에 처음 왔으면 닉네임 한 칸 뒤).
  // 지금 살 수 없으면(휴장, 순위권 밖, 측정이 없는 업종) 화면의 주문 안내를 알려 줍니다.
  function openBuy() {
    if (S) {
      const btn = app.querySelector('[data-action="trade"][data-side="buy"]:not([disabled])');
      if (btn) { btn.click(); return; }
      const note = app.querySelector('.cta-note');
      if (note && note.textContent.trim()) toast(note.textContent.trim());
      return;
    }
    const st = app.querySelector('[data-action="start"][data-then]');
    if (st) openStart(st, st.dataset.then);
    else { const note = app.querySelector('.cta-note'); if (note && note.textContent.trim()) toast(note.textContent.trim()); }
  }

  async function startGame(f, then, btn) {
    const err = f.querySelector('.form-error');
    if (!f.nick.value.trim()) { err.textContent = '닉네임을 넣어 주세요.'; f.nick.focus(); return; }
    err.textContent = '';
    const nick = f.nick.value.trim().slice(0, 12);
    const fresh = newGame(nick, E.newPortfolio(CFG, M.weeks[LAST]));
    if (SERVER) {
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        startKey = startKey || newKey();
        const r = await api('players', 'POST', { nick, createKey: startKey });
        startKey = null;
        S = Object.assign(fresh, { server: { token: r.token } }); // 서버에 만든 뒤에만 이 기기에 둠
        applyMe(r.me);
      } catch (e) {
        btn.disabled = false;
        err.textContent = e.message;
        return;
      }
    } else {
      S = fresh;
      save();
    }
    closeSheet();
    const next = nextPath();
    // 저장이 막혔으면 페이지를 옮기지 않습니다 (옮기면 방금 시작한 기록이 사라짐)
    if (next && !storageBroken) { location.href = (PAGE.root || './') + next + (FILE_MODE ? 'index.html' : ''); return; }
    render();
    // 종목 화면에서 "가상 돈으로 ○○ 사기"를 눌렀으면 바로 사기 창으로
    const buyId = then && then.startsWith('buy:') ? then.slice(4) : null;
    const buyBtn = buyId && PAGE.kind === 'stock' ? app.querySelector('[data-action="trade"][data-side="buy"]:not([disabled])') : null;
    if (buyBtn && !storageBroken) { buyBtn.click(); return; }
    toast(storageBroken ? STORAGE_MSG : `${nick}님, 1,000만 원을 받았어요`);
    if ((!PAGE.kind || PAGE.kind === 'home') && !route().length) window.scrollTo(0, 0);
  }

  document.addEventListener('click', (ev) => {
    const ib = ev.target.closest('.info');
    if (ib) { ev.preventDefault(); if (tipFor === ib && tipMode === 'click') hideTip(); else showTip(ib, 'click'); return; }
    if (tipFor) hideTip();
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (PR && PR.action(a, el)) return; // 연습 버튼 (시작, 다음 주 결과 보기, 공유 …)
    if (a === 'movers') {
      moversTab = el.dataset.tab;
      document.getElementById('movers').innerHTML = V.moversList(pageCtx(), moversTab);
      app.querySelectorAll('[data-action="movers"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === moversTab)));
    } else if (a === 'live-movers') {
      liveTab = el.dataset.tab;
      const slot = app.querySelector('[data-slot="live-movers-list"]');
      if (slot) slot.innerHTML = V.liveMoversList(pageCtx(), liveTab);
      app.querySelectorAll('[data-action="live-movers"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === liveTab)));
    } else if (a === 'chart-tab') {
      if (!chartTabOk(el.dataset.tab)) return;
      chartTab = el.dataset.tab;
      try { localStorage.setItem(CHART_KEY, chartTab); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
      const y = window.scrollY;
      render();
      window.scrollTo(0, y);
      const b = app.querySelector(`[data-action="chart-tab"][data-tab="${chartTab}"]`);
      if (b) b.focus({ preventScroll: true });
    } else if (comm && comm.action(a, el, app, route())) {
      // 커뮤니티 버튼 (글쓰기, 주제 거르기, 메뉴)
    } else if (a === 'rpanel') {
      const tab = tabOk(el.dataset.tab) ? el.dataset.tab : 'asset';
      togglePanel(!(panelOpen && tab === panelTab), tab); // 열린 버튼을 다시 누르면 닫고, 다른 버튼이면 그 내용으로
    } else if (a === 'rpanel-close') {
      togglePanel(false);
      tabBtn().focus();
    } else if (a === 'watch') {
      const id = el.dataset.id;
      if (!M.stockById.has(id)) return;
      const on = toggleWatch(id);
      document.querySelectorAll('[data-action="watch"]').forEach((b) => { if (b.dataset.id === id) b.setAttribute('aria-pressed', String(on)); });
      toast(on ? '관심 종목에 담았어요.' : '관심 종목에서 뺐어요.');
      renderPanel();
    } else if (a === 'recent-clear') {
      writeIds(RECENT_KEY, []); // 검색 창 안이면 openSearch가 결과 칸도 고침
      renderPanel();
    } else if (a === 'trade') {
      if (inPractice()) { openTrade(PR.ctx(), el.dataset.id, el.dataset.side, el); return; }
      if (!S) return;
      if (el.dataset.kind === 'next') openOrder(liveCtx(), el.dataset.id, el.dataset.side, 'next', el);
      else openTrade(liveCtx(), el.dataset.id, el.dataset.side, el);
    } else if (a === 'order-cancel') cancelOrder(el.dataset.oid, el);
    else if (a === 'quick-buy') quickBuy(el);
    else if (a === 'pick') pickAnswer(el);
    else if (a === 'vix-pick') pickVix(el);
    else if (a === 'pd-try') { ev.preventDefault(); openPredictTry(el); } // 메뉴에서는 링크(?daily=1)
    else if (a === 'pd-cal') addCalendar(el);
    else if (a === 'pd-share') sharePredict();
    else if (a === 'sp-share') shareSpread();
    else if (a === 'close-sheet') closeSheet();
    else if (a === 'search') openSearch(el);
    else if (a === 'start') { ev.preventDefault(); openStart(el, el.dataset.then); }
    else if (a === 'tour') openStart(el, null, S ? 'review' : 'tour');
    else if (a === 'rename') { if (S) openRename(el); }
    else if (a === 'move-out') { if (S) openMoveOut(el); }
    else if (a === 'pair-out') { if (serverPlay()) openPairOut(el); }
    else if (a === 'pair-in') openPairIn(el);
    else if (a === 'pair-claim') claimPair(el);
    else if (a === 'pair-copy') copyMoveLink();
    else if (a === 'rank-retry') loadRank();
    else if (a === 'forget-others') {
      if (window.confirm('이 기기만 남기고 다른 기기의 연결을 모두 끊을까요? 끊긴 기기는 새 코드로 다시 연결해야 해요.')) {
        api('devices/forget-others', 'POST').then((r) => { toast(`다른 기기 ${r.removed}대의 연결을 끊었어요.`); loadDevices(); }, (e) => toast(e.message));
      }
    }
    else if (a === 'move-copy') copyMoveLink();
    else if (a === 'move-share') shareMoveLink();
    else if (a === 'move-in') acceptMove();
    else if (a === 'toggle-table') {
      const t = document.getElementById('tbl');
      t.hidden = !t.hidden;
      el.setAttribute('aria-expanded', String(!t.hidden));
      el.textContent = t.hidden ? '표로 보기' : '표 닫기';
    }
    else if (a === 'share-live') {
      const pf = S.live;
      const s0 = weekIndex(pf.startWeek);
      const v = pfValue(pf, LAST);
      const r = v / CFG.startCash - 1;
      const idx = indexReturn(s0, LAST);
      const weeks = LAST - s0;
      const gap = r - idx;
      const picks = holdingRows(liveCtx());
      if (weeks === 0 && picks.length) {
        // 첫 주: 아직 결과가 없어 수익률은 수수료만큼 빠진 값이라, 고른 종목과 결과 나오는 날을 보냅니다.
        const names = picks.slice(0, 3).map((h) => h.s.name).join(', ') + (picks.length > 3 ? ' 등' : '');
        // 결과가 나오는 날: 다음 일요일 측정 다음 날(월요일). 결과가 늦고 있으면 날짜 대신 고른 종목 수
        const next = new Date(M.weeks[LAST] + 'T00:00:00Z');
        next.setUTCDate(next.getUTCDate() + 8);
        const stale = V.isStale();
        shareWithCard({
          kicker: stale ? `${S.nick}님의 이번 주 픽` : `${S.nick}님의 첫 결과가 나오는 날`,
          big: 0, bigText: stale ? `${picks.length}종목` : weekDate(next.toISOString().slice(0, 10)), bigColor: 'ink',
          money: stale ? V.nextResultText() : '그날 아침, 내가 고른 브랜드를 AI가 더 자주 말했는지 나와요.',
          title: 'AI가 더 자주 말할 브랜드를 골랐어요',
          bars: [],
          holdTitle: `고른 종목 ${picks.length}개`,
          holdings: picks.slice(0, 3).map((h) => ({ name: h.s.name, sub: M.catByKey.get(h.s.cat).name, value: 0, text: h.s.ranks[LAST] != null ? `GenRank ${h.s.ranks[LAST]}위` : '' })),
          date: `${weekDate(M.weeks[LAST])} 측정 기준`, url: shareUrl(), sample: IS_SAMPLE,
        }, `AI 브랜드 증시에서 이번 주 ${names} 종목을 골랐어요. ${V.nextResultText()} AI의 답이 시세가 되는 브랜드 증시예요.`, el);
        return;
      }
      shareWithCard({
        kicker: `${S.nick}님의 ${weeks > 0 ? `${weeks}주 ` : ''}수익률`,
        big: r, bigText: pct(r, 2),
        money: `${won(CFG.startCash)} → ${won(v)}`,
        title: Math.abs(gap) < 0.00005 ? 'AI 지수와 같아요' : `AI 지수보다 ${(Math.abs(gap) * 100).toFixed(2)}%p ${gap > 0 ? '앞서요' : '뒤져요'}`,
        bars: [['나', r, pct(r, 2)], ['AI 지수', idx, pct(idx, 2)]],
        holdings: holdingRows(liveCtx()).slice(0, 3).map((h) => ({ name: h.s.name, sub: M.catByKey.get(h.s.cat).name, value: h.r, text: pct(h.r, 2) })),
        date: `${weekDate(M.weeks[LAST])} 측정 기준`, url: shareUrl(), sample: IS_SAMPLE,
      }, `AI 브랜드 증시${weeks > 0 ? ` ${weeks}주 동안` : ''} 내 수익률 ${pct(r, 2)}, 같은 기간 AI 지수 ${pct(idx, 2)}. AI의 답이 시세가 되는 브랜드 증시예요.`, el);
    } else if (a === 'reset-live') {
      if (window.confirm('처음부터 다시 할까요? 가진 종목과 거래 내역이 지워지고 1,000만 원으로 다시 시작해요.')) {
        const done = () => { toast('1,000만 원으로 다시 시작해요'); render(); };
        if (serverPlay()) {
          api('reset', 'POST').then((r) => { applyMe(r.me); done(); }, (e) => toast(e.message));
        } else if (SERVER) {
          // 서버로 옮기지 못했던 기기: 새로 시작하면서 서버에 저장
          startKey = startKey || newKey();
          api('players', 'POST', { nick: S.nick, createKey: startKey }).then((r) => { startKey = null; S.server = { token: r.token }; applyMe(r.me); done(); }, (e) => toast(e.message));
        } else {
          S.live = E.newPortfolio(CFG, M.weeks[LAST]);
          save();
          done();
        }
      }
    }
  });

  // 순위표에 닉네임 보이기
  app.addEventListener('change', async (ev) => {
    const t = ev.target.closest('input[data-toggle="public"]');
    if (!t || !serverPlay()) return;
    t.disabled = true;
    try {
      const r = await api('me', 'PATCH', { public: t.checked });
      applyMe(r.me);
      toast(t.checked ? '순위표에 닉네임이 보여요.' : '순위표에서 닉네임을 숨겼어요.');
      if (route()[0] === 'rank') loadRank();
    } catch (e) {
      t.checked = !t.checked;
      toast(e.message);
    } finally {
      t.disabled = false;
    }
  });

  // 댓글 쓰기
  app.addEventListener('submit', (ev) => {
    const f = ev.target.closest('form[data-form="comment"]');
    if (!f || !comm) return;
    ev.preventDefault();
    comm.submitComment(f);
  });

  // 서버판: 새 측정 결과를 기다리는 동안 1분마다(그리고 화면으로 돌아올 때) 새 결과가 왔는지 서버에 묻고, 왔으면 페이지를 새로 엽니다.
  // 페이지의 시세는 열 때 받은 것이라 새로 열어야 새 주 시세로 거래가 열려요. 같은 주로 두 번은 새로 열지 않습니다(되풀이 방지).
  async function checkNewWeek() {
    if (!SERVER || document.visibilityState !== 'visible' || V.isClosed() || !V.isStale() || sheetRoot.querySelector('.sheet')) return;
    let h = null;
    try { const r = await fetch(API + 'health', { cache: 'no-store' }); if (r.ok) h = await r.json(); } catch (e) { return; }
    if (!h || typeof h.week !== 'string' || !(h.week > M.weeks[LAST])) return;
    let tried = null;
    try { tried = sessionStorage.getItem('abm.newWeek'); sessionStorage.setItem('abm.newWeek', h.week); } catch (e) { /* 저장소를 못 쓰는 브라우저 */ }
    if (tried === h.week) return;
    location.reload();
  }
  if (SERVER) setInterval(checkNewWeek, 60000);

  // 걸어 둔 주문: 서버가 체결하면 15초 안에, 다른 기기에서 사고판 것은 1분 안에 이 화면에 맞춥니다(화면이 보일 때만).
  // 서버가 없는 판에서는 이 기기가 5초마다 체결될 수 있는 주문을 봅니다.
  setInterval(() => {
    if (!S || document.visibilityState !== 'visible') return;
    if (orderWhere() === 'local') { runLocalOrders(); return; }
    if (!serverPlay()) return;
    if (performance.now() - lastSync >= ((S.live.orders || []).length ? 15000 : 60000)) syncFromServer();
  }, 5000);

  // 다른 기기에서 사고판 것이 있으면 이 화면으로 돌아올 때 맞춥니다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && performance.now() - lastSync > 15000) syncFromServer();
    if (document.visibilityState === 'visible') checkNewWeek();
  });

  // 같은 브라우저의 다른 탭에서 기록이 바뀌었거나(시작, 사고팔기, 연결 끊기), 뒤로 가기로 예전 페이지가 그대로 돌아왔을 때:
  // 이 탭의 사본을 저장된 기록으로 맞춥니다. 옛 사본으로 사고팔면 그사이 다른 탭에서 산 것을 덮어쓰니까요.
  function reloadIfChanged() {
    if (storageBroken) return; // 저장이 막혔으면 이 탭의 사본이 유일한 기록
    let raw;
    try { raw = localStorage.getItem(STORE_KEY); } catch (e) { return; }
    if (raw === (S ? JSON.stringify(S) : null)) return;
    const had = !!S;
    S = load();
    // 옛 기록으로 계산해 둔 사기·팔기 창, 그리고 시작했거나 기록이 지워졌는데 열려 있는 창은 닫습니다
    if (sheetRoot.querySelector('form[data-form="trade"], form[data-form="order"]') || (had !== !!S && sheetRoot.querySelector('.sheet'))) {
      closeSheet();
      toast('다른 창에서 기록이 바뀌어 이 화면도 새로 맞췄어요.');
    }
    render();
  }
  window.addEventListener('storage', (ev) => {
    if (ev.key === STORE_KEY || ev.key === null) reloadIfChanged();
    // 다른 창에서 연습을 바꿈: 이 창이 연습 화면이면 맞춰 다시 그림 (열린 사기 창은 옛 기록으로 계산했으니 닫음)
    if (PR && (ev.key === PR.KEY || ev.key === null)) {
      PR.reload();
      if (route()[0] === 'practice' && (!PAGE.kind || PAGE.kind === 'home')) {
        if (sheetRoot.querySelector('form[data-form="trade"]')) closeSheet();
        render();
      }
    }
    if (ev.key === WATCH_KEY || ev.key === RECENT_KEY || ev.key === null) renderPanel(); // 다른 창에서 담거나 지움
  });
  window.addEventListener('pageshow', (ev) => { if (ev.persisted) reloadIfChanged(); });

  // 페이지를 켜 둔 채 휴장(일요일)이 시작되거나 끝나면 사기·팔기 버튼을 다시 그립니다.
  // 열려 있던 사기·팔기 창은 닫고, 휴장이 시작됐으면 이유를 알려 줍니다.
  // 다음 주 AI의 답 맞히기도 고르는 주가 바뀌면(일요일 0시, 한 주 넘게 결과가 늦을 때) 다시 그립니다.
  let wasStopped = V.tradeStopped();
  let wasTarget = PD ? V.pdTarget() : null;
  setInterval(() => {
    const stopped = V.tradeStopped();
    const tgt = PD ? V.pdTarget() : null;
    if (stopped === wasStopped && tgt === wasTarget) return;
    const tradeChanged = stopped !== wasStopped;
    wasStopped = stopped;
    wasTarget = tgt;
    if (!tradeChanged) { render(); return; }
    if (sheetRoot.querySelector('form[data-form="trade"]')) {
      closeSheet();
      if (stopped) toast(V.isClosed() ? V.CLOSED_REASON : V.STALE_REASON);
    }
    render();
  }, 20000);

  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#move=')) { closeSheet(); handleMove(); return; }
    if (location.hash.startsWith('#pair=')) { closeSheet(); handlePairHash(); return; }
    if (PAGE.kind && PAGE.kind !== 'home') return;
    closeSheet();
    if (hashSpot()) { lastHash = location.hash; return; } // 다시 그리지 않고, 브라우저가 그 칸으로 내려가게 둠
    render();
  });

  // 창 크기가 바뀌어 차트 칸 폭이 꽤 달라지면 차트를 다시 그립니다 (열린 창이 없을 때만).
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(refitChart, 200);
  });

  // 실시간 값: 서버판은 서버에서 받고(아래), 서버 없는 판은 미리보기(이 컴퓨터에서만 가짜 거래)일 때만
  if (PREVIEW && LS && !SERVER) previewCtl = LV.startPreview(LS, { M });
  // 서버판: 이 탭에서 몇 분 안에 받은 값이 있으면 그것부터 보여 주고(페이지를 옮길 때 기준가에서 실시간 값으로 튀지 않게), 곧 새로 받습니다
  const liveCache = (() => {
    const KEY = 'abm.live';
    const HKEY = 'abm.hist';
    const read = (k, d) => { try { return JSON.parse(sessionStorage.getItem(k)) || d; } catch (e) { return d; } };
    const write = (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장소를 못 쓰는 브라우저, 가득 참 */ } };
    return {
      save(d) { write(KEY, { at: Date.now(), skew: d.now - Date.now(), week: d.week, open: d.open, items: d.items || [] }); },
      // 맞췄으면 true
      load() {
        const c = read(KEY, null);
        const age = c ? Date.now() - c.at : -1;
        if (!c || c.week !== M.weeks[LAST] || !(age >= 0 && age < 10 * 60000) || !Array.isArray(c.items)) return false;
        LS.setClock(Date.now() + c.skew);
        for (const it of c.items) LS.sync(it[0], it[1], it[2], it[3], it[4]);
        LS.setStatus(c.open ? 'live' : 'closed', 'server');
        return true;
      },
      // 종목 화면의 이번 주 흐름: 최근 연 종목 8개까지
      saveHist(id, v, events) {
        if (events.length > 1500) return;
        const all = read(HKEY, {});
        delete all[id];
        all[id] = { week: M.weeks[LAST], v, events };
        const ids = Object.keys(all);
        ids.slice(0, Math.max(0, ids.length - 8)).forEach((k) => { delete all[k]; });
        write(HKEY, all);
      },
      hist(id) { const c = read(HKEY, {})[id]; return c && c.week === M.weeks[LAST] && Array.isArray(c.events) ? c : null; },
    };
  })();
  if (SERVER && LS && !liveCache.load()) LS.setStatus('connecting', 'server');
  if (COMMUNITY) {
    const me = () => (S ? { nick: S.nick, pf: S.live } : null);
    comm = window.Community.create({ V, M, CFG, store: window.Community.previewStore({ M, me: () => me() || { nick: '손님', pf: null } }), me, toast, openSheet, closeSheet, render, onPosted: () => render() });
  }
  if (LS) {
    let liveOn = LS.active();
    LS.on((e) => {
      if (e.type === 'tick') {
        patchLive(e.id);
        refreshMovers();
        quickRefresh();
        if (S && (S.live.orders || []).some((o) => o.id === e.id && o.kind === 'limit')) syncAfter(1500);
        return;
      }
      if (e.type !== 'status') return;
      if (LS.active() !== liveOn) {
        // 실시간 칸이 생기거나 사라짐(서버에 닿지 않음, 다시 닿음): 다시 그림. 창이 열려 있으면 닫은 뒤에
        liveOn = LS.active();
        if (sheetRoot.querySelector('.sheet')) renderAfterSheet = true;
        else render();
        return;
      }
      // 연결 중 → 실시간 → 휴장: 표시 글자만 바꿈
      const pill = V.livePill(liveView());
      document.querySelectorAll('.live-pill').forEach((el) => { el.outerHTML = pill; });
    });
    // 거래가 없어도 기준가 쪽으로 돌아가는 값(1분마다)을 5초마다 반영
    setInterval(() => {
      if (document.visibilityState !== 'visible' || !LS.active() || sheetRoot.querySelector('.sheet form[data-form="post"]')) return;
      patchLive(null);
      redrawLiveChart();
      quickRefresh();
    }, 5000);
  }

  /* ---------- 서버판 실시간 값 ----------
   * 다른 참가자의 거래로 움직인 값을 5초마다 서버에서 받습니다. 화면이 보일 때만 받고, 3분 넘게 손대지 않으면 30초마다.
   * 종목 화면이면 그 종목의 이번 주 흐름(차트)도 받습니다. 세 번 연달아 못 받으면 실시간 표시를 끄고 그 주 시세만 보여 줍니다.
   */
  let liveFails = 0;
  let livePolling = false;
  let livePolled = false;
  let lastLivePoll = -Infinity;
  let lastAct = performance.now();
  let histVer = null;  // 종목 화면: 흐름을 받아 둔 때의 그 종목 값 판 번호
  let histBusy = false;
  async function pollLive() {
    if (livePolling) return;
    livePolling = true;
    lastLivePoll = performance.now();
    try {
      const d = await api('live');
      // 서버가 이 페이지와 다른 주 시세를 쓰고 있음(새 결과가 들어옴): 실시간 값을 섞지 않음. 페이지는 checkNewWeek가 새로 엶
      if (d.week !== M.weeks[LAST]) { LS.setStatus('off'); return; }
      LS.setClock(d.now);
      calm = !livePolled;
      try { for (const it of d.items || []) LS.sync(it[0], it[1], it[2], it[3], it[4]); } finally { calm = false; }
      livePolled = true;
      liveFails = 0;
      LS.setStatus(d.open ? 'live' : 'closed', 'server');
      liveCache.save(d);
      loadHist();
    } catch (e) {
      if (++liveFails >= 3) LS.setStatus('off');
    } finally {
      livePolling = false;
    }
  }
  async function loadHist() {
    if (PAGE.kind !== 'stock' || !M.stockById.has(PAGE.id) || histBusy) return;
    const v = LS.version(PAGE.id);
    if (v === histVer) return;
    histBusy = true;
    try {
      const d = await api('live/hist?id=' + encodeURIComponent(PAGE.id));
      if (d.week === M.weeks[LAST] && Array.isArray(d.events)) {
        LS.setHistory(PAGE.id, d.events);
        histVer = v; // 받는 사이 새 거래가 들어왔으면 다음에 다시 받음
        liveCache.saveHist(PAGE.id, v, d.events);
        redrawLiveChart();
      }
    } catch (e) {
      /* 다음에 받을 때 다시 */
    } finally {
      histBusy = false;
    }
  }
  if (SERVER && LS) {
    const h = PAGE.kind === 'stock' && liveCache.hist(PAGE.id);
    if (h) { LS.setHistory(PAGE.id, h.events); histVer = h.v; } // 다시 연 종목: 받아 둔 흐름으로 차트를 바로 그림
    const IDLE = 3 * 60000;
    const act = () => {
      const idle = performance.now() - lastAct > IDLE;
      lastAct = performance.now();
      if (idle && document.visibilityState === 'visible') pollLive(); // 오래 손대지 않다가 돌아오면 바로
    };
    for (const t of ['pointerdown', 'keydown', 'wheel', 'touchstart']) window.addEventListener(t, act, { passive: true, capture: true });
    setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (performance.now() - lastAct > IDLE && performance.now() - lastLivePoll < 30000) return;
      pollLive();
    }, 5000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && performance.now() - lastLivePoll > 3000) pollLive();
    });
    pollLive();
  }

  payLocalDividends(); // 새 결과의 배당을 먼저 (아래 결과 창과 주문 체결보다 앞)
  if (location.hash.startsWith('#move=')) handleMove();
  else if (location.hash.startsWith('#pair=')) handlePairHash();
  else {
    const duelLink = takeDuelLink();
    const dailyLink = takeDailyLink();
    render();
    mondayResults(); // 월요일: 브랜드 주식 결과와 정산된 예측을 한 창에
    showDuelLink(duelLink);
    if (dailyLink && !document.querySelector('#sheet-root .sheet')) openPredictTry(null);
  }
  if (SERVER && S) syncFromServer();
  if (S) runLocalOrders(); // 서버가 없는 판: 닫혀 있던 동안 체결될 주문(예약은 새 결과가 나온 뒤)
  // 데이터를 받는 동안 누른 버튼(tools/build_site.mjs SLOW_NOTE가 기억)을 대신 눌러 줍니다.
  // 이미 산 답(다시 누르면 취소됨), 그새 가려진 버튼, 다른 창이 먼저 열린 때는 누르지 않습니다.
  if (window.EARLY) {
    const key = JSON.stringify(window.EARLY.dataset);
    const b = window.EARLY.isConnected ? window.EARLY : [...document.querySelectorAll('button[data-action]')].find((x) => JSON.stringify(x.dataset) === key);
    window.EARLY = null;
    if (b) b.classList.remove('is-wait');
    if (b && b.getClientRects().length && b.getAttribute('aria-pressed') !== 'true' && !sheetRoot.querySelector('.sheet')) b.click();
  }
})();
