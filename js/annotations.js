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

let _inkHasPixels = false;

function resizeAndRedrawInk() {
  if (!state.isPresenting) return;
  const q = getCurrentQuestion();
  const note = getNoteForQuestion(q, false);
  const strokes = note ? note.strokes : [];
  const hasInk = (strokes && strokes.length > 0) || Boolean(state.annotate.activeStroke);

  if (!state.annotate.open && !hasInk) {
    if (el.pdfGuideBox) el.pdfGuideBox.classList.add('hidden');
    if (_inkHasPixels && el.inkCanvas.width > 0 && el.inkCanvas.height > 0) {
      const ctx = el.inkCanvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, el.inkCanvas.width, el.inkCanvas.height);
      _inkHasPixels = false;
    }
    return;
  }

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

  renderStrokesToCtx(ctx, strokes, w, h, guideW);
  if (state.annotate.activeStroke) {
    const st = state.annotate.activeStroke;
    const baseW = st.refMode === 'guide' ? guideW : w;
    const sx = st.refW ? (baseW / st.refW) : 1;
    drawSingleStroke(ctx, st, sx);
  }
  _inkHasPixels = hasInk;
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

/* --- PDF EXPORT (MOBILE DIRECT 16:9 PDF + DESKTOP PRINT) --- */
let exportMode = 'print';
let exportModeManual = false;
let isExportingPdf = false;

function isMobileExportDevice() {
  return (
    (window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches) ||
    /Android|iPhone|iPad|iPod|Mobile|Opera Mini|IEMobile/i.test(navigator.userAgent || '')
  );
}

const EXPORT_PREFS_KEY = 'flashdeck_export_prefs_v1';

function saveExportPrefs() {
  try {
    const scopeEl = el.exportModal ? el.exportModal.querySelector('input[name="exportScope"]:checked') : null;
    const prefs = {
      mode: exportMode,
      modeManual: Boolean(exportModeManual),
      scope: scopeEl ? scopeEl.value : 'all',
      includeAnswers: el.chkExportAnswers ? Boolean(el.chkExportAnswers.checked) : true,
      includeExplanations: el.chkExportExplanations ? Boolean(el.chkExportExplanations.checked) : true,
      includeNotes: el.chkExportNotes ? Boolean(el.chkExportNotes.checked) : true,
      includePageNumbers: el.chkExportPageNumbers ? Boolean(el.chkExportPageNumbers.checked) : true,
      pptxAnimate: el.chkExportPptxAnimate ? Boolean(el.chkExportPptxAnimate.checked) : true,
      pptxMatchTheme: el.chkExportPptxTheme ? Boolean(el.chkExportPptxTheme.checked) : true
    };
    localStorage.setItem(EXPORT_PREFS_KEY, JSON.stringify(prefs));
  } catch (_) {}
}

function loadExportPrefs() {
  try {
    const raw = localStorage.getItem(EXPORT_PREFS_KEY);
    if (!raw) return;
    const prefs = JSON.parse(raw);
    if (!prefs || typeof prefs !== 'object') return;
    if (prefs.mode === 'direct' || prefs.mode === 'print' || prefs.mode === 'pptx') {
      exportMode = prefs.mode;
      exportModeManual = Boolean(prefs.modeManual !== false);
    }
    if (el.exportModal && (prefs.scope === 'all' || prefs.scope === 'annotated' || prefs.scope === 'current')) {
      const r = el.exportModal.querySelector(`input[name="exportScope"][value="${prefs.scope}"]`);
      if (r) r.checked = true;
    }
    if (el.chkExportAnswers && typeof prefs.includeAnswers === 'boolean') el.chkExportAnswers.checked = prefs.includeAnswers;
    if (el.chkExportExplanations && typeof prefs.includeExplanations === 'boolean') el.chkExportExplanations.checked = prefs.includeExplanations;
    if (el.chkExportNotes && typeof prefs.includeNotes === 'boolean') el.chkExportNotes.checked = prefs.includeNotes;
    if (el.chkExportPageNumbers && typeof prefs.includePageNumbers === 'boolean') el.chkExportPageNumbers.checked = prefs.includePageNumbers;
    if (el.chkExportPptxAnimate && typeof prefs.pptxAnimate === 'boolean') el.chkExportPptxAnimate.checked = prefs.pptxAnimate;
    if (el.chkExportPptxTheme && typeof prefs.pptxMatchTheme === 'boolean') el.chkExportPptxTheme.checked = prefs.pptxMatchTheme;
    setExportMode(exportMode, false);
  } catch (_) {}
}
function syncPptxPairsToggleState() {
  const isPptx = exportMode === 'pptx';
  const ansChecked = Boolean(el.chkExportAnswers && el.chkExportAnswers.checked);
  if (el.rowExportPptxAnimate && el.chkExportPptxAnimate) {
    el.rowExportPptxAnimate.classList.toggle('hidden', !isPptx);
    el.chkExportPptxAnimate.disabled = !ansChecked;
    el.rowExportPptxAnimate.style.opacity = ansChecked ? '' : '0.5';
  }
  if (el.rowExportPptxTheme) {
    el.rowExportPptxTheme.classList.toggle('hidden', !isPptx);
  }
}

function setExportMode(mode, manual = false) {
  exportMode = (mode === 'direct' || mode === 'pptx') ? mode : 'print';
  if (manual) { exportModeManual = true; saveExportPrefs(); }
  if (el.btnExportModeDirect) {
    el.btnExportModeDirect.classList.toggle('active', exportMode === 'direct');
    el.btnExportModeDirect.setAttribute('aria-checked', String(exportMode === 'direct'));
  }
  if (el.btnExportModePrint) {
    el.btnExportModePrint.classList.toggle('active', exportMode === 'print');
    el.btnExportModePrint.setAttribute('aria-checked', String(exportMode === 'print'));
  }
  if (el.btnExportModePptx) {
    el.btnExportModePptx.classList.toggle('active', exportMode === 'pptx');
    el.btnExportModePptx.setAttribute('aria-checked', String(exportMode === 'pptx'));
  }
  if (el.exportModeHint) {
    if (exportMode === 'pptx') {
      el.exportModeHint.innerHTML = '1:1 editable <strong>16:9 .pptx</strong> matching Flashdeck&rsquo;s active theme. <strong>1 slide per question</strong> &mdash; click during presentation to <strong>Appear</strong> the green answer &amp; explanation.';
    } else if (exportMode === 'direct') {
      el.exportModeHint.innerHTML = 'Best for <strong>Mobile</strong> (also works on PC): downloads an exact <strong>16:9 widescreen .pdf</strong> directly.';
    } else {
      el.exportModeHint.innerHTML = 'Best for <strong>PC</strong>: exports crisp <strong>16:9 widescreen</strong> slides. Pick <strong>Save as PDF</strong> with <strong>Background graphics</strong> on.';
    }
  }
  syncPptxPairsToggleState();
  if (el.btnConfirmExportPdf && !isExportingPdf) {
    el.btnConfirmExportPdf.textContent = exportMode === 'pptx'
      ? 'EXPORT POWERPOINT (.PPTX)'
      : (exportMode === 'direct' ? 'EXPORT DIRECT PDF' : 'EXPORT PDF (PRINT)');
  }
}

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

  if (!exportModeManual) {
    setExportMode(isMobileExportDevice() ? 'direct' : 'print', false);
  } else {
    setExportMode(exportMode, false);
  }

  el.exportModal.classList.remove('hidden');
}

function closeExportModal() {
  if (isExportingPdf) return;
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

function traceRoundRect(ctx, x, y, w, h, tl, tr, br, bl) {
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  if (tr) ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  if (br) ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  if (bl) ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  if (tl) ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth) {
  const paragraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
  const lines = [];
  let maxLineW = 0;

  for (let p = 0; p < paragraphs.length; p++) {
    const para = paragraphs[p];
    if (!para) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';

    for (let w = 0; w < words.length; w++) {
      const word = words[w];
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          maxLineW = Math.max(maxLineW, ctx.measureText(current).width);
          current = '';
        }
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          // Break oversized token cleanly
          let chunk = '';
          for (let c = 0; c < word.length; c++) {
            const next = chunk + word[c];
            if (ctx.measureText(next).width > maxWidth && chunk) {
              lines.push(chunk);
              maxLineW = Math.max(maxLineW, ctx.measureText(chunk).width);
              chunk = word[c];
            } else {
              chunk = next;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) {
      lines.push(current);
      maxLineW = Math.max(maxLineW, ctx.measureText(current).width);
    }
  }

  return { lines, maxLineW };
}

function renderSlideToJpegBytes(pageCanvas, inkCanvas, item, deckLen, opts, imgMap = null) {
  const { q, idx } = item;
  const LOGICAL_W = 1280;
  const LOGICAL_H = 720;
  const SCALE = 1.25; // 1600 x 900 crisp 16:9 bitmap
  const PX_W = Math.round(LOGICAL_W * SCALE);
  const PX_H = Math.round(LOGICAL_H * SCALE);

  if (pageCanvas.width !== PX_W || pageCanvas.height !== PX_H) {
    pageCanvas.width = PX_W;
    pageCanvas.height = PX_H;
  }
  if (inkCanvas.width !== PX_W || inkCanvas.height !== PX_H) {
    inkCanvas.width = PX_W;
    inkCanvas.height = PX_H;
  }

  const ctx = pageCanvas.getContext('2d');
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, LOGICAL_W, LOGICAL_H);

  const fontSlide = "'Inter', Arial, Helvetica, sans-serif";
  const fontUi = "'Space Grotesk', 'Inter', Arial, sans-serif";
  const fontMono = "'JetBrains Mono', Consolas, monospace";
  const userScale = (state.settings.fontScale || 100) / 100;

  const note = getNoteForQuestion(q, false);
  const strokes = (opts.includeNotes && note && note.strokes) ? note.strokes : [];
  const noteText = (opts.includeNotes && note && note.text) ? note.text.trim() : '';
  const expText = (opts.includeExplanations && q.explanation) ? q.explanation.trim() : '';

  const bannerTitle = getEffectiveBannerTitle(q).toUpperCase();
  const displayNum = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
  const questionFull = `${displayNum}. ${q.question}`;

  // Draw or measure mixed text + [[IMG:...]] / [[IMG_STACK:...]] blocks
  function layoutRichBlock(text, x, startY, maxW, fontSpec, lineH, color, maxImgH, doDraw) {
    const tokens = parseRichTokens(text);
    let curY = startY;
    let maxUsedW = 0;

    for (let t = 0; t < tokens.length; t++) {
      const tok = tokens[t];
      if (tok.type === 'text') {
        let val = tok.value;
        if (t > 0 && tokens[t - 1].type !== 'text') val = val.replace(/^\n+/, '');
        if (t < tokens.length - 1 && tokens[t + 1].type !== 'text') val = val.replace(/\n+$/, '');
        if (!val) continue;

        ctx.font = fontSpec;
        const printableVal = typeof formatMathForPlainText === 'function' ? formatMathForPlainText(val) : val;
        const wrapped = wrapCanvasText(ctx, printableVal, maxW);
        maxUsedW = Math.max(maxUsedW, wrapped.maxLineW);
        if (doDraw) {
          ctx.fillStyle = color;
          ctx.textBaseline = 'top';
          ctx.textAlign = 'left';
          for (let ln = 0; ln < wrapped.lines.length; ln++) {
            ctx.fillText(wrapped.lines[ln], x, curY + ln * lineH);
          }
        }
        curY += wrapped.lines.length * lineH;
      } else {
        const baseKey = tok.type === 'stack' ? tok.base : tok.src;
        const ovKey = tok.type === 'stack' ? tok.overlay : '';
        const baseImg = imgMap ? imgMap.get(baseKey) : null;
        const ovImg = (ovKey && imgMap) ? imgMap.get(ovKey) : null;

        if (baseImg && baseImg.naturalWidth > 0 && baseImg.naturalHeight > 0) {
          if (curY > startY) curY += 6;
          const imgScale = Math.min(1, maxW / baseImg.naturalWidth, maxImgH / baseImg.naturalHeight);
          const dw = Math.round(baseImg.naturalWidth * imgScale);
          const dh = Math.round(baseImg.naturalHeight * imgScale);
          maxUsedW = Math.max(maxUsedW, dw);

          if (doDraw) {
            ctx.drawImage(baseImg, x, curY, dw, dh);
            if (ovImg && ovImg.naturalWidth > 0) {
              ctx.drawImage(ovImg, x, curY, dw, dh);
            }
          }
          curY += dh + 8;
        }
      }
    }

    return { height: Math.max(lineH, curY - startY), maxW: maxUsedW };
  }

  function layoutContent(fitScale, doDraw) {
    const s = userScale * fitScale;
    const bannerY = Math.round(18 * fitScale);
    const bannerFont = Math.round(24 * fitScale);
    const bannerPadL = Math.round(22 * fitScale);
    const bannerPadR = Math.round(28 * fitScale);
    const bannerPadV = Math.round(8 * fitScale);

    ctx.font = `800 ${bannerFont}px ${fontSlide}`;
    const bannerTextW = Math.min(ctx.measureText(bannerTitle).width, LOGICAL_W * 0.78);
    const bannerW = Math.round(bannerPadL + bannerTextW + bannerPadR);
    const bannerH = Math.round(bannerFont * 1.18 + bannerPadV * 2);

    if (doDraw) {
      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.22)';
      ctx.shadowBlur = 10 * fitScale;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 4 * fitScale;
      ctx.fillStyle = state.settings.bannerColor || '#FF5200';
      traceRoundRect(ctx, 0, bannerY, bannerW, bannerH, 0, bannerH / 2, bannerH / 2, 0);
      ctx.fill();
      ctx.restore();

      if (state.settings.frameStyle === 'brutalist') {
        ctx.save();
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 3 * fitScale;
        traceRoundRect(ctx, -2, bannerY, bannerW + 2, bannerH, 0, bannerH / 2, bannerH / 2, 0);
        ctx.stroke();
        ctx.restore();
      }

      ctx.fillStyle = getContrastTextColor(state.settings.bannerColor || '#FF5200');
      ctx.font = `800 ${bannerFont}px ${fontSlide}`;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(bannerTitle, bannerPadL, bannerY + bannerH / 2 + 1, LOGICAL_W * 0.78);
    }

    const padX = Math.round(52 * fitScale);
    const contentW = LOGICAL_W - padX * 2;
    let y = bannerY + bannerH + Math.round(22 * fitScale);

    // Question (text + images)
    const qFont = Math.round(26 * s);
    const qLineH = Math.round(qFont * 1.36);
    const qRes = layoutRichBlock(
      questionFull,
      padX,
      y,
      contentW,
      `500 ${qFont}px ${fontSlide}`,
      qLineH,
      '#000000',
      Math.round(320 * fitScale),
      doDraw
    );
    y += qRes.height + Math.round(16 * fitScale);

    // Choices
    const cFont = Math.round(23 * s);
    const cLineH = Math.round(cFont * 1.32);
    const cIndent = Math.round(20 * fitScale);
    const cPadV = Math.round(5 * fitScale);
    const cPadL = Math.round(11 * fitScale);
    const cPadR = Math.round(14 * fitScale);
    const cGap = Math.round(7 * fitScale);
    const letterColW = Math.round(cFont * 1.85);
    const choiceTextMaxW = contentW - cIndent - cPadL - cPadR - letterColW;

    for (let i = 0; i < q.choices.length; i++) {
      const ch = q.choices[i];
      const measured = layoutRichBlock(
        ch.text,
        padX + cIndent + cPadL + letterColW,
        y + cPadV,
        choiceTextMaxW,
        `400 ${cFont}px ${fontSlide}`,
        cLineH,
        '#000000',
        Math.round(140 * fitScale),
        false
      );
      const boxH = measured.height + cPadV * 2;
      const boxW = Math.min(contentW - cIndent, cPadL + letterColW + measured.maxW + cPadR);
      const isCorrect = opts.includeAnswers && q.answer && ch.letter === q.answer;

      if (doDraw) {
        if (isCorrect) {
          ((rx, ry, rw, rh) => {
          const crRaw = state.settings.cornerRadius !== undefined ? Number(state.settings.cornerRadius) : 6;
          const baseR = Number.isFinite(crRaw) ? Math.min(14, Math.max(0, crRaw)) : 6;
          const r = Math.min(baseR * fitScale, rw / 2, rh / 2);
          ctx.beginPath();
          if (r > 0) {
            ctx.moveTo(rx + r, ry);
            ctx.lineTo(rx + rw - r, ry);
            ctx.quadraticCurveTo(rx + rw, ry, rx + rw, ry + r);
            ctx.lineTo(rx + rw, ry + rh - r);
            ctx.quadraticCurveTo(rx + rw, ry + rh, rx + rw - r, ry + rh);
            ctx.lineTo(rx + r, ry + rh);
            ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - r);
            ctx.lineTo(rx, ry + r);
            ctx.quadraticCurveTo(rx, ry, rx + r, ry);
          } else {
            ctx.rect(rx, ry, rw, rh);
          }
          ctx.closePath();
          ctx.fillStyle = '#E4F5EA';
          ctx.fill();
          ctx.strokeStyle = '#1E8E4E';
          const boxLw = state.settings.uiStyle === 'classic' ? 3.5 : 3;
          ctx.lineWidth = Math.max(2, boxLw * fitScale);
          ctx.stroke();
        })(padX + cIndent, y, boxW, boxH);
        }

        ctx.fillStyle = isCorrect ? '#146B3A' : '#000000';
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.font = `500 ${cFont}px ${fontSlide}`;
        ctx.fillText(`${ch.letter}.`, padX + cIndent + cPadL, y + cPadV);
        ctx.fillStyle = '#000000';

        layoutRichBlock(
          ch.text,
          padX + cIndent + cPadL + letterColW,
          y + cPadV,
          choiceTextMaxW,
          `400 ${cFont}px ${fontSlide}`,
          cLineH,
          '#000000',
          Math.round(140 * fitScale),
          true
        );
      }

      y += boxH + cGap;
    }

    // Direct Answer box (supports text & answer images)
    if (opts.includeAnswers && q.directAnswer) {
      const boxX = padX + cIndent;
      const boxW = Math.min(960, contentW - cIndent);
      const padH = Math.round(16 * fitScale);
      const padV = Math.round(12 * fitScale);
      const badgeFont = Math.max(10, Math.round(12 * fitScale));
      const badgeH = Math.round(badgeFont + 10 * fitScale);
      const ansFont = Math.round(23 * s);
      const ansLineH = Math.round(ansFont * 1.38);
      const textStartY = y + padV + badgeH + Math.round(8 * fitScale);

      const ansMeasure = layoutRichBlock(
        q.directAnswer,
        boxX + padH,
        textStartY,
        boxW - padH * 2,
        `500 ${ansFont}px ${fontSlide}`,
        ansLineH,
        '#000000',
        Math.round(280 * fitScale),
        false
      );
      const boxH = padV * 2 + badgeH + Math.round(8 * fitScale) + ansMeasure.height;

      if (doDraw) {
        ctx.fillStyle = '#E4F5EA';
        traceRoundRect(ctx, boxX, y, boxW, boxH, 6, 6, 6, 6);
        ctx.fill();
        ctx.strokeStyle = '#1E8E4E';
        const dLw = Math.min(4, Math.max(1, Number(state.settings.lineWidth) || (state.settings.uiStyle === 'classic' ? 3 : 1.5)));
        ctx.lineWidth = Math.max(1, dLw * fitScale);
        ctx.stroke();

        ctx.font = `800 ${badgeFont}px ${fontUi}`;
        const badgeW = Math.round(ctx.measureText('ANSWER').width + 16 * fitScale);
        ctx.fillStyle = '#146B3A';
        traceRoundRect(ctx, boxX + padH, y + padV, badgeW, badgeH, 4, 4, 4, 4);
        ctx.fill();

        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('ANSWER', boxX + padH + 8 * fitScale, y + padV + badgeH / 2 + 0.5);

        layoutRichBlock(
          q.directAnswer,
          boxX + padH,
          textStartY,
          boxW - padH * 2,
          `500 ${ansFont}px ${fontSlide}`,
          ansLineH,
          '#000000',
          Math.round(280 * fitScale),
          true
        );
      }

      y += boxH + Math.round(8 * fitScale);
    }

    // Helper for Callouts (Explanation & Slide Note)
    function drawCallout(badgeText, badgeFill, boxFill, bodyText, topMargin) {
      if (!bodyText) return;
      y += Math.round(topMargin * fitScale);
      const boxX = padX + cIndent;
      const boxW = Math.min(960, contentW - cIndent);
      const padH = Math.round(15 * fitScale);
      const padV = Math.round(11 * fitScale);
      const badgeFont = Math.max(10, Math.round(12 * fitScale));
      const badgeH = Math.round(badgeFont + 10 * fitScale);
      const bodyFont = Math.round(17 * s);
      const bodyLineH = Math.round(bodyFont * 1.42);
      const textStartY = y + padV + badgeH + Math.round(8 * fitScale);

      const bodyMeasure = layoutRichBlock(
        bodyText,
        boxX + padH,
        textStartY,
        boxW - padH * 2,
        `400 ${bodyFont}px ${fontSlide}`,
        bodyLineH,
        '#111111',
        Math.round(240 * fitScale),
        false
      );
      const boxH = padV * 2 + badgeH + Math.round(8 * fitScale) + bodyMeasure.height;

      if (doDraw) {
        const isClassic = state.settings.uiStyle === 'classic';
        const baseLw = Math.min(4, Math.max(1, Number(state.settings.lineWidth) || (isClassic ? 3 : 1.5)));
        const strokeCol = isClassic ? '#000000' : '#C4C4BE';

        if (isClassic) {
          const shRaw = (state.settings.classicShadowSize !== undefined) ? Number(state.settings.classicShadowSize) : 3;
          const shBase = Number.isFinite(shRaw) ? Math.min(8, Math.max(0, shRaw)) : 3;
          if (shBase > 0) {
            const sh = Math.max(1, Math.round(shBase * 1.35 * fitScale));
            ctx.fillStyle = /^#[0-9a-f]{6}$/i.test(state.settings.classicShadowColor || '') ? state.settings.classicShadowColor : '#000000';
            traceRoundRect(ctx, boxX + sh, y + sh, boxW, boxH, 6, 6, 6, 6);
            ctx.fill();
          }
        }

        ctx.save();
        if (!isClassic) {
          ctx.shadowColor = 'rgba(0, 0, 0, 0.08)';
          ctx.shadowBlur = 8 * fitScale;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 2 * fitScale;
        }
        ctx.fillStyle = boxFill;
        traceRoundRect(ctx, boxX, y, boxW, boxH, 6, 6, 6, 6);
        ctx.fill();
        ctx.restore();

        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = Math.max(1, baseLw * fitScale);
        traceRoundRect(ctx, boxX, y, boxW, boxH, 6, 6, 6, 6);
        ctx.stroke();

        ctx.font = `800 ${badgeFont}px ${fontUi}`;
        const badgeW = Math.round(ctx.measureText(badgeText).width + 16 * fitScale);
        ctx.fillStyle = badgeFill;
        traceRoundRect(ctx, boxX + padH, y + padV, badgeW, badgeH, 4, 4, 4, 4);
        ctx.fill();
        ctx.strokeStyle = strokeCol;
        ctx.lineWidth = Math.max(1, Math.max(1, baseLw - 0.5) * fitScale);
        ctx.stroke();

        ctx.fillStyle = '#111111';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText(badgeText, boxX + padH + 8 * fitScale, y + padV + badgeH / 2 + 0.5);

        layoutRichBlock(
          bodyText,
          boxX + padH,
          textStartY,
          boxW - padH * 2,
          `400 ${bodyFont}px ${fontSlide}`,
          bodyLineH,
          '#111111',
          Math.round(240 * fitScale),
          true
        );
      }

      y += boxH;
    }

    const isClassicPdf = state.settings.uiStyle === 'classic';
    drawCallout('EXPLANATION', isClassicPdf ? '#FFD600' : '#EED26B', '#FFFFFF', expText, 14);
    drawCallout('SLIDE NOTE', isClassicPdf ? '#B8F2E6' : '#A6DDD0', isClassicPdf ? '#FFFDF0' : '#FAF9F6', noteText, 12);

    return y;
  }

  const neededH = layoutContent(1, false);
  const maxContentH = LOGICAL_H - (opts.includePageNumbers ? 34 : 18);
  const fitScale = neededH > maxContentH ? Math.max(0.42, maxContentH / neededH) : 1;

  layoutContent(fitScale, true);

  if (state.settings.frameStyle === 'brutalist') {
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, LOGICAL_W - 4, LOGICAL_H - 4);
  }

  if (strokes.length > 0) {
    const inkCtx = inkCanvas.getContext('2d');
    inkCtx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
    renderStrokesToCtx(inkCtx, strokes, LOGICAL_W, LOGICAL_H, LOGICAL_W);
    ctx.drawImage(inkCanvas, 0, 0, LOGICAL_W, LOGICAL_H);
  }

  if (opts.includePageNumbers) {
    ctx.fillStyle = '#555555';
    ctx.font = `700 13px ${fontMono}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`${idx + 1} / ${deckLen}`, LOGICAL_W - 16, LOGICAL_H - 10);
  }

  const dataUrl = pageCanvas.toDataURL('image/jpeg', 0.90);
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }

  return { bytes, width: PX_W, height: PX_H };
}

function asciiBytes(str) {
  const out = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    out[i] = str.charCodeAt(i) & 0xff;
  }
  return out;
}

function buildPdfBlobFromJpegs(pages, pageW = 960, pageH = 540) {
  const parts = [];
  let offset = 0;
  const pushBytes = (u8) => {
    parts.push(u8);
    offset += u8.length;
  };
  const pushStr = (s) => pushBytes(asciiBytes(s));

  // PDF 1.4 header + binary marker
  pushBytes(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const totalObjs = 2 + pages.length * 3;
  const offsets = new Array(totalObjs + 1);

  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  const kids = pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  offsets[2] = offset;
  pushStr(`2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>\nendobj\n`);

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageId = 3 + i * 3;
    const contentId = 4 + i * 3;
    const imgId = 5 + i * 3;

    offsets[pageId] = offset;
    pushStr(
      `${pageId} 0 obj\n` +
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      `/Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\n` +
      `endobj\n`
    );

    const streamCmd = `q ${pageW} 0 0 ${pageH} 0 0 cm /Im0 Do Q\n`;
    offsets[contentId] = offset;
    pushStr(`${contentId} 0 obj\n<< /Length ${streamCmd.length} >>\nstream\n${streamCmd}endstream\nendobj\n`);

    offsets[imgId] = offset;
    pushStr(
      `${imgId} 0 obj\n` +
      `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\n` +
      `stream\n`
    );
    pushBytes(p.bytes);
    pushStr('\nendstream\nendobj\n');
  }

  const xrefOffset = offset;
  pushStr(`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`);
  for (let id = 1; id <= totalObjs; id++) {
    pushStr(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`);

  return new Blob(parts, { type: 'application/pdf' });
}

async function exportSlidesToDirectPdf(items, deckLen, opts) {
  isExportingPdf = true;
  const origLabel = el.btnConfirmExportPdf.textContent;
  el.btnConfirmExportPdf.disabled = true;

  const pageCanvas = document.createElement('canvas');
  const inkCanvas = document.createElement('canvas');

  try {
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready.catch(() => {});
    }

    const pages = [];
    for (let i = 0; i < items.length; i++) {
      el.btnConfirmExportPdf.textContent = `EXPORTING ${i + 1} / ${items.length}...`;
      const imgMap = await preloadSlideImagesForCanvas(items[i].q, opts);
      pages.push(renderSlideToJpegBytes(pageCanvas, inkCanvas, items[i], deckLen, opts, imgMap));
      if ((i + 1) % 3 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    const blob = buildPdfBlobFromJpegs(pages, 960, 540);
    const rawName = getEffectiveBannerTitle(items[0].q) || 'flashdeck';
    const safeName = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'flashdeck';
    const fileName = `${safeName}.pdf`;

    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);

    setTimeout(() => URL.revokeObjectURL(url), 60000);

    isExportingPdf = false;
    el.btnConfirmExportPdf.disabled = false;
    el.btnConfirmExportPdf.textContent = origLabel;
    closeExportModal();
    showToast(`Downloaded "${fileName}" (${items.length} slide${items.length === 1 ? '' : 's'})`);
  } catch (err) {
    if (typeof reportError === 'function') reportError('pdf_export', err);
    isExportingPdf = false;
    el.btnConfirmExportPdf.disabled = false;
    el.btnConfirmExportPdf.textContent = origLabel;
    showToast('PDF export failed. Try exporting fewer slides.');
  } finally {
    pageCanvas.width = 1;
    pageCanvas.height = 1;
    inkCanvas.width = 1;
    inkCanvas.height = 1;
  }
}

let _pptxLibPromise = null;

function loadExternalScriptOnce(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing && existing.dataset.loaded === '1') { resolve(); return; }
    const script = document.createElement('script');
    script.src = src;
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      script.dataset.loaded = '1';
      resolve();
    };
    script.onerror = () => {
      script.remove();
      reject(new Error(`Could not load ${src} (check internet connection).`));
    };
    document.head.appendChild(script);
  });
}

function ensurePptxEnginesLoaded() {
  if (typeof window.JSZip === 'function' && typeof window.PptxGenJS === 'function') {
    return Promise.resolve({ JSZip: window.JSZip, PptxGenJS: window.PptxGenJS });
  }
  if (_pptxLibPromise) return _pptxLibPromise;

  _pptxLibPromise = (async () => {
    try {
      if (typeof window.JSZip !== 'function') {
        await loadExternalScriptOnce('https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js');
      }
      if (typeof window.PptxGenJS !== 'function') {
        await loadExternalScriptOnce('https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.min.js');
      }
      if (typeof window.JSZip !== 'function' || typeof window.PptxGenJS !== 'function') {
        throw new Error('PowerPoint export libraries failed to initialize.');
      }
      return { JSZip: window.JSZip, PptxGenJS: window.PptxGenJS };
    } catch (err) {
      _pptxLibPromise = null;
      throw err;
    }
  })();

  return _pptxLibPromise;
}

function pptxColorToHex(raw, fallback = '111111') {
  const s = String(raw || '').trim();
  if (!s) return fallback;
  const hexMatch = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hexMatch) {
    const h = hexMatch[1];
    return (h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h).toUpperCase();
  }
  const rgbMatch = s.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const to2 = (n) => Math.max(0, Math.min(255, Number(n) || 0)).toString(16).padStart(2, '0');
    return (to2(rgbMatch[1]) + to2(rgbMatch[2]) + to2(rgbMatch[3])).toUpperCase();
  }
  return fallback;
}

function pptxBlendHex(bgHex, fgHex, alpha) {
  const b = pptxColorToHex(bgHex, '101010');
  const f = pptxColorToHex(fgHex, '2EB86C');
  const mix = (idx) => {
    const bv = parseInt(b.slice(idx, idx + 2), 16);
    const fv = parseInt(f.slice(idx, idx + 2), 16);
    return Math.round(bv * (1 - alpha) + fv * alpha).toString(16).padStart(2, '0');
  };
  return (mix(0) + mix(2) + mix(4)).toUpperCase();
}

function pptxCleanText(raw) {
  const txt = typeof formatMathForPlainText === 'function' ? formatMathForPlainText(raw) : String(raw || '');
  return txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function resolvePptxThemeTokens(matchCurrentTheme) {
  const isClassic = state.settings.uiStyle === 'classic';
  const useDark = Boolean(matchCurrentTheme && state.settings.darkMode);
  const cs = getComputedStyle(document.documentElement);
  const cssVar = (name, fb) => pptxColorToHex(cs.getPropertyValue(name), fb);

  const crRaw = state.settings.cornerRadius !== undefined ? Number(state.settings.cornerRadius) : 6;
  const cornerPx = Number.isFinite(crRaw) ? Math.min(14, Math.max(0, crRaw)) : 6;
  const lwRaw = Number(state.settings.lineWidth);
  const linePx = Number.isFinite(lwRaw) && lwRaw >= 1 && lwRaw <= 4 ? lwRaw : (isClassic ? 3 : 1.5);

  const bannerBg = pptxColorToHex(state.settings.bannerColor, useDark ? 'E06834' : 'D9602B');
  const bannerText = pptxColorToHex(
    typeof getContrastTextColor === 'function' ? getContrastTextColor('#' + bannerBg) : '#FFFFFF',
    'FFFFFF'
  );

  if (useDark) {
    const slideBg = cssVar('--bg-slide', isClassic ? '111111' : '101010');
    const surfaceBg = cssVar('--bg-surface', '141414');
    const ink = cssVar('--ink-black', isClassic ? 'F2F2F2' : 'ECECEC');
    const inkMuted = cssVar('--ink-muted', '9A9A9A');
    const border = cssVar('--border-color', isClassic ? '484848' : '2E2E2E');
    const yellow = cssVar('--accent-yellow', isClassic ? 'FFD600' : 'E0BE4A');
    const mint = cssVar('--accent-mint', isClassic ? '7FDCC8' : '5DBBA6');
    const correctBg = pptxBlendHex(slideBg, '2EB86C', 0.16);
    return {
      isDark: true, isClassic, cornerPx, linePx,
      slideBg, surfaceBg, ink, inkMuted, border,
      bannerBg, bannerText, yellow, mint,
      correctBg, correctBorder: '34C77B', correctLetter: '5CE09B',
      badgeText: '111111'
    };
  }

  const slideBg = matchCurrentTheme ? cssVar('--bg-slide', 'FFFFFF') : 'FFFFFF';
  const surfaceBg = matchCurrentTheme ? cssVar('--bg-surface', 'FFFFFF') : 'FFFFFF';
  const ink = matchCurrentTheme ? cssVar('--ink-black', isClassic ? '000000' : '1F1F1E') : '1F1F1E';
  const inkMuted = matchCurrentTheme ? cssVar('--ink-muted', '62625E') : '62625E';
  const border = matchCurrentTheme ? cssVar('--border-color', isClassic ? '000000' : 'C2C2BA') : (isClassic ? '000000' : 'C2C2BA');
  const yellow = matchCurrentTheme ? cssVar('--accent-yellow', isClassic ? 'FFD600' : 'EED26B') : 'EED26B';
  const mint = matchCurrentTheme ? cssVar('--accent-mint', isClassic ? 'B8F2E6' : 'A6DDD0') : 'A6DDD0';
  return {
    isDark: false, isClassic, cornerPx, linePx,
    slideBg, surfaceBg, ink, inkMuted, border,
    bannerBg, bannerText, yellow, mint,
    correctBg: 'E4F5EA', correctBorder: '1E8E4E', correctLetter: '146B3A',
    badgeText: '111111'
  };
}

function resolvePptxFonts() {
  const f = state.settings.slideFont || 'sans';
  if (f === 'serif') return { slide: 'Georgia', ui: 'Arial' };
  if (f === 'mono') return { slide: 'Consolas', ui: 'Arial' };
  if (f === 'system') return { slide: 'Segoe UI', ui: 'Segoe UI' };
  return { slide: 'Arial', ui: 'Arial' };
}

function imageElToPptxData(imgEl, ovEl = null) {
  if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) return null;
  const maxDim = 1400;
  const scale = Math.min(1, maxDim / Math.max(imgEl.naturalWidth, imgEl.naturalHeight));
  const w = Math.max(1, Math.round(imgEl.naturalWidth * scale));
  const h = Math.max(1, Math.round(imgEl.naturalHeight * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(imgEl, 0, 0, w, h);
  if (ovEl && ovEl.naturalWidth > 0) ctx.drawImage(ovEl, 0, 0, w, h);
  try {
    return { data: c.toDataURL('image/png'), w, h };
  } catch (_) {
    return null;
  }
}

function buildAppearTimingXml(spids) {
  if (!Array.isArray(spids) || spids.length === 0) return '';
  let nextId = 5;
  const effNodes = [];
  const bldNodes = [];

  for (let i = 0; i < spids.length; i++) {
    const spid = spids[i];
    const parId = nextId++;
    const setId = nextId++;
    const nodeType = i === 0 ? 'clickEffect' : 'withEffect';
    effNodes.push(
      `<p:par>`
      + `<p:cTn id="${parId}" presetID="1" presetClass="entr" presetSubtype="0" fill="hold" grpId="0" nodeType="${nodeType}">`
      + `<p:stCondLst><p:cond delay="0"/></p:stCondLst>`
      + `<p:childTnLst><p:set><p:cBhvr>`
      + `<p:cTn id="${setId}" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn>`
      + `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>`
      + `<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>`
      + `</p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set></p:childTnLst>`
      + `</p:cTn></p:par>`
    );
    bldNodes.push(`<p:bldP spid="${spid}" grpId="0"/>`);
  }

  return (
    `<p:timing><p:tnLst><p:par>`
    + `<p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>`
    + `<p:seq concurrent="1" nextAc="seek">`
    + `<p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>`
    + `<p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst>`
    + `<p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>`
    + effNodes.join('')
    + `</p:childTnLst></p:cTn></p:par>`
    + `</p:childTnLst></p:cTn></p:par>`
    + `</p:childTnLst></p:cTn>`
    + `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>`
    + `<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>`
    + `</p:seq>`
    + `</p:childTnLst></p:cTn></p:par></p:tnLst>`
    + `<p:bldLst>${bldNodes.join('')}</p:bldLst></p:timing>`
  );
}

function addFlashdeckSlideToPptx(pptx, measureCtx, item, deckLen, opts, imgMap, theme) {
  const { q, idx } = item;
  const slide = pptx.addSlide();
  slide.background = { color: theme.slideBg };

  const LOGICAL_W = 1280;
  const LOGICAL_H = 720;
  const px2in = (px) => px / 96;
  const px2pt = (px) => Math.round(px * 0.75 * 10) / 10;
  const MAX_BOTTOM_PX = LOGICAL_H - (opts.includePageNumbers ? 48 : 26);

  const fonts = resolvePptxFonts();
  const canvasFont = fonts.slide === 'Georgia'
    ? 'Georgia, serif'
    : (fonts.slide === 'Consolas' ? 'Consolas, monospace' : (fonts.slide === 'Segoe UI' ? '"Segoe UI", sans-serif' : 'Arial, Helvetica, sans-serif'));

  const bannerTitle = (getEffectiveBannerTitle(q) || 'FLASHDECK').toUpperCase();
  const displayNum = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
  const showAns = Boolean(opts.includeAnswers);
  const animateReveal = Boolean(showAns && opts.pptxAnimate);
  const showExp = Boolean(opts.includeExplanations && showAns && q.explanation && q.explanation.trim().length > 0);
  const noteObj = opts.includeNotes ? getNoteForQuestion(q, false) : null;
  const noteText = (noteObj && noteObj.text && noteObj.text.trim()) ? noteObj.text.trim() : '';
  const strokes = (noteObj && Array.isArray(noteObj.strokes)) ? noteObj.strokes : [];
  const userScale = Math.max(0.82, Math.min(1.3, (Number(state.settings.fontScale) || 100) / 100));

  let objCount = 0;
  let bannerTextObjIdx = -1;
  const addShp = (type, cfg) => { objCount++; slide.addShape(type, cfg); };
  const addTxt = (text, cfg) => { objCount++; slide.addText(text, cfg); };
  const addImg = (cfg) => { objCount++; slide.addImage(cfg); };

  function measureRichPx(rawText, maxWpx, fontPx, maxImgHpx, lineMult, weight = 400) {
    const tokens = parseRichTokens(rawText);
    const lineH = fontPx * lineMult;
    measureCtx.font = `${weight} ${fontPx}px ${canvasFont}`;

    const parts = [];
    let totalH = 0;
    let maxUsedW = 0;
    let totalLines = 0;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.type === 'text') {
        let val = tok.value;
        if (i > 0 && tokens[i - 1].type !== 'text') val = val.replace(/^\n+/, '');
        if (i < tokens.length - 1 && tokens[i + 1].type !== 'text') val = val.replace(/\n+$/, '');
        const clean = pptxCleanText(val);
        if (!clean) continue;
        const wrapped = wrapCanvasText(measureCtx, clean, Math.max(60, maxWpx - 6));
        const linesCount = Math.max(1, wrapped.lines.length);
        totalLines += linesCount;
        const h = linesCount === 1 ? Math.round(fontPx * 1.24) : Math.round(linesCount * lineH + 2);
        const w = Math.min(maxWpx, wrapped.maxLineW + 14);
        parts.push({ kind: 'text', text: clean, h, w, linesCount });
        totalH += h;
        maxUsedW = Math.max(maxUsedW, w);
      } else {
        const baseKey = tok.type === 'stack' ? tok.base : tok.src;
        const ovKey = tok.type === 'stack' ? tok.overlay : '';
        const baseImg = imgMap ? imgMap.get(baseKey) : null;
        const ovImg = (ovKey && imgMap) ? imgMap.get(ovKey) : null;
        const encoded = imageElToPptxData(baseImg, ovImg);
        if (encoded) {
          const sc = Math.min(1, maxWpx / encoded.w, maxImgHpx / encoded.h);
          const iw = Math.round(encoded.w * sc);
          const ih = Math.round(encoded.h * sc);
          parts.push({ kind: 'img', data: encoded.data, w: iw, h: ih });
          totalH += ih + 8;
          maxUsedW = Math.max(maxUsedW, iw);
        }
      }
    }
    const isSingleLine = parts.length === 1 && parts[0].kind === 'text' && totalLines === 1;
    return { parts, height: Math.max(Math.round(fontPx * 1.22), totalH), maxW: maxUsedW, isSingleLine };
  }

  function emitRichParts(parts, xPx, startYPx, wPx, fontPx, colorHex, bold, boxHeightPx = null, centerSingle = false) {
    if (centerSingle && parts.length === 1 && parts[0].kind === 'text' && boxHeightPx) {
      addTxt(parts[0].text, {
        x: px2in(xPx),
        y: px2in(startYPx),
        w: px2in(wPx),
        h: px2in(boxHeightPx),
        fontFace: fonts.slide,
        fontSize: px2pt(fontPx),
        bold: Boolean(bold),
        color: colorHex,
        valign: 'middle',
        margin: 0,
        wrap: true
      });
      return;
    }
    let y = startYPx;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.kind === 'text') {
        addTxt(p.text, {
          x: px2in(xPx),
          y: px2in(y),
          w: px2in(wPx),
          h: px2in(p.h + 4),
          fontFace: fonts.slide,
          fontSize: px2pt(fontPx),
          bold: Boolean(bold),
          color: colorHex,
          valign: 'top',
          margin: 0,
          wrap: true
        });
        y += p.h;
      } else if (p.kind === 'img') {
        addImg({
          data: p.data,
          x: px2in(xPx),
          y: px2in(y + 3),
          w: px2in(p.w),
          h: px2in(p.h)
        });
        y += p.h + 8;
      }
    }
  }

  function computeLayout(fitScale) {
    const s = userScale * fitScale;
    const bannerY = Math.round(18 * fitScale);
    let bannerFontPx = Math.round(23 * fitScale);
    const bannerCharSpacePt = 0.6;
    const bannerPadL = Math.round(24 * fitScale);
    const bannerPadR = Math.round(36 * fitScale);
    const bannerPadV = Math.round(9 * fitScale);
    const maxBannerTextW = LOGICAL_W * 0.80;

    // Measure including charSpacing + kerning buffer; auto-shrink font if title is very long
    measureCtx.font = `700 ${bannerFontPx}px ${canvasFont}`;
    const charSpacePx = bannerTitle.length * bannerCharSpacePt * (96 / 72);
    let rawBannerTextW = measureCtx.measureText(bannerTitle).width * 1.12 + charSpacePx;
    if (rawBannerTextW > maxBannerTextW) {
      bannerFontPx = Math.max(15, Math.floor(bannerFontPx * (maxBannerTextW / rawBannerTextW)));
      measureCtx.font = `700 ${bannerFontPx}px ${canvasFont}`;
      rawBannerTextW = Math.min(maxBannerTextW, measureCtx.measureText(bannerTitle).width * 1.12 + charSpacePx);
    }
    const bannerW = Math.min(Math.round(LOGICAL_W * 0.88), Math.round(bannerPadL + rawBannerTextW + bannerPadR));
    const bannerH = Math.round(bannerFontPx * 1.2 + bannerPadV * 2);

    const padX = Math.round(52 * fitScale);
    const contentW = LOGICAL_W - padX * 2;
    let y = bannerY + bannerH + Math.round(26 * fitScale);

    const qFontPx = Math.round(26 * s);
    const qBlock = measureRichPx(`${displayNum}. ${q.question}`, contentW, qFontPx, Math.round(290 * fitScale), 1.34, 700);
    const qY = y;
    y += qBlock.height + Math.round(20 * fitScale);

    const cFontPx = Math.round(23 * s);
    const cIndent = Math.round(22 * fitScale);
    const cPadV = Math.round(8 * fitScale);
    const cPadL = Math.round(14 * fitScale);
    const cPadR = Math.round(22 * fitScale);
    const cGap = Math.round(8 * fitScale);
    const letterColW = Math.round(cFontPx * 1.8);
    const choiceTextMaxW = contentW - cIndent - cPadL - cPadR - letterColW;
    const choices = [];

    if (Array.isArray(q.choices) && q.choices.length > 0) {
      for (let i = 0; i < q.choices.length; i++) {
        const ch = q.choices[i];
        const m = measureRichPx(ch.text, choiceTextMaxW, cFontPx, Math.round(135 * fitScale), 1.3, 400);
        const boxH = m.height + cPadV * 2;
        const boxW = Math.min(contentW - cIndent, cPadL + letterColW + Math.max(90, m.maxW) + cPadR);
        const isCorrect = showAns && q.answer && String(ch.letter).toUpperCase() === String(q.answer).toUpperCase();
        choices.push({ ch, m, y, boxW, boxH, isCorrect });
        y += boxH + cGap;
      }
    }

    const calloutX = padX + cIndent;
    const calloutW = Math.min(960, contentW - cIndent);
    const calloutPadH = Math.round(18 * fitScale);
    const calloutPadV = Math.round(13 * fitScale);
    const badgeFontPx = Math.max(10, Math.round(12 * fitScale));
    const badgeH = Math.round(badgeFontPx + 10 * fitScale);
    const bodyFontPx = Math.round(18 * s);

    let directBox = null;
    if (showAns && q.directAnswer) {
      y += Math.round(10 * fitScale);
      const dm = measureRichPx(q.directAnswer, calloutW - calloutPadH * 2, cFontPx, Math.round(240 * fitScale), 1.34, 400);
      const boxH = calloutPadV * 2 + badgeH + Math.round(9 * fitScale) + dm.height;
      directBox = { x: calloutX, y, w: calloutW, h: boxH, m: dm };
      y += boxH + Math.round(8 * fitScale);
    }

    let expBox = null;
    if (showExp) {
      y += Math.round(14 * fitScale);
      const em = measureRichPx(q.explanation, calloutW - calloutPadH * 2, bodyFontPx, Math.round(220 * fitScale), 1.42, 400);
      const boxH = calloutPadV * 2 + badgeH + Math.round(9 * fitScale) + em.height;
      expBox = { x: calloutX, y, w: calloutW, h: boxH, m: em };
      y += boxH + Math.round(6 * fitScale);
    }

    let noteBox = null;
    if (noteText) {
      y += Math.round(10 * fitScale);
      const nm = measureRichPx(noteText, calloutW - calloutPadH * 2, bodyFontPx, Math.round(160 * fitScale), 1.4, 400);
      const boxH = calloutPadV * 2 + badgeH + Math.round(9 * fitScale) + nm.height;
      noteBox = { x: calloutX, y, w: calloutW, h: boxH, m: nm };
      y += boxH + Math.round(6 * fitScale);
    }

    return {
      fitScale, bannerY, bannerW, bannerH, bannerFontPx, bannerCharSpacePt, bannerPadL, bannerPadR,
      padX, contentW, qY, qFontPx, qBlock,
      cFontPx, cIndent, cPadV, cPadL, cPadR, letterColW, choiceTextMaxW, choices,
      calloutPadH, calloutPadV, badgeFontPx, badgeH, bodyFontPx,
      directBox, expBox, noteBox, totalBottom: y
    };
  }

  let L = computeLayout(1.0);
  if (L.totalBottom > MAX_BOTTOM_PX) {
    const scales = [0.92, 0.85, 0.78, 0.72, 0.66, 0.60, 0.54];
    for (let i = 0; i < scales.length; i++) {
      L = computeLayout(scales[i]);
      if (L.totalBottom <= MAX_BOTTOM_PX) break;
    }
  }

  const cornerIn = Math.min(0.14, Math.max(0, px2in(theme.cornerPx * L.fitScale)));
  // PptxGenJS uses line.width (in points), NOT line.pt!
  const ansBorderW = Math.max(2.6, Math.round((theme.isClassic ? 3.5 : 3.0) * L.fitScale * 10) / 10);
  const boxBorderW = Math.max(1.0, Math.round((theme.isClassic ? 2.5 : Math.max(1.25, theme.linePx)) * L.fitScale * 10) / 10);

  // ---------------- BASE LAYER (ALWAYS VISIBLE BEFORE CLICK) ----------------
  if (state.settings.frameStyle === 'brutalist') {
    addShp(pptx.ShapeType.rect, {
      x: px2in(10), y: px2in(10), w: px2in(LOGICAL_W - 20), h: px2in(LOGICAL_H - 20),
      fill: { type: 'none' },
      line: { color: theme.border, width: Math.max(1.75, px2pt(3 * L.fitScale)) }
    });
  }

  // Flush-left right-rounded Banner Pill (drop shadow injected with rotWithShape="0")
  const preX = (L.bannerW - L.bannerH) / 2;
  const preY = L.bannerY + (L.bannerH - L.bannerW) / 2;
  addShp(pptx.ShapeType.round2SameRect || 'round2SameRect', {
    x: px2in(preX),
    y: px2in(preY),
    w: px2in(L.bannerH),
    h: px2in(L.bannerW),
    rotate: 90,
    fill: { color: theme.bannerBg },
    line: state.settings.frameStyle === 'brutalist'
      ? { color: theme.border, width: Math.max(1.5, px2pt(3 * L.fitScale)) }
      : { type: 'none' }
  });
  bannerTextObjIdx = objCount;
  addTxt(bannerTitle, {
    x: px2in(L.bannerPadL),
    y: px2in(L.bannerY),
    w: px2in(L.bannerW - L.bannerPadL - 10),
    h: px2in(L.bannerH),
    fontFace: fonts.slide,
    fontSize: px2pt(L.bannerFontPx),
    bold: true,
    charSpacing: L.bannerCharSpacePt,
    color: theme.bannerText,
    valign: 'middle',
    margin: 0
  });

  // Question
  emitRichParts(L.qBlock.parts, L.padX, L.qY, L.contentW, L.qFontPx, theme.ink, true);

  // Choices (base layer)
  for (let i = 0; i < L.choices.length; i++) {
    const row = L.choices[i];
    const rx = L.padX + L.cIndent;
    const drawStaticHighlight = row.isCorrect && !animateReveal;
    const isSingle = row.m.isSingleLine;

    if (drawStaticHighlight) {
      addShp(pptx.ShapeType.roundRect, {
        x: px2in(rx), y: px2in(row.y), w: px2in(row.boxW), h: px2in(row.boxH),
        rectRadius: cornerIn,
        fill: { color: theme.correctBg },
        line: { color: theme.correctBorder, width: ansBorderW }
      });
    }

    addTxt(`${row.ch.letter}.`, {
      x: px2in(rx + L.cPadL),
      y: px2in(isSingle ? row.y : row.y + L.cPadV),
      w: px2in(L.letterColW),
      h: px2in(isSingle ? row.boxH : row.boxH - L.cPadV),
      fontFace: fonts.slide,
      fontSize: px2pt(L.cFontPx),
      bold: true,
      color: drawStaticHighlight ? theme.correctLetter : theme.ink,
      valign: isSingle ? 'middle' : 'top',
      margin: 0
    });
    emitRichParts(
      row.m.parts,
      rx + L.cPadL + L.letterColW,
      isSingle ? row.y : row.y + L.cPadV,
      L.choiceTextMaxW,
      L.cFontPx,
      theme.ink,
      false,
      isSingle ? row.boxH : null,
      isSingle
    );
  }

  // Sleek 4px bottom progress bar
  const progTrackColor = theme.isDark ? '222222' : 'EAEAE4';
  const progFrac = Math.max(0.02, Math.min(1, (idx + 1) / Math.max(1, deckLen)));
  addShp(pptx.ShapeType.rect, {
    x: 0, y: px2in(LOGICAL_H - 4), w: px2in(LOGICAL_W), h: px2in(4),
    fill: { color: progTrackColor },
    line: { type: 'none' }
  });
  addShp(pptx.ShapeType.rect, {
    x: 0, y: px2in(LOGICAL_H - 4), w: px2in(Math.round(LOGICAL_W * progFrac)), h: px2in(4),
    fill: { color: theme.bannerBg },
    line: { type: 'none' }
  });

  // Slide counter pill (bottom-right)
  if (opts.includePageNumbers) {
    const pillW = 74;
    const pillH = 24;
    const pillX = LOGICAL_W - L.padX - pillW;
    const pillY = LOGICAL_H - 38;
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(pillX), y: px2in(pillY), w: px2in(pillW), h: px2in(pillH),
      rectRadius: px2in(4),
      fill: { color: theme.isDark ? '1C1C1C' : 'F2F2EE' },
      line: { color: theme.border, width: 0.75 }
    });
    addTxt(`${idx + 1} / ${deckLen}`, {
      x: px2in(pillX), y: px2in(pillY), w: px2in(pillW), h: px2in(pillH),
      fontFace: fonts.ui,
      fontSize: 9.5,
      bold: true,
      color: theme.inkMuted,
      align: 'center',
      valign: 'middle',
      margin: 0
    });
  }

  // ---------------- REVEAL LAYER (APPEARS TOGETHER ON CLICK 1) ----------------
  const baseObjCount = objCount;

  if (animateReveal) {
    for (let i = 0; i < L.choices.length; i++) {
      const row = L.choices[i];
      if (!row.isCorrect) continue;
      const rx = L.padX + L.cIndent;
      const isSingle = row.m.isSingleLine;
      addShp(pptx.ShapeType.roundRect, {
        x: px2in(rx), y: px2in(row.y), w: px2in(row.boxW), h: px2in(row.boxH),
        rectRadius: cornerIn,
        fill: { color: theme.correctBg },
        line: { color: theme.correctBorder, width: ansBorderW }
      });
      addTxt(`${row.ch.letter}.`, {
        x: px2in(rx + L.cPadL),
        y: px2in(isSingle ? row.y : row.y + L.cPadV),
        w: px2in(L.letterColW),
        h: px2in(isSingle ? row.boxH : row.boxH - L.cPadV),
        fontFace: fonts.slide,
        fontSize: px2pt(L.cFontPx),
        bold: true,
        color: theme.correctLetter,
        valign: isSingle ? 'middle' : 'top',
        margin: 0
      });
      emitRichParts(
        row.m.parts,
        rx + L.cPadL + L.letterColW,
        isSingle ? row.y : row.y + L.cPadV,
        L.choiceTextMaxW,
        L.cFontPx,
        theme.ink,
        false,
        isSingle ? row.boxH : null,
        isSingle
      );
    }
  }

  if (L.directBox) {
    const db = L.directBox;
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(db.x), y: px2in(db.y), w: px2in(db.w), h: px2in(db.h),
      rectRadius: cornerIn,
      fill: { color: theme.correctBg },
      line: { color: theme.correctBorder, width: ansBorderW }
    });
    const badgeW = Math.round(78 * L.fitScale);
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(db.x + L.calloutPadH), y: px2in(db.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      rectRadius: px2in(4 * L.fitScale),
      fill: { color: theme.correctBorder },
      line: { type: 'none' }
    });
    addTxt('ANSWER', {
      x: px2in(db.x + L.calloutPadH), y: px2in(db.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      fontFace: fonts.ui, fontSize: px2pt(L.badgeFontPx), bold: true,
      color: theme.isDark ? '111111' : 'FFFFFF', align: 'center', valign: 'middle', margin: 0
    });
    emitRichParts(
      db.m.parts,
      db.x + L.calloutPadH,
      db.y + L.calloutPadV + L.badgeH + Math.round(9 * L.fitScale),
      db.w - L.calloutPadH * 2,
      L.cFontPx,
      theme.ink,
      false
    );
  }

  if (L.expBox) {
    const eb = L.expBox;
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(eb.x), y: px2in(eb.y), w: px2in(eb.w), h: px2in(eb.h),
      rectRadius: cornerIn,
      fill: { color: theme.surfaceBg },
      line: { color: theme.border, width: boxBorderW }
    });
    const badgeW = Math.round(112 * L.fitScale);
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(eb.x + L.calloutPadH), y: px2in(eb.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      rectRadius: px2in(4 * L.fitScale),
      fill: { color: theme.yellow },
      line: { color: theme.border, width: Math.max(0.75, boxBorderW * 0.75) }
    });
    addTxt('EXPLANATION', {
      x: px2in(eb.x + L.calloutPadH), y: px2in(eb.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      fontFace: fonts.ui, fontSize: px2pt(L.badgeFontPx), bold: true,
      color: theme.badgeText, align: 'center', valign: 'middle', margin: 0
    });
    emitRichParts(
      eb.m.parts,
      eb.x + L.calloutPadH,
      eb.y + L.calloutPadV + L.badgeH + Math.round(9 * L.fitScale),
      eb.w - L.calloutPadH * 2,
      L.bodyFontPx,
      theme.ink,
      false
    );
  }

  if (L.noteBox) {
    const nb = L.noteBox;
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(nb.x), y: px2in(nb.y), w: px2in(nb.w), h: px2in(nb.h),
      rectRadius: cornerIn,
      fill: { color: theme.surfaceBg },
      line: { color: theme.border, width: boxBorderW }
    });
    const badgeW = Math.round(70 * L.fitScale);
    addShp(pptx.ShapeType.roundRect, {
      x: px2in(nb.x + L.calloutPadH), y: px2in(nb.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      rectRadius: px2in(4 * L.fitScale),
      fill: { color: theme.mint },
      line: { color: theme.border, width: Math.max(0.75, boxBorderW * 0.75) }
    });
    addTxt('NOTES', {
      x: px2in(nb.x + L.calloutPadH), y: px2in(nb.y + L.calloutPadV), w: px2in(badgeW), h: px2in(L.badgeH),
      fontFace: fonts.ui, fontSize: px2pt(L.badgeFontPx), bold: true,
      color: theme.badgeText, align: 'center', valign: 'middle', margin: 0
    });
    emitRichParts(
      nb.m.parts,
      nb.x + L.calloutPadH,
      nb.y + L.calloutPadV + L.badgeH + Math.round(9 * L.fitScale),
      nb.w - L.calloutPadH * 2,
      L.bodyFontPx,
      theme.ink,
      false
    );
  }

  if (opts.includeNotes && strokes.length > 0) {
    const inkUrl = renderStrokesToDataUrl(strokes, LOGICAL_W, LOGICAL_H, LOGICAL_W);
    if (inkUrl) {
      addImg({ data: inkUrl, x: 0, y: 0, w: px2in(LOGICAL_W), h: px2in(LOGICAL_H) });
    }
  }

  const ansNote = q.answer
    ? `Answer: ${q.answer}`
    : (q.directAnswer ? `Answer: ${pptxCleanText(q.directAnswer)}` : '');
  const expNote = (q.explanation && q.explanation.trim()) ? `\n\nExplanation:\n${pptxCleanText(q.explanation)}` : '';
  const speakerText = (ansNote + expNote).trim();
  if (speakerText) slide.addNotes(speakerText);

  return { baseObjCount, totalObjCount: objCount, bannerTextObjIdx, animateReveal };
}

async function postProcessPptxZip(JSZip, arrayBuffer, slidePlans, theme) {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const cornerPx = theme && Number.isFinite(theme.cornerPx) ? theme.cornerPx : 6;
  const isClassic = Boolean(theme && theme.isClassic);
  const isDark = Boolean(theme && theme.isDark);

  const bannerShadowXml = isClassic
    ? '<a:effectLst><a:outerShdw blurRad="0" dist="53975" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="100000"/></a:srgbClr></a:outerShdw></a:effectLst>'
    : `<a:effectLst><a:outerShdw blurRad="127000" dist="50800" dir="5400000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="${isDark ? '42000' : '28000'}"/></a:srgbClr></a:outerShdw></a:effectLst>`;

  for (let i = 0; i < slidePlans.length; i++) {
    const slidePath = `ppt/slides/slide${i + 1}.xml`;
    const file = zip.file(slidePath);
    if (!file) continue;

    let xml = await file.async('string');
    const plan = slidePlans[i];
    let spCounter = -1;

    xml = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/g, (sp) => {
      spCounter++;

      // Lock banner text box to wrap="none" so the title never wraps onto 2 lines
      if (plan && spCounter === plan.bannerTextObjIdx) {
        if (/\bwrap="[^"]*"/.test(sp)) {
          return sp.replace(/(<a:bodyPr\b[^>]*\bwrap=")[^"]+(")/, '$1none$2');
        }
        return sp.replace(/<a:bodyPr\b/, '<a:bodyPr wrap="none"');
      }

      if (sp.includes('prst="round2SameRect"')) {
        let out = sp.replace(
          /<a:prstGeom prst="round2SameRect">\s*<a:avLst(?:\/>|>\s*<\/a:avLst>)\s*<\/a:prstGeom>/,
          '<a:prstGeom prst="round2SameRect"><a:avLst><a:gd name="adj1" fmla="val 50000"/><a:gd name="adj2" fmla="val 0"/></a:avLst></a:prstGeom>'
        );
        if (!out.includes('<a:effectLst')) {
          out = out.replace('</p:spPr>', bannerShadowXml + '</p:spPr>');
        }
        return out;
      }

      if (sp.includes('prst="roundRect"')) {
        const extM = sp.match(/<a:ext cx="(\d+)" cy="(\d+)"\s*\/>/);
        if (extM) {
          const cx = Number(extM[1]);
          const cy = Number(extM[2]);
          const minDim = Math.max(1, Math.min(cx, cy));
          const targetEmu = (cy <= 250000 && cx <= 1150000) ? 38100 : (Math.max(0, cornerPx) * 9525);
          const adj = Math.min(50000, Math.max(0, Math.round((targetEmu / minDim) * 100000)));
          let out = sp.replace(
            /<a:prstGeom prst="roundRect">[\s\S]*?<\/a:prstGeom>/,
            `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>`
          );

          if (cy > 304800 && !out.includes('<a:effectLst')) {
            const isAns = out.includes('val="1E8E4E"') || out.includes('val="34C77B"');
            let shdw;
            if (isClassic && !isAns) {
              shdw = '<a:effectLst><a:outerShdw blurRad="0" dist="50800" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="100000"/></a:srgbClr></a:outerShdw></a:effectLst>';
            } else if (isAns) {
              const clr = isDark ? '000000' : '1E8E4E';
              const alpha = isDark ? '38000' : '18000';
              shdw = `<a:effectLst><a:outerShdw blurRad="88900" dist="25400" dir="5400000" algn="tl" rotWithShape="0"><a:srgbClr val="${clr}"><a:alpha val="${alpha}"/></a:srgbClr></a:outerShdw></a:effectLst>`;
            } else {
              const alpha = isDark ? '36000' : '15000';
              shdw = `<a:effectLst><a:outerShdw blurRad="114300" dist="38100" dir="5400000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="${alpha}"/></a:srgbClr></a:outerShdw></a:effectLst>`;
            }
            out = out.replace('</p:spPr>', shdw + '</p:spPr>');
          }
          return out;
        }
      }
      return sp;
    });

    if (plan && plan.animateReveal && plan.totalObjCount > plan.baseObjCount) {
      const spids = [];
      const spRe = /<p:(?:sp|pic)\b[^>]*>\s*<p:nv(?:Sp|Pic)Pr>\s*<p:cNvPr\b[^>]*\bid="(\d+)"/g;
      let m;
      while ((m = spRe.exec(xml)) !== null) spids.push(m[1]);
      const revealSpids = spids.slice(plan.baseObjCount);
      if (revealSpids.length > 0 && !xml.includes('<p:timing>')) {
        xml = xml.replace('</p:sld>', buildAppearTimingXml(revealSpids) + '</p:sld>');
      }
    }

    zip.file(slidePath, xml);
  }

  return zip.generateAsync({
    type: 'blob',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    compression: 'DEFLATE'
  });
}
async function exportSlidesToPptx(items, deckLen, opts) {
  isExportingPdf = true;
  const origLabel = el.btnConfirmExportPdf.textContent;
  el.btnConfirmExportPdf.disabled = true;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = 1280;
  measureCanvas.height = 720;
  const measureCtx = measureCanvas.getContext('2d');

  try {
    el.btnConfirmExportPdf.textContent = 'LOADING PPTX ENGINE...';
    const { JSZip, PptxGenJS } = await ensurePptxEnginesLoaded();

    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    const rawName = getEffectiveBannerTitle(items[0].q) || 'Flashdeck';
    pptx.title = rawName;
    pptx.author = 'Flashdeck';

    const theme = resolvePptxThemeTokens(opts.pptxMatchTheme !== false);
    const slidePlans = [];

    for (let i = 0; i < items.length; i++) {
      el.btnConfirmExportPdf.textContent = `BUILDING PPTX ${i + 1} / ${items.length}...`;
      const imgMap = await preloadSlideImagesForCanvas(items[i].q, opts);
      const plan = addFlashdeckSlideToPptx(pptx, measureCtx, items[i], deckLen, opts, imgMap, theme);
      slidePlans.push(plan);
      if ((i + 1) % 5 === 0) await new Promise((r) => setTimeout(r, 0));
    }

    el.btnConfirmExportPdf.textContent = 'POLISHING SLIDES...';
    const rawBuf = await pptx.write({ outputType: 'arraybuffer' });
    const finalBlob = await postProcessPptxZip(JSZip, rawBuf, slidePlans, theme);

    const safeName = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'flashdeck';
    const fileName = `${safeName}.pptx`;

    const url = URL.createObjectURL(finalBlob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 60000);

    isExportingPdf = false;
    el.btnConfirmExportPdf.disabled = false;
    el.btnConfirmExportPdf.textContent = origLabel;
    closeExportModal();
    const animTag = opts.includeAnswers && opts.pptxAnimate ? ' with click-to-reveal' : '';
    showToast(`Downloaded "${fileName}" (${items.length} slide${items.length === 1 ? '' : 's'}${animTag})`);
  } catch (err) {
    if (typeof reportError === 'function') reportError('pptx_export', err);
    isExportingPdf = false;
    el.btnConfirmExportPdf.disabled = false;
    el.btnConfirmExportPdf.textContent = origLabel;
    showToast(err && err.message ? err.message : 'PowerPoint export failed.');
  } finally {
    measureCanvas.width = 1;
    measureCanvas.height = 1;
  }
}
async function exportSlidesToPdf() {
  if (isExportingPdf) return;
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

  if (exportMode === 'pptx') {
    await exportSlidesToPptx(items, deck.length, {
      includeAnswers,
      includeExplanations,
      includeNotes,
      includePageNumbers,
      pptxAnimate: Boolean(el.chkExportPptxAnimate && el.chkExportPptxAnimate.checked),
      pptxMatchTheme: Boolean(!el.chkExportPptxTheme || el.chkExportPptxTheme.checked)
    });
    return;
  }

  if (exportMode === 'direct') {
    await exportSlidesToDirectPdf(items, deck.length, {
      includeAnswers,
      includeExplanations,
      includeNotes,
      includePageNumbers
    });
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
  const mediaPromises = [];
  const stageEntries = [];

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

    const bannerRow = document.createElement('div');
    bannerRow.className = 'slide-banner-row';
    const banner = document.createElement('div');
    banner.className = 'slide-banner';
    banner.textContent = getEffectiveBannerTitle(q);
    bannerRow.appendChild(banner);
    stage.appendChild(bannerRow);

    const contentBox = document.createElement('div');
    contentBox.className = 'slide-content';

    const displayNum = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
    const qDiv = document.createElement('div');
    qDiv.className = 'slide-question';
    mediaPromises.push(...renderRichContent(qDiv, `${displayNum}. ${q.question}`, { forPrint: true }));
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
      mediaPromises.push(...renderRichContent(tSpan, choice.text, { forPrint: true }));
      row.appendChild(lSpan);
      row.appendChild(tSpan);
      choicesDiv.appendChild(row);
    });
    if (q.choices.length > 0) {
      contentBox.appendChild(choicesDiv);
    }

    if (includeAnswers && q.directAnswer) {
      const daBox = document.createElement('div');
      daBox.className = 'direct-answer-box';
      const daHead = document.createElement('div');
      daHead.className = 'direct-answer-header';
      daHead.textContent = 'ANSWER';
      const daText = document.createElement('div');
      daText.className = 'direct-answer-text';
      mediaPromises.push(...renderRichContent(daText, q.directAnswer, { forPrint: true }));
      daBox.appendChild(daHead);
      daBox.appendChild(daText);
      contentBox.appendChild(daBox);
    }

    if (includeExplanations && q.explanation && q.explanation.trim().length > 0) {
      const expBox = document.createElement('div');
      expBox.className = 'explanation-box';
      const expHead = document.createElement('div');
      expHead.className = 'explanation-header';
      expHead.textContent = 'EXPLANATION';
      const expP = document.createElement('p');
      expP.className = 'explanation-text';
      mediaPromises.push(...renderRichContent(expP, q.explanation, { forPrint: true }));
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
    stageEntries.push({ stage, strokes, stageW, baseH });
  });

  // Wait for all embedded slide images to decode BEFORE measuring heights
  if (mediaPromises.length > 0) {
    await Promise.all(mediaPromises);
  }

  const inkDecodePromises = [];
  stageEntries.forEach(({ stage, strokes, stageW, baseH }) => {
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
        inkDecodePromises.push(img.decode().catch(() => {}));
      }
      stage.appendChild(img);
    }

    const scale = Math.min(PDF_W / neededW, PDF_H / neededH);
    stage.style.transform = `scale(${scale})`;
  });

  if (inkDecodePromises.length > 0) {
    await Promise.all(inkDecodePromises);
  }

  root.classList.remove('is-measuring');
  closeExportModal();
  window.print();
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
  if (el.btnExportModeDirect) el.btnExportModeDirect.addEventListener('click', () => setExportMode('direct', true));
  if (el.btnExportModePrint) el.btnExportModePrint.addEventListener('click', () => setExportMode('print', true));
  if (el.btnExportModePptx) el.btnExportModePptx.addEventListener('click', () => setExportMode('pptx', true));
  if (el.chkExportAnswers) {
    el.chkExportAnswers.addEventListener('change', () => {
      syncPptxPairsToggleState();
      saveExportPrefs();
    });
  }
  [el.chkExportExplanations, el.chkExportNotes, el.chkExportPageNumbers, el.chkExportPptxAnimate, el.chkExportPptxTheme].forEach((chk) => {
    if (chk) chk.addEventListener('change', saveExportPrefs);
  });
  if (el.exportModal) {
    el.exportModal.querySelectorAll('input[name="exportScope"]').forEach((rad) => {
      rad.addEventListener('change', saveExportPrefs);
    });
  }
  loadExportPrefs();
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
