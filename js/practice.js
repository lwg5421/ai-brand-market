/*
 * 연습: 지난 몇 주의 실제 측정 결과로 한 주씩 넘겨 보는 모드.
 * 실전은 다음 주 월요일에야 결과가 나와서, 처음 온 사람은 '내 판단이 맞았나'를 바로 볼 수 없습니다. 연습은 그걸 1분 안에 보여 줍니다.
 *
 * - 연습 시작 주(가장 최근 측정에서 CFG.practiceWeeks주 전)로 돌아가 가상 1,000만 원을 받습니다.
 * - 그 주의 게임 시세로만 사고팝니다(시장가). 차트와 순위도 그 주까지만 보여요. 그 뒤는 안 보여요.
 * - '다음 주 결과 보기'를 누르면 실제로 그다음 주에 나온 GenRank.com 순위로 바뀐 값과 내 수익률을 보여 줍니다.
 * - 가장 최근 측정 주에 닿으면 AI 지수(상장 종목 평균), 업종 1위만 산 사람과 겨룬 성적을 보여 줍니다.
 * - 기록은 이 기기(localStorage 'abm.practice')에만 두고 실전 기록과 섞지 않습니다. 시작(닉네임) 전에도 할 수 있어요.
 * 계산은 실전과 같은 engine.js(E.buy, E.sell, E.totalValue)를 씁니다. 화면 조각은 views.js를 그대로 씁니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Practice = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'abm.practice';

  function create(env) {
    const { M, E, V, CFG } = env;
    const { esc, won, pct, pp, sign, weekDate, ICON, link } = V;
    const LAST = M.last;
    const wi = (wk) => M.weeks.indexOf(wk);

    /* ---------- 저장 ---------- */

    function valid(p) {
      if (!p || typeof p !== 'object' || p.v !== 1 || !p.pf || typeof p.pf !== 'object') return false;
      const s0 = wi(p.startWeek), w = wi(p.week), e = wi(p.endWeek);
      if (s0 < 0 || w < s0 || e < w) return false;
      const pf = p.pf;
      if (!Number.isFinite(pf.cash) || !pf.pos || typeof pf.pos !== 'object' || !Array.isArray(pf.tx)) return false;
      return Object.entries(pf.pos).every(([id, x]) => M.stockById.has(id) && x && Number.isFinite(x.qty) && Number.isFinite(x.cost))
        && pf.tx.every((t) => t && M.stockById.has(t.id) && wi(t.week) >= 0 && Number.isFinite(t.amount) && Number.isFinite(t.qty))
        && (pf.divWeek == null || wi(pf.divWeek) >= 0)
        && (pf.div == null || (Array.isArray(pf.div) && pf.div.every((d) => d && wi(d.week) >= 0 && Number.isFinite(d.amount)
          && Array.isArray(d.items) && d.items.length > 0
          && d.items.every((it) => Array.isArray(it) && it.length >= 4 && M.stockById.has(it[0]) && it.slice(1, 4).every(Number.isFinite)))));
    }
    function load() {
      try { const p = JSON.parse(localStorage.getItem(KEY)); return valid(p) ? p : null; } catch (e) { return null; }
    }
    let P = load();
    function save() {
      try { if (P) localStorage.setItem(KEY, JSON.stringify(P)); else localStorage.removeItem(KEY); } catch (e) { /* 저장소를 못 쓰는 브라우저: 이 화면에 있는 동안만 */ }
    }
    // 다른 탭에서 연습을 바꿨으면 맞춥니다
    function reload() { P = load(); }

    /* ---------- 계산 ---------- */

    const valueAt = (pf, w) => E.totalValue(M, pf, w);
    const idxReturn = (a, b) => M.indexLevel(b) / M.indexLevel(a) - 1;
    // 지난 거래와 받은 배당을 주마다 다시 계산한 자산 흐름 [{ w, v }]
    function assetHistory(pf, fromW, toW) {
      const out = [];
      let cash = CFG.startCash;
      const pos = {};
      const txs = pf.tx.slice().sort((a, b) => wi(a.week) - wi(b.week));
      const divs = pf.div || [];
      let k = 0;
      let d = 0;
      for (let w = fromW; w <= toW; w++) {
        while (d < divs.length && wi(divs[d].week) <= w) cash += divs[d++].amount;
        while (k < txs.length && wi(txs[k].week) <= w) {
          const t = txs[k++];
          if (t.side === 'buy') { cash -= t.amount + t.fee; pos[t.id] = (pos[t.id] || 0) + t.qty; } else { cash += t.amount - t.fee; pos[t.id] = (pos[t.id] || 0) - t.qty; }
        }
        let v = cash;
        for (const [id, q] of Object.entries(pos)) {
          const p = M.price(M.stockById.get(id), w);
          if (p && q > 1e-9) v += q * p;
        }
        out.push({ w, v });
      }
      return out;
    }
    // 업종 1위만 산 사람: 시작 주에 열린 업종의 1위를 같은 금액씩 사서 끝까지 (살 때·팔 때 수수료, 그동안 받은 배당 포함)
    function top1Return(s0, e) {
      const tops = M.listed(s0).filter((s) => s.ranks[s0] === 1 && M.price(s, s0) && M.price(s, e));
      if (!tops.length) return 0;
      const grow = (s) => {
        let got = 0;
        for (let k = s0 + 1; k <= e; k++) got += M.dividend(s, k);
        return (M.price(s, e) * (1 - CFG.feeRate) + got) / M.price(s, s0);
      };
      return tops.reduce((a, s) => a + grow(s), 0) / tops.length * (1 - CFG.feeRate) - 1;
    }
    // 종목마다 번 돈: 판 금액 + 받은 배당 + 지금 가진 만큼의 값 − 산 금액 (수수료 포함)
    function byStock(pf, e) {
      const m = new Map();
      for (const t of pf.tx) {
        const r = m.get(t.id) || { paid: 0, got: 0 };
        if (t.side === 'buy') r.paid += t.amount + t.fee; else r.got += t.amount - t.fee;
        m.set(t.id, r);
      }
      for (const d of pf.div || []) {
        for (const [id, qty, per] of d.items) { const r = m.get(id); if (r) r.got += qty * per; }
      }
      return [...m].map(([id, r]) => {
        const s = M.stockById.get(id);
        const held = pf.pos[id] ? pf.pos[id].qty * (M.price(s, e) || 0) : 0;
        const pnl = r.got + held - r.paid;
        return { s, pnl, r: r.paid ? pnl / r.paid : 0, held: !!pf.pos[id] };
      }).sort((a, b) => b.pnl - a.pnl);
    }
    // 이겼어도 돈을 잃었으면 "덜 잃었어요"라고 말합니다.
    function resultTitle(me, idx, top1, traded) {
      if (!traded) return '아무것도 사지 않고 끝났어요';
      if (me <= idx) return '이번에는 AI 지수에 졌어요';
      const both = me > top1;
      if (me >= 0) return both ? 'AI 지수와 1위만 산 사람을 이겼어요' : 'AI 지수는 이겼어요';
      return both ? 'AI 지수와 1위만 산 사람보다 덜 잃었어요' : 'AI 지수보다는 덜 잃었어요';
    }

    /* ---------- 상태 ---------- */

    const active = () => !!P && !P.done;
    // 시장 화면의 연습 칸에 넘기는 상태
    function status() {
      if (!P) return null;
      const s0 = wi(P.startWeek), e = wi(P.endWeek), w = wi(P.week);
      return { step: Math.min(w - s0 + 1, e - s0), total: e - s0, done: !!P.done };
    }
    function ctx() {
      return {
        mode: 'practice',
        w: wi(P.week),
        pf: P.pf,
        nick: env.nick(),
        canTrade: !P.done,
        closedReason: '',
        watch: env.watch(),
        setPf(pf) { P.pf = pf; save(); },
      };
    }
    function begin() {
      const s0 = V.practiceStart();
      P = { v: 1, startWeek: M.weeks[s0], week: M.weeks[s0], endWeek: M.weeks[LAST], pf: E.newPortfolio(CFG, M.weeks[s0]), done: false };
      save();
    }

    /* ---------- 화면 ---------- */

    function intro() {
      const s0 = V.practiceStart();
      const n = LAST - s0;
      return `${V.topbar('연습', link.home(), [{ href: link.home(), label: '시장' }], '', { plain: true })}${V.sampleNotice()}
      <section class="intro practice-intro">
        <h1>${n}주 전으로 돌아가서 해 봐요</h1>
        <p>${esc(weekDate(M.weeks[s0]))} 주로 돌아가요. 그 주의 값으로 종목을 사고 다음 주로 넘기면, 실제로 나온 AI 측정 결과로 값이 바뀌어요. 일주일을 기다리지 않아도 돼요.</p>
        <div class="intro-actions"><button type="button" class="btn intro-cta" data-action="practice-start">${esc(weekDate(M.weeks[s0]))} 주로 가기</button></div>
      </section>
      <section class="sec">
        <h2 class="sec-title">이렇게 해요</h2>
        <ol class="steps">
          <li><strong>그 주의 값으로 사고팔아요</strong><span>그 주까지의 차트와 순위만 보여요. 그 뒤는 안 보여요.</span></li>
          <li class="measure"><strong>다음 주 결과를 봐요</strong><span>실제로 그다음 주에 나온 GenRank.com 순위로 값이 바뀌어요.</span></li>
          <li><strong>${n}주 뒤 성적을 겨뤄요</strong><span>AI 지수(상장 종목 평균), 그리고 업종 1위만 산 사람과 비교해요.</span></li>
        </ol>
        <p class="small muted" style="margin:10px 0 0">연습 기록은 이 기기에만 남고, 실전 자산과는 따로예요.</p>
      </section>
      ${V.footer()}${V.tabbar('market', true)}`;
    }

    // 연습 자산 칸: 실전 자산 칸과 같은 모양
    function assetBox(c) {
      const v = valueAt(c.pf, c.w);
      const r = v / CFG.startCash - 1;
      const alpha = r - idxReturn(wi(P.startWeek), c.w);
      return `<div class="asset practice-asset">
        <p class="asset-label">연습 자산</p>
        <p class="asset-value num">${won(v)}</p>
        <div class="asset-meta"><span class="${sign(r)} num">${esc(pct(r, 2))}</span>
        <span class="chip-vs ${sign(alpha)} num">AI 지수보다 ${esc(pp(alpha, 2))}</span>${V.info('vs')}</div>
      </div>`;
    }
    function holdings(c) {
      const rows = Object.keys(c.pf.pos).map((id) => {
        const s = M.stockById.get(id);
        const pos = c.pf.pos[id];
        const val = pos.qty * (M.price(s, c.w) || 0);
        return { s, pos, val, r: pos.cost ? val / pos.cost - 1 : 0 };
      }).sort((a, b) => b.val - a.val);
      if (!rows.length) return '';
      return `<section class="sec"><h2 class="sec-title">연습으로 산 종목</h2>
        <ul class="list">${rows.map(({ s, pos, val, r }) => `<li><a class="row" href="${esc(V.stockHref(c, s))}">
          ${V.pic(s.cat)}
          <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(V.qtyFmt(pos.qty))}주 · ${s.ranks[c.w] != null ? `GenRank ${s.ranks[c.w]}위` : '순위권 밖'}</span></span>
          <span class="row-end"><span class="row-price num">${won(val)}</span><span class="row-chg">${V.changeText(r, 2)}</span></span>
        </a></li>`).join('')}</ul>
        <p class="small muted" style="margin:8px 0 0">현금 ${won(c.pf.cash)}${(c.pf.div || []).length ? ` (받은 배당 ${won(E.dividendSum(M, c.pf))} 포함)` : ''}</p>
      </section>`;
    }

    function main(moversTab) {
      const c = ctx();
      const s0 = wi(P.startWeek), e = wi(P.endWeek);
      const step = c.w - s0 + 1;
      const total = e - s0;
      const hasPos = Object.keys(c.pf.pos).length > 0;
      const mp = V.marketParts(c, moversTab);
      const pctDone = Math.round((step - 1) / total * 100);
      return `${V.topbar('연습', link.home(), [{ href: link.home(), label: '시장' }], '', { plain: true })}${V.sampleNotice()}
      ${V.cols(`<section class="sec practice-head">
        <div class="week-head"><h1 class="week-name">연습 ${step}/${total}주차</h1><span class="week-date">${esc(weekDate(M.weeks[c.w]))} 주</span></div>
        <div class="practice-bar" role="progressbar" aria-label="연습 진행" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${step - 1}"><i style="width:${pctDone}%"></i></div>
        <p class="status-line"><span class="dot open" aria-hidden="true"></span>${hasPos ? '더 사거나 판 뒤 ‘결과 보기’를 누르면 다음 주로 넘어가요.' : '업종에서 종목을 골라 사 보세요. 다 샀으면 ‘결과 보기’를 눌러 다음 주로 넘어가요.'} 그 뒤의 순위와 값은 아직 안 보여요.</p>
      </section>
      ${assetBox(c)}
      ${holdings(c)}
      ${mp.movers}`, `<div class="cta-bar practice-cta">
        <div class="cta-info"><p class="cta-head">연습 ${step}/${total}주차</p><p class="small muted" style="margin:0">${esc(weekDate(M.weeks[c.w]))} 주 시세로 사고팔고 있어요. 다 샀으면 다음 주 결과를 봐요.</p></div>
        <button type="button" class="btn" data-action="practice-next">${esc(weekDate(M.weeks[c.w + 1]))} 주 결과 보기</button>
      </div>
      ${mp.themes}${mp.cats}
      <section class="sec practice-tools">
        <button type="button" class="link-btn" data-action="practice-skip">남은 주 한 번에 넘기기</button>
        <button type="button" class="link-btn" data-action="practice-quit">연습 그만하기</button>
      </section>`)}
      ${V.footer()}${V.tabbar('market', true)}`;
    }

    function result() {
      const s0 = wi(P.startWeek), e = wi(P.endWeek);
      const n = e - s0;
      const v = valueAt(P.pf, e);
      const me = v / CFG.startCash - 1;
      const idx = idxReturn(s0, e);
      const top1 = top1Return(s0, e);
      const traded = P.pf.tx.length > 0;
      const rows = [['나', me], ['AI 지수', idx], ['업종 1위만 산 사람', top1]];
      const maxAbs = Math.max(0.01, ...rows.map(([, x]) => Math.abs(x)));
      const hist = assetHistory(P.pf, s0, e).map((p) => ({ label: weekDate(M.weeks[p.w]), v: p.v }));
      const per = byStock(P.pf, e);
      return `${V.topbar('연습 결과', link.home(), [{ href: link.home(), label: '시장' }], '', { plain: true })}${V.sampleNotice()}
      <section class="intro practice-result">
        <p class="practice-kicker">${esc(weekDate(M.weeks[s0]))} ~ ${esc(weekDate(M.weeks[e]))} 주, 실제 측정 결과로 ${n}주</p>
        <h1>${esc(resultTitle(me, idx, top1, traded))}</h1>
        <p>${traded ? `${n}주 동안 ${won(CFG.startCash)}이 <strong class="num">${won(v)}</strong>이 됐어요.` : '종목을 사야 값이 움직여요. 다시 해서 업종에서 종목을 골라 보세요.'}</p>
      </section>
      ${V.cols(`<section class="sec">
        <h2 class="sec-title">${n}주 수익률</h2>
        <div class="bars">${rows.map(([l, x]) => `<div class="bar-row${l === '나' ? ' me' : ''}"><span class="bar-label">${esc(l)}</span>
          <span class="bar-track" role="img" aria-label="${esc(l)} ${esc(pct(x, 2))}"><i class="bar-fill ${x >= 0 ? 'up' : 'down'}" style="width:${(Math.abs(x) / maxAbs * 50).toFixed(1)}%"></i></span>
          <span class="bar-val ${sign(x)} num">${esc(pct(x, 2))}</span></div>`).join('')}</div>
        <p class="small muted" style="margin:10px 0 0">AI 지수는 상장 종목을 모두 같은 금액씩 들고 있었을 때예요. 업종 1위만 산 사람은 ${esc(weekDate(M.weeks[s0]))} 주 업종 1위를 같은 금액씩 사서 끝까지 들고 있었을 때예요(수수료 포함). 셋 다 그동안 받은 AI 첫 답 배당을 넣었어요. 값은 GenRank.com 순위로 이 게임이 계산한 시세예요.</p>
        ${traded && hist.length >= 2 ? `<div class="chart-wrap practice-chart">${V.chartSvg(hist, { id: 'practice', label: '연습 자산 주간 흐름', fmt: won })}</div>` : ''}
        <button type="button" class="btn block soft" data-action="practice-share">${ICON.share}<span>결과 공유하기</span></button>
      </section>
      ${per.length ? `<section class="sec">
        <h2 class="sec-title">종목마다 번 돈</h2>
        <ul class="list">${per.slice(0, 6).map(({ s, pnl, r, held }) => `<li><a class="row" href="${esc(link.stock(s))}">
          ${V.pic(s.cat)}
          <span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">${esc(M.catByKey.get(s.cat).name)}${held ? '' : ' · 중간에 팔았어요'}</span></span>
          <span class="row-end"><span class="row-price ${sign(pnl / CFG.startCash)} num">${pnl >= 0 ? '+' : '-'}${won(Math.abs(pnl))}</span><span class="row-chg">${V.changeText(r, 1)}</span></span>
        </a></li>`).join('')}</ul>
        <p class="small muted" style="margin:8px 0 0">누르면 그 종목의 지금 화면으로 가요.</p>
      </section>` : ''}`, `<section class="sec">
        <h2 class="sec-title">이제 실전이에요</h2>
        <p class="sec-sub">실전에서는 다음 측정 결과가 아직 아무도 모르는 미래예요. 월요일마다 결과를 확인해요.</p>
        ${env.started() ? `<a class="btn block" href="${esc(link.home())}">실전 시장으로 가기</a>` : `<a class="btn block" href="${esc(link.start(''))}" data-action="start">1,000만 원 받고 실전 시작하기</a>`}
        <p style="text-align:center;margin:10px 0 0"><button type="button" class="link-btn" data-action="practice-restart">연습 다시 하기</button></p>
      </section>`)}
      ${V.footer()}${V.tabbar('market', true)}`;
    }

    // 연습 중인 업종·종목 화면 (#/practice/cat/업종, #/practice/stock/종목id)
    function view(parts, moversTab) {
      if (!active()) {
        if (parts[1] === 'cat' || parts[1] === 'stock') { try { history.replaceState(null, '', '#/practice'); } catch (e) { /* 파일로 열면 막힐 수 있음 */ } }
        return { html: P && P.done ? result() : intro(), hasCta: false };
      }
      if (parts[1] === 'cat') return { html: V.viewCategory(ctx(), parts[2]), hasCta: false };
      if (parts[1] === 'stock') return { html: V.viewStock(ctx(), parts[2]), hasCta: true, stock: parts[2], page: 'stock' };
      return { html: main(moversTab), hasCta: true };
    }

    /* ---------- 다음 주로 ---------- */

    function next(all) {
      const c = ctx();
      const w = c.w;
      const e = wi(P.endWeek);
      const nw = all ? e : w + 1;
      const before = valueAt(P.pf, w);
      // 넘어가는 주들의 AI 첫 답 배당 (그사이 가진 주식은 그대로)
      const paid = E.payDividends(M, P.pf, nw);
      P.pf = paid.state;
      const got = paid.paid.reduce((a, x) => a + x.amount, 0);
      const after = valueAt(P.pf, nw);
      const r = after / before - 1;
      const idx = idxReturn(w, nw);
      P.week = M.weeks[nw];
      if (nw >= e) P.done = true;
      save();
      const span = all ? `${weekDate(M.weeks[w + 1])} ~ ${weekDate(M.weeks[nw])} 주` : `${weekDate(M.weeks[nw])} 주`;
      const mine = Object.keys(P.pf.pos).map((id) => {
        const s = M.stockById.get(id);
        const a = M.price(s, w), b = M.price(s, nw);
        return { s, x: a && b ? b / a - 1 : 0 };
      }).sort((a, b) => Math.abs(b.x) - Math.abs(a.x)).slice(0, 3);
      // 가진 종목이 없으면 그 결과에서 많이 오른 종목을 보여 줍니다 (무엇이 움직였는지는 알 수 있게)
      const market = !mine.length ? M.listed(w).filter((s) => M.price(s, w) && M.price(s, nw))
        .map((s) => ({ s, x: M.price(s, nw) / M.price(s, w) - 1 })).sort((a, b) => b.x - a.x).slice(0, 3) : [];
      const rankMove = (s) => {
        const a = s.ranks[w], b = s.ranks[nw];
        return `${a != null ? a + '위' : '순위권 밖'} → ${b != null ? b + '위' : '순위권 밖'}`;
      };
      const list = (items) => `<ul class="list reveal-list">${items.map(({ s, x }) => `<li class="row" style="grid-template-columns:auto 1fr auto">${V.pic(s.cat)}<span class="row-main"><span class="row-name">${esc(s.name)}</span><span class="row-sub">GenRank ${esc(rankMove(s))}</span></span><span class="row-end">${V.changeText(x, 1)}</span></li>`).join('')}</ul>`;
      env.openSheet(`<div class="reveal">
          <p class="reveal-week" id="sheet-title">${esc(span)} 측정 결과</p>
          <p class="reveal-num ${sign(r)} num" data-count="${r}">${esc(pct(r, 2))}</p>
          <p class="reveal-sub">연습 자산 ${won(after)}. 같은 기간 AI 지수는 ${esc(pct(idx, 2))}.</p>
          ${got > 0 ? `<p class="reveal-div">AI 첫 답 배당 <strong class="num">${won(got)}</strong>을 현금으로 받았어요</p>` : ''}
        </div>
        ${mine.length ? list(mine) : `<p class="small muted" style="text-align:center;margin:0 0 8px">가진 종목이 없어서 자산이 그대로예요. 이 결과에서는 이 종목들이 많이 올랐어요.</p>${list(market)}`}
        <p class="small muted reveal-src">${V.IS_SAMPLE ? '예시 데이터예요.' : '순위 출처: GenRank.com'}. 값은 이 게임의 시세예요.</p>
        <button class="btn block" data-action="close-sheet">${P.done ? '최종 성적 보기' : '계속하기'}</button>`, (sheet) => env.countUp(sheet.querySelector('[data-count]')));
      env.render();
      window.scrollTo(0, 0);
    }

    function share(el) {
      const s0 = wi(P.startWeek), e = wi(P.endWeek);
      const v = valueAt(P.pf, e);
      const me = v / CFG.startCash - 1;
      const idx = idxReturn(s0, e);
      const top1 = top1Return(s0, e);
      const n = e - s0;
      const nick = env.nick();
      env.shareWithCard({
        kicker: `${nick ? nick + '님의 ' : ''}${n}주 연습 성적`,
        big: me, bigText: pct(me, 2),
        money: `${won(CFG.startCash)} → ${won(v)}`,
        title: resultTitle(me, idx, top1, P.pf.tx.length > 0),
        bars: [['나', me, pct(me, 2)], ['AI 지수', idx, pct(idx, 2)], ['업종 1위만', top1, pct(top1, 2)]],
        holdings: byStock(P.pf, e).slice(0, 3).map((x) => ({ name: x.s.name, sub: M.catByKey.get(x.s.cat).name, value: x.r, text: pct(x.r, 2) })),
        date: `${weekDate(M.weeks[s0])} ~ ${weekDate(M.weeks[e])} 주 실제 측정 결과로 연습`, url: env.shareUrl(), sample: V.IS_SAMPLE,
      }, `AI 브랜드 증시 ${n}주 연습 성적 ${pct(me, 2)}, 같은 기간 AI 지수 ${pct(idx, 2)}. 지난 AI 측정 결과로 1분이면 해 볼 수 있어요.`, el);
    }

    // 버튼: 처리했으면 true
    function action(a, el) {
      if (a === 'practice-start' || a === 'practice-restart') {
        begin();
        if (location.hash !== '#/practice') location.hash = '#/practice'; else env.render();
        window.scrollTo(0, 0);
        env.toast(`${weekDate(M.weeks[wi(P.startWeek)])} 주로 왔어요. 1,000만 원으로 골라 보세요.`);
        return true;
      }
      if (a === 'practice-next') { if (active()) next(false); return true; }
      if (a === 'practice-skip') {
        if (active() && window.confirm('지금 가진 종목을 그대로 들고 마지막 주까지 한 번에 넘길까요?')) next(true);
        return true;
      }
      if (a === 'practice-quit') {
        if (window.confirm('연습을 그만할까요? 연습 기록이 지워져요. 실전 자산은 그대로예요.')) {
          P = null;
          save();
          location.hash = '#/';
        }
        return true;
      }
      if (a === 'practice-share') { if (P && P.done) share(el); return true; }
      return false;
    }

    return { ctx, active, status, view, action, reload, KEY };
  }

  return { create };
});
