import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import db from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../public')));

// ─── 거래 내역 API ─────────────────────────────────────────────

// 거래 목록 조회
app.get('/api/transactions', (req, res) => {
  const { month, type, category, limit = 200, offset = 0 } = req.query;
  let sql = 'SELECT * FROM transactions WHERE 1=1';
  const params = [];
  if (month) { sql += ' AND strftime("%Y-%m", date) = ?'; params.push(month); }
  if (type) { sql += ' AND type = ?'; params.push(type); }
  if (category) { sql += ' AND category = ?'; params.push(category); }
  sql += ' ORDER BY date DESC, id DESC LIMIT ? OFFSET ?';
  params.push(parseInt(limit), parseInt(offset));
  res.json(db.prepare(sql).all(...params));
});

// 거래 추가
app.post('/api/transactions', (req, res) => {
  const { date, type, large_class, category, content, amount, payment_method, tag, status = '확정', counterpart, note } = req.body;
  const stmt = db.prepare(`
    INSERT INTO transactions (date, type, large_class, category, content, amount, payment_method, tag, status, counterpart, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = stmt.run(date, type, large_class, category, content, parseInt(amount), payment_method, tag, status, counterpart, note);
  res.json({ id: result.lastInsertRowid, ...req.body });
});

// 거래 수정
app.put('/api/transactions/:id', (req, res) => {
  const { date, type, large_class, category, content, amount, payment_method, tag, status, counterpart, note } = req.body;
  db.prepare(`
    UPDATE transactions SET date=?, type=?, large_class=?, category=?, content=?, amount=?, 
    payment_method=?, tag=?, status=?, counterpart=?, note=?, updated_at=datetime('now','localtime')
    WHERE id=?
  `).run(date, type, large_class, category, content, parseInt(amount), payment_method, tag, status, counterpart, note, req.params.id);
  res.json({ success: true });
});

// 거래 삭제
app.delete('/api/transactions/:id', (req, res) => {
  db.prepare('DELETE FROM transactions WHERE id=?').run(req.params.id);
  res.json({ success: true });
});

// 최근 거래 (빠른 입력용)
app.get('/api/transactions/recent', (req, res) => {
  const rows = db.prepare(`
    SELECT category, content, amount, payment_method, tag, type, large_class
    FROM transactions 
    WHERE type IN ('지출','수입')
    ORDER BY id DESC LIMIT 20
  `).all();
  res.json(rows);
});

// ─── 월 통계 API ──────────────────────────────────────────────

app.get('/api/stats/monthly', (req, res) => {
  const { month } = req.query;
  const target = month || new Date().toISOString().slice(0, 7);
  
  // 월별 구분별 합계
  const summary = db.prepare(`
    SELECT type, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type != '이체'
    GROUP BY type
  `).all(target);

  // 카테고리별 지출
  const byCat = db.prepare(`
    SELECT category, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type = '지출'
    GROUP BY category ORDER BY total DESC
  `).all(target);

  // 결제수단별 지출
  const byPm = db.prepare(`
    SELECT payment_method, SUM(amount) as total, COUNT(*) as cnt
    FROM transactions 
    WHERE strftime('%Y-%m', date) = ? AND type = '지출' AND payment_method IS NOT NULL
    GROUP BY payment_method ORDER BY total DESC
  `).all(target);

  // 예산 대비
  const budgets = db.prepare(`SELECT name, monthly_budget FROM categories WHERE type='지출' AND monthly_budget > 0`).all();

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

app.get('/api/payment-methods', (req, res) => {
  res.json(db.prepare('SELECT * FROM payment_methods WHERE active=1').all());
});

app.post('/api/payment-methods', (req, res) => {
  const r = db.prepare('INSERT OR IGNORE INTO payment_methods (name) VALUES (?)').run(req.body.name);
  res.json({ id: r.lastInsertRowid });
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
    if (!by_type[r.inv_type]) by_type[r.inv_type] = { cost: 0, eval: 0 };
    by_type[r.inv_type].cost += r.avg_price * r.quantity;
    by_type[r.inv_type].eval += r.current_price * r.quantity;
  });
  res.json({ total_cost, total_eval, profit: total_eval - total_cost, by_type, items: rows });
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
  const calRes = db.prepare(`
    SELECT SUM(div_per_share * quantity / interval_months) as monthly_avg
    FROM dividends
  `).get();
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

// ─── 자산 현황 API ───────────────────────────────────────────

app.get('/api/assets/summary', (req, res) => {
  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  
  const cash_total = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest_eval = investments.reduce((s, i) => s + i.current_price * i.quantity, 0);
  const invest_cost = investments.reduce((s, i) => s + i.avg_price * i.quantity, 0);
  
  // 월이자
  const monthly_interest = accounts.reduce((s, a) => {
    return s + (a.balance * a.annual_rate / 12);
  }, 0);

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
  
  // 이번 달 요약
  const summary = db.prepare(`
    SELECT type, SUM(amount) as total FROM transactions 
    WHERE strftime('%Y-%m', date) = ? GROUP BY type
  `).all(month);
  
  const s = {};
  summary.forEach(r => s[r.type] = r.total);
  
  // 예산 vs 실지출
  const budgetVsActual = db.prepare(`
    SELECT c.name as category, c.monthly_budget as budget, COALESCE(t.total, 0) as actual
    FROM categories c
    LEFT JOIN (
      SELECT category, SUM(amount) as total FROM transactions
      WHERE strftime('%Y-%m', date) = ? AND type='지출'
      GROUP BY category
    ) t ON c.name = t.category
    WHERE c.type = '지출' AND c.monthly_budget > 0
  `).all(month);
  
  // 카테고리별 지출 TOP5
  const topCats = db.prepare(`
    SELECT category, SUM(amount) as total FROM transactions
    WHERE strftime('%Y-%m', date) = ? AND type='지출'
    GROUP BY category ORDER BY total DESC LIMIT 5
  `).all(month);
  
  // 자산 현황
  const accounts = db.prepare('SELECT * FROM accounts WHERE active=1').all();
  const investments = db.prepare('SELECT * FROM investments').all();
  const cash_total = accounts.reduce((s, a) => s + (a.balance || 0), 0);
  const invest_eval = Math.round(investments.reduce((s, i) => s + i.current_price * i.quantity, 0));
  
  // 배당 목표
  const goal = db.prepare('SELECT * FROM dividend_goals ORDER BY id DESC LIMIT 1').get();
  const divCalc = db.prepare(`SELECT SUM(div_per_share * quantity / interval_months) as monthly_avg FROM dividends`).get();
  const monthly_div = Math.round(divCalc?.monthly_avg || 0);
  
  // 고정지출
  const fixed_total = db.prepare('SELECT SUM(monthly_amount) as total FROM fixed_expenses WHERE active=1').get()?.total || 0;
  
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
  });
});

// ─── 백업/내보내기 API ───────────────────────────────────────

app.get('/api/export/csv', (req, res) => {
  const rows = db.prepare('SELECT * FROM transactions ORDER BY date DESC').all();
  const header = 'id,date,type,large_class,category,content,amount,payment_method,tag,status,counterpart,note\n';
  const csv = header + rows.map(r =>
    `${r.id},${r.date},${r.type},${r.large_class || ''},${r.category},"${r.content || ''}",${r.amount},${r.payment_method || ''},${r.tag || ''},${r.status},${r.counterpart || ''},"${r.note || ''}"`
  ).join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename=transactions.csv');
  res.send('\uFEFF' + csv);
});

// 모든 라우트 → 메인 HTML
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, '../public/index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 자산 운영 앱 서버 실행 중: http://localhost:${PORT}`);
});
