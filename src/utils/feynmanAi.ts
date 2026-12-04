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

export type FeynmanPromptTask = 'teach' | 'gaps' | 'convert' | 'quiz';

export interface FeynmanPromptPresetMeta {
  id: FeynmanPromptTask;
  label: string;
  shortLabel: string;
  description: string;
}

export const FEYNMAN_PROMPT_PRESETS: FeynmanPromptPresetMeta[] = [
  {
    id: 'teach',
    label: 'Teach (Simplify & Analogize)',
    shortLabel: 'Teach',
    description: 'Critique clarity for a 12-year-old + 1 concrete everyday analogy.',
  },
  {
    id: 'gaps',
    label: 'Gaps (Blind-Spot Audit)',
    shortLabel: 'Gaps',
    description: 'Find circular reasoning, skipped causal steps, and missing edge cases.',
  },
  {
    id: 'convert',
    label: 'Convert (Flashcard Generator)',
    shortLabel: 'Convert',
    description: 'Turn gaps & weak spots into paste-ready Q&A and Cloze flashcards.',
  },
  {
    id: 'quiz',
    label: 'Quiz (Socratic Stress-Test)',
    shortLabel: 'Quiz',
    description: 'Ask 3 progressively harder why/how questions one at a time.',
  },
];

/**
 * Truncates long reference note text cleanly on a word/line boundary (never cutting a word mid-token).
 */
export function truncateAtWordBoundary(text: string, maxChars = 1600): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxChars) return cleaned;

  const slice = cleaned.slice(0, maxChars);
  const lastNewline = slice.lastIndexOf('\n');
  const lastSpace = slice.lastIndexOf(' ');
  const cutIndex =
    lastNewline > maxChars * 0.72
      ? lastNewline
      : lastSpace > maxChars * 0.6
      ? lastSpace
      : maxChars;

  return `${slice.slice(0, cutIndex).trimEnd()}…`;
}

export function buildFeynmanPrompt(
  ctx: FeynmanPromptContext,
  task: FeynmanPromptTask = 'teach'
): string {
  const topic = ctx.conceptName.trim() || '(Concept not named yet)';
  const explanationText = ctx.explanation.trim();
  const noteSnippet = ctx.linkedNoteContent?.trim()
    ? truncateAtWordBoundary(ctx.linkedNoteContent, 1600)
    : '';
  const allGaps = [...ctx.confusionPoints, ...ctx.gapNotes]
    .map((g) => g.trim())
    .filter(Boolean);
  const summaryText = ctx.simplifiedSummary.trim();

  const contextBlock: string[] = [`Concept: ${topic}`];

  if (ctx.linkedNoteTitle || noteSnippet) {
    contextBlock.push(
      ``,
      `Reference Note${ctx.linkedNoteTitle ? ` (${ctx.linkedNoteTitle})` : ''}:`,
      noteSnippet || '(Linked note has no text yet.)'
    );
  }

  if (task === 'teach') {
    const lines = [
      `Act as a clarity coach using the Feynman Technique.`,
      ``,
      ...contextBlock,
      ``,
      `My Explanation:`,
      explanationText || '(I have not drafted my explanation yet — start by helping me frame the core idea in plain words.)',
      ...(summaryText ? [``, `My Current Summary:`, summaryText] : []),
      ``,
      `Instructions:`,
      `1. Grade how easily a curious 12-year-old could follow my explanation (highlight any jargon or vague wording).`,
      `2. Rewrite only the unclear parts in crisp, everyday language without losing accuracy.`,
      `3. Give me 1 concrete, memorable everyday analogy that captures the core mechanism.`,
    ];
    return lines.join('\n');
  }

  if (task === 'gaps') {
    const lines = [
      `Act as a strict Feynman Blind-Spot Auditor. Be direct and analytical—skip praise.`,
      ``,
      ...contextBlock,
      ``,
      `My Explanation to Audit:`,
      explanationText || '(No explanation written yet — list the top 4 misconceptions learners typically make on this concept.)',
      ...(allGaps.length > 0
        ? [``, `Gaps I Already Suspect:`, ...allGaps.map((g) => `- ${g}`)]
        : []),
      ``,
      `Instructions:`,
      `1. Flag any circular reasoning (defining a term using itself) or unstated assumptions.`,
      `2. Pinpoint skipped causal steps ("A causes C" without explaining B).`,
      `3. List critical edge cases, exceptions, or boundary conditions missing from my explanation.`,
      `4. Output a short bullet list of exact knowledge gaps I should paste back into my study log.`,
    ];
    return lines.join('\n');
  }

  if (task === 'convert') {
    const lines = [
      `Convert my Feynman gaps and weak spots into high-yield active-recall flashcards for StudyFey.`,
      ``,
      ...contextBlock,
      ...(explanationText ? [``, `My Explanation:`, explanationText] : []),
      ...(allGaps.length > 0
        ? [``, `Priority Gaps & Weak Spots to Target:`, ...allGaps.map((g) => `- ${g}`)]
        : [``, `Priority Gaps: Derive flashcards from the weakest/most testable parts of the concept and reference note above.`]),
      ...(summaryText ? [``, `Simplified Summary:`, summaryText] : []),
      ``,
      `Instructions:`,
      `1. Create 6–8 concise flashcards targeting my gaps (mix Q&A cards and Cloze deletion cards using {{c1::key term}} syntax).`,
      `2. Keep each card atomic (one idea per card, no walls of text).`,
      `3. Format EVERY card cleanly using this exact paste-ready format so I can import it directly into StudyFey:`,
      `Q: <question or sentence with {{c1::missing term}}>`,
      `A: <concise answer or explanation>`,
      ``,
      `Return ONLY the Q:/A: cards with no extra intro or outro text.`,
    ];
    return lines.join('\n');
  }

  // task === 'quiz' (Socratic Stress-Test)
  const lines = [
    `Act as a Socratic tutor stress-testing my mental model of "${topic}".`,
    ``,
    ...contextBlock,
    ...(explanationText ? [``, `My Current Explanation:`, explanationText] : []),
    ...(allGaps.length > 0
      ? [``, `Weak Spots to Probe:`, ...allGaps.map((g) => `- ${g}`)]
      : []),
    ``,
    `Rules (IMPORTANT):`,
    `1. Ask me 3 progressively harder "why" or "how" questions (Level 1: intuition, Level 2: mechanism, Level 3: edge case / transfer).`,
    `2. Ask ONLY Question 1 right now and STOP. Wait for my reply before judging my answer or revealing Question 2.`,
    `3. After I reply to each question, briefly critique my reasoning, give a hint if I missed something, and then ask the next question.`,
  ];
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
