'use strict';

/* -------------------------------------------------------------------
   12. EVENT LISTENERS
   ------------------------------------------------------------------- */
// Setup view events
let _rawInputTimer = null;
el.rawInput.addEventListener('input', () => {
  if (typeof window.detachOfficialDeckIfEdited === 'function') window.detachOfficialDeckIfEdited();
  if (_rawInputTimer) clearTimeout(_rawInputTimer);
  _rawInputTimer = setTimeout(() => {
    _rawInputTimer = null;
    handleRawInputChange();
  }, 120);
});

if (el.btnSaveLocalDeck) {
  el.btnSaveLocalDeck.addEventListener('click', () => {
    if (typeof window.openSaveLocalDeckModal === 'function') window.openSaveLocalDeckModal();
  });
}

el.btnLoadSample.addEventListener('click', () => {
  if (typeof window.clearActivePracticeSet === 'function') window.clearActivePracticeSet();
  el.rawInput.value = SAMPLE_TEXT;
  handleRawInputChange();
  showToast('Sample refresher deck loaded!');
});

el.btnClearText.addEventListener('click', () => {
  el.rawInput.value = '';
  mediaStore.clear();
  if (typeof window.clearActivePracticeSet === 'function') window.clearActivePracticeSet();
  handleRawInputChange();
  showToast('Editor cleared.');
});

el.btnPickFile.addEventListener('click', (e) => {
  e.stopPropagation();
  el.fileInput.click();
});

el.dropzone.addEventListener('click', () => el.fileInput.click());
el.dropzone.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    el.fileInput.click();
  }
});

el.fileInput.addEventListener('change', (e) => {
  if (e.target.files && e.target.files.length > 0) {
    readTxtFiles(e.target.files);
    e.target.value = '';
  }
});

['dragenter', 'dragover'].forEach((evt) => {
  el.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    el.dropzone.classList.add('drag-over');
  });
});

['dragleave', 'drop'].forEach((evt) => {
  el.dropzone.addEventListener(evt, (e) => {
    e.preventDefault();
    el.dropzone.classList.remove('drag-over');
  });
});

el.dropzone.addEventListener('drop', (e) => {
  const files = e.dataTransfer?.files;
  if (files && files.length > 0) readTxtFiles(files);
});

el.btnStartFlash.addEventListener('click', () => startPresentation(0));
el.btnOpenSettingsSetup.addEventListener('click', openSettingsModal);


// Presentation dock events
el.btnPrev.addEventListener('click', () => goToSlide(state.currentIndex - 1));
el.btnNext.addEventListener('click', () => goToSlide(state.currentIndex + 1));
el.btnReveal.addEventListener('click', () => revealAnswer());
el.btnToggleExp.addEventListener('click', toggleExplanation);
el.btnCounter.addEventListener('click', toggleJumper);
el.btnCloseJumper.addEventListener('click', () => el.jumperPopover.classList.add('hidden'));
el.btnSettingsFlash.addEventListener('click', openSettingsModal);
el.btnFullscreen.addEventListener('click', toggleFullscreen);
el.btnHideUi.addEventListener('click', toggleUiVisibility);
el.showUiTrigger.addEventListener('click', toggleUiVisibility);
el.btnExitFlash.addEventListener('click', exitPresentation);
if (el.btnReportQuestion) {
  el.btnReportQuestion.addEventListener('click', () => {
    const q = state.deck[state.currentIndex];
    if (q && state.activeOfficialDeck && typeof window.openDeckErrorReport === 'function') {
      window.openDeckErrorReport(q, state.activeOfficialDeck);
    }
  });
}

el.btnTimerToggle.addEventListener('click', () => {
  state.timer.paused = !state.timer.paused;
  el.btnTimerToggle.textContent = state.timer.paused ? 'PLAY' : 'PAUSE';
});

el.btnTimerReset.addEventListener('click', resetTimerForCurrentSlide);

// Settings modal events
el.btnCloseSettings.addEventListener('click', closeSettingsModal);
el.settingsModal.addEventListener('click', (e) => {
  if (e.target === el.settingsModal) closeSettingsModal();
});

el.setTitleOverride.addEventListener('input', (e) => {
  state.settings.titleOverride = e.target.value;
  saveSettings();
  applySettingsToUI();
});

document.querySelectorAll('.swatch-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.settings.bannerColor = btn.dataset.color;
    saveSettings();
    applySettingsToUI();
  });
});

el.setCustomColor.addEventListener('input', (e) => {
  state.settings.bannerColor = e.target.value;
  saveSettings();
  applySettingsToUI();
});

if (el.btnModeLight) {
  el.btnModeLight.addEventListener('click', () => {
    state.settings.darkMode = false;
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnModeDark) {
  el.btnModeDark.addEventListener('click', () => {
    state.settings.darkMode = true;
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnUiSoft) {
  el.btnUiSoft.addEventListener('click', () => {
    state.settings.uiStyle = 'soft';
    if (Number(state.settings.lineWidth) === 3) state.settings.lineWidth = 1.5;
    if ((state.settings.bannerColor || '').toUpperCase() === '#FF5200') {
      state.settings.bannerColor = '#D9602B';
    }
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnUiClassic) {
  el.btnUiClassic.addEventListener('click', () => {
    state.settings.uiStyle = 'classic';
    if (Number(state.settings.lineWidth) === 1.5) state.settings.lineWidth = 3;
    if ((state.settings.bannerColor || '').toUpperCase() === '#D9602B') {
      state.settings.bannerColor = '#FF5200';
    }
    saveSettings();
    applySettingsToUI();
  });
}

if (el.setLineWidth) {
  el.setLineWidth.addEventListener('input', (e) => {
    state.settings.lineWidth = Number(e.target.value);
    saveSettings();
    applySettingsToUI();
  });
}

document.querySelectorAll('.palette-picker').forEach((picker) => {
  picker.addEventListener('input', (e) => {
    const key = e.target.dataset.palKey;
    if (!key) return;
    const modeKey = state.settings.darkMode ? 'dark' : 'light';
    if (!state.settings.customPalette) state.settings.customPalette = { light: {}, dark: {} };
    if (!state.settings.customPalette[modeKey]) state.settings.customPalette[modeKey] = {};
    state.settings.customPalette[modeKey][key] = e.target.value;
    saveSettings();
    applySettingsToUI();
  });
});

if (el.tabSettingsGeneral) {
  el.tabSettingsGeneral.addEventListener('click', () => switchSettingsTab('general'));
}

if (el.tabSettingsCustom) {
  el.tabSettingsCustom.addEventListener('click', () => switchSettingsTab('custom'));
}

if (el.setClassicShadowSize) {
  el.setClassicShadowSize.addEventListener('input', (e) => {
    state.settings.classicShadowSize = Number(e.target.value);
    saveSettings();
    applySettingsToUI();
  });
}

if (el.setClassicShadowColor) {
  el.setClassicShadowColor.addEventListener('input', (e) => {
    state.settings.classicShadowColor = e.target.value;
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnResetCustomization) {
  el.btnResetCustomization.addEventListener('click', () => {
    state.settings.darkMode = false;
    state.settings.uiStyle = 'soft';
    state.settings.lineWidth = 1.5;
    state.settings.cornerRadius = 6;
    state.settings.classicShadowSize = 3;
    state.settings.classicShadowColor = '#000000';
    state.settings.customPalette = { light: {}, dark: {} };
    state.settings.bannerColor = DEFAULT_SETTINGS.bannerColor;
    state.settings.themePreset = 'soft-paper';
    saveSettings();
    applySettingsToUI();
    showToast('Customization reset to Soft Paper default.');
  });
}

el.btnStyleClean.addEventListener('click', () => {
  state.settings.frameStyle = 'clean';
  saveSettings();
  applySettingsToUI();
});

el.btnStyleBrutalist.addEventListener('click', () => {
  state.settings.frameStyle = 'brutalist';
  saveSettings();
  applySettingsToUI();
});

el.setFontScale.addEventListener('input', (e) => {
  state.settings.fontScale = Number(e.target.value);
  saveSettings();
  applySettingsToUI();
});

el.btnNumOriginal.addEventListener('click', () => {
  state.settings.numberingMode = 'original';
  saveSettings();
  applySettingsToUI();
});

el.btnNumSequential.addEventListener('click', () => {
  state.settings.numberingMode = 'sequential';
  saveSettings();
  applySettingsToUI();
});

el.setShuffle.addEventListener('change', (e) => {
  state.settings.shuffle = e.target.checked;
  saveSettings();
  applySettingsToUI();
});

if (el.setShuffleChoices) {
  el.setShuffleChoices.addEventListener('change', (e) => {
    state.settings.shuffleChoices = e.target.checked;
    saveSettings();
    if (state.isPresenting) {
      applyChoiceShuffleToActiveDeck(Boolean(state.settings.shuffleChoices));
    }
    applySettingsToUI();
  });
}

el.setAutoExp.addEventListener('change', (e) => {
  state.settings.autoShowExplanation = e.target.checked;
  saveSettings();
  applySettingsToUI();
});

el.timerPresets.querySelectorAll('.timer-chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.settings.timerSeconds = Number(chip.dataset.sec);
    saveSettings();
    applySettingsToUI();
    if (state.isPresenting) resetTimerForCurrentSlide();
  });
});

el.setCustomTimer.addEventListener('change', (e) => {
  const val = Math.max(0, Math.min(3600, parseInt(e.target.value, 10) || 0));
  state.settings.timerSeconds = val;
  saveSettings();
  applySettingsToUI();
  if (state.isPresenting) resetTimerForCurrentSlide();
});

el.setAutoRevealTimer.addEventListener('change', (e) => {
  state.settings.autoRevealOnTimer = e.target.checked;
  saveSettings();
});

if (el.autoNextPresets) {
  el.autoNextPresets.querySelectorAll('.timer-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.settings.autoNextSeconds = Number(chip.dataset.nextSec) || 0;
      saveSettings();
      applySettingsToUI();
      if (state.isPresenting && state.isRevealed) startAutoNextTimer();
    });
  });
}

if (el.setCustomAutoNext) {
  el.setCustomAutoNext.addEventListener('change', (e) => {
    const val = Math.max(0, Math.min(600, parseInt(e.target.value, 10) || 0));
    state.settings.autoNextSeconds = val;
    saveSettings();
    applySettingsToUI();
    if (state.isPresenting && state.isRevealed) startAutoNextTimer();
  });
}

// Overhauled General & Customization Listeners
if (el.btnClearTitleOverride) {
  el.btnClearTitleOverride.addEventListener('click', () => {
    state.settings.titleOverride = '';
    saveSettings();
    applySettingsToUI();
    if (el.setTitleOverride) el.setTitleOverride.focus();
  });
}

if (el.setShowHints) {
  el.setShowHints.addEventListener('change', (e) => {
    state.settings.showHints = e.target.checked;
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnFontDown) {
  el.btnFontDown.addEventListener('click', () => {
    state.settings.fontScale = Math.max(80, (Number(state.settings.fontScale) || 100) - 5);
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnFontReset) {
  el.btnFontReset.addEventListener('click', () => {
    state.settings.fontScale = 100;
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnFontUp) {
  el.btnFontUp.addEventListener('click', () => {
    state.settings.fontScale = Math.min(150, (Number(state.settings.fontScale) || 100) + 5);
    saveSettings();
    applySettingsToUI();
  });
}

document.querySelectorAll('[data-slide-font]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.settings.slideFont = btn.dataset.slideFont || 'sans';
    saveSettings();
    applySettingsToUI();
  });
});

document.querySelectorAll('[data-slide-width]').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.settings.slideWidth = btn.dataset.slideWidth || 'standard';
    saveSettings();
    applySettingsToUI();
  });
});

if (el.btnResetGeneral) {
  el.btnResetGeneral.addEventListener('click', () => {
    state.settings.titleOverride = '';
    state.settings.frameStyle = 'clean';
    state.settings.slideFont = 'sans';
    state.settings.slideWidth = 'standard';
    state.settings.fontScale = 100;
    state.settings.numberingMode = 'original';
    state.settings.shuffle = false;
    state.settings.shuffleChoices = false;
    if (state.isPresenting) applyChoiceShuffleToActiveDeck(false);
    state.settings.autoShowExplanation = true;
    state.settings.showHints = true;
    state.settings.timerSeconds = 0;
    state.settings.autoRevealOnTimer = true;
    state.settings.autoNextSeconds = 0;
    saveSettings();
    applySettingsToUI();
    if (state.isPresenting) resetTimerForCurrentSlide();
    showToast('General settings reset to default.');
  });
}

if (el.setCornerRadius) {
  el.setCornerRadius.addEventListener('input', (e) => {
    state.settings.cornerRadius = Number(e.target.value);
    state.settings.themePreset = '';
    saveSettings();
    applySettingsToUI();
  });
}

if (el.btnSyncBannerColor) {
  el.btnSyncBannerColor.addEventListener('click', () => {
    const modeKey = state.settings.darkMode ? 'dark' : 'light';
    const defaults = getActiveThemeDefaults(state.settings);
    const overrides = (state.settings.customPalette && state.settings.customPalette[modeKey]) || {};
    state.settings.bannerColor = overrides.accentPrimary || defaults.accentPrimary;
    saveSettings();
    applySettingsToUI();
    showToast('Banner synced with Primary Action color.');
  });
}

document.querySelectorAll('[data-pal-reset]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const key = btn.dataset.palReset;
    const modeKey = state.settings.darkMode ? 'dark' : 'light';
    if (state.settings.customPalette && state.settings.customPalette[modeKey]) {
      delete state.settings.customPalette[modeKey][key];
    }
    state.settings.themePreset = '';
    saveSettings();
    applySettingsToUI();
  });
});

document.querySelectorAll('.palette-picker').forEach((picker) => {
  picker.addEventListener('input', () => {
    state.settings.themePreset = '';
  });
});

if (el.btnExportTheme) {
  el.btnExportTheme.addEventListener('click', async () => {
    const payload = {
      flashdeckTheme: 1,
      darkMode: Boolean(state.settings.darkMode),
      uiStyle: state.settings.uiStyle,
      lineWidth: state.settings.lineWidth,
      cornerRadius: state.settings.cornerRadius,
      classicShadowSize: state.settings.classicShadowSize,
      classicShadowColor: state.settings.classicShadowColor,
      bannerColor: state.settings.bannerColor,
      slideFont: state.settings.slideFont,
      slideWidth: state.settings.slideWidth,
      customPalette: state.settings.customPalette || { light: {}, dark: {} }
    };
    const json = JSON.stringify(payload);
    try {
      await navigator.clipboard.writeText(json);
      showToast('Theme JSON copied to clipboard!');
    } catch (_) {
      window.prompt('Copy your Flashdeck Theme JSON:', json);
    }
  });
}

if (el.btnImportTheme) {
  el.btnImportTheme.addEventListener('click', () => {
    const raw = window.prompt('Paste a Flashdeck Theme JSON string:');
    if (!raw || !raw.trim()) return;
    try {
      const parsed = JSON.parse(raw.trim());
      if (!parsed || typeof parsed !== 'object') throw new Error('Invalid theme');
      const isHex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
      if (typeof parsed.darkMode === 'boolean') state.settings.darkMode = parsed.darkMode;
      if (parsed.uiStyle === 'soft' || parsed.uiStyle === 'classic') state.settings.uiStyle = parsed.uiStyle;
      if (Number.isFinite(Number(parsed.lineWidth))) state.settings.lineWidth = Math.min(4, Math.max(1, Number(parsed.lineWidth)));
      if (Number.isFinite(Number(parsed.cornerRadius))) state.settings.cornerRadius = Math.min(14, Math.max(0, Number(parsed.cornerRadius)));
      if (Number.isFinite(Number(parsed.classicShadowSize))) state.settings.classicShadowSize = Math.min(8, Math.max(0, Number(parsed.classicShadowSize)));
      if (isHex(parsed.classicShadowColor)) state.settings.classicShadowColor = parsed.classicShadowColor;
      if (isHex(parsed.bannerColor)) state.settings.bannerColor = parsed.bannerColor;
      if (typeof parsed.slideFont === 'string') state.settings.slideFont = parsed.slideFont;
      if (typeof parsed.slideWidth === 'string') state.settings.slideWidth = parsed.slideWidth;
      if (parsed.customPalette && typeof parsed.customPalette === 'object') {
        const cleanMode = (obj) => {
          const out = {};
          if (!obj || typeof obj !== 'object') return out;
          ['bgWorkspace', 'bgSurface', 'inkPrimary', 'borderColor', 'accentPrimary', 'accentHighlight', 'accentActive'].forEach((k) => {
            if (isHex(obj[k])) out[k] = obj[k];
          });
          return out;
        };
        state.settings.customPalette = {
          light: cleanMode(parsed.customPalette.light),
          dark: cleanMode(parsed.customPalette.dark)
        };
      }
      state.settings.themePreset = '';
      saveSettings();
      applySettingsToUI();
      showToast('Theme imported and applied!');
    } catch (_) {
      showToast('Invalid theme JSON — nothing changed.');
    }
  });
}

// Keyboard Shortcuts (Presentation Mode)
document.addEventListener('keydown', (e) => {
  const settingsOpen = !el.settingsModal.classList.contains('hidden');
  const exportOpen = !el.exportModal.classList.contains('hidden');
  const guideOpen = Boolean(el.guideModal && !el.guideModal.classList.contains('hidden'));
  const lightboxOpen = Boolean(el.imgLightbox && !el.imgLightbox.classList.contains('hidden'));
  const fbModalEl = document.getElementById('feedbackModal');
  const drModalEl = document.getElementById('deckReportModal');
  const feedbackOpen = Boolean(fbModalEl && !fbModalEl.classList.contains('hidden'));
  const deckReportOpen = Boolean(drModalEl && !drModalEl.classList.contains('hidden'));
  const localDeckOpen = Boolean(el.localDeckModal && !el.localDeckModal.classList.contains('hidden'));
  const activeEl = document.activeElement;
  const tag = activeEl?.tagName;

  if (e.key === 'Escape') {
    if (localDeckOpen) {
      if (typeof window.closeSaveLocalDeckModal === 'function') window.closeSaveLocalDeckModal();
      return;
    }
    if (deckReportOpen) {
      if (typeof window.closeDeckErrorReport === 'function') window.closeDeckErrorReport();
      return;
    }
    if (feedbackOpen) {
      if (typeof window.closeFlashdeckFeedback === 'function') window.closeFlashdeckFeedback();
      return;
    }
    if (lightboxOpen) {
      closeImageLightbox();
      return;
    }
    if (guideOpen) {
      closeGuideModal();
      return;
    }
    if (exportOpen) {
      closeExportModal();
      return;
    }
    if (settingsOpen) {
      closeSettingsModal();
      return;
    }
    if (activeEl === el.slideNoteInput) {
      el.slideNoteInput.blur();
      return;
    }
    if (!el.jumperPopover.classList.contains('hidden')) {
      el.jumperPopover.classList.add('hidden');
      return;
    }
    if (state.annotate.open) {
      setAnnotateOpen(false);
      return;
    }
    if (state.isPresenting) {
      exitPresentation();
    }
    return;
  }

  if (!state.isPresenting || settingsOpen || exportOpen || guideOpen || lightboxOpen || feedbackOpen || deckReportOpen || localDeckOpen) return;

  // Ignore single-key shortcuts while typing inside an input/textarea
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    undoLastStroke();
    return;
  }

  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // Pick multiple-choice answer via 1, 2, 3, 4... (top row or Numpad)
  if (/^[1-9]$/.test(e.key)) {
    if (e.repeat || state.isRevealed || !el.jumperPopover.classList.contains('hidden')) return;
    const q = state.deck[state.currentIndex];
    const idx = Number(e.key) - 1;
    if (q && Array.isArray(q.choices) && idx >= 0 && idx < q.choices.length) {
      e.preventDefault();
      state.pickedChoice = q.choices[idx].letter;
      revealAnswer(true);
    }
    return;
  }

  switch (e.key) {
    case ' ':
    case 'Enter':
      if (tag === 'BUTTON') return;
      e.preventDefault();
      smartAdvance();
      break;
    case 'ArrowRight':
      e.preventDefault();
      goToSlide(state.currentIndex + 1);
      break;
    case 'ArrowLeft':
      e.preventDefault();
      goToSlide(state.currentIndex - 1);
      break;
    case 'r':
    case 'R':
      e.preventDefault();
      revealAnswer();
      break;
    case 'e':
    case 'E':
      e.preventDefault();
      toggleExplanation();
      break;
    case 'n':
    case 'N':
      e.preventDefault();
      setAnnotateOpen(!state.annotate.open);
      break;
    case 'p':
    case 'P':
      e.preventDefault();
      openExportModal();
      break;
    case 's':
    case 'S':
      e.preventDefault();
      openSettingsModal();
      break;
    case 'h':
    case 'H':
      e.preventDefault();
      toggleUiVisibility();
      break;
    case 'f':
    case 'F':
      e.preventDefault();
      toggleFullscreen();
      break;
  }
});

/* -------------------------------------------------------------------
   13. INITIALIZATION
   ------------------------------------------------------------------- */
function closeHeaderMenu() {
  if (el.headerMenuPopover) el.headerMenuPopover.classList.add('hidden');
  if (el.btnHeaderMenu) el.btnHeaderMenu.setAttribute('aria-expanded', 'false');
}

function toggleHeaderMenu(e) {
  if (e) e.stopPropagation();
  if (!el.headerMenuPopover) return;
  const willOpen = el.headerMenuPopover.classList.contains('hidden');
  el.headerMenuPopover.classList.toggle('hidden', !willOpen);
  if (el.btnHeaderMenu) el.btnHeaderMenu.setAttribute('aria-expanded', String(willOpen));
}

window.closeFlashdeckHeaderMenu = closeHeaderMenu;

if (el.btnHeaderMenu) {
  el.btnHeaderMenu.addEventListener('click', toggleHeaderMenu);
}
if (el.headerMenuPopover) {
  el.headerMenuPopover.addEventListener('click', (e) => {
    if (e.target && e.target.closest('button')) closeHeaderMenu();
  });
}
document.addEventListener('click', (e) => {
  if (el.headerMenuWrap && el.headerMenuPopover && !el.headerMenuPopover.classList.contains('hidden')) {
    if (!el.headerMenuWrap.contains(e.target)) closeHeaderMenu();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && el.headerMenuPopover && !el.headerMenuPopover.classList.contains('hidden')) {
    closeHeaderMenu();
  }
});

loadSavedState();
handleRawInputChange();
applySettingsToUI();
initAnnotationsAndExport();
if (typeof window.initPracticeSetsUI === 'function') window.initPracticeSetsUI();

const BLANK_TEMPLATE_TEXT = `MY DECK TITLE

1. Write your first question here?
a. First choice
b. Second choice
c. Third choice
d. Fourth choice

ANS: B
Write a short explanation here (optional).

2. Write your second question here?
a. Option A
b. Option B
c. Option C
d. Option D

ANS: A`;

function openGuideModal() {
  if (el.guideModal) el.guideModal.classList.remove('hidden');
}

function closeGuideModal() {
  if (el.guideModal) el.guideModal.classList.add('hidden');
}

function insertBlankTemplate() {
  if (typeof window.clearActivePracticeSet === 'function') window.clearActivePracticeSet();
  if (typeof window.switchSetupSourceMode === 'function') window.switchSetupSourceMode('custom');
  el.rawInput.value = BLANK_TEMPLATE_TEXT;
  handleRawInputChange();
  closeGuideModal();
  el.rawInput.focus();
  showToast('Blank template inserted - edit and start flashing!');
}

async function copyFormatTemplate() {
  const txt = (el.guideSampleCode && el.guideSampleCode.textContent) ? el.guideSampleCode.textContent : BLANK_TEMPLATE_TEXT;
  try {
    await navigator.clipboard.writeText(txt);
    showToast('Format example copied to clipboard!');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = txt;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast('Format example copied!');
  }
}

[el.btnOpenGuide, el.btnOpenGuideInline, el.btnEmptyShowGuide, el.btnTroubleshootGuide].forEach((btn) => {
  if (btn) btn.addEventListener('click', openGuideModal);
});

if (el.btnCloseGuide) el.btnCloseGuide.addEventListener('click', closeGuideModal);
if (el.guideModal) {
  el.guideModal.addEventListener('click', (e) => {
    if (e.target === el.guideModal) closeGuideModal();
  });
}

if (el.btnInsertTemplate) el.btnInsertTemplate.addEventListener('click', insertBlankTemplate);
if (el.btnUseTemplate) el.btnUseTemplate.addEventListener('click', insertBlankTemplate);
if (el.btnCopyTemplate) el.btnCopyTemplate.addEventListener('click', copyFormatTemplate);
if (el.btnGuideLoadSample) {
  el.btnGuideLoadSample.addEventListener('click', () => {
    closeGuideModal();
    el.btnLoadSample.click();
  });
}

/* --- Image Insert Button, Clipboard Paste (Ctrl+V) & Lightbox --- */
if (el.btnInsertImage && el.imageInput) {
  el.btnInsertImage.addEventListener('click', () => el.imageInput.click());
  el.imageInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      insertImageFilesIntoEditor(e.target.files);
      e.target.value = '';
    }
  });
}

el.rawInput.addEventListener('paste', (e) => {
  const items = e.clipboardData && e.clipboardData.items ? Array.from(e.clipboardData.items) : [];
  const imgFiles = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].kind === 'file' && /^image\//i.test(items[i].type || '')) {
      const f = items[i].getAsFile();
      if (f) imgFiles.push(f);
    }
  }
  if (imgFiles.length > 0) {
    e.preventDefault();
    const renamed = imgFiles.map((f, idx) => {
      const ext = (f.type && f.type.split('/')[1]) ? f.type.split('/')[1].replace('jpeg', 'jpg') : 'png';
      const named = new File([f], `pasted_${Date.now()}_${idx + 1}.${ext}`, { type: f.type || 'image/png' });
      return named;
    });
    insertImageFilesIntoEditor(renamed);
  }
});

if (el.btnCloseLightbox) {
  el.btnCloseLightbox.addEventListener('click', (e) => {
    e.stopPropagation();
    closeImageLightbox();
  });
}

if (el.imgLightbox) {
  el.imgLightbox.addEventListener('click', () => closeImageLightbox());
}

/* --- Mobile Screen Tap Zones (Left: Prev, Middle: Reveal/Next, Right: Next) --- */
(function initMobileTapZones() {
  if (!el.slideCanvas) return;

  let touchStart = null;
  let multiTouch = false;

  const INTERACTIVE_SELECTOR = [
    'button',
    'a',
    'input',
    'textarea',
    'select',
    'label',
    '.choice-row',
    '.slide-img',
    '.slide-img-stack',
    '.slide-note-box',
    '.slide-timer-pill',
    '.control-dock-wrap',
    '.annotate-bar',
    '.jumper-popover'
  ].join(', ');

  function isOverlayOpen() {
    const modals = [el.settingsModal, el.exportModal, el.guideModal, el.imgLightbox, el.jumperPopover, document.getElementById('feedbackModal'), document.getElementById('deckReportModal'), el.localDeckModal];
    return modals.some((m) => m && !m.classList.contains('hidden'));
  }

  function isDrawingActive() {
    return Boolean(state.annotate && state.annotate.open && state.annotate.tool !== 'cursor');
  }

  el.slideCanvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (!e.isPrimary) {
      multiTouch = true;
      touchStart = null;
      return;
    }
    multiTouch = false;
    touchStart = {
      x: e.clientX,
      y: e.clientY,
      t: Date.now(),
      target: e.target
    };
  }, { passive: true });

  el.slideCanvas.addEventListener('pointercancel', () => {
    touchStart = null;
    multiTouch = false;
  }, { passive: true });

  el.slideCanvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || !touchStart || multiTouch) {
      touchStart = null;
      return;
    }

    const start = touchStart;
    touchStart = null;

    if (!state.isPresenting || isOverlayOpen() || isDrawingActive()) return;

    // Ignore drags, vertical scrolling, or long presses
    const dx = Math.abs(e.clientX - start.x);
    const dy = Math.abs(e.clientY - start.y);
    const dt = Date.now() - start.t;
    if (dx > 12 || dy > 12 || dt > 450) return;

    // Ignore taps on interactive slide elements (choices, images, notes, buttons)
    const targetEl = start.target && start.target.nodeType === 1 ? start.target : null;
    if (targetEl && targetEl.closest(INTERACTIVE_SELECTOR)) return;

    // Ignore if user has active text selection
    const sel = window.getSelection ? window.getSelection() : null;
    if (sel && sel.toString().trim().length > 0) return;

    const vw = window.innerWidth || document.documentElement.clientWidth || 1;
    const ratio = e.clientX / vw;

    if (ratio < 0.28) {
      if (el.btnPrev && !el.btnPrev.disabled) el.btnPrev.click();
    } else if (ratio > 0.72) {
      if (el.btnNext && !el.btnNext.disabled) el.btnNext.click();
    } else {
      if (!state.isRevealed) {
        if (el.btnReveal) el.btnReveal.click();
      } else if (el.btnNext && !el.btnNext.disabled) {
        el.btnNext.click();
      }
    }
  }, { passive: true });
})();

/* --- PWA Service Worker Registration --- */
if ('serviceWorker' in navigator && /^https?:$/i.test(window.location.protocol)) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}

/* --- Strip social/ad tracking params (keeps URL & print footers clean) --- */
(function cleanTrackingParams() {
  if (!window.location || !window.history || typeof window.history.replaceState !== 'function') return;
  if (!/^https?:$/i.test(window.location.protocol) || !window.location.search) return;
  try {
    const url = new URL(window.location.href);
    const trackingKeys = ['fbclid', 'gclid', 'igshid', 'mc_cid', 'mc_eid'];
    let changed = false;
    Array.from(url.searchParams.keys()).forEach((k) => {
      if (trackingKeys.includes(k.toLowerCase()) || /^utm_/i.test(k)) {
        url.searchParams.delete(k);
        changed = true;
      }
    });
    if (changed) {
      const clean = url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : '') + url.hash;
      window.history.replaceState(null, '', clean);
    }
  } catch (e) { /* ignore URL parse issues */ }
})();
