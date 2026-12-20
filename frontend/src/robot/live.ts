// Gemini Live brain: one real-time voice session over a WebSocket. Gemini hears
// the microphone stream, speaks with its own voice, and calls the same shop
// tools (through the same confirmation gate) as the classic brain.
//
// A session opens when the bot is tapped and closes after a quiet spell, so a
// session stays one short exchange. That keeps the per-minute token budget of
// the free tier safe, because Live re-reads the whole session on every turn.
import { Actions, allDeclarations, systemPrompt, type BotEvent } from './actions';
import { listLiveModels } from './gemini';
import { loadSettings } from './settings';
import { startMicStream, PcmPlayer, type MicStream } from './audio';

export type LiveState = 'connecting' | 'listening' | 'thinking' | 'speaking' | 'closed';

const ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const IDLE_CLOSE_MS = 40000;
const SETUP_TIMEOUT_MS = 12000;

/** Raised when Live cannot start at all, so the caller can fall back to the classic bot. */
export class LiveUnavailable extends Error {}

let discoveredModel = '';
/** Current docs put responseModalities at the top of setup; older Live models want it in generationConfig. */
let setupStyle: 'top' | 'config' = 'top';

/** Google rejected the shape of the setup message (not the key or the model). */
class SetupShapeError extends LiveUnavailable {}

function explainClose(code: number, reason: string): string {
  if (/quota|exhaust|rate limit|too many/i.test(reason))
    return 'The free Gemini Live limit is used up for the moment. Wait a minute and try again.';
  if (/api key|API_KEY|permission|unauthori/i.test(reason))
    return 'The Gemini API key was refused for Live. Check it in the bot settings.';
  if (/not found|not supported|unsupported model|is not available/i.test(reason)) {
    discoveredModel = '';
    return 'That Gemini Live model is not available for this key. Pick another in the bot settings.';
  }
  if (code === 1006) return 'The connection to Gemini Live dropped. Check the internet and tap the bot again.';
  return reason ? `Gemini Live stopped: ${reason}` : 'Gemini Live disconnected.';
}

export class LiveBrain {
  private ws: WebSocket | null = null;
  private mic: MicStream | null = null;
  private player: PcmPlayer | null = null;
  private actions: Actions;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private toolChain: Promise<void> = Promise.resolve();
  private toolsRunning = 0;
  private heard = '';
  private said = '';
  /** The model finished its last reply, so the next thing the user says is a new turn. */
  private modelTurnOver = true;
  private awaitingReply = false;
  /** The user tapped to interrupt: ignore the rest of this reply's audio. */
  private dropAudio = false;
  private endAfterReply = false;
  private lastSent = 0;
  private lastActivity = 0;
  private closedByUs = false;
  private state: LiveState = 'closed';
  /** Tokens Gemini reported for this session (sum over turns). */
  tokens = 0;
  /** Tokens of the most recent turn: shows how big the session context has grown. */
  lastTurnTokens = 0;
  model = '';

  constructor(
    private staff: { name: string; role: string },
    private onEvent: (event: BotEvent) => void,
    private onState: (state: LiveState, error?: string) => void,
  ) {
    this.actions = new Actions(onEvent);
  }

  get active(): boolean {
    return this.state !== 'closed';
  }

  /** Call straight from a tap: the speaker may only be unlocked by a user gesture. */
  async start(): Promise<void> {
    if (this.active) return;
    const settings = loadSettings();
    if (!settings.apiKey) throw new LiveUnavailable('Add a Gemini API key in the bot settings first.');
    this.player = new PcmPlayer(); // before any await, while the tap still counts as a gesture
    this.closedByUs = false;
    this.tokens = this.lastTurnTokens = 0;
    this.heard = this.said = '';
    this.modelTurnOver = true;
    this.awaitingReply = this.dropAudio = this.endAfterReply = false;
    this.setState('connecting');
    try {
      this.model = settings.liveModel || discoveredModel || (discoveredModel = await this.pickModel(settings.apiKey));
      try {
        await this.connect(settings.apiKey, settings.liveVoice, settings.confirmAbove);
      } catch (error) {
        if (!(error instanceof SetupShapeError)) throw error;
        // Try the other documented setup layout once, and remember whichever works.
        setupStyle = setupStyle === 'top' ? 'config' : 'top';
        await this.connect(settings.apiKey, settings.liveVoice, settings.confirmAbove);
      }
      this.mic = await startMicStream({
        paused: () => !!this.player?.playing,
        onSpeech: () => this.userActivity(),
        onChunk: (data) => {
          this.lastSent = this.lastActivity = Date.now();
          this.awaitingReply = true;
          this.send({ realtimeInput: { audio: { data, mimeType: 'audio/pcm;rate=16000' } } });
        },
      });
    } catch (error: any) {
      this.shutdown();
      this.setState('closed');
      throw error instanceof LiveUnavailable ? error : new LiveUnavailable(error?.message || String(error));
    }
    this.lastActivity = Date.now();
    this.ticker = setInterval(() => this.tick(), 200);
    this.setState('listening');
  }

  /** Typed message into the live session (opens one if needed). */
  async sendText(text: string) {
    if (!this.active) await this.start();
    this.userActivity();
    this.awaitingReply = true;
    this.lastActivity = Date.now();
    this.send({ realtimeInput: { text } });
  }

  /** Stop the bot's voice now; the user wants to talk. */
  interrupt() {
    this.player?.stop();
    this.dropAudio = true;
  }

  /** End the session (tap while listening, close button, idle, or goodbye). */
  stop() {
    if (!this.active) return;
    this.closedByUs = true;
    this.flushHeard();
    this.flushSaid();
    this.shutdown();
    this.setState('closed');
  }

  reset() {
    this.stop();
    this.actions.reset();
  }

  private async pickModel(apiKey: string): Promise<string> {
    const models = await listLiveModels(apiKey);
    if (!models.length) throw new LiveUnavailable('This Gemini key has no Live models. Use the normal voice mode.');
    return models[0];
  }

  private connect(apiKey: string, voice: string, confirmAbove: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${ENDPOINT}?key=${encodeURIComponent(apiKey)}`);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let ready = false;
      const timer = setTimeout(() => {
        if (!ready) {
          reject(new LiveUnavailable('Gemini Live did not answer. Check the internet and try again.'));
          ws.close();
        }
      }, SETUP_TIMEOUT_MS);
      ws.onopen = () =>
        this.send({
          setup: {
            model: `models/${this.model}`,
            ...(setupStyle === 'top' ? { responseModalities: ['AUDIO'] } : {}),
            generationConfig: {
              ...(setupStyle === 'config' ? { responseModalities: ['AUDIO'] } : {}),
              ...(voice ? { speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } : {}),
            },
            systemInstruction: { parts: [{ text: systemPrompt(this.staff, confirmAbove, 'live') }] },
            tools: [{ functionDeclarations: allDeclarations('live') }],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            // Lets a long session keep going by dropping its oldest turns instead of failing.
            contextWindowCompression: { slidingWindow: {} },
          },
        });
      ws.onmessage = (event) => {
        let message: any;
        try {
          message = JSON.parse(
            typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data as ArrayBuffer),
          );
        } catch {
          return;
        }
        if (message.setupComplete && !ready) {
          ready = true;
          clearTimeout(timer);
          resolve();
          return;
        }
        this.handle(message, confirmAbove);
      };
      ws.onclose = (event) => {
        clearTimeout(timer);
        const why = explainClose(event.code, event.reason || '');
        if (!ready) {
          const shape = /unknown name|cannot find field|invalid json payload|unrecognized field/i.test(
            event.reason || '',
          );
          reject(shape ? new SetupShapeError(why) : new LiveUnavailable(why));
          return;
        }
        if (this.ws !== ws) return;
        const unexpected = !this.closedByUs;
        this.flushHeard();
        this.flushSaid();
        this.shutdown();
        this.setState('closed', unexpected && event.code !== 1000 ? why : undefined);
      };
      ws.onerror = () => {
        /* onclose follows with the reason */
      };
    });
  }

  private handle(message: any, confirmAbove: number) {
    const used = Number(message.usageMetadata?.totalTokenCount) || 0;
    if (used) {
      this.tokens += used;
      this.lastTurnTokens = used;
    }
    if (message.goAway) this.endAfterReply = true; // server is about to end the session
    if (message.toolCall?.functionCalls?.length) {
      this.flushHeard();
      const calls = message.toolCall.functionCalls;
      this.toolChain = this.toolChain.then(() => this.runTools(calls, confirmAbove));
    }
    const content = message.serverContent;
    if (!content) return;
    if (content.inputTranscription?.text) {
      this.heard += content.inputTranscription.text;
      this.userActivity();
    }
    if (content.outputTranscription?.text) {
      this.flushHeard();
      this.said += content.outputTranscription.text;
    }
    if (content.interrupted) {
      // Gemini heard the user start talking over it.
      this.player?.stop();
      this.flushSaid();
    }
    for (const part of content.modelTurn?.parts || []) {
      const audio = part.inlineData;
      if (!audio?.data || this.dropAudio) continue;
      const rate = Number(/rate=(\d+)/.exec(String(audio.mimeType || ''))?.[1]) || 24000;
      this.player?.play(audio.data, rate);
      this.awaitingReply = false;
      this.lastActivity = Date.now();
    }
    if (content.turnComplete) {
      this.flushHeard();
      this.flushSaid();
      this.modelTurnOver = true;
      this.awaitingReply = false;
      this.dropAudio = false;
      this.lastActivity = Date.now();
    }
  }

  private async runTools(calls: any[], confirmAbove: number) {
    this.toolsRunning++;
    this.lastActivity = Date.now();
    const functionResponses = [];
    try {
      for (const call of calls) {
        let response: Record<string, any>;
        if (call.name === 'end_conversation') {
          this.endAfterReply = true;
          response = { status: 'ending' };
        } else response = await this.actions.run(String(call.name), call.args || {}, confirmAbove);
        functionResponses.push({ id: call.id, name: call.name, response });
      }
    } finally {
      this.toolsRunning--;
      this.lastActivity = Date.now();
    }
    this.send({ toolResponse: { functionResponses } });
  }

  /** The user spoke or typed. If the model had finished its reply, this is a new user turn. */
  private userActivity() {
    this.lastActivity = Date.now();
    if (this.modelTurnOver) {
      this.modelTurnOver = false;
      this.actions.nextTurn();
    }
  }

  private flushHeard() {
    const text = this.heard.replace(/\s+/g, ' ').trim();
    this.heard = '';
    if (text) this.onEvent({ type: 'heard', text });
  }

  private flushSaid() {
    const text = this.said.replace(/\s+/g, ' ').trim();
    this.said = '';
    if (text) this.onEvent({ type: 'reply', text });
  }

  private tick() {
    const now = Date.now(),
      speaking = !!this.player?.playing;
    if (this.endAfterReply && !speaking && !this.toolsRunning && this.modelTurnOver) {
      this.stop();
      return;
    }
    if (!speaking && !this.toolsRunning && now - this.lastActivity > IDLE_CLOSE_MS) {
      this.stop();
      return;
    }
    const userTalking = now - this.lastSent < 400;
    // Noise that Gemini chose not to answer must not leave the bot "thinking".
    if (this.awaitingReply && !this.toolsRunning && now - this.lastSent > 8000) this.awaitingReply = false;
    this.setState(
      speaking ? 'speaking' : this.toolsRunning || (this.awaitingReply && !userTalking) ? 'thinking' : 'listening',
    );
  }

  private send(message: unknown) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  private setState(state: LiveState, error?: string) {
    if (state === this.state && !error) return;
    this.state = state;
    this.onState(state, error);
  }

  private shutdown() {
    if (this.ticker) clearInterval(this.ticker);
    this.ticker = null;
    this.mic?.stop();
    this.mic = null;
    this.player?.close();
    this.player = null;
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState <= WebSocket.OPEN) ws.close(1000);
    // A waiting money action never survives its session: the next session has no memory of it.
    this.actions.reset();
  }
}
