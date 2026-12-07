/**
 * RAI Inventory Web App — Chart.js Dashboard Visualizers
 * ---------------------------------------------------------------------------
 * Renders interactive charts with clean destroy/re-render lifecycle so data
 * refreshes and tab switches never leak canvases or produce ghost tooltips.
 */

import { state, parseNumber } from './state.js';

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

/**
 * Renders both dashboard analytics charts if their canvases are currently mounted.
 */
export function renderDashboardCharts() {
  if (typeof window.Chart === 'undefined') return;
  renderCategoryStockChart();
  renderLoanStatusChart();
}

/**
 * Chart 1: Stock Availability vs. Checked-Out / Unavailable by Category (Bar Chart)
 */
function renderCategoryStockChart() {
  const canvas = document.getElementById('chart-category-stock');
  const emptyEl = document.getElementById('chart-category-empty');
  if (!canvas) return;

  destroyChart('categoryStock');

  // Aggregate by category
  const buckets = new Map();
  state.inventory.forEach((item) => {
    const cat = item.category || 'Uncategorized';
    if (!buckets.has(cat)) {
      buckets.set(cat, { available: 0, checkedOut: 0, total: 0, items: 0 });
    }
    const b = buckets.get(cat);
    const total = Math.max(0, parseNumber(item.total_qty, 0));
    const avail = Math.max(0, Math.min(total, parseNumber(item.available_qty, 0)));
    const out = Math.max(0, total - avail);
    b.available += avail;
    b.checkedOut += out;
    b.total += total;
    b.items += 1;
  });

  const labels = Array.from(buckets.keys());
  if (labels.length === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    canvas.classList.add('hidden');
    return;
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  canvas.classList.remove('hidden');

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
          backgroundColor: '#F97316', // Primary Orange
          hoverBackgroundColor: '#EA580C',
          borderRadius: 6,
          maxBarThickness: 36,
        },
        {
          label: 'Checked Out / Unavailable',
          data: checkedOutSeries,
          backgroundColor: '#FCD34D', // Warm Amber
          hoverBackgroundColor: '#F59E0B',
          borderColor: '#F59E0B',
          borderWidth: 1,
          borderRadius: 6,
          maxBarThickness: 36,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index',
        intersect: false,
      },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            usePointStyle: true,
            pointStyle: 'rectRounded',
            boxWidth: 10,
            padding: 14,
            color: '#475569',
            font: {
              family: "'Plus Jakarta Sans', system-ui, sans-serif",
              size: 12,
              weight: '600',
            },
          },
        },
        tooltip: {
          backgroundColor: '#0F172A',
          titleColor: '#FFFFFF',
          bodyColor: '#E2E8F0',
          padding: 10,
          cornerRadius: 8,
          callbacks: {
            afterBody(items) {
              const cat = items[0]?.label;
              const stats = buckets.get(cat);
              if (!stats) return '';
              return `Total Capacity: ${stats.total} units (${stats.items} SKUs)`;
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
          ticks: {
            precision: 0,
            color: '#64748B',
            font: { size: 11 },
          },
          grid: {
            color: '#F1F5F9',
          },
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

  const statusOrder = ['Active', 'Pending', 'Overdue', 'Disputed', 'Returned'];
  const palette = {
    Active: '#F97316',   // Primary Orange
    Pending: '#F59E0B',  // Amber
    Overdue: '#EF4444',  // Red
    Disputed: '#8B5CF6', // Violet (clearly distinct from Overdue)
    Returned: '#10B981', // Emerald
  };

  const counts = {
    Active: 0,
    Pending: 0,
    Overdue: 0,
    Disputed: 0,
    Returned: 0,
  };

  state.borrow_logs.forEach((log) => {
    const status = log.status;
    if (Object.prototype.hasOwnProperty.call(counts, status)) {
      counts[status] += 1;
    } else {
      counts[status] = (counts[status] || 0) + 1;
    }
  });

  const totalLoans = state.borrow_logs.length;
  if (totalBadge) {
    totalBadge.textContent = `${totalLoans} total`;
  }

  const activeStatuses = statusOrder.filter((s) => counts[s] > 0);
  if (totalLoans === 0 || activeStatuses.length === 0) {
    if (emptyEl) emptyEl.classList.remove('hidden');
    canvas.classList.add('hidden');
    return;
  }

  if (emptyEl) emptyEl.classList.add('hidden');
  canvas.classList.remove('hidden');

  const chart = new window.Chart(canvas.getContext('2d'), {
    type: 'doughnut',
    data: {
      labels: activeStatuses,
      datasets: [
        {
          data: activeStatuses.map((s) => counts[s]),
          backgroundColor: activeStatuses.map((s) => palette[s] || '#94A3B8'),
          borderColor: '#FFFFFF',
          borderWidth: 3,
          hoverOffset: 6,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '64%',
      plugins: {
        legend: {
          position: 'bottom',
          labels: {
            usePointStyle: true,
            pointStyle: 'circle',
            padding: 14,
            color: '#475569',
            font: {
              family: "'Plus Jakarta Sans', system-ui, sans-serif",
              size: 12,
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
