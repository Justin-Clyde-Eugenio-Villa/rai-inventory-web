/**
 * RAI Inventory Web App — v3 Modal Builders & Photo Uploader
 * ---------------------------------------------------------------------------
 * Builds interactive modals for:
 *  - Reusable compressed photo uploader (using CONFIG.IMAGE_MAX_DIMENSION_PX & quality)
 *  - Add-to-Cart modal (Public/Reserved pool selector, Bulk support)
 *  - Edit Request modal (Pending requests)
 *  - User Return modal (photo + location required)
 *  - Confirm Handover modal (Admin)
 *  - Confirm Receipt & Admin Takes Reclaim modals (Admin)
 *  - Return Inspection modal (live Good + Damaged + Lost === approved_qty)
 *  - Corrective Resolution modal (Admin Restock vs. Write-Off rules)
 *  - Borrower Corrective Response modal (Student & Lecturer dispute / note)
 *  - Admin Stock Editor modal (Add / Edit Item, Bulk toggle, Public/Reserved split)
 */

import {
  state,
  escapeHtml,
  sanitizeUrl,
  getDisplayImageUrl,
  getTodayMidnight,
  toYmd,
  formatDateShort,
  formatDateTime,
  getDefaultDueDate,
  getExpiryInfo,
  checkItemCartEligibility,
  isAdmin,
  canSeePoolSplit,
  canShowItemIds,
  canManageStock,
  canViewBorrowerProfiles,
  getDefaultPoolForRole,
  getVisibleStockCounts,
  getItemById,
  getUserByEmail,
  getEnrichedLoans,
  getEnrichedBrokenInventory,
  parseNumber,
} from './state.js?v=4.2';
import { compressImageFile, uploadPhoto } from './api.js?v=4.2';
import { getRoleBadgeClasses, getStandingBadgeClasses } from './auth.js?v=4.2';

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function closeModal(modalId, { force = false } = {}) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  if (modalId === 'modal-line-id' && modal.dataset.blocking === '1' && !force) {
    return;
  }
  modal.classList.add('hidden');
  if (modalId === 'modal-action') {
    const content = document.getElementById('modal-action-content');
    if (content) {
      content.classList.remove('max-w-2xl');
      content.classList.add('max-w-lg');
    }
  }
  const anyStillOpen = document.querySelector('.rai-modal:not(.hidden)');
  const loginOpen = !document.getElementById('auth-login-overlay')?.classList.contains('hidden');
  if (!anyStillOpen && !loginOpen) {
    document.body.classList.remove('overflow-hidden');
  }
}

/* =========================================================================
 * Reusable Compressed Photo Uploader Widget
 * ========================================================================= */

export function renderPhotoUploaderHtml({ prefix, label, required = false, existingUrl = '' }) {
  const safeExisting = sanitizeUrl(existingUrl);
  const existingThumb = getDisplayImageUrl(safeExisting, 500);

  return `
    <div class="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200/90" data-uploader-root="${prefix}">
      <div class="flex items-center justify-between gap-2">
        <label class="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <i data-lucide="camera" class="w-3.5 h-3.5 text-[#F97316]"></i>
          <span>${escapeHtml(label)}</span>
          ${
            required
              ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-100 text-[#EA580C]">Required</span>`
              : `<span class="text-[10px] font-medium text-slate-400">(Optional)</span>`
          }
        </label>
        <span id="${prefix}-upload-badge" class="text-[11px] font-semibold text-slate-500"></span>
      </div>

      <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <label class="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-dashed border-orange-300 bg-white hover:bg-orange-50/70 text-xs font-bold text-[#EA580C] cursor-pointer transition">
          <i data-lucide="upload-cloud" class="w-4 h-4"></i>
          <span>Capture / Upload Photo (auto-compressed JPEG)</span>
          <input
            type="file"
            id="${prefix}-file-input"
            accept="image/*"
            capture="environment"
            class="hidden"
          />
        </label>
      </div>

      <div id="${prefix}-preview-box" class="${existingThumb ? '' : 'hidden'} flex items-center gap-3 p-2 rounded-lg bg-white border border-slate-200">
        <img
          id="${prefix}-preview-img"
          src="${escapeHtml(existingThumb)}"
          alt="Uploaded evidence preview"
          class="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
        />
        <div class="min-w-0 flex-1 text-xs">
          <p id="${prefix}-preview-meta" class="font-semibold text-slate-800 truncate">${existingThumb ? 'Photo attached' : ''}</p>
          <p class="text-[11px] text-slate-500 truncate">Ready to submit</p>
        </div>
        <button
          type="button"
          id="${prefix}-clear-photo"
          class="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"
          title="Remove photo"
        >
          <i data-lucide="trash-2" class="w-4 h-4"></i>
        </button>
      </div>

      <div id="${prefix}-upload-warning" class="hidden text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2"></div>

      <div>
        <label for="${prefix}-photo-url" class="block text-[11px] font-semibold text-slate-500 mb-1">
          Photo URL (auto-filled on Drive upload, or paste URL)
        </label>
        <input
          type="url"
          id="${prefix}-photo-url"
          name="photo_url"
          value="${escapeHtml(safeExisting)}"
          ${required ? 'required' : ''}
          placeholder="https://drive.google.com/file/d/.../view"
          class="w-full text-xs font-mono-code rounded-lg border border-slate-200 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>
    </div>
  `;
}

export function bindPhotoUploader(prefix, notify) {
  const fileInput = document.getElementById(`${prefix}-file-input`);
  const urlInput = document.getElementById(`${prefix}-photo-url`);
  const badge = document.getElementById(`${prefix}-upload-badge`);
  const previewBox = document.getElementById(`${prefix}-preview-box`);
  const previewImg = document.getElementById(`${prefix}-preview-img`);
  const previewMeta = document.getElementById(`${prefix}-preview-meta`);
  const warnBox = document.getElementById(`${prefix}-upload-warning`);
  const clearBtn = document.getElementById(`${prefix}-clear-photo`);

  if (!fileInput || !urlInput) return;

  urlInput.addEventListener('change', () => {
    const val = sanitizeUrl(urlInput.value);
    if (val) {
      previewImg.src = getDisplayImageUrl(val, 400);
      previewMeta.textContent = 'Photo URL attached';
      previewBox.classList.remove('hidden');
    } else {
      previewBox.classList.add('hidden');
    }
  });

  clearBtn?.addEventListener('click', () => {
    urlInput.value = '';
    fileInput.value = '';
    previewBox.classList.add('hidden');
    if (badge) badge.textContent = '';
    if (warnBox) warnBox.classList.add('hidden');
  });

  fileInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (warnBox) warnBox.classList.add('hidden');
    if (badge) {
      badge.className = 'text-[11px] font-bold text-[#EA580C]';
      badge.textContent = 'Compressing…';
    }

    try {
      const compressed = await compressImageFile(file);
      previewImg.src = compressed.dataUrl;
      previewMeta.textContent = `${compressed.width}×${compressed.height}px · ${compressed.sizeKB} KB JPEG`;
      previewBox.classList.remove('hidden');

      if (badge) badge.textContent = 'Uploading to Drive…';

      const res = await uploadPhoto({
        base64_data: compressed.dataUrl,
        mime_type: compressed.mimeType,
        file_name: compressed.fileName,
      });

      urlInput.value = res.photo_url || '';
      if (badge) {
        badge.className = 'text-[11px] font-bold text-emerald-700';
        badge.textContent = state.isPreviewMode ? 'Attached (Preview)' : 'Uploaded to Drive';
      }
      notify?.('Evidence photo compressed and uploaded.', 'success', 2600);
    } catch (err) {
      if (err?.authError) return;
      const msg = err?.message || 'Drive upload failed.';
      if (badge) {
        badge.className = 'text-[11px] font-bold text-amber-700';
        badge.textContent = 'Upload failed';
      }
      if (warnBox) {
        warnBox.textContent = `Photo upload could not complete (${msg}). You can paste a valid photo URL below.`;
        warnBox.classList.remove('hidden');
      }
      notify?.(`Photo upload failed: ${msg}`, 'warning', 5500);
    }
  });
}

/* =========================================================================
 * 1. ADD-TO-CART MODAL (Catalog / QR Lookup)
 * ========================================================================= */

export function openAddToCartModal(itemId, notify) {
  const item = getItemById(itemId);
  if (!item) {
    notify?.(`Item ${itemId} was not found in your accessible catalog.`, 'warning');
    return;
  }

  const modal = document.getElementById('modal-borrow');
  const content = document.getElementById('modal-borrow-content');
  if (!modal || !content) return;

  const eligibility = checkItemCartEligibility(item);
  const expiry = getExpiryInfo(item);
  const todayStr = toYmd(getTodayMidnight());
  const defaultDue = getDefaultDueDate();
  const admin = isAdmin();
  const showIds = canShowItemIds();
  const hasReserved = admin && (item.reserved_total_qty > 0 || item.reserved_available_qty > 0);
  const defaultPool = admin ? eligibility.pools[0] || 'Public' : getDefaultPoolForRole();
  const visibleCounts = getVisibleStockCounts(item, admin);

  const getPoolMax = (pool) => {
    if (item.is_bulk) return 9999;
    if (!admin) return Math.max(1, visibleCounts.available_qty);
    return pool === 'Reserved'
      ? Math.max(1, item.reserved_available_qty)
      : Math.max(1, item.public_available_qty);
  };

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          ${showIds ? `<span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-[#F97316] text-white">${escapeHtml(item.item_id)}</span>` : ''}
          ${item.is_bulk ? `<span class="text-[10px] font-extrabold px-2 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">BULK</span>` : ''}
          <span class="text-xs font-semibold text-slate-500">${escapeHtml([item.location, item.detailed_loc].filter(Boolean).join(' · ') || 'Lab Storage')}</span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 truncate mt-1">${escapeHtml(item.name)}</h3>
      </div>
      <button type="button" data-close-modal="modal-borrow" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-add-to-cart" data-item-id="${escapeHtml(item.item_id)}" class="p-5 space-y-4">
      <!-- Availability Summary -->
      ${
        admin
          ? `
            <div class="grid ${hasReserved ? 'grid-cols-3' : 'grid-cols-2'} gap-2 text-center">
              <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-bold uppercase text-slate-400">Public Pool</div>
                <div class="text-sm font-extrabold font-mono-code text-slate-900 mt-0.5">
                  ${item.is_bulk ? 'BULK' : `${escapeHtml(item.public_available_qty)} / ${escapeHtml(item.public_total_qty)}`}
                </div>
              </div>
              ${
                hasReserved
                  ? `
                    <div class="p-2.5 rounded-xl bg-sky-50/70 border border-sky-200">
                      <div class="text-[10px] font-bold uppercase text-sky-600">Reserved Pool</div>
                      <div class="text-sm font-extrabold font-mono-code text-sky-900 mt-0.5">
                        ${item.is_bulk ? 'BULK' : `${escapeHtml(item.reserved_available_qty)} / ${escapeHtml(item.reserved_total_qty)}`}
                      </div>
                    </div>
                  `
                  : ''
              }
              <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-bold uppercase text-slate-400">Expiry / Status</div>
                <div class="text-xs font-bold ${
                  expiry.state === 'expired' ? 'text-red-600' : expiry.state === 'expiring_7d' ? 'text-[#EA580C]' : 'text-slate-800'
                } mt-1 truncate">${escapeHtml(expiry.state !== 'none' ? expiry.shortLabel : item.item_status)}</div>
              </div>
            </div>
          `
          : `
            <div class="grid grid-cols-2 gap-2 text-center">
              <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-bold uppercase text-slate-400">Available</div>
                <div class="text-sm font-extrabold font-mono-code text-slate-900 mt-0.5">
                  ${item.is_bulk ? 'BULK' : escapeHtml(visibleCounts.available_qty)}
                </div>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <div class="text-[10px] font-bold uppercase text-slate-400">Expiry / Status</div>
                <div class="text-xs font-bold ${
                  expiry.state === 'expired' ? 'text-red-600' : expiry.state === 'expiring_7d' ? 'text-[#EA580C]' : 'text-slate-800'
                } mt-1 truncate">${escapeHtml(expiry.state !== 'none' ? expiry.shortLabel : item.item_status)}</div>
              </div>
            </div>
          `
      }

      ${
        !eligibility.allowed
          ? `
            <div class="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
              <p class="font-extrabold flex items-center gap-1.5 text-red-800">
                <i data-lucide="shield-ban" class="w-4 h-4"></i>
                Cannot Add to Cart
              </p>
              <ul class="list-disc pl-5 space-y-0.5 text-red-800">
                ${eligibility.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
              </ul>
            </div>
          `
          : ''
      }

      ${
        hasReserved
          ? `
            <div>
              <label for="cart-add-pool" class="block text-xs font-bold text-slate-700 mb-1">Select Stock Pool</label>
              <select
                id="cart-add-pool"
                name="pool_type"
                ${!eligibility.allowed ? 'disabled' : ''}
                class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#F97316]"
              >
                <option value="Public" ${defaultPool === 'Public' ? 'selected' : ''} ${!item.is_bulk && item.public_available_qty <= 0 ? 'disabled' : ''}>
                  Public Pool (${item.is_bulk ? 'BULK' : `${item.public_available_qty} available`})
                </option>
                <option value="Reserved" ${defaultPool === 'Reserved' ? 'selected' : ''} ${!item.is_bulk && item.reserved_available_qty <= 0 ? 'disabled' : ''}>
                  Reserved Pool (${item.is_bulk ? 'BULK' : `${item.reserved_available_qty} available`})
                </option>
              </select>
            </div>
          `
          : `<input type="hidden" id="cart-add-pool" name="pool_type" value="${escapeHtml(defaultPool)}" />`
      }

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="cart-add-qty" class="block text-xs font-bold text-slate-700 mb-1">
            Quantity ${item.is_bulk ? '<span class="text-[#D97706] font-semibold">(Bulk — any qty)</span>' : ''}
          </label>
          <input
            type="number"
            id="cart-add-qty"
            name="qty"
            min="1"
            ${item.is_bulk ? '' : `max="${getPoolMax(defaultPool)}"`}
            value="1"
            required
            ${!eligibility.allowed ? 'disabled' : ''}
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
          />
        </div>
        <div>
          <label for="cart-add-due" class="block text-xs font-bold text-slate-700 mb-1">
            Requested Due Date
          </label>
          <input
            type="date"
            id="cart-add-due"
            name="due_date"
            min="${todayStr}"
            value="${defaultDue}"
            required
            ${!eligibility.allowed ? 'disabled' : ''}
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
          />
        </div>
      </div>

      <div>
        <label for="cart-add-notes" class="block text-xs font-bold text-slate-700 mb-1">Item Notes (Optional)</label>
        <textarea
          id="cart-add-notes"
          name="notes"
          rows="2"
          placeholder="Specific configuration, cable type, or lab usage…"
          ${!eligibility.allowed ? 'disabled' : ''}
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-borrow" class="px-4 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button
          type="submit"
          ${!eligibility.allowed ? 'disabled' : ''}
          class="btn-rai-primary inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold"
        >
          <i data-lucide="shopping-cart" class="w-4 h-4"></i>
          <span>Add to Cart</span>
        </button>
      </div>
    </form>
  `;

  // Dynamically update max qty when Lecturer+ switches pool
  const poolSel = document.getElementById('cart-add-pool');
  const qtyInput = document.getElementById('cart-add-qty');
  if (poolSel && poolSel.tagName === 'SELECT' && qtyInput && !item.is_bulk) {
    poolSel.addEventListener('change', () => {
      const cap = getPoolMax(poolSel.value);
      qtyInput.max = String(cap);
      if (Number(qtyInput.value) > cap) qtyInput.value = String(cap);
    });
  }

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
}

/* =========================================================================
 * 2. EDIT PENDING REQUEST MODAL (Pending Advisor / Pending Approval)
 * ========================================================================= */

export function openEditRequestModal(txId) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const item = loan.item;
  const admin = isAdmin();
  const showIds = canShowItemIds();
  const hasReserved = admin && item && (item.reserved_total_qty > 0 || item.reserved_available_qty > 0);
  const defaultHiddenPool = admin ? loan.pool_type || 'Public' : getDefaultPoolForRole();
  const todayStr = toYmd(getTodayMidnight());

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-[#F59E0B] text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Edit Pending Request</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-edit-request" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
        <p class="font-extrabold text-slate-900">${escapeHtml(loan.displayName)}</p>
        <p class="text-slate-500 font-mono-code mt-0.5">${showIds ? `${escapeHtml(loan.item_id)} · ` : ''}Current Status: ${escapeHtml(loan.effective_status || loan.status)}</p>
      </div>

      ${
        hasReserved
          ? `
            <div>
              <label for="edit-req-pool" class="block text-xs font-bold text-slate-700 mb-1">Pool</label>
              <select id="edit-req-pool" name="pool_type" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#F97316]">
                <option value="Public" ${loan.pool_type === 'Public' ? 'selected' : ''}>Public Pool</option>
                <option value="Reserved" ${loan.pool_type === 'Reserved' ? 'selected' : ''}>Reserved Pool</option>
              </select>
            </div>
          `
          : `<input type="hidden" id="edit-req-pool" name="pool_type" value="${escapeHtml(defaultHiddenPool)}" />`
      }

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="edit-req-qty" class="block text-xs font-bold text-slate-700 mb-1">Requested Quantity</label>
          <input
            type="number"
            id="edit-req-qty"
            name="requested_qty"
            min="1"
            value="${escapeHtml(loan.requested_qty)}"
            required
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          />
        </div>
        <div>
          <label for="edit-req-due" class="block text-xs font-bold text-slate-700 mb-1">Requested Due Date</label>
          <input
            type="date"
            id="edit-req-due"
            name="requested_due_date"
            min="${todayStr}"
            value="${escapeHtml(loan.requested_due_date || loan.due_date || getDefaultDueDate())}"
            required
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          />
        </div>
      </div>

      <div>
        <label for="edit-req-notes" class="block text-xs font-bold text-slate-700 mb-1">Request Notes</label>
        <textarea
          id="edit-req-notes"
          name="user_notes"
          rows="2"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        >${escapeHtml(loan.user_notes)}</textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">Save Changes</button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
}

/* =========================================================================
 * 3. USER RETURN MODAL (Requires Photo + Return Location)
 * ========================================================================= */

export function openUserReturnModal(txId, notify) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-teal-100 bg-teal-50/70 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-teal-600 text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Submit Equipment Return</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-user-return" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-0.5">
        <p class="font-extrabold text-slate-900">${escapeHtml(loan.displayName)} (Qty: ${escapeHtml(loan.qty)})</p>
        <p class="text-slate-500">Both a <strong>return photo</strong> and the <strong>drop-off location</strong> are required so lab Admins can confirm receipt.</p>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'userret',
        label: 'Return Evidence Photo',
        required: true,
      })}

      <div>
        <label for="userret-location" class="block text-xs font-bold text-slate-700 mb-1">
          Return Location <span class="text-red-500">*</span>
        </label>
        <input
          type="text"
          id="userret-location"
          name="return_location"
          required
          placeholder="e.g. ECC-802 Return Shelf B / Lab Staff Desk"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>

      <div>
        <label for="userret-note" class="block text-xs font-bold text-slate-700 mb-1">Return Note (Optional)</label>
        <textarea
          id="userret-note"
          name="return_user_note"
          rows="2"
          placeholder="Condition notes, missing cables, or drop-off details…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">Submit Return</button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('userret', notify);
  refreshIcons();
}

/* =========================================================================
 * 4. HANDOVER MODAL (Admin: Waiting for Collection -> Active)
 * ========================================================================= */

export function openHandoverModal(txId, notify) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const requirePhoto = Boolean(loan.item?.requires_photo_proof);

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-[#F97316] text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Confirm Physical Handover</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-confirm-handover" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
        <p><strong>Item:</strong> ${escapeHtml(loan.displayName)} (<span class="font-mono-code">${escapeHtml(loan.item_id)}</span>)</p>
        <p><strong>Borrower:</strong> ${escapeHtml(loan.borrowerDisplayName)} · <strong>Approved Qty:</strong> ${escapeHtml(loan.qty)}${isAdmin() ? ` (${escapeHtml(loan.pool_type)})` : ''}</p>
      </div>

      <div>
        <label for="handover-units" class="block text-xs font-bold text-slate-700 mb-1">Assigned Unit Serials / Asset Tags</label>
        <input
          type="text"
          id="handover-units"
          name="assigned_units"
          value="${escapeHtml(loan.assigned_units)}"
          placeholder="e.g. RPI5-04, RPI5-05"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'handover',
        label: 'Handover Condition Photo',
        required: requirePhoto,
        existingUrl: loan.handover_photo_url,
      })}

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">Confirm Pickup &amp; Activate</button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('handover', notify);
  refreshIcons();
}

/* =========================================================================
 * 5. RETURN CONFIRMATION & ADMIN TAKES (RECLAIM) MODALS (Admin)
 * ========================================================================= */

export function openConfirmReturnModal(txId, { mode = 'confirm' } = {}, notify) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const isAdminTakes = mode === 'admin_takes';
  const userThumb = getDisplayImageUrl(loan.return_photo_url, 600);

  content.innerHTML = `
    <div class="px-5 py-4 border-b ${isAdminTakes ? 'border-amber-200 bg-amber-50/80' : 'border-emerald-100 bg-emerald-50/70'} flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded ${isAdminTakes ? 'bg-[#D97706]' : 'bg-emerald-600'} text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">
          ${isAdminTakes ? 'Admin Takes (Direct Reclaim)' : 'Return Confirmation — Confirm Receipt'}
        </h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-confirm-return" data-tx-id="${escapeHtml(loan.tx_id)}" data-mode="${isAdminTakes ? 'admin_takes' : 'confirm'}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
        <p><strong>Item:</strong> ${escapeHtml(loan.displayName)} · Qty: <strong>${escapeHtml(loan.qty)}</strong></p>
        <p><strong>Borrower:</strong> ${escapeHtml(loan.borrowerDisplayName)}</p>
        ${
          !isAdminTakes && loan.return_location
            ? `<p><strong>User Drop-off Location:</strong> ${escapeHtml(loan.return_location)}</p>`
            : ''
        }
        ${
          !isAdminTakes && loan.return_user_note
            ? `<p><strong>User Note:</strong> "${escapeHtml(loan.return_user_note)}"</p>`
            : ''
        }
        <p class="text-indigo-700 font-semibold pt-0.5">Advances loan to <strong>Pending Inspection</strong>.</p>
      </div>

      ${
        !isAdminTakes && userThumb
          ? `
            <div class="flex items-center gap-3 p-2.5 rounded-xl bg-white border border-slate-200">
              <img src="${escapeHtml(userThumb)}" alt="User return photo" class="w-16 h-16 rounded-lg object-cover border border-slate-200" />
              <div class="text-xs">
                <p class="font-bold text-slate-800">User Return Photo Attached</p>
                <a href="${escapeHtml(sanitizeUrl(loan.return_photo_url))}" target="_blank" rel="noopener noreferrer" class="text-[#EA580C] font-semibold hover:underline">Open Full Photo ↗</a>
              </div>
            </div>
          `
          : ''
      }

      ${
        isAdminTakes
          ? `
            ${renderPhotoUploaderHtml({
              prefix: 'admintakes',
              label: 'Reclaim Evidence Photo',
              required: true,
            })}
            <div>
              <label for="admintakes-location" class="block text-xs font-bold text-slate-700 mb-1">
                Collection / Storage Location <span class="text-red-500">*</span>
              </label>
              <input
                type="text"
                id="admintakes-location"
                name="return_location"
                required
                placeholder="e.g. Reclaimed from ECC-803 Bench 2"
                class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
              />
            </div>
          `
          : ''
      }

      <div>
        <label for="confirm-return-admin-note" class="block text-xs font-bold text-slate-700 mb-1">Admin Receipt Note (Optional)</label>
        <textarea
          id="confirm-return-admin-note"
          name="return_admin_note"
          rows="2"
          placeholder="Condition on receipt, handover notes…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="${isAdminTakes ? 'btn-rai-amber' : 'bg-emerald-600 hover:bg-emerald-700 text-white'} px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
          ${isAdminTakes ? 'Confirm Admin Takes' : 'Confirm Receipt'}
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  if (isAdminTakes) bindPhotoUploader('admintakes', notify);
  refreshIcons();
}

/* =========================================================================
 * 6. INSPECTION MODAL (Split approved_qty -> Good + Damaged + Lost)
 * ========================================================================= */

export function openInspectReturnModal(txId, notify) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const targetQty = Math.max(1, parseNumber(loan.approved_qty ?? loan.qty, 1));

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-indigo-100 bg-indigo-50/70 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-600 text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Physical Return Inspection</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-inspect-return" data-tx-id="${escapeHtml(loan.tx_id)}" data-target-qty="${targetQty}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
        <div>
          <p class="font-extrabold text-slate-900">${escapeHtml(loan.displayName)}</p>
          <p class="text-slate-500">${escapeHtml(loan.borrowerDisplayName)}${isAdmin() ? ` · Pool: ${escapeHtml(loan.pool_type)}` : ''}</p>
        </div>
        <div class="text-right shrink-0">
          <div class="text-[10px] font-bold uppercase text-slate-400">Approved Qty</div>
          <div class="text-lg font-extrabold font-mono-code text-slate-900">${targetQty}</div>
        </div>
      </div>

      <!-- 3-Way Quantity Split with Live Validation -->
      <div class="space-y-2">
        <div class="grid grid-cols-3 gap-2.5">
          <div class="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <label for="inspect-good-qty" class="block text-[11px] font-extrabold text-emerald-800 mb-1">Good Qty</label>
            <input type="number" id="inspect-good-qty" name="good_qty" min="0" max="${targetQty}" value="${targetQty}" required class="w-full rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-sm font-mono-code font-extrabold text-emerald-900 focus:outline-none focus:ring-2 focus:ring-emerald-500" />
          </div>
          <div class="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200">
            <label for="inspect-damaged-qty" class="block text-[11px] font-extrabold text-amber-900 mb-1">Damaged Qty</label>
            <input type="number" id="inspect-damaged-qty" name="damaged_qty" min="0" max="${targetQty}" value="0" required class="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-sm font-mono-code font-extrabold text-amber-950 focus:outline-none focus:ring-2 focus:ring-[#F59E0B]" />
          </div>
          <div class="p-2.5 rounded-xl bg-red-50/70 border border-red-200">
            <label for="inspect-lost-qty" class="block text-[11px] font-extrabold text-red-800 mb-1">Lost Qty</label>
            <input type="number" id="inspect-lost-qty" name="lost_qty" min="0" max="${targetQty}" value="0" required class="w-full rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-sm font-mono-code font-extrabold text-red-900 focus:outline-none focus:ring-2 focus:ring-red-500" />
          </div>
        </div>

        <div id="inspect-sum-indicator" class="px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between bg-emerald-50 text-emerald-800 border-emerald-200">
          <span>Quantity Split Check (Good + Damaged + Lost)</span>
          <span class="font-mono-code">${targetQty} / ${targetQty} ✓</span>
        </div>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'inspect',
        label: 'Damage Evidence Photo (if Damaged > 0)',
        required: false,
      })}

      <div>
        <label for="inspect-notes" class="block text-xs font-bold text-slate-700 mb-1">Inspection Notes</label>
        <textarea
          id="inspect-notes"
          name="inspection_notes"
          rows="2"
          placeholder="Document hardware check, defects, or missing parts…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        ></textarea>
      </div>

      <label class="flex items-start gap-2.5 p-3 rounded-xl bg-red-50/60 border border-red-200 text-xs text-red-950 cursor-pointer">
        <input type="checkbox" id="inspect-restrict-borrower" name="restrict_borrower" class="mt-0.5 w-4 h-4 rounded border-red-300 text-red-600 focus:ring-red-500" />
        <span><strong>Restrict Borrower Standing</strong> — block ${escapeHtml(loan.borrowerDisplayName)} from borrowing until corrective cases are resolved</span>
      </label>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" id="btn-submit-inspect" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
          Submit Inspection
        </button>
      </div>
    </form>
  `;

  // Live sum === approved_qty validator
  const goodEl = document.getElementById('inspect-good-qty');
  const dmgEl = document.getElementById('inspect-damaged-qty');
  const lostEl = document.getElementById('inspect-lost-qty');
  const sumBox = document.getElementById('inspect-sum-indicator');
  const submitBtn = document.getElementById('btn-submit-inspect');
  const restrictChk = document.getElementById('inspect-restrict-borrower');

  const validateSplit = () => {
    const g = Math.max(0, parseInt(goodEl.value || '0', 10) || 0);
    const d = Math.max(0, parseInt(dmgEl.value || '0', 10) || 0);
    const l = Math.max(0, parseInt(lostEl.value || '0', 10) || 0);
    const total = g + d + l;
    const valid = total === targetQty;

    sumBox.className = valid
      ? 'px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between bg-emerald-50 text-emerald-800 border-emerald-200'
      : 'px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between bg-red-50 text-red-800 border-red-300';
    sumBox.innerHTML = `
      <span>${valid ? 'Quantity split matches approved total' : `Sum must equal ${targetQty} (currently ${total})`}</span>
      <span class="font-mono-code">${total} / ${targetQty} ${valid ? '✓' : '✗'}</span>
    `;
    if (submitBtn) submitBtn.disabled = !valid;
    if (restrictChk && (d > 0 || l > 0) && !restrictChk.dataset.touched) {
      restrictChk.checked = true;
    }
  };

  restrictChk?.addEventListener('change', () => {
    restrictChk.dataset.touched = '1';
  });
  [goodEl, dmgEl, lostEl].forEach((el) => el?.addEventListener('input', validateSplit));

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('inspect', notify);
  refreshIcons();
}

/* =========================================================================
 * 7. CORRECTIVE RESOLUTION MODAL (Admin — Restock vs. Write-Off Rules)
 * ========================================================================= */

export function openResolveCorrectiveModal(brokenId, notify) {
  const row = getEnrichedBrokenInventory().find((b) => b.broken_id === brokenId);
  if (!row) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const isLost = String(row.issue_type || '').toLowerCase() === 'lost';
  const maxQty = Math.max(1, parseNumber(row.remaining_qty || row.qty, 1));
  const hasBorrowerResponse = Boolean(row.borrower_action || row.borrower_note);

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <div class="flex items-center gap-2">
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(row.broken_id)}</span>
          <span class="text-[11px] font-extrabold px-2 py-0.5 rounded-full ${isLost ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'}">
            ${escapeHtml(row.issue_type)}
          </span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Corrective Session — Resolve Case</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-resolve-corrective" data-broken-id="${escapeHtml(row.broken_id)}" data-issue-type="${isLost ? 'Lost' : 'Damaged'}" class="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
        <p class="font-extrabold text-slate-900">${escapeHtml(row.displayName)} (<span class="font-mono-code">${escapeHtml(row.item_id)}</span>)</p>
        <p class="text-slate-600">TX ${escapeHtml(row.tx_id || '—')} · Borrower: <strong>${escapeHtml(row.borrowerDisplayName)}</strong> · Open Qty: <strong class="font-mono-code">${maxQty}</strong></p>
        ${row.inspection_notes ? `<p class="text-slate-500 pt-0.5">Inspection: ${escapeHtml(row.inspection_notes)}</p>` : ''}
      </div>

      ${
        hasBorrowerResponse
          ? `
            <div class="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 space-y-1">
              <div class="flex items-center justify-between gap-2">
                <span class="font-extrabold text-sky-900 inline-flex items-center gap-1.5">
                  <i data-lucide="message-square-quote" class="w-3.5 h-3.5"></i>
                  Borrower Response
                </span>
                ${row.borrower_updated_at ? `<span class="text-[10px] font-mono-code text-sky-700">${escapeHtml(formatDateTime(row.borrower_updated_at))}</span>` : ''}
              </div>
              ${row.borrower_action ? `<p><strong>Proposed Action:</strong> <span class="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-bold">${escapeHtml(row.borrower_action)}</span></p>` : ''}
              ${row.borrower_note ? `<p class="text-sky-900 leading-relaxed">"${escapeHtml(row.borrower_note)}"</p>` : ''}
            </div>
          `
          : `<p class="text-[11px] text-slate-500 italic">No borrower response submitted yet — Admins can resolve immediately at any time.</p>`
      }

      <!-- Corrective Policy Controls -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="corr-action" class="block text-xs font-bold text-slate-700 mb-1">Resolution Action</label>
          ${
            isLost
              ? `
                <input type="text" value="Lost" readonly class="w-full rounded-xl border border-slate-200 bg-slate-100 px-3.5 py-2 text-sm font-bold text-slate-700" />
                <input type="hidden" id="corr-action" name="resolution_action" value="Lost" />
              `
              : `
                <select id="corr-action" name="resolution_action" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]">
                  <option value="Repaired" selected>Repaired</option>
                  <option value="Irreparable">Irreparable</option>
                </select>
              `
          }
        </div>

        <div>
          <label for="corr-comp" class="block text-xs font-bold text-slate-700 mb-1">Compensation Type</label>
          <select id="corr-comp" name="compensation_type" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100 disabled:text-slate-600"></select>
        </div>
      </div>

      <!-- Live Resolution Outcome Banner -->
      <div id="corr-outcome-banner" class="px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between"></div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="corr-qty" class="block text-xs font-bold text-slate-700 mb-1">Quantity to Resolve (Max ${maxQty})</label>
          <input type="number" id="corr-qty" name="qty" min="1" max="${maxQty}" value="${maxQty}" required class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>

        <div id="corr-vendor-wrap">
          <label for="corr-vendor" class="block text-xs font-bold text-slate-700 mb-1">Repair Vendor (Optional)</label>
          <input type="text" id="corr-vendor" name="repair_vendor" placeholder="e.g. In-House Lab / Vendor Name" class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>

        <div id="corr-amount-wrap" class="hidden">
          <label for="corr-amount" class="block text-xs font-bold text-slate-700 mb-1">Compensation Amount (THB) <span class="text-red-500">*</span></label>
          <input type="number" id="corr-amount" name="compensation_amount" min="0" step="0.01" placeholder="0.00" class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'corr',
        label: 'Resolution / Receipt / Replacement Evidence',
        required: false,
      })}

      <div>
        <label for="corr-notes" class="block text-xs font-bold text-slate-700 mb-1">Resolution Notes</label>
        <textarea id="corr-notes" name="resolution_notes" rows="2" placeholder="Repair invoice ref, replacement serial, or finance receipt…" class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">Execute Resolution</button>
      </div>
    </form>
  `;

  // Enforce corrective resolution dependency rules dynamically
  const actionEl = document.getElementById('corr-action');
  const compEl = document.getElementById('corr-comp');
  const outcomeEl = document.getElementById('corr-outcome-banner');
  const vendorWrap = document.getElementById('corr-vendor-wrap');
  const amountWrap = document.getElementById('corr-amount-wrap');
  const amountInput = document.getElementById('corr-amount');

  const syncCompOptions = () => {
    const actionVal = actionEl.value;
    if (!isLost && actionVal === 'Repaired') {
      compEl.innerHTML = `<option value="Not Applicable" selected>Not Applicable</option>`;
      compEl.disabled = true;
    } else {
      const prev = compEl.value;
      compEl.disabled = false;
      compEl.innerHTML = `
        <option value="Physical Replacement" ${prev === 'Physical Replacement' ? 'selected' : ''}>Physical Replacement</option>
        <option value="Monetary Compensation" ${prev === 'Monetary Compensation' ? 'selected' : ''}>Monetary Compensation</option>
      `;
    }
    syncOutcomeUI();
  };

  const syncOutcomeUI = () => {
    const actionVal = actionEl.value;
    const compVal = compEl.value;
    const isWriteOff = compVal === 'Monetary Compensation';
    const isRepaired = !isLost && actionVal === 'Repaired';

    vendorWrap.classList.toggle('hidden', !isRepaired);
    amountWrap.classList.toggle('hidden', !isWriteOff);
    if (amountInput) amountInput.required = isWriteOff;

    if (isWriteOff) {
      outcomeEl.className = 'px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between bg-red-50 text-red-900 border-red-200';
      outcomeEl.innerHTML = `
        <span>Resolution Outcome: Permanent stock deduction</span>
        <span class="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold uppercase">Write-Off</span>
      `;
    } else {
      outcomeEl.className = 'px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between bg-emerald-50 text-emerald-900 border-emerald-200';
      outcomeEl.innerHTML = `
        <span>Resolution Outcome: Returns resolved units to Usable Inventory (${escapeHtml(row.pool_type)} Pool)</span>
        <span class="px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-extrabold uppercase">Restock</span>
      `;
    }
  };

  actionEl?.addEventListener('change', syncCompOptions);
  compEl?.addEventListener('change', syncOutcomeUI);
  syncCompOptions();

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('corr', notify);
  refreshIcons();
}

/* =========================================================================
 * 7B. BORROWER CORRECTIVE RESPONSE MODAL (Student & Lecturer)
 * ========================================================================= */

export function openBorrowerCorrectiveModal(brokenId, notify) {
  const row = getEnrichedBrokenInventory().find((b) => b.broken_id === brokenId);
  if (!row) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const isLost = String(row.issue_type || '').toLowerCase() === 'lost';
  const showIds = canShowItemIds();
  const actions = [
    'Acknowledge & Discuss',
    'Will Bring Physical Replacement',
    'Will Pay Monetary Compensation',
    'Dispute / Clarify Damage',
  ];
  const currentAction = actions.includes(row.borrower_action) ? row.borrower_action : actions[0];

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <div class="flex items-center gap-2">
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(row.broken_id)}</span>
          <span class="text-[11px] font-extrabold px-2 py-0.5 rounded-full ${isLost ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-900'}">
            ${escapeHtml(row.issue_type)}
          </span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Respond / Add Note to Dispute</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-borrower-corrective" data-broken-id="${escapeHtml(row.broken_id)}" class="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
        <p class="font-extrabold text-slate-900">${escapeHtml(row.displayName)}${showIds ? ` (<span class="font-mono-code">${escapeHtml(row.item_id)}</span>)` : ''}</p>
        <p class="text-slate-600">TX ${escapeHtml(row.tx_id || '—')} · Open Qty: <strong class="font-mono-code">${escapeHtml(row.remaining_qty || row.qty)}</strong></p>
        ${row.inspection_notes ? `<p class="text-slate-600 pt-0.5"><strong>Lab Inspection Note:</strong> ${escapeHtml(row.inspection_notes)}</p>` : ''}
      </div>

      <div>
        <label for="borrcorr-action" class="block text-xs font-bold text-slate-700 mb-1">Proposed Action <span class="text-red-500">*</span></label>
        <select id="borrcorr-action" name="borrower_action" required class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-[#F97316]">
          ${actions
            .map((a) => `<option value="${escapeHtml(a)}" ${currentAction === a ? 'selected' : ''}>${escapeHtml(a)}</option>`)
            .join('')}
        </select>
      </div>

      <div>
        <label for="borrcorr-note" class="block text-xs font-bold text-slate-700 mb-1">Your Note / Explanation <span class="text-red-500">*</span></label>
        <textarea
          id="borrcorr-note"
          name="borrower_note"
          rows="3"
          required
          placeholder="Explain what happened, propose a replacement date, or clarify any pre-existing damage…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        >${escapeHtml(row.borrower_note)}</textarea>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'borrcorr',
        label: 'Supporting Photo / Receipt',
        required: false,
        existingUrl: row.borrower_evidence_url || '',
      })}

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">Submit Response</button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('borrcorr', notify);
  refreshIcons();
}

/* =========================================================================
 * 8. STOCK EDITOR MODAL (Admin Direct / Supervisor Key-Verified)
 * ========================================================================= */

export function openStockEditorModal(itemId = null, notify, { prefillItemId = '' } = {}) {
  const existing = itemId ? getItemById(itemId) : null;
  const isEdit = Boolean(existing);

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.classList.remove('max-w-2xl');
  content.classList.add('max-w-lg');

  const item = existing || {
    item_id: prefillItemId || '',
    name: '',
    category: '',
    brand: '',
    location: '',
    detailed_loc: '',
    is_bulk: false,
    public_total_qty: 1,
    public_available_qty: 1,
    reserved_total_qty: 0,
    reserved_available_qty: 0,
    expiry_date: '',
    low_stock_threshold: 1,
    requires_photo_proof: false,
    item_status: 'Active',
    photo_url: '',
    notes: '',
  };

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-[#F97316] text-white">
          ${isAdmin() ? 'Admin Stock Editor' : 'Stock Editor (Authorized)'}
        </span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">${isEdit ? `Edit ${escapeHtml(item.item_id)}` : 'New Item Entry'}</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-stock-editor" data-edit-item-id="${escapeHtml(isEdit ? item.item_id : '')}" class="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="stock-item-id" class="block text-xs font-bold text-slate-700 mb-1">
            Item ID ${isEdit ? '' : '<span class="font-normal text-slate-400">(Optional — blank for AUTO)</span>'}
          </label>
          <input
            type="text"
            id="stock-item-id"
            name="item_id"
            value="${escapeHtml(item.item_id)}"
            ${isEdit ? 'readonly' : ''}
            placeholder="Leave blank for auto ID &amp; QR"
            class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code font-bold ${isEdit ? 'bg-slate-100 text-slate-600' : 'bg-white'} focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          />
        </div>
        <div>
          <label for="stock-status" class="block text-xs font-bold text-slate-700 mb-1">Item Status</label>
          <select id="stock-status" name="item_status" class="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]">
            ${['Active', 'Good', 'Maintenance', 'Inactive', 'Expired - Do Not Issue']
              .map((st) => `<option value="${st}" ${item.item_status === st ? 'selected' : ''}>${st}</option>`)
              .join('')}
          </select>
        </div>
      </div>

      <div>
        <label for="stock-name" class="block text-xs font-bold text-slate-700 mb-1">Item Name <span class="text-red-500">*</span></label>
        <input type="text" id="stock-name" name="name" value="${escapeHtml(item.name)}" required placeholder="Equipment or component name" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="stock-category" class="block text-xs font-bold text-slate-700 mb-1">Category</label>
          <input type="text" id="stock-category" name="category" value="${escapeHtml(item.category)}" placeholder="Sensors, Actuators, Consumables…" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
        <div>
          <label for="stock-brand" class="block text-xs font-bold text-slate-700 mb-1">Brand / Manufacturer</label>
          <input type="text" id="stock-brand" name="brand" value="${escapeHtml(item.brand)}" placeholder="Raspberry Pi, Dynamixel, MISUMI…" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="stock-location" class="block text-xs font-bold text-slate-700 mb-1">Location (Room / Zone)</label>
          <input type="text" id="stock-location" name="location" value="${escapeHtml(item.location)}" placeholder="e.g. ECC-802" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
        <div>
          <label for="stock-detailed-loc" class="block text-xs font-bold text-slate-700 mb-1">Detailed Shelf / Bin</label>
          <input type="text" id="stock-detailed-loc" name="detailed_loc" value="${escapeHtml(item.detailed_loc)}" placeholder="e.g. Rack B · Shelf 3" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
      </div>

      <!-- Bulk & Photo Proof Toggles -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <label class="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50/70 border border-amber-200 cursor-pointer">
          <input type="checkbox" id="stock-is-bulk" name="is_bulk" ${item.is_bulk ? 'checked' : ''} class="mt-0.5 w-4 h-4 rounded border-amber-300 text-[#F59E0B] focus:ring-[#F59E0B]" />
          <span class="text-xs">
            <strong class="text-amber-950 block">BULK Consumable / Fastener</strong>
            <span class="text-[11px] text-amber-800">Displays BULK badge; allows requesting any quantity</span>
          </span>
        </label>

        <label class="flex items-start gap-2.5 p-3 rounded-xl bg-orange-50/70 border border-orange-200 cursor-pointer">
          <input type="checkbox" id="stock-requires-photo" name="requires_photo_proof" ${item.requires_photo_proof ? 'checked' : ''} class="mt-0.5 w-4 h-4 rounded border-orange-300 text-[#F97316] focus:ring-[#F97316]" />
          <span class="text-xs">
            <strong class="text-orange-950 block">Requires Handover Photo</strong>
            <span class="text-[11px] text-orange-800">Enforces condition photo at physical pickup</span>
          </span>
        </label>
      </div>

      <!-- Public vs. Reserved Stock Split -->
      <div id="stock-qty-split-panel" class="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
        <div class="flex items-center justify-between">
          <span class="text-xs font-extrabold text-slate-800">Public vs. Reserved Pool Split</span>
          <span id="stock-bulk-note" class="${item.is_bulk ? '' : 'hidden'} text-[11px] font-bold text-amber-700">Optional while BULK is ON</span>
        </div>

        <div class="grid grid-cols-2 gap-3">
          <div class="space-y-2 p-2.5 rounded-xl bg-white border border-orange-200/80">
            <div class="text-[10px] font-extrabold uppercase tracking-wider text-[#EA580C]">Public Pool (All Roles)</div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="stock-pub-total" class="block text-[10px] font-bold text-slate-500">Total</label>
                <input type="number" id="stock-pub-total" name="public_total_qty" min="0" value="${escapeHtml(item.public_total_qty)}" class="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono-code font-bold" />
              </div>
              <div>
                <label for="stock-pub-avail" class="block text-[10px] font-bold text-slate-500">Available</label>
                <input type="number" id="stock-pub-avail" name="public_available_qty" min="0" value="${escapeHtml(item.public_available_qty)}" class="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono-code font-bold" />
              </div>
            </div>
          </div>

          <div class="space-y-2 p-2.5 rounded-xl bg-white border border-sky-200/80">
            <div class="text-[10px] font-extrabold uppercase tracking-wider text-sky-700">Reserved Pool (Lecturer+)</div>
            <div class="grid grid-cols-2 gap-2">
              <div>
                <label for="stock-res-total" class="block text-[10px] font-bold text-slate-500">Total</label>
                <input type="number" id="stock-res-total" name="reserved_total_qty" min="0" value="${escapeHtml(item.reserved_total_qty)}" class="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono-code font-bold" />
              </div>
              <div>
                <label for="stock-res-avail" class="block text-[10px] font-bold text-slate-500">Available</label>
                <input type="number" id="stock-res-avail" name="reserved_available_qty" min="0" value="${escapeHtml(item.reserved_available_qty)}" class="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-mono-code font-bold" />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="stock-expiry" class="block text-xs font-bold text-slate-700 mb-1">Expiry Date (Optional)</label>
          <input type="date" id="stock-expiry" name="expiry_date" value="${escapeHtml(item.expiry_date)}" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
        <div>
          <label for="stock-threshold" class="block text-xs font-bold text-slate-700 mb-1">Low Stock Threshold</label>
          <input type="number" id="stock-threshold" name="low_stock_threshold" min="0" value="${escapeHtml(item.low_stock_threshold)}" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
        </div>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'stock',
        label: 'Catalog Item Photo',
        required: false,
        existingUrl: item.photo_url,
      })}

      <div>
        <label for="stock-notes" class="block text-xs font-bold text-slate-700 mb-1">Technical Notes</label>
        <textarea id="stock-notes" name="notes" rows="2" placeholder="Specs, voltage, included accessories (use metric units)…" class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]">${escapeHtml(item.notes)}</textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">Cancel</button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
          ${isEdit ? 'Save Stock Changes' : 'Add Inventory Item'}
        </button>
      </div>
    </form>
  `;

  const bulkChk = document.getElementById('stock-is-bulk');
  const bulkNote = document.getElementById('stock-bulk-note');
  bulkChk?.addEventListener('change', () => {
    bulkNote?.classList.toggle('hidden', !bulkChk.checked);
  });

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('stock', notify);
  refreshIcons();
}

/* =========================================================================
 * 9. OTHER CATEGORIES SEARCHABLE BREAKDOWN MODAL (Dashboard Chart)
 * ========================================================================= */

export function openOtherCategoriesModal(otherCategories = [], otherTotals = {}) {
  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.classList.remove('max-w-lg');
  content.classList.add('max-w-2xl');

  const count = otherCategories.length;
  const totalAvail = Number(otherTotals.available || 0);
  const totalOut = Number(otherTotals.checkedOut || 0);
  const totalUnits = Number(otherTotals.total || 0);
  const totalSkus = Number(otherTotals.skus || 0);

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded bg-[#F97316] text-white">Remaining Categories</span>
          <span class="font-mono-code text-[11px] font-bold text-amber-900">${count} categories · ${totalSkus.toLocaleString()} SKUs</span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Other Categories Stock Breakdown</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <div class="p-4 sm:p-5 space-y-3.5">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="relative flex-1">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="search"
            id="other-cat-search-input"
            placeholder="Search remaining categories…"
            class="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          />
        </div>
        <span id="other-cat-match-count" class="text-[11px] font-mono-code font-semibold text-slate-500 shrink-0">
          Showing ${count} of ${count}
        </span>
      </div>

      <div class="border border-slate-200 rounded-xl overflow-hidden">
        <div class="max-h-[54vh] overflow-y-auto overflow-x-auto">
          <table class="w-full text-left border-collapse text-xs">
            <thead class="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              <tr>
                <th class="py-2.5 px-3.5">Category</th>
                <th class="py-2.5 px-2.5 text-right">SKUs</th>
                <th class="py-2.5 px-2.5 text-right text-[#EA580C]">Available</th>
                <th class="py-2.5 px-2.5 text-right text-[#D97706]">Checked Out</th>
                <th class="py-2.5 px-3.5 text-right text-slate-700">Total</th>
              </tr>
            </thead>
            <tbody id="other-cat-table-body" class="divide-y divide-slate-100 bg-white"></tbody>
            <tfoot id="other-cat-table-foot" class="sticky bottom-0 bg-orange-50/90 border-t border-orange-200 font-extrabold text-slate-900">
              <tr>
                <td class="py-2.5 px-3.5">Total (${count} categories)</td>
                <td class="py-2.5 px-2.5 text-right font-mono-code">${totalSkus.toLocaleString()}</td>
                <td class="py-2.5 px-2.5 text-right font-mono-code text-[#EA580C]">${totalAvail.toLocaleString()}</td>
                <td class="py-2.5 px-2.5 text-right font-mono-code text-[#D97706]">${totalOut.toLocaleString()}</td>
                <td class="py-2.5 px-3.5 text-right font-mono-code">${totalUnits.toLocaleString()}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      <div class="flex items-center justify-end pt-1">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">
          Close
        </button>
      </div>
    </div>
  `;

  const tbody = document.getElementById('other-cat-table-body');
  const tfoot = document.getElementById('other-cat-table-foot');
  const matchCountEl = document.getElementById('other-cat-match-count');
  const searchInput = document.getElementById('other-cat-search-input');

  const renderRows = (query = '') => {
    const q = query.trim().toLowerCase();
    const rows = q
      ? otherCategories.filter((c) => c.category.toLowerCase().includes(q))
      : otherCategories;

    if (matchCountEl) {
      matchCountEl.textContent = `Showing ${rows.length} of ${count}`;
    }

    if (!tbody) return;
    if (rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="5" class="py-8 px-4 text-center text-xs text-slate-400">
            No remaining categories match "${escapeHtml(query)}".
          </td>
        </tr>
      `;
    } else {
      tbody.innerHTML = rows
        .map((c) => {
          const bulkTag =
            c.bulkSkus > 0
              ? ` <span class="ml-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-200">${c.bulkSkus} BULK</span>`
              : '';
          return `
            <tr class="hover:bg-orange-50/40 transition-colors">
              <td class="py-2.5 px-3.5 font-semibold text-slate-800">
                <button
                  type="button"
                  data-jump-category="${escapeHtml(c.category)}"
                  class="text-left hover:text-[#EA580C] hover:underline focus:outline-none"
                  title="Browse ${escapeHtml(c.category)} in Catalog"
                >${escapeHtml(c.category)}</button>${bulkTag}
              </td>
              <td class="py-2.5 px-2.5 text-right font-mono-code text-slate-600">${c.skus.toLocaleString()}</td>
              <td class="py-2.5 px-2.5 text-right font-mono-code font-bold text-[#EA580C]">${c.available.toLocaleString()}</td>
              <td class="py-2.5 px-2.5 text-right font-mono-code font-semibold text-[#D97706]">${c.checkedOut.toLocaleString()}</td>
              <td class="py-2.5 px-3.5 text-right font-mono-code font-extrabold text-slate-900">${c.total.toLocaleString()}</td>
            </tr>
          `;
        })
        .join('');
    }

    if (tfoot) {
      const fSkus = rows.reduce((s, c) => s + c.skus, 0);
      const fAvail = rows.reduce((s, c) => s + c.available, 0);
      const fOut = rows.reduce((s, c) => s + c.checkedOut, 0);
      const fTotal = rows.reduce((s, c) => s + c.total, 0);
      tfoot.innerHTML = `
        <tr>
          <td class="py-2.5 px-3.5">${q ? `Filtered (${rows.length})` : `Total (${count} categories)`}</td>
          <td class="py-2.5 px-2.5 text-right font-mono-code">${fSkus.toLocaleString()}</td>
          <td class="py-2.5 px-2.5 text-right font-mono-code text-[#EA580C]">${fAvail.toLocaleString()}</td>
          <td class="py-2.5 px-2.5 text-right font-mono-code text-[#D97706]">${fOut.toLocaleString()}</td>
          <td class="py-2.5 px-3.5 text-right font-mono-code">${fTotal.toLocaleString()}</td>
        </tr>
      `;
    }
  };

  renderRows('');
  searchInput?.addEventListener('input', (e) => renderRows(e.target.value));

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
  setTimeout(() => searchInput?.focus(), 60);
}

/* =========================================================================
 * 10. FIRST-LOGIN LINE ID GATE & PROFILE EDIT MODAL
 * ========================================================================= */

export function openLineIdModal({ blocking = true, currentLineId = '', errorMessage = '' } = {}) {
  const modal = document.getElementById('modal-line-id');
  const content = document.getElementById('modal-line-id-content');
  if (!modal || !content) return;

  modal.dataset.blocking = blocking ? '1' : '0';

  content.innerHTML = `
    <div class="rai-brand-stripe h-1.5 w-full"></div>
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2.5">
        <div class="w-8 h-8 rounded-xl bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white flex items-center justify-center shadow-sm">
          <i data-lucide="message-circle" class="w-4 h-4"></i>
        </div>
        <h3 id="line-id-modal-title" class="text-base font-extrabold text-slate-900">
          ${blocking ? 'Enter Your LINE ID' : 'Update LINE ID'}
        </h3>
      </div>
      ${
        blocking
          ? ''
          : `<button type="button" data-close-modal="modal-line-id" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white" aria-label="Close">
              <i data-lucide="x" class="w-5 h-5"></i>
            </button>`
      }
    </div>

    <form id="form-line-id" data-blocking="${blocking ? '1' : '0'}" class="p-5 space-y-4">
      <div id="line-id-error" class="${errorMessage ? '' : 'hidden'} p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
        ${escapeHtml(errorMessage)}
      </div>

      <div>
        <label for="line-id-input" class="block text-xs font-bold text-slate-700 mb-1.5">
          LINE ID <span class="text-red-500">*</span>
        </label>
        <input
          type="text"
          id="line-id-input"
          name="line_id"
          value="${escapeHtml(currentLineId)}"
          required
          autocomplete="off"
          placeholder="Your LINE ID"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>

      <div class="flex items-center justify-end gap-2 pt-1">
        ${
          blocking
            ? ''
            : `<button type="button" data-close-modal="modal-line-id" class="px-4 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">
                Cancel
              </button>`
        }
        <button type="submit" class="btn-rai-primary ${blocking ? 'w-full' : 'flex-1'} py-2.5 px-5 rounded-xl text-sm font-bold">
          ${blocking ? 'Save &amp; Continue' : 'Save LINE ID'}
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
  setTimeout(() => document.getElementById('line-id-input')?.focus(), 60);
}

/* =========================================================================
 * 11. SUPERVISOR STOCK ACCESS KEY MODAL
 * ========================================================================= */

export function openStockKeyModal({ itemId = null, prefillItemId = '', errorMessage = '' } = {}) {
  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.classList.remove('max-w-2xl');
  content.classList.add('max-w-lg');

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-amber-200 bg-gradient-to-r from-amber-50 to-orange-50 flex items-center justify-between gap-2">
      <div class="flex items-center gap-2.5">
        <div class="w-9 h-9 rounded-xl bg-[#F59E0B] text-white flex items-center justify-center shadow-sm">
          <i data-lucide="key-round" class="w-4 h-4"></i>
        </div>
        <div>
          <span class="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">Supervisor Verification</span>
          <h3 class="text-base font-extrabold text-slate-900">Stock Access Key Required</h3>
        </div>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form
      id="form-verify-stock-key"
      data-target-item-id="${escapeHtml(itemId || '')}"
      data-prefill-item-id="${escapeHtml(prefillItemId || '')}"
      class="p-5 space-y-4"
    >
      <p class="text-xs text-slate-600">
        Enter the lab Stock Access Key to add or modify inventory records during this session.
      </p>

      <div id="stock-key-error" class="${errorMessage ? '' : 'hidden'} p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
        ${escapeHtml(errorMessage)}
      </div>

      <div>
        <label for="stock-access-key-input" class="block text-xs font-bold text-slate-700 mb-1.5">
          Stock Access Key <span class="text-red-500">*</span>
        </label>
        <input
          type="password"
          id="stock-access-key-input"
          name="stock_key"
          required
          autocomplete="off"
          placeholder="Enter Stock Access Key…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
          Verify &amp; Continue
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
  setTimeout(() => document.getElementById('stock-access-key-input')?.focus(), 60);
}

/* =========================================================================
 * 12. BORROWER PROFILE MODAL (Admin & Supervisor Only)
 * ========================================================================= */

export function openBorrowerProfileModal(borrowerEmail, notify) {
  if (!canViewBorrowerProfiles()) return;
  const emailClean = String(borrowerEmail || '').trim();
  if (!emailClean) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.classList.remove('max-w-lg');
  content.classList.add('max-w-2xl');

  const needle = emailClean.toLowerCase();
  const user = getUserByEmail(emailClean);
  const allLoans = getEnrichedLoans()
    .filter((l) => String(l.borrower_email || '').toLowerCase() === needle)
    .sort((a, b) => String(b.tx_id).localeCompare(String(a.tx_id)));

  const allDisputes = getEnrichedBrokenInventory()
    .filter((b) => String(b.borrower_email || b.loan?.borrower_email || '').toLowerCase() === needle)
    .sort((a, b) => (a.is_resolved !== b.is_resolved ? (a.is_resolved ? 1 : -1) : String(b.broken_id).localeCompare(String(a.broken_id))));

  const closedStatuses = new Set(['Cleared & Restocked', 'Cleared - Resolved', 'Rejected', 'Cancelled']);
  const activeLoans = allLoans.filter((l) => !closedStatuses.has(l.effective_status));
  const historyLoans = allLoans.filter((l) => closedStatuses.has(l.effective_status));

  const displayName = user?.full_name || allLoans[0]?.borrowerDisplayName || allDisputes[0]?.borrowerDisplayName || emailClean;
  const role = user?.role || 'Student';
  const standing = user?.standing || 'Good';
  const idNum = user?.student_or_staff_id || '—';
  const lineId = String(user?.line_id || '').trim();

  const statusPill = (st) => {
    const map = {
      'Pending Acknowledgement': 'bg-yellow-50 text-amber-900 border-yellow-300',
      'Pending Approval': 'bg-amber-100 text-amber-950 border-amber-300',
      'Waiting for Collection': 'bg-sky-100 text-sky-900 border-sky-200',
      Active: 'bg-orange-100 text-orange-900 border-orange-200',
      Overdue: 'bg-red-100 text-red-800 border-red-200',
      'Returned by User': 'bg-teal-100 text-teal-900 border-teal-200',
      'Pending Inspection': 'bg-indigo-100 text-indigo-900 border-indigo-200',
      'Pending Corrective Action': 'bg-violet-100 text-violet-900 border-violet-200',
      'Cleared & Restocked': 'bg-emerald-100 text-emerald-800 border-emerald-200',
      'Cleared - Resolved': 'bg-emerald-50 text-emerald-800 border-emerald-300',
      Rejected: 'bg-slate-200 text-slate-700 border-slate-300',
      Cancelled: 'bg-slate-100 text-slate-500 border-slate-200',
    };
    const cls = map[st] || 'bg-slate-100 text-slate-700 border-slate-200';
    return `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${cls}">${escapeHtml(st)}</span>`;
  };

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border ${getRoleBadgeClasses(role)}">${escapeHtml(role)}</span>
          <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border ${getStandingBadgeClasses(standing)}">${escapeHtml(standing)}</span>
        </div>
        <h3 class="text-base sm:text-lg font-extrabold text-slate-900 truncate mt-1">${escapeHtml(displayName)}</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <div class="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
      <!-- Details Card -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-xs">
        <div>
          <span class="text-[10px] font-bold uppercase text-slate-400 block">Email</span>
          <span class="font-mono-code font-semibold text-slate-800 break-all">${escapeHtml(emailClean)}</span>
        </div>
        <div>
          <span class="text-[10px] font-bold uppercase text-slate-400 block">Student / Staff ID</span>
          <span class="font-mono-code font-bold text-slate-900">${escapeHtml(idNum)}</span>
        </div>
        <div class="sm:col-span-2 flex items-center justify-between gap-2 pt-2 border-t border-slate-200/80">
          <div>
            <span class="text-[10px] font-bold uppercase text-slate-400 block">LINE ID</span>
            ${
              lineId
                ? `<span class="font-mono-code text-sm font-extrabold text-emerald-700">${escapeHtml(lineId)}</span>`
                : `<span class="text-slate-400 italic">Not set</span>`
            }
          </div>
          ${
            lineId
              ? `<button
                  type="button"
                  id="btn-copy-borrower-line-id"
                  data-copy-text="${escapeHtml(lineId)}"
                  class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold transition"
                >
                  <i data-lucide="copy" class="w-3.5 h-3.5"></i>
                  <span>Copy LINE ID</span>
                </button>`
              : ''
          }
        </div>
      </div>

      <!-- Active & In-Progress Borrows -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-extrabold uppercase tracking-wider text-slate-700">Active &amp; In-Progress Borrows</h4>
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-[#EA580C]">${activeLoans.length}</span>
        </div>
        ${
          activeLoans.length === 0
            ? `<p class="text-xs text-slate-400 bg-slate-50 border border-slate-100 rounded-xl p-3 text-center">No active, overdue, or in-progress borrows.</p>`
            : `<div class="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                ${activeLoans
                  .map(
                    (l) => `
                    <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="font-mono-code text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(l.tx_id)}</span>
                          ${statusPill(l.effective_status)}
                        </div>
                        <p class="font-bold text-slate-900 mt-1">${escapeHtml(l.displayName)} <span class="font-mono-code text-[11px] font-normal text-slate-400">(${escapeHtml(l.item_id)})</span> · <span class="text-[#EA580C]">×${escapeHtml(l.qty)}</span></p>
                      </div>
                      <div class="text-[11px] sm:text-right shrink-0 ${l.effective_status === 'Overdue' ? 'text-red-600 font-bold' : 'text-slate-500'}">
                        <div>Due ${escapeHtml(formatDateShort(l.due_date))}</div>
                        <div>${escapeHtml(l.dueLabel)}</div>
                      </div>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </div>

      <!-- Disputes -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-extrabold uppercase tracking-wider text-slate-700">Disputes</h4>
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded-full ${allDisputes.some((b) => !b.is_resolved) ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}">${allDisputes.length}</span>
        </div>
        ${
          allDisputes.length === 0
            ? `<p class="text-xs text-slate-400 bg-slate-50 border border-slate-100 rounded-xl p-3 text-center">No disputes on record.</p>`
            : `<div class="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                ${allDisputes
                  .map(
                    (b) => `
                    <div class="p-3 text-xs space-y-1">
                      <div class="flex flex-wrap items-center justify-between gap-1.5">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="font-mono-code text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(b.broken_id)}</span>
                          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">${escapeHtml(b.issue_type)} ×${escapeHtml(b.is_resolved ? b.qty : b.remaining_qty)}</span>
                        </div>
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${b.is_resolved ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-violet-100 text-violet-900 border-violet-200'}">
                          ${escapeHtml(b.is_resolved ? b.status || 'Resolved' : b.status || 'Open')}
                        </span>
                      </div>
                      <p class="font-bold text-slate-900">${escapeHtml(b.displayName)} <span class="font-mono-code text-[11px] font-normal text-slate-400">(${escapeHtml(b.item_id)})</span></p>
                      ${b.borrower_action ? `<p class="text-[11px] text-sky-800"><strong>Borrower Reply:</strong> ${escapeHtml(b.borrower_action)}${b.borrower_note ? ` — "${escapeHtml(b.borrower_note)}"` : ''}</p>` : ''}
                      ${b.resolution_notes ? `<p class="text-[11px] text-emerald-800"><strong>Resolution:</strong> ${escapeHtml(b.resolution_notes)}</p>` : ''}
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </div>

      <!-- Borrow History -->
      <div class="space-y-2">
        <div class="flex items-center justify-between">
          <h4 class="text-xs font-extrabold uppercase tracking-wider text-slate-700">Borrow History</h4>
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">${historyLoans.length}</span>
        </div>
        ${
          historyLoans.length === 0
            ? `<p class="text-xs text-slate-400 bg-slate-50 border border-slate-100 rounded-xl p-3 text-center">No past completed, cancelled, or rejected transactions.</p>`
            : `<div class="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white max-h-56 overflow-y-auto">
                ${historyLoans
                  .slice(0, 40)
                  .map(
                    (l) => `
                    <div class="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 text-xs">
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-1.5">
                          <span class="font-mono-code text-[10px] font-bold text-slate-700">${escapeHtml(l.tx_id)}</span>
                          ${statusPill(l.effective_status)}
                        </div>
                        <p class="font-semibold text-slate-800 mt-0.5 truncate">${escapeHtml(l.displayName)} ×${escapeHtml(l.qty)}</p>
                      </div>
                      <span class="text-[11px] text-slate-400 shrink-0">${escapeHtml(formatDateShort(l.due_date || l.created_at))}</span>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      </div>

      <div class="flex items-center justify-end pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">
          Close
        </button>
      </div>
    </div>
  `;

  const copyBtn = document.getElementById('btn-copy-borrower-line-id');
  copyBtn?.addEventListener('click', async () => {
    const text = copyBtn.dataset.copyText || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      notify?.(`Copied LINE ID: ${text}`, 'success', 2400);
    } catch {
      notify?.(`LINE ID: ${text}`, 'info', 3500);
    }
  });

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
}

/* =========================================================================
 * 13. ITEM DETAIL MODAL (QR Scan, ?item= Deep-Link, & Quick View)
 * ========================================================================= */

export function openItemDetailModal(itemId) {
  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  const item = getItemById(itemId);
  const staff = canViewBorrowerProfiles();
  const showIds = canShowItemIds();
  const showPoolSplit = canSeePoolSplit();

  content.classList.remove('max-w-2xl');
  content.classList.add('max-w-lg');

  if (!item) {
    content.innerHTML = `
      <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-2">
        <h3 class="text-base font-extrabold text-slate-900">Equipment Lookup</h3>
        <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
          <i data-lucide="x" class="w-5 h-5"></i>
        </button>
      </div>
      <div class="p-6 text-center space-y-3">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-amber-50 border border-amber-200 text-[#D97706] flex items-center justify-center">
          <i data-lucide="lock" class="w-6 h-6"></i>
        </div>
        ${
          staff
            ? `
              <h4 class="text-sm font-extrabold text-slate-900">Item Not Found in Usable Inventory</h4>
              <p class="text-xs text-slate-600">
                Scanned ID <span class="font-mono-code font-bold text-slate-900">${escapeHtml(itemId)}</span> does not match an active catalog entry.
              </p>
              <div class="flex items-center justify-center gap-2 pt-2">
                <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">Close</button>
                ${
                  canManageStock()
                    ? `<button type="button" data-open-stock-editor="" data-prefill-item-id="${escapeHtml(itemId)}" class="btn-rai-primary px-4 py-2 rounded-xl text-xs font-bold">+ New Item Entry</button>`
                    : ''
                }
              </div>
            `
            : `
              <h4 class="text-sm font-extrabold text-slate-900">Equipment Unavailable</h4>
              <p class="text-xs sm:text-sm text-slate-600">This item is currently unavailable for public borrowing.</p>
              <div class="pt-2">
                <button type="button" data-close-modal="modal-action" class="btn-rai-primary px-5 py-2 rounded-xl text-xs font-bold">OK</button>
              </div>
            `
        }
      </div>
    `;
    modal.classList.remove('hidden');
    document.body.classList.add('overflow-hidden');
    refreshIcons();
    return;
  }

  const expiry = getExpiryInfo(item);
  const eligibility = checkItemCartEligibility(item);
  const counts = getVisibleStockCounts(item, showPoolSplit);
  const thumbUrl = getDisplayImageUrl(item.photo_url, 700);
  const origUrl = sanitizeUrl(item.photo_url);
  const hasReserved = showPoolSplit && (item.reserved_total_qty > 0 || item.reserved_available_qty > 0);

  const activeItemLoans = staff
    ? getEnrichedLoans().filter(
        (l) =>
          l.item_id.toLowerCase() === item.item_id.toLowerCase() &&
          ['Waiting for Collection', 'Active', 'Overdue', 'Returned by User', 'Pending Inspection'].includes(
            l.effective_status
          )
      )
    : [];

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-1.5">
          ${showIds ? `<span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(item.item_id)}</span>` : ''}
          ${item.is_bulk ? `<span class="text-[10px] font-extrabold px-2 py-0.5 rounded bg-[#F59E0B] text-white">BULK</span>` : ''}
          <span class="text-[11px] font-bold text-[#EA580C]">${escapeHtml(item.category)}</span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 mt-1 leading-snug">${escapeHtml(item.name)}</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white shrink-0">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <div class="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
      ${
        thumbUrl
          ? `
            <button
              type="button"
              data-lightbox-src="${escapeHtml(thumbUrl)}"
              data-lightbox-orig="${escapeHtml(origUrl || thumbUrl)}"
              data-lightbox-caption="${escapeHtml(showIds ? `${item.item_id} — ${item.name}` : item.name)}"
              class="w-full h-40 rounded-xl overflow-hidden border border-slate-200 bg-slate-50 block"
            >
              <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.name)}" class="w-full h-full object-cover" />
            </button>
          `
          : ''
      }

      <!-- Metadata Grid -->
      <div class="grid grid-cols-2 gap-2.5 text-xs">
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <span class="text-[10px] font-bold uppercase text-slate-400 block">Brand</span>
          <span class="font-bold text-slate-800">${escapeHtml(item.brand || '—')}</span>
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <span class="text-[10px] font-bold uppercase text-slate-400 block">Location</span>
          <span class="font-mono-code font-bold text-slate-800">${escapeHtml([item.location, item.detailed_loc].filter(Boolean).join(' · ') || '—')}</span>
        </div>
        ${
          showPoolSplit
            ? `
              <div class="p-2.5 rounded-xl bg-orange-50/70 border border-orange-200">
                <span class="text-[10px] font-bold uppercase text-[#EA580C] block">Public Stock</span>
                <span class="font-mono-code text-sm font-extrabold text-slate-900">
                  ${item.is_bulk ? 'BULK' : `${escapeHtml(item.public_available_qty)} / ${escapeHtml(item.public_total_qty)}`}
                </span>
              </div>
              <div class="p-2.5 rounded-xl ${hasReserved ? 'bg-sky-50/70 border border-sky-200' : 'bg-slate-50 border border-slate-200'}">
                <span class="text-[10px] font-bold uppercase ${hasReserved ? 'text-sky-700' : 'text-slate-400'} block">Reserved Stock</span>
                <span class="font-mono-code text-sm font-extrabold ${hasReserved ? 'text-sky-900' : 'text-slate-600'}">
                  ${item.is_bulk ? 'BULK' : `${escapeHtml(item.reserved_available_qty)} / ${escapeHtml(item.reserved_total_qty)}`}
                </span>
              </div>
            `
            : `
              <div class="p-2.5 rounded-xl bg-orange-50/70 border border-orange-200">
                <span class="text-[10px] font-bold uppercase text-[#EA580C] block">Available</span>
                <span class="font-mono-code text-sm font-extrabold text-slate-900">
                  ${item.is_bulk ? 'BULK' : escapeHtml(counts.available_qty)}
                </span>
              </div>
              <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <span class="text-[10px] font-bold uppercase text-slate-400 block">Status / Expiry</span>
                <span class="font-bold ${expiry.state === 'expired' ? 'text-red-600' : 'text-slate-800'}">
                  ${escapeHtml(expiry.state !== 'none' ? expiry.label : item.item_status)}
                </span>
              </div>
            `
        }
      </div>

      ${item.notes ? `<p class="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-xl p-3">${escapeHtml(item.notes)}</p>` : ''}

      ${
        !eligibility.allowed
          ? `<div class="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-800 font-medium">${escapeHtml(eligibility.reasons[0])}</div>`
          : ''
      }

      ${
        staff
          ? `
            <div class="space-y-2 pt-1">
              <div class="flex items-center justify-between">
                <span class="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">Active Loans for This Item</span>
                <span class="font-mono-code text-[10px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-[#EA580C]">${activeItemLoans.length}</span>
              </div>
              ${
                activeItemLoans.length === 0
                  ? `<p class="text-xs text-slate-400 bg-slate-50 border border-slate-100 rounded-xl p-2.5 text-center">No active loans for this item.</p>`
                  : `<div class="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white">
                      ${activeItemLoans
                        .map(
                          (l) => `
                          <div class="p-2.5 flex items-center justify-between gap-2 text-xs">
                            <div class="min-w-0">
                              <button
                                type="button"
                                data-open-borrower-profile="${escapeHtml(l.borrower_email)}"
                                class="font-bold text-slate-900 hover:text-[#EA580C] underline decoration-orange-300 decoration-dotted underline-offset-2 truncate block"
                              >${escapeHtml(l.borrowerDisplayName)}</button>
                              <span class="font-mono-code text-[10px] text-slate-500">${escapeHtml(l.tx_id)} · ×${escapeHtml(l.qty)} · ${escapeHtml(l.effective_status)}</span>
                            </div>
                            <span class="text-[11px] font-semibold shrink-0 ${l.effective_status === 'Overdue' ? 'text-red-600' : 'text-slate-600'}">Due ${escapeHtml(formatDateShort(l.due_date))}</span>
                          </div>
                        `
                        )
                        .join('')}
                    </div>`
              }
            </div>
          `
          : ''
      }

      <div class="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50">
          Close
        </button>
        ${
          staff && canManageStock()
            ? `<button type="button" data-open-stock-editor="${escapeHtml(item.item_id)}" class="px-4 py-2 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-[#EA580C] text-xs font-bold inline-flex items-center gap-1.5">
                <i data-lucide="pencil" class="w-3.5 h-3.5"></i>
                <span>Edit Stock</span>
              </button>`
            : ''
        }
        ${
          eligibility.allowed
            ? `<button type="button" data-detail-add-cart="${escapeHtml(item.item_id)}" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5">
                <i data-lucide="shopping-cart" class="w-3.5 h-3.5"></i>
                <span>Add to Cart</span>
              </button>`
            : ''
        }
      </div>
    </div>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
}
