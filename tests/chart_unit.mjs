// 종목 화면의 주간 차트에서 값 눈금이 맞고, 글씨가 서로 겹치거나 차트 밖으로 나가지 않는지, 첫 화면의 작은 차트가 시세와 맞는지 (브라우저 없이): node --test tests/chart_unit.mjs
// 모든 종목을 세 가지 폭(좁은 휴대폰, 보통 휴대폰, PC)과 다섯 가지 평단가로 그려 글씨 자리를 봅니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data/market.js'), 'utf8'), ctx);
const Engine = require('../js/engine.js');
vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'data/balance.js'), 'utf8'), ctx);
const CFG = Engine.rules(require('../js/config.js'), ctx.window.BALANCE_BY_CAT); // 사이트와 같은 업종별 규칙
const Views = require('../js/views.js');
const M = Engine.createMarket(ctx.window.MARKET_DATA, CFG);
const V = Views.create({ DATA: ctx.window.MARKET_DATA, CFG, E: Engine, M, root: './' });

const width = (t, size) => [...t].reduce((a, c) => a + (/[가-힣]/.test(c) ? 0.88 : /\d/.test(c) ? 0.6 : 0.3), 0) * size;
// 그린 글씨 하나하나의 네 변 (왼쪽, 위, 오른쪽, 아래)
function texts(svg) {
  return [...svg.matchAll(/<text([^>]*)>([^<]*)<\/text>/g)].map(([, a, t]) => {
    const at = (k) => (a.match(new RegExp(`${k}="([^"]*)"`)) || [])[1];
    const size = Number(at('font-size')), w = width(t, size), x = Number(at('x')), y = Number(at('y'));
    const left = at('text-anchor') === 'middle' ? x - w / 2 : at('text-anchor') === 'end' ? x - w : x;
    return { t, cls: at('class') || '', box: [left, y - size * 0.8, left + w, y + size * 0.15] };
  });
}
const line = (svg) => svg.match(/class="wk-line" d="M([^"]*)"/)[1].split('L').map((p) => p.split(',').map(Number));
// 차트 선을 1px 남짓마다 찍어 글씨 칸 안에 드는 점이 있는지 (그리는 코드와 다른 방법으로 셈)
const touched = (pts, [l, t, r, b]) => pts.some(([x1, y1], i) => {
  if (!i) return false;
  const [x0, y0] = pts[i - 1], n = Math.ceil(Math.hypot(x1 - x0, y1 - y0));
  for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n, y = y0 + (y1 - y0) * k / n; if (x > l && x < r && y > t && y < b) return true; }
  return false;
});

const charts = [];
for (const s of ctx.window.MARKET_DATA.stocks) {
  const cs = V.weekCandles(V.priceSeries(s, M.last));
  if (cs.length < 2) continue;
  const now = cs[cs.length - 1].c;
  for (const w of [280, 350, 585]) {
    for (const k of [null, 1, 1.03, 1.2, 0.8]) charts.push({ name: `${s.name} ${w}px 평단가 ${k}`, w, k, cs, svg: V.weekSvg(cs, { id: 'stock', label: s.name, w, avg: k && Math.round(now * k) }) });
  }
}

const money = (x) => x.toLocaleString('ko-KR');
const pill = (svg) => { const [x, y, w, h] = svg.match(/<rect x="([\d.]+)" y="([\d.-]+)" width="([\d.]+)" height="([\d.]+)"/).slice(1).map(Number); return [x, y, x + w, y + h]; };
const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

test('모든 종목의 주간 차트에서 글씨끼리 겹치지 않고 차트 밖으로 나가지 않음', () => {
  assert.ok(charts.length > 5000, `${charts.length}장`);
  const bad = [];
  for (const c of charts) {
    const all = texts(c.svg), tag = pill(c.svg);
    for (const [i, a] of all.entries()) {
      if (a.box[0] < -1 || a.box[2] > c.w + 1 || a.box[1] < 0) bad.push(`${c.name}: '${a.t}'가 밖으로`);
      for (const b of all.slice(i + 1)) if (hit(a.box, b.box)) bad.push(`${c.name}: '${a.t}'와 '${b.t}'`);
      if (a.cls === 'wk-nowpx' ? a.box[0] < tag[0] || a.box[2] > tag[2] : hit(a.box, tag)) bad.push(`${c.name}: '${a.t}'와 지금 값 칸`);
    }
    if (tag[1] < 0 || tag[2] > c.w) bad.push(`${c.name}: 지금 값 칸이 밖으로`);
  }
  assert.equal(bad.length, 0, `${charts.length}장 가운데 ${bad.length}곳\n${bad.slice(0, 12).join('\n')}`);
});

test('오른쪽 눈금대로 읽으면 점마다 그 주의 시세가 나옴', () => {
  let marks = 0;
  for (const c of charts) {
    const v = c.cs.map((x) => x.c), now = v[v.length - 1], all = texts(c.svg), pts = line(c.svg);
    const ticks = all.filter((a) => a.cls === 'wk-tick').map((a) => [Number(a.t.replace(/,/g, '')), (a.box[1] + 12 * 0.8) - 4]); // 글씨는 눈금선보다 4px 아래에서 시작
    assert.ok(ticks.length >= 2, `${c.name}: 눈금 숫자 ${ticks.length}개`);
    marks += ticks.length;
    const [v0, y0] = ticks[0], [v1, y1] = ticks[ticks.length - 1], at = (x) => y0 + (x - v0) / (v1 - v0) * (y1 - y0);
    for (const [x, y] of ticks) assert.ok(Math.abs(at(x) - y) < 0.3, `${c.name}: ${money(x)} 눈금 자리`);
    assert.equal(pts.length, v.length, c.name);
    pts.forEach(([, y], i) => assert.ok(Math.abs(y - at(v[i])) < 0.6, `${c.name}: ${c.cs[i].label} ${money(v[i])}원이 ${y}, 눈금으로는 ${at(v[i]).toFixed(1)}`));
    // 지금 값: 오른쪽 색 칸에 같은 높이로, 끝 점 옆에
    const tag = pill(c.svg), dot = c.svg.match(/class="wk-now" cx="([\d.]+)" cy="([\d.]+)"/).slice(1).map(Number);
    assert.equal((all.find((a) => a.cls === 'wk-nowpx') || {}).t, money(now), c.name);
    assert.ok(Math.abs((tag[1] + tag[3]) / 2 - at(now)) < 0.6 && Math.abs(dot[1] - at(now)) < 0.6 && dot[0] + 5 < tag[0], `${c.name}: 끝 점과 지금 값 칸`);
    // 끝 점과 색 칸을 잇는 점선도 같은 높이. 평단가 점선과 3px 안으로 붙으면 평단가 점선만 둠
    const join = c.svg.match(/class="wk-now-line"[^>]* y1="([\d.]+)"/), avg = c.svg.match(/class="avg-line"[^>]* y1="([\d.]+)"/);
    assert.ok(join ? Math.abs(Number(join[1]) - at(now)) < 0.6 : avg && Math.abs(Number(avg[1]) - at(now)) < 3.2, `${c.name}: 지금 값 점선`);
  }
  console.log(`차트 ${charts.length}장, 한 장에 눈금 숫자 평균 ${(marks / charts.length).toFixed(1)}개`);
});

test('산 종목에는 평단가 점선과 글씨가 있고, 그 글씨가 차트 선을 가리는 일이 드묾', () => {
  let n = 0, over = 0;
  for (const c of charts) {
    assert.equal(c.k != null, c.svg.includes('class="avg-line"'), c.name);
    if (c.k == null) continue;
    n++;
    if (touched(line(c.svg), texts(c.svg).find((a) => a.cls === 'avg-label').box)) over++;
  }
  assert.ok(over / n < 0.05, `평단가 글씨 ${n}개 가운데 차트 선에 걸린 것 ${over}개(${(over / n * 100).toFixed(2)}%)`);
  console.log(`평단가 글씨 ${n}개 가운데 차트 선에 걸린 것 ${over}개(${(over / n * 100).toFixed(2)}%)`);
});

test('아래 날짜는 첫 주와 마지막 주를 포함해 같은 간격', () => {
  for (const c of charts) {
    const d = texts(c.svg).filter((a) => a.cls === 'wk-date').map((a) => [a.t, (a.box[0] + a.box[2]) / 2]);
    const short = (s) => s.replace(/(\d+)월 (\d+)일/, '$1/$2');
    assert.ok(d.length >= 2 && d[0][0] === short(c.cs[0].label) && d[d.length - 1][0] === short(c.cs[c.cs.length - 1].label), `${c.name}: ${d.map((x) => x[0])}`);
    const gap = d.slice(1).map((x, i) => x[1] - d[i][1]);
    assert.ok(Math.max(...gap) - Math.min(...gap) < 0.5, `${c.name}: 간격 ${gap.map((x) => x.toFixed(1))}`);
  }
});

test('첫 화면 브랜드 주식의 작은 차트: 최근 9주 시세를 이은 한 색 선이 다섯 모두 같은 세로 눈금이고, 끝점만 옆에 적힌 등락의 색', () => {
  const D = ctx.window.MARKET_DATA, plain = (t) => t.replace(/&amp;/g, '&');
  const html = V.viewHomeGuest({ tab: 'up' }), list = html.slice(html.indexOf('class="list quotes"'));
  const rows = list.slice(0, list.indexOf('</ul>')).split('<li>').slice(1);
  assert.equal(rows.length, 5);
  const n = Math.min(9, M.last), scale = [];
  assert.ok(html.includes(`<span class="on-pc">차트는 최근 ${n}주, 등락은 </span>지난주 대비</span>`), '차트와 등락이 저마다 어느 동안인지 제목 줄에');
  for (const h of rows) {
    const get = (re) => plain((h.match(re) || [])[1] || ''), name = get(/class="row-name">([^<]+)</);
    const cat = D.categories.find((c) => c.name === get(/class="row-sub">([^<]+)</)), s = D.stocks.find((x) => x.cat === cat.key && x.name === name);
    const px = Array.from({ length: n + 1 }, (_, i) => M.price(s, M.last - n + i));
    const line = [...h.matchAll(/<path class="spark-line" d="M([^"]*)"\/>/g)];
    assert.equal(line.length, 1, `${name}: 선 하나`);
    const pts = line[0][1].split('L').map((p) => p.split(',').map(Number));
    const dot = h.match(/<circle cx="([\d.]+)" cy="([\d.]+)" r="[\d.]+" fill="var\(--([a-z0-9-]+)\)"/);
    assert.equal(pts.length, px.filter((v) => v != null).length, `${name}: 점 수`);
    assert.deepEqual([Number(dot[1]), Number(dot[2])], pts[pts.length - 1], `${name}: 끝점 자리`);
    const last = px[n] - px[n - 1];
    assert.equal(dot[3], last > 0 ? 'rise' : last < 0 ? 'fall' : 'ink-3', `${name}: 끝점 색`);
    assert.ok(new RegExp(`class="row-chg"><span class="${last > 0 ? 'up' : last < 0 ? 'down' : 'flat'}`).test(h), `${name}: 등락 글씨`);
    // 로그 눈금: 어느 두 주를 견줘도 (세로 차이) = (값 비율의 로그) × 모두 같은 배율
    const v = px.filter((x) => x != null), hi = v.indexOf(Math.max(...v)), lo = v.indexOf(Math.min(...v)), k = (pts[lo][1] - pts[hi][1]) / Math.log(v[hi] / v[lo]);
    scale.push(k);
    v.forEach((x, i) => assert.ok(Math.abs((pts[lo][1] - pts[i][1]) - k * Math.log(x / v[lo])) < 0.3, `${name}: ${i + 1}번째 점`));
    pts.forEach(([x, y], i) => assert.ok(x >= 0 && x <= 174 && y >= 0 && y <= 52 && (!i || Math.abs(x - pts[i - 1][0] - (pts[pts.length - 1][0] - pts[0][0]) / n) < 0.3), `${name}: ${i + 1}번째 점이 밖이거나 간격이 다름`));
  }
  assert.ok(Math.max(...scale) / Math.min(...scale) < 1.05, `세로 눈금 ${scale.map((x) => x.toFixed(0))}`);
});
