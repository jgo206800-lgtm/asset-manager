import Database from 'better-sqlite3';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Fly.io 볼륨은 /data에 마운트, 로컬은 ../data 사용
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');
const DB_PATH = path.join(DATA_DIR, 'asset.db');

import fs from 'fs';
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// ─── 스키마 생성 ──────────────────────────────────────────────

db.exec(`
-- 설정: 구분, 카테고리, 결제수단, 투자유형, 계좌
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  type TEXT NOT NULL,          -- 수입|지출|저축|투자|이체
  large_class TEXT,            -- 대분류
  monthly_budget INTEGER DEFAULT 0,
  default_tag TEXT,
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS payment_methods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);

-- 계좌
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  institution TEXT,
  nickname TEXT NOT NULL,
  balance INTEGER DEFAULT 0,
  annual_rate REAL DEFAULT 0,
  note TEXT,
  active INTEGER DEFAULT 1
);

-- 거래 내역
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,          -- YYYY-MM-DD
  type TEXT NOT NULL,          -- 수입|지출|저축|투자|이체
  large_class TEXT,
  category TEXT NOT NULL,
  content TEXT,
  amount INTEGER NOT NULL,
  payment_method TEXT,
  tag TEXT,
  status TEXT DEFAULT '확정',  -- 확정|정산대기|환불예정|환불완료
  counterpart TEXT,
  note TEXT,
  from_account TEXT,           -- 이체/저축/투자 출금 계좌
  to_account TEXT,             -- 이체/저축/투자 입금 계좌
  is_recurring INTEGER DEFAULT 0,
  recurring_id INTEGER,
  created_at TEXT DEFAULT (datetime('now','localtime')),
  updated_at TEXT DEFAULT (datetime('now','localtime'))
);

CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date);
CREATE INDEX IF NOT EXISTS idx_tx_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_tx_category ON transactions(category);

-- 앱 설정
CREATE TABLE IF NOT EXISTS app_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pin_enabled INTEGER DEFAULT 0,
  pin_hash TEXT,
  amount_hidden INTEGER DEFAULT 0,
  dark_mode INTEGER DEFAULT 0,
  kis_mode TEXT DEFAULT 'mock',
  kis_app_key TEXT DEFAULT '',
  kis_app_secret TEXT DEFAULT '',
  kis_token TEXT DEFAULT '',
  kis_token_expires TEXT DEFAULT ''
);

-- 고정지출 / 반복 거래
CREATE TABLE IF NOT EXISTS fixed_expenses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  base_amount INTEGER DEFAULT 0,
  adjust_amount INTEGER DEFAULT 0,
  monthly_amount INTEGER DEFAULT 0,
  payment_method TEXT,
  note TEXT,
  active INTEGER DEFAULT 1,
  day_of_month INTEGER          -- 매월 몇일
);

-- 투자 보유종목
CREATE TABLE IF NOT EXISTS investments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticker TEXT,
  name TEXT NOT NULL,
  inv_type TEXT,               -- 배당ETF|배당주|성장주
  account TEXT,                -- ISA|일반|연금저축|CMA|IRP
  quantity REAL DEFAULT 0,
  avg_price REAL DEFAULT 0,
  current_price REAL DEFAULT 0,
  price_updated_at TEXT,
  note TEXT
);

-- 투자 거래 기록
CREATE TABLE IF NOT EXISTS investment_transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  investment_id INTEGER,
  inv_name TEXT,
  inv_type TEXT,
  account TEXT,
  action TEXT DEFAULT '매수',   -- 매수|매도
  quantity REAL DEFAULT 0,
  price REAL DEFAULT 0,
  amount INTEGER DEFAULT 0,
  avg_contribution REAL DEFAULT 0,
  note TEXT,
  FOREIGN KEY (investment_id) REFERENCES investments(id)
);

-- 배당 관리
CREATE TABLE IF NOT EXISTS dividends (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  investment_id INTEGER,
  name TEXT NOT NULL,
  freq TEXT,                    -- 월|분기|반기|연
  div_per_share REAL DEFAULT 0,
  quantity REAL DEFAULT 0,
  start_month INTEGER DEFAULT 1,
  interval_months INTEGER DEFAULT 1,
  note TEXT,
  FOREIGN KEY (investment_id) REFERENCES investments(id)
);

-- 배당 실수령 기록
CREATE TABLE IF NOT EXISTS dividend_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  investment_id INTEGER,
  name TEXT NOT NULL,
  expected_amount INTEGER DEFAULT 0,
  actual_amount INTEGER DEFAULT 0,
  tax_rate REAL DEFAULT 0.154,
  note TEXT
);

-- 배당 목표
CREATE TABLE IF NOT EXISTS dividend_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  target_monthly INTEGER DEFAULT 50000,
  note TEXT
);

-- 자산 스냅샷 (순자산 추이)
CREATE TABLE IF NOT EXISTS asset_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  snap_date TEXT NOT NULL,      -- YYYY-MM
  cash_total INTEGER DEFAULT 0,
  invest_total INTEGER DEFAULT 0,
  net_assets INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);

-- 저축 목표
CREATE TABLE IF NOT EXISTS savings_goals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_amount INTEGER DEFAULT 0,
  current_amount INTEGER DEFAULT 0,
  target_date TEXT,             -- YYYY-MM-DD
  start_date TEXT,
  category TEXT,
  note TEXT,
  color TEXT DEFAULT '#3b82f6',
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now','localtime'))
);
`);

// ─── 시드 데이터 삽입 ─────────────────────────────────────────

function seedData() {
  const count = db.prepare('SELECT COUNT(*) as c FROM categories').get();
  if (count.c > 0) return;

  console.log('🌱 시드 데이터 삽입 중...');

  // 결제수단
  const pmInsert = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)');
  ['kb youth', '네이버하나', '이천지역화폐', '현금', '토스뱅크'].forEach(pm => pmInsert.run(pm));

  // 태그
  const tagInsert = db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)');
  ['#고정', '#게임', '#소비', '#식비'].forEach(t => tagInsert.run(t));

  // 카테고리
  const catInsert = db.prepare(`INSERT INTO categories (name, type, large_class, monthly_budget, default_tag) VALUES (?, ?, ?, ?, ?)`);
  const cats = [
    ['월급', '수입', '정기수입', 0, null],
    ['용돈', '수입', '기타수입', 0, null],
    ['특별용돈', '수입', '기타수입', 0, null],
    ['배당금', '수입', '투자수입', 0, null],
    ['식비', '지출', '생활', 160000, '#식비'],
    ['교통', '지출', '생활', 0, null],
    ['구독/고정', '지출', '구독', 40000, '#고정'],
    ['게임(구독)', '지출', '취미', 60000, '#게임'],
    ['취미(게임)', '지출', '취미', 60000, '#게임'],
    ['창작/자료', '지출', '자기계발', 0, null],
    ['생필품', '지출', '생활', 40000, '#소비'],
    ['기타', '지출', '기타', 60000, '#소비'],
    ['주식', '투자', '투자', 0, null],
    ['적금', '저축', '저축', 0, null],
    ['cma', '저축', '저축', 0, null],
    ['타 은행 이동', '이체', '자산이동', 0, null],
    ['계좌이체', '이체', '자산이동', 0, null],
  ];
  cats.forEach(c => catInsert.run(...c));

  // 계좌
  const accInsert = db.prepare(`INSERT INTO accounts (institution, nickname, balance, annual_rate, note) VALUES (?, ?, ?, ?, ?)`);
  const accs = [
    ['OK저축은행', '짠테크 (비상금)', 0, 0.07, '연 7% (고정)'],
    ['우리은행', '네이버페이 (생활비)', 22594, 0.04, '연 4% (200만 한도)'],
    ['미래에셋', 'CMA (투자대기)', 457, 0.035, '매일 이자'],
    ['나라사랑통장', '나라사랑통장', 156178, 0, null],
    ['하나은행 rp', '하나은행 RP', 56881, 0, null],
    ['isa', 'ISA', 249689, 0, null],
    ['토스증권', '토스증권', 185430, 0, null],
    ['네이버 우리 적금', '네이버 우리 적금', 600000, 0.045, '2026.8.25 만기'],
  ];
  accs.forEach(a => accInsert.run(...a));

  // 고정지출
  const feInsert = db.prepare(`INSERT INTO fixed_expenses (name, base_amount, adjust_amount, monthly_amount, payment_method, note, active) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const fes = [
    ['T 우주패스 11번가(유튜브 프리미엄)', 15900, 4900, 11000, null, '3.20부터 지출', 1],
    ['원신 공월축복', 4900, 0, 4900, null, '4월부터 지출', 1],
    ['네이버 멤버십', 4900, 1055, 3845, 'kb youth', '4.10부터 지출, kb youth 카드로 지출', 1],
    ['림버스 컴퍼니 시즌 패스', 15000, 6, 2500, null, '한 시즌 6~7개월', 1],
    ['쿠팡 와우', 7890, 3945, 3945, 'kb youth', 'kb youth 카드로 지출', 1],
    ['적금', 300000, 0, 300000, null, '2025.8.25 만기', 1],
    ['주식 모으기', 80000, 0, 80000, null, '미국배당주 5주 + S&P 1주', 1],
    ['네이버 쿠키', 10000, 0, 10000, null, '매월 1일 지출', 1],
  ];
  fes.forEach(f => feInsert.run(...f));

  // 투자 보유종목
  const invInsert = db.prepare(`INSERT INTO investments (ticker, name, inv_type, account, quantity, avg_price, current_price) VALUES (?, ?, ?, ?, ?, ?, ?)`);
  const invs = [
    ['', 'S&P', '배당ETF', 'ISA', 20, 57900, 52600],
    ['', '배당다우존스', '배당ETF', 'ISA', 17, 22150, 24000],
    ['', '코리아벨류업', '배당ETF', 'ISA', 219, 12397, 11430],
    ['', 'tiger 200', '배당ETF', 'ISA', 15, 37130, 32650],
    ['', '삼성전자', '배당주', '일반', 36, 185777, 188700],  // 추정
    ['', 'LG CNS', '배당주', '일반', 10, 74300, 65600],
    ['', '배당다우존스타켓커버드콜2호', '배당ETF', 'ISA', 20, 24729, 24785],
    ['', '코리아벨류업(코스피)', '배당ETF', 'ISA', 58, 27426, 24860],
    ['', 'tiger 200 ETF', '성장주', 'ISA', 28, 56548, 82980],
    ['', '기타ETF', '배당ETF', 'ISA', 42, 23661, 33110],
    ['', 'S&P500 추가', '성장주', 'ISA', 5, 67980, 75810],
  ];
  invs.forEach(i => invInsert.run(...i));

  // 배당 관리
  const divInsert = db.prepare(`INSERT INTO dividends (name, freq, div_per_share, quantity, start_month, interval_months) VALUES (?, ?, ?, ?, ?, ?)`);
  const divs = [
    ['S&P', '분기', 65, 20, 1, 3],
    ['배당다우존스', '월', 35, 0, 1, 1],
    ['배당다우존스타켓커버드콜2호', '월', 87.25, 4, 1, 1],
    ['코리아벨류업', '월', 58, 58, 1, 1],
    ['tiger 200', '분기', 220, 28, 1, 3],
    ['삼성전자', '분기', 1668, 24, 1, 3],
    ['LG CNS', '반기', 1850, 10, 1, 6],
  ];
  divs.forEach(d => divInsert.run(...d));

  // 배당 목표
  db.prepare(`INSERT INTO dividend_goals (target_monthly, note) VALUES (50000, '월배당 목표 세전 기준')`).run();

  // 거래 내역 시드 (2026-02 ~ 2026-03)
  const txInsert = db.prepare(`
    INSERT INTO transactions (date, type, large_class, category, content, amount, payment_method, tag, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '확정')
  `);
  const txs = [
    ['2026-02-18', '수입', '기타수입', '특별용돈', '새벳돈', 660000, null, null],
    ['2026-02-18', '지출', '취미', '취미(게임)', '림버스', 28000, '토스뱅크', '#게임'],
    ['2026-02-18', '지출', '취미', '취미(게임)', '림버스', 110000, '토스뱅크', '#게임'],
    ['2026-02-18', '저축', '저축', '적금', 'cma 통장', 400000, null, null],
    ['2026-02-18', '지출', '생활', '생필품', '면도기', 59900, '네이버하나', '#소비'],
    ['2026-02-18', '지출', '생활', '식비', 'cu', 16550, '네이버하나', '#식비'],
    ['2026-02-19', '지출', '기타', '기타', '구매대행', 52900, '네이버하나', '#소비'],
    ['2026-02-19', '수입', '기타수입', '특별용돈', '구매대행 대금', 23000, null, null],
    ['2026-02-19', '지출', '취미', '취미(게임)', '림버스', 99000, '토스뱅크', '#게임'],
    ['2026-02-19', '지출', '취미', '취미(게임)', '림버스', 33000, '토스뱅크', '#게임'],
    ['2026-02-19', '지출', '취미', '취미(게임)', '림버스', 110000, '토스뱅크', '#게임'],
    ['2026-02-19', '지출', '생활', '생필품', '관세', 30910, 'kb youth', null],
    ['2026-02-20', '지출', '취미', '취미(게임)', '게임', 39354, 'kb youth', '#게임'],
    ['2026-02-21', '지출', '취미', '게임(구독)', '림버스', 15000, '토스뱅크', '#고정'],
    ['2026-02-23', '지출', '생활', '식비', 'gs25', 4750, '네이버하나', '#식비'],
    ['2026-02-23', '지출', '생활', '식비', 'CU', 2300, '네이버하나', '#식비'],
    ['2026-02-23', '지출', '생활', '식비', '메가커피', 3900, '네이버하나', '#식비'],
    ['2026-02-23', '지출', '생활', '교통', '택시', 6100, '현금', '#소비'],
    ['2026-02-24', '지출', '생활', '식비', 'Cu', 2330, '네이버하나', '#식비'],
    ['2026-02-24', '지출', '생활', '식비', 'Cu', 4170, '네이버하나', '#식비'],
    ['2026-02-25', '수입', '기타수입', '특별용돈', '매칭지원금(KB)', 4250000, null, null],
    ['2026-02-25', '수입', '기타수입', '특별용돈', '매칭지원금(IBK)', 5300000, null, null],
    ['2026-02-25', '지출', '생활', '식비', '피자', 19000, '네이버하나', '#식비'],
    ['2026-02-26', '지출', '취미', '취미(게임)', '림버스', 110000, '토스뱅크', '#게임'],
    ['2026-02-26', '지출', '생활', '식비', '맘스터치', 7500, '토스뱅크', '#식비'],
    ['2026-02-26', '지출', '생활', '식비', 'Cu', 5400, '토스뱅크', null],
    ['2026-02-27', '지출', '생활', '식비', '기숙사 올라가기 전 파티', 22900, '네이버하나', '#식비'],
    ['2026-02-28', '지출', '생활', '식비', 'Cu', 2300, '네이버하나', '#식비'],
    ['2026-02-28', '지출', '생활', '생필품', '머리카락 자르기', 13000, '네이버하나', '#소비'],
    ['2026-02-28', '지출', '생활', '교통', '김포공항 -> 이천 버스', 14400, '네이버하나', '#소비'],
    ['2026-02-28', '지출', '구독', '구독/고정', '배민클럽', 1990, '네이버하나', '#고정'],
    ['2026-03-01', '지출', '생활', '교통', '버스비', 6900, '토스뱅크', '#소비'],
    ['2026-03-01', '지출', '구독', '구독/고정', '시리즈', 10000, '네이버하나', '#고정'],
    ['2026-03-01', '지출', '생활', '식비', 'Cu', 2300, '네이버하나', '#소비'],
    ['2026-03-02', '저축', '저축', '적금', '네이버페이 우리 적금', 300000, null, '#고정'],
    ['2026-03-02', '지출', '생활', '생필품', '아트뮤 보조배터리', 57900, '네이버하나', '#소비'],
    ['2026-03-02', '지출', '생활', '식비', '요기요(냉면)', 15000, '네이버하나', '#식비'],
    ['2026-03-03', '지출', '생활', '식비', 'cu', 4100, 'kb youth', '#식비'],
    ['2026-03-03', '지출', '생활', '식비', '학식', 3500, '네이버하나', '#식비'],
    ['2026-03-04', '수입', '기타수입', '특별용돈', '체크할인', 1000, 'kb youth', null],
    ['2026-03-06', '지출', '구독', '구독/고정', '쿠팡 와우', 7890, 'kb youth', '#고정'],
    ['2026-03-06', '지출', '생활', '식비', 'CU', 6300, 'kb youth', '#식비'],
    ['2026-03-07', '지출', '취미', '취미(게임)', '원신 기행', 12000, '네이버하나', null],
    ['2026-03-10', '수입', '정기수입', '월급', '3월 급여', 300000, null, null],
    ['2026-03-12', '지출', '생활', '식비', '학식', 3500, 'kb youth', '#식비'],
    ['2026-03-12', '지출', '생활', '식비', '편의점', 2500, 'kb youth', '#식비'],
    ['2026-03-14', '지출', '생활', '식비', '카페', 5000, '네이버하나', '#식비'],
    ['2026-03-15', '지출', '취미', '취미(게임)', '게임 아이템', 33000, '토스뱅크', '#게임'],
    ['2026-03-18', '지출', '생활', '교통', '버스비', 1300, 'kb youth', '#소비'],
    ['2026-03-20', '지출', '생활', '식비', '편의점', 3200, 'kb youth', '#식비'],
    ['2026-03-21', '지출', '취미', '게임(구독)', '림버스 시즌패스', 15000, '토스뱅크', '#게임'],
    ['2026-03-22', '지출', '생활', '식비', '학식', 3500, '네이버하나', '#식비'],
    ['2026-03-23', '지출', '생활', '식비', '편의점', 1800, 'kb youth', '#식비'],
  ];
  const insertTx = db.transaction(() => txs.forEach(t => txInsert.run(...t)));
  insertTx();

  // 자산 스냅샷
  db.prepare(`INSERT INTO asset_snapshots (snap_date, cash_total, invest_total, net_assets) VALUES (?, ?, ?, ?)`).run('2026-01', 800000, 15000000, 15800000);
  db.prepare(`INSERT INTO asset_snapshots (snap_date, cash_total, invest_total, net_assets) VALUES (?, ?, ?, ?)`).run('2026-02', 1271229, 18984810, 20256039);

  console.log('✅ 시드 데이터 삽입 완료');
}

seedData();

export default db;
