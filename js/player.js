'use strict';

const IS_COARSE_TOUCH = Boolean(window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches);
let _inkRafId = 0;
function scheduleInkRedraw() {
  if (_inkRafId) cancelAnimationFrame(_inkRafId);
  _inkRafId = requestAnimationFrame(() => {
    _inkRafId = 0;
    resizeAndRedrawInk();
  });
}

/* -------------------------------------------------------------------
   6. SETUP VIEW RENDERING
   ------------------------------------------------------------------- */
function getEffectiveBannerTitle(q = null) {
  const override = state.settings.titleOverride.trim();
  if (override) return override;
  if (q && q.sectionTitle) return q.sectionTitle;
  return state.parsedTitle || 'REFRESHER PROBLEM';
}

function handleRawInputChange() {
  const text = el.rawInput.value;
  try {
    localStorage.setItem(STORAGE_KEYS.TEXT, text);
  } catch (e) { /* ignore */ }

  const parsed = parseQuestionsText(text);
  state.parsedTitle = parsed.title;
  state.questions = parsed.questions;
  state.examViewManaged = false;

  renderSetupPreview();
}

function renderSetupPreview() {
  const count = state.questions.length;
  const hasRawText = el.rawInput.value.trim().length > 0;

  // Header step indicator & status badge
  el.parseStatusBadge.textContent = `${count} QUESTION${count === 1 ? '' : 'S'}`;
  el.parseStatusBadge.classList.toggle('nb-badge-muted', count === 0);
  el.parseStatusBadge.classList.toggle('nb-badge-ready', count > 0);

  // Contextual button states
  el.btnClearText.disabled = !hasRawText;
  if (typeof window.syncSaveLocalDeckButton === 'function') window.syncSaveLocalDeckButton();
  if (el.btnExportPdfSetup) el.btnExportPdfSetup.disabled = count === 0;
  if (el.appendToggleWrap) el.appendToggleWrap.classList.toggle('hidden', !hasRawText);

  el.btnStartFlash.disabled = count === 0;
  el.btnStartFlash.textContent = count > 0
    ? `START FLASHING (${count}) \u2192`
    : 'START FLASHING \u2192';

  // Switch between Beginner Onboarding (0 questions) and Ready Preview (>=1)
  if (el.emptyOnboarding && el.deckReadyWrap) {
    el.emptyOnboarding.classList.toggle('hidden', count > 0);
    el.deckReadyWrap.classList.toggle('hidden', count === 0);
  }

  if (count === 0) {
    if (el.onboardingWelcome && el.onboardingFormatHelp) {
      el.onboardingWelcome.classList.toggle('hidden', hasRawText);
      el.onboardingFormatHelp.classList.toggle('hidden', !hasRawText);
    }
    if (el.detectedTitleDisplay) el.detectedTitleDisplay.textContent = state.settings.titleOverride.trim() || '\u2014';
    return;
  }

  const uniqueTitles = new Set(state.questions.map((q) => q.sectionTitle).filter(Boolean));
  if (el.detectedTitleDisplay) el.detectedTitleDisplay.textContent = (!state.settings.titleOverride.trim() && uniqueTitles.size > 1)
    ? `${getEffectiveBannerTitle()} (+${uniqueTitles.size - 1})`
    : getEffectiveBannerTitle();

  el.previewList.innerHTML = '';
  const frag = document.createDocumentFragment();
  state.questions.forEach((q, idx) => {
    const item = document.createElement('div');
    item.className = 'preview-item';
    item.dataset.slideIdx = String(idx);
    item.title = 'Click to start flashing from this question';

    const qText = document.createElement('div');
    qText.className = 'preview-q-text';
    const numLabel = state.settings.numberingMode === 'sequential' ? idx + 1 : q.originalNumber;
    qText.textContent = `${numLabel}. ${stripImageTokensForPreview(q.question)}`;

    const ansTag = document.createElement('span');
    ansTag.className = 'preview-ans-tag';
    ansTag.textContent = q.answer ? `ANS: ${q.answer}` : (q.directAnswer ? (hasImageTokens(q.directAnswer) ? 'IMG ANS' : 'FLASHCARD') : 'NO ANS');

    item.appendChild(qText);
    item.appendChild(ansTag);

    if (state.activeOfficialDeck && typeof window.openDeckErrorReport === 'function') {
      const repBtn = document.createElement('button');
      repBtn.type = 'button';
      repBtn.className = 'preview-report-btn';
      repBtn.title = 'Report an error in this question';
      repBtn.setAttribute('aria-label', `Report error in question ${numLabel}`);
      repBtn.textContent = '\u2691';
      item.appendChild(repBtn);
    }


    frag.appendChild(item);
  });
  el.previewList.appendChild(frag);
  if (!el.previewList.dataset.delegated) {
    el.previewList.dataset.delegated = '1';
    el.previewList.addEventListener('click', (e) => {
      const repBtn = e.target.closest('.preview-report-btn');
      if (repBtn) {
        const row = repBtn.closest('.preview-item');
        const idx = row ? Number(row.dataset.slideIdx) : -1;
        const card = idx >= 0 ? state.questions[idx] : null;
        if (card && state.activeOfficialDeck && typeof window.openDeckErrorReport === 'function') {
          e.stopPropagation();
          window.openDeckErrorReport(card, state.activeOfficialDeck);
        }
        return;
      }
      const row = e.target.closest('.preview-item');
      if (!row || !el.previewList.contains(row)) return;
      const idx = Number(row.dataset.slideIdx);
      if (Number.isInteger(idx) && idx >= 0) startPresentation(idx);
    });
  }
}

/* -------------------------------------------------------------------
   7. SETTINGS SYNC & APPLICATION
   ------------------------------------------------------------------- */
function blendHexColors(hexA, hexB, weightB) {
  const parse = (h) => {
    const c = String(h || '').replace('#', '');
    if (c.length !== 6) return null;
    return [parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16)];
  };
  const a = parse(hexA);
  const b = parse(hexB);
  if (!a || !b) return hexA;
  const r = Math.round(a[0] * (1 - weightB) + b[0] * weightB);
  const g = Math.round(a[1] * (1 - weightB) + b[1] * weightB);
  const bl = Math.round(a[2] * (1 - weightB) + b[2] * weightB);
  return '#' + [r, g, bl].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function getActiveThemeDefaults(s) {
  const styleKey = s.uiStyle === 'classic' ? 'classic' : 'soft';
  const modeKey = s.darkMode ? 'dark' : 'light';
  return THEME_PRESETS[styleKey][modeKey];
}

const SLIDE_FONT_STACKS = {
  sans: "'Inter', Arial, Helvetica, sans-serif",
  system: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Arial, sans-serif",
  serif: "Georgia, 'Times New Roman', Cambria, serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Consolas, monospace"
};

const SLIDE_WIDTH_MAP = {
  focused: '860px',
  standard: '1120px',
  wide: '1440px'
};

function computeContrastRatio(hexA, hexB) {
  const toLum = (h) => {
    const c = String(h || '').replace('#', '');
    if (c.length !== 6) return 0;
    const chan = [0, 2, 4].map((i) => {
      const v = parseInt(c.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
  };
  const l1 = toLum(hexA);
  const l2 = toLum(hexB);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function renderThemePresetGrid() {
  if (!el.themePresetGrid || typeof CURATED_THEME_PRESETS === 'undefined') return;
  if (el.themePresetGrid.childElementCount === 0) {
    CURATED_THEME_PRESETS.forEach((preset) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'theme-preset-card';
      btn.dataset.presetId = preset.id;
      btn.innerHTML = `
        <span class="theme-preset-swatches" style="background:${preset.palette.bgWorkspace}; border-color:${preset.palette.borderColor};">
          <span class="theme-preset-surf" style="background:${preset.palette.bgSurface}; border-color:${preset.palette.borderColor};">
            <span class="theme-preset-dot" style="background:${preset.palette.accentPrimary};"></span>
            <span class="theme-preset-dot" style="background:${preset.palette.accentActive};"></span>
            <span class="theme-preset-dot" style="background:${preset.palette.inkPrimary};"></span>
          </span>
        </span>
        <span class="theme-preset-info">
          <span class="theme-preset-name">${preset.name}</span>
          <span class="theme-preset-mode">${preset.tag}</span>
        </span>
      `;
      btn.addEventListener('click', () => applyCuratedThemePreset(preset.id));
      el.themePresetGrid.appendChild(btn);
    });
  }

  const activeId = state.settings.themePreset || '';
  el.themePresetGrid.querySelectorAll('.theme-preset-card').forEach((card) => {
    card.classList.toggle('active', card.dataset.presetId === activeId);
  });
}

function applyCuratedThemePreset(presetId) {
  if (typeof CURATED_THEME_PRESETS === 'undefined') return;
  const preset = CURATED_THEME_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;

  const modeKey = preset.darkMode ? 'dark' : 'light';
  if (!state.settings.customPalette) state.settings.customPalette = { light: {}, dark: {} };

  state.settings.darkMode = Boolean(preset.darkMode);
  state.settings.uiStyle = preset.uiStyle === 'classic' ? 'classic' : 'soft';
  state.settings.lineWidth = preset.lineWidth;
  state.settings.cornerRadius = preset.cornerRadius;
  state.settings.bannerColor = preset.bannerColor;
  state.settings.themePreset = preset.id;

  if (preset.classicShadowSize !== undefined) state.settings.classicShadowSize = preset.classicShadowSize;
  if (preset.classicShadowColor) state.settings.classicShadowColor = preset.classicShadowColor;

  state.settings.customPalette[modeKey] = { ...preset.palette };

  saveSettings();
  applySettingsToUI();
  showToast(`Applied "${preset.name}" theme`);
}

function applyThemeCustomization(s) {
  const root = document.documentElement;
  const modeKey = s.darkMode ? 'dark' : 'light';
  const styleKey = s.uiStyle === 'classic' ? 'classic' : 'soft';
  const defaults = getActiveThemeDefaults(s);
  const overrides = (s.customPalette && s.customPalette[modeKey]) ? s.customPalette[modeKey] : {};

  root.setAttribute('data-theme', modeKey);
  root.setAttribute('data-ui-style', styleKey);

  // Dynamic line thickness
  const lw = Math.min(4, Math.max(1, Number(s.lineWidth) || (styleKey === 'classic' ? 3 : 1.5)));
  root.style.setProperty('--line-width', `${lw}px`);
  root.style.setProperty('--line-width-sm', `${Math.max(1, lw - 0.5)}px`);
  root.style.setProperty('--line-width-lg', `${Math.min(4.5, lw + 0.5)}px`);

  // Dynamic corner roundness
  const crRaw = (s.cornerRadius !== undefined) ? Number(s.cornerRadius) : 6;
  const cr = Number.isFinite(crRaw) ? Math.min(14, Math.max(0, crRaw)) : 6;
  root.style.setProperty('--ui-radius', `${cr}px`);
  root.style.setProperty('--ui-radius-sm', `${Math.max(0, Math.round(cr * 0.72))}px`);
  root.style.setProperty('--ui-radius-lg', `${Math.min(18, cr + 2)}px`);

  // Slide typography & width
  const fontKey = SLIDE_FONT_STACKS[s.slideFont] ? s.slideFont : 'sans';
  const widthKey = SLIDE_WIDTH_MAP[s.slideWidth] ? s.slideWidth : 'standard';
  root.style.setProperty('--slide-font-family', SLIDE_FONT_STACKS[fontKey]);
  root.style.setProperty('--slide-max-w', SLIDE_WIDTH_MAP[widthKey]);

  // Classic style shadow customization
  const shRaw = (s.classicShadowSize !== undefined) ? Number(s.classicShadowSize) : 3;
  const shSize = Number.isFinite(shRaw) ? Math.min(8, Math.max(0, shRaw)) : 3;
  const shColor = /^#[0-9a-f]{6}$/i.test(s.classicShadowColor || '') ? s.classicShadowColor : '#000000';
  const shMd = shSize === 0 ? 0 : Math.min(12, Math.round(shSize * 1.65));
  const shLg = shSize === 0 ? 0 : Math.min(16, Math.round(shSize * 2.65));
  root.style.setProperty('--classic-shadow-color', shColor);
  root.style.setProperty('--classic-shadow-sm', `${shSize}px ${shSize}px 0 ${shColor}`);
  root.style.setProperty('--classic-shadow-md', `${shMd}px ${shMd}px 0 ${shColor}`);
  root.style.setProperty('--classic-shadow-lg', `${shLg}px ${shLg}px 0 ${shColor}`);

  const effWorkspace = overrides.bgWorkspace || defaults.bgWorkspace;
  const effSurface = overrides.bgSurface || defaults.bgSurface;
  const effInk = overrides.inkPrimary || defaults.inkPrimary;
  const effBorder = overrides.borderColor || defaults.borderColor;
  const effPrimary = overrides.accentPrimary || defaults.accentPrimary;
  const effHighlight = overrides.accentHighlight || defaults.accentHighlight;
  const effActive = overrides.accentActive || defaults.accentActive;

  const setOrClear = (cssVar, val) => {
    if (val) root.style.setProperty(cssVar, val);
    else root.style.removeProperty(cssVar);
  };

  setOrClear('--bg-workspace', overrides.bgWorkspace || '');

  if (overrides.bgSurface || overrides.bgWorkspace) {
    root.style.setProperty('--bg-surface', effSurface);
    root.style.setProperty('--bg-slide', effSurface);
    root.style.setProperty('--bg-subtle', blendHexColors(effSurface, s.darkMode ? '#FFFFFF' : '#000000', s.darkMode ? 0.055 : 0.045));
    root.style.setProperty('--bg-panel-head', blendHexColors(effSurface, s.darkMode ? '#FFFFFF' : '#000000', s.darkMode ? 0.035 : 0.03));
    root.style.setProperty('--bg-recessed', blendHexColors(effSurface, effWorkspace, s.darkMode ? 0.58 : 0.62));
  } else {
    root.style.removeProperty('--bg-surface');
    root.style.removeProperty('--bg-slide');
    root.style.removeProperty('--bg-subtle');
    root.style.removeProperty('--bg-panel-head');
    root.style.removeProperty('--bg-recessed');
  }

  if (overrides.inkPrimary) {
    root.style.setProperty('--ink-black', effInk);
    root.style.setProperty('--ink-muted', blendHexColors(effInk, effSurface, 0.38));
  } else {
    root.style.removeProperty('--ink-black');
    root.style.removeProperty('--ink-muted');
  }

  if (overrides.borderColor) {
    root.style.setProperty('--border-color', effBorder);
    root.style.setProperty('--border-mid', effBorder);
    root.style.setProperty('--border-soft', blendHexColors(effBorder, effSurface, 0.35));
  } else {
    root.style.removeProperty('--border-color');
    root.style.removeProperty('--border-mid');
    root.style.removeProperty('--border-soft');
  }

  if (overrides.accentPrimary) {
    root.style.setProperty('--accent-orange', effPrimary);
    root.style.setProperty('--btn-orange-text', getContrastTextColor(effPrimary));
  } else {
    root.style.removeProperty('--accent-orange');
    root.style.removeProperty('--btn-orange-text');
  }

  if (overrides.accentHighlight) {
    root.style.setProperty('--accent-yellow', effHighlight);
    root.style.setProperty('--btn-yellow-text', getContrastTextColor(effHighlight));
    root.style.setProperty('--highlight-fill', blendHexColors(effSurface, effHighlight, s.darkMode ? 0.12 : 0.22));
  } else {
    root.style.removeProperty('--accent-yellow');
    root.style.removeProperty('--btn-yellow-text');
    root.style.removeProperty('--highlight-fill');
  }

  if (overrides.accentActive) {
    root.style.setProperty('--accent-mint', effActive);
    root.style.setProperty('--btn-mint-text', getContrastTextColor(effActive));
  } else {
    root.style.removeProperty('--accent-mint');
    root.style.removeProperty('--btn-mint-text');
  }

  // Update browser theme-color meta tag
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', s.darkMode ? effWorkspace : effPrimary);
  }

  // Sync Customization UI controls
  if (el.btnModeLight) el.btnModeLight.classList.toggle('active', !s.darkMode);
  if (el.btnModeDark) el.btnModeDark.classList.toggle('active', Boolean(s.darkMode));
  if (el.btnUiSoft) el.btnUiSoft.classList.toggle('active', styleKey === 'soft');
  if (el.btnUiClassic) el.btnUiClassic.classList.toggle('active', styleKey === 'classic');
  if (el.classicShadowGroup) el.classicShadowGroup.classList.toggle('hidden', styleKey !== 'classic');
  if (el.setClassicShadowSize) el.setClassicShadowSize.value = String(shSize);
  if (el.classicShadowSizeLabel) el.classicShadowSizeLabel.textContent = `${shSize}px`;
  if (el.setClassicShadowColor) el.setClassicShadowColor.value = shColor.toUpperCase();
  if (el.hexClassicShadowColor) el.hexClassicShadowColor.textContent = shColor.toUpperCase();
  if (el.setLineWidth) el.setLineWidth.value = String(lw);
  if (el.lineWidthLabel) el.lineWidthLabel.textContent = `${lw}px`;
  if (el.setCornerRadius) el.setCornerRadius.value = String(cr);
  if (el.cornerRadiusLabel) el.cornerRadiusLabel.textContent = `${cr}px`;
  if (el.paletteModeTag) el.paletteModeTag.textContent = s.darkMode ? 'Dark Palette' : 'Light Palette';

  const paletteBindings = [
    ['bgWorkspace', el.palBgWorkspace, 'hexBgWorkspace'],
    ['bgSurface', el.palBgSurface, 'hexBgSurface'],
    ['inkPrimary', el.palInkPrimary, 'hexInkPrimary'],
    ['borderColor', el.palBorderColor, 'hexBorderColor'],
    ['accentPrimary', el.palAccentPrimary, 'hexAccentPrimary'],
    ['accentHighlight', el.palAccentHighlight, 'hexAccentHighlight'],
    ['accentActive', el.palAccentActive, 'hexAccentActive']
  ];
  paletteBindings.forEach(([key, inputEl, hexId]) => {
    const val = (overrides[key] || defaults[key]).toUpperCase();
    if (inputEl) inputEl.value = val;
    const hexEl = document.getElementById(hexId);
    if (hexEl) hexEl.textContent = val;
    const resetBtn = document.querySelector(`[data-pal-reset="${key}"]`);
    if (resetBtn) {
      const isCustom = Boolean(overrides[key] && overrides[key].toUpperCase() !== defaults[key].toUpperCase());
      resetBtn.classList.toggle('hidden', !isCustom);
    }
  });

  // Live Text Readability Badge (contrast ratio between Primary Text & Card Surface)
  if (el.settingsContrastBadge) {
    const ratio = computeContrastRatio(effInk, effSurface);
    const label = ratio >= 7 ? 'Great Contrast' : (ratio >= 4.5 ? 'OK Contrast' : 'Low Contrast');
    el.settingsContrastBadge.textContent = `${label} (${ratio.toFixed(1)}:1)`;
    el.settingsContrastBadge.title = 'Text-to-background readability contrast (4.5:1 or higher recommended)';
    el.settingsContrastBadge.classList.toggle('is-warn', ratio < 4.5);
    el.settingsContrastBadge.classList.toggle('is-good', ratio >= 7);
  }

  // Live Mini-Slide Preview sync
  if (el.settingsPreviewCard) {
    el.settingsPreviewCard.classList.toggle('is-bordered', s.frameStyle === 'brutalist');
  }
  if (el.settingsPreviewBanner) {
    el.settingsPreviewBanner.textContent = getEffectiveBannerTitle();
  }
  if (el.settingsPreviewQuestion) {
    el.settingsPreviewQuestion.style.fontFamily = SLIDE_FONT_STACKS[fontKey];
  }

  renderThemePresetGrid();
}

function applySettingsToUI() {
  const s = state.settings;

  // CSS variables & theme customization
  applyThemeCustomization(s);
  document.documentElement.style.setProperty('--banner-bg', s.bannerColor);
  document.documentElement.style.setProperty('--banner-text', getContrastTextColor(s.bannerColor));
  document.documentElement.style.setProperty('--slide-scale', String(s.fontScale / 100));

  // Sync inputs
  el.setTitleOverride.value = s.titleOverride;
  if (el.btnClearTitleOverride) {
    el.btnClearTitleOverride.classList.toggle('hidden', !s.titleOverride.trim());
  }
  el.setCustomColor.value = s.bannerColor;
  el.setFontScale.value = String(s.fontScale);
  el.fontScaleLabel.textContent = `${s.fontScale}%`;
  el.setShuffle.checked = s.shuffle;
  if (el.setShuffleChoices) el.setShuffleChoices.checked = Boolean(s.shuffleChoices);
  el.setAutoExp.checked = s.autoShowExplanation;
  if (el.setShowHints) el.setShowHints.checked = s.showHints !== false;
  el.setAutoRevealTimer.checked = s.autoRevealOnTimer;
  el.setCustomTimer.value = s.timerSeconds > 0 ? String(s.timerSeconds) : '';
  if (el.setCustomAutoNext) el.setCustomAutoNext.value = (Number(s.autoNextSeconds) || 0) > 0 ? String(s.autoNextSeconds) : '';

  // Swatches active state
  document.querySelectorAll('.swatch-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.color.toLowerCase() === s.bannerColor.toLowerCase());
  });

  // Frame style
  el.btnStyleClean.classList.toggle('active', s.frameStyle === 'clean');
  el.btnStyleBrutalist.classList.toggle('active', s.frameStyle === 'brutalist');
  el.flashView.classList.toggle('mode-brutalist', s.frameStyle === 'brutalist');

  // Slide typography & width segmented controls
  const activeFont = SLIDE_FONT_STACKS[s.slideFont] ? s.slideFont : 'sans';
  document.querySelectorAll('[data-slide-font]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.slideFont === activeFont);
  });
  const activeWidth = SLIDE_WIDTH_MAP[s.slideWidth] ? s.slideWidth : 'standard';
  document.querySelectorAll('[data-slide-width]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.slideWidth === activeWidth);
  });

  // Numbering mode
  el.btnNumOriginal.classList.toggle('active', s.numberingMode === 'original');
  el.btnNumSequential.classList.toggle('active', s.numberingMode === 'sequential');

  // Timer preset chips
  el.timerPresets.querySelectorAll('.timer-chip').forEach((chip) => {
    chip.classList.toggle('active', Number(chip.dataset.sec) === s.timerSeconds);
  });
  if (el.autoNextPresets) {
    const nextSec = Number(s.autoNextSeconds) || 0;
    el.autoNextPresets.querySelectorAll('.timer-chip').forEach((chip) => {
      chip.classList.toggle('active', Number(chip.dataset.nextSec) === nextSec);
    });
  }

  // Update live banner & setup display
  const effectiveTitle = getEffectiveBannerTitle();
  if (el.detectedTitleDisplay) el.detectedTitleDisplay.textContent = effectiveTitle;
  el.slideBanner.textContent = effectiveTitle;
  if (el.settingsPreviewBanner) el.settingsPreviewBanner.textContent = effectiveTitle;

  if (state.isPresenting) {
    renderCurrentSlide();
  } else {
    renderSetupPreview();
  }
}

/* -------------------------------------------------------------------
   8. PRESENTATION / FLASH ENGINE
   ------------------------------------------------------------------- */
const RE_CHOICE_LETTER_REF = /(?:\b(?:both|either|neither|choices?)\s+\(?[a-f]\)?\s*(?:and|or|&)\s*\(?[a-f]\)?\b)|(?:\(?[a-f]\)\s*(?:and|or|&)\s*\(?[a-f]\))|(?:\b[a-f]\s+(?:and|or|&)\s+[a-f]\s+above\b)|(?:^\s*(?:the\s+choices?\s+)?\(?[a-f]\)?\s*(?:and|or|&)\s*\(?[a-f]\)?\s*$)/i;
const RE_CHOICE_PIN_BOTTOM = /^\s*(?:all|none)\s+(?:of\s+)?(?:the\s+above|these|the\s+choices|the\s+mentioned|the\s+given|the\s+listed)\b/i;

function prepareQuestionForDeck(q, shouldShuffleChoices) {
  const origChoices = Array.isArray(q._origChoices)
    ? q._origChoices
    : (Array.isArray(q.choices) ? q.choices : []);
  const origAnswer = q._origAnswer !== undefined ? q._origAnswer : q.answer;

  const baseCopy = {
    ...q,
    _origChoices: origChoices.map((c) => ({ ...c })),
    _origAnswer: origAnswer,
    choices: origChoices.map((c) => ({ ...c })),
    answer: origAnswer
  };

  if (!shouldShuffleChoices || origChoices.length < 2) {
    return baseCopy;
  }

  // Keep order intact when choices reference explicit option letters (e.g., "Both A and B")
  if (origChoices.some((c) => RE_CHOICE_LETTER_REF.test(String(c.text || '')))) {
    return baseCopy;
  }

  const movable = [];
  const pinned = [];
  origChoices.forEach((c) => {
    if (RE_CHOICE_PIN_BOTTOM.test(String(c.text || ''))) {
      pinned.push({ ...c });
    } else {
      movable.push({ ...c });
    }
  });

  if (movable.length < 2) {
    return baseCopy;
  }

  const ordered = [...shuffleArray(movable), ...pinned];
  const labelSlots = origChoices.map((c, idx) => c.letter || String.fromCharCode(65 + idx));
  let newAnswer = origAnswer;

  baseCopy.choices = ordered.map((c, idx) => {
    const newLetter = labelSlots[idx] || String.fromCharCode(65 + idx);
    if (origAnswer && c.letter === origAnswer) {
      newAnswer = newLetter;
    }
    return { ...c, letter: newLetter, _origLetter: c.letter };
  });
  baseCopy.answer = newAnswer;
  return baseCopy;
}

function applyChoiceShuffleToActiveDeck(shouldShuffleChoices) {
  if (!Array.isArray(state.deck) || state.deck.length === 0) return;
  const curCard = state.deck[state.currentIndex];
  let prevPickedOrigLetter = null;
  if (curCard && state.pickedChoice && Array.isArray(curCard.choices)) {
    const pickedObj = curCard.choices.find((c) => c.letter === state.pickedChoice);
    if (pickedObj) {
      prevPickedOrigLetter = pickedObj._origLetter || pickedObj.letter;
    }
  }

  state.deck = state.deck.map((card) => prepareQuestionForDeck(card, shouldShuffleChoices));

  if (prevPickedOrigLetter && state.deck[state.currentIndex]) {
    const nextChoices = state.deck[state.currentIndex].choices || [];
    const match = nextChoices.find((c) => (c._origLetter || c.letter) === prevPickedOrigLetter);
    state.pickedChoice = match ? match.letter : null;
  }
}
function startPresentation(startAtIndex = 0) {
  if (state.questions.length === 0) {
    showToast('Add at least one question first!');
    return;
  }

  if (state.examViewManaged) {
    state.deck = state.questions.map((q) => ({
      ...q,
      choices: Array.isArray(q.choices) ? q.choices.map((c) => ({ ...c })) : []
    }));
  } else {
    const baseDeck = state.settings.shuffle
      ? shuffleArray(state.questions)
      : [...state.questions];
    state.deck = baseDeck.map((q) => prepareQuestionForDeck(q, Boolean(state.settings.shuffleChoices)));
  }

  state.currentIndex = Math.max(0, Math.min(startAtIndex, state.deck.length - 1));
  state.isRevealed = false;
  state.showExplanation = false;
  state.pickedChoice = null;
  state.isPresenting = true;
  state.uiHidden = false;

  el.setupView.classList.add('hidden');
  el.flashView.classList.remove('hidden');
  el.controlDockWrap.classList.remove('hidden');
  el.showUiTrigger.classList.add('hidden');
  el.jumperPopover.classList.add('hidden');

  applySettingsToUI();
  renderCurrentSlide();
  resetTimerForCurrentSlide();
}

function exitPresentation() {
  stopTimer();
  setAnnotateOpen(false);
  state.isPresenting = false;
  el.flashView.classList.add('hidden');
  el.setupView.classList.remove('hidden');
  el.jumperPopover.classList.add('hidden');

  if (typeof window.renderOfficialDecksUI === 'function') {
    window.renderOfficialDecksUI();
  }

  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => {});
  }
}

function renderCurrentSlide() {
  const q = state.deck[state.currentIndex];
  if (!q) return;

  const onMediaReady = () => {
    if (state.isPresenting) scheduleInkRedraw();
  };

  // Banner
  el.slideBanner.textContent = getEffectiveBannerTitle(q);
  syncReportQuestionButton();

  // Question text + inline images
  const displayNum = state.settings.numberingMode === 'sequential'
    ? state.currentIndex + 1
    : q.originalNumber;
  renderRichContent(el.slideQuestion, `${displayNum}. ${q.question}`, { onMediaReady });

  // Choices (supports text and/or choice images)
  el.slideChoices.innerHTML = '';
  const choicesFrag = document.createDocumentFragment();
  q.choices.forEach((choice) => {
    const row = document.createElement('div');
    row.className = 'choice-row';
    row.dataset.choiceLetter = String(choice.letter || '');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', '0');

    const isCorrect = state.isRevealed && q.answer && choice.letter === q.answer;
    const isWrongPicked = state.isRevealed && state.pickedChoice === choice.letter && choice.letter !== q.answer;

    if (isCorrect) row.classList.add('is-correct');
    if (isWrongPicked) row.classList.add('is-wrong-picked');

    const letterSpan = document.createElement('span');
    letterSpan.className = 'choice-letter';
    letterSpan.textContent = `${choice.letter}.`;

    const textSpan = document.createElement('span');
    textSpan.className = 'choice-text';
    renderRichContent(textSpan, choice.text, { allowZoomWhenUnrevealed: false, onMediaReady });

    row.appendChild(letterSpan);
    row.appendChild(textSpan);


    choicesFrag.appendChild(row);
  });
  el.slideChoices.appendChild(choicesFrag);
  if (!el.slideChoices.dataset.delegated) {
    el.slideChoices.dataset.delegated = '1';
    el.slideChoices.addEventListener('click', (e) => {
      if (state.isRevealed) return;
      const row = e.target.closest('.choice-row');
      if (!row || !el.slideChoices.contains(row)) return;
      const letter = row.dataset.choiceLetter;
      if (letter) {
        state.pickedChoice = letter;
        revealAnswer(true);
      }
    });
  }
  el.slideChoices.classList.toggle('hidden', q.choices.length === 0);

  // Direct Answer (for 2-column Flashcards World / Anki image & text cards)
  if (el.slideDirectAnswerBox && el.slideDirectAnswerText) {
    const showDirect = state.isRevealed && Boolean(q.directAnswer);
    if (showDirect) {
      renderRichContent(el.slideDirectAnswerText, q.directAnswer, { onMediaReady });
      el.slideDirectAnswerBox.classList.remove('hidden');
    } else {
      el.slideDirectAnswerBox.classList.add('hidden');
    }
  }

  // Explanation
  const hasExp = Boolean(q.explanation && q.explanation.trim().length > 0);
  const showingExp = state.isRevealed && state.showExplanation && hasExp;
  if (showingExp) {
    renderRichContent(el.slideExplanationText, q.explanation, { onMediaReady });
    el.slideExplanationBox.classList.remove('hidden');
    ensureExplanationVisible();
  } else {
    el.slideExplanationBox.classList.add('hidden');
  }

  // Dock Buttons State
  el.btnPrev.disabled = state.currentIndex === 0;
  el.btnNext.disabled = state.currentIndex === state.deck.length - 1;
  el.btnCounter.textContent = `${state.currentIndex + 1} / ${state.deck.length}`;
  el.btnReveal.textContent = state.isRevealed ? 'HIDE ANSWER' : 'REVEAL ANSWER';
  el.btnReveal.className = state.isRevealed
    ? 'nb-btn nb-btn-yellow nb-btn-sm'
    : 'nb-btn nb-btn-orange nb-btn-sm';

  el.btnToggleExp.disabled = !hasExp;
  el.btnToggleExp.textContent = (state.showExplanation && state.isRevealed) ? 'HIDE EXPLAIN' : 'EXPLAIN';
  if (el.slideHintBar) {
    const isTouch = IS_COARSE_TOUCH;
    if (q.choices.length === 0) {
      el.slideHintBar.textContent = isTouch
        ? 'Tap Reveal Answer below to see the back of the card'
        : 'Press Space or click Reveal Answer to see the back of the card';
    } else {
      const keyRange = q.choices.length > 1 ? `1\u2013${Math.min(9, q.choices.length)}` : '1';
      el.slideHintBar.textContent = isTouch
        ? 'Tap a choice or press Reveal Answer below'
        : `Click a choice, press ${keyRange} to answer, or Space to reveal`;
    }
    el.slideHintBar.classList.toggle('hidden', state.isRevealed || state.settings.showHints === false);
  }
  syncSlideNoteUI();
  scheduleInkRedraw();
}

function revealAnswer(forceState = null) {
  const nextVal = forceState !== null ? forceState : !state.isRevealed;
  state.isRevealed = nextVal;

  if (state.isRevealed) {
    stopTimer();
    if (state.settings.autoShowExplanation) {
      state.showExplanation = true;
    }
    const curQ = state.deck[state.currentIndex];
    if (curQ && typeof window.recordOfficialDeckProgress === 'function') {
      window.recordOfficialDeckProgress(curQ, state.currentIndex, state.deck.length);
    }
    renderCurrentSlide();
    startAutoNextTimer();
  } else {
    state.pickedChoice = null;
    state.showExplanation = false;
    renderCurrentSlide();
    resetTimerForCurrentSlide();
  }
}

function toggleExplanation() {
  const q = state.deck[state.currentIndex];
  if (!q || !q.explanation) return;
  let justRevealed = false;
  if (!state.isRevealed) {
    state.isRevealed = true;
    state.showExplanation = true;
    justRevealed = true;
    stopTimer();
    if (typeof window.recordOfficialDeckProgress === 'function') {
      window.recordOfficialDeckProgress(q, state.currentIndex, state.deck.length);
    }
  } else {
    state.showExplanation = !state.showExplanation;
  }
  renderCurrentSlide();
  if (justRevealed) startAutoNextTimer();
}

function ensureExplanationVisible() {
  requestAnimationFrame(() => {
    if (!state.isPresenting || el.slideExplanationBox.classList.contains('hidden')) return;
    const dockVisible = !el.controlDockWrap.classList.contains('hidden');
    const safeBottom = dockVisible
      ? el.controlDockWrap.getBoundingClientRect().top - 12
      : window.innerHeight - 16;
    const boxRect = el.slideExplanationBox.getBoundingClientRect();
    if (boxRect.bottom > safeBottom) {
      el.flashView.scrollBy({ top: boxRect.bottom - safeBottom, behavior: 'smooth' });
    }
  });
}

function goToSlide(index) {
  if (index < 0 || index >= state.deck.length) return;
  const prevQ = state.deck[state.currentIndex];
  if (prevQ && !prevQ.answer && !prevQ.directAnswer && typeof window.recordOfficialDeckProgress === 'function') {
    window.recordOfficialDeckProgress(prevQ, state.currentIndex, state.deck.length);
  }
  state.currentIndex = index;
  state.isRevealed = false;
  state.showExplanation = false;
  state.pickedChoice = null;
  el.jumperPopover.classList.add('hidden');
  el.flashView.scrollTop = 0;
  if (typeof window.recordOfficialDeckPosition === 'function') {
    window.recordOfficialDeckPosition(index, state.deck.length);
  }
  renderCurrentSlide();
  resetTimerForCurrentSlide();
}

function smartAdvance() {
  if (!state.isRevealed) {
    revealAnswer(true);
  } else if (state.currentIndex < state.deck.length - 1) {
    goToSlide(state.currentIndex + 1);
  } else {
    showToast('End of deck reached!');
  }
}

/* -------------------------------------------------------------------
   9. FLASH TIMER
   ------------------------------------------------------------------- */
function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isTimerPausedByOverlay() {
  if (el.settingsModal && !el.settingsModal.classList.contains('hidden')) return true;
  if (el.exportModal && !el.exportModal.classList.contains('hidden')) return true;
  if (el.guideModal && !el.guideModal.classList.contains('hidden')) return true;
  if (el.imgLightbox && !el.imgLightbox.classList.contains('hidden')) return true;
  if (el.jumperPopover && !el.jumperPopover.classList.contains('hidden')) return true;
  if (state.annotate && state.annotate.open) return true;
  if (el.slideNoteInput && document.activeElement === el.slideNoteInput) return true;
  return false;
}

function stopTimer() {
  if (state.timer.intervalId) {
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = null;
  }
}

function startAutoNextTimer() {
  stopTimer();
  const delay = Number(state.settings.autoNextSeconds) || 0;
  if (delay <= 0 || !state.isPresenting || !state.isRevealed || state.currentIndex >= state.deck.length - 1) {
    el.slideTimerPill.classList.remove('is-auto-next', 'urgent');
    if (state.isRevealed || (Number(state.settings.timerSeconds) || 0) <= 0) {
      el.slideTimerPill.classList.add('hidden');
    }
    return;
  }

  state.timer.phase = 'next';
  state.timer.remaining = delay;
  state.timer.paused = false;
  el.slideTimerPill.classList.remove('hidden', 'urgent');
  el.slideTimerPill.classList.add('is-auto-next');
  el.btnTimerToggle.textContent = 'PAUSE';
  el.timerText.textContent = `NEXT ${formatTime(state.timer.remaining)}`;

  state.timer.intervalId = setInterval(() => {
    if (state.timer.paused || !state.isPresenting || !state.isRevealed || isTimerPausedByOverlay()) return;
    state.timer.remaining = Math.max(0, state.timer.remaining - 1);
    el.timerText.textContent = `NEXT ${formatTime(state.timer.remaining)}`;

    if (state.timer.remaining === 0) {
      stopTimer();
      if (state.currentIndex < state.deck.length - 1) {
        goToSlide(state.currentIndex + 1);
      } else {
        el.slideTimerPill.classList.add('hidden');
        showToast('End of deck reached!');
      }
    }
  }, 1000);
}

function resetTimerForCurrentSlide() {
  stopTimer();
  if (state.isRevealed) {
    startAutoNextTimer();
    return;
  }

  const total = Number(state.settings.timerSeconds) || 0;
  el.slideTimerPill.classList.remove('is-auto-next', 'urgent');
  if (total <= 0) {
    el.slideTimerPill.classList.add('hidden');
    return;
  }

  state.timer.phase = 'question';
  state.timer.remaining = total;
  state.timer.paused = false;
  el.slideTimerPill.classList.remove('hidden', 'urgent');
  el.btnTimerToggle.textContent = 'PAUSE';
  el.timerText.textContent = formatTime(state.timer.remaining);

  state.timer.intervalId = setInterval(() => {
    if (state.timer.paused || !state.isPresenting || isTimerPausedByOverlay()) return;
    state.timer.remaining = Math.max(0, state.timer.remaining - 1);
    el.timerText.textContent = formatTime(state.timer.remaining);

    if (state.timer.remaining <= 5 && state.timer.remaining > 0) {
      el.slideTimerPill.classList.add('urgent');
    }

    if (state.timer.remaining === 0) {
      stopTimer();
      if (state.settings.autoRevealOnTimer && !state.isRevealed) {
        revealAnswer(true);
        if ((Number(state.settings.autoNextSeconds) || 0) <= 0) {
          showToast('Time is up. Answer revealed.');
        }
      } else if (!state.settings.autoRevealOnTimer && (Number(state.settings.autoNextSeconds) || 0) > 0 && state.currentIndex < state.deck.length - 1) {
        goToSlide(state.currentIndex + 1);
      }
    }
  }, 1000);
}

/* -------------------------------------------------------------------
   10. JUMPER POPOVER, UI VISIBILITY & FULLSCREEN
   ------------------------------------------------------------------- */
function toggleJumper() {
  const isHidden = el.jumperPopover.classList.contains('hidden');
  if (!isHidden) {
    el.jumperPopover.classList.add('hidden');
    return;
  }

  el.jumperGrid.innerHTML = '';
  state.deck.forEach((q, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'jumper-btn' + (idx === state.currentIndex ? ' active' : '') + (hasSlideNote(q) ? ' has-note' : '');
    btn.textContent = state.settings.numberingMode === 'sequential' ? String(idx + 1) : q.originalNumber;
    btn.addEventListener('click', () => goToSlide(idx));
    el.jumperGrid.appendChild(btn);
  });

  el.jumperPopover.classList.remove('hidden');
}

function syncReportQuestionButton() {
  if (!el.btnReportQuestion) return;
  const canReport = Boolean(
    state.isPresenting &&
    state.activeOfficialDeck &&
    !state.uiHidden &&
    typeof window.openDeckErrorReport === 'function'
  );
  el.btnReportQuestion.classList.toggle('hidden', !canReport);
}

function toggleUiVisibility() {
  state.uiHidden = !state.uiHidden;
  el.controlDockWrap.classList.toggle('hidden', state.uiHidden);
  el.showUiTrigger.classList.toggle('hidden', !state.uiHidden);
  // Also hide annotation bar if UI is hidden
  el.annotateBar.classList.toggle('hidden', state.uiHidden || !state.annotate.open);
  syncReportQuestionButton();
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(() => {
      showToast('Fullscreen not supported in this frame.');
    });
  } else {
    document.exitFullscreen().catch(() => {});
  }
}

function switchSettingsTab(tab) {
  const active = tab === 'custom' ? 'custom' : 'general';
  if (el.settingsModal) el.settingsModal.setAttribute('data-active-tab', active);
  if (el.tabSettingsGeneral) {
    el.tabSettingsGeneral.classList.toggle('active', active === 'general');
    el.tabSettingsGeneral.setAttribute('aria-selected', String(active === 'general'));
  }
  if (el.tabSettingsCustom) {
    el.tabSettingsCustom.classList.toggle('active', active === 'custom');
    el.tabSettingsCustom.setAttribute('aria-selected', String(active === 'custom'));
  }
  if (el.settingsPaneGeneral) el.settingsPaneGeneral.classList.toggle('hidden', active !== 'general');
  if (el.settingsPaneCustom) el.settingsPaneCustom.classList.toggle('hidden', active !== 'custom');
  const body = el.settingsModal ? el.settingsModal.querySelector('.settings-modal-body') : null;
  if (body) body.scrollTop = 0;
}

function openSettingsModal() {
  switchSettingsTab('general');
  el.settingsModal.classList.remove('hidden');
}

function closeSettingsModal() {
  el.settingsModal.classList.add('hidden');
}

/* -------------------------------------------------------------------
   11. FILE UPLOAD HANDLER
   ------------------------------------------------------------------- */
function isStandaloneImageFile(file) {
  return Boolean(
    file && (
      /^image\//i.test(file.type || '') ||
      /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(file.name || '')
    )
  );
}

function insertTextAtCursor(textarea, snippet) {
  if (!textarea) return;
  const start = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : textarea.value.length;
  const end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : textarea.value.length;
  const before = textarea.value.slice(0, start);
  const after = textarea.value.slice(end);
  const needsLeadNl = before.length > 0 && !before.endsWith('\n') && !before.endsWith(' ');
  const insertStr = (needsLeadNl ? '\n' : '') + snippet;
  textarea.value = before + insertStr + after;
  const caret = start + insertStr.length;
  textarea.focus();
  try { textarea.setSelectionRange(caret, caret); } catch (e) { /* ignore */ }
  handleRawInputChange();
}

function insertImageFilesIntoEditor(imageFiles) {
  const imgs = Array.from(imageFiles || []).filter(isStandaloneImageFile);
  if (imgs.length === 0) return;
  if (typeof window.switchSetupSourceMode === 'function') window.switchSetupSourceMode('custom');

  const tokens = imgs.map((file) => {
    const key = mediaStore.registerBlob(file.name || 'image.png', file, true);
    return `[[IMG:${key}]]`;
  });

  if (el.rawInput.value.trim().length === 0) {
    const blocks = ['IMAGE DECK'];
    tokens.forEach((tok, idx) => {
      blocks.push(`${idx + 1}. ${tok}\nANS: Write answer or paste image here`);
    });
    el.rawInput.value = blocks.join('\n\n');
    handleRawInputChange();
  } else {
    insertTextAtCursor(el.rawInput, tokens.join('\n'));
  }

  showToast(`Inserted ${imgs.length} image${imgs.length === 1 ? '' : 's'} into editor.`);
}

function readFileString(file) {
  if (typeof file.text === 'function') {
    return file.text().catch(() => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(String(e.target.result || ''));
      reader.onerror = () => reject(new Error(file.name));
      reader.readAsText(file);
    }));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(String(e.target.result || ''));
    reader.onerror = () => reject(new Error(file.name));
    reader.readAsText(file);
  });
}

function hasPdfMagicBytes(u8) {
  if (!u8 || u8.length < 5) return false;
  let i = 0;
  // Skip optional UTF-8 BOM or leading whitespace
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) i = 3;
  while (i < u8.length && (u8[i] === 0x20 || u8[i] === 0x09 || u8[i] === 0x0a || u8[i] === 0x0d)) i++;
  return (
    i + 4 < u8.length &&
    u8[i] === 0x25 &&     // %
    u8[i + 1] === 0x50 && // P
    u8[i + 2] === 0x44 && // D
    u8[i + 3] === 0x46 && // F
    u8[i + 4] === 0x2d    // -
  );
}

function isLikelyPlainTextBytes(u8) {
  if (!u8 || u8.length === 0) return false;
  for (let i = 0; i < u8.length; i++) {
    const b = u8[i];
    if (b === 0 || (b < 0x09) || (b >= 0x0e && b <= 0x1f) || b === 0x7f) {
      return false;
    }
  }
  return true;
}

async function classifyUploadedFile(file) {
  if (!file) return { file, kind: 'unsupported' };
  const name = file.name || '';
  const type = (file.type || '').toLowerCase();

  // Explicitly reject PDF files by extension or MIME type
  if (/\.pdf$/i.test(name) || type === 'application/pdf') {
    return { file, kind: 'pdf' };
  }

  if (isAnkiPackageFile(file)) {
    return { file, kind: 'anki' };
  }
  if (isStandaloneImageFile(file)) {
    return { file, kind: 'image' };
  }

  // Sniff header bytes (catches PDFs with stripped/renamed extensions and WebView content:// handles)
  const head = typeof sniffFileHeaderBytes === 'function'
    ? await sniffFileHeaderBytes(file, 512)
    : new Uint8Array(0);

  if (hasPdfMagicBytes(head)) {
    return { file, kind: 'pdf' };
  }

  if (/\.csv$/i.test(name) || type === 'text/csv' || type === 'application/vnd.ms-excel') {
    return { file, kind: 'csv' };
  }
  if (/\.(txt|tsv)$/i.test(name) || type === 'text/plain' || type === 'text/tab-separated-values') {
    return { file, kind: 'text' };
  }

  // Reject other explicit unsupported extensions instead of falling through to text sniffing
  const extMatch = name.match(/\.([a-z0-9]{1,8})$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : '';
  if (ext && ext !== 'bin' && ext !== 'zip' && ext !== 'tmp') {
    return { file, kind: 'unsupported' };
  }

  // Fallback for extensionless Android WebView content:// URIs or .zip/.bin/.tmp renames
  if (typeof hasZipMagicBytes === 'function' && hasZipMagicBytes(head)) {
    return { file, kind: 'anki' };
  }
  if (typeof detectImageMime === 'function') {
    const imgMime = detectImageMime(head, name);
    if (imgMime && imgMime.startsWith('image/')) {
      return { file, kind: 'image' };
    }
  }
  if (!ext && isLikelyPlainTextBytes(head)) {
    return { file, kind: 'text' };
  }

  return { file, kind: 'unsupported' };
}

async function readSingleFileAsText(entry) {
  const file = entry.file;
  if (entry.kind === 'anki') {
    const res = await convertAnkiPackageToFlashdeck(file, file.name || 'Anki Deck');
    return {
      name: file.name || 'Anki Deck.apkg',
      isCsv: false,
      isAnki: true,
      mediaCount: res.mediaCount || 0,
      text: (res.text || '').trim()
    };
  }

  const rawText = await readFileString(file);
  if (entry.kind === 'csv') {
    const converted = convertCsvToFlashdeckText(rawText, file.name);
    return { name: file.name, isCsv: true, isAnki: false, mediaCount: 0, text: converted.trim() };
  }

  if (typeof isAnkiPlainTextExport === 'function' && isAnkiPlainTextExport(rawText, file.name)) {
    const converted = convertAnkiPlainTextToFlashdeck(rawText, file.name);
    return { name: file.name, isCsv: false, isAnki: true, mediaCount: 0, text: converted.trim() };
  }

  return { name: file.name, isCsv: false, isAnki: false, mediaCount: 0, text: rawText.trim() };
}

async function readTxtFiles(fileList) {
  const files = Array.from(fileList || []);
  if (files.length === 0) return;

  const classified = await Promise.all(files.map(classifyUploadedFile));
  const pdfCount = classified.filter((c) => c.kind === 'pdf').length;
  const imageFiles = classified.filter((c) => c.kind === 'image').map((c) => c.file);
  const deckEntries = classified.filter((c) => c.kind === 'anki' || c.kind === 'csv' || c.kind === 'text');
  const skippedCount = classified.length - deckEntries.length - imageFiles.length;

  // Standalone image drop/selection -> insert right into editor
  if (deckEntries.length === 0 && imageFiles.length > 0) {
    insertImageFilesIntoEditor(imageFiles);
    return;
  }

  if (deckEntries.length === 0) {
    if (pdfCount > 0) {
      showToast('PDF upload is not supported. Use .apkg, .csv, .txt, or image files.');
    } else {
      showToast('Please select valid .apkg, .colpkg, .csv, .tsv, .txt, or image files.');
    }
    return;
  }

  const shouldAppend = Boolean(el.chkAppendFiles && el.chkAppendFiles.checked && el.rawInput.value.trim().length > 0);
  if (!shouldAppend) {
    mediaStore.clear();
    if (!window.__flashdeckLoadingOfficial && !window.__flashdeckLoadingLocal && typeof window.clearActivePracticeSet === 'function') {
      window.clearActivePracticeSet();
    }
  }

  // Register any accompanying image files dropped alongside .txt/.csv decks
  imageFiles.forEach((imgFile) => {
    mediaStore.registerBlob(imgFile.name, imgFile, false);
  });

  const hasAnkiPkg = deckEntries.some((entry) => entry.kind === 'anki');
  if (hasAnkiPkg) {
    showToast('Reading Anki deck & media index...');
  }

  deckEntries.sort((a, b) =>
    (a.file.name || '').localeCompare(b.file.name || '', undefined, { numeric: true, sensitivity: 'base' })
  );

  const results = await Promise.allSettled(deckEntries.map(readSingleFileAsText));
  const loaded = results.filter((r) => r.status === 'fulfilled' && r.value.text).map((r) => r.value);
  const failedReasons = results.filter((r) => r.status === 'rejected').map((r) => r.reason?.message || 'Read error');
  const failedCount = results.length - loaded.length;
  if (typeof reportError === 'function') {
    results.forEach((r) => {
      if (r.status === 'rejected') reportError('file_import', r.reason);
    });
  }

  if (loaded.length === 0) {
    showToast(failedReasons[0] || 'No readable cards found in selected file(s).');
    return;
  }

  let merged = '';
  if (shouldAppend) {
    const appendedBlocks = loaded.map((item) => `--- FILE: ${item.name} ---\n\n${item.text}`);
    merged = `${el.rawInput.value.trimEnd()}\n\n${appendedBlocks.join('\n\n')}`;
  } else if (loaded.length === 1) {
    merged = loaded[0].text;
  } else {
    merged = loaded
      .map((item, idx) => (idx === 0 ? item.text : `--- FILE: ${item.name} ---\n\n${item.text}`))
      .join('\n\n');
  }

  el.rawInput.value = merged;
  handleRawInputChange();

  const actionVerb = shouldAppend ? 'Appended' : 'Loaded';
  const label = loaded.length === 1 ? `"${loaded[0].name}"` : `${loaded.length} files`;
  const totalMedia = loaded.reduce((sum, item) => sum + (item.mediaCount || 0), 0) + imageFiles.length;
  const notes = [];
  if (totalMedia > 0) notes.push(`${totalMedia} image${totalMedia === 1 ? '' : 's'}`);
  if (pdfCount > 0) notes.push(`blocked ${pdfCount} PDF`);
  if (skippedCount > pdfCount) notes.push(`skipped ${skippedCount - pdfCount} unsupported`);
  if (failedCount > 0) notes.push(`${failedCount} failed`);
  const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';

  const anyCsv = loaded.some((item) => item.isCsv);
  const ansCount = state.questions.filter((q) => Boolean(q.answer || q.directAnswer)).length;
  if (anyCsv && state.questions.length > 0 && ansCount === 0) {
    showToast(`${actionVerb} ${label} (${state.questions.length} cards) - Back/Answer column is empty in this CSV`);
  } else {
    showToast(`${actionVerb} ${label} - ${state.questions.length} total questions${suffix}`);
  }
}
