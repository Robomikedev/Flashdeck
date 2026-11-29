'use strict';

/* -------------------------------------------------------------------
   5B. ANKI IMPORTER (.apkg, .colpkg, MEDIA IMAGES & PLAIN-TEXT .txt)
   ------------------------------------------------------------------- */

function isAnkiPackageFile(file) {
  return /\.(apkg|colpkg)$/i.test((file && file.name) || '');
}

function isZstdCompressed(u8) {
  return u8 && u8.length >= 4 && u8[0] === 0x28 && u8[1] === 0xb5 && u8[2] === 0x2f && u8[3] === 0xfd;
}

function isSqliteHeader(u8) {
  if (!u8 || u8.length < 16) return false;
  const sig = 'SQLite format 3\0';
  for (let i = 0; i < 16; i++) {
    if (u8[i] !== sig.charCodeAt(i)) return false;
  }
  return true;
}

/* --- Low-RAM Sliced ZIP Reader with Android WebView Fallback --- */
function readBlobAsArrayBuffer(blob) {
  if (blob && typeof blob.arrayBuffer === 'function') {
    return blob.arrayBuffer().catch(() => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => resolve(e.target.result);
      reader.onerror = () => reject(new Error('Failed to read file bytes.'));
      reader.readAsArrayBuffer(blob);
    }));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Failed to read file bytes.'));
    reader.readAsArrayBuffer(blob);
  });
}

function hasZipMagicBytes(u8) {
  return Boolean(
    u8 &&
    u8.length >= 4 &&
    u8[0] === 0x50 &&
    u8[1] === 0x4b &&
    (
      (u8[2] === 0x03 && u8[3] === 0x04) ||
      (u8[2] === 0x05 && u8[3] === 0x06) ||
      (u8[2] === 0x07 && u8[3] === 0x08)
    )
  );
}

async function sniffFileHeaderBytes(file, maxBytes = 16) {
  try {
    const end = Math.min(file.size || maxBytes, maxBytes);
    const slice = typeof file.slice === 'function' ? file.slice(0, end) : file;
    const ab = await readBlobAsArrayBuffer(slice);
    return new Uint8Array(ab);
  } catch (e) {
    return new Uint8Array(0);
  }
}

async function inflateRawBytes(u8) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support built-in ZIP decompression.');
  }
  try {
    const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  } catch (streamErr) {
    const ds = new DecompressionStream('deflate-raw');
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(u8).then(() => writer.close());
    const readPromise = new Response(ds.readable).arrayBuffer();
    const [, ab] = await Promise.all([writePromise, readPromise]);
    return new Uint8Array(ab);
  }
}

async function indexZipFromBlob(sourceBlob) {
  const fileSize = sourceBlob.size;
  if (!fileSize || fileSize < 22) {
    throw new Error('Invalid Anki package (file is empty or truncated).');
  }

  const tailLen = Math.min(fileSize, 65557);
  const tailBuf = await readBlobAsArrayBuffer(sourceBlob.slice(fileSize - tailLen, fileSize));
  if (tailBuf.byteLength !== tailLen) {
    throw new Error('Short read on ZIP tail.');
  }
  const tailBytes = new Uint8Array(tailBuf);
  const tailDv = new DataView(tailBuf);

  let eocd = -1;
  for (let i = tailBytes.length - 22; i >= 0; i--) {
    if (tailDv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) {
    throw new Error('Invalid Anki package (not a valid ZIP archive).');
  }

  const entryCount = tailDv.getUint16(eocd + 10, true);
  const cdSize = tailDv.getUint32(eocd + 12, true);
  const cdOffset = tailDv.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('ZIP64 Anki packages over 4GB are not supported.');
  }
  if (cdOffset + cdSize > fileSize) {
    throw new Error('Corrupted ZIP central directory bounds.');
  }

  const cdBuf = await readBlobAsArrayBuffer(sourceBlob.slice(cdOffset, cdOffset + cdSize));
  if (cdBuf.byteLength !== cdSize) {
    throw new Error('Short read on ZIP central directory.');
  }
  const cdBytes = new Uint8Array(cdBuf);
  const cdDv = new DataView(cdBuf);
  const decoder = new TextDecoder('utf-8');

  const entries = new Map();
  let pos = 0;
  for (let i = 0; i < entryCount; i++) {
    if (pos + 46 > cdBytes.length || cdDv.getUint32(pos, true) !== 0x02014b50) break;
    const method = cdDv.getUint16(pos + 10, true);
    const compSize = cdDv.getUint32(pos + 20, true);
    const uncompSize = cdDv.getUint32(pos + 24, true);
    const nameLen = cdDv.getUint16(pos + 28, true);
    const extraLen = cdDv.getUint16(pos + 30, true);
    const commentLen = cdDv.getUint16(pos + 32, true);
    const localHdrOff = cdDv.getUint32(pos + 42, true);
    const name = decoder.decode(cdBytes.subarray(pos + 46, pos + 46 + nameLen));

    entries.set(name, { name, method, compSize, uncompSize, localHdrOff });
    pos += 46 + nameLen + extraLen + commentLen;
  }

  if (entries.size === 0) {
    throw new Error('No entries found inside ZIP archive.');
  }

  // Probe a non-zero offset entry to verify Android WebView supports random-access slicing
  let probeEntry = null;
  for (const ent of entries.values()) {
    if (ent.localHdrOff > 0) {
      probeEntry = ent;
      break;
    }
  }
  if (probeEntry) {
    const probeBuf = await readBlobAsArrayBuffer(sourceBlob.slice(probeEntry.localHdrOff, probeEntry.localHdrOff + 30));
    if (probeBuf.byteLength < 30 || new DataView(probeBuf).getUint32(0, true) !== 0x04034b50) {
      throw new Error('Random-access file slicing failed.');
    }
  }

  return { file: sourceBlob, entries };
}

async function indexZipEntriesFromFile(file) {
  try {
    return await indexZipFromBlob(file);
  } catch (sliceErr) {
    // Android in-app WebViews (like Messenger) frequently break file.slice() on content:// URIs.
    // Fall back to reading the file once into an in-memory Blob where slicing always works.
    const fullBuf = await readBlobAsArrayBuffer(file);
    const memBlob = new Blob([fullBuf], { type: 'application/zip' });
    return await indexZipFromBlob(memBlob);
  }
}

async function readZipEntryBytes(zip, entry) {
  const hdrBuf = await readBlobAsArrayBuffer(zip.file.slice(entry.localHdrOff, entry.localHdrOff + 30));
  const hdrDv = new DataView(hdrBuf);
  if (hdrBuf.byteLength < 30 || hdrDv.getUint32(0, true) !== 0x04034b50) {
    throw new Error(`Corrupted ZIP entry: ${entry.name}`);
  }
  const lNameLen = hdrDv.getUint16(26, true);
  const lExtraLen = hdrDv.getUint16(28, true);
  const dataStart = entry.localHdrOff + 30 + lNameLen + lExtraLen;
  const dataBuf = await readBlobAsArrayBuffer(zip.file.slice(dataStart, dataStart + entry.compSize));
  if (dataBuf.byteLength !== entry.compSize) {
    throw new Error(`Incomplete ZIP entry read: ${entry.name}`);
  }
  const compSlice = new Uint8Array(dataBuf);

  if (entry.method === 0) return compSlice;
  if (entry.method === 8) return inflateRawBytes(compSlice);
  throw new Error(`Unsupported ZIP compression method (${entry.method}) for ${entry.name}.`);
}

/* --- On-Demand Zstandard Loader (for Anki 23.10+ anki21b & media) --- */
let fzstdLoadPromise = null;
function loadFzstd() {
  if (window.fzstd && typeof window.fzstd.decompress === 'function') {
    return Promise.resolve(window.fzstd);
  }
  if (fzstdLoadPromise) return fzstdLoadPromise;

  const urls = [
    'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/umd/index.js',
    'https://unpkg.com/fzstd@0.1.1/umd/index.js'
  ];

  fzstdLoadPromise = new Promise((resolve, reject) => {
    let idx = 0;
    function tryNext() {
      if (idx >= urls.length) {
        fzstdLoadPromise = null;
        reject(new Error('Could not load Zstandard decompressor. Check internet connection or re-export with "Support older Anki versions".'));
        return;
      }
      const script = document.createElement('script');
      script.src = urls[idx++];
      script.async = true;
      script.onload = () => {
        if (window.fzstd && typeof window.fzstd.decompress === 'function') {
          resolve(window.fzstd);
        } else {
          tryNext();
        }
      };
      script.onerror = () => {
        script.remove();
        tryNext();
      };
      document.head.appendChild(script);
    }
    tryNext();
  });

  return fzstdLoadPromise;
}

/* --- Anki Media Manifest Decoder (Legacy JSON + Anki 23.10+ Protobuf) --- */
function readPbVarint(u8, pos) {
  let val = 0;
  let shift = 0;
  while (pos < u8.length) {
    const b = u8[pos++];
    val += (b & 0x7f) * Math.pow(2, shift);
    if ((b & 0x80) === 0) return { val, pos };
    shift += 7;
  }
  return { val, pos };
}

function skipPbField(u8, pos, wireType) {
  if (wireType === 0) return readPbVarint(u8, pos).pos;
  if (wireType === 1) return pos + 8;
  if (wireType === 2) {
    const lenInfo = readPbVarint(u8, pos);
    return lenInfo.pos + lenInfo.val;
  }
  if (wireType === 5) return pos + 4;
  return u8.length;
}

function decodeAnkiMediaProtobuf(u8) {
  const dec = new TextDecoder('utf-8');
  const map = {};
  let pos = 0;
  let idx = 0;

  while (pos < u8.length) {
    const tagInfo = readPbVarint(u8, pos);
    const fieldNum = Math.floor(tagInfo.val / 8);
    const wireType = tagInfo.val & 7;
    pos = tagInfo.pos;

    if (fieldNum === 1 && wireType === 2) {
      const lenInfo = readPbVarint(u8, pos);
      const end = Math.min(u8.length, lenInfo.pos + lenInfo.val);
      let ePos = lenInfo.pos;
      let name = '';

      while (ePos < end) {
        const eTag = readPbVarint(u8, ePos);
        const eField = Math.floor(eTag.val / 8);
        const eWire = eTag.val & 7;
        ePos = eTag.pos;

        if (eField === 1 && eWire === 2) {
          const nLen = readPbVarint(u8, ePos);
          name = dec.decode(u8.subarray(nLen.pos, Math.min(end, nLen.pos + nLen.val)));
          ePos = nLen.pos + nLen.val;
        } else {
          ePos = skipPbField(u8, ePos, eWire);
        }
      }

      if (name) map[String(idx)] = name;
      idx++;
      pos = end;
    } else {
      pos = skipPbField(u8, pos, wireType);
    }
  }

  return map;
}

async function registerAnkiPackageMedia(zip) {
  const mediaEntry = zip.entries.get('media');
  const keyMap = new Map(); // originalFilename (and lower) -> registered mediaStore key
  if (!mediaEntry) return { keyMap, mediaCount: 0 };

  let raw = await readZipEntryBytes(zip, mediaEntry);
  if (isZstdCompressed(raw)) {
    const zstd = await loadFzstd();
    raw = zstd.decompress(raw);
  }

  // Detect JSON vs Protobuf
  let firstNonWs = 0;
  while (firstNonWs < raw.length && (raw[firstNonWs] === 0x20 || raw[firstNonWs] === 0x09 || raw[firstNonWs] === 0x0a || raw[firstNonWs] === 0x0d)) {
    firstNonWs++;
  }

  let manifest = {};
  if (firstNonWs < raw.length && raw[firstNonWs] === 0x7b) {
    try {
      const parsed = JSON.parse(new TextDecoder('utf-8').decode(raw));
      if (parsed && typeof parsed === 'object') manifest = parsed;
    } catch (e) { /* ignore malformed media json */ }
  } else if (raw.length > 0) {
    manifest = decodeAnkiMediaProtobuf(raw);
  }

  let mediaCount = 0;
  const zipIds = Object.keys(manifest);
  for (let i = 0; i < zipIds.length; i++) {
    const zipId = zipIds[i];
    const origName = String(manifest[zipId] || '').trim();
    if (!origName) continue;
    const zEntry = zip.entries.get(zipId);
    if (!zEntry) continue;

    // Skip non-image audio/video files to keep media registry lean
    if (/\.(mp3|wav|ogg|m4a|flac|aac|mp4|webm|mkv|avi|mov)$/i.test(origName)) continue;

    const regKey = mediaStore.registerZipEntry(origName, zip.file, zEntry);
    keyMap.set(origName, regKey);
    keyMap.set(origName.toLowerCase(), regKey);
    mediaCount++;
  }

  return { keyMap, mediaCount };
}

/* --- Pure-JS Read-Only SQLite3 B-Tree Reader (Table + WITHOUT ROWID) --- */
function readSqliteVarint(u8, offset) {
  let val = 0n;
  for (let i = 0; i < 8; i++) {
    const b = u8[offset + i];
    val = (val << 7n) | BigInt(b & 0x7f);
    if ((b & 0x80) === 0) {
      return { value: val, length: i + 1 };
    }
  }
  val = (val << 8n) | BigInt(u8[offset + 8]);
  return { value: val, length: 9 };
}

function readSqliteSignedInt(u8, offset, byteLen) {
  let val = 0n;
  for (let i = 0; i < byteLen; i++) {
    val = (val << 8n) | BigInt(u8[offset + i]);
  }
  const bits = BigInt(byteLen * 8);
  const signBit = 1n << (bits - 1n);
  if (val >= signBit) {
    val -= 1n << bits;
  }
  const num = Number(val);
  return Number.isSafeInteger(num) ? num : val.toString();
}

function parseCreateTableColumns(sql) {
  if (!sql) return { columns: [], pkColIndex: -1 };
  const start = sql.indexOf('(');
  if (start === -1) return { columns: [], pkColIndex: -1 };

  let depth = 0;
  let end = -1;
  let inQuote = '';
  for (let i = start; i < sql.length; i++) {
    const ch = sql[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  if (end === -1) return { columns: [], pkColIndex: -1 };

  const body = sql.slice(start + 1, end);
  const parts = [];
  let cur = '';
  depth = 0;
  inQuote = '';
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inQuote) {
      cur += ch;
      if (ch === inQuote) inQuote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') {
      inQuote = ch;
      cur += ch;
    } else if (ch === '(') {
      depth++;
      cur += ch;
    } else if (ch === ')') {
      depth--;
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur);

  const columns = [];
  let pkColIndex = -1;
  for (let i = 0; i < parts.length; i++) {
    const seg = parts[i].replace(/--[^\r\n]*/g, '').trim();
    if (!seg) continue;
    if (/^(primary\s+key|unique|check|foreign\s+key|constraint)\b/i.test(seg)) continue;

    const m = seg.match(/^(?:"([^"]+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][A-Za-z0-9_$]*))/);
    if (!m) continue;
    const colName = (m[1] || m[2] || m[3] || m[4]).toLowerCase();
    const colIdx = columns.length;
    columns.push(colName);
    if (/\binteger\s+primary\s+key\b/i.test(seg)) {
      pkColIndex = colIdx;
    }
  }

  return { columns, pkColIndex };
}

function openSqliteReader(u8) {
  if (!isSqliteHeader(u8)) {
    throw new Error('Decompressed Anki collection is not a valid SQLite3 database.');
  }

  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let pageSize = dv.getUint16(16, false);
  if (pageSize === 1) pageSize = 65536;
  const reserved = u8[20];
  const usable = pageSize - reserved;
  const encoding = dv.getUint32(56, false);

  const utf8Dec = new TextDecoder('utf-8');
  const utf16leDec = new TextDecoder('utf-16le');
  const utf16beDec = new TextDecoder('utf-16be');

  function decodeText(slice) {
    if (encoding === 2) return utf16leDec.decode(slice);
    if (encoding === 3) return utf16beDec.decode(slice);
    return utf8Dec.decode(slice);
  }

  function readPayload(cellOff, payloadSize, isIndex) {
    const maxLocal = isIndex
      ? Math.floor(((usable - 12) * 64) / 255) - 23
      : usable - 35;

    if (payloadSize <= maxLocal) {
      return u8.subarray(cellOff, cellOff + payloadSize);
    }

    const minLocal = Math.floor(((usable - 12) * 32) / 255) - 23;
    const k = minLocal + ((payloadSize - minLocal) % (usable - 4));
    const localSize = k <= maxLocal ? k : minLocal;

    const out = new Uint8Array(payloadSize);
    out.set(u8.subarray(cellOff, cellOff + localSize), 0);

    let outPos = localSize;
    let remaining = payloadSize - localSize;
    let ovPage = dv.getUint32(cellOff + localSize, false);
    let guard = 0;

    while (remaining > 0 && ovPage > 0 && guard < 200000) {
      guard++;
      const ovOff = (ovPage - 1) * pageSize;
      if (ovOff + 4 > u8.length) break;
      const nextPage = dv.getUint32(ovOff, false);
      const take = Math.min(remaining, usable - 4);
      out.set(u8.subarray(ovOff + 4, ovOff + 4 + take), outPos);
      outPos += take;
      remaining -= take;
      ovPage = nextPage;
    }
    return out;
  }

  function parseRecord(payload) {
    const hdr = readSqliteVarint(payload, 0);
    const hdrSize = Number(hdr.value);
    let pos = hdr.length;
    const serials = [];
    while (pos < hdrSize && pos < payload.length) {
      const st = readSqliteVarint(payload, pos);
      serials.push(Number(st.value));
      pos += st.length;
    }

    const pDv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    let bodyPos = hdrSize;
    const vals = new Array(serials.length);

    for (let i = 0; i < serials.length; i++) {
      const st = serials[i];
      if (st === 0) {
        vals[i] = null;
      } else if (st === 1) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 1); bodyPos += 1;
      } else if (st === 2) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 2); bodyPos += 2;
      } else if (st === 3) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 3); bodyPos += 3;
      } else if (st === 4) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 4); bodyPos += 4;
      } else if (st === 5) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 6); bodyPos += 6;
      } else if (st === 6) {
        vals[i] = readSqliteSignedInt(payload, bodyPos, 8); bodyPos += 8;
      } else if (st === 7) {
        vals[i] = pDv.getFloat64(bodyPos, false); bodyPos += 8;
      } else if (st === 8) {
        vals[i] = 0;
      } else if (st === 9) {
        vals[i] = 1;
      } else if (st >= 12) {
        if (st % 2 === 0) {
          const len = (st - 12) / 2;
          vals[i] = payload.subarray(bodyPos, bodyPos + len);
          bodyPos += len;
        } else {
          const len = (st - 13) / 2;
          vals[i] = decodeText(payload.subarray(bodyPos, bodyPos + len));
          bodyPos += len;
        }
      }
    }
    return vals;
  }

  function readBtreeRaw(rootPage) {
    const rows = [];
    const visited = new Set();

    function visit(pageNum) {
      if (!pageNum || pageNum < 1 || visited.has(pageNum)) return;
      visited.add(pageNum);
      const pageOff = (pageNum - 1) * pageSize;
      if (pageOff + 12 > u8.length) return;
      const hdrOff = pageOff + (pageNum === 1 ? 100 : 0);
      const pageType = u8[hdrOff];
      const cellCount = dv.getUint16(hdrOff + 3, false);

      if (pageType === 0x05) {
        const rightMost = dv.getUint32(hdrOff + 8, false);
        const ptrBase = hdrOff + 12;
        for (let i = 0; i < cellCount; i++) {
          const rel = dv.getUint16(ptrBase + i * 2, false);
          const leftChild = dv.getUint32(pageOff + rel, false);
          visit(leftChild);
        }
        visit(rightMost);
      } else if (pageType === 0x0d) {
        const ptrBase = hdrOff + 8;
        for (let i = 0; i < cellCount; i++) {
          const rel = dv.getUint16(ptrBase + i * 2, false);
          let p = pageOff + rel;
          const pSz = readSqliteVarint(u8, p); p += pSz.length;
          const rId = readSqliteVarint(u8, p); p += rId.length;
          const payload = readPayload(p, Number(pSz.value), false);
          const rowidNum = Number(rId.value);
          const rowid = Number.isSafeInteger(rowidNum) ? rowidNum : rId.value.toString();
          rows.push({ rowid, vals: parseRecord(payload) });
        }
      } else if (pageType === 0x02) {
        const rightMost = dv.getUint32(hdrOff + 8, false);
        const ptrBase = hdrOff + 12;
        for (let i = 0; i < cellCount; i++) {
          const rel = dv.getUint16(ptrBase + i * 2, false);
          let p = pageOff + rel;
          const leftChild = dv.getUint32(p, false); p += 4;
          visit(leftChild);
          const pSz = readSqliteVarint(u8, p); p += pSz.length;
          const payload = readPayload(p, Number(pSz.value), true);
          rows.push({ rowid: null, vals: parseRecord(payload) });
        }
        visit(rightMost);
      } else if (pageType === 0x0a) {
        const ptrBase = hdrOff + 8;
        for (let i = 0; i < cellCount; i++) {
          const rel = dv.getUint16(ptrBase + i * 2, false);
          let p = pageOff + rel;
          const pSz = readSqliteVarint(u8, p); p += pSz.length;
          const payload = readPayload(p, Number(pSz.value), true);
          rows.push({ rowid: null, vals: parseRecord(payload) });
        }
      }
    }

    visit(rootPage);
    return rows;
  }

  const schemaRows = readBtreeRaw(1);
  const tables = new Map();
  for (let i = 0; i < schemaRows.length; i++) {
    const v = schemaRows[i].vals;
    if (v[0] === 'table' && v[1] && v[3]) {
      const meta = parseCreateTableColumns(v[4]);
      tables.set(String(v[1]).toLowerCase(), {
        name: String(v[1]),
        rootPage: Number(v[3]),
        columns: meta.columns,
        pkColIndex: meta.pkColIndex
      });
    }
  }

  function readTable(tableName) {
    const info = tables.get(String(tableName).toLowerCase());
    if (!info) return [];
    const rawRows = readBtreeRaw(info.rootPage);
    const out = new Array(rawRows.length);
    for (let i = 0; i < rawRows.length; i++) {
      const { rowid, vals } = rawRows[i];
      const obj = {};
      for (let c = 0; c < info.columns.length; c++) {
        let val = c < vals.length ? vals[c] : null;
        if (val === null && c === info.pkColIndex && rowid !== null) {
          val = rowid;
        }
        obj[info.columns[c]] = val;
      }
      if (obj.id === undefined && rowid !== null) obj.id = rowid;
      out[i] = obj;
    }
    return out;
  }

  return { hasTable: (n) => tables.has(String(n).toLowerCase()), readTable };
}

/* --- Anki HTML -> Text + [[IMG:...]] Preservation & Image Occlusion --- */
const ankiDomParser = typeof DOMParser !== 'undefined' ? new DOMParser() : null;

function mapAnkiImageSrc(rawSrc, mediaKeyMap) {
  let src = String(rawSrc || '').trim();
  if (!src) return null;
  if (/^data:image\//i.test(src)) {
    return mediaStore.registerDataUrl(src, 'anki_inline');
  }
  if (/^https?:\/\//i.test(src)) return src;

  let decoded = src;
  try { decoded = decodeURIComponent(src); } catch (e) { /* keep raw */ }

  if (mediaKeyMap) {
    if (mediaKeyMap.has(src)) return mediaKeyMap.get(src);
    if (mediaKeyMap.has(decoded)) return mediaKeyMap.get(decoded);
    if (mediaKeyMap.has(decoded.toLowerCase())) return mediaKeyMap.get(decoded.toLowerCase());
    if (mediaKeyMap.has(src.toLowerCase())) return mediaKeyMap.get(src.toLowerCase());
  }
  return decoded;
}

const ANKI_SUP_MAP = {
  '0': '\u2070', '1': '\u00B9', '2': '\u00B2', '3': '\u00B3', '4': '\u2074',
  '5': '\u2075', '6': '\u2076', '7': '\u2077', '8': '\u2078', '9': '\u2079',
  '+': '\u207A', '-': '\u207B', '=': '\u207C', '(': '\u207D', ')': '\u207E'
};
const ANKI_SUB_MAP = {
  '0': '\u2080', '1': '\u2081', '2': '\u2082', '3': '\u2083', '4': '\u2084',
  '5': '\u2085', '6': '\u2086', '7': '\u2087', '8': '\u2088', '9': '\u2089',
  '+': '\u208A', '-': '\u208B', '=': '\u208C', '(': '\u208D', ')': '\u208E'
};

function formatAnkiScriptText(raw, isSup) {
  const t = String(raw || '').replace(/\u00a0/g, ' ').trim();
  if (!t) return '';
  const map = isSup ? ANKI_SUP_MAP : ANKI_SUB_MAP;
  let allMapped = true;
  let out = '';
  for (let i = 0; i < t.length; i++) {
    if (map[t[i]]) {
      out += map[t[i]];
    } else {
      allMapped = false;
      break;
    }
  }
  if (allMapped) return out;
  return isSup ? (t.length > 1 ? `^(${t})` : `^${t}`) : `_${t}`;
}

function ankiHtmlToText(raw, mediaKeyMap = null) {
  if (raw === null || raw === undefined) return '';
  let str = String(raw);
  if (!str.trim()) return '';

  str = str.replace(/\[sound:[^\]]*\]/gi, ' ');

  let text = '';
  if (ankiDomParser) {
    try {
      const doc = ankiDomParser.parseFromString(str, 'text/html');
      if (doc && doc.body) {
        doc.body.querySelectorAll('style, script').forEach((n) => n.remove());
        doc.body.querySelectorAll('img').forEach((img) => {
          const mapped = mapAnkiImageSrc(img.getAttribute('src'), mediaKeyMap);
          if (mapped) {
            img.replaceWith(doc.createTextNode(`\n[[IMG:${mapped}]]\n`));
          } else {
            img.remove();
          }
        });
        doc.body.querySelectorAll('sup').forEach((sup) => {
          if (!sup.textContent || sup.textContent.includes('[[IMG:')) return;
          sup.replaceWith(doc.createTextNode(formatAnkiScriptText(sup.textContent, true)));
        });
        doc.body.querySelectorAll('sub').forEach((sub) => {
          if (!sub.textContent || sub.textContent.includes('[[IMG:')) return;
          sub.replaceWith(doc.createTextNode(formatAnkiScriptText(sub.textContent, false)));
        });
        doc.body.querySelectorAll('br, hr').forEach((el) => {
          el.replaceWith(doc.createTextNode('\n'));
        });
        doc.body.querySelectorAll('div, p, li, tr, h1, h2, h3, h4, h5, h6, blockquote, pre').forEach((blk) => {
          if (blk.tagName === 'LI') blk.prepend(doc.createTextNode('- '));
          blk.append(doc.createTextNode('\n'));
        });
        text = doc.body.textContent || '';
      }
    } catch (e) {
      text = str.replace(/<[^>]+>/g, '');
    }
  } else {
    text = str
      .replace(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi, (_, s) => {
        const mapped = mapAnkiImageSrc(s, mediaKeyMap);
        return mapped ? `\n[[IMG:${mapped}]]\n` : ' ';
      })
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '');
  }

  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractFirstImgKey(tokenText) {
  const m = String(tokenText || '').match(/\[\[IMG:([^\]]+)\]\]/);
  return m ? m[1].trim() : '';
}

function buildBuiltinIoMaskSvgKey(rects, targetClozeIdx) {
  const shapes = rects.map((r) => {
    const isTarget = r.cloze === targetClozeIdx;
    const fill = isTarget ? '#FF5200' : '#FFD600';
    const x = (r.left * 1000).toFixed(1);
    const y = (r.top * 1000).toFixed(1);
    const w = (r.width * 1000).toFixed(1);
    const h = (r.height * 1000).toFixed(1);
    if (r.shape === 'ellipse') {
      const cx = ((r.left + r.width / 2) * 1000).toFixed(1);
      const cy = ((r.top + r.height / 2) * 1000).toFixed(1);
      const rx = ((r.width / 2) * 1000).toFixed(1);
      const ry = ((r.height / 2) * 1000).toFixed(1);
      return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" stroke="#000000" stroke-width="3"/>`;
    }
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" stroke="#000000" stroke-width="3"/>`;
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000" preserveAspectRatio="none">${shapes}</svg>`;
  const blob = new Blob([svg], { type: 'image/svg+xml' });
  return mediaStore.registerBlob(`io_mask_c${targetClozeIdx}.svg`, blob, true);
}

function convertBuiltinImageOcclusion(occlusionText, imageFieldText, headerText, extraText) {
  const baseKey = extractFirstImgKey(imageFieldText);
  if (!baseKey) return null;

  const reIo = /\{\{c(\d+)::image-occlusion:(rect|ellipse):([^}]+)\}\}/gi;
  const rects = [];
  const clozeSet = new Set();
  let m;

  while ((m = reIo.exec(occlusionText)) !== null) {
    const cloze = m[1];
    const shape = m[2].toLowerCase();
    const params = {};
    m[3].split(':').forEach((kv) => {
      const eq = kv.indexOf('=');
      if (eq > 0) params[kv.slice(0, eq).trim().toLowerCase()] = parseFloat(kv.slice(eq + 1));
    });
    if (Number.isFinite(params.left) && Number.isFinite(params.top) && Number.isFinite(params.width) && Number.isFinite(params.height)) {
      rects.push({ cloze, shape, left: params.left, top: params.top, width: params.width, height: params.height });
      clozeSet.add(cloze);
    }
  }

  if (rects.length === 0) return null;

  const sorted = Array.from(clozeSet).sort((a, b) => Number(a) - Number(b));
  return sorted.map((cIdx) => {
    const maskKey = buildBuiltinIoMaskSvgKey(rects, cIdx);
    const qParts = [];
    if (headerText) qParts.push(headerText);
    qParts.push(`[[IMG_STACK:${baseKey}|${maskKey}]]`);
    return {
      question: qParts.join('\n'),
      choices: [],
      answer: '',
      directAnswer: `[[IMG:${baseKey}]]`,
      explanation: extraText || ''
    };
  });
}

function cleanAnkiDeckTitle(name, fallback) {
  const cleaned = String(name || '')
    .replace(/\x1f/g, ' :: ')
    .replace(/::/g, ' :: ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || /^default$/i.test(cleaned)) {
    return fallback;
  }
  return cleaned;
}

function formatAnkiTitleFromFilename(fileName) {
  const base = String(fileName || '')
    .replace(/\.(apkg|colpkg|tsv|txt)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return base || 'ANKI DECK';
}

function expandAnkiCloze(text, extraText) {
  const reCloze = /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/g;
  const indices = new Set();
  let m;
  while ((m = reCloze.exec(text)) !== null) {
    indices.add(m[1]);
  }
  if (indices.size === 0) return null;

  const sorted = Array.from(indices).sort((a, b) => Number(a) - Number(b));
  const cards = [];

  for (let i = 0; i < sorted.length; i++) {
    const targetIdx = sorted[i];
    const answers = [];
    const prompt = text.replace(reCloze, (_, idx, ans, hint) => {
      if (idx === targetIdx) {
        answers.push(ans.trim());
        return hint && hint.trim() ? `[${hint.trim()}]` : '[...]';
      }
      return ans.trim();
    }).trim();

    cards.push({
      question: prompt,
      choices: [],
      answer: '',
      directAnswer: answers.join(' / '),
      explanation: extraText || ''
    });
  }

  return cards;
}

function convertAnkiNoteToCards(rawFields, fieldNames, isHtml = true, mediaKeyMap = null) {
  const cleaned = rawFields.map((f) => (isHtml ? ankiHtmlToText(f, mediaKeyMap) : cleanCsvCell(f)));
  const lowerNames = (fieldNames || []).map((n) => String(n || '').toLowerCase().trim());

  // 1A. Built-in Anki 23.10+ Image Occlusion note type
  const occIdx = lowerNames.findIndex((n) => n === 'occlusion');
  const imgFieldIdx = lowerNames.findIndex((n) => n === 'image');
  if (occIdx >= 0 && imgFieldIdx >= 0 && /image-occlusion:/i.test(cleaned[occIdx] || '')) {
    const hdrIdx = lowerNames.findIndex((n) => n === 'header');
    const extras = [];
    for (let i = 0; i < cleaned.length; i++) {
      if (i === occIdx || i === imgFieldIdx || i === hdrIdx || !cleaned[i]) continue;
      if (/^(id|tags?)$/i.test(lowerNames[i] || '')) continue;
      extras.push(cleaned[i]);
    }
    const ioCards = convertBuiltinImageOcclusion(
      cleaned[occIdx],
      cleaned[imgFieldIdx],
      hdrIdx >= 0 ? cleaned[hdrIdx] : '',
      extras.join('\n\n')
    );
    if (ioCards && ioCards.length > 0) return ioCards;
  }

  // 1B. Image Occlusion Enhanced note type (Image + Question Mask + Answer Mask)
  const qMaskIdx = lowerNames.findIndex((n) => /^question\s*mask$/i.test(n));
  const aMaskIdx = lowerNames.findIndex((n) => /^answer\s*mask$/i.test(n));
  if (imgFieldIdx >= 0 && qMaskIdx >= 0) {
    const baseKey = extractFirstImgKey(cleaned[imgFieldIdx]);
    const qMaskKey = extractFirstImgKey(cleaned[qMaskIdx]);
    const aMaskKey = aMaskIdx >= 0 ? extractFirstImgKey(cleaned[aMaskIdx]) : '';
    if (baseKey) {
      const hdrIdx = lowerNames.findIndex((n) => n === 'header');
      const ftrIdx = lowerNames.findIndex((n) => n === 'footer');
      const skip = new Set([imgFieldIdx, qMaskIdx, aMaskIdx, hdrIdx, ftrIdx]);
      const origMaskIdx = lowerNames.findIndex((n) => /^original\s*mask$/i.test(n));
      if (origMaskIdx >= 0) skip.add(origMaskIdx);

      const qParts = [];
      if (hdrIdx >= 0 && cleaned[hdrIdx]) qParts.push(cleaned[hdrIdx]);
      qParts.push(qMaskKey ? `[[IMG_STACK:${baseKey}|${qMaskKey}]]` : `[[IMG:${baseKey}]]`);
      if (ftrIdx >= 0 && cleaned[ftrIdx]) qParts.push(cleaned[ftrIdx]);

      const ansToken = aMaskKey ? `[[IMG_STACK:${baseKey}|${aMaskKey}]]` : `[[IMG:${baseKey}]]`;
      const extras = [];
      for (let i = 0; i < cleaned.length; i++) {
        if (skip.has(i) || !cleaned[i]) continue;
        if (/^(id|uuid|guid|tags?)$/i.test(lowerNames[i] || '')) continue;
        extras.push(cleaned[i]);
      }

      return [{
        question: qParts.join('\n'),
        choices: [],
        answer: '',
        directAnswer: ansToken,
        explanation: extras.join('\n\n')
      }];
    }
  }

  // 2. Cloze deletion syntax in first field
  const firstText = cleaned[0] || '';
  if (/\{\{c\d+::[\s\S]+?\}\}/.test(firstText) && !/image-occlusion:/i.test(firstText)) {
    const extraParts = cleaned.slice(1).filter(Boolean);
    const clozes = expandAnkiCloze(firstText, extraParts.join('\n\n'));
    if (clozes && clozes.length > 0) return clozes;
  }

  // 3. AllInOne / Multiple-Choice Anki note types (Question, Q_1..Q_5, Answers)
  const qOptIndices = [];
  for (let i = 0; i < lowerNames.length; i++) {
    if (/^(q_?\d+|option\s*[a-f1-6]|choice\s*[a-f1-6]|[a-f])$/i.test(lowerNames[i])) {
      qOptIndices.push(i);
    }
  }
  const ansFieldIdx = lowerNames.findIndex((n) => /^(answers?|correct(\s*answer)?|key)$/i.test(n));
  if (qOptIndices.length >= 2 && ansFieldIdx >= 0) {
    const qFieldIdx = lowerNames.findIndex((n) => /^(question|front|prompt|stem)$/i.test(n));
    const qText = cleaned[qFieldIdx >= 0 ? qFieldIdx : 0] || '';
    const opts = qOptIndices.map((idx) => cleaned[idx]).filter(Boolean).slice(0, 6);
    const ansRaw = (cleaned[ansFieldIdx] || '').trim();

    if (qText && opts.length >= 2) {
      const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
      let ansLetter = '';

      if (/^[01](\s+[01])+$/.test(ansRaw)) {
        const bits = ansRaw.split(/\s+/);
        const oneIdx = bits.findIndex((b) => b === '1');
        if (oneIdx >= 0 && oneIdx < opts.length) ansLetter = letters[oneIdx];
      } else if (/^[a-fA-F]$/.test(ansRaw)) {
        ansLetter = ansRaw.toUpperCase();
      } else if (/^[1-6]$/.test(ansRaw)) {
        ansLetter = letters[Number(ansRaw) - 1] || '';
      } else {
        const matchIdx = opts.findIndex((o) => o.toLowerCase() === ansRaw.toLowerCase());
        if (matchIdx >= 0) ansLetter = letters[matchIdx];
      }

      const expParts = [];
      for (let i = 0; i < cleaned.length; i++) {
        if (i === (qFieldIdx >= 0 ? qFieldIdx : 0) || i === ansFieldIdx || qOptIndices.includes(i)) continue;
        if (/^(qtype|title|id|tags?)$/i.test(lowerNames[i] || '')) continue;
        if (cleaned[i]) expParts.push(cleaned[i]);
      }

      return [{
        question: qText,
        choices: opts.map((text, idx) => ({ letter: letters[idx], text })),
        answer: ansLetter,
        directAnswer: ansLetter ? '' : ansRaw,
        explanation: expParts.join('\n\n')
      }];
    }
  }

  // 4. Standard Basic / Reverse / Multi-field Anki note (text and/or images)
  const front = cleaned[0] || '';
  const back = cleaned[1] || '';
  if (!front && !back) return [];

  const extras = [];
  for (let i = 2; i < cleaned.length; i++) {
    if (!cleaned[i]) continue;
    if (/^(tags?|id|uuid|guid|deck)$/i.test(lowerNames[i] || '')) continue;
    extras.push(cleaned[i]);
  }

  return [{
    question: front || '(Blank front)',
    choices: [],
    answer: '',
    directAnswer: back,
    explanation: extras.join('\n\n')
  }];
}

function formatDeckGroupsToFlashdeckText(deckGroups) {
  const reLeadingNum = /^\s*\d+\s*[\.\)]\s+/;
  const reEmbeddedChoice = /^\s*(?:[a-fA-F]\s*[\.\)]\s+|[A-F][\.\)](?=\d))/m;
  const deckSections = [];
  let deckIdx = 0;

  deckGroups.forEach((cards, deckTitle) => {
    if (!cards || cards.length === 0) return;
    const blocks = [deckTitle];
    let qNum = 1;

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const cleanQ = card.question.replace(reLeadingNum, '').trim() || card.question;

      if (card.choices && card.choices.length > 0) {
        const lines = [`${qNum}. ${cleanQ}`];
        card.choices.forEach((ch) => {
          lines.push(`${ch.letter.toLowerCase()}. ${ch.text}`);
        });
        lines.push('');
        if (card.answer) {
          lines.push(`ANS: ${card.answer}`);
        } else if (card.directAnswer) {
          lines.push(`ANS: ${card.directAnswer}`);
        }
        if (card.explanation) lines.push(card.explanation);
        blocks.push(lines.join('\n'));
        qNum++;
      } else if (reEmbeddedChoice.test(cleanQ) && card.directAnswer) {
        const lines = [`${qNum}. ${cleanQ}`, ''];
        if (/^\s*ANS(?:WER)?\s*[:\-]/i.test(card.directAnswer)) {
          lines.push(card.directAnswer);
        } else {
          lines.push(`ANS: ${card.directAnswer}`);
        }
        if (card.explanation) lines.push(card.explanation);
        blocks.push(lines.join('\n'));
        qNum++;
      } else {
        const lines = [`${qNum}. ${cleanQ}`];
        if (card.directAnswer) lines.push(`ANS: ${card.directAnswer}`);
        if (card.explanation) lines.push(`EXP: ${card.explanation}`);
        blocks.push(lines.join('\n'));
        qNum++;
      }
    }

    const sectionText = blocks.join('\n\n');
    deckSections.push(deckIdx === 0 ? sectionText : `--- FILE: ${deckTitle} ---\n\n${sectionText}`);
    deckIdx++;
  });

  return deckSections.join('\n\n');
}

async function convertAnkiPackageToFlashdeck(file, fileName) {
  const zip = await indexZipEntriesFromFile(file);
  const fallbackTitle = formatAnkiTitleFromFilename(fileName || file.name);

  // Register embedded media lazily (0 image bytes decompressed until slide view)
  const { keyMap: mediaKeyMap, mediaCount } = await registerAnkiPackageMedia(zip);

  // Anki export priority: anki21b (modern zstd) > anki21 > anki2
  const entry21b = zip.entries.get('collection.anki21b');
  const entry21 = zip.entries.get('collection.anki21');
  const entry2 = zip.entries.get('collection.anki2');

  let dbBytes = null;
  let zstdErr = null;

  if (entry21b) {
    try {
      const raw = await readZipEntryBytes(zip, entry21b);
      if (isZstdCompressed(raw)) {
        const zstd = await loadFzstd();
        dbBytes = zstd.decompress(raw);
      } else if (isSqliteHeader(raw)) {
        dbBytes = raw;
      }
    } catch (err) {
      zstdErr = err;
    }
  }

  if (!dbBytes && entry21) {
    const raw = await readZipEntryBytes(zip, entry21);
    dbBytes = isZstdCompressed(raw) ? (await loadFzstd()).decompress(raw) : raw;
  }

  if (!dbBytes && entry2) {
    dbBytes = await readZipEntryBytes(zip, entry2);
  }

  if (!dbBytes) {
    if (zstdErr) throw zstdErr;
    throw new Error('No Anki collection database found inside this package.');
  }

  const db = openSqliteReader(dbBytes);
  const notes = db.readTable('notes');
  if (notes.length === 0) {
    throw new Error('No cards were found inside this Anki file.');
  }

  if (
    notes.length === 1 &&
    /please update to the latest anki version/i.test(String(notes[0].flds || ''))
  ) {
    throw zstdErr || new Error('This modern Anki package requires internet once to decompress, or re-export with "Support older Anki versions" enabled.');
  }

  const deckNameById = new Map();
  const fieldNamesByMid = new Map();

  if (db.hasTable('decks')) {
    const deckRows = db.readTable('decks');
    for (let i = 0; i < deckRows.length; i++) {
      const d = deckRows[i];
      if (d.id !== undefined && d.id !== null) {
        deckNameById.set(String(d.id), cleanAnkiDeckTitle(d.name, fallbackTitle));
      }
    }
  }

  if (db.hasTable('fields')) {
    const fieldRows = db.readTable('fields');
    const grouped = new Map();
    for (let i = 0; i < fieldRows.length; i++) {
      const f = fieldRows[i];
      const key = String(f.ntid);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push({ ord: Number(f.ord) || 0, name: String(f.name || '') });
    }
    grouped.forEach((arr, key) => {
      arr.sort((a, b) => a.ord - b.ord);
      fieldNamesByMid.set(key, arr.map((x) => x.name));
    });
  }

  if ((deckNameById.size === 0 || fieldNamesByMid.size === 0) && db.hasTable('col')) {
    const colRows = db.readTable('col');
    if (colRows.length > 0) {
      const col = colRows[0];
      if (deckNameById.size === 0 && typeof col.decks === 'string' && col.decks.trim()) {
        try {
          const parsedDecks = JSON.parse(col.decks);
          Object.keys(parsedDecks).forEach((id) => {
            deckNameById.set(String(id), cleanAnkiDeckTitle(parsedDecks[id].name, fallbackTitle));
          });
        } catch (e) { /* ignore malformed json */ }
      }
      if (fieldNamesByMid.size === 0 && typeof col.models === 'string' && col.models.trim()) {
        try {
          const parsedModels = JSON.parse(col.models);
          Object.keys(parsedModels).forEach((mid) => {
            const flds = Array.isArray(parsedModels[mid].flds) ? parsedModels[mid].flds : [];
            fieldNamesByMid.set(String(mid), flds.map((f) => String(f.name || '')));
          });
        } catch (e) { /* ignore malformed json */ }
      }
    }
  }

  const deckNameByNid = new Map();
  if (db.hasTable('cards')) {
    const cardRows = db.readTable('cards');
    for (let i = 0; i < cardRows.length; i++) {
      const c = cardRows[i];
      const nid = String(c.nid);
      if (!deckNameByNid.has(nid)) {
        const dName = deckNameById.get(String(c.did)) || fallbackTitle;
        deckNameByNid.set(nid, dName);
      }
    }
  }

  const deckGroups = new Map();
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const fldsRaw = typeof n.flds === 'string' ? n.flds : '';
    if (!fldsRaw.trim()) continue;

    const rawFields = fldsRaw.split('\x1f');
    const fieldNames = fieldNamesByMid.get(String(n.mid)) || [];
    const cards = convertAnkiNoteToCards(rawFields, fieldNames, true, mediaKeyMap);
    if (cards.length === 0) continue;

    const deckTitle = deckNameByNid.get(String(n.id)) || fallbackTitle;
    if (!deckGroups.has(deckTitle)) deckGroups.set(deckTitle, []);
    const bucket = deckGroups.get(deckTitle);
    for (let c = 0; c < cards.length; c++) {
      bucket.push(cards[c]);
    }
  }

  return { text: formatDeckGroupsToFlashdeckText(deckGroups), mediaCount };
}

/* --- Anki Plain-Text (.txt / .tsv) Export Support --- */
function isAnkiPlainTextExport(raw, fileName) {
  if (/\.tsv$/i.test(fileName || '')) return true;
  const cleaned = String(raw || '').replace(/^\uFEFF/, '');
  if (/^#(separator|html|notetype column|deck column|tags column|guid column)\s*:/im.test(cleaned)) {
    return true;
  }

  const lines = cleaned.replace(/\r\n/g, '\n').split('\n').filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  if (lines.length === 0) return false;

  const hasFlashdeckNums = lines.some((l) => /^\s*\d+\s*[\.\)]\s+/.test(l)) &&
    lines.some((l) => /^\s*ANS(?:WER)?\s*[:\-]/i.test(l));
  if (hasFlashdeckNums) return false;

  const sample = lines.slice(0, 10);
  const tabbed = sample.filter((l) => l.includes('\t')).length;
  return tabbed >= Math.ceil(sample.length * 0.6);
}

function convertAnkiPlainTextToFlashdeck(raw, fileName) {
  const cleaned = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = cleaned.split('\n');
  const fallbackTitle = formatAnkiTitleFromFilename(fileName);

  let sep = '\t';
  let isHtml = true;
  const skipCols = new Set();
  let deckCol = -1;
  const bodyLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith('#')) {
      const mSep = trimmed.match(/^#separator\s*:\s*(.+)$/i);
      if (mSep) {
        const key = mSep[1].trim().toLowerCase();
        if (key === 'tab') sep = '\t';
        else if (key === 'comma') sep = ',';
        else if (key === 'semicolon') sep = ';';
        else if (key === 'pipe') sep = '|';
        else if (key === 'colon') sep = ':';
        else if (key === 'space') sep = ' ';
        continue;
      }
      const mHtml = trimmed.match(/^#html\s*:\s*(true|false)/i);
      if (mHtml) {
        isHtml = mHtml[1].toLowerCase() === 'true';
        continue;
      }
      const mDeck = trimmed.match(/^#deck\s+column\s*:\s*(\d+)/i);
      if (mDeck) {
        deckCol = Math.max(0, Number(mDeck[1]) - 1);
        skipCols.add(deckCol);
        continue;
      }
      const mMetaCol = trimmed.match(/^#(notetype|tags|guid)\s+column\s*:\s*(\d+)/i);
      if (mMetaCol) {
        skipCols.add(Math.max(0, Number(mMetaCol[2]) - 1));
        continue;
      }
      continue;
    }

    bodyLines.push(line);
  }

  const deckGroups = new Map();
  for (let i = 0; i < bodyLines.length; i++) {
    let cols;
    if (sep === ',' || sep === ';' || sep === '\t') {
      const parsed = parseCsvRows(bodyLines[i]);
      cols = parsed.length > 0 ? parsed[0] : bodyLines[i].split(sep);
    } else {
      cols = bodyLines[i].split(sep);
    }

    const deckTitle = (deckCol >= 0 && cols[deckCol])
      ? cleanAnkiDeckTitle(cols[deckCol], fallbackTitle)
      : fallbackTitle;

    const noteFields = [];
    for (let c = 0; c < cols.length; c++) {
      if (skipCols.has(c)) continue;
      noteFields.push(cols[c]);
    }

    const cards = convertAnkiNoteToCards(noteFields, [], isHtml, null);
    if (cards.length === 0) continue;

    if (!deckGroups.has(deckTitle)) deckGroups.set(deckTitle, []);
    const bucket = deckGroups.get(deckTitle);
    for (let k = 0; k < cards.length; k++) {
      bucket.push(cards[k]);
    }
  }

  return formatDeckGroupsToFlashdeckText(deckGroups);
}