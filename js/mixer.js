'use strict';

/* ==========================================================================
   FLASHDECK DECK MIXER (js/mixer.js)
   Clean, app-native 2-column Deck Mixer combining Official + My Decks.
   Matches Flashdeck's Soft/Classic themes, dark/light palettes & controls.
   ========================================================================== */
(function initFlashdeckMixer() {
  if (window.__FLASHDECK_MIXER_LOADED__) return;
  window.__FLASHDECK_MIXER_LOADED__ = true;

  const STORAGE_KEY = 'flashdeck_mixer_config_v1';
  const PROGRESS_KEY = 'flashdeck_deck_progress_v1';
  const COUNT_PRESETS = [10, 25, 50, 75, 100, 0]; // 0 = All

  const RE_LETTER_REF = /(?:\b(?:both|either|neither|choices?)\s+\(?[a-f]\)?\s*(?:and|or|&)\s*\(?[a-f]\)?\b)|(?:\(?[a-f]\)\s*(?:and|or|&)\s*\(?[a-f]\))|(?:\b[a-f]\s+(?:and|or|&)\s+[a-f]\s+above\b)|(?:^\s*(?:the\s+choices?\s+)?\(?[a-f]\)?\s*(?:and|or|&)\s*\(?[a-f]\)?\s*$)/i;
  const RE_PIN_BOTTOM = /^\s*(?:all|none)\s+(?:of\s+)?(?:the\s+above|these|the\s+choices|the\s+mentioned|the\s+given|the\s+listed)\b/i;

  const _parsedDeckCache = new Map();

  const mixState = {
    catalog: [],
    selectedIds: new Set(),
    quotas: {},               // { [uid]: number } used only in 'quota' mode
    sourceFilter: 'all',      // 'all' | 'official' | 'local'
    search: '',
    count: 50,                // 0 = All
    mode: 'random',           // 'random' | 'balanced' | 'quota'
    shuffleChoices: true,
    onlyUnstudied: false,
    dedupe: true,
    customTitle: '',
    activeMix: false,
    lastMixSignature: ''
  };

  const ui = {
    openBtn: null,
    modal: null,
    btnClose: null,
    searchInput: null,
    filterBtns: [],
    btnSelectVisible: null,
    btnClearAll: null,
    deckListScroll: null,
    statDecks: null,
    statPool: null,
    statDraw: null,
    countWrap: null,
    countChips: [],
    customCountInput: null,
    quotaHint: null,
    modeBtns: [],
    chkShuffleChoices: null,
    chkUnstudied: null,
    chkDedupe: null,
    customTitleInput: null,
    footerNote: null,
    btnLoadPreview: null,
    btnStartMix: null,
    step2Actions: null,
    btnRerollStep2: null,
    btnEditMixStep2: null
  };

  /* ------------------------------------------------------------------------
     1. REPORT BUTTON DOCK GUARD & PERSISTENCE
     ------------------------------------------------------------------------ */
  function ensureReportButtonInDock() {
    const btn = document.getElementById('btnReportQuestion');
    const dock = document.querySelector('.control-dock');
    if (!btn || !dock) return;
    btn.classList.add('nb-btn', 'nb-btn-sm', 'dock-report-btn');
    if (!dock.contains(btn)) dock.appendChild(btn);
  }

  function loadSavedConfig() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (Array.isArray(raw.selectedIds)) mixState.selectedIds = new Set(raw.selectedIds.map(String));
      if (raw.quotas && typeof raw.quotas === 'object') mixState.quotas = Object.assign({}, raw.quotas);
      if (typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count >= 0) mixState.count = Math.floor(raw.count);
      if (raw.mode === 'random' || raw.mode === 'balanced' || raw.mode === 'quota') mixState.mode = raw.mode;
      if (typeof raw.shuffleChoices === 'boolean') mixState.shuffleChoices = raw.shuffleChoices;
      if (typeof raw.onlyUnstudied === 'boolean') mixState.onlyUnstudied = raw.onlyUnstudied;
      if (typeof raw.dedupe === 'boolean') mixState.dedupe = raw.dedupe;
      if (typeof raw.customTitle === 'string') mixState.customTitle = raw.customTitle;
    } catch (_) {}
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        selectedIds: Array.from(mixState.selectedIds),
        quotas: mixState.quotas,
        count: mixState.count,
        mode: mixState.mode,
        shuffleChoices: Boolean(mixState.shuffleChoices),
        onlyUnstudied: Boolean(mixState.onlyUnstudied),
        dedupe: Boolean(mixState.dedupe),
        customTitle: mixState.customTitle || ''
      }));
    } catch (_) {}
  }

  function notify(msg) {
    if (typeof showToast === 'function') { try { showToast(msg); return; } catch (_) {} }
    if (typeof window.showToast === 'function') { try { window.showToast(msg); } catch (_) {} }
  }

  /* ------------------------------------------------------------------------
     2. PARSER BRIDGE, PROGRESS & DECK DISCOVERY
     ------------------------------------------------------------------------ */
  function readProgressMap() {
    try {
      const raw = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
      return raw && typeof raw === 'object' ? raw : {};
    } catch (_) { return {}; }
  }

  function getDeckProgressKey(deck) {
    if (!deck) return '';
    if (deck.type === 'official') return deck.path || (deck.rawRecord && deck.rawRecord.path) || '';
    if (deck.type === 'local' && deck.rawRecord && deck.rawRecord.id) return `local:${deck.rawRecord.id}`;
    return '';
  }

  function parseDeckText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return [];
    if (typeof parseQuestionsText === 'function') {
      try {
        const res = parseQuestionsText(text);
        if (res && Array.isArray(res.questions)) return res.questions;
        if (Array.isArray(res)) return res;
      } catch (_) {}
    }
    return [];
  }

  function getCachedQuestions(deck) {
    if (!deck) return [];
    if (Array.isArray(deck.questions) && deck.questions.length > 0) return deck.questions;
    const text = String(deck.rawText || '');
    if (!text.trim()) return [];
    const sig = `${text.length}:${text.slice(0, 80)}:${text.slice(-80)}`;
    const hit = _parsedDeckCache.get(deck.uid);
    if (hit && hit.sig === sig) return hit.qs;
    const qs = parseDeckText(text);
    _parsedDeckCache.set(deck.uid, { sig, qs });
    return qs;
  }

  function countEstimate(rec, rawText) {
    if (Array.isArray(rec.questions) && rec.questions.length > 0) return rec.questions.length;
    if (Array.isArray(rec.cards) && rec.cards.length > 0) return rec.cards.length;
    if (typeof rec.cards === 'number' && rec.cards > 0) return rec.cards;
    if (typeof rec.cardCount === 'number' && rec.cardCount > 0) return rec.cardCount;
    if (typeof rec.count === 'number' && rec.count > 0) return rec.count;
    const text = String(rawText || '').trim();
    if (!text) return 0;
    const qMatches = text.match(/^\s*\d+[\.\)]\s+\S/gm);
    if (qMatches && qMatches.length > 0) return qMatches.length;
    const ansMatches = text.match(/^\s*ANS(?:WER)?\s*:/gim);
    return ansMatches ? ansMatches.length : 0;
  }

  function getOfficialManifestArray() {
    const direct = [window.FLASHDECK_SETS, window.FLASHDECK_OFFICIAL_SETS, window.PRACTICE_SETS, typeof FLASHDECK_SETS !== 'undefined' ? FLASHDECK_SETS : null];
    for (let i = 0; i < direct.length; i++) {
      if (Array.isArray(direct[i]) && direct[i].length > 0) return direct[i];
    }
    return [];
  }

  function readAllRecordsFromIDB(dbName) {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve([]); return; }
      let done = false;
      const finish = (arr) => { if (!done) { done = true; resolve(arr); } };
      try {
        const req = indexedDB.open(dbName);
        req.onerror = () => finish([]);
        req.onblocked = () => finish([]);
        req.onupgradeneeded = () => { try { if (req.transaction) req.transaction.abort(); } catch (_) {} finish([]); };
        req.onsuccess = () => {
          const db = req.result;
          const storeNames = Array.from(db.objectStoreNames || []);
          if (storeNames.length === 0) { try { db.close(); } catch (_) {} finish([]); return; }
          const collected = [];
          let pending = storeNames.length;
          storeNames.forEach((storeName) => {
            try {
              const tx = db.transaction(storeName, 'readonly');
              const getAllReq = tx.objectStore(storeName).getAll();
              getAllReq.onsuccess = () => {
                if (Array.isArray(getAllReq.result)) collected.push(...getAllReq.result);
                if (--pending === 0) { try { db.close(); } catch (_) {} finish(collected); }
              };
              getAllReq.onerror = () => { if (--pending === 0) { try { db.close(); } catch (_) {} finish(collected); } };
            } catch (_) { if (--pending === 0) { try { db.close(); } catch (_) {} finish(collected); } }
          });
        };
      } catch (_) { finish([]); }
    });
  }

  function looksLikeDeckRecord(rec) {
    if (!rec || typeof rec !== 'object') return false;
    const hasTitle = typeof rec.title === 'string' || typeof rec.name === 'string';
    const hasBody = (typeof rec.content === 'string' && rec.content.trim().length > 0)
      || (typeof rec.rawText === 'string' && rec.rawText.trim().length > 0)
      || (typeof rec.text === 'string' && rec.text.trim().length > 0)
      || (Array.isArray(rec.questions) && rec.questions.length > 0)
      || (Array.isArray(rec.cards) && rec.cards.length > 0);
    return hasTitle && hasBody;
  }

  async function discoverUnofficialDecks() {
    const seen = new Set();
    const records = [];
    const addRecord = (rec) => {
      if (!looksLikeDeckRecord(rec)) return;
      const sig = String(rec.id || rec.deckId || `${rec.title || rec.name}::${String(rec.content || rec.rawText || '').slice(0, 64)}`);
      if (seen.has(sig)) return;
      seen.add(sig);
      records.push(rec);
    };
    const idbRecs = await readAllRecordsFromIDB('flashdeck_local_decks_db_v1');
    idbRecs.forEach(addRecord);
    try {
      const fb = JSON.parse(localStorage.getItem('flashdeck_local_decks_fallback_v1') || '[]');
      if (Array.isArray(fb)) fb.forEach(addRecord);
    } catch (_) {}
    return records;
  }

  async function refreshDeckCatalog() {
    const catalog = [];
    getOfficialManifestArray().forEach((item, idx) => {
      const id = String(item.id || `off_${idx}`);
      const folder = String(item.folderPath || (Array.isArray(item.folders) ? item.folders.join(' / ') : '') || 'Official Decks').trim();
      const rawText = String(item.content || '');
      catalog.push({
        uid: `official::${id}`,
        type: 'official',
        title: String(item.title || item.file || `Official Deck ${idx + 1}`),
        folder: folder || 'Official Decks',
        path: String(item.path || ''),
        cardsCount: countEstimate(item, rawText),
        rawText,
        questions: null,
        rawRecord: item
      });
    });

    const localRaw = await discoverUnofficialDecks();
    localRaw.forEach((item, idx) => {
      const id = String(item.id || item.deckId || `loc_${idx}`);
      const folder = String(item.folderPath || item.folder || (Array.isArray(item.folders) ? item.folders.join(' / ') : '') || 'My Decks').trim();
      const rawText = String(item.content || item.rawText || item.text || '');
      const preParsed = Array.isArray(item.questions) ? item.questions : (Array.isArray(item.cards) ? item.cards : null);
      catalog.push({
        uid: `local::${id}`,
        type: 'local',
        title: String(item.title || item.name || `My Deck ${idx + 1}`),
        folder: folder || 'My Decks',
        path: `local:${id}`,
        cardsCount: countEstimate(item, rawText),
        rawText,
        questions: preParsed,
        rawRecord: item
      });
    });

    const rawInputEl = document.getElementById('rawInput');
    if (rawInputEl && rawInputEl.value && rawInputEl.value.trim().length > 0) {
      const draftText = rawInputEl.value.trim();
      if (!catalog.some((d) => d.rawText && d.rawText.trim() === draftText)) {
        const draftQs = parseDeckText(draftText);
        if (draftQs.length > 0) {
          const draftTitle = (typeof state !== 'undefined' && state.parsedTitle && !mixState.activeMix)
            ? `${state.parsedTitle} (Unsaved Draft)`
            : 'Unsaved Add / Paste Draft';
          catalog.push({
            uid: 'local::__active_draft__',
            type: 'local',
            title: draftTitle,
            folder: 'Current Draft',
            path: '',
            cardsCount: draftQs.length,
            rawText: draftText,
            questions: draftQs,
            rawRecord: null
          });
        }
      }
    }

    mixState.catalog = catalog;
    const validIds = new Set(catalog.map((d) => d.uid));
    Array.from(mixState.selectedIds).forEach((id) => { if (!validIds.has(id)) mixState.selectedIds.delete(id); });
    return catalog;
  }

  async function hydrateDeckMediaIfAny(rawRecord) {
    if (!rawRecord || typeof mediaStore === 'undefined') return;
    const mediaBag = rawRecord.media || rawRecord.blobs || rawRecord.images;
    if (!mediaBag) return;
    const putBlob = async (key, val) => {
      if (!key || !val) return;
      try {
        if (typeof mediaStore.registerBlob === 'function') await mediaStore.registerBlob(key, val, false);
        else if (typeof mediaStore.put === 'function') await mediaStore.put(key, val);
      } catch (_) {}
    };
    if (Array.isArray(mediaBag)) {
      for (let i = 0; i < mediaBag.length; i++) {
        const e = mediaBag[i];
        if (e && (e.key || e.name)) await putBlob(e.key || e.name, e.blob || e.data || e.url);
      }
    } else if (typeof mediaBag === 'object') {
      const keys = Object.keys(mediaBag);
      for (let i = 0; i < keys.length; i++) await putBlob(keys[i], mediaBag[keys[i]]);
    }
  }

  /* ------------------------------------------------------------------------
     3. SAMPLING ENGINE (RANDOM, EQUAL SPLIT, PER-DECK + SMART CHOICE SHUFFLE)
     ------------------------------------------------------------------------ */
  function fyShuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function normalizeQuestionKey(q) {
    return String((q && q.question) || '')
      .replace(/^\s*\d+[\.\)]\s*/, '')
      .replace(/[^a-z0-9\s]/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function getQuotaForDeck(deck) {
    const raw = mixState.quotas[deck.uid];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return Math.min(deck.cardsCount || 5000, Math.floor(raw));
    }
    return Math.min(10, deck.cardsCount || 10);
  }

  function cloneAndPrepareCard(q, deckItem, seqIndex, finalBannerTitle) {
    const origChoices = Array.isArray(q._origChoices) ? q._origChoices : (Array.isArray(q.choices) ? q.choices : []);
    const origAnswer = q._origAnswer !== undefined ? q._origAnswer : q.answer;

    const copy = Object.assign({}, q);
    copy._origChoices = origChoices.map((c) => Object.assign({}, c));
    copy._origAnswer = origAnswer;
    copy.originalNumber = seqIndex;
    copy.number = seqIndex;
    copy.sectionTitle = (mixState.customTitle || '').trim() || q.sectionTitle || deckItem.title || finalBannerTitle;
    copy._mixSourceTitle = deckItem.title;
    copy._mixSourceType = deckItem.type;

    let finalChoices = origChoices.map((c) => Object.assign({}, c));
    let finalAnswer = origAnswer;

    if (mixState.shuffleChoices && origChoices.length >= 2) {
      if (!origChoices.some((c) => RE_LETTER_REF.test(String(c.text || '')))) {
        const movable = [];
        const pinned = [];
        origChoices.forEach((c) => {
          if (RE_PIN_BOTTOM.test(String(c.text || ''))) pinned.push(Object.assign({}, c));
          else movable.push(Object.assign({}, c));
        });
        if (movable.length >= 2) {
          const ordered = [...fyShuffle(movable), ...pinned];
          const slots = origChoices.map((c, idx) => c.letter || String.fromCharCode(65 + idx));
          finalChoices = ordered.map((c, idx) => {
            const newLetter = slots[idx] || String.fromCharCode(65 + idx);
            if (origAnswer && c.letter === origAnswer) finalAnswer = newLetter;
            return Object.assign({}, c, { letter: newLetter, _origLetter: c.letter });
          });
        }
      }
    }

    copy.choices = finalChoices;
    copy.answer = finalAnswer;
    return copy;
  }

  async function buildSampledQuestions() {
    const chosenDecks = mixState.catalog.filter((d) => mixState.selectedIds.has(d.uid));
    if (chosenDecks.length === 0) return { questions: [], decksUsed: 0, totalPool: 0 };

    const progressMap = readProgressMap();
    const seenKeys = new Set();
    const deckPools = [];

    for (let i = 0; i < chosenDecks.length; i++) {
      const deck = chosenDecks[i];
      await hydrateDeckMediaIfAny(deck.rawRecord);

      const qs = getCachedQuestions(deck);
      if (!qs || qs.length === 0) continue;

      const pKey = getDeckProgressKey(deck);
      const rec = pKey ? progressMap[pKey] : null;
      const studiedSet = new Set(rec && Array.isArray(rec.studied) ? rec.studied : []);

      const filtered = [];
      for (let j = 0; j < qs.length; j++) {
        const q = qs[j];
        if (!q) continue;
        if (mixState.onlyUnstudied) {
          const cardKey = q.noteId || `idx_${q.originalNumber}`;
          if (studiedSet.has(cardKey)) continue;
        }
        if (mixState.dedupe) {
          const key = normalizeQuestionKey(q);
          if (key && seenKeys.has(key)) continue;
          if (key) seenKeys.add(key);
        }
        filtered.push({ q, deck });
      }
      if (filtered.length > 0) deckPools.push({ deck, entries: filtered });
    }

    const totalPool = deckPools.reduce((sum, p) => sum + p.entries.length, 0);
    if (totalPool === 0) return { questions: [], decksUsed: 0, totalPool: 0 };

    let picked = [];

    if (mixState.mode === 'quota') {
      deckPools.forEach((p) => {
        const want = Math.min(getQuotaForDeck(p.deck), p.entries.length);
        if (want > 0) picked.push(...fyShuffle(p.entries).slice(0, want));
      });
      picked = fyShuffle(picked);
    } else {
      const limit = (!mixState.count || mixState.count <= 0) ? totalPool : Math.min(mixState.count, totalPool);
      if (mixState.mode === 'balanced' && deckPools.length > 1) {
        const shuffledDecks = fyShuffle(deckPools.map((p) => fyShuffle(p.entries)));
        const cursors = new Array(shuffledDecks.length).fill(0);
        while (picked.length < limit) {
          let progressed = false;
          for (let d = 0; d < shuffledDecks.length && picked.length < limit; d++) {
            if (cursors[d] < shuffledDecks[d].length) {
              picked.push(shuffledDecks[d][cursors[d]++]);
              progressed = true;
            }
          }
          if (!progressed) break;
        }
        picked = fyShuffle(picked);
      } else {
        const flat = [];
        deckPools.forEach((p) => p.entries.forEach((e) => flat.push(e)));
        picked = fyShuffle(flat).slice(0, limit);
      }
    }

    const decksUsed = new Set(picked.map((e) => e.deck.uid)).size;
    const defaultTitle = decksUsed === 1 && picked[0]
      ? `Random ${picked.length} \u2014 ${picked[0].deck.title}`
      : `Mixed Practice (${picked.length} Qs / ${decksUsed} Decks)`;
    const finalTitle = (mixState.customTitle || '').trim() || defaultTitle;

    const questions = picked.map((entry, idx) => cloneAndPrepareCard(entry.q, entry.deck, idx + 1, finalTitle));
    return { questions, decksUsed, totalPool, title: finalTitle };
  }

  async function applyMixToFlashdeck(autoStart) {
    if (mixState.catalog.length === 0) await refreshDeckCatalog();
    const { questions, decksUsed, totalPool, title } = await buildSampledQuestions();
    if (questions.length === 0) {
      notify(mixState.onlyUnstudied
        ? 'No unstudied questions left in the selected decks.'
        : 'Select at least one deck with questions first.');
      return false;
    }

    saveConfig();

    if (typeof state !== 'undefined') {
      state.activeOfficialDeck = null;
      if ('activeLocalDeck' in state) state.activeLocalDeck = null;
      state.parsedTitle = title;
      state.questions = questions;
      state.examViewManaged = true;
    }

    mixState.activeMix = true;
    mixState.lastMixSignature = `${title}::${questions.length}`;

    if (typeof applySettingsToUI === 'function') applySettingsToUI();
    if (typeof renderSetupPreview === 'function') renderSetupPreview();
    syncStep2MixControls();
    closeMixerModal();

    const clippedNote = (mixState.mode !== 'quota' && mixState.count > 0 && totalPool < mixState.count)
      ? ` (all ${totalPool} available)`
      : '';
    notify(`Loaded ${questions.length} questions from ${decksUsed} deck${decksUsed === 1 ? '' : 's'}${clippedNote}.`);

    if (autoStart && typeof startPresentation === 'function') startPresentation(0);
    return true;
  }

  /* ------------------------------------------------------------------------
     4. UI HELPERS & ZERO-SCROLL-JUMP RENDERING
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getVisibleCatalog() {
    const q = (mixState.search || '').trim().toLowerCase();
    return mixState.catalog.filter((d) => {
      if (mixState.sourceFilter === 'official' && d.type !== 'official') return false;
      if (mixState.sourceFilter === 'local' && d.type !== 'local') return false;
      if (q && !d.title.toLowerCase().includes(q) && !d.folder.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function getSelectedStats() {
    const progressMap = readProgressMap();
    let decks = 0;
    let totalPool = 0;
    let quotaDraw = 0;

    mixState.catalog.forEach((d) => {
      if (!mixState.selectedIds.has(d.uid)) return;
      decks++;
      let avail = Math.max(0, Number(d.cardsCount) || 0);
      if (mixState.onlyUnstudied) {
        const pKey = getDeckProgressKey(d);
        const rec = pKey ? progressMap[pKey] : null;
        const studied = rec && Array.isArray(rec.studied) ? rec.studied.length : 0;
        avail = Math.max(0, avail - studied);
      }
      totalPool += avail;
      quotaDraw += Math.min(getQuotaForDeck(d), avail);
    });

    const drawCount = mixState.mode === 'quota'
      ? quotaDraw
      : (totalPool === 0 ? 0 : (mixState.count === 0 ? totalPool : Math.min(mixState.count, totalPool)));

    return { decks, totalPool, drawCount };
  }

  function updateSummaryAndControls() {
    if (!ui.modal) return;
    const { decks, totalPool, drawCount } = getSelectedStats();
    const isQuota = mixState.mode === 'quota';

    if (ui.statDecks) ui.statDecks.textContent = String(decks);
    if (ui.statPool) ui.statPool.textContent = String(totalPool);
    if (ui.statDraw) ui.statDraw.textContent = String(drawCount);

    ui.filterBtns.forEach((btn) => btn.classList.toggle('active', btn.dataset.mixFilter === mixState.sourceFilter));
    ui.modeBtns.forEach((btn) => btn.classList.toggle('active', btn.dataset.mixMode === mixState.mode));

    if (ui.countWrap) ui.countWrap.classList.toggle('hidden', isQuota);
    if (ui.quotaHint) ui.quotaHint.classList.toggle('hidden', !isQuota);

    ui.countChips.forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.mixCount) === mixState.count);
    });

    if (ui.customCountInput && document.activeElement !== ui.customCountInput) {
      ui.customCountInput.value = mixState.count > 0 ? String(mixState.count) : '';
    }
    if (ui.chkShuffleChoices) ui.chkShuffleChoices.checked = Boolean(mixState.shuffleChoices);
    if (ui.chkUnstudied) ui.chkUnstudied.checked = Boolean(mixState.onlyUnstudied);
    if (ui.chkDedupe) ui.chkDedupe.checked = Boolean(mixState.dedupe);
    if (ui.customTitleInput && document.activeElement !== ui.customTitleInput) {
      ui.customTitleInput.value = mixState.customTitle || '';
    }

    const canStart = decks > 0 && drawCount > 0;
    if (ui.btnLoadPreview) ui.btnLoadPreview.disabled = !canStart;
    if (ui.btnStartMix) {
      ui.btnStartMix.disabled = !canStart;
      ui.btnStartMix.textContent = canStart ? `START MIX (${drawCount})` : 'START MIX';
    }

    if (ui.footerNote) {
      if (decks === 0) {
        ui.footerNote.textContent = 'Check one or more decks on the left to build a mix.';
      } else if (drawCount === 0) {
        ui.footerNote.textContent = mixState.onlyUnstudied
          ? '0 unstudied questions left in selected decks.'
          : 'Set at least 1 question to start.';
      } else {
        const modeLabel = mixState.mode === 'balanced' ? 'Equal split' : (mixState.mode === 'quota' ? 'Per-deck counts' : 'Random pool');
        ui.footerNote.textContent = `${modeLabel} \u00B7 ${drawCount} of ${totalPool} questions across ${decks} deck${decks === 1 ? '' : 's'}`;
      }
    }
  }

  function renderDeckList(preserveScroll) {
    if (!ui.deckListScroll) return;
    const prevTop = preserveScroll ? ui.deckListScroll.scrollTop : 0;
    const visible = getVisibleCatalog();
    const progressMap = readProgressMap();
    const isQuota = mixState.mode === 'quota';

    if (visible.length === 0) {
      ui.deckListScroll.innerHTML = '<div class="mixer-empty-state">No decks match your filter.</div>';
      updateSummaryAndControls();
      return;
    }

    const groups = new Map();
    visible.forEach((d) => {
      const key = `${d.type}::${d.folder}`;
      if (!groups.has(key)) groups.set(key, { key, type: d.type, folder: d.folder, items: [] });
      groups.get(key).items.push(d);
    });

    const parts = [];
    groups.forEach((grp) => {
      const totalCards = grp.items.reduce((s, d) => s + (d.cardsCount || 0), 0);
      const selCount = grp.items.filter((d) => mixState.selectedIds.has(d.uid)).length;
      const allSel = selCount === grp.items.length && grp.items.length > 0;
      const isLocal = grp.type === 'local';

      parts.push(`
        <div class="mixer-folder-block" data-folder-key="${escapeHtml(grp.key)}">
          <label class="mixer-folder-head">
            <span class="mixer-folder-left">
              <input type="checkbox" class="nb-checkbox nb-checkbox-sm" data-action="toggle-folder" ${allSel ? 'checked' : ''} />
              <span class="mixer-folder-name">${escapeHtml(grp.folder)}</span>
              <span class="mixer-source-tag ${isLocal ? 'is-local' : ''}">${isLocal ? 'My Decks' : 'Official'}</span>
            </span>
            <span class="mixer-folder-meta" data-folder-meta>${selCount}/${grp.items.length} &middot; ${totalCards} Qs</span>
          </label>
          <div class="mixer-deck-rows">
            ${grp.items.map((d) => {
              const checked = mixState.selectedIds.has(d.uid);
              const pKey = getDeckProgressKey(d);
              const rec = pKey ? progressMap[pKey] : null;
              const studied = rec && Array.isArray(rec.studied) ? rec.studied.length : 0;
              const quotaVal = getQuotaForDeck(d);
              return `
                <div class="mixer-deck-row ${checked ? 'is-selected' : ''}" data-uid="${escapeHtml(d.uid)}">
                  <label class="mixer-deck-left">
                    <input type="checkbox" class="nb-checkbox nb-checkbox-sm" data-action="toggle-deck" ${checked ? 'checked' : ''} />
                    <span class="mixer-deck-title">${escapeHtml(d.title)}</span>
                  </label>
                  <div class="mixer-deck-right">
                    ${studied > 0 ? `<span class="mixer-deck-prog" title="Studied">${studied}/${d.cardsCount}</span>` : ''}
                    ${isQuota && checked
                      ? `<span class="mixer-quota-box"><input type="number" class="nb-input mixer-quota-input" data-action="set-quota" data-uid="${escapeHtml(d.uid)}" min="0" max="${d.cardsCount}" value="${quotaVal}" /><span>/${d.cardsCount}</span></span>`
                      : `<span class="mixer-deck-badge">${d.cardsCount} Qs</span>`}
                  </div>
                </div>`;
            }).join('')}
          </div>
        </div>`);
    });

    ui.deckListScroll.innerHTML = parts.join('');
    ui.deckListScroll.querySelectorAll('.mixer-folder-block').forEach((fb) => {
      const grp = groups.get(fb.dataset.folderKey);
      if (!grp) return;
      const selCount = grp.items.filter((d) => mixState.selectedIds.has(d.uid)).length;
      const fcb = fb.querySelector('input[data-action="toggle-folder"]');
      if (fcb) fcb.indeterminate = selCount > 0 && selCount < grp.items.length;
    });

    if (preserveScroll) ui.deckListScroll.scrollTop = prevTop;
    updateSummaryAndControls();
  }

  function syncSelectionInPlace() {
    if (!ui.deckListScroll) return;
    if (mixState.mode === 'quota') {
      renderDeckList(true);
      return;
    }

    const visible = getVisibleCatalog();
    const byFolder = new Map();
    visible.forEach((d) => {
      const k = `${d.type}::${d.folder}`;
      if (!byFolder.has(k)) byFolder.set(k, []);
      byFolder.get(k).push(d);
    });

    ui.deckListScroll.querySelectorAll('.mixer-deck-row').forEach((row) => {
      const checked = mixState.selectedIds.has(row.dataset.uid);
      row.classList.toggle('is-selected', checked);
      const cb = row.querySelector('input[data-action="toggle-deck"]');
      if (cb) cb.checked = checked;
    });

    ui.deckListScroll.querySelectorAll('.mixer-folder-block').forEach((fb) => {
      const items = byFolder.get(fb.dataset.folderKey) || [];
      const selCount = items.filter((d) => mixState.selectedIds.has(d.uid)).length;
      const totalCards = items.reduce((s, d) => s + (d.cardsCount || 0), 0);
      const fcb = fb.querySelector('input[data-action="toggle-folder"]');
      if (fcb) {
        fcb.checked = items.length > 0 && selCount === items.length;
        fcb.indeterminate = selCount > 0 && selCount < items.length;
      }
      const meta = fb.querySelector('[data-folder-meta]');
      if (meta) meta.textContent = `${selCount}/${items.length} \u00B7 ${totalCards} Qs`;
    });

    updateSummaryAndControls();
  }

  async function openMixerModal() {
    if (!ui.modal) injectMixerModal();
    await refreshDeckCatalog();
    renderDeckList(false);
    ui.modal.classList.remove('hidden');
  }

  function closeMixerModal() {
    if (ui.modal) ui.modal.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     5. STEP 2 QUICK ACTIONS (RE-ROLL + EDIT MIX)
     ------------------------------------------------------------------------ */
  function syncStep2MixControls() {
    if (!ui.step2Actions) return;
    if (mixState.activeMix && typeof state !== 'undefined') {
      const curSig = `${state.parsedTitle || ''}::${Array.isArray(state.questions) ? state.questions.length : 0}`;
      if (curSig !== mixState.lastMixSignature) {
        mixState.activeMix = false;
        state.examViewManaged = false;
      }
    }
    ui.step2Actions.classList.toggle('hidden', !mixState.activeMix);
  }

  function injectStep2MixActions() {
    const titleBar = document.querySelector('.deck-title-bar')
      || document.querySelector('#deckReadyWrap .deck-top-strip');
    if (!titleBar || document.getElementById('mixStep2Actions')) return;

    const wrap = document.createElement('div');
    wrap.id = 'mixStep2Actions';
    wrap.className = 'mixer-step2-actions hidden';
    wrap.innerHTML = `
      <button id="btnMixReroll" type="button" class="nb-btn nb-btn-xs nb-btn-mint" title="Draw a fresh random set from your chosen decks">Re-roll</button>
      <button id="btnMixEdit" type="button" class="nb-btn nb-btn-xs nb-btn-subtle" title="Change decks or mix options">Edit Mix</button>
    `;
    titleBar.appendChild(wrap);

    ui.step2Actions = wrap;
    ui.btnRerollStep2 = wrap.querySelector('#btnMixReroll');
    ui.btnEditMixStep2 = wrap.querySelector('#btnMixEdit');

    ui.btnRerollStep2.addEventListener('click', () => applyMixToFlashdeck(false));
    ui.btnEditMixStep2.addEventListener('click', openMixerModal);

    const titleEl = document.getElementById('detectedTitleDisplay');
    if (titleEl && typeof MutationObserver !== 'undefined') {
      new MutationObserver(() => syncStep2MixControls()).observe(titleEl, {
        childList: true,
        characterData: true,
        subtree: true
      });
    }
  }

  /* ------------------------------------------------------------------------
     6. APP-NATIVE STYLES (MATCHES FLASHDECK SETTINGS & LIBRARY AESTHETIC)
     ------------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('flashdeckMixerStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckMixerStyles';
    style.textContent = `
      .mixer-open-btn {
        white-space: nowrap;
        flex-shrink: 0;
        margin-left: auto;
      }
      .mixer-modal-card {
        width: min(95vw, 880px);
        height: min(88dvh, 720px);
        max-height: 92dvh;
        display: flex;
        flex-direction: column;
        overflow: hidden;
      }
      .mixer-modal-head {
        flex-shrink: 0;
        background: var(--bg-panel-head, var(--bg-subtle)) !important;
        color: var(--ink-black) !important;
        border-bottom: var(--line-width-sm, 1px) solid var(--border-color) !important;
      }
      .mixer-modal-head .modal-title {
        color: var(--ink-black) !important;
        font-size: 0.94rem;
        letter-spacing: 0.04em;
      }
      .mixer-workspace {
        flex: 1 1 auto;
        min-height: 0;
        display: grid;
        grid-template-columns: minmax(0, 1.38fr) minmax(290px, 1fr);
        background: var(--bg-recessed, var(--bg-subtle));
        overflow: hidden;
      }
      .mixer-left-col {
        display: flex;
        flex-direction: column;
        min-height: 0;
        min-width: 0;
        border-right: var(--line-width-sm, 1px) solid var(--border-color);
        background: var(--bg-surface);
      }
      .mixer-picker-bar {
        flex-shrink: 0;
        padding: 0.72rem 0.9rem;
        border-bottom: var(--line-width-sm, 1px) solid var(--border-soft);
        background: var(--bg-panel-head, var(--bg-subtle));
        display: flex;
        flex-direction: column;
        gap: 0.52rem;
      }
      .mixer-search-input {
        width: 100%;
        padding: 0.44rem 0.65rem;
        font-size: 0.85rem;
      }
      .mixer-filter-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        flex-wrap: wrap;
      }
      .mixer-filter-tabs {
        display: inline-flex;
        align-items: center;
        gap: 0.2rem;
        padding: 0.18rem;
        background: var(--bg-recessed, var(--bg-subtle));
        border: var(--line-width-sm, 1px) solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 6px);
      }
      .mixer-filter-btn {
        border: none;
        background: transparent;
        color: var(--ink-muted);
        font-family: var(--font-ui);
        font-size: 0.74rem;
        font-weight: 700;
        padding: 0.28rem 0.58rem;
        border-radius: 4px;
        cursor: pointer;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .mixer-filter-btn:hover { color: var(--ink-black); }
      .mixer-filter-btn.active {
        background: var(--bg-surface);
        color: var(--ink-black);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.14);
      }
      .mixer-bulk-actions {
        display: inline-flex;
        align-items: center;
        gap: 0.32rem;
      }
      .mixer-deck-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        display: block;
        padding: 0.72rem 0.9rem 0.95rem;
      }
      .mixer-folder-block {
        margin-bottom: 0.85rem;
      }
      .mixer-folder-block:last-child {
        margin-bottom: 0;
      }
      .mixer-folder-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding: 0.24rem 0.2rem 0.38rem;
        cursor: pointer;
        user-select: none;
      }
      .mixer-folder-left {
        display: inline-flex;
        align-items: center;
        gap: 0.48rem;
        min-width: 0;
      }
      .mixer-folder-name {
        font-size: 0.76rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--ink-black);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mixer-source-tag {
        font-family: var(--font-mono, monospace);
        font-size: 0.63rem;
        font-weight: 700;
        text-transform: uppercase;
        padding: 0.1rem 0.36rem;
        border-radius: 4px;
        border: 1px solid var(--border-soft);
        color: var(--ink-muted);
        background: var(--bg-subtle);
        flex-shrink: 0;
      }
      .mixer-source-tag.is-local {
        color: var(--accent-orange);
        border-color: var(--accent-orange);
        background: transparent;
      }
      .mixer-folder-meta {
        font-family: var(--font-mono, monospace);
        font-size: 0.71rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .mixer-deck-rows {
        display: flex;
        flex-direction: column;
        gap: 0.34rem;
      }
      .mixer-deck-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.6rem;
        padding: 0.52rem 0.7rem;
        background: var(--bg-subtle);
        border: var(--line-width-sm, 1px) solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 6px);
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      .mixer-deck-row:hover { border-color: var(--border-color); }
      .mixer-deck-row.is-selected {
        background: var(--bg-surface);
        border-color: var(--accent-orange);
        box-shadow: inset 0 0 0 1px var(--accent-orange);
      }
      .mixer-deck-left {
        display: inline-flex;
        align-items: center;
        gap: 0.56rem;
        min-width: 0;
        flex: 1 1 auto;
        cursor: pointer;
        user-select: none;
      }
      .mixer-deck-title {
        font-size: 0.84rem;
        font-weight: 600;
        color: var(--ink-black);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mixer-deck-row.is-selected .mixer-deck-title { font-weight: 700; }
      .mixer-deck-right {
        display: inline-flex;
        align-items: center;
        gap: 0.42rem;
        flex-shrink: 0;
      }
      .mixer-deck-prog {
        font-family: var(--font-mono, monospace);
        font-size: 0.69rem;
        font-weight: 600;
        color: var(--ink-muted);
        padding: 0.08rem 0.34rem;
        border-radius: 4px;
        background: var(--bg-recessed, var(--bg-subtle));
      }
      .mixer-deck-badge {
        font-family: var(--font-mono, monospace);
        font-size: 0.73rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
      }
      .mixer-quota-box {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        font-family: var(--font-mono, monospace);
        font-size: 0.74rem;
        font-weight: 700;
        color: var(--ink-muted);
      }
      .mixer-quota-input {
        width: 54px;
        padding: 0.18rem 0.3rem;
        text-align: center;
        font-family: var(--font-mono, monospace);
        font-size: 0.78rem;
        font-weight: 700;
        border-color: var(--accent-orange) !important;
      }
      .mixer-empty-state {
        padding: 1.5rem 0.8rem;
        text-align: center;
        font-size: 0.84rem;
        color: var(--ink-muted);
        border: 1px dashed var(--border-color);
        border-radius: var(--ui-radius, 6px);
      }
      .mixer-right-col {
        min-height: 0;
        min-width: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        display: block;
        padding: 0.85rem 0.95rem 1rem;
        background: var(--bg-recessed, var(--bg-subtle));
      }
      .mixer-stats-strip {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.48rem;
        margin-bottom: 0.82rem;
      }
      .mixer-stat-box {
        background: var(--bg-surface);
        border: var(--line-width-sm, 1px) solid var(--border-color);
        border-radius: var(--ui-radius-sm, 6px);
        padding: 0.54rem 0.45rem;
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 0.12rem;
        box-shadow: var(--shadow-sm);
      }
      .mixer-stat-box.is-accent { border-color: var(--accent-orange); }
      .mixer-stat-val {
        font-family: var(--font-mono, monospace);
        font-size: 1.12rem;
        font-weight: 800;
        color: var(--ink-black);
        line-height: 1.15;
      }
      .mixer-stat-box.is-accent .mixer-stat-val { color: var(--accent-orange); }
      .mixer-stat-lbl {
        font-size: 0.67rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--ink-muted);
      }
      .mixer-config-card {
        background: var(--bg-surface);
        border: var(--line-width-sm, 1px) solid var(--border-color);
        border-radius: var(--ui-radius, 6px);
        padding: 0.85rem 0.9rem;
        display: flex;
        flex-direction: column;
        gap: 0.82rem;
        box-shadow: var(--shadow-sm);
      }
      .mixer-count-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.36rem;
      }
      .mixer-count-grid .timer-chip {
        width: 100%;
        text-align: center;
        padding: 0.38rem 0.25rem;
      }
      .mixer-custom-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        margin-top: 0.38rem;
      }
      .mixer-custom-row .nb-input {
        width: 96px;
        padding: 0.34rem 0.5rem;
        text-align: right;
      }
      .mixer-quota-hint {
        font-size: 0.78rem;
        color: var(--ink-muted);
        background: var(--bg-subtle);
        border: var(--line-width-sm, 1px) solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 6px);
        padding: 0.5rem 0.65rem;
        line-height: 1.4;
      }
      .mixer-toggles-stack {
        display: flex;
        flex-direction: column;
        gap: 0.45rem;
      }
      .mixer-modal-footer {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.72rem 1rem;
        background: var(--bg-surface);
        border-top: var(--line-width-sm, 1px) solid var(--border-color);
      }
      .mixer-footer-note {
        font-family: var(--font-mono, monospace);
        font-size: 0.74rem;
        color: var(--ink-muted);
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mixer-footer-btns {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        flex-shrink: 0;
      }
      .mixer-step2-actions {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        flex-shrink: 0;
        margin-left: 0.5rem;
      }
      @media screen and (max-width: 780px) {
        .mixer-modal-card { width: 96vw; height: 90dvh; }
        .mixer-workspace {
          grid-template-columns: 1fr;
          grid-template-rows: minmax(0, 1.15fr) minmax(0, 1fr);
        }
        .mixer-left-col {
          border-right: none;
          border-bottom: var(--line-width-sm, 1px) solid var(--border-color);
        }
        .mixer-modal-footer {
          flex-direction: column;
          align-items: stretch;
          gap: 0.5rem;
        }
        .mixer-footer-note { white-space: normal; text-align: center; }
        .mixer-footer-btns { width: 100%; }
        .mixer-footer-btns .nb-btn { flex: 1 1 0; }
      }
    `;
    document.head.appendChild(style);
  }

  /* ------------------------------------------------------------------------
     7. OPEN BUTTON & CLEAN 2-COLUMN MODAL
     ------------------------------------------------------------------------ */
  function injectOpenButton() {
    if (document.getElementById('btnOpenDeckMixer')) return;
    const leftPanel = document.getElementById('setupLeftPanel');
    if (!leftPanel) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenDeckMixer';
    btn.type = 'button';
    btn.className = 'nb-btn nb-btn-xs nb-btn-mint mixer-open-btn';
    btn.textContent = 'Mix Decks';
    btn.title = 'Combine Official and My Decks into a randomized study session';
    btn.addEventListener('click', openMixerModal);

    const panelHead = leftPanel.querySelector('.panel-header, .panel-head, .card-header, .step-header');
    if (panelHead) panelHead.appendChild(btn);
    else leftPanel.prepend(btn);
    ui.openBtn = btn;
  }

  function injectMixerModal() {
    if (document.getElementById('mixerModal')) return;

    const backdrop = document.createElement('div');
    backdrop.id = 'mixerModal';
    backdrop.className = 'modal-backdrop hidden';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'mixerModalTitle');

    const chipsHtml = COUNT_PRESETS.map((n) => (
      `<button type="button" class="timer-chip" data-mix-count="${n}">${n === 0 ? 'All' : n}</button>`
    )).join('');

    backdrop.innerHTML = `
      <div class="modal-card mixer-modal-card">
        <div class="modal-header mixer-modal-head">
          <h3 id="mixerModalTitle" class="modal-title">Deck Mixer</h3>
          <button id="btnCloseMixer" class="nb-btn nb-btn-sm" type="button">&times; CLOSE</button>
        </div>

        <div class="mixer-workspace">
          <div class="mixer-left-col">
            <div class="mixer-picker-bar">
              <input id="mixSearchInput" type="search" class="nb-input mixer-search-input" placeholder="Search Official or My Decks..." />
              <div class="mixer-filter-row">
                <div class="mixer-filter-tabs" role="tablist" aria-label="Deck source filter">
                  <button type="button" class="mixer-filter-btn active" data-mix-filter="all">All</button>
                  <button type="button" class="mixer-filter-btn" data-mix-filter="official">Official</button>
                  <button type="button" class="mixer-filter-btn" data-mix-filter="local">My Decks</button>
                </div>
                <div class="mixer-bulk-actions">
                  <button id="btnMixSelectAll" type="button" class="nb-btn nb-btn-xs nb-btn-subtle">Select All</button>
                  <button id="btnMixClearAll" type="button" class="nb-btn nb-btn-xs nb-btn-subtle">Clear</button>
                </div>
              </div>
            </div>
            <div id="mixDeckScroll" class="mixer-deck-scroll"></div>
          </div>

          <div class="mixer-right-col">
            <div class="mixer-stats-strip">
              <div class="mixer-stat-box">
                <span id="mixStatDecks" class="mixer-stat-val">0</span>
                <span class="mixer-stat-lbl">Decks</span>
              </div>
              <div class="mixer-stat-box">
                <span id="mixStatPool" class="mixer-stat-val">0</span>
                <span class="mixer-stat-lbl">Available</span>
              </div>
              <div class="mixer-stat-box is-accent">
                <span id="mixStatDraw" class="mixer-stat-val">0</span>
                <span class="mixer-stat-lbl">To Answer</span>
              </div>
            </div>

            <div class="mixer-config-card">
              <div class="setting-group">
                <span class="field-label">Mix Method</span>
                <div class="segmented-group segmented-3">
                  <button type="button" class="seg-btn" data-mix-mode="random">Random</button>
                  <button type="button" class="seg-btn" data-mix-mode="balanced">Equal Split</button>
                  <button type="button" class="seg-btn" data-mix-mode="quota">Per-Deck</button>
                </div>
              </div>

              <div id="mixCountWrap" class="setting-group">
                <span class="field-label">Question Count</span>
                <div class="mixer-count-grid">${chipsHtml}</div>
                <div class="mixer-custom-row">
                  <label for="mixCustomCount" class="settings-mini-label">Custom count</label>
                  <input id="mixCustomCount" type="number" min="1" max="5000" placeholder="50" class="nb-input nb-input-sm" />
                </div>
              </div>

              <div id="mixQuotaHint" class="mixer-quota-hint hidden">
                Enter exact question counts directly beside each checked deck on the left.
              </div>

              <div class="mixer-toggles-stack">
                <label class="toggle-row settings-switch-row" for="chkMixShuffleChoices">
                  <span class="settings-row-copy">
                    <span class="settings-row-label">Shuffle Choices</span>
                    <span class="settings-row-desc">Randomize A&ndash;D order (keeps All/None at bottom)</span>
                  </span>
                  <input id="chkMixShuffleChoices" type="checkbox" class="nb-checkbox toggle-switch" checked />
                </label>

                <label class="toggle-row settings-switch-row" for="chkMixUnstudied">
                  <span class="settings-row-copy">
                    <span class="settings-row-label">Unstudied Only</span>
                    <span class="settings-row-desc">Draw only questions you haven&rsquo;t reviewed yet</span>
                  </span>
                  <input id="chkMixUnstudied" type="checkbox" class="nb-checkbox toggle-switch" />
                </label>

                <label class="toggle-row settings-switch-row" for="chkMixDedupe">
                  <span class="settings-row-copy">
                    <span class="settings-row-label">Skip Duplicates</span>
                    <span class="settings-row-desc">Avoid repeated questions across decks</span>
                  </span>
                  <input id="chkMixDedupe" type="checkbox" class="nb-checkbox toggle-switch" checked />
                </label>
              </div>

              <div class="setting-group">
                <label for="mixCustomTitle" class="field-label">Banner Title (Optional)</label>
                <input id="mixCustomTitle" type="text" class="nb-input nb-input-sm" placeholder="e.g., Mixed Mock Exam (50 Qs)" />
              </div>
            </div>
          </div>
        </div>

        <div class="mixer-modal-footer">
          <span id="mixFooterNote" class="mixer-footer-note">Check one or more decks on the left to build a mix.</span>
          <div class="mixer-footer-btns">
            <button id="btnMixLoadPreview" type="button" class="nb-btn nb-btn-sm">Load Preview</button>
            <button id="btnMixStartNow" type="button" class="nb-btn nb-btn-sm nb-btn-orange">START MIX</button>
          </div>
        </div>
      </div>`;

    document.body.appendChild(backdrop);

    ui.modal = backdrop;
    ui.btnClose = backdrop.querySelector('#btnCloseMixer');
    ui.searchInput = backdrop.querySelector('#mixSearchInput');
    ui.filterBtns = Array.from(backdrop.querySelectorAll('[data-mix-filter]'));
    ui.btnSelectVisible = backdrop.querySelector('#btnMixSelectAll');
    ui.btnClearAll = backdrop.querySelector('#btnMixClearAll');
    ui.deckListScroll = backdrop.querySelector('#mixDeckScroll');
    ui.statDecks = backdrop.querySelector('#mixStatDecks');
    ui.statPool = backdrop.querySelector('#mixStatPool');
    ui.statDraw = backdrop.querySelector('#mixStatDraw');
    ui.countWrap = backdrop.querySelector('#mixCountWrap');
    ui.countChips = Array.from(backdrop.querySelectorAll('[data-mix-count]'));
    ui.customCountInput = backdrop.querySelector('#mixCustomCount');
    ui.quotaHint = backdrop.querySelector('#mixQuotaHint');
    ui.modeBtns = Array.from(backdrop.querySelectorAll('[data-mix-mode]'));
    ui.chkShuffleChoices = backdrop.querySelector('#chkMixShuffleChoices');
    ui.chkUnstudied = backdrop.querySelector('#chkMixUnstudied');
    ui.chkDedupe = backdrop.querySelector('#chkMixDedupe');
    ui.customTitleInput = backdrop.querySelector('#mixCustomTitle');
    ui.footerNote = backdrop.querySelector('#mixFooterNote');
    ui.btnLoadPreview = backdrop.querySelector('#btnMixLoadPreview');
    ui.btnStartMix = backdrop.querySelector('#btnMixStartNow');

    ui.btnClose.addEventListener('click', closeMixerModal);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeMixerModal(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ui.modal && !ui.modal.classList.contains('hidden')) {
        e.stopPropagation();
        closeMixerModal();
      }
    }, true);

    ui.searchInput.addEventListener('input', () => {
      mixState.search = ui.searchInput.value || '';
      renderDeckList(false);
    });

    ui.filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mixState.sourceFilter = btn.dataset.mixFilter || 'all';
        renderDeckList(false);
      });
    });

    ui.btnSelectVisible.addEventListener('click', () => {
      getVisibleCatalog().forEach((d) => mixState.selectedIds.add(d.uid));
      saveConfig();
      syncSelectionInPlace();
    });

    ui.btnClearAll.addEventListener('click', () => {
      mixState.selectedIds.clear();
      saveConfig();
      syncSelectionInPlace();
    });

    ui.deckListScroll.addEventListener('change', (e) => {
      const action = e.target.dataset && e.target.dataset.action;
      if (action === 'toggle-deck') {
        const uid = e.target.closest('.mixer-deck-row')?.dataset.uid;
        if (!uid) return;
        if (e.target.checked) mixState.selectedIds.add(uid);
        else mixState.selectedIds.delete(uid);
        saveConfig();
        syncSelectionInPlace();
      } else if (action === 'toggle-folder') {
        const fk = e.target.closest('.mixer-folder-block')?.dataset.folderKey;
        if (!fk) return;
        getVisibleCatalog().forEach((d) => {
          if (`${d.type}::${d.folder}` === fk) {
            if (e.target.checked) mixState.selectedIds.add(d.uid);
            else mixState.selectedIds.delete(d.uid);
          }
        });
        saveConfig();
        syncSelectionInPlace();
      }
    });

    ui.deckListScroll.addEventListener('input', (e) => {
      if (e.target.dataset && e.target.dataset.action === 'set-quota') {
        const val = parseInt(e.target.value, 10);
        mixState.quotas[e.target.dataset.uid] = Number.isFinite(val) && val >= 0 ? val : 0;
        saveConfig();
        updateSummaryAndControls();
      }
    });

    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mixState.mode = btn.dataset.mixMode || 'random';
        saveConfig();
        renderDeckList(true);
      });
    });

    ui.countChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        mixState.count = Number(chip.dataset.mixCount) || 0;
        saveConfig();
        updateSummaryAndControls();
      });
    });

    ui.customCountInput.addEventListener('input', () => {
      const raw = parseInt(ui.customCountInput.value, 10);
      mixState.count = Number.isFinite(raw) && raw > 0 ? Math.min(5000, raw) : 0;
      saveConfig();
      updateSummaryAndControls();
    });

    ui.chkShuffleChoices.addEventListener('change', () => {
      mixState.shuffleChoices = ui.chkShuffleChoices.checked;
      saveConfig();
    });

    ui.chkUnstudied.addEventListener('change', () => {
      mixState.onlyUnstudied = ui.chkUnstudied.checked;
      saveConfig();
      updateSummaryAndControls();
    });

    ui.chkDedupe.addEventListener('change', () => {
      mixState.dedupe = ui.chkDedupe.checked;
      saveConfig();
    });

    ui.customTitleInput.addEventListener('input', () => {
      mixState.customTitle = ui.customTitleInput.value;
      saveConfig();
    });

    ui.btnLoadPreview.addEventListener('click', () => applyMixToFlashdeck(false));
    ui.btnStartMix.addEventListener('click', () => applyMixToFlashdeck(true));
  }

  function boot() {
    loadSavedConfig();
    ensureReportButtonInDock();
    injectStyles();
    injectOpenButton();
    injectStep2MixActions();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();