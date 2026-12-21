"""홈 화면 아이콘(icons/*.png)을 그립니다. 로고는 js/views.js의 ICON.logo와 같습니다.

    python tools/make_icons.py

- icon-192.png, icon-512.png: 모서리가 둥근 로고 그대로 (안드로이드, 바탕화면)
- icon-maskable-512.png: 바탕을 가득 채우고 선을 가운데 안전 영역(지름 80%) 안에 둠 (안드로이드가 원·둥근 사각으로 잘라도 선이 남음)
- apple-touch-icon.png (180): 바탕을 가득 채움. 아이폰이 모서리를 알아서 둥글게 자릅니다.
"""
import pathlib

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"
INK = "#15171c"
RISE = "#e0323c"
LINE = '<path d="M7 21l6-6 4 4 8-9" fill="none" stroke="{c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>'.format(c=RISE)


def svg(size, full, scale=1.0):
    # 32×32 로고를 size 크기로. full이면 바탕을 가득 채우고, scale만큼 선을 줄여 가운데에 둡니다.
    bg = f'<rect width="32" height="32" fill="{INK}"/>' if full else f'<rect width="32" height="32" rx="8" fill="{INK}"/>'
    off = 16 * (1 - scale)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" width="{size}" height="{size}" viewBox="0 0 32 32">{bg}'
            f'<g transform="translate({off} {off}) scale({scale})">{LINE}</g></svg>')


ICONS = [
    ("icon-192.png", 192, False, 1.0),
    ("icon-512.png", 512, False, 1.0),
    ("icon-maskable-512.png", 512, True, 0.8),
    ("apple-touch-icon.png", 180, True, 0.86),
]


def launch(p):
    for ch in ("msedge", "chrome", None):
        try:
            return p.chromium.launch(channel=ch) if ch else p.chromium.launch()
        except Exception:
            continue
    raise SystemExit("Edge나 Chrome을 찾지 못했어요.")


OUT.mkdir(exist_ok=True)
with sync_playwright() as p:
    browser = launch(p)
    for name, size, full, scale in ICONS:
        page = browser.new_page(viewport={"width": size, "height": size})
        page.set_content(f'<html><body style="margin:0;background:transparent">{svg(size, full, scale)}</body></html>')
        page.locator("svg").screenshot(path=str(OUT / name), omit_background=True)
        page.close()
        print(f"icons/{name} ({size}px)")
    browser.close()
