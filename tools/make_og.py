"""링크 미리보기 이미지(1200×630)를 만듭니다.

    python tools/make_og.py            # og.png (첫 화면용, tools/og.html을 찍음)
    python tools/make_og.py --pages    # _site/og/… 업종·종목·질문 페이지마다 한 장 (먼저 node tools/build_site.mjs)

페이지마다의 내용은 tools/build_site.mjs가 만든 _site/og-pages.json에서 읽습니다.
"""
import html
import json
import pathlib
import sys

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "_site"

# 색은 css/app.css와 같습니다. 상승 빨강, 하락 파랑(한국식).
PAGE_CSS = """
* { box-sizing: border-box; }
html, body { margin: 0; }
body { width: 1200px; height: 630px; padding: 60px 72px 52px; display: flex; flex-direction: column;
  background: #fff; color: #15171c; font-family: "Pretendard Variable", Pretendard, system-ui, sans-serif; letter-spacing: -0.02em; }
.top { display: flex; align-items: center; justify-content: space-between; font-size: 26px; font-weight: 700; }
.brand { display: flex; align-items: center; gap: 12px; }
.brand svg { width: 40px; height: 40px; }
.kind { color: #4e5461; font-weight: 600; }
.sample { margin-left: 12px; padding: 4px 12px; border-radius: 999px; background: #fff3dc; color: #8a5300; font-size: 20px; }
h1 { margin: 44px 0 0; font-size: 72px; line-height: 1.12; font-weight: 800; letter-spacing: -0.035em;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
h1.q { font-size: 56px; line-height: 1.2; }
.price { display: flex; align-items: baseline; gap: 20px; margin-top: 18px; font-size: 54px; font-weight: 800; font-variant-numeric: tabular-nums; }
.up { color: #e0323c; } .down { color: #2c64e3; } .flat { color: #8a909c; }
.chg { font-size: 36px; font-weight: 700; }
.sub { margin: 14px 0 0; font-size: 28px; color: #4e5461; }
.mid { flex: 1; display: flex; align-items: flex-end; }
.spark { width: 100%; height: 150px; }
.rows { width: 100%; margin: 0; padding: 0; list-style: none; display: grid; gap: 4px; }
.rows li { display: flex; justify-content: space-between; align-items: baseline; padding: 12px 0; border-top: 2px solid #e7e9ee; font-size: 32px; font-weight: 700; }
.rows li:first-child { border-top: 0; }
.rows .r { font-variant-numeric: tabular-nums; font-size: 30px; }
.rows .n { color: #8a909c; width: 44px; display: inline-block; }
.foot { display: flex; justify-content: space-between; margin-top: 18px; font-size: 20px; color: #8a909c; }
.who { margin: 16px 0 0; font-size: 30px; font-weight: 800; }
.opts { width: 100%; margin: 0; padding: 0; list-style: none; display: grid; gap: 8px; }
.opts li { position: relative; display: flex; justify-content: space-between; align-items: center; height: 50px; padding: 0 22px;
  border-radius: 14px; background: #f4f5f8; font-size: 27px; font-weight: 700; overflow: hidden; }
.opts li::before { content: ""; position: absolute; inset: 0 auto 0 0; width: var(--p); background: #e7e9ee; }
.opts li span { position: relative; }
.opts .r { font-variant-numeric: tabular-nums; }
h1.q.has-opts { margin-top: 30px; font-size: 50px; }
.bars { width: 100%; margin: 0; padding: 0; list-style: none; display: grid; gap: 12px; }
.bars li { display: grid; grid-template-columns: 290px 1fr 92px; align-items: center; gap: 22px; font-size: 28px; font-weight: 700; }
.bars .bb { height: 16px; border-radius: 8px; background: #eef0f4; overflow: hidden; }
.bars .bb i { display: block; height: 100%; border-radius: 8px; background: #087a67; }
.bars .r { text-align: right; font-variant-numeric: tabular-nums; }
"""
LOGO = ('<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#15171c"/>'
        '<path d="M7 21l6-6 4 4 8-9" fill="none" stroke="#e0323c" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>')
FONT = "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css"
e = html.escape


def chg(c):
    if c is None:
        return '<span class="chg flat">새로 상장</span>'
    cls = "up" if c > 0 else "down" if c < 0 else "flat"
    mark = "▲" if c > 0 else "▼" if c < 0 else ""
    return f'<span class="chg {cls}">{mark} {c * 100:+.1f}%</span>'


def spark(series, change):
    if not series or len(series) < 2:
        return ""
    lo, hi = min(series), max(series)
    span = (hi - lo) or 1
    w, h = 1056, 150
    pts = " ".join(f"{i * w / (len(series) - 1):.1f},{6 + (h - 12) * (1 - (v - lo) / span):.1f}" for i, v in enumerate(series))
    color = "#e0323c" if (change or 0) > 0 else "#2c64e3" if (change or 0) < 0 else "#8a909c"
    return (f'<svg class="spark" viewBox="0 0 {w} {h}" preserveAspectRatio="none" aria-hidden="true">'
            f'<polyline points="{pts}" fill="none" stroke="{color}" stroke-width="5" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>')


def render(item, sample):
    is_q = "질문" in item["kind"]
    if item.get("opts"):
        # 다음 주 AI의 답 맞히기: 그 AI의 첫 번째 답 보기와 게임 가격 (첫 화면·질문 페이지와 같은 시장)
        middle = f'<p class="who">{e(item.get("who", ""))}</p>'
        lis = "".join(f'<li style="--p:{max(1, round(o["px"] / 100))}%"><span>{e(o["name"])}</span><span class="r">{o["px"]:,}원</span></li>' for o in item["opts"])
        low = f'<ol class="opts">{lis}</ol>'
    elif item.get("bars"):
        # 막대 목록 (사이트의 막대와 같이 번호 없이 이름, 막대, 값): 길이는 가장 큰 값에 맞춤
        middle = f'<p class="sub">{e(item.get("sub", ""))}</p>' if item.get("sub") else ""
        mx = max((b["v"] for b in item["bars"]), default=1) or 1
        lis = "".join(f'<li><span>{e(b["name"])}</span><span class="bb"><i style="width:{b["v"] / mx * 100:.1f}%"></i></span><span class="r">{e(b["text"])}</span></li>' for b in item["bars"])
        low = f'<ol class="bars">{lis}</ol>'
    elif "price" in item:
        middle = f'<div class="price">{e(item["price"])}{chg(item.get("change"))}</div><p class="sub">{e(item.get("sub", ""))}</p>'
        low = spark(item.get("series"), item.get("change"))
    else:
        middle = f'<p class="sub">{e(item.get("sub", ""))}</p>' if item.get("sub") and not is_q else ""
        lis = []
        for i, r in enumerate(item.get("rows") or []):
            right = (f'<span class="r">{e(r["price"])} {chg(r.get("change"))}</span>' if "price" in r
                     else f'<span class="r flat">{e(r.get("note", ""))}</span>')
            lis.append(f'<li><span><span class="n">{i + 1}</span>{e(r["name"])}</span>{right}</li>')
        low = f'<ol class="rows">{"".join(lis)}</ol>' if lis else ""
    src = "예시 데이터 (실제 GenRank.com 순위 아님)" if sample else "데이터 출처: GenRank.com"
    return f"""<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="{FONT}"><style>{PAGE_CSS}</style></head>
<body>
  <div class="top"><span class="brand">{LOGO}AI 브랜드 증시</span><span class="kind">{e(item["kind"])}{'<span class="sample">예시</span>' if sample else ''}</span></div>
  <h1 class="{'q' if is_q else ''}{' has-opts' if item.get('opts') else ''}">{e(item["title"])}</h1>
  {middle}
  <div class="mid">{low}</div>
  <div class="foot"><span>{e(item.get("week", ""))}</span><span>{src}</span></div>
</body></html>"""


def launch(p):
    for channel in ("msedge", "chrome", None):
        try:
            return p.chromium.launch(channel=channel) if channel else p.chromium.launch()
        except Exception:  # 이 브라우저가 없으면 다음 것
            continue
    raise SystemExit("Edge나 Chrome을 찾지 못했어요.")


with sync_playwright() as p:
    browser = launch(p)
    page = browser.new_page(viewport={"width": 1200, "height": 630})
    if "--pages" in sys.argv:
        src = SITE / "og-pages.json"
        if not src.exists():
            raise SystemExit("먼저 node tools/build_site.mjs 를 실행해 주세요.")
        spec = json.loads(src.read_text(encoding="utf-8"))
        only = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")), None)  # 몇 장만 확인할 때: --only=og/q/
        items = [x for x in spec["items"] if not only or only in x["file"]]
        for item in items:
            page.set_content(render(item, spec.get("sample")), wait_until="load")
            page.evaluate("document.fonts.ready")
            out = SITE / item["file"]
            out.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out))
        print(f"_site/og/ 에 공유 그림 {len(items)}장을 만들었어요.")
    else:
        page.goto((ROOT / "tools" / "og.html").as_uri())
        page.evaluate("document.fonts.ready")
        page.wait_for_timeout(300)
        page.screenshot(path=str(ROOT / "og.png"))
        print("og.png를 만들었어요.")
    browser.close()
