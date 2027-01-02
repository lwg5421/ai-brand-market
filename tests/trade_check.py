"""사기·팔기 금액, 평단가, 차트 봉 단위를 실제 브라우저로 확인하는 점검.

    python tests/trade_check.py                          # 서버 없는 판 + 미리보기(실시간 값): _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/trade_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    python tests/trade_check.py http://127.0.0.1:8790/ --static   # 이미 띄워 둔 서버 없는 판
    E2E_ENGINE=webkit python tests/trade_check.py        # 사파리와 같은 엔진

1) 평단가: 수량으로·금액으로 더 살 때 사기 창에 미리 보인 평단가가 산 뒤 평단가와 같고,
   팔 때 미리 보인 '팔면 수익'이 실제(늘어난 현금 - 줄어든 산 금액)와 같음. 일부 팔아도 평단가는 그대로, 다 팔면 '내 주식'이 사라짐.
   종목 화면 '내 주식' 맨 위에 평가금액과 수익, 이어서 평단가와 지금 1주 값.
2) 목록: '내 자산'과 오른쪽 칸 종목 줄에 'N주 · 평단 X원', 거래 내역의 '1주 값'이 잘리지 않음.
3) 차트(실시간이 있을 때): 봉 단위 1분·5분·30분·1시간·주간, 고른 것만 눌림, PC 60개·휴대폰 40개 안쪽, 단위에 맞는 눈금,
   다른 종목·새로 열기에도 기억. 평단가 점선(기준가와 같으면 한 줄로 합침), 주간 차트는 평단가까지 보이게 범위를 넓히고
   손을 대면 십자선이 그린 자리와 같은 곳에 옴. 휴대폰에서 버튼이 한 줄에 들어가고 가로로 넘치지 않음.
0) 사기 창에 보인 금액 = 실제로 낸 돈(실시간 값으로 체결): 수량으로·금액으로 살 때 줄어든 현금 = 보인 주문 금액 + 수수료,
   받은 수량 = 보인 수량, 산 뒤 1주 값 = 보인 '주문 뒤 가격', 팔 때 늘어난 현금 = 보인 금액 - 수수료.
   서버판: 다른 기기(로그인하지 않은 브라우저)에서도 몇 초 안에 값이 같이 움직이고, 산 만큼 다 팔면 값이 제자리로 돌아옴.
   서버판: 누르는 사이 다른 참가자의 거래로 값이 1% 안에서 오르면, 금액으로 살 때 금액은 그대로이고 줄어든 수량을 알림으로 알려 줌.
5) 걸어 두는 주문과 1주 바로 사기 (휴대폰 크기):
   1주 바로 사기는 처음 누르면 낼 금액(1주 값 + 수수료)만 보이고, 한 번 더 누르면 그 금액으로 1주, 5초가 지나면 처음 상태로.
   지정가 사기: 주문 금액·수수료·묶이는 현금이 맞고, 걸면 목록에 보이며, 값이 그 가격 아래로 내려오면 체결하고 알림.
   지정가 팔기: 묶인 수량은 바로 팔 수 없고, 값이 오르면 체결(서버판은 다른 참가자가 사서 값을 올리면 서버가 체결하고 화면이 알림).
   예약: 다음 결과가 나온 뒤 첫 장에 금액만큼. 내 자산에 걸어 둔 주문·묶인 현금·끝난 주문, 취소하면 풀림.
   서버 없는 판: 일요일(휴장)에는 사기 버튼이 '예약 사기'가 되고 예약만 걸 수 있음.
필요: pip install playwright
"""
import datetime
import functools
import http.server
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from urllib.parse import urlparse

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
KST = datetime.timezone(datetime.timedelta(hours=9))
PV = '' if SERVER else '?preview=1'
STORE = 'ai-brand-market.v1'
results = []


RUN_IP = f'10.{random.randint(1, 250)}.{random.randint(1, 250)}.{random.randint(1, 250)}'  # 로컬 서버의 하루 시작 한도를 이 시험 몫으로 따로 셈


def api(method, path, body=None, token=None):
    """서버 API를 브라우저 밖에서 부름 (다른 참가자 흉내)"""
    h = {'content-type': 'application/json', 'cf-connecting-ip': RUN_IP}
    if token:
        h['authorization'] = 'Bearer ' + token
    req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read() or b'{}')
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b'{}')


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
    pg.fill('#nick', nick)
    pg.click('button[form=start-form]')
    pg.wait_for_function(f"!!localStorage.getItem('{STORE}') && !document.querySelector('#sheet-root .sheet')", timeout=30000)


def buyable_stocks(pg):
    pg.goto(base + '/')
    ready(pg)
    cat = pg.evaluate(r"""() => [...document.querySelectorAll('#app a')].filter(a => !a.closest('#ai-vix')).map(a => a.href).find(h => /\/c\/[^/]+\/$/.test(new URL(h).pathname))""")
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


MOVED = '그사이 값이 바뀌었어요'


def shown(pg):
    """사기 창에 지금 보인 숫자"""
    return pg.evaluate(r"""() => {
      const t = (s) => { const e = document.querySelector('#sheet-root ' + s); return e ? e.textContent : null; };
      return { sum: t('#sum'), fee: t('#fee'), qty: t('#qty'), avg: t('#avg'), after: t('#after'), err: t('#trade-err') };
    }""")


def go_exact(pg):
    """누르기 직전에 보인 숫자를 읽고 체결. 누르는 순간 값이 움직여 '그사이 값이 바뀌었어요'가 나오면 새 숫자로 다시 누름"""
    for _ in range(4):
        before = shown(pg)
        pg.click('#trade-go')
        pg.wait_for_function("!!document.querySelector('.toast.show') || (document.querySelector('#sheet-root #trade-err') || {}).textContent.includes('그사이 값이 바뀌었어요')", timeout=30000)
        if pg.locator('.toast.show').count():
            pg.wait_for_function("!document.querySelector('#sheet-root .sheet')", timeout=30000)
            pg.wait_for_timeout(300)
            return before
        pg.wait_for_timeout(200)
    raise AssertionError('값이 계속 바뀌어 체결하지 못함')


def big(pg):
    return money(pg.inner_text('#big-price'))[0]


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

    # ---------- 0. 사기 창에 보인 금액 = 실제로 낸 돈 ----------
    c, pg = ctx(1280)
    start(pg, '금액확인')
    hrefs0 = buyable_stocks(pg)
    # 미리보기는 업종 1~3위에 가짜 거래가 몰리므로, 값이 덜 흔들리는 6위 아래 종목으로
    h0 = None
    for cand in (hrefs0[5:] + hrefs0[:5]):
        pg.goto(cand)
        ready(pg)
        settle(pg)
        if pg.locator('button[data-side=buy]').count() and not pg.locator('button[data-side=buy]').is_disabled():
            h0 = cand
            break
    check('금액 확인용 종목 찾음', h0 is not None)
    sid0 = pg.evaluate('PAGE.id')
    st0 = lambda: pg.evaluate(f"(() => {{ const s = JSON.parse(localStorage.getItem('{STORE}')); return [s.live.cash, s.live.pos[{json.dumps(sid0)}] || null]; }})()")
    pg.wait_for_function("(document.querySelector('#app .live-pill') || {}).textContent === '" + ('실시간' if SERVER else '실시간 미리보기') + "'", timeout=20000)
    check('실시간 표시: ' + ('서버판은 서버에서 받은 값(미리보기 아님)' if SERVER else '서버 없는 판은 미리보기라고 보임'), True)
    big0 = big(pg)
    cash_a, _ = st0()
    # 수량으로 사기
    open_side(pg, 'buy')
    unit(pg, 'qty')
    for _ in range(4):
        pg.click("[data-step='1']")
    v = go_exact(pg)
    cash_b, pos_b = st0()
    sum_, fee_ = money(v['sum'])[0], money(v['fee'])[0]
    check(f"수량으로 살 때: 줄어든 현금 = 보인 주문 금액 {sum_:,}원 + 수수료 {fee_:,}원", round(cash_a - cash_b) == sum_ + fee_, f'{cash_a - cash_b}')
    check('수량으로 살 때: 받은 수량 = 고른 4주', pos_b and abs(pos_b['qty'] - 4) < 1e-9, str(pos_b))
    if v['after']:
        check(f"산 뒤 1주 값 = 사기 창의 주문 뒤 가격({money(v['after'])[0]:,}원)", big(pg) == money(v['after'])[0], f'{big(pg)}')
    # 금액으로 사기 (100만 원: 값이 약 1% 오름)
    p_before = big(pg)
    open_side(pg, 'buy')
    unit(pg, 'won')
    pg.fill('#amt', '1000000')
    pg.dispatch_event('#amt', 'input')
    v = go_exact(pg)
    cash_c, pos_c = st0()
    fee_ = money(v['fee'])[0]
    want_q = float(v['qty'].replace(',', '').replace('주', ''))
    got_q = pos_c['qty'] - pos_b['qty']
    check(f"금액으로 살 때: 줄어든 현금 = 100만 원 + 보인 수수료 {fee_:,}원", round(cash_b - cash_c) == 1_000_000 + fee_, f'{cash_b - cash_c}')
    check(f"금액으로 살 때: 받은 수량 = 보인 {v['qty']}", abs(got_q - want_q) < 0.00006 * max(1, want_q), f'{got_q}')
    if v['after']:
        p_after = big(pg)
        check(f"100만 원어치 사면 값이 오름({p_before:,} → {p_after:,}원), 사기 창의 주문 뒤 가격과 같음", p_after > p_before and p_after == money(v['after'])[0], f"{v['after']}")
        avg_ = money(v['avg'])[0]
        check(f"예상 평균 가격({avg_:,}원) = 낸 금액 ÷ 받은 수량", abs(avg_ - 1_000_000 / got_q) <= 0.5, f'{1_000_000 / got_q}')
    # 수량으로 팔기
    open_side(pg, 'sell')
    unit(pg, 'qty')
    pg.click("[data-step='1']")
    pg.click("[data-step='1']")
    v = go_exact(pg)
    cash_d, pos_d = st0()
    sum_, fee_ = money(v['sum'])[0], money(v['fee'])[0]
    check(f"수량으로 팔 때: 늘어난 현금 = 보인 주문 금액 {sum_:,}원 - 수수료 {fee_:,}원 (원 아래까지 같음)", abs((cash_d - cash_c) - (sum_ - fee_)) < 1e-6, f'{cash_d - cash_c}')
    check('수량으로 팔 때: 판 수량 = 고른 2주', abs(pos_c['qty'] - pos_d['qty'] - 2) < 1e-9)

    if SERVER:
        # 다른 기기(로그인하지 않은 휴대폰)에서도 값이 같이 움직임
        c2, p2 = ctx(390, 844)
        p2.goto(h0)
        ready(p2)
        settle(p2)
        p2.wait_for_function("(document.querySelector('#app .live-pill') || {}).textContent === '실시간'", timeout=20000)
        check('다른 기기: 처음 열 때부터 지금 값(이 기기에서 산 뒤 값)', big(p2) == big(pg), f'{big(p2)} vs {big(pg)}')
        q0 = big(p2)
        open_side(pg, 'buy')
        unit(pg, 'won')
        pg.fill('#amt', '500000')
        pg.dispatch_event('#amt', 'input')
        go_exact(pg)
        mine = big(pg)
        try:
            p2.wait_for_function(f"(() => {{ const e = document.querySelector('#big-price'); return e && Number(e.textContent.replace(/[^0-9]/g, '')) === {mine}; }})()", timeout=15000)
            same = True
        except Exception:
            same = False
        check(f'다른 기기: 15초 안에 같은 값으로 움직임({q0:,} → {mine:,}원)', same and mine > q0, f'{big(p2)}')
        line = p2.inner_text('[data-live-line]') if p2.locator('[data-live-line]').count() else ''
        check('다른 기기: 기준가에서 참가자 거래로 얼마나 움직였는지 보임', '참가자 거래로' in line and '명 거래' in line, line)
        c2.close()
        # 산 만큼 다 팔면 값이 처음 자리로 (혼자 사고팔아 값을 올려 둘 수 없음)
        open_side(pg, 'sell')
        pg.click("[data-q='all']")
        go_exact(pg)
        check(f'산 만큼 다 팔면 값이 제자리({big0:,}원)', big(pg) == big0, f'{big(pg)}')
        cash_e, pos_e = st0()
        check('다 팔면 현금이 처음보다 적음(수수료만큼 잃고, 혼자 사고팔아 벌 수 없음)', pos_e is None and cash_e < cash_a, f'{cash_e} vs {cash_a}')
        # 누르는 사이 다른 참가자의 거래로 값이 1% 안에서 오름: 금액으로 사면 금액은 그대로, 받은 수량이 줄고 알림이 그 수량을 알려 줌
        stale = {'on': False, 'body': None}

        def live_route(route):
            if stale['on'] and stale['body'] is not None:
                route.fulfill(status=200, content_type='application/json; charset=utf-8', body=stale['body'])
            else:
                route.continue_()
        pg.route(lambda u: urlparse(u).path == '/api/live', live_route)
        _, mv = api('POST', '/api/players', {'nick': '다른참가자'})
        mover = mv.get('token')
        open_side(pg, 'buy')
        unit(pg, 'won')
        pg.fill('#amt', '500000')
        pg.dispatch_event('#amt', 'input')
        pg.wait_for_timeout(300)
        v_ = shown(pg)
        stale['body'] = json.dumps(api('GET', '/api/live')[1], ensure_ascii=False)
        stale['on'] = True  # 이 화면은 지금부터 새 값을 못 받음 (누르는 순간까지 옛 값)
        pg.wait_for_timeout(400)
        s2, r2 = api('POST', '/api/trade', {'id': sid0, 'side': 'buy', 'amount': 300000}, mover)
        check('다른 참가자가 30만 원어치 삼 (값이 약 0.3% 오름)', s2 == 200, str(r2)[:200])
        pg.wait_for_timeout(6000)  # 막지 않았으면 새 값을 받았을 시간
        check('누르기 전 이 화면은 옛 수량 그대로', shown(pg)['qty'] == v_['qty'], f"{shown(pg)['qty']} vs {v_['qty']}")
        cash_f, pos_f = st0()
        pg.click('#trade-go')
        pg.wait_for_selector('.toast.show', timeout=30000)
        msg = pg.inner_text('.toast.show')
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')", timeout=30000)
        stale['on'] = False
        pg.wait_for_timeout(300)
        cash_g, pos_g = st0()
        got = pos_g['qty'] - (pos_f['qty'] if pos_f else 0)
        shown_q = float(v_['qty'].replace(',', '').replace('주', ''))
        fee_ = money(v_['fee'])[0]
        check(f'값이 0.3% 오른 뒤 금액으로 사도 낸 돈은 그대로 (50만 원 + 수수료 {fee_:,}원)', abs((cash_f - cash_g) - (500000 + fee_)) < 1e-6, f'{cash_f - cash_g}')
        check(f'받은 수량은 보인 것보다 적음 ({v_["qty"]} → {got:.4f}주)', got < shown_q - 0.00005, f'{got}')
        m_ = re.search(r'그사이 값이 바뀌어 ([\d.,]+)주', msg)
        check(f'알림이 줄어든 수량을 알려 줌: {msg}', bool(m_) and abs(float(m_.group(1).replace(',', '')) - got) < 0.00006 * max(1, got), msg)
        # 치우기: 나와 다른 참가자 모두 다 팔아 값을 제자리로
        open_side(pg, 'sell')
        pg.click("[data-q='all']")
        go_exact(pg)
        api('POST', '/api/trade', {'id': sid0, 'side': 'sell', 'all': True}, mover)
        pg.wait_for_timeout(6000)
        check(f'다른 참가자까지 다 팔면 값이 제자리({big0:,}원)', big(pg) == big0, f'{big(pg)}')
    c.close()

    # ---------- 1. 평단가 ----------
    c, pg = ctx(1680)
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
    check("'내 주식' 맨 위에 평가금액·수익, 이어서 평단가·지금 1주", my[:4] == ['평가금액', '수익', '평단가', '지금 1주'], str(my))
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
    pg.set_viewport_size({'width': 1600, 'height': 900})
    pg.wait_for_timeout(300)
    tx2 = pg.evaluate("[...document.querySelectorAll('#app li.row .row-sub')].map(s => s.scrollWidth > s.clientWidth + 1)")
    check('1600(오른쪽 칸이 내용을 미는 가장 좁은 폭)에도 거래 내역 1주 값이 잘리지 않음', tx2 and not any(tx2), str(tx2))
    pg.set_viewport_size({'width': 1680, 'height': 900})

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
        check('실시간이 없으면 주간 차트만 (봉 단위 버튼 없음)', pg.locator('.chart-top').count() == 0 and pg.locator('#app svg.chart[data-kind="week"]').count() == 1)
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
        # 십자선이 그린 자리와 같은 곳에 옴: 마지막 주에 손을 대면 동그라미가 지금 값 점 높이에
        box, now = pg.locator('#app svg.chart').bounding_box(), pg.locator('#app svg.chart .wk-now').bounding_box()
        pg.mouse.move(now['x'] + now['width'] / 2, box['y'] + box['height'] * 0.4)
        pg.wait_for_timeout(100)
        pos = pg.evaluate("""() => { const s = document.querySelector('#app svg.chart'); const c = s.querySelector('.cross circle'); const t = s.querySelector('.wk-now');
          const k = s.getBoundingClientRect().height / s.viewBox.baseVal.height; return [Number(c.getAttribute('cy')), Number(t.getAttribute('cy')), s.querySelector('.cross').getAttribute('visibility')]; }""")
        check('주간: 마지막 주에 손을 대면 십자선 점이 지금 값 높이에 (평단가로 넓힌 범위와 같게 계산)', pos[2] == 'visible' and abs(pos[0] - pos[1]) < 1.01, str(pos))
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

    # ---------- 5. 걸어 두는 주문(지정가·예약)과 1주 바로 사기 ----------
    c, pg = ctx(390, 844)
    start(pg, '주문시험')
    hrefs5 = buyable_stocks(pg)
    h5 = None
    for cand in (hrefs5[5:] + hrefs5[:5]):  # 미리보기의 가짜 거래가 몰리는 업종 1~3위는 뒤로
        pg.goto(cand)
        ready(pg)
        settle(pg)
        if pg.locator('.quick-buy').count() and not pg.locator('.quick-buy').is_disabled():
            h5 = cand
            break
    check('1주 바로 사기 버튼이 있는 종목 찾음', h5 is not None)
    sid5 = pg.evaluate('PAGE.id')
    me5 = lambda: pg.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).live")
    qty5 = lambda st: (st['pos'].get(sid5) or {'qty': 0})['qty']
    toast_has = lambda t, ms=30000: pg.wait_for_function("(t) => (document.querySelector('#toast') || {}).textContent.includes(t)", arg=t, timeout=ms)
    clear_toast = lambda: pg.evaluate("(() => { const t = document.querySelector('#toast'); if (t) t.textContent = ''; })()")
    is_armed = lambda: 'armed' in (pg.get_attribute('.quick-buy', 'class') or '')

    def sheet_closed():
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')", timeout=30000)
        pg.wait_for_timeout(250)

    # 1주 바로 사기
    qb = pg.locator('.quick-buy')
    box = qb.bounding_box()
    btn_top = pg.eval_on_selector('button[data-side=buy]', 'b => b.getBoundingClientRect().top')
    check('1주 바로 사기 버튼: 사기 버튼 위, 화면 안에 1주 값과 함께', box and 0 <= box['y'] and box['y'] + box['height'] <= btn_top + 1 and money(qb.inner_text()), str(box))
    s_a = me5()
    qb.click()
    pg.wait_for_timeout(150)
    lab = qb.inner_text()
    check(f'처음 누르면 낼 금액만 보이고 아직 사지 않음: {lab!r}', is_armed() and re.search(r'1주 [\d,]+원 \+ 수수료 [\d,]+원', lab) and me5()['cash'] == s_a['cash'], lab)
    want = None
    for _ in range(5):  # 누르는 사이 값이 바뀌면 바뀐 금액을 다시 보여 주므로, 그 금액으로 다시 누름
        if not is_armed():
            qb.click()
            pg.wait_for_timeout(150)
        m_ = re.search(r'1주 ([\d,]+)원 \+ 수수료 ([\d,]+)원', qb.inner_text())
        if not m_:
            continue
        clear_toast()
        qb.click()
        try:
            toast_has('1주 샀어요', 8000)
            want = int(m_.group(1).replace(',', '')) + int(m_.group(2).replace(',', ''))
            break
        except Exception:
            pass
    s_b = me5()
    check(f'한 번 더 누르면 1주를 사고, 줄어든 현금 = 보인 금액({want if want is None else format(want, ",")}원)',
          want is not None and round(s_a['cash'] - s_b['cash']) == want and abs(qty5(s_b) - qty5(s_a) - 1) < 1e-9, f"{s_a['cash'] - s_b['cash']} {qty5(s_b) - qty5(s_a)}")
    pg.wait_for_timeout(300)
    qb.click()
    armed0 = is_armed()
    pg.wait_for_timeout(5600)
    check('5초 안에 다시 누르지 않으면 처음 상태로 (사지 않음)', armed0 and not is_armed() and '1주 바로 사기' in qb.inner_text() and me5()['cash'] == s_b['cash'], qb.inner_text())

    # 지정가 사기: 값을 올려 둔 뒤 지금 값보다 1% 낮게 걸고, 내가 다 팔아 값이 내려오면 체결
    open_side(pg, 'buy')
    unit(pg, 'won')
    pg.fill('#amt', '2000000')
    pg.dispatch_event('#amt', 'input')
    go_exact(pg)
    open_side(pg, 'buy')
    kinds = pg.eval_on_selector_all('#sheet-root .kind-seg button', "bs => bs.map(b => [b.dataset.kind, b.disabled, b.getAttribute('aria-pressed')])")
    check('사기 창에 주문 방식: 시장가(고른 상태)·지정가·예약', [k[0] for k in kinds] == ['market', 'limit', 'next'] and not any(k[1] for k in kinds) and kinds[0][2] == 'true', str(kinds))
    pg.click('#sheet-root .kind-seg [data-kind=limit]')
    pg.wait_for_selector('#opx')
    pg.click('#sheet-root [data-pq="-0.01"]')
    pg.wait_for_timeout(150)
    px = int(pg.input_value('#opx').replace(',', ''))
    q_in = pg.input_value('#oamt')
    o_sum, o_fee, o_held = money(pg.inner_text('#o-sum'))[0], money(pg.inner_text('#o-fee'))[0], money(pg.inner_text('#o-held'))[0]
    when = pg.inner_text('#o-when')
    check(f'지정가 창: 1주 {px:,}원 × 1주 = 주문 금액 {o_sum:,}원, 수수료 {o_fee:,}원, 묶이는 현금 = 둘의 합',
          q_in == '1' and o_sum == px and o_fee == int(px * 0.003 + 0.5) and o_held == o_sum + o_fee, f'{q_in} {o_sum} {o_fee} {o_held}')
    check('지정가 창: 지금 값보다 낮으면 그 값이 될 때까지 기다린다고 알려 줌', f'{px:,}원 이하가 되면 1주를 한 번에 사요' in when and '까지 기다려요' in when, when)
    clear_toast()
    pg.click('#order-go')
    toast_has('지정가 주문을 걸었어요')
    msg = pg.inner_text('#toast')
    sheet_closed()
    s_c = me5()
    od = s_c.get('orders') or []
    check(f'지정가 주문이 걸림: {msg}', len(od) == 1 and od[0]['kind'] == 'limit' and od[0]['side'] == 'buy' and od[0]['px'] == px and od[0]['qty'] == 1 and f'{px:,}원 이하' in msg, str(od))
    rows = pg.locator('#my-orders .order-row')
    rtxt = rows.first.inner_text() if rows.count() else ''
    check('종목 화면에 걸어 둔 주문: 지정가 · 사기 1주 · 조건 · 묶인 현금 · 취소 버튼',
          rows.count() == 1 and all(x in rtxt for x in ('지정가', '사기', '1주', f'1주 {px:,}원 이하', f'묶인 현금 {o_held:,}원', '취소')), rtxt)
    held_fact = pg.evaluate("[...document.querySelectorAll('.cta-facts div')].map(d => d.textContent.trim()).find(t => t.startsWith('주문에 묶인 현금')) || ''")
    check(f'주문 칸에 주문에 묶인 현금: {held_fact}', money(held_fact) == [o_held], held_fact)
    if SERVER:
        tok5 = pg.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).server.token")
        so = ((api('GET', '/api/me', token=tok5)[1].get('me') or {}).get('live') or {}).get('orders') or []
        check('서버에도 같은 주문이 있음', len(so) == 1 and so[0]['oid'] == od[0]['oid'], str(so)[:200])
    open_side(pg, 'sell')
    pg.click("[data-q='all']")
    clear_toast()
    go_exact(pg)
    toast_has('지정가 주문이 체결됐어요')
    news = pg.inner_text('#toast')
    pg.wait_for_timeout(400)
    s_d = me5()
    lg = [o for o in (s_d.get('orderLog') or []) if o['oid'] == od[0]['oid']]
    check(f'다 팔아 값이 {px:,}원 아래로 내려오면 지정가 사기가 체결되고 알려 줌: {news}',
          lg and lg[0]['end'] == 'filled' and lg[0]['price'] <= px and abs(qty5(s_d) - 1) < 1e-9 and not (s_d.get('orders') or []), f'{lg} {qty5(s_d)}')
    check('체결되면 걸어 둔 주문 줄과 묶인 현금이 사라짐', pg.locator('#my-orders').count() == 0 and '주문에 묶인' not in pg.inner_text('.cta-bar'))

    # 지정가 팔기: 묶인 수량은 바로 팔 수 없고, 값이 오르면 체결
    open_side(pg, 'sell')
    pg.click('#sheet-root .kind-seg [data-kind=limit]')
    pg.wait_for_selector('#opx')
    pg.click('#sheet-root [data-pq="0.01"]')
    pg.wait_for_timeout(150)
    spx = int(pg.input_value('#opx').replace(',', ''))
    when = pg.inner_text('#o-when')
    check('지정가 팔기 창: 지금 값보다 높으면 그 값 이상이 될 때까지 기다린다고 알려 줌', f'{spx:,}원 이상이 되면 1주를 한 번에 팔아요' in when, when)
    clear_toast()
    pg.click('#order-go')
    toast_has('지정가 주문을 걸었어요')
    sheet_closed()
    sell_oid = [o for o in (me5().get('orders') or []) if o['side'] == 'sell'][0]['oid']
    open_side(pg, 'sell')
    err = pg.inner_text('#sheet-root #trade-err')
    check(f'팔기 주문에 묶인 수량은 지금 값으로 팔 수 없음: {err}', '묶여 있어요' in err and pg.is_disabled('#trade-go'), err)
    pg.keyboard.press('Escape')
    sheet_closed()
    clear_toast()
    if SERVER:
        _, ot = api('POST', '/api/players', {'nick': '값올리는사람'})
        other = ot.get('token')
        st_, r_ = api('POST', '/api/trade', {'id': sid5, 'side': 'buy', 'amount': 2000000}, other)
        check('다른 참가자가 200만 원어치 삼 (값이 약 2% 오름)', st_ == 200, str(r_)[:200])
    else:
        open_side(pg, 'buy')
        unit(pg, 'won')
        pg.fill('#amt', '2000000')
        pg.dispatch_event('#amt', 'input')
        go_exact(pg)
    toast_has('지정가 주문이 체결됐어요', 40000)
    news = pg.inner_text('#toast')
    pg.wait_for_timeout(400)
    lg = [o for o in (me5().get('orderLog') or []) if o['oid'] == sell_oid]
    check(f"값이 {spx:,}원 위로 오르면 {'서버가' if SERVER else '이 기기가'} 지정가 팔기를 체결하고 화면이 알려 줌: {news}",
          lg and lg[0]['end'] == 'filled' and lg[0]['price'] >= spx and '팔았어요' in news, str(lg))

    # 예약 사기: 다음 결과가 나온 뒤 첫 장에 금액만큼
    open_side(pg, 'buy')
    pg.click('#sheet-root .kind-seg [data-kind=next]')
    pg.wait_for_selector('form[data-form=order] #oamt')
    pg.click("#sheet-root [data-q='100000']")
    pg.wait_for_timeout(150)
    n_fee, n_held = money(pg.inner_text('#o-fee'))[0], money(pg.inner_text('#o-held'))[0]
    when = pg.inner_text('#o-when')
    check('예약 창: 10만 원 + 수수료 300원이 묶이고, 다음 결과가 나온 뒤 첫 장에 산다고 알려 줌',
          n_fee == 300 and n_held == 100300 and '결과가 나온 뒤 첫 장에' in when and '100,000원어치 사요' in when, f'{n_fee} {n_held} {when}')
    clear_toast()
    pg.click('#order-go')
    toast_has('예약을 걸었어요')
    sheet_closed()
    nx = [o for o in (me5().get('orders') or []) if o['kind'] == 'next']
    check('예약이 걸림 (10만 원어치 사기)', len(nx) == 1 and nx[0]['amount'] == 100000 and nx[0]['side'] == 'buy', str(nx))

    # 내 자산: 걸어 둔 주문, 묶인 현금, 끝난 주문, 거래 내역의 주문 방식
    pg.goto(base + '/#/me')
    ready(pg)
    settle(pg)
    pg.wait_for_selector('#me-orders .order-row')
    mtxt = pg.inner_text('#me-orders')
    check('내 자산에 걸어 둔 주문(종목 이름과 함께)', pg.locator('#me-orders .order-row').count() == 1 and '예약' in mtxt and '100,000원어치' in mtxt and pg.locator('#me-orders .order-name').count() == 1, mtxt)
    body = pg.inner_text('#app')
    check('현금 줄에 주문에 묶인 금액', '주문에 묶인 100,300원' in body)
    done = pg.evaluate("[...document.querySelectorAll('#app li.row')].map(li => li.textContent.replace(/\\s+/g, ' ').trim()).filter(t => /지정가/.test(t))")
    check('끝난 주문과 거래 내역에 지정가로 사고판 것이 보임', len([t for t in done if '체결' in t]) >= 2 and len([t for t in done if '샀어요' in t or '팔았어요' in t]) >= 2, str(done[:6]))
    clear_toast()
    pg.click('#me-orders [data-action=order-cancel]')
    toast_has('주문을 취소했어요')
    pg.wait_for_timeout(400)
    check('취소하면 목록에서 빠지고 묶인 현금이 풀림', pg.locator('#me-orders').count() == 0 and not (me5().get('orders') or []) and '주문에 묶인' not in pg.inner_text('#app'))
    if SERVER:
        api('POST', '/api/trade', {'id': sid5, 'side': 'sell', 'all': True}, other)  # 치우기: 다른 참가자가 다 팔아 값을 제자리로
    c.close()

    # 일요일(휴장): 사기 버튼이 '예약 사기'가 되고 예약만 (서버 없는 판: 이 기기의 시계를 일요일로)
    if not SERVER:
        c = br.new_context(viewport={'width': 390, 'height': 844}, locale='ko-KR', timezone_id='Asia/Seoul')
        pg = c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        # 데이터 마지막 측정 주(일요일) 다음 일요일 낮 12시: 그 주 결과가 아직 없는 휴장일
        _wk = re.findall(r'"weeks":\s*\[([^\]]*)\]', (ROOT / 'data' / 'market.js').read_text(encoding='utf-8'))[0]
        _last = datetime.date.fromisoformat(re.findall(r'"(\d{4}-\d{2}-\d{2})"', _wk)[-1])
        _sun = _last + datetime.timedelta(days=7)
        pg.clock.install(time=datetime.datetime(_sun.year, _sun.month, _sun.day, 12, 0, 0, tzinfo=KST))
        start(pg, '일요일예약')
        hs = buyable_stocks(pg)
        pg.goto(hs[min(5, len(hs) - 1)])
        ready(pg)
        settle(pg)
        b_ = pg.locator('button[data-side=buy]')
        check("일요일: 사기 버튼이 '예약 사기', 1주 바로 사기 없음", b_.inner_text().strip() == '예약 사기' and pg.locator('.quick-buy').count() == 0, b_.inner_text())
        b_.click()
        pg.wait_for_selector('form[data-form=order] #oamt')
        kinds = pg.eval_on_selector_all('#sheet-root .kind-seg button', "bs => bs.map(b => [b.dataset.kind, b.disabled, b.getAttribute('aria-pressed')])")
        check('일요일 예약 창: 시장가·지정가는 꺼지고 예약만', all(k[1] for k in kinds if k[0] != 'next') and ['next', False, 'true'] in kinds, str(kinds))
        pg.click("#sheet-root [data-q='100000']")
        pg.click('#order-go')
        pg.wait_for_function("(document.querySelector('#toast') || {}).textContent.includes('예약을 걸었어요')", timeout=15000)
        nx = [o for o in (pg.evaluate(f"JSON.parse(localStorage.getItem('{STORE}')).live").get('orders') or [])]
        check('일요일에도 예약이 걸림', len(nx) == 1 and nx[0]['kind'] == 'next', str(nx))
        c.close()

    check('페이지 오류 없음', not errs, str(errs[:3]))
    br.close()

fails = [n for n, ok in results if not ok]
print(f"\n{ENGINE} {'server' if SERVER else 'preview'}: {len(results) - len(fails)}/{len(results)}")
print('결과: 모두 통과' if not fails else f'결과: 실패 {len(fails)}개')
for n in fails:
    print('  실패:', n)
sys.exit(1 if fails else 0)
