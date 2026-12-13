// Flashdeck Kokoro-82M English AI Voice Worker (silence-trimmed, cancellable, cached offline)
const KOKORO_CDN = 'https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/dist/kokoro.web.js';
const MODEL_ID = 'onnx-community/Kokoro-82M-v1.0-ONNX';

let ttsInstance = null;
let loadPromise = null;
let genChain = Promise.resolve();
let minActiveToken = 0;

function trimSilenceFloat32(samples, sampleRate) {
  const len = samples ? samples.length : 0;
  if (len === 0) return samples;

  const threshold = 0.003;
  let start = 0;
  while (start < len && Math.abs(samples[start]) < threshold) start++;
  if (start >= len) return samples;

  let end = len - 1;
  while (end > start && Math.abs(samples[end]) < threshold) end--;

  // Keep a clean 20ms breath margin on each side so soft consonants never clip
  const margin = Math.round(sampleRate * 0.02);
  const sliceStart = Math.max(0, start - margin);
  const sliceEnd = Math.min(len, end + 1 + margin);
  const out = samples.slice(sliceStart, sliceEnd);

  // Apply a 5ms fade-in / fade-out ramp to guarantee zero clicks at boundaries
  const fadeSamples = Math.min(Math.round(sampleRate * 0.005), Math.floor(out.length / 4));
  for (let i = 0; i < fadeSamples; i++) {
    const gain = i / fadeSamples;
    out[i] *= gain;
    out[out.length - 1 - i] *= gain;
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
    const trimmed = trimSilenceFloat32(rawAudio.audio, sr);
    return encodeWavFromFloat32(trimmed, sr);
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

async function ensureModelLoaded() {
  if (ttsInstance) return ttsInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const fileStats = new Map();
    let lastPct = -1;

    self.postMessage({ type: 'progress', pct: 1, stage: 'Loading AI voice engine...' });
    const mod = await import(KOKORO_CDN);
    const KokoroTTS = mod && mod.KokoroTTS;
    if (!KokoroTTS) throw new Error('Could not initialize KokoroTTS module.');

    const tts = await KokoroTTS.from_pretrained(MODEL_ID, {
      dtype: 'q8',
      device: 'wasm',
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
          const pct = Math.min(99, Math.max(1, Math.round((loadedSum / totalSum) * 100)));
          if (pct !== lastPct) {
            lastPct = pct;
            self.postMessage({ type: 'progress', pct, stage: 'Downloading English AI voice (~92 MB, cached offline)...' });
          }
        } else if (typeof info.progress === 'number') {
          const pct = Math.min(99, Math.max(1, Math.round(info.progress)));
          if (pct > lastPct) {
            lastPct = pct;
            self.postMessage({ type: 'progress', pct, stage: 'Preparing English AI voice...' });
          }
        }
      }
    });

    ttsInstance = tts;
    self.postMessage({ type: 'ready' });
    return tts;
  })().catch((err) => {
    loadPromise = null;
    throw err;
  });

  return loadPromise;
}

self.addEventListener('message', (event) => {
  const msg = event.data || {};

  if (msg.type === 'cancel') {
    const t = Number(msg.minToken) || 0;
    if (t > minActiveToken) minActiveToken = t;
    return;
  }

  if (msg.type === 'load') {
    ensureModelLoaded().catch((err) => {
      self.postMessage({ type: 'error', message: (err && err.message) || 'Failed to load AI voice.' });
    });
    return;
  }

  if (msg.type === 'generate') {
    const { id, token, text, voice, speed } = msg;
    const jobToken = Number(token) || 0;

    genChain = genChain.then(async () => {
      if (jobToken < minActiveToken) {
        self.postMessage({ type: 'cancelled', id });
        return;
      }
      try {
        const tts = await ensureModelLoaded();
        if (jobToken < minActiveToken) {
          self.postMessage({ type: 'cancelled', id });
          return;
        }
        const audio = await tts.generate(String(text || ''), {
          voice: voice || 'af_heart',
          speed: Number(speed) || 1.0
        });
        if (jobToken < minActiveToken) {
          self.postMessage({ type: 'cancelled', id });
          return;
        }
        const wavBuffer = await rawAudioToWavBuffer(audio);
        self.postMessage({ type: 'audio', id, wavBuffer }, [wavBuffer]);
      } catch (err) {
        self.postMessage({
          type: 'gen_error',
          id,
          message: (err && err.message) || 'AI voice generation failed.'
        });
      }
    });
  }
});