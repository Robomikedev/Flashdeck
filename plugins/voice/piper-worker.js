// Flashdeck Piper VITS English AI Voice Worker (Fast Mobile-First Neural TTS)
// Uses @diffusionstudio/vits-web@1.0.3 (OPFS offline cache) + internal silence compression
const VITS_CDN = 'https://cdn.jsdelivr.net/npm/@diffusionstudio/vits-web@1.0.3/+esm';

let vitsMod = null;
let loadedVoiceId = '';
let loadPromise = null;
let loadingVoiceId = '';

const highQueue = [];
const bgQueue = [];
let workerBusy = false;
let minHighToken = 0;
let minBgToken = 0;

function decodeWavToFloat32(arrayBuffer) {
  const view = new DataView(arrayBuffer);
  if (view.byteLength < 44) return null;

  let sampleRate = 22050;
  let bitsPerSample = 16;
  let numChannels = 1;
  let dataOffset = -1;
  let dataSize = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const id = String.fromCharCode(
      view.getUint8(offset),
      view.getUint8(offset + 1),
      view.getUint8(offset + 2),
      view.getUint8(offset + 3)
    );
    const size = view.getUint32(offset + 4, true);
    if (id === 'fmt ') {
      numChannels = view.getUint16(offset + 10, true) || 1;
      sampleRate = view.getUint32(offset + 12, true) || 22050;
      bitsPerSample = view.getUint16(offset + 22, true) || 16;
    } else if (id === 'data') {
      dataOffset = offset + 8;
      dataSize = Math.min(size, view.byteLength - dataOffset);
      break;
    }
    offset += 8 + size + (size % 2);
  }

  if (dataOffset < 0 || dataSize <= 0) return null;

  const bytesPerSample = Math.max(1, bitsPerSample >> 3);
  const frameSize = bytesPerSample * numChannels;
  const numFrames = Math.floor(dataSize / frameSize);
  const samples = new Float32Array(numFrames);

  if (bitsPerSample === 16) {
    for (let i = 0; i < numFrames; i++) {
      samples[i] = view.getInt16(dataOffset + i * frameSize, true) / 32768;
    }
  } else if (bitsPerSample === 32) {
    for (let i = 0; i < numFrames; i++) {
      samples[i] = view.getFloat32(dataOffset + i * frameSize, true);
    }
  } else {
    return null;
  }

  return { samples, sampleRate };
}

function trimAndTightenSilence(samples, sampleRate) {
  const len = samples ? samples.length : 0;
  if (len === 0) return samples;

  const threshold = 0.004;
  let start = 0;
  while (start < len && Math.abs(samples[start]) < threshold) start++;
  if (start >= len) return samples;

  let end = len - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  const margin = Math.round(sampleRate * 0.02);
  const sliceStart = Math.max(0, start - margin);
  const sliceEnd = Math.min(len, end + 1 + margin);
  const trimmed = samples.slice(sliceStart, sliceEnd);

  // Compress internal pauses > 180ms down to 180ms with an 8ms crossfade
  const block = Math.max(1, Math.round(sampleRate * 0.01));
  const maxSilentBlocks = 18;
  const keepHead = 9;
  const keepTail = 9;
  const xfade = Math.min(Math.round(sampleRate * 0.008), block);
  const numBlocks = Math.ceil(trimmed.length / block);

  const isSilent = new Uint8Array(numBlocks);
  for (let b = 0; b < numBlocks; b++) {
    const b0 = b * block;
    const b1 = Math.min(trimmed.length, b0 + block);
    let peak = 0;
    for (let i = b0; i < b1; i++) {
      const a = Math.abs(trimmed[i]);
      if (a > peak) peak = a;
    }
    if (peak < threshold) isSilent[b] = 1;
  }

  const segments = [];
  let segStart = 0;
  let b = 0;
  while (b < numBlocks) {
    if (isSilent[b]) {
      const runStart = b;
      while (b < numBlocks && isSilent[b]) b++;
      if ((b - runStart) > maxSilentBlocks) {
        const cutStart = Math.min(trimmed.length, (runStart + keepHead) * block);
        const cutEnd = Math.min(trimmed.length, (b - keepTail) * block);
        if (cutEnd > cutStart) {
          segments.push([segStart, cutStart]);
          segStart = cutEnd;
        }
      }
    } else {
      b++;
    }
  }
  segments.push([segStart, trimmed.length]);

  let out;
  if (segments.length === 1) {
    out = trimmed;
  } else {
    let totalLen = 0;
    for (let s = 0; s < segments.length; s++) {
      totalLen += segments[s][1] - segments[s][0];
      if (s > 0) totalLen -= xfade;
    }
    out = new Float32Array(Math.max(1, totalLen));
    let writePos = 0;
    for (let s = 0; s < segments.length; s++) {
      const a = segments[s][0];
      const c = segments[s][1];
      const segLen = c - a;
      if (s > 0 && writePos >= xfade && segLen >= xfade) {
        for (let k = 0; k < xfade; k++) {
          const t = k / xfade;
          out[writePos - xfade + k] = out[writePos - xfade + k] * (1 - t) + trimmed[a + k] * t;
        }
        out.set(trimmed.subarray(a + xfade, c), writePos);
        writePos += segLen - xfade;
      } else {
        out.set(trimmed.subarray(a, c), writePos);
        writePos += segLen;
      }
    }
    if (writePos < out.length) out = out.subarray(0, writePos);
  }

  const fadeSamples = Math.min(Math.round(sampleRate * 0.005), Math.floor(out.length / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const g = i / fadeSamples;
    out[i] *= g;
    out[out.length - 1 - i] *= g;
  }
  return out;
}

function encodeWavFromFloat32(samples, sampleRate) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (off, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    let s = samples[i];
    if (s > 1) s = 1;
    else if (s < -1) s = -1;
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    offset += 2;
  }
  return buffer;
}

async function getVitsModule() {
  if (vitsMod) return vitsMod;
  vitsMod = await import(VITS_CDN);
  if (!vitsMod || typeof vitsMod.predict !== 'function') {
    vitsMod = null;
    throw new Error('Could not initialize Piper VITS module.');
  }
  return vitsMod;
}

async function ensureVoiceLoaded(voiceId) {
  const target = voiceId || 'en_US-hfc_female-medium';
  if (vitsMod && loadedVoiceId === target) return vitsMod;
  if (loadPromise && loadingVoiceId === target) return loadPromise;

  loadingVoiceId = target;
  loadPromise = (async () => {
    self.postMessage({ type: 'progress', pct: 2, stage: 'Starting Piper neural engine...' });
    const vits = await getVitsModule();

    let isStored = false;
    try {
      const list = typeof vits.stored === 'function' ? await vits.stored() : [];
      isStored = Array.isArray(list) && list.includes(target);
    } catch (_) {
      isStored = false;
    }

    if (!isStored && typeof vits.download === 'function') {
      let lastPct = 2;
      const sizeHint = target.endsWith('-low') ? '~18 MB' : '~63 MB';
      await vits.download(target, (p) => {
        if (!p) return;
        const pct = (p.total && p.total > 0)
          ? Math.min(95, Math.max(3, Math.round((p.loaded / p.total) * 95)))
          : Math.min(95, lastPct + 2);
        if (pct !== lastPct) {
          lastPct = pct;
          self.postMessage({
            type: 'progress',
            pct,
            stage: `Downloading Piper English voice (${sizeHint}, cached offline)...`
          });
        }
      });
    } else {
      self.postMessage({ type: 'progress', pct: 75, stage: 'Loading cached Piper voice...' });
    }

    self.postMessage({ type: 'progress', pct: 97, stage: 'Warming up Piper voice...' });
    try {
      await vits.predict({ text: 'Hi.', voiceId: target });
    } catch (_) { /* non-fatal warmup */ }

    loadedVoiceId = target;
    self.postMessage({ type: 'ready', voiceId: target, device: 'wasm' });
    return vits;
  })().finally(() => {
    loadPromise = null;
    loadingVoiceId = '';
  });

  return loadPromise;
}

function isJobCancelled(job) {
  return job.priority === 'bg'
    ? (job.token < minBgToken)
    : (job.token < minHighToken);
}

function popNextJob() {
  while (highQueue.length > 0) {
    const job = highQueue.shift();
    if (isJobCancelled(job)) {
      self.postMessage({ type: 'cancelled', id: job.id });
      continue;
    }
    return job;
  }
  while (bgQueue.length > 0) {
    const job = bgQueue.shift();
    if (isJobCancelled(job)) {
      self.postMessage({ type: 'cancelled', id: job.id });
      continue;
    }
    return job;
  }
  return null;
}

async function pumpQueue() {
  if (workerBusy) return;
  workerBusy = true;
  try {
    while (true) {
      const job = popNextJob();
      if (!job) break;
      try {
        const targetVoice = job.voice || 'en_US-hfc_female-medium';
        const vits = await ensureVoiceLoaded(targetVoice);
        if (isJobCancelled(job)) {
          self.postMessage({ type: 'cancelled', id: job.id });
          continue;
        }
        const wavBlob = await vits.predict({
          text: String(job.text || ''),
          voiceId: targetVoice
        });
        if (isJobCancelled(job)) {
          self.postMessage({ type: 'cancelled', id: job.id });
          continue;
        }
        let wavBuffer = await wavBlob.arrayBuffer();
        const decoded = decodeWavToFloat32(wavBuffer);
        if (decoded && decoded.samples && decoded.samples.length > 0) {
          const tight = trimAndTightenSilence(decoded.samples, decoded.sampleRate);
          wavBuffer = encodeWavFromFloat32(tight, decoded.sampleRate);
        }
        self.postMessage({ type: 'audio', id: job.id, wavBuffer }, [wavBuffer]);
      } catch (err) {
        self.postMessage({
          type: 'gen_error',
          id: job.id,
          message: (err && err.message) || 'Piper voice generation failed.'
        });
      }
    }
  } finally {
    workerBusy = false;
    if (highQueue.length > 0 || bgQueue.length > 0) pumpQueue();
  }
}

self.addEventListener('message', (event) => {
  const msg = event.data || {};

  if (msg.type === 'cancel') {
    const t = Number(msg.minToken) || 0;
    if (msg.scope === 'bg') {
      if (t > minBgToken) minBgToken = t;
    } else {
      if (t > minHighToken) minHighToken = t;
    }
    return;
  }

  if (msg.type === 'load') {
    ensureVoiceLoaded(msg.voice).catch((err) => {
      self.postMessage({ type: 'error', message: (err && err.message) || 'Failed to load Piper voice.' });
    });
    return;
  }

  if (msg.type === 'generate') {
    const job = {
      id: msg.id,
      token: Number(msg.token) || 0,
      priority: msg.priority === 'bg' ? 'bg' : 'high',
      text: msg.text,
      voice: msg.voice || 'en_US-hfc_female-medium'
    };
    if (job.priority === 'bg') bgQueue.push(job);
    else highQueue.push(job);
    pumpQueue();
  }
});