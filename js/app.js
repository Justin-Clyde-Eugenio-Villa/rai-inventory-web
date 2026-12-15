/**
 * RAI Inventory Web App — Main Application Controller
 * ---------------------------------------------------------------------------
 * Orchestrates GIS authentication, runtime Demo Mode (`act_as_email`),
 * 4-role permissions (`effective_user.role`), paginated 886+ item catalog,
 * persistent Shopping Cart drawer, My Requests & Loans, Approval Console
 * (batch/selective/bulk), Admin Operations Queues (All Transactions + Approval,
 * Handover, Returns, Inspection, Active & Overdue, Completed), Broken Inventory
 * & Corrective Sessions (including Borrower Responses), SheetJS `.xlsx`/`.csv`
 * reporting, QR scanner, and RAI AI Assistant.
 */

import { CONFIG, isAppsScriptConfigured } from './config.js?v=4.2';
import {
  state,
  CATALOG_PAGE_SIZE,
  escapeHtml,
  sanitizeUrl,
  getDisplayImageUrl,
  formatDateShort,
  formatDateTime,
  getEffectiveUser,
  getEffectiveRole,
  isAdmin,
  isSupervisor,
  canApproveRequests,
  canSeePoolSplit,
  canShowItemIds,
  canResolveDisputes,
  canEditStockDirectly,
  canViewBorrowerProfiles,
  isPendingAcknowledgement,
  getDefaultPoolForRole,
  canAccessBrokenTab,
  canManageStock,
  canOperateAdminQueues,
  getExpiryInfo,
  getVisibleStockCounts,
  getStockStatus,
  checkItemCartEligibility,
  normalizeSnapshot,
  getItemById,
  getLoanById,
  getMyLoans,
  isLoanEditable,
  isLoanCancellable,
  isLoanUserReturnable,
  getEnrichedLoans,
  getEnrichedBrokenInventory,
  getActionableAlerts,
  parseNumber,
} from './state.js?v=4.2';
import {
  fetchAuthConfig,
  verifySession,
  fetchDashboard,
  updateMyProfile,
  verifyStockKey,
  getStoredStockKey,
  saveStoredStockKey,
  clearStoredStockKey,
  upsertInventoryItem,
  submitCart,
  editRequest,
  cancelRequest,
  reviewRequest,
  bulkReviewRequests,
  confirmHandover,
  submitUserReturn,
  confirmReturn,
  inspectReturn,
  resolveCorrective,
  submitBorrowerCorrectiveNote,
  askLlm,
  setAuthErrorHandler,
} from './api.js?v=4.2';
import {
  applyAuthConfig,
  saveIdToken,
  hasStoredIdToken,
  saveCachedAuthUser,
  clearAuthSession,
  setAuthUserFromVerification,
  hydrateAuthUserFromSession,
  initializeAuth,
  switchDemoUser,
  renderGoogleLoginButton,
  disableGoogleAutoSelect,
  signOut,
  getRoleBadgeClasses,
  getStandingBadgeClasses,
} from './auth.js?v=4.2';
import {
  renderDashboardCharts,
  renderCategoryStockChart,
  computeCategoryStockSummary,
  destroyAllCharts,
} from './charts.js?v=4.2';
import {
  openQrModal,
  closeQrModal,
  switchQrCamera,
  scanQrImageFile,
  parseQrItemId,
} from './qr.js?v=4.2';
import {
  getCart,
  addToCart,
  updateCartItem,
  removeFromCart,
  setCartMeta,
  clearCart,
  syncCartPoolsForRole,
  updateCartBadges,
  openCartDrawer,
  closeCartDrawer,
  renderCartDrawer,
  isCartDrawerOpen,
} from './cart.js?v=4.2';
import { exportAdminWorkbookXlsx, exportDatasetCsv } from './export.js?v=4.2';
import {
  closeModal,
  openAddToCartModal,
  openEditRequestModal,
  openUserReturnModal,
  openHandoverModal,
  openConfirmReturnModal,
  openInspectReturnModal,
  openResolveCorrectiveModal,
  openBorrowerCorrectiveModal,
  openStockEditorModal,
  openOtherCategoriesModal,
  openLineIdModal,
  openStockKeyModal,
  openBorrowerProfileModal,
  openItemDetailModal,
} from './modals.js?v=4.2';

/* =========================================================================
 * UI Helpers: Icons, Toasts, Badges, Formatting
 * ========================================================================= */

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function showToast(message, type = 'info', duration = 4500) {
  const container = document.getElementById('toast-container');
  if (!container) return;

  const styles = {
    success: {
      box: 'bg-white border-emerald-200 text-slate-900 shadow-lg shadow-emerald-950/5',
      iconBg: 'bg-emerald-100 text-emerald-700',
      icon: 'check-circle-2',
    },
    error: {
      box: 'bg-white border-red-200 text-slate-900 shadow-lg shadow-red-950/5',
      iconBg: 'bg-red-100 text-red-700',
      icon: 'alert-octagon',
    },
    warning: {
      box: 'bg-white border-amber-300 text-slate-900 shadow-lg shadow-amber-950/5',
      iconBg: 'bg-amber-100 text-amber-800',
      icon: 'alert-triangle',
    },
    info: {
      box: 'bg-white border-orange-200 text-slate-900 shadow-lg shadow-orange-950/5',
      iconBg: 'bg-orange-100 text-[#EA580C]',
      icon: 'info',
    },
  };

  const cfg = styles[type] || styles.info;
  const toast = document.createElement('div');
  toast.className = `rai-toast pointer-events-auto flex items-start gap-3 p-3.5 rounded-xl border ${cfg.box}`;
  toast.innerHTML = `
    <div class="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${cfg.iconBg}">
      <i data-lucide="${cfg.icon}" class="w-4 h-4"></i>
    </div>
    <p class="text-xs sm:text-sm font-medium text-slate-800 leading-snug flex-1 pt-0.5">${escapeHtml(message)}</p>
    <button type="button" class="toast-dismiss p-1 rounded-md text-slate-400 hover:text-slate-700" aria-label="Dismiss notification">
      <i data-lucide="x" class="w-4 h-4"></i>
    </button>
  `;

  container.appendChild(toast);
  refreshIcons();

  const dismiss = () => {
    if (!toast.isConnected) return;
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 220);
  };

  toast.querySelector('.toast-dismiss')?.addEventListener('click', dismiss);
  if (duration > 0) setTimeout(dismiss, duration);
}

function setButtonLoading(button, isLoading, loadingText = 'Processing…') {
  if (!button) return;
  if (isLoading) {
    if (!button.dataset.originalHtml) {
      button.dataset.originalHtml = button.innerHTML;
    }
    button.disabled = true;
    button.innerHTML = `
      <span class="inline-flex items-center justify-center gap-2">
        <span class="w-4 h-4 border-2 border-current border-t-transparent rounded-full animate-spin"></span>
        <span>${escapeHtml(loadingText)}</span>
      </span>
    `;
  } else {
    button.disabled = false;
    if (button.dataset.originalHtml) {
      button.innerHTML = button.dataset.originalHtml;
      delete button.dataset.originalHtml;
    }
    refreshIcons();
  }
}

function getStageStatusBadge(status) {
  const normalized = status === 'Pending Advisor' ? 'Pending Acknowledgement' : status;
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
  const cls = map[normalized] || 'bg-slate-100 text-slate-700 border-slate-200';
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${cls}">${escapeHtml(normalized)}</span>`;
}

function getAdvisorStatusBadge(status) {
  const raw = String(status || 'Not Required').trim();
  const s = raw === 'Approved' ? 'Acknowledged' : raw;
  const labelMap = {
    Pending: 'Pending Acknowledgement',
    Acknowledged: 'Acknowledged',
    Notified: 'Notified',
    Declined: 'Declined',
    Rejected: 'Declined',
    'Not Required': 'Not Required',
  };
  const styleMap = {
    Pending: 'bg-amber-100 text-amber-900 border-amber-300',
    Acknowledged: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    Notified: 'bg-sky-100 text-sky-800 border-sky-200',
    Declined: 'bg-red-100 text-red-800 border-red-200',
    Rejected: 'bg-red-100 text-red-800 border-red-200',
    'Not Required': 'bg-slate-100 text-slate-600 border-slate-200',
  };
  const cls = styleMap[s] || 'bg-slate-100 text-slate-600 border-slate-200';
  const label = labelMap[s] || s;
  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${cls}">${escapeHtml(label)}</span>`;
}

function renderBorrowerNameLink(name, email, { strong = true } = {}) {
  const cleanName = String(name || email || '—').trim();
  const cleanEmail = String(email || '').trim();
  if (canViewBorrowerProfiles() && cleanEmail) {
    return `<button type="button" data-open-borrower-profile="${escapeHtml(cleanEmail)}" class="${strong ? 'font-bold' : 'font-semibold'} text-slate-900 hover:text-[#EA580C] underline decoration-orange-300 decoration-dotted underline-offset-2 transition text-left" title="View borrower profile, LINE ID &amp; history">${escapeHtml(cleanName)}</button>`;
  }
  return strong ? `<strong>${escapeHtml(cleanName)}</strong>` : escapeHtml(cleanName);
}

function requestStockEditorAccess(itemId = null, { prefillItemId = '' } = {}) {
  if (!canManageStock()) {
    showToast('Your current role cannot edit inventory stock.', 'warning');
    return;
  }
  if (canEditStockDirectly() || isAdmin()) {
    openStockEditorModal(itemId, showToast, { prefillItemId });
    return;
  }
  // Supervisor: check sessionStorage for previously verified stock key
  const savedKey = getStoredStockKey();
  if (savedKey) {
    openStockEditorModal(itemId, showToast, { prefillItemId });
    return;
  }
  openStockKeyModal({ itemId, prefillItemId });
}

function getPoolBadge(poolType) {
  if (!isAdmin()) return '';
  const isRes = poolType === 'Reserved';
  return `<span class="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${
    isRes
      ? 'bg-sky-50 text-sky-800 border-sky-200'
      : 'bg-orange-50 text-[#EA580C] border-orange-200'
  }">${escapeHtml(poolType || 'Public')}</span>`;
}

function getCategoryIcon(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('micro') || c.includes('mcu') || c.includes('compute') || c.includes('ai')) return 'cpu';
  if (c.includes('sensor') || c.includes('camera') || c.includes('lidar') || c.includes('vision')) return 'radar';
  if (c.includes('actuat') || c.includes('motor') || c.includes('servo') || c.includes('robot')) return 'cog';
  if (c.includes('power') || c.includes('batt') || c.includes('lipo')) return 'battery-charging';
  if (c.includes('fasten') || c.includes('screw') || c.includes('bolt') || c.includes('consum')) return 'layers';
  if (c.includes('tool')) return 'wrench';
  return 'box';
}

function getInitials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  return String(name || '?').slice(0, 2).toUpperCase();
}

function formatSafeMultiline(text) {
  return escapeHtml(text || '').replace(/\r?\n/g, '<br />');
}

function previewSuffix() {
  return state.isPreviewMode ? ' (Preview Mode)' : '';
}

/* =========================================================================
 * Authentication Overlay & Startup Bootstrap (Preserved v2 GIS Flow)
 * ========================================================================= */

let sessionExpiryInFlight = false;
let demoMenuOpen = false;
let exportMenuOpen = false;
let pendingDeepLinkItemId = '';

function captureInitialDeepLink() {
  try {
    const params = new URLSearchParams(window.location.search);
    const id = (params.get('item') || params.get('item_id') || '').trim();
    if (id) pendingDeepLinkItemId = id;
  } catch {
    pendingDeepLinkItemId = '';
  }
}

function maybeShowFirstLoginLineIdModal({ isDemoSwitch = false } = {}) {
  if (isDemoSwitch) return false;
  if (!state.authUser?.email) return false;
  if (!state.lineIdGate.require_line_id || !state.lineIdGate.needs_line_id) return false;
  openLineIdModal({ blocking: true, currentLineId: '' });
  return true;
}

function consumePendingDeepLink() {
  if (!pendingDeepLinkItemId) return;
  const loginOpen = !document.getElementById('auth-login-overlay')?.classList.contains('hidden');
  const lineIdOpen = !document.getElementById('modal-line-id')?.classList.contains('hidden');
  if (loginOpen || lineIdOpen) return;

  const targetId = pendingDeepLinkItemId;
  pendingDeepLinkItemId = '';

  // Clean up ?item= / ?item_id= from address bar so page reload doesn't re-open the modal
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('item');
    url.searchParams.delete('item_id');
    const clean = `${url.pathname}${url.search}${url.hash}`;
    window.history.replaceState({}, document.title, clean);
  } catch {
    // Ignore history restrictions
  }

  openItemDetailModal(targetId);
}

function setLoginError(message = '') {
  const box = document.getElementById('login-error-box');
  const textEl = document.getElementById('login-error-text');
  if (!box || !textEl) return;
  if (message) {
    textEl.textContent = message;
    box.classList.remove('hidden');
  } else {
    textEl.textContent = '';
    box.classList.add('hidden');
  }
}

function setLoginVerifying(isVerifying, label = 'Verifying your session…') {
  const btnWrap = document.getElementById('login-btn-wrapper');
  const verifyBox = document.getElementById('login-verifying-box');
  const verifyText = document.getElementById('login-verifying-text');
  if (verifyText) verifyText.textContent = label;
  if (btnWrap) btnWrap.classList.toggle('hidden', isVerifying);
  if (verifyBox) verifyBox.classList.toggle('hidden', !isVerifying);
}

function showLoginOverlay({ errorMessage = '' } = {}) {
  const overlay = document.getElementById('auth-login-overlay');
  if (!overlay) return;

  const logoEl = document.getElementById('login-brand-logo');
  const appNameEl = document.getElementById('login-app-name');
  const deptNameEl = document.getElementById('login-dept-name');
  if (logoEl) {
    logoEl.src = CONFIG.LOGO_PATH;
    logoEl.alt = `${CONFIG.DEPARTMENT_NAME} Logo`;
  }
  if (appNameEl) appNameEl.textContent = CONFIG.APP_NAME;
  if (deptNameEl) deptNameEl.textContent = CONFIG.DEPARTMENT_NAME;

  const domainText = document.getElementById('login-domain-text');
  const domain = state.authConfig.allowed_email_domain;
  if (domainText) {
    domainText.textContent = domain
      ? `Sign in with your @${domain} Google account`
      : 'Sign in with your authorized Google account';
  }

  const demoBadge = document.getElementById('login-demo-badge');
  if (demoBadge) {
    demoBadge.classList.toggle('hidden', !state.authConfig.demo_mode);
  }

  setLoginVerifying(false);
  setLoginError(errorMessage);

  overlay.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();

  const btnSlot = document.getElementById('login-google-btn-slot');
  if (btnSlot) {
    renderGoogleLoginButton(btnSlot, {
      clientId: state.authConfig.google_client_id,
      onCredential: handleGoogleCredential,
      onError: (err) => {
        setLoginVerifying(false);
        setLoginError(err?.message || 'Unable to initialize Google Sign-In.');
      },
    });
  }
}

function hideLoginOverlay() {
  const overlay = document.getElementById('auth-login-overlay');
  if (overlay) overlay.classList.add('hidden');
  const anyModalOpen = document.querySelector('.rai-modal:not(.hidden)');
  if (!anyModalOpen) {
    document.body.classList.remove('overflow-hidden');
  }
}

async function handleGoogleCredential(credential) {
  if (!credential) {
    setLoginError('Google Sign-In did not return a credential. Please try again.');
    return;
  }

  saveIdToken(credential);
  setLoginError('');
  setLoginVerifying(true, 'Verifying your RAI account…');

  try {
    const res = await verifySession(credential);
    const verifiedUser = setAuthUserFromVerification(res, credential);

    setLoginVerifying(true, 'Loading lab inventory…');
    const loaded = await loadDashboard({ refresh: false, silent: true });
    if (!loaded) return;

    hideLoginOverlay();
    showToast(`Signed in as ${verifiedUser.full_name || verifiedUser.email}`, 'success', 3500);
    if (!maybeShowFirstLoginLineIdModal({ isDemoSwitch: false })) {
      consumePendingDeepLink();
    }
  } catch (err) {
    clearAuthSession();
    disableGoogleAutoSelect();
    setLoginVerifying(false);
    setLoginError(err?.message || 'Access denied. Please use an authorized Google account.');
  }
}

function handleSessionExpired() {
  if (sessionExpiryInFlight) return;
  sessionExpiryInFlight = true;

  try {
    demoMenuOpen = false;
    exportMenuOpen = false;
    clearAuthSession();
    destroyAllCharts();
    closeModal('modal-borrow');
    closeModal('modal-action');
    closeModal('modal-lightbox');
    closeModal('modal-line-id', { force: true });
    closeQrModal();
    closeAiDrawer();
    closeCartDrawer();
    renderAuthHeader();
    showLoginOverlay({
      errorMessage: 'Session expired — please sign in again',
    });
  } finally {
    setTimeout(() => {
      sessionExpiryInFlight = false;
    }, 300);
  }
}

function handleSignOut() {
  demoMenuOpen = false;
  exportMenuOpen = false;
  signOut();
  destroyAllCharts();
  closeModal('modal-borrow');
  closeModal('modal-action');
  closeModal('modal-lightbox');
  closeModal('modal-line-id', { force: true });
  closeQrModal();
  closeAiDrawer();
  closeCartDrawer();
  renderAuthHeader();
  renderGlobalBanners();
  showLoginOverlay({ errorMessage: '' });
  showToast('Signed out successfully.', 'info', 3000);
}

async function bootstrapApp() {
  state.isPreviewMode = !isAppsScriptConfigured();
  state.isLoading = true;
  state.lastError = null;
  updateRefreshSpinner(true);

  try {
    const authCfg = await fetchAuthConfig();
    applyAuthConfig(authCfg);

    if (state.authConfig.require_auth) {
      if (!hasStoredIdToken()) {
        state.isLoading = false;
        renderAuthHeader();
        renderGlobalBanners();
        renderFooterSync();
        showLoginOverlay({ errorMessage: '' });
        return;
      }

      hydrateAuthUserFromSession();
      hideLoginOverlay();
      const loaded = await loadDashboard({ refresh: false });
      if (loaded && !maybeShowFirstLoginLineIdModal({ isDemoSwitch: false })) {
        consumePendingDeepLink();
      }
      return;
    }

    hideLoginOverlay();
    const loaded = await loadDashboard({ refresh: false });
    if (loaded && !maybeShowFirstLoginLineIdModal({ isDemoSwitch: false })) {
      consumePendingDeepLink();
    }
  } catch (err) {
    state.isLoading = false;
    state.apiOnline = false;
    state.lastError = err?.message || 'Failed to read backend authentication configuration.';
    renderAll();
    const main = document.getElementById('main-content');
    if (main) {
      main.innerHTML = `
        <div class="max-w-lg mx-auto my-12 p-6 bg-white rounded-2xl border border-red-200 shadow-sm text-center space-y-3">
          <div class="w-12 h-12 mx-auto rounded-2xl bg-red-50 text-red-600 flex items-center justify-center">
            <i data-lucide="wifi-off" class="w-6 h-6"></i>
          </div>
          <h2 class="text-base font-extrabold text-slate-900">Unable to Connect to Backend</h2>
          <p class="text-xs sm:text-sm text-slate-600">${escapeHtml(state.lastError)}</p>
          <button type="button" data-action="retry-sync" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
            Retry Connection
          </button>
        </div>
      `;
      refreshIcons();
    }
    showToast(state.lastError, 'error', 6000);
  } finally {
    updateRefreshSpinner(false);
  }
}

/* =========================================================================
 * Data Loading & Synchronization
 * ========================================================================= */

async function loadDashboard({ refresh = false, silent = false } = {}) {
  state.isPreviewMode = !isAppsScriptConfigured();
  state.isSyncing = true;
  state.lastError = null;
  updateRefreshSpinner(true);

  try {
    const data = await fetchDashboard(refresh);
    normalizeSnapshot(data);
    state.apiOnline = true;
    state.isLoading = false;

    initializeAuth();

    // Ensure activeTab is permitted for the current effective_user.role
    enforceAllowedTabForRole();

    // Synchronize stored cart pool tags with current role
    syncCartPoolsForRole();

    // Prune stale selections in approval console (only Pending Approval rows may be bulk-selected)
    const pendingSet = new Set(
      state.borrow_logs
        .filter((l) => l.effective_status === 'Pending Approval')
        .map((l) => l.tx_id)
    );
    state.approvalsFilters.selectedTxIds = state.approvalsFilters.selectedTxIds.filter((id) =>
      pendingSet.has(id)
    );

    state.ai.offlineDetected = !state.public_config.llm_enabled;

    renderAll();
    if (refresh && !silent) {
      showToast(
        state.isPreviewMode
          ? 'Preview snapshot refreshed.'
          : 'Synced latest data from Google Sheets.',
        'info',
        2600
      );
    }
    return true;
  } catch (err) {
    state.isLoading = false;
    if (err?.authError) return false;
    state.apiOnline = false;
    state.lastError = err?.message || 'Failed to load inventory dashboard.';
    renderAll();
    showToast(state.lastError, 'error', 6000);
    return false;
  } finally {
    state.isSyncing = false;
    updateRefreshSpinner(false);
  }
}

function updateRefreshSpinner(spinning) {
  const icon = document.getElementById('icon-refresh');
  const btn = document.getElementById('btn-refresh');
  if (icon) icon.classList.toggle('animate-spin', spinning);
  if (btn) btn.disabled = spinning;
}

/* =========================================================================
 * Role-Aware Navigation & Full Render Orchestrator
 * ========================================================================= */

function isTabAllowedForCurrentRole(tab) {
  if (tab === 'approvals') return canApproveRequests();
  if (tab === 'operations') return canOperateAdminQueues();
  if (tab === 'broken') return true;
  return ['dashboard', 'inventory', 'loans'].includes(tab);
}

function enforceAllowedTabForRole() {
  if (
    !isTabAllowedForCurrentRole(state.activeTab) ||
    (state.activeTab === 'broken' && !canAccessBrokenTab())
  ) {
    state.activeTab = 'dashboard';
  }
}

function setActiveTab(tab) {
  if (!isTabAllowedForCurrentRole(tab)) {
    showToast(`Your current role (${getEffectiveRole()}) does not have access to this section.`, 'warning');
    return;
  }
  if (state.activeTab === 'dashboard' && tab !== 'dashboard') {
    destroyAllCharts();
  }
  exportMenuOpen = false;
  state.activeTab = tab;
  renderNavState();
  renderMainView();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderAll() {
  renderAuthHeader();
  renderNavState();
  renderGlobalBanners();
  renderMainView();
  renderAiDrawerStatus();
  renderAiMessages();
  updateCartBadges();
  if (isCartDrawerOpen()) renderCartDrawer();
  renderFooterSync();
  refreshIcons();
}

function renderFooterSync() {
  const el = document.getElementById('footer-sync-meta');
  if (!el) return;
  if (state.isPreviewMode) {
    el.textContent = 'MODE: OFFLINE PREVIEW';
  } else if (state.generated_at) {
    el.textContent = `SYNCED: ${state.generated_at} · ROLE: ${getEffectiveRole().toUpperCase()}`;
  } else {
    el.textContent = 'DISCONNECTED';
  }
}

function renderNavState() {
  const admin = isAdmin();
  const approver = canApproveRequests();
  const opsAccess = canOperateAdminQueues();
  const brokenAccess = canAccessBrokenTab();
  const k = state.kpis;

  // Toggle role-gated nav buttons (both desktop & mobile)
  document.querySelectorAll('[data-role-gate]').forEach((btn) => {
    const gate = btn.dataset.roleGate;
    const allowed =
      gate === 'admin'
        ? admin
        : gate === 'ops'
          ? opsAccess
          : gate === 'approver'
            ? approver
            : gate === 'broken_access'
              ? brokenAccess
              : true;
    btn.classList.toggle('hidden', !allowed);
  });

  // Unified v4 tab label: Disputes
  const navBrokenLabel = document.getElementById('nav-broken-label');
  const mobileBrokenLabel = document.getElementById('mobile-broken-label');
  if (navBrokenLabel) navBrokenLabel.textContent = 'Disputes';
  if (mobileBrokenLabel) mobileBrokenLabel.textContent = 'Disputes';

  // Active tab highlight
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.tab === state.activeTab);
  });

  // Exact backend notification badges (automatically hidden when 0)
  const myLoansBadge = parseNumber(k.my_loans_badge, 0);
  const approvalsBadge = approver ? parseNumber(k.approvals_badge, 0) : 0;
  const opsBadge = opsAccess ? parseNumber(k.ops_badge, 0) : 0;
  const disputesBadge = brokenAccess
    ? parseNumber(k.disputes_badge ?? k.disputes_open ?? k.broken_open, 0)
    : 0;

  updateBadge('nav-badge-loans', myLoansBadge);
  updateBadge('mobile-badge-loans', myLoansBadge);
  updateBadge('nav-badge-approvals', approvalsBadge);
  updateBadge('mobile-badge-approvals', approvalsBadge);
  updateBadge('nav-badge-operations', opsBadge);
  updateBadge('mobile-badge-operations', opsBadge);
  updateBadge('nav-badge-broken', disputesBadge);
  updateBadge('mobile-badge-broken', disputesBadge);
}

function updateBadge(id, count) {
  const el = document.getElementById(id);
  if (!el) return;
  if (count > 0) {
    el.textContent = count > 99 ? '99+' : String(count);
    el.classList.remove('hidden');
  } else {
    el.classList.add('hidden');
  }
}

/* =========================================================================
 * Header Account Controls (Runtime demo_mode + Google Auth Badge & Sign Out)
 * ========================================================================= */

function renderGoogleAccountChip(authUser, { compact = false, withChevron = false } = {}) {
  if (!authUser) return '';
  const pic = sanitizeUrl(authUser.picture || '');
  const displayName = authUser.full_name || authUser.email;
  const restricted = !state.authConfig.demo_mode && authUser.standing && authUser.standing !== 'Good';

  const avatarHtml = pic
    ? `<img
        src="${escapeHtml(pic)}"
        alt="${escapeHtml(displayName)}"
        referrerpolicy="no-referrer"
        data-avatar-fallback="${escapeHtml(getInitials(displayName))}"
        class="w-7 h-7 rounded-full object-cover border border-orange-200 shrink-0 bg-orange-50"
      />`
    : `<div class="w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 ${
        restricted
          ? 'bg-red-600 text-white'
          : 'bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white'
      }">
        ${escapeHtml(getInitials(displayName))}
      </div>`;

  if (compact) {
    return `
      <div
        class="hidden lg:flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full bg-orange-50/80 border border-orange-200/90"
        title="Signed in via Google: ${escapeHtml(displayName)} (${escapeHtml(authUser.email)})"
      >
        ${avatarHtml}
        <div class="hidden 2xl:flex flex-col leading-tight max-w-[120px]">
          <span class="text-[11px] font-bold text-slate-800 truncate">${escapeHtml(displayName)}</span>
          <span class="text-[10px] font-mono-code text-slate-500 truncate">${escapeHtml(authUser.email)}</span>
        </div>
      </div>
    `;
  }

  return `
    <div
      class="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border ${
        restricted ? 'border-red-300 bg-red-50/70' : 'border-orange-200/80 bg-white'
      } shadow-sm"
      title="${escapeHtml(displayName)} (${escapeHtml(authUser.email)})"
    >
      ${avatarHtml}
      <div class="hidden sm:flex flex-col text-left leading-tight max-w-[140px]">
        <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(displayName)}</span>
        <span class="text-[10px] font-semibold ${restricted ? 'text-red-700' : 'text-[#EA580C]'} truncate">
          ${escapeHtml(authUser.role || 'Student')} · ${escapeHtml(authUser.standing || 'Good')}
        </span>
      </div>
      ${withChevron ? `<i data-lucide="chevron-down" class="w-3.5 h-3.5 text-slate-400 shrink-0"></i>` : ''}
    </div>
  `;
}

function renderGoogleSessionMenuFooter(authUser) {
  if (!authUser) return '';
  const showSignOut = state.authConfig.require_auth || Boolean(state.authUser);
  return `
    <div class="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
      <div class="min-w-0">
        <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Google Session</div>
        <div class="text-[11px] font-mono-code text-slate-700 truncate">${escapeHtml(authUser.email)}</div>
        <div class="text-[10px] text-slate-500 mt-0.5">
          LINE ID: <strong class="font-mono-code text-slate-700">${escapeHtml(authUser.line_id || 'Not set')}</strong>
        </div>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button type="button" data-action="edit-line-id" class="px-2 py-1 rounded-lg border border-orange-200 bg-white text-[11px] font-bold text-[#EA580C] hover:bg-orange-50">
          LINE ID
        </button>
        ${
          showSignOut
            ? `<button type="button" data-action="google-signout" class="px-2.5 py-1 rounded-lg border border-red-200 bg-white text-[11px] font-bold text-red-600 hover:bg-red-50">
          Sign Out
        </button>`
            : ''
        }
      </div>
    </div>
  `;
}

function renderAuthHeader() {
  const slot = document.getElementById('auth-header-slot');
  if (!slot) return;

  const { demo_mode, require_auth } = state.authConfig;
  const authUser = state.authUser;
  const effUser = getEffectiveUser();

  if (!demo_mode) {
    if (effUser) {
      const sessionUser = authUser || effUser;
      slot.innerHTML = `
        <div class="flex items-center gap-1.5 sm:gap-2 pl-1.5 border-l border-slate-200">
          <div class="relative">
            <button
              type="button"
              id="btn-demo-switcher"
              class="rounded-xl hover:opacity-95 transition focus:outline-none"
              aria-expanded="${demoMenuOpen ? 'true' : 'false'}"
              aria-haspopup="menu"
              title="Account &amp; Google Session"
            >
              ${renderGoogleAccountChip(effUser, { compact: false, withChevron: true })}
            </button>
            <div
              id="demo-switcher-menu"
              class="${demoMenuOpen ? '' : 'hidden'} absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl shadow-2xl border border-orange-100 overflow-hidden z-50"
              role="menu"
            >
              ${renderGoogleSessionMenuFooter(sessionUser)}
            </div>
          </div>
        </div>
      `;
    } else if (require_auth) {
      slot.innerHTML = `
        <span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-orange-50 border border-orange-200 text-xs font-bold text-[#EA580C]">
          <i data-lucide="log-in" class="w-3.5 h-3.5"></i>
          <span>Sign In</span>
        </span>
      `;
    } else {
      slot.innerHTML = '';
    }
    return;
  }

  // DEMO MODE: Role Switcher sending act_as_email + Compact Google Badge & Sign Out
  const restricted = effUser && effUser.standing !== 'Good';
  const avatarBg = restricted
    ? 'bg-red-600 text-white ring-2 ring-red-200'
    : isAdmin()
      ? 'bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white'
      : canApproveRequests()
        ? 'bg-amber-500 text-white'
        : 'bg-slate-800 text-white';

  slot.innerHTML = `
    <div class="flex items-center gap-1.5 sm:gap-2">
      <div class="relative">
        <button
          type="button"
          id="btn-demo-switcher"
          class="flex items-center gap-2 pl-1.5 pr-2 py-1 rounded-xl border ${
            restricted ? 'border-red-300 bg-red-50/70' : 'border-slate-200 bg-white hover:border-orange-300'
          } transition-colors shadow-sm"
          aria-expanded="${demoMenuOpen ? 'true' : 'false'}"
          aria-haspopup="listbox"
          title="Switch Active Demo Role (act_as_email)"
        >
          <div class="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0 ${avatarBg}">
            ${escapeHtml(getInitials(effUser?.full_name || '?'))}
          </div>
          <div class="hidden sm:flex flex-col text-left leading-tight max-w-[120px]">
            <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(effUser?.full_name || 'Demo Account')}</span>
            <span class="text-[10px] font-semibold ${restricted ? 'text-red-700' : 'text-[#EA580C]'} truncate">
              ${escapeHtml(effUser ? `${effUser.role} · ${effUser.standing}` : 'Demo Mode')}
            </span>
          </div>
          <i data-lucide="chevron-down" class="w-3.5 h-3.5 text-slate-400 shrink-0"></i>
        </button>

        <div
          id="demo-switcher-menu"
          class="${demoMenuOpen ? '' : 'hidden'} absolute right-0 mt-2 w-80 max-w-[calc(100vw-1.5rem)] bg-white rounded-2xl shadow-2xl border border-orange-100 overflow-hidden z-50"
          role="listbox"
        >
          <div class="px-4 py-3 bg-gradient-to-r from-orange-50 to-amber-50 border-b border-orange-100">
            <div class="flex items-center justify-between">
              <span class="text-xs font-extrabold uppercase tracking-wider text-[#EA580C]">Act As (Demo Role)</span>
              <span class="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white border border-orange-200 text-slate-600">DEMO MODE</span>
            </div>
            <p class="text-[11px] text-slate-500 mt-0.5">Switching re-fetches server-filtered data via act_as_email</p>
          </div>

          <div class="max-h-72 overflow-y-auto divide-y divide-slate-100">
            ${
              state.users.length === 0
                ? `<div class="p-4 text-xs text-slate-500 text-center">No users loaded yet.</div>`
                : state.users
                    .map((u) => {
                      const isSelected = effUser && u.email.toLowerCase() === effUser.email.toLowerCase();
                      return `
                        <button
                          type="button"
                          data-switch-user="${escapeHtml(u.email)}"
                          class="w-full text-left px-4 py-2.5 hover:bg-orange-50/70 transition-colors flex items-center justify-between gap-2 ${
                            isSelected ? 'bg-orange-50/90' : ''
                          }"
                        >
                          <div class="min-w-0">
                            <div class="flex items-center gap-1.5">
                              <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(u.full_name)}</span>
                              ${isSelected ? `<i data-lucide="check" class="w-3.5 h-3.5 text-[#F97316] shrink-0"></i>` : ''}
                            </div>
                            <div class="text-[11px] text-slate-500 font-mono-code truncate">${escapeHtml(u.email)}</div>
                            <div class="flex flex-wrap items-center gap-1.5 mt-1">
                              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${getRoleBadgeClasses(u.role)}">${escapeHtml(u.role)}</span>
                              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${getStandingBadgeClasses(u.standing)}">${escapeHtml(u.standing)}</span>
                            </div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')
            }
          </div>

          ${renderGoogleSessionMenuFooter(authUser)}
        </div>
      </div>

      ${
        authUser
          ? `
            <div class="hidden lg:flex items-center pl-1.5 border-l border-slate-200">
              ${renderGoogleAccountChip(authUser, { compact: true })}
            </div>
          `
          : ''
      }
    </div>
  `;
}

/* =========================================================================
 * Global Banners
 * ========================================================================= */

function renderGlobalBanners() {
  const container = document.getElementById('global-banners');
  if (!container) return;

  const banners = [];
  const effUser = getEffectiveUser();

  if (state.isPreviewMode) {
    banners.push(`
      <div class="flex items-start gap-2.5 px-4 py-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs sm:text-sm">
        <i data-lucide="wrench" class="w-4 h-4 text-[#D97706] shrink-0 mt-0.5"></i>
        <span><strong>Offline Preview Mode:</strong> Paste your deployed Apps Script v3 <code class="font-mono-code bg-amber-100 px-1 rounded">/exec</code> URL into <code class="font-mono-code bg-amber-100 px-1 rounded">js/config.js</code>.</span>
      </div>
    `);
  }

  if (state.lastError) {
    banners.push(`
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-50 border border-red-200 text-red-900">
        <div class="flex items-start gap-2.5 text-xs sm:text-sm">
          <i data-lucide="alert-circle" class="w-5 h-5 text-red-600 shrink-0 mt-0.5"></i>
          <div>
            <p class="font-bold">Backend Connection Error</p>
            <p class="text-red-700 mt-0.5">${escapeHtml(state.lastError)}</p>
          </div>
        </div>
        <button type="button" data-action="retry-sync" class="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shrink-0 self-start sm:self-center">
          Retry Sync
        </button>
      </div>
    `);
  }

  if (effUser && String(effUser.standing || 'Good').trim() !== 'Good') {
    banners.push(`
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-50 border border-red-300 text-red-950 shadow-sm">
        <div class="flex items-start gap-2.5">
          <div class="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
            <i data-lucide="shield-ban" class="w-4 h-4"></i>
          </div>
          <div class="text-xs sm:text-sm">
            <p class="font-extrabold text-red-900">Borrowing Blocked — Standing: ${escapeHtml(effUser.standing)}</p>
            <p class="text-red-800 mt-0.5">${escapeHtml(effUser.full_name)} cannot submit new equipment carts until an Admin resolves open corrective cases and restores standing to Good.</p>
          </div>
        </div>
      </div>
    `);
  }

  container.innerHTML = banners.join('');
}

/* =========================================================================
 * Main View Router
 * ========================================================================= */

function renderMainView() {
  const main = document.getElementById('main-content');
  if (!main || state.isLoading) return;

  switch (state.activeTab) {
    case 'dashboard':
      renderDashboardView(main);
      break;
    case 'inventory':
      renderInventoryView(main);
      break;
    case 'loans':
      renderMyLoansView(main);
      break;
    case 'approvals':
      renderApprovalsView(main);
      break;
    case 'operations':
      renderOperationsView(main);
      break;
    case 'broken':
      renderBrokenView(main);
      break;
    default:
      renderDashboardView(main);
  }
  refreshIcons();
}

/* =========================================================================
 * VIEW 1: DASHBOARD (KPIs, Admin Download Report, Charts, Actionable Alerts)
 * ========================================================================= */

function renderDashboardView(container) {
  const k = state.kpis;
  const alerts = getActionableAlerts();
  const user = getEffectiveUser();
  const role = getEffectiveRole();
  const admin = isAdmin();
  const supervisor = isSupervisor();
  const chartScopedLogs = admin
    ? state.borrow_logs
    : state.borrow_logs.filter((l) => l.is_mine === true);
  const catSummary = computeCategoryStockSummary(10);
  const otherCats = catSummary.otherCategories;
  const other = catSummary.otherTotals;
  const includeOther = Boolean(state.dashboardChart?.includeOtherInChart);

  let kpiCards = [];
  if (admin) {
    kpiCards = [
      {
        label: 'Usable SKUs',
        value: k.total_items,
        icon: 'boxes',
        accent: 'text-[#F97316] bg-orange-50 border-orange-200',
        ring: 'hover:border-orange-300',
        nav: 'inventory:all',
      },
      {
        label: 'Pending Approvals',
        value: k.pending_approval,
        icon: 'check-square',
        accent:
          k.pending_approval > 0
            ? 'text-[#D97706] bg-amber-50 border-amber-300'
            : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.pending_approval > 0 ? 'border-amber-200 bg-amber-50/30' : '',
        nav: 'approvals:all',
      },
      {
        label: 'Waiting Pickup',
        value: k.waiting_collection,
        icon: 'package-open',
        accent:
          k.waiting_collection > 0
            ? 'text-sky-700 bg-sky-50 border-sky-200'
            : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: '',
        nav: 'operations:handover',
      },
      {
        label: 'Active Loans',
        value: k.active_loans,
        icon: 'package-check',
        accent: 'text-[#EA580C] bg-orange-50 border-orange-200',
        ring: 'hover:border-orange-300',
        nav: 'operations:active:Active',
      },
      {
        label: 'Overdue',
        value: k.overdue_loans,
        icon: 'clock-alert',
        accent: k.overdue_loans > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.overdue_loans > 0 ? 'border-red-200 bg-red-50/30' : '',
        nav: 'operations:active:Overdue',
      },
      {
        label: 'Returns / Inspect',
        value: k.returned_by_user + k.pending_inspection,
        icon: 'clipboard-check',
        accent:
          k.returned_by_user + k.pending_inspection > 0
            ? 'text-indigo-700 bg-indigo-50 border-indigo-200'
            : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: '',
        nav: k.pending_inspection > 0 ? 'operations:inspection' : 'operations:returns',
      },
      {
        label: 'Open Disputes',
        value: k.disputes_open,
        icon: 'shield-alert',
        accent:
          k.disputes_open > 0
            ? 'text-violet-700 bg-violet-50 border-violet-200'
            : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.disputes_open > 0 ? 'border-violet-200 bg-violet-50/30' : '',
        nav: 'broken:open',
      },
      {
        label: 'Expiring ≤30d',
        value: k.expiring_soon,
        icon: 'calendar-clock',
        accent: k.expiring_soon > 0 ? 'text-[#F59E0B] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: '',
        nav: 'inventory:expiring',
      },
    ];
  } else if (supervisor) {
    kpiCards = [
      {
        label: 'Usable SKUs',
        value: k.total_items,
        icon: 'boxes',
        accent: 'text-[#F97316] bg-orange-50 border-orange-200',
        ring: 'hover:border-orange-300',
        nav: 'inventory:all',
      },
      {
        label: 'Pending Approvals',
        value: k.pending_approval,
        icon: 'check-square',
        accent:
          k.pending_approval > 0
            ? 'text-[#D97706] bg-amber-50 border-amber-300'
            : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.pending_approval > 0 ? 'border-amber-200 bg-amber-50/30' : '',
        nav: 'approvals:all',
      },
      {
        label: 'My Active Loans',
        value: k.active_loans,
        icon: 'package-check',
        accent: k.active_loans > 0 ? 'text-[#EA580C] bg-orange-50 border-orange-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: 'hover:border-orange-300',
        nav: 'loans:active_overdue:Active',
      },
      {
        label: 'My Overdue',
        value: k.overdue_loans,
        icon: 'clock-alert',
        accent: k.overdue_loans > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.overdue_loans > 0 ? 'border-red-200 bg-red-50/30' : '',
        nav: 'loans:active_overdue:Overdue',
      },
      {
        label: 'Open Disputes',
        value: k.disputes_open,
        icon: 'shield-alert',
        accent: k.disputes_open > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.disputes_open > 0 ? 'border-red-200 bg-red-50/30' : '',
        nav: 'broken:open',
      },
      {
        label: 'Expiring ≤30d',
        value: k.expiring_soon,
        icon: 'calendar-clock',
        accent: k.expiring_soon > 0 ? 'text-[#F59E0B] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: '',
        nav: 'inventory:expiring',
      },
    ];
  } else {
    // Lecturer & Student: personal KPIs scoped strictly to tx.is_mine === true
    const myPendingTotal = k.pending_approval + k.pending_acknowledgement;
    kpiCards = [
      {
        label: 'Usable SKUs',
        value: k.total_items,
        icon: 'boxes',
        accent: 'text-[#F97316] bg-orange-50 border-orange-200',
        ring: 'hover:border-orange-300',
        nav: 'inventory:all',
      },
      {
        label: 'My Active Loans',
        value: k.active_loans,
        icon: 'package-check',
        accent: k.active_loans > 0 ? 'text-[#EA580C] bg-orange-50 border-orange-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: 'hover:border-orange-300',
        nav: 'loans:active_overdue:Active',
      },
      {
        label: 'My Overdue',
        value: k.overdue_loans,
        icon: 'clock-alert',
        accent: k.overdue_loans > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.overdue_loans > 0 ? 'border-red-200 bg-red-50/30' : '',
        nav: 'loans:active_overdue:Overdue',
      },
      {
        label: 'My Pending Requests',
        value: myPendingTotal,
        icon: 'hourglass',
        accent: myPendingTotal > 0 ? 'text-[#D97706] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: myPendingTotal > 0 ? 'border-amber-200 bg-amber-50/30' : '',
        nav: 'loans:pending',
      },
      {
        label: 'Open Disputes',
        value: k.disputes_open,
        icon: 'shield-alert',
        accent: k.disputes_open > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: k.disputes_open > 0 ? 'border-red-200 bg-red-50/30' : '',
        nav: 'broken:open',
      },
      {
        label: 'Expiring ≤30d',
        value: k.expiring_soon,
        icon: 'calendar-clock',
        accent: k.expiring_soon > 0 ? 'text-[#F59E0B] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
        ring: '',
        nav: 'inventory:expiring',
      },
    ];
  }

  const urgencyStyles = {
    critical: { row: 'border-l-4 border-l-red-500 bg-red-50/40 hover:bg-red-50/75', pill: 'bg-red-100 text-red-800 border-red-200' },
    urgent: { row: 'border-l-4 border-l-[#F97316] bg-orange-50/45 hover:bg-orange-50/80', pill: 'bg-orange-100 text-orange-900 border-orange-200' },
    warning: { row: 'border-l-4 border-l-[#F59E0B] bg-amber-50/40 hover:bg-amber-50/80', pill: 'bg-amber-100 text-amber-900 border-amber-300' },
    info: { row: 'border-l-4 border-l-slate-400 bg-slate-50/60 hover:bg-slate-100/70', pill: 'bg-slate-100 text-slate-700 border-slate-200' },
  };

  container.innerHTML = `
    <div class="space-y-6">
      <!-- Hero Banner -->
      <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white rounded-2xl border border-orange-100/90 p-5 shadow-sm">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${getRoleBadgeClasses(role)}">
              <span class="w-1.5 h-1.5 rounded-full bg-current"></span>
              ${escapeHtml(role)} Workspace
            </span>
            ${
              user
                ? `<span class="text-xs font-semibold text-slate-500">Effective user: <strong class="text-slate-800">${escapeHtml(user.full_name)}</strong></span>`
                : ''
            }
          </div>
          <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 mt-1.5">
            RAI Lab Inventory Control
          </h1>
          <p class="text-xs sm:text-sm text-slate-500 mt-0.5">
            ${
              admin
                ? 'Full lab operations, Public/Reserved stock control, handover & inspection queues, dispute resolution, and Excel reporting.'
                : supervisor
                  ? 'Full Operations console (approvals, handover, returns, inspection), Dispute visibility, and key-authorized stock entry.'
                  : 'Browse available lab equipment, build multi-item request carts, and track your active loans.'
            }
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          ${
            admin
              ? `
                <div class="relative" id="export-menu-wrapper">
                  <button
                    type="button"
                    id="btn-toggle-export-menu"
                    class="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 text-xs sm:text-sm font-bold transition"
                  >
                    <i data-lucide="file-spreadsheet" class="w-4 h-4"></i>
                    <span>Download Report</span>
                    <i data-lucide="chevron-down" class="w-3.5 h-3.5"></i>
                  </button>
                  <div id="export-menu-dropdown" class="${exportMenuOpen ? '' : 'hidden'} absolute right-0 mt-2 w-64 bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden z-40">
                    <div class="px-3.5 py-2.5 bg-slate-50 border-b border-slate-100 text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                      Admin Dashboard Exports
                    </div>
                    <div class="p-1.5 space-y-1">
                      <button type="button" data-export="xlsx-full" class="w-full text-left px-3 py-2 rounded-xl hover:bg-emerald-50 text-xs font-bold text-slate-800 flex items-center gap-2">
                        <i data-lucide="download" class="w-4 h-4 text-emerald-600"></i>
                        <span>Full Multi-Sheet Workbook (.xlsx)</span>
                      </button>
                      <button type="button" data-export="csv-inventory" class="w-full text-left px-3 py-2 rounded-xl hover:bg-orange-50 text-xs font-semibold text-slate-700 flex items-center gap-2">
                        <i data-lucide="file-text" class="w-4 h-4 text-[#F97316]"></i>
                        <span>Usable Inventory (.csv)</span>
                      </button>
                      <button type="button" data-export="csv-broken" class="w-full text-left px-3 py-2 rounded-xl hover:bg-orange-50 text-xs font-semibold text-slate-700 flex items-center gap-2">
                        <i data-lucide="file-text" class="w-4 h-4 text-violet-600"></i>
                        <span>Disputes (.csv)</span>
                      </button>
                      <button type="button" data-export="csv-borrow_logs" class="w-full text-left px-3 py-2 rounded-xl hover:bg-orange-50 text-xs font-semibold text-slate-700 flex items-center gap-2">
                        <i data-lucide="file-text" class="w-4 h-4 text-[#D97706]"></i>
                        <span>Borrow Logs (.csv)</span>
                      </button>
                    </div>
                  </div>
                </div>
              `
              : ''
          }
          <button type="button" data-action="open-qr" class="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-orange-200 bg-orange-50 text-[#EA580C] hover:bg-orange-100 text-xs sm:text-sm font-bold transition">
            <i data-lucide="qr-code" class="w-4 h-4"></i>
            <span>Scan QR</span>
          </button>
          <button type="button" data-kpi-nav="inventory:all" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
            <i data-lucide="shopping-cart" class="w-4 h-4"></i>
            <span>Browse Catalog</span>
          </button>
        </div>
      </section>

      <!-- Responsive KPI Strip -->
      <section class="grid grid-cols-2 sm:grid-cols-3 ${kpiCards.length >= 7 ? 'lg:grid-cols-8' : 'lg:grid-cols-6'} gap-3">
        ${kpiCards
          .map(
            (c) => `
            <button type="button" data-kpi-nav="${c.nav}" class="kpi-card text-left bg-white rounded-2xl border border-slate-200/90 p-3.5 flex flex-col justify-between gap-2 ${c.ring}">
              <div class="flex items-center justify-between gap-1.5">
                <span class="text-[11px] font-bold text-slate-500 leading-tight">${escapeHtml(c.label)}</span>
                <span class="w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${c.accent}">
                  <i data-lucide="${c.icon}" class="w-3.5 h-3.5"></i>
                </span>
              </div>
              <div class="text-2xl font-extrabold font-mono-code tracking-tight text-slate-900">${escapeHtml(c.value)}</div>
            </button>
          `
          )
          .join('')}
      </section>

      <!-- Charts Row -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm flex flex-col">
          <div class="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Stock Availability by Category</h2>
              <p class="text-xs text-slate-500">
                ${
                  otherCats.length > 0
                    ? admin
                      ? 'Top 10 categories (Public + Reserved pools)'
                      : 'Top 10 categories by available equipment'
                    : admin
                      ? 'All categories (Public + Reserved pools)'
                      : 'All categories by available equipment'
                }
              </p>
            </div>
            <span class="text-[11px] font-mono-code font-semibold px-2.5 py-1 rounded-lg bg-orange-50 text-[#EA580C] border border-orange-200 shrink-0">
              ${state.inventory.length.toLocaleString()} SKUs
            </span>
          </div>
          <div class="relative h-[265px] w-full">
            <canvas id="chart-category-stock"></canvas>
            <div id="chart-category-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs text-slate-400">No inventory data.</div>
          </div>
          ${
            otherCats.length > 0
              ? `
                <div class="mt-3.5 pt-3 border-t border-slate-100">
                  <div class="rounded-xl bg-slate-50/90 border border-slate-200/80 px-3.5 py-2.5 space-y-2">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs">
                          <span class="font-extrabold text-slate-800">Other (${other.categoryCount} categories)</span>
                          <span class="text-slate-400">·</span>
                          <span class="text-slate-600"><strong class="font-mono-code text-[#EA580C]">${other.available.toLocaleString()}</strong> available</span>
                          <span class="text-slate-400">·</span>
                          <span class="text-slate-600"><strong class="font-mono-code text-[#D97706]">${other.checkedOut.toLocaleString()}</strong> checked out</span>
                          <span class="text-slate-400">·</span>
                          <span class="font-mono-code font-semibold text-slate-700">${other.sharePct}% of total units</span>
                          <span class="text-slate-400">·</span>
                          <span class="font-mono-code font-semibold text-slate-600">${other.skus.toLocaleString()} SKUs</span>
                        </div>
                      </div>
                      <div class="flex flex-wrap items-center gap-2.5 shrink-0">
                        <button
                          type="button"
                          data-action="open-other-categories"
                          class="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-orange-200 bg-white hover:bg-orange-50 text-[#EA580C] text-[11px] font-bold transition shadow-sm"
                        >
                          <span>View all ${other.categoryCount}</span>
                          <i data-lucide="chevron-right" class="w-3.5 h-3.5"></i>
                        </button>
                        <label
                          for="toggle-include-other-chart"
                          class="inline-flex items-center gap-1.5 cursor-pointer select-none"
                          title="Temporarily plot the combined Other bucket alongside the Top 10 categories"
                        >
                          <span class="relative inline-flex items-center">
                            <input
                              type="checkbox"
                              id="toggle-include-other-chart"
                              role="switch"
                              aria-checked="${includeOther ? 'true' : 'false'}"
                              ${includeOther ? 'checked' : ''}
                              class="sr-only peer"
                            />
                            <span class="w-9 h-5 rounded-full bg-slate-300 peer-checked:bg-[#F97316] transition-colors block relative after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:w-4 after:h-4 after:rounded-full after:bg-white after:shadow-sm after:transition-transform peer-checked:after:translate-x-4"></span>
                          </span>
                          <span class="text-[11px] font-semibold text-slate-600">Include Other in chart</span>
                        </label>
                      </div>
                    </div>
                    <div
                      class="h-1.5 w-full rounded-full bg-slate-200/80 overflow-hidden flex"
                      title="Other categories: ${other.available.toLocaleString()} available (${other.availableRatioPct}%) · ${other.checkedOut.toLocaleString()} checked out (${other.checkedOutRatioPct}%)"
                    >
                      <div class="h-full bg-[#F97316]" style="width: ${other.availableRatioPct}%"></div>
                      <div class="h-full bg-[#FCD34D]" style="width: ${other.checkedOutRatioPct}%"></div>
                    </div>
                  </div>
                </div>
              `
              : ''
          }
        </div>

        <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm flex flex-col">
          <div class="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Loan Status Breakdown</h2>
              <p class="text-xs text-slate-500">${admin ? 'Live status distribution across department loans' : 'Live status distribution across your requests &amp; loans'}</p>
            </div>
            <span id="chart-loan-total" class="text-[11px] font-mono-code font-semibold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
              ${chartScopedLogs.length} total
            </span>
          </div>
          <div class="relative h-[265px] w-full">
            <canvas id="chart-loan-status"></canvas>
            <div id="chart-loan-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs text-slate-400">No transactions yet.</div>
          </div>
        </div>
      </section>

      <!-- Actionable Alerts Panel -->
      <section class="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div class="px-5 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-orange-50/60 via-amber-50/40 to-white">
          <div class="flex items-center gap-2.5">
            <div class="w-8 h-8 rounded-xl bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white flex items-center justify-center shadow-sm">
              <i data-lucide="bell-ring" class="w-4 h-4"></i>
            </div>
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Actionable Lab Alerts</h2>
              <p class="text-xs text-slate-500">Prioritized queue alerts &amp; expiry warnings for your role</p>
            </div>
          </div>
          <span class="text-xs font-bold px-2.5 py-1 rounded-full ${alerts.length > 0 ? 'bg-orange-100 text-[#EA580C]' : 'bg-emerald-100 text-emerald-700'}">
            ${alerts.length} active
          </span>
        </div>

        ${
          alerts.length === 0
            ? `<div class="p-10 text-center text-xs text-slate-500">All clear — no urgent lab alerts right now.</div>`
            : `<div class="divide-y divide-slate-100">
                ${alerts
                  .map((a) => {
                    const st = urgencyStyles[a.urgency] || urgencyStyles.info;
                    return `
                      <div class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${st.row}">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border ${st.pill}">${escapeHtml(a.category)}</span>
                            <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${escapeHtml(a.title)}</span>
                          </div>
                          <p class="text-xs text-slate-600 mt-1">${escapeHtml(a.detail)}</p>
                        </div>
                        <button type="button" data-alert-action="${escapeHtml(a.actionType)}" data-alert-target="${escapeHtml(a.targetId)}" class="self-start sm:self-center shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-orange-300 hover:text-[#EA580C] text-xs font-bold text-slate-700 shadow-sm transition">
                          <span>${escapeHtml(a.actionLabel)}</span>
                          <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                        </button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </section>
    </div>
  `;

  renderDashboardCharts();
}

/* =========================================================================
 * VIEW 2: USABLE INVENTORY CATALOG (Paginated 30/page, BULK, Pool Split)
 * ========================================================================= */

function getFilteredInventory() {
  const { search, category, location, pool, status } = state.inventoryFilters;
  const q = search.trim().toLowerCase();
  const showPoolSplit = canSeePoolSplit();

  return state.inventory.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;
    if (location !== 'all' && item.location !== location) return false;

    if (pool === 'bulk' && !item.is_bulk) return false;
    if (showPoolSplit && pool === 'Public' && !item.is_bulk && item.public_total_qty <= 0 && item.public_available_qty <= 0) return false;
    if (showPoolSplit && pool === 'Reserved' && item.reserved_total_qty <= 0 && item.reserved_available_qty <= 0) return false;

    const expiry = getExpiryInfo(item);
    const stock = getStockStatus(item, showPoolSplit);
    if (status === 'available' && !item.is_bulk && (stock === 'out_of_stock' || stock === 'expired' || stock === 'inactive')) return false;
    if (status === 'low_stock' && stock !== 'low_stock') return false;
    if (status === 'expiring' && expiry.state !== 'expiring_7d' && expiry.state !== 'expiring_30d') return false;
    if (status === 'expired' && expiry.state !== 'expired') return false;

    if (q) {
      const hay = `${item.item_id} ${item.name} ${item.brand} ${item.category} ${item.location} ${item.detailed_loc} ${item.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function renderInventoryView(container) {
  const showPoolSplit = canSeePoolSplit();
  const showIds = canShowItemIds();
  const admin = isAdmin();
  const canStock = canManageStock();
  const categories = Array.from(new Set(state.inventory.map((i) => i.category).filter(Boolean))).sort();
  const locations = Array.from(new Set(state.inventory.map((i) => i.location).filter(Boolean))).sort();

  const statusOptions = [
    { id: 'all', label: 'All' },
    { id: 'available', label: 'Available' },
    { id: 'low_stock', label: 'Low Stock' },
    { id: 'expiring', label: 'Expiring ≤30d' },
    { id: 'expired', label: 'Expired' },
  ];

  container.innerHTML = `
    <div class="space-y-4">
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm space-y-3.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold tracking-tight text-slate-900">Usable Inventory Catalog</h1>
            <p class="text-xs sm:text-sm text-slate-500">
              ${
                showPoolSplit
                  ? 'Showing Public &amp; Reserved pools. Add items to your Request Cart or scan QR labels.'
                  : 'Browse available lab equipment, add items to your Request Cart, or scan QR labels.'
              }
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2 shrink-0">
            <span id="inventory-result-count" class="text-xs font-mono-code font-semibold px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600"></span>
            <button type="button" data-action="open-qr" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-xs font-bold text-[#EA580C]">
              <i data-lucide="qr-code" class="w-3.5 h-3.5"></i>
              <span>Scan QR</span>
            </button>
            ${
              admin
                ? `
                  <button type="button" data-export="csv-inventory-filtered" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:border-orange-300 text-xs font-bold text-slate-700">
                    <i data-lucide="download" class="w-3.5 h-3.5"></i>
                    <span>CSV</span>
                  </button>
                `
                : ''
            }
            ${
              canStock
                ? `
                  <button type="button" data-open-stock-editor="" class="btn-rai-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold">
                    <i data-lucide="plus" class="w-4 h-4"></i>
                    <span>+ New Item Entry</span>
                  </button>
                `
                : ''
            }
          </div>
        </div>

        <!-- Search + Select Filters -->
        <div class="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div class="relative md:col-span-5">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="search"
              id="inventory-search-input"
              value="${escapeHtml(state.inventoryFilters.search)}"
              placeholder="${showIds ? 'Search name, ID, brand, room, or shelf…' : 'Search name, brand, category, room, or shelf…'}"
              class="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
            />
          </div>

          <select id="inv-filter-category" class="md:col-span-3 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#F97316]">
            <option value="all">All Categories (${categories.length})</option>
            ${categories
              .map((c) => `<option value="${escapeHtml(c)}" ${state.inventoryFilters.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`)
              .join('')}
          </select>

          <select id="inv-filter-location" class="md:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#F97316]">
            <option value="all">All Locations</option>
            ${locations
              .map((loc) => `<option value="${escapeHtml(loc)}" ${state.inventoryFilters.location === loc ? 'selected' : ''}>${escapeHtml(loc)}</option>`)
              .join('')}
          </select>

          <select id="inv-filter-pool" class="md:col-span-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#F97316]">
            ${
              showPoolSplit
                ? `
                  <option value="all" ${state.inventoryFilters.pool === 'all' ? 'selected' : ''}>All Pools</option>
                  <option value="Public" ${state.inventoryFilters.pool === 'Public' ? 'selected' : ''}>Public Only</option>
                  <option value="Reserved" ${state.inventoryFilters.pool === 'Reserved' ? 'selected' : ''}>Reserved Only</option>
                  <option value="bulk" ${state.inventoryFilters.pool === 'bulk' ? 'selected' : ''}>BULK Items</option>
                `
                : `
                  <option value="all" ${state.inventoryFilters.pool === 'all' ? 'selected' : ''}>All Items</option>
                  <option value="bulk" ${state.inventoryFilters.pool === 'bulk' ? 'selected' : ''}>BULK Items</option>
                `
            }
          </select>
        </div>

        <!-- Status Filter Pills -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            ${statusOptions
              .map((opt) => {
                const active = state.inventoryFilters.status === opt.id;
                return `
                  <button
                    type="button"
                    data-inv-status="${opt.id}"
                    class="shrink-0 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                      active
                        ? 'bg-[#F97316] text-white border-[#F97316]'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                    }"
                  >
                    ${escapeHtml(opt.label)}
                  </button>
                `;
              })
              .join('')}
          </div>

          <button type="button" data-action="reset-inv-filters" class="text-xs font-bold text-[#EA580C] hover:underline">
            Reset Filters
          </button>
        </div>
      </section>

      <section id="inventory-grid-container"></section>
      <section id="inventory-pagination-container"></section>
    </div>
  `;

  renderInventoryGrid();
}

function renderInventoryGrid() {
  const gridContainer = document.getElementById('inventory-grid-container');
  const pageContainer = document.getElementById('inventory-pagination-container');
  const countEl = document.getElementById('inventory-result-count');
  if (!gridContainer) return;

  const filtered = getFilteredInventory();
  const totalPages = Math.max(1, Math.ceil(filtered.length / CATALOG_PAGE_SIZE));
  if (state.inventoryFilters.page > totalPages) state.inventoryFilters.page = totalPages;
  if (state.inventoryFilters.page < 1) state.inventoryFilters.page = 1;

  const page = state.inventoryFilters.page;
  const startIdx = (page - 1) * CATALOG_PAGE_SIZE;
  const pageItems = filtered.slice(startIdx, startIdx + CATALOG_PAGE_SIZE);

  if (countEl) {
    countEl.textContent =
      filtered.length === 0
        ? `0 of ${state.inventory.length}`
        : `${startIdx + 1}–${startIdx + pageItems.length} of ${filtered.length} SKUs`;
  }

  if (filtered.length === 0) {
    gridContainer.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-10 text-center">
        <p class="text-sm font-bold text-slate-800">No matching catalog items</p>
        <p class="text-xs text-slate-500 mt-1">Try broadening your search or resetting filters.</p>
        <button type="button" data-action="reset-inv-filters" class="mt-4 px-4 py-2 rounded-xl border border-orange-200 bg-orange-50 text-[#EA580C] text-xs font-bold">
          Reset Filters
        </button>
      </div>
    `;
    if (pageContainer) pageContainer.innerHTML = '';
    refreshIcons();
    return;
  }

  gridContainer.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      ${pageItems.map((item) => renderInventoryCard(item)).join('')}
    </div>
  `;

  if (pageContainer) {
    if (totalPages <= 1) {
      pageContainer.innerHTML = '';
    } else {
      // Compact page window around current page
      const pages = [];
      for (let p = 1; p <= totalPages; p += 1) {
        if (p === 1 || p === totalPages || Math.abs(p - page) <= 2) {
          pages.push(p);
        } else if (pages[pages.length - 1] !== '…') {
          pages.push('…');
        }
      }

      pageContainer.innerHTML = `
        <div class="bg-white rounded-2xl border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <span class="text-xs text-slate-500 font-medium">
            Page <strong class="font-mono-code text-slate-900">${page}</strong> of <strong class="font-mono-code text-slate-900">${totalPages}</strong> (${CATALOG_PAGE_SIZE} items/page)
          </span>
          <div class="flex items-center gap-1 flex-wrap">
            <button
              type="button"
              data-inv-page="${page - 1}"
              ${page <= 1 ? 'disabled' : ''}
              class="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:border-orange-300 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Prev
            </button>
            ${pages
              .map((p) =>
                p === '…'
                  ? `<span class="px-1.5 text-xs text-slate-400">…</span>`
                  : `<button
                      type="button"
                      data-inv-page="${p}"
                      class="min-w-[32px] px-2.5 py-1.5 rounded-lg text-xs font-mono-code font-bold border transition ${
                        p === page
                          ? 'bg-[#F97316] text-white border-[#F97316]'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-orange-300'
                      }"
                    >${p}</button>`
              )
              .join('')}
            <button
              type="button"
              data-inv-page="${page + 1}"
              ${page >= totalPages ? 'disabled' : ''}
              class="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:border-orange-300 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Next
            </button>
          </div>
        </div>
      `;
    }
  }

  refreshIcons();
}

function renderInventoryCard(item) {
  const showPoolSplit = canSeePoolSplit();
  const showIds = canShowItemIds();
  const canStock = canManageStock();
  const expiry = getExpiryInfo(item);
  const stock = getStockStatus(item, showPoolSplit);
  const counts = getVisibleStockCounts(item, showPoolSplit);
  const eligibility = checkItemCartEligibility(item);
  const thumbUrl = getDisplayImageUrl(item.photo_url, 600);
  const originalUrl = sanitizeUrl(item.photo_url);
  const hasReservedStock = showPoolSplit && (item.reserved_total_qty > 0 || item.reserved_available_qty > 0);
  const pct = counts.total_qty > 0 ? Math.min(100, Math.round((counts.available_qty / counts.total_qty) * 100)) : 0;

  const barColor =
    stock === 'expired' || stock === 'out_of_stock' || stock === 'inactive'
      ? 'bg-red-500'
      : stock === 'low_stock'
        ? 'bg-[#F59E0B]'
        : 'bg-emerald-500';

  let expiryBadge = '';
  if (expiry.state === 'expired') {
    expiryBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-red-100 text-red-800 border border-red-200">${escapeHtml(expiry.label)}</span>`;
  } else if (expiry.state === 'expiring_7d') {
    expiryBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-orange-100 text-orange-900 border border-orange-300">${escapeHtml(expiry.label)}</span>`;
  } else if (expiry.state === 'expiring_30d') {
    expiryBadge = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">${escapeHtml(expiry.label)}</span>`;
  }

  return `
    <article class="inventory-card bg-white rounded-2xl border ${expiry.state === 'expired' ? 'border-red-200' : 'border-slate-200/90'} overflow-hidden flex flex-col justify-between shadow-sm">
      <div>
        <!-- Media Strip -->
        <div class="relative h-28 bg-gradient-to-br from-orange-50 via-amber-50/70 to-slate-100 border-b border-slate-100 flex items-center justify-center overflow-hidden">
          ${
            thumbUrl
              ? `
                <button type="button" data-lightbox-src="${escapeHtml(thumbUrl)}" data-lightbox-orig="${escapeHtml(originalUrl || thumbUrl)}" data-lightbox-caption="${escapeHtml(showIds ? `${item.item_id} — ${item.name}` : item.name)}" class="w-full h-full block group">
                  <img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" data-img-fallback="No preview" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
                </button>
              `
              : `
                <div class="w-11 h-11 rounded-2xl bg-white/90 border border-orange-200/80 shadow-sm flex items-center justify-center text-[#F97316]">
                  <i data-lucide="${getCategoryIcon(item.category)}" class="w-5 h-5"></i>
                </div>
              `
          }

          <!-- Top-Left ID (Staff Only) + BULK Badges -->
          <div class="absolute top-2 left-2 flex flex-wrap items-center gap-1">
            ${
              showIds
                ? `<span class="font-mono-code text-[10px] font-bold px-2 py-0.5 rounded-md bg-slate-900/85 text-white">${escapeHtml(item.item_id)}</span>`
                : ''
            }
            ${
              item.is_bulk
                ? `<span class="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-md bg-[#F59E0B] text-white shadow-sm">
                    <i data-lucide="layers" class="w-3 h-3"></i>BULK
                  </span>`
                : ''
            }
          </div>

          <!-- Top-Right Edit Stock (Admin & Supervisor) + Photo Proof -->
          <div class="absolute top-2 right-2 flex items-center gap-1">
            ${
              item.requires_photo_proof
                ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-white/95 text-[#EA580C] border border-orange-200" title="Handover photo required">
                    <i data-lucide="camera" class="w-3 h-3"></i>
                  </span>`
                : ''
            }
            ${
              canStock
                ? `<button type="button" data-open-stock-editor="${escapeHtml(item.item_id)}" class="inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-bold bg-white/95 hover:bg-orange-50 text-slate-700 hover:text-[#EA580C] border border-slate-200 shadow-sm transition" title="Edit Stock">
                    <i data-lucide="pencil" class="w-3 h-3"></i>
                    <span>Edit</span>
                  </button>`
                : ''
            }
          </div>
        </div>

        <!-- Card Body -->
        <div class="p-4 space-y-2.5">
          <div>
            <div class="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
              <span class="truncate">${escapeHtml(item.category)}</span>
              ${item.brand ? `<span class="text-slate-400 truncate">${escapeHtml(item.brand)}</span>` : ''}
            </div>
            <h3 class="text-sm font-extrabold text-slate-900 leading-snug mt-0.5 line-clamp-2">
              <button type="button" data-open-item-detail="${escapeHtml(item.item_id)}" class="text-left hover:text-[#EA580C] transition">
                ${escapeHtml(item.name)}
              </button>
            </h3>
          </div>

          <!-- Location & Status Badges -->
          <div class="flex flex-wrap items-center gap-1.5">
            ${
              item.location || item.detailed_loc
                ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono-code font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                    <i data-lucide="map-pin" class="w-3 h-3 text-[#F97316]"></i>
                    ${escapeHtml([item.location, item.detailed_loc].filter(Boolean).join(' · '))}
                  </span>`
                : ''
            }
            ${expiryBadge}
            ${
              item.item_status && !['Active', 'Good'].includes(item.item_status)
                ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">${escapeHtml(item.item_status)}</span>`
                : ''
            }
          </div>

          <!-- Stock Availability (Admin ONLY sees Public/Reserved split; non-Admins see Available:) -->
          ${
            item.is_bulk
              ? `
                <div class="p-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 flex items-center justify-between text-xs">
                  <span class="font-bold text-amber-900 flex items-center gap-1.5">
                    <i data-lucide="layers" class="w-3.5 h-3.5 text-[#D97706]"></i>
                    Available: <strong class="font-mono-code">BULK</strong>
                  </span>
                  <span class="text-[11px] font-semibold text-amber-800">Request any qty</span>
                </div>
              `
              : showPoolSplit
                ? `
                  <div class="space-y-1.5 pt-0.5">
                    <div class="flex flex-wrap items-center justify-between gap-1 text-xs">
                      <span class="font-semibold text-slate-600">
                        Public: <strong class="font-mono-code text-slate-900">${escapeHtml(item.public_available_qty)}</strong><span class="text-slate-400">/${escapeHtml(item.public_total_qty)}</span>
                      </span>
                      ${
                        hasReservedStock
                          ? `<span class="font-semibold text-sky-700 bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded text-[11px]">
                              Reserved: <strong class="font-mono-code">${escapeHtml(item.reserved_available_qty)}</strong>/${escapeHtml(item.reserved_total_qty)}
                            </span>`
                          : ''
                      }
                    </div>
                    <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div class="h-full rounded-full ${barColor}" style="width: ${pct}%"></div>
                    </div>
                  </div>
                `
                : `
                  <div class="space-y-1.5 pt-0.5">
                    <div class="flex items-center justify-between gap-2 text-xs">
                      <span class="font-semibold text-slate-600">
                        Available: <strong class="font-mono-code text-slate-900">${escapeHtml(counts.available_qty)}</strong>
                      </span>
                      <span class="text-[10px] font-bold px-1.5 py-0.5 rounded ${
                        stock === 'out_of_stock' || stock === 'expired' || stock === 'inactive'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : stock === 'low_stock'
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      }">
                        ${
                          stock === 'out_of_stock'
                            ? 'Out of Stock'
                            : stock === 'low_stock'
                              ? 'Low Stock'
                              : stock === 'expired'
                                ? 'Expired'
                                : stock === 'inactive'
                                  ? 'Inactive'
                                  : 'In Stock'
                        }
                      </span>
                    </div>
                    <div class="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div class="h-full rounded-full ${barColor}" style="width: ${pct}%"></div>
                    </div>
                  </div>
                `
          }
        </div>
      </div>

      <!-- Footer CTA -->
      <div class="px-4 pb-4 pt-1 space-y-1.5">
        ${
          eligibility.allowed
            ? `
              <button type="button" data-open-add-cart="${escapeHtml(item.item_id)}" class="btn-rai-primary w-full py-2 px-4 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5">
                <i data-lucide="shopping-cart" class="w-3.5 h-3.5"></i>
                <span>Add to Cart</span>
              </button>
            `
            : `
              <button type="button" disabled class="w-full py-2 px-4 rounded-xl text-xs font-bold bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed inline-flex items-center justify-center gap-1.5">
                <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                <span>Unavailable</span>
              </button>
              <p class="text-[11px] text-red-600 font-medium leading-tight">${escapeHtml(eligibility.reasons[0])}</p>
            `
        }
      </div>
    </article>
  `;
}

/* =========================================================================
 * VIEW 3: MY REQUESTS & LOANS (Strictly tx.is_mine === true, Sub-Tab Counters)
 * ========================================================================= */

function categorizeMyLoanSection(loan) {
  const s = loan.effective_status || loan.status;
  if (s === 'Active' || s === 'Overdue') return 'active_overdue';
  if (s === 'Pending Acknowledgement' || s === 'Pending Advisor' || s === 'Pending Approval') return 'pending';
  if (s === 'Waiting for Collection') return 'pickup';
  if (s === 'Returned by User' || s === 'Pending Inspection' || s === 'Pending Corrective Action') return 'returning';
  return 'history';
}

function renderMyLoansView(container) {
  const staff = canViewBorrowerProfiles();
  // Strictly scoped to current effective user's own rows (tx.is_mine === true)
  const myLoans = getMyLoans().sort((a, b) => String(b.tx_id).localeCompare(String(a.tx_id)));

  const activeOverdueRows = myLoans.filter((l) => categorizeMyLoanSection(l) === 'active_overdue');
  const pendingRows = myLoans.filter((l) => categorizeMyLoanSection(l) === 'pending');
  const pickupRows = myLoans.filter((l) => categorizeMyLoanSection(l) === 'pickup');
  const returningRows = myLoans.filter((l) => categorizeMyLoanSection(l) === 'returning');
  const historyRows = myLoans.filter((l) => categorizeMyLoanSection(l) === 'history');

  const myBrokenCases = !staff ? getEnrichedBrokenInventory() : [];
  const myOpenBroken = myBrokenCases.filter((b) => !b.is_resolved);

  const section = state.loansFilters.section || 'active_overdue';
  const sectionTabs = [
    { id: 'active_overdue', label: 'Active & Overdue', count: activeOverdueRows.length },
    { id: 'pending', label: 'Pending Requests', count: pendingRows.length },
    { id: 'pickup', label: 'Ready for Pickup', count: pickupRows.length },
    { id: 'returning', label: 'Returning / Inspection', count: returningRows.length },
    { id: 'history', label: 'History', count: historyRows.length },
    { id: 'all', label: 'All', count: myLoans.length },
  ];

  container.innerHTML = `
    <div class="space-y-5">
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-extrabold tracking-tight text-slate-900">My Requests &amp; Loans</h1>
          <p class="text-xs sm:text-sm text-slate-500">
            Track your checked-out loans, pending requests, ready-for-pickup items, and return history.
          </p>
        </div>
        <button type="button" data-action="open-cart" class="btn-rai-amber inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold self-start sm:self-center">
          <i data-lucide="shopping-cart" class="w-4 h-4"></i>
          <span>Open Request Cart</span>
        </button>
      </section>

      ${
        myBrokenCases.length > 0
          ? `
            <section class="bg-white rounded-2xl border-2 ${myOpenBroken.length > 0 ? 'border-orange-300' : 'border-emerald-200'} shadow-sm overflow-hidden">
              <div class="px-5 py-3.5 ${myOpenBroken.length > 0 ? 'bg-gradient-to-r from-orange-50 via-amber-50/70 to-white border-b border-orange-200' : 'bg-emerald-50/60 border-b border-emerald-200'} flex flex-wrap items-center justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <div class="w-8 h-8 rounded-xl ${myOpenBroken.length > 0 ? 'bg-[#F97316]' : 'bg-emerald-600'} text-white flex items-center justify-center shadow-sm">
                    <i data-lucide="alert-triangle" class="w-4 h-4"></i>
                  </div>
                  <div>
                    <h2 class="text-sm font-extrabold text-slate-900">Disputes</h2>
                    <p class="text-[11px] text-slate-600">
                      ${
                        myOpenBroken.length > 0
                          ? `You have ${myOpenBroken.length} open dispute${myOpenBroken.length > 1 ? 's' : ''} requiring response or resolution.`
                          : 'All of your disputes have been resolved.'
                      }
                    </p>
                  </div>
                </div>
                <div class="flex items-center gap-2">
                  <span class="font-mono-code text-xs font-extrabold px-2.5 py-1 rounded-full ${myOpenBroken.length > 0 ? 'bg-red-100 text-red-700 border border-red-200' : 'bg-emerald-100 text-emerald-800'}">
                    ${myOpenBroken.length} open · ${myBrokenCases.length} total
                  </span>
                  <button type="button" data-goto-broken="open" class="px-3 py-1.5 rounded-xl border border-orange-200 bg-white hover:bg-orange-50 text-xs font-bold text-[#EA580C]">
                    View All Cases
                  </button>
                </div>
              </div>
              ${
                myOpenBroken.length > 0
                  ? `<div class="divide-y divide-slate-100">
                      ${myOpenBroken
                        .map(
                          (b) => `
                          <div class="p-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div class="space-y-1 min-w-0">
                              <div class="flex flex-wrap items-center gap-1.5">
                                <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(b.broken_id)}</span>
                                <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">${escapeHtml(b.issue_type)} ×${escapeHtml(b.remaining_qty || b.qty)}</span>
                                <span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-violet-100 text-violet-900 border border-violet-200">${escapeHtml(b.status)}</span>
                              </div>
                              <p class="text-sm font-extrabold text-slate-900">${escapeHtml(b.displayName)} <span class="font-mono-code text-xs font-normal text-slate-500">(TX ${escapeHtml(b.tx_id || '—')})</span></p>
                              ${b.borrower_action ? `<p class="text-xs text-sky-800"><strong>Your Response:</strong> ${escapeHtml(b.borrower_action)}${b.borrower_note ? ` — "${escapeHtml(b.borrower_note)}"` : ''}</p>` : ''}
                            </div>
                            <button type="button" data-open-borrower-corrective="${escapeHtml(b.broken_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold self-start sm:self-center shrink-0">
                              <i data-lucide="message-square-plus" class="w-3.5 h-3.5"></i>
                              <span>${b.borrower_action || b.borrower_note ? 'Update Response' : 'Respond / Add Note'}</span>
                            </button>
                          </div>
                        `
                        )
                        .join('')}
                    </div>`
                  : ''
              }
            </section>
          `
          : ''
      }

      <section class="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        <!-- Section Sub-Tabs with Separate Counters -->
        <div class="p-4 border-b border-slate-100 space-y-3">
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            ${sectionTabs
              .map((t) => {
                const active = section === t.id;
                return `
                  <button
                    type="button"
                    data-loans-section="${t.id}"
                    class="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                      active
                        ? 'bg-[#F97316] text-white border-[#F97316] shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                    }"
                  >
                    <span>${escapeHtml(t.label)}</span>
                    <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${active ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'}">${t.count}</span>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="relative">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="search"
              id="loans-search-input"
              value="${escapeHtml(state.loansFilters.search)}"
              placeholder="Search TX ID, batch ID, item name, or notes…"
              class="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
            />
          </div>
        </div>

        <div id="my-loans-list-container"></div>
      </section>
    </div>
  `;

  renderMyLoansList();
}

function renderMyLoansList() {
  const listEl = document.getElementById('my-loans-list-container');
  if (!listEl) return;

  const q = state.loansFilters.search.trim().toLowerCase();
  const section = state.loansFilters.section || 'active_overdue';
  const activeFilter = state.loansFilters.activeFilter || 'all';

  const myAllLoans = getMyLoans().sort((a, b) => String(b.tx_id).localeCompare(String(a.tx_id)));

  const searchFiltered = myAllLoans.filter((l) => {
    if (!q) return true;
    const hay = `${l.tx_id} ${l.batch_id} ${l.item_id} ${l.displayName} ${l.user_notes} ${l.approval_notes} ${l.effective_status}`.toLowerCase();
    return hay.includes(q);
  });

  const sectionRows =
    section === 'all'
      ? searchFiltered
      : searchFiltered.filter((l) => categorizeMyLoanSection(l) === section);

  const activeOnlyCount = sectionRows.filter((l) => l.effective_status === 'Active').length;
  const overdueOnlyCount = sectionRows.filter((l) => l.effective_status === 'Overdue').length;

  const filtered =
    section === 'active_overdue' && activeFilter !== 'all'
      ? sectionRows.filter((l) => l.effective_status === activeFilter)
      : sectionRows;

  // Sort overdue first inside active_overdue
  if (section === 'active_overdue') {
    filtered.sort(
      (a, b) => (a.effective_status === 'Overdue' ? -1 : 1) - (b.effective_status === 'Overdue' ? -1 : 1)
    );
  }

  const subFilterBar =
    section === 'active_overdue' && (sectionRows.length > 0 || activeFilter !== 'all')
      ? `
        <div class="px-4 sm:px-5 py-2.5 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center gap-1.5">
          ${[
            { id: 'all', label: 'All Checked Out', count: sectionRows.length },
            { id: 'Active', label: 'Active (On Time)', count: activeOnlyCount },
            { id: 'Overdue', label: 'Overdue', count: overdueOnlyCount },
          ]
            .map(
              (f) => `
                <button
                  type="button"
                  data-loans-active-filter="${f.id}"
                  class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border transition ${
                    activeFilter === f.id
                      ? f.id === 'Overdue'
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                  }"
                >
                  <span>${f.label}</span>
                  <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${activeFilter === f.id ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'}">${f.count}</span>
                </button>
              `
            )
            .join('')}
        </div>
      `
      : '';

  const emptyMessages = {
    active_overdue:
      activeFilter === 'Active'
        ? 'No on-time active loans right now.'
        : activeFilter === 'Overdue'
          ? 'No overdue loans right now.'
          : 'No active or overdue loans right now.',
    pending: 'No pending equipment requests.',
    pickup: 'No items currently waiting for pickup.',
    returning: 'No items in return confirmation or inspection.',
    history: 'No past completed, rejected, or cancelled loans yet.',
    all: 'No requests or loans found. Browse the Catalog to add items to your cart.',
  };

  if (filtered.length === 0) {
    listEl.innerHTML = `
      ${subFilterBar}
      <div class="p-10 text-center text-xs text-slate-500">
        ${escapeHtml(emptyMessages[section] || emptyMessages.all)}
      </div>
    `;
    refreshIcons();
    return;
  }

  const showIds = canShowItemIds();
  listEl.innerHTML = `
    ${subFilterBar}
    <div class="divide-y divide-slate-100">
      ${filtered
        .map((loan) => {
          const editable = isLoanEditable(loan);
          const cancellable = isLoanCancellable(loan);
          const returnable = isLoanUserReturnable(loan);
          const qtyAdjusted = loan.approved_qty !== null && loan.approved_qty !== loan.requested_qty;

          return `
            <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-orange-50/20 transition">
              <div class="space-y-1.5 min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded-md bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
                  ${loan.batch_id ? `<span class="font-mono-code text-[10px] px-2 py-0.5 rounded bg-slate-100 text-slate-600">${escapeHtml(loan.batch_id)}</span>` : ''}
                  ${getStageStatusBadge(loan.effective_status)}
                  ${getPoolBadge(loan.pool_type)}
                  ${loan.advisor_email ? getAdvisorStatusBadge(loan.advisor_status) : ''}
                </div>

                <div class="flex flex-wrap items-baseline gap-x-2">
                  <h3 class="text-sm sm:text-base font-extrabold text-slate-900">${escapeHtml(loan.displayName)}</h3>
                  ${showIds ? `<span class="font-mono-code text-xs text-slate-500">${escapeHtml(loan.item_id)}</span>` : ''}
                  <span class="text-xs font-bold text-[#EA580C]">
                    × ${escapeHtml(loan.qty)}
                    ${qtyAdjusted ? `<span class="text-[11px] font-medium text-amber-700">(requested ${escapeHtml(loan.requested_qty)})</span>` : ''}
                  </span>
                </div>

                <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                  <span>Due: <strong class="font-mono-code text-slate-900">${escapeHtml(formatDateShort(loan.due_date))}</strong> (${escapeHtml(loan.dueLabel)})</span>
                  ${loan.assigned_units ? `<span>Units: <strong class="font-mono-code text-slate-800">${escapeHtml(loan.assigned_units)}</strong></span>` : ''}
                  ${loan.return_location ? `<span>Drop-off: <strong>${escapeHtml(loan.return_location)}</strong></span>` : ''}
                </div>

                ${loan.user_notes ? `<p class="text-xs text-slate-500">Note: "${escapeHtml(loan.user_notes)}"</p>` : ''}
                ${loan.approval_notes ? `<p class="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 inline-block">Reviewer: ${escapeHtml(loan.approval_notes)}</p>` : ''}
                ${renderLoanPhotoButtons(loan)}
              </div>

              <!-- User Actions -->
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                ${
                  editable
                    ? `<button type="button" data-open-edit-req="${escapeHtml(loan.tx_id)}" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-slate-200 bg-white hover:border-orange-300 text-xs font-bold text-slate-700">
                        <i data-lucide="pencil" class="w-3.5 h-3.5"></i>Edit
                      </button>`
                    : ''
                }
                ${
                  cancellable
                    ? `<button type="button" data-cancel-req="${escapeHtml(loan.tx_id)}" class="inline-flex items-center gap-1 px-3 py-2 rounded-xl border border-red-200 bg-red-50 hover:bg-red-100 text-xs font-bold text-red-700">
                        <i data-lucide="x-circle" class="w-3.5 h-3.5"></i>Cancel
                      </button>`
                    : ''
                }
                ${
                  returnable
                    ? `<button type="button" data-open-user-return="${escapeHtml(loan.tx_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold">
                        <i data-lucide="corner-down-left" class="w-3.5 h-3.5"></i>Return Item
                      </button>`
                    : ''
                }
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
  refreshIcons();
}

function renderLoanPhotoButtons(loan) {
  const buttons = [];
  const photos = [
    { url: loan.handover_photo_url, label: 'Handover Photo', cls: 'bg-orange-50 border-orange-200 text-[#EA580C]' },
    { url: loan.return_photo_url, label: 'Return Photo', cls: 'bg-teal-50 border-teal-200 text-teal-800' },
    { url: loan.damage_photo_url, label: 'Damage Photo', cls: 'bg-red-50 border-red-200 text-red-800' },
  ];

  photos.forEach((p) => {
    const safe = sanitizeUrl(p.url);
    if (!safe) return;
    buttons.push(`
      <button
        type="button"
        data-lightbox-src="${escapeHtml(getDisplayImageUrl(safe, 900))}"
        data-lightbox-orig="${escapeHtml(safe)}"
        data-lightbox-caption="${escapeHtml(`${loan.tx_id} — ${p.label}`)}"
        class="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] font-semibold ${p.cls}"
      >
        <i data-lucide="image" class="w-3 h-3"></i>${p.label}
      </button>
    `);
  });

  return buttons.length > 0 ? `<div class="flex flex-wrap gap-1.5 pt-1">${buttons.join('')}</div>` : '';
}

/* =========================================================================
 * VIEW 4: APPROVAL CONSOLE (Admin & Supervisor, Batch + Bulk + Selective)
 * ========================================================================= */

function renderBulkApprovalBar(selectedCount) {
  return `
    <div class="p-3.5 rounded-xl bg-gradient-to-r from-orange-50 via-amber-50/70 to-white border border-orange-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div class="flex items-center gap-2.5 flex-1">
        <span id="bulk-selected-count" class="font-mono-code text-xs font-extrabold px-2.5 py-1 rounded-lg bg-[#F97316] text-white shrink-0">
          ${selectedCount} selected
        </span>
        <input
          type="text"
          id="bulk-approval-notes"
          placeholder="Shared note for Bulk Approve / Bulk Reject (optional)…"
          class="flex-1 min-w-[180px] rounded-xl border border-orange-200 bg-white px-3 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>
      <div class="flex items-center gap-2 shrink-0">
        <button
          type="button"
          id="btn-bulk-approve"
          data-bulk-decision="approve"
          ${selectedCount === 0 ? 'disabled' : ''}
          class="btn-rai-primary px-3.5 py-2 rounded-xl text-xs font-bold disabled:opacity-40"
        >
          Bulk Approve Selected
        </button>
        <button
          type="button"
          id="btn-bulk-reject"
          data-bulk-decision="reject"
          ${selectedCount === 0 ? 'disabled' : ''}
          class="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold disabled:opacity-40 transition"
        >
          Bulk Reject Selected
        </button>
      </div>
    </div>
  `;
}

function formatApprovalSummaryText(readyCount, ackCount, batchCount) {
  const parts = [`${readyCount} ready to approve`];
  if (ackCount > 0) {
    parts.push(`${ackCount} awaiting acknowledgement`);
  }
  parts.push(`${batchCount} ${batchCount === 1 ? 'batch' : 'batches'}`);
  return parts.join(' · ');
}

function renderApprovalsView(container) {
  const pendingLoans = getEnrichedLoans().filter(
    (l) => l.effective_status === 'Pending Approval' || isPendingAcknowledgement(l)
  );

  const q = state.approvalsFilters.search.trim().toLowerCase();
  const advFilter = state.approvalsFilters.advisorFilter;

  const filtered = pendingLoans.filter((l) => {
    if (advFilter !== 'all') {
      const ack = l.advisor_status === 'Approved' ? 'Acknowledged' : l.advisor_status;
      if (ack !== advFilter) return false;
    }
    if (q) {
      const hay = `${l.tx_id} ${l.batch_id} ${l.item_id} ${l.displayName} ${l.borrowerDisplayName} ${l.borrower_email}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  // Group by batch_id
  const batches = new Map();
  filtered.forEach((loan) => {
    const bid = loan.batch_id || loan.tx_id;
    if (!batches.has(bid)) batches.set(bid, []);
    batches.get(bid).push(loan);
  });

  const readyCount = filtered.filter((l) => (l.effective_status || l.status) === 'Pending Approval').length;
  const ackCount = filtered.filter((l) => isPendingAcknowledgement(l)).length;
  const batchCount = batches.size;
  const summaryText = formatApprovalSummaryText(readyCount, ackCount, batchCount);
  const selectedCount = state.approvalsFilters.selectedTxIds.length;

  container.innerHTML = `
    <div class="space-y-5">
      <!-- Header -->
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm space-y-3.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span class="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300">
              Approval · Admin &amp; Supervisor Queue
            </span>
            <h1 class="text-xl font-extrabold tracking-tight text-slate-900 mt-1">Approval Console</h1>
            <p class="text-xs sm:text-sm text-slate-500">
              Requests grouped by batch. Approve or reject in bulk, or adjust approved qty, due date, and assigned units selectively. Approving deducts stock.
            </p>
          </div>
          <span class="font-mono-code text-xs font-extrabold px-3 py-1.5 rounded-xl bg-amber-50 text-amber-900 border border-amber-200 self-start">
            ${escapeHtml(summaryText)}
          </span>
        </div>

        <!-- Search & Acknowledgement Filter -->
        <div class="flex flex-col md:flex-row gap-2.5">
          <div class="relative flex-1">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="search"
              id="approvals-search-input"
              value="${escapeHtml(state.approvalsFilters.search)}"
              placeholder="Search batch ID, TX ID, item, or borrower…"
              class="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
            />
          </div>
          <select id="approvals-advisor-filter" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 focus:outline-none focus:ring-2 focus:ring-[#F97316]">
            <option value="all" ${advFilter === 'all' ? 'selected' : ''}>All Acknowledgement States</option>
            <option value="Acknowledged" ${advFilter === 'Acknowledged' ? 'selected' : ''}>Acknowledged</option>
            <option value="Notified" ${advFilter === 'Notified' ? 'selected' : ''}>Notified</option>
            <option value="Not Required" ${advFilter === 'Not Required' ? 'selected' : ''}>Not Required</option>
            <option value="Pending" ${advFilter === 'Pending' ? 'selected' : ''}>Pending Acknowledgement</option>
          </select>
        </div>

        <!-- Bulk Action Bar -->
        ${renderBulkApprovalBar(selectedCount)}
      </section>

      <!-- Grouped Batches -->
      ${
        batches.size === 0
          ? `<div class="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">No pending requests in the Approval queue.</div>`
          : `<div class="space-y-4">
              ${Array.from(batches.entries())
                .map(([batchId, rows]) => renderApprovalBatchCard(batchId, rows))
                .join('')}
            </div>`
      }
    </div>
  `;
}

function renderApprovalBatchCard(batchId, rows) {
  const first = rows[0];
  const admin = isAdmin();
  const selectableRows = rows.filter((r) => (r.effective_status || r.status) === 'Pending Approval');
  const batchHasSelectable = selectableRows.length > 0;
  const allChecked =
    batchHasSelectable &&
    selectableRows.every((r) => state.approvalsFilters.selectedTxIds.includes(r.tx_id));

  return `
    <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      <!-- Batch Header -->
      <div class="px-4 sm:px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-2.5">
          <label
            class="inline-flex items-center gap-2 ${batchHasSelectable ? 'cursor-pointer' : 'cursor-not-allowed'}"
            ${!batchHasSelectable ? 'title="Waiting for lecturer acknowledgement — cannot bulk-select"' : ''}
          >
            <input
              type="checkbox"
              data-select-batch="${escapeHtml(batchId)}"
              ${allChecked ? 'checked' : ''}
              ${!batchHasSelectable ? 'disabled' : ''}
              class="w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316] disabled:opacity-40 disabled:cursor-not-allowed"
            />
            <span class="font-mono-code text-xs font-extrabold text-slate-900">${escapeHtml(batchId)}</span>
          </label>
          <span class="text-xs">${renderBorrowerNameLink(first.borrowerDisplayName, first.borrower_email)}</span>
          <span class="text-[11px] font-mono-code text-slate-500">${escapeHtml(first.borrower_email)}</span>
          ${getAdvisorStatusBadge(first.advisor_status)}
          ${first.advisor_email ? `<span class="text-[11px] text-slate-500 font-mono-code">(${escapeHtml(first.advisor_email)})</span>` : ''}
        </div>
        <span class="text-[11px] font-bold text-slate-500">${rows.length} item${rows.length === 1 ? '' : 's'}</span>
      </div>

      <!-- Batch Items (Selective Inline Controls) -->
      <div class="divide-y divide-slate-100">
        ${rows
          .map((loan) => {
            const effStatus = loan.effective_status || loan.status;
            const isPendingAck = isPendingAcknowledgement(loan);
            const supervisorLocked = isPendingAck && !admin;
            const checked = !isPendingAck && state.approvalsFilters.selectedTxIds.includes(loan.tx_id);
            const item = loan.item;
            const availDisplay = item?.is_bulk
              ? 'BULK'
              : admin
                ? loan.pool_type === 'Reserved'
                  ? `${item?.reserved_available_qty ?? '?'} avail`
                  : `${item?.public_available_qty ?? '?'} avail`
                : `${item ? getVisibleStockCounts(item, false).available_qty : '?'}`;

            const inputDisabledAttr = supervisorLocked
              ? 'disabled title="Waiting for lecturer acknowledgement"'
              : '';
            const inputStateCls = supervisorLocked
              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
              : 'bg-white';

            return `
              <div class="p-4 sm:px-5 space-y-3 ${checked ? 'bg-orange-50/40' : isPendingAck ? 'bg-amber-50/20' : ''}" data-approval-row="${escapeHtml(loan.tx_id)}">
                <div class="flex flex-wrap items-start justify-between gap-2">
                  <div class="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      data-approval-check="${escapeHtml(loan.tx_id)}"
                      data-batch-id="${escapeHtml(batchId)}"
                      ${checked ? 'checked' : ''}
                      ${isPendingAck ? 'disabled title="Pending Acknowledgement items cannot be bulk-selected"' : ''}
                      class="mt-1 w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316] disabled:opacity-40 disabled:cursor-not-allowed"
                    />
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span class="font-mono-code text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
                        ${getStageStatusBadge(effStatus)}
                        ${getPoolBadge(loan.pool_type)}
                        ${item?.is_bulk ? `<span class="text-[10px] font-extrabold px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300">BULK</span>` : ''}
                        <span class="text-[11px] font-mono-code text-slate-500">${admin ? 'Stock:' : 'Available:'} <strong>${escapeHtml(availDisplay)}</strong></span>
                      </div>
                      <h3 class="text-sm font-extrabold text-slate-900 mt-1">${escapeHtml(loan.displayName)} <span class="font-mono-code text-xs font-normal text-slate-400">(${escapeHtml(loan.item_id)})</span></h3>
                      ${loan.user_notes ? `<p class="text-xs text-slate-500 italic mt-0.5">User note: "${escapeHtml(loan.user_notes)}"</p>` : ''}
                      ${
                        supervisorLocked
                          ? `<p class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 mt-1.5" title="Waiting for lecturer acknowledgement">
                              <i data-lucide="clock" class="w-3.5 h-3.5 text-amber-600 shrink-0"></i>
                              <span>Waiting for lecturer acknowledgement</span>
                            </p>`
                          : ''
                      }
                    </div>
                  </div>
                </div>

                <!-- Inline Selective Approval Inputs -->
                <div class="grid grid-cols-2 sm:grid-cols-12 gap-2 pl-6 items-end">
                  <div class="col-span-1 sm:col-span-2">
                    <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Approve Qty (Req ${escapeHtml(loan.requested_qty)})</label>
                    <input
                      type="number"
                      min="1"
                      max="${Math.max(1, loan.requested_qty)}"
                      value="${escapeHtml(loan.approved_qty ?? loan.requested_qty)}"
                      data-sel-field="approved_qty"
                      ${inputDisabledAttr}
                      class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316] ${inputStateCls}"
                    />
                  </div>
                  <div class="col-span-1 sm:col-span-3">
                    <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Approved Due Date</label>
                    <input
                      type="date"
                      value="${escapeHtml(loan.approved_due_date || loan.requested_due_date || loan.due_date)}"
                      data-sel-field="approved_due_date"
                      ${inputDisabledAttr}
                      class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316] ${inputStateCls}"
                    />
                  </div>
                  <div class="col-span-1 sm:col-span-2">
                    <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Assigned Units</label>
                    <input
                      type="text"
                      value="${escapeHtml(loan.assigned_units)}"
                      placeholder="Serial / Tag"
                      data-sel-field="assigned_units"
                      ${inputDisabledAttr}
                      class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316] ${inputStateCls}"
                    />
                  </div>
                  <div class="col-span-1 sm:col-span-2">
                    <label class="block text-[10px] font-bold uppercase text-slate-400 mb-0.5">Approval Notes</label>
                    <input
                      type="text"
                      value="${escapeHtml(loan.approval_notes)}"
                      placeholder="Optional note…"
                      data-sel-field="approval_notes"
                      ${inputDisabledAttr}
                      class="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-[#F97316] ${inputStateCls}"
                    />
                  </div>
                  <div class="col-span-2 sm:col-span-3 flex items-center gap-1.5">
                    ${
                      supervisorLocked
                        ? `
                          <button
                            type="button"
                            disabled
                            title="Waiting for lecturer acknowledgement"
                            class="flex-1 py-1.5 px-2.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-400 text-xs font-bold cursor-not-allowed"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled
                            title="Waiting for lecturer acknowledgement"
                            class="py-1.5 px-2.5 rounded-lg bg-slate-100 border border-slate-200 text-slate-400 text-xs font-bold cursor-not-allowed"
                          >
                            Reject
                          </button>
                        `
                        : isPendingAck
                          ? `
                            <button
                              type="button"
                              data-review-tx="${escapeHtml(loan.tx_id)}"
                              data-review-decision="approve"
                              data-override-advisor="1"
                              title="Lecturer has not acknowledged yet — Admin override"
                              class="flex-1 py-1.5 px-2.5 rounded-lg border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 text-amber-900 text-xs font-extrabold transition"
                            >
                              Override &amp; Approve
                            </button>
                            <button
                              type="button"
                              data-review-tx="${escapeHtml(loan.tx_id)}"
                              data-review-decision="reject"
                              data-override-advisor="1"
                              title="Reject before lecturer acknowledgement"
                              class="py-1.5 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold"
                            >
                              Reject
                            </button>
                          `
                          : `
                            <button
                              type="button"
                              data-review-tx="${escapeHtml(loan.tx_id)}"
                              data-review-decision="approve"
                              class="btn-rai-primary flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold"
                            >
                              Approve
                            </button>
                            <button
                              type="button"
                              data-review-tx="${escapeHtml(loan.tx_id)}"
                              data-review-decision="reject"
                              class="py-1.5 px-2.5 rounded-lg bg-red-50 hover:bg-red-100 border border-red-200 text-red-700 text-xs font-bold"
                            >
                              Reject
                            </button>
                          `
                    }
                  </div>
                </div>
              </div>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}

/* =========================================================================
 * VIEW 5: ADMIN OPERATIONS (Default: All Transactions with 8 Divided Sections + Specific Sub-Tabs)
 * ========================================================================= */

function getOpsFilteredLoans() {
  const q = state.operationsFilters.search.trim().toLowerCase();
  const all = getEnrichedLoans();
  if (!q) return all;
  return all.filter((l) => {
    const hay = `${l.tx_id} ${l.batch_id} ${l.item_id} ${l.displayName} ${l.borrowerDisplayName} ${l.borrower_email} ${l.assigned_units} ${l.return_location} ${l.user_notes}`.toLowerCase();
    return hay.includes(q);
  });
}

function renderOperationsView(container) {
  const admin = isAdmin();
  const allLoans = getEnrichedLoans();
  const approvalCount = allLoans.filter(
    (l) => l.effective_status === 'Pending Approval' || isPendingAcknowledgement(l)
  ).length;
  const handoverCount = allLoans.filter((l) => l.effective_status === 'Waiting for Collection').length;
  const returnsCount = allLoans.filter((l) => l.effective_status === 'Returned by User').length;
  const inspectionCount = allLoans.filter((l) => l.effective_status === 'Pending Inspection').length;
  const activeCount = allLoans.filter(
    (l) => l.effective_status === 'Active' || l.effective_status === 'Overdue'
  ).length;
  const completedCount = allLoans.filter((l) =>
    ['Cleared & Restocked', 'Cleared - Resolved', 'Rejected', 'Cancelled'].includes(l.effective_status)
  ).length;

  const sub = state.operationsFilters.subtab || 'all';

  const subtabs = [
    { id: 'all', label: 'All Transactions', count: allLoans.length },
    { id: 'approval', label: 'Approval', count: approvalCount },
    { id: 'handover', label: 'Handover', count: handoverCount },
    { id: 'returns', label: 'Returns', count: returnsCount },
    { id: 'inspection', label: 'Inspection', count: inspectionCount },
    { id: 'active', label: 'Active & Overdue', count: activeCount },
    { id: 'completed', label: 'Completed', count: completedCount },
  ];

  container.innerHTML = `
    <div class="space-y-5">
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <span class="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-orange-100 text-[#EA580C]">
              ${admin ? 'Admin Operations' : 'Supervisor Operations'}
            </span>
            <h1 class="text-xl font-extrabold tracking-tight text-slate-900 mt-1">Operations &amp; Transactions Console</h1>
            <p class="text-xs sm:text-sm text-slate-500">Review approvals, confirm handovers and user returns, reclaim overdue loans, and run physical inspections.</p>
          </div>
          ${
            admin
              ? `<button type="button" data-export="csv-borrow_logs" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-orange-300 text-xs font-bold text-slate-700 self-start">
                  <i data-lucide="download" class="w-4 h-4"></i>
                  <span>Export Borrow Logs (.csv)</span>
                </button>`
              : ''
          }
        </div>

        <!-- Search across all Operations sections -->
        <div class="relative">
          <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
          <input
            type="search"
            id="ops-search-input"
            value="${escapeHtml(state.operationsFilters.search)}"
            placeholder="Filter transactions by TX ID, batch ID, item, borrower, unit serial, or location…"
            class="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
          />
        </div>

        <!-- Operations Sub-Tabs (All Transactions first & default) -->
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
          ${subtabs
            .map((t) => {
              const active = sub === t.id;
              return `
                <button
                  type="button"
                  data-ops-subtab="${t.id}"
                  class="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[#F97316] text-white border-[#F97316] shadow-sm'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                  }"
                >
                  <span>${escapeHtml(t.label)}</span>
                  <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${active ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'}">${t.count}</span>
                </button>
              `;
            })
            .join('')}
        </div>
      </section>

      <section id="ops-subtab-content"></section>
    </div>
  `;

  renderOperationsSubtabContent();
}

function renderOperationsSubtabContent() {
  const body = document.getElementById('ops-subtab-content');
  if (!body) return;

  const loans = getOpsFilteredLoans();
  const sub = state.operationsFilters.subtab || 'all';

  const pendingApprovalRows = loans.filter((l) => l.effective_status === 'Pending Approval');
  const pendingAckRows = loans.filter((l) => isPendingAcknowledgement(l));
  const handoverRows = loans.filter((l) => l.effective_status === 'Waiting for Collection');
  const userReturnedRows = loans.filter((l) => l.effective_status === 'Returned by User');
  const inspectionRows = loans.filter((l) => l.effective_status === 'Pending Inspection');
  const activeOverdueRows = loans
    .filter((l) => l.effective_status === 'Active' || l.effective_status === 'Overdue')
    .sort((a, b) => (a.effective_status === 'Overdue' ? -1 : 1) - (b.effective_status === 'Overdue' ? -1 : 1));
  const correctiveRows = loans.filter((l) => l.effective_status === 'Pending Corrective Action');
  const completedRows = loans
    .filter((l) =>
      ['Cleared & Restocked', 'Cleared - Resolved', 'Rejected', 'Cancelled'].includes(l.effective_status)
    )
    .sort((a, b) => String(b.tx_id).localeCompare(String(a.tx_id)));

  if (sub === 'approval') {
    body.innerHTML = renderOpsApprovalSection([...pendingApprovalRows, ...pendingAckRows], {
      showEmpty: true,
      showSummary: true,
    });
  } else if (sub === 'handover') {
    body.innerHTML = renderHandoverQueue(handoverRows);
  } else if (sub === 'returns') {
    body.innerHTML = renderUserReturnedQueue(userReturnedRows);
  } else if (sub === 'inspection') {
    body.innerHTML = renderInspectionQueue(inspectionRows);
  } else if (sub === 'active') {
    body.innerHTML = renderActiveOverdueQueue(activeOverdueRows);
  } else if (sub === 'completed') {
    body.innerHTML = renderCompletedTransactionsList(completedRows);
  } else {
    // DEFAULT: All Transactions — 8 clearly divided sections ordered by urgency
    body.innerHTML = renderOpsAllTransactionsSections({
      pendingApprovalRows,
      pendingAckRows,
      handoverRows,
      userReturnedRows,
      inspectionRows,
      activeOverdueRows,
      correctiveRows,
      completedRows,
    });
  }
  refreshIcons();
}

function renderOpsSectionShell({ title, subtitle, count, badgeCls, borderCls, headerBg, contentHtml }) {
  return `
    <section class="bg-white rounded-2xl border ${borderCls} shadow-sm overflow-hidden">
      <div class="px-5 py-3.5 ${headerBg} border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-sm font-extrabold text-slate-900">${escapeHtml(title)}</h2>
          ${subtitle ? `<p class="text-[11px] text-slate-600 mt-0.5">${escapeHtml(subtitle)}</p>` : ''}
        </div>
        <span class="font-mono-code text-xs font-extrabold px-2.5 py-0.5 rounded-full border ${badgeCls}">
          ${count}
        </span>
      </div>
      ${contentHtml}
    </section>
  `;
}

function renderOpsApprovalSection(rows, { showEmpty = false, showSummary = false } = {}) {
  if (rows.length === 0) {
    return showEmpty
      ? `<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">No requests awaiting approval.</div>`
      : `<div class="p-6 text-center text-xs text-slate-400">No pending items in this section.</div>`;
  }

  const batches = new Map();
  rows.forEach((loan) => {
    const bid = loan.batch_id || loan.tx_id;
    if (!batches.has(bid)) batches.set(bid, []);
    batches.get(bid).push(loan);
  });

  const readyCount = rows.filter((l) => (l.effective_status || l.status) === 'Pending Approval').length;
  const ackCount = rows.filter((l) => isPendingAcknowledgement(l)).length;
  const summaryText = formatApprovalSummaryText(readyCount, ackCount, batches.size);

  return `
    <div class="p-4 space-y-4 bg-slate-50/50 ${showSummary ? 'rounded-2xl border border-slate-200 bg-white' : ''}">
      ${
        showSummary
          ? `
            <div class="flex flex-wrap items-center justify-between gap-2">
              <span class="text-xs font-extrabold text-slate-700">Approval Queue</span>
              <span class="font-mono-code text-xs font-extrabold px-3 py-1 rounded-xl bg-amber-50 text-amber-900 border border-amber-200">
                ${escapeHtml(summaryText)}
              </span>
            </div>
          `
          : ''
      }
      ${renderBulkApprovalBar(state.approvalsFilters.selectedTxIds.length)}
      <div class="space-y-3">
        ${Array.from(batches.entries())
          .map(([batchId, batchRows]) => renderApprovalBatchCard(batchId, batchRows))
          .join('')}
      </div>
    </div>
  `;
}

function renderOpsAllTransactionsSections({
  pendingApprovalRows,
  pendingAckRows,
  handoverRows,
  userReturnedRows,
  inspectionRows,
  activeOverdueRows,
  correctiveRows,
  completedRows,
}) {
  const expanded = Boolean(state.operationsFilters.completedExpanded);

  return `
    <div class="space-y-5">
      <!-- 1. Pending Approval (Selective & Bulk Controls) -->
      ${renderOpsSectionShell({
        title: '1. Pending Approval',
        subtitle: 'Ready for review — adjust approved quantity, due date, assigned units, or approve/reject in bulk',
        count: pendingApprovalRows.length,
        badgeCls: pendingApprovalRows.length > 0 ? 'bg-amber-100 text-amber-950 border-amber-300' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: pendingApprovalRows.length > 0 ? 'border-amber-300' : 'border-slate-200',
        headerBg: 'bg-amber-50/80',
        contentHtml: renderOpsApprovalSection(pendingApprovalRows),
      })}

      <!-- 2. Pending Acknowledgement -->
      ${renderOpsSectionShell({
        title: '2. Pending Acknowledgement',
        subtitle: isAdmin()
          ? 'Waiting for lecturer email acknowledgement (Admins may Override & Approve or Reject with confirmation)'
          : 'Waiting for lecturer email acknowledgement before approval',
        count: pendingAckRows.length,
        badgeCls: pendingAckRows.length > 0 ? 'bg-yellow-100 text-amber-900 border-yellow-300' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: 'border-slate-200',
        headerBg: 'bg-yellow-50/60',
        contentHtml:
          pendingAckRows.length === 0
            ? `<div class="p-6 text-center text-xs text-slate-400">No requests waiting on lecturer acknowledgement.</div>`
            : `<div class="p-4 space-y-3 bg-slate-50/40">
                ${Array.from(
                  pendingAckRows.reduce((map, l) => {
                    const bid = l.batch_id || l.tx_id;
                    if (!map.has(bid)) map.set(bid, []);
                    map.get(bid).push(l);
                    return map;
                  }, new Map()).entries()
                )
                  .map(([bid, r]) => renderApprovalBatchCard(bid, r))
                  .join('')}
              </div>`,
      })}

      <!-- 3. Waiting for Collection / Handover -->
      ${renderOpsSectionShell({
        title: '3. Waiting for Collection / Handover',
        subtitle: 'Approved and allocated — confirm physical pickup when borrower collects equipment',
        count: handoverRows.length,
        badgeCls: handoverRows.length > 0 ? 'bg-sky-100 text-sky-900 border-sky-200' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: handoverRows.length > 0 ? 'border-sky-200' : 'border-slate-200',
        headerBg: 'bg-sky-50/70',
        contentHtml: renderHandoverQueue(handoverRows, { embedded: true }),
      })}

      <!-- 4. Returned by User -->
      ${renderOpsSectionShell({
        title: '4. Returned by User',
        subtitle: 'Verify user-submitted return photos and drop-off locations to confirm receipt',
        count: userReturnedRows.length,
        badgeCls: userReturnedRows.length > 0 ? 'bg-teal-100 text-teal-900 border-teal-200' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: userReturnedRows.length > 0 ? 'border-teal-200' : 'border-slate-200',
        headerBg: 'bg-teal-50/70',
        contentHtml: renderUserReturnedQueue(userReturnedRows, { embedded: true }),
      })}

      <!-- 5. Pending Inspection -->
      ${renderOpsSectionShell({
        title: '5. Pending Inspection',
        subtitle: 'Split returned quantity into Good, Damaged, and Lost units',
        count: inspectionRows.length,
        badgeCls: inspectionRows.length > 0 ? 'bg-indigo-100 text-indigo-900 border-indigo-200' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: inspectionRows.length > 0 ? 'border-indigo-200' : 'border-slate-200',
        headerBg: 'bg-indigo-50/70',
        contentHtml: renderInspectionQueue(inspectionRows, { embedded: true }),
      })}

      <!-- 6. Active & Overdue Loans -->
      ${renderOpsSectionShell({
        title: '6. Active & Overdue Loans',
        subtitle: 'Equipment currently checked out — use Admin Takes to reclaim directly with photo + location',
        count: activeOverdueRows.length,
        badgeCls: activeOverdueRows.some((l) => l.effective_status === 'Overdue')
          ? 'bg-red-100 text-red-800 border-red-200'
          : 'bg-orange-100 text-[#EA580C] border-orange-200',
        borderCls: 'border-slate-200',
        headerBg: 'bg-orange-50/60',
        contentHtml: renderActiveOverdueQueue(activeOverdueRows, { embedded: true }),
      })}

      <!-- 7. Pending Corrective Action -->
      ${renderOpsSectionShell({
        title: '7. Pending Corrective Action',
        subtitle: 'Damaged or lost items linked to open Disputes',
        count: correctiveRows.length,
        badgeCls: correctiveRows.length > 0 ? 'bg-violet-100 text-violet-900 border-violet-200' : 'bg-slate-100 text-slate-500 border-slate-200',
        borderCls: correctiveRows.length > 0 ? 'border-violet-200' : 'border-slate-200',
        headerBg: 'bg-violet-50/60',
        contentHtml: renderPendingCorrectiveLoansList(correctiveRows),
      })}

      <!-- 8. Completed / Closed (Collapsed by default) -->
      <section class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <button
          type="button"
          data-toggle-ops-completed="1"
          class="w-full px-5 py-3.5 bg-slate-50 hover:bg-slate-100/80 transition flex items-center justify-between gap-2 text-left"
        >
          <div class="flex items-center gap-2.5">
            <i data-lucide="${expanded ? 'chevron-down' : 'chevron-right'}" class="w-4 h-4 text-slate-500"></i>
            <div>
              <h2 class="text-sm font-extrabold text-slate-800">8. Completed / Closed</h2>
              <p class="text-[11px] text-slate-500">Cleared &amp; Restocked, Cleared - Resolved, Rejected, and Cancelled transactions (click to ${expanded ? 'collapse' : 'expand'})</p>
            </div>
          </div>
          <span class="font-mono-code text-xs font-extrabold px-2.5 py-0.5 rounded-full bg-slate-200 text-slate-700">
            ${completedRows.length}
          </span>
        </button>
        ${expanded ? renderCompletedTransactionsList(completedRows, { embedded: true }) : ''}
      </section>
    </div>
  `;
}

function renderHandoverQueue(rows, { embedded = false } = {}) {
  if (rows.length === 0) {
    return embedded
      ? `<div class="p-6 text-center text-xs text-slate-400">No items currently waiting for physical collection.</div>`
      : `<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">No items currently waiting for physical collection.</div>`;
  }
  const inner = rows
    .map(
      (loan) => `
      <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-orange-50/20">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
            ${getStageStatusBadge(loan.effective_status)}
            ${getPoolBadge(loan.pool_type)}
            ${loan.item?.requires_photo_proof ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-orange-100 text-[#EA580C]">Photo Proof Required</span>` : ''}
          </div>
          <h3 class="text-sm sm:text-base font-extrabold text-slate-900">${escapeHtml(loan.displayName)} <span class="text-[#EA580C]">× ${escapeHtml(loan.qty)}</span></h3>
          <p class="text-xs text-slate-600">
            Borrower: ${renderBorrowerNameLink(loan.borrowerDisplayName, loan.borrower_email)} · Due <strong>${escapeHtml(formatDateShort(loan.due_date))}</strong>
            ${loan.assigned_units ? ` · Units: <span class="font-mono-code font-bold">${escapeHtml(loan.assigned_units)}</span>` : ''}
          </p>
        </div>
        <button type="button" data-open-handover="${escapeHtml(loan.tx_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold self-start lg:self-center shrink-0">
          <i data-lucide="package-check" class="w-4 h-4"></i>
          <span>Confirm Handover</span>
        </button>
      </div>
    `
    )
    .join('');

  return embedded
    ? `<div class="divide-y divide-slate-100">${inner}</div>`
    : `<div class="bg-white rounded-2xl border border-slate-200 shadow-sm divide-y divide-slate-100 overflow-hidden">${inner}</div>`;
}

function renderUserReturnedQueue(rows, { embedded = false } = {}) {
  if (rows.length === 0) {
    return embedded
      ? `<div class="p-6 text-center text-xs text-slate-400">No user-submitted returns waiting for receipt confirmation.</div>`
      : `<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">No user-submitted returns waiting for receipt confirmation.</div>`;
  }

  const inner = rows
    .map((loan) => {
      const thumb = getDisplayImageUrl(loan.return_photo_url, 400);
      return `
        <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-teal-50/20">
          <div class="flex items-start gap-3 min-w-0">
            ${
              thumb
                ? `<button type="button" data-lightbox-src="${escapeHtml(getDisplayImageUrl(loan.return_photo_url, 900))}" data-lightbox-orig="${escapeHtml(sanitizeUrl(loan.return_photo_url))}" data-lightbox-caption="${escapeHtml(`${loan.tx_id} — User Return Photo`)}" class="shrink-0">
                    <img src="${escapeHtml(thumb)}" alt="Return photo" class="w-16 h-16 rounded-xl object-cover border border-teal-200" />
                  </button>`
                : ''
            }
            <div class="space-y-1 min-w-0">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
                ${getStageStatusBadge(loan.effective_status)}
                ${getPoolBadge(loan.pool_type)}
              </div>
              <h3 class="text-sm font-extrabold text-slate-900">${escapeHtml(loan.displayName)} × ${escapeHtml(loan.qty)}</h3>
              <p class="text-xs text-slate-600">
                ${renderBorrowerNameLink(loan.borrowerDisplayName, loan.borrower_email)} · Location: <strong class="text-teal-800">${escapeHtml(loan.return_location || '—')}</strong>
              </p>
              ${loan.return_user_note ? `<p class="text-xs text-slate-500 italic">"${escapeHtml(loan.return_user_note)}"</p>` : ''}
            </div>
          </div>
          <button type="button" data-open-confirm-return="${escapeHtml(loan.tx_id)}" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold self-start lg:self-center shrink-0">
            Confirm Receipt
          </button>
        </div>
      `;
    })
    .join('');

  return embedded
    ? `<div class="divide-y divide-slate-100">${inner}</div>`
    : `<div class="bg-white rounded-2xl border-2 border-teal-200 shadow-sm divide-y divide-slate-100 overflow-hidden">${inner}</div>`;
}

function renderActiveOverdueQueue(rows, { embedded = false } = {}) {
  const activeFilter = embedded ? 'all' : state.operationsFilters.activeFilter || 'all';
  const activeOnlyCount = rows.filter((l) => l.effective_status === 'Active').length;
  const overdueOnlyCount = rows.filter((l) => l.effective_status === 'Overdue').length;
  const visibleRows =
    activeFilter === 'all' ? rows : rows.filter((l) => l.effective_status === activeFilter);

  const filterBar = embedded
    ? ''
    : `
      <div class="px-4 sm:px-5 py-3 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center gap-1.5">
        ${[
          { id: 'all', label: 'All Active & Overdue', count: rows.length },
          { id: 'Active', label: 'Active (On Time)', count: activeOnlyCount },
          { id: 'Overdue', label: 'Overdue Only', count: overdueOnlyCount },
        ]
          .map(
            (f) => `
              <button
                type="button"
                data-ops-active-filter="${f.id}"
                class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                  activeFilter === f.id
                    ? f.id === 'Overdue'
                      ? 'bg-red-600 text-white border-red-600'
                      : 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                }"
              >
                <span>${f.label}</span>
                <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${activeFilter === f.id ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'}">${f.count}</span>
              </button>
            `
          )
          .join('')}
      </div>
    `;

  if (visibleRows.length === 0) {
    const emptyText =
      activeFilter === 'Active'
        ? 'No on-time Active loans currently out.'
        : activeFilter === 'Overdue'
          ? 'No Overdue loans currently out.'
          : 'No Active or Overdue loans currently out.';
    return embedded
      ? `<div class="p-6 text-center text-xs text-slate-400">${emptyText}</div>`
      : `<div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">${filterBar}<div class="p-10 text-center text-xs text-slate-500">${emptyText}</div></div>`;
  }

  const inner = visibleRows
    .map(
      (loan) => `
      <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-orange-50/20">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
            ${getStageStatusBadge(loan.effective_status)}
            ${getPoolBadge(loan.pool_type)}
            <span class="text-xs font-bold ${loan.dueState === 'overdue' ? 'text-red-600' : 'text-slate-600'}">${escapeHtml(loan.dueLabel)}</span>
          </div>
          <h3 class="text-sm font-extrabold text-slate-900">${escapeHtml(loan.displayName)} × ${escapeHtml(loan.qty)}</h3>
          <p class="text-xs text-slate-600">
            Borrower: ${renderBorrowerNameLink(loan.borrowerDisplayName, loan.borrower_email)} · Due <strong>${escapeHtml(formatDateShort(loan.due_date))}</strong>
            ${loan.assigned_units ? ` · Units: <span class="font-mono-code">${escapeHtml(loan.assigned_units)}</span>` : ''}
          </p>
        </div>
        <button type="button" data-open-admin-takes="${escapeHtml(loan.tx_id)}" class="btn-rai-amber inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold self-start lg:self-center shrink-0">
          <i data-lucide="hand" class="w-3.5 h-3.5"></i>
          <span>Admin Takes (Reclaim)</span>
        </button>
      </div>
    `
    )
    .join('');

  return embedded
    ? `<div class="divide-y divide-slate-100">${inner}</div>`
    : `<div class="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">${filterBar}<div class="divide-y divide-slate-100">${inner}</div></div>`;
}

function renderInspectionQueue(rows, { embedded = false } = {}) {
  if (rows.length === 0) {
    return embedded
      ? `<div class="p-6 text-center text-xs text-slate-400">No returned loans awaiting physical inspection.</div>`
      : `<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">No returned loans awaiting physical inspection.</div>`;
  }

  const inner = rows
    .map(
      (loan) => `
      <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-indigo-50/20">
        <div class="space-y-1.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
            ${getStageStatusBadge(loan.effective_status)}
            ${getPoolBadge(loan.pool_type)}
            ${loan.return_method ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">${escapeHtml(loan.return_method)}</span>` : ''}
          </div>
          <h3 class="text-sm sm:text-base font-extrabold text-slate-900">${escapeHtml(loan.displayName)} · Approved Qty: <span class="font-mono-code text-indigo-700">${escapeHtml(loan.qty)}</span></h3>
          <p class="text-xs text-slate-600">
            Borrower: ${renderBorrowerNameLink(loan.borrowerDisplayName, loan.borrower_email)} · Location: <strong>${escapeHtml(loan.return_location || '—')}</strong>
          </p>
          ${renderLoanPhotoButtons(loan)}
        </div>
        <button type="button" data-open-inspect="${escapeHtml(loan.tx_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold self-start lg:self-center shrink-0">
          <i data-lucide="clipboard-check" class="w-4 h-4"></i>
          <span>Inspect Return</span>
        </button>
      </div>
    `
    )
    .join('');

  return embedded
    ? `<div class="divide-y divide-slate-100">${inner}</div>`
    : `<div class="bg-white rounded-2xl border border-indigo-200 shadow-sm divide-y divide-slate-100 overflow-hidden">${inner}</div>`;
}

function renderPendingCorrectiveLoansList(rows) {
  if (rows.length === 0) {
    return `<div class="p-6 text-center text-xs text-slate-400">No loans currently pending corrective action.</div>`;
  }
  const openBroken = getEnrichedBrokenInventory().filter((b) => !b.is_resolved);

  return `
    <div class="divide-y divide-slate-100">
      ${rows
        .map((loan) => {
          const linkedBroken = openBroken.find(
            (b) => b.tx_id && b.tx_id.toLowerCase() === loan.tx_id.toLowerCase()
          );
          return `
            <div class="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-violet-50/20">
              <div class="space-y-1">
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(loan.tx_id)}</span>
                  ${getStageStatusBadge(loan.effective_status)}
                  ${linkedBroken ? `<span class="font-mono-code text-[10px] font-bold px-2 py-0.5 rounded bg-violet-100 text-violet-900 border border-violet-200">${escapeHtml(linkedBroken.broken_id)} · ${escapeHtml(linkedBroken.issue_type)}</span>` : ''}
                </div>
                <h3 class="text-sm font-extrabold text-slate-900">${escapeHtml(loan.displayName)} × ${escapeHtml(loan.qty)}</h3>
                <p class="text-xs text-slate-600">Borrower: ${renderBorrowerNameLink(loan.borrowerDisplayName, loan.borrower_email)}${loan.inspection_notes ? ` · ${escapeHtml(loan.inspection_notes)}` : ''}</p>
                ${linkedBroken?.borrower_action ? `<p class="text-xs text-sky-800"><strong>Borrower Reply:</strong> ${escapeHtml(linkedBroken.borrower_action)}${linkedBroken.borrower_note ? ` — "${escapeHtml(linkedBroken.borrower_note)}"` : ''}</p>` : ''}
              </div>
              <div class="flex flex-wrap items-center gap-2 shrink-0">
                ${
                  linkedBroken && canResolveDisputes()
                    ? `<button type="button" data-open-resolve-corrective="${escapeHtml(linkedBroken.broken_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold">
                        <i data-lucide="gavel" class="w-3.5 h-3.5"></i>
                        <span>Resolve</span>
                      </button>`
                    : linkedBroken && isSupervisor()
                      ? `<span class="px-2.5 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-[11px] font-bold text-slate-600">Admin resolution required</span>`
                      : ''
                }
                <button type="button" data-goto-broken="open" class="px-3 py-2 rounded-xl border border-violet-200 bg-violet-50 hover:bg-violet-100 text-xs font-bold text-violet-900">
                  Open Disputes
                </button>
              </div>
            </div>
          `;
        })
        .join('')}
    </div>
  `;
}

function renderCompletedTransactionsList(rows, { embedded = false } = {}) {
  if (rows.length === 0) {
    return embedded
      ? `<div class="p-6 text-center text-xs text-slate-400 border-t border-slate-100">No completed or closed transactions.</div>`
      : `<div class="bg-white rounded-2xl border border-slate-200 p-10 text-center text-xs text-slate-500">No completed or closed transactions.</div>`;
  }

  const inner = rows
    .slice(0, 120)
    .map(
      (l) => `
      <div class="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs hover:bg-slate-50/70">
        <div class="space-y-1 min-w-0">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-mono-code font-extrabold text-slate-900">${escapeHtml(l.tx_id)}</span>
            ${getStageStatusBadge(l.effective_status)}
            ${getPoolBadge(l.pool_type)}
          </div>
          <p class="font-bold text-slate-900">${escapeHtml(l.displayName)} × ${escapeHtml(l.qty)} — <span class="font-normal text-slate-600">${renderBorrowerNameLink(l.borrowerDisplayName, l.borrower_email, { strong: false })}</span></p>
          <p class="text-[11px] text-slate-500">Due: ${escapeHtml(formatDateShort(l.due_date))} · Logged: ${escapeHtml(formatDateTime(l.created_at))}</p>
        </div>
        ${renderLoanPhotoButtons(l)}
      </div>
    `
    )
    .join('');

  return embedded
    ? `<div class="divide-y divide-slate-100 border-t border-slate-200">${inner}</div>`
    : `<div class="bg-white rounded-2xl border border-slate-200 shadow-sm divide-y divide-slate-100 overflow-hidden">${inner}</div>`;
}

/* =========================================================================
 * VIEW 6: DISPUTES (Needs Resolution / Resolved)
 *  - Admin: All Disputes + Resolve action (`public_config.can_resolve_disputes`)
 *  - Supervisor: View all Disputes (created during inspection) + read-only "Admin resolution required"
 *  - Student & Lecturer: Own Disputes + Respond / Add Note
 * ========================================================================= */

function renderBrokenView(container) {
  const admin = isAdmin();
  const supervisor = isSupervisor();
  const canResolve = canResolveDisputes();
  const me = getEffectiveUser();

  const allScopedRows = getEnrichedBrokenInventory();
  const needsResolutionCount = allScopedRows.filter((b) => !b.is_resolved).length;
  const resolvedCount = allScopedRows.filter((b) => b.is_resolved).length;

  const { search, status, issueType } = state.brokenFilters;
  const q = search.trim().toLowerCase();

  const filtered = allScopedRows
    .filter((b) => {
      if (status === 'open' && b.is_resolved) return false;
      if (status === 'resolved' && !b.is_resolved) return false;
      if (issueType !== 'all' && b.issue_type !== issueType) return false;
      if (q) {
        const hay = `${b.broken_id} ${b.tx_id} ${b.item_id} ${b.displayName} ${b.borrowerDisplayName} ${b.inspection_notes} ${b.borrower_action} ${b.borrower_note} ${b.resolution_notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => (a.is_resolved !== b.is_resolved ? (a.is_resolved ? 1 : -1) : String(b.broken_id).localeCompare(String(a.broken_id))));

  container.innerHTML = `
    <div class="space-y-5">
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm space-y-3.5">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-violet-100 text-violet-900">
                Disputes
              </span>
              ${supervisor && !canResolve ? `<span class="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200">Admin resolution required</span>` : ''}
            </div>
            <h1 class="text-xl font-extrabold tracking-tight text-slate-900 mt-1">Disputes</h1>
            <p class="text-xs sm:text-sm text-slate-500">
              ${
                canResolve
                  ? 'Review borrower responses and resolve damaged or lost equipment disputes using Restock or Write-Off outcomes.'
                  : supervisor
                    ? 'Review all lab disputes and borrower responses. Final resolution is restricted to Admins.'
                    : 'View your open and resolved disputes. Respond or add a clarifying note on open cases for lab Admin review.'
              }
            </p>
          </div>
          ${
            admin
              ? `<button type="button" data-export="csv-broken" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:border-orange-300 text-xs font-bold text-slate-700 self-start">
                  <i data-lucide="download" class="w-4 h-4"></i>
                  <span>Export CSV</span>
                </button>`
              : ''
          }
        </div>

        <div class="flex flex-col md:flex-row gap-2.5">
          <div class="relative flex-1">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input type="search" id="broken-search-input" value="${escapeHtml(search)}" placeholder="Search Dispute ID, TX ID, item, borrower, or notes…" class="w-full pl-10 pr-4 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]" />
          </div>
          <div class="flex flex-wrap items-center gap-1.5">
            ${[
              { id: 'open', label: 'Needs Resolution', count: needsResolutionCount },
              { id: 'resolved', label: 'Resolved', count: resolvedCount },
              { id: 'all', label: 'All', count: allScopedRows.length },
            ]
              .map(
                (t) => `
                <button type="button" data-broken-status="${t.id}" class="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                  status === t.id ? 'bg-[#F97316] text-white border-[#F97316]' : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                }">
                  <span>${t.label}</span>
                  <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${status === t.id ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-600'}">${t.count}</span>
                </button>
              `
              )
              .join('')}
            <select id="broken-issue-filter" class="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
              <option value="all" ${issueType === 'all' ? 'selected' : ''}>Damaged &amp; Lost</option>
              <option value="Damaged" ${issueType === 'Damaged' ? 'selected' : ''}>Damaged Only</option>
              <option value="Lost" ${issueType === 'Lost' ? 'selected' : ''}>Lost Only</option>
            </select>
          </div>
        </div>
      </section>

      ${
        filtered.length === 0
          ? `<div class="bg-white rounded-2xl border border-slate-200 p-12 text-center text-xs text-slate-500">
              ${status === 'open' ? 'No disputes currently needing resolution.' : status === 'resolved' ? 'No resolved disputes found.' : 'No disputes match your filter.'}
            </div>`
          : `<div class="space-y-3">
              ${filtered.map((b) => renderBrokenCard(b, { canResolve, supervisor, myEmail: me?.email?.toLowerCase() || '' })).join('')}
            </div>`
      }
    </div>
  `;
}

function renderBrokenCard(b, { canResolve, supervisor, myEmail }) {
  const isLost = String(b.issue_type || '').toLowerCase() === 'lost';
  const isResolved = Boolean(b.is_resolved);
  const showIds = canShowItemIds();
  const photoSafe = sanitizeUrl(b.damage_photo_url || b.evidence_url);
  const thumb = getDisplayImageUrl(photoSafe, 500);
  const borrowerPhotoSafe = sanitizeUrl(b.borrower_evidence_url || '');
  const borrowerEmail = b.borrower_email || b.loan?.borrower_email || '';
  const isOwnCase =
    b.is_mine === true ||
    (Boolean(myEmail) && (!borrowerEmail || borrowerEmail.toLowerCase() === myEmail));
  const canBorrowerRespond = !isResolved && !canResolve && !supervisor && isOwnCase;
  const hasBorrowerResponse = Boolean(b.borrower_action || b.borrower_note);

  return `
    <article class="bg-white rounded-2xl border ${isResolved ? 'border-slate-200' : 'border-orange-200'} p-4 sm:p-5 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div class="flex items-start gap-3.5 min-w-0 flex-1">
        ${
          thumb
            ? `<button type="button" data-lightbox-src="${escapeHtml(getDisplayImageUrl(photoSafe, 900))}" data-lightbox-orig="${escapeHtml(photoSafe)}" data-lightbox-caption="${escapeHtml(`${b.broken_id} — Evidence`)}" class="shrink-0">
                <img src="${escapeHtml(thumb)}" alt="Evidence photo" class="w-16 h-16 rounded-xl object-cover border border-slate-200" />
              </button>`
            : `<div class="w-12 h-12 rounded-xl flex items-center justify-center shrink-0 ${isLost ? 'bg-red-50 text-red-600 border border-red-200' : 'bg-amber-50 text-[#D97706] border border-amber-200'}">
                <i data-lucide="${isLost ? 'help-circle' : 'shield-alert'}" class="w-5 h-5"></i>
              </div>`
        }

        <div class="space-y-2 min-w-0 flex-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded bg-slate-900 text-white">${escapeHtml(b.broken_id)}</span>
            <span class="text-[11px] font-extrabold px-2 py-0.5 rounded-full border ${
              isLost ? 'bg-red-100 text-red-800 border-red-200' : 'bg-amber-100 text-amber-900 border-amber-300'
            }">${escapeHtml(b.issue_type)}</span>
            <span class="text-[11px] font-bold px-2 py-0.5 rounded-full border ${
              isResolved ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-violet-100 text-violet-900 border-violet-200'
            }">${escapeHtml(isResolved ? b.status || 'Resolved' : b.status || 'Needs Resolution')}</span>
            ${getPoolBadge(b.pool_type)}
          </div>

          <h3 class="text-sm sm:text-base font-extrabold text-slate-900">
            ${escapeHtml(b.displayName)}
            ${showIds ? `<span class="font-mono-code text-xs font-normal text-slate-500">(${escapeHtml(b.item_id)})</span>` : ''}
            <span class="text-xs font-extrabold text-[#EA580C] ml-1">Qty: ${escapeHtml(isResolved ? b.qty : b.remaining_qty)}</span>
          </h3>

          <p class="text-xs text-slate-600">
            TX <span class="font-mono-code font-semibold">${escapeHtml(b.tx_id || '—')}</span> · Borrower: ${renderBorrowerNameLink(b.borrowerDisplayName, borrowerEmail)} · Reported ${escapeHtml(formatDateTime(b.reported_at))}
          </p>

          ${b.inspection_notes ? `<p class="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-1.5"><strong>Lab Inspection:</strong> ${escapeHtml(b.inspection_notes)}</p>` : ''}

          <!-- Borrower Response Callout (Visible to Admin, Supervisor, and Borrower) -->
          ${
            hasBorrowerResponse
              ? `
                <div class="text-xs bg-sky-50/80 border border-sky-200 rounded-xl px-3.5 py-2.5 text-sky-950 space-y-1">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-extrabold text-sky-900 inline-flex items-center gap-1.5">
                      <i data-lucide="message-square-quote" class="w-3.5 h-3.5"></i>
                      Borrower Response
                    </span>
                    ${b.borrower_updated_at ? `<span class="text-[10px] font-mono-code text-sky-700">Updated ${escapeHtml(formatDateTime(b.borrower_updated_at))}</span>` : ''}
                  </div>
                  ${b.borrower_action ? `<p><strong>Proposed Action:</strong> <span class="px-1.5 py-0.5 rounded bg-white border border-sky-200 font-bold text-sky-900">${escapeHtml(b.borrower_action)}</span></p>` : ''}
                  ${b.borrower_note ? `<p class="text-sky-900 leading-relaxed">"${escapeHtml(b.borrower_note)}"</p>` : ''}
                  ${
                    borrowerPhotoSafe
                      ? `<button type="button" data-lightbox-src="${escapeHtml(getDisplayImageUrl(borrowerPhotoSafe, 900))}" data-lightbox-orig="${escapeHtml(borrowerPhotoSafe)}" data-lightbox-caption="${escapeHtml(`${b.broken_id} — Borrower Supporting Evidence`)}" class="inline-flex items-center gap-1 mt-1 px-2 py-0.5 rounded-lg bg-white border border-sky-200 text-[11px] font-semibold text-sky-800 hover:bg-sky-100">
                          <i data-lucide="image" class="w-3 h-3"></i>View Borrower Photo
                        </button>`
                      : ''
                  }
                </div>
              `
              : ''
          }

          ${
            isResolved
              ? `<div class="text-xs bg-emerald-50/70 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-emerald-950 space-y-0.5">
                  <p>
                    <strong>Resolution:</strong> ${escapeHtml(b.resolution_action || b.status || 'Resolved')}
                    ${b.compensation_type ? ` · <strong>Compensation:</strong> ${escapeHtml(b.compensation_type)}` : ''}
                    ${b.compensation_amount ? ` (${escapeHtml(b.compensation_amount)} THB)` : ''}
                    ${b.repair_vendor ? ` · Vendor: ${escapeHtml(b.repair_vendor)}` : ''}
                  </p>
                  ${b.resolved_date || b.resolved_at ? `<p class="text-[11px] text-emerald-700">Resolved ${escapeHtml(formatDateTime(b.resolved_date || b.resolved_at))}</p>` : ''}
                  ${b.resolution_notes ? `<p class="text-emerald-800">${escapeHtml(b.resolution_notes)}</p>` : ''}
                </div>`
              : ''
          }
        </div>
      </div>

      <!-- Actions (Resolved rows show read-only badge; Resolve is Admin-only via can_resolve_disputes) -->
      <div class="flex flex-wrap items-center gap-2 self-start lg:self-center shrink-0">
        ${
          isResolved
            ? `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                <i data-lucide="check-circle-2" class="w-3.5 h-3.5"></i>
                <span>Resolved</span>
              </span>`
            : canResolve
              ? `<button type="button" data-open-resolve-corrective="${escapeHtml(b.broken_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold">
                  <i data-lucide="gavel" class="w-4 h-4"></i>
                  <span>Resolve</span>
                </button>`
              : supervisor
                ? `<span class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 border border-slate-200 text-xs font-bold text-slate-600">
                    <i data-lucide="lock" class="w-3.5 h-3.5"></i>
                    <span>Admin resolution required</span>
                  </span>`
                : canBorrowerRespond
                  ? `<button type="button" data-open-borrower-corrective="${escapeHtml(b.broken_id)}" class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold">
                      <i data-lucide="message-square-plus" class="w-4 h-4"></i>
                      <span>${hasBorrowerResponse ? 'Update Response' : 'Respond / Add Note'}</span>
                    </button>`
                  : ''
        }
      </div>
    </article>
  `;
}

/* =========================================================================
 * RAI AI ASSISTANT DRAWER
 * ========================================================================= */

function openAiDrawer() {
  state.ai.isOpen = true;
  document.getElementById('ai-drawer-backdrop')?.classList.remove('hidden');
  const drawer = document.getElementById('ai-drawer');
  if (drawer) {
    drawer.classList.remove('is-closed');
    drawer.classList.add('is-open');
  }
  renderAiDrawerStatus();
  renderAiMessages();
  setTimeout(() => document.getElementById('ai-chat-input')?.focus(), 200);
}

function closeAiDrawer() {
  state.ai.isOpen = false;
  document.getElementById('ai-drawer-backdrop')?.classList.add('hidden');
  const drawer = document.getElementById('ai-drawer');
  if (drawer) {
    drawer.classList.remove('is-open');
    drawer.classList.add('is-closed');
  }
}

function renderAiDrawerStatus() {
  const isOffline = !state.public_config.llm_enabled || state.ai.offlineDetected;

  const pill = document.getElementById('ai-status-pill');
  const banner = document.getElementById('ai-offline-banner');

  if (pill) {
    pill.innerHTML = isOffline
      ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800"><span class="w-2 h-2 rounded-full bg-[#F59E0B]"></span>Offline · AI Not Connected</span>`
      : `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700"><span class="w-2 h-2 rounded-full bg-emerald-500 animate-soft-pulse"></span>Online</span>`;
  }
  if (banner) banner.classList.toggle('hidden', !isOffline);
}

function renderAiMessages() {
  const list = document.getElementById('ai-messages');
  if (!list) return;

  const welcome = `
    <div class="flex items-start gap-2.5">
      <div class="w-7 h-7 rounded-lg bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white flex items-center justify-center shrink-0 mt-0.5">
        <i data-lucide="bot" class="w-4 h-4"></i>
      </div>
      <div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs sm:text-sm text-slate-700 shadow-sm max-w-[85%]">
        <p class="font-bold text-slate-900 mb-1">Hello! I'm the RAI Lab AI Assistant.</p>
        <p class="leading-relaxed">Ask me about available sensors, room/shelf bins, expiry dates, overdue loans, or broken equipment.</p>
      </div>
    </div>
  `;

  const thread = state.ai.messages
    .map((m) =>
      m.role === 'user'
        ? `<div class="flex justify-end"><div class="bg-[#F97316] text-white rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-xs sm:text-sm shadow-sm max-w-[85%]">${formatSafeMultiline(m.text)}</div></div>`
        : `<div class="flex items-start gap-2.5">
            <div class="w-7 h-7 rounded-lg ${m.offline ? 'bg-amber-100 text-amber-800' : 'bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white'} flex items-center justify-center shrink-0 mt-0.5">
              <i data-lucide="${m.offline ? 'wifi-off' : 'bot'}" class="w-4 h-4"></i>
            </div>
            <div class="bg-white border ${m.offline ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200'} rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 shadow-sm max-w-[85%]">
              ${m.offline ? `<div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-700 mb-1">Local LLM Offline</div>` : ''}
              <div>${formatSafeMultiline(m.text)}</div>
            </div>
          </div>`
    )
    .join('');

  const typing = state.ai.isSending
    ? `<div class="flex items-start gap-2.5"><div class="w-7 h-7 rounded-lg bg-orange-100 text-[#EA580C] flex items-center justify-center shrink-0"><i data-lucide="bot" class="w-4 h-4"></i></div><div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1.5"><span class="typing-dot w-2 h-2 rounded-full bg-[#F97316]"></span><span class="typing-dot w-2 h-2 rounded-full bg-[#F59E0B]"></span><span class="typing-dot w-2 h-2 rounded-full bg-[#F97316]"></span></div></div>`
    : '';

  list.innerHTML = welcome + thread + typing;
  list.scrollTop = list.scrollHeight;
  refreshIcons();
}

async function handleAiSubmit(questionText) {
  const q = String(questionText || '').trim();
  if (!q || state.ai.isSending) return;

  state.ai.messages.push({ role: 'user', text: q });
  state.ai.isSending = true;
  renderAiMessages();

  const sendBtn = document.getElementById('btn-ai-send');
  if (sendBtn) sendBtn.disabled = true;

  try {
    const res = await askLlm(q);
    state.ai.offlineDetected = Boolean(res.offline);
    renderAiDrawerStatus();
    state.ai.messages.push({
      role: 'assistant',
      text: res.answer || 'No response returned by the local LLM gateway.',
      offline: Boolean(res.offline),
    });
  } catch (err) {
    if (err?.authError) return;
    state.ai.offlineDetected = true;
    renderAiDrawerStatus();
    const msg = err?.message || 'Unable to reach RAI AI gateway.';
    state.ai.messages.push({ role: 'assistant', text: `Request failed: ${msg}`, offline: true });
    showToast(msg, 'error');
  } finally {
    state.ai.isSending = false;
    if (sendBtn) sendBtn.disabled = false;
    renderAiMessages();
  }
}

/* =========================================================================
 * Lightbox & QR Handler
 * ========================================================================= */

function openLightbox(displaySrc, originalHref, caption) {
  const modal = document.getElementById('modal-lightbox');
  const img = document.getElementById('lightbox-img');
  const cap = document.getElementById('lightbox-caption');
  const link = document.getElementById('lightbox-original-link');
  if (!modal || !img) return;

  const safeDisplay = sanitizeUrl(displaySrc);
  const safeOrig = sanitizeUrl(originalHref || displaySrc);
  if (!safeDisplay) return;

  img.src = safeDisplay;
  if (cap) cap.textContent = caption || 'Evidence Photo';
  if (link) {
    if (safeOrig && !safeOrig.startsWith('data:')) {
      link.href = safeOrig;
      link.classList.remove('hidden');
    } else {
      link.classList.add('hidden');
    }
  }
  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  refreshIcons();
}

function handleQrDecodedItem(rawCode) {
  const itemId = parseQrItemId(rawCode);
  if (!itemId) return;
  openItemDetailModal(itemId);
}

/* =========================================================================
 * Approval Console Helpers (Selective & Bulk Review)
 * ========================================================================= */

function readSelectiveRowValues(txId) {
  const rowEl = document.querySelector(`[data-approval-row="${CSS.escape(txId)}"]`);
  if (!rowEl) return {};
  return {
    approved_qty: parseNumber(rowEl.querySelector('[data-sel-field="approved_qty"]')?.value, 1),
    approved_due_date: rowEl.querySelector('[data-sel-field="approved_due_date"]')?.value || '',
    assigned_units: rowEl.querySelector('[data-sel-field="assigned_units"]')?.value?.trim() || '',
    approval_notes: rowEl.querySelector('[data-sel-field="approval_notes"]')?.value?.trim() || '',
  };
}

function updateBulkSelectionUI() {
  const count = state.approvalsFilters.selectedTxIds.length;
  const badge = document.getElementById('bulk-selected-count');
  const btnApp = document.getElementById('btn-bulk-approve');
  const btnRej = document.getElementById('btn-bulk-reject');
  if (badge) badge.textContent = `${count} selected`;
  if (btnApp) btnApp.disabled = count === 0;
  if (btnRej) btnRej.disabled = count === 0;
}

/* =========================================================================
 * Global Event Delegation & Bindings
 * ========================================================================= */

function bindGlobalEvents() {
  // Image & Google Avatar fallbacks
  document.addEventListener(
    'error',
    (e) => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement)) return;

      if (img.dataset.avatarFallback) {
        const circle = document.createElement('div');
        circle.className =
          'w-7 h-7 rounded-full flex items-center justify-center text-[11px] font-extrabold shrink-0 bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white';
        circle.textContent = img.dataset.avatarFallback;
        img.replaceWith(circle);
        return;
      }

      if (!img.dataset.imgFallback) return;
      const parent = img.parentElement;
      if (!parent) return;
      const fallback = document.createElement('div');
      fallback.className =
        'w-full h-full flex items-center justify-center p-3 text-center text-xs font-medium text-slate-400 bg-slate-50';
      fallback.textContent = img.dataset.imgFallback;
      parent.replaceChildren(fallback);
    },
    true
  );

  // Header Static Triggers
  document.getElementById('btn-brand-home')?.addEventListener('click', () => setActiveTab('dashboard'));
  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    if (!state.authConfig.loaded) bootstrapApp();
    else loadDashboard({ refresh: true });
  });
  document.getElementById('btn-open-cart')?.addEventListener('click', openCartDrawer);
  document.getElementById('btn-cart-close')?.addEventListener('click', closeCartDrawer);
  document.getElementById('cart-drawer-backdrop')?.addEventListener('click', closeCartDrawer);

  document.getElementById('btn-open-qr')?.addEventListener('click', () => openQrModal(handleQrDecodedItem));
  document.getElementById('btn-close-qr')?.addEventListener('click', () => closeQrModal());
  document.getElementById('qr-camera-select')?.addEventListener('change', (e) => switchQrCamera(e.target.value));
  document.getElementById('qr-file-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) scanQrImageFile(file);
    e.target.value = '';
  });
  document.getElementById('qr-manual-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = document.getElementById('qr-manual-input')?.value?.trim();
    if (!val) return;
    await closeQrModal();
    handleQrDecodedItem(val);
  });

  // AI Assistant Triggers (floating FAB only)
  document.getElementById('ai-fab')?.addEventListener('click', openAiDrawer);
  document.getElementById('btn-ai-close')?.addEventListener('click', closeAiDrawer);
  document.getElementById('ai-drawer-backdrop')?.addEventListener('click', closeAiDrawer);
  document.getElementById('btn-ai-clear')?.addEventListener('click', () => {
    state.ai.messages = [];
    renderAiMessages();
  });
  document.getElementById('ai-chat-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const input = document.getElementById('ai-chat-input');
    const q = input?.value?.trim();
    if (!q) return;
    input.value = '';
    handleAiSubmit(q);
  });
  document.getElementById('ai-chat-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('ai-chat-form')?.requestSubmit();
    }
  });

  // Lightbox & Modal Backdrops
  document.getElementById('btn-close-lightbox')?.addEventListener('click', () => closeModal('modal-lightbox'));
  ['modal-qr-scanner', 'modal-borrow', 'modal-action', 'modal-lightbox', 'modal-line-id'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', (e) => {
      if (e.target.id === id) {
        if (id === 'modal-qr-scanner') closeQrModal();
        else closeModal(id);
      }
    });
  });

  // Escape Key closes drawers/modals/dropdowns (never login overlay or blocking LINE ID modal)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const lineIdModal = document.getElementById('modal-line-id');
    if (lineIdModal && !lineIdModal.classList.contains('hidden')) {
      if (lineIdModal.dataset.blocking === '1') return;
      return closeModal('modal-line-id');
    }
    if (demoMenuOpen) {
      demoMenuOpen = false;
      renderAuthHeader();
      refreshIcons();
    }
    if (exportMenuOpen) {
      exportMenuOpen = false;
      document.getElementById('export-menu-dropdown')?.classList.add('hidden');
    }
    if (state.ai.isOpen) closeAiDrawer();
    if (isCartDrawerOpen()) closeCartDrawer();
    if (!document.getElementById('modal-lightbox')?.classList.contains('hidden')) return closeModal('modal-lightbox');
    if (!document.getElementById('modal-qr-scanner')?.classList.contains('hidden')) return closeQrModal();
    if (!document.getElementById('modal-borrow')?.classList.contains('hidden')) return closeModal('modal-borrow');
    if (!document.getElementById('modal-action')?.classList.contains('hidden')) return closeModal('modal-action');
  });

  // Live Input Handlers
  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'inventory-search-input') {
      state.inventoryFilters.search = t.value;
      state.inventoryFilters.page = 1;
      renderInventoryGrid();
    } else if (t.id === 'loans-search-input') {
      state.loansFilters.search = t.value;
      renderMyLoansList();
    } else if (t.id === 'approvals-search-input') {
      state.approvalsFilters.search = t.value;
      renderMainView();
      const inp = document.getElementById('approvals-search-input');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (t.id === 'ops-search-input') {
      state.operationsFilters.search = t.value;
      renderOperationsSubtabContent();
    } else if (t.id === 'broken-search-input') {
      state.brokenFilters.search = t.value;
      renderMainView();
      const inp = document.getElementById('broken-search-input');
      if (inp) {
        inp.focus();
        inp.setSelectionRange(inp.value.length, inp.value.length);
      }
    } else if (t.id === 'cart-advisor-email') {
      setCartMeta({ advisor_email: t.value });
    } else if (t.id === 'cart-user-notes') {
      setCartMeta({ user_notes: t.value });
    } else if (t.dataset.cartField) {
      updateCartItem(t.dataset.cartKey, { [t.dataset.cartField]: t.value });
    }
  });

  // Delegated Change Handlers (Selects & Checkboxes)
  document.addEventListener('change', (e) => {
    const t = e.target;

    if (t.id === 'inv-filter-category') {
      state.inventoryFilters.category = t.value;
      state.inventoryFilters.page = 1;
      renderInventoryGrid();
    } else if (t.id === 'inv-filter-location') {
      state.inventoryFilters.location = t.value;
      state.inventoryFilters.page = 1;
      renderInventoryGrid();
    } else if (t.id === 'inv-filter-pool') {
      state.inventoryFilters.pool = t.value;
      state.inventoryFilters.page = 1;
      renderInventoryGrid();
    } else if (t.id === 'approvals-advisor-filter') {
      state.approvalsFilters.advisorFilter = t.value;
      renderMainView();
    } else if (t.id === 'broken-issue-filter') {
      state.brokenFilters.issueType = t.value;
      renderMainView();
    } else if (t.id === 'toggle-include-other-chart') {
      state.dashboardChart.includeOtherInChart = Boolean(t.checked);
      t.setAttribute('aria-checked', t.checked ? 'true' : 'false');
      renderCategoryStockChart();
    } else if (t.dataset.cartField) {
      updateCartItem(t.dataset.cartKey, { [t.dataset.cartField]: t.value });
    } else if (t.dataset.approvalCheck) {
      if (t.disabled) return;
      const txId = t.dataset.approvalCheck;
      const loan = getLoanById(txId);
      if (loan && (loan.effective_status || loan.status) !== 'Pending Approval') {
        t.checked = false;
        return;
      }
      const set = new Set(state.approvalsFilters.selectedTxIds);
      if (t.checked) set.add(txId);
      else set.delete(txId);
      state.approvalsFilters.selectedTxIds = Array.from(set);
      // Keep parent batch checkbox synced with enabled Pending Approval rows
      const batchId = t.dataset.batchId;
      if (batchId) {
        const batchCb = document.querySelector(`[data-select-batch="${CSS.escape(batchId)}"]`);
        if (batchCb && !batchCb.disabled) {
          const enabledRows = Array.from(
            document.querySelectorAll(`[data-approval-check][data-batch-id="${CSS.escape(batchId)}"]:not(:disabled)`)
          );
          batchCb.checked = enabledRows.length > 0 && enabledRows.every((cb) => cb.checked);
        }
      }
      updateBulkSelectionUI();
    } else if (t.dataset.selectBatch) {
      if (t.disabled) return;
      const batchId = t.dataset.selectBatch;
      const set = new Set(state.approvalsFilters.selectedTxIds);
      document
        .querySelectorAll(`[data-approval-check][data-batch-id="${CSS.escape(batchId)}"]:not(:disabled)`)
        .forEach((cb) => {
          const loan = getLoanById(cb.dataset.approvalCheck);
          if (loan && (loan.effective_status || loan.status) !== 'Pending Approval') return;
          cb.checked = t.checked;
          if (t.checked) set.add(cb.dataset.approvalCheck);
          else set.delete(cb.dataset.approvalCheck);
        });
      state.approvalsFilters.selectedTxIds = Array.from(set);
      updateBulkSelectionUI();
    }
  });

  // Delegated Click Handlers
  document.addEventListener('click', async (e) => {
    const target = e.target;

    // Close floating menus when clicking outside
    if (demoMenuOpen && !target.closest('#auth-header-slot')) {
      demoMenuOpen = false;
      renderAuthHeader();
      refreshIcons();
    }
    if (exportMenuOpen && !target.closest('#export-menu-wrapper')) {
      exportMenuOpen = false;
      document.getElementById('export-menu-dropdown')?.classList.add('hidden');
    }

    // Export menu toggle
    if (target.closest('#btn-toggle-export-menu')) {
      exportMenuOpen = !exportMenuOpen;
      document.getElementById('export-menu-dropdown')?.classList.toggle('hidden', !exportMenuOpen);
      return;
    }

    // Export actions (Admin SheetJS .xlsx & .csv)
    const expBtn = target.closest('[data-export]');
    if (expBtn) {
      const kind = expBtn.dataset.export;
      exportMenuOpen = false;
      document.getElementById('export-menu-dropdown')?.classList.add('hidden');
      try {
        if (kind === 'xlsx-full') {
          exportAdminWorkbookXlsx();
          showToast('Downloaded multi-sheet Excel report (.xlsx).', 'success', 3200);
        } else if (kind === 'csv-inventory-filtered') {
          exportDatasetCsv('inventory', getFilteredInventory());
          showToast('Exported filtered Usable Inventory (.csv).', 'success', 3000);
        } else if (kind.startsWith('csv-')) {
          exportDatasetCsv(kind.replace('csv-', ''));
          showToast('Exported CSV report.', 'success', 3000);
        }
      } catch (err) {
        showToast(err?.message || 'Export failed.', 'error', 5000);
      }
      return;
    }

    // Demo Account Switcher toggle
    if (target.closest('#btn-demo-switcher')) {
      demoMenuOpen = !demoMenuOpen;
      renderAuthHeader();
      refreshIcons();
      return;
    }

    // Demo User Switch -> re-fetch server-filtered dashboard with act_as_email!
    const switchBtn = target.closest('[data-switch-user]');
    if (switchBtn) {
      const email = switchBtn.dataset.switchUser;
      const switched = switchDemoUser(email);
      demoMenuOpen = false;
      if (switched) {
        showToast(`Switching to ${switched.full_name} (${switched.role})…`, 'info', 2200);
        state.inventoryFilters.page = 1;
        state.inventoryFilters.pool = 'all';
        state.loansFilters = { search: '', section: 'active_overdue', activeFilter: 'all' };
        state.operationsFilters.activeFilter = 'all';
        await loadDashboard({ refresh: true, silent: true });
      }
      return;
    }

    // Google Sign Out & Edit LINE ID
    if (target.closest('[data-action="google-signout"]')) {
      handleSignOut();
      return;
    }
    if (target.closest('[data-action="edit-line-id"]')) {
      demoMenuOpen = false;
      renderAuthHeader();
      refreshIcons();
      openLineIdModal({ blocking: false, currentLineId: state.authUser?.line_id || '' });
      return;
    }

    // Navigation Tabs
    const tabBtn = target.closest('[data-tab]');
    if (tabBtn) {
      if (tabBtn.dataset.tab === 'loans') {
        state.loansFilters.activeFilter = 'all';
      }
      setActiveTab(tabBtn.dataset.tab);
      return;
    }

    // KPI Navigation Shortcuts (supports tab:filter:subfilter for 1-for-1 Active/Overdue matching)
    const kpiBtn = target.closest('[data-kpi-nav]');
    if (kpiBtn) {
      const [tab, filter, subfilter] = kpiBtn.dataset.kpiNav.split(':');
      if (tab === 'inventory') {
        state.inventoryFilters = { search: '', category: 'all', location: 'all', pool: 'all', status: filter || 'all', page: 1 };
      } else if (tab === 'loans') {
        state.loansFilters = {
          search: '',
          section: filter || 'active_overdue',
          activeFilter: subfilter || 'all',
        };
      } else if (tab === 'operations' && filter) {
        state.operationsFilters.subtab = filter;
        state.operationsFilters.activeFilter = subfilter || 'all';
      } else if (tab === 'broken' && filter) {
        state.brokenFilters.status = filter;
      }
      setActiveTab(tab);
      return;
    }

    // Dashboard Alert Shortcuts
    const alertBtn = target.closest('[data-alert-action]');
    if (alertBtn) {
      const act = alertBtn.dataset.alertAction;
      const targetId = alertBtn.dataset.alertTarget;
      if (act === 'goto_approvals') setActiveTab('approvals');
      else if (act === 'goto_ops_handover') {
        state.operationsFilters.subtab = 'handover';
        setActiveTab('operations');
      } else if (act === 'goto_ops_returns') {
        state.operationsFilters.subtab = 'returns';
        setActiveTab('operations');
      } else if (act === 'goto_ops_active') {
        state.operationsFilters.subtab = 'active';
        state.operationsFilters.activeFilter = 'all';
        setActiveTab('operations');
      } else if (act === 'goto_ops_active_only') {
        state.operationsFilters.subtab = 'active';
        state.operationsFilters.activeFilter = 'Active';
        setActiveTab('operations');
      } else if (act === 'goto_ops_overdue') {
        state.operationsFilters.subtab = 'active';
        state.operationsFilters.activeFilter = 'Overdue';
        setActiveTab('operations');
      } else if (act === 'goto_ops_inspection') {
        state.operationsFilters.subtab = 'inspection';
        setActiveTab('operations');
      } else if (act === 'goto_broken') {
        state.brokenFilters.status = 'open';
        setActiveTab('broken');
      } else if (act === 'goto_inv_expired') {
        state.inventoryFilters = { search: '', category: 'all', location: 'all', pool: 'all', status: 'expired', page: 1 };
        setActiveTab('inventory');
      } else if (act === 'goto_inv_expiring') {
        state.inventoryFilters = { search: '', category: 'all', location: 'all', pool: 'all', status: 'expiring', page: 1 };
        setActiveTab('inventory');
      } else if (act === 'goto_loan') {
        state.loansFilters = { search: targetId || '', section: 'all', activeFilter: 'all' };
        setActiveTab('loans');
      }
      return;
    }

    // Quick Actions
    if (target.closest('[data-action="open-qr"]')) return openQrModal(handleQrDecodedItem);
    if (target.closest('[data-action="open-cart"]')) return openCartDrawer();
    if (target.closest('[data-action="open-other-categories"]')) {
      const summary = computeCategoryStockSummary(10);
      openOtherCategoriesModal(summary.otherCategories, summary.otherTotals);
      return;
    }
    const jumpCatBtn = target.closest('[data-jump-category]');
    if (jumpCatBtn) {
      const cat = jumpCatBtn.dataset.jumpCategory;
      closeModal('modal-action');
      state.inventoryFilters = { search: '', category: cat, location: 'all', pool: 'all', status: 'all', page: 1 };
      setActiveTab('inventory');
      return;
    }
    if (target.closest('[data-action="retry-sync"]')) {
      if (!state.authConfig.loaded) bootstrapApp();
      else loadDashboard({ refresh: true });
      return;
    }
    if (target.closest('[data-action="reset-inv-filters"]')) {
      state.inventoryFilters = { search: '', category: 'all', location: 'all', pool: 'all', status: 'all', page: 1 };
      renderMainView();
      return;
    }

    // Catalog Status Filter & Pagination
    const invStatusBtn = target.closest('[data-inv-status]');
    if (invStatusBtn) {
      state.inventoryFilters.status = invStatusBtn.dataset.invStatus;
      state.inventoryFilters.page = 1;
      renderMainView();
      return;
    }
    const pageBtn = target.closest('[data-inv-page]');
    if (pageBtn && !pageBtn.disabled) {
      state.inventoryFilters.page = Number(pageBtn.dataset.invPage) || 1;
      renderInventoryGrid();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    // Cart Drawer Actions
    const removeCartBtn = target.closest('[data-cart-remove]');
    if (removeCartBtn) {
      removeFromCart(removeCartBtn.dataset.cartRemove);
      return;
    }
    if (target.closest('#btn-clear-cart')) {
      clearCart();
      showToast('Cart cleared.', 'info', 2200);
      return;
    }

    // Open Modals
    const addCartBtn = target.closest('[data-open-add-cart]');
    if (addCartBtn) return openAddToCartModal(addCartBtn.dataset.openAddCart, showToast);

    const detailAddBtn = target.closest('[data-detail-add-cart]');
    if (detailAddBtn) {
      closeModal('modal-action');
      return openAddToCartModal(detailAddBtn.dataset.detailAddCart, showToast);
    }

    const itemDetailBtn = target.closest('[data-open-item-detail]');
    if (itemDetailBtn) return openItemDetailModal(itemDetailBtn.dataset.openItemDetail);

    const borrowerProfileBtn = target.closest('[data-open-borrower-profile]');
    if (borrowerProfileBtn) {
      return openBorrowerProfileModal(borrowerProfileBtn.dataset.openBorrowerProfile, showToast);
    }

    const stockEditBtn = target.closest('[data-open-stock-editor]');
    if (stockEditBtn) {
      return requestStockEditorAccess(stockEditBtn.dataset.openStockEditor || null, {
        prefillItemId: stockEditBtn.dataset.prefillItemId || '',
      });
    }

    const editReqBtn = target.closest('[data-open-edit-req]');
    if (editReqBtn) return openEditRequestModal(editReqBtn.dataset.openEditReq);

    const userRetBtn = target.closest('[data-open-user-return]');
    if (userRetBtn) return openUserReturnModal(userRetBtn.dataset.openUserReturn, showToast);

    const handoverBtn = target.closest('[data-open-handover]');
    if (handoverBtn) return openHandoverModal(handoverBtn.dataset.openHandover, showToast);

    const confirmRetBtn = target.closest('[data-open-confirm-return]');
    if (confirmRetBtn) return openConfirmReturnModal(confirmRetBtn.dataset.openConfirmReturn, { mode: 'confirm' }, showToast);

    const adminTakesBtn = target.closest('[data-open-admin-takes]');
    if (adminTakesBtn) return openConfirmReturnModal(adminTakesBtn.dataset.openAdminTakes, { mode: 'admin_takes' }, showToast);

    const inspectBtn = target.closest('[data-open-inspect]');
    if (inspectBtn) return openInspectReturnModal(inspectBtn.dataset.openInspect, showToast);

    const resolveCorrBtn = target.closest('[data-open-resolve-corrective]');
    if (resolveCorrBtn) return openResolveCorrectiveModal(resolveCorrBtn.dataset.openResolveCorrective, showToast);

    const borrowerCorrBtn = target.closest('[data-open-borrower-corrective]');
    if (borrowerCorrBtn) return openBorrowerCorrectiveModal(borrowerCorrBtn.dataset.openBorrowerCorrective, showToast);

    const gotoBrokenBtn = target.closest('[data-goto-broken]');
    if (gotoBrokenBtn) {
      state.brokenFilters.status = gotoBrokenBtn.dataset.gotoBroken || 'open';
      setActiveTab('broken');
      return;
    }

    if (target.closest('[data-toggle-ops-completed]')) {
      state.operationsFilters.completedExpanded = !state.operationsFilters.completedExpanded;
      renderOperationsSubtabContent();
      return;
    }

    // Cancel Pending / Waiting Request
    const cancelBtn = target.closest('[data-cancel-req]');
    if (cancelBtn) {
      const txId = cancelBtn.dataset.cancelReq;
      if (!window.confirm(`Cancel request ${txId}?`)) return;
      setButtonLoading(cancelBtn, true, 'Cancelling…');
      try {
        await cancelRequest(txId);
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Request ${txId} cancelled.${previewSuffix()}`, 'info');
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Could not cancel request.', 'error', 5500);
      } finally {
        setButtonLoading(cancelBtn, false);
      }
      return;
    }

    // Selective Single-Row Review (Approve / Override & Approve / Reject)
    const reviewBtn = target.closest('[data-review-tx]');
    if (reviewBtn) {
      if (reviewBtn.disabled) return;
      const txId = reviewBtn.dataset.reviewTx;
      const decision = reviewBtn.dataset.reviewDecision;
      const loan = getLoanById(txId);
      const isPendingAck =
        isPendingAcknowledgement(loan) || reviewBtn.dataset.overrideAdvisor === '1';

      if (isPendingAck) {
        if (!isAdmin()) {
          showToast('Waiting for lecturer acknowledgement.', 'warning');
          return;
        }
        if (!window.confirm('Lecturer has not acknowledged via email yet. Override and proceed?')) {
          return;
        }
      }

      const vals = readSelectiveRowValues(txId);
      setButtonLoading(reviewBtn, true, decision === 'approve' ? 'Approving…' : 'Rejecting…');
      try {
        await reviewRequest({
          tx_id: txId,
          decision,
          approved_qty: decision === 'approve' ? vals.approved_qty : undefined,
          approved_due_date: decision === 'approve' ? vals.approved_due_date : undefined,
          assigned_units: decision === 'approve' ? vals.assigned_units : '',
          approval_notes: vals.approval_notes,
          ...(isPendingAck ? { override_advisor: true } : {}),
        });
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `${txId} ${
            decision === 'approve'
              ? isPendingAck
                ? 'approved via Admin override (stock allocated)'
                : 'approved (stock allocated)'
              : 'rejected'
          }.${previewSuffix()}`,
          decision === 'approve' ? 'success' : 'info'
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Review failed.', 'error', 5500);
      } finally {
        setButtonLoading(reviewBtn, false);
      }
      return;
    }

    // Bulk Review (Approve / Reject Selected — strictly Pending Approval rows only)
    const bulkBtn = target.closest('[data-bulk-decision]');
    if (bulkBtn && !bulkBtn.disabled) {
      const decision = bulkBtn.dataset.bulkDecision;
      const selectedIds = state.approvalsFilters.selectedTxIds.filter((txId) => {
        const loan = getLoanById(txId);
        return !loan || (loan.effective_status || loan.status) === 'Pending Approval';
      });
      if (selectedIds.length === 0) return;

      const sharedNote = document.getElementById('bulk-approval-notes')?.value?.trim() || '';
      setButtonLoading(bulkBtn, true, decision === 'approve' ? 'Bulk Approving…' : 'Bulk Rejecting…');
      try {
        if (decision === 'approve') {
          const items = selectedIds.map((tx_id) => {
            const vals = readSelectiveRowValues(tx_id);
            return {
              tx_id,
              decision: 'approve',
              approved_qty: vals.approved_qty,
              approved_due_date: vals.approved_due_date,
              assigned_units: vals.assigned_units,
              approval_notes: vals.approval_notes || sharedNote,
            };
          });
          await bulkReviewRequests({ items });
        } else {
          await bulkReviewRequests({
            tx_ids: selectedIds,
            decision: 'reject',
            approval_notes: sharedNote,
          });
        }
        state.approvalsFilters.selectedTxIds = [];
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Bulk ${decision === 'approve' ? 'approved' : 'rejected'} ${selectedIds.length} request${selectedIds.length === 1 ? '' : 's'}.${previewSuffix()}`,
          decision === 'approve' ? 'success' : 'info'
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Bulk review failed.', 'error', 6000);
      } finally {
        setButtonLoading(bulkBtn, false);
      }
      return;
    }

    // My Loans Section Sub-Tabs & Active/Overdue Filter
    const loansSecBtn = target.closest('[data-loans-section]');
    if (loansSecBtn) {
      state.loansFilters.section = loansSecBtn.dataset.loansSection;
      state.loansFilters.activeFilter = 'all';
      renderMainView();
      return;
    }
    const loansActiveBtn = target.closest('[data-loans-active-filter]');
    if (loansActiveBtn) {
      state.loansFilters.activeFilter = loansActiveBtn.dataset.loansActiveFilter;
      renderMyLoansList();
      return;
    }

    // Admin Operations Sub-tabs & Active/Overdue Filter
    const opsSubBtn = target.closest('[data-ops-subtab]');
    if (opsSubBtn) {
      state.operationsFilters.subtab = opsSubBtn.dataset.opsSubtab;
      state.operationsFilters.activeFilter = 'all';
      renderMainView();
      return;
    }
    const opsActiveBtn = target.closest('[data-ops-active-filter]');
    if (opsActiveBtn) {
      state.operationsFilters.activeFilter = opsActiveBtn.dataset.opsActiveFilter;
      renderOperationsSubtabContent();
      return;
    }

    // Broken Inventory Status Filter
    const brkStatusBtn = target.closest('[data-broken-status]');
    if (brkStatusBtn) {
      state.brokenFilters.status = brkStatusBtn.dataset.brokenStatus;
      renderMainView();
      return;
    }

    // AI Quick Prompt
    const aiPromptBtn = target.closest('[data-ai-prompt]');
    if (aiPromptBtn) return handleAiSubmit(aiPromptBtn.dataset.aiPrompt);

    // Close Modal / Lightbox
    const closeBtn = target.closest('[data-close-modal]');
    if (closeBtn) return closeModal(closeBtn.dataset.closeModal);

    const lbBtn = target.closest('[data-lightbox-src]');
    if (lbBtn) return openLightbox(lbBtn.dataset.lightboxSrc, lbBtn.dataset.lightboxOrig, lbBtn.dataset.lightboxCaption);
  });

  // Delegated Form Submissions
  document.addEventListener('submit', async (e) => {
    const form = e.target;

    // 1. Add Item to Persistent Cart
    if (form.id === 'form-add-to-cart') {
      e.preventDefault();
      const item = getItemById(form.dataset.itemId);
      if (!item) return;
      const pool_type = form.querySelector('#cart-add-pool')?.value || getDefaultPoolForRole();
      const qty = Number(form.querySelector('#cart-add-qty')?.value || 1);
      const due_date = form.querySelector('#cart-add-due')?.value || '';
      const notes = form.querySelector('#cart-add-notes')?.value?.trim() || '';

      const res = addToCart({ item, pool_type, qty, due_date, notes });
      if (!res.ok) {
        showToast(res.error || 'Could not add item to cart.', 'warning');
        return;
      }
      closeModal('modal-borrow');
      showToast(
        isAdmin()
          ? `Added ${item.name} (×${qty} · ${pool_type}) to Request Cart.`
          : `Added ${item.name} (×${qty}) to Request Cart.`,
        'success',
        3000
      );
      return;
    }

    // 2. Submit Entire Shopping Cart (`submit_cart`)
    if (form.id === 'form-submit-cart') {
      e.preventDefault();
      const cart = getCart();
      if (!cart.items.length) return;

      const advisor_email = form.querySelector('#cart-advisor-email')?.value?.trim() || '';
      const user_notes = form.querySelector('#cart-user-notes')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      setButtonLoading(submitBtn, true, 'Submitting Cart…');
      try {
        const res = await submitCart({
          items: cart.items,
          advisor_email,
          user_notes,
        });
        clearCart();
        closeCartDrawer();
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Cart submitted${res.batch_id ? ` (${res.batch_id})` : ''}${advisor_email ? ' — email notification queued' : ''}.${previewSuffix()}`,
          'success',
          5000
        );
        state.loansFilters = { search: '', section: 'pending', activeFilter: 'all' };
        setActiveTab('loans');
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Cart submission failed.', 'error', 6000);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 3. Edit Pending Request (`edit_request`)
    if (form.id === 'form-edit-request') {
      e.preventDefault();
      const tx_id = form.dataset.txId;
      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Saving…');
      try {
        await editRequest({
          tx_id,
          requested_qty: Number(form.querySelector('#edit-req-qty')?.value || 1),
          requested_due_date: form.querySelector('#edit-req-due')?.value || '',
          pool_type: form.querySelector('#edit-req-pool')?.value || getDefaultPoolForRole(),
          user_notes: form.querySelector('#edit-req-notes')?.value?.trim() || '',
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Request ${tx_id} updated.${previewSuffix()}`, 'success');
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Could not update request.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 4. Submit User Return (`submit_user_return`, photo + location required)
    if (form.id === 'form-user-return') {
      e.preventDefault();
      const tx_id = form.dataset.txId;
      const return_photo_url = form.querySelector('#userret-photo-url')?.value?.trim() || '';
      const return_location = form.querySelector('#userret-location')?.value?.trim() || '';
      const return_user_note = form.querySelector('#userret-note')?.value?.trim() || '';

      if (!return_photo_url || !return_location) {
        showToast('Both a return photo and return location are required.', 'warning');
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Submitting Return…');
      try {
        await submitUserReturn({ tx_id, return_photo_url, return_location, return_user_note });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Return submitted for ${tx_id} — awaiting Admin receipt confirmation.${previewSuffix()}`, 'success');
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Return submission failed.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 5. Confirm Handover (`confirm_handover`, Admin)
    if (form.id === 'form-confirm-handover') {
      e.preventDefault();
      const tx_id = form.dataset.txId;
      const assigned_units = form.querySelector('#handover-units')?.value?.trim() || '';
      const handover_photo_url = form.querySelector('#handover-photo-url')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      setButtonLoading(submitBtn, true, 'Confirming…');
      try {
        await confirmHandover({ tx_id, assigned_units, handover_photo_url });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Handover confirmed for ${tx_id} — loan is now Active.${previewSuffix()}`, 'success');
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Handover failed.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 6. Confirm Receipt / Admin Takes (`confirm_return`, Admin)
    if (form.id === 'form-confirm-return') {
      e.preventDefault();
      const tx_id = form.dataset.txId;
      const mode = form.dataset.mode;
      const return_admin_note = form.querySelector('#confirm-return-admin-note')?.value?.trim() || '';
      const return_photo_url = mode === 'admin_takes' ? form.querySelector('#admintakes-photo-url')?.value?.trim() || '' : '';
      const return_location = mode === 'admin_takes' ? form.querySelector('#admintakes-location')?.value?.trim() || '' : '';

      if (mode === 'admin_takes' && (!return_photo_url || !return_location)) {
        showToast('Admin Takes requires both a reclaim photo and location.', 'warning');
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Recording…');
      try {
        await confirmReturn({ tx_id, return_admin_note, return_photo_url, return_location });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `${mode === 'admin_takes' ? 'Admin Takes recorded' : 'Receipt confirmed'} for ${tx_id} — moved to Pending Inspection.${previewSuffix()}`,
          'success'
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Failed to confirm return.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 7. Inspect Return (`inspect_return`, Admin)
    if (form.id === 'form-inspect-return') {
      e.preventDefault();
      const tx_id = form.dataset.txId;
      const targetQty = Number(form.dataset.targetQty || 1);
      const good_qty = Number(form.querySelector('#inspect-good-qty')?.value || 0);
      const damaged_qty = Number(form.querySelector('#inspect-damaged-qty')?.value || 0);
      const lost_qty = Number(form.querySelector('#inspect-lost-qty')?.value || 0);

      if (good_qty + damaged_qty + lost_qty !== targetQty) {
        showToast(`Good + Damaged + Lost must equal approved quantity (${targetQty}).`, 'warning');
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Submitting Inspection…');
      try {
        await inspectReturn({
          tx_id,
          good_qty,
          damaged_qty,
          lost_qty,
          inspection_notes: form.querySelector('#inspect-notes')?.value?.trim() || '',
          damage_photo_url: form.querySelector('#inspect-photo-url')?.value?.trim() || '',
          restrict_borrower: Boolean(form.querySelector('#inspect-restrict-borrower')?.checked),
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Inspection complete for ${tx_id} (Good: ${good_qty}, Damaged: ${damaged_qty}, Lost: ${lost_qty}).${previewSuffix()}`,
          damaged_qty > 0 || lost_qty > 0 ? 'warning' : 'success',
          5500
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Inspection failed.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 8. Resolve Corrective Case (`resolve_corrective`, Admin)
    if (form.id === 'form-resolve-corrective') {
      e.preventDefault();
      const broken_id = form.dataset.brokenId;
      const resolution_action = form.querySelector('#corr-action')?.value || '';
      const compensation_type = form.querySelector('#corr-comp')?.value || '';
      const qty = Number(form.querySelector('#corr-qty')?.value || 1);
      const repair_vendor = form.querySelector('#corr-vendor')?.value?.trim() || '';
      const compensation_amount = form.querySelector('#corr-amount')?.value?.trim() || '';
      const resolution_notes = form.querySelector('#corr-notes')?.value?.trim() || '';
      const evidence_url = form.querySelector('#corr-photo-url')?.value?.trim() || '';

      if (compensation_type === 'Monetary Compensation' && compensation_amount === '') {
        showToast('Please enter the Monetary Compensation amount.', 'warning');
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Executing Resolution…');
      try {
        await resolveCorrective({
          broken_id,
          resolution_action,
          compensation_type,
          qty,
          repair_vendor,
          compensation_amount,
          resolution_notes,
          evidence_url,
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Corrective case ${broken_id} resolved (${resolution_action} · ${compensation_type}).${previewSuffix()}`, 'success', 5500);
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Resolution failed.', 'error', 6000);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 8B. Submit Borrower Corrective Note (`submit_borrower_corrective_note`, Student / Lecturer)
    if (form.id === 'form-borrower-corrective') {
      e.preventDefault();
      const broken_id = form.dataset.brokenId;
      const borrower_action = form.querySelector('#borrcorr-action')?.value?.trim() || '';
      const borrower_note = form.querySelector('#borrcorr-note')?.value?.trim() || '';
      const evidence_url = form.querySelector('#borrcorr-photo-url')?.value?.trim() || '';

      if (!borrower_action || !borrower_note) {
        showToast('Please pick a proposed action and enter your note.', 'warning');
        return;
      }

      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Submitting Response…');
      try {
        await submitBorrowerCorrectiveNote({
          broken_id,
          borrower_action,
          borrower_note,
          evidence_url,
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Response submitted for case ${broken_id}.${previewSuffix()}`, 'success', 4500);
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Could not submit response.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 9. Upsert Inventory Item (`upsert_inventory_item`, Admin Direct or Supervisor w/ Stock Key)
    if (form.id === 'form-stock-editor') {
      e.preventDefault();
      const editItemId = form.dataset.editItemId || '';
      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Saving Item…');
      try {
        const rawItemId = form.querySelector('#stock-item-id')?.value?.trim() || '';
        const params = {
          item_id: rawItemId || 'AUTO',
          name: form.querySelector('#stock-name')?.value?.trim() || '',
          category: form.querySelector('#stock-category')?.value?.trim() || '',
          brand: form.querySelector('#stock-brand')?.value?.trim() || '',
          location: form.querySelector('#stock-location')?.value?.trim() || '',
          detailed_loc: form.querySelector('#stock-detailed-loc')?.value?.trim() || '',
          is_bulk: Boolean(form.querySelector('#stock-is-bulk')?.checked),
          public_total_qty: Number(form.querySelector('#stock-pub-total')?.value || 0),
          public_available_qty: Number(form.querySelector('#stock-pub-avail')?.value || 0),
          reserved_total_qty: Number(form.querySelector('#stock-res-total')?.value || 0),
          reserved_available_qty: Number(form.querySelector('#stock-res-avail')?.value || 0),
          expiry_date: form.querySelector('#stock-expiry')?.value || '',
          low_stock_threshold: Number(form.querySelector('#stock-threshold')?.value || 0),
          requires_photo_proof: Boolean(form.querySelector('#stock-requires-photo')?.checked),
          item_status: form.querySelector('#stock-status')?.value || 'Active',
          photo_url: form.querySelector('#stock-photo-url')?.value?.trim() || '',
          notes: form.querySelector('#stock-notes')?.value?.trim() || '',
        };
        const res = await upsertInventoryItem(params);
        const savedId = res?.item_id || (params.item_id !== 'AUTO' ? params.item_id : params.name);
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(`Saved inventory item ${savedId}.${previewSuffix()}`, 'success');
      } catch (err) {
        if (err?.authError) return;
        if (err?.stockKeyRequired) {
          clearStoredStockKey();
          openStockKeyModal({
            itemId: editItemId || null,
            errorMessage: err.message || 'Stock Access Key is invalid or expired. Please enter the current key.',
          });
          return;
        }
        showToast(err?.message || 'Failed to save inventory item.', 'error', 6000);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 10. Save Real User LINE ID (`update_my_profile`)
    if (form.id === 'form-line-id') {
      e.preventDefault();
      const lineIdVal = form.querySelector('#line-id-input')?.value?.trim() || '';
      const errBox = form.querySelector('#line-id-error');
      if (!lineIdVal) {
        if (errBox) {
          errBox.textContent = 'Please enter your LINE ID.';
          errBox.classList.remove('hidden');
        }
        return;
      }

      if (errBox) errBox.classList.add('hidden');
      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Saving…');
      try {
        await updateMyProfile({ line_id: lineIdVal });
        if (state.authUser) {
          state.authUser.line_id = lineIdVal;
          saveCachedAuthUser(state.authUser);
          const authEmailLow = state.authUser.email?.toLowerCase();
          const matchedUser = state.users.find((u) => u.email.toLowerCase() === authEmailLow);
          if (matchedUser) matchedUser.line_id = lineIdVal;
          if (state.effectiveUser?.email?.toLowerCase() === authEmailLow) {
            state.effectiveUser.line_id = lineIdVal;
          }
        }
        state.lineIdGate.needs_line_id = false;
        closeModal('modal-line-id', { force: true });
        renderAuthHeader();
        refreshIcons();
        showToast(`LINE ID saved (${lineIdVal}).${previewSuffix()}`, 'success', 3200);
        consumePendingDeepLink();
      } catch (err) {
        if (err?.authError) return;
        if (errBox) {
          errBox.textContent = err?.message || 'Could not save LINE ID. Please try again.';
          errBox.classList.remove('hidden');
        }
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 11. Verify Supervisor Stock Access Key (`verify_stock_key`)
    if (form.id === 'form-verify-stock-key') {
      e.preventDefault();
      const stockKey = form.querySelector('#stock-access-key-input')?.value?.trim() || '';
      const targetItemId = form.dataset.targetItemId || null;
      const prefillItemId = form.dataset.prefillItemId || '';
      const errBox = form.querySelector('#stock-key-error');

      if (!stockKey) {
        if (errBox) {
          errBox.textContent = 'Please enter the Stock Access Key.';
          errBox.classList.remove('hidden');
        }
        return;
      }

      if (errBox) errBox.classList.add('hidden');
      const submitBtn = form.querySelector('button[type="submit"]');
      setButtonLoading(submitBtn, true, 'Verifying…');
      try {
        await verifyStockKey(stockKey);
        saveStoredStockKey(stockKey);
        openStockEditorModal(targetItemId, showToast, { prefillItemId });
      } catch (err) {
        if (err?.authError) return;
        clearStoredStockKey();
        if (errBox) {
          errBox.textContent = err?.message || 'Invalid Stock Access Key.';
          errBox.classList.remove('hidden');
        }
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }
  });
}

/* =========================================================================
 * Application Entrypoint
 * ========================================================================= */

function boot() {
  captureInitialDeepLink();
  setAuthErrorHandler(handleSessionExpired);
  bindGlobalEvents();
  updateCartBadges();
  refreshIcons();
  bootstrapApp();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
