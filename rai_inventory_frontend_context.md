# RAI Inventory Web App — Frontend Specification & Context

> **Purpose of this document:** Provide complete architectural, API, schema, and UI context for building the responsive frontend dashboard in VS Code. The backend (Google Sheets + Google Apps Script Web App) is already deployed and verified.

---

## 1. Project Overview & Architecture

We are building a **free, mobile-responsive university department inventory web app** for a Robotics & AI (RAI) lab using a **Hybrid Static SPA + Google Apps Script API** architecture:

1. **Frontend (This Repo):** Static web application built locally in VS Code (tested via Live Server) and deployed to **GitHub Pages** or **Cloudflare Pages** (zero backend server required).
2. **Backend API (Already Live):** Google Apps Script (`Code.gs`) deployed as a Web App (`Execute as: Me`, `Who has access: Anyone`) attached to the master Google Sheet (`RAI Inventory Database (Demo)`).
3. **Database & File Storage (Already Live):** Normalized 7-tab Google Sheet + Google Drive folder for checkout/damage evidence photos.
4. **Local RAI LLM (Plugged in Last):** Optional department-hosted LLM bridged through Apps Script (`action: "ask_llm"`). The frontend must include the AI Assistant UI drawer and gracefully show an offline/unconfigured state when `public_config.llm_enabled === false` or `offline === true`.

### Handover-Safe Design Rule (CRITICAL)
The app is being developed on a personal Google/GitHub account first and will be transferred to a department account later via **Copy & Redeploy**.
* **Centralize all environment settings** in a single top-level `config.js` (or `CONFIG` object) containing `APPS_SCRIPT_URL`, `AUTH_MODE`, and `GOOGLE_CLIENT_ID`.
* Never hardcode the `/exec` URL, Sheet IDs, or folder IDs inside UI components.

---

## 2. Critical Google Apps Script `fetch()` & CORS Rules

Google Apps Script Web Apps have strict browser CORS behavior. **Follow these rules exactly or `POST` requests will fail in the browser:**

1. **POST `Content-Type` Header:**
   * **ALWAYS** send `POST` requests with `headers: { 'Content-Type': 'text/plain;charset=utf-8' }` and `body: JSON.stringify(payload)`.
   * **NEVER** use `application/json` — browsers trigger a CORS preflight `OPTIONS` request, which Google Apps Script does not support and will reject.
2. **Redirects:** Apps Script `/exec` URLs respond with an HTTP `302` redirect to `script.googleusercontent.com`. Keep `redirect: 'follow'` (browser `fetch` default).
3. **Cache Invalidation After Writes:** `GET ?action=dashboard` is cached for 60 seconds in Apps Script `CacheService`. Although `doPost` clears the cache on success, always fetch fresh state after any mutation using `GET ?action=dashboard&refresh=1`.

---

## 3. Complete Backend API Contract (`Code.gs`)

All endpoints return JSON with `{ "ok": true, ... }` on success or `{ "ok": false, "error": "Human-readable message" }` on failure.

### A. `GET` Endpoints

#### 1. Health Check
* **Request:** `GET ${APPS_SCRIPT_URL}?action=health`
* **Response:**
```json
{
  "ok": true,
  "service": "RAI Inventory API",
  "timestamp": "2026-12-07 15:30:00"
}
```

#### 2. Full Dashboard Snapshot
* **Request:** `GET ${APPS_SCRIPT_URL}?action=dashboard` (append `&refresh=1` to bypass cache)
* **Response:**
```json
{
  "ok": true,
  "generated_at": "2026-12-07 15:30:00",
  "kpis": {
    "total_items": 10,
    "active_loans": 1,
    "overdue_loans": 1,
    "pending_requests": 1,
    "open_disputes": 1,
    "expiring_soon": 2,
    "expired_items": 1
  },
  "inventory": [ /* rows from Inventory tab */ ],
  "users": [ /* rows from Users tab */ ],
  "borrow_logs": [ /* rows from Borrow_Logs tab */ ],
  "disputes": [ /* rows from Disputes tab */ ],
  "public_config": {
    "allowed_email_domain": "rai.edu",
    "default_loan_days": 7,
    "llm_enabled": false
  }
}
```

### B. `POST` Endpoints
All `POST` requests go to `${APPS_SCRIPT_URL}` with `Content-Type: text/plain;charset=utf-8` and a JSON string body containing `"action"`. Write actions are concurrency-protected server-side with `LockService`.

| `action` | Request Body Fields | Success Response | Side Effects & Rules |
|---|---|---|---|
| `request_borrow` | `borrower_email`, `item_id`, `qty` (int > 0), `due_date` (optional `YYYY-MM-DD`), `checkout_photo_url` (optional), `notes` (optional) | `{ ok: true, tx_id, status: "Pending" }` | Blocks if user `standing !== "Good"`, item expired, or `available_qty < qty`. Does **not** decrement stock until approved. |
| `approve_borrow` | `tx_id`, `staff_email`, `checkout_photo_url` (optional unless required & missing) | `{ ok: true, tx_id, status: "Active", remaining_qty }` | Requires `Admin`, `Lab_Staff`, or `TA`. Blocks if `requires_photo_proof` is `TRUE` and no photo URL exists. Atomically decrements `available_qty`. |
| `return_item` (Good) | `tx_id`, `staff_email`, `condition: "Good"`, `return_photo_url` (optional), `notes` (optional) | `{ ok: true, tx_id, status: "Returned", available_qty }` | Requires staff role. Only valid for `Active` or `Overdue` loans. Restores `available_qty`. |
| `return_item` (Damaged) | `tx_id`, `staff_email`, `condition: "Damaged"`, `severity` (`"Minor"` \| `"Functional"` \| `"Total Loss"`), `return_photo_url` (optional), `staff_notes`, `notes` | `{ ok: true, tx_id, status: "Disputed", dispute_id }` | Requires staff role. Sets loan to `Disputed`, sets item `condition_status` to `Maintenance`, sets borrower `standing` to `Restricted`, and creates a `Disputes` row in `"Evidence Requested"` status. |
| `submit_dispute_statement` | `dispute_id`, `borrower_email`, `student_statement` | `{ ok: true, dispute_id, status: "Under Review" }` | Only the borrower listed on the dispute can submit. Moves dispute to `"Under Review"`. |
| `resolve_dispute` | `dispute_id`, `staff_email`, `resolution` (`"Resolved - Wear & Tear"` \| `"Resolved - Liable"`), `staff_notes` (optional), `clear_standing` (bool, optional), `restore_item_stock` (bool, optional) | `{ ok: true, dispute_id, status: resolution }` | Requires staff role. Auto-restores borrower `standing` to `"Good"` if `"Resolved - Wear & Tear"` or `clear_standing === true`. Restores item to `"Good"` + adds stock back if `restore_item_stock === true`. |
| `upload_photo` | `base64_data` (data URL or raw base64), `mime_type` (e.g. `"image/jpeg"`), `file_name` | `{ ok: true, photo_url }` | Saves photo to Google Drive folder configured in `Config` tab (`DRIVE_EVIDENCE_FOLDER_ID`) with public view link. Returns error if folder ID is still placeholder. |
| `ask_llm` | `question` | `{ ok: true, offline: bool, answer: string }` | Sends live inventory snapshot + question to configured local LLM gateway. Returns `{ ok: true, offline: true, answer: "..." }` cleanly when offline/unconfigured. |

---

## 4. Relational Database Schema (Google Sheet Tabs)

### `Inventory`
* `item_id` (PK, e.g., `RAI-MCU-001`)
* `name`, `category`, `tracking_type` (`Serialized` | `Consumable`)
* `total_qty`, `available_qty`, `low_stock_threshold`, `unit_cost`
* `location_bin`, `condition_status` (`Good` | `Maintenance` | `Expired - Do Not Issue`)
* `expiry_date` (`YYYY-MM-DD` or empty string)
* `photo_url`, `requires_photo_proof` (`TRUE` / `FALSE` or boolean)

### `Users`
* `email` (PK)
* `full_name`, `student_or_staff_id` (handle gracefully if column name varies)
* `role`: `Admin` | `Lab_Staff` | `TA` | `Student`
* `standing`: `Good` | `Restricted` | `Suspended`

### `Borrow_Logs`
* `tx_id` (PK, e.g., `TX-2026-001`)
* `item_id` (FK → `Inventory`), `borrower_email` (FK → `Users`), `approved_by` (FK → `Users`)
* `qty`, `checkout_time`, `due_date`, `return_time`
* `status`: `Pending` | `Active` | `Returned` | `Overdue` | `Disputed`
* `checkout_photo_url`, `return_photo_url`, `notes`

### `Disputes`
* `dispute_id` (PK, e.g., `DSP-2026-001`)
* `tx_id` (FK → `Borrow_Logs`), `item_id` (FK → `Inventory`), `borrower_email` (FK → `Users`), `reported_by` (FK → `Users`)
* `opened_at`, `severity` (`Minor` | `Functional` | `Total Loss`)
* `evidence_urls`, `student_statement`, `staff_notes`
* `status`: `Open` | `Evidence Requested` | `Under Review` | `Resolved - Wear & Tear` | `Resolved - Liable`
* `resolution_date`

*(Backend-only tabs: `Audit_Trail`, `Alert_Log`, `Config` — managed by Apps Script.)*

---

## 5. Authentication Strategy (Demo Mode First, Google OAuth Ready)

We have **not** created the Google Cloud OAuth Client ID yet (that is Step 4). Design authentication in two clean modes controlled by `CONFIG.AUTH_MODE`:

1. **`"demo"` mode (Active Now):**
   * Populate a sleek **"Active Demo Account" switcher** in the top bar directly from the `users` array returned by `?action=dashboard`.
   * Switching users immediately updates the UI's role permissions (e.g., switching between `Student`, `Restricted` Student, `TA`, `Lab_Staff`, and `Admin`) so every workflow can be tested end-to-end without waiting on OAuth setup.
2. **`"google_oauth"` mode (Drop-In Ready for Step 4):**
   * Scaffold a dedicated `auth.js` hook for Google Identity Services (`google.accounts.id`) using `CONFIG.GOOGLE_CLIENT_ID`, decoding the JWT credential, verifying the domain against `public_config.allowed_email_domain`, and matching the email against the `Users` roster.

---

## 6. Functional & UI Requirements

Build a clean, modern, mobile-first web application suitable for an engineering/robotics lab (usable on phones while walking around lab shelves and on desktop for lab staff).

### Core Views / Navigation Tabs
1. **Dashboard (Overview & Analytics)**
   * **KPI Strip:** Total Items, Active Loans, Overdue Loans, Pending Approvals, Open Disputes, Expiring Soon (≤30 days), Expired Items.
   * **Interactive Charts (Chart.js):**
     * Stock Availability vs. Checked-Out by Category (bar chart).
     * Loan Status Breakdown (doughnut/pie chart).
   * **Actionable Alerts Panel:** Surface overdue loans, pending approval count, and items expiring within 30 days / 7 days / already expired (highlighted by urgency).
2. **Inventory Catalog & Borrow Flow**
   * Real-time search (by `name`, `item_id`, `location_bin`), category filter chips, status filter (Available / Low Stock / Expiring / Expired).
   * **QR Code Scanner Modal (`html5-qrcode`):** Scan printed `item_id` QR labels using phone/laptop camera to immediately locate an item or open its Borrow modal.
   * **Borrow Request Modal:**
     * Show availability, bin location, expiry badge, and whether `requires_photo_proof` is true.
     * Auto-disable borrowing with a clear explanation if: item is expired, `available_qty <= 0`, or active user `standing !== "Good"`.
     * Default `due_date` to today + `public_config.default_loan_days`.
     * Support photo capture/upload (compress image client-side via `<canvas>` to max 1024px JPEG @ 0.7 quality, call `upload_photo`, attach returned `photo_url` — gracefully allow skipping/URL fallback if Drive folder ID isn't configured yet during demo).
3. **Borrow & Return Manager (Role-Aware)**
   * **Student View ("My Loans"):** Filter `borrow_logs` to current user's email; show status badges, due-date countdown/overdue badge, checkout/return photo links, and quick link to any associated dispute.
   * **Staff / TA / Admin View ("Lab Operations"):**
     * **Pending Queue:** One-click **Approve** (prompts for checkout photo if `requires_photo_proof` is true and missing).
     * **Active & Overdue Loans:**
       * **Return (Good)** button → calls `return_item` with `condition: "Good"`.
       * **Flag Damage / Return Damaged** modal → pick `severity`, upload/attach return evidence photo, enter `staff_notes` → calls `return_item` with `condition: "Damaged"`.
     * Full searchable transaction ledger with status filters.
4. **Damage Dispute Control**
   * Displays all disputes (for Staff/Admin/TA) or only own disputes (for Students).
   * **Case Detail View:**
     * Side-by-side **Before (Checkout)** vs. **After (Return/Evidence)** photo comparison (join `dispute.tx_id` to `borrow_logs` to fetch `checkout_photo_url`).
     * Full timeline info: severity, staff notes, student statement, current status.
   * **Student Action:** Rebuttal / statement submission form when the logged-in user is `dispute.borrower_email` and dispute is not yet resolved (`submit_dispute_statement`).
   * **Staff Action:** Resolution panel (`resolve_dispute`) choosing `Resolved - Wear & Tear` vs. `Resolved - Liable`, plus checkboxes for `clear_standing` and `restore_item_stock`, and resolution notes.
5. **RAI AI Assistant Drawer**
   * Floating button or header button opening a slide-over chat panel connected to `action: "ask_llm"`.
   * Suggested quick-prompt chips (e.g., *"Which sensors are available right now?"*, *"What items expire this month?"*).
   * Displays a clean **"Offline / Local LLM Not Connected"** indicator whenever `public_config.llm_enabled === false` or response has `offline: true`, while keeping the rest of the app 100% functional.

---

## 7. Recommended Tech Stack & File Structure

Prefer a **zero-build static architecture** so it runs immediately via VS Code Live Server and deploys directly to GitHub Pages without build pipelines:

* **Styling:** Tailwind CSS (CDN) + subtle custom CSS for transitions/scrollbars.
* **Logic:** Clean modular Vanilla ES6 JavaScript (or Alpine.js via CDN).
* **Charts:** Chart.js (CDN).
* **QR Scanning:** `html5-qrcode` (CDN).
* **Icons:** Lucide Icons (CDN).

```text
rai-inventory-web/
├── index.html               # Single-page shell, modals, AI drawer, CDN imports
├── css/
│   └── styles.css           # Custom polish, toast animations, print/mobile tweaks
├── js/
│   ├── config.js            # Single handover config (APPS_SCRIPT_URL, AUTH_MODE, GOOGLE_CLIENT_ID)
│   ├── api.js               # Fetch wrapper (enforcing text/plain POST), image compressor
│   ├── auth.js              # Demo role switcher + ready-to-enable Google OAuth hook
│   ├── state.js             # Central client store, helper joins (tx -> item/user), date/expiry math
│   ├── charts.js            # Chart.js renderers & clean destroy/re-render lifecycle
│   ├── qr.js                # html5-qrcode scanner modal controller
│   └── app.js               # UI rendering, event delegation, modals, toasts, XSS sanitization
└── RAI_INVENTORY_CONTEXT.md # This context file
```

---

## 8. Pre-Seeded Mock Scenarios to Verify Against

The live Google Sheet is pre-populated with test rows anchored around `2026-12-07`. Verify the UI renders and handles all of these correctly:
* **Due Tomorrow (24h alert):** `TX-2026-001` (`RAI-MCU-001`, Raspberry Pi 5).
* **Overdue Loan:** `TX-2026-002` (`RAI-SEN-001`, RPLIDAR C1).
* **Pending Approval:** `TX-2026-005` (`RAI-SEN-002`, HuskyLens) — test approving as Staff/Admin/TA.
* **Open Damage Dispute + Borrowing Block:** `TX-2026-003` (`RAI-ACT-001`, Servo Kit) linked to `DSP-2026-001`, borrower `ton.p@rai.edu` has `standing: "Restricted"` — verify borrowing is blocked for `ton.p@rai.edu` until dispute is resolved.
* **Closed Dispute History:** `DSP-2026-002` (`TX-2026-000`) resolved as `Resolved - Wear & Tear`.
* **Expiry States:**
  * `RAI-PWR-001` (4S LiPo) — expires in ~18 days (30-day warning).
  * `RAI-CON-001` (Solder Paste) — expires in ~5 days (7-day urgent warning).
  * `RAI-CON-002` (Thermal Paste) — already expired (`available_qty = 0`), borrow button must be disabled.

---

## 9. Security & Engineering Guardrails

* **XSS Prevention:** Escape all untrusted strings (`name`, `notes`, `student_statement`, `staff_notes`, LLM responses) using a dedicated `escapeHtml()` helper before injecting into `innerHTML`.
* **No Silent Failures:** Always show loading spinners during API calls (Apps Script takes ~1–3s per request) and display clear success/error toast messages using the backend's `error` string.
* **Drive Photo URL Rendering:** Note that `DriveApp` `file.getUrl()` returns a Google Drive preview link (`https://drive.google.com/file/d/<ID>/view...`). Extract `<ID>` to render thumbnails cleanly (e.g., `https://drive.google.com/thumbnail?id=<ID>&sz=w800`) while keeping the original link clickable in a new tab.
* **Metric Units:** Keep all physical dimensions, weights, or technical labels in metric units.