"""기록이 어긋나기 쉬운 순간을 실제 브라우저로 확인하는 점검.

    python tests/state_check.py                          # 서버 없는 판: _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/state_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    E2E_ENGINE=webkit python tests/state_check.py        # 사파리와 같은 엔진

1) 탭 두 개: 한 탭에서 시작하거나 산 것이 다른 탭에서 사도 사라지지 않음.
   다른 탭에서 기록이 바뀌면 열려 있던 사기 창은 닫히고 이유가 보임.
2) 뒤로 가기로 예전 페이지가 그대로 돌아와도(pageshow persisted) 저장된 기록으로 맞춘 뒤 사고팖.
3) 켜 둔 채 시간이 흐를 때: 토요일 밤 → 일요일(휴장) → 월요일.
   자정을 넘긴 뒤 누른 사기는 체결되지 않고, 열린 사기 창은 저절로 닫히며, 월요일에는 다시 열림
   (서버판은 새 결과가 들어오기 전이면 잠긴 채).
4) 서버판만: 결과 대기 중 켜 둔 화면은 1분마다 서버에 새 결과가 왔는지 묻고, 오면 저절로 새로 엶 (같은 주로 두 번은 안 함).
필요: pip install playwright
"""
import datetime
import functools
import http.server
import json
import os
import pathlib
import subprocess
import sys
import threading

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
if len(sys.argv) > 1:
    URL = sys.argv[1].rstrip("/") + "/"
else:
    subprocess.run(["node", str(ROOT / "tools" / "build_site.mjs")], check=True)

    class BusyServer(http.server.ThreadingHTTPServer):
        request_queue_size = 128  # 기본 5개면 Windows에서 바쁠 때 CSS 같은 요청이 끊겨 화면이 틀어진 채 시험될 수 있음

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    server = BusyServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT / "_site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    URL = f"http://127.0.0.1:{server.server_address[1]}/"

KST = datetime.timezone(datetime.timedelta(hours=9))
KEY = "ai-brand-market.v1"
problems = []


def check(cond, msg):
    print(("  통과  " if cond else "  실패  ") + msg, flush=True)
    if not cond:
        problems.append(msg)


def ready(page):
    page.wait_for_function("document.documentElement.dataset.ready === '1'")


def start(page, nick):
    page.goto(URL)
    ready(page)
    if not page.locator(".tour-sheet").count():
        page.click(".intro-cta")
    page.wait_for_selector(".tour-sheet")
    page.click("[data-tour=skip]")
    page.fill("#nick", nick)
    page.click("button[form=start-form]")
    page.wait_for_selector(".asset")


def stock_links(page):
    return page.eval_on_selector_all(
        "a.row", "as => [...new Set(as.map(a => a.getAttribute('href')).filter(h => /\\/c\\/[^/]+\\/[^/]+\\/?$/.test(new URL(h, location.href).pathname)))]")


def go(page, href):
    page.goto(URL + href.lstrip("./"))
    ready(page)


def saved(page):
    return page.evaluate(f"() => JSON.parse(localStorage.getItem('{KEY}'))")


def tx_count(page):
    s = saved(page)
    return len(((s or {}).get("live") or {}).get("tx", []))


def reserve_btn(page):
    """휴장(일요일, 결과 대기): 사기 버튼이 지금 값으로 사지 않고 '예약 사기'(다음 장에 사도록 예약)로 바뀌었는지"""
    b = page.locator("button[data-side=buy]")
    return b.count() == 1 and b.inner_text().strip() == "예약 사기" and b.get_attribute("data-kind") == "next"


def open_buy(page):
    page.click("button[data-side=buy]")
    page.wait_for_selector("#amt")
    page.click("[data-step='1']")


def buy_one(page):
    open_buy(page)
    page.click("#trade-go")
    page.wait_for_selector(".toast.show")
    page.wait_for_timeout(400)


engine_name = os.environ.get("E2E_ENGINE", "chromium")
PHONE = dict(viewport={"width": 390, "height": 844}, has_touch=True, locale="ko-KR")
if engine_name != "firefox":
    PHONE["is_mobile"] = True

with sync_playwright() as p:
    browser = getattr(p, engine_name).launch()
    errors = []
    is_server = False

    print("1) 탭 두 개")
    ctx = browser.new_context(**PHONE)
    a = ctx.new_page()
    b = ctx.new_page()
    for pg, name in ((a, "A"), (b, "B")):
        pg.on("pageerror", lambda e, n=name: errors.append(f"{n}: {e}"))
    b.goto(URL)
    ready(b)
    is_server = b.evaluate("() => !!(window.SITE && window.SITE.api)")
    if b.locator(".tour-sheet").count():
        b.keyboard.press("Escape")
    start(a, "탭점검")
    a.wait_for_timeout(600)
    check(b.locator(".asset").count() > 0, "A에서 시작하면 손님 화면으로 열어 둔 B도 시작한 화면이 됨")
    links = stock_links(a)
    go(a, links[0])
    go(b, links[1])
    buy_one(a)
    buy_one(b)
    check(tx_count(b) == 2 and len(saved(b)["live"]["pos"]) == 2, f"A에서 산 뒤 B에서 사도 두 거래가 모두 남음 (거래 {tx_count(b)}건)")
    open_buy(b)
    go(a, links[2])
    buy_one(a)
    b.wait_for_timeout(500)
    check(b.locator("#amt").count() == 0, "B에 열어 둔 사기 창은 A에서 사면 닫힘 (옛 숫자로 계산돼 있으므로)")
    check("다른 창" in (b.text_content("#toast") or ""), "B에 닫힌 이유가 보임")
    buy_one(b)
    check(tx_count(a) == 4 and len(saved(a)["live"]["pos"]) == 3, f"이어서 B에서 사도 네 거래가 모두 남음 (거래 {tx_count(a)}건)")
    b.goto(URL + "#/me")
    ready(b)
    held = "els => els.filter(e => /^[0-9.,]+주 · /.test(e.textContent.trim())).length"
    n0 = b.eval_on_selector_all(".list .row .row-sub", held)
    go(a, links[3])
    buy_one(a)
    b.wait_for_timeout(500)
    n1 = b.eval_on_selector_all(".list .row .row-sub", held)
    check(n1 == n0 + 1, f"B의 내 자산 목록에 A에서 산 종목이 새로 고치지 않아도 보임 ({n0} → {n1})")

    print("2) 뒤로 가기로 돌아온 페이지")
    other_ctx = browser.new_context(**PHONE)
    q = other_ctx.new_page()
    start(q, "캐시점검")
    go(q, stock_links(q)[0])
    buy_one(q)
    other = q.evaluate(f"() => localStorage.getItem('{KEY}')")
    other_ctx.close()
    go(a, links[0])
    # 이 탭이 모르는 사이 저장된 기록이 바뀐 뒤 페이지 캐시에서 돌아온 상황
    a.evaluate(f"(v) => {{ localStorage.setItem('{KEY}', v); dispatchEvent(new PageTransitionEvent('pageshow', {{ persisted: true }})); }}", other)
    a.wait_for_timeout(300)
    buy_one(a)
    check(tx_count(a) == 2, f"돌아온 페이지는 저장된 기록(1건)에 이어서 삼 (거래 {tx_count(a)}건, 옛 사본이면 6건)")
    ctx.close()

    print("3) 켜 둔 채 토요일 밤 → 일요일 → 월요일")
    ctx = browser.new_context(**PHONE)
    page = ctx.new_page()
    page.on("pageerror", lambda e: errors.append(f"시계: {e}"))
    page.clock.install(time=datetime.datetime(2026, 12, 26, 23, 58, 0, tzinfo=KST))
    start(page, "시계점검")
    go(page, stock_links(page)[0])
    check(page.is_enabled("button[data-side=buy]"), "토요일 23:58에는 사기 버튼이 눌림")
    open_buy(page)
    page.clock.set_system_time(datetime.datetime(2026, 12, 27, 0, 0, 5, tzinfo=KST))
    page.click("#trade-go")
    page.wait_for_timeout(200)
    check(tx_count(page) == 0 and "휴장" in (page.text_content("#trade-err") or ""), "자정을 넘긴 뒤 누른 사기는 체결되지 않고 휴장 이유가 보임")
    page.clock.fast_forward(25000)
    page.wait_for_timeout(300)
    check(page.locator("#amt").count() == 0 and "휴장" in (page.text_content("#toast") or ""), "열어 둔 사기 창은 저절로 닫히고 휴장이라고 알려 줌")
    check(reserve_btn(page), "새로 고치지 않아도 사기 버튼이 '예약 사기'로 바뀜 (지금 값으로는 못 삼)")
    page.clock.set_system_time(datetime.datetime(2026, 12, 28, 0, 0, 30, tzinfo=KST))
    page.clock.fast_forward(25000)
    page.wait_for_timeout(300)
    if is_server:
        check(reserve_btn(page), "서버판: 월요일이어도 새 결과가 들어오기 전이면 '예약 사기' 그대로 (지금 값으로는 못 삼)")
        print("4) 서버판: 결과 대기 중 서버에 새 결과가 오면")
        newer = {"week": None}

        def fake_health(route):
            r = route.fetch()
            d = r.json()
            if newer["week"]:
                d["week"] = newer["week"]
            route.fulfill(response=r, body=json.dumps(d), headers={**r.headers, "content-type": "application/json"})

        page.route("**/api/health", fake_health)
        page.evaluate("window.__alive = 1")
        page.clock.fast_forward(61000)
        page.wait_for_timeout(500)
        check(page.evaluate("window.__alive") == 1, "서버에도 새 결과가 없으면 새로 열지 않음")
        newer["week"] = "2026-12-27"
        page.clock.fast_forward(61000)
        reloaded = False
        for _ in range(40):
            page.wait_for_timeout(250)
            try:
                if page.evaluate("window.__alive") is None:
                    reloaded = True
                    break
            except Exception:
                pass
        check(reloaded, "서버에 새 결과가 오면 1분 안에 저절로 새로 엶")
        ready(page)
        page.evaluate("window.__alive = 2")
        page.clock.fast_forward(61000)
        page.wait_for_timeout(800)
        check(page.evaluate("window.__alive") == 2, "같은 주로는 두 번 새로 열지 않음 (되풀이 방지)")
    else:
        check(page.is_enabled("button[data-side=buy]") and not reserve_btn(page) and page.inner_text("button[data-side=buy]").strip() == "사기",
              "월요일이 되면 새로 고치지 않아도 사기 버튼이 다시 열림")
    ctx.close()
    check(not errors, f"페이지 오류 없음 {errors[:3]}")
    browser.close()

print()
print("결과:", "모두 통과" if not problems else f"실패 {len(problems)}개")
sys.exit(1 if problems else 0)
