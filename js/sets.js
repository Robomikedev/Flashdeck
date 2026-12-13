'use strict';

/* -------------------------------------------------------------------
   BUILT-IN PRACTICE SETS LOADER (sets/manifest.js -> sets/*)
   ------------------------------------------------------------------- */
(function initPracticeSetsLibrary() {
  let activeCategory = 'All';
  let activeSetId = null;
  let searchQuery = '';
  let loadingSetId = null;

  function getSetsList() {
    return Array.isArray(window.FLASHDECK_SETS) ? window.FLASHDECK_SETS : [];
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

  async function loadPracticeSet(item) {
    if (!item || loadingSetId) return;
    loadingSetId = item.id;
    renderPracticeSets();

    const url = `sets/${encodeRelativePath(item.path)}`;
    try {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const file = new File([blob], item.file, {
        type: blob.type || getMimeForExt(item.ext),
        lastModified: Date.now()
      });
      await readTxtFiles([file]);
      activeSetId = item.id;
    } catch (err) {
      if (window.location && window.location.protocol === 'file:') {
        showToast('Open via your live URL (GitHub/Cloudflare) or local server to auto-load sets — file:// blocks fetch.');
      } else {
        if (typeof reportError === 'function') reportError('practice_set_load', err);
        showToast(`Could not load "${item.title}". Check connection and try again.`);
      }
    } finally {
      loadingSetId = null;
      renderPracticeSets();
    }
  }

  function renderCategoryChips(allSets) {
    if (!el.practiceSetsCats) return;
    const cats = Array.from(new Set(allSets.map((s) => s.category || 'General')));
    if (cats.length <= 1) {
      el.practiceSetsCats.classList.add('hidden');
      el.practiceSetsCats.innerHTML = '';
      activeCategory = 'All';
      return;
    }

    el.practiceSetsCats.classList.remove('hidden');
    el.practiceSetsCats.innerHTML = '';
    ['All', ...cats].forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sets-cat-chip' + (activeCategory === cat ? ' active' : '');
      btn.textContent = cat;
      btn.addEventListener('click', () => {
        activeCategory = cat;
        renderPracticeSets();
      });
      el.practiceSetsCats.appendChild(btn);
    });
  }

  function renderPracticeSets() {
    if (!el.practiceSetsList) return;
    const allSets = getSetsList();

    if (el.practiceSetsCount) {
      el.practiceSetsCount.textContent = String(allSets.length);
    }
    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.classList.toggle('hidden', allSets.length <= 4);
    }

    renderCategoryChips(allSets);

    const q = searchQuery.trim().toLowerCase();
    const filtered = allSets.filter((item) => {
      const cat = item.category || 'General';
      if (activeCategory !== 'All' && cat !== activeCategory) return false;
      if (!q) return true;
      return (
        String(item.title || '').toLowerCase().includes(q) ||
        String(item.category || '').toLowerCase().includes(q) ||
        String(item.ext || '').toLowerCase().includes(q)
      );
    });

    el.practiceSetsList.innerHTML = '';

    if (allSets.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'practice-sets-empty';
      empty.textContent = 'No practice sets yet. Add .apkg, .csv, or .txt files into sets/ and run scripts/sync-sets.ps1.';
      el.practiceSetsList.appendChild(empty);
      return;
    }

    if (filtered.length === 0) {
      const none = document.createElement('div');
      none.className = 'practice-sets-empty';
      none.textContent = 'No matching practice sets.';
      el.practiceSetsList.appendChild(none);
      return;
    }

    const showCatBadge = new Set(allSets.map((s) => s.category || 'General')).size > 1;

    filtered.forEach((item) => {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'practice-set-item' + (activeSetId === item.id ? ' active' : '');
      row.disabled = Boolean(loadingSetId);

      const info = document.createElement('span');
      info.className = 'practice-set-info';

      const title = document.createElement('span');
      title.className = 'practice-set-title';
      title.textContent = item.title || item.file;

      const meta = document.createElement('span');
      meta.className = 'practice-set-meta';
      const metaParts = [];
      if (showCatBadge && item.category) metaParts.push(item.category);
      if (item.ext) metaParts.push(item.ext);
      if (item.size) metaParts.push(item.size);
      meta.textContent = metaParts.join(' \u00B7 ');

      info.appendChild(title);
      info.appendChild(meta);

      const action = document.createElement('span');
      action.className = 'practice-set-action';
      action.textContent = loadingSetId === item.id
        ? 'Loading...'
        : (activeSetId === item.id ? 'Loaded' : 'Load');

      row.appendChild(info);
      row.appendChild(action);

      row.addEventListener('click', () => loadPracticeSet(item));
      el.practiceSetsList.appendChild(row);
    });
  }

  function bootPracticeSets() {
    if (el.practiceSetsSearch) {
      el.practiceSetsSearch.addEventListener('input', (e) => {
        searchQuery = e.target.value || '';
        renderPracticeSets();
      });
    }
    renderPracticeSets();
  }

  window.initPracticeSetsUI = bootPracticeSets;
  window.clearActivePracticeSet = () => {
    activeSetId = null;
    renderPracticeSets();
  };
})();