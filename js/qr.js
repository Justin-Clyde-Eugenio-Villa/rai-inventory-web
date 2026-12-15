/**
 * RAI Inventory Web App — QR Code Scanner Controller (`html5-qrcode`)
 * ---------------------------------------------------------------------------
 * Handles camera permissions, rear-camera preference, camera switching,
 * QR image file decoding, and manual Item ID fallback with guaranteed stream
 * teardown whenever the modal closes.
 */

let scannerInstance = null;
let isRunning = false;
let availableCameras = [];
let activeCameraId = null;
let onScanCallback = null;

/**
 * Extracts a clean item_id from raw QR payloads:
 *  - Full URL with ?item=RAI-... (or ?item_id= / ?id=)
 *  - Plain ID: "RAI-MCU-001"
 *  - JSON payload: {"item_id":"RAI-MCU-001"}
 */
export function parseQrItemId(decodedText) {
  const raw = String(decodedText || '').trim();
  if (!raw) return '';

  // JSON format
  if (raw.startsWith('{') && raw.endsWith('}')) {
    try {
      const obj = JSON.parse(raw);
      if (obj.item) return String(obj.item).trim();
      if (obj.item_id) return String(obj.item_id).trim();
      if (obj.id) return String(obj.id).trim();
    } catch {
      // Fall through to raw string
    }
  }

  // Full URL or query-string payload (?item=RAI-... / ?item_id=... / ?id=...)
  if (/^https?:\/\//i.test(raw) || raw.includes('?item=') || raw.includes('?item_id=')) {
    try {
      const parsed = /^https?:\/\//i.test(raw)
        ? new URL(raw)
        : new URL(raw, window.location.origin);
      const qId =
        parsed.searchParams.get('item') ||
        parsed.searchParams.get('item_id') ||
        parsed.searchParams.get('id');
      if (qId) return qId.trim();
      if (parsed.hash && parsed.hash.length > 1) {
        return decodeURIComponent(parsed.hash.slice(1)).trim();
      }
    } catch {
      // Fall through
    }
  }

  return raw;
}

function setQrStatus(message, tone = 'neutral') {
  const statusEl = document.getElementById('qr-scanner-status');
  if (!statusEl) return;
  const tones = {
    neutral: 'bg-slate-100 text-slate-600 border-slate-200',
    active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    warning: 'bg-amber-50 text-amber-800 border-amber-200',
    error: 'bg-red-50 text-red-700 border-red-200',
  };
  statusEl.className = `text-xs font-medium px-3 py-2 rounded-lg border ${tones[tone] || tones.neutral}`;
  statusEl.textContent = message;
}

async function startCamera(cameraIdOrConfig) {
  if (typeof window.Html5Qrcode === 'undefined') {
    setQrStatus('QR scanner library failed to load. Use Manual Item ID lookup below.', 'error');
    return;
  }

  await stopScanner();

  const readerEl = document.getElementById('qr-reader');
  if (!readerEl) return;

  scannerInstance = new window.Html5Qrcode('qr-reader');
  setQrStatus('Starting camera…', 'neutral');

  try {
    await scannerInstance.start(
      cameraIdOrConfig,
      {
        fps: 10,
        qrbox: { width: 220, height: 220 },
        aspectRatio: 1.0,
      },
      async (decodedText) => {
        const itemId = parseQrItemId(decodedText);
        if (!itemId) return;
        await stopScanner();
        closeQrModal();
        onScanCallback?.(itemId, decodedText);
      },
      () => {
        // Per-frame non-match errors are expected and ignored
      }
    );
    isRunning = true;
    setQrStatus('Camera active — point at an RAI equipment QR label.', 'active');
  } catch (err) {
    isRunning = false;
    const msg = err?.message || String(err);
    if (/NotAllowedError|Permission/i.test(msg)) {
      setQrStatus('Camera permission denied. Allow camera access or use QR image / manual lookup below.', 'warning');
    } else if (/NotFoundError|device/i.test(msg)) {
      setQrStatus('No camera detected on this device. Upload a QR photo or enter an Item ID below.', 'warning');
    } else {
      setQrStatus(`Camera unavailable (${msg}). Use QR image upload or manual Item ID below.`, 'warning');
    }
  }
}

export async function stopScanner() {
  if (!scannerInstance) return;
  try {
    if (isRunning) {
      await scannerInstance.stop();
    }
  } catch {
    // Ignore stop errors if already stopped
  } finally {
    isRunning = false;
    try {
      scannerInstance.clear();
    } catch {
      // Ignore clear errors
    }
    scannerInstance = null;
  }
}

export async function openQrModal(onDecoded) {
  onScanCallback = onDecoded;
  const modal = document.getElementById('modal-qr-scanner');
  const selectEl = document.getElementById('qr-camera-select');
  const manualInput = document.getElementById('qr-manual-input');
  if (!modal) return;

  modal.classList.remove('hidden');
  document.body.classList.add('overflow-hidden');
  if (manualInput) manualInput.value = '';

  if (typeof window.Html5Qrcode === 'undefined') {
    setQrStatus('QR library unavailable offline. Enter an Item ID manually below.', 'warning');
    return;
  }

  try {
    availableCameras = await window.Html5Qrcode.getCameras();
  } catch {
    availableCameras = [];
  }

  if (selectEl) {
    if (availableCameras.length > 1) {
      selectEl.innerHTML = availableCameras
        .map(
          (cam, idx) =>
            `<option value="${cam.id}">${cam.label || `Camera ${idx + 1}`}</option>`
        )
        .join('');
      selectEl.classList.remove('hidden');

      // Prefer rear/back/environment camera on mobile devices
      const preferred = availableCameras.find((c) =>
        /back|rear|environment/i.test(c.label || '')
      );
      activeCameraId = preferred ? preferred.id : null;
      if (activeCameraId) selectEl.value = activeCameraId;
    } else {
      selectEl.classList.add('hidden');
      activeCameraId = null;
    }
  }

  // Default to rear camera ({ facingMode: 'environment' }) unless an explicit rear camera ID was identified
  if (activeCameraId) {
    await startCamera(activeCameraId);
  } else {
    await startCamera({ facingMode: 'environment' });
  }
}

export async function closeQrModal() {
  await stopScanner();
  const modal = document.getElementById('modal-qr-scanner');
  if (modal) {
    modal.classList.add('hidden');
  }
  // Only re-enable body scroll if no other modal or login overlay is open
  const anyOtherOpen = document.querySelector('.rai-modal:not(.hidden)');
  const loginOpen = !document.getElementById('auth-login-overlay')?.classList.contains('hidden');
  if (!anyOtherOpen && !loginOpen) {
    document.body.classList.remove('overflow-hidden');
  }
}

export async function switchQrCamera(cameraId) {
  if (!cameraId) return;
  activeCameraId = cameraId;
  await startCamera(cameraId);
}

export async function scanQrImageFile(file) {
  if (!file) return;
  if (typeof window.Html5Qrcode === 'undefined') {
    setQrStatus('QR decoder unavailable. Please type the Item ID manually.', 'error');
    return;
  }

  await stopScanner();
  const tempScanner = new window.Html5Qrcode('qr-reader');
  setQrStatus('Decoding QR code from image…', 'neutral');

  try {
    const decodedText = await tempScanner.scanFile(file, false);
    tempScanner.clear();
    const itemId = parseQrItemId(decodedText);
    if (itemId) {
      closeQrModal();
      onScanCallback?.(itemId, decodedText);
    } else {
      setQrStatus('QR image was empty. Try a clearer photo.', 'warning');
    }
  } catch {
    try {
      tempScanner.clear();
    } catch {
      // Ignore
    }
    setQrStatus('No QR code detected in that image. Try cropping closer or type the Item ID.', 'error');
  }
}
