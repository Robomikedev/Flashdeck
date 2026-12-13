// Flashdeck Kokoro-82M English AI Voice Worker
// WebGPU-first (with safe adapter check & WASM fallback), internal silence compression,
// shader warmup, and priority-queued synthesis.
const KOKORO_CDN = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

let ttsInstance = null;
let activeDevice = 'wasm';
let activeDtype = 'q8';
let loadPromise = null;

const highQueue = [];
const bgQueue = [];
let workerBusy = false;
let minHighToken = 0;
let minBgToken = 0;

function trimAndTightenSilence(samples, sampleRate) {
  const len = samples ? samples.length : 0;
  if (len === 0) return samples;

  const threshold = 0.004;
  let start = 0;
  while (start < len && Math.abs(samples[start]) < threshold) start++;
  if (start >= len) return samples;

  let end = len - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  // 1. Trim leading & trailing dead silence down to a crisp 20ms breath margin
  const margin = Math.round(sampleRate * 0.02);
  const sliceStart = Math.max(0, start - margin);
  const sliceEnd = Math.min(len, end + 1 + margin);
  const trimmed = samples.slice(sliceStart, sliceEnd);

  // 2. Compress internal silence gaps > 180ms down to 180ms with an 8ms crossfade
  const block = Math.max(1, Math.round(sampleRate * 0.01)); // 10ms window
  const maxSilentBlocks = 18; // 180ms max internal pause
  const keepHead = 9;         // 90ms after previous word
  const keepTail = 9;         // 90ms before next word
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

  // 3. Apply 5ms fade-in/out ramp on outer edges to prevent clicks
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

async function rawAudioToWavBuffer(rawAudio) {
  if (rawAudio && rawAudio.audio && typeof rawAudio.audio.length === 'number') {
    const sr = rawAudio.sampling_rate || 24000;
    const tight = trimAndTightenSilence(rawAudio.audio, sr);
    return encodeWavFromFloat32(tight, sr);
  }
  if (rawAudio && typeof rawAudio.toWav === 'function') {
    const wav = rawAudio.toWav();
    if (wav instanceof ArrayBuffer) return wav;
    if (wav && wav.buffer instanceof ArrayBuffer) {
      return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
    }
  }
  if (rawAudio && typeof rawAudio.toBlob === 'function') {
    const blob = rawAudio.toBlob();
    return await blob.arrayBuffer();
  }
  throw new Error('Unsupported Kokoro audio output format.');
}

async function detectWebGPUAdapter() {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch (_) {
    return false;
  }
}

async function loadWithBackend(KokoroTTS, device, dtype) {
  const fileStats = new Map();
  let lastPct = -1;
  const sizeHint = device === 'webgpu' ? '~326 MB GPU' : '~92 MB CPU';

  return await KokoroTTS.from_pretrained(MODEL_ID, {
    dtype,
    device,
    progress_callback: (info) => {
      if (!info) return;
      const key = info.file || info.name || 'model';
      if (typeof info.total === 'number' && info.total > 0) {
        fileStats.set(key, {
          loaded: Math.min(info.total, Number(info.loaded) || 0),
          total: info.total
        });
        let loadedSum = 0;
        let totalSum = 0;
        fileStats.forEach((v) => {
          loadedSum += v.loaded;
          totalSum += v.total;
        });
        const pct = Math.min(98, Math.max(1, Math.round((loadedSum / totalSum) * 98)));
        if (pct !== lastPct) {
          lastPct = pct;
          self.postMessage({
            type: 'progress',
            pct,
            stage: `Loading English AI voice (${sizeHint}, cached offline)...`
          });
        }
      } else if (typeof info.progress === 'number') {
        const pct = Math.min(98, Math.max(1, Math.round(info.progress * 0.98)));
        if (pct > lastPct) {
          lastPct = pct;
          self.postMessage({ type: 'progress', pct, stage: 'Preparing English AI voice...' });
        }
      }
    }
  });
}

async function ensureModelLoaded() {
  if (ttsInstance) return ttsInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    self.postMessage({ type: 'progress', pct: 1, stage: 'Starting English AI voice engine...' });
    const mod = await import(KOKORO_CDN);
    const KokoroTTS = mod && mod.KokoroTTS;
    if (!KokoroTTS) throw new Error('Could not initialize KokoroTTS module.');

    const hasGpu = await detectWebGPUAdapter();
    let tts = null;

    if (hasGpu) {
      try {
        activeDevice = 'webgpu';
        activeDtype = 'fp32';
        tts = await loadWithBackend(KokoroTTS, 'webgpu', 'fp32');
      } catch (_) {
        tts = null;
      }
    }

    if (!tts) {
      activeDevice = 'wasm';
      activeDtype = 'q8';
      tts = await loadWithBackend(KokoroTTS, 'wasm', 'q8');
    }

    // Warm up ONNX shaders / CPU graph once so first slide plays immediately
    self.postMessage({ type: 'progress', pct: 99, stage: 'Warming up AI voice...' });
    try {
      await tts.generate('Hi.', { voice: 'af_heart', speed: 1.0 });
    } catch (_) { /* non-fatal warmup error */ }

    ttsInstance = tts;
    self.postMessage({ type: 'ready', device: activeDevice, dtype: activeDtype });
    return tts;
  })().catch((err) => {
    loadPromise = null;
    throw err;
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
        const tts = await ensureModelLoaded();
        if (isJobCancelled(job)) {
          self.postMessage({ type: 'cancelled', id: job.id });
          continue;
        }
        const audio = await tts.generate(String(job.text || ''), {
          voice: job.voice || 'af_heart',
          speed: Number(job.speed) || 1.0
        });
        if (isJobCancelled(job)) {
          self.postMessage({ type: 'cancelled', id: job.id });
          continue;
        }
        const wavBuffer = await rawAudioToWavBuffer(audio);
        self.postMessage({ type: 'audio', id: job.id, wavBuffer }, [wavBuffer]);
      } catch (err) {
        self.postMessage({
          type: 'gen_error',
          id: job.id,
          message: (err && err.message) || 'AI voice generation failed.'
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
    ensureModelLoaded().catch((err) => {
      self.postMessage({ type: 'error', message: (err && err.message) || 'Failed to load AI voice.' });
    });
    return;
  }

  if (msg.type === 'generate') {
    const job = {
      id: msg.id,
      token: Number(msg.token) || 0,
      priority: msg.priority === 'bg' ? 'bg' : 'high',
      text: msg.text,
      voice: msg.voice,
      speed: msg.speed
    };
    if (job.priority === 'bg') bgQueue.push(job);
    else highQueue.push(job);
    pumpQueue();
  }
});