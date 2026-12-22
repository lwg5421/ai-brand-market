"""평단가와 차트 봉 단위를 실제 브라우저로 확인하는 점검.

    python tests/trade_check.py                          # 서버 없는 판 + 미리보기(실시간 값): _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/trade_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    python tests/trade_check.py http://127.0.0.1:8790/ --static   # 이미 띄워 둔 서버 없는 판
    E2E_ENGINE=webkit python tests/trade_check.py        # 사파리와 같은 엔진

1) 평단가: 수량으로·금액으로 더 살 때 사기 창에 미리 보인 평단가가 산 뒤 평단가와 같고,
   팔 때 미리 보인 '팔면 수익'이 실제(늘어난 현금 - 줄어든 산 금액)와 같음. 일부 팔아도 평단가는 그대로, 다 팔면 '내 주식'이 사라짐.
   종목 화면 '내 주식' 맨 위에 평단가와 지금 1주 값.
2) 목록: '내 자산'과 오른쪽 칸 종목 줄에 'N주 · 평단 X원', 거래 내역의 '1주 값'이 잘리지 않음.
3) 차트(실시간이 있을 때): 봉 단위 1분·5분·30분·1시간·주간, 고른 것만 눌림, PC 60개·휴대폰 40개 안쪽, 단위에 맞는 눈금,
   다른 종목·새로 열기에도 기억. 평단가 점선(기준가와 같으면 한 줄로 합침), 주간 차트는 평단가까지 보이게 범위를 넓히고
   손을 대면 십자선이 그린 자리와 같은 곳에 옴. 휴대폰에서 버튼이 한 줄에 들어가고 가로로 넘치지 않음.
필요: pip install playwright
"""
import functools
import http.server
import json
import os
import pathlib
import re
import subprocess
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
args = [a for a in sys.argv[1:] if not a.startswith('--')]
if args:
    base = args[0].rstrip('/')
    SERVER = '--static' not in sys.argv  # --static: 이미 띄운 서버 없는 판 주소 (미리보기로 봄)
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
    SERVER = False
ENGINE = os.environ.get('E2E_ENGINE', 'chromium')
PV = '' if SERVER else '?preview=1'
STORE = 'ai-brand-market.v1'
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('  통과  ' if ok else '  실패  ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)


def money(t):
    t = t.replace(',', '')
    return [(-1 if a == '-' else 1) * int(b) for a, b in re.findall(r'([+-]?)(\d+)원', t)]


def ready(pg):
    pg.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=60000)


def settle(pg):
    pg.wait_for_timeout(250)
    if pg.locator('#sheet-root .tour-sheet').count():
        pg.keyboard.press('Escape')
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")


def start(pg, nick):
    pg.goto(base + '/' + PV)
    ready(pg)
    pg.wait_for_timeout(300)
    if not pg.locator('#sheet-root .tour-sheet').count():
        pg.click('[data-action=start] >> nth=0')
    pg.wait_for_selector('.tour-sheet')
    pg.click('[data-tour=skip]')
    pg.fill('#nick', nick)
    pg.click('button[form=start-form]')
    pg.wait_for_function(f"!!localStorage.getItem('{STORE}') && !document.querySelector('#sheet-root .sheet')", timeout=30000)


def buyable_stocks(pg):
    pg.goto(base + '/')
    ready(pg)
    cat = pg.evaluate(r"""() => [...document.querySelectorAll('#app a')].map(a => a.href).find(h => /\/c\/[^/]+\/$/.test(new URL(h).pathname))""")
    pg.goto(cat)
    ready(pg)
    return pg.evaluate(r"""() => [...new Set([...document.querySelectorAll('#app a.row')].map(a => a.href).filter(h => /\/c\/[^/]+\/[^/]+\/$/.test(new URL(h).pathname)))]""")


def open_side(pg, side):
    pg.click(f'button[data-side={side}]')
    pg.wait_for_selector('#amt')


def go(pg):
    pg.click('#trade-go')
    pg.wait_for_selector('.toast.show', timeout=30000)
    pg.wait_for_function("!document.querySelector('#sheet-root .sheet')", timeout=30000)
    pg.wait_for_timeout(250)


def unit(pg, u):
    if pg.locator(f'[data-unit={u}]').count() and pg.get_attribute(f'[data-unit={u}]', 'aria-pressed') != 'true':
        pg.click(f'[data-unit={u}]')


CHART = r"""() => {
  const s = document.querySelector('#app svg.chart');
  if (!s) return null;
  const texts = [...s.querySelectorAll('text')].map(t => t.textContent);
  const bodies = [...s.querySelectorAll('rect')].filter(r => !r.classList.contains('now-tag') && !r.hasAttribute('fill-opacity')).length;
  const chips = [...document.querySelectorAll('[data-action=chart-tab]')].map(b => [b.dataset.tab, b.textContent.trim(), b.getAttribute('aria-pressed')]);
  return { id: s.dataset.chart, bodies, texts, chips, avgLine: !!s.querySelector('.avg-line'), avgLabel: s.querySelector('.avg-label') ? s.querySelector('.avg-label').textContent : null,
    off: !!s.querySelector('.avg-off'), fit: s.dataset.fit || null };
}"""

with sync_playwright() as p:
    br = getattr(p, ENGINE).launch()
    errs = []

    def ctx(w, h=900):
        c = br.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', timezone_id='Asia/Seoul')
        pg = c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # 파일 요청이 끊기면(일부러 막은 app.js, 화면을 옮기며 취소된 것은 빼고) 오류로: 끊긴 채 그려진 화면을 시험하지 않게
        pg.on('requestfailed', lambda r: None if r.url.endswith('/js/app.js') or 'ERR_ABORTED' in str(r.failure) else errs.append(f'요청 끊김: {r.url} {r.failure}'))
        return c, pg

    # ---------- 1. 평단가 ----------
    c, pg = ctx(1536)
    start(pg, '평단가시험')
    hrefs = buyable_stocks(pg)
    h = None
    for cand in hrefs:
        pg.goto(cand)
        ready(pg)
        settle(pg)
        if pg.locator('button[data-side=buy]').count() and not pg.locator('button[data-side=buy]').is_disabled():
            h = cand
            break
    check('살 수 있는 종목 찾음', h is not None)
    sid = pg.evaluate('PAGE.id')
    state = lambda: pg.evaluate(f"(() => {{ const s = JSON.parse(localStorage.getItem('{STORE}')); return [s.live.cash, s.live.pos[{json.dumps(sid)}] || null]; }})()")
    open_side(pg, 'buy')
    unit(pg, 'qty')
    for _ in range(3):
        pg.click("[data-step='1']")
    check('처음 살 때는 평단가 줄이 없음 (가진 종목이 아니라서)', pg.locator('#avgc').count() == 0)
    go(pg)
    cash0, p0 = state()
    my = pg.evaluate("[...document.querySelectorAll('#my-stock dt')].map(d => d.textContent.trim())")
    check("'내 주식' 맨 위에 평단가, 지금 1주", my[:2] == ['평단가', '지금 1주'], str(my))
    check('평단가 = 산 금액 ÷ 수량', abs(money(pg.inner_text('#my-avg'))[0] - p0['cost'] / p0['qty']) <= 0.5, f"{pg.inner_text('#my-avg')} {p0}")
    open_side(pg, 'buy')
    unit(pg, 'won')
    pg.fill('#amt', '123457')
    pg.dispatch_event('#amt', 'input')
    t = pg.inner_text('#avgc')
    pred = money(t)
    go(pg)
    cash1, p1 = state()
    check(f'금액으로 더 살 때 미리 본 평단가({t}) = 산 뒤 평단가', pred and abs(pred[-1] - p1['cost'] / p1['qty']) <= 0.5, f'{pred} vs {p1}')
    check('평단가가 그대로면 화살표 없이 값만', ('→' in t) == (len(pred) == 2 and round(pred[0]) != round(pred[-1])), t)
    open_side(pg, 'buy')
    unit(pg, 'qty')
    pg.click("[data-step='1']")
    pg.click("[data-step='1']")
    t = pg.inner_text('#avgc')
    pred = money(t)
    go(pg)
    cash2, p2 = state()
    check(f'수량으로 더 살 때 미리 본 평단가({t}) = 산 뒤 평단가', pred and abs(pred[-1] - p2['cost'] / p2['qty']) <= 0.5, f'{pred} vs {p2}')
    check('산 뒤 종목 화면 평단가도 같음', abs(money(pg.inner_text('#my-avg'))[0] - p2['cost'] / p2['qty']) <= 0.5)

    # ---------- 2. 목록 ----------
    avg_txt = '평단 ' + format(round(p2['cost'] / p2['qty']), ',') + '원'
    pg.goto(base + '/#/me')
    ready(pg)
    subs = pg.evaluate("[...document.querySelectorAll('#app a.row .row-sub')].map(e => e.textContent.trim())")
    check(f"내 자산 종목 줄에 'N주 · {avg_txt}'", any(re.fullmatch(r'[0-9.,]+주 · ' + re.escape(avg_txt), x) for x in subs), str(subs))
    if pg.get_attribute('.rp-toggle', 'aria-expanded') != 'true':
        pg.click('.rp-toggle')
    psubs = pg.evaluate("[...document.querySelectorAll('#rpanel a.row .row-sub')].map(e => e.textContent.trim())")
    check(f"오른쪽 칸 종목 줄에도 '{avg_txt}'", any(x.endswith(avg_txt) for x in psubs), str(psubs))
    tx = pg.evaluate("""() => [...document.querySelectorAll('#app li.row')].filter(li => /샀어요|팔았어요/.test(li.textContent)).map(li => {
      const s = li.querySelector('.row-sub'); const w = li.querySelector('.row-when');
      return { sub: s.textContent, cut: s.scrollWidth > s.clientWidth + 1, when: w ? w.textContent : null }; })""")
    check('거래 내역: 1주 값이 잘리지 않고(N주 × P원), 날짜는 아랫줄', tx and all(re.fullmatch(r'[0-9.,]+주 × [0-9,]+원', x['sub']) and not x['cut'] and x['when'] for x in tx), str(tx[:3]))
    pg.set_viewport_size({'width': 1440, 'height': 900})
    pg.wait_for_timeout(300)
    tx2 = pg.evaluate("[...document.querySelectorAll('#app li.row .row-sub')].map(s => s.scrollWidth > s.clientWidth + 1)")
    check('1440(오른쪽 칸이 내용을 밀 때)에도 거래 내역 1주 값이 잘리지 않음', tx2 and not any(tx2), str(tx2))
    pg.set_viewport_size({'width': 1536, 'height': 900})

    # 팔기: 팔면 수익
    pg.goto(h)
    ready(pg)
    open_side(pg, 'sell')
    pg.click("[data-q='0.5']")
    t = pg.inner_text('#pnl')
    pred = money(t)
    avg_before = p2['cost'] / p2['qty']
    go(pg)
    cash3, p3 = state()
    real = (cash3 - cash2) - (p2['cost'] - (p3['cost'] if p3 else 0))
    check(f'반 팔 때 미리 본 팔면 수익({t}) = 실제({round(real)}원)', pred and abs(pred[0] - real) <= 1, f'{pred} vs {real}')
    check('일부 팔아도 평단가 그대로', p3 and abs(p3['cost'] / p3['qty'] - avg_before) < 1e-6)

    # ---------- 3. 차트 봉 단위 ----------
    live = pg.locator('[data-action=chart-tab]').count() > 0
    if not live:
        check('실시간이 없으면 주간 차트만 (봉 단위 버튼 없음)', pg.locator('.chart-unit').count() == 1)
        ch = pg.evaluate(CHART)
        check('주간 차트에 평단가 점선', ch and ch['avgLine'] and ch['avgLabel'] and ch['avgLabel'].endswith(format(round(avg_before), ',') + '원'), str(ch and ch['avgLabel']))
    else:
        ch = pg.evaluate(CHART)
        check('봉 단위 버튼 1분·5분·30분·1시간·주간, 처음엔 30분', [x[1] for x in ch['chips']] == ['1분', '5분', '30분', '1시간', '주간'] and [x[0] for x in ch['chips'] if x[2] == 'true'] == ['30'], str(ch['chips']))
        fmt = {'1': r'^\d{2}:\d{2}$|^\d+시$|요일$', '5': r'^\d+시$|요일$', '30': r'^\d+시$|요일$', '60': r'^\d+시$|요일$'}
        for k in ('1', '5', '30', '60'):
            pg.click(f'[data-action=chart-tab][data-tab="{k}"]')
            pg.wait_for_timeout(150)
            ch = pg.evaluate(CHART)
            ticks = [x for x in ch['texts'] if re.search(r'시$|요일$|^\d{2}:\d{2}$', x)]
            pressed = [x[0] for x in ch['chips'] if x[2] == 'true']
            ok = ch['id'] == 'stock-live' and pressed == [k] and 2 <= ch['bodies'] <= 60 and ticks and all(re.search(fmt[k], x) for x in ticks)
            check(f'{k}분 봉: 이 버튼만 눌림, 막대 {ch["bodies"]}개(60개 안쪽), 눈금 {ticks[:4]}', ok, str(ch))
            if k == '1':
                check('1분 봉: 눈금이 10분 단위', all(re.fullmatch(r'\d{2}:[0-5]0|\d+시|.+요일', x) for x in ticks), str(ticks))
            has_avg = ch['avgLine'] or ch['off']
            check(f'{k}분 봉: 평단가 표시(점선 또는 범위 밖이면 끝에 글씨)', has_avg and ch['avgLabel'] and '평단가' in ch['avgLabel'], str(ch['avgLabel']))
            if ch['avgLine'] and ch['avgLabel'].startswith('평단가(기준가)'):
                check(f'{k}분 봉: 평단가 = 기준가면 한 줄로 합치고 기준가 글씨를 따로 쓰지 않음', '기준가' not in ch['texts'], str(ch['texts'][:12]))
        pg.click('[data-action=chart-tab][data-tab="5"]')
        check('고른 봉 단위를 이 기기에 기억', pg.evaluate("localStorage.getItem('abm.chart')") == '5')
        other = next((x for x in hrefs if x != h), None)
        pg.goto(other)
        ready(pg)
        check('다른 종목 화면에서도 5분 봉 그대로', pg.get_attribute('[data-action=chart-tab][data-tab="5"]', 'aria-pressed') == 'true')
        pg.reload()
        ready(pg)
        check('새로 열어도 5분 봉 그대로', pg.get_attribute('[data-action=chart-tab][data-tab="5"]', 'aria-pressed') == 'true')
        pg.goto(h)
        ready(pg)
        pg.click('[data-action=chart-tab][data-tab="week"]')
        pg.wait_for_timeout(150)
        ch = pg.evaluate(CHART)
        check('주간: 주간 차트와 표로 보기', ch['id'] == 'stock' and pg.locator('[data-action=toggle-table]').count() == 1, str(ch['id']))
        check('주간: 평단가까지 보이게 범위를 넓혀 점선이 늘 보임', ch['avgLine'] and ch['fit'] is not None and abs(float(ch['fit']) - avg_before) < 1e-6, str(ch))
        # 십자선이 그린 자리와 같은 곳에 옴: 마지막 막대에 손을 대면 동그라미가 지금 값 상자 높이에
        box = pg.locator('#app svg.chart').bounding_box()
        pg.mouse.move(box['x'] + box['width'] * 0.86, box['y'] + box['height'] * 0.4)
        pg.wait_for_timeout(100)
        pos = pg.evaluate("""() => { const s = document.querySelector('#app svg.chart'); const c = s.querySelector('.cross circle'); const t = s.querySelector('rect.now-tag');
          const k = s.getBoundingClientRect().height / s.viewBox.baseVal.height; return [Number(c.getAttribute('cy')), Number(t.getAttribute('y')) + 9, s.querySelector('.cross').getAttribute('visibility')]; }""")
        check('주간: 마지막 막대에 손을 대면 십자선 점이 지금 값 높이에 (평단가로 넓힌 범위와 같게 계산)', pos[2] == 'visible' and abs(pos[0] - pos[1]) < 1.01, str(pos))
        pg.mouse.move(5, 5)
        pg.click('[data-action=chart-tab][data-tab="30"]')

    # 다 팔기
    open_side(pg, 'sell')
    pg.click("[data-q='all']")
    t = pg.inner_text('#pnl')
    pred = money(t)
    go(pg)
    cash4, p4 = state()
    real = (cash4 - cash3) - p3['cost']
    check(f'전부 팔 때 미리 본 팔면 수익({t}) = 실제({round(real)}원)', pred and abs(pred[0] - real) <= 1 and p4 is None, f'{pred} vs {real}')
    check("다 판 뒤 '내 주식' 칸 없음", pg.locator('#my-stock').count() == 0)
    c.close()

    # ---------- 4. 휴대폰 ----------
    if not SERVER:
        c, pg = ctx(360, 780)
        start(pg, '휴대폰봉')
        hrefs = buyable_stocks(pg)
        pg.goto(hrefs[0])
        ready(pg)
        settle(pg)
        g = pg.evaluate("""() => { const bs = [...document.querySelectorAll('[data-action=chart-tab]')]; const tops = new Set(bs.map(b => Math.round(b.getBoundingClientRect().top)));
          const d = document.documentElement; return { n: bs.length, rows: tops.size, sw: d.scrollWidth, vw: d.clientWidth }; }""")
        check('휴대폰 360px: 봉 단위 버튼 5개가 한 줄, 가로 넘침 없음', g['n'] == 5 and g['rows'] == 1 and g['sw'] <= g['vw'], str(g))
        for k in ('1', '60'):
            pg.click(f'[data-action=chart-tab][data-tab="{k}"]')
            pg.wait_for_timeout(150)
            ch = pg.evaluate(CHART)
            check(f'휴대폰: {k}분 봉 막대 {ch["bodies"]}개(40개 안쪽)', ch and 2 <= ch['bodies'] <= 40, str(ch and ch['bodies']))
        c.close()

    check('페이지 오류 없음', not errs, str(errs[:3]))
    br.close()

fails = [n for n, ok in results if not ok]
print(f"\n{ENGINE} {'server' if SERVER else 'preview'}: {len(results) - len(fails)}/{len(results)}")
print('결과: 모두 통과' if not fails else f'결과: 실패 {len(fails)}개')
for n in fails:
    print('  실패:', n)
sys.exit(1 if fails else 0)
