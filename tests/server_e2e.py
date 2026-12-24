"""서버(로컬 Cloudflare)와 함께 돌리는 브라우저 시험: PC와 휴대폰을 연결해 기록이 같이 움직이는지 봅니다.

먼저 로컬 서버를 켭니다 (계정 없이 이 컴퓨터에서):
  npm run build && npm run db:local
  npx wrangler dev --port 8787 --var NOW_OVERRIDE:2026-12-22T12:00:00+09:00
그다음:
  python tests/server_e2e.py [http://127.0.0.1:8787/]
"""
import json
import os
import pathlib
import re
import sys

from playwright.sync_api import sync_playwright

URL = (sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8787/").rstrip("/") + "/"
OUT = pathlib.Path(__file__).parent / "shots" / "server"
OUT.mkdir(parents=True, exist_ok=True)
NOW = "2026-12-22T12:00:00+09:00"  # 서버의 NOW_OVERRIDE와 같은 화요일
FAKE = """(() => { const f = Date.parse(%s); const R = Date;
  class D extends R { constructor(...a) { super(...(a.length ? a : [f])); } static now() { return f; } }
  window.Date = D; })();""" % json.dumps(NOW)
STOCK_RE = r"(^|/)c/[^/]+/[^/]+/(index\.html)?$"

problems = []


def check(cond, msg):
    print(("  통과  " if cond else "  실패  ") + msg)
    if not cond:
        problems.append(msg)


def launch(p):
    engine = os.environ.get("E2E_ENGINE")  # 예: E2E_ENGINE=webkit (사파리와 같은 엔진)
    if engine:
        return getattr(p, engine).launch()
    for ch in ("msedge", "chrome", None):
        try:
            return p.chromium.launch(channel=ch) if ch else p.chromium.launch()
        except Exception:
            continue
    raise SystemExit("Edge나 Chrome을 찾지 못했어요.")


def new_page(browser, phone, errors, storage=None, net_ok=False):
    opts = {"locale": "ko-KR"}
    if phone:
        opts.update(viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
                    user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")
    else:
        opts.update(viewport={"width": 1280, "height": 900})
    ctx = browser.new_context(**opts)
    ctx.add_init_script(FAKE)
    if storage:
        ctx.add_init_script("localStorage.setItem('ai-brand-market.v1', %s);" % json.dumps(json.dumps(storage)))
    page = ctx.new_page()
    name = "폰" if phone else "PC"
    page.on("pageerror", lambda e: errors.append(f"{name}: {e}"))
    # 끊긴 기기의 401과, 일부러 막은 요청(net_ok)의 네트워크 메시지는 오류가 아님
    def on_console(m):
        if m.type != "error" or "401" in m.text:
            return
        if net_ok and m.text.startswith("Failed to load resource"):
            return
        errors.append(f"{name}: {m.text}")
    page.on("console", on_console)
    return ctx, page


def stock_link(page, cat="products-vehicles-cars", nth=0):
    page.goto(URL + f"c/{cat}/")
    hrefs = page.eval_on_selector_all("a.row", "(as, re) => as.map(a => a.href).filter(h => new RegExp(re).test(new URL(h).pathname))", STOCK_RE)
    return hrefs[nth]


def buy(page, href, qty=3):
    page.goto(href)
    page.wait_for_selector("button[data-side=buy]:not([disabled])")
    page.click("button[data-side=buy]")
    page.wait_for_selector("#amt")
    for _ in range(qty):
        page.click("[data-step='1']")  # 1주씩 (서버에는 수량으로 주문)
    page.click("#trade-go")
    page.wait_for_selector(".toast.show")
    return page.inner_text(".toast")


def asset_text(page):
    page.goto(URL + "#/me")
    page.wait_for_selector(".asset-value")
    return page.inner_text(".asset-value")


with sync_playwright() as p:
    browser = launch(p)
    errors = []

    # ---------- PC에서 시작하고 사기 ----------
    pc_ctx, pc = new_page(browser, False, errors)
    pc.goto(URL)
    check(pc.locator(".tabbar a[href$='#/rank']").count() == 1, "서버가 있는 사이트에는 '순위' 메뉴가 있음")
    pc.wait_for_function("document.documentElement.dataset.ready === '1'")
    pc.wait_for_timeout(300)
    check(pc.locator(".tour-sheet").count() == 0, "처음 와도 설명 창이 저절로 열리지 않음")
    pc.click(".intro-cta[data-action=start]")
    pc.wait_for_selector(".tour-sheet")  # 시작 창은 닉네임 장부터
    check("서버에 저장" in pc.inner_text(".tour-form"), "시작 창에 기록이 서버에 저장된다고 알려 줌")
    pc.fill("#nick", "서버PC")
    pc.click("button[form=start-form]")
    pc.wait_for_selector(".asset")
    token = pc.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).server.token")
    check(bool(token) and len(token) >= 40, "시작하면 이 기기에 열쇠만 받음")
    msg = buy(pc, stock_link(pc, nth=0))
    check("3주 샀어요" in msg, f"PC에서 1주씩 3주 사기 ({msg})")
    pc_asset = asset_text(pc)
    check(pc.is_visible("[data-action=pair-out]") and pc.is_visible("input[data-toggle=public]"), "내 자산에 '다른 기기 연결하기'와 순위표 이름 보이기 스위치")

    # 연결 코드
    pc.click("[data-action=pair-out]")
    pc.wait_for_selector("#qr svg", timeout=8000)
    code = pc.inner_text(".pair-code").replace(" ", "")
    check(re.fullmatch(r"[2-9A-HJKMNP-Z]{8}", code) is not None, f"연결 코드와 QR이 나옴 ({code})")
    pc.screenshot(path=str(OUT / "01_PC_연결코드.png"))
    pc.click("text=다 했어요")

    # ---------- 휴대폰: 코드 넣어 연결 ----------
    ph_ctx, ph = new_page(browser, True, errors)
    ph.goto(URL)
    ph.wait_for_function("document.documentElement.dataset.ready === '1'")
    ph.click(".intro-cta[data-action=start]")
    ph.wait_for_selector(".tour-sheet")
    ph.click(".tour-form [data-action=pair-in]")
    ph.wait_for_selector("#pair-code")
    ph.fill("#pair-code", code[:4] + " " + code[4:].lower())
    ph.click("form[data-form=pair-in] button[type=submit]")
    ph.wait_for_selector("[data-action=pair-claim]")
    check("서버PC" in ph.inner_text(".sheet"), "코드를 넣으면 누구의 기록인지 먼저 보여 줌")
    ph.screenshot(path=str(OUT / "02_폰_연결확인.png"))
    ph.click("[data-action=pair-claim]")
    ph.wait_for_selector("text=가진 종목")
    check(ph.inner_text(".asset-value") == pc_asset, f"연결한 휴대폰에 PC 기록이 그대로 ({pc_asset})")

    # 휴대폰에서 다른 종목 사기 → PC에서 보임
    msg2 = buy(ph, stock_link(ph, nth=1))
    check("샀어요" in msg2, f"휴대폰에서 사기 ({msg2})")
    ph_tx = len(ph.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).live.tx"))
    pc.goto(URL + "#/me")
    pc.reload()
    pc.wait_for_selector("text=가진 종목")
    pc.wait_for_timeout(800)  # 서버와 맞추고 다시 그림
    pc_tx = len(pc.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).live.tx"))
    check(ph_tx == 2 and pc_tx == 2, f"휴대폰에서 산 것이 PC에도 보임 (거래 {pc_tx}건)")
    check("연결된 기기 2대" in pc.inner_text("#devices"), "PC 내 자산에 연결된 기기 2대")
    pc.screenshot(path=str(OUT / "03_PC_내자산.png"), full_page=True)

    # ---------- 순위표 ----------
    ph.goto(URL + "#/rank")
    ph.wait_for_selector(".rank-me")
    check("측정 결과부터 순위에 들어요" in ph.inner_text(".rank-me"), "이번 주에 시작한 사람은 다음 결과부터 순위에 든다고 알려 줌")
    ph.screenshot(path=str(OUT / "04_폰_순위.png"), full_page=True)
    ph.click("input[data-toggle=public]")
    ph.wait_for_selector(".toast.show")
    check("숨겼어요" in ph.inner_text(".toast"), "순위표에서 닉네임 숨기기")
    pc.goto(URL + "#/rank")
    pc.wait_for_selector(".rank-me")
    pc.screenshot(path=str(OUT / "05_PC_순위.png"))

    # ---------- QR 주소(#pair=)로 연결 ----------
    pc.goto(URL + "#/me")
    pc.wait_for_selector("[data-action=pair-out]")
    pc.click("[data-action=pair-out]")
    pc.wait_for_selector(".pair-code")
    qr_url = pc.eval_on_selector(".sheet", "s => s.dataset.url")
    check("#pair=" in qr_url, "QR에는 연결 주소가 들어 있음")
    pc.click("text=다 했어요")
    t_ctx, tab = new_page(browser, True, errors)
    tab.goto(qr_url)
    tab.wait_for_selector("[data-action=pair-claim]")
    check("#pair=" not in tab.url, "연결 주소를 열면 주소창에서 코드를 바로 지움")
    tab.click("[data-action=pair-claim]")
    tab.wait_for_selector("text=가진 종목")
    check(tab.inner_text(".asset-value") == asset_text(ph), "QR 주소로 연결한 세 번째 기기도 같은 기록")

    # ---------- 다른 기기 연결 끊기 ----------
    pc.goto(URL + "#/me")
    pc.wait_for_selector("text=연결된 기기")
    pc.once("dialog", lambda d: d.accept())
    pc.click("[data-action=forget-others]")
    pc.wait_for_selector(".toast.show")
    check("2대" in pc.inner_text(".toast"), "PC만 남기고 다른 기기 2대 연결 끊기")
    ph.goto(URL)
    ph.reload()
    ph.wait_for_selector(".intro-cta", timeout=8000)
    check(ph.evaluate("localStorage.getItem('ai-brand-market.v1')") is None, "끊긴 휴대폰은 기록 사본을 지우고 첫 화면으로")

    # ---------- 서버가 생기기 전 이 기기 기록 → 서버로 옮김 ----------
    pc_state = pc.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1'))")
    # 서버 없는 판에서 하던 기록처럼: 그 주 시세로 체결한 거래로 만듦
    # (서버판 거래는 참가자 거래로 움직인 실시간 값으로 체결되므로, 서버 기록을 복사하면 '옛 기록'이 아님)
    old_live = pc.evaluate("""() => {
      const CFG = Object.assign({}, window.BALANCE, { gammaByCat: (window.BALANCE_BY_CAT && window.BALANCE_BY_CAT.gamma) || {} });
      const M = Engine.createMarket(window.MARKET_DATA, CFG);
      const w = M.last;
      let pf = Engine.newPortfolio(CFG, M.weeks[w]);
      for (const [s, opt] of [[M.listed(w)[0], { qty: 3 }], [M.listed(w)[1], undefined]]) {
        const r = Engine.buy(M, pf, s.id, 700000, w, Date.now(), opt);
        r.fill.week = M.weeks[w];
        delete r.fill.w;
        pf = r.state;
      }
      return pf;
    }""")
    local = {"v": 1, "nick": "옛기록", "createdAt": "2026-12-01T00:00:00Z", "live": old_live, "seenWeek": pc_state["seenWeek"]}
    m_ctx, mig = new_page(browser, False, errors, storage=local)
    mig.goto(URL + "#/me")
    mig.wait_for_selector(".toast.show", timeout=8000)
    check("서버에 올렸어요" in mig.inner_text(".toast"), "예전에 이 기기에만 있던 기록은 서버로 옮김")
    check(bool(mig.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).server.token")), "옮긴 뒤 이 기기에 열쇠가 생김")
    forged = dict(local, live=dict(old_live, cash=old_live["cash"] + 5_000_000))
    f_ctx, fake = new_page(browser, False, errors, storage=forged, net_ok=True)
    fake.goto(URL + "#/me")
    fake.wait_for_selector(".toast.show", timeout=8000)
    check("옮기지 못했어요" in fake.inner_text(".toast"), "숫자를 고친 기록은 서버가 받지 않음")

    # ---------- 서버에 닿지 않을 때 ----------
    o_ctx, off = new_page(browser, True, errors, net_ok=True)
    off.route("**/api/**", lambda r: r.abort())
    off.goto(URL)
    off.wait_for_function("document.documentElement.dataset.ready === '1'")
    off.click(".intro-cta[data-action=start]")
    off.wait_for_selector(".tour-sheet")
    off.fill("#nick", "오프라인")
    off.click("button[form=start-form]")
    off.wait_for_function("document.getElementById('start-err').textContent.length > 0")
    check("서버에 닿지 않아요" in off.inner_text("#start-err"), "서버에 닿지 않으면 시작 칸에 이유를 보여 줌")
    check(off.evaluate("localStorage.getItem('ai-brand-market.v1')") is None, "서버에 못 만들면 이 기기에도 만들지 않음")

    check(not errors, "화면 오류 없음" + ("" if not errors else f": {errors[:3]}"))
    browser.close()

print()
print("결과:", "모두 통과" if not problems else f"실패 {len(problems)}개")
sys.exit(1 if problems else 0)
