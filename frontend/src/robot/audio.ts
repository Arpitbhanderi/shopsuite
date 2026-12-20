// Ears and mouth of the Counter Bot.
// Recording produces 16 kHz mono 16-bit WAV, the same format the ESP32 robot
// will stream later, so the phone test exercises the real voice path.

import type { VoiceLanguage } from './settings';

type AndroidVoice = {
  speak?: (text: string, lang: string, id: string) => void;
  speakWith?: (text: string, lang: string, id: string, voice: string, rate: number) => void;
  requestVoices?: () => void;
  stopSpeaking?: () => void;
};
export interface VoiceChoice {
  name: string;
  label: string;
}
export interface VoiceOptions {
  voices: Record<VoiceLanguage, string>;
  rate: number;
}
const android = () => (window as unknown as { ShopSuiteAndroid?: AndroidVoice }).ShopSuiteAndroid;

const TARGET_RATE = 16000;
const SPEECH_LEVEL = 0.018; // RMS above this counts as speech
const SILENCE_AFTER_SPEECH = 1300; // ms of quiet that ends an utterance
const NO_SPEECH_TIMEOUT = 7000;
const MAX_LENGTH = 20000;

export interface Recording {
  base64: string;
  durationMs: number;
}
export interface Recorder {
  stop: () => Promise<Recording | null>;
  cancel: () => void;
}

/** Downsample to 16 kHz mono 16-bit PCM, averaging each source window as a cheap low-pass. */
function toPcm16(samples: Float32Array, sourceRate: number): Int16Array {
  const ratio = sourceRate / TARGET_RATE;
  const length = Math.floor(samples.length / ratio);
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio),
      end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end && j < samples.length; j++) sum += samples[j];
    const value = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

function encodeWav(samples: Float32Array, sourceRate: number): Uint8Array {
  const pcm = toPcm16(samples, sourceRate);
  const length = pcm.length;
  const buffer = new ArrayBuffer(44 + length * 2),
    view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + length * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, TARGET_RATE, true);
  view.setUint32(28, TARGET_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, length * 2, true);
  for (let i = 0; i < length; i++) view.setInt16(44 + i * 2, pcm[i], true);
  return new Uint8Array(buffer);
}

const pcmBase64 = (pcm: Int16Array) => toBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));

export interface MicStream {
  stop: () => void;
}

/**
 * Continuous microphone for Gemini Live: 16 kHz PCM chunks of ~85 ms.
 * Only speech (plus a short lead-in and trailing quiet, so Gemini can tell the
 * sentence ended) is sent, which keeps an open session from filling up with
 * shop silence. While `paused()` is true (the bot is talking) nothing is sent,
 * so the bot never hears its own voice from the speaker.
 */
export async function startMicStream(options: {
  onChunk: (base64: string) => void;
  onSpeech: () => void;
  onLevel?: (level: number) => void;
  paused: () => boolean;
}): Promise<MicStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This device does not allow microphone access here.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    throw new Error('Microphone permission was not granted. Allow microphone access for ShopSuite and try again.');
  }
  const context = new AudioContext();
  if (context.state === 'suspended') await context.resume().catch(() => {});
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const LEAD_IN = 3, // chunks kept from just before speech starts (~250 ms)
    TRAIL = 14; // chunks of quiet sent after speech (~1.2 s)
  const lead: string[] = [];
  let quietChunks = TRAIL + 1,
    stopped = false;
  processor.onaudioprocess = (event) => {
    if (stopped) return;
    const input = event.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const level = Math.sqrt(sum / input.length);
    options.onLevel?.(Math.min(1, level * 8));
    if (options.paused()) {
      lead.length = 0;
      quietChunks = TRAIL + 1;
      return;
    }
    const chunk = pcmBase64(toPcm16(input, context.sampleRate));
    if (level > SPEECH_LEVEL) {
      if (quietChunks > TRAIL) {
        options.onSpeech();
        lead.splice(0).forEach(options.onChunk);
      }
      quietChunks = 0;
      options.onChunk(chunk);
    } else if (quietChunks <= TRAIL) {
      quietChunks++;
      options.onChunk(chunk);
    } else {
      lead.push(chunk);
      if (lead.length > LEAD_IN) lead.shift();
    }
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        processor.disconnect();
        mute.disconnect();
      } catch {
        /* already released */
      }
      stream.getTracks().forEach((track) => track.stop());
      void context.close().catch(() => {});
    },
  };
}

/** Plays Gemini Live's 24 kHz 16-bit PCM voice, chunk after chunk, without gaps. */
export class PcmPlayer {
  private context: AudioContext;
  private nextTime = 0;
  private sources = new Set<AudioBufferSourceNode>();

  /** Create inside a tap handler: browsers only allow sound that a user gesture started. */
  constructor() {
    this.context = new AudioContext();
    void this.context.resume().catch(() => {});
  }

  /** True while voice is playing or queued. */
  get playing(): boolean {
    return this.sources.size > 0 || this.nextTime > this.context.currentTime + 0.05;
  }

  play(base64: string, rate = 24000) {
    const binary = atob(base64);
    const samples = Math.floor(binary.length / 2);
    if (!samples) return;
    const buffer = this.context.createBuffer(1, samples, rate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < samples; i++) {
      let value = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
      if (value >= 0x8000) value -= 0x10000;
      channel[i] = value / 0x8000;
    }
    const node = this.context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.context.destination);
    const start = Math.max(this.context.currentTime + 0.02, this.nextTime);
    node.start(start);
    this.nextTime = start + buffer.duration;
    this.sources.add(node);
    node.onended = () => this.sources.delete(node);
  }

  /** Cut the voice off now (user interrupted). */
  stop() {
    for (const node of this.sources) {
      try {
        node.stop();
      } catch {
        /* already ended */
      }
    }
    this.sources.clear();
    this.nextTime = 0;
  }

  close() {
    this.stop();
    void this.context.close().catch(() => {});
  }
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export async function startRecording(options: {
  onLevel?: (level: number) => void;
  onAutoStop: () => void;
}): Promise<Recorder> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This device does not allow microphone access here.');
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
  } catch {
    throw new Error('Microphone permission was not granted. Allow microphone access for ShopSuite and try again.');
  }
  const context = new AudioContext();
  if (context.state === 'suspended') await context.resume().catch(() => {});
  const source = context.createMediaStreamSource(stream);
  // ScriptProcessor is deprecated but works in every Android WebView we target
  // and needs no separately served worklet file.
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  const chunks: Float32Array[] = [];
  const started = performance.now();
  let heardSpeech = false,
    lastSpeech = started,
    finished = false,
    autoStopped = false;

  processor.onaudioprocess = (event) => {
    if (finished) return;
    const input = event.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(input));
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const level = Math.sqrt(sum / input.length),
      now = performance.now();
    options.onLevel?.(Math.min(1, level * 8));
    if (level > SPEECH_LEVEL) {
      heardSpeech = true;
      lastSpeech = now;
    }
    const done = heardSpeech ? now - lastSpeech > SILENCE_AFTER_SPEECH : now - started > NO_SPEECH_TIMEOUT;
    if ((done || now - started > MAX_LENGTH) && !autoStopped) {
      autoStopped = true;
      options.onAutoStop();
    }
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);

  const release = () => {
    finished = true;
    processor.onaudioprocess = null;
    try {
      source.disconnect();
      processor.disconnect();
      mute.disconnect();
    } catch {
      /* already released */
    }
    stream.getTracks().forEach((track) => track.stop());
    void context.close().catch(() => {});
  };
  return {
    async stop() {
      if (finished) return null;
      const rate = context.sampleRate;
      release();
      if (!heardSpeech) return null;
      const total = chunks.reduce((n, chunk) => n + chunk.length, 0);
      const samples = new Float32Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        samples.set(chunk, offset);
        offset += chunk.length;
      }
      return { base64: toBase64(encodeWav(samples, rate)), durationMs: Math.round((total / rate) * 1000) };
    },
    cancel() {
      if (!finished) release();
    },
  };
}

/** Pick the speech language from the script the reply is written in. */
export function replyLanguage(text: string): 'gu-IN' | 'hi-IN' | 'en-IN' {
  const gujarati = (text.match(/[઀-૿]/g) || []).length;
  const hindi = (text.match(/[ऀ-ॿ]/g) || []).length;
  if (gujarati > hindi && gujarati > 0) return 'gu-IN';
  if (hindi > 0) return 'hi-IN';
  return 'en-IN';
}

function speakable(text: string, lang: string): string {
  const rupees = lang === 'gu-IN' ? 'રૂપિયા' : lang === 'hi-IN' ? 'रुपये' : 'rupees';
  return text
    .replace(/₹\s?([\d,]+(?:\.\d+)?)/g, `$1 ${rupees}`)
    .replace(/[*_#`>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

let stopCurrent: (() => void) | null = null;

export function stopSpeaking() {
  stopCurrent?.();
  stopCurrent = null;
  try {
    android()?.stopSpeaking?.();
  } catch {
    /* older Android wrapper */
  }
  try {
    window.speechSynthesis?.cancel();
  } catch {
    /* unsupported */
  }
}

export function canSpeak(): boolean {
  return Boolean(android()?.speak) || typeof window.speechSynthesis !== 'undefined';
}

// Google's speech engine names voices like "hi-in-x-hid-network". The gender of
// its Indian voices is not exposed by Android, so this is a best-effort label.
const KNOWN_GENDER: Record<string, string> = {
  hia: 'female',
  hic: 'female',
  hid: 'male',
  hie: 'male',
  ena: 'female',
  enc: 'female',
  end: 'male',
  ene: 'male',
  ahp: 'female',
  guf: 'female',
  gum: 'male',
};

/** Voices this device can speak with, grouped by bot language. */
export function listVoices(): Promise<Record<VoiceLanguage, VoiceChoice[]>> {
  const empty = (): Record<VoiceLanguage, VoiceChoice[]> => ({ hi: [], gu: [], en: [] });
  const native = android();
  if (native?.requestVoices) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        window.removeEventListener('shopsuite-tts-voices', done);
        resolve(empty());
      }, 6000);
      const done = (event: Event) => {
        clearTimeout(timer);
        window.removeEventListener('shopsuite-tts-voices', done);
        const result = empty(),
          list = ((event as CustomEvent).detail || []) as {
            name: string;
            lang: VoiceLanguage;
            quality: number;
            online: boolean;
            installed: boolean;
          }[];
        // Best sounding first: higher quality, then online (neural) voices.
        list.sort(
          (a, b) => b.quality - a.quality || Number(b.online) - Number(a.online) || a.name.localeCompare(b.name),
        );
        for (const voice of list) {
          if (!result[voice.lang]) continue;
          const code = /-x-([a-z]+)-/.exec(voice.name)?.[1] || voice.name;
          const gender = KNOWN_GENDER[code] ? ` · ${KNOWN_GENDER[code]}` : '';
          result[voice.lang].push({
            name: voice.name,
            label: `${code.toUpperCase()}${gender} · ${voice.online ? 'online' : 'on phone'}${voice.installed ? '' : ' · needs download'}`,
          });
        }
        resolve(result);
      };
      window.addEventListener('shopsuite-tts-voices', done);
      try {
        native.requestVoices!();
      } catch {
        done(new CustomEvent('shopsuite-tts-voices', { detail: [] }));
      }
    });
  }
  const result = empty();
  if (typeof window.speechSynthesis === 'undefined') return Promise.resolve(result);
  for (const voice of window.speechSynthesis.getVoices()) {
    const tag = voice.lang.replace('_', '-').toLowerCase();
    const language: VoiceLanguage | null = tag.startsWith('hi')
      ? 'hi'
      : tag.startsWith('gu')
        ? 'gu'
        : tag === 'en-in'
          ? 'en'
          : null;
    if (language) result[language].push({ name: voice.name, label: voice.name });
  }
  return Promise.resolve(result);
}

/** Speak a reply aloud. Resolves when speech ends, is interrupted, or is unavailable. */
export function speak(
  text: string,
  options: VoiceOptions = { voices: { hi: '', gu: '', en: '' }, rate: 1 },
): Promise<void> {
  stopSpeaking();
  const lang = replyLanguage(text),
    spoken = speakable(text, lang);
  const chosen = options.voices[lang.slice(0, 2) as VoiceLanguage] || '';
  if (!spoken) return Promise.resolve();
  return new Promise((resolve) => {
    let settled = false;
    const id = 'bot-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    // Android reports every utterance that ends, including one we interrupted; match ours by id.
    const nativeDone = (event: Event) => {
      if ((event as CustomEvent).detail === id) finish();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      window.removeEventListener('shopsuite-tts-done', nativeDone);
      clearTimeout(timer);
      if (stopCurrent === finish) stopCurrent = null;
      resolve();
    };
    // Never leave the bot stuck in "speaking" if the engine reports nothing.
    const timer = setTimeout(finish, 4000 + spoken.length * 140);
    stopCurrent = finish;
    const native = android();
    if (native?.speak) {
      window.addEventListener('shopsuite-tts-done', nativeDone);
      try {
        if (native.speakWith) native.speakWith(spoken, lang, id, chosen, options.rate);
        else native.speak(spoken, lang, id);
      } catch {
        finish();
      }
      return;
    }
    if (typeof window.speechSynthesis === 'undefined') {
      finish();
      return;
    }
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = lang;
    utterance.rate = options.rate;
    const voices = window.speechSynthesis.getVoices();
    const voice =
      voices.find((v) => v.name === chosen) ||
      voices.find((v) => v.lang.replace('_', '-') === lang) ||
      voices.find((v) => v.lang.slice(0, 2) === lang.slice(0, 2));
    if (voice) utterance.voice = voice;
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  });
}
