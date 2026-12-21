/*
 * AI 브랜드 증시 — 화면 동작
 * 서버와 같이 배포한 사이트(window.SITE.api)에서는 기록을 서버에 두고 이 기기에는 사본과 열쇠만 둡니다.
 * 서버가 없는 사이트(GitHub Pages, 파일로 열기)에서는 이 기기(localStorage)에만 저장합니다.
 * 계산은 engine.js, 규칙 값은 config.js, 그리기는 views.js, 서버는 server/worker.mjs.
 *
 * 페이지마다 window.PAGE가 있습니다 (tools/build_site.mjs가 넣음).
 *   { kind: 'home' | 'cat' | 'stock' | 'question', key, id, slug, root }
 * 업종·종목·질문 페이지는 내용이 HTML에 미리 들어 있고(검색엔진과 처음 온 사람용), 이 파일이 내 기록에 맞춰 다시 그립니다.
 * 첫 화면 안에서는 #/me(내 자산), #/practice(연습)로 움직입니다.
 */
(function () {
  'use strict';

  const DATA = window.MARKET_DATA;
  // 규칙 값 + 업종 민감도(data/balance.js, 없으면 모든 업종 기본값)
  const CFG = window.BALANCE && Object.assign({}, window.BALANCE, {
    gammaByCat: (window.BALANCE_BY_CAT && window.BALANCE_BY_CAT.gamma) || {},
  });
  const E = window.Engine;
  const app = document.getElementById('app');
  const sheetRoot = document.getElementById('sheet-root');
  const toastEl = document.getElementById('toast');

  if (!DATA || !CFG || !E || !window.Views) {
    // 미리 그려 둔 내용이 있으면 그대로 두고 알림만 띄웁니다.
    const msg = '<p class="notice" role="alert">데이터를 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요.</p>';
    if (app.children.length) app.insertAdjacentHTML('afterbegin', msg); else app.innerHTML = msg;
    return;
  }

  const PAGE = window.PAGE || { kind: 'home', root: './' };
  const FILE_MODE = location.protocol === 'file:';
  const SERVER = !!(window.SITE && window.SITE.api) && !FILE_MODE;
  const M = E.createMarket(DATA, CFG);
  const V = window.Views.create({ DATA, CFG, E, M, root: PAGE.root || './', fileMode: FILE_MODE, server: SERVER });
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
  let practiceSent = S ? JSON.stringify(S.practice || null) : 'null'; // 서버에 마지막으로 보낸 연습 기록
  function save(sync = true) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { toast('이 브라우저에서는 저장할 수 없어요. 시크릿 창이면 일반 창에서 열어 주세요.'); }
    if (sync && serverPlay() && JSON.stringify(S.practice || null) !== practiceSent) queuePractice();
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

  // 서버가 보낸 내 기록을 이 기기 사본에 반영. 연습 기록은 더 새로운 쪽을 씁니다.
  function applyMe(me) {
    S.nick = me.nick;
    S.live = me.live;
    S.public = me.public;
    S.joinedWeek = me.joinedWeek;
    if ((me.practiceAt || 0) > (S.practiceAt || 0)) {
      S.practice = me.practice;
      S.practiceAt = me.practiceAt;
      practiceSent = JSON.stringify(S.practice || null);
    }
    save(false);
  }

  // 다른 기기에서 연결을 끊었거나 기록이 없어졌을 때: 이 기기의 사본을 지우고 첫 화면으로
  function handleUnlinked(e) {
    S = null;
    practiceSent = 'null';
    try { localStorage.removeItem(STORE_KEY); } catch (x) { /* 저장소를 못 쓰는 브라우저 */ }
    closeSheet();
    render();
    toast(e.message);
  }

  let practiceTimer = null;
  let practiceBusy = false;
  let practiceAgain = false;
  function queuePractice() {
    if (!S.practicePending) { S.practicePending = true; save(false); } // 보내기 전에 창을 닫아도 다음에 보냄
    clearTimeout(practiceTimer);
    practiceTimer = setTimeout(pushPractice, 600);
  }
  // 한 번에 하나만 보냅니다. 보내는 동안 또 바뀌면, 끝난 뒤 새 저장 시각으로 다시 보냅니다
  // (겹쳐 보내면 뒤의 것이 앞의 것과 부딪혀 방금 한 연습을 잃을 수 있어서).
  async function pushPractice() {
    if (!serverPlay()) return;
    if (practiceBusy) { practiceAgain = true; return; }
    practiceBusy = true;
    try { await pushPracticeOnce(); } finally {
      practiceBusy = false;
      if (practiceAgain) { practiceAgain = false; if (S && S.practicePending) pushPractice(); }
    }
  }
  async function pushPracticeOnce() {
    const body = S.practice || null;
    const sent = JSON.stringify(body);
    try {
      const r = await api('practice', 'PUT', { practice: body, baseAt: S.practiceAt || 0 });
      S.practiceAt = r.practiceAt;
      practiceSent = sent;
      if (JSON.stringify(S.practice || null) === sent) delete S.practicePending; else practiceAgain = true;
      save(false);
    } catch (e) {
      if (e.status === 409 && e.data.code === 'race') practiceAgain = true; // 다른 기기와 같은 순간에 저장: 한 번 더
      else if (e.status === 400 && e.data.code === 'badPractice') {
        delete S.practicePending;
        save(false);
        toast('연습 기록이 지금 시세와 맞지 않아 서버에 저장하지 못했어요.');
      } else if (e.status === 409 && e.data.code === 'stale') {
        delete S.practicePending;
        S.practice = e.data.practice;
        S.practiceAt = e.data.practiceAt;
        practiceSent = JSON.stringify(S.practice || null);
        save(false);
        toast('다른 기기에서 한 연습 기록으로 맞췄어요.');
        if (!sheetRoot.querySelector('.sheet')) render();
      } else if (e.status === 401) handleUnlinked(e);
      // 서버에 닿지 않으면 다음에 저장할 때 다시 보냅니다.
    }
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
    const before = JSON.stringify([S.nick, S.live, S.practice, S.public]);
    try {
      if (!linked()) {
        if (!S.createKey) { S.createKey = newKey(); save(false); }
        const r = await api('players', 'POST', { nick: S.nick, live: S.live, practice: S.practice, createKey: S.createKey });
        S.server = { token: r.token };
        delete S.createKey;
        applyMe(r.me);
        toast('이 기기의 기록을 서버에 올렸어요. 이제 다른 기기와 연결할 수 있어요.');
      } else {
        const r = await api('me');
        applyMe(r.me);
        if (S.practicePending) queuePractice();
      }
    } catch (e) {
      if (e.status === 401 && (e.data.code === 'unlinked' || e.data.code === 'noToken')) { handleUnlinked(e); return; }
      if (e.data && e.data.code === 'closed') { // 휴장·결과 대기: 장이 열리면 다시 옮김
        if (!toldClosed) { toldClosed = true; toast(e.message); }
        return;
      }
      if (e.data && e.data.code === 'badState') {
        S.server = { local: true };
        save(false);
        toast('이 기기의 기록이 지금 시세와 맞지 않아 서버로 옮기지 못했어요. 이 기기에서만 이어 가요.');
        return;
      }
      if (!toldOffline) { toldOffline = true; toast('서버에 닿지 않아 이 기기에 저장된 기록을 보여 드려요.'); }
      return;
    }
    if (JSON.stringify([S.nick, S.live, S.practice, S.public]) !== before && !sheetRoot.querySelector('.sheet')) render();
  }
  const weekIndex = V.weekIndex;

  /* ---------- 실전·연습 ---------- */

  // 실전: 최신 측정 주, 일요일(한국 시간)은 휴장
  function liveCtx() {
    const closed = V.isClosed();
    const stopped = V.tradeStopped();
    return {
      mode: 'live',
      w: LAST,
      pf: S.live,
      nick: S.nick,
      canTrade: !stopped,
      closedReason: closed ? V.CLOSED_REASON : stopped ? V.STALE_REASON : '',
      setPf(pf) { S.live = pf; save(); },
    };
  }
  function practiceCtx() {
    const P = S.practice;
    return {
      mode: 'practice',
      w: weekIndex(P.week),
      pf: P.pf,
      nick: S.nick,
      canTrade: true,
      closedReason: '',
      setPf(pf) { S.practice.pf = pf; save(); },
    };
  }
  const pageCtx = () => (route()[0] === 'practice' ? practiceCtx() : S ? liveCtx() : V.guestCtx());

  /* ---------- 자산 계산 ---------- */

  const pfValue = V.pfValue;
  const indexReturn = V.indexReturn;

  // 시작부터 w까지 주마다 자산 (거래 기록을 다시 적용)
  function valueHistory(pf, fromW, toW) {
    const out = [];
    const txs = pf.tx.slice();
    let cash = CFG.startCash;
    const pos = {};
    let k = 0;
    for (let w = fromW; w <= toW; w++) {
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
    const { W, vals, x, y, ix } = V.chartGeom(series, svg.viewBox.baseVal.width || 360);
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

  function afterStock(ctx, id) {
    const s = M.stockById.get(id);
    const svg = app.querySelector('[data-chart="stock"]');
    if (!s || !svg) return;
    const series = V.priceSeries(s, ctx.w);
    const big = document.getElementById('big-price');
    const chg = document.getElementById('big-chg');
    const orig = [big.innerHTML, chg.innerHTML];
    bindChart(svg, series, (i) => {
      if (i == null) { big.innerHTML = orig[0]; chg.innerHTML = orig[1]; return; }
      const pt = series[i];
      big.textContent = won(pt.v);
      const since = series[series.length - 1].v / pt.v - 1;
      chg.innerHTML = `<span class="muted">${esc(pt.label)} 주</span>${i === series.length - 1 ? '' : ` <span class="stock-when">그 뒤로</span> ${V.changeText(since, 1)}`}`;
    });
  }

  /* ---------- 사기·팔기 시트 ---------- */

  let sheetCleanup = null;
  function closeSheet() {
    sheetRoot.innerHTML = '';
    if (sheetCleanup) { sheetCleanup(); sheetCleanup = null; }
    placeToast();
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
        const f = sheet.querySelectorAll('button, input, a[href]');
        if (!f.length) return;
        const first = f[0], last = f[f.length - 1];
        if (ev.shiftKey && document.activeElement === first) { last.focus(); ev.preventDefault(); }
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

  function openTrade(ctx, id, side, opener) {
    const s = M.stockById.get(id);
    const w = ctx.w;
    const p = M.price(s, w);
    const pos = ctx.pf.pos[id];
    const have = pos ? pos.qty * p : 0;
    const maxBuy = E.maxBuy(M, ctx.pf, id, w);
    const limitByWeight = maxBuy < Math.floor(ctx.pf.cash / (1 + CFG.feeRate));
    const isBuy = side === 'buy';
    const max = isBuy ? maxBuy : Math.floor(have);
    const quick = isBuy
      ? [['+10만', 100000], ['+50만', 500000], ['+100만', 1000000], ['최대', 'max']]
      : [['10%', 0.1], ['25%', 0.25], ['50%', 0.5], ['전부', 'all']];
    const html = `<h2 id="sheet-title">${esc(s.name)} ${isBuy ? '얼마나 살까요?' : '얼마나 팔까요?'}</h2>
      <p class="sheet-sub num">1주 ${won(p)}${pos ? `, 가진 금액 ${won(have)}` : ''}</p>
      <form data-form="trade" novalidate>
        <label class="amount" for="amt"><span class="visually-hidden">${isBuy ? '살' : '팔'} 금액</span>
          <input id="amt" name="amt" inputmode="numeric" autocomplete="off" placeholder="0" aria-describedby="trade-info trade-err"><span>원</span>
        </label>
        <div class="quick">${quick.map(([l, v]) => `<button type="button" data-q="${v}">${esc(l)}</button>`).join('')}</div>
        <ul class="info-rows" id="trade-info">
          <li><span>${isBuy ? (limitByWeight ? `살 수 있는 최대 금액 (한 종목 최대 ${Math.round(CFG.maxWeight * 100)}%)` : '살 수 있는 최대 금액') : '팔 수 있는 금액'}</span><strong class="num">${won(max)}</strong></li>
          ${isBuy ? `<li><span>가진 현금</span><strong class="num">${won(ctx.pf.cash)}</strong></li>` : ''}
          <li><span>수수료 ${(CFG.feeRate * 100).toFixed(1)}%</span><strong class="num" id="fee">0원</strong></li>
          <li><span>${isBuy ? '받을 수량' : '팔 수량'}</span><strong class="num" id="qty">0주</strong></li>
        </ul>
        <p class="form-error" id="trade-err" role="alert"></p>
        <button class="btn block ${isBuy ? 'rise' : 'fall'}" type="submit" id="trade-go" disabled>${isBuy ? '사기' : '팔기'}</button>
      </form>`;
    openSheet(html, (sheet) => {
      const input = sheet.querySelector('#amt');
      const go = sheet.querySelector('#trade-go');
      const err = sheet.querySelector('#trade-err');
      let sellAll = false;
      const read = () => Number(input.value.replace(/[^\d]/g, '')) || 0;
      const update = () => {
        const a = read();
        input.value = a ? num(a) : '';
        sheet.querySelector('#fee').textContent = won(a * CFG.feeRate);
        sheet.querySelector('#qty').textContent = (p ? qtyFmt(a / p) : 0) + '주';
        let msg = '';
        if (a > max) msg = isBuy ? (a > ctx.pf.cash ? '현금이 모자라요.' : `한 종목에는 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지만 담을 수 있어요.`) : '가진 금액보다 많이 팔 수 없어요.';
        err.textContent = msg;
        go.disabled = !a || a > max;
      };
      input.addEventListener('input', () => { sellAll = false; update(); });
      sheet.querySelector('.quick').addEventListener('click', (ev) => {
        const b = ev.target.closest('button[data-q]');
        if (!b) return;
        const q = b.dataset.q;
        sellAll = q === 'all';
        let a = read();
        if (q === 'max') a = max;
        else if (q === 'all') a = max;
        else if (!isBuy) a = Math.floor(have * Number(q));
        else a = Math.min(max, a + Number(q));
        input.value = String(a);
        update();
      });
      let busy = false;
      sheet.querySelector('form').addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (busy) return;
        const a = read();
        const res = isBuy ? E.buy(M, ctx.pf, id, a, w, Date.now()) : E.sell(M, ctx.pf, id, sellAll ? null : a, w, Date.now());
        if (!res.ok) { err.textContent = res.reason; return; }
        let amount = res.fill.amount;
        if (ctx.mode === 'live' && serverPlay()) {
          // 실전은 서버가 같은 규칙으로 다시 계산해 체결합니다 (순위표가 있으니 기기 계산을 그대로 믿지 않음).
          busy = true;
          go.disabled = true;
          try {
            const r = await api('trade', 'POST', { id, side: isBuy ? 'buy' : 'sell', amount: a, all: !isBuy && sellAll });
            applyMe(r.me);
            amount = r.fill.amount;
          } catch (e) {
            busy = false;
            go.disabled = false;
            err.textContent = e.message;
            if (e.status === 401) handleUnlinked(e);
            return;
          }
        } else {
          res.fill.week = M.weeks[w];
          delete res.fill.w;
          ctx.setPf(res.state);
        }
        closeSheet();
        toast(`${s.name} ${won(amount)}어치 ${isBuy ? '샀어요' : '팔았어요'}`);
        render();
      });
      setTimeout(() => input.focus(), 50);
    }, opener);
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
      <p class="sheet-sub">하던 기기의 내 자산 → "다른 기기 연결하기"에 나온 8자리 코드를 넣으세요.</p>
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
    S = { v: 1, nick: r.me.nick, createdAt: new Date().toISOString(), live: r.me.live, practice: null, practiceAt: 0, seenWeek: M.weeks[LAST], server: { token: r.token } };
    applyMe(r.me);
    practiceSent = JSON.stringify(S.practice || null);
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
    if (!R.me) mine = `<p class="rank-me">시작하면 다음 결과부터 순위에 들어요. <a href="${esc(link.start(''))}">1,000만 원 받고 시작하기</a></p>`;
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
      const p = s ? M.price(s, ctx.w) : null;
      const val = p ? pos.qty * p : 0;
      return { s, pos, val, r: pos.cost ? val / pos.cost - 1 : 0 };
    }).filter((x) => x.s).sort((a, b) => b.val - a.val);
  }

  function holdingsList(ctx) {
    const rows = holdingRows(ctx);
    if (!rows.length) return '<p class="empty">아직 가진 종목이 없어요. 시장에서 첫 종목을 골라 보세요.</p>';
    return `<ul class="list">${rows.map(({ s, val, r }) => `<li><a class="row" href="${esc(V.stockHref(ctx, s))}">
      <span class="avatar" aria-hidden="true">${esc(s.name.trim().charAt(0))}</span>
      <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(M.catByKey.get(s.cat).name)}</span></span>
      <span class="row-end"><span class="row-price num">${won(val)}</span><span class="row-chg">${V.changeText(r, 2)}</span></span>
    </a></li>`).join('')}</ul>`;
  }

  function viewMe() {
    const ctx = liveCtx();
    const pf = S.live;
    const startW = weekIndex(pf.startWeek);
    const hist = valueHistory(pf, startW, LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v, w: p.w }));
    const txs = pf.tx.slice().reverse().slice(0, 30);
    return `${V.topbar('내 자산', null)}${V.sampleNotice()}
    ${V.cols(`${V.assetCard(ctx, null)}
    ${hist.length >= 2 ? `<div class="chart-wrap">${V.chartSvg(hist, { id: 'asset', label: '내 자산', fmt: won })}</div>`
      : `<section class="sec"><p class="small muted" style="margin:0">${esc(weekDate(M.weeks[startW]))} 주에 시작했어요. 다음 결과가 나오면 자산 그래프가 그려져요.</p></section>`}
    <section class="sec">
      <h2 class="sec-title">가진 종목</h2>
      ${holdingsList(ctx)}
      <div class="row" style="min-height:52px"><span class="avatar" aria-hidden="true">₩</span><span class="row-main"><span class="row-name">현금</span></span><span class="row-end"><span class="row-price num">${won(pf.cash)}</span></span></div>
    </section>`, `<section class="sec">
      <button class="btn block soft" data-action="share-live">${ICON.share}<span>내 수익률 공유하기</span></button>
    </section>
    ${SERVER ? pairSection() : `<section class="sec">
      <h2 class="sec-title">다른 기기에서 이어 하기</h2>
      <p class="sec-sub" style="margin:0 0 14px">휴대폰과 PC에서 같은 기록으로 하려면 기록을 옮기세요. 가입 없이 링크 하나에 담아 옮겨요.</p>
      <button class="btn block soft" data-action="move-out">기록 옮기기</button>
    </section>`}
    <section class="sec">
      <h2 class="sec-title">거래 내역</h2>
      ${txs.length ? `<ul class="list">${txs.map((t) => {
        const s = M.stockById.get(t.id);
        return `<li class="row" style="grid-template-columns:1fr auto;min-height:52px"><span class="row-main"><span class="row-name">${esc(s ? s.name : t.id)} ${t.side === 'buy' ? '<span class="up">샀어요</span>' : '<span class="down">팔았어요</span>'}</span><span class="row-sub">${esc(weekDate(t.week))} 주, 1주 ${won(t.price)}</span></span><span class="row-end"><span class="row-price num">${won(t.amount)}</span></span></li>`;
      }).join('')}</ul>` : '<p class="empty">아직 거래가 없어요.</p>'}
    </section>
    <section class="sec">
      <button class="link-btn" data-action="reset-live">처음부터 다시 하기</button>
    </section>`)}
    ${V.footer()}${V.tabbar('wallet')}`;
  }

  /* ---------- 연습 모드 ---------- */

  function practiceStartW() { return Math.max(1, LAST - CFG.practiceWeeks); }

  function viewPracticeIntro() {
    const s = practiceStartW();
    const weeks = LAST - s;
    return `${V.topbar('연습', null)}${V.sampleNotice()}
    <section class="intro">
      <h1>${weeks}주 전으로 돌아가서 해 봐요</h1>
      <p>${esc(weekDate(M.weeks[s]))} 주로 돌아가요. 실제 AI 측정 결과로 한 주씩 넘어가요. 일주일을 기다리지 않아도 돼요.</p>
    </section>
    <section class="sec">
      <ol class="steps">
        <li><strong>그 주의 시세로 사고팔아요</strong><span>그 주까지의 차트만 보여요. 미래는 안 보여요.</span></li>
        <li class="measure"><strong>다음 주로 넘기면 AI가 측정한 결과가 나와요</strong><span>실제로 그 주에 매겨진 순위예요.</span></li>
        <li><strong>${weeks}주 뒤 성적을 비교해요</strong><span>AI 지수, 그리고 업종 1위만 산 사람과 겨뤄요.</span></li>
      </ol>
      <button class="btn block" data-action="practice-start" style="margin-top:12px">${weeks}주 전으로 가기</button>
    </section>
    ${V.footer()}${V.tabbar('practice')}`;
  }

  function viewPractice() {
    const P = S.practice;
    if (!P) return viewPracticeIntro();
    if (P.done) return viewPracticeResult();
    const ctx = practiceCtx();
    const s0 = weekIndex(P.startWeek);
    const step = ctx.w - s0 + 1;
    const total = LAST - s0;
    const mp = V.marketParts(ctx, moversTab);
    return `${V.topbar('연습', null)}${V.sampleNotice()}
    ${V.cols(`<section class="sec">
      <div class="week-head"><h1 class="week-name">${step}/${total}주차</h1><span class="week-date">${esc(weekDate(M.weeks[ctx.w]))} 주</span></div>
      <p class="status-line" style="margin-top:8px"><span class="dot open" aria-hidden="true"></span>이 주의 시세로 사고판 뒤 다음 주로 넘기세요.</p>
    </section>
    ${V.indexPanel(ctx)}
    ${V.assetCard(ctx, null)}
    ${mp.movers}`, `<div class="cta-bar"><button class="btn" data-action="practice-next">다음 주로 넘기기</button></div>
    ${mp.themes}${mp.cats}
    <section class="sec"><button class="link-btn" data-action="practice-quit">연습 그만하기</button></section>`)}
    ${V.footer()}
    ${V.tabbar('practice')}`;
  }

  function practiceNext() {
    const P = S.practice;
    const w = weekIndex(P.week);
    const before = pfValue(P.pf, w);
    const nw = w + 1;
    const after = pfValue(P.pf, nw);
    const idx = M.indexReturn(nw);
    P.week = M.weeks[nw];
    if (nw >= LAST) P.done = true;
    save();
    const r = after / before - 1;
    const movers = Object.keys(P.pf.pos).map((id) => {
      const s = M.stockById.get(id);
      const a = M.price(s, w), b = M.price(s, nw);
      return { s, r: a && b ? b / a - 1 : 0 };
    }).sort((a, b) => Math.abs(b.r) - Math.abs(a.r)).slice(0, 3);
    openSheet(`<div class="reveal">
        <p class="reveal-week" id="sheet-title">${esc(weekDate(M.weeks[nw]))} 주 측정 결과</p>
        <p class="reveal-num ${sign(r)} num" data-count="${r}">${esc(pct(r, 2))}</p>
        <p class="reveal-sub">내 자산 ${won(after)}. AI 지수는 ${esc(pct(idx, 2))}.</p>
      </div>
      ${movers.length ? `<ul class="list reveal-list">${movers.map(({ s, r: x }) => `<li class="row" style="grid-template-columns:1fr auto"><span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(M.catByKey.get(s.cat).name)}</span></span><span class="row-end">${V.changeText(x, 2)}</span></li>`).join('')}</ul>` : '<p class="small muted" style="text-align:center">가진 종목이 없어서 자산이 그대로예요.</p>'}
      <button class="btn block" data-action="close-sheet">${P.done ? '최종 성적 보기' : '계속하기'}</button>`, (sheet) => countUp(sheet.querySelector('[data-count]')));
    render();
  }

  function benchmarkTop1(s0, s1) {
    const tops = M.listed(s0).filter((s) => s.ranks[s0] === 1 && M.price(s, s0) && M.price(s, s1));
    if (!tops.length) return 0;
    // 같은 금액씩 사서 끝까지 들고 있었다면 (살 때·팔 때 수수료 포함)
    return tops.reduce((a, s) => a + M.price(s, s1) / M.price(s, s0), 0) / tops.length * (1 - CFG.feeRate) * (1 - CFG.feeRate) - 1;
  }

  // 이겼어도 돈을 잃었으면 "덜 잃었어요"라고 말합니다.
  function resultTitle(me, idx, top1) {
    if (me <= idx) return '이번에는 AI 지수에 졌어요';
    const both = me > top1;
    if (me >= 0) return both ? 'AI 지수와 1위만 산 사람을 이겼어요' : 'AI 지수는 이겼어요';
    return both ? 'AI 지수와 1위만 산 사람보다 덜 잃었어요' : 'AI 지수보다는 덜 잃었어요';
  }

  function viewPracticeResult() {
    const P = S.practice;
    const s0 = weekIndex(P.startWeek);
    const v = pfValue(P.pf, LAST);
    const me = v / CFG.startCash - 1;
    const idx = indexReturn(s0, LAST);
    const top1 = benchmarkTop1(s0, LAST);
    const rows = [['나', me], ['AI 지수', idx], ['1위만 산 사람', top1]];
    const maxAbs = Math.max(0.01, ...rows.map(([, x]) => Math.abs(x)));
    return `${V.topbar('연습 결과', null)}${V.sampleNotice()}
    <section class="intro">
      <h1>${resultTitle(me, idx, top1)}</h1>
      <p>${LAST - s0}주 동안 ${won(CFG.startCash)}이 ${won(v)}이 됐어요.</p>
    </section>
    <section class="sec">
      <h2 class="sec-title">${LAST - s0}주 수익률</h2>
      <div class="bars">${rows.map(([l, x]) => `<div class="bar-row"><span class="bar-label">${esc(l)}</span>
        <span class="bar-track" role="img" aria-label="${esc(l)} ${esc(pct(x, 2))}"><i class="bar-fill ${x >= 0 ? 'up' : 'down'}" style="width:${(Math.abs(x) / maxAbs * 50).toFixed(1)}%"></i></span>
        <span class="bar-val ${sign(x)} num">${esc(pct(x, 2))}</span></div>`).join('')}</div>
      <button class="btn block soft" data-action="share-practice">${ICON.share}<span>결과 공유하기</span></button>
    </section>
    <section class="sec">
      <button class="btn block" data-action="go-live">실전에서 해 보기</button>
      <p style="text-align:center;margin:10px 0 0"><button class="link-btn" data-action="practice-restart">연습 다시 하기</button></p>
    </section>
    ${V.footer()}${V.tabbar('practice')}`;
  }

  /* ---------- 월요일 개장: 지난번에 본 뒤 새 결과가 나왔으면 보여 줍니다 ---------- */

  function maybeReveal() {
    if (!S || !S.live || !S.seenWeek) return;
    const prevW = M.weeks.indexOf(S.seenWeek);
    if (prevW < 0 || prevW >= LAST) { S.seenWeek = M.weeks[LAST]; save(); return; }
    const before = pfValue(S.live, prevW);
    const after = pfValue(S.live, LAST);
    S.seenWeek = M.weeks[LAST];
    save();
    if (!Object.keys(S.live.pos).length) return;
    const r = after / before - 1;
    const idx = indexReturn(prevW, LAST);
    openSheet(`<div class="reveal">
        <p class="reveal-week" id="sheet-title">${esc(weekDate(M.weeks[LAST]))} 측정 결과가 나왔어요</p>
        <p class="reveal-num ${sign(r)} num" data-count="${r}">${esc(pct(r, 2))}</p>
        <p class="reveal-sub">내 자산 ${won(after)}. AI 지수는 ${esc(pct(idx, 2))}.</p>
      </div>
      <button class="btn block" data-action="close-sheet">확인</button>`, (sheet) => countUp(sheet.querySelector('[data-count]')));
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
  async function share(text) {
    const url = shareUrl();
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
  // 아래에 고정된 버튼(없으면 탭 막대) 바로 위에 띄웁니다. 화면이 바뀌면 render()가 다시 맞춥니다.
  // PC(1024px 이상)에서는 아래 고정 버튼이 없어서 CSS가 정한 자리(화면 아래 가운데)에 띄웁니다.
  const DESKTOP = window.matchMedia('(min-width: 1024px)');
  function placeToast() {
    if (sheetRoot.querySelector('.sheet')) { toastEl.style.top = '16px'; toastEl.style.bottom = 'auto'; return; }
    if (DESKTOP.matches) { toastEl.style.top = ''; toastEl.style.bottom = ''; return; }
    toastEl.style.top = '';
    const bar = app.querySelector('.cta-bar') || app.querySelector('.tabbar');
    const top = bar ? bar.getBoundingClientRect().top : window.innerHeight;
    toastEl.style.bottom = `${Math.max(16, Math.round(window.innerHeight - top + 12))}px`;
  }
  function toast(msg) {
    placeToast();
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  /* ---------- 길 찾기 ---------- */

  // 업종·종목·질문 페이지는 주소가 곧 화면입니다. 첫 화면에서만 #/me, #/practice를 봅니다.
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

  let moversTab = 'up';
  let lastHash = null;
  function render() {
    const parts = route();
    let html;
    let after = null;
    let hasCta = false;
    if (PAGE.kind === 'cat') {
      html = V.viewCategory(S ? liveCtx() : V.guestCtx(), PAGE.key);
    } else if (PAGE.kind === 'stock') {
      const ctx = S ? liveCtx() : V.guestCtx();
      html = V.viewStock(ctx, PAGE.id);
      after = () => afterStock(ctx, PAGE.id);
      hasCta = true;
    } else if (PAGE.kind === 'question') {
      html = V.viewQuestion(PAGE.slug);
    } else if (redirectOld(parts)) {
      return;
    } else if (parts[0] === 'rank' && SERVER) {
      html = viewRank();
      after = loadRank;
    } else if (!S) {
      html = V.viewHomeGuest({ tab: moversTab, next: nextPath() });
    } else if (parts[0] === 'practice') {
      if (parts[1] === 'cat' && S.practice && !S.practice.done) html = V.viewCategory(practiceCtx(), parts[2]);
      else if (parts[1] === 'stock' && S.practice && !S.practice.done) {
        const ctx = practiceCtx();
        html = V.viewStock(ctx, parts[2]);
        after = () => afterStock(ctx, parts[2]);
        hasCta = true;
      } else {
        html = viewPractice();
        hasCta = !!(S.practice && !S.practice.done);
      }
    } else if (parts[0] === 'me') {
      html = viewMe();
      after = () => {
        bindChart(app.querySelector('[data-chart="asset"]'),
          valueHistory(S.live, weekIndex(S.live.startWeek), LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v })), () => {});
        loadDevices();
      };
    } else {
      html = V.viewMarket(liveCtx(), moversTab);
    }
    app.innerHTML = html;
    app.classList.toggle('has-cta', hasCta);
    if (after) after();
    afterCommon();
    placeToast();
    if (location.hash !== lastHash) {
      if (location.hash === '#start') {
        // 브라우저가 #start로 스크롤하면서 포커스를 지우므로, 페이지가 다 열린 뒤에 닉네임 칸에 둡니다.
        const goStart = () => {
          const f = document.getElementById('start');
          if (f) { f.scrollIntoView({ block: 'center' }); const i = f.querySelector('input'); if (i) i.focus({ preventScroll: true }); }
        };
        if (document.readyState === 'complete') goStart();
        else window.addEventListener('load', () => setTimeout(goStart, 0), { once: true });
      } else if (lastHash !== null) {
        window.scrollTo(0, 0);
        const h1 = app.querySelector('h1');
        if (h1) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      }
      lastHash = location.hash;
    }
  }

  // 어느 화면이든: PC 왼쪽 메뉴의 내 자산 요약, AI 지수 차트 반응
  function afterCommon() {
    document.documentElement.dataset.ready = '1'; // 데이터를 받아 한 번 이상 그렸음 (화면 시험이 기다리는 표시)
    const slot = app.querySelector('[data-slot="side-asset"]');
    if (slot) slot.innerHTML = V.sideAsset(S ? liveCtx() : null);
    const svg = app.querySelector('[data-chart="index"]');
    if (svg) {
      const w = route()[0] === 'practice' && S && S.practice && !S.practice.done ? practiceCtx().w : LAST;
      const series = V.indexSeries(w);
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
    const okPf = (pf) => pf && n(pf.cash) && pf.pos && typeof pf.pos === 'object' && Array.isArray(pf.tx) && M.weeks.includes(pf.startWeek)
      && Object.entries(pf.pos).every(([id, q]) => M.stockById.has(id) && q && n(q.qty) && n(q.cost))
      && pf.tx.every(okTx);
    if (!o || o.v !== 1 || typeof o.nick !== 'string' || !okPf(o.live)) throw new Error('모양');
    const pr = o.practice;
    const practice = pr && typeof pr === 'object' && okPf(pr.pf) && M.weeks.includes(pr.startWeek) && M.weeks.includes(pr.week)
      ? { startWeek: pr.startWeek, week: pr.week, pf: pr.pf, done: !!pr.done } : null;
    return {
      v: 1,
      nick: o.nick.trim().slice(0, 12) || '투자자',
      createdAt: typeof o.createdAt === 'string' ? o.createdAt : new Date().toISOString(),
      live: o.live,
      practice,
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
    if (SERVER) syncFromServer(); // 서버가 있는 사이트면 가져온 기록을 서버에 새로 저장
    closeSheet();
    const nick = S.nick;
    if (!PAGE.kind || PAGE.kind === 'home') location.hash = '#/me';
    else render();
    toast(`${nick}님의 기록을 가져왔어요`);
  }

  /* ---------- 동작 ---------- */

  app.addEventListener('submit', async (ev) => {
    const f = ev.target.closest('form[data-form="start"]');
    if (!f) return;
    ev.preventDefault();
    const nick = f.nick.value.trim().slice(0, 12) || '투자자';
    const fresh = { v: 1, nick, createdAt: new Date().toISOString(), live: E.newPortfolio(CFG, M.weeks[LAST]), practice: null, seenWeek: M.weeks[LAST] };
    if (SERVER) {
      const btn = f.querySelector('button[type=submit]');
      const err = f.querySelector('#start-err');
      if (btn.disabled) return;
      btn.disabled = true;
      try {
        startKey = startKey || newKey();
        const r = await api('players', 'POST', { nick, createKey: startKey });
        startKey = null;
        S = Object.assign(fresh, { server: { token: r.token } }); // 서버에 만든 뒤에만 이 기기에 둠
        applyMe(r.me);
        practiceSent = 'null';
      } catch (e) {
        btn.disabled = false;
        if (err) err.textContent = e.message; else toast(e.message);
        return;
      }
    } else {
      S = fresh;
      save();
    }
    const next = nextPath();
    if (next) { location.href = (PAGE.root || './') + next + (FILE_MODE ? 'index.html' : ''); return; }
    toast(`${nick}님, 1,000만 원을 받았어요`);
    if (location.hash) location.hash = '#/';
    render();
    window.scrollTo(0, 0); // 시작 칸이 아래쪽에 있어도 시장 화면은 맨 위부터
  });

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'movers') {
      moversTab = el.dataset.tab;
      document.getElementById('movers').innerHTML = V.moversList(pageCtx(), moversTab);
      app.querySelectorAll('[data-action="movers"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === moversTab)));
    } else if (a === 'trade') {
      if (!S) return;
      openTrade(route()[0] === 'practice' ? practiceCtx() : liveCtx(), el.dataset.id, el.dataset.side, el);
    } else if (a === 'close-sheet') closeSheet();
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
    } else if (a === 'practice-start' || a === 'practice-restart') {
      const s0 = practiceStartW();
      S.practice = { startWeek: M.weeks[s0], week: M.weeks[s0], pf: E.newPortfolio(CFG, M.weeks[s0]), done: false };
      save();
      location.hash = '#/practice';
      render();
    } else if (a === 'practice-next') practiceNext();
    else if (a === 'practice-quit') {
      if (window.confirm('연습을 그만할까요? 지금까지의 연습 기록이 지워져요.')) { S.practice = null; save(); render(); }
    } else if (a === 'go-live') { location.hash = '#/'; }
    else if (a === 'share-live') {
      const pf = S.live;
      const s0 = weekIndex(pf.startWeek);
      const v = pfValue(pf, LAST);
      const r = v / CFG.startCash - 1;
      const idx = indexReturn(s0, LAST);
      const weeks = LAST - s0;
      const gap = r - idx;
      shareWithCard({
        kicker: `${S.nick}님의 ${weeks > 0 ? `${weeks}주 ` : ''}수익률`,
        big: r, bigText: pct(r, 2),
        money: `${won(CFG.startCash)} → ${won(v)}`,
        title: Math.abs(gap) < 0.00005 ? 'AI 지수와 같아요' : `AI 지수보다 ${(Math.abs(gap) * 100).toFixed(2)}%p ${gap > 0 ? '앞서요' : '뒤져요'}`,
        bars: [['나', r, pct(r, 2)], ['AI 지수', idx, pct(idx, 2)]],
        holdings: holdingRows(liveCtx()).slice(0, 3).map((h) => ({ name: h.s.name, sub: M.catByKey.get(h.s.cat).name, value: h.r, text: pct(h.r, 2) })),
        date: `${weekDate(M.weeks[LAST])} 측정 기준`, url: shareUrl(), sample: IS_SAMPLE,
      }, `AI 브랜드 증시${weeks > 0 ? ` ${weeks}주 동안` : ''} 내 수익률 ${pct(r, 2)}, 같은 기간 AI 지수 ${pct(idx, 2)}. AI가 자주 추천하는 브랜드일수록 값이 오르는 주식 게임이에요.`, el);
    } else if (a === 'share-practice') {
      const P = S.practice;
      const s0 = weekIndex(P.startWeek);
      const v = pfValue(P.pf, LAST);
      const me = v / CFG.startCash - 1;
      const idx = indexReturn(s0, LAST);
      const top1 = benchmarkTop1(s0, LAST);
      shareWithCard({
        kicker: `${S.nick}님의 ${LAST - s0}주 연습 성적`,
        big: me, bigText: pct(me, 2),
        money: `${won(CFG.startCash)} → ${won(v)}`,
        title: resultTitle(me, idx, top1),
        bars: [['나', me, pct(me, 2)], ['AI 지수', idx, pct(idx, 2)], ['1위만 산 사람', top1, pct(top1, 2)]],
        holdings: [],
        date: `${weekDate(M.weeks[s0])}부터 ${weekDate(M.weeks[LAST])}까지`, url: shareUrl(), sample: IS_SAMPLE,
      }, `AI 브랜드 증시 ${LAST - s0}주 연습: 내 수익률 ${pct(me, 2)}, AI 지수 ${pct(idx, 2)}, 1위만 산 사람 ${pct(top1, 2)}. 너도 해 봐.`, el);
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

  // 다른 기기에서 사고판 것이 있으면 이 화면으로 돌아올 때 맞춥니다.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && performance.now() - lastSync > 15000) syncFromServer();
  });

  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#move=')) { closeSheet(); handleMove(); return; }
    if (location.hash.startsWith('#pair=')) { closeSheet(); handlePairHash(); return; }
    if (PAGE.kind && PAGE.kind !== 'home') return;
    closeSheet();
    render();
  });

  // 창 크기가 바뀌어 차트 칸 폭이 꽤 달라지면 차트를 다시 그립니다 (열린 창이 없을 때만).
  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const svg = app.querySelector('svg.chart');
      if (!svg || sheetRoot.querySelector('.sheet')) return;
      const drawn = svg.viewBox.baseVal.width, now = svg.getBoundingClientRect().width;
      if (Math.abs(now - drawn) / drawn > 0.15) { const y = window.scrollY; render(); window.scrollTo(0, y); }
    }, 200);
  });

  if (location.hash.startsWith('#move=')) handleMove();
  else if (location.hash.startsWith('#pair=')) handlePairHash();
  else {
    render();
    maybeReveal();
  }
  if (SERVER && S) syncFromServer();
})();
