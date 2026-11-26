export type FeynmanAiMode = 'ollama' | 'byok' | 'external' | 'manual';
export type FeynmanByokProvider = 'gemini' | 'claude' | 'openai';

export interface FeynmanAiPreferences {
  aiEnabled: boolean;
  preferredMode: FeynmanAiMode | null;
  ollamaEndpoint: string;
  ollamaModel: string;
  byokProvider: FeynmanByokProvider;
  geminiApiKey: string;
  geminiModel: string;
  claudeApiKey: string;
  claudeModel: string;
  openaiApiKey: string;
  openaiModel: string;
}

export interface FeynmanPromptContext {
  conceptName: string;
  explanation: string;
  gapNotes: string[];
  confusionPoints: string[];
  simplifiedSummary: string;
  linkedNoteTitle?: string;
  linkedNoteContent?: string;
}

const LS_KEY = 'studyfey_feynman_ai_prefs';
export const FEYNMAN_PREFS_EVENT = 'studyfey:feynman-ai-prefs-changed';

export const DEFAULT_FEYNMAN_AI_PREFS: FeynmanAiPreferences = {
  aiEnabled: true,
  preferredMode: null,
  ollamaEndpoint: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:7b',
  byokProvider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  claudeApiKey: '',
  claudeModel: 'claude-3-5-sonnet-latest',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',
};

export function getByokProviderLabel(provider: FeynmanByokProvider): string {
  switch (provider) {
    case 'gemini':
      return 'Gemini';
    case 'claude':
      return 'Claude';
    case 'openai':
      return 'OpenAI';
  }
}

export const OLLAMA_PRESET_MODELS = [
  'qwen2.5:7b',
  'llama3.2',
  'llama3.1:8b',
  'mistral',
  'gemma2:9b',
];

export function loadFeynmanAiPreferences(): FeynmanAiPreferences {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_FEYNMAN_AI_PREFS };
  }
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...DEFAULT_FEYNMAN_AI_PREFS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_FEYNMAN_AI_PREFS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_FEYNMAN_AI_PREFS };
  }
}

export function saveFeynmanAiPreferences(
  patch: Partial<FeynmanAiPreferences>
): FeynmanAiPreferences {
  const current = loadFeynmanAiPreferences();
  const next: FeynmanAiPreferences = {
    ...current,
    ...patch,
  };
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_KEY, JSON.stringify(next));
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FEYNMAN_PREFS_EVENT, { detail: next }));
  }
  return next;
}

export function buildFeynmanPrompt(
  ctx: FeynmanPromptContext,
  task: 'full_check' | 'socratic_questions' | 'gap_check' = 'full_check'
): string {
  const topic = ctx.conceptName.trim() || 'Untitled Concept';
  const explanationText =
    ctx.explanation.trim() || '(User has not written an explanation yet.)';
  const noteSnippet = ctx.linkedNoteContent?.trim()
    ? ctx.linkedNoteContent.trim().slice(0, 1500)
    : '';

  const lines: string[] = [
    `You are a Feynman Technique study coach. Evaluate my understanding and help me eliminate blind spots without giving a wall of jargon.`,
    ``,
    `### Concept`,
    topic,
  ];

  if (ctx.linkedNoteTitle || noteSnippet) {
    lines.push(``);
    lines.push(
      `### Reference Note Context${ctx.linkedNoteTitle ? ` (${ctx.linkedNoteTitle})` : ''}`
    );
    lines.push(noteSnippet || '(Linked note has no typed text yet.)');
  }

  lines.push(``);
  lines.push(`### My Plain-Language Explanation`);
  lines.push(explanationText);

  if (ctx.confusionPoints.length > 0 || ctx.gapNotes.length > 0) {
    lines.push(``);
    lines.push(`### Gaps / Confusion Points I Already Noticed`);
    for (const pt of [...ctx.confusionPoints, ...ctx.gapNotes]) {
      lines.push(`- ${pt}`);
    }
  }

  if (ctx.simplifiedSummary.trim()) {
    lines.push(``);
    lines.push(`### My Simplified Summary`);
    lines.push(ctx.simplifiedSummary.trim());
  }

  lines.push(``);
  if (task === 'socratic_questions') {
    lines.push(
      `### Task`,
      `Ask me 3 targeted, progressively deeper Socratic questions that expose hidden assumptions or edge cases in my explanation above. Wait for my answers or guide me briefly on what a strong answer must cover.`
    );
  } else if (task === 'gap_check') {
    lines.push(
      `### Task`,
      `Perform a strict Feynman Gap Check on my explanation above:`,
      `1. List any circular reasoning, undefined jargon, or hand-wavy steps as concise bullet points.`,
      `2. Point out what critical mechanism or boundary condition is missing.`,
      `3. Suggest 1 concrete, everyday physical analogy to make it click.`
    );
  } else {
    lines.push(
      `### Task`,
      `Please help me master this concept using the Feynman Technique:`,
      `1. **Gap Check**: Identify where my explanation relies on jargon, hand-waving, or skips causal steps.`,
      `2. **Feynman Questions**: Ask 3 sharp "why / how" questions to stress-test my mental model.`,
      `3. **Plain Analogy**: Suggest a crisp, intuitive analogy suitable for explaining this to a beginner.`
    );
  }

  return lines.join('\n');
}

function normalizeOllamaEndpoint(endpoint: string): string {
  const trimmed = (endpoint || DEFAULT_FEYNMAN_AI_PREFS.ollamaEndpoint).trim();
  return trimmed.replace(/\/+$/, '');
}

export async function fetchOllamaModels(endpoint: string): Promise<string[]> {
  const base = normalizeOllamaEndpoint(endpoint);
  const res = await fetch(`${base}/api/tags`, { method: 'GET' });
  if (!res.ok) {
    throw new Error(`Ollama returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as { models?: Array<{ name?: string }> };
  const names = (data.models || [])
    .map((m) => m.name)
    .filter((n): n is string => Boolean(n));
  return names;
}

export async function runOllamaFeynmanChat(params: {
  endpoint: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}): Promise<string> {
  const base = normalizeOllamaEndpoint(params.endpoint);
  const model = params.model.trim() || DEFAULT_FEYNMAN_AI_PREFS.ollamaModel;

  const res = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      messages: params.messages,
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => '');
    throw new Error(
      `Ollama error (${res.status})${errBody ? `: ${errBody.slice(0, 160)}` : ''}`
    );
  }

  const data = (await res.json()) as {
    message?: { content?: string };
    response?: string;
  };
  const reply = data.message?.content || data.response || '';
  if (!reply.trim()) {
    throw new Error('Ollama returned an empty response.');
  }
  return reply.trim();
}

export async function runByokFeynmanChat(params: {
  provider: FeynmanByokProvider;
  apiKey: string;
  model: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
}): Promise<string> {
  const key = params.apiKey.trim();
  if (!key) {
    throw new Error(
      `Please enter and save your ${getByokProviderLabel(params.provider)} API key first.`
    );
  }

  if (params.provider === 'gemini') {
    const model = params.model.trim() || DEFAULT_FEYNMAN_AI_PREFS.geminiModel;
    const systemMsg = params.messages.find((m) => m.role === 'system')?.content;
    const contents = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(key)}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(systemMsg
          ? { systemInstruction: { parts: [{ text: systemMsg }] } }
          : {}),
        contents,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      const msg =
        errData?.error?.message || `Gemini API returned HTTP ${res.status}`;
      throw new Error(msg);
    }

    const data = await res.json();
    const text =
      data?.candidates?.[0]?.content?.parts
        ?.map((p: { text?: string }) => p.text || '')
        .join('') || '';
    if (!text.trim()) {
      throw new Error('Gemini returned an empty response.');
    }
    return text.trim();
  }

  if (params.provider === 'claude') {
    const model = params.model.trim() || DEFAULT_FEYNMAN_AI_PREFS.claudeModel;
    const systemMsg = params.messages.find((m) => m.role === 'system')?.content;
    const claudeMessages = params.messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? ('assistant' as const) : ('user' as const),
        content: m.content,
      }));

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        ...(systemMsg ? { system: systemMsg } : {}),
        messages: claudeMessages,
      }),
    });

    if (!res.ok) {
      const errData = await res.json().catch(() => null);
      const msg =
        errData?.error?.message || `Claude API returned HTTP ${res.status}`;
      throw new Error(msg);
    }

    const data = await res.json();
    const text =
      data?.content
        ?.map((block: { type?: string; text?: string }) =>
          block.type === 'text' ? block.text || '' : ''
        )
        .join('') || '';
    if (!text.trim()) {
      throw new Error('Claude returned an empty response.');
    }
    return text.trim();
  }

  // OpenAI Chat Completions
  const model = params.model.trim() || DEFAULT_FEYNMAN_AI_PREFS.openaiModel;
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      messages: params.messages,
      temperature: 0.5,
    }),
  });

  if (!res.ok) {
    const errData = await res.json().catch(() => null);
    const msg =
      errData?.error?.message || `OpenAI API returned HTTP ${res.status}`;
    throw new Error(msg);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text.trim()) {
    throw new Error('OpenAI returned an empty response.');
  }
  return text.trim();
}
