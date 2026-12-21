/*
 * 화면 그리기 (순수 함수). 브라우저(js/app.js)와 정적 페이지 만들기(tools/build_site.mjs)가 같은 코드를 씁니다.
 * DOM을 건드리지 않고 HTML 문자열만 돌려줍니다. 화면에 넣는 모든 글자는 esc()를 거칩니다(브랜드 이름 등은 외부 데이터).
 *
 * 주소
 *   첫 화면 ./            업종 c/{업종}/            종목 c/{업종}/{브랜드}/            질문 q/{질문}/
 *   내 자산·연습은 첫 화면의 #/me, #/practice (이 기기에만 있는 기록이라 따로 페이지를 만들지 않습니다)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Views = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // env: { DATA, CFG, E, M, root: 이 페이지에서 첫 화면까지의 상대 경로('./', '../../' …), fileMode: file://로 열었는지, now: () => Date }
  function create(env) {
    const { DATA, CFG, E, M } = env;
    const ROOT = env.root || './';
    const FILE = !!env.fileMode;
    const now = env.now || (() => new Date());
    // 서버와 함께 배포한 사이트인지 (window.SITE.api). 서버가 있으면 기록을 서버에 두고, 주간 순위표를 엽니다.
    const SERVER = !!env.server;
    const LAST = M.last;
    const IS_SAMPLE = DATA.source !== 'genrank';
    // 출처 문구. 예시 데이터를 GenRank.com의 결과처럼 보이게 하지 않습니다.
    const SRC = IS_SAMPLE ? '예시 데이터, 실제 GenRank.com 순위가 아니에요' : '출처: GenRank.com';
    const MODEL_NAME = new Map(DATA.models.map((x) => [x.id, x.name]));
    const SECTOR_NAME = new Map(DATA.sectors.map((x) => [x.key, x.name]));
    const N_AI = DATA.models.length;
    const QUESTIONS = DATA.questions || [];
    const QUESTION_BY_SLUG = new Map(QUESTIONS.map((q) => [q.slug, q]));

    /* ---------- 글자·숫자 ---------- */

    const esc = (v) => String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    // 반올림해서 0이 되면 부호를 붙이지 않습니다 ("-0원", "-0.00%"가 나오지 않게).
    const won = (n) => (Math.round(n) || 0).toLocaleString('ko-KR') + '원';
    const num = (n) => (Math.round(n) || 0).toLocaleString('ko-KR');
    const sign = (x) => (x > 0.00005 ? 'up' : x < -0.00005 ? 'down' : 'flat');
    const signedFixed = (v, d) => { const n = Number(v.toFixed(d)); return (n > 0 ? '+' : '') + (n === 0 ? 0 : n).toFixed(d); };
    const pct = (x, d = 1) => (x == null || isNaN(x) ? '–' : signedFixed(x * 100, d) + '%');
    const pp = (x, d = 1) => (x == null || isNaN(x) ? '–' : signedFixed(x * 100, d) + '%p');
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
    const measured = (w) => `${weekDate(M.weeks[w])} 주 측정`;

    /* ---------- 주소 ---------- */

    const dir = (p) => ROOT + p + (FILE ? 'index.html' : '');
    const slugOf = (s) => (s.slug != null ? String(s.slug) : s.id.slice(s.id.indexOf(':') + 1));
    const link = {
      home: () => dir(''),
      me: () => dir('') + '#/me',
      practice: () => dir('') + '#/practice',
      rank: () => dir('') + '#/rank',
      cat: (key) => dir(`c/${encodeURIComponent(key)}/`),
      stock: (s) => dir(`c/${encodeURIComponent(s.cat)}/${encodeURIComponent(slugOf(s))}/`),
      question: (slug) => dir(`q/${encodeURIComponent(slug)}/`),
      start: (next) => dir('') + (next ? `?next=${encodeURIComponent(next)}` : '') + '#start',
      // 사이트 안의 경로 (정적 페이지 파일 위치, sitemap)
      paths: {
        cat: (key) => `c/${key}/`,
        stock: (s) => `c/${s.cat}/${slugOf(s)}/`,
        question: (slug) => `q/${slug}/`,
      },
    };
    // 연습 모드는 첫 화면 안에서만 움직입니다(#/practice/...).
    const catHref = (ctx, key) => (ctx.mode === 'practice' ? `#/practice/cat/${encodeURIComponent(key)}` : link.cat(key));
    const stockHref = (ctx, s) => (ctx.mode === 'practice' ? `#/practice/stock/${encodeURIComponent(s.id)}` : link.stock(s));

    // GenRank.com 원래 페이지 (실제 데이터일 때만. 예시 데이터의 브랜드는 GenRank에 없습니다)
    const G = CFG.genrankLinks || {};
    const fill = (tpl, v) => (tpl ? tpl.replace(/\{(\w+)\}/g, (m, k) => encodeURIComponent(v[k] == null ? '' : v[k])) : null);
    const genrank = {
      home: 'https://www.genrank.com',
      cat: (key) => (IS_SAMPLE ? null : fill(G.cat, { key })),
      brand: (s) => (IS_SAMPLE || !s.slug ? null : fill(G.brand, { slug: s.slug })),
      question: (slug) => (IS_SAMPLE ? null : fill(G.question, { slug })),
    };
    const outLink = (href, text) => (href ? `<a class="out" href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>` : '');

    /* ---------- 지금이 어떤 장인가 ---------- */

    const isStale = () => M.weeks[LAST] < E.expectedWeek(CFG, now());
    function nextResultText() {
      if (isStale()) return '새 결과는 들어오는 대로 보여 드려요.';
      return `다음 결과는 ${md(addDays(M.weeks[LAST], 8))} 월요일에 나와요.`;
    }
    const isClosed = () => E.isClosed(CFG, now());
    const CLOSED_REASON = '일요일은 AI가 측정하는 날이라 휴장이에요. 월요일에 결과가 나와요.';
    // 서버가 있으면(순위가 있으면) 새 결과가 늦을 때 거래를 멈춥니다. GenRank.com에서 새 순위를 먼저 보고 지난 시세로 사지 못하게.
    const STALE_REASON = '이번 주 측정 결과를 받는 중이라 거래를 잠시 멈췄어요. 결과가 들어오면 바로 열려요.';
    const tradeStopped = () => isClosed() || (SERVER && isStale());

    // 기록 없이 둘러보는 사람: 최신 주, 살 수는 없고 시작하기로 안내
    function guestCtx() {
      return { mode: 'guest', w: LAST, pf: null, nick: null, canTrade: false, closedReason: '' };
    }

    /* ---------- 공통 조각 ---------- */

    const ICON = {
      back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
      market: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19h16"/><path d="M6 15l4-4 3 3 5-6"/></svg>',
      wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="6" width="17" height="13" rx="3"/><path d="M16 12.5h2"/><path d="M6 6l9-3 1.5 3"/></svg>',
      practice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/></svg>',
      rank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 20h17"/><path d="M5 20v-6h4.5v6"/><path d="M9.5 20V8h5v12"/><path d="M14.5 20v-9H19v9"/></svg>',
      logo: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#15171c"/><path d="M7 21l6-6 4 4 8-9" fill="none" stroke="#e0323c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
    };

    // back: 위 단계 페이지 주소. 자바스크립트가 없어도 동작하도록 링크로 둡니다.
    // crumbs: [{ href, label }] 지금 화면의 상위 경로. PC에서만 제목 위에 보입니다 (휴대폰은 뒤로 버튼).
    function topbar(title, back, crumbs) {
      const trail = crumbs && crumbs.length
        ? `<nav class="crumbs" aria-label="현재 위치"><ol>${crumbs.map((c) => `<li><a href="${esc(c.href)}">${esc(c.label)}</a></li>`).join('')}</ol></nav>`
        : '';
      return `<header class="topbar${trail ? ' has-crumbs' : ''}">
        ${back ? `<a class="icon-btn" href="${esc(back)}" aria-label="뒤로">${ICON.back}</a>` : ''}
        <h1>${esc(title)}</h1>${trail}
      </header>`;
    }

    // 휴대폰: 아래 탭 막대. PC(1024px 이상): 왼쪽 메뉴 (로고는 PC에서만 보입니다)
    function tabbar(active) {
      const tab = (href, key, label) => `<a href="${esc(href)}" ${active === key ? 'aria-current="page"' : ''}>${ICON[key]}<span>${label}</span></a>`;
      // tab-foot은 PC 왼쪽 메뉴 아래에만 보입니다. 자산 칸(data-slot)은 app.js가 그린 뒤에 채웁니다.
      const src = IS_SAMPLE
        ? '<p class="tab-src">화면 확인용 예시 데이터</p>'
        : `<p class="tab-src">출처 <a href="https://www.genrank.com" target="_blank" rel="noopener">GenRank.com</a><br>${esc(measured(LAST))}</p>`;
      return `<nav class="tabbar" aria-label="메뉴"><a class="tab-brand" href="${esc(link.home())}">${ICON.logo}<span>AI 브랜드 증시</span></a>${tab(link.home(), 'market', '시장')}${tab(link.me(), 'wallet', '내 자산')}${SERVER ? tab(link.rank(), 'rank', '순위') : ''}${tab(link.practice(), 'practice', '연습')}
        <div class="tab-foot"><div data-slot="side-asset"></div>${src}</div></nav>`;
    }

    // PC 왼쪽 메뉴의 내 자산 요약. 시작 전이면 시작 안내.
    function sideAsset(ctx) {
      if (!ctx || !ctx.pf) {
        return `<a class="side-asset" href="${esc(link.start(''))}"><span class="side-label">아직 시작 전이에요</span><strong>가상 돈 1,000만 원 받기</strong></a>`;
      }
      const v = pfValue(ctx.pf, ctx.w);
      const r = v / CFG.startCash - 1;
      return `<a class="side-asset" href="${esc(link.me())}"><span class="side-label">${esc(ctx.nick)}님의 자산</span>
        <strong class="num">${won(v)}</strong><span class="${sign(Number((r * 100).toFixed(2)) / 100)} num">${esc(pct(r, 2))}</span></a>`;
    }

    // PC에서 두 칸으로 나눌 묶음. 휴대폰에서는 묶음이 없는 것처럼(display: contents) a, b 순서대로 이어집니다.
    // mod: 'wide-b'면 오른쪽 칸이 더 넓습니다.
    function cols(a, b, mod) {
      return `<div class="cols${mod ? ' ' + mod : ''}"><div class="col-a">${a}</div><div class="col-b">${b}</div></div>`;
    }

    function sampleNotice() {
      return IS_SAMPLE ? '<p class="notice" role="note">예시 데이터예요. 실제 GenRank 순위가 아니에요.</p>' : '';
    }

    function footer() {
      const src = IS_SAMPLE
        ? '<p>지금은 화면 확인용 예시 데이터예요. 실제로는 GenRank.com API에서 받은 데이터를 써요.</p>'
        : `<p>출처: <a href="https://www.genrank.com" target="_blank" rel="noopener">GenRank.com</a> (${esc(measured(LAST))})</p>`;
      return `<footer class="foot">${src}
        <p>게임 시세와 수익률은 GenRank.com의 순위와 점수로 이 게임이 계산한 가상의 값이에요. GenRank.com이 발표한 숫자가 아니고, GenRank.com은 이 게임이나 어떤 브랜드와도 제휴하거나 보증하지 않아요.</p>
        <p>가상 돈으로만 하는 무료 게임이에요. 현금이나 상품으로 바꿀 수 없고, 투자 권유가 아니에요. ${SERVER ? '기록은 닉네임과 함께 서버에 저장돼요. 이메일이나 전화번호는 받지 않아요.' : '기록은 이 기기에만 저장되고, 내 자산에서 다른 기기로 옮길 수 있어요.'}</p>
        ${CFG.repoUrl ? `<p>시세 규칙과 밸런스 검증: <a href="${esc(CFG.repoUrl)}" target="_blank" rel="noopener">GitHub 저장소</a></p>` : ''}
      </footer>`;
    }

    function changeText(x, d = 1) {
      const r = Number((x * 100).toFixed(d)) / 100; // 보이는 숫자가 0이면 화살표·색도 없음
      return `<span class="${sign(r)} num">${arrow(r)} ${esc(pct(x, d))}</span>`;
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
      return `<li><a class="row${opts.spark ? ' with-spark' : ''}" href="${esc(stockHref(ctx, s))}">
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

    /* ---------- 차트 (종목 시세, 자산) ---------- */

    // 차트는 놓일 자리의 실제 폭으로 그려서 글씨가 늘거나 줄지 않게 합니다.
    // 휴대폰과 미리 그린 HTML(Node)은 360. PC(1024px 이상)는 왼쪽 칸(두 칸 중 60%)에서 판 안쪽 여백 20px씩을 뺀 폭.
    function chartWidth() {
      if (typeof window === 'undefined' || !window.matchMedia || !window.matchMedia('(min-width: 1024px)').matches) return 360;
      const el = document.querySelector('.app');
      if (!el) return 360;
      const cs = getComputedStyle(el);
      const content = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      return Math.max(320, Math.min(640, Math.round((content - 20) * 0.6 - 40)));
    }

    // 차트 좌표: 그리기와 손가락 반응(app.js bindChart)이 같은 계산을 씁니다.
    // 오른쪽 padR은 가격 눈금 자리, 아래 padB는 날짜 눈금 자리.
    function chartGeom(series, W = 360) {
      const H = W >= 460 ? 240 : 190, padT = 24, padB = 46, padX = 10, padR = W >= 460 ? 60 : 50;
      const n = series.length;
      const vals = series.map((p) => p.v);
      const lo = Math.min(...vals);
      const hi = Math.max(...vals);
      const span = hi - lo || hi * 0.05 || 1;
      const plotW = W - padX - padR;
      const x = (i) => padX + (n === 1 ? plotW / 2 : (i / (n - 1)) * plotW);
      const ix = (px) => (n === 1 ? 0 : Math.round(((px - padX) / plotW) * (n - 1)));
      const y = (v) => padT + (1 - (v - (lo - span * 0.06)) / (span * 1.12)) * (H - padT - padB);
      return { W, H, padT, padB, padX, padR, plotW, vals, lo, hi, span, x, y, ix, base: H - 24 };
    }

    // 눈금 간격: 1, 2, 2.5, 5 × 10의 거듭제곱 중 count칸이 되는 값
    function niceStep(span, count) {
      const raw = span / count;
      const mag = Math.pow(10, Math.floor(Math.log10(raw)));
      for (const m of [1, 2, 2.5, 5, 10]) if (m * mag >= raw) return m * mag;
      return 10 * mag;
    }
    const tickText = (v, step) => (v >= 1e5
      ? (v / 1e4).toLocaleString('ko-KR', { maximumFractionDigits: step < 1e4 ? 1 : 0 }) + '만'
      : v.toLocaleString('ko-KR', { maximumFractionDigits: step < 1 ? 1 : 0 }));
    const shortDate = (label) => String(label).replace(/(\d+)월 (\d+)일/, '$1.$2');

    const CHART_INK = {
      light: { grid: '#eef0f4', axis: '#e7e9ee', text: '#6a707c', cross: '#15171c', ring: '#fff', up: 'var(--rise)', down: 'var(--fall)', fill: 0.07 },
      dark: { grid: 'rgba(255,255,255,0.08)', axis: 'rgba(255,255,255,0.18)', text: 'rgba(255,255,255,0.62)', cross: '#fff', ring: '#15171c', up: '#ff7378', down: '#76a0ff', fill: 0.1 },
    };

    function chartSvg(series, opts) {
      const g = chartGeom(series, opts.w || chartWidth());
      const { W, H, padX, padR, plotW, vals, lo, hi, x, y } = g;
      const ink = CHART_INK[opts.dark ? 'dark' : 'light'];
      const n = series.length;
      const last = n - 1;
      const col = vals[last] >= vals[0] ? ink.up : ink.down;
      const pts = series.map((p, i) => `${x(i).toFixed(1)},${y(p.v).toFixed(1)}`);
      const d = 'M' + pts.join('L');
      const area = n > 1 ? `M${x(0).toFixed(1)},${g.base}L${pts.join('L')}L${x(last).toFixed(1)},${g.base}Z` : '';

      // 가로 눈금선과 오른쪽 가격
      let grid = '';
      if (hi > lo) {
        const step = niceStep(hi - lo, 3);
        for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) {
          const yy = y(v).toFixed(1);
          grid += `<line x1="${padX}" x2="${W - padR + 6}" y1="${yy}" y2="${yy}" stroke="${ink.grid}" stroke-width="1"/>`
            + `<text x="${W - 2}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${ink.text}">${esc(tickText(v, step))}</text>`;
        }
      }
      // 아래 날짜: 자리만큼만, 처음과 마지막은 늘 보이게
      const maxLabels = Math.max(2, Math.floor(plotW / 58));
      const every = Math.max(1, Math.ceil(last / (maxLabels - 1)));
      const idx = [];
      for (let i = 0; i <= last; i += every) idx.push(i);
      if (idx[idx.length - 1] !== last) { if (last - idx[idx.length - 1] < every * 0.6) idx.pop(); idx.push(last); }
      const ticks = n > 1 ? idx.map((i) => {
        const anchor = i === 0 ? 'start' : i === last ? 'end' : 'middle';
        return `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${g.base}" y2="${g.base + 4}" stroke="${ink.axis}" stroke-width="1"/>`
          + `<text x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="${anchor}" font-size="11" fill="${ink.text}">${esc(shortDate(series[i].label))}</text>`;
      }).join('') : '';

      const label = (i, v, above) => {
        const tx = x(i);
        const anchor = tx < 80 ? 'start' : tx > padX + plotW - 70 ? 'end' : 'middle';
        const ty = above ? y(v) - 9 : y(v) + 17;
        return `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="11" font-weight="600" fill="${ink.text}">${above ? '최고' : '최저'} ${esc(opts.fmt(v))}</text>`;
      };
      return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-roledescription="차트"
          aria-label="${esc(opts.label)}. ${esc(series[0].label)} ${esc(opts.fmt(vals[0]))}에서 ${esc(series[last].label)} ${esc(opts.fmt(vals[last]))}. 방향키로 주마다 값을 볼 수 있어요."
          data-chart="${esc(opts.id)}">
        ${grid}
        <line x1="${padX}" x2="${W - padR + 6}" y1="${g.base}" y2="${g.base}" stroke="${ink.axis}" stroke-width="1"/>
        ${ticks}
        ${area ? `<path d="${area}" fill="${col}" fill-opacity="${ink.fill}" stroke="none"/>` : ''}
        <path d="${d}" fill="none" stroke="${col}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        ${n > 2 && hi !== lo ? label(vals.indexOf(hi), hi, true) + label(vals.indexOf(lo), lo, false) : ''}
        <circle cx="${x(last).toFixed(1)}" cy="${y(vals[last]).toFixed(1)}" r="4.5" fill="${col}" stroke="${ink.ring}" stroke-width="2"/>
        <g class="cross" visibility="hidden">
          <line y1="${g.padT - 10}" y2="${g.base}" stroke="${ink.cross}" stroke-width="1"/>
          <circle r="5" fill="${col}" stroke="${ink.ring}" stroke-width="2"/>
        </g>
      </svg>`;
    }

    function chartTable(series, fmt, head) {
      return `<table class="data-table"><thead><tr><th>주</th><th>${esc(head)}</th></tr></thead><tbody>
        ${series.map((p) => `<tr><td>${esc(p.label)}</td><td class="num">${esc(fmt(p.v))}</td></tr>`).join('')}
      </tbody></table>`;
    }

    function priceSeries(s, w) {
      const series = [];
      for (let i = 0; i <= w; i++) {
        const v = M.price(s, i);
        if (v != null) series.push({ label: weekDate(M.weeks[i]), v, w: i });
      }
      return series;
    }

    /* ---------- AI 지수 ---------- */

    function indexSeries(w) {
      const out = [];
      for (let i = 0; i <= w; i++) out.push({ label: weekDate(M.weeks[i]), v: M.indexLevel(i) });
      return out;
    }
    const idxFmt = (v) => v.toLocaleString('ko-KR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    // 시장 첫머리의 어두운 판: 이기고 지는 기준인 AI 지수
    function indexPanel(ctx) {
      const w = ctx.w;
      const series = indexSeries(w);
      const r = w > 0 ? M.indexReturn(w) : null;
      return `<section class="index-panel" aria-labelledby="idx-title">
        <div class="idx-head"><h2 id="idx-title">AI 지수</h2><span>${esc(measured(w))}</span></div>
        <p class="idx-value num" id="idx-value">${idxFmt(series[w].v)}</p>
        <p class="idx-chg" id="idx-chg">${r == null ? '<span>첫 주</span>' : changeText(r, 2) + '<span class="stock-when">지난주보다</span>'}</p>
        ${series.length >= 2 ? `<div class="idx-chart">${chartSvg(series, { id: 'index', label: 'AI 지수 주간 흐름', fmt: idxFmt, dark: true })}</div>` : ''}
        <p class="idx-note">지난주 상장 종목을 같은 금액씩 샀을 때의 값이에요. ${esc(weekDate(M.weeks[0]))} 주를 1,000으로 잡고 GenRank.com 순위로 이 게임이 계산했어요. 내 수익률이 이 지수보다 높으면 이겨요.</p>
      </section>`;
    }

    /* ---------- 자산 ---------- */

    const pfValue = (pf, w) => E.totalValue(M, pf, w);
    const weekIndex = (wk) => { const i = M.weeks.indexOf(wk); return i < 0 ? 0 : i; };
    const indexReturn = (fromW, toW) => M.indexLevel(toW) / M.indexLevel(fromW) - 1;

    function assetCard(ctx, href) {
      const pf = ctx.pf;
      const v = pfValue(pf, ctx.w);
      const r = v / CFG.startCash - 1;
      const idx = indexReturn(weekIndex(pf.startWeek), ctx.w);
      const alpha = r - idx;
      const inner = `<p class="asset-label">${ctx.mode === 'practice' ? '연습 자산' : esc(ctx.nick) + '님의 자산'}</p>
        <p class="asset-value num">${won(v)}</p>
        <div class="asset-meta"><span class="${sign(r)} num">${esc(pct(r, 2))}</span>
        <span class="chip-vs ${sign(alpha)} num">AI 지수보다 ${esc(pp(alpha, 2))}</span></div>`;
      return href ? `<a class="asset" href="${esc(href)}">${inner}</a>` : `<div class="asset">${inner}</div>`;
    }

    /* ---------- 화면: 시장 ---------- */

    function weekStrip() {
      const today = E.kstWeekday(now()); // 0=일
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

    function moversList(ctx, tab) {
      const L = M.listed(ctx.w).filter((s) => M.change(s, ctx.w) != null);
      L.sort((a, b) => M.change(b, ctx.w) - M.change(a, ctx.w));
      const pick = tab === 'down' ? L.slice(-5).reverse() : L.slice(0, 5);
      return pick.length ? `<ul class="list">${pick.map((s) => stockRow(ctx, s, { showCat: true })).join('')}</ul>` : '<p class="empty">이번 주는 비교할 지난주 시세가 없어요.</p>';
    }

    function catChange(key, w) {
      if (w < 1) return null;
      const prev = M.ranking(key, w - 1).filter((s) => s.ranks[w - 1] <= CFG.listTop);
      if (!prev.length) return null;
      const rs = prev.map((s) => { const a = M.price(s, w - 1), b = M.price(s, w); return a && b ? b / a - 1 : 0; });
      return rs.reduce((a, b) => a + b, 0) / rs.length;
    }

    // 시장 화면에 쓸 값: 이번 주 열린 테마 업종, 분야별 기본 업종, 업종 줄 그리기
    function marketPre(ctx) {
      const w = ctx.w;
      const open = M.openCategories(w);
      const themes = open.filter((c) => c.kind === 'theme');
      const core = open.filter((c) => c.kind !== 'theme');
      const bySector = new Map();
      for (const c of core) {
        if (!bySector.has(c.sector)) bySector.set(c.sector, []);
        bySector.get(c.sector).push(c);
      }
      const chOf = new Map(core.map((c) => [c.key, catChange(c.key, w)]));
      const maxAbs = Math.max(0.0001, ...[...chOf.values()].filter((v) => v != null).map(Math.abs));
      const catRow = (c) => {
        const top = M.ranking(c.key, w)[0];
        const ch = chOf.has(c.key) ? chOf.get(c.key) : catChange(c.key, w);
        const bar = ch == null ? '' : `<span class="chg-bar" aria-hidden="true"><i class="${ch >= 0 ? 'up' : 'down'}" style="width:${(Math.abs(ch) / maxAbs * 50).toFixed(1)}%"></i></span>`;
        return `<li><a class="row" href="${esc(catHref(ctx, c.key))}">
          <span class="avatar" aria-hidden="true">${esc(c.name.charAt(0))}</span>
          <span class="row-main"><span class="row-name">${esc(c.name)}</span><span class="row-sub">1위 ${esc(top ? top.name : '–')}</span></span>
          <span class="row-end">${bar}${ch == null ? '' : `<span class="row-chg">${changeText(ch)}</span>`}</span>
        </a></li>`;
      };
      return { themes, bySector, catRow, w };
    }

    function marketSections(ctx, tab) {
      const p = marketParts(ctx, tab);
      return p.themes + p.movers + p.cats;
    }

    // 시장 화면 조각: 테마 시장, 많이 움직인 종목, 업종 목록 (PC에서 칸을 나눠 담습니다)
    function marketParts(ctx, tab) {
      const { themes, bySector, catRow, w } = marketPre(ctx);
      return {
        themes: themes.length ? `<section class="sec">
        <h2 class="sec-title">이번 주 테마 시장</h2>
        <p class="sec-sub">철학이나 야생동물처럼 정답을 아는 사람이 없는 업종이 매주 바뀌어 열려요.</p>
        <div class="chips">${themes.map((c) => {
          const top = M.ranking(c.key, w)[0];
          return `<a class="theme-chip" href="${esc(catHref(ctx, c.key))}"><strong>${esc(c.name)}</strong><span>1위 ${esc(top ? top.name : '–')}</span></a>`;
        }).join('')}</div>
      </section>` : '',
        movers: `<section class="sec">
        <h2 class="sec-title">이번 주 많이 움직인 종목</h2>
        <div class="seg" role="group" aria-label="오른 종목, 내린 종목">
          <button type="button" data-action="movers" data-tab="up" aria-pressed="${tab !== 'down'}">많이 오른</button>
          <button type="button" data-action="movers" data-tab="down" aria-pressed="${tab === 'down'}">많이 내린</button>
        </div>
        <div id="movers">${moversList(ctx, tab)}</div>
        <p class="small muted" style="margin:8px 0 0">${esc(measured(w))}</p>
      </section>`,
        cats: `<section class="sec">
        <h2 class="sec-title">업종</h2>
        ${bySector.size ? [...bySector].map(([sec, cats]) => `<h3 class="sector-name">${esc(SECTOR_NAME.get(sec) || sec)}</h3><ul class="list">${cats.map(catRow).join('')}</ul>`).join('')
          : '<p class="empty">이번 주에 열린 업종이 없어요. 새 측정 결과가 들어오면 다시 열려요.</p>'}
      </section>`,
      };
    }

    function statusLine() {
      const asOf = M.weeks[LAST];
      if (isClosed()) return '<p class="status-line"><span class="dot closed" aria-hidden="true"></span><strong>오늘은 휴장이에요.</strong> AI가 측정 중이에요. 결과는 내일 나와요.</p>';
      if (SERVER && isStale()) return `<p class="status-line"><span class="dot closed" aria-hidden="true"></span><strong>거래를 잠시 멈췄어요.</strong> 이번 주 측정 결과를 받는 중이에요. 들어오면 바로 열려요.</p>`;
      return `<p class="status-line"><span class="dot open" aria-hidden="true"></span><strong>지금 사고팔 수 있어요.</strong> ${isStale() ? `이번 주 결과가 아직 들어오지 않아 ${esc(weekDate(asOf))} 측정 시세로 거래해요.` : esc(nextResultText())}</p>`;
    }

    // 처음 온 사람: 무엇을 하는 서비스인지, 누가 언제 여는지, 시작하기, 그리고 이번 주 시장
    function viewHomeGuest(opts = {}) {
      const ctx = guestCtx();
      return `${sampleNotice()}
      <section class="intro">
        <h1>AI가 추천하는 브랜드에 투자하는 가상 증시</h1>
        <p>AI ${N_AI}곳이 매주 같은 질문에 답해요. 답에 자주 나오는 브랜드일수록 값이 올라요. 다음 주에 AI가 어떤 브랜드를 더 말할지 먼저 읽는 사람이 이겨요.</p>
      </section>
      ${cols(`<section class="sec">
        <h2 class="sec-title">이렇게 해요</h2>
        <ol class="steps">
          <li><strong>월요일부터 토요일까지 브랜드를 사요</strong><span>가상 돈 1,000만 원으로 시작해요. 금액만 정하면 돼요.</span></li>
          <li class="measure"><strong>일요일에는 AI가 측정해요</strong><span>이날은 휴장이에요. AI ${N_AI}곳의 답을 모아 순위를 다시 매겨요.</span></li>
          <li><strong>월요일 아침에 결과를 확인해요</strong><span>${esc(nextResultText())} 내 수익률이 AI 지수(상장 종목 평균)보다 높으면 이겨요.</span></li>
        </ol>
        <p class="small" style="margin:14px 0 0;color:var(--ink-2)">AI 추천 순위표는 한 번 보면 끝이에요. 내 판단을 걸어 두면 매주 결과를 다시 보게 되고, AI가 브랜드를 어떻게 고르는지 감이 생겨요.</p>
      </section>
      <section class="sec" id="start">
        <form data-form="start">
          <div class="field">
            <label for="nick">닉네임</label>
            <input id="nick" name="nick" maxlength="12" autocomplete="nickname" placeholder="예: 순위탐험대" required>
          </div>
          <button class="btn block" type="submit">1,000만 원 받고 시작하기</button>
          <p class="form-error" id="start-err" role="alert"></p>
        </form>
        <p class="small muted" style="margin:12px 0 0">${SERVER
          ? '가입 없이 닉네임만으로 시작해요. 기록은 서버에 저장되고, 닉네임은 주간 순위표에 보여요(내 자산에서 숨길 수 있어요).'
          : '가입 없이 이 기기에 저장돼요.'}${opts.next ? ' 시작하면 보던 종목으로 돌아가요.' : ''}</p>
        ${SERVER ? '<p class="small" style="margin:10px 0 0">다른 기기에서 하던 기록이 있나요? <button class="link-btn small" type="button" data-action="pair-in">연결 코드로 이어 하기</button></p>' : ''}
      </section>`, `<section class="sec">
        <div class="week-head"><h2 class="week-name">이번 주 장</h2><span class="week-date">${esc(measured(LAST))}</span></div>
        ${statusLine()}
      </section>
      ${indexPanel(ctx)}
      ${marketSections(ctx, opts.tab)}
      ${maker()}`, 'wide-b stick-a')}
      ${footer()}
      ${tabbar('market')}`;
    }

    // 만든 사람의 관점: 왜 이렇게 만들었는지 (화면에서 확인할 수 있어야 점수가 됩니다)
    function maker() {
      return `<section class="sec maker">
        <h2 class="sec-title">만든 사람이 정한 규칙</h2>
        <p>순위표를 다시 그리는 대신, 순위가 움직이는 방향에 내 판단을 걸어 보는 시장을 만들었어요. 그래서 공정함을 가장 먼저 따졌어요.</p>
        <ul class="plain">
          <li>지난주 오른 종목 사기, 1위만 사기처럼 누구나 아는 공식으로는 이길 수 없게 시세를 맞췄어요. 증시 연구에서 시험된 공식 40가지로 매주 검사해요.</li>
          <li>업종마다 한 주 움직임이 비슷하도록 맞춰서, 어느 업종을 골라도 공평해요.</li>
          <li>돈을 걸지 않아요. 순위는 그 주 수익률로만 매기고 거래 횟수는 보지 않아서, 거래를 많이 하라고 부추기지 않아요.</li>
        </ul>
      </section>`;
    }

    function viewMarket(ctx, tab) {
      const hasPos = Object.keys(ctx.pf.pos).length > 0;
      const mp = marketParts(ctx, tab);
      return `${sampleNotice()}
      ${cols(`<section class="sec">
        <div class="week-head"><h1 class="week-name">이번 주 장</h1><span class="week-date">${esc(measured(LAST))}</span></div>
        ${weekStrip()}
        ${statusLine()}
      </section>
      ${indexPanel(ctx)}
      ${assetCard(ctx, link.me())}
      ${hasPos ? '' : `<section class="sec"><h2 class="sec-title">첫 종목을 골라 보세요</h2><p class="sec-sub" style="margin:0">1,000만 원이 있어요. 업종에서 AI가 자주 추천하는 브랜드를 찾아보세요. 한 종목에는 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지 담을 수 있어요.</p></section>`}
      ${mp.movers}`, mp.themes + mp.cats)}
      ${footer()}
      ${tabbar('market')}`;
    }

    function viewNotFound(ctx) {
      const home = ctx && ctx.mode === 'practice' ? '#/practice' : link.home();
      return `${topbar('찾을 수 없어요', home)}<section class="sec"><p>이 종목이나 업종은 지금 데이터에 없어요. 순위권 밖으로 나갔거나 주소가 바뀌었을 수 있어요.</p><a class="btn block" href="${esc(home)}">시장으로 가기</a></section>${tabbar('market')}`;
    }

    /* ---------- 화면: 업종 ---------- */

    function questionsOf(key) {
      return QUESTIONS.filter((q) => q.cat === key);
    }

    function viewCategory(ctx, key) {
      const c = M.catByKey.get(key);
      if (!c) return viewNotFound(ctx);
      const w = ctx.w;
      const rank = M.ranking(key, w);
      const listed = rank.filter((s) => s.ranks[w] <= CFG.listTop);
      const held = ctx.pf ? (M.stocksByCat.get(key) || []).filter((s) => ctx.pf.pos[s.id] && !listed.includes(s)) : [];
      const ch = catChange(key, w);
      const open = M.isOpen(key, w);
      const back = ctx.mode === 'practice' ? '#/practice' : link.home();
      const qs = ctx.mode === 'practice' ? [] : questionsOf(key);
      return `${topbar(c.name, back, [{ href: back, label: ctx.mode === 'practice' ? '연습' : '시장' }])}${sampleNotice()}
      ${cols(`<section class="sec">
        <div class="cat-meta"><span>${esc(SECTOR_NAME.get(c.sector) || '')} 분야${c.kind === 'theme' ? '<span class="badge">테마</span>' : ''}</span>
          ${ch != null ? `<span>상장 종목 평균 ${changeText(ch)}</span>` : ''}</div>
        ${c.question ? `<p class="ask"><small>AI에게 이렇게 물었어요</small>${esc(c.question)}</p>` : ''}
        ${!open ? '<p class="small" style="margin:12px 0 0;color:var(--warn);font-weight:600">이번 주에는 열리지 않은 테마 시장이에요. 가진 종목은 팔 수 있어요.</p>' : ''}
      </section>
      <section class="sec">
        <h2 class="sec-title">상장 종목 ${listed.length}개</h2>
        <p class="sec-sub">GenRank 순위 ${CFG.listTop}위까지 사고팔 수 있어요. ${esc(measured(w))}</p>
        ${listed.length ? `<ul class="list">${listed.map((s) => stockRow(ctx, s, { showRank: true, spark: true })).join('')}</ul>`
          : '<p class="empty">이번 주에는 이 업종의 순위가 없어요. 측정 결과가 들어오면 다시 보여 드려요.</p>'}
        ${held.length ? `<h3 class="sector-name">순위권 밖으로 나간 내 종목</h3><ul class="list">${held.map((s) => stockRow(ctx, s, { showRank: true })).join('')}</ul>` : ''}
        ${genrank.cat(key) ? `<p class="small" style="margin:14px 0 0">${outLink(genrank.cat(key), 'GenRank.com에서 이 업종 전체 순위 보기')}</p>` : ''}
      </section>`, qs.length ? `<section class="sec">
        <h2 class="sec-title">이 업종의 질문 ${qs.length}개</h2>
        <p class="sec-sub">질문마다 AI가 어떤 브랜드를 꼽았는지 볼 수 있어요.</p>
        <ul class="list">${qs.map((q) => `<li><a class="row" href="${esc(link.question(q.slug))}" style="grid-template-columns:1fr auto">
          <span class="row-main"><span class="row-name q-text">${esc(q.text)}</span><span class="row-sub">${esc(q.week ? weekDate(q.week) + ' 주 답변' : '')}</span></span>
          <span class="row-end" aria-hidden="true">›</span></a></li>`).join('')}</ul>
      </section>` : '')}
      ${footer()}${tabbar(ctx.mode === 'practice' ? 'practice' : 'market')}`;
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
          <span class="ai-pct num" aria-label="${esc(r.name)} 답변 ${esc(num(r.trials))}개 중 ${esc(num(r.mentions))}번 언급">${esc(num(r.mentions))}/${esc(num(r.trials))}</span>
        </div>`).join('')}
        <p class="small muted" style="margin:12px 0 0">최근 4주 동안 이 업종 질문에 AI마다 답한 횟수 가운데 이 브랜드를 언급한 횟수예요. ${esc(measured(LAST))}. ${esc(SRC)}</p>
      </section>`;
    }

    function reportPanel(s) {
      const r = DATA.reports[s.id];
      if (!r) return '';
      const q = r.slug ? QUESTION_BY_SLUG.get(r.slug) : QUESTIONS.find((x) => x.cat === s.cat && x.text === r.q);
      return `<section class="sec">
        <h2 class="sec-title">AI가 한 말</h2>
        <blockquote class="quote">
          <p>${esc(r.text)}</p>
          <footer>${esc(MODEL_NAME.get(r.model) || r.model)}의 답변 중에서${r.week ? ` (${esc(weekDate(r.week))} 주)` : ''}. 질문: ${q ? `<a href="${esc(link.question(q.slug))}">${esc(r.q)}</a>` : esc(r.q)}</footer>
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
      const pos = ctx.pf ? ctx.pf.pos[s.id] : null;
      const series = priceSeries(s, w); // 연습은 그 주까지만(미래가 보이면 안 됨)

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

      let cta;
      if (ctx.mode === 'guest') {
        const why = listed ? '' : M.isOpen(s.cat, w) ? `${IS_SAMPLE ? '' : 'GenRank '}${CFG.listTop}위 밖이라 지금은 살 수 없어요.` : '이번 주에 열리지 않은 테마 시장이라 살 수 없어요.';
        cta = `<div class="cta-bar">
          <div class="cta-info"><p class="cta-head">주문</p><p class="small muted" style="margin:0">가상 돈 1,000만 원으로 시작하면 바로 살 수 있어요. 가입 없이 닉네임만 정하면 돼요.</p></div>
          ${why ? `<p class="cta-note">${esc(why)}</p>` : ''}
          <a class="btn rise" href="${esc(link.start(link.paths.stock(s)))}">${listed ? `시작하고 ${esc(s.name)} 사기` : '가상 돈 1,000만 원으로 시작하기'}</a></div>`;
      } else {
        let note = '';
        if (!ctx.canTrade) note = ctx.closedReason;
        else if (!listed) note = M.isOpen(s.cat, w) ? `${IS_SAMPLE ? '' : 'GenRank '}${CFG.listTop}위 밖이라 지금은 살 수 없어요.` : '이번 주에 열리지 않은 테마 시장이라 살 수 없어요.';
        const canBuy = ctx.canTrade && listed && p != null;
        const canSell = ctx.canTrade && !!pos && p != null;
        const room = p != null ? E.maxBuy(M, ctx.pf, s.id, w) : 0;
        cta = `<div class="cta-bar">
          <div class="cta-info"><p class="cta-head">주문</p>
            <dl class="cta-facts">
              <div><dt>1주</dt><dd class="num">${p != null ? won(p) : '–'}</dd></div>
              <div><dt>가진 현금</dt><dd class="num">${won(ctx.pf.cash)}</dd></div>
              <div><dt>더 살 수 있는 금액</dt><dd class="num">${won(room)}</dd></div>
              ${pos ? `<div><dt>가진 수량</dt><dd class="num">${esc(qtyFmt(pos.qty))}주</dd></div>` : ''}
            </dl>
            <p class="small muted" style="margin:0">한 종목은 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지, 수수료 ${(CFG.feeRate * 100).toFixed(1)}%</p>
          </div>
          ${note ? `<p class="cta-note">${esc(note)}</p>` : ''}
          ${pos ? `<button class="btn fall" data-action="trade" data-side="sell" data-id="${esc(s.id)}" ${canSell ? '' : 'disabled'}>팔기</button>` : ''}
          <button class="btn rise" data-action="trade" data-side="buy" data-id="${esc(s.id)}" ${canBuy ? '' : 'disabled'}>사기</button>
        </div>`;
      }

      const gBrand = genrank.brand(s);
      const home = ctx.mode === 'practice' ? '#/practice' : link.home();
      return `${topbar(s.name, catHref(ctx, s.cat), [{ href: home, label: ctx.mode === 'practice' ? '연습' : '시장' }, { href: catHref(ctx, s.cat), label: c.name }])}${sampleNotice()}
      ${cols(`<section class="stock-head">
        <p class="stock-cat"><a href="${esc(catHref(ctx, s.cat))}">${esc(c.name)}</a>${c.kind === 'theme' ? '<span class="badge">테마</span>' : ''}</p>
        <p class="stock-price num" id="big-price">${p != null ? won(p) : '–'}</p>
        <p class="stock-chg" id="big-chg">${ch == null ? '<span class="flat">이번 주 새로 상장</span>' : changeText(ch, 2) + '<span class="stock-when">지난주보다</span>'}</p>
        <p class="small muted" style="margin:4px 0 0">${esc(measured(w))}</p>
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
          <div class="fact"><dt>이번 주</dt><dd class="num">${esc(rankText)}</dd></div>
          <div class="fact"><dt>지난주</dt><dd class="num">${prevRank != null ? esc(prevRank + '위') : rank != null ? '<small style="margin:0">새로 진입</small>' : '–'}</dd></div>
          <div class="fact"><dt>AI 점유율</dt><dd class="num">${share != null ? (share * 100).toFixed(1) + '<small>%</small>' : '–'}</dd></div>
        </dl>
        <p class="small muted" style="margin:10px 0 0">${IS_SAMPLE ? `화면 확인용 예시 순위예요(${esc(measured(w))}). 실제 GenRank.com 순위가 아니에요.` : `순위는 GenRank.com 그대로예요(${esc(measured(w))}). AI 점유율은 GenRank 점수로 이 게임이 계산했어요.`}</p>
        ${gBrand ? `<p class="small" style="margin:8px 0 0">${outLink(gBrand, `GenRank.com에서 ${s.name} 보기`)}</p>` : ''}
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
            <p style="margin:8px 0 0">GenRank 순위는 최근 4주를 합쳐 매겨요. 그래서 새 변화는 몇 주에 걸쳐 들어오고, 한 주만 튄 숫자는 4주 뒤 빠져요. 이미 보이는 이 흐름은 시세에 미리 넣었어요. 오르는 걸 보고 사면 늦어요. 아직 아무도 모르는 변화를 먼저 읽어야 벌어요.</p>
            <p style="margin:8px 0 0">업종마다 순위가 바뀌는 정도가 달라서, 한 주 움직임이 비슷해지도록 업종 민감도를 맞췄어요. 어느 업종을 골라도 공평하게요.</p>
            <p style="margin:8px 0 0">AI 점유율과 게임 시세는 이 게임이 계산한 값이에요. GenRank가 발표한 숫자가 아니에요.</p>
          </div>
        </details>
      </section>`, cta + (ctx.mode === 'practice' ? '<section class="sec"><p class="small muted" style="margin:0">연습 중에는 지금 기준의 AI 의견과 답변을 숨겨요. 그 주에는 몰랐던 정보라서요.</p></section>' : aiPanel(s) + reportPanel(s)))}
      ${footer()}
      ${tabbar(ctx.mode === 'practice' ? 'practice' : 'market')}`;
    }

    /* ---------- 화면: 질문 ---------- */

    // 한 질문에 AI마다 어떤 브랜드를 몇 번째로 꼽았는지 (그 주 답변)
    function viewQuestion(slug) {
      const q = QUESTION_BY_SLUG.get(slug);
      if (!q) return viewNotFound(null);
      const c = M.catByKey.get(q.cat);
      const answers = q.answers || [];
      const named = new Map(); // 브랜드 → 꼽은 AI 수
      for (const a of answers) for (const b of a.brands || []) named.set(b.name, (named.get(b.name) || 0) + 1);
      const stockByName = new Map((M.stocksByCat.get(q.cat) || []).map((s) => [s.name, s]));
      const brandLink = (b) => {
        const s = (b.id && M.stockById.get(b.id)) || stockByName.get(b.name);
        return s ? `<a href="${esc(link.stock(s))}">${esc(b.name)}</a>` : esc(b.name);
      };
      const agree = [...named].sort((a, b) => b[1] - a[1]).slice(0, 5);
      const gq = genrank.question(q.slug);
      const sourcesSec = (q.sources || []).length ? `<section class="sec">
        <h2 class="sec-title">AI가 참고한 출처</h2>
        <ul class="plain">${q.sources.map((x) => `<li>${esc(x.domain)} <span class="muted">답 ${x.n}개에 인용</span></li>`).join('')}</ul>
        <p class="small muted" style="margin:12px 0 0">이 질문에 답하면서 AI가 링크로 단 사이트예요. 같은 답에서 여러 번 인용해도 한 번으로 셌어요.</p>
      </section>` : '';
      const linksSec = `<section class="sec">
        ${c ? `<a class="btn block soft" href="${esc(link.cat(q.cat))}">${esc(c.name)} 종목 보러 가기</a>` : ''}
        ${gq ? `<p class="small" style="margin:12px 0 0">${outLink(gq, 'GenRank.com에서 이 질문의 답변 보기')}</p>` : ''}
      </section>`;
      return `${topbar('AI에게 물은 질문', c ? link.cat(q.cat) : link.home(), [{ href: link.home(), label: '시장' }].concat(c ? [{ href: link.cat(q.cat), label: c.name }] : []))}${sampleNotice()}
      ${cols(`<section class="sec">
        <p class="ask"><small>${c ? esc(c.name) + ' 업종 질문' : '질문'}</small>${esc(q.text)}</p>
        <p class="small muted" style="margin:10px 0 0">${q.week ? esc(weekDate(q.week)) + ' 주 답변' : esc(measured(LAST))}. AI ${answers.length}곳이 답했어요.</p>
      </section>
      ${answers.length ? `<section class="sec">
        <h2 class="sec-title">여러 AI가 함께 꼽은 브랜드</h2>
        <ul class="plain">${agree.map(([name, n]) => `<li>${brandLink({ name })} <span class="muted">AI ${n}곳</span></li>`).join('')}</ul>
      </section>
      <section class="sec">
        <h2 class="sec-title">AI마다 꼽은 순서</h2>
        <div class="answers">${answers.map((a) => `<div class="answer">
          <h3 class="answer-who">${esc(MODEL_NAME.get(a.model) || a.model)}</h3>
          ${(a.brands || []).length ? `<ol class="answer-list">${a.brands.slice(0, 5).map((b) => `<li>${brandLink(b)}</li>`).join('')}</ol>` : '<p class="small muted" style="margin:0">이 답변에는 브랜드가 없었어요.</p>'}
        </div>`).join('')}</div>
        <p class="small muted" style="margin:12px 0 0">답변에 나온 순서예요. ${esc(SRC)}</p>
      </section>` : '<section class="sec"><p class="empty">이 질문의 답변이 아직 없어요. 다음 측정 결과가 들어오면 보여 드려요.</p></section>'}`, sourcesSec + linksSec)}
      ${footer()}${tabbar('market')}`;
    }

    /* ---------- 페이지 제목과 설명 (정적 페이지, 공유 미리보기) ---------- */

    function meta(kind, id) {
      const site = 'AI 브랜드 증시';
      const wk = measured(LAST);
      if (kind === 'cat') {
        const c = M.catByKey.get(id);
        const top = M.ranking(id, LAST).filter((s) => s.ranks[LAST] <= CFG.listTop);
        const names = top.slice(0, 3).map((s) => s.name).join(', ');
        return {
          title: `${c.name} AI 추천 브랜드 시세 | ${site}`,
          description: `${c.name} 업종에서 AI가 자주 추천하는 브랜드 ${top.length}개를 사고파는 가상 증시. ${names ? `지금 1~3위 ${names}.` : ''} ${wk}, ${SRC}`,
        };
      }
      if (kind === 'stock') {
        const s = M.stockById.get(id);
        const c = M.catByKey.get(s.cat);
        const p = M.price(s, LAST);
        const ch = M.change(s, LAST);
        const rank = s.ranks[LAST];
        return {
          title: `${s.name} 시세 ${p != null ? won(p) : ''} | ${c.name} | ${site}`,
          description: `${s.name}, ${c.name} 업종 ${IS_SAMPLE ? '예시 순위' : 'GenRank'} ${rank != null ? rank + '위' : '순위권 밖'}. 게임 시세 ${p != null ? won(p) : '–'}${ch != null ? `, 지난주보다 ${pct(ch, 1)}` : ''}. AI ${N_AI}곳의 의견과 답변을 보고 사고팔아요. ${wk}, ${SRC}`,
        };
      }
      if (kind === 'question') {
        const q = QUESTION_BY_SLUG.get(id);
        const c = M.catByKey.get(q.cat);
        const first = (q.answers || []).map((a) => (a.brands || [])[0]).filter(Boolean).map((b) => b.name);
        return {
          title: `"${q.text}" AI ${N_AI}곳의 답 | ${site}`,
          description: `${c ? c.name + ' 업종 질문. ' : ''}AI ${(q.answers || []).length}곳이 이 질문에 꼽은 브랜드와 순서${first.length ? `(첫 번째로 꼽은 브랜드: ${[...new Set(first)].slice(0, 3).join(', ')})` : ''}. ${q.week ? weekDate(q.week) + ' 주 답변' : wk}, ${SRC}`,
        };
      }
      return {
        title: `${site}: AI가 추천하는 브랜드에 투자하는 가상 증시`,
        description: `AI ${N_AI}곳이 매주 추천하는 브랜드 순위로 시세가 정해지는 가상 주식 게임. 가상 돈 1,000만 원으로 사고팔고, 월요일에 결과를 확인해요. ${wk}, ${SRC}`,
      };
    }

    return {
      // 값
      LAST, IS_SAMPLE, N_AI, MODEL_NAME, ICON, link, genrank, slugOf, QUESTIONS,
      // 글자
      esc, won, num, sign, pct, pp, arrow, qtyFmt, weekDate, md, measured, sideAsset, indexPanel, indexSeries, idxFmt,
      // 상태
      SERVER, isStale, isClosed, tradeStopped, nextResultText, CLOSED_REASON, STALE_REASON, guestCtx, pfValue, weekIndex, indexReturn,
      // 조각
      topbar, tabbar, sampleNotice, footer, changeText, stockRow, sparkline, chartGeom, chartSvg, chartTable, priceSeries,
      assetCard, moversList, marketSections, marketParts, cols, catHref, stockHref,
      // 화면
      viewHomeGuest, viewMarket, viewCategory, viewStock, viewQuestion, viewNotFound, meta,
    };
  }

  return { create };
});
