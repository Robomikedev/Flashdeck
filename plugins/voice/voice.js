'use strict';

/* ==========================================================================
   FLASHDECK ENGLISH AI VOICE PLUGIN (plugins/voice/voice.js)
   Instant-Start Gapless Kokoro-82M Neural English (WebGPU-first + WASM fallback,
   silent slide pre-warming, internal silence tightening, Web Audio timeline)
   + Strict English-Only Browser Fallback
   Self-contained: set window.FLASHDECK_VOICE_ENABLED = false or delete plugins/voice/
   ========================================================================== */
(function initFlashdeckVoicePlugin() {
  if (window.FLASHDECK_VOICE_ENABLED === false) return;
  if (window.__FLASHDECK_VOICE_LOADED__) return;
  window.__FLASHDECK_VOICE_LOADED__ = true;

  const STORAGE_KEY = 'flashdeck_voice_settings_v2';
  const LEGACY_KEY = 'flashdeck_voice_settings_v1';
  const DEFAULT_LANG = 'en-US';
  const AI_CACHE_LIMIT = 64;
  const PREFETCH_AHEAD = 3;
  const IS_FILE_PROTO = typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';

  // Curated English-only Kokoro-82M studio voices (zero non-English bloat)
  const AI_VOICES = [
    { id: 'af_heart', label: 'Heart \u2014 US Female (Warm & Natural)' },
    { id: 'af_bella', label: 'Bella \u2014 US Female (Bright & Expressive)' },
    { id: 'af_nicole', label: 'Nicole \u2014 US Female (Calm & Clear)' },
    { id: 'am_michael', label: 'Michael \u2014 US Male (Clear & Steady)' },
    { id: 'bf_emma', label: 'Emma \u2014 UK Female (British English)' }
  ];

  const DEFAULT_SETTINGS = {
    engine: 'ai',          // 'ai' (Kokoro-82M) | 'browser' (Instant English TTS)
    aiVoice: 'af_heart',
    aiCached: false,       // Auto-warm AI worker from offline cache on entering slides
    autoReadMode: 'off',   // 'off' | 'question' | 'qa'
    readChoices: true,
    readExplanation: true,
    playAnkiAudio: true,
    rate: 1.0,             // 0.7 - 1.5
    voiceURI: ''           // '' = Auto (Best English Browser Voice)
  };

  // Strict English-only browser voice filter (blocks Chinese & all non-English voices)
  const RE_STRICT_EN_LANG = /^en(?:[-_](?:us|gb|au|ca|nz|ie|in|ph|sg|za))?$/i;
  const RE_NON_ASCII = /[^\x20-\x7E]/;
  const RE_FOREIGN_NAME = /\b(chinese|mandarin|cantonese|taiwan|hong\s*kong|mainland|japanese|korean|spanish|french|german|italian|portuguese|russian|arabic|hindi|thai|vietnamese|indonesian|malay|turkish|polish|dutch|swedish|norwegian|danish|finnish|czech|greek|hebrew|ukrainian|multilingual|zh|ja|ko|es|fr|de|pt|ru|ar|hi)\b/i;
  const RE_NOVELTY = /\b(albert|bad news|bahh|bells|boing|bubbles|cellos|espeak|flo|fred|good news|grandma|grandpa|jester|junior|kathy|organ|ralph|reed|rocko|sandy|shelley|superstar|trinoids|whisper|wobble|zarvox)\b/i;
  const RE_NEURAL = /natural|neural|online|wavenet|studio|enhanced|premium|siri|google (us|uk) english/i;
  const RE_TOP_EN = /\b(aria|jenny|andrew|brian|ava|emma|guy|sonia|ryan|libby|steffan|christopher|michelle|eric|ana|zoe|evan|allison|samantha|daniel|serena|karen|moira|tessa|tom|nicky|aaron)\b|google (us|uk) english/i;
  const RE_LEGACY = /microsoft (david|mark|zira|george|hazel|susan)\b|\bdesktop\b/i;

  // English + STEM speech normalization rules (Safari/WebView safe, no lookbehinds)
  const SPEECH_RULES = [
    [/\[\[IMG(?:_STACK)?:[^\]]*\]\]/gi, ' '],
    [/!\[[^\]]*\]\([^)\s]+\)/g, ' '],
    [/\[(?:img|sound):[^\]]*\]/gi, ' '],
    [/[\u2018\u2019]/g, "'"],
    [/[\u201C\u201D]/g, '"'],
    [/\u2026|\.{3}/g, ', '],
    [/\s*[\u2013\u2014]\s*/g, ', '],
    [/_{2,}/g, ' blank '],
    [/\bsqrt\s*\(([^)]+)\)/gi, ' square root of $1 '],
    [/\bsqrt\b/gi, 'square root'],
    [/\u221A\s*\(([^)]+)\)/g, ' square root of $1 '],
    [/\u221A\s*([A-Za-z0-9.]+)/g, ' square root of $1 '],
    [/\u221A/g, ' square root of '],
    [/\u03C0/g, ' pi '],
    [/\b1\/2\b/g, 'one half'],
    [/\b1\/3\b/g, 'one third'],
    [/\b2\/3(?:rds?)?\b/gi, 'two thirds'],
    [/\b1\/4\b/g, 'one quarter'],
    [/\b3\/4\b/g, 'three quarters'],
    [/\b1\/8\b/g, 'one eighth'],
    [/\b3\/8\b/g, 'three eighths'],
    [/\b5\/8\b/g, 'five eighths'],
    [/\b7\/8\b/g, 'seven eighths'],
    [/\u00B0\s*C\b/g, ' degrees Celsius'],
    [/\u00B0\s*F\b/g, ' degrees Fahrenheit'],
    [/\u00B0/g, ' degrees'],
    [/(\d)\s*\u2033/g, '$1 inches'],
    [/\bfps(?:\u00B2|\^2)\b/gi, 'feet per second squared'],
    [/\bips(?:\u00B2|\^2)\b/gi, 'inches per second squared'],
    [/\bm\/s(?:\u00B2|\^2)\b/gi, 'meters per second squared'],
    [/\bcm\/s(?:\u00B2|\^2)\b/gi, 'centimeters per second squared'],
    [/\bft\/s(?:\u00B2|\^2)\b/gi, 'feet per second squared'],
    [/\bm\/s\b/gi, 'meters per second'],
    [/\bcm\/s\b/gi, 'centimeters per second'],
    [/\bft\/s\b/gi, 'feet per second'],
    [/\bfpm\b/gi, 'feet per minute'],
    [/\brpm\b/gi, 'R P M'],
    [/\bpsi\b/gi, 'P S I'],
    [/\bksi\b/gi, 'K S I'],
    [/\bkPa\b/g, 'kilopascals'],
    [/\bMPa\b/g, 'megapascals'],
    [/\bGPa\b/g, 'gigapascals'],
    [/\bkW\b/g, 'kilowatts'],
    [/\bMW\b/g, 'megawatts'],
    [/\bkJ\b/g, 'kilojoules'],
    [/\bMJ\b/g, 'megajoules'],
    [/\bkHz\b/g, 'kilohertz'],
    [/\bMHz\b/g, 'megahertz'],
    [/\bHz\b/g, 'hertz'],
    [/\bsq\.\s*in\.?/gi, 'square inches'],
    [/\bsq\.\s*ft\.?/gi, 'square feet'],
    [/\bsq\.\s*cm\.?\b/gi, 'square centimeters'],
    [/\bsq\.\s*m\.?\b/gi, 'square meters'],
    [/\bsq\./gi, 'square'],
    [/\bcu\.\s*in\.?/gi, 'cubic inches'],
    [/\bcu\.\s*ft\.?/gi, 'cubic feet'],
    [/\bcu\.\s*m\.?\b/gi, 'cubic meters'],
    [/(\d)\s*mm\b/g, '$1 millimeters'],
    [/(\d)\s*cm\b/g, '$1 centimeters'],
    [/(\d)\s*km\b/g, '$1 kilometers'],
    [/(\d)\s*kg\b/g, '$1 kilograms'],
    [/(\d)\s*mg\b/g, '$1 milligrams'],
    [/(\d)\s*in\.(?!\w)/g, '$1 inches'],
    [/(\d)\s*ft\.(?!\w)/g, '$1 feet'],
    [/(\d)\s*lbs?\.(?!\w)/gi, '$1 pounds'],
    [/\u00B2/g, ' squared'],
    [/\u00B3/g, ' cubed'],
    [/\^2\b/g, ' squared'],
    [/\^3\b/g, ' cubed'],
    [/\^(-?\d+)/g, ' to the power of $1'],
    [/(\d)([a-z])(?=\s+(?:squared|cubed)\b)/g, '$1 $2'],
    [/\be\.g\.,?/gi, 'for example,'],
    [/\bi\.e\.,?/gi, 'that is,'],
    [/\betc\./gi, 'et cetera'],
    [/\bvs\./gi, 'versus'],
    [/\bapprox\./gi, 'approximately'],
    [/\bFig\.\s*/gi, 'Figure '],
    [/\bEq\.\s*/gi, 'Equation '],
    [/\bNo\.\s*(?=\d)/gi, 'Number '],
    [/->|\u2192/g, ' leads to '],
    [/<-|\u2190/g, ' from '],
    [/!=|\u2260/g, ' is not equal to '],
    [/>=|\u2265/g, ' greater than or equal to '],
    [/<=|\u2264/g, ' less than or equal to '],
    [/\u2248/g, ' approximately '],
    [/\u00B1/g, ' plus or minus '],
    [/\u00D7/g, ' times '],
    [/\u00F7/g, ' divided by '],
    [/\s*=\s*/g, ' equals '],
    [/\s+\+\s+/g, ' plus '],
    [/\b(Volt|Ampere|Joule|Coulomb|Newton|Watt|gram|kilogram|meter|foot|inch|pound)s?\/(Ampere|Volt|Coulomb|second|minute|hour|meter|foot|inch|kg|m|s)\b/gi, '$1 per $2'],
    [/\band\/or\b/gi, 'and or'],
    [/\b(he|his|him)\/(she|her)\b/gi, '$1 or $2'],
    [/\b([A-Za-z]{3,})\/([A-Za-z]{3,})\b/g, '$1 or $2'],
    [/\b([A-Za-z0-9]+)\/([A-Za-z0-9]+)\b/g, '$1 over $2'],
    [/\s*\(([^()]{2,120})\)/g, ', $1,'],
    [/[*_`#]/g, ''],
    [/,\s*,+/g, ', '],
    [/\s+([,.;:!?])/g, '$1'],
    [/,\s*([.?!;:])/g, '$1'],
    [/:\s*$/, '.'],
    [/\s+/g, ' ']
  ];

  const hasBrowserTTS =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined';

  const hasAudioCtx =
    typeof window !== 'undefined' &&
    Boolean(window.AudioContext || window.webkitAudioContext);

  const canUseAI = !IS_FILE_PROTO && typeof Worker !== 'undefined' && hasAudioCtx;

  let settings = loadSettings();
  let englishBrowserVoices = [];
  let runToken = 0;
  let bgToken = 0;
  let pauseTimer = null;
  let startTimer = null;
  let keepAliveTimer = null;
  let stallWatchTimer = null;
  let domDebounceTimer = null;
  let currentUtterance = null;
  let activeAudio = null;
  let audioCtx = null;
  const scheduledSources = new Set();
  let isSpeaking = false;
  let lastSlideSig = '';
  let lastRevealed = false;
  let wasVisible = false;

  // Kokoro AI Worker state
  let aiWorker = null;
  let aiState = 'idle';   // 'idle' | 'loading' | 'ready' | 'error'
  let aiDevice = 'wasm';  // 'webgpu' | 'wasm'
  let aiProgressPct = 0;
  let aiStatusText = '';
  let aiLoadPromise = null;
  let aiLoadResolve = null;
  let aiLoadReject = null;
  let aiReqSeq = 1;
  const aiPending = new Map();     // reqId -> { resolve, reject, token, priority }
  const aiInFlight = new Map();    // cacheKey -> Promise<entry|null> (dedupes bg + fg)
  const aiAudioCache = new Map();  // LRU: cacheKey -> { wavBuffer, audioBuffer }

  const ui = {
    dockBtn: null,
    engineBtns: [],
    modeBtns: [],
    aiGroup: null,
    browserGroup: null,
    aiVoiceSelect: null,
    aiStatusBox: null,
    aiProgressWrap: null,
    aiProgressFill: null,
    btnLoadAI: null,
    browserVoiceSelect: null,
    browserVoiceHint: null,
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
      const v2 = localStorage.getItem(STORAGE_KEY);
      const raw = v2 ? JSON.parse(v2) : JSON.parse(localStorage.getItem(LEGACY_KEY) || '{}');
      const merged = Object.assign({}, DEFAULT_SETTINGS, raw || {});
      merged.rate = Math.min(1.5, Math.max(0.7, Number(merged.rate) || 1.0));
      if (!['off', 'question', 'qa'].includes(merged.autoReadMode)) merged.autoReadMode = 'off';
      if (!['ai', 'browser'].includes(merged.engine)) merged.engine = 'ai';
      if (!AI_VOICES.some((v) => v.id === merged.aiVoice)) merged.aiVoice = 'af_heart';
      if (!v2) merged.voiceURI = '';
      merged.aiCached = Boolean(merged.aiCached);
      return merged;
    } catch (_) {
      return Object.assign({}, DEFAULT_SETTINGS);
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        engine: settings.engine,
        aiVoice: settings.aiVoice,
        aiCached: Boolean(settings.aiCached),
        autoReadMode: settings.autoReadMode,
        readChoices: Boolean(settings.readChoices),
        readExplanation: Boolean(settings.readExplanation),
        playAnkiAudio: Boolean(settings.playAnkiAudio),
        rate: settings.rate,
        voiceURI: settings.voiceURI || ''
      }));
    } catch (_) { /* ignore storage quota errors */ }
  }

  function notify(msg) {
    if (typeof window.showToast === 'function') {
      try { window.showToast(msg); } catch (_) {}
    }
  }

  function isAIActive() {
    return settings.engine === 'ai' && canUseAI;
  }

  /* ------------------------------------------------------------------------
     KOKORO-82M ENGLISH AI ENGINE (WEBGPU-FIRST + PREWARM + DEDUPED CACHE)
     ------------------------------------------------------------------------ */
  function ensureAudioContext() {
    if (!hasAudioCtx) return null;
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function getWorkerUrl() {
    const vTag = document.getElementById('appVersion');
    const q = vTag ? '?v=' + encodeURIComponent(vTag.textContent.trim()) : '';
    return new URL('plugins/voice/kokoro-worker.js' + q, window.location.href).href;
  }

  function updateAIStatusUI() {
    if (ui.aiStatusBox) {
      if (IS_FILE_PROTO) {
        ui.aiStatusBox.textContent = 'AI Voice runs on your live HTTPS site or localhost. Using English Browser Voice on file://.';
      } else if (!canUseAI) {
        ui.aiStatusBox.textContent = 'AI Voice is unavailable in this browser. Using English Browser Voice.';
      } else if (aiState === 'loading') {
        ui.aiStatusBox.textContent = `${aiStatusText || 'Loading English AI Voice...'} (${aiProgressPct}%)`;
      } else if (aiState === 'ready') {
        const hw = aiDevice === 'webgpu' ? 'WebGPU fast mode' : 'CPU mode';
        ui.aiStatusBox.textContent = `English AI Voice ready (${hw}, cached offline). Slides pre-buffer automatically.`;
      } else if (aiState === 'error') {
        ui.aiStatusBox.textContent = aiStatusText || 'Could not load AI Voice. Check internet connection for the 1-time download.';
      } else {
        ui.aiStatusBox.textContent = 'Studio-grade English AI voice (auto-uses WebGPU when available, cached offline).';
      }
    }

    if (ui.aiProgressWrap && ui.aiProgressFill) {
      const showBar = aiState === 'loading';
      ui.aiProgressWrap.classList.toggle('hidden', !showBar);
      ui.aiProgressFill.style.width = `${aiProgressPct}%`;
    }

    if (ui.btnLoadAI) {
      ui.btnLoadAI.classList.toggle('hidden', !canUseAI);
      if (aiState === 'ready') {
        ui.btnLoadAI.textContent = aiDevice === 'webgpu' ? 'AI Ready (GPU) \u2713' : 'AI Ready \u2713';
        ui.btnLoadAI.disabled = true;
      } else if (aiState === 'loading') {
        ui.btnLoadAI.textContent = `Loading ${aiProgressPct}%`;
        ui.btnLoadAI.disabled = true;
      } else {
        ui.btnLoadAI.textContent = 'Load AI Voice';
        ui.btnLoadAI.disabled = false;
      }
    }

    if (ui.dockBtn && isSpeaking && aiState === 'loading') {
      ui.dockBtn.textContent = `\u23F3 ${aiProgressPct}%`;
    }
  }

  function ensureAIWorker() {
    if (!canUseAI) return null;
    if (aiWorker) return aiWorker;

    aiWorker = new Worker(getWorkerUrl(), { type: 'module' });
    aiWorker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.type === 'progress') {
        aiState = 'loading';
        aiProgressPct = Math.min(99, Math.max(1, Number(msg.pct) || 1));
        aiStatusText = msg.stage || 'Loading English AI voice...';
        updateAIStatusUI();
        return;
      }
      if (msg.type === 'ready') {
        aiState = 'ready';
        aiDevice = msg.device === 'webgpu' ? 'webgpu' : 'wasm';
        aiProgressPct = 100;
        aiStatusText = '';
        if (!settings.aiCached) {
          settings.aiCached = true;
          saveSettings();
        }
        updateAIStatusUI();
        if (aiLoadResolve) {
          aiLoadResolve();
          aiLoadResolve = null;
          aiLoadReject = null;
        }
        // Immediately pre-buffer the active slide if user is already presenting
        const fv = document.getElementById('flashView');
        if (fv && isElemVisible(fv) && isAIActive() && !isSpeaking) {
          prewarmCurrentAndNextSlide(fv);
        }
        return;
      }
      if (msg.type === 'error') {
        aiState = 'error';
        aiStatusText = msg.message || 'Failed to load AI voice.';
        updateAIStatusUI();
        if (aiLoadReject) {
          aiLoadReject(new Error(aiStatusText));
          aiLoadResolve = null;
          aiLoadReject = null;
        }
        aiLoadPromise = null;
        return;
      }
      if (msg.type === 'audio' && aiPending.has(msg.id)) {
        const p = aiPending.get(msg.id);
        aiPending.delete(msg.id);
        p.resolve(msg.wavBuffer);
        return;
      }
      if (msg.type === 'cancelled' && aiPending.has(msg.id)) {
        const p = aiPending.get(msg.id);
        aiPending.delete(msg.id);
        p.resolve(null);
        return;
      }
      if (msg.type === 'gen_error' && aiPending.has(msg.id)) {
        const p = aiPending.get(msg.id);
        aiPending.delete(msg.id);
        p.reject(new Error(msg.message || 'AI synthesis error'));
      }
    });

    aiWorker.addEventListener('error', (err) => {
      aiState = 'error';
      aiStatusText = (err && err.message) || 'AI worker failed to start.';
      updateAIStatusUI();
      if (aiLoadReject) {
        aiLoadReject(new Error(aiStatusText));
        aiLoadResolve = null;
        aiLoadReject = null;
      }
      aiPending.forEach((p) => p.reject(new Error(aiStatusText)));
      aiPending.clear();
      aiInFlight.clear();
      aiLoadPromise = null;
      try { aiWorker.terminate(); } catch (_) {}
      aiWorker = null;
    });

    return aiWorker;
  }

  function loadAIModel() {
    if (!canUseAI) return Promise.reject(new Error('AI Voice requires HTTPS or localhost.'));
    if (aiState === 'ready') return Promise.resolve();
    if (aiLoadPromise) return aiLoadPromise;

    const w = ensureAIWorker();
    aiState = 'loading';
    aiProgressPct = 1;
    aiStatusText = 'Starting English AI voice...';
    updateAIStatusUI();

    aiLoadPromise = new Promise((resolve, reject) => {
      aiLoadResolve = resolve;
      aiLoadReject = reject;
      w.postMessage({ type: 'load' });
    });

    return aiLoadPromise;
  }

  function getAICacheKey(voiceId, speed, text) {
    return `${voiceId}|${speed.toFixed(2)}|${text}`;
  }

  function putAudioCache(key, entry) {
    if (aiAudioCache.has(key)) aiAudioCache.delete(key);
    aiAudioCache.set(key, entry);
    while (aiAudioCache.size > AI_CACHE_LIMIT) {
      const oldest = aiAudioCache.keys().next().value;
      aiAudioCache.delete(oldest);
    }
  }

  function requestWavFromWorker(text, voiceId, speed, priority, jobToken) {
    const cacheKey = getAICacheKey(voiceId, speed, text);
    if (aiAudioCache.has(cacheKey)) {
      const hit = aiAudioCache.get(cacheKey);
      putAudioCache(cacheKey, hit);
      return Promise.resolve(hit);
    }

    // Deduplicate: if background prewarm is already generating this exact chunk, reuse it!
    if (aiInFlight.has(cacheKey)) {
      return aiInFlight.get(cacheKey);
    }

    const promise = (async () => {
      await loadAIModel();
      if (priority === 'high' && jobToken !== runToken) return null;
      if (priority === 'bg' && jobToken !== bgToken) return null;

      const w = ensureAIWorker();
      const id = aiReqSeq++;

      const wavBuffer = await new Promise((resolve, reject) => {
        aiPending.set(id, { resolve, reject, token: jobToken, priority });
        w.postMessage({ type: 'generate', id, token: jobToken, priority, text, voice: voiceId, speed });
      });

      if (!wavBuffer) return null;

      // Eagerly decode into AudioBuffer if AudioContext already exists; otherwise keep raw WAV
      let audioBuffer = null;
      if (audioCtx) {
        try {
          audioBuffer = await audioCtx.decodeAudioData(wavBuffer.slice(0));
        } catch (_) {
          audioBuffer = null;
        }
      }

      const entry = { wavBuffer: audioBuffer ? null : wavBuffer, audioBuffer };
      putAudioCache(cacheKey, entry);
      return entry;
    })().finally(() => {
      if (aiInFlight.get(cacheKey) === promise) {
        aiInFlight.delete(cacheKey);
      }
    });

    aiInFlight.set(cacheKey, promise);
    return promise;
  }

  async function synthesizeAIChunk(text, voiceId, speed, token) {
    if (token !== runToken) return null;
    const entry = await requestWavFromWorker(text, voiceId, speed, 'high', token);
    if (!entry || token !== runToken) return null;

    if (entry.audioBuffer) return entry.audioBuffer;
    if (!entry.wavBuffer) return null;

    const ctx = ensureAudioContext();
    if (!ctx) throw new Error('AudioContext unavailable.');
    const decoded = await ctx.decodeAudioData(entry.wavBuffer.slice(0));
    entry.audioBuffer = decoded;
    entry.wavBuffer = null;
    return decoded;
  }

  function cancelBackgroundPrewarm() {
    bgToken++;
    if (aiWorker) {
      try { aiWorker.postMessage({ type: 'cancel', scope: 'bg', minToken: bgToken }); } catch (_) {}
    }
    aiPending.forEach((p, id) => {
      if (p.priority === 'bg' && p.token < bgToken) {
        aiPending.delete(id);
        p.resolve(null);
      }
    });
  }

  function stopScheduledSources() {
    scheduledSources.forEach((src) => {
      try { src.onended = null; src.stop(); } catch (_) {}
    });
    scheduledSources.clear();
  }

  /* ------------------------------------------------------------------------
     STRICT ENGLISH-ONLY BROWSER VOICE ENGINE (ZERO CHINESE / FOREIGN LEAKS)
     ------------------------------------------------------------------------ */
  function isStrictEnglishBrowserVoice(v) {
    if (!v || !v.name) return false;
    const lang = String(v.lang || '').trim();
    const name = String(v.name || '');
    if (!RE_STRICT_EN_LANG.test(lang)) return false;
    if (RE_NON_ASCII.test(name)) return false;
    if (RE_FOREIGN_NAME.test(name)) return false;
    if (RE_NOVELTY.test(name)) return false;
    return true;
  }

  function rankEnglishBrowserVoice(v) {
    if (!v) return -999;
    const name = String(v.name || '');
    const lang = String(v.lang || '').toLowerCase();
    let score = 0;

    if (RE_NEURAL.test(name)) score += 140;
    if (RE_TOP_EN.test(name)) score += 55;
    if (/^en[-_]us\b/.test(lang)) score += 12;
    else if (/^en[-_]gb\b/.test(lang)) score += 8;
    else if (/^en[-_](au|ca)\b/.test(lang)) score += 4;
    if (!v.localService && /google|microsoft/i.test(name)) score += 20;
    if (v.default) score += 4;
    if (RE_LEGACY.test(name)) score -= 50;
    return score;
  }

  function formatBrowserVoiceLabel(v) {
    const clean = String(v.name || 'English Voice')
      .replace(/^Microsoft\s+/i, '')
      .replace(/\s+Online\s*\(Natural\)/i, '')
      .replace(/\s*-\s*English\s*\([^)]+\)/i, '')
      .replace(/\s+Desktop$/i, '')
      .trim();
    const region = String(v.lang || DEFAULT_LANG).replace('_', '-');
    return `${clean} (${region})${RE_NEURAL.test(v.name || '') ? ' \u2605' : ''}`;
  }

  function getActiveBrowserVoice(preferLocalOnly) {
    if (!englishBrowserVoices.length) return null;
    if (!preferLocalOnly && settings.voiceURI) {
      const exact = englishBrowserVoices.find(
        (v) => v.voiceURI === settings.voiceURI || v.name === settings.voiceURI
      );
      if (exact) return exact;
    }
    const wantLocal = Boolean(preferLocalOnly) || (typeof navigator !== 'undefined' && navigator.onLine === false);
    if (wantLocal) {
      const local = englishBrowserVoices.find((v) => v.localService);
      if (local) return local;
    }
    return englishBrowserVoices[0];
  }

  function refreshBrowserVoices() {
    if (!hasBrowserTTS) return;
    try {
      const raw = window.speechSynthesis.getVoices() || [];
      if (!raw.length) return;

      const seen = new Set();
      const list = [];
      for (let i = 0; i < raw.length; i++) {
        const v = raw[i];
        if (!isStrictEnglishBrowserVoice(v)) continue;
        const key = `${String(v.name).toLowerCase()}|${String(v.lang).toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        list.push(v);
      }

      list.sort((a, b) => rankEnglishBrowserVoice(b) - rankEnglishBrowserVoice(a));
      englishBrowserVoices = list;

      if (settings.voiceURI && !englishBrowserVoices.some((v) => v.voiceURI === settings.voiceURI || v.name === settings.voiceURI)) {
        settings.voiceURI = '';
        saveSettings();
      }
      populateBrowserVoiceSelect();
    } catch (_) { /* ignore restricted WebView */ }
  }

  function populateBrowserVoiceSelect() {
    if (!ui.browserVoiceSelect) return;
    const prev = settings.voiceURI || '';
    ui.browserVoiceSelect.innerHTML = '';

    const autoOpt = document.createElement('option');
    autoOpt.value = '';
    autoOpt.textContent = 'Auto (Best English Voice)';
    ui.browserVoiceSelect.appendChild(autoOpt);

    englishBrowserVoices.forEach((v) => {
      const opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = formatBrowserVoiceLabel(v);
      ui.browserVoiceSelect.appendChild(opt);
    });

    ui.browserVoiceSelect.value = prev;
    if (ui.browserVoiceSelect.value !== prev) ui.browserVoiceSelect.value = '';

    if (ui.browserVoiceHint) {
      const active = getActiveBrowserVoice(false);
      ui.browserVoiceHint.textContent = active
        ? `Active: ${formatBrowserVoiceLabel(active)}`
        : 'Defaulting to system English (en-US)';
    }
  }

  /* ------------------------------------------------------------------------
     FLUENT ENGLISH + STEM NORMALIZER & HARDWARE-BALANCED CHUNKER
     ------------------------------------------------------------------------ */
  function extractCleanText(node) {
    if (!node) return '';
    const clone = node.cloneNode(true);
    clone.querySelectorAll('.slide-img-missing, .explanation-header, .direct-answer-header, button, script, style').forEach((n) => n.remove());
    return (clone.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeForSpeech(raw, stripLeadingNum) {
    if (!raw) return '';
    let s = String(raw);
    if (stripLeadingNum) s = s.replace(/^\s*\d+[\.\)]\s+/, '');
    s = s.replace(/[\u2080-\u2089]/g, (ch) => String(ch.charCodeAt(0) - 0x2080));
    for (let i = 0; i < SPEECH_RULES.length; i++) {
      s = s.replace(SPEECH_RULES[i][0], SPEECH_RULES[i][1]);
    }
    return s.trim();
  }

  function ensurePeriod(text) {
    return !text ? '' : (/[.!?]$/.test(text) ? text : `${text}.`);
  }

  function getChunkBudget() {
    if (!isAIActive()) {
      return { firstMax: 185, nextMax: 195, intactMax: 195, choicePack: 185 };
    }
    if (aiDevice === 'webgpu') {
      return { firstMax: 155, nextMax: 240, intactMax: 225, choicePack: 220 };
    }
    // WASM CPU: keep chunks nimble so synthesis never stalls behind short audio clips
    return { firstMax: 115, nextMax: 150, intactMax: 175, choicePack: 135 };
  }

  function splitIntoFluentChunks(text, isFirstBlock) {
    if (!text) return [];
    const { firstMax, nextMax, intactMax } = getChunkBudget();
    const startLim = isFirstBlock ? firstMax : nextMax;

    if (text.length <= startLim) return [text];

    const sentences = text
      .replace(/([.!?]+)\s+/g, '$1\n')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    const out = [];
    let current = '';
    const getLim = () => (out.length === 0 ? startLim : nextMax);

    for (let i = 0; i < sentences.length; i++) {
      const piece = sentences[i];
      const lim = getLim();

      if (current && (current.length + piece.length + 1) <= lim) {
        current = `${current} ${piece}`;
        continue;
      }
      if (current) {
        out.push(current);
        current = '';
      }

      const nextLim = getLim();
      if (piece.length <= Math.max(nextLim, intactMax)) {
        current = piece;
        continue;
      }

      const clauses = piece.replace(/([;:,])\s+/g, '$1\n').split('\n');
      let buf = '';
      for (let j = 0; j < clauses.length; j++) {
        const c = clauses[j].trim();
        if (!c) continue;
        const cLim = Math.max(getLim(), 130);
        if (buf && (buf.length + c.length + 1) > cLim) {
          out.push(buf);
          buf = c;
        } else {
          buf = buf ? `${buf} ${c}` : c;
        }
      }
      current = buf;
    }

    if (current) out.push(current);
    return out;
  }

  function appendBlock(queue, rawText, opts) {
    const clean = normalizeForSpeech(rawText, Boolean(opts && opts.stripLeadingNum));
    if (!clean) return;
    const chunks = splitIntoFluentChunks(ensurePeriod(clean), Boolean(opts && opts.isFirstBlock));
    const endPause = (opts && typeof opts.pauseAfterMs === 'number') ? opts.pauseAfterMs : 0;
    chunks.forEach((chunk, i) => {
      queue.push({ text: chunk, pauseAfterMs: i < chunks.length - 1 ? 0 : endPause });
    });
  }

  function packChoicesIntoQueue(queue, phrases) {
    const { choicePack } = getChunkBudget();
    const chunkGap = isAIActive() ? 35 : 40;
    let buf = '';

    for (let i = 0; i < phrases.length; i++) {
      const p = phrases[i];
      if (!p) continue;
      if (buf && (buf.length + p.length + 1) <= choicePack) {
        buf = `${buf} ${p}`;
      } else {
        if (buf) {
          queue.push({ text: buf, pauseAfterMs: chunkGap });
          buf = '';
        }
        if (p.length <= choicePack) {
          buf = p;
        } else {
          const sub = splitIntoFluentChunks(p, false);
          for (let j = 0; j < sub.length - 1; j++) {
            queue.push({ text: sub[j], pauseAfterMs: 0 });
          }
          buf = sub[sub.length - 1] || '';
        }
      }
    }
    if (buf) queue.push({ text: buf, pauseAfterMs: 0 });
  }

  function extractChoiceParts(row) {
    if (!row) return null;
    const letterNode = row.querySelector('.choice-letter');
    const textNode = row.querySelector('.choice-text');
    if (letterNode && textNode) {
      const letter = (letterNode.textContent || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      const body = extractCleanText(textNode);
      if (letter && body) return { letter, body };
    }
    const raw = extractCleanText(row);
    if (!raw) return null;
    const m = raw.match(/^([A-Ha-h]|[1-8])[\.\)\:\-]\s*(.+)$/);
    return m ? { letter: m[1].toUpperCase(), body: m[2].trim() } : { letter: '', body: raw };
  }

  function formatChoicePhrase(letter, body) {
    const spoken = normalizeForSpeech(body, false);
    if (!spoken) return '';
    // Comma instead of colon prevents Kokoro from inserting a heavy 500ms+ pause after the letter
    return letter ? `${letter}, ${ensurePeriod(spoken)}` : ensurePeriod(spoken);
  }

  function buildQuestionQueue(flashView) {
    const queue = [];
    const qText = extractCleanText(flashView.querySelector('.slide-question'));
    const rows = settings.readChoices ? Array.from(flashView.querySelectorAll('.choice-row')) : [];
    const hasChoices = rows.length > 0;

    if (qText) {
      appendBlock(queue, qText, {
        stripLeadingNum: true,
        isFirstBlock: true,
        pauseAfterMs: hasChoices ? 75 : 0
      });
    }

    if (hasChoices) {
      const phrases = [];
      rows.forEach((row) => {
        const parts = extractChoiceParts(row);
        if (!parts || !parts.body) return;
        const phrase = formatChoicePhrase(parts.letter, parts.body);
        if (phrase) phrases.push(phrase);
      });
      packChoicesIntoQueue(queue, phrases);
    }
    return queue;
  }

  function buildAnswerQueue(flashView) {
    const queue = [];
    const correctRows = Array.from(flashView.querySelectorAll('.choice-row.is-correct'));
    const ansGap = 85;

    if (correctRows.length > 0) {
      const ansPhrases = [];
      correctRows.forEach((row, idx) => {
        const parts = extractChoiceParts(row);
        if (!parts || !parts.body) return;
        const spoken = normalizeForSpeech(parts.body, false);
        if (!spoken) return;
        const prefix = idx === 0
          ? (parts.letter ? `The answer is ${parts.letter}, ` : 'The answer is, ')
          : (parts.letter ? `And ${parts.letter}, ` : '');
        ansPhrases.push(ensurePeriod(`${prefix}${spoken}`));
      });
      if (ansPhrases.length > 0) {
        const chunks = splitIntoFluentChunks(ansPhrases.join(' '), true);
        chunks.forEach((c, i) => queue.push({ text: c, pauseAfterMs: i < chunks.length - 1 ? 0 : ansGap }));
      }
    } else {
      const directBox = flashView.querySelector('.direct-answer-box');
      if (directBox && isElemVisible(directBox)) {
        const directText = extractCleanText(directBox.querySelector('.direct-answer-text') || directBox);
        const spoken = normalizeForSpeech(directText, false);
        if (spoken) {
          const chunks = splitIntoFluentChunks(ensurePeriod(`Answer, ${spoken}`), true);
          chunks.forEach((c, i) => queue.push({ text: c, pauseAfterMs: i < chunks.length - 1 ? 0 : ansGap }));
        }
      }
    }

    if (settings.readExplanation) {
      const expBox = flashView.querySelector('.explanation-box');
      if (expBox && isElemVisible(expBox)) {
        const expText = extractCleanText(expBox.querySelector('.explanation-text') || expBox);
        if (expText) appendBlock(queue, expText, { stripLeadingNum: false, isFirstBlock: false, pauseAfterMs: 0 });
      }
    } else if (queue.length > 0) {
      queue[queue.length - 1].pauseAfterMs = 0;
    }
    return queue;
  }

  // Build answer/next-slide queues directly from state.deck for silent background pre-warming
  function buildAnswerQueueFromCard(card) {
    if (!card) return [];
    const queue = [];
    if (card.answer && Array.isArray(card.choices)) {
      const hit = card.choices.find((c) => c.letter === card.answer);
      const body = hit ? normalizeForSpeech(hit.text, false) : '';
      if (body) {
        const chunks = splitIntoFluentChunks(ensurePeriod(`The answer is ${card.answer}, ${body}`), true);
        chunks.forEach((c) => queue.push({ text: c, pauseAfterMs: 0 }));
      }
    } else if (card.directAnswer) {
      const spoken = normalizeForSpeech(card.directAnswer, false);
      if (spoken) {
        const chunks = splitIntoFluentChunks(ensurePeriod(`Answer, ${spoken}`), true);
        chunks.forEach((c) => queue.push({ text: c, pauseAfterMs: 0 }));
      }
    }
    if (settings.readExplanation && card.explanation) {
      appendBlock(queue, card.explanation, { stripLeadingNum: false, isFirstBlock: false, pauseAfterMs: 0 });
    }
    return queue;
  }

  function buildQuestionQueueFromCard(card) {
    if (!card || !card.question) return [];
    const queue = [];
    const choices = settings.readChoices && Array.isArray(card.choices) ? card.choices : [];
    appendBlock(queue, card.question, { stripLeadingNum: true, isFirstBlock: true, pauseAfterMs: choices.length ? 75 : 0 });
    if (choices.length > 0) {
      const phrases = choices.map((c) => formatChoicePhrase(String(c.letter || '').toUpperCase(), c.text)).filter(Boolean);
      packChoicesIntoQueue(queue, phrases);
    }
    return queue;
  }

  function prewarmCurrentAndNextSlide(flashView) {
    if (!isAIActive() || aiState !== 'ready' || !flashView || !isElemVisible(flashView)) return;
    cancelBackgroundPrewarm();

    const token = bgToken;
    const voiceId = settings.aiVoice || 'af_heart';
    const speed = Math.min(1.5, Math.max(0.7, Number(settings.rate) || 1.0));
    const texts = [];

    // 1. Current slide question + choices (so clicking Read is instant!)
    buildQuestionQueue(flashView).forEach((item) => {
      if (item && item.text) texts.push(item.text);
    });

    // 2. Current slide answer + explanation (so revealing / Q+A is instant!)
    if (typeof state !== 'undefined' && Array.isArray(state.deck)) {
      const curCard = state.deck[state.currentIndex];
      if (curCard) {
        buildAnswerQueueFromCard(curCard).forEach((item) => {
          if (item && item.text) texts.push(item.text);
        });
      }
      // 3. Next slide's first chunk (so pressing Next -> Read is instant!)
      const nextCard = state.deck[state.currentIndex + 1];
      if (nextCard) {
        const nextQ = buildQuestionQueueFromCard(nextCard);
        if (nextQ.length > 0 && nextQ[0].text) texts.push(nextQ[0].text);
      }
    }

    for (let i = 0; i < texts.length; i++) {
      const t = texts[i];
      const key = getAICacheKey(voiceId, speed, t);
      if (aiAudioCache.has(key) || aiInFlight.has(key)) continue;
      requestWavFromWorker(t, voiceId, speed, 'bg', token).catch(() => {});
    }
  }

  /* ------------------------------------------------------------------------
     ANKI [sound:...] AUDIO PLAYBACK
     ------------------------------------------------------------------------ */
  async function findSlideSoundUrls() {
    if (!settings.playAnkiAudio) return [];
    if (typeof state === 'undefined' || !Array.isArray(state.deck)) return [];
    const card = state.deck[state.currentIndex];
    if (!card || typeof mediaStore === 'undefined' || typeof mediaStore.resolveUrl !== 'function') return [];

    const text = [card.question, card.answer, card.directAnswer, card.explanation].filter(Boolean).join(' ');
    const urls = [];
    const re = /\[sound:([^\]]+)\]/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      try {
        const url = await mediaStore.resolveUrl(m[1].trim());
        if (url) urls.push(url);
      } catch (_) { /* ignore missing media */ }
    }
    return urls;
  }

  function playAudioList(urls, token, onDone) {
    if (!urls.length || token !== runToken) { onDone(); return; }
    let idx = 0;
    const next = () => {
      if (token !== runToken || idx >= urls.length) { activeAudio = null; onDone(); return; }
      try {
        const audio = new Audio(urls[idx++]);
        activeAudio = audio;
        audio.onended = next;
        audio.onerror = next;
        const p = audio.play();
        if (p && typeof p.catch === 'function') p.catch(next);
      } catch (_) { next(); }
    };
    next();
  }

  /* ------------------------------------------------------------------------
     GAPLESS SPEECH RUNNER (INSTANT CACHE HIT + 3-CHUNK PREFETCH + TIMELINE)
     ------------------------------------------------------------------------ */
  function clearTimers() {
    if (pauseTimer) { clearTimeout(pauseTimer); pauseTimer = null; }
    if (startTimer) { clearTimeout(startTimer); startTimer = null; }
    if (keepAliveTimer) { clearInterval(keepAliveTimer); keepAliveTimer = null; }
    if (stallWatchTimer) { clearTimeout(stallWatchTimer); stallWatchTimer = null; }
  }

  function setSpeakingState(active, labelOverride) {
    isSpeaking = active;
    if (ui.dockBtn) {
      ui.dockBtn.textContent = active ? (labelOverride || '\u23F9 Stop') : '\uD83D\uDD0A Read';
      ui.dockBtn.classList.toggle('nb-btn-orange', active);
      ui.dockBtn.setAttribute('aria-pressed', String(active));
    }
    if (ui.btnTest) {
      ui.btnTest.textContent = active ? 'Stop Test' : 'Test Voice';
    }
  }

  function stopSpeech(alsoCancelBg) {
    runToken++;
    clearTimers();
    currentUtterance = null;
    stopScheduledSources();

    if (aiWorker) {
      try { aiWorker.postMessage({ type: 'cancel', scope: 'high', minToken: runToken }); } catch (_) {}
    }
    aiPending.forEach((p, id) => {
      if (p.priority === 'high' && p.token < runToken) {
        aiPending.delete(id);
        p.resolve(null);
      }
    });

    if (alsoCancelBg) cancelBackgroundPrewarm();

    if (activeAudio) {
      try { activeAudio.pause(); activeAudio.src = ''; } catch (_) {}
      activeAudio = null;
    }
    if (hasBrowserTTS) {
      try { window.speechSynthesis.cancel(); } catch (_) {}
    }
    setSpeakingState(false);
  }

  function runBrowserQueue(queue, token) {
    if (token !== runToken) return;
    if (!hasBrowserTTS || !queue || queue.length === 0) {
      setSpeakingState(false);
      return;
    }

    let activeVoice = getActiveBrowserVoice(false);
    let fellBackToLocal = false;
    const rate = Math.min(1.5, Math.max(0.7, Number(settings.rate) || 1.0));
    let idx = 0;

    if (activeVoice && !activeVoice.localService) {
      keepAliveTimer = setInterval(() => {
        if (token !== runToken) { clearInterval(keepAliveTimer); keepAliveTimer = null; return; }
        try {
          if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
            window.speechSynthesis.pause();
            window.speechSynthesis.resume();
          }
        } catch (_) { /* ignore */ }
      }, 10000);
    }

    function speakChunk(item, isRetry) {
      if (token !== runToken) return;
      if (stallWatchTimer) { clearTimeout(stallWatchTimer); stallWatchTimer = null; }

      let settled = false;
      const finishChunk = () => {
        if (settled || token !== runToken) return;
        settled = true;
        if (stallWatchTimer) { clearTimeout(stallWatchTimer); stallWatchTimer = null; }
        const delay = idx < queue.length ? (item.pauseAfterMs || 0) : 0;
        if (delay > 0) pauseTimer = setTimeout(speakNext, delay);
        else speakNext();
      };

      try {
        const utt = new window.SpeechSynthesisUtterance(item.text);
        if (activeVoice) {
          utt.voice = activeVoice;
          utt.lang = activeVoice.lang || DEFAULT_LANG;
        } else {
          utt.lang = DEFAULT_LANG;
        }
        utt.rate = rate;
        utt.pitch = 1.0;
        utt.volume = 1.0;

        currentUtterance = utt;
        utt.onend = finishChunk;
        utt.onerror = (ev) => {
          if (token !== runToken) return;
          const errType = ev && ev.error ? ev.error : '';
          if (errType === 'interrupted' || errType === 'canceled') return;
          if (!isRetry && !fellBackToLocal && activeVoice && !activeVoice.localService) {
            const localVoice = getActiveBrowserVoice(true);
            if (localVoice && localVoice !== activeVoice) {
              fellBackToLocal = true;
              activeVoice = localVoice;
              settled = true;
              if (stallWatchTimer) { clearTimeout(stallWatchTimer); stallWatchTimer = null; }
              speakChunk(item, true);
              return;
            }
          }
          finishChunk();
        };

        const estMs = Math.max(6500, Math.round((item.text.length / Math.max(0.7, rate)) * 130) + 4000);
        stallWatchTimer = setTimeout(finishChunk, estMs);
        window.speechSynthesis.speak(utt);
      } catch (_) {
        stopSpeech(false);
      }
    }

    function speakNext() {
      if (token !== runToken) return;
      if (idx >= queue.length) {
        clearTimers();
        currentUtterance = null;
        setSpeakingState(false);
        return;
      }
      speakChunk(queue[idx++], false);
    }

    startTimer = setTimeout(speakNext, 25);
  }

  async function runAIQueue(queue, token) {
    if (token !== runToken) return;
    if (!queue || queue.length === 0) {
      setSpeakingState(false);
      return;
    }

    const voiceId = settings.aiVoice || 'af_heart';
    const speed = Math.min(1.5, Math.max(0.7, Number(settings.rate) || 1.0));
    const firstCached = aiAudioCache.has(getAICacheKey(voiceId, speed, queue[0].text));

    try {
      if (aiState !== 'ready') {
        setSpeakingState(true, `\u23F3 ${aiProgressPct || 1}%`);
        await loadAIModel();
        if (token !== runToken) return;
      } else if (!firstCached) {
        setSpeakingState(true, '\u23F3 Reading...');
      }

      const ctx = ensureAudioContext();
      if (!ctx) throw new Error('AudioContext unavailable.');
      if (ctx.state === 'suspended') {
        try { await ctx.resume(); } catch (_) {}
      }

      // 3-chunk look-ahead prefetch (reuses any in-flight/cached prewarmed chunks!)
      const synthPromises = new Array(queue.length);
      let prefetchedUpTo = -1;
      const topUpPrefetch = (fromIdx) => {
        const target = Math.min(queue.length - 1, fromIdx + PREFETCH_AHEAD);
        while (prefetchedUpTo < target) {
          prefetchedUpTo++;
          synthPromises[prefetchedUpTo] = synthesizeAIChunk(
            queue[prefetchedUpTo].text,
            voiceId,
            speed,
            token
          );
        }
      };

      topUpPrefetch(0);

      // Gapless Web Audio timeline scheduling (sample-accurate transitions)
      let nextStartTime = 0;
      let lastSourceDone = null;

      for (let i = 0; i < queue.length; i++) {
        if (token !== runToken) return;
        topUpPrefetch(i);

        const audioBuf = await synthPromises[i];
        if (!audioBuf || token !== runToken) return;

        if (i === 0) setSpeakingState(true, '\u23F9 Stop');

        const now = ctx.currentTime;
        const startAt = nextStartTime > now + 0.008 ? nextStartTime : now + 0.01;
        const gapSec = i < queue.length - 1 ? ((queue[i].pauseAfterMs || 0) / 1000) : 0;

        const src = ctx.createBufferSource();
        src.buffer = audioBuf;
        src.connect(ctx.destination);
        scheduledSources.add(src);

        const donePromise = new Promise((resolve) => {
          src.onended = () => {
            scheduledSources.delete(src);
            resolve();
          };
        });

        src.start(startAt);
        nextStartTime = startAt + audioBuf.duration + gapSec;
        lastSourceDone = donePromise;
      }

      if (lastSourceDone) await lastSourceDone;
      if (token === runToken) setSpeakingState(false);
    } catch (err) {
      if (token !== runToken) return;
      stopScheduledSources();
      notify('AI Voice unavailable right now - using English Browser Voice.');
      if (hasBrowserTTS) {
        setSpeakingState(true, '\u23F9 Stop');
        runBrowserQueue(queue, token);
      } else {
        setSpeakingState(false);
      }
    }
  }

  function speakQueue(queue, soundUrls) {
    const sounds = Array.isArray(soundUrls) ? soundUrls : [];
    // Keep current slide's background prewarm alive so runAIQueue can reuse in-flight chunks
    stopSpeech(false);
    if ((!queue || queue.length === 0) && sounds.length === 0) return;

    const useAI = isAIActive();
    if (useAI) ensureAudioContext();

    const token = runToken;
    setSpeakingState(true);

    const runTTS = () => {
      if (token !== runToken) return;
      if (!queue || queue.length === 0) { setSpeakingState(false); return; }
      if (useAI) {
        runAIQueue(queue, token);
      } else if (hasBrowserTTS) {
        runBrowserQueue(queue, token);
      } else {
        setSpeakingState(false);
      }
    };

    if (sounds.length > 0) playAudioList(sounds, token, runTTS);
    else runTTS();
  }

  async function speakCurrentSlideManual() {
    const flashView = document.getElementById('flashView');
    if (!flashView || !isElemVisible(flashView)) return;
    if (isSpeaking) { stopSpeech(false); return; }
    if (isAIActive()) ensureAudioContext();
    const revealed = isSlideRevealed(flashView);
    const queue = revealed ? buildAnswerQueue(flashView) : buildQuestionQueue(flashView);
    const sounds = revealed ? [] : await findSlideSoundUrls();
    speakQueue(queue, sounds);
  }

  /* ------------------------------------------------------------------------
     SLIDE LIFECYCLE OBSERVER (AUTO-WARM WORKER + SILENT SLIDE PRE-BUFFERING)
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
    return Boolean(expBox && isElemVisible(expBox));
  }

  function getSlideSignature(flashView) {
    const idxPart = (typeof state !== 'undefined' && typeof state.currentIndex === 'number') ? String(state.currentIndex) : '';
    const qText = extractCleanText(flashView.querySelector('.slide-question'));
    const cText = Array.from(flashView.querySelectorAll('.choice-row')).map(extractCleanText).join('|');
    return `${idxPart}::${qText}::${cText}`;
  }

  async function handleSlideDomMutation() {
    const flashView = document.getElementById('flashView');
    const visible = Boolean(flashView && isElemVisible(flashView));

    if (!visible) {
      if (wasVisible) {
        wasVisible = false;
        lastSlideSig = '';
        lastRevealed = false;
        stopSpeech(true);
      }
      return;
    }

    const justEntered = !wasVisible;
    wasVisible = true;

    // Auto-wake cached AI model in background on entering Presentation Mode (zero network download)
    if (justEntered && isAIActive() && settings.aiCached && aiState === 'idle') {
      loadAIModel().catch(() => {});
    }

    const sig = getSlideSignature(flashView);
    const revealed = isSlideRevealed(flashView);

    if (sig && sig !== lastSlideSig) {
      lastSlideSig = sig;
      lastRevealed = revealed;
      stopSpeech(true);

      if (settings.autoReadMode === 'question' || settings.autoReadMode === 'qa') {
        const sounds = await findSlideSoundUrls();
        if (sig !== lastSlideSig || !wasVisible) return;
        speakQueue(buildQuestionQueue(flashView), sounds);
      } else if (isAIActive() && aiState === 'ready') {
        // Silently pre-buffer current slide so clicking Read plays immediately
        prewarmCurrentAndNextSlide(flashView);
      }
      return;
    }

    if (!lastRevealed && revealed) {
      lastRevealed = true;
      if (settings.autoReadMode === 'qa') speakQueue(buildAnswerQueue(flashView));
      return;
    }

    if (lastRevealed && !revealed) {
      lastRevealed = false;
      stopSpeech(false);
    }
  }

  function attachSlideObserver() {
    const flashView = document.getElementById('flashView');
    if (!flashView || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      if (domDebounceTimer) clearTimeout(domDebounceTimer);
      domDebounceTimer = setTimeout(handleSlideDomMutation, 45);
    });
    obs.observe(flashView, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
    document.addEventListener('visibilitychange', () => { if (document.hidden) stopSpeech(true); });
    window.addEventListener('beforeunload', () => stopSpeech(true));
  }

  /* ------------------------------------------------------------------------
     SCOPED STYLES & UI INJECTION (GENERAL SETTINGS TAB + CONTROL DOCK)
     ------------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('flashdeckVoiceStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckVoiceStyles';
    style.textContent = `
      .voice-settings-panel {
        border: var(--line-width-sm, 1px) solid var(--border-color, #C2C2BA);
        border-radius: 8px;
        padding: 0.85rem;
        background: var(--bg-subtle, #F2F2EE);
        display: flex;
        flex-direction: column;
        gap: 0.72rem;
      }
      .voice-panel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        font-size: 0.8rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.04em;
      }
      .voice-seg-3 {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.42rem;
      }
      .voice-seg-2 {
        display: grid;
        grid-template-columns: repeat(2, 1fr);
        gap: 0.42rem;
      }
      .voice-select {
        width: 100%;
        min-width: 0;
        padding: 0.44rem 0.55rem;
        font-size: 0.85rem;
      }
      .voice-ai-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
      }
      .voice-hint {
        font-family: var(--font-mono, monospace);
        font-size: 0.72rem;
        line-height: 1.4;
        color: var(--ink-muted, #62625E);
      }
      .voice-progress-track {
        width: 100%;
        height: 6px;
        border-radius: 999px;
        background: var(--border-soft, #DCDCD5);
        overflow: hidden;
      }
      .voice-progress-fill {
        height: 100%;
        width: 0%;
        background: var(--accent-orange, #D9602B);
        transition: width 0.2s ease;
      }
      .voice-range-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 0.8rem;
        font-weight: 700;
      }
      .voice-unsupported {
        font-size: 0.84rem;
        color: var(--ink-muted, #62625E);
      }
      html[data-theme="dark"] .voice-settings-panel {
        background: var(--bg-subtle, #1B1B1B);
        border-color: var(--border-color, #2E2E2E);
      }
    `;
    document.head.appendChild(style);
  }

  function injectSettingsUI() {
    const host = document.getElementById('settingsPaneGeneral')
      || document.querySelector('#settingsModal .modal-body');
    if (!host || document.getElementById('voiceSettingsPanel')) return;

    const panel = document.createElement('div');
    panel.id = 'voiceSettingsPanel';
    panel.className = 'voice-settings-panel';

    if (!canUseAI && !hasBrowserTTS) {
      panel.innerHTML = `
        <div class="voice-panel-head"><span>Voice Reading (English)</span></div>
        <div class="voice-unsupported">Speech playback is not supported in this browser.</div>
      `;
      host.appendChild(panel);
      return;
    }

    const aiOptionsHtml = AI_VOICES.map((v) => `<option value="${v.id}">${v.label}</option>`).join('');

    panel.innerHTML = `
      <div class="voice-panel-head">
        <span>Voice Reading (English)</span>
        <button id="btnVoiceTest" type="button" class="nb-btn nb-btn-sm">Test Voice</button>
      </div>

      <div class="setting-group">
        <label class="field-label">Voice Engine</label>
        <div class="voice-seg-2">
          <button type="button" class="seg-btn" data-voice-engine="ai">AI VOICE (KOKORO)</button>
          <button type="button" class="seg-btn" data-voice-engine="browser">BROWSER (INSTANT)</button>
        </div>
      </div>

      <div id="voiceAIGroup" class="setting-group">
        <div class="voice-ai-row">
          <label class="field-label" for="selAIVoice" style="margin:0;">English AI Voice</label>
          <button id="btnLoadAIVoice" type="button" class="nb-btn nb-btn-xs nb-btn-mint">Load AI Voice</button>
        </div>
        <select id="selAIVoice" class="nb-input voice-select">${aiOptionsHtml}</select>
        <div id="voiceAIProgressWrap" class="voice-progress-track hidden">
          <div id="voiceAIProgressFill" class="voice-progress-fill"></div>
        </div>
        <div id="voiceAIStatus" class="voice-hint"></div>
      </div>

      <div id="voiceBrowserGroup" class="setting-group">
        <label class="field-label" for="selVoiceChoice">English Browser Voice</label>
        <select id="selVoiceChoice" class="nb-input voice-select"></select>
        <div id="voiceActiveHint" class="voice-hint"></div>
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
        <div class="voice-range-head">
          <label for="rngVoiceRate">Reading Speed</label>
          <span id="lblVoiceRate" class="nb-badge">1.0x</span>
        </div>
        <input id="rngVoiceRate" type="range" min="0.7" max="1.5" step="0.05" value="1.0" style="width:100%; accent-color:var(--accent-orange); cursor:pointer;" />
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

    host.appendChild(panel);

    ui.engineBtns = Array.from(panel.querySelectorAll('[data-voice-engine]'));
    ui.modeBtns = Array.from(panel.querySelectorAll('[data-voice-mode]'));
    ui.aiGroup = panel.querySelector('#voiceAIGroup');
    ui.browserGroup = panel.querySelector('#voiceBrowserGroup');
    ui.aiVoiceSelect = panel.querySelector('#selAIVoice');
    ui.aiStatusBox = panel.querySelector('#voiceAIStatus');
    ui.aiProgressWrap = panel.querySelector('#voiceAIProgressWrap');
    ui.aiProgressFill = panel.querySelector('#voiceAIProgressFill');
    ui.btnLoadAI = panel.querySelector('#btnLoadAIVoice');
    ui.browserVoiceSelect = panel.querySelector('#selVoiceChoice');
    ui.browserVoiceHint = panel.querySelector('#voiceActiveHint');
    ui.rateSlider = panel.querySelector('#rngVoiceRate');
    ui.rateLabel = panel.querySelector('#lblVoiceRate');
    ui.chkChoices = panel.querySelector('#chkVoiceChoices');
    ui.chkExplanation = panel.querySelector('#chkVoiceExplanation');
    ui.chkAnkiAudio = panel.querySelector('#chkVoiceAnkiAudio');
    ui.btnTest = panel.querySelector('#btnVoiceTest');

    ui.engineBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.engine = btn.dataset.voiceEngine === 'browser' ? 'browser' : 'ai';
        saveSettings();
        syncSettingsUI();
        stopSpeech(true);
      });
    });

    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        settings.autoReadMode = btn.dataset.voiceMode;
        saveSettings();
        syncSettingsUI();
        if (settings.autoReadMode === 'off') stopSpeech(false);
      });
    });

    ui.aiVoiceSelect.addEventListener('change', () => {
      settings.aiVoice = ui.aiVoiceSelect.value || 'af_heart';
      saveSettings();
      const fv = document.getElementById('flashView');
      if (fv && isElemVisible(fv) && aiState === 'ready') prewarmCurrentAndNextSlide(fv);
    });

    ui.btnLoadAI.addEventListener('click', () => {
      ensureAudioContext();
      loadAIModel().catch(() => {});
    });

    ui.browserVoiceSelect.addEventListener('change', () => {
      settings.voiceURI = ui.browserVoiceSelect.value;
      saveSettings();
      populateBrowserVoiceSelect();
    });

    ui.rateSlider.addEventListener('input', () => {
      settings.rate = Number(ui.rateSlider.value);
      saveSettings();
      syncSettingsUI();
    });

    ui.chkChoices.addEventListener('change', () => { settings.readChoices = ui.chkChoices.checked; saveSettings(); });
    ui.chkExplanation.addEventListener('change', () => { settings.readExplanation = ui.chkExplanation.checked; saveSettings(); });
    ui.chkAnkiAudio.addEventListener('change', () => { settings.playAnkiAudio = ui.chkAnkiAudio.checked; saveSettings(); });

    ui.btnTest.addEventListener('click', () => {
      if (isSpeaking) { stopSpeech(false); return; }
      if (isAIActive()) ensureAudioContext();
      const sample = [];
      appendBlock(sample, 'Which of the following is the standard acceleration due to gravity in English units?', { isFirstBlock: true, pauseAfterMs: 75 });
      appendBlock(sample, 'The answer is B, 32.2 fps\u00B2.', { isFirstBlock: false, pauseAfterMs: 0 });
      speakQueue(sample);
    });

    syncSettingsUI();
    populateBrowserVoiceSelect();
    updateAIStatusUI();
  }

  function syncSettingsUI() {
    const isAI = settings.engine === 'ai';
    ui.engineBtns.forEach((b) => b.classList.toggle('active', b.dataset.voiceEngine === settings.engine));
    ui.modeBtns.forEach((b) => b.classList.toggle('active', b.dataset.voiceMode === settings.autoReadMode));
    if (ui.aiGroup) ui.aiGroup.classList.toggle('hidden', !isAI);
    if (ui.browserGroup) ui.browserGroup.classList.toggle('hidden', isAI && canUseAI);
    if (ui.aiVoiceSelect) ui.aiVoiceSelect.value = settings.aiVoice;
    if (ui.rateSlider) ui.rateSlider.value = String(settings.rate);
    if (ui.rateLabel) ui.rateLabel.textContent = `${Number(settings.rate).toFixed(2).replace(/0$/, '')}x`;
    if (ui.chkChoices) ui.chkChoices.checked = Boolean(settings.readChoices);
    if (ui.chkExplanation) ui.chkExplanation.checked = Boolean(settings.readExplanation);
    if (ui.chkAnkiAudio) ui.chkAnkiAudio.checked = Boolean(settings.playAnkiAudio);
    updateAIStatusUI();
  }

  function injectDockButton() {
    if (!canUseAI && !hasBrowserTTS) return;
    const dock = document.querySelector('.control-dock');
    if (!dock || document.getElementById('btnVoiceSpeak')) return;

    const btn = document.createElement('button');
    btn.id = 'btnVoiceSpeak';
    btn.type = 'button';
    btn.className = 'nb-btn nb-btn-sm';
    btn.textContent = '\uD83D\uDD0A Read';
    btn.title = 'Read current slide aloud (Shortcut: V)';
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('data-kbd', 'V');
    btn.addEventListener('click', speakCurrentSlideManual);

    dock.appendChild(btn);
    ui.dockBtn = btn;
  }

  function bindKeyboardShortcut() {
    if (!canUseAI && !hasBrowserTTS) return;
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

    if (hasBrowserTTS) {
      refreshBrowserVoices();
      try { window.speechSynthesis.addEventListener('voiceschanged', refreshBrowserVoices); }
      catch (_) { window.speechSynthesis.onvoiceschanged = refreshBrowserVoices; }
      setTimeout(refreshBrowserVoices, 250);
      setTimeout(refreshBrowserVoices, 1000);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();