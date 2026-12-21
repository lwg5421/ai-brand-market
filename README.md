# AI 브랜드 증시

AI가 추천하는 브랜드 순위로 하는 가상 주식 게임입니다.

- 브랜드마다 **AI 추천 점수**를 주가로 씁니다.
- AI 6곳(ChatGPT, Claude, Gemini, 네이버 등)에 매주 같은 질문을 하고, 그 답에서 브랜드 순위를 냅니다. 시세는 그 순위로 일주일에 한 번 바뀝니다.
- 가상 돈 1,000만 원으로 사고팔면서 수익률을 겨룹니다.

출처: GenRank.com ([genrank.com](https://www.genrank.com))

게임 시세와 수익률은 GenRank.com이 공개한 숫자로 이 게임이 계산한 값이고, GenRank.com의 발표가 아닙니다. GenRank.com은 이 게임이나 어떤 브랜드와도 제휴하거나 보증하지 않습니다. 가상 돈으로만 하는 무료 게임이고, 현금이나 상품으로 바꿀 수 있는 것은 없습니다.

## 구조

| 경로 | 하는 일 |
|---|---|
| `index.html`, `css/app.css`, `js/app.js` | 게임 화면입니다. 서버 없이 파일만으로 돌아갑니다. |
| `js/config.js` | 게임 규칙 값(시세 공식, 수수료, 한도)입니다. 밸런스는 여기서만 바꿉니다. |
| `js/engine.js` | 시세·사고팔기·AI 지수 계산입니다. 화면과 시뮬레이터가 같은 코드를 씁니다. |
| `data/market.js` | 시세 데이터입니다. 아래 스크립트가 만듭니다. |
| `data/balance.js` | 업종 민감도입니다. 업종마다 한 주 움직임이 비슷해지도록 시뮬레이터가 정합니다(자동 생성). |
| `tools/fetch_genrank.mjs` | GenRank API에서 데이터를 받아 `data/market.js`를 만듭니다. |
| `tools/make_sample.mjs` | 키 없이 화면을 볼 수 있게 예시 데이터를 만듭니다. |
| `tools/simulate.js` | 밸런스 기준 B1~B10을 검사합니다. 공략법 40가지(증시 논문에서 시험된 생각)가 거래 비용을 빼고도 이기는지 보고, 많이 시험한 효과까지 SPA 검정으로 봅니다. 전체 기간과, 앞 절반으로 맞추고 뒤 절반에서 보는 판정을 둘 다 통과해야 합니다. 결과는 `docs/밸런스_결과.md`에 남습니다. |
| `tools/check_worlds.mjs` | 예시 세계 41개(규칙을 고르는 데 쓴 21개, 고른 뒤 한 번만 본 20개)에서 같은 방법이 통하는지 봅니다. 결과와 지난 시도 이력은 `docs/밸런스_검증.md`에 남습니다. |
| `tests/e2e_check.py` | 처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 봅니다. |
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
| `GET /questions/results` | AI 답변 원문 → 종목 리포트 |

API 키는 저장소에 넣지 않습니다. 키는 `C:\dev\genrank.env` 에 `GENRANK_API_KEY=grk_...` 한 줄로 두거나, 환경변수 `GENRANK_API_KEY`로 줍니다.

## 실행

```bash
# 키가 아직 없으면 예시 데이터를 만듭니다
node tools/make_sample.mjs

# 키가 있으면 실제 데이터를 받습니다
node tools/fetch_genrank.mjs --probe   # 키와 한도 확인 (요청 1번)
node tools/fetch_genrank.mjs           # data/market.js 만들기

# 밸런스 확인
node tools/simulate.js
node tools/simulate.js --model ar|window4|blend|weekly   # 다른 시세 방식으로 비교 (기본은 js/config.js의 blend)

# 데이터를 새로 받았으면 (흐름 계수는 출력된 값을 js/config.js에 옮겨 적습니다)
node tools/simulate.js --calibrate                # 흐름 계수와 4주 합산 모형 값 다시 계산
node tools/simulate.js --calibrate-cats           # 새 업종의 민감도만 정함 (지난 시세는 그대로)
node tools/check_worlds.mjs                       # 여러 예시 세계에서 다시 확인

# 화면 점검 (Edge나 Chrome 필요)
python tests/e2e_check.py
```

그다음 `index.html`을 더블클릭하면 됩니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다. 밸런스 기준과 근거 논문 조사에도 Claude Code의 조사 기능을 썼고, 논문 서지 사항(권, 호, 쪽)은 Crossref와 학술지 목차로 다시 확인했습니다.
