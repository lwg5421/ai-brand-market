"""휴대폰 화면 점검: 폭 360·390·430px에서 첫 화면·업종·종목·질문 페이지를 실제 브라우저로 잽니다.

    python tests/mobile_check.py          # _site/를 만들어 이 컴퓨터 안에서 띄움

1) 가로 넘침 없음 (문서 폭 = 화면 폭)
2) 누르는 곳(버튼, 탭, 보기, 종목 줄, 입력 칸)이 44×44px 이상. 모양은 작게 두고 보이지 않는 누름 영역(::after)을
   넓힌 곳은 그 영역까지 넣어 잽니다. 글 속 링크는 글자 크기를 따르므로 뺍니다 (WCAG 2.5.8의 예외와 같음).
3) 글자 11px 이상
4) 글자 명암비: 작은 글씨 4.5:1, 큰 글씨(24px 이상, 굵게 18.66px 이상) 3:1 이상
5) 화면 밀림(CLS) 0.01 미만
6) 그림마다 설명(alt)
7) 390×844 첫 화면: 다음 주 답 보기 4개가 아래 탭 위에 다 들어감. 칸마다 위치(px)와 글자 크기를 적어 냄
8) 흔한 AI 디자인 없음: 유리 효과(backdrop-filter) 0, 색 있는 그라데이션 0, 두꺼운 한쪽 색 띠 0, 화면 글자 속 이모지 0,
   카드·숫자 상자 격자(테두리나 바탕이 있는 칸 4개 이상이 2줄×2칸 이상) 0. 한 줄 띠(지난 답 주별 칸, 요일)는 시간 순서라 격자로 세지 않음
필요: pip install playwright
"""
import functools
import http.server
import json
import pathlib
import re
import subprocess
import sys
import threading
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
SIZES = [(360, 780), (390, 844), (430, 932)]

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
# 390×844 첫 화면의 배치: 칸마다 위아래 위치(px), 글자 크기, 안쪽 여백
LAYOUT = r"""() => {
  const y = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; };
  const st = (sel, p) => { const e = document.querySelector(sel); return e ? getComputedStyle(e)[p] : null; };
  const o = [...document.querySelectorAll('.predict .pd-opt')];
  const ob = o.map((e) => e.getBoundingClientRect());
  return { h1: y('.intro h1'), h1Font: st('.intro h1', 'fontSize'), h1Weight: st('.intro h1', 'fontWeight'),
    card: y('.predict'), pad: [st('.predict', 'paddingTop'), st('.predict', 'paddingLeft')], ask: y('.predict .pd-ask'), who: y('.predict .pd-who'),
    whoFont: st('.predict .pd-who', 'fontSize'), hist: y('.predict .pd-hist'),
    opts: ob.length ? [Math.round(ob[0].top), Math.round(ob[ob.length - 1].bottom)] : null, optH: ob.length ? Math.round(ob[0].height) : null,
    gap: ob.length > 1 ? Math.round(ob[1].top - ob[0].bottom) : null, optFont: st('.predict .pd-opt', 'fontSize'), tab: y('.tabbar') };
}"""

results = []


def check(name, ok, detail=''):
    results.append(ok)
    print(('  통과  ' if ok else '  실패  ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)


summary = {'taps': 0, 'minTap': 999, 'minFont': 99, 'minRatio': 99, 'maxCls': 0.0, 'font11': 0}
design = {'glass': 0, 'stripe': 0, 'emoji': 0, 'colored': 0, 'grid': 0, 'plain': set(), 'font': set()}
layout = None
with sync_playwright() as p:
    browser = p.chromium.launch()
    for w, h in SIZES:
        print(f'\n{w}×{h}')
        ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2, is_mobile=True, has_touch=True, locale='ko-KR', timezone_id='Asia/Seoul')
        ctx.add_init_script(CLS_INIT)
        pg = ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        for name, path in PAGES:
            pg.goto(BASE + path)
            pg.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=60000)
            pg.wait_for_timeout(700)
            r = pg.evaluate(PROBE)
            small = [t for t in r['taps'] if t['w'] < 44 or t['h'] < 44]
            tiny = [t for t in r['text'] if t['size'] < 11]
            dim = [t for t in r['text'] if t['ratio'] < t['need']]
            check(f'{name}: 가로 넘침 없음', r['over'] <= 0, f"{r['over']}px")
            check(f'{name}: 누르는 곳 {len(r["taps"])}개 모두 44×44px 이상', not small, str(small[:5]))
            check(f'{name}: 글자 11px 이상', not tiny, str(tiny[:5]))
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
            if name == '첫 화면' and (w, h) == (390, 844):
                f = pg.evaluate("""() => { const o = [...document.querySelectorAll('.predict .pd-opt')]; const tb = document.querySelector('.tabbar');
                  return o.length ? { n: o.length, last: Math.round(o[o.length - 1].getBoundingClientRect().bottom), tab: Math.round(tb ? tb.getBoundingClientRect().top : innerHeight) } : null; }""")
                check(f'390×844 첫 화면: 보기 {f and f["n"]}개가 아래 탭 위에 다 들어감 ({f and f["last"]}px ≤ {f and f["tab"]}px)', bool(f) and f['n'] >= 4 and f['last'] <= f['tab'], str(f))
                layout = pg.evaluate(LAYOUT)
        check('화면 오류 없음', not errors, str(errors[:3]))
        ctx.close()
    browser.close()
server.shutdown()

print(f"\n요약: 페이지 {len(PAGES)}종 × 폭 {len(SIZES)}가지, 누르는 곳 {summary['taps']}개의 가장 작은 변 {summary['minTap']}px, 가장 작은 글자 {summary['minFont']:g}px"
      f"(12px 미만 {summary['font11']}곳), 가장 낮은 명암비 {summary['minRatio']}:1, CLS 최대 {summary['maxCls']:.3f}")
if layout:
    L = layout
    span = lambda v: f'{v[0]}~{v[1]}px' if v else '-'
    print(f"390×844 첫 화면 배치: 제목 {span(L['h1'])}({L['h1Font']} 굵기 {L['h1Weight']}), 예측 칸 {L['card'][0] if L['card'] else '-'}px부터(안쪽 {L['pad'][0]}·{L['pad'][1]}), "
          f"질문 {span(L['ask'])}, AI {span(L['who'])}({L['whoFont']}), 지난 답 {span(L['hist'])}, 보기 4개 {span(L['opts'])}(한 줄 {L['optH']}px, 사이 {L['gap']}px, {L['optFont']}), "
          f"아래 탭 {span(L['tab'])}")
print(f"디자인: 유리 효과 {design['glass']}곳, 색 있는 그라데이션 {design['colored']}곳(무채색 페이드 {', '.join(sorted(design['plain'])) or '없음'}), "
      f"두꺼운 한쪽 색 띠 {design['stripe']}곳, 화면 이모지 {design['emoji']}개, 카드·숫자 상자 격자 {design['grid']}곳, 글꼴 {', '.join(sorted(design['font']))}")
print('결과:', '모두 통과' if all(results) else f'실패 {results.count(False)}개')
sys.exit(0 if all(results) else 1)
