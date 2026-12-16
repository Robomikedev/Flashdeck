'use strict';

/* -------------------------------------------------------------------
   4B. LOW-RAM LAZY IMAGE & MEDIA ENGINE (ANKI + UPLOAD + PASTE + URL)
   ------------------------------------------------------------------- */
const MEDIA_LRU_LIMIT = 48;

function detectImageMime(bytes, fileName = '') {
  if (bytes && bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return 'image/gif';
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';

    // Check for UTF-8 <svg or <?xml header
    const headLen = Math.min(bytes.length, 256);
    let head = '';
    for (let i = 0; i < headLen; i++) head += String.fromCharCode(bytes[i]);
    if (/<svg[\s>]/i.test(head)) return 'image/svg+xml';
  }

  const lower = String(fileName || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (lower.endsWith('.avif')) return 'image/avif';
  return 'application/octet-stream';
}

const mediaStore = (() => {
  const entries = new Map();
  const lowerIndex = new Map();
  const activeUrls = new Map(); // insertion-ordered LRU: canonicalKey -> url
  let uniqueSeq = 1;

  function touchLru(key, url) {
    if (activeUrls.has(key)) activeUrls.delete(key);
    activeUrls.set(key, url);
    while (activeUrls.size > MEDIA_LRU_LIMIT) {
      const oldestKey = activeUrls.keys().next().value;
      const oldestUrl = activeUrls.get(oldestKey);
      activeUrls.delete(oldestKey);
      try { URL.revokeObjectURL(oldestUrl); } catch (e) { /* ignore */ }
      const item = entries.get(oldestKey);
      if (item) item.url = null;
    }
  }

  function lookupKey(rawKey) {
    const k = String(rawKey || '').trim();
    if (!k) return null;
    if (entries.has(k)) return k;
    try {
      const dec = decodeURIComponent(k);
      if (entries.has(dec)) return dec;
      const dl = dec.toLowerCase();
      if (lowerIndex.has(dl)) return lowerIndex.get(dl);
    } catch (e) { /* ignore malformed URI sequences */ }
    const kl = k.toLowerCase();
    if (lowerIndex.has(kl)) return lowerIndex.get(kl);
    return null;
  }

  function makeUniqueKey(preferredName) {
    const clean = String(preferredName || `image_${uniqueSeq}.png`)
      .replace(/[\r\n\[\]|]/g, '_')
      .trim() || `image_${uniqueSeq}.png`;
    if (!entries.has(clean)) return clean;
    const dot = clean.lastIndexOf('.');
    const stem = dot > 0 ? clean.slice(0, dot) : clean;
    const ext = dot > 0 ? clean.slice(dot) : '';
    let candidate = '';
    do {
      uniqueSeq++;
      candidate = `${stem}_${uniqueSeq}${ext}`;
    } while (entries.has(candidate));
    return candidate;
  }

  function registerEntry(key, record) {
    entries.set(key, record);
    lowerIndex.set(key.toLowerCase(), key);
    return key;
  }

  function registerBlob(preferredName, blob, avoidOverwrite = true) {
    const key = avoidOverwrite ? makeUniqueKey(preferredName) : String(preferredName).trim();
    return registerEntry(key, {
      type: 'blob',
      blob,
      mime: blob.type || detectImageMime(null, key),
      url: null,
      pending: null
    });
  }

  function registerZipEntry(preferredName, file, zipEntry) {
    const key = makeUniqueKey(preferredName);
    return registerEntry(key, {
      type: 'zip',
      file,
      zipEntry,
      fileName: preferredName,
      url: null,
      pending: null
    });
  }

  function registerDataUrl(dataUrl, prefix = 'inline_img') {
    const m = String(dataUrl || '').match(/^data:(image\/[a-z0-9.+-]+)(;base64)?,([\s\S]*)$/i);
    if (!m) return null;
    const mime = m[1].toLowerCase();
    const isB64 = Boolean(m[2]);
    const payload = m[3] || '';
    let bytes;
    if (isB64) {
      const bin = atob(payload.replace(/\s+/g, ''));
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(payload));
    }
    const extMap = {
      'image/png': '.png',
      'image/jpeg': '.jpg',
      'image/gif': '.gif',
      'image/webp': '.webp',
      'image/svg+xml': '.svg',
      'image/bmp': '.bmp'
    };
    const ext = extMap[mime] || '.png';
    const blob = new Blob([bytes], { type: mime });
    return registerBlob(`${prefix}_${uniqueSeq++}${ext}`, blob, true);
  }

  async function resolveUrl(rawKey) {
    const trimmed = String(rawKey || '').trim();
    if (!trimmed) return null;
    if (/^(https?:\/\/|data:image\/)/i.test(trimmed)) return trimmed;

    const canonical = lookupKey(trimmed);
    if (!canonical) return null;
    const rec = entries.get(canonical);
    if (!rec) return null;

    if (rec.url) {
      touchLru(canonical, rec.url);
      return rec.url;
    }

    if (rec.pending) return rec.pending;

    rec.pending = (async () => {
      try {
        let blob;
        if (rec.type === 'blob') {
          blob = rec.blob;
        } else if (rec.type === 'zip') {
          let bytes = await readZipEntryBytes({ file: rec.file }, rec.zipEntry);
          if (typeof isZstdCompressed === 'function' && isZstdCompressed(bytes)) {
            const zstd = await loadFzstd();
            bytes = zstd.decompress(bytes);
          }
          const mime = detectImageMime(bytes, rec.fileName || canonical);
          blob = new Blob([bytes], { type: mime });
        } else {
          return null;
        }

        const url = URL.createObjectURL(blob);
        rec.url = url;
        touchLru(canonical, url);
        return url;
      } finally {
        rec.pending = null;
      }
    })();

    return rec.pending;
  }

  function clear() {
    activeUrls.forEach((url) => {
      try { URL.revokeObjectURL(url); } catch (e) { /* ignore */ }
    });
    activeUrls.clear();
    entries.clear();
    lowerIndex.clear();
  }

  async function getBlob(rawKey) {
    const canonical = lookupKey(rawKey);
    if (!canonical) return null;
    const rec = entries.get(canonical);
    if (!rec) return null;
    if (rec.type === 'blob') {
      return { key: canonical, blob: rec.blob, mime: rec.mime || rec.blob.type || detectImageMime(null, canonical) };
    }
    if (rec.type === 'zip') {
      let bytes = await readZipEntryBytes({ file: rec.file }, rec.zipEntry);
      if (typeof isZstdCompressed === 'function' && isZstdCompressed(bytes)) {
        const zstd = await loadFzstd();
        bytes = zstd.decompress(bytes);
      }
      const mime = detectImageMime(bytes, rec.fileName || canonical);
      return { key: canonical, blob: new Blob([bytes], { type: mime }), mime };
    }
    return null;
  }

  async function exportReferencedMedia(rawText) {
    if (!rawText || typeof parseRichTokens !== 'function') return [];
    const tokens = parseRichTokens(rawText);
    const seen = new Set();
    const out = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      const keys = tok.type === 'img'
        ? [tok.src]
        : (tok.type === 'stack' ? [tok.base, tok.overlay] : []);
      for (let j = 0; j < keys.length; j++) {
        const k = String(keys[j] || '').trim();
        if (!k || /^(https?:\/\/|data:image\/)/i.test(k)) continue;
        const canonical = lookupKey(k);
        if (!canonical || seen.has(canonical)) continue;
        seen.add(canonical);
        try {
          const item = await getBlob(canonical);
          if (item && item.blob) out.push(item);
        } catch (e) { /* skip unreadable media */ }
      }
    }
    return out;
  }

  return {
    registerBlob,
    registerZipEntry,
    registerDataUrl,
    resolveUrl,
    getBlob,
    exportReferencedMedia,
    clear,
    has: (k) => Boolean(lookupKey(k)),
    size: () => entries.size
  };
})();

/* --- Rich Text & Inline Image Token Helpers --- */
const RE_RICH_TOKEN = /\[\[IMG_STACK:([^|\]]+)\|([^\]]+)\]\]|\[\[IMG:([^\]]+)\]\]|!\[([^\]]*)\]\(([^)\s]+)\)/g;

function hasImageTokens(text) {
  if (!text) return false;
  RE_RICH_TOKEN.lastIndex = 0;
  return RE_RICH_TOKEN.test(String(text));
}

function parseRichTokens(text) {
  const str = String(text || '');
  const tokens = [];
  RE_RICH_TOKEN.lastIndex = 0;
  let lastIdx = 0;
  let m;

  while ((m = RE_RICH_TOKEN.exec(str)) !== null) {
    if (m.index > lastIdx) {
      tokens.push({ type: 'text', value: str.slice(lastIdx, m.index) });
    }
    if (m[1] && m[2]) {
      tokens.push({ type: 'stack', base: m[1].trim(), overlay: m[2].trim() });
    } else if (m[3]) {
      tokens.push({ type: 'img', src: m[3].trim(), alt: '' });
    } else if (m[5]) {
      tokens.push({ type: 'img', src: m[5].trim(), alt: (m[4] || '').trim() });
    }
    lastIdx = RE_RICH_TOKEN.lastIndex;
  }

  if (lastIdx < str.length) {
    tokens.push({ type: 'text', value: str.slice(lastIdx) });
  }
  return tokens;
}

/* --- LaTeX Math Rendering (KaTeX + Readable Offline/PDF Fallback) --- */
const _MATH_SUP = { '0': '\u2070', '1': '\u00B9', '2': '\u00B2', '3': '\u00B3', '4': '\u2074', '5': '\u2075', '6': '\u2076', '7': '\u2077', '8': '\u2078', '9': '\u2079', '+': '\u207A', '-': '\u207B', '=': '\u207C', '(': '\u207D', ')': '\u207E', 'n': '\u207F', 'i': '\u2071' };
const _MATH_SUB = { '0': '\u2080', '1': '\u2081', '2': '\u2082', '3': '\u2083', '4': '\u2084', '5': '\u2085', '6': '\u2086', '7': '\u2087', '8': '\u2088', '9': '\u2089', '+': '\u208A', '-': '\u208B', '=': '\u208C', '(': '\u208D', ')': '\u208E' };

function _toMathScript(str, map, prefix) {
  const clean = String(str || '').trim();
  if (!clean) return '';
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (map[ch]) out += map[ch];
    else return clean.length === 1 ? `${prefix}${clean}` : `${prefix}(${clean})`;
  }
  return out;
}

function latexToReadableUnicode(tex) {
  let s = String(tex || '').trim();
  if (!s) return '';

  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname|rm|bf)\{([^{}]*)\}/g, '$1');
  }
  for (let pass = 0; pass < 3; pass++) {
    s = s.replace(/\\d?frac\{([^{}]+)\}\{([^{}]+)\}/g, (_, num, den) => {
      const n = num.trim();
      const d = den.trim();
      const nWrap = /[+\-\s]/.test(n) ? `(${n})` : n;
      const dWrap = /[+\-\s]/.test(d) ? `(${d})` : d;
      return `${nWrap}/${dWrap}`;
    });
  }
  s = s.replace(/\\sqrt\{([^{}]+)\}/g, '\u221A($1)');
  s = s.replace(/\\(?:left|right|big|Big|bigg|Bigg)\s*/g, '');
  s = s.replace(/\\[,;:! ]/g, ' ');
  s = s.replace(/\\quad|\\qquad/g, '  ');
  s = s.replace(/\\%/g, '%');

  const symMap = [
    [/\\Delta\b/g, '\u0394'], [/\\delta\b/g, '\u03B4'], [/\\sigma\b/g, '\u03C3'],
    [/\\eta\b/g, '\u03B7'], [/\\pi\b/g, '\u03C0'], [/\\theta\b/g, '\u03B8'],
    [/\\alpha\b/g, '\u03B1'], [/\\beta\b/g, '\u03B2'], [/\\gamma\b/g, '\u03B3'],
    [/\\lambda\b/g, '\u03BB'], [/\\mu\b/g, '\u03BC'], [/\\rho\b/g, '\u03C1'],
    [/\\omega\b/g, '\u03C9'], [/\\Omega\b/g, '\u03A9'], [/\\phi\b/g, '\u03C6'],
    [/\\epsilon\b|\\varepsilon\b/g, '\u03B5'], [/\\infty\b/g, '\u221E'],
    [/\\rightarrow\b|\\to\b/g, '\u2192'], [/\\leftarrow\b/g, '\u2190'],
    [/\\leftrightarrow\b/g, '\u2194'], [/\\times\b/g, '\u00D7'],
    [/\\cdot\b/g, '\u00B7'], [/\\div\b/g, '\u00F7'], [/\\pm\b/g, '\u00B1'],
    [/\\ge\b|\\geq\b/g, '\u2265'], [/\\le\b|\\leq\b/g, '\u2264'],
    [/\\ne\b|\\neq\b/g, '\u2260'], [/\\approx\b/g, '\u2248'],
    [/\\propto\b/g, '\u221D'], [/\\partial\b/g, '\u2202'],
    [/\\circ\b/g, '\u00B0'], [/\\sum\b/g, '\u2211'], [/\\int\b/g, '\u222B']
  ];
  for (let i = 0; i < symMap.length; i++) {
    s = s.replace(symMap[i][0], symMap[i][1]);
  }

  s = s.replace(/\^\{([^{}]+)\}/g, (_, g) => _toMathScript(g, _MATH_SUP, '^'));
  s = s.replace(/\^([A-Za-z0-9])/g, (_, g) => _toMathScript(g, _MATH_SUP, '^'));
  s = s.replace(/_\{([^{}]+)\}/g, (_, g) => _toMathScript(g, _MATH_SUB, '_'));
  s = s.replace(/_([A-Za-z0-9])/g, (_, g) => _toMathScript(g, _MATH_SUB, '_'));

  return s.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

function parseMathSegments(text) {
  const s = String(text || '');
  const n = s.length;
  const out = [];
  let buf = '';
  let i = 0;

  const flush = () => {
    if (buf) {
      out.push({ type: 'text', value: buf });
      buf = '';
    }
  };

  while (i < n) {
    const ch = s[i];

    if (ch === '\\' && i + 1 < n && s[i + 1] === '$') {
      buf += '$';
      i += 2;
      continue;
    }

    if (ch === '$' && i + 1 < n && s[i + 1] === '$') {
      const end = s.indexOf('$$', i + 2);
      if (end !== -1) {
        const inner = s.slice(i + 2, end).trim();
        if (inner) {
          flush();
          out.push({ type: 'display', value: inner });
          i = end + 2;
          continue;
        }
      }
    }

    if (ch === '\\' && i + 1 < n && s[i + 1] === '[') {
      const end = s.indexOf('\\]', i + 2);
      if (end !== -1) {
        const inner = s.slice(i + 2, end).trim();
        if (inner) {
          flush();
          out.push({ type: 'display', value: inner });
          i = end + 2;
          continue;
        }
      }
    }

    if (ch === '\\' && i + 1 < n && s[i + 1] === '(') {
      const end = s.indexOf('\\)', i + 2);
      if (end !== -1) {
        const inner = s.slice(i + 2, end).trim();
        if (inner) {
          flush();
          out.push({ type: 'inline', value: inner });
          i = end + 2;
          continue;
        }
      }
    }

    if (ch === '$' && i + 1 < n && !/\s/.test(s[i + 1]) && s[i + 1] !== '$') {
      let j = i + 1;
      let found = -1;
      while (j < n && s[j] !== '\n' && s[j] !== '\r') {
        if (s[j] === '\\') { j += 2; continue; }
        if (s[j] === '$') {
          if (!/\s/.test(s[j - 1]) && (j + 1 >= n || !/\d/.test(s[j + 1]))) {
            found = j;
          }
          break;
        }
        j++;
      }
      if (found !== -1) {
        const inner = s.slice(i + 1, found);
        const isCurrencyPair = /^\d[\d,.]*\s+[a-zA-Z]{2,}/.test(inner) && !/[\\^_=+\-*/<>]/.test(inner);
        if (!isCurrencyPair) {
          flush();
          out.push({ type: 'inline', value: inner });
          i = found + 1;
          continue;
        }
      }
    }

    buf += ch;
    i++;
  }

  flush();
  return out;
}

function formatMathForPlainText(text) {
  const segs = parseMathSegments(text);
  let out = '';
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.type === 'text') {
      out += seg.value;
    } else if (seg.type === 'display') {
      const readable = latexToReadableUnicode(seg.value);
      out += (out && !out.endsWith('\n') ? '\n' : '') + readable;
    } else {
      out += latexToReadableUnicode(seg.value);
    }
  }
  return out;
}

function enhanceKatexSubscripts(root) {
  if (!root || !root.querySelectorAll) return;
  const spans = root.querySelectorAll('.msupsub > .vlist-t2 > .vlist-r > .vlist > span');
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i];
    const topStr = sp.style && sp.style.top;
    if (!topStr || !topStr.endsWith('em')) continue;
    const topVal = parseFloat(topStr);
    // KaTeX vlist baseline is -3em: subscripts sit > -2.98em, superscripts sit < -3.0em
    if (Number.isFinite(topVal) && topVal > -2.98 && topVal < -2.0) {
      sp.style.top = (topVal + 0.11).toFixed(4) + 'em';
      sp.classList.add('fd-katex-sub');
    }
  }
}

function appendRichTextWithMath(container, rawText) {
  const segs = parseMathSegments(rawText);
  const hasKatex = typeof window !== 'undefined' && window.katex && typeof window.katex.render === 'function';

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.type === 'text') {
      let val = seg.value;
      if (i > 0 && segs[i - 1].type === 'display') val = val.replace(/^\r?\n+/, '');
      if (i < segs.length - 1 && segs[i + 1].type === 'display') val = val.replace(/\r?\n+$/, '');
      if (val.length > 0) {
        container.appendChild(document.createTextNode(val));
      }
      continue;
    }

    const isDisplay = seg.type === 'display';
    const node = document.createElement('span');
    node.className = isDisplay ? 'fd-math-display' : 'fd-math-inline';

    // Upgrade inline \frac to \dfrac so fractions stay full-size and legible
    const renderTex = isDisplay
      ? seg.value
      : seg.value.replace(/(^|[^a-zA-Z\\])\\frac(?=\s*\{)/g, '$1\\dfrac');

    if (hasKatex) {
      try {
        window.katex.render(renderTex, node, {
          displayMode: isDisplay,
          throwOnError: false,
          strict: false,
          trust: false,
          output: 'htmlAndMathml'
        });
        enhanceKatexSubscripts(node);
        const kHtml = !isDisplay ? node.querySelector('.katex-html') : null;
        if (kHtml && kHtml.textContent.trim().length > 34) {
          node.classList.add('is-long-inline');
        }
        if (!isDisplay && node.querySelector('.mfrac, .sqrt, .op-limits, .delimsizing')) {
          node.classList.add('has-tall-math');
        }
      } catch (_) {
        node.classList.add('fd-math-fallback');
        node.textContent = latexToReadableUnicode(seg.value);
      }
    } else {
      node.classList.add('fd-math-fallback');
      node.textContent = latexToReadableUnicode(seg.value);
    }

    container.appendChild(node);
  }
}
function stripImageTokensForPreview(text) {
  const noImgs = String(text || '')
    .replace(/\[\[IMG_STACK:[^\]]+\]\]/g, '[IMG]')
    .replace(/\[\[IMG:[^\]]+\]\]/g, '[IMG]')
    .replace(/!\[([^\]]*)\]\([^)\s]+\)/g, (_, alt) => (alt ? `[IMG: ${alt}]` : '[IMG]'));
  return formatMathForPlainText(noImgs)
    .replace(/\s+/g, ' ')
    .trim();
}

/* --- Click-to-Zoom Lightbox --- */
function openImageLightbox(srcUrl, overlayUrl = '') {
  if (!el.imgLightbox || !el.imgLightboxBody || !srcUrl) return;
  el.imgLightboxBody.innerHTML = '';

  if (overlayUrl) {
    const stack = document.createElement('div');
    stack.className = 'img-lightbox-stack';
    const baseImg = document.createElement('img');
    baseImg.className = 'img-lightbox-img';
    baseImg.src = srcUrl;
    baseImg.alt = 'Zoomed slide image';
    const ovImg = document.createElement('img');
    ovImg.className = 'img-lightbox-overlay';
    ovImg.src = overlayUrl;
    ovImg.alt = '';
    stack.appendChild(baseImg);
    stack.appendChild(ovImg);
    el.imgLightboxBody.appendChild(stack);
  } else {
    const img = document.createElement('img');
    img.className = 'img-lightbox-img';
    img.src = srcUrl;
    img.alt = 'Zoomed slide image';
    el.imgLightboxBody.appendChild(img);
  }

  el.imgLightbox.classList.remove('hidden');
}

function closeImageLightbox() {
  if (!el.imgLightbox) return;
  el.imgLightbox.classList.add('hidden');
  if (el.imgLightboxBody) el.imgLightboxBody.innerHTML = '';
}

function attachSlideImageZoom(targetEl, getUrls, allowZoomWhenUnrevealed = true) {
  targetEl.addEventListener('click', (e) => {
    if (state.annotate && state.annotate.open && state.annotate.tool !== 'cursor') return;
    if (!allowZoomWhenUnrevealed && !state.isRevealed) return;
    const urls = getUrls();
    if (!urls || !urls.base) return;
    e.stopPropagation();
    openImageLightbox(urls.base, urls.overlay || '');
  });
}

function createMissingImgBadge(name) {
  const span = document.createElement('span');
  span.className = 'slide-img-missing';
  const shortName = String(name || 'image').slice(0, 40);
  span.textContent = `[Missing image (${shortName}), re-upload file]`;
  return span;
}

function renderRichContent(container, text, options = {}) {
  const { forPrint = false, allowZoom = true, allowZoomWhenUnrevealed = true, onMediaReady = null } = options;
  container.innerHTML = '';

  const tokens = parseRichTokens(text);
  const promises = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok.type === 'text') {
      let val = tok.value;
      // Avoid extra blank lines right around block image wrappers
      if (i > 0 && tokens[i - 1].type !== 'text') val = val.replace(/^\n+/, '');
      if (i < tokens.length - 1 && tokens[i + 1].type !== 'text') val = val.replace(/\n+$/, '');
      if (val.length > 0) {
        appendRichTextWithMath(container, val);
      }
      continue;
    }

    const wrap = document.createElement('span');
    wrap.className = 'slide-img-wrap';
    container.appendChild(wrap);

    if (tok.type === 'img') {
      const p = mediaStore.resolveUrl(tok.src).then((url) => {
        if (!url) {
          wrap.appendChild(createMissingImgBadge(tok.src));
          return;
        }
        const img = document.createElement('img');
        img.className = 'slide-img';
        img.alt = tok.alt || '';
        img.decoding = forPrint ? 'sync' : 'async';
        img.src = url;
        if (!forPrint && allowZoom) {
          img.title = 'Click to zoom';
          attachSlideImageZoom(img, () => ({ base: url }), allowZoomWhenUnrevealed);
        }
        wrap.appendChild(img);

        return new Promise((resolve) => {
          const done = () => {
            if (onMediaReady) onMediaReady();
            resolve();
          };
          if (img.complete && img.naturalWidth > 0) {
            if (img.decode) img.decode().then(done).catch(done);
            else done();
          } else {
            img.addEventListener('load', () => {
              if (img.decode) img.decode().then(done).catch(done);
              else done();
            }, { once: true });
            img.addEventListener('error', () => {
              img.replaceWith(createMissingImgBadge(tok.src));
              done();
            }, { once: true });
          }
        });
      }).catch(() => {
        wrap.appendChild(createMissingImgBadge(tok.src));
      });
      promises.push(p);
    } else if (tok.type === 'stack') {
      const p = Promise.all([
        mediaStore.resolveUrl(tok.base),
        mediaStore.resolveUrl(tok.overlay)
      ]).then(([baseUrl, ovUrl]) => {
        if (!baseUrl) {
          wrap.appendChild(createMissingImgBadge(tok.base));
          return;
        }
        const stack = document.createElement('span');
        stack.className = 'slide-img-stack';

        const baseImg = document.createElement('img');
        baseImg.className = 'slide-img';
        baseImg.alt = '';
        baseImg.decoding = forPrint ? 'sync' : 'async';
        baseImg.src = baseUrl;
        stack.appendChild(baseImg);

        let ovImg = null;
        if (ovUrl) {
          ovImg = document.createElement('img');
          ovImg.className = 'slide-img-overlay';
          ovImg.alt = '';
          ovImg.decoding = forPrint ? 'sync' : 'async';
          ovImg.src = ovUrl;
          stack.appendChild(ovImg);
        }

        if (!forPrint && allowZoom) {
          stack.title = 'Click to zoom';
          attachSlideImageZoom(stack, () => ({ base: baseUrl, overlay: ovUrl || '' }), allowZoomWhenUnrevealed);
        }
        wrap.appendChild(stack);

        const waitImg = (im) => new Promise((res) => {
          if (!im) return res();
          if (im.complete && im.naturalWidth > 0) {
            if (im.decode) im.decode().then(res).catch(res);
            else res();
          } else {
            im.addEventListener('load', () => {
              if (im.decode) im.decode().then(res).catch(res);
              else res();
            }, { once: true });
            im.addEventListener('error', () => res(), { once: true });
          }
        });

        return Promise.all([waitImg(baseImg), waitImg(ovImg)]).then(() => {
          if (onMediaReady) onMediaReady();
        });
      }).catch(() => {
        wrap.appendChild(createMissingImgBadge(tok.base));
      });
      promises.push(p);
    }
  }

  return promises;
}

function loadHtmlImageElement(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    const img = new Image();
    if (/^https?:\/\//i.test(url)) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function preloadSlideImagesForCanvas(q, opts) {
  const keys = new Set();
  const collect = (txt) => {
    const toks = parseRichTokens(txt);
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type === 'img') keys.add(toks[i].src);
      else if (toks[i].type === 'stack') {
        keys.add(toks[i].base);
        keys.add(toks[i].overlay);
      }
    }
  };

  collect(q.question);
  (q.choices || []).forEach((ch) => collect(ch.text));
  if (opts.includeAnswers && q.directAnswer) collect(q.directAnswer);
  if (opts.includeExplanations && q.explanation) collect(q.explanation);

  const imgMap = new Map();
  const list = Array.from(keys);
  for (let i = 0; i < list.length; i++) {
    const k = list[i];
    try {
      const url = await mediaStore.resolveUrl(k);
      const imgEl = await loadHtmlImageElement(url);
      if (imgEl) imgMap.set(k, imgEl);
    } catch (e) { /* skip broken image */ }
  }
  return imgMap;
}