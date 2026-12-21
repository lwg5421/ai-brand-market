-- AI 브랜드 증시 서버 저장소 (Cloudflare D1, SQLite)
-- 이메일·전화번호·IP 주소는 저장하지 않습니다. 사람을 알아볼 수 있는 값은 사용자가 정한 닉네임뿐입니다.

-- 참가자: 닉네임, 실전 자산(거래 기록 포함, JSON), 연습 기록(JSON)
CREATE TABLE players (
  id          TEXT PRIMARY KEY,               -- 무작위 UUID
  nick        TEXT NOT NULL,
  public      INTEGER NOT NULL DEFAULT 1,     -- 1이면 주간 순위표에 닉네임을 보임
  joined_week TEXT NOT NULL,                  -- 서버에 들어온(또는 처음부터 다시 한) 때의 측정 주. 이 주 다음 결과부터 순위에 듦
  live        TEXT NOT NULL,                  -- { cash, pos, tx, startWeek }
  hold        TEXT NOT NULL,                  -- 지금 가진 것 { c: 현금, q: { 종목: 수량 } } (순위 계산용, 거래 기록 없이 가볍게)
  hold_prev   TEXT,                           -- trade_week 주의 첫 거래 직전에 가진 것
  trade_week  TEXT,                           -- 가장 최근 거래의 측정 주
  create_key  TEXT,                           -- 시작 요청을 다시 보냈을 때 두 번 만들지 않게 (기기가 만든 값의 해시)
  rev         INTEGER NOT NULL DEFAULT 0,     -- 동시에 두 기기에서 거래해도 한쪽이 덮어쓰지 않게
  practice    TEXT,
  practice_at INTEGER NOT NULL DEFAULT 0,     -- 연습 기록을 마지막으로 저장한 서버 시각(ms)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE INDEX players_joined ON players(joined_week);
CREATE UNIQUE INDEX players_create_key ON players(create_key) WHERE create_key IS NOT NULL;

-- 기기마다 받는 열쇠. 열쇠 원문은 기기에만 있고, 여기에는 SHA-256 값만 둡니다.
CREATE TABLE devices (
  token_hash TEXT PRIMARY KEY,
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,                   -- '휴대폰' 또는 'PC' (브라우저 정보에서 이 한 단어만)
  created_at INTEGER NOT NULL,
  last_seen  INTEGER NOT NULL
);
CREATE INDEX devices_player ON devices(player_id);

-- 다른 기기를 연결하는 1회용 코드 (10분). 코드 원문은 저장하지 않습니다.
CREATE TABLE pair_codes (
  code_hash  TEXT PRIMARY KEY,
  player_id  TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX pair_codes_player ON pair_codes(player_id);

-- 너무 잦은 요청 막기 (키: 용도 + 해시한 접속 정보 또는 참가자 id)
CREATE TABLE limits (
  key      TEXT PRIMARY KEY,
  n        INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);

-- 주간 순위 계산 결과 (몇 분 동안 다시 씀). 참가자 id와 수익률만 두고, 닉네임은 보여 줄 때 읽습니다.
CREATE TABLE rank_cache (
  week        TEXT PRIMARY KEY,
  data        TEXT NOT NULL,
  computed_at INTEGER NOT NULL
);
