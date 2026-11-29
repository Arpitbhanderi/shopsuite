// Minimal client for the Gemini API (Google AI Studio key, free tier).
const BASE = 'https://generativelanguage.googleapis.com/v1beta';
const TIMEOUT_MS = 40000;

export type Part = Record<string, any>;
export interface Content {
  role: 'user' | 'model';
  parts: Part[];
}
export interface ToolDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, any>;
}

export class GeminiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

function explain(status: number, detail: string): string {
  if (status === 429) return 'The free Gemini limit is used up for the moment. Wait a minute and try again.';
  if (status === 400 && /api key/i.test(detail))
    return 'The Gemini API key is not valid. Check it in the bot settings.';
  if (status === 403) return 'This Gemini API key is not allowed to use the selected model.';
  if (status === 404) return 'The selected Gemini model was not found. Pick another model in the bot settings.';
  if (status >= 500) return 'Gemini is busy right now. Try again in a moment.';
  return detail || 'Gemini request failed.';
}

async function request(path: string, apiKey: string, init: RequestInit = {}): Promise<any> {
  let response: Response;
  // A voice bot that waits forever is worse than one that says "try again".
  const abort = new AbortController(),
    timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    response = await fetch(BASE + path, {
      ...init,
      signal: abort.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, ...(init.headers || {}) },
    });
  } catch {
    throw new GeminiError(
      abort.signal.aborted
        ? 'Gemini took too long to answer. Try again, or pick a faster model in the bot settings.'
        : 'No internet connection to Gemini. Check the connection and try again.',
      0,
    );
  } finally {
    clearTimeout(timer);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new GeminiError(explain(response.status, String(data?.error?.message || '')), response.status);
  return data;
}

export async function generate(options: {
  apiKey: string;
  model: string;
  system: string;
  contents: Content[];
  tools: ToolDeclaration[];
}): Promise<Content> {
  const body = JSON.stringify({
    systemInstruction: { parts: [{ text: options.system }] },
    contents: options.contents,
    tools: [{ functionDeclarations: options.tools }],
    generationConfig: { temperature: 0.2 },
  });
  const path = `/models/${encodeURIComponent(options.model)}:generateContent`;
  let data: any;
  try {
    data = await request(path, options.apiKey, { method: 'POST', body });
  } catch (error) {
    // One retry for a transient overload; rate limits and bad keys fail straight away.
    if (!(error instanceof GeminiError) || error.status < 500) throw error;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    data = await request(path, options.apiKey, { method: 'POST', body });
  }
  const candidate = data?.candidates?.[0];
  if (!candidate?.content?.parts?.length) {
    const reason = data?.promptFeedback?.blockReason || candidate?.finishReason || 'no reply';
    throw new GeminiError(`Gemini returned no answer (${reason}). Try saying it again.`, 200);
  }
  // Keep the parts exactly as returned: newer models attach signatures to
  // function calls that must be sent back unchanged on the next request.
  return { role: 'model', parts: candidate.content.parts };
}

/** Models this key can use for chat, newest-looking flash models first. */
export async function listModels(apiKey: string): Promise<string[]> {
  const data = await request('/models?pageSize=200', apiKey);
  const names: string[] = (data.models || [])
    .filter((model: any) => (model.supportedGenerationMethods || []).includes('generateContent'))
    .map((model: any) => String(model.name).replace(/^models\//, ''))
    .filter(
      (name: string) => name.startsWith('gemini') && !/tts|image|embedding|live|audio|robotics|computer-use/.test(name),
    );
  const rank = (name: string) => (name.includes('flash') ? 0 : 2) + (name.includes('lite') ? 1 : 0);
  return names.sort((a, b) => rank(a) - rank(b) || b.localeCompare(a));
}
