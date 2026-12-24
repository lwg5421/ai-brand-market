// 종목 화면 'AI가 한 말': AI 답변 원문에서 그 브랜드가 나온 문장 하나를 그대로 골라 옵니다(마크다운 기호만 지움).
// 표의 한 줄("1 SK하이닉스 1억 8,500만 원"), 순위 나열("…: 1위, 맘스터치 2위, …"), 괄호 속 주소, 제목 줄처럼
// 문장이 아닌 조각은 고르지 않습니다. 맞는 문장이 없으면 고르지 않고, 화면에서는 그 칸을 숨깁니다.
// tools/fetch_genrank.mjs 가 쓰고, tests/quote_unit.mjs 가 시험합니다.

const ENT = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ' };
// 답 속 인용 표시로 붙은 긴 영문·숫자 조각 (예: dZ8ma8qxLqiNruEP8eac4Qk33)
// (붙임표가 섞인 것 포함: oawmaqKD-DiruEPoeiy-QU33). 소문자 뒤 대문자가 두 번 이상 나오는 마구잡이 글자일 때만
const TOKEN = '(?<![A-Za-z0-9_-])(?=[A-Za-z0-9_-]*\\d)(?=(?:[A-Za-z0-9_-]*[a-z][A-Z]){2})[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])';
const PARTICLE = '[은는이가을를의에도와과로만]';

export const clean = (s) => s
  .replace(/&(?:lt|gt|amp|quot|#39|nbsp);/g, (m) => ENT[m])
  .replace(/\[([^\]]+)\]\((?:https?:)?[^)]*\)/g, '$1')   // [글](주소) → 글
  .replace(/https?:\/\/\S+/g, '')
  .replace(/\[\d+(?:,\s*\d+)*\]/g, '')                   // [1], [2, 3] 인용 표시
  .replace(/[*_`#|]+/g, '')
  .replace(/^\s*>+\s*/, '')                               // 인용 줄 기호 (글 속 <제목>의 >는 그대로)
  .replace(/\\([~\-.()[\]])/g, '$1')                      // 마크다운 이스케이프 (\~ → ~)
  .replace(/^\s*(?:[-•·]|\d+[.)])\s*/, '')               // 목록 기호
  .replace(new RegExp(`\\s*${TOKEN}\\s*(?=${PARTICLE})`, 'g'), '') // "넷플릭스 조각 는" → "넷플릭스는"
  .replace(new RegExp(`\\s*${TOKEN}`, 'g'), '')
  .replace(/\s+/g, ' ')
  .replace(/\s+([,.!?):])/g, '$1')
  .replace(/([가-힣A-Za-z0-9)])\s+([은는을를])(?=\s)/g, '$1$2')     // 떨어진 조사: "아반떼 는" → "아반떼는"
  .trim()
  .replace(/^\(([^()]+)\)\.?$/, '$1')                     // 문장 전체를 감싼 괄호
  .trim();

export const MIN_LEN = 25;
export const MAX_LEN = 150;

// 문장으로 읽히는지: 한국어 문장 끝(다·요·죠·까)으로 끝나고, 표·순위 나열·주소 조각이 아님
export function isSentence(s) {
  if (!s || s.length < MIN_LEN || s.length > MAX_LEN) return false;
  if (!/(?:다|요|죠|까)[.!?…]?["'”’」』)\]]*$/.test(s)) return false;
  if (/(?:필요|중요|주요|수요|개요)[.!?]?$/.test(s)) return false;     // '요'로 끝나는 이름씨: 문장이 아니라 표의 칸
  if (/^\d+\s*(?:위|등|\s|[.)])/.test(s)) return false;                // 표의 한 줄, 순위 매김 줄
  if (/:\s*\d+\s*위/.test(s)) return false;                           // "…기준: 1위, …"
  if ((s.match(/\d+\s*위/g) || []).length >= 3) return false;          // 순위 나열
  if (/\((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?\)/i.test(s)) return false; // (support.cafe24.com)
  if ((s.match(/ \/ /g) || []).length >= 2) return false;              // 표를 한 줄로 이은 것
  if (/genrank/i.test(s)) return false;                               // 이 게임의 출처를 AI가 다시 인용한 문장
  if (/(?:위|아래)(?:의)? ?(?:표|목록|내용|자료)|이 자료|앞서 말|위에서 말|같은 (?:비교|조사|자료|표)에서|점수와의? 차이|(?:또 )?다른 (?:자료|조사)/.test(s)) return false; // 답의 다른 부분을 가리켜 따로 읽으면 뜻이 안 통함
  if (/\d+개 (?:답변|응답)|답변 중|AI (?:서비스 )?추천 순위|종합 점수|합산 (?:종합 )?점수|카테고리 \d+위/.test(s)) return false; // AI가 순위 자료(이 게임의 출처)를 다시 옮긴 말
  if (/^(?:특징|장점|단점|요약|참고|가격|위치|기간|팁|추천 이유)\s*[:：]/.test(s)) return false; // 표의 칸 이름으로 시작
  if (/^(?:더 )?자세한|공식 (?:페이지|홈페이지|사이트)에서/.test(s)) return false; // 안내 문구
  if (/[:：]$/.test(s.replace(/["'”’)\]]+$/, ''))) return false;
  return true;
}

// 문장 s에서 이름 k가 처음 '그 이름으로' 나오는 자리. 바로 뒤에 다른 글자가 붙어 다른 낱말이 되면 아님
// (쇼피 ≠ 쇼피파이, 바로 뒤가 조사·띄어쓰기·기호면 맞음)
function findName(ls, k) {
  let i = ls.indexOf(k);
  while (i >= 0) {
    const next = ls[i + k.length] || '';
    const hangulNext = /[가-힣]/.test(next);
    const asciiNext = /[a-z0-9]/.test(next) && /[a-z0-9]$/.test(k);
    if (!(hangulNext && !new RegExp(`^${PARTICLE}|^[처보랑께부까하]`).test(next)) && !asciiNext) return i;
    i = ls.indexOf(k, i + 1);
  }
  return -1;
}

// 문장이 이 브랜드에 대한 말인지 점수 (작을수록 좋음): 브랜드가 앞에 나올수록, 쉼표(다른 브랜드 나열)가 적을수록
function score(s, at) {
  const commas = (s.match(/[,，、·]/g) || []).length;
  return at / s.length + commas * 0.12 + (s.length > 120 ? 0.2 : 0);
}

// 첫 번째 답의 근거로 쓸 문장인지: 그 브랜드를 첫 번째라고 말하지 않는 문장은 뺍니다.
// ("장윤정은 같은 순위에서 2위…", "1위는 송가인, 장윤정은…"처럼 읽으면 첫 번째 답과 어긋나는 문장)
const OTHER_RANK = /(?<!\d)(?:[2-9]|[1-9]\d)\s*(?:위|등)(?!\d)|(?:두|세|네|다섯|여섯) ?번째|(?:2|3|4|5)nd|second|third/i;
export function namesFirst(ls, at, key) {
  if (OTHER_RANK.test(ls)) return false;
  const m = /(?<!\d)1\s*(?:위|등)|첫 ?번째|가장 먼저/.exec(ls);
  if (!m) return true;
  const end = m.index + m[0].length;
  const after = at - end;                       // "1위는 장윤정", "1위 장윤정"
  const before = m.index - (at + key.length);   // "장윤정이 1위", "장윤정은 첫 번째로"
  // 1위가 앞의 다른 이름 것이면("송가인이 1위, 장윤정…", "송가인 1위, 장윤정…") 뒤에 온 이름은 첫 번째가 아님
  const taken = (/^1/.test(m[0]) && /(?:이|가|은|는)\s*$/.test(ls.slice(0, m.index))) || /[,，、]/.test(ls.slice(end, Math.max(end, at)));
  return (after >= 0 && after <= 5 && !taken) || (before >= 0 && before <= 6);
}

// text에서 names 가운데 하나가 든 좋은 문장 { text, score } 또는 null
// opts.first: 첫 번째 답의 근거 문장만 (위 namesFirst)
export function excerpt(text, names, opts = {}) {
  if (!text) return null;
  const lower = (s) => s.toLowerCase();
  const keys = [...new Set(names.filter(Boolean).map(lower))];
  let best = null;
  for (const line of text.split(/\n+/)) {
    if (line.includes('|')) continue; // 표의 줄: 칸이 이어 붙어 문장이 되지 않음
    for (const raw of line.split(/(?<=[.!?。])\s+/)) {
      const s = clean(raw);
      if (!isSentence(s)) continue;
      const ls = lower(s);
      let at = Infinity, key = '';
      for (const k of keys) { const i = findName(ls, k); if (i >= 0 && i < at) { at = i; key = k; } }
      if (!Number.isFinite(at)) continue;
      if (opts.first && !namesFirst(ls, at, key)) continue;
      const sc = score(s, at);
      if (!best || sc < best.score) best = { text: s, score: sc };
    }
  }
  return best;
}
