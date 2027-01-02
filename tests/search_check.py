"""종목 검색을 실제 브라우저로 확인하는 점검.

    python tests/search_check.py                          # 서버 없는 판 + 미리보기: _site/를 만들어 이 컴퓨터 안에서 띄움
    python tests/search_check.py http://127.0.0.1:8787/   # 서버판 (npm run dev 로 띄운 뒤)
    python tests/search_check.py http://127.0.0.1:8790/ --static   # 이미 띄워 둔 서버 없는 판
    E2E_ENGINE=webkit python tests/search_check.py        # 사파리와 같은 엔진

PC: 맨 위 막대의 검색 칸과 / 키로 열림, 글을 쓰는 칸 안이나 다른 창이 열려 있을 때는 / 글자 그대로, 창이 위쪽에 붙어
결과가 바뀌어도 움직이지 않음, 이름·첫 자음·치는 중인 글자로 찾음, ↓↑로 옮기고 Enter로 맨 위 결과 열기, Esc로 닫으면 누른 버튼으로 돌아감.
휴대폰: 첫 화면 위 검색 칸(둘러보는 사람은 소개 아래), 제목 줄 돋보기, 화면 전체 창, 글씨 16px 이상(아이폰 확대 방지), 넘침 없음.
찾기 규칙 자체는 tests/search_unit.mjs (모든 이름을 한 글자씩 쳐 보는 시험)에서 봅니다.
필요: pip install playwright
"""
import functools
import http.server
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


CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'


def cho_of(name):
    return ''.join(CHO[(ord(ch) - 0xAC00) // 588] for ch in name)


def comp(c, j, k=0):
    return chr(0xAC00 + (c * 21 + j) * 28 + k)


def dec(ch):
    c = ord(ch) - 0xAC00
    return (c // 588, (c % 588) // 28, c % 28)


OPEN = "!!document.querySelector('#sheet-root .search-sheet')"
ROWS = "[...document.querySelectorAll('#search-results a.row')].map(a => ({ name: a.querySelector('.row-name').textContent, mark: a.querySelector('mark') ? a.querySelector('mark').textContent : null, href: a.href, sub: a.querySelector('.row-sub').textContent }))"
CONTRAST = r"""() => {
  const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  // 바탕색: 반투명이면 그 아래 바탕과 섞어 화면에 실제로 보이는 색으로 (잠깐 옅게 칠하는 깜빡임도 보이는 그대로 잼)
  const bgOf = (el) => { const layers = []; for (let n = el; n; n = n.parentElement) { const m = (getComputedStyle(n).backgroundColor.match(/[\d.]+/g) || []).map(Number); const a = m.length > 3 ? m[3] : m.length ? 1 : 0; if (a > 0) { layers.push([m[0], m[1], m[2], a]); if (a >= 1) break; } } let c = [255, 255, 255]; for (let i = layers.length - 1; i >= 0; i--) { const [r, g, b, a] = layers[i]; c = [r * a + c[0] * (1 - a), g * a + c[1] * (1 - a), b * a + c[2] * (1 - a)]; } return `rgb(${c.join(', ')})`; };
  const out = [];
  for (const el of document.querySelectorAll('.search-sheet *, .home-search, .tab-search, .top-search')) {
    if (!el.childNodes.length || ![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    if (!el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    const a = lum(cs.color), b = lum(bgOf(el));
    const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    out.push({ t: el.textContent.trim().slice(0, 20), ratio: Math.round(ratio * 100) / 100 });
  }
  return out;
}"""

with sync_playwright() as p:
    br = getattr(p, ENGINE).launch()
    errs = []

    def ctx(w, h=900, mobile=False):
        c = br.new_context(viewport={'width': w, 'height': h}, locale='ko-KR', timezone_id='Asia/Seoul', has_touch=mobile)
        pg = c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.on('requestfailed', lambda r: None if 'ERR_ABORTED' in str(r.failure) else errs.append(f'요청 끊김: {r.url} {r.failure}'))
        return c, pg

    # ---------- PC ----------
    c, pg = ctx(1536)
    start(pg, '검색시험')
    pg.goto(base + '/')
    ready(pg)
    data = pg.evaluate("""() => { const D = window.MARKET_DATA; const L = D.weeks.length - 1;
      return { stocks: D.stocks.map(s => ({ id: s.id, name: s.name, cat: s.cat, rank: s.ranks[L] })), cats: D.categories.map(c => ({ key: c.key, name: c.name })) }; }""")
    names = {}
    for s in data['stocks']:
        names.setdefault(s['name'], []).append(s)
    # 이름이 하나뿐이고 한글로만 된 3~5글자 상장 종목 (첫 자음으로 찾을 때 결과가 적게)
    target = next(s for s in sorted(data['stocks'], key=lambda s: (s['rank'] if s['rank'] is not None else 1e9))
                  if re.fullmatch(r'[가-힣]{3,5}', s['name']) and len(names[s['name']]) == 1)
    tname = target['name']

    btn = pg.locator('.tabbar .tab-search')
    bb = btn.bounding_box()
    check("PC 맨 위 막대에 '종목 검색' 칸 (/ 표시, 이름표, 높이 40px 이상)", btn.is_visible() and bb['height'] >= 40 and pg.evaluate("(() => { const b = document.querySelector('.tabbar .tab-search'); return b.getAttribute('aria-keyshortcuts') === '/' && b.textContent.replace(/\\s+/g, '') === '종목검색/' && b.querySelector('kbd').getAttribute('aria-hidden') === 'true'; })()"), str(bb))
    check('PC에서는 휴대폰용 검색 칸·돋보기를 숨김', not pg.locator('.home-search-wrap').is_visible() and pg.evaluate("[...document.querySelectorAll('.top-search')].every(e => !e.getClientRects().length)"))
    pg.keyboard.press('/')
    pg.wait_for_function(OPEN)
    g = pg.evaluate("""() => { const s = document.querySelector('.search-sheet'); const b = s.getBoundingClientRect(); const a = document.getElementById('app').getBoundingClientRect();
      return { top: b.top, cx: b.left + b.width / 2, acx: a.left + a.width / 2, focus: document.activeElement.id, val: document.getElementById('search-q').value, role: s.getAttribute('role'),
        title: document.getElementById(s.getAttribute('aria-labelledby')).textContent, vh: innerHeight }; }""")
    check('/ 키로 열림: 검색 칸에 바로 글을 쓸 수 있고, / 글자는 들어가지 않음', g['focus'] == 'search-q' and g['val'] == '' and g['role'] == 'dialog' and g['title'] == '종목 검색', str(g))
    check('PC 창: 위쪽(화면 높이 10%)에 붙고 내용 칸 한가운데', abs(g['top'] - g['vh'] * 0.1) < 2 and abs(g['cx'] - g['acx']) < 2, str(g))
    hint = pg.inner_text('#search-results')
    m = re.search(r'([ㄱ-ㅎ]+)만 적으면 ([가-힣]+)[이가] 나와요', hint)
    check('빈 칸 안내: 첫 자음 예시가 실제 데이터 이름', m and cho_of(m.group(2)) == m.group(1) and m.group(2) in names, hint)

    pg.fill('#search-q', tname)
    rows = pg.evaluate(ROWS)
    check(f"이름 전체('{tname}'): 맨 위에 그 종목, 맞은 부분 전체가 굵게, 아래 줄은 업종 이름",
          rows and rows[0]['name'] == tname and rows[0]['mark'] == tname and rows[0]['sub'] == next(c['name'] for c in data['cats'] if c['key'] == target['cat']), str(rows[:2]))
    top2 = pg.evaluate("document.querySelector('.search-sheet').getBoundingClientRect().top")
    check('결과가 바뀌어도 창이 위아래로 움직이지 않음', abs(top2 - g['top']) < 0.5, f"{g['top']} → {top2}")
    pg.fill('#search-q', cho_of(tname))
    rows = pg.evaluate(ROWS)
    check(f"첫 자음만('{cho_of(tname)}')으로 찾음", any(r['name'] == tname for r in rows), str([r['name'] for r in rows[:5]]))
    # 치는 중인 마지막 글자: 받침 없이(또는 첫 자음만) 적은 상태
    c0, j0, k0 = dec(tname[-1])
    mid = tname[:-1] + (comp(c0, j0) if k0 else CHO[c0])
    pg.fill('#search-q', mid)
    rows = pg.evaluate(ROWS)
    check(f"치는 중인 글자('{mid}')로도 결과에서 빠지지 않음", any(r['name'] == tname for r in rows), str([r['name'] for r in rows[:5]]))
    spaced = ' '.join(tname)
    pg.fill('#search-q', spaced)
    check('띄어쓰기를 넣어 적어도 찾음', any(r['name'] == tname for r in pg.evaluate(ROWS)))
    latin = next((s['name'] for s in data['stocks'] if re.fullmatch(r'[A-Za-z]{3,}', s['name'])), None)
    if latin:
        pg.fill('#search-q', latin.swapcase())
        check(f"영어 이름은 대소문자 상관없이('{latin.swapcase()}')", any(r['name'] == latin for r in pg.evaluate(ROWS)))

    # 업종
    cat = next(c for c in data['cats'] if re.fullmatch(r'[가-힣]{2,4}', c['name'])) if any(re.fullmatch(r'[가-힣]{2,4}', c['name']) for c in data['cats']) else data['cats'][0]
    pg.fill('#search-q', cat['name'])
    crow = pg.evaluate("""() => { const h = [...document.querySelectorAll('#search-results .search-group')].map(e => e.textContent); const first = document.querySelector('#search-results a.row');
      return { groups: h, href: first && first.href, name: first && first.querySelector('.row-name').textContent, sub: first && first.querySelector('.row-sub').textContent }; }""")
    check(f"업종 이름('{cat['name']}'): 업종이 먼저, 그 업종 화면으로 가는 줄", crow['groups'] and crow['groups'][0] == '업종' and crow['name'] == cat['name'] and crow['href'].rstrip('/').endswith('/c/' + cat['key']) and ('상장 종목' in crow['sub'] or '테마 시장' in crow['sub']), str(crow))

    # 없는 이름: 안내와 화면 읽기 프로그램 알림
    pg.fill('#search-q', 'zzqxv')
    pg.wait_for_timeout(700)
    e = pg.evaluate("[document.querySelector('#search-results .search-empty') && document.querySelector('#search-results .search-empty').textContent, document.getElementById('search-say').textContent, document.getElementById('search-say').getAttribute('aria-live')]")
    check('맞는 것이 없으면 고치는 방법까지 안내, 화면 읽기 프로그램에도 알림', e[0] and '첫 자음' in e[0] and e[1] == '맞는 브랜드나 업종이 없어요' and e[2] == 'polite', str(e))

    # 많이 맞을 때: 30개까지 + 더 있다는 안내, 창 안에서만 내려감
    pg.fill('#search-q', 'ㅇ')
    pg.wait_for_timeout(700)
    many = pg.evaluate("""() => { const b = document.getElementById('search-results'); const n = b.querySelectorAll('a.row').length;
      return { stocks: b.querySelectorAll('.list:last-of-type a.row, ul.list a.row').length, n, more: b.querySelector('.search-more') ? b.querySelector('.search-more').textContent : null,
        scroll: b.scrollHeight > b.clientHeight, docScroll: document.documentElement.scrollHeight, say: document.getElementById('search-say').textContent }; }""")
    check("많이 맞으면 종목 30개까지 보이고 'N개 더 있어요', 결과 칸 안에서만 내려감", many['more'] and re.match(r'\d+개 더 있어요', many['more']) and many['n'] <= 33 and many['scroll'] and re.match(r'종목 \d+개', many['say']), str(many))

    # 키보드: ↓↑, Enter
    pg.fill('#search-q', tname[:2])
    pg.focus('#search-q')
    pg.keyboard.press('ArrowDown')
    f1 = pg.evaluate("document.activeElement === document.querySelector('#search-results a.row')")
    pg.keyboard.press('ArrowDown')
    f2 = pg.evaluate("document.activeElement === document.querySelectorAll('#search-results a.row')[1]")
    pg.keyboard.press('ArrowUp')
    pg.keyboard.press('ArrowUp')
    f3 = pg.evaluate("document.activeElement.id")
    check('↓로 결과로 내려가고 ↓↑로 옮기고, 맨 위에서 ↑면 검색 칸으로', f1 and f2 and f3 == 'search-q', f'{f1} {f2} {f3}')
    pg.fill('#search-q', tname)
    first_href = pg.evaluate("document.querySelector('#search-results a.row').href")
    pg.keyboard.press('Enter')
    pg.wait_for_url(first_href)
    ready(pg)
    check('Enter: 맨 위 결과(그 종목 화면)로 감', pg.evaluate("PAGE.id") == target['id'], pg.url)

    # 버튼으로 열고 Esc로 닫으면 버튼으로 돌아감
    pg.click('.tabbar .tab-search')
    pg.wait_for_function(OPEN)
    pg.keyboard.press('Escape')
    pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    check('Esc로 닫으면 누른 검색 버튼으로 초점이 돌아감', pg.evaluate("document.activeElement === document.querySelector('.tabbar .tab-search')"))
    # 글을 쓰는 칸 안에서는 / 글자 그대로
    pg.evaluate("(() => { const i = document.createElement('input'); i.id = 'tmp-input'; document.getElementById('app').prepend(i); i.focus(); })()")
    pg.keyboard.press('/')
    pg.wait_for_timeout(150)
    check('글을 쓰는 칸 안에서 / 를 누르면 검색이 아니라 / 글자', not pg.evaluate(OPEN) and pg.input_value('#tmp-input') == '/')
    pg.evaluate("document.getElementById('tmp-input').remove()")
    # 다른 창이 열려 있을 때
    if pg.locator('button[data-side=buy]').count() and not pg.locator('button[data-side=buy]').is_disabled():
        pg.click('button[data-side=buy]')
        pg.wait_for_selector('#sheet-root .sheet')
        pg.focus('#sheet-root .sheet button >> nth=0')
        pg.keyboard.press('/')
        pg.wait_for_timeout(150)
        check('사기 창이 열려 있으면 / 를 눌러도 검색 창으로 바뀌지 않음', not pg.evaluate(OPEN) and pg.locator('#sheet-root form[data-form="trade"]').count() == 1)
        pg.keyboard.press('Escape')
    # 업종 줄 누르기
    pg.click('.tabbar .tab-search')
    pg.wait_for_function(OPEN)
    pg.fill('#search-q', cat['name'])
    pg.click('#search-results a.row >> nth=0')
    pg.wait_for_url(re.compile(r'/c/' + re.escape(cat['key']) + r'/'))
    ready(pg)
    check('업종 줄을 누르면 그 업종 화면', '/c/' + cat['key'] in pg.url)
    pg.click('.tabbar .tab-search')
    pg.wait_for_function(OPEN)
    pg.fill('#search-q', 'ㅇ')  # 결과가 많은 검색어로 (업종·종목·더 있어요 글자까지)
    cs = pg.evaluate(CONTRAST)
    bad = [x for x in cs if x['ratio'] < 4.5]
    check(f'PC 검색 글자 대비 4.5:1 이상 (글자 {len(cs)}곳)', len(cs) > 20 and not bad, str(bad or cs[:3]))
    c.close()

    # ---------- 휴대폰 ----------
    c, pg = ctx(390, 844, mobile=True)
    start(pg, '휴대폰검색')
    pg.goto(base + '/')
    ready(pg)
    hs = pg.evaluate("""() => { const b = document.querySelector('.home-search').getBoundingClientRect(); const sec = document.querySelector('#app .sec').getBoundingClientRect();
      return { top: b.top, h: b.height, w: b.width, secTop: sec.top, tab: [...document.querySelectorAll('.tab-search')].some(e => e.getClientRects().length) }; }""")
    check('휴대폰 첫 화면: 맨 위에 검색 칸(높이 44px 이상), PC 막대의 검색 칸은 숨김', hs['top'] < hs['secTop'] and hs['h'] >= 44 and not hs['tab'], str(hs))
    pg.tap('.home-search')
    pg.wait_for_function(OPEN)
    sg = pg.evaluate("""() => { const s = document.querySelector('.search-sheet'); const b = s.getBoundingClientRect(); const i = document.getElementById('search-q');
      return { l: b.left, t: b.top, w: b.width, h: b.height, vw: innerWidth, vh: innerHeight, fs: parseFloat(getComputedStyle(i).fontSize), focus: document.activeElement === i,
        close: document.querySelector('.search-close').getBoundingClientRect().height }; }""")
    check('휴대폰 검색 창: 화면 전체, 검색 칸에 바로 초점', abs(sg['l']) < 1 and abs(sg['t']) < 1 and abs(sg['w'] - sg['vw']) < 1 and abs(sg['h'] - sg['vh']) < 1 and sg['focus'], str(sg))
    check('검색 칸 글씨 16px 이상 (아이폰이 화면을 확대하지 않게), 닫기 버튼 높이 44px', sg['fs'] >= 16 and sg['close'] >= 44, str(sg))
    pg.fill('#search-q', 'ㅇ')
    ov = pg.evaluate("(() => { const s = document.querySelector('.search-sheet'); return [s.scrollWidth, s.clientWidth, document.getElementById('search-results').scrollWidth, document.getElementById('search-results').clientWidth]; })()")
    check('휴대폰 결과: 가로로 넘치지 않음', ov[0] <= ov[1] and ov[2] <= ov[3], str(ov))
    cs = pg.evaluate(CONTRAST)
    bad = [x for x in cs if x['ratio'] < 4.5]
    check(f'휴대폰 검색 글자 대비 4.5:1 이상 (글자 {len(cs)}곳)', len(cs) > 20 and not bad, str(bad or cs[:3]))
    pg.click('.search-close')
    pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    check("'닫기'로 닫으면 첫 화면 검색 칸으로 초점이 돌아감", pg.evaluate("document.activeElement === document.querySelector('.home-search')"))
    for label, href in (('업종', base + '/c/' + cat['key'] + '/'), ('종목', None)):
        if href is None:
            pg.goto(base + '/c/' + cat['key'] + '/')
            ready(pg)
            href = pg.evaluate(r"""() => [...document.querySelectorAll('#app a.row')].map(a => a.href).find(h => /\/c\/[^/]+\/[^/]+\/$/.test(new URL(h).pathname))""")
        pg.goto(href)
        ready(pg)
        tb = pg.evaluate("""() => { const b = document.querySelector('.topbar .top-search'); if (!b) return null; const r = b.getBoundingClientRect();
          return { w: r.width, h: r.height, label: b.getAttribute('aria-label'), last: b === b.parentElement.lastElementChild, right: innerWidth - r.right, sw: document.documentElement.scrollWidth, vw: document.documentElement.clientWidth }; }""")
        check(f'휴대폰 {label} 화면: 제목 줄 오른쪽 끝에 돋보기(44px, 이름표), 넘침 없음', tb and tb['w'] >= 40 and tb['h'] >= 40 and tb['label'] == '종목 검색' and tb['last'] and tb['right'] < 12 and tb['sw'] <= tb['vw'], str(tb))
        pg.tap('.topbar .top-search')
        pg.wait_for_function(OPEN)
        pg.keyboard.press('Escape')
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    c.close()

    # 둘러보는 사람(시작 전) 휴대폰: 소개 아래에 검색 칸, 검색도 됨
    c, pg = ctx(390, 844, mobile=True)
    pg.goto(base + '/' + PV)
    ready(pg)
    pg.wait_for_timeout(400)
    if pg.locator('#sheet-root .tour-sheet').count():
        pg.keyboard.press('Escape')
        pg.wait_for_function("!document.querySelector('#sheet-root .sheet')")
    gs = pg.evaluate("(() => { const i = document.querySelector('.intro').getBoundingClientRect(); const s = document.querySelector('.home-search').getBoundingClientRect(); return [i.bottom, s.top]; })()")
    check('시작 전 첫 화면: 맨 위에 돋보기, 브랜드 주식 목록 아래에 검색 칸', gs[1] >= gs[0] and pg.locator('.intro .top-search').is_visible(), str(gs))
    pg.tap('.home-search')
    pg.wait_for_function(OPEN)
    pg.fill('#search-q', tname)
    check('시작 전에도 검색 결과가 나옴', pg.evaluate(ROWS)[0]['name'] == tname)
    FIND = "(id) => { const [c, s] = id.split(':'); return [...document.querySelectorAll('#search-results a.row')].findIndex((a) => { const p = decodeURIComponent(a.pathname); return p.includes('/c/' + c + '/') && p.split('/').filter(Boolean).length >= 3; }); }"
    # 이번 주 테마주로 소개하지 않는 업종의 종목도 찾아서 바로 살 수 있음
    quiet = pg.evaluate("""() => { const D = window.MARKET_DATA, L = D.weeks.length - 1, on = D.themes[D.weeks[L]] || [];
      const s = D.stocks.find((x) => x.ranks[L] === 1 && !on.includes(x.cat) && D.categories.find((c) => c.key === x.cat).kind === 'theme'); return { name: s.name, id: s.id }; }""")
    pg.fill('#search-q', quiet['name'])
    pg.wait_for_timeout(200)
    row = pg.locator('#search-results a.row').nth(max(pg.evaluate(FIND, quiet['id']), 0))
    check(f"테마주로 소개하지 않는 업종의 종목({quiet['name']})도 찾기 결과에 값이 나옴", '원' in row.inner_text() and '측정 없음' not in row.inner_text(), row.inner_text())
    row.tap()
    pg.wait_for_selector('.cta-bar')
    ready(pg)
    check('그 종목 화면에 [사기]가 있음', pg.locator('.cta-bar .btn.buy').count() == 1, pg.inner_text('.cta-bar'))
    pg.go_back()
    ready(pg)
    pg.tap('.home-search')
    pg.wait_for_function(OPEN)
    # 이번 주 GenRank.com 측정에 없는 업종의 종목: 결과 줄에서 미리 알리고, 종목 화면은 까닭과 지금 살 수 있는 업종으로 가는 버튼을 보임 (막다른 길이 아님)
    shut = pg.evaluate("""() => { const D = window.MARKET_DATA, L = D.weeks.length - 1;
      const top = (s) => s.ranks.filter((r) => r != null).pop();
      const s = D.stocks.find((x) => !D.totals[x.cat][L] && top(x) === 1); return s ? { name: s.name, id: s.id } : null; }""")
    if shut:
        pg.fill('#search-q', shut['name'])
        pg.wait_for_timeout(200)
        i = pg.evaluate(FIND, shut['id'])
        row = pg.locator('#search-results a.row').nth(max(i, 0))
        check(f"측정이 없는 업종의 종목({shut['name']})은 찾기 결과에서 '이번 주 측정 없음'이라고 미리 알림", i >= 0 and '이번 주 측정 없음' in row.inner_text(), row.inner_text())
        row.tap()
        pg.wait_for_selector('.cta-bar')
        ready(pg)
        bar = pg.inner_text('.cta-bar')
        check('그 종목 화면: 지난 값이 보이고, 살 수 없는 까닭과 [살 수 있는 업종 보기]', '살 수 없어요' in bar and '살 수 있는 업종 보기' in bar and pg.locator('.cta-bar .btn.buy').count() == 0 and '원' in pg.inner_text('#big-price'), bar)
        pg.tap('.cta-bar a.btn')
        pg.wait_for_url(re.compile(r'#cats$'))
        ready(pg)
        pg.wait_for_timeout(700)
        top = pg.evaluate("document.querySelector('#cats').getBoundingClientRect().top")
        check(f'누르면 첫 화면의 업종 목록이 바로 보임 (위에서 {top:.0f}px)', -4 <= top < 300)
    c.close()

    check('페이지 오류·끊긴 요청 없음', not errs, str(errs[:3]))
    br.close()

fails = [n for n, ok in results if not ok]
print(f"\n{ENGINE} {'server' if SERVER else 'preview'}: {len(results) - len(fails)}/{len(results)}")
print('결과: 모두 통과' if not fails else f'결과: 실패 {len(fails)}개')
for n in fails:
    print('  실패:', n)
sys.exit(1 if fails else 0)
