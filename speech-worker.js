import { pipeline, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1/+esm';

env.allowLocalModels = false;
env.useBrowserCache = true;

let transcriberPromise = null;
let loadedModelId = '';

const fileTotals = new Map();
const fileLoaded = new Map();

function reportAggregateProgress(info) {
  if (!info || typeof info !== 'object') return;
  const fileKey = String(info.file || info.name || '');
  if (fileKey) {
    if (typeof info.total === 'number' && info.total > 0) {
      fileTotals.set(fileKey, info.total);
    }
    if (typeof info.loaded === 'number' && info.loaded >= 0) {
      fileLoaded.set(fileKey, info.loaded);
    } else if (info.status === 'done' && fileTotals.has(fileKey)) {
      fileLoaded.set(fileKey, fileTotals.get(fileKey));
    }
  }

  let totalBytes = 0;
  let loadedBytes = 0;
  for (const [k, tot] of fileTotals.entries()) {
    totalBytes += tot;
    loadedBytes += Math.min(tot, fileLoaded.get(k) || 0);
  }

  let percent = 0;
  if (totalBytes > 0) {
    percent = Math.min(99, Math.max(0, Math.round((loadedBytes / totalBytes) * 100)));
  } else if (typeof info.progress === 'number') {
    percent = Math.min(99, Math.max(0, Math.round(info.progress)));
  }

  self.postMessage({
    type: 'progress',
    percent,
    status: String(info.status || 'downloading')
  });
}

async function initTranscriber() {
  if (transcriberPromise) return transcriberPromise;

  transcriberPromise = (async () => {
    const candidates = [
      {
        model: 'onnx-community/moonshine-tiny-ONNX',
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }
      },
      {
        model: 'onnx-community/whisper-tiny.en',
        dtype: { encoder_model: 'q8', decoder_model_merged: 'q8' }
      }
    ];

    let lastErr = null;
    for (const cfg of candidates) {
      try {
        fileTotals.clear();
        fileLoaded.clear();
        const pipe = await pipeline('automatic-speech-recognition', cfg.model, {
          dtype: cfg.dtype,
          device: 'wasm',
          progress_callback: reportAggregateProgress
        });
        loadedModelId = cfg.model;
        self.postMessage({ type: 'ready', model: loadedModelId });
        return pipe;
      } catch (err) {
        lastErr = err;
      }
    }
    transcriberPromise = null;
    throw lastErr || new Error('Failed to initialize speech recognition model');
  })();

  return transcriberPromise;
}

function cleanTranscriptText(raw) {
  return String(raw || '')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/<\|[^|>]*\|>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

self.addEventListener('message', async (ev) => {
  const msg = ev && ev.data ? ev.data : {};
  if (msg.type === 'load') {
    try {
      await initTranscriber();
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: msg.id || null,
        message: err && err.message ? err.message : 'ไม่สามารถโหลดโมเดลเสียงพูดบนเครื่องได้'
      });
    }
    return;
  }

  if (msg.type === 'transcribe') {
    const reqId = msg.id;
    try {
      const pipe = await initTranscriber();
      const audio = msg.audio instanceof Float32Array ? msg.audio : new Float32Array(msg.audio || []);
      const out = await pipe(audio);
      const rawText = Array.isArray(out) ? (out[0]?.text || '') : (out?.text || '');
      const text = cleanTranscriptText(rawText);
      self.postMessage({ type: 'result', id: reqId, text, model: loadedModelId });
    } catch (err) {
      self.postMessage({
        type: 'error',
        id: reqId,
        message: err && err.message ? err.message : 'ไม่สามารถประมวลผลเสียงพูดได้'
      });
    }
  }
});
