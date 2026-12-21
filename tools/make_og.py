"""링크 미리보기 이미지(og.png, 1200×630)를 만듭니다.

    python tools/make_og.py

tools/og.html을 브라우저로 열어 찍습니다. AI 수는 data/market.js에서 읽습니다.
"""
import pathlib

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent

with sync_playwright() as p:
    browser = None
    for channel in ("msedge", "chrome", None):
        try:
            browser = p.chromium.launch(channel=channel) if channel else p.chromium.launch()
            break
        except Exception:
            continue
    page = browser.new_page(viewport={"width": 1200, "height": 630})
    page.goto((ROOT / "tools" / "og.html").as_uri())
    page.evaluate("document.fonts.ready")
    page.wait_for_timeout(300)
    page.screenshot(path=str(ROOT / "og.png"))
    browser.close()
print("og.png를 만들었어요.")
