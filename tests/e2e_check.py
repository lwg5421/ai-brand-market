"""처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 보는 점검.

    python tests/e2e_check.py [스크린샷 폴더]

node tools/build_site.mjs 로 _site/ 를 만들고, 그 폴더를 이 컴퓨터 안에서만 여는 웹 서버로 띄워 확인합니다.

통과 조건 (docs/기준.md):
  정적 페이지: 페이지마다 내용이 HTML에 미리 들어 있고, 제목·설명·공유 그림·대표 주소가 따로 있음. robots.txt, sitemap.xml.
  처음 오면 시작 창(시세가 왜·어떻게 바뀌는지 → 닉네임)이 한 번 저절로 열림. 닫으면 다시 열리지 않음.
  가입 전 둘러보기: 첫 화면 → 업종 → 종목 → "가상 돈으로 ○○ 사기" → 닉네임 창 없이 그 자리에서 사기 창 → 사는 순간 시작됨.
  내 자산 → 공유, 질문 페이지, 옛 주소(#/cat/…) 이동.
  콘솔 오류 0개, 가로 넘침 없음, 일요일에는 사기 버튼이 잠김.
필요: pip install playwright (Edge 또는 Chrome이 설치돼 있으면 따로 내려받지 않습니다)
"""
import base64
import datetime
import functools
import html as html_lib
import http.server
import json
import os
import pathlib
import re
import subprocess
import sys
import threading
import urllib.parse
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / "_site"
subprocess.run(["node", str(ROOT / "tools" / "build_site.mjs")], check=True)


class BusyServer(http.server.ThreadingHTTPServer):
    request_queue_size = 128  # 기본 5개면 Windows에서 바쁠 때 CSS 같은 요청이 끊겨 화면이 틀어진 채 시험될 수 있음

class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


server = BusyServer(("127.0.0.1", 0), functools.partial(QuietHandler, directory=str(SITE)))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{server.server_address[1]}/"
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


def click_row(page, pattern):
    """주소가 pattern(정규식)에 맞는 첫 번째 목록 줄을 누름. 업종은 c/업종/, 종목은 c/업종/브랜드/"""
    href = page.eval_on_selector_all(
        "a.row", "(as, re) => (as.find((a) => new RegExp(re).test(a.getAttribute('href'))) || {}).getAttribute?.('href') || null", pattern)
    check(href is not None, f"누를 목록 줄이 있음 ({pattern})")
    page.click(f"a.row[href='{href}']")


CAT_RE, STOCK_RE = r"(^|/)c/[^/]+/(index\.html)?$", r"(^|/)c/[^/]+/[^/]+/(index\.html)?$"


def start_now(page, nick):
    """시작 창으로 시작. 창은 닉네임 장부터 열리고(닉네임은 미리 채워져 있음), 설명 장은 '먼저 보기'를 눌러야 나옵니다."""
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    if not page.locator(".tour-sheet").count():
        page.click("[data-action=start]")
    page.wait_for_selector(".tour-sheet")
    page.fill("#nick", nick)
    page.click("button[form=start-form]")
    page.wait_for_selector(".tour-sheet", state="detached")


def launch(p):
    engine = os.environ.get("E2E_ENGINE")  # 예: E2E_ENGINE=webkit (사파리와 같은 엔진)
    if engine:
        return getattr(p, engine).launch()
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

DATA = json.loads(re.search(r"window\.MARKET_DATA = (.*);\s*$", _src, re.S).group(1))
CAT = DATA["categories"][0]["key"]
Q = (DATA.get("questions") or [None])[0]


def raw(rel):
    with urllib.request.urlopen(URL + rel) as r:
        return r.read().decode("utf-8")


def head_of(html):
    get = lambda pat: (re.search(pat, html) or [None, None])[1]
    return {
        "title": get(r"<title>([^<]*)</title>"),
        "desc": get(r'<meta name="description" content="([^"]*)"'),
        "image": get(r'<meta property="og:image" content="([^"]*)"'),
        "canonical": get(r'<link rel="canonical" href="([^"]*)"'),
    }


print("정적 페이지 (자바스크립트 없이 받은 HTML)")
home_html, cat_html = raw(""), raw(f"c/{CAT}/")
stock_rel = re.search(r'href="\.\./\.\./(c/[^"/]+/[^"/]+/)"', cat_html).group(1)
stock_html = raw(stock_rel)
q_html = raw(f"q/{urllib.parse.quote(Q['slug'])}/") if Q else ""
heads = [head_of(h) for h in (home_html, cat_html, stock_html, q_html) if h]
check(len(heads) == 4 and all(all(h.values()) for h in heads), "첫 화면·업종·종목·질문 페이지마다 제목·설명·공유 그림·대표 주소가 있음")
check(len({h["title"] for h in heads}) == len(heads) and len({h["desc"] for h in heads}) == len(heads), "페이지마다 제목과 설명이 다름")
check(len({h["image"] for h in heads}) == len(heads) and len({h["canonical"] for h in heads}) == len(heads), "페이지마다 공유 그림 주소와 대표 주소가 다름")
# 첫 화면의 공유 그림은 첫 화면 맨 위와 같은 질문·AI·보기·값 (배포할 때 tools/make_og.py가 og-pages.json을 읽어 그림)
_ogh = next((x for x in json.loads((ROOT / "_site" / "og-pages.json").read_text(encoding="utf-8"))["items"] if x["file"] == "og/home.png"), {})
_hp = home_html[home_html.find('id="predict"'):]
_hp = _hp[:_hp.find("</section>")]
_text = lambda h: html_lib.unescape(re.sub(r"<[^>]+>", "", h)).strip()
_ASK = r'<h[23] class="pd-ask[^"]*"(?: id="predict-title")?><span class="pd-me">‘([^<]*)’라고 물으면</span> <span class="pd-then">(.*?)</span></h[23]>'  # 질문과 물음이 한 제목
_hq = re.search(_ASK, _hp, re.S)
_ogq, _hq = (_text(_hq.group(i)) if _hq else None for i in (1, 2))
_or = [re.search(r'</h2><p class="pd-why pd-say"><span>(.*?)</span>', _hp, re.S), re.search(r'</h1>\s*<p class="intro-say">(.*?)</p>', home_html, re.S)]  # 보기 위의 걸린 돈, 제목 아래의 가상 돈과 가입
_or = [_text(x.group(1)) for x in _or if x]
_ho = [(_text(a), _text(t), int(b.replace(",", ""))) for a, t, b in re.findall(r'<span class="pd-name">([^<]*)</span><small class="pd-pct">.*?</small><small class="pd-tag">(.*?)</small>.*?<span class="pd-px">([\d,]+)원</span>', _hp)]
check(heads[0]["image"].endswith("/og/home.png") and _ogh.get("q") == _ogq and _ogh.get("ask") == _hq and len(_or) == 2 and _ogh.get("rule") == _or and [(o["name"], o["tag"], o["px"]) for o in _ogh.get("opts") or []] == _ho and len(_ho) >= 2,
      f"첫 화면의 공유 그림(og/home.png)이 첫 화면 맨 위와 같은 질문·물음·규칙·보기·값 ({_ogh.get('q')} / {_ogh.get('ask')} {_ho})")
check(DATA["categories"][0]["name"] in cat_html and 'class="row' in cat_html, "업종 페이지 HTML에 업종 이름과 종목 목록이 들어 있음")
check('id="big-price"' in stock_html and "원</p>" in stock_html, "종목 페이지 HTML에 시세가 들어 있음")
check("<h1>" in home_html and 'data-action="start"' in home_html, "첫 화면 HTML에 소개와 시작 버튼이 들어 있음")
check('class="intro-when"' in home_html, "첫 화면 HTML에 누가 언제 여는지 한 줄이 들어 있음")
check(re.search(r'<a href="\./\?daily=1" data-action="pd-try">(?:(?!</a>).)*<span>오늘의 5문제</span></a>', home_html, re.S) is not None, "첫 화면 HTML의 메뉴에 '오늘의 5문제'(스크립트 없이도 열리는 주소)")
check("값은 이 AI의 최근 첫 번째 답으로" not in home_html.split('id="predict"')[1].split("</section>")[0],
      "첫 화면 예측 카드에는 값 설명 줄을 두지 않음(ⓘ에), 보기와 한 문장만")
check('id="report-title"' in home_html and home_html.count('class="rep"') >= 2, "첫 화면 HTML에 '이번 주 시황'(데이터에서 찾은 사실)이 들어 있음")
# 브랜드 주식: 증권 앱처럼 이름과 업종, 오른쪽에 지금 값과 등락. 값과 등락은 그 종목 화면의 것과 같고, 저마다 그 업종 1위
_bn = home_html[home_html.find('id="part-stock"'):]
_bn = _bn[:_bn.find("</section>")]
_rb = re.findall(r'<a class="row" href="\./([^"]+)">(?:(?!</a>).)*?<span class="row-name">([^<]+)</span><span class="row-sub">([^<]+)</span>(?:(?!</a>).)*?<span class="row-price num">([\d,]+원)</span><span class="row-chg"><span class="[a-z ]+">([^<]+)</span></span>', _bn, re.S)
def _lead_ok(href, px, chg):
    h = raw(href)
    big = re.search(r'id="big-price"[^>]*>([\d,]+원)<', h)
    c = re.search(r'class="stock-chg".*?\(([+-]?[\d.]+)%\)', h, re.S)
    return bool(big) and big.group(1) == px and (not c or abs(float(c.group(1)) - float(chg.rstrip('%'))) <= 0.051)
_top1 = {(s["name"], c["name"]) for c in DATA["categories"] for s in DATA["stocks"] if s["cat"] == c["key"] and s["ranks"][-1] == 1}
check(len(_rb) >= 3 and len(_rb) == _bn.count('<a class="row"') and all((html_lib.unescape(a[1]), html_lib.unescape(a[2])) in _top1 for a in _rb) and all(_lead_ok(a[0], a[3], a[4]) for a in _rb),
      f"첫 화면 HTML '브랜드 주식' {len(_rb)}줄마다 그 업종 1위이고 값·등락이 그 종목 화면과 같음 ({', '.join(f'{a[1]} {a[3]} {a[4]}' for a in _rb[:2])} …)")
def _sec_links(h, sec_id):
    i = h.find(f'id="{sec_id}"')
    if i < 0:
        return None
    return re.findall(r'href="(https://www\.genrank\.com/[^"]+)"', h[i:h.find("</section>", i)])
_ix = home_html.find('class="index-panel"')
check(_ix >= 0 and "/ko-kr/c/" in home_html[_ix:home_html.find("</section>", _ix)], "첫 화면 AI 지수 칸에 GenRank.com 업종 페이지 링크")
_jd_html = raw("c/people-sports/" + urllib.parse.quote("마이클-조던") + "/") if any(s["id"] == "people-sports:마이클-조던" for s in DATA["stocks"]) else stock_html
_dl, _pl = _sec_links(_jd_html, "div-title"), _sec_links(_jd_html, "sp-title")
check(_dl is not None and any("/e/" in u for u in _dl) and any("/q/" in u for u in _dl),
      f"종목 화면 'AI 첫 답 배당' 칸에 GenRank.com 브랜드 페이지와 첫 번째로 말한 질문 링크 ({len(_dl or [])}개)")
check(_pl is not None and len(_pl) >= 1 and all("/q/" in u for u in _pl), f"종목 화면 '다음 주 AI의 답 맞히기' 칸에 그 질문들의 GenRank.com 링크 ({len(_pl or [])}개)")
_pos = [home_html.find(k) for k in ('id="predict-title"', 'id="part-stock"', 'class="home-search-wrap"', 'id="spread"', 'id="ai-vix"', 'id="report-title"', 'id="how-title"')]
check(-1 not in _pos and _pos == sorted(_pos), "첫 화면 순서: 다음 주 AI의 답 → 브랜드 주식 → 검색 → AI끼리 따라가는 답 → AI 변덕 지수 → 시황(순위표에는 안 보이는 사실) → 이렇게 해요")
check(re.search(r'id="report-title">순위표에는 안 보이는 사실 \d가지</h2>', home_html) is not None, "시황 제목: '순위표에는 안 보이는 사실 N가지'")
check("다음 주 AI의 답을 고르고" in home_html and "월요일 아침: 맞히면 1만 원" in home_html, "'이렇게 해요'와 누가 언제 여는지가 예측 흐름(토요일 밤 고르기 → 월요일 아침 확인)")
check(home_html.count('class="rep-act"') >= 2, "시황의 사실마다 바로 할 일 버튼(그 종목 사기, 견줄 종목 보기)")
# 시황의 '업종 1위를 첫 번째로 꼽은 답' 수를 데이터에서 따로 세어 화면 숫자와 맞춰 봄
# (그 질문의 업종에 상장된 종목만, 공동 첫째 포함. 1위보다 첫 번째로 '더 많이' 꼽힌 브랜드가 있는 업종 수도)
_stocks = {s["id"]: s for s in DATA["stocks"]}
_last = len(DATA["weeks"]) - 1
_na = _hit = _miss = 0
for _c in DATA["categories"]:
    _qs = [q for q in DATA.get("questions", []) if q["cat"] == _c["key"]]
    if not _qs:
        continue
    _ld = next((s for s in DATA["stocks"] if s["cat"] == _c["key"] and s["ranks"][_last] == 1), None)
    _cnt = {}
    for _q in _qs:
        for _a in _q["answers"]:
            if not _a.get("brands"):
                continue
            _na += 1
            for _b in _a["brands"]:
                if _b.get("rank") == 1 and _b.get("id") in _stocks and _stocks[_b["id"]]["cat"] == _c["key"]:
                    _cnt[_b["id"]] = _cnt.get(_b["id"], 0) + 1
    _lf = _cnt.get(_ld["id"], 0) if _ld else 0
    _hit += _lf
    if _ld and _cnt and max(_cnt.values()) > _lf:
        _miss += 1
if _na:
    _txt = f"{_na:,}개 가운데, 그 업종 1위를 첫 번째로 꼽은 답은 {_hit:,}개({int(_hit / _na * 100 + 0.5)}%)"
    check(_txt in home_html, f"시황 숫자가 데이터와 같음: {_txt}")
    check(f"곳 중 {_miss}곳은 AI가 첫 번째로" in home_html, f"시황 숫자가 데이터와 같음: 1위보다 첫 번째로 더 많이 꼽힌 브랜드가 있는 업종 {_miss}곳")
# 다음 주 AI의 답 맞히기: 질문별 AI 첫 번째 답 기록(questions[].first)을 따로 읽어 화면과 맞춰 봄
_models = [m["id"] for m in DATA["models"]]
_names = {m["id"]: m["name"] for m in DATA["models"]}
def _keys(q, v):
    """그 주 첫 번째 답 → 열쇠 집합 (상위 10개 밖이면 {'x'}), 재지 않았으면 None"""
    if v is None:
        return None
    if v == -1:
        return {"x"}
    e = q["first"]["e"]
    return {e[i].get("id") or "n:" + e[i]["name"] for i in (v if isinstance(v, list) else [v])}
def _name(q, k):
    if k == "x":
        return "다른 답"
    return next((e["name"] for e in q["first"]["e"] if (e.get("id") or "n:" + e["name"]) == k), k)
_QF = [q for q in DATA.get("questions", []) if q.get("first")]
def _past_names(q, mi, n=6):
    """그 AI의 지난 n주 첫 번째 답 이름들(오래된 것부터, 재지 않은 주는 None). 마지막 주가 상위 10개 밖이면 답변 원문의 맨 앞 이름도 맞는 것으로 봄"""
    last = len(DATA["weeks"]) - 1
    row = (q["first"]["m"][mi] or []) + [None] * (last + 1)
    out = []
    for w in range(max(0, last + 1 - n), last + 1):
        v = row[w]
        out.append(None if v is None else [_name(q, "x")] if v == -1 else [_name(q, next(iter(_keys(q, i)))) for i in (v if isinstance(v, list) else [v])])
    return out
def _past_say(rows):
    """화면의 '지난 답' 문장을 기록에서 따로 만듦 (조사는 두 꼴 모두 맞는 정규식으로)"""
    e, was, to = re.escape, "(?:이었|였)", "(?:으로|로)"
    runs = []
    for r in rows:
        k = "·".join(r) if r else ""
        if runs and runs[-1][0] == k:
            runs[-1][1] += 1
        else:
            runs.append([k, 1])
    if runs and not runs[0][0]:
        runs.pop(0)
    if not runs:
        return r"아직 측정이 없어요\."
    (a, n), (b, m) = runs[0], runs[-1]
    if len(runs) == 1:
        return f"{n}주 내내 {e(a)}{was}어요\\." if n > 1 else f"이번 주 답은 {e(a)}{was}어요\\."
    if len(runs) == 2 and b:
        return f"{n}주 동안 {e(a)}{was}다가 " + (f"최근 {m}주는 {e(b)}{was}어요\\." if m > 1 else f"이번 주 {e(b)}{to} 바뀌었어요\\.")
    cnt = {}
    for r in rows:
        for x in r or []:
            cnt[x] = cnt.get(x, 0) + 1
    top = sorted(cnt.items(), key=lambda x: -x[1])[:3]
    return f"지난 {len(rows)}주에 " + ", ".join(f"{e(k)} {v}번" for k, v in top) + r"\." + (f" 이번 주는 {e(b)}{was}어요\\." if b else "")
def _past_ok(q, mi, text):
    rows = _past_names(q, mi)
    alts = [rows]
    if rows[-1] == ["다른 답"]:  # 마지막 주는 답변 원문에서 이름을 알 수 있음
        a = next((x for x in q.get("answers", []) if x["model"] == _models[mi]), None)
        if a and a.get("brands"):
            alts.append(rows[:-1] + [[a["brands"][0]["name"]]])
    return any(re.fullmatch(_past_say(x), text) for x in alts)
if _QF:
    _n = _ch = 0
    for _q in _QF:
        for _mi in range(len(_models)):
            _a, _b = _keys(_q, _q["first"]["m"][_mi][_last - 1]), _keys(_q, _q["first"]["m"][_mi][_last])
            if _a is None or _b is None:
                continue
            _n += 1
            _ch += 0 if _a & _b else 1
    _t1 = f"{_n:,}쌍 가운데 {_ch:,}쌍은 첫 번째로 말한 브랜드가 지난주와 달라요"
    check(_t1 in home_html and f"달라진 것이 {int(_ch / _n * 100 + 0.5)}%" in home_html, f"시황 숫자가 데이터와 같음: {_t1}")
    _pd_end = home_html.find("</section>", home_html.find('id="predict"'))
    _pd = home_html[home_html.find('id="predict"'):_pd_end]
    _px = [int(x.replace(",", "")) for x in re.findall(r'class="pd-px">([\d,]+)원', _pd)]
    check(len(_px) >= 3 and sum(_px) == 10000, f"첫 화면 'AI의 답 맞히기' 보기 {len(_px)}개, 값을 모두 더하면 1만 원 ({sum(_px):,}원)")
    _ht = re.search(_ASK, _pd, re.S)
    _hq = next((q for q in _QF if _ht and _text(_ht.group(1)) == q["text"]), None)
    _hm = next((i for i, m in enumerate(_models) if _ht and _text(_ht.group(2)) == f"다음 주 {_names[m]}의 첫 번째 답은?"), None)
    check(_hq is not None and _hm is not None, "첫 화면 'AI의 답 맞히기'에 질문과 AI 이름이 있음")
    # 소개 한 줄: 9주 동안 주마다 센 바뀐 비율 (10개 중 몇 개꼴)
    _sn = _sch = 0
    for _w in range(1, _last + 1):
        for _q in _QF:
            for _mi in range(len(_models)):
                _a, _b = _keys(_q, _q["first"]["m"][_mi][_w - 1]), _keys(_q, _q["first"]["m"][_mi][_w])
                if _a is None or _b is None:
                    continue
                _sn += 1
                _sch += 0 if _a & _b else 1
    # 시황 카드: 주마다 센 비율의 범위와 AI마다 따로 센 비율의 범위
    def _rng(ps):
        lo, hi = min(ps), max(ps)
        return f"{hi}%" if lo == hi else f"{lo}~{hi}%"
    _wk, _ai = [], {}
    for _w in range(1, _last + 1):
        _wn = _wc = 0
        for _q in _QF:
            for _mi in range(len(_models)):
                _a, _b = _keys(_q, _q["first"]["m"][_mi][_w - 1]), _keys(_q, _q["first"]["m"][_mi][_w])
                if _a is None or _b is None:
                    continue
                _wn += 1
                _wc += 0 if _a & _b else 1
                _t = _ai.setdefault(_mi, [0, 0])
                _t[0] += 1
                _t[1] += 0 if _a & _b else 1
        if _wn >= 30:
            _wk.append(int(_wc / _wn * 100 + 0.5))
    _ap = [int(c / n * 100 + 0.5) for n, c in _ai.values() if n >= 30]
    _tr = f"주마다 세어도 {_rng(_wk)}, AI {len(_ap)}곳을 따로 세어도 {_rng(_ap)}예요"
    check(_tr in home_html, f"시황 카드의 주별·AI별 범위가 데이터와 같음: {_tr}")
    # AI 변덕 지수: 주마다 첫 번째 답이 바뀐 (질문, AI) 쌍의 비율 × 100, 소수 한 자리(0.5는 올림), 쌍 30개부터 (js/predict.js vixSeries)
    def _v1(c, n):
        return int((c / n) * 1000 + 0.5) / 10
    def _vpairs(w, keep):
        n = c = 0
        for q in _QF:
            for mi in range(len(_models)):
                if not keep(q, mi):
                    continue
                a, b = _keys(q, q["first"]["m"][mi][w - 1]), _keys(q, q["first"]["m"][mi][w])
                if a is None or b is None:
                    continue
                n += 1
                c += 0 if a & b else 1
        return n, c
    _vs = []
    for _w in range(1, _last + 1):
        _n, _c = _vpairs(_w, lambda q, mi: True)
        if _n >= 30:
            _vs.append((_w, _v1(_c, _n), _n, _c))
    _vf = lambda v: f"{v:.1f}"
    _vnow, _vprev = _vs[-1], _vs[-2]
    # 규칙: 걸린 돈은 어느 화면에서나 물음 바로 아래, 보기 바로 위. 그 옆 한마디는 처음 온 사람의 첫 화면에서는 확률과 값의 관계, 다른 화면에서는 살 돈(첫 화면에서는 제목 바로 아래)
    _stake, _free, _pxsay = "맞히면 1만 원, 틀리면 0원.", "가입 없이 매주 가상 돈 5만 원을 드려요.", "확률이 높을수록 비싸요."
    _rule, _rule1 = f"{_stake} 매주 가상 돈 5만 원을 드려요.", f"{_stake} {_pxsay}"
    _phone = lambda h: re.sub(r'<div class="pd-past on-pc">.*?</div>', "", h, flags=re.S)  # 지난 답 한 줄은 자리가 남는 PC에만
    def _rule_of(h):
        h = _phone(h)
        m = re.search(r'</h[23]><p class="pd-why pd-say">(.*?)</p>\s*<div class="pd-card">\s*<div class="pd-opts"', h, re.S)
        return _text(m.group(1)) if m else ""
    _between = " ".join(_text(re.sub(r"</(?:p|h2)>", " ", _phone(home_html[home_html.find("</h1>"):home_html.find('<div class="pd-opts"')]))).split())
    check(_rule_of(_pd) == _rule1 and re.fullmatch(re.escape(_free) + r" ‘[^’]+’라고 물으면 다음 주 .+의 첫 번째 답은\? " + re.escape(_rule1), _between) is not None,
          f"첫 화면: 제목과 버튼 사이에 읽을 것은 가상 돈 한 줄, 물음, 걸린 돈과 값의 뜻 한 줄뿐 ({_between})")
    _vx = home_html[home_html.find('id="ai-vix"'):]
    _vx = _vx[:_vx.find("</section>")]
    check('id="ai-vix"' in home_html and home_html.find('id="ai-vix"') < home_html.find('id="report-title"') and f"{_vnow[2]:,}쌍 가운데 {_vnow[3]:,}쌍" in _vx
          and f'<strong class="num">{_vf(_vnow[1])}</strong>' in _vx and f"지난주 {_vf(_vprev[1])}에서" in _vx,
          f"예측 카드 아래 지수 칸: AI 변덕 지수 {_vf(_vnow[1])}(지난주 {_vf(_vprev[1])}에서), 다시 물은 {_vnow[2]:,}쌍 가운데 {_vnow[3]:,}쌍의 첫 번째 답이 바뀜")
    # AI끼리 따라가는 답: 지난주 이 AI가 첫 번째로 말하지 않은 상위 10개 브랜드마다 다른 AI 몇 곳이 먼저 말했는지(k)로 나눠,
    # 다음 주 이 AI가 그 브랜드를 첫 번째로 말한 비율을 데이터에서 따로 셉니다 (js/predict.js spread와 같은 셈)
    def _at(q, mi, w):
        _r = q["first"]["m"][mi] if mi < len(q["first"]["m"]) else None
        return _keys(q, _r[w]) if _r is not None and 0 <= w < len(_r) else None
    _sb = {}
    for _w in range(1, _last + 1):
        for _q in _QF:
            for _mi in range(len(_models)):
                _a, _b = _at(_q, _mi, _w - 1), _at(_q, _mi, _w)
                if _a is None or _b is None:
                    continue
                _cnt = {}
                for _j in range(len(_models)):
                    if _j != _mi:
                        for _k in (_at(_q, _j, _w - 1) or set()):
                            if _k != "x":
                                _cnt[_k] = _cnt.get(_k, 0) + 1
                for _e in _q["first"]["e"]:
                    _k = _e.get("id") or "n:" + _e["name"]
                    if _k in _a:
                        continue
                    _t = _sb.setdefault(min(len(_models) - 1, _cnt.get(_k, 0)), [0, 0])
                    _t[0] += 1
                    _t[1] += 1 if _k in _b else 0
    _sp = home_html[home_html.find('id="spread"'):]
    _sp = _sp[:_sp.find("</section>")]
    _sbins = [(k, n, w) for k, (n, w) in sorted(_sb.items()) if n >= 50]
    _spc = lambda n, w: int(w / n * 100 + 0.5)
    # 막대 6줄: 먼저 말한 다른 AI 수(많은 쪽부터), 막대 길이(옅은 칸 전체가 100%라 42%면 칸의 42%), 다음 주 따라 말한 비율
    _srow = lambda h: [(int(k), float(wd), int(p)) for k, wd, p in re.findall(r'<li(?: class="now")?><span class="sp-k"><span class="visually-hidden">지난주 먼저 말한 다른 AI </span>(\d+)곳</span><span class="sp-bar" aria-hidden="true"><i style="width:([\d.]+)%"></i></span><span class="sp-v num"><span class="visually-hidden">다음 주 따라 말한 비율 </span>(\d+)%</span></li>', h)]
    _scol = lambda h: [(k, p) for k, _, p in reversed(_srow(h))]
    _sgot = _scol(_sp)
    _swant = [(k, _spc(n, w)) for k, n, w in _sbins]
    _slen = all(wd == max(1, _spc(n, w)) for (_, wd, _), (_, n, w) in zip(_srow(_sp), reversed(_sbins)))
    # 위 한 줄은 비율이 정말 AI 수를 따라 오를 때만 '많을수록 잘 따라가요'
    _sups = all(a[2] / a[1] <= b[2] / b[1] for a, b in zip(_sbins, _sbins[1:]))
    _slead = "먼저 말한 AI가 많은 답일수록 남은 AI도 잘 따라가요." if _sups else f"다른 AI {_swant[-1][0]}곳이 먼저 말한 답은 다음 주 {_swant[-1][1]}%가 따라갔어요."
    _stot = sum(n for n, _ in _sb.values())
    check('id="spread"' in home_html and home_html.find('id="predict"') < home_html.find('id="spread"') < home_html.find('id="ai-vix"')
          and _sgot == _swant and _slen and f"(질문, AI, 브랜드) {_stot:,}건" in _sp and f'<p class="sp-lead">{_slead}</p>' in _sp,
          f"예측 카드 바로 아래 'AI끼리 따라가는 답': 막대 {len(_sgot)}줄의 비율과 길이, 위 한 줄이 데이터에서 따로 센 것과 같음 ({', '.join(f'{a}곳 {b}%' for a, b in _swant)}, {_stot:,}건)")
    _sbtn = re.findall(r'<button class="pd-opt sp-buy" type="button" data-action="pick" data-q="([^"]+)" data-m="(\d+)" data-k="([^"]+)"', _sp)
    _sok = True
    for _slug, _m, _k in _sbtn:
        _q = next((q for q in _QF if q["slug"] == _slug), None)
        _mi = int(_m)
        _k = html_lib.unescape(_k)
        _prev = _at(_q, _mi, _last) if _q else None
        _cnt = sum(1 for _j in range(len(_models)) if _j != _mi and _k in (_at(_q, _j, _last) or set())) if _q else 0
        _sok = _sok and _prev is not None and _k not in _prev and _cnt >= 3
        # 줄의 글과 버튼: 'AI 이름, 지난주 답에서 새 답으로?', [새 답 | 다른 AI N곳의 답 | N원에 사기], 읽어 주는 글에는 어느 AI의 답인지까지
        _row = re.search(r'<p class="sp-who"><strong>([^<]+)</strong>, ([^<]*)에서 ([^<]*?)(?:으로|로)\?</p>\s*<button class="pd-opt sp-buy" type="button" data-action="pick" data-q="' + re.escape(_slug) + f'" data-m="{_m}"'
                         + r'[^>]*><span class="visually-hidden">다음 주 ([^<]*)의 첫 번째 답 </span><span class="pd-nm"><span class="pd-name">([^<]*)</span><small class="pd-tag">다른 AI (\d+)곳의 답</small>', _sp)
        _rt = [html_lib.unescape(x) for x in _row.groups()] if _row else None
        _sok = _sok and bool(_rt) and _rt[0] == _rt[3] == _names[_models[_mi]] and all(_name(_q, x) in _rt[1] for x in _prev) and _rt[2] == _rt[4] == _name(_q, _k) and int(_rt[5]) == _cnt
    check(len(_sbtn) >= 1 and _sok, f"'이번 주 따라갈 답' {len(_sbtn)}개: 그 AI는 지난주 그 브랜드를 첫 번째로 말하지 않았고 다른 AI 3곳 이상은 말함 (줄에 적은 AI 수와 답이 데이터와 같음)")
    # 따라가는 답 페이지 /spread/: 따로 열리는 주소, 제목·설명·공유 그림이 이 사실이고, 막대와 따라갈 답이 데이터와 같음
    _spf = ROOT / "_site" / "spread" / "index.html"
    _sph = _spf.read_text(encoding="utf-8") if _spf.exists() else ""
    _sptitle = html_lib.unescape((re.search(r"<title>(.*?)</title>", _sph, re.S) or [None, ""])[1]) if _sph else ""
    _spgot = _scol(_sph)
    _spbtn = re.findall(r'<button class="pd-opt sp-buy" type="button" data-action="pick" data-q="([^"]+)" data-m="(\d+)" data-k="([^"]+)"', _sph)
    _spok = True
    for _slug, _m, _k in _spbtn:
        _q = next((q for q in _QF if q["slug"] == _slug), None)
        _mi, _k = int(_m), html_lib.unescape(_k)
        _prev = _at(_q, _mi, _last) if _q else None
        _cnt = sum(1 for _j in range(len(_models)) if _j != _mi and _k in (_at(_q, _j, _last) or set())) if _q else 0
        _spok = _spok and _prev is not None and _k not in _prev and _cnt >= 3
    check(_sph and _sptitle.startswith("AI는 다른 AI를 따라간다:") and f"다음 주 {_swant[-1][1]}%" in _sptitle and 'og:image" content="https://lwg5421.github.io/ai-brand-market/og/spread.png"' in _sph
          and _spgot == _swant and len(_spbtn) >= 3 and _spok and "spread/</loc>" in (ROOT / "_site" / "sitemap.xml").read_text(encoding="utf-8")
          and 'href="./spread/"' in home_html,
          f"따라가는 답 페이지 /spread/: 제목 「{_sptitle[:40]}…」, 막대가 데이터와 같고, 따라갈 답 {len(_spbtn)}개 모두 다른 AI 3곳 이상이 먼저 말한 답, sitemap·첫 화면 버튼에서 감")
    # 지난주 기록(그 전 답만으로 고른 따라갈 답 중 실제로 맞은 수)과 값 검사 줄이 첫 화면과 /spread/에 같은 숫자로
    _rec = re.findall(r'<p class="pd-note sp-record">지난주 기록: [^<]*?따라갈 답 ([\d,]+)개 가운데 ([\d,]+)개\((\d+)%\)', home_html + _sph)
    _cal = re.findall(r'<p class="pd-note sp-calib">값에도 이 비율이 들어 있어요\. [^<]*?평균 ([\d,]+)원이었고, 실제로 (\d+)%가 맞았어요', home_html + _sph)
    _rn = [int(x.replace(",", "")) for x in _rec[0]] if _rec else []
    check(len(_rec) == 2 and _rec[0] == _rec[1] and _rn[1] <= _rn[0] and round(_rn[1] * 100 / _rn[0]) == _rn[2] and len(_cal) == 1,
          f"따라가는 답 지난주 기록이 첫 화면·/spread/에 같은 숫자로, 값 검사 줄은 /spread/에 ({_rec[:1]}, {_cal[:1]})")
    # 지난주에 실제로 따라간 예: 그 전 주 이 AI의 첫 번째 답은 하나(예전 답), 다른 AI k곳은 새 답, 지난주에는 이 AI도 새 답
    _cm = re.findall(r'<div class="ask sp-case"><small>지난주에 실제로 따라간 답</small>‘([^<]*)’\s*<p><strong>([^<]*)</strong>(?:이|가) ([^<]*)에서 <strong>([^<]*)</strong>(?:으로|로) 바꿨어요\. 그 전 주에 다른 AI (\d+)곳이(?: 모두)? 먼저 말한 답이에요\. ([\d,]+)원에 샀다면 1만 원을 받았어요\.</p>', home_html + _sph)
    _cok = False
    if _cm:
        _ct, _cai, _cwas, _cto, _ck2, _cpx = [html_lib.unescape(x) for x in _cm[0]]
        _cq = next((q for q in _QF if q["text"] == _ct), None)
        _cj = next((j for j, m in enumerate(_models) if _names[m] == _cai), None)
        if _cq and _cj is not None:
            _key = lambda nm: next((e.get("id") or "n:" + e["name"] for e in _cq["first"]["e"] if e["name"] == nm), None)
            _oth = sum(1 for j in range(len(_models)) if j != _cj and _key(_cto) in (_at(_cq, j, _last - 1) or set()))
            _cok = _at(_cq, _cj, _last - 1) == {_key(_cwas)} and _at(_cq, _cj, _last) == {_key(_cto)} and _oth == int(_ck2) and 100 <= int(_cpx.replace(",", "")) <= 9900
    check(len(_cm) == 2 and _cm[0] == _cm[1] and _cok, f"지난주에 실제로 따라간 예가 데이터와 같고 첫 화면·/spread/에 같은 것 ({_cm[:1]})")
    # 견줄 기준: 같은 데이터에서 아무 브랜드나 골랐을 때 맞은 비율
    _any = _spc(_stot, sum(w for _, w in _sb.values()))
    check((home_html + _sph).count(f"아무 브랜드나 골랐다면 {_any}%예요.") == 2, f"지난주 기록 옆에 '아무 브랜드나 골랐다면 {_any}%예요'가 첫 화면·/spread/에, 데이터에서 따로 센 비율과 같음")
    # 답 상자의 보기 줄: 이름 아래에 이번 주(가장 최근 측정) 누가 그렇게 답했는지, 오른쪽에 값이 적힌 [N원에 사기]. 값은 100원 단위이고 모두 더하면 1만 원
    def _tags(h):
        """답 상자의 보기마다 (질문, AI, 답 열쇠, 이름 아래 글, 값)"""
        return [(s, int(m), html_lib.unescape(k), _text((re.search(r'<small class="pd-tag">(.*?)</small>', b) or [None, ""])[1]), int((re.search(r'class="pd-px">([\d,]+)원', b) or [None, "0"])[1].replace(",", "")))
                for s, m, k, b in re.findall(r'<button class="pd-opt" type="button" data-action="pick" data-q="([^"]+)" data-m="(\d+)" data-k="([^"]+)"[^>]*>(.*?)</button>', h, re.S)]
    def _who_say(q, mi, k, upto=_last):
        """이름 아래에 적혀야 하는 글: upto 주에 그 답을 첫 번째로 말한 AI를 기록에서 따로 셈. 아무도 말하지 않았으면 이 AI가 마지막으로 말한 주"""
        if k == "x":
            return "위에 없는 답 모두"
        said = lambda j, w: k in (_at(q, j, w) or set())
        me = _names[_models[mi]] if len(_names[_models[mi]]) <= 14 else "이 AI"
        me += {"Naver AI Tab": "이", "GPT-6 Luna": "가", "이 AI": "가"}[me]
        when = lambda w: {0: "이번 주", 1: "지난주"}.get(_last - w, f"{_last - w}주 전")
        n = sum(said(j, upto) for j in range(len(_models)) if j != mi)
        if said(mi, upto):
            return f"{when(upto)} 이 AI 포함 {n + 1}곳이 꼽음" if n > 1 else f"{when(upto)} {me} 꼽음"
        if n:
            return f"{when(upto)} 다른 AI {n}곳이 꼽음"
        w = max((w for w in range(upto) if said(mi, w)), default=None)
        return None if w is None else f"{when(w)} {me} 꼽음"
    def _tags_ok(h):
        rows = _tags(h)
        q = next((q for q in _QF if rows and q["slug"] == rows[0][0]), None)
        if [int(x) * 100 for x in re.findall(r'<small class="pd-pct"><span>맞을 </span>확률 (\d+)%</small>', h)] != [r[4] for r in rows]:  # 이름 옆 확률은 값의 100분의 1
            return False
        return q is not None and sum(r[2] == "x" for r in rows) == 1 and sum(r[4] for r in rows) == 10000 and all(px % 100 == 0 and say == _who_say(q, mi, k) for _, mi, k, say, px in rows)
    _hero = home_html[home_html.find('id="predict"'):]
    _hero = _hero[:_hero.find("</section>")]
    _hb = _tags(_hero)
    _hq = next((q for q in _QF if _hb and q["slug"] == _hb[0][0]), None)
    check(_hq is not None and _tags_ok(_hero), f"첫 화면 보기마다 이름 옆에 맞을 확률(값의 100분의 1), 이름 아래에 이번 주 누가 그렇게 답했는지가 데이터에서 따로 센 것과 같고, 값을 모두 더하면 1만 원 ({' / '.join(f'{r[3]} {r[4] // 100}% {r[4]:,}원' for r in _hb)})")
    if _hq:
        # 첫 질문은 사고파는 브랜드 업종(서비스·앱·제품)에서: 답이 상장 종목이라 바로 아래 브랜드 주식과 이어짐
        _sec = {c["key"]: c.get("sector") for c in DATA["categories"]}
        _ids = {s["id"] for s in DATA["stocks"]}
        check(_sec.get(_hq["cat"]) in ("services", "software", "products") and all(r[2] in _ids for r in _hb if r[2] != "x"),
              f"첫 질문 ‘{_hq['text']}’의 보기가 모두 상장된 브랜드")
        _ord2 = [_hero.find(x) for x in ('class="pd-box"', 'class="pd-main"', 'class="pd-ask', 'id="predict-title"', 'class="pd-me"', 'class="pd-then"', 'class="pd-card"', 'class="pd-opts"', 'data-slot="pd-mine"', 'class="pd-foot"', 'class="pd-links"', f'/q/{_hq["slug"]}/#predict">확률 근거 보기</a>', f'/ko-kr/q/{_hq["slug"]}"')]
        check(-1 not in _ord2 and _ord2 == sorted(_ord2) and "pd-lead" not in _hero and "more-rows" not in _hero, "첫 화면 예측 칸 순서: 민트 바탕에 질문과 물음(칸 제목) → 흰 판에 보기, 산 뒤의 영수증 → 판 아래에 확률 근거와 출처(GenRank.com)")
    _vai = []
    for _mi, _m in enumerate(_models):
        _n, _c = _vpairs(_last, lambda q, mi, _mi=_mi: mi == _mi)
        if _n >= 30:
            _vai.append((_names[_m], _v1(_c, _n)))
    # 막대 목록: 이름, 값, 0~100 막대(길이 = 값), 세로 줄 = AI 6곳을 모두 센 지수
    _g = lambda v: f"{v:g}"
    _vbars = lambda h: re.findall(r'<li><span class="vb-name">(.*?)</span><span class="vb-val"><b class="num">([^<]+)</b>.*?<i style="width:([\d.]+)%"></i></span></li>', h)
    # AI별 막대는 지수 페이지에만 (첫 화면 지수 칸에는 흐름과 선물만)
    vix_html = raw("vix/")
    _vxa = vix_html[vix_html.find('AI별</h2>'):]
    _vxa = _vxa[:_vxa.find('</section>')]
    _air = [(nm, val, wd) for nm, val, wd in _vbars(_vxa) if '<a ' not in nm]
    check(len(_vai) >= 2 and sorted((html_lib.unescape(nm), val) for nm, val, _ in _air) == sorted((nm, _vf(v)) for nm, v in _vai)
          and all(abs(float(wd) - float(val)) < 0.05 for _, val, wd in _air) and f'<ol class="vix-bars" style="--all:{_g(_vnow[1])}%">' in _vxa and "vix-bars" not in _vx,
          f"지수 페이지의 AI별 막대가 데이터와 같음 ({', '.join(f'{nm} {_vf(v)}' for nm, v in _vai[:3])} …, 막대 길이 = 값, 세로 줄 = {_vf(_vnow[1])})")
    _cname = {c["key"]: c["name"] for c in DATA["categories"]}
    _vcl = []
    for _ck in sorted({q["cat"] for q in _QF}):
        _n, _c = _vpairs(_last, lambda q, mi, _ck=_ck: q["cat"] == _ck)
        if _n >= 24:
            _vcl.append((_v1(_c, _n), _ck))
    _vcl.sort(key=lambda x: (-x[0], x[1]))
    _catr = lambda h: [(k, val) for k, val in re.findall(r'<span class="vb-name"><a href="(?:\./|\.\./)c/([^/"]+)/">[^<]+</a></span><span class="vb-val"><b class="num">([\d.]+)</b>', h)]
    check(f'<a class="more-row" href="./vix/">업종 {len(_vcl)}곳과 질문별로 보기</a>' in _vx,
          f"첫 화면 지수 칸의 '업종 {len(_vcl)}곳과 질문별로 보기'가 지수 페이지(/vix/)로 감")
    _vpast = [v for _, v, _, _ in _vs[:-1]]
    _vhg = sum(1 for v in _vpast if v > _vnow[1])
    _vsm = sum(1 for v in _vpast if v == _vnow[1])
    _vup = min(9900, max(100, int(10000 * ((_vhg + 0.5 * _vsm + 1) / (len(_vpast) + 2)) / 100 + 0.5) * 100))
    _vgo = lambda nm, px: f'{nm}</span><span class="pd-got"></span></span><span class="pd-go" data-cost="{px}"><span class="pd-px">{px:,}원</span><span class="pd-buy">에 사기</span>'
    check(_vgo("오른다", _vup) in _vx and _vgo("내린다", 10000 - _vup) in _vx,
          f"지수 선물 값: 지난 {len(_vpast)}주 가운데 지금보다 높았던 주 {_vhg}번 → 오른다 {_vup:,}원, 내린다 {10000 - _vup:,}원")
    # 지수 페이지(/vix/): 제목에 지금 지수, 업종 전부의 막대(값·링크), 질문마다 첫 번째 답을 바꾼 AI 수, 이름이 겹치는 답으로 바뀐 쌍
    _vtitle = f"AI 변덕 지수 {_vf(_vnow[1])}, 이번 주 AI가 첫 번째 답을 바꾼 정도 | AI 브랜드 증시"
    check(head_of(vix_html)["title"] == _vtitle and f"{_vnow[2]:,}쌍 가운데 {_vnow[3]:,}쌍" in vix_html, f"지수 페이지 제목과 숫자: {_vtitle}")
    _vxc = vix_html[vix_html.find(f'업종별 {len(_vcl)}곳</h2>'):]
    _vxc = _vxc[:_vxc.find('</section>')]
    check(f'업종별 {len(_vcl)}곳</h2>' in vix_html and _catr(_vxc) == [(k, _vf(v)) for v, k in _vcl],
          f"지수 페이지의 업종 {len(_vcl)}곳 막대가 데이터와 같고 순서대로 (첫째 {_cname[_vcl[0][1]]} {_vf(_vcl[0][0])}, 끝 {_cname[_vcl[-1][1]]} {_vf(_vcl[-1][0])})")
    _N = len(_models)
    _qch = []
    for q in _QF:
        _pr = [(_keys(q, q["first"]["m"][mi][_last - 1]), _keys(q, q["first"]["m"][mi][_last])) for mi in range(_N)]
        if all(a is not None and b is not None for a, b in _pr):
            _qch.append((q, sum(0 if a & b else 1 for a, b in _pr)))
    _hist = [sum(1 for _, c in _qch if c == k) for k in range(_N + 1)]
    _hrow = lambda k: f'{"%d곳 모두 바꿈" % k if k == _N else "한 곳도 안 바꿈" if k == 0 else "%d곳이 바꿈" % k}</span><span class="vb-val"><b class="num">{_hist[k]:,}개</b>'
    check(f"AI {_N}곳을 두 주 모두 잰 질문 {len(_qch):,}개 가운데 {_hist[0]:,}개는 한 곳도 첫 번째 답을 바꾸지 않았고, {_hist[_N]:,}개는 {_N}곳이 모두 바꿨어요." in vix_html
          and all(_hrow(k) in vix_html for k in range(_N + 1)),
          f"지수 페이지: 질문 {len(_qch)}개마다 첫 번째 답을 바꾼 AI 수가 데이터와 같음 (0곳 {_hist[0]}개 … {_N}곳 {_hist[_N]}개)")
    # 이름이 겹치는 답: 괄호를 뺀 이름이 서로를 포함하거나 같은 곳의 옛 이름(SOOP·아프리카TV). 마지막 주의 '다른 답'은 답 문장의 이름으로
    _bare = lambda x: re.sub(r"\s+", "", re.sub(r"\([^)]*\)", "", x)).lower()
    def _same(x, y):
        s, t = _bare(x), _bare(y)
        return bool(s) and bool(t) and (s in t or t in s or any(s in pr and t in pr for pr in [("soop", "아프리카tv")]))
    def _out_name(q, mi, w):
        if w != _last or q["first"]["m"][mi][w] != -1:
            return None
        a = next((x for x in q.get("answers") or [] if x.get("model") == _models[mi]), None)
        b = a and (a.get("brands") or [None])[0]
        if not b or b.get("rank") != 1:
            return None
        n = _bare(b["name"])
        if not n or any(_bare(e.get("name") or "") and (_bare(e.get("name") or "") in n or n in _bare(e.get("name") or "")) for e in q["first"]["e"]):
            return None
        return b["name"]
    def _names_at(q, mi, w):
        k = _keys(q, q["first"]["m"][mi][w])
        if k is None:
            return []
        on = _out_name(q, mi, w)
        return [on] if on else [_name(q, x) for x in k if x != "x"]
    def _shift(q, mi):
        a, b = _keys(q, q["first"]["m"][mi][_last - 1]), _keys(q, q["first"]["m"][mi][_last])
        if a is None or b is None or a & b:
            return None
        return next(((x, y) for x in _names_at(q, mi, _last - 1) for y in _names_at(q, mi, _last) if _same(x, y)), None)
    _sh = [s for q in _QF for mi in range(_N) for s in [_shift(q, mi)] if s]
    check(_sh and f"{_vnow[3]:,}쌍 가운데 {len(_sh):,}쌍은 이름이 겹치는 답으로 바뀌었어요" in vix_html,
          f"지수 페이지: 바뀐 {_vnow[3]:,}쌍 가운데 이름이 겹치는 답으로 바뀐 {len(_sh)}쌍을 적음 (예: {_sh[0][0] if _sh else '-'} → {_sh[0][1] if _sh else '-'})")
    # 예로 드는 질문: AI 6곳 중 5곳 이상이 바꾼 질문을 바꾼 수 순서로, 업종마다 하나씩 5개까지, 이름이 겹치는 답으로 바뀐 AI가 있으면 뺌
    _ord = sorted(_qch, key=lambda x: (-x[1], x[0]["slug"]))
    _ex = []
    for q, c in _ord:
        if len(_ex) < 5 and c >= _N - 1 and not any(_shift(q, mi) for mi in range(_N)) and all(x["cat"] != q["cat"] for x in _ex):
            _ex.append(q)
    _vqs = vix_html[vix_html.find('여러 AI가 한꺼번에 답을 바꾼 질문'):]
    _vqs = _vqs[:_vqs.find('</ul>')]
    check(_ex and re.findall(r'<a href="\.\./q/([^/"]+)/">', _vqs) == [x["slug"] for x in _ex],
          f"지수 페이지의 예로 든 질문 {len(_ex)}개: AI {_N - 1}곳 이상이 바꾸고 이름이 겹치는 답이 없는 질문을 업종마다 하나씩 ({', '.join(x['text'][:12] for x in _ex[:2])} …)")
    # 첫 화면 '다음 주 답이 갈리는 질문': 업종이 서로 다른 질문 몇 개, 누르면 그 질문 페이지의 AI 6곳 시장으로
    _more = home_html[home_html.find('id="pd-more-title"'):]
    _more = _more[:_more.find('</section>')]
    _ml = re.findall(r'class="row pd-more-row" href="\./q/([^/"]+)/#predict"', _more)
    _mq = [next((q for q in _QF if q["slug"] == s), None) for s in _ml]
    check(len(_ml) >= 2 and all(_mq) and len({q["cat"] for q in _mq}) == len(_mq) and _hq is not None and _hq["slug"] not in _ml,
          f"첫 화면 '다음 주 답이 갈리는 질문' {len(_ml)}개: 업종이 모두 다르고 첫 카드 질문과 겹치지 않음")
    check(all('id="predict"' in raw(f"q/{s}/") for s in _ml), "그 질문 페이지마다 다음 주 AI 시장(#predict)이 있음")
    _churn_k = int(_sch / _sn * 10 + 0.5)
    _gos = re.findall(r'<span class="pd-go" data-cost="(\d+)"><span class="pd-px">([\d,]+)원</span><span class="pd-buy">에 사기</span></span></button>', _pd)
    check(len(_gos) == len(_hb) >= 2 and all(a == b.replace(",", "") for a, b in _gos),
          f"첫 화면 보기 {len(_hb)}개마다 값이 적힌 버튼 [N원에 사기]")
    # 브랜드 주식은 예측 바로 다음, 무슨 돈으로 사고 언제 오르는지 한 줄과 시세 줄, 그 아래 연습·출처. 검색 칸은 그다음. 시작 버튼은 맨 아래 '이렇게 해요' 설명 끝에 하나
    _bs = [home_html.find(x) for x in (f'id="part-stock">브랜드 주식</h2><span class="week-date">{LAST_WEEK.month}월 {LAST_WEEK.day}일 기준, <span class="on-pc">차트는 최근 9주, 등락은 </span>지난주 대비</span>', '<p class="part-sub"><span>가상 돈 1,000만 원은 따로 드려요.</span> <span>AI가 많이 꼽으면 올라요.</span></p>', 'class="list quotes"', 'class="more-row" href="./#/practice"', 'class="home-search-wrap"', 'id="how-title"', 'class="btn block intro-cta"')]
    check(-1 not in _bs and _bs == sorted(_bs) and home_html.count("intro-cta") == 1, "첫 화면 브랜드 주식: 제목과 측정 날짜 → 무슨 돈으로 사고 언제 오르는지 → 시세 줄 → 연습 → 검색 칸, 시작 버튼은 '이렇게 해요' 설명 끝에 하나")
    check('<div data-slot="pd-mine" aria-live="polite"></div>' in _pd and "알림" not in _pd, "사기 전에는 보기 아래에 아직 없는 버튼을 설명하지 않음 (산 뒤 그 자리에 영수증이 나옴)")
    check('<h1>다음 주 AI의 답을 <span class="nb">미리 사는 증시</span></h1>' in home_html and "<title>AI 브랜드 증시: 다음 주 AI의 답을 미리 사는 증시" in home_html,
          "첫 화면 제목과 페이지 제목: '다음 주 AI의 답을 미리 사는 증시'")
    _ml_src = re.findall(r'href="https://www\.genrank\.com/ko-kr/q/([^"]+)"', _more)
    check(len(_ml) >= 2 and sorted(_ml_src) == sorted(_ml), f"'다음 주 답이 갈리는 질문' {len(_ml)}줄 모두 GenRank.com 질문 페이지 링크가 있음")
    _rep = home_html[home_html.find('id="report-title"'):home_html.find('id="pd-more-title"')]
    _cx = re.search(r'지난주와 달라진 것이 \d+%.*?<a href="\./q/([^/"]+)/">.*?<span>([^<]+)</span>', _rep, re.S)
    _cb = re.search(r'<a class="btn small buy" href="\./q/([^/"]+)/#predict">다음 주 ([^<]+)의 답 맞히기</a>', _rep)
    check(_cx is not None and _cb is not None and _hq is not None and _hm is not None
          and (_cx.group(1), html_lib.unescape(_cx.group(2))) != (_hq["slug"], _names[_models[_hm]])
          and _cb.group(1) == _cx.group(1),
          f"시황 '41% 바뀜'의 예는 첫 화면 카드와 다른 시장이고, 버튼은 그 질문의 시장으로 ({_cx.group(1) if _cx else '-'})")
    _hx = re.search(r'지난 6주 첫 번째 답</small><span>([^<]+)</span>', _rep)
    check(_hx is not None and "다른 답" not in _hx.group(1) and "(" not in _hx.group(1) and len(html_lib.unescape(_hx.group(1)).split(" → ")) == 6,
          f"그 예의 지난 6주 답은 이름이 분명한 답만 ({html_lib.unescape(_hx.group(1)) if _hx else '-'})")
    # 41% 사실의 다른 예 3개: 그 AI의 지난주와 그 전 주 첫 번째 답이 데이터와 같고 하나도 겹치지 않음, GenRank.com 질문 링크
    _ci = _rep.find("지난주에 바뀐 다른 예")
    _cm = re.findall(r'<li><a href="\./q/([^/"]+)/">[^<]*</a><span>([^<:]+): ([^<]+?) → ([^<]+)</span></li>', _rep[_ci:_ci + 4000]) if _ci >= 0 else []
    _cm_ok = len(_cm) == 3
    for _s, _who, _fr, _to in _cm:
        _q = next((q for q in _QF if q["slug"] == _s), None)
        _mi = next((i for i, m in enumerate(_models) if _names[m] == html_lib.unescape(_who)), None)
        _a = _keys(_q, _q["first"]["m"][_mi][_last - 1]) if _q is not None and _mi is not None else None
        _b = _keys(_q, _q["first"]["m"][_mi][_last]) if _q is not None and _mi is not None else None
        if not (_a and _b and not (_a & _b) and "x" not in (_a | _b)
                and set(html_lib.unescape(_fr).split("·")) == {_name(_q, k) for k in _a}
                and set(html_lib.unescape(_to).split("·")) == {_name(_q, k) for k in _b}
                and f"genrank.com/ko-kr/q/{_s}" in _rep):
            _cm_ok = False
            print("    다른 예 다름:", _s, _who, _fr, _to)
    check(_cm_ok, f"시황 '41% 바뀜'의 다른 예 3개는 지난주에 첫 번째 답이 실제로 바뀐 시장이고 GenRank.com 질문 링크가 있음 ({len(_cm)}개)")
    # 새로 생긴 질문(같은 AI를 잰 주가 3번이 안 됨)은 시장 대신 이유와 열리는 조건을 적음
    _young = [q for q in _QF if max(sum(1 for x in (r or []) if x is not None) for r in q["first"]["m"]) < 3]
    check(all("3번 재면 이 질문의 다음 주 시장이 열려요" in raw(f"q/{q['slug']}/") for q in _young),
          f"시장이 없는 새 질문 페이지({len(_young)}개)는 이유와 열리는 조건을 적음")
    # 종목 페이지: 그 업종 질문 페이지에서 보기로 걸린 브랜드는 종목 페이지에 '다음 주 AI의 답 맞히기'가 있고, 그 질문으로 이어짐
    _cq = [q for q in _QF if q.get("cat") == CAT]
    _opt = {}
    for q in _cq:
        for k in set(re.findall(r'class="pd-opt"[^>]*data-k="([^"]+)"', raw(f"q/{q['slug']}/"))):
            _opt.setdefault(html_lib.unescape(k), set()).add(q["slug"])
    _sp_ok, _sp_n = True, 0
    for s in (x for x in DATA["stocks"] if x["cat"] == CAT):
        _sl = str(s["slug"]) if s.get("slug") is not None else s["id"][s["id"].index(":") + 1:]
        _sh = raw(f"c/{urllib.parse.quote(CAT)}/{urllib.parse.quote(_sl)}/")
        _i = _sh.find('id="sp-title"')
        _linked = set(re.findall(r'q/([^/"]+)/#predict', _sh[_i:_sh.find("</section>", _i)])) if _i >= 0 else set()
        if (s["id"] in _opt) != (_i >= 0) or not _linked <= _opt.get(s["id"], set()):
            _sp_ok = False
            print("    종목 예측 칸 다름:", s["id"], sorted(_linked), sorted(_opt.get(s["id"], set())))
        _sp_n += _i >= 0
    check(_sp_ok and _sp_n > 0, f"종목 페이지: 그 브랜드가 보기에 있는 다음 주 시장으로 가는 칸 ({CAT} 업종 {_sp_n}개 종목, 살 수 없는 종목 포함)")
    _qh = raw(f"q/{_hq['slug']}/") if _hq is not None else ""
    check("여러 AI가 함께 꼽은 브랜드" not in _qh and "AI마다 한 답</h2>" in _qh, "질문 페이지: AI끼리 견주는 칸 없이 그 주 AI마다 한 답")
    _h1 = re.search(r'<h1 class="ask"><small>[^<]*</small>([^<]*)</h1>', _qh)
    check(_h1 is not None and _hq is not None and html_lib.unescape(_h1.group(1)) == _hq["text"], "질문 페이지의 제목(h1)이 그 질문 글")
    _cs = _cd = _cbad = _cpn = 0
    _cpbad = []
    for _c in DATA["categories"]:
        _cp1 = raw(f"c/{_c['key']}/")
        _p = re.search(_ASK + r'.*?class="more-row out" href="[^"]*/ko-kr/q/([^"/]+)"', _cp1, re.S)
        if not _p:
            continue
        # 업종 카드의 보기마다 이번 주 누가 그렇게 답했는지: 데이터에서 따로 센 것과 같음
        _cb1 = _cp1[_cp1.find('class="pd-box"'):_cp1.find('class="more-row out"')]
        _cpn += 1
        if not _tags_ok(_cb1):
            _cpbad.append((_c["key"], _tags(_cb1)[:2]))
        # 카드의 질문은 이 업종의 것이고, 출처 링크가 바로 그 질문으로 감
        _pq = next((q for q in _QF if q["slug"] == _p.group(3)), None)
        if _pq and _pq["cat"] == _c["key"] and _pq["text"].strip() == html_lib.unescape(_p.group(1)).strip():
            _cs += 1
        else:
            _cbad += 1
        if _rule_of(_cb1) != _rule:
            _cpbad.append((_c["key"], "규칙이 없음"))
    check(_cs >= 20 and _cbad == 0, f"업종 페이지의 예측 질문은 그 업종 질문이고 출처(GenRank.com) 링크도 그 질문으로 감 ({_cs}곳)")
    check(_cpn >= 20 and not _cpbad, f"업종 카드 {_cpn}곳에도 같은 규칙이 있고, 보기마다 이번 주 누가 그렇게 답했는지가 데이터와 같음 {_cpbad[:2] or ''}")
    # 답이 이어지는 정도: 3주 연속 같은 답 → 다음 주, 지난주에 바뀐 답 → 다음 주 (따로 셈)
    _s3 = _s3s = _chg = _back = _stay = 0
    for _q in _QF:
        for _mi in range(len(_models)):
            _row = _q["first"]["m"][_mi]
            for _w in range(2, _last + 1):
                _a, _b, _c = _keys(_q, _row[_w - 2]), _keys(_q, _row[_w - 1]), _keys(_q, _row[_w])
                if _a is None or _b is None or _c is None:
                    continue
                if not (_a & _b):
                    _chg += 1
                    if _c & _a:
                        _back += 1
                    elif _c & _b:
                        _stay += 1
                _z = _keys(_q, _row[_w - 3]) if _w >= 3 else None
                if _z is not None and "x" not in _z and _z & _a and _a & _b:
                    _s3 += 1
                    _s3s += 1 if _b & _c else 0
    _pc = lambda a, b: int(a / b * 100 + 0.5)
    _t3 = f"3주째 같은 첫 번째 답, 다음 주에도 그대로 {_pc(_s3s, _s3)}%"
    _tc = f"원래 답으로 {_pc(_back, _chg)}%, 바뀐 답 그대로 {_pc(_stay, _chg)}%, 또 다른 답 {_pc(_chg - _back - _stay, _chg)}%"
    check(_t3 in home_html and f"3주 연속 같은 답 {_s3:,}번" in home_html, f"시황 숫자가 데이터와 같음: {_t3} ({_s3s:,}/{_s3:,})")
    check(_tc in home_html and f"지난주에 바뀐 답 {_chg:,}번" in home_html, f"시황 숫자가 데이터와 같음: 바뀐 답 {_chg:,}번 → {_tc}")
    # 업종 페이지 예측 카드의 '값이 이렇게 나온 까닭': 그 AI의 흐름(막 바뀐 답 / 3주째 같은 답)에 맞춘 발견 한 줄. 숫자는 위에서 따로 센 값
    _tr_n, _tr_bad = 0, []
    for _ck in sorted({q["cat"] for q in _QF}):
        _tr_pm = re.search(r'<section class="sec predict[^"]*".*?</section>', raw(f"c/{_ck}/"), re.S)
        _tr_ph = _tr_pm.group(0) if _tr_pm else ''
        _tr_tm = re.search(r'class="pd-note pd-trend">([^<]*)</p>', _tr_ph)
        if not _tr_tm:
            continue
        _tr_n += 1
        _tr_tt = html_lib.unescape(_tr_tm.group(1))
        _tr_o = re.search(r'data-q="([^"]*)" data-m="(\d+)"', _tr_ph)
        _tr_q = next(q for q in _QF if q["slug"] == html_lib.unescape(_tr_o.group(1)))
        _tr_h = ["·".join(r) if r else "" for r in _past_names(_tr_q, int(_tr_o.group(2)))]
        _tr_w1 = (f"막 바뀐 첫 번째 답({_tr_h[-2]} → {_tr_h[-1]})이에요. GenRank.com 기록에서 이렇게 바뀐 답 {_chg:,}번은 다음 주에 원래 답({_tr_h[-2]}) {_pc(_back, _chg)}%, "
               f"그대로({_tr_h[-1]}) {_pc(_stay, _chg)}%, 또 다른 답 {_pc(_chg - _back - _stay, _chg)}%였어요.") if len(_tr_h) >= 2 else None
        _tr_w3 = f"3주째 같은 첫 번째 답({_tr_h[-1]})이에요. GenRank.com 기록에서 이렇게 3주째 같은 답 {_s3:,}번 가운데 {_pc(_s3s, _s3)}%가 다음 주에도 그대로였어요." if _tr_h else None
        if _tr_tt not in (_tr_w1, _tr_w3) or _tr_ph.find('pd-trend') < _tr_ph.find('class="pd-opts'):
            _tr_bad.append((_ck, _tr_tt))
    check(_tr_n >= 3 and not _tr_bad, f"업종 페이지 {_tr_n}곳의 '값이 이렇게 나온 까닭': 그 AI의 흐름에 맞춘 발견 한 줄이 데이터에서 센 값과 같음 {_tr_bad[:1] or ''}")
    # '지난 답' 문장: 질문 페이지의 AI 줄마다 기록에서 따로 만든 문장과 같음 (같은 답이 이어짐, 한 번 바뀜, 여러 번 오감)
    _ps_n, _ps_bad, _ps_kind = 0, [], [0, 0, 0]
    for _q in _QF:
        for _r in re.findall(r'<div class="pd-row">(.*?)</button></div>', raw(f"q/{_q['slug']}/"), re.S):
            _o, _s = re.search(r'data-m="(\d+)"', _r), re.search(r'<p class="pd-past-say">(.*?)</p>', _r, re.S)
            _got = html_lib.unescape(re.sub(r"<[^>]+>", "", _s.group(1)))
            _ps_n += 1
            _ps_kind[0 if "내내" in _got else 1 if "다가" in _got else 2] += 1
            if not _past_ok(_q, int(_o.group(1)), _got):
                _ps_bad.append((_q["slug"], _o.group(1), _got))
    # '다른 AI' 줄(첫 화면 '확률 근거 보기'가 여기로 옴): 아직 그 답을 말하지 않은 AI에, 이번 주 다른 AI 2곳 이상이 먼저 말한 답과 이럴 때 따라간 비율(위 막대와 같은 셈)
    _oa_n, _oa_bad = 0, []
    for _q in _QF:
        for _r in re.findall(r'<div class="pd-row">(.*?)</button></div>', raw(f"q/{_q['slug']}/"), re.S):
            _mi = int(re.search(r'data-m="(\d+)"', _r).group(1))
            _opts = {html_lib.unescape(k): html_lib.unescape(nm) for k, nm in re.findall(r'data-k="([^"]+)".*?<span class="pd-name">([^<]*)</span>', _r, re.S)}
            _mine = _at(_q, _mi, _last) or set()
            _cnt = {k: sum(1 for j in range(len(_models)) if j != _mi and k in (_at(_q, j, _last) or set())) for k in _opts if k != "x" and k not in _mine}
            _mx = max(_cnt.values(), default=0)
            _line = re.search(r'<p class="pd-k">다른 AI</p><p class="pd-past-say">이번 주 (\d+)곳이 <strong>([^<]*)</strong>부터 말했어요\. 이럴 때 다음 주 따라간 비율은 (\d+)%예요\.</p>', _r)
            _oa_n += _line is not None
            _want = _mx >= 2 and _mine and "x" not in _mine and _mx in dict(_swant)  # 이 AI의 지난 답이 상위 10개 밖이면 견줄 이름이 없어 줄을 넣지 않음
            if _want:  # 이 AI의 지난 답과 이름이 겹치는 같은 브랜드(예: '카카오뱅크'와 '카카오뱅크 앱')면 따라간다고 할 수 없어 넣지 않음
                _b0 = _bare(next(_opts[k] for k, v in _cnt.items() if v == _mx))
                _want = not any(_b0 in _n or _n in _b0 for _n in (_bare(_name(_q, k)) for k in _mine))
            if bool(_line) != bool(_want) or (_line and (int(_line.group(1)) != _mx or html_lib.unescape(_line.group(2)) not in {_opts[k] for k, v in _cnt.items() if v == _mx} or int(_line.group(3)) != dict(_swant)[_mx])):
                _oa_bad.append((_q["slug"], _mi, _line.groups() if _line else None, _mx))
    _hr = re.search(r'<div class="pd-row">(.*?)</button></div>', raw(f"q/{_hq['slug']}/"), re.S)
    check(_oa_n >= 100 and not _oa_bad and _hr is not None and f'data-m="{_hb[0][1]}"' in _hr.group(1) and '<p class="pd-k">지난 답</p>' in _hr.group(1) and '<p class="pd-k">다른 AI</p>' in _hr.group(1),
          f"질문 페이지의 '다른 AI' 줄 {_oa_n}개가 데이터와 같고, 첫 화면 '확률 근거 보기'로 오면 맨 위가 그 AI의 지난 답과 다른 AI의 답 {_oa_bad[:2] or ''}")
    check(_ps_n >= 1000 and not _ps_bad and min(_ps_kind) > 0, f"질문 페이지의 '지난 답' 문장 {_ps_n:,}개가 기록과 같음 (한결같음 {_ps_kind[0]}, 한 번 바뀜 {_ps_kind[1]}, 오감 {_ps_kind[2]}) {_ps_bad[:2] or ''}")
    _cal = (DATA.get("predictStats") or {}).get("calibration")
    if _cal:
        _b7, _b3 = _cal["bins"][7], _cal["bins"][3]
        _tcal = f"7,000원대 보기는 {_pc(_b7['win'], _b7['n'])}%, 3,000원대 보기는 {_pc(_b3['win'], _b3['n'])}%가 실제로 맞았어요"
        check(_tcal in _more, f"'다음 주 답이 갈리는 질문'에 값이 맞는지 검사한 결과(데이터에 센 값과 같음): {_tcal}")
    _cards = sum(1 for _c in DATA["categories"] if 'id="predict-title"' in raw(f"c/{_c['key']}/"))
    check(_cards >= len(DATA["categories"]) - 3, f"업종 페이지 HTML에 그 업종 질문의 '다음 주 AI의 답' 카드 ({_cards}/{len(DATA['categories'])}곳)")
    _qp = raw(f"q/{_QF[0]['slug']}/")
    _rows = _qp.count('class="pd-row"')
    check('id="predict"' in _qp and _rows >= 1 and 'data-action="pick"' in _qp, f"질문 페이지 HTML에 AI마다 다음 주 첫 번째 답 고르기가 있음 ({_rows}곳)")
    # 질문 페이지 AI 줄마다 버릇 한 줄: 모든 질문에서 첫 답을 바꾸는 비율(위 시황 카드의 AI별 셈 _ai와 같음)과 답 30쌍 이상인 AI끼리의 순서
    # (화면의 정수 %로 견주고 같으면 '공동'). 30쌍이 안 되는 AI는 줄이 없음
    _hab = {mi: t for mi, t in _ai.items() if t[0] >= 30}
    def _habit_want(mi):
        if mi not in _hab:
            return None
        n, c = _hab[mi]
        p, ps = _pc(c, n), [_pc(c2, n2) for n2, c2 in _hab.values()]
        rank, low, tie = 1 + sum(1 for o in ps if o > p), not any(o < p for o in ps), ps.count(p) > 1
        where = "" if len(_hab) < 2 or (rank == 1 and low) else f" ({len(_hab)}곳 중 {'가장 자주' if rank == 1 else '가장 드물게' if low else ('공동 ' if tie else '') + f'{rank}번째로 자주'})"
        return f"이 AI는 모든 질문에서 매주 첫 답을 {p}% 바꿔요{where}"
    _hab_bad, _hab_lines, _hab_pages = [], {}, 0
    for _q in _QF:
        _hr = re.findall(r'<div class="pd-row">\s*<h3 class="answer-who">([^<]*)</h3>\s*(?:<p class="pd-habit">([^<]*)</p>)?', raw(f"q/{_q['slug']}/"))
        _hab_pages += 1 if _hr else 0
        for _who, _line in _hr:
            _mi = next((i for i, m in enumerate(_models) if _names[m] == html_lib.unescape(_who)), None)
            _got = html_lib.unescape(_line) if _line else None
            if _mi is None or _got != _habit_want(_mi):
                _hab_bad.append((_q["slug"], html_lib.unescape(_who), _got))
            elif _got:
                _hab_lines[_mi] = _got
    if _hab_bad:
        print("    버릇 한 줄 다름:", _hab_bad[:3])
    _hab_ex = sorted(_hab_lines.items(), key=lambda x: -_hab[x[0]][1] / _hab[x[0]][0])[:1]
    check(_hab_pages > 0 and not _hab_bad and len(_hab_lines) == len(_hab),
          f"질문 페이지 {_hab_pages}개의 AI 줄마다 버릇 한 줄이 데이터와 같음 (답 30쌍 이상인 AI {len(_hab)}곳"
          + "".join(f", 예: {_names[_models[i]]} ‘{t}’" for i, t in _hab_ex) + ")")
if DATA.get("source") == "genrank":
    _gl = re.findall(r'href="(https://www\.genrank\.com/[^"]+)"', home_html)
    check(any("/c/" in u for u in _gl) and any("/e/" in u for u in _gl) and any("/q/" in u for u in _gl),
          f"첫 화면 데이터 옆에 GenRank.com 업종·브랜드·질문 페이지 링크 ({len(_gl)}개)")
# AI 첫 답 배당: 이번 결과에서 AI가 첫 번째로 가장 많이 말한 종목의 페이지에, 그 횟수(함께 첫 번째는 나눠 셈)가 데이터와 같게
_DW = len(DATA["weeks"]) - 1


def _first_counts(w):
    # 그 주 AI가 종목을 첫 번째로 말한 횟수: 질문과 같은 업종 종목만, 함께 첫 번째면 나눠 셈 (js/engine.js countFirsts와 같은 셈)
    cnt, pairs = {}, {}
    cat_of = {s["id"]: s["cat"] for s in DATA["stocks"]}
    for q in DATA.get("questions") or []:
        f = q.get("first")
        if not f:
            continue
        for row in f["m"]:
            v = row[w] if row and w < len(row) else None
            if v is None:
                continue
            pairs[q["cat"]] = pairs.get(q["cat"], 0) + 1
            if v == -1:
                continue
            arr = v if isinstance(v, list) else [v]
            for i in arr:
                e = f["e"][i] if i < len(f["e"]) else None
                if e and e.get("id") and cat_of.get(e["id"]) == q["cat"]:
                    cnt[e["id"]] = cnt.get(e["id"], 0) + 1 / len(arr)
    return cnt, pairs


_fc, _fp = _first_counts(_DW)
_ledger = (DATA.get("divCounts") or {}).get(DATA["weeks"][_DW])
if DATA.get("source") == "genrank":
    check(_ledger is not None and all(abs(_ledger.get(k, 0) - v) < 1e-6 for k, v in _fc.items()) and all(k in _fc for k in _ledger),
          f"배당 장부(data.divCounts)의 {DATA['weeks'][_DW]} 주 첫 답 횟수가 질문 기록과 같음 (종목 {len(_fc)}개)")
if _fc:
    _sid = max(_fc, key=_fc.get)
    _ds = next(s for s in DATA["stocks"] if s["id"] == _sid)
    _dh = raw(f"c/{urllib.parse.quote(_ds['cat'])}/{urllib.parse.quote(str(_ds.get('slug') or _sid.split(':', 1)[1]))}/")
    _n = _fc[_sid]
    _nt = f"{int(_n)}번" if abs(_n - round(_n)) < 1e-9 else f"{round(_n, 1)}번"
    check('id="div-title"' in _dh and f">{_nt}<small>({_fp[_ds['cat']]}번 중)</small>" in _dh,
          f"종목 페이지 'AI 첫 답 배당': {_ds['name']}의 이번 결과 첫 답 {_nt}({_fp[_ds['cat']]}번 중)이 데이터와 같음")
    # 모든 종목 페이지의 값 아래 두 문장: 이번 주 업종 순위가 데이터와 같음 (이번 주 측정이 없는 업종은 값이 오르는 까닭만)
    _why = {"순위": 0, "순위권 밖": 0, "측정 없음": 0}
    _bad = []
    for _s in DATA["stocks"]:
        _g = (ROOT / "_site" / "c" / _s["cat"] / str(_s.get("slug") or _s["id"].split(":", 1)[1]) / "index.html").read_text(encoding="utf-8")
        _got = re.search(r'<p class="stock-why">(.*?)</p>', _g, re.S)
        _got = html_lib.unescape(re.sub(r"<[^>]+>", "", _got.group(1))) if _got else None
        _r = _s["ranks"][_DW]
        _w, _kind = "AI가 더 많이 꼽으면 월요일에 값이 올라요.", "측정 없음"
        if (DATA["totals"].get(_s["cat"]) or [None] * (_DW + 1))[_DW]:
            _w, _kind = (f"이번 주 AI가 꼽은 {_cname[_s['cat']]} {_r}위예요. {_w}", "순위") if _r is not None else (f"이번 주 AI가 꼽은 {_cname[_s['cat']]} 순위에는 없어요. {_w}", "순위권 밖")
        _why[_kind] += 1
        if _got != _w:
            _bad.append((_s["name"], _got, _w))
    check(not _bad and _why["순위"] > 0, f"종목 페이지 {len(DATA['stocks'])}개의 값 아래 문장(이번 주 업종 순위, 무엇이 되면 오르는지)이 데이터와 같음 ({_why}) {_bad[:2]}")
    check('<span class="badge virtual">가상 주식</span>' in _dh, "종목 이름 아래에 '가상 주식' 표시")
    check("1주당 배당" in _dh and "1번마다 그 전 주 1주 값의 0.03%" in _dh, "배당 규칙(첫 답 1번마다 그 전 주 1주 값의 0.03%)을 그 자리에서 알려 줌")
    check("다음 배당은 다음 주 AI의 첫 답으로 정해져요" in _dh, "배당 칸이 다음 주 AI의 답 맞히기(다음 배당을 정하는 첫 답의 시장)로 이어짐")
    # 시황 '1위가 첫 번째 답은 아니다'에 붙은 배당 한 줄: 이름과 첫 답 횟수가 데이터와 같고, 첫 답이 0번인 1위는 0원
    _dm = re.search(r"AI 첫 답 배당도 (.+?) 1주 ([\d,]+)원\(([\d.]+)번\), (.+?) ([\d,]+)원이었어요", home_html)
    if _dm:
        _byname = {s["name"]: s for s in DATA["stocks"]}
        _t, _l = _byname.get(html_lib.unescape(_dm.group(1))), _byname.get(html_lib.unescape(_dm.group(4)))
        _tn = _fc.get(_t["id"], 0) if _t else -1
        check(_t is not None and abs(float(_dm.group(3)) - round(_tn, 1)) < 1e-9 and _l is not None
              and (_fc.get(_l["id"], 0) > 0 or _dm.group(5) == "0"),
              f"시황 사실의 배당 한 줄이 데이터와 같음: {html_lib.unescape(_dm.group(1))} 첫 답 {_dm.group(3)}번, {html_lib.unescape(_dm.group(4))} {_dm.group(5)}원")
    else:
        check("1위 " not in home_html or "AI 첫 번째 답은" not in home_html, "시황 사실(1위가 첫 번째 답은 아니다)에 배당 한 줄이 있음")

robots, sitemap = raw("robots.txt"), raw("sitemap.xml")
n_pages = len(list(SITE.rglob("index.html")))
check(sitemap.count("<loc>") == n_pages, f"sitemap.xml에 페이지 {n_pages}개가 모두 있음")
if DATA.get("source") == "genrank":
    check("Disallow: /" not in robots and "noindex" not in stock_html, "실제 데이터면 검색엔진을 막지 않음")
else:
    check("noindex" in stock_html and "Disallow: /" in robots, "예시 데이터면 검색엔진에 올리지 않음(실제 순위로 오해하지 않게)")
    check("실제 GenRank.com 순위가 아니에요" in stock_html and "출처: GenRank.com</p>" not in stock_html, "예시 데이터를 GenRank.com 결과라고 하지 않음")
if Q:
    q_html = raw(f"q/{Q['slug']}/")
    check(Q["text"] in q_html and q_html.count('class="answer"') == len(Q["answers"]), "질문 페이지 HTML에 질문과 AI마다 꼽은 순서가 들어 있음")


def first_visit(browser):
    # ---------- 휴대폰 크기, 처음 온 사람 ----------
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    errors = []
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.on("pageerror", lambda e: errors.append(str(e)))

    print("첫 화면 (가입 전): 설명 창 없이 바로 질문과 답, 그 아래 브랜드 주식")
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.wait_for_timeout(300)
    check(page.locator(".tour-sheet").count() == 0, "처음 와도 설명 창이 저절로 열리지 않음")
    _bb = page.locator(".predict .pd-opt").last.bounding_box()
    check(_bb is not None and _bb["y"] + _bb["height"] <= 844 - 64, "휴대폰 첫 화면(스크롤 없이, 아래 탭 위)에 다음 주 AI의 답 보기가 모두 보임")
    _pbox = page.evaluate("""() => { const b = document.querySelector('.predict .pd-box'); const t = (e) => e.innerText.replace(/\\s+/g, ' ').trim();
      const last = [...b.querySelectorAll('.pd-opt')].pop(); return [...b.querySelectorAll('p')].filter((e) => e.getBoundingClientRect().height > 0).map((e) => [t(e), !!(last.compareDocumentPosition(e) & 4)]); }""")
    check(_pbox == [[_rule1, False]], f"첫 화면 답 칸에서 물음과 보기 말고 읽을 설명은 보기 위의 한 줄(걸린 돈, 값의 뜻)뿐: {_pbox}")
    _say = page.evaluate("""() => { const e = document.querySelector('.predict .pd-say'), r = e.getBoundingClientRect();
      return [Math.round(document.querySelector('.predict .pd-opt').getBoundingClientRect().top - r.bottom), Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight))]; }""")
    check(0 <= _say[0] <= 24 and _say[1] == 1, f"걸린 돈과 값의 뜻은 첫 보기 바로 위({_say[0]}px) {_say[1]}줄")
    _free_at = page.evaluate("""() => { const e = document.querySelector('.intro-say'), r = e.getBoundingClientRect();
      return [e.innerText.trim(), Math.round(r.top - document.querySelector('.intro h1').getBoundingClientRect().bottom), Math.round(r.height / parseFloat(getComputedStyle(e).lineHeight))]; }""")
    check(_free_at[0] == _free and 0 <= _free_at[1] <= 12 and _free_at[2] == 1, f"진짜 돈이 아니고 가입이 없다는 것은 페이지 제목 바로 아래 한 줄: {_free_at}")
    # 시작 전에도 아래 '내 자산' 탭이 열림 (예전에는 시장 화면에 그대로 머묾)
    page.click(".tabbar a[href$='#/me']")
    page.wait_for_selector("#me-start")
    check(page.locator(".tabbar a[aria-current='page']").inner_text().strip() == "내 자산"
          and "1,000만 원 받기" in page.inner_text("#me-start") and page.locator("#me-predict").count() == 1,
          "시작 전에 '내 자산'을 누르면 브랜드 주식 시작 안내와 고른 예측 칸이 보임")
    check("_churn_k" not in globals() or f"매주 10개 중 {_churn_k}개꼴로 바뀌어요" in page.inner_text("#me-predict"), "고른 예측이 없을 때의 한 줄: 첫 번째 답이 바뀐 비율이 데이터에서 따로 센 것과 같음")
    page.go_back()
    page.wait_for_selector(".predict .pd-opt")
    # 시세 설명 그림은 '이렇게 해요'의 버튼으로 원할 때만 엽니다
    page.click(".how-tour")
    page.wait_for_selector(".tour-sheet")
    check("AI 점유율" in page.inner_text(".tour-step:not([hidden])"), "그림으로 보기: 시세가 왜 바뀌는지부터 보여 줌")
    check("GenRank.com" in page.inner_text(".tour-step:not([hidden])"), "설명 그림의 예시에 출처(GenRank.com)가 보임")
    page.screenshot(path=str(OUT / "00_시작창_1.png"))
    page.click("[data-tour=next]")
    step2 = page.inner_text(".tour-step:not([hidden])")
    check("월요일" in step2 and "→" in step2, "다음 장: 월요일 측정 결과로 실제로 바뀐 예시")
    page.screenshot(path=str(OUT / "00_시작창_2.png"))
    check(page.locator(".tour-step").count() == 3, "실시간 값이 없는 사이트에서는 평일 움직임 장을 빼고 3장")
    page.keyboard.press("Escape")
    page.wait_for_selector(".tour-sheet", state="detached")
    check(page.locator("form[data-form=start]").count() == 0, "첫 화면에는 닉네임 칸을 따로 두지 않음 (시작 창에서 정함)")
    page.click(".intro-cta[data-action=start]")
    page.wait_for_selector(".tour-sheet")
    check(page.locator("#nick").is_visible() and page.input_value("#nick") != "", "[닉네임만 정하고 시작]: 설명 없이 닉네임 칸부터 열리고, 닉네임은 미리 채워져 있음")
    page.click("[data-tour=first]")
    check("AI 점유율" in page.inner_text(".tour-step:not([hidden])"), "'시세가 어떻게 움직이는지 먼저 보기'를 누르면 설명 첫 장으로")
    page.click("[data-tour=skip]")
    check(page.locator("#nick").is_visible() and not page.locator("[data-tour=first]").is_visible(), "설명을 본 뒤 닉네임 장으로 오면 '먼저 보기'는 감춤")
    page.fill("#nick", "")
    page.click("button[form=start-form]")
    check(page.inner_text("#start-err") == "닉네임을 넣어 주세요.", "닉네임이 비면 시작하지 않고 알려 줌")
    page.keyboard.press("Escape")
    page.wait_for_selector(".tour-sheet", state="detached")
    check("연습" not in page.inner_text(".tabbar"), "탭에 연습이 없음")
    page.screenshot(path=str(OUT / "01_첫화면.png"), full_page=True)
    no_overflow(page, "첫 화면")
    page.reload()
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.wait_for_timeout(300)
    check(page.locator(".tour-sheet").count() == 0, "다시 와도 설명 창이 저절로 열리지 않음")

    print("가입 전 둘러보기: 업종 → 종목")
    click_row(page, CAT_RE)
    page.wait_for_selector("text=상장 종목")
    check("/c/" in page.url, f"업종마다 따로 주소가 있음 ({page.url.replace(URL, '')})")
    page.screenshot(path=str(OUT / "03_업종.png"), full_page=True)
    same_line = page.evaluate("""() => [...document.querySelectorAll('.row.with-rank.with-spark')].every(r => {
        const m = r.querySelector('.row-main').getBoundingClientRect(), e = r.querySelector('.row-end').getBoundingClientRect();
        return e.top < m.bottom && e.left > m.right; })""")
    check(same_line, "업종 화면: 종목 줄의 값이 이름 오른쪽 같은 줄에 있음")
    dots = page.evaluate("""() => [...document.querySelectorAll('.row.with-spark')].filter(r => r.querySelector('.spark circle')).map(r => {
        const f = r.querySelector('.spark circle').getAttribute('fill'), t = r.querySelector('.row-end').textContent;
        if (r.querySelectorAll('.spark-line').length !== 1 || r.querySelector('.pic')) return false;
        return /\\+\\d/.test(t) ? f.includes('rise') : /[-\u2212]\\d/.test(t) ? f.includes('fall') : !f.includes('rise') && !f.includes('fall'); })""")
    check(dots and all(dots), f"업종 화면: 줄마다 그림 대신 작은 차트(한 색 선), 끝점 색은 옆의 '지난주보다'와 같은 뜻 ({sum(dots)}/{len(dots)})")
    no_overflow(page, "업종")
    click_row(page, STOCK_RE)
    page.wait_for_selector("#big-price")
    stock_url = page.url
    check(stock_url.count("/") >= URL.count("/") + 3, f"종목마다 따로 주소가 있음 ({stock_url.replace(URL, '')})")
    start = page.locator(".cta-bar a.btn")
    check(start.count() == 1 and "가상 돈으로" in start.inner_text() and "사 보기" in start.inner_text(), f"가입 전 종목 화면의 버튼은 가상 돈으로 산다는 것을 먼저 밝힘: {start.inner_text()}")
    start.click()
    page.wait_for_selector("#amt")
    check(page.url == stock_url and page.locator(".tour-sheet").count() == 0, "누르면 닉네임 창 없이 보던 종목 페이지에서 그 종목 사기 창이 바로 열림")
    first_sum, first_one = (int("".join(ch for ch in page.inner_text(sel) if ch.isdigit())) for sel in ("#sum", ".sheet-sub span"))
    check(1_000_000 - first_one < first_sum <= max(1_000_000, first_one) and page.is_enabled("#trade-go") and "가상 돈 1,000만 원" in page.inner_text(".sheet") and "가입은 없어요" in page.inner_text(".sheet"),
          f"처음 사는 사람에게는 100만 원어치쯤 넣어 두고, 가상 돈이라는 것과 가입이 없다는 것을 밝힘 ({first_sum:,}원)")
    check(page.locator(".sheet [data-kind]").count() == 0, "처음 살 때는 지정가·예약을 감춰 고를 것을 줄임")
    page.screenshot(path=str(OUT / "05a_첫사기.png"))
    page.keyboard.press("Escape")
    page.wait_for_selector("#amt", state="detached")
    check(page.evaluate("localStorage.getItem('ai-brand-market.v1')") is None and page.locator(".cta-bar a.btn.buy").count() == 1, "사지 않고 닫으면 아무것도 시작되지 않음")
    page.locator(".cta-bar a.btn").click()
    page.click("#trade-go")
    page.wait_for_selector("button[data-side=sell]")
    first_game = page.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1'))")
    check(first_game["nick"].startswith("개미") and first_game["live"]["tx"][0]["amount"] == first_sum and len(first_game["live"]["tx"]) == 1 and first_game["live"]["cash"] < 10_000_000 - first_sum,
          f"사기를 누르면 바로 시작되고 보인 금액 그대로 삼 ({first_game['nick']})")
    price_before = page.inner_text("#big-price")
    box = page.locator("[data-chart=stock]").bounding_box()
    if box:
        page.mouse.move(box["x"] + box["width"] * 0.2, box["y"] + box["height"] / 2)
        check(page.inner_text("#big-price") != "" and "주" in page.inner_text("#big-chg"), "차트에 손을 대면 그 주 시세가 보임")
        page.mouse.move(5, 5)
        check(page.inner_text("#big-price") == price_before, "차트에서 손을 떼면 원래 시세로 돌아옴")
    # 주간 차트: 주마다 값 하나를 이은 선, 끝 점 = 지금 값, 오른쪽 눈금으로 읽은 값 = 표의 값, 선 색 = '지난주보다' 색, 표에 지난주보다
    candle = page.evaluate(r"""() => {
      const svg = document.querySelector('svg.week[data-chart=stock]');
      if (!svg) return null;
      const line = svg.querySelector('.wk-line'), dot = svg.querySelector('.wk-now');
      const pts = line.getAttribute('d').slice(1).split('L').map(p => p.split(',').map(Number));
      return { pts, dot: [dot.getAttribute('cx'), dot.getAttribute('cy')].map(Number), stroke: line.getAttribute('stroke'), fill: dot.getAttribute('fill'),
        ticks: [...svg.querySelectorAll('.wk-date')].map(e => e.textContent), axis: [...svg.querySelectorAll('.wk-tick')].map(e => [Number(e.textContent.replace(/,/g, '')), Number(e.getAttribute('y')) - 4]), side: [...svg.querySelectorAll('.wk-nowpx')].map(e => e.textContent),
        chgClass: document.getElementById('big-chg').innerHTML, now: (document.querySelector('.what-if .wi-now') || {}).textContent || '',
        weeks: document.querySelectorAll('#tbl tbody tr').length, tbl: [...document.querySelectorAll('#tbl tbody tr')].map(r => r.cells[1].textContent),
        ifHead: (document.querySelector('.what-if h2') || {}).textContent || '', ifSay: (document.querySelector('.what-if .wi-say') || {}).textContent || '',
        head: [...document.querySelectorAll('#tbl thead th')].map(e => e.textContent) };
    }""")
    check(candle is not None, "종목 화면에 주간 차트가 나옴")
    if candle:
        check(len(candle["pts"]) == candle["weeks"] >= 2 and candle["pts"][-1] == candle["dot"], f"주마다 값 하나를 이은 선 ({len(candle['pts'])}주 = 표 {candle['weeks']}줄), 끝 점은 이번 주")
        _tk = [f"{d.month}/{d.day}" for d in (datetime.date.fromisoformat(DATA["weeks"][-candle["weeks"]]), LAST_WEEK)]
        check(len(candle["ticks"]) >= 2 and [candle["ticks"][0], candle["ticks"][-1]] == _tk, f"아래 날짜 {len(candle['ticks'])}개, 처음과 마지막 주에 모두 날짜 ({', '.join(candle['ticks'])})")
        _tv = [int(re.sub(r"\D", "", x)) for x in candle["tbl"]]
        (_a0, _y0), (_a1, _y1) = candle["axis"][0], candle["axis"][-1]  # 눈금 두 개로 만든 자: 선의 점마다 그 높이를 값으로 읽어 표와 견줌
        _rd = [_a0 + (y - _y0) / (_y1 - _y0) * (_a1 - _a0) for _, y in candle["pts"]]
        _tb = _tv if abs(_rd[-1] - _tv[-1]) < abs(_rd[-1] - _tv[0]) else _tv[::-1]
        check(len(candle["axis"]) >= 2 and len(_rd) == len(_tb) and all(abs(a - b) <= abs(_a1 - _a0) * 0.01 for a, b in zip(_rd, _tb)),
              f"오른쪽 값 눈금({', '.join(f'{v:,}' for v, _ in candle['axis'])})으로 읽은 {len(_rd)}주의 값이 표와 같음")
        _pn = int(re.sub(r"\D", "", price_before))
        check(candle["side"] == [f"{_pn:,}"], f"차트 오른쪽 끝의 색 칸에 지금 값 ({candle['side']})")
        want = "var(--rise)" if 'class="up' in candle["chgClass"] else "var(--fall)" if 'class="down' in candle["chgClass"] else "#5f6572"
        check(candle["stroke"] == want and candle["fill"] == want, f"선과 끝 점의 색이 '지난주보다'와 같은 뜻 ({candle['stroke']})")
        # 'N월 N일에 100만 원어치 샀다면': 차트와 같은 날부터, 값이 움직인 몫은 표의 처음·지금 값으로 따로 계산한 것과 같고, 100만 원에 문장 속 두 금액을 더하면 크게 적은 지금 값
        _won = lambda s: int(re.sub(r"[^\d-]", "", s.split("(")[0]))
        _tp = [_won(x) for x in candle["tbl"] if re.search(r"\d", x)]
        _old, _new = (_tp[-1], _tp[0]) if _tp and _tp[0] == _won(price_before) else (_tp[0], _tp[-1])
        _d0 = datetime.date.fromisoformat(DATA["weeks"][-candle["weeks"]])
        _im = re.fullmatch(r"값이 (올라|내려) ([\d,]+)원(?:을 잃고|을 벌었어요\.|을 잃었어요\.)?(?:, 배당으로 ([\d,]+)원을 벌었어요\. 배당은 AI가 첫 번째로 말할 때마다 받는 돈이에요\.)?", " ".join(candle["ifSay"].split()))
        _own = (_won(_im.group(2)) * (1 if _im.group(1) == "올라" else -1)) if _im else None
        _big = re.match(r"지금 ([\d,]+)원 ([+-][\d.]+)%", candle["now"].strip())
        _sum = 1_000_000 + (_own or 0) + (_won(_im.group(3)) if _im and _im.group(3) else 0)
        check(candle["ifHead"] == f"{_d0.month}월 {_d0.day}일에 100만 원어치 샀다면" and _own is not None and abs(_own - 1_000_000 * (_new / _old - 1)) <= 1
              and _big is not None and int(_big.group(1).replace(",", "")) == _sum and abs(float(_big.group(2)) - (_sum / 10_000 - 100)) <= 0.0501,
              f"'샀다면' 칸은 차트와 같은 날부터이고 표의 값으로 따로 계산한 것과 같음 ({candle['ifHead']}: {candle['now'].strip()}, {candle['ifSay'].strip()})")
        check(candle["head"] == ["주", "시세", "지난주보다"], "표로 보기에 주마다 지난주보다")
        _raw = page.locator(".chart-wrap a.more-row.out")
        check(_raw.count() == 1 and "www.genrank.com/ko-kr/" in (_raw.get_attribute("href") or "") and _raw.inner_text().strip() == f"출처: GenRank.com {LAST_WEEK.month}월 {LAST_WEEK.day}일 주 측정",
              "차트 바로 아래에 측정 주와 그 GenRank.com 페이지로 가는 줄")
    page.screenshot(path=str(OUT / "04_종목.png"), full_page=True)
    page.click("summary:has-text('시세는 이렇게 정해져요')")
    explain = page.locator("details:has(summary:has-text('시세는 이렇게 정해져요'))")
    check("업종 민감도" in explain.inner_text(), "시세 설명에 업종 민감도가 보임")
    explain.screenshot(path=str(OUT / "04b_시세설명.png"))
    no_overflow(page, "종목")

    print("사기")
    page.click("button[data-side=buy]")
    page.wait_for_selector("#amt")
    check(page.get_attribute("[data-unit=qty]", "aria-pressed") == "true" and page.inner_text(".amount").strip().endswith("주"), "사기 창은 수량(1주씩)으로 열림")
    for d in ("1", "1", "1", "-1"):
        page.click(f"[data-step='{d}']")
    check(page.input_value("#amt") == "2", "+ 세 번, − 한 번 → 2주")
    one = int("".join(ch for ch in page.inner_text(".sheet-sub span") if ch.isdigit()))
    check(int("".join(ch for ch in page.inner_text("#sum") if ch.isdigit())) == 2 * one, "주문 금액 = 2주 × 1주 값")
    page.click(".quick button[data-q='max']")
    top = int(page.input_value("#amt").replace(",", ""))
    check(top >= 1 and top * one <= 3_000_000, f"최대 버튼은 한도 안에서 살 수 있는 만큼 ({top}주)")
    page.click("[data-step='1']")
    check(page.input_value("#amt").replace(",", "") == str(top) and "최대" in page.inner_text("#trade-err"), "최대에서 +를 누르면 더 늘지 않고 알려 줌")
    page.fill("#amt", "2")
    page.dispatch_event("#amt", "input")
    page.screenshot(path=str(OUT / "05_사기시트.png"))
    page.click("[data-unit=won]")
    check(page.input_value("#amt") == "" and page.inner_text(".amount").strip().endswith("원") and page.locator("[data-step]").count() == 0, "금액으로 바꾸면 원 단위로 입력")
    page.click(".quick button[data-q='1000000']")
    page.click(".quick button[data-q='1000000']")
    check(page.input_value("#amt") == "2,000,000", "+100만 두 번 → 2,000,000")
    page.screenshot(path=str(OUT / "05b_사기시트_금액.png"))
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

    print("닉네임 바꾸기")
    page.goto(URL + "#/me")
    page.click("[data-action=rename]")
    page.fill("#nick", "  ")
    page.click("form[data-form=rename] button")
    check(page.inner_text("#rename-err") == "닉네임을 넣어 주세요.", "빈 닉네임은 받지 않음")
    page.fill("#nick", "순위탐험대")
    page.click("form[data-form=rename] button")
    page.wait_for_selector("form[data-form=rename]", state="detached")
    check("순위탐험대님의 자산" in page.inner_text(".asset-label"), "내 자산에서 닉네임을 바꾸면 바로 보임")

    print("시장")
    page.goto(URL)
    page.wait_for_selector(".week-strip")
    page.locator(".asset-label").scroll_into_view_if_needed()  # 화면 밖 칸은 나중에 그리므로 내린 뒤 읽음
    page.wait_for_function("document.querySelector('.asset-label').innerText.trim()")
    check("순위탐험대님의 자산" in page.inner_text(".asset-label") and page.inner_text(".asset-value").endswith("원"), "시장 화면에 내 자산이 보임")
    page.screenshot(path=str(OUT / "02_시장.png"), full_page=True)
    no_overflow(page, "시장")

    if Q:
        print("질문 페이지")
        page.goto(URL + f"q/{Q['slug']}/")
        page.wait_for_selector(".answer")
        check(page.locator(".answer").count() == len(Q["answers"]), "질문 페이지에 AI마다 꼽은 순서가 보임")
        page.screenshot(path=str(OUT / "14_질문.png"), full_page=True)
        no_overflow(page, "질문")
        _gap = page.evaluate("""() => { const first = (e) => { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let n = t.nextNode(); while (n && !n.textContent.trim()) n = t.nextNode(); const g = document.createRange(); g.selectNodeContents(n); return g.getClientRects()[0]; };
          return [...document.querySelectorAll('.pd-past .pd-k')].map((k) => Math.round(Math.abs(first(k).bottom - first(k.nextElementSibling).bottom))); }""")
        check(len(_gap) >= 2 and max(_gap) <= 3, f"질문 페이지 AI마다 '지난 답': 왼쪽 이름이 오른쪽 글의 첫 줄과 나란함 (차이 {_gap}px)")
        page.click(".answer-list a")
        page.wait_for_selector("#big-price")
        check("/c/" in page.url, "질문 페이지의 브랜드를 누르면 종목 페이지로 감")

    print("옛 주소")
    page.goto(URL + f"#/cat/{CAT}")
    page.wait_for_url(f"**/c/{CAT}/")
    check(page.url.endswith(f"/c/{CAT}/"), "옛 주소(#/cat/…)는 새 업종 주소로 옮겨 감")

    print("내 자산")
    page.goto(URL + "#/me")
    page.wait_for_selector("text=가진 종목")
    body = page.inner_text("body")
    check("샀어요" in body, "거래 내역에 산 기록")
    page.screenshot(path=str(OUT / "06_내자산.png"), full_page=True)
    no_overflow(page, "내 자산")
    # 이미 시작한 사람의 '사용법 다시 보기': 닉네임 장도, 닉네임을 정하라는 글씨도 없음
    page.click("button[data-action=tour]")
    page.wait_for_selector(".tour-sheet")
    rv = page.evaluate("""() => { const s = document.querySelector('.tour-sheet');
      return { nick: !!s.querySelector('#nick'), word: s.textContent.includes('닉네임'), skip: s.querySelector('[data-tour=skip]').textContent.trim() }; }""")
    check(not rv["nick"] and not rv["word"] and rv["skip"] == "닫기", f"사용법 다시 보기에는 닉네임 칸도, 닉네임을 정하라는 글씨도 없음 ({rv})")
    n_steps = page.locator(".tour-step").count()
    for _ in range(n_steps - 1):
        page.click("[data-tour=next]")
    check(page.inner_text("[data-tour=next]") == "다 봤어요", "다시 보기의 마지막 버튼은 '다 봤어요'")
    page.click("[data-tour=next]")
    page.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    check(page.locator("text=가진 종목").count() > 0, "'다 봤어요'를 누르면 창이 닫히고 내 자산 화면 그대로")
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

    check(not errors, "콘솔 오류 없음" + ("" if not errors else f": {errors[:3]}"))
    ctx.close()


def predictions(browser):
    # ---------- 다음 주 AI의 답 맞히기: 고르기·취소·저장, 오늘의 5문제(지난주 시장), 정산, 일요일 ----------
    if _QF:
        print("다음 주 AI의 답 맞히기")
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
        ctx.add_init_script(TUESDAY)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        opt = page.locator(".predict .pd-opt").first
        pick_name = opt.locator(".pd-name").inner_text()
        # 지금 보이는 보기 줄마다 [이름, 꼬리표, 산 표시, 버튼, 확률]의 글자 (감춘 것은 빈 글). 빈칸은 화면에서 떨어져 보이는 자리마다 다를 수 있어 빼고 견줌
        _rows = lambda: page.evaluate("""() => [...document.querySelectorAll('.predict .pd-opt')].filter((e) => e.getBoundingClientRect().height > 0)
          .map((e) => ['.pd-name', '.pd-tag', '.pd-got', '.pd-go', '.pd-pct'].map((s) => { const x = e.querySelector(s); return x && x.getBoundingClientRect().height > 0 ? x.innerText.replace(/\\s+/g, '') : ''; }))""")
        _r0 = _rows()
        check(len(_r0) == len(_hb) and all(a and b == re.sub(r"\s", "", h[3]) and not c and d == f"{h[4]:,}원에사기" and e == f"맞을확률{h[4] // 100}%" for (a, b, c, d, e), h in zip(_r0, _hb)), f"사기 전 보기 줄: 이름, 맞을 확률, 이번 주 누가 그렇게 답했는지, [N원에 사기] ({_r0[0]})")
        opt.click()
        page.wait_for_timeout(150)
        _mday = LAST_WEEK + datetime.timedelta(days=8)
        _bought = lambda r: [[r[0], "", r[3].replace("에사기", "에샀어요"), "다시고르기", ""]]
        check(opt.get_attribute("aria-pressed") == "true" and _rows() == _bought(_r0[0]), f"보기를 누르면 바로 사지고(가입 없이) 산 줄만 남아 'N원에 샀어요'와 [다시 고르기]: {_rows()}")
        _pm = [" ".join(x.split()) for x in page.locator(".predict .pd-slip > div").all_inner_texts()]
        check(_pm == ["맞으면 받는 가상 돈 10,000원", f"결과 나오는 날 {_mday.month}월 {_mday.day}일 월요일", f"이번 주 남은 가상 돈 {50_000 - _hb[0][4]:,}원"]
              and page.locator(".predict .pd-mine-list").count() == 0,
              f"산 줄 바로 아래 영수증 세 줄: 맞으면 받는 가상 돈, 결과 나오는 날, 5만 원에서 산 값을 뺀 남은 돈: {_pm}")
        # [다시 고르기]를 누르면 처음 모습으로, 다른 답을 사면 그 답 하나만 남음 (산 것이 둘이 되지 않음)
        opt.click()
        page.wait_for_timeout(150)
        _r1 = _rows()
        page.locator(".predict .pd-opt").nth(1).click()
        page.wait_for_timeout(150)
        check(_r1 == _r0 and _rows() == _bought(_r0[1]) and page.locator('.predict .pd-opt[aria-pressed="true"]').count() == 1, f"[다시 고르기]를 누르면 보기가 모두 돌아오고, 다른 답을 사면 그 답 하나만 남음: {_rows()}")
        page.locator(".predict .pd-opt").nth(1).click()
        page.wait_for_timeout(100)
        opt.click()
        page.wait_for_timeout(150)
        _mb = page.evaluate("""() => { const r = (s) => document.querySelector(s).getBoundingClientRect();
          return { gap: r('.predict .pd-mine').top - r('.predict .pd-opt[aria-pressed="true"]').bottom, end: r('.predict .pd-cal').bottom, tab: r('.tabbar').top, toast: !!document.querySelector('.toast.show'), btns: document.querySelectorAll('.predict .pd-cal .btn').length }; }""")
        check(0 <= _mb["gap"] <= 16 and _mb["end"] <= _mb["tab"] and _mb["btns"] == 2 and not _mb["toast"],
              f"산 줄 바로 아래에 영수증과 할 일 버튼 2개가 스크롤 없이 보이고, 화면을 가리는 알림은 없음 ({_mb})")
        with page.expect_download() as _dl:
            page.click('.predict [data-action="pd-cal"]')
        _ics = pathlib.Path(_dl.value.path()).read_bytes().decode("utf8")  # 줄 끝 CRLF를 그대로 보려고 bytes로
        _mon = (LAST_WEEK + datetime.timedelta(days=8)).isoformat()
        _start = (datetime.datetime.fromisoformat(_mon + "T08:00:00+09:00").astimezone(datetime.timezone.utc)).strftime("%Y%m%dT%H%M%SZ")
        check(_dl.value.suggested_filename == f"ai-brand-market-{_mon}.ics" and "BEGIN:VEVENT" in _ics and f"DTSTART:{_start}" in _ics and "\r\n" in _ics,
              f"'월요일 아침 알림 넣기'를 누르면 정산일 오전 8시 캘린더 파일을 받음 ({_dl.value.suggested_filename}, {_start})")
        page.evaluate("() => { window.__shared = null; Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => { window.__shared = d; return Promise.resolve(); } }); }")
        page.click('.predict [data-action="pd-share"]')
        page.wait_for_timeout(150)
        _sh = page.evaluate("() => window.__shared") or {}
        check(pick_name in (_sh.get("text") or "") and "GenRank.com" in (_sh.get("text") or "") and "/q/" in (_sh.get("url") or ""),
              f"'친구와 내기'는 고른 답과 그 질문 페이지 주소를 보냄 ({(_sh.get('url') or '').split('?')[0]})")
        _durl = _sh.get("url") or ""
        check("vs=" in _durl and "vw=" in _durl and "vk=" in _durl and "내기" in (_sh.get("text") or ""),
              f"'친구와 내기' 주소에는 내가 고른 답(AI, 주, 보기)이 담김 ({_durl.split('?')[-1][:70]})")
        # 친구 쪽: 링크를 열면 같은 보기에 '친구'와 보기 위 한 줄. 주소에서는 내기 값이 지워짐
        if "vs=" in _durl:
            fctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
            fctx.add_init_script(TUESDAY)
            fp = fctx.new_page()
            ferr = []
            fp.on("pageerror", lambda e: ferr.append(str(e)))
            fp.goto(_durl + "#predict")
            fp.wait_for_function("document.documentElement.dataset.ready === '1'")
            fp.wait_for_timeout(200)
            _ftag = fp.locator(".pd-opt:has(.pd-friend)")
            check("vs=" not in fp.url and _ftag.count() == 1 and pick_name in _ftag.locator(".pd-name").inner_text()
                  and fp.locator(".pd-vs").count() == 1 and pick_name in fp.inner_text(".pd-vs") and "다른 답을 골라" in fp.inner_text(".pd-vs"),
                  f"친구가 링크를 열면 같은 보기에 '친구'와 보기 위 한 줄이 보이고 주소에서는 내기 값이 지워짐 ({fp.url.split('/q/')[-1]})")
            check(fp.locator(".pd-vs .pd-vs-q").count() == 1
                  and not fp.evaluate("document.activeElement && document.activeElement.classList.contains('pd-opt')"),
                  "친구 화면: 친구 줄 위에 질문 글이 보이고, 보기에 초점이 가 있지 않음(골라 둔 것처럼 보이지 않게)")
            fp.screenshot(path=str(OUT / "17_친구와내기_받은화면.png"))
            _fother = _ftag.locator("xpath=ancestor::div[contains(@class,'pd-opts')][1]").locator(".pd-opt:not(:has(.pd-friend))").first
            _fname = _fother.locator(".pd-name").inner_text()
            _fother.click()
            fp.wait_for_timeout(150)
            _ft = fp.inner_text("#toast")
            check(f"친구는 ‘{pick_name}’" in _ft and "판가름" in _ft and "누가 맞혔는지" in fp.inner_text(".pd-vs"),
                  f"친구가 다른 답을 고르면 월요일에 판가름 난다고 알림: {_ft}")
            _fm = " ".join(fp.inner_text(".pd-mine").split())
            check(f"친구 ‘{pick_name}’" in _fm and _fname in _fm, f"받은 사람의 내 예측 목록에 내 답과 상대가 고른 답이 함께 보임 ({_fm[:80]})")
            # 고장 난 링크는 버리고 이유를 알림 (적어 둔 내기는 그대로)
            fp.goto(_durl.split("?")[0] + "?vs=nope&vw=2026-01-01&vk=x")
            fp.wait_for_function("document.documentElement.dataset.ready === '1'")
            fp.wait_for_timeout(150)
            _nd = fp.evaluate("(JSON.parse(localStorage.getItem('abm.duel') || '{}').list || []).length")
            check("읽지 못했어요" in fp.inner_text("#toast") and _nd == 1 and "vs=" not in fp.url, f"고장 난 내기 링크는 버리고 이유를 알림 (적어 둔 내기 {_nd}개)")
            check(not ferr, "친구 쪽 오류 없음" + ("" if not ferr else f": {ferr[:3]}"))
            fctx.close()
        page.reload()
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        check(page.locator('.predict .pd-opt[aria-pressed="true"]').count() == 1 and _rows() == _bought(_r0[0]), "새로 고쳐도 산 답이 그대로 남아 있음 (이 기기에 저장)")
        page.locator('.predict .pd-opt[aria-pressed="true"]').click()
        page.wait_for_timeout(150)
        check(page.locator('.predict .pd-opt[aria-pressed="true"]').count() == 0 and "취소" in page.inner_text("#toast") and _rows() == _r0, f"새로 고친 뒤에도 산 줄의 [다시 고르기]를 누르면 처음 모습으로 돌아감: {[x[3] for x in _rows()]}")
        # 'AI끼리 따라가는 답'의 보기도 같은 예측: 누르면 그 질문·그 AI의 다음 주 첫 번째 답을 사고, 다시 누르면 취소
        _sbuy = page.locator("#spread .sp-buy").first
        if _sbuy.count():
            _sq, _sm, _sk = _sbuy.get_attribute("data-q"), int(_sbuy.get_attribute("data-m")), _sbuy.get_attribute("data-k")
            _sbuy.click()
            page.wait_for_timeout(150)
            _spk = [x for x in (json.loads(page.evaluate("localStorage.getItem('abm.predict')") or "{}").get("picks") or []) if x.get("s") == _sq]
            check(_sbuy.get_attribute("aria-pressed") == "true" and "샀어요" in page.inner_text("#toast")
                  and len(_spk) == 1 and _spk[0].get("m") == _models[_sm] and _spk[0].get("k") == _sk,
                  f"'이번 주 따라갈 답'의 보기를 누르면 그 AI의 다음 주 첫 번째 답을 삼 ({_names[_models[_sm]]}, {page.inner_text('#toast')[:40]})")
            _sbuy.click()
            page.wait_for_timeout(150)
            check(_sbuy.get_attribute("aria-pressed") == "false" and "취소" in page.inner_text("#toast"), "따라갈 답도 다시 누르면 취소")
            page.evaluate("() => { window.__shared = null; Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => { window.__shared = d; return Promise.resolve(); } }); }")
            page.click('#spread [data-action="sp-share"]')
            page.wait_for_timeout(150)
            _ssh = page.evaluate("() => window.__shared") or {}
            _stx = _ssh.get("text") or ""
            check(_stx.startswith("AI는 다른 AI를 따라간다:") and f"{_swant[-1][1]}%" in _stx and "GenRank.com" in _stx and (_ssh.get("url") or "").endswith("/spread/"),
                  f"'이 발견 공유하기'는 찾은 사실과 따라가는 답 페이지 주소(/spread/)를 보냄 ({_stx[:60]}… {(_ssh.get('url') or '')[-20:]})")
            page.reload()  # 가짜 navigator.share를 걷어 냄 (아래 오늘의 5문제 공유는 복사로 확인)
            page.wait_for_function("document.documentElement.dataset.ready === '1'")
        # 답을 살 돈은 매주 5만 원: 질문 화면을 돌며 사다가 모자라면 못 사고, 화면의 남은 돈은 산 값의 합으로 따로 계산한 것과 같음
        _picks = lambda: json.loads(page.evaluate("localStorage.getItem('abm.predict')") or "{}").get("picks") or []
        _left = lambda: 50_000 - sum(x["px"] for x in _picks())
        _line = lambda: " ".join(page.inner_text("#predict .pd-say").split())
        _bad, _nbuy, _stop, _line0 = [], 0, None, None
        for _qq in _QF[:8]:
            page.goto(URL + f"q/{urllib.parse.quote(_qq['slug'])}/")
            page.wait_for_function("document.documentElement.dataset.ready === '1'")
            _line0 = _line0 or _line()
            for _g in range(page.locator("#predict .pd-opts").count()):
                _o, _l0, _n0 = page.locator("#predict .pd-opts").nth(_g).locator(".pd-opt").first, _left(), len(_picks())
                _c, _dim = int(_o.locator(".pd-go").get_attribute("data-cost")), "is-short" in (_o.get_attribute("class") or "")
                _o.click()
                page.wait_for_timeout(60)
                if _c > _l0:
                    _stop = (_dim, len(_picks()) == _n0, _o.get_attribute("aria-pressed") == "false", page.inner_text("#toast").startswith(f"이번 주 가상 돈이 {_l0:,}원 남아서 살 수 없어요"))
                    break
                _nbuy += 1
                if _dim or _left() != _l0 - _c or _line() != f"{_stake} 남은 가상 돈 {_l0 - _c:,}원.":
                    _bad.append((_qq["slug"], _c, _l0, _line()))
            if _stop:
                break
        check(_line0 == _rule and not _bad and _nbuy >= 5 and _stop == (True,) * 4,
              f"매주 5만 원 안에서 답 {_nbuy}개를 사는 동안 남은 돈이 늘 맞고, 모자라면 버튼이 흐리고 눌러도 사지 않고 얼마 남았는지 알려 줌 ({_bad[:2]} {_stop})")
        _shorts = page.evaluate("""() => [...document.querySelectorAll('#predict .pd-opts')].flatMap((g) => { const on = g.querySelector('[aria-pressed="true"] .pd-go');
          return [...g.querySelectorAll('[aria-pressed="false"]')].map((b) => [Number(b.querySelector('.pd-go').dataset.cost), on ? Number(on.dataset.cost) : 0, b.classList.contains('is-short')]); })""")
        check(_shorts and all(s == (c > _left() + on) for c, on, s in _shorts), f"남은 돈(바꿀 때는 산 값까지)보다 비싼 답만 버튼이 흐림 ({sum(s for *_, s in _shorts)}/{len(_shorts)})")
        page.goto(URL + f"q/{urllib.parse.quote(_picks()[-1]['s'])}/")
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        _l0, _on = _left(), page.locator('#predict .pd-opt[aria-pressed="true"]').last
        _c = int(_on.locator(".pd-go").get_attribute("data-cost"))
        _on.click()
        page.wait_for_timeout(150)
        check(_left() == _l0 + _c and _line() == f"{_stake} 남은 가상 돈 {_l0 + _c:,}원.", f"산 답을 취소하면 그 돈이 돌아옴 ({_l0:,}원 + {_c:,}원 = {_left():,}원)")
        page.evaluate("localStorage.removeItem('abm.predict')")
        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        # 오늘의 5문제(지난주 시장): 화면의 실제 답이 데이터(그 주 그 AI의 첫 번째 답)와 같은지
        def _dpair(pg):
            """지금 문제의 (질문, AI 이름): 민트 칸의 질문 줄과 물음 줄에서"""
            return (re.fullmatch(r"\d+월 \d+일 주 ‘(.+)’라고 물었을 때", " ".join(pg.inner_text(".pdt-sheet .pd-me").split())).group(1), re.fullmatch(r"(.+)의 첫 번째 답은\?", " ".join(pg.inner_text(".pdt-sheet .pd-then").split())).group(1))

        _tab = lambda pg: " ".join(pg.inner_text('.tabbar [data-action="pd-try"]').split())
        page.click('.tabbar [data-action="pd-try"]')
        page.wait_for_selector(".pdt-sheet")
        _ok = True
        _said_ok = True
        _first_say = _first_real = False
        _said_link = False
        _pairs, _hint_bad = [], []
        _all_real = set()
        for _i in range(5):
            _qt, _who = _dpair(page)
            _pairs.append((_qt, _who))
            _q = next((q for q in _QF if q["text"] == _qt), None)
            _mi = next((i for i, m in enumerate(_models) if _names[m] == _who), None)
            _opts = page.locator(".pdt-sheet .pd-opt .pd-name").all_inner_texts()
            _hints = page.evaluate("[...document.querySelectorAll('.pdt-sheet .pd-opt')].map((e) => [e.dataset.k, e.querySelector('.pd-tag').textContent.trim()])")
            if _q is None or _mi is None or not _hints or any(s != _who_say(_q, _mi, k, _last - 1) for k, s in _hints):
                _hint_bad.append((_qt, _who, _hints))
            page.locator('.pdt-sheet [data-action="pdt-pick"]').nth(_i % len(_opts)).click()
            page.wait_for_selector(".pdt-sheet .pdt-said")
            _act = _keys(_q, _q["first"]["m"][_mi][_last]) if _q is not None and _mi is not None else None
            _named = {_name(_q, k) for k in (_act or set()) if k != "x"} if _q else set()
            _exp = sorted({n if n in _opts else "다른 답" for n in _named} | ({"다른 답"} if _act and "x" in _act else set()))
            _win = sorted(t.strip() for t in page.locator(".pdt-sheet .pd-opt.is-win .pd-name").all_inner_texts())
            _nx = page.evaluate("(() => { const b = document.querySelector('.pdt-sheet [data-pdt=next]').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight; })()")
            _tags3 = [x.strip() for x in page.locator(".pdt-sheet .pd-opt .pd-tag").all_inner_texts()]
            if not _nx or sum("내가 산 답" in x for x in _tags3) != 1 or sum("실제 답" in x for x in _tags3) != len(_win):
                _ok = False
                print("    답이 나온 줄의 표시나 다음 버튼 자리:", _qt, _who, _nx, _tags3)
            if _win != _exp:
                _ok = False
                print("    다름:", _qt, _who, _win, _exp)
            # 실제 답 칸: '다른 답' 대신 실제 이름 (상위 10개 안의 답이면 그 이름 그대로)
            _st = page.inner_text(".pdt-sheet .pdt-said strong") if page.locator(".pdt-sheet .pdt-said strong").count() else ""
            _real = [_name(_q, k) for k in (_act or set()) if k != "x"] if _q is not None else []
            _all_real.update(n for n in _real if len(n) >= 2)
            if not _st or "다른 답" in _st or not all(n in _st for n in _real):
                _said_ok = False
                print("    실제 답 이름:", _qt, _who, _st, _real)
            if _i == 0:
                _first_say = page.locator(".pdt-sheet .pdt-say").count() == 1 and bool(_real)
                _first_real = bool(_real) and bool(_st) and "다른 답" not in _st
                _said_link = page.locator('.pdt-sheet .pdt-said a[href*="genrank.com/ko-kr/q/"]').count() == 1
            if _i == 0:
                page.screenshot(path=str(OUT / "11_지난주답_맞히기.png"))
            page.click('.pdt-sheet [data-pdt="next"]')
        check(_ok, "오늘의 5문제: 질문 5개 모두 '실제 답' 표시가 데이터의 그 주 첫 번째 답과 같고, '내가 산 답' 표시 하나, 다음 버튼이 스크롤 없이 보임")
        check(_said_ok, "오늘의 5문제: 실제 답 칸에 '다른 답' 대신 실제 이름(보기 밖이면 그 이름이나 '보기에 없는 브랜드')")
        # 첫 문제는 첫 화면 카드 질문의 다른 AI. 그 질문에 '실제 답이 보기에 있고 그 AI가 한 문장이 있는' AI가 없는 주에는
        # js/app.js openPredictTry가 실제 답이 이름으로 보이는 것을 고르므로, 그때는 이름만 봅니다 (같은 코드로 셈)
        _good_alt = subprocess.run(["node", "-e", r"""
const fs=require('fs'),vm=require('vm'),path=require('path');const R=process.argv[1];
const load=(f,n)=>{const c={window:{}};vm.runInNewContext(fs.readFileSync(path.join(R,f),'utf8'),c);return c.window[n];};
const CFG0=require(path.join(R,'js/config.js')),E=require(path.join(R,'js/engine.js')),Vw=require(path.join(R,'js/views.js')),P=require(path.join(R,'js/predict.js'));
const D=load('data/market.js','MARKET_DATA');const bp=path.join(R,'data/balance.js');const B=fs.existsSync(bp)?load('data/balance.js','BALANCE_BY_CAT'):null;
const CFG=E.rules(CFG0,B);const M=E.createMarket(D,CFG);
const VV=Vw.create({DATA:D,CFG,E,M,Predict:P,root:'./',server:false,prerender:true});const PD=VV.PD;
const hm=VV.heroMarket();let ok=false;
if(hm)for(let mi=0;mi<D.models.length;mi++){if(mi===hm.mi)continue;const mk=PD.market(hm.q,mi,PD.LAST);if(!mk)continue;
const named=mk.opts.filter(o=>o.k!==PD.OTHER);const r=named.length>=2?PD.settle(hm.q,mi,PD.LAST,named.map(o=>o.k)):null;
const s=PD.said(mk.q,mk.mi,mk.T);if(r&&!r.winners.includes(PD.OTHER)&&s&&s.say)ok=true;}
console.log(ok?'1':'0');""", str(ROOT)], capture_output=True, encoding="utf-8", check=True).stdout.strip() == "1"
        check(_first_say if _good_alt else _first_real,
              "오늘의 5문제의 첫 문제는 실제 답이 이름으로 보이고 그 AI가 한 문장이 있는 것"
              + ("" if _good_alt else " (이번 주 카드 질문에는 문장이 있는 다른 AI가 없어 이름만 확인)"))
        check(not _hint_bad, f"오늘의 5문제 보기 아래 글은 그 전 주까지 누가 그렇게 답했는지뿐이라, 맞힐 주의 답이 미리 보이지 않음 {_hint_bad[:1] or ''}")
        check(_said_link, "오늘의 5문제의 실제 답 칸 'GenRank.com 측정'이 그 질문의 GenRank.com 페이지 링크")
        if _hq is not None and _hm is not None:
            _card = (_hq["text"], _names[_models[_hm]])
            check(_pairs[0][0] == _hq["text"] and _pairs[0][1] != _card[1] and _card not in _pairs,
                  f"오늘의 5문제는 첫 화면 카드의 질문을 다른 AI로 먼저, 카드에 지난주 답이 보이는 (질문, AI)는 묻지 않음 ({_pairs[0][1]})")
        check("맞혔어요" in page.inner_text(".pdt-sheet .pdt-sum") and "원" in page.inner_text(".pdt-sheet .pdt-calc"), "다섯 개를 마치면 맞힌 수와 손익을 보여 줌")
        check(page.locator('.pdt-sheet [data-pdt="share"]').count() == 1, "다섯 개를 마친 뒤 '결과 공유하기' 버튼이 있음")
        page.click('.pdt-sheet [data-pdt="done"]')
        page.wait_for_timeout(200)
        check(page.locator(".pdt-sheet").count() == 0 and page.evaluate("document.activeElement.classList.contains('pd-opt')"), "'다음 주 답 맞히러 가기'를 누르면 첫 화면 보기로 돌아감")
        check(re.fullmatch(r"오늘 \d/5 맞힘", _tab(page)) is not None, f"오늘의 5문제를 다 풀면 메뉴 글이 '오늘 N/5 맞힘'으로 바뀜 ({_tab(page)})")
        # 오늘의 5문제: 하루 한 번(다 푼 날 다시 열면 결과), 문제별 맞힌 칸, 공유 글은 날짜와 칸만
        page.click('.tabbar [data-action="pd-try"]')
        page.wait_for_selector(".pdt-sheet .pdt-end")
        check(page.locator(".pdt-sheet .pdt-mark").count() == 5 and "5문제 중" in page.inner_text(".pdt-sheet .pdt-sum") and page.inner_text(".pdt-sheet #sheet-title") == "오늘의 5문제",
              "오늘의 5문제를 다 푼 날 다시 열면 문제 대신 결과(문제별 맞힌 칸 5개)가 바로 나옴")
        page.evaluate("window.__clip = ''; navigator.share = undefined; navigator.clipboard.writeText = async (t) => { window.__clip = t; }")
        page.click('.pdt-sheet [data-pdt="share"]')
        page.wait_for_function("window.__clip !== ''")
        _clip = page.evaluate("window.__clip")
        _sq = re.search(r"[■□]{5}", _clip)
        check(bool(_sq) and _sq.group(0).count("■") == page.locator(".pdt-sheet .pdt-mark.is-hit").count()
              and "오늘의 5문제" in _clip and "GenRank.com" in _clip and not [n for n in _all_real if n in _clip] and "?daily=1" in _clip,
              "오늘의 5문제 공유 글은 날짜와 맞힌 칸(■□)만, 실제 답 이름은 넣지 않고 주소는 오늘의 5문제로(?daily=1)")
        page.click('.pdt-sheet [data-action="close-sheet"]')
        page.wait_for_function("!document.querySelector('.pdt-sheet')")

        def _dpick(pg, nxt=True):
            pg.locator('.pdt-sheet [data-action="pdt-pick"]').first.click()
            pg.wait_for_selector(".pdt-sheet .pdt-said")
            if nxt:
                pg.click('.pdt-sheet [data-pdt="next"]')

        def _dopen(when, store=None):
            c = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
            c.add_init_script(when)
            if store:
                c.add_init_script("try { localStorage.getItem('abm.daily') || localStorage.setItem('abm.daily', %s); } catch (e) {}" % json.dumps(json.dumps(store)))
            pg = c.new_page()
            pg.goto(URL)
            pg.wait_for_function("document.documentElement.dataset.ready === '1'")
            pg.click('.tabbar [data-action="pd-try"]')
            pg.wait_for_selector(".pdt-sheet")
            return c, pg

        # 다른 기기, 같은 날: 같은 문제, 같은 순서. 두 문제 풀고 닫았다 열면 셋째 문제부터
        _c2, _p2 = _dopen(TUESDAY)
        _d2 = []
        for _j in range(2):
            _d2.append(_dpair(_p2))
            _dpick(_p2, nxt=_j == 0)
        _p2.click('.pdt-sheet [data-action="close-sheet"]')
        _p2.wait_for_function("!document.querySelector('.pdt-sheet')")
        check(_tab(_p2) == "5문제 이어 풀기", "풀던 중에 닫으면 메뉴 글이 '5문제 이어 풀기'")
        _p2.click('.tabbar [data-action="pd-try"]')
        _p2.wait_for_selector(".pdt-sheet .pd-me")
        check("3/5" in _p2.inner_text(".pdt-sheet .pdt-step"), "오늘의 5문제는 닫았다 다시 열면 풀던 다음 문제부터 (푼 문제는 다시 고를 수 없음)")
        for _j in range(3):
            _d2.append(_dpair(_p2))
            _dpick(_p2)
        check(_d2 == _pairs, "같은 날에는 다른 기기에서도 오늘의 5문제가 같은 문제, 같은 순서")
        _c2.close()
        # 다음 날: 새로 뽑은 문제. 어제도 다 풀었으면 이어 푼 날 수
        _tue = str(LAST_WEEK + datetime.timedelta(days=2))
        _c3, _p3 = _dopen(at(3), {"days": {_tue: {"w": "x", "n": 5, "m": "oxoxo", "r": 3, "s": 0, "g": 0}}})
        _d3 = []
        for _j in range(5):
            _d3.append(_dpair(_p3))
            _dpick(_p3)
        check(_d3 != _pairs and _d3[0][0] == _pairs[0][0], "다음 날에는 오늘의 5문제를 새로 뽑음 (첫 문제는 첫 화면 카드의 질문)")
        check("2일째" in _p3.inner_text(".pdt-sheet .pdt-end") and re.fullmatch(r"오늘 \d/5 맞힘 2일째", _tab(_p3)) is not None,
              f"어제도 다 풀었으면 끝 화면에 '2일째 이어서 풀었어요', 메뉴에 '2일째' ({_tab(_p3)})")
        _c3.close()
        # 공유 글의 주소(?daily=1)로 열면 오늘의 5문제가 바로 (같은 첫 문제), 주소에서는 지움
        _c4 = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
        _c4.add_init_script(TUESDAY)
        _p4 = _c4.new_page()
        _p4.goto(URL + "?daily=1")
        _p4.wait_for_function("document.documentElement.dataset.ready === '1'")
        _p4.wait_for_selector(".pdt-sheet .pd-me", timeout=5000)
        check("daily=" not in _p4.url and _dpair(_p4) == _pairs[0], "공유 글의 주소(?daily=1)로 열면 오늘의 5문제가 바로 열리고(같은 첫 문제) 주소에서는 지움")
        # 질문 페이지를 #predict로 열어도 '다음 주 AI의 답 맞히기' 제목이 휴대폰 위 고정 바에 가려지지 않음
        _p4.goto(URL + f"q/{_QF[0]['slug']}/#predict")
        _p4.wait_for_function("document.documentElement.dataset.ready === '1'")
        _p4.wait_for_timeout(300)
        _gap = _p4.evaluate("(() => { const t = document.querySelector('#predict .sec-title'); const b = document.querySelector('.topbar'); return t.getBoundingClientRect().top - b.getBoundingClientRect().bottom; })()")
        check(_gap >= 0, f"질문 페이지를 #predict로 열면 제목이 위 고정 바에 가려지지 않음 ({_gap:.0f}px)")
        _c4.close()
        # AI 변덕 지수 선물: 고르면 이 기기에 남고(다시 열어도), 같은 쪽을 다시 누르면 취소, 지난 주에 걸어 둔 것은 그 주 지수로 정산
        _c5 = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
        _c5.add_init_script(TUESDAY)
        _p5 = _c5.new_page()
        _p5.goto(URL)
        _p5.wait_for_function("document.documentElement.dataset.ready === '1'")
        _p5.click('#ai-vix [data-action="vix-pick"][data-k="down"]')
        _vst = json.loads(_p5.evaluate("localStorage.getItem('abm.vix')") or "{}")
        _vpk = (_vst.get("picks") or [{}])[0]
        check(_vpk.get("k") == "down" and _vpk.get("px") == 10000 - _vup and abs(_vpk.get("base", -1) - _vnow[1]) < 1e-9,
              f"지수 선물 '내린다'를 고르면 값 {10000 - _vup:,}원과 기준 지수 {_vf(_vnow[1])}가 이 기기에 남음")
        _p5.reload()
        _p5.wait_for_function("document.documentElement.dataset.ready === '1'")
        check(_p5.get_attribute('#ai-vix [data-k="down"]', "aria-pressed") == "true" and "정산" in _p5.inner_text('#ai-vix [data-slot="vix-mine"]'),
              "다시 열어도 고른 쪽이 눌려 있고 '내 지수 선물'에 정산일이 보임")
        _p5.click('#ai-vix [data-k="down"]')
        check(json.loads(_p5.evaluate("localStorage.getItem('abm.vix')"))["picks"] == [], "같은 쪽을 다시 누르면 지수 선물을 취소")
        _verr = []
        _p5.on("pageerror", lambda x: _verr.append(str(x)))
        _p5.on("console", lambda m: _verr.append(m.text) if m.type == "error" else None)
        _p5.goto(URL + "vix/")
        _p5.wait_for_function("document.documentElement.dataset.ready === '1'")
        _p5.click('#ai-vix [data-action="vix-pick"][data-k="up"]')
        _vup2 = (json.loads(_p5.evaluate("localStorage.getItem('abm.vix')") or "{}").get("picks") or [{}])[0]
        check(_vup2.get("k") == "up" and _vup2.get("px") == _vup and _p5.get_attribute('#ai-vix [data-k="up"]', "aria-pressed") == "true"
              and "정산" in _p5.inner_text('#ai-vix [data-slot="vix-mine"]') and _p5.locator("h1").count() == 1,
              f"지수 페이지에서도 '오른다'를 {_vup:,}원에 고르면 이 기기에 남고 '내 지수 선물'에 보임")
        _p5.click('#ai-vix [data-k="up"]')
        check(json.loads(_p5.evaluate("localStorage.getItem('abm.vix')"))["picks"] == [] and not _verr, f"지수 페이지에서 다시 누르면 취소, 화면 오류 {len(_verr)}개")
        if _vnow[1] != _vprev[1] and len(_vs) >= 3 and _vs[-2][1] != _vs[-3][1]:
            _right = "up" if _vnow[1] > _vprev[1] else "down"
            _wrong = "down" if _vs[-2][1] > _vs[-3][1] else "up"
            _seed = {"v": 1, "picks": [
                {"w": DATA["weeks"][_vnow[0]], "k": _right, "px": 5000, "base": _vprev[1], "at": "2026-12-14T00:00:00Z"},
                {"w": DATA["weeks"][_vs[-2][0]], "k": _wrong, "px": 3000, "base": _vs[-3][1], "at": "2026-12-07T00:00:00Z"}]}
            _p5.evaluate(f"localStorage.setItem('abm.vix', {json.dumps(json.dumps(_seed))})")
            _p5.reload()
            _p5.wait_for_function("document.documentElement.dataset.ready === '1'")
            _vm = _p5.inner_text('#ai-vix [data-slot="vix-mine"]')
            check(f"맞힘 +5,000원 (실제 {_vf(_vnow[1])})" in _vm and f"틀림 -3,000원 (실제 {_vf(_vs[-2][1])})" in _vm and "정산 2개 +2,000원" in _vm,
                  f"지난 주들에 걸어 둔 지수 선물은 그 주 지수로 정산 (맞힘 +5,000원·틀림 -3,000원, 실제 {_vf(_vnow[1])}·{_vf(_vs[-2][1])})")
        _c5.close()
        # 정산: 지난주(데이터의 마지막 주)에 걸어 둔 예측이 있으면 새 결과로 정산해 한 번 알려 줌
        _q = _hq or _QF[0]
        _mi = _hm if _hm is not None else 0
        _act = _keys(_q, _q["first"]["m"][_mi][_last])
        if _act:
            _k = sorted(_act)[0]
            _store = {"v": 1, "picks": [{"s": _q["slug"], "m": _models[_mi], "w": DATA["weeks"][_last], "k": _k, "n": _name(_q, _k), "px": 3000, "o": [k for k in _act if k != "x"], "at": "2026-01-01T00:00:00Z"}]}
            page.evaluate("s => localStorage.setItem('abm.predict', s)", json.dumps(_store, ensure_ascii=False))
            # 같은 시장에 친구가 보낸 답(실제 첫 번째 답이 아닌 것)도 걸어 둠 → 결과 창에 '내가 이겼어요'
            _wrong = next((e.get("id") or "n:" + e["name"] for e in _q["first"]["e"] if (e.get("id") or "n:" + e["name"]) not in _act), None)
            if _wrong:
                _duel = {"v": 1, "list": [{"s": _q["slug"], "m": _models[_mi], "w": DATA["weeks"][_last], "k": _wrong, "n": _name(_q, _wrong), "px": 2000,
                                           "o": [k for k in _act if k != "x"] + [_wrong], "at": "2026-01-01T00:00:00Z"}]}
                page.evaluate("s => localStorage.setItem('abm.duel', s)", json.dumps(_duel, ensure_ascii=False))
            page.reload()
            page.wait_for_function("document.documentElement.dataset.ready === '1'")
            page.wait_for_selector(".sheet .rv-pd")
            _gain = 10000 // len(_act) - 3000
            _rv = " ".join(page.inner_text(".sheet .reveal").split())
            check("1개 중 1개 맞혔어요" in _rv and f"+{_gain:,}원" in _rv,
                  f"지난주에 걸어 둔 예측을 실제 답으로 정산해 월요일 결과 창에 보여 줌: {_rv[:70]}")
            _real_names = [_name(_q, k) for k in _act]
            _ra = " ".join(page.inner_text(".sheet .rv-a").split())
            check("실제 첫 번째 답" in _ra and all(n in _ra for n in _real_names),
                  f"결과 창에 그 AI가 실제로 첫 번째로 한 답: {_ra}")
            # 발견을 먼저: 실제 첫 번째 답 줄에 지난주 첫 번째 답에서 바뀌었는지, 돈(내 답 → 맞힘·손익)은 그 아래 줄
            _prev = _keys(_q, _q["first"]["m"][_mi][_last - 1]) if _last >= 1 else None
            if _prev and "x" not in _prev and "x" not in _act:
                _pn = [_name(_q, k) for k in _prev]
                _ok_flip = "지난주와 같은 답" in _ra if (_prev & _act) else ("에서 바뀜" in _ra and all(n in _ra for n in _pn))
                check(_ok_flip, f"결과 창 실제 첫 번째 답 줄에 지난주 답({'·'.join(_pn)})에서 바뀌었는지가 보임: {_ra}")
            _rs = " ".join(page.inner_text(".sheet .rv-res").split())
            check(_rs.startswith("내 답") and "맞혔어요" in _rs and f"+{_gain:,}원" in _rs, f"돈은 그 아래 줄에 '내 답 … → 맞혔어요 +…원': {_rs}")
            # 예측 칸 머리줄은 발견(AI가 지난주와 다른/같은 첫 번째 답), 맞힌 수와 손익은 목록 아래 줄
            _hd = " ".join(page.inner_text(".sheet .rv-pd-head").split())
            _kids = page.evaluate("() => [...document.querySelector('.sheet .rv-pd').children].map((e) => e.className)")
            _want_hd = (f"AI가 지난주와 {'같은' if (_prev & _act) else '다른'} 첫 번째 답을 했어요") if (_prev and "x" not in _prev and "x" not in _act) else None
            check((_hd == _want_hd if _want_hd else "첫 번째 답" in _hd or "결과예요" in _hd)
                  and _kids.index("rv-pd-head") < _kids.index("rv-pd-list") < _kids.index("rv-pd-sum")
                  and "1개 중 1개 맞혔어요" in page.inner_text(".sheet .rv-pd-sum"),
                  f"결과 창 예측 칸 머리줄은 발견('{_hd}'), 맞힌 수와 손익은 목록 아래 줄")
            check(page.locator('.sheet [data-rv="next"]').count() == 1 and page.locator('.sheet [data-rv="share"]').count() == 1,
                  "결과 창에 바로 할 일: '다음 주 AI의 답 고르기'와 '결과 공유하기'")
            check(page.locator(f'.sheet .src-line a[href$="/ko-kr/q/{_q["slug"]}"]').count() == 1, "결과 창에 정산한 질문의 GenRank.com 페이지 링크")
            if _wrong:
                check(page.locator(".sheet .rv-vs").count() == 1 and "내가 이겼어요" in _rv and _name(_q, _wrong) in _rv,
                      f"결과 창에 친구와 내기 승부: 친구가 고른 답과 '내가 이겼어요' ({' '.join(page.inner_text('.sheet .rv-vs').split()) if page.locator('.sheet .rv-vs').count() else '-'})")
                check("내가 이겼어요" in page.inner_text(".predict .pd-mine"), "내 예측 목록에도 친구와 내기 결과가 보임")
            check("맞힘" in page.inner_text(".predict .pd-mine"), "내 예측 목록에 정산 결과(맞힘)가 보임")
            page.screenshot(path=str(OUT / "16_월요일_예측결과창.png"))
            page.click('.sheet [data-rv="next"]')
            page.wait_for_url("**/q/**")
            page.wait_for_function("document.documentElement.dataset.ready === '1'")
            page.wait_for_timeout(200)
            check(f"/q/{_q['slug']}/" in page.url and page.locator("#predict .pd-opt").count() >= 2 and page.locator(".sheet .reveal").count() == 0,
                  f"'다음 주 AI의 답 고르기'를 누르면 그 질문 페이지의 다음 주 보기로 감 ({page.url.split('/q/')[-1]})")
            page.goto(URL)
            page.wait_for_function("document.documentElement.dataset.ready === '1'")
            page.wait_for_timeout(200)
            check(page.locator(".sheet .reveal").count() == 0, "정산 결과 창은 한 번만")
        check(not errors, "오류 없음" + ("" if not errors else f": {errors[:3]}"))
        ctx.close()
        # 일요일: 다음 주는 측정하는 중이라 그다음 주에 겁니다(값은 가진 데이터로 매긴 그대로). 결과가 한 주 넘게 늦으면 멈춥니다.
        _w2 = LAST_WEEK + datetime.timedelta(days=14)
        _m2 = _w2 + datetime.timedelta(days=1)
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
        ctx.add_init_script(SUNDAY)
        page = ctx.new_page()
        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        check(page.locator(".predict .pd-opt:not([disabled])").count() >= 2
              and "받는 중이라" in page.inner_text(".predict"),
              "일요일에도 그다음 주 답을 고를 수 있고, 값이 어느 주까지의 답으로 매겨졌는지 알려 줌")
        page.click(".predict .pd-opt[data-action='pick']")
        page.wait_for_timeout(200)
        _saved = page.evaluate("JSON.parse(localStorage.getItem('abm.predict') || '{}')")
        check(any(x.get("w") == str(_w2) for x in _saved.get("picks", []))
              and f"결과 나오는 날 {_m2.month}월 {_m2.day}일 월요일" in " ".join(page.inner_text(".predict .pd-mine").split()),
              "일요일에 건 예측은 그다음 주로 저장되고, 그 주 다음 월요일 정산을 기다림")
        ctx.close()
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
        ctx.add_init_script(LATE)
        page = ctx.new_page()
        page.goto(URL)
        page.wait_for_function("document.documentElement.dataset.ready === '1'")
        check(page.locator(".predict .pd-opt:not([disabled])").count() == 0 and "잠시 멈췄어요" in page.inner_text(".predict .pd-lead") and "에 사기" not in page.inner_text(".predict"),
              "결과가 한 주 넘게 늦으면 고르기를 멈추고 이유를 알림")
        _late_try = page.locator(".predict [data-action='pd-try']")
        check("오늘의 5문제" in page.inner_text(".predict .pd-lead") and _late_try.inner_text().strip() == "오늘의 5문제 풀기"
              and "soft" not in (_late_try.get_attribute("class") or ""),
              "멈춘 동안에는 할 수 있는 일(오늘의 5문제)을 알리고 그 버튼을 눈에 띄게")
        check(page.locator(".predict .week-date, .pd-more .week-date").count() == 0,
              "멈춘 동안에는 지난 주가 된 '…주' 날짜를 예측 제목 옆에 붙이지 않음")
        ctx.close()


def the_rest(browser):
    # ---------- 바로 사기: 첫 화면 시세 줄 → 종목 화면에서 사기, 시황의 [사러 가기] → 사기 창 ----------
    print("바로 사기 (#buy)")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    name = page.locator(".buy-now .quotes .row-name").first.inner_text()
    page.locator(".buy-now .quotes a.row").first.click()
    page.wait_for_selector("#big-price")
    page.click(".cta-bar a.btn.buy")
    page.wait_for_selector("form[data-form=trade]")
    check(re.search(STOCK_RE, page.url.split("#")[0].replace(URL, "")) is not None and "#buy" not in page.url,
          f"처음 온 사람이 첫 화면의 시세 줄을 누르면 그 종목 화면 ({page.url.replace(URL, '')})")
    check(name in page.inner_text("#sheet-title") and page.locator(".tour-sheet").count() == 0, "거기서 [가상 돈으로 … 사 보기]를 누르면 닉네임 창 없이 바로 그 종목 사기 창이 열림")
    page.click("#trade-go")
    page.wait_for_selector("button[data-side=sell]")
    check("샀어요" in page.inner_text("#toast"), f"첫 화면에서 세 번 눌러 {name} 주식을 삼")
    # 시황의 [사러 가기](주소 끝 #buy): 처음 온 사람도 그 종목 화면에서 사기 창이 바로 열리고 주소의 #buy는 지움
    _nc = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    _nc.add_init_script(TUESDAY)
    _np = _nc.new_page()
    _np.goto(URL)
    _np.wait_for_function("document.documentElement.dataset.ready === '1'")
    _np.locator('.report .rep-act a.buy[href*="#buy"]').first.click()
    _np.wait_for_selector("form[data-form=trade]")
    check("#buy" not in _np.url and _np.locator(".tour-sheet").count() == 0, f"처음 온 사람이 시황의 [사러 가기]를 누르면 사기 창이 바로 열리고 주소의 #buy는 지움 ({_np.url.replace(URL, '')})")
    _nc.close()
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    act = page.locator('.report .rep-act a.buy[href*="#buy"]').first
    act_name = act.inner_text().replace(" 사러 가기", "")
    act.click()
    page.wait_for_selector("form[data-form=trade]")
    check(page.locator(".tour-sheet").count() == 0 and act_name in page.inner_text("#sheet-title"),
          f"시작한 사람이 시황의 '{act_name} 사러 가기'를 누르면 시작 창 없이 바로 사기 창")
    check(not errors, "오류 없음" + ("" if not errors else f": {errors[:3]}"))
    ctx.close()

    # ---------- AI 첫 답 배당: 새 결과를 처음 볼 때 받고, 두 번 받지 않음 ----------
    print("AI 첫 답 배당")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    # 두 주 전에 시작해 첫 답이 많은 종목 두 개를 산 기록 (배당은 아직): 같은 엔진으로 만들고, 받을 배당도 같은 엔진으로 계산
    _dv = page.evaluate("""() => {
      const CFG = window.Engine.rules(window.BALANCE, window.BALANCE_BY_CAT);
      const M = Engine.createMarket(window.MARKET_DATA, CFG);
      const w0 = M.last - 2;
      const picks = M.listed(w0).filter((s) => M.firstCount(s, w0 + 1) > 0).sort((a, b) => M.firstCount(b, w0 + 1) - M.firstCount(a, w0 + 1)).slice(0, 2);
      let st = Engine.newPortfolio(CFG, M.weeks[w0]);
      for (const s of picks) { const r = Engine.buy(M, st, s.id, 2000000, w0, 1); r.fill.week = M.weeks[w0]; delete r.fill.w; st = r.state; }
      const want = Engine.payDividends(M, st, M.last);
      let best = null;
      for (const d of want.paid) for (const it of d.items || []) if (!best || it[1] * it[2] > best[1]) best = [it[0], it[1] * it[2]];
      localStorage.setItem('ai-brand-market.v1', JSON.stringify({ v: 1, nick: '배당', createdAt: new Date().toISOString(), live: st, seenWeek: M.weeks[w0] }));
      return { n: picks.length, paid: want.paid.map((d) => [d.week, d.amount]), sum: want.paid.reduce((a, d) => a + d.amount, 0), cash: want.state.cash, last: M.weeks[M.last],
               top: best ? M.stockById.get(best[0]).name : '' };
    }""")
    check(_dv["n"] == 2 and _dv["sum"] > 0, f"배당을 받을 기록을 만듦 (첫 답이 많은 종목 {_dv['n']}개, 받을 배당 {_dv['sum']:,}원)")
    page.goto(URL)
    page.wait_for_selector(".reveal-div")
    _won = lambda v: f"{round(v):,}원"
    check(_won(_dv["sum"]) in page.inner_text(".reveal-div"), f"월요일 결과 창에 'AI 첫 답 배당 {_won(_dv['sum'])}을 현금으로 받았어요'")
    _dt = " ".join(page.inner_text(".reveal-div").split())
    check(re.match(r"AI가 (\d+번 중 )?[\d.,]+번 .+[을를] 첫 번째로 말(하는 등|해), AI 첫 답 배당", _dt) is not None and _dv["top"] and _dv["top"] in _dt,
          f"배당 줄은 근거를 먼저: 가장 많이 준 종목({_dv['top']})을 AI가 몇 번 중 몇 번 첫 번째로 말했는지 ({_dt})")
    page.screenshot(path=str(OUT / "15_배당_결과창.png"))
    check(page.locator('.sheet [data-rv="next"]').count() == 1, "월요일 결과 창에 바로 할 일 '다음 주 AI의 답 고르기'")
    _sv = page.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).live")
    check([[d["week"], d["amount"]] for d in _sv.get("div", [])] == _dv["paid"] and _sv.get("divWeek") == _dv["last"] and abs(_sv["cash"] - _dv["cash"]) < 1e-6,
          f"받은 배당이 기록에 남고 현금에 들어감 ({', '.join(f'{w} {a:,}원' for w, a in _dv['paid'])})")
    page.click(".sheet .reveal-acts [data-action=close-sheet]")
    page.goto(URL + "#/me")
    page.wait_for_selector("text=거래 내역")
    check(page.locator(".div-tag").count() == len(_dv["paid"]) and f"받은 배당 {_won(_dv['sum'])} 포함" in page.inner_text("#app"),
          "내 자산: 거래 내역에 배당 줄, 현금 줄에 '받은 배당 … 포함'")
    page.reload()
    page.wait_for_selector("text=거래 내역")
    _sv2 = page.evaluate("JSON.parse(localStorage.getItem('ai-brand-market.v1')).live")
    check(abs(_sv2["cash"] - _dv["cash"]) < 1e-6 and len(_sv2.get("div", [])) == len(_dv["paid"]) and page.query_selector(".reveal") is None,
          "다시 열어도 배당을 두 번 받지 않고 결과 창도 다시 뜨지 않음")
    check(not errors, "오류 없음" + ("" if not errors else f": {errors[:3]}"))
    ctx.close()

    # ---------- 일요일 휴장 ----------
    print("일요일 휴장")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(SUNDAY)
    page = ctx.new_page()
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.locator('.report .rep-act a.buy[href*="#buy"]').first.click()
    page.wait_for_selector(".tour-sheet")
    page.click("button[form=start-form]")
    page.wait_for_selector("form[data-form=order]")
    check("예약해서 살까요?" in page.inner_text("#sheet-title"), "일요일에 처음 온 사람이 [사러 가기]를 누르면 닉네임 한 칸 뒤, 지금은 못 사는 사기 창이 아니라 예약 창이 열림")
    ctx.close()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(SUNDAY)
    page = ctx.new_page()
    page.goto(URL)
    start_now(page, "일요일")
    page.wait_for_selector(".asset")
    check("휴장" in page.inner_text("body"), "일요일에는 휴장이라고 보임")
    click_row(page, CAT_RE)
    page.wait_for_selector("text=상장 종목")
    click_row(page, STOCK_RE)
    page.wait_for_selector("button[data-side=buy]")
    buy_btn = page.locator("button[data-side=buy]")
    check(buy_btn.inner_text().strip() == "예약 사기" and buy_btn.get_attribute("data-kind") == "next" and page.locator(".quick-buy").count() == 0,
          "일요일에는 지금 값으로 살 수 없고, 사기 버튼이 '예약 사기'로 바뀜 (1주 바로 사기 없음)")
    check("예약할 수 있어요" in page.inner_text(".cta-note"), "휴장 안내에 다음 장에 사도록 예약할 수 있다고 보임")
    note = page.eval_on_selector(".cta-note", "n => n.getBoundingClientRect().bottom")
    btn_top = page.eval_on_selector("button[data-side=buy]", "b => b.getBoundingClientRect().top")
    check(note <= btn_top, "휴장 안내가 버튼과 겹치지 않음")
    t_box = page.eval_on_selector("#toast", "t => t.getBoundingClientRect().bottom")
    bar_top = page.eval_on_selector(".cta-bar", "b => b.getBoundingClientRect().top")
    check(t_box <= bar_top, "알림이 아래 버튼을 가리지 않음")
    page.screenshot(path=str(OUT / "10_일요일.png"))
    buy_btn.click()
    page.wait_for_selector("form[data-form=order] #oamt")
    kinds = page.eval_on_selector_all("#sheet-root .kind-seg button", "bs => bs.map(b => [b.dataset.kind, b.disabled, b.getAttribute('aria-pressed')])")
    check(kinds and all(k[1] for k in kinds if k[0] != "next") and ["next", False, "true"] in kinds and "예약해서 살까요" in page.inner_text("#sheet-title"),
          f"예약 사기를 누르면 예약 창이 열리고 시장가·지정가는 꺼져 있음 ({kinds})")
    page.click("#sheet-root [data-q='100000']")
    page.click("#order-go")
    page.wait_for_function("(document.querySelector('#toast') || {}).textContent.includes('예약을 걸었어요')", timeout=15000)
    page.wait_for_selector("#my-orders .order-row")
    check("예약" in page.inner_text("#my-orders") and "100,000원어치" in page.inner_text("#my-orders"), "일요일에 건 예약이 종목 화면에 보임")
    page.screenshot(path=str(OUT / "10b_일요일_예약.png"))
    ctx.close()

    # ---------- 데이터가 늦게 들어온 경우 ----------
    print("데이터 지연")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(LATE)
    page = ctx.new_page()
    page.goto(URL)
    start_now(page, "지연")
    page.wait_for_selector(".asset")
    body = page.inner_text("body")
    check("아직 들어오지 않아" in body, "측정 결과가 늦으면 늦었다고 알려 줌")
    nm = LAST_WEEK + datetime.timedelta(days=8)
    check(f"{nm.month}월 {nm.day}일 월요일" not in body, "지난 날짜를 다음 결과 날짜로 말하지 않음")
    ctx.close()

    print("데이터 파일을 못 받을 때, 늦게 받을 때")
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    ctx.route("**/data/market.js", lambda r: r.abort())
    page = ctx.new_page()
    page.goto(URL + f"c/{CAT}/")
    page.wait_for_selector("[role=alert]")
    alert = page.inner_text("[role=alert]")
    check("데이터를 불러오지 못했어요" in alert and "새로 고쳐" in alert, "데이터 파일을 못 받으면 이유와 할 일을 알려 줌")
    check(page.locator("a.row").count() > 0, "그래도 미리 그려 둔 업종 시세 목록은 그대로 보임")
    check(page.evaluate("document.documentElement.dataset.ready") == "0" and page.locator("#slow-note").count() == 0,
          "데이터 없이 게임 화면을 그리지 않고, '받는 중'이라고도 하지 않음")
    _opt = page.locator(".pd-opt[data-action='pick']").first
    if _opt.count():
        _opt.click()
        page.wait_for_timeout(200)
        check("불러오지 못해" in page.inner_text("#toast"), "데이터 없이 미리 그려 둔 보기를 누르면 왜 안 되는지 알려 줌")
    ctx.close()
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    # 데이터 파일을 붙잡아 두었다가, 확인을 마친 뒤에 보냅니다.
    # (예전처럼 3초 잠재웠다 보내면, 풀리는 순간과 확인하는 순간이 몇 ms 차이로 겨뤄 WebKit에서 가끔 틀렸음)
    held = []
    ctx.route("**/data/market.js", lambda r: held.append(r))
    page = ctx.new_page()
    page.goto(URL + f"c/{CAT}/", wait_until="commit")
    page.wait_for_selector("a.row", timeout=4000)
    while not held:
        page.wait_for_timeout(50)
    _row_y = "(() => { const r = document.querySelector('a.row').getBoundingClientRect(); return [Math.round(r.top), document.documentElement.scrollWidth]; })()"
    _before = page.evaluate(_row_y)
    page.wait_for_selector("#slow-note", timeout=12000)  # 8초가 넘도록 안 오면
    page.wait_for_timeout(250)
    _during = page.evaluate(_row_y)
    check("받는 중" in page.inner_text("#slow-note"), "데이터가 8초 넘게 안 오면 받는 중이라고 알려 줌 (느린 응답)")
    check(page.locator("a.row").count() > 0, "데이터가 늦게 와도 미리 그려 둔 목록부터 보임")
    check(page.evaluate("document.documentElement.dataset.ready") is None, "데이터를 받기 전에는 아직 그리지 않음")
    held[0].continue_()
    page.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=15000)
    check(page.locator("[role=alert]").count() == 0, "늦게라도 받으면 오류 알림 없이 이어짐")
    check(page.locator("#slow-note").count() == 0, "받고 나면 '받는 중' 알림이 사라짐")
    page.wait_for_timeout(300)
    check(_before == _during == page.evaluate(_row_y), "'받는 중' 알림이 뜨고 사라져도 읽던 화면이 움직이지 않음")
    ctx.close()

    # 느린 휴대폰: 화면은 보이는데 데이터가 아직 안 온 2~3초 사이에 사기를 누름
    for _case in ("받음", "못 받음"):
        ctx = browser.new_context(viewport={"width": 390, "height": 664}, locale="ko-KR", is_mobile=True, has_touch=True)
        ctx.add_init_script(TUESDAY)
        held = []
        ctx.route("**/data/market.js", lambda r: held.append(r))
        page = ctx.new_page()
        page.goto(URL, wait_until="commit")
        _b = page.locator(".predict .pd-opt").first
        _b.wait_for(timeout=8000)
        while not held:
            page.wait_for_timeout(50)
        _b.tap()
        page.wait_for_timeout(250)
        _note = page.evaluate("""(() => { const n = document.querySelector('#slow-note'), h = document.querySelector('h1');
          return n && [n.textContent, n.getBoundingClientRect().bottom <= h.getBoundingClientRect().top + 4, document.querySelectorAll('.is-wait').length, innerWidth >= document.documentElement.scrollWidth]; })()""")
        check(bool(_note) and "받는 중" in _note[0] and _note[1:] == [True, 1, True], "데이터가 오기 전에 사기를 누르면 바로 받는 중이라고 알리고, 제목을 가리지 않음")
        if _case == "못 받음":
            held[0].abort()
            page.wait_for_selector("[role=alert]")
            page.wait_for_timeout(200)
            check("불러오지 못해" in page.inner_text("#toast") and page.locator("#slow-note, .is-wait").count() == 0, "끝내 못 받으면 눌러 둔 것도 왜 안 되는지 알려 줌")
            ctx.close()
            continue
        _k = _b.get_attribute("data-k")
        held[0].continue_()
        page.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=15000)
        page.wait_for_timeout(300)
        _got = page.evaluate("JSON.parse(localStorage.getItem('abm.predict') || '{\"picks\": []}').picks.map((p) => p.k)")
        check(_got == [_k] and page.locator(".predict .pd-mine").is_visible() and page.locator("#slow-note, .is-wait").count() == 0,
              "다 받으면 눌러 둔 답이 저절로 사짐 (다시 누를 필요 없음)")
        # 이미 산 사람이 다시 와서 같은 답을 일찍 누르면: 취소되지 않고 그대로
        page.goto(URL + "?again", wait_until="commit")
        _b = page.locator(".predict .pd-opt").first
        _b.wait_for(timeout=8000)
        while len(held) < 2:
            page.wait_for_timeout(50)
        _b.tap()
        held[1].continue_()
        page.wait_for_function("document.documentElement.dataset.ready === '1'", timeout=15000)
        page.wait_for_timeout(300)
        check(page.evaluate("JSON.parse(localStorage.getItem('abm.predict')).picks.map((p) => p.k)") == [_k], "이미 산 답을 일찍 눌러도 취소되지 않음")
        ctx.close()

    # ---------- 휴대폰에서는 PC 전용 부분이 숨어 있음 ----------
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", is_mobile=True, has_touch=True)
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    page.goto(URL)
    start_now(page, "폰")
    page.wait_for_selector(".asset")
    _mt = [x.strip() for x in page.locator(".tab-in > a:not(.tab-brand)").all_inner_texts()]
    check(not page.is_visible(".tab-asset") and not page.is_visible(".tab-brand") and not page.is_visible(".tab-search") and _mt[:3] == ["시장", "오늘의 5문제", "내 자산"], f"휴대폰: 아래 탭에는 메뉴만 보임 ({_mt})")
    check(page.is_visible(".index-panel"), "휴대폰에도 AI 지수 판이 보임")
    page.goto(URL + f"c/{CAT}/")
    click_row(page, STOCK_RE)
    page.wait_for_selector("button[data-side=buy]")
    check(not page.is_visible(".cta-info") and not page.is_visible(".crumbs"), "휴대폰: 주문 판 정보와 경로는 숨기고 아래 버튼만 보임")
    check(page.eval_on_selector(".cta-bar", "e => getComputedStyle(e).position") == "fixed", "휴대폰: 사기 버튼은 아래에 고정")
    no_overflow(page, "휴대폰 종목")
    ctx.close()


def on_pc(browser):
    # ---------- PC 크기: 맨 위 막대, 첫 화면 한 판, 두 칸, 주문 판, 가운데 창. 이어서 기록 옮기기 (PC → 휴대폰) ----------
    pc_errors = []
    ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    page.on("pageerror", lambda e: pc_errors.append(str(e)))
    page.goto(URL)
    _bar = page.evaluate("(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const b = r('.tabbar'); return [b.left, b.top, b.width - document.documentElement.clientWidth, b.height, r('.tab-brand').left - r('.home-hero').left, r('.tab-search').right - r('.home-hero').right]; })()")
    check(page.is_visible(".tabbar .tab-brand") and _bar[:4] == [0, 0, 0, 64] and abs(_bar[4]) <= 1 and abs(_bar[5]) <= 1, f"PC: 메뉴가 화면 맨 위 막대에 있고 이름과 검색 칸이 내용 칸의 양 끝 선에 맞음 ({_bar})")
    _pf = page.evaluate("(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); return { q: r('.home-hero .pd-me').top, opt: [...document.querySelectorAll('.home-hero .pd-opt')].pop().getBoundingClientRect().bottom, px: Math.max(...[...document.querySelectorAll('.quotes .row-price')].map((e) => e.getBoundingClientRect().bottom)), h: innerHeight }; })()")
    check(0 < _pf["q"] < _pf["opt"] < _pf["h"] and _pf["px"] < 768, f"PC 첫 화면(1366×768 노트북 높이 안)에 질문, 보기 모두, 브랜드 주식 다섯의 값까지 보임 ({_pf})")
    check(page.eval_on_selector(".cols", "e => getComputedStyle(e).display") == "grid", "PC: 화면이 두 칸으로 나뉨")
    no_overflow(page, "PC 첫 화면")
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.wait_for_timeout(300)
    check(page.locator(".tour-sheet").count() == 0, "PC: 처음 와도 설명 창이 저절로 열리지 않음")
    # 맨 위 메뉴의 오늘의 5문제는 어느 화면에서든 그 자리에서 창으로
    _sx = [x.strip() for x in page.locator(".tab-in > a:not(.tab-brand)").all_inner_texts()]
    check(_sx[:3] == ["시장", "오늘의 5문제", "내 자산"], f"PC: 맨 위 메뉴 ({_sx})")
    page.click('.tabbar [data-action="pd-try"]')
    page.wait_for_selector(".pdt-sheet .pd-opt")
    check("daily" not in page.url, "PC: '오늘의 5문제'를 누르면 보던 화면에서 바로 첫 문제가 열림")
    page.keyboard.press("Escape")
    page.wait_for_selector(".pdt-sheet", state="detached")
    page.goto(URL + "spread/")
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.click('.tabbar [data-action="pd-try"]')
    page.wait_for_selector(".pdt-sheet .pd-opt")
    check(page.locator(".pdt-sheet .pd-opt").count() >= 2 and page.url.endswith("/spread/"), "PC: 다른 페이지에서도 '오늘의 5문제'를 누르면 그 자리에서 첫 문제가 열림")
    page.goto(URL)
    page.wait_for_function("document.documentElement.dataset.ready === '1'")
    page.wait_for_timeout(300)
    page.click("[data-action=start] >> nth=0")
    page.wait_for_selector(".tour-sheet")
    box = page.eval_on_selector(".tour-sheet", "s => { const r = s.getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }")
    check(box[0] > 20 and box[1] < box[2] - 20, "PC: 시작 창이 화면 가운데에 뜸")
    start_now(page, "PC")
    page.wait_for_selector(".asset")
    check("PC님의 자산" in page.inner_text(".tab-asset .side-asset") and page.eval_on_selector(".tab-asset", "e => e.getBoundingClientRect().bottom") <= 64, "PC: 시작하면 맨 위 막대에 내 자산 금액이 보임")
    if _QF:
        check(" ".join(page.inner_text(".predict .pd-say").split()) == _rule, "시작한 사람의 첫 화면에도 보기 위에 같은 규칙")
    check(page.locator(".index-panel svg.chart").count() == 1, "PC: AI 지수 판에 지수 차트가 있음")
    page.screenshot(path=str(OUT / "11_PC.png"))
    no_overflow(page, "PC 시장")
    page.goto(URL + f"c/{CAT}/")
    check(page.is_visible(".crumbs"), "PC: 업종 제목 위에 경로(시장 ›)가 보임")
    click_row(page, STOCK_RE)
    page.wait_for_selector("button[data-side=buy]")
    check(page.is_visible(".cta-info") and "가진 현금" in page.inner_text(".cta-info"), "PC: 주문 판에 가진 현금과 더 살 수 있는 금액이 보임")
    check(page.eval_on_selector(".cta-bar", "e => getComputedStyle(e).position") == "static", "PC: 사기 버튼은 아래 고정이 아니라 오른쪽 칸에 있음")
    vb = page.eval_on_selector("svg.chart", "s => [s.viewBox.baseVal.width, s.getBoundingClientRect().width]")
    check(abs(vb[0] - vb[1]) / vb[1] < 0.2, f"PC: 차트를 칸 폭에 맞게 그림 (그린 폭 {vb[0]:.0f}, 보이는 폭 {vb[1]:.0f})")
    no_overflow(page, "PC 종목")
    page.click("button[data-side=buy]")
    page.wait_for_selector("#amt")
    box = page.eval_on_selector(".sheet", "s => { const r = s.getBoundingClientRect(); return [r.top, r.bottom, innerHeight, r.left, r.right, innerWidth]; }")
    check(box[0] > 40 and box[1] < box[2] - 40 and box[3] > 300 and box[4] < box[5] - 300, "PC: 사기 창이 화면 가운데에 뜸")
    page.screenshot(path=str(OUT / "12_PC_사기.png"))
    page.click("[data-step='1']")
    page.click("#trade-go")
    page.wait_for_selector(".toast.show")
    check("1주 샀어요" in page.inner_text("#toast"), "PC: 1주 사기")

    # ---------- 다른 기기로 기록 옮기기 (PC → 휴대폰) ----------
    page.goto(URL + "#/me")
    page.wait_for_selector("[data-action=move-out]")
    asset_pc = page.inner_text(".asset-value")
    page.click("[data-action=move-out]")
    page.wait_for_selector("#qr svg", timeout=5000)
    move = page.eval_on_selector(".sheet", "s => s.dataset.url")
    check("#move=" in move and len(move) < 2000, f"기록 옮기기: QR과 링크가 만들어짐 (링크 {len(move)}자)")
    page.screenshot(path=str(OUT / "13_PC_기록옮기기.png"))
    check(not pc_errors, "PC 화면 오류 없음" + ("" if not pc_errors else f": {pc_errors[:3]}"))
    ctx.close()

    ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", is_mobile=True, has_touch=True)
    ctx.add_init_script(TUESDAY)
    page = ctx.new_page()
    page.goto(move)
    page.wait_for_selector("[data-action=move-in]")
    check("#move=" not in page.url, "기록 링크를 열면 주소창에서 기록 부분을 바로 지움")
    check(page.query_selector(".move-warn") is None, "기록이 없는 기기에서는 덮어쓰기 경고가 없음")
    page.screenshot(path=str(OUT / "14_폰_기록가져오기.png"))
    page.click("[data-action=move-in]")
    page.wait_for_selector("text=가진 종목")
    check(page.inner_text(".asset-value") == asset_pc and "PC님의 자산" in page.inner_text(".asset-label"), f"휴대폰으로 옮긴 기록이 PC와 같음 ({asset_pc})")
    page.goto(move)
    page.wait_for_selector("[data-action=move-in]")
    check(page.query_selector(".move-warn") is not None, "기록이 있는 기기에서는 지워진다고 먼저 알려 줌")
    page.click("text=가져오지 않기")
    page.goto(URL + "#move=1AAAA")
    page.wait_for_selector(".toast.show")
    check("잘못됐거나" in page.inner_text(".toast"), "망가진 기록 링크는 가져오지 않고 이유를 알려 줌")
    check(page.inner_text(".asset-value") == asset_pc, "망가진 링크를 열어도 이 기기의 기록은 그대로")
    # 배당 기록의 모양이 틀린 링크(종목 줄이 비어 있음)도 받지 않음. 같은 기록에 바른 줄을 넣으면 받음 (틀린 곳이 그 줄뿐임을 확인)
    def _move_link(items):
        _wk = DATA["weeks"][-1]
        _st = {"v": 1, "nick": "링크", "live": {"cash": 100, "pos": {}, "tx": [], "startWeek": _wk, "divWeek": _wk,
                                               "div": [{"week": _wk, "amount": 100, "items": items}]}}
        return URL + "#move=0" + base64.urlsafe_b64encode(json.dumps(_st, ensure_ascii=False).encode()).decode().rstrip("=")
    page.wait_for_function("() => !document.querySelector('.toast.show')", timeout=10000)
    page.goto(_move_link([]))
    page.wait_for_selector(".toast.show")
    check("잘못됐거나" in page.inner_text(".toast") and page.inner_text(".asset-value") == asset_pc,
          "배당 기록 모양이 틀린 링크도 가져오지 않음 (내 자산 화면이 멈추지 않게)")
    page.goto(_move_link([[DATA["stocks"][0]["id"], 1, 100, 1]]))
    page.wait_for_selector("[data-action=move-in]")
    check(True, "같은 기록에 바른 배당 줄을 넣은 링크는 가져오기 창을 엶")
    page.click("text=가져오지 않기")
    ctx.close()


# 서로 상관없는 네 부분: E2E_PART=1~4이면 그 부분만 (tests/run_all.py가 함께 돌림)
PARTS = [first_visit, predictions, the_rest, on_pc]
with sync_playwright() as p:
    browser = launch(p)
    for part in [PARTS[int(os.environ["E2E_PART"]) - 1]] if os.environ.get("E2E_PART") else PARTS:
        part(browser)
    browser.close()
server.shutdown()

print()
print("결과:", "모두 통과" if not problems else f"실패 {len(problems)}개")
print("스크린샷:", OUT)
sys.exit(1 if problems else 0)
