# AI 브랜드 증시

AI가 추천하는 브랜드 순위로 하는 가상 주식 게임입니다.

GenRank.com은 매주 일요일 AI 6곳(ChatGPT, Claude, Gemini, 네이버 등)에 같은 질문을 하고, 그 답에서 브랜드 순위를 냅니다. 이 게임에서는 그 순위 변화가 브랜드의 시세가 됩니다. 가상 돈 1,000만 원으로 다음 주에 AI가 더 추천할 브랜드를 사고, 월요일 아침에 나온 결과로 내 판단이 AI 지수(상장 종목 평균)를 이겼는지 봅니다.

**바로 해 보기: https://lwg5421.github.io/ai-brand-market/** (가입과 설치 없음, 휴대폰과 PC)

출처: GenRank.com ([genrank.com](https://www.genrank.com)). 지금 들어 있는 데이터는 GenRank.com API로 받은 2026-10-25 ~ 2026-12-20 (9주), 업종 30개, 종목 799개, 질문 181개입니다. 화면마다 측정 주를 붙입니다.

게임 시세와 수익률은 GenRank.com이 공개한 숫자로 이 게임이 계산한 값이고, GenRank.com의 발표가 아닙니다. GenRank.com은 이 게임이나 어떤 브랜드와도 제휴하거나 보증하지 않습니다. 가상 돈으로만 하는 무료 게임이고, 현금이나 상품으로 바꿀 수 있는 것은 없습니다.

<p>
<img src="docs/img/practice.gif" width="250" alt="지난 7주로 연습하기: 종목을 사고 결과 보기를 누르면 한 주씩 지나가며 AI 지수와 견준 성적이 나옴">
<img src="docs/img/stock.png" width="250" alt="종목 화면: 주간 봉 차트와 11월 1일 주에 샀다면">
<img src="docs/img/question.png" width="250" alt="질문 화면: AI마다 꼽은 브랜드와 순서, 여러 AI가 함께 꼽은 브랜드">
</p>

## 1분 둘러보기

실전 결과는 매주 월요일에 나오므로, 처음 온 사람은 지난 7주로 먼저 해 볼 수 있습니다.

1. 첫 화면에서 **지난 7주로 먼저 연습하기**를 누릅니다. 11월 1일 주로 돌아가 그 주 시세로 종목을 사고, **결과 보기**를 누를 때마다 한 주가 지나갑니다. 마지막 주에는 내 수익률을 AI 지수, 업종 1위만 산 사람과 견줘 보여 줍니다.
2. 종목 화면(예: [맘스터치](https://lwg5421.github.io/ai-brand-market/c/services-restaurant-brands/%EB%A7%98%EC%8A%A4%ED%84%B0%EC%B9%98/))에서 주간 봉 차트, 11월 1일 주에 샀다면 지금 얼마인지, AI 여섯이 이 업종에서 이 브랜드를 몇 위로 꼽았는지(AI 큰손 의견), AI 답변 속 한 문장(AI가 한 말)을 봅니다.
3. 질문 화면(예: [치킨 프랜차이즈 순위 알려줘](https://lwg5421.github.io/ai-brand-market/q/restaurant-brands-best-general/))에서 AI마다 꼽은 브랜드와 순서, 여러 AI가 함께 꼽은 브랜드, AI가 참고한 출처를 봅니다.
4. **1,000만 원 받고 시작하기**로 실전을 시작합니다. 월요일부터 토요일까지 사고팔고, 일요일 측정이 끝나면 월요일 아침에 결과가 나옵니다.

## GenRank 데이터를 어떻게 쓰나

AI 추천 순위표는 한 번 보면 끝입니다. 내 판단을 걸어 두면, 월요일마다 AI의 답이 어떻게 바뀌었는지 다시 보게 됩니다. 이 게임은 GenRank.com 데이터 네 가지를 각각 다른 곳에 씁니다.

| GenRank.com 데이터 | 게임에서 |
| --- | --- |
| 주간 점수와 순위 변화 | 종목 시세와 차트. 점수를 업종 안 AI 점유율로 바꿔 계산합니다. |
| AI별 언급 수 | 종목 화면 "AI 큰손 의견": AI 여섯이 이 업종에서 이 브랜드를 몇 위로 꼽았는지 |
| 질문마다 AI 답변 원문 | 종목 화면 "AI가 한 말", 질문 화면(AI마다 꼽은 브랜드와 순서, 여러 AI가 함께 꼽은 브랜드) |
| AI가 인용한 출처 | 질문 화면 "AI가 참고한 출처" |

데이터를 보여 주는 화면마다 그 데이터가 나온 GenRank.com 페이지(업종, 브랜드, 질문)로 가는 링크를 붙입니다.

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
| `GET /questions/results` | AI 답변 원문 → 종목 화면 "AI가 한 말", 질문 페이지(AI마다 꼽은 브랜드와 순서, AI가 인용한 출처) |

요청 한도: 사이트에서 받은 키는 분당 10번, 하루 100번입니다(공모전 개발 트랙 참가 계정은 분당 30번, 하루 1,000번). 업종 하나에 3번, `/questions/results`는 질문 하나에 1번으로 셉니다. 스크립트는 분당 한도에 맞춰 간격을 두고, 시작 전에 오늘 남은 한도를 확인하고, 받은 응답을 `tools/cache/`에 저장해 같은 응답을 다시 받지 않습니다(ETag로 바뀐 것만).

API 키는 저장소에 넣지 않습니다. 키는 환경변수 `GENRANK_API_KEY`로 주거나, 저장소 바로 바깥 폴더의 `genrank.env`에 `GENRANK_API_KEY=grk_...` 한 줄로 둡니다(`.gitignore`가 `*.env`를 막습니다).

## 실행

데이터(`data/market.js`)가 저장소에 들어 있어서, 키 없이 바로 사이트를 만들어 볼 수 있습니다.

```bash
node tools/build_site.mjs               # 배포할 사이트를 _site/에 만들기 (업종·종목·질문 페이지 1,011개)
python -m http.server 8000 -d _site     # http://localhost:8000 에서 보기

node tools/fetch_genrank.mjs --if-new   # 새 측정 결과가 있을 때만 받기 (키 필요)
node tools/simulate.js                  # 공정한 시장 기준 검사 → docs/밸런스_결과.md
node tools/deploy_pages.mjs             # GitHub Pages에 올리기
```

시험:

```bash
npm run test:server && npm run test:search && npm run test:quote   # 브라우저 없이
python tests/e2e_check.py        # 처음 온 사람의 흐름 (Edge나 Chrome 필요, 휴대폰·PC 크기)
python tests/practice_check.py   # 지난 7주 연습
python tests/trade_check.py      # 사기 창 금액과 실제 체결, 평단가, 주문
```

나머지 시험과 서버판 명령은 [docs/구조.md](docs/%EA%B5%AC%EC%A1%B0.md)에 있습니다.

## 페이지 주소

검색엔진이 페이지마다 따로 읽을 수 있게, 내용이 든 HTML을 미리 만들어 둡니다. 사고팔기와 내 자산은 같은 페이지 위에서 자바스크립트가 내 기록에 맞춰 다시 그립니다.

| 주소 | 내용 |
| --- | --- |
| `/` | 첫 화면: 무엇을 하는지, 이렇게 해요(한 주의 흐름), 시작하기, 지난 7주로 연습하기, 이번 주 시장 |
| `/c/{업종}/` | 업종의 종목 시세와 순위, 이 업종에서 AI에게 묻는 질문 |
| `/c/{업종}/{브랜드}/` | 종목 봉 차트, 범위 막대, GenRank 순위, AI 큰손 의견, AI가 한 말 |
| `/q/{질문}/` | 그 질문에 AI마다 꼽은 브랜드와 순서, AI가 참고한 출처 |
| `/#/practice` | 지난 7주로 연습하기 (기록은 이 기기에만) |
| `/#/me` | 내 자산 (사람마다 다른 내용이라 검색에 올리지 않음) |
| `/#/rank` | 주간 순위 (서버판) |

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다. 밸런스 기준과 근거 논문 조사에도 Claude Code의 조사 기능을 썼고, 논문 서지 사항(권, 호, 쪽)은 Crossref와 학술지 목차로 다시 확인했습니다.

외부 코드: 기록 옮기기 QR 코드는 [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 2.0.4 (MIT, Kazuhiko Arase)로 그립니다(`js/vendor/`).
