/**
 * RAI Inventory Web App — Chart.js Dashboard Visualizers (v3)
 * ---------------------------------------------------------------------------
 * Handles 886+ real items cleanly (Top 10 categories plotted by default with
 * optional "Include Other" toggle + summary aggregation for remaining categories)
 * and visualizes the full loan status lifecycle with clean destroy/re-render.
 */

import { state, isAdmin, canSeePoolSplit, getVisibleStockCounts } from './state.js?v=4.2';

const chartRegistry = new Map();
const MAX_CATEGORY_BARS = 10;
const AXIS_LABEL_MAX_CHARS = 24;

function truncateAxisLabel(label, maxLen = AXIS_LABEL_MAX_CHARS) {
  const str = String(label || '');
  return str.length > maxLen ? `${str.slice(0, maxLen - 1).trimEnd()}…` : str;
}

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

/**
 * Computes sorted category stock aggregates for both the bar chart and the
 * "Other Categories" summary strip / searchable modal.
 */
export function computeCategoryStockSummary(maxBars = MAX_CATEGORY_BARS) {
  const showPoolSplit = canSeePoolSplit();
  const rawBuckets = new Map();

  state.inventory.forEach((item) => {
    const cat = item.category || 'Uncategorized';
    if (!rawBuckets.has(cat)) {
      rawBuckets.set(cat, {
        category: cat,
        available: 0,
        checkedOut: 0,
        total: 0,
        skus: 0,
        bulkSkus: 0,
      });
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

  const sorted = Array.from(rawBuckets.values()).sort(
    (a, b) => b.total - a.total || b.skus - a.skus || a.category.localeCompare(b.category)
  );

  const allTotalUnits = sorted.reduce((sum, entry) => sum + entry.total, 0);
  const top = sorted.slice(0, maxBars);
  const otherCategories = sorted.slice(maxBars);

  const otherAvailable = otherCategories.reduce((sum, c) => sum + c.available, 0);
  const otherCheckedOut = otherCategories.reduce((sum, c) => sum + c.checkedOut, 0);
  const otherTotal = otherCategories.reduce((sum, c) => sum + c.total, 0);
  const otherSkus = otherCategories.reduce((sum, c) => sum + c.skus, 0);
  const otherBulkSkus = otherCategories.reduce((sum, c) => sum + c.bulkSkus, 0);

  const otherSharePct =
    allTotalUnits > 0 ? Math.round((otherTotal / allTotalUnits) * 100) : 0;
  const availableRatioPct =
    otherTotal > 0 ? Math.round((otherAvailable / otherTotal) * 100) : otherSkus > 0 ? 100 : 0;
  const checkedOutRatioPct = otherTotal > 0 ? Math.max(0, 100 - availableRatioPct) : 0;

  return {
    totalCategoryCount: sorted.length,
    allTotalUnits,
    top,
    otherCategories,
    otherTotals: {
      categoryCount: otherCategories.length,
      available: otherAvailable,
      checkedOut: otherCheckedOut,
      total: otherTotal,
      skus: otherSkus,
      bulkSkus: otherBulkSkus,
      sharePct: otherSharePct,
      availableRatioPct,
      checkedOutRatioPct,
    },
  };
}

export function renderDashboardCharts() {
  if (typeof window.Chart === 'undefined') return;
  renderCategoryStockChart();
  renderLoanStatusChart();
}

/**
 * Chart 1: Stock Availability vs. Checked-Out by Category
 *  - Plots Top 10 individual categories by default so y-axis auto-scales cleanly
 *  - Optionally includes combined "Other" bar when state.dashboardChart.includeOtherInChart is ON
 *  - Truncates x-axis labels to ~24 chars with "…" while showing full name + exact stats on hover
 */
export function renderCategoryStockChart() {
  if (typeof window.Chart === 'undefined') return;
  const canvas = document.getElementById('chart-category-stock');
  const emptyEl = document.getElementById('chart-category-empty');
  if (!canvas) return;

  destroyChart('categoryStock');

  const summary = computeCategoryStockSummary(MAX_CATEGORY_BARS);

  if (summary.totalCategoryCount === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    canvas.classList.add('hidden');
    return;
  }

  const includeOther = Boolean(state.dashboardChart?.includeOtherInChart);
  const plotted = [...summary.top];
  if (includeOther && summary.otherCategories.length > 0) {
    plotted.push({
      category: `Other (${summary.otherTotals.categoryCount} categories)`,
      available: summary.otherTotals.available,
      checkedOut: summary.otherTotals.checkedOut,
      total: summary.otherTotals.total,
      skus: summary.otherTotals.skus,
      bulkSkus: summary.otherTotals.bulkSkus,
      isOtherBucket: true,
    });
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  canvas.classList.remove('hidden');

  const labels = plotted.map((entry) => entry.category);
  const availableSeries = plotted.map((entry) => entry.available);
  const checkedOutSeries = plotted.map((entry) => entry.checkedOut);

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
            title(items) {
              const idx = items[0]?.dataIndex;
              return plotted[idx]?.category || items[0]?.label || '';
            },
            label(ctx) {
              const val = Number(ctx.parsed?.y || 0);
              return ` ${ctx.dataset.label}: ${val.toLocaleString()}`;
            },
            afterBody(items) {
              const idx = items[0]?.dataIndex;
              const stats = plotted[idx];
              if (!stats) return '';
              const bulkNote = stats.bulkSkus > 0 ? ` · ${stats.bulkSkus} BULK` : '';
              return [
                `Total Units: ${stats.total.toLocaleString()}`,
                `SKUs: ${stats.skus.toLocaleString()}${bulkNote}`,
              ];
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
            autoSkip: false,
            callback(value) {
              const rawLabel = this.getLabelForValue(value);
              return truncateAxisLabel(rawLabel, AXIS_LABEL_MAX_CHARS);
            },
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
    'Pending Acknowledgement': '#FDE047',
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
