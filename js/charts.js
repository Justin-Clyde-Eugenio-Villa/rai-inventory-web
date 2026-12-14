/**
 * RAI Inventory Web App — Chart.js Dashboard Visualizers (v3)
 * ---------------------------------------------------------------------------
 * Handles 886+ real items cleanly (top 10 categories + "Other" bucket) and
 * visualizes the full loan status lifecycle with clean destroy/re-render.
 */

import { state, isAdmin, canSeePoolSplit, getVisibleStockCounts } from './state.js';

const chartRegistry = new Map();

export function destroyChart(key) {
  const existing = chartRegistry.get(key);
  if (existing) {
    existing.destroy();
    chartRegistry.delete(key);
  }
}

export function destroyAllCharts() {
  for (const key of Array.from(chartRegistry.keys())) {
    destroyChart(key);
  }
}

export function renderDashboardCharts() {
  if (typeof window.Chart === 'undefined') return;
  renderCategoryStockChart();
  renderLoanStatusChart();
}

/**
 * Chart 1: Stock Availability vs. Checked-Out by Category (Top 10 + Other)
 */
function renderCategoryStockChart() {
  const canvas = document.getElementById('chart-category-stock');
  const emptyEl = document.getElementById('chart-category-empty');
  if (!canvas) return;

  destroyChart('categoryStock');

  const showPoolSplit = canSeePoolSplit();
  const rawBuckets = new Map();

  state.inventory.forEach((item) => {
    const cat = item.category || 'Uncategorized';
    if (!rawBuckets.has(cat)) {
      rawBuckets.set(cat, { available: 0, checkedOut: 0, total: 0, skus: 0, bulkSkus: 0 });
    }
    const b = rawBuckets.get(cat);
    b.skus += 1;
    if (item.is_bulk) {
      b.bulkSkus += 1;
      return;
    }
    const counts = getVisibleStockCounts(item, showPoolSplit);
    const total = Math.max(0, counts.total_qty);
    const avail = Math.max(0, Math.min(total, counts.available_qty));
    const out = Math.max(0, total - avail);
    b.available += avail;
    b.checkedOut += out;
    b.total += total;
  });

  if (rawBuckets.size === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    canvas.classList.add('hidden');
    return;
  }

  // Sort by SKU/total capacity and cap to top 10 + "Other" for crisp readability with 886+ items
  const sorted = Array.from(rawBuckets.entries()).sort(
    (a, b) => b[1].total - a[1].total || b[1].skus - a[1].skus
  );
  const buckets = new Map();
  const MAX_BARS = 10;

  sorted.slice(0, MAX_BARS).forEach(([cat, stats]) => buckets.set(cat, stats));
  if (sorted.length > MAX_BARS) {
    const other = { available: 0, checkedOut: 0, total: 0, skus: 0, bulkSkus: 0 };
    sorted.slice(MAX_BARS).forEach(([, stats]) => {
      other.available += stats.available;
      other.checkedOut += stats.checkedOut;
      other.total += stats.total;
      other.skus += stats.skus;
      other.bulkSkus += stats.bulkSkus;
    });
    buckets.set(`Other (${sorted.length - MAX_BARS})`, other);
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  canvas.classList.remove('hidden');

  const labels = Array.from(buckets.keys());
  const availableSeries = labels.map((l) => buckets.get(l).available);
  const checkedOutSeries = labels.map((l) => buckets.get(l).checkedOut);

  const chart = new window.Chart(canvas.getContext('2d'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Available Units',
          data: availableSeries,
          backgroundColor: '#F97316',
          hoverBackgroundColor: '#EA580C',
          borderRadius: 6,
          maxBarThickness: 32,
        },
        {
          label: 'Checked Out / Allocated',
          data: checkedOutSeries,
          backgroundColor: '#FCD34D',
          hoverBackgroundColor: '#F59E0B',
          borderColor: '#F59E0B',
          borderWidth: 1,
          borderRadius: 6,
          maxBarThickness: 32,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            usePointStyle: true,
            pointStyle: 'rectRounded',
            boxWidth: 10,
            padding: 12,
            color: '#475569',
            font: {
              family: "'Plus Jakarta Sans', system-ui, sans-serif",
              size: 11,
              weight: '600',
            },
          },
        },
        tooltip: {
          backgroundColor: '#0F172A',
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            afterBody(items) {
              const cat = items[0]?.label;
              const stats = buckets.get(cat);
              if (!stats) return '';
              const bulkNote = stats.bulkSkus > 0 ? ` · ${stats.bulkSkus} BULK` : '';
              return `Tracked Units: ${stats.total} (${stats.skus} SKUs${bulkNote})`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          ticks: {
            color: '#475569',
            maxRotation: 35,
            minRotation: 0,
            font: {
              family: "'Plus Jakarta Sans', system-ui, sans-serif",
              size: 11,
              weight: '600',
            },
          },
        },
        y: {
          stacked: true,
          beginAtZero: true,
          ticks: { precision: 0, color: '#64748B', font: { size: 11 } },
          grid: { color: '#F1F5F9' },
        },
      },
    },
  });

  chartRegistry.set('categoryStock', chart);
}

/**
 * Chart 2: Loan Status Breakdown (Doughnut Chart)
 */
function renderLoanStatusChart() {
  const canvas = document.getElementById('chart-loan-status');
  const emptyEl = document.getElementById('chart-loan-empty');
  const totalBadge = document.getElementById('chart-loan-total');
  if (!canvas) return;

  destroyChart('loanStatus');

  const palette = {
    'Pending Advisor': '#FDE047',
    'Pending Approval': '#F59E0B',
    'Waiting for Collection': '#0EA5E9',
    Active: '#F97316',
    Overdue: '#EF4444',
    'Returned by User': '#14B8A6',
    'Pending Inspection': '#6366F1',
    'Pending Corrective Action': '#8B5CF6',
    'Cleared & Restocked': '#10B981',
    'Cleared - Resolved': '#059669',
    Rejected: '#94A3B8',
    Cancelled: '#CBD5E1',
  };

  const scopedLogs = isAdmin()
    ? state.borrow_logs
    : state.borrow_logs.filter((log) => log.is_mine === true);

  const counts = new Map();
  scopedLogs.forEach((log) => {
    const s = log.effective_status || log.status || 'Unknown';
    counts.set(s, (counts.get(s) || 0) + 1);
  });

  const totalLoans = scopedLogs.length;
  if (totalBadge) {
    totalBadge.textContent = `${totalLoans} total`;
  }

  const labels = Array.from(counts.keys());
  if (totalLoans === 0 || labels.length === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    canvas.classList.add('hidden');
    return;
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  canvas.classList.remove('hidden');

  const chart = new window.Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels,
      datasets: [
        {
          data: labels.map((s) => counts.get(s)),
          backgroundColor: labels.map((s) => palette[s] || '#94A3B8'),
          borderColor: '#FFFFFF',
          borderWidth: 2,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            usePointStyle: true,
            pointStyle: 'circle',
            padding: 10,
            color: '#475569',
            font: {
              family: "'Plus Jakarta Sans', system-ui, sans-serif",
              size: 11,
              weight: '600',
            },
          },
        },
        tooltip: {
          backgroundColor: '#0F172A',
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            label(ctx) {
              const value = ctx.parsed || 0;
              const pct = totalLoans > 0 ? Math.round((value / totalLoans) * 100) : 0;
              return ` ${ctx.label}: ${value} (${pct}%)`;
            },
          },
        },
      },
    },
  });

  chartRegistry.set('loanStatus', chart);
}
