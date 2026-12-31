"""이 사이트가 쓰는 글자만 담은 글꼴 만들기.

  python tools/make_font.py           # fonts/abm-sans.woff2, fonts/abm-sans-more.woff2
  python tools/make_font.py --check   # 화면에 나올 글자가 글꼴에 다 있는지만 봄 (새 데이터를 받은 뒤)

왜: Pretendard를 CDN에서 조각으로 받으면 첫 화면 하나에 19개 파일이 따로 들어오고, 들어올 때마다 화면 전체를 다시 계산해
느린 휴대폰에서 몇 초씩 멈췄습니다. 쓰는 글자만 한 파일에 담으면 한 번만 계산합니다.

- abm-sans.woff2: 화면 코드(js/)와 데이터(data/)에 나오는 글자. 첫 화면이 받는 유일한 글꼴 파일
- abm-sans-more.woff2: 한글 표준 글자(KS X 1001) 2,350자 가운데 나머지. 새 글자가 화면에 나올 때만 받음 (css/app.css --font의 둘째 글꼴)

원본은 Pretendard 1.3.9(SIL Open Font License 1.1). 고친 글꼴에는 원래 이름을 쓰지 않는다는 조건에 맞춰 이름을 ABM Sans로 했습니다
(fonts/OFL.txt). 필요한 것: pip install fonttools brotli
"""
import glob
import hashlib
import io
import os
import sys
import urllib.request

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC_URL = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/web/variable/woff2/PretendardVariable.woff2'
SRC_SHA = '9599f12fd42fc0bce1cd50b47a0c022e108d7aa64dd0d1bb0ed44f3282d900b4'
SRC = os.path.join(ROOT, 'tools', 'cache', 'PretendardVariable-1.3.9.woff2')
MAIN = os.path.join(ROOT, 'fonts', 'abm-sans.woff2')
MORE = os.path.join(ROOT, 'fonts', 'abm-sans-more.woff2')
FEATURES = ['kern', 'tnum', 'ccmp', 'mark', 'mkmk', 'locl']  # tnum: 값과 비율의 자리 맞춤 숫자


def used_chars():
    files = glob.glob(os.path.join(ROOT, 'js', '*.js')) + [os.path.join(ROOT, *p) for p in (('data', 'market.js'), ('data', 'balance.js'), ('tools', 'build_site.mjs'))]
    cs = set(map(chr, range(0x20, 0x7F)))
    for f in files:
        if os.path.exists(f):
            cs |= set(io.open(f, encoding='utf-8').read())
    return {ord(c) for c in cs if ord(c) >= 0x20}


def ks_chars():
    out = set()
    for hi in range(0xB0, 0xC9):
        for lo in range(0xA1, 0xFF):
            out.add(ord(bytes([hi, lo]).decode('euc-kr')))
    return out


def source():
    if not os.path.exists(SRC):
        os.makedirs(os.path.dirname(SRC), exist_ok=True)
        with urllib.request.urlopen(SRC_URL, timeout=60) as r:
            data = r.read()
        with open(SRC, 'wb') as f:
            f.write(data)
    with open(SRC, 'rb') as f:
        sha = hashlib.sha256(f.read()).hexdigest()
    if sha != SRC_SHA:
        sys.exit(f'원본 글꼴이 다릅니다: {sha}')
    return SRC


def make(path, cps, family):
    f = TTFont(source())
    o = subset.Options()
    o.layout_features = FEATURES
    o.hinting = False
    o.notdef_outline = True
    o.name_IDs = ['*']
    s = subset.Subsetter(o)
    s.populate(unicodes=cps)
    s.subset(f)
    ps = family.replace(' ', '')
    for n in list(f['name'].names):
        if n.nameID in (1, 16, 21):
            n.string = family
        elif n.nameID == 3:
            n.string = f'{ps};subset of 1.3.9'
        elif n.nameID == 4:
            n.string = family
        elif n.nameID in (6, 25):
            n.string = ps
        elif n.nameID >= 256 and 'Pretendard' in str(n):
            n.string = str(n).replace('Pretendard', ps)
    f.flavor = 'woff2'
    os.makedirs(os.path.dirname(path), exist_ok=True)
    f.save(path)
    print(f'{os.path.relpath(path, ROOT)}: 글자 {len(TTFont(path).getBestCmap()):,}개, {os.path.getsize(path) / 1024:.0f}KB', flush=True)


def check():
    have_main = set(TTFont(MAIN).getBestCmap())
    have_more = set(TTFont(MORE).getBestCmap())
    used = used_chars()
    # 한글과 라틴 글자만 봅니다. 그 밖의 기호(ⓘ, 💡 등)는 원본에도 없어 휴대폰의 글꼴로 나옵니다
    letters = {c for c in used if 0xAC00 <= c <= 0xD7A3 or 0x20 <= c < 0x250}
    none = letters - have_main - have_more
    late = letters - have_main - none
    print(f'화면 글자 {len(letters):,}개 가운데 기본 글꼴에 있음 {len(letters & have_main):,}개, 보조 글꼴에만 있음 {len(late)}개, 없음 {len(none)}개')
    if late:
        print('  보조 글꼴에만:', ''.join(map(chr, sorted(late))))
    if none:
        print('  없음:', ''.join(map(chr, sorted(none))))
    return not none and not late


if __name__ == '__main__':
    if '--check' in sys.argv:
        sys.exit(0 if check() else 1)
    used = used_chars()
    make(MAIN, used, 'ABM Sans')
    make(MORE, ks_chars() - used, 'ABM Sans More')
    sys.exit(0 if check() else 1)
