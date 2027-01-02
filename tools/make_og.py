"""링크 미리보기 그림(1200×630)을 만듭니다. 페이지마다 한 장씩 _site/og/에 (먼저 node tools/build_site.mjs).

    python tools/make_og.py --pages                 # 첫 화면, 업종, 종목, 질문 페이지 모두
    python tools/make_og.py --pages --only=og/q/    # 몇 장만 확인할 때

내용은 tools/build_site.mjs가 만든 _site/og-pages.json에서 읽습니다. 그래서 데이터가 바뀌면 그림도 같이 바뀝니다.
글이 겹치거나 칸을 넘친 그림이 있으면 이름을 알려 줍니다 (그림 한 장 때문에 매주 갱신이 멈추지 않게 실패로 끝내지는 않음).
"""
import html
import json
import pathlib
import sys
from concurrent.futures import ThreadPoolExecutor

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "_site"

# 색은 css/app.css와 같습니다. 상승 빨강, 하락 파랑(한국식).
PAGE_CSS = """
* { box-sizing: border-box; }
html, body { margin: 0; }
body { width: 1200px; height: 630px; padding: 60px 72px 52px; display: flex; flex-direction: column;
  background: #fff; color: #15171c; font-family: "Pretendard Variable", Pretendard, system-ui, sans-serif; letter-spacing: -0.02em; word-break: keep-all; }
.top { display: flex; align-items: center; justify-content: space-between; font-size: 26px; font-weight: 700; }
.brand { display: flex; align-items: center; gap: 12px; }
.brand svg { width: 40px; height: 40px; }
.kind { color: #4e5461; font-weight: 600; }
.sample { margin-left: 12px; padding: 4px 12px; border-radius: 999px; background: #fff3dc; color: #8a5300; font-size: 20px; }
h1 { margin: 44px 0 0; font-size: 72px; line-height: 1.12; font-weight: 800; letter-spacing: -0.035em;
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
h1.q { font-size: 56px; line-height: 1.2; }
h1.long { margin-top: 26px; font-size: 50px; } /* 두 줄로 넘어가는 긴 종목 이름 */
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
.opts { width: 100%; margin: 0; padding: 12px; border-radius: 24px; background: #e2f4f0; list-style: none; display: grid; gap: 6px; }
.opts li { display: flex; justify-content: space-between; align-items: center; gap: 16px; height: 50px; padding: 0 6px 0 22px;
  border-radius: 15px; background: #fff; font-size: 26px; font-weight: 700; }
.opts .o { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.opts .b { flex: none; min-width: 200px; height: 38px; display: flex; align-items: center; justify-content: center;
  border-radius: 11px; background: #087a67; color: #fff; font-size: 23px; font-variant-numeric: tabular-nums; }
h1.has-opts { margin-top: 28px; font-size: 60px; }
h1.q.has-opts { margin-top: 22px; font-size: 46px; }
.home { flex: 1; display: grid; grid-template-columns: 1fr 560px; gap: 40px; align-items: center; }
.home h1 { display: block; margin: 0; font-size: 62px; line-height: 1.18; letter-spacing: -0.045em; }
.home .sub { margin: 22px 0 0; line-height: 1.45; }
.rule { margin: 10px 0 0; font-size: 28px; font-weight: 700; }
.me { width: fit-content; margin: 0 0 0 auto; padding: 12px 22px 14px; border-radius: 24px 24px 7px 24px; background: #a9dbcf; font-size: 25px; font-weight: 600; }
.card { margin-top: 14px; padding: 0 26px 8px; border-radius: 26px; background: #fff; }
.ask { display: flex; align-items: center; gap: 16px; margin: 0; padding: 18px 0 16px; font-size: 27px; line-height: 1.3; font-weight: 800; letter-spacing: -0.04em; }
.ask i { flex: none; display: grid; place-items: center; width: 54px; height: 54px; border-radius: 50%; background: #15171c; color: #fff; font-size: 20px; font-style: normal; letter-spacing: 0; }
.card .row { display: flex; justify-content: space-between; align-items: center; gap: 16px; height: 84px; border-top: 2px solid #e7e9ee; font-size: 26px; font-weight: 700; }
.card .row small { display: flex; align-items: center; gap: 12px; margin-top: 1px; color: #4e5461; font-size: 19px; font-weight: 400; font-variant-numeric: tabular-nums; }
.card .row i { width: 104px; height: 8px; border-radius: 4px; background: linear-gradient(#087a67, #087a67) 0 / var(--w) 100% no-repeat #e7e9ee; }
.card .row b { flex: none; min-width: 190px; height: 56px; display: flex; align-items: center; justify-content: center; border-radius: 14px; background: #087a67; color: #fff; font-size: 23px; font-variant-numeric: tabular-nums; }
.bars { width: 100%; margin: 0; padding: 0; list-style: none; display: grid; gap: 12px; }
.bars.many { gap: 8px; }
h1.tight { margin-top: 30px; }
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


def market(opts):
    # 사이트의 답 줄과 같은 모양: 답, 값이 적힌 사기 버튼
    return '<ol class="opts">' + "".join(f'<li><span class="o">{e(o["name"])}</span><span class="b">{o["px"]:,}원에 사기</span></li>' for o in opts) + "</ol>"


def render(item, sample):
    """그림 한 장의 본문 HTML"""
    src = "예시 데이터 (실제 GenRank.com 순위 아님)" if sample else "데이터 출처: GenRank.com"
    tag = '<span class="sample">예시</span>' if sample else ""
    if item["kind"] == "home":  # 첫 화면과 같은 모양: 민트 바탕, 왼쪽은 무엇인지, 오른쪽은 질문 말풍선과 답 상자
        rows = "".join(f'<div class="row"><span>{e(o["name"])}<small>{e(o["tag"])}<i style="--w:{o["px"] // 100}%"></i></small></span><b>{o["px"]:,}원에 사기</b></div>' for o in item.get("opts") or [])
        card = f'<div><p class="me">{e(item["q"])}</p><div class="card"><p class="ask"><i>AI</i>{e(item["ask"])}</p>{rows}</div></div>' if rows else ""
        return f"""<style>body {{ background: #e2f4f0; }} .foot {{ color: #4e5461; }}</style><div class="top"><span class="brand">{LOGO}AI 브랜드 증시</span>{tag}</div>
  <div class="home"><div><h1>{e(item["title"])}</h1><p class="sub">{e(item["sub"])}</p><p class="rule">{e(item["rule"])}</p></div>{card}</div>
  <div class="foot"><span>가상 돈으로 하는 무료 게임, 가입 없음</span><span>{src}</span></div>"""
    is_q = "질문" in item["kind"]
    wide = sum(1 if ord(c) > 0x2000 else .56 for c in item["title"])  # 한글을 1로 본 글 길이
    if item.get("opts"):
        # 다음 주 AI의 답 맞히기: 그 AI의 첫 번째 답 보기와 게임 가격 (첫 화면·질문 페이지와 같은 시장)
        middle = f'<p class="who">{e(item.get("who", ""))}</p>'
        low = market(item["opts"])
    elif item.get("bars"):
        # 막대 목록 (사이트의 막대와 같이 번호 없이 이름, 막대, 값): 길이는 가장 큰 값에 맞춤. max가 있으면 그 값이 칸 전체 (비율은 1 = 100%)
        middle = f'<p class="sub">{e(item.get("sub", ""))}</p>' if item.get("sub") else ""
        mx = item.get("max") or max((b["v"] for b in item["bars"]), default=1) or 1
        lis = "".join(f'<li><span>{e(b["name"])}</span><span class="bb"><i style="width:{b["v"] / mx * 100:.1f}%"></i></span><span class="r">{e(b["text"])}</span></li>' for b in item["bars"])
        low = f'<ol class="bars{" many" if len(item["bars"]) > 5 else ""}">{lis}</ol>'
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
    return f"""<div class="top"><span class="brand">{LOGO}AI 브랜드 증시</span><span class="kind">{e(item["kind"])}{tag}</span></div>
  <h1 class="{'q' if is_q else 'long' if 'price' in item and wide > 14 else ''}{' has-opts' if item.get('opts') else ''}{' tight' if len(item.get('bars') or []) > 5 or len(item.get('rows') or []) > 3 else ''}">{e(item["title"])}</h1>
  {middle}
  <div class="mid">{low}</div>
  <div class="foot"><span>{e(item.get("week", ""))}</span><span>{src}</span></div>"""


def launch(p):
    for channel in ("msedge", "chrome", None):
        try:
            return p.chromium.launch(channel=channel) if channel else p.chromium.launch()
        except Exception:  # 이 브라우저가 없으면 다음 것
            continue
    raise SystemExit("Edge나 Chrome을 찾지 못했어요.")


SHELL = f'<!doctype html><html lang="ko"><head><meta charset="utf-8"><link rel="stylesheet" href="{FONT}"><style>{PAGE_CSS}</style></head><body></body></html>'
# 본문을 바꾸고, 그 글자의 글꼴 조각이 올 때까지 기다린 뒤, 넘치거나 겹친 칸이 있는지 봄
DRAW = """async (h) => {
  document.body.innerHTML = h;
  document.body.offsetHeight;
  await document.fonts.ready;
  const box = (q) => { const x = document.querySelector(q); return x ? x.getBoundingClientRect() : null; };
  const low = box('.mid > *'), up = [...document.querySelectorAll('h1, .sub, .who, .price')].pop(), foot = box('.foot'), card = box('.card'), top = box('.top');
  const gap = low && up ? low.top - up.getBoundingClientRect().bottom : 99;
  return foot.bottom > 630 - 40 || gap < 8 || (card && (card.top < top.bottom + 8 || card.bottom > foot.top)) ? `아래 끝 ${Math.round(foot.bottom)}px, 글과 아래 칸 사이 ${Math.round(gap)}px` : '';
}"""


def draw(items, sample):
    """그림 여러 장을 브라우저 하나로. 넘치거나 겹친 그림의 이름을 돌려줌"""
    bad = []
    with sync_playwright() as p:
        browser = launch(p)
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        page.set_content(SHELL, wait_until="load")
        for item in items:
            why = page.evaluate(DRAW, render(item, sample))
            if why:
                bad.append(f'{item["file"]} ({why})')
            out = SITE / item["file"]
            out.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(out))
        browser.close()
    return bad


if __name__ == "__main__":
    src = SITE / "og-pages.json"
    if not src.exists():
        raise SystemExit("먼저 node tools/build_site.mjs 를 실행해 주세요.")
    spec = json.loads(src.read_text(encoding="utf-8"))
    only = next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--only=")), None)
    todo = [x for x in spec["items"] if not only or only in x["file"]]
    n = min(4, max(1, len(todo) // 20))  # 브라우저 4개까지 나눠 그림
    with ThreadPoolExecutor(n) as pool:
        bad = [b for part in pool.map(lambda k: draw(todo[k::n], spec.get("sample")), range(n)) for b in part]
    print(f"_site/og/ 에 공유 그림 {len(todo)}장을 만들었어요.")
    if bad:
        print("주의: 글이 넘치거나 겹친 그림 " + f"{len(bad)}장: " + ", ".join(bad[:10]))
