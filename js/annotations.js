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

function syncPptxPairsToggleState() {
  if (!el.rowExportPptxPairs || !el.chkExportPptxPairs) return;
  const isPptx = exportMode === 'pptx';
  el.rowExportPptxPairs.classList.toggle('hidden', !isPptx);
  const ansChecked = Boolean(el.chkExportAnswers && el.chkExportAnswers.checked);
  el.chkExportPptxPairs.disabled = !ansChecked;
  el.rowExportPptxPairs.style.opacity = ansChecked ? '' : '0.5';
}

function setExportMode(mode, manual = false) {
  exportMode = (mode === 'direct' || mode === 'pptx') ? mode : 'print';
  if (manual) exportModeManual = true;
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
      el.exportModeHint.innerHTML = 'Downloads an editable <strong>16:9 .pptx</strong> for PowerPoint, Google Slides, or Keynote. Enable <strong>Quiz flow</strong> for Question &rarr; Answer slide pairs.';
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

function ensurePptxGenLoaded() {
  if (typeof window.PptxGenJS === 'function') {
    return Promise.resolve(window.PptxGenJS);
  }
  if (_pptxLibPromise) return _pptxLibPromise;

  _pptxLibPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js';
    script.crossOrigin = 'anonymous';
    script.onload = () => {
      if (typeof window.PptxGenJS === 'function') resolve(window.PptxGenJS);
      else {
        _pptxLibPromise = null;
        reject(new Error('PptxGenJS loaded but constructor not found.'));
      }
    };
    script.onerror = () => {
      _pptxLibPromise = null;
      script.remove();
      reject(new Error('Could not load PowerPoint engine (check internet connection).'));
    };
    document.head.appendChild(script);
  });
  return _pptxLibPromise;
}

function pptxHex(color, fallback = '111111') {
  const raw = String(color || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(raw)) return raw.toUpperCase();
  if (/^[0-9a-f]{3}$/i.test(raw)) {
    return (raw[0] + raw[0] + raw[1] + raw[1] + raw[2] + raw[2]).toUpperCase();
  }
  return fallback;
}

function pptxCleanText(raw) {
  const txt = typeof formatMathForPlainText === 'function' ? formatMathForPlainText(raw) : String(raw || '');
  return txt.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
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
  if (ovEl && ovEl.naturalWidth > 0) {
    ctx.drawImage(ovEl, 0, 0, w, h);
  }
  try {
    return { data: c.toDataURL('image/png'), w, h };
  } catch (_) {
    return null;
  }
}

function resolvePptxFontFace() {
  const f = state.settings.slideFont || 'sans';
  if (f === 'serif') return 'Georgia';
  if (f === 'mono') return 'Consolas';
  if (f === 'system') return 'Segoe UI';
  return 'Calibri';
}

function addFlashdeckSlideToPptx(pptx, measureCtx, item, deckLen, opts, imgMap, slideMeta) {
  const { q, idx } = item;
  const slide = pptx.addSlide();
  slide.background = { color: 'FFFFFF' };

  const SLIDE_W = 10.0;
  const SLIDE_H = 5.625;
  const PAD_X = 0.45;
  const CONTENT_W = SLIDE_W - PAD_X * 2;
  const MAX_BOTTOM = SLIDE_H - (opts.includePageNumbers ? 0.38 : 0.2);

  const fontFace = resolvePptxFontFace();
  const isClassic = state.settings.uiStyle === 'classic';
  const bannerHex = pptxHex(state.settings.bannerColor, 'D9602B');
  const bannerTitle = (getEffectiveBannerTitle(q) || 'FLASHDECK').toUpperCase();
  const displayNum = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
  const showAns = Boolean(opts.includeAnswers);
  const showExp = Boolean(opts.includeExplanations && showAns && q.explanation && q.explanation.trim().length > 0);
  const noteObj = opts.includeNotes ? getNoteForQuestion(q, false) : null;
  const noteText = (noteObj && noteObj.text && noteObj.text.trim()) ? noteObj.text.trim() : '';
  const strokes = (noteObj && Array.isArray(noteObj.strokes)) ? noteObj.strokes : [];

  const userScale = Math.max(0.85, Math.min(1.25, (Number(state.settings.fontScale) || 100) / 100));

  function measureRichBlock(rawText, widthIn, fontPt, maxImgH, lineMult = 1.28) {
    const tokens = parseRichTokens(rawText);
    const widthPx = Math.max(80, widthIn * 96 - 10);
    const fontPx = fontPt * (96 / 72);
    const lineHIn = (fontPt / 72) * lineMult;
    measureCtx.font = `500 ${fontPx}px Arial, sans-serif`;

    const parts = [];
    let totalH = 0;
    let maxUsedW = 0;

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (tok.type === 'text') {
        let val = tok.value;
        if (i > 0 && tokens[i - 1].type !== 'text') val = val.replace(/^\n+/, '');
        if (i < tokens.length - 1 && tokens[i + 1].type !== 'text') val = val.replace(/\n+$/, '');
        const clean = pptxCleanText(val);
        if (!clean) continue;
        const wrapped = wrapCanvasText(measureCtx, clean, widthPx);
        const hIn = Math.max(lineHIn, wrapped.lines.length * lineHIn + 0.04);
        const wIn = Math.min(widthIn, (wrapped.maxLineW + 18) / 96);
        parts.push({ kind: 'text', text: clean, hIn, wIn });
        totalH += hIn;
        maxUsedW = Math.max(maxUsedW, wIn);
      } else {
        const baseKey = tok.type === 'stack' ? tok.base : tok.src;
        const ovKey = tok.type === 'stack' ? tok.overlay : '';
        const baseImg = imgMap ? imgMap.get(baseKey) : null;
        const ovImg = (ovKey && imgMap) ? imgMap.get(ovKey) : null;
        const encoded = imageElToPptxData(baseImg, ovImg);
        if (encoded) {
          const aspect = encoded.w / encoded.h;
          let ih = Math.min(maxImgH, widthIn / aspect);
          let iw = ih * aspect;
          if (iw > widthIn) { iw = widthIn; ih = iw / aspect; }
          parts.push({ kind: 'img', data: encoded.data, wIn: iw, hIn: ih });
          totalH += ih + 0.08;
          maxUsedW = Math.max(maxUsedW, iw);
        }
      }
    }

    return { parts, height: Math.max(lineHIn, totalH), maxW: maxUsedW };
  }

  function renderRichParts(parts, xIn, startY, widthIn, fontPt, colorHex, bold = false) {
    let y = startY;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (p.kind === 'text') {
        slide.addText(p.text, {
          x: xIn,
          y,
          w: widthIn,
          h: p.hIn + 0.04,
          fontFace,
          fontSize: fontPt,
          bold,
          color: colorHex,
          valign: 'top',
          margin: 0,
          wrap: true
        });
        y += p.hIn;
      } else if (p.kind === 'img') {
        slide.addImage({ data: p.data, x: xIn, y: y + 0.03, w: p.wIn, h: p.hIn });
        y += p.hIn + 0.08;
      }
    }
  }

  function computeLayout(fitScale) {
    const sc = userScale * fitScale;
    const bannerH = 0.38 * fitScale;
    const bannerY = 0.16;
    const bannerPt = Math.max(9.5, Math.round(12.5 * fitScale * 10) / 10);

    const qPt = Math.max(10.5, Math.round(17 * sc * 10) / 10);
    const cPt = Math.max(9.5, Math.round(14.5 * sc * 10) / 10);
    const bodyPt = Math.max(8.5, Math.round(11.5 * sc * 10) / 10);
    const badgePt = Math.max(7.5, Math.round(8.5 * fitScale * 10) / 10);

    let y = bannerY + bannerH + 0.22 * fitScale;

    const qBlock = measureRichBlock(`${displayNum}. ${q.question}`, CONTENT_W, qPt, 1.85 * fitScale);
    const qY = y;
    y += qBlock.height + 0.16 * fitScale;

    const cIndent = 0.18;
    const cPadX = 0.12;
    const cPadY = 0.06 * fitScale;
    const letterW = 0.36;
    const cTextMaxW = CONTENT_W - cIndent - cPadX * 2 - letterW;
    const choicesLayout = [];

    if (Array.isArray(q.choices) && q.choices.length > 0) {
      for (let i = 0; i < q.choices.length; i++) {
        const ch = q.choices[i];
        const m = measureRichBlock(ch.text, cTextMaxW, cPt, 1.0 * fitScale);
        const boxH = m.height + cPadY * 2;
        const boxW = Math.min(CONTENT_W - cIndent, cPadX * 2 + letterW + Math.max(1.2, m.maxW) + 0.08);
        const isCorrect = showAns && q.answer && String(ch.letter).toUpperCase() === String(q.answer).toUpperCase();
        choicesLayout.push({ ch, m, y, boxW, boxH, isCorrect });
        y += boxH + 0.06 * fitScale;
      }
      y += 0.06 * fitScale;
    }

    let directLayout = null;
    if (showAns && q.directAnswer) {
      const dm = measureRichBlock(q.directAnswer, CONTENT_W - 0.32, cPt * 0.94, 1.45 * fitScale);
      const dh = 0.28 * fitScale + dm.height + 0.14 * fitScale;
      directLayout = { m: dm, y, h: dh };
      y += dh + 0.12 * fitScale;
    }

    let expLayout = null;
    if (showExp) {
      const em = measureRichBlock(q.explanation, CONTENT_W - 0.32, bodyPt, 1.35 * fitScale);
      const eh = 0.28 * fitScale + em.height + 0.14 * fitScale;
      expLayout = { m: em, y, h: eh };
      y += eh + 0.10 * fitScale;
    }

    let noteLayout = null;
    if (noteText) {
      const nm = measureRichBlock(noteText, CONTENT_W - 0.32, bodyPt, 0.9 * fitScale);
      const nh = 0.28 * fitScale + nm.height + 0.14 * fitScale;
      noteLayout = { m: nm, y, h: nh };
      y += nh + 0.08 * fitScale;
    }

    return {
      fitScale, bannerY, bannerH, bannerPt,
      qPt, cPt, bodyPt, badgePt,
      qY, qBlock,
      cIndent, cPadX, cPadY, letterW, cTextMaxW, choicesLayout,
      directLayout, expLayout, noteLayout,
      totalBottom: y
    };
  }

  let layout = computeLayout(1.0);
  if (layout.totalBottom > MAX_BOTTOM) {
    const scales = [0.92, 0.85, 0.78, 0.72, 0.66, 0.60, 0.54];
    for (let i = 0; i < scales.length; i++) {
      layout = computeLayout(scales[i]);
      if (layout.totalBottom <= MAX_BOTTOM) break;
    }
  }

  if (state.settings.frameStyle === 'brutalist') {
    slide.addShape(pptx.ShapeType.rect, {
      x: 0.08, y: 0.08, w: SLIDE_W - 0.16, h: SLIDE_H - 0.16,
      fill: { type: 'none' },
      line: { color: '000000', pt: 2.5 }
    });
  }

  measureCtx.font = `700 ${layout.bannerPt * (96 / 72)}px Arial, sans-serif`;
  const bannerW = Math.min(CONTENT_W - 0.9, Math.max(2.2, (measureCtx.measureText(bannerTitle).width + 44) / 96));
  slide.addShape(pptx.ShapeType.roundRect, {
    x: PAD_X,
    y: layout.bannerY,
    w: bannerW,
    h: layout.bannerH,
    rectRadius: 0.45,
    fill: { color: bannerHex },
    line: { type: 'none' }
  });
  slide.addText(bannerTitle, {
    x: PAD_X + 0.14,
    y: layout.bannerY,
    w: bannerW - 0.28,
    h: layout.bannerH,
    fontFace,
    fontSize: layout.bannerPt,
    bold: true,
    color: 'FFFFFF',
    valign: 'middle',
    margin: 0
  });

  if (slideMeta && slideMeta.pairTag) {
    slide.addText(slideMeta.pairTag, {
      x: SLIDE_W - PAD_X - 1.35,
      y: layout.bannerY,
      w: 1.35,
      h: layout.bannerH,
      fontFace,
      fontSize: 9.5,
      bold: true,
      color: slideMeta.pairTag === 'ANSWER' ? '146B3A' : '666660',
      align: 'right',
      valign: 'middle',
      margin: 0
    });
  }

  renderRichParts(layout.qBlock.parts, PAD_X, layout.qY, CONTENT_W, layout.qPt, '111111', true);

  for (let i = 0; i < layout.choicesLayout.length; i++) {
    const row = layout.choicesLayout[i];
    const rx = PAD_X + layout.cIndent;
    if (row.isCorrect) {
      slide.addShape(pptx.ShapeType.roundRect, {
        x: rx,
        y: row.y,
        w: row.boxW,
        h: row.boxH,
        rectRadius: 0.14,
        fill: { color: 'E4F5EA' },
        line: { color: '1E8E4E', pt: isClassic ? 2.5 : 2.1 }
      });
    }
    slide.addText(`${row.ch.letter}.`, {
      x: rx + layout.cPadX,
      y: row.y + layout.cPadY,
      w: layout.letterW,
      h: row.boxH - layout.cPadY,
      fontFace,
      fontSize: layout.cPt,
      bold: true,
      color: row.isCorrect ? '146B3A' : '111111',
      valign: 'top',
      margin: 0
    });
    renderRichParts(
      row.m.parts,
      rx + layout.cPadX + layout.letterW,
      row.y + layout.cPadY,
      layout.cTextMaxW,
      layout.cPt,
      '111111',
      false
    );
  }

  if (layout.directLayout) {
    const dl = layout.directLayout;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: PAD_X, y: dl.y, w: CONTENT_W, h: dl.h,
      rectRadius: 0.08,
      fill: { color: 'E4F5EA' },
      line: { color: '1E8E4E', pt: isClassic ? 2.5 : 2.1 }
    });
    slide.addText('ANSWER', {
      x: PAD_X + 0.15, y: dl.y + 0.05, w: 1.2, h: 0.22 * layout.fitScale,
      fontFace, fontSize: layout.badgePt, bold: true, color: '146B3A', valign: 'middle', margin: 0
    });
    renderRichParts(dl.m.parts, PAD_X + 0.15, dl.y + 0.27 * layout.fitScale, CONTENT_W - 0.3, layout.cPt * 0.94, '111111', false);
  }

  if (layout.expLayout) {
    const elBox = layout.expLayout;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: PAD_X, y: elBox.y, w: CONTENT_W, h: elBox.h,
      rectRadius: 0.08,
      fill: { color: 'FAF9F6' },
      line: { color: isClassic ? '000000' : 'C4C4BE', pt: isClassic ? 1.5 : 1.0 }
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: PAD_X + 0.14, y: elBox.y + 0.05, w: 1.18, h: 0.20 * layout.fitScale,
      rectRadius: 0.12,
      fill: { color: 'EED26B' },
      line: { color: isClassic ? '000000' : 'C4C4BE', pt: 0.75 }
    });
    slide.addText('EXPLANATION', {
      x: PAD_X + 0.14, y: elBox.y + 0.05, w: 1.18, h: 0.20 * layout.fitScale,
      fontFace, fontSize: layout.badgePt, bold: true, color: '111111', align: 'center', valign: 'middle', margin: 0
    });
    renderRichParts(elBox.m.parts, PAD_X + 0.15, elBox.y + 0.28 * layout.fitScale, CONTENT_W - 0.3, layout.bodyPt, '222222', false);
  }

  if (layout.noteLayout) {
    const nl = layout.noteLayout;
    slide.addShape(pptx.ShapeType.roundRect, {
      x: PAD_X, y: nl.y, w: CONTENT_W, h: nl.h,
      rectRadius: 0.08,
      fill: { color: 'F4FAF8' },
      line: { color: isClassic ? '000000' : 'A6DDD0', pt: isClassic ? 1.5 : 1.0 }
    });
    slide.addShape(pptx.ShapeType.roundRect, {
      x: PAD_X + 0.14, y: nl.y + 0.05, w: 0.76, h: 0.20 * layout.fitScale,
      rectRadius: 0.12,
      fill: { color: 'A6DDD0' },
      line: { color: isClassic ? '000000' : '82BFB1', pt: 0.75 }
    });
    slide.addText('NOTES', {
      x: PAD_X + 0.14, y: nl.y + 0.05, w: 0.76, h: 0.20 * layout.fitScale,
      fontFace, fontSize: layout.badgePt, bold: true, color: '111111', align: 'center', valign: 'middle', margin: 0
    });
    renderRichParts(nl.m.parts, PAD_X + 0.15, nl.y + 0.28 * layout.fitScale, CONTENT_W - 0.3, layout.bodyPt, '222222', false);
  }

  if (opts.includeNotes && strokes.length > 0) {
    const inkUrl = renderStrokesToDataUrl(strokes, 1280, 720, 1280);
    if (inkUrl) {
      slide.addImage({ data: inkUrl, x: 0, y: 0, w: SLIDE_W, h: SLIDE_H });
    }
  }

  if (opts.includePageNumbers) {
    slide.addText(`${idx + 1} / ${deckLen}`, {
      x: SLIDE_W - PAD_X - 1.1,
      y: SLIDE_H - 0.32,
      w: 1.1,
      h: 0.22,
      fontFace,
      fontSize: 9.5,
      bold: true,
      color: '666660',
      align: 'right',
      valign: 'middle',
      margin: 0
    });
  }

  if (slideMeta && slideMeta.speakerNotes) {
    slide.addNotes(slideMeta.speakerNotes);
  }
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
    const PptxGenJS = await ensurePptxGenLoaded();

    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_16x9';
    const rawName = getEffectiveBannerTitle(items[0].q) || 'Flashdeck';
    pptx.title = rawName;
    pptx.author = 'Flashdeck';

    const usePairs = Boolean(opts.includeAnswers && opts.pptxPairs);
    let totalSlides = 0;

    for (let i = 0; i < items.length; i++) {
      el.btnConfirmExportPdf.textContent = `BUILDING PPTX ${i + 1} / ${items.length}...`;
      const imgMap = await preloadSlideImagesForCanvas(items[i].q, opts);
      const q = items[i].q;

      if (usePairs) {
        const ansLine = q.answer
          ? `Answer: ${q.answer}`
          : (q.directAnswer ? `Answer: ${pptxCleanText(q.directAnswer)}` : '');
        const expLine = (q.explanation && q.explanation.trim()) ? `\n\nExplanation:\n${pptxCleanText(q.explanation)}` : '';
        addFlashdeckSlideToPptx(
          pptx,
          measureCtx,
          items[i],
          deckLen,
          { ...opts, includeAnswers: false, includeExplanations: false, includeNotes: false },
          imgMap,
          { pairTag: 'QUESTION', speakerNotes: (ansLine + expLine).trim() }
        );
        addFlashdeckSlideToPptx(
          pptx,
          measureCtx,
          items[i],
          deckLen,
          opts,
          imgMap,
          { pairTag: 'ANSWER' }
        );
        totalSlides += 2;
      } else {
        addFlashdeckSlideToPptx(pptx, measureCtx, items[i], deckLen, opts, imgMap, null);
        totalSlides += 1;
      }

      if ((i + 1) % 5 === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    el.btnConfirmExportPdf.textContent = 'SAVING .PPTX...';
    const safeName = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'flashdeck';
    const fileName = `${safeName}.pptx`;
    await pptx.writeFile({ fileName });

    isExportingPdf = false;
    el.btnConfirmExportPdf.disabled = false;
    el.btnConfirmExportPdf.textContent = origLabel;
    closeExportModal();
    showToast(`Downloaded "${fileName}" (${totalSlides} slide${totalSlides === 1 ? '' : 's'})`);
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
  if (el.chkExportAnswers) el.chkExportAnswers.addEventListener('change', syncPptxPairsToggleState);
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
