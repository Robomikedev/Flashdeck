'use strict';

/* ==========================================================================
   FLASHDECK DECK MIXER & RANDOM EXAM BUILDER (js/mixer.js)
   Combines Official Decks (sets/manifest.js) + Unofficial "My Decks"
   (IndexedDB / localStorage / active draft) with random or balanced sampling.
   ========================================================================== */
(function initFlashdeckMixer() {
  if (window.__FLASHDECK_MIXER_LOADED__) return;
  window.__FLASHDECK_MIXER_LOADED__ = true;

  const STORAGE_KEY = 'flashdeck_mixer_config_v1';
  const COUNT_PRESETS = [10, 25, 50, 75, 100, 0]; // 0 = All

  const mixState = {
    catalog: [],            // [{ uid, type, title, folder, cardsCount, rawText, questions, rawRecord }]
    selectedIds: new Set(),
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
    btnSelectAll: null,
    btnClearAll: null,
    summaryPill: null,
    officialList: null,
    officialCount: null,
    localList: null,
    localCount: null,
    countChips: [],
    customCountInput: null,
    modeBtns: [],
    chkDedupe: null,
    customTitleInput: null,
    btnLoadPreview: null,
    btnStartMix: null,
    step2Actions: null,
    btnRerollStep2: null,
    btnEditMixStep2: null
  };

  /* ------------------------------------------------------------------------
     1. REPORT BUTTON SYMMETRY GUARD (KEEP INSIDE CONTROL DOCK)
     ------------------------------------------------------------------------ */
  function ensureReportButtonInDock() {
    const btn = document.getElementById('btnReportQuestion');
    const dock = document.querySelector('.control-dock');
    if (!btn || !dock) return;
    btn.classList.add('nb-btn', 'nb-btn-sm', 'dock-report-btn');
    if (!dock.contains(btn)) {
      const voiceBtn = document.getElementById('btnVoiceSpeak');
      if (voiceBtn && voiceBtn.parentNode === dock) {
        dock.insertBefore(btn, voiceBtn);
      } else {
        dock.appendChild(btn);
      }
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
      'parseContent'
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
      req.onupgradeneeded = () => {
        createdFresh = true;
      };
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
      } catch (_) { /* ignore unsupported browsers */ }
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
          else if (parsed && typeof parsed === 'object') {
            Object.values(parsed).forEach(addRecord);
          }
        } catch (_) { /* ignore invalid json */ }
      }
    } catch (_) { /* ignore */ }

    return records;
  }

  function countEstimate(rec, rawText) {
    if (Array.isArray(rec.questions) && rec.questions.length > 0) return rec.questions.length;
    if (Array.isArray(rec.cards) && rec.cards.length > 0) return rec.cards.length;
    if (typeof rec.cards === 'number' && rec.cards > 0) return rec.cards;
    if (typeof rec.cardCount === 'number' && rec.cardCount > 0) return rec.cardCount;
    if (typeof rec.count === 'number' && rec.count > 0) return rec.count;
    return parseDeckText(rawText).length;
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
            : 'Current Add / Paste Draft';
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
    copy.number = seqIndex;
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

      const qs = Array.isArray(deck.questions) && deck.questions.length > 0
        ? deck.questions
        : parseDeckText(deck.rawText);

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
      ? `Random ${questions.length} \u2014 ${questions[0]._mixSourceTitle}`
      : `Mixed Practice (${questions.length} Qs \u00B7 ${decksUsed} Decks)`;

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
    notify(`Ready: ${questions.length} random questions from ${decksUsed} deck${decksUsed === 1 ? '' : 's'}${clippedNote}`);

    if (autoStart && typeof startPresentation === 'function') {
      startPresentation(0);
    }
    return true;
  }

  /* ------------------------------------------------------------------------
     5. UI RENDERING & INTERACTION
     ------------------------------------------------------------------------ */
  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getSelectedStats() {
    let decks = 0;
    let totalCards = 0;
    mixState.catalog.forEach((d) => {
      if (mixState.selectedIds.has(d.uid)) {
        decks++;
        totalCards += Math.max(0, Number(d.cardsCount) || 0);
      }
    });
    return { decks, totalCards };
  }

  function updateSummaryAndCTAs() {
    const { decks, totalCards } = getSelectedStats();
    const target = (!mixState.count || mixState.count <= 0)
      ? totalCards
      : Math.min(mixState.count, totalCards);

    if (ui.summaryPill) {
      ui.summaryPill.textContent = decks > 0
        ? `${decks} deck${decks === 1 ? '' : 's'} \u00B7 ${totalCards} cards`
        : 'No decks selected';
      ui.summaryPill.classList.toggle('is-ready', decks > 0 && totalCards > 0);
    }

    const disabled = decks === 0 || totalCards === 0;
    if (ui.btnLoadPreview) ui.btnLoadPreview.disabled = disabled;
    if (ui.btnStartMix) {
      ui.btnStartMix.disabled = disabled;
      ui.btnStartMix.textContent = disabled
        ? 'START MIX \u2192'
        : `START MIX (${target}) \u2192`;
    }

    ui.countChips.forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.mixCount) === mixState.count);
    });
    if (ui.customCountInput) {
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

  function renderDeckGroup(container, items, emptyMessage) {
    if (!container) return;
    container.innerHTML = '';

    const q = (mixState.search || '').trim().toLowerCase();
    const filtered = q
      ? items.filter((d) => d.title.toLowerCase().includes(q) || d.folder.toLowerCase().includes(q))
      : items;

    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'mixer-empty-msg';
      empty.textContent = q ? 'No matching decks.' : emptyMessage;
      container.appendChild(empty);
      return;
    }

    const folderMap = new Map();
    filtered.forEach((d) => {
      const fKey = d.folder || 'General';
      if (!folderMap.has(fKey)) folderMap.set(fKey, []);
      folderMap.get(fKey).push(d);
    });

    folderMap.forEach((decks, folderName) => {
      const groupWrap = document.createElement('div');
      groupWrap.className = 'mixer-folder-block';

      const selectedInFolder = decks.filter((d) => mixState.selectedIds.has(d.uid)).length;
      const allChecked = selectedInFolder === decks.length && decks.length > 0;
      const someChecked = selectedInFolder > 0 && selectedInFolder < decks.length;
      const folderCards = decks.reduce((s, d) => s + (d.cardsCount || 0), 0);

      const folderHead = document.createElement('label');
      folderHead.className = 'mixer-folder-head';
      folderHead.innerHTML = `
        <span class="mixer-folder-left">
          <input type="checkbox" class="nb-checkbox nb-checkbox-sm mixer-folder-chk" ${allChecked ? 'checked' : ''} />
          <span class="mixer-folder-name">${escapeHtml(folderName)}</span>
        </span>
        <span class="mixer-folder-meta">${selectedInFolder}/${decks.length} &middot; ${folderCards} Qs</span>
      `;
      const folderChk = folderHead.querySelector('.mixer-folder-chk');
      if (someChecked) folderChk.indeterminate = true;
      folderChk.addEventListener('change', () => {
        if (folderChk.checked) {
          decks.forEach((d) => mixState.selectedIds.add(d.uid));
        } else {
          decks.forEach((d) => mixState.selectedIds.delete(d.uid));
        }
        saveConfig();
        renderDeckLists();
      });
      groupWrap.appendChild(folderHead);

      const rowsWrap = document.createElement('div');
      rowsWrap.className = 'mixer-deck-rows';

      decks.forEach((deck) => {
        const checked = mixState.selectedIds.has(deck.uid);
        const row = document.createElement('label');
        row.className = `mixer-deck-row${checked ? ' is-selected' : ''}`;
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
          renderDeckLists();
        });
        rowsWrap.appendChild(row);
      });

      groupWrap.appendChild(rowsWrap);
      container.appendChild(groupWrap);
    });
  }

  function renderDeckLists() {
    const official = mixState.catalog.filter((d) => d.type === 'official');
    const local = mixState.catalog.filter((d) => d.type === 'local');

    if (ui.officialCount) ui.officialCount.textContent = `${official.length} deck${official.length === 1 ? '' : 's'}`;
    if (ui.localCount) ui.localCount.textContent = `${local.length} deck${local.length === 1 ? '' : 's'}`;

    renderDeckGroup(ui.officialList, official, 'No official decks found.');
    renderDeckGroup(ui.localList, local, 'No saved My Decks yet. Save a custom deck in Step 1 or paste one in Add / Paste to mix it here.');
    updateSummaryAndCTAs();
  }

  async function openMixerModal() {
    if (!ui.modal) return;
    await refreshDeckCatalog();
    renderDeckLists();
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
      <button id="btnMixReroll" type="button" class="nb-btn nb-btn-xs nb-btn-mint" title="Draw a fresh random set from your chosen decks">&#8635; Re-roll</button>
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
     7. INJECT MIX DECKS BUTTON + STUDIO MODAL + SCOPED STYLES
     ------------------------------------------------------------------------ */
  function injectStyles() {
    if (document.getElementById('flashdeckMixerStyles')) return;
    const style = document.createElement('style');
    style.id = 'flashdeckMixerStyles';
    style.textContent = `
      .mixer-open-btn {
        display: inline-flex;
        align-items: center;
        gap: 0.34rem;
        white-space: nowrap;
        flex-shrink: 0;
        margin-left: auto;
      }
      .mixer-modal-card {
        width: min(95vw, 760px);
        max-height: min(92dvh, 860px);
      }
      .mixer-top-toolbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.55rem;
        flex-wrap: wrap;
        padding: 0.65rem 1.2rem;
        background: var(--bg-panel-head, var(--bg-subtle));
        border-bottom: var(--line-width-sm, 1px) solid var(--border-soft);
        flex-shrink: 0;
      }
      .mixer-search-wrap {
        flex: 1 1 200px;
        min-width: 0;
      }
      .mixer-search-input {
        width: 100%;
        padding: 0.4rem 0.6rem;
        font-size: 0.84rem;
      }
      .mixer-toolbar-right {
        display: inline-flex;
        align-items: center;
        gap: 0.4rem;
        flex-wrap: wrap;
      }
      .mixer-summary-pill {
        font-family: var(--font-mono, monospace);
        font-size: 0.72rem;
        font-weight: 800;
        padding: 0.24rem 0.56rem;
        border-radius: 999px;
        background: var(--bg-surface);
        color: var(--ink-muted);
        border: 1px solid var(--border-color);
      }
      .mixer-summary-pill.is-ready {
        background: var(--accent-mint);
        color: var(--btn-mint-text);
        border-color: var(--border-color);
      }
      .mixer-modal-body {
        padding: 0.95rem 1.2rem 1.15rem;
        background: var(--bg-recessed, var(--bg-subtle));
        display: flex;
        flex-direction: column;
        gap: 0.85rem;
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overscroll-behavior: contain;
      }
      .mixer-group-count {
        font-family: var(--font-mono, monospace);
        font-size: 0.7rem;
        font-weight: 700;
        color: var(--ink-muted);
      }
      .mixer-folder-block {
        display: flex;
        flex-direction: column;
        gap: 0.35rem;
      }
      .mixer-folder-block + .mixer-folder-block {
        margin-top: 0.45rem;
        padding-top: 0.55rem;
        border-top: 1px dashed var(--border-soft);
      }
      .mixer-folder-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        cursor: pointer;
        user-select: none;
        padding: 0.2rem 0.25rem;
      }
      .mixer-folder-left {
        display: inline-flex;
        align-items: center;
        gap: 0.45rem;
        min-width: 0;
      }
      .mixer-folder-name {
        font-size: 0.76rem;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        color: var(--ink-muted);
      }
      .mixer-folder-meta {
        font-family: var(--font-mono, monospace);
        font-size: 0.69rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
      }
      .mixer-deck-rows {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.42rem;
      }
      .mixer-deck-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
        padding: 0.46rem 0.6rem;
        background: var(--bg-subtle);
        border: var(--line-width-sm, 1px) solid var(--border-soft);
        border-radius: var(--ui-radius-sm, 5px);
        cursor: pointer;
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
        gap: 0.46rem;
        min-width: 0;
      }
      .mixer-deck-title {
        font-size: 0.8rem;
        font-weight: 700;
        color: var(--ink-black);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mixer-deck-badge {
        font-family: var(--font-mono, monospace);
        font-size: 0.68rem;
        font-weight: 700;
        color: var(--ink-muted);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .mixer-empty-msg {
        font-size: 0.8rem;
        color: var(--ink-muted);
        padding: 0.35rem 0.1rem;
        line-height: 1.4;
      }
      .mixer-count-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 0.65rem;
        flex-wrap: wrap;
      }
      .mixer-modal-footer {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 0.55rem;
        padding: 0.72rem 1.2rem;
        background: var(--bg-surface);
        border-top: var(--line-width-sm, 1px) solid var(--border-color);
      }
      .mixer-step2-actions {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        flex-shrink: 0;
        margin-left: 0.5rem;
      }
      @media screen and (max-width: 680px) {
        .mixer-top-toolbar,
        .mixer-modal-body,
        .mixer-modal-footer {
          padding-left: 0.85rem;
          padding-right: 0.85rem;
        }
        .mixer-deck-rows {
          grid-template-columns: 1fr;
        }
        .mixer-modal-footer {
          justify-content: stretch;
        }
        .mixer-modal-footer .nb-btn {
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
    btn.innerHTML = '&#9889; Mix Decks';
    btn.title = 'Combine Official & My Decks and draw random questions';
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
      <div class="modal-card settings-modal-card mixer-modal-card">
        <div class="modal-header">
          <h3 id="mixerModalTitle" class="modal-title">&#9889; Deck Mixer &amp; Random Exam</h3>
          <button id="btnCloseMixer" class="nb-btn nb-btn-sm" type="button">&times; CLOSE</button>
        </div>

        <div class="mixer-top-toolbar">
          <div class="mixer-search-wrap">
            <input id="mixSearchInput" type="search" class="nb-input mixer-search-input" placeholder="Search Official or My Decks..." />
          </div>
          <div class="mixer-toolbar-right">
            <span id="mixSummaryPill" class="mixer-summary-pill">No decks selected</span>
            <button id="btnMixSelectAll" type="button" class="nb-btn nb-btn-xs nb-btn-subtle">Select All</button>
            <button id="btnMixClearAll" type="button" class="nb-btn nb-btn-xs nb-btn-subtle">Clear</button>
          </div>
        </div>

        <div class="modal-body mixer-modal-body">
          <section class="settings-section-card">
            <div class="settings-section-head">
              <div class="settings-section-meta">
                <h4 class="settings-section-title">Official Decks</h4>
                <p class="settings-section-sub">Check individual decks or an entire folder.</p>
              </div>
              <span id="mixOfficialCount" class="mixer-group-count">0 decks</span>
            </div>
            <div id="mixOfficialList" class="settings-section-body"></div>
          </section>

          <section class="settings-section-card">
            <div class="settings-section-head">
              <div class="settings-section-meta">
                <h4 class="settings-section-title">My Decks (Unofficial)</h4>
                <p class="settings-section-sub">Combine your saved local decks and active drafts with Official decks.</p>
              </div>
              <span id="mixLocalCount" class="mixer-group-count">0 decks</span>
            </div>
            <div id="mixLocalList" class="settings-section-body"></div>
          </section>

          <section class="settings-section-card">
            <div class="settings-section-head">
              <div class="settings-section-meta">
                <h4 class="settings-section-title">Session Rules</h4>
                <p class="settings-section-sub">Pick how many random questions to draw and how to balance them.</p>
              </div>
            </div>
            <div class="settings-section-body">
              <div class="setting-group">
                <span class="field-label">Number of Random Questions</span>
                <div class="mixer-count-row">
                  <div class="timer-presets" id="mixCountPresets">${chipsHtml}</div>
                  <div class="settings-custom-timer">
                    <label for="mixCustomCount" class="settings-mini-label">Custom</label>
                    <input id="mixCustomCount" type="number" min="1" max="5000" placeholder="50" class="nb-input nb-input-sm" />
                  </div>
                </div>
              </div>

              <div class="setting-group">
                <span class="field-label">Sampling Strategy</span>
                <div class="segmented-group">
                  <button type="button" class="seg-btn" data-mix-mode="random">Pure Random Pool</button>
                  <button type="button" class="seg-btn" data-mix-mode="balanced">Balanced per Deck</button>
                </div>
              </div>

              <label class="toggle-row settings-switch-row" for="chkMixDedupe">
                <span class="settings-row-copy">
                  <span class="settings-row-label">Skip Duplicate Questions</span>
                  <span class="settings-row-desc">Prevent identical prompts from repeating across combined decks</span>
                </span>
                <input id="chkMixDedupe" type="checkbox" class="nb-checkbox toggle-switch" checked />
              </label>

              <div class="setting-group">
                <label for="mixCustomTitle" class="field-label">Session Banner Title (Optional)</label>
                <input id="mixCustomTitle" type="text" class="nb-input" placeholder="e.g., Mixed Board Mock Exam (50 Qs)" />
              </div>
            </div>
          </section>
        </div>

        <div class="mixer-modal-footer">
          <button id="btnMixLoadPreview" type="button" class="nb-btn nb-btn-sm">Load to Preview</button>
          <button id="btnMixStartNow" type="button" class="nb-btn nb-btn-sm nb-btn-orange">START MIX (50) &rarr;</button>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    ui.modal = backdrop;
    ui.btnClose = backdrop.querySelector('#btnCloseMixer');
    ui.searchInput = backdrop.querySelector('#mixSearchInput');
    ui.btnSelectAll = backdrop.querySelector('#btnMixSelectAll');
    ui.btnClearAll = backdrop.querySelector('#btnMixClearAll');
    ui.summaryPill = backdrop.querySelector('#mixSummaryPill');
    ui.officialList = backdrop.querySelector('#mixOfficialList');
    ui.officialCount = backdrop.querySelector('#mixOfficialCount');
    ui.localList = backdrop.querySelector('#mixLocalList');
    ui.localCount = backdrop.querySelector('#mixLocalCount');
    ui.countChips = Array.from(backdrop.querySelectorAll('[data-mix-count]'));
    ui.customCountInput = backdrop.querySelector('#mixCustomCount');
    ui.modeBtns = Array.from(backdrop.querySelectorAll('[data-mix-mode]'));
    ui.chkDedupe = backdrop.querySelector('#chkMixDedupe');
    ui.customTitleInput = backdrop.querySelector('#mixCustomTitle');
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
      renderDeckLists();
    });

    ui.btnSelectAll.addEventListener('click', () => {
      const q = (mixState.search || '').trim().toLowerCase();
      mixState.catalog.forEach((d) => {
        if (!q || d.title.toLowerCase().includes(q) || d.folder.toLowerCase().includes(q)) {
          mixState.selectedIds.add(d.uid);
        }
      });
      saveConfig();
      renderDeckLists();
    });

    ui.btnClearAll.addEventListener('click', () => {
      mixState.selectedIds.clear();
      saveConfig();
      renderDeckLists();
    });

    ui.countChips.forEach((chip) => {
      chip.addEventListener('click', () => {
        mixState.count = Number(chip.dataset.mixCount) || 0;
        saveConfig();
        updateSummaryAndCTAs();
      });
    });

    ui.customCountInput.addEventListener('input', () => {
      const raw = parseInt(ui.customCountInput.value, 10);
      mixState.count = Number.isFinite(raw) && raw > 0 ? Math.min(5000, raw) : 0;
      saveConfig();
      ui.countChips.forEach((chip) => {
        chip.classList.toggle('active', Number(chip.dataset.mixCount) === mixState.count);
      });
      const { decks, totalCards } = getSelectedStats();
      const target = (!mixState.count || mixState.count <= 0) ? totalCards : Math.min(mixState.count, totalCards);
      if (ui.btnStartMix) {
        ui.btnStartMix.textContent = (decks === 0 || totalCards === 0) ? 'START MIX \u2192' : `START MIX (${target}) \u2192`;
      }
    });

    ui.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        mixState.mode = btn.dataset.mixMode === 'balanced' ? 'balanced' : 'random';
        saveConfig();
        updateSummaryAndCTAs();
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