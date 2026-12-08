/**
 * RAI Inventory Web App — Authentication Module (GIS + Runtime Demo Mode)
 * ---------------------------------------------------------------------------
 * Driven dynamically by the Google Sheet `Config` tab via `?action=auth_config`:
 *  - require_auth        : Gates app behind Google Identity Services login overlay
 *  - demo_mode           : Enables/hides the header Demo Account Switcher
 *  - google_client_id    : OAuth 2.0 Web Client ID passed to google.accounts.id
 *  - allowed_email_domain: Displayed as domain guidance on the login card
 */

import { state, getUserByEmail, getUserIdField, parseBool } from './state.js';
import { ID_TOKEN_STORAGE_KEY, getStoredIdToken } from './api.js';

const DEMO_STORAGE_KEY = 'rai_demo_user_email';
const AUTH_USER_STORAGE_KEY = 'rai_auth_user';

let initializedClientId = null;
let activeCredentialCallback = null;
let activeErrorCallback = null;

/* =========================================================================
 * JWT Utility (UTF-8 safe base64url decoder for Google ID Tokens)
 * ========================================================================= */

export function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') {
    throw new Error('Missing JWT credential token.');
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT credential.');
  }
  const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  const jsonText = new TextDecoder('utf-8').decode(bytes);
  return JSON.parse(jsonText);
}

/* =========================================================================
 * Runtime Auth Config & Session Storage Helpers
 * ========================================================================= */

export function applyAuthConfig(cfg = {}) {
  const requireAuth = parseBool(cfg.require_auth);
  const demoMode = cfg.demo_mode !== undefined ? parseBool(cfg.demo_mode) : true;
  const googleClientId = String(cfg.google_client_id || '').trim();
  const allowedDomain = String(cfg.allowed_email_domain || '').trim();

  state.authConfig = {
    loaded: true,
    require_auth: requireAuth,
    demo_mode: demoMode,
    google_client_id: googleClientId,
    allowed_email_domain: allowedDomain,
  };

  if (allowedDomain) {
    state.public_config.allowed_email_domain = allowedDomain;
  }

  return state.authConfig;
}

export function saveIdToken(token) {
  try {
    sessionStorage.setItem(ID_TOKEN_STORAGE_KEY, String(token || ''));
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

export function hasStoredIdToken() {
  return Boolean(getStoredIdToken());
}

export function saveCachedAuthUser(user) {
  try {
    if (user) {
      sessionStorage.setItem(AUTH_USER_STORAGE_KEY, JSON.stringify(user));
    } else {
      sessionStorage.removeItem(AUTH_USER_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function readCachedAuthUser() {
  try {
    const raw = sessionStorage.getItem(AUTH_USER_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function clearAuthSession() {
  try {
    sessionStorage.clear();
  } catch {
    try {
      sessionStorage.removeItem(ID_TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(AUTH_USER_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
  state.authUser = null;
  state.activeUser = null;
}

/**
 * Extracts and normalizes the authenticated user returned by `verify_session`,
 * merging Google profile details (picture/name) from the ID token JWT.
 */
export function setAuthUserFromVerification(res, idToken) {
  let jwt = {};
  try {
    if (idToken) jwt = decodeJwtPayload(idToken) || {};
  } catch {
    jwt = {};
  }

  const rawUser = res?.auth_user || res?.user || {};
  const email = String(rawUser.email || res?.email || jwt.email || '').trim();
  const fullName = String(
    rawUser.full_name || rawUser.name || res?.full_name || res?.name || jwt.name || email
  ).trim();

  const normalized = {
    ...rawUser,
    email,
    full_name: fullName,
    student_or_staff_id: String(getUserIdField(rawUser) || '').trim(),
    role: String(rawUser.role || res?.role || 'Student').trim(),
    standing: String(rawUser.standing || res?.standing || 'Good').trim(),
    picture: String(rawUser.picture || res?.picture || jwt.picture || '').trim(),
  };

  state.authUser = normalized;
  saveCachedAuthUser(normalized);

  if (!state.authConfig.demo_mode) {
    state.activeUser = normalized;
  }

  return normalized;
}

/**
 * Restores cached Google user metadata on reload while a stored id_token exists.
 */
export function hydrateAuthUserFromSession() {
  const token = getStoredIdToken();
  if (!token) {
    state.authUser = null;
    return null;
  }

  const cached = readCachedAuthUser();
  if (cached?.email) {
    state.authUser = cached;
    return cached;
  }

  try {
    const jwt = decodeJwtPayload(token);
    if (jwt?.email) {
      const hydrated = {
        email: String(jwt.email).trim(),
        full_name: String(jwt.name || jwt.email).trim(),
        student_or_staff_id: '',
        role: 'Student',
        standing: 'Good',
        picture: String(jwt.picture || '').trim(),
      };
      state.authUser = hydrated;
      saveCachedAuthUser(hydrated);
      return hydrated;
    }
  } catch {
    // Let backend verify_session / get_dashboard reject malformed token
  }
  return null;
}

/* =========================================================================
 * Active Persona Resolution (Demo Mode vs. Locked Authenticated User)
 * ========================================================================= */

/**
 * Resolves `state.activeUser` after dashboard data & Users roster are loaded.
 *  - When `demo_mode` is false: strictly locked to `state.authUser`.
 *  - When `demo_mode` is true : allows selecting any account from `state.users`.
 */
export function initializeAuth() {
  if (!state.authConfig.demo_mode) {
    if (state.authUser?.email) {
      const matched = getUserByEmail(state.authUser.email);
      state.activeUser = matched
        ? { ...matched, ...state.authUser, standing: matched.standing || state.authUser.standing, role: matched.role || state.authUser.role }
        : state.authUser;
      saveCachedAuthUser(state.activeUser);
    } else {
      state.activeUser = null;
    }
    return state.activeUser;
  }

  // Demo mode enabled: restore saved demo persona, else prefer signed-in user in roster, else first staff/user
  let savedEmail = '';
  try {
    savedEmail = localStorage.getItem(DEMO_STORAGE_KEY) || '';
  } catch {
    savedEmail = '';
  }

  let chosen = savedEmail ? getUserByEmail(savedEmail) : null;

  if (!chosen && state.authUser?.email) {
    chosen = getUserByEmail(state.authUser.email);
  }

  if (!chosen && state.users.length > 0) {
    chosen =
      state.users.find((u) => u.role === 'Lab_Staff' || u.role === 'Admin') ||
      state.users[0];
  }

  if (!chosen && state.authUser) {
    chosen = state.authUser;
  }

  state.activeUser = chosen || null;
  if (chosen) {
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, chosen.email);
    } catch {
      // Ignore storage errors
    }
  }
  return state.activeUser;
}

/**
 * Switches active demo account (only permitted when runtime `demo_mode` is true).
 */
export function switchDemoUser(email) {
  if (!state.authConfig.demo_mode) return null;
  const user = getUserByEmail(email);
  if (!user) return null;

  state.activeUser = {
    ...user,
    picture:
      state.authUser && user.email.toLowerCase() === state.authUser.email.toLowerCase()
        ? state.authUser.picture || ''
        : '',
  };
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, user.email);
  } catch {
    // Ignore storage errors
  }
  return state.activeUser;
}

/* =========================================================================
 * Google Identity Services (GIS) Integration
 * ========================================================================= */

function waitForGisLibrary(timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }

    let settled = false;
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearInterval(pollId);
      clearTimeout(timerId);
      if (err) reject(err);
      else resolve();
    };

    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => {
        if (window.google?.accounts?.id) finish();
      }, { once: true });
      existing.addEventListener('error', () => {
        finish(new Error('Failed to load Google Sign-In script. Check your internet connection.'));
      }, { once: true });
    } else {
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.onload = () => {
        if (window.google?.accounts?.id) finish();
      };
      script.onerror = () => {
        finish(new Error('Failed to load Google Identity Services SDK.'));
      };
      document.head.appendChild(script);
    }

    const pollId = setInterval(() => {
      if (window.google?.accounts?.id) {
        finish();
      }
    }, 80);

    const timerId = setTimeout(() => {
      finish(new Error('Google Sign-In library timed out while loading. Please refresh the page.'));
    }, timeoutMs);
  });
}

/**
 * Initializes Google Identity Services with `clientId` from `auth_config` and
 * renders the Google Sign-In button into `containerEl`.
 */
export async function renderGoogleLoginButton(containerEl, { clientId, onCredential, onError } = {}) {
  const cleanClientId = String(clientId || state.authConfig.google_client_id || '').trim();
  if (!cleanClientId) {
    onError?.(
      new Error('Google Sign-In is enabled on the backend, but GOOGLE_CLIENT_ID is missing in the Sheet Config tab.')
    );
    return;
  }

  activeCredentialCallback = onCredential || null;
  activeErrorCallback = onError || null;

  try {
    await waitForGisLibrary();

    if (initializedClientId !== cleanClientId) {
      window.google.accounts.id.initialize({
        client_id: cleanClientId,
        callback: (response) => {
          if (!response?.credential) {
            activeErrorCallback?.(new Error('Google Sign-In did not return a valid credential.'));
            return;
          }
          activeCredentialCallback?.(response.credential);
        },
        auto_select: false,
        cancel_on_tap_outside: true,
      });
      initializedClientId = cleanClientId;
    }

    if (containerEl) {
      containerEl.innerHTML = '';
      const width = Math.min(320, Math.max(240, containerEl.clientWidth || 280));
      window.google.accounts.id.renderButton(containerEl, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        logo_alignment: 'left',
        width,
      });
    }
  } catch (err) {
    onError?.(err);
  }
}

export function disableGoogleAutoSelect() {
  if (window.google?.accounts?.id) {
    try {
      window.google.accounts.id.disableAutoSelect();
    } catch {
      // Ignore GIS cleanup errors
    }
  }
}

/**
 * Signs out of Google Identity Services, clears sessionStorage, and resets auth state.
 */
export function signOut() {
  disableGoogleAutoSelect();
  clearAuthSession();
}

/* =========================================================================
 * UI Badge Metadata Helpers
 * ========================================================================= */

export function getRoleBadgeClasses(role) {
  switch (role) {
    case 'Admin':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'Lab_Staff':
      return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'TA':
      return 'bg-sky-100 text-sky-800 border-sky-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function getStandingBadgeClasses(standing) {
  switch (standing) {
    case 'Good':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Restricted':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'Suspended':
      return 'bg-rose-100 text-rose-800 border-rose-300';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}
