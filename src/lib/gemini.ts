const API = 'https://generativelanguage.googleapis.com/v1beta';

export class GeminiError extends Error {}

type Json = Record<string, unknown>;

function errorMessage(data: unknown, status: number): string {
  const body = (Array.isArray(data) ? data[0] : data) as Json | undefined;
  const err = body?.error as { message?: string; status?: string } | undefined;
  const msg = err?.message ?? `Gemini request failed (${status})`;
  if (status === 429) return `Gemini rate limit reached (free tier quota). ${msg}`;
  return msg;
}

async function post(path: string, key: string, body: unknown): Promise<{ status: number; data: unknown }> {
  const res = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

/** Pulls the model's text out of an Interactions or generateContent response. */
export function extractText(data: unknown): string {
  const d = data as Json;
  if (typeof d?.output_text === 'string') return d.output_text;
  const steps = d?.steps as { type?: string; content?: { type?: string; text?: string }[] }[] | undefined;
  if (Array.isArray(steps)) {
    const out = steps.filter((s) => s.type === 'model_output').at(-1);
    const text = out?.content?.filter((c) => c.type === 'text' && c.text).map((c) => c.text).join('\n');
    if (text) return text;
  }
  const outputs = d?.outputs as { type?: string; text?: string }[] | undefined;
  if (Array.isArray(outputs)) {
    const text = outputs.filter((o) => o.type === 'text' && o.text).map((o) => o.text).join('\n');
    if (text) return text;
  }
  const candidates = d?.candidates as { content?: { parts?: { text?: string; thought?: boolean }[] } }[] | undefined;
  const parts = candidates?.[0]?.content?.parts?.filter((p) => p.text && !p.thought);
  if (parts?.length) return parts.map((p) => p.text).join('');
  return '';
}

export async function generate(opts: { key: string; model: string; system: string; prompt: string }): Promise<string> {
  const { key, model, system, prompt } = opts;
  let { status, data } = await post('/interactions', key, {
    model,
    system_instruction: system,
    input: prompt,
    store: false,
  });
  // Fall back to the older generateContent endpoint for models the Interactions API does not serve.
  if (status === 404) {
    ({ status, data } = await post(`/models/${encodeURIComponent(model)}:generateContent`, key, {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
    }));
  }
  if (status < 200 || status >= 300) throw new GeminiError(errorMessage(data, status));
  const text = extractText(data).trim();
  if (!text) throw new GeminiError('Gemini returned an empty response.');
  return text;
}

export async function listModels(key: string): Promise<string[]> {
  const res = await fetch(`${API}/models?pageSize=1000`, { headers: { 'x-goog-api-key': key } });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new GeminiError(errorMessage(data, res.status));
  const models = ((data as Json)?.models ?? []) as { name: string; supportedGenerationMethods?: string[] }[];
  return models
    .filter((m) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m) => m.name.replace(/^models\//, ''))
    .filter((n) => n.startsWith('gemini') && !/(tts|live|image|embedding|audio|transcribe|robotics)/.test(n))
    .sort();
}
