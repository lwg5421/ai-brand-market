/*
 * 게임 규칙 값. 밸런스는 여기 한 곳에서만 바꿉니다.
 * 바꾼 뒤에는 `node tools/simulate.js`로 docs/기준.md 의 B1~B5를 다시 확인합니다.
 */
(function (root) {
  const BALANCE = {
    startCash: 10000000,   // 시작 자금 (가상 원)
    basePrice: 200000,     // 시세 기준가: 점유율 100%일 때의 값
    gamma: 0.6,            // 시세 = 기준가 × 점유율^gamma. 1보다 작으면 하위권 종목이 복권처럼 튀는 것을 줄입니다.
    tick: 10,              // 시세 단위 (원)
    minPrice: 100,         // 최저 시세 (원)
    listTop: 10,           // 업종마다 상장하는 순위 (1~10위)
    shareAdd: 0.005,       // 시세 점유율 바닥값(0.5%p). 언급이 적은 하위권 종목의 우연한 출렁임을 줄입니다.
    offListFactor: 0.5,    // 순위권 밖 종목: 그 주 마지막 순위 점수의 절반으로 계산
    // 흐름 반영 (engine.js expectedDrift). 지난 4주의 점유율 변화로 앞으로의 변화를 예상해 시세에 미리 넣습니다.
    // GenRank 순위는 최근 4주를 합쳐 계산하므로 4번째 계수가 음수(4주 전 값이 빠져나가는 효과)로 나옵니다.
    // 값은 `node tools/simulate.js --calibrate --lags 4`가 데이터에서 계산한 것입니다. 실제 데이터가 오면 다시 계산합니다.
    trend: [0.15, 0.11, 0.07, -0.4],
    trendHorizon: 6,       // 몇 주 앞까지 예상을 더할지
    trendCap: 0.7,         // 예상 흐름의 최대 크기 (로그, 약 2배)
    maxWeight: 0.30,       // 종목당 최대 비중 (살 때의 총자산 기준)
    feeRate: 0.003,        // 거래 수수료 0.3% (살 때, 팔 때). 매주 기계적으로 갈아타는 전략의 작은 이득을 없앱니다.
    themeCount: 4,         // 매주 여는 테마 업종 수
    closedWeekday: 0,      // 휴장 요일 (한국 시간, 0 = 일요일)
    practiceWeeks: 8,      // 연습 모드 길이 (주)
  };

  if (typeof module === 'object' && module.exports) module.exports = BALANCE;
  else root.BALANCE = BALANCE;
})(typeof self !== 'undefined' ? self : this);
