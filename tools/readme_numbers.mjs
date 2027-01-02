// README에 적은 데이터 숫자를 지금 데이터(data/market.js)로 다시 셉니다. 화면과 같은 코드(js/engine.js·predict.js·views.js)를 씁니다.
//
//   node tools/readme_numbers.mjs          # README 문장마다 지금 데이터로 쓴 문장
//   node tools/readme_numbers.mjs --json   # tests/readme_check.py 가 읽는 형식
//
// 항목마다 shape(README에서 그 문장을 찾는 정규식, 숫자와 이름은 아무 값)와 want(지금 데이터로 쓴 문장)가 있습니다.
// tests/readme_check.py 는 README에서 shape에 맞는 곳이 하나 이상 있고 모두 want와 같은지 봅니다(같은 문장이 두 곳이면 둘 다).
// 새 주 데이터를 받은 뒤 그 점검을 돌리면, 숫자가 바뀌어야 할 README 문장과 새 문장이 나옵니다.

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (file, name) => {
  const ctx = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx);
  return ctx.window[name];
};
const CFG0 = require('../js/config.js');
const Engine = require('../js/engine.js');
const Views = require('../js/views.js');
const Predict = require('../js/predict.js');
const DATA = load('data/market.js', 'MARKET_DATA');
const BAL = fs.existsSync(path.join(ROOT, 'data/balance.js')) ? load('data/balance.js', 'BALANCE_BY_CAT') : null;
const CFG = Engine.rules(CFG0, BAL);
const M = Engine.createMarket(DATA, CFG);
const V = Views.create({ DATA, CFG, E: Engine, M, Predict, root: './', server: false, prerender: true });
const PD = V.PD;
const LAST = M.last;
const N_AI = V.N_AI;

/* ---------- 글자 ---------- */

const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 1 });
const won = (n) => `${num(Math.round(n))}원`;
const pct = (a, b) => Math.round((a / b) * 100);
const v1 = (v) => v.toFixed(1);
const wd = (w) => V.weekDate(DATA.weeks[w]);
const dayAfter = (iso, d) => {
  const t = new Date(`${iso}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + d);
  return `${t.getUTCMonth() + 1}월 ${t.getUTCDate()}일`;
};
// 이름 뒤 조사 (화면과 같은 규칙, js/views.js)
const josa = (w, a, b) => w + V.josa(w, a, b);

/* ---------- 문장 ---------- */

const out = [];
const add = (label, shape, want) => out.push({ label, shape, want });
const asOf = wd(LAST);
const nq = PD.questions.length;

// AI의 첫 번째 답이 지난주와 바뀐 비율 (js/predict.js churn)
const now = PD.churn(LAST);
const span = PD.churnSpan(1, LAST);
const weekly = [];
for (let w = 1; w <= LAST; w++) { const c = PD.churn(w); if (c.n) weekly.push(pct(c.ch, c.n)); }
const byAi = Array.from({ length: N_AI }, (_, mi) => PD.churnSpan(1, LAST, mi)).filter((c) => c.n).map((c) => pct(c.ch, c.n));
add('바뀐 비율 (첫 문단)', String.raw`매주 10개 중 \d+개꼴로`, `매주 10개 중 ${Math.round(span.share * 10)}개꼴로`);
add('바뀐 비율 (사실)', String.raw`\*\*AI의 첫 번째 답은 매주 \d+% 바뀐다:\*\* [\d,]+쌍 중 [\d,]+쌍`, `**AI의 첫 번째 답은 매주 ${pct(now.ch, now.n)}% 바뀐다:** ${num(now.n)}쌍 중 ${num(now.ch)}쌍`);
add('주마다·AI마다 바뀐 비율', String.raw`\d+주 동안 주마다 \d+~\d+%, AI마다 \d+~\d+%`, `${weekly.length}주 동안 주마다 ${Math.min(...weekly)}~${Math.max(...weekly)}%, AI마다 ${Math.min(...byAi)}~${Math.max(...byAi)}%`);

// 답이 이어지는 정도 (streaks)
const st = PD.streaks();
add('답이 이어지는 정도 (자세히)', String.raw`3주 연속 같은 답은 다음 주에도 \d+%\([\d,]+번 중 [\d,]+번\) 그대로지만, 지난주에 바뀐 답 [\d,]+번은 원래 답 \d+%, 바뀐 답 \d+%, 또 다른 답 \d+%였습니다`,
  `3주 연속 같은 답은 다음 주에도 ${pct(st.s3same, st.s3)}%(${num(st.s3)}번 중 ${num(st.s3same)}번) 그대로지만, 지난주에 바뀐 답 ${num(st.ch)}번은 원래 답 ${pct(st.back, st.ch)}%, 바뀐 답 ${pct(st.stay, st.ch)}%, 또 다른 답 ${pct(st.other, st.ch)}%였습니다`);
add('막 바뀐 답 (사실 줄)', String.raw`원래 답 \d+%·그대로 \d+%·또 다른 답 \d+%`, `원래 답 ${pct(st.back, st.ch)}%·그대로 ${pct(st.stay, st.ch)}%·또 다른 답 ${pct(st.other, st.ch)}%`);
add('시황 두 사실 (이 증시에만 있는 것 표)', String.raw`첫 번째 답 \d+% 바뀜, 3주째 같은 답 \d+% 그대로`, `첫 번째 답 ${pct(now.ch, now.n)}% 바뀜, 3주째 같은 답 ${pct(st.s3same, st.s3)}% 그대로`);
add('시황 두 사실 (데이터 표)', String.raw`'첫 번째 답은 매주 \d+% 바뀐다'와 '3주째 같은 답은 \d+% 그대로'`, `'첫 번째 답은 매주 ${pct(now.ch, now.n)}% 바뀐다'와 '3주째 같은 답은 ${pct(st.s3same, st.s3)}% 그대로'`);

// 값이 맞는지 (calibration)
const cal = PD.calibration();
const bin = (i) => pct(cal.bins[i].win, cal.bins[i].n);
add('값 검사 (둘째 문단)', String.raw`지난 \d+주 시장을 그때까지의 답만으로 다시 열어 보면 3,000원대 보기는 \d+%, 7,000원대 보기는 \d+%가 맞았습니다\(보기 [\d,]+개`,
  `지난 ${cal.weeks}주 시장을 그때까지의 답만으로 다시 열어 보면 3,000원대 보기는 ${bin(3)}%, 7,000원대 보기는 ${bin(7)}%가 맞았습니다(보기 ${num(cal.bins.reduce((x, b) => x + b.n, 0))}개`);
add('값 검사 (비교 표)', String.raw`지난 \d+주 검사: 3,000원대 보기 \d+%, 7,000원대 \d+% 맞음`, `지난 ${cal.weeks}주 검사: 3,000원대 보기 ${bin(3)}%, 7,000원대 ${bin(7)}% 맞음`);
add('값 검사 (자세히)', String.raw`지난 \d+주 시장을 그때까지의 답만으로 다시 만들어 보면 값대마다 실제로 맞은 비율이 1,000원대 \d+%, 3,000원대 \d+%, 5,000원대 \d+%, 7,000원대 \d+%, 9,000원대 \d+%였습니다\(보기 [\d,]+개\)`,
  `지난 ${cal.weeks}주 시장을 그때까지의 답만으로 다시 만들어 보면 값대마다 실제로 맞은 비율이 1,000원대 ${bin(1)}%, 3,000원대 ${bin(3)}%, 5,000원대 ${bin(5)}%, 7,000원대 ${bin(7)}%, 9,000원대 ${bin(9)}%였습니다(보기 ${num(cal.bins.reduce((a, b) => a + b.n, 0))}개)`);

// 첫 화면 카드 (predictHero = heroMarket: 따라갈 답이 있는 시장, 없으면 featured 첫째)
const hero = V.heroMarket();
if (hero) {
  const ai = V.aiName(hero.mi);
  const top = hero.opts[0];
  add('첫 문단 예 (첫 화면 카드)', String.raw`"다음 주 .+?[은는] ‘[^’]+’에 누구를 첫 번째로 말할까\?"에서 .+?[을를] 가상 돈 [\d,]+원에 사 두면, 다음 측정에서 정말 .+?[을를] 먼저 말했을 때`,
    `"다음 주 ${josa(ai, '은', '는')} ‘${hero.q.text}’에 누구를 첫 번째로 말할까?"에서 ${josa(top.name, '을', '를')} 가상 돈 ${won(top.px)}에 사 두면, 다음 측정에서 정말 ${josa(top.name, '을', '를')} 먼저 말했을 때`);
  add('첫 화면 카드의 값 (바로 해 보기)', String.raw`답마다 있는 \[[\d,]+원에 사기\]`, `답마다 있는 [${won(top.px)}에 사기]`);
  add('첫 화면 카드의 값 (보기 줄)', String.raw`\(\[[\d,]+원에 사기\]\)\. 사면 그 줄만 체크와 함께 남아 '[\d,]+원에 샀어요'와 \[다시 고르기\]`,
    `([${won(top.px)}에 사기]). 사면 그 줄만 체크와 함께 남아 '${won(top.px)}에 샀어요'와 [다시 고르기]`);
  add('질문 페이지의 바꿔 사기 값', String.raw`나머지 줄이 \[[\d,]+원에 바꿔 사기\]처럼`, `나머지 줄이 [${won(hero.opts[1].px)}에 바꿔 사기]처럼`);
  add('첫 화면 답의 가능성', String.raw`값이 곧 가능성입니다\([\d,]+원이면 \d+%,`, `값이 곧 가능성입니다(${won(top.px)}이면 ${Math.round(top.px / 100)}%,`);
  // 답마다 이름 아래에 적는 글 (js/views.js pdWho): 첫 화면 카드의 처음 두 답 그대로
  const who = (o) => `${o.name} 「${V.pdWho(hero, o).replace(/<[^>]+>/g, '')}」`;
  add('첫 화면 답마다 누가 그렇게 답했는지', String.raw`이번 주 누가 그렇게 답했는지 적습니다: .+?\(\x60js`, `이번 주 누가 그렇게 답했는지 적습니다: ${hero.opts.slice(0, 2).map(who).join(', ')}(\x60js`);
  // 첫 화면 '브랜드 주식' 첫 줄의 종목 (종목 화면 아래 버튼 이름)
  const first = V.leaderPicks()[0];
  if (first) {
    add('브랜드 주식 첫 줄의 사기 버튼 (표)', String.raw`\[가상 돈으로 .+? 사 보기\]`, `[가상 돈으로 ${first.name} 사 보기]`);
    add('브랜드 주식 첫 줄의 사기 버튼 (둘러보기)', String.raw`\*\*가상 돈으로 .+? 사 보기\*\*`, `**가상 돈으로 ${first.name} 사 보기**`);
  }
  const strip = PD.strip(hero.q, hero.mi, hero.T, 6).map((x) => (x.names && x.names.length ? x.names.join('·') : '측정 없음'));
  add('사실 예의 AI (첫 화면 카드)', String.raw`예: [^‘]+의 ‘`, `예: ${ai}의 ‘`);
  add('사실 예의 지난 첫 답 (첫 화면 카드)', String.raw`’ 첫 답은 [^.]+\.`, `’ 첫 답은 ${strip.join(' → ')}.`);
}

// 배당 예: 지난 측정에서 AI 첫 답이 가장 많은 종목
const firstSlots = (cat) => {
  let n = 0;
  for (const q of PD.questions) if (q.cat === cat) for (let mi = 0; mi < N_AI; mi++) if (PD.firstAt(q, mi, LAST)) n++;
  return n;
};
const div = [...M.stockById.values()].map((s) => ({ s, k: M.firstCount(s, LAST), d: M.dividend(s, LAST) }))
  .filter((x) => x.k > 0).sort((a, b) => b.k - a.k || b.d - a.d || a.s.name.localeCompare(b.s.name))[0];
if (div) add('배당 예 (첫 답이 가장 많은 종목)', String.raw`[^\s(,]+(?: [^\s(,]+)*[은는] [\d,]+번 중 [\d.]+번이라 1주당 [\d,]+원`, `${josa(div.s.name, '은', '는')} ${num(firstSlots(div.s.cat))}번 중 ${num(div.k)}번이라 1주당 ${won(div.d)}`);

// AI 변덕 지수 (vixSeries, vixByAi, vixByCat, vixMarket, vixNameShifts)
const vs = PD.vixSeries(LAST);
if (vs.length >= 2) {
  const vNow = vs[vs.length - 1], vPrev = vs[vs.length - 2];
  const others = vs.slice(0, -1).map((x) => x.v);
  const hi = vNow.v > Math.max(...others) ? '최고' : vNow.v < Math.min(...others) ? '최저' : '';
  const d = Math.round((vNow.v - vPrev.v) * 10) / 10;
  const chg = d > 0 ? `▲${v1(d)}` : d < 0 ? `▼${v1(-d)}` : '변동 없음';
  add('AI 변덕 지수', String.raw`\d+월 \d+일 주 \d+\.\d\([\d,]+쌍 중 [\d,]+쌍, (?:[▲▼]\d+\.\d|변동 없음)(?:, \d+주 최[고저])?\)`,
    `${wd(vNow.w)} 주 ${v1(vNow.v)}(${num(vNow.n)}쌍 중 ${num(vNow.ch)}쌍, ${chg}${hi ? `, ${vs.length}주 ${hi}` : ''})`);
  add('지수 그래프 주 수', String.raw`\d+주 그래프`, `${vs.length}주 그래프`);
}
const ais = PD.vixByAi(LAST).slice().sort((a, b) => b.v - a.v || a.mi - b.mi);
if (ais.length) add('AI별 지수 (높은 곳 ~ 낮은 곳)', String.raw`AI별 [^~]+? \d+\.\d ~ [^,]+? \d+\.\d(?=, 업종별)`, `AI별 ${V.aiName(ais[0].mi)} ${v1(ais[0].v)} ~ ${V.aiName(ais[ais.length - 1].mi)} ${v1(ais[ais.length - 1].v)}`);
const cats = PD.vixByCat(LAST).slice().sort((a, b) => b.v - a.v || a.cat.localeCompare(b.cat));
const catName = (k) => (M.catByKey.get(k) || {}).name || k;
if (cats.length) {
  add('업종별 지수 (높은 곳 ~ 낮은 곳)', String.raw`업종별 [^~]+? \d+\.\d ~ [^.]+? \d+\.\d(?=\.)`, `업종별 ${catName(cats[0].cat)} ${v1(cats[0].v)} ~ ${catName(cats[cats.length - 1].cat)} ${v1(cats[cats.length - 1].v)}`);
  add('지수 페이지 업종 수', String.raw`업종 \d+곳 막대`, `업종 ${cats.length}곳 막대`);
}
const fut = PD.vixMarket(PD.NEXT);
if (fut) add('지수 선물 값', String.raw`오른다 [\d,]+원·내린다 [\d,]+원`, `오른다 ${won(fut.opts[0].px)}·내린다 ${won(fut.opts[1].px)}`);
const ns = PD.vixNameShifts(LAST);
if (ns && ns.ex) add('이름이 겹치는 답으로 바뀐 쌍', String.raw`\d+월 \d+일 주에 바뀐 [\d,]+쌍 가운데 [\d,]+쌍은 '[^']+' → '[^']+'처럼`, `${asOf} 주에 바뀐 ${num(now.ch)}쌍 가운데 ${num(ns.n)}쌍은 '${ns.ex[0]}' → '${ns.ex[1]}'처럼`);

// 순위표에 안 보이는 사실 (reportFacts)
add('사실 줄의 주와 크기', String.raw`\(\d+월 \d+일 주, 질문 [\d,]+개 × AI \d+곳\)`, `(${asOf} 주, 질문 ${num(nq)}개 × AI ${N_AI}곳)`);
add('사실 3가지 머리', String.raw`## 순위표에는 안 보이는 사실 \d+가지 \(\d+월 \d+일 주\)`, `## 순위표에는 안 보이는 사실 3가지 (${asOf} 주)`);
add('사실 3가지 첫 줄', String.raw`질문 [\d,]+개의 AI \d+곳 답을`, `질문 ${num(nq)}개의 AI ${N_AI}곳 답을`);
const first = V.reportFacts().find((f) => f.key === 'first');
if (first) {
  add('업종 1위가 첫 답인 비율 (사실 줄)', String.raw`업종 1위가 첫 답인 답은 \d+%뿐`, `업종 1위가 첫 답인 답은 ${pct(first.hit, first.na)}%뿐`);
  add('업종 1위가 첫 답인 비율 (자세히)', String.raw`업종 1위가 첫 번째인 답은 [\d,]+개 중 [\d,]+개\(\d+%\)뿐`, `업종 1위가 첫 번째인 답은 ${num(first.na)}개 중 ${num(first.hit)}개(${pct(first.hit, first.na)}%)뿐`);
  const p = first.pick;
  if (p && p.ld && p.top) {
    add('1위와 첫 번째 답 예', String.raw`1위 .+?[은는] AI 답 [\d,]+개에서 첫 번째 [\d.]+번, .+?[은는] [\d.]+번\.`,
      `1위 ${josa(p.ld.name, '은', '는')} AI 답 ${num(p.n)}개에서 첫 번째 ${num(p.lf)}번, ${josa(p.top.s.name, '은', '는')} ${num(p.top.k)}번.`);
    add('1위와 첫 번째 답 예의 배당', String.raw`배당도 .+? 1주 [\d,]+원, .+? [\d,]+원입니다`, `배당도 ${p.top.s.name} 1주 ${won(M.dividend(p.top.s, LAST))}, ${p.ld.name} ${won(M.dividend(p.ld, LAST))}입니다`);
  }
}

// 오늘의 5문제: 바로 전 주까지의 답으로 마지막 주 답을 맞힘
add('오늘의 5문제 주 (자세히)', String.raw`\d+월 \d+일 주까지의 답만 보고 \d+월 \d+일 주 답을 고르면`, `${wd(LAST - 1)} 주까지의 답만 보고 ${asOf} 주 답을 고르면`);
add('오늘의 5문제 주 (둘러보기)', String.raw`\d+월 \d+일 주까지의 답만 보고 고르면, \d+월 \d+일 주에`, `${wd(LAST - 1)} 주까지의 답만 보고 고르면, ${asOf} 주에`);
// 다음 주 시장: 다음 일요일 측정, 그다음 월요일 정산
add('둘러보기 정산일', String.raw`\d+월 \d+일 월요일 측정 결과로 정산`, `${dayAfter(DATA.weeks[LAST], 8)} 월요일 측정 결과로 정산`);
const allSix = PD.questions.filter((q) => Array.from({ length: N_AI }, (_, mi) => PD.market(q, mi, PD.NEXT)).every(Boolean)).length;
add('AI 6곳 시장이 있는 질문 수', String.raw`질문 페이지 [\d,]+개 가운데 [\d,]+개에 AI \d+곳의 다음 주 시장이(?:\(새 질문 [\d,]+개는 같은 AI를 3번 재면 열림\))?`,
  `질문 페이지 ${num(nq)}개 가운데 ${num(allSix)}개에 AI ${N_AI}곳의 다음 주 시장이${nq > allSix ? `(새 질문 ${num(nq - allSix)}개는 같은 AI를 3번 재면 열림)` : ''}`);
add('시장이 있는 질문 페이지 수 (표)', String.raw`질문 페이지 [\d,]+개,`, `질문 페이지 ${num(allSix)}개,`);

// 지난 주로 연습 (practiceStart)
const pw = V.practiceWeeks();
const ps = V.weekDate(M.weeks[V.practiceStart()]);
add('연습 주 수 (둘러보기)', String.raw`지난 \d+주로 1분 연습`, `지난 ${pw}주로 1분 연습`);
add('연습 주 수 (이 증시에만 있는 것 표)', String.raw`지난 \d+주로 연습`, `지난 ${pw}주로 연습`);
add('연습 주 수 (서버판 표)', String.raw`지난 \d+주 연습`, `지난 ${pw}주 연습`);
add('연습 시작 주', String.raw`\d+월 \d+일 주로 돌아가`, `${ps} 주로 돌아가`);
// 둘러보기 예로 든 종목 화면의 '샀다면' 날(그 종목에 처음 값이 생긴 주 = 차트 첫 점)
const tour = M.stockById.get('services-restaurant-brands:맘스터치');
if (tour) add("종목 화면 '샀다면' 날", String.raw`\d+월 \d+일에 100만 원어치 샀다면`, `${V.weekDate(M.weeks.find((_, w) => M.price(tour, w) != null))}에 100만 원어치 샀다면`);

// AI끼리 따라가는 답 (PD.spread): 지난주 다른 AI 몇 곳이 먼저 말했는지로 나눈 다음 주 비율, 첫 화면 '이번 주 따라갈 답'의 첫째
const sp = PD.spread();
const sb = sp.bins.filter((b) => b.n >= 50);
if (sb.length >= 3) {
  const sr = (b) => Math.round((b.win / b.n) * 100);
  const top = sb[sb.length - 1];
  add('따라가는 답 (둘째 문단)', String.raw`이렇게 다른 AI \d+곳이 모두 먼저 말한 브랜드는 아직 말하지 않은 AI도 다음 주 \d+%가 먼저 말했고, 아무도 말하지 않은 브랜드는 \d+%였습니다\(GenRank\.com 주간 비교 \d+번, \(질문, AI, 브랜드\) [\d,]+건`,
    `이렇게 다른 AI ${top.k}곳이 모두 먼저 말한 브랜드는 아직 말하지 않은 AI도 다음 주 ${sr(top)}%가 먼저 말했고, 아무도 말하지 않은 브랜드는 ${sr(sb[0])}%였습니다(GenRank.com 주간 비교 ${sp.weeks}번, (질문, AI, 브랜드) ${num(sp.n)}건`);
  // 지난주에 실제로 따라간 예 (PD.spreadCase, 첫 화면 '지난주에 실제로 따라간 답'과 같은 것)
  const cs = PD.spreadCase(LAST);
  if (cs) {
    const ai = DATA.models[cs.mi].name;
    add('지난주에 따라간 예', String.raw`\d+월 \d+일 주 ‘[^’]+’에 다른 AI \d+곳은(?: 모두)? .+?, .+?만 .+?[을를] 먼저 말했습니다\. 그때까지의 답으로 매긴 '다음 주 .+?[은는] .+?'의 값은 [\d,]+원\. \d+월 \d+일 주, .+?도 .+?[을를] 먼저 말해 1만 원이 됐습니다`,
      `${wd(LAST - 1)} 주 ‘${cs.q.text}’에 다른 AI ${cs.k}곳은${cs.k === N_AI - 1 ? ' 모두' : ''} ${cs.o.name}, ${ai}만 ${josa(cs.now.join('·'), '을', '를')} 먼저 말했습니다. 그때까지의 답으로 매긴 '다음 주 ${josa(ai, '은', '는')} ${cs.o.name}'의 값은 ${won(cs.o.px)}. ${wd(LAST)} 주, ${ai}도 ${josa(cs.o.name, '을', '를')} 먼저 말해 1만 원이 됐습니다`);
  }
  add('따라가는 답 (표)', String.raw`다른 AI \d+곳이 먼저 말한 브랜드 \d+%, 아무도 안 말한 브랜드 \d+%`, `다른 AI ${top.k}곳이 먼저 말한 브랜드 ${sr(top)}%, 아무도 안 말한 브랜드 ${sr(sb[0])}%`);
  // 다른 AI가 2곳뿐이면 업종 카드의 '값이 이렇게 나온 까닭'에 (js/views.js pdSpread)
  const two = sp.bins.find((b) => b.k === 2);
  if (two) add('업종 카드의 따라가는 답 비율', String.raw`「다른 AI 2곳은 이번 주 ○○부터 말했어요\. … 따라 말한 비율은 \d+%예요」`, `「다른 AI 2곳은 이번 주 ○○부터 말했어요. … 따라 말한 비율은 ${sr(two)}%예요」`);
  for (const b of sp.bins) add(`따라가는 답 표 (${b.k}곳)`, String.raw`\| ${b.k}곳 \| [\d,]+ \| [\d,]+ \(\d+%\) \|`, `| ${b.k}곳 | ${num(b.n)} | ${num(b.win)} (${Math.round((b.win / b.n) * 100)}%) |`);
  // 지난주 기록(PD.spreadRecord): 마지막 측정 전의 답만으로 고른 따라갈 답이 실제로 맞았는지
  const rec = PD.spreadRecord(LAST);
  const rt = rec && [...rec.bins].reverse().find((b) => b.n >= 10);
  const any = Math.round((sp.bins.reduce((x, y) => x + y.win, 0) / sp.n) * 100); // 화면의 '아무 브랜드나 골랐다면 N%'와 같은 셈
  if (rec && rec.n && rt) {
    add('따라가는 답 지난주 기록', String.raw`\d+월 \d+일 주 측정 전의 답만 보고 고른 '따라갈 답'은 [\d,]+개 가운데 [\d,]+개\(\d+%\)가 맞았고, 아무 브랜드나 고르면 \d+%입니다`,
      `${wd(LAST)} 주 측정 전의 답만 보고 고른 '따라갈 답'은 ${num(rec.n)}개 가운데 ${num(rec.win)}개(${Math.round((rec.win / rec.n) * 100)}%)가 맞았고, 아무 브랜드나 고르면 ${any}%입니다`);
    add('따라가는 답 지난주 기록 (가장 많이 몰린 답)', String.raw`지난주에는 다른 AI \d+곳(?: 모두가|이) 먼저 말한 답 [\d,]+개 가운데 [\d,]+개가 맞았습니다`,
      `지난주에는 다른 AI ${rt.k}곳${rt.k === N_AI - 1 ? ' 모두가' : '이'} 먼저 말한 답 ${num(rt.n)}개 가운데 ${num(rt.win)}개가 맞았습니다`);
  }
  // 첫 화면 '이번 주 따라갈 답' 첫째 (spreadList는 맨 위 질문과 같은 시장을 뺍니다)
  const ex = V.spreadList(Math.min(3, top.k), 1)[0];
  if (ex) add('이번 주 따라갈 답 (첫째)', String.raw`\[[^\]]+ [\d,]+원\]처럼 바로 삽니다`, `[${ex.o.name} ${won(ex.o.px)}]처럼 바로 삽니다`);
  const sc = PD.spreadCalib();
  const cb = sc.bins[top.k];
  if (cb && cb.n) add('따라가는 답 값 검사', String.raw`지난 \d+주 다른 AI \d+곳이 먼저 말한 보기는 평균 [\d,]+원, 실제로 \d+%가 맞았습니다\([\d,]+건`,
    `지난 ${sc.weeks}주 다른 AI ${top.k}곳이 먼저 말한 보기는 평균 ${won(Math.round(cb.px / cb.n))}, 실제로 ${Math.round((cb.win / cb.n) * 100)}%가 맞았습니다(${num(cb.n)}건`);
}

if (process.argv.includes('--json')) process.stdout.write(JSON.stringify(out));
else for (const f of out) console.log(`${f.label}\n  ${f.want}`);
