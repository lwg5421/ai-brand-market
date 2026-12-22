# AI 브랜드 증시

AI가 추천하는 브랜드 순위로 하는 가상 주식 게임입니다.

- 브랜드마다 **AI 추천 점수**를 주가로 씁니다.
- AI 6곳(ChatGPT, Claude, Gemini, 네이버 등)에 매주 같은 질문을 하고, 그 답에서 브랜드 순위를 냅니다. 시세는 그 순위로 일주일에 한 번 바뀝니다.
- 가상 돈 1,000만 원으로 사고팔면서 수익률을 겨룹니다.

출처: GenRank.com ([genrank.com](https://www.genrank.com))

지금 들어 있는 데이터: GenRank.com API로 받은 2026-10-25 ~ 2026-12-20 (9주), 업종 30개, 종목 799개, 질문 181개. 매주 일요일 측정이 끝나면 다시 받습니다.

게임 시세와 수익률은 GenRank.com이 공개한 숫자로 이 게임이 계산한 값이고, GenRank.com의 발표가 아닙니다. GenRank.com은 이 게임이나 어떤 브랜드와도 제휴하거나 보증하지 않습니다. 가상 돈으로만 하는 무료 게임이고, 현금이나 상품으로 바꿀 수 있는 것은 없습니다.

## 구조

| 경로 | 하는 일 |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | 게임 화면입니다. 서버가 있으면 서버에 저장하고, 없으면 파일만으로 이 기기에 저장해 돌아갑니다. `index.html`은 개발용 첫 화면입니다. |
| `js/views.js` | 화면 그리기입니다. 브라우저와 정적 페이지 생성이 같은 코드를 씁니다. 종목 봉 차트, 범위 막대, 용어 설명(ⓘ)도 여기 있습니다. |
| `js/pics.js` | 업종마다 그린 작은 그림입니다. 비슷한 업종끼리 색을 맞췄습니다. |
| `js/live.js` | 평일 실시간 시세 계산(참가자 거래로 움직이는 값, 봉)입니다. 서버를 붙이기 전에는 이 컴퓨터에서만 `?preview=1`로 '미리보기' 표시와 함께 가짜 거래를 흘려 화면을 봅니다. |
| `js/community.js` | 커뮤니티(태그를 고르고 쓰는 게시판)입니다. 지금은 이 컴퓨터에서만 미리보기로 열리고, 저장은 서버 단계에서 붙입니다. |
| `tools/build_site.mjs` | 배포할 사이트를 `_site/`에 만듭니다. 업종·종목·질문마다 내용이 든 HTML, 제목·설명·공유 그림, `sitemap.xml`, `robots.txt`. |
| `tools/make_og.py` | 링크 공유 그림을 만듭니다. `--pages`를 붙이면 페이지마다 한 장씩. |
| `manifest.webmanifest`, `icons/` | 휴대폰 홈 화면에 추가했을 때의 이름과 아이콘입니다. 아이콘은 `python tools/make_icons.py`가 로고로 그립니다. |
| `js/config.js` | 게임 규칙 값(시세 공식, 수수료, 한도)입니다. 밸런스는 여기서만 바꿉니다. |
| `js/engine.js` | 시세·사고팔기·AI 지수 계산입니다. 화면과 시뮬레이터가 같은 코드를 씁니다. |
| `data/market.js` | 시세 데이터입니다. 아래 스크립트가 만듭니다. |
| `data/balance.js` | 업종 민감도입니다. 업종마다 한 주 움직임이 비슷해지도록 시뮬레이터가 정합니다(자동 생성). |
| `tools/fetch_genrank.mjs` | GenRank API에서 데이터를 받아 `data/market.js`를 만듭니다. |
| `tools/make_sample.mjs` | 키 없이 화면을 볼 수 있게 예시 데이터를 만듭니다. |
| `tools/simulate.js` | 밸런스 기준 B1~B10을 검사합니다. 공략법 40가지(증시 논문에서 시험된 생각)가 거래 비용을 빼고도 이기는지 보고, 많이 시험한 효과까지 SPA 검정으로 봅니다. 전체 기간과, 앞 절반으로 맞추고 뒤 절반에서 보는 판정을 둘 다 통과해야 합니다. 결과는 `docs/밸런스_결과.md`에 남습니다. |
| `tools/check_worlds.mjs` | 예시 세계 41개(규칙을 고르는 데 쓴 21개, 고른 뒤 한 번만 본 20개)에서 같은 방법이 통하는지 봅니다. 결과와 지난 시도 이력은 `docs/밸런스_검증.md`에 남습니다. |
| `tests/e2e_check.py` | 처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 봅니다. 휴대폰 크기와 PC 크기, 기록 옮기기(PC → 휴대폰)까지 봅니다. |
| `tests/state_check.py` | 기록이 어긋나기 쉬운 순간을 봅니다. 탭 두 개에서 사고팔 때, 뒤로 가기로 예전 페이지가 돌아왔을 때, 켜 둔 채 토요일 밤 자정을 넘길 때. 서버판 주소를 주면 서버판에서도 보고, 결과 대기 중 새 결과가 오면 화면이 저절로 새로 열리는지도 봅니다. |
| `tests/panel_check.py` | PC 오른쪽 '내 자산' 칸을 봅니다. 화면 폭 14가지에서 칸이 언제 열리고 내용을 미는지, 첫 화면이 흔들리지 않는지, 키보드·Esc로 열고 닫기, 칸의 숫자가 '내 자산' 화면과 같은지(실시간으로 움직여도), 어느 화면에서 종목 줄을 눌러도 맞는 종목으로 가는지. |
| `tests/trade_check.py` | 평단가와 차트 봉 단위를 봅니다. 사기 창에 미리 보인 평단가·'팔면 수익'이 실제와 같은지(금액으로·수량으로 살 때, 반·전부 팔 때), 목록의 'N주 · 평단 X원', 봉 단위(1분·5분·30분·1시간·주간)가 고른 대로 그려지고 기억되는지, 평단가 점선, 휴대폰에서 버튼이 한 줄에 들어가는지. |
| `tests/search_check.py`, `tests/search_unit.mjs` | 종목 검색을 봅니다. PC 왼쪽 메뉴 검색 칸과 `/` 키, 휴대폰 첫 화면 검색 칸과 제목 줄 돋보기, ↓↑·Enter·Esc, 글을 쓰는 칸 안에서는 `/` 글자 그대로. `search_unit.mjs`는 브라우저 없이 모든 브랜드·업종 이름을 한글 자판으로 한 글자씩 쳐 나가며(중간 글자 '맘스ㅌ', '성'까지) 결과에서 빠지지 않는지 봅니다. |
| `tests/watch_check.py` | 관심 종목(♡)과 최근 본 종목을 봅니다. 종목 화면 '관심' 버튼(누름 상태, 새로 열어도 그대로), 첫 화면 관심 종목 칸(시작 전에도), 최근 본 순서와 20개 제한, 검색 창 빈 칸의 최근 본 목록과 지우기, PC 오른쪽 막대 버튼 3개(내 자산·관심·최근 본)와 키보드(↑↓, Tab이면 칸 안으로), 다른 창에서 바꿔도 따라오는지, 망가진 저장 값. |
| `js/vendor/qrcode.js` | 기록 옮기기 QR 코드를 그리는 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT, Kazuhiko Arase). 옮기기 창을 열 때만 불러옵니다. 라이선스: `js/vendor/LICENSE-qrcode-generator.txt` |
| `server/worker.mjs` | 서버(Cloudflare Workers)입니다. `/api/…` 요청을 받고, 나머지 주소는 `_site/`의 정적 페이지를 그대로 돌려줍니다. |
| `server/core.mjs` | 서버의 게임 규칙입니다. 사고팔기, 기기에서 올린 기록 검사, 주간 순위. 화면과 같은 `js/engine.js`로 계산합니다. |
| `server/migrations/` | 서버 저장소(Cloudflare D1, SQLite) 표 정의입니다. |
| `wrangler.toml`, `package.json` | 서버 설정과 명령(`npm run dev`, `npm run deploy`)입니다. |
| `tools/build_server_data.mjs` | `data/market.js`를 서버가 읽는 모양(`server/gen/market.mjs`, 자동 생성)으로 바꿉니다. |
| `tools/categories.json` | 매주 받을 업종을 고정합니다. 바뀌면 참가자가 가진 종목이 빠질 수 있어서입니다. |
| `.github/workflows/weekly.yml` | 일요일마다 새 측정 결과를 받아 검사하고 서버에 올립니다. 키가 없으면 아무것도 하지 않습니다. |
| `tests/api_check.mjs`, `tests/server_e2e.py` | 로컬 서버로 API 30가지와, PC·휴대폰 두 브라우저를 연결해 같이 쓰는 흐름을 확인합니다. `tests/seed_rank.mjs`는 순위표 확인용 가짜 참가자를 로컬 저장소에만 넣습니다. |
| `server/test/core.test.mjs` | 서버 규칙 단위 시험입니다(`npm run test:server`). |
| `docs/기준.md` | 심사 기준 대응표와 게임 밸런스 기준입니다. |
| `docs/근거_논문.md` | 시세 규칙과 밸런스 기준의 근거 논문, 보상 설계에 참고한 연구입니다. |
| `docs/홍보/` | 소개글 초안과 데모 영상 대본입니다. |

## 데이터 흐름

```
GenRank.com API ──(tools/fetch_genrank.mjs, 키는 PC나 GitHub 비밀값에만)──▶ data/market.js ──▶ 브라우저(js/engine.js가 시세 계산)
                                                                              └──▶ 서버(같은 js/engine.js로 사고팔기 계산)
```

API 키는 브라우저에 들어가지 않습니다. GenRank API는 브라우저에서 부를 수 없게 되어 있어서(CORS 없음), 받은 데이터를 파일로 만들어 화면이 읽습니다.

### 쓰는 GenRank.com API

모두 `https://www.genrank.com/api/v2` 아래 경로이고, `tools/fetch_genrank.mjs`만 부릅니다.

| 경로 | 게임에서 하는 일 |
| --- | --- |
| `GET /runs` | 이번 주 측정이 끝났는지 확인 (끝나야 새 시세를 만듦) |
| `GET /categories` | 업종 목록과 분류, 테마 시장 후보 |
| `GET /models` | AI 서비스 목록과 가중치 ("AI 큰손" 여섯) |
| `GET /categories/{key}/history` | 주간 점수와 순위 → 시세와 차트 |
| `GET /categories/{key}/matrix` | AI별 언급 수 → 종목 화면 "AI 큰손 의견" |
| `GET /categories/{key}/questions` | 업종의 질문 목록 |
| `GET /questions/results` | AI 답변 원문 → 종목 리포트, 질문 페이지(AI마다 꼽은 브랜드와 순서, AI가 인용한 출처) |

요청 한도: 사이트에서 받은 키는 분당 10번, 하루 100번입니다(공모전 개발 트랙 참가 계정은 분당 30번, 하루 1,000번). 업종 하나에 3번, `/questions/results`는 질문 하나에 1번으로 셉니다. 스크립트는 분당 한도에 맞춰 간격을 두고, 시작 전에 오늘 남은 한도를 확인하고, 받은 응답을 `tools/cache/`에 저장해 같은 응답을 다시 받지 않습니다(ETag로 바뀐 것만).

API 키는 저장소에 넣지 않습니다. 키는 `C:\dev\genrank.env` 에 `GENRANK_API_KEY=grk_...` 한 줄로 두거나, 환경변수 `GENRANK_API_KEY`로 줍니다.

## 실행

```bash
# 키가 아직 없으면 예시 데이터를 만듭니다
node tools/make_sample.mjs

# 키가 있으면 실제 데이터를 받습니다
node tools/fetch_genrank.mjs --probe   # 키와 한도 확인 (요청 1번)
node tools/fetch_genrank.mjs --plan    # 고를 업종과 쓸 요청 수만 보기
node tools/fetch_genrank.mjs            # data/market.js 만들기 (업종은 tools/categories.json에 고정: 기본 14개 + 테마 16개)
node tools/fetch_genrank.mjs --if-new   # 새 측정 결과가 있을 때만 받기 (매주 자동 갱신이 씀)

# 밸런스 확인
node tools/simulate.js
node tools/simulate.js --model ar|window4|blend|weekly   # 다른 시세 방식으로 비교 (기본은 js/config.js의 blend)

# 데이터를 새로 받았으면 (흐름 계수는 출력된 값을 js/config.js에 옮겨 적습니다)
node tools/simulate.js --calibrate                # 흐름 계수와 4주 합산 모형 값 다시 계산
node tools/simulate.js --calibrate-cats           # 새 업종의 민감도만 정함 (지난 시세는 그대로)
node tools/check_worlds.mjs                       # 여러 예시 세계에서 다시 확인

# 배포할 사이트 만들기 (_site/)
node tools/build_site.mjs
python tools/make_og.py --pages                   # 페이지마다 공유 그림
python -m http.server 8000 -d _site               # http://localhost:8000 에서 확인

# 화면 점검 (Edge나 Chrome 필요, 사이트를 새로 만들고 끝까지 눌러 봄)
python tests/e2e_check.py
python tests/state_check.py   # 탭 두 개, 뒤로 가기, 켜 둔 채 자정 넘기기
python tests/panel_check.py   # PC 오른쪽 '내 자산' 칸 (--nolive: 실시간 없이)
python tests/trade_check.py   # 평단가, 팔면 수익, 차트 봉 단위
python tests/search_check.py  # 종목 검색 (/ 키, 휴대폰 화면 전체 창)
python tests/watch_check.py   # 관심 종목·최근 본, PC 막대 버튼 3개
npm run test:search           # 검색 규칙: 모든 이름을 한 글자씩 쳐 보기
```

빨리 보기만 하려면 `index.html`을 더블클릭해도 됩니다.

서버까지 이 컴퓨터에서 켜 보려면 (Cloudflare 계정 없이 됩니다):

```bash
npm install                 # 처음 한 번 (wrangler)
npm run dev                 # 사이트·서버 데이터 만들기 → 로컬 저장소 표 만들기 → http://localhost:8787
npm run test:server         # 서버 규칙 단위 시험
node tests/api_check.mjs    # 켜 둔 로컬 서버에 API 30가지 확인
python tests/server_e2e.py  # PC·휴대폰 두 브라우저로 연결, 사고팔기, 순위표 확인
python tests/state_check.py http://127.0.0.1:8787/  # 서버판에서 탭 두 개·자정 넘기기
python tests/panel_check.py http://127.0.0.1:8787/  # 서버판에서 오른쪽 '내 자산' 칸
python tests/trade_check.py http://127.0.0.1:8787/  # 서버판에서 평단가·팔면 수익
python tests/search_check.py http://127.0.0.1:8787/  # 서버판에서 종목 검색
python tests/watch_check.py http://127.0.0.1:8787/   # 서버판에서 관심 종목·최근 본
```

시험에서 요일을 고정하려면 `npx wrangler dev --var NOW_OVERRIDE:2026-12-22T12:00:00+09:00`처럼 켭니다. 이 값은 로컬 시험에만 씁니다.

## 페이지 주소

검색엔진이 페이지마다 따로 읽을 수 있게, 내용이 든 HTML을 미리 만들어 둡니다. 사고팔기와 내 자산은 이 기기에만 저장되고, 같은 페이지 위에서 자바스크립트가 내 기록에 맞춰 다시 그립니다.

| 주소 | 내용 |
| --- | --- |
| `/` | 첫 화면: 무엇을 하는지, 시작하기, 이번 주 시장 |
| `/c/{업종}/` | 업종의 종목 시세와 순위, 이 업종에서 AI에게 묻는 질문 |
| `/c/{업종}/{브랜드}/` | 종목 봉 차트(주간, 평일 실시간), 범위 막대, GenRank 순위, AI별 언급, AI가 한 말 |
| `/q/{질문}/` | 그 질문에 AI마다 꼽은 브랜드와 순서 |
| `/#/me` | 내 자산 (사람마다 다른 내용이라 검색에 올리지 않음) |
| `/#/rank` | 주간 순위 (서버가 있을 때만) |

## 화면 쓰는 법

- 처음 들어오면 팝업 하나에서 사용법(시세가 언제, 왜 바뀌는지)을 보고 닉네임을 정해 시작합니다. 닫고 둘러보다가 시작 버튼으로 다시 열 수 있습니다.
- 어려운 말(기준가, AI 지수, 수수료, 봉 차트 등) 옆의 ⓘ에 마우스를 대거나 누르면 설명이 나옵니다.
- 사고팔기는 1주씩(− / +)이 기본입니다. '금액'으로 바꾸면 원 단위로 사고, 그러면 1주보다 작게 나눠서도 살 수 있습니다.
- 종목 차트는 봉 차트입니다. 주간은 막대 하나가 한 주(빨강 오름, 파랑 내림), 평일 실시간은 막대 하나가 몇십 분~몇 시간이고 아래에 거래 수가 나옵니다. 오른쪽 색 상자와 점선이 지금 값, 차트 아래 범위 막대가 이번 주·전체 기간의 최저~최고 사이에서 지금 자리입니다.

## 휴대폰과 PC

같은 주소, 같은 코드입니다. 화면 폭에 따라 배치만 바뀝니다.

- 휴대폰(1023px 이하): 아래 탭, 한 줄 배치, 아래에 고정된 사기·팔기 버튼, 아래에서 올라오는 주문 창. 브라우저 메뉴의 "홈 화면에 추가"로 앱처럼 열 수 있습니다(주소창 없이, 로고 아이콘). 아이폰은 홈 화면 앱과 사파리의 저장 공간이 따로라서, 홈 화면에서 처음 열면 "연결 코드로 이어 하기"로 기존 기록을 이어 갑니다.
- PC(1024px 이상): 왼쪽 메뉴(내 자산 요약, 출처와 측정 주), 두 칸 배치, 오른쪽 칸의 주문 판(가진 현금, 더 살 수 있는 금액), 화면 가운데 주문 창, 제목 위 경로, 넓은 화면(1360px 이상)에서는 업종 등락 막대

서버가 있으면 **기기를 연결**해서 어느 기기에서 사고팔아도 같은 기록을 봅니다(아래 "서버"). 서버가 없으면(파일로 열었거나 정적 사이트만 올렸을 때) 기록은 각 기기의 브라우저(localStorage)에 저장되고, **내 자산 → 기록 옮기기**로 한 번 옮길 수 있습니다.

- 기기 연결: 내 자산 → 다른 기기 연결하기 → QR을 휴대폰 카메라로 찍거나, 첫 화면의 "연결 코드로 이어 하기"에 8자리 코드를 넣습니다. 코드는 10분 동안 한 번만 쓸 수 있고, 연결 전에 누구의 기록인지 먼저 보여 줍니다.
- 기록 옮기기(서버 없을 때): 기록을 주소의 `#move=` 뒤에 압축(deflate)해서 담습니다. `#` 뒤는 서버로 보내지지 않고, 링크를 열면 주소창에서 바로 지웁니다. 가져오기 전에 닉네임·자산·거래 수를 보여 주고, 그 기기에 이미 기록이 있으면 지워진다고 먼저 알립니다. 지금 데이터에 없는 종목이 있으면 받지 않습니다. 옮긴 뒤에는 두 기기의 기록이 따로 움직입니다.

## 서버

가입 없이 닉네임만으로 시작하고, 기록은 서버에 둡니다. Cloudflare Workers(서버)와 D1(SQLite 저장소) 하나로, 정적 페이지와 API를 같은 주소에서 냅니다.

```
브라우저 ──/c/…, /q/… ──▶ Worker ──▶ _site/ 정적 페이지 (검색·공유용 HTML 그대로)
        ──/api/…     ──▶ Worker ──▶ server/core.mjs (js/engine.js) ──▶ D1
```

**사고팔기는 서버가 계산합니다.** 기기는 "어떤 종목을 몇 주(또는 얼마어치)"만 보내고, 서버가 같은 `js/engine.js`와 같은 데이터로 체결합니다. 기기에서 현금이나 수량을 고쳐도 서버 기록과 순위는 바뀌지 않습니다. 서버가 생기기 전 이 기기에만 있던 기록은 처음 한 번 서버로 올리는데, 이때 거래를 처음부터 다시 계산해서 시세·수수료·현금이 맞지 않으면 받지 않습니다.

**주간 순위**는 그 주 수익률로만 매깁니다. 지난 측정 뒤에 가진 종목이 이번 측정에서 얼마나 오르고 내렸는지만 보고, 거래 횟수는 보지 않습니다. 측정 결과가 나온 뒤에 시작했거나 처음부터 다시 한 사람은 그다음 결과부터 들어갑니다(결과를 보고 지난 거래를 만들 수 없게). 순위표에서 닉네임을 숨길 수 있습니다.

**새 데이터가 늦으면 거래를 멈춥니다.** 월요일이 됐는데 서버 데이터가 아직 지난주면, 이미 공개된 새 순위를 보고 옛 가격으로 살 수 있으므로 새 데이터가 올라올 때까지 사고팔기를 막고 이유를 보여 줍니다.

| API | 하는 일 |
| --- | --- |
| `POST /api/players` | 닉네임으로 시작 (기기 열쇠를 받음). 이 기기의 예전 기록이 있으면 검사 후 함께 올림 |
| `GET /api/me`, `PATCH /api/me` | 내 기록 받기, 닉네임·순위표 공개 바꾸기 |
| `POST /api/trade` | 사고팔기 (서버가 체결). 몇 주(`qty`) 또는 얼마어치(`amount`). 두 기기에서 동시에 해도 한쪽이 덮어쓰지 않음 |
| `PUT /api/practice` | 연습 기록 저장 (예전 연습 화면용. 지금 화면은 쓰지 않고, 서버 단계에서 지울 예정) |
| `POST /api/reset` | 처음부터 다시 하기 |
| `POST /api/pair`, `/api/pair/peek`, `/api/pair/claim` | 다른 기기 연결 코드 만들기, 확인, 쓰기 |
| `GET /api/devices`, `POST /api/devices/forget-others` | 연결된 기기 보기, 이 기기만 남기고 끊기 |
| `GET /api/rank` | 이번 주 순위 (5분마다 다시 계산) |

**저장하는 것과 하지 않는 것**

- 저장: 닉네임, 순위표 공개 여부, 거래 기록, 연습 기록, 기기 종류('휴대폰' 또는 'PC' 한 단어)
- 저장하지 않음: 이메일, 전화번호, 비밀번호, IP 주소, 브라우저 정보 원문
- 기기 열쇠와 연결 코드는 원문이 아니라 SHA-256 값만 저장합니다. 요청 횟수 제한(시작 하루 50번, 연결 코드 넣기 10분에 30번 등)은 IP 주소를 소금값과 섞은 해시로만 셉니다.
- 열쇠를 잃어버린 기기는 다른 기기의 "이 기기만 남기고 연결 끊기"로 끊습니다.

**올리기 (Cloudflare 계정이 있어야 합니다. 무료 요금제로 됩니다)**

```bash
npx wrangler login
npx wrangler d1 create ai-brand-market        # 나온 database_id를 wrangler.toml에 적기
npx wrangler secret put LIMIT_SALT            # 아무 긴 문자열 (요청 횟수 해시용)
SITE_URL=https://<올린 주소>/ npm run deploy   # 사이트·데이터 만들기 → 저장소 표 → 올리기
```

`SITE_URL`은 검색엔진용 대표 주소, 공유 미리보기, `sitemap.xml`에 들어갑니다. 매주 자동으로 올리려면 GitHub 저장소 설정에 `GENRANK_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` 비밀값과 `SITE_URL` 변수를 넣습니다(`.github/workflows/weekly.yml`).

데이터를 보여 주는 페이지마다 GenRank.com의 원래 페이지(업종, 브랜드, 질문)로 가는 링크와 측정 주를 붙입니다. 예시 데이터로 만든 사이트는 지어낸 순위가 검색에 오르지 않도록 `noindex`를 붙이고 GenRank.com 링크를 숨깁니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다. 밸런스 기준과 근거 논문 조사에도 Claude Code의 조사 기능을 썼고, 논문 서지 사항(권, 호, 쪽)은 Crossref와 학술지 목차로 다시 확인했습니다.
