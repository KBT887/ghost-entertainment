// Camera QR scanning that works in every modern browser.
// Uses the browser's own BarcodeDetector when it can read QR codes (Chrome on Android, Chrome on Mac),
// otherwise reads the video frames with jsQR (Safari on iPhone/iPad/Mac, Firefox, Chrome on Windows).

let jsqrLoad = null;
const loadJsQR = () => {
  if (window.jsQR) return Promise.resolve(window.jsQR);
  jsqrLoad ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/js/vendor/jsQR.js';
    s.onload = () => resolve(window.jsQR);
    s.onerror = () => { jsqrLoad = null; reject(new Error('The QR reader could not load. Check the connection and try again.')); };
    document.head.append(s);
  });
  return jsqrLoad;
};

async function nativeDetector() {
  if (!('BarcodeDetector' in window)) return null;
  try {
    const formats = await BarcodeDetector.getSupportedFormats();
    return formats.includes('qr_code') ? new BarcodeDetector({ formats: ['qr_code'] }) : null;
  } catch { return null; }
}

const isApple = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const cameraSupported = () => !!navigator.mediaDevices?.getUserMedia;

// Plain-language reasons the camera did not start.
export function cameraErrorMessage(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return isApple()
        ? 'Camera blocked. Tap "aA" in the address bar, then Website Settings, then Camera: Allow. Then tap Scan again.'
        : 'Camera blocked. Allow the camera for this site in the browser settings, then tap Scan again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No camera found on this device. Type the code under the QR instead.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The camera is busy in another app. Close that app and tap Scan again.';
    default:
      return err?.message || 'The camera could not start. Type the code under the QR instead.';
  }
}

/**
 * Start the back camera and call onCode(text) for every QR code it reads.
 * Must be called from a tap (Safari only allows the camera after a user gesture).
 * Returns { mode, stop }.
 */
export async function startScanner(video, onCode) {
  if (!cameraSupported()) {
    throw Object.assign(new Error('This browser cannot open the camera here. Use Safari or Chrome on the https site.'), { name: 'Unsupported' });
  }
  // Start loading the fallback reader while the camera permission prompt is up.
  const detectorReady = nativeDetector();
  const readerReady = detectorReady.then((d) => (d ? null : loadJsQR()));

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });

  // iPhone Safari only plays camera video inline when these are set before the stream is attached.
  video.setAttribute('playsinline', '');
  video.setAttribute('autoplay', '');
  video.muted = true;
  video.srcObject = stream;
  await video.play().catch(() => {});

  let detector, jsQR;
  try {
    [detector, jsQR] = await Promise.all([detectorReady, readerReady]);
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  let running = true;
  let busy = false;
  let last = 0;

  const tick = async (now) => {
    if (!running) return;
    requestAnimationFrame(tick);
    // About 9 reads a second is plenty for a QR held up to the camera, and easy on the battery.
    if (busy || now - last < 110 || video.readyState < 2 || !video.videoWidth) return;
    last = now;
    busy = true;
    try {
      let text = null;
      if (detector) {
        const codes = await detector.detect(video);
        text = codes[0]?.rawValue || null;
      } else {
        // Read a smaller copy of the frame: much faster on phones, still sharp enough for a ticket QR.
        const scale = Math.min(1, 720 / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.round(video.videoWidth * scale);
        const h = Math.round(video.videoHeight * scale);
        if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
        ctx.drawImage(video, 0, 0, w, h);
        const { data } = ctx.getImageData(0, 0, w, h);
        text = jsQR(data, w, h, { inversionAttempts: 'dontInvert' })?.data || null;
      }
      if (text && running) onCode(text);
    } catch { /* frame not ready yet */ }
    busy = false;
  };
  requestAnimationFrame(tick);

  return {
    mode: detector ? 'native' : 'jsqr',
    // Flashlight for dark doors. iPhone reports torch support wrongly, so just try it and report what happened.
    async torch(on) {
      const track = stream.getVideoTracks()[0];
      try { await track.applyConstraints({ advanced: [{ torch: !!on }] }); return true; } catch { return false; }
    },
    stop() {
      running = false;
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    },
  };
}
