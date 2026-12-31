"""가상 참가자 100명이 저마다 다른 크기의 기기로 사이트를 처음 여는 시험.

    python tests/visit100.py            # _site/를 만들고 100명을 네 줄로 나눠 봄 (바쁘지 않은 컴퓨터에서 3분쯤)
    python tests/visit100.py 20         # 앞 20명만
    SITE_BUILT=1 python tests/visit100.py   # 이미 만든 _site/를 그대로 씀

사람이 아니라 브라우저를 움직이는 프로그램입니다. 누가 무엇을 샀는지는 tools/play100.mjs가 정한 100명과 같습니다.
한 사람이 하는 일:
  1. 첫 화면을 엶 (2배 느린 휴대폰·4G). 스크롤하지 않고 보이는 보기 하나를 눌러 삼
  2. 저마다 하고 싶은 일 하나 (다른 보기로 바꾸기, 검색해서 주식 사기, 친구와 내기, 오늘의 5문제, 옮는 답, 지수 선물, 질문 페이지, 업종에서 주식 사기)
  3. 다음 월요일에 다시 엶. 모의시험에서 그 주에 산 답이 있으면 결과 창의 숫자가 맞는지, 한 번 눌러 다음 주 보기로 가는지
화면마다 넘침·잘림·겹침, 누르는 곳, 글자 크기, 명암비를 잽니다 (재는 스크립트는 tests/mobile_check.py와 같은 것).
100명을 다 돌리면 첫 줄이 README.md에 적은 줄과 같은지도 봅니다.
필요: pip install playwright
"""
import collections
import datetime
import functools
import gzip
import http.server
import json
import os
import pathlib
import random
import re
import subprocess
import sys
import tempfile
import threading
import urllib.parse

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / '_site'
PROBE = re.search(r'PROBE = r"""(.*?)"""', (ROOT / 'tests' / 'mobile_check.py').read_text(encoding='utf-8'), re.S).group(1)
DATA = json.loads(re.search(r'window\.MARKET_DATA = (.*);\s*$', (ROOT / 'data' / 'market.js').read_text(encoding='utf-8'), re.S).group(1))
WEEK = DATA['weeks'][-1]
READY = "document.documentElement.dataset.ready === '1'"

# 많이 쓰는 화면 크기 25가지 (주소창을 뺀 높이, 화소 배율). 한 바퀴 돌 때마다 폭과 높이를 조금씩 바꿔 100가지가 됩니다.
DEVICES = [(320, 568, 2), (360, 560, 3), (360, 640, 3), (360, 680, 3), (360, 740, 3), (375, 553, 2), (375, 667, 2), (375, 700, 3),
           (384, 700, 2.6), (390, 664, 3), (390, 844, 3), (393, 727, 2.75), (402, 760, 3), (412, 732, 2.6), (412, 820, 2.6),
           (430, 800, 3), (440, 840, 3), (600, 900, 2), (768, 954, 2), (820, 1080, 2), (1024, 700, 1), (1280, 640, 1.5),
           (1366, 650, 1), (1536, 730, 1.25), (1920, 950, 1)]
GOALS = ['다른 보기로 바꾸기', '검색해서 주식 사기', '친구와 내기', '오늘의 5문제', '옮는 답에서 사기', '지수 선물', '질문 페이지에서 사기', '업종에서 골라 주식 사기']

CLOCK = """(() => { const off = Date.parse('%s') - Date.now(); const R = Date;
  class X extends R { constructor(...a) { super(...(a.length ? a : [R.now() + off])); } static now() { return R.now() + off; } }
  window.Date = X; })();"""
WATCH = """window.__cls = 0; window.__lcp = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });"""
# 글자가 칸에서 잘린 곳, 버튼끼리 겹친 곳
BROKEN = r"""() => { const out = [];
  const shown = (e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 2 && r.height > 2 && c.visibility !== 'hidden' && !e.closest('[hidden], [aria-hidden=true], svg'); };
  const word = (e) => e.textContent.trim().slice(0, 16);
  for (const e of document.querySelectorAll('main *, .tabbar *')) {
    if (!shown(e) || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const c = getComputedStyle(e);
    if (e.scrollWidth > e.clientWidth + 2 && ['hidden', 'clip'].includes(c.overflowX) && c.textOverflow !== 'ellipsis' && c.display !== 'inline') out.push('잘림 ' + word(e)); }
  const b = [...document.querySelectorAll('main button, main a.btn')].filter((e) => shown(e) && word(e) && !e.closest('.cta-bar')).map((e) => [e, e.getBoundingClientRect()]);
  for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) { const [a, p] = b[i], [d, q] = b[j];
    if (a.contains(d) || d.contains(a)) continue;
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 3 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3) out.push('겹침 ' + word(a) + '/' + word(d)); }
  return out; }"""
# 스크롤하지 않은 첫 화면: 질문이 다 보이는지, 다 보이는 보기 수, 전체 보기 수
SEE = """() => { const t = document.querySelector('.tabbar').getBoundingClientRect(); const end = t.height && t.top > innerHeight / 2 ? t.top : innerHeight;
  const o = [...document.querySelectorAll('.predict .pd-opt')].map((e) => e.getBoundingClientRect());
  return [document.querySelector('.predict .pd-ask').getBoundingClientRect().bottom <= end, o.filter((r) => r.bottom <= end + 1).length, o.length]; }"""


class Files(http.server.SimpleHTTPRequestHandler):
    """실제 배포처럼 글 파일은 gzip으로 냄"""
    protocol_version = 'HTTP/1.1'
    cache = {}

    def log_message(self, *a):
        pass

    def do_GET(self):
        f = pathlib.Path(self.translate_path(self.path))
        f = f / 'index.html' if f.is_dir() else f
        if not f.is_file():
            self.send_error(404)
            return
        text = f.suffix in ('.html', '.css', '.js', '.svg', '.json', '.webmanifest')
        if f not in self.cache:
            self.cache[f] = gzip.compress(f.read_bytes(), 6) if text else f.read_bytes()
        self.send_response(200)
        self.send_header('Content-Type', self.guess_type(str(f)))
        self.send_header('Content-Length', str(len(self.cache[f])))
        if text:
            self.send_header('Content-Encoding', 'gzip')
        self.end_headers()
        try:
            self.wfile.write(self.cache[f])
        except OSError:
            pass


class Server(http.server.ThreadingHTTPServer):
    request_queue_size = 128
    daemon_threads = True


class Visitor:
    def __init__(self, browser, url, player):
        self.url, self.i, self.player = url, player['no'] - 1, player
        i, turn = self.i, self.i // len(DEVICES)
        w, h, dpr = DEVICES[i % len(DEVICES)]
        w += ([0, 3, 0, 7] if w > 600 else [0, 0, 8, 15] if w >= 360 else [0, 0, 5, 2])[turn]
        h += [0, 24, -16, 40][turn]
        self.touch, self.rnd = w < 1000, random.Random(20261231 + i)
        self.r = {'no': i + 1, 'w': w, 'h': h, 'style': player['style'], 'goal': GOALS[i % 8], 'screens': [], 'err': [], 'taps': 0}
        self.ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=dpr, is_mobile=self.touch, has_touch=self.touch,
                                       locale='ko-KR', timezone_id='Asia/Seoul', reduced_motion='reduce' if i % 9 == 0 else 'no-preference')
        self.ctx.set_default_timeout(20000)
        day = datetime.date.fromisoformat(WEEK) + datetime.timedelta(days=1 + i % 6)
        self.ctx.add_init_script(CLOCK % f'{day}T{8 + i % 14:02d}:{i % 60:02d}:00+09:00')
        self.ctx.add_init_script(WATCH)
        self.g = self.ctx.new_page()
        self.g.on('pageerror', lambda e: self.r['err'].append(str(e)[:150]))
        self.g.on('console', lambda m: self.r['err'].append(m.text[:150]) if m.type == 'error' else None)

    # ---------- 손 ----------
    def tap(self, what):
        el = self.g.locator(what).first if isinstance(what, str) else what
        self.r['taps'] += 1
        (el.tap if self.touch else el.click)()

    def go(self, path=''):
        self.g.goto(self.url + path)
        self.g.wait_for_function(READY)

    def picks(self):
        return json.loads(self.g.evaluate("localStorage.getItem('abm.predict')") or '{"picks": []}')['picks']

    def look(self, name, page=None):
        g = page or self.g
        m = g.evaluate(PROBE)
        self.r['screens'].append({'name': name, 'over': m['over'], 'broken': g.evaluate(BROKEN)[:4],
                                  'tap': min([min(t['w'], t['h']) for t in m['taps']] or [99]), 'font': min([t['size'] for t in m['text']] or [99]),
                                  'dim': [f"{t['t']} {t['ratio']}" for t in m['text'] if t['ratio'] < t['need']][:3]})

    def buy_stock(self):
        self.tap('.cta-bar a.btn, .cta-bar button[data-side=buy]')
        self.g.wait_for_selector('.tour-sheet, #amt')
        if self.g.locator('.tour-sheet').count():
            self.tap('button[form=start-form]')
        self.g.wait_for_selector('#amt')
        self.tap('.sheet button:has-text("10%")')
        self.g.wait_for_timeout(150)
        self.tap('#trade-go')
        self.g.wait_for_function("() => !document.querySelector('#trade-go') || /샀/.test(document.body.innerText)", timeout=8000)
        self.r['stockTaps'] = self.r['taps']
        return '"side":"buy"' in self.g.evaluate('JSON.stringify(Object.values(localStorage))').replace('\\', '')

    # ---------- 1. 첫 화면 ----------
    def first(self):
        net = self.ctx.new_cdp_session(self.g)
        net.send('Network.enable')
        net.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 60, 'downloadThroughput': 9e6 / 8, 'uploadThroughput': 3e6 / 8})
        net.send('Emulation.setCPUThrottlingRate', {'rate': 2})
        self.go()
        self.g.wait_for_timeout(500)
        self.r['lcp'], self.r['cls'] = self.g.evaluate('[Math.round(__lcp), __cls]')
        net.send('Emulation.setCPUThrottlingRate', {'rate': 1})
        net.send('Network.emulateNetworkConditions', {'offline': False, 'latency': 0, 'downloadThroughput': -1, 'uploadThroughput': -1})
        asked, seen, total = self.r['see'] = self.g.evaluate(SEE)
        self.look('첫 화면')
        self.at = self.i % max(1, seen)
        self.tap(self.g.locator('.predict .pd-opt').nth(self.at))
        self.g.wait_for_timeout(250)
        self.r['first'], self.r['firstTaps'], self.r['taps'] = asked and seen >= 1 and len(self.picks()) == 1, self.r['taps'], 0

    # ---------- 2. 하고 싶은 일 하나 ----------
    def change(self):
        self.tap(self.g.locator('.predict .pd-opt').nth((self.at + 1) % self.r['see'][2]))
        self.g.wait_for_timeout(250)
        return len(self.picks()) == 1

    def search_stock(self):
        want = self.rnd.choice([s for s in DATA['stocks'] if s['ranks'][-1] and s['ranks'][-1] <= 5 and '(' not in s['name']])
        self.r['want'] = want['name']
        self.tap('[data-action=search]:visible')
        self.g.locator('input:visible').first.fill(want['name'][:6])
        self.g.wait_for_selector('#search-results a.row')
        row = self.g.locator(f"#search-results a.row[href*='/{urllib.parse.quote(want['slug'])}/']").first
        self.r['resting'] = '이번 주 쉬는 테마' in row.inner_text()
        self.tap(row)
        self.g.wait_for_selector('#big-price')
        self.g.wait_for_function(READY)
        self.look('종목')
        if not self.r['resting']:
            return self.buy_stock()
        # 이번 주 쉬는 테마의 종목이면 살 수 없습니다. 화면이 권하는 대로 열린 업종에서 다른 종목을 삽니다(하려던 일은 못 한 것으로 셈).
        self.tap('.cta-bar a.btn')
        self.g.wait_for_url('**/#cats')
        self.g.wait_for_function(READY)
        self.g.wait_for_timeout(400)
        self.tap('#cats a.row')
        self.g.wait_for_url('**/c/**')
        self.g.wait_for_function(READY)
        self.r['swapped'] = self.pick_from_category() and self.buy_stock()
        return False

    def duel(self):
        self.g.evaluate("navigator.share = undefined; Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); } } })")
        self.tap('.predict [data-action=pd-share]')
        self.g.wait_for_timeout(500)
        sent = re.search(r'https?://\S+', self.g.evaluate("window.__copied || ''")).group(0)
        friend = self.ctx.new_page()
        friend.goto(self.url + sent.split('/', 3)[3].replace('ai-brand-market/', ''))
        friend.wait_for_function(READY)
        ok = '친구' in friend.inner_text('main')
        self.look('내기 링크', friend)
        friend.close()
        return ok

    def quiz(self):
        self.tap('[data-action=pd-try]')
        for k in range(5):
            opt = self.g.locator('.pdt-sheet [data-action=pdt-pick]')
            opt.first.wait_for()
            self.tap(opt.nth((self.i + k) % opt.count()))
            self.g.wait_for_selector('.pdt-sheet .pdt-said')
            if k < 4:
                self.tap('.pdt-sheet .btn:has-text("다음")')
                self.g.wait_for_selector('.pdt-sheet .pdt-said', state='detached')
        self.tap('.pdt-sheet .btn')
        self.g.wait_for_selector('.pdt-sum')
        self.r['quiz'] = self.g.inner_text('.pdt-sum').split('\n')[0]
        return '5문제' in self.r['quiz']

    def spread(self):
        self.go('spread/')
        self.look('옮는 답')
        opt = self.g.locator('main [data-action=pick]')
        self.tap(opt.nth(self.i % min(5, opt.count())))
        self.g.wait_for_timeout(300)
        return len(self.picks()) == 2

    def index_future(self):
        self.go('vix/')
        self.look('지수')
        self.tap(f"#ai-vix [data-action=vix-pick][data-k={['up', 'down'][self.i // 8 % 2]}]")
        self.g.wait_for_timeout(250)
        return len(json.loads(self.g.evaluate("localStorage.getItem('abm.vix')"))['picks']) == 1

    def question(self):
        q = self.rnd.choice([q for q in DATA['questions'] if q.get('first')])
        self.go(f"q/{q['slug']}/")
        self.look('질문')
        opt = self.g.locator('#predict .pd-opt')
        self.tap(opt.nth(self.i % opt.count()))
        self.g.wait_for_timeout(300)
        return any(p['s'] == q['slug'] for p in self.picks())

    def pick_from_category(self):
        rows = self.g.locator('main a.row:visible')
        at = [k for k in range(rows.count()) if re.search(r'c/[^/]+/[^/]+/(index\.html)?$', rows.nth(k).evaluate('(e) => e.href'))]
        self.tap(rows.nth(self.rnd.choice(at[:8])))
        self.g.wait_for_selector('#big-price')
        self.g.wait_for_function(READY)
        return True

    def category_stock(self):
        self.r['taps'] += 1  # 첫 화면에서 업종 줄을 누른 것
        self.go(f"c/{self.rnd.choice([c['key'] for c in DATA['categories'] if c['kind'] != 'theme'])}/")
        self.look('업종')
        self.pick_from_category()
        return self.buy_stock()

    # ---------- 3. 다음 월요일 ----------
    def monday(self):
        keep, mine = self.picks(), [k for k in self.player['picks'] if k['w'] == WEEK]
        if not mine:
            self.go()
            self.r['kept'] = len(self.picks()) == len(keep)
            return
        old = [{'s': k['s'], 'm': k['m'], 'w': WEEK, 'k': k['k'], 'n': k['n'], 'px': k['px'], 'o': k['o'], 'at': WEEK + 'T00:00:00Z'} for k in mine]
        self.go()
        self.g.evaluate("(s) => localStorage.setItem('abm.predict', s)", json.dumps({'v': 1, 'picks': old + keep}))
        self.g.reload()
        self.g.wait_for_function(READY)
        self.g.wait_for_selector('.sheet .rv-pd')
        self.g.wait_for_timeout(300)
        text = ' '.join(self.g.inner_text('.sheet .reveal').split())
        real = [k for k in mine if not k['void']]
        win, pnl = sum(k['got'] > 0 for k in real), round(sum(k['got'] - k['px'] for k in real))
        self.r['monday'] = f'{len(real)}개 중 {win}개' in text and f'{abs(pnl):,}원' in text
        self.tap('.sheet [data-rv=next]')
        self.g.wait_for_url('**/q/**')
        self.g.wait_for_function(READY)
        self.r['next'] = self.g.locator('#predict .pd-opt').count() >= 2
        self.go()
        self.g.wait_for_timeout(200)
        self.r['once'] = self.g.locator('.sheet .reveal').count() == 0
        self.r['kept'] = len(self.picks()) == len(mine) + len(keep)

    def visit(self):
        todo = [self.change, self.search_stock, self.duel, self.quiz, self.spread, self.index_future, self.question, self.category_stock]
        try:
            self.first()
            self.r['done'] = bool(todo[self.i % 8]())
            self.monday()
        except Exception as e:  # 한 사람이 막혀도 나머지는 계속
            self.r['fail'] = str(e)[:300]
        self.ctx.close()
        return self.r


def meet(browser, url, player):
    r = Visitor(browser, url, player).visit()
    if 'see' in r or 'Timeout' not in r.get('fail', ''):
        return r
    # 첫 화면이 뜨기도 전에 시간이 다 됨: 컴퓨터가 바쁠 때 생기므로 한 번만 다시 열고, 몇 명이 그랬는지 결과에 적음
    return {**Visitor(browser, url, player).visit(), 'again': True}


def worker(plan, out, a, b):
    server = Server(('127.0.0.1', 0), functools.partial(Files, directory=str(SITE)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    players = json.loads(pathlib.Path(plan).read_text(encoding='utf-8'))['public'][a:b]
    with sync_playwright() as p:
        browser = p.chromium.launch()
        res = [meet(browser, f'http://127.0.0.1:{server.server_address[1]}/', x) for x in players]
        browser.close()
    pathlib.Path(out).write_text(json.dumps(res, ensure_ascii=False), encoding='utf-8')


def mid(v, q=0.5):
    v = sorted(v)
    return v[min(len(v) - 1, int(len(v) * q))] if v else None


def report(R):
    n, screens = len(R), [(r, s) for r in R for s in r['screens']]
    saw = [r for r in R if 'see' in r]
    broken = [(r['no'], s['name'], s['over'], s['broken']) for r, s in screens if s['over'] > 0 or s['broken']]
    mon = [r for r in R if 'monday' in r]
    undone = [(r['no'], r['goal'], r.get('want', ''), '쉬는 테마라 다른 종목을 삼' if r.get('swapped') else r.get('fail', '')[:120]) for r in R if not r.get('done')]
    line = (f"가상 참가자 {n}명(화면 크기 {len({(r['w'], r['h']) for r in R})}가지): 첫 화면에서 스크롤 없이 한 번 눌러 산 사람 {sum(bool(r.get('first')) and r['firstTaps'] == 1 for r in R)}명, "
            f"화면 {len(screens)}장 중 넘침·잘림·겹침 {len(broken)}장, 누르는 곳 가장 작은 변 {min(s['tap'] for _, s in screens)}px, 가장 작은 글자 {min(s['font'] for _, s in screens):g}px, 화면 오류 {sum(len(r['err']) for r in R)}건")
    print(line)
    print(f"  질문과 보기 2개 이상이 스크롤 없이 보임 {sum(r['see'][0] and r['see'][1] >= 2 for r in saw)}명, 보기 4개 모두 {sum(r['see'][1] >= min(4, r['see'][2]) for r in saw)}명, "
          f"화면 밀림 최대 {max(r['cls'] for r in saw):.3f}, 명암비 모자란 글자 {sum(len(s['dim']) for _, s in screens)}곳")
    print(f"  첫 화면이 뜨는 시간(2배 느린 휴대폰·4G, 여럿이 함께 돌아 실제보다 느림): 가운데값 {mid([r['lcp'] for r in saw]) / 1000:.1f}초. "
          f"20초 안에 안 열려 다시 연 사람 {sum(bool(r.get('again')) for r in R)}명, 끝내 못 연 사람 {n - len(saw)}명")
    print(f"  하려던 일을 마친 사람 {n - len(undone)}명. 못 마친 사람: {undone or '없음'}")
    print(f"  주식을 처음 사기까지 누른 수(가운데값) {mid([r['stockTaps'] for r in R if r.get('done') and r.get('stockTaps')])}번, 오늘의 5문제 {dict(collections.Counter(r['quiz'] for r in R if r.get('quiz')))}")
    print(f"  월요일 결과: {len(mon)}명 가운데 숫자가 맞음 {sum(r['monday'] for r in mon)}명, 한 번 눌러 다음 주 보기로 {sum(r['next'] for r in mon)}명, 결과 창이 한 번만 뜸 {sum(r['once'] for r in mon)}명, 예측 기록이 남음 {sum(bool(r.get('kept')) for r in R)}/{n}명")
    for x in broken[:8]:
        print('  깨진 화면', x)
    stuck = [u for u in undone if u[3] != '쉬는 테마라 다른 종목을 삼']
    if n == 100 and line not in (ROOT / 'README.md').read_text(encoding='utf-8').split('\n'):
        print('  README.md의 가상 참가자 줄이 위 첫 줄과 다름')
        return False
    return not broken and not stuck and all(r.get('first') and r.get('kept') and not r['err'] for r in R) and all(r['monday'] and r['next'] and r['once'] for r in mon)


def main():
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 100
    env = {k: v for k, v in os.environ.items() if k != 'GENRANK_API_KEY'}
    if os.environ.get('SITE_BUILT') != '1':
        subprocess.run(['node', str(ROOT / 'tools' / 'build_site.mjs')], check=True, stdout=subprocess.DEVNULL, env=env)
    tmp = pathlib.Path(tempfile.mkdtemp(prefix='visit100-'))
    subprocess.run(['node', str(ROOT / 'tools' / 'play100.mjs'), '--json', str(tmp / 'plan.json')], check=True, stdout=subprocess.DEVNULL, env=env)
    lanes = [(k * n // 4, (k + 1) * n // 4) for k in range(4)]
    procs = [subprocess.Popen([sys.executable, '-X', 'utf8', __file__, 'worker', str(tmp / 'plan.json'), str(tmp / f'{a}.json'), str(a), str(b)], env=env) for a, b in lanes if b > a]
    if any([p.wait() for p in procs]):
        sys.exit('참가자를 보낸 프로그램이 멈췄습니다')
    R = [r for a, b in lanes if b > a for r in json.loads((tmp / f'{a}.json').read_text(encoding='utf-8'))]
    if '--json' in sys.argv:
        pathlib.Path(sys.argv[sys.argv.index('--json') + 1]).write_text(json.dumps(R, ensure_ascii=False), encoding='utf-8')
    ok = report(R)
    print('결과:', '모두 통과' if ok else '고칠 것이 있음')
    sys.exit(0 if ok else 1)


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == 'worker':
        worker(sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]))
    else:
        main()
