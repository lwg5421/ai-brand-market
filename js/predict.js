/*
 * 다음 주 AI 답 예측: 질문 하나, AI 하나가 다음 주에 '첫 번째로' 말할 브랜드를 미리 사는 시장.
 *
 * GenRank.com은 매주 같은 질문을 AI 6곳에 다시 묻습니다. 그래서 '다음 주 이 AI는 누구를 먼저 말할까'에는
 * 한 주 뒤 실제 정답이 생깁니다. 이 파일은 그 시장의 값과 정산을 계산합니다(화면은 views.js, 누르기는 app.js).
 *
 * - 데이터: data/market.js의 questions[].first = { e: [{ id?, name }], m: [AI마다 [주마다 첫 번째 답]] }
 *   (tools/fetch_genrank.mjs가 GET /questions/{slug}/history 로 만듭니다. 첫 번째 답은 e의 번호,
 *    함께 1번째면 번호 배열, 상위 10개 밖의 브랜드를 먼저 말했으면 -1, 그 주에 재지 않았으면 null.)
 * - 값(게임 가격): 그 AI가 최근 몇 주에 첫 번째로 말한 답일수록, 최근일수록 무겁게 센 확률 × 1만 원.
 *   다른 AI들이 지난주 첫 번째로 말한 답과, 아직 아무도 하지 않은 답이 나올 몫(FRESH)을 조금 섞어 모든 선택지의 값을 더하면 1만 원입니다.
 *   GenRank.com의 숫자가 아니라 이 게임이 정한 값입니다.
 * - 정산: 그 주 그 AI가 첫 번째로 말한 브랜드를 고른 사람은 1만 원, 아니면 0원. 함께 1번째면 나눠 받고,
 *   보기에 없는 브랜드를 먼저 말했으면 '다른 답'이 맞아요. 그 주에 그 AI를 재지 않았으면 산 값을 돌려줍니다.
 * - 살 돈: 매주 가상 돈 5만 원(WEEK)을 새로 드리고, 그 주 답과 지수 선물은 모두 이 안에서 삽니다. 취소하면 그 돈이 돌아오고, 안 쓴 돈은 다음 주로 넘어가지 않습니다.
 * - 기록: 이 기기(localStorage 'abm.predict')에만, 1,000만 원 실전 자산과 따로 셉니다.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Predict = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const KEY = 'abm.predict';
  const PAY = 10000;    // 맞으면 받는 돈
  const WEEK = 50000;   // 매주 새로 드리는, 답을 살 가상 돈
  const STEP = 100;     // 값의 단위
  const LOOK = 8;       // 값을 정할 때 보는 지난 주 수 (그 AI를 잰 주만)
  const DECAY = 0.7;    // 한 주 전 답의 무게 (지난주 1, 2주 전 0.7, 3주 전 0.49 …)
  const PRIOR = 1;      // 다른 AI들의 지난주 첫 번째 답을 섞는 양 (지난주 한 번만큼)
  // 처음 나오는 답의 몫. 지난 답만 세면 '다른 답'이 늘 싸서, 시장 6,952개에서 '다른 답'만 사도 7주 모두 이득(+22%)이었습니다.
  // 앞 3주(11/15~11/29 주)로 0.3을 정하고, 보지 않은 뒤 4주로 확인: '다른 답'만 살 때 +21.7% → -1.9% (tools/play100.mjs)
  const FRESH = 0.3;
  const MIN_OBS = 3;    // 그 AI를 잰 주가 이보다 적으면 시장을 열지 않습니다
  const MIN_P = 0.03;   // 이보다 작은 확률의 브랜드는 '다른 답'에 넣습니다
  const MAX_OPTS = 3;   // 이름을 걸고 보여 주는 브랜드 수 (그 밖은 '다른 답')
  const OTHER = 'x';
  // 미리 세어 둔 통계(값이 맞는지, 답이 이어지는 정도)가 어떤 값 규칙으로 센 것인지
  const STATS_KEY = `v2/${LOOK}/${DECAY}/${PRIOR}/${FRESH}/${MIN_OBS}/${MIN_P}/${MAX_OPTS}/${STEP}`;

  function create(env) {
    const { DATA, M } = env;
    const models = DATA.models || [];
    const QS = (DATA.questions || []).filter((q) => q.first && Array.isArray(q.first.m));
    const BY_SLUG = new Map(QS.map((q) => [q.slug, q]));
    const LAST = M.last;
    const NEXT = LAST + 1; // 다음 주(아직 측정 전)
    // 사이트를 만들 때 같은 코드로 미리 센 것 (아래 pre(), data/pre.js). 값 규칙이 다르면 쓰지 않습니다.
    const PREP = env.pre && env.pre.key === STATS_KEY && env.pre.next === NEXT ? env.pre : null;

    // 브랜드를 주가 바뀌어도 같게 가리키는 열쇠: 종목이면 종목 id, 아니면 이름
    const keyOf = (q, i) => { const e = q.first.e[i]; return e ? (e.id || 'n:' + e.name) : OTHER; };
    const nameOf = (q, k) => {
      if (k === OTHER) return '다른 답';
      const e = q.first.e.find((x) => (x.id || 'n:' + x.name) === k);
      return e ? e.name : k.replace(/^n:/, '');
    };
    // 그 주 그 AI의 첫 번째 답: 열쇠 배열([OTHER]이면 상위 10개 밖), 재지 않았으면 null
    function firstAt(q, mi, w) {
      const row = q.first.m[mi];
      if (!row || w < 0 || w >= row.length) return null;
      const v = row[w];
      if (v == null) return null;
      if (v === -1) return [OTHER];
      return (Array.isArray(v) ? v : [v]).map((i) => keyOf(q, i));
    }
    // 목표 주 T 전에 그 AI를 잰 주들 (최근 것부터, 최대 LOOK개)
    function observed(q, mi, T) {
      const out = [];
      const row = q.first.m[mi] || [];
      for (let w = Math.min(T, row.length) - 1; w >= 0 && out.length < LOOK; w--) {
        const f = firstAt(q, mi, w);
        if (f) out.push({ w, f });
      }
      return out;
    }

    // 목표 주 T의 시장. T보다 앞선 주의 답만 씁니다(연습에서 정답을 미리 보지 않게).
    // → { q, mi, model, T, opts: [{ k, name, id, p, px }], obs } 또는 null
    // 다음 주 시장은 여러 칸이 함께 쓰므로 한 번 만든 것을 다시 씁니다.
    const NEXT_MK = new Map();
    function market(q, mi, T) {
      if (T !== NEXT || !q) return makeMarket(q, mi, T);
      let row = NEXT_MK.get(q);
      if (!row) NEXT_MK.set(q, (row = []));
      if (row[mi] === undefined) row[mi] = makeMarket(q, mi, T);
      return row[mi];
    }
    function makeMarket(q, mi, T) {
      if (!q || !q.first || !models[mi]) return null;
      const obs = observed(q, mi, T);
      if (obs.length < MIN_OBS) return null;
      const mass = new Map();
      let wsum = 0;
      obs.forEach((o, age) => {
        const wt = DECAY ** age;
        wsum += wt;
        for (const k of o.f) mass.set(k, (mass.get(k) || 0) + wt / o.f.length);
      });
      // 다른 AI들의 바로 앞 주 첫 번째 답 (AI마다 같은 몫)
      const prior = new Map();
      let others = 0;
      for (let j = 0; j < models.length; j++) {
        if (j === mi) continue;
        const f = firstAt(q, j, T - 1);
        if (!f) continue;
        others++;
        for (const k of f) prior.set(k, (prior.get(k) || 0) + 1 / f.length);
      }
      if (!others) { prior.set(OTHER, 1); others = 1; }
      for (const [k, v] of prior) mass.set(k, (mass.get(k) || 0) + PRIOR * v / others);
      mass.set(OTHER, (mass.get(OTHER) || 0) + FRESH);
      const total = wsum + PRIOR + FRESH;
      const order = (k) => { const i = q.first.e.findIndex((x) => (x.id || 'n:' + x.name) === k); return i < 0 ? 1e9 : i; };
      const named = [...mass].filter(([k, v]) => k !== OTHER && v / total >= MIN_P)
        .sort((a, b) => b[1] - a[1] || order(a[0]) - order(b[0]))
        .slice(0, MAX_OPTS);
      if (!named.length) return null;
      const opts = named.map(([k, v]) => ({ k, name: nameOf(q, k), id: k.startsWith('n:') ? null : k, p: v / total }));
      const pOther = Math.max(0, 1 - opts.reduce((a, o) => a + o.p, 0));
      // '다른 답'에 든 브랜드 가운데 지난주 그 AI가 실제로 먼저 말한 것 (화면에 '다른 답(송가인 등)'으로)
      const on = T === NEXT ? outName(q, mi, LAST) : null;
      opts.push({ k: OTHER, name: '다른 답', id: null, p: pOther, ...(on ? { incl: on } : {}) });
      // 값: 100원 단위, 100원~9,900원. 가장 비싼 보기로 맞춰 모두 더하면 1만 원이 되게.
      for (const o of opts) o.px = Math.min(PAY - STEP, Math.max(STEP, Math.round(o.p * PAY / STEP) * STEP));
      const top = opts.reduce((a, o) => (o.p > a.p ? o : a), opts[0]);
      const rest = opts.reduce((a, o) => a + (o === top ? 0 : o.px), 0);
      top.px = Math.min(PAY - STEP, Math.max(STEP, PAY - rest));
      return { q, mi, model: models[mi], T, opts, obs };
    }

    // 정산: 목표 주 T의 실제 첫 번째 답으로 보기마다 받는 돈. 그 주에 재지 않았으면 null(산 값을 돌려줌).
    // optKeys: 살 때 이름을 걸고 보여 준 브랜드 열쇠들 (그 밖의 브랜드가 첫 번째면 '다른 답'이 맞음)
    function settle(q, mi, T, optKeys) {
      const f = q && firstAt(q, mi, T);
      if (!f) return null;
      const set = new Set(optKeys);
      const winners = [...new Set(f.map((k) => (set.has(k) ? k : OTHER)))];
      const pay = {};
      for (const k of winners) pay[k] = PAY / winners.length;
      return { winners, pay, first: f.map((k) => nameOf(q, k)) };
    }

    // 이름 견주기용: 괄호 안과 띄어쓰기를 빼고 소문자로 ('현대 아반떼 (CN7)' → '현대아반떼')
    const bare = (s) => s.replace(/\([^)]*\)/g, '').replace(/\s+/g, '').toLowerCase();
    // 지난 주들의 첫 번째 답 (최근 n주, 오래된 것부터): [{ w, names: [..] | null }]
    // 상위 10개 밖 브랜드를 먼저 말한 주('다른 답')는 기록에 이름이 없습니다. 마지막 주는 답변 원문으로 이름을 알 수 있어 보여 줍니다(값과 정산은 '다른 답' 그대로).
    function outName(q, mi, w) {
      if (w !== LAST || !models[mi]) return null;
      const f = firstAt(q, mi, w);
      if (!f || f.length !== 1 || f[0] !== OTHER) return null;
      const a = (q.answers || []).find((x) => x.model === models[mi].id);
      const b = a && a.brands && a.brands[0];
      if (!b || b.rank !== 1) return null;
      // 상위 10개 브랜드와 이름이 겹치면('현대 아반떼 (CN7)'과 '현대 아반떼') 보기와 헷갈리므로 이름을 붙이지 않음 ('다른 답' 그대로)
      const n = bare(b.name);
      if (!n || q.first.e.some((e) => { const m = bare(e.name || ''); return m && (m.includes(n) || n.includes(m)); })) return null;
      return b.name;
    }
    function strip(q, mi, T, n = 6) {
      const out = [];
      for (let w = Math.max(0, T - n); w < T; w++) {
        const f = firstAt(q, mi, w);
        const on = outName(q, mi, w);
        out.push({ w, keys: f, names: f ? (on ? [on] : f.map((k) => nameOf(q, k))) : null, out: !!on });
      }
      return out;
    }

    // 그 주(T) 그 AI가 실제로 한 답의 문장 (가장 최근 측정 주만 있음): { name, say } 또는 null
    function said(q, mi, T) {
      if (T !== LAST || !models[mi]) return null;
      const a = (q.answers || []).find((x) => x.model === models[mi].id);
      if (!a || !(a.brands || []).length) return null;
      return { name: a.brands[0].name, say: a.say || null };
    }

    // 지난 주들(최근 것부터) 사이에 첫 번째 답이 바뀐 횟수
    const flips = (obs) => obs.slice(1).reduce((a, o, i) => a + (o.f.some((k) => obs[i].f.includes(k)) ? 0 : 1), 0);
    // 이름이 겹치는 보기(예: '현대 그랜저'와 '현대 그랜저 하이브리드', '토스'와 '토스뱅크')는 헷갈려서 첫 화면에 쓰지 않습니다.
    const overlap = (names) => names.some((a, i) => names.some((b, j) => i !== j && bare(a).includes(bare(b))));

    // 보여 줄 만한 시장: 최근 6주에 첫 번째 답이 바뀐 적이 있고(정해진 답이 아님) 가장 비싼 보기가 3,000~8,000원,
    // 보기 이름이 짧고 겹치지 않으며 종목으로 이어지는 것. 업종마다 하나씩,
    // 값이 고르게 나뉘고(불확실) 답을 자주 바꾼 순서로. 기본 업종(누구나 아는 업종)을 조금 앞에 둡니다.
    // opt.cat: 그 업종 질문만, opt.loose: 답이 바뀐 적 없거나 값이 한쪽으로 쏠린 시장도 (업종 화면에서 맞는 시장이 없을 때)
    const FEAT = new Map();
    function featured(T, n = 5, opt = {}) {
      const ck = `${T}|${opt.cat || ''}|${opt.loose ? 1 : 0}|${opt.q || ''}`;
      if (!FEAT.has(ck)) {
        FEAT.set(ck, PREP && ck === `${NEXT}||0|`
          ? PREP.feat.map(([i, mi]) => ({ q: QS[i], get mk() { return market(QS[i], mi, NEXT); } }))
          : featuredCands(T, opt));
      }
      const out = [];
      const cats = new Set();
      for (const c of FEAT.get(ck)) {
        const cat = (c.q || c.mk.q).cat;
        if (cats.has(cat)) continue;
        cats.add(cat);
        out.push(c.mk);
        if (out.length >= n) break;
      }
      return out;
    }
    function featuredCands(T, opt) {
      const cands = [];
      QS.forEach((q, qi) => {
        if ((opt.cat && q.cat !== opt.cat) || (opt.q && q.slug !== opt.q)) return;
        const cat = M.catByKey.get(q.cat);
        for (let mi = 0; mi < models.length; mi++) {
          const mk = market(q, mi, T);
          if (!mk) continue;
          const named = mk.opts.filter((o) => o.k !== OTHER);
          const max = Math.max(...mk.opts.map((o) => o.px));
          const recent = mk.obs.slice(0, 6);
          const fl = flips(recent);
          if (named.length < (opt.loose ? 1 : 2) || (!opt.loose && (fl < 1 || max < 3000 || max > 8000))) continue;
          if (named.some((o) => o.name.length > 14 || /[()]/.test(o.name)) || !named[0].id || overlap(named.map((o) => o.name))) continue;
          const ent = -mk.opts.reduce((a, o) => a + (o.p > 0 ? o.p * Math.log(o.p) : 0), 0);
          const core = cat && cat.kind !== 'theme' ? 1 : 0;
          cands.push({ mk, score: ent + 0.12 * fl + 0.3 * core + 0.1 * named.filter((o) => o.id).length, qi, mi });
        }
      });
      cands.sort((a, b) => b.score - a.score || a.qi - b.qi || a.mi - b.mi);
      return cands;
    }

    // 첫 번째 답이 지난주와 바뀐 비율: 두 주 모두 잰 (질문, AI) 쌍 가운데 겹치는 답이 하나도 없는 쌍.
    // 상위 10개 밖의 답끼리는 같은 브랜드인지 몰라 '같다'로 셉니다(바뀐 수를 적게 셈).
    function churnWhere(W, keep) {
      let n = 0, ch = 0;
      for (const q of QS) {
        for (let mi = 0; mi < models.length; mi++) {
          if (!keep(q, mi)) continue;
          const a = firstAt(q, mi, W - 1), b = firstAt(q, mi, W);
          if (!a || !b) continue;
          n++;
          if (!a.some((k) => b.includes(k))) ch++;
        }
      }
      return { n, ch, share: n ? ch / n : 0 };
    }
    function churn(W, only = -1) { return churnWhere(W, (q, mi) => only < 0 || mi === only); }
    // 여러 주에 걸친 바뀐 비율: 주마다 쌍을 모두 더해서 (only: 그 AI만)
    function churnSpan(from, to, only = -1) {
      let n = 0, ch = 0;
      for (let w = Math.max(1, from); w <= to; w++) { const c = churn(w, only); n += c.n; ch += c.ch; }
      return { n, ch, share: n ? ch / n : 0 };
    }
    // 답이 이어지는 정도 (잰 주끼리만):
    //  - 3주 연속 같은 브랜드를 첫 번째로 말했을 때, 다음 주에도 같았는지 (s3 → s3same). '다른 답'이 이어진 것은 뺍니다.
    //  - 지난주에 첫 번째 답이 바뀌었을 때, 다음 주에 원래 답으로 돌아갔는지(back), 바뀐 답 그대로인지(stay), 또 다른 답인지(other)
    // 데이터 파일에 미리 세어 둔 값이 있고 값 규칙(STATS_KEY)이 같으면 그것을 씁니다 (tools/fetch_genrank.mjs)
    const PRE_STATS = DATA.predictStats && DATA.predictStats.key === STATS_KEY ? DATA.predictStats : null;
    let STREAK = PRE_STATS && PRE_STATS.streaks && Number.isFinite(PRE_STATS.streaks.s3) ? PRE_STATS.streaks : null;
    function streaks() {
      if (STREAK) return STREAK;
      const same = (a, b) => a.some((k) => b.includes(k));
      let s3 = 0, s3same = 0, ch = 0, back = 0, stay = 0;
      for (const q of QS) {
        for (let mi = 0; mi < models.length; mi++) {
          for (let w = 2; w <= LAST; w++) {
            const a = firstAt(q, mi, w - 2), b = firstAt(q, mi, w - 1), c = firstAt(q, mi, w);
            if (!a || !b || !c) continue;
            if (!same(a, b)) { ch++; if (same(c, a)) back++; else if (same(c, b)) stay++; }
            const z = w >= 3 ? firstAt(q, mi, w - 3) : null;
            if (z && !z.includes(OTHER) && same(z, a) && same(a, b)) { s3++; if (same(b, c)) s3same++; }
          }
        }
      }
      STREAK = { s3, s3same, ch, back, stay, other: ch - back - stay };
      return STREAK;
    }
    // 값이 맞는지: 지난 주들의 시장을 그 주 전까지의 답만으로 다시 만들어, 값대(1,000원 단위)마다 실제로 맞은 비율
    let CAL = PRE_STATS && PRE_STATS.calibration && Array.isArray(PRE_STATS.calibration.bins) && PRE_STATS.calibration.bins.length === 10 ? PRE_STATS.calibration : null;
    function calibration() {
      if (CAL) return CAL;
      const bins = Array.from({ length: 10 }, (_, i) => ({ lo: i * 1000, n: 0, win: 0 }));
      let weeks = 0;
      for (let T = 1; T <= LAST; T++) {
        let any = false;
        for (const q of QS) {
          for (let mi = 0; mi < models.length; mi++) {
            const mk = market(q, mi, T);
            if (!mk) continue;
            const r = settle(q, mi, T, mk.opts.map((o) => o.k));
            if (!r) continue;
            any = true;
            for (const o of mk.opts) { const b = bins[Math.min(9, Math.floor(o.px / 1000))]; b.n++; if (r.pay[o.k] > 0) b.win++; }
          }
        }
        if (any) weeks++;
      }
      CAL = { bins, weeks };
      return CAL;
    }

    /* ---------- 따라가는 답 ---------- */
    // 그 주에 이 AI 말고 다른 AI 몇 곳이 그 브랜드를 첫 번째로 말했는지: Map(열쇠 → AI 수), '다른 답'은 세지 않음
    function othersSaid(q, mi, w) {
      const cnt = new Map();
      for (let j = 0; j < models.length; j++) {
        if (j === mi) continue;
        const f = firstAt(q, j, w);
        if (f) for (const k of new Set(f)) if (k !== OTHER) cnt.set(k, (cnt.get(k) || 0) + 1);
      }
      return cnt;
    }
    // 다른 AI가 먼저 말한 답을 따라가는지: 주 w-1에 이 AI가 첫 번째로 말하지 않은 상위 10개 브랜드마다
    // 같은 주 다른 AI 몇 곳(k)이 그 브랜드를 첫 번째로 말했는지로 나눠, 주 w에 이 AI가 그 브랜드를 첫 번째로 말한 비율.
    // 두 주 모두 이 AI를 잰 경우만 셉니다. → { bins: [{ k, n, win }] (k = 0 ~ AI 수-1), weeks, n }
    let SPREAD = PREP && PREP.spread ? PREP.spread : null;
    function spread() {
      if (SPREAD) return SPREAD;
      const bins = Array.from({ length: Math.max(1, models.length) }, (_, k) => ({ k, n: 0, win: 0 }));
      let weeks = 0;
      for (let w = 1; w <= LAST; w++) {
        let any = false;
        for (const q of QS) {
          for (let mi = 0; mi < models.length; mi++) {
            const a = firstAt(q, mi, w - 1), b = firstAt(q, mi, w);
            if (!a || !b) continue;
            const cnt = othersSaid(q, mi, w - 1);
            for (const e of q.first.e) {
              const k = e.id || 'n:' + e.name;
              if (a.includes(k)) continue;
              const bin = bins[Math.min(bins.length - 1, cnt.get(k) || 0)];
              bin.n++;
              if (b.includes(k)) bin.win++;
              any = true;
            }
          }
        }
        if (any) weeks++;
      }
      SPREAD = { bins, weeks, n: bins.reduce((a, x) => a + x.n, 0) };
      return SPREAD;
    }
    // 시장 mk에서 이 AI가 따라갈 만한 보기: 바로 앞 주에 이 AI는 첫 번째로 말하지 않았는데 다른 AI가 가장 많이 말한 이름 있는 보기
    // → { o, k, from: [다른 AI 번호], now: [이 AI의 그 주 첫 번째 답 이름] } 또는 null
    // 이 AI의 그 주 답이 '다른 답'이거나, 이름만 다른 같은 답('토스'와 '토스뱅크')으로 보일 수 있으면 null
    function spreadOpt(mk, min = 1) {
      if (!mk) return null;
      const W = mk.T - 1;
      const a = firstAt(mk.q, mk.mi, W);
      if (!a || a.includes(OTHER)) return null;
      const cnt = othersSaid(mk.q, mk.mi, W);
      let best = null;
      for (const o of mk.opts) {
        if (o.k === OTHER || a.includes(o.k)) continue;
        const k = cnt.get(o.k) || 0;
        if (k >= min && (!best || k > best.k)) best = { o, k };
      }
      if (!best) return null;
      const now = a.map((k) => nameOf(mk.q, k));
      const b = bare(best.o.name);
      if (now.some((n) => bare(n).includes(b) || b.includes(bare(n)))) return null;
      const from = [];
      for (let j = 0; j < models.length; j++) if (j !== mk.mi && (firstAt(mk.q, j, W) || []).includes(best.o.k)) from.push(j);
      return { o: best.o, k: best.k, from, now };
    }
    // 지금 따라갈 답: 목표 주 T의 시장 가운데 다른 AI min곳 이상이 먼저 말한 보기가 있는 곳 (다른 AI 수가 많은 순, 같으면 값이 높은 순)
    // → [{ mk, q, mi, o, k, from, now }]
    const SPREADING = new Map();
    function spreading(T = NEXT, min = 3) {
      const ck = `${T}|${min}`;
      if (!SPREADING.has(ck)) {
        SPREADING.set(ck, PREP && T === NEXT && min === 3
          ? PREP.spreading.map(([i, mi]) => { const mk = market(QS[i], mi, NEXT); return { mk, q: QS[i], mi, ...spreadOpt(mk, 3) }; })
          : findSpreading(T, min));
      }
      return SPREADING.get(ck).slice();
    }
    function findSpreading(T, min) {
      const out = [];
      for (const q of QS) {
        for (let mi = 0; mi < models.length; mi++) {
          const mk = market(q, mi, T);
          const s = spreadOpt(mk, min);
          if (s) out.push({ mk, q, mi, ...s });
        }
      }
      return out.sort((x, y) => y.k - x.k || y.o.px - x.o.px || x.q.slug.localeCompare(y.q.slug) || x.mi - y.mi);
    }
    // 첫 화면 맨 위 시장: 다른 AI가 가장 많이(되도록 모두) 먼저 말한 답을 이 AI는 아직 따라가지 않은 시장 가운데 보기 이름이 깔끔하고(featured와 같은 조건)
    // 그 보기 값이 지난 기록의 비율(spread)에 가장 가까운 것 → spreading()의 한 줄 또는 null.
    // '브랜드 증시'의 첫 질문이라, 답이 사고파는 브랜드인 업종(서비스, 앱, 제품)이 있으면 그 가운데서 고릅니다 (없으면 모든 업종)
    const BRAND_SECTORS = ['services', 'software', 'products'];
    const SECTOR = new Map((DATA.categories || []).map((c) => [c.key, c.sector]));
    const isBrand = (q) => BRAND_SECTORS.includes(SECTOR.get(q.cat));
    const HERO = new Map();
    function spreadHero(T = NEXT) {
      if (HERO.has(T)) return HERO.get(T);
      if (PREP && T === NEXT) {
        const x = PREP.hero && { q: QS[PREP.hero[0]], mi: PREP.hero[1], mk: market(QS[PREP.hero[0]], PREP.hero[1], NEXT) };
        HERO.set(T, x ? { ...x, ...spreadOpt(x.mk, 3) } : null);
        return HERO.get(T);
      }
      const list = spreading(T, 3).filter((x) => {
        const named = x.mk.opts.filter((o) => o.k !== OTHER);
        return named.length >= 2 && named[0].id && !named.some((o) => o.name.length > 14 || /[()]/.test(o.name)) && !overlap(named.map((o) => o.name));
      });
      let best = null;
      if (list.length) {
        const b = spread().bins[list[0].k];
        const want = b && b.n ? (b.win / b.n) * 10000 : 5000;
        const most = list.filter((x) => x.k === list[0].k);
        const brand = most.filter((x) => isBrand(x.q));
        best = (brand.length ? brand : most)
          .sort((x, y) => Math.abs(x.o.px - want) - Math.abs(y.o.px - want) || x.q.slug.localeCompare(y.q.slug) || x.mi - y.mi)[0];
      }
      HERO.set(T, best);
      return best;
    }
    // 지난 기록: 목표 주 T의 시장(T 전의 답만으로 만든 값)에서 spreading(T, 3)으로 고른 따라갈 답이 T에 실제 첫 번째 답이었는지.
    // → { T, n, win, bins: [{ k, n, win }] } (재지 않은 시장은 뺌). 마지막 주는 데이터 파일에 미리 세어 둔 값을 씀
    const SPREC = new Map();
    if (PRE_STATS && PRE_STATS.spreadRecord && PRE_STATS.spreadRecord.T === LAST) SPREC.set(LAST, PRE_STATS.spreadRecord);
    function spreadRecord(T = LAST) {
      if (SPREC.has(T)) return SPREC.get(T);
      const bins = Array.from({ length: models.length }, (_, k) => ({ k, n: 0, win: 0 }));
      let n = 0, win = 0;
      for (const x of spreading(T, 3)) {
        const r = settle(x.q, x.mi, T, [x.o.k]);
        if (!r) continue;
        const b = bins[Math.min(models.length - 1, x.k)];
        b.n++; n++;
        if (r.pay[x.o.k] > 0) { b.win++; win++; }
      }
      const out = { T, n, win, bins };
      SPREC.set(T, out);
      return out;
    }
    // 지난주에 실제로 따라간 예 하나: 목표 주 T 전의 답만 보고 고른 따라갈 답(spreading) 가운데, 혼자 다른 답을 하던 AI가 T에 그 답으로 바꾼 것.
    // 먼저 말한 다른 AI가 많은 것, 사고파는 브랜드 업종, 첫 화면 맨 위 시장과 같은 AI, 값이 낮았던 것 순서. 앞뒤 답이 하나씩이고 이름이 짧은 것만 (한 번에 읽히게)
    // → { mk, q, mi, o, k, from, now } 또는 null
    const CASE = new Map();
    function spreadCase(T = LAST) {
      if (CASE.has(T)) return CASE.get(T);
      let best = null;
      if (PREP && T === LAST && PREP.case !== undefined) {
        if (PREP.case) { const q = QS[PREP.case[0]], mi = PREP.case[1], mk = market(q, mi, T); best = { mk, q, mi, ...spreadOpt(mk, 3) }; }
      } else {
        const hero = spreadHero(NEXT);
        const plain = (s) => s.length <= 10 && !/[()]/.test(s);
        best = spreading(T, 3).filter((x) => {
          const was = firstAt(x.q, x.mi, T - 1), got = firstAt(x.q, x.mi, T);
          return got && got.length === 1 && got[0] === x.o.k && was && was.length === 1 && plain(x.o.name) && x.now.every(plain);
        }).sort((x, y) => y.k - x.k || isBrand(y.q) - isBrand(x.q) || (hero ? (y.mi === hero.mi) - (x.mi === hero.mi) : 0) || x.o.px - y.o.px || x.q.slug.localeCompare(y.q.slug))[0] || null;
      }
      CASE.set(T, best);
      return best;
    }
    // 따라가는 답이 값에 이미 들어가 있는지: 지난 주들의 시장을 그때까지의 답만으로 다시 매겨, 다른 AI k곳이 먼저 말한 보기(spreadOpt)의
    // 수(n), 값의 합(px), 실제로 맞은 수(win)를 k마다 셉니다 (calibration()과 같은 정산) → { bins: [{ k, n, px, win }], weeks }
    let SPCAL = PRE_STATS && PRE_STATS.spreadCalib && Array.isArray(PRE_STATS.spreadCalib.bins) ? PRE_STATS.spreadCalib : null;
    function spreadCalib() {
      if (SPCAL) return SPCAL;
      const bins = Array.from({ length: models.length }, (_, k) => ({ k, n: 0, px: 0, win: 0 }));
      let weeks = 0;
      for (let T = 1; T <= LAST; T++) {
        let any = false;
        for (const q of QS) {
          for (let mi = 0; mi < models.length; mi++) {
            const mk = market(q, mi, T);
            const s = mk && spreadOpt(mk, 1);
            const r = s && settle(q, mi, T, [s.o.k]);
            if (!r) continue;
            any = true;
            const b = bins[Math.min(models.length - 1, s.k)];
            b.n++; b.px += s.o.px; if (r.pay[s.o.k] > 0) b.win++;
          }
        }
        if (any) weeks++;
      }
      SPCAL = { bins, weeks };
      return SPCAL;
    }

    /* ---------- AI 변덕 지수 ---------- */
    // 그 주에 첫 번째 답이 지난주와 하나도 겹치지 않은 (질문, AI) 쌍의 비율 × 100, 소수 한 자리 (churn()과 같은 셈).
    // 40.6이면 다시 물은 쌍 1,000개 가운데 406개의 첫 번째 답이 바뀐 것. 쌍이 VIX_MIN보다 적으면 매기지 않습니다.
    const VIX_MIN = 30;
    const vixOf = (c, min = VIX_MIN) => (c && c.n >= min ? Math.round(c.share * 1000) / 10 : null);
    // 주마다 지수: [{ w, v, n, ch }] (1주부터 to까지, 쌍이 모자란 주는 뺌)
    function vixSeries(to = LAST, only = -1) {
      const out = [];
      for (let w = 1; w <= to; w++) { const c = churn(w, only); const v = vixOf(c); if (v != null) out.push({ w, v, n: c.n, ch: c.ch }); }
      return out;
    }
    // 그 주의 AI별 지수와 지난주 지수: [{ mi, v, prev, n, ch }]
    function vixByAi(W = LAST) {
      return models.map((m, mi) => {
        const c = churn(W, mi);
        return { mi, v: vixOf(c), prev: W >= 2 ? vixOf(churn(W - 1, mi)) : null, n: c.n, ch: c.ch };
      }).filter((x) => x.v != null);
    }
    // 그 주의 업종별 지수 (업종마다 질문이 적어 쌍 24개부터): [{ cat, v, n, ch }]
    function vixByCat(W = LAST, min = 24) {
      return [...new Set(QS.map((q) => q.cat))].map((cat) => {
        const c = churnWhere(W, (q) => q.cat === cat);
        return { cat, v: vixOf(c, min), n: c.n, ch: c.ch };
      }).filter((x) => x.v != null);
    }
    // 그 주에 첫 번째 답을 바꾼 AI가 많은 질문: [{ q, n, ch }] (두 주 모두 잰 AI가 minN곳 이상인 질문만, 바꾼 비율·수 순)
    function vixByQuestion(W = LAST, minN = 4) {
      const out = [];
      for (const q of QS) {
        let n = 0, ch = 0;
        for (let mi = 0; mi < models.length; mi++) {
          const x = firstAt(q, mi, W - 1), y = firstAt(q, mi, W);
          if (!x || !y) continue;
          n++;
          if (!x.some((k) => y.includes(k))) ch++;
        }
        if (n >= minN) out.push({ q, n, ch });
      }
      return out.sort((a, b) => b.ch / b.n - a.ch / a.n || b.ch - a.ch || (a.q.slug < b.q.slug ? -1 : a.q.slug > b.q.slug ? 1 : 0));
    }
    // 이름이 겹치는 답: 괄호를 뺀 이름이 서로를 포함하거나(예: '폭설'과 '폭설 (미스터리 영화)') 같은 곳의 옛 이름(SOOP과 아프리카TV).
    // GenRank.com 목록에서 다른 항목이라 지수는 바뀐 것으로 세지만, 예로 드는 질문에서는 뺍니다.
    const ALIAS = [['soop', '아프리카tv']];
    const sameName = (x, y) => {
      const s = bare(x), t = bare(y);
      return !!s && !!t && (s.includes(t) || t.includes(s) || ALIAS.some((p) => p.includes(s) && p.includes(t)));
    };
    const namesAt = (q, mi, w) => {
      const f = firstAt(q, mi, w);
      if (!f) return [];
      const on = outName(q, mi, w);
      return on ? [on] : f.filter((k) => k !== OTHER).map((k) => nameOf(q, k));
    };
    // 그 주(W) 그 AI의 첫 번째 답이 바뀌었는데 지난주 답과 이름이 겹치면 [지난주 이름, 이번 주 이름], 아니면 null
    function nameShift(q, mi, W = LAST) {
      const a = firstAt(q, mi, W - 1), b = firstAt(q, mi, W);
      if (!a || !b || a.some((k) => b.includes(k))) return null;
      for (const x of namesAt(q, mi, W - 1)) for (const y of namesAt(q, mi, W)) if (sameName(x, y)) return [x, y];
      return null;
    }
    // 그 주 바뀐 쌍 가운데 이름이 겹치는 답으로 바뀐 쌍 수와 가장 많이 나온 예
    function vixNameShifts(W = LAST) {
      let n = 0;
      const seen = new Map();
      for (const q of QS) {
        for (let mi = 0; mi < models.length; mi++) {
          const p = nameShift(q, mi, W);
          if (!p) continue;
          n++;
          const k = p.join('\u0000');
          seen.set(k, { pair: p, c: (seen.has(k) ? seen.get(k).c : 0) + 1 });
        }
      }
      const top = [...seen.values()].sort((a, b) => b.c - a.c)[0];
      return { n, ex: top ? top.pair : null };
    }
    // 지수 선물: 다음 측정의 지수가 지금 지수(마지막 측정 주)보다 높을까.
    // '오른다'의 값 = 지난 주들의 지수 가운데 지금보다 높았던 비율(같으면 반, 1을 더하고 2로 나눠 0이나 1이 되지 않게).
    function vixMarket(T = NEXT) {
      const s = vixSeries(LAST);
      if (s.length < 4 || s[s.length - 1].w !== LAST) return null;
      const now = s[s.length - 1].v;
      const past = s.slice(0, -1).map((x) => x.v);
      const higher = past.filter((v) => v > now).length, same = past.filter((v) => v === now).length;
      const p = (higher + 0.5 * same + 1) / (past.length + 2);
      const up = Math.min(PAY - STEP, Math.max(STEP, Math.round((PAY * p) / STEP) * STEP));
      return { T, base: now, past: past.length, higher, same, opts: [{ k: 'up', name: '오른다', px: up }, { k: 'down', name: '내린다', px: PAY - up }] };
    }
    const VIX_KEY = 'abm.vix';
    const vixOk = (p) => !!p && typeof p.w === 'string' && (p.k === 'up' || p.k === 'down') && Number.isFinite(p.px) && Number.isFinite(p.base);
    function vixLoad() {
      try { const s = JSON.parse(localStorage.getItem(VIX_KEY)); return s && s.v === 1 && Array.isArray(s.picks) ? { v: 1, picks: s.picks.filter(vixOk) } : { v: 1, picks: [] }; } catch (e) { return { v: 1, picks: [] }; }
    }
    function vixSave(s) {
      try { localStorage.setItem(VIX_KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
    }
    // 고르기(목표 주마다 한 번, 다시 고르면 바꿈). 정산 기준은 고른 때의 지수(base).
    function vixChoose(k, T = NEXT) {
      const mk = vixMarket(T);
      const o = mk && mk.opts.find((x) => x.k === k);
      if (!o || T < NEXT) return null;
      const s = vixLoad();
      const wk = weekOf(T);
      const pick = { w: wk, k, px: o.px, base: mk.base, at: new Date().toISOString() };
      const old = s.picks.find((p) => p.w === wk);
      if (o.px > left(T) + (old ? old.px : 0)) return { short: true };
      if (old) Object.assign(old, pick); else s.picks.push(pick);
      return vixSave(s) ? pick : null;
    }
    const vixPickOf = (T) => vixLoad().picks.find((p) => p.w === weekOf(T)) || null;
    function vixCancel(T = NEXT) {
      const s = vixLoad();
      const before = s.picks.length;
      s.picks = s.picks.filter((p) => p.w !== weekOf(T));
      return before !== s.picks.length && vixSave(s);
    }
    // 내 지수 선물과 결과 → [{ pick, T, state: 'wait' | 'win' | 'lose' | 'void', v, got, pnl }]
    // 그 주 지수가 기준보다 높으면 '오른다', 낮으면 '내린다'가 1만 원. 같거나 그 주를 못 매기면 산 값을 돌려받음.
    function vixMine() {
      return vixLoad().picks.map((p) => {
        const T = weekIndex(p.w);
        if (T > LAST) return { pick: p, T, state: 'wait', v: null, got: 0, pnl: 0 };
        const v = T >= 1 ? vixOf(churn(T)) : null;
        const side = v == null ? null : v > p.base ? 'up' : v < p.base ? 'down' : null;
        if (!side) return { pick: p, T, state: 'void', v, got: p.px, pnl: 0 };
        const got = side === p.k ? PAY : 0;
        return { pick: p, T, state: got ? 'win' : 'lose', v, got, pnl: got - p.px };
      }).sort((a, b) => (b.pick.at || '').localeCompare(a.pick.at || ''));
    }

    /* ---------- 내 예측 (이 기기에만) ---------- */

    function valid(s) {
      return !!s && s.v === 1 && Array.isArray(s.picks) && s.picks.every((p) => p && typeof p.s === 'string' && typeof p.m === 'string'
        && typeof p.w === 'string' && typeof p.k === 'string' && Number.isFinite(p.px) && Array.isArray(p.o));
    }
    function load() {
      try { const s = JSON.parse(localStorage.getItem(KEY)); return valid(s) ? s : { v: 1, picks: [] }; } catch (e) { return { v: 1, picks: [] }; }
    }
    function save(s) {
      try { localStorage.setItem(KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
    }
    // 목표 주 T의 주 시작 날짜 (다음 주는 데이터에 없어서 마지막 주 + 7일)
    function weekOf(T) {
      if (T <= LAST) return M.weeks[T];
      const d = new Date(M.weeks[LAST] + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() + 7 * (T - LAST));
      return d.toISOString().slice(0, 10);
    }
    const DAY = 86400000;
    // 주 날짜 → 주 번호. 데이터보다 뒤의 주는 마지막 주에서 몇 주 뒤인지로 셉니다(아직 측정 전인 주에 건 예측).
    const weekIndex = (wk) => {
      const i = M.weeks.indexOf(wk);
      if (i >= 0) return i;
      if (wk > M.weeks[LAST]) return LAST + Math.round((Date.parse(wk + 'T00:00:00Z') - Date.parse(M.weeks[LAST] + 'T00:00:00Z')) / (7 * DAY));
      return -1;
    };
    // 지금 고를 수 있는 주: 가장 최근 일요일(한국 시간, 오늘이 일요일이면 오늘)의 측정은 이미 시작했거나 끝났으니 그다음 일요일 주.
    // 일요일이나 새 결과가 아직 안 들어온 월요일에는 NEXT + 1이 됩니다(값은 그때도 가진 데이터로 매긴 시장).
    // 결과가 그보다 더 늦으면 null: 고르기를 멈춥니다.
    function target(date) {
      const k = new Date(date.getTime() + 9 * 3600000);
      const sun = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate()) - k.getUTCDay() * DAY;
      const T = LAST + Math.round((sun + 7 * DAY - Date.parse(M.weeks[LAST] + 'T00:00:00Z')) / (7 * DAY));
      return T <= NEXT ? NEXT : T === NEXT + 1 ? T : null;
    }
    const pickOf = (s, slug, modelId, wk) => s.picks.find((p) => p.s === slug && p.m === modelId && p.w === wk) || null;
    // 목표 주 T의 답을 살 돈이 얼마나 남았는지: 그 주에 드린 5만 원에서 그 주에 걸어 둔 답과 지수 선물의 값을 뺌
    function left(T = NEXT) {
      const wk = weekOf(T), spent = (s) => s.picks.reduce((a, p) => a + (p.w === wk ? p.px : 0), 0);
      return Math.max(0, WEEK - spent(load()) - spent(vixLoad()));
    }
    // 고르기(같은 시장은 한 번만, 다시 고르면 바꿈). 목표 주 T(target())에 겁니다. 값은 가진 데이터로 매긴 다음 주 시장의 값.
    // 남은 돈보다 비싸면 사지 않고 { short: true } (바꿔 살 때는 먼저 산 값이 돌아온 셈으로 봄)
    function choose(slug, mi, k, T = NEXT) {
      const q = BY_SLUG.get(slug);
      const mk = q && market(q, mi, NEXT);
      const o = mk && mk.opts.find((x) => x.k === k);
      if (!o || T < NEXT) return null;
      const s = load();
      const wk = weekOf(T);
      const old = pickOf(s, slug, models[mi].id, wk);
      if (o.px > left(T) + (old ? old.px : 0)) return { short: true };
      const pick = { s: slug, m: models[mi].id, w: wk, k, n: o.name, px: o.px, o: mk.opts.filter((x) => x.k !== OTHER).map((x) => x.k), at: new Date().toISOString() };
      if (old) Object.assign(old, pick); else s.picks.push(pick);
      return save(s) ? pick : null;
    }
    function cancel(slug, mi, T = NEXT) {
      const s = load();
      const wk = weekOf(T);
      const before = s.picks.length;
      s.picks = s.picks.filter((p) => !(p.s === slug && p.m === models[mi].id && p.w === wk));
      return before !== s.picks.length && save(s);
    }
    // 내 예측과 결과: 정산할 수 있는 것(그 주 데이터가 들어온 것)은 결과까지
    // → [{ pick, q, mi, T, state: 'wait' | 'win' | 'lose' | 'void', got, pnl, first }]
    function mine() {
      return load().picks.map((p) => {
        const q = BY_SLUG.get(p.s);
        const mi = models.findIndex((x) => x.id === p.m);
        const T = weekIndex(p.w);
        if (T > LAST || T < 0) return { pick: p, q, mi, T, state: T > LAST ? 'wait' : 'void', got: 0, pnl: 0, first: null };
        const r = q && mi >= 0 ? settle(q, mi, T, p.o) : null;
        if (!r) return { pick: p, q, mi, T, state: 'void', got: p.px, pnl: 0, first: null };
        const got = r.pay[p.k] || 0;
        return { pick: p, q, mi, T, state: got > 0 ? 'win' : 'lose', got, pnl: got - p.px, first: r.first };
      }).sort((a, b) => (b.pick.at || '').localeCompare(a.pick.at || ''));
    }

    /* ---------- 친구와 내기 (이 기기에만) ---------- */
    // 고른 답을 링크(q/<질문>/?vs=<AI id>&vw=<주>&vk=<보기>)로 보내면, 링크를 연 사람의 같은 보기에 '친구'가 표시됩니다.
    // 받은 사람이 고르면, 그 주 그 AI의 실제 첫 번째 답으로 둘 중 누가 맞혔는지 나옵니다.
    // 서버 없이 링크만 오가고, 링크에는 이름 같은 개인 정보가 없습니다. 기록은 이 기기(localStorage 'abm.duel')에만.
    const DUEL_KEY = 'abm.duel';
    const duelValid = (s) => !!s && s.v === 1 && Array.isArray(s.list) && s.list.every((d) => d && typeof d.s === 'string'
      && typeof d.m === 'string' && typeof d.w === 'string' && typeof d.k === 'string');
    function duelLoad() {
      try { const s = JSON.parse(localStorage.getItem(DUEL_KEY)); return duelValid(s) ? s : { v: 1, list: [] }; } catch (e) { return { v: 1, list: [] }; }
    }
    function duelSave(s) {
      try { localStorage.setItem(DUEL_KEY, JSON.stringify(s)); return true; } catch (e) { return false; }
    }
    // 보낼 링크의 물음표 뒤: 내 예측 하나(AI, 주, 보기)
    const duelParams = (p) => new URLSearchParams({ vs: p.m, vw: p.w, vk: p.k }).toString();
    // 친구가 고른 시장: 그 주를 고르던 때와 같은 데이터로 다시 만든 시장(다음 주보다 뒤의 주는 다음 주 시장에서 골랐음)
    const duelMarket = (q, mi, T) => market(q, mi, Math.min(T, NEXT));
    // 링크의 값 → { s, m, mi, w, T, k, n, px, o } 또는 null (모르는 AI, 날짜 꼴이 아님, 그 시장에 없는 보기)
    function duelFrom(params, slug) {
      const m = params.get('vs'), w = params.get('vw'), k = params.get('vk');
      if (!m || !w || !k || !/^\d{4}-\d{2}-\d{2}$/.test(w)) return null;
      const q = BY_SLUG.get(slug);
      const mi = models.findIndex((x) => x.id === m);
      const T = weekIndex(w);
      if (!q || mi < 0 || T < 1) return null;
      const mk = duelMarket(q, mi, T);
      const o = mk && mk.opts.find((x) => x.k === k);
      if (!o) return null;
      return { s: slug, m, mi, w, T, k, n: o.name, px: o.px, o: mk.opts.filter((x) => x.k !== OTHER).map((x) => x.k) };
    }
    const duelOf = (s, slug, modelId, wk) => s.list.find((d) => d.s === slug && d.m === modelId && d.w === wk) || null;
    // 친구의 답을 적어 둠 (같은 시장은 하나, 나중 것으로 바꿈)
    function duelAdd(d) {
      const s = duelLoad();
      const rec = { s: d.s, m: d.m, w: d.w, k: d.k, n: d.n, px: d.px, o: d.o, at: new Date().toISOString() };
      const old = duelOf(s, d.s, d.m, d.w);
      if (old) Object.assign(old, rec); else s.list.push(rec);
      s.list = s.list.slice(-50);
      return duelSave(s) ? rec : null;
    }
    // 내기 하나의 결과: 그 주 데이터가 들어왔으면 친구와 내 답이 맞았는지까지
    // → { d, q, mi, T, mine, state: 'wait' | 'done' | 'void', friend, me (내가 안 골랐으면 null), first, who }
    //   who: 'me' 나만 맞힘, 'friend' 친구만, 'both' 둘 다, 'none' 둘 다 틀림, 'solo' 나는 안 골랐음
    function duelResult(d, picks = load()) {
      const q = BY_SLUG.get(d.s);
      const mi = models.findIndex((x) => x.id === d.m);
      const T = weekIndex(d.w);
      const mine = pickOf(picks, d.s, d.m, d.w);
      const base = { d, q, mi, T, mine, friend: false, me: null, first: null, who: null };
      if (!q || mi < 0 || T < 0) return { ...base, state: 'void' };
      if (T > LAST) return { ...base, state: 'wait' };
      const rf = settle(q, mi, T, Array.isArray(d.o) ? d.o : []);
      if (!rf) return { ...base, state: 'void' };
      const rm = mine ? settle(q, mi, T, mine.o) : null;
      const friend = !!rf.pay[d.k];
      const me = mine ? !!(rm && rm.pay[mine.k]) : null;
      const who = me == null ? 'solo' : me && friend ? 'both' : me ? 'me' : friend ? 'friend' : 'none';
      return { ...base, state: 'done', friend, me, first: rf.first, who };
    }
    const duels = () => { const picks = load(); return duelLoad().list.map((d) => duelResult(d, picks)); };

    // 첫 화면을 열 때마다 시장 천여 개를 훑지 않게, 사이트를 만들 때 미리 세어 두는 것 (tools/build_site.mjs → data/pre.js):
    // 따라 말한 비율, 첫 화면 맨 위 시장, 지난주에 따라간 예, 이번 주 따라갈 답, 보여 줄 만한 시장의 순서. 시장은 [질문 번호, AI 번호]로 적습니다.
    function pre() {
      const at = (x) => { const m = x.mk || x; return [QS.indexOf(m.q), m.mi]; };
      const h = spreadHero(NEXT);
      return { key: STATS_KEY, next: NEXT, spread: spread(), hero: h ? at(h) : null, case: spreadCase(LAST) ? at(spreadCase(LAST)) : null, spreading: spreading(NEXT, 3).map(at), feat: featuredCands(NEXT, {}).map(at) };
    }

    return {
      PAY, WEEK, OTHER, NEXT, LAST, pre,
      questions: QS, bySlug: BY_SLUG,
      firstAt, nameOf, market, settle, strip, outName, said, featured, churn, churnWhere, churnSpan, streaks, calibration, othersSaid, spread, spreadOpt, spreading, spreadCalib, spreadHero, spreadRecord, spreadCase,
      vixOf, vixSeries, vixByAi, vixByCat, vixByQuestion, nameShift, vixNameShifts, vixMarket, vixLoad, vixSave, vixChoose, vixCancel, vixPickOf, vixMine, VIX_KEY,
      weekOf, weekIndex, target, load, save, left, choose, cancel, mine, pickOf,
      duelLoad, duelSave, duelParams, duelFrom, duelOf, duelAdd, duelResult, duels,
      modelIndex: (id) => models.findIndex((x) => x.id === id),
    };
  }

  return { create, KEY, PAY, WEEK, STATS_KEY, DUEL_KEY: 'abm.duel', VIX_KEY: 'abm.vix' };
});
