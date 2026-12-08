/**
 * RAI Inventory Web App — Google Apps Script API Client & Image Compressor
 * ---------------------------------------------------------------------------
 * CRITICAL CORS RULES (Google Apps Script Web App):
 *  1. POST requests MUST use 'Content-Type': 'text/plain;charset=utf-8' with
 *     JSON.stringify(payload). Never use 'application/json' (triggers blocked
 *     CORS preflight OPTIONS).
 *  2. Always keep redirect: 'follow' for Apps Script 302 redirects.
 *  3. After any write mutation, re-fetch dashboard with ?action=dashboard&refresh=1.
 */

import { CONFIG, isAppsScriptConfigured } from './config.js';
import { state, getTodayMidnight, toYmd, getDefaultDueDate, isStaffRole } from './state.js';

export const ID_TOKEN_STORAGE_KEY = 'rai_id_token';

let onAuthErrorCallback = null;

/**
 * Registers a global handler invoked whenever any backend response returns `auth_error: true`.
 */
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
      throw new Error(json.error || `HTTP ${response.status}: Request failed`);
    }
    if (json.ok === false) {
      throw new Error(json.error || 'The server rejected this request.');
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

  // Automatically attach stored Google ID token to every POST request when available
  if (bodyPayload.id_token === undefined) {
    const token = getStoredIdToken();
    if (token) {
      bodyPayload.id_token = token;
    }
  }

  return fetchWithTimeout(
    baseUrl,
    {
      method: 'POST',
      // REQUIRED by Google Apps Script to avoid CORS preflight OPTIONS failure
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
      },
      body: JSON.stringify(bodyPayload),
    },
    fetchOpts
  );
}

/* =========================================================================
 * Client-Side Image Compression (<canvas> -> max 1024px JPEG @ 0.7)
 * ========================================================================= */

/**
 * Compresses an uploaded image File to max 1024px along its longest edge
 * as JPEG @ 0.7 quality before sending to `upload_photo`.
 */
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
 * Offline Preview Dataset (ONLY active while APPS_SCRIPT_URL is a placeholder)
 * Mirrors all pre-seeded Section 8 verification scenarios so the frontend can
 * be explored immediately before pasting the Apps Script /exec URL.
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
      llm_enabled: false,
    },
    users: [
      {
        email: 'somchai.k@rai.edu',
        full_name: 'Dr. Somchai Kasemsuk',
        student_or_staff_id: 'STF-001',
        role: 'Admin',
        standing: 'Good',
      },
      {
        email: 'nida.w@rai.edu',
        full_name: 'Nida Wattana',
        student_or_staff_id: 'STF-014',
        role: 'Lab_Staff',
        standing: 'Good',
      },
      {
        email: 'kavin.t@rai.edu',
        full_name: 'Kavin Tanapong',
        student_or_staff_id: 'TA-204',
        role: 'TA',
        standing: 'Good',
      },
      {
        email: 'pluem.s@rai.edu',
        full_name: 'Pluem Sirichai',
        student_or_staff_id: '66011042',
        role: 'Student',
        standing: 'Good',
      },
      {
        email: 'ton.p@rai.edu',
        full_name: 'Ton Prasert',
        student_or_staff_id: '66011089',
        role: 'Student',
        standing: 'Restricted',
      },
    ],
    inventory: [
      {
        item_id: 'RAI-MCU-001',
        name: 'Raspberry Pi 5 (8 GB) Lab Kit',
        category: 'Microcontrollers',
        tracking_type: 'Serialized',
        total_qty: 8,
        available_qty: 6,
        low_stock_threshold: 2,
        unit_cost: 3200,
        location_bin: 'A1-02',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-MCU-002',
        name: 'Jetson Orin Nano Developer Kit',
        category: 'Microcontrollers',
        tracking_type: 'Serialized',
        total_qty: 4,
        available_qty: 1,
        low_stock_threshold: 2,
        unit_cost: 18500,
        location_bin: 'A1-04',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-SEN-001',
        name: 'RPLIDAR C1 360° Laser Scanner',
        category: 'Sensors',
        tracking_type: 'Serialized',
        total_qty: 5,
        available_qty: 3,
        low_stock_threshold: 2,
        unit_cost: 2950,
        location_bin: 'B2-01',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-SEN-002',
        name: 'DFRobot HuskyLens AI Vision Sensor',
        category: 'Sensors',
        tracking_type: 'Serialized',
        total_qty: 6,
        available_qty: 5,
        low_stock_threshold: 2,
        unit_cost: 2150,
        location_bin: 'B2-04',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-SEN-003',
        name: 'Intel RealSense D435i Depth Camera',
        category: 'Sensors',
        tracking_type: 'Serialized',
        total_qty: 4,
        available_qty: 4,
        low_stock_threshold: 1,
        unit_cost: 12900,
        location_bin: 'B2-05',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-ACT-001',
        name: 'Dynamixel XL430 Servo Kit (6-DOF)',
        category: 'Actuators',
        tracking_type: 'Serialized',
        total_qty: 4,
        available_qty: 2,
        low_stock_threshold: 1,
        unit_cost: 11400,
        location_bin: 'C1-03',
        condition_status: 'Maintenance',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-ACT-002',
        name: 'NEMA 17 Stepper Motor + TMC2209 Kit',
        category: 'Actuators',
        tracking_type: 'Consumable',
        total_qty: 12,
        available_qty: 10,
        low_stock_threshold: 3,
        unit_cost: 680,
        location_bin: 'C2-01',
        condition_status: 'Good',
        expiry_date: '',
        photo_url: '',
        requires_photo_proof: false,
      },
      {
        item_id: 'RAI-PWR-001',
        name: '4S 14.8V 5200 mAh LiPo Battery Pack',
        category: 'Power',
        tracking_type: 'Serialized',
        total_qty: 6,
        available_qty: 5,
        low_stock_threshold: 2,
        unit_cost: 1950,
        location_bin: 'D1-SAFE',
        condition_status: 'Good',
        expiry_date: offsetDateYmd(18),
        photo_url: '',
        requires_photo_proof: true,
      },
      {
        item_id: 'RAI-CON-001',
        name: 'Lead-Free Solder Paste Sn96.5 (50 g)',
        category: 'Consumables',
        tracking_type: 'Consumable',
        total_qty: 5,
        available_qty: 3,
        low_stock_threshold: 2,
        unit_cost: 420,
        location_bin: 'E1-FRIDGE',
        condition_status: 'Good',
        expiry_date: offsetDateYmd(5),
        photo_url: '',
        requires_photo_proof: false,
      },
      {
        item_id: 'RAI-CON-002',
        name: 'Thermal Interface Paste (20 g Syringe)',
        category: 'Consumables',
        tracking_type: 'Consumable',
        total_qty: 4,
        available_qty: 0,
        low_stock_threshold: 1,
        unit_cost: 290,
        location_bin: 'E1-02',
        condition_status: 'Expired - Do Not Issue',
        expiry_date: offsetDateYmd(-12),
        photo_url: '',
        requires_photo_proof: false,
      },
    ],
    borrow_logs: [
      {
        tx_id: 'TX-2026-000',
        item_id: 'RAI-SEN-003',
        borrower_email: 'pluem.s@rai.edu',
        approved_by: 'nida.w@rai.edu',
        qty: 1,
        checkout_time: `${offsetDateYmd(-20)} 10:15:00`,
        due_date: offsetDateYmd(-13),
        return_time: `${offsetDateYmd(-13)} 16:40:00`,
        status: 'Returned',
        checkout_photo_url: '',
        return_photo_url: '',
        notes: 'ROS2 SLAM calibration lab',
      },
      {
        tx_id: 'TX-2026-001',
        item_id: 'RAI-MCU-001',
        borrower_email: 'pluem.s@rai.edu',
        approved_by: 'nida.w@rai.edu',
        qty: 1,
        checkout_time: `${offsetDateYmd(-6)} 09:30:00`,
        due_date: offsetDateYmd(1),
        return_time: '',
        status: 'Active',
        checkout_photo_url: '',
        return_photo_url: '',
        notes: 'Autonomous rover perception node',
      },
      {
        tx_id: 'TX-2026-002',
        item_id: 'RAI-SEN-001',
        borrower_email: 'pluem.s@rai.edu',
        approved_by: 'kavin.t@rai.edu',
        qty: 1,
        checkout_time: `${offsetDateYmd(-10)} 13:20:00`,
        due_date: offsetDateYmd(-3),
        return_time: '',
        status: 'Overdue',
        checkout_photo_url: '',
        return_photo_url: '',
        notes: 'Indoor mapping capstone test',
      },
      {
        tx_id: 'TX-2026-003',
        item_id: 'RAI-ACT-001',
        borrower_email: 'ton.p@rai.edu',
        approved_by: 'nida.w@rai.edu',
        qty: 1,
        checkout_time: `${offsetDateYmd(-9)} 11:00:00`,
        due_date: offsetDateYmd(-2),
        return_time: `${offsetDateYmd(-1)} 15:10:00`,
        status: 'Disputed',
        checkout_photo_url: '',
        return_photo_url: '',
        notes: '6-DOF manipulator prototype — servo #3 gear stripped on return',
      },
      {
        tx_id: 'TX-2026-005',
        item_id: 'RAI-SEN-002',
        borrower_email: 'pluem.s@rai.edu',
        approved_by: '',
        qty: 1,
        checkout_time: `${offsetDateYmd(0)} 14:05:00`,
        due_date: offsetDateYmd(7),
        return_time: '',
        status: 'Pending',
        checkout_photo_url: '',
        return_photo_url: '',
        notes: 'Line-following & AprilTag demo for Week 9 lab',
      },
    ],
    disputes: [
      {
        dispute_id: 'DSP-2026-001',
        tx_id: 'TX-2026-003',
        item_id: 'RAI-ACT-001',
        borrower_email: 'ton.p@rai.edu',
        reported_by: 'nida.w@rai.edu',
        opened_at: `${offsetDateYmd(-1)} 15:15:00`,
        severity: 'Functional',
        evidence_urls: '',
        student_statement: '',
        staff_notes:
          'Servo #3 horn bracket cracked and internal gearbox slipping under 0.5 N·m load during return check.',
        status: 'Evidence Requested',
        resolution_date: '',
      },
      {
        dispute_id: 'DSP-2026-002',
        tx_id: 'TX-2026-000',
        item_id: 'RAI-SEN-003',
        borrower_email: 'pluem.s@rai.edu',
        reported_by: 'kavin.t@rai.edu',
        opened_at: `${offsetDateYmd(-13)} 16:45:00`,
        severity: 'Minor',
        evidence_urls: '',
        student_statement:
          'USB-C strain relief sleeve was already loose on checkout; camera depth stream works normally.',
        staff_notes:
          'Verified sensor calibration passes spec. Replaced USB-C cable from spares; classified as normal wear.',
        status: 'Resolved - Wear & Tear',
        resolution_date: `${offsetDateYmd(-12)} 10:00:00`,
      },
    ],
  };

  return previewDb;
}

function buildPreviewSnapshot() {
  const db = initPreviewDb();
  const today = getTodayMidnight();

  let expiringSoon = 0;
  let expiredItems = 0;
  db.inventory.forEach((item) => {
    const condExpired = String(item.condition_status || '').toLowerCase().includes('expired');
    if (condExpired) {
      expiredItems += 1;
      return;
    }
    if (item.expiry_date) {
      const [y, m, d] = item.expiry_date.split('-').map(Number);
      const diff = Math.round((new Date(y, m - 1, d).getTime() - today.getTime()) / 86400000);
      if (diff < 0) expiredItems += 1;
      else if (diff <= 30) expiringSoon += 1;
    }
  });

  return {
    ok: true,
    preview_mode: true,
    generated_at: new Date().toISOString().replace('T', ' ').slice(0, 19),
    kpis: {
      total_items: db.inventory.length,
      active_loans: db.borrow_logs.filter((l) => l.status === 'Active').length,
      overdue_loans: db.borrow_logs.filter((l) => l.status === 'Overdue').length,
      pending_requests: db.borrow_logs.filter((l) => l.status === 'Pending').length,
      open_disputes: db.disputes.filter((d) => !d.status.startsWith('Resolved')).length,
      expiring_soon: expiringSoon,
      expired_items: expiredItems,
    },
    inventory: structuredClone(db.inventory),
    users: structuredClone(db.users),
    borrow_logs: structuredClone(db.borrow_logs),
    disputes: structuredClone(db.disputes),
    public_config: { ...db.public_config },
  };
}

async function handlePreviewMutation(action, payload) {
  const db = initPreviewDb();
  // Brief simulated latency for realistic loading UI
  await new Promise((r) => setTimeout(r, 320));

  const nowStr = new Date().toISOString().replace('T', ' ').slice(0, 19);

  if (action === 'request_borrow') {
    const user = db.users.find((u) => u.email.toLowerCase() === String(payload.borrower_email).toLowerCase());
    const item = db.inventory.find((i) => i.item_id === payload.item_id);
    if (!user) throw new Error('Borrower not found.');
    if (user.standing !== 'Good') throw new Error(`Borrowing blocked: user standing is ${user.standing}.`);
    if (!item) throw new Error('Inventory item not found.');
    if (item.condition_status.toLowerCase().includes('expired')) throw new Error('Item is expired and cannot be issued.');
    const qty = Number(payload.qty || 1);
    if (qty <= 0 || item.available_qty < qty) throw new Error('Insufficient stock available.');

    const nextNum = String(db.borrow_logs.length + 10).padStart(3, '0');
    const tx_id = `TX-2026-${nextNum}`;
    db.borrow_logs.unshift({
      tx_id,
      item_id: item.item_id,
      borrower_email: user.email,
      approved_by: '',
      qty,
      checkout_time: nowStr,
      due_date: payload.due_date || getDefaultDueDate(),
      return_time: '',
      status: 'Pending',
      checkout_photo_url: payload.checkout_photo_url || '',
      return_photo_url: '',
      notes: payload.notes || '',
    });
    return { ok: true, tx_id, status: 'Pending' };
  }

  if (action === 'approve_borrow') {
    const staff = db.users.find((u) => u.email.toLowerCase() === String(payload.staff_email).toLowerCase());
    if (!staff || !isStaffRole(staff.role)) throw new Error('Staff role required to approve requests.');
    const loan = db.borrow_logs.find((l) => l.tx_id === payload.tx_id);
    if (!loan || loan.status !== 'Pending') throw new Error('Pending loan not found.');
    const item = db.inventory.find((i) => i.item_id === loan.item_id);
    if (!item || item.available_qty < loan.qty) throw new Error('Insufficient stock to approve this request.');

    const photoUrl = payload.checkout_photo_url || loan.checkout_photo_url;
    if (item.requires_photo_proof && !photoUrl) {
      throw new Error('Checkout photo proof is required before approving this item.');
    }

    item.available_qty -= loan.qty;
    loan.status = 'Active';
    loan.approved_by = staff.email;
    loan.checkout_photo_url = photoUrl || '';
    loan.checkout_time = nowStr;
    return { ok: true, tx_id: loan.tx_id, status: 'Active', remaining_qty: item.available_qty };
  }

  if (action === 'return_item') {
    const staff = db.users.find((u) => u.email.toLowerCase() === String(payload.staff_email).toLowerCase());
    if (!staff || !isStaffRole(staff.role)) throw new Error('Staff role required to process returns.');
    const loan = db.borrow_logs.find((l) => l.tx_id === payload.tx_id);
    if (!loan || !['Active', 'Overdue'].includes(loan.status)) {
      throw new Error('Only Active or Overdue loans can be returned.');
    }
    const item = db.inventory.find((i) => i.item_id === loan.item_id);

    loan.return_time = nowStr;
    if (payload.return_photo_url) loan.return_photo_url = payload.return_photo_url;
    if (payload.notes) {
      loan.notes = loan.notes ? `${loan.notes} | Return: ${payload.notes}` : payload.notes;
    }

    if (payload.condition === 'Good') {
      loan.status = 'Returned';
      if (item) item.available_qty = Math.min(item.total_qty, item.available_qty + loan.qty);
      return { ok: true, tx_id: loan.tx_id, status: 'Returned', available_qty: item?.available_qty ?? 0 };
    }

    // Damaged flow
    loan.status = 'Disputed';
    if (item) item.condition_status = 'Maintenance';
    const borrower = db.users.find((u) => u.email.toLowerCase() === loan.borrower_email.toLowerCase());
    if (borrower) borrower.standing = 'Restricted';

    const dispute_id = `DSP-2026-${String(db.disputes.length + 1).padStart(3, '0')}`;
    db.disputes.unshift({
      dispute_id,
      tx_id: loan.tx_id,
      item_id: loan.item_id,
      borrower_email: loan.borrower_email,
      reported_by: staff.email,
      opened_at: nowStr,
      severity: payload.severity || 'Minor',
      evidence_urls: payload.return_photo_url || '',
      student_statement: '',
      staff_notes: payload.staff_notes || 'Damage flagged on return.',
      status: 'Evidence Requested',
      resolution_date: '',
    });
    return { ok: true, tx_id: loan.tx_id, status: 'Disputed', dispute_id };
  }

  if (action === 'submit_dispute_statement') {
    const dispute = db.disputes.find((d) => d.dispute_id === payload.dispute_id);
    if (!dispute) throw new Error('Dispute case not found.');
    if (dispute.borrower_email.toLowerCase() !== String(payload.borrower_email).toLowerCase()) {
      throw new Error('Only the borrower named on this dispute can submit a statement.');
    }
    dispute.student_statement = String(payload.student_statement || '').trim();
    dispute.status = 'Under Review';
    return { ok: true, dispute_id: dispute.dispute_id, status: 'Under Review' };
  }

  if (action === 'resolve_dispute') {
    const staff = db.users.find((u) => u.email.toLowerCase() === String(payload.staff_email).toLowerCase());
    if (!staff || !isStaffRole(staff.role)) throw new Error('Staff role required to resolve disputes.');
    const dispute = db.disputes.find((d) => d.dispute_id === payload.dispute_id);
    if (!dispute) throw new Error('Dispute case not found.');

    dispute.status = payload.resolution;
    dispute.resolution_date = nowStr;
    if (payload.staff_notes) {
      dispute.staff_notes = dispute.staff_notes
        ? `${dispute.staff_notes}\n[Resolution] ${payload.staff_notes}`
        : payload.staff_notes;
    }

    const borrower = db.users.find((u) => u.email.toLowerCase() === dispute.borrower_email.toLowerCase());
    if (borrower && (payload.resolution === 'Resolved - Wear & Tear' || payload.clear_standing)) {
      borrower.standing = 'Good';
    }

    if (payload.restore_item_stock) {
      const item = db.inventory.find((i) => i.item_id === dispute.item_id);
      const loan = db.borrow_logs.find((l) => l.tx_id === dispute.tx_id);
      if (item) {
        item.condition_status = 'Good';
        item.available_qty = Math.min(item.total_qty, item.available_qty + (loan?.qty || 1));
      }
    }

    return { ok: true, dispute_id: dispute.dispute_id, status: dispute.status };
  }

  if (action === 'upload_photo') {
    // In preview mode, return the compressed data URL so before/after preview works seamlessly
    return {
      ok: true,
      photo_url: payload.base64_data,
    };
  }

  if (action === 'ask_llm') {
    return {
      ok: true,
      offline: true,
      answer:
        'Local RAI LLM is currently offline (unconfigured in preview mode). Once your Apps Script URL is set in js/config.js and LLM_ENABLED is active on the backend, I will answer live inventory questions directly from the Google Sheet.',
    };
  }

  throw new Error(`Unsupported action: ${action}`);
}

/* =========================================================================
 * Public API Endpoints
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
    return {
      ok: true,
      auth_user: initPreviewDb().users[0],
    };
  }
  return apiPost(
    {
      action: 'verify_session',
      id_token: idToken,
    },
    { skipAuthErrorHandler: true }
  );
}

export async function checkHealth() {
  if (!isAppsScriptConfigured()) {
    return {
      ok: true,
      service: 'RAI Inventory Preview Mode',
      timestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      preview_mode: true,
    };
  }
  return apiGet({ action: 'health' });
}

export async function fetchDashboard(refresh = false) {
  if (!isAppsScriptConfigured()) {
    await new Promise((r) => setTimeout(r, 250));
    return buildPreviewSnapshot();
  }

  if (state.authConfig.require_auth) {
    return apiPost({
      action: 'get_dashboard',
      id_token: getStoredIdToken(),
      refresh: Boolean(refresh),
    });
  }

  return apiGet({
    action: 'dashboard',
    refresh: refresh ? '1' : undefined,
  });
}

export async function requestBorrow(params) {
  const payload = {
    action: 'request_borrow',
    borrower_email: params.borrower_email,
    item_id: params.item_id,
    qty: Number(params.qty),
    due_date: params.due_date || undefined,
    checkout_photo_url: params.checkout_photo_url || '',
    notes: params.notes || '',
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('request_borrow', payload);
  return apiPost(payload);
}

export async function approveBorrow(params) {
  const payload = {
    action: 'approve_borrow',
    tx_id: params.tx_id,
    staff_email: params.staff_email,
    checkout_photo_url: params.checkout_photo_url || '',
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('approve_borrow', payload);
  return apiPost(payload);
}

export async function returnItem(params) {
  const payload = {
    action: 'return_item',
    tx_id: params.tx_id,
    staff_email: params.staff_email,
    condition: params.condition, // 'Good' | 'Damaged'
    severity: params.severity || undefined,
    return_photo_url: params.return_photo_url || '',
    staff_notes: params.staff_notes || '',
    notes: params.notes || '',
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('return_item', payload);
  return apiPost(payload);
}

export async function submitDisputeStatement(params) {
  const payload = {
    action: 'submit_dispute_statement',
    dispute_id: params.dispute_id,
    borrower_email: params.borrower_email,
    student_statement: params.student_statement,
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('submit_dispute_statement', payload);
  return apiPost(payload);
}

export async function resolveDispute(params) {
  const payload = {
    action: 'resolve_dispute',
    dispute_id: params.dispute_id,
    staff_email: params.staff_email,
    resolution: params.resolution, // 'Resolved - Wear & Tear' | 'Resolved - Liable'
    staff_notes: params.staff_notes || '',
    clear_standing: Boolean(params.clear_standing),
    restore_item_stock: Boolean(params.restore_item_stock),
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('resolve_dispute', payload);
  return apiPost(payload);
}

export async function uploadPhoto(params) {
  const payload = {
    action: 'upload_photo',
    base64_data: params.base64_data,
    mime_type: params.mime_type || 'image/jpeg',
    file_name: params.file_name || `evidence_${Date.now()}.jpg`,
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('upload_photo', payload);
  return apiPost(payload);
}

export async function askLlm(question) {
  const payload = {
    action: 'ask_llm',
    question: String(question || '').trim(),
  };
  if (!isAppsScriptConfigured()) return handlePreviewMutation('ask_llm', payload);
  return apiPost(payload);
}
