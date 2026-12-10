/**
 * RAI Inventory Web App — Central Client Store & v3 Domain Helpers
 * ---------------------------------------------------------------------------
 * Manages normalized v3 state (Usable Inventory with Public/Reserved split &
 * Bulk items, 10-stage Borrow Logs, Broken Inventory, Corrective Logic,
 * 4-role permissions via effective_user.role, date/expiry math, and XSS guards).
 */

export const ROLES = Object.freeze({
  ADMIN: 'Admin',
  SUPERVISOR: 'Supervisor',
  LECTURER: 'Lecturer',
  STUDENT: 'Student',
});

export const TEN_STAGE_STATUSES = Object.freeze([
  'Pending Advisor',
  'Pending Approval',
  'Waiting for Collection',
  'Active',
  'Overdue',
  'Returned by User',
  'Pending Inspection',
  'Pending Corrective Action',
  'Cleared & Restocked',
  'Cleared - Resolved',
]);

export const CATALOG_PAGE_SIZE = 30;

export const state = {
  // Backend snapshot data (Apps Script v3)
  generated_at: null,
  kpis: {
    total_items: 0,
    pending_advisor: 0,
    pending_approval: 0,
    waiting_collection: 0,
    active_loans: 0,
    overdue_loans: 0,
    returned_by_user: 0,
    pending_inspection: 0,
    open_broken: 0,
    expiring_soon: 0,
    expired_items: 0,
  },
  inventory: [],
  broken_inventory: [],
  borrow_logs: [],
  users: [],
  corrective_logic: [],
  public_config: {
    allowed_email_domain: 'rai.edu',
    default_loan_days: 7,
    llm_enabled: false,
  },

  // Runtime auth configuration (from Sheet Config tab via ?action=auth_config)
  authConfig: {
    loaded: false,
    require_auth: false,
    demo_mode: true,
    google_client_id: '',
    allowed_email_domain: 'rai.edu',
  },

  // Runtime & connection state
  isLoading: true,
  isSyncing: false,
  isPreviewMode: false,
  apiOnline: null,
  lastError: null,

  // Auth & Effective Persona
  authUser: null,      // Real Google-authenticated account
  effectiveUser: null, // Authoritative active user (from backend effective_user)
  activeUser: null,    // Alias kept synchronized with effectiveUser
  actAsEmail: '',      // Selected demo persona email sent as act_as_email in demo_mode

  // Navigation: 'dashboard' | 'inventory' | 'loans' | 'approvals' | 'operations' | 'broken'
  activeTab: 'dashboard',

  // Catalog filters & pagination (30 items/page for 886+ items)
  inventoryFilters: {
    search: '',
    category: 'all',
    location: 'all',
    pool: 'all',    // 'all' | 'Public' | 'Reserved' | 'bulk'
    status: 'all',  // 'all' | 'available' | 'low_stock' | 'expiring' | 'expired'
    page: 1,
  },

  // My Requests & Loans filters
  loansFilters: {
    search: '',
    status: 'all',
  },

  // Stage 2 Approval Console state
  approvalsFilters: {
    search: '',
    advisorFilter: 'all', // 'all' | 'Pending' | 'Approved' | 'Not Required'
    selectedTxIds: [],    // Checked rows for Bulk Approve / Bulk Reject
  },

  // Admin Operations sub-tab & search
  operationsFilters: {
    subtab: 'handover', // 'handover' | 'returns' | 'inspection' | 'ledger'
    search: '',
    status: 'all',
  },

  // Broken Inventory & Corrective Sessions filters
  brokenFilters: {
    search: '',
    status: 'open', // 'all' | 'open' | 'resolved'
    issueType: 'all', // 'all' | 'Damaged' | 'Lost'
  },

  // AI Assistant drawer
  ai: {
    isOpen: false,
    isSending: false,
    offlineDetected: false,
    messages: [],
  },
};

/* =========================================================================
 * Security & Formatting Utilities
 * ========================================================================= */

export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return '';
}

export function extractDriveFileId(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  const patterns = [
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/uc\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
    /drive\.google\.com\/thumbnail\?(?:[^#]*&)?id=([a-zA-Z0-9_-]+)/i,
  ];
  for (const regex of patterns) {
    const match = trimmed.match(regex);
    if (match && match[1]) return match[1];
  }
  return null;
}

export function getDisplayImageUrl(url, width = 800) {
  const safe = sanitizeUrl(url);
  if (!safe) return '';
  const driveId = extractDriveFileId(safe);
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w${width}`;
  }
  return safe;
}

export function parseBool(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    const normalized = val.trim().toLowerCase();
    return normalized === 'true' || normalized === 'yes' || normalized === '1';
  }
  return false;
}

export function parseNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const num = Number(val);
  return Number.isFinite(num) ? num : fallback;
}

/* =========================================================================
 * Timezone-Safe Date & Expiry Math
 * ========================================================================= */

export function getTodayMidnight() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function parseDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const str = String(value).trim();
  if (!str) return null;

  const ymdMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    return new Date(Number(ymdMatch[1]), Number(ymdMatch[2]) - 1, Number(ymdMatch[3]));
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

export function toYmd(date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function daysUntil(dateValue) {
  const target = parseDateOnly(dateValue);
  if (!target) return null;
  const today = getTodayMidnight();
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

export function formatDateShort(value) {
  const date = parseDateOnly(value);
  if (!date) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatDateTime(value) {
  if (!value) return '—';
  const str = String(value).trim();
  if (!str) return '—';
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return formatDateShort(str);
  }
  const parsed = new Date(str.replace(' ', 'T'));
  if (Number.isNaN(parsed.getTime())) return str;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getDefaultDueDate() {
  const days = Math.max(1, parseNumber(state.public_config?.default_loan_days, 7));
  const d = getTodayMidnight();
  d.setDate(d.getDate() + days);
  return toYmd(d);
}

/* =========================================================================
 * 4-Role Permission Matrix (Reads from effective_user.role)
 * ========================================================================= */

export function getEffectiveUser() {
  return state.effectiveUser || state.activeUser || state.authUser || null;
}

export function getEffectiveRole() {
  return String(getEffectiveUser()?.role || ROLES.STUDENT).trim();
}

export function isAdmin() {
  return getEffectiveRole().toLowerCase() === 'admin';
}

export function isSupervisor() {
  return getEffectiveRole().toLowerCase() === 'supervisor';
}

export function isLecturer() {
  return getEffectiveRole().toLowerCase() === 'lecturer';
}

export function isStudent() {
  return !isAdmin() && !isSupervisor() && !isLecturer();
}

export function canApproveRequests() {
  return isAdmin() || isSupervisor();
}

export function canSeeReservedPool() {
  return isAdmin() || isSupervisor() || isLecturer();
}

export function canBorrowFromReserved() {
  return isAdmin() || isSupervisor() || isLecturer();
}

export function canViewBrokenInventory() {
  return isAdmin() || isSupervisor();
}

export function canManageStock() {
  return isAdmin();
}

export function canOperateAdminQueues() {
  return isAdmin();
}

export function getUserIdField(user) {
  if (!user) return '';
  return (
    user.student_or_staff_id ||
    user.student_id ||
    user.staff_id ||
    user.member_id ||
    user.id ||
    ''
  );
}

/* =========================================================================
 * Inventory Domain Logic (Bulk, Public/Reserved Split, Expiry)
 * ========================================================================= */

export function getExpiryInfo(item) {
  const statusStr = String(item?.item_status || item?.condition_status || '').toLowerCase();
  const isStatusExpired = statusStr.includes('expired');
  const days = daysUntil(item?.expiry_date);

  if (isStatusExpired || (days !== null && days < 0)) {
    const overdueDays = days !== null && days < 0 ? Math.abs(days) : null;
    return {
      state: 'expired',
      days,
      label: overdueDays !== null ? `Expired ${overdueDays}d ago` : 'Expired',
      shortLabel: 'Expired',
    };
  }
  if (days !== null && days <= 7) {
    return {
      state: 'expiring_7d',
      days,
      label: days === 0 ? 'Expires today' : `Expires in ${days}d (Urgent)`,
      shortLabel: days === 0 ? 'Today' : `${days}d left`,
    };
  }
  if (days !== null && days <= 30) {
    return {
      state: 'expiring_30d',
      days,
      label: `Expires in ${days}d`,
      shortLabel: `${days}d left`,
    };
  }
  if (days !== null) {
    return {
      state: 'valid',
      days,
      label: `Exp. ${formatDateShort(item.expiry_date)}`,
      shortLabel: formatDateShort(item.expiry_date),
    };
  }
  return { state: 'none', days: null, label: 'No expiry', shortLabel: '—' };
}

export function isItemInactive(item) {
  const s = String(item?.item_status || '').toLowerCase();
  return s.includes('inactive') || s.includes('retired') || s.includes('do not issue') || s.includes('discontinued');
}

export function getVisibleStockCounts(item, includeReserved = canSeeReservedPool()) {
  const pubTotal = parseNumber(item?.public_total_qty, 0);
  const pubAvail = parseNumber(item?.public_available_qty, 0);
  const resTotal = includeReserved ? parseNumber(item?.reserved_total_qty, 0) : 0;
  const resAvail = includeReserved ? parseNumber(item?.reserved_available_qty, 0) : 0;
  return {
    public_total_qty: pubTotal,
    public_available_qty: pubAvail,
    reserved_total_qty: resTotal,
    reserved_available_qty: resAvail,
    total_qty: pubTotal + resTotal,
    available_qty: pubAvail + resAvail,
  };
}

export function getStockStatus(item, includeReserved = canSeeReservedPool()) {
  const expiry = getExpiryInfo(item);
  if (expiry.state === 'expired') return 'expired';
  if (isItemInactive(item)) return 'inactive';
  if (item?.is_bulk) return 'bulk';

  const counts = getVisibleStockCounts(item, includeReserved);
  const threshold = parseNumber(item?.low_stock_threshold, 1);

  if (counts.available_qty <= 0) return 'out_of_stock';
  if (counts.available_qty <= threshold) return 'low_stock';
  return 'available';
}

export function getSelectablePoolsForItem(item) {
  const pools = [];
  const allowReserved = canBorrowFromReserved();

  if (item?.is_bulk) {
    pools.push('Public');
    if (allowReserved && (item.reserved_total_qty > 0 || item.reserved_available_qty > 0)) {
      pools.push('Reserved');
    }
    return pools;
  }

  if (parseNumber(item?.public_available_qty, 0) > 0) {
    pools.push('Public');
  }
  if (allowReserved && parseNumber(item?.reserved_available_qty, 0) > 0) {
    pools.push('Reserved');
  }
  return pools;
}

export function checkItemCartEligibility(item, user = getEffectiveUser()) {
  const reasons = [];
  if (!user) {
    reasons.push('Sign in or select an active account to request equipment.');
  } else if (String(user.standing || 'Good').trim() !== 'Good') {
    reasons.push(
      `Account standing is "${user.standing}". Borrowing is blocked until cleared by an Admin.`
    );
  }

  const expiry = getExpiryInfo(item);
  if (expiry.state === 'expired') {
    reasons.push('Item is expired and flagged Do Not Issue.');
  }

  if (isItemInactive(item)) {
    reasons.push(`Item status is "${item.item_status}" and cannot be borrowed.`);
  }

  const pools = getSelectablePoolsForItem(item);
  if (!item?.is_bulk && pools.length === 0) {
    reasons.push(
      canBorrowFromReserved()
        ? 'No units currently available in Public or Reserved pools.'
        : 'No units currently available in the Public pool.'
    );
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    pools,
  };
}

/* =========================================================================
 * Snapshot Normalization (Apps Script v3 Response)
 * ========================================================================= */

function normalizeUserRecord(row) {
  if (!row) return null;
  const email = String(row.email || '').trim();
  return {
    ...row,
    email,
    full_name: String(row.full_name || row.name || email).trim(),
    student_or_staff_id: String(getUserIdField(row)).trim(),
    role: String(row.role || ROLES.STUDENT).trim(),
    standing: String(row.standing || 'Good').trim(),
    picture: String(row.picture || '').trim(),
  };
}

export function normalizeSnapshot(data) {
  // 1. Inventory (Usable Inventory — Public/Reserved split + Bulk + Location)
  const inventory = (data.inventory || []).map((row) => {
    const hasSplit =
      row.public_total_qty !== undefined ||
      row.public_available_qty !== undefined ||
      row.reserved_total_qty !== undefined ||
      row.reserved_available_qty !== undefined;

    const pubTotal = hasSplit
      ? parseNumber(row.public_total_qty, 0)
      : parseNumber(row.total_qty, 0);
    const pubAvail = hasSplit
      ? parseNumber(row.public_available_qty, 0)
      : parseNumber(row.available_qty, 0);
    const resTotal = parseNumber(row.reserved_total_qty, 0);
    const resAvail = parseNumber(row.reserved_available_qty, 0);

    return {
      ...row,
      item_id: String(row.item_id || '').trim(),
      name: String(row.name || '').trim(),
      category: String(row.category || 'Uncategorized').trim(),
      brand: String(row.brand || '').trim(),
      location: String(row.location || '').trim(),
      detailed_loc: String(row.detailed_loc || row.location_bin || '').trim(),
      is_bulk: parseBool(row.is_bulk),
      public_total_qty: pubTotal,
      public_available_qty: pubAvail,
      reserved_total_qty: resTotal,
      reserved_available_qty: resAvail,
      total_qty: pubTotal + resTotal,
      available_qty: pubAvail + resAvail,
      low_stock_threshold: parseNumber(row.low_stock_threshold, 1),
      expiry_date: row.expiry_date
        ? toYmd(parseDateOnly(row.expiry_date)) || String(row.expiry_date)
        : '',
      requires_photo_proof: parseBool(row.requires_photo_proof),
      item_status: String(row.item_status || row.condition_status || 'Active').trim(),
      photo_url: String(row.photo_url || '').trim(),
      notes: String(row.notes || '').trim(),
    };
  });

  // 2. Users
  const users = (data.users || []).map(normalizeUserRecord).filter(Boolean);

  // 3. Borrow Logs (10-stage workflow)
  const borrow_logs = (data.borrow_logs || []).map((row) => {
    const reqQty = parseNumber(row.requested_qty ?? row.qty, 1);
    const rawAppQty =
      row.approved_qty !== undefined && row.approved_qty !== '' && row.approved_qty !== null
        ? parseNumber(row.approved_qty, reqQty)
        : null;
    const reqDue = row.requested_due_date || row.due_date || '';
    const appDue = row.approved_due_date || '';
    const effectiveDue = appDue || reqDue;
    const advisorEmail = String(row.advisor_email || '').trim();
    const rawAdvisorStatus = String(row.advisor_status || '').trim();
    const advisorStatus = rawAdvisorStatus || (advisorEmail ? 'Pending' : 'Not Required');

    return {
      ...row,
      tx_id: String(row.tx_id || '').trim(),
      batch_id: String(row.batch_id || row.tx_id || '').trim(),
      item_id: String(row.item_id || '').trim(),
      item_name: String(row.item_name || '').trim(),
      borrower_email: String(row.borrower_email || '').trim(),
      borrower_name: String(row.borrower_name || '').trim(),
      pool_type: String(row.pool_type || 'Public').trim(),
      requested_qty: reqQty,
      approved_qty: rawAppQty,
      qty: rawAppQty !== null ? rawAppQty : reqQty,
      requested_due_date: reqDue ? toYmd(parseDateOnly(reqDue)) || String(reqDue) : '',
      approved_due_date: appDue ? toYmd(parseDateOnly(appDue)) || String(appDue) : '',
      due_date: effectiveDue ? toYmd(parseDateOnly(effectiveDue)) || String(effectiveDue) : '',
      advisor_email: advisorEmail,
      advisor_status: advisorStatus,
      status: String(row.status || 'Pending Approval').trim(),
      created_at: String(row.created_at || row.requested_at || row.checkout_time || '').trim(),
      reviewed_by: String(row.reviewed_by || row.approved_by || '').trim(),
      reviewed_at: String(row.reviewed_at || '').trim(),
      approval_notes: String(row.approval_notes || '').trim(),
      assigned_units: String(row.assigned_units || '').trim(),
      handover_by: String(row.handover_by || '').trim(),
      handover_at: String(row.handover_at || '').trim(),
      handover_photo_url: String(row.handover_photo_url || row.checkout_photo_url || '').trim(),
      return_method: String(row.return_method || '').trim(),
      return_photo_url: String(row.return_photo_url || '').trim(),
      return_location: String(row.return_location || '').trim(),
      return_user_note: String(row.return_user_note || '').trim(),
      return_admin_note: String(row.return_admin_note || '').trim(),
      return_time: String(row.return_time || row.returned_at || '').trim(),
      good_qty: row.good_qty !== undefined && row.good_qty !== '' ? parseNumber(row.good_qty, 0) : null,
      damaged_qty: row.damaged_qty !== undefined && row.damaged_qty !== '' ? parseNumber(row.damaged_qty, 0) : null,
      lost_qty: row.lost_qty !== undefined && row.lost_qty !== '' ? parseNumber(row.lost_qty, 0) : null,
      inspection_notes: String(row.inspection_notes || '').trim(),
      damage_photo_url: String(row.damage_photo_url || '').trim(),
      user_notes: String(row.user_notes || row.notes || '').trim(),
    };
  });

  // 4. Broken Inventory (Stage 9/10 Corrective Sessions)
  const broken_inventory = (data.broken_inventory || []).map((row) => {
    const qty = parseNumber(row.qty ?? row.broken_qty ?? row.damaged_qty, 1);
    const remaining =
      row.remaining_qty !== undefined && row.remaining_qty !== ''
        ? parseNumber(row.remaining_qty, qty)
        : qty;
    return {
      ...row,
      broken_id: String(row.broken_id || row.id || '').trim(),
      tx_id: String(row.tx_id || '').trim(),
      item_id: String(row.item_id || '').trim(),
      item_name: String(row.item_name || '').trim(),
      pool_type: String(row.pool_type || 'Public').trim(),
      borrower_email: String(row.borrower_email || '').trim(),
      issue_type: String(row.issue_type || 'Damaged').trim(), // 'Damaged' | 'Lost'
      qty,
      remaining_qty: remaining,
      status: String(row.status || 'Open').trim(),
      reported_at: String(row.reported_at || row.created_at || '').trim(),
      reported_by: String(row.reported_by || '').trim(),
      damage_photo_url: String(row.damage_photo_url || row.evidence_url || '').trim(),
      inspection_notes: String(row.inspection_notes || row.notes || '').trim(),
      resolution_action: String(row.resolution_action || '').trim(),
      compensation_type: String(row.compensation_type || '').trim(),
      repair_vendor: String(row.repair_vendor || '').trim(),
      compensation_amount:
        row.compensation_amount !== undefined && row.compensation_amount !== ''
          ? parseNumber(row.compensation_amount, 0)
          : '',
      resolution_notes: String(row.resolution_notes || '').trim(),
      resolved_at: String(row.resolved_at || '').trim(),
      resolved_by: String(row.resolved_by || '').trim(),
      evidence_url: String(row.evidence_url || '').trim(),
    };
  });

  // 5. Public config & Demo Mode synchronization
  const public_config = {
    allowed_email_domain: String(
      data.public_config?.allowed_email_domain ??
        state.authConfig.allowed_email_domain ??
        'rai.edu'
    ),
    default_loan_days: parseNumber(data.public_config?.default_loan_days, 7),
    llm_enabled: parseBool(data.public_config?.llm_enabled),
  };

  if (data.demo_mode !== undefined) {
    state.authConfig.demo_mode = parseBool(data.demo_mode);
  } else if (data.public_config?.demo_mode !== undefined) {
    state.authConfig.demo_mode = parseBool(data.public_config.demo_mode);
  }
  if (data.public_config?.require_auth !== undefined) {
    state.authConfig.require_auth = parseBool(data.public_config.require_auth);
  }
  if (data.public_config?.allowed_email_domain !== undefined) {
    state.authConfig.allowed_email_domain = String(data.public_config.allowed_email_domain || '').trim();
  }

  // 6. KPIs with safe fallback computation
  const expiringSoonCount = inventory.filter((i) => {
    const ex = getExpiryInfo(i);
    return ex.state === 'expiring_7d' || ex.state === 'expiring_30d';
  }).length;
  const expiredCount = inventory.filter((i) => getExpiryInfo(i).state === 'expired').length;
  const openBrokenCount = broken_inventory.filter((b) => !isBrokenResolved(b)).length;

  const rawKpis = data.kpis || {};
  const kpis = {
    total_items: parseNumber(rawKpis.total_items, inventory.length),
    pending_advisor: parseNumber(
      rawKpis.pending_advisor,
      borrow_logs.filter((l) => l.status === 'Pending Advisor').length
    ),
    pending_approval: parseNumber(
      rawKpis.pending_approval ?? rawKpis.pending_requests,
      borrow_logs.filter((l) => l.status === 'Pending Approval').length
    ),
    waiting_collection: parseNumber(
      rawKpis.waiting_collection,
      borrow_logs.filter((l) => l.status === 'Waiting for Collection').length
    ),
    active_loans: parseNumber(
      rawKpis.active_loans,
      borrow_logs.filter((l) => l.status === 'Active').length
    ),
    overdue_loans: parseNumber(
      rawKpis.overdue_loans,
      borrow_logs.filter((l) => l.status === 'Overdue').length
    ),
    returned_by_user: parseNumber(
      rawKpis.returned_by_user,
      borrow_logs.filter((l) => l.status === 'Returned by User').length
    ),
    pending_inspection: parseNumber(
      rawKpis.pending_inspection,
      borrow_logs.filter((l) => l.status === 'Pending Inspection').length
    ),
    open_broken: parseNumber(
      rawKpis.open_broken ?? rawKpis.open_broken_cases ?? rawKpis.pending_corrective,
      openBrokenCount
    ),
    expiring_soon: parseNumber(rawKpis.expiring_soon, expiringSoonCount),
    expired_items: parseNumber(rawKpis.expired_items, expiredCount),
  };

  state.generated_at = data.generated_at || new Date().toISOString();
  state.inventory = inventory;
  state.broken_inventory = broken_inventory;
  state.borrow_logs = borrow_logs;
  state.users = users;
  state.corrective_logic = Array.isArray(data.corrective_logic) ? data.corrective_logic : [];
  state.kpis = kpis;
  state.public_config = public_config;

  // 7. Synchronize auth_user & effective_user from backend response
  if (data.auth_user && data.auth_user.email) {
    const normAuth = normalizeUserRecord(data.auth_user);
    state.authUser = {
      ...normAuth,
      picture: normAuth.picture || state.authUser?.picture || '',
    };
  }

  if (data.effective_user && data.effective_user.email) {
    const normEff = normalizeUserRecord(data.effective_user);
    const sameAsAuth =
      state.authUser &&
      normEff.email.toLowerCase() === state.authUser.email.toLowerCase();
    state.effectiveUser = {
      ...normEff,
      picture: normEff.picture || (sameAsAuth ? state.authUser.picture : ''),
    };
    state.activeUser = state.effectiveUser;
    if (state.authConfig.demo_mode) {
      state.actAsEmail = state.effectiveUser.email;
    }
  } else if (!state.authConfig.demo_mode && state.authUser) {
    const matched = getUserByEmail(state.authUser.email);
    state.effectiveUser = matched
      ? { ...matched, ...state.authUser, role: matched.role || state.authUser.role, standing: matched.standing || state.authUser.standing }
      : state.authUser;
    state.activeUser = state.effectiveUser;
  } else if (state.effectiveUser?.email) {
    const refreshed = getUserByEmail(state.effectiveUser.email);
    if (refreshed) {
      state.effectiveUser = {
        ...refreshed,
        picture:
          state.authUser && refreshed.email.toLowerCase() === state.authUser.email.toLowerCase()
            ? state.authUser.picture || ''
            : '',
      };
      state.activeUser = state.effectiveUser;
    }
  }
}

/* =========================================================================
 * Relational Lookups & Enriched Views
 * ========================================================================= */

export function getItemById(itemId) {
  if (!itemId) return null;
  const needle = String(itemId).trim().toLowerCase();
  return state.inventory.find((i) => i.item_id.toLowerCase() === needle) || null;
}

export function getUserByEmail(email) {
  if (!email) return null;
  const needle = String(email).trim().toLowerCase();
  return state.users.find((u) => u.email.toLowerCase() === needle) || null;
}

export function getLoanById(txId) {
  if (!txId) return null;
  const needle = String(txId).trim().toLowerCase();
  return state.borrow_logs.find((l) => l.tx_id.toLowerCase() === needle) || null;
}

export function getBrokenById(brokenId) {
  if (!brokenId) return null;
  const needle = String(brokenId).trim().toLowerCase();
  return state.broken_inventory.find((b) => b.broken_id.toLowerCase() === needle) || null;
}

export function isBrokenResolved(row) {
  const s = String(row?.status || '').toLowerCase();
  return (
    s.includes('resolved') ||
    s.includes('restocked') ||
    s.includes('written off') ||
    s.includes('write-off') ||
    s.includes('closed') ||
    s.includes('cleared') ||
    (row?.remaining_qty !== undefined && parseNumber(row.remaining_qty, 1) <= 0 && Boolean(row?.resolved_at))
  );
}

export function isLoanEditable(loan) {
  return loan?.status === 'Pending Advisor' || loan?.status === 'Pending Approval';
}

export function isLoanCancellable(loan) {
  return (
    loan?.status === 'Pending Advisor' ||
    loan?.status === 'Pending Approval' ||
    loan?.status === 'Waiting for Collection'
  );
}

export function isLoanUserReturnable(loan) {
  return loan?.status === 'Active' || loan?.status === 'Overdue';
}

export function getEnrichedLoans() {
  return state.borrow_logs.map((loan) => {
    const item = getItemById(loan.item_id);
    const borrower = getUserByEmail(loan.borrower_email);
    const reviewer = getUserByEmail(loan.reviewed_by);
    const daysLeft = daysUntil(loan.due_date);

    let dueState = 'normal';
    let dueLabel = loan.due_date ? formatDateShort(loan.due_date) : '—';

    if (loan.status === 'Cleared & Restocked' || loan.status === 'Cleared - Resolved') {
      dueState = 'cleared';
      dueLabel = loan.return_time ? `Returned ${formatDateShort(loan.return_time)}` : 'Cleared';
    } else if (loan.status === 'Rejected' || loan.status === 'Cancelled') {
      dueState = 'closed';
      dueLabel = loan.status;
    } else if (loan.status === 'Pending Corrective Action') {
      dueState = 'corrective';
      dueLabel = 'In Corrective Action';
    } else if (loan.status === 'Returned by User' || loan.status === 'Pending Inspection') {
      dueState = 'inspection';
      dueLabel = loan.status;
    } else if (loan.status === 'Overdue' || (loan.status === 'Active' && daysLeft !== null && daysLeft < 0)) {
      dueState = 'overdue';
      const od = daysLeft !== null && daysLeft < 0 ? Math.abs(daysLeft) : 1;
      dueLabel = `Overdue by ${od}d`;
    } else if (loan.status === 'Active' && daysLeft === 0) {
      dueState = 'due_today';
      dueLabel = 'Due Today';
    } else if (loan.status === 'Active' && daysLeft === 1) {
      dueState = 'due_tomorrow';
      dueLabel = 'Due Tomorrow (24h)';
    } else if (loan.status === 'Active' && daysLeft !== null && daysLeft > 1) {
      dueState = 'normal';
      dueLabel = `Due in ${daysLeft}d`;
    } else if (loan.status === 'Waiting for Collection') {
      dueState = 'collection';
      dueLabel = 'Ready for Pickup';
    } else if (loan.status === 'Pending Advisor' || loan.status === 'Pending Approval') {
      dueState = 'pending';
      dueLabel = loan.due_date ? `Req. due ${formatDateShort(loan.due_date)}` : loan.status;
    }

    return {
      ...loan,
      item,
      displayName: item?.name || loan.item_name || loan.item_id,
      borrower,
      borrowerDisplayName: borrower?.full_name || loan.borrower_name || loan.borrower_email,
      reviewer,
      daysLeft,
      dueState,
      dueLabel,
    };
  });
}

export function getEnrichedBrokenInventory() {
  return state.broken_inventory.map((row) => {
    const item = getItemById(row.item_id);
    const loan = getLoanById(row.tx_id);
    const borrower = getUserByEmail(row.borrower_email || loan?.borrower_email);
    const resolved = isBrokenResolved(row);
    return {
      ...row,
      item,
      loan,
      borrower,
      displayName: item?.name || row.item_name || row.item_id,
      borrowerDisplayName: borrower?.full_name || row.borrower_email || '—',
      resolved,
    };
  });
}

/**
 * Computes prioritized actionable alerts for the Dashboard tailored to the active role.
 */
export function getActionableAlerts() {
  const alerts = [];
  const enrichedLoans = getEnrichedLoans();
  const me = getEffectiveUser();
  const myEmail = me?.email?.toLowerCase() || '';
  const admin = isAdmin();
  const approver = canApproveRequests();

  // Overdue loans (all for Admin/Supervisor, own for Lecturer/Student)
  enrichedLoans
    .filter(
      (l) =>
        (l.status === 'Overdue' || (l.status === 'Active' && l.daysLeft !== null && l.daysLeft < 0)) &&
        (approver || l.borrower_email.toLowerCase() === myEmail)
    )
    .slice(0, 8)
    .forEach((loan) => {
      alerts.push({
        urgency: 'critical',
        category: 'Overdue Loan',
        title: `${loan.displayName} (${loan.tx_id})`,
        detail: `${loan.borrowerDisplayName} · Qty ${loan.qty} (${loan.pool_type}) · ${loan.dueLabel}`,
        actionLabel: admin ? 'Open Operations' : 'View Loan',
        actionType: admin ? 'goto_ops_returns' : 'goto_loan',
        targetId: loan.tx_id,
      });
    });

  // Admin: Pending Inspection & Returned by User
  if (admin) {
    const returnedCount = enrichedLoans.filter((l) => l.status === 'Returned by User').length;
    if (returnedCount > 0) {
      alerts.push({
        urgency: 'urgent',
        category: 'Stage 7 · Confirm Receipt',
        title: `${returnedCount} user return${returnedCount > 1 ? 's' : ''} awaiting receipt confirmation`,
        detail: 'Verify returned photos & shelf locations to advance items to inspection.',
        actionLabel: 'Confirm Returns',
        actionType: 'goto_ops_returns',
        targetId: '',
      });
    }

    const inspectCount = enrichedLoans.filter((l) => l.status === 'Pending Inspection').length;
    if (inspectCount > 0) {
      alerts.push({
        urgency: 'urgent',
        category: 'Stage 8 · Inspection',
        title: `${inspectCount} returned loan${inspectCount > 1 ? 's' : ''} pending physical inspection`,
        detail: 'Split approved quantity into Good, Damaged, and Lost units.',
        actionLabel: 'Inspect Queue',
        actionType: 'goto_ops_inspection',
        targetId: '',
      });
    }

    const handoverCount = enrichedLoans.filter((l) => l.status === 'Waiting for Collection').length;
    if (handoverCount > 0) {
      alerts.push({
        urgency: 'warning',
        category: 'Stage 3 · Handover',
        title: `${handoverCount} approved item${handoverCount > 1 ? 's' : ''} waiting for physical pickup`,
        detail: 'Assign unit serials & confirm handover when borrower arrives.',
        actionLabel: 'Handover Queue',
        actionType: 'goto_ops_handover',
        targetId: '',
      });
    }
  }

  // Admin & Supervisor: Stage 2 Approval Queue & Broken Inventory
  if (approver) {
    const pendingAppCount = enrichedLoans.filter((l) => l.status === 'Pending Approval').length;
    const pendingAdvCount = enrichedLoans.filter((l) => l.status === 'Pending Advisor').length;
    if (pendingAppCount > 0 || pendingAdvCount > 0) {
      alerts.push({
        urgency: 'warning',
        category: 'Stage 2 · Approvals',
        title: `${pendingAppCount} ready for approval${pendingAdvCount > 0 ? ` (${pendingAdvCount} pending advisor)` : ''}`,
        detail: 'Review batches selectively or approve/reject in bulk.',
        actionLabel: 'Open Approvals',
        actionType: 'goto_approvals',
        targetId: '',
      });
    }

    const openBroken = getEnrichedBrokenInventory().filter((b) => !b.resolved);
    if (openBroken.length > 0) {
      alerts.push({
        urgency: 'critical',
        category: 'Stage 9/10 · Corrective',
        title: `${openBroken.length} open broken/lost case${openBroken.length > 1 ? 's' : ''} requiring corrective action`,
        detail: openBroken
          .slice(0, 2)
          .map((b) => `${b.broken_id}: ${b.displayName} (${b.issue_type} ×${b.remaining_qty})`)
          .join(' · '),
        actionLabel: admin ? 'Resolve Cases' : 'View Broken Log',
        actionType: 'goto_broken',
        targetId: '',
      });
    }
  }

  // Due Soon (24h) for user's own loans or all for approvers
  enrichedLoans
    .filter(
      (l) =>
        l.status === 'Active' &&
        (l.dueState === 'due_today' || l.dueState === 'due_tomorrow') &&
        (approver || l.borrower_email.toLowerCase() === myEmail)
    )
    .slice(0, 5)
    .forEach((loan) => {
      alerts.push({
        urgency: 'urgent',
        category: 'Due Soon (24h)',
        title: `${loan.displayName} (${loan.tx_id})`,
        detail: `${loan.borrowerDisplayName} · ${loan.dueLabel}`,
        actionLabel: 'View Loan',
        actionType: 'goto_loan',
        targetId: loan.tx_id,
      });
    });

  // Expiry warnings (cap to top urgent items so 886+ catalog stays concise)
  const expiredItems = state.inventory.filter((i) => getExpiryInfo(i).state === 'expired');
  if (expiredItems.length > 0) {
    alerts.push({
      urgency: 'critical',
      category: 'Expired Stock',
      title: `${expiredItems.length} expired item${expiredItems.length > 1 ? 's' : ''} flagged Do Not Issue`,
      detail: expiredItems
        .slice(0, 3)
        .map((i) => `${i.name} (${i.item_id})`)
        .join(' · '),
      actionLabel: 'View Expired',
      actionType: 'goto_inv_expired',
      targetId: '',
    });
  }

  const expiring7d = state.inventory.filter((i) => getExpiryInfo(i).state === 'expiring_7d');
  if (expiring7d.length > 0) {
    alerts.push({
      urgency: 'urgent',
      category: 'Expiring ≤7d',
      title: `${expiring7d.length} item${expiring7d.length > 1 ? 's' : ''} expiring within 7 days`,
      detail: expiring7d
        .slice(0, 3)
        .map((i) => `${i.name} (${getExpiryInfo(i).shortLabel})`)
        .join(' · '),
      actionLabel: 'View Expiring',
      actionType: 'goto_inv_expiring',
      targetId: '',
    });
  }

  const expiring30d = state.inventory.filter((i) => getExpiryInfo(i).state === 'expiring_30d');
  if (expiring30d.length > 0) {
    alerts.push({
      urgency: 'warning',
      category: 'Expiring ≤30d',
      title: `${expiring30d.length} item${expiring30d.length > 1 ? 's' : ''} expiring within 30 days`,
      detail: expiring30d
        .slice(0, 3)
        .map((i) => `${i.name} (${getExpiryInfo(i).shortLabel})`)
        .join(' · '),
      actionLabel: 'View Expiring',
      actionType: 'goto_inv_expiring',
      targetId: '',
    });
  }

  return alerts;
}
