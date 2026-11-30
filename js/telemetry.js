'use strict';

/* -------------------------------------------------------------------
   ERROR TELEMETRY (CLOUDFLARE WORKER -> DISCORD WEBHOOK)
   ------------------------------------------------------------------- */
(function initErrorTelemetry() {
  const ENDPOINT = 'https://flashdeck-alerts.orewasheepish.workers.dev';
  const MAX_REPORTS_PER_SESSION = 5;
  const sentSignatures = new Set();
  let sentCount = 0;

  function getAppVersion() {
    const tag = document.getElementById('appVersion');
    return tag ? tag.textContent.trim() : 'unknown';
  }

  function isNoisyError(message, filename) {
    const msg = String(message || '').trim();
    const src = String(filename || '').trim();
    if (!msg || msg === 'Script error.' || msg === 'ResizeObserver loop limit exceeded') return true;
    if (/^(chrome-extension|moz-extension|safari-extension):\/\//i.test(src)) return true;
    if (/Failed to fetch|NetworkError when attempting to fetch/i.test(msg) && !navigator.onLine) return true;
    return false;
  }

  function sendPayload(payload) {
    const body = JSON.stringify(payload);
    try {
      fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true
      }).catch(() => {});
    } catch (e) {
      /* ignore telemetry network errors */
    }
  }

  function reportError(context, err, extraFilename = '') {
    if (sentCount >= MAX_REPORTS_PER_SESSION) return;

    const message = err && err.message ? String(err.message) : String(err || 'Unknown error');
    const stack = err && err.stack ? String(err.stack) : '';
    if (isNoisyError(message, extraFilename)) return;

    const sig = `${context}|${message.slice(0, 120)}`;
    if (sentSignatures.has(sig)) return;
    sentSignatures.add(sig);
    sentCount++;

    const payload = {
      version: getAppVersion(),
      context: String(context || 'runtime'),
      message: message.slice(0, 500),
      stack: stack.slice(0, 950),
      env: {
        ua: navigator.userAgent || 'Unknown',
        viewport: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
        theme: document.documentElement.getAttribute('data-theme') || 'light'
      }
    };

    sendPayload(payload);
  }

  window.reportError = reportError;

  window.addEventListener('error', (event) => {
    const errObj = event.error || new Error(event.message || 'Uncaught error');
    reportError('window_error', errObj, event.filename || '');
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason instanceof Error
      ? event.reason
      : new Error(typeof event.reason === 'string' ? event.reason : 'Unhandled promise rejection');
    reportError('unhandled_rejection', reason);
  });
})();