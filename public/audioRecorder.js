/**
 * Cross-platform browser WAV audio recorder (16kHz, 16-bit mono PCM).
 * Produces standard .wav blobs accepted directly by Gemini, OpenAI Whisper,
 * whisper.cpp, and faster-whisper without requiring ffmpeg.
 */

const TARGET_SAMPLE_RATE = 16000;

function downsampleBuffer(buffer, inputRate, outputRate) {
  if (outputRate >= inputRate) {
    return buffer;
  }
  const ratio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / ratio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;

  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return result;
}

function encodeWav(samples, sampleRate) {
  const numSamples = samples.length;
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);

  const writeString = (offset, str) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // 16-bit
  writeString(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export class ClinicalWavRecorder {
  constructor() {
    this.audioContext = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.processorNode = null;
    this.analyserNode = null;
    this.chunks = [];
    this.totalSamples = 0;
    this.inputSampleRate = 48000;
    this.isRecording = false;
    this.isPaused = false;
  }

  static async listInputDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput')
      .map((d, idx) => ({
        deviceId: d.deviceId,
        label: d.label || `Microphone ${idx + 1}`,
      }));
  }

  async start(deviceId = '') {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser does not support microphone recording.');
    }

    const constraints = {
      audio: {
        deviceId: deviceId ? { exact: deviceId } : undefined,
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    };

    this.mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.audioContext = new AudioCtx();
    this.inputSampleRate = this.audioContext.sampleRate;

    this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
    this.analyserNode = this.audioContext.createAnalyser();
    this.analyserNode.fftSize = 256;

    // ScriptProcessorNode provides broad cross-browser compatibility (Chrome, Safari, Edge, Firefox)
    this.processorNode = this.audioContext.createScriptProcessor(4096, 1, 1);
    this.chunks = [];
    this.totalSamples = 0;
    this.isRecording = true;
    this.isPaused = false;

    this.processorNode.onaudioprocess = (event) => {
      if (!this.isRecording || this.isPaused) return;
      const input = event.inputBuffer.getChannelData(0);
      const copy = new Float32Array(input.length);
      copy.set(input);
      this.chunks.push(copy);
      this.totalSamples += copy.length;
    };

    this.sourceNode.connect(this.analyserNode);
    this.analyserNode.connect(this.processorNode);
    this.processorNode.connect(this.audioContext.destination);
  }

  pause() {
    this.isPaused = true;
  }

  resume() {
    this.isPaused = false;
  }

  getWaveformData() {
    if (!this.analyserNode) return null;
    const data = new Uint8Array(this.analyserNode.frequencyBinCount);
    this.analyserNode.getByteTimeDomainData(data);
    return data;
  }

  async stop() {
    this.isRecording = false;
    this.isPaused = false;

    const merged = new Float32Array(this.totalSamples);
    let offset = 0;
    for (const chunk of this.chunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }

    const downsampled = downsampleBuffer(merged, this.inputSampleRate, TARGET_SAMPLE_RATE);
    const wavBlob = encodeWav(downsampled, TARGET_SAMPLE_RATE);
    const durationSeconds = Math.round((downsampled.length / TARGET_SAMPLE_RATE) * 10) / 10;

    await this.cleanup();
    return { blob: wavBlob, durationSeconds, mimeType: 'audio/wav' };
  }

  async cancel() {
    this.isRecording = false;
    this.isPaused = false;
    this.chunks = [];
    this.totalSamples = 0;
    await this.cleanup();
  }

  async cleanup() {
    try {
      if (this.processorNode) {
        this.processorNode.disconnect();
        this.processorNode.onaudioprocess = null;
      }
      if (this.analyserNode) this.analyserNode.disconnect();
      if (this.sourceNode) this.sourceNode.disconnect();
      if (this.mediaStream) {
        this.mediaStream.getTracks().forEach((t) => t.stop());
      }
      if (this.audioContext && this.audioContext.state !== 'closed') {
        await this.audioContext.close();
      }
    } catch {
      // ignore cleanup errors
    } finally {
      this.processorNode = null;
      this.analyserNode = null;
      this.sourceNode = null;
      this.mediaStream = null;
      this.audioContext = null;
    }
  }
}

/**
 * Optional browser Web Speech API live draft preview (runs alongside WAV recording).
 */
export class LiveCaptionPreview {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.recognition = null;
    this.finalText = '';
    this.active = false;
  }

  static isSupported() {
    return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
  }

  start(lang = 'zh-TW') {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return false;
    this.finalText = '';
    this.active = true;
    this.recognition = new SR();
    this.recognition.lang = lang;
    this.recognition.continuous = true;
    this.recognition.interimResults = true;

    this.recognition.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        if (res.isFinal) {
          this.finalText += res[0].transcript + '\n';
        } else {
          interim += res[0].transcript;
        }
      }
      this.onUpdate?.(this.finalText, interim);
    };

    this.recognition.onend = () => {
      if (this.active) {
        try {
          this.recognition.start();
        } catch {
          // ignore restart race
        }
      }
    };

    this.recognition.onerror = () => {
      // Keep silent — WAV recording is the primary capture mechanism
    };

    try {
      this.recognition.start();
      return true;
    } catch {
      return false;
    }
  }

  stop() {
    this.active = false;
    if (this.recognition) {
      try {
        this.recognition.onend = null;
        this.recognition.stop();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    return this.finalText.trim();
  }
}
