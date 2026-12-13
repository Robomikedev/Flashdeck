'use strict';

/* ==========================================================================
   FLASHDECK DROP-IN FEEDBACK PLUGIN (plugins/feedback/feedback.js)
   Self-contained: set window.FLASHDECK_FEEDBACK_ENABLED = false or delete folder
   ========================================================================== */
(function initFlashdeckFeedbackPlugin() {
  if (window.FLASHDECK_FEEDBACK_ENABLED === false) return;
  if (window.__FLASHDECK_FEEDBACK_LOADED__) return;
  window.__FLASHDECK_FEEDBACK_LOADED__ = true;

  const ENDPOINT = 'https://flashdeck-alerts.orewasheepish.workers.dev';
  const COOLDOWN_KEY = 'flashdeck_feedback_last_sent_v1';
  const COOLDOWN_MS = 60 * 1000;
  const MAX_MESSAGE_LEN = 1000;

  const RATING_LABELS = {
    0: 'Tap a star to rate (required)',
    1: '1 / 5 — Needs major work',
    2: '2 / 5 — Could be better',
    3: '3 / 5 — Good',
    4: '4 / 5 — Great!',
    5: '5 / 5 — Love it!'
  };

  const CATEGORY_PLACEHOLDERS = {
    Suggestion: 'What feature or change would make studying faster for you?',
    'What I Liked': 'What part of Flashdeck worked best for you?',
    'Bug / Issue': 'What went wrong, and what file or device were you using?',
    Other: 'Share any thoughts or feedback...'
  };

  let selectedRating = 0;
  let selectedCategory = 'Suggestion';
  let isSubmitting = false;

  const ui = {
    backdrop: null,
    starBtns: [],
    ratingLabel: null,
    catBtns: [],
    msgInput: null,
    charCount: null,
    nameInput: null,
    hpInput: null,
    statusBox: null,
    submitBtn: null,
    formWrap: null,
    thanksWrap: null
  };

  function getAppVersion() {
    const tag = document.getElementById('appVersion');
    return tag ? tag.textContent.trim() : 'unknown';
  }

  function notify(msg) {
    if (typeof window.showToast === 'function') {
      try { window.showToast(msg); } catch (_) {}
    }
  }

  function injectStyles() {
    if (document.getElementById('flashdeckFeedbackStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckFeedbackStyles';
    style.textContent = `
      .fb-backdrop {
        position: fixed;
        inset: 0;
        z-index: 1200;
        background: rgba(0, 0, 0, 0.58);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1rem;
      }
      .fb-backdrop.hidden {
        display: none;
      }
      .fb-card {
        width: min(96vw, 500px);
        max-height: 92vh;
        overflow-y: auto;
      }
      .fb-star-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 0.45rem;
        padding: 0.35rem 0 0.15rem 0;
      }
      .fb-star-btn {
        background: #FFFFFF;
        color: #C7C2B8;
        border: 3px solid #000000;
        border-radius: 6px;
        width: 48px;
        height: 48px;
        font-size: 1.65rem;
        line-height: 1;
        cursor: pointer;
        box-shadow: 2.5px 2.5px 0 #000000;
        transition: transform 0.08s ease, background-color 0.1s ease, color 0.1s ease;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      .fb-star-btn:hover,
      .fb-star-btn:focus-visible {
        transform: translateY(-2px);
        outline: none;
      }
      .fb-star-btn.filled {
        background: var(--accent-yellow, #FFD600);
        color: #18130F;
      }
      .fb-star-btn.preview {
        background: #FFF3B0;
        color: #B45309;
      }
      .fb-rating-label {
        text-align: center;
        font-size: 0.86rem;
        font-weight: 800;
        color: var(--ink-muted, #52524B);
        min-height: 1.25em;
      }
      .fb-rating-label.active {
        color: var(--accent-orange, #FF5200);
      }
      .fb-cat-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 0.45rem;
      }
      .fb-textarea {
        width: 100%;
        min-height: 105px;
        resize: vertical;
        padding: 0.65rem 0.75rem;
        font-family: inherit;
        font-size: 0.92rem;
        line-height: 1.45;
      }
      .fb-meta-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 0.78rem;
        color: var(--ink-muted, #52524B);
      }
      .fb-hp {
        position: absolute;
        left: -9999px;
        width: 1px;
        height: 1px;
        opacity: 0;
        pointer-events: none;
      }
      .fb-status {
        font-size: 0.84rem;
        font-weight: 700;
        padding: 0.5rem 0.7rem;
        border: 2px solid #000000;
        border-radius: 5px;
        display: none;
      }
      .fb-status.show {
        display: block;
      }
      .fb-status.error {
        background: #FFE5E5;
        color: #991B1B;
        border-color: #B80000;
      }
      .fb-actions {
        display: flex;
        justify-content: flex-end;
        gap: 0.55rem;
        margin-top: 0.2rem;
      }
      .fb-thanks {
        text-align: center;
        padding: 1.25rem 0.5rem;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 0.65rem;
      }
      .fb-thanks.hidden,
      .fb-form.hidden {
        display: none;
      }
      .fb-thanks-stars {
        font-size: 1.9rem;
        letter-spacing: 0.15rem;
        color: var(--accent-orange, #FF5200);
      }
      .fb-thanks-title {
        font-size: 1.1rem;
        font-weight: 800;
      }
      .fb-thanks-sub {
        font-size: 0.9rem;
        color: var(--ink-muted, #52524B);
        max-width: 34ch;
      }
      .fb-settings-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.7rem 0.85rem;
        border: 2px solid #000000;
        border-radius: 6px;
        background: var(--bg-workspace, #F4F4EE);
      }
      .fb-settings-label {
        font-weight: 700;
        font-size: 0.9rem;
      }
      html[data-theme="dark"] .fb-backdrop {
        background: rgba(0, 0, 0, 0.76);
      }
      html[data-theme="dark"] .fb-star-btn {
        background: #1B1B1B;
        color: #5C5C5C;
        border-color: var(--border-color, #303030);
        box-shadow: var(--shadow-sm, 0 1px 3px rgba(0, 0, 0, 0.45));
      }
      html[data-theme="dark"] .fb-star-btn.filled {
        background: var(--accent-yellow, #E0BE4A);
        color: #111111;
        border-color: #050505;
      }
      html[data-theme="dark"] .fb-star-btn.preview {
        background: #2C2514;
        color: var(--accent-yellow, #E0BE4A);
        border-color: var(--accent-yellow, #E0BE4A);
      }
      html[data-theme="dark"] .fb-status.error {
        background: #2B1515;
        color: #FFC4BD;
        border-color: #E05A4F;
      }
      html[data-theme="dark"] .fb-settings-row {
        background: var(--bg-subtle, #1A1A1A);
        border-color: var(--border-color, #303030);
      }
    `;
    document.head.appendChild(style);
  }

  function buildModal() {
    if (document.getElementById('feedbackModal')) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'feedbackModal';
    backdrop.className = 'fb-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'fbModalTitle');

    backdrop.innerHTML = `
      <div class="modal-card fb-card">
        <div class="modal-header">
          <h3 id="fbModalTitle" class="modal-title">★ Send Feedback</h3>
          <button id="btnCloseFeedback" type="button" class="nb-btn nb-btn-sm">× CLOSE</button>
        </div>
        <div class="modal-body">
          <form id="fbForm" class="fb-form" novalidate style="display:flex;flex-direction:column;gap:0.9rem;">
            <div class="setting-group">
              <label class="field-label">How is Flashdeck working for you?</label>
              <div class="fb-star-row" role="radiogroup" aria-label="Star rating">
                <button type="button" class="fb-star-btn" data-star="1" role="radio" aria-checked="false" aria-label="1 star">★</button>
                <button type="button" class="fb-star-btn" data-star="2" role="radio" aria-checked="false" aria-label="2 stars">★</button>
                <button type="button" class="fb-star-btn" data-star="3" role="radio" aria-checked="false" aria-label="3 stars">★</button>
                <button type="button" class="fb-star-btn" data-star="4" role="radio" aria-checked="false" aria-label="4 stars">★</button>
                <button type="button" class="fb-star-btn" data-star="5" role="radio" aria-checked="false" aria-label="5 stars">★</button>
              </div>
              <div id="fbRatingLabel" class="fb-rating-label">${RATING_LABELS[0]}</div>
            </div>

            <div class="setting-group">
              <label class="field-label">Topic</label>
              <div class="fb-cat-grid">
                <button type="button" class="seg-btn active" data-fb-cat="Suggestion">Suggestion</button>
                <button type="button" class="seg-btn" data-fb-cat="What I Liked">What I Liked</button>
                <button type="button" class="seg-btn" data-fb-cat="Bug / Issue">Bug / Issue</button>
                <button type="button" class="seg-btn" data-fb-cat="Other">Other</button>
              </div>
            </div>

            <div class="setting-group">
              <div class="fb-meta-row">
                <label class="field-label" for="fbMessageInput">Thoughts or Suggestions</label>
                <span id="fbCharCount">0 / ${MAX_MESSAGE_LEN}</span>
              </div>
              <textarea id="fbMessageInput" class="nb-input fb-textarea" maxlength="${MAX_MESSAGE_LEN}" placeholder="${CATEGORY_PLACEHOLDERS.Suggestion}"></textarea>
            </div>

            <div class="setting-group">
              <label class="field-label" for="fbNameInput">Name or Handle (Optional)</label>
              <input id="fbNameInput" type="text" class="nb-input" maxlength="60" placeholder="Leave blank to stay anonymous" />
            </div>

            <input id="fbWebsiteHp" type="text" class="fb-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />

            <div id="fbStatusBox" class="fb-status" role="alert"></div>

            <div class="fb-actions">
              <button id="btnCancelFeedback" type="button" class="nb-btn nb-btn-sm">Cancel</button>
              <button id="btnSubmitFeedback" type="submit" class="nb-btn nb-btn-orange">Send Feedback</button>
            </div>
          </form>

          <div id="fbThanks" class="fb-thanks hidden">
            <div id="fbThanksStars" class="fb-thanks-stars"></div>
            <div class="fb-thanks-title">Thanks for your feedback!</div>
            <div class="fb-thanks-sub">Your rating and thoughts were sent directly to the developer.</div>
            <button id="btnDoneFeedback" type="button" class="nb-btn nb-btn-mint" style="margin-top:0.35rem;">Done</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    ui.backdrop = backdrop;
    ui.starBtns = Array.from(backdrop.querySelectorAll('.fb-star-btn'));
    ui.ratingLabel = backdrop.querySelector('#fbRatingLabel');
    ui.catBtns = Array.from(backdrop.querySelectorAll('[data-fb-cat]'));
    ui.msgInput = backdrop.querySelector('#fbMessageInput');
    ui.charCount = backdrop.querySelector('#fbCharCount');
    ui.nameInput = backdrop.querySelector('#fbNameInput');
    ui.hpInput = backdrop.querySelector('#fbWebsiteHp');
    ui.statusBox = backdrop.querySelector('#fbStatusBox');
    ui.submitBtn = backdrop.querySelector('#btnSubmitFeedback');
    ui.formWrap = backdrop.querySelector('#fbForm');
    ui.thanksWrap = backdrop.querySelector('#fbThanks');

    const closeBtn = backdrop.querySelector('#btnCloseFeedback');
    const cancelBtn = backdrop.querySelector('#btnCancelFeedback');
    const doneBtn = backdrop.querySelector('#btnDoneFeedback');

    closeBtn.addEventListener('click', closeModal);
    cancelBtn.addEventListener('click', closeModal);
    doneBtn.addEventListener('click', closeModal);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ui.backdrop && !ui.backdrop.classList.contains('hidden')) {
        e.stopPropagation();
        closeModal();
      }
    });

    ui.starBtns.forEach((btn) => {
      const val = Number(btn.dataset.star);
      btn.addEventListener('mouseenter', () => renderStars(val, true));
      btn.addEventListener('mouseleave', () => renderStars(selectedRating, false));
      btn.addEventListener('click', () => {
        selectedRating = val;
        renderStars(selectedRating, false);
        clearError();
      });
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
          e.preventDefault();
          selectedRating = Math.min(5, (selectedRating || 0) + 1);
          renderStars(selectedRating, false);
          ui.starBtns[selectedRating - 1].focus();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
          e.preventDefault();
          selectedRating = Math.max(1, (selectedRating || 2) - 1);
          renderStars(selectedRating, false);
          ui.starBtns[selectedRating - 1].focus();
        }
      });
    });

    ui.catBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedCategory = btn.dataset.fbCat;
        ui.catBtns.forEach((b) => b.classList.toggle('active', b === btn));
        ui.msgInput.placeholder = CATEGORY_PLACEHOLDERS[selectedCategory] || CATEGORY_PLACEHOLDERS.Other;
      });
    });

    ui.msgInput.addEventListener('input', () => {
      ui.charCount.textContent = `${ui.msgInput.value.length} / ${MAX_MESSAGE_LEN}`;
    });

    ui.formWrap.addEventListener('submit', handleSubmit);
  }

  function renderStars(count, isPreview) {
    ui.starBtns.forEach((btn) => {
      const val = Number(btn.dataset.star);
      btn.classList.toggle('filled', !isPreview && val <= count);
      btn.classList.toggle('preview', isPreview && val <= count);
      btn.setAttribute('aria-checked', String(val === selectedRating));
    });
    const labelIdx = isPreview ? count : selectedRating;
    ui.ratingLabel.textContent = RATING_LABELS[labelIdx] || RATING_LABELS[0];
    ui.ratingLabel.classList.toggle('active', labelIdx > 0);
  }

  function showError(msg) {
    ui.statusBox.textContent = msg;
    ui.statusBox.className = 'fb-status show error';
  }

  function clearError() {
    ui.statusBox.textContent = '';
    ui.statusBox.className = 'fb-status';
  }

  function resetForm() {
    selectedRating = 0;
    selectedCategory = 'Suggestion';
    ui.msgInput.value = '';
    ui.nameInput.value = '';
    ui.hpInput.value = '';
    ui.charCount.textContent = `0 / ${MAX_MESSAGE_LEN}`;
    ui.catBtns.forEach((b) => b.classList.toggle('active', b.dataset.fbCat === 'Suggestion'));
    ui.msgInput.placeholder = CATEGORY_PLACEHOLDERS.Suggestion;
    renderStars(0, false);
    clearError();
    ui.formWrap.classList.remove('hidden');
    ui.thanksWrap.classList.add('hidden');
    ui.submitBtn.disabled = false;
    ui.submitBtn.textContent = 'Send Feedback';
  }

  function openModal() {
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal && !settingsModal.classList.contains('hidden')) {
      settingsModal.classList.add('hidden');
    }
    resetForm();
    ui.backdrop.classList.remove('hidden');
    if (ui.starBtns[4]) ui.starBtns[4].focus();
  }

  function closeModal() {
    if (!ui.backdrop) return;
    ui.backdrop.classList.add('hidden');
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (isSubmitting) return;
    clearError();

    if (selectedRating < 1 || selectedRating > 5) {
      showError('Please pick a star rating (1 to 5) before sending.');
      return;
    }

    try {
      const lastSent = Number(localStorage.getItem(COOLDOWN_KEY) || 0);
      const remaining = COOLDOWN_MS - (Date.now() - lastSent);
      if (remaining > 0) {
        const secs = Math.ceil(remaining / 1000);
        showError(`Please wait ${secs}s before sending another response.`);
        return;
      }
    } catch (_) {}

    isSubmitting = true;
    ui.submitBtn.disabled = true;
    ui.submitBtn.textContent = 'Sending...';

    const payload = {
      type: 'feedback',
      rating: selectedRating,
      category: selectedCategory,
      message: ui.msgInput.value.trim().slice(0, MAX_MESSAGE_LEN),
      name: ui.nameInput.value.trim().slice(0, 60),
      hp: ui.hpInput.value || '',
      version: getAppVersion(),
      env: {
        ua: navigator.userAgent || 'Unknown',
        viewport: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
        theme: document.documentElement.getAttribute('data-theme') || 'light'
      }
    };

    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }

      try { localStorage.setItem(COOLDOWN_KEY, String(Date.now())); } catch (_) {}

      const thanksStars = ui.backdrop.querySelector('#fbThanksStars');
      if (thanksStars) {
        thanksStars.textContent = '★'.repeat(selectedRating) + '☆'.repeat(5 - selectedRating);
      }
      ui.formWrap.classList.add('hidden');
      ui.thanksWrap.classList.remove('hidden');
      notify('Feedback sent — thank you!');
    } catch (_) {
      showError('Could not send feedback right now. Check your internet connection and try again.');
      ui.submitBtn.disabled = false;
      ui.submitBtn.textContent = 'Send Feedback';
    } finally {
      isSubmitting = false;
    }
  }

  function injectTriggers() {
    const menuList = document.getElementById('headerMenuList');
    if (menuList && !document.getElementById('btnOpenFeedbackHeader')) {
      const item = document.createElement('button');
      item.id = 'btnOpenFeedbackHeader';
      item.type = 'button';
      item.className = 'header-menu-item';
      item.setAttribute('role', 'menuitem');
      item.textContent = '★ Send Feedback';
      item.title = 'Rate Flashdeck or send a suggestion';
      item.addEventListener('click', () => {
        if (typeof window.closeFlashdeckHeaderMenu === 'function') window.closeFlashdeckHeaderMenu();
        openModal();
      });
      menuList.appendChild(item);
    } else {
      const header = document.querySelector('.setup-header');
      if (header && !document.getElementById('btnOpenFeedbackHeader')) {
        const btn = document.createElement('button');
        btn.id = 'btnOpenFeedbackHeader';
        btn.type = 'button';
        btn.className = 'nb-btn nb-btn-sm';
        btn.textContent = '★ Feedback';
        btn.title = 'Rate Flashdeck or send a suggestion';
        btn.addEventListener('click', openModal);

        const refBtn = header.querySelector('button[id*="setting" i], button[id*="guide" i], button');
        if (refBtn && refBtn.parentElement && refBtn.parentElement !== header) {
          refBtn.parentElement.insertBefore(btn, refBtn);
        } else {
          header.appendChild(btn);
        }
      }
    }

    const modalBody = document.querySelector('#settingsModal .modal-body');
    if (modalBody && !document.getElementById('btnOpenFeedbackSettings')) {
      const row = document.createElement('div');
      row.className = 'fb-settings-row';
      row.innerHTML = `
        <span class="fb-settings-label">Suggestions &amp; Rating</span>
        <button id="btnOpenFeedbackSettings" type="button" class="nb-btn nb-btn-sm nb-btn-yellow">★ Send Feedback</button>
      `;
      modalBody.appendChild(row);
      row.querySelector('#btnOpenFeedbackSettings').addEventListener('click', openModal);
    }
  }

    /* --- OFFICIAL DECK ERROR REPORTER (SENDS TO DISCORD FEEDBACK CHANNEL) --- */
  const REPORT_COOLDOWN_KEY = 'flashdeck_deck_report_last_sent_v1';
  const REPORT_COOLDOWN_MS = 15 * 1000;
  const MAX_REASON_LEN = 480;

  let activeReportCtx = null;
  let selectedReportIssue = 'Wrong Answer';
  let isSendingReport = false;

  const dr = {
    backdrop: null,
    deckMeta: null,
    qPreview: null,
    ansPreview: null,
    issueBtns: [],
    reasonInput: null,
    reasonCount: null,
    nameInput: null,
    hpInput: null,
    statusBox: null,
    submitBtn: null,
    formWrap: null,
    thanksWrap: null
  };

  function cleanReportText(str) {
    return String(str || '')
      .replace(/\[\[IMG:[^\]]+\]\]/g, '[image]')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function injectDeckReportStyles() {
    if (document.getElementById('flashdeckDeckReportStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckDeckReportStyles';
    style.textContent = `
      .dr-preview-card {
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
        padding: 0.65rem 0.78rem;
        border: var(--line-width-sm, 1.5px) solid var(--border-color, #C4C4BE);
        border-radius: 6px;
        background: var(--bg-subtle, #EDEDEA);
      }
      .dr-preview-meta {
        font-family: var(--font-mono, monospace);
        font-size: 0.7rem;
        font-weight: 800;
        text-transform: uppercase;
        color: var(--ink-muted, #62625E);
      }
      .dr-preview-q {
        font-family: var(--font-slide, sans-serif);
        font-size: 0.84rem;
        font-weight: 600;
        line-height: 1.4;
        color: var(--ink-black, #1F1F1E);
        max-height: 6.2em;
        overflow-y: auto;
      }
      .dr-preview-ans {
        font-family: var(--font-mono, monospace);
        font-size: 0.72rem;
        font-weight: 700;
        color: var(--accent-orange, #D9602B);
      }
      .dr-issue-grid {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 0.4rem;
      }
    `;
    document.head.appendChild(style);
  }

  function buildDeckReportModal() {
    if (document.getElementById('deckReportModal')) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'deckReportModal';
    backdrop.className = 'fb-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'drModalTitle');

    backdrop.innerHTML = `
      <div class="modal-card fb-card">
        <div class="modal-header">
          <h3 id="drModalTitle" class="modal-title">&#9873; Report Deck Error</h3>
          <button id="btnCloseDeckReport" type="button" class="nb-btn nb-btn-sm">&times; CLOSE</button>
        </div>
        <div class="modal-body">
          <form id="drForm" class="fb-form" novalidate style="display:flex;flex-direction:column;gap:0.85rem;">
            <div class="dr-preview-card">
              <div id="drDeckMeta" class="dr-preview-meta">Official Deck</div>
              <div id="drQPreview" class="dr-preview-q"></div>
              <div id="drAnsPreview" class="dr-preview-ans"></div>
            </div>

            <div class="setting-group">
              <label class="field-label">What is wrong?</label>
              <div class="dr-issue-grid">
                <button type="button" class="seg-btn active" data-dr-issue="Wrong Answer">Wrong Answer</button>
                <button type="button" class="seg-btn" data-dr-issue="Typo / Wording">Typo / Wording</button>
                <button type="button" class="seg-btn" data-dr-issue="Duplicate Question">Duplicate</button>
                <button type="button" class="seg-btn" data-dr-issue="Missing / Other">Missing / Other</button>
              </div>
            </div>

            <div class="setting-group">
              <div class="fb-meta-row">
                <label class="field-label" for="drReasonInput">Reason / Suggested Fix (Required)</label>
                <span id="drReasonCount">0 / ${MAX_REASON_LEN}</span>
              </div>
              <textarea id="drReasonInput" class="nb-input fb-textarea" maxlength="${MAX_REASON_LEN}" placeholder="Explain what needs to be changed and what the correct answer or wording should be..."></textarea>
            </div>

            <div class="setting-group">
              <label class="field-label" for="drNameInput">Name or Handle (Optional)</label>
              <input id="drNameInput" type="text" class="nb-input" maxlength="60" placeholder="Leave blank to stay anonymous" />
            </div>

            <input id="drWebsiteHp" type="text" class="fb-hp" tabindex="-1" autocomplete="off" aria-hidden="true" />

            <div id="drStatusBox" class="fb-status" role="alert"></div>

            <div class="fb-actions">
              <button id="btnCancelDeckReport" type="button" class="nb-btn nb-btn-sm">Cancel</button>
              <button id="btnSubmitDeckReport" type="submit" class="nb-btn nb-btn-orange">Send Report</button>
            </div>
          </form>

          <div id="drThanks" class="fb-thanks hidden">
            <div class="fb-thanks-stars">&#10003;</div>
            <div class="fb-thanks-title">Error report sent!</div>
            <div class="fb-thanks-sub">Thanks for helping keep the official decks accurate.</div>
            <button id="btnDoneDeckReport" type="button" class="nb-btn nb-btn-mint" style="margin-top:0.35rem;">Done</button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    dr.backdrop = backdrop;
    dr.deckMeta = backdrop.querySelector('#drDeckMeta');
    dr.qPreview = backdrop.querySelector('#drQPreview');
    dr.ansPreview = backdrop.querySelector('#drAnsPreview');
    dr.issueBtns = Array.from(backdrop.querySelectorAll('[data-dr-issue]'));
    dr.reasonInput = backdrop.querySelector('#drReasonInput');
    dr.reasonCount = backdrop.querySelector('#drReasonCount');
    dr.nameInput = backdrop.querySelector('#drNameInput');
    dr.hpInput = backdrop.querySelector('#drWebsiteHp');
    dr.statusBox = backdrop.querySelector('#drStatusBox');
    dr.submitBtn = backdrop.querySelector('#btnSubmitDeckReport');
    dr.formWrap = backdrop.querySelector('#drForm');
    dr.thanksWrap = backdrop.querySelector('#drThanks');

    backdrop.querySelector('#btnCloseDeckReport').addEventListener('click', closeDeckReportModal);
    backdrop.querySelector('#btnCancelDeckReport').addEventListener('click', closeDeckReportModal);
    backdrop.querySelector('#btnDoneDeckReport').addEventListener('click', closeDeckReportModal);

    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeDeckReportModal();
    });

    dr.issueBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedReportIssue = btn.dataset.drIssue || 'Wrong Answer';
        dr.issueBtns.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    dr.reasonInput.addEventListener('input', () => {
      dr.reasonCount.textContent = `${dr.reasonInput.value.length} / ${MAX_REASON_LEN}`;
      clearDeckReportError();
    });

    dr.formWrap.addEventListener('submit', handleDeckReportSubmit);
  }

  function showDeckReportError(msg) {
    dr.statusBox.textContent = msg;
    dr.statusBox.className = 'fb-status show error';
  }

  function clearDeckReportError() {
    dr.statusBox.textContent = '';
    dr.statusBox.className = 'fb-status';
  }

  function formatCurrentAnswer(q) {
    if (!q) return 'None';
    if (q.answer) {
      const matched = Array.isArray(q.choices)
        ? q.choices.find((c) => c.letter === q.answer)
        : null;
      const choiceText = matched ? cleanReportText(matched.text).slice(0, 70) : '';
      return choiceText ? `${q.answer}. ${choiceText}` : q.answer;
    }
    if (q.directAnswer) return cleanReportText(q.directAnswer).slice(0, 90);
    return 'No answer key';
  }

  function openDeckErrorReport(q, deckMeta) {
    if (!q || !deckMeta) return;
    if (!dr.backdrop) buildDeckReportModal();

    const qNum = q.originalNumber != null ? q.originalNumber : '?';
    const qText = cleanReportText(q.question);
    const ansText = formatCurrentAnswer(q);

    activeReportCtx = {
      deckTitle: deckMeta.title || 'Official Deck',
      deckPath: deckMeta.path || '',
      qNum: String(qNum),
      qText,
      ansText
    };

    selectedReportIssue = 'Wrong Answer';
    dr.issueBtns.forEach((b) => b.classList.toggle('active', b.dataset.drIssue === 'Wrong Answer'));
    dr.deckMeta.textContent = `${activeReportCtx.deckTitle} \u00B7 Q#${activeReportCtx.qNum}`;
    dr.qPreview.textContent = `${activeReportCtx.qNum}. ${activeReportCtx.qText}`;
    dr.ansPreview.textContent = `Current Answer: ${activeReportCtx.ansText}`;
    dr.reasonInput.value = '';
    dr.reasonCount.textContent = `0 / ${MAX_REASON_LEN}`;
    dr.nameInput.value = '';
    dr.hpInput.value = '';
    clearDeckReportError();

    dr.formWrap.classList.remove('hidden');
    dr.thanksWrap.classList.add('hidden');
    dr.submitBtn.disabled = false;
    dr.submitBtn.textContent = 'Send Report';

    dr.backdrop.classList.remove('hidden');
    dr.reasonInput.focus();
  }

  function closeDeckReportModal() {
    if (!dr.backdrop) return;
    dr.backdrop.classList.add('hidden');
  }

  async function handleDeckReportSubmit(e) {
    e.preventDefault();
    if (isSendingReport || !activeReportCtx) return;
    clearDeckReportError();

    const reason = dr.reasonInput.value.trim().slice(0, MAX_REASON_LEN);
    if (reason.length < 4) {
      showDeckReportError('Please describe what is wrong or what should be changed.');
      dr.reasonInput.focus();
      return;
    }

    try {
      const lastSent = Number(localStorage.getItem(REPORT_COOLDOWN_KEY) || 0);
      const remaining = REPORT_COOLDOWN_MS - (Date.now() - lastSent);
      if (remaining > 0) {
        const secs = Math.ceil(remaining / 1000);
        showDeckReportError(`Please wait ${secs}s before sending another deck report.`);
        return;
      }
    } catch (_) {}

    isSendingReport = true;
    dr.submitBtn.disabled = true;
    dr.submitBtn.textContent = 'Sending...';

    const deckTag = activeReportCtx.deckPath
      ? `${activeReportCtx.deckTitle} (sets/${activeReportCtx.deckPath})`
      : activeReportCtx.deckTitle;

    const headerPart = `[DECK ERROR] ${deckTag}\nIssue: ${selectedReportIssue}\n`;
    const ansPart = `\nCurrent ANS: ${activeReportCtx.ansText}`;
    const reasonPart = `\nReason: ${reason}`;
    const qPrefix = `Q#${activeReportCtx.qNum}: `;
    const qBudget = Math.max(80, MAX_MESSAGE_LEN - headerPart.length - ansPart.length - reasonPart.length - qPrefix.length - 4);
    const qTrimmed = activeReportCtx.qText.length > qBudget
      ? activeReportCtx.qText.slice(0, qBudget - 3) + '...'
      : activeReportCtx.qText;

    const fullMessage = `${headerPart}${qPrefix}${qTrimmed}${ansPart}${reasonPart}`.slice(0, MAX_MESSAGE_LEN);

    const payload = {
      type: 'feedback',
      rating: 1,
      category: 'Bug / Issue',
      message: fullMessage,
      name: dr.nameInput.value.trim().slice(0, 60),
      hp: dr.hpInput.value || '',
      version: getAppVersion(),
      env: {
        ua: navigator.userAgent || 'Unknown',
        viewport: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
        theme: document.documentElement.getAttribute('data-theme') || 'light'
      }
    };

    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);

      try { localStorage.setItem(REPORT_COOLDOWN_KEY, String(Date.now())); } catch (_) {}

      dr.formWrap.classList.add('hidden');
      dr.thanksWrap.classList.remove('hidden');
      notify('Deck error report sent - thank you!');
    } catch (_) {
      showDeckReportError('Could not send report right now. Check your internet connection and try again.');
      dr.submitBtn.disabled = false;
      dr.submitBtn.textContent = 'Send Report';
    } finally {
      isSendingReport = false;
    }
  }

  function boot() {
    injectStyles();
    injectDeckReportStyles();
    buildModal();
    buildDeckReportModal();
    injectTriggers();
    window.openFlashdeckFeedback = openModal;
    window.closeFlashdeckFeedback = closeModal;
    window.openDeckErrorReport = openDeckErrorReport;
    window.closeDeckErrorReport = closeDeckReportModal;
    if (typeof window.renderSetupPreview === 'function') window.renderSetupPreview();
    if (typeof window.syncReportQuestionButton === 'function') window.syncReportQuestionButton();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();