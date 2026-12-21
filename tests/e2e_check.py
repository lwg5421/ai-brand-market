"""처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 보는 점검.

    python tests/e2e_check.py [스크린샷 폴더]

통과 조건 (docs/기준.md 완성도):
  첫 화면 → 닉네임 → 업종 → 종목 → 사기 → 내 자산 → 공유, 그리고 연습 모드 끝까지.
  콘솔 오류 0개, 가로 넘침 없음, 일요일에는 사기 버튼이 잠김.
필요: pip install playwright (Edge 또는 Chrome이 설치돼 있으면 따로 내려받지 않습니다)
"""
import base64
import datetime
import json
import pathlib
import re
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
URL = (ROOT / "index.html").as_uri()
OUT = pathlib.Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "tests" / "shots"
OUT.mkdir(parents=True, exist_ok=True)

problems = []


def check(cond, msg):
    print(("  통과  " if cond else "  실패  ") + msg)
    if not cond:
        problems.append(msg)


def no_overflow(page, where):
    w = page.evaluate("document.documentElement.scrollWidth - document.documentElement.clientWidth")
    check(w <= 0, f"{where}: 가로 넘침 없음 ({w}px)")


def save_card(page, name):
    """시트에 뜬 결과 카드 이미지를 원래 크기 그대로 저장"""
    data = page.evaluate("""async () => {
      const b = await (await fetch(document.querySelector('.card-preview').src)).blob();
      return await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    }""")
    (OUT / name).write_bytes(base64.b64decode(data.split(",", 1)[1]))


def launch(p):
    for channel in ("msedge", "chrome", None):
        try:
            return p.chromium.launch(channel=channel) if channel else p.chromium.launch()
        except Exception:  # 이 브라우저가 없으면 다음 것
            continue
    raise SystemExit("Edge나 Chrome을 찾지 못했어요.")


def fixed_now(iso):
    """브라우저의 지금 시각을 iso로 고정하는 스크립트"""
    return """
(() => {
  const fixed = Date.parse(%s);
  const R = Date;
  class D extends R { constructor(...a) { super(...(a.length ? a : [fixed])); } static now() { return fixed; } }
  window.Date = D;
})();
""" % json.dumps(iso)


# 데이터의 마지막 측정 주(일요일)를 기준으로 날짜를 정해, 데이터가 바뀌어도 같은 상황을 재현합니다.
_src = (ROOT / "data" / "market.js").read_text(encoding="utf-8")
LAST_WEEK = datetime.date.fromisoformat(re.findall(r'"(\d{4}-\d{2}-\d{2})"', re.search(r'"weeks":\[([^\]]*)\]', _src).group(1))[-1])
at = lambda days: fixed_now(f"{LAST_WEEK + datetime.timedelta(days=days)}T12:00:00+09:00")
TUESDAY, SUNDAY, LATE = at(2), at(7), at(16)

with sync_playwright() as p:
    browser = launch(p)

    # ---------- 휴대폰 크기, 처음 온 사람 ----------
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))

    print("첫 화면")
    page.goto(URL)
    page.wait_for_selector("form[data-form=start]")
    page.screenshot(path=str(OUT / "01_첫화면.png"), full_page=True)
    no_overflow(page, "첫 화면")

    page.fill("#nick", "순위탐험대")
    page.click("button[type=submit]")
    page.wait_for_selector(".week-strip")
    check("1,000만 원" in page.inner_text("body") or "10,000,000원" in page.inner_text("body"), "시작 자금 1,000만 원이 보임")
    page.screenshot(path=str(OUT / "02_시장.png"), full_page=True)
    no_overflow(page, "시장")

    print("업종 → 종목")
    page.click(".sec .list a.row[href^='#/cat/']")
    page.wait_for_selector("text=상장 종목")
    page.screenshot(path=str(OUT / "03_업종.png"), full_page=True)
    no_overflow(page, "업종")
    page.click("a.row[href^='#/stock/']")
    page.wait_for_selector("#big-price")
    price_before = page.inner_text("#big-price")
    box = page.locator("[data-chart=stock]").bounding_box()
    if box:
        page.mouse.move(box["x"] + box["width"] * 0.2, box["y"] + box["height"] / 2)
        check(page.inner_text("#big-price") != "" and "주" in page.inner_text("#big-chg"), "차트에 손을 대면 그 주 시세가 보임")
        page.mouse.move(5, 5)
        check(page.inner_text("#big-price") == price_before, "차트에서 손을 떼면 원래 시세로 돌아옴")
    page.screenshot(path=str(OUT / "04_종목.png"), full_page=True)
    page.click("summary:has-text('시세는 이렇게 정해져요')")
    explain = page.locator("details:has(summary:has-text('시세는 이렇게 정해져요'))")
    check("업종 민감도" in explain.inner_text(), "시세 설명에 업종 민감도가 보임")
    explain.screenshot(path=str(OUT / "04b_시세설명.png"))
    no_overflow(page, "종목")

    print("사기")
    page.click("button[data-side=buy]")
    page.wait_for_selector("#amt")
    page.click(".quick button[data-q='1000000']")
    page.click(".quick button[data-q='1000000']")
    check(page.input_value("#amt") == "2,000,000", "+100만 두 번 → 2,000,000")
    page.screenshot(path=str(OUT / "05_사기시트.png"))
    page.fill("#amt", "5000000")
    page.dispatch_event("#amt", "input")
    check("30%" in page.inner_text("#trade-err"), "500만 원은 종목당 30% 한도에 걸림")
    check(page.is_disabled("#trade-go"), "한도를 넘으면 사기 버튼이 잠김")
    page.click(".quick button[data-q='max']")
    check(page.input_value("#amt") == "2,990,000" or page.input_value("#amt").replace(",", "").isdigit(), "최대 버튼이 금액을 채움")
    page.click("#trade-go")
    page.wait_for_selector(".toast.show")
    check("샀어요" in page.inner_text("#toast"), "산 뒤 알림")
    check(page.locator("button[data-side=sell]").count() == 1, "산 뒤 팔기 버튼이 생김")

    print("내 자산")
    page.goto(URL + "#/me")
    page.wait_for_selector("text=가진 종목")
    body = page.inner_text("body")
    check("샀어요" in body, "거래 내역에 산 기록")
    page.screenshot(path=str(OUT / "06_내자산.png"), full_page=True)
    no_overflow(page, "내 자산")
    page.evaluate("navigator.clipboard && (navigator.clipboard.writeText = async () => {})")
    page.evaluate("window.prompt = () => null; navigator.share = undefined")
    page.click("button[data-action=share-live]")
    page.wait_for_selector(".sheet img.card-preview")
    page.wait_for_function("document.querySelector('.card-preview').complete")
    check(page.eval_on_selector(".card-preview", "i => i.naturalWidth") == 1080, "공유하면 결과 카드 이미지(1080×1350)가 만들어짐")
    save_card(page, "12_결과카드_실전.png")
    page.screenshot(path=str(OUT / "06b_결과카드시트.png"))
    page.click(".sheet [data-card=text]")
    page.wait_for_selector(".toast.show")
    check(page.eval_on_selector("#toast", "t => t.getBoundingClientRect().top") < 100, "시트가 열린 동안 알림은 위쪽에 뜸")
    page.keyboard.press("Escape")

    print("연습 모드")
    page.goto(URL + "#/practice")
    page.click("button[data-action=practice-start]")
    page.wait_for_selector("button[data-action=practice-next]")
    page.screenshot(path=str(OUT / "07_연습.png"), full_page=True)
    page.click(".sec .list a.row[href^='#/practice/cat/']")
    page.click("a.row[href^='#/practice/stock/']")
    page.wait_for_selector("button[data-side=buy]")
    check("숨겨요" in page.inner_text("body"), "연습 중에는 지금 기준 AI 의견을 숨김")
    page.click("button[data-side=buy]")
    page.click(".quick button[data-q='max']")
    page.click("#trade-go")
    page.wait_for_selector(".toast.show")
    page.goto(URL + "#/practice")
    steps = 0
    while page.locator("button[data-action=practice-next]").count() and steps < 30:
        page.click("button[data-action=practice-next]")
        page.wait_for_selector(".reveal")
        if steps == 0:
            page.wait_for_timeout(1200)  # 시트가 올라오고 숫자가 다 올라간 뒤
            check(not page.is_visible(".toast.show"), "결과 시트가 열리면 알림이 가려지지 않게 사라짐")
            page.screenshot(path=str(OUT / "08_연습결과공개.png"))
        page.click(".sheet button[data-action=close-sheet]")
        steps += 1
    check(steps >= 2, f"연습 모드에서 {steps}주를 넘김")
    page.wait_for_selector("text=1위만 산 사람")
    page.click("button[data-action=share-practice]")
    page.wait_for_selector(".sheet img.card-preview")
    page.wait_for_function("document.querySelector('.card-preview').complete")
    save_card(page, "13_결과카드_연습.png")
    page.keyboard.press("Escape")
    me_txt = page.inner_text(".bar-row:first-child .bar-val").replace("%", "").replace("+", "")
    title = page.inner_text(".intro h1")
    check(not (float(me_txt) < 0 and "이겼어요" in title), f"돈을 잃었으면 이겼다고만 말하지 않음 ({me_txt}%, '{title}')")
    page.screenshot(path=str(OUT / "09_연습성적.png"), full_page=True)
    no_overflow(page, "연습 성적")

    check(not errors, "콘솔 오류 없음" + ("" if not errors else f": {errors[:3]}"))
    ctx.close()

    # ---------- 일요일 휴장 ----------
    print("일요일 휴장")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(SUNDAY)
    page = ctx.new_page()
    page.goto(URL)
    page.fill("#nick", "일요일")
    page.click("button[type=submit]")
    page.wait_for_selector(".week-strip")
    check("휴장" in page.inner_text("body"), "일요일에는 휴장이라고 보임")
    page.click(".sec .list a.row[href^='#/cat/']")
    page.click("a.row[href^='#/stock/']")
    page.wait_for_selector("button[data-side=buy]")
    check(page.is_disabled("button[data-side=buy]"), "일요일에는 사기 버튼이 잠김")
    bg = page.eval_on_selector("button[data-side=buy]", "b => getComputedStyle(b).backgroundColor")
    check(bg == "rgb(201, 204, 211)", f"잠긴 사기 버튼은 회색으로 보임 ({bg})")
    note = page.eval_on_selector(".cta-note", "n => n.getBoundingClientRect().bottom")
    btn_top = page.eval_on_selector("button[data-side=buy]", "b => b.getBoundingClientRect().top")
    check(note <= btn_top, "휴장 안내가 버튼과 겹치지 않음")
    t_box = page.eval_on_selector("#toast", "t => t.getBoundingClientRect().bottom")
    bar_top = page.eval_on_selector(".cta-bar", "b => b.getBoundingClientRect().top")
    check(t_box <= bar_top, "알림이 아래 버튼을 가리지 않음")
    page.screenshot(path=str(OUT / "10_일요일.png"))
    ctx.close()

    # ---------- 데이터가 늦게 들어온 경우 ----------
    print("데이터 지연")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(LATE)
    page = ctx.new_page()
    page.goto(URL)
    page.fill("#nick", "지연")
    page.click("button[type=submit]")
    page.wait_for_selector(".week-strip")
    body = page.inner_text("body")
    check("아직 들어오지 않아" in body, "측정 결과가 늦으면 늦었다고 알려 줌")
    nm = LAST_WEEK + datetime.timedelta(days=8)
    check(f"{nm.month}월 {nm.day}일 월요일" not in body, "지난 날짜를 다음 결과 날짜로 말하지 않음")
    ctx.close()

    # ---------- PC 크기 ----------
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    page.goto(URL)
    page.fill("#nick", "PC")
    page.click("button[type=submit]")
    page.wait_for_selector(".week-strip")
    page.screenshot(path=str(OUT / "11_PC.png"))
    no_overflow(page, "PC 시장")
    ctx.close()
    browser.close()

print()
print("결과:", "모두 통과" if not problems else f"실패 {len(problems)}개")
print("스크린샷:", OUT)
sys.exit(1 if problems else 0)
