-- 평일 실시간 값: 참가자 거래로 움직이는 값을 서버가 갖고, 체결도 이 값으로 합니다 (계산은 js/engine.js curve).
-- 사람을 알아볼 수 있는 값은 두지 않습니다. live_who의 player는 무작위 UUID(players.id)입니다.

-- 종목마다 지금 값: 기준가에서 벗어난 비율 x (마지막 거래 뒤, 그때 시각 t). 거래가 없으면 시간이 갈수록 기준가 쪽으로 돌아갑니다.
CREATE TABLE live_px (
  id   TEXT PRIMARY KEY,           -- 종목 id
  week TEXT NOT NULL,              -- 이 값이 속한 측정 주 (새 주가 되면 기준가에서 다시 시작)
  x    REAL NOT NULL,
  t    INTEGER NOT NULL,           -- 마지막 거래 시각(ms)
  day  TEXT NOT NULL,              -- n을 센 날 (한국 날짜)
  n    INTEGER NOT NULL,           -- 그날 이 종목을 거래한 사람 수
  rev  INTEGER NOT NULL DEFAULT 0, -- 동시에 들어온 거래가 같은 값에서 출발해 서로 덮어쓰지 않게
  op   TEXT                        -- 마지막으로 바꾼 거래 (같은 묶음 안에서 참가자 기록과 함께 바뀌었는지 확인용)
);
CREATE INDEX live_px_week ON live_px(week);

-- 이번 주 거래 뒤 값의 흐름 (종목 차트용)
CREATE TABLE live_ev (
  id   TEXT NOT NULL,
  week TEXT NOT NULL,
  t    INTEGER NOT NULL,
  x    REAL NOT NULL,
  side INTEGER NOT NULL            -- 1 사기, -1 팔기
);
CREATE INDEX live_ev_stock ON live_ev(week, id, t);

-- 그날 이 종목을 거래한 사람 (사람 수를 셀 때 같은 사람을 두 번 세지 않게)
CREATE TABLE live_who (
  id     TEXT NOT NULL,
  day    TEXT NOT NULL,
  player TEXT NOT NULL,
  PRIMARY KEY (id, day, player)
) WITHOUT ROWID;

-- 참가자 기록과 종목 값을 한 묶음으로 바꿨는지 확인하는 표시
ALTER TABLE players ADD COLUMN op TEXT;
