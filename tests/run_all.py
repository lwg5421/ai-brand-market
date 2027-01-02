"""시험 14개(e2e는 넷으로 나눠 17개로)를 한 번에: python tests/run_all.py [이름 …]   (예: python tests/run_all.py e2e mobile)

사이트(_site)를 한 번만 만들고 모든 시험이 그 폴더를 읽기만 합니다(SITE_BUILT=1이면 build_site.mjs가 다시 만들지 않음).
화면 시험은 서버 주소(포트)를 저마다 비어 있는 것으로 받아 서로 부딪히지 않으므로 네 개씩 함께 돌립니다.
브랜드 주식은 일요일에 쉬므로, 사기 창이 필요한 시험은 브라우저 시계를 데이터 마지막 주 다음 토요일 밤 9시로 옮겨 돌립니다.
(trade_check는 시계를 스스로 옮기는 항목이 있어 화~토요일에는 실제 시계로 돌립니다.)
기록은 tests/logs/에 남고, 하나라도 실패하면 1로 끝납니다.
"""
import concurrent.futures
import datetime
import json
import os
import pathlib
import re
import subprocess
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
LOGS = ROOT / 'tests' / 'logs'
KST = datetime.timezone(datetime.timedelta(hours=9))


def at_clock(target, iso):
    """시험 파일은 그대로 두고 브라우저 시계만 옮겨서 돌림"""
    import runpy
    from playwright.sync_api import Browser
    from playwright.sync_api._generated import Clock
    # 시험이 page.clock.install(time=…)로 시계를 직접 걸면(window.__pwClock) 옮기지 않음. 둘이 겹치면 시간이 두 번 더해짐
    fake = """(() => { const off = Date.parse('%s') - Date.now(); const R = Date; const sh = () => (window.__pwClock ? 0 : off);
      class D extends R { constructor(...a) { super(...(a.length ? a : [R.now() + sh()])); } static now() { return R.now() + sh(); } }
      window.Date = D; })();""" % iso
    new_context, new_page, install = Browser.new_context, Browser.new_page, Clock.install

    def with_clock(make):
        def f(self, *a, **k):
            x = make(self, *a, **k)
            x.add_init_script(fake)
            return x
        return f

    def install_at(self, *a, **k):
        if not a and k.get('time') is None:
            k['time'] = iso
        return install(self, *a, **k)
    Browser.new_context, Browser.new_page, Clock.install = with_clock(new_context), with_clock(new_page), install_at
    sys.argv = [target]
    runpy.run_path(target, run_name='__main__')


if len(sys.argv) == 4 and sys.argv[1] == '--at':
    at_clock(sys.argv[3], sys.argv[2])
    sys.exit(0)

market = (ROOT / 'data' / 'market.js').read_text(encoding='utf-8')
last = json.loads(re.search(r'"?weeks"?\s*:\s*(\[[^\]]*\])', market).group(1))[-1]
SAT = (datetime.date.fromisoformat(last) + datetime.timedelta(days=6)).isoformat() + 'T21:00:00+09:00'
closed = datetime.datetime.now(KST).weekday() in (6, 0)  # 일요일 휴장, 월요일은 새 결과를 받기 전일 수 있음

node = lambda f: ['node', '--test', f'tests/{f}.mjs']
py = lambda f, clock=False: [sys.executable, '-X', 'utf8', 'tests/run_all.py', '--at', SAT, f'tests/{f}.py'] if clock else [sys.executable, '-X', 'utf8', f'tests/{f}.py']
ALL = {
    # 화면 밀림과 첫 표시를 재는 mobile은 컴퓨터가 덜 바쁠 때 (금방 끝나는 시험들과 함께 맨 앞에서)
    'mobile': py('mobile_check'),
    'unit:server': ['node', '--test', 'server/test/core.test.mjs'], 'unit:quote': node('quote_unit'), 'unit:predict': node('predict_unit'),
    # 나머지는 오래 걸리는 것부터 넣어야 끝나는 시각이 고르게 맞음
    'panel': py('panel_check', True), 'trade': py('trade_check', closed), **{f'e2e:{k}': py('e2e_check') for k in (2, 3, 4, 1)}, 'practice': py('practice_check'),
    'state': py('state_check', True), 'watch': py('watch_check'), 'search': py('search_check', True),
    'readme': py('readme_check'),
    'unit:search': node('search_unit'), 'unit:chart': node('chart_unit'),
}
want = [n for w in sys.argv[1:] or ALL for n in ALL if n == w or n.startswith(w + ':')]  # 'e2e'라고 적으면 e2e:1~4 모두
bad = [w for w in sys.argv[1:] if not any(n == w or n.startswith(w + ':') for n in ALL)]
if bad:
    sys.exit(f"없는 시험: {', '.join(bad)} (있는 것: {', '.join(ALL)})")

env = {k: v for k, v in os.environ.items() if k != 'GENRANK_API_KEY'}  # 시험은 API 키를 쓰지 않음
env['PYTHONIOENCODING'] = 'utf-8'
LOGS.mkdir(exist_ok=True)
t0 = time.time()
build = subprocess.run(['node', 'tools/build_site.mjs'], cwd=ROOT, env=env, capture_output=True, text=True, encoding='utf-8')
print(f"{'통과' if build.returncode == 0 else '실패'}  사이트 만들기 {time.time() - t0:.0f}초  {(build.stdout or build.stderr).strip().splitlines()[0]}", flush=True)
if build.returncode:
    sys.exit(build.stderr)
env['SITE_BUILT'] = '1'


def one(name):
    t = time.time()
    part = {'E2E_PART': name[4:]} if name.startswith('e2e:') else {}
    r = subprocess.run(ALL[name], cwd=ROOT, env={**env, **part}, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
    (LOGS / f"{name.replace(':', '_')}.log").write_text(r.stdout, encoding='utf-8')
    lines = [x for x in r.stdout.strip().splitlines() if x.strip()]
    fails = [x.strip() for x in lines if re.match(r'\s*(✗|✖|FAIL|실패 )', x)]
    tail = next((x for x in lines if x.startswith('# pass') or x.startswith('ℹ pass')), lines[-1] if lines else '')
    print(f"{'통과' if r.returncode == 0 else '실패'}  {name}  {time.time() - t:.0f}초  {tail.strip()[:120]}", flush=True)
    for x in fails[:8]:
        print('        ' + x[:220], flush=True)
    return r.returncode == 0


with concurrent.futures.ThreadPoolExecutor(4) as pool:
    ok = list(pool.map(one, want))
print(f"{sum(ok)}/{len(ok)} 통과, {time.time() - t0:.0f}초 (토요일 시계 {SAT})")
sys.exit(0 if all(ok) else 1)
