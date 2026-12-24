-- 걸어 둔 주문 (지정가, 예약). 주문 자체는 참가자 기록(players.live의 orders)에 있고,
-- 이 표는 종목마다 체결될 수 있는 주문을 빨리 찾는 목록입니다. 참가자 기록과 같은 묶음으로 넣고 지웁니다.
CREATE TABLE orders (
  oid    TEXT PRIMARY KEY,           -- 무작위 값
  player TEXT NOT NULL,              -- players.id (무작위 UUID)
  stock  TEXT NOT NULL,              -- 종목 id
  kind   TEXT NOT NULL,              -- 'limit' 지정가, 'next' 예약
  side   INTEGER NOT NULL,           -- 1 사기, -1 팔기
  qty    REAL,                       -- 수량 (지정가, 예약 팔기)
  amount REAL,                       -- 금액 (예약 사기)
  px     REAL,                       -- 1주 가격 (지정가)
  week   TEXT NOT NULL,              -- 건 때의 측정 주
  at     INTEGER NOT NULL,           -- 건 시각(ms)
  until  INTEGER                     -- 지정가가 끝나는 시각(ms): 이번 주 장이 끝나는 때
);
CREATE INDEX orders_stock ON orders(kind, stock);
CREATE INDEX orders_player ON orders(player);
