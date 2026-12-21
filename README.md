# AI 브랜드 증시

AI가 추천하는 브랜드 순위로 하는 가상 주식 게임입니다.

- 브랜드마다 **AI 추천 점수**를 주가로 씁니다.
- AI 6곳(ChatGPT, Claude, Gemini, 네이버 등)에 매주 같은 질문을 하고, 그 답에서 브랜드 순위를 냅니다. 시세는 그 순위로 일주일에 한 번 바뀝니다.
- 가상 돈 1,000만 원으로 사고팔면서 수익률을 겨룹니다.

데이터 출처: [GenRank.com](https://www.genrank.com)

## 구조

| 경로 | 하는 일 |
|---|---|
| `index.html`, `app.css`, `app.js` | 게임 화면입니다. 서버 없이 파일만으로 돌아갑니다. |
| `data/market.js` | 시세 데이터입니다. `tools/fetch_genrank.mjs`가 만듭니다. |
| `tools/fetch_genrank.mjs` | GenRank API에서 데이터를 받아 `data/market.js`를 만듭니다. |

API 키는 저장소에 넣지 않습니다. 키는 `C:\dev\genrank.env` 에 `GENRANK_API_KEY=grk_...` 한 줄로 두거나, 환경변수 `GENRANK_API_KEY`로 줍니다.

## 실행

```bash
# 키가 아직 없으면 예시 데이터를 만듭니다
node tools/fetch_genrank.mjs --sample

# 키가 있으면 실제 데이터를 받습니다
node tools/fetch_genrank.mjs
```

그다음 `index.html`을 더블클릭하면 됩니다.

## 만든 방법

Claude Code(Anthropic)와 함께 만들었습니다. 게임 규칙과 화면 기획은 사람이 정했고, 코드는 대부분 AI가 썼습니다.
