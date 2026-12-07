/**
 * RAI Inventory Web App — Centralized Handover Configuration
 * ---------------------------------------------------------------------------
 * HANDOVER-SAFE RULE:
 * All deployment-specific settings live exclusively in this file.
 * Never hardcode the Google Apps Script /exec URL, Sheet IDs, or Drive
 * Folder IDs inside UI or API modules.
 *
 * When transferring to a department Google/GitHub account:
 *  1. Paste the newly deployed Google Apps Script Web App `/exec` URL below.
 *  2. (Step 4) Add your Google Cloud OAuth Client ID and switch AUTH_MODE
 *     from 'demo' to 'google_oauth'.
 */

export const CONFIG = Object.freeze({
  /**
   * Paste your deployed Google Apps Script Web App URL here
   * Format: https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
   */
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzdZZH_Jr-EAAXErJcooau7kiNi139CtAT_mXNaeIsK_upbCWebsRvCsCL5PELoMPcY/exec',

  /**
   * Authentication mode:
   *  - 'demo'         : Role-switcher dropdown populated from the Users tab
   *  - 'google_oauth' : Google Identity Services sign-in (requires GOOGLE_CLIENT_ID)
   */
  AUTH_MODE: 'demo',

  /**
   * Google Cloud OAuth 2.0 Web Client ID (used when AUTH_MODE === 'google_oauth')
   * Format: 1234567890-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com
   */
  GOOGLE_CLIENT_ID: '',

  /**
   * Branding & UI settings
   */
  APP_NAME: 'RAI Lab Inventory',
  DEPARTMENT_NAME: 'KMITL Robotics & AI',
  LOGO_PATH: 'assets/rai_logo.png',

  /**
   * Network & media settings
   */
  REQUEST_TIMEOUT_MS: 25000,
  IMAGE_MAX_DIMENSION_PX: 1024,
  IMAGE_JPEG_QUALITY: 0.7,
});

/**
 * Returns true if APPS_SCRIPT_URL has been replaced with a valid Google Apps Script URL.
 */
export function isAppsScriptConfigured() {
  const url = (CONFIG.APPS_SCRIPT_URL || '').trim();
  if (!url) return false;
  if (url.includes('PASTE_YOUR_') || url.includes('YOUR_')) return false;
  return /^https:\/\/script\.google\.com\/macros\/(s|u\/\d+\/s)\/.+\/exec(\?.*)?$/i.test(url) ||
    /^https:\/\/script\.google\.com\/.+\/exec$/i.test(url);
}
