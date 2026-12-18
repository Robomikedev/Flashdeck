'use strict';

/* -------------------------------------------------------------------
   1. SAMPLE DATA
   ------------------------------------------------------------------- */
const SAMPLE_TEXT = `REFRESHER PROBLEM
MULTIPLE CHOICE

1. Which equation defines the coefficient of performance (COP) of a refrigerator?
a. COP = Heat rejected / Work input
b. COP = Refrigeration effect / Work input
c. COP = Work input / Refrigeration effect
d. COP = Power × Time

ANS: B
The coefficient of performance (COP) of a refrigerator is the ratio of the desired output (refrigeration effect or heat removed from the cold space, Q_L) to the required net work input (W_net).

2. In an ideal Rankine cycle, which component is responsible for increasing the pressure of the working fluid in the liquid phase?
a. Boiler
b. Turbine
c. Condenser
d. Pump

ANS: D
The pump compresses the saturated liquid leaving the condenser to the boiler pressure, requiring significantly less work than compressing a vapor.

3. Which law of thermodynamics states that the entropy of a pure crystalline substance at absolute zero temperature is zero?
a. Zeroth Law of Thermodynamics
b. First Law of Thermodynamics
c. Second Law of Thermodynamics
d. Third Law of Thermodynamics

ANS: D
The Third Law of Thermodynamics establishes an absolute reference point for entropy: a perfect crystal at 0 K has zero entropy.

4. For an ideal gas undergoing an isothermal process, which of the following quantities remains constant?
a. Pressure
b. Volume
c. Internal energy
d. Entropy

ANS: C
For an ideal gas, internal energy is a function of temperature alone (u = u(T)). Therefore, during a constant-temperature (isothermal) process, ΔU = 0.

5. What is the Reynolds number threshold typically used to indicate the onset of turbulent flow in a smooth circular pipe?
a. Re < 500
b. Re ≈ 1,200
c. Re > 4,000
d. Re > 100,000

ANS: C
In internal pipe flow, flow is generally laminar for Re < 2,300, transitional between 2,300 and 4,000, and fully turbulent for Re > 4,000.`;

/* -------------------------------------------------------------------
   2. STATE & PERSISTENCE
   ------------------------------------------------------------------- */
const STORAGE_KEYS = {
  TEXT: 'flashdeck_raw_text_v1',
  SETTINGS: 'flashdeck_settings_v1',
  NOTES: 'flashdeck_notes_v1'
};

const THEME_PRESETS = {
  soft: {
    light: {
      bgWorkspace: '#E6E6E0',
      bgSurface: '#FFFFFF',
      inkPrimary: '#1F1F1E',
      borderColor: '#C2C2BA',
      accentPrimary: '#D9602B',
      accentHighlight: '#EED26B',
      accentActive: '#A6DDD0'
    },
    dark: {
      bgWorkspace: '#070707',
      bgSurface: '#141414',
      inkPrimary: '#ECECEC',
      borderColor: '#2E2E2E',
      accentPrimary: '#E06834',
      accentHighlight: '#E0BE4A',
      accentActive: '#5DBBA6'
    }
  },
  classic: {
    light: {
      bgWorkspace: '#F4F4EE',
      bgSurface: '#FFFFFF',
      inkPrimary: '#000000',
      borderColor: '#000000',
      accentPrimary: '#FF5200',
      accentHighlight: '#FFD600',
      accentActive: '#B8F2E6'
    },
    dark: {
      bgWorkspace: '#080808',
      bgSurface: '#141414',
      inkPrimary: '#F2F2F2',
      borderColor: '#484848',
      accentPrimary: '#FF5200',
      accentHighlight: '#FFD600',
      accentActive: '#7FDCC8'
    }
  }
};

const CURATED_THEME_PRESETS = [
  {
    id: 'soft-paper',
    name: 'Soft Paper',
    tag: 'Light',
    darkMode: false,
    uiStyle: 'soft',
    lineWidth: 1.5,
    cornerRadius: 6,
    bannerColor: '#D9602B',
    palette: {
      bgWorkspace: '#E6E6E0',
      bgSurface: '#FFFFFF',
      inkPrimary: '#1F1F1E',
      borderColor: '#C2C2BA',
      accentPrimary: '#D9602B',
      accentHighlight: '#EED26B',
      accentActive: '#A6DDD0'
    }
  },
  {
    id: 'warm-ivory',
    name: 'Warm Ivory',
    tag: 'Light',
    darkMode: false,
    uiStyle: 'soft',
    lineWidth: 1.5,
    cornerRadius: 8,
    bannerColor: '#C4572A',
    palette: {
      bgWorkspace: '#EAE4D8',
      bgSurface: '#FCF9F2',
      inkPrimary: '#24201B',
      borderColor: '#C9C0B1',
      accentPrimary: '#C4572A',
      accentHighlight: '#E8C96D',
      accentActive: '#A3D3C4'
    }
  },
  {
    id: 'mint-studio',
    name: 'Mint Studio',
    tag: 'Light',
    darkMode: false,
    uiStyle: 'soft',
    lineWidth: 1.5,
    cornerRadius: 8,
    bannerColor: '#1F7A65',
    palette: {
      bgWorkspace: '#E4EAE7',
      bgSurface: '#FFFFFF',
      inkPrimary: '#1B2220',
      borderColor: '#BDCCC6',
      accentPrimary: '#1F7A65',
      accentHighlight: '#E5CF74',
      accentActive: '#9ADAC8'
    }
  },
  {
    id: 'classic-bold',
    name: 'Classic Bold',
    tag: 'Light',
    darkMode: false,
    uiStyle: 'classic',
    lineWidth: 3,
    cornerRadius: 4,
    classicShadowSize: 3,
    classicShadowColor: '#000000',
    bannerColor: '#FF5200',
    palette: {
      bgWorkspace: '#F4F4EE',
      bgSurface: '#FFFFFF',
      inkPrimary: '#000000',
      borderColor: '#000000',
      accentPrimary: '#FF5200',
      accentHighlight: '#FFD600',
      accentActive: '#B8F2E6'
    }
  },
  {
    id: 'true-black-oled',
    name: 'True Black',
    tag: 'Dark',
    darkMode: true,
    uiStyle: 'soft',
    lineWidth: 1,
    cornerRadius: 6,
    bannerColor: '#E06834',
    palette: {
      bgWorkspace: '#000000',
      bgSurface: '#0B0B0B',
      inkPrimary: '#F0F0F0',
      borderColor: '#262626',
      accentPrimary: '#E06834',
      accentHighlight: '#E0BE4A',
      accentActive: '#5DBBA6'
    }
  },
  {
    id: 'neutral-carbon',
    name: 'Carbon',
    tag: 'Dark',
    darkMode: true,
    uiStyle: 'soft',
    lineWidth: 1.5,
    cornerRadius: 6,
    bannerColor: '#E06834',
    palette: {
      bgWorkspace: '#070707',
      bgSurface: '#141414',
      inkPrimary: '#ECECEC',
      borderColor: '#2E2E2E',
      accentPrimary: '#E06834',
      accentHighlight: '#E0BE4A',
      accentActive: '#5DBBA6'
    }
  },
  {
    id: 'soft-graphite',
    name: 'Graphite',
    tag: 'Dark',
    darkMode: true,
    uiStyle: 'soft',
    lineWidth: 1.5,
    cornerRadius: 8,
    bannerColor: '#D6B242',
    palette: {
      bgWorkspace: '#111111',
      bgSurface: '#1C1C1C',
      inkPrimary: '#EAEAEA',
      borderColor: '#363636',
      accentPrimary: '#D6B242',
      accentHighlight: '#C9B468',
      accentActive: '#63BA9E'
    }
  },
  {
    id: 'high-contrast-dark',
    name: 'High Contrast',
    tag: 'Dark',
    darkMode: true,
    uiStyle: 'soft',
    lineWidth: 2,
    cornerRadius: 4,
    bannerColor: '#FF6A2B',
    palette: {
      bgWorkspace: '#000000',
      bgSurface: '#101010',
      inkPrimary: '#FFFFFF',
      borderColor: '#525252',
      accentPrimary: '#FF6A2B',
      accentHighlight: '#FFD600',
      accentActive: '#6BE0C6'
    }
  }
];

const DEFAULT_SETTINGS = {
  titleOverride: '',
  bannerColor: '#D9602B',
  darkMode: false,
  uiStyle: 'soft',          // 'soft' | 'classic'
  lineWidth: 1.5,           // 1 - 4 (px)
  cornerRadius: 6,          // 0 - 14 (px)
  classicShadowSize: 3,     // 0 - 8 (px)
  classicShadowColor: '#000000',
  customPalette: { light: {}, dark: {} },
  themePreset: 'soft-paper',
  frameStyle: 'clean',      // 'clean' | 'brutalist'
  slideFont: 'sans',        // 'sans' | 'system' | 'serif' | 'mono'
  slideWidth: 'standard',   // 'focused' | 'standard' | 'wide'
  fontScale: 100,           // 80 - 150
  numberingMode: 'original',// 'original' | 'sequential'
  shuffle: false,
  shuffleChoices: false,
  autoShowExplanation: true,
  showHints: true,
  timerSeconds: 0,
  autoRevealOnTimer: true,
  autoNextSeconds: 0
};

const state = {
  parsedTitle: 'REFRESHER PROBLEM',
  questions: [],        // Original parsed array
  deck: [],             // Active deck (possibly shuffled)
  currentIndex: 0,
  isRevealed: false,
  showExplanation: false,
  pickedChoice: null,   // Letter clicked by user
  isPresenting: false,
  uiHidden: false,
  activeOfficialDeck: null,
  activeLocalDeck: null,
  settings: { ...DEFAULT_SETTINGS },
  timer: {
    remaining: 0,
    intervalId: null,
    paused: false,
    phase: 'question'
  },
  notes: {},
  annotate: {
    open: false,
    tool: 'pen',
    color: '#D90429',
    size: 4,
    drawing: false,
    activeStroke: null,
    pointerId: null
  }
};

/* -------------------------------------------------------------------
   3. DOM REFERENCES
   ------------------------------------------------------------------- */
const el = {
  toast: document.getElementById('toast'),
  setupView: document.getElementById('setupView'),
  flashView: document.getElementById('flashView'),
  dropzone: document.getElementById('dropzone'),
  fileInput: document.getElementById('fileInput'),
  btnPickFile: document.getElementById('btnPickFile'),
  rawInput: document.getElementById('rawInput'),
  headerMenuWrap: document.getElementById('headerMenuWrap'),
  btnHeaderMenu: document.getElementById('btnHeaderMenu'),
  headerMenuPopover: document.getElementById('headerMenuPopover'),
  headerMenuList: document.getElementById('headerMenuList'),
  practiceSetsSearch: document.getElementById('practiceSetsSearch'),
  setupLeftPanel: document.getElementById('setupLeftPanel'),
  tabSourceOfficial: document.getElementById('tabSourceOfficial'),
  tabSourceCustom: document.getElementById('tabSourceCustom'),
  officialDecksTabCount: document.getElementById('officialDecksTabCount'),
  paneSourceOfficial: document.getElementById('paneSourceOfficial'),
  paneSourceCustom: document.getElementById('paneSourceCustom'),
  officialOverviewBar: document.getElementById('officialOverviewBar'),
  officialOverviewMeta: document.getElementById('officialOverviewMeta'),
  officialOverviewPct: document.getElementById('officialOverviewPct'),
  officialOverviewFill: document.getElementById('officialOverviewFill'),
  officialBreadcrumbs: document.getElementById('officialBreadcrumbs'),
  practiceSetsList: document.getElementById('practiceSetsList'),
  btnSaveLocalDeck: document.getElementById('btnSaveLocalDeck'),
  tabSourceLocal: document.getElementById('tabSourceLocal'),
  localDecksTabCount: document.getElementById('localDecksTabCount'),
  paneSourceLocal: document.getElementById('paneSourceLocal'),
  localOverviewBar: document.getElementById('localOverviewBar'),
  localOverviewMeta: document.getElementById('localOverviewMeta'),
  localOverviewPct: document.getElementById('localOverviewPct'),
  localOverviewFill: document.getElementById('localOverviewFill'),
  localDecksSearch: document.getElementById('localDecksSearch'),
  localBreadcrumbs: document.getElementById('localBreadcrumbs'),
  localDecksList: document.getElementById('localDecksList'),
  localDeckModal: document.getElementById('localDeckModal'),
  btnCloseLocalDeckModal: document.getElementById('btnCloseLocalDeckModal'),
  localDeckModalTitle: document.getElementById('localDeckModalTitle'),
  localDeckForm: document.getElementById('localDeckForm'),
  localDeckTitleInput: document.getElementById('localDeckTitleInput'),
  localDeckFolderInput: document.getElementById('localDeckFolderInput'),
  localDeckFolderSuggestions: document.getElementById('localDeckFolderSuggestions'),
  localDeckMetaHint: document.getElementById('localDeckMetaHint'),
  btnCancelLocalDeck: document.getElementById('btnCancelLocalDeck'),
  btnSaveAsNewLocalDeck: document.getElementById('btnSaveAsNewLocalDeck'),
  btnConfirmLocalDeck: document.getElementById('btnConfirmLocalDeck'),
  btnLoadSample: document.getElementById('btnLoadSample'),
  btnClearText: document.getElementById('btnClearText'),
  chkAppendFiles: document.getElementById('chkAppendFiles'),
  btnOpenSettingsSetup: document.getElementById('btnOpenSettingsSetup'),
  parseStatusBadge: document.getElementById('parseStatusBadge'),
  detectedTitleDisplay: document.getElementById('detectedTitleDisplay'),
  previewList: document.getElementById('previewList'),
  btnStartFlash: document.getElementById('btnStartFlash'),

  // Presentation view
  slideCanvas: document.getElementById('slideCanvas'),
  slideBanner: document.getElementById('slideBanner'),
  btnReportQuestion: document.getElementById('btnReportQuestion'),
  slideTimerPill: document.getElementById('slideTimerPill'),
  timerText: document.getElementById('timerText'),
  btnTimerToggle: document.getElementById('btnTimerToggle'),
  btnTimerReset: document.getElementById('btnTimerReset'),
  slideQuestion: document.getElementById('slideQuestion'),
  slideChoices: document.getElementById('slideChoices'),
  slideDirectAnswerBox: document.getElementById('slideDirectAnswerBox'),
  slideDirectAnswerText: document.getElementById('slideDirectAnswerText'),
  slideExplanationBox: document.getElementById('slideExplanationBox'),
  slideExplanationText: document.getElementById('slideExplanationText'),

  // Dock & Jumper
  controlDockWrap: document.getElementById('controlDockWrap'),
  showUiTrigger: document.getElementById('showUiTrigger'),
  btnPrev: document.getElementById('btnPrev'),
  btnCounter: document.getElementById('btnCounter'),
  btnReveal: document.getElementById('btnReveal'),
  btnNext: document.getElementById('btnNext'),
  btnToggleExp: document.getElementById('btnToggleExp'),
  btnSettingsFlash: document.getElementById('btnSettingsFlash'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  btnHideUi: document.getElementById('btnHideUi'),
  btnExitFlash: document.getElementById('btnExitFlash'),
  jumperPopover: document.getElementById('jumperPopover'),
  jumperGrid: document.getElementById('jumperGrid'),
  btnCloseJumper: document.getElementById('btnCloseJumper'),

  // Settings Modal
  settingsModal: document.getElementById('settingsModal'),
  btnCloseSettings: document.getElementById('btnCloseSettings'),
  setTitleOverride: document.getElementById('setTitleOverride'),
  setCustomColor: document.getElementById('setCustomColor'),
  btnModeLight: document.getElementById('btnModeLight'),
  btnModeDark: document.getElementById('btnModeDark'),
  btnUiSoft: document.getElementById('btnUiSoft'),
  btnUiClassic: document.getElementById('btnUiClassic'),
  setLineWidth: document.getElementById('setLineWidth'),
  lineWidthLabel: document.getElementById('lineWidthLabel'),
  paletteModeTag: document.getElementById('paletteModeTag'),
  tabSettingsGeneral: document.getElementById('tabSettingsGeneral'),
  tabSettingsCustom: document.getElementById('tabSettingsCustom'),
  settingsPaneGeneral: document.getElementById('settingsPaneGeneral'),
  settingsPaneCustom: document.getElementById('settingsPaneCustom'),
  classicShadowGroup: document.getElementById('classicShadowGroup'),
  setClassicShadowSize: document.getElementById('setClassicShadowSize'),
  classicShadowSizeLabel: document.getElementById('classicShadowSizeLabel'),
  setClassicShadowColor: document.getElementById('setClassicShadowColor'),
  hexClassicShadowColor: document.getElementById('hexClassicShadowColor'),
  btnResetCustomization: document.getElementById('btnResetCustomization'),
  palBgWorkspace: document.getElementById('palBgWorkspace'),
  palBgSurface: document.getElementById('palBgSurface'),
  palInkPrimary: document.getElementById('palInkPrimary'),
  palBorderColor: document.getElementById('palBorderColor'),
  palAccentPrimary: document.getElementById('palAccentPrimary'),
  palAccentHighlight: document.getElementById('palAccentHighlight'),
  palAccentActive: document.getElementById('palAccentActive'),
  btnStyleClean: document.getElementById('btnStyleClean'),
  btnStyleBrutalist: document.getElementById('btnStyleBrutalist'),
  setFontScale: document.getElementById('setFontScale'),
  fontScaleLabel: document.getElementById('fontScaleLabel'),
  btnNumOriginal: document.getElementById('btnNumOriginal'),
  btnNumSequential: document.getElementById('btnNumSequential'),
  setShuffle: document.getElementById('setShuffle'),
  setShuffleChoices: document.getElementById('setShuffleChoices'),
  setAutoExp: document.getElementById('setAutoExp'),
  timerPresets: document.getElementById('timerPresets'),
  setCustomTimer: document.getElementById('setCustomTimer'),
  setAutoRevealTimer: document.getElementById('setAutoRevealTimer'),
  autoNextPresets: document.getElementById('autoNextPresets'),
  setCustomAutoNext: document.getElementById('setCustomAutoNext'),
  btnClearTitleOverride: document.getElementById('btnClearTitleOverride'),
  setShowHints: document.getElementById('setShowHints'),
  btnFontDown: document.getElementById('btnFontDown'),
  btnFontReset: document.getElementById('btnFontReset'),
  btnFontUp: document.getElementById('btnFontUp'),
  btnResetGeneral: document.getElementById('btnResetGeneral'),
  btnSyncBannerColor: document.getElementById('btnSyncBannerColor'),
  setCornerRadius: document.getElementById('setCornerRadius'),
  cornerRadiusLabel: document.getElementById('cornerRadiusLabel'),
  themePresetGrid: document.getElementById('themePresetGrid'),
  btnExportTheme: document.getElementById('btnExportTheme'),
  btnImportTheme: document.getElementById('btnImportTheme'),
  settingsContrastBadge: document.getElementById('settingsContrastBadge'),
  settingsPreviewStage: document.getElementById('settingsPreviewStage'),
  settingsPreviewCard: document.getElementById('settingsPreviewCard'),
  settingsPreviewBanner: document.getElementById('settingsPreviewBanner'),
  settingsPreviewQuestion: document.getElementById('settingsPreviewQuestion'),
  btnExportPdfSetup: document.getElementById('btnExportPdfSetup'),
  btnToggleAnnotate: document.getElementById('btnToggleAnnotate'),
  btnExportPdf: document.getElementById('btnExportPdf'),
  inkCanvas: document.getElementById('inkCanvas'),
  pdfGuideBox: document.getElementById('pdfGuideBox'),
  eraserCursor: document.getElementById('eraserCursor'),
  annotateBar: document.getElementById('annotateBar'),
  btnToggleTextNote: document.getElementById('btnToggleTextNote'),
  btnUndoInk: document.getElementById('btnUndoInk'),
  btnClearInk: document.getElementById('btnClearInk'),
  btnCloseAnnotate: document.getElementById('btnCloseAnnotate'),
  slideNoteBox: document.getElementById('slideNoteBox'),
  slideNoteInput: document.getElementById('slideNoteInput'),
  btnClearSlideNoteText: document.getElementById('btnClearSlideNoteText'),
  exportModal: document.getElementById('exportModal'),
  btnCloseExport: document.getElementById('btnCloseExport'),
  lblExportAll: document.getElementById('lblExportAll'),
  lblExportAnnotated: document.getElementById('lblExportAnnotated'),
  rowExportCurrent: document.getElementById('rowExportCurrent'),
  chkExportAnswers: document.getElementById('chkExportAnswers'),
  chkExportExplanations: document.getElementById('chkExportExplanations'),
  chkExportNotes: document.getElementById('chkExportNotes'),
  chkExportPageNumbers: document.getElementById('chkExportPageNumbers'),
  btnClearAllNotes: document.getElementById('btnClearAllNotes'),
  btnConfirmExportPdf: document.getElementById('btnConfirmExportPdf'),
  btnExportModeDirect: document.getElementById('btnExportModeDirect'),
  btnExportModePrint: document.getElementById('btnExportModePrint'),
  btnExportModePptx: document.getElementById('btnExportModePptx'),
  rowExportPptxAnimate: document.getElementById('rowExportPptxAnimate'),
  chkExportPptxAnimate: document.getElementById('chkExportPptxAnimate'),
  rowExportPptxTheme: document.getElementById('rowExportPptxTheme'),
  chkExportPptxTheme: document.getElementById('chkExportPptxTheme'),
  exportModeHint: document.getElementById('exportModeHint'),
  printExportRoot: document.getElementById('printExportRoot'),
  btnOpenGuide: document.getElementById('btnOpenGuide'),
  btnOpenGuideInline: document.getElementById('btnOpenGuideInline'),
  appendToggleWrap: document.getElementById('appendToggleWrap'),
  emptyOnboarding: document.getElementById('emptyOnboarding'),
  onboardingWelcome: document.getElementById('onboardingWelcome'),
  onboardingFormatHelp: document.getElementById('onboardingFormatHelp'),
  deckReadyWrap: document.getElementById('deckReadyWrap'),
  btnEmptyShowGuide: document.getElementById('btnEmptyShowGuide'),
  btnTroubleshootGuide: document.getElementById('btnTroubleshootGuide'),
  btnInsertTemplate: document.getElementById('btnInsertTemplate'),
  slideHintBar: document.getElementById('slideHintBar'),
  guideModal: document.getElementById('guideModal'),
  btnCloseGuide: document.getElementById('btnCloseGuide'),
  btnCopyTemplate: document.getElementById('btnCopyTemplate'),
  btnUseTemplate: document.getElementById('btnUseTemplate'),
  btnGuideLoadSample: document.getElementById('btnGuideLoadSample'),
  guideSampleCode: document.getElementById('guideSampleCode'),
  btnInsertImage: document.getElementById('btnInsertImage'),
  imageInput: document.getElementById('imageInput'),
  imgLightbox: document.getElementById('imgLightbox'),
  btnCloseLightbox: document.getElementById('btnCloseLightbox'),
  imgLightboxBody: document.getElementById('imgLightboxBody')
};

/* -------------------------------------------------------------------
   4. UTILITIES
   ------------------------------------------------------------------- */
let toastTimeout = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => {
    el.toast.classList.remove('show');
  }, 2200);
}

// Compute high-contrast text color (black or white) for any hex banner color
function getContrastTextColor(hex) {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#FFFFFF';
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? '#000000' : '#FFFFFF';
}

function saveSettings() {
  const payload = JSON.stringify(state.settings);
  try {
    localStorage.setItem(STORAGE_KEYS.SETTINGS, payload);
  } catch (e) {
    // Free space from oversized raw text cache if quota is full, then retry settings save
    try {
      localStorage.removeItem(STORAGE_KEYS.TEXT);
      localStorage.setItem(STORAGE_KEYS.SETTINGS, payload);
    } catch (_) { /* ignore */ }
  }
}

function loadSavedState() {
  try {
    const savedSettings = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (savedSettings) {
      const parsed = JSON.parse(savedSettings);
      state.settings = {
        ...DEFAULT_SETTINGS,
        ...parsed,
        customPalette: {
          light: { ...(parsed?.customPalette?.light || {}) },
          dark: { ...(parsed?.customPalette?.dark || {}) }
        }
      };
    }
    const savedNotes = localStorage.getItem(STORAGE_KEYS.NOTES);
    if (savedNotes) {
      const parsedNotes = JSON.parse(savedNotes);
      if (parsedNotes && typeof parsedNotes === 'object') state.notes = parsedNotes;
    }
    const savedText = localStorage.getItem(STORAGE_KEYS.TEXT);
    el.rawInput.value = (savedText !== null && savedText.trim().length > 0) ? savedText : '';
  } catch (e) {
    el.rawInput.value = '';
  }
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
