/**
 * RAI Inventory Web App — Apps Script v3 API Client & Image Compressor
 * ---------------------------------------------------------------------------
 * CRITICAL CORS RULES (Google Apps Script Web App):
 *  1. Every POST MUST send 'Content-Type': 'text/plain;charset=utf-8' with
 *     JSON.stringify(payload). Never use application/json (triggers blocked
 *     CORS preflight OPTIONS).
 *  2. Always include `id_token` (when in sessionStorage) AND `act_as_email`
 *     (when in Demo Mode) automatically on every POST request.
 *  3. Keep redirect: 'follow' for Apps Script 302 redirects.
 *  4. Intercept `auth_error: true` globally to clear sessionStorage and return
 *     the user to the login overlay.
 */

import { CONFIG, isAppsScriptConfigured } from './config.js?v=4.2';
import {
  state,
  getTodayMidnight,
  toYmd,
  daysUntil,
  getDefaultDueDate,
  getDefaultPoolForRole,
  getExpiryInfo,
  isBrokenResolved,
  canEditStockDirectly,
} from './state.js?v=4.2';

export const ID_TOKEN_STORAGE_KEY = 'rai_id_token';
export const STOCK_KEY_STORAGE_KEY = 'rai_stock_key';

let onAuthErrorCallback = null;

export function setAuthErrorHandler(handler) {
  onAuthErrorCallback = typeof handler === 'function' ? handler : null;
}

export function getStoredIdToken() {
  try {
    return sessionStorage.getItem(ID_TOKEN_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function getStoredStockKey() {
  try {
    return sessionStorage.getItem(STOCK_KEY_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveStoredStockKey(key) {
  try {
    const clean = String(key || '').trim();
    if (clean) sessionStorage.setItem(STOCK_KEY_STORAGE_KEY, clean);
    else sessionStorage.removeItem(STOCK_KEY_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function clearStoredStockKey() {
  try {
    sessionStorage.removeItem(STOCK_KEY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/* =========================================================================
 * Core HTTP Transport
 * ========================================================================= */

async function fetchWithTimeout(url, options = {}, { skipAuthErrorHandler = false } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), CONFIG.REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      redirect: 'follow',
      signal: controller.signal,
    });

    const rawText = await response.text();
    let json;
    try {
      json = JSON.parse(rawText);
    } catch {
      throw new Error(
        `Invalid JSON from server (HTTP ${response.status}). Check your Apps Script deployment permissions ("Who has access: Anyone").`
      );
    }

    if (json.auth_error === true) {
      const authErr = new Error(json.error || 'Session expired — please sign in again');
      authErr.authError = true;
      authErr.payload = json;
      if (!skipAuthErrorHandler && onAuthErrorCallback) {
        onAuthErrorCallback(authErr);
      }
      throw authErr;
    }

    if (!response.ok && json.ok !== false) {
      const httpErr = new Error(json.error || `HTTP ${response.status}: Request failed`);
      httpErr.payload = json;
      httpErr.stockKeyRequired = Boolean(json.stock_key_required);
      throw httpErr;
    }
    if (json.ok === false) {
      const apiErr = new Error(json.error || 'The server rejected this request.');
      apiErr.payload = json;
      apiErr.stockKeyRequired = Boolean(json.stock_key_required);
      throw apiErr;
    }

    return json;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Request timed out. Apps Script may be cold-starting — please retry.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function apiGet(params = {}, fetchOpts = {}) {
  const baseUrl = CONFIG.APPS_SCRIPT_URL.trim();
  const url = new URL(baseUrl);
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      url.searchParams.set(k, String(v));
    }
  });
  return fetchWithTimeout(url.toString(), { method: 'GET' }, fetchOpts);
}

async function apiPost(payload, fetchOpts = {}) {
  const baseUrl = CONFIG.APPS_SCRIPT_URL.trim();
  const bodyPayload = { ...payload };

  // Automatically attach stored Google ID token
  if (bodyPayload.id_token === undefined) {
    const token = getStoredIdToken();
    if (token) {
      bodyPayload.id_token = token;
    }
  }

  // Automatically attach act_as_email when running in Demo Mode
  if (
    bodyPayload.act_as_email === undefined &&
    state.authConfig.demo_mode &&
    state.actAsEmail
  ) {
    bodyPayload.act_as_email = state.actAsEmail;
  }

  return fetchWithTimeout(
    baseUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(bodyPayload),
    },
    fetchOpts
  );
}

/* =========================================================================
 * Client-Side Image Compression (<canvas> using CONFIG dimension & quality)
 * ========================================================================= */

export function compressImageFile(
  file,
  maxDimension = CONFIG.IMAGE_MAX_DIMENSION_PX,
  quality = CONFIG.IMAGE_JPEG_QUALITY
) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type || !file.type.startsWith('image/')) {
      reject(new Error('Please select a valid image file (JPEG, PNG, WebP).'));
      return;
    }

    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the selected image file.'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unable to decode image file.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        const base64 = dataUrl.split(',')[1] || '';
        const sizeKB = Math.round((base64.length * 3) / 4 / 1024);
        const baseName = (file.name || 'evidence').replace(/\.[^/.]+$/, '');
        const cleanName = `${baseName.replace(/[^a-zA-Z0-9_-]/g, '_')}_${Date.now()}.jpg`;

        resolve({
          dataUrl,
          base64,
          mimeType: 'image/jpeg',
          fileName: cleanName,
          width,
          height,
          sizeKB,
        });
      };
      img.src = event.target.result;
    };
    reader.readAsDataURL(file);
  });
}

/* =========================================================================
 * Offline Preview Engine (ONLY active if APPS_SCRIPT_URL is a placeholder)
 * ========================================================================= */

let previewDb = null;

function offsetDateYmd(offsetDays) {
  const d = getTodayMidnight();
  d.setDate(d.getDate() + offsetDays);
  return toYmd(d);
}

function initPreviewDb() {
  if (previewDb) return previewDb;

  previewDb = {
    public_config: {
      allowed_email_domain: 'rai.edu',
      default_loan_days: 7,
      llm_enabled: true,
      llm_provider: 'gemini',
      supervisor_stock_key_enabled: true,
    },
    corrective_logic: [
      { issue_type: 'Damaged', resolution_action: 'Repaired', compensation_type: 'Not Applicable', outcome: 'Restock' },
      { issue_type: 'Damaged', resolution_action: 'Irreparable', compensation_type: 'Physical Replacement', outcome: 'Restock' },
      { issue_type: 'Damaged', resolution_action: 'Irreparable', compensation_type: 'Monetary Compensation', outcome: 'Write-Off' },
      { issue_type: 'Lost', resolution_action: 'Lost', compensation_type: 'Physical Replacement', outcome: 'Restock' },
      { issue_type: 'Lost', resolution_action: 'Lost', compensation_type: 'Monetary Compensation', outcome: 'Write-Off' },
    ],
    users: [
      { email: 'admin@rai.edu', full_name: 'Dr. Somchai Admin', student_or_staff_id: 'ADM-001', line_id: 'somchai.rai', role: 'Admin', standing: 'Good' },
      { email: 'supervisor@rai.edu', full_name: 'Nida Supervisor', student_or_staff_id: 'SUP-014', line_id: 'nida.sup', role: 'Supervisor', standing: 'Good' },
      { email: 'lecturer@rai.edu', full_name: 'Asst. Prof. Kavin', student_or_staff_id: 'LEC-204', line_id: 'kavin.lec', role: 'Lecturer', standing: 'Good' },
      { email: 'student@rai.edu', full_name: 'Pluem Student', student_or_staff_id: '66011042', line_id: 'pluem.kmitl', role: 'Student', standing: 'Good' },
      { email: 'restricted@rai.edu', full_name: 'Ton Restricted', student_or_staff_id: '66011089', line_id: '', role: 'Student', standing: 'Restricted' },
    ],
    inventory: [
      {
        item_id: 'RAI-MCU-001',
        name: 'Raspberry Pi 5 (8 GB) Lab Kit',
        category: 'Microcontrollers',
        brand: 'Raspberry Pi',
        location: 'ECC-802',
        detailed_loc: 'Cabinet A · Shelf 1',
        is_bulk: false,
        public_total_qty: 6,
        public_available_qty: 4,
        reserved_total_qty: 4,
        reserved_available_qty: 3,
        expiry_date: '',
        low_stock_threshold: 2,
        requires_photo_proof: true,
        item_status: 'Active',
        photo_url: '',
        notes: 'Includes 27W USB-C PSU & active cooler',
      },
      {
        item_id: 'RAI-SEN-001',
        name: 'RPLIDAR C1 360° Laser Scanner',
        category: 'Sensors',
        brand: 'SLAMTEC',
        location: 'ECC-802',
        detailed_loc: 'Rack B · Bin 01',
        is_bulk: false,
        public_total_qty: 5,
        public_available_qty: 3,
        reserved_total_qty: 2,
        reserved_available_qty: 2,
        expiry_date: '',
        low_stock_threshold: 2,
        requires_photo_proof: true,
        item_status: 'Active',
        photo_url: '',
        notes: '12 m range, USB-UART adapter included',
      },
      {
        item_id: 'RAI-CON-BULK-01',
        name: 'M3 × 10 mm Stainless Hex Screws (Pack)',
        category: 'Fasteners',
        brand: 'MISUMI',
        location: 'ECC-801',
        detailed_loc: 'Wall Bin F-04',
        is_bulk: true,
        public_total_qty: 0,
        public_available_qty: 0,
        reserved_total_qty: 0,
        reserved_available_qty: 0,
        expiry_date: '',
        low_stock_threshold: 0,
        requires_photo_proof: false,
        item_status: 'Active',
        photo_url: '',
        notes: 'Bulk lab consumable — request exact count needed',
      },
      {
        item_id: 'RAI-RES-001',
        name: 'NVIDIA Jetson AGX Orin 64 GB',
        category: 'AI Compute',
        brand: 'NVIDIA',
        location: 'ECC-804',
        detailed_loc: 'Secure Locker R-02',
        is_bulk: false,
        public_total_qty: 0,
        public_available_qty: 0,
        reserved_total_qty: 3,
        reserved_available_qty: 2,
        expiry_date: '',
        low_stock_threshold: 1,
        requires_photo_proof: true,
        item_status: 'Active',
        photo_url: '',
        notes: 'Reserved research pool — Lecturer & above only',
      },
      {
        item_id: 'RAI-CON-001',
        name: 'Lead-Free Solder Paste Sn96.5 (50 g)',
        category: 'Consumables',
        brand: 'Chip Quik',
        location: 'ECC-801',
        detailed_loc: 'Fridge E1',
        is_bulk: false,
        public_total_qty: 5,
        public_available_qty: 3,
        reserved_total_qty: 0,
        reserved_available_qty: 0,
        expiry_date: offsetDateYmd(5),
        low_stock_threshold: 2,
        requires_photo_proof: false,
        item_status: 'Active',
        photo_url: '',
        notes: 'Store at 4°C',
      },
      {
        item_id: 'RAI-CON-002',
        name: 'Thermal Interface Paste (20 g)',
        category: 'Consumables',
        brand: 'Arctic',
        location: 'ECC-801',
        detailed_loc: 'Shelf E1-02',
        is_bulk: false,
        public_total_qty: 4,
        public_available_qty: 0,
        reserved_total_qty: 0,
        reserved_available_qty: 0,
        expiry_date: offsetDateYmd(-10),
        low_stock_threshold: 1,
        requires_photo_proof: false,
        item_status: 'Expired - Do Not Issue',
        photo_url: '',
        notes: 'Expired batch — do not issue',
      },
    ],
    borrow_logs: [
      {
        tx_id: 'TX-2026-101',
        batch_id: 'BATCH-2026-01',
        item_id: 'RAI-MCU-001',
        borrower_email: 'student@rai.edu',
        pool_type: 'Public',
        requested_qty: 2,
        approved_qty: '',
        requested_due_date: offsetDateYmd(7),
        approved_due_date: '',
        advisor_email: 'lecturer@rai.edu',
        advisor_status: 'Approved',
        status: 'Pending Approval',
        created_at: `${offsetDateYmd(0)} 09:15:00`,
        user_notes: 'ROS2 capstone perception rig',
      },
      {
        tx_id: 'TX-2026-102',
        batch_id: 'BATCH-2026-01',
        item_id: 'RAI-SEN-001',
        borrower_email: 'student@rai.edu',
        pool_type: 'Public',
        requested_qty: 1,
        approved_qty: '',
        requested_due_date: offsetDateYmd(7),
        approved_due_date: '',
        advisor_email: 'lecturer@rai.edu',
        advisor_status: 'Approved',
        status: 'Pending Approval',
        created_at: `${offsetDateYmd(0)} 09:15:00`,
        user_notes: 'SLAM mapping lidar',
      },
      {
        tx_id: 'TX-2026-103',
        batch_id: 'BATCH-2026-02',
        item_id: 'RAI-MCU-001',
        borrower_email: 'student@rai.edu',
        pool_type: 'Public',
        requested_qty: 1,
        approved_qty: 1,
        requested_due_date: offsetDateYmd(5),
        approved_due_date: offsetDateYmd(5),
        advisor_status: 'Not Required',
        status: 'Waiting for Collection',
        reviewed_by: 'supervisor@rai.edu',
        assigned_units: 'RPI5-UNIT-04',
        created_at: `${offsetDateYmd(-1)} 11:00:00`,
      },
      {
        tx_id: 'TX-2026-104',
        batch_id: 'BATCH-2026-03',
        item_id: 'RAI-SEN-001',
        borrower_email: 'student@rai.edu',
        pool_type: 'Public',
        requested_qty: 1,
        approved_qty: 1,
        requested_due_date: offsetDateYmd(-2),
        approved_due_date: offsetDateYmd(-2),
        advisor_status: 'Not Required',
        status: 'Overdue',
        reviewed_by: 'admin@rai.edu',
        assigned_units: 'LIDAR-C1-02',
        created_at: `${offsetDateYmd(-9)} 14:20:00`,
      },
      {
        tx_id: 'TX-2026-105',
        batch_id: 'BATCH-2026-04',
        item_id: 'RAI-MCU-001',
        borrower_email: 'lecturer@rai.edu',
        pool_type: 'Reserved',
        requested_qty: 2,
        approved_qty: 2,
        requested_due_date: offsetDateYmd(2),
        approved_due_date: offsetDateYmd(2),
        advisor_status: 'Not Required',
        status: 'Pending Inspection',
        return_method: 'User Returns',
        return_location: 'ECC-802 Drop-off Desk',
        return_user_note: 'Returned both kits with cables',
        created_at: `${offsetDateYmd(-6)} 10:00:00`,
      },
    ],
    broken_inventory: [
      {
        broken_id: 'BRK-2026-001',
        tx_id: 'TX-2026-099',
        item_id: 'RAI-SEN-001',
        item_name: 'RPLIDAR C1 360° Laser Scanner',
        pool_type: 'Public',
        borrower_email: 'restricted@rai.edu',
        issue_type: 'Damaged',
        qty: 1,
        remaining_qty: 1,
        status: 'Open',
        reported_at: `${offsetDateYmd(-2)} 15:30:00`,
        reported_by: 'admin@rai.edu',
        inspection_notes: 'USB-UART adapter port snapped off PCB during return inspection.',
      },
    ],
  };

  return previewDb;
}

function buildPreviewSnapshot(actAsEmail) {
  const db = initPreviewDb();
  const effective =
    db.users.find((u) => u.email.toLowerCase() === String(actAsEmail || '').toLowerCase()) ||
    db.users[0];
  const role = effective.role;
  const effEmail = effective.email.toLowerCase();
  const isAdm = role === 'Admin';
  const isSup = role === 'Supervisor';
  const isStud = role === 'Student';

  const filteredInventory = isStud
    ? db.inventory
        .filter((i) => i.is_bulk || i.public_total_qty > 0 || i.public_available_qty > 0)
        .map((i) => ({
          ...i,
          reserved_total_qty: 0,
          reserved_available_qty: 0,
          total_qty: i.public_total_qty,
          available_qty: i.public_available_qty,
        }))
    : db.inventory.map((i) => ({
        ...structuredClone(i),
        total_qty: i.public_total_qty + i.reserved_total_qty,
        available_qty: i.public_available_qty + i.reserved_available_qty,
      }));

  const normalizedAllLogs = db.borrow_logs.map((row) => {
    const due = row.approved_due_date || row.requested_due_date || '';
    const dLeft = daysUntil(due);
    const isOverdue = row.status === 'Overdue' || (row.status === 'Active' && dLeft !== null && dLeft < 0);
    const effectiveStatus = isOverdue && row.status === 'Active' ? 'Overdue' : row.status;
    const isMine = String(row.borrower_email || '').toLowerCase() === effEmail;
    return {
      ...structuredClone(row),
      effective_status: effectiveStatus,
      is_overdue: isOverdue,
      is_mine: isMine,
    };
  });

  const isStaff = isAdm || isSup;
  const filteredLogs = isStaff
    ? normalizedAllLogs
    : normalizedAllLogs.filter((l) => l.is_mine);

  const filteredBroken = isStaff
    ? structuredClone(db.broken_inventory).map((b) => ({
        ...b,
        is_mine: String(b.borrower_email || '').toLowerCase() === effEmail,
      }))
    : structuredClone(
        db.broken_inventory.filter(
          (b) => String(b.borrower_email || '').toLowerCase() === effEmail
        )
      ).map((b) => ({ ...b, is_mine: true }));

  const myLogs = filteredLogs.filter((l) => l.is_mine);
  const kpiLoanScope = isAdm ? filteredLogs : myLogs;
  const disputesOpen = filteredBroken.filter((b) => !isBrokenResolved(b)).length;
  const expiringSoon = filteredInventory.filter((i) => {
    const ex = getExpiryInfo(i);
    return ex.state === 'expiring_7d' || ex.state === 'expiring_30d';
  }).length;
  const expiredItems = filteredInventory.filter((i) => getExpiryInfo(i).state === 'expired').length;
  const pendingAck = (isStaff ? filteredLogs : myLogs).filter(
    (l) => l.effective_status === 'Pending Acknowledgement' || l.effective_status === 'Pending Advisor'
  ).length;

  const kpis = {
    total_items: filteredInventory.length,
    pending_acknowledgement: pendingAck,
    pending_advisor: pendingAck,
    pending_approval: (isStaff ? filteredLogs : myLogs).filter(
      (l) => l.effective_status === 'Pending Approval'
    ).length,
    waiting_collection: (isStaff ? filteredLogs : myLogs).filter(
      (l) => l.effective_status === 'Waiting for Collection'
    ).length,
    active_loans: kpiLoanScope.filter((l) => l.effective_status === 'Active').length,
    overdue_loans: kpiLoanScope.filter((l) => l.effective_status === 'Overdue').length,
    returned_by_user: (isStaff ? filteredLogs : myLogs).filter(
      (l) => l.effective_status === 'Returned by User'
    ).length,
    pending_inspection: (isStaff ? filteredLogs : myLogs).filter(
      (l) => l.effective_status === 'Pending Inspection'
    ).length,
    disputes_open: disputesOpen,
    disputes_badge: disputesOpen,
    broken_open: disputesOpen,
    open_broken: disputesOpen,
    my_loans_badge: myLogs.filter(
      (l) => l.effective_status === 'Active' || l.effective_status === 'Overdue'
    ).length,
    approvals_badge: isStaff
      ? filteredLogs.filter((l) => l.effective_status === 'Pending Approval').length
      : 0,
    ops_badge: isStaff
      ? filteredLogs.filter((l) =>
          ['Pending Approval', 'Waiting for Collection', 'Returned by User', 'Pending Inspection'].includes(
            l.effective_status
          )
        ).length
      : 0,
    expiring_soon: expiringSoon,
    expired_items: expiredItems,
  };

  return {
    ok: true,
    preview_mode: true,
    demo_mode: true,
    require_line_id: false,
    needs_line_id: false,
    generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    auth_user: db.users[0],
    effective_user: effective,
    kpis,
    inventory: filteredInventory,
    broken_inventory: filteredBroken,
    borrow_logs: filteredLogs,
    users: structuredClone(db.users),
    corrective_logic: structuredClone(db.corrective_logic),
    public_config: {
      ...db.public_config,
      show_item_ids: isStaff,
      can_resolve_disputes: isAdm,
      can_edit_stock_directly: isAdm,
      supervisor_stock_key_enabled: true,
    },
  };
}

async function handlePreviewPost(action, payload) {
  await new Promise((r) => setTimeout(r, 260));
  const db = initPreviewDb();
  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const effEmail = payload.act_as_email || state.actAsEmail || db.users[0].email;

  if (action === 'get_dashboard') return buildPreviewSnapshot(effEmail);
  if (action === 'verify_session') {
    return { ok: true, auth_user: db.users[0], require_line_id: false, needs_line_id: false };
  }
  if (action === 'update_my_profile') {
    db.users[0].line_id = String(payload.line_id || '').trim();
    return { ok: true, line_id: db.users[0].line_id, needs_line_id: false };
  }
  if (action === 'verify_stock_key') {
    if (!String(payload.stock_key || '').trim()) {
      throw new Error('Stock Access Key is required.');
    }
    return { ok: true };
  }
  if (action === 'upsert_inventory_item') {
    const newId =
      !payload.item_id || payload.item_id.toUpperCase() === 'AUTO'
        ? `RAI-AUTO-${String(db.inventory.length + 1).padStart(3, '0')}`
        : payload.item_id;
    const existing = db.inventory.find((i) => i.item_id === newId);
    const rec = { ...payload, item_id: newId };
    if (existing) Object.assign(existing, rec);
    else db.inventory.unshift(rec);
    return { ok: true, item_id: newId };
  }
  if (action === 'upload_photo') return { ok: true, photo_url: payload.base64_data };
  if (action === 'ask_llm') {
    return { ok: true, offline: true, answer: 'RAI AI Assistant is in offline preview mode.' };
  }
  if (action === 'submit_cart') {
    const batchId = `BATCH-2026-${String(db.borrow_logs.length + 1).padStart(2, '0')}`;
    const advEmail = String(payload.advisor_email || '').trim().toLowerCase();
    const matchedRecipient = db.users.find((u) => u.email.toLowerCase() === advEmail);
    const requiresAck = Boolean(advEmail) && (!matchedRecipient || matchedRecipient.role !== 'Student');
    (payload.items || []).forEach((it, idx) => {
      db.borrow_logs.unshift({
        tx_id: `TX-2026-${200 + db.borrow_logs.length + idx}`,
        batch_id: batchId,
        item_id: it.item_id,
        borrower_email: effEmail,
        pool_type: it.pool_type || 'Public',
        requested_qty: Number(it.qty || 1),
        approved_qty: '',
        requested_due_date: it.due_date || getDefaultDueDate(),
        advisor_email: payload.advisor_email || '',
        advisor_status: requiresAck ? 'Pending' : advEmail ? 'Notified' : 'Not Required',
        status: requiresAck ? 'Pending Acknowledgement' : 'Pending Approval',
        created_at: nowStr,
        user_notes: [it.notes, payload.user_notes].filter(Boolean).join(' · '),
      });
    });
    return { ok: true, batch_id: batchId, count: (payload.items || []).length };
  }
  if (action === 'submit_borrower_corrective_note') {
    const row = db.broken_inventory.find((b) => b.broken_id === payload.broken_id);
    if (row) {
      row.borrower_action = payload.borrower_action || '';
      row.borrower_note = payload.borrower_note || '';
      row.borrower_updated_at = nowStr;
      if (payload.evidence_url) row.borrower_evidence_url = payload.evidence_url;
    }
    return { ok: true, broken_id: payload.broken_id };
  }
  if (action === 'resolve_corrective') {
    const row = db.broken_inventory.find((b) => b.broken_id === payload.broken_id);
    if (row) {
      row.resolution_action = payload.resolution_action;
      row.compensation_type = payload.compensation_type;
      row.repair_vendor = payload.repair_vendor || '';
      row.compensation_amount = payload.compensation_amount || '';
      row.resolution_notes = payload.resolution_notes || '';
      row.resolved_date = nowStr;
      row.resolved_at = nowStr;
      row.is_resolved = true;
      row.status =
        payload.compensation_type === 'Monetary Compensation'
          ? 'Written Off'
          : payload.resolution_action === 'Repaired'
            ? 'Repaired & Restored'
            : 'Replaced & Restored';
    }
    return { ok: true, broken_id: payload.broken_id };
  }
  return { ok: true };
}

/* =========================================================================
 * Public Apps Script v3 API Endpoints
 * ========================================================================= */

export async function fetchAuthConfig() {
  if (!isAppsScriptConfigured()) {
    return {
      ok: true,
      require_auth: false,
      demo_mode: true,
      google_client_id: '',
      allowed_email_domain: 'rai.edu',
      preview_mode: true,
    };
  }
  return apiGet({ action: 'auth_config' }, { skipAuthErrorHandler: true });
}

export async function verifySession(idToken) {
  if (!isAppsScriptConfigured()) {
    return handlePreviewPost('verify_session', { id_token: idToken });
  }
  return apiPost(
    {
      action: 'verify_session',
      id_token: idToken,
    },
    { skipAuthErrorHandler: true }
  );
}

export async function fetchDashboard(refresh = false) {
  const actAs = state.authConfig.demo_mode && state.actAsEmail ? state.actAsEmail : undefined;
  if (!isAppsScriptConfigured()) {
    return handlePreviewPost('get_dashboard', { act_as_email: actAs, refresh });
  }

  // v3 primary endpoint: POST get_dashboard (supports id_token + act_as_email)
  if (state.authConfig.require_auth || state.authConfig.demo_mode) {
    return apiPost({
      action: 'get_dashboard',
      id_token: getStoredIdToken(),
      act_as_email: actAs,
      refresh: Boolean(refresh),
    });
  }

  // Fallback GET when require_auth === false && demo_mode === false
  return apiGet({
    action: 'dashboard',
    refresh: refresh ? '1' : undefined,
  });
}

export async function updateMyProfile({ line_id }) {
  const payload = {
    action: 'update_my_profile',
    line_id: String(line_id || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('update_my_profile', payload);
  return apiPost(payload);
}

export async function verifyStockKey(stockKey) {
  const payload = {
    action: 'verify_stock_key',
    stock_key: String(stockKey || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('verify_stock_key', payload);
  return apiPost(payload);
}

export async function upsertInventoryItem(params) {
  const rawItemId = String(params.item_id || '').trim();
  const explicitKey = params.stock_key !== undefined ? String(params.stock_key || '').trim() : '';
  const attachedKey = explicitKey || (!canEditStockDirectly() ? getStoredStockKey() : '');

  const payload = {
    action: 'upsert_inventory_item',
    ...(attachedKey ? { stock_key: attachedKey } : {}),
    item_id: rawItemId || 'AUTO',
    name: String(params.name || '').trim(),
    category: String(params.category || '').trim(),
    brand: String(params.brand || '').trim(),
    location: String(params.location || '').trim(),
    detailed_loc: String(params.detailed_loc || '').trim(),
    is_bulk: Boolean(params.is_bulk),
    public_total_qty: Number(params.public_total_qty || 0),
    public_available_qty: Number(params.public_available_qty || 0),
    reserved_total_qty: Number(params.reserved_total_qty || 0),
    reserved_available_qty: Number(params.reserved_available_qty || 0),
    expiry_date: String(params.expiry_date || '').trim(),
    low_stock_threshold: Number(params.low_stock_threshold || 0),
    requires_photo_proof: Boolean(params.requires_photo_proof),
    item_status: String(params.item_status || 'Active').trim(),
    photo_url: String(params.photo_url || '').trim(),
    notes: String(params.notes || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('upsert_inventory_item', payload);
  return apiPost(payload);
}

export async function submitCart({ items, advisor_email = '', user_notes = '' }) {
  const defaultPool = getDefaultPoolForRole();
  const payload = {
    action: 'submit_cart',
    items: (items || []).map((i) => ({
      item_id: i.item_id,
      pool_type: i.pool_type || defaultPool,
      qty: Number(i.qty || 1),
      due_date: i.due_date || getDefaultDueDate(),
      notes: String(i.notes || '').trim(),
    })),
    advisor_email: String(advisor_email || '').trim(),
    user_notes: String(user_notes || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('submit_cart', payload);
  return apiPost(payload);
}

export async function editRequest(params) {
  const payload = {
    action: 'edit_request',
    tx_id: params.tx_id,
    requested_qty: Number(params.requested_qty),
    requested_due_date: params.requested_due_date,
    user_notes: String(params.user_notes || '').trim(),
    pool_type: params.pool_type || getDefaultPoolForRole(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('edit_request', payload);
  return apiPost(payload);
}

export async function cancelRequest(txId) {
  const payload = {
    action: 'cancel_request',
    tx_id: txId,
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('cancel_request', payload);
  return apiPost(payload);
}

export async function reviewRequest(params) {
  const payload = {
    action: 'review_request',
    tx_id: params.tx_id,
    decision: params.decision, // 'approve' | 'reject'
    approved_qty: params.approved_qty !== undefined ? Number(params.approved_qty) : undefined,
    approved_due_date: params.approved_due_date || undefined,
    approval_notes: String(params.approval_notes || '').trim(),
    assigned_units: String(params.assigned_units || '').trim(),
    ...(params.override_advisor ? { override_advisor: true } : {}),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('review_request', payload);
  return apiPost(payload);
}

export async function bulkReviewRequests(params) {
  const payload = {
    action: 'bulk_review_requests',
    ...(Array.isArray(params.items)
      ? { items: params.items }
      : {
          tx_ids: params.tx_ids || [],
          decision: params.decision, // 'approve' | 'reject'
          approval_notes: String(params.approval_notes || '').trim(),
        }),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('bulk_review_requests', payload);
  return apiPost(payload);
}

export async function confirmHandover(params) {
  const payload = {
    action: 'confirm_handover',
    tx_id: params.tx_id,
    assigned_units: String(params.assigned_units || '').trim(),
    handover_photo_url: String(params.handover_photo_url || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('confirm_handover', payload);
  return apiPost(payload);
}

export async function submitUserReturn(params) {
  const payload = {
    action: 'submit_user_return',
    tx_id: params.tx_id,
    return_photo_url: String(params.return_photo_url || '').trim(),
    return_location: String(params.return_location || '').trim(),
    return_user_note: String(params.return_user_note || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('submit_user_return', payload);
  return apiPost(payload);
}

export async function confirmReturn(params) {
  const payload = {
    action: 'confirm_return',
    tx_id: params.tx_id,
    return_admin_note: String(params.return_admin_note || '').trim(),
    return_photo_url: String(params.return_photo_url || '').trim(),
    return_location: String(params.return_location || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('confirm_return', payload);
  return apiPost(payload);
}

export async function inspectReturn(params) {
  const payload = {
    action: 'inspect_return',
    tx_id: params.tx_id,
    good_qty: Number(params.good_qty || 0),
    damaged_qty: Number(params.damaged_qty || 0),
    lost_qty: Number(params.lost_qty || 0),
    inspection_notes: String(params.inspection_notes || '').trim(),
    damage_photo_url: String(params.damage_photo_url || '').trim(),
    restrict_borrower: Boolean(params.restrict_borrower),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('inspect_return', payload);
  return apiPost(payload);
}

export async function resolveCorrective(params) {
  const payload = {
    action: 'resolve_corrective',
    broken_id: params.broken_id,
    resolution_action: params.resolution_action,
    compensation_type: params.compensation_type,
    qty: Number(params.qty || 1),
    repair_vendor: String(params.repair_vendor || '').trim(),
    compensation_amount:
      params.compensation_amount !== '' && params.compensation_amount !== undefined
        ? Number(params.compensation_amount)
        : '',
    resolution_notes: String(params.resolution_notes || '').trim(),
    evidence_url: String(params.evidence_url || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('resolve_corrective', payload);
  return apiPost(payload);
}

export async function submitBorrowerCorrectiveNote(params) {
  const payload = {
    action: 'submit_borrower_corrective_note',
    broken_id: params.broken_id,
    borrower_action: String(params.borrower_action || '').trim(),
    borrower_note: String(params.borrower_note || '').trim(),
    evidence_url: String(params.evidence_url || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('submit_borrower_corrective_note', payload);
  return apiPost(payload);
}

export async function uploadPhoto(params) {
  const payload = {
    action: 'upload_photo',
    base64_data: params.base64_data,
    mime_type: params.mime_type || 'image/jpeg',
    file_name: params.file_name || `evidence_${Date.now()}.jpg`,
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('upload_photo', payload);
  return apiPost(payload);
}

export async function askLlm(question) {
  const payload = {
    action: 'ask_llm',
    question: String(question || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewPost('ask_llm', payload);
  return apiPost(payload);
}
