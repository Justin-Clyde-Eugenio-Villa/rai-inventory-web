/**
 * RAI Inventory Web App — Persistent Shopping Cart Drawer (v3)
 * ---------------------------------------------------------------------------
 * Persists multi-item cart requests in localStorage (`rai_cart_v3`), supports
 * BULK items (no finite stock cap), Admin-only Public/Reserved pool selection
 * (with seamless Auto/Public allocation for non-Admins), optional Advisor Email
 * confirmation link, and batch submission via submit_cart.
 */

import {
  escapeHtml,
  getDefaultDueDate,
  getTodayMidnight,
  toYmd,
  getItemById,
  getEffectiveUser,
  isAdmin,
  canShowItemIds,
  getDefaultPoolForRole,
  getVisibleStockCounts,
  parseNumber,
} from './state.js?v=4.2';

const CART_STORAGE_KEY = 'rai_cart_v3';

let cartState = loadCartFromStorage();
let isCartOpen = false;

function loadCartFromStorage() {
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) return { items: [], advisor_email: '', user_notes: '' };
    const parsed = JSON.parse(raw);
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      advisor_email: String(parsed.advisor_email || ''),
      user_notes: String(parsed.user_notes || ''),
    };
  } catch {
    return { items: [], advisor_email: '', user_notes: '' };
  }
}

function saveCartToStorage() {
  try {
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cartState));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCart() {
  return cartState;
}

export function getCartItemCount() {
  return cartState.items.reduce((sum, item) => sum + Math.max(1, parseNumber(item.qty, 1)), 0);
}

export function getCartLineCount() {
  return cartState.items.length;
}

export function isCartDrawerOpen() {
  return isCartOpen;
}

function resolveRolePool(requestedPool) {
  if (isAdmin()) {
    return requestedPool === 'Reserved' ? 'Reserved' : 'Public';
  }
  return getDefaultPoolForRole(); // 'Public' for Student, 'Auto' for Lecturer/Supervisor
}

function getMaxStockForCartItem(item, pool) {
  if (!item) return 9999;
  if (item.is_bulk) return 99999;
  if (isAdmin()) {
    return pool === 'Reserved'
      ? parseNumber(item.reserved_available_qty, 0)
      : parseNumber(item.public_available_qty, 0);
  }
  return getVisibleStockCounts(item, false).available_qty;
}

export function syncCartPoolsForRole() {
  if (isAdmin()) return;
  const targetPool = getDefaultPoolForRole();
  let changed = false;
  const merged = new Map();

  cartState.items.forEach((it) => {
    const nextKey = `${it.item_id}::${targetPool}`;
    if (it.pool_type !== targetPool || it.key !== nextKey) {
      changed = true;
    }
    if (merged.has(nextKey)) {
      const existing = merged.get(nextKey);
      existing.qty += Math.max(1, parseNumber(it.qty, 1));
      changed = true;
    } else {
      merged.set(nextKey, { ...it, pool_type: targetPool, key: nextKey });
    }
  });

  if (changed) {
    cartState.items = Array.from(merged.values());
    saveCartToStorage();
    updateCartBadges();
  }
}

export function addToCart({ item, pool_type = '', qty = 1, due_date = '', notes = '' }) {
  if (!item || !item.item_id) return { ok: false, error: 'Invalid item.' };

  const admin = isAdmin();
  const cleanPool = resolveRolePool(pool_type);
  const requestedQty = Math.max(1, Math.floor(parseNumber(qty, 1)));
  const maxPoolStock = getMaxStockForCartItem(item, cleanPool);

  if (!item.is_bulk && maxPoolStock <= 0) {
    return {
      ok: false,
      error: admin
        ? `No ${cleanPool} stock available for ${item.name}.`
        : `No stock currently available for ${item.name}.`,
    };
  }

  const key = `${item.item_id}::${cleanPool}`;
  const existing = cartState.items.find((x) => x.key === key);

  if (existing) {
    const nextQty = item.is_bulk
      ? existing.qty + requestedQty
      : Math.min(maxPoolStock, existing.qty + requestedQty);
    existing.qty = nextQty;
    if (due_date) existing.due_date = due_date;
    if (notes) existing.notes = notes;
  } else {
    cartState.items.push({
      key,
      item_id: item.item_id,
      name: item.name,
      category: item.category || '',
      location: item.location || '',
      detailed_loc: item.detailed_loc || '',
      is_bulk: Boolean(item.is_bulk),
      pool_type: cleanPool,
      qty: item.is_bulk ? requestedQty : Math.min(maxPoolStock, requestedQty),
      due_date: due_date || getDefaultDueDate(),
      notes: String(notes || '').trim(),
    });
  }

  saveCartToStorage();
  updateCartBadges();
  if (isCartOpen) renderCartDrawer();
  return { ok: true, count: cartState.items.length };
}

export function updateCartItem(key, patch = {}) {
  const entry = cartState.items.find((x) => x.key === key);
  if (!entry) return;

  const liveItem = getItemById(entry.item_id);
  const isBulk = liveItem ? liveItem.is_bulk : entry.is_bulk;

  if (patch.pool_type !== undefined && isAdmin()) {
    const nextPool = patch.pool_type === 'Reserved' ? 'Reserved' : 'Public';
    const nextKey = `${entry.item_id}::${nextPool}`;
    if (nextKey !== entry.key) {
      const dup = cartState.items.find((x) => x.key === nextKey);
      if (dup) {
        dup.qty += entry.qty;
        cartState.items = cartState.items.filter((x) => x.key !== entry.key);
        saveCartToStorage();
        updateCartBadges();
        renderCartDrawer();
        return;
      }
      entry.pool_type = nextPool;
      entry.key = nextKey;
    }
  }

  if (patch.qty !== undefined) {
    let q = Math.max(1, Math.floor(parseNumber(patch.qty, 1)));
    if (!isBulk && liveItem) {
      const cap = getMaxStockForCartItem(liveItem, entry.pool_type);
      if (cap > 0) q = Math.min(cap, q);
    }
    entry.qty = q;
  }

  if (patch.due_date !== undefined) {
    entry.due_date = String(patch.due_date || getDefaultDueDate());
  }

  if (patch.notes !== undefined) {
    entry.notes = String(patch.notes || '');
  }

  saveCartToStorage();
  updateCartBadges();
}

export function removeFromCart(key) {
  cartState.items = cartState.items.filter((x) => x.key !== key);
  saveCartToStorage();
  updateCartBadges();
  if (isCartOpen) renderCartDrawer();
}

export function setCartMeta({ advisor_email, user_notes } = {}) {
  if (advisor_email !== undefined) cartState.advisor_email = String(advisor_email || '');
  if (user_notes !== undefined) cartState.user_notes = String(user_notes || '');
  saveCartToStorage();
}

export function clearCart() {
  cartState = { items: [], advisor_email: '', user_notes: '' };
  saveCartToStorage();
  updateCartBadges();
  if (isCartOpen) renderCartDrawer();
}

export function updateCartBadges() {
  const lineCount = getCartLineCount();
  ['header-cart-badge', 'cart-drawer-count'].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = String(lineCount);
    if (id === 'header-cart-badge') {
      el.classList.toggle('hidden', lineCount === 0);
    }
  });
}

export function openCartDrawer() {
  isCartOpen = true;
  document.getElementById('cart-drawer-backdrop')?.classList.remove('hidden');
  const drawer = document.getElementById('cart-drawer');
  if (drawer) {
    drawer.classList.remove('is-closed');
    drawer.classList.add('is-open');
  }
  renderCartDrawer();
}

export function closeCartDrawer() {
  isCartOpen = false;
  document.getElementById('cart-drawer-backdrop')?.classList.add('hidden');
  const drawer = document.getElementById('cart-drawer');
  if (drawer) {
    drawer.classList.remove('is-open');
    drawer.classList.add('is-closed');
  }
}

export function renderCartDrawer() {
  const body = document.getElementById('cart-drawer-body');
  const footer = document.getElementById('cart-drawer-footer');
  if (!body || !footer) return;

  updateCartBadges();

  const user = getEffectiveUser();
  const restricted = user && String(user.standing || 'Good').trim() !== 'Good';
  const admin = isAdmin();
  const showIds = canShowItemIds();
  const todayStr = toYmd(getTodayMidnight());

  // Normalize non-Admin cart items to role-appropriate pool ('Public' for Student, 'Auto' for Lecturer/Supervisor)
  syncCartPoolsForRole();

  if (cartState.items.length === 0) {
    body.innerHTML = `
      <div class="flex flex-col items-center justify-center py-16 px-4 text-center">
        <div class="w-14 h-14 rounded-2xl bg-orange-50 border border-orange-200 text-[#F97316] flex items-center justify-center mb-3">
          <i data-lucide="shopping-cart" class="w-7 h-7"></i>
        </div>
        <h3 class="text-sm font-extrabold text-slate-900">Your Equipment Cart is Empty</h3>
        <p class="text-xs text-slate-500 mt-1 max-w-xs">
          Browse the Usable Inventory catalog and click <strong>Add to Cart</strong> on one or more items to submit a batch request.
        </p>
      </div>
    `;
    footer.innerHTML = '';
    if (window.lucide) window.lucide.createIcons();
    return;
  }

  body.innerHTML = `
    <div class="space-y-3">
      ${
        restricted
          ? `
            <div class="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900">
              <p class="font-extrabold">Borrowing Blocked (${escapeHtml(user.standing)})</p>
              <p class="mt-0.5">Your account standing is currently restricted. Clear pending corrective cases with an Admin before submitting.</p>
            </div>
          `
          : ''
      }

      <div class="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-950 flex items-start gap-2">
        <i data-lucide="info" class="w-4 h-4 text-[#D97706] shrink-0 mt-0.5"></i>
        <span>Stock is <strong>not deducted</strong> upon cart submission — allocation occurs upon <strong>Approval</strong>.</span>
      </div>

      ${cartState.items
        .map((entry) => {
          const liveItem = getItemById(entry.item_id);
          const isBulk = liveItem ? liveItem.is_bulk : entry.is_bulk;
          const hasReserved =
            admin &&
            liveItem &&
            (liveItem.reserved_total_qty > 0 || liveItem.reserved_available_qty > 0);
          const liveMax = liveItem ? getMaxStockForCartItem(liveItem, entry.pool_type) : entry.qty;
          const maxQty = isBulk ? 9999 : Math.max(1, liveMax);

          return `
            <div class="p-3.5 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-2.5" data-cart-row="${escapeHtml(entry.key)}">
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0">
                  <div class="flex flex-wrap items-center gap-1.5">
                    ${
                      showIds
                        ? `<span class="font-mono-code text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(entry.item_id)}</span>`
                        : ''
                    }
                    ${
                      isBulk
                        ? `<span class="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">BULK</span>`
                        : ''
                    }
                    ${
                      admin
                        ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                            entry.pool_type === 'Reserved'
                              ? 'bg-sky-50 text-sky-800 border-sky-200'
                              : 'bg-orange-50 text-[#EA580C] border-orange-200'
                          }">${escapeHtml(entry.pool_type === 'Reserved' ? 'Reserved' : 'Public')} Pool</span>`
                        : `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded border bg-slate-50 text-slate-600 border-slate-200">Available: ${isBulk ? 'BULK' : escapeHtml(liveMax)}</span>`
                    }
                  </div>
                  <h4 class="text-xs sm:text-sm font-extrabold text-slate-900 mt-1 leading-snug">${escapeHtml(liveItem?.name || entry.name)}</h4>
                </div>
                <button
                  type="button"
                  data-cart-remove="${escapeHtml(entry.key)}"
                  class="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition shrink-0"
                  title="Remove item"
                >
                  <i data-lucide="trash-2" class="w-4 h-4"></i>
                </button>
              </div>

              <div class="grid grid-cols-2 gap-2">
                <div>
                  <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">
                    Qty ${isBulk ? '(Bulk · Any)' : `(Max ${maxQty})`}
                  </label>
                  <input
                    type="number"
                    min="1"
                    ${isBulk ? '' : `max="${maxQty}"`}
                    value="${escapeHtml(entry.qty)}"
                    data-cart-field="qty"
                    data-cart-key="${escapeHtml(entry.key)}"
                    class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
                <div>
                  <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Due Date</label>
                  <input
                    type="date"
                    min="${todayStr}"
                    value="${escapeHtml(entry.due_date || getDefaultDueDate())}"
                    data-cart-field="due_date"
                    data-cart-key="${escapeHtml(entry.key)}"
                    class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  />
                </div>
              </div>

              ${
                hasReserved
                  ? `
                    <div>
                      <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Stock Pool</label>
                      <select
                        data-cart-field="pool_type"
                        data-cart-key="${escapeHtml(entry.key)}"
                        class="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                      >
                        <option value="Public" ${entry.pool_type === 'Public' ? 'selected' : ''}>
                          Public Pool (${liveItem.is_bulk ? 'BULK' : `${liveItem.public_available_qty} avail`})
                        </option>
                        <option value="Reserved" ${entry.pool_type === 'Reserved' ? 'selected' : ''}>
                          Reserved Pool (${liveItem.is_bulk ? 'BULK' : `${liveItem.reserved_available_qty} avail`})
                        </option>
                      </select>
                    </div>
                  `
                  : ''
              }

              <div>
                <input
                  type="text"
                  value="${escapeHtml(entry.notes || '')}"
                  placeholder="Optional item note (purpose, size, etc.)"
                  data-cart-field="notes"
                  data-cart-key="${escapeHtml(entry.key)}"
                  class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                />
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;

  footer.innerHTML = `
    <form id="form-submit-cart" class="space-y-3">
      <div>
        <label for="cart-advisor-email" class="block text-xs font-bold text-slate-700 mb-1">
          Notify / Lecturer Acknowledgement Email <span class="font-normal text-slate-400">(Optional)</span>
        </label>
        <input
          type="email"
          id="cart-advisor-email"
          name="advisor_email"
          value="${escapeHtml(cartState.advisor_email)}"
          placeholder="lecturer@kmitl.ac.th or student@kmitl.ac.th"
          class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
        <p class="text-[11px] text-slate-500 mt-1">
          Lecturer email requires acknowledgement before approval; student email sends a notification only.
        </p>
      </div>

      <div>
        <label for="cart-user-notes" class="block text-xs font-bold text-slate-700 mb-1">
          General Request Notes <span class="font-normal text-slate-400">(Optional)</span>
        </label>
        <textarea
          id="cart-user-notes"
          name="user_notes"
          rows="2"
          placeholder="Course code, project team, or pickup notes…"
          class="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        >${escapeHtml(cartState.user_notes)}</textarea>
      </div>

      <div class="flex items-center justify-between gap-2 pt-1">
        <button
          type="button"
          id="btn-clear-cart"
          class="px-3 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50"
        >
          Clear Cart
        </button>
        <button
          type="submit"
          id="btn-submit-cart"
          ${restricted ? 'disabled' : ''}
          class="btn-rai-primary flex-1 py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2"
        >
          <i data-lucide="send" class="w-4 h-4"></i>
          <span>Submit Cart (${cartState.items.length} item${cartState.items.length === 1 ? '' : 's'})</span>
        </button>
      </div>
    </form>
  `;

  if (window.lucide) window.lucide.createIcons();
}
