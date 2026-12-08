/**
 * RAI Inventory Web App — Central Client Store & Domain Helpers
 * ---------------------------------------------------------------------------
 * Manages normalized client state, relational joins (tx -> item/user/dispute),
 * timezone-safe date/expiry math, borrowing eligibility rules, and XSS/URL guards.
 */

export const STAFF_ROLES = Object.freeze(['Admin', 'Lab_Staff', 'TA']);

export const state = {
  // Backend snapshot data
  generated_at: null,
  kpis: {
    total_items: 0,
    active_loans: 0,
    overdue_loans: 0,
    pending_requests: 0,
    open_disputes: 0,
    expiring_soon: 0,
    expired_items: 0,
  },
  inventory: [],
  users: [],
  borrow_logs: [],
  disputes: [],
  public_config: {
    allowed_email_domain: 'rai.edu',
    default_loan_days: 7,
    llm_enabled: false,
  },

  // Runtime auth configuration (fetched from Sheet Config tab via ?action=auth_config)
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

  // Auth & Navigation
  authUser: null,   // Real Google-authenticated user from verify_session / get_dashboard
  activeUser: null, // Active persona (locked to authUser when demo_mode is false)
  activeTab: 'dashboard', // 'dashboard' | 'inventory' | 'loans' | 'disputes'

  // Inventory filters
  inventoryFilters: {
    search: '',
    category: 'all',
    status: 'all', // 'all' | 'available' | 'low_stock' | 'expiring' | 'expired'
  },

  // Loans filters
  loansFilters: {
    search: '',
    status: 'all', // 'all' | 'Pending' | 'Active' | 'Overdue' | 'Disputed' | 'Returned'
    scope: 'auto', // 'auto' | 'all' | 'mine'
  },

  // Disputes filters & selection
  disputesFilters: {
    status: 'all', // 'all' | 'open' | 'resolved'
    selectedId: null,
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

/**
 * Escapes HTML special characters to prevent XSS before inserting into innerHTML.
 */
export function escapeHtml(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Allows only safe http(s) or image data URLs; rejects javascript: and malformed schemes.
 */
export function sanitizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return trimmed;
  return '';
}

/**
 * Extracts a Google Drive file ID from common Drive sharing / preview URLs.
 */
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

/**
 * Converts Google Drive view links into direct thumbnail URLs while preserving normal URLs.
 */
export function getDisplayImageUrl(url, width = 800) {
  const safe = sanitizeUrl(url);
  if (!safe) return '';
  const driveId = extractDriveFileId(safe);
  if (driveId) {
    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveId)}&sz=w${width}`;
  }
  return safe;
}

/**
 * Parses comma- or newline-separated evidence URLs into an array of safe URLs.
 */
export function parseUrlList(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((u) => sanitizeUrl(String(u))).filter(Boolean);
  }
  return String(raw)
    .split(/[\n,]+/)
    .map((part) => sanitizeUrl(part.trim()))
    .filter(Boolean);
}

/**
 * Normalizes Google Sheets boolean values (true, "TRUE", "Yes", 1, etc.).
 */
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

/**
 * Returns today's date normalized to local midnight.
 */
export function getTodayMidnight() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/**
 * Parses YYYY-MM-DD or ISO timestamps from Google Sheets into a local midnight Date.
 */
export function parseDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  const str = String(value).trim();
  if (!str) return null;

  // Exact YYYY-MM-DD prefix (handles both "2026-12-08" and "2026-12-08 15:30:00" and ISO strings)
  const ymdMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]) - 1;
    const day = Number(ymdMatch[3]);
    return new Date(year, month, day);
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
}

/**
 * Formats a Date object as YYYY-MM-DD in local time.
 */
export function toYmd(date) {
  if (!date || Number.isNaN(date.getTime())) return '';
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns integer days from today to the target date (negative = in the past).
 */
export function daysUntil(dateValue) {
  const target = parseDateOnly(dateValue);
  if (!target) return null;
  const today = getTodayMidnight();
  const diffMs = target.getTime() - today.getTime();
  return Math.round(diffMs / 86400000);
}

/**
 * Formats a date string into readable short display (e.g. "Dec 8, 2026").
 */
export function formatDateShort(value) {
  const date = parseDateOnly(value);
  if (!date) return '—';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/**
 * Formats timestamp strings cleanly, preserving date & HH:MM when available.
 */
export function formatDateTime(value) {
  if (!value) return '—';
  const str = String(value).trim();
  if (!str) return '—';
  // If date-only YYYY-MM-DD, show short date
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

/**
 * Returns default due date string (YYYY-MM-DD) based on public_config.default_loan_days.
 */
export function getDefaultDueDate() {
  const days = Math.max(1, parseNumber(state.public_config?.default_loan_days, 7));
  const d = getTodayMidnight();
  d.setDate(d.getDate() + days);
  return toYmd(d);
}

/* =========================================================================
 * Role & Permission Helpers
 * ========================================================================= */

export function isStaffRole(role) {
  return STAFF_ROLES.includes(String(role || '').trim());
}

export function isCurrentUserStaff() {
  return Boolean(state.activeUser && isStaffRole(state.activeUser.role));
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
 * Inventory Domain Logic
 * ========================================================================= */

/**
 * Computes expiry classification for an inventory item.
 * States: 'expired' | 'expiring_7d' | 'expiring_30d' | 'valid' | 'none'
 */
export function getExpiryInfo(item) {
  const condition = String(item?.condition_status || '').toLowerCase();
  const isConditionExpired = condition.includes('expired');
  const days = daysUntil(item?.expiry_date);

  if (isConditionExpired || (days !== null && days < 0)) {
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
      shortLabel: days === 0 ? 'Expires today' : `${days}d left`,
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

  return {
    state: 'none',
    days: null,
    label: 'No expiry',
    shortLabel: '—',
  };
}

/**
 * Classifies stock/operational availability for an inventory item.
 */
export function getStockStatus(item) {
  const expiry = getExpiryInfo(item);
  if (expiry.state === 'expired') return 'expired';

  const avail = parseNumber(item?.available_qty, 0);
  const threshold = parseNumber(item?.low_stock_threshold, 1);

  if (avail <= 0) return 'out_of_stock';
  if (avail <= threshold) return 'low_stock';
  return 'available';
}

/**
 * Determines whether the given user is allowed to request borrowing this item.
 */
export function checkBorrowEligibility(item, user) {
  const reasons = [];
  if (!user) {
    reasons.push('Sign in or select an active account to request equipment.');
  } else if (String(user.standing || '').trim() !== 'Good') {
    reasons.push(
      `Account standing is "${user.standing}". Borrowing is blocked until lab staff restore standing to Good.`
    );
  }

  const expiry = getExpiryInfo(item);
  if (expiry.state === 'expired') {
    reasons.push('Item is expired and flagged Do Not Issue.');
  }

  const avail = parseNumber(item?.available_qty, 0);
  if (avail <= 0) {
    reasons.push('No units currently available in stock (0 available).');
  }

  return {
    allowed: reasons.length === 0,
    reasons,
  };
}

/* =========================================================================
 * Relational Lookups & Enriched Views
 * ========================================================================= */

export function normalizeSnapshot(data) {
  const inventory = (data.inventory || []).map((row) => ({
    ...row,
    item_id: String(row.item_id || '').trim(),
    name: String(row.name || '').trim(),
    category: String(row.category || 'Uncategorized').trim(),
    tracking_type: String(row.tracking_type || 'Serialized').trim(),
    total_qty: parseNumber(row.total_qty, 0),
    available_qty: parseNumber(row.available_qty, 0),
    low_stock_threshold: parseNumber(row.low_stock_threshold, 1),
    unit_cost: parseNumber(row.unit_cost, 0),
    location_bin: String(row.location_bin || '').trim(),
    condition_status: String(row.condition_status || 'Good').trim(),
    expiry_date: row.expiry_date ? toYmd(parseDateOnly(row.expiry_date)) || String(row.expiry_date) : '',
    photo_url: String(row.photo_url || '').trim(),
    requires_photo_proof: parseBool(row.requires_photo_proof),
  }));

  const users = (data.users || []).map((row) => ({
    ...row,
    email: String(row.email || '').trim(),
    full_name: String(row.full_name || row.name || row.email || '').trim(),
    student_or_staff_id: String(getUserIdField(row)).trim(),
    role: String(row.role || 'Student').trim(),
    standing: String(row.standing || 'Good').trim(),
  }));

  const borrow_logs = (data.borrow_logs || []).map((row) => ({
    ...row,
    tx_id: String(row.tx_id || '').trim(),
    item_id: String(row.item_id || '').trim(),
    borrower_email: String(row.borrower_email || '').trim(),
    approved_by: String(row.approved_by || '').trim(),
    qty: parseNumber(row.qty, 1),
    checkout_time: String(row.checkout_time || '').trim(),
    due_date: row.due_date ? toYmd(parseDateOnly(row.due_date)) || String(row.due_date) : '',
    return_time: String(row.return_time || '').trim(),
    status: String(row.status || 'Pending').trim(),
    checkout_photo_url: String(row.checkout_photo_url || '').trim(),
    return_photo_url: String(row.return_photo_url || '').trim(),
    notes: String(row.notes || '').trim(),
  }));

  const disputes = (data.disputes || []).map((row) => ({
    ...row,
    dispute_id: String(row.dispute_id || '').trim(),
    tx_id: String(row.tx_id || '').trim(),
    item_id: String(row.item_id || '').trim(),
    borrower_email: String(row.borrower_email || '').trim(),
    reported_by: String(row.reported_by || '').trim(),
    opened_at: String(row.opened_at || '').trim(),
    severity: String(row.severity || 'Minor').trim(),
    evidence_urls: String(row.evidence_urls || '').trim(),
    student_statement: String(row.student_statement || '').trim(),
    staff_notes: String(row.staff_notes || '').trim(),
    status: String(row.status || 'Open').trim(),
    resolution_date: String(row.resolution_date || '').trim(),
  }));

  // Compute safe KPI fallbacks in case backend omits any property
  const expiringSoonCount = inventory.filter((i) => {
    const ex = getExpiryInfo(i);
    return ex.state === 'expiring_7d' || ex.state === 'expiring_30d';
  }).length;
  const expiredCount = inventory.filter((i) => getExpiryInfo(i).state === 'expired').length;
  const openDisputesCount = disputes.filter((d) => !isDisputeResolved(d)).length;

  const rawKpis = data.kpis || {};
  const kpis = {
    total_items: parseNumber(rawKpis.total_items, inventory.length),
    active_loans: parseNumber(
      rawKpis.active_loans,
      borrow_logs.filter((l) => l.status === 'Active').length
    ),
    overdue_loans: parseNumber(
      rawKpis.overdue_loans,
      borrow_logs.filter((l) => l.status === 'Overdue').length
    ),
    pending_requests: parseNumber(
      rawKpis.pending_requests,
      borrow_logs.filter((l) => l.status === 'Pending').length
    ),
    open_disputes: parseNumber(rawKpis.open_disputes, openDisputesCount),
    expiring_soon: parseNumber(rawKpis.expiring_soon, expiringSoonCount),
    expired_items: parseNumber(rawKpis.expired_items, expiredCount),
  };

  const public_config = {
    allowed_email_domain: String(
      data.public_config?.allowed_email_domain ??
        state.authConfig.allowed_email_domain ??
        'rai.edu'
    ),
    default_loan_days: parseNumber(data.public_config?.default_loan_days, 7),
    llm_enabled: parseBool(data.public_config?.llm_enabled),
  };

  if (data.public_config?.require_auth !== undefined) {
    state.authConfig.require_auth = parseBool(data.public_config.require_auth);
  }
  if (data.public_config?.demo_mode !== undefined) {
    state.authConfig.demo_mode = parseBool(data.public_config.demo_mode);
  }
  if (data.public_config?.allowed_email_domain !== undefined) {
    state.authConfig.allowed_email_domain = String(data.public_config.allowed_email_domain || '').trim();
  }

  state.generated_at = data.generated_at || new Date().toISOString();
  state.inventory = inventory;
  state.users = users;
  state.borrow_logs = borrow_logs;
  state.disputes = disputes;
  state.kpis = kpis;
  state.public_config = public_config;

  // Keep authenticated Google user synchronized with backend auth_user / Users tab
  const serverAuthUser = data.auth_user || data.user || null;
  if (serverAuthUser && serverAuthUser.email) {
    const email = String(serverAuthUser.email).trim();
    const matchedRoster = getUserByEmail(email);
    state.authUser = {
      ...(matchedRoster || {}),
      ...serverAuthUser,
      email,
      full_name: String(
        serverAuthUser.full_name ||
          serverAuthUser.name ||
          matchedRoster?.full_name ||
          state.authUser?.full_name ||
          email
      ).trim(),
      student_or_staff_id: String(
        getUserIdField(serverAuthUser) ||
          matchedRoster?.student_or_staff_id ||
          state.authUser?.student_or_staff_id ||
          ''
      ).trim(),
      role: String(
        serverAuthUser.role || matchedRoster?.role || state.authUser?.role || 'Student'
      ).trim(),
      standing: String(
        serverAuthUser.standing || matchedRoster?.standing || state.authUser?.standing || 'Good'
      ).trim(),
      picture: String(serverAuthUser.picture || state.authUser?.picture || '').trim(),
    };
  } else if (state.authUser?.email) {
    const matchedRoster = getUserByEmail(state.authUser.email);
    if (matchedRoster) {
      state.authUser = {
        ...state.authUser,
        ...matchedRoster,
        picture: state.authUser.picture || '',
      };
    }
  }

  // Enforce activeUser locking when demo_mode is disabled
  if (!state.authConfig.demo_mode) {
    if (state.authUser) {
      state.activeUser = state.authUser;
    }
  } else if (state.activeUser) {
    const refreshed = getUserByEmail(state.activeUser.email);
    if (refreshed) {
      state.activeUser = {
        ...refreshed,
        picture:
          state.authUser &&
          refreshed.email.toLowerCase() === state.authUser.email.toLowerCase()
            ? state.authUser.picture || ''
            : '',
      };
    }
  }
}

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

export function getDisputeByTxId(txId) {
  if (!txId) return null;
  const needle = String(txId).trim().toLowerCase();
  return state.disputes.find((d) => d.tx_id.toLowerCase() === needle) || null;
}

export function getDisputeById(disputeId) {
  if (!disputeId) return null;
  const needle = String(disputeId).trim().toLowerCase();
  return state.disputes.find((d) => d.dispute_id.toLowerCase() === needle) || null;
}

export function isDisputeResolved(dispute) {
  return String(dispute?.status || '').toLowerCase().startsWith('resolved');
}

/**
 * Joins borrow_logs with item, borrower, approver, linked dispute, and due-date urgency.
 */
export function getEnrichedLoans() {
  return state.borrow_logs.map((loan) => {
    const item = getItemById(loan.item_id);
    const borrower = getUserByEmail(loan.borrower_email);
    const approver = getUserByEmail(loan.approved_by);
    const dispute = getDisputeByTxId(loan.tx_id);
    const daysLeft = daysUntil(loan.due_date);

    let dueState = 'normal';
    let dueLabel = loan.due_date ? formatDateShort(loan.due_date) : '—';
    if (loan.status === 'Returned') {
      dueState = 'returned';
      dueLabel = loan.return_time ? `Returned ${formatDateShort(loan.return_time)}` : 'Returned';
    } else if (loan.status === 'Disputed') {
      dueState = 'disputed';
      dueLabel = 'Under Dispute';
    } else if (loan.status === 'Overdue' || (loan.status === 'Active' && daysLeft !== null && daysLeft < 0)) {
      dueState = 'overdue';
      const overdueDays = daysLeft !== null && daysLeft < 0 ? Math.abs(daysLeft) : 1;
      dueLabel = `Overdue by ${overdueDays}d`;
    } else if (loan.status === 'Active' && daysLeft !== null && daysLeft === 0) {
      dueState = 'due_today';
      dueLabel = 'Due Today';
    } else if (loan.status === 'Active' && daysLeft !== null && daysLeft === 1) {
      dueState = 'due_tomorrow';
      dueLabel = 'Due Tomorrow (24h)';
    } else if (loan.status === 'Active' && daysLeft !== null && daysLeft > 1) {
      dueState = 'normal';
      dueLabel = `Due in ${daysLeft}d`;
    } else if (loan.status === 'Pending') {
      dueState = 'pending';
      dueLabel = loan.due_date ? `Requested due ${formatDateShort(loan.due_date)}` : 'Pending Approval';
    }

    return {
      ...loan,
      item,
      borrower,
      approver,
      dispute,
      daysLeft,
      dueState,
      dueLabel,
    };
  });
}

/**
 * Joins disputes with associated loan (checkout_photo_url / return_photo_url), item, borrower, and reporter.
 */
export function getEnrichedDisputes() {
  return state.disputes.map((dispute) => {
    const loan = getLoanById(dispute.tx_id);
    const item = getItemById(dispute.item_id || loan?.item_id);
    const borrower = getUserByEmail(dispute.borrower_email);
    const reporter = getUserByEmail(dispute.reported_by);
    const resolved = isDisputeResolved(dispute);

    const beforePhotoUrl = sanitizeUrl(loan?.checkout_photo_url || '');
    const evidenceList = parseUrlList(dispute.evidence_urls);
    const returnPhotoUrl = sanitizeUrl(loan?.return_photo_url || '');
    if (returnPhotoUrl && !evidenceList.includes(returnPhotoUrl)) {
      evidenceList.unshift(returnPhotoUrl);
    }

    return {
      ...dispute,
      loan,
      item,
      borrower,
      reporter,
      resolved,
      beforePhotoUrl,
      afterPhotoUrls: evidenceList,
    };
  });
}

/**
 * Computes actionable lab alerts ordered by urgency for the Dashboard.
 */
export function getActionableAlerts() {
  const alerts = [];
  const enrichedLoans = getEnrichedLoans();

  // 1. Overdue loans
  enrichedLoans
    .filter((l) => l.status === 'Overdue' || (l.status === 'Active' && l.daysLeft !== null && l.daysLeft < 0))
    .forEach((loan) => {
      alerts.push({
        urgency: 'critical',
        category: 'Overdue Loan',
        title: `${loan.item?.name || loan.item_id} (${loan.tx_id})`,
        detail: `Borrowed by ${loan.borrower?.full_name || loan.borrower_email} · ${loan.dueLabel}`,
        actionLabel: 'Inspect Loan',
        actionType: 'goto_loan',
        targetId: loan.tx_id,
      });
    });

  // 2. Open Disputes
  const openDisputes = getEnrichedDisputes().filter((d) => !d.resolved);
  openDisputes.forEach((d) => {
    alerts.push({
      urgency: 'critical',
      category: `Dispute · ${d.severity}`,
      title: `${d.dispute_id} — ${d.item?.name || d.item_id}`,
      detail: `${d.borrower?.full_name || d.borrower_email} · Status: ${d.status}`,
      actionLabel: 'Open Case',
      actionType: 'goto_dispute',
      targetId: d.dispute_id,
    });
  });

  // 3. Expired Items
  state.inventory
    .filter((i) => getExpiryInfo(i).state === 'expired')
    .forEach((item) => {
      const ex = getExpiryInfo(item);
      alerts.push({
        urgency: 'critical',
        category: 'Expired Stock',
        title: `${item.name} (${item.item_id})`,
        detail: `Bin ${item.location_bin || '—'} · ${ex.label} · Do Not Issue`,
        actionLabel: 'View Item',
        actionType: 'goto_item',
        targetId: item.item_id,
      });
    });

  // 4. Expiring within 7 days (Urgent)
  state.inventory
    .filter((i) => getExpiryInfo(i).state === 'expiring_7d')
    .forEach((item) => {
      const ex = getExpiryInfo(item);
      alerts.push({
        urgency: 'urgent',
        category: 'Expiring ≤7d',
        title: `${item.name} (${item.item_id})`,
        detail: `Bin ${item.location_bin || '—'} · ${ex.label} (${formatDateShort(item.expiry_date)})`,
        actionLabel: 'View Item',
        actionType: 'goto_item',
        targetId: item.item_id,
      });
    });

  // 5. Due Today / Tomorrow (24h warning)
  enrichedLoans
    .filter((l) => l.status === 'Active' && (l.dueState === 'due_today' || l.dueState === 'due_tomorrow'))
    .forEach((loan) => {
      alerts.push({
        urgency: 'urgent',
        category: 'Due Soon (24h)',
        title: `${loan.item?.name || loan.item_id} (${loan.tx_id})`,
        detail: `${loan.borrower?.full_name || loan.borrower_email} · ${loan.dueLabel}`,
        actionLabel: 'View Loan',
        actionType: 'goto_loan',
        targetId: loan.tx_id,
      });
    });

  // 6. Pending Approvals
  const pendingLoans = enrichedLoans.filter((l) => l.status === 'Pending');
  if (pendingLoans.length > 0) {
    alerts.push({
      urgency: 'warning',
      category: 'Pending Queue',
      title: `${pendingLoans.length} borrow request${pendingLoans.length > 1 ? 's' : ''} awaiting approval`,
      detail: pendingLoans
        .slice(0, 2)
        .map((l) => `${l.tx_id}: ${l.item?.name || l.item_id}`)
        .join(' · '),
      actionLabel: 'Review Queue',
      actionType: 'goto_pending',
      targetId: '',
    });
  }

  // 7. Expiring within 30 days (Warning)
  state.inventory
    .filter((i) => getExpiryInfo(i).state === 'expiring_30d')
    .forEach((item) => {
      const ex = getExpiryInfo(item);
      alerts.push({
        urgency: 'warning',
        category: 'Expiring ≤30d',
        title: `${item.name} (${item.item_id})`,
        detail: `Bin ${item.location_bin || '—'} · ${ex.label} (${formatDateShort(item.expiry_date)})`,
        actionLabel: 'View Item',
        actionType: 'goto_item',
        targetId: item.item_id,
      });
    });

  // 8. Low Stock (not expired)
  state.inventory
    .filter((i) => getStockStatus(i) === 'low_stock')
    .forEach((item) => {
      alerts.push({
        urgency: 'info',
        category: 'Low Stock',
        title: `${item.name} (${item.item_id})`,
        detail: `Only ${item.available_qty} of ${item.total_qty} available (threshold: ${item.low_stock_threshold})`,
        actionLabel: 'View Item',
        actionType: 'goto_item',
        targetId: item.item_id,
      });
    });

  return alerts;
}
