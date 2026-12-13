'use strict';

/* -------------------------------------------------------------------
   OFFICIAL DECKS LIBRARY (FOLDER TREE, PROGRESS TRACKING & ZERO-FETCH)
   ------------------------------------------------------------------- */
(function initOfficialDecksLibrary() {
  const PROGRESS_KEY = 'flashdeck_deck_progress_v1';
  const ACTIVE_DECK_KEY = 'flashdeck_active_official_v1';

  let currentFolderPath = '';
  let searchQuery = '';
  let loadingDeckId = null;
  let progressMap = loadProgressMap();

  function loadProgressMap() {
    try {
      const raw = localStorage.getItem(PROGRESS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function saveProgressMap() {
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(progressMap));
    } catch (e) { /* ignore quota errors */ }
  }

  function getSavedActivePath() {
    try {
      return localStorage.getItem(ACTIVE_DECK_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function setActiveOfficialDeck(item) {
    state.activeOfficialDeck = item ? { id: item.id, path: item.path, title: item.title } : null;
    try {
      if (item && item.path) localStorage.setItem(ACTIVE_DECK_KEY, item.path);
      else localStorage.removeItem(ACTIVE_DECK_KEY);
    } catch (e) { /* ignore */ }
  }

  function getSetsList() {
    return Array.isArray(window.FLASHDECK_SETS) ? window.FLASHDECK_SETS : [];
  }

  function getDeckProgress(item) {
    const rec = progressMap[item.path] || {};
    const studiedList = Array.isArray(rec.studied) ? rec.studied : [];
    const total = Number(rec.total) > 0 ? Number(rec.total) : (Number(item.cards) || 0);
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

  async function buildFileFromDeck(item) {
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
    renderOfficialDecksUI();

    const prevAppend = el.chkAppendFiles ? el.chkAppendFiles.checked : false;
    try {
      const file = await buildFileFromDeck(item);
      if (el.chkAppendFiles) el.chkAppendFiles.checked = false;
      window.__flashdeckLoadingOfficial = true;
      await readTxtFiles([file]);
      window.__flashdeckLoadingOfficial = false;
      if (el.chkAppendFiles) el.chkAppendFiles.checked = prevAppend;

      setActiveOfficialDeck(item);

      // Sync accurate total card count into progress record
      if (!progressMap[item.path]) {
        progressMap[item.path] = { studied: [], total: state.questions.length, lastIndex: 0, updatedAt: Date.now() };
      } else {
        progressMap[item.path].total = state.questions.length;
      }
      saveProgressMap();
      if (typeof renderSetupPreview === 'function') renderSetupPreview();

      if (autoStart && state.questions.length > 0) {
        const prog = getDeckProgress(item);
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
      renderOfficialDecksUI();
    }
  }

  function resetDeckProgress(item, e) {
    if (e) e.stopPropagation();
    if (!item || !item.path) return;
    if (!window.confirm(`Reset study progress for "${item.title}"?`)) return;
    delete progressMap[item.path];
    saveProgressMap();
    renderOfficialDecksUI();
    showToast(`Progress reset for "${item.title}".`);
  }

  function recordOfficialDeckProgress(q, slideIdx, deckLen) {
    const active = state.activeOfficialDeck;
    if (!active || !active.path || !q) return;
    const key = active.path;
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

  function recordOfficialDeckPosition(slideIdx, deckLen) {
    const active = state.activeOfficialDeck;
    if (!active || !active.path) return;
    const key = active.path;
    if (!progressMap[key]) {
      progressMap[key] = { studied: [], total: deckLen || state.questions.length, lastIndex: 0, updatedAt: Date.now() };
    }
    if (deckLen > 0) progressMap[key].total = deckLen;
    if (Number.isInteger(slideIdx) && slideIdx >= 0) progressMap[key].lastIndex = slideIdx;
    progressMap[key].updatedAt = Date.now();
    saveProgressMap();
  }

  function switchSourceMode(mode) {
    const target = mode === 'custom' ? 'custom' : 'official';
    if (el.tabSourceOfficial) {
      el.tabSourceOfficial.classList.toggle('active', target === 'official');
      el.tabSourceOfficial.setAttribute('aria-selected', String(target === 'official'));
    }
    if (el.tabSourceCustom) {
      el.tabSourceCustom.classList.toggle('active', target === 'custom');
      el.tabSourceCustom.setAttribute('aria-selected', String(target === 'custom'));
    }
    if (el.paneSourceOfficial) el.paneSourceOfficial.classList.toggle('hidden', target !== 'official');
    if (el.paneSourceCustom) el.paneSourceCustom.classList.toggle('hidden', target !== 'custom');
  }

  function createFolderSvg() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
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

  function renderOverview(allSets) {
    if (!el.officialOverviewBar) return;
    if (allSets.length === 0) {
      el.officialOverviewBar.classList.add('hidden');
      return;
    }
    el.officialOverviewBar.classList.remove('hidden');

    let totalCards = 0;
    let totalStudied = 0;
    let completedDecks = 0;
    allSets.forEach((item) => {
      const p = getDeckProgress(item);
      totalCards += p.total;
      totalStudied += p.studied;
      if (p.done) completedDecks++;
    });

    const pct = totalCards > 0 ? Math.min(100, Math.round((totalStudied / totalCards) * 100)) : 0;

    if (el.officialOverviewPct) el.officialOverviewPct.textContent = `${pct}%`;
    if (el.officialOverviewMeta) {
      el.officialOverviewMeta.textContent = totalCards > 0
        ? `${totalStudied} / ${totalCards} cards studied \u00B7 ${completedDecks}/${allSets.length} done`
        : `${allSets.length} official deck${allSets.length === 1 ? '' : 's'}`;
    }
    if (el.officialOverviewFill) {
      el.officialOverviewFill.style.width = `${pct}%`;
      el.officialOverviewFill.classList.toggle('is-complete', pct === 100);
    }
  }

  function renderBreadcrumbs(allSets) {
    if (!el.officialBreadcrumbs) return;
    const hasSearch = searchQuery.trim().length > 0;
    if (!currentFolderPath || hasSearch) {
      el.officialBreadcrumbs.classList.add('hidden');
      el.officialBreadcrumbs.innerHTML = '';
      return;
    }

    el.officialBreadcrumbs.classList.remove('hidden');
    el.officialBreadcrumbs.innerHTML = '';

    const parts = currentFolderPath.split('/').filter(Boolean);
    const backBtn = document.createElement('button');
    backBtn.type = 'button';
    backBtn.className = 'deck-crumb-back';
    backBtn.textContent = '\u2190 Back';
    backBtn.addEventListener('click', () => {
      currentFolderPath = parts.slice(0, -1).join('/');
      renderOfficialDecksUI();
    });
    el.officialBreadcrumbs.appendChild(backBtn);

    const trail = document.createElement('div');
    trail.className = 'deck-crumb-trail';

    const rootBtn = document.createElement('button');
    rootBtn.type = 'button';
    rootBtn.className = 'deck-crumb-link';
    rootBtn.textContent = 'All Decks';
    rootBtn.addEventListener('click', () => {
      currentFolderPath = '';
      renderOfficialDecksUI();
    });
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
        link.addEventListener('click', () => {
          currentFolderPath = segPath;
          renderOfficialDecksUI();
        });
        trail.appendChild(link);
      }
    });

    el.officialBreadcrumbs.appendChild(trail);
  }

  function buildFolderCard(folderName, folderFullPath, decksInside) {
    let cardsSum = 0;
    let studiedSum = 0;
    let doneCount = 0;
    decksInside.forEach((d) => {
      const p = getDeckProgress(d);
      cardsSum += p.total;
      studiedSum += p.studied;
      if (p.done) doneCount++;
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
    const metaParts = [`${decksInside.length} deck${decksInside.length === 1 ? '' : 's'}`];
    if (cardsSum > 0) metaParts.push(`${cardsSum} cards`);
    if (doneCount > 0) metaParts.push(`${doneCount} done`);
    metaEl.textContent = metaParts.join(' \u00B7 ');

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

    card.addEventListener('click', () => {
      currentFolderPath = folderFullPath;
      renderOfficialDecksUI();
    });

    return card;
  }

  function buildDeckCard(item, showFolderTag) {
    const prog = getDeckProgress(item);
    const isActive = Boolean(state.activeOfficialDeck && state.activeOfficialDeck.path === item.path);
    const isLoading = loadingDeckId === item.id;

    const card = document.createElement('div');
    card.className = 'official-deck-card'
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
    titleEl.textContent = item.title || item.file;
    titleWrap.appendChild(titleEl);

    const metaRow = document.createElement('div');
    metaRow.className = 'deck-card-meta';
    const metaParts = [];
    if (showFolderTag && item.folderPath) metaParts.push(item.folderPath.replace(/\//g, ' / '));
    if (prog.total > 0) metaParts.push(`${prog.total} card${prog.total === 1 ? '' : 's'}`);
    if (item.ext) metaParts.push(item.ext);
    metaRow.textContent = metaParts.join(' \u00B7 ');
    titleWrap.appendChild(metaRow);

    const statusPill = document.createElement('span');
    statusPill.className = 'deck-pct-pill'
      + (prog.done ? ' is-done' : (prog.studied > 0 ? ' is-active' : ''));
    statusPill.textContent = isLoading
      ? 'LOADING...'
      : (prog.done ? '\u2713 DONE' : (prog.studied > 0 ? `${prog.pct}%` : 'NEW'));

    top.appendChild(titleWrap);
    top.appendChild(statusPill);

    const progRow = document.createElement('div');
    progRow.className = 'deck-card-progress';

    const track = document.createElement('div');
    track.className = 'deck-progress-track';
    const fill = document.createElement('div');
    fill.className = 'deck-progress-fill' + (prog.done ? ' is-complete' : '');
    fill.style.width = `${prog.pct}%`;
    track.appendChild(fill);

    const foot = document.createElement('div');
    foot.className = 'deck-card-foot';

    const progText = document.createElement('span');
    progText.className = 'deck-progress-label';
    progText.textContent = prog.total > 0
      ? `${prog.studied} / ${prog.total} studied`
      : 'Ready to study';

    const actions = document.createElement('div');
    actions.className = 'deck-card-actions';

    if (prog.studied > 0) {
      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.className = 'deck-mini-btn';
      resetBtn.title = 'Reset progress for this deck';
      resetBtn.textContent = '\u21BA';
      resetBtn.addEventListener('click', (e) => resetDeckProgress(item, e));
      actions.appendChild(resetBtn);
    }

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.className = 'deck-play-btn' + (isActive ? ' is-primary' : '');
    playBtn.disabled = Boolean(loadingDeckId);
    playBtn.textContent = prog.studied > 0 && !prog.done
      ? '\u25B6 Resume'
      : (isActive ? '\u25B6 Study' : '\u25B6 Start');
    playBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      loadOfficialDeck(item, true);
    });
    actions.appendChild(playBtn);

    foot.appendChild(progText);
    foot.appendChild(actions);

    progRow.appendChild(track);
    progRow.appendChild(foot);

    card.appendChild(top);
    card.appendChild(progRow);

    const handleSelect = () => {
      if (!loadingDeckId) loadOfficialDeck(item, false);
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

  function renderOfficialDecksUI() {
    if (!el.practiceSetsList) return;
    const allSets = getSetsList();

    if (el.officialDecksTabCount) {
      el.officialDecksTabCount.textContent = String(allSets.length);
    }
    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.classList.toggle('hidden', allSets.length < 4);
    }

    renderOverview(allSets);
    renderBreadcrumbs(allSets);

    el.practiceSetsList.innerHTML = '';

    if (allSets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'official-empty-state';
      empty.innerHTML = `
        <div class="official-empty-icon" aria-hidden="true"></div>
        <div class="official-empty-title">No official decks added yet</div>
        <p class="official-empty-desc">
          Drop your formatted <code>.txt</code>, <code>.csv</code>, or <code>.apkg</code> files (and subject folders) into <code>sets/</code>, then run <code>scripts\\sync-sets.ps1</code>.
        </p>
        <div class="official-empty-actions">
          <button type="button" class="nb-btn nb-btn-sm nb-btn-mint" data-switch-custom>Upload or Paste My Own</button>
        </div>
      `;
      const iconHost = empty.querySelector('.official-empty-icon');
      if (iconHost) iconHost.appendChild(createFolderSvg());
      const switchBtn = empty.querySelector('[data-switch-custom]');
      if (switchBtn) switchBtn.addEventListener('click', () => switchSourceMode('custom'));
      el.practiceSetsList.appendChild(empty);
      return;
    }

    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const matches = allSets.filter((item) =>
        String(item.title || '').toLowerCase().includes(q) ||
        String(item.folderPath || '').toLowerCase().includes(q) ||
        String(item.ext || '').toLowerCase().includes(q)
      );
      if (matches.length === 0) {
        const none = document.createElement('div');
        none.className = 'practice-sets-empty';
        none.textContent = `No decks matching "${searchQuery.trim()}".`;
        el.practiceSetsList.appendChild(none);
        return;
      }
      matches.forEach((item) => el.practiceSetsList.appendChild(buildDeckCard(item, true)));
      return;
    }

    // Group items at currentFolderPath into immediate subfolders + immediate decks
    const curParts = currentFolderPath ? currentFolderPath.split('/').filter(Boolean) : [];
    const folderBuckets = new Map();
    const directDecks = [];

    allSets.forEach((item) => {
      const itemFolders = Array.isArray(item.folders)
        ? item.folders
        : (item.folderPath ? item.folderPath.split('/').filter(Boolean) : []);

      // Check prefix match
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

    // If currentFolderPath no longer exists (after folder edits), fall back to root
    if (currentFolderPath && folderBuckets.size === 0 && directDecks.length === 0) {
      currentFolderPath = '';
      renderOfficialDecksUI();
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
          grid.appendChild(buildFolderCard(bucket.name, bucket.path, bucket.decks));
        });
      folderSec.appendChild(grid);
      el.practiceSetsList.appendChild(folderSec);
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
      const list = document.createElement('div');
      list.className = 'deck-cards-stack';
      directDecks.forEach((item) => list.appendChild(buildDeckCard(item, false)));
      deckSec.appendChild(list);
      el.practiceSetsList.appendChild(deckSec);
    }
  }

  function bootOfficialDecks() {
    // Restore active official deck pointer if the saved raw text matches an existing deck
    const savedPath = getSavedActivePath();
    if (savedPath && el.rawInput && el.rawInput.value.trim().length > 0) {
      const match = getSetsList().find((s) => s.path === savedPath);
      if (match) {
        state.activeOfficialDeck = { id: match.id, path: match.path, title: match.title };
        if (typeof renderSetupPreview === 'function') renderSetupPreview();
      }
    }

    if (el.tabSourceOfficial) {
      el.tabSourceOfficial.addEventListener('click', () => switchSourceMode('official'));
    }
    if (el.tabSourceCustom) {
      el.tabSourceCustom.addEventListener('click', () => switchSourceMode('custom'));
    }
    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.addEventListener('input', (e) => {
        searchQuery = e.target.value || '';
        renderOfficialDecksUI();
      });
    }

    // Allow dropping files anywhere on the left panel even when on Official Decks tab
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

    switchSourceMode('official');
    renderOfficialDecksUI();
  }

  window.initPracticeSetsUI = bootOfficialDecks;
  window.renderOfficialDecksUI = renderOfficialDecksUI;
  window.switchSetupSourceMode = switchSourceMode;
  window.recordOfficialDeckProgress = recordOfficialDeckProgress;
  window.recordOfficialDeckPosition = recordOfficialDeckPosition;
  window.clearActivePracticeSet = () => {
    setActiveOfficialDeck(null);
    renderOfficialDecksUI();
  };
})();