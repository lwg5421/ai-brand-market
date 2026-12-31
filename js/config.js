/*
 * 게임 규칙 값. 밸런스는 여기 한 곳에서만 바꿉니다.
 * 바꾼 뒤에는 `node tools/simulate.js`로 docs/기준.md 의 B1~B10을 다시 확인하고, `node tools/check_worlds.mjs`로 여러 세계에서 확인합니다.
 */
(function (root) {
  const BALANCE = {
    startCash: 10000000,   // 시작 자금 (가상 원)
    basePrice: 200000,     // 시세 기준가: 점유율 100%일 때의 값
    gamma: 0.6,            // 시세 = 기준가 × 점유율^민감도. 업종별 민감도(data/balance.js)가 없는 업종에 쓰는 기본값.
    // 업종별 민감도: 업종마다 한 주 움직임(중앙값)이 catMove가 되도록 `node tools/simulate.js --calibrate-cats`가 정합니다.
    catMove: 0.03,         // 업종마다 맞추는 한 주 움직임 중앙값 (3%)
    catGammaMin: 0.2,      // 업종 민감도 하한: 순위가 요동치는 업종도 이보다 둔하게 만들지 않음 (0.3이면 10주째에 반려동물 장난감이 암호화폐의 2.8배로 움직여 B6을 넘음)
    catGammaMax: 1.2,      // 업종 민감도 상한: 순위가 거의 안 바뀌는 업종의 작은 출렁임을 과하게 키우지 않음
    catWeight: 0.7,        // 업종 값을 얼마나 믿을지 (1 = 그대로). 13주로 맞춘 값은 우연이 섞여 0.7만 믿을 때 뒤 기간에서 더 고르게 나왔습니다
    // 호가 단위 (한국거래소 방식): [이 값 미만이면, 단위(원)]
    ticks: [[2000, 1], [5000, 5], [20000, 10], [50000, 50], [200000, 100], [500000, 500], [Infinity, 1000]],
    minPrice: 100,         // 최저 시세 (원)
    // 가격제한폭: 한 주에 지난주 값에서 위아래 30%까지만 움직입니다(한국거래소의 하루 한도와 같은 폭). 넘는 몫은 다음 주로 넘기지 않고 버립니다.
    // 넘기면 '한도에 닿은 종목 사기'가 다음 주를 미리 아는 공식이 됩니다.
    weekCap: 0.30,
    // 기준 주: 이 주의 값은 '기준가 × 점유율^민감도' 그대로 두고, 앞뒤 주는 여기서 한 주씩 이어 붙입니다.
    // 12월 31일에 한도를 넣으면서 그날 보이던 값과 가진 주식의 평가금액이 하나도 바뀌지 않게 정했습니다. 데이터에 없으면 첫 주.
    anchorWeek: '2026-12-27',
    listTop: 10,           // 업종마다 상장하는 순위 (1~10위)
    shareAdd: 0.005,       // 시세 점유율 바닥값(0.5%p). 언급이 적은 하위권 종목의 우연한 출렁임을 줄입니다.
    offListFactor: 0.5,    // 순위권 밖 종목: 그 주 마지막 순위 점수의 절반으로 계산
    // 흐름 반영 (engine.js expectedDrift). 지난 6주의 점유율 변화로 앞으로의 변화를 예상해 시세에 미리 넣습니다.
    // GenRank 순위는 최근 4주를 합쳐 계산합니다. 새 변화는 4주에 걸쳐 들어오고(앞 계수 양수), 4주 뒤 빠져나갑니다(4번째 계수 음수).
    // 값은 `node tools/simulate.js --calibrate --lags 6`이 데이터에서 계산한 것입니다. 실제 데이터가 오면 다시 계산합니다.
    trend: [0.17, 0.11, 0.05, -0.45, 0.08, 0],
    trendHorizon: 24,      // 몇 주 앞까지 예상을 더할지. 짧으면 남은 흐름이 다음 주로 넘어가 '지난주 내린 종목 사기'가 이깁니다(6주일 때 확인)
    trendCap: 1.0,         // 예상 흐름의 최대 크기 (로그, 약 2.7배)
    // 흐름 반영 방식: 'ar' = 위 계수만, 'window4' = 4주 합산 모형만 (engine.js levels), 'blend' = 둘을 섞음.
    // 'ar'만 쓰면 4주 전 움직임이 다음 주를 거꾸로 맞혔고(B9, 상관 −0.13), 'window4'만 쓰면 반대쪽으로 넘쳤습니다. 둘을 섞어 그 상관을 0으로 맞춥니다.
    priceModel: 'blend',
    jumpZ: 3,              // 4주 합산 모형: 예상 밖 움직임이 표준편차의 3배를 넘으면 넘는 몫을 실제 수준 변화로 봄 (0 = 안 씀). 2.5배일 때 개발 세계 4/9, 3배일 때 7/9
    // 아래 세 값은 `node tools/simulate.js --calibrate --model blend`가 데이터에서 계산합니다. 실제 데이터가 오면 다시 계산합니다.
    blend: 0.67,           // 4주 합산 모형의 비중. 개발 세계 21개에서 '4주 전 움직임과 다음 주 움직임의 상관이 0'이 되는 값을 맞춘 평균(0.31~0.90)으로 고정
    levelVar: 0.00596,     // 4주 합산 모형: 꾸준한 변화의 주당 분산 (로그, 점유율이 클수록 큼)
    noiseVar: 0.00373,     // 4주 합산 모형: 한 주짜리 우연의 분산 (로그, 점유율이 작을수록 큼)
    // 'weekly' (한 주치 언급률 모형) 값. simulate --calibrate --model weekly가 계산합니다.
    weeklyLevelVar: 0.00974,  // 언급률(로그 오즈)의 꾸준한 변화, 주당 분산
    weeklyNoiseScale: 0.977,  // 실제 우연 ÷ 답 수로 계산한 이항분포 우연
    rateAdd: 0.025,           // 언급률 바닥값: 언급률이 낮은 브랜드의 우연한 출렁임을 줄입니다 (점유율 바닥값 0.5%p와 같은 몫)
    fallbackModel: 'blend',   // 'weekly'인데 데이터에 한 주치 숫자가 없을 때 쓰는 방식
    maxWeight: 0.30,       // 종목당 최대 비중 (살 때의 총자산 기준)
    feeRate: 0.003,        // 거래 수수료 0.3% (살 때, 팔 때). 매주 기계적으로 갈아타는 전략의 작은 이득을 없앱니다.
    // AI 첫 답 배당 (engine.js dividend): 새 측정에서 AI가 이 브랜드를 첫 번째로 말한 횟수 1번마다, 그 전 주가 끝날 때 가진 1주에
    // 그 전 주 값의 0.03%를 줍니다. 실제 데이터(7주)에서 "첫 답이 많은 5종목 사기"의 주간 초과수익이 배당 없이 +0.72%p,
    // 0.03%일 때 +1.04%p(t 1.26), 0.1%일 때 +1.80%p(t 2.13)라서, 꾸준히 이기는 공식이 생기지 않는 0.03%로 정했습니다 (docs/기준.md).
    divRate: 0.0003,
    // 평일 실시간 시세 (js/live.js): 기준가는 GenRank 주간 데이터로 정하고, 평일에는 참가자 거래로 움직입니다.
    live: {
      cap: 0.10,           // 기준가에서 위아래 10%까지
      depth: 100000000,    // 1억 원: 100만 원어치를 사면 약 1% 오름
      halfLifeMin: 180,    // 거래가 없으면 3시간마다 기준가와의 차이가 절반으로
    },
    themeCount: 4,         // 매주 골라 보여 주는 테마 업종 수 (모든 업종을 늘 사고팔 수 있음)
    closedWeekday: 0,      // 휴장 요일 (한국 시간, 0 = 일요일)
    practiceWeeks: 8,      // 연습 모드 길이 (주)

    // 사이트 (views.js, tools/build_site.mjs)
    siteUrl: 'https://lwg5421.github.io/ai-brand-market/', // 배포 주소. 검색엔진용 대표 주소(canonical), 공유 미리보기, sitemap.xml에 씁니다
    repoUrl: 'https://github.com/lwg5421/ai-brand-market',
    // GenRank.com 원래 페이지 주소 형식 ({key} 업종 키, {slug} 브랜드·질문 slug).
    // 확인(12/21): GenRank API 응답 안의 AI 인용 출처에 이 형식의 GenRank.com 주소가 나오고, 그중 79개가 이 사이트 링크와
    // 글자까지 같습니다(업종 7, 브랜드 31, 질문 41). 한글 slug는 encodeURIComponent로 바꿉니다.
    genrankLinks: {
      cat: 'https://www.genrank.com/ko-kr/c/{key}',
      brand: 'https://www.genrank.com/ko-kr/e/{slug}',
      question: 'https://www.genrank.com/ko-kr/q/{slug}',
    },
  };

  if (typeof module === 'object' && module.exports) module.exports = BALANCE;
  else root.BALANCE = BALANCE;
})(typeof self !== 'undefined' ? self : this);
