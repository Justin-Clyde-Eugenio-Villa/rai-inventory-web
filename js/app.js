/**
 * RAI Inventory Web App — Main Application Controller
 * ---------------------------------------------------------------------------
 * Orchestrates data hydration, role-aware views (Dashboard, Inventory,
 * Borrow & Return Manager, Damage Dispute Control, RAI AI Assistant),
 * modals, photo compression uploads, QR lookup, toasts, and XSS sanitization.
 */

import { CONFIG, isAppsScriptConfigured } from './config.js';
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
  isCurrentUserStaff,
  getExpiryInfo,
  getStockStatus,
  checkBorrowEligibility,
  normalizeSnapshot,
  getItemById,
  getEnrichedLoans,
  getEnrichedDisputes,
  getActionableAlerts,
} from './state.js';
import {
  fetchAuthConfig,
  verifySession,
  fetchDashboard,
  requestBorrow,
  approveBorrow,
  returnItem,
  submitDisputeStatement,
  resolveDispute,
  uploadPhoto,
  askLlm,
  compressImageFile,
  setAuthErrorHandler,
} from './api.js';
import {
  applyAuthConfig,
  saveIdToken,
  hasStoredIdToken,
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
} from './auth.js';
import { renderDashboardCharts, destroyAllCharts } from './charts.js';
import {
  openQrModal,
  closeQrModal,
  switchQrCamera,
  scanQrImageFile,
  parseQrItemId,
} from './qr.js';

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
  if (duration > 0) {
    setTimeout(dismiss, duration);
  }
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

function getLoanStatusBadge(status) {
  const map = {
    Pending: 'bg-amber-100 text-amber-900 border-amber-300',
    Active: 'bg-orange-100 text-orange-800 border-orange-200',
    Overdue: 'bg-red-100 text-red-800 border-red-200',
    Disputed: 'bg-violet-100 text-violet-800 border-violet-200',
    Returned: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  };
  const cls = map[status] || 'bg-slate-100 text-slate-700 border-slate-200';
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${cls}">${escapeHtml(status)}</span>`;
}

function getDisputeStatusBadge(status) {
  const s = String(status || '');
  if (s === 'Resolved - Wear & Tear') {
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border bg-emerald-100 text-emerald-800 border-emerald-200">${escapeHtml(s)}</span>`;
  }
  if (s === 'Resolved - Liable') {
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border bg-slate-200 text-slate-800 border-slate-300">${escapeHtml(s)}</span>`;
  }
  if (s === 'Under Review') {
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border bg-orange-100 text-orange-800 border-orange-200">${escapeHtml(s)}</span>`;
  }
  if (s === 'Evidence Requested') {
    return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border bg-amber-100 text-amber-900 border-amber-300">${escapeHtml(s)}</span>`;
  }
  return `<span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border bg-red-100 text-red-800 border-red-200">${escapeHtml(s)}</span>`;
}

function getSeverityBadge(severity) {
  const map = {
    Minor: 'bg-amber-50 text-amber-800 border-amber-300',
    Functional: 'bg-orange-100 text-orange-900 border-orange-300',
    'Total Loss': 'bg-red-100 text-red-800 border-red-300',
  };
  const cls = map[severity] || 'bg-slate-100 text-slate-700 border-slate-200';
  return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${cls}">${escapeHtml(severity)}</span>`;
}

function getCategoryIcon(category) {
  const c = String(category || '').toLowerCase();
  if (c.includes('micro') || c.includes('mcu') || c.includes('compute') || c.includes('board')) return 'cpu';
  if (c.includes('sensor') || c.includes('camera') || c.includes('lidar') || c.includes('vision')) return 'radar';
  if (c.includes('actuat') || c.includes('motor') || c.includes('servo') || c.includes('robot')) return 'cog';
  if (c.includes('power') || c.includes('batt') || c.includes('lipo')) return 'battery-charging';
  if (c.includes('consum') || c.includes('solder') || c.includes('paste')) return 'flask-conical';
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
  return state.isPreviewMode ? ' (Preview Mode — not saved to Google Sheets)' : '';
}

/* =========================================================================
 * Authentication Overlay & Startup Bootstrap
 * ========================================================================= */

let sessionExpiryInFlight = false;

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

  // Populate branding dynamically from CONFIG
  const logoEl = document.getElementById('login-brand-logo');
  const appNameEl = document.getElementById('login-app-name');
  const deptNameEl = document.getElementById('login-dept-name');
  if (logoEl) {
    logoEl.src = CONFIG.LOGO_PATH;
    logoEl.alt = `${CONFIG.DEPARTMENT_NAME} Logo`;
  }
  if (appNameEl) appNameEl.textContent = CONFIG.APP_NAME;
  if (deptNameEl) deptNameEl.textContent = CONFIG.DEPARTMENT_NAME;

  // Domain guidance & demo mode indicator from backend auth_config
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
  if (overlay) {
    overlay.classList.add('hidden');
  }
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
    if (!loaded) {
      // If loadDashboard triggered auth_error, overlay is already showing expired message
      return;
    }

    hideLoginOverlay();
    showToast(
      `Signed in as ${verifiedUser.full_name || verifiedUser.email}`,
      'success',
      3500
    );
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
    clearAuthSession();
    destroyAllCharts();
    closeModal('modal-borrow');
    closeModal('modal-action');
    closeModal('modal-lightbox');
    closeQrModal();
    closeAiDrawer();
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
  signOut();
  destroyAllCharts();
  closeModal('modal-borrow');
  closeModal('modal-action');
  closeModal('modal-lightbox');
  closeQrModal();
  closeAiDrawer();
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

      // Existing sessionStorage token found — restore cached user and load via POST get_dashboard
      hydrateAuthUserFromSession();
      hideLoginOverlay();
      await loadDashboard({ refresh: false });
      return;
    }

    // Open access (require_auth === false): load via GET ?action=dashboard
    hideLoginOverlay();
    await loadDashboard({ refresh: false });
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
          <button
            type="button"
            data-action="retry-sync"
            class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold"
          >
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

    if (!state.authConfig.demo_mode) {
      initializeAuth();
    } else if (!state.activeUser && (state.users.length > 0 || state.authUser)) {
      initializeAuth();
    }

    // Reset LLM offline detection from fresh public_config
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
    if (err?.authError) {
      return false;
    }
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
 * Navigation & Full Render Orchestrator
 * ========================================================================= */

function setActiveTab(tab) {
  const valid = ['dashboard', 'inventory', 'loans', 'disputes'];
  if (!valid.includes(tab)) return;
  if (state.activeTab === 'dashboard' && tab !== 'dashboard') {
    destroyAllCharts();
  }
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
  renderFooterSync();
  refreshIcons();
}

function renderFooterSync() {
  const el = document.getElementById('footer-sync-meta');
  if (!el) return;
  if (state.isPreviewMode) {
    el.textContent = 'MODE: OFFLINE PREVIEW (Configure js/config.js)';
  } else if (state.generated_at) {
    el.textContent = `SYNCED: ${state.generated_at}`;
  } else {
    el.textContent = 'DISCONNECTED';
  }
}

function renderNavState() {
  const staff = isCurrentUserStaff();
  const loansLabel = document.getElementById('nav-loans-label');
  if (loansLabel) {
    loansLabel.textContent = staff ? 'Lab Operations' : 'My Loans';
  }

  // Tab highlights (desktop & mobile)
  document.querySelectorAll('[data-tab]').forEach((btn) => {
    const isMatch = btn.dataset.tab === state.activeTab;
    btn.classList.toggle('is-active', isMatch);
  });

  // Live notification badges
  const loanAlertCount = staff
    ? state.borrow_logs.filter((l) => l.status === 'Pending' || l.status === 'Overdue').length
    : state.borrow_logs.filter(
        (l) =>
          state.activeUser &&
          l.borrower_email.toLowerCase() === state.activeUser.email.toLowerCase() &&
          (l.status === 'Active' || l.status === 'Overdue' || l.status === 'Pending')
      ).length;

  const disputeAlertCount = getEnrichedDisputes().filter((d) => {
    if (d.resolved) return false;
    if (staff) return true;
    return (
      state.activeUser &&
      d.borrower_email.toLowerCase() === state.activeUser.email.toLowerCase()
    );
  }).length;

  updateBadge('nav-badge-loans', loanAlertCount);
  updateBadge('mobile-badge-loans', loanAlertCount);
  updateBadge('nav-badge-disputes', disputeAlertCount);
  updateBadge('mobile-badge-disputes', disputeAlertCount);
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

let demoMenuOpen = false;

function renderGoogleAccountChip(authUser, { compact = false } = {}) {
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
    // Compact Google badge shown alongside Demo Account Switcher
    return `
      <div
        class="hidden md:flex items-center gap-1.5 pl-1 pr-2 py-1 rounded-full bg-orange-50/80 border border-orange-200/90"
        title="Signed in via Google: ${escapeHtml(displayName)} (${escapeHtml(authUser.email)})"
      >
        ${avatarHtml}
        <div class="hidden xl:flex flex-col leading-tight max-w-[125px]">
          <span class="text-[11px] font-bold text-slate-800 truncate">${escapeHtml(displayName)}</span>
          <span class="text-[10px] font-mono-code text-slate-500 truncate">${escapeHtml(authUser.email)}</span>
        </div>
      </div>
    `;
  }

  // Primary locked account badge when demo_mode === false
  return `
    <div
      class="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border ${
        restricted ? 'border-red-300 bg-red-50/70' : 'border-orange-200/80 bg-white'
      } shadow-sm"
      title="${escapeHtml(displayName)} (${escapeHtml(authUser.email)})"
    >
      ${avatarHtml}
      <div class="hidden sm:flex flex-col text-left leading-tight max-w-[145px]">
        <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(displayName)}</span>
        <span class="text-[10px] font-semibold ${restricted ? 'text-red-700' : 'text-[#EA580C]'} truncate">
          ${escapeHtml(authUser.role || 'Member')} · ${escapeHtml(authUser.standing || 'Good')}
        </span>
      </div>
    </div>
  `;
}

function renderSignOutButton() {
  return `
    <button
      type="button"
      id="btn-google-signout"
      data-action="google-signout"
      class="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-red-600 hover:border-red-200 hover:bg-red-50/50 text-xs font-bold transition-colors shrink-0"
      title="Sign out of Google account"
      aria-label="Sign out"
    >
      <i data-lucide="log-out" class="w-3.5 h-3.5"></i>
      <span class="hidden lg:inline">Sign Out</span>
    </button>
  `;
}

function renderAuthHeader() {
  const slot = document.getElementById('auth-header-slot');
  if (!slot) return;

  const { demo_mode, require_auth } = state.authConfig;
  const authUser = state.authUser;

  // MODE 1: demo_mode === false -> Hide Demo Account Switcher, lock active user to auth_user
  if (!demo_mode) {
    const lockedUser = state.activeUser || authUser;
    if (lockedUser) {
      slot.innerHTML = `
        <div class="flex items-center gap-1.5 sm:gap-2 pl-1.5 border-l border-slate-200">
          ${renderGoogleAccountChip(lockedUser, { compact: false })}
          ${require_auth || authUser ? renderSignOutButton() : ''}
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

  // MODE 2: demo_mode === true -> Show Demo Account Switcher (+ compact Google badge & Sign Out when signed in)
  const user = state.activeUser;
  const restricted = user && user.standing !== 'Good';
  const avatarBg = restricted
    ? 'bg-red-600 text-white ring-2 ring-red-200'
    : isCurrentUserStaff()
      ? 'bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white'
      : 'bg-slate-800 text-white';

  slot.innerHTML = `
    <div class="flex items-center gap-1.5 sm:gap-2">
      <!-- Demo Account Switcher Dropdown -->
      <div class="relative">
        <button
          type="button"
          id="btn-demo-switcher"
          class="flex items-center gap-2 pl-1.5 pr-2.5 py-1 rounded-xl border ${
            restricted ? 'border-red-300 bg-red-50/70' : 'border-slate-200 bg-white hover:border-orange-300'
          } transition-colors shadow-sm"
          aria-expanded="${demoMenuOpen ? 'true' : 'false'}"
          aria-haspopup="listbox"
          title="Switch Active Demo Account"
        >
          <div class="w-7 h-7 rounded-lg flex items-center justify-center text-[11px] font-extrabold shrink-0 ${avatarBg}">
            ${escapeHtml(getInitials(user?.full_name || '?'))}
          </div>
          <div class="hidden sm:flex flex-col text-left leading-tight max-w-[130px]">
            <span class="text-xs font-bold text-slate-900 truncate">${escapeHtml(user?.full_name || 'Select Demo User')}</span>
            <span class="text-[10px] font-semibold ${restricted ? 'text-red-700' : 'text-slate-500'} truncate">
              ${escapeHtml(user ? `${user.role} · ${user.standing}` : 'Demo Mode')}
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
              <span class="text-xs font-extrabold uppercase tracking-wider text-[#EA580C]">Active Demo Account</span>
              <span class="text-[10px] font-mono-code px-1.5 py-0.5 rounded bg-white border border-orange-200 text-slate-600">DEMO MODE</span>
            </div>
            <p class="text-[11px] text-slate-500 mt-0.5">Switch roles instantly to test Student, Staff, TA &amp; Admin flows</p>
          </div>

          <div class="max-h-72 overflow-y-auto divide-y divide-slate-100">
            ${
              state.users.length === 0
                ? `<div class="p-4 text-xs text-slate-500 text-center">No users loaded from Users tab yet.</div>`
                : state.users
                    .map((u) => {
                      const isSelected = user && u.email.toLowerCase() === user.email.toLowerCase();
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
                              ${
                                isSelected
                                  ? `<i data-lucide="check" class="w-3.5 h-3.5 text-[#F97316] shrink-0"></i>`
                                  : ''
                              }
                            </div>
                            <div class="text-[11px] text-slate-500 font-mono-code truncate">${escapeHtml(u.email)}</div>
                            <div class="flex flex-wrap items-center gap-1.5 mt-1">
                              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${getRoleBadgeClasses(u.role)}">${escapeHtml(u.role)}</span>
                              <span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${getStandingBadgeClasses(u.standing)}">${escapeHtml(u.standing)}</span>
                              ${
                                u.student_or_staff_id
                                  ? `<span class="text-[10px] font-mono-code text-slate-400">${escapeHtml(u.student_or_staff_id)}</span>`
                                  : ''
                              }
                            </div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')
            }
          </div>

          ${
            authUser
              ? `
                <div class="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-2">
                  <div class="min-w-0">
                    <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Google Session</div>
                    <div class="text-[11px] font-mono-code text-slate-700 truncate">${escapeHtml(authUser.email)}</div>
                  </div>
                  <button
                    type="button"
                    data-action="google-signout"
                    class="px-2.5 py-1 rounded-lg border border-red-200 bg-white text-[11px] font-bold text-red-600 hover:bg-red-50 shrink-0"
                  >
                    Sign Out
                  </button>
                </div>
              `
              : ''
          }
        </div>
      </div>

      ${
        authUser
          ? `
            <div class="flex items-center gap-1.5 pl-1.5 border-l border-slate-200">
              ${renderGoogleAccountChip(authUser, { compact: true })}
              ${renderSignOutButton()}
            </div>
          `
          : ''
      }
    </div>
  `;
}

/* =========================================================================
 * Global Banners (Setup Notice, Standing Block, Network Error, OAuth Prompt)
 * ========================================================================= */

function renderGlobalBanners() {
  const container = document.getElementById('global-banners');
  if (!container) return;

  const banners = [];

  if (state.isPreviewMode) {
    banners.push(`
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 rounded-xl bg-amber-50 border border-amber-300/90 text-amber-950 shadow-sm">
        <div class="flex items-start gap-2.5">
          <div class="w-7 h-7 rounded-lg bg-[#F59E0B] text-white flex items-center justify-center shrink-0 mt-0.5">
            <i data-lucide="wrench" class="w-4 h-4"></i>
          </div>
          <div class="text-xs sm:text-sm">
            <span class="font-bold">Setup Required — Offline Preview Mode Active:</span>
            <span class="text-amber-900">
              Showing pre-seeded demo scenarios. Paste your Google Apps Script <code class="font-mono-code text-xs bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">/exec</code> URL into
              <code class="font-mono-code text-xs bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">APPS_SCRIPT_URL</code> inside
              <code class="font-mono-code text-xs bg-amber-100 px-1.5 py-0.5 rounded border border-amber-200">js/config.js</code> to connect your live backend.
            </span>
          </div>
        </div>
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
        <button
          type="button"
          data-action="retry-sync"
          class="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shrink-0 self-start sm:self-center"
        >
          Retry Sync
        </button>
      </div>
    `);
  }

  if (state.activeUser && state.activeUser.standing !== 'Good') {
    const userOpenDispute = getEnrichedDisputes().find(
      (d) =>
        !d.resolved &&
        d.borrower_email.toLowerCase() === state.activeUser.email.toLowerCase()
    );
    banners.push(`
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-4 py-3 rounded-xl bg-red-50 border border-red-300 text-red-950 shadow-sm">
        <div class="flex items-start gap-2.5">
          <div class="w-8 h-8 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
            <i data-lucide="shield-ban" class="w-4 h-4"></i>
          </div>
          <div class="text-xs sm:text-sm">
            <p class="font-extrabold text-red-900">
              Borrowing Blocked — Account Standing: ${escapeHtml(state.activeUser.standing)}
            </p>
            <p class="text-red-800 mt-0.5">
              ${escapeHtml(state.activeUser.full_name)} cannot request new lab equipment until lab staff clear the restriction${
                userOpenDispute ? ` (linked to ${escapeHtml(userOpenDispute.dispute_id)})` : ''
              }.
            </p>
          </div>
        </div>
        ${
          userOpenDispute
            ? `<button
                type="button"
                data-goto-dispute="${escapeHtml(userOpenDispute.dispute_id)}"
                class="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-bold shrink-0 self-start sm:self-center transition"
              >
                Open Dispute ${escapeHtml(userOpenDispute.dispute_id)}
              </button>`
            : ''
        }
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
  if (!main) return;

  if (state.isLoading) {
    return;
  }

  switch (state.activeTab) {
    case 'dashboard':
      renderDashboardView(main);
      break;
    case 'inventory':
      renderInventoryView(main);
      break;
    case 'loans':
      renderLoansView(main);
      break;
    case 'disputes':
      renderDisputesView(main);
      break;
    default:
      renderDashboardView(main);
  }
  refreshIcons();
}

/* =========================================================================
 * VIEW 1: DASHBOARD (KPIs, Chart.js Analytics, Actionable Alerts)
 * ========================================================================= */

function renderDashboardView(container) {
  const k = state.kpis;
  const alerts = getActionableAlerts();
  const user = state.activeUser;

  const kpiCards = [
    {
      label: 'Total Items',
      value: k.total_items,
      icon: 'boxes',
      accent: 'text-[#F97316] bg-orange-50 border-orange-200',
      ring: 'hover:border-orange-300',
      clickAttr: 'data-kpi-nav="inventory:all"',
    },
    {
      label: 'Active Loans',
      value: k.active_loans,
      icon: 'package-check',
      accent: 'text-[#EA580C] bg-orange-50 border-orange-200',
      ring: 'hover:border-orange-300',
      clickAttr: 'data-kpi-nav="loans:Active"',
    },
    {
      label: 'Overdue Loans',
      value: k.overdue_loans,
      icon: 'clock-alert',
      accent: k.overdue_loans > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
      ring: k.overdue_loans > 0 ? 'border-red-200 bg-red-50/30 hover:border-red-300' : 'hover:border-slate-300',
      clickAttr: 'data-kpi-nav="loans:Overdue"',
    },
    {
      label: 'Pending Approvals',
      value: k.pending_requests,
      icon: 'hourglass',
      accent: k.pending_requests > 0 ? 'text-[#D97706] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
      ring: k.pending_requests > 0 ? 'border-amber-200 bg-amber-50/30 hover:border-amber-300' : 'hover:border-slate-300',
      clickAttr: 'data-kpi-nav="loans:Pending"',
    },
    {
      label: 'Open Disputes',
      value: k.open_disputes,
      icon: 'shield-alert',
      accent: k.open_disputes > 0 ? 'text-violet-700 bg-violet-50 border-violet-200' : 'text-slate-500 bg-slate-50 border-slate-200',
      ring: k.open_disputes > 0 ? 'border-violet-200 bg-violet-50/30 hover:border-violet-300' : 'hover:border-slate-300',
      clickAttr: 'data-kpi-nav="disputes:open"',
    },
    {
      label: 'Expiring ≤30d',
      value: k.expiring_soon,
      icon: 'calendar-clock',
      accent: k.expiring_soon > 0 ? 'text-[#F59E0B] bg-amber-50 border-amber-300' : 'text-slate-500 bg-slate-50 border-slate-200',
      ring: k.expiring_soon > 0 ? 'border-amber-200 hover:border-amber-400' : 'hover:border-slate-300',
      clickAttr: 'data-kpi-nav="inventory:expiring"',
    },
    {
      label: 'Expired Items',
      value: k.expired_items,
      icon: 'ban',
      accent: k.expired_items > 0 ? 'text-red-600 bg-red-50 border-red-200' : 'text-slate-500 bg-slate-50 border-slate-200',
      ring: k.expired_items > 0 ? 'border-red-200 hover:border-red-400' : 'hover:border-slate-300',
      clickAttr: 'data-kpi-nav="inventory:expired"',
    },
  ];

  const urgencyStyles = {
    critical: {
      row: 'border-l-4 border-l-red-500 bg-red-50/40 hover:bg-red-50/75',
      pill: 'bg-red-100 text-red-800 border-red-200',
    },
    urgent: {
      row: 'border-l-4 border-l-[#F97316] bg-orange-50/45 hover:bg-orange-50/80',
      pill: 'bg-orange-100 text-orange-900 border-orange-200',
    },
    warning: {
      row: 'border-l-4 border-l-[#F59E0B] bg-amber-50/40 hover:bg-amber-50/80',
      pill: 'bg-amber-100 text-amber-900 border-amber-300',
    },
    info: {
      row: 'border-l-4 border-l-slate-400 bg-slate-50/60 hover:bg-slate-100/70',
      pill: 'bg-slate-100 text-slate-700 border-slate-200',
    },
  };

  container.innerHTML = `
    <div class="space-y-6">
      <!-- Dashboard Hero Header -->
      <section class="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white rounded-2xl border border-orange-100/90 p-5 shadow-sm">
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <span class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-orange-100 text-[#EA580C]">
              <span class="w-1.5 h-1.5 rounded-full bg-[#F97316] animate-soft-pulse"></span>
              Robotics &amp; AI Lab Control
            </span>
            ${
              user
                ? `<span class="text-xs font-semibold text-slate-500">Signed in as <strong class="text-slate-800">${escapeHtml(user.full_name)}</strong> (${escapeHtml(user.role)})</span>`
                : ''
            }
          </div>
          <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 mt-1.5">
            Lab Inventory Overview
          </h1>
          <p class="text-xs sm:text-sm text-slate-500 mt-0.5">
            Real-time stock telemetry, loan turnaround, expiry tracking, and damage dispute monitoring.
          </p>
        </div>

        <div class="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            data-action="open-qr"
            class="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl border border-orange-200 bg-orange-50 text-[#EA580C] hover:bg-orange-100 text-xs sm:text-sm font-bold transition"
          >
            <i data-lucide="qr-code" class="w-4 h-4"></i>
            <span>Scan QR Label</span>
          </button>
          <button
            type="button"
            data-kpi-nav="inventory:all"
            class="btn-rai-primary inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold"
          >
            <i data-lucide="plus-circle" class="w-4 h-4"></i>
            <span>Browse &amp; Borrow</span>
          </button>
        </div>
      </section>

      <!-- 7-KPI Responsive Strip -->
      <section aria-label="Key Performance Indicators" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
        ${kpiCards
          .map(
            (card) => `
            <button
              type="button"
              ${card.clickAttr}
              class="kpi-card text-left bg-white rounded-2xl border border-slate-200/90 p-3.5 flex flex-col justify-between gap-2.5 ${card.ring}"
            >
              <div class="flex items-center justify-between gap-2">
                <span class="text-[11px] font-bold text-slate-500 leading-tight">${escapeHtml(card.label)}</span>
                <span class="w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${card.accent}">
                  <i data-lucide="${card.icon}" class="w-3.5 h-3.5"></i>
                </span>
              </div>
              <div class="text-2xl font-extrabold font-mono-code tracking-tight text-slate-900">
                ${escapeHtml(card.value)}
              </div>
            </button>
          `
          )
          .join('')}
      </section>

      <!-- Interactive Charts Grid -->
      <section class="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div class="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm flex flex-col">
          <div class="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Stock Availability by Category</h2>
              <p class="text-xs text-slate-500">Available units vs. checked-out / unavailable units</p>
            </div>
            <span class="text-[11px] font-mono-code font-semibold px-2.5 py-1 rounded-lg bg-orange-50 text-[#EA580C] border border-orange-200">
              ${state.inventory.length} SKUs
            </span>
          </div>
          <div class="relative h-[265px] w-full">
            <canvas id="chart-category-stock"></canvas>
            <div id="chart-category-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              No inventory categories to display.
            </div>
          </div>
        </div>

        <div class="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-5 shadow-sm flex flex-col">
          <div class="flex items-center justify-between gap-2 mb-4">
            <div>
              <h2 class="text-sm sm:text-base font-extrabold text-slate-900">Loan Status Breakdown</h2>
              <p class="text-xs text-slate-500">Distribution across all recorded borrow transactions</p>
            </div>
            <span id="chart-loan-total" class="text-[11px] font-mono-code font-semibold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200">
              ${state.borrow_logs.length} total
            </span>
          </div>
          <div class="relative h-[265px] w-full">
            <canvas id="chart-loan-status"></canvas>
            <div id="chart-loan-empty" class="hidden absolute inset-0 flex items-center justify-center text-xs text-slate-400">
              No borrow transactions recorded yet.
            </div>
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
              <p class="text-xs text-slate-500">Prioritized by urgency: overdue loans, open disputes, expired/expiring stock &amp; pending queue</p>
            </div>
          </div>
          <span class="text-xs font-bold px-2.5 py-1 rounded-full ${
            alerts.length > 0 ? 'bg-orange-100 text-[#EA580C]' : 'bg-emerald-100 text-emerald-700'
          }">
            ${alerts.length} active alert${alerts.length === 1 ? '' : 's'}
          </span>
        </div>

        ${
          alerts.length === 0
            ? `
              <div class="p-10 text-center">
                <div class="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
                  <i data-lucide="check-circle-2" class="w-6 h-6"></i>
                </div>
                <p class="text-sm font-bold text-slate-800">All Lab Systems Clear</p>
                <p class="text-xs text-slate-500 mt-1">No overdue loans, open disputes, or expiring consumables right now.</p>
              </div>
            `
            : `
              <div class="divide-y divide-slate-100">
                ${alerts
                  .map((a) => {
                    const st = urgencyStyles[a.urgency] || urgencyStyles.info;
                    return `
                      <div class="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${st.row}">
                        <div class="min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full border ${st.pill}">
                              ${escapeHtml(a.category)}
                            </span>
                            <span class="text-xs sm:text-sm font-bold text-slate-900 truncate">${escapeHtml(a.title)}</span>
                          </div>
                          <p class="text-xs text-slate-600 mt-1">${escapeHtml(a.detail)}</p>
                        </div>
                        <button
                          type="button"
                          data-alert-action="${escapeHtml(a.actionType)}"
                          data-alert-target="${escapeHtml(a.targetId)}"
                          class="self-start sm:self-center shrink-0 inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-slate-200 hover:border-orange-300 hover:text-[#EA580C] text-xs font-bold text-slate-700 shadow-sm transition"
                        >
                          <span>${escapeHtml(a.actionLabel)}</span>
                          <i data-lucide="arrow-right" class="w-3.5 h-3.5"></i>
                        </button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            `
        }
      </section>
    </div>
  `;

  // Mount Chart.js canvases cleanly after DOM injection
  renderDashboardCharts();
}

/* =========================================================================
 * VIEW 2: INVENTORY CATALOG & BORROW FLOW
 * ========================================================================= */

function getFilteredInventory() {
  const { search, category, status } = state.inventoryFilters;
  const q = search.trim().toLowerCase();

  return state.inventory.filter((item) => {
    if (category !== 'all' && item.category !== category) return false;

    const expiry = getExpiryInfo(item);
    const stock = getStockStatus(item);
    if (status === 'available' && (stock === 'out_of_stock' || stock === 'expired')) return false;
    if (status === 'low_stock' && stock !== 'low_stock') return false;
    if (status === 'expiring' && expiry.state !== 'expiring_7d' && expiry.state !== 'expiring_30d') return false;
    if (status === 'expired' && expiry.state !== 'expired') return false;

    if (q) {
      const hay = `${item.item_id} ${item.name} ${item.location_bin} ${item.category} ${item.tracking_type}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function renderInventoryView(container) {
  const categories = Array.from(new Set(state.inventory.map((i) => i.category).filter(Boolean))).sort();
  const statusOptions = [
    { id: 'all', label: 'All Stock' },
    { id: 'available', label: 'Available' },
    { id: 'low_stock', label: 'Low Stock' },
    { id: 'expiring', label: 'Expiring ≤30d' },
    { id: 'expired', label: 'Expired' },
  ];

  container.innerHTML = `
    <div class="space-y-5">
      <!-- Inventory Header & Search Controls -->
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm space-y-4">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-xl font-extrabold tracking-tight text-slate-900">Equipment &amp; Consumables Catalog</h1>
            <p class="text-xs sm:text-sm text-slate-500">Search by name, SKU ID, or shelf bin — or scan printed QR labels directly.</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span id="inventory-result-count" class="text-xs font-mono-code font-semibold px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-600"></span>
            <button
              type="button"
              data-action="open-qr"
              class="btn-rai-amber inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold"
            >
              <i data-lucide="qr-code" class="w-4 h-4"></i>
              <span>Scan QR</span>
            </button>
          </div>
        </div>

        <!-- Search + Status Filter Row -->
        <div class="flex flex-col md:flex-row gap-3">
          <div class="relative flex-1">
            <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
            <input
              type="search"
              id="inventory-search-input"
              value="${escapeHtml(state.inventoryFilters.search)}"
              placeholder="Search by item name, ID (e.g. RAI-MCU-001), or bin (e.g. B2-01)…"
              class="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316] focus:border-transparent"
            />
          </div>

          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5" id="inventory-status-pills">
            ${statusOptions
              .map((opt) => {
                const active = state.inventoryFilters.status === opt.id;
                return `
                  <button
                    type="button"
                    data-inv-status="${opt.id}"
                    class="shrink-0 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                      active
                        ? 'bg-[#F97316] text-white border-[#F97316] shadow-sm'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300 hover:text-[#EA580C]'
                    }"
                  >
                    ${escapeHtml(opt.label)}
                  </button>
                `;
              })
              .join('')}
          </div>
        </div>

        <!-- Category Filter Chips -->
        <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pt-1" id="inventory-category-chips">
          <button
            type="button"
            data-inv-category="all"
            class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
              state.inventoryFilters.category === 'all'
                ? 'bg-amber-100 text-amber-950 border-amber-400'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-orange-50'
            }"
          >
            All Categories
          </button>
          ${categories
            .map((cat) => {
              const active = state.inventoryFilters.category === cat;
              return `
                <button
                  type="button"
                  data-inv-category="${escapeHtml(cat)}"
                  class="shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition ${
                    active
                      ? 'bg-amber-100 text-amber-950 border-amber-400'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-orange-50'
                  }"
                >
                  ${escapeHtml(cat)}
                </button>
              `;
            })
            .join('')}
        </div>
      </section>

      <!-- Dynamic Inventory Cards Grid -->
      <section id="inventory-grid-container"></section>
    </div>
  `;

  renderInventoryGrid();
}

function renderInventoryGrid() {
  const gridContainer = document.getElementById('inventory-grid-container');
  const countEl = document.getElementById('inventory-result-count');
  if (!gridContainer) return;

  const items = getFilteredInventory();
  if (countEl) {
    countEl.textContent = `${items.length} of ${state.inventory.length} items`;
  }

  if (items.length === 0) {
    gridContainer.innerHTML = `
      <div class="bg-white rounded-2xl border border-slate-200 p-10 text-center">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-orange-50 text-[#F97316] flex items-center justify-center mb-3">
          <i data-lucide="search-x" class="w-6 h-6"></i>
        </div>
        <p class="text-sm font-bold text-slate-800">No matching inventory items</p>
        <p class="text-xs text-slate-500 mt-1">Try adjusting your search query, status pill, or category filter.</p>
        <button
          type="button"
          data-action="reset-inv-filters"
          class="mt-4 px-4 py-2 rounded-xl border border-orange-200 bg-orange-50 text-[#EA580C] text-xs font-bold hover:bg-orange-100"
        >
          Reset Filters
        </button>
      </div>
    `;
    refreshIcons();
    return;
  }

  gridContainer.innerHTML = `
    <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
      ${items.map((item) => renderInventoryCard(item)).join('')}
    </div>
  `;
  refreshIcons();
}

function renderInventoryCard(item) {
  const expiry = getExpiryInfo(item);
  const stock = getStockStatus(item);
  const eligibility = checkBorrowEligibility(item, state.activeUser);
  const pct = item.total_qty > 0 ? Math.min(100, Math.round((item.available_qty / item.total_qty) * 100)) : 0;
  const thumbUrl = getDisplayImageUrl(item.photo_url, 600);
  const originalUrl = sanitizeUrl(item.photo_url);

  const barColor =
    stock === 'expired' || stock === 'out_of_stock'
      ? 'bg-red-500'
      : stock === 'low_stock'
        ? 'bg-[#F59E0B]'
        : 'bg-emerald-500';

  const stockPill = {
    available: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Available</span>',
    low_stock: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">Low Stock</span>',
    out_of_stock: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-50 text-red-700 border border-red-200">Out of Stock</span>',
    expired: '<span class="px-2 py-0.5 rounded-full text-[11px] font-bold bg-red-100 text-red-800 border border-red-300">Expired · Do Not Issue</span>',
  }[stock];

  let expiryBadgeHtml = '';
  if (expiry.state === 'expired') {
    expiryBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-100 text-red-800 border border-red-200"><i data-lucide="calendar-x" class="w-3 h-3"></i>${escapeHtml(expiry.label)}</span>`;
  } else if (expiry.state === 'expiring_7d') {
    expiryBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-orange-100 text-orange-900 border border-orange-300"><i data-lucide="flame" class="w-3 h-3"></i>${escapeHtml(expiry.label)}</span>`;
  } else if (expiry.state === 'expiring_30d') {
    expiryBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300"><i data-lucide="clock" class="w-3 h-3"></i>${escapeHtml(expiry.label)}</span>`;
  } else if (expiry.state === 'valid') {
    expiryBadgeHtml = `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium bg-slate-50 text-slate-600 border border-slate-200"><i data-lucide="calendar" class="w-3 h-3"></i>${escapeHtml(expiry.label)}</span>`;
  }

  const maintenanceBadge =
    item.condition_status === 'Maintenance'
      ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300"><i data-lucide="wrench" class="w-3 h-3"></i>Maintenance</span>`
      : '';

  const blockReasonShort = !eligibility.allowed ? eligibility.reasons[0] : '';

  return `
    <article class="inventory-card bg-white rounded-2xl border ${
      expiry.state === 'expired' ? 'border-red-200/90' : 'border-slate-200/90'
    } overflow-hidden flex flex-col justify-between shadow-sm">
      <!-- Card Top Media / Icon Header -->
      <div>
        <div class="relative h-32 bg-gradient-to-br from-orange-50 via-amber-50/70 to-slate-100 border-b border-slate-100 flex items-center justify-center overflow-hidden">
          ${
            thumbUrl
              ? `
                <button
                  type="button"
                  data-lightbox-src="${escapeHtml(thumbUrl)}"
                  data-lightbox-orig="${escapeHtml(originalUrl || thumbUrl)}"
                  data-lightbox-caption="${escapeHtml(`${item.item_id} — ${item.name}`)}"
                  class="w-full h-full block group focus:outline-none"
                >
                  <img
                    src="${escapeHtml(thumbUrl)}"
                    alt="${escapeHtml(item.name)}"
                    loading="lazy"
                    data-img-fallback="No preview"
                    class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </button>
              `
              : `
                <div class="flex flex-col items-center justify-center text-orange-400/80">
                  <div class="w-12 h-12 rounded-2xl bg-white/90 border border-orange-200/80 shadow-sm flex items-center justify-center text-[#F97316]">
                    <i data-lucide="${getCategoryIcon(item.category)}" class="w-6 h-6"></i>
                  </div>
                </div>
              `
          }

          <!-- Overlay SKU + Photo Proof Tags -->
          <div class="absolute top-2.5 left-2.5 flex items-center gap-1.5">
            <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded-md bg-slate-900/85 text-white shadow-sm">
              ${escapeHtml(item.item_id)}
            </span>
          </div>
          <div class="absolute top-2.5 right-2.5 flex items-center gap-1">
            ${
              item.requires_photo_proof
                ? `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold bg-white/95 text-[#EA580C] border border-orange-200 shadow-sm" title="Checkout photo proof required">
                    <i data-lucide="camera" class="w-3 h-3"></i>
                    <span>Photo Proof</span>
                  </span>`
                : ''
            }
          </div>
        </div>

        <!-- Body Details -->
        <div class="p-4 space-y-3">
          <div>
            <div class="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-500">
              <span>${escapeHtml(item.category)}</span>
              <span class="font-mono-code">${escapeHtml(item.tracking_type)}</span>
            </div>
            <h3 class="text-sm sm:text-base font-extrabold text-slate-900 leading-snug mt-0.5 line-clamp-2">
              ${escapeHtml(item.name)}
            </h3>
          </div>

          <!-- Bin & Badges -->
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-mono-code font-semibold bg-slate-100 text-slate-700 border border-slate-200">
              <i data-lucide="map-pin" class="w-3 h-3 text-[#F97316]"></i>
              ${escapeHtml(item.location_bin || 'Unassigned')}
            </span>
            ${stockPill}
            ${maintenanceBadge}
            ${expiryBadgeHtml}
          </div>

          <!-- Stock Meter -->
          <div class="space-y-1.5 pt-1">
            <div class="flex items-center justify-between text-xs">
              <span class="font-medium text-slate-500">Available Stock</span>
              <span class="font-mono-code font-bold text-slate-900">
                ${escapeHtml(item.available_qty)} <span class="text-slate-400 font-normal">/ ${escapeHtml(item.total_qty)}</span>
              </span>
            </div>
            <div class="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div class="h-full rounded-full transition-all ${barColor}" style="width: ${pct}%"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- Footer CTA -->
      <div class="px-4 pb-4 pt-1 space-y-2">
        ${
          eligibility.allowed
            ? `
              <button
                type="button"
                data-open-borrow="${escapeHtml(item.item_id)}"
                class="btn-rai-primary w-full py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2"
              >
                <i data-lucide="hand-helping" class="w-4 h-4"></i>
                <span>Request Borrow</span>
              </button>
            `
            : `
              <button
                type="button"
                disabled
                class="w-full py-2.5 px-4 rounded-xl text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed"
              >
                <i data-lucide="lock" class="w-4 h-4"></i>
                <span>Borrowing Unavailable</span>
              </button>
              <p class="text-[11px] text-red-600 font-medium leading-tight flex items-start gap-1">
                <i data-lucide="info" class="w-3.5 h-3.5 shrink-0 mt-0.5"></i>
                <span>${escapeHtml(blockReasonShort)}</span>
              </p>
            `
        }
      </div>
    </article>
  `;
}

/* =========================================================================
 * REUSABLE PHOTO UPLOADER WIDGET (Canvas Compress -> upload_photo + Fallback)
 * ========================================================================= */

function renderPhotoUploaderHtml({ prefix, label, required = false, existingUrl = '' }) {
  const safeExisting = sanitizeUrl(existingUrl);
  const existingThumb = getDisplayImageUrl(safeExisting, 500);

  return `
    <div class="space-y-2.5 p-3.5 rounded-xl bg-slate-50 border border-slate-200/90" data-uploader-root="${prefix}">
      <div class="flex items-center justify-between gap-2">
        <label class="text-xs font-bold text-slate-700 flex items-center gap-1.5">
          <i data-lucide="camera" class="w-3.5 h-3.5 text-[#F97316]"></i>
          <span>${escapeHtml(label)}</span>
          ${required ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-orange-100 text-[#EA580C]">Required</span>` : `<span class="text-[10px] font-medium text-slate-400">(Optional)</span>`}
        </label>
        <span id="${prefix}-upload-badge" class="text-[11px] font-semibold text-slate-500"></span>
      </div>

      <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
        <label class="flex-1 flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-dashed border-orange-300 bg-white hover:bg-orange-50/70 text-xs font-bold text-[#EA580C] cursor-pointer transition">
          <i data-lucide="upload-cloud" class="w-4 h-4"></i>
          <span>Take / Upload Photo (auto-compressed ≤1024px)</span>
          <input
            type="file"
            id="${prefix}-file-input"
            accept="image/*"
            capture="environment"
            class="hidden"
          />
        </label>
      </div>

      <!-- Preview Box -->
      <div id="${prefix}-preview-box" class="${existingThumb ? '' : 'hidden'} flex items-center gap-3 p-2 rounded-lg bg-white border border-slate-200">
        <img
          id="${prefix}-preview-img"
          src="${escapeHtml(existingThumb)}"
          alt="Uploaded evidence preview"
          class="w-16 h-16 rounded-lg object-cover border border-slate-200 shrink-0 bg-slate-100"
        />
        <div class="min-w-0 flex-1 text-xs">
          <p id="${prefix}-preview-meta" class="font-semibold text-slate-800 truncate">${existingThumb ? 'Photo attached' : ''}</p>
          <p class="text-[11px] text-slate-500 truncate">Ready to submit with this record</p>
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

      <!-- Fallback Warning (shown if Drive upload fails) -->
      <div id="${prefix}-upload-warning" class="hidden text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2"></div>

      <!-- Direct Photo URL Field (auto-filled on Drive upload, or manual fallback) -->
      <div>
        <label for="${prefix}-photo-url" class="block text-[11px] font-semibold text-slate-500 mb-1">
          Photo URL (auto-filled after upload, or paste a Google Drive / image URL)
        </label>
        <input
          type="url"
          id="${prefix}-photo-url"
          name="photo_url"
          value="${escapeHtml(safeExisting)}"
          placeholder="https://drive.google.com/file/d/.../view"
          class="w-full text-xs font-mono-code rounded-lg border border-slate-200 bg-white px-3 py-2 focus:outline-none focus:ring-2 focus:ring-[#F97316]"
        />
      </div>
    </div>
  `;
}

function bindPhotoUploader(prefix) {
  const fileInput = document.getElementById(`${prefix}-file-input`);
  const urlInput = document.getElementById(`${prefix}-photo-url`);
  const badge = document.getElementById(`${prefix}-upload-badge`);
  const previewBox = document.getElementById(`${prefix}-preview-box`);
  const previewImg = document.getElementById(`${prefix}-preview-img`);
  const previewMeta = document.getElementById(`${prefix}-preview-meta`);
  const warnBox = document.getElementById(`${prefix}-upload-warning`);
  const clearBtn = document.getElementById(`${prefix}-clear-photo`);

  if (!fileInput || !urlInput) return;

  const updateUrlPreview = () => {
    const val = sanitizeUrl(urlInput.value);
    if (val) {
      previewImg.src = getDisplayImageUrl(val, 400);
      previewMeta.textContent = 'Photo URL attached';
      previewBox.classList.remove('hidden');
    } else {
      previewBox.classList.add('hidden');
    }
  };

  urlInput.addEventListener('change', updateUrlPreview);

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
      showToast('Evidence photo compressed and uploaded.', 'success', 2800);
    } catch (err) {
      if (err?.authError) return;
      const msg = err?.message || 'Drive upload failed.';
      if (badge) {
        badge.className = 'text-[11px] font-bold text-amber-700';
        badge.textContent = 'Upload skipped';
      }
      if (warnBox) {
        warnBox.textContent = `Photo upload could not complete (${msg}). You can paste an image URL below or continue without Drive upload if allowed.`;
        warnBox.classList.remove('hidden');
      }
      showToast(`Photo upload failed: ${msg}`, 'warning', 5500);
    }
  });
}

/* =========================================================================
 * MODAL: BORROW REQUEST
 * ========================================================================= */

function openBorrowModal(itemId) {
  const item = getItemById(itemId);
  if (!item) {
    showToast(`Item ${itemId} was not found in the catalog.`, 'warning');
    return;
  }

  const modal = document.getElementById('modal-borrow');
  const content = document.getElementById('modal-borrow-content');
  if (!modal || !content) return;

  const eligibility = checkBorrowEligibility(item, state.activeUser);
  const expiry = getExpiryInfo(item);
  const todayStr = toYmd(getTodayMidnight());
  const defaultDue = getDefaultDueDate();

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex items-center gap-2">
          <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-[#F97316] text-white">${escapeHtml(item.item_id)}</span>
          <span class="text-xs font-semibold text-slate-500">Bin ${escapeHtml(item.location_bin || '—')}</span>
        </div>
        <h3 class="text-base font-extrabold text-slate-900 truncate mt-1">${escapeHtml(item.name)}</h3>
      </div>
      <button type="button" data-close-modal="modal-borrow" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-borrow-request" data-item-id="${escapeHtml(item.item_id)}" class="p-5 space-y-4">
      <!-- Item Summary Strip -->
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-400">Available</div>
          <div class="text-sm font-extrabold font-mono-code text-slate-900 mt-0.5">${escapeHtml(item.available_qty)} / ${escapeHtml(item.total_qty)}</div>
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-400">Condition</div>
          <div class="text-xs font-bold text-slate-800 mt-1 truncate">${escapeHtml(item.condition_status)}</div>
        </div>
        <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
          <div class="text-[10px] font-bold uppercase text-slate-400">Expiry</div>
          <div class="text-xs font-bold ${
            expiry.state === 'expired' ? 'text-red-600' : expiry.state === 'expiring_7d' ? 'text-[#EA580C]' : 'text-slate-800'
          } mt-1 truncate">${escapeHtml(expiry.shortLabel)}</div>
        </div>
      </div>

      ${
        item.requires_photo_proof
          ? `
            <div class="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950">
              <i data-lucide="camera" class="w-4 h-4 text-[#D97706] shrink-0 mt-0.5"></i>
              <p><strong>Checkout Photo Proof Required:</strong> Attach a clear pre-checkout condition photo below (or lab staff will capture one before approving).</p>
            </div>
          `
          : ''
      }

      ${
        !eligibility.allowed
          ? `
            <div class="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
              <p class="font-extrabold flex items-center gap-1.5 text-red-800">
                <i data-lucide="shield-ban" class="w-4 h-4"></i>
                Borrowing Disabled
              </p>
              <ul class="list-disc pl-5 space-y-0.5 text-red-800">
                ${eligibility.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
              </ul>
            </div>
          `
          : ''
      }

      <!-- Form Inputs -->
      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label for="borrow-qty" class="block text-xs font-bold text-slate-700 mb-1">Quantity</label>
          <input
            type="number"
            id="borrow-qty"
            name="qty"
            min="1"
            max="${Math.max(1, item.available_qty)}"
            value="1"
            required
            ${!eligibility.allowed ? 'disabled' : ''}
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code font-bold focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
          />
        </div>
        <div>
          <label for="borrow-due-date" class="block text-xs font-bold text-slate-700 mb-1">
            Due Date <span class="text-slate-400 font-normal">(default +${escapeHtml(state.public_config.default_loan_days)}d)</span>
          </label>
          <input
            type="date"
            id="borrow-due-date"
            name="due_date"
            min="${todayStr}"
            value="${defaultDue}"
            required
            ${!eligibility.allowed ? 'disabled' : ''}
            class="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-mono-code focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
          />
        </div>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'borrow',
        label: 'Checkout Condition Photo',
        required: item.requires_photo_proof,
      })}

      <div>
        <label for="borrow-notes" class="block text-xs font-bold text-slate-700 mb-1">Course / Project Notes</label>
        <textarea
          id="borrow-notes"
          name="notes"
          rows="2"
          placeholder="e.g. ROS2 Autonomous Navigation Lab — Group 4"
          ${!eligibility.allowed ? 'disabled' : ''}
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316] disabled:bg-slate-100"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button
          type="button"
          data-close-modal="modal-borrow"
          class="px-4 py-2.5 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50"
        >
          Cancel
        </button>
        <button
          type="submit"
          id="btn-submit-borrow"
          ${!eligibility.allowed ? 'disabled' : ''}
          class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold"
        >
          Submit Borrow Request
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('borrow');
  refreshIcons();
}

/* =========================================================================
 * VIEW 3: BORROW & RETURN MANAGER (Role-Aware)
 * ========================================================================= */

function getVisibleLoans() {
  const staff = isCurrentUserStaff();
  const userEmail = state.activeUser?.email?.toLowerCase() || '';
  const scope = staff ? (state.loansFilters.scope === 'mine' ? 'mine' : 'all') : 'mine';

  return getEnrichedLoans()
    .filter((loan) => {
      if (scope === 'mine' && loan.borrower_email.toLowerCase() !== userEmail) return false;
      return true;
    })
    .sort((a, b) => {
      const order = { Overdue: 0, Pending: 1, Active: 2, Disputed: 3, Returned: 4 };
      const diff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
      if (diff !== 0) return diff;
      return String(b.tx_id).localeCompare(String(a.tx_id));
    });
}

function getFilteredLoans(baseLoans) {
  const { search, status } = state.loansFilters;
  const q = search.trim().toLowerCase();

  return baseLoans.filter((loan) => {
    if (status !== 'all' && loan.status !== status) return false;
    if (q) {
      const hay = `${loan.tx_id} ${loan.item_id} ${loan.item?.name || ''} ${loan.borrower_email} ${loan.borrower?.full_name || ''} ${loan.notes}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderLoansView(container) {
  const staff = isCurrentUserStaff();
  const scope = staff ? (state.loansFilters.scope === 'mine' ? 'mine' : 'all') : 'mine';
  const baseLoans = getVisibleLoans();
  const pendingQueue = staff && scope === 'all' ? baseLoans.filter((l) => l.status === 'Pending') : [];

  const statuses = ['all', 'Pending', 'Active', 'Overdue', 'Disputed', 'Returned'];
  const statusCounts = { all: baseLoans.length };
  statuses.slice(1).forEach((s) => {
    statusCounts[s] = baseLoans.filter((l) => l.status === s).length;
  });

  container.innerHTML = `
    <div class="space-y-5">
      <!-- Role-Aware View Header -->
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div class="flex items-center gap-2">
            <span class="text-[11px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full ${
              staff ? 'bg-orange-100 text-[#EA580C]' : 'bg-slate-100 text-slate-700'
            }">
              ${staff ? 'Lab Staff / TA / Admin Operations' : 'Student Portal'}
            </span>
          </div>
          <h1 class="text-xl font-extrabold tracking-tight text-slate-900 mt-1">
            ${staff ? 'Borrow &amp; Return Manager' : 'My Equipment Loans'}
          </h1>
          <p class="text-xs sm:text-sm text-slate-500">
            ${
              staff
                ? 'Approve pending requests, verify checkout photos, log clean returns, or flag equipment damage.'
                : 'Track your active lab loans, due-date countdowns, condition photos, and any linked dispute cases.'
            }
          </p>
        </div>

        ${
          staff
            ? `
              <div class="inline-flex rounded-xl bg-slate-100 p-1 self-start sm:self-center shrink-0">
                <button
                  type="button"
                  data-loans-scope="all"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    scope === 'all' ? 'bg-white text-[#EA580C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }"
                >
                  All Lab Loans
                </button>
                <button
                  type="button"
                  data-loans-scope="mine"
                  class="px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                    scope === 'mine' ? 'bg-white text-[#EA580C] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }"
                >
                  My Loans
                </button>
              </div>
            `
            : ''
        }
      </section>

      <!-- Staff Pending Approvals Queue -->
      ${
        staff && scope === 'all' && pendingQueue.length > 0
          ? `
            <section class="bg-white rounded-2xl border-2 border-amber-300/90 shadow-sm overflow-hidden">
              <div class="px-5 py-3.5 bg-gradient-to-r from-amber-50 via-orange-50/70 to-white border-b border-amber-200 flex items-center justify-between gap-2">
                <div class="flex items-center gap-2.5">
                  <div class="w-8 h-8 rounded-xl bg-[#F59E0B] text-white flex items-center justify-center shadow-sm">
                    <i data-lucide="clipboard-check" class="w-4 h-4"></i>
                  </div>
                  <div>
                    <h2 class="text-sm font-extrabold text-amber-950">Pending Approval Queue</h2>
                    <p class="text-[11px] text-amber-800">Approve requests to atomically allocate stock and activate loans</p>
                  </div>
                </div>
                <span class="font-mono-code text-xs font-extrabold px-2.5 py-1 rounded-full bg-amber-200/80 text-amber-950">
                  ${pendingQueue.length} pending
                </span>
              </div>

              <div class="divide-y divide-amber-100">
                ${pendingQueue
                  .map((loan) => {
                    const needsPhoto = Boolean(loan.item?.requires_photo_proof && !loan.checkout_photo_url);
                    return `
                      <div class="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-amber-50/40 transition">
                        <div class="space-y-1 min-w-0">
                          <div class="flex flex-wrap items-center gap-2">
                            <span class="font-mono-code text-xs font-bold text-slate-900">${escapeHtml(loan.tx_id)}</span>
                            <span class="text-sm font-extrabold text-slate-900">${escapeHtml(loan.item?.name || loan.item_id)}</span>
                            <span class="font-mono-code text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700">Qty: ${escapeHtml(loan.qty)}</span>
                            ${
                              needsPhoto
                                ? `<span class="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-100 text-[#EA580C] border border-orange-200"><i data-lucide="camera" class="w-3 h-3"></i>Photo Required</span>`
                                : loan.checkout_photo_url
                                  ? `<span class="inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200"><i data-lucide="check" class="w-3 h-3"></i>Photo Attached</span>`
                                  : ''
                            }
                          </div>
                          <p class="text-xs text-slate-600">
                            Requested by <strong class="text-slate-800">${escapeHtml(loan.borrower?.full_name || loan.borrower_email)}</strong>
                            (${escapeHtml(loan.borrower_email)}) · Due <strong>${escapeHtml(formatDateShort(loan.due_date))}</strong>
                            · Stock: <span class="font-mono-code font-bold">${escapeHtml(loan.item?.available_qty ?? '?')}</span> avail
                          </p>
                          ${loan.notes ? `<p class="text-xs text-slate-500 italic">"${escapeHtml(loan.notes)}"</p>` : ''}
                        </div>

                        <div class="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            data-approve-tx="${escapeHtml(loan.tx_id)}"
                            class="btn-rai-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold"
                          >
                            <i data-lucide="${needsPhoto ? 'camera' : 'check-circle-2'}" class="w-4 h-4"></i>
                            <span>${needsPhoto ? 'Attach Photo &amp; Approve' : 'Approve Loan'}</span>
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `
          : ''
      }

      <!-- Searchable Transaction Ledger -->
      <section class="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
        <div class="p-4 sm:p-5 border-b border-slate-100 space-y-3">
          <div class="flex flex-col md:flex-row gap-3">
            <div class="relative flex-1">
              <i data-lucide="search" class="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input
                type="search"
                id="loans-search-input"
                value="${escapeHtml(state.loansFilters.search)}"
                placeholder="Search by TX ID, item name, borrower name/email, or notes…"
                class="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
              />
            </div>

            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              ${statuses
                .map((s) => {
                  const active = state.loansFilters.status === s;
                  const label = s === 'all' ? 'All' : s;
                  return `
                    <button
                      type="button"
                      data-loans-status="${s}"
                      class="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition ${
                        active
                          ? 'bg-[#F97316] text-white border-[#F97316]'
                          : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                      }"
                    >
                      <span>${escapeHtml(label)}</span>
                      <span class="font-mono-code text-[10px] px-1.5 py-0.5 rounded-full ${
                        active ? 'bg-white/25 text-white' : 'bg-slate-100 text-slate-500'
                      }">${statusCounts[s] || 0}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>

        <div id="loans-ledger-container"></div>
      </section>
    </div>
  `;

  renderLoansLedger();
}

function renderLoansLedger() {
  const container = document.getElementById('loans-ledger-container');
  if (!container) return;

  const staff = isCurrentUserStaff();
  const baseLoans = getVisibleLoans();
  const loans = getFilteredLoans(baseLoans);

  if (loans.length === 0) {
    container.innerHTML = `
      <div class="p-10 text-center">
        <div class="w-12 h-12 mx-auto rounded-2xl bg-slate-100 text-slate-400 flex items-center justify-center mb-3">
          <i data-lucide="clipboard-list" class="w-6 h-6"></i>
        </div>
        <p class="text-sm font-bold text-slate-800">No loan records match your filter</p>
        <p class="text-xs text-slate-500 mt-1">
          ${staff ? 'Adjust filters or browse the Inventory tab to create a request.' : 'You have no loans in this category. Head to Inventory to request equipment!'}
        </p>
      </div>
    `;
    refreshIcons();
    return;
  }

  container.innerHTML = `
    <div class="divide-y divide-slate-100">
      ${loans.map((loan) => renderLoanRow(loan, staff)).join('')}
    </div>
  `;
  refreshIcons();
}

function renderLoanRow(loan, staff) {
  const dueBadgeClasses = {
    overdue: 'bg-red-100 text-red-800 border-red-200',
    due_today: 'bg-orange-100 text-orange-900 border-orange-300',
    due_tomorrow: 'bg-amber-100 text-amber-900 border-amber-300',
    normal: 'bg-slate-100 text-slate-700 border-slate-200',
    pending: 'bg-amber-50 text-amber-800 border-amber-200',
    returned: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    disputed: 'bg-violet-100 text-violet-800 border-violet-200',
  }[loan.dueState] || 'bg-slate-100 text-slate-700 border-slate-200';

  const checkoutSafe = sanitizeUrl(loan.checkout_photo_url);
  const returnSafe = sanitizeUrl(loan.return_photo_url);

  return `
    <div class="p-4 sm:p-5 hover:bg-orange-50/20 transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div class="space-y-2 min-w-0 flex-1">
        <!-- Top IDs & Badges -->
        <div class="flex flex-wrap items-center gap-2">
          <span class="font-mono-code text-xs font-extrabold px-2 py-0.5 rounded-md bg-slate-900 text-white">
            ${escapeHtml(loan.tx_id)}
          </span>
          ${getLoanStatusBadge(loan.status)}
          <span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold border ${dueBadgeClasses}">
            <i data-lucide="calendar-clock" class="w-3 h-3"></i>
            ${escapeHtml(loan.dueLabel)}
          </span>
          ${
            loan.dispute
              ? `<button
                  type="button"
                  data-goto-dispute="${escapeHtml(loan.dispute.dispute_id)}"
                  class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-violet-600 hover:bg-violet-700 text-white transition"
                >
                  <i data-lucide="shield-alert" class="w-3 h-3"></i>
                  <span>Dispute ${escapeHtml(loan.dispute.dispute_id)}</span>
                </button>`
              : ''
          }
        </div>

        <!-- Equipment & Quantity -->
        <div class="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
          <h3 class="text-sm sm:text-base font-extrabold text-slate-900">
            ${escapeHtml(loan.item?.name || loan.item_id)}
          </h3>
          <span class="font-mono-code text-xs text-slate-500">${escapeHtml(loan.item_id)}</span>
          <span class="text-xs font-bold text-[#EA580C]">× ${escapeHtml(loan.qty)}</span>
          ${
            loan.item?.location_bin
              ? `<span class="text-xs font-mono-code text-slate-500">· Bin ${escapeHtml(loan.item.location_bin)}</span>`
              : ''
          }
        </div>

        <!-- People & Timestamps -->
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
          <span class="inline-flex items-center gap-1.5">
            <i data-lucide="user" class="w-3.5 h-3.5 text-slate-400"></i>
            <strong class="text-slate-800">${escapeHtml(loan.borrower?.full_name || loan.borrower_email)}</strong>
            ${
              loan.borrower && loan.borrower.standing !== 'Good'
                ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded border ${getStandingBadgeClasses(loan.borrower.standing)}">${escapeHtml(loan.borrower.standing)}</span>`
                : ''
            }
          </span>
          <span>Due: <strong class="font-mono-code text-slate-800">${escapeHtml(formatDateShort(loan.due_date))}</strong></span>
          ${
            loan.checkout_time
              ? `<span>Logged: <span class="text-slate-700">${escapeHtml(formatDateTime(loan.checkout_time))}</span></span>`
              : ''
          }
          ${
            loan.approver
              ? `<span>Approved by: <span class="text-slate-700">${escapeHtml(loan.approver.full_name)}</span></span>`
              : ''
          }
        </div>

        ${
          loan.notes
            ? `<p class="text-xs text-slate-600 bg-slate-50 border border-slate-100 rounded-lg px-3 py-1.5 inline-block max-w-full">${escapeHtml(loan.notes)}</p>`
            : ''
        }

        <!-- Photo Evidence Links -->
        ${
          checkoutSafe || returnSafe
            ? `
              <div class="flex flex-wrap items-center gap-2 pt-0.5">
                ${
                  checkoutSafe
                    ? `<button
                        type="button"
                        data-lightbox-src="${escapeHtml(getDisplayImageUrl(checkoutSafe, 900))}"
                        data-lightbox-orig="${escapeHtml(checkoutSafe)}"
                        data-lightbox-caption="${escapeHtml(`${loan.tx_id} — Checkout Photo`)}"
                        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-orange-50 border border-orange-200 text-xs font-semibold text-[#EA580C] hover:bg-orange-100"
                      >
                        <i data-lucide="image" class="w-3.5 h-3.5"></i>
                        <span>Checkout Photo</span>
                      </button>`
                    : ''
                }
                ${
                  returnSafe
                    ? `<button
                        type="button"
                        data-lightbox-src="${escapeHtml(getDisplayImageUrl(returnSafe, 900))}"
                        data-lightbox-orig="${escapeHtml(returnSafe)}"
                        data-lightbox-caption="${escapeHtml(`${loan.tx_id} — Return Photo`)}"
                        class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        <i data-lucide="image" class="w-3.5 h-3.5"></i>
                        <span>Return Photo</span>
                      </button>`
                    : ''
                }
              </div>
            `
            : ''
        }
      </div>

      <!-- Staff Action Controls -->
      ${
        staff
          ? `
            <div class="flex flex-wrap items-center gap-2 shrink-0">
              ${
                loan.status === 'Pending'
                  ? `
                    <button
                      type="button"
                      data-approve-tx="${escapeHtml(loan.tx_id)}"
                      class="btn-rai-primary inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold"
                    >
                      <i data-lucide="check-circle-2" class="w-4 h-4"></i>
                      <span>Approve</span>
                    </button>
                  `
                  : ''
              }
              ${
                loan.status === 'Active' || loan.status === 'Overdue'
                  ? `
                    <button
                      type="button"
                      data-open-return-good="${escapeHtml(loan.tx_id)}"
                      class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
                    >
                      <i data-lucide="check" class="w-4 h-4"></i>
                      <span>Return (Good)</span>
                    </button>
                    <button
                      type="button"
                      data-open-return-damaged="${escapeHtml(loan.tx_id)}"
                      class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold shadow-sm transition"
                    >
                      <i data-lucide="alert-triangle" class="w-4 h-4"></i>
                      <span>Flag Damage</span>
                    </button>
                  `
                  : ''
              }
            </div>
          `
          : ''
      }
    </div>
  `;
}

/* =========================================================================
 * STAFF OPERATION MODALS (Approve + Photo, Return Good, Return Damaged)
 * ========================================================================= */

function openApproveWithPhotoModal(txId) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-orange-100 bg-gradient-to-r from-orange-50 to-amber-50 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-[#F59E0B] text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Checkout Photo Required for Approval</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-approve-photo" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <p class="text-xs sm:text-sm text-slate-600">
        <strong>${escapeHtml(loan.item?.name || loan.item_id)}</strong> requires pre-checkout photo evidence before stock is issued to
        <strong>${escapeHtml(loan.borrower?.full_name || loan.borrower_email)}</strong>.
      </p>

      ${renderPhotoUploaderHtml({
        prefix: 'approve',
        label: 'Checkout Evidence Photo',
        required: true,
        existingUrl: loan.checkout_photo_url,
      })}

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
          Approve &amp; Issue Equipment
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('approve');
  refreshIcons();
}

function openReturnGoodModal(txId) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-emerald-100 bg-emerald-50/70 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-emerald-600 text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-slate-900 mt-1">Confirm Return — Good Condition</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-return-good" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
        <p><strong>Item:</strong> ${escapeHtml(loan.item?.name || loan.item_id)} (Qty: ${escapeHtml(loan.qty)})</p>
        <p><strong>Borrower:</strong> ${escapeHtml(loan.borrower?.full_name || loan.borrower_email)}</p>
        <p class="text-emerald-700 font-semibold">Stock will be immediately restored to available inventory.</p>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'retgood',
        label: 'Return Inspection Photo',
        required: false,
      })}

      <div>
        <label for="retgood-notes" class="block text-xs font-bold text-slate-700 mb-1">Return Notes (Optional)</label>
        <textarea
          id="retgood-notes"
          name="notes"
          rows="2"
          placeholder="All accessories &amp; cables verified intact"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
        ></textarea>
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold shadow-sm">
          Confirm Clean Return
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('retgood');
  refreshIcons();
}

function openReturnDamagedModal(txId) {
  const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
  if (!loan) return;

  const modal = document.getElementById('modal-action');
  const content = document.getElementById('modal-action-content');
  if (!modal || !content) return;

  content.innerHTML = `
    <div class="px-5 py-4 border-b border-red-100 bg-red-50/80 flex items-center justify-between">
      <div>
        <span class="font-mono-code text-[11px] font-bold px-2 py-0.5 rounded bg-red-600 text-white">${escapeHtml(loan.tx_id)}</span>
        <h3 class="text-base font-extrabold text-red-950 mt-1">Flag Equipment Damage &amp; Open Dispute</h3>
      </div>
      <button type="button" data-close-modal="modal-action" class="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white">
        <i data-lucide="x" class="w-5 h-5"></i>
      </button>
    </div>

    <form id="form-return-damaged" data-tx-id="${escapeHtml(loan.tx_id)}" class="p-5 space-y-4">
      <div class="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 space-y-1">
        <p class="font-bold">What happens on submit:</p>
        <p>Loan becomes <strong>Disputed</strong>, item is set to <strong>Maintenance</strong>, borrower standing becomes <strong>Restricted</strong>, and a dispute ticket opens in <strong>Evidence Requested</strong> status.</p>
      </div>

      <div>
        <label class="block text-xs font-bold text-slate-700 mb-1.5">Damage Severity</label>
        <div class="grid grid-cols-3 gap-2">
          ${[
            { value: 'Minor', desc: 'Cosmetic / cable' },
            { value: 'Functional', desc: 'Impaired operation' },
            { value: 'Total Loss', desc: 'Unusable / missing' },
          ]
            .map(
              (s, idx) => `
              <label class="cursor-pointer">
                <input type="radio" name="severity" value="${s.value}" ${idx === 1 ? 'checked' : ''} class="peer sr-only" />
                <div class="p-2.5 rounded-xl border border-slate-200 text-center peer-checked:border-red-500 peer-checked:bg-red-50/70 peer-checked:ring-1 peer-checked:ring-red-500 transition">
                  <div class="text-xs font-extrabold text-slate-900">${s.value}</div>
                  <div class="text-[10px] text-slate-500 mt-0.5">${s.desc}</div>
                </div>
              </label>
            `
            )
            .join('')}
        </div>
      </div>

      ${renderPhotoUploaderHtml({
        prefix: 'retdmg',
        label: 'Damage Evidence Photo',
        required: false,
      })}

      <div>
        <label for="retdmg-staff-notes" class="block text-xs font-bold text-slate-700 mb-1">
          Staff Inspection Notes <span class="text-red-500">*</span>
        </label>
        <textarea
          id="retdmg-staff-notes"
          name="staff_notes"
          rows="3"
          required
          placeholder="Describe observed damage, missing components, or failed functional checks (use metric measurements where applicable)…"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
        ></textarea>
      </div>

      <div>
        <label for="retdmg-notes" class="block text-xs font-bold text-slate-700 mb-1">Additional Loan Log Note (Optional)</label>
        <input
          type="text"
          id="retdmg-notes"
          name="notes"
          placeholder="Short summary for Borrow_Logs"
          class="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
        />
      </div>

      <div class="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <button type="button" data-close-modal="modal-action" class="px-4 py-2 rounded-xl border border-slate-200 text-xs sm:text-sm font-bold text-slate-600 hover:bg-slate-50">
          Cancel
        </button>
        <button type="submit" class="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-bold shadow-sm">
          Submit Damage Dispute
        </button>
      </div>
    </form>
  `;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  bindPhotoUploader('retdmg');
  refreshIcons();
}

/* =========================================================================
 * VIEW 4: DAMAGE DISPUTE CONTROL
 * ========================================================================= */

function getVisibleDisputes() {
  const staff = isCurrentUserStaff();
  const userEmail = state.activeUser?.email?.toLowerCase() || '';
  const statusFilter = state.disputesFilters.status;

  return getEnrichedDisputes()
    .filter((d) => {
      if (!staff && d.borrower_email.toLowerCase() !== userEmail) return false;
      if (statusFilter === 'open' && d.resolved) return false;
      if (statusFilter === 'resolved' && !d.resolved) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
      return String(b.dispute_id).localeCompare(String(a.dispute_id));
    });
}

function renderDisputesView(container) {
  const staff = isCurrentUserStaff();
  const disputes = getVisibleDisputes();

  // Keep valid selection
  let selected = disputes.find((d) => d.dispute_id === state.disputesFilters.selectedId) || disputes[0] || null;
  state.disputesFilters.selectedId = selected?.dispute_id || null;

  const filterTabs = [
    { id: 'all', label: 'All Cases' },
    { id: 'open', label: 'Open / In Review' },
    { id: 'resolved', label: 'Resolved History' },
  ];

  container.innerHTML = `
    <div class="space-y-5">
      <!-- Header -->
      <section class="bg-white rounded-2xl border border-orange-100/90 p-4 sm:p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-xl font-extrabold tracking-tight text-slate-900">Damage Dispute Control</h1>
          <p class="text-xs sm:text-sm text-slate-500">
            ${
              staff
                ? 'Compare checkout vs. return evidence side-by-side, review student statements, and finalize resolutions.'
                : 'Review damage evidence for your loans and submit your statement for lab staff review.'
            }
          </p>
        </div>
        <div class="flex items-center gap-1.5 self-start sm:self-center">
          ${filterTabs
            .map((t) => {
              const active = state.disputesFilters.status === t.id;
              return `
                <button
                  type="button"
                  data-dispute-filter="${t.id}"
                  class="px-3 py-2 rounded-xl text-xs font-bold border transition ${
                    active
                      ? 'bg-[#F97316] text-white border-[#F97316]'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-orange-300'
                  }"
                >
                  ${escapeHtml(t.label)}
                </button>
              `;
            })
            .join('')}
        </div>
      </section>

      ${
        disputes.length === 0
          ? `
            <section class="bg-white rounded-2xl border border-slate-200 p-12 text-center">
              <div class="w-12 h-12 mx-auto rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
                <i data-lucide="shield-check" class="w-6 h-6"></i>
              </div>
              <p class="text-sm font-bold text-slate-800">No Disputes Found</p>
              <p class="text-xs text-slate-500 mt-1">
                ${
                  staff
                    ? 'There are no dispute cases in this filter category.'
                    : 'Your account has no damage disputes in this category.'
                }
              </p>
            </section>
          `
          : `
            <section class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <!-- Case List Column -->
              <div class="lg:col-span-4 space-y-2.5">
                ${disputes
                  .map((d) => {
                    const isActive = selected && d.dispute_id === selected.dispute_id;
                    return `
                      <button
                        type="button"
                        data-select-dispute="${escapeHtml(d.dispute_id)}"
                        class="w-full text-left p-4 rounded-2xl border transition ${
                          isActive
                            ? 'bg-white border-[#F97316] ring-2 ring-orange-200 shadow-sm'
                            : 'bg-white/90 border-slate-200 hover:border-orange-300'
                        }"
                      >
                        <div class="flex items-center justify-between gap-2">
                          <span class="font-mono-code text-xs font-extrabold text-slate-900">${escapeHtml(d.dispute_id)}</span>
                          ${getSeverityBadge(d.severity)}
                        </div>
                        <p class="text-sm font-bold text-slate-900 mt-1.5 truncate">${escapeHtml(d.item?.name || d.item_id)}</p>
                        <p class="text-xs text-slate-500 mt-0.5 truncate">
                          ${escapeHtml(d.borrower?.full_name || d.borrower_email)} · TX ${escapeHtml(d.tx_id)}
                        </p>
                        <div class="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-slate-100">
                          ${getDisputeStatusBadge(d.status)}
                          <span class="text-[11px] text-slate-400 font-mono-code">${escapeHtml(formatDateShort(d.opened_at))}</span>
                        </div>
                      </button>
                    `;
                  })
                  .join('')}
              </div>

              <!-- Case Detail Column -->
              <div class="lg:col-span-8">
                ${selected ? renderDisputeDetailCard(selected) : ''}
              </div>
            </section>
          `
      }
    </div>
  `;
}

function renderDisputeDetailCard(d) {
  const staff = isCurrentUserStaff();
  const isOwnDispute =
    Boolean(state.activeUser) &&
    d.borrower_email.toLowerCase() === state.activeUser.email.toLowerCase();

  // Timeline step index: 1 = Open / Evidence Requested, 2 = Under Review, 3 = Resolved
  const stepIndex = d.resolved ? 3 : d.status === 'Under Review' ? 2 : 1;

  const beforeThumb = getDisplayImageUrl(d.beforePhotoUrl, 800);
  const afterPhotos = d.afterPhotoUrls || [];

  return `
    <article class="bg-white rounded-2xl border border-slate-200/90 shadow-sm overflow-hidden">
      <!-- Case Header -->
      <div class="p-5 border-b border-slate-100 bg-gradient-to-r from-orange-50/70 via-amber-50/40 to-white">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <span class="font-mono-code text-xs font-extrabold px-2.5 py-0.5 rounded-md bg-slate-900 text-white">${escapeHtml(d.dispute_id)}</span>
              <span class="font-mono-code text-xs text-slate-500">Loan ${escapeHtml(d.tx_id)}</span>
              ${getSeverityBadge(d.severity)}
              ${getDisputeStatusBadge(d.status)}
            </div>
            <h2 class="text-lg font-extrabold text-slate-900 mt-2">
              ${escapeHtml(d.item?.name || d.item_id)}
              <span class="font-mono-code text-xs font-semibold text-slate-500 ml-1">(${escapeHtml(d.item_id)})</span>
            </h2>
            <p class="text-xs text-slate-500 mt-0.5">
              Opened ${escapeHtml(formatDateTime(d.opened_at))}
              ${d.resolution_date ? ` · Resolved ${escapeHtml(formatDateTime(d.resolution_date))}` : ''}
            </p>
          </div>
        </div>

        <!-- 3-Step Visual Progress Bar -->
        <div class="grid grid-cols-3 gap-2 mt-4">
          ${[
            { step: 1, label: 'Evidence Requested' },
            { step: 2, label: 'Under Review' },
            { step: 3, label: d.resolved ? d.status : 'Resolution' },
          ]
            .map((st) => {
              const reached = stepIndex >= st.step;
              return `
                <div class="flex flex-col gap-1">
                  <div class="h-1.5 rounded-full ${reached ? 'bg-gradient-to-r from-[#F97316] to-[#F59E0B]' : 'bg-slate-200'}"></div>
                  <span class="text-[11px] font-bold ${reached ? 'text-slate-800' : 'text-slate-400'} truncate">
                    ${st.step}. ${escapeHtml(st.label)}
                  </span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <div class="p-5 space-y-5">
        <!-- Parties & Item Metadata -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Borrower</div>
            <div class="text-xs font-extrabold text-slate-900 mt-1">${escapeHtml(d.borrower?.full_name || d.borrower_email)}</div>
            <div class="text-[11px] font-mono-code text-slate-500 truncate">${escapeHtml(d.borrower_email)}</div>
            ${
              d.borrower
                ? `<div class="mt-1.5"><span class="text-[10px] font-bold px-2 py-0.5 rounded-full border ${getStandingBadgeClasses(d.borrower.standing)}">Standing: ${escapeHtml(d.borrower.standing)}</span></div>`
                : ''
            }
          </div>
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Reported By</div>
            <div class="text-xs font-extrabold text-slate-900 mt-1">${escapeHtml(d.reporter?.full_name || d.reported_by || 'Lab Staff')}</div>
            <div class="text-[11px] font-mono-code text-slate-500 truncate">${escapeHtml(d.reported_by || '—')}</div>
          </div>
          <div class="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
            <div class="text-[10px] font-bold uppercase tracking-wider text-slate-400">Equipment Status</div>
            <div class="text-xs font-extrabold text-slate-900 mt-1">${escapeHtml(d.item?.condition_status || '—')}</div>
            <div class="text-[11px] font-mono-code text-slate-500">Bin ${escapeHtml(d.item?.location_bin || '—')} · Avail ${escapeHtml(d.item?.available_qty ?? '?')}/${escapeHtml(d.item?.total_qty ?? '?')}</div>
          </div>
        </div>

        <!-- Side-by-Side Before vs. After Photo Comparison -->
        <div class="space-y-2.5">
          <h3 class="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
            <i data-lucide="columns-2" class="w-4 h-4 text-[#F97316]"></i>
            <span>Before (Checkout) vs. After (Return / Damage Evidence)</span>
          </h3>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <!-- BEFORE: Checkout Photo -->
            <div class="rounded-xl border border-slate-200 overflow-hidden bg-slate-50 flex flex-col">
              <div class="px-3 py-2 bg-white border-b border-slate-100 flex items-center justify-between">
                <span class="text-xs font-bold text-slate-700">Before · Checkout Condition</span>
                ${
                  d.beforePhotoUrl
                    ? `<a href="${escapeHtml(d.beforePhotoUrl)}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-semibold text-[#EA580C] hover:underline inline-flex items-center gap-1">
                        <span>Drive Link</span><i data-lucide="external-link" class="w-3 h-3"></i>
                      </a>`
                    : ''
                }
              </div>
              <div class="h-48 flex items-center justify-center p-2">
                ${
                  beforeThumb
                    ? `<button
                        type="button"
                        data-lightbox-src="${escapeHtml(beforeThumb)}"
                        data-lightbox-orig="${escapeHtml(d.beforePhotoUrl)}"
                        data-lightbox-caption="${escapeHtml(`${d.dispute_id} — Before (Checkout Photo)`)}"
                        class="w-full h-full block rounded-lg overflow-hidden group"
                      >
                        <img
                          src="${escapeHtml(beforeThumb)}"
                          alt="Checkout condition photo"
                          data-img-fallback="Thumbnail preview unavailable. Use Drive Link above."
                          class="w-full h-full object-cover group-hover:scale-[1.03] transition"
                        />
                      </button>`
                    : `<div class="text-center p-4 text-slate-400">
                        <i data-lucide="image-off" class="w-7 h-7 mx-auto mb-1.5 opacity-60"></i>
                        <p class="text-xs font-medium">No checkout photo recorded</p>
                      </div>`
                }
              </div>
            </div>

            <!-- AFTER: Return / Evidence Photo(s) -->
            <div class="rounded-xl border border-orange-200 overflow-hidden bg-orange-50/30 flex flex-col">
              <div class="px-3 py-2 bg-white border-b border-orange-100 flex items-center justify-between">
                <span class="text-xs font-bold text-[#EA580C]">After · Return / Damage Evidence</span>
                ${
                  afterPhotos[0]
                    ? `<a href="${escapeHtml(afterPhotos[0])}" target="_blank" rel="noopener noreferrer" class="text-[11px] font-semibold text-[#EA580C] hover:underline inline-flex items-center gap-1">
                        <span>Drive Link</span><i data-lucide="external-link" class="w-3 h-3"></i>
                      </a>`
                    : ''
                }
              </div>
              <div class="h-48 flex items-center justify-center p-2">
                ${
                  afterPhotos.length > 0
                    ? `<div class="w-full h-full grid ${afterPhotos.length > 1 ? 'grid-cols-2 gap-2' : 'grid-cols-1'}">
                        ${afterPhotos
                          .slice(0, 4)
                          .map((origUrl, idx) => {
                            const thumb = getDisplayImageUrl(origUrl, 800);
                            return `
                              <button
                                type="button"
                                data-lightbox-src="${escapeHtml(thumb)}"
                                data-lightbox-orig="${escapeHtml(origUrl)}"
                                data-lightbox-caption="${escapeHtml(`${d.dispute_id} — Damage Evidence #${idx + 1}`)}"
                                class="w-full h-full block rounded-lg overflow-hidden group border border-orange-200/60"
                              >
                                <img
                                  src="${escapeHtml(thumb)}"
                                  alt="Damage evidence photo ${idx + 1}"
                                  data-img-fallback="Preview unavailable"
                                  class="w-full h-full object-cover group-hover:scale-[1.03] transition"
                                />
                              </button>
                            `;
                          })
                          .join('')}
                      </div>`
                    : `<div class="text-center p-4 text-slate-400">
                        <i data-lucide="image-off" class="w-7 h-7 mx-auto mb-1.5 opacity-60"></i>
                        <p class="text-xs font-medium">No return damage photo attached</p>
                      </div>`
                }
              </div>
            </div>
          </div>
        </div>

        <!-- Staff Report & Student Statement -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div class="p-4 rounded-xl bg-amber-50/60 border border-amber-200/90 space-y-1.5">
            <div class="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
              <i data-lucide="clipboard-pen" class="w-4 h-4 text-[#D97706]"></i>
              <span>Staff Inspection &amp; Resolution Notes</span>
            </div>
            <p class="text-xs sm:text-sm text-slate-800 leading-relaxed">
              ${d.staff_notes ? formatSafeMultiline(d.staff_notes) : '<span class="italic text-slate-400">No staff notes recorded.</span>'}
            </p>
          </div>

          <div class="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div class="text-xs font-extrabold text-slate-800 flex items-center gap-1.5">
              <i data-lucide="message-square-quote" class="w-4 h-4 text-[#F97316]"></i>
              <span>Student Rebuttal / Statement</span>
            </div>
            <p class="text-xs sm:text-sm text-slate-800 leading-relaxed">
              ${
                d.student_statement
                  ? formatSafeMultiline(d.student_statement)
                  : '<span class="italic text-slate-400">Awaiting statement from borrower.</span>'
              }
            </p>
          </div>
        </div>

        <!-- STUDENT ACTION: Rebuttal / Statement Submission Form -->
        ${
          !d.resolved && isOwnDispute
            ? `
              <form id="form-dispute-statement" data-dispute-id="${escapeHtml(d.dispute_id)}" class="p-4 rounded-2xl bg-orange-50/70 border border-orange-200 space-y-3">
                <div class="flex items-center gap-2">
                  <i data-lucide="pen-line" class="w-4 h-4 text-[#EA580C]"></i>
                  <h3 class="text-sm font-extrabold text-slate-900">Submit Your Statement for Staff Review</h3>
                </div>
                <p class="text-xs text-slate-600">
                  Explain what happened during your loan period or note any pre-existing wear. Submitting moves this case to <strong>Under Review</strong>.
                </p>
                <textarea
                  id="dispute-statement-input"
                  name="student_statement"
                  rows="3"
                  required
                  placeholder="Write your explanation clearly…"
                  class="w-full rounded-xl border border-orange-200 bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                >${escapeHtml(d.student_statement)}</textarea>
                <div class="flex justify-end">
                  <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
                    Submit Statement
                  </button>
                </div>
              </form>
            `
            : ''
        }

        <!-- STAFF ACTION: Resolution Panel -->
        ${
          !d.resolved && staff
            ? `
              <form id="form-resolve-dispute" data-dispute-id="${escapeHtml(d.dispute_id)}" class="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-orange-50/70 via-amber-50/50 to-white border-2 border-orange-200 space-y-4">
                <div class="flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2">
                    <div class="w-8 h-8 rounded-lg bg-[#F97316] text-white flex items-center justify-center">
                      <i data-lucide="gavel" class="w-4 h-4"></i>
                    </div>
                    <div>
                      <h3 class="text-sm font-extrabold text-slate-900">Staff Resolution Panel</h3>
                      <p class="text-[11px] text-slate-500">Finalize liability outcome, borrower standing, and equipment stock status</p>
                    </div>
                  </div>
                </div>

                <!-- Resolution Choice Radio Cards -->
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label class="cursor-pointer">
                    <input type="radio" name="resolution" value="Resolved - Wear & Tear" checked class="peer sr-only" />
                    <div class="p-3.5 rounded-xl border-2 border-slate-200 bg-white peer-checked:border-emerald-500 peer-checked:bg-emerald-50/50 transition">
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-extrabold text-slate-900">Resolved - Wear &amp; Tear</span>
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800">No Penalty</span>
                      </div>
                      <p class="text-[11px] text-slate-600 mt-1">Auto-restores borrower standing to <strong>Good</strong>.</p>
                    </div>
                  </label>

                  <label class="cursor-pointer">
                    <input type="radio" name="resolution" value="Resolved - Liable" class="peer sr-only" />
                    <div class="p-3.5 rounded-xl border-2 border-slate-200 bg-white peer-checked:border-[#F97316] peer-checked:bg-orange-50/60 transition">
                      <div class="flex items-center justify-between">
                        <span class="text-xs font-extrabold text-slate-900">Resolved - Liable</span>
                        <span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-red-100 text-red-800">Borrower Liable</span>
                      </div>
                      <p class="text-[11px] text-slate-600 mt-1">Keeps standing restricted unless cleared below.</p>
                    </div>
                  </label>
                </div>

                <!-- Resolution Side-Effect Checkboxes -->
                <div class="space-y-2 pt-1">
                  <label class="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      id="resolve-clear-standing"
                      name="clear_standing"
                      checked
                      class="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316]"
                    />
                    <span><strong>Clear borrower restriction</strong> — restore ${escapeHtml(d.borrower?.full_name || d.borrower_email)}'s standing to <span class="text-emerald-700 font-bold">Good</span></span>
                  </label>

                  <label class="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      id="resolve-restore-stock"
                      name="restore_item_stock"
                      checked
                      class="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316]"
                    />
                    <span><strong>Restore item to Good &amp; return stock</strong> — mark ${escapeHtml(d.item_id)} as usable and increment available quantity</span>
                  </label>
                </div>

                <div>
                  <label for="resolve-staff-notes" class="block text-xs font-bold text-slate-700 mb-1">Final Resolution Notes</label>
                  <textarea
                    id="resolve-staff-notes"
                    name="staff_notes"
                    rows="2"
                    placeholder="Record repair outcome, replacement agreement, or sign-off justification…"
                    class="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-[#F97316]"
                  ></textarea>
                </div>

                <div class="flex justify-end">
                  <button type="submit" class="btn-rai-primary px-5 py-2.5 rounded-xl text-xs sm:text-sm font-bold">
                    Finalize Dispute Resolution
                  </button>
                </div>
              </form>
            `
            : ''
        }
      </div>
    </article>
  `;
}

/* =========================================================================
 * VIEW 5: RAI AI ASSISTANT DRAWER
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
  const headerDot = document.getElementById('header-ai-dot');

  if (pill) {
    pill.innerHTML = isOffline
      ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-800">
          <span class="w-2 h-2 rounded-full bg-[#F59E0B]"></span>
          Offline · Local LLM Not Connected
        </span>`
      : `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-700">
          <span class="w-2 h-2 rounded-full bg-emerald-500 animate-soft-pulse"></span>
          Connected · Local RAI LLM
        </span>`;
  }

  if (banner) {
    banner.classList.toggle('hidden', !isOffline);
  }

  if (headerDot) {
    headerDot.className = isOffline
      ? 'w-2 h-2 rounded-full bg-amber-200 ring-2 ring-white/50'
      : 'w-2 h-2 rounded-full bg-emerald-300 ring-2 ring-white/70 animate-soft-pulse';
    headerDot.title = isOffline ? 'Local LLM offline / unconfigured' : 'Local LLM connected';
  }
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
        <p class="font-bold text-slate-900 mb-1">Sawasdee! I'm the RAI Lab AI Assistant.</p>
        <p class="leading-relaxed">
          Ask me about available sensors, bin locations, upcoming expiry dates, overdue loans, or open disputes. Pick a quick prompt below to start.
        </p>
      </div>
    </div>
  `;

  const thread = state.ai.messages
    .map((m) => {
      if (m.role === 'user') {
        return `
          <div class="flex justify-end">
            <div class="bg-[#F97316] text-white rounded-2xl rounded-tr-sm px-3.5 py-2.5 text-xs sm:text-sm shadow-sm max-w-[85%] leading-relaxed">
              ${formatSafeMultiline(m.text)}
            </div>
          </div>
        `;
      }
      return `
        <div class="flex items-start gap-2.5">
          <div class="w-7 h-7 rounded-lg ${
            m.offline ? 'bg-amber-100 text-amber-800' : 'bg-gradient-to-br from-[#F97316] to-[#F59E0B] text-white'
          } flex items-center justify-center shrink-0 mt-0.5">
            <i data-lucide="${m.offline ? 'wifi-off' : 'bot'}" class="w-4 h-4"></i>
          </div>
          <div class="bg-white border ${
            m.offline ? 'border-amber-200 bg-amber-50/40' : 'border-slate-200'
          } rounded-2xl rounded-tl-sm px-3.5 py-2.5 text-xs sm:text-sm text-slate-800 shadow-sm max-w-[85%] leading-relaxed">
            ${
              m.offline
                ? `<div class="text-[10px] font-extrabold uppercase tracking-wider text-amber-700 mb-1">Local LLM Offline</div>`
                : ''
            }
            <div>${formatSafeMultiline(m.text)}</div>
          </div>
        </div>
      `;
    })
    .join('');

  const typing = state.ai.isSending
    ? `
      <div class="flex items-start gap-2.5">
        <div class="w-7 h-7 rounded-lg bg-orange-100 text-[#EA580C] flex items-center justify-center shrink-0">
          <i data-lucide="bot" class="w-4 h-4"></i>
        </div>
        <div class="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1.5">
          <span class="typing-dot w-2 h-2 rounded-full bg-[#F97316]"></span>
          <span class="typing-dot w-2 h-2 rounded-full bg-[#F59E0B]"></span>
          <span class="typing-dot w-2 h-2 rounded-full bg-[#F97316]"></span>
        </div>
      </div>
    `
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
    if (res.offline) {
      state.ai.offlineDetected = true;
      renderAiDrawerStatus();
    } else {
      state.ai.offlineDetected = false;
      renderAiDrawerStatus();
    }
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
    state.ai.messages.push({
      role: 'assistant',
      text: `Request failed: ${msg}`,
      offline: true,
    });
    showToast(msg, 'error');
  } finally {
    state.ai.isSending = false;
    if (sendBtn) sendBtn.disabled = false;
    renderAiMessages();
  }
}

/* =========================================================================
 * Modal & Lightbox Utilities
 * ========================================================================= */

function closeModal(modalId) {
  const modal = document.getElementById(modalId);
  if (!modal) return;
  modal.classList.add('hidden');
  const anyStillOpen = document.querySelector('.rai-modal:not(.hidden)');
  const loginOpen = !document.getElementById('auth-login-overlay')?.classList.contains('hidden');
  if (!anyStillOpen && !loginOpen) {
    document.body.classList.remove('overflow-hidden');
  }
}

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

  const matched = getItemById(itemId);
  if (matched) {
    state.inventoryFilters.search = matched.item_id;
    state.inventoryFilters.category = 'all';
    state.inventoryFilters.status = 'all';
    setActiveTab('inventory');
    showToast(`QR matched: ${matched.name} (${matched.item_id})`, 'success', 3200);
    openBorrowModal(matched.item_id);
  } else {
    state.inventoryFilters.search = itemId;
    state.inventoryFilters.category = 'all';
    state.inventoryFilters.status = 'all';
    setActiveTab('inventory');
    showToast(`No exact SKU "${itemId}" found — filtered catalog by scanned text.`, 'warning', 4500);
  }
}

/* =========================================================================
 * Mutation Action Handlers (All invalidate cache with refresh=1)
 * ========================================================================= */

async function executeApprove(txId, photoUrl = '', triggerBtn = null) {
  if (!state.activeUser) {
    showToast('Select or sign in to a staff account first.', 'warning');
    return false;
  }

  setButtonLoading(triggerBtn, true, 'Approving…');
  try {
    const res = await approveBorrow({
      tx_id: txId,
      staff_email: state.activeUser.email,
      checkout_photo_url: photoUrl,
    });
    await loadDashboard({ refresh: true, silent: true });
    showToast(
      `Approved ${res.tx_id} — status Active (${res.remaining_qty} left in stock).${previewSuffix()}`,
      'success'
    );
    return true;
  } catch (err) {
    if (err?.authError) return false;
    showToast(err?.message || 'Approval failed.', 'error', 5500);
    return false;
  } finally {
    setButtonLoading(triggerBtn, false);
  }
}

/* =========================================================================
 * Global Event Delegation & Bindings
 * ========================================================================= */

function bindGlobalEvents() {
  // Graceful fallback for broken image thumbnails & Google avatars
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

  // Brand Logo -> Dashboard
  document.getElementById('btn-brand-home')?.addEventListener('click', () => setActiveTab('dashboard'));

  // Refresh button
  document.getElementById('btn-refresh')?.addEventListener('click', () => {
    if (!state.authConfig.loaded) {
      bootstrapApp();
    } else {
      loadDashboard({ refresh: true });
    }
  });

  // QR Scanner Modal buttons
  document.getElementById('btn-open-qr')?.addEventListener('click', () => {
    openQrModal(handleQrDecodedItem);
  });
  document.getElementById('btn-close-qr')?.addEventListener('click', () => closeQrModal());
  document.getElementById('qr-camera-select')?.addEventListener('change', (e) => {
    switchQrCamera(e.target.value);
  });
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

  // AI Drawer Triggers
  document.getElementById('btn-header-ai')?.addEventListener('click', openAiDrawer);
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

  // Enter submits AI chat (Shift+Enter inserts newline)
  document.getElementById('ai-chat-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('ai-chat-form')?.requestSubmit();
    }
  });

  // Lightbox Close
  document.getElementById('btn-close-lightbox')?.addEventListener('click', () => closeModal('modal-lightbox'));

  // Backdrop clicks on modals
  ['modal-qr-scanner', 'modal-borrow', 'modal-action', 'modal-lightbox'].forEach((id) => {
    document.getElementById(id)?.addEventListener('click', (e) => {
      if (e.target.id === id) {
        if (id === 'modal-qr-scanner') closeQrModal();
        else closeModal(id);
      }
    });
  });

  // Escape key closes modals, drawer, and dropdown
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (demoMenuOpen) {
      demoMenuOpen = false;
      renderAuthHeader();
      refreshIcons();
    }
    if (state.ai.isOpen) closeAiDrawer();
    if (!document.getElementById('modal-lightbox')?.classList.contains('hidden')) {
      closeModal('modal-lightbox');
      return;
    }
    if (!document.getElementById('modal-qr-scanner')?.classList.contains('hidden')) {
      closeQrModal();
      return;
    }
    if (!document.getElementById('modal-borrow')?.classList.contains('hidden')) {
      closeModal('modal-borrow');
      return;
    }
    if (!document.getElementById('modal-action')?.classList.contains('hidden')) {
      closeModal('modal-action');
    }
  });

  // Live search inputs (in-place list re-render preserves focus & cursor)
  document.addEventListener('input', (e) => {
    if (e.target.id === 'inventory-search-input') {
      state.inventoryFilters.search = e.target.value;
      renderInventoryGrid();
    } else if (e.target.id === 'loans-search-input') {
      state.loansFilters.search = e.target.value;
      renderLoansLedger();
    }
  });

  // Resolution radio change -> auto-toggle clear_standing on Wear & Tear
  document.addEventListener('change', (e) => {
    if (e.target.name === 'resolution' && e.target.closest('#form-resolve-dispute')) {
      const clearCheckbox = document.getElementById('resolve-clear-standing');
      if (clearCheckbox) {
        clearCheckbox.checked = e.target.value === 'Resolved - Wear & Tear';
      }
    }
  });

  // Delegated Click Handler across Document
  document.addEventListener('click', async (e) => {
    const target = e.target;

    // Close demo account switcher when clicking outside it
    if (demoMenuOpen && !target.closest('#auth-header-slot')) {
      demoMenuOpen = false;
      renderAuthHeader();
      refreshIcons();
    }

    // Demo switcher toggle
    if (target.closest('#btn-demo-switcher')) {
      demoMenuOpen = !demoMenuOpen;
      renderAuthHeader();
      refreshIcons();
      return;
    }

    // Switch demo user item
    const switchBtn = target.closest('[data-switch-user]');
    if (switchBtn) {
      const email = switchBtn.dataset.switchUser;
      const switched = switchDemoUser(email);
      demoMenuOpen = false;
      if (switched) {
        showToast(`Active account: ${switched.full_name} (${switched.role} · ${switched.standing})`, 'info', 3000);
        renderAll();
      }
      return;
    }

    // Google Sign Out (header button or dropdown footer)
    if (target.closest('[data-action="google-signout"]')) {
      handleSignOut();
      return;
    }

    // Primary Nav Tabs
    const tabBtn = target.closest('[data-tab]');
    if (tabBtn) {
      setActiveTab(tabBtn.dataset.tab);
      return;
    }

    // KPI Card Jump Navigation
    const kpiBtn = target.closest('[data-kpi-nav]');
    if (kpiBtn) {
      const [tab, filter] = kpiBtn.dataset.kpiNav.split(':');
      if (tab === 'inventory') {
        state.inventoryFilters.status = filter || 'all';
        state.inventoryFilters.category = 'all';
        state.inventoryFilters.search = '';
      } else if (tab === 'loans') {
        state.loansFilters.status = filter || 'all';
        state.loansFilters.search = '';
      } else if (tab === 'disputes') {
        state.disputesFilters.status = filter || 'all';
      }
      setActiveTab(tab);
      return;
    }

    // Actionable Alert Jump Button
    const alertBtn = target.closest('[data-alert-action]');
    if (alertBtn) {
      const actionType = alertBtn.dataset.alertAction;
      const targetId = alertBtn.dataset.alertTarget;
      if (actionType === 'goto_loan') {
        state.loansFilters.search = targetId;
        state.loansFilters.status = 'all';
        setActiveTab('loans');
      } else if (actionType === 'goto_pending') {
        state.loansFilters.status = 'Pending';
        state.loansFilters.search = '';
        setActiveTab('loans');
      } else if (actionType === 'goto_dispute') {
        state.disputesFilters.status = 'all';
        state.disputesFilters.selectedId = targetId;
        setActiveTab('disputes');
      } else if (actionType === 'goto_item') {
        state.inventoryFilters.search = targetId;
        state.inventoryFilters.status = 'all';
        state.inventoryFilters.category = 'all';
        setActiveTab('inventory');
      }
      return;
    }

    // Direct Dispute Link (from banners or loan rows)
    const gotoDisputeBtn = target.closest('[data-goto-dispute]');
    if (gotoDisputeBtn) {
      state.disputesFilters.status = 'all';
      state.disputesFilters.selectedId = gotoDisputeBtn.dataset.gotoDispute;
      setActiveTab('disputes');
      return;
    }

    // Open QR shortcut inside views
    if (target.closest('[data-action="open-qr"]')) {
      openQrModal(handleQrDecodedItem);
      return;
    }

    // Retry Sync
    if (target.closest('[data-action="retry-sync"]')) {
      if (!state.authConfig.loaded) {
        bootstrapApp();
      } else {
        loadDashboard({ refresh: true });
      }
      return;
    }

    // Reset Inventory Filters
    if (target.closest('[data-action="reset-inv-filters"]')) {
      state.inventoryFilters = { search: '', category: 'all', status: 'all' };
      renderMainView();
      return;
    }

    // Inventory Status Pills
    const invStatusBtn = target.closest('[data-inv-status]');
    if (invStatusBtn) {
      state.inventoryFilters.status = invStatusBtn.dataset.invStatus;
      renderMainView();
      return;
    }

    // Inventory Category Chips
    const invCatBtn = target.closest('[data-inv-category]');
    if (invCatBtn) {
      state.inventoryFilters.category = invCatBtn.dataset.invCategory;
      renderMainView();
      return;
    }

    // Open Borrow Request Modal
    const openBorrowBtn = target.closest('[data-open-borrow]');
    if (openBorrowBtn) {
      openBorrowModal(openBorrowBtn.dataset.openBorrow);
      return;
    }

    // Loans Scope Toggle (All vs Mine)
    const loansScopeBtn = target.closest('[data-loans-scope]');
    if (loansScopeBtn) {
      state.loansFilters.scope = loansScopeBtn.dataset.loansScope;
      renderMainView();
      return;
    }

    // Loans Status Filter Chips
    const loansStatusBtn = target.closest('[data-loans-status]');
    if (loansStatusBtn) {
      state.loansFilters.status = loansStatusBtn.dataset.loansStatus;
      renderMainView();
      return;
    }

    // Approve Loan (Staff)
    const approveBtn = target.closest('[data-approve-tx]');
    if (approveBtn) {
      const txId = approveBtn.dataset.approveTx;
      const loan = getEnrichedLoans().find((l) => l.tx_id === txId);
      if (!loan) return;
      if (loan.item?.requires_photo_proof && !loan.checkout_photo_url) {
        openApproveWithPhotoModal(txId);
      } else {
        await executeApprove(txId, loan.checkout_photo_url || '', approveBtn);
      }
      return;
    }

    // Open Return (Good) Modal
    const retGoodBtn = target.closest('[data-open-return-good]');
    if (retGoodBtn) {
      openReturnGoodModal(retGoodBtn.dataset.openReturnGood);
      return;
    }

    // Open Return (Damaged) Modal
    const retDmgBtn = target.closest('[data-open-return-damaged]');
    if (retDmgBtn) {
      openReturnDamagedModal(retDmgBtn.dataset.openReturnDamaged);
      return;
    }

    // Disputes Filter & Case Selection
    const disputeFilterBtn = target.closest('[data-dispute-filter]');
    if (disputeFilterBtn) {
      state.disputesFilters.status = disputeFilterBtn.dataset.disputeFilter;
      state.disputesFilters.selectedId = null;
      renderMainView();
      return;
    }

    const selectDisputeBtn = target.closest('[data-select-dispute]');
    if (selectDisputeBtn) {
      state.disputesFilters.selectedId = selectDisputeBtn.dataset.selectDispute;
      renderMainView();
      return;
    }

    // AI Quick Prompt Chip
    const aiPromptBtn = target.closest('[data-ai-prompt]');
    if (aiPromptBtn) {
      handleAiSubmit(aiPromptBtn.dataset.aiPrompt);
      return;
    }

    // Modal Close Button
    const closeModalBtn = target.closest('[data-close-modal]');
    if (closeModalBtn) {
      closeModal(closeModalBtn.dataset.closeModal);
      return;
    }

    // Lightbox Trigger
    const lbBtn = target.closest('[data-lightbox-src]');
    if (lbBtn) {
      openLightbox(lbBtn.dataset.lightboxSrc, lbBtn.dataset.lightboxOrig, lbBtn.dataset.lightboxCaption);
      return;
    }
  });

  // Delegated Form Submissions
  document.addEventListener('submit', async (e) => {
    const form = e.target;

    // 1. Submit Borrow Request
    if (form.id === 'form-borrow-request') {
      e.preventDefault();
      if (!state.activeUser) {
        showToast('Please select or sign in to an account first.', 'warning');
        return;
      }

      const itemId = form.dataset.itemId;
      const qty = Number(form.querySelector('#borrow-qty')?.value || 1);
      const dueDate = form.querySelector('#borrow-due-date')?.value || getDefaultDueDate();
      const photoUrl = form.querySelector('#borrow-photo-url')?.value?.trim() || '';
      const notes = form.querySelector('#borrow-notes')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      setButtonLoading(submitBtn, true, 'Submitting…');
      try {
        const res = await requestBorrow({
          borrower_email: state.activeUser.email,
          item_id: itemId,
          qty,
          due_date: dueDate,
          checkout_photo_url: photoUrl,
          notes,
        });
        closeModal('modal-borrow');
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Borrow request submitted (${res.tx_id} · ${res.status}).${previewSuffix()}`,
          'success',
          5000
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Could not submit borrow request.', 'error', 6000);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 2. Approve Loan with Checkout Photo
    if (form.id === 'form-approve-photo') {
      e.preventDefault();
      const txId = form.dataset.txId;
      const photoUrl = form.querySelector('#approve-photo-url')?.value?.trim() || '';
      if (!photoUrl) {
        showToast('Please upload a checkout photo or paste a valid photo URL first.', 'warning');
        return;
      }
      const submitBtn = form.querySelector('button[type="submit"]');
      const ok = await executeApprove(txId, photoUrl, submitBtn);
      if (ok) closeModal('modal-action');
      return;
    }

    // 3. Confirm Clean Return (Good)
    if (form.id === 'form-return-good') {
      e.preventDefault();
      const txId = form.dataset.txId;
      const photoUrl = form.querySelector('#retgood-photo-url')?.value?.trim() || '';
      const notes = form.querySelector('#retgood-notes')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      setButtonLoading(submitBtn, true, 'Logging Return…');
      try {
        const res = await returnItem({
          tx_id: txId,
          staff_email: state.activeUser.email,
          condition: 'Good',
          return_photo_url: photoUrl,
          notes,
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Loan ${res.tx_id} marked Returned (Stock now ${res.available_qty}).${previewSuffix()}`,
          'success'
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Return failed.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 4. Flag Damage / Return Damaged
    if (form.id === 'form-return-damaged') {
      e.preventDefault();
      const txId = form.dataset.txId;
      const severity = form.querySelector('input[name="severity"]:checked')?.value || 'Functional';
      const photoUrl = form.querySelector('#retdmg-photo-url')?.value?.trim() || '';
      const staffNotes = form.querySelector('#retdmg-staff-notes')?.value?.trim() || '';
      const notes = form.querySelector('#retdmg-notes')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      if (!staffNotes) {
        showToast('Please describe the damage in Staff Inspection Notes.', 'warning');
        return;
      }

      setButtonLoading(submitBtn, true, 'Opening Dispute…');
      try {
        const res = await returnItem({
          tx_id: txId,
          staff_email: state.activeUser.email,
          condition: 'Damaged',
          severity,
          return_photo_url: photoUrl,
          staff_notes: staffNotes,
          notes,
        });
        closeModal('modal-action');
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Damage flagged on ${res.tx_id}. Dispute ${res.dispute_id} opened & borrower restricted.${previewSuffix()}`,
          'warning',
          6000
        );
        if (res.dispute_id) {
          state.disputesFilters.status = 'all';
          state.disputesFilters.selectedId = res.dispute_id;
          setActiveTab('disputes');
        }
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Failed to flag damage.', 'error', 6000);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 5. Submit Student Dispute Statement
    if (form.id === 'form-dispute-statement') {
      e.preventDefault();
      const disputeId = form.dataset.disputeId;
      const statement = form.querySelector('#dispute-statement-input')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      if (!statement) {
        showToast('Please enter your statement before submitting.', 'warning');
        return;
      }

      setButtonLoading(submitBtn, true, 'Submitting…');
      try {
        const res = await submitDisputeStatement({
          dispute_id: disputeId,
          borrower_email: state.activeUser.email,
          student_statement: statement,
        });
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Statement submitted for ${res.dispute_id} — status is now "${res.status}".${previewSuffix()}`,
          'success'
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Could not submit statement.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
      return;
    }

    // 6. Staff Resolve Dispute
    if (form.id === 'form-resolve-dispute') {
      e.preventDefault();
      const disputeId = form.dataset.disputeId;
      const resolution =
        form.querySelector('input[name="resolution"]:checked')?.value || 'Resolved - Wear & Tear';
      const clearStanding = Boolean(form.querySelector('#resolve-clear-standing')?.checked);
      const restoreStock = Boolean(form.querySelector('#resolve-restore-stock')?.checked);
      const staffNotes = form.querySelector('#resolve-staff-notes')?.value?.trim() || '';
      const submitBtn = form.querySelector('button[type="submit"]');

      setButtonLoading(submitBtn, true, 'Resolving…');
      try {
        const res = await resolveDispute({
          dispute_id: disputeId,
          staff_email: state.activeUser.email,
          resolution,
          staff_notes: staffNotes,
          clear_standing: clearStanding,
          restore_item_stock: restoreStock,
        });
        await loadDashboard({ refresh: true, silent: true });
        showToast(
          `Dispute ${res.dispute_id} finalized as "${res.status}".${previewSuffix()}`,
          'success',
          5500
        );
      } catch (err) {
        if (err?.authError) return;
        showToast(err?.message || 'Failed to resolve dispute.', 'error', 5500);
      } finally {
        setButtonLoading(submitBtn, false);
      }
    }
  });
}

/* =========================================================================
 * Application Entrypoint
 * ========================================================================= */

function boot() {
  setAuthErrorHandler(handleSessionExpired);
  bindGlobalEvents();
  refreshIcons();
  bootstrapApp();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
