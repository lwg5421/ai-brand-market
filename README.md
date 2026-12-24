# AI 브랜드 증시

AI의 답이 시세가 되는 브랜드 증시입니다. GenRank.com이 매주 AI 6곳(GPT, Claude, Gemini, 구글, 네이버 등)에 같은 질문을 하면, 답에 자주 나온 브랜드는 오르고 덜 나온 브랜드는 내립니다. 가상 돈 1,000만 원으로 다음 주에 AI가 더 많이 꼽을 브랜드를 사고, 월요일 아침 결과로 내 판단이 AI 지수(상장 종목 평균)를 이겼는지 봅니다.

**바로 해 보기: https://lwg5421.github.io/ai-brand-market/** (가입·설치 없음. 첫 화면 대장주 옆 [사기]를 누르면 닉네임 한 칸 뒤 바로 삽니다)

**누가, 언제 여나:** 주식 앱을 매일 여는 직장인이 토요일 밤 장이 닫히기 전에 종목을 고르고, 월요일 아침 출근길 지하철에서 지난주 고른 브랜드가 올랐는지 확인합니다. 결과를 기다리는 동안은 지난 7주 실제 결과로 1분 연습을 합니다.

출처: [GenRank.com](https://www.genrank.com). 시세와 수익률은 GenRank.com이 공개한 숫자로 이 게임이 계산한 값이며 GenRank.com의 발표가 아닙니다. GenRank.com은 이 게임이나 어떤 브랜드와도 제휴하거나 보증하지 않습니다. 가상 돈으로만 하는 무료 게임입니다.

## 실행

데이터(`data/market.js`)가 저장소에 들어 있어서 키 없이 바로 됩니다. Node.js 18 이상과 Python 3이 필요합니다.

```bash
node tools/build_site.mjs              # _site/에 사이트 만들기 (업종·종목·질문 페이지 1,011개)
python -m http.server 8000 -d _site    # http://localhost:8000 에서 보기
node tools/fetch_genrank.mjs --if-new  # (키 필요) 새 주 측정이 나왔을 때만 GenRank.com API로 다시 받기
```

## 쓰는 GenRank.com API 경로

`tools/fetch_genrank.mjs`가 아래 7개 경로를 부르고(모두 GET, `language=ko`), 응답을 `tools/cache/`에 저장해 `data/market.js`를 만듭니다. 같은 응답은 다시 받지 않고(ETag), 새 주 측정이 나오면 다시 읽습니다. 키는 환경변수 `GENRANK_API_KEY`나 저장소 밖 `genrank.env`에서만 읽고 저장소와 브라우저에는 넣지 않습니다.

| 경로 (`https://www.genrank.com/api/v2` 아래) | 화면에서 |
| --- | --- |
| `GET /runs?weeks=4` | 이번 주 측정이 끝났는지 확인 (끝나야 새 시세를 만듦) |
| `GET /categories?limit=1000` | 업종 30개와 분야, 테마 시장 |
| `GET /models` | AI 6곳 (AI 큰손) |
| `GET /categories/{key}/history?weeks=26&top=50` | 주간 점수·순위 → 시세, 주간 봉 차트, 대장주 |
| `GET /categories/{key}/matrix?limit=15` | AI별 언급 수 → 종목 화면 AI 큰손 의견 |
| `GET /categories/{key}/questions?limit=50` | 업종의 질문 → 질문 페이지 181개 |
| `GET /questions/results?slugs=…` | AI 답변의 브랜드 순서와 출처 → 이번 주 시황, 질문 페이지, AI가 한 말 |

## 휴대폰 화면

휴대폰(390px)을 먼저 맞추고 PC로 넓혔습니다. 색과 글자 크기는 `css/app.css` 맨 위 변수에서 정합니다.

- 첫 화면: 스크롤 없이 한 줄 소개, 검색, 이번 주 대장주 5개와 [사기]. 설명 창을 저절로 띄우지 않고 사용법은 아래 '이렇게 해요'에 둡니다.
- 사기·시작 창은 아래에서 올라오는 시트(PC는 가운데 창), 엄지로 누르는 버튼은 44~54px. 종목 화면은 아래 탭 대신 사기·팔기 버튼만.
- 색과 글자: 상승 빨강 `#d9303a`, 하락 파랑 `#2c64e3`(한국식), 주요 버튼 먹색 `#15171c`, AI 표시 민트 `#087a67`, 작은 글씨도 대비 4.5:1 이상. Pretendard 12~34px 일곱 단계, 시세는 고정폭 숫자.
- 배치: 휴대폰은 한 칸과 아래 탭, 1024px부터 두 칸, 1600px부터 오른쪽 내 자산 칸. `tests/panel_check.py`가 화면 폭 15가지에서 넘침과 겹침을, `tests/e2e_check.py`가 첫 화면 [사기]가 아래 탭 위에 보이는지 검사합니다.

## 이번 주 시황: 데이터에서 찾은 사실 (12월 20일 주)

질문 181개에 AI 6곳이 한 답 1,063개를 업종마다 세어야 나오는 사실입니다(`js/views.js`의 `reportFacts`). 사실마다 GenRank.com 업종·질문 링크와 그 종목 [사기]를 붙입니다.

- **1위가 AI의 첫 번째 답은 아니다:** 운동선수 및 스포츠 인물 1위 Lionel Messi는 AI 답 24개에서 한 번도 첫 번째로 꼽히지 않았고, 마이클 조던이 7번 첫 번째였습니다(‘역대 최고의 운동선수는 누구인가?’는 AI 6곳 모두 조던). 전체로는 답 1,063개 중 그 업종 1위가 첫 번째인 답이 188개(18%), 30곳 중 13곳은 다른 브랜드가 첫 번째로 더 많이 꼽혔습니다.
- **대장주 교체와 그 질문:** 은행 및 뱅킹 1위가 토스뱅크 → 카카오뱅크로 바뀐 주, ‘모임통장 만들기 좋은 은행 추천해 줘’에 AI 6곳이 모두 카카오뱅크를 첫 번째로 꼽았습니다.
- **AI가 참고한 곳:** 질문 181개 중 169개에서 blog.naver.com이 AI 답변 출처 상위 6곳에 들었습니다.

## 빈 결과, 느린 응답, 오류

| 상황 | 화면에 나오는 글 | 코드 |
| --- | --- | --- |
| 데이터 파일을 못 받음 | 데이터를 불러오지 못했어요. 인터넷 연결을 확인하고 페이지를 새로 고쳐 주세요. | `js/app.js` |
| 데이터가 8초 넘게 안 옴 | 데이터를 받는 중이에요. 인터넷이 느리면 조금 더 걸려요. 그동안 이 화면의 내용은 읽을 수 있어요. | `tools/build_site.mjs` |
| 검색 결과 없음 | ‘…’에 맞는 브랜드나 업종이 없어요. 글자를 줄이거나 첫 자음만 적어 보세요. | `js/views.js` |
| 이번 주 순위가 없는 업종 | 이번 주에는 이 업종의 순위가 없어요. 측정 결과가 들어오면 다시 보여 드려요. | `js/views.js` |
| 답변이 없는 질문 | 이 질문의 답변이 아직 없어요. 다음 측정 결과가 들어오면 보여 드려요. | `js/views.js` |
| GenRank API 오류·한도로 새 주를 못 받음 | 이번 주 결과가 아직 들어오지 않아 (지난 측정 주) 측정 시세로 거래해요. | `js/views.js`, `tools/fetch_genrank.mjs` |
| 서버에 닿지 않음 (서버판) | 서버에 닿지 않아요. 인터넷 연결을 확인하고 다시 해 주세요. | `js/app.js` |

받는 스크립트는 429·503이면 기다렸다 다시 하고, 한도·키 오류면 이유를 알리고 `data/market.js`를 그대로 둡니다. `tests/e2e_check.py`가 데이터 파일을 막거나 붙잡아 두고 위 글이 나오는지 확인합니다.

## 페이지마다 제목·설명·공유 그림

`tools/build_site.mjs`가 업종·종목·질문 페이지 1,011개를 내용이 든 HTML로 따로 만들고, 페이지마다 그 내용으로 `<title>`, `description`, `og:image`(1200×630, 페이지마다 그림)를 넣습니다. `sitemap.xml`에 1,011개, noindex와 robots.txt 차단은 없습니다.

| 주소 | `<title>` | `og:image` |
| --- | --- | --- |
| [`/c/services-restaurant-brands/`](https://lwg5421.github.io/ai-brand-market/c/services-restaurant-brands/) | 외식 프랜차이즈 AI 추천 브랜드 시세 \| AI 브랜드 증시 | `og/c/services-restaurant-brands.png` |
| [`/c/services-restaurant-brands/맘스터치/`](https://lwg5421.github.io/ai-brand-market/c/services-restaurant-brands/%EB%A7%98%EC%8A%A4%ED%84%B0%EC%B9%98/) | 맘스터치 시세 10,540원 \| 외식 프랜차이즈 \| AI 브랜드 증시 | `og/c/services-restaurant-brands/맘스터치.png` |
| [`/q/restaurant-brands-best-general/`](https://lwg5421.github.io/ai-brand-market/q/restaurant-brands-best-general/) | "치킨 프랜차이즈 순위 알려줘" AI 6곳의 답 \| AI 브랜드 증시 | `og/q/restaurant-brands-best-general.png` |

설명 예(맘스터치): "맘스터치, 외식 프랜차이즈 업종 GenRank 1위. 게임 시세 10,540원, 지난주보다 +3.9%. AI 6곳의 의견과 답변을 보고 사고팔아요. 12월 20일 주 측정, 출처: GenRank.com". 사고팔기, 내 자산, 연습은 사람마다 다른 내용이라 같은 페이지 위에서 자바스크립트가 그리고 검색에 올리지 않습니다.

<p>
<img src="docs/img/home.png" width="200" alt="휴대폰 첫 화면(스크롤 전): 한 줄 소개, 검색, 이번 주 대장주 5개와 사기 버튼, 다음 결과 날짜">
<img src="docs/img/report.png" width="200" alt="휴대폰: 첫 화면 이번 주 시황. 사실마다 GenRank.com 근거 링크와 그 종목 사기 버튼">
<img src="docs/img/practice.gif" width="200" alt="휴대폰: 지난 7주로 연습하기. 종목을 사고 결과 보기를 누르면 한 주씩 지나가며 AI 지수와 견준 성적이 나옴">
<img src="docs/img/stock.png" width="200" alt="휴대폰: 종목 화면. 주간 봉 차트와 11월 1일 주에 샀다면">
</p>

## 이 증시에만 있는 것

| | 보여 주는 것 | 어디서 |
| --- | --- | --- |
| 바로 사기 | 대장주와 시황 종목 옆 [사기]. 처음 온 사람도 닉네임 한 칸 뒤 바로 사기 창 | 첫 화면 |
| 이번 주 시황 | 질문별 AI 답을 업종 전체에서 세어 찾은 사실과 근거 질문, 그 종목 사기 | 첫 화면 |
| AI 큰손 의견 | AI 6곳이 이 업종에서 이 브랜드를 각각 몇 위로 꼽았는지 | 종목 화면 |
| AI가 한 말 | AI 답변 원문에서 이 브랜드를 말한 한 문장 | 종목 화면 |
| 지난 7주로 연습 | 실제 지난 결과로 한 주씩 넘기며 AI 지수, 업종 1위만 산 사람과 성적 비교 | 첫 화면 버튼 |
| 공정한 시장 | '1위만 사기', '지난주 오른 종목 사기' 같은 공식 40가지로 시세 공식을 검사 | [검사 결과](docs/%EB%B0%B8%EB%9F%B0%EC%8A%A4_%EA%B2%B0%EA%B3%BC.md) |
| 증시의 틀 | 업종 14곳과 매주 바뀌는 테마 시장 4곳, 업종 10위까지 상장, AI 지수, 예약 주문, 일요일 휴장(측정) | 첫 화면, 사기 창 |

## GenRank 데이터를 어떻게 쓰나

| GenRank.com 데이터 | 이 증시에서 |
| --- | --- |
| 주간 점수와 순위 | 종목 시세와 차트(점수를 업종 안 AI 점유율로 바꿔 계산), 대장주, 시황의 대장주 교체 |
| AI별 언급 수 | 종목 화면 "AI 큰손 의견" |
| 질문마다 AI 답변(브랜드 순서) | 시황의 '1위가 AI의 첫 번째 답은 아니다', 질문 화면(AI마다 꼽은 브랜드와 순서), 종목 화면 "AI가 한 말" |
| AI가 인용한 출처 | 질문 화면 "AI가 참고한 출처", 시황의 AI가 참고한 곳 |

데이터를 보여 주는 곳마다 그 데이터가 나온 GenRank.com 페이지로 가는 링크를 붙입니다. 첫 화면은 대장주와 업종 목록 아래에 업종 페이지, 많이 움직인 종목 아래에 브랜드 페이지, 시황마다 업종·질문 페이지 링크가 있습니다. 업종·종목·질문 화면도 각각 GenRank.com 업종·브랜드·질문 페이지로 이어집니다.

## 1분 둘러보기

1. 첫 화면 **이번 주 대장주**에서 아무 종목의 **사기**를 누릅니다. 닉네임(미리 채워져 있음) 한 칸 뒤 사기 창이 열립니다.
2. **이번 주 시황**에서 1위인데 AI가 첫 번째로 꼽지 않은 종목, 대장주가 바뀐 업종과 그 질문을 보고, 사실 아래 버튼으로 그 종목을 삽니다.
3. **지난 7주로 1분 연습**을 누릅니다. 11월 1일 주로 돌아가 그 주 시세로 사고, **결과 보기**를 누를 때마다 한 주가 지나갑니다. 마지막에 내 수익률을 AI 지수, 업종 1위만 산 사람과 견줍니다.
4. 종목 화면(예: [맘스터치](https://lwg5421.github.io/ai-brand-market/c/services-restaurant-brands/%EB%A7%98%EC%8A%A4%ED%84%B0%EC%B9%98/))에서 주간 봉 차트, 11월 1일 주에 샀다면 지금 얼마인지, AI 큰손 의견, AI가 한 말을 봅니다. 결과는 일요일 측정 뒤 월요일 아침에 나옵니다.

## 공정한 시장

순위를 그대로 시세로 쓰면 공식만으로 이깁니다. 예시 데이터로 처음 시험했을 때 "지난주 오른 종목 5개 사기"가 83%의 주에서 이겼습니다. 그래서 증시 연구에서 시험된 공략 공식 40가지가 거래 비용을 빼고도 이기지 못하는지 검사하고, 이길 수 없도록 시세 공식을 맞췄습니다. 아직 아무도 모르는 변화(다음 주 AI가 어떤 브랜드를 더 언급할지)를 먼저 읽은 사람만 벌 수 있게 하는 것이 목표입니다.

- 기준 열 가지, 시도한 과정, 규칙 값: [docs/기준.md](docs/%EA%B8%B0%EC%A4%80.md)
- 공식 40가지 검사 결과: [docs/밸런스_결과.md](docs/%EB%B0%B8%EB%9F%B0%EC%8A%A4_%EA%B2%B0%EA%B3%BC.md) (실제 데이터는 공식마다 결과가 8주 쌓이면 판정합니다)
- 근거 논문: [docs/근거_논문.md](docs/%EA%B7%BC%EA%B1%B0_%EB%85%BC%EB%AC%B8.md)

## 서버 없는 판과 서버판

| | 서버 없는 판 (위 공개 주소) | 서버판 (Cloudflare Workers + D1) |
| --- | --- | --- |
| 기록 | 이 기기 브라우저. 링크나 QR로 다른 기기에 옮김 | 서버. 기기를 QR이나 8자리 코드로 연결 |
| 사고팔기 | 시장가, 예약 | 시장가, 예약, 지정가. 평일에는 사고팔 때마다 값이 움직임 |
| 성적 | AI 지수와 비교한 수익률 | 같음, 그리고 주간 순위표 |
| 지난 7주 연습 | 있음 | 있음 |

서버판 코드도 이 저장소에 있고, 이 컴퓨터에서 켜서 시험합니다(`npm run dev`, Cloudflare 계정 없이 됨). 파일 구조, 화면 규칙, 서버 API는 [docs/구조.md](docs/%EA%B5%AC%EC%A1%B0.md)에 있습니다.

## 데이터 흐름

```
GenRank.com API ──(tools/fetch_genrank.mjs, 키는 PC나 GitHub 비밀값에만)──▶ data/market.js ──▶ 브라우저(js/engine.js가 시세 계산)
                                                                              └──▶ 서버(같은 js/engine.js로 사고팔기 계산)
```

GenRank API는 브라우저에서 부를 수 없게 되어 있어서(CORS 없음), 받은 데이터를 파일로 만들어 화면이 읽습니다. 요청 한도: 사이트에서 받은 키는 분당 10번, 하루 100번입니다(공모전 개발 트랙 참가 계정은 분당 30번, 하루 1,000번). `/questions/results`는 질문 하나에 1번으로 셉니다. 스크립트는 분당 한도에 맞춰 간격을 두고, 시작 전에 오늘 남은 한도를 확인합니다. 같은 브랜드가 여러 업종에 상장돼 있으면, 질문의 답에 나온 브랜드는 그 질문의 업종 종목으로 잇습니다.

API 키는 저장소에 넣지 않습니다. 키는 환경변수 `GENRANK_API_KEY`로 주거나, 저장소 바로 바깥 폴더의 `genrank.env`에 `GENRANK_API_KEY=grk_...` 한 줄로 둡니다(`.gitignore`가 `*.env`를 막습니다).

## 시험

```bash
npm run test:server && npm run test:search && npm run test:quote   # 브라우저 없이
python tests/e2e_check.py        # 처음 온 사람의 흐름(설명 없이 바로 사기), 시황 숫자, 오류·느린 응답 화면 (Edge나 Chrome 필요)
python tests/practice_check.py   # 지난 7주 연습
python tests/trade_check.py      # 사기 창 금액과 실제 체결, 평단가, 주문
python tests/panel_check.py      # 화면 폭 15가지에서 배치
```

그 밖의 명령: `node tools/simulate.js`(공정한 시장 검사 → docs/밸런스_결과.md), `node tools/deploy_pages.mjs`(GitHub Pages에 올리기). 나머지 시험과 서버판 명령은 [docs/구조.md](docs/%EA%B5%AC%EC%A1%B0.md)에 있습니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다. 밸런스 기준과 근거 논문 조사에도 Claude Code의 조사 기능을 썼고, 논문 서지 사항(권, 호, 쪽)은 Crossref와 학술지 목차로 다시 확인했습니다.

외부 코드: 기록 옮기기 QR 코드는 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT, Kazuhiko Arase)로 그립니다(`js/vendor/`).
