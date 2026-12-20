import { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Square, Send, Settings as SettingsIcon, X, RotateCcw, ChevronLeft } from 'lucide-react';
import { useAccess } from '../services/access';
import { Brain, type BotEvent } from '../robot/brain';
import { LiveBrain, LiveUnavailable, type LiveState } from '../robot/live';
import {
  startRecording,
  speak,
  stopSpeaking,
  canSpeak,
  listVoices,
  type Recorder,
  type VoiceChoice,
} from '../robot/audio';
import { loadSettings, saveSettings, type BotSettings, type VoiceLanguage } from '../robot/settings';
import { listModels, listLiveModels } from '../robot/gemini';
import { useUIStore } from '../store/index';
import { Preview } from './ShopUI';
import './CounterBot.css';

type Mood = 'idle' | 'listening' | 'thinking' | 'speaking';
interface Line {
  id: number;
  from: 'user' | 'bot' | 'action' | 'error';
  text: string;
  status?: 'done' | 'waiting' | 'failed';
}

const POSITION_KEY = 'shopsuite-counter-bot-position';
/** Opens the Counter Bot panel from anywhere (the phone + sheet uses it). */
export const OPEN_BOT_EVENT = 'shopsuite-open-bot';
const SIZE = 64,
  EDGE = 12;
const VOICE_LANGUAGES: { id: VoiceLanguage; name: string; sample: string }[] = [
  { id: 'hi', name: 'Hindi', sample: 'नमस्ते, मैं ज़ंकार विज़न का काउंटर बॉट हूँ। रमेश भाई का ₹1250 बाकी है।' },
  { id: 'gu', name: 'Gujarati', sample: 'નમસ્તે, હું શોપસ્યુટ ડેમો સ્ટોરનો કાઉન્ટર બોટ છું. રમેશભાઈના ₹1250 બાકી છે.' },
  { id: 'en', name: 'English', sample: 'Hello, I am the ShopSuite counter bot. Ramesh Patel owes ₹1250.' },
];
// Gemini's prebuilt voices. Names come from Google; the style labels are Google's own short descriptions.
const LIVE_VOICES: [string, string][] = [
  ['Kore', 'firm'],
  ['Aoede', 'breezy'],
  ['Leda', 'youthful'],
  ['Zephyr', 'bright'],
  ['Puck', 'upbeat'],
  ['Charon', 'informative'],
  ['Fenrir', 'excitable'],
  ['Orus', 'firm'],
];
const clamp = (value: number, max: number) => Math.min(Math.max(EDGE, value), Math.max(EDGE, max));

function Face({ mood }: { mood: Mood }) {
  return (
    <span className={`bot-face bot-${mood}`} aria-hidden="true">
      <span className="bot-eye" />
      <span className="bot-eye" />
      <span className="bot-mouth" />
    </span>
  );
}

function BotSettingsView({ onDone }: { onDone: () => void }) {
  const [draft, setDraft] = useState<BotSettings>(loadSettings);
  const [models, setModels] = useState<string[]>([]),
    [liveModels, setLiveModels] = useState<string[]>([]),
    [note, setNote] = useState(''),
    [checking, setChecking] = useState(false);
  const [voices, setVoices] = useState<Record<VoiceLanguage, VoiceChoice[]> | null>(null);
  useEffect(() => {
    let active = true;
    void listVoices().then((found) => {
      if (active) setVoices(found);
    });
    return () => {
      active = false;
      stopSpeaking();
    };
  }, []);
  async function check() {
    setChecking(true);
    setNote('');
    try {
      const [found, live] = await Promise.all([
        listModels(draft.apiKey.trim()),
        listLiveModels(draft.apiKey.trim()).catch(() => [] as string[]),
      ]);
      setModels(found);
      setLiveModels(live);
      setNote(
        `Key works. ${found.length} chat models` +
          (live.length
            ? ` and ${live.length} Live voice models (best: ${live[0]}).`
            : '. No Live voice models for this key.'),
      );
    } catch (error: any) {
      setNote(error.message || 'Could not check the key.');
    } finally {
      setChecking(false);
    }
  }
  return (
    <div className="bot-settings">
      <label>
        <span>Gemini API key</span>
        <input
          type="password"
          autoComplete="off"
          value={draft.apiKey}
          placeholder="Paste key from Google AI Studio"
          onChange={(e) => setDraft({ ...draft, apiKey: e.target.value })}
        />
      </label>
      <p className="bot-hint">
        Free key:{' '}
        <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer">
          aistudio.google.com/apikey
        </a>
        . It is saved only on this device.
      </p>
      <label>
        <span>Voice mode</span>
        <select
          value={draft.engine}
          onChange={(e) => setDraft({ ...draft, engine: e.target.value === 'classic' ? 'classic' : 'live' })}
        >
          <option value="live">Gemini Live: Gemini's own voice, real-time</option>
          <option value="classic">Normal: one question at a time, phone's voice</option>
        </select>
      </label>
      {draft.engine === 'live' ? (
        <>
          <label>
            <span>Live model</span>
            <input
              list="bot-live-models"
              value={draft.liveModel}
              placeholder="Automatic (best this key offers)"
              onChange={(e) => setDraft({ ...draft, liveModel: e.target.value })}
            />
            <datalist id="bot-live-models">
              {liveModels.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <label>
            <span>Gemini voice</span>
            <select value={draft.liveVoice} onChange={(e) => setDraft({ ...draft, liveVoice: e.target.value })}>
              <option value="">Default</option>
              {LIVE_VOICES.map(([name, label]) => (
                <option key={name} value={name}>
                  {name} · {label}
                </option>
              ))}
            </select>
          </label>
          <p className="bot-hint">
            Tap the bot once and talk normally; it answers out loud and keeps listening. Tap while it talks to cut it
            off, tap while it listens to end. It hangs up by itself after 40 seconds of quiet. If Live cannot start, the
            bot uses Normal mode for that question.
          </p>
        </>
      ) : (
        <>
          <label>
            <span>Model</span>
            <input
              list="bot-models"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            />
            <datalist id="bot-models">
              {models.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </label>
          <p className="bot-hint">
            Use a “flash-lite” model. On the free plan it answers in about a second; the bigger models can take minutes.
          </p>
        </>
      )}
      <label>
        <span>Ask before money actions above ₹</span>
        <input
          type="number"
          min="0"
          step="100"
          value={draft.confirmAbove}
          onChange={(e) => setDraft({ ...draft, confirmAbove: Math.max(0, Number(e.target.value) || 0) })}
        />
      </label>
      <p className="bot-hint">Smaller amounts are saved straight away and read back. 0 = always ask first.</p>
      <label className="bot-check">
        <input
          type="checkbox"
          checked={draft.speakReplies}
          onChange={(e) => setDraft({ ...draft, speakReplies: e.target.checked })}
        />
        <span>{draft.engine === 'live' ? 'Speak replies aloud (Normal mode fallback)' : 'Speak replies aloud'}</span>
      </label>
      {draft.speakReplies && (
        <fieldset className="bot-voices">
          <legend>Voice</legend>
          {VOICE_LANGUAGES.map(({ id, name, sample }) => (
            <div className="bot-voice" key={id}>
              <label>
                <span>{name}</span>
                <select
                  value={draft.voices[id]}
                  onChange={(e) => setDraft({ ...draft, voices: { ...draft.voices, [id]: e.target.value } })}
                >
                  <option value="">Automatic</option>
                  {(voices?.[id] || []).map((voice) => (
                    <option key={voice.name} value={voice.name}>
                      {voice.label}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="shop-secondary"
                onClick={() => void speak(sample, { voices: draft.voices, rate: draft.speechRate })}
              >
                Test
              </button>
            </div>
          ))}
          <label>
            <span>Speed</span>
            <select
              value={draft.speechRate}
              onChange={(e) => setDraft({ ...draft, speechRate: Number(e.target.value) })}
            >
              {[
                [0.8, 'Slow'],
                [0.9, 'A little slow'],
                [1, 'Normal'],
                [1.1, 'A little fast'],
                [1.25, 'Fast'],
              ].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className="bot-hint">
            {voices === null
              ? 'Loading voices…'
              : !canSpeak()
                ? 'This device cannot speak replies. Update the ShopSuite Android app.'
                : VOICE_LANGUAGES.every(({ id }) => !voices[id].length)
                  ? 'No extra voices were found. Update the ShopSuite Android app, or install Hindi and Gujarati voices in Android Settings > Text-to-speech.'
                  : 'Pick a voice and press Test. “Online” voices usually sound the most natural. Male or female labels are a best guess, so trust your ear.'}
          </p>
        </fieldset>
      )}
      {note && (
        <p className="bot-note" role="status">
          {note}
        </p>
      )}
      <div className="bot-settings-actions">
        <button
          type="button"
          className="shop-secondary"
          disabled={checking || !draft.apiKey.trim()}
          onClick={() => void check()}
        >
          {checking ? 'Checking…' : 'Check key'}
        </button>
        <button
          type="button"
          className="shop-primary"
          onClick={() => {
            saveSettings({
              ...draft,
              apiKey: draft.apiKey.trim(),
              model: draft.model.trim() || 'gemini-flash-lite-latest',
              liveModel: draft.liveModel.trim(),
            });
            onDone();
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
}

export default function CounterBot() {
  const botPrint = useUIStore((s) => s.botPrint);
  const setBotPrint = useUIStore((s) => s.setBotPrint);
  const { staff } = useAccess();
  const [mood, setMood] = useState<Mood>('idle');
  const [open, setOpen] = useState(false),
    [showSettings, setShowSettings] = useState(false);
  const [lines, setLines] = useState<Line[]>([]),
    [typed, setTyped] = useState('');
  const [position, setPosition] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(POSITION_KEY) || 'null');
      if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved as { x: number; y: number };
    } catch {
      /* use default */
    }
    return { x: window.innerWidth - SIZE - 18, y: window.innerHeight - SIZE - 96 };
  });
  const moodRef = useRef<Mood>('idle'),
    recorder = useRef<Recorder | null>(null),
    nextId = useRef(1);
  const bubble = useRef<HTMLButtonElement>(null),
    log = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; startX: number; startY: number; moved: boolean } | null>(null);
  const alive = useRef(true);
  // On phones the floating bubble is hidden (it covered row menus); the + sheet opens the bot instead.
  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_BOT_EVENT, show);
    return () => window.removeEventListener(OPEN_BOT_EVENT, show);
  }, []);

  const addLine = (line: Omit<Line, 'id'>) =>
    setLines((current) => [...current.slice(-60), { ...line, id: nextId.current++ }]);
  const changeMood = (next: Mood) => {
    moodRef.current = next;
    setMood(next);
  };
  const onEvent = useRef<(event: BotEvent) => void>(() => {});
  onEvent.current = (event) =>
    addLine(
      event.type === 'heard'
        ? { from: 'user', text: event.text }
        : event.type === 'reply'
          ? { from: 'bot', text: event.text }
          : { from: 'action', text: event.text, status: event.status },
    );
  const [liveOn, setLiveOn] = useState(false),
    [tokens, setTokens] = useState({ session: 0, turn: 0 });
  const onLiveState = useRef<(state: LiveState, error?: string) => void>(() => {});
  onLiveState.current = (state, error) => {
    setLiveOn(state !== 'closed');
    if (error) addLine({ from: 'error', text: error });
    changeMood(
      state === 'listening'
        ? 'listening'
        : state === 'speaking'
          ? 'speaking'
          : state === 'closed'
            ? 'idle'
            : 'thinking',
    );
  };
  const brain = useMemo(
    () =>
      new Brain({ name: staff?.name || 'Staff', role: staff?.role || 'cashier' }, (event) => onEvent.current(event)),
    [staff?.id, staff?.name, staff?.role],
  );
  const live = useMemo(
    () =>
      new LiveBrain(
        { name: staff?.name || 'Staff', role: staff?.role || 'cashier' },
        (event) => onEvent.current(event),
        (state, error) => onLiveState.current(state, error),
      ),
    [staff?.id, staff?.name, staff?.role],
  );
  useEffect(() => () => live.stop(), [live]);
  useEffect(() => {
    if (!liveOn) return;
    const timer = setInterval(() => setTokens({ session: live.tokens, turn: live.lastTurnTokens }), 1000);
    return () => clearInterval(timer);
  }, [liveOn, live]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      recorder.current?.cancel();
      stopSpeaking();
    };
  }, []);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [lines, open, mood]);
  useEffect(() => {
    const keepInside = () =>
      setPosition((p) => ({
        x: clamp(p.x, window.innerWidth - SIZE - EDGE),
        y: clamp(p.y, window.innerHeight - SIZE - EDGE),
      }));
    keepInside();
    window.addEventListener('resize', keepInside);
    return () => window.removeEventListener('resize', keepInside);
  }, []);

  async function ask(input: { audioBase64?: string; text?: string }) {
    changeMood('thinking');
    try {
      const reply = await brain.send(input);
      if (!alive.current) return;
      addLine({ from: 'bot', text: reply || '…' });
      const settings = loadSettings();
      if (reply && settings.speakReplies && canSpeak()) {
        changeMood('speaking');
        await speak(reply, { voices: settings.voices, rate: settings.speechRate });
        // Tapping the bot while it talks interrupts it and starts listening; do not undo that.
        if (!alive.current || moodRef.current !== 'speaking') return;
      }
      changeMood('idle');
      // A question from the bot (which customer? cash or UPI? confirm?) expects a spoken answer.
      if (input.audioBase64 && /[?？]\s*$/.test(reply)) void listen();
    } catch (error: any) {
      if (!alive.current) return;
      addLine({ from: 'error', text: error.message || 'Something went wrong.' });
      changeMood('idle');
    }
  }

  async function listen() {
    if (moodRef.current === 'thinking' || moodRef.current === 'listening') return;
    if (!loadSettings().apiKey) {
      setOpen(true);
      setShowSettings(true);
      return;
    }
    stopSpeaking();
    changeMood('listening');
    try {
      recorder.current = await startRecording({
        onLevel: (level) => bubble.current?.style.setProperty('--bot-level', level.toFixed(2)),
        onAutoStop: () => void finishListening(),
      });
      // The user may have closed or interrupted while the microphone was opening.
      if (!alive.current || (moodRef.current as Mood) !== 'listening') {
        recorder.current.cancel();
        recorder.current = null;
      }
    } catch (error: any) {
      addLine({ from: 'error', text: error.message || 'Could not use the microphone.' });
      setOpen(true);
      changeMood('idle');
    }
  }

  async function finishListening() {
    const active = recorder.current;
    recorder.current = null;
    if (!active) {
      if (moodRef.current === 'listening') changeMood('idle');
      return;
    }
    const recording = await active.stop();
    if (!alive.current) return;
    if (!recording) {
      changeMood('idle');
      return;
    }
    await ask({ audioBase64: recording.base64 });
  }

  /** Live failed to start: say why once, then answer this time the normal way. */
  function liveFailed(error: any, fallback: () => void) {
    addLine({
      from: 'error',
      text: `${error?.message || 'Gemini Live could not start.'} Using Normal mode for this question.`,
    });
    if (error instanceof LiveUnavailable && /api key in the bot settings/i.test(error.message)) {
      setOpen(true);
      setShowSettings(true);
      return;
    }
    fallback();
  }

  function tapBot() {
    if (live.active) {
      if (moodRef.current === 'speaking') live.interrupt();
      else live.stop();
      return;
    }
    if (loadSettings().engine === 'live' && !recorder.current && moodRef.current !== 'thinking') {
      stopSpeaking();
      live.start().catch((error) => liveFailed(error, () => void listen()));
      return;
    }
    if (moodRef.current === 'listening') void finishListening();
    else if (moodRef.current !== 'thinking') void listen();
  }

  function sendTyped() {
    const text = typed.trim();
    if (!text || (!live.active && (moodRef.current === 'thinking' || moodRef.current === 'listening'))) return;
    if (!loadSettings().apiKey) {
      setShowSettings(true);
      return;
    }
    stopSpeaking();
    setTyped('');
    addLine({ from: 'user', text });
    if (loadSettings().engine === 'live')
      live.sendText(text).catch((error) => liveFailed(error, () => void ask({ text })));
    else void ask({ text });
  }

  const status = liveOn
    ? mood === 'listening'
      ? 'Live · listening… tap to end'
      : mood === 'speaking'
        ? 'Live · speaking… tap to interrupt'
        : 'Live · thinking…'
    : mood === 'listening'
      ? 'Listening… tap to send'
      : mood === 'thinking'
        ? 'Thinking…'
        : mood === 'speaking'
          ? 'Speaking… tap to interrupt'
          : 'Tap the bot and speak';

  return (
    <>
      {!open && (
        <button
          ref={bubble}
          type="button"
          className={`bot-bubble bot-${mood}`}
          style={{ left: position.x, top: position.y }}
          aria-label={`Counter Bot. ${status}`}
          onPointerDown={(e) => {
            drag.current = { x: position.x, y: position.y, startX: e.clientX, startY: e.clientY, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.startX,
              dy = e.clientY - d.startY;
            if (!d.moved && Math.hypot(dx, dy) < 8) return;
            d.moved = true;
            setPosition({
              x: clamp(d.x + dx, window.innerWidth - SIZE - EDGE),
              y: clamp(d.y + dy, window.innerHeight - SIZE - EDGE),
            });
          }}
          onPointerUp={() => {
            const d = drag.current;
            drag.current = null;
            if (d?.moved)
              setPosition((p) => {
                try {
                  localStorage.setItem(POSITION_KEY, JSON.stringify(p));
                } catch {
                  /* position is cosmetic */
                }
                return p;
              });
            else if (d) tapBot();
          }}
          onPointerCancel={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              tapBot();
            }
          }}
        >
          <Face mood={mood} />
          <span
            className="bot-open"
            role="button"
            tabIndex={0}
            aria-label="Open Counter Bot chat"
            onPointerDown={(e) => e.stopPropagation()}
            onPointerUp={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.stopPropagation();
                setOpen(true);
              }
            }}
          >
            ⋯
          </span>
        </button>
      )}

      {open && (
        <section className="bot-panel" aria-label="Counter Bot">
          <header className="bot-header">
            {showSettings ? (
              <button
                type="button"
                className="bot-icon"
                aria-label="Back to chat"
                onClick={() => setShowSettings(false)}
              >
                <ChevronLeft size={18} />
              </button>
            ) : (
              <Face mood={mood} />
            )}
            <div className="bot-title">
              <strong>{showSettings ? 'Bot settings' : 'Counter Bot'}</strong>
              {!showSettings && (
                <small>
                  {status}
                  {liveOn && tokens.session > 0 && (
                    <span title="Tokens Gemini reported: this session, and the latest turn (the free limit is 65K per minute)">
                      {' '}
                      · {(tokens.session / 1000).toFixed(1)}K tokens (last {(tokens.turn / 1000).toFixed(1)}K)
                    </span>
                  )}
                </small>
              )}
            </div>
            {!showSettings && (
              <>
                <button
                  type="button"
                  className="bot-icon"
                  aria-label="Start a new conversation"
                  title="New conversation"
                  onClick={() => {
                    stopSpeaking();
                    brain.reset();
                    live.reset();
                    setLines([]);
                  }}
                >
                  <RotateCcw size={16} />
                </button>
                <button
                  type="button"
                  className="bot-icon"
                  aria-label="Bot settings"
                  title="Settings"
                  onClick={() => setShowSettings(true)}
                >
                  <SettingsIcon size={16} />
                </button>
              </>
            )}
            <button
              type="button"
              className="bot-icon"
              aria-label="Close chat"
              onClick={() => {
                setOpen(false);
                setShowSettings(false);
              }}
            >
              <X size={18} />
            </button>
          </header>
          {showSettings ? (
            <BotSettingsView onDone={() => setShowSettings(false)} />
          ) : (
            <>
              <div className="bot-log" ref={log} aria-live="polite">
                {!lines.length && (
                  <p className="bot-empty">
                    Speak in Hindi, Gujarati or English.
                    <br />
                    Try: “Aaj ka collection kitna hai?”, “Ramesh bhai nu ketlu baki chhe?” or “Which items are low in
                    stock?”
                  </p>
                )}
                {lines.map((line) => (
                  <p
                    key={line.id}
                    className={`bot-line bot-line-${line.from}${line.status ? ' bot-status-' + line.status : ''}`}
                  >
                    {line.from === 'action' && (
                      <b>
                        {line.status === 'done'
                          ? 'Saved'
                          : line.status === 'waiting'
                            ? 'Waiting for your yes'
                            : 'Not done'}{' '}
                        ·{' '}
                      </b>
                    )}
                    {line.text}
                  </p>
                ))}
                {mood === 'thinking' && (
                  <p className="bot-line bot-line-bot bot-dots">
                    <i />
                    <i />
                    <i />
                  </p>
                )}
              </div>
              <footer className="bot-footer">
                <input
                  value={typed}
                  placeholder="Or type here"
                  aria-label="Type a message to the bot"
                  onChange={(e) => setTyped(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') sendTyped();
                  }}
                />
                {typed.trim() ? (
                  <button
                    type="button"
                    className="bot-mic"
                    aria-label="Send message"
                    disabled={mood === 'thinking' && !liveOn}
                    onClick={sendTyped}
                  >
                    <Send size={20} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`bot-mic bot-${mood}`}
                    aria-label={
                      liveOn
                        ? mood === 'speaking'
                          ? 'Interrupt the bot'
                          : 'End the live conversation'
                        : mood === 'listening'
                          ? 'Stop and send'
                          : 'Speak to the bot'
                    }
                    disabled={mood === 'thinking' && !liveOn}
                    onClick={tapBot}
                  >
                    {mood === 'listening' || liveOn ? <Square size={18} /> : <Mic size={22} />}
                  </button>
                )}
              </footer>
            </>
          )}
        </section>
      )}
      {botPrint && (
        <Preview
          key={botPrint.id}
          kind={botPrint.kind}
          id={botPrint.id}
          number={botPrint.number}
          autoAction="print"
          onClose={() => setBotPrint(null)}
        />
      )}
    </>
  );
}
