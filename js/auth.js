/**
 * RAI Inventory Web App — Authentication Module
 * ---------------------------------------------------------------------------
 * Supports two clean modes controlled by CONFIG.AUTH_MODE:
 *  1. 'demo'         : Instant role switcher populated from the Users tab.
 *  2. 'google_oauth' : Drop-in Google Identity Services (GIS) JWT auth hook,
 *                      verifying domain against public_config.allowed_email_domain
 *                      and matching against the Users roster.
 */

import { CONFIG } from './config.js';
import { state, getUserByEmail } from './state.js';

const DEMO_STORAGE_KEY = 'rai_demo_user_email';
const OAUTH_STORAGE_KEY = 'rai_oauth_session';

let gisInitialized = false;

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
 * Session Initialization
 * ========================================================================= */

/**
 * Resolves the initial active user after the dashboard Users roster is loaded.
 */
export function initializeAuth() {
  if (CONFIG.AUTH_MODE === 'google_oauth') {
    const saved = readOAuthSession();
    if (saved?.email) {
      const matched = getUserByEmail(saved.email);
      if (matched) {
        state.activeUser = { ...matched, picture: saved.picture || '' };
        return state.activeUser;
      }
    }
    state.activeUser = null;
    return null;
  }

  // Demo mode: restore previously picked demo user, else pick first Staff/Admin or first user
  const savedEmail = localStorage.getItem(DEMO_STORAGE_KEY);
  let chosen = savedEmail ? getUserByEmail(savedEmail) : null;

  if (!chosen && state.users.length > 0) {
    chosen =
      state.users.find((u) => u.role === 'Lab_Staff' || u.role === 'Admin') ||
      state.users[0];
  }

  state.activeUser = chosen || null;
  if (chosen) {
    localStorage.setItem(DEMO_STORAGE_KEY, chosen.email);
  }
  return state.activeUser;
}

/**
 * Switches active demo account (only in 'demo' mode).
 */
export function switchDemoUser(email) {
  if (CONFIG.AUTH_MODE !== 'demo') return null;
  const user = getUserByEmail(email);
  if (!user) return null;
  state.activeUser = user;
  localStorage.setItem(DEMO_STORAGE_KEY, user.email);
  return user;
}

/* =========================================================================
 * Google Identity Services (Drop-In Ready for Step 4)
 * ========================================================================= */

function readOAuthSession() {
  try {
    const raw = sessionStorage.getItem(OAUTH_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function saveOAuthSession(session) {
  try {
    sessionStorage.setItem(OAUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore private browsing storage restrictions
  }
}

function clearOAuthSession() {
  try {
    sessionStorage.removeItem(OAUTH_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

function loadGisScript() {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) {
      resolve();
      return;
    }
    const existing = document.querySelector('script[src*="accounts.google.com/gsi/client"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Sign-In script.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load Google Identity Services SDK.'));
    document.head.appendChild(script);
  });
}

/**
 * Mounts Google Sign-In button into containerEl when AUTH_MODE === 'google_oauth'.
 */
export async function mountGoogleSignIn(containerEl, { onAuthenticated, onError } = {}) {
  if (CONFIG.AUTH_MODE !== 'google_oauth') return;
  if (!CONFIG.GOOGLE_CLIENT_ID || CONFIG.GOOGLE_CLIENT_ID.includes('YOUR_')) {
    onError?.(new Error('GOOGLE_CLIENT_ID is not configured in js/config.js yet.'));
    return;
  }

  try {
    await loadGisScript();
    if (!window.google?.accounts?.id) {
      throw new Error('Google Identity Services unavailable.');
    }

    if (!gisInitialized) {
      window.google.accounts.id.initialize({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        callback: (response) => {
          try {
            const payload = decodeJwtPayload(response.credential);
            const email = String(payload.email || '').trim().toLowerCase();
            if (!email || !payload.email_verified) {
              throw new Error('Google account email is missing or unverified.');
            }

            const allowedDomain = String(state.public_config?.allowed_email_domain || '').trim().toLowerCase();
            if (allowedDomain && !email.endsWith(`@${allowedDomain}`)) {
              throw new Error(`Please sign in with your @${allowedDomain} department email.`);
            }

            const matchedUser = getUserByEmail(email);
            if (!matchedUser) {
              throw new Error(
                `Account ${email} is not registered in the RAI Inventory Users tab. Contact lab staff.`
              );
            }

            const enrichedUser = {
              ...matchedUser,
              picture: payload.picture || '',
            };
            state.activeUser = enrichedUser;
            saveOAuthSession({ email: matchedUser.email, picture: payload.picture || '' });
            onAuthenticated?.(enrichedUser);
          } catch (err) {
            onError?.(err);
          }
        },
        auto_select: false,
      });
      gisInitialized = true;
    }

    if (containerEl) {
      containerEl.innerHTML = '';
      window.google.accounts.id.renderButton(containerEl, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        text: 'signin_with',
        width: 260,
      });
    }
  } catch (err) {
    onError?.(err);
  }
}

export function signOut() {
  clearOAuthSession();
  state.activeUser = null;
  if (window.google?.accounts?.id) {
    try {
      window.google.accounts.id.disableAutoSelect();
    } catch {
      // Ignore GIS cleanup errors
    }
  }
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
