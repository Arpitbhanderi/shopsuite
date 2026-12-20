// Counter Bot settings live on this device only. The Gemini key is never put
// in the app bundle or in shop records; each device that runs the bot holds it.
export type VoiceLanguage = 'hi' | 'gu' | 'en';
export type BotEngine = 'live' | 'classic';
export interface BotSettings {
  apiKey: string;
  /** live = Gemini Live (Gemini's own voice, real-time); classic = one request per question + device voice. */
  engine: BotEngine;
  model: string;
  /** Gemini Live model; empty = pick the best one this key offers. */
  liveModel: string;
  /** Gemini Live voice name; empty = Gemini's default voice. */
  liveVoice: string;
  /** Money actions above this amount need a spoken "yes" first. 0 = always ask. */
  confirmAbove: number;
  speakReplies: boolean;
  /** Chosen speech voice per language; empty = the device's default voice. */
  voices: Record<VoiceLanguage, string>;
  speechRate: number;
}

const KEY = 'shopsuite-counter-bot';
// Measured on the free tier: the "lite" flash models answer in about a second,
// while the full flash models can take minutes. Voice needs the fast one.
const defaults: BotSettings = {
  apiKey: '',
  engine: 'live',
  model: 'gemini-flash-lite-latest',
  liveModel: '',
  liveVoice: '',
  confirmAbove: 2000,
  speakReplies: true,
  voices: { hi: '', gu: '', en: '' },
  speechRate: 1,
};

export function loadSettings(): BotSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
    const voice = (language: VoiceLanguage) =>
      typeof saved.voices?.[language] === 'string' ? saved.voices[language] : '';
    return {
      apiKey: typeof saved.apiKey === 'string' ? saved.apiKey : defaults.apiKey,
      engine: saved.engine === 'classic' ? 'classic' : 'live',
      model: typeof saved.model === 'string' && saved.model.trim() ? saved.model.trim() : defaults.model,
      liveModel: typeof saved.liveModel === 'string' ? saved.liveModel.trim() : '',
      liveVoice: typeof saved.liveVoice === 'string' ? saved.liveVoice.trim() : '',
      confirmAbove:
        Number.isFinite(Number(saved.confirmAbove)) && Number(saved.confirmAbove) >= 0
          ? Number(saved.confirmAbove)
          : defaults.confirmAbove,
      speakReplies: saved.speakReplies !== false,
      voices: { hi: voice('hi'), gu: voice('gu'), en: voice('en') },
      speechRate:
        Number(saved.speechRate) >= 0.6 && Number(saved.speechRate) <= 1.6
          ? Number(saved.speechRate)
          : defaults.speechRate,
    };
  } catch {
    return { ...defaults, voices: { ...defaults.voices } };
  }
}

export function saveSettings(settings: BotSettings) {
  localStorage.setItem(KEY, JSON.stringify(settings));
}
