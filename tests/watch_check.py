"""관심 종목(♡)과 최근 본 종목, PC 오른쪽 막대의 관심·최근 본 버튼을 실제 브라우저로 확인하는 점검.

    python tests/watch_check.py                          # 서버 없는 판 + 미리보기: _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/watch_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    python tests/watch_check.py http://127.0.0.1:8790/ --static   # 이미 띄워 둔 서버 없는 판
    E2E_ENGINE=webkit python tests/watch_check.py        # 사파리와 같은 엔진

종목 화면 '관심' 버튼(누름 상태·알림·새로 열어도 그대로), 첫 화면 관심 종목 칸(담은 순서, 시작 전에도),
최근 본 종목(연 순서, 다시 열면 맨 앞, 20개까지, 검색 창 빈 칸, 지우기), PC 막대 버튼 3개(누른 버튼 내용·다시 누르면 닫힘·기억),
칸을 연 채로 담고 빼면 바로 바뀜, 다른 창에서 바꿔도 따라옴, 망가진 저장 값은 무시.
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
args = [a for a in sys.argv[1:] if not a.startswith('--')]
if args:
    base = args[0].rstrip('/')
    SERVER = '--static' not in sys.argv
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
PV = '' if SERVER else '?preview=1'
STORE = 'ai-brand-market.v1'
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('  통과  ' if ok else '  실패  ') + name + (f'  [{detail}]' if detail and not ok else ''), flush=True)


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


def stock_links(pg, n):
    pg.goto(base + '/' + PV)
    ready(pg)
    settle(pg)
    cat = pg.evaluate(r"""() => [...document.querySelectorAll('#app a')].filter(a => !a.closest('#ai-vix')).map(a => a.href).find(h => /\/c\/[^/]+\/$/.test(new URL(h).pathname))""")
    pg.goto(cat)
    ready(pg)
    return pg.evaluate(r"""() => [...new Set([...document.querySelectorAll('#app a.row')].map(a => a.href).filter(h => /\/c\/[^/]+\/[^/]+\/$/.test(new URL(h).pathname)))]""")[:n]


def open_stock(pg, href):
    pg.goto(href)
    ready(pg)
    settle(pg)
    return pg.evaluate('[PAGE.id, document.querySelector("h1").textContent.trim()]')


def ids(pg, key):
    return pg.evaluate(f"JSON.parse(localStorage.getItem('{key}') || '[]')")


BTN = """() => { const b = document.querySelector('#app .watch-btn'); if (!b) return null; const r = b.getBoundingClientRect(); const cs = getComputedStyle(b);
  return { pressed: b.getAttribute('aria-pressed'), label: b.getAttribute('aria-label'), text: b.textContent.trim(), w: r.width, h: r.height, color: cs.color, bg: cs.backgroundColor, id: b.dataset.id }; }"""
RATIO = """(fg, bg) => { const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  const a = lum(fg), b = lum(bg); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }"""
SECROWS = "[...document.querySelectorAll('#watch-sec a.row .row-name')].map(e => e.textContent.trim())"
PANELROWS = "[...document.querySelectorAll('#rpanel a.row .row-name')].map(e => e.textContent.trim())"

with sync_playwright() as p:
    br = getattr(p, ENGINE).launch()
    errs = []

    def ctx(w, h=900, mobile=False):
        c = br.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', timezone_id='Asia/Seoul', has_touch=mobile)
        pg = c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('requestfailed', lambda r: None if 'ERR_ABORTED' in str(r.failure) else errs.append(f'요청 끊김: {r.url} {r.failure}'))
        return c, pg

    # ---------- 휴대폰: 관심 버튼, 첫 화면 칸, 최근 본 ----------
    c, pg = ctx(390, 844, mobile=True)
    start(pg, '관심시험')
    hs = stock_links(pg, 4)
    check('종목 4개 찾음', len(hs) == 4, str(hs))
    sid0, name0 = open_stock(pg, hs[0])
    b = pg.evaluate(BTN)
    check("종목 화면: '관심' 버튼(이름표 '관심 종목', 처음엔 안 눌림, 40px 이상)", b and b['pressed'] == 'false' and b['label'] == '관심 종목' and b['text'] == '관심' and b['h'] >= 40 and b['w'] >= 40, str(b))
    off_ratio = pg.evaluate(f"({RATIO})({json.dumps(b['color'])}, {json.dumps(b['bg'])})")
    pg.tap('#app .watch-btn')
    pg.wait_for_selector('.toast.show')
    b = pg.evaluate(BTN)
    on_ratio = pg.evaluate(f"({RATIO})({json.dumps(b['color'])}, {json.dumps(b['bg'])})")
    check("누르면 눌림 + '관심 종목에 담았어요.' + 이 기기에 저장", b['pressed'] == 'true' and pg.inner_text('.toast') == '관심 종목에 담았어요.' and ids(pg, 'abm.watch') == [sid0], f"{b} {ids(pg, 'abm.watch')}")
    check('관심 버튼 글자 대비 4.5:1 이상 (안 눌림·눌림)', off_ratio >= 4.5 and on_ratio >= 4.5, f'{off_ratio:.2f} / {on_ratio:.2f}')
    pg.reload()
    ready(pg)
    check('새로 열어도 눌린 채', pg.evaluate(BTN)['pressed'] == 'true')
    sid1, name1 = open_stock(pg, hs[1])
    pg.tap('#app .watch-btn')
    pg.wait_for_function("document.querySelector('#app .watch-btn').getAttribute('aria-pressed') === 'true'")
    pg.goto(base + '/')
    ready(pg)
    sec = pg.evaluate("(() => { const s = document.getElementById('watch-sec'); if (!s) return null; const a = document.querySelector('#app .asset'); return { count: s.querySelector('.sec-count').textContent, afterAsset: a ? (a.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 : null }; })()")
    check('첫 화면: 관심 종목 칸이 자산 카드 아래에, 개수 2', sec and sec['count'] == '2' and sec['afterAsset'], str(sec))
    check('관심 종목 칸: 최근에 담은 것이 위', pg.evaluate(SECROWS) == [name1, name0], str(pg.evaluate(SECROWS)))
    # 빼기
    open_stock(pg, hs[1])
    pg.tap('#app .watch-btn')
    pg.wait_for_selector('.toast.show')
    check("다시 누르면 빠짐 + '관심 종목에서 뺐어요.'", pg.evaluate(BTN)['pressed'] == 'false' and pg.inner_text('.toast') == '관심 종목에서 뺐어요.' and ids(pg, 'abm.watch') == [sid0])
    # 최근 본: 지금까지 연 순서 hs0, hs0(새로 열기), hs1, hs1 → [hs1, hs0]. hs2, hs3, 그리고 hs0 다시
    open_stock(pg, hs[2])
    open_stock(pg, hs[3])
    open_stock(pg, hs[0])
    sid2 = pg.evaluate("JSON.parse(localStorage.getItem('abm.recent'))")
    check('최근 본: 연 순서대로 앞에, 다시 열면 맨 앞으로 (겹치지 않음)', len(sid2) == 4 and sid2[0] == sid0 and sid2[1] != sid0 and len(set(sid2)) == 4, str(sid2))
    pg.tap('.topbar .top-search')
    pg.wait_for_selector('.search-sheet')
    rec = pg.evaluate("""() => { const h = document.querySelector('#search-results .search-head'); return { title: h && h.querySelector('.search-group').textContent,
      names: [...document.querySelectorAll('#search-results a.row .row-name')].map(e => e.textContent.trim()), weight: getComputedStyle(document.querySelector('#search-results a.row .row-name')).fontWeight }; }""")
    check("검색 창 빈 칸: '최근 본 종목' 4개, 맨 위는 방금 본 종목, 이름은 보통 굵기", rec['title'] == '최근 본 종목' and len(rec['names']) == 4 and rec['names'][0] == name0 and int(rec['weight']) >= 600, str(rec))
    pg.fill('#search-q', name1)
    check('글을 적으면 최근 본 목록 대신 찾은 결과', pg.locator('#search-results .search-head').count() == 0 and pg.locator('#search-results mark').count() > 0)
    pg.fill('#search-q', '')
    pg.dispatch_event('#search-q', 'input')
    pg.tap('#search-results [data-action="recent-clear"]')
    pg.wait_for_timeout(150)
    after = pg.evaluate("[document.querySelectorAll('#search-results a.row').length, !!document.querySelector('#search-results .search-hint'), document.activeElement.id, localStorage.getItem('abm.recent')]")
    check('지우기: 목록이 사라지고 안내만 남음, 검색 칸으로 초점, 저장도 비움', after[0] == 0 and after[1] and after[2] == 'search-q' and after[3] == '[]', str(after))
    pg.keyboard.press('Escape')
    # 20개까지
    pg.evaluate("ids => localStorage.setItem('abm.recent', JSON.stringify(ids))", [x for x in pg.evaluate("Object.keys(MARKET_DATA.stocks.reduce((o, s) => (o[s.id] = 1, o), {})).slice(0, 25)")])
    open_stock(pg, hs[1])
    r = ids(pg, 'abm.recent')
    check('최근 본은 20개까지 (새로 연 것이 맨 앞)', len(r) == 20 and r[0] == sid1, f'{len(r)} {r[:2]}')
    # 망가진 저장 값
    pg.evaluate("localStorage.setItem('abm.watch', '{망가짐'); localStorage.setItem('abm.recent', JSON.stringify(['없는-종목', 7, null]))")
    pg.goto(base + '/')
    ready(pg)
    check('망가진 저장 값은 무시 (관심 칸 없음, 오류 없음)', pg.locator('#watch-sec').count() == 0)
    c.close()

    # ---------- 시작 전에도 ----------
    c, pg = ctx(390, 844, mobile=True)
    hs2 = stock_links(pg, 1)
    gid, gname = open_stock(pg, hs2[0])
    pg.tap('#app .watch-btn')
    pg.wait_for_selector('.toast.show')
    pg.goto(base + '/' + PV)
    ready(pg)
    settle(pg)
    g = pg.evaluate("""() => { const s = document.getElementById('watch-sec'); const w = document.querySelector('.week-head'); return s ? { names: [...s.querySelectorAll('.row-name')].map(e => e.textContent.trim()),
      afterWeek: (w.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING) > 0 } : null; }""")
    check('시작 전에도 담을 수 있고, 첫 화면 이번 주 장 아래에 관심 종목 칸', g and g['names'] == [gname] and g['afterWeek'], str(g))
    c.close()

    # ---------- PC: 오른쪽 막대 버튼 3개 ----------
    c, pg = ctx(1680)
    start(pg, '막대시험')
    hs = stock_links(pg, 3)
    rail = pg.evaluate("""() => [...document.querySelectorAll('.rp-rail .rp-toggle')].map(b => { const r = b.getBoundingClientRect();
      return { tab: b.dataset.tab, text: b.querySelector('span').textContent, exp: b.getAttribute('aria-expanded'), ctl: b.getAttribute('aria-controls'), w: r.width, h: r.height }; })""")
    check('막대 버튼 3개: 내 자산·관심·최근 본, 40px 이상, 같은 칸을 가리킴', [x['text'] for x in rail] == ['내 자산', '관심', '최근 본'] and all(x['w'] >= 40 and x['h'] >= 40 and x['ctl'] == 'rpanel' for x in rail), str(rail))
    check('1680: 처음엔 내 자산이 열린 채', [x['exp'] for x in rail] == ['true', 'false', 'false'] and pg.get_attribute('#rpanel', 'aria-label') == '내 자산')
    pg.click('.rp-toggle[data-tab=watch]')
    st = pg.evaluate("[[...document.querySelectorAll('.rp-toggle')].map(b => b.getAttribute('aria-expanded')), document.getElementById('rpanel').getAttribute('aria-label'), document.querySelector('#rpanel .rp-title').textContent, document.querySelector('#rpanel .empty') && document.querySelector('#rpanel .empty').textContent]")
    check('관심을 누르면 칸이 관심 종목으로 (제목·이름표·버튼 상태), 비었으면 담는 방법 안내', st[0] == ['false', 'true', 'false'] and st[1] == '관심 종목' and st[2] == '관심 종목' and '관심' in (st[3] or ''), str(st))
    # 칸을 연 채로 종목 화면에서 담으면 바로 칸에
    sidA, nameA = open_stock(pg, hs[0])
    check('다른 화면으로 가도 고른 버튼(관심) 그대로', pg.get_attribute('.rp-toggle[data-tab=watch]', 'aria-expanded') == 'true')
    pg.click('#app .watch-btn')
    pg.wait_for_function(f"[...document.querySelectorAll('#rpanel a.row .row-name')].some(e => e.textContent.trim() === {json.dumps(nameA)})")
    check('칸을 연 채로 담으면 칸에 바로 나옴', pg.evaluate(PANELROWS) == [nameA], str(pg.evaluate(PANELROWS)))
    pg.click('#app .watch-btn')
    pg.wait_for_function("!document.querySelector('#rpanel a.row')")
    check('빼면 칸에서도 바로 빠짐', pg.locator('#rpanel .empty').count() == 1)
    pg.click('#app .watch-btn')
    # 다른 창(같은 기기)에서 담은 것도 따라옴
    p2 = c.new_page()
    p2.goto(hs[1])
    ready(p2)
    p2.wait_for_timeout(300)
    nameB = p2.evaluate("document.querySelector('h1').textContent.trim()")
    p2.click('#app .watch-btn')
    pg.wait_for_function(f"[...document.querySelectorAll('#rpanel a.row .row-name')].some(e => e.textContent.trim() === {json.dumps(nameB)})", timeout=5000)
    check('다른 창에서 담은 것도 이 창 칸에 따라옴', pg.evaluate(PANELROWS) == [nameB, nameA], str(pg.evaluate(PANELROWS)))
    p2.close()
    # 같은 버튼을 다시 누르면 닫힘, 다른 버튼이면 내용만 바뀜
    pg.click('.rp-toggle[data-tab=recent]')
    st = pg.evaluate("[[...document.querySelectorAll('.rp-toggle')].map(b => b.getAttribute('aria-expanded')), document.querySelector('#rpanel .rp-title').textContent, [...document.querySelectorAll('#rpanel a.row .row-name')].map(e => e.textContent.trim())]")
    # 최근 본 순서: 다른 창에서 연 nameB가 가장 최근, 그다음 이 창의 nameA
    check('열린 채 최근 본을 누르면 내용만 바뀜 (다른 창에서 연 것까지 최근 순)', st[0] == ['false', 'false', 'true'] and st[1] == '최근 본 종목' and st[2][:2] == [nameB, nameA], str(st))
    pg.click('.rp-toggle[data-tab=recent]')
    check('열린 버튼을 다시 누르면 닫힘', pg.evaluate("document.getElementById('rpanel').hidden && [...document.querySelectorAll('.rp-toggle')].every(b => b.getAttribute('aria-expanded') === 'false')"))
    pg.click('.rp-toggle[data-tab=recent]')
    pg.reload()
    ready(pg)
    check('고른 버튼(최근 본)은 새로 열어도 기억', pg.get_attribute('.rp-toggle[data-tab=recent]', 'aria-expanded') == 'true' and pg.inner_text('#rpanel .rp-title') == '최근 본 종목')
    # 키보드로 누름 (사파리는 마우스로 누른 버튼에 초점을 주지 않아, 초점을 돌려주는 건 키보드로 볼 때 뜻이 있음)
    pg.focus('#rpanel [data-action="recent-clear"]')
    pg.keyboard.press('Enter')
    pg.wait_for_timeout(150)
    cl = pg.evaluate("[document.querySelectorAll('#rpanel a.row').length, document.querySelector('#rpanel .empty') && document.querySelector('#rpanel .empty').textContent, document.activeElement && document.activeElement.className, localStorage.getItem('abm.recent')]")
    check('칸의 지우기: 목록 대신 안내, 초점은 닫기 버튼, 저장도 비움', cl[0] == 0 and cl[1] and 'rp-close' in (cl[2] or '') and cl[3] == '[]', str(cl))
    pg.click('#rpanel .rp-close')
    check('닫기를 누르면 고른 버튼(최근 본)으로 초점', pg.evaluate("document.activeElement === document.querySelector('.rp-toggle[data-tab=recent]')"))
    pg.click('.rp-toggle[data-tab=asset]')
    check('내 자산 버튼은 예전처럼 내 자산 칸', pg.inner_text('#rpanel .rp-title') == '내 자산' and pg.locator('#rpanel .rp-total').count() == 1)
    # 키보드: 막대는 도구 막대 (Tab은 고른 버튼 하나에만, 버튼 사이는 ↑↓·Home·End)
    kb = pg.evaluate("(() => { const r = document.querySelector('.rp-rail'); return [r.getAttribute('role'), r.getAttribute('aria-orientation'), [...r.querySelectorAll('.rp-toggle')].map(b => b.tabIndex)]; })()")
    check('막대는 세로 도구 막대, Tab이 머무는 곳은 고른 버튼(내 자산) 하나', kb[0] == 'toolbar' and kb[1] == 'vertical' and kb[2] == [0, -1, -1], str(kb))
    pg.focus('.rp-toggle[data-tab=asset]')
    seq = []
    for key in ('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'Home', 'End'):
        pg.keyboard.press(key)
        seq.append(pg.evaluate("document.activeElement.dataset.tab"))
    check('↓↓↓↑ Home End: 관심 → 최근 본 → (돌아서) 내 자산 → 최근 본 → 내 자산 → 최근 본', seq == ['watch', 'recent', 'asset', 'recent', 'asset', 'recent'], str(seq))
    pg.keyboard.press('ArrowUp')
    pg.keyboard.press('Enter')
    pg.keyboard.press('Tab')
    t = pg.evaluate("[document.activeElement.className, document.querySelector('#rpanel .rp-title').textContent, [...document.querySelectorAll('.rp-toggle')].map(b => b.tabIndex)]")
    check('↑로 관심에 가서 Enter → 관심 칸, Tab → 바로 칸의 닫기 (Tab이 머무는 곳도 관심으로)', 'rp-close' in t[0] and t[1] == '관심 종목' and t[2] == [-1, 0, -1], str(t))
    pg.keyboard.press('Enter')
    check('닫기에서 Enter → 닫히고 관심 버튼으로', pg.evaluate("document.getElementById('rpanel').hidden && document.activeElement === document.querySelector('.rp-toggle[data-tab=watch]')"))
    # 1280(겹쳐 여는 폭): Esc로 닫으면 고른 버튼으로
    pg.set_viewport_size({'width': 1280, 'height': 900})
    pg.wait_for_timeout(200)
    pg.click('.rp-toggle[data-tab=watch]')
    pg.focus('#rpanel .rp-close')
    pg.keyboard.press('Escape')
    check('1280: 관심 칸을 Esc로 닫으면 관심 버튼으로 초점', pg.evaluate("document.getElementById('rpanel').hidden && document.activeElement === document.querySelector('.rp-toggle[data-tab=watch]')"))
    c.close()

    check('페이지 오류·끊긴 요청 없음', not errs, str(errs[:3]))
    br.close()

fails = [n for n, ok in results if not ok]
print(f"\n{ENGINE} {'server' if SERVER else 'preview'}: {len(results) - len(fails)}/{len(results)}")
print('결과: 모두 통과' if not fails else f'결과: 실패 {len(fails)}개')
for n in fails:
    print('  실패:', n)
sys.exit(1 if fails else 0)
