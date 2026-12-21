/*
 * 게임 규칙 값. 밸런스는 여기 한 곳에서만 바꿉니다.
 * 바꾼 뒤에는 `node tools/simulate.js`로 docs/기준.md 의 B1~B7을 다시 확인합니다.
 */
(function (root) {
  const BALANCE = {
    startCash: 10000000,   // 시작 자금 (가상 원)
    basePrice: 200000,     // 시세 기준가: 점유율 100%일 때의 값
    gamma: 0.6,            // 시세 = 기준가 × 점유율^민감도. 업종별 민감도(data/balance.js)가 없는 업종에 쓰는 기본값.
    // 업종별 민감도: 업종마다 한 주 움직임(중앙값)이 catMove가 되도록 `node tools/simulate.js --calibrate-cats`가 정합니다.
    catMove: 0.03,         // 업종마다 맞추는 한 주 움직임 중앙값 (3%)
    catGammaMin: 0.3,      // 업종 민감도 하한: 순위가 요동치는 업종도 이보다 둔하게 만들지 않음
    catGammaMax: 1.2,      // 업종 민감도 상한: 순위가 거의 안 바뀌는 업종의 작은 출렁임을 과하게 키우지 않음
    catWeight: 0.7,        // 업종 값을 얼마나 믿을지 (1 = 그대로). 13주로 맞춘 값은 우연이 섞여 0.7만 믿을 때 뒤 기간에서 더 고르게 나왔습니다
    // 호가 단위 (한국거래소 방식): [이 값 미만이면, 단위(원)]
    ticks: [[2000, 1], [5000, 5], [20000, 10], [50000, 50], [200000, 100], [500000, 500], [Infinity, 1000]],
    minPrice: 100,         // 최저 시세 (원)
    listTop: 10,           // 업종마다 상장하는 순위 (1~10위)
    shareAdd: 0.005,       // 시세 점유율 바닥값(0.5%p). 언급이 적은 하위권 종목의 우연한 출렁임을 줄입니다.
    offListFactor: 0.5,    // 순위권 밖 종목: 그 주 마지막 순위 점수의 절반으로 계산
    // 흐름 반영 (engine.js expectedDrift). 지난 6주의 점유율 변화로 앞으로의 변화를 예상해 시세에 미리 넣습니다.
    // GenRank 순위는 최근 4주를 합쳐 계산합니다. 새 변화는 4주에 걸쳐 들어오고(앞 계수 양수), 4주 뒤 빠져나갑니다(4번째 계수 음수).
    // 값은 `node tools/simulate.js --calibrate --lags 6`이 데이터에서 계산한 것입니다. 실제 데이터가 오면 다시 계산합니다.
    trend: [0.17, 0.11, 0.05, -0.45, 0.08, 0],
    trendHorizon: 24,      // 몇 주 앞까지 예상을 더할지. 짧으면 남은 흐름이 다음 주로 넘어가 '지난주 내린 종목 사기'가 이깁니다(6주일 때 확인)
    trendCap: 1.0,         // 예상 흐름의 최대 크기 (로그, 약 2.7배)
    maxWeight: 0.30,       // 종목당 최대 비중 (살 때의 총자산 기준)
    feeRate: 0.003,        // 거래 수수료 0.3% (살 때, 팔 때). 매주 기계적으로 갈아타는 전략의 작은 이득을 없앱니다.
    themeCount: 4,         // 매주 여는 테마 업종 수
    closedWeekday: 0,      // 휴장 요일 (한국 시간, 0 = 일요일)
    practiceWeeks: 8,      // 연습 모드 길이 (주)
  };

  if (typeof module === 'object' && module.exports) module.exports = BALANCE;
  else root.BALANCE = BALANCE;
})(typeof self !== 'undefined' ? self : this);
