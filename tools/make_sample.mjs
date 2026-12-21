// 예시 데이터 생성기. API 키 없이 화면과 밸런스 시뮬레이터를 돌려 보기 위한 가짜 데이터입니다.
// 실제 GenRank 순위가 아닙니다. 화면에는 "예시 데이터"라고 크게 표시됩니다.
//
// GenRank처럼 만들기 위해: 매주 AI 6곳이 질문에 답하며 브랜드를 언급하고(이항분포),
// 점수는 최근 4주 언급을 AI 가중치로 합친 값입니다. 그래서 순위에 관성이 생깁니다.
//
// 사용: node tools/make_sample.mjs [--weeks 20] [--seed 52] [--out 파일]

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, def) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? Number(process.argv[i + 1]) : def;
};
const WEEKS = arg('weeks', 26); // tools/check_worlds.mjs 와 같은 길이
const SEED = arg('seed', 52);
const LAST_WEEK = '2026-12-20';

// 재현 가능한 난수
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const gauss = () => {
  let u = 0, v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const binom = (n, p) => { let k = 0; for (let i = 0; i < n; i++) if (rnd() < p) k++; return k; };

const MODELS = [
  { id: 'sample/chatgpt', name: 'ChatGPT', weight: 0.22 },
  { id: 'sample/google-ai-overview', name: '구글 AI 개요', weight: 0.22 },
  { id: 'sample/naver-ai-briefing', name: '네이버 AI 브리핑', weight: 0.16 },
  { id: 'sample/gemini', name: 'Gemini', weight: 0.14 },
  { id: 'sample/naver-ai-tab', name: '네이버 AI탭', weight: 0.13 },
  { id: 'sample/claude', name: 'Claude', weight: 0.13 },
];

const SECTORS = [
  ['products', '제품'], ['services', '서비스'], ['software', '소프트웨어 및 디지털 제품'],
  ['content', '콘텐츠 및 미디어'], ['people', '인물'], ['places', '장소 및 위치'],
  ['animals', '동물 및 자연'], ['digital-assets', '디지털 및 가상 자산'],
  ['concepts', '개념 및 지식'], ['activities', '활동 및 실천'],
].map(([key, name]) => ({ key, name }));

// [key, 이름, 섹터, kind, 질문, 브랜드 12개(처음 순위 순)]
const CATS = [
  ['restaurant-brands', '외식 프랜차이즈', 'services', 'core', '요즘 인기 있는 외식 프랜차이즈 추천해 줘',
    ['맘스터치', '샐러디', '버거킹', '동대문 엽기떡볶이', 'BBQ', '교촌치킨', '롯데리아', '맥도날드', '서브웨이', '파리바게뜨', '본죽', '이삭토스트']],
  ['video-streaming', '영상 스트리밍 앱', 'software', 'core', '영상 스트리밍 앱 추천해 줘',
    ['넷플릭스', 'TVING', '쿠팡플레이', '디즈니+', 'Wavve', '왓챠', '유튜브 프리미엄', '애플TV+', '라프텔', '아마존 프라임 비디오', 'U+모바일tv', '시리즈온']],
  ['live-streaming', '라이브 스트리밍 플랫폼', 'software', 'core', '라이브 방송 보기 좋은 플랫폼 어디야?',
    ['치지직', 'SOOP', 'YouTube Live', '트위치', '팬더티비', '틱톡 라이브', '인스타그램 라이브', '카카오TV', '플렉스TV', '팝콘TV', '위버스', '클립']],
  ['banks', '은행 및 뱅킹', 'services', 'core', '쓰기 편한 은행 앱 추천해 줘',
    ['카카오뱅크', '토스뱅크', 'KB국민은행', '신한은행', '하나은행', '우리은행', 'NH농협은행', '케이뱅크', 'IBK기업은행', 'SC제일은행', '부산은행', '우체국예금']],
  ['ecommerce', '이커머스 플랫폼', 'software', 'core', '온라인 쇼핑몰 만들 때 쓸 플랫폼 추천해 줘',
    ['스마트스토어', 'Cafe24', 'Shopify', '쿠팡', '11번가', 'G마켓', '아임웹', '고도몰', '메이크샵', '옥션', '에이블리', '위메프']],
  ['toys', '장난감', 'products', 'core', '아이 선물로 좋은 장난감 브랜드 알려 줘',
    ['레고', '스마트베어 튤립 사운드북', '피셔프라이스', '뽀로로', '타요', '실바니안 패밀리', '플레이모빌', '핫휠', '바비', '콩순이', '헬로카봇', '미미월드']],
  ['board-games', '보드게임 및 퍼즐', 'products', 'core', '친구들이랑 할 만한 보드게임 추천해 줘',
    ['할리갈리', '스팟 잇!', '다빈치 코드', '루미큐브', '젠가', '부루마불', '카탄', '스플렌더', '우노', '아줄', '티켓 투 라이드', '코드네임']],
  ['korean-films', '한국 영화', 'content', 'core', '꼭 봐야 할 한국 영화 추천해 줘',
    ['기생충', '살인의 추억', '극한직업', '올드보이', '부산행', '명량', '괴물', '범죄도시', '신과함께', '헤어질 결심', '택시운전사', '베테랑']],
  ['trot', '트로트', 'people', 'core', '요즘 인기 있는 트로트 가수 누구야?',
    ['송가인', '임영웅', '장윤정', '영탁', '이찬원', '홍진영', '김연자', '나훈아', '정동원', '주현미', '박현빈', '진성']],
  ['attractions', '관광 명소', 'places', 'core', '서울에서 가 볼 만한 곳 추천해 줘',
    ['N서울타워', '국립중앙박물관', '서울숲', '경복궁', '롯데월드타워', '북촌한옥마을', '광장시장', '더현대 서울', '창덕궁', '남산공원', '한강공원', '덕수궁']],
  ['crypto', '암호화폐', 'digital-assets', 'core', '요즘 주목받는 암호화폐 알려 줘',
    ['이더리움', '비트코인', 'Solana', 'XRP', '도지코인', '카르다노', 'BNB', '폴카닷', '체인링크', '아발란체', '트론', '스텔라루멘']],
  ['athletes', '운동선수 및 스포츠 인물', 'people', 'core', '가장 유명한 운동선수는 누구야?',
    ['Lionel Messi', '마이클 조던', 'Cristiano Ronaldo', '손흥민', '김연아', '오타니 쇼헤이', '이강인', '페이커', '류현진', '박지성', '르브론 제임스', '안세영']],
  // 테마 업종: 매주 4개씩 돌아가며 열립니다.
  ['philosophy', '철학 및 윤리', 'concepts', 'theme', '삶에 도움이 되는 철학 사상 알려 줘',
    ['실존주의', '스토아 학파', '유교', '공리주의', '칸트 윤리학', '도가 사상', '불교 철학', '실용주의', '덕 윤리', '사회계약론', '허무주의', '현상학']],
  ['wild-animals', '야생 동물', 'animals', 'theme', '멸종 위기 야생 동물 알려 줘',
    ['바키타', '자바 코뿔소', '북부흰코뿔소', '아무르표범', '수마트라 호랑이', '산악고릴라', '대왕판다', '반달가슴곰', '북극곰', '오랑우탄', '상괭이', '저어새']],
  ['spiritual', '영적 및 종교 활동', 'activities', 'theme', '마음 쉬러 갈 만한 곳이나 활동 추천해 줘',
    ['템플스테이', '템플스테이 휴식형', '마음수련 메인센터', '명상', '요가', '산티아고 순례길', '피정', '사찰음식 체험', '108배', '위빠사나', '묵상', '싱잉볼']],
  ['career-theory', '커리어 및 직무 개발', 'concepts', 'theme', '진로 고민할 때 참고할 이론 알려 줘',
    ['홀랜드의 직업적성 이론', '수퍼의 전생애 진로발달 이론', '계획된 우연 이론', '사회인지진로이론', '크롬볼츠 진로결정 이론', '긴즈버그 진로발달 이론', '파슨스 특성요인 이론', '로의 욕구 이론', '진로 구성주의 이론', '프로틴 커리어', '무경계 경력', '커리어 앵커']],
  ['psychology', '심리 및 행동', 'concepts', 'theme', '성격 알아보는 검사나 이론 추천해 줘',
    ['Myers-Briggs Type Indicator', '에니어그램', '5요인 모델 (Big Five)', 'DISC', '매슬로 욕구 단계', '애착 이론', '인지행동치료', '성장 마인드셋', '그릿', '플로우 이론', '학습된 무기력', '더닝-크루거 효과']],
  ['farm-animals', '농장 동물', 'animals', 'theme', '우리나라 대표 농장 동물 알려 줘',
    ['한우', '제주흑우', '칙소', '제주 흑돼지', '토종닭', '홀스타인', '산양', '오리', '거위', '알파카', '칠면조', '당나귀']],
  ['horses', '말 및 승마', 'animals', 'theme', '승마 배울 때 알아 둘 말 품종 알려 줘',
    ['서러브레드', '쿼터호스', '웜블러드', '아랍종', '제주마', '프리지안', '아팔루사', '클라이데스데일', '페르슈롱', '셰틀랜드 포니', '안달루시안', '한라마']],
  ['nft', 'NFT 및 디지털 수집품', 'digital-assets', 'theme', '유명한 NFT 컬렉션 알려 줘',
    ['CryptoPunks', 'Bored Ape Yacht Club', 'OpenSea', 'Azuki', 'Pudgy Penguins', 'Art Blocks', 'Doodles', 'Moonbirds', '메타콩즈', 'Magic Eden', 'Blur', 'World of Women']],
];

// 주 날짜 (일요일, 오래된 순)
const weeks = [];
{
  const last = new Date(LAST_WEEK + 'T00:00:00Z');
  for (let i = WEEKS - 1; i >= 0; i--) {
    const d = new Date(last.getTime() - i * 7 * 86400000);
    weeks.push(d.toISOString().slice(0, 10));
  }
}

const WARMUP = 4; // 4주 합산을 채우려고 앞에 더 돌리는 주
const TRIALS = 14; // 업종마다 AI 한 곳이 한 주에 받는 질문 수

const categories = [];
const stocks = [];
const totals = {};
const weeklyTotals = {}; // 그 주 한 주치 언급만 센 합계 (4주 합산 아님)
const weeklyTrials = {}; // [주][AI] 그 주 답 수
const floors = {};
const ai = {};
const aiTrials = {};
const reports = {};
const questions = [];

for (const [key, name, sector, kind, question, brands] of CATS) {
  categories.push({ key, name, sector, kind, question });
  const n = brands.length;
  // 브랜드의 숨은 인기도(로그), AI별 취향, 시장 밖 브랜드 몫
  const base = brands.map((_, i) => -0.32 * i + 0.25 * gauss());
  const lam = base.slice();
  const bias = brands.map(() => MODELS.map(() => 0.45 * gauss()));
  const volat = 0.06 + 0.06 * rnd(); // 업종마다 움직임의 크기가 다름
  const mentions = []; // [week][brand][model]
  for (let w = 0; w < WEEKS + WARMUP; w++) {
    if (w > 0) {
      for (let i = 0; i < n; i++) {
        lam[i] += volat * gauss() + 0.06 * (base[i] - lam[i]);
        if (rnd() < 0.025) lam[i] += 0.7 * gauss(); // 가끔 큰 사건
      }
    }
    const row = [];
    for (let i = 0; i < n; i++) {
      const cells = [];
      for (let m = 0; m < MODELS.length; m++) {
        const z = Math.exp(lam[i] + bias[i][m]);
        const p = Math.min(0.92, 0.9 * z / (1 + z) * 0.9);
        cells.push(binom(TRIALS, p));
      }
      row.push(cells);
    }
    mentions.push(row);
  }

  // 점수 = 최근 4주 언급 × AI 가중치 합
  const scoreRows = [];
  for (let w = WARMUP; w < WEEKS + WARMUP; w++) {
    const sc = [];
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = 0; k < 4; k++) {
        const cells = mentions[w - k][i];
        for (let m = 0; m < MODELS.length; m++) s += cells[m] * MODELS[m].weight * 10;
      }
      sc.push(Math.round(s * 10) / 10);
    }
    scoreRows.push(sc);
  }

  // 한 주치 점수 = 그 주 언급 × AI 가중치 (GenRank /questions/{slug}/history 의 주별 언급을 모은 것과 같은 모양)
  const weekRows = [];
  for (let w = WARMUP; w < WEEKS + WARMUP; w++) {
    weekRows.push(mentions[w].map((cells) => Math.round(cells.reduce((a, c, m) => a + c * MODELS[m].weight * 10, 0) * 10) / 10));
  }
  const othersFrac = 0.25 + 0.2 * ((key.length * 7) % 10) / 10;
  weeklyTotals[key] = weekRows.map((row) => Math.round(row.reduce((a, v) => a + v, 0) * (1 + othersFrac)));
  weeklyTrials[key] = weekRows.map(() => MODELS.map(() => TRIALS)); // 그 주 AI마다 받은 답 수

  totals[key] = [];
  floors[key] = [];
  const ranksByBrand = brands.map(() => []);
  const scoresByBrand = brands.map(() => []);
  for (let w = 0; w < WEEKS; w++) {
    const sc = scoreRows[w];
    const order = sc.map((s, i) => [s, i]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0]);
    const named = order.reduce((a, [s]) => a + s, 0);
    // 12개 밖의 브랜드들(50위까지)이 차지하는 몫: 업종마다 25~45%
    const others = named * othersFrac;
    totals[key].push(Math.round(named + others));
    floors[key].push(Math.max(1, Math.round(order.length ? order[order.length - 1][0] * 0.15 : 1)));
    order.forEach(([s, i], r) => { ranksByBrand[i][w] = r + 1; scoresByBrand[i][w] = s; });
    for (let i = 0; i < n; i++) {
      if (ranksByBrand[i][w] == null) { ranksByBrand[i][w] = null; scoresByBrand[i][w] = null; }
    }
  }

  aiTrials[key] = MODELS.map(() => TRIALS * 4);
  brands.forEach((b, i) => {
    const id = key + ':' + i;
    stocks.push({ id, cat: key, name: b, ranks: ranksByBrand[i], scores: scoresByBrand[i], weekly: weekRows.map((row) => row[i]) });
    // 마지막 4주 AI별 언급 수 (GenRank matrix 와 같은 모양)
    const lastW = WEEKS + WARMUP - 1;
    ai[id] = MODELS.map((_, m) => {
      let s = 0;
      for (let k = 0; k < 4; k++) s += mentions[lastW - k][i][m];
      return s;
    });
  });

  // 질문 페이지(예시): 마지막 주에 AI마다 많이 꼽은 순서. 난수를 더 쓰지 않아서 시세는 그대로입니다.
  {
    const lastW = WEEKS + WARMUP - 1;
    questions.push({
      slug: key + '-1', cat: key, text: question, week: weeks[WEEKS - 1], sample: true,
      answers: MODELS.map((mdl, m) => ({
        model: mdl.id,
        brands: brands.map((b, i) => [mentions[lastW][i][m], i]).filter(([k]) => k > 0)
          .sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, 5)
          .map(([, i], r) => ({ id: key + ':' + i, name: brands[i], rank: r + 1 })),
      })),
    });
  }

  // 종목 리포트(예시): 마지막 주 상위 3개
  const lastRanks = brands.map((b, i) => [ranksByBrand[i][WEEKS - 1], i]).filter(([r]) => r != null).sort((a, b) => a[0] - b[0]);
  for (const [, i] of lastRanks.slice(0, 3)) {
    const bestModel = ai[key + ':' + i].indexOf(Math.max(...ai[key + ':' + i]));
    reports[key + ':' + i] = {
      q: question,
      slug: key + '-1',
      model: MODELS[bestModel].id,
      text: '(예시 문장) ' + brands[i] + '은(는) ' + name + ' 질문에서 자주 먼저 언급돼요. 실제 데이터가 들어오면 이 자리에 AI 답변 원문이 나와요.',
    };
  }
}

// 테마 일정: 주마다 테마 업종 4개를 돌아가며 엽니다.
const themePool = categories.filter((c) => c.kind === 'theme').map((c) => c.key);
const themes = {};
weeks.forEach((wk, w) => {
  const open = [];
  for (let k = 0; k < 4; k++) open.push(themePool[(w * 3 + k) % themePool.length]);
  themes[wk] = [...new Set(open)];
});

const data = {
  version: 1,
  source: 'sample',
  generatedAt: new Date().toISOString(),
  weeks,
  models: MODELS.map(({ id, name, weight }) => ({ id, name, weight })),
  sectors: SECTORS,
  categories,
  themes,
  totals,
  weeklyTotals,
  weeklyTrials,
  floors,
  stocks,
  ai,
  aiTrials,
  reports,
  questions,
};

const oi = process.argv.indexOf('--out');
const out = oi > 0 ? process.argv[oi + 1] : join(ROOT, 'data', 'market.js');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out,
  '// 자동 생성 파일입니다. 직접 고치지 마세요. (tools/make_sample.mjs)\n' +
  '// ⚠ 예시 데이터: 실제 GenRank.com 순위가 아닙니다.\n' +
  'window.MARKET_DATA = ' + JSON.stringify(data) + ';\n');
console.log(`예시 데이터: ${categories.length}개 업종, ${stocks.length}개 종목, ${weeks.length}주 → ${out}`);
