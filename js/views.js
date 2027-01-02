/*
 * 화면 그리기 (순수 함수). 브라우저(js/app.js)와 정적 페이지 만들기(tools/build_site.mjs)가 같은 코드를 씁니다.
 * DOM을 건드리지 않고 HTML 문자열만 돌려줍니다. 화면에 넣는 모든 글자는 esc()를 거칩니다(브랜드 이름 등은 외부 데이터).
 *
 * 주소
 *   첫 화면 ./            업종 c/{업종}/            종목 c/{업종}/{브랜드}/            질문 q/{질문}/
 *   내 자산은 첫 화면의 #/me (사람마다 다른 기록이라 따로 페이지를 만들지 않습니다)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pics.js'));
  else root.Views = factory(root.PICS);
})(typeof self !== 'undefined' ? self : this, function (PICS) {
  'use strict';

  // env: { DATA, CFG, E, M, root: 이 페이지에서 첫 화면까지의 상대 경로('./', '../../' …), fileMode: file://로 열었는지, now: () => Date }
  function create(env) {
    const { DATA, CFG, E, M } = env;
    const ROOT = env.root || './';
    const FILE = !!env.fileMode;
    const now = env.now || (() => new Date());
    // 미리 그리는 HTML(tools/build_site.mjs): 그린 날에만 맞는 글(오늘 요일, 지금 살 수 있는지)은 넣지 않습니다. 브라우저가 곧 다시 그려요.
    const PRE = !!env.prerender;
    // 서버와 함께 배포한 사이트인지 (window.SITE.api). 서버가 있으면 기록을 서버에 두고, 주간 순위표를 엽니다.
    const SERVER = !!env.server;
    // 커뮤니티 탭을 여는지 (서버가 있거나, 이 컴퓨터의 미리보기)
    const COMMUNITY = !!env.community;
    const LAST = M.last;
    const IS_SAMPLE = DATA.source !== 'genrank';
    // 출처 문구. 예시 데이터를 GenRank.com의 결과처럼 보이게 하지 않습니다.
    const SRC = IS_SAMPLE ? '예시 데이터, 실제 GenRank.com 순위가 아니에요' : '출처: GenRank.com';
    const MODEL_NAME = new Map(DATA.models.map((x) => [x.id, x.name]));
    const SECTOR_NAME = new Map(DATA.sectors.map((x) => [x.key, x.name]));
    const N_AI = DATA.models.length;
    const QUESTIONS = DATA.questions || [];
    const QUESTION_BY_SLUG = new Map(QUESTIONS.map((q) => [q.slug, q]));
    // 다음 주 AI 답 맞히기 (js/predict.js). 질문별 AI 첫 번째 답 기록(questions[].first)이 있을 때만 엽니다.
    const PredictLib = env.Predict || (typeof self !== 'undefined' ? self.Predict : null);
    const PD = PredictLib && QUESTIONS.some((q) => q.first) ? PredictLib.create({ DATA, M, pre: env.pre }) : null;
    const weekCash = PD ? `${PD.WEEK / 10000}만 원` : ''; // 매주 답을 살 돈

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
    // 수량: 금액으로 사면 소수점이 생깁니다. 100주가 넘어도 반올림해 부풀리지 않게 소수 둘째 자리까지 보여 줍니다.
    const qtyFmt = (q) => q.toLocaleString('ko-KR', { maximumFractionDigits: q >= 100 ? 2 : 4 });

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

    /* ---------- 용어 설명: 용어 옆 ⓘ에 마우스를 대거나 누르면 말풍선 (app.js가 띄움) ---------- */
    // [용어, 설명]. 화면의 용어는 그대로 두고 여기서만 풀어 씁니다.
    function termText(key, opts = {}) {
      const lv = CFG.live || {};
      const T = {
        candle: ['주간 차트', '한 주에 값이 하나예요. 그 주 GenRank.com 결과로 매긴 기준가를 이었어요. 선은 지난주보다 올랐으면 빨강, 내렸으면 파랑이에요. 오른쪽 끝 점이 지금 값이고, 가진 종목이면 검은 점선이 내 평단가예요.'],
        candleLive: ['봉 차트', '막대 하나가 위에서 고른 시간(1분, 5분, 30분, 1시간) 동안의 움직임이에요. 빨간 막대는 그사이 오른 것, 파란 막대는 내린 것이에요. 위아래 가는 선은 그사이 가장 높고 낮았던 값이고, 아래 막대는 거래 수예요. 회색 점선은 이번 주 기준가, 색 점선과 오른쪽 색 상자는 지금 값, 검은 점선은 내 평단가예요(가진 종목만).'],
        dividend: ['AI 첫 답 배당', `GenRank.com이 매주 AI ${N_AI}곳에 같은 질문을 다시 물을 때, AI가 이 브랜드를 첫 번째로 말한 횟수만큼 배당을 줘요. 1번마다 그 전 주 1주 값의 ${(CFG.divRate * 100).toFixed(2)}%이고, 결과가 나오기 전 주에 가진 주식에 현금으로 들어와요. 함께 첫 번째로 말했으면 나눠 세요.`],
        index: ['AI 지수', `상장 종목을 모두 같은 금액씩 사 두었다면 얼마가 됐을지 보여 주는 숫자예요(받은 배당 포함). ${weekDate(M.weeks[0])} 주를 1,000으로 잡았어요. 내 수익률이 AI 지수보다 높으면 이겨요.`],
        vs: ['AI 지수보다 %p', '내 수익률에서 같은 기간 AI 지수 수익률을 뺀 차이예요. +면 AI 지수보다 잘하고 있는 거예요. %p(퍼센트포인트)는 두 수익률의 차이를 나타내는 단위예요.'],
        week: ['이번 주 장', `월요일부터 토요일까지 사고팔 수 있어요. 일요일은 AI ${N_AI}곳의 답을 모아 순위를 다시 매기는 날(측정)이라 휴장이고, 월요일에 새 결과로 값이 바뀌어요.`],
        base: ['기준가', `월요일마다 새 AI 측정 결과로 정해지는 이번 주 값이에요.${opts.live
          ? ` 평일에는 참가자 거래로 위아래 ${Math.round((lv.cap || 0.1) * 100)}%까지 움직이고, 거래가 없으면 다시 기준가 쪽으로 돌아가요.`
          : ' 한 주 동안 이 값으로 사고팔아요.'}`],
        share: ['AI 점유율', `AI ${N_AI}곳에 이 업종 질문을 했을 때, 답에 나온 브랜드 점수 가운데 이 브랜드가 차지한 몫이에요. 클수록 값이 높아요.`],
        listed: ['상장 종목', `이번 주 GenRank 순위 ${CFG.listTop}위 안에 든 브랜드예요. 상장 종목만 새로 살 수 있어요. 순위 밖으로 나간 종목도 가지고 있으면 팔 수 있어요.`],
        theme: ['이번 주 테마주', `이벤트, 조직, 동물 업종 ${DATA.categories.filter((c) => c.kind === 'theme').length}곳을 매주 ${CFG.themeCount}곳씩 돌아가며 골라 보여 드려요. 다른 업종처럼 늘 사고팔 수 있어요.`],
        leader: ['대장주', '업종에서 GenRank 순위 1위인 종목이에요. 시황의 숫자는 GenRank.com이 공개한 순위와 AI 답변으로 이 증시가 직접 세었어요.'],
        vix: ['AI 변덕 지수', `GenRank.com은 매주 같은 질문을 AI ${N_AI}곳에 다시 물어요. 그때 첫 번째로 말한 브랜드가 지난주와 하나도 겹치지 않은 (질문, AI) 쌍의 비율이에요. 40이면 10쌍 중 4쌍의 첫 번째 답이 바뀐 거예요. 지수가 오르면 AI가 그 주에 더 자주 마음을 바꾼 거예요. GenRank.com 측정으로 이 게임이 계산한 값이에요.`],
        predict: ['다음 주 AI의 답 맞히기', `GenRank.com은 매주 같은 질문을 AI ${N_AI}곳에 다시 물어요. 그 AI가 다음 주 그 질문에서 첫 번째로 말할 브랜드를 맞히면 1만 원을 받아요. 보기 옆 값은 그 AI가 지난 주들에 첫 번째로 말한 답으로 이 게임이 정한 값(게임 가격)이에요. 최근에 자주 먼저 말한 답일수록 비싸서 맞혀도 덜 남고, 보기 값을 모두 더하면 1만 원이에요. '친구와 내기'로 고른 답을 보내면 친구 화면의 같은 보기에 '친구'가 표시되고, 같은 결과로 누가 맞혔는지 나와요. 답을 살 가상 돈은 매주 ${weekCash}을 새로 드려요. 산 답을 취소하면 그 돈이 돌아오고, 안 쓴 돈은 다음 주로 넘어가지 않아요. 브랜드 주식은 따로 드리는 1,000만 원으로 사요. 예측은 가입 없이 이 기기에 저장돼요.`],
        churn: ['첫 번째 답이 바뀐 비율', `같은 질문을 같은 AI에게 두 주 연속 물었을 때, 첫 번째로 말한 브랜드가 지난주와 하나도 겹치지 않은 경우예요. 질문마다 GenRank.com이 공개한 상위 10개 브랜드의 AI별 주간 순서(GET /questions/{slug}/history)로 이 증시가 셌어요. 상위 10개 밖의 브랜드끼리는 같은 브랜드인지 몰라 '안 바뀜'으로 셌어요.`],
        streak: ['답이 이어지는 정도', `같은 AI에게 같은 질문을 매주 다시 물었을 때, 첫 번째로 말한 브랜드가 3주 연속 같았으면 다음 주에도 같았던 비율과, 지난주에 바뀐 답이 다음 주에 원래 답으로 돌아갔는지, 바뀐 답 그대로였는지, 또 다른 답이었는지예요. GenRank.com이 공개한 질문별 기록(GET /questions/{slug}/history)으로 이 증시가 셌어요. 상위 10개 밖의 답끼리는 같은 답으로 셌어요.`],
        firstAns: ['첫 번째 답', 'AI가 한 질문에 답하면서 첫 번째로 꼽은 브랜드예요(GenRank.com이 답에서 찾은 브랜드 순서의 1번째). GenRank.com이 공개한 질문별 AI 답변에서 이 증시가 직접 셌어요. 업종 순위는 여러 질문의 답 전체로 정해져서, 질문마다 첫 번째로 꼽힌 브랜드와 다를 수 있어요.'],
        avgCost: ['평단가', '1주를 평균 얼마에 샀는지예요. 여러 번 나눠 샀으면 산 금액을 받은 수량으로 나눈 값이에요(수수료는 빼고). 일부를 팔아도 평단가는 그대로예요. 지금 1주 값이 평단가보다 높으면 수익이에요.'],
        value: ['평가금액', '가진 주식을 지금 값으로 계산한 금액이에요. 지금 팔면 여기서 수수료만 빠져요.'],
        qty: ['수량', '가진 주식 수예요. 사기 창에서 ‘금액’으로 사면 1주보다 작게 나눠서도 살 수 있어서, 소수점까지 보일 수 있어요.'],
        live: ['지금 움직이는 종목', `평일에는 참가자가 사면 값이 오르고 팔면 내려요. ${Math.round((lv.depth || 1e8) / 100 / 10000)}만 원어치 거래가 약 1%를 움직여요. 기준가에서 위아래 ${Math.round((lv.cap || 0.1) * 100)}%까지만 움직이고, 거래가 없으면 ${Math.round((lv.halfLifeMin || 180) / 60)}시간마다 기준가와의 차이가 절반으로 줄어요.`],
        fee: ['수수료', `사고팔 때마다 금액의 ${(CFG.feeRate * 100).toFixed(1)}%를 내요. 너무 자주 사고팔면 그만큼 손해예요.`],
        cap: ['한 종목 최대', `한 종목에는 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지만 담을 수 있어요. 여러 종목에 나눠 담게 하는 규칙이에요.`],
        avg: ['예상 평균 가격', `사는 동안에는 값이 조금씩 오르고, 파는 동안에는 조금씩 내려요. ${Math.round((lv.depth || 1e8) / 100 / 10000)}만 원어치 거래가 약 1%를 움직여서, 많이 살수록 평균 가격이 조금 높아지고 많이 팔수록 조금 낮아져요. 실제로는 이 평균 가격으로 거래돼요.`],
        after: ['주문 뒤 가격', '내 주문이 끝난 뒤 이 종목의 값이에요. 다른 사람이 거래하지 않으면 몇 시간에 걸쳐 기준가 쪽으로 돌아가요.'],
        aiVotes: ['AI 큰손 의견', '최근 4주 동안 이 업종 질문에 AI마다 답한 횟수 가운데 이 브랜드를 언급한 횟수예요. ‘2위로 꼽음’은 그 AI가 이 업종 브랜드 가운데 두 번째로 많이 언급했다는 뜻이에요. 막대 길이는 오른쪽 숫자 그대로(답한 횟수 가운데 언급한 비율)예요.'],
        sources: ['AI가 참고한 출처', '이 질문에 답하면서 AI가 링크로 단 사이트예요. 같은 답에서 여러 번 인용해도 한 번으로 셌어요.'],
        orderKind: ['주문 방식', `시장가는 지금 값으로 바로 사고팔아요. 지정가는 1주 가격을 정해 두면 값이 그만큼 됐을 때 ${SERVER ? '서버가 대신' : '이 기기가'} 사고팔아요(이번 주 장이 끝날 때까지). 예약은 다음 결과가 나오면 첫 장에 그때 값으로 사고팔아요.`],
        limit: ['지정가', `1주 가격을 정해 두면, 1주 평균 가격이 그 값 이하(살 때)·이상(팔 때)이 될 때 정한 수량을 한 번에 사고팔아요. ${SERVER ? '화면을 닫아 둬도 서버가 체결해요. ' : ''}이번 주 장이 끝나는 토요일 밤 12시까지 체결되지 않으면 저절로 취소돼요.`],
        next: ['예약', '다음 측정 결과가 나오면 첫 장에 그때 값으로 사고팔아요. 일요일(휴장)에도 걸 수 있어요. 다음 주 값은 아직 모르니 살 때는 금액으로 정해요.'],
        held: ['묶이는 현금', '주문을 걸어 둔 동안 이 금액은 다른 주문이나 사고팔기에 쓸 수 없어요. 체결되면 실제로 낸 금액만 빠지고 나머지는 풀려요. 취소하면 바로 풀려요.'],
        heldQty: ['묶이는 수량', '팔기 주문을 걸어 둔 동안 이 수량은 따로 팔 수 없어요. 취소하면 바로 풀려요.'],
        quickBuy: ['1주 바로 사기', '지금 값으로 1주를 바로 사요. 처음 누르면 낼 금액을 보여 주고, 한 번 더 누르면 사요.'],
      };
      return T[key] || null;
    }
    // 용어 바로 옆에 두는 작은 ⓘ. 링크(a) 안에는 넣지 않습니다(누르면 링크로 넘어가 버림).
    const info = (key) => {
      const t = termText(key);
      return t ? `<button type="button" class="info" data-term="${key}" aria-label="${esc(t[0])} 설명" aria-expanded="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5"/><path d="M12 7.6v.1"/></svg></button>` : '';
    };

    /* ---------- 걸어 둔 주문 (지정가, 예약) ---------- */

    // 지정가가 끝나는 때(일요일 0시) → '12월 26일(토) 밤 12시'
    function endText(until) {
      const d = new Date(until - 1 + 9 * 3600 * 1000);
      return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일(${'일월화수목금토'[d.getUTCDay()]}) 밤 12시`;
    }
    const nextOpenText = () => (isStale() ? '새 결과가 들어오면 첫 장에' : `${md(addDays(M.weeks[LAST], 8))} 월요일 결과가 나온 뒤 첫 장에`);
    // 주문 한 줄의 글: { kind: '지정가', side: '사기', what: '3주', cond: '1주 32,600원 이하, 12월 26일(토) 밤 12시까지' }
    function orderText(o) {
      const isBuy = o.side === 'buy';
      return {
        kind: o.kind === 'limit' ? '지정가' : '예약',
        side: isBuy ? '사기' : '팔기',
        what: o.amount != null ? `${won(o.amount)}어치` : `${qtyFmt(o.qty)}주`,
        cond: o.kind === 'limit' ? `1주 ${won(o.px)} ${isBuy ? '이하' : '이상'}, ${endText(o.until)}까지` : nextOpenText(),
      };
    }
    // opts: { names: 종목 이름도 보임 (내 자산) }
    function orderList(ctx, list, opts = {}) {
      return `<ul class="list order-list">${list.map((o) => {
        const t = orderText(o);
        const s = M.stockById.get(o.id);
        const hold = o.side === 'buy' ? `묶인 현금 ${won(E.orders.cash(M, o))}` : `묶인 수량 ${qtyFmt(o.qty)}주`;
        return `<li class="order-row" data-oid="${esc(o.oid)}">
          <span class="order-main">
            ${opts.names && s ? `<a class="order-name" href="${esc(link.stock(s))}">${esc(s.name)}</a>` : ''}
            <span class="order-head"><span class="badge">${t.kind}</span> <span class="${o.side === 'buy' ? 'up' : 'down'}">${t.side}</span> ${esc(t.what)}</span>
            <span class="row-sub">${esc(t.cond)}</span>
            <span class="row-sub num">${esc(hold)}</span>
          </span>
          <button class="btn small soft" type="button" data-action="order-cancel" data-oid="${esc(o.oid)}" aria-label="${esc(`${s ? s.name + ' ' : ''}${t.kind} ${t.side} ${t.what} 주문 취소`)}">취소</button>
        </li>`;
      }).join('')}</ul>`;
    }

    /* ---------- 주소 ---------- */

    const dir = (p) => ROOT + p + (FILE ? 'index.html' : '');
    const slugOf = (s) => (s.slug != null ? String(s.slug) : s.id.slice(s.id.indexOf(':') + 1));
    const link = {
      home: () => dir(''),
      me: () => dir('') + '#/me',
      rank: () => dir('') + '#/rank',
      community: (q) => dir('') + '#/community' + (q || ''),
      cat: (key) => dir(`c/${encodeURIComponent(key)}/`),
      stock: (s) => dir(`c/${encodeURIComponent(s.cat)}/${encodeURIComponent(slugOf(s))}/`),
      question: (slug) => dir(`q/${encodeURIComponent(slug)}/`),
      vix: () => dir('vix/'),
      spread: () => dir('spread/'),
      daily: () => dir('') + '?daily=1', // 첫 화면을 열고 오늘의 5문제까지 (app.js takeDailyLink)
      start: (next) => dir('') + (next ? `?next=${encodeURIComponent(next)}` : '') + '#start',
      // 연습: 첫 화면 안에서 #/practice, 연습 중인 업종·종목은 #/practice/cat/업종, #/practice/stock/종목id
      practice: (sub) => dir('') + '#/practice' + (sub || ''),
      // 사이트 안의 경로 (정적 페이지 파일 위치, sitemap)
      paths: {
        cat: (key) => `c/${key}/`,
        stock: (s) => `c/${s.cat}/${slugOf(s)}/`,
        question: (slug) => `q/${slug}/`,
        vix: () => 'vix/',
        spread: () => 'spread/',
      },
    };
    // 연습 중에는 업종·종목도 연습 화면 안에서 엽니다(그 주의 시세로).
    const isPractice = (ctx) => !!ctx && ctx.mode === 'practice';
    // 첫 답 횟수: 17번, 함께 첫 번째를 나눠 센 것은 16.5번
    const countText = (n) => `${Number.isInteger(n) ? n : (Math.round(n * 10) / 10).toLocaleString('ko-KR')}번`;
    // 이름 옆에 짧게 붙일 때는 '14회': 'AI 첫 답 1번'은 1등으로도 읽힘
    const timesText = (n) => countText(n).replace(/번$/, '회');
    const catHref = (ctx, key) => (isPractice(ctx) ? link.practice('/cat/' + encodeURIComponent(key)) : link.cat(key));
    const stockHref = (ctx, s) => (isPractice(ctx) ? link.practice('/stock/' + encodeURIComponent(s.id)) : link.stock(s));
    // 바로 사기: 종목 화면을 열면서 사기 창을 엽니다(처음 온 사람은 닉네임 한 칸 뒤). 연습 중에는 쓰지 않습니다.
    const buyHref = (s) => link.stock(s) + '#buy';
    const homeCrumb = (ctx) => (isPractice(ctx) ? { href: link.practice(), label: '연습' } : { href: link.home(), label: '시장' });
    // 연습 시작 주: 가장 최근 측정에서 practiceWeeks주 전. 지난주와 비교할 수 있게 첫 측정 주는 뺍니다.
    const practiceStart = () => Math.max(1, LAST - (CFG.practiceWeeks || 8));
    const practiceWeeks = () => LAST - practiceStart();
    // 연습 중인 업종·종목 화면 위의 안내
    const practiceNote = (ctx) => (isPractice(ctx)
      ? `<p class="notice practice-note" role="note"><span>연습 중이에요. ${esc(weekDate(M.weeks[ctx.w]))} 주 시세로 사고팔아요.</span> <a href="${esc(link.practice())}">연습 화면으로</a></p>`
      : '');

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
    // 목록 아래 근거 줄: 이 목록이 나온 GenRank.com 페이지(업종, 브랜드, 질문).
    // 3개부터는 '출처: GenRank.com 페이지 N개' 한 줄로 접어, 위 목록과 같은 이름이 링크로 한 번 더 늘어서지 않게 합니다.
    // 연습은 지난 주로 돌아가 하는 것이라, 지금 순위가 미리 보이지 않게 붙이지 않습니다.
    function srcLine(ctx, label, pairs) {
      if (isPractice(ctx)) return '';
      const a = pairs.filter((p) => p[0]).map(([href, text]) => `<a href="${esc(href)}" target="_blank" rel="noopener">${esc(text)}</a>`);
      const list = a.map((x, i) => (i < a.length - 1 ? `<span>${x},</span>` : x)).join(' '); // 줄이 쉼표로 시작하지 않게 링크와 쉼표를 함께 묶음
      if (a.length > 2) return `<details class="src-line src-fold"><summary>출처: GenRank.com 페이지 ${a.length}개</summary><p>${list}</p></details>`;
      return a.length ? `<p class="src-line">${esc(label)}: ${list}</p>` : '';
    }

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
      rank: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 20h17"/><path d="M5 20v-6h4.5v6"/><path d="M9.5 20V8h5v12"/><path d="M14.5 20v-9H19v9"/></svg>',
      logo: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#15171c"/><path d="M7 21l6-6 4 4 8-9" fill="none" stroke="#e0323c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5"/></svg>',
      community: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 4.5h10a2 2 0 0 1 2 2v5.5a2 2 0 0 1-2 2H9.5l-4 3.5V14h-1a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2z"/><path d="M19.5 9.5h.5a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 20 18h-.5v2.5L16.5 18H13a1.5 1.5 0 0 1-1.5-1.5"/></svg>',
      pencil: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 19.5h4l10-10a2.1 2.1 0 0 0-4-4l-10 10z"/><path d="M13.5 6.5l4 4"/></svg>',
      comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11.5a7.5 7.5 0 0 1-11 6.6L4.5 19.5l1.4-4.2A7.5 7.5 0 1 1 20 11.5z"/></svg>',
      more: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5.5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="18.5" cy="12" r="1.8"/></svg>',
      close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L20 20"/></svg>',
      heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.2s-7.8-4.7-7.8-10.4A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.8 2.5c0 5.7-7.8 10.4-7.8 10.4z"/></svg>',
      clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
      quiz: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M8.3 12.3l2.5 2.5 4.9-5.3"/></svg>',
      out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 16l8-8M9.5 8H16v6.5"/></svg>',
    };

    // back: 위 단계 페이지 주소. 자바스크립트가 없어도 동작하도록 링크로 둡니다.
    // crumbs: [{ href, label }] 지금 화면의 상위 경로. PC에서만 제목 위에 보입니다 (휴대폰은 뒤로 버튼).
    // extra: 제목 옆에 붙일 조각 (종목 화면의 작은 가격)
    // opts.plain: 화면 안에 따로 큰 제목(h1)이 있으면 머리글 제목은 제목 요소로 두지 않습니다(h1이 둘이 되지 않게).
    function topbar(title, back, crumbs, extra, opts = {}) {
      const trail = crumbs && crumbs.length
        ? `<nav class="crumbs" aria-label="현재 위치"><ol>${crumbs.map((c) => `<li><a href="${esc(c.href)}">${esc(c.label)}</a></li>`).join('')}</ol></nav>`
        : '';
      return `<header class="topbar${trail ? ' has-crumbs' : ''}">
        ${back ? `<a class="icon-btn" href="${esc(back)}" aria-label="뒤로">${ICON.back}</a>` : ''}
        ${opts.plain ? `<p class="topbar-title">${esc(title)}</p>` : `<h1>${esc(title)}</h1>`}${extra || ''}${trail}
        <button type="button" class="icon-btn top-search" data-action="search" aria-label="종목 검색">${ICON.search}</button>
      </header>`;
    }

    // 휴대폰: 아래 탭 막대. PC(1024px 이상): 맨 위 막대. 두 곳의 메뉴는 같고, 로고와 내 자산 요약과 검색은 PC에서만 보입니다
    // (휴대폰은 첫 화면 머리에 로고와 돋보기가 있음). 자산 칸(data-slot)은 app.js가 그린 뒤에 채웁니다.
    // quiet: 연습 중(지난 주로 돌아간 화면)이면 이번 주 답을 보여 주는 '오늘의 5문제'를 빼요
    function tabbar(active, quiet) {
      const under = active === 'spread' || active === 'vix'; // 시장 아래의 두 페이지에서는 '시장'이 켜짐
      const tab = (href, key, label, act = '') => `<a href="${esc(href)}"${act}${active === key ? ' aria-current="page"' : under && key === 'market' ? ' class="is-in"' : ''}>${ICON[key]}<span>${label}</span></a>`;
      return `<nav class="tabbar" aria-label="메뉴"><div class="tab-in">
        <a class="tab-brand" href="${esc(link.home())}">${ICON.logo}<span>AI 브랜드 증시</span></a>
        ${tab(link.home(), 'market', '시장')}${PD && !quiet ? tab(link.daily(), 'quiz', '오늘의 5문제', ' data-action="pd-try"') : ''}${tab(link.me(), 'wallet', '내 자산')}${COMMUNITY ? tab(link.community(), 'community', '커뮤니티') : ''}${SERVER ? tab(link.rank(), 'rank', '순위') : ''}
        <div class="tab-asset" data-slot="side-asset"></div>
        <button type="button" class="tab-search" data-action="search" aria-keyshortcuts="/">${ICON.search}<span>종목 검색</span><kbd aria-hidden="true">/</kbd></button>
      </div></nav>`;
    }
    // PC 맨 위 막대의 내 자산 요약. 시작 전이면 비워 둡니다(사는 곳은 화면 안의 [사기]).
    function sideAsset(ctx) {
      if (!ctx || !ctx.pf) return '';
      const v = ctx.value ? ctx.value() : pfValue(ctx.pf, ctx.w);
      const r = v / CFG.startCash - 1;
      return `<a class="side-asset" href="${esc(link.me())}"><span class="side-label">${esc(ctx.nick)}님의 자산</span>
        <strong class="num" data-live-total>${won(v)}</strong><span class="${sign(Number((r * 100).toFixed(2)) / 100)} num" data-live-ret>${esc(pct(r, 2))}</span></a>`;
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
      return `<span class="${sign(r)} num">${esc(pct(x, d))}</span>`;
    }

    // 지난주보다 +2,920원 (+13.3%)
    function diffText(p, p0, d = 1) {
      if (p == null || !p0) return '<span class="flat">이번 주 새로 상장</span>';
      const r = p / p0 - 1;
      const diff = Math.round(p - p0);
      return `<span class="${sign(r)} num">${diff > 0 ? '+' : diff < 0 ? '-' : ''}${won(Math.abs(diff))} (${esc(pct(r, d))})</span>`;
    }

    // 업종 그림 (같은 분야는 같은 색 계열, js/pics.js)
    function pic(catKey, big) {
      const c = M.catByKey.get(catKey);
      const sec = c ? c.sector : '';
      return `<span class="pic${big ? ' pic-lg' : ''}" data-fam="${PICS.family(sec)}" aria-hidden="true">${PICS.svg(catKey, sec)}</span>`;
    }

    // opts.dev: 변화 대신 '이번 주 기준가보다' (지금 움직이는 종목)
    // opts.base: 실시간 값 대신 기준가와 GenRank 결과의 변화 (결과 순서로 늘어놓은 목록)
    // opts.mark: 검색어와 맞은 자리 [시작, 끝) (이름에서 굵게)
    // opts.find: 검색 결과 줄. 같은 이름이 여러 업종에 있을 수 있어 아래 줄은 업종 이름만 적습니다.
    // opts.quote: 첫 화면 '브랜드 주식'의 시세 줄. 이름과 업종, 오른쪽에 값과 등락. PC에서는 다섯이 나란한 칸이 되고 가운데에 최근 9주 차트가 보입니다(css .quotes).
    // 업종마다 그 주에 AI의 첫 번째 답을 잰 (질문, AI) 수. 0이면(질문이 없는 업종·주) 'AI 첫 답'을 적지 않습니다(0번으로 오해하지 않게).
    const firstPairsCache = new Map();
    function firstPairs(cat, w) {
      if (!(CFG.divRate > 0) || w == null) return 0;
      const key = cat + '|' + w;
      if (!firstPairsCache.has(key)) {
        firstPairsCache.set(key, QUESTIONS.filter((q) => q.cat === cat && q.first && Array.isArray(q.first.m))
          .reduce((a, q) => a + q.first.m.filter((row) => row && row[w] != null).length, 0));
      }
      return firstPairsCache.get(key);
    }
    // 한 주 가격제한폭(cfg.weekCap)에 닿은 종목은 등락률 앞에 '상한가'·'하한가'. 호가 단위로 반올림해 30%에 조금 못 미칠 수 있음
    const limTag = (r) => (r != null && CFG.weekCap > 0 && Math.abs(r) >= CFG.weekCap - 0.005 ? `<small class="lim ${sign(r)}">${r > 0 ? '상한가' : '하한가'}</small> ` : '');
    function stockRow(ctx, s, opts = {}) {
      const w = ctx.w;
      const live = !!ctx.px && !opts.base;
      const p = live ? ctx.px(s) : M.price(s, w);
      const c = live ? ctx.chg(s) : M.change(s, w);
      const rank = s.ranks[w];
      const cat = M.catByKey.get(s.cat);
      const n = opts.dev && ctx.live ? ctx.live.people(s.id) : 0;
      // 값 옆에 발견: 그 주 AI가 이 브랜드를 첫 번째로 말한 횟수(배당의 근거). 좁은 줄에서도 보이게 업종 이름보다 앞에 둡니다.
      // 업종 화면 줄은 왼쪽 숫자가 GenRank 순위라 'GenRank N위' 대신 이것만 적습니다.
      const fc = !opts.find && firstPairs(s.cat, w) ? M.firstCount(s, w) : null;
      const first = fc != null ? `AI 첫 답 ${timesText(fc)}` : '';
      const sub = opts.quote ? cat.name : opts.showCat ? (first ? first + ', ' : '') + cat.name + (opts.find && !M.isOpen(s.cat, w) ? ', 이번 주 측정 없음' : '') + (n ? ` · 오늘 ${n}명` : '')
        : rank != null ? first || `GenRank ${rank}위` : '순위권 밖' + (fc ? `, ${first}` : '');
      // '…'로 자르지 않음: 자리가 모자라면 업종 이름을 통째로 뺌 (css .row-sub.fit)
      const subHtml = first && sub.startsWith(first + ', ') && opts.showCat ? `<span class="row-sub fit"><span>${esc(first)}</span><span>${esc(sub.slice(first.length))}</span></span>` : `<span class="row-sub">${esc(sub)}</span>`;
      // 줄마다 눈에 띄는 것은 하나: 작은 차트가 있는 줄(첫 화면 시세, 업종 순위)은 업종 그림을 빼고, 차트가 없는 줄에만 그림을 둡니다
      const lead = (opts.showRank ? `<span class="row-rank num">${rank != null ? rank : '–'}</span>` : '') + (opts.quote || opts.spark ? '' : pic(s.cat));
      const spark = opts.quote ? sparkline(s, w, true, opts.span) : opts.spark ? `<span>${sparkline(s, w)}</span>` : '';
      const chg = opts.dev
        ? `<span class="row-chg"${live ? ` data-pd="${esc(s.id)}"` : ''}>${changeText(ctx.live.dev(s), 2)}</span>`
        : `<span class="row-chg"${live ? ` data-pc="${esc(s.id)}"` : ''}>${c == null ? `<span class="flat">${p == null ? '순위권 밖' : '새로 상장'}</span>` : (live ? '' : limTag(c)) + changeText(c)}</span>`;
      return `<li><a class="row${opts.spark ? ' with-spark' : ''}${opts.showRank ? ' with-rank' : ''}" href="${esc(stockHref(ctx, s))}">
        ${lead}
        <span class="row-main"><span class="row-name">${markName(s.name, opts.mark)}</span>${subHtml}</span>
        ${spark}
        <span class="row-end"><span class="row-price num"${live ? ` data-px="${esc(s.id)}"` : ''}>${p != null ? won(p) : '–'}</span>${chg}</span>${opts.quote ? '<span class="chev" aria-hidden="true"></span>' : ''}
      </a></li>`;
    }

    /* ---------- 종목 검색 ----------
     * 이름 일부만 적어도 찾고, 띄어쓰기·대소문자·기호(+ · 괄호 등)는 빼고 비교합니다.
     * 한글은 첫 자음만 적어도(ㅁㅅㅌㅊ) 찾고, 치는 중인 마지막 글자도 맞춰 봅니다: '맘스ㅌ', '맘스터'(→ 맘스터치),
     * 겹모음이 되기 전의 '고'(→ 과), 받침이 다음 글자로 넘어가기 전의 '성'(→ 서울), '달'(→ 닭), '닭'(→ 달걀).
     */
    const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
    // 받침 번호(1~27) → 같은 자음이 다음 글자 첫소리일 때의 번호. 겹받침은 -1 (JONG_SPLIT로 나눔)
    const JONG_CHO = [-1, 0, 1, -1, 2, -1, -1, 3, 5, -1, -1, -1, -1, -1, -1, -1, 6, 7, -1, 9, 10, 11, 12, 14, 15, 16, 17, 18];
    // 겹받침 → [앞 받침 번호, 뒤 자음의 첫소리 번호]
    const JONG_SPLIT = { 3: [1, 9], 5: [4, 12], 6: [4, 18], 9: [8, 0], 10: [8, 6], 11: [8, 7], 12: [8, 9], 13: [8, 16], 14: [8, 17], 15: [8, 18], 18: [17, 9] };
    // 겹모음 → 앞 모음 ('고' 다음에 ㅏ를 치면 '과')
    const JUNG_FIRST = { 9: 8, 10: 8, 11: 8, 14: 13, 15: 13, 16: 13, 19: 18 };
    const SKIP = /[\s·.,\-_'’&()+/]/;
    const hangul = (ch) => {
      const c = ch ? ch.charCodeAt(0) - 0xac00 : -1;
      return c >= 0 && c < 11172 ? { cho: Math.floor(c / 588), jung: Math.floor((c % 588) / 28), jong: c % 28 } : null;
    };
    const foldQuery = (q) => [...String(q || '').normalize('NFC')].filter((ch) => !SKIP.test(ch)).map((ch) => ch.toLowerCase()).join('');
    // 비교할 글자들과, 그 글자가 원래 이름의 몇 번째인지
    function foldName(name) {
      const chars = [], at = [];
      for (let i = 0; i < name.length; i++) {
        if (SKIP.test(name[i])) continue;
        chars.push(name[i].toLowerCase());
        at.push(i);
      }
      return { chars, at };
    }
    // 한 글자 비교. last: 검색어의 마지막 글자(아직 치는 중일 수 있음), next: 이름에서 그다음 글자
    function charHit(q, n, last, next) {
      if (q === n) return true;
      const hn = hangul(n);
      const ci = CHO.indexOf(q);
      if (ci >= 0) return !!hn && hn.cho === ci; // 첫 자음만
      const hq = last && hn ? hangul(q) : null;
      if (!hq || hq.cho !== hn.cho) return false;
      if (hq.jung !== hn.jung) return !hq.jong && JUNG_FIRST[hn.jung] === hq.jung; // '고' → 과, 괴
      if (!hq.jong) return true; // '터' → 터, 턴, 텀
      if (JONG_SPLIT[hn.jong] && JONG_SPLIT[hn.jong][0] === hq.jong) return true; // '달' → 닭
      const hx = hangul(next);
      if (!hx) return false;
      if (!hn.jong && JONG_CHO[hq.jong] === hx.cho) return true; // '성' → 서울
      const sp = JONG_SPLIT[hq.jong];
      return !!sp && hn.jong === sp[0] && hx.cho === sp[1]; // '닭' → 달걀
    }
    // 검색어가 처음 맞는 자리 [시작, 끝) (원래 이름 기준), 없으면 null
    function findIn(f, q) {
      const L = q.length;
      for (let i = 0; i + L <= f.chars.length; i++) {
        let ok = true;
        for (let k = 0; k < L && ok; k++) ok = charHit(q[k], f.chars[i + k], k === L - 1, f.chars[i + k + 1]);
        if (ok) return [f.at[i], f.at[i + L - 1] + 1];
      }
      return null;
    }
    let searchIndex = null;
    // 결과: 업종 3개까지, 종목은 이름이 똑같은 것 → 이름 앞부분부터 맞는 것 → 지금 살 수 있는 것 → GenRank 순위 → 짧은 이름 순
    function searchAll(query, limit = 30) {
      const q = foldQuery(query);
      if (!q) return null;
      if (!searchIndex) {
        searchIndex = {
          stocks: M.data.stocks.map((s) => ({ s, f: foldName(s.name) })),
          cats: M.data.categories.map((c) => ({ c, f: foldName(c.name) })),
        };
      }
      // tier: 0 이름이 똑같음(비교하는 글자 기준), 1 앞부분부터 맞음, 2 가운데에서 맞음
      const hits = (list) => list.reduce((out, x) => {
        const m = findIn(x.f, q);
        if (m) out.push(Object.assign({ m, tier: m[0] > x.f.at[0] ? 2 : x.f.chars.length === q.length ? 0 : 1 }, x));
        return out;
      }, []);
      const rankOf = (s) => (s.ranks[LAST] != null ? s.ranks[LAST] : 1e9);
      const stocks = hits(searchIndex.stocks).sort((a, b) => a.tier - b.tier
        || M.isListed(b.s, LAST) - M.isListed(a.s, LAST)
        || rankOf(a.s) - rankOf(b.s)
        || a.s.name.length - b.s.name.length
        || a.s.name.localeCompare(b.s.name, 'ko'));
      const cats = hits(searchIndex.cats).sort((a, b) => a.tier - b.tier || a.c.name.length - b.c.name.length).slice(0, 3);
      return { cats, stocks: stocks.slice(0, limit), total: stocks.length };
    }
    function markName(name, m) {
      return m ? `${esc(name.slice(0, m[0]))}<mark>${esc(name.slice(m[0], m[1]))}</mark>${esc(name.slice(m[1]))}` : esc(name);
    }
    // 빈 검색 칸 안내의 예시: 실제 데이터의 상장 종목에서 한글로만 된 3~5글자 이름
    function searchExample() {
      for (const c of M.data.categories) {
        const s = M.ranking(c.key, LAST).find((x) => /^[가-힣]{3,5}$/.test(x.name));
        if (s) return { name: s.name, cho: [...s.name].map((ch) => CHO[hangul(ch).cho]).join(''), ga: hangul(s.name.slice(-1)).jong ? '이' : '가' };
      }
      return null;
    }
    // 검색 창의 결과 칸. say: 화면 읽기 프로그램에 알려 줄 한 줄
    function searchResults(ctx, query) {
      const r = searchAll(query);
      if (!r) {
        const ex = searchExample();
        const recent = idRows(ctx, ctx.recent, 8);
        return { html: `${recent ? `<div class="search-head"><h3 class="search-group">최근 본 종목</h3><button type="button" class="link-btn small" data-action="recent-clear">지우기</button></div>${recent}` : ''}
          <p class="search-hint">브랜드나 업종 이름을 몇 글자만 적어도 찾아요.${ex ? `<br>첫 자음만 적어도 돼요. ${esc(ex.cho)}만 적으면 ${esc(ex.name)}${ex.ga} 나와요.` : ''}</p>`, say: '' };
      }
      if (!r.cats.length && !r.stocks.length) {
        return { html: `<p class="search-empty">‘${esc(String(query).trim())}’에 맞는 브랜드나 업종이 없어요. 글자를 줄이거나 첫 자음만 적어 보세요.</p>`, say: '맞는 브랜드나 업종이 없어요' };
      }
      const cats = r.cats.length ? `<h3 class="search-group">업종</h3><ul class="list search-hits">${r.cats.map(({ c, m }) => {
        const n = M.ranking(c.key, LAST).filter((s) => s.ranks[LAST] <= CFG.listTop).length;
        const sub = M.isOpen(c.key, LAST) ? `상장 종목 ${n}개` : '이번 주 측정이 없어 쉬는 업종';
        return `<li><a class="row" href="${esc(catHref(ctx, c.key))}">${pic(c.key)}<span class="row-main"><span class="row-name">${markName(c.name, m)}</span><span class="row-sub">${esc(sub)}</span></span></a></li>`;
      }).join('')}</ul>` : '';
      const more = r.total - r.stocks.length;
      const stocks = r.stocks.length ? `<h3 class="search-group">종목 <span class="num">${r.total}</span></h3><ul class="list search-hits">${r.stocks.map(({ s, m }) => stockRow(ctx, s, { showCat: true, mark: m, find: true })).join('')}</ul>
        ${more > 0 ? `<p class="search-more">${more}개 더 있어요. 이름을 더 적으면 좁혀져요.</p>` : ''}` : '';
      const found = [r.total ? `종목 ${r.total}개` : '', r.cats.length ? `업종 ${r.cats.length}개` : ''].filter(Boolean).join(', ');
      return { html: cats + stocks, say: `${found}를 찾았어요` };
    }
    // 휴대폰 첫 화면의 검색 칸 (PC는 맨 위 막대에 있어 숨김)
    function homeSearch() {
      return `<div class="home-search-wrap"><button type="button" class="home-search" data-action="search">${ICON.search}<span>브랜드나 업종 이름으로 찾기</span></button></div>`;
    }

    /* ---------- 관심 종목(♡)과 최근 본 종목 ----------
     * 목록은 app.js가 이 기기에 저장하고 ctx.watch / ctx.recent (종목 id 배열, 최근 것이 앞)로 넘깁니다. */
    function watchBtn(ctx, s) {
      const on = !!(ctx.watch && ctx.watch.includes(s.id));
      return `<button type="button" class="watch-btn" data-action="watch" data-id="${esc(s.id)}" aria-pressed="${on}" aria-label="관심 종목">${ICON.heart}<span>관심</span></button>`;
    }
    // id 목록 → 종목 줄 (업종 이름과 지금 값)
    function idRows(ctx, ids, max = Infinity) {
      const list = (ids || []).map((id) => M.stockById.get(id)).filter(Boolean).slice(0, max);
      return list.length ? `<ul class="list">${list.map((s) => stockRow(ctx, s, { showCat: true })).join('')}</ul>` : '';
    }
    // 첫 화면의 관심 종목 칸 (담은 것이 있을 때만)
    function watchSection(ctx) {
      const rows = idRows(ctx, ctx.watch);
      return rows ? `<section class="sec" id="watch-sec"><h2 class="sec-title">관심 종목<span class="num sec-count">${ctx.watch.filter((id) => M.stockById.has(id)).length}</span></h2>${rows}</section>` : '';
    }

    // 작은 차트: 몇 주의 흐름은 한 색 선, 끝점만 옆에 적힌 '지난주보다'의 빨강·파랑. 여러 주의 흐름과 한 주 등락이 서로 다른 말을 하지 않습니다.
    // 기본은 최근 7주 동안. big: 첫 화면 시세의 차트로 최근 9주 동안. 휴대폰은 이름과 값 사이에 작게, PC는 칸 가운데에 크게(크기와 굵기는 css .spark-big)
    // span: 나란한 차트가 함께 쓰는 세로 폭(가장 크게 움직인 종목의 최고÷최저). 많이 움직인 종목과 덜 움직인 종목이 눈으로 견줘집니다
    const BIG_WEEKS = 9;
    function sparkline(s, w, big, span) {
      const n = Math.min(w, big ? BIG_WEEKS : 7), pts = [];
      for (let i = 0; i <= n; i++) { const v = M.price(s, w - n + i); if (v != null) pts.push([i, v]); }
      if (pts.length < 2) return '';
      const vals = pts.map(([, v]) => v), hi = Math.max(...vals), lo = Math.min(...vals), ratio = span || hi / lo;
      const [W, H, pad, r] = big ? [174, 52, 6, 3.8] : [56, 24, 4, 2.6];
      const at = pts.map(([i, v]) => [1 + (i / n) * (W - 2 - r), H / 2 - (ratio > 1 ? Math.log(v / Math.sqrt(hi * lo)) / Math.log(ratio) : 0) * (H - 2 * pad)].map((c) => c.toFixed(1)));
      const [[a, was], [b, now]] = pts.slice(-2), chg = a === n - 1 && b === n ? now - was : 0; // 이번 주 값이 없거나 이번 주에 처음 상장이면 색 없이
      const col = `var(--${chg > 0 ? 'rise' : chg < 0 ? 'fall' : 'ink-3'})`, d = (p) => `M${p.map((c) => c.join()).join('L')}`, [x, y] = at[at.length - 1];
      return `<svg class="spark${big ? ' spark-big' : ''}" viewBox="0 0 ${W} ${H}" aria-hidden="true">${big ? `<path class="spark-area" d="${d(at)}L${x},${H}L${at[0][0]},${H}Z"/>` : ''}<path class="spark-line" d="${d(at)}"/><circle cx="${x}" cy="${y}" r="${r}" fill="${col}"/></svg>`;
    }

    /* ---------- 차트 (종목 시세, 자산) ---------- */

    // 차트는 놓일 자리의 실제 폭으로 그려서 눈금 글씨가 늘거나 줄지 않게 합니다. 미리 그린 HTML(Node)은 360.
    // 휴대폰은 화면 폭, PC(1024px 이상)는 왼쪽 칸(side면 오른쪽 칸)의 폭에서 판 안쪽 여백을 뺀 값 (칸 나누기와 여백은 css .cols, .sec와 같음)
    function chartWidth(side) {
      const el = typeof window === 'undefined' || !window.matchMedia ? null : document.querySelector('.app');
      if (!el) return 360;
      const cs = getComputedStyle(el);
      const content = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (!window.matchMedia('(min-width: 1024px)').matches) return Math.max(240, Math.round(content) - 40);
      const [a, gap, pad] = window.matchMedia('(min-width: 1280px)').matches ? [0.6, 20, 56] : [1.25 / 2.25, 16, 44];
      return Math.max(240, Math.min(640, Math.round((content - gap) * (side ? 1 - a : a)) - pad));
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
    const shortDate = (label) => String(label).replace(/(\d+)월 (\d+)일/, '$1/$2'); // 차트 아래 날짜: 12월 27일 → 12/27

    const CHART_INK = {
      light: { grid: '#eef0f4', axis: '#e7e9ee', text: '#4e5461', cross: '#15171c', ring: '#fff', up: 'var(--rise)', down: 'var(--fall)', fill: 0.07 },
      dark: { grid: 'rgba(255,255,255,0.08)', axis: 'rgba(255,255,255,0.18)', text: 'rgba(255,255,255,0.62)', cross: '#fff', ring: '#15171c', up: '#ff7378', down: '#76a0ff', fill: 0.1 },
    };

    function chartSvg(series, opts) {
      const g = chartGeom(series, opts.w || chartWidth());
      const { W, H, padX, padR, plotW, vals, lo, hi, x, y } = g;
      const ink = CHART_INK[opts.dark ? 'dark' : 'light'];
      const n = series.length;
      const last = n - 1;
      const ref = opts.ref != null ? opts.ref : null;
      const col = vals[last] >= (ref != null ? ref : vals[0]) ? ink.up : ink.down;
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
            + `<text x="${W - 2}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="${ink.text}">${esc(tickText(v, step))}</text>`;
        }
      }
      // 아래 날짜: 자리만큼만, 처음과 마지막은 늘 보이게. 눈금 자리를 정해 둔 점(p.tick)이 있으면 그 자리에만 (실시간 차트)
      const maxLabels = Math.max(2, Math.floor(plotW / 58));
      let idx = series.map((p, i) => (p.tick ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 2) {
        const every = Math.max(1, Math.ceil(last / (maxLabels - 1)));
        idx = [];
        for (let i = 0; i <= last; i += every) idx.push(i);
        if (idx[idx.length - 1] !== last) { if (last - idx[idx.length - 1] < every * 0.6) idx.pop(); idx.push(last); }
      }
      const ticks = n > 1 ? idx.map((i) => {
        const anchor = x(i) < padX + 14 ? 'start' : x(i) > padX + plotW - 14 ? 'end' : 'middle';
        return `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${g.base}" y2="${g.base + 4}" stroke="${ink.axis}" stroke-width="1"/>`
          + `<text x="${x(i).toFixed(1)}" y="${H - 5}" text-anchor="${anchor}" font-size="12" fill="${ink.text}">${esc(series[i].tick || shortDate(series[i].label))}</text>`;
      }).join('') : '';

      const label = (i, v, above) => {
        const tx = x(i);
        const anchor = tx < 80 ? 'start' : tx > padX + plotW - 70 ? 'end' : 'middle';
        const ty = above ? y(v) - 9 : y(v) + 17;
        return `<text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${anchor}" font-size="12" font-weight="600" fill="${ink.text}">${above ? '최고' : '최저'} ${esc(opts.fmt(v))}</text>`;
      };
      return `<svg class="chart" style="--h:${H}px" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-roledescription="차트"
          aria-label="${esc(opts.label)}. ${esc(series[0].label)} ${esc(opts.fmt(vals[0]))}에서 ${esc(series[last].label)} ${esc(opts.fmt(vals[last]))}. 방향키로 ${opts.unit || '주'}마다 값을 볼 수 있어요."
          data-chart="${esc(opts.id)}">
        ${grid}
        <line x1="${padX}" x2="${W - padR + 6}" y1="${g.base}" y2="${g.base}" stroke="${ink.axis}" stroke-width="1"/>
        ${ref != null && ref >= g.lo - g.span * 0.06 && ref <= g.hi + g.span * 0.06 ? `<line class="ref-line" x1="${padX}" x2="${padX + plotW}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="${ink.text}" stroke-width="1" stroke-dasharray="2 3" opacity="0.7"/>` : ''}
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

    /* ---------- 종목 주간 차트 ----------
     * 한 주에 값이 하나(그 주 GenRank 결과로 매긴 기준가)라 봉이 아니라 선입니다.
     * 오른쪽에 값 눈금과 지금 값(색 칸, 점선으로 끝 점과 이어짐), 아래에 날짜. 색은 지난주보다 오름·내림. 가진 종목이면 검은 점선이 내 평단가.
     * 그리기와 손가락 반응(app.js bindChart)이 같은 좌표를 씁니다.
     */
    function weekGeom(cs, W = 360, extra = []) {
      const n = cs.length;
      const H = W >= 460 ? 260 : 224;
      const vals = cs.map((c) => c.c);
      let lo = Math.min(...vals), hi = Math.max(...vals);
      for (const v of extra) if (v != null && isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } // 평단가도 보이게
      if (hi === lo) { lo -= hi * 0.05 || 1; hi += hi * 0.05 || 1; } // 한 번도 안 움직였으면 가운데에 곧은 선
      // 눈금 사이: 끊어 읽기 좋은 값 가운데, 어느 눈금도 지금 값의 색 칸과 어중간하게 겹치지 않는 첫 번째. 선은 늘 맨 아래 눈금과 맨 위 눈금 사이에
      const now = vals[n - 1], tall = H - 42;
      const fit = (gap) => { const t0 = Math.floor(lo / gap), t1 = Math.ceil(hi / gap), off = Math.abs(now / gap - Math.round(now / gap)) * tall / (t1 - t0); return { gap, t0, t1, ok: off < 0.5 || off >= 19 }; };
      const fits = [3, 4, 2, 5].map((k) => fit(niceStep(hi - lo, k)));
      const { gap, t0, t1 } = fits.find((f) => f.ok) || fits[0];
      const ticks = Array.from({ length: t1 - t0 + 1 }, (_, k) => (t0 + k) * gap);
      const axis = Math.ceil(Math.max(textW(num(vals[n - 1]), 12) + 12, ...ticks.map((v) => textW(num(v), 12)))); // 오른쪽 값 자리
      const base = H - 30, padT = 12, padL = 18, padR = axis + 16; // 왼쪽은 첫 날짜 글씨의 반
      const step = (W - padL - padR) / (n - 1);
      const x = (i) => padL + i * step;
      const y = (v) => padT + (1 - (v / gap - t0) / (t1 - t0)) * (base - padT);
      const ix = (px) => Math.max(0, Math.min(n - 1, Math.round((px - padL) / step)));
      return { W, H, base, padT, vals, x, y, ix, ticks, axis, right: W - axis - 6 };
    }
    // 글자가 차지하는 폭(어림): 한글 0.9칸, 숫자 0.62칸, 쉼표·빈칸 0.34칸
    const textW = (t, size) => [...t].reduce((a, c) => a + (/[가-힣]/.test(c) ? 0.9 : /\d/.test(c) ? 0.62 : 0.34), 0) * size;
    function weekSvg(cs, opts) {
      const g = weekGeom(cs, opts.w || chartWidth(), [opts.avg]);
      const { W, H, base, padT, vals, x, y, ticks, axis, right } = g;
      const ink = CHART_INK.light;
      const last = cs.length - 1, now = vals[last];
      const col = now > cs[last].o ? ink.up : now < cs[last].o ? ink.down : ink.text;
      const at = vals.map((v, i) => [x(i), y(v)]);
      const pts = at.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`);
      // 값 눈금: 지금 값의 색 칸과 겹치는 눈금은 숫자만 빼고 선은 둠 (선 사이가 늘 고르게)
      const grid = ticks.map((v) => {
        const yy = y(v), name = Math.abs(yy - y(now)) < 19 ? '' : `<text class="wk-tick" x="${W}" y="${(yy + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="${ink.text}">${esc(num(v))}</text>`;
        return `<line x1="0" x2="${right}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${ink.grid}" stroke-width="1"/>${name}`;
      }).join('');
      const nowMark = `<rect x="${W - axis}" y="${(y(now) - 11).toFixed(1)}" width="${axis}" height="22" rx="6" fill="${col}"/>`
        + `<text class="wk-nowpx" x="${(W - axis / 2).toFixed(1)}" y="${(y(now) + 4.2).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${esc(num(now))}</text>`;

      // 내 평단가: 검은 점선과 글씨. 글씨는 점선 위아래에서 지금 값 점을 피하고 차트 선도 가리지 않는 첫 자리에 (왼쪽 끝부터 찾음)
      let avgMark = '';
      if (opts.avg != null) {
        const ya = y(opts.avg), text = `평단가 ${won(opts.avg)}`, w = textW(text, 12);
        const dot = [at[last][0] - 12, at[last][1] - 12, at[last][0] + 12, at[last][1] + 12];
        // 선이 글씨 칸을 지나는지: 이웃한 두 점을 이은 선분이 가로 범위에 드는 구간과 세로 범위에 드는 구간이 겹치면 지남 (가파른 선도 놓치지 않음)
        const within = (p, q, c, d) => (p === q ? (p > c && p < d ? [0, 1] : [1, 0]) : [(c - p) / (q - p), (d - p) / (q - p)].sort((m, n) => m - n));
        const onLine = (b) => at.some(([a, c], i) => {
          if (!i) return false;
          const [a0, c0] = at[i - 1], h = within(a0, a, b[0] - 3, b[2] + 3), v = within(c0, c, b[1] - 2, b[3] + 2);
          return Math.max(0, h[0], v[0]) < Math.min(1, h[1], v[1]);
        });
        const spots = Array.from({ length: 21 }, (_, k) => k / 20 * (right - w)).flatMap((bx) => [[bx, -6], [bx, 16]]).map(([bx, dy]) => {
          const b = [bx, ya + dy - 11, bx + w, ya + dy + 3];
          const hit = b[0] < dot[2] && dot[0] < b[2] && b[1] < dot[3] && dot[1] < b[3];
          return { bx, by: ya + dy, cost: (hit ? 10 : 0) + (b[1] < 0 || b[3] > base ? 10 : 0) + (onLine(b) ? 1 : 0) };
        });
        const s = spots.reduce((p, q) => (q.cost < p.cost ? q : p));
        avgMark = `<line class="avg-line" x1="0" x2="${right}" y1="${ya.toFixed(1)}" y2="${ya.toFixed(1)}" stroke="${ink.cross}" stroke-width="1.2" stroke-dasharray="6 4" opacity="0.7"/>`
          + `<text class="avg-label" x="${s.bx.toFixed(1)}" y="${s.by.toFixed(1)}" font-size="12" font-weight="700" fill="${ink.cross}" stroke="#fff" stroke-width="3" paint-order="stroke">${esc(text)}</text>`;
      }

      // 아래 날짜: 처음 주와 이번 주, 그리고 그 사이를 같은 간격으로 나눌 수 있을 때 그 주들 (한 칸이 56px 넘게)
      let cut = Math.min(last, Math.max(1, Math.floor((x(last) - x(0)) / 56)));
      while (last % cut) cut--;
      const dates = Array.from({ length: cut + 1 }, (_, k) => k * last / cut)
        .map((i) => `<line x1="${x(i).toFixed(1)}" x2="${x(i).toFixed(1)}" y1="${base}" y2="${base + 4}" stroke="${ink.text}" stroke-width="1" opacity="0.5"/><text class="wk-date" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="${ink.text}">${esc(shortDate(cs[i].label))}</text>`).join('');
      return `<svg class="chart week" style="--h:${H}px" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-roledescription="차트"
          aria-label="${esc(opts.label)}. ${esc(cs[0].label)} ${esc(won(vals[0]))}에서 ${esc(cs[last].label)} ${esc(won(now))}. 방향키로 주마다 값을 볼 수 있어요."
          data-chart="${esc(opts.id)}" data-kind="week"${opts.avg != null ? ` data-fit="${opts.avg}"` : ''}>
        <defs><linearGradient id="wk-fade" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity="0.14"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
        ${grid}
        <path d="M${pts.join('L')}L${x(last).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z" fill="url(#wk-fade)"/>
        ${opts.avg != null && Math.abs(y(opts.avg) - y(now)) < 3 ? '' : `<line class="wk-now-line" x1="0" x2="${W - axis}" y1="${y(now).toFixed(1)}" y2="${y(now).toFixed(1)}" stroke="${col}" stroke-width="1" stroke-dasharray="2 3" opacity="0.7"/>`}${avgMark}
        <path class="wk-line" d="M${pts.join('L')}" fill="none" stroke="${col}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
        <circle class="wk-now" cx="${at[last][0].toFixed(1)}" cy="${at[last][1].toFixed(1)}" r="5" fill="${col}" stroke="${ink.ring}" stroke-width="2"/>
        ${nowMark}${dates}
        <g class="cross" visibility="hidden">
          <line y1="${padT - 6}" y2="${base}" stroke="${ink.cross}" stroke-width="1" stroke-opacity="0.45"/>
          <circle r="5" fill="${ink.cross}" stroke="${ink.ring}" stroke-width="2"/>
        </g>
      </svg>`;
    }

    /* ---------- 종목 실시간 차트 (서버가 있을 때) ----------
     * 봉 차트. 막대 하나가 몇십 분~몇 시간. 위아래 가는 선은 그사이 최고·최저, 아래 막대는 거래 수.
     * 오른쪽 색 상자와 점선은 지금 값 (색은 지난주보다 오름·내림). 그리기와 손가락 반응(app.js bindChart)이 같은 좌표를 씁니다.
     */
    function candleGeom(cs, W = 360, vol = false) {
      const big = W >= 460;
      const n = cs.length;
      const volH = vol ? (big ? 56 : 44) : 0;
      const H = (big ? 236 : 192) + volH;
      const padT = 14, padX = 4;
      const tag = num(cs[n - 1].c);
      const padR = Math.max(big ? 60 : 50, Math.round(tag.length * 6.8 + 14));
      const base = H - 24;
      const priceBot = base - (vol ? volH + 6 : 10);
      let lo = Infinity, hi = -Infinity, nmax = 0;
      for (const c of cs) {
        if (c.l < lo) lo = c.l;
        if (c.h > hi) hi = c.h;
        if ((c.n || 0) > nmax) nmax = c.n;
      }
      const vmax = Math.max(1, nmax);
      const span = hi - lo || hi * 0.05 || 1;
      const plotW = W - padX - padR;
      const slot = plotW / n;
      const x = (i) => padX + (i + 0.5) * slot;
      const ix = (px) => Math.max(0, Math.min(n - 1, Math.floor((px - padX) / slot)));
      const y = (v) => padT + (1 - (v - (lo - span * 0.08)) / (span * 1.16)) * (priceBot - padT);
      const volTop = priceBot + 22;
      const yv = (k) => base - (k / vmax) * (base - volTop);
      return { W, H, padT, padX, padR, plotW, slot, vals: cs.map((c) => c.c), lo, hi, span, x, y, ix, base, priceBot, volTop, yv, nmax, tag };
    }

    function candleSvg(cs, opts) {
      const vol = !!opts.vol;
      const g = candleGeom(cs, opts.w || chartWidth(), vol);
      const { W, H, padT, padX, padR, plotW, slot, lo, hi, x, y, base, priceBot } = g;
      const ink = CHART_INK.light;
      const n = cs.length;
      const last = n - 1;
      const colOf = (a, b) => (b > a ? ink.up : b < a ? ink.down : ink.text);
      const bw = Math.max(2, Math.min(W >= 460 ? 16 : 12, slot * 0.64));
      const rx = Math.min(2, bw / 4).toFixed(1);
      const now = cs[last].c;
      const colNow = colOf(opts.prev != null ? opts.prev : cs[last].o, now);
      const yNow = y(now);

      // 가로 눈금선과 오른쪽 가격 (지금 값 상자와 겹치는 글자는 뺌)
      // 눈금은 차트에 보이는 높이 전체(위아래 여백 포함)에 4칸쯤
      let grid = '';
      {
        const vlo = lo - g.span * 0.08;
        const vhi = hi + g.span * 0.08;
        // 1·2·2.5·5·10 × 10의 거듭제곱 가운데 4칸에 가장 가까운 간격 (50 다음이 100이라 2칸만 남는 일이 없게)
        const target = (vhi - vlo) / 4;
        const mag = Math.pow(10, Math.floor(Math.log10(target)));
        let step = mag;
        for (const m of [1, 2, 2.5, 5, 10]) if (Math.abs(Math.log((m * mag) / target)) < Math.abs(Math.log(step / target))) step = m * mag;
        for (let k = Math.ceil(vlo / step); k * step <= vhi + step * 1e-6; k++) {
          const v = k * step;
          const yy = y(v);
          if (yy < padT - 0.5 || yy > priceBot + 0.5) continue;
          grid += `<line x1="${padX}" x2="${W - padR}" y1="${yy.toFixed(1)}" y2="${yy.toFixed(1)}" stroke="${ink.grid}" stroke-width="1"/>`;
          // 오른쪽 상자와 같은 전체 숫자 (만 단위로 줄이면 간격이 작을 때 같은 글자가 둘 나올 수 있음)
          if (Math.abs(yy - yNow) >= 15) grid += `<text x="${W - 4}" y="${(yy + 4.5).toFixed(1)}" text-anchor="end" font-size="13" fill="${ink.text}">${esc(num(v))}</text>`;
        }
      }
      // 아래 날짜: 눈금 자리를 정해 둔 봉(c.tick)이 있으면 거기에만, 없으면 자리만큼 고르게
      let idx = cs.map((c, i) => (c.tick ? i : -1)).filter((i) => i >= 0);
      if (idx.length < 2) {
        const maxLabels = Math.max(2, Math.floor(plotW / 50));
        let every = Math.max(1, Math.ceil(last / (maxLabels - 1)));
        if (last % (every + 1) === 0 && last % every) every++; // 처음 점에도 날짜가 붙게 (한 칸 넓혀서 되면)
        idx = [];
        for (let i = last; i >= 0; i -= every) idx.unshift(i); // 이번 주부터 거꾸로 같은 간격
      }
      const ticks = idx.map((i) => {
        const tx = x(i);
        const anchor = tx < padX + 16 ? 'start' : tx > padX + plotW - 16 ? 'end' : 'middle';
        return `<line x1="${tx.toFixed(1)}" x2="${tx.toFixed(1)}" y1="${base}" y2="${base + 4}" stroke="${ink.axis}" stroke-width="1"/>`
          + `<text x="${tx.toFixed(1)}" y="${H - 5}" text-anchor="${anchor}" font-size="13" fill="${ink.text}">${esc(cs[i].tick || shortDate(cs[i].label))}</text>`;
      }).join('');

      // 이번 주 기준가 (실시간): 회색 점선. 평단가와 같은 높이면(이번 주에 기준가로 산 종목) 평단가 선 하나로 합침
      const ref = opts.ref;
      const sameRef = ref != null && opts.avg != null && Math.abs(y(ref) - y(opts.avg)) < 2;
      const refLine = ref != null && !sameRef && y(ref) >= padT && y(ref) <= priceBot
        ? `<line class="ref-line" x1="${padX}" x2="${W - padR}" y1="${y(ref).toFixed(1)}" y2="${y(ref).toFixed(1)}" stroke="${ink.text}" stroke-width="1" stroke-dasharray="4 3" opacity="0.6"/>`
          + `<text x="${padX + 2}" y="${(y(ref) - 4).toFixed(1)}" font-size="12" fill="${ink.text}" stroke="#fff" stroke-width="3" paint-order="stroke">기준가</text>`
        : '';

      let bars = '';
      cs.forEach((c, i) => {
        const col = colOf(c.o, c.c);
        const cx = x(i).toFixed(1);
        const top = y(Math.max(c.o, c.c));
        const bot = y(Math.min(c.o, c.c));
        if (c.h > Math.max(c.o, c.c) || c.l < Math.min(c.o, c.c)) {
          bars += `<line x1="${cx}" x2="${cx}" y1="${y(c.h).toFixed(1)}" y2="${y(c.l).toFixed(1)}" stroke="${col}" stroke-width="1"/>`;
        }
        const flat = bot - top < 2;
        bars += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${(flat ? (top + bot) / 2 - 1 : top).toFixed(1)}" width="${bw.toFixed(1)}" height="${(flat ? 2 : bot - top).toFixed(1)}" rx="${rx}" fill="${col}"/>`;
      });

      // 거래 수 (실시간)
      let vols = '';
      if (vol) {
        vols = `<line x1="${padX}" x2="${W - padR}" y1="${priceBot + 4}" y2="${priceBot + 4}" stroke="${ink.axis}" stroke-width="1"/>`
          + `<text x="${padX + 2}" y="${priceBot + 17}" font-size="12" fill="${ink.text}">거래 수</text>`
          + `<text x="${W - 4}" y="${(g.volTop + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="${ink.text}">${esc(num(g.nmax))}건</text>`;
        cs.forEach((c, i) => {
          if (!c.n) return;
          const top = g.yv(c.n);
          vols += `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${top.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, base - top).toFixed(1)}" rx="${rx}" fill="${colOf(c.o, c.c)}" fill-opacity="0.45"/>`;
        });
      }

      // 내 평단가: 검은 점선과 왼쪽 글씨. 범위 밖이면 위·아래 끝에 글씨만. 기준가 글씨와 겹치면 오른쪽으로 비킴
      let avgMark = '';
      if (opts.avg != null) {
        const ya = y(opts.avg);
        const text = `${sameRef ? '평단가(기준가)' : '평단가'} ${won(opts.avg)}`;
        const halo = 'stroke="#fff" stroke-width="3" paint-order="stroke"';
        if (ya >= padT - 0.5 && ya <= priceBot + 0.5) {
          const lx = ref != null && !sameRef && Math.abs(y(ref) - ya) < 14 ? padX + 48 : padX + 2;
          avgMark = `<line class="avg-line" x1="${padX}" x2="${W - padR}" y1="${ya.toFixed(1)}" y2="${ya.toFixed(1)}" stroke="${ink.cross}" stroke-width="1.2" stroke-dasharray="6 4" opacity="0.7"/>`
            + `<text class="avg-label" x="${lx}" y="${(ya - 4).toFixed(1)}" font-size="12" font-weight="700" fill="${ink.cross}" ${halo}>${esc(text)}</text>`;
        } else {
          const above = ya < padT;
          avgMark = `<text class="avg-label avg-off" x="${padX + 2}" y="${(above ? padT + 8 : priceBot - 4).toFixed(1)}" font-size="12" font-weight="700" fill="${ink.cross}" ${halo}>${esc(text)} ${above ? '▲' : '▼'}</text>`;
        }
      }

      // 지금 값: 점선과 오른쪽 색 상자
      const tagW = padR - 4;
      const nowMark = `<line x1="${padX}" x2="${W - padR}" y1="${yNow.toFixed(1)}" y2="${yNow.toFixed(1)}" stroke="${colNow}" stroke-width="1.2" stroke-dasharray="1 3" stroke-linecap="round"/>`
        + `<rect class="now-tag" x="${W - padR + 2}" y="${(yNow - 9).toFixed(1)}" width="${tagW}" height="18" rx="4" fill="${colNow}"/>`
        + `<text x="${(W - padR + 2 + tagW / 2).toFixed(1)}" y="${(yNow + 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#fff">${esc(g.tag)}</text>`;

      return `<svg class="chart candle" style="--h:${H}px" viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-roledescription="차트"
          aria-label="${esc(opts.label)}. ${esc(cs[0].label)} ${esc(opts.fmt(cs[0].c))}에서 ${esc(cs[last].label)} ${esc(opts.fmt(now))}. 방향키로 ${opts.unit || '주'}마다 값을 볼 수 있어요."
          data-chart="${esc(opts.id)}" data-kind="candle"${vol ? ' data-vol="1"' : ''}>
        ${grid}
        <line x1="${padX}" x2="${W - padR}" y1="${base}" y2="${base}" stroke="${ink.axis}" stroke-width="1"/>
        ${ticks}${vols}${refLine}${bars}${avgMark}${nowMark}
        <g class="cross" visibility="hidden">
          <line y1="${padT - 6}" y2="${base}" stroke="${ink.cross}" stroke-width="1" stroke-opacity="0.45"/>
          <circle r="4" fill="${ink.cross}" stroke="${ink.ring}" stroke-width="2"/>
        </g>
      </svg>`;
    }

    // 주간 값: 주마다 지난주 값(o)과 이번 주 값(c)
    function weekCandles(series) {
      return series.map((p, i) => {
        const o = i ? series[i - 1].v : p.v;
        return { label: p.label, w: p.w, o, c: p.v, h: Math.max(o, p.v), l: Math.min(o, p.v), v: p.v, n: 0 };
      });
    }

    // 종목 주간 값. 실시간이면 이번 주 점은 지금 값, 최고·최저는 이번 주 실시간 범위까지
    function stockWeekCandles(s, w, live, now) {
      const wc = weekCandles(priceSeries(s, w));
      if (!wc.length || !live || now == null) return wc;
      const lastC = wc[wc.length - 1];
      let hi = Math.max(lastC.o, lastC.c, now);
      let lo = Math.min(lastC.o, lastC.c, now);
      for (const c of live) { hi = Math.max(hi, c.h); lo = Math.min(lo, c.l); }
      Object.assign(lastC, { c: now, v: now, h: hi, l: lo });
      return wc;
    }
    // 가진 종목이면 평단가(산 금액 ÷ 수량)
    const avgOf = (pf, s) => { const p = pf && pf.pos ? pf.pos[s.id] : null; return p && p.qty > 1e-9 ? p.cost / p.qty : null; };
    const weekOpts = (s, pf) => ({ id: 'stock', label: s.name + ' 주간 시세', avg: avgOf(pf, s) });

    // 실시간 봉 차트 설정 (처음 그릴 때와 다시 그릴 때 같게)
    function liveCandleOpts(s, pf) {
      return { id: 'stock-live', label: s.name + ' 이번 주 실시간 시세', fmt: won, ref: M.price(s, LAST), prev: LAST > 0 ? M.price(s, LAST - 1) : null, vol: true, unit: '막대', avg: avgOf(pf, s) };
    }
    // 종목 차트의 봉 단위 (실시간이 있을 때). 값은 분, week는 주간 차트
    const CHART_TABS = [['1', '1분'], ['5', '5분'], ['30', '30분'], ['60', '1시간'], ['week', '주간']];

    // 표로 보기: 주마다 시세와 지난주보다
    function candleTable(cs) {
      const rows = cs.slice().reverse();
      return `<table class="data-table"><thead><tr><th>주</th><th>시세</th><th>지난주보다</th></tr></thead><tbody>
        ${rows.map((c, k) => `<tr><td>${esc(c.label)}</td><td class="num">${esc(won(c.c))}</td><td class="num">${k === rows.length - 1 ? '–' : changeText(c.c / c.o - 1, 2)}</td></tr>`).join('')}
      </tbody></table>`;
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
      return `<section class="index-panel" id="ai-index" aria-labelledby="idx-title">
        <div class="idx-head"><h2 id="idx-title">AI 지수${info('index')}</h2><span>${esc(measured(w))}</span></div>
        <p class="idx-value num" id="idx-value">${idxFmt(series[w].v)}</p>
        <p class="idx-chg" id="idx-chg">${r == null ? '<span>첫 주</span>' : changeText(r, 2) + '<span class="stock-when">지난주보다</span>'}</p>
        ${series.length >= 2 ? `<div class="idx-chart">${chartSvg(series, { id: 'index', label: 'AI 지수 주간 흐름', fmt: idxFmt, dark: true, w: chartWidth(true) })}</div>` : ''}
        <p class="idx-note">업종 ${new Set(M.listed(w).map((s) => s.cat)).size}곳에서 GenRank.com 순위 ${CFG.listTop}위 안 종목을 같은 금액씩 산 셈으로 이 게임이 계산한 값이에요(AI 첫 답 배당 포함).</p>
        ${srcLine(ctx, 'GenRank.com 근거', [...new Set(M.listed(w).map((s) => s.cat))].slice(0, 3).map((k) => [genrank.cat(k), `${(M.catByKey.get(k) || {}).name || k} 순위`]).concat([[genrank.home, '모든 업종']]))}
      </section>`;
    }

    /* ---------- 자산 ---------- */

    const pfValue = (pf, w) => E.totalValue(M, pf, w);
    const weekIndex = (wk) => { const i = M.weeks.indexOf(wk); return i < 0 ? 0 : i; };
    const indexReturn = (fromW, toW) => M.indexLevel(toW) / M.indexLevel(fromW) - 1;

    function assetCard(ctx, href) {
      const pf = ctx.pf;
      const v = ctx.value ? ctx.value() : pfValue(pf, ctx.w);
      const r = v / CFG.startCash - 1;
      const idx = indexReturn(weekIndex(pf.startWeek), ctx.w);
      const alpha = r - idx;
      const inner = `<p class="asset-label">${esc(ctx.nick)}님의 자산</p>
        <p class="asset-value num"${ctx.value ? ' data-live-total' : ''}>${won(v)}</p>
        <div class="asset-meta"><span class="${sign(r)} num"${ctx.value ? ' data-live-ret' : ''}>${esc(pct(r, 2))}</span>
        <span class="chip-vs ${sign(alpha)} num">AI 지수보다 ${esc(pp(alpha, 2))}</span>${href ? '' : info('vs')}</div>`;
      return href ? `<a class="asset" href="${esc(href)}">${inner}</a>` : `<div class="asset">${inner}</div>`;
    }

    /* ---------- 화면: 시장 ---------- */

    function weekStrip() {
      const today = PRE ? -1 : E.kstWeekday(now()); // 0=일, 미리 그릴 때는 '오늘' 없이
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
      if (!pick.length) return '<p class="empty">이번 주는 비교할 지난주 시세가 없어요.</p>';
      return `<ul class="list">${pick.map((s) => stockRow(ctx, s, { showCat: true, base: true })).join('')}</ul>`
        + srcLine(ctx, 'GenRank.com 브랜드 페이지', pick.map((s) => [genrank.brand(s), s.name]));
    }

    function catChange(key, w) {
      if (w < 1) return null;
      const prev = M.ranking(key, w - 1).filter((s) => s.ranks[w - 1] <= CFG.listTop);
      if (!prev.length) return null;
      const rs = prev.map((s) => { const a = M.price(s, w - 1), b = M.price(s, w); return a && b ? b / a - 1 : 0; });
      return rs.reduce((a, b) => a + b, 0) / rs.length;
    }

    // 시장 화면에 쓸 값: 이번 주 테마 업종, 분야별 업종(기본 업종은 펼쳐서, 테마 업종은 접어서), 업종 줄 그리기
    function marketPre(ctx) {
      const w = ctx.w;
      const open = M.openCategories(w);
      const bySector = (cats) => {
        const m = new Map();
        for (const c of cats) m.set(c.sector, (m.get(c.sector) || []).concat(c));
        return [...m];
      };
      const catRow = (c) => {
        const top = M.ranking(c.key, w)[0];
        const ch = catChange(c.key, w);
        return `<li><a class="row" href="${esc(catHref(ctx, c.key))}">
          ${pic(c.key)}
          <span class="row-main"><span class="row-name">${esc(c.name)}</span><span class="row-sub">1위 ${esc(top ? top.name : '–')}</span></span>
          <span class="row-end">${ch == null ? '' : `<span class="row-chg"><small class="row-chg-k">평균</small> ${changeText(ch)}</span>`}</span>
        </a></li>`;
      };
      return { themes: M.featured(w), core: bySector(open.filter((c) => c.kind !== 'theme')), more: bySector(open.filter((c) => c.kind === 'theme')), catRow, w };
    }

    // 실시간 상태 글자: '● 실시간', '휴장'
    function livePill(L) {
      if (!L) return '';
      return L.status === 'live'
        ? `<span class="live-pill"><span class="live-dot" aria-hidden="true"></span>실시간${L.preview ? ' 미리보기' : ''}</span>`
        : `<span class="live-pill off">${L.status === 'connecting' ? '연결 중' : '휴장'}</span>`;
    }

    // 종목 화면 가격 아래 한 줄: 기준가와 참가자 거래
    function liveLine(L, s) {
      const B = M.price(s, LAST);
      if (B == null) return '';
      const d = L.dev(s);
      const n = L.people(s.id);
      const moved = Math.abs(d) >= 0.00005;
      // 첫 줄: 실시간 표시와 오늘 거래한 사람 수, 둘째 줄: 기준가와 비교
      return `${livePill(L)}${n ? `<span class="live-people">오늘 <span class="num">${n}</span>명 거래</span>` : ''}<span class="live-text">기준가${info('base')} <span class="num">${won(B)}</span>${moved ? `에서 참가자 거래로 ${changeText(d, 2)}` : '과 같아요'}</span>`;
    }

    // 지금 움직이는 종목: 평일 참가자 거래로 기준가에서 벗어난 종목 (실시간이 있을 때만)
    function liveMovers(ctx, tab) {
      const L = ctx.live;
      if (!L) return '';
      return `<section class="sec" id="live-movers">
        <div class="sec-head"><h2 class="sec-title">지금 움직이는 종목${info('live')}</h2>${livePill(L)}</div>
        <p class="sec-sub">참가자 거래로 움직인 값을 이번 주 기준가와 비교했어요.</p>
        <div class="seg" role="group" aria-label="오르는 종목, 내리는 종목">
          <button type="button" data-action="live-movers" data-tab="up" aria-pressed="${tab !== 'down'}">오르는 중</button>
          <button type="button" data-action="live-movers" data-tab="down" aria-pressed="${tab === 'down'}">내리는 중</button>
        </div>
        <div data-slot="live-movers-list">${liveMoversList(ctx, tab)}</div>
      </section>`;
    }
    function liveMoversList(ctx, tab) {
      const list = ctx.live.movers(5, tab === 'down' ? 'down' : 'up');
      return list.length
        ? `<ul class="list">${list.map((s) => stockRow(ctx, s, { showCat: true, dev: true })).join('')}</ul>`
        : '<p class="empty">아직 움직인 종목이 없어요. 누가 사고팔면 여기에 바로 보여요.</p>';
    }

    function marketSections(ctx, tab) {
      const p = marketParts(ctx, tab);
      return p.live + p.themes + p.movers + p.cats;
    }

    // 시장 화면 조각: 이번 주 테마주, 많이 움직인 종목, 업종 목록 (PC에서 칸을 나눠 담습니다)
    function marketParts(ctx, tab) {
      const { themes, core, more, catRow, w } = marketPre(ctx);
      const sectors = (list) => list.map(([sec, cats]) => `<h3 class="sector-name">${esc(SECTOR_NAME.get(sec) || sec)}</h3><ul class="list">${cats.map(catRow).join('')}</ul>`).join('');
      return {
        live: liveMovers(ctx, ctx.liveTab),
        themes: themes.length ? `<section class="sec">
        <div class="week-head"><h2 class="sec-title">이번 주 테마주${info('theme')}</h2><span class="week-date">${esc(measured(w))}</span></div>
        <div class="chips">${themes.map((c) => {
          const top = M.ranking(c.key, w)[0];
          return `<a class="theme-chip" href="${esc(catHref(ctx, c.key))}"><strong>${esc(c.name)}</strong><span>1위 ${esc(top ? top.name : '–')}</span></a>`;
        }).join('')}</div>
        ${srcLine(ctx, 'GenRank.com 업종 순위', themes.map((c) => [genrank.cat(c.key), c.name]))}
      </section>` : '',
        movers: `<section class="sec">
        <div class="week-head"><h2 class="sec-title">이번 주 많이 움직인 종목</h2><span class="week-date">${esc(measured(w))}</span></div>
        <div class="seg" role="group" aria-label="오른 종목, 내린 종목">
          <button type="button" data-action="movers" data-tab="up" aria-pressed="${tab !== 'down'}">많이 오른</button>
          <button type="button" data-action="movers" data-tab="down" aria-pressed="${tab === 'down'}">많이 내린</button>
        </div>
        <div id="movers">${moversList(ctx, tab)}</div>
        ${ctx.px ? '<p class="small muted" style="margin:8px 0 0">이번 주 기준가로 비교했어요.</p>' : ''}
      </section>`,
        cats: `<section class="sec" id="cats">
        <div class="week-head"><h2 class="sec-title">업종별 브랜드 주식</h2><span class="week-date">${esc(measured(w))}</span></div>
        ${core.length || more.length ? sectors(core) : '<p class="empty">이번 주 측정 결과가 아직 없어요. 들어오면 다시 열려요.</p>'}
        <div class="more-rows">
          ${more.length ? `<details class="more-cats"><summary>나머지 업종 ${more.reduce((a, [, cats]) => a + cats.length, 0)}곳</summary>${sectors(more)}</details>` : ''}
          ${srcLine(ctx, 'GenRank.com 업종 순위', core.concat(more).flatMap(([, cats]) => cats).map((c) => [genrank.cat(c.key), c.name]))}
        </div>
      </section>`,
      };
    }

    function statusLine() {
      const asOf = M.weeks[LAST];
      if (PRE) return '<p class="status-line"><span class="dot open" aria-hidden="true"></span><strong>월요일부터 토요일까지 사고팔아요.</strong> 일요일은 AI가 측정하는 날이라 쉬어요.</p>';
      if (isClosed()) return '<p class="status-line"><span class="dot closed" aria-hidden="true"></span><strong>오늘은 휴장이에요.</strong> AI가 측정 중이에요. 결과는 내일 나와요.</p>';
      if (SERVER && isStale()) return `<p class="status-line"><span class="dot closed" aria-hidden="true"></span><strong>거래를 잠시 멈췄어요.</strong> 이번 주 측정 결과를 받는 중이에요. 들어오면 바로 열려요.</p>`;
      return `<p class="status-line"><span class="dot open" aria-hidden="true"></span><strong>지금 사고팔 수 있어요.</strong> ${isStale() ? `이번 주 결과가 아직 들어오지 않아 ${esc(weekDate(asOf))} 측정 시세로 거래해요.` : esc(nextResultText())}</p>`;
    }

    /* ---------- 이번 주 시황: GenRank.com 데이터에서 찾은 사실 ----------
     * 순위표 한 장만 봐서는 안 보이는 것을 업종 전체에서 세어 보여 줍니다.
     * 사실마다 숫자, 기간, 근거가 된 GenRank.com 페이지(업종, 질문)를 붙입니다. 데이터가 바뀌면 문장도 다시 계산됩니다. */
    const leaderOf = (key, w) => { const t = M.ranking(key, w)[0]; return t && t.ranks[w] === 1 ? t : null; };
    let FACTS = null;
    // 질문 하나에 AI 하나가 한 답에서 첫 번째로 꼽은 브랜드(공동 첫째 포함). 그 질문의 업종에 상장된 종목만 셉니다
    // (같은 브랜드가 다른 업종 종목으로 이어진 답은 셈에서 뺍니다).
    const firstIds = (a, cat) => (a.brands || []).filter((b) => b.rank === 1 && b.id && M.stockById.has(b.id) && M.stockById.get(b.id).cat === cat).map((b) => b.id);
    const answered = (q) => (q.answers || []).filter((a) => a.brands && a.brands.length);
    // 이 브랜드를 AI가 첫 번째로 꼽은 질문 (첫 번째로 꼽은 AI 수가 가장 많은 것)
    function firstQuestion(s) {
      let best = null;
      for (const q of QUESTIONS) {
        if (q.cat !== s.cat) continue;
        const A = answered(q);
        const k = A.filter((a) => firstIds(a, s.cat).includes(s.id)).length;
        if (k && (!best || k > best.k)) best = { q, k, n: A.length };
      }
      return best;
    }
    const canBuyNow = (s) => !!s && M.isOpen(s.cat, LAST) && s.ranks[LAST] != null && s.ranks[LAST] <= CFG.listTop && M.price(s, LAST) != null;
    function reportFacts() {
      if (FACTS) return FACTS;
      const out = [];
      // '41% 바뀜'의 예는 첫 화면 카드(첫째)와 '다음 주 답이 갈리는 질문'(둘째~여섯째)에 나온 시장을 빼고 고릅니다
      const exKey = (mk) => `${mk.q.slug}|${mk.mi}`;
      const exUsed = new Set(PD ? PD.featured(PD.NEXT, 6).map(exKey) : []);
      // '41% 바뀜'의 예: 남은 시장 가운데 지난 6주 동안 첫 번째 답이 가장 자주 바뀐 것.
      // 이름만 다른 같은 답으로 보일 수 있는 것('푸들'과 '푸들 (토이 / 미니어처)'), '다른 답'이나 '측정 없음'이 낀 것은 예로 쓰지 않습니다.
      const flipCount = (mk) => {
        const r = PD.strip(mk.q, mk.mi, mk.T, 6);
        const names = [...new Set(r.flatMap((x) => x.names || []))];
        const clean = r.length >= 6 && r.every((x) => x.keys && !x.out && !x.keys.includes(PD.OTHER))
          && names.every((a) => !/[()/]/.test(a) && names.every((b) => a === b || !b.includes(a)));
        if (!clean) return -1;
        let n = 0;
        for (let i = 1; i < r.length; i++) if (!r[i].names.some((x) => r[i - 1].names.includes(x))) n++;
        return n;
      };
      // 1) 업종 1위가 AI의 첫 번째 답인가: 질문마다 AI가 첫 번째로 꼽은 브랜드를 업종별로 세어 GenRank 1위와 견줍니다
      let na = 0, hit = 0;
      const per = [];
      for (const c of DATA.categories) {
        const qs = QUESTIONS.filter((q) => q.cat === c.key);
        if (!qs.length) continue;
        const ld = leaderOf(c.key, LAST);
        const cnt = new Map();
        const unan = [];
        let n = 0;
        for (const q of qs) {
          const F = answered(q).map((a) => firstIds(a, c.key));
          n += F.length;
          for (const f of F) for (const id of f) cnt.set(id, (cnt.get(id) || 0) + 1);
          const all = F.length >= 2 ? F[0].filter((id) => F.every((f) => f.includes(id))) : [];
          if (all.length) unan.push({ q, s: M.stockById.get(all[0]), n: F.length });
        }
        const lf = ld ? cnt.get(ld.id) || 0 : 0;
        na += n;
        hit += lf;
        const top = [...cnt].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
        per.push({ c, ld, lf, n, top: top ? { s: M.stockById.get(top[0]), k: top[1] } : null, unan, week: qs[0].week });
      }
      if (na) {
        // 1위보다 첫 번째로 더 많이 꼽힌 브랜드가 있는 업종 (같은 횟수는 넣지 않음)
        const miss = per.filter((x) => x.ld && x.top && x.top.s !== x.ld && x.top.k > x.lf);
        // 보여 줄 업종: 첫 번째로 가장 많이 꼽힌 브랜드를 지금 살 수 있고, 답 수에 견준 1위와의 차이가 가장 큰 곳
        const gap = (x) => (x.top.k - x.lf) / x.n;
        const pick = miss.filter((x) => canBuyNow(x.top.s))
          .sort((a, b) => gap(b) - gap(a) || b.unan.length - a.unan.length)[0] || null;
        out.push({ key: 'first', na, hit, cats: per.length, nq: QUESTIONS.length, miss: miss.length, pick });
      }
      // 첫 번째 사실(1위가 첫 번째 답은 아니다)에 나온 업종도 예에서 뺍니다 (같은 질문이 두 번 나오지 않게)
      const exCats = new Set(out.filter((f) => f.pick).map((f) => f.pick.c.key));
      const exFree = (mk) => !exUsed.has(exKey(mk)) && !exCats.has(mk.q.cat);
      const churnEx = PD ? (PD.featured(PD.NEXT, 40).filter(exFree).map((mk) => ({ mk, n: flipCount(mk) })).filter((x) => x.n >= 3).sort((a, b) => b.n - a.n)[0] || null) : null;
      if (churnEx) exUsed.add(exKey(churnEx.mk));
      // '41% 바뀜'의 다른 예: 지난주와 그 전 주의 첫 번째 답이 하나도 겹치지 않은 시장 3개 (위와 같은 기준으로 이름이 분명한 것만)
      // GenRank.com이 따로 세는 같은 서비스의 옛 이름과 새 이름은 바뀐 예로 쓰지 않습니다.
      const SAME = [['SOOP', '아프리카TV']];
      const lastFlip = (mk) => {
        const r = PD.strip(mk.q, mk.mi, mk.T, 2);
        if (r.length !== 2 || !r.every((x) => x.keys && !x.out && !x.keys.includes(PD.OTHER))) return null;
        const names = [...new Set(r.flatMap((x) => x.names))];
        if (!names.every((a) => !/[()/]/.test(a) && names.every((b) => a === b || !b.includes(a)))) return null;
        if (SAME.some((p) => p.every((n) => names.includes(n)))) return null;
        if (r[1].keys.some((k) => r[0].keys.includes(k))) return null;
        return { mk, from: r[0].names.join('·'), to: r[1].names.join('·') };
      };

      // 2) 답이 이어지는 정도: 3주째 같은 첫 번째 답은 다음 주에도 그대로인지, 막 바뀐 답은 다음 주에 어떻게 되는지.
      //    예는 지난주에 첫 번째 답이 바뀐 시장 (첫 화면 질문과 다른 것). 질문별 기록이 없으면 대장주 교체를 보여 줍니다.
      let streakShown = false;
      if (PD && LAST >= 3) {
        const st = PD.streaks();
        if (st.s3 >= 30 && st.ch >= 30) {
          const moved = (mk) => mk.obs.length >= 2 && !mk.obs[0].f.some((k) => mk.obs[1].f.includes(k));
          const ex = PD.featured(PD.NEXT, 12).find((mk) => exKey(mk) !== exKey(PD.featured(PD.NEXT, 1)[0]) && !(churnEx && exKey(mk) === exKey(churnEx.mk)) && !exCats.has(mk.q.cat) && moved(mk)) || null;
          out.push({ key: 'streak', st, ex });
          streakShown = true;
        }
      }
      // 2') 대장주(업종 1위) 교체: 이번 주에 바뀐 업종과 새 대장주를 AI가 가장 먼저 꼽은 질문, 그리고 전체 기간에 한 번이라도 바뀐 업종
      const core = DATA.categories.filter((c) => c.kind !== 'theme');
      if (!streakShown && LAST >= 1 && core.length) {
        const now = core.map((c) => ({ c, from: leaderOf(c.key, LAST - 1), to: leaderOf(c.key, LAST) }))
          .filter((x) => x.from && x.to && x.from !== x.to)
          .map((x) => Object.assign(x, { ev: firstQuestion(x.to) }));
        const ever = core.map((c) => {
          const L = M.weeks.map((_, w) => leaderOf(c.key, w)).filter(Boolean);
          return { c, from: L[0], to: L[L.length - 1], moved: L.some((s) => s !== L[0]) };
        }).filter((x) => x.moved);
        out.push({ key: 'leader', now, ever, core: core.length, weeks: M.weeks.length });
      }
      // 3) AI의 첫 번째 답은 매주 바뀐다: 같은 질문을 같은 AI에게 다시 물었을 때 첫 번째 답이 지난주와 하나도 겹치지 않은 쌍.
      //    예는 첫 화면 카드와 다른 시장 가운데 지난 6주 동안 첫 번째 답이 가장 자주 바뀐 것 (위 churnEx)
      //    ('AI가 가장 많이 참고한 곳'은 다른 참가작과 겹치는 주제라 뺐습니다.)
      if (PD && LAST >= 1) {
        const now = PD.churn(LAST);
        const span = PD.churnSpan(1, LAST);
        // 주마다 센 비율 ('주마다 38~41%', 흐름 그림은 AI 변덕 지수 칸)
        const weekly = [];
        for (let w = 1; w <= LAST; w++) { const c = PD.churn(w); if (c.n >= 30) weekly.push({ w, n: c.n, ch: c.ch, share: c.ch / c.n }); }
        // AI마다 따로 센 비율 (한 곳만 흔들리는 것이 아닌지)
        const byAi = DATA.models.map((_, mi) => PD.churnSpan(1, LAST, mi)).filter((c) => c.n >= 30);
        const ex = churnEx ? churnEx.mk : PD.featured(PD.NEXT, 1)[0] || null;
        // 다른 예 3개: 위 예, 첫 화면 시장들, '답이 이어지는 정도'의 예와 겹치지 않게
        const stEx = (out.find((f) => f.key === 'streak') || {}).ex;
        if (stEx) exUsed.add(exKey(stEx));
        const more = PD.featured(PD.NEXT, 40).filter(exFree).map(lastFlip).filter(Boolean).slice(0, 3);
        if (now.n >= 30) out.splice(1, 0, { key: 'churn', now, span, weekly, byAi, ex, more, nq: PD.questions.length });
      }
      FACTS = out;
      return out;
    }

    // 주마다 센 비율의 범위: '38~41%' (모두 같으면 '41%')
    function pctRange(weekly) {
      const ps = weekly.map((x) => Math.round(x.share * 100));
      const lo = Math.min(...ps), hi = Math.max(...ps);
      return lo === hi ? `${hi}%` : `${lo}~${hi}%`;
    }
    function marketReport(ctx) {
      if (isPractice(ctx)) return '';   // 연습 중에 지금 시황을 보면 결과를 미리 알게 됩니다
      const F = reportFacts();
      if (!F.length) return '';
      const pageA = (href, text) => `<a href="${esc(href)}">${esc(text)}</a>`;
      const qText = (q) => `‘${q.text}’`;
      // 사실마다 바로 할 일: 그 종목 사기(지금 살 수 있을 때), 비교할 종목 보기
      const acts = (list) => {
        const a = list.filter(Boolean);
        return a.length ? `<p class="rep-act">${a.join('')}</p>` : '';
      };
      const buyBtn = (s) => (canBuyNow(s) ? `<a class="btn small buy" href="${esc(buyHref(s))}">${esc(s.name)} 사러 가기</a>` : '');
      // 그 질문의 다음 주 시장이 모두 한쪽으로 쏠려 있으면(가장 비싼 보기 9,000원 이상) 그 업종의 고를 만한 시장으로
      const predictBtn = (q, cat) => {
        const pq = PD && PD.bySlug.get(q.slug);
        if (!pq) return '';
        const even = DATA.models.map((_, mi) => PD.market(pq, mi, PD.NEXT)).filter(Boolean).some((mk) => Math.max(...mk.opts.map((o) => o.px)) < 9000);
        if (even) return seeBtn(`${link.question(q.slug)}#predict`, '이 질문 다음 주 답 맞히기');
        return PD.featured(PD.NEXT, 1, { cat })[0] ? seeBtn(`${link.cat(cat)}#predict`, '이 업종 다음 주 답 맞히기') : '';
      };
      const seeBtn = (href, text) => `<a class="btn small soft" href="${esc(href)}">${esc(text)}</a>`;
      const items = F.map((f) => {
        if (f.key === 'first') {
          const p = f.pick;
          const share = Math.round((f.hit / f.na) * 100);
          const note = `업종 ${f.cats}곳 질문 ${f.nq}개에 AI ${N_AI}곳이 한 답 ${num(f.na)}개 가운데, 그 업종 1위를 첫 번째로 꼽은 답은 ${num(f.hit)}개(${share}%)예요. ${f.cats}곳 중 ${f.miss}곳은 AI가 첫 번째로 가장 많이 꼽은 브랜드가 1위가 아니에요.`;
          if (!p) return `<li class="rep"><h3 class="rep-head">업종 1위가 AI의 첫 번째 답인 경우 ${share}%${info('firstAns')}</h3><p class="rep-note">${note}</p></li>`;
          const un = p.unan.slice(0, 3);
          // 이 사실이 게임에서 바로 무엇이 되는지: 같은 주 결과의 AI 첫 답 배당 (1위는 0원일 수 있음)
          const dTop = M.dividend(p.top.s, LAST), dLd = M.dividend(p.ld, LAST);
          const divNote = dTop > 0 ? ` 그래서 ${esc(weekDate(M.weeks[LAST]))} 주 결과 AI 첫 답 배당도 ${esc(p.top.s.name)} 1주 ${won(dTop)}(${countText(M.firstCount(p.top.s, LAST))}), ${esc(p.ld.name)} ${won(dLd)}이었어요.` : '';
          return `<li class="rep">
            <h3 class="rep-head">${esc(p.c.name)} 1위 ${esc(p.ld.name)}, AI 첫 번째 답은 ${p.n}번 중 ${p.lf}번${info('firstAns')}</h3>
            <ul class="rep-rows">
              <li><small>AI가 첫 번째로 꼽은 횟수</small><span>${pageA(stockHref(ctx, p.top.s), p.top.s.name)} ${p.top.k}번, ${pageA(stockHref(ctx, p.ld), p.ld.name)} ${p.lf}번</span></li>
              ${un.map((u) => `<li>${pageA(link.question(u.q.slug), qText(u.q))}<span>AI ${u.n}곳 모두 ${pageA(stockHref(ctx, u.s), u.s.name)}</span></li>`).join('')}
            </ul>
            <p class="rep-note">${note}${divNote}</p>
            ${acts([buyBtn(p.top.s), (un[0] && predictBtn(un[0].q, p.c.key)) || seeBtn(stockHref(ctx, p.ld), `${p.ld.name} 보기`)])}
            ${srcLine(ctx, 'GenRank.com 근거', [[genrank.cat(p.c.key), `${p.c.name} 순위`]].concat(un.map((u) => [genrank.question(u.q.slug), qText(u.q)])))}
          </li>`;
        }
        if (f.key === 'streak') {
          const st = f.st, ex = f.ex;
          const pc = (a, b) => Math.round((a / b) * 100);
          const keep = pc(st.s3same, st.s3);
          const split = Math.max(st.back, st.stay, st.other) / st.ch <= 0.5;
          const exRows = ex ? PD.strip(ex.q, ex.mi, ex.T, 3) : [];
          return `<li class="rep">
            <h3 class="rep-head">3주째 같은 첫 번째 답, 다음 주에도 그대로 ${keep}%${info('streak')}</h3>
            <ul class="rep-rows">
              <li><small>3주 연속 같은 답 ${num(st.s3)}번, 다음 주</small><span>그대로 ${keep}%</span></li>
              <li><small>지난주에 바뀐 답 ${num(st.ch)}번, 다음 주</small><span>원래 답으로 ${pc(st.back, st.ch)}%, 바뀐 답 그대로 ${pc(st.stay, st.ch)}%, 또 다른 답 ${pc(st.other, st.ch)}%</span></li>
              ${ex ? `<li class="rep-ev">${pageA(link.question(ex.q.slug), qText(ex.q))}<span>${esc(aiName(ex.mi))}: ${esc(exRows.map((r) => (r.names ? r.names.join('·') : '측정 없음')).join(' → '))}</span></li>` : ''}
            </ul>
            <p class="rep-note">같은 질문을 같은 AI에게 다시 물은 기록을 ${esc(weekDate(M.weeks[0]))} 주부터 ${M.weeks.length}주 동안 셌어요.${keep >= 70 && split ? ' 3주째 같은 답은 대개 그대로지만, 막 바뀐 답은 다음 주에 어느 쪽으로 갈지 맞히기 어려워요.' : ''}</p>
            ${acts([ex && !isPractice(ctx) ? `<a class="btn small buy" href="${esc(link.question(ex.q.slug))}#predict">이 질문 다음 주 답 맞히기</a>` : ''])}
            ${ex ? srcLine(ctx, 'GenRank.com 근거', [[genrank.question(ex.q.slug), qText(ex.q)]]) : ''}
          </li>`;
        }
        if (f.key === 'leader') {
          const rows = f.now.length ? f.now : f.ever;
          const head = f.now.length ? `이번 주 대장주가 바뀐 업종 ${f.now.length}곳`
            : f.ever.length ? `${f.weeks}주 동안 대장주가 바뀐 업종 ${f.ever.length}곳` : `${f.weeks}주 동안 모든 업종의 대장주가 그대로예요`;
          const ev = (x) => (x.ev ? `<li class="rep-ev">${pageA(link.question(x.ev.q.slug), qText(x.ev.q))}<span>AI ${x.ev.n}곳 중 ${x.ev.k}곳이 첫 번째로 꼽음</span></li>` : '');
          return `<li class="rep">
            <h3 class="rep-head">${head}${info('leader')}</h3>
            ${rows.length ? `<ul class="rep-rows">${rows.map((x) => `<li>${pageA(catHref(ctx, x.c.key), x.c.name)}<span>${esc(x.from.name)} → ${pageA(stockHref(ctx, x.to), x.to.name)}</span></li>${ev(x)}`).join('')}</ul>` : ''}
            <p class="rep-note">${f.weeks}주 동안 1위가 한 번도 안 바뀐 업종은 ${f.core}곳 중 ${f.core - f.ever.length}곳이에요.</p>
            ${acts(f.now.map((x) => buyBtn(x.to)))}
            ${srcLine(ctx, 'GenRank.com 근거', rows.map((x) => [genrank.cat(x.c.key), `${x.c.name} 순위`]).concat(f.now.filter((x) => x.ev).map((x) => [genrank.question(x.ev.q.slug), qText(x.ev.q)])))}
          </li>`;
        }
        // churn: 첫 번째 답이 지난주와 달라진 비율과, 한 질문·한 AI의 지난 주들 첫 번째 답
        const sh = Math.round(f.now.share * 100);
        const ex = f.ex;
        const exRows = ex ? PD.strip(ex.q, ex.mi, ex.T, 6) : [];
        return `<li class="rep">
          <h3 class="rep-head">AI의 첫 번째 답, 지난주와 달라진 것이 ${sh}%${info('churn')}</h3>
          ${ex ? `<ul class="rep-rows">
            <li>${pageA(link.question(ex.q.slug), qText(ex.q))}<span>${esc(aiName(ex.mi))}</span></li>
            <li class="rep-ev"><small>지난 ${exRows.length}주 첫 번째 답</small><span>${esc(exRows.map((r) => (r.names ? r.names.join('·') : '측정 없음')).join(' → '))}</span></li>
          </ul>` : ''}
          <p class="rep-note">질문 ${f.nq}개를 AI ${N_AI}곳에 다시 물은 ${num(f.now.n)}쌍 가운데 ${num(f.now.ch)}쌍은 첫 번째로 말한 브랜드가 지난주와 달라요. ${f.weekly.length >= 2 ? `${esc(weekDate(M.weeks[f.weekly[0].w]))} 주부터 ${f.weekly.length}주 동안 주마다 세어도 ${pctRange(f.weekly)}${f.byAi.length >= 2 ? `, AI ${f.byAi.length}곳을 따로 세어도 ${pctRange(f.byAi)}` : ''}예요.` : ''}</p>
          ${acts([ex && !isPractice(ctx) ? `<a class="btn small buy" href="${esc(link.question(ex.q.slug))}#predict">다음 주 ${esc(aiName(ex.mi))}의 답 맞히기</a>` : '', `<button class="btn small soft" type="button" data-action="pd-try"${ex ? ` data-q="${esc(ex.q.slug)}" data-m="${ex.mi}"` : ''}>오늘의 5문제 풀기</button>`])}
          ${(f.more || []).length ? `<p class="rep-more">지난주에 바뀐 다른 예</p>
          <ul class="rep-rows">${f.more.map((x) => `<li>${pageA(link.question(x.mk.q.slug), qText(x.mk.q))}<span>${esc(aiName(x.mk.mi))}: ${esc(x.from)} → ${esc(x.to)}</span></li>`).join('')}</ul>` : ''}
          ${ex ? srcLine(ctx, 'GenRank.com 근거', [[genrank.question(ex.q.slug), qText(ex.q)]].concat((f.more || []).map((x) => [genrank.question(x.mk.q.slug), qText(x.mk.q)]))) : ''}
        </li>`;
      });
      return `<section class="sec report" aria-labelledby="report-title">
        <div class="week-head"><h2 class="sec-title" id="report-title">순위표에는 안 보이는 사실 ${items.length}가지</h2><span class="week-date">${esc(measured(LAST))}</span></div>
        <p class="sec-sub">이번 주 시황: GenRank.com이 공개한 순위와 AI 답변을 업종 전체에서 세어 이 증시가 찾은 사실이에요.</p>
        <ul class="rep-list">${items.join('')}</ul>
      </section>`;
    }

    // 첫 화면 맨 위: 이번 주 대장주를 바로 사기. 처음 온 사람도 설명을 읽지 않고 [사기]를 누르면 닉네임 한 칸 뒤 사기 창이 열립니다.
    // 업종 순서는 데이터의 기본 업종 순서(누구나 아는 업종부터)입니다.
    /* ---------- 다음 주 AI의 답 맞히기 (js/predict.js) ---------- */

    const aiName = (mi) => MODEL_NAME.get(DATA.models[mi].id) || DATA.models[mi].id;
    // 하이픈이 든 이름(GPT-6, Flash-Lite)은 줄 끝에서 둘로 나뉘지 않게
    const nbName = (t) => esc(t).replace(/[A-Za-z0-9.]+(?:-[A-Za-z0-9.]+)+/g, '<span class="nb">$&</span>');
    // 이름 뒤 조사 (Tab은, Luna는, Briefing은, 5.5는, TVING으로, KT로): 한글은 받침으로, 영문·숫자는 읽는 소리로.
    // '으로'는 ㄹ 받침이면 '로'(서울로). tools/readme_numbers.mjs도 씁니다
    function josa(w, a, b) {
      const s = String(w).replace(/[\s)\]’'"]+$/, '');
      const c = s.charCodeAt(s.length - 1);
      let fin = false, l = false;
      if (c >= 0xac00 && c <= 0xd7a3) { fin = (c - 0xac00) % 28 > 0; l = (c - 0xac00) % 28 === 8; }
      else if (/\d$/.test(s)) { fin = '013678'.includes(s.slice(-1)); l = '178'.includes(s.slice(-1)); }
      else if (/(^|[^A-Za-z])([A-Z]{2,4}|[b-df-hj-np-tv-xz]{2,4})$/.test(s)) { fin = /[LMNR]$/i.test(s); l = /[LR]$/i.test(s); } // 글자 이름으로 읽는 줄임말 (KT, SBS, bhc)
      else if (/[a-z]$/i.test(s)) { fin = /ng$/i.test(s) || /[bcklmnpt]$/i.test(s); l = /l$/i.test(s); }
      return fin && !(l && a === '으로') ? a : b;
    }
    // 지금 고를 수 있는 주(PD.target): 일요일과 새 결과를 받기 전 월요일에는 그다음 주. 미리 그리는 HTML은 시간을 모르니 다음 주.
    const pdTarget = () => (PRE ? PD.NEXT : PD.target(now()));
    const pdWeek = () => PD.weekOf(pdTarget() ?? PD.NEXT);
    const pdMonday = () => md(addDays(pdWeek(), 1));
    // 제목 옆 '12월 27일 주': 고르기를 멈춘 동안은 지난 주가 되므로 빼요
    const pdWeekTag = () => (pdTarget() == null ? '' : `<span class="week-date">${esc(weekDate(pdWeek()))} 주</span>`);
    // 고르기를 멈추는 때: 새 결과가 한 주 넘게 늦을 때만
    const pdClosed = () => (pdTarget() == null ? '이번 주 결과를 받는 중이라 잠시 멈췄어요. 결과가 들어오면 다시 열려요.' : '');
    // 그다음 주에 거는 동안(일요일, 결과를 받기 전 월요일): 값이 어느 주까지의 답으로 매겨졌는지
    const pdLag = () => (pdTarget() > PD.NEXT ? ` ${weekDate(PD.weekOf(PD.NEXT))} 주 답은 아직 받는 중이라, 값은 ${weekDate(M.weeks[LAST])} 주까지의 답으로 매겼어요.` : '');
    // 보기 줄: 브랜드 이름과 게임 가격. 누르면 app.js가 이 기기에 저장합니다(산 줄의 [다시 고르기]나 [취소]로 되돌림).
    // 답 상자(opts.card)에서는 이름 옆에 맞을 확률(값이 곧 이 게임이 어림한 확률: 4,600원이면 46%), 이름 아래에 가장 최근 측정에서 누가 그렇게 답했는지. 값이 무슨 뜻이고 왜 그만큼인지를 누르기 전에 읽게 합니다.
    // 시장 mk에서 주 w를 부르는 말: 다음 주 시장은 가장 최근 측정이 '이번 주'(시세의 '지난주보다'와 같은 뜻). 새 결과를 받는 중인 일요일과 월요일 아침에는 그 측정이 지난주.
    // 이미 나온 주를 맞히는 오늘의 5문제는 그 문제의 주에서 거꾸로 셉니다.
    function pdAgo(mk, w) {
      const t = pdTarget();
      if (mk.T > LAST && t == null) return `${weekDate(M.weeks[w])} 주`;
      const n = mk.T > LAST ? LAST - w + (t > PD.NEXT ? 1 : 0) : mk.T - w;
      return n <= 0 ? '이번 주' : n === 1 ? '지난주' : `${n}주 전`;
    }
    // 물음이 '다음 주 Naver AI Tab의 첫 번째 답은?'이라, 단서도 같은 차례로 '이번 주 Naver AI Tab이 꼽음'. 아무도 말하지 않은 답은 이 AI가 마지막으로 그렇게 답한 때.
    function pdWho(mk, o) {
      if (o.k === PD.OTHER) return '위에 없는 답 모두';
      const W = Math.min(mk.T - 1, LAST), me = aiName(mk.mi).length > 14 ? '이 AI' : esc(aiName(mk.mi)); // 긴 이름은 줄이 넘쳐 '이 AI'로
      const said = (w) => (PD.firstAt(mk.q, mk.mi, w) || []).includes(o.k);
      const mine = said(W), n = PD.othersSaid(mk.q, mk.mi, W).get(o.k) || 0;
      const mePicked = `${me}${josa(me, '이', '가')} 꼽음`;
      if (mine || n) return `${pdAgo(mk, W)} ${mine ? (n > 1 ? `이 AI 포함 ${n + 1}곳이 꼽음` : mePicked) : `다른 AI ${n}곳이 꼽음`}`;
      for (let w = W - 1; w >= 0; w--) if (said(w)) return `${pdAgo(mk, w)} ${mePicked}`;
      return '';
    }
    // 값과 사기를 한 버튼으로: [4,600원에 사기]. 적힌 숫자가 내는 값이고 누르면 사진다는 것이 한 번에 읽힙니다.
    // 산 뒤의 글자는 app.js markPick이 바꿉니다: 산 줄은 꼬리표 자리에 '4,500원에 샀어요'.
    // 답 판은 산 답 하나만 남고, 누르면 산 것을 물리고 보기를 모두 다시 보이는 [다시 고르기](PD_AGAIN).
    // 여러 시장이 이어지는 목록(질문 화면)은 산 줄이 [취소](PD_UNDO), 나머지 줄은 누르면 그 답으로 바뀌는 [4,600원에 바꿔 사기](PD_SWAP)
    const PD_GO = '에 사기', PD_AGAIN = '다시 고르기', PD_UNDO = '취소', PD_SWAP = '에 바꿔 사기';
    const pdGo = (px) => `<span class="pd-go" data-cost="${px}"><span class="pd-px">${won(px)}</span><span class="pd-buy">${PD_GO}</span></span>`;
    const pdNm = (name, tag = '', pct = '') => `<span class="pd-nm"><span class="pd-name">${name}</span>${pct ? `<small class="pd-pct">${pct}</small>` : ''}${tag ? `<small class="pd-tag">${tag}</small>` : ''}<span class="pd-got"></span></span>`;
    function pdOpts(mk, opts = {}) {
      const dis = opts.closed ? ' disabled' : '';
      return `<div class="pd-opts" role="group" aria-label="${opts.act ? '' : '다음 주 '}${esc(aiName(mk.mi))}의 첫 번째 답 고르기">${mk.opts.map((o) => `<button class="pd-opt" type="button" data-action="${opts.act || 'pick'}" data-q="${esc(mk.q.slug)}" data-m="${mk.mi}" data-k="${esc(o.k)}" aria-pressed="false"${dis}>${pdNm(esc(o.name) + (o.incl ? `<small class="pd-incl">(${esc(o.incl)} 등)</small>` : ''), ...(opts.card ? [pdWho(mk, o), `<span>맞을 </span>확률 ${Math.round(o.px / 100)}%`] : []))}${opts.closed ? `<span class="pd-px">${won(o.px)}</span>` : pdGo(o.px)}</button>`).join('')}</div>`;
    }
    // 물음과 답: 민트 바탕에 AI에게 하는 질문과 내가 맞힐 것을 이어지는 한 제목으로(‘…’라고 물으면 / 다음 주 누구의 첫 번째 답은?), 그 아래 흰 판에 답.
    // why: 고르기 전에 꼭 읽어야 하는 글(오늘의 5문제의 지난 답, 쉬는 동안의 안내). foot: 판 아래에 두는 근거(이 질문의 답과 출처)
    // 첫 화면, 업종 화면, 오늘의 5문제가 같은 모양을 씁니다. tag, id: 그 화면에서 이 물음이 몇째 제목인지. past: 이미 지난 주를 맞히는 오늘의 5문제의 그 주 이름
    function askCard(mk, why, body, { tag = 'h3', id = '', past = '', foot = '' } = {}) {
      // 긴 AI 이름은 휴대폰에서 늘 '첫 번째 답은?' 앞에서 줄을 바꿈: 글꼴이 늦게 와도 줄 수가 달라져 화면이 밀리지 않게 (css .pd-ask.long)
      const long = aiName(mk.mi).length > 14 ? ' long' : '', q = `‘${esc(mk.q.text)}’`;
      return `<div class="pd-main"><${tag} class="pd-ask${long}${past ? ' past' : ''}"${id ? ` id="${id}"` : ''}><span class="pd-me">${past ? `<span class="nb">${past}</span> ${q}라고 <span class="nb">물었을 때</span>` : `${q}라고 물으면`}</span> <span class="pd-then">${past ? '' : '<span class="nb">다음 주</span> '}${nbName(aiName(mk.mi))}의 <span class="nb">첫 번째 답은?</span></span></${tag}>${why}
          <div class="pd-card">
            ${body}
          </div></div>${foot}`;
    }
    // 질문 화면(AI마다)과 오늘의 5문제, 그리고 단서가 없는 카드의 지난 답: 줄임 표시 대신 말로. '4주 동안 BBQ였다가 최근 2주는 bhc였어요.'
    // 세 번 넘게 오간 답은 차례보다 횟수가 읽히므로 '지난 6주에 BBQ 3번, bhc 3번. 이번 주는 bhc였어요.'
    function pdPastSay(mk, n = 6) {
      const rows = PD.strip(mk.q, mk.mi, mk.T, n), ago = pdAgo(mk, mk.T - 1);
      const runs = [];
      rows.forEach((r) => {
        const name = r.names ? r.names.join('·') : '';
        const b = runs[runs.length - 1];
        if (b && b.name === name) b.n++; else runs.push({ name, n: 1 });
      });
      while (runs.length && !runs[0].name) runs.shift();
      const was = (name, tail) => `<strong>${esc(name)}</strong>${josa(name, '이었', '였')}${tail}`;
      const [a, b] = runs;
      const gap = runs.some((r) => !r.name);
      let say;
      if (!runs.length) say = '아직 측정이 없어요.';
      else if (runs.length === 1) say = a.n > 1 ? `${a.n}주 내내 ${was(a.name, '어요.')}` : `${ago} 답은 ${was(a.name, '어요.')}`;
      else if (runs.length === 2 && !gap) {
        say = b.n > 1 ? `${a.n}주 동안 ${esc(a.name)}${josa(a.name, '이었', '였')}다가 최근 ${b.n}주는 ${was(b.name, '어요.')}`
          : `${a.n}주 동안 ${esc(a.name)}${josa(a.name, '이었', '였')}다가 ${ago} <strong>${esc(b.name)}</strong>${josa(b.name, '으로', '로')} 바뀌었어요.`;
      } else {
        const cnt = new Map(); // 한 주에 여러 브랜드가 첫 번째였으면(BBQ·bhc) 저마다 한 번
        rows.forEach((r) => (r.names || []).forEach((k) => cnt.set(k, (cnt.get(k) || 0) + 1)));
        const end = runs[runs.length - 1];
        const top = [...cnt].sort((x, y) => y[1] - x[1]).slice(0, 3);
        say = `<span>지난 ${rows.length}주에 ${top.map(([k, v]) => `${esc(k)} ${v}번`).join(', ')}.</span>${end.name ? ` <span>${ago}는 ${was(end.name, '어요.')}</span>` : ''}`;
      }
      return `<p class="pd-past-say">${say}</p>`;
    }
    // '지난 답' 이름을 앞에 붙인 한 줄 (질문 페이지의 AI마다, 오늘의 5문제)
    const pdPast = (mk, cls = '') => `<div class="pd-past${cls}"><p class="pd-k">지난 답</p>${pdPastSay(mk)}</div>`;
    // 카드의 그 AI가 지금 어떤 흐름인지에 맞춘 발견 한 줄. GenRank.com 질문별 기록 전체에서 센 비율(PD.streaks):
    // 가장 최근 측정에서 막 바뀐 답이면 다음 주에 원래 답·그대로·또 다른 답이 몇 %였는지, 3주째 같은 답이면 그대로였던 비율.
    // '다른 답'(상위 10개 밖)이 낀 주는 같은 답인지 알 수 없어 적지 않습니다.
    function pdTrend(mk) {
      if (!PD || !mk) return '';
      const h = PD.strip(mk.q, mk.mi, Math.min(mk.T, PD.LAST + 1), 3);
      const k = h.map((r) => (r.keys && !r.keys.includes(PD.OTHER) ? r.keys : null));
      const same = (x, y) => x.some((v) => y.includes(v));
      const st = PD.streaks();
      const pc = (x, y) => Math.round((x / y) * 100);
      const nm = (r) => r.names.join('·');
      const [c, b, a] = k; // 3주 전, 2주 전, 가장 최근 측정
      if (a && b && !same(a, b) && st.ch >= 100) {
        return `<p class="pd-note pd-trend">막 바뀐 첫 번째 답(${esc(nm(h[1]))} → ${esc(nm(h[2]))})이에요. GenRank.com 기록에서 이렇게 바뀐 답 ${st.ch.toLocaleString('ko-KR')}번은 다음 주에 원래 답(${esc(nm(h[1]))}) ${pc(st.back, st.ch)}%, 그대로(${esc(nm(h[2]))}) ${pc(st.stay, st.ch)}%, 또 다른 답 ${pc(st.other, st.ch)}%였어요.</p>`;
      }
      if (a && b && c && same(c, b) && same(b, a) && st.s3 >= 100) {
        return `<p class="pd-note pd-trend">3주째 같은 첫 번째 답(${esc(nm(h[2]))})이에요. GenRank.com 기록에서 이렇게 3주째 같은 답 ${st.s3.toLocaleString('ko-KR')}번 가운데 ${pc(st.s3same, st.s3)}%가 다음 주에도 그대로였어요.</p>`;
      }
      return '';
    }
    // 값이 맞는지 지난 주들로 검사한 결과 한 문장 (값대마다 보기가 충분할 때만)
    function calNote() {
      const cal = PD.calibration();
      const a = cal.bins[7], b = cal.bins[3];
      if (!cal.weeks || a.n < 100 || b.n < 100) return '';
      return ` 지난 ${cal.weeks}주 시장을 그때까지의 답으로 다시 만들어 보면 7,000원대 보기는 ${Math.round((a.win / a.n) * 100)}%, 3,000원대 보기는 ${Math.round((b.win / b.n) * 100)}%가 실제로 맞았어요.`;
    }
    // 첫 화면: 질문 하나, AI 하나. 답이 최근에 바뀐 적 있는 것 가운데 값이 가장 고르게 나뉜 것.
    // 첫 화면 맨 위 시장: 다른 AI가 먼저 말한 답을 이 AI는 아직 따라가지 않은 시장(PD.spreadHero), 없으면 값이 고르게 갈린 시장(PD.featured)
    const heroMarket = () => {
      if (!PD) return null;
      const h = PD.spreadHero(PD.NEXT);
      return h ? h.mk : PD.featured(PD.NEXT, 1)[0] || null;
    };
    const sameMk = (a, b) => !!a && !!b && a.q === b.q && a.mi === b.mi;
    function predictHero(ctx, intro) {
      if (!PD || isPractice(ctx)) return '';
      return predictCard(ctx, heroMarket(), '', { home: true, intro });
    }
    // 첫 화면: 다음 주 답이 갈리는 질문 몇 개 더 (업종마다 하나, 첫 카드와 다른 것). 누르면 그 질문의 AI 6곳 시장으로
    function predictMore(ctx, n = 5) {
      if (!PD || isPractice(ctx) || pdTarget() == null) return ''; // 고르기를 멈춘 동안은 '시장이 열려요'라고 부르지 않음
      const hero = heroMarket();
      const list = PD.featured(PD.NEXT, n + 1).filter((mk) => !sameMk(mk, hero)).slice(0, n);
      if (list.length < 2) return '';
      return `<section class="sec pd-more" aria-labelledby="pd-more-title">
        <div class="week-head"><h2 class="sec-title" id="pd-more-title">다음 주 답이 갈리는 질문</h2>${pdWeekTag()}</div>
        <p class="sec-sub">보기 값이 고르게 나뉜 질문이에요.${calNote()}</p>
        <ul class="list">${list.map((mk) => {
          const top = mk.opts.filter((o) => o.k !== PD.OTHER).slice(0, 2).map((o) => `${o.name} ${won(o.px)}`).join(', ');
          return `<li><a class="row pd-more-row" href="${esc(link.question(mk.q.slug))}#predict"><span class="row-main"><span class="row-name q-text">‘${esc(mk.q.text)}’</span><span class="row-sub">${esc(aiName(mk.mi))} 보기: ${esc(top)}</span></span><span class="chev" aria-hidden="true"></span></a></li>`;
        }).join('')}</ul>
        ${srcLine(ctx, 'GenRank.com 근거', list.map((mk) => [genrank.question(mk.q.slug), `‘${mk.q.text}’`]))}
      </section>`;
    }
    /* ---------- 따라가는 답 ---------- */
    // 다른 AI가 지난주 첫 번째로 말한 브랜드일수록, 아직 말하지 않은 AI도 다음 주 그 브랜드를 첫 번째로 말한 비율(PD.spread)과
    // 지금 따라갈 답(PD.spreading). 첫 화면 예측 카드 바로 아래 칸(spreadPanel), 예측 카드 안 한 줄(pdSpread).
    const SPREAD_MIN = 50; // 이보다 적게 센 칸은 비율을 적지 않음
    const spPct = (b) => Math.round((b.win / b.n) * 100);
    const spW = (b) => (b.win / b.n) * 100;
    const spBins = () => { const sp = PD.spread(); return { sp, bins: sp.bins.filter((b) => b.n >= SPREAD_MIN) }; };
    function pdSpread(mk) {
      if (!PD || !mk || mk.T !== PD.NEXT) return '';
      const s = PD.spreadOpt(mk, 2);
      const b = s && PD.spread().bins[s.k];
      if (!b || b.n < SPREAD_MIN) return '';
      return `<p class="pd-note pd-spread">다른 AI ${s.k}곳은 ${pdAgo(mk, LAST)} ${esc(s.o.name)}부터 말했어요. GenRank.com 기록에서 이럴 때 다음 주 이 AI도 따라 말한 비율은 ${spPct(b)}%예요.</p>`;
    }
    // 확률의 나머지 근거: 다른 AI 몇 곳이 무엇부터 말했고, 이럴 때 이 AI가 따라 말한 비율 (질문 화면, '지난 답' 바로 아래. 첫 화면의 '확률 근거 보기'가 여기로 옴)
    function pdOthers(mk) {
      if (!PD || mk.T !== PD.NEXT) return '';
      const s = PD.spreadOpt(mk, 2);
      const b = s && PD.spread().bins[s.k];
      if (!b || b.n < SPREAD_MIN) return '';
      return `<div class="pd-past"><p class="pd-k">다른 AI</p><p class="pd-past-say">${pdAgo(mk, LAST)} ${s.k}곳이 <strong>${esc(s.o.name)}</strong>부터 말했어요. 이럴 때 다음 주 따라간 비율은 ${spPct(b)}%예요.</p></div>`;
    }
    // 지금 따라갈 답 n개: 다른 AI min곳 이상이 먼저 말한 보기, 첫 화면 카드와 같은 시장은 빼고 업종이 겹치지 않게
    function spreadList(min = 3, n = 3) {
      const hero = heroMarket();
      const list = [];
      const cats = new Set();
      for (const x of PD.spreading(PD.NEXT, min)) {
        if (sameMk(hero, x) || cats.has(x.q.cat)) continue;
        cats.add(x.q.cat);
        list.push(x);
        if (list.length === n) break;
      }
      return list;
    }
    // 공유할 글: 찾은 사실과 이번 주 따라갈 답 하나 (주소는 app.js가 붙임)
    function spreadShare() {
      if (!PD) return '';
      const { sp, bins } = spBins();
      if (bins.length < 3 || sp.weeks < 3) return '';
      const top = bins[bins.length - 1], zero = bins[0];
      const ex = pdTarget() != null ? spreadList(Math.min(3, top.k), 1)[0] : null;
      const c = PD.spreadCase(LAST);
      return `AI는 다른 AI를 따라간다: ${c ? `‘${c.q.text}’에 다른 AI ${c.k}곳은 ${c.o.name}, ${aiName(c.mi)}만 ${c.now.join('·')}. 다음 주 ${aiName(c.mi)}도 ${c.o.name}. ` : ''}지난주 다른 AI ${top.k}곳이${top.k === N_AI - 1 ? ' 모두' : ''} 첫 번째로 말한 브랜드는, 아직 말하지 않은 AI도 다음 주 ${spPct(top)}%가 첫 번째로 말했어요. 아무 AI도 말하지 않은 브랜드는 ${spPct(zero)}%.`
        + (ex ? ` 이번 주엔 ‘${ex.q.text}’에 ${aiName(ex.mi)}만 아직 ${ex.now.join('·')}, 다른 AI ${ex.k}곳은 ${ex.o.name}. 다음 주에 따라갈까요?` : '')
        + ` (GenRank.com 측정 ${sp.weeks + 1}주로 AI 브랜드 증시가 센 값)`;
    }
    // 막대 6개를 그릴 만큼 센 칸이 있으면 { sp, bins, top, zero } (없으면 null)
    function spreadStats() {
      if (!PD) return null;
      const { sp, bins } = spBins();
      return bins.length < 3 || sp.weeks < 3 ? null : { sp, bins, top: bins[bins.length - 1], zero: bins[0] };
    }
    // 지난주에 실제로 따라간 예 하나 (PD.spreadCase): 질문, 이 AI가 바꾼 답, 그 답을 먼저 말한 AI 수, 그 전 답만으로 매긴 값
    function spCase() {
      const c = PD.spreadCase(LAST);
      if (!c) return '';
      const ai = aiName(c.mi);
      return `<div class="ask sp-case"><small>지난주에 실제로 따라간 답</small>‘${esc(c.q.text)}’
          <p><strong>${esc(ai)}</strong>${josa(ai, '이', '가')} ${esc(c.now.join('·'))}에서 <strong>${esc(c.o.name)}</strong>${josa(c.o.name, '으로', '로')} 바꿨어요. 그 전 주에 다른 AI ${c.k}곳이${c.k === N_AI - 1 ? ' 모두' : ''} 먼저 말한 답이에요. ${won(c.o.px)}에 샀다면 1만 원을 받았어요.</p>
        </div>`;
    }
    // 찾은 사실 한 줄, 막대 6줄(먼저 말한 다른 AI 수 → 다음 주 따라 말한 비율. 줄마다 이름과 비율이 붙어 있고, 칸 전체가 100%라 42%는 칸의 42%만 참), 지난주의 예
    function spreadHead(st) {
      const rows = [...st.bins].reverse();
      const up = rows.every((b, i) => !i || spW(b) <= spW(rows[i - 1])); // 많이 말한 답일수록 잘 따라갔는지 (새 데이터에서 아니면 그렇게 적지 않음)
      return `<p class="sp-lead">${up ? '먼저 말한 AI가 많은 답일수록 남은 AI도 잘 따라가요.' : `다른 AI ${st.top.k}곳이 먼저 말한 답은 다음 주 ${spPct(st.top)}%가 따라갔어요.`}</p>
        <p class="sp-axis" aria-hidden="true"><span>지난주 먼저 말한 다른 AI</span><span>다음 주 따라 말한 비율</span></p>
        <ol class="sp-rows">${rows.map((b) => `<li${b === st.top ? ' class="now"' : ''}><span class="sp-k"><span class="visually-hidden">지난주 먼저 말한 다른 AI </span>${b.k}곳</span><span class="sp-bar" aria-hidden="true"><i style="width:${Math.max(1, spPct(b))}%"></i></span><span class="sp-v num"><span class="visually-hidden">다음 주 따라 말한 비율 </span>${spPct(b)}%</span></li>`).join('')}</ol>
        ${spCase()}`;
    }
    const spCount = (st) => `<p class="pd-note sp-count">GenRank.com 기록 ${st.sp.weeks}번의 주간 비교에서 (질문, AI, 브랜드) ${num(st.sp.n)}건을 셌어요.</p>`;
    // 따라갈 답 한 줄: 질문(누르면 그 질문의 AI 6곳 시장), 어느 AI의 답이 무엇에서 무엇으로 바뀔지, 바로 사기.
    // 버튼은 첫 화면 보기와 같은 모양(답, 꼬리표, 값). /spread/는 묶음 제목에 AI 수가 있어 꼬리표를 뺍니다(bare)
    const spreadRow = (x, bare) => `<li>
          <a class="sp-q q-text" href="${esc(link.question(x.q.slug))}#predict">‘${esc(x.q.text)}’</a>
          <p class="sp-who"><strong>${esc(aiName(x.mi))}</strong>, ${esc(x.now.join('·'))}에서 ${esc(x.o.name)}${josa(x.o.name, '으로', '로')}?</p>
          <button class="pd-opt sp-buy" type="button" data-action="pick" data-q="${esc(x.q.slug)}" data-m="${x.mi}" data-k="${esc(x.o.k)}" aria-pressed="false"><span class="visually-hidden">다음 주 ${esc(aiName(x.mi))}의 첫 번째 답 </span>${pdNm(esc(x.o.name), bare ? '' : `다른 AI ${x.k}곳의 답`)}${pdGo(x.o.px)}</button>
        </li>`;
    const spBuyNote = () => `<p class="pd-note">${esc(pdClosed() || `누르면 바로 사요. 맞으면 가상 돈 1만 원, 결과는 ${pdMonday()}에 나와요.`)}</p>`;
    const SP_CAVEAT = '서로 베낀 것인지, 같은 자료를 보고 같은 쪽으로 움직인 것인지는 이 기록만으로는 알 수 없어요.';
    // 지난주 기록: 그 전 주까지의 답만으로 고른 따라갈 답이 마지막 측정에서 실제로 맞았는지 (PD.spreadRecord)
    // 견줄 기준: 아무 (질문, AI, 브랜드)나 골랐을 때 맞은 비율 = spread()에서 센 것 전부의 비율
    const spAny = () => { const sp = PD.spread(); return sp.n >= 1000 ? Math.round((sp.bins.reduce((a, b) => a + b.win, 0) / sp.n) * 100) : 0; };
    const spAnyText = () => (spAny() ? ` 아무 브랜드나 골랐다면 ${spAny()}%예요.` : '');
    function spRecord() {
      const r = PD.spreadRecord(LAST);
      if (!r || r.n < SPREAD_MIN) return '';
      const top = [...r.bins].reverse().find((b) => b.n >= 10);
      return `<p class="pd-note sp-record">지난주 기록: ${esc(weekDate(M.weeks[LAST]))} 주 측정 전의 답만으로 고른 따라갈 답 ${num(r.n)}개 가운데 ${num(r.win)}개(${Math.round((r.win / r.n) * 100)}%)가 실제로 맞았어요.${spAnyText()}${top ? ` 다른 AI ${top.k}곳${top.k === N_AI - 1 ? ' 모두가' : '이'} 먼저 말한 답은 ${num(top.n)}개 가운데 ${num(top.win)}개였어요.` : ''}</p>`;
    }
    // 보기 값에 이 비율이 들어 있는지: 지난 주들의 시장을 다시 매겨, 다른 AI k곳이 먼저 말한 보기의 평균 값과 실제로 맞은 비율 (PD.spreadCalib)
    function spCalib(k) {
      const c = PD.spreadCalib();
      const b = c && c.bins[k];
      if (!b || b.n < SPREAD_MIN) return '';
      return `<p class="pd-note sp-calib">값에도 이 비율이 들어 있어요. 지난 ${c.weeks}주 시장을 다시 매기면 다른 AI ${k}곳이 먼저 말한 보기는 평균 ${won(Math.round(b.px / b.n))}이었고, 실제로 ${Math.round((b.win / b.n) * 100)}%가 맞았어요(${num(b.n)}번).</p>`;
    }
    const spreadAll = () => (PD && pdTarget() != null ? PD.spreading(PD.NEXT, 3) : []);
    function spreadPanel(ctx) {
      if (!PD || isPractice(ctx)) return '';
      const st = spreadStats();
      if (!st) return '';
      const list = pdTarget() != null ? spreadList(Math.min(3, st.top.k)) : [];
      const n = spreadAll().length;
      return `<section class="sec spread" id="spread" aria-labelledby="spread-title">
        <div class="week-head"><h2 class="sec-title" id="spread-title">AI끼리 따라가는 답</h2><span class="week-date">${esc(measured(LAST))}</span></div>
        ${spreadHead(st)}
        ${list.length ? `<h3 class="sp-sub">이번 주 따라갈 답</h3>${spBuyNote()}
        <ul class="sp-list">${list.map((x) => spreadRow(x)).join('')}</ul>` : ''}
        <div class="more-rows">
          ${n > list.length ? `<a class="more-row" href="${esc(link.spread())}">따라갈 답 ${num(n)}개 모두 보기</a>` : ''}
          <button class="more-row" type="button" data-action="sp-share">이 발견 공유하기</button>
          <details class="pd-basis"><summary>센 방법과 지난주 기록</summary>${spCount(st)}${spRecord()}</details>
          ${srcLine(ctx, 'GenRank.com 근거', [PD.spreadCase(LAST)].concat(list).filter(Boolean).map((x) => [genrank.question(x.q.slug), `‘${x.q.text}’`]).concat([[genrank.home, '모든 질문']]))}
        </div>
      </section>`;
    }
    // 따라가는 답 페이지 /spread/: 막대 6개와 이번 주 따라갈 답 (먼저 말한 AI 수마다 값이 높은 순으로 SP_PAGE개까지, 묶음마다 근거 링크)
    const SP_PAGE = 20;
    function viewSpread(ctx) {
      const top = topbar('AI끼리 따라가는 답', link.home(), [{ href: link.home(), label: '시장' }], '', { plain: true });
      const st = spreadStats();
      if (!st) return `${top}${sampleNotice()}<section class="sec"><p class="empty">비율을 셀 측정 결과가 아직 모자라요. 결과가 더 들어오면 보여 드려요.</p></section>${footer()}${tabbar('market')}`;
      const all = spreadAll();
      const closed = pdClosed();
      const groups = [];
      for (let k = st.top.k; k >= 3; k--) {
        const rows = all.filter((x) => x.k === k);
        const b = st.sp.bins[k];
        if (rows.length && b && b.n >= SPREAD_MIN) groups.push({ k, rows, pct: spPct(b) });
      }
      return `${top}${sampleNotice()}
        <section class="sec spread" id="spread" aria-labelledby="spread-title">
          <div class="week-head"><h1 class="vix-h1" id="spread-title">AI끼리 따라가는 답</h1><span class="week-date">${esc(measured(LAST))}</span></div>
          ${spreadHead(st)}
          ${spCount(st)}
          ${spRecord()}
          ${spCalib(st.top.k)}
          <div class="more-rows"><button class="more-row" type="button" data-action="sp-share">이 발견 공유하기</button></div>
        </section>
        ${closed ? `<section class="sec"><p class="empty">${esc(closed)}</p></section>` : groups.map((g, i) => `<section class="sec sp-group" aria-labelledby="sp-g${g.k}">
          <h2 class="sec-title" id="sp-g${g.k}">다른 AI ${g.k}곳${g.k === N_AI - 1 ? ' 모두가' : '이'} 먼저 말한 답 ${num(g.rows.length)}개</h2>
          <p class="sec-sub">GenRank.com 기록에서 이럴 때 다음 주 따라 말한 비율은 ${g.pct}%예요.${g.rows.length > SP_PAGE ? ` 보기 값이 높은 ${SP_PAGE}개만 보여요.` : ''}</p>${i ? '' : spBuyNote()}
          <ul class="sp-list">${g.rows.slice(0, SP_PAGE).map((x) => spreadRow(x, true)).join('')}</ul>
          ${srcLine(ctx, 'GenRank.com 근거', [...new Map(g.rows.slice(0, SP_PAGE).map((x) => [x.q.slug, x.q])).values()].map((q) => [genrank.question(q.slug), `‘${q.text}’`]))}
        </section>`).join('')}
        <section class="sec">
          <h2 class="sec-title">어떻게 셌나</h2>
          <p class="vix-def">주마다 어떤 AI가 첫 번째로 말하지 않은 브랜드에 대해, 같은 주 다른 AI 몇 곳이 그 브랜드를 첫 번째로 말했는지 세고, 다음 주에 그 AI가 그 브랜드를 첫 번째로 말했는지 봤어요. 두 주 모두 그 AI를 잰 경우만 셌어요. 여기 보기는 지난주 이 AI의 첫 번째 답이 아니고 다른 AI 3곳 이상이 먼저 말한 것이에요. ${SP_CAVEAT}</p>
          ${srcLine(ctx, 'GenRank.com 근거', [[genrank.home, '모든 질문']])}
        </section>
        ${footer()}${tabbar('spread')}`;
    }
    // 업종 화면: 그 업종 질문 가운데 하나 (맞는 시장이 없으면 조건을 늦춰서)
    // 업종 화면 위 상자의 대표 질문에 고를 만한 시장이 있으면 그것부터 (없으면 같은 업종의 다른 질문이라고 밝힘)
    const catMainQ = (key) => {
      const c = M.catByKey.get(key);
      return PD && c && c.question ? PD.questions.find((q) => q.cat === key && q.text.trim() === c.question.trim()) || null : null;
    };
    const catMarket = (key) => {
      if (!PD) return null;
      const mq = catMainQ(key);
      return (mq && PD.featured(PD.NEXT, 1, { cat: key, q: mq.slug })[0]) || PD.featured(PD.NEXT, 1, { cat: key })[0] || PD.featured(PD.NEXT, 1, { cat: key, loose: true })[0] || null;
    };
    function catPredict(ctx, key) {
      if (!PD || isPractice(ctx)) return '';
      return predictCard(ctx, catMarket(key), '이 업종 질문, 다음 주 AI의 답');
    }
    /* ---------- AI 변덕 지수 ---------- */
    // 같은 질문을 같은 AI에게 매주 다시 물었을 때 첫 번째 답이 바뀐 (질문, AI) 쌍의 비율 × 100 (js/predict.js vixSeries).
    // 첫 화면 'AI끼리 따라가는 답' 아래 지수 칸(vixPanel: 뜻, 흐름, 선물), 지수 페이지 /vix/(viewVix: AI별·업종별·질문별).
    const vixFmt = (v) => v.toFixed(1);
    const vixChg = (v, p) => (p == null ? '' : `<span class="vix-chg ${sign(v - p)} num">${arrow(v - p)}${Math.abs(v - p).toFixed(1)}</span>`);
    let VIX = null;
    function vixData() {
      if (VIX !== null) return VIX;
      const s = PD && LAST >= 2 ? PD.vixSeries(LAST) : [];
      if (s.length < 3 || s[s.length - 1].w !== LAST) return (VIX = false);
      const now = s[s.length - 1], prev = s[s.length - 2];
      const top = s.every((x) => x === now || x.v < now.v), low = s.every((x) => x === now || x.v > now.v);
      return (VIX = { s, now, prev, badge: top ? `${s.length}주 최고` : low ? `${s.length}주 최저` : '' });
    }
    const vixAiRows = () => PD.vixByAi(LAST).sort((a, b) => b.v - a.v || a.mi - b.mi)
      .map((x) => ({ name: esc(aiName(x.mi)), v: x.v, chg: vixChg(x.v, x.prev) }));
    const vixCatName = (k) => (M.catByKey.get(k) || {}).name || k;
    const vixCats = () => PD.vixByCat(LAST).sort((a, b) => b.v - a.v || a.cat.localeCompare(b.cat));
    const vixCatRow = (x) => ({ name: `<a href="${esc(link.cat(x.cat))}">${esc(vixCatName(x.cat))}</a>`, v: x.v });
    // 막대 목록: 이름과 값이 한 줄, 그 아래 0~100 막대(값은 글자로도 있어 막대는 읽지 않게 둠). all이 있으면 그 자리에 세로 줄(전체 지수)
    function vixBars(rows, all) {
      return `<ol class="vix-bars"${all != null ? ` style="--all:${all}%"` : ''}>${rows.map((r) => `<li><span class="vb-name">${r.name}</span><span class="vb-val"><b class="num">${r.text || vixFmt(r.v)}</b>${r.chg || ''}</span><span class="vb-bar" aria-hidden="true"><i style="width:${+Math.max(0, Math.min(100, r.w != null ? r.w : r.v)).toFixed(1)}%"></i></span></li>`).join('')}</ol>`;
    }
    const vixKey = (v) => `<p class="vix-key"><span class="vk-line" aria-hidden="true"></span>세로 줄은 AI ${N_AI}곳을 모두 센 지수 ${vixFmt(v)}</p>`;
    // 지수, 지난주와의 차이, 뜻 한 줄, 주간 흐름
    function vixHead(d) {
      return `<p class="vix-now"><strong class="num">${vixFmt(d.now.v)}</strong>${vixChg(d.now.v, d.prev.v)}<span class="stock-when">지난주 ${vixFmt(d.prev.v)}에서</span>${d.badge ? `<span class="vt-badge">${esc(d.badge)}</span>` : ''}</p>
        <p class="vix-def">같은 질문을 같은 AI에게 다시 물은 ${num(d.now.n)}쌍 가운데 ${num(d.now.ch)}쌍의 첫 번째 답이 지난주와 달라졌어요. 코스피처럼 매주 매기는, AI가 마음을 바꾼 정도예요.</p>
        <div class="vix-chart">${chartSvg(d.s.map((x) => ({ label: weekDate(M.weeks[x.w]), v: x.v })), { id: 'vix', label: 'AI 변덕 지수 주간 흐름', fmt: vixFmt })}</div>`;
    }
    // 다음 주 지수 선물: 질문, 오른다/내린다 보기, 값의 근거와 정산일, 내 지수 선물 자리 (tag: 질문 제목의 단계)
    function vixFutures(tag) {
      const mk = PD.vixMarket(PD.NEXT);
      if (!mk) return '';
      const closed = pdClosed();
      return `<${tag} class="vix-q">다음 주 AI 변덕 지수, ${vixFmt(mk.base)}보다 오를까?</${tag}>
        <div class="pd-opts vix-opts" role="group" aria-label="다음 주 AI 변덕 지수 고르기">${mk.opts.map((o) => `<button class="pd-opt" type="button" data-action="vix-pick" data-k="${o.k}" aria-pressed="false"${closed ? ' disabled' : ''}>${pdNm(esc(o.name))}${closed ? `<span class="pd-px">${won(o.px)}</span>` : pdGo(o.px)}</button>`).join('')}</div>
        <p class="pd-note">${closed ? esc(closed) : `지난 ${mk.past}주 가운데 지금보다 높았던 주는 ${mk.higher}번이에요. 맞으면 가상 돈 1만 원, 결과는 ${esc(pdMonday())} 월요일에 나와요.`}</p>
        <div data-slot="vix-mine"></div>`;
    }
    function vixPanel(ctx) {
      const d = vixData();
      if (!d || isPractice(ctx)) return '';
      return `<section class="sec vix" id="ai-vix" aria-labelledby="vix-title">
        <div class="week-head"><h2 class="sec-title" id="vix-title">AI 변덕 지수${info('vix')}</h2><span class="week-date">${esc(measured(LAST))}</span></div>
        ${vixHead(d)}
        ${vixFutures('h3')}
        <div class="more-rows"><a class="more-row" href="${esc(link.vix())}">업종 ${vixCats().length}곳과 질문별로 보기</a></div>
        ${srcLine(ctx, 'GenRank.com 근거', [[genrank.home, '모든 질문의 주별 답']])}
      </section>`;
    }
    // 예로 들 질문: 첫 번째 답이 바뀐 AI 가운데 이름이 겹치는 답(‘폭설 (미스터리 영화)’→‘폭설’ 등)으로 바뀐 곳이 없는 질문
    const vixClean = (q) => !Array.from({ length: N_AI }, (_, mi) => PD.nameShift(q, mi, LAST)).some(Boolean);
    // 지수 페이지(/vix/): 지수와 흐름, 선물, AI별, 업종별 전부, 질문마다 첫 번째 답을 바꾼 AI 수, 매기는 법
    function viewVix(ctx) {
      const top = topbar('AI 변덕 지수', link.home(), [{ href: link.home(), label: '시장' }], '', { plain: true });
      const d = vixData();
      if (!d) return `${top}${sampleNotice()}<section class="sec"><p class="empty">지수를 매길 측정 결과가 아직 모자라요. 결과가 더 들어오면 보여 드려요.</p></section>${footer()}${tabbar('market')}`;
      const cats = vixCats();
      const qs = PD.vixByQuestion(LAST).filter((x) => x.n === N_AI);
      const hist = Array.from({ length: N_AI + 1 }, (_, k) => qs.filter((x) => x.ch === k).length);
      const hmax = Math.max(1, ...hist);
      // AI 5곳 이상이 바꾼 질문을 업종마다 하나씩, 5개까지
      const flips = [];
      for (const x of qs) {
        if (flips.length < 5 && x.ch >= N_AI - 1 && vixClean(x.q) && !flips.some((f) => f.q.cat === x.q.cat)) flips.push(x);
      }
      const shifts = PD.vixNameShifts(LAST);
      const histRows = hist.map((n, k) => ({ k, n })).reverse().map(({ k, n }) => ({
        name: k === N_AI ? `${k}곳 모두 바꿈` : k === 0 ? '한 곳도 안 바꿈' : `${k}곳이 바꿈`, text: `${num(n)}개`, w: (n / hmax) * 100,
      }));
      const qLink = (q) => `<a href="${esc(link.question(q.slug))}">‘${esc(q.text)}’</a>`;
      const main = `<section class="sec vix" id="ai-vix" aria-labelledby="vix-title">
          <div class="week-head"><h1 class="vix-h1" id="vix-title">AI 변덕 지수${info('vix')}</h1><span class="week-date">${esc(measured(LAST))}</span></div>
          ${vixHead(d)}
          ${vixFutures('h2')}
        </section>
        <section class="sec">
          <h2 class="sec-title">AI별</h2>
          ${vixBars(vixAiRows(), d.now.v)}${vixKey(d.now.v)}
        </section>
        <section class="sec">
          <h2 class="sec-title">업종별 ${cats.length}곳</h2>
          ${vixBars(cats.map(vixCatRow), d.now.v)}
          <p class="small muted vix-note">질문이 적은 업종은 두 주 모두 잰 쌍이 24개 넘을 때만 매겨요. 업종 이름을 누르면 그 업종의 다음 주 시장으로 가요.</p>
        </section>
        <section class="sec">
          <h2 class="sec-title">질문마다 첫 번째 답을 바꾼 AI 수</h2>
          <p class="vix-def">AI ${N_AI}곳을 두 주 모두 잰 질문 ${num(qs.length)}개 가운데 ${num(hist[0])}개는 한 곳도 첫 번째 답을 바꾸지 않았고, ${num(hist[N_AI])}개는 ${N_AI}곳이 모두 바꿨어요.</p>
          ${vixBars(histRows)}
          ${flips.length ? `<h3 class="vix-sub">여러 AI가 한꺼번에 답을 바꾼 질문</h3>
          <ul class="plain vix-qs">${flips.map((x) => `<li>${qLink(x.q)} <span class="muted">${esc(vixCatName(x.q.cat))}, AI ${N_AI}곳 중 ${x.ch}곳이 바꿈</span></li>`).join('')}</ul>
          <p class="small muted vix-note">업종마다 하나씩 골랐고, 이름이 겹치는 답으로 바뀐 AI가 있는 질문은 뺐어요.</p>` : ''}
        </section>`;
      const side = `<section class="sec">
          <h2 class="sec-title">이렇게 매겨요</h2>
          <ul class="plain vix-how">
            <li>GenRank.com은 매주 같은 질문을 AI ${N_AI}곳에 다시 물어요. 두 주 모두 잰 (질문, AI) 쌍마다 첫 번째로 말한 브랜드를 지난주와 견줘요.</li>
            <li>겹치는 브랜드가 하나도 없으면 바뀐 쌍이에요. 상위 10개 밖의 답끼리는 같은 브랜드인지 몰라 같다고 세요.</li>
            ${shifts.n && shifts.ex ? `<li>GenRank.com 목록에서 다른 항목이면 이름이 비슷해도 다른 답으로 세요. ${esc(weekDate(M.weeks[LAST]))} 주에 바뀐 ${num(d.now.ch)}쌍 가운데 ${num(shifts.n)}쌍은 이름이 겹치는 답으로 바뀌었어요(예: ‘${esc(shifts.ex[0])}’ → ‘${esc(shifts.ex[1])}’).</li>` : ''}
            <li>지수는 바뀐 쌍을 두 주 모두 잰 쌍으로 나눠 100을 곱한 값이에요. 쌍이 30개보다 적은 주는 매기지 않아요.</li>
            <li>지수 선물의 ‘오른다’ 값은 지난 주들 가운데 그때 지수보다 높았던 주의 비율이에요(같은 주는 절반으로 세고, 0%나 100%가 되지 않게 위아래로 1주씩 더함).</li>
          </ul>
          ${srcLine(ctx, 'GenRank.com 근거', cats.slice(0, 2).concat(cats.slice(-2)).map((x) => [genrank.cat(x.cat), `${vixCatName(x.cat)} 질문`])
            .concat(flips.slice(0, 2).map((x) => [genrank.question(x.q.slug), `‘${x.q.text}’`])).concat([[genrank.home, '모든 업종']]))}
        </section>
        <section class="sec">
          <a class="btn block soft" href="${esc(link.home())}">다음 주 AI의 답 맞히러 가기</a>
        </section>`;
      return `${top}${sampleNotice()}${cols(main, side)}${footer()}${tabbar('vix')}`;
    }
    // 내 지수 선물: 정산 전이면 정산일, 정산되면 실제 지수와 손익 (PD.vixMine)
    function vixMine(list) {
      if (!list.length) return '';
      const done = list.filter((x) => x.state !== 'wait');
      const pnl = done.reduce((a, x) => a + x.pnl, 0);
      const row = (x) => {
        const res = x.state === 'wait' ? `<span class="pd-state">${esc(md(addDays(x.pick.w, 1)))} 정산</span>`
          : x.state === 'void' ? `<span class="pd-state">${x.v == null ? '그 주 지수를 못 매겨' : '지수가 같아'} 산 값을 돌려받음</span>`
          : `<span class="pd-state ${x.state === 'win' ? 'up' : 'down'}">${x.state === 'win' ? '맞힘' : '틀림'} ${x.pnl > 0 ? '+' : ''}${won(x.pnl)} (실제 ${vixFmt(x.v)})</span>`;
        return `<li><span class="pd-what">${esc(weekDate(x.pick.w))} 주 지수가 ${vixFmt(x.pick.base)}보다 → <strong>${x.pick.k === 'up' ? '오른다' : '내린다'}</strong> ${won(x.pick.px)}</span>${res}</li>`;
      };
      return `<div class="pd-mine vix-mine">
        <p class="pd-mine-head"><strong>내 지수 선물</strong> ${done.length ? `정산 ${done.length}개 ${pnl > 0 ? '+' : ''}${won(pnl)}` : `${list.length}개 정산 기다림`}</p>
        <ul class="pd-mine-list">${list.slice(0, 4).map(row).join('')}</ul>
      </div>`;
    }
    // 보기보다 먼저 읽는 규칙 둘. 걸린 돈은 어느 화면에서나 물음과 보기 사이, [4,600원에 사기] 바로 위에 둬서 내는 돈과 받는 돈이 이어져 읽힙니다.
    // 그 옆 한마디는 처음 온 사람의 첫 화면에서는 확률과 값의 관계(살 돈을 가입 없이 드린다는 것은 제목 바로 아래 .intro-say에),
    // 다른 화면에서는 살 돈. 이번 주에 산 답이 있으면 app.js가 '남은 가상 돈 45,500원.'으로 바꿉니다(data-slot="pd-left").
    const PD_SAY = { stake: '맞히면 1만 원, 틀리면 0원.', give: `가입 없이 매주 가상 돈 ${weekCash}을 드려요.`, cash: `매주 가상 돈 ${weekCash}을 드려요.`, px: '확률이 높을수록 비싸요.' };
    const pdLeft = (n) => (n < PD.WEEK ? `남은 가상 돈 ${won(n)}.` : PD_SAY.cash);
    const pdSay = (intro) => `<p class="pd-why pd-say"><span>${PD_SAY.stake}</span> ${intro ? `<span>${PD_SAY.px}</span>` : `<span data-slot="pd-left">${PD_SAY.cash}</span>`}</p>`;
    // 고르기를 멈춘 동안 단서 자리에 적는 까닭(HTML). 좁은 폭에서는 문장 사이에서 줄이 바뀜
    const pdLead = () => [pdClosed(), '그동안 ‘오늘의 5문제’로 지난주 답을 맞혀 볼 수 있어요.'].filter(Boolean).map((x) => `<span>${esc(x)}</span>`).join(' ');
    // 첫 화면(home)에서는 물음이 곧 칸 제목이고, 물음 두 줄 다음이 바로 보기입니다.
    function predictCard(ctx, mk, title, opts = {}) {
      if (!mk) return '';
      const closed = pdClosed();
      const src = genrank.question(mk.q.slug);
      const basis = opts.home ? '' : pdBasis(mk);
      // 처음 온 사람의 PC 첫 판에는 물음 아래 자리가 남아, 이 AI가 지난 몇 주에 뭐라고 답했는지를 보기 옆에 바로 둡니다(휴대폰은 [확률 근거 보기] 안에)
      const why = closed ? `<p class="pd-why pd-lead">${pdLead()}</p>` : pdSay(opts.intro) + (opts.intro ? pdPast(mk, ' on-pc') : '');
      const body = `${pdOpts(mk, { closed, card: true })}
            ${closed ? `<button class="btn block pd-now" type="button" data-action="pd-try" data-q="${esc(mk.q.slug)}" data-m="${mk.mi}">오늘의 5문제 풀기</button>` : ''}
            <div data-slot="pd-mine" aria-live="polite">${predictMine([])}</div>`;
      const foot = `
          <div class="pd-foot"><div class="pd-links"><a class="more-row" href="${esc(link.question(mk.q.slug))}#predict">${opts.home ? '확률 근거 보기' : `AI ${N_AI}곳 답 보기`}</a>${src ? `<a class="more-row out" href="${esc(src)}" target="_blank" rel="noopener">출처: GenRank.com${ICON.out}</a>` : ''}</div></div>`;
      return `<section class="sec predict${opts.home ? ' pd-home' : ''}" id="predict" aria-labelledby="predict-title">
        ${opts.home ? '' : `<div class="week-head"><h2 class="sec-title" id="predict-title">${esc(title)}${info('predict')}</h2>${pdWeekTag()}</div>`}
        <div class="pd-box">
          ${askCard(mk, why, body, opts.home ? { tag: 'h2', id: 'predict-title', foot } : { foot })}
        </div>
        ${pdLag() ? `<p class="pd-note">${esc(pdLag().trim())}</p>` : ''}
        ${basis ? `<div class="more-rows">${basis}</div>` : ''}
      </section>`;
    }
    // 업종 페이지: 이 값이 나온 까닭 (따라가는 답, 그 AI의 흐름). 접어 두어, 설명을 읽지 않고 보기부터 누르게 합니다
    function pdBasis(mk) {
      const rows = [pdSpread(mk), pdTrend(mk)].filter(Boolean);
      return rows.length ? `<details class="pd-basis"><summary>값이 이렇게 나온 까닭</summary>${rows.join('')}</details>` : '';
    }
    // 질문 화면 AI마다 버릇 한 줄: 모든 질문·모든 주에서 첫 번째 답이 지난주와 달라진 비율(PD.churnSpan, 시황의 'AI마다 따로 센 비율'과 같은 셈)과
    // 답이 30쌍 이상인 AI끼리의 순서 (화면에 보이는 정수 %로 견주고, 같으면 '공동'). 30쌍이 안 되는 AI는 줄을 넣지 않습니다.
    let HABIT = null;
    function pdHabit(mi) {
      if (!HABIT) {
        const all = DATA.models.map((_, i) => PD.churnSpan(1, LAST, i));
        const pc = (c) => Math.round(c.share * 100);
        const ok = all.filter((c) => c.n >= 30).map(pc);
        HABIT = all.map((c) => {
          if (c.n < 30) return '';
          const p = pc(c), rank = 1 + ok.filter((o) => o > p).length, low = !ok.some((o) => o < p), tie = ok.filter((o) => o === p).length > 1;
          const where = ok.length < 2 || (rank === 1 && low) ? '' : ` (${ok.length}곳 중 ${rank === 1 ? '가장 자주' : low ? '가장 드물게' : `${tie ? '공동 ' : ''}${rank}번째로 자주`})`;
          return `<p class="pd-habit">${esc(`이 AI는 모든 질문에서 매주 첫 답을 ${p}% 바꿔요${where}`)}</p>`;
        });
      }
      return HABIT[mi] || '';
    }
    // 질문 화면: AI마다 다음 주 첫 번째 답 고르기
    function questionPredict(q, gSrc) {
      const pq = PD && PD.bySlug.get(q.slug);
      if (!pq) return '';
      const mks = DATA.models.map((_, mi) => PD.market(pq, mi, PD.NEXT)).filter(Boolean);
      if (!mks.length) {
        // 새로 생긴 질문: 같은 AI를 잰 주가 3번이 안 되면 값을 매길 수 없어 시장을 열지 않습니다
        const seen = Math.max(0, ...DATA.models.map((_, mi) => (pq.first.m[mi] || []).filter((x) => x != null).length));
        return `<section class="sec predict-q" id="predict" aria-labelledby="pdq-title">
        <h2 class="sec-title" id="pdq-title">다음 주 AI의 답 맞히기${info('predict')}</h2>
        <p class="empty">GenRank.com이 이 질문을 잰 지 ${seen}주라 아직 값을 매길 수 없어요. 같은 AI를 3번 재면 이 질문의 다음 주 시장이 열려요.</p>
      </section>`;
      }
      const closed = pdClosed();
      return `<section class="sec predict-q" id="predict" aria-labelledby="pdq-title">
        <div class="week-head"><h2 class="sec-title" id="pdq-title">다음 주 AI의 답 맞히기${info('predict')}</h2>${pdWeekTag()}</div>
        <p class="sec-sub">${closed ? esc(closed) : `‘${esc(q.text)}’ AI마다 다음 주 첫 번째로 말할 브랜드를 사 보세요. 결과는 ${esc(pdMonday())} 월요일에 나와요.${esc(pdLag())}`}</p>${closed ? '' : pdSay()}
        <div data-slot="pd-mine">${predictMine([])}</div>
        ${mks.slice().sort((a, b) => Math.max(...a.opts.map((o) => o.px)) - Math.max(...b.opts.map((o) => o.px))).map((mk) => `<div class="pd-row">
          <h3 class="answer-who">${esc(aiName(mk.mi))}</h3>
          ${pdHabit(mk.mi)}
          ${pdPast(mk)}${pdOthers(mk)}
          ${pdOpts(mk, { closed })}
        </div>`).join('')}
        <p class="small muted" style="margin:12px 0 0">보기 값은 그 AI가 지난 주들에 첫 번째로 말한 답으로 이 게임이 정한 값이에요(GenRank.com의 숫자가 아니에요). 지난 답 출처: ${gSrc}</p>
      </section>`;
    }
    // 친구와 내기 결과 한마디 (PD.duelResult의 결과)
    function duelText(r) {
      if (!r) return '';
      if (r.state === 'void') return '그 주에 측정이 없어 무승부';
      if (r.state === 'wait') return r.mine ? (r.mine.k === r.d.k ? '친구와 같은 답' : `${md(addDays(r.d.w, 1))} 월요일에 판가름`) : '나는 아직 안 고름';
      return { me: '내가 이겼어요', friend: '친구가 이겼어요', both: '둘 다 맞혔어요', none: '둘 다 틀렸어요' }[r.who] || (r.friend ? '친구가 맞혔어요' : '친구가 틀렸어요');
    }
    // 내 예측 목록 (app.js가 data-slot="pd-mine"에 넣음). list: PD.mine()의 결과 가운데 보여 줄 것
    // 첫 화면과 업종 화면에서는 보기 바로 아래에 나와, 산 것과 다음에 할 일(월요일 알림, 친구와 내기)이 누른 자리에서 이어집니다. 고른 것이 없으면 비웁니다.
    // here = { q, m }: 이 칸이 달린 카드의 시장. 산 것이 그것 하나뿐이면 바로 위 줄에 산 답과 낸 값이 그대로 있으니 영수증(받을 돈, 결과 날)과 할 일만 적음
    function predictMine(list, here) {
      if (!list.length) return '';
      const wait = list.filter((x) => x.state === 'wait');
      const only = !!here && list.length === 1 && wait.length === 1 && wait[0].q && wait[0].q.slug === here.q && wait[0].mi === here.m
        && !PD.duelOf(PD.duelLoad(), wait[0].pick.s, wait[0].pick.m, wait[0].pick.w);
      const day = new Set(wait.map((x) => x.pick.w)).size === 1 ? md(addDays(wait[0].pick.w, 1)) : ''; // 기다리는 것이 모두 같은 날 나오면 그 날
      const done = list.filter((x) => x.state !== 'wait');
      const pnl = done.reduce((a, x) => a + x.pnl, 0);
      const duels = PD.duelLoad();
      const picks = PD.load();
      const row = (x) => {
        const who = x.mi >= 0 ? aiName(x.mi) : x.pick.m;
        const res = x.state === 'wait' ? (day ? '' : `<span class="pd-state">${esc(md(addDays(x.pick.w, 1)))} 정산</span>`)
          : x.state === 'void' ? '<span class="pd-state">측정이 없어 산 값을 돌려받음</span>'
          : `<span class="pd-state ${x.state === 'win' ? 'up' : 'down'}">${x.state === 'win' ? '맞힘' : '틀림'} ${x.pnl > 0 ? '+' : ''}${won(x.pnl)}${x.first ? ` (실제: ${esc(x.first.join('·'))})` : ''}</span>`;
        // 이 시장에 친구가 보낸 답이 있으면: 친구가 고른 답과 누가 맞혔는지
        const d = PD.duelOf(duels, x.pick.s, x.pick.m, x.pick.w);
        const vs = d ? `<span class="pd-state pd-vs-state">친구 ‘${esc(d.n)}’ · ${esc(duelText(PD.duelResult(d, picks)))}</span>` : '';
        return `<li><span class="pd-what">${x.q ? `<a href="${esc(link.question(x.q.slug))}#predict">‘${esc(x.q.text)}’</a>` : ''} ${nbName(who)} → <strong>${esc(x.pick.n)}</strong> ${won(x.pick.px)}</span>${res}${vs}</li>`;
      };
      const w0 = wait.map((x) => x.pick.w).sort()[0];
      const line = (k, v) => `<div><dt>${k}</dt><dd class="num">${v}</dd></div>`;
      // 이번 주 답을 살 돈이 얼마 남았는지. 고르기를 멈춘 동안은 살 수 없으니 뺌
      const rest = pdTarget() == null ? '' : line('이번 주 남은 가상 돈', won(PD.left(pdTarget())));
      const slip = wait.length ? `<dl class="pd-slip">${only ? '' : line('낸 가상 돈', won(wait.reduce((a, x) => a + x.pick.px, 0)))}${line(wait.length > 1 ? '모두 맞으면 받는 가상 돈' : '맞으면 받는 가상 돈', won(wait.length * 10000))}${line('결과 나오는 날', `${esc(md(addDays(w0, 1)))} 월요일${day ? '' : '부터'}`)}${rest}</dl>` : '';
      return `<div class="pd-mine">
        ${only ? '' : `<p class="pd-mine-head"><strong>내 예측</strong> ${wait.length ? `${wait.length}개` : ''}${done.length ? `${wait.length ? ', ' : ''}정산 ${done.length}개 ${pnl > 0 ? '+' : ''}${won(pnl)}` : ''}</p>
        <ul class="pd-mine-list">${list.slice(0, 6).map(row).join('')}</ul>`}
        ${slip}
        ${wait.length ? `<p class="pd-cal"><button class="btn small" type="button" data-action="pd-cal" data-w="${esc(w0)}">${day ? '' : `${esc(md(addDays(w0, 1)))} `}월요일 아침 알림 넣기</button><button class="btn small bare" type="button" data-action="pd-share">친구와 내기</button></p>` : ''}
      </div>`;
    }

    // 첫 화면 대장주: 업종 다섯 곳의 1위를 지난주보다 많이 오른 순서로 (줄마다 그 숫자가 있어 순서의 까닭이 보임)
    function leaderPicks() {
      const up = (s) => M.change(s, LAST) || 0;
      return M.openCategories(LAST).filter((c) => c.kind !== 'theme')
        .map((c) => leaderOf(c.key, LAST)).filter(canBuyNow).slice(0, 5).sort((a, b) => up(b) - up(a));
    }
    // '브랜드 주식': 무슨 돈으로 사고(위에서 답을 사는 5만 원과 따로) 언제 오르는지 한 줄과 시세 다섯 줄. 줄을 누르면 종목 화면의 [가상 돈으로 … 사 보기]로.
    // 여기에는 시작 버튼을 두지 않습니다. 위에서 이미 답을 산 사람에게 또 돈을 받으라는 말이 되고, 종목 화면의 사기 버튼이 1,000만 원을 주면서 바로 사게 해 줍니다.
    function homeStocks(ctx) {
      const picks = leaderPicks();
      if (!picks.length) return '';
      const span = Math.max(...picks.map((s) => { const v = M.weeks.map((_, i) => M.price(s, i)).slice(-1 - BIG_WEEKS).filter((x) => x != null); return Math.max(...v) / Math.min(...v); }));
      return `<section class="sec buy-now" aria-labelledby="part-stock">
        <div class="week-head"><h2 class="sec-title" id="part-stock">브랜드 주식</h2><span class="week-date">${esc(weekDate(M.weeks[LAST]))} 기준, <span class="on-pc">차트는 최근 ${Math.min(LAST, BIG_WEEKS)}주, 등락은 </span>지난주 대비</span></div>
        <p class="part-sub"><span>가상 돈 ${num(CFG.startCash / 10000)}만 원은 따로 드려요.</span> <span>AI가 많이 꼽으면 올라요.</span></p>
        <ul class="list quotes">${picks.map((s) => stockRow(ctx, s, { quote: true, span })).join('')}</ul>
        <div class="more-rows">
          ${ctx.mode === 'guest' ? `<a class="more-row" href="${esc(link.practice())}">지난 ${practiceWeeks()}주로 1분 연습하기</a>` : ''}
          ${srcLine(ctx, 'GenRank.com 브랜드 페이지', picks.map((s) => [genrank.brand(s), s.name]))}
        </div>
      </section>`;
    }

    // 한 주가 어떻게 흘러가는지 세 단계와, 누가 언제 왜 여는지. 시세 설명 그림은 원할 때만 엽니다.
    function howTo(ctx) {
      return `<section class="sec how" aria-labelledby="how-title">
        <h2 class="sec-title" id="how-title">이렇게 해요</h2>
        <ol class="steps">
          <li><strong>월~토: 다음 주 AI의 첫 번째 답을 골라요</strong><span>매주 드리는 가상 돈 ${weekCash} 안에서 사요. 안 쓴 돈은 다음 주로 넘어가지 않아요. 브랜드 주식은 따로 드리는 ${num(CFG.startCash / 10000)}만 원으로 사요.</span></li>
          <li class="measure"><strong>일요일: GenRank.com이 AI ${N_AI}곳에 같은 질문을 다시 물어요</strong><span>측정하는 날이라 휴장이에요.</span></li>
          <li><strong>월요일 아침: 맞히면 1만 원</strong><span>AI가 실제로 첫 번째로 말한 답으로 정산해요. AI가 더 많이 꼽은 브랜드 주식은 오르고, 첫 번째로 꼽힌 브랜드 주식은 배당을 받아요.</span></li>
        </ol>
        <p class="intro-when">주식 앱을 매일 여는 직장인이 토요일 밤 장이 닫히기 전에 다음 주 AI의 답을 고르고, 월요일 아침 출근길에 AI가 실제로 뭐라고 답했는지 확인하도록 만들었어요. 순위표는 한 번 보면 끝이지만, 여기서는 내 판단을 걸어 두니 월요일마다 AI의 답이 어떻게 바뀌었는지 확인하게 돼요.</p>
        ${ctx && ctx.mode === 'guest' ? `<a class="btn block intro-cta" href="${esc(link.start(''))}" data-action="start">가상 돈 1,000만 원 받고 시작하기</a>` : ''}
        <button class="btn small soft how-tour" type="button" data-action="tour">시세가 어떻게 움직이는지 그림으로 보기</button>
      </section>`;
    }

    // 처음 온 사람: 제목 → 다음 주 AI의 답 맞히기(물음, 규칙 한 줄, 보기. 보기를 누르면 바로 삼) → 브랜드 주식 시세 다섯 줄 → 검색,
    // 이어서 따라가는 답, 변덕 지수, 이번 주 시황, 답이 갈리는 질문 → 이번 주 장, AI 지수, 많이 움직인 종목, 테마주, 업종 → 이렇게 해요.
    // PC에서는 맨 위가 한 판(위에 제목 한 줄, 그 아래 흰 판 왼쪽에 물음·규칙·지난 답, 오른쪽에 보기), 그 아래 시세 다섯 칸이 나란히, 나머지는 두 칸입니다(css .home-hero, .quotes, .cols).
    // 설명 창을 저절로 띄우지 않습니다. 사용법은 '이렇게 해요'와 그 아래 그림 보기 버튼에 있습니다.
    // 고른 예측이 없을 때의 한 줄: 같은 질문에도 첫 번째 답이 얼마나 자주 바뀌는지, 지난 주들을 모두 세어
    function churnLine() {
      const sp = PD && LAST >= 2 ? PD.churnSpan(1, LAST) : null;
      const k = sp && sp.n >= 100 ? Math.round(sp.share * 10) : 0;
      return k >= 1 && k <= 9 ? `같은 질문에도 AI의 첫 번째 답은 매주 10개 중 ${k}개꼴로 바뀌어요.` : `GenRank.com이 매주 AI ${N_AI}곳에 같은 질문을 다시 물어요.`;
    }
    function viewHomeGuest(opts = {}) {
      const ctx = opts.ctx || guestCtx();
      const mp = marketParts(ctx, opts.tab);
      return `${sampleNotice()}
      <div class="home-hero">
        <section class="intro intro-home">
          <div class="intro-top"><div class="intro-brand">${ICON.logo}<span>AI 브랜드 증시</span></div><button type="button" class="icon-btn top-search" data-action="search" aria-label="종목 검색">${ICON.search}</button></div>
          <h1>다음 주 AI의 답을 <span class="nb">미리 사는 증시</span></h1>
          <p class="intro-say">${(PD ? PD_SAY.give : `가입 없이 가상 돈 ${num(CFG.startCash / 10000)}만 원을 드려요.`).replace(/가상 돈 [^을]+/, '<strong>$&</strong>')}</p>
        </section>
        ${predictHero(ctx, true)}
      </div>
      ${homeStocks(ctx)}
      ${homeSearch()}
      ${cols(`${spreadPanel(ctx)}
      ${vixPanel(ctx)}
      ${marketReport(ctx)}
      ${predictMore(ctx)}`,
      `<section class="sec">
        <div class="week-head"><h2 class="week-name">이번 주 장${info('week')}</h2><span class="week-date">${esc(measured(LAST))}</span></div>
        ${weekStrip()}
        ${statusLine()}
      </section>
      ${watchSection(ctx)}
      ${indexPanel(ctx)}
      ${mp.live}
      ${mp.movers}
      ${mp.themes}
      ${mp.cats}
      ${howTo(ctx)}
      ${maker()}`)}
      ${footer()}
      ${tabbar('market')}`;
    }

    /* ---------- 시작 창: 시세가 왜, 어떻게 바뀌는지 몇 장으로 보여 준 뒤 닉네임 ---------- */

    // 예시 업종 하나: 이번 주 AI 점유율 상위 3개. 점유율 순서와 값 순서가 같은 업종을 고릅니다(처음 보는 사람이 헷갈리지 않게).
    function tourTop() {
      for (const c of DATA.categories) {
        if (c.kind === 'theme' || !M.isOpen(c.key, LAST)) continue;
        const top = M.listed(LAST).filter((s) => s.cat === c.key && M.price(s, LAST) != null && M.share(s, LAST) != null)
          .sort((a, b) => M.share(b, LAST) - M.share(a, LAST)).slice(0, 3);
        if (top.length === 3 && M.price(top[0], LAST) > M.price(top[1], LAST) && M.price(top[1], LAST) > M.price(top[2], LAST)) return { c, top };
      }
      return null;
    }

    // 지난 측정에서 실제로 오른 종목 하나, 내린 종목 하나 (순위·점유율·값이 같은 쪽으로 움직인 것).
    // 순위가 많이 움직이고 값도 꽤 움직인 것을 고릅니다(순위 칸 수 × 값 변화).
    function tourMoves() {
      if (LAST < 1) return [];
      const d = (s) => Math.sign(M.change(s, LAST));
      const score = (s) => Math.abs(s.ranks[LAST - 1] - s.ranks[LAST]) * Math.abs(M.change(s, LAST));
      const ok = M.listed(LAST).filter((s) => {
        const r0 = s.ranks[LAST - 1], ch = M.change(s, LAST), a = M.share(s, LAST - 1), b = M.share(s, LAST);
        return r0 != null && r0 <= CFG.listTop && ch != null && a != null && b != null && d(s) !== 0
          && Math.sign(r0 - s.ranks[LAST]) === d(s) && Math.sign(b - a) === d(s);
      }).sort((a, b) => score(b) - score(a));
      return [ok.find((s) => d(s) > 0), ok.find((s) => d(s) < 0)].filter(Boolean);
    }

    // 평일 움직임 그림: 사면 오르고, 팔면 내리고, 거래가 없으면 기준가로 돌아감. 위아래 한도 안에서만.
    function tourBand() {
      const W = 300, H = 128, mid = 64, k = 4.8, half = 38, x1 = 46, x2 = 170;
      const Y = (v) => +(mid - v * k).toFixed(1);
      const a = (x) => 5 * Math.pow(0.5, (x - x1) / half);
      const rest = a(x2) - 4;
      const b = (x) => rest * Math.pow(0.5, (x - x2) / half);
      const up = [`M0 ${Y(0)}`, `L${x1} ${Y(0)}`, `L${x1} ${Y(5)}`];
      for (let x = x1 + 4; x <= x2; x += 4) up.push(`L${x} ${Y(a(x))}`);
      const down = [`M${x2} ${Y(a(x2))}`, `L${x2} ${Y(rest)}`];
      for (let x = x2 + 4; x <= W - 44; x += 4) down.push(`L${x} ${Y(b(x))}`);
      const cap = Math.round((CFG.live && CFG.live.cap || 0.1) * 100);
      return `<svg class="tour-band" viewBox="0 0 ${W} ${H}" role="img" aria-label="누가 사면 값이 오르고 팔면 내려요. 거래가 없으면 기준가로 돌아가요. 기준가에서 위아래 ${cap}%까지만 움직여요.">
        <rect class="tb-band" x="0" y="${Y(10)}" width="${W}" height="${(20 * k).toFixed(1)}" rx="12"/>
        <line class="tb-base" x1="0" x2="${W}" y1="${Y(0)}" y2="${Y(0)}"/>
        <text class="tb-lim" x="${W - 10}" y="${Y(10) + 15}" text-anchor="end">+${cap}%</text>
        <text class="tb-lim" x="${W - 10}" y="${Y(0) - 6}" text-anchor="end">기준가</text>
        <text class="tb-lim" x="${W - 10}" y="${Y(-10) - 7}" text-anchor="end">−${cap}%</text>
        <path class="tb-up" d="${up.join(' ')}"/>
        <path class="tb-down" d="${down.join(' ')}"/>
        <text class="tb-ev tb-up-t" x="${x1 + 6}" y="${Y(5) - 7}">누가 사면</text>
        <text class="tb-ev tb-down-t" x="${x2 + 6}" y="${Y(rest) + 17}">누가 팔면</text>
      </svg>`;
    }

    // opts.live: 평일 실시간 값이 켜져 있으면(서버·미리보기) 평일 움직임 장을 넣습니다.
    // opts.review: 이미 시작한 사람이 사용법만 다시 볼 때(닉네임 장 없이, 마지막 버튼은 '다 봤어요').
    function tour(opts = {}) {
      const src = (text) => `<p class="tour-src">${IS_SAMPLE ? '화면 확인용 예시 데이터예요. 실제 GenRank.com 순위가 아니에요.' : text}</p>`;
      const steps = [];
      const t = tourTop();
      const top = t ? (() => {
        const max = Math.max(...t.top.map((s) => M.share(s, LAST)));
        return `<div class="tour-card">
          <p class="tour-cap">${pic(t.c.key)}<span>${esc(t.c.name)}<small>이번 주 AI 점유율</small></span></p>
          <ol class="tour-rank">${t.top.map((s) => {
            const sh = M.share(s, LAST);
            return `<li><span class="tour-main"><span class="tour-name">${esc(s.name)}</span><span class="tour-bar"><i style="width:${Math.max(8, sh / max * 100).toFixed(0)}%"></i></span></span>
              <span class="tour-end"><strong class="num">${won(M.price(s, LAST))}</strong><small class="num">${(sh * 100).toFixed(1)}%</small></span></li>`;
          }).join('')}</ol>
          ${src(`순위·점수 출처 GenRank.com, ${esc(measured(LAST))}. 값은 이 게임의 시세예요.`)}
        </div>`;
      })() : '';
      steps.push(`<h2 id="sheet-title" tabindex="-1">AI 답에 자주 나올수록<br>값이 높아요</h2>
        <p class="tour-sub">GenRank가 매주 AI ${N_AI}곳에 업종마다 같은 질문을 해요. 답에 자주 나온 브랜드일수록 AI 점유율이 크고, 이 게임의 값도 높아요.</p>
        <div class="tour-visual">${top}</div>`);

      const moves = tourMoves();
      steps.push(`<h2 tabindex="-1">월요일마다 새 측정 결과로<br>값이 바뀌어요</h2>
        <p class="tour-sub">일요일에는 AI가 다시 측정해서 쉬어요. 월요일이 되면 점유율이 커진 브랜드는 오르고 줄어든 브랜드는 내려요. 오르는 걸 보고 사면 늦어요. 다음 주를 먼저 읽어야 벌어요.</p>
        <div class="tour-visual">${weekStrip()}
          ${moves.length ? `<ul class="tour-moves">${moves.map((s) => `<li>${pic(s.cat)}<span class="tour-main"><span class="tour-name">${esc(s.name)}</span><small class="num">${s.ranks[LAST - 1]}위 → ${s.ranks[LAST]}위</small></span><span class="tour-chg ${sign(M.change(s, LAST))} num">${esc(pct(M.change(s, LAST), 1))}</span></li>`).join('')}</ul>
          ${src(`${esc(measured(LAST))} 결과로 실제로 바뀐 값이에요.`)}` : ''}</div>`);

      if (opts.live && CFG.live) {
        const lv = CFG.live;
        steps.push(`<h2 tabindex="-1">평일에는 참가자 거래로<br>조금씩 움직여요</h2>
          <p class="tour-sub">누가 사면 오르고 팔면 내려요. ${esc(num(lv.depth / 100 / 10000))}만 원어치면 약 1%예요. 기준가에서 위아래 ${Math.round(lv.cap * 100)}%까지만 움직이고, 거래가 없으면 ${Math.round(lv.halfLifeMin / 60)}시간마다 차이가 절반으로 줄어요.</p>
          <div class="tour-visual">${tourBand()}</div>`);
      }

      if (!opts.review) steps.push(`<h2 tabindex="-1">닉네임을 정해 주세요</h2>
        <p class="tour-sub">가상 돈 1,000만 원을 받아요. 다음 주에 AI가 더 자주 말할 브랜드를 골라 담고, 내 수익률이 AI 지수(상장 종목 평균)보다 높으면 이겨요.</p>
        <form data-form="start" id="start-form" novalidate>
          <div class="field">
            <label for="nick">닉네임</label>
            <input id="nick" name="nick" maxlength="12" autocomplete="nickname" enterkeyhint="go" placeholder="예: 순위탐험대"${opts.nick ? ` value="${esc(opts.nick)}"` : ''} required>
          </div>
          <p class="form-error" id="start-err" role="alert"></p>
        </form>
        <p class="small muted tour-note">${SERVER
          ? '가입 없이 시작해요. 기록은 서버에 저장되고, 닉네임은 주간 순위표에 보여요(내 자산에서 숨길 수 있어요).'
          : '가입 없이 이 기기에 저장돼요.'} 실명이나 연락처는 쓰지 마세요.</p>
        ${SERVER ? '<p class="small tour-note">다른 기기에서 하던 기록이 있나요? <button class="link-btn small" type="button" data-action="pair-in">연결 코드로 이어 하기</button></p>' : ''}`);

      const n = steps.length;
      return `<div class="tour">
        <div class="tour-top">
          <button class="icon-btn sm tour-prev" type="button" data-tour="back" aria-label="이전" hidden>${ICON.back}</button>
          <ol class="tour-dots" aria-hidden="true">${steps.map((_, i) => `<li${i ? '' : ' class="on"'}></li>`).join('')}</ol>
          <button class="icon-btn sm tour-close" type="button" data-action="close-sheet" aria-label="닫기">${ICON.close}</button>
        </div>
        ${steps.map((h, i) => `<section class="tour-step${i === n - 1 && !opts.review ? ' tour-form' : ''}"${i ? ' hidden' : ''}>${h}</section>`).join('')}
        <div class="tour-foot">
          <button class="btn block" type="button" data-tour="next">다음</button>
          <button class="link-btn small tour-skip" type="button" data-tour="skip">${opts.review ? '닫기' : '건너뛰고 닉네임 정하기'}</button>
          ${opts.review ? '' : '<button class="link-btn small tour-skip" type="button" data-tour="first" hidden>시세가 어떻게 움직이는지 먼저 보기</button>'}
        </div>
      </div>`;
    }

    // 만든 사람의 관점: 왜 이렇게 만들었는지 (화면에서 확인할 수 있어야 점수가 됩니다)
    function maker() {
      return `<section class="sec maker">
        <h2 class="sec-title">만든 사람이 정한 규칙</h2>
        <p>순위표를 다시 그리는 대신, AI가 다음 주에 할 첫 번째 답에 내 판단을 걸어 보는 시장을 만들었어요. 그래서 공정함을 가장 먼저 따졌어요.</p>
        <ul class="plain">
          <li>지난주 오른 종목 사기, 1위만 사기처럼 누구나 아는 공식으로는 쉽게 이기지 못하게 시세를 맞췄어요. 증시 연구에서 시험된 공식 42가지로 검사하고, 실제 데이터는 공식마다 결과가 8주 쌓이면 판정해요.</li>
          <li>업종마다 한 주 움직임이 비슷하도록 맞춰서, 어느 업종을 골라도 공평해요.</li>
          <li>돈을 걸지 않아요. ${SERVER ? '순위는 그 주 수익률로만 매기고' : '성적은 AI 지수와 비교한 수익률로만 보고'} 거래 횟수는 보지 않아서, 거래를 많이 하라고 부추기지 않아요.</li>
        </ul>
        ${CFG.repoUrl ? `<p class="small" style="margin:12px 0 0"><a href="${esc(CFG.repoUrl)}/blob/main/docs/%EB%B0%B8%EB%9F%B0%EC%8A%A4_%EA%B2%B0%EA%B3%BC.md" target="_blank" rel="noopener">공식 42가지 검사 결과 보기</a></p>` : ''}
      </section>`;
    }

    function viewMarket(ctx, tab) {
      const hasPos = Object.keys(ctx.pf.pos).length > 0;
      const mp = marketParts(ctx, tab);
      return `${sampleNotice()}
      ${homeSearch()}
      ${cols(`<section class="sec">
        <div class="week-head"><h1 class="week-name">이번 주 장${info('week')}</h1><span class="week-date">${esc(measured(LAST))}</span></div>
        ${weekStrip()}
        ${statusLine()}
      </section>
      ${predictHero(ctx)}
      ${assetCard(ctx, link.me())}
      ${watchSection(ctx)}
      ${vixPanel(ctx)}
      ${predictMore(ctx, 3)}
      ${indexPanel(ctx)}
      ${hasPos ? '' : firstPick(ctx)}
      ${practiceCard(ctx.practice, hasPos)}
      ${mp.live}
      ${mp.movers}`, marketReport(ctx) + mp.themes + mp.cats)}
      ${footer()}
      ${tabbar('market')}`;
    }

    // 시작하고 아직 산 것이 없을 때: 잘 아는 업종 바로 가기 (업종 순서는 데이터의 기본 업종 순서 = 누구나 아는 업종부터)
    function firstPick(ctx) {
      const cats = M.openCategories(LAST).filter((c) => c.kind !== 'theme').slice(0, 3);
      return `<section class="sec" id="first-pick"><h2 class="sec-title">첫 종목을 골라 보세요</h2>
        <p class="sec-sub">잘 아는 업종부터 보세요. 업종마다 AI에게 물은 질문과 AI가 꼽은 브랜드도 볼 수 있어요.</p>
        ${cats.length ? `<div class="chips">${cats.map((c) => {
          const top = M.ranking(c.key, LAST)[0];
          return `<a class="theme-chip" href="${esc(catHref(ctx, c.key))}"><strong>${esc(c.name)}</strong><span>1위 ${esc(top ? top.name : '–')}</span></a>`;
        }).join('')}</div>` : ''}
        <p class="small muted" style="margin:10px 0 0">한 종목에는 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지 담을 수 있어요.</p>
      </section>`;
    }

    // 결과를 기다리는 동안: 지난 몇 주의 실제 결과로 바로 해 보는 연습. st는 app.js가 넘기는 연습 상태({ step, total, done }) 또는 null
    function practiceCard(st, quiet) {
      const n = practiceWeeks();
      if (n < 1) return '';
      const label = st && !st.done ? `연습 이어 하기 (${st.step}/${st.total}주차)` : st && st.done ? '연습 결과 보기' : `지난 ${n}주로 연습하기`;
      return `<section class="sec practice-card">
        <h2 class="sec-title">${quiet ? '결과를 기다리는 동안' : '결과는 월요일에 나와요'}</h2>
        <p class="sec-sub">${esc(weekDate(M.weeks[practiceStart()]))} 주로 돌아가 실제 측정 결과로 한 주씩 넘겨 봐요. 1분이면 내 판단이 맞았는지 알 수 있어요. 연습 기록은 실전 자산과 따로예요.</p>
        <a class="btn block soft" href="${esc(link.practice())}">${esc(label)}</a>
      </section>`;
    }

    function viewNotFound(ctx) {
      const home = link.home();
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
      const up = homeCrumb(ctx);
      const back = up.href;
      const qs = isPractice(ctx) ? [] : questionsOf(key); // 질문 페이지는 최신 주 답변이라 연습 중에는 숨김
      const card = catPredict(ctx, key);
      const twice = !!card && !!catMainQ(key) && (catMarket(key) || {}).q === catMainQ(key); // 바로 아래 예측 칸이 같은 질문이면 위 상자는 뺌
      return `${topbar(c.name, back, [up])}${sampleNotice()}${practiceNote(ctx)}
      ${cols(`<section class="sec">
        <div class="cat-meta"><span>${esc(SECTOR_NAME.get(c.sector) || '')} 분야${M.featured(w).includes(c) ? '<span class="badge">이번 주 테마</span>' : ''}</span>
          ${ch != null ? `<span>상장 종목 평균 ${changeText(ch)}</span>` : ''}</div>
        ${c.question && !twice ? `<p class="ask"><small>AI에게 이렇게 물었어요</small>${esc(c.question)}</p>` : ''}
        ${!open ? '<p class="small" style="margin:12px 0 0;color:var(--warn);font-weight:600">이번 주 GenRank.com 측정에 이 업종이 없어서 쉬어요. 가진 종목은 마지막 값으로 팔 수 있어요.</p>' : ''}
      </section>
      ${card}
      <section class="sec">
        <h2 class="sec-title">상장 종목 ${listed.length}개${info('listed')}</h2>
        <p class="sec-sub">${esc(measured(w))}. 값은 최근 흐름도 반영해서 순위와 값의 순서가 다를 수 있어요.${firstPairs(key, w) ? ` 왼쪽 숫자는 GenRank 순위, 'AI 첫 답'은 이 업종 질문에 AI가 그 브랜드를 첫 번째로 말한 횟수(${firstPairs(key, w)}번 중)예요.` : ''}</p>
        ${listed.length ? `<ul class="list">${listed.map((s) => stockRow(ctx, s, { showRank: true, spark: true })).join('')}</ul>`
          : '<p class="empty">이번 주에는 이 업종의 순위가 없어요. 측정 결과가 들어오면 다시 보여 드려요.</p>'}
        ${held.length ? `<h3 class="sector-name">순위권 밖으로 나간 내 종목</h3><ul class="list">${held.map((s) => stockRow(ctx, s, { showRank: true })).join('')}</ul>` : ''}
        ${genrank.cat(key) ? `<p class="small" style="margin:14px 0 0">${outLink(genrank.cat(key), 'GenRank.com에서 이 업종 전체 순위 보기')}</p>` : ''}
      </section>`, qs.length ? `<section class="sec">
        <h2 class="sec-title">이 업종의 질문 ${qs.length}개</h2>
        <ul class="list">${qs.map((q) => `<li><a class="row" href="${esc(link.question(q.slug))}" style="grid-template-columns:1fr auto">
          <span class="row-main"><span class="row-name q-text">${esc(q.text)}</span><span class="row-sub">${esc(q.week ? weekDate(q.week) + ' 주 답변' : '')}</span></span>
          <span class="chev" aria-hidden="true"></span></a></li>`).join('')}</ul>
        ${srcLine(ctx, 'GenRank.com 근거', [[genrank.cat(key), `${c.name} 순위`]].concat(qs.map((q) => [genrank.question(q.slug), `‘${q.text}’`])))}
      </section>` : '')}
      ${footer()}${tabbar('market', isPractice(ctx))}`;
    }

    /* ---------- 화면: 종목 ---------- */

    // AI 큰손 의견: 같은 업종 브랜드(언급 수를 받은 상위 브랜드) 가운데 AI마다 이 브랜드를 몇 번째로 많이 언급했는지.
    // 답 전체에서 언급한 비율로만 보면 질문마다 맞는 브랜드가 달라서, 업종 1위도 '가끔 언급'처럼 보였습니다.
    const AI_PEERS = new Map(); // 업종 → [종목 id]
    for (const id of Object.keys(DATA.ai || {})) {
      const st = M.stockById.get(id);
      if (!st) continue;
      if (!AI_PEERS.has(st.cat)) AI_PEERS.set(st.cat, []);
      AI_PEERS.get(st.cat).push(id);
    }
    function aiRows(s) {
      const m = DATA.ai[s.id];
      const trials = DATA.aiTrials[s.cat];
      if (!m || !trials) return null;
      const peers = AI_PEERS.get(s.cat) || [];
      return DATA.models.map((mo, i) => {
        const at = (id) => DATA.ai[id][i] || 0;
        const top = Math.max(0, ...peers.map(at));
        const rank = m[i] > 0 ? 1 + peers.filter((id) => at(id) > m[i]).length : null;
        return { name: mo.name, mentions: m[i], trials: trials[i], rank, top };
      });
    }
    function aiPanel(s) {
      const rows = aiRows(s);
      if (!rows) return '';
      const n3 = rows.filter((r) => r.rank != null && r.rank <= 3).length;
      const peers = (AI_PEERS.get(s.cat) || []).length;
      const ranks = rows.map((r) => (r.rank == null ? peers + 1 : r.rank));
      const split = Math.max(...ranks) - Math.min(...ranks) >= 5;
      return `<section class="sec" id="ai-votes">
        <h2 class="sec-title">AI 큰손 ${rows.length}명의 의견${info('aiVotes')}</h2>
        <p class="ai-summary">${rows.length}명 중 ${n3}명이 이 업종에서 3위 안으로 꼽았어요.${split ? ' AI끼리 의견이 크게 갈려요.' : ''}</p>
        ${rows.map((r) => `<div class="ai-row">
          <span class="ai-who"><span class="ai-name">${nbName(r.name)}</span><span class="ai-op${r.rank != null && r.rank <= 3 ? ' yes' : ''}">${r.rank == null ? '안 꼽음' : `${r.rank}위로 꼽음`}</span></span>
          <span class="meter" aria-hidden="true"><i style="width:${r.trials ? Math.min(100, r.mentions / r.trials * 100).toFixed(1) : 0}%"></i></span>
          <span class="ai-pct num" aria-label="${esc(r.name)} 답변 ${esc(num(r.trials))}개 중 ${esc(num(r.mentions))}번 언급">${esc(num(r.mentions))}/${esc(num(r.trials))}</span>
        </div>`).join('')}
        <p class="small muted" style="margin:12px 0 0">최근 4주 동안 이 업종 질문에 AI마다 답한 횟수 가운데 이 브랜드를 언급한 횟수예요. ${esc(measured(LAST))}. ${esc(SRC)}</p>
        ${genrank.cat(s.cat) ? `<p class="small" style="margin:8px 0 0">${outLink(genrank.cat(s.cat), 'GenRank.com에서 이 업종의 AI별 순위 보기')}</p>` : ''}
      </section>`;
    }

    function reportPanel(s, ctx) {
      const r = DATA.reports[s.id];
      if (!r) return '';
      const q = r.slug ? QUESTION_BY_SLUG.get(r.slug) : QUESTIONS.find((x) => x.cat === s.cat && x.text === r.q);
      return `<section class="sec">
        <h2 class="sec-title">AI가 한 말</h2>
        <blockquote class="quote">
          <p>${esc(r.text)}</p>
          <footer>${esc(MODEL_NAME.get(r.model) || r.model)}의 답변 중에서${r.week ? ` (${esc(weekDate(r.week))} 주)` : ''}. 질문: ${q ? `<a href="${esc(link.question(q.slug))}">${esc(r.q)}</a>` : esc(r.q)}</footer>
        </blockquote>
        ${q && PD && PD.bySlug.has(q.slug) && !isPractice(ctx) ? `<p class="rep-act"><a class="btn small soft" href="${esc(link.question(q.slug))}#predict">이 질문 다음 주 AI의 답 맞히기</a></p>` : ''}
        ${q ? srcLine(ctx, 'GenRank.com 근거', [[genrank.question(q.slug), `‘${r.q}’`]]) : ''}
      </section>`;
    }

    function viewStock(ctx, id) {
      const s = M.stockById.get(id);
      if (!s) return viewNotFound(ctx);
      const w = ctx.w;
      const c = M.catByKey.get(s.cat);
      const L = ctx.px && ctx.live ? ctx.live : null; // 평일 실시간 (실전에서만)
      const p = ctx.px ? ctx.px(s) : M.price(s, w);
      const p0 = w > 0 ? M.price(s, w - 1) : null;
      const rank = s.ranks[w];
      const prevRank = w > 0 ? s.ranks[w - 1] : null;
      const share = M.share(s, w);
      const drift = M.expectedDrift(s, w);
      const [fair0, fair1] = [w - 1, w].map((x) => (x < 0 ? null : M.fairShare(s, x)));
      const listed = M.isListed(s, w);
      const pos = ctx.pf ? ctx.pf.pos[s.id] : null;
      const myOrders = ctx.pf && ctx.pf.orders ? ctx.pf.orders.filter((o) => o.id === s.id) : [];

      const rankText = rank == null ? '순위권 밖' : `${rank}위`;
      // 내 주식: 이름·값 줄 목록 (평가금액과 수익을 위에, 나머지는 아래로)
      const posHtml = pos ? (() => {
        const val = pos.qty * p;
        const r = val / pos.cost - 1;
        const avg = pos.cost / pos.qty;
        return `<section class="sec" id="my-stock"><h2 class="sec-title">${isPractice(ctx) ? '연습으로 산 주식' : '내 주식'}</h2>
          <dl class="hold">
            <div><dt>평가금액${info('value')}</dt><dd class="num"${L ? ` data-pv="${esc(s.id)}"` : ''}>${won(val)}</dd></div>
            <div><dt>수익</dt><dd class="${sign(r)} num"${L ? ` data-pr="${esc(s.id)}"` : ''}>${won(val - pos.cost)} (${esc(pct(r, 2))})</dd></div>
            <div><dt>평단가${info('avgCost')}</dt><dd class="num" id="my-avg">${won(avg)}</dd></div>
            <div><dt>지금 1주</dt><dd class="num"${L ? ` data-px="${esc(s.id)}"` : ''}>${won(p)}</dd></div>
            <div><dt>수량${info('qty')}</dt><dd class="num">${esc(qtyFmt(pos.qty))}주</dd></div>
            <div><dt>산 금액</dt><dd class="num">${won(pos.cost)}</dd></div>
          </dl></section>`;
      })() : '';

      // 이번 주에 살 수 없는 종목(측정이 없는 업종, 순위 밖)에서 막다른 길이 되지 않게: 지금 살 수 있는 곳으로
      const notNow = listed ? '' : M.isOpen(s.cat, w) ? `${IS_SAMPLE ? '' : 'GenRank '}${CFG.listTop}위 밖이라 지금은 살 수 없어요.` : '이번 주 GenRank.com 측정에 이 업종이 없어서 지금은 살 수 없어요.';
      const canBuyNow = M.isOpen(s.cat, w)
        ? `<a class="btn" href="${esc(catHref(ctx, s.cat))}">${esc(c.name)}에서 살 수 있는 종목</a>`
        : `<a class="btn" href="${esc(isPractice(ctx) ? link.practice() : link.home() + '#cats')}">살 수 있는 업종 보기</a>`;
      let cta;
      if (ctx.mode === 'guest') {
        cta = `<div class="cta-bar">
          ${notNow ? `<p class="cta-note">${esc(notNow)}</p>${canBuyNow}` : `<div class="cta-info"><p class="cta-head">주문</p><p class="small muted" style="margin:0">가상 돈 1,000만 원을 받고 바로 살 수 있어요. ${SERVER ? '가입 없이 닉네임만 정하면 돼요.' : '가입은 없어요.'}</p></div>
          <a class="btn buy" href="${esc(link.start(link.paths.stock(s)))}" data-action="start" data-then="buy:${esc(s.id)}">가상 돈으로 ${esc(s.name)} 사 보기</a>`}</div>`;
      } else {
        let note = '';
        if (!ctx.canTrade) note = ctx.closedReason;
        else if (!listed) note = notNow;
        const canBuy = ctx.canTrade && listed && p != null;
        const canSell = ctx.canTrade && !!pos && p != null;
        // 휴장(일요일, 결과 대기): 다음 장에 사고팔도록 예약만
        const reserve = !ctx.canTrade && !!ctx.canOrder && p != null;
        if (reserve) note = `${ctx.closedReason} 다음 장에 사고팔도록 예약할 수 있어요.`;
        const room = p != null ? (ctx.room ? ctx.room(s) : E.maxBuy(M, ctx.pf, s.id, w)) : 0;
        const held = E.orders.held(M, ctx.pf);
        // 1주 바로 사기: 버튼에 보이는 금액 = 실제로 낼 금액 (사기 창과 같은 계산)
        const qb = canBuy && ctx.quickBuy ? ctx.quickBuy(s) : null;
        const kindAttr = reserve ? ' data-kind="next"' : '';
        cta = `<div class="cta-bar">
          <div class="cta-info"><p class="cta-head">주문</p>
            <dl class="cta-facts">
              <div><dt>1주</dt><dd class="num"${L ? ` data-px="${esc(s.id)}"` : ''}>${p != null ? won(p) : '–'}</dd></div>
              <div><dt>가진 현금</dt><dd class="num">${won(ctx.pf.cash)}</dd></div>
              ${held.cash > 0 ? `<div><dt>주문에 묶인 현금${info('held')}</dt><dd class="num">${won(held.cash)}</dd></div>` : ''}
              <div><dt>더 살 수 있는 금액</dt><dd class="num">${won(room)}</dd></div>
              ${pos ? `<div><dt>가진 수량</dt><dd class="num">${esc(qtyFmt(pos.qty))}주</dd></div>` : ''}
            </dl>
            <p class="small muted" style="margin:0">한 종목은 총자산의 ${Math.round(CFG.maxWeight * 100)}%까지, 수수료 ${(CFG.feeRate * 100).toFixed(1)}%</p>
          </div>
          ${note ? `<p class="cta-note">${esc(note)}</p>` : ''}
          ${qb && qb.ok ? `<button type="button" class="quick-buy" data-action="quick-buy" data-id="${esc(s.id)}"><span class="qb-label">1주 바로 사기</span><span class="qb-amt num">${won(qb.amount)}</span></button>` : ''}
          ${pos ? `<button class="btn sell" data-action="trade" data-side="sell" data-id="${esc(s.id)}"${kindAttr} ${canSell || reserve ? '' : 'disabled'}>${reserve ? '예약 팔기' : '팔기'}</button>` : ''}
          ${ctx.canTrade && !listed && !pos ? canBuyNow : `<button class="btn buy" data-action="trade" data-side="buy" data-id="${esc(s.id)}"${kindAttr} ${canBuy || reserve ? '' : 'disabled'}>${reserve ? '예약 사기' : '사기'}</button>`}
        </div>`;
      }

      const gBrand = genrank.brand(s);
      const up = homeCrumb(ctx);
      // 차트: 실시간(이번 주 평일 참가자 거래)은 봉, 주간(GenRank 결과마다 값 하나)은 선.
      const tab = L ? (ctx.chartTab || '30') : 'week';
      const tabLive = !!L && tab !== 'week';
      const lcAll = L ? L.candles(s) : null; // 이번 주 전체 (주간 차트의 이번 주 막대)
      const lc = tabLive ? L.candlesAt(s, Number(tab)) : null; // 고른 봉 단위로 최근 몇십 개
      const wc = stockWeekCandles(s, w, lcAll, L ? p : null);
      const periods = L
        ? `<div class="chart-periods" role="group" aria-label="봉 하나의 시간">${CHART_TABS.map(([k, t]) => `<button type="button" data-action="chart-tab" data-tab="${k}" aria-pressed="${tab === k}">${t}</button>`).join('')}</div>`
        : '';
      const body = tabLive
        ? (lc.length >= 2 ? candleSvg(lc, liveCandleOpts(s, ctx.pf)) : '<p class="small muted chart-empty">이번 주 거래가 쌓이면 그려져요.</p>')
        : wc.length >= 2 ? weekSvg(wc, weekOpts(s, ctx.pf)) : '<p class="small muted chart-empty">주간 시세는 2주가 쌓이면 그려져요.</p>';
      // 이 값이 나온 GenRank.com 페이지 (브랜드 페이지가 없으면 업종 순위). 연습은 지금 순위가 미리 보이지 않게 뺌
      const rawUrl = isPractice(ctx) ? '' : gBrand || genrank.cat(s.cat);
      const raw = rawUrl ? `<a class="more-row out" href="${esc(rawUrl)}" target="_blank" rel="noopener">출처: GenRank.com ${esc(measured(LAST))}${ICON.out}</a>` : '';
      const weekly = !tabLive && wc.length >= 2;
      const tableBtn = weekly ? '<button type="button" class="link-btn small" data-action="toggle-table" aria-expanded="false" aria-controls="tbl">표로 보기</button>' : '';
      // 실시간이 있으면 기간 버튼은 늘 보이게 (주간 값이 아직 1주뿐이어도 실시간으로 돌아갈 수 있게)
      const chart = L || wc.length >= 2 ? `<div class="chart-wrap" data-slot="stock-chart">
          ${L ? `<div class="chart-top">${periods}${info(tabLive ? 'candleLive' : 'candle')}</div>` : ''}
          ${body}
          ${raw || tableBtn ? `<div class="chart-foot">${raw}${tableBtn}</div>` : ''}
          ${weekly ? `<div id="tbl" hidden>${candleTable(wc)}</div>` : ''}
        </div>` : '';
      // 측정 날짜는 차트 아래 GenRank.com 줄에. 그 줄이 없으면(연습, 차트가 없는 새 종목) 값 아래에
      const dated = chart && !isPractice(ctx) ? '' : `<p class="small muted" style="margin:4px 0 0">${esc(measured(w))}</p>`;

      const mini = p != null ? `<span class="topbar-price num" aria-hidden="true"${L ? ` data-px="${esc(s.id)}"` : ''}>${won(p)}</span>` : '';
      return `${topbar(s.name, catHref(ctx, s.cat), [up, { href: catHref(ctx, s.cat), label: c.name }], mini)}${sampleNotice()}${practiceNote(ctx)}
      ${cols(`<section class="stock-head">
        <p class="stock-cat"><a href="${esc(catHref(ctx, s.cat))}">${pic(s.cat)}<span>${esc(c.name)}</span></a><span class="badge virtual">가상 주식</span>${M.featured(w).includes(c) ? '<span class="badge">테마</span>' : ''}${watchBtn(ctx, s)}</p>
        <p class="stock-price num" id="big-price"${L ? ` data-px="${esc(s.id)}"` : ''}>${p != null ? won(p) : '–'}</p>
        <p class="stock-chg" id="big-chg">${p0 ? '<span class="stock-when">지난주보다</span> ' : ''}<span${L ? ` data-pdiff="${esc(s.id)}"` : ''}>${diffText(p, p0, 2)}</span>${!L && p0 && p != null ? ` ${limTag(p / p0 - 1)}` : ''}</p>
        ${L ? `<p class="live-line" data-live-line="${esc(s.id)}">${liveLine(L, s)}</p>` : dated}
        <p class="stock-why">${stockWhy(s, w, c.name)}</p>
      </section>
      ${chart}
      ${isPractice(ctx) ? '' : whatIf(s)}
      ${stockDividend(ctx, s)}
      ${stockPredict(ctx, s)}
      ${posHtml}
      ${myOrders.length ? `<section class="sec" id="my-orders"><h2 class="sec-title">걸어 둔 주문${info(myOrders.some((o) => o.kind === 'limit') ? 'limit' : 'next')}</h2>${orderList(ctx, myOrders)}</section>` : ''}
      <section class="sec">
        <h2 class="sec-title">이번 주 순위</h2>
        <dl class="facts">
          <div class="fact"><dt>이번 주</dt><dd class="num">${esc(rankText)}</dd></div>
          <div class="fact"><dt>지난주</dt><dd class="num">${prevRank != null ? esc(prevRank + '위') : rank != null ? '<small style="margin:0">새로 진입</small>' : '–'}</dd></div>
          <div class="fact"><dt>AI 점유율${info('share')}</dt><dd class="num">${share != null ? (share * 100).toFixed(1) + '<small>%</small>' : '–'}</dd></div>
        </dl>
        <p class="small muted" style="margin:10px 0 0">${IS_SAMPLE ? `화면 확인용 예시 순위예요(${esc(measured(w))}). 실제 GenRank.com 순위가 아니에요.` : `순위는 GenRank.com 그대로예요(${esc(measured(w))}). AI 점유율은 GenRank 점수로 이 게임이 계산했어요.`}</p>
        ${gBrand ? `<p class="small" style="margin:8px 0 0">${outLink(gBrand, `GenRank.com에서 ${s.name} 보기`)}</p>` : ''}
        <details class="explain">
          <summary>시세는 이렇게 정해져요</summary>
          <div class="explain-body">
            <p style="margin:0 0 8px">GenRank는 매주 AI ${N_AI}곳에 같은 질문을 하고, 답에 나온 브랜드에 점수를 매겨요. 이 게임은 그 점수가 업종 상위 50개 브랜드 점수 합에서 차지하는 비율(AI 점유율)로 시세를 계산해요.</p>
            <p style="margin:0 0 8px">이번 주 기준가 = 지난주 기준가 × (점유율이 바뀐 배수)<sup>업종 민감도</sup>. 한 주에 위아래 ${Math.round(CFG.weekCap * 100)}%까지만 움직이고, 호가 단위로 반올림해요. 점유율은 (AI 점유율 + ${esc((CFG.shareAdd * 100).toFixed(1))}%p) × 흐름 반영이에요.</p>
            <div class="formula num">
              <div><span>AI 점유율</span><strong>${share != null ? (share * 100).toFixed(2) + '%' : '–'}</strong></div>
              <div><span>최근 흐름 반영</span><strong>${esc(pct(Math.exp(drift) - 1, 1))}</strong></div>
              ${p0 && fair0 && fair1 ? `<div><span>지난주 기준가</span><strong>${won(p0)}</strong></div>
              <div><span>점유율이 바뀐 배수</span><strong>${esc((fair1 / fair0).toFixed(3))}</strong></div>` : ''}
              <div><span>업종 민감도</span><strong>${esc(M.gammaOf(s.cat).toFixed(2))}</strong></div>
              <div><span>이번 주 기준가</span><strong>${M.price(s, w) != null ? won(M.price(s, w)) : '–'}</strong></div>
            </div>
            <p style="margin:8px 0 0">GenRank 순위는 최근 4주를 합쳐 매겨요. 그래서 새 변화는 몇 주에 걸쳐 들어오고, 한 주만 튄 숫자는 4주 뒤 빠져요. 이미 보이는 이 흐름은 시세에 미리 넣었어요. 오르는 걸 보고 사면 늦어요. 아직 아무도 모르는 변화를 먼저 읽어야 벌어요.</p>
            <p style="margin:8px 0 0">업종마다 순위가 바뀌는 정도가 달라서, 한 주 움직임이 비슷해지도록 업종 민감도를 맞췄어요. 어느 업종을 골라도 공평하게요.</p>
            ${L ? `<p style="margin:8px 0 0">평일에는 참가자가 사고팔 때마다 값이 움직여요. ${esc(num((CFG.live.depth || 1e8) / 100))}원어치를 사면 약 1% 올라요. 기준가에서 위아래 ${Math.round((CFG.live.cap || 0.1) * 100)}%까지만 움직이고, 거래가 없으면 ${Math.round((CFG.live.halfLifeMin || 180) / 60)}시간마다 기준가와의 차이가 절반으로 줄어요. 순위는 기준가로만 매겨요.</p>` : ''}
            <p style="margin:8px 0 0">AI 점유율과 게임 시세는 이 게임이 계산한 값이에요. GenRank가 발표한 숫자가 아니에요.</p>
          </div>
        </details>
      </section>
      ${COMMUNITY && !isPractice(ctx) ? `<section class="sec" data-slot="stock-talk" data-id="${esc(s.id)}"></section>` : ''}`, cta + (isPractice(ctx) ? '' : aiPanel(s) + reportPanel(s, ctx)))}
      ${footer()}
      ${tabbar('market', isPractice(ctx))}`;
    }

    // 종목 화면 값 아래 두 문장: 이번 주 AI 답에서 이 브랜드가 업종 몇 위인지, 그리고 무엇이 되면 값이 오르는지.
    // 이번 주 측정이 없는 업종은 둘째 문장만. AI가 첫 번째로 말한 횟수는 아래 배당 칸에
    function stockWhy(s, w, cat) {
      const rule = 'AI가 더 많이 꼽으면 월요일에 값이 올라요.';
      if (!M.isOpen(s.cat, w)) return rule;
      const rank = s.ranks[w];
      return `<span>이번 주 AI가 꼽은 ${esc(cat)} ${rank != null ? `${rank}위예요` : '순위에는 없어요'}.</span> <span>${rule}</span>`;
    }

    // 종목 화면: AI 첫 답 배당. 이번 결과에서 AI가 이 브랜드를 첫 번째로 말한 횟수와 1주당 배당, 최근 8주 횟수,
    // 그리고 다음 주 AI의 답 맞히기 값으로 본 다음 배당(이 브랜드가 보기에 있는 시장의 값을 더함).
    // 연습에서는 그 주까지만 보입니다(지난 기간을 다시 하는 중이라 앞일을 보이지 않음).
    function stockDividend(ctx, s) {
      if (!(CFG.divRate > 0)) return '';
      const qs = QUESTIONS.filter((q) => q.cat === s.cat && q.first && Array.isArray(q.first.m));
      if (!qs.length) return '';
      const w = ctx.w;
      const n = M.firstCount(s, w);
      const per = M.dividend(s, w);
      const p0 = w > 0 ? M.price(s, w - 1) : null;
      const pairs = qs.reduce((a, q) => a + q.first.m.filter((row) => row && row[w] != null).length, 0);
      // 그 주 이 브랜드를 첫 번째로 말한 질문 (근거 링크용, 많이 말한 질문부터)
      const firstQs = qs.map((q) => ({ q, c: q.first.m.reduce((a, row) => { const v = row ? row[w] : null; const arr = v == null || v === -1 ? [] : Array.isArray(v) ? v : [v]; return a + (arr.some((i) => q.first.e[i] && q.first.e[i].id === s.id) ? 1 : 0); }, 0) }))
        .filter((x) => x.c > 0).sort((a, b) => b.c - a.c).map((x) => x.q);
      const hist = [];
      for (let k = Math.max(1, w - 7); k <= w; k++) hist.push({ k, n: M.firstCount(s, k) });
      const top = Math.max(1, ...hist.map((h) => h.n));
      let next = null;
      if (!isPractice(ctx) && PD && w === LAST && pdTarget() != null) {
        let sum = 0;
        let mk = 0;
        for (const q of PD.questions) {
          if (q.cat !== s.cat) continue;
          for (let mi = 0; mi < DATA.models.length; mi++) {
            const m = PD.market(q, mi, PD.NEXT);
            const o = m && m.opts.find((x) => x.k !== PD.OTHER && (x.k === s.id || x.name === s.name));
            if (o) { sum += o.px / 10000; mk++; }
          }
        }
        const px = M.price(s, w);
        if (mk && px) next = { n: sum, per: CFG.divRate * sum * px, mk };
      }
      const mine = ctx.pf ? (ctx.pf.div || []).reduce((a, d) => a + d.items.reduce((b, it) => b + (it[0] === s.id ? it[1] * it[2] : 0), 0), 0) : 0;
      const bars = hist.length >= 2 ? `<ol class="div-hist" aria-label="최근 ${hist.length}주 AI가 첫 번째로 말한 횟수">${hist.map((h) => `<li${h.k === w ? ' class="now"' : ''}><span class="div-n num${h.k === w || h.n === top ? '' : ' visually-hidden'}">${esc(countText(h.n))}</span><span class="div-bar" style="height:${Math.round(3 + 41 * h.n / top)}px" aria-hidden="true"></span><span class="div-wk">${esc(M.weeks[h.k].slice(5).replace(/^0/, '').replace('-0', '/').replace('-', '/'))}</span></li>`).join('')}</ol>` : '';
      return `<section class="sec" aria-labelledby="div-title">
        <div class="week-head"><h2 class="sec-title" id="div-title">AI 첫 답 배당${info('dividend')}</h2><span class="week-date">${esc(weekDate(M.weeks[w]))} 주 결과</span></div>
        <dl class="facts">
          <div class="fact"><dt>AI가 첫 번째로 말한 횟수</dt><dd class="num">${esc(countText(n))}<small>(${pairs}번 중)</small></dd></div>
          <div class="fact"><dt>1주당 배당</dt><dd class="num">${per > 0 ? won(per) : '없음'}${per > 0 && p0 ? `<small>(값의 ${esc(pct(per / p0, 2).replace('+', ''))})</small>` : ''}</dd></div>
          ${mine > 0 ? `<div class="fact"><dt>내가 받은 배당</dt><dd class="num">${won(mine)}</dd></div>` : ''}
        </dl>
        ${bars}
        <p class="small muted" style="margin:10px 0 0">AI ${N_AI}곳에 이 업종 질문 ${qs.length}개를 다시 물어 나온 첫 번째 답 가운데 이 브랜드가 나온 횟수예요. 1번마다 그 전 주 1주 값의 ${(CFG.divRate * 100).toFixed(2)}%를, 결과가 나오기 전 주에 가진 주식에 현금으로 줘요.</p>
        ${next ? `<p class="div-next">다음 배당은 다음 주 AI의 첫 답으로 정해져요. 그 첫 답을 미리 사고파는 곳이 아래 ‘다음 주 AI의 답 맞히기’예요. 지금 값으로 보면 약 <strong class="num">${esc(countText(next.n))}</strong>, 1주당 약 <strong class="num">${won(next.per)}</strong>이에요.</p>` : ''}
        ${srcLine(ctx, 'GenRank.com 근거', [[genrank.brand(s), s.name]].concat(firstQs.length ? firstQs.slice(0, 3).map((q) => [genrank.question(q.slug), `‘${q.text}’`]) : [[genrank.cat(s.cat), `${(M.catByKey.get(s.cat) || {}).name || ''} 순위`]]))}
      </section>`;
    }

    // 종목 화면: 이 브랜드가 보기에 있는 다음 주 시장 (살 수 없는 종목도 예측은 할 수 있게).
    // 질문마다 한 줄, 그 브랜드 값이 높은 AI부터. 질문은 가장 높은 값 순서로 3개까지.
    function stockPredict(ctx, s) {
      if (!PD || isPractice(ctx) || pdTarget() == null) return '';
      const groups = [];
      let n = 0;
      for (const q of PD.questions) {
        if (q.cat !== s.cat) continue;
        const xs = [];
        for (let mi = 0; mi < DATA.models.length; mi++) {
          const mk = PD.market(q, mi, PD.NEXT);
          const o = mk && mk.opts.find((x) => x.k !== PD.OTHER && (x.k === s.id || x.name === s.name));
          if (o) xs.push({ mi, px: o.px });
        }
        if (xs.length) { xs.sort((a, b) => b.px - a.px); groups.push({ q, xs }); n += xs.length; }
      }
      if (!groups.length) return '';
      groups.sort((a, b) => b.xs[0].px - a.xs[0].px);
      const shown = groups.slice(0, 3);
      return `<section class="sec" aria-labelledby="sp-title">
        <div class="week-head"><h2 class="sec-title" id="sp-title">다음 주 AI의 답 맞히기${info('predict')}</h2>${pdWeekTag()}</div>
        <p class="sec-sub">이 브랜드가 보기에 있는 시장 ${n}개예요. 그 AI가 다음 주 이 브랜드를 첫 번째로 말하면 1만 원(가상 돈)을 받고, 이 브랜드 주식은 그만큼 배당을 받아요.</p>
        <ul class="list">${shown.map(({ q, xs }) => `<li><a class="row pd-more-row" href="${esc(link.question(q.slug))}#predict"><span class="row-main"><span class="row-name q-text">‘${esc(q.text)}’</span><span class="row-sub">${nbName(xs.slice(0, 3).map((x) => `${aiName(x.mi)} ${won(x.px)}`).join(', '))}${xs.length > 3 ? ` 외 ${xs.length - 3}곳` : ''}</span></span><span class="chev" aria-hidden="true"></span></a></li>`).join('')}</ul>
        ${groups.length > shown.length ? `<p class="small muted" style="margin:10px 0 0">이 업종의 다른 질문 ${groups.length - shown.length}개에도 보기로 있어요.</p>` : ''}
        ${srcLine(ctx, 'GenRank.com 근거', shown.map(({ q }) => [genrank.question(q.slug), `‘${q.text}’`]))}
      </section>`;
    }

    // 만약에: 위 차트의 첫 점(처음 값이 생긴 주)에 100만 원어치 샀다면 지금 얼마인지. 차트와 같은 기간이라 오르내림이 어긋나 보이지 않고,
    // 지금 값을 크게 적고, 값이 움직인 몫과 받은 배당은 그 아래 한 문장으로 풀어 적습니다(100만 원에 둘을 더하면 지금 값). 게임 시세로 계산.
    function whatIf(s) {
      let w0 = 0;
      while (w0 < LAST && M.price(s, w0) == null) w0++;
      const p0 = M.price(s, w0);
      const p1 = M.price(s, LAST);
      if (!p0 || !p1 || w0 >= LAST) return '';
      // 그동안 받은 AI 첫 답 배당까지 (현금으로 모아 둔 셈)
      let got = 0;
      for (let k = w0 + 1; k <= LAST; k++) got += M.dividend(s, k);
      const own = Math.round(1000000 * (p1 / p0 - 1)), div = Math.round(1000000 * got / p0);
      const r = (own + div) / 1000000;
      const amt = (x) => `<strong class="num">${won(Math.abs(x))}</strong>`;
      const say = own < 0 ? `값이 내려 ${amt(own)}을 ${div > 0 ? '잃고' : '잃었어요.'}` : own > 0 ? `값이 올라 ${amt(own)}${div > 0 ? '' : '을 벌었어요.'}` : div > 0 ? '값은 그대로' : '값은 그대로예요.';
      return `<section class="sec what-if">
        <h2 class="sec-title">${esc(weekDate(M.weeks[w0]))}에 100만 원어치 샀다면</h2>
        <p class="wi-now num"><span class="visually-hidden">지금 </span>${won(1000000 + own + div)} <span class="${sign(r)}">${esc(pct(r, 1))}</span></p>
        <p class="wi-say"><span>${say}${div > 0 ? `, 배당으로 ${amt(div)}을 벌었어요.` : ''}</span>${div > 0 ? ' <span>배당은 AI가 첫 번째로 말할 때마다 받는 돈이에요.</span>' : ''}</p>
        <div class="more-rows"><a class="more-row" href="${esc(link.practice())}">지난 ${practiceWeeks()}주로 1분 연습하기</a></div>
      </section>`;
    }

    /* ---------- 화면: 질문 ---------- */

    // 여러 AI가 함께 꼽은 브랜드: [이름, 꼽은 AI 수]. 같은 브랜드를 괄호 속 다른 이름으로 적은 답(예: BBQ, BBQ (제너시스BBQ))은 하나로 셉니다.
    const baseKey = (name) => foldQuery(String(name).replace(/\s*\([^)]*\)\s*/g, ' '));
    function agreeList(q) {
      const named = new Map(); // 키 → { name, ais: Set }
      for (const a of q.answers || []) {
        for (const b of a.brands || []) {
          const st = b.id ? M.stockById.get(b.id) : null;
          const k = baseKey(st ? st.name : b.name) || b.name;
          if (!named.has(k)) named.set(k, { name: st ? st.name : b.name, id: st ? st.id : null, ais: new Set() });
          const e = named.get(k);
          if (st && !e.id) { e.name = st.name; e.id = st.id; } // 종목과 이어지는 이름을 보여 줌
          e.ais.add(a.model);
        }
      }
      return [...named.values()].map((e) => ({ name: e.name, id: e.id, n: e.ais.size })).sort((a, b) => b.n - a.n);
    }
    // 첫 번째로 꼽은 브랜드 (같은 브랜드는 한 번만)
    function firstNames(q) {
      const seen = new Set();
      const out = [];
      for (const a of q.answers || []) {
        const b = (a.brands || [])[0];
        if (!b) continue;
        const st = b.id ? M.stockById.get(b.id) : null;
        const k = baseKey(st ? st.name : b.name) || b.name;
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(st ? st.name : b.name);
      }
      return out;
    }

    // 한 질문에 AI마다 어떤 브랜드를 몇 번째로 꼽았는지 (그 주 답변)
    function viewQuestion(slug) {
      const q = QUESTION_BY_SLUG.get(slug);
      if (!q) return viewNotFound(null);
      const c = M.catByKey.get(q.cat);
      const answers = q.answers || [];
      const stockByName = new Map((M.stocksByCat.get(q.cat) || []).map((s) => [s.name, s]));
      const brandLink = (b) => {
        const s = (b.id && M.stockById.get(b.id)) || stockByName.get(b.name);
        return s ? `<a href="${esc(link.stock(s))}">${esc(b.name)}</a>` : esc(b.name);
      };
      const gq = genrank.question(q.slug);
      // 데이터 칸마다 그 데이터가 나온 GenRank.com 질문 페이지로
      const gSrc = gq ? `<a class="out" href="${esc(gq)}" target="_blank" rel="noopener">GenRank.com</a>` : esc(SRC);
      const sourcesSec = (q.sources || []).length ? `<section class="sec">
        <h2 class="sec-title">AI가 참고한 출처${info('sources')}</h2>
        <ul class="plain">${q.sources.map((x) => `<li>${esc(x.domain)} <span class="muted">답 ${x.n}개에 인용</span></li>`).join('')}</ul>
        <p class="small muted" style="margin:12px 0 0">출처: ${gSrc}</p>
      </section>` : '';
      const linksSec = `<section class="sec">
        ${c ? `<a class="btn block soft" href="${esc(link.cat(q.cat))}">${esc(c.name)} 종목 보러 가기</a>` : ''}
        ${gq ? `<p class="small" style="margin:12px 0 0">${outLink(gq, 'GenRank.com에서 이 질문의 답변 보기')}</p>` : ''}
      </section>`;
      return `${topbar('AI에게 물은 질문', c ? link.cat(q.cat) : link.home(), [{ href: link.home(), label: '시장' }].concat(c ? [{ href: link.cat(q.cat), label: c.name }] : []), '', { plain: true })}${sampleNotice()}
      ${cols(`<section class="sec">
        <h1 class="ask"><small>${c ? esc(c.name) + ' 업종 질문' : '질문'}</small>${esc(q.text)}</h1>
        <p class="small muted" style="margin:10px 0 0">${q.week ? esc(weekDate(q.week)) + ' 주 답변' : esc(measured(LAST))}. AI ${answers.length}곳이 답했어요.</p>
      </section>
      ${questionPredict(q, gSrc)}
      ${answers.length ? `<section class="sec">
        <h2 class="sec-title">${q.week ? esc(weekDate(q.week)) + ' 주 ' : ''}AI마다 한 답</h2>
        <div class="answers">${answers.map((a) => `<div class="answer">
          <h3 class="answer-who">${esc(MODEL_NAME.get(a.model) || a.model)}</h3>
          ${(a.brands || []).length ? `<ol class="answer-list">${a.brands.slice(0, 5).map((b) => `<li>${brandLink(b)}</li>`).join('')}</ol>` : '<p class="small muted" style="margin:0">이 답변에는 브랜드가 없었어요.</p>'}
        </div>`).join('')}</div>
        <p class="small muted" style="margin:12px 0 0">답변에 나온 순서예요. 맨 앞이 그 주 AI의 첫 번째 답이고, 예측은 다음 주의 이 자리를 맞혀요. 출처: ${gSrc}</p>
      </section>` : '<section class="sec"><p class="empty">이 질문의 답변이 아직 없어요. 다음 측정 결과가 들어오면 보여 드려요.</p></section>'}`, sourcesSec + linksSec)}
      ${footer()}${tabbar('market')}`;
    }

    /* ---------- 페이지 제목과 설명 (정적 페이지, 공유 미리보기) ---------- */

    function meta(kind, id) {
      const site = 'AI 브랜드 증시';
      const wk = measured(LAST);
      if (kind === 'spread') {
        const st = spreadStats();
        if (!st) return { title: `AI끼리 따라가는 답 | ${site}`, description: `다른 AI가 지난주 먼저 말한 브랜드를 다음 주 따라 말한 비율. ${SRC}` };
        const all = st.top.k === N_AI - 1 ? ' 모두' : '';
        const n = spreadAll().length;
        return {
          title: `AI는 다른 AI를 따라간다: ${st.top.k}곳이${all} 먼저 말한 브랜드, 다음 주 ${spPct(st.top)}% | ${site}`,
          description: `지난주 다른 AI ${st.top.k}곳이${all} 첫 번째로 말한 브랜드는 아직 말하지 않은 AI도 다음 주 ${spPct(st.top)}%가 첫 번째로 말했어요(아무도 안 말하면 ${spPct(st.zero)}%, ${num(st.sp.n)}건).${n ? ` 이번 주 따라갈 답 ${num(n)}개를 바로 사요.` : ''} ${wk}, ${SRC}`,
        };
      }
      if (kind === 'vix') {
        const d = vixData();
        if (!d) return { title: `AI 변덕 지수 | ${site}`, description: `같은 질문을 같은 AI에게 다시 물었을 때 첫 번째 답이 바뀐 정도를 매주 매긴 지수. ${SRC}` };
        const top = PD.vixByAi(LAST).sort((x, y) => y.v - x.v || x.mi - y.mi)[0];
        return {
          title: `AI 변덕 지수 ${vixFmt(d.now.v)}, 이번 주 AI가 첫 번째 답을 바꾼 정도 | ${site}`,
          description: `같은 질문을 같은 AI에게 다시 물은 ${num(d.now.n)}쌍 가운데 ${num(d.now.ch)}쌍의 첫 번째 답이 지난주와 달라졌어요(지난주 ${vixFmt(d.prev.v)}). 가장 자주 바꾼 AI는 ${aiName(top.mi)} ${vixFmt(top.v)}. 업종별 지수와 다음 주 지수 선물. ${wk}, ${SRC}`,
        };
      }
      if (kind === 'cat') {
        const c = M.catByKey.get(id);
        const top = M.ranking(id, LAST).filter((s) => s.ranks[LAST] <= CFG.listTop);
        const names = top.slice(0, 3).map((s) => s.name).join(', ');
        const mk = catMarket(id);
        if (mk) {
          const o = mk.opts.filter((x) => x.k !== PD.OTHER).slice(0, 2).map((x) => `${x.name} ${won(x.px)}`).join(', ');
          return {
            title: `${c.name}, 다음 주 AI의 첫 번째 답 맞히기 | ${site}`,
            description: `‘${mk.q.text}’ 다음 주 ${aiName(mk.mi)}의 첫 번째 답은? ${o}. 맞으면 1만 원(가상 돈). ${c.name} 브랜드 ${top.length}개의 시세도 있어요. ${wk}, ${SRC}`,
          };
        }
        return {
          title: `${c.name} 브랜드 시세 | ${site}`,
          description: `${c.name} 업종에서 AI 답에 자주 나온 브랜드 ${top.length}개의 시세. ${names ? `지금 1~3위 ${names}.` : ''} ${wk}, ${SRC}`,
        };
      }
      if (kind === 'stock') {
        const s = M.stockById.get(id);
        const c = M.catByKey.get(s.cat);
        const p = M.price(s, LAST);
        const ch = M.change(s, LAST);
        const rank = s.ranks[LAST];
        // 이번 결과에서 AI가 이 브랜드를 첫 번째로 말한 횟수와 1주당 배당 (있을 때만)
        const fc = CFG.divRate > 0 ? M.firstCount(s, LAST) : 0;
        const dv = fc > 0 ? M.dividend(s, LAST) : 0;
        return {
          title: `${s.name} 시세 ${p != null ? won(p) : ''}${fc > 0 ? `, AI 첫 답 ${timesText(fc)}` : ''} | ${c.name} | ${site}`,
          description: `${s.name}, ${c.name} 업종 ${IS_SAMPLE ? '예시 순위' : 'GenRank'} ${rank != null ? rank + '위' : '순위권 밖'}. ${fc > 0 ? `이번 결과 AI가 첫 번째로 말한 횟수 ${countText(fc)}${dv > 0 ? `(1주당 배당 ${won(dv)})` : ''}, ` : ''}게임 시세 ${p != null ? won(p) : '–'}${ch != null ? `, 지난주보다 ${pct(ch, 1)}` : ''}. 다음 주 AI의 첫 번째 답을 맞히고 사고팔아요. ${wk}, ${SRC}`,
        };
      }
      if (kind === 'question') {
        const q = QUESTION_BY_SLUG.get(id);
        const c = M.catByKey.get(q.cat);
        const first = firstNames(q);
        return {
          title: `"${q.text}" AI ${N_AI}곳의 답 | ${site}`,
          description: `${c ? c.name + ' 업종 질문. ' : ''}AI ${(q.answers || []).length}곳이 이 질문에 꼽은 브랜드와 순서${first.length ? `(첫 번째로 꼽은 브랜드: ${first.slice(0, 3).join(', ')})` : ''}.${PD && PD.bySlug.has(q.slug) ? ' 다음 주 AI마다 첫 번째로 말할 브랜드를 맞혀 보세요.' : ''} ${q.week ? weekDate(q.week) + ' 주 답변' : wk}, ${SRC}`,
        };
      }
      const ch = PD && LAST >= 1 ? PD.churn(LAST) : null;
      return {
        title: `${site}: 다음 주 AI의 답을 미리 사는 증시`,
        description: PD
          ? `GenRank.com이 매주 AI ${N_AI}곳에 다시 묻는 질문에서, 다음 주 AI가 첫 번째로 말할 브랜드를 미리 사는 증시.${ch && ch.n ? ` 같은 질문에 AI의 첫 번째 답은 매주 ${Math.round(ch.share * 100)}%가 바뀌어요.` : ''} 브랜드 주식도 가상 돈 1,000만 원으로 사고팔아요. ${wk}, ${SRC}`
          : `브랜드가 종목으로 상장되고 AI ${N_AI}곳의 답이 시세를 움직이는 가상 증시. 가상 돈 1,000만 원으로 사고팔고 월요일 아침에 결과를 확인해요. 이번 주 시황, AI 큰손 의견, 지난 ${practiceWeeks()}주 연습. ${wk}, ${SRC}`,
      };
    }

    return {
      // 값
      LAST, IS_SAMPLE, N_AI, MODEL_NAME, ICON, link, genrank, slugOf, QUESTIONS,
      // 글자
      esc, won, num, sign, pct, pp, arrow, qtyFmt, weekDate, md, measured, sideAsset, indexPanel, indexSeries, idxFmt,
      // 상태
      countText, PD_GO, PD_AGAIN, PD_UNDO, PD_SWAP, SERVER, isStale, isClosed, tradeStopped, nextResultText, CLOSED_REASON, STALE_REASON, guestCtx, pfValue, weekIndex, indexReturn, orderList, orderText, nextOpenText, endText,
      practiceStart, practiceWeeks, isPractice, agreeList, aiRows, reportFacts, marketReport, spreadList, spreadPanel, spreadShare, spreadStats, viewSpread, heroMarket, leaderPicks, josa,
      // 다음 주 AI의 답 맞히기
      PD, aiName, catMarket, pdTarget, pdWeek, pdMonday, pdClosed, pdLead, pdLeft, pdWho, askCard, PD_SAY, pdOpts, pdPast, pdPastSay, churnLine, pdTrend, predictHero, questionPredict, predictMine, vixMine, vixPanel, vixData, viewVix, firstPairs, countText,
      // 조각
      topbar, tabbar, sampleNotice, footer, changeText, diffText, stockRow, chartGeom, chartSvg, chartTable, priceSeries, weekGeom, weekSvg, candleGeom, candleSvg, weekCandles, stockWeekCandles, weekOpts, liveCandleOpts, CHART_TABS, searchAll, searchResults, idRows, candleTable,
      assetCard, moversList, marketSections, marketParts, cols, catHref, stockHref, pic, livePill, liveLine, liveMovers, liveMoversList, COMMUNITY,
      // 화면
      viewHomeGuest, viewMarket, viewCategory, viewStock, viewQuestion, viewNotFound, meta, tour, genrank, srcLine, duelText,
      // 용어 설명 ⓘ
      info, termText,
    };
  }

  return { create };
});
