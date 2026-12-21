# AI 브랜드 증시

AI가 추천하는 브랜드 순위로 하는 가상 주식 게임입니다.

- 브랜드마다 **AI 추천 점수**를 주가로 씁니다.
- AI 6곳(ChatGPT, Claude, Gemini, 네이버 등)에 매주 같은 질문을 하고, 그 답에서 브랜드 순위를 냅니다. 시세는 그 순위로 일주일에 한 번 바뀝니다.
- 가상 돈 1,000만 원으로 사고팔면서 수익률을 겨룹니다.

데이터 출처: [GenRank.com](https://www.genrank.com)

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
| `tools/simulate.js` | 밸런스 기준 B1~B7을 검사합니다. 전체 기간과, 앞 절반으로 맞추고 뒤 절반에서 보는 판정을 둘 다 통과해야 합니다. 결과는 `docs/밸런스_결과.md`에 남습니다. |
| `tools/check_worlds.mjs` | 예시 세계 19개(개발용 9, 처음 보는 10)에서 같은 방법이 통하는지 봅니다. 결과는 `docs/밸런스_검증.md`에 남습니다. |
| `tests/e2e_check.py` | 처음 온 사람의 흐름을 실제 브라우저로 끝까지 눌러 봅니다. |
| `docs/기준.md` | 심사 기준 대응표와 게임 밸런스 기준입니다. |

## 데이터 흐름

```
GenRank.com API ──(tools/fetch_genrank.mjs, 키는 PC에만)──▶ data/market.js ──▶ 브라우저(js/engine.js가 시세 계산)
```

API 키는 브라우저에 들어가지 않습니다. GenRank API는 브라우저에서 부를 수 없게 되어 있어서(CORS 없음), 받은 데이터를 파일로 만들어 화면이 읽습니다.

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

# 데이터를 새로 받았으면 (흐름 계수는 출력된 값을 js/config.js에 옮겨 적습니다)
node tools/simulate.js --calibrate                # 흐름 반영 계수 다시 계산
node tools/simulate.js --calibrate-cats           # 새 업종의 민감도만 정함 (지난 시세는 그대로)
node tools/check_worlds.mjs                       # 여러 예시 세계에서 다시 확인

# 화면 점검 (Edge나 Chrome 필요)
python tests/e2e_check.py
```

그다음 `index.html`을 더블클릭하면 됩니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다.
