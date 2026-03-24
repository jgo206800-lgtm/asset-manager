import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import fs from 'fs';
import db from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = 3000;

// ─── 자동 백업 ──────────────────────────────────────────────

// AI Drive는 읽기 전용이므로 로컬 백업 사용
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '../data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const DB_PATH = path.join(DATA_DIR, 'asset.db');
const BACKUP_LOG_PATH = path.join(DATA_DIR, 'backup_log.json');

// 백업 디렉토리 생성
if (!fs.existsSync(BACKUPS_DIR)) fs.mkdirSync(BACKUPS_DIR, { recursive: true });

// 백업 로그 읽기/쓰기
function readBackupLog() {
  try {
    if (fs.existsSync(BACKUP_LOG_PATH)) {
      return JSON.parse(fs.readFileSync(BACKUP_LOG_PATH, 'utf8'));
    }
  } catch (e) {}
  return { last_backup: null, last_backup_file: null, count: 0 };
}

function writeBackupLog(info) {
  try { fs.writeFileSync(BACKUP_LOG_PATH, JSON.stringify(info, null, 2)); } catch (e) {}
}

// 실제 백업 실행 함수
function doBackup(trigger = 'auto') {
  try {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 5).replace(':', '');
    const filename = `asset_backup_${dateStr}_${timeStr}.db`;
    const destPath = path.join(BACKUPS_DIR, filename);

    // SQLite WAL 체크포인트 (최신 데이터 반영)
    try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch(e) {}

    // DB 파일 복사
    fs.copyFileSync(DB_PATH, destPath);

    // 오래된 백업 정리 (최근 10개만 유지)
    const files = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.startsWith('asset_backup_') && f.endsWith('.db'))
      .sort().reverse();
    if (files.length > 10) {
      files.slice(10).forEach(f => {
        try { fs.unlinkSync(path.join(BACKUPS_DIR, f)); } catch(e) {}
      });
    }

    const fileSizeKB = Math.round(fs.statSync(destPath).size / 1024);
    const log = {
      last_backup: now.toISOString(),
      last_backup_file: filename,
      trigger,
      count: (readBackupLog().count || 0) + 1,
      file_size: fileSizeKB + 'KB'
    };
    writeBackupLog(log);

    console.log(`✅ 자동 백업 완료: ${filename} (${fileSizeKB}KB, 트리거: ${trigger})`);
    return { success: true, ...log };
  } catch (e) {
    console.error('❌ 백업 실패:', e.message);
    return { success: false, error: e.message };
  }
}

// 자동 백업 스케줄러
function scheduleBackup() {
  // 다음 자정까지 남은 시간 계산
  const now = new Date();
  const midnight = new Date(now);
  midnight.setHours(24, 0, 5, 0);
  const msUntilMidnight = midnight - now;

  // 자정에 백업
  setTimeout(() => {
    doBackup('daily-midnight');
    setInterval(() => doBackup('daily-midnight'), 24 * 60 * 60 * 1000);
  }, msUntilMidnight);

  // 6시간마다 백업
  setInterval(() => doBackup('periodic-6h'), 6 * 60 * 60 * 1000);

  console.log(`📅 자동 백업 스케줄 등록 (자정까지 ${Math.round(msUntilMidnight/1000/60)}분, 6시간 간격)`);
}

// 서버 시작 후 3초 뒤 첫 백업
setTimeout(() => doBackup('startup'), 3000);
scheduleBackup();

// 백업 상태 조회
app.get('/api/backup/status', (req, res) => {
  const log = readBackupLog();
  let files = [];
  try {
    files = fs.readdirSync(BACKUPS_DIR)
      .filter(f => f.startsWith('asset_backup_') && f.endsWith('.db'))
      .sort().reverse()
      .map(f => {
        const stat = fs.statSync(path.join(BACKUPS_DIR, f));
        return { name: f, size: Math.round(stat.size / 1024) + 'KB', mtime: stat.mtime.toISOString() };
      });
  } catch (e) {}
  res.json({ ...log, files });
});

// 즉시 백업 (수동)
app.post('/api/backup/now', (req, res) => {
  res.json(doBackup('manual'));
});

// 백업 파일 다운로드
app.get('/api/backup/download/:filename', (req, res) => {
  const filename = path.basename(req.params.filename); // 경로 탐색 방지
  const filePath = path.join(BACKUPS_DIR, filename);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: '파일 없음' });
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.sendFile(filePath);
});

const upload = multer({ storage: multer.memoryStorage() });

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(__dirname, '../public')));

// ─── 거래 내역 API ─────────────────────────────────────────────

// 거래 목록 조회 (검색/필터 포함)
app.get('/api/transactions', (req, res) => {
  const { month, type, category, keyword, status, payment_method, limit = 300, offset = 0 } = req.query;
  let sql = 'SELECT * FROM transactions WHERE 1=1';
  const params = [];
  if (month) { sql += " AND strftime('%Y-%m', date) = ?"; params.push(month); }
  if (type) { sql += ' AND type = ?'; params.push(type); }
  if (category) { sql += ' AND category = ?'; params.push(category); }
  if (status) { sql += ' AND status = ?'; params.push(status); }
  if (payment_method) { sql += ' AND payment_method = ?'; params.push(payment_method); }
  if (keyword) {
    sql += ' AND (content LIKE ? OR category LIKE ? OR note LIKE ?)';
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }
  sql += ' ORDER BY date DESC, id DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), parseInt(offset));
  res.json(db.prepare(sql).all(...params));
});

// 거래 추가 (계좌 잔액 자동 반영)
app.post('/api/transactions', (req, res) => {
  const { date, type, large_class, category, content, amount, payment_method,
          tag, status = '확정', counterpart, note, from_account, to_account, is_recurring = 0 } = req.body;
  
  const stmt = db.prepare(`
    INSERT INTO transactions (date, type, large_class, category, content, amount, payment_method,
    tag, status, counterpart, note, from_account, to_account, is_recurring)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(date, type, large_class, category, content, parseInt(amount),
    payment_method, tag, status, counterpart, note, from_account || null, to_account || null, is_recurring ? 1 : 0);
  
  // 계좌 잔액 자동 반영
  if (status === '확정') {
    updateAccountBalance(type, parseInt(amount), payment_method, from_account, to_account);
  }
  
  res.json({ id: result.lastInsertRowid, ...req.body });
});

// 거래 수정
app.put('/api/transactions/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM transactions WHERE id=?').get(req.params.id);
  const { date, type, large_class, category, content, amount, payment_method,
          tag, status, counterpart, note, from_account, to_account } = req.body;
  
  // 기존 잔액 되돌리기
  if (old && old.status === '확정') {
    reverseAccountBalance(old.type, old.amount, old.payment_method, old.from_account, old.to_account);
  }
  
  db.prepare(`
    UPDATE transactions SET date=?, type=?, large_class=?, category=?, content=?, amount=?, 
    payment_method=?, tag=?, status=?, counterpart=?, note=?, from_account=?, to_account=?,
    updated_at=datetime('now','localtime')
    WHERE id=?
  `).run(date, type, large_class, category, content, parseInt(amount),
    payment_method, tag, status, counterpart, note, from_account || null, to_account || null,
    req.params.id);
  
  // 새 잔액 적용
  if (status === '확정') {
    updateAccountBalance(type, parseInt(amount), payment_method, from_account, to_account);
  }
  
  res.json({ success: true });
});

// 거래 삭제
app.delete('/api/transactions/:id', (req, res) => {
  const old = db.prepare('SELECT * FROM transactions WHERE id=?').get(req.params.id);
  if (old && old.status === '확정') {
    reverseAccountBalance(old.type, old.amount, old.payment_method, old.from_account, old.to_account);
  }
  db.prepare('DELETE FROM transactions WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// 최근 거래 (빠른 입력용)
app.get('/api/transactions/recent', (req, res) => {
  const rows = db.prepare(`
    SELECT DISTINCT category, content, amount, payment_method, tag, type, large_class
    FROM transactions 
    WHERE type IN ('지출','수입')
    ORDER BY id DESC LIMIT 20
  `).all();
  res.json(rows);
});

// 계좌 잔액 자동 업데이트 헬퍼
function updateAccountBalance(type, amount, paymentMethod, fromAccount, toAccount) {
  try {
    if (type === '지출') {
      // 지출: 결제수단(계좌)에서 차감
      if (paymentMethod) {
        db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, paymentMethod);
      }
    } else if (type === '수입') {
      // 수입: to_account에 추가, 없으면 payment_method
      const target = toAccount || paymentMethod;
      if (target) {
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, target);
      }
    } else if (type === '저축' || type === '투자') {
      // 저축/투자: from에서 출금, to에 입금
      if (fromAccount) db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, fromAccount);
      if (toAccount) db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, toAccount);
    } else if (type === '이체') {
      // 이체: from → to
      const from = fromAccount || paymentMethod;
      if (from) db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, from);
      if (toAccount) db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, toAccount);
    }
  } catch (e) { console.error('잔액 업데이트 오류:', e.message); }
}

function reverseAccountBalance(type, amount, paymentMethod, fromAccount, toAccount) {
  try {
    if (type === '지출') {
      if (paymentMethod) db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, paymentMethod);
    } else if (type === '수입') {
      const target = toAccount || paymentMethod;
      if (target) db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, target);
    } else if (type === '저축' || type === '투자') {
      if (fromAccount) db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, fromAccount);
      if (toAccount) db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, toAccount);
    } else if (type === '이체') {
      const from = fromAccount || paymentMethod;
      if (from) db.prepare(`UPDATE accounts SET balance = balance + ? WHERE nickname = ?`).run(amount, from);
      if (toAccount) db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, toAccount);
    }
  } catch (e) { console.error('잔액 되돌리기 오류:', e.message); }
}

// ─── 월 통계 API ──────────────────────────────────────────────

app.get('/api/stats/monthly', (req, res) => {
  const { month } = req.query;
  const target = month || new Date().toISOString().slice(0, 7);
  
  const summary = db.prepare(`
    SELECT type, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type != '이체'
    GROUP BY type
  `).all(target);

  const byCat = db.prepare(`
    SELECT category, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type = '지출'
    GROUP BY category ORDER BY total DESC
  `).all(target);

  const byPm = db.prepare(`
    SELECT payment_method, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type = '지출' AND payment_method IS NOT NULL
    GROUP BY payment_method ORDER BY total DESC
  `).all(target);

  const budgets = db.prepare(`SELECT name, monthly_budget FROM categories WHERE type='지출' AND monthly_budget > 0 AND active=1`).all();

  res.json({ summary, byCat, byPm, budgets, month: target });
});

// 월별 추이 (최근 12개월)
app.get('/api/stats/trend', (req, res) => {
  const rows = db.prepare(`
    SELECT strftime('%Y-%m', date) as month, type, SUM(amount) as total
    FROM transactions
    WHERE type != '이체' AND date >= date('now', '-12 months')
    GROUP BY month, type
    ORDER BY month
  `).all();
  res.json(rows);
});

// ─── 설정 API ─────────────────────────────────────────────────

app.get('/api/categories', (req, res) => {
  res.json(db.prepare('SELECT * FROM categories ORDER BY type, id').all());
});

app.post('/api/categories', (req, res) => {
  const { name, type, large_class, monthly_budget = 0, default_tag } = req.body;
  const r = db.prepare(`INSERT INTO categories (name, type, large_class, monthly_budget, default_tag) VALUES (?,?,?,?,?)`).run(name, type, large_class, monthly_budget, default_tag);
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/categories/:id', (req, res) => {
  const { name, type, large_class, monthly_budget, default_tag, active } = req.body;
  db.prepare(`UPDATE categories SET name=?,type=?,large_class=?,monthly_budget=?,default_tag=?,active=? WHERE id=?`).run(name, type, large_class, monthly_budget, default_tag, active, req.params.id);
  res.json({ success: true });
});

app.delete('/api/categories/:id', (req, res) => {
  db.prepare('DELETE FROM categories WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

app.get('/api/payment-methods', (req, res) => {
  res.json(db.prepare('SELECT * FROM payment_methods WHERE active=1').all());
});

app.post('/api/payment-methods', (req, res) => {
  const r = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)').run(req.body.name);
  res.json({ id: r.lastInsertRowid });
});

app.delete('/api/payment-methods/:id', (req, res) => {
  db.prepare('UPDATE payment_methods SET active=0 WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 계좌 API ────────────────────────────────────────────────

app.get('/api/accounts', (req, res) => {
  res.json(db.prepare('SELECT * FROM accounts WHERE active=1 ORDER BY id').all());
});

app.post('/api/accounts', (req, res) => {
  const { institution, nickname, balance, annual_rate, note } = req.body;
  const r = db.prepare(`INSERT INTO accounts (institution, nickname, balance, annual_rate, note) VALUES (?,?,?,?,?)`).run(institution, nickname, parseInt(balance) || 0, parseFloat(annual_rate) || 0, note);
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/accounts/:id', (req, res) => {
  const { institution, nickname, balance, annual_rate, note, active } = req.body;
  db.prepare(`UPDATE accounts SET institution=?,nickname=?,balance=?,annual_rate=?,note=?,active=? WHERE id=?`).run(institution, nickname, parseInt(balance) || 0, parseFloat(annual_rate) || 0, note, active ?? 1, req.params.id);
  res.json({ success: true });
});

app.delete('/api/accounts/:id', (req, res) => {
  db.prepare('UPDATE accounts SET active=0 WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 고정지출 API ────────────────────────────────────────────

app.get('/api/fixed-expenses', (req, res) => {
  res.json(db.prepare('SELECT * FROM fixed_expenses ORDER BY id').all());
});

app.post('/api/fixed-expenses', (req, res) => {
  const { name, base_amount, adjust_amount, monthly_amount, payment_method, note, active, day_of_month } = req.body;
  const r = db.prepare(`INSERT INTO fixed_expenses (name, base_amount, adjust_amount, monthly_amount, payment_method, note, active, day_of_month) VALUES (?,?,?,?,?,?,?,?)`).run(name, base_amount, adjust_amount, monthly_amount, payment_method, note, active ?? 1, day_of_month);
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/fixed-expenses/:id', (req, res) => {
  const { name, base_amount, adjust_amount, monthly_amount, payment_method, note, active, day_of_month } = req.body;
  db.prepare(`UPDATE fixed_expenses SET name=?,base_amount=?,adjust_amount=?,monthly_amount=?,payment_method=?,note=?,active=?,day_of_month=? WHERE id=?`).run(name, base_amount, adjust_amount, monthly_amount, payment_method, note, active, day_of_month, req.params.id);
  res.json({ success: true });
});

app.delete('/api/fixed-expenses/:id', (req, res) => {
  db.prepare('DELETE FROM fixed_expenses WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 투자 API ────────────────────────────────────────────────

app.get('/api/investments', (req, res) => {
  res.json(db.prepare('SELECT * FROM investments ORDER BY id').all());
});

app.post('/api/investments', (req, res) => {
  const { ticker, name, inv_type, account, quantity, avg_price, current_price, note } = req.body;
  const r = db.prepare(`INSERT INTO investments (ticker, name, inv_type, account, quantity, avg_price, current_price, note) VALUES (?,?,?,?,?,?,?,?)`).run(ticker, name, inv_type, account, parseFloat(quantity) || 0, parseFloat(avg_price) || 0, parseFloat(current_price) || 0, note);
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/investments/:id', (req, res) => {
  const { ticker, name, inv_type, account, quantity, avg_price, current_price, note } = req.body;
  db.prepare(`UPDATE investments SET ticker=?,name=?,inv_type=?,account=?,quantity=?,avg_price=?,current_price=?,note=?,price_updated_at=datetime('now','localtime') WHERE id=?`)
    .run(ticker, name, inv_type, account, parseFloat(quantity) || 0, parseFloat(avg_price) || 0, parseFloat(current_price) || 0, note, req.params.id);
  res.json({ success: true });
});

app.delete('/api/investments/:id', (req, res) => {
  db.prepare('DELETE FROM investments WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// 투자 요약
app.get('/api/investments/summary', (req, res) => {
  const rows = db.prepare('SELECT * FROM investments').all();
  const total_cost = rows.reduce((s, r) => s + r.avg_price * r.quantity, 0);
  const total_eval = rows.reduce((s, r) => s + r.current_price * r.quantity, 0);
  const by_type = {};
  rows.forEach(r => {
    if (!by_type[r.inv_type]) by_type[r.inv_type] = { cost: 0, eval: 0, count: 0 };
    by_type[r.inv_type].cost += r.avg_price * r.quantity;
    by_type[r.inv_type].eval += r.current_price * r.quantity;
    by_type[r.inv_type].count++;
  });
  res.json({ total_cost, total_eval, profit: total_eval - total_cost, by_type, items: rows });
});

// KIS 가격 조회 프록시 (서버사이드 → CORS 우회)
app.post('/api/kis/token', async (req, res) => {
  const { appKey, appSecret, mode = 'real' } = req.body;
  const baseUrl = mode === 'mock' ? 'https://openapivts.koreainvestment.com:29443' : 'https://openapi.koreainvestment.com:9443';
  
  try {
    const response = await fetch(`${baseUrl}/oauth2/tokenP`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', appkey: appKey, appsecret: appSecret })
    });
    const data = await response.json();
    res.json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/kis/price', async (req, res) => {
  const { ticker, token, appKey, appSecret, market = 'KR', mode = 'real' } = req.query;
  const baseUrl = mode === 'mock' ? 'https://openapivts.koreainvestment.com:29443' : 'https://openapi.koreainvestment.com:9443';
  
  if (!token || !appKey || !appSecret) {
    return res.status(400).json({ error: 'token, appKey, appSecret 필요' });
  }
  
  try {
    const isOverseas = market === 'US';
    const url = isOverseas
      ? `${baseUrl}/uapi/overseas-price/v1/quotations/price?AUTH=&EXCD=NAS&SYMB=${ticker}`
      : `${baseUrl}/uapi/domestic-stock/v1/quotations/inquire-price?FID_COND_MRKT_DIV_CODE=J&FID_INPUT_ISCD=${ticker}`;
    const trId = isOverseas
      ? (mode === 'mock' ? 'HHDFS00000300' : 'HHDFS00000300')
      : (mode === 'mock' ? 'VTTC8802R' : 'FHKST01010100');
    
    const response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        appkey: appKey,
        appsecret: appSecret,
        tr_id: trId,
        'Content-Type': 'application/json',
      }
    });
    const data = await response.json();
    const price = isOverseas
      ? parseFloat(data?.output?.last || 0)
      : parseInt(data?.output?.stck_prpr || 0);
    res.json({ price, raw: data });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// Yahoo Finance 프록시 (해외주식 무료 조회)
app.get('/api/yahoo/price', async (req, res) => {
  const { ticker } = req.query;
  if (!ticker) return res.status(400).json({ error: 'ticker 필요' });
  
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1d`;
    const response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0' }
    });
    const data = await response.json();
    const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice || 0;
    const currency = data?.chart?.result?.[0]?.meta?.currency || 'USD';
    const name = data?.chart?.result?.[0]?.meta?.longName || ticker;
    res.json({ price, currency, name, updated_at: new Date().toISOString() });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── 배당 API ────────────────────────────────────────────────

app.get('/api/dividends', (req, res) => {
  res.json(db.prepare('SELECT * FROM dividends ORDER BY id').all());
});

app.post('/api/dividends', (req, res) => {
  const { name, freq, div_per_share, quantity, start_month, interval_months, note } = req.body;
  const r = db.prepare(`INSERT INTO dividends (name, freq, div_per_share, quantity, start_month, interval_months, note) VALUES (?,?,?,?,?,?,?)`).run(name, freq, div_per_share, parseFloat(quantity) || 0, start_month || 1, interval_months || 1, note);
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/dividends/:id', (req, res) => {
  const { name, freq, div_per_share, quantity, start_month, interval_months, note } = req.body;
  db.prepare(`UPDATE dividends SET name=?,freq=?,div_per_share=?,quantity=?,start_month=?,interval_months=?,note=? WHERE id=?`)
    .run(name, freq, div_per_share, parseFloat(quantity) || 0, start_month, interval_months, note, req.params.id);
  res.json({ success: true });
});

app.delete('/api/dividends/:id', (req, res) => {
  db.prepare('DELETE FROM dividends WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// 배당 캘린더 계산
app.get('/api/dividends/calendar', (req, res) => {
  const divs = db.prepare('SELECT * FROM dividends').all();
  const calendar = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, total: 0, items: [] }));
  
  divs.forEach(d => {
    const oneTime = Math.round(d.div_per_share * d.quantity);
    for (let m = 1; m <= 12; m++) {
      const offset = (m - d.start_month);
      if (offset >= 0 && offset % d.interval_months === 0) {
        calendar[m - 1].total += oneTime;
        calendar[m - 1].items.push({ name: d.name, amount: oneTime });
      }
    }
  });
  
  const annual = calendar.reduce((s, m) => s + m.total, 0);
  const monthly_avg = Math.round(annual / 12);
  res.json({ calendar, annual, monthly_avg });
});

// 배당 목표
app.get('/api/dividends/goal', (req, res) => {
  const goal = db.prepare('SELECT * FROM dividend_goals ORDER BY id DESC LIMIT 1').get();
  const calRes = db.prepare(`SELECT SUM(div_per_share * quantity / interval_months) as monthly_avg FROM dividends`).get();
  const monthly_avg = Math.round(calRes?.monthly_avg || 0);
  const target = goal?.target_monthly || 50000;
  res.json({
    target_monthly: target,
    target_annual: target * 12,
    current_monthly: monthly_avg,
    current_annual: monthly_avg * 12,
    shortage: Math.max(0, target - monthly_avg),
    achievement_rate: monthly_avg / target,
    note: goal?.note
  });
});

app.put('/api/dividends/goal', (req, res) => {
  const { target_monthly, note } = req.body;
  const existing = db.prepare('SELECT id FROM dividend_goals LIMIT 1').get();
  if (existing) {
    db.prepare('UPDATE dividend_goals SET target_monthly=?,note=? WHERE id=?').run(target_monthly, note, existing.id);
  } else {
    db.prepare('INSERT INTO dividend_goals (target_monthly, note) VALUES (?,?)').run(target_monthly, note);
  }
  res.json({ success: true });
});

// 배당 실수령 기록
app.get('/api/dividend-records', (req, res) => {
  const { year } = req.query;
  let sql = 'SELECT * FROM dividend_records ORDER BY date DESC';
  const params = [];
  if (year) { sql = `SELECT * FROM dividend_records WHERE strftime('%Y', date) = ? ORDER BY date DESC`; params.push(year); }
  res.json(db.prepare(sql).all(...params));
});

app.post('/api/dividend-records', (req, res) => {
  const { date, name, expected_amount, actual_amount, tax_rate, note } = req.body;
  const r = db.prepare(`INSERT INTO dividend_records (date, name, expected_amount, actual_amount, tax_rate, note) VALUES (?,?,?,?,?,?)`).run(date, name, expected_amount, actual_amount, tax_rate || 0.154, note);
  res.json({ id: r.lastInsertRowid });
});

app.delete('/api/dividend-records/:id', (req, res) => {
  db.prepare('DELETE FROM dividend_records WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 자산 현황 API ───────────────────────────────────────────

app.get('/api/assets/summary', (req, res) => {
  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  
  const cash_total = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest_eval = investments.reduce((s, i) => s + i.current_price * i.quantity, 0);
  const invest_cost = investments.reduce((s, i) => s + i.avg_price * i.quantity, 0);
  
  const monthly_interest = accounts.reduce((s, a) => s + (a.balance * a.annual_rate / 12), 0);

  res.json({
    cash_total,
    invest_eval: Math.round(invest_eval),
    invest_cost: Math.round(invest_cost),
    invest_profit: Math.round(invest_eval - invest_cost),
    net_assets: Math.round(cash_total + invest_eval),
    monthly_interest: Math.round(monthly_interest),
    accounts,
    investments
  });
});

// 순자산 추이
app.get('/api/assets/snapshots', (req, res) => {
  res.json(db.prepare('SELECT * FROM asset_snapshots ORDER BY snap_date').all());
});

app.post('/api/assets/snapshots', (req, res) => {
  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  const cash = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest = Math.round(investments.reduce((s, i) => s + i.current_price * i.quantity, 0));
  const snap_date = req.body.snap_date || new Date().toISOString().slice(0, 7);
  
  const existing = db.prepare('SELECT id FROM asset_snapshots WHERE snap_date=?').get(snap_date);
  if (existing) {
    db.prepare('UPDATE asset_snapshots SET cash_total=?,invest_total=?,net_assets=? WHERE id=?').run(cash, invest, cash + invest, existing.id);
  } else {
    db.prepare('INSERT INTO asset_snapshots (snap_date, cash_total, invest_total, net_assets) VALUES (?,?,?,?)').run(snap_date, cash, invest, cash + invest);
  }
  res.json({ success: true, snap_date, cash, invest, net: cash + invest });
});

// ─── 대시보드 API ────────────────────────────────────────────

app.get('/api/dashboard', (req, res) => {
  const month = req.query.month || new Date().toISOString().slice(0, 7);
  
  const summary = db.prepare(`
    SELECT type, SUM(amount) as total FROM transactions 
    WHERE strftime('%Y-%m', date) = ? GROUP BY type
  `).all(month);
  
  const s = {};
  summary.forEach(r => s[r.type] = r.total);
  
  const budgetVsActual = db.prepare(`
    SELECT c.name as category, c.monthly_budget as budget, COALESCE(t.total, 0) as actual
    FROM categories c
    LEFT JOIN (
      SELECT category, SUM(amount) as total FROM transactions
      WHERE strftime('%Y-%m', date) = ? AND type='지출'
      GROUP BY category
    ) t ON c.name = t.category
    WHERE c.type = '지출' AND c.monthly_budget > 0 AND c.active=1
  `).all(month);
  
  const topCats = db.prepare(`
    SELECT category, SUM(amount) as total FROM transactions
    WHERE strftime('%Y-%m', date) = ? AND type='지출'
    GROUP BY category ORDER BY total DESC LIMIT 5
  `).all(month);
  
  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  const cash_total = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest_eval = Math.round(investments.reduce((s, i) => s + i.current_price * i.quantity, 0));
  
  const goal = db.prepare('SELECT * FROM dividend_goals ORDER BY id DESC LIMIT 1').get();
  const divCalc = db.prepare(`SELECT SUM(div_per_share * quantity / interval_months) as monthly_avg FROM dividends`).get();
  const monthly_div = Math.round(divCalc?.monthly_avg || 0);
  
  const fixed_total = db.prepare('SELECT SUM(monthly_amount) as total FROM fixed_expenses WHERE active=1').get()?.total || 0;
  
  // 6개월 추이
  const trend = db.prepare(`
    SELECT strftime('%Y-%m', date) as month, type, SUM(amount) as total
    FROM transactions
    WHERE type != '이체' AND date >= date('now', '-6 months')
    GROUP BY month, type ORDER BY month
  `).all();

  res.json({
    month,
    income: s['수입'] || 0,
    expense: s['지출'] || 0,
    savings: s['저축'] || 0,
    invest: s['투자'] || 0,
    transfer: s['이체'] || 0,
    cash_total,
    invest_eval,
    net_assets: cash_total + invest_eval,
    monthly_div,
    div_target: goal?.target_monthly || 50000,
    fixed_total,
    budgetVsActual,
    topCats,
    trend,
  });
});

// ─── 백업/복원 API ───────────────────────────────────────────

// 전체 데이터 백업 (JSON)
app.get('/api/backup', (req, res) => {
  const data = {
    version: '2.0',
    exported_at: new Date().toISOString(),
    accounts: db.prepare('SELECT * FROM accounts').all(),
    transactions: db.prepare('SELECT * FROM transactions ORDER BY date').all(),
    categories: db.prepare('SELECT * FROM categories').all(),
    payment_methods: db.prepare('SELECT * FROM payment_methods').all(),
    fixed_expenses: db.prepare('SELECT * FROM fixed_expenses').all(),
    investments: db.prepare('SELECT * FROM investments').all(),
    dividends: db.prepare('SELECT * FROM dividends').all(),
    dividend_goals: db.prepare('SELECT * FROM dividend_goals').all(),
    dividend_records: db.prepare('SELECT * FROM dividend_records').all(),
    asset_snapshots: db.prepare('SELECT * FROM asset_snapshots').all(),
    savings_goals: db.prepare('SELECT * FROM savings_goals').all(),
  };
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename=asset_backup_${new Date().toISOString().slice(0,10)}.json`);
  res.json(data);
});

// 백업 복원
app.post('/api/restore', (req, res) => {
  const data = req.body;
  if (!data || !data.version) return res.status(400).json({ error: '올바른 백업 파일이 아닙니다' });
  
  try {
    db.transaction(() => {
      // 기존 데이터 삭제
      db.prepare('DELETE FROM transactions').run();
      db.prepare('DELETE FROM accounts').run();
      db.prepare('DELETE FROM categories').run();
      db.prepare('DELETE FROM payment_methods').run();
      db.prepare('DELETE FROM fixed_expenses').run();
      db.prepare('DELETE FROM investments').run();
      db.prepare('DELETE FROM dividends').run();
      db.prepare('DELETE FROM dividend_goals').run();
      db.prepare('DELETE FROM dividend_records').run();
      db.prepare('DELETE FROM asset_snapshots').run();

      // 복원
      const tables = ['accounts', 'categories', 'payment_methods', 'fixed_expenses',
                      'transactions', 'investments', 'dividends', 'dividend_goals',
                      'dividend_records', 'asset_snapshots', 'savings_goals'];
      
      for (const table of tables) {
        if (!data[table] || data[table].length === 0) continue;
        const rows = data[table];
        const cols = Object.keys(rows[0]).filter(k => k !== 'id' || table === 'transactions');
        // id를 제외하고 삽입 (auto increment)
        const colsNoId = Object.keys(rows[0]).filter(k => k !== 'id');
        const placeholders = colsNoId.map(() => '?').join(',');
        const stmt = db.prepare(`INSERT OR IGNORE INTO ${table} (${colsNoId.join(',')}) VALUES (${placeholders})`);
        for (const row of rows) {
          stmt.run(...colsNoId.map(c => row[c]));
        }
      }
    })();
    
    res.json({ success: true, message: '복원 완료' });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// CSV 내보내기
app.get('/api/export/csv', (req, res) => {
  const { month } = req.query;
  let sql = 'SELECT * FROM transactions ORDER BY date DESC';
  const params = [];
  if (month) { sql = "SELECT * FROM transactions WHERE strftime('%Y-%m', date) = ? ORDER BY date DESC"; params.push(month); }
  
  const rows = db.prepare(sql).all(...params);
  const header = 'id,date,type,large_class,category,content,amount,payment_method,tag,status,counterpart,note\n';
  const csv = header + rows.map(r =>
    `${r.id},${r.date},${r.type},${r.large_class || ''},${r.category},"${r.content || ''}",${r.amount},${r.payment_method || ''},${r.tag || ''},${r.status},${r.counterpart || ''},"${r.note || ''}"`
  ).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=transactions.csv');
  res.send('\uFEFF' + csv);
});

// Excel 가져오기 (multer)
app.post('/api/import/excel', upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: '파일이 없습니다' });
  
  try {
    // xlsx 라이브러리 동적 import
    const XLSX = await import('xlsx');
    const workbook = XLSX.read(req.file.buffer, { type: 'buffer' });
    
    const results = { transactions: 0, accounts: 0, investments: 0 };
    
    // 내역 시트 처리
    if (workbook.SheetNames.includes('내역')) {
      const sheet = workbook.Sheets['내역'];
      const rows = XLSX.utils.sheet_to_json(sheet, { header: 1 });
      let count = 0;
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        if (!r[0] || !r[2]) continue; // 날짜, 구분 필수
        try {
          const date = r[0]?.toString().replace(/\//g, '-').slice(0, 10);
          const type = r[2];
          const category = r[3] || '기타';
          const content = r[4] || '';
          const amount = parseInt(r[5]) || 0;
          if (!['수입','지출','저축','투자','이체'].includes(type)) continue;
          
          db.prepare(`INSERT INTO transactions (date, type, category, content, amount, payment_method, status)
            VALUES (?,?,?,?,?,?,?)`).run(date, type, category, content, amount, r[6] || null, '확정');
          count++;
        } catch (e) { /* skip */ }
      }
      results.transactions = count;
    }
    
    res.json({ success: true, results });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ─── 설정 (앱 설정) API ─────────────────────────────────────

app.get('/api/settings', (req, res) => {
  const row = db.prepare('SELECT * FROM app_settings LIMIT 1').get();
  res.json(row || { pin_enabled: 0, amount_hidden: 0, dark_mode: 0, kis_mode: 'mock', kis_app_key: '', kis_app_secret: '' });
});

app.put('/api/settings', (req, res) => {
  const { pin_enabled, pin_hash, amount_hidden, dark_mode, kis_mode, kis_app_key, kis_app_secret } = req.body;
  const existing = db.prepare('SELECT id FROM app_settings LIMIT 1').get();
  if (existing) {
    db.prepare(`UPDATE app_settings SET pin_enabled=?,pin_hash=?,amount_hidden=?,dark_mode=?,
      kis_mode=?,kis_app_key=?,kis_app_secret=? WHERE id=?`)
      .run(pin_enabled ?? 0, pin_hash, amount_hidden ?? 0, dark_mode ?? 0,
           kis_mode || 'mock', kis_app_key, kis_app_secret, existing.id);
  } else {
    db.prepare(`INSERT INTO app_settings (pin_enabled, pin_hash, amount_hidden, dark_mode, kis_mode, kis_app_key, kis_app_secret)
      VALUES (?,?,?,?,?,?,?)`)
      .run(pin_enabled ?? 0, pin_hash, amount_hidden ?? 0, dark_mode ?? 0,
           kis_mode || 'mock', kis_app_key, kis_app_secret);
  }
  res.json({ success: true });
});

// ─── 월마감 리포트 API ───────────────────────────────────────

app.get('/api/report/monthly', (req, res) => {
  const { month } = req.query;
  if (!month) return res.status(400).json({ error: 'month 필요' });
  
  const [year, mon] = month.split('-').map(Number);
  const prevMonth = mon === 1 
    ? `${year - 1}-12` 
    : `${year}-${String(mon - 1).padStart(2, '0')}`;
  
  const getSummary = (m) => {
    const rows = db.prepare(`SELECT type, SUM(amount) as total FROM transactions WHERE strftime('%Y-%m', date) = ? GROUP BY type`).all(m);
    const s = {};
    rows.forEach(r => s[r.type] = r.total || 0);
    return s;
  };
  
  const curr = getSummary(month);
  const prev = getSummary(prevMonth);
  
  const topCats = db.prepare(`
    SELECT category, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions WHERE strftime('%Y-%m', date) = ? AND type='지출'
    GROUP BY category ORDER BY total DESC LIMIT 10
  `).all(month);
  
  const budgets = db.prepare(`SELECT name, monthly_budget FROM categories WHERE type='지출' AND monthly_budget > 0 AND active=1`).all();
  const actual = db.prepare(`SELECT category, SUM(amount) as total FROM transactions WHERE strftime('%Y-%m', date) = ? AND type='지출' GROUP BY category`).all(month);
  const actualMap = {};
  actual.forEach(r => actualMap[r.category] = r.total);
  const overBudget = budgets.filter(b => (actualMap[b.name] || 0) > b.monthly_budget);
  
  const income = curr['수입'] || 0;
  const expense = curr['지출'] || 0;
  const savings = curr['저축'] || 0;
  const invest = curr['투자'] || 0;
  const netFlow = income - expense - savings - invest;
  const savingRate = income > 0 ? ((savings + invest) / income * 100).toFixed(1) : 0;
  
  res.json({
    month,
    income, expense, savings, invest, netFlow, savingRate,
    prev_income: prev['수입'] || 0,
    prev_expense: prev['지출'] || 0,
    income_change: income - (prev['수입'] || 0),
    expense_change: expense - (prev['지출'] || 0),
    topCats,
    overBudget,
  });
});

// ─── 고정지출 자동 거래 생성 API ─────────────────────────────

// 특정 월의 고정지출을 거래 내역으로 일괄 생성
app.post('/api/fixed-expenses/apply', (req, res) => {
  const { month } = req.body; // YYYY-MM
  if (!month) return res.status(400).json({ error: 'month 필요' });

  const fixedList = db.prepare('SELECT * FROM fixed_expenses WHERE active=1').all();
  if (!fixedList.length) return res.json({ count: 0, message: '활성 고정지출 없음' });

  let count = 0;
  const [y, m] = month.split('-').map(Number);

  const insertTx = db.transaction(() => {
    for (const fe of fixedList) {
      const day = fe.day_of_month || 1;
      const maxDay = new Date(y, m, 0).getDate();
      const actualDay = Math.min(day, maxDay);
      const date = `${month}-${String(actualDay).padStart(2, '0')}`;

      // 이미 이 고정지출로 해당 월에 생성된 거래가 있는지 확인 (is_recurring=1, content 일치)
      const exists = db.prepare(`
        SELECT id FROM transactions 
        WHERE strftime('%Y-%m', date) = ? AND is_recurring = 1 AND content = ? AND type = '지출'
      `).get(month, fe.name);
      if (exists) continue;

      const amount = fe.monthly_amount || fe.base_amount;
      if (!amount || amount <= 0) continue;

      db.prepare(`
        INSERT INTO transactions (date, type, large_class, category, content, amount, payment_method, tag, status, is_recurring)
        VALUES (?, '지출', '구독', '구독/고정', ?, ?, ?, '#고정', '확정', 1)
      `).run(date, fe.name, amount, fe.payment_method);

      // 계좌 잔액 반영
      if (fe.payment_method) {
        db.prepare(`UPDATE accounts SET balance = balance - ? WHERE nickname = ?`).run(amount, fe.payment_method);
      }
      count++;
    }
  });
  insertTx();

  res.json({ success: true, count, month });
});

// 특정 월에 이미 적용된 고정지출 목록 확인
app.get('/api/fixed-expenses/status', (req, res) => {
  const { month } = req.query;
  if (!month) return res.status(400).json({ error: 'month 필요' });

  const fixedList = db.prepare('SELECT * FROM fixed_expenses WHERE active=1').all();
  const applied = db.prepare(`
    SELECT content FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND is_recurring = 1 AND type = '지출'
  `).all(month).map(r => r.content);

  const status = fixedList.map(fe => ({
    ...fe,
    applied: applied.includes(fe.name)
  }));

  res.json({ month, status, applied_count: applied.length, total: fixedList.length });
});

// ─── 투자 거래 내역 API ───────────────────────────────────────

app.get('/api/investment-transactions', (req, res) => {
  const { investment_id, year } = req.query;
  let sql = `
    SELECT it.*, i.name as inv_name_ref, i.ticker 
    FROM investment_transactions it
    LEFT JOIN investments i ON it.investment_id = i.id
    WHERE 1=1
  `;
  const params = [];
  if (investment_id) { sql += ' AND it.investment_id = ?'; params.push(investment_id); }
  if (year) { sql += " AND strftime('%Y', it.date) = ?"; params.push(year); }
  sql += ' ORDER BY it.date DESC, it.id DESC';
  res.json(db.prepare(sql).all(...params));
});

app.post('/api/investment-transactions', (req, res) => {
  const { date, investment_id, inv_name, inv_type, account, action, quantity, price, amount, note } = req.body;
  const r = db.prepare(`
    INSERT INTO investment_transactions (date, investment_id, inv_name, inv_type, account, action, quantity, price, amount, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(date, investment_id || null, inv_name, inv_type, account, action || '매수',
    parseFloat(quantity) || 0, parseFloat(price) || 0, parseInt(amount) || 0, note);

  // 투자 종목의 수량/평균단가 업데이트
  if (investment_id) {
    const inv = db.prepare('SELECT * FROM investments WHERE id=?').get(investment_id);
    if (inv) {
      const act = action || '매수';
      let newQty = inv.quantity;
      let newAvg = inv.avg_price;
      if (act === '매수') {
        const totalCost = inv.avg_price * inv.quantity + parseFloat(price) * parseFloat(quantity);
        newQty = inv.quantity + parseFloat(quantity);
        newAvg = newQty > 0 ? totalCost / newQty : 0;
      } else if (act === '매도') {
        newQty = Math.max(0, inv.quantity - parseFloat(quantity));
        // 평균단가는 유지
      }
      db.prepare('UPDATE investments SET quantity=?, avg_price=? WHERE id=?').run(newQty, newAvg, investment_id);
    }
  }

  res.json({ id: r.lastInsertRowid });
});

app.delete('/api/investment-transactions/:id', (req, res) => {
  db.prepare('DELETE FROM investment_transactions WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 저축 목표 API ───────────────────────────────────────────

app.get('/api/savings-goals', (req, res) => {
  const goals = db.prepare('SELECT * FROM savings_goals ORDER BY created_at DESC').all();
  // 현재 저축 거래 합계 계산하여 progress 추가
  const result = goals.map(g => {
    const saved = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) as total FROM transactions 
      WHERE type='저축' AND category=? AND date >= ?
    `).get(g.category || '적금', g.start_date || '2020-01-01')?.total || 0;
    const current_amount = g.current_amount || saved;
    const progress = g.target_amount > 0 ? Math.min(100, (current_amount / g.target_amount * 100)) : 0;
    const remaining = Math.max(0, g.target_amount - current_amount);
    const monthsLeft = g.target_date ? (() => {
      const now = new Date();
      const td = new Date(g.target_date);
      return Math.max(1, (td.getFullYear() - now.getFullYear()) * 12 + td.getMonth() - now.getMonth());
    })() : null;
    return { ...g, current_amount, progress: Math.round(progress * 10) / 10, remaining, monthly_needed: monthsLeft ? Math.ceil(remaining / monthsLeft) : null };
  });
  res.json(result);
});

app.post('/api/savings-goals', (req, res) => {
  const { name, target_amount, current_amount, target_date, category, note, color } = req.body;
  const r = db.prepare(`
    INSERT INTO savings_goals (name, target_amount, current_amount, target_date, category, note, color, start_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, date('now','localtime'))
  `).run(name, parseInt(target_amount) || 0, parseInt(current_amount) || 0, target_date, category, note, color || '#3b82f6');
  res.json({ id: r.lastInsertRowid });
});

app.put('/api/savings-goals/:id', (req, res) => {
  const { name, target_amount, current_amount, target_date, category, note, color } = req.body;
  db.prepare(`
    UPDATE savings_goals SET name=?, target_amount=?, current_amount=?, target_date=?, category=?, note=?, color=? WHERE id=?
  `).run(name, parseInt(target_amount) || 0, parseInt(current_amount) || 0, target_date, category, note, color, req.params.id);
  res.json({ success: true });
});

app.delete('/api/savings-goals/:id', (req, res) => {
  db.prepare('DELETE FROM savings_goals WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// ─── 미래 현금흐름 예측 API ──────────────────────────────────

app.get('/api/forecast', (req, res) => {
  const months = parseInt(req.query.months) || 3;

  // 최근 3개월 평균 수입/지출 계산
  const trends = db.prepare(`
    SELECT strftime('%Y-%m', date) as month, type, SUM(amount) as total
    FROM transactions
    WHERE type IN ('수입','지출','저축','투자') AND date >= date('now', '-3 months')
    GROUP BY month, type
    ORDER BY month
  `).all();

  const byType = {};
  trends.forEach(r => {
    if (!byType[r.type]) byType[r.type] = [];
    byType[r.type].push(r.total);
  });

  const avg = (arr) => arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0;
  const avgIncome = avg(byType['수입'] || []);
  const avgExpense = avg(byType['지출'] || []);
  const avgSavings = avg(byType['저축'] || []);
  const avgInvest = avg(byType['투자'] || []);

  // 고정지출 합계
  const fixedTotal = db.prepare('SELECT COALESCE(SUM(monthly_amount),0) as t FROM fixed_expenses WHERE active=1').get()?.t || 0;

  // 현재 계좌 잔액
  const cashNow = db.prepare('SELECT COALESCE(SUM(balance),0) as t FROM accounts WHERE active=1').get()?.t || 0;

  const forecast = [];
  let runningCash = cashNow;

  for (let i = 1; i <= months; i++) {
    const d = new Date();
    d.setMonth(d.getMonth() + i);
    const month = d.toISOString().slice(0, 7);
    const income = avgIncome;
    const expense = Math.max(avgExpense, fixedTotal);
    const savings = avgSavings;
    const invest = avgInvest;
    const net = income - expense - savings - invest;
    runningCash += net;
    forecast.push({ month, income, expense, savings, invest, net, cumulative_cash: Math.round(runningCash) });
  }

  res.json({
    avg_income: avgIncome, avg_expense: avgExpense, avg_savings: avgSavings, avg_invest: avgInvest,
    fixed_total: fixedTotal, current_cash: cashNow,
    forecast
  });
});

// ─── 연간 결산 API ───────────────────────────────────────────

app.get('/api/report/annual', (req, res) => {
  const year = req.query.year || new Date().getFullYear().toString();

  // 월별 타입별 합계
  const monthly = db.prepare(`
    SELECT strftime('%Y-%m', date) as month, type, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions
    WHERE strftime('%Y', date) = ? AND type != '이체'
    GROUP BY month, type
    ORDER BY month
  `).all(year);

  // 카테고리별 연간 합계 (지출)
  const topCategories = db.prepare(`
    SELECT category, SUM(amount) as total, COUNT(*) as cnt, AVG(amount) as avg
    FROM transactions
    WHERE strftime('%Y', date) = ? AND type = '지출'
    GROUP BY category ORDER BY total DESC LIMIT 10
  `).all(year);

  // 결제수단별
  const byPayment = db.prepare(`
    SELECT payment_method, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions
    WHERE strftime('%Y', date) = ? AND type = '지출' AND payment_method IS NOT NULL
    GROUP BY payment_method ORDER BY total DESC
  `).all(year);

  // 연간 합계
  const totals = db.prepare(`
    SELECT type, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions
    WHERE strftime('%Y', date) = ? AND type != '이체'
    GROUP BY type
  `).all(year);
  const t = {};
  totals.forEach(r => t[r.type] = { total: r.total, cnt: r.cnt });

  const income = t['수입']?.total || 0;
  const expense = t['지출']?.total || 0;
  const savings = t['저축']?.total || 0;
  const invest = t['투자']?.total || 0;
  const savingRate = income > 0 ? ((savings + invest) / income * 100).toFixed(1) : 0;
  const netFlow = income - expense - savings - invest;

  // 월 평균
  const monthsWithData = [...new Set(monthly.map(r => r.month))].length || 1;

  // 최고/최저 지출 월
  const monthlyExpense = {};
  monthly.filter(r => r.type === '지출').forEach(r => monthlyExpense[r.month] = r.total);
  const expenseMonths = Object.entries(monthlyExpense).sort((a, b) => b[1] - a[1]);

  // 히트맵 데이터 (일별 지출)
  const heatmap = db.prepare(`
    SELECT date, SUM(amount) as total
    FROM transactions
    WHERE strftime('%Y', date) = ? AND type = '지출'
    GROUP BY date ORDER BY date
  `).all(year);

  res.json({
    year, income, expense, savings, invest, netFlow, savingRate,
    avg_monthly_income: Math.round(income / monthsWithData),
    avg_monthly_expense: Math.round(expense / monthsWithData),
    top_expense_month: expenseMonths[0] ? { month: expenseMonths[0][0], amount: expenseMonths[0][1] } : null,
    min_expense_month: expenseMonths.at(-1) ? { month: expenseMonths.at(-1)[0], amount: expenseMonths.at(-1)[1] } : null,
    monthly, topCategories, byPayment, heatmap
  });
});

// ─── 자산 스냅샷 자동화 API ──────────────────────────────────

// 이번 달 스냅샷이 없으면 자동 저장
app.post('/api/assets/auto-snapshot', (req, res) => {
  const snap_date = new Date().toISOString().slice(0, 7);
  const existing = db.prepare('SELECT id FROM asset_snapshots WHERE snap_date=?').get(snap_date);
  
  if (existing) {
    return res.json({ success: true, snap_date, created: false, message: '이미 이번 달 스냅샷 존재' });
  }

  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  const cash = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest = Math.round(investments.reduce((s, i) => s + i.current_price * i.quantity, 0));

  db.prepare('INSERT INTO asset_snapshots (snap_date, cash_total, invest_total, net_assets) VALUES (?,?,?,?)').run(snap_date, cash, invest, cash + invest);
  res.json({ success: true, snap_date, created: true, cash, invest, net: cash + invest });
});

// 모든 라우트 → 메인 HTML
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 자산 운영 앱 서버 실행 중: http://localhost:${PORT}`);
});
