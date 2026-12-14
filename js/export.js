/**
 * RAI Inventory Web App — Admin Dashboard Report Exporter (SheetJS .xlsx + .csv)
 * ---------------------------------------------------------------------------
 * Exports a multi-sheet Excel workbook (`KPI Summary`, `Usable Inventory`,
 * `Broken Inventory`, `Borrow Logs`) via SheetJS CDN and 1-click UTF-8 BOM CSV
 * files for any active table.
 */

import { state, toYmd, getTodayMidnight, getEffectiveUser } from './state.js';

function getDateStamp() {
  return toYmd(getTodayMidnight());
}

function triggerFileDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    a.remove();
    URL.revokeObjectURL(url);
  }, 100);
}

function buildKpiSummaryRows() {
  const k = state.kpis;
  const user = getEffectiveUser();
  const generated = state.generated_at || new Date().toISOString();
  return [
    { Metric: 'Report Generated At', Value: generated },
    { Metric: 'Exported By', Value: user ? `${user.full_name} (${user.email})` : 'Admin' },
    { Metric: 'Total Usable Inventory SKUs', Value: k.total_items },
    { Metric: 'Pending Advisor Confirmation', Value: k.pending_advisor },
    { Metric: 'Pending Approval Queue', Value: k.pending_approval },
    { Metric: 'Waiting for Collection / Handover', Value: k.waiting_collection },
    { Metric: 'Active Loans', Value: k.active_loans },
    { Metric: 'Overdue Loans', Value: k.overdue_loans },
    { Metric: 'Returned by User (Awaiting Receipt)', Value: k.returned_by_user },
    { Metric: 'Pending Inspection', Value: k.pending_inspection },
    { Metric: 'Open Broken / Corrective Cases', Value: k.broken_open },
    { Metric: 'Items Expiring <= 30 Days', Value: k.expiring_soon },
    { Metric: 'Expired Items', Value: k.expired_items },
  ];
}

function mapInventoryRows(rows = state.inventory) {
  return rows.map((i) => ({
    item_id: i.item_id,
    name: i.name,
    category: i.category,
    brand: i.brand,
    location: i.location,
    detailed_loc: i.detailed_loc,
    is_bulk: i.is_bulk ? 'TRUE' : 'FALSE',
    public_total_qty: i.public_total_qty,
    public_available_qty: i.public_available_qty,
    reserved_total_qty: i.reserved_total_qty,
    reserved_available_qty: i.reserved_available_qty,
    expiry_date: i.expiry_date,
    low_stock_threshold: i.low_stock_threshold,
    requires_photo_proof: i.requires_photo_proof ? 'TRUE' : 'FALSE',
    item_status: i.item_status,
    photo_url: i.photo_url,
    notes: i.notes,
  }));
}

function mapBrokenRows(rows = state.broken_inventory) {
  return rows.map((b) => ({
    broken_id: b.broken_id,
    tx_id: b.tx_id,
    item_id: b.item_id,
    item_name: b.item_name || b.displayName || '',
    pool_type: b.pool_type,
    borrower_email: b.borrower_email,
    issue_type: b.issue_type,
    qty: b.qty,
    remaining_qty: b.remaining_qty,
    status: b.status,
    is_resolved: b.is_resolved ? 'TRUE' : 'FALSE',
    reported_at: b.reported_at,
    reported_by: b.reported_by,
    inspection_notes: b.inspection_notes,
    borrower_action: b.borrower_action,
    borrower_note: b.borrower_note,
    borrower_updated_at: b.borrower_updated_at,
    resolution_action: b.resolution_action,
    compensation_type: b.compensation_type,
    repair_vendor: b.repair_vendor,
    compensation_amount: b.compensation_amount,
    resolution_notes: b.resolution_notes,
    resolved_date: b.resolved_date || b.resolved_at,
    evidence_url: b.evidence_url || b.damage_photo_url,
  }));
}

function mapBorrowLogRows(rows = state.borrow_logs) {
  return rows.map((l) => ({
    tx_id: l.tx_id,
    batch_id: l.batch_id,
    item_id: l.item_id,
    item_name: l.item_name || l.displayName || '',
    borrower_email: l.borrower_email,
    pool_type: l.pool_type,
    requested_qty: l.requested_qty,
    approved_qty: l.approved_qty ?? '',
    requested_due_date: l.requested_due_date,
    approved_due_date: l.approved_due_date,
    advisor_email: l.advisor_email,
    advisor_status: l.advisor_status,
    status: l.effective_status || l.status,
    assigned_units: l.assigned_units,
    reviewed_by: l.reviewed_by,
    approval_notes: l.approval_notes,
    return_method: l.return_method,
    return_location: l.return_location,
    good_qty: l.good_qty ?? '',
    damaged_qty: l.damaged_qty ?? '',
    lost_qty: l.lost_qty ?? '',
    inspection_notes: l.inspection_notes,
    user_notes: l.user_notes,
    created_at: l.created_at,
  }));
}

/**
 * Exports a 4-sheet `.xlsx` workbook via SheetJS (`window.XLSX`).
 */
export function exportAdminWorkbookXlsx() {
  if (typeof window.XLSX === 'undefined') {
    throw new Error('SheetJS (XLSX) library failed to load. Check your internet connection or use CSV export.');
  }

  const XLSX = window.XLSX;
  const wb = XLSX.utils.book_new();

  const appendSheet = (name, rows) => {
    const safeRows = rows.length > 0 ? rows : [{ Info: 'No records available' }];
    const ws = XLSX.utils.json_to_sheet(safeRows);
    // Auto-size columns reasonably
    const keys = Object.keys(safeRows[0]);
    ws['!cols'] = keys.map((k) => ({
      wch: Math.min(40, Math.max(14, k.length + 4)),
    }));
    XLSX.utils.book_append_sheet(wb, ws, name);
  };

  appendSheet('KPI Summary', buildKpiSummaryRows());
  appendSheet('Usable Inventory', mapInventoryRows());
  appendSheet('Broken Inventory', mapBrokenRows());
  appendSheet('Borrow Logs', mapBorrowLogRows());

  XLSX.writeFile(wb, `RAI_Inventory_Report_${getDateStamp()}.xlsx`);
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Exports an array of plain objects as a UTF-8 BOM CSV file.
 */
export function exportObjectsToCsv(rows, filename) {
  if (!rows || rows.length === 0) {
    throw new Error('No rows available to export.');
  }
  const headers = Object.keys(rows[0]);
  const lines = [
    headers.map(escapeCsvCell).join(','),
    ...rows.map((r) => headers.map((h) => escapeCsvCell(r[h])).join(',')),
  ];
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], {
    type: 'text/csv;charset=utf-8;',
  });
  triggerFileDownload(blob, filename);
}

export function exportDatasetCsv(kind, customRows = null) {
  const stamp = getDateStamp();
  if (kind === 'inventory') {
    exportObjectsToCsv(mapInventoryRows(customRows || state.inventory), `RAI_Usable_Inventory_${stamp}.csv`);
  } else if (kind === 'broken') {
    exportObjectsToCsv(mapBrokenRows(customRows || state.broken_inventory), `RAI_Broken_Inventory_${stamp}.csv`);
  } else if (kind === 'borrow_logs') {
    exportObjectsToCsv(mapBorrowLogRows(customRows || state.borrow_logs), `RAI_Borrow_Logs_${stamp}.csv`);
  } else if (kind === 'kpis') {
    exportObjectsToCsv(buildKpiSummaryRows(), `RAI_KPI_Summary_${stamp}.csv`);
  } else {
    throw new Error(`Unknown export dataset: ${kind}`);
  }
}
