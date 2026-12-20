// The Counter Bot's brain: one conversation with Gemini that hears the user,
// decides which shop tools to use, and answers in the user's language.
import { generate, type Content, type Part } from './gemini';
import { Actions, allDeclarations, systemPrompt, type BotEvent } from './actions';
import { loadSettings } from './settings';

export type { BotEvent } from './actions';

const VOICE_NOTE =
  '(This is a voice message. Your final answer must begin with the line "HEARD: <exactly what was said, in the language and script it was spoken>", then a new line, then your reply in that same spoken language.)';
const MAX_TOOL_ROUNDS = 8;
const MAX_HISTORY = 24;

export class Brain {
  private history: Content[] = [];
  private busy = false;
  private actions: Actions;

  constructor(
    private staff: { name: string; role: string },
    private onEvent: (event: BotEvent) => void,
  ) {
    this.actions = new Actions(onEvent);
  }

  reset() {
    this.history = [];
    this.actions.reset();
  }

  /** Send one user turn (voice or typed) and return the bot's spoken reply. */
  async send(input: { audioBase64?: string; text?: string }): Promise<string> {
    if (this.busy) throw new Error('Still working on the last request.');
    const settings = loadSettings();
    if (!settings.apiKey) throw new Error('Add a Gemini API key in the bot settings first.');
    this.busy = true;
    this.actions.nextTurn();
    // The reminder sits next to the audio because small, fast models follow nearby instructions best.
    const userTurn: Content = {
      role: 'user',
      parts: input.audioBase64
        ? [{ inlineData: { mimeType: 'audio/wav', data: input.audioBase64 } }, { text: VOICE_NOTE }]
        : [{ text: String(input.text || '') }],
    };
    const start = this.history.length;
    this.history.push(userTurn);
    try {
      const system = systemPrompt(this.staff, settings.confirmAbove, 'classic');
      // Fast models often skip the HEARD line once tools are involved, so every tool
      // call also carries the transcript. Staff must be able to see what the bot heard.
      const declarations = allDeclarations('classic').map((declaration) =>
        !input.audioBase64
          ? declaration
          : {
              ...declaration,
              parameters: {
                type: 'OBJECT',
                ...(declaration.parameters || {}),
                properties: {
                  ...(declaration.parameters?.properties || {}),
                  heard: {
                    type: 'STRING',
                    description:
                      "Exact transcript of the user's voice message, in the language and script it was spoken",
                  },
                },
                required: [...(declaration.parameters?.required || []), 'heard'],
              },
            },
      );
      let heardInCall = '';
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const reply = await generate({
          apiKey: settings.apiKey,
          model: settings.model,
          system,
          contents: this.history,
          tools: declarations,
        });
        this.history.push(reply);
        const calls = reply.parts.filter((part) => part.functionCall);
        if (!calls.length) return this.finish(userTurn, reply, Boolean(input.audioBase64), heardInCall);
        const responses: Part[] = [];
        for (const part of calls) {
          const call = part.functionCall;
          const { heard, ...args } = call.args || {};
          if (typeof heard === 'string' && heard.trim() && !heardInCall) heardInCall = heard.trim();
          const response = await this.actions.run(String(call.name), args, settings.confirmAbove);
          responses.push({ functionResponse: { name: call.name, response, ...(call.id ? { id: call.id } : {}) } });
        }
        this.history.push({ role: 'user', parts: responses });
      }
      throw new Error('That needed too many steps. Try asking in a simpler way.');
    } catch (error) {
      // Drop the unfinished turn so a broken exchange never poisons the next request.
      this.history.length = start;
      throw error;
    } finally {
      this.busy = false;
    }
  }

  private finish(userTurn: Content, reply: Content, wasAudio: boolean, heardInCall: string): string {
    // Fast models sometimes wrap the reply in stray tags such as <gujarati>…</gujarati>.
    let text = reply.parts
      .filter((part) => typeof part.text === 'string' && !part.thought)
      .map((part) => part.text)
      .join('')
      .replace(/<\/?[a-z_-]+>/gi, '')
      .trim();
    let heard = '';
    const match = text.match(/^\s*HEARD:\s*(.*?)(?:\r?\n|$)/i);
    if (match) {
      heard = match[1].trim();
      text = text.slice(match[0].length).trim();
    }
    heard ||= heardInCall;
    if (wasAudio) {
      // Replace the stored audio with its transcript: later requests stay small.
      userTurn.parts = [{ text: heard || '(voice message)' }];
      this.onEvent({ type: 'heard', text: heard || '(voice message)' });
    }
    if (this.history.length > MAX_HISTORY) {
      // Trim from the front, but only at a plain user message so tool call pairs stay intact.
      let cut = this.history.length - MAX_HISTORY;
      while (
        cut < this.history.length &&
        !(this.history[cut].role === 'user' && this.history[cut].parts.every((part) => typeof part.text === 'string'))
      )
        cut++;
      this.history.splice(0, cut);
    }
    return text || heard;
  }
}
