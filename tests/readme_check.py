"""README가 가리키는 코드 줄, 만든 페이지 제목, 근거 링크, 시험 출력이 실제와 같은지 확인합니다.

    python tests/readme_check.py

코드를 고치면 줄 번호가 밀립니다. README의 근거가 틀린 줄을 가리키지 않게 이 점검이 잡습니다.
  1. `파일` N행 `글자`: 그 파일 N행에 그 글자가 있음 (같은 줄에서 파일 이름을 다시 안 적으면 앞 파일)
  2. ```css 칸의 'N  선택자 { 속성: 값 }': css/app.css N행 근처에 같은 선택자와 같은 속성·값이 있음
  3. ```js 칸: 바로 앞에 적은 파일에 같은 줄이 있음 (… 로 줄인 줄과 // 설명은 빼고)
     '// 파일' 줄은 그 아래 줄의 파일을 바꾸고, 'N  코드' 줄은 그 파일 N행에 코드가 그대로 있음 ('…'은 줄인 자리, 나머지 조각은 순서대로)
  3-1. ```sh 칸: 'npm run 이름'은 package.json scripts에 있고, 'node 파일'·'python 파일'의 파일이 저장소에 있음
  4. ```text 칸의 '/주소/  제목': node tools/build_site.mjs 로 만든 _site 의 그 페이지 <title>과 같음
  5. ```html 칸: 만든 페이지 어딘가에 글자 그대로 있음
  6. ```text 칸의 '통과  이름': tests/ 의 점검 이름과 같음
  7. '첫 화면 HTML에 N개(넘게)': 만든 첫 화면(_site/index.html)의 GenRank.com 링크 수와 같음(넘음)
  8. 데이터 숫자: node tools/readme_numbers.mjs 가 지금 데이터로 쓴 문장과 README에서 같은 모양인 문장이 모두 같음
     (새 주 데이터를 받은 뒤 돌리면 고칠 문장과 새 문장이 나옴)
  9. '업종·종목·질문 N개', '`sitemap.xml`에 N개': 만든 _site의 페이지 수, sitemap 주소 수와 같음
 10. 표의 '| [`/주소/`](…) | 제목 | `og:image` |': 만든 페이지 <title>, og:image와 같음. '`/주소/`의 description: …'은 그 페이지 설명과 같음
 11. '원문 페이지 링크 N개(업종 a, 질문 b, 브랜드 c)': 첫 화면의 GenRank.com 업종·질문·브랜드 링크 수. '`og:image`(N개)': 그린 공유 그림 수.
     '근거 줄(`srcLine`, 화면 N곳)': js/views.js와 js/app.js에서 srcLine을 부르는 곳의 수
 12. '빈 결과, 느린 응답, API 오류일 때 화면 글' 표의 글이 js/app.js, js/views.js, tools/build_site.mjs에 그대로 있음 ('…'은 그 자리에 들어가는 값)
"""
import html
import json
import pathlib
import re
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SITE = ROOT / '_site'
results = []


def check(ok, name, detail=''):
    results.append(bool(ok))
    print(('  통과  ' if ok else '  실패  ') + name + ('' if ok else f'  [{detail}]'))


def lines_of(rel):
    p = ROOT / rel
    return p.read_text(encoding='utf-8').splitlines() if p.is_file() else None


def norm(t):
    return re.sub(r'\s+', ' ', t).strip().rstrip(';').strip()


readme = (ROOT / 'README.md').read_text(encoding='utf-8')
subprocess.run(['node', str(ROOT / 'tools' / 'build_site.mjs')], check=True, stdout=subprocess.DEVNULL)

# 코드 칸(```)과 글 줄을 나눔. 글 줄에서 마지막으로 적은 파일을 코드 칸에 넘깁니다.
PATH = r'`((?:[\w-]+/)*[\w-]+\.(?:mjs|js|css|py))`'
blocks, text_lines, last_path = [], [], None
cur = None
for line in readme.splitlines():
    fence = re.match(r'\s*```(\w*)\s*$', line)
    if fence and cur is None:
        cur = {'lang': fence.group(1), 'lines': [], 'path': last_path}
        continue
    if fence and cur is not None:
        blocks.append(cur)
        cur = None
        continue
    if cur is not None:
        cur['lines'].append(line.strip())
        continue
    text_lines.append(line)
    found = re.findall(PATH, line)
    if found:
        last_path = found[-1]

# 1. `파일` N행 `글자`
refs = 0
for line in text_lines:
    path = None
    for m in re.finditer(PATH + r'|((?:\d+·)*\d+)행(?:\(\s*|\s+)?(`[^`]+`)?', line):
        if m.group(1):
            path = m.group(1)
            continue
        refs += 1
        if '·' in m.group(2):
            check(False, f'{path} {m.group(2)}행: 줄마다 `글자`를 따로 적음', line.strip()[:80])
            continue
        n, tok = int(m.group(2)), (m.group(3) or '').strip('`')
        src = lines_of(path) if path else None
        where = f'{path} {n}행'
        if not tok:
            check(False, f'{where}: 무엇을 가리키는지 `글자`를 같이 적음', line.strip()[:80])
        elif src is None:
            check(False, f'{where} `{tok}`: 파일이 있음', path)
        else:
            check(n <= len(src) and tok in src[n - 1], f'{where} `{tok}`', src[n - 1].strip()[:90] if n <= len(src) else '줄 없음')

# 2. css 칸
css = lines_of('css/app.css')
for b in (b for b in blocks if b['lang'] == 'css'):
    for row in b['lines']:
        m = re.match(r'(\d+)(?:~(\d+))?\s+(.+)$', row)
        if not m:
            continue
        a, z, body = int(m.group(1)), int(m.group(2) or m.group(1)), m.group(3)
        near = [norm(x) for x in css[max(0, a - 5):z + 10]]
        sel = norm(body.split('{')[0]) if '{' in body else ''
        decls = re.findall(r'(--?[\w-]+|[a-z][\w-]*)\s*:\s*([^;{}]+)', body.split('{', 1)[1] if '{' in body else body)
        ok_sel = not sel or any(x.startswith(sel) for x in (norm(y) for y in css[max(0, a - 5):a]))
        missing = [f'{k}: {norm(v)}' for k, v in decls if not any(f'{k}: {norm(v)}' in x for x in near)]
        check(ok_sel and not missing and decls, f'app.css {a}{"~" + str(z) if z != a else ""}행 {sel or decls[0][0]}',
              f'선택자 {"맞음" if ok_sel else "없음"}, 없는 속성 {missing}')

# 3. js 칸: 앞에 적은 파일에 같은 줄. '// 파일' 줄은 파일을 바꾸고, 'N  코드'는 그 파일 N행과 견줌
def in_order(line, parts):
    at = 0
    for x in parts:
        at = line.find(x, at)
        if at < 0:
            return False
        at += len(x)
    return True

for b in (b for b in blocks if b['lang'] == 'js'):
    path = b['path']
    for row in b['lines']:
        sw = re.fullmatch(r'//\s*((?:[\w-]+/)*[\w-]+\.(?:mjs|js|css|py))', row)
        if sw:
            path = sw.group(1)
            continue
        src = lines_of(path) if path else None
        num = re.match(r'(\d+)\s{2,}(.+)$', row)
        if num:
            n, parts = int(num.group(1)), [x.strip() for x in num.group(2).split('…') if x.strip()]
            got = src[n - 1] if src is not None and 0 < n <= len(src) else None
            check(got is not None and parts and in_order(got, parts), f'{path} {n}행: {num.group(2)[:50]}', (got or '줄 없음').strip()[:90])
            continue
        code = re.sub(r'\s*//.*$', '', row).strip()
        if not code or '…' in code:
            continue
        check(src is not None and any(code in x for x in src), f'{path}: {code[:60]}', '그 파일에 같은 줄이 없음')

# 3-1. sh 칸: npm run 이름은 package.json에, node·python 뒤 파일은 저장소에
scripts = json.loads((ROOT / 'package.json').read_text(encoding='utf-8')).get('scripts', {})
for b in (b for b in blocks if b['lang'] == 'sh'):
    for row in b['lines']:
        cmd = row.split('#', 1)[0]
        for m in re.finditer(r'npm run ([\w:-]+)', cmd):
            check(m.group(1) in scripts, f'npm run {m.group(1)}이 package.json에 있음', '없음')
        for m in re.finditer(r'(?:node|python)\s+((?:[\w-]+/)+[\w-]+\.(?:mjs|js|py))', cmd):
            check((ROOT / m.group(1)).is_file(), f'{m.group(1)} 파일이 있음', '없음')

# 4·6. text 칸
tests_src = '\n'.join((ROOT / 'tests' / f).read_text(encoding='utf-8') for f in sorted(p.name for p in (ROOT / 'tests').glob('*.py')))
for b in (b for b in blocks if b['lang'] == 'text'):
    for row in b['lines']:
        t = re.match(r'(/\S*)\s{2,}(.+)$', row)
        if t:
            page = SITE / t.group(1).strip('/') / 'index.html'
            got = re.search(r'<title>(.*?)</title>', page.read_text(encoding='utf-8'), re.S) if page.is_file() else None
            got = html.unescape(got.group(1)).strip() if got else None
            check(got == t.group(2).strip(), f'{t.group(1)} 제목', f'실제: {got}')
        p = re.match(r'통과\s{2}(.+)$', row)
        if p:
            check(p.group(1).strip() in tests_src, f'시험 출력 "{p.group(1).strip()[:40]}"이 tests/ 점검 이름', '같은 이름이 없음')

# 5. html 칸: 만든 페이지에 글자 그대로 (…은 그 태그에서 줄인 속성)
pages = [SITE / 'index.html'] + sorted(SITE.glob('q/*/index.html')) + sorted(SITE.glob('c/**/index.html'))
for b in (b for b in blocks if b['lang'] == 'html'):
    snip = '\n'.join(b['lines']).strip()
    want = re.compile(r'[^<>\n]{1,80}'.join(re.escape(x) for x in snip.split('…')))
    hit = next((p for p in pages if want.search(p.read_text(encoding='utf-8'))), None)
    check(hit, f'HTML 예 {snip[:50]}… 가 만든 페이지에 그대로', '어느 페이지에도 없음')

# 7. '첫 화면 HTML에 N개': 만든 첫 화면의 GenRank.com 링크 수
home = (SITE / 'index.html').read_text(encoding='utf-8')
for m in re.finditer(r'첫 화면 HTML에 ([\d,]+)개( 넘게)?', '\n'.join(text_lines)):
    want, got = int(m.group(1).replace(',', '')), len(re.findall(r'href="https://www\.genrank\.com/', home))
    check(got > want if m.group(2) else got == want, f'첫 화면 HTML의 GenRank.com 링크 {want}개{m.group(2) or ""}', f'실제 {got}개')

# 8. 데이터 숫자: tools/readme_numbers.mjs 가 지금 데이터로 쓴 문장과, README에서 같은 모양인 문장이 모두 같음
nums = json.loads(subprocess.run(['node', str(ROOT / 'tools' / 'readme_numbers.mjs'), '--json'], check=True,
                                 capture_output=True, encoding='utf-8').stdout)
for f in nums:
    found = [m.group(0) for m in re.finditer(f['shape'], readme)]
    bad = [x for x in found if x != f['want']]
    why = 'README에 이 모양의 문장이 없음' if not found else f'README: {bad[0]}' if bad else ''
    check(found and not bad, f'README 숫자 {f["label"]}' + (f' ({len(found)}곳)' if len(found) > 1 else ''),
          f'{why} → 지금 데이터: {f["want"]}')

# 9. 페이지 수: '업종·종목·질문 (페이지) N개'와 '`sitemap.xml`에 N개'가 만든 _site와 같음
n_pages = sum(len(list(SITE.glob(g))) for g in ('c/*/index.html', 'c/*/*/index.html', 'q/*/index.html'))
n_map = len(re.findall(r'<loc>', (SITE / 'sitemap.xml').read_text(encoding='utf-8')))
for m in re.finditer(r'업종·종목·질문 (?:페이지 )?([\d,]+)개', readme):
    check(int(m.group(1).replace(',', '')) == n_pages, f'업종·종목·질문 페이지 {m.group(1)}개', f'만든 페이지 {n_pages:,}개')
for m in re.finditer(r'`sitemap\.xml`에 ([\d,]+)개', readme):
    check(int(m.group(1).replace(',', '')) == n_map, f'sitemap.xml 주소 {m.group(1)}개', f'만든 sitemap.xml {n_map:,}개')

# 10. 표의 '| [`/주소/`](…) | 제목 |': 만든 페이지 <title>과 같음
for m in re.finditer(r'^\| \[`(/[^`]*)`\]\([^)]*\) \| (.+?) \| ', readme, re.M):
    page = SITE / m.group(1).strip('/') / 'index.html'
    got = re.search(r'<title>(.*?)</title>', page.read_text(encoding='utf-8'), re.S) if page.is_file() else None
    got = html.unescape(got.group(1)).strip() if got else None
    check(got == m.group(2).replace('\\|', '|').strip(), f'표 {m.group(1)} 제목', f'실제: {got}')

for m in re.finditer(r'^\| \[`(/[^`]*)`\]\([^)]*\) \| .+? \| `([^`]+)` \|$', readme, re.M):
    page = SITE / m.group(1).strip('/') / 'index.html'
    got = re.search(r'<meta property="og:image" content="[^"]*?/ai-brand-market/([^"]+)"', page.read_text(encoding='utf-8')) if page.is_file() else None
    check(got and got.group(1) == m.group(2), f'표 {m.group(1)} og:image', f'실제: {got and got.group(1)}')
for m in re.finditer(r'^`(/[^`]*)`의 description: (.+)$', readme, re.M):
    page = SITE / m.group(1).strip('/') / 'index.html'
    got = re.search(r'<meta name="description" content="([^"]*)"', page.read_text(encoding='utf-8')) if page.is_file() else None
    got = html.unescape(got.group(1)).strip() if got else None
    check(got == m.group(2).strip(), f'{m.group(1)} description', f'실제: {got}')

# 11. 첫 화면의 원문 페이지 링크 수(업종·질문·브랜드)와 공유 그림 수, 근거 줄을 부르는 곳의 수
for m in re.finditer(r'근거 줄\(`srcLine`, 화면 (\d+)곳\)', readme):
    used = sum(len(re.findall(r'(?<!function )\bsrcLine\(', (ROOT / 'js' / f).read_text(encoding='utf-8'))) for f in ('views.js', 'app.js'))
    check(int(m.group(1)) == used, m.group(0), f'실제 {used}곳')
for m in re.finditer(r'원문 페이지 링크 ([\d,]+)개\(업종 (\d+), 질문 (\d+), 브랜드 (\d+)\)', readme):
    got = [len(re.findall(rf'href="https://www\.genrank\.com/ko-kr/{k}/', home)) for k in 'cqe']
    want = [int(x.replace(',', '')) for x in m.groups()]
    check(want == [sum(got)] + got, f'첫 화면 원문 페이지 링크 {m.group(0)}', f'실제 {sum(got)}개(업종 {got[0]}, 질문 {got[1]}, 브랜드 {got[2]})')
og_n = len(json.loads((SITE / 'og-pages.json').read_text(encoding='utf-8'))['items'])
for m in re.finditer(r'`og:image`\(([\d,]+)개\)', readme):
    check(int(m.group(1).replace(',', '')) == og_n, f'공유 그림 {m.group(1)}개', f'만든 목록 {og_n:,}개')

# 12. 화면 글 표: 글 조각이 코드에 그대로 있음 (앞의 '(…)' 설명은 빼고, '…'은 값이 들어가는 자리)
src = ''.join((ROOT / f).read_text(encoding='utf-8') for f in ('js/app.js', 'js/views.js', 'tools/build_site.mjs'))
sec = readme.split('## 빈 결과, 느린 응답, API 오류일 때 화면 글', 1)
n_say = 0
if len(sec) == 2:
    for row in re.findall(r'^\| (?!상황|---)[^|]+\| (.+?) \|$', sec[1].split('\n## ', 1)[0], re.M):
        for say in row.split(' / '):
            say = re.sub(r'^\([^)]*\)\s*', '', say.strip())
            parts = [x.strip() for x in say.split('…') if x.strip()]
            n_say += 1
            check(parts and all(x in src for x in parts), f'화면 글 「{say[:30]}…」이 코드에 있음', '코드에서 못 찾음: ' + '; '.join(x for x in parts if x not in src))
check(n_say >= 6, f'화면 글 표에서 글 {n_say}개를 찾음', '표를 못 찾음')

# 13. 글꼴: 화면에 나올 수 있는 글자가 모두 기본 글꼴 파일(fonts/abm-sans.woff2)에 있음 (새 데이터에 새 글자가 오면 tools/make_font.py로 다시 만듦)
font = subprocess.run([sys.executable, '-X', 'utf8', str(ROOT / 'tools' / 'make_font.py'), '--check'], capture_output=True, encoding='utf-8')
check(font.returncode == 0, '글꼴 ' + (font.stdout.strip().splitlines() or ['확인'])[0], (font.stdout + font.stderr).strip()[-200:])

check(refs > 0, f'README가 가리키는 코드 줄 {refs}곳을 찾음', '하나도 못 찾음')
fails = results.count(False)
print(f'\n결과: {"모두 통과" if not fails else f"실패 {fails}개"} ({len(results)}개 확인)')
sys.exit(1 if fails else 0)
