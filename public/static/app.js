// ══════════════════════════════════════════════════════════
//  지리는 자산 운영 앱 - 메인 JavaScript
// ══════════════════════════════════════════════════════════
const API = '';
let currentPage = 'dashboard';
let currentMonth = new Date().toISOString().slice(0, 7);
let categoriesCache = [];
let paymentMethodsCache = [];
let chartInstances = {};

// ── 초기화 ────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  const monthInput = document.getElementById('globalMonth');
  monthInput.value = currentMonth;
  monthInput.addEventListener('change', e => {
    currentMonth = e.target.value;
    refreshCurrentPage();
  });
  
  await loadCategories();
  await loadPaymentMethods();
  loadPage('dashboard');
});

function refreshCurrentPage() { loadPage(currentPage); }

async function loadCategories() {
  const data = await api('/api/categories');
  categoriesCache = data;
}
async function loadPaymentMethods() {
  const data = await api('/api/payment-methods');
  paymentMethodsCache = data;
}

// ── API 헬퍼 ──────────────────────────────────────────────
async function api(url, options = {}) {
  try {
    const res = await fetch(API + url, {
      headers: { 'Content-Type': 'application/json' },
      ...options
    });
    if (!res.ok) throw new Error(await res.text());
    return await res.json();
  } catch (e) {
    console.error(e);
    return null;
  }
}

// ── 숫자 포맷 ─────────────────────────────────────────────
const fmt = n => (n || 0).toLocaleString('ko-KR');
const fmtW = n => fmt(n) + '원';
const fmtPct = n => (n * 100).toFixed(1) + '%';
function typeBadge(type) {
  const map = { 수입:'income', 지출:'expense', 저축:'savings', 투자:'invest', 이체:'transfer' };
  return `<span class="badge-${map[type]||'savings'}">${type}</span>`;
}
function typeColor(type) {
  const map = { 수입:'#10b981', 지출:'#ef4444', 저축:'#3b82f6', 투자:'#f59e0b', 이체:'#8b5cf6' };
  return map[type] || '#6b7280';
}

// ── 페이지 전환 ───────────────────────────────────────────
function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  document.getElementById(`page-${name}`).classList.add('active');
  document.querySelectorAll('.nav-item').forEach(n => {
    n.classList.toggle('active', n.dataset.page === name);
  });
  currentPage = name;
  loadPage(name);
}

function loadPage(name) {
  const pages = {
    dashboard: loadDashboard,
    transactions: loadTransactions,
    assets: loadAssets,
    invest: loadInvest,
    dividend: loadDividend,
    budget: loadBudget,
    settings: loadSettings,
  };
  if (pages[name]) pages[name]();
}

// ══════════════════════════════════════════════════════════
//  1. 대시보드
// ══════════════════════════════════════════════════════════
async function loadDashboard() {
  const data = await api(`/api/dashboard?month=${currentMonth}`);
  if (!data) return;

  const cashRatio = data.net_assets ? (data.cash_total / data.net_assets * 100).toFixed(0) : 0;
  const investRatio = data.net_assets ? (data.invest_eval / data.net_assets * 100).toFixed(0) : 0;
  const divAchieve = Math.min(100, (data.monthly_div / data.div_target * 100)).toFixed(0);

  const budgetRows = data.budgetVsActual.map(b => {
    const pct = b.budget > 0 ? Math.min(100, b.actual / b.budget * 100) : 100;
    const over = b.actual > b.budget && b.budget > 0;
    return `
      <div class="mb-2">
        <div class="flex justify-between text-xs mb-1">
          <span class="text-gray-600">${b.category}</span>
          <span class="${over ? 'text-red-500 font-medium' : 'text-gray-500'}">${fmt(b.actual)} / ${fmt(b.budget)}원</span>
        </div>
        <div class="progress-bar">
          <div class="progress-fill ${over ? 'bg-red-400' : 'bg-indigo-400'}" style="width:${pct}%"></div>
        </div>
      </div>`;
  }).join('');

  const topCatRows = data.topCats.map(c =>
    `<div class="flex items-center justify-between py-1.5">
      <span class="text-sm text-gray-600">${c.category}</span>
      <span class="text-sm font-medium">${fmtW(c.total)}</span>
    </div>`
  ).join('');

  document.getElementById('dashboard-content').innerHTML = `
    <!-- 순자산 헤더 -->
    <div class="card mb-3 bg-gradient-to-br from-indigo-600 to-indigo-800 text-white">
      <p class="text-xs text-indigo-200 mb-1">${currentMonth} 순자산</p>
      <p class="text-3xl font-bold mb-3">${fmtW(data.net_assets)}</p>
      <div class="grid grid-cols-2 gap-3">
        <div class="bg-white/10 rounded-xl p-2.5">
          <p class="text-xs text-indigo-200">예금/현금</p>
          <p class="font-semibold">${fmtW(data.cash_total)}</p>
          <p class="text-xs text-indigo-300">${cashRatio}%</p>
        </div>
        <div class="bg-white/10 rounded-xl p-2.5">
          <p class="text-xs text-indigo-200">투자평가</p>
          <p class="font-semibold">${fmtW(data.invest_eval)}</p>
          <p class="text-xs text-indigo-300">${investRatio}%</p>
        </div>
      </div>
    </div>

    <!-- 이번 달 요약 -->
    <div class="grid grid-cols-4 gap-2 mb-3">
      <div class="stat-card text-center">
        <p class="text-xs text-gray-400 mb-1">수입</p>
        <p class="text-sm font-bold amount-positive">${fmt(data.income)}</p>
      </div>
      <div class="stat-card text-center">
        <p class="text-xs text-gray-400 mb-1">지출</p>
        <p class="text-sm font-bold amount-negative">${fmt(data.expense)}</p>
      </div>
      <div class="stat-card text-center">
        <p class="text-xs text-gray-400 mb-1">저축</p>
        <p class="text-sm font-bold text-blue-500">${fmt(data.savings)}</p>
      </div>
      <div class="stat-card text-center">
        <p class="text-xs text-gray-400 mb-1">투자</p>
        <p class="text-sm font-bold text-amber-500">${fmt(data.invest)}</p>
      </div>
    </div>

    <!-- 예산 현황 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-chart-bar text-indigo-500 mr-2"></i>예산 현황</h3>
        <span class="text-xs text-gray-400">총예산 ${fmtW(data.budgetVsActual.reduce((s,b) => s+b.budget,0))}</span>
      </div>
      ${budgetRows || '<p class="text-sm text-gray-400 text-center py-2">예산 미설정</p>'}
    </div>

    <!-- 배당 목표 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-seedling text-emerald-500 mr-2"></i>배당 목표</h3>
        <span class="text-xs font-medium ${parseInt(divAchieve) >= 100 ? 'text-emerald-500' : 'text-amber-500'}">${divAchieve}% 달성</span>
      </div>
      <div class="flex justify-between text-sm mb-2">
        <span class="text-gray-500">현재 월평균</span>
        <span class="font-semibold">${fmtW(data.monthly_div)}</span>
      </div>
      <div class="flex justify-between text-sm mb-3">
        <span class="text-gray-500">목표 월배당</span>
        <span class="font-semibold">${fmtW(data.div_target)}</span>
      </div>
      <div class="progress-bar">
        <div class="progress-fill bg-emerald-400" style="width:${divAchieve}%"></div>
      </div>
      ${data.monthly_div < data.div_target ? `<p class="text-xs text-gray-400 mt-2">부족: ${fmtW(data.div_target - data.monthly_div)}/월</p>` : ''}
    </div>

    <!-- TOP 지출 카테고리 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-fire text-orange-500 mr-2"></i>TOP 지출</h3>
      ${topCatRows || '<p class="text-sm text-gray-400 text-center py-2">거래 없음</p>'}
    </div>

    <!-- 고정지출 -->
    <div class="card mb-3">
      <div class="flex justify-between items-center">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-calendar-check text-purple-500 mr-2"></i>이달 고정지출 예상</h3>
        <span class="font-semibold text-purple-600">${fmtW(data.fixed_total)}</span>
      </div>
    </div>
  `;

  // 차트 렌더링
  renderDashboardChart(data);
}

async function renderDashboardChart(data) {
  // 월별 추이 차트
  const trend = await api('/api/stats/trend');
  if (!trend) return;

  const months = [...new Set(trend.map(r => r.month))].sort().slice(-6);
  const incomes = months.map(m => { const r = trend.find(t => t.month===m && t.type==='수입'); return r?.total||0; });
  const expenses = months.map(m => { const r = trend.find(t => t.month===m && t.type==='지출'); return r?.total||0; });

  const canvasId = 'trendChart';
  const existing = document.getElementById('trendChartWrap');
  if (existing) existing.remove();

  const wrap = document.createElement('div');
  wrap.id = 'trendChartWrap';
  wrap.className = 'card mb-4';
  wrap.innerHTML = `<h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-chart-area text-blue-500 mr-2"></i>수입 vs 지출 추이</h3><canvas id="${canvasId}"></canvas>`;
  document.getElementById('dashboard-content').appendChild(wrap);

  if (chartInstances[canvasId]) chartInstances[canvasId].destroy();
  chartInstances[canvasId] = new Chart(document.getElementById(canvasId), {
    type: 'bar',
    data: {
      labels: months,
      datasets: [
        { label: '수입', data: incomes, backgroundColor: '#d1fae5', borderColor: '#10b981', borderWidth: 2 },
        { label: '지출', data: expenses, backgroundColor: '#fee2e2', borderColor: '#ef4444', borderWidth: 2 },
      ]
    },
    options: {
      responsive: true,
      plugins: { legend: { position: 'bottom' } },
      scales: {
        y: { ticks: { callback: v => v >= 1000000 ? (v/1000000).toFixed(1)+'M' : v >= 1000 ? (v/1000).toFixed(0)+'K' : v } }
      }
    }
  });
}

// ══════════════════════════════════════════════════════════
//  2. 거래 내역
// ══════════════════════════════════════════════════════════
async function loadTransactions() {
  const [txs, stats] = await Promise.all([
    api(`/api/transactions?month=${currentMonth}&limit=200`),
    api(`/api/stats/monthly?month=${currentMonth}`)
  ]);
  if (!txs) return;

  const byDay = {};
  txs.forEach(t => {
    if (!byDay[t.date]) byDay[t.date] = [];
    byDay[t.date].push(t);
  });

  const summaryRow = (stats?.summary || []).map(s =>
    `<div class="text-center"><p class="text-xs text-gray-400">${s.type}</p><p class="text-sm font-semibold" style="color:${typeColor(s.type)}">${fmt(s.total)}</p></div>`
  ).join('');

  const txRows = Object.keys(byDay).sort().reverse().map(date => {
    const dayTxs = byDay[date];
    const dayNet = dayTxs.reduce((s, t) => {
      if (t.type === '수입') return s + t.amount;
      if (t.type === '지출') return s - t.amount;
      return s;
    }, 0);
    const dateStr = new Date(date).toLocaleDateString('ko-KR', { month: 'short', day: 'numeric', weekday: 'short' });
    const items = dayTxs.map(t => `
      <div class="flex items-center justify-between py-2.5 border-b border-gray-50 last:border-0" 
           onclick="editTx(${t.id})" style="cursor:pointer">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl flex items-center justify-center text-sm" style="background:${typeColor(t.type)}15">
            <i class="${getCategoryIcon(t.category)}" style="color:${typeColor(t.type)}"></i>
          </div>
          <div>
            <p class="text-sm font-medium text-gray-800">${t.content || t.category}</p>
            <div class="flex items-center gap-1 mt-0.5">
              ${typeBadge(t.type)}
              <span class="text-xs text-gray-400">${t.category}</span>
              ${t.payment_method ? `<span class="text-xs text-gray-400">· ${t.payment_method}</span>` : ''}
              ${t.tag ? `<span class="tag-chip">${t.tag}</span>` : ''}
              ${t.status !== '확정' ? `<span class="text-xs text-orange-500">· ${t.status}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="text-right">
          <p class="text-sm font-semibold" style="color:${typeColor(t.type)}">${t.type==='지출'?'-':''}${fmtW(t.amount)}</p>
        </div>
      </div>`).join('');
    return `
      <div class="card mb-2">
        <div class="flex items-center justify-between mb-2 pb-2 border-b border-gray-50">
          <span class="text-sm font-semibold text-gray-600">${dateStr}</span>
          <span class="text-sm font-medium ${dayNet>=0?'text-emerald-600':'text-red-500'}">${dayNet>=0?'+':''}${fmtW(dayNet)}</span>
        </div>
        ${items}
      </div>`;
  }).join('');

  document.getElementById('transactions-content').innerHTML = `
    <!-- 이달 요약 -->
    <div class="card mb-3">
      <p class="text-xs text-gray-400 mb-2">${currentMonth} 요약</p>
      <div class="flex justify-around">${summaryRow}</div>
    </div>
    <!-- 거래 목록 -->
    ${txRows || '<div class="card text-center py-10 text-gray-400"><i class="fas fa-receipt text-3xl mb-3"></i><p>거래 내역이 없습니다</p></div>'}
  `;
}

function getCategoryIcon(cat) {
  const icons = {
    '식비': 'fas fa-utensils', '교통': 'fas fa-bus', '구독/고정': 'fas fa-repeat',
    '게임(구독)': 'fas fa-gamepad', '취미(게임)': 'fas fa-gamepad', '생필품': 'fas fa-shopping-bag',
    '기타': 'fas fa-ellipsis', '월급': 'fas fa-briefcase', '용돈': 'fas fa-hand-holding-usd',
    '특별용돈': 'fas fa-gift', '배당금': 'fas fa-seedling', '주식': 'fas fa-chart-line',
    '적금': 'fas fa-piggy-bank', 'cma': 'fas fa-landmark', '계좌이체': 'fas fa-exchange-alt',
    '타 은행 이동': 'fas fa-exchange-alt', '창작/자료': 'fas fa-book',
  };
  return icons[cat] || 'fas fa-circle-dot';
}

// ══════════════════════════════════════════════════════════
//  3. 자산현황
// ══════════════════════════════════════════════════════════
async function loadAssets() {
  const data = await api('/api/assets/summary');
  const snapshots = await api('/api/assets/snapshots');
  if (!data) return;

  const accRows = data.accounts.map(a => {
    const monthlyInt = Math.round(a.balance * a.annual_rate / 12);
    return `
      <div class="flex items-center justify-between py-3 border-b border-gray-50 last:border-0">
        <div>
          <p class="text-sm font-medium text-gray-800">${a.nickname}</p>
          <p class="text-xs text-gray-400">${a.institution || ''} ${a.annual_rate > 0 ? `· 연${(a.annual_rate*100).toFixed(1)}%` : ''}</p>
          ${a.note ? `<p class="text-xs text-gray-400">${a.note}</p>` : ''}
        </div>
        <div class="text-right">
          <p class="text-sm font-semibold text-gray-800">${fmtW(a.balance)}</p>
          ${monthlyInt > 0 ? `<p class="text-xs text-emerald-500">월이자 +${fmt(monthlyInt)}원</p>` : ''}
        </div>
      </div>`;
  }).join('');

  document.getElementById('assets-content').innerHTML = `
    <!-- 자산 요약 -->
    <div class="card mb-3 bg-gradient-to-br from-slate-700 to-slate-900 text-white">
      <p class="text-xs text-slate-300 mb-1">총 순자산</p>
      <p class="text-3xl font-bold mb-3">${fmtW(data.net_assets)}</p>
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="bg-white/10 rounded-xl p-2">
          <p class="text-xs text-slate-300">예금/현금</p>
          <p class="font-semibold text-sm">${fmt(data.cash_total)}</p>
        </div>
        <div class="bg-white/10 rounded-xl p-2">
          <p class="text-xs text-slate-300">투자평가</p>
          <p class="font-semibold text-sm">${fmt(data.invest_eval)}</p>
        </div>
        <div class="bg-white/10 rounded-xl p-2">
          <p class="text-xs text-slate-300">월이자</p>
          <p class="font-semibold text-sm">+${fmt(data.monthly_interest)}</p>
        </div>
      </div>
    </div>

    <!-- 계좌 목록 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-university text-blue-500 mr-2"></i>계좌 현황</h3>
        <button onclick="openAccModal()" class="text-xs text-indigo-600 font-medium">+ 추가</button>
      </div>
      ${accRows}
    </div>

    <!-- 투자 손익 요약 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-chart-pie text-amber-500 mr-2"></i>투자 손익</h3>
      <div class="grid grid-cols-3 gap-2 text-center mb-2">
        <div>
          <p class="text-xs text-gray-400">매수금액</p>
          <p class="text-sm font-semibold">${fmt(data.invest_cost)}</p>
        </div>
        <div>
          <p class="text-xs text-gray-400">평가금액</p>
          <p class="text-sm font-semibold">${fmt(data.invest_eval)}</p>
        </div>
        <div>
          <p class="text-xs text-gray-400">평가손익</p>
          <p class="text-sm font-semibold ${data.invest_profit >= 0 ? 'text-emerald-500' : 'text-red-500'}">${data.invest_profit >= 0 ? '+' : ''}${fmt(data.invest_profit)}</p>
        </div>
      </div>
      <button onclick="saveSnapshot()" class="w-full py-2 bg-slate-50 text-slate-600 rounded-xl text-sm mt-2 hover:bg-slate-100">
        <i class="fas fa-camera mr-1"></i>이달 스냅샷 저장
      </button>
    </div>

    <!-- 순자산 추이 차트 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-chart-area text-indigo-500 mr-2"></i>순자산 추이</h3>
      <canvas id="netAssetChart"></canvas>
    </div>
  `;

  // 순자산 추이 차트
  if (snapshots && snapshots.length > 0) {
    const labels = snapshots.map(s => s.snap_date);
    const nets = snapshots.map(s => s.net_assets);
    const cash = snapshots.map(s => s.cash_total);
    const invest = snapshots.map(s => s.invest_total);

    if (chartInstances['netAssetChart']) chartInstances['netAssetChart'].destroy();
    chartInstances['netAssetChart'] = new Chart(document.getElementById('netAssetChart'), {
      type: 'line',
      data: {
        labels,
        datasets: [
          { label: '순자산', data: nets, borderColor: '#4f46e5', backgroundColor: '#4f46e520', fill: true, tension: 0.4 },
          { label: '현금', data: cash, borderColor: '#10b981', tension: 0.4 },
          { label: '투자', data: invest, borderColor: '#f59e0b', tension: 0.4 },
        ]
      },
      options: {
        responsive: true,
        plugins: { legend: { position: 'bottom' } },
        scales: { y: { ticks: { callback: v => v >= 1000000 ? (v/1000000).toFixed(0)+'M' : v >= 1000 ? (v/1000).toFixed(0)+'K' : v } } }
      }
    });
  }
}

async function saveSnapshot() {
  const result = await api('/api/assets/snapshots', { method: 'POST', body: JSON.stringify({ snap_date: currentMonth }) });
  if (result?.success) {
    alert(`✅ ${currentMonth} 스냅샷 저장 완료`);
    loadAssets();
  }
}

// ══════════════════════════════════════════════════════════
//  4. 투자
// ══════════════════════════════════════════════════════════
async function loadInvest() {
  const data = await api('/api/investments/summary');
  if (!data) return;

  const profitPct = data.total_cost > 0 ? ((data.profit / data.total_cost) * 100).toFixed(2) : 0;
  
  const typeColors = { '배당ETF': '#10b981', '배당주': '#3b82f6', '성장주': '#f59e0b' };
  
  const typeRows = Object.entries(data.by_type).map(([type, v]) => {
    const typeProfit = v.eval - v.cost;
    const typePct = v.cost > 0 ? (typeProfit / v.cost * 100).toFixed(1) : 0;
    const evalPct = data.total_eval > 0 ? (v.eval / data.total_eval * 100).toFixed(0) : 0;
    return `
      <div class="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
        <div class="flex items-center gap-2">
          <span class="w-3 h-3 rounded-full" style="background:${typeColors[type]||'#6b7280'}"></span>
          <span class="text-sm text-gray-700">${type}</span>
          <span class="text-xs text-gray-400">${evalPct}%</span>
        </div>
        <div class="text-right">
          <p class="text-sm font-semibold">${fmt(v.eval)}</p>
          <p class="text-xs ${typeProfit >= 0 ? 'text-emerald-500' : 'text-red-500'}">${typeProfit >= 0 ? '+' : ''}${fmt(typeProfit)} (${typePct}%)</p>
        </div>
      </div>`;
  }).join('');

  const itemRows = data.items.map(inv => {
    const evalAmt = Math.round(inv.current_price * inv.quantity);
    const cost = Math.round(inv.avg_price * inv.quantity);
    const profit = evalAmt - cost;
    const pct = cost > 0 ? (profit / cost * 100).toFixed(1) : 0;
    return `
      <div class="flex items-center justify-between py-3 border-b border-gray-50 last:border-0" onclick="openInvModal(${JSON.stringify(inv).replace(/"/g,'&quot;')})" style="cursor:pointer">
        <div>
          <div class="flex items-center gap-2">
            <span class="text-sm font-medium text-gray-800">${inv.name}</span>
            <span class="text-xs px-1.5 py-0.5 rounded" style="background:${typeColors[inv.inv_type]||'#6b7280'}20;color:${typeColors[inv.inv_type]||'#6b7280'}">${inv.inv_type}</span>
            <span class="text-xs text-gray-400">${inv.account}</span>
          </div>
          <p class="text-xs text-gray-400 mt-0.5">${inv.quantity}주 · 평단 ${fmt(inv.avg_price)} · 현재 ${fmt(inv.current_price)}</p>
        </div>
        <div class="text-right">
          <p class="text-sm font-semibold">${fmtW(evalAmt)}</p>
          <p class="text-xs ${profit >= 0 ? 'text-emerald-500' : 'text-red-500'}">${profit >= 0 ? '+' : ''}${fmt(profit)} (${pct}%)</p>
        </div>
      </div>`;
  }).join('');

  document.getElementById('invest-content').innerHTML = `
    <!-- 투자 요약 -->
    <div class="card mb-3 bg-gradient-to-br from-amber-500 to-orange-600 text-white">
      <p class="text-xs text-amber-100 mb-1">총 투자 평가금액</p>
      <p class="text-3xl font-bold mb-1">${fmtW(data.total_eval)}</p>
      <p class="${data.profit >= 0 ? 'text-amber-100' : 'text-red-200'} text-sm">
        평가손익 ${data.profit >= 0 ? '+' : ''}${fmtW(data.profit)} (${profitPct}%)
      </p>
    </div>

    <!-- 유형별 분류 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-chart-pie text-amber-500 mr-2"></i>유형별 분류</h3>
      ${typeRows}
      <div class="mt-3">
        <canvas id="typeChart" height="200"></canvas>
      </div>
    </div>

    <!-- 보유 종목 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-list text-blue-500 mr-2"></i>보유 종목</h3>
        <button onclick="openInvModal(null)" class="text-xs text-indigo-600 font-medium">+ 추가</button>
      </div>
      ${itemRows || '<p class="text-sm text-gray-400 text-center py-4">보유 종목 없음</p>'}
    </div>
  `;

  // 유형별 파이차트
  const typeData = Object.entries(data.by_type);
  if (typeData.length > 0 && chartInstances) {
    if (chartInstances['typeChart']) chartInstances['typeChart'].destroy();
    chartInstances['typeChart'] = new Chart(document.getElementById('typeChart'), {
      type: 'doughnut',
      data: {
        labels: typeData.map(([t]) => t),
        datasets: [{ data: typeData.map(([,v]) => v.eval), backgroundColor: ['#10b981','#3b82f6','#f59e0b','#8b5cf6'], borderWidth: 2 }]
      },
      options: { responsive: true, plugins: { legend: { position: 'bottom' } }, cutout: '60%' }
    });
  }
}

// ══════════════════════════════════════════════════════════
//  5. 배당
// ══════════════════════════════════════════════════════════
async function loadDividend() {
  const [goal, calendar, divs] = await Promise.all([
    api('/api/dividends/goal'),
    api('/api/dividends/calendar'),
    api('/api/dividends')
  ]);
  if (!goal) return;

  const achPct = Math.min(100, goal.achievement_rate * 100).toFixed(0);
  const months = ['1월','2월','3월','4월','5월','6월','7월','8월','9월','10월','11월','12월'];

  const calRows = calendar?.calendar.map((m, i) => `
    <div class="text-center p-2 rounded-xl ${m.total > 0 ? 'bg-emerald-50' : 'bg-gray-50'}">
      <p class="text-xs text-gray-400">${months[i]}</p>
      <p class="text-sm font-semibold ${m.total > 0 ? 'text-emerald-600' : 'text-gray-300'}">${m.total > 0 ? fmt(m.total) : '-'}</p>
    </div>`
  ).join('');

  const divRows = divs?.map(d => {
    const oneTime = Math.round(d.div_per_share * d.quantity);
    const monthly = Math.round(d.div_per_share * d.quantity / d.interval_months);
    return `
      <div class="flex items-center justify-between py-3 border-b border-gray-50 last:border-0" onclick="openDivModal(${JSON.stringify(d).replace(/"/g,'&quot;')})" style="cursor:pointer">
        <div>
          <p class="text-sm font-medium text-gray-800">${d.name}</p>
          <p class="text-xs text-gray-400">${d.freq} · ${d.quantity}주 · 주당 ${fmt(d.div_per_share)}원</p>
        </div>
        <div class="text-right">
          <p class="text-sm font-semibold text-emerald-600">1회 ${fmtW(oneTime)}</p>
          <p class="text-xs text-gray-400">월평균 ${fmtW(monthly)}</p>
        </div>
      </div>`;
  }).join('');

  document.getElementById('dividend-content').innerHTML = `
    <!-- 배당 목표 -->
    <div class="card mb-3 bg-gradient-to-br from-emerald-500 to-teal-600 text-white">
      <p class="text-xs text-emerald-100 mb-1">배당 목표 달성</p>
      <div class="flex items-end justify-between mb-3">
        <div>
          <p class="text-2xl font-bold">${fmtW(goal.current_monthly)}<span class="text-lg">/월</span></p>
          <p class="text-sm text-emerald-200">목표 ${fmtW(goal.target_monthly)}/월</p>
        </div>
        <div class="text-right">
          <p class="text-2xl font-bold">${achPct}%</p>
          <p class="text-sm text-emerald-200">부족 ${fmtW(goal.shortage)}</p>
        </div>
      </div>
      <div class="bg-white/20 rounded-full h-3">
        <div class="bg-white rounded-full h-3 transition-all" style="width:${achPct}%"></div>
      </div>
    </div>

    <!-- 목표 설정 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-bullseye text-red-500 mr-2"></i>목표 설정</h3>
      <div class="flex gap-2">
        <input type="number" id="goalInput" value="${goal.target_monthly}" class="flex-1" placeholder="월 목표 배당 (원)" />
        <button onclick="saveGoal()" class="btn-primary">저장</button>
      </div>
      <div class="grid grid-cols-3 gap-2 mt-3 text-center">
        <div class="bg-gray-50 rounded-xl p-2">
          <p class="text-xs text-gray-400">현재 연배당</p>
          <p class="text-sm font-semibold">${fmtW(goal.current_annual)}</p>
        </div>
        <div class="bg-gray-50 rounded-xl p-2">
          <p class="text-xs text-gray-400">목표 연배당</p>
          <p class="text-sm font-semibold">${fmtW(goal.target_annual)}</p>
        </div>
        <div class="bg-gray-50 rounded-xl p-2">
          <p class="text-xs text-gray-400">필요원금(3%)</p>
          <p class="text-sm font-semibold">${fmt(Math.round(goal.shortage*12/0.03/10000))}만</p>
        </div>
      </div>
    </div>

    <!-- 배당 캘린더 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-calendar text-green-500 mr-2"></i>배당 캘린더</h3>
        <span class="text-xs text-gray-500">연간 ${fmtW(calendar?.annual)}</span>
      </div>
      <div class="grid grid-cols-4 gap-2">${calRows}</div>
    </div>

    <!-- 배당 종목 관리 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-seedling text-emerald-500 mr-2"></i>배당 종목</h3>
        <button onclick="openDivModal(null)" class="text-xs text-indigo-600 font-medium">+ 추가</button>
      </div>
      ${divRows || '<p class="text-sm text-gray-400 text-center py-4">종목 없음</p>'}
    </div>
  `;
}

async function saveGoal() {
  const val = parseInt(document.getElementById('goalInput').value);
  if (!val) return;
  await api('/api/dividends/goal', { method: 'PUT', body: JSON.stringify({ target_monthly: val }) });
  loadDividend();
}

// ══════════════════════════════════════════════════════════
//  6. 예산/고정지출
// ══════════════════════════════════════════════════════════
async function loadBudget() {
  const [stats, fixed] = await Promise.all([
    api(`/api/stats/monthly?month=${currentMonth}`),
    api('/api/fixed-expenses')
  ]);

  const totalFixed = fixed?.filter(f => f.active).reduce((s, f) => s + f.monthly_amount, 0) || 0;

  const budgetRows = stats?.budgetVsActual?.map(b => {
    const pct = b.budget > 0 ? Math.min(100, b.actual / b.budget * 100) : 0;
    const diff = b.budget - b.actual;
    const over = diff < 0;
    return `
      <div class="py-3 border-b border-gray-50 last:border-0">
        <div class="flex justify-between items-center mb-1.5">
          <span class="text-sm font-medium text-gray-700">${b.category}</span>
          <div class="text-right">
            <span class="text-sm font-semibold ${over ? 'text-red-500' : 'text-gray-700'}">${fmtW(b.actual)}</span>
            <span class="text-xs text-gray-400"> / ${fmtW(b.budget)}</span>
          </div>
        </div>
        <div class="progress-bar">
          <div class="progress-fill ${over ? 'bg-red-400' : pct > 80 ? 'bg-amber-400' : 'bg-indigo-400'}" style="width:${Math.max(2,pct)}%"></div>
        </div>
        <div class="flex justify-between mt-1">
          <span class="text-xs text-gray-400">${pct.toFixed(0)}% 사용</span>
          <span class="text-xs ${over ? 'text-red-500' : 'text-emerald-500'}">${over ? '초과 ' : '잔여 '}${fmtW(Math.abs(diff))}</span>
        </div>
      </div>`;
  }).join('') || '';

  const fixedRows = fixed?.map(f => `
    <div class="flex items-center justify-between py-2.5 border-b border-gray-50 last:border-0 ${!f.active ? 'opacity-40' : ''}">
      <div>
        <p class="text-sm font-medium text-gray-700">${f.name}</p>
        <p class="text-xs text-gray-400">${f.payment_method || ''} ${f.note ? '· ' + f.note : ''}</p>
      </div>
      <div class="flex items-center gap-2">
        <span class="text-sm font-semibold ${f.active ? 'text-gray-700' : 'text-gray-300'}">${fmtW(f.monthly_amount)}</span>
        <button onclick="toggleFixed(${f.id}, ${f.active})" class="text-xs ${f.active ? 'text-amber-500' : 'text-gray-300'} hover:opacity-70">
          <i class="fas fa-${f.active ? 'pause' : 'play'}"></i>
        </button>
        <button onclick="deleteFixed(${f.id})" class="text-xs text-red-300 hover:text-red-500">
          <i class="fas fa-trash"></i>
        </button>
      </div>
    </div>`).join('') || '';

  document.getElementById('budget-content').innerHTML = `
    <!-- 예산 현황 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-chart-bar text-indigo-500 mr-2"></i>${currentMonth} 예산 현황</h3>
      ${budgetRows || '<p class="text-sm text-gray-400 text-center py-4">예산 설정 필요</p>'}
    </div>

    <!-- 고정지출 -->
    <div class="card mb-3">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-semibold text-gray-800"><i class="fas fa-calendar-check text-purple-500 mr-2"></i>고정지출</h3>
        <span class="font-semibold text-purple-600">${fmtW(totalFixed)}/월</span>
      </div>
      ${fixedRows}
      <div class="mt-4 p-3 bg-gray-50 rounded-xl">
        <p class="text-xs text-gray-500 mb-2 font-medium">고정지출 추가</p>
        <div class="flex gap-2 mb-2">
          <input type="text" id="feNameInput" placeholder="항목명" class="flex-1 text-sm" />
          <input type="number" id="feAmtInput" placeholder="금액" class="w-24 text-sm" />
        </div>
        <button onclick="addFixed()" class="w-full btn-primary text-sm py-2">+ 추가</button>
      </div>
    </div>
  `;
}

async function toggleFixed(id, active) {
  const fixed = (await api('/api/fixed-expenses')).find(f => f.id === id);
  if (!fixed) return;
  await api(`/api/fixed-expenses/${id}`, {
    method: 'PUT',
    body: JSON.stringify({ ...fixed, active: active ? 0 : 1 })
  });
  loadBudget();
}

async function deleteFixed(id) {
  if (!confirm('삭제하시겠습니까?')) return;
  await api(`/api/fixed-expenses/${id}`, { method: 'DELETE' });
  loadBudget();
}

async function addFixed() {
  const name = document.getElementById('feNameInput').value.trim();
  const amt = parseInt(document.getElementById('feAmtInput').value);
  if (!name || !amt) return alert('항목명과 금액을 입력하세요');
  await api('/api/fixed-expenses', { method: 'POST', body: JSON.stringify({ name, monthly_amount: amt, base_amount: amt, adjust_amount: 0, active: 1 }) });
  loadBudget();
}

// ══════════════════════════════════════════════════════════
//  7. 설정
// ══════════════════════════════════════════════════════════
async function loadSettings() {
  const [cats, pms] = await Promise.all([
    api('/api/categories'),
    api('/api/payment-methods')
  ]);

  const catRows = (cats || []).map(c => `
    <div class="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
      <div class="flex items-center gap-2">
        ${typeBadge(c.type)}
        <span class="text-sm text-gray-700">${c.name}</span>
      </div>
      <span class="text-xs text-gray-400">${c.large_class || ''} ${c.monthly_budget > 0 ? '· 예산 '+fmt(c.monthly_budget) : ''}</span>
    </div>`).join('');

  const pmRows = (pms || []).map(p => `
    <span class="tag-chip">${p.name}</span>`).join('');

  document.getElementById('settings-content').innerHTML = `
    <!-- 앱 정보 -->
    <div class="card mb-3">
      <div class="flex items-center gap-3 mb-2">
        <div class="w-12 h-12 bg-indigo-600 rounded-2xl flex items-center justify-center">
          <i class="fas fa-coins text-white text-xl"></i>
        </div>
        <div>
          <h3 class="font-bold text-gray-800">지리는 자산 운영</h3>
          <p class="text-xs text-gray-400">개인 자산 운영 앱 v1.0</p>
        </div>
      </div>
    </div>

    <!-- 카테고리 목록 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-tags text-blue-500 mr-2"></i>카테고리</h3>
      <div class="max-h-60 overflow-y-auto">${catRows}</div>
    </div>

    <!-- 결제수단 목록 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-credit-card text-green-500 mr-2"></i>결제수단</h3>
      <div class="flex flex-wrap gap-2 mb-3">${pmRows}</div>
      <div class="flex gap-2">
        <input type="text" id="newPmInput" placeholder="새 결제수단 추가" class="flex-1 text-sm" />
        <button onclick="addPaymentMethod()" class="btn-primary text-sm">추가</button>
      </div>
    </div>

    <!-- 데이터 관리 -->
    <div class="card mb-3">
      <h3 class="font-semibold text-gray-800 mb-3"><i class="fas fa-database text-gray-500 mr-2"></i>데이터 관리</h3>
      <a href="/api/export/csv" download="transactions.csv" class="block w-full btn-secondary text-center mb-2">
        <i class="fas fa-download mr-2"></i>거래내역 CSV 내보내기
      </a>
    </div>
  `;
}

async function addPaymentMethod() {
  const name = document.getElementById('newPmInput').value.trim();
  if (!name) return;
  await api('/api/payment-methods', { method: 'POST', body: JSON.stringify({ name }) });
  await loadPaymentMethods();
  loadSettings();
}

// ══════════════════════════════════════════════════════════
//  거래 입력 모달
// ══════════════════════════════════════════════════════════
async function openAddTransaction() {
  const modal = document.getElementById('txModal');
  document.getElementById('txModalTitle').textContent = '거래 추가';
  document.getElementById('txId').value = '';
  document.getElementById('txAmount').value = '';
  document.getElementById('txContent').value = '';
  document.getElementById('txDate').value = new Date().toISOString().slice(0, 10);
  document.getElementById('txStatus').value = '확정';
  document.getElementById('txSaveBtn').textContent = '저장';
  selectType('지출');
  modal.classList.add('open');
  updateCategorySelect('지출');
  updatePaymentMethods();
  loadRecentTx();
}

async function editTx(id) {
  const txs = await api(`/api/transactions?limit=500`);
  const tx = txs?.find(t => t.id === id);
  if (!tx) return;
  
  document.getElementById('txModalTitle').textContent = '거래 수정';
  document.getElementById('txId').value = tx.id;
  document.getElementById('txAmount').value = tx.amount;
  document.getElementById('txDate').value = tx.date;
  document.getElementById('txContent').value = tx.content || '';
  document.getElementById('txStatus').value = tx.status || '확정';
  document.getElementById('txSaveBtn').textContent = '수정';
  
  selectType(tx.type);
  updateCategorySelect(tx.type);
  setTimeout(() => { document.getElementById('txCategory').value = tx.category; }, 50);
  updatePaymentMethods();
  setTimeout(() => { if (tx.payment_method) document.getElementById('txPaymentMethod').value = tx.payment_method; }, 50);
  
  if (tx.tag) {
    document.getElementById('txSelectedTag').value = tx.tag;
    document.querySelectorAll('#tagButtons button').forEach(b => {
      b.classList.toggle('bg-indigo-100', b.textContent === tx.tag);
    });
  }
  
  document.getElementById('txModal').classList.add('open');
  loadRecentTx();
}

function selectType(type) {
  document.getElementById('txSelectedType').value = type;
  document.querySelectorAll('.type-btn').forEach(b => {
    const t = b.dataset.type;
    b.className = `type-btn${type === t ? ` sel-${t}` : ''}`;
  });
  const isPm = ['지출'].includes(type);
  document.getElementById('txPmWrap').style.display = isPm ? 'block' : 'none';
  updateCategorySelect(type);
}

function updateCategorySelect(type) {
  const sel = document.getElementById('txCategory');
  const cats = categoriesCache.filter(c => c.type === type);
  sel.innerHTML = cats.map(c => `<option value="${c.name}">${c.name}</option>`).join('');
}

function updatePaymentMethods() {
  const sel = document.getElementById('txPaymentMethod');
  sel.innerHTML = '<option value="">선택 안함</option>' + paymentMethodsCache.map(p => `<option value="${p.name}">${p.name}</option>`).join('');
}

function toggleTag(tag) {
  const cur = document.getElementById('txSelectedTag').value;
  const newTag = cur === tag ? '' : tag;
  document.getElementById('txSelectedTag').value = newTag;
  document.querySelectorAll('#tagButtons button').forEach(b => {
    b.classList.toggle('bg-indigo-100', b.textContent === newTag && newTag !== '');
    b.classList.toggle('text-indigo-700', b.textContent === newTag && newTag !== '');
  });
}

async function loadRecentTx() {
  const recent = await api('/api/transactions/recent');
  const container = document.getElementById('recentTxList');
  if (!recent || recent.length === 0) { container.innerHTML = '<p class="text-xs text-gray-300">없음</p>'; return; }
  
  const seen = new Set();
  const unique = recent.filter(r => {
    const key = `${r.category}_${r.content}_${r.amount}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  }).slice(0, 8);
  
  container.innerHTML = unique.map(r => `
    <button onclick="copyTx(${JSON.stringify(r).replace(/"/g,'&quot;')})" 
      class="flex-none bg-gray-50 border border-gray-200 rounded-xl px-3 py-1.5 text-left hover:bg-indigo-50 hover:border-indigo-200">
      <p class="text-xs font-medium text-gray-700 whitespace-nowrap">${r.content || r.category}</p>
      <p class="text-xs text-gray-400">${fmtW(r.amount)}</p>
    </button>`
  ).join('');
}

function copyTx(tx) {
  document.getElementById('txAmount').value = tx.amount;
  document.getElementById('txContent').value = tx.content || '';
  selectType(tx.type);
  updateCategorySelect(tx.type);
  setTimeout(() => { document.getElementById('txCategory').value = tx.category; }, 50);
  if (tx.payment_method) {
    updatePaymentMethods();
    setTimeout(() => { document.getElementById('txPaymentMethod').value = tx.payment_method; }, 50);
  }
  if (tx.tag) {
    document.getElementById('txSelectedTag').value = tx.tag;
  }
}

async function saveTx() {
  const id = document.getElementById('txId').value;
  const body = {
    date: document.getElementById('txDate').value,
    type: document.getElementById('txSelectedType').value,
    category: document.getElementById('txCategory').value,
    content: document.getElementById('txContent').value,
    amount: document.getElementById('txAmount').value,
    payment_method: document.getElementById('txPaymentMethod').value || null,
    tag: document.getElementById('txSelectedTag').value || null,
    status: document.getElementById('txStatus').value,
  };
  
  // large_class 자동 설정
  const cat = categoriesCache.find(c => c.name === body.category);
  body.large_class = cat?.large_class || body.category;
  
  if (!body.amount || !body.category) return alert('금액과 카테고리를 입력하세요');
  
  if (id) {
    await api(`/api/transactions/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  } else {
    await api('/api/transactions', { method: 'POST', body: JSON.stringify(body) });
  }
  closeTxModal();
  refreshCurrentPage();
}

function closeTxModal() {
  document.getElementById('txModal').classList.remove('open');
}

// ══════════════════════════════════════════════════════════
//  투자 모달
// ══════════════════════════════════════════════════════════
function openInvModal(inv) {
  const modal = document.getElementById('invModal');
  document.getElementById('invId').value = inv?.id || '';
  document.getElementById('invName').value = inv?.name || '';
  document.getElementById('invType').value = inv?.inv_type || '배당ETF';
  document.getElementById('invAccount').value = inv?.account || 'ISA';
  document.getElementById('invQty').value = inv?.quantity || '';
  document.getElementById('invAvgPrice').value = inv?.avg_price || '';
  document.getElementById('invCurPrice').value = inv?.current_price || '';
  modal.classList.add('open');
}
function closeInvModal() { document.getElementById('invModal').classList.remove('open'); }

async function saveInv() {
  const id = document.getElementById('invId').value;
  const body = {
    name: document.getElementById('invName').value,
    inv_type: document.getElementById('invType').value,
    account: document.getElementById('invAccount').value,
    quantity: document.getElementById('invQty').value,
    avg_price: document.getElementById('invAvgPrice').value,
    current_price: document.getElementById('invCurPrice').value,
  };
  if (!body.name) return alert('종목명을 입력하세요');
  if (id) {
    await api(`/api/investments/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  } else {
    await api('/api/investments', { method: 'POST', body: JSON.stringify(body) });
  }
  closeInvModal();
  loadInvest();
}

// ══════════════════════════════════════════════════════════
//  배당 모달
// ══════════════════════════════════════════════════════════
function openDivModal(d) {
  const modal = document.getElementById('divModal');
  document.getElementById('divId').value = d?.id || '';
  document.getElementById('divName').value = d?.name || '';
  document.getElementById('divFreq').value = d?.freq || '월';
  document.getElementById('divPerShare').value = d?.div_per_share || '';
  document.getElementById('divQty').value = d?.quantity || '';
  document.getElementById('divStartMonth').value = d?.start_month || 1;
  document.getElementById('divInterval').value = d?.interval_months || 1;
  modal.classList.add('open');
}
function closeDivModal() { document.getElementById('divModal').classList.remove('open'); }

async function saveDiv() {
  const id = document.getElementById('divId').value;
  const body = {
    name: document.getElementById('divName').value,
    freq: document.getElementById('divFreq').value,
    div_per_share: document.getElementById('divPerShare').value,
    quantity: document.getElementById('divQty').value,
    start_month: document.getElementById('divStartMonth').value,
    interval_months: document.getElementById('divInterval').value,
  };
  if (!body.name) return alert('종목명을 입력하세요');
  if (id) {
    await api(`/api/dividends/${id}`, { method: 'PUT', body: JSON.stringify(body) });
  } else {
    await api('/api/dividends', { method: 'POST', body: JSON.stringify(body) });
  }
  closeDivModal();
  loadDividend();
}

// ══════════════════════════════════════════════════════════
//  계좌 모달
// ══════════════════════════════════════════════════════════
function openAccModal(acc) {
  const modal = document.getElementById('accModal');
  document.getElementById('accId').value = acc?.id || '';
  document.getElementById('accInstitution').value = acc?.institution || '';
  document.getElementById('accNickname').value = acc?.nickname || '';
  document.getElementById('accBalance').value = acc?.balance || '';
  document.getElementById('accRate').value = acc?.annual_rate ? (acc.annual_rate * 100).toFixed(2) : '';
  document.getElementById('accNote').value = acc?.note || '';
  modal.classList.add('open');
}
function closeAccModal() { document.getElementById('accModal').classList.remove('open'); }

async function saveAcc() {
  const id = document.getElementById('accId').value;
  const body = {
    institution: document.getElementById('accInstitution').value,
    nickname: document.getElementById('accNickname').value,
    balance: document.getElementById('accBalance').value,
    annual_rate: parseFloat(document.getElementById('accRate').value || 0) / 100,
    note: document.getElementById('accNote').value,
  };
  if (!body.nickname) return alert('별칭을 입력하세요');
  if (id) {
    await api(`/api/accounts/${id}`, { method: 'PUT', body: JSON.stringify({ ...body, active: 1 }) });
  } else {
    await api('/api/accounts', { method: 'POST', body: JSON.stringify(body) });
  }
  closeAccModal();
  loadAssets();
}

// 모달 외부 클릭으로 닫기
document.querySelectorAll('.modal-overlay').forEach(overlay => {
  overlay.addEventListener('click', e => {
    if (e.target === overlay) overlay.classList.remove('open');
  });
});
