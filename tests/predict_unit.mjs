// 다음 주 AI의 답 맞히기(js/predict.js): 값과 정산을 지어낸 기록으로 확인합니다.
//   node --test tests/predict_unit.mjs   (npm run test:predict)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Predict = require('../js/predict.js');

// 이 기기 저장소 흉내
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const WEEKS = ['2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22', '2026-11-29', '2026-12-06', '2026-12-13', '2026-12-20'];
const MODELS = [{ id: 'ai/a', name: 'A' }, { id: 'ai/b', name: 'B' }, { id: 'ai/c', name: 'C' }];
const E = [{ id: 'c1:x', name: 'X' }, { id: 'c1:y', name: 'Y' }, { name: 'Z' }, { id: 'c1:w', name: 'W' }];
// 0=X, 1=Y, 2=Z(종목 아님), 3=W, -1=상위 10개 밖, null=재지 않음, [0,1]=함께 1번째
function setup(rows, weeks = WEEKS) {
  const q = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E, m: rows } };
  const DATA = { models: MODELS, questions: [q] };
  const M = { weeks, last: weeks.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  return { P: Predict.create({ DATA, M }), q };
}
const steady = [0, 0, 0, 0, 0, 0, 0, 0, 0];

test('값은 100원 단위, 100원~9,900원이고 모두 더하면 1만 원', () => {
  const { P, q } = setup([[0, 1, 0, 3, 0, 1, -1, 0, 1], [1, 1, 1, 1, 0, 1, 1, 1, 1], steady]);
  for (let mi = 0; mi < MODELS.length; mi++) {
    for (const T of [5, 8, 9]) {
      const mk = P.market(q, mi, T);
      assert.ok(mk, `시장이 열려야 함 (AI ${mi}, 주 ${T})`);
      const sum = mk.opts.reduce((a, o) => a + o.px, 0);
      assert.equal(sum, 10000);
      for (const o of mk.opts) {
        assert.equal(o.px % 100, 0);
        assert.ok(o.px >= 100 && o.px <= 9900, `${o.name} ${o.px}`);
      }
      assert.equal(mk.opts[mk.opts.length - 1].k, 'x', '마지막 보기는 다른 답');
    }
  }
});

test('목표 주와 그 뒤의 답은 값에 쓰지 않음 (지난주 시장으로 해 보기에서 정답을 미리 보지 않게)', () => {
  const a = setup([[0, 1, 0, 1, 0, 1, 0, 1, 0], steady, steady]);
  const b = setup([[0, 1, 0, 1, 0, 1, 0, 1, 3], steady, [0, 0, 0, 0, 0, 0, 0, 0, 1]]);
  const pa = a.P.market(a.q, 0, 8).opts.map((o) => [o.k, o.px]);
  const pb = b.P.market(b.q, 0, 8).opts.map((o) => [o.k, o.px]);
  assert.deepEqual(pa, pb);
});

test("지난주 '다른 답'의 이름: 상위 10개 이름과 겹치면 붙이지 않음 (보기와 헷갈리지 않게)", () => {
  const rows = [[0, 1, 0, 1, 0, 1, 0, 1, -1], steady, steady];
  const make = (name) => {
    const q = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [{ model: 'ai/a', brands: [{ name, rank: 1 }] }], first: { e: E, m: rows } };
    const M = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
    return { P: Predict.create({ DATA: { models: MODELS, questions: [q] }, M }), q };
  };
  const a = make('Q');
  assert.equal(a.P.market(a.q, 0, 9).opts.at(-1).incl, 'Q');
  assert.deepEqual(a.P.strip(a.q, 0, 9, 1)[0].names, ['Q']);
  const b = make('Y (특별판)');
  assert.equal(b.P.market(b.q, 0, 9).opts.at(-1).incl, undefined);
  assert.equal(b.P.strip(b.q, 0, 9, 1)[0].out, false);
});

test('최근 답일수록 무겁게: 6주 X 뒤 2주 Y면 Y가 더 비쌈', () => {
  const { P, q } = setup([[0, 0, 0, 0, 0, 0, 1, 1, null], [-1, -1, -1, -1, -1, -1, -1, -1, null], [-1, -1, -1, -1, -1, -1, -1, -1, null]]);
  const mk = P.market(q, 0, 8);
  const px = Object.fromEntries(mk.opts.map((o) => [o.name, o.px]));
  assert.ok(px.Y > px.X, JSON.stringify(px));
});

test('다른 AI들이 지난주 먼저 말한 답에도 값이 붙음', () => {
  const { P, q } = setup([steady, [3, 3, 3, 3, 3, 3, 3, 3, 3], [3, 3, 3, 3, 3, 3, 3, 3, 3]]);
  const mk = P.market(q, 0, 9);
  const w = mk.opts.find((o) => o.name === 'W');
  assert.ok(w && w.px >= 1000, JSON.stringify(mk.opts));
});

test('그 AI를 잰 주가 3주보다 적으면 시장을 열지 않음', () => {
  const { P, q } = setup([[null, null, null, null, null, null, null, 0, 0], steady, steady]);
  assert.equal(P.market(q, 0, 9), null);
  assert.ok(P.market(q, 1, 9));
});

test('정산: 맞힌 보기 1만 원, 함께 1번째면 나눠 받음, 보기 밖이면 다른 답, 재지 않았으면 돌려받음(null)', () => {
  const { P, q } = setup([[0, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 0, 0, [0, 1]], [0, 0, 0, 0, 0, 0, 0, 0, 2]]);
  const opts = ['c1:x', 'c1:y'];
  assert.deepEqual(P.settle(q, 0, 8, opts).pay, { 'c1:y': 10000 });
  assert.deepEqual(P.settle(q, 1, 8, opts).pay, { 'c1:x': 5000, 'c1:y': 5000 });
  assert.deepEqual(P.settle(q, 2, 8, opts).pay, { x: 10000 }, 'Z는 보기에 없어 다른 답이 맞음');
  const { P: P2, q: q2 } = setup([[0, 0, 0, 0, 0, 0, 0, 0, null], steady, steady]);
  assert.equal(P2.settle(q2, 0, 8, opts), null);
  const { P: P3, q: q3 } = setup([[0, 0, 0, 0, 0, 0, 0, 0, -1], steady, steady]);
  assert.deepEqual(P3.settle(q3, 0, 8, opts).pay, { x: 10000 });
});

test('첫 번째 답이 바뀐 비율: 겹치는 답이 하나도 없을 때만 바뀜, 상위 10개 밖끼리는 같다고 셈', () => {
  const { P } = setup([
    [0, 0, 0, 0, 0, 0, 0, 0, 1], // 바뀜
    [0, 0, 0, 0, 0, 0, 0, [0, 1], 1], // 겹침 → 안 바뀜
    [0, 0, 0, 0, 0, 0, 0, -1, -1], // 둘 다 밖 → 안 바뀜
  ]);
  assert.deepEqual(P.churn(8), { n: 3, ch: 1, share: 1 / 3 });
  const span = P.churnSpan(1, 8);
  assert.equal(span.n, 24);
  assert.equal(span.ch, 1 + 1); // 7→8 의 AI 0, 6→7 의 AI 2(0 → 밖)
});

test('고르기는 다음 주 시장만, 다시 고르면 바뀌고, 데이터가 그 주까지 들어오면 정산', () => {
  store.clear();
  const rows = [[0, 1, 0, 1, 0, 1, 0, 1, 0], steady, steady];
  const { P } = setup(rows);
  const mk = P.market(P.bySlug.get('q1'), 0, P.NEXT);
  const y = mk.opts.find((o) => o.k === 'c1:y');
  assert.ok(P.choose('q1', 0, 'c1:x'));
  assert.ok(P.choose('q1', 0, 'c1:y'), '같은 시장을 다시 고르면 바꿈');
  let mine = P.mine();
  assert.equal(mine.length, 1);
  assert.equal(mine[0].state, 'wait');
  assert.equal(mine[0].pick.px, y.px);
  assert.equal(mine[0].pick.w, '2026-12-27');
  // 다음 주 데이터가 들어옴: AI 0이 Y를 먼저 말함
  const weeks2 = WEEKS.concat('2026-12-27');
  const { P: P2 } = setup(rows.map((r, i) => r.concat(i === 0 ? 1 : 0)), weeks2);
  mine = P2.mine();
  assert.equal(mine[0].state, 'win');
  assert.equal(mine[0].got, 10000);
  assert.equal(mine[0].pnl, 10000 - y.px);
  assert.ok(P2.cancel('q1', 0) === false, '지난 주 예측은 다음 주 시장이 아니라 취소되지 않음');
});

test('답이 이어지는 정도: 3주 연속 같은 답 → 다음 주, 바뀐 답 → 원래대로/그대로/또 다른 답', () => {
  const { P } = setup([
    [0, 0, 0, 0, 1, 0, 1, 1, 3], // 3주 연속(0,0,0)이 다음 주 0, 0,0,0 → 1(끊김), 바뀜 4번
    [-1, -1, -1, -1, -1, -1, -1, -1, -1], // '다른 답'만 이어진 것은 3주 연속에 넣지 않음
    [null, 0, 0, 0, 0, null, 0, 0, 0], // 재지 않은 주가 끼면 그 묶음은 세지 않음
  ]);
  const s = P.streaks();
  // AI 0: 3주 연속 묶음 (0,0,0)→0 [w=3], (0,0,0)→1 [w=4]. AI 2: (0,0,0)→0 [w=4]
  assert.equal(s.s3, 3);
  assert.equal(s.s3same, 2);
  // AI 0의 바뀜: 0→1 뒤 0(원래대로), 1→0 뒤 1(원래대로), 0→1 뒤 1(그대로), 1→3 은 다음 주가 없어 안 셈
  assert.deepEqual({ ch: s.ch, back: s.back, stay: s.stay, other: s.other }, { ch: 3, back: 2, stay: 1, other: 0 });
});

test('값이 맞는지 검사: 값대마다 보기 수와 맞은 수, 데이터에 미리 센 값이 있고 규칙이 같으면 그것을 씀', () => {
  const rows = [[0, 1, 0, 1, 0, 1, 0, 1, 0], [1, 1, 1, 1, 0, 1, 1, 1, 1], steady];
  const { P } = setup(rows);
  const cal = P.calibration();
  assert.equal(cal.bins.length, 10);
  assert.ok(cal.weeks >= 1);
  const n = cal.bins.reduce((a, b) => a + b.n, 0);
  const win = cal.bins.reduce((a, b) => a + b.win, 0);
  assert.ok(n > 0 && win > 0 && win <= n);
  const q = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E, m: rows } };
  const M = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const fake = { bins: Array.from({ length: 10 }, (_, i) => ({ lo: i * 1000, n: 1, win: 1 })), weeks: 99 };
  const P2 = Predict.create({ DATA: { models: MODELS, questions: [q], predictStats: { key: Predict.STATS_KEY, calibration: fake, streaks: P.streaks() } }, M });
  assert.equal(P2.calibration().weeks, 99, '미리 센 값을 씀');
  const P3 = Predict.create({ DATA: { models: MODELS, questions: [q], predictStats: { key: 'old', calibration: fake } }, M });
  assert.equal(P3.calibration().weeks, cal.weeks, '규칙이 다르면 다시 셈');
});

test('고를 수 있는 주: 평일은 다음 주, 일요일·결과 전 월요일은 그다음 주, 결과가 한 주 넘게 늦으면 멈춤', () => {
  store.clear();
  const { P } = setup([[0, 1, 0, 1, 0, 1, 0, 1, 0], [1, 1, 1, 1, 0, 1, 1, 1, 1], steady]);
  const at = (iso) => new Date(iso);
  // 데이터 마지막 주 = 12월 20일(일). 다음 주 = 12월 27일
  assert.equal(P.target(at('2026-12-22T12:00:00+09:00')), P.NEXT, '화요일');
  assert.equal(P.target(at('2026-12-26T23:59:00+09:00')), P.NEXT, '토요일 밤');
  assert.equal(P.target(at('2026-12-27T00:00:00+09:00')), P.NEXT + 1, '일요일 0시부터 그다음 주');
  assert.equal(P.target(at('2026-12-28T09:00:00+09:00')), P.NEXT + 1, '결과를 받기 전 월요일');
  assert.equal(P.target(at('2027-01-02T12:00:00+09:00')), P.NEXT + 1, '그 주 토요일까지');
  assert.equal(P.target(at('2027-01-03T00:00:00+09:00')), null, '한 주 넘게 늦으면 멈춤');
  assert.equal(P.target(at('2026-12-15T12:00:00+09:00')), P.NEXT, '시계가 데이터보다 이르면 다음 주');
  assert.equal(P.weekOf(P.NEXT + 1), '2027-01-03');
  assert.equal(P.weekIndex('2027-01-03'), P.NEXT + 1);
  assert.equal(P.weekIndex('2026-12-13'), P.LAST - 1);
  assert.equal(P.weekIndex('2026-12-01'), -1, '데이터에 없는 지난 주');
});

test('그다음 주에 건 예측은 다음 주 결과가 들어와도 기다리고, 그 주 결과로 정산', () => {
  store.clear();
  const rows = [[0, 0, 0, 0, 0, 0, 0, 0, 0], [1, 1, 1, 1, 1, 1, 1, 1, 1], steady];
  const { P } = setup(rows);
  const T = P.NEXT + 1;
  const p = P.choose('q1', 0, 'c1:x', T);
  assert.ok(p, '고를 수 있음');
  assert.equal(p.w, '2027-01-03');
  assert.equal(p.px, P.market(P.bySlug.get('q1'), 0, P.NEXT).opts.find((o) => o.k === 'c1:x').px, '값은 가진 데이터로 매긴 다음 주 시장 값');
  assert.equal(P.mine()[0].state, 'wait');
  // 12월 27일 결과가 들어옴: 아직 1월 3일 전이라 기다림
  const W2 = [...WEEKS, '2026-12-27'];
  const q2 = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E, m: rows.map((r) => [...r, r[0]]) } };
  const M2 = { weeks: W2, last: W2.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const P2 = Predict.create({ DATA: { models: MODELS, questions: [q2] }, M: M2 });
  assert.equal(P2.mine()[0].state, 'wait', '12월 27일 결과로는 정산하지 않음');
  // 1월 3일 결과까지 들어옴: X가 첫 번째 → 맞힘
  const W3 = [...W2, '2027-01-03'];
  const q3 = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E, m: rows.map((r) => [...r, r[0], r[0]]) } };
  const M3 = { weeks: W3, last: W3.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const P3 = Predict.create({ DATA: { models: MODELS, questions: [q3] }, M: M3 });
  assert.equal(P3.mine()[0].state, 'win');
  assert.equal(P3.mine()[0].got, 10000);
  // 데이터가 1월 3일을 건너뛰고 1월 10일이 들어오면 돌려받음
  const W4 = [...W2, '2027-01-10'];
  const M4 = { weeks: W4, last: W4.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const P4 = Predict.create({ DATA: { models: MODELS, questions: [q3] }, M: M4 });
  assert.equal(P4.mine()[0].state, 'void', '재지 않은 주');
  assert.equal(P.choose('q1', 0, 'c1:x', P.NEXT - 1), null, '이미 측정한 주에는 걸 수 없음');
});

test('친구와 내기: 링크 값을 검사하고, 다음 결과로 누가 맞혔는지 셈', () => {
  store.clear();
  const rows = [[0, 1, 0, 1, 0, 1, 0, 1, 0], [1, 1, 1, 1, 0, 1, 1, 1, 1], steady];
  const { P, q } = setup(rows);
  const mk = P.market(q, 0, P.NEXT);
  const friendOpt = mk.opts.find((o) => o.k === 'c1:x');
  const wk = P.weekOf(P.NEXT);
  // 친구가 보낸 링크의 값
  const qs = new URLSearchParams(P.duelParams({ m: 'ai/a', w: wk, k: 'c1:x' }));
  const d = P.duelFrom(qs, 'q1');
  assert.ok(d, '맞는 링크는 읽음');
  assert.equal(d.n, 'X');
  assert.equal(d.px, friendOpt.px);
  assert.deepEqual(d.o, mk.opts.filter((o) => o.k !== 'x').map((o) => o.k));
  // 고장 난 링크는 버림: 모르는 AI, 날짜 꼴이 아님, 그 시장에 없는 보기, 다른 질문
  assert.equal(P.duelFrom(new URLSearchParams({ vs: 'ai/zz', vw: wk, vk: 'c1:x' }), 'q1'), null);
  assert.equal(P.duelFrom(new URLSearchParams({ vs: 'ai/a', vw: '12월', vk: 'c1:x' }), 'q1'), null);
  assert.equal(P.duelFrom(new URLSearchParams({ vs: 'ai/a', vw: wk, vk: 'c1:nope' }), 'q1'), null);
  assert.equal(P.duelFrom(qs, 'q-none'), null);
  assert.ok(P.duelAdd(d));
  assert.ok(P.duelAdd(d), '같은 시장은 하나로');
  assert.equal(P.duelLoad().list.length, 1);
  // 나는 Y를 고름 → 결과 전에는 기다림
  assert.ok(P.choose('q1', 0, 'c1:y'));
  assert.equal(P.duels()[0].state, 'wait');
  // 다음 결과: X가 첫 번째 → 친구만 맞힘
  const W2 = [...WEEKS, wk];
  const q2 = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E, m: rows.map((r) => [...r, 0]) } };
  const M2 = { weeks: W2, last: W2.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const P2 = Predict.create({ DATA: { models: MODELS, questions: [q2] }, M: M2 });
  const r = P2.duels()[0];
  assert.equal(r.state, 'done');
  assert.equal(r.friend, true);
  assert.equal(r.me, false);
  assert.equal(r.who, 'friend');
  assert.deepEqual(r.first, ['X']);
  // Y가 첫 번째였다면 나만 맞힘, 둘이 함께 1번째면 둘 다
  const q3 = { ...q2, first: { e: E, m: rows.map((r0) => [...r0, 1]) } };
  assert.equal(Predict.create({ DATA: { models: MODELS, questions: [q3] }, M: M2 }).duels()[0].who, 'me');
  const q4 = { ...q2, first: { e: E, m: rows.map((r0) => [...r0, [0, 1]]) } };
  assert.equal(Predict.create({ DATA: { models: MODELS, questions: [q4] }, M: M2 }).duels()[0].who, 'both');
  // 내가 고르지 않은 내기는 'solo', 그 주에 재지 않았으면 'void'
  store.delete(Predict.KEY);
  assert.equal(P2.duels()[0].who, 'solo');
  const q5 = { ...q2, first: { e: E, m: rows.map((r0) => [...r0, null]) } };
  assert.equal(Predict.create({ DATA: { models: MODELS, questions: [q5] }, M: M2 }).duels()[0].state, 'void');
  // 이미 결과가 나온 주의 링크도 읽어서 바로 결과를 보여 줄 수 있음
  const d2 = P2.duelFrom(qs, 'q1');
  assert.ok(d2 && d2.T === P2.LAST);
  assert.equal(P2.duelResult(d2).friend, true);
});

// AI 변덕 지수: 질문 30개 × AI 3곳 = 쌍 90개. 질문 0~14는 업종 c1, 15~29는 c2.
// 주 1~7은 질문 번호가 K[w]보다 작은 쌍이 모두 바뀌고, 주 8은 AI마다 [20, 10, 6]개 질문이 바뀜.
function setupVix() {
  const K = [0, 12, 9, 15, 6, 12, 10, 9];
  const W8 = [20, 10, 6];
  const questions = [];
  for (let qi = 0; qi < 30; qi++) {
    const rows = [0, 1, 2].map((mi) => {
      const r = [0];
      for (let w = 1; w < WEEKS.length; w++) {
        const flip = w === 8 ? qi < W8[mi] : qi < K[w];
        r.push(flip ? 1 - r[w - 1] : r[w - 1]);
      }
      return r;
    });
    questions.push({ slug: `v${qi}`, cat: qi < 15 ? 'c1' : 'c2', text: `질문 ${qi}`, answers: [], first: { e: E, m: rows } });
  }
  const M = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종 1' }], ['c2', { key: 'c2', kind: 'core', name: '업종 2' }]]) };
  return Predict.create({ DATA: { models: MODELS, questions }, M });
}

test('AI 변덕 지수: 주마다 바뀐 쌍 비율 × 100(소수 한 자리), AI별·업종별, 쌍이 모자라면 매기지 않음', () => {
  const P = setupVix();
  assert.deepEqual(P.vixSeries().map((x) => x.v), [40, 30, 50, 20, 40, 33.3, 30, 40]);
  assert.deepEqual(P.vixSeries().at(-1), { w: 8, v: 40, n: 90, ch: 36 });
  assert.deepEqual(P.vixByAi(8).map((x) => [x.mi, x.v, x.prev, x.n]), [[0, 66.7, 30, 30], [1, 33.3, 30, 30], [2, 20, 30, 30]]);
  assert.deepEqual(P.vixByCat(8).map((x) => [x.cat, x.v, x.n, x.ch]), [['c1', 68.9, 45, 31], ['c2', 11.1, 45, 5]]);
  assert.equal(P.vixOf({ n: 29, ch: 10, share: 10 / 29 }), null, '쌍 30개보다 적으면 매기지 않음');
  const { P: one } = setup([steady, steady, steady]);
  assert.deepEqual(one.vixSeries(), [], '질문 하나(쌍 3개)로는 지수를 매기지 않음');
  assert.equal(one.vixMarket(), null, '지수가 없으면 선물도 열지 않음');
});

test('지수 선물 값: 지난 주들 가운데 지금보다 높았던 비율(같으면 반, 1을 더하고 2로 나눔), 100원 단위, 더하면 1만 원', () => {
  const P = setupVix();
  const mk = P.vixMarket();
  // 지금 40, 지난 7주 [40, 30, 50, 20, 40, 33.3, 30]: 높았던 주 1, 같은 주 2 → (1 + 1 + 1) / 9 = 0.333 → 3,300원
  assert.equal(mk.base, 40);
  assert.deepEqual([mk.past, mk.higher, mk.same], [7, 1, 2]);
  assert.deepEqual(mk.opts.map((o) => [o.k, o.px]), [['up', 3300], ['down', 6700]]);
});

test('답을 살 돈: 매주 5만 원 안에서만 사고, 바꾸면 차액만 쓰고, 취소하면 돌아오고, 지난주에 쓴 돈은 이번 주 돈에서 빠지지 않음', () => {
  store.clear();
  const { P } = setup([[0, 1, 0, 1, 0, 1, 0, 1, 0], steady, steady]);
  const px = (k) => P.market(P.bySlug.get('q1'), 0, P.NEXT).opts.find((o) => o.k === k).px, X = px('c1:x'), Y = px('c1:y');
  const wk = P.weekOf(P.NEXT), other = (n, w = wk) => ({ s: 'q9', m: 'ai/z', w, k: 'c1:x', n: 'X', px: n, o: ['c1:x'], at: '' });
  assert.equal(P.WEEK, 50000);
  assert.equal(P.left(), 50000);
  assert.equal(P.choose('q1', 0, 'c1:x').px, X);
  assert.equal(P.left(), 50000 - X);
  assert.equal(P.choose('q1', 0, 'c1:y').px, Y);
  assert.equal(P.left(), 50000 - Y, '바꾸면 새로 산 값만 빠짐');
  assert.ok(P.cancel('q1', 0));
  assert.equal(P.left(), 50000, '취소하면 모두 돌아옴');
  // 다른 답을 사느라 X보다 100원 모자란 때: 못 사고, 기록도 그대로. 딱 X만큼 남으면 살 수 있음
  P.save({ v: 1, picks: [other(50000 - X + 100)] });
  assert.deepEqual(P.choose('q1', 0, 'c1:x'), { short: true });
  assert.equal(P.load().picks.length, 1);
  P.save({ v: 1, picks: [other(50000 - X)] });
  assert.equal(P.choose('q1', 0, 'c1:x').px, X);
  assert.equal(P.left(), 0);
  // 바꿔 살 때는 먼저 산 값이 돌아온 셈: 남은 돈이 0원이어도 더 싼 답으로는 바꿀 수 있고, 더 비싼 답으로는 못 바꿈
  const [lo, hi] = X < Y ? ['c1:x', 'c1:y'] : ['c1:y', 'c1:x'];
  P.save({ v: 1, picks: [other(50000 - px(hi))] });
  assert.ok(P.choose('q1', 0, hi).px && P.left() === 0 && P.choose('q1', 0, lo).px, '더 싼 답으로 바꾸기');
  P.save({ v: 1, picks: [other(50000 - px(lo))] });
  assert.ok(P.choose('q1', 0, lo).px);
  assert.deepEqual(P.choose('q1', 0, hi), { short: true }, '더 비싼 답으로는 모자람');
  assert.equal(P.pickOf(P.load(), 'q1', MODELS[0].id, wk).k, lo, '못 바꾸면 산 답이 그대로');
  // 지난주에 쓴 돈은 이번 주와 따로, 다음다음 주(일요일에 거는 주)도 따로
  P.save({ v: 1, picks: [other(48000, P.weekOf(P.LAST)), other(30000)] });
  assert.equal(P.left(), 20000);
  assert.equal(P.left(P.NEXT + 1), 50000);
  // 규칙이 생기기 전에 5만 원 넘게 산 기록이 있어도 0원으로 보임
  P.save({ v: 1, picks: [other(40000), { ...other(40000), s: 'q8' }] });
  assert.equal(P.left(), 0);
  // 지수 선물도 같은 돈으로
  store.clear();
  const V = setupVix();
  const up = V.vixChoose('up').px;
  assert.equal(V.left(), 50000 - up);
  V.save({ v: 1, picks: [other(50000 - up, V.weekOf(V.NEXT))] });
  assert.deepEqual(V.vixChoose('down'), { short: true }, '내린다(6,700원)로 바꿀 돈이 모자람');
  assert.equal(V.vixPickOf(V.NEXT).k, 'up');
  store.clear();
});

test('지수 선물 고르기·바꾸기·취소, 지난 주는 그 주 지수로 정산(같으면 돌려받음)', () => {
  store.clear();
  const P = setupVix();
  assert.equal(P.vixChoose('up', P.LAST), null, '이미 측정한 주는 고를 수 없음');
  assert.equal(P.vixChoose('up').px, 3300);
  assert.equal(P.vixChoose('down').px, 6700, '다시 고르면 바꿈');
  assert.equal(P.vixLoad().picks.length, 1);
  assert.equal(P.vixPickOf(P.NEXT).base, 40);
  assert.equal(P.vixMine()[0].state, 'wait');
  assert.ok(P.vixCancel());
  assert.equal(P.vixLoad().picks.length, 0);
  // 지난 주들에 걸어 둔 것: 12월 20일 주 40 > 기준 30(오른다 맞힘), 12월 13일 주 30 < 33.3(오른다 틀림), 12월 6일 주 33.3 = 33.3(돌려받음)
  P.vixSave({ v: 1, picks: [
    { w: '2026-12-20', k: 'up', px: 4000, base: 30, at: '2026-12-15T00:00:00Z' },
    { w: '2026-12-13', k: 'up', px: 2500, base: 33.3, at: '2026-12-08T00:00:00Z' },
    { w: '2026-12-06', k: 'down', px: 6000, base: 33.3, at: '2026-12-01T00:00:00Z' },
    { w: '2026-12-27', k: 'oops', px: 1, base: 1 },
  ] });
  const r = P.vixMine();
  assert.equal(r.length, 3, '모양이 틀린 기록은 버림');
  assert.deepEqual(r.map((x) => [x.pick.w, x.state, x.v, x.got, x.pnl]), [
    ['2026-12-20', 'win', 40, 10000, 6000],
    ['2026-12-13', 'lose', 30, 0, -2500],
    ['2026-12-06', 'void', 33.3, 6000, 0],
  ]);
});

test('질문마다 첫 번째 답을 바꾼 AI 수, 이름이 겹치는 답으로 바뀐 쌍(지수에는 세고 예로 드는 질문에서는 뺌)', () => {
  const P = setupVix();
  const qs = P.vixByQuestion(8, 3);
  assert.deepEqual(qs.slice(0, 6).map((x) => [x.q.slug, x.ch, x.n]), [0, 1, 2, 3, 4, 5].map((i) => [`v${i}`, 3, 3]));
  assert.deepEqual([3, 2, 1, 0].map((c) => qs.filter((x) => x.ch === c).length), [6, 4, 10, 10]);
  assert.deepEqual(P.vixByQuestion(8), [], '기본값은 AI 4곳 넘게 잰 질문만');
  const E2 = [{ id: 'c1:x', name: '폭설 (미스터리 영화)' }, { id: 'c1:y', name: '폭설' }, { name: '청어' }, { name: 'SOOP' }, { name: '아프리카TV' }];
  const q = { slug: 'q1', cat: 'c1', text: '질문 하나', answers: [], first: { e: E2, m: [[0, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 0, 0, 0, 0, 0, 2], [3, 3, 3, 3, 3, 3, 3, 3, 4]] } };
  const M = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const Q = Predict.create({ DATA: { models: MODELS, questions: [q] }, M });
  assert.deepEqual(Q.nameShift(q, 0, 8), ['폭설 (미스터리 영화)', '폭설'], '괄호를 빼면 같은 이름');
  assert.equal(Q.nameShift(q, 1, 8), null, '다른 답으로 바뀐 것');
  assert.deepEqual(Q.nameShift(q, 2, 8), ['SOOP', '아프리카TV'], '같은 곳의 옛 이름과 새 이름');
  assert.equal(Q.nameShift(q, 0, 7), null, '바뀌지 않은 주');
  assert.deepEqual(Q.vixNameShifts(8), { n: 2, ex: ['폭설 (미스터리 영화)', '폭설'] });
  assert.equal(Q.churn(8).ch, 3, '지수에는 세 쌍 모두 바뀐 것으로 셈');
});

test('따라가는 답: 다른 AI 몇 곳이 지난주 먼저 말했는지로 나눈 다음 주 비율, 지금 따라갈 보기', () => {
  // 3주: A X→Y→Y, B Y→Y→Y, C Y→X→(재지 않음). 손으로 센 값은 아래 주석
  const { P } = setup([[0, 1, 1], [1, 1, 1], [1, 0, null]], WEEKS.slice(0, 3));
  const sp = P.spread();
  // 1주: A(Y k2 맞음, Z·W k0), B(X k1, Z·W k0), C(X k1 맞음, Z·W k0) / 2주: A(X k1, Z·W k0), B(X k1, Z·W k0), C는 재지 않아 뺌
  assert.deepEqual(sp.bins.map((b) => [b.k, b.n, b.win]), [[0, 10, 0], [1, 4, 1], [2, 1, 1]]);
  assert.equal(sp.weeks, 2);
  assert.equal(sp.n, 15);

  // 9주: A는 늘 X, B·C는 늘 Y → 다음 주 A 시장의 Y는 다른 AI 2곳이 먼저 말한 보기
  const { P: Q, q } = setup([steady, [1, 1, 1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1, 1]]);
  const s = Q.spreadOpt(Q.market(q, 0, Q.NEXT), 1);
  assert.deepEqual(s && [s.o.name, s.k, s.from, s.now], ['Y', 2, [1, 2], ['X']]);
  assert.equal(Q.spreadOpt(Q.market(q, 0, Q.NEXT), 3), null, '다른 AI가 3곳보다 적으면 없음');
  const sb = Q.spreadOpt(Q.market(q, 1, Q.NEXT), 1);
  assert.deepEqual(sb && [sb.o.name, sb.k, sb.from], ['X', 1, [0]]);
  assert.deepEqual(Q.spreading(Q.NEXT, 2).map((x) => [x.mi, x.o.name, x.k]), [[0, 'Y', 2]]);

  // 이름만 다른 같은 답('폭설 (미스터리 영화)'와 '폭설')은 따라가는 답으로 치지 않음
  const E2 = [{ id: 'c1:x', name: '폭설 (미스터리 영화)' }, { id: 'c1:y', name: '폭설' }];
  const q2 = { slug: 'q2', cat: 'c1', text: '질문 둘', answers: [], first: { e: E2, m: [steady, [1, 1, 1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1, 1, 1]] } };
  const M2 = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const R = Predict.create({ DATA: { models: MODELS, questions: [q2] }, M: M2 });
  assert.equal(R.spreadOpt(R.market(q2, 0, R.NEXT), 1), null);
});

test('따라가는 답이 값에 들어 있는지(spreadCalib)와 첫 화면 맨 위 시장(spreadHero)', () => {
  // A는 0~5주 X, 6~8주 Y. B·C는 늘 Y → 6주 A 시장의 Y는 다른 AI 2곳이 먼저 말한 보기이고 맞음. 그 전 주들은 틀림
  const late = [0, 0, 0, 0, 0, 0, 1, 1, 1];
  const ys = [1, 1, 1, 1, 1, 1, 1, 1, 1];
  const { P, q } = setup([late, ys, ys]);
  const c = P.spreadCalib();
  const opened = [];
  for (let T = 1; T <= P.LAST; T++) { const s = P.spreadOpt(P.market(q, 0, T), 1); if (s) opened.push([T, s.k]); }
  assert.ok(opened.length >= 2 && opened.every(([, k]) => k === 2), '6주까지 A 시장마다 Y는 다른 AI 2곳');
  assert.equal(c.bins[2].n, opened.length);
  assert.equal(c.bins[2].win, 1, '6주에 A가 Y로 따라가 한 번 맞음');
  assert.ok(c.bins[2].px / c.bins[2].n >= 100 && c.bins[2].px / c.bins[2].n <= 9900);
  assert.equal(c.bins[1].win, 0, 'B·C 시장의 X(A만 말함)는 맞은 적 없음');
  // 데이터에 미리 센 값이 있고 규칙이 같으면 그것을 씀
  const fake = { bins: [{ k: 0, n: 0, px: 0, win: 0 }, { k: 1, n: 9, px: 9000, win: 1 }], weeks: 7 };
  const M0 = { weeks: WEEKS, last: WEEKS.length - 1, catByKey: new Map([['c1', { key: 'c1', kind: 'core', name: '업종' }]]) };
  const P2 = Predict.create({ DATA: { models: MODELS, questions: [q], predictStats: { key: Predict.STATS_KEY, spreadCalib: fake } }, M: M0 });
  assert.equal(P2.spreadCalib(), fake);

  // 맨 위 시장은 다른 AI 3곳 이상이 먼저 말한 보기가 있을 때만: AI 3곳이면 없음, 4곳(A만 X)이면 A 시장
  assert.equal(setup([steady, ys, ys]).P.spreadHero(), null);
  const M4 = [...MODELS, { id: 'ai/d', name: 'D' }];
  const q4 = { slug: 'q4', cat: 'c1', text: '질문 넷', answers: [], first: { e: E, m: [steady, ys, ys, ys] } };
  const P4 = Predict.create({ DATA: { models: M4, questions: [q4] }, M: M0 });
  const h = P4.spreadHero();
  assert.deepEqual(h && [h.mi, h.o.name, h.k, h.now], [0, 'Y', 3, ['X']]);
  // '브랜드 증시'의 첫 질문: 먼저 말한 AI 수가 같으면 사고파는 브랜드 업종(서비스·앱·제품)에서 고르고, 그런 업종이 없으면 모든 업종에서
  const q6 = { ...q4, slug: 'q6', cat: 'c2', text: '질문 여섯' };
  const first = (a, b) => Predict.create({ DATA: { models: M4, questions: [q4, q6], categories: [{ key: 'c1', sector: a }, { key: 'c2', sector: b }] }, M: M0 }).spreadHero().q.slug;
  assert.deepEqual([first('people', 'services'), first('software', 'people'), first('people', 'content')], ['q6', 'q4', 'q4']);

  // 지난주 기록(spreadRecord): 마지막 주 시장에서 고른 따라갈 답이 그 주에 실제로 맞았는지
  assert.deepEqual(P4.spreadRecord(P4.LAST).bins[3], { k: 3, n: 1, win: 0 }, 'A는 마지막 주에도 X');
  const q5 = { slug: 'q5', cat: 'c1', text: '질문 다섯', answers: [], first: { e: E, m: [[0, 0, 0, 0, 0, 0, 0, 0, 1], ys, ys, ys] } };
  const P5 = Predict.create({ DATA: { models: M4, questions: [q5] }, M: M0 });
  const r5 = P5.spreadRecord(P5.LAST);
  assert.deepEqual([r5.n, r5.win, r5.bins[3].win], [1, 1, 1], '마지막 주에 A가 Y로 따라감');
  // 지난주에 따라간 예(spreadCase): 혼자 X라던 A가 마지막 주에 Y로 바꾼 시장. 바뀌지 않았으면 없음
  const c5 = P5.spreadCase();
  assert.deepEqual(c5 && [c5.q.slug, c5.mi, c5.now, c5.o.name, c5.k, c5.o.px > 0 && c5.o.px < 10000], ['q5', 0, ['X'], 'Y', 3, true]);
  assert.equal(P4.spreadCase(), null, 'A가 X를 지키면 예가 없음');
  const two = Predict.create({ DATA: { models: M4, questions: [q5, { ...q5, slug: 'q7', cat: 'c2' }], categories: [{ key: 'c1', sector: 'people' }, { key: 'c2', sector: 'services' }] }, M: M0 });
  assert.equal(two.spreadCase().q.slug, 'q7', '예도 사고파는 브랜드 업종의 질문을 먼저');
  const pre = { T: P5.LAST, n: 7, win: 3, bins: [] };
  const P6 = Predict.create({ DATA: { models: M4, questions: [q5], predictStats: { key: Predict.STATS_KEY, spreadRecord: pre } }, M: M0 });
  assert.equal(P6.spreadRecord(P6.LAST), pre, '데이터에 미리 센 마지막 주 기록을 씀');
});

test('미리 센 값(data/pre.js)은 직접 센 값과 같고, 데이터나 규칙이 다르면 쓰지 않음', () => {
  const load = (file, name) => { const c = { window: {} }; vm.runInNewContext(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'), c); return c.window[name]; };
  const DATA = load('data/market.js', 'MARKET_DATA');
  const Engine = require('../js/engine.js');
  const CFG = Engine.rules(require('../js/config.js'), load('data/balance.js', 'BALANCE_BY_CAT'));
  const M = Engine.createMarket(DATA, CFG);
  const P = Predict.create({ DATA, M });
  const pre = JSON.parse(JSON.stringify({ key: Engine.preKey(DATA, CFG), price: DATA.stocks.map((s) => DATA.weeks.map((_, w) => M.price(s, w))), predict: P.pre() }));
  const M2 = Engine.createMarket(DATA, CFG, pre);
  const P2 = Predict.create({ DATA, M: M2, pre: pre.predict });
  const prices = (m) => DATA.stocks.map((s) => DATA.weeks.map((_, w) => m.price(s, w)));
  assert.deepEqual(prices(M2), prices(M), '시세 전체가 같음');
  const mk = (x) => { const m = x.mk || x; return [m.q.slug, m.mi, m.T, m.opts.map((o) => [o.k, o.px])]; };
  const hero = (p) => { const h = p.spreadHero(p.NEXT); return h && [mk(h), h.o.k, h.k, h.now]; };
  const cas = (p) => { const c = p.spreadCase(); return c && [c.q.slug, c.mi, c.now, c.o.k, c.o.px, c.k]; };
  const view = (p) => ({ hero: hero(p), case: cas(p), spread: p.spread(), list: p.spreading(p.NEXT, 3).map((x) => [mk(x), x.o.k, x.k]), feat: p.featured(p.NEXT, 6, {}).map(mk) });
  assert.deepEqual(view(P2), view(P), '맨 위 시장, 지난주의 예, 따라 말한 비율, 따라갈 답, 보여 줄 시장이 같음');
  // 정말 미리 센 값을 읽는지: 값을 하나 바꿔 넣으면 그대로 나옴
  const odd = JSON.parse(JSON.stringify(pre)); odd.price[0][0] = 123456; odd.predict.spreading = [];
  assert.equal(Engine.createMarket(DATA, CFG, odd).price(DATA.stocks[0], 0), 123456);
  assert.equal(Predict.create({ DATA, M, pre: odd.predict }).spreading(P.NEXT, 3).length, 0);
  // 규칙이나 데이터를 받은 때가 다르면 쓰지 않음
  assert.notEqual(Engine.preKey(DATA, { ...CFG, gamma: CFG.gamma + 0.01 }), pre.key);
  assert.notEqual(Engine.preKey({ ...DATA, generatedAt: 'x' }, CFG), pre.key);
  assert.equal(Engine.createMarket(DATA, CFG, { ...odd, key: 'old' }).price(DATA.stocks[0], 0), M.price(DATA.stocks[0], 0));
  assert.equal(Predict.create({ DATA, M, pre: { ...odd.predict, key: 'old' } }).spreading(P.NEXT, 3).length, P.spreading(P.NEXT, 3).length);
  assert.equal(Predict.create({ DATA, M, pre: { ...odd.predict, next: P.NEXT - 1 } }).spreading(P.NEXT, 3).length, P.spreading(P.NEXT, 3).length);
});
