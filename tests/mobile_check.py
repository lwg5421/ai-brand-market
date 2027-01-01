"""휴대폰 화면 점검: 폭 360·390·430px에서 첫 화면·업종·종목·질문 페이지를 실제 브라우저로 잽니다.

    python tests/mobile_check.py          # _site/를 만들어 이 컴퓨터 안에서 띄움

1) 가로 넘침 없음 (문서 폭 = 화면 폭)
2) 누르는 곳(버튼, 탭, 보기, 종목 줄, 입력 칸)이 44×44px 이상. 모양은 작게 두고 보이지 않는 누름 영역(::after)을
   넓힌 곳은 그 영역까지 넣어 잽니다. 글 속 링크는 글자 크기를 따르므로 뺍니다 (WCAG 2.5.8의 예외와 같음).
3) 글자 12px 이상
4) 글자 명암비: 작은 글씨 4.5:1, 큰 글씨(24px 이상, 굵게 18.66px 이상) 3:1 이상
5) 화면 밀림(CLS) 0.01 미만
6) 그림마다 설명(alt)
7) 390×844 첫 화면: 다음 주 답 보기가 아래 탭 위에 다 들어감. 칸마다 잰 위치(px)와 글자 크기로 배치 그림을 그려 내고,
   README.md의 그림·디자인·요약 줄이 이번에 잰 값과 같은지 봄 (다르면 실패). 가장 작은 휴대폰(320×568)에서도 보기가 다 보이는지,
   글꼴 파일이 1.2초 늦게 와서 기기 글꼴로 먼저 보였다가 바뀔 때도 첫 화면이 밀리지 않는지 봄
8) 흔한 AI 디자인 없음: 유리 효과(backdrop-filter) 0, 색 있는 그라데이션 0, 두꺼운 한쪽 색 띠 0, 화면 글자 속 이모지 0,
   카드·숫자 상자 격자(테두리나 바탕이 있는 칸 4개 이상이 2줄×2칸 이상) 0. 한 줄 띠(요일)는 시간 순서라 격자로 세지 않음
시계는 데이터의 마지막 측정 주 다음 화요일 낮 12시로 고정합니다(tests/e2e_check.py와 같음). 요일마다 바뀌는 안내 문구 때문에
배치가 달라지지 않게 하려는 것입니다.
필요: pip install playwright
"""
import datetime
import functools
import http.server
import json
import pathlib
import re
import subprocess
import sys
import threading
import time
import unicodedata
import urllib.parse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
subprocess.run(['node', str(ROOT / 'tools' / 'build_site.mjs')], check=True, stdout=subprocess.DEVNULL)


class BusyServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = BusyServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(ROOT / '_site')))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_address[1]}'

# 잴 페이지: 질문이 있는 첫 업종, 그 업종 지금 1위 종목, 그 업종의 첫 질문 (데이터가 바뀌어도 같은 종류의 페이지)
DATA = json.loads(re.search(r'window\.MARKET_DATA = (.*);\s*$', (ROOT / 'data' / 'market.js').read_text(encoding='utf-8'), re.S).group(1))
Q = (DATA.get('questions') or [None])[0]
CAT = Q['cat'] if Q else DATA['categories'][0]['key']
top = sorted((s for s in DATA['stocks'] if s['cat'] == CAT and s['ranks'][-1]), key=lambda s: s['ranks'][-1])[0]
slug = str(top.get('slug') or top['id'].split(':', 1)[1])
PAGES = [('첫 화면', '/'), ('업종', f'/c/{urllib.parse.quote(CAT)}/'), ('종목', f'/c/{urllib.parse.quote(CAT)}/{urllib.parse.quote(slug)}/')]
if Q:
    PAGES.append(('질문', f'/q/{urllib.parse.quote(Q["slug"])}/'))
if (ROOT / '_site' / 'vix' / 'index.html').exists():
    PAGES.append(('지수', '/vix/'))
if (ROOT / '_site' / 'spread' / 'index.html').exists():
    PAGES.append(('따라가는 답', '/spread/'))
SIZES = [(360, 780), (390, 844), (430, 932)]
LAST_WEEK = datetime.date.fromisoformat(DATA['weeks'][-1])
TUESDAY = (LAST_WEEK + datetime.timedelta(days=2)).isoformat() + 'T12:00:00+09:00'
FIXED_NOW = ("""(() => { const fixed = Date.parse(%s); const R = Date;
  class D extends R { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
  window.Date = D; })();""" % json.dumps(TUESDAY))

CLS_INIT = ("window.__cls = 0; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; })"
            ".observe({ type: 'layout-shift', buffered: true }); } catch (e) {}")

PROBE = r"""() => {
  const shown = (e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e);
    return r.width >= 2 && r.height >= 2 && cs.visibility !== 'hidden' && cs.opacity !== '0' && !e.closest('[hidden], [aria-hidden="true"], .vh, svg'); };
  // 누르는 크기: 상자 + 보이지 않는 누름 영역(::after, position:absolute, 음수 inset)
  const size = (e) => { const r = e.getBoundingClientRect(); let w = r.width, h = r.height; const a = getComputedStyle(e, '::after');
    if (a.content !== 'none' && a.position === 'absolute') { const v = (x) => parseFloat(x) || 0; w = Math.max(w, w - v(a.left) - v(a.right)); h = Math.max(h, h - v(a.top) - v(a.bottom)); }
    return [Math.round(w), Math.round(h)]; };
  const taps = [...document.querySelectorAll('button, a.btn, a.row, .tabbar a, a.icon-btn, [role="button"], input:not([type="hidden"]), select, summary')].filter(shown)
    .map((e) => { const [w, h] = size(e); return { what: (e.getAttribute('aria-label') || e.textContent || e.tagName).trim().slice(0, 18), w, h }; });
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  const bgOf = (el) => { const layers = []; for (let n = el; n; n = n.parentElement) { const m = (getComputedStyle(n).backgroundColor.match(/[\d.]+/g) || []).map(Number); const a = m.length > 3 ? m[3] : m.length ? 1 : 0; if (a > 0) { layers.push([m[0], m[1], m[2], a]); if (a >= 1) break; } } let c = [255, 255, 255]; for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, a] = layers[i]; c = [r * a + c[0] * (1 - a), g * a + c[1] * (1 - a), b * a + c[2] * (1 - a)]; } return `rgb(${c.join(', ')})`; };
  const text = [];
  document.querySelectorAll('body *').forEach((e) => {
    if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !shown(e)) return;
    const cs = getComputedStyle(e);
    const a = lum(cs.color), b = lum(bgOf(e));
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    text.push({ t: e.textContent.trim().slice(0, 18), size, ratio: Math.round(((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)) * 100) / 100, need: size >= 24 || (bold && size >= 18.66) ? 3 : 4.5 });
  });
  return { over: document.documentElement.scrollWidth - innerWidth, taps, text, cls: window.__cls || 0, noAlt: document.querySelectorAll('img:not([alt])').length };
}"""

# 흔한 AI 디자인: 실제로 그려진 칸의 계산된 스타일로 셉니다 (CSS 파일이 아니라 화면 기준)
DESIGN = r"""() => {
  const sat = (c) => { const m = (c.match(/[\d.]+/g) || []).map(Number); if (m.length < 3 || (m.length > 3 && m[3] === 0)) return 0;
    const [r, g, b] = m.slice(0, 3).map((v) => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  let glass = 0, stripe = 0; const grads = [];
  for (const e of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(e);
    if ((cs.backdropFilter || 'none') !== 'none' || (cs.webkitBackdropFilter || 'none') !== 'none') glass++;
    if ((cs.backgroundImage || '').includes('gradient')) {
      const cols = cs.backgroundImage.match(/rgba?\([^)]*\)/g) || [];
      grads.push({ el: typeof e.className === 'string' && e.className ? e.className.split(' ')[0] : e.tagName.toLowerCase(), colored: cols.some((c) => sat(c) > 0.25) });
    }
    for (const side of ['Left', 'Right']) if (parseFloat(cs['border' + side + 'Width']) >= 3 && sat(cs['border' + side + 'Color']) > 0.25) stripe++;
  }
  // 카드·숫자 상자 격자: 테두리·바탕·그림자가 있는 칸 4개 이상이 2줄 이상 × 2칸 이상으로 놓인 것
  const boxed = (e) => { const cs = getComputedStyle(e); const r = e.getBoundingClientRect(); if (r.width < 20 || r.height < 20) return false;
    const bg = cs.backgroundColor; return (bg !== 'rgba(0, 0, 0, 0)' && bg !== getComputedStyle(e.parentElement).backgroundColor)
      || (parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderLeftWidth) > 0) || cs.boxShadow !== 'none'; };
  let cardGrid = 0;
  for (const e of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(e);
    if (!(cs.display.includes('grid') || (cs.display.includes('flex') && cs.flexWrap === 'wrap'))) continue;
    const kids = [...e.children].filter((k) => { const r = k.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(k).visibility !== 'hidden'; });
    const box = kids.filter(boxed);
    if (box.length < 4) continue;
    const rows = new Set(box.map((k) => Math.round(k.getBoundingClientRect().top))).size, cols = new Set(box.map((k) => Math.round(k.getBoundingClientRect().left))).size;
    if (rows >= 2 && cols >= 2) cardGrid++;
  }
  const emoji = (document.body.innerText.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F000}-\u{1F2FF}]/gu) || []).length;
  return { glass, stripe, emoji, grads, cardGrid, font: getComputedStyle(document.body).fontFamily.split(',')[0].replace(/["']/g, '').trim() };
}"""
# 390×844 첫 화면의 배치: 칸마다 위아래 위치(px), 글자 크기, 줄 수, 안쪽 여백, 보이는 글자
LAYOUT = r"""() => {
  const q = (s) => document.querySelector(s);
  const y = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
  const st = (s, p) => { const e = q(s); return e ? getComputedStyle(e)[p] : null; };
  const txt = (e) => (e ? e.textContent.replace(/\s+/g, ' ').trim() : '');
  const lines = (e) => (e ? Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) : 0);
  const o = [...document.querySelectorAll('.predict .pd-opt')];
  const ob = o.map((e) => e.getBoundingClientRect());
  return { top: y(q('.intro-top')),
    h1: y(q('.intro h1')), h1Text: txt(q('.intro h1')), h1Lines: lines(q('.intro h1')), h1Font: st('.intro h1', 'fontSize'), h1Weight: st('.intro h1', 'fontWeight'),
    lead: y(q('.intro > p')), leadLines: lines(q('.intro > p')), leadFont: st('.intro > p', 'fontSize'), leadText: txt(q('.intro > p')),
    card: y(q('.predict')), pad: [st('.predict', 'paddingTop'), st('.predict', 'paddingLeft')],
    title: y(q('.predict .week-head')), titleText: txt(q('.predict .sec-title')), week: txt(q('.predict .week-head .week-date')),
    box: y(q('.predict .pd-box')),
    clue: y(q('.predict .pd-clue')), clueText: [...document.querySelectorAll('.predict .pd-clue > span')].map(txt).join(' '),
    part: (() => { const a = y(q('#part-stock')), c = y(q('.part .part-sub')); return a && c ? [a[0], c[1]] : null; })(), partText: txt(q('#part-stock')) + '(' + txt(q('.part .week-date')) + '): ' + txt(q('.part .part-sub')),
    stocks: [...document.querySelectorAll('.buy-now ul > li')].map((e) => ({ y: y(e), text: txt(e.querySelector('.row-name')) + '  ' + [...e.querySelectorAll('.row-sub > span')].map(txt).join(' ') + '  [' + e.querySelector('.row-buy').lastChild.textContent.trim() + ']' })),
    gaps: (() => { const b = (s) => { const e = q('.predict ' + s); return e ? e.getBoundingClientRect() : null; }; const g = (a, c) => (a && c ? Math.round(c.top - a.bottom) : null);
      const steps = [['.pd-clue', '.pd-opts'], ['.pd-opts', '.pd-links']].map(([a, c]) => g(b(a), b(c)));
      return { steps, ref: [g(q('.intro > p').getBoundingClientRect(), b('.pd-box'))], same: [g(b('.pd-who'), b('.pd-clue'))] }; })(),
    seen: (() => { const lim = q('.tabbar').getBoundingClientRect().top; const on = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.top < lim && r.bottom > 0; };
      const n = (s) => [...document.querySelectorAll(s)].filter(on).length;
      const all = (s) => [...document.querySelectorAll(s)].filter((e) => on(e) && e.getBoundingClientRect().bottom <= lim).length;
      return { buy: n('.pd-opt[data-action="pick"]:not(:disabled)'), stock: all('.row-buy'), rank: n('table, .row-rank'), chart: n('svg[data-chart], svg[role="img"], canvas'), ask: n('input, textarea, [contenteditable]') }; })(),
    who: y(q('.predict .pd-who')), whoText: txt(q('.predict .pd-who')), whoFont: st('.predict .pd-who', 'fontSize'), whoLines: lines(q('.predict .pd-who')),
    hist: y(q('.predict .pd-past-say')), histText: txt(q('.predict .pd-past-say')),
    links: y(q('.predict .pd-links')), linksText: [...document.querySelectorAll('.predict .pd-links > a')].map(txt),
    acts: y(q('.predict .more-rows')), actsText: [...document.querySelectorAll('.predict .more-rows > *')].map(txt),
    opts: o.map((e, i) => ({ y: [Math.round(ob[i].top), Math.round(ob[i].bottom)], name: txt(e.querySelector('.pd-name')), tag: txt(e.querySelector('.pd-tag')), px: txt(e.querySelector('.pd-px')), buy: e.querySelector('.pd-buy') ? e.querySelector('.pd-buy').textContent : '' })),
    optH: ob.length ? Math.round(ob[0].height) : null, gap: ob.length > 1 ? Math.round(ob[1].top - ob[0].bottom) : null, optFont: st('.predict .pd-opt', 'fontSize'),
    tab: y(q('.tabbar')), tabText: [...document.querySelectorAll('.tabbar a')].filter((e) => e.getBoundingClientRect().width > 0).map(txt) };
}"""


def cols(s):
    """고정폭 글꼴에서 차지하는 칸 수 (한글은 2칸)"""
    return sum(2 if unicodedata.east_asian_width(c) in 'WF' else 1 for c in s)


def drawing(L, w, h, small, after):
    """잰 값으로 그린 첫 화면 배치 그림 (README.md에 그대로 들어가는 줄들). 칸은 잰 y 위치 순서로 놓고, 아래 탭 위에 다 보이는 칸만 그립니다."""
    sp = lambda v: f'{v[0]}~{v[1]}' if v else '-'
    out = [f'{w}×{h} 첫 화면 (y 위치 px)']
    row = lambda y, t: out.append(f'{y:>7}  {t}')
    label = lambda o: '  '.join(x for x in (o['name'], o['tag']) if x)
    nw = max([cols(label(o)) for o in L['opts']] or [0]) + 4
    pw = max([cols(o['px']) for o in L['opts']] or [0])
    items = [(L['h1'], f"제목 {L['h1Lines']}줄 {float(L['h1Font'][:-2]):.0f}px 굵기 {L['h1Weight']}: {L['h1Text']}"),
             (L['title'], f"칸 제목: {L['titleText']} | {L['week']}"),
             (L['lead'], f"규칙({L['leadFont']}) {L['leadText']}"),
             (L['clue'], f"단서: {L['clueText']}"),
             (L['who'], f"질문(민트 칸 {L['whoFont']} {L['whoLines']}줄) {L['whoText']}"),
             (L['hist'], f"지난 답: {L['histText']}"),
             (L['links'], ' '.join('[' + t + ']' for t in L['linksText'])),
             (L['acts'], ' '.join('[' + t + ']' for t in L['actsText'])),
             (L['part'], L['partText'])] + [(s['y'], s['text']) for s in L['stocks']]
    for k, o in enumerate(L['opts']):
        t = f"{label(o)}{' ' * (nw - cols(label(o)) + pw - cols(o['px']))}[{o['px']}{o['buy']}]"
        if k == 0:
            t += f"  높이 {L['optH']}px, 글자 {L['optFont']}"
        items.append((o['y'], t))
    for y, t in sorted((x for x in items if x[0] and x[0][1] > 0 and x[0][1] <= L['tab'][0]), key=lambda x: x[0][0]):
        row(sp(y), t)
    row(sp(L['tab']), f"아래 탭: {' | '.join(L['tabText'])}")
    if after:
        out.append(f"하나 누르면 바로 아래(~{after['end']}px)에 {' | '.join(after['slip'])} {' '.join('[' + t + ']' for t in after['btns'])}")
    s = L['seen']
    out.append(f"이 화면에 있는 것: 살 수 있는 답 {s['buy']}개, 살 수 있는 주식 {s['stock']}개, 순위표 {s['rank']}개, 차트 {s['chart']}개, 검색·채팅 칸 {s['ask']}개")
    if small:
        out.append(f"{small['w']}×{small['h']}에서도 스크롤 없이 보기 {small['n']}개 (끝 {small['last']}px, 아래 탭 {small['tab']}px)")
    return out


def gaps(L):
    """첫 칸의 여백 세 가지. README '휴대폰 첫 화면과 디자인'의 여백 줄이 이 문장을 그대로 씁니다"""
    steps, ref, same = (sorted({x for x in L['gaps'][k] if x is not None}) for k in ('steps', 'ref', 'same'))
    return f"물음과 단서, 보기끼리 {'·'.join(map(str, sorted({*same, L['gap']})))}px, 다음에 볼 것 {'·'.join(map(str, steps))}px, 묶음 사이 {'·'.join(map(str, ref))}px"


results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('  통과  ' if ok else '  실패  ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)


summary = {'taps': 0, 'minTap': 999, 'minFont': 99, 'minRatio': 99, 'maxCls': 0.0, 'font11': 0}
design = {'glass': 0, 'stripe': 0, 'emoji': 0, 'colored': 0, 'grid': 0, 'plain': set(), 'font': set()}
FIT = """() => { const o = [...document.querySelectorAll('.predict .pd-opt')]; const tb = document.querySelector('.tabbar');
  return o.length ? { n: o.length, last: Math.round(o[o.length - 1].getBoundingClientRect().bottom), tab: Math.round(tb ? tb.getBoundingClientRect().top : innerHeight) } : null; }"""
# 보기 하나를 누른 뒤: '내 예측' 칸과 그 안의 버튼이 보기 바로 아래, 아래 탭 위에 나오는지
AFTER = """() => { const r = (e) => e.getBoundingClientRect(); const o = [...document.querySelectorAll('.predict .pd-opt')].pop(); const m = document.querySelector('.predict .pd-mine');
  return m ? { gap: Math.round(r(m).top - r(o).bottom), end: Math.round(r(m).bottom), tab: Math.round(r(document.querySelector('.tabbar')).top), btns: [...m.querySelectorAll('.pd-cal .btn')].map((b) => b.textContent.trim()),
    slip: [...m.querySelectorAll('.pd-slip > div')].map((d) => [...d.children].map((c) => c.textContent.trim()).join(' ')) } : null; }"""
layout = small = after = None
with sync_playwright() as p:
    browser = p.chromium.launch()
    for w, h in SIZES:
        print(f'\n{w}×{h}')
        ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul')
        ctx.add_init_script(FIXED_NOW)
        ctx.add_init_script(CLS_INIT)
        pg = ctx.new_page()
        errors, outside = [], []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        # 다른 사이트에서 받는 파일과, 화면 글자가 기본 글꼴 파일에 없을 때만 받는 둘째 글꼴 파일
        pg.on('request', lambda rq: outside.append(rq.url) if (rq.url.startswith('http') and not rq.url.startswith(BASE)) or 'abm-sans-more' in rq.url else None)
        for name, path in PAGES:
            pg.goto(BASE + path)
            pg.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=60000)
            pg.wait_for_timeout(700)
            r = pg.evaluate(PROBE)
            small = [t for t in r['taps'] if t['w'] < 44 or t['h'] < 44]
            tiny = [t for t in r['text'] if t['size'] < 12]
            dim = [t for t in r['text'] if t['ratio'] < t['need']]
            check(f'{name}: 가로 넘침 없음', r['over'] <= 0, f"{r['over']}px")
            check(f'{name}: 누르는 곳 {len(r["taps"])}개 모두 44×44px 이상', not small, str(small[:5]))
            check(f'{name}: 글자 12px 이상', not tiny, str(tiny[:5]))
            check(f'{name}: 글자 명암비 기준 이상 (글자 {len(r["text"])}곳)', not dim, str(dim[:5]))
            check(f'{name}: 화면 밀림(CLS) {r["cls"]:.3f}', r['cls'] < 0.01)
            check(f'{name}: 그림마다 설명(alt)', r['noAlt'] == 0, str(r['noAlt']))
            summary['taps'] += len(r['taps'])
            summary['minTap'] = min([summary['minTap']] + [min(t['w'], t['h']) for t in r['taps']])
            summary['minFont'] = min([summary['minFont']] + [t['size'] for t in r['text']])
            summary['font11'] += sum(1 for t in r['text'] if t['size'] < 12)
            summary['minRatio'] = min([summary['minRatio']] + [t['ratio'] for t in r['text']])
            summary['maxCls'] = max(summary['maxCls'], r['cls'])
            d = pg.evaluate(DESIGN)
            colored = [g for g in d['grads'] if g['colored']]
            check(f'{name}: 흔한 AI 디자인 없음 (유리 효과 {d["glass"]}, 색 있는 그라데이션 {len(colored)}, 두꺼운 한쪽 색 띠 {d["stripe"]}, 이모지 {d["emoji"]}, 카드·숫자 상자 격자 {d["cardGrid"]})',
                  d['glass'] == 0 and not colored and d['stripe'] == 0 and d['emoji'] == 0 and d['cardGrid'] == 0, str(colored[:3]))
            design['glass'] += d['glass']; design['stripe'] += d['stripe']; design['emoji'] += d['emoji']; design['colored'] += len(colored); design['grid'] += d['cardGrid']
            design['plain'].update(g['el'] for g in d['grads'] if not g['colored']); design['font'].add(d['font'])
            if name == '종목':
                left = pg.evaluate("""() => { const out = {}; const x0 = document.querySelector('.stock-head').getBoundingClientRect().left;
                  for (const s of ['.stock-head .stock-price', '.stock-chg', '.stock-head .small', '.chart-unit', '.chart-wrap .more-row', '#app .sec-title', '#app .sec p']) {
                    const e = document.querySelector(s); if (!e) continue; const g = document.createRange(); g.selectNodeContents(e); const r = g.getClientRects()[0]; if (r) out[s] = Math.round(r.left - x0); } return out; }""")
                check(f'종목: 가격, 차트, 근거, 아래 칸의 왼쪽 시작선이 하나 ({sorted(set(left.values()))}px, {len(left)}곳)', len(left) >= 6 and len(set(left.values())) == 1, str(left))
            if name == '첫 화면' and (w, h) == (390, 844):
                f = pg.evaluate(FIT)
                check(f'390×844 첫 화면: 보기 {f and f["n"]}개가 아래 탭 위에 다 들어감 ({f and f["last"]}px ≤ {f and f["tab"]}px)', bool(f) and f['n'] >= 3 and f['last'] <= f['tab'], str(f))
                layout = pg.evaluate(LAYOUT)
                pg.locator('.predict .pd-opt').nth(1).tap()
                pg.wait_for_timeout(250)
                after = pg.evaluate(AFTER)
                check(f'390×844 첫 화면: 하나 누르면 보기 바로 아래에 내 예측과 할 일 버튼 {len(after["btns"]) if after else 0}개가 아래 탭 위에 나옴 ({after})',
                      bool(after) and 0 <= after['gap'] <= 16 and after['end'] <= after['tab'] and len(after['btns']) == 2 and len(after['slip']) == 3)
                pg.locator('.predict .pd-opt').nth(1).tap()  # 취소하고 다음 화면으로
                pg.wait_for_timeout(100)
        check('화면 오류 없음', not errors, str(errors[:3]))
        check('다른 사이트에서 받는 파일 없음, 화면 글자가 모두 글꼴 한 파일 안에 있음', not outside, str(outside[:3]))
        ctx.close()
    print('\n가장 작은 휴대폰, 글꼴이 1.2초 늦게 올 때')
    for w, h in ((320, 568), (430, 800)):
        ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul')
        ctx.add_init_script(FIXED_NOW)
        ctx.add_init_script(CLS_INIT)
        ctx.route('**/fonts/abm-sans.woff2', lambda r: (time.sleep(1.2), r.continue_()))
        pg = ctx.new_page()
        pg.goto(BASE + '/')
        pg.wait_for_function("document.documentElement.dataset.ready === '1' && document.fonts.check('700 16px \"ABM Sans\"')", timeout=60000)
        pg.wait_for_timeout(700)
        cls, f = pg.evaluate(PROBE)['cls'], pg.evaluate(FIT)
        check(f'{w}×{h} 첫 화면: 글꼴이 늦게 와도 화면 밀림 {cls:.3f}', cls < 0.01)
        check(f'{w}×{h} 첫 화면: 보기 {f and f["n"]}개가 아래 탭 위에 다 보임 ({f and f["last"]}px ≤ {f and f["tab"]}px)', bool(f) and f['last'] <= f['tab'], str(f))
        if w == 320 and f:
            small = {'w': w, 'h': h, **f}
        ctx.close()
    browser.close()
server.shutdown()

sum_line = (f"요약: 페이지 {len(PAGES)}종 × 폭 {len(SIZES)}가지, 누르는 곳 {summary['taps']}개 가장 작은 변 {summary['minTap']}px, 가장 작은 글자 {summary['minFont']:g}px"
            f", 가장 낮은 명암비 {summary['minRatio']}:1, " + ('CLS 모두 0.01 미만' if summary['maxCls'] < 0.01 else f"CLS 최대 {summary['maxCls']:.3f}"))
design_line = (f"디자인: 유리 효과 {design['glass']}곳, 색 있는 그라데이션 {design['colored']}곳, "
               f"두꺼운 한쪽 색 띠 {design['stripe']}곳, 화면 이모지 {design['emoji']}개, 카드·숫자 상자 격자 {design['grid']}곳, 글꼴 {', '.join(sorted(design['font']))}")
draw = drawing(layout, 390, 844, small, after) if layout else []
print()
for ln in draw + [design_line, sum_line]:
    print(ln)
# README.md에 같은 줄이 그대로 있는지 (그림은 줄마다. 목록 안 코드 칸에 들여 쓴 줄도 있어 줄 앞뒤 공백은 빼고 견줌)
readme = [ln.strip() for ln in (ROOT / 'README.md').read_text(encoding='utf-8').splitlines()]
missing = [ln for ln in draw + [design_line, sum_line] if ln.strip() not in readme]
check(f'README.md의 첫 화면 배치 그림({len(draw)}줄)·디자인·요약 줄이 이번에 잰 값과 같음', bool(draw) and not missing, '; '.join(missing[:3]))
gap_line = gaps(layout) if layout else ''
check(f'README.md의 여백 줄이 이번에 잰 값과 같음 ({gap_line})', bool(gap_line) and any(gap_line in ln for ln in readme))
print('결과:', '모두 통과' if all(results) else f'실패 {results.count(False)}개')
sys.exit(0 if all(results) else 1)
