'use strict';

/* ==========================================================================
   FLASHDECK DROP-IN VOICE PLUGIN (plugins/voice/voice.js)
   Self-contained: delete plugins/voice/ or set window.FLASHDECK_VOICE_ENABLED = false
   ========================================================================== */
(function initFlashdeckVoicePlugin() {
  if (window.FLASHDECK_VOICE_ENABLED === false) return;
  if (window.__FLASHDECK_VOICE_LOADED__) return;
  window.__FLASHDECK_VOICE_LOADED__ = true;

  const STORAGE_KEY = 'flashdeck_voice_settings_v1';
  const DEFAULT_SETTINGS = {
    autoReadMode: 'off',     // 'off' | 'question' | 'qa'
    readChoices: true,
    readExplanation: true,
    expressive: true,        // Dynamic prosody (pitch/rate/pauses) vs flat
    playAnkiAudio: true,     // Play [sound:...] media if available
    rate: 1.0,               // 0.7 - 1.8
    voiceURI: ''             // '' = Auto (Best Natural Voice)
  };

  const hasTTS =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';

  let settings = loadSettings();
  let availableVoices = [];
  let runToken = 0;
  let pauseTimer = null;
  let startTimer = null;
  let domDebounceTimer = null;
  let currentUtterance = null; // Prevents Chromium GC from dropping onend
  let activeAudio = null;
  let isSpeaking = false;
  let lastSlideSig = '';
  let lastRevealed = false;
  let wasVisible = false;

  const ui = {
    dockBtn: null,
    modeBtns: [],
    styleBtns: [],
    voiceSelect: null,
    voiceHint: null,
    rateSlider: null,
    rateLabel: null,
    chkChoices: null,
    chkExplanation: null,
    chkAnkiAudio: null,
    btnTest: null
  };

  /* ------------------------------------------------------------------------
     SETTINGS PERSISTENCE
     ------------------------------------------------------------------------ */
  function loadSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      return Object.assign({}, DEFAULT_SETTINGS, raw || {});
    } catch (_) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (_) { /* ignore storage quota errors */ }
  }

  /* ------------------------------------------------------------------------
     VOICE SELECTION & NATURALNESS RANKING
     ------------------------------------------------------------------------ */
  function rankVoice(v) {
    if (!v) return -999;
    const name = (v.name || '').toLowerCase();
    const lang = (v.lang || '').toLowerCase();
    let score = 0;

    if (/natural|neural|online|wavenet|studio|enhanced|premium/.test(name)) score += 100;
    if (/aria|jenny|guy|ana|sonia|ryan|samantha|karen|daniel|moira|tessa|serena|ava|allison|google us english|google uk english/.test(name)) score += 45;
    if (/^en\b/.test(lang)) score += 30;
    if (/^en[-_]us/.test(lang)) score += 8;
    if (v.default) score += 5;
    if (/microsoft zira/.test(name)) score -= 12;
    if (/espeak|microsoft david|microsoft mark|microsoft george|microsoft hazel|desktop/.test(name)) score -= 28;
    return score;
  }

  function getBestVoice() {
    if (!availableVoices.length) return null;
    if (settings.voiceURI) {
      const exact = availableVoices.find((v) => v.voiceURI === settings.voiceURI || v.name === settings.voiceURI);
      if (exact) return exact;
    }
    let best = availableVoices[0];
    let bestScore = rankVoice(best);
    for (let i = 1; i < availableVoices.length; i++) {
      const sc = rankVoice(availableVoices[i]);
      if (sc > bestScore) {
        best = availableVoices[i];
        bestScore = sc;
      }
    }
    return best;
  }

  function refreshVoices() {
    if (!hasTTS) return;
    try {
      const list = window.speechSynthesis.getVoices() || [];
      if (list.length > 0) {
        availableVoices = list.slice().sort((a, b) => rankVoice(b) - rankVoice(a));
        populateVoiceSelect();
      }
    } catch (_) { /* ignore restricted WebView */ }
  }

  function populateVoiceSelect() {
    if (!ui.voiceSelect) return;
    const prev = settings.voiceURI || '';
    ui.voiceSelect.innerHTML = '';

    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = 'Auto (Best Natural Voice)';
    ui.voiceSelect.appendChild(autoOpt);

    availableVoices.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      const tag = /natural|neural|online/i.test(v.name) ? ' ★' : '';
      opt.textContent = `${v.name} (${v.lang})${tag}`;
      ui.voiceSelect.appendChild(opt);
    });

    ui.voiceSelect.value = prev;
    if (ui.voiceSelect.value !== prev) {
      ui.voiceSelect.value = '';
    }

    if (ui.voiceHint) {
      const active = getBestVoice();
      ui.voiceHint.textContent = active
        ? `Active: ${active.name} (${active.lang})`
        : 'Using browser default voice (Edge/Chrome/Android offer the most natural voices)';
    }
  }

  /* ------------------------------------------------------------------------
     TEXT NORMALIZATION & DYNAMIC PROSODY CHUNKER
     ------------------------------------------------------------------------ */
  function extractCleanText(node) {
    if (!node) return '';
    const clone = node.cloneNode(true);
    clone.querySelectorAll('.slide-img-missing, .explanation-header, .direct-answer-header, button, script, style').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeForSpeech(raw) {
    if (!raw) return '';
    return String(raw)
      .replace(/\[img:[^\]]*\]/gi, ' ')
      .replace(/\[sound:[^\]]*\]/gi, ' ')
      .replace(/_{2,}/g, ' blank ')
      .replace(/->|→/g, ' leads to ')
      .replace(/<-|←/g, ' from ')
      .replace(/!=|≠/g, ' is not equal to ')
      .replace(/>=|≥/g, ' greater than or equal to ')
      .replace(/<=|≤/g, ' less than or equal to ')
      .replace(/≈/g, ' approximately ')
      .replace(/±/g, ' plus or minus ')
      .replace(/×/g, ' times ')
      .replace(/÷/g, ' divided by ')
      .replace(/°\s*C\b/g, ' degrees Celsius')
      .replace(/°\s*F\b/g, ' degrees Fahrenheit')
      .replace(/°/g, ' degrees')
      .replace(/\bm\/s²\b/gi, 'meters per second squared')
      .replace(/\bm\/s\^2\b/gi, 'meters per second squared')
      .replace(/\bkPa\b/g, 'kilopascals')
      .replace(/\bMPa\b/g, 'megapascals')
      .replace(/\bGPa\b/g, 'gigapascals')
      .replace(/[*_`#]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function splitIntoSentences(text) {
    const clean = normalizeForSpeech(text);
    if (!clean) return [];

    // Split on sentence boundaries without lookbehind (WebView/Safari safe)
    const rough = clean
      .replace(/([.!?]+)\s+/g, '$1\n')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    // Sub-split long sentences (>135 chars) on clauses so Chrome never hits the 15s cutoff
    const out = [];
    rough.forEach((sent) => {
      if (sent.length <= 135) {
        out.push(sent);
        return;
      }
      const parts = sent.replace(/([;:,—–])\s+/g, '$1\n').split('\n');
      let buf = '';
      parts.forEach((p) => {
        const piece = p.trim();
        if (!piece) return;
        if (buf && (buf.length + piece.length + 1) > 135) {
          out.push(buf);
          buf = piece;
        } else {
          buf = buf ? `${buf} ${piece}` : piece;
        }
      });
      if (buf) out.push(buf);
    });

    return out;
  }

  function pushTextChunks(queue, text, role) {
    const sentences = splitIntoSentences(text);
    sentences.forEach((sent, idx) => {
      // Split out parenthetical asides for natural vocal drop
      const segments = settings.expressive
        ? sent.split(/(\([^)]{2,90}\))/g).map((s) => s.trim()).filter(Boolean)
        : [sent];

      segments.forEach((seg) => {
        const isParen = /^\(.*\)$/.test(seg);
        const speakText = isParen ? seg.slice(1, -1).trim() : seg;
        if (!speakText) return;

        let pitch = 1.0;
        let rateMul = 1.0;
        let pauseAfterMs = 130;

        if (settings.expressive) {
          const isQuestion = /\?$/.test(speakText);
          const isExclaim = /!$/.test(speakText);
          const wave = ((idx % 3) - 1) * 0.025; // Subtle non-monotonous contour

          if (role === 'question') {
            pitch = isParen ? 0.94 : (isQuestion ? 1.07 : (isExclaim ? 1.05 : 1.0 + wave));
            rateMul = isParen ? 1.05 : (isQuestion ? 1.01 : 0.99 + ((idx % 2) ? 0.02 : -0.01));
            pauseAfterMs = isParen ? 140 : (isQuestion ? 270 : 210);
          } else if (role === 'answer') {
            pitch = 1.03 + wave * 0.5;
            rateMul = 0.96;
            pauseAfterMs = 260;
          } else if (role === 'explanation') {
            pitch = isParen ? 0.92 : 0.96 + wave;
            rateMul = isParen ? 1.05 : 1.02;
            pauseAfterMs = 220;
          } else {
            pitch = 0.98 + wave;
            rateMul = 1.01;
            pauseAfterMs = 220;
          }
        }

        queue.push({ text: speakText, pitch, rateMul, pauseAfterMs });
      });
    });
  }

  function buildQuestionQueue(flashView) {
    const queue = [];
    const qEl = flashView.querySelector('.slide-question');
    const qText = extractCleanText(qEl);
    if (qText) {
      pushTextChunks(queue, qText, 'question');
    }

    if (settings.readChoices) {
      const rows = Array.from(flashView.querySelectorAll('.choice-row'));
      if (rows.length > 0 && queue.length > 0) {
        queue[queue.length - 1].pauseAfterMs = settings.expressive ? 320 : 180;
      }
      rows.forEach((row, idx) => {
        const raw = extractCleanText(row);
        if (!raw) return;
        const m = raw.match(/^([A-Ha-h]|[1-8])[\.\)\:\-]\s*(.+)$/);
        if (m) {
          queue.push({
            text: `${m[1]}.`,
            pitch: settings.expressive ? 1.05 : 1.0,
            rateMul: 1.0,
            pauseAfterMs: settings.expressive ? 115 : 80
          });
          pushTextChunks(queue, m[2], 'choice');
        } else {
          pushTextChunks(queue, raw, 'choice');
        }
        if (queue.length > 0 && idx < rows.length - 1) {
          queue[queue.length - 1].pauseAfterMs = settings.expressive ? 250 : 140;
        }
      });
    }
    return queue;
  }

  function buildAnswerQueue(flashView) {
    const queue = [];
    const correctRows = Array.from(flashView.querySelectorAll('.choice-row.is-correct'));
    let answerParts = [];

    if (correctRows.length > 0) {
      answerParts = correctRows.map(extractCleanText).filter(Boolean);
    } else {
      const directBox = flashView.querySelector('.direct-answer-box');
      if (directBox && isElemVisible(directBox)) {
        const directText = extractCleanText(directBox.querySelector('.direct-answer-text') || directBox);
        if (directText) answerParts.push(directText);
      }
    }

    if (answerParts.length > 0) {
      queue.push({
        text: 'Answer.',
        pitch: settings.expressive ? 1.08 : 1.0,
        rateMul: settings.expressive ? 1.03 : 1.0,
        pauseAfterMs: settings.expressive ? 170 : 100
      });
      answerParts.forEach((part) => pushTextChunks(queue, part, 'answer'));
    }

    if (settings.readExplanation) {
      const expBox = flashView.querySelector('.explanation-box');
      if (expBox && isElemVisible(expBox)) {
        const expText = extractCleanText(expBox.querySelector('.explanation-text') || expBox);
        if (expText) {
          if (queue.length > 0) {
            queue[queue.length - 1].pauseAfterMs = settings.expressive ? 300 : 160;
          }
          pushTextChunks(queue, expText, 'explanation');
        }
      }
    }

    return queue;
  }

  /* ------------------------------------------------------------------------
     ANKI [sound:...] AUDIO PLAYBACK (IF PRESENT IN DECK/MEDIA STORE)
     ------------------------------------------------------------------------ */
  function findSlideSoundUrls() {
    if (!settings.playAnkiAudio) return [];
    if (typeof state === 'undefined' || !Array.isArray(state.deck)) return [];
    const card = state.deck[state.currentIndex];
    if (!card) return [];

    const blobTexts = [card.question, card.answer, card.directAnswer, card.explanation]
      .filter(Boolean)
      .join(' ');
    const urls = [];
    const re = /\[sound:([^\]]+)\]/gi;
    let m;
    while ((m = re.exec(blobTexts)) !== null) {
      const key = m[1].trim();
      const url = resolveMediaUrl(key);
      if (url) urls.push(url);
    }
    return urls;
  }

  function resolveMediaUrl(filename) {
    if (!filename || typeof mediaStore === 'undefined') return '';
    try {
      if (typeof mediaStore.getUrl === 'function') return mediaStore.getUrl(filename) || '';
      if (typeof mediaStore.get === 'function') {
        const v = mediaStore.get(filename);
        return typeof v === 'string' ? v : (v && v.url ? v.url : '');
      }
      if (mediaStore.map && typeof mediaStore.map.get === 'function') {
        const v = mediaStore.map.get(filename) || mediaStore.map.get(filename.toLowerCase());
        return typeof v === 'string' ? v : (v && v.url ? v.url : '');
      }
    } catch (_) { /* ignore */ }
    return '';
  }

  function playAudioList(urls, token, onDone) {
    if (!urls.length || token !== runToken) {
      onDone();
      return;
    }
    let idx = 0;
    function next() {
      if (token !== runToken || idx >= urls.length) {
        activeAudio = null;
        onDone();
        return;
      }
      try {
        const audio = new Audio(urls[idx++]);
        activeAudio = audio;
        audio.onended = next;
        audio.onerror = next;
        const p = audio.play();
        if (p && typeof p.catch === 'function') p.catch(next);
      } catch (_) {
        next();
      }
    }
    next();
  }

  /* ------------------------------------------------------------------------
     SPEECH QUEUE RUNNER
     ------------------------------------------------------------------------ */
  function setSpeakingState(active) {
    isSpeaking = active;
    if (ui.dockBtn) {
      ui.dockBtn.textContent = active ? '⏹ Stop' : '🔊 Read';
      ui.dockBtn.classList.toggle('nb-btn-orange', active);
      ui.dockBtn.setAttribute('aria-pressed', String(active));
    }
  }

  function stopSpeech() {
    runToken++;
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
    if (startTimer) { clearTimeout(startTimer); startTimer = null; }
    currentUtterance = null;
    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (_) {}
      activeAudio = null;
    }
    if (hasTTS) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    setSpeakingState(false);
  }

  function speakQueue(queue, soundUrls = []) {
    stopSpeech();
    if ((!hasTTS || queue.length === 0) && soundUrls.length === 0) return;

    const token = runToken;
    setSpeakingState(true);

    const runTTS = () => {
      if (token !== runToken) return;
      if (!hasTTS || queue.length === 0) {
        setSpeakingState(false);
        return;
      }

      const voice = getBestVoice();
      const baseRate = Math.min(1.8, Math.max(0.7, Number(settings.rate) || 1.0));
      let idx = 0;

      function speakNext() {
        if (token !== runToken) return;
        if (idx >= queue.length) {
          currentUtterance = null;
          setSpeakingState(false);
          return;
        }

        const item = queue[idx++];
        try {
          const utt = new window.SpeechSynthesisUtterance(item.text);
          if (voice) {
            utt.voice = voice;
            utt.lang = voice.lang;
          }
          utt.rate = Math.min(2.0, Math.max(0.5, baseRate * (item.rateMul || 1.0)));
          utt.pitch = Math.min(1.4, Math.max(0.6, item.pitch || 1.0));
          utt.volume = 1.0;

          currentUtterance = utt;

          const finishChunk = () => {
            if (token !== runToken) return;
            const delay = idx < queue.length ? (item.pauseAfterMs || 140) : 0;
            if (delay > 0) {
              pauseTimer = setTimeout(speakNext, delay);
            } else {
              speakNext();
            }
          };

          utt.onend = finishChunk;
          utt.onerror = (ev) => {
            if (token !== runToken) return;
            const errType = ev && ev.error ? ev.error : '';
            if (errType === 'interrupted' || errType === 'canceled') return;
            finishChunk();
          };

          window.speechSynthesis.speak(utt);
        } catch (_) {
          setSpeakingState(false);
        }
      }

      // 30ms tick prevents Chromium/Safari cancel() from swallowing the next utterance
      startTimer = setTimeout(speakNext, 30);
    };

    if (soundUrls.length > 0) {
      playAudioList(soundUrls, token, runTTS);
    } else {
      runTTS();
    }
  }

  function speakCurrentSlideManual() {
    const flashView = document.getElementById('flashView');
    if (!flashView || !isElemVisible(flashView)) return;
    if (isSpeaking) {
      stopSpeech();
      return;
    }
    const revealed = isSlideRevealed(flashView);
    const queue = revealed ? buildAnswerQueue(flashView) : buildQuestionQueue(flashView);
    const sounds = revealed ? [] : findSlideSoundUrls();
    speakQueue(queue, sounds);
  }

  /* ------------------------------------------------------------------------
     SLIDE LIFECYCLE OBSERVER (ZERO EDITS TO player.js)
     ------------------------------------------------------------------------ */
  function isElemVisible(node) {
    if (!node || node.classList.contains('hidden')) return false;
    try {
      const style = window.getComputedStyle(node);
      return style.display !== 'none' && style.visibility !== 'hidden';
    } catch (_) {
      return true;
    }
  }

  function isSlideRevealed(flashView) {
    if (flashView.querySelector('.choice-row.is-correct')) return true;
    const directBox = flashView.querySelector('.direct-answer-box');
    if (directBox && isElemVisible(directBox)) return true;
    const expBox = flashView.querySelector('.explanation-box');
    if (expBox && isElemVisible(expBox)) return true;
    return false;
  }

  function getSlideSignature(flashView) {
    const idxPart = (typeof state !== 'undefined' && typeof state.currentIndex === 'number')
      ? String(state.currentIndex)
      : '';
    const qText = extractCleanText(flashView.querySelector('.slide-question'));
    const cText = Array.from(flashView.querySelectorAll('.choice-row'))
      .map(extractCleanText)
      .join('|');
    return `${idxPart}::${qText}::${cText}`;
  }

  function handleSlideDomMutation() {
    const flashView = document.getElementById('flashView');
    const visible = Boolean(flashView && isElemVisible(flashView));

    if (!visible) {
      if (wasVisible) {
        wasVisible = false;
        lastSlideSig = '';
        lastRevealed = false;
        stopSpeech();
      }
      return;
    }

    wasVisible = true;
    const sig = getSlideSignature(flashView);
    const revealed = isSlideRevealed(flashView);

    // 1. New slide entered
    if (sig && sig !== lastSlideSig) {
      lastSlideSig = sig;
      lastRevealed = revealed;
      stopSpeech();

      if (settings.autoReadMode === 'question' || settings.autoReadMode === 'qa') {
        const sounds = findSlideSoundUrls();
        const queue = buildQuestionQueue(flashView);
        speakQueue(queue, sounds);
      }
      return;
    }

    // 2. Answer revealed on current slide
    if (!lastRevealed && revealed) {
      lastRevealed = true;
      if (settings.autoReadMode === 'qa') {
        speakQueue(buildAnswerQueue(flashView));
      }
      return;
    }

    // 3. Answer hidden again
    if (lastRevealed && !revealed) {
      lastRevealed = false;
      stopSpeech();
    }
  }

  function attachSlideObserver() {
    const flashView = document.getElementById('flashView');
    if (!flashView || typeof MutationObserver === 'undefined') return;

    const obs = new MutationObserver(() => {
      if (domDebounceTimer) clearTimeout(domDebounceTimer);
      domDebounceTimer = setTimeout(handleSlideDomMutation, 45);
    });

    obs.observe(flashView, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'style']
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) stopSpeech();
    });

    window.addEventListener('beforeunload', stopSpeech);
  }

  /* ------------------------------------------------------------------------
     SCOPED STYLES & UI INJECTION (SETTINGS MODAL + CONTROL DOCK)
     ------------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('flashdeckVoiceStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckVoiceStyles';
    style.textContent = `
      .voice-settings-panel {
        border: var(--border-thick, 3px solid #000);
        border-radius: 6px;
        padding: 0.85rem;
        background: var(--bg-workspace, #F4F4EE);
        display: flex;
        flex-direction: column;
        gap: 0.75rem;
      }
      .voice-panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        font-size: 0.82rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .voice-seg-3 {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.45rem;
      }
      .voice-seg-2 {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 0.45rem;
      }
      .voice-select-row {
        display: flex;
        gap: 0.45rem;
        align-items: center;
      }
      .voice-select {
        flex: 1;
        min-width: 0;
        padding: 0.42rem 0.55rem;
        font-size: 0.86rem;
      }
      .voice-hint {
        font-size: 0.76rem;
        color: var(--ink-muted, #555);
      }
      .voice-range-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 0.82rem;
        font-weight: 700;
      }
      .voice-unsupported {
        font-size: 0.84rem;
        color: var(--ink-muted, #555);
      }
      html[data-theme="dark"] .voice-settings-panel {
        background: var(--bg-subtle, #1A1A1A);
        border-color: var(--border-color, #303030);
      }
    `;
    document.head.appendChild(style);
  }

  function injectSettingsUI() {
    const modalBody = document.querySelector('#settingsModal .modal-body');
    if (!modalBody || document.getElementById('voiceSettingsPanel')) return;

    const panel = document.createElement('div');
    panel.id = 'voiceSettingsPanel';
    panel.className = 'voice-settings-panel';

    if (!hasTTS) {
      panel.innerHTML = `
        <div class="voice-panel-head"><span>Voice Reading</span></div>
        <div class="voice-unsupported">Speech synthesis is not supported in this browser or WebView.</div>
      `;
      modalBody.appendChild(panel);
      return;
    }

    panel.innerHTML = `
      <div class="voice-panel-head">
        <span>Voice Reading (Auto-Speak)</span>
        <button id="btnVoiceTest" type="button" class="nb-btn nb-btn-sm">Test Voice</button>
      </div>

      <div class="setting-group">
        <label class="field-label">Auto-Read Mode</label>
        <div class="voice-seg-3">
          <button type="button" class="seg-btn" data-voice-mode="off">OFF</button>
          <button type="button" class="seg-btn" data-voice-mode="question">QUESTION</button>
          <button type="button" class="seg-btn" data-voice-mode="qa">Q + ANSWER</button>
        </div>
      </div>

      <div class="setting-group">
        <label class="field-label">Delivery Style</label>
        <div class="voice-seg-2">
          <button type="button" class="seg-btn" data-voice-style="expressive">NATURAL (EXPRESSIVE)</button>
          <button type="button" class="seg-btn" data-voice-style="flat">FLAT</button>
        </div>
      </div>

      <div class="setting-group">
        <label class="field-label" for="selVoiceChoice">Voice</label>
        <div class="voice-select-row">
          <select id="selVoiceChoice" class="nb-input voice-select"></select>
        </div>
        <div id="voiceActiveHint" class="voice-hint"></div>
      </div>

      <div class="setting-group">
        <div class="voice-range-head">
          <label for="rngVoiceRate">Reading Speed</label>
          <span id="lblVoiceRate" class="nb-badge">1.0x</span>
        </div>
        <input id="rngVoiceRate" type="range" min="0.7" max="1.8" step="0.05" value="1.0" />
      </div>

      <label class="toggle-row">
        <span>Read Choices Aloud</span>
        <input id="chkVoiceChoices" type="checkbox" class="nb-checkbox" />
      </label>

      <label class="toggle-row">
        <span>Read Explanation on Reveal</span>
        <input id="chkVoiceExplanation" type="checkbox" class="nb-checkbox" />
      </label>

      <label class="toggle-row">
        <span>Play Deck Audio ([sound:])</span>
        <input id="chkVoiceAnkiAudio" type="checkbox" class="nb-checkbox" />
      </label>
    `;

    modalBody.appendChild(panel);

    ui.modeBtns = Array.from(panel.querySelectorAll('[data-voice-mode]'));
    ui.styleBtns = Array.from(panel.querySelectorAll('[data-voice-style]'));
    ui.voiceSelect = panel.querySelector('#selVoiceChoice');
    ui.voiceHint = panel.querySelector('#voiceActiveHint');
    ui.rateSlider = panel.querySelector('#rngVoiceRate');
    ui.rateLabel = panel.querySelector('#lblVoiceRate');
    ui.chkChoices = panel.querySelector('#chkVoiceChoices');
    ui.chkExplanation = panel.querySelector('#chkVoiceExplanation');
    ui.chkAnkiAudio = panel.querySelector('#chkVoiceAnkiAudio');
    ui.btnTest = panel.querySelector('#btnVoiceTest');

    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.autoReadMode = btn.dataset.voiceMode;
        saveSettings();
        syncSettingsUI();
        if (settings.autoReadMode === 'off') stopSpeech();
      });
    });

    ui.styleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.expressive = btn.dataset.voiceStyle === 'expressive';
        saveSettings();
        syncSettingsUI();
      });
    });

    ui.voiceSelect.addEventListener('change', () => {
      settings.voiceURI = ui.voiceSelect.value;
      saveSettings();
      populateVoiceSelect();
    });

    ui.rateSlider.addEventListener('input', () => {
      settings.rate = Number(ui.rateSlider.value);
      saveSettings();
      syncSettingsUI();
    });

    ui.chkChoices.addEventListener('change', () => {
      settings.readChoices = ui.chkChoices.checked;
      saveSettings();
    });

    ui.chkExplanation.addEventListener('change', () => {
      settings.readExplanation = ui.chkExplanation.checked;
      saveSettings();
    });

    ui.chkAnkiAudio.addEventListener('change', () => {
      settings.playAnkiAudio = ui.chkAnkiAudio.checked;
      saveSettings();
    });

    ui.btnTest.addEventListener('click', () => {
      if (isSpeaking) {
        stopSpeech();
        return;
      }
      const sample = [];
      pushTextChunks(sample, 'Which law relates stress and strain in the elastic region? (Hint: think of springs.)', 'question');
      sample.push({ text: 'Answer.', pitch: settings.expressive ? 1.08 : 1.0, rateMul: 1.02, pauseAfterMs: 170 });
      pushTextChunks(sample, "Hooke's Law!", 'answer');
      speakQueue(sample);
    });

    syncSettingsUI();
    populateVoiceSelect();
  }

  function syncSettingsUI() {
    ui.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.voiceMode === settings.autoReadMode));
    ui.styleBtns.forEach((b) => b.classList.toggle('active', (b.dataset.voiceStyle === 'expressive') === Boolean(settings.expressive)));
    if (ui.rateSlider) ui.rateSlider.value = String(settings.rate);
    if (ui.rateLabel) ui.rateLabel.textContent = `${Number(settings.rate).toFixed(2).replace(/0$/, '')}x`;
    if (ui.chkChoices) ui.chkChoices.checked = Boolean(settings.readChoices);
    if (ui.chkExplanation) ui.chkExplanation.checked = Boolean(settings.readExplanation);
    if (ui.chkAnkiAudio) ui.chkAnkiAudio.checked = Boolean(settings.playAnkiAudio);
  }

  function injectDockButton() {
    if (!hasTTS) return;
    const dock = document.querySelector('.control-dock');
    if (!dock || document.getElementById('btnVoiceSpeak')) return;

    const btn = document.createElement('button');
    btn.id = 'btnVoiceSpeak';
    btn.type = 'button';
    btn.className = 'nb-btn nb-btn-sm';
    btn.textContent = '🔊 Read';
    btn.title = 'Read current slide aloud (Shortcut: V)';
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-kbd', 'V');
    btn.addEventListener('click', speakCurrentSlideManual);

    dock.appendChild(btn);
    ui.dockBtn = btn;
  }

  function bindKeyboardShortcut() {
    if (!hasTTS) return;
    document.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable)) return;
      if (e.key === 'v' || e.key === 'V') {
        const flashView = document.getElementById('flashView');
        if (flashView && isElemVisible(flashView)) {
          e.preventDefault();
          speakCurrentSlideManual();
        }
      }
    });
  }

  /* ------------------------------------------------------------------------
     BOOT
     ------------------------------------------------------------------------ */
  function boot() {
    injectStyles();
    injectSettingsUI();
    injectDockButton();
    attachSlideObserver();
    bindKeyboardShortcut();

    if (hasTTS) {
      refreshVoices();
      try {
        window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
      } catch (_) {
        window.speechSynthesis.onvoiceschanged = refreshVoices;
      }
      // Chromium/Android WebView fallback retries
      setTimeout(refreshVoices, 250);
      setTimeout(refreshVoices, 1000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();