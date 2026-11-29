'use strict';

/* -------------------------------------------------------------------
   12B. PER-SLIDE NOTES, FREEHAND INK ENGINE & PDF EXPORT
   ------------------------------------------------------------------- */
let saveNotesTimer = null;
function scheduleSaveNotes() {
  clearTimeout(saveNotesTimer);
  saveNotesTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.NOTES, JSON.stringify(state.notes));
    } catch (e) {
      showToast('Note storage full - export to PDF to keep notes.');
    }
  }, 250);
}

function getCurrentQuestion() {
  return state.deck[state.currentIndex] || null;
}

function getNoteForQuestion(q, create = false) {
  if (!q || !q.noteId) return null;
  if (!state.notes[q.noteId] && create) {
    state.notes[q.noteId] = { text: '', strokes: [] };
  }
  return state.notes[q.noteId] || null;
}

function hasSlideNote(q) {
  const n = getNoteForQuestion(q, false);
  if (!n) return false;
  return Boolean((n.text && n.text.trim().length > 0) || (n.strokes && n.strokes.length > 0));
}

function pruneEmptyNote(q) {
  if (!q || !q.noteId) return;
  const n = state.notes[q.noteId];
  if (n && (!n.text || !n.text.trim()) && (!n.strokes || n.strokes.length === 0)) {
    delete state.notes[q.noteId];
  }
}

function autoResizeNoteInput() {
  el.slideNoteInput.style.height = 'auto';
  el.slideNoteInput.style.height = Math.max(44, el.slideNoteInput.scrollHeight) + 'px';
}

function updateAnnotateDockBadge() {
  const q = getCurrentQuestion();
  const hasNote = hasSlideNote(q);
  el.btnToggleAnnotate.classList.toggle('note-active', state.annotate.open || hasNote);
}

function syncSlideNoteUI(forceOpenTextBox = false) {
  const q = getCurrentQuestion();
  const n = getNoteForQuestion(q, false);
  const text = n ? (n.text || '') : '';
  el.slideNoteInput.value = text;

  const showBox = forceOpenTextBox || text.trim().length > 0;
  el.slideNoteBox.classList.toggle('hidden', !showBox);
  if (showBox) autoResizeNoteInput();
  updateAnnotateDockBadge();
}

function getEraserDiameterPx() {
  return (state.annotate.size || 4) * 5;
}

function hideEraserCursor() {
  if (el.eraserCursor) el.eraserCursor.classList.add('hidden');
}

function updateEraserCursorPosition(e) {
  if (!el.eraserCursor) return;
  const active = state.isPresenting && state.annotate.open && state.annotate.tool === 'eraser';
  if (!active) {
    hideEraserCursor();
    return;
  }
  const d = getEraserDiameterPx();
  el.eraserCursor.style.width = `${d}px`;
  el.eraserCursor.style.height = `${d}px`;
  if (e && typeof e.clientX === 'number' && typeof e.clientY === 'number') {
    el.eraserCursor.style.left = `${e.clientX}px`;
    el.eraserCursor.style.top = `${e.clientY}px`;
  }
  el.eraserCursor.classList.remove('hidden');
}

function updateInkCanvasMode() {
  const drawingTools = state.annotate.open && (state.annotate.tool === 'pen' || state.annotate.tool === 'highlighter');
  const erasingTool = state.annotate.open && state.annotate.tool === 'eraser';
  el.inkCanvas.classList.toggle('is-drawing', drawingTools);
  el.inkCanvas.classList.toggle('is-erasing', erasingTool);

  if (el.eraserCursor) {
    const d = getEraserDiameterPx();
    el.eraserCursor.style.width = `${d}px`;
    el.eraserCursor.style.height = `${d}px`;
    if (!erasingTool) hideEraserCursor();
  }

  el.annotateBar.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tool === state.annotate.tool);
  });
  el.annotateBar.querySelectorAll('.ink-swatch').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.ink.toLowerCase() === state.annotate.color.toLowerCase());
  });
  el.annotateBar.querySelectorAll('.size-btn').forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.size) === state.annotate.size);
  });
}

function getPdfGuideMetrics() {
  const canvasW = Math.max(320, Math.round(el.slideCanvas.offsetWidth || window.innerWidth || 1280));
  const availH = Math.max(200, Math.round((window.innerHeight || 720) - 86));
  let guideW = canvasW;
  let guideH = Math.round((guideW * 9) / 16);
  if (guideH > availH) {
    guideH = availH;
    guideW = Math.round((guideH * 16) / 9);
  }
  return { guideW, guideH, canvasW };
}

function updatePdfGuideBox() {
  if (!state.isPresenting) {
    el.pdfGuideBox.classList.add('hidden');
    return;
  }
  const { guideW, guideH } = getPdfGuideMetrics();
  el.slideCanvas.style.setProperty('--pdf-guide-w', `${guideW}px`);
  el.slideCanvas.style.setProperty('--pdf-guide-h', `${guideH}px`);
  el.pdfGuideBox.style.width = `${guideW}px`;
  el.pdfGuideBox.style.height = `${guideH}px`;

  const showGuide = state.annotate.open && !state.uiHidden;
  el.pdfGuideBox.classList.toggle('hidden', !showGuide);
}

function setAnnotateOpen(open) {
  state.annotate.open = Boolean(open);
  el.annotateBar.classList.toggle('hidden', !state.annotate.open || state.uiHidden);
  if (state.annotate.open && state.annotate.tool === 'cursor') {
    state.annotate.tool = 'pen';
  }
  updateInkCanvasMode();
  updateAnnotateDockBadge();
  updatePdfGuideBox();
  if (state.isPresenting) {
    requestAnimationFrame(() => resizeAndRedrawInk());
  }
}

function drawSingleStroke(ctx, stroke, scaleX) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  let width = (stroke.size || 4) * scaleX;
  if (stroke.tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.globalAlpha = 1;
    width = (stroke.size || 4) * 5 * scaleX;
  } else if (stroke.tool === 'highlighter') {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color || '#FFD600';
    ctx.fillStyle = stroke.color || '#FFD600';
    ctx.globalAlpha = 0.34;
    width = (stroke.size || 4) * 4.5 * scaleX;
  } else {
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color || '#D90429';
    ctx.fillStyle = stroke.color || '#D90429';
    ctx.globalAlpha = 1;
  }

  ctx.lineWidth = width;

  if (pts.length === 1) {
    ctx.beginPath();
    ctx.arc(pts[0][0] * scaleX, pts[0][1] * scaleX, width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  ctx.moveTo(pts[0][0] * scaleX, pts[0][1] * scaleX);
  for (let i = 1; i < pts.length - 1; i++) {
    const xc = ((pts[i][0] + pts[i + 1][0]) * 0.5) * scaleX;
    const yc = ((pts[i][1] + pts[i + 1][1]) * 0.5) * scaleX;
    ctx.quadraticCurveTo(pts[i][0] * scaleX, pts[i][1] * scaleX, xc, yc);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0] * scaleX, last[1] * scaleX);
  ctx.stroke();
  ctx.restore();
}

function renderStrokesToCtx(ctx, strokes, targetWidth, targetHeight, guideWidth = targetWidth) {
  ctx.clearRect(0, 0, targetWidth, targetHeight);
  if (!strokes || strokes.length === 0) return;
  for (let i = 0; i < strokes.length; i++) {
    const st = strokes[i];
    const baseW = st.refMode === 'guide' ? guideWidth : targetWidth;
    const sx = st.refW ? (baseW / st.refW) : 1;
    drawSingleStroke(ctx, st, sx);
  }
}

function resizeAndRedrawInk() {
  if (!state.isPresenting) return;
  updatePdfGuideBox();
  const { guideW } = getPdfGuideMetrics();
  const w = Math.max(1, Math.round(el.slideCanvas.offsetWidth));
  const h = Math.max(1, Math.round(el.slideCanvas.offsetHeight));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (el.inkCanvas.width !== targetW || el.inkCanvas.height !== targetH) {
    el.inkCanvas.width = targetW;
    el.inkCanvas.height = targetH;
  }

  const ctx = el.inkCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const q = getCurrentQuestion();
  const note = getNoteForQuestion(q, false);
  const strokes = note ? note.strokes : [];
  renderStrokesToCtx(ctx, strokes, w, h, guideW);
  if (state.annotate.activeStroke) {
    const st = state.annotate.activeStroke;
    const baseW = st.refMode === 'guide' ? guideW : w;
    const sx = st.refW ? (baseW / st.refW) : 1;
    drawSingleStroke(ctx, st, sx);
  }
}
function undoLastStroke() {
  const q = getCurrentQuestion();
  const note = getNoteForQuestion(q, false);
  if (!note || !note.strokes || note.strokes.length === 0) {
    showToast('Nothing to undo on this slide.');
    return;
  }
  note.strokes.pop();
  pruneEmptyNote(q);
  scheduleSaveNotes();
  resizeAndRedrawInk();
  updateAnnotateDockBadge();
}

function clearCurrentSlideInk() {
  const q = getCurrentQuestion();
  const note = getNoteForQuestion(q, false);
  if (!note || !note.strokes || note.strokes.length === 0) return;
  note.strokes = [];
  pruneEmptyNote(q);
  scheduleSaveNotes();
  resizeAndRedrawInk();
  updateAnnotateDockBadge();
  showToast('Cleared drawings on this slide.');
}

function getPointerLocalCoords(e) {
  const rect = el.slideCanvas.getBoundingClientRect();
  return [
    Math.round((e.clientX - rect.left) * 10) / 10,
    Math.round((e.clientY - rect.top) * 10) / 10
  ];
}

function onInkPointerDown(e) {
  if (!state.annotate.open || state.annotate.tool === 'cursor') return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;

  e.preventDefault();
  const q = getCurrentQuestion();
  if (!q) return;

  state.annotate.drawing = true;
  state.annotate.pointerId = e.pointerId;
  el.inkCanvas.setPointerCapture(e.pointerId);

  const { guideW, guideH } = getPdfGuideMetrics();
  const pt = getPointerLocalCoords(e);
  state.annotate.activeStroke = {
    tool: state.annotate.tool,
    color: state.annotate.color,
    size: state.annotate.size,
    refW: guideW,
    refH: guideH,
    refMode: 'guide',
    refVw: (window.innerWidth || 1280) / 100,
    refVh: (window.innerHeight || 720) / 100,
    points: [pt]
  };
  resizeAndRedrawInk();
}

function onInkPointerMove(e) {
  if (!state.annotate.drawing || state.annotate.pointerId !== e.pointerId || !state.annotate.activeStroke) return;
  e.preventDefault();
  const pt = getPointerLocalCoords(e);
  const pts = state.annotate.activeStroke.points;
  const prev = pts[pts.length - 1];
  const dx = pt[0] - prev[0];
  const dy = pt[1] - prev[1];
  if (dx * dx + dy * dy < 2.25) return;
  pts.push(pt);
  resizeAndRedrawInk();
}

function finishInkStroke(e) {
  if (!state.annotate.drawing || (e && state.annotate.pointerId !== e.pointerId)) return;
  const stroke = state.annotate.activeStroke;
  state.annotate.drawing = false;
  state.annotate.activeStroke = null;
  state.annotate.pointerId = null;

  if (stroke && stroke.points.length > 0) {
    const q = getCurrentQuestion();
    const note = getNoteForQuestion(q, true);
    if (note) {
      note.strokes.push(stroke);
      scheduleSaveNotes();
      updateAnnotateDockBadge();
    }
  }
  resizeAndRedrawInk();
}

/* --- PDF EXPORT --- */
function getExportSourceDeck() {
  if (state.isPresenting && state.deck.length > 0) return state.deck;
  return state.questions;
}

function openExportModal() {
  const deck = getExportSourceDeck();
  if (deck.length === 0) {
    showToast('Add at least one question before exporting.');
    return;
  }
  const annotatedCount = deck.filter((q) => hasSlideNote(q)).length;
  el.lblExportAll.textContent = `All slides (${deck.length})`;
  el.lblExportAnnotated.textContent = `Only slides with notes or drawings (${annotatedCount})`;
  el.rowExportCurrent.classList.toggle('hidden', !state.isPresenting);

  if (!state.isPresenting) {
    const curRadio = el.exportModal.querySelector('input[name="exportScope"][value="current"]');
    if (curRadio && curRadio.checked) {
      el.exportModal.querySelector('input[name="exportScope"][value="all"]').checked = true;
    }
  }
  el.exportModal.classList.remove('hidden');
}

function closeExportModal() {
  el.exportModal.classList.add('hidden');
}

function renderStrokesToDataUrl(strokes, stageW, stageH, canvasRefW = stageW) {
  const dpr = 2;
  const off = document.createElement('canvas');
  off.width = Math.max(1, Math.round(stageW * dpr));
  off.height = Math.max(1, Math.round(stageH * dpr));
  const ctx = off.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderStrokesToCtx(ctx, strokes, canvasRefW, stageH, stageW);
  return off.toDataURL('image/png');
}

async function exportSlidesToPdf() {
  const deck = getExportSourceDeck();
  const scope = el.exportModal.querySelector('input[name="exportScope"]:checked')?.value || 'all';
  const includeAnswers = el.chkExportAnswers.checked;
  const includeExplanations = el.chkExportExplanations.checked;
  const includeNotes = el.chkExportNotes.checked;
  const includePageNumbers = el.chkExportPageNumbers.checked;

  let items = deck.map((q, idx) => ({ q, idx }));
  if (scope === 'current' && state.isPresenting) {
    items = [{ q: deck[state.currentIndex], idx: state.currentIndex }];
  } else if (scope === 'annotated') {
    items = items.filter((item) => hasSlideNote(item.q));
  }

  if (items.length === 0) {
    showToast('No slides match the selected export filter.');
    return;
  }

  const root = el.printExportRoot;
  root.innerHTML = '';

  const liveMetrics = getPdfGuideMetrics();
  const liveVw = (window.innerWidth || 1280) / 100;
  const liveVh = (window.innerHeight || 720) / 100;
  root.style.setProperty('--p-vw', `${liveVw}px`);
  root.style.setProperty('--p-vh', `${liveVh}px`);
  root.classList.add('is-measuring');

  const PDF_W = 1280;
  const PDF_H = 720;
  const decodePromises = [];

  items.forEach(({ q, idx }) => {
    const note = getNoteForQuestion(q, false);
    const strokes = (includeNotes && note && note.strokes) ? note.strokes : [];
    const noteText = (includeNotes && note && note.text) ? note.text.trim() : '';

    const guideStroke = strokes.find((st) => st.refMode === 'guide' && st.refW);
    const stageW = guideStroke ? guideStroke.refW : liveMetrics.guideW;
    const baseH = guideStroke && guideStroke.refH ? guideStroke.refH : Math.round((stageW * 9) / 16);

    const page = document.createElement('div');
    page.className = 'print-page';

    const stage = document.createElement('div');
    stage.className = 'print-stage' + (state.settings.frameStyle === 'brutalist' ? ' mode-brutalist' : '');
    stage.style.width = `${stageW}px`;
    if (guideStroke && guideStroke.refVw && guideStroke.refVh) {
      stage.style.setProperty('--p-vw', `${guideStroke.refVw}px`);
      stage.style.setProperty('--p-vh', `${guideStroke.refVh}px`);
    }

    // Banner (flush with very left edge)
    const bannerRow = document.createElement('div');
    bannerRow.className = 'slide-banner-row';
    const banner = document.createElement('div');
    banner.className = 'slide-banner';
    banner.textContent = getEffectiveBannerTitle(q);
    bannerRow.appendChild(banner);
    stage.appendChild(bannerRow);

    // Content
    const contentBox = document.createElement('div');
    contentBox.className = 'slide-content';

    const displayNum = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
    const qDiv = document.createElement('div');
    qDiv.className = 'slide-question';
    qDiv.textContent = `${displayNum}. ${q.question}`;
    contentBox.appendChild(qDiv);

    const choicesDiv = document.createElement('div');
    choicesDiv.className = 'slide-choices';
    q.choices.forEach((choice) => {
      const row = document.createElement('div');
      row.className = 'choice-row';
      if (includeAnswers && q.answer && choice.letter === q.answer) {
        row.classList.add('is-correct');
      }
      const lSpan = document.createElement('span');
      lSpan.className = 'choice-letter';
      lSpan.textContent = `${choice.letter}.`;
      const tSpan = document.createElement('span');
      tSpan.className = 'choice-text';
      tSpan.textContent = choice.text;
      row.appendChild(lSpan);
      row.appendChild(tSpan);
      choicesDiv.appendChild(row);
    });
    contentBox.appendChild(choicesDiv);

    if (includeExplanations && q.explanation && q.explanation.trim().length > 0) {
      const expBox = document.createElement('div');
      expBox.className = 'explanation-box';
      const expHead = document.createElement('div');
      expHead.className = 'explanation-header';
      expHead.textContent = 'EXPLANATION';
      const expP = document.createElement('p');
      expP.className = 'explanation-text';
      expP.textContent = q.explanation;
      expBox.appendChild(expHead);
      expBox.appendChild(expP);
      contentBox.appendChild(expBox);
    }

    if (noteText.length > 0) {
      const nBox = document.createElement('div');
      nBox.className = 'slide-note-box';
      const nHead = document.createElement('div');
      nHead.className = 'slide-note-header';
      const nBadge = document.createElement('span');
      nBadge.className = 'slide-note-badge';
      nBadge.textContent = 'SLIDE NOTE';
      nHead.appendChild(nBadge);
      const nP = document.createElement('p');
      nP.className = 'print-note-text';
      nP.textContent = noteText;
      nBox.appendChild(nHead);
      nBox.appendChild(nP);
      contentBox.appendChild(nBox);
    }

    stage.appendChild(contentBox);
    page.appendChild(stage);

    if (includePageNumbers) {
      const footer = document.createElement('div');
      footer.className = 'print-page-footer';
      footer.textContent = `${idx + 1} / ${deck.length}`;
      page.appendChild(footer);
    }

    root.appendChild(page);

    // Check ink extents so strokes slightly outside guidelines still fit cleanly
    let maxInkX = stageW;
    let maxInkY = baseH;
    strokes.forEach((st) => {
      const baseW = st.refMode === 'guide' ? stageW : liveMetrics.canvasW;
      const sx = st.refW ? (baseW / st.refW) : 1;
      st.points.forEach((pt) => {
        const px = pt[0] * sx + 16;
        const py = pt[1] * sx + 16;
        if (px > maxInkX) maxInkX = px;
        if (py > maxInkY) maxInkY = py;
      });
    });

    const neededW = Math.max(stageW, Math.ceil(maxInkX));
    const neededH = Math.max(baseH, Math.ceil(stage.scrollHeight) + 16, Math.ceil(maxInkY));
    stage.style.width = `${neededW}px`;
    stage.style.height = `${neededH}px`;

    if (strokes.length > 0) {
      const img = document.createElement('img');
      img.className = 'print-ink-img';
      img.alt = '';
      img.src = renderStrokesToDataUrl(strokes, stageW, neededH, liveMetrics.canvasW);
      img.style.width = `${stageW}px`;
      img.style.height = `${neededH}px`;
      if (img.decode) {
        decodePromises.push(img.decode().catch(() => {}));
      }
      stage.appendChild(img);
    }

    // Scale uniformly anchored at top-left (0, 0) so banner stays flush with left edge
    const scale = Math.min(PDF_W / neededW, PDF_H / neededH);
    stage.style.transform = `scale(${scale})`;
  });

  await Promise.all(decodePromises);

  root.classList.remove('is-measuring');
  closeExportModal();

  requestAnimationFrame(() => {
    window.print();
  });
}
function initAnnotationsAndExport() {
  // Dock & Setup buttons
  el.btnToggleAnnotate.addEventListener('click', () => setAnnotateOpen(!state.annotate.open));
  el.btnExportPdf.addEventListener('click', openExportModal);
  el.btnExportPdfSetup.addEventListener('click', openExportModal);

  // Annotation toolbar controls
  el.annotateBar.querySelectorAll('.tool-btn[data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.annotate.tool = btn.dataset.tool;
      updateInkCanvasMode();
    });
  });

  el.annotateBar.querySelectorAll('.ink-swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.annotate.color = btn.dataset.ink;
      if (state.annotate.tool === 'eraser' || state.annotate.tool === 'cursor') {
        state.annotate.tool = 'pen';
      }
      updateInkCanvasMode();
    });
  });

  el.annotateBar.querySelectorAll('.size-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.annotate.size = Number(btn.dataset.size);
      updateInkCanvasMode();
    });
  });

  el.btnToggleTextNote.addEventListener('click', () => {
    const isHidden = el.slideNoteBox.classList.contains('hidden');
    if (isHidden) {
      state.annotate.tool = 'cursor';
      updateInkCanvasMode();
      syncSlideNoteUI(true);
      el.slideNoteInput.focus();
      ensureExplanationVisible();
    } else {
      const q = getCurrentQuestion();
      const n = getNoteForQuestion(q, false);
      if (!n || !n.text || !n.text.trim()) {
        el.slideNoteBox.classList.add('hidden');
      } else {
        el.slideNoteInput.focus();
      }
    }
    requestAnimationFrame(() => resizeAndRedrawInk());
  });

  el.btnUndoInk.addEventListener('click', undoLastStroke);
  el.btnClearInk.addEventListener('click', clearCurrentSlideInk);
  el.btnCloseAnnotate.addEventListener('click', () => setAnnotateOpen(false));

  // Typed slide note events
  el.slideNoteInput.addEventListener('input', () => {
    const q = getCurrentQuestion();
    if (!q) return;
    const val = el.slideNoteInput.value;
    if (val.trim().length > 0) {
      const note = getNoteForQuestion(q, true);
      note.text = val;
    } else {
      const note = getNoteForQuestion(q, false);
      if (note) note.text = '';
      pruneEmptyNote(q);
    }
    autoResizeNoteInput();
    scheduleSaveNotes();
    updateAnnotateDockBadge();
    requestAnimationFrame(() => resizeAndRedrawInk());
  });

  el.btnClearSlideNoteText.addEventListener('click', () => {
    const q = getCurrentQuestion();
    if (!q) return;
    el.slideNoteInput.value = '';
    const note = getNoteForQuestion(q, false);
    if (note) note.text = '';
    pruneEmptyNote(q);
    el.slideNoteBox.classList.add('hidden');
    scheduleSaveNotes();
    updateAnnotateDockBadge();
    requestAnimationFrame(() => resizeAndRedrawInk());
  });

  // Ink canvas pointer events
  el.inkCanvas.addEventListener('pointerdown', onInkPointerDown);
  el.inkCanvas.addEventListener('pointermove', onInkPointerMove);
  el.inkCanvas.addEventListener('pointerup', finishInkStroke);
  el.inkCanvas.addEventListener('pointercancel', finishInkStroke);
  el.inkCanvas.addEventListener('pointerenter', updateEraserCursorPosition);
  el.inkCanvas.addEventListener('pointermove', updateEraserCursorPosition);
  el.inkCanvas.addEventListener('pointerdown', updateEraserCursorPosition);
  el.inkCanvas.addEventListener('pointerleave', hideEraserCursor);
  el.inkCanvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'mouse') hideEraserCursor();
  });
  el.inkCanvas.addEventListener('pointercancel', hideEraserCursor);

  // Keep ink crisp on slide/window resize
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => {
      if (state.isPresenting) resizeAndRedrawInk();
    });
    ro.observe(el.slideCanvas);
  }
  window.addEventListener('resize', () => {
    if (state.isPresenting) resizeAndRedrawInk();
  });

  // Export modal events
  el.btnCloseExport.addEventListener('click', closeExportModal);
  el.exportModal.addEventListener('click', (e) => {
    if (e.target === el.exportModal) closeExportModal();
  });
  el.btnConfirmExportPdf.addEventListener('click', exportSlidesToPdf);

  el.btnClearAllNotes.addEventListener('click', () => {
    if (Object.keys(state.notes).length === 0) {
      showToast('No saved notes to clear.');
      return;
    }
    if (!window.confirm('Clear all saved drawings and typed notes across all slides?')) return;
    state.notes = {};
    try {
      localStorage.removeItem(STORAGE_KEYS.NOTES);
    } catch (e) { /* ignore */ }
    if (state.isPresenting) {
      syncSlideNoteUI();
      resizeAndRedrawInk();
    }
    closeExportModal();
    showToast('All saved slide notes cleared.');
  });

  window.addEventListener('afterprint', () => {
    el.printExportRoot.innerHTML = '';
  });
}
