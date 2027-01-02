"""PC 오른쪽 '보유 종목' 칸을 실제 브라우저로 확인하는 점검.

    python tests/panel_check.py                          # 서버 없는 판 + 미리보기(실시간 값): _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/panel_check.py --nolive                 # 서버 없는 판, 실시간 없이(주 시세)
    python tests/panel_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    E2E_ENGINE=webkit python tests/panel_check.py        # 사파리와 같은 엔진

1) 화면 폭 15가지(390~2560): 1024px부터 오른쪽 막대, 1600px부터 칸이 열린 채 내용을 밀어냄. 가로 넘침 없음.
   첫 화면부터 자리가 맞아 흔들리지 않음(앱 스크립트를 막아도 같은 자리, CLS).
2) 1280px(겹쳐 열기): 버튼·Esc·키보드·내용 누르기로 열고 닫기, 새 화면에선 닫혀 있음(기억 안 함).
   시작·사기·팔기 뒤 숫자가 '내 자산' 화면과 같음(주식 + 현금 = 총자산, 종목 합 = 주식, 막대 수익률 = 칸 수익률).
   칸의 종목 줄은 첫 화면·업종·질문 화면 어디서 눌러도 맞는 종목 화면으로 감. 글자 대비, 누르는 크기, 중복 id.
3) 1600px(밀어내는 가장 좁은 폭): 연 상태 기억(첫 화면부터), 가운데 창·알림이 내용 칸 한가운데, 칸을 열고 닫으면 차트를 새 폭으로 다시 그림,
   창 크기를 바꿔도 맞음, 다시 그려도 칸 안 키보드 자리 유지, 미리보기 실시간 값이 칸과 '내 자산' 화면에서 함께 움직임(시계 10분).
4) 휴대폰: 열어 둔 기억이 있어도 막대·칸이 없음.
필요: pip install playwright
"""
import functools
import http.server
import os
import pathlib
import re
import subprocess
import sys
import threading

from playwright.sync_api import TimeoutError as PwTimeout, sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
args = [a for a in sys.argv[1:] if not a.startswith('--')]
if args:
    base = args[0].rstrip('/')
    MODE = 'server'
else:
    subprocess.run(['node', str(ROOT / 'tools' / 'build_site.mjs')], check=True, stdout=subprocess.DEVNULL)

    class BusyServer(http.server.ThreadingHTTPServer):
        request_queue_size = 128  # 기본 5개면 Windows에서 바쁠 때 CSS 같은 요청이 끊겨 화면이 틀어진 채 시험될 수 있음

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    server = BusyServer(('127.0.0.1', 0), functools.partial(QuietHandler, directory=str(ROOT / '_site')))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base = f'http://127.0.0.1:{server.server_address[1]}'
    MODE = 'nolive' if '--nolive' in sys.argv else 'preview'
SERVER = MODE == 'server'
LIVE = MODE in ('preview', 'server')
ENGINE = os.environ.get('E2E_ENGINE', 'chromium')
PV = '?preview=1' if MODE == 'preview' else ''
STORE = 'ai-brand-market.v1'
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('  통과  ' if ok else '  실패  ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)


def money(t):
    t = t.replace(',', '')
    m = re.search(r'([+-]?)(\d+)원', t)
    return (-1 if m.group(1) == '-' else 1) * int(m.group(2)) if m else None


GEOM = r"""() => {
  const r = (sel) => { const e = document.querySelector(sel); if (!e) return null; const b = e.getBoundingClientRect();
    const vis = !!e.getClientRects().length && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden';
    return { l: b.left, r: b.right, w: b.width, h: b.height, t: b.top, vis }; };
  const d = document.documentElement;
  return { vw: d.clientWidth, sw: d.scrollWidth, cls: d.className, app: r('#app'), rail: r('.rp-rail'), panel: r('#rpanel'),
    btn: r('.rp-toggle'), exp: document.querySelector('.rp-toggle') && document.querySelector('.rp-toggle').getAttribute('aria-expanded'),
    hidden: document.getElementById('rpanel') ? document.getElementById('rpanel').hidden : null };
}"""

PANEL = r"""() => {
  const p = document.getElementById('rpanel');
  const q = (s) => p.querySelector(s);
  const tx = (s) => (q(s) ? q(s).textContent.trim() : null);
  return { label: tx('.rp-label'), total: tx('.rp-total'), gain: tx('.rp-gain .num'), gainCls: q('.rp-gain .num') ? q('.rp-gain .num').className : null,
    stocks: p.querySelector('.rp-split div:nth-child(1) dd') ? p.querySelector('.rp-split div:nth-child(1) dd').textContent.trim() : null,
    cash: p.querySelector('.rp-split div:nth-child(2) dd') ? p.querySelector('.rp-split div:nth-child(2) dd').textContent.trim() : null,
    count: tx('.rp-sub .num'), empty: tx('.empty'), guest: !!q('.rp-guest'), note: tx('.rp-note'),
    rows: [...p.querySelectorAll('a.row')].map(a => ({ name: a.querySelector('.row-name').textContent.trim(), sub: a.querySelector('.row-sub').textContent.trim(),
      val: a.querySelector('.row-price').textContent.trim(), href: a.href })),
    live: !!q('[data-live-total]'), mini: document.querySelector('.rp-mini') ? document.querySelector('.rp-mini').textContent.trim() : null };
}"""

CONTRAST = r"""() => {
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  // 바탕색: 반투명이면 그 아래 바탕과 섞어 화면에 실제로 보이는 색으로 (잠깐 옅게 칠하는 깜빡임도 보이는 그대로 잼)
  const bgOf = (el) => { const layers = []; for (let n = el; n; n = n.parentElement) { const m = (getComputedStyle(n).backgroundColor.match(/[\d.]+/g) || []).map(Number); const a = m.length > 3 ? m[3] : m.length ? 1 : 0; if (a > 0) { layers.push([m[0], m[1], m[2], a]); if (a >= 1) break; } } let c = [255, 255, 255]; for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, a] = layers[i]; c = [r * a + c[0] * (1 - a), g * a + c[1] * (1 - a), b * a + c[2] * (1 - a)]; } return `rgb(${c.join(', ')})`; };
  const out = [];
  document.querySelectorAll('#rpanel *, .rp-rail *').forEach((e) => {
    const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || !e.getClientRects().length) return;
    const cs = getComputedStyle(e);
    const a = lum(cs.color), b = lum(bgOf(e));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(cs.fontSize), bold = Number(cs.fontWeight) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    out.push({ text: e.textContent.trim().slice(0, 24), ratio: Math.round(ratio * 100) / 100, need });
  });
  return out;
}"""


def ready(pg):
    pg.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=60000)


def settle(pg):
    pg.wait_for_timeout(250)
    if pg.locator('#sheet-root .tour-sheet').count():
        pg.keyboard.press('Escape')
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")


def stock_hrefs(pg):
    return pg.evaluate(r"""() => [...new Set([...document.querySelectorAll('#app a.row')].map(a => a.href)
      .filter(h => /\/c\/[^/]+\/[^/]+\/$/.test(new URL(h).pathname)))]""")


def start(pg, nick, via='.rpanel [data-action=start]'):
    pg.click(via)
    pg.wait_for_selector('.tour-sheet')
    pg.fill('#nick', nick)
    pg.click('button[form=start-form]')
    pg.wait_for_function(f"!!localStorage.getItem('{STORE}') && !document.querySelector('#sheet-root .sheet')", timeout=30000)
    pg.wait_for_timeout(300)


def trade(pg, side, step=2):
    pg.click(f'button[data-side={side}]')
    pg.wait_for_selector('#amt')
    if side == 'sell':
        pg.click('[data-q=all]')
    else:
        for _ in range(step):
            pg.click("[data-step='1']")
    pg.click('#trade-go')
    try:
        pg.wait_for_selector('.toast.show', timeout=5000)
    except PwTimeout:  # 누르는 사이 값이 움직이면 앱이 새 금액을 보여 주고 다시 누르게 함. 그 글이 떴을 때만 사람처럼 한 번 더 누름
        msg = pg.inner_text('#trade-err')
        print('  알림  누르는 사이 값이 바뀜:', msg, flush=True)
        if '다시 눌러' not in msg:
            raise
        pg.click('#trade-go')
        pg.wait_for_selector('.toast.show', timeout=30000)
    pg.wait_for_function("!document.querySelector('#sheet-root .sheet')", timeout=30000)
    pg.wait_for_timeout(300)


def buy_some(pg, hrefs, n):
    bought = []
    for h in hrefs:
        if len(bought) >= n:
            break
        pg.goto(h)
        ready(pg)
        settle(pg)
        b = pg.locator('button[data-side=buy]')
        if not b.count() or b.is_disabled():
            continue
        if pg.get_attribute('.rp-toggle', 'aria-expanded') == 'true' and pg.evaluate("!document.documentElement.classList.contains('rp-push')"):
            pg.click('.rp-toggle')
        trade(pg, 'buy')
        bought.append((h, pg.evaluate("document.querySelector('.stock-name, h1').textContent.trim()")))
    return bought


def ensure_open(pg):
    if pg.get_attribute('.rp-toggle', 'aria-expanded') != 'true':
        pg.click('.rp-toggle')
        pg.wait_for_timeout(100)


with sync_playwright() as p:
    br = getattr(p, ENGINE).launch()
    errs = []

    # 오른쪽 막대는 담을 것이 생긴 뒤부터(시작했거나, 관심·최근 본 종목이 있으면) 나오므로, 아래 시험은 종목을 본 적 있는 사람으로 엶. 처음 온 사람은 1-2에서 따로
    SEEN = "try { if (localStorage.getItem('abm.recent') === null) localStorage.setItem('abm.recent', '[]'); } catch (e) { /* 빈 창 */ }"

    def ctx(w, h=900, seen=True):
        c = br.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', timezone_id='Asia/Seoul')
        if seen:
            c.add_init_script(SEEN)
        pg = c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # 파일 요청이 끊기면(일부러 막은 app.js, 화면을 옮기며 취소된 것은 빼고) 오류로: 끊긴 채 그려진 화면을 시험하지 않게
        pg.on('requestfailed', lambda r: None if r.url.endswith('/js/app.js') or 'ERR_ABORTED' in str(r.failure) else errs.append(f'요청 끊김: {r.url} {r.failure}'))
        return c, pg

    # ---------- 1. 화면 폭마다: 막대·칸이 보이는지, 넘침, 내용 자리 ----------
    widths = [390, 768, 1023, 1024, 1180, 1279, 1280, 1366, 1440, 1536, 1599, 1600, 1680, 1920, 2560]
    app_r = {}
    for w in widths:
        c, pg = ctx(w)
        pg.goto(base + '/' + PV)
        ready(pg)
        g = pg.evaluate(GEOM)
        pc, wide = w >= 1024, w >= 1600
        ok = (g['rail']['vis'] == pc and g['panel']['vis'] == wide and (g['exp'] == 'true') == wide and g['sw'] <= g['vw']
              and ('rp-push' in g['cls']) == wide and ('rp-open' in g['cls']) == wide)
        if pc:
            ok = ok and g['app']['r'] <= g['rail']['l'] + 0.5 and abs(g['rail']['w'] - (72 if w >= 1280 else 64)) < 0.5
        if wide:
            ok = ok and g['app']['r'] <= g['panel']['l'] + 0.5 and abs(g['panel']['r'] - g['rail']['l']) < 0.5 and abs(g['panel']['w'] - 328) < 0.5
        if not pc:
            ok = ok and g['app']['w'] <= w and 'rp-open' not in g['cls']
        # 차트 눈금 글씨: 차트를 놓인 자리의 폭으로 그려 어느 화면에서도 줄어들지 않음 (SVG 배율까지 곱한 실제 크기)
        small = pg.evaluate("""() => Math.min(99, ...[...document.querySelectorAll('svg.chart')].flatMap((s) => { const k = s.getBoundingClientRect().width / s.viewBox.baseVal.width;
          return [...s.querySelectorAll('text')].map((t) => parseFloat(t.getAttribute('font-size')) * k); }))""")
        check(f'폭 {w}: 첫 화면 차트의 가장 작은 글씨 {small:.1f}px ≥ 11.5px', 11.5 <= small < 99)
        check(f'폭 {w}: 막대 {"보임" if pc else "없음"}, 칸 {"열림(밀어냄)" if wide else "닫힘"}, 가로 넘침 없음', ok, str({k: g[k] for k in ('vw', 'sw', 'cls', 'exp')}) + f" app={g['app']} rail={g['rail']} panel={g['panel']}")
        app_r[w] = g['app']['r']
        if ENGINE == 'chromium' and w in (1280, 1680, 1920):
            cls = pg.evaluate("""() => new Promise((res) => { let s = 0; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) s += e.value; })
              .observe({ type: 'layout-shift', buffered: true }); setTimeout(() => res(s), 400); })""")
            check(f'폭 {w}: 화면 흔들림(CLS) {cls:.4f} < 0.02', cls < 0.02)
        c.close()

    # 앱 스크립트를 막아도(=첫 화면) 내용 자리가 같은지: 페이지 머리 스크립트가 미리 자리를 잡음
    for w in (1280, 1680, 1920):
        c, pg = ctx(w)
        pg.route('**/js/app.js', lambda r: r.abort())
        pg.goto(base + '/' + PV, wait_until='load')
        g = pg.evaluate(GEOM)
        check(f'폭 {w}: 앱 스크립트 전 첫 화면도 같은 자리 (흔들림 없음)', abs(g['app']['r'] - app_r[w]) < 0.5, f"before={g['app']['r']} after={app_r[w]}")
        c.close()

    # ---------- 1-2. 처음 온 사람: 담을 것이 없으면 빈 막대·칸을 세워 두지 않음 ----------
    for w in (1024, 1280, 1600, 1920):
        c, pg = ctx(w, seen=False)
        pg.goto(base + '/' + PV)
        ready(pg)
        g = pg.evaluate(GEOM)
        cls = pg.evaluate("""() => new Promise((res) => { let s = 0; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) s += e.value; })
          .observe({ type: 'layout-shift', buffered: true }); } catch (e) { /* 이 브라우저는 안 잼 */ } setTimeout(() => res(s), 400); })""")
        check(f'폭 {w}, 처음 온 사람: 막대·칸 없이 내용이 오른쪽 끝까지, 넘침·흔들림 없음', not g['rail']['vis'] and not g['panel']['vis'] and 'rp-' not in g['cls']
              and abs(g['app']['r'] - g['vw']) < 0.5 and g['sw'] <= g['vw'] and cls < 0.02, f"{g} cls={cls}")
        if w != 1280:
            c.close()
            continue
        # 종목 화면을 열면 그 화면은 그대로 두고 다음 화면부터, 관심에 담으면 바로 나옴
        href = stock_hrefs(pg)[0]
        pg.goto(href)
        ready(pg)
        g1 = pg.evaluate(GEOM)
        pg.goto(base + '/')
        ready(pg)
        g2 = pg.evaluate(GEOM)
        check('1280, 처음 온 사람: 종목을 연 화면은 그대로, 다음 화면부터 막대가 나옴', not g1['rail']['vis'] and g2['rail']['vis'] and not g2['panel']['vis'] and abs(g2['app']['r'] - g2['rail']['l']) < 0.5, f'{g1} {g2}')
        c.close()
        c, pg = ctx(w, seen=False)
        pg.goto(href)
        ready(pg)
        pg.click('#app .watch-btn')
        pg.wait_for_selector('.toast.show')
        g3 = pg.evaluate(GEOM)
        check('1280, 처음 온 사람: 관심에 담으면 그 화면에서 바로 막대가 나옴', g3['rail']['vis'] and g3['sw'] <= g3['vw'], str(g3))
        c.close()

    # ---------- 2. 겹쳐 여는 폭 (1280) ----------
    c, pg = ctx(1280)
    pg.goto(base + '/' + PV)
    ready(pg)
    settle(pg)
    g0 = pg.evaluate(GEOM)
    check('1280: 처음엔 닫힘', g0['exp'] == 'false' and g0['hidden'] is True and not g0['panel']['vis'])
    pg.click('.rp-toggle')
    g1 = pg.evaluate(GEOM)
    check('1280: 버튼으로 열림, 내용은 그대로(겹쳐 열림)', g1['exp'] == 'true' and g1['panel']['vis'] and abs(g1['app']['r'] - g0['app']['r']) < 0.5 and 'rp-push' not in g1['cls'])
    check('1280: 칸 폭 328, 막대 바로 왼쪽', abs(g1['panel']['w'] - 328) < 0.5 and abs(g1['panel']['r'] - g1['rail']['l']) < 0.5)
    check('1280: 손님은 시작 버튼', pg.evaluate(PANEL)['guest'])
    pg.keyboard.press('Escape')
    check('1280: Esc로 닫힘', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false' and pg.evaluate("document.getElementById('rpanel').hidden"))
    # 키보드: 막대 버튼 → Enter → Tab은 칸의 닫기 → Enter로 닫히고 막대 버튼으로 돌아옴
    pg.focus('.rp-toggle')
    pg.keyboard.press('Enter')
    pg.keyboard.press('Tab')
    a1 = pg.evaluate("document.activeElement.className")
    pg.keyboard.press('Enter')
    a2 = pg.evaluate("document.activeElement.className")
    check('1280: 키보드로 열고 Tab → 닫기 → Enter로 닫힌 뒤 막대 버튼에 머묾', 'rp-close' in a1 and 'rp-toggle' in a2 and pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false', f'{a1} / {a2}')
    # 내용 쪽을 누르면 닫힘
    pg.click('.rp-toggle')
    pg.mouse.click(g0['app']['l'] + 30, 400)
    check('1280: 내용 쪽을 누르면 닫힘', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false')
    # 칸에서 시작
    pg.click('.rp-toggle')
    start(pg, '오른쪽칸')
    d = pg.evaluate(PANEL)
    check('1280: 칸에서 시작한 뒤 칸이 그대로 열려 있음', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'true')
    check('시작 직후: 이름·1,000만 원·처음보다 0원·주식 0원·현금 1,000만 원·종목 0',
          d['label'] == '오른쪽칸님의 자산' and money(d['total']) == 10000000 and d['gain'].startswith('0원') and '0.00%' in d['gain']
          and money(d['stocks']) == 0 and money(d['cash']) == 10000000 and d['count'] == '0' and d['empty'], str(d))
    check('시작 직후: 막대에 수익률 0.00%', d['mini'] == '0.00%', d['mini'])
    pg.reload()
    ready(pg)
    check('1280: 새로 열면 다시 닫힘 (겹쳐 여는 폭은 기억 안 함)', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false')
    hrefs = stock_hrefs(pg)
    bought = buy_some(pg, hrefs, 3)
    check('종목 3개 삼', len(bought) == 3, str(bought))
    pg.goto(base + '/#/me')
    ready(pg)
    ensure_open(pg)
    d = pg.evaluate(PANEL)
    me_list = pg.evaluate(r"""() => [...document.querySelectorAll('#app a.row')].filter(a => /^[0-9.,]+주 · /.test(a.querySelector('.row-sub') ? a.querySelector('.row-sub').textContent.trim() : '')).map(a => [a.querySelector('.row-name').textContent.trim(), a.querySelector('.row-sub').textContent.trim()])""")
    me_rows = [x[0] for x in me_list]
    check('가진 종목 3, 이름과 순서가 내 자산 화면과 같음', d['count'] == '3' and [r['name'] for r in d['rows']] == me_rows, f"{[r['name'] for r in d['rows']]} vs {me_rows}")
    check('주식 + 현금 = 총자산 (반올림 2원 안)', abs(money(d['stocks']) + money(d['cash']) - money(d['total'])) <= 2, str(d))
    check('종목 금액 합 = 주식 (반올림 4원 안)', abs(sum(money(r['val']) for r in d['rows']) - money(d['stocks'])) <= 4, str(d))
    check('처음보다 금액 = 총자산 - 1,000만 원 (반올림 2원 안)', abs(money(d['gain']) - (money(d['total']) - 10000000)) <= 2, str(d))
    gp = re.search(r'\(([+-]?[\d.]+%)\)', d['gain']).group(1)
    check('막대의 수익률 = 칸의 수익률', d['mini'] == gp, f"{d['mini']} vs {gp}")
    sub_ok = all(re.fullmatch(r'[0-9.,]+주 · 평단 [0-9,]+원', r['sub']) for r in d['rows'])
    check('종목 줄 아래 글씨는 "N주 · 평단 X원"', sub_ok, str([r['sub'] for r in d['rows']]))
    check('칸의 수량·평단가 = 내 자산 화면의 수량·평단가', [r['sub'] for r in d['rows']] == [x[1] for x in me_list], f"{[r['sub'] for r in d['rows']]} vs {me_list}")
    if d['live'] or MODE == 'preview':
        check('실시간: 칸에 실시간 표시가 붙음', d['live'] and ('미리보기' in (d['note'] or '') or SERVER), d['note'])
        a, b = pg.evaluate("[document.querySelector('#rpanel .rp-total').textContent, document.querySelector('#app [data-live-total]').textContent]")
        check('실시간: 칸 총자산 = 내 자산 화면 총자산', a == b, f'{a} / {b}')
    else:
        check('주 시세: 실시간 표시 없이 "주 시세로 계산" 안내', not d['live'] and '주 시세로 계산' in (d['note'] or ''), str(d['note']))
        tot = pg.evaluate("document.querySelector('#app .asset') ? document.querySelector('#app .asset').textContent : ''")
        check('주 시세: 칸 총자산이 내 자산 화면에도 그대로 있음', d['total'] in tot, d['total'])
    # 칸의 종목 줄 → 그 종목 화면
    first = d['rows'][0]
    pg.click('#rpanel a.row >> nth=0')
    pg.wait_for_url(first['href'])
    ready(pg)
    nm = pg.evaluate("document.querySelector('.stock-name, h1').textContent.trim()")
    check('칸 종목 줄을 누르면 그 종목 화면으로 감', first['name'] in nm, f"{first['name']} / {nm}")
    check('1280: 새 화면에서는 칸이 닫혀 있음', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false')
    trade(pg, 'sell')
    ensure_open(pg)
    d = pg.evaluate(PANEL)
    check('전부 판 뒤: 칸 종목 2개, 판 종목 없음', d['count'] == '2' and first['name'] not in [r['name'] for r in d['rows']], str([r['name'] for r in d['rows']]))
    # 업종·질문 화면에서도 링크가 맞는지
    pg.goto(base + '/')
    ready(pg)
    cat = pg.evaluate(r"""() => [...document.querySelectorAll('#app a')].filter(a => !a.closest('#ai-vix')).map(a => a.href).find(h => /\/c\/[^/]+\/$/.test(new URL(h).pathname))""")
    qh = None
    for h in [cat] + [x[0] for x in bought] + hrefs[:10]:
        pg.goto(h)
        ready(pg)
        qh = pg.evaluate(r"""() => [...document.querySelectorAll('a')].map(a => a.href).find(h => /\/q\/[^/]+\/$/.test(new URL(h).pathname))""")
        if qh:
            break
    for label, url in (('업종', cat), ('질문', qh)):
        if not url:
            check(f'{label} 화면 주소 찾음', False)
            continue
        pg.goto(url)
        ready(pg)
        ensure_open(pg)
        r0 = pg.evaluate(PANEL)['rows'][0]
        pg.click('#rpanel a.row >> nth=0')
        pg.wait_for_url(r0['href'])
        ready(pg)
        nm = pg.evaluate("document.querySelector('.stock-name, h1').textContent.trim()")
        check(f'{label} 화면에서 칸 종목 줄 → 맞는 종목 화면', r0['name'] in nm and re.search(r'/c/[^/]+/[^/]+/$', pg.url.split('#')[0].split('?')[0]), f'{r0} / {pg.url} / {nm}')
    # 첫 화면에서 '내 자산 화면 열기' → #/me, 겹쳐 연 칸은 닫힘
    pg.goto(base + '/')
    ready(pg)
    ensure_open(pg)
    pg.click('#rpanel .rp-more')
    pg.wait_for_function("location.hash === '#/me'")
    pg.wait_for_timeout(200)
    check("1280: '내 자산 화면 열기' → 내 자산 화면, 칸은 닫힘", pg.get_attribute('.rp-toggle', 'aria-expanded') == 'false' and pg.locator('#app .asset').count() > 0)
    # 접근성: 대비, 누르는 크기, 참조
    ensure_open(pg)
    bad = [x for x in pg.evaluate(CONTRAST) if x['ratio'] < x['need']]
    check('글자 대비 기준 이상 (칸·막대 모든 글자)', not bad, str(bad))
    sz = pg.evaluate("[...document.querySelectorAll('.rp-toggle, .rp-close, #rpanel a.row, #rpanel .rp-more')].map(e => { const b = e.getBoundingClientRect(); return [e.className, Math.round(b.width), Math.round(b.height)]; })")
    check('누르는 곳 크기 40px 이상 (막대 버튼, 닫기, 종목 줄, 화면 열기)', all(w >= 40 and h >= 40 for _, w, h in sz), str(sz))
    check('aria-controls 대상이 있고, 칸 이름표가 있음', pg.evaluate("!!document.getElementById(document.querySelector('.rp-toggle').getAttribute('aria-controls')) && document.getElementById('rpanel').getAttribute('aria-label') === '보유 종목'"))
    check('같은 id 두 번 없음', pg.evaluate("(() => { const s = new Set(); for (const e of document.querySelectorAll('[id]')) { if (s.has(e.id)) return false; s.add(e.id); } return true; })()"))
    c.close()

    # ---------- 3. 밀어내는 폭 (1600) ----------
    c, pg = ctx(1600)
    pg.goto(base + '/' + PV)
    ready(pg)
    g = pg.evaluate(GEOM)
    check('1600: 처음부터 열림, 내용을 밀어냄', g['exp'] == 'true' and 'rp-push' in g['cls'] and g['app']['r'] <= g['panel']['l'] + 0.5, str(g))
    # 시작 창(가운데 창)이 내용 칸 가운데
    pg.wait_for_timeout(300)
    if not pg.locator('#sheet-root .tour-sheet').count():
        pg.click('.rpanel [data-action=start]')
    pg.wait_for_selector('.tour-sheet')
    pg.wait_for_timeout(400)
    sc = pg.evaluate("(() => { const b = document.querySelector('#sheet-root .sheet').getBoundingClientRect(); const a = document.getElementById('app').getBoundingClientRect(); return [b.left + b.width / 2, a.left + a.width / 2]; })()")
    check('1600: 가운데 창이 내용 칸 한가운데 (2px 안)', abs(sc[0] - sc[1]) < 2, str(sc))
    pg.fill('#nick', '밀어내기')
    pg.click('button[form=start-form]')
    pg.wait_for_function(f"!!localStorage.getItem('{STORE}') && !document.querySelector('#sheet-root .sheet')", timeout=30000)
    pg.goto(base + '/')
    ready(pg)
    hrefs = stock_hrefs(pg)
    bought = buy_some(pg, hrefs, 2)
    check('1600: 종목 2개 삼 (칸이 열린 채로 사기 버튼이 보임)', len(bought) == 2)
    if MODE == 'preview':
        # 미리보기 가짜 거래는 70%가 업종 1~3위 종목에 몰림 → 업종 1·2위를 사고 시계를 10분 돌려 값이 움직이는지 봄
        pg.goto(base + '/')
        ready(pg)
        cat = pg.evaluate(r"""() => [...document.querySelectorAll('#app a')].filter(a => !a.closest('#ai-vix')).map(a => a.href).find(h => /\/c\/[^/]+\/$/.test(new URL(h).pathname))""")
        pg.goto(cat)
        ready(pg)
        hot = buy_some(pg, stock_hrefs(pg)[:4], 2)
        check('1600: 업종 1·2위 종목도 삼', len(hot) == 2, str(hot))
        p2 = c.new_page()
        p2.on('pageerror', lambda e: errs.append(str(e)))
        p2.clock.install()
        p2.goto(base + '/?preview=1#/me')
        ready(p2)
        seen, same = [], True
        for _ in range(10):
            p2.clock.run_for(60000)
            a, b = p2.evaluate("[document.querySelector('#rpanel .rp-total').textContent, document.querySelector('#app [data-live-total]').textContent]")
            seen.append(a)
            same = same and a == b
        check(f'실시간: 시계 10분 동안 칸 총자산이 움직이고({len(set(seen))}가지) 내 자산 화면과 늘 같음', len(set(seen)) >= 2 and same, str(seen))
        d2 = p2.evaluate(PANEL)
        gp2 = re.search(r'\(([+-]?[\d.]+%)\)', d2['gain']).group(1)
        check('실시간: 움직인 뒤에도 막대 수익률 = 칸 수익률, 주식 + 현금 = 총자산, 종목 합 = 주식',
              d2['mini'] == gp2 and abs(money(d2['stocks']) + money(d2['cash']) - money(d2['total'])) <= 2
              and abs(sum(money(r['val']) for r in d2['rows']) - money(d2['stocks'])) <= 4, str(d2))
        p2.close()
    # 지금 종목 화면: 칸을 닫고 열어도 내용 칸과 차트 폭이 그대로, 창 폭을 바꾸면 차트를 새 폭에 맞춰 다시 그림
    pg.goto(bought[0][0])
    ready(pg)
    fit = "(() => { const s = document.querySelector('#app svg.chart'); if (!s) return null; return [s.viewBox.baseVal.width, s.getBoundingClientRect().width]; })()"
    a = pg.evaluate(fit)
    pg.click('.rp-toggle')
    pg.wait_for_timeout(200)
    b2 = pg.evaluate(fit)
    pg.click('.rp-toggle')
    pg.wait_for_timeout(200)
    c3 = pg.evaluate(fit)
    check('1600: 칸을 닫고 열어도 차트가 칸 폭 그대로 (내용이 줄었다 늘지 않음)', a and a == b2 == c3 and abs(a[1] - a[0]) < 1, f'{a} → 닫음 {b2} → 엶 {c3}')
    fits = []
    for vw in (1040, 390, 1600):
        pg.set_viewport_size({'width': vw, 'height': 900})
        pg.wait_for_timeout(500)
        fits.append(pg.evaluate(fit))
    check('창 폭을 1600 → 1040 → 390 → 1600으로 바꾸면 차트를 새 폭에 맞춰 다시 그림 (그린 폭과 보이는 폭이 6% 안, 눈금 글씨가 줄지 않음)',
          all(x and abs(x[1] - x[0]) / x[0] <= 0.06 for x in fits) and len({x[0] for x in fits[:2]}) == 2 and fits[2] == a, str(fits))
    # 알림 가운데
    pg.click('button[data-side=buy]')
    pg.wait_for_selector('#amt')
    pg.wait_for_timeout(300)
    sc2 = pg.evaluate("(() => { const b = document.querySelector('#sheet-root .sheet').getBoundingClientRect(); const a = document.getElementById('app').getBoundingClientRect(); return [b.left + b.width / 2, a.left + a.width / 2]; })()")
    check('1600: 사기 창도 내용 칸 한가운데', abs(sc2[0] - sc2[1]) < 2, str(sc2))
    pg.click("[data-step='1']")
    pg.click('#trade-go')
    pg.wait_for_selector('.toast.show')
    pg.wait_for_timeout(250)
    tc = pg.evaluate("(() => { const b = document.querySelector('.toast').getBoundingClientRect(); const a = document.getElementById('app').getBoundingClientRect(); return [b.left + b.width / 2, a.left + a.width / 2]; })()")
    check('1600: 알림도 내용 칸 한가운데', abs(tc[0] - tc[1]) < 2, str(tc))
    pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    # Esc, 내용 누르기로는 안 닫힘 (내용의 일부)
    pg.keyboard.press('Escape')
    pg.mouse.click(300, 300)
    check('1600: Esc나 내용 쪽 누르기로는 닫히지 않음', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'true')
    # 기억: 닫고 새로 열면 닫힘, 첫 화면도 밀지 않음
    pg.click('.rp-toggle')
    pg.reload()
    ready(pg)
    g = pg.evaluate(GEOM)
    check('1600: 닫아 두면 새로 열어도 닫힘', g['exp'] == 'false' and 'rp-push' not in g['cls'])
    pg.route('**/js/app.js', lambda r: r.abort())
    pg.reload(wait_until='load')
    g2 = pg.evaluate(GEOM)
    check('1600: 닫아 둔 상태는 첫 화면부터 밀지 않음', abs(g2['app']['r'] - g['app']['r']) < 0.5 and 'rp-push' not in g2['cls'], f"{g2['app']} {g['app']}")
    pg.unroute('**/js/app.js')
    pg.reload()
    ready(pg)
    pg.click('.rp-toggle')
    pg.reload()
    ready(pg)
    check('1600: 다시 열어 두면 새로 열어도 열림', pg.get_attribute('.rp-toggle', 'aria-expanded') == 'true')
    # 창 크기 바꾸기
    pg.set_viewport_size({'width': 1280, 'height': 900})
    pg.wait_for_timeout(400)
    g = pg.evaluate(GEOM)
    check('창을 1280으로 줄이면 칸이 닫히고 넘침 없음', g['exp'] == 'false' and 'rp-push' not in g['cls'] and g['sw'] <= g['vw'])
    pg.set_viewport_size({'width': 900, 'height': 900})
    pg.wait_for_timeout(400)
    g = pg.evaluate(GEOM)
    check('900(휴대폰 배치): 막대·칸 없음, 넘침 없음', not g['rail']['vis'] and not g['panel']['vis'] and g['sw'] <= g['vw'] and 'rp-open' not in g['cls'])
    pg.set_viewport_size({'width': 1600, 'height': 900})
    pg.wait_for_timeout(400)
    g = pg.evaluate(GEOM)
    check('다시 1600: 기억대로 열림, 밀어냄', g['exp'] == 'true' and 'rp-push' in g['cls'] and g['app']['r'] <= g['panel']['l'] + 0.5)
    # 다시 그려도 키보드 자리 유지 (첫 화면에서 화면 전환 → render)
    pg.goto(base + '/')
    ready(pg)
    if not SERVER:
        href = pg.evaluate("document.querySelector('#rpanel li:last-child a.row').getAttribute('href')")
        pg.focus('#rpanel li:last-child a.row')
        pg.evaluate(f"""() => {{ const k = '{STORE}'; const o = JSON.parse(localStorage.getItem(k)); o.nick = '바뀐이름';
          localStorage.setItem(k, JSON.stringify(o)); window.dispatchEvent(new StorageEvent('storage', {{ key: k }})); }}""")
        pg.wait_for_timeout(300)
        f = pg.evaluate("[document.activeElement.getAttribute('href'), document.getElementById('rpanel').contains(document.activeElement), document.querySelector('#rpanel .rp-label').textContent]")
        check('다른 창에서 기록이 바뀌어 다시 그려도 칸 안 키보드 자리가 그대로', f[0] == href and f[1] and f[2] == '바뀐이름님의 자산', str(f))
    # 커뮤니티 글쓰기 버튼이 칸에 가리지 않음
    comm = pg.evaluate(r"""() => [...document.querySelectorAll('.tabbar a')].map(a => a.getAttribute('href')).find(h => /community/.test(h))""")
    if comm:
        pg.goto(base + '/' + comm.lstrip('./'))
        ready(pg)
        fb = pg.evaluate("(() => { const f = document.querySelector('.fab'); if (!f) return null; const b = f.getBoundingClientRect(); return [b.right, document.getElementById('rpanel').getBoundingClientRect().left]; })()")
        check('커뮤니티 글쓰기 버튼이 칸 왼쪽에 (32px 띄움)', fb is None or fb[0] <= fb[1] - 31, str(fb))
    bad = [x for x in pg.evaluate(CONTRAST) if x['ratio'] < x['need']]
    check('1600: 글자 대비 기준 이상', not bad, str(bad))
    c.close()

    # ---------- 4. 휴대폰: 열어 둔 기억이 있어도 보이지 않음 ----------
    c, pg = ctx(390, 844)
    pg.goto(base + '/' + PV)
    pg.evaluate("localStorage.setItem('abm.panel', 'open')")
    pg.reload()
    ready(pg)
    g = pg.evaluate(GEOM)
    check('휴대폰: 막대·칸 없음, 넘침 없음, 아래 탭 그대로', not g['rail']['vis'] and not g['panel']['vis'] and g['sw'] <= g['vw'] and pg.locator('.tabbar').is_visible())
    c.close()

    check('페이지 오류 없음', not errs, str(errs[:3]))
    br.close()

fails = [n for n, ok in results if not ok]
print(f'\n{ENGINE} {MODE}: {len(results) - len(fails)}/{len(results)}')
print('결과: 모두 통과' if not fails else f'결과: 실패 {len(fails)}개')
for n in fails:
    print('  실패:', n)
sys.exit(1 if fails else 0)
