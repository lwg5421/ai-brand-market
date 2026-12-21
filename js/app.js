/*
 * AI 브랜드 증시 — 화면
 * 서버 없이 이 기기(localStorage)에만 저장합니다. 계산은 engine.js, 규칙 값은 config.js.
 * 화면에 넣는 모든 글자는 esc()를 거칩니다(브랜드 이름 등은 외부 데이터).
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

  if (!DATA || !CFG || !E) {
    app.innerHTML = '<div class="sec"><p>데이터를 불러오지 못했어요. 페이지를 새로 고쳐 주세요.</p></div>';
    return;
  }

  const M = E.createMarket(DATA, CFG);
  const LAST = M.last;
  const IS_SAMPLE = DATA.source !== 'genrank';
  const MODEL_NAME = new Map(DATA.models.map((x) => [x.id, x.name]));
  const SECTOR_NAME = new Map(DATA.sectors.map((x) => [x.key, x.name]));
  const STORE_KEY = 'ai-brand-market.v1';
  const N_AI = DATA.models.length;

  /* ---------- 글자·숫자 ---------- */

  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const won = (n) => Math.round(n).toLocaleString('ko-KR') + '원';
  const num = (n) => Math.round(n).toLocaleString('ko-KR');
  const sign = (x) => (x > 0.00005 ? 'up' : x < -0.00005 ? 'down' : 'flat');
  const pct = (x, d = 1) => (x == null || isNaN(x) ? '–' : (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%');
  const pp = (x, d = 1) => (x == null || isNaN(x) ? '–' : (x > 0 ? '+' : '') + (x * 100).toFixed(d) + '%p');
  const arrow = (x) => (x > 0.00005 ? '▲' : x < -0.00005 ? '▼' : '');
  const qtyFmt = (q) => (q >= 100 ? num(q) : q.toLocaleString('ko-KR', { maximumFractionDigits: 4 }));

  function weekDate(wk) {
    const d = new Date(wk + 'T00:00:00Z');
    return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;
  }
  function addDays(wk, n) {
    const d = new Date(wk + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d;
  }
  const md = (d) => `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일`;

  /* ---------- 저장 ---------- */

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(STORE_KEY));
      if (s && s.v === 1) return s;
    } catch (e) { /* 저장된 값이 깨졌으면 새로 시작 */ }
    return null;
  }
  let S = load();
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (e) { toast('이 브라우저에서는 저장할 수 없어요. 시크릿 창이면 일반 창에서 열어 주세요.'); }
  }
  const weekIndex = (wk) => {
    const i = M.weeks.indexOf(wk);
    return i < 0 ? 0 : i;
  };

  /* ---------- 지금이 어떤 장인가 ---------- */

  // 새 측정 결과가 제때 안 들어왔는지 (데이터를 받는 작업이 늦어진 경우)
  const isStale = () => M.weeks[LAST] < E.expectedWeek(CFG, new Date());
  // "다음 결과는 언제" 문장. 데이터가 늦었으면 날짜를 약속하지 않습니다.
  function nextResultText() {
    if (isStale()) return '새 결과는 들어오는 대로 보여 드려요.';
    return `다음 결과는 ${md(addDays(M.weeks[LAST], 8))} 월요일에 나와요.`;
  }

  // 실전: 최신 측정 주, 일요일(한국 시간)은 휴장
  function liveCtx() {
    const closed = E.isClosed(CFG, new Date());
    return {
      mode: 'live',
      w: LAST,
      pf: S.live,
      canTrade: !closed,
      closedReason: closed ? '일요일은 AI가 측정하는 날이라 휴장이에요. 월요일에 결과가 나와요.' : '',
      base: '#/',
      setPf(pf) { S.live = pf; save(); },
    };
  }
  function practiceCtx() {
    const P = S.practice;
    return {
      mode: 'practice',
      w: weekIndex(P.week),
      pf: P.pf,
      canTrade: true,
      closedReason: '',
      base: '#/practice/',
      setPf(pf) { S.practice.pf = pf; save(); },
    };
  }

  /* ---------- 공통 조각 ---------- */

  const ICON = {
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
    market: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19h16"/><path d="M6 15l4-4 3 3 5-6"/></svg>',
    wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="6" width="17" height="13" rx="3"/><path d="M16 12.5h2"/><path d="M6 6l9-3 1.5 3"/></svg>',
    practice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/></svg>',
    share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
  };

  function topbar(title, back) {
    return `<header class="topbar">
      ${back ? `<button class="icon-btn" data-action="back" aria-label="뒤로">${ICON.back}</button>` : ''}
      <h1>${esc(title)}</h1>
    </header>`;
  }

  function tabbar(active) {
    const tab = (href, key, label) => `<a href="${href}" ${active === key ? 'aria-current="page"' : ''}>${ICON[key]}<span>${label}</span></a>`;
    return `<nav class="tabbar" aria-label="메뉴">${tab('#/', 'market', '시장')}${tab('#/me', 'wallet', '내 자산')}${tab('#/practice', 'practice', '연습')}</nav>`;
  }

  function sampleNotice() {
    return IS_SAMPLE ? '<p class="notice" role="note">예시 데이터예요. 실제 GenRank 순위가 아니에요.</p>' : '';
  }

  function footer() {
    const src = IS_SAMPLE
      ? '<p>지금은 화면 확인용 예시 데이터예요. 실제 데이터는 GenRank.com API에서 받아요.</p>'
      : `<p>데이터 출처: <a href="https://www.genrank.com" target="_blank" rel="noopener">GenRank.com</a> (${esc(weekDate(M.weeks[LAST]))} 주 측정)</p>`;
    return `<footer class="foot">${src}
      <p>게임 시세는 GenRank 순위와 점수로 이 게임이 계산한 가상의 값이에요. GenRank가 발표한 숫자가 아니고, 어떤 브랜드도 보증하지 않아요.</p>
      <p>투자 권유가 아닌 놀이예요. 기록은 이 기기에만 저장돼요.</p>
    </footer>`;
  }

  function changeText(x, d = 1) {
    return `<span class="${sign(x)} num">${arrow(x)} ${esc(pct(x, d))}</span>`;
  }

  function stockRow(ctx, s, opts = {}) {
    const w = ctx.w;
    const p = M.price(s, w);
    const c = M.change(s, w);
    const rank = s.ranks[w];
    const cat = M.catByKey.get(s.cat);
    const sub = opts.showCat ? cat.name : rank != null ? `GenRank ${rank}위` : '순위권 밖';
    const lead = opts.showRank
      ? `<span class="row-rank num">${rank != null ? rank : '–'}</span>`
      : `<span class="avatar" aria-hidden="true">${esc(s.name.trim().charAt(0))}</span>`;
    const spark = opts.spark ? `<span>${sparkline(s, w)}</span>` : '';
    return `<li><a class="row${opts.spark ? ' with-spark' : ''}" href="${ctx.base}stock/${encodeURIComponent(s.id)}">
      ${lead}
      <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(sub)}</span></span>
      ${spark}
      <span class="row-end"><span class="row-price num">${p != null ? won(p) : '–'}</span><span class="row-chg">${c == null ? '<span class="flat">새로 상장</span>' : changeText(c)}</span></span>
    </a></li>`;
  }

  // 작은 추세선: 최근 8주, 회색 선과 끝점 색
  function sparkline(s, w) {
    const from = Math.max(0, w - 7);
    const vals = [];
    for (let i = from; i <= w; i++) vals.push(M.price(s, i));
    const pts = vals.map((v, i) => [i, v]).filter(([, v]) => v != null);
    if (pts.length < 2) return '';
    const lo = Math.min(...pts.map(([, v]) => v));
    const hi = Math.max(...pts.map(([, v]) => v));
    const W = 56, H = 24, pad = 3;
    const x = (i) => pad + (i / (vals.length - 1)) * (W - 2 * pad);
    const y = (v) => (hi === lo ? H / 2 : pad + (1 - (v - lo) / (hi - lo)) * (H - 2 * pad));
    const d = pts.map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
    const [li, lv] = pts[pts.length - 1];
    const col = lv >= pts[0][1] ? 'var(--rise)' : 'var(--fall)';
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true"><path d="${d}" fill="none" stroke="#c4c8d0" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${x(li).toFixed(1)}" cy="${y(lv).toFixed(1)}" r="2.6" fill="${col}"/></svg>`;
  }

  /* ---------- 자산 계산 ---------- */

  function pfValue(pf, w) { return E.totalValue(M, pf, w); }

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

  function indexReturn(fromW, toW) {
    return M.indexLevel(toW) / M.indexLevel(fromW) - 1;
  }

  /* ---------- 차트 (종목 시세, 자산) ----------
   * 선 하나. 손가락이나 마우스를 대면 위의 큰 숫자가 그 주 값으로 바뀝니다. 방향키로도 움직입니다.
   */
  // 차트 좌표: 그리기와 손가락 반응이 같은 계산을 씁니다.
  function chartGeom(series) {
    const W = 360, H = 190, padT = 24, padB = 46, padX = 10;
    const vals = series.map((p) => p.v);
    const lo = Math.min(...vals);
    const hi = Math.max(...vals);
    const span = hi - lo || hi * 0.05 || 1;
    const x = (i) => padX + (series.length === 1 ? (W - 2 * padX) / 2 : (i / (series.length - 1)) * (W - 2 * padX));
    const y = (v) => padT + (1 - (v - (lo - span * 0.06)) / (span * 1.12)) * (H - padT - padB);
    return { W, H, padT, padB, padX, vals, lo, hi, x, y, base: H - 24 };
  }

  function chartSvg(series, opts) {
    const g = chartGeom(series);
    const { W, H, padX, vals, lo, hi, x, y } = g;
    const d = series.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.v).toFixed(1)}`).join('');
    const col = vals[vals.length - 1] >= vals[0] ? 'var(--rise)' : 'var(--fall)';
    const label = (i, v, above) => {
      const tx = x(i);
      const anchor = tx < 80 ? 'start' : tx > W - 80 ? 'end' : 'middle';
      const ty = above ? y(v) - 9 : y(v) + 17;
      return `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="11" fill="#8a909c">${above ? '최고' : '최저'} ${esc(opts.fmt(v))}</text>`;
    };
    const last = series.length - 1;
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-roledescription="차트"
        aria-label="${esc(opts.label)}. ${esc(series[0].label)} ${esc(opts.fmt(vals[0]))}에서 ${esc(series[last].label)} ${esc(opts.fmt(vals[last]))}. 방향키로 주마다 값을 볼 수 있어요."
        data-chart="${esc(opts.id)}">
      <line x1="${padX}" x2="${W - padX}" y1="${g.base}" y2="${g.base}" stroke="#e7e9ee" stroke-width="1"/>
      <path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      ${series.length > 2 && hi !== lo ? label(vals.indexOf(hi), hi, true) + label(vals.indexOf(lo), lo, false) : ''}
      <circle cx="${x(last).toFixed(1)}" cy="${y(vals[last]).toFixed(1)}" r="4.5" fill="${col}" stroke="#fff" stroke-width="2"/>
      <g class="cross" visibility="hidden">
        <line y1="${g.padT - 10}" y2="${g.base}" stroke="#15171c" stroke-width="1"/>
        <circle r="5" fill="${col}" stroke="#fff" stroke-width="2"/>
      </g>
      <text x="${padX}" y="${H - 5}" font-size="11" fill="#8a909c">${esc(series[0].label)}</text>
      <text x="${W - padX}" y="${H - 5}" font-size="11" fill="#8a909c" text-anchor="end">${esc(series[last].label)}</text>
    </svg>`;
  }

  // 차트에 손가락·마우스·방향키를 연결합니다. onPick(i)로 큰 숫자를 바꿉니다(null이면 원래대로).
  function bindChart(svg, series, onPick) {
    if (!svg || series.length < 2) return;
    const { W, padX, vals, x, y } = chartGeom(series);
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
      const px = ((ev.clientX - r.left) / r.width) * W;
      return Math.round(((px - padX) / (W - 2 * padX)) * (series.length - 1));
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

  function chartTable(series, fmt, head) {
    return `<table class="data-table"><thead><tr><th>주</th><th>${esc(head)}</th></tr></thead><tbody>
      ${series.map((p) => `<tr><td>${esc(p.label)}</td><td class="num">${esc(fmt(p.v))}</td></tr>`).join('')}
    </tbody></table>`;
  }

  /* ---------- 화면: 첫 방문 ---------- */

  function viewWelcome() {
    return `${sampleNotice()}
    <section class="intro">
      <h1>AI가 추천하는 브랜드에 투자해요</h1>
      <p>AI ${N_AI}곳이 매주 같은 질문에 답해요. 답에 자주 나오는 브랜드일수록 값이 올라요.</p>
    </section>
    <section class="sec">
      <h2 class="sec-title">이렇게 해요</h2>
      <ol class="steps">
        <li><strong>월요일부터 토요일까지 브랜드를 사요</strong><span>가상 돈 1,000만 원으로 시작해요. 금액만 정하면 돼요.</span></li>
        <li class="measure"><strong>일요일에는 AI가 측정해요</strong><span>이날은 휴장이에요. AI ${N_AI}곳의 답을 모아 순위를 다시 매겨요.</span></li>
        <li><strong>월요일에 결과가 나와요</strong><span>${esc(nextResultText())} AI 지수보다 많이 벌면 이겨요.</span></li>
      </ol>
    </section>
    <section class="sec">
      <form data-form="start">
        <div class="field">
          <label for="nick">닉네임</label>
          <input id="nick" name="nick" maxlength="12" autocomplete="nickname" placeholder="예: 순위탐험대" required>
        </div>
        <button class="btn block" type="submit">1,000만 원 받고 시작하기</button>
      </form>
      <p class="small muted" style="margin:12px 0 0">가입 없이 이 기기에 저장돼요.</p>
    </section>
    ${footer()}`;
  }

  /* ---------- 화면: 시장 ---------- */

  function weekStrip() {
    const now = new Date();
    const today = E.kstWeekday(now); // 0=일
    const order = [1, 2, 3, 4, 5, 6, 0];
    const names = ['일', '월', '화', '수', '목', '금', '토'];
    const pos = order.indexOf(today);
    return `<ol class="week-strip" aria-label="이번 주">
      ${order.map((d, i) => {
        const cls = [i < pos ? 'past' : '', i === pos ? 'today' : '', d === 0 ? 'measure' : ''].join(' ').trim();
        return `<li class="${cls}"${i === pos ? ' aria-current="date"' : ''}>${names[d]}<small>${d === 0 ? '측정' : i === pos ? '오늘' : '&nbsp;'}</small></li>`;
      }).join('')}
    </ol>`;
  }

  function assetCard(ctx, href) {
    const pf = ctx.pf;
    const v = pfValue(pf, ctx.w);
    const r = v / CFG.startCash - 1;
    const startW = weekIndex(pf.startWeek);
    const idx = indexReturn(startW, ctx.w);
    const alpha = r - idx;
    const inner = `<p class="asset-label">${ctx.mode === 'practice' ? '연습 자산' : esc(S.nick) + '님의 자산'}</p>
      <p class="asset-value num">${won(v)}</p>
      <div class="asset-meta"><span class="${sign(r)} num">${esc(pct(r, 2))}</span>
      <span class="chip-vs ${sign(alpha)} num">AI 지수보다 ${esc(pp(alpha, 2))}</span></div>`;
    return href ? `<a class="asset" href="${href}">${inner}</a>` : `<div class="asset">${inner}</div>`;
  }

  let moversTab = 'up';
  function moversList(ctx) {
    const L = M.listed(ctx.w).filter((s) => M.change(s, ctx.w) != null);
    L.sort((a, b) => M.change(b, ctx.w) - M.change(a, ctx.w));
    const pick = moversTab === 'up' ? L.slice(0, 5) : L.slice(-5).reverse();
    return pick.length ? `<ul class="list">${pick.map((s) => stockRow(ctx, s, { showCat: true })).join('')}</ul>` : '<p class="empty">이번 주는 비교할 지난주 시세가 없어요.</p>';
  }

  function catChange(key, w) {
    const prev = M.ranking(key, w - 1).filter((s) => s.ranks[w - 1] <= CFG.listTop);
    if (!prev.length || w < 1) return null;
    const rs = prev.map((s) => { const a = M.price(s, w - 1), b = M.price(s, w); return a && b ? b / a - 1 : 0; });
    return rs.reduce((a, b) => a + b, 0) / rs.length;
  }

  function marketSections(ctx) {
    const w = ctx.w;
    const open = M.openCategories(w);
    const themes = open.filter((c) => c.kind === 'theme');
    const core = open.filter((c) => c.kind !== 'theme');
    const bySector = new Map();
    for (const c of core) {
      if (!bySector.has(c.sector)) bySector.set(c.sector, []);
      bySector.get(c.sector).push(c);
    }
    const catRow = (c) => {
      const top = M.ranking(c.key, w)[0];
      const ch = catChange(c.key, w);
      return `<li><a class="row" href="${ctx.base}cat/${encodeURIComponent(c.key)}">
        <span class="avatar" aria-hidden="true">${esc(c.name.charAt(0))}</span>
        <span class="row-main"><span class="row-name">${esc(c.name)}</span><span class="row-sub">1위 ${esc(top ? top.name : '–')}</span></span>
        <span class="row-end">${ch == null ? '' : `<span class="row-chg">${changeText(ch)}</span>`}</span>
      </a></li>`;
    };
    return `
    ${themes.length ? `<section class="sec">
      <h2 class="sec-title">이번 주 테마 시장</h2>
      <p class="sec-sub">아무도 답을 모르는 시장이 매주 바뀌어 열려요.</p>
      <div class="chips">${themes.map((c) => {
        const top = M.ranking(c.key, w)[0];
        return `<a class="theme-chip" href="${ctx.base}cat/${encodeURIComponent(c.key)}"><strong>${esc(c.name)}</strong><span>1위 ${esc(top ? top.name : '–')}</span></a>`;
      }).join('')}</div>
    </section>` : ''}
    <section class="sec">
      <h2 class="sec-title">이번 주 많이 움직인 종목</h2>
      <div class="seg" role="group" aria-label="오른 종목, 내린 종목">
        <button type="button" data-action="movers" data-tab="up" aria-pressed="${moversTab === 'up'}">많이 오른</button>
        <button type="button" data-action="movers" data-tab="down" aria-pressed="${moversTab === 'down'}">많이 내린</button>
      </div>
      <div id="movers">${moversList(ctx)}</div>
    </section>
    <section class="sec">
      <h2 class="sec-title">업종</h2>
      ${[...bySector].map(([sec, cats]) => `<h3 class="sector-name">${esc(SECTOR_NAME.get(sec) || sec)}</h3><ul class="list">${cats.map(catRow).join('')}</ul>`).join('')}
    </section>`;
  }

  function viewMarket() {
    const ctx = liveCtx();
    const asOf = M.weeks[LAST];
    const hasPos = Object.keys(S.live.pos).length > 0;
    const status = ctx.canTrade
      ? `<p class="status-line"><span class="dot open" aria-hidden="true"></span><strong>지금 사고팔 수 있어요.</strong> ${isStale() ? `이번 주 결과가 아직 들어오지 않아 ${esc(weekDate(asOf))} 측정 시세로 거래해요.` : esc(nextResultText())}</p>`
      : `<p class="status-line"><span class="dot closed" aria-hidden="true"></span><strong>오늘은 휴장이에요.</strong> AI가 측정 중이에요. 결과는 내일 나와요.</p>`;
    return `${sampleNotice()}
    <section class="sec">
      <div class="week-head"><h1 class="week-name">이번 주 장</h1><span class="week-date">${esc(weekDate(asOf))} 측정</span></div>
      ${weekStrip()}
      ${status}
    </section>
    ${assetCard(ctx, '#/me')}
    ${hasPos ? '' : `<section class="sec"><h2 class="sec-title">첫 종목을 골라 보세요</h2><p class="sec-sub" style="margin:0">1,000만 원이 있어요. 아래 업종에서 AI가 자주 추천하는 브랜드를 찾아보세요. 한 종목에는 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지 담을 수 있어요.</p></section>`}
    ${marketSections(ctx)}
    ${footer()}
    ${tabbar('market')}`;
  }

  /* ---------- 화면: 업종 ---------- */

  function viewCategory(ctx, key) {
    const c = M.catByKey.get(key);
    if (!c) return viewNotFound(ctx);
    const w = ctx.w;
    const rank = M.ranking(key, w);
    const listed = rank.filter((s) => s.ranks[w] <= CFG.listTop);
    const held = (M.stocksByCat.get(key) || []).filter((s) => ctx.pf.pos[s.id] && !listed.includes(s));
    const ch = catChange(key, w);
    const open = M.isOpen(key, w);
    const gLink = !IS_SAMPLE ? `<p class="small" style="margin:14px 0 0"><a href="https://www.genrank.com/ko-kr/c/${encodeURIComponent(key)}" target="_blank" rel="noopener">GenRank.com에서 이 업종 전체 순위 보기</a></p>` : '';
    return `${topbar(c.name, true)}${sampleNotice()}
    <section class="sec">
      <div class="cat-meta"><span>${esc(SECTOR_NAME.get(c.sector) || '')} 분야${c.kind === 'theme' ? '<span class="badge">테마</span>' : ''}</span>
        ${ch != null ? `<span>상장 종목 평균 ${changeText(ch)}</span>` : ''}</div>
      ${c.question ? `<p class="ask"><small>AI에게 이렇게 물었어요</small>${esc(c.question)}</p>` : ''}
      ${!open ? `<p class="small" style="margin:12px 0 0;color:var(--warn);font-weight:600">이번 주에는 열리지 않은 테마 시장이에요. 가진 종목은 팔 수 있어요.</p>` : ''}
    </section>
    <section class="sec">
      <h2 class="sec-title">상장 종목 ${listed.length}개</h2>
      <p class="sec-sub">GenRank 순위 ${CFG.listTop}위까지 사고팔 수 있어요.</p>
      <ul class="list">${listed.map((s) => stockRow(ctx, s, { showRank: true, spark: true })).join('')}</ul>
      ${held.length ? `<h3 class="sector-name">순위권 밖으로 나간 내 종목</h3><ul class="list">${held.map((s) => stockRow(ctx, s, { showRank: true })).join('')}</ul>` : ''}
      ${gLink}
    </section>
    ${footer()}${tabbar(ctx.mode === 'live' ? 'market' : 'practice')}`;
  }

  /* ---------- 화면: 종목 ---------- */

  function aiOpinion(rate) {
    if (rate >= 0.5) return '자주 추천';
    if (rate >= 0.25) return '추천';
    if (rate >= 0.08) return '가끔 언급';
    return '거의 언급 안 함';
  }

  function aiPanel(s) {
    const m = DATA.ai[s.id];
    const trials = DATA.aiTrials[s.cat];
    if (!m || !trials) return '';
    const rows = DATA.models.map((mo, i) => ({ name: mo.name, rate: trials[i] ? m[i] / trials[i] : 0, mentions: m[i], trials: trials[i] }));
    const recommend = rows.filter((r) => r.rate >= 0.25).length;
    const rates = rows.map((r) => r.rate);
    const split = Math.max(...rates) - Math.min(...rates) >= 0.4;
    return `<section class="sec">
      <h2 class="sec-title">AI 큰손 ${rows.length}명의 의견</h2>
      <p class="ai-summary">${rows.length}명 중 ${recommend}명이 추천했어요.${split ? ' AI끼리 의견이 크게 갈려요.' : ''}</p>
      ${rows.map((r) => `<div class="ai-row">
        <span class="ai-who"><span class="ai-name">${esc(r.name)}</span><span class="ai-op${r.rate >= 0.25 ? ' yes' : ''}">${esc(aiOpinion(r.rate))}</span></span>
        <span class="meter" aria-hidden="true"><i style="width:${Math.min(100, r.rate * 100).toFixed(1)}%"></i></span>
        <span class="ai-pct num" aria-label="${esc(r.name)} 답변의 ${Math.round(r.rate * 100)}%에서 언급">${Math.round(r.rate * 100)}%</span>
      </div>`).join('')}
      <p class="small muted" style="margin:12px 0 0">최근 4주 동안 이 업종 질문에 AI가 답한 ${esc(num(rows[0].trials))}번 가운데 이 브랜드를 언급한 비율이에요. 출처: GenRank.com</p>
    </section>`;
  }

  function reportPanel(s) {
    const r = DATA.reports[s.id];
    if (!r) return '';
    return `<section class="sec">
      <h2 class="sec-title">AI가 한 말</h2>
      <blockquote class="quote">
        <p>${esc(r.text)}</p>
        <footer>${esc(MODEL_NAME.get(r.model) || r.model)}의 답변 중에서. 질문: ${esc(r.q)}</footer>
      </blockquote>
    </section>`;
  }

  function viewStock(ctx, id) {
    const s = M.stockById.get(id);
    if (!s) return viewNotFound(ctx);
    const w = ctx.w;
    const c = M.catByKey.get(s.cat);
    const p = M.price(s, w);
    const ch = M.change(s, w);
    const rank = s.ranks[w];
    const prevRank = w > 0 ? s.ranks[w - 1] : null;
    const share = M.share(s, w);
    const drift = M.expectedDrift(s, w);
    const listed = M.isListed(s, w);
    const pos = ctx.pf.pos[s.id];

    // 차트: 실전은 전체, 연습은 그 주까지만(미래가 보이면 안 됨)
    const series = [];
    for (let i = 0; i <= w; i++) {
      const v = M.price(s, i);
      if (v != null) series.push({ label: weekDate(M.weeks[i]), v, w: i });
    }

    const rankText = rank == null ? '순위권 밖' : `${rank}위`;
    const posHtml = pos ? (() => {
      const val = pos.qty * p;
      const r = val / pos.cost - 1;
      return `<section class="sec"><h2 class="sec-title">내가 가진 ${esc(s.name)}</h2>
        <dl class="hold">
          <div><dt>평가금액</dt><dd class="num">${won(val)}</dd></div>
          <div><dt>수익</dt><dd class="${sign(r)} num">${won(val - pos.cost)} (${esc(pct(r, 2))})</dd></div>
          <div><dt>수량</dt><dd class="num">${esc(qtyFmt(pos.qty))}주</dd></div>
          <div><dt>산 금액</dt><dd class="num">${won(pos.cost)}</dd></div>
        </dl></section>`;
    })() : '';

    let note = '';
    if (!ctx.canTrade) note = ctx.closedReason;
    else if (!listed) note = M.isOpen(s.cat, w) ? `GenRank ${CFG.listTop}위 밖이라 지금은 살 수 없어요.` : '이번 주에 열리지 않은 테마 시장이라 살 수 없어요.';
    const canBuy = ctx.canTrade && listed && p != null;
    const canSell = ctx.canTrade && !!pos && p != null;

    return `${topbar(s.name, true)}${sampleNotice()}
    <section class="stock-head">
      <p class="stock-cat">${esc(c.name)}${c.kind === 'theme' ? '<span class="badge">테마</span>' : ''}</p>
      <p class="stock-price num" id="big-price">${p != null ? won(p) : '–'}</p>
      <p class="stock-chg" id="big-chg">${ch == null ? '<span class="flat">이번 주 새로 상장</span>' : changeText(ch, 2) + `<span class="stock-when">지난주보다</span>`}</p>
    </section>
    ${series.length >= 2 ? `<div class="chart-wrap">
      ${chartSvg(series, { id: 'stock', label: s.name + ' 주간 시세', fmt: won })}
      <div class="chart-tools"><button class="link-btn small" data-action="toggle-table" aria-expanded="false" aria-controls="tbl">표로 보기</button></div>
      <div id="tbl" hidden>${chartTable(series.slice().reverse(), won, '시세')}</div>
    </div>` : ''}
    ${posHtml}
    <section class="sec">
      <h2 class="sec-title">이번 주 순위</h2>
      <dl class="facts">
        <div class="fact"><dt>순위</dt><dd class="num">${esc(rankText)}</dd></div>
        <div class="fact"><dt>지난주</dt><dd class="num">${prevRank != null ? esc(prevRank + '위') : rank != null ? '<small style="margin:0">새로 진입</small>' : '–'}</dd></div>
        <div class="fact"><dt>AI 점유율</dt><dd class="num">${share != null ? (share * 100).toFixed(1) + '<small>%</small>' : '–'}</dd></div>
      </dl>
      <p class="small muted" style="margin:10px 0 0">순위는 GenRank.com 그대로예요. AI 점유율은 GenRank 점수로 이 게임이 계산했어요.</p>
      <details class="explain">
        <summary>시세는 이렇게 정해져요</summary>
        <div class="explain-body">
          <p style="margin:0 0 8px">GenRank는 매주 AI ${N_AI}곳에 같은 질문을 하고, 답에 나온 브랜드에 점수를 매겨요. 이 게임은 그 점수가 업종 상위 50개 브랜드 점수 합에서 차지하는 비율(AI 점유율)로 시세를 계산해요.</p>
          <p style="margin:0 0 8px">시세 = ${esc(num(CFG.basePrice / 10000))}만 원 × {(AI 점유율 + ${esc((CFG.shareAdd * 100).toFixed(1))}%p) × 흐름 반영}<sup>업종 민감도</sup>, 호가 단위로 반올림</p>
          <div class="formula num">
            <div><span>AI 점유율</span><strong>${share != null ? (share * 100).toFixed(2) + '%' : '–'}</strong></div>
            <div><span>최근 흐름 반영</span><strong>${esc(pct(Math.exp(drift) - 1, 1))}</strong></div>
            <div><span>업종 민감도</span><strong>${esc(M.gammaOf(s.cat).toFixed(2))}</strong></div>
            <div><span>게임 시세</span><strong>${p != null ? won(p) : '–'}</strong></div>
          </div>
          <p style="margin:8px 0 0">GenRank 순위는 최근 4주를 합쳐 매겨요. 그래서 이미 보이는 흐름은 시세에 미리 넣었어요. 오르는 걸 보고 사면 늦어요. 아직 아무도 모르는 변화를 먼저 읽어야 벌어요.</p>
          <p style="margin:8px 0 0">업종마다 순위가 바뀌는 정도가 달라서, 한 주 움직임이 비슷해지도록 업종 민감도를 맞췄어요. 어느 업종을 골라도 공평하게요.</p>
          <p style="margin:8px 0 0">AI 점유율과 게임 시세는 이 게임이 계산한 값이에요. GenRank가 발표한 숫자가 아니에요.</p>
        </div>
      </details>
    </section>
    ${ctx.mode === 'live' ? aiPanel(s) + reportPanel(s) : `<section class="sec"><p class="small muted" style="margin:0">연습 중에는 지금 기준의 AI 의견과 답변을 숨겨요. 그 주에는 몰랐던 정보라서요.</p></section>`}
    ${footer()}
    <div class="cta-bar">
      ${note ? `<p class="cta-note">${esc(note)}</p>` : ''}
      ${pos ? `<button class="btn fall" data-action="trade" data-side="sell" data-id="${esc(s.id)}" ${canSell ? '' : 'disabled'}>팔기</button>` : ''}
      <button class="btn rise" data-action="trade" data-side="buy" data-id="${esc(s.id)}" ${canBuy ? '' : 'disabled'}>사기</button>
    </div>
    ${tabbar(ctx.mode === 'live' ? 'market' : 'practice')}`;
  }

  function afterStock(ctx, id) {
    const s = M.stockById.get(id);
    const svg = app.querySelector('[data-chart="stock"]');
    if (!s || !svg) return;
    const series = [];
    for (let i = 0; i <= ctx.w; i++) {
      const v = M.price(s, i);
      if (v != null) series.push({ label: weekDate(M.weeks[i]), v, w: i });
    }
    const big = document.getElementById('big-price');
    const chg = document.getElementById('big-chg');
    const orig = [big.innerHTML, chg.innerHTML];
    bindChart(svg, series, (i) => {
      if (i == null) { big.innerHTML = orig[0]; chg.innerHTML = orig[1]; return; }
      const pt = series[i];
      big.textContent = won(pt.v);
      const since = series[series.length - 1].v / pt.v - 1;
      chg.innerHTML = `<span class="muted">${esc(pt.label)} 주</span>${i === series.length - 1 ? '' : ` <span class="stock-when">그 뒤로</span> ${changeText(since, 1)}`}`;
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
      sheet.querySelector('form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const a = read();
        const res = isBuy ? E.buy(M, ctx.pf, id, a, w, Date.now()) : E.sell(M, ctx.pf, id, sellAll ? null : a, w, Date.now());
        if (!res.ok) { err.textContent = res.reason; return; }
        res.fill.week = M.weeks[w];
        delete res.fill.w;
        ctx.setPf(res.state);
        closeSheet();
        toast(`${s.name} ${won(res.fill.amount)}어치 ${isBuy ? '샀어요' : '팔았어요'}`);
        render();
      });
      setTimeout(() => input.focus(), 50);
    }, opener);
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
    if (!rows.length) return '<p class="empty">아직 가진 종목이 없어요.</p>';
    return `<ul class="list">${rows.map(({ s, val, r }) => `<li><a class="row" href="${ctx.base}stock/${encodeURIComponent(s.id)}">
      <span class="avatar" aria-hidden="true">${esc(s.name.trim().charAt(0))}</span>
      <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(M.catByKey.get(s.cat).name)}</span></span>
      <span class="row-end"><span class="row-price num">${won(val)}</span><span class="row-chg">${changeText(r, 2)}</span></span>
    </a></li>`).join('')}</ul>`;
  }

  function viewMe() {
    const ctx = liveCtx();
    const pf = S.live;
    const startW = weekIndex(pf.startWeek);
    const hist = valueHistory(pf, startW, LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v, w: p.w }));
    const txs = pf.tx.slice().reverse().slice(0, 30);
    return `${topbar('내 자산', false)}${sampleNotice()}
    ${assetCard(ctx, null)}
    ${hist.length >= 2 ? `<div class="chart-wrap">${chartSvg(hist, { id: 'asset', label: '내 자산', fmt: won })}</div>`
      : `<section class="sec"><p class="small muted" style="margin:0">${esc(weekDate(M.weeks[startW]))} 주에 시작했어요. 다음 결과가 나오면 자산 그래프가 그려져요.</p></section>`}
    <section class="sec">
      <h2 class="sec-title">가진 종목</h2>
      ${holdingsList(ctx)}
      <div class="row" style="min-height:52px"><span class="avatar" aria-hidden="true">₩</span><span class="row-main"><span class="row-name">현금</span></span><span class="row-end"><span class="row-price num">${won(pf.cash)}</span></span></div>
    </section>
    <section class="sec">
      <button class="btn block soft" data-action="share-live">${ICON.share}<span>내 수익률 공유하기</span></button>
    </section>
    <section class="sec">
      <h2 class="sec-title">거래 내역</h2>
      ${txs.length ? `<ul class="list">${txs.map((t) => {
        const s = M.stockById.get(t.id);
        return `<li class="row" style="grid-template-columns:1fr auto;min-height:52px"><span class="row-main"><span class="row-name">${esc(s ? s.name : t.id)} ${t.side === 'buy' ? '<span class="up">샀어요</span>' : '<span class="down">팔았어요</span>'}</span><span class="row-sub">${esc(weekDate(t.week))} 주, 1주 ${won(t.price)}</span></span><span class="row-end"><span class="row-price num">${won(t.amount)}</span></span></li>`;
      }).join('')}</ul>` : '<p class="empty">아직 거래가 없어요.</p>'}
    </section>
    <section class="sec">
      <button class="link-btn" data-action="reset-live">처음부터 다시 하기</button>
    </section>
    ${footer()}${tabbar('wallet')}`;
  }

  /* ---------- 연습 모드 ---------- */

  function practiceStartW() { return Math.max(1, LAST - CFG.practiceWeeks); }

  function viewPracticeIntro() {
    const s = practiceStartW();
    const weeks = LAST - s;
    return `${topbar('연습', false)}${sampleNotice()}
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
    ${footer()}${tabbar('practice')}`;
  }

  function viewPractice() {
    const P = S.practice;
    if (!P) return viewPracticeIntro();
    if (P.done) return viewPracticeResult();
    const ctx = practiceCtx();
    const s0 = weekIndex(P.startWeek);
    const step = ctx.w - s0 + 1;
    const total = LAST - s0;
    return `${topbar('연습', false)}${sampleNotice()}
    <section class="sec">
      <div class="week-head"><h1 class="week-name">${step}/${total}주차</h1><span class="week-date">${esc(weekDate(M.weeks[ctx.w]))} 주</span></div>
      <p class="status-line" style="margin-top:8px"><span class="dot open" aria-hidden="true"></span>이 주의 시세로 사고판 뒤 다음 주로 넘기세요.</p>
    </section>
    ${assetCard(ctx, null)}
    ${marketSections(ctx)}
    <section class="sec"><button class="link-btn" data-action="practice-quit">연습 그만하기</button></section>
    ${footer()}
    <div class="cta-bar"><button class="btn" data-action="practice-next">다음 주로 넘기기</button></div>
    ${tabbar('practice')}`;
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
      ${movers.length ? `<ul class="list reveal-list">${movers.map(({ s, r: x }) => `<li class="row" style="grid-template-columns:1fr auto"><span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(M.catByKey.get(s.cat).name)}</span></span><span class="row-end">${changeText(x, 2)}</span></li>`).join('')}</ul>` : '<p class="small muted" style="text-align:center">가진 종목이 없어서 자산이 그대로예요.</p>'}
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
    return `${topbar('연습 결과', false)}${sampleNotice()}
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
    ${footer()}${tabbar('practice')}`;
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

  function shareUrl() {
    return /^https?:/.test(location.protocol) ? location.origin + location.pathname : '';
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
  function placeToast() {
    if (sheetRoot.querySelector('.sheet')) { toastEl.style.top = '16px'; toastEl.style.bottom = 'auto'; return; }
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

  function viewNotFound(ctx) {
    return `${topbar('찾을 수 없어요', true)}<section class="sec"><p>이 종목이나 업종은 지금 데이터에 없어요.</p><a class="btn block" href="${ctx ? ctx.base : '#/'}">시장으로 가기</a></section>${tabbar('market')}`;
  }

  function route() {
    const h = location.hash.replace(/^#/, '') || '/';
    const parts = h.split('/').filter(Boolean).map(decodeURIComponent);
    return parts;
  }

  let lastHash = null;
  function render() {
    const parts = route();
    let html;
    let after = null;
    let hasCta = false;
    if (!S) {
      html = viewWelcome();
    } else if (parts[0] === 'practice') {
      if (parts[1] === 'cat' && S.practice && !S.practice.done) html = viewCategory(practiceCtx(), parts[2]);
      else if (parts[1] === 'stock' && S.practice && !S.practice.done) {
        const ctx = practiceCtx();
        html = viewStock(ctx, parts[2]);
        after = () => afterStock(ctx, parts[2]);
        hasCta = true;
      } else {
        html = viewPractice();
        hasCta = !!(S.practice && !S.practice.done);
      }
    } else if (parts[0] === 'me') {
      html = viewMe();
      after = () => bindChart(app.querySelector('[data-chart="asset"]'),
        valueHistory(S.live, weekIndex(S.live.startWeek), LAST).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v })), () => {});
    } else if (parts[0] === 'cat') {
      html = viewCategory(liveCtx(), parts[1]);
    } else if (parts[0] === 'stock') {
      const ctx = liveCtx();
      html = viewStock(ctx, parts[1]);
      after = () => afterStock(ctx, parts[1]);
      hasCta = true;
    } else {
      html = viewMarket();
    }
    app.innerHTML = html;
    app.classList.toggle('has-cta', hasCta);
    if (after) after();
    placeToast();
    if (location.hash !== lastHash) {
      window.scrollTo(0, 0);
      const h1 = app.querySelector('h1');
      if (h1 && lastHash !== null) { h1.setAttribute('tabindex', '-1'); h1.focus({ preventScroll: true }); }
      lastHash = location.hash;
    }
  }

  /* ---------- 동작 ---------- */

  app.addEventListener('submit', (ev) => {
    const f = ev.target.closest('form[data-form="start"]');
    if (!f) return;
    ev.preventDefault();
    const nick = f.nick.value.trim().slice(0, 12) || '투자자';
    S = { v: 1, nick, createdAt: new Date().toISOString(), live: E.newPortfolio(CFG, M.weeks[LAST]), practice: null, seenWeek: M.weeks[LAST] };
    save();
    toast(`${nick}님, 1,000만 원을 받았어요`);
    location.hash = '#/';
    render();
  });

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el) return;
    const a = el.dataset.action;
    if (a === 'back') { if (history.length > 1) history.back(); else location.hash = '#/'; }
    else if (a === 'movers') {
      moversTab = el.dataset.tab;
      const ctx = route()[0] === 'practice' ? practiceCtx() : liveCtx();
      document.getElementById('movers').innerHTML = moversList(ctx);
      app.querySelectorAll('[data-action="movers"]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.tab === moversTab)));
    } else if (a === 'trade') {
      const ctx = route()[0] === 'practice' ? practiceCtx() : liveCtx();
      openTrade(ctx, el.dataset.id, el.dataset.side, el);
    } else if (a === 'close-sheet') closeSheet();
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
        S.live = E.newPortfolio(CFG, M.weeks[LAST]);
        save();
        toast('1,000만 원으로 다시 시작해요');
        render();
      }
    }
  });

  window.addEventListener('hashchange', () => { closeSheet(); render(); });

  render();
  maybeReveal();
})();
