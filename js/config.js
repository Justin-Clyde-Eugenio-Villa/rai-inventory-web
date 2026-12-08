/**
 * RAI Inventory Web App — Centralized Handover Configuration
 * ---------------------------------------------------------------------------
 * HANDOVER-SAFE RULE:
 * All deployment-specific settings live exclusively in this file.
 * Never hardcode the Google Apps Script /exec URL, Sheet IDs, or Drive
 * Folder IDs inside UI or API modules.
 *
 * Authentication settings (require_auth, demo_mode, google_client_id,
 * allowed_email_domain) are managed in the Google Sheet `Config` tab and
 * fetched dynamically at startup via `?action=auth_config`.
 */

export const CONFIG = Object.freeze({
  /**
   * Deployed Google Apps Script Web App URL
   * Format: https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec
   */
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbzdZZH_Jr-EAAXErJcooau7kiNi139CtAT_mXNaeIsK_upbCWebsRvCsCL5PELoMPcY/exec',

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
