// 종목 검색이 맞게 찾는지 (브라우저 없이): node --test tests/search_unit.mjs
// 모든 브랜드·업종 이름을 한 글자씩 쳐 나가는 동안(한글 자판으로 칠 때 화면에 보이는 중간 글자까지) 그 이름이 결과에서 빠지지 않는지 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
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
const CFG = require('../js/config.js');
const Engine = require('../js/engine.js');
const Views = require('../js/views.js');
const DATA = load('data/market.js', 'MARKET_DATA');
const M = Engine.createMarket(DATA, CFG);
const V = Views.create({ DATA, CFG, E: Engine, M, root: './' });
const LAST = M.last;

// 한글 자판(두벌식)으로 칠 때 화면에 잠깐 보이는 글자들
const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const JUNG_FIRST = { 9: 8, 10: 8, 11: 8, 14: 13, 15: 13, 16: 13, 19: 18 };
const CHO_TO_JONG = { 0: 1, 1: 2, 2: 4, 3: 7, 5: 8, 6: 16, 7: 17, 9: 19, 10: 20, 11: 21, 12: 22, 14: 23, 15: 24, 16: 25, 17: 26, 18: 27 };
const JONG_SPLIT = { 3: [1, 9], 5: [4, 12], 6: [4, 18], 9: [8, 0], 10: [8, 6], 11: [8, 7], 12: [8, 9], 13: [8, 16], 14: [8, 17], 15: [8, 18], 18: [17, 9] };
const COMPOUND = Object.fromEntries(Object.entries(JONG_SPLIT).map(([k, [a, b]]) => [`${a},${b}`, Number(k)]));
const dec = (ch) => { const c = ch.charCodeAt(0) - 0xac00; return c >= 0 && c < 11172 ? [Math.floor(c / 588), Math.floor((c % 588) / 28), c % 28] : null; };
const comp = (a, b, c) => String.fromCharCode(0xac00 + (a * 21 + b) * 28 + c);
const SKIP = /[\s·.,\-_'’&()+/]/;

// 이름을 처음부터 쳐 나갈 때의 검색 칸 글자들 (각 글자의 중간 상태 포함)
function typing(name) {
  const t = [...name].filter((ch) => !SKIP.test(ch));
  const out = [];
  for (let k = 0; k < t.length; k++) {
    const pre = t.slice(0, k).join('');
    const d = dec(t[k]);
    if (!d) { out.push(pre + t[k]); continue; }
    const [cho, jung, jong] = d;
    out.push(pre + CHO[cho]);
    if (JUNG_FIRST[jung] != null) out.push(pre + comp(cho, JUNG_FIRST[jung], 0));
    out.push(pre + comp(cho, jung, 0));
    if (jong) {
      if (JONG_SPLIT[jong]) out.push(pre + comp(cho, jung, JONG_SPLIT[jong][0]));
      out.push(pre + comp(cho, jung, jong));
    }
    // 다음 글자의 첫 자음이 아직 이 글자의 받침으로 붙어 보이는 순간 ('서' + ㅇ → '성', '달' + ㄱ → '닭')
    const nd = k + 1 < t.length ? dec(t[k + 1]) : null;
    if (nd) {
      if (!jong && CHO_TO_JONG[nd[0]] != null) out.push(pre + comp(cho, jung, CHO_TO_JONG[nd[0]]));
      else if (jong && COMPOUND[`${jong},${nd[0]}`] != null) out.push(pre + comp(cho, jung, COMPOUND[`${jong},${nd[0]}`]));
    }
  }
  return out;
}

const found = (q, pick) => {
  const r = V.searchAll(q, 1e6);
  return !!r && (r.stocks.some((x) => pick(x)) || r.cats.some((x) => pick(x)));
};

test('모든 종목: 한 글자씩 쳐 나가는 동안(중간 글자 포함) 결과에서 빠지지 않음', () => {
  const miss = [];
  let n = 0;
  for (const s of DATA.stocks) {
    for (const q of typing(s.name)) {
      n++;
      const r = V.searchAll(q, 1e6);
      if (!r || !r.stocks.some((x) => x.s === s)) miss.push(`${s.name} ← ${q}`);
    }
  }
  assert.ok(n > 5000, `시험한 글자 수 ${n}`);
  assert.deepEqual(miss.slice(0, 10), [], `${miss.length}개 빠짐`);
});

test('모든 업종: 쳐 나가는 동안 업종 결과에 나옴 (업종은 3개까지라 맞는 업종이 3개 이하일 때)', () => {
  const miss = [];
  for (const c of DATA.categories) {
    for (const q of typing(c.name)) {
      const r = V.searchAll(q, 1e6);
      if (r.cats.length < 3 && !r.cats.some((x) => x.c === c)) miss.push(`${c.name} ← ${q}`);
    }
  }
  assert.deepEqual(miss.slice(0, 10), [], `${miss.length}개 빠짐`);
});

test('이름 전체를 적으면 그 이름(같은 이름이 여러 업종에 있으면 그중 하나)이 맨 위, 맞은 자리는 이름 전체(앞뒤 기호 빼고)', () => {
  const bad = [];
  const fold = (x) => [...x].filter((ch) => !SKIP.test(ch)).join('').toLowerCase();
  for (const s of DATA.stocks) {
    const r = V.searchAll(s.name);
    const top = r.stocks[0];
    if (fold(top.s.name) !== fold(s.name)) bad.push(`${s.name} → 맨 위 ${top.s.name}`);
    const me = V.searchAll(s.name, 1e6).stocks.find((x) => x.s === s);
    const chars = [...s.name].map((ch, i) => [ch, i]).filter(([ch]) => !SKIP.test(ch));
    if (!me || me.m[0] !== chars[0][1] || me.m[1] !== chars[chars.length - 1][1] + 1) bad.push(`${s.name} 자리 ${me && me.m}`);
  }
  assert.equal(bad.length, 0, bad.slice(0, 10).join(' / '));
});

test('첫 자음만, 띄어쓰기·대소문자·기호 무시', () => {
  const hangulOnly = DATA.stocks.filter((s) => /^[가-힣]+$/.test(s.name));
  assert.ok(hangulOnly.length > 100);
  const bad = hangulOnly.filter((s) => !found([...s.name].map((ch) => CHO[dec(ch)[0]]).join(''), (x) => x.s === s));
  assert.equal(bad.length, 0, bad.map((s) => s.name).slice(0, 10).join(', '));
  const spaced = DATA.stocks.filter((s) => /\s/.test(s.name));
  assert.ok(spaced.length > 10);
  for (const s of spaced) {
    assert.ok(found(s.name.replace(/\s+/g, ''), (x) => x.s === s), `띄어쓰기 없이: ${s.name}`);
    assert.ok(found(s.name.split('').join(' '), (x) => x.s === s), `한 글자씩 띄워서: ${s.name}`);
  }
  for (const s of DATA.stocks.filter((x) => /[A-Za-z]/.test(x.name))) {
    assert.ok(found(s.name.toUpperCase(), (x) => x.s === s), `대문자: ${s.name}`);
    assert.ok(found(s.name.toLowerCase(), (x) => x.s === s), `소문자: ${s.name}`);
  }
});

test('맞는 것이 없으면 빈 결과, 빈 칸이면 null', () => {
  assert.equal(V.searchAll(''), null);
  assert.equal(V.searchAll('   '), null);
  const r = V.searchAll('qqqzzzxxx');
  assert.equal(r.stocks.length + r.cats.length, 0);
});

test('순서: 이름이 똑같은 것 → 앞부분부터 맞는 것 → 가운데에서 맞는 것, 같은 단계 안에서는 지금 살 수 있는 것 먼저', () => {
  let checked = 0;
  for (const s of DATA.stocks.slice(0, 300)) {
    const q = s.name.slice(0, 2);
    if (q.length < 2 || SKIP.test(q)) continue;
    const r = V.searchAll(q, 1e6).stocks;
    for (let i = 1; i < r.length; i++) assert.ok(r[i - 1].tier <= r[i].tier, `${q}: 단계가 뒤섞임`);
    for (const tier of [0, 1, 2]) {
      const listed = r.filter((x) => x.tier === tier).map((x) => M.isListed(x.s, LAST));
      const firstNo = listed.indexOf(false);
      if (firstNo >= 0) assert.ok(listed.lastIndexOf(true) < firstNo, `${q}: ${tier}단계에서 살 수 없는 종목이 먼저`);
    }
    assert.ok(r.every((x) => (x.tier === 2) === (x.m[0] > [...x.s.name].findIndex((ch) => !SKIP.test(ch)))), `${q}: 단계 표시가 자리와 다름`);
    checked++;
  }
  assert.ok(checked > 150, `확인한 검색어 ${checked}개`);
  // 이름이 똑같은 것은 맨 앞
  for (const name of ['쿠팡', '토스', '우리', 'YouTube']) {
    if (!DATA.stocks.some((s) => s.name === name)) continue;
    assert.equal(V.searchAll(name).stocks[0].s.name, name);
  }
});

test('검색 결과 화면 조각: 맞은 부분을 <mark>로, 이름의 특수문자는 그대로 글자로', () => {
  const ctx = V.guestCtx();
  const s = DATA.stocks.find((x) => /[+&]/.test(x.name)) || DATA.stocks[0];
  const { html, say } = V.searchResults(ctx, s.name);
  assert.match(html, /<mark>/);
  assert.ok(!/<mark>[^<]*<(?!\/mark)/.test(html), 'mark 안에 다른 태그 없음');
  assert.match(say, /종목 \d+개/);
  const none = V.searchResults(ctx, 'qqqzzzxxx');
  assert.match(none.html, /맞는 브랜드나 업종이 없어요/);
  const hint = V.searchResults(ctx, '');
  assert.match(hint.html, /첫 자음만 적어도 돼요/);
  // 안내의 예시가 실제로 찾아지는지
  const m = hint.html.match(/돼요\. ([ㄱ-ㅎ]+)만 적으면 ([가-힣]+)[이가] 나와요/);
  assert.ok(m, hint.html);
  assert.ok(found(m[1], (x) => x.s && x.s.name === m[2]), `예시 ${m[1]} → ${m[2]}`);
  assert.ok(!/<script/i.test(V.searchResults(ctx, '<script>').html));
});

// 이름 뒤 조사 (views.js josa): 한글은 받침으로, 영문·숫자는 읽는 소리로, '으로'는 ㄹ 받침이면 '로'
test('이름 뒤 조사가 읽는 소리에 맞음', () => {
  const has = (w, a, b) => w + V.josa(w, a, b);
  assert.deepEqual(['하녀', '기생충', '서울', 'TVING', 'Netflix', 'KT', 'SBS', 'IBM', 'Mail', 'G7', 'Python 3', '환경운동연합', '폭설 (미스터리 영화)'].map((w) => has(w, '으로', '로')),
    ['하녀로', '기생충으로', '서울로', 'TVING으로', 'Netflix로', 'KT로', 'SBS로', 'IBM으로', 'Mail로', 'G7로', 'Python 3으로', '환경운동연합으로', '폭설 (미스터리 영화)로']);
  assert.deepEqual(['GPT-6 Luna', 'Naver AI Briefing', 'Claude Haiku 5.5', 'Gemini 3.5 Flash-Lite', 'Google AI Overviews', 'Naver AI Tab'].map((w) => has(w, '은', '는')),
    ['GPT-6 Luna는', 'Naver AI Briefing은', 'Claude Haiku 5.5는', 'Gemini 3.5 Flash-Lite는', 'Google AI Overviews는', 'Naver AI Tab은']);
});
