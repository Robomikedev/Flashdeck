'use strict';

/* ==========================================================================
   FLASHDECK DECK MIXER (js/mixer.js)
   Combine Official Decks + My Decks (Unofficial) and draw random or balanced
   question sets. Zero emojis, independent scrolling panes, file:/// safe.
   ========================================================================== */
(function initFlashdeckMixer() {
  if (window.__FLASHDECK_MIXER_LOADED__) return;
  window.__FLASHDECK_MIXER_LOADED__ = true;

  const STORAGE_KEY = 'flashdeck_mixer_config_v1';
  const COUNT_PRESETS = [10, 25, 50, 75, 100, 0]; // 0 = All

  const mixState = {
    catalog: [],            // [{ uid, type, title, folder, cardsCount, rawText, questions, rawRecord }]
    selectedIds: new Set(),
    sourceFilter: 'all',    // 'all' | 'official' | 'local'
    count: 50,              // 0 = All
    mode: 'random',         // 'random' | 'balanced'
    dedupe: true,
    customTitle: '',
    search: '',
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
    countChips: [],
    customCountInput: null,
    modeBtns: [],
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
     1. REPORT BUTTON DOCK PLACEMENT GUARD
     ------------------------------------------------------------------------ */
  function ensureReportButtonInDock() {
    const btn = document.getElementById('btnReportQuestion');
    const dock = document.querySelector('.control-dock');
    if (!btn || !dock) return;
    btn.classList.add('nb-btn', 'nb-btn-sm', 'dock-report-btn');
    if (!dock.contains(btn)) {
      dock.appendChild(btn);
    }
  }

  /* ------------------------------------------------------------------------
     2. PERSISTENCE
     ------------------------------------------------------------------------ */
  function loadSavedConfig() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (Array.isArray(raw.selectedIds)) {
        mixState.selectedIds = new Set(raw.selectedIds.map(String));
      }
      if (typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count >= 0) {
        mixState.count = Math.floor(raw.count);
      }
      if (raw.mode === 'balanced' || raw.mode === 'random') {
        mixState.mode = raw.mode;
      }
      if (typeof raw.dedupe === 'boolean') {
        mixState.dedupe = raw.dedupe;
      }
      if (typeof raw.customTitle === 'string') {
        mixState.customTitle = raw.customTitle;
      }
    } catch (_) { /* ignore storage errors */ }
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        selectedIds: Array.from(mixState.selectedIds),
        count: mixState.count,
        mode: mixState.mode,
        dedupe: Boolean(mixState.dedupe),
        customTitle: mixState.customTitle || ''
      }));
    } catch (_) { /* ignore quota errors */ }
  }

  function notify(msg) {
    if (typeof showToast === 'function') {
      try { showToast(msg); return; } catch (_) {}
    }
    if (typeof window.showToast === 'function') {
      try { window.showToast(msg); } catch (_) {}
    }
  }

  /* ------------------------------------------------------------------------
     3. PARSER BRIDGE & DECK DISCOVERY (OFFICIAL + UNOFFICIAL / MY DECKS)
     ------------------------------------------------------------------------ */
  function parseDeckText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return [];

    const candidates = [
      typeof parseQuestionsText === 'function' ? parseQuestionsText : null
    ];
    const commonNames = [
      'parseFlashcards',
      'parseInputText',
      'parseRawInput',
      'parseRawText',
      'parseQuestions',
      'parseDeckText',
      'parseTextToQuestions',
      'parseContent',
      'parseDeck'
    ];
    commonNames.forEach((fnName) => {
      if (typeof window[fnName] === 'function' && !candidates.includes(window[fnName])) {
        candidates.push(window[fnName]);
      }
    });

    for (let i = 0; i < candidates.length; i++) {
      if (typeof candidates[i] !== 'function') continue;
      try {
        const res = candidates[i](text);
        if (Array.isArray(res) && res.length > 0) return res;
        if (res && Array.isArray(res.questions) && res.questions.length > 0) return res.questions;
      } catch (_) { /* try next candidate */ }
    }
    return [];
  }

  function getOfficialManifestArray() {
    const direct = [
      window.FLASHDECK_OFFICIAL_SETS,
      window.FLASHDECK_SETS,
      window.PRACTICE_SETS,
      window.OFFICIAL_SETS,
      window.OFFICIAL_DECKS,
      typeof PRACTICE_SETS !== 'undefined' ? PRACTICE_SETS : null,
      typeof FLASHDECK_SETS !== 'undefined' ? FLASHDECK_SETS : null
    ];
    for (let i = 0; i < direct.length; i++) {
      if (Array.isArray(direct[i]) && direct[i].length > 0) return direct[i];
    }
    try {
      const keys = Object.keys(window);
      for (let i = 0; i < keys.length; i++) {
        const val = window[keys[i]];
        if (
          Array.isArray(val) &&
          val.length > 0 &&
          val[0] &&
          typeof val[0] === 'object' &&
          typeof val[0].title === 'string' &&
          typeof val[0].content === 'string'
        ) {
          return val;
        }
      }
    } catch (_) { /* ignore */ }
    return [];
  }

  function readAllRecordsFromIDB(dbName) {
    return new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') { resolve([]); return; }
      let req;
      try {
        req = indexedDB.open(dbName);
      } catch (_) {
        resolve([]);
        return;
      }
      let createdFresh = false;
      req.onupgradeneeded = () => { createdFresh = true; };
      req.onerror = () => resolve([]);
      req.onsuccess = () => {
        const db = req.result;
        if (createdFresh || !db.objectStoreNames || db.objectStoreNames.length === 0) {
          try { db.close(); } catch (_) {}
          if (createdFresh) {
            try { indexedDB.deleteDatabase(dbName); } catch (_) {}
          }
          resolve([]);
          return;
        }
        const storeNames = Array.from(db.objectStoreNames);
        const found = [];
        let pending = storeNames.length;
        const finishOne = () => {
          pending--;
          if (pending <= 0) {
            try { db.close(); } catch (_) {}
            resolve(found);
          }
        };
        storeNames.forEach((sName) => {
          try {
            const tx = db.transaction(sName, 'readonly');
            const store = tx.objectStore(sName);
            const g = store.getAll();
            g.onsuccess = () => {
              if (Array.isArray(g.result)) {
                g.result.forEach((rec) => {
                  if (rec && typeof rec === 'object') found.push(rec);
                });
              }
              finishOne();
            };
            g.onerror = finishOne;
          } catch (_) {
            finishOne();
          }
        });
      };
    });
  }

  function looksLikeDeckRecord(rec) {
    if (!rec || typeof rec !== 'object') return false;
    const hasTitle = typeof rec.title === 'string' || typeof rec.name === 'string';
    const hasContent =
      (typeof rec.content === 'string' && rec.content.trim().length > 0) ||
      (typeof rec.rawText === 'string' && rec.rawText.trim().length > 0) ||
      (typeof rec.text === 'string' && rec.text.trim().length > 0) ||
      (Array.isArray(rec.questions) && rec.questions.length > 0) ||
      (Array.isArray(rec.cards) && rec.cards.length > 0);
    return hasTitle && hasContent;
  }

  async function discoverUnofficialDecks() {
    const records = [];
    const seenIds = new Set();

    const addRecord = (rec) => {
      if (!looksLikeDeckRecord(rec)) return;
      const id = String(rec.id || rec.deckId || rec.key || (rec.title || rec.name));
      if (seenIds.has(id)) return;
      seenIds.add(id);
      records.push(rec);
    };

    const memCandidates = [
      typeof window.getLocalDecks === 'function' ? window.getLocalDecks : null,
      typeof window.getAllLocalDecks === 'function' ? window.getAllLocalDecks : null,
      typeof window.loadLocalDecks === 'function' ? window.loadLocalDecks : null
    ];
    for (let i = 0; i < memCandidates.length; i++) {
      if (!memCandidates[i]) continue;
      try {
        const res = await memCandidates[i]();
        if (Array.isArray(res)) res.forEach(addRecord);
      } catch (_) { /* ignore */ }
    }

    const dbNames = new Set(['flashdeck_local_decks_db_v1']);
    if (typeof indexedDB !== 'undefined' && typeof indexedDB.databases === 'function') {
      try {
        const dbs = await indexedDB.databases();
        if (Array.isArray(dbs)) {
          dbs.forEach((info) => {
            if (info && info.name && /flashdeck.*deck|local.*deck|my.*deck/i.test(info.name)) {
              dbNames.add(info.name);
            }
          });
        }
      } catch (_) { /* ignore */ }
    }

    for (const dbName of dbNames) {
      const idbRecs = await readAllRecordsFromIDB(dbName);
      idbRecs.forEach(addRecord);
    }

    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || !/flashdeck.*(local|custom|user|my).*deck/i.test(k)) continue;
        const val = localStorage.getItem(k);
        if (!val || (val[0] !== '[' && val[0] !== '{')) continue;
        try {
          const parsed = JSON.parse(val);
          if (Array.isArray(parsed)) parsed.forEach(addRecord);
          else if (parsed && Array.isArray(parsed.decks)) parsed.decks.forEach(addRecord);
          else if (parsed && typeof parsed === 'object') Object.values(parsed).forEach(addRecord);
        } catch (_) { /* ignore */ }
      }
    } catch (_) { /* ignore */ }

    return records;
  }

  const _parsedDeckCache = new Map();

  function getCachedParsedQuestions(uid, rawText, preParsed) {
    if (Array.isArray(preParsed) && preParsed.length > 0) return preParsed;
    const text = String(rawText || '');
    if (!text.trim()) return [];
    const sig = `${text.length}:${text.slice(0, 80)}:${text.slice(-80)}`;
    const hit = _parsedDeckCache.get(uid);
    if (hit && hit.sig === sig) return hit.qs;
    const qs = parseDeckText(text);
    _parsedDeckCache.set(uid, { sig, qs });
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
    if (ansMatches && ansMatches.length > 0) return ansMatches.length;
    return 0;
  }

  async function refreshDeckCatalog() {
    const catalog = [];

    const officialRaw = getOfficialManifestArray();
    officialRaw.forEach((item, idx) => {
      const id = String(item.id || `off_${idx}`);
      const folder = String(item.folderPath || (Array.isArray(item.folders) ? item.folders.join(' / ') : '') || 'Official Decks').trim();
      const rawText = String(item.content || '');
      catalog.push({
        uid: `official::${id}`,
        type: 'official',
        title: String(item.title || item.file || `Official Deck ${idx + 1}`),
        folder: folder || 'Official Decks',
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
        cardsCount: countEstimate(item, rawText),
        rawText,
        questions: preParsed,
        rawRecord: item
      });
    });

    const rawInputEl = document.getElementById('rawInput');
    if (rawInputEl && rawInputEl.value && rawInputEl.value.trim().length > 0) {
      const draftText = rawInputEl.value.trim();
      const alreadyExists = catalog.some((d) => d.rawText && d.rawText.trim() === draftText);
      if (!alreadyExists) {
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
    Array.from(mixState.selectedIds).forEach((id) => {
      if (!validIds.has(id)) mixState.selectedIds.delete(id);
    });

    return catalog;
  }

  async function hydrateDeckMediaIfAny(rawRecord) {
    if (!rawRecord || typeof mediaStore === 'undefined') return;
    const mediaBag = rawRecord.media || rawRecord.blobs || rawRecord.images;
    if (!mediaBag) return;

    const putBlob = async (key, val) => {
      if (!key || !val) return;
      try {
        if (typeof mediaStore.put === 'function') await mediaStore.put(key, val);
        else if (typeof mediaStore.set === 'function') await mediaStore.set(key, val);
        else if (typeof mediaStore.registerBlob === 'function') await mediaStore.registerBlob(key, val);
      } catch (_) { /* ignore */ }
    };

    if (Array.isArray(mediaBag)) {
      for (let i = 0; i < mediaBag.length; i++) {
        const entry = mediaBag[i];
        if (entry && (entry.key || entry.name)) {
          await putBlob(entry.key || entry.name, entry.blob || entry.data || entry.url);
        }
      }
    } else if (typeof mediaBag === 'object') {
      const keys = Object.keys(mediaBag);
      for (let i = 0; i < keys.length; i++) {
        await putBlob(keys[i], mediaBag[keys[i]]);
      }
    }
  }

  /* ------------------------------------------------------------------------
     4. RANDOM & BALANCED SAMPLING ENGINE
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

  function cloneCard(q, deckItem, seqIndex) {
    const copy = Object.assign({}, q);
    if (Array.isArray(q.choices)) {
      copy.choices = q.choices.map((c) => Object.assign({}, c));
    }
    copy.originalNumber = seqIndex;
    copy.number = seqIndex;
    const customBanner = (mixState.customTitle || '').trim();
    copy.sectionTitle = customBanner || q.sectionTitle || deckItem.title;
    copy._mixSourceTitle = deckItem.title;
    copy._mixSourceType = deckItem.type;
    return copy;
  }

  async function buildSampledQuestions() {
    const chosenDecks = mixState.catalog.filter((d) => mixState.selectedIds.has(d.uid));
    if (chosenDecks.length === 0) return { questions: [], decksUsed: 0, totalPool: 0 };

    const seenKeys = new Set();
    const deckPools = [];

    for (let i = 0; i < chosenDecks.length; i++) {
      const deck = chosenDecks[i];
      await hydrateDeckMediaIfAny(deck.rawRecord);

      const qs = getCachedParsedQuestions(deck.uid, deck.rawText, deck.questions);

      if (!Array.isArray(qs) || qs.length === 0) continue;

      const filtered = [];
      for (let j = 0; j < qs.length; j++) {
        const q = qs[j];
        if (!q) continue;
        if (mixState.dedupe) {
          const key = normalizeQuestionKey(q);
          if (key && seenKeys.has(key)) continue;
          if (key) seenKeys.add(key);
        }
        filtered.push({ q, deck });
      }

      if (filtered.length > 0) deckPools.push(filtered);
    }

    const totalPool = deckPools.reduce((sum, p) => sum + p.length, 0);
    if (totalPool === 0) return { questions: [], decksUsed: 0, totalPool: 0 };

    const limit = (!mixState.count || mixState.count <= 0)
      ? totalPool
      : Math.min(mixState.count, totalPool);

    let picked = [];

    if (mixState.mode === 'balanced' && deckPools.length > 1) {
      const shuffledDecks = fyShuffle(deckPools.map((p) => fyShuffle(p)));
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
      deckPools.forEach((p) => {
        for (let k = 0; k < p.length; k++) flat.push(p[k]);
      });
      picked = fyShuffle(flat).slice(0, limit);
    }

    const questions = picked.map((entry, idx) => cloneCard(entry.q, entry.deck, idx + 1));
    return { questions, decksUsed: deckPools.length, totalPool };
  }

  async function applyMixToFlashdeck(autoStart) {
    if (mixState.catalog.length === 0) {
      await refreshDeckCatalog();
    }
    const { questions, decksUsed, totalPool } = await buildSampledQuestions();
    if (questions.length === 0) {
      notify('Select at least one deck with questions first.');
      return false;
    }

    saveConfig();

    const defaultTitle = decksUsed === 1
      ? `Random ${questions.length} - ${questions[0]._mixSourceTitle}`
      : `Mixed Practice (${questions.length} Qs / ${decksUsed} Decks)`;

    const finalTitle = (mixState.customTitle || '').trim() || defaultTitle;

    if (typeof state !== 'undefined') {
      state.activeOfficialDeck = null;
      if ('activeLocalDeck' in state) state.activeLocalDeck = null;
      state.parsedTitle = finalTitle;
      state.questions = questions;
    }

    mixState.activeMix = true;
    mixState.lastMixSignature = `${finalTitle}::${questions.length}`;

    if (typeof applySettingsToUI === 'function') applySettingsToUI();
    if (typeof renderSetupPreview === 'function') renderSetupPreview();
    syncStep2MixControls();

    closeMixerModal();

    const clippedNote = (mixState.count > 0 && totalPool < mixState.count)
      ? ` (all ${totalPool} unique available)`
      : '';
    notify(`Loaded ${questions.length} random questions from ${decksUsed} deck${decksUsed === 1 ? '' : 's'}${clippedNote}`);

    if (autoStart && typeof startPresentation === 'function') {
      startPresentation(0);
    }
    return true;
  }

  /* ------------------------------------------------------------------------
     5. UI STATE & IN-PLACE SELECTION UPDATES (ZERO SCROLL JUMP)
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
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
    let decks = 0;
    let totalCards = 0;
    let offCount = 0;
    let locCount = 0;
    mixState.catalog.forEach((d) => {
      if (mixState.selectedIds.has(d.uid)) {
        decks++;
        totalCards += Math.max(0, Number(d.cardsCount) || 0);
        if (d.type === 'official') offCount++;
        else locCount++;
      }
    });
    return { decks, totalCards, offCount, locCount };
  }

  function syncFilterTabs() {
    const offTotal = mixState.catalog.filter((d) => d.type === 'official').length;
    const locTotal = mixState.catalog.filter((d) => d.type === 'local').length;
    const allTotal = mixState.catalog.length;

    ui.filterBtns.forEach((btn) => {
      const f = btn.dataset.mixFilter;
      btn.classList.toggle('active', f === mixState.sourceFilter);
      if (f === 'all') btn.textContent = `All (${allTotal})`;
      else if (f === 'official') btn.textContent = `Official (${offTotal})`;
      else if (f === 'local') btn.textContent = `My Decks (${locTotal})`;
    });
  }

  function updateSummaryAndControls() {
    const { decks, totalCards, offCount, locCount } = getSelectedStats();
    const target = (!mixState.count || mixState.count <= 0)
      ? totalCards
      : Math.min(mixState.count, totalCards);

    if (ui.statDecks) ui.statDecks.textContent = String(decks);
    if (ui.statPool) ui.statPool.textContent = String(totalCards);
    if (ui.statDraw) ui.statDraw.textContent = String(target);

    const disabled = decks === 0 || totalCards === 0;
    if (ui.btnLoadPreview) ui.btnLoadPreview.disabled = disabled;
    if (ui.btnStartMix) {
      ui.btnStartMix.disabled = disabled;
      ui.btnStartMix.textContent = disabled ? 'START MIX' : `START MIX (${target})`;
    }

    if (ui.footerNote) {
      if (disabled) {
        ui.footerNote.textContent = 'Check one or more decks on the left to build a random set.';
      } else {
        const parts = [];
        if (offCount > 0) parts.push(`${offCount} Official`);
        if (locCount > 0) parts.push(`${locCount} My Deck${locCount === 1 ? '' : 's'}`);
        ui.footerNote.textContent = `Drawing ${target} from ${totalCards} cards (${parts.join(' + ')})`;
      }
    }

    ui.countChips.forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.mixCount) === mixState.count);
    });
    if (ui.customCountInput && document.activeElement !== ui.customCountInput) {
      ui.customCountInput.value = mixState.count > 0 ? String(mixState.count) : '';
    }
    ui.modeBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mixMode === mixState.mode);
    });
    if (ui.chkDedupe) ui.chkDedupe.checked = Boolean(mixState.dedupe);
    if (ui.customTitleInput && document.activeElement !== ui.customTitleInput) {
      ui.customTitleInput.value = mixState.customTitle || '';
    }
  }

  function syncFolderAndRowStatesInPlace() {
    if (!ui.deckListScroll) return;
    ui.deckListScroll.querySelectorAll('.mixer-deck-row').forEach((row) => {
      const uid = row.dataset.deckUid;
      const checked = mixState.selectedIds.has(uid);
      row.classList.toggle('is-selected', checked);
      const chk = row.querySelector('.mixer-deck-chk');
      if (chk && chk.checked !== checked) chk.checked = checked;
    });

    ui.deckListScroll.querySelectorAll('.mixer-folder-block').forEach((block) => {
      const rows = Array.from(block.querySelectorAll('.mixer-deck-row'));
      const total = rows.length;
      let sel = 0;
      rows.forEach((r) => {
        if (mixState.selectedIds.has(r.dataset.deckUid)) sel++;
      });
      const fChk = block.querySelector('.mixer-folder-chk');
      if (fChk) {
        fChk.checked = total > 0 && sel === total;
        fChk.indeterminate = sel > 0 && sel < total;
      }
      const fCount = block.querySelector('.mixer-folder-sel');
      if (fCount) fCount.textContent = `${sel}/${total}`;
    });

    updateSummaryAndControls();
  }

  function renderDeckList() {
    if (!ui.deckListScroll) return;
    syncFilterTabs();
    ui.deckListScroll.innerHTML = '';

    const visible = getVisibleCatalog();
    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mixer-empty-state';
      if (mixState.search.trim()) {
        empty.textContent = 'No decks match your search.';
      } else if (mixState.sourceFilter === 'local') {
        empty.textContent = 'No saved My Decks yet. Save a deck in Step 1 or paste questions in Add / Paste to include it here.';
      } else {
        empty.textContent = 'No decks available to mix.';
      }
      ui.deckListScroll.appendChild(empty);
      updateSummaryAndControls();
      return;
    }

    const groups = [];
    const groupMap = new Map();
    visible.forEach((deck) => {
      const key = `${deck.type}::${deck.folder}`;
      if (!groupMap.has(key)) {
        const entry = { key, type: deck.type, folder: deck.folder, decks: [] };
        groupMap.set(key, entry);
        groups.push(entry);
      }
      groupMap.get(key).decks.push(deck);
    });

    groups.forEach((group) => {
      const block = document.createElement('div');
      block.className = 'mixer-folder-block';

      const selectedInGroup = group.decks.filter((d) => mixState.selectedIds.has(d.uid)).length;
      const groupCards = group.decks.reduce((s, d) => s + (d.cardsCount || 0), 0);
      const sourceTag = group.type === 'official' ? 'Official' : 'My Deck';

      const head = document.createElement('label');
      head.className = 'mixer-folder-head';
      head.innerHTML = `
        <span class="mixer-folder-left">
          <input type="checkbox" class="nb-checkbox nb-checkbox-sm mixer-folder-chk" />
          <span class="mixer-folder-name">${escapeHtml(group.folder)}</span>
          <span class="mixer-source-tag is-${group.type}">${sourceTag}</span>
        </span>
        <span class="mixer-folder-meta"><span class="mixer-folder-sel">${selectedInGroup}/${group.decks.length}</span> &middot; ${groupCards} Qs</span>
      `;
      const fChk = head.querySelector('.mixer-folder-chk');
      fChk.checked = selectedInGroup === group.decks.length && group.decks.length > 0;
      fChk.indeterminate = selectedInGroup > 0 && selectedInGroup < group.decks.length;
      fChk.addEventListener('change', () => {
        if (fChk.checked) {
          group.decks.forEach((d) => mixState.selectedIds.add(d.uid));
        } else {
          group.decks.forEach((d) => mixState.selectedIds.delete(d.uid));
        }
        saveConfig();
        syncFolderAndRowStatesInPlace();
      });
      block.appendChild(head);

      const list = document.createElement('div');
      list.className = 'mixer-deck-rows';

      group.decks.forEach((deck) => {
        const checked = mixState.selectedIds.has(deck.uid);
        const row = document.createElement('label');
        row.className = `mixer-deck-row${checked ? ' is-selected' : ''}`;
        row.dataset.deckUid = deck.uid;
        row.innerHTML = `
          <span class="mixer-deck-left">
            <input type="checkbox" class="nb-checkbox nb-checkbox-sm mixer-deck-chk" ${checked ? 'checked' : ''} />
            <span class="mixer-deck-title">${escapeHtml(deck.title)}</span>
          </span>
          <span class="mixer-deck-badge">${deck.cardsCount} Qs</span>
        `;
        const chk = row.querySelector('.mixer-deck-chk');
        chk.addEventListener('change', () => {
          if (chk.checked) mixState.selectedIds.add(deck.uid);
          else mixState.selectedIds.delete(deck.uid);
          saveConfig();
          syncFolderAndRowStatesInPlace();
        });
        list.appendChild(row);
      });

      block.appendChild(list);
      ui.deckListScroll.appendChild(block);
    });

    updateSummaryAndControls();
  }

  async function openMixerModal() {
    if (!ui.modal) return;
    await refreshDeckCatalog();
    renderDeckList();
    ui.modal.classList.remove('hidden');
  }

  function closeMixerModal() {
    if (ui.modal) ui.modal.classList.add('hidden');
  }

  /* ------------------------------------------------------------------------
     6. STEP 2 ACTIVE MIX BAR (RE-ROLL & EDIT MIX)
     ------------------------------------------------------------------------ */
  function syncStep2MixControls() {
    if (!ui.step2Actions) return;
    if (mixState.activeMix && typeof state !== 'undefined') {
      const curSig = `${state.parsedTitle || ''}::${Array.isArray(state.questions) ? state.questions.length : 0}`;
      if (curSig !== mixState.lastMixSignature) {
        mixState.activeMix = false;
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
      <button id="btnMixEdit" type="button" class="nb-btn nb-btn-xs nb-btn-subtle" title="Change decks or question count">Edit Mix</button>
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
     7. CLEAN TWO-COLUMN STUDIO MODAL + SCOPED STYLES (ZERO EMOJIS)
     ------------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('flashdeckMixerStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckMixerStyles';
    style.textContent = `
      .settings-section-card {
        flex-shrink: 0;
      }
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
        grid-template-columns: minmax(0, 1.45fr) minmax(260px, 1fr);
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
      .mixer-search-row {
        display: flex;
        align-items: center;
        gap: 0.45rem;
      }
      .mixer-search-input {
        flex: 1 1 auto;
        min-width: 0;
        padding: 0.42rem 0.62rem;
        font-size: 0.84rem;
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
        gap: 0.25rem;
        padding: 0.18rem;
        background: var(--bg-recessed, var(--bg-subtle));
        border: 1px solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 6px);
      }
      .mixer-filter-btn {
        border: none;
        background: transparent;
        color: var(--ink-muted);
        font-family: var(--font-ui);
        font-size: 0.72rem;
        font-weight: 700;
        padding: 0.26rem 0.56rem;
        border-radius: 4px;
        cursor: pointer;
        transition: background-color 0.12s ease, color 0.12s ease;
      }
      .mixer-filter-btn:hover {
        color: var(--ink-black);
      }
      .mixer-filter-btn.active {
        background: var(--bg-surface);
        color: var(--ink-black);
        box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
      }
      .mixer-bulk-actions {
        display: inline-flex;
        align-items: center;
        gap: 0.3rem;
      }
      .mixer-deck-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 0.72rem 0.9rem 0.95rem;
        display: flex;
        flex-direction: column;
        gap: 0.78rem;
      }
      .mixer-folder-block {
        flex-shrink: 0;
        display: flex;
        flex-direction: column;
        gap: 0.34rem;
      }
      .mixer-folder-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding: 0.24rem 0.2rem;
        cursor: pointer;
        user-select: none;
      }
      .mixer-folder-left {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        min-width: 0;
      }
      .mixer-folder-name {
        font-size: 0.74rem;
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
        font-size: 0.62rem;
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
        font-size: 0.69rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .mixer-deck-rows {
        display: flex;
        flex-direction: column;
        gap: 0.32rem;
      }
      .mixer-deck-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.6rem;
        padding: 0.5rem 0.68rem;
        background: var(--bg-subtle);
        border: var(--line-width-sm, 1px) solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 6px);
        cursor: pointer;
        user-select: none;
        transition: border-color 0.12s ease, background-color 0.12s ease;
      }
      .mixer-deck-row:hover {
        border-color: var(--border-color);
      }
      .mixer-deck-row.is-selected {
        background: var(--bg-surface);
        border-color: var(--accent-orange);
        box-shadow: inset 0 0 0 1px var(--accent-orange);
      }
      .mixer-deck-left {
        display: inline-flex;
        align-items: center;
        gap: 0.55rem;
        min-width: 0;
      }
      .mixer-deck-title {
        font-size: 0.82rem;
        font-weight: 600;
        color: var(--ink-black);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mixer-deck-row.is-selected .mixer-deck-title {
        font-weight: 700;
      }
      .mixer-deck-badge {
        font-family: var(--font-mono, monospace);
        font-size: 0.7rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .mixer-empty-state {
        padding: 1.4rem 0.8rem;
        text-align: center;
        font-size: 0.82rem;
        color: var(--ink-muted);
        line-height: 1.5;
        border: 1px dashed var(--border-color);
        border-radius: var(--ui-radius, 6px);
      }
      .mixer-right-col {
        display: flex;
        flex-direction: column;
        gap: 0.85rem;
        min-height: 0;
        min-width: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
        padding: 0.85rem 0.95rem 1rem;
        background: var(--bg-recessed, var(--bg-subtle));
      }
      .mixer-stats-strip {
        flex-shrink: 0;
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.45rem;
      }
      .mixer-stat-box {
        background: var(--bg-surface);
        border: var(--line-width-sm, 1px) solid var(--border-color);
        border-radius: var(--ui-radius-sm, 6px);
        padding: 0.52rem 0.45rem;
        text-align: center;
        display: flex;
        flex-direction: column;
        gap: 0.1rem;
      }
      .mixer-stat-box.is-accent {
        border-color: var(--accent-orange);
      }
      .mixer-stat-val {
        font-family: var(--font-mono, monospace);
        font-size: 1.05rem;
        font-weight: 800;
        color: var(--ink-black);
        line-height: 1.15;
      }
      .mixer-stat-box.is-accent .mixer-stat-val {
        color: var(--accent-orange);
      }
      .mixer-stat-lbl {
        font-size: 0.65rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--ink-muted);
      }
      .mixer-config-card {
        flex-shrink: 0;
        background: var(--bg-surface);
        border: var(--line-width-sm, 1px) solid var(--border-color);
        border-radius: var(--ui-radius, 6px);
        padding: 0.82rem 0.88rem;
        display: flex;
        flex-direction: column;
        gap: 0.82rem;
      }
      .mixer-count-grid {
        display: grid;
        grid-template-columns: repeat(3, 1fr);
        gap: 0.36rem;
      }
      .mixer-count-grid .timer-chip {
        width: 100%;
        text-align: center;
        padding: 0.36rem 0.25rem;
      }
      .mixer-custom-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        margin-top: 0.32rem;
      }
      .mixer-custom-row .nb-input {
        width: 96px;
        padding: 0.32rem 0.5rem;
        text-align: right;
      }
      .mixer-modal-footer {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.75rem;
        padding: 0.7rem 1rem;
        background: var(--bg-surface);
        border-top: var(--line-width-sm, 1px) solid var(--border-color);
      }
      .mixer-footer-note {
        font-family: var(--font-mono, monospace);
        font-size: 0.72rem;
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
        .mixer-modal-card {
          width: 96vw;
          height: 90dvh;
        }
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
        .mixer-footer-note {
          white-space: normal;
          text-align: center;
        }
        .mixer-footer-btns {
          width: 100%;
        }
        .mixer-footer-btns .nb-btn {
          flex: 1 1 0;
        }
      }
    `;
    document.head.appendChild(style);
  }

  function injectOpenButton() {
    if (document.getElementById('btnOpenDeckMixer')) return;
    const leftPanel = document.getElementById('setupLeftPanel');
    if (!leftPanel) return;

    const btn = document.createElement('button');
    btn.id = 'btnOpenDeckMixer';
    btn.type = 'button';
    btn.className = 'nb-btn nb-btn-xs nb-btn-mint mixer-open-btn';
    btn.textContent = 'Mix Decks';
    btn.title = 'Combine Official and My Decks into a random exam';
    btn.addEventListener('click', openMixerModal);

    const panelHead = leftPanel.querySelector('.panel-header, .panel-head, .card-header, .step-header');
    if (panelHead) {
      panelHead.appendChild(btn);
    } else {
      const tabBar = leftPanel.querySelector('.source-mode-tabs');
      if (tabBar && tabBar.parentNode) {
        tabBar.parentNode.insertBefore(btn, tabBar);
      } else {
        leftPanel.prepend(btn);
      }
    }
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
              <div class="mixer-search-row">
                <input id="mixSearchInput" type="search" class="nb-input mixer-search-input" placeholder="Search Official or My Decks..." />
              </div>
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
                <span class="mixer-stat-lbl">Total Pool</span>
              </div>
              <div class="mixer-stat-box is-accent">
                <span id="mixStatDraw" class="mixer-stat-val">0</span>
                <span class="mixer-stat-lbl">To Answer</span>
              </div>
            </div>

            <div class="mixer-config-card">
              <div class="setting-group">
                <span class="field-label">Random Question Count</span>
                <div class="mixer-count-grid" id="mixCountPresets">${chipsHtml}</div>
                <div class="mixer-custom-row">
                  <label for="mixCustomCount" class="settings-mini-label">Custom count</label>
                  <input id="mixCustomCount" type="number" min="1" max="5000" placeholder="50" class="nb-input nb-input-sm" />
                </div>
              </div>

              <div class="setting-group">
                <span class="field-label">Selection Method</span>
                <div class="segmented-group">
                  <button type="button" class="seg-btn" data-mix-mode="random">Random Pool</button>
                  <button type="button" class="seg-btn" data-mix-mode="balanced">Equal Split</button>
                </div>
              </div>

              <label class="toggle-row settings-switch-row" for="chkMixDedupe">
                <span class="settings-row-copy">
                  <span class="settings-row-label">Skip Duplicates</span>
                  <span class="settings-row-desc">Avoid repeated questions across decks</span>
                </span>
                <input id="chkMixDedupe" type="checkbox" class="nb-checkbox toggle-switch" checked />
              </label>

              <div class="setting-group">
                <label for="mixCustomTitle" class="field-label">Banner Title (Optional)</label>
                <input id="mixCustomTitle" type="text" class="nb-input nb-input-sm" placeholder="e.g., Mixed Mock Exam (50 Qs)" />
              </div>
            </div>
          </div>
        </div>

        <div class="mixer-modal-footer">
          <span id="mixFooterNote" class="mixer-footer-note">Check one or more decks on the left to build a random set.</span>
          <div class="mixer-footer-btns">
            <button id="btnMixLoadPreview" type="button" class="nb-btn nb-btn-sm">Load to Preview</button>
            <button id="btnMixStartNow" type="button" class="nb-btn nb-btn-sm nb-btn-orange">START MIX</button>
          </div>
        </div>
      </div>
    `;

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
    ui.countChips = Array.from(backdrop.querySelectorAll('[data-mix-count]'));
    ui.customCountInput = backdrop.querySelector('#mixCustomCount');
    ui.modeBtns = Array.from(backdrop.querySelectorAll('[data-mix-mode]'));
    ui.chkDedupe = backdrop.querySelector('#chkMixDedupe');
    ui.customTitleInput = backdrop.querySelector('#mixCustomTitle');
    ui.footerNote = backdrop.querySelector('#mixFooterNote');
    ui.btnLoadPreview = backdrop.querySelector('#btnMixLoadPreview');
    ui.btnStartMix = backdrop.querySelector('#btnMixStartNow');

    ui.btnClose.addEventListener('click', closeMixerModal);
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeMixerModal();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && ui.modal && !ui.modal.classList.contains('hidden')) {
        e.stopPropagation();
        closeMixerModal();
      }
    }, true);

    ui.searchInput.addEventListener('input', () => {
      mixState.search = ui.searchInput.value || '';
      renderDeckList();
    });

    ui.filterBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mixState.sourceFilter = btn.dataset.mixFilter || 'all';
        renderDeckList();
      });
    });

    ui.btnSelectVisible.addEventListener('click', () => {
      getVisibleCatalog().forEach((d) => mixState.selectedIds.add(d.uid));
      saveConfig();
      syncFolderAndRowStatesInPlace();
    });

    ui.btnClearAll.addEventListener('click', () => {
      mixState.selectedIds.clear();
      saveConfig();
      syncFolderAndRowStatesInPlace();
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

    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mixState.mode = btn.dataset.mixMode === 'balanced' ? 'balanced' : 'random';
        saveConfig();
        updateSummaryAndControls();
      });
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

  /* ------------------------------------------------------------------------
     8. BOOT
     ------------------------------------------------------------------------ */
  function boot() {
    loadSavedConfig();
    ensureReportButtonInDock();
    injectStyles();
    injectOpenButton();
    injectMixerModal();
    injectStep2MixActions();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();