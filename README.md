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
| `index.html`, `css/app.css`, `js/app.js` | 게임 화면입니다. 서버 없이 파일만으로 돌아갑니다. `index.html`은 개발용 첫 화면입니다. |
| `js/views.js` | 화면 그리기입니다. 브라우저와 정적 페이지 생성이 같은 코드를 씁니다. |
| `tools/build_site.mjs` | 배포할 사이트를 `_site/`에 만듭니다. 업종·종목·질문마다 내용이 든 HTML, 제목·설명·공유 그림, `sitemap.xml`, `robots.txt`. |
| `tools/make_og.py` | 링크 공유 그림을 만듭니다. `--pages`를 붙이면 페이지마다 한 장씩. |
| `js/config.js` | 게임 규칙 값(시세 공식, 수수료, 한도)입니다. 밸런스는 여기서만 바꿉니다. |
| `js/engine.js` | 시세·사고팔기·AI 지수 계산입니다. 화면과 시뮬레이터가 같은 코드를 씁니다. |
| `data/market.js` | 시세 데이터입니다. 아래 스크립트가 만듭니다. |
| `data/balance.js` | 업종 민감도입니다. 업종마다 한 주 움직임이 비슷해지도록 시뮬레이터가 정합니다(자동 생성). |
| `tools/fetch_genrank.mjs` | GenRank API에서 데이터를 받아 `data/market.js`를 만듭니다. |
| `tools/make_sample.mjs` | 키 없이 화면을 볼 수 있게 예시 데이터를 만듭니다. |
| `tools/simulate.js` | 밸런스 기준 B1~B10을 검사합니다. 공략법 40가지(증시 논문에서 시험된 생각)가 거래 비용을 빼고도 이기는지 보고, 많이 시험한 효과까지 SPA 검정으로 봅니다. 전체 기간과, 앞 절반으로 맞추고 뒤 절반에서 보는 판정을 둘 다 통과해야 합니다. 결과는 `docs/밸런스_결과.md`에 남습니다. |
| `tools/check_worlds.mjs` | 예시 세계 41개(규칙을 고르는 데 쓴 21개, 고른 뒤 한 번만 본 20개)에서 같은 방법이 통하는지 봅니다. 결과와 지난 시도 이력은 `docs/밸런스_검증.md`에 남습니다. |
| `tests/e2e_check.py` | 처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 봅니다. 휴대폰 크기와 PC 크기, 기록 옮기기(PC → 휴대폰)까지 봅니다. |
| `js/vendor/qrcode.js` | 기록 옮기기 QR 코드를 그리는 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT, Kazuhiko Arase). 옮기기 창을 열 때만 불러옵니다. 라이선스: `js/vendor/LICENSE-qrcode-generator.txt` |
| `docs/기준.md` | 심사 기준 대응표와 게임 밸런스 기준입니다. |
| `docs/근거_논문.md` | 시세 규칙과 밸런스 기준의 근거 논문, 보상 설계에 참고한 연구입니다. |

## 데이터 흐름

```
GenRank.com API ──(tools/fetch_genrank.mjs, 키는 PC에만)──▶ data/market.js ──▶ 브라우저(js/engine.js가 시세 계산)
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
node tools/fetch_genrank.mjs --weeks 52  # data/market.js 만들기 (기본 업종 12개 + 테마 8개, --core, --themes로 바꿈)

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
```

빨리 보기만 하려면 `index.html`을 더블클릭해도 됩니다.

## 페이지 주소

검색엔진이 페이지마다 따로 읽을 수 있게, 내용이 든 HTML을 미리 만들어 둡니다. 사고팔기와 내 자산은 이 기기에만 저장되고, 같은 페이지 위에서 자바스크립트가 내 기록에 맞춰 다시 그립니다.

| 주소 | 내용 |
| --- | --- |
| `/` | 첫 화면: 무엇을 하는지, 시작하기, 이번 주 시장 |
| `/c/{업종}/` | 업종의 종목 시세와 순위, 이 업종에서 AI에게 묻는 질문 |
| `/c/{업종}/{브랜드}/` | 종목 시세 차트, GenRank 순위, AI별 언급, AI가 한 말 |
| `/q/{질문}/` | 그 질문에 AI마다 꼽은 브랜드와 순서 |
| `/#/me`, `/#/practice` | 내 자산, 연습 모드 (이 기기에만 있는 내용이라 검색에 올리지 않음) |

## 휴대폰과 PC

같은 주소, 같은 코드입니다. 화면 폭에 따라 배치만 바뀝니다.

- 휴대폰(1023px 이하): 아래 탭, 한 줄 배치, 아래에 고정된 사기·팔기 버튼, 아래에서 올라오는 주문 창
- PC(1024px 이상): 왼쪽 메뉴(내 자산 요약, 출처와 측정 주), 두 칸 배치, 오른쪽 칸의 주문 판(가진 현금, 더 살 수 있는 금액), 화면 가운데 주문 창, 제목 위 경로, 넓은 화면(1360px 이상)에서는 업종 등락 막대

기록은 서버 없이 각 기기의 브라우저(localStorage)에 저장됩니다. 다른 기기에서 이어 하려면 **내 자산 → 기록 옮기기**에서 QR 코드를 휴대폰 카메라로 찍거나 링크를 복사해 엽니다.

- 기록은 주소의 `#move=` 뒤에 압축(deflate)해서 담습니다. `#` 뒤는 서버로 보내지지 않고, 링크를 열면 주소창에서 바로 지웁니다.
- 가져오기 전에 닉네임·자산·거래 수를 보여 주고, 그 기기에 이미 기록이 있으면 지워진다고 먼저 알립니다. 링크로 들어온 값은 모양을 확인하고, 지금 데이터에 없는 종목이 있으면 받지 않습니다.
- 옮긴 뒤에는 두 기기의 기록이 따로 움직입니다. 자동으로 맞추려면 서버와 저장소가 필요해서 다음 단계로 남겨 두었습니다.

데이터를 보여 주는 페이지마다 GenRank.com의 원래 페이지(업종, 브랜드, 질문)로 가는 링크와 측정 주를 붙입니다. 예시 데이터로 만든 사이트는 지어낸 순위가 검색에 오르지 않도록 `noindex`를 붙이고 GenRank.com 링크를 숨깁니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다. 밸런스 기준과 근거 논문 조사에도 Claude Code의 조사 기능을 썼고, 논문 서지 사항(권, 호, 쪽)은 Crossref와 학술지 목차로 다시 확인했습니다.
