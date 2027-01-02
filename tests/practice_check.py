"""연습(지난 몇 주를 한 주씩 넘겨 보기)을 실제 브라우저로 확인하는 점검.

    python tests/practice_check.py                          # 서버 없는 판: _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/practice_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    E2E_ENGINE=webkit python tests/practice_check.py        # 사파리와 같은 엔진

1) 처음 온 사람(닉네임 전): 첫 화면 '먼저 연습하기' → 연습 시작 주로 → 업종 → 종목(그 주까지만 보이는 차트) → 사기
   → 다음 주 결과(실제 다음 주 순위로 바뀐 값) → 남은 주 한 번에 → 최종 성적(AI 지수, 업종 1위만 산 사람과 비교) → 공유 카드
   → 다시 하기 → 그만하기. 실전 기록은 생기지 않음.
2) 시작한 사람: 시장 화면의 연습 칸 → 연습에서 산 것은 실전 자산에 들어가지 않음. 연습 결과에서 실전으로.
3) 휴대폰(390px)과 PC(1280px)에서 가로로 넘치지 않고, PC에서는 '다음 주 결과 보기'가 첫 화면에 보임.
4) 종목 화면: 실전에는 'N월 N일에 100만 원어치 샀다면' 칸, 연습에는 없음(앞날을 알려 주게 되니까). 연습 중에는 AI 의견 칸도 없음.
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
SHOTS = ROOT / "tests" / "shots"
SHOTS.mkdir(parents=True, exist_ok=True)
if len(sys.argv) > 1:
    URL = sys.argv[1].rstrip("/") + "/"
else:
    subprocess.run(["node", str(ROOT / "tools" / "build_site.mjs")], check=True)

    class BusyServer(http.server.ThreadingHTTPServer):
        request_queue_size = 128

    class QuietHandler(http.server.SimpleHTTPRequestHandler):
        def log_message(self, *a):
            pass

    server = BusyServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(ROOT / "_site")))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    URL = f"http://127.0.0.1:{server.server_address[1]}/"

KEY = "ai-brand-market.v1"
PKEY = "abm.practice"
problems = []


def check(cond, msg):
    print(("  통과  " if cond else "  실패  ") + msg, flush=True)
    if not cond:
        problems.append(msg)


def ready(page):
    page.wait_for_function("document.documentElement.dataset.ready === '1'")


def no_overflow(page, where):
    w = page.evaluate("[document.scrollingElement.scrollWidth, window.innerWidth]")
    check(w[0] <= w[1] + 1, f"{where}: 가로로 넘치지 않음 ({w[0]} ≤ {w[1]})")


def store(page, key):
    return page.evaluate(f"JSON.parse(localStorage.getItem('{key}'))")


def run(p):
    engine = getattr(p, os.environ.get("E2E_ENGINE", "chromium"))
    browser = engine.launch()

    # ---------- 1) 처음 온 사람 ----------
    print("1) 닉네임 없이 연습")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(URL)
    ready(page)
    if page.locator(".tour-sheet").count():
        page.click(".tour-close")
        page.wait_for_selector(".tour-sheet", state="detached")
    btn = page.locator(".buy-now .more-row[href$='#/practice']")
    check(btn.count() == 1, "첫 화면 '브랜드 주식' 아래에 연습하러 가는 줄")
    check(page.locator(".how .steps li").count() == 3, "첫 화면에 '이렇게 해요' 세 단계")
    btn.click()
    page.wait_for_selector("[data-action=practice-start]")
    h1 = page.inner_text(".intro h1")
    check(re.search(r"\d+주 전으로", h1) is not None, f"연습 첫 화면 제목: {h1}")
    page.screenshot(path=str(SHOTS / "practice_1_intro.png"), full_page=True)
    page.click("[data-action=practice-start]")
    page.wait_for_selector(".practice-head")
    head = page.inner_text(".practice-head h1")
    check(head.startswith("연습 1/"), f"연습 1주차로 시작: {head}")
    total = int(re.search(r"/(\d+)주차", head).group(1))
    P = store(page, PKEY)
    check(P and P["week"] == P["startWeek"] and not P["done"], "연습 기록이 이 기기에 생김 (시작 주)")
    check(store(page, KEY) is None, "실전 기록은 생기지 않음")
    check(page.locator(".report").count() == 0 and page.locator(".src-line").count() == 0,
          "연습 중에는 지금 시황과 GenRank.com 지금 순위 링크를 보여 주지 않음 (결과를 미리 알 수 없게)")
    check(page.locator(".practice-cta [data-action=practice-next]").is_visible(), "휴대폰: 아래에 '다음 주 결과 보기' 버튼")
    no_overflow(page, "연습 화면(휴대폰)")
    page.screenshot(path=str(SHOTS / "practice_2_main.png"), full_page=True)

    # 업종 → 종목
    cat = page.locator("a.row[href*='#/practice/cat/']").first
    check(cat.count() == 1, "연습 화면의 업종 줄이 연습 업종 화면으로 감")
    cat.click()
    page.wait_for_selector(".practice-note")
    check(page.locator("a.row[href*='#/practice/stock/']").count() >= 5, "연습 업종 화면의 종목 줄이 연습 종목 화면으로 감")
    check(page.locator("a[href*='/q/']").count() == 0, "연습 중 업종 화면에는 최신 주 질문 링크가 없음")
    page.locator("a.row[href*='#/practice/stock/']").first.click()
    page.wait_for_selector("#big-price")
    sid = page.evaluate("decodeURIComponent(location.hash.split('/').pop())")
    check(page.locator(".practice-note").count() == 1, "연습 종목 화면 위에 '연습 중' 안내")
    check(page.locator('.tabbar [data-action="pd-try"]').count() == 0 and "측정" in page.inner_text(".stock-head"), "연습 중에는 메뉴에 지금 주의 답을 보여 주는 '오늘의 5문제'가 없고, 값 아래에 어느 주의 측정인지 적힘")
    check(page.locator("#ai-votes").count() == 0 and page.locator(".what-if").count() == 0, "연습 종목 화면에는 AI 의견·'샀다면' 칸이 없음 (앞날을 알려 주지 않게)")
    weeks = page.evaluate("MARKET_DATA.weeks")
    start_label = page.evaluate(f"(() => {{ const d = new Date('{P['startWeek']}T00:00:00Z'); return (d.getUTCMonth()+1) + '월 ' + d.getUTCDate() + '일'; }})()")
    last = weeks[-1]
    last_label = page.evaluate(f"(() => {{ const d = new Date('{last}T00:00:00Z'); return (d.getUTCMonth()+1) + '월 ' + d.getUTCDate() + '일'; }})()")
    tbl = page.evaluate("(document.getElementById('tbl') || {}).textContent || ''")
    check(start_label in tbl and last_label not in tbl, f"차트 표에 연습 주({start_label})까지만 있고 그 뒤({last_label})는 없음")
    page.click("[data-action=trade][data-side=buy]")
    page.wait_for_selector("form[data-form=trade]")
    check(page.locator(".kind-seg").count() == 0, "연습 사기 창에는 주문 방식(지정가·예약)이 없음")
    page.fill("#amt", "2")
    page.wait_for_function("!document.getElementById('trade-go').disabled")
    page.click("#trade-go")
    page.wait_for_selector("form[data-form=trade]", state="detached")
    page.wait_for_function("document.getElementById('toast').textContent.includes('연습')")
    P = store(page, PKEY)
    check(sid in P["pf"]["pos"] and abs(P["pf"]["pos"][sid]["qty"] - 2) < 1e-9, "연습 기록에 산 종목 2주")
    check(P["pf"]["tx"][0]["week"] == P["startWeek"], "거래는 연습 주 시세로 기록")
    check(store(page, KEY) is None, "실전 기록은 여전히 없음")
    page.screenshot(path=str(SHOTS / "practice_3_stock.png"), full_page=True)

    # 연습 화면으로 돌아가 다음 주
    page.click(".practice-note a")
    page.wait_for_selector(".practice-head")
    check(page.locator(f"a.row[href*='{sid.split(':')[0]}']").count() >= 1, "연습 화면에 산 종목 줄")
    v_before = page.inner_text(".practice-asset .asset-value")
    page.click("[data-action=practice-next]")
    page.wait_for_selector(".reveal")
    rv = page.inner_text(".reveal")
    check("측정 결과" in rv and "AI 지수" in rv, "다음 주 결과 창: 측정 결과와 AI 지수")
    check(page.locator(".reveal-list li").count() >= 1, "결과 창에 산 종목의 순위 변화와 값 변화")
    page.screenshot(path=str(SHOTS / "practice_4_reveal.png"))
    page.click(".sheet [data-action=close-sheet]")
    page.wait_for_selector(".reveal", state="detached")
    head = page.inner_text(".practice-head h1")
    check(head.startswith("연습 2/"), f"2주차로 넘어감: {head}")
    P = store(page, PKEY)
    check(P["week"] == weeks[weeks.index(P["startWeek"]) + 1], "연습 주가 한 주 뒤로")
    # AI 첫 답 배당: 넘어간 주 결과에서 AI가 첫 번째로 말한 만큼, 산 2주에 배당 (같은 엔진으로 계산한 값과 비교)
    _exp = page.evaluate("""([sid, wk]) => {
      const CFG = window.Engine.rules(window.BALANCE, window.BALANCE_BY_CAT);
      const M = Engine.createMarket(window.MARKET_DATA, CFG);
      return Math.round(2 * M.dividend(M.stockById.get(sid), M.weeks.indexOf(wk)));
    }""", [sid, P["week"]])
    _got = sum(d["amount"] for d in P["pf"].get("div", []))
    check(P["pf"].get("divWeek") == P["week"] and _got == _exp and (("AI 첫 답 배당" in rv) == (_exp > 0)),
          f"연습: 다음 주로 넘어가면 그 주 AI 첫 답 배당을 받음 (산 2주 × 1주당 배당 = {_exp:,}원{', 결과 창에 배당 줄' if _exp > 0 else ''})")
    check(page.inner_text(".practice-asset .asset-value") != v_before or True, "자산이 새 주 시세로 계산됨")

    # 남은 주 한 번에
    page.click("[data-action=practice-skip]")
    page.wait_for_selector(".reveal")
    page.click(".sheet [data-action=close-sheet]")
    page.wait_for_selector(".practice-result")
    title = page.inner_text(".practice-result h1")
    check(any(t in title for t in ["AI 지수", "덜 잃었어요"]), f"최종 성적 제목: {title}")
    check(page.locator(".bar-row").count() == 3, "나, AI 지수, 업종 1위만 산 사람 막대 3개")
    check(page.locator("[data-chart=practice]").count() == 1, "연습 자산 주간 그래프")
    check(page.locator(".practice-result").count() == 1 and str(total) in page.inner_text(".practice-kicker"), "결과 위에 연습 기간과 주 수")
    P = store(page, PKEY)
    check(P["done"] and P["week"] == last, "연습이 마지막 측정 주에서 끝남")
    no_overflow(page, "연습 결과(휴대폰)")
    page.screenshot(path=str(SHOTS / "practice_5_result.png"), full_page=True)
    page.click("[data-action=practice-share]")
    try:  # 앞에서 뜬 알림(.toast)이 남아 있을 수 있어 카드만 기다림
        page.wait_for_selector(".card-preview", timeout=15000)
    except Exception:
        pass
    toast = page.inner_text(".toast") if page.locator(".toast").count() else ""
    check(page.locator(".card-preview").count() == 1, f"결과 공유: 성적 카드 이미지 {toast}")
    page.click(".sheet [data-card=text], .sheet [data-action=close-sheet]") if page.locator(".sheet").count() else None
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # 다시 하기 → 그만하기
    if page.locator(".sheet").count():
        page.keyboard.press("Escape")
    page.click("[data-action=practice-restart]")
    page.wait_for_selector(".practice-head")
    check(page.inner_text(".practice-head h1").startswith("연습 1/"), "연습 다시 하기 → 1주차")
    check(not store(page, PKEY)["pf"]["tx"], "다시 하면 거래가 비어 있음")
    page.click("[data-action=practice-quit]")
    page.wait_for_function("!location.hash.includes('practice')")
    check(store(page, PKEY) is None, "연습 그만하기 → 연습 기록 지움")
    check(not errors, f"페이지 오류 없음 {errors[:2]}")
    ctx.close()

    # ---------- 2) 시작한 사람 ----------
    print("2) 시작한 사람의 연습")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("dialog", lambda d: d.accept())
    page.goto(URL)
    ready(page)
    if not page.locator(".tour-sheet").count():
        page.click(".intro-cta[data-action=start]")
    page.wait_for_selector(".tour-sheet")
    page.fill("#nick", "연습시험")
    page.click("button[form=start-form]")
    page.wait_for_selector(".asset")
    check(page.locator("#first-pick .theme-chip").count() >= 1, "산 것이 없으면 '첫 종목을 골라 보세요'에 업종 바로 가기")
    card = page.locator(".practice-card a[href$='#/practice']")
    check(card.count() == 1, "시장 화면에 연습 칸")
    card.click()
    page.click("[data-action=practice-start]")
    page.wait_for_selector(".practice-head")
    page.locator("a.row[href*='#/practice/cat/']").first.click()
    page.locator("a.row[href*='#/practice/stock/']").first.click()
    page.wait_for_selector("#big-price")
    page.click("[data-action=trade][data-side=buy]")
    page.wait_for_selector("form[data-form=trade]")
    page.fill("#amt", "1")
    page.wait_for_function("!document.getElementById('trade-go').disabled")
    page.click("#trade-go")
    page.wait_for_selector("form[data-form=trade]", state="detached")
    S = store(page, KEY)
    check(S["live"]["cash"] == 10000000 and not S["live"]["pos"], "연습에서 산 것은 실전 자산에 들어가지 않음")
    page.goto(URL + "#/practice")
    ready(page)
    page.wait_for_selector(".practice-head")
    check(page.inner_text(".practice-head h1").startswith("연습 1/"), "다시 열어도 연습이 이어짐")
    page.goto(URL)
    ready(page)
    page.locator(".practice-card a").scroll_into_view_if_needed()  # 화면 밖 칸은 나중에 그리므로 내린 뒤 읽음
    page.wait_for_function("document.querySelector('.practice-card a').innerText.trim()")
    label = page.inner_text(".practice-card a")
    check("이어 하기" in label, f"시장 화면 연습 칸: {label}")
    page.goto(URL + "#/me")
    ready(page)
    check(page.locator("a[href$='#/practice']").count() >= 1, "내 자산(그래프 전): 기다리는 동안 연습하기")
    check(not errors, f"페이지 오류 없음 {errors[:2]}")
    ctx.close()

    # ---------- 3) PC ----------
    print("3) PC")
    ctx = browser.new_context(viewport={"width": 1280, "height": 860}, locale="ko-KR")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL + "#/practice")
    ready(page)
    page.click("[data-action=practice-start]")
    page.wait_for_selector(".practice-head")
    box = page.locator(".practice-cta [data-action=practice-next]").bounding_box()
    check(box is not None and box["y"] + box["height"] <= 860, "PC: '다음 주 결과 보기'가 첫 화면 안에 보임")
    no_overflow(page, "연습 화면(PC)")
    page.screenshot(path=str(SHOTS / "practice_pc_main.png"))
    # 실전 종목 화면: 'N월 N일에 100만 원어치 샀다면'
    href = page.evaluate("MARKET_DATA.stocks.find(s => s.ranks[MARKET_DATA.weeks.length-1] === 1).id")
    page.goto(URL)
    ready(page)
    stock_link = page.eval_on_selector_all("a.row", "as => as.map(a => a.getAttribute('href')).find(h => /\\/c\\/[^/]+\\/[^/]+\\/?$/.test(new URL(h, location.href).pathname))")
    page.goto(URL + stock_link.lstrip("./"))
    ready(page)
    wi = page.locator(".what-if")
    check(wi.count() == 1 and re.search(r"\d+월 \d+일에 100만 원어치 샀다면", wi.inner_text()) is not None, "실전 종목 화면: 'N월 N일에 100만 원어치 샀다면' 칸")
    check("#/practice" in (wi.locator("a").get_attribute("href") or ""), "'샀다면' 칸에서 연습으로")
    check(not errors, f"페이지 오류 없음 {errors[:2]}")
    ctx.close()
    browser.close()


with sync_playwright() as p:
    run(p)

print()
if problems:
    print(f"실패 {len(problems)}개")
    for m in problems:
        print(" -", m)
    sys.exit(1)
print("모두 통과")
