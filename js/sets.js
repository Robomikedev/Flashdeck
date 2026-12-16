'use strict';

/* -------------------------------------------------------------------
   OFFICIAL & LOCAL DEVICE-ONLY DECKS LIBRARY
   (FOLDER TREES, PROGRESS TRACKING, ZERO-FETCH & INDEXEDDB MEDIA)
   ------------------------------------------------------------------- */
(function initDecksLibrary() {
  const PROGRESS_KEY = 'flashdeck_deck_progress_v1';
  const ACTIVE_DECK_KEY = 'flashdeck_active_official_v1';
  const LOCAL_FALLBACK_KEY = 'flashdeck_local_decks_fallback_v1';
  const IDB_NAME = 'flashdeck_local_decks_db_v1';
  const IDB_STORE = 'decks';
  const IDB_VERSION = 1;

  let currentOfficialFolder = '';
  let currentLocalFolder = '';
  let officialSearchQuery = '';
  let localSearchQuery = '';
  let loadingDeckId = null;
  let localDecksCache = [];
  let usingFallbackStorage = false;
  let idbPromise = null;
  let progressMap = loadProgressMap();

  /* --- Storage Helpers (Progress + Active Pointer) --- */
  function loadProgressMap() {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  let _progressSaveTimer = null;
  let _progressDirty = false;

  function flushProgressMapNow() {
    if (_progressSaveTimer) {
      clearTimeout(_progressSaveTimer);
      _progressSaveTimer = null;
    }
    if (!_progressDirty) return;
    _progressDirty = false;
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progressMap));
    } catch (e) { /* ignore quota errors */ }
  }

  function saveProgressMap(immediate = false) {
    _progressDirty = true;
    if (immediate) {
      flushProgressMapNow();
      return;
    }
    if (_progressSaveTimer) clearTimeout(_progressSaveTimer);
    _progressSaveTimer = setTimeout(flushProgressMapNow, 350);
  }

  window.addEventListener('pagehide', flushProgressMapNow);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushProgressMapNow();
  });

  function getSavedActiveKey() {
    try {
      return localStorage.getItem(ACTIVE_DECK_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function saveActiveKey(key) {
    try {
      if (key) localStorage.setItem(ACTIVE_DECK_KEY, key);
      else localStorage.removeItem(ACTIVE_DECK_KEY);
    } catch (e) { /* ignore */ }
  }

  function getActiveProgressKey() {
    if (state.activeOfficialDeck && state.activeOfficialDeck.path) {
      return state.activeOfficialDeck.path;
    }
    if (state.activeLocalDeck && state.activeLocalDeck.id) {
      return `local:${state.activeLocalDeck.id}`;
    }
    return '';
  }

  function setActiveOfficialDeck(item) {
    state.activeOfficialDeck = item ? { id: item.id, path: item.path, title: item.title } : null;
    if (item) state.activeLocalDeck = null;
    saveActiveKey(item && item.path ? item.path : (state.activeLocalDeck ? `local:${state.activeLocalDeck.id}` : ''));
  }

  function setActiveLocalDeck(deck) {
    state.activeLocalDeck = deck
      ? { id: deck.id, title: deck.title, folder: deck.folder || '' }
      : null;
    if (deck) state.activeOfficialDeck = null;
    saveActiveKey(deck && deck.id ? `local:${deck.id}` : (state.activeOfficialDeck ? state.activeOfficialDeck.path : ''));
  }

  /* --- IndexedDB Local Deck Store (with localStorage fallback) --- */
  function openLocalDb() {
    if (usingFallbackStorage) return Promise.resolve(null);
    if (idbPromise) return idbPromise;
    if (typeof indexedDB === 'undefined') {
      usingFallbackStorage = true;
      return Promise.resolve(null);
    }
    idbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, IDB_VERSION);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
          usingFallbackStorage = true;
          resolve(null);
        };
      } catch (e) {
        usingFallbackStorage = true;
        resolve(null);
      }
    });
    return idbPromise;
  }

  function readFallbackDecks() {
    try {
      const raw = localStorage.getItem(LOCAL_FALLBACK_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function writeFallbackDecks(list) {
    try {
      const stripped = list.map((d) => ({ ...d, media: [] }));
      localStorage.setItem(LOCAL_FALLBACK_KEY, JSON.stringify(stripped));
      return true;
    } catch (e) {
      return false;
    }
  }

  async function dbGetAllLocalDecks() {
    const db = await openLocalDb();
    if (!db) return readFallbackDecks();
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => resolve(readFallbackDecks());
      } catch (e) {
        resolve(readFallbackDecks());
      }
    });
  }

  async function dbPutLocalDeck(record) {
    const db = await openLocalDb();
    if (!db) {
      const list = readFallbackDecks();
      const idx = list.findIndex((d) => d.id === record.id);
      if (idx >= 0) list[idx] = { ...record, media: [] };
      else list.push({ ...record, media: [] });
      if (!writeFallbackDecks(list)) throw new Error('Device storage quota exceeded.');
      return { savedMediaCount: 0, fallback: true };
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(record);
        tx.oncomplete = () => resolve({
          savedMediaCount: Array.isArray(record.media) ? record.media.length : 0,
          fallback: false
        });
        tx.onerror = () => reject(tx.error || new Error('Could not write deck to device storage.'));
      } catch (e) {
        reject(e);
      }
    });
  }

  async function dbDeleteLocalDeck(id) {
    const db = await openLocalDb();
    if (!db) {
      const list = readFallbackDecks().filter((d) => d.id !== id);
      writeFallbackDecks(list);
      return;
    }
    return new Promise((resolve, reject) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Could not delete local deck.'));
      } catch (e) {
        reject(e);
      }
    });
  }

  function normalizeFolderString(raw) {
    return String(raw || '')
      .split(/[\\/]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .join('/');
  }

  function sortDecksNatural(list) {
    return [...list].sort((a, b) =>
      String(a.title || '').localeCompare(String(b.title || ''), undefined, { numeric: true, sensitivity: 'base' })
    );
  }

  async function refreshLocalDecksCache() {
    const rows = await dbGetAllLocalDecks();
    localDecksCache = sortDecksNatural(rows.map((d) => {
      const folderPath = normalizeFolderString(d.folder || d.folderPath || '');
      return {
        ...d,
        folder: folderPath,
        folderPath,
        folders: folderPath ? folderPath.split('/') : [],
        cards: Number(d.cards) || 0,
        mediaCount: Array.isArray(d.media) ? d.media.length : (Number(d.mediaCount) || 0)
      };
    }));
    return localDecksCache;
  }

  /* --- Shared Progress & Path Helpers --- */
  function getOfficialSetsList() {
    return Array.isArray(window.FLASHDECK_SETS) ? window.FLASHDECK_SETS : [];
  }

  function getProgressByKey(progressKey, fallbackCards) {
    const rec = progressMap[progressKey] || {};
    const studiedList = Array.isArray(rec.studied) ? rec.studied : [];
    const total = Number(rec.total) > 0 ? Number(rec.total) : (Number(fallbackCards) || 0);
    const studied = total > 0 ? Math.min(studiedList.length, total) : studiedList.length;
    const pct = total > 0 ? Math.min(100, Math.round((studied / total) * 100)) : 0;
    const lastIndex = Number.isInteger(rec.lastIndex) && rec.lastIndex >= 0 ? rec.lastIndex : 0;
    return { studied, total, pct, lastIndex, done: total > 0 && studied >= total };
  }

  function encodeRelativePath(relPath) {
    return String(relPath || '')
      .split('/')
      .map((seg) => encodeURIComponent(seg))
      .join('/');
  }

  function getMimeForExt(ext) {
    const e = String(ext || '').toLowerCase();
    if (e === 'csv') return 'text/csv';
    if (e === 'tsv') return 'text/tab-separated-values';
    if (e === 'txt') return 'text/plain';
    return 'application/octet-stream';
  }

  function base64ToUint8Array(b64) {
    const bin = atob(b64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  async function buildFileFromOfficialDeck(item) {
    if (typeof item.content === 'string') {
      return new File([item.content], item.file, {
        type: getMimeForExt(item.ext),
        lastModified: Date.now()
      });
    }
    if (typeof item.base64 === 'string' && item.base64.length > 0) {
      const bytes = base64ToUint8Array(item.base64);
      return new File([bytes], item.file, {
        type: getMimeForExt(item.ext),
        lastModified: Date.now()
      });
    }
    const url = `sets/${encodeRelativePath(item.path)}`;
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return new File([blob], item.file, {
      type: blob.type || getMimeForExt(item.ext),
      lastModified: Date.now()
    });
  }

  async function loadOfficialDeck(item, autoStart = false) {
    if (!item || loadingDeckId) return;
    loadingDeckId = item.id;
    renderAllDeckLibraries();

    const prevAppend = el.chkAppendFiles ? el.chkAppendFiles.checked : false;
    try {
      const file = await buildFileFromOfficialDeck(item);
      if (el.chkAppendFiles) el.chkAppendFiles.checked = false;
      window.__flashdeckLoadingOfficial = true;
      await readTxtFiles([file]);
      window.__flashdeckLoadingOfficial = false;
      if (el.chkAppendFiles) el.chkAppendFiles.checked = prevAppend;

      setActiveOfficialDeck(item);

      if (!progressMap[item.path]) {
        progressMap[item.path] = { studied: [], total: state.questions.length, lastIndex: 0, updatedAt: Date.now() };
      } else {
        progressMap[item.path].total = state.questions.length;
      }
      saveProgressMap();
      if (typeof renderSetupPreview === 'function') renderSetupPreview();

      if (autoStart && state.questions.length > 0) {
        const prog = getProgressByKey(item.path, item.cards);
        const startIdx = (!prog.done && prog.lastIndex > 0 && prog.lastIndex < state.questions.length)
          ? prog.lastIndex
          : 0;
        startPresentation(startIdx);
      }
    } catch (err) {
      window.__flashdeckLoadingOfficial = false;
      if (el.chkAppendFiles) el.chkAppendFiles.checked = prevAppend;
      if (typeof reportError === 'function') reportError('official_deck_load', err);
      showToast(`Could not load "${item.title}".`);
    } finally {
      loadingDeckId = null;
      renderAllDeckLibraries();
    }
  }

  function restoreLocalDeckMedia(deck) {
    mediaStore.clear();
    if (deck && Array.isArray(deck.media)) {
      deck.media.forEach((m) => {
        if (m && m.key && m.blob) {
          mediaStore.registerBlob(m.key, m.blob, false);
        }
      });
    }
  }

  function loadLocalDeck(deck, autoStart = false, openEditor = false) {
    if (!deck || loadingDeckId) return;
    window.__flashdeckLoadingLocal = true;
    try {
      restoreLocalDeckMedia(deck);
      el.rawInput.value = String(deck.content || '');
      setActiveLocalDeck(deck);
      handleRawInputChange();

      const progKey = `local:${deck.id}`;
      if (!progressMap[progKey]) {
        progressMap[progKey] = { studied: [], total: state.questions.length, lastIndex: 0, updatedAt: Date.now() };
      } else {
        progressMap[progKey].total = state.questions.length;
      }
      saveProgressMap();
    } finally {
      window.__flashdeckLoadingLocal = false;
    }

    renderAllDeckLibraries();

    if (openEditor) {
      switchSourceMode('custom');
      if (el.rawInput) el.rawInput.focus();
      showToast(`Editing "${deck.title}" - click Save when done.`);
      return;
    }

    if (autoStart && state.questions.length > 0) {
      const prog = getProgressByKey(`local:${deck.id}`, deck.cards);
      const startIdx = (!prog.done && prog.lastIndex > 0 && prog.lastIndex < state.questions.length)
        ? prog.lastIndex
        : 0;
      startPresentation(startIdx);
    } else {
      const imgNote = deck.mediaCount > 0 ? ` (${deck.mediaCount} image${deck.mediaCount === 1 ? '' : 's'})` : '';
      showToast(`Loaded "${deck.title}" - ${state.questions.length} questions${imgNote}`);
    }
  }

  function resetDeckProgress(progressKey, title, e) {
    if (e) e.stopPropagation();
    if (!progressKey) return;
    if (!window.confirm(`Reset study progress for "${title}"?`)) return;
    delete progressMap[progressKey];
    saveProgressMap();
    renderAllDeckLibraries();
    showToast(`Progress reset for "${title}".`);
  }

  async function deleteLocalDeck(deck, e) {
    if (e) e.stopPropagation();
    if (!deck || !deck.id) return;
    if (!window.confirm(`Delete saved deck "${deck.title}" from this device?`)) return;

    try {
      await dbDeleteLocalDeck(deck.id);
      delete progressMap[`local:${deck.id}`];
      saveProgressMap();
      if (state.activeLocalDeck && state.activeLocalDeck.id === deck.id) {
        setActiveLocalDeck(null);
      }
      await refreshLocalDecksCache();
      renderAllDeckLibraries();
      syncSaveLocalDeckButton();
      showToast(`Deleted "${deck.title}" from this device.`);
    } catch (err) {
      showToast('Could not delete deck.');
    }
  }

  function recordDeckProgress(q, slideIdx, deckLen) {
    const key = getActiveProgressKey();
    if (!key || !q) return;
    if (!progressMap[key]) {
      progressMap[key] = { studied: [], total: deckLen || state.questions.length, lastIndex: 0, updatedAt: Date.now() };
    }
    const rec = progressMap[key];
    if (!Array.isArray(rec.studied)) rec.studied = [];
    const cardKey = q.noteId || `idx_${q.originalNumber}`;
    if (!rec.studied.includes(cardKey)) {
      rec.studied.push(cardKey);
    }
    if (deckLen > 0) rec.total = deckLen;
    if (Number.isInteger(slideIdx) && slideIdx >= 0) rec.lastIndex = slideIdx;
    rec.updatedAt = Date.now();
    saveProgressMap();
  }

  function recordDeckPosition(slideIdx, deckLen) {
    const key = getActiveProgressKey();
    if (!key) return;
    if (!progressMap[key]) {
      progressMap[key] = { studied: [], total: deckLen || state.questions.length, lastIndex: 0, updatedAt: Date.now() };
    }
    if (deckLen > 0) progressMap[key].total = deckLen;
    if (Number.isInteger(slideIdx) && slideIdx >= 0) progressMap[key].lastIndex = slideIdx;
    progressMap[key].updatedAt = Date.now();
    saveProgressMap();
  }

  /* --- Save Local Deck Modal --- */
  function syncSaveLocalDeckButton() {
    if (!el.btnSaveLocalDeck) return;
    const count = state.questions.length;
    const isOfficial = Boolean(state.activeOfficialDeck);
    const isLocal = Boolean(state.activeLocalDeck);

    el.btnSaveLocalDeck.disabled = count === 0 || isOfficial;
    el.btnSaveLocalDeck.textContent = isLocal ? 'Update' : 'Save';
    el.btnSaveLocalDeck.title = isOfficial
      ? 'Official decks are already built in (edit text in Add / Paste to save a personal copy)'
      : (isLocal ? 'Update this saved deck or save a copy on this device' : 'Save this unofficial deck locally on this device');
  }

  function populateLocalFolderSuggestions() {
    if (!el.localDeckFolderSuggestions) return;
    const folders = Array.from(new Set(
      localDecksCache.map((d) => d.folderPath).filter(Boolean)
    )).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    el.localDeckFolderSuggestions.innerHTML = '';
    folders.forEach((f) => {
      const opt = document.createElement('option');
      opt.value = f;
      el.localDeckFolderSuggestions.appendChild(opt);
    });
  }

  function openSaveLocalDeckModal() {
    if (!el.localDeckModal) return;
    if (state.questions.length === 0) {
      showToast('Add at least one question before saving.');
      return;
    }
    if (state.activeOfficialDeck) {
      showToast('Edit the deck in Add / Paste first if you want a personal copy.');
      return;
    }

    const activeLocal = state.activeLocalDeck;
    const isUpdating = Boolean(activeLocal && activeLocal.id);
    const fallbackTitle = (state.settings.titleOverride || '').trim()
      || (state.parsedTitle && state.parsedTitle !== 'REFRESHER PROBLEM' ? state.parsedTitle : '')
      || 'My Deck';

    if (el.localDeckModalTitle) {
      el.localDeckModalTitle.textContent = isUpdating ? 'Update Saved Deck' : 'Save Deck to Device';
    }
    if (el.localDeckTitleInput) {
      el.localDeckTitleInput.value = isUpdating ? activeLocal.title : fallbackTitle;
    }
    if (el.localDeckFolderInput) {
      el.localDeckFolderInput.value = isUpdating ? (activeLocal.folder || '') : currentLocalFolder;
    }
    if (el.btnSaveAsNewLocalDeck) {
      el.btnSaveAsNewLocalDeck.classList.toggle('hidden', !isUpdating);
    }
    if (el.btnConfirmLocalDeck) {
      el.btnConfirmLocalDeck.disabled = false;
      el.btnConfirmLocalDeck.textContent = isUpdating ? 'Save Changes' : 'Save to Device';
    }
    if (el.localDeckMetaHint) {
      const count = state.questions.length;
      const imgCount = typeof mediaStore.size === 'function' ? mediaStore.size() : 0;
      const stats = imgCount > 0
        ? `${count} card${count === 1 ? '' : 's'} \u00B7 includes local images`
        : `${count} card${count === 1 ? '' : 's'}`;
      el.localDeckMetaHint.textContent = `${stats} \u00B7 Stored privately on this device only.`;
    }

    populateLocalFolderSuggestions();
    el.localDeckModal.classList.remove('hidden');
    if (el.localDeckTitleInput) {
      el.localDeckTitleInput.focus();
      el.localDeckTitleInput.select();
    }
  }

  function closeSaveLocalDeckModal() {
    if (!el.localDeckModal) return;
    el.localDeckModal.classList.add('hidden');
  }

  async function saveCurrentDeckLocally(forceNew = false) {
    if (!el.localDeckTitleInput || !el.rawInput) return;
    const title = el.localDeckTitleInput.value.trim();
    if (!title) {
      showToast('Please enter a deck name.');
      el.localDeckTitleInput.focus();
      return;
    }

    const rawText = el.rawInput.value;
    if (!rawText.trim() || state.questions.length === 0) {
      showToast('No valid questions to save.');
      return;
    }

    const folderPath = normalizeFolderString(el.localDeckFolderInput ? el.localDeckFolderInput.value : '');
    const isUpdating = !forceNew && Boolean(state.activeLocalDeck && state.activeLocalDeck.id);
    const existing = isUpdating ? localDecksCache.find((d) => d.id === state.activeLocalDeck.id) : null;
    const id = existing ? existing.id : `ld_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    if (el.btnConfirmLocalDeck) {
      el.btnConfirmLocalDeck.disabled = true;
      el.btnConfirmLocalDeck.textContent = 'Saving...';
    }
    if (el.btnSaveAsNewLocalDeck) el.btnSaveAsNewLocalDeck.disabled = true;

    try {
      const mediaItems = typeof mediaStore.exportReferencedMedia === 'function'
        ? await mediaStore.exportReferencedMedia(rawText)
        : [];

      const now = Date.now();
      const record = {
        id,
        title,
        folder: folderPath,
        content: rawText,
        cards: state.questions.length,
        mediaCount: mediaItems.length,
        media: mediaItems,
        createdAt: existing ? (existing.createdAt || now) : now,
        updatedAt: now
      };

      const res = await dbPutLocalDeck(record);

      const progKey = `local:${id}`;
      if (!progressMap[progKey]) {
        progressMap[progKey] = { studied: [], total: state.questions.length, lastIndex: 0, updatedAt: now };
      } else {
        progressMap[progKey].total = state.questions.length;
      }
      saveProgressMap();

      setActiveLocalDeck(record);
      await refreshLocalDecksCache();
      currentLocalFolder = folderPath;
      closeSaveLocalDeckModal();
      switchSourceMode('local');
      renderAllDeckLibraries();
      syncSaveLocalDeckButton();

      if (res.fallback && mediaItems.length > 0) {
        showToast(`Saved "${title}" (text only - browser blocked image DB).`);
      } else {
        const imgNote = mediaItems.length > 0 ? ` + ${mediaItems.length} image${mediaItems.length === 1 ? '' : 's'}` : '';
        showToast(`${isUpdating ? 'Updated' : 'Saved'} "${title}" (${state.questions.length} cards${imgNote}) on this device.`);
      }
    } catch (err) {
      showToast(err && err.message ? err.message : 'Could not save deck to device.');
    } finally {
      if (el.btnConfirmLocalDeck) {
        el.btnConfirmLocalDeck.disabled = false;
        el.btnConfirmLocalDeck.textContent = isUpdating ? 'Save Changes' : 'Save to Device';
      }
      if (el.btnSaveAsNewLocalDeck) el.btnSaveAsNewLocalDeck.disabled = false;
    }
  }

  /* --- Source Tab Switcher --- */
  function switchSourceMode(mode) {
    const target = mode === 'custom' ? 'custom' : (mode === 'local' ? 'local' : 'official');
    const tabs = [
      { key: 'official', btn: el.tabSourceOfficial, pane: el.paneSourceOfficial },
      { key: 'local', btn: el.tabSourceLocal, pane: el.paneSourceLocal },
      { key: 'custom', btn: el.tabSourceCustom, pane: el.paneSourceCustom }
    ];
    tabs.forEach((t) => {
      const active = t.key === target;
      if (t.btn) {
        t.btn.classList.toggle('active', active);
        t.btn.setAttribute('aria-selected', String(active));
      }
      if (t.pane) t.pane.classList.toggle('hidden', !active);
    });
  }

  /* --- Shared Rendering Primitives --- */
  function createFolderSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '17');
    svg.setAttribute('height', '17');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z');
    svg.appendChild(path);
    return svg;
  }

  function renderOverviewStrip(allItems, getProgKey, dom) {
    if (!dom.bar) return;
    if (allItems.length === 0) {
      dom.bar.classList.add('hidden');
      return;
    }
    dom.bar.classList.remove('hidden');

    let totalCards = 0;
    let totalStudied = 0;
    let completedDecks = 0;
    allItems.forEach((item) => {
      const p = getProgressByKey(getProgKey(item), item.cards);
      totalCards += p.total;
      totalStudied += p.studied;
      if (p.done) completedDecks++;
    });

    const pct = totalCards > 0 ? Math.min(100, Math.round((totalStudied / totalCards) * 100)) : 0;
    if (dom.pct) dom.pct.textContent = `${pct}%`;
    if (dom.meta) {
      if (totalCards > 0) {
        dom.meta.textContent = completedDecks > 0
          ? `${totalStudied} / ${totalCards} studied \u00B7 ${completedDecks}/${allItems.length} done`
          : `${totalStudied} / ${totalCards} studied`;
      } else {
        dom.meta.textContent = `${allItems.length} deck${allItems.length === 1 ? '' : 's'}`;
      }
    }
    if (dom.fill) {
      dom.fill.style.width = `${pct}%`;
      dom.fill.classList.toggle('is-complete', pct === 100);
    }
  }

  function renderBreadcrumbsBar(container, folderPath, hasSearch, rootLabel, onNavigate) {
    if (!container) return;
    if (!folderPath || hasSearch) {
      container.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    container.classList.remove('hidden');
    container.innerHTML = '';

    const parts = folderPath.split('/').filter(Boolean);
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'deck-crumb-back';
    backBtn.textContent = '\u2190 Back';
    backBtn.addEventListener('click', () => onNavigate(parts.slice(0, -1).join('/')));
    container.appendChild(backBtn);

    const trail = document.createElement('div');
    trail.className = 'deck-crumb-trail';

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'deck-crumb-link';
    rootBtn.textContent = rootLabel;
    rootBtn.addEventListener('click', () => onNavigate(''));
    trail.appendChild(rootBtn);

    parts.forEach((seg, idx) => {
      const sep = document.createElement('span');
      sep.className = 'deck-crumb-sep';
      sep.textContent = '/';
      trail.appendChild(sep);

      const segPath = parts.slice(0, idx + 1).join('/');
      if (idx === parts.length - 1) {
        const cur = document.createElement('span');
        cur.className = 'deck-crumb-current';
        cur.textContent = seg;
        trail.appendChild(cur);
      } else {
        const link = document.createElement('button');
        link.type = 'button';
        link.className = 'deck-crumb-link';
        link.textContent = seg;
        link.addEventListener('click', () => onNavigate(segPath));
        trail.appendChild(link);
      }
    });

    container.appendChild(trail);
  }

  function buildFolderCard(folderName, folderFullPath, decksInside, getProgKey, onOpenFolder) {
    let cardsSum = 0;
    let studiedSum = 0;
    decksInside.forEach((d) => {
      const p = getProgressByKey(getProgKey(d), d.cards);
      cardsSum += p.total;
      studiedSum += p.studied;
    });
    const pct = cardsSum > 0 ? Math.min(100, Math.round((studiedSum / cardsSum) * 100)) : 0;

    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'deck-folder-card' + (pct === 100 ? ' is-complete' : '');

    const top = document.createElement('div');
    top.className = 'deck-folder-top';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'deck-folder-icon';
    iconWrap.appendChild(createFolderSvg());

    const headText = document.createElement('div');
    headText.className = 'deck-folder-head';

    const nameEl = document.createElement('div');
    nameEl.className = 'deck-folder-name';
    nameEl.textContent = folderName;

    const metaEl = document.createElement('div');
    metaEl.className = 'deck-folder-meta';
    metaEl.textContent = cardsSum > 0
      ? `${decksInside.length} deck${decksInside.length === 1 ? '' : 's'} \u00B7 ${cardsSum} cards`
      : `${decksInside.length} deck${decksInside.length === 1 ? '' : 's'}`;

    headText.appendChild(nameEl);
    headText.appendChild(metaEl);

    const right = document.createElement('div');
    right.className = 'deck-folder-right';

    const pctBadge = document.createElement('span');
    pctBadge.className = 'deck-pct-pill' + (pct === 100 ? ' is-done' : (pct > 0 ? ' is-active' : ''));
    pctBadge.textContent = `${pct}%`;

    const chev = document.createElement('span');
    chev.className = 'deck-folder-chev';
    chev.textContent = '\u203A';

    right.appendChild(pctBadge);
    right.appendChild(chev);

    top.appendChild(iconWrap);
    top.appendChild(headText);
    top.appendChild(right);

    const track = document.createElement('div');
    track.className = 'deck-progress-track';
    const fill = document.createElement('div');
    fill.className = 'deck-progress-fill' + (pct === 100 ? ' is-complete' : '');
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    card.appendChild(top);
    card.appendChild(track);

    card.addEventListener('click', () => onOpenFolder(folderFullPath));
    return card;
  }

  function buildDeckCard(item, opts) {
    const {
      isLocal,
      isActive,
      progKey,
      showFolderTag,
      onSelect,
      onStart,
      onEdit,
      onDelete
    } = opts;

    const prog = getProgressByKey(progKey, item.cards);
    const isLoading = !isLocal && loadingDeckId === item.id;

    const card = document.createElement('div');
    card.className = 'official-deck-card'
      + (isLocal ? ' is-local-deck' : '')
      + (isActive ? ' is-selected' : '')
      + (prog.done ? ' is-complete' : (prog.studied > 0 ? ' is-started' : ''));
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');

    const top = document.createElement('div');
    top.className = 'deck-card-top';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'deck-card-title-wrap';

    const titleEl = document.createElement('div');
    titleEl.className = 'deck-card-title';
    titleEl.textContent = item.title || item.file || 'Untitled Deck';
    titleWrap.appendChild(titleEl);

    const metaParts = [];
    if (showFolderTag && item.folderPath) metaParts.push(item.folderPath.replace(/\//g, ' / '));
    if (isLocal && item.mediaCount > 0) metaParts.push(`${item.mediaCount} img`);
    if (metaParts.length > 0) {
      const metaRow = document.createElement('div');
      metaRow.className = 'deck-card-meta';
      metaRow.textContent = metaParts.join(' \u00B7 ');
      titleWrap.appendChild(metaRow);
    }

    const actions = document.createElement('div');
    actions.className = 'deck-card-actions';

    if (isLocal && typeof onEdit === 'function') {
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'deck-mini-btn';
      editBtn.title = 'Edit deck text or images';
      editBtn.setAttribute('aria-label', `Edit ${item.title}`);
      editBtn.textContent = '\u270E';
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onEdit(item);
      });
      actions.appendChild(editBtn);
    }

    if (prog.studied > 0) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'deck-mini-btn';
      resetBtn.title = 'Reset progress';
      resetBtn.setAttribute('aria-label', `Reset progress for ${item.title}`);
      resetBtn.textContent = '\u21BA';
      resetBtn.addEventListener('click', (e) => resetDeckProgress(progKey, item.title, e));
      actions.appendChild(resetBtn);
    }

    if (isLocal && typeof onDelete === 'function') {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'deck-mini-btn deck-mini-danger';
      delBtn.title = 'Delete from this device';
      delBtn.setAttribute('aria-label', `Delete ${item.title}`);
      delBtn.textContent = '\u00D7';
      delBtn.addEventListener('click', (e) => onDelete(item, e));
      actions.appendChild(delBtn);
    }

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'deck-play-btn' + (isActive ? ' is-primary' : '');
    playBtn.disabled = Boolean(loadingDeckId);
    playBtn.textContent = isLoading
      ? '...'
      : (prog.studied > 0 && !prog.done ? '\u25B6 Resume' : '\u25B6 Start');
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onStart(item);
    });
    actions.appendChild(playBtn);

    top.appendChild(titleWrap);
    top.appendChild(actions);

    const progRow = document.createElement('div');
    progRow.className = 'deck-card-bar-row';

    const track = document.createElement('div');
    track.className = 'deck-progress-track';
    const fill = document.createElement('div');
    fill.className = 'deck-progress-fill' + (prog.done ? ' is-complete' : '');
    fill.style.width = `${prog.pct}%`;
    track.appendChild(fill);

    const countEl = document.createElement('span');
    countEl.className = 'deck-progress-count' + (prog.done ? ' is-done' : (prog.studied > 0 ? ' is-active' : ''));
    countEl.textContent = prog.total > 0
      ? (prog.done ? `\u2713 ${prog.total}/${prog.total}` : `${prog.studied}/${prog.total}`)
      : 'Ready';

    progRow.appendChild(track);
    progRow.appendChild(countEl);

    card.appendChild(top);
    card.appendChild(progRow);

    const handleSelect = () => {
      if (!loadingDeckId) onSelect(item);
    };
    card.addEventListener('click', handleSelect);
    card.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleSelect();
      }
    });

    return card;
  }

  function renderFolderTreeList(config) {
    const {
      allItems,
      listEl,
      currentPath,
      searchText,
      getProgKey,
      setPath,
      buildCard,
      renderEmpty
    } = config;

    listEl.innerHTML = '';

    if (allItems.length === 0) {
      renderEmpty(listEl);
      return;
    }

    const q = searchText.trim().toLowerCase();
    if (q) {
      const matches = allItems.filter((item) =>
        String(item.title || '').toLowerCase().includes(q) ||
        String(item.folderPath || '').toLowerCase().includes(q)
      );
      if (matches.length === 0) {
        const none = document.createElement('div');
        none.className = 'practice-sets-empty';
        none.textContent = `No decks matching "${searchText.trim()}".`;
        listEl.appendChild(none);
        return;
      }
      const stack = document.createElement('div');
      stack.className = 'deck-cards-stack';
      matches.forEach((item) => stack.appendChild(buildCard(item, true)));
      listEl.appendChild(stack);
      return;
    }

    const curParts = currentPath ? currentPath.split('/').filter(Boolean) : [];
    const folderBuckets = new Map();
    const directDecks = [];

    allItems.forEach((item) => {
      const itemFolders = Array.isArray(item.folders)
        ? item.folders
        : (item.folderPath ? item.folderPath.split('/').filter(Boolean) : []);

      for (let i = 0; i < curParts.length; i++) {
        if (itemFolders[i] !== curParts[i]) return;
      }

      if (itemFolders.length === curParts.length) {
        directDecks.push(item);
      } else {
        const nextFolderName = itemFolders[curParts.length];
        const nextFullPath = [...curParts, nextFolderName].join('/');
        if (!folderBuckets.has(nextFullPath)) {
          folderBuckets.set(nextFullPath, { name: nextFolderName, path: nextFullPath, decks: [] });
        }
        folderBuckets.get(nextFullPath).decks.push(item);
      }
    });

    if (currentPath && folderBuckets.size === 0 && directDecks.length === 0) {
      setPath('');
      return;
    }

    if (folderBuckets.size > 0) {
      const folderSec = document.createElement('div');
      folderSec.className = 'deck-section-group';
      if (directDecks.length > 0) {
        const lbl = document.createElement('div');
        lbl.className = 'deck-section-label';
        lbl.textContent = 'Folders';
        folderSec.appendChild(lbl);
      }
      const grid = document.createElement('div');
      grid.className = 'deck-folder-grid';
      Array.from(folderBuckets.values())
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
        .forEach((bucket) => {
          grid.appendChild(buildFolderCard(bucket.name, bucket.path, bucket.decks, getProgKey, setPath));
        });
      folderSec.appendChild(grid);
      listEl.appendChild(folderSec);
    }

    if (directDecks.length > 0) {
      const deckSec = document.createElement('div');
      deckSec.className = 'deck-section-group';
      if (folderBuckets.size > 0) {
        const lbl = document.createElement('div');
        lbl.className = 'deck-section-label';
        lbl.textContent = 'Decks';
        deckSec.appendChild(lbl);
      }
      const stack = document.createElement('div');
      stack.className = 'deck-cards-stack';
      directDecks.forEach((item) => stack.appendChild(buildCard(item, false)));
      deckSec.appendChild(stack);
      listEl.appendChild(deckSec);
    }
  }

  /* --- Render Official Decks Pane --- */
  function renderOfficialPane() {
    if (!el.practiceSetsList) return;
    const allSets = getOfficialSetsList();

    if (el.officialDecksTabCount) {
      el.officialDecksTabCount.textContent = String(allSets.length);
    }
    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.classList.toggle('hidden', allSets.length < 6 && !officialSearchQuery.trim());
    }

    renderOverviewStrip(allSets, (it) => it.path, {
      bar: el.officialOverviewBar,
      meta: el.officialOverviewMeta,
      pct: el.officialOverviewPct,
      fill: el.officialOverviewFill
    });

    renderBreadcrumbsBar(
      el.officialBreadcrumbs,
      currentOfficialFolder,
      officialSearchQuery.trim().length > 0,
      'Official',
      (p) => {
        currentOfficialFolder = p;
        renderOfficialPane();
      }
    );

    renderFolderTreeList({
      allItems: allSets,
      listEl: el.practiceSetsList,
      currentPath: currentOfficialFolder,
      searchText: officialSearchQuery,
      getProgKey: (it) => it.path,
      setPath: (p) => {
        currentOfficialFolder = p;
        renderOfficialPane();
      },
      buildCard: (item, showFolderTag) => buildDeckCard(item, {
        isLocal: false,
        isActive: Boolean(state.activeOfficialDeck && state.activeOfficialDeck.path === item.path),
        progKey: item.path,
        showFolderTag,
        onSelect: (it) => loadOfficialDeck(it, false),
        onStart: (it) => loadOfficialDeck(it, true)
      }),
      renderEmpty: (host) => {
        const empty = document.createElement('div');
        empty.className = 'official-empty-state';
        empty.innerHTML = `
          <div class="official-empty-icon" aria-hidden="true"></div>
          <div class="official-empty-title">No official decks yet</div>
          <p class="official-empty-desc">
            Add <code>.txt</code>, <code>.csv</code>, or <code>.apkg</code> files to <code>sets/</code> and run <code>sync-sets.bat</code>.
          </p>
          <div class="official-empty-actions">
            <button type="button" class="nb-btn nb-btn-sm nb-btn-mint" data-switch-custom>Add / Paste</button>
          </div>
        `;
        const iconHost = empty.querySelector('.official-empty-icon');
        if (iconHost) iconHost.appendChild(createFolderSvg());
        const switchBtn = empty.querySelector('[data-switch-custom]');
        if (switchBtn) switchBtn.addEventListener('click', () => switchSourceMode('custom'));
        host.appendChild(empty);
      }
    });
  }

  /* --- Render My Decks (Local Device-Only) Pane --- */
  function renderLocalPane() {
    if (!el.localDecksList) return;
    const allLocal = localDecksCache;

    if (el.localDecksTabCount) {
      el.localDecksTabCount.textContent = String(allLocal.length);
    }
    if (el.localDecksSearch) {
      el.localDecksSearch.classList.toggle('hidden', allLocal.length < 6 && !localSearchQuery.trim());
    }

    renderOverviewStrip(allLocal, (d) => `local:${d.id}`, {
      bar: el.localOverviewBar,
      meta: el.localOverviewMeta,
      pct: el.localOverviewPct,
      fill: el.localOverviewFill
    });

    renderBreadcrumbsBar(
      el.localBreadcrumbs,
      currentLocalFolder,
      localSearchQuery.trim().length > 0,
      'My Decks',
      (p) => {
        currentLocalFolder = p;
        renderLocalPane();
      }
    );

    renderFolderTreeList({
      allItems: allLocal,
      listEl: el.localDecksList,
      currentPath: currentLocalFolder,
      searchText: localSearchQuery,
      getProgKey: (d) => `local:${d.id}`,
      setPath: (p) => {
        currentLocalFolder = p;
        renderLocalPane();
      },
      buildCard: (deck, showFolderTag) => buildDeckCard(deck, {
        isLocal: true,
        isActive: Boolean(state.activeLocalDeck && state.activeLocalDeck.id === deck.id),
        progKey: `local:${deck.id}`,
        showFolderTag,
        onSelect: (d) => loadLocalDeck(d, false, false),
        onStart: (d) => loadLocalDeck(d, true, false),
        onEdit: (d) => loadLocalDeck(d, false, true),
        onDelete: (d, ev) => deleteLocalDeck(d, ev)
      }),
      renderEmpty: (host) => {
        const empty = document.createElement('div');
        empty.className = 'official-empty-state';
        empty.innerHTML = `
          <div class="official-empty-icon" aria-hidden="true"></div>
          <div class="official-empty-title">No saved decks on this device</div>
          <p class="official-empty-desc">
            Upload a file or paste questions in <strong>Add / Paste</strong>, then click <strong>Save</strong> to keep it privately on this device.
          </p>
          <div class="official-empty-actions">
            <button type="button" class="nb-btn nb-btn-sm nb-btn-mint" data-switch-custom>Add / Paste Deck</button>
          </div>
        `;
        const iconHost = empty.querySelector('.official-empty-icon');
        if (iconHost) iconHost.appendChild(createFolderSvg());
        const switchBtn = empty.querySelector('[data-switch-custom]');
        if (switchBtn) switchBtn.addEventListener('click', () => switchSourceMode('custom'));
        host.appendChild(empty);
      }
    });
  }

  function renderAllDeckLibraries() {
    renderOfficialPane();
    renderLocalPane();
  }

  /* --- Boot & Event Wiring --- */
  async function bootDecksLibrary() {
    if (el.tabSourceOfficial) {
      el.tabSourceOfficial.addEventListener('click', () => switchSourceMode('official'));
    }
    if (el.tabSourceLocal) {
      el.tabSourceLocal.addEventListener('click', () => switchSourceMode('local'));
    }
    if (el.tabSourceCustom) {
      el.tabSourceCustom.addEventListener('click', () => switchSourceMode('custom'));
    }

    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.addEventListener('input', (e) => {
        officialSearchQuery = e.target.value || '';
        renderOfficialPane();
      });
    }
    if (el.localDecksSearch) {
      el.localDecksSearch.addEventListener('input', (e) => {
        localSearchQuery = e.target.value || '';
        renderLocalPane();
      });
    }

    // Modal listeners
    if (el.btnCloseLocalDeckModal) el.btnCloseLocalDeckModal.addEventListener('click', closeSaveLocalDeckModal);
    if (el.btnCancelLocalDeck) el.btnCancelLocalDeck.addEventListener('click', closeSaveLocalDeckModal);
    if (el.localDeckModal) {
      el.localDeckModal.addEventListener('click', (e) => {
        if (e.target === el.localDeckModal) closeSaveLocalDeckModal();
      });
    }
    if (el.localDeckForm) {
      el.localDeckForm.addEventListener('submit', (e) => {
        e.preventDefault();
        saveCurrentDeckLocally(false);
      });
    }
    if (el.btnSaveAsNewLocalDeck) {
      el.btnSaveAsNewLocalDeck.addEventListener('click', () => saveCurrentDeckLocally(true));
    }

    // Allow drag-and-drop anywhere on Step 1 panel
    if (el.setupLeftPanel) {
      el.setupLeftPanel.addEventListener('dragover', (e) => {
        e.preventDefault();
      });
      el.setupLeftPanel.addEventListener('drop', (e) => {
        if (e.target && e.target.closest('#dropzone')) return;
        const files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length > 0) {
          e.preventDefault();
          readTxtFiles(files);
        }
      });
    }

    // Initial render of Official Decks immediately
    switchSourceMode('official');
    renderOfficialPane();

    // Load saved local decks from IndexedDB & restore active pointer
    await refreshLocalDecksCache();

    const savedKey = getSavedActiveKey();
    if (savedKey && el.rawInput && el.rawInput.value.trim().length > 0) {
      if (savedKey.startsWith('local:')) {
        const localId = savedKey.slice(6);
        const match = localDecksCache.find((d) => d.id === localId);
        if (match) {
          state.activeLocalDeck = { id: match.id, title: match.title, folder: match.folder || '' };
          if (match.mediaCount > 0) restoreLocalDeckMedia(match);
          if (typeof renderSetupPreview === 'function') renderSetupPreview();
        }
      } else {
        const match = getOfficialSetsList().find((s) => s.path === savedKey);
        if (match) {
          state.activeOfficialDeck = { id: match.id, path: match.path, title: match.title };
          if (typeof renderSetupPreview === 'function') renderSetupPreview();
        }
      }
    }

    renderAllDeckLibraries();
    syncSaveLocalDeckButton();
  }

  window.initPracticeSetsUI = bootDecksLibrary;
  window.renderOfficialDecksUI = renderAllDeckLibraries;
  window.switchSetupSourceMode = switchSourceMode;
  window.recordOfficialDeckProgress = recordDeckProgress;
  window.recordOfficialDeckPosition = recordDeckPosition;
  window.openSaveLocalDeckModal = openSaveLocalDeckModal;
  window.closeSaveLocalDeckModal = closeSaveLocalDeckModal;
  window.syncSaveLocalDeckButton = syncSaveLocalDeckButton;
  window.detachOfficialDeckIfEdited = () => {
    if (state.activeOfficialDeck) {
      setActiveOfficialDeck(null);
      renderOfficialPane();
      syncSaveLocalDeckButton();
    }
  };
  window.clearActivePracticeSet = () => {
    state.activeOfficialDeck = null;
    state.activeLocalDeck = null;
    saveActiveKey('');
    renderAllDeckLibraries();
    syncSaveLocalDeckButton();
  };
})();