import {
  getByokProviderLabel,
  loadFeynmanAiPreferences,
  runByokFeynmanChat,
  runOllamaFeynmanChat,
} from './feynmanAi';

export interface FlashcardAiAvailability {
  available: boolean;
  providerLabel: string;
  mode: 'byok' | 'ollama' | null;
}

export function getFlashcardAiAvailability(): FlashcardAiAvailability {
  const prefs = loadFeynmanAiPreferences();
  if (!prefs.aiEnabled) {
    return { available: false, providerLabel: '', mode: null };
  }

  // Prefer active BYOK key if configured
  const activeKey =
    prefs.byokProvider === 'gemini'
      ? prefs.geminiApiKey.trim()
      : prefs.byokProvider === 'claude'
      ? prefs.claudeApiKey.trim()
      : prefs.openaiApiKey.trim();

  if (prefs.preferredMode === 'ollama' && prefs.ollamaEndpoint.trim()) {
    return {
      available: true,
      providerLabel: `Ollama (${prefs.ollamaModel || 'local'})`,
      mode: 'ollama',
    };
  }

  if (activeKey) {
    return {
      available: true,
      providerLabel: `BYOK ${getByokProviderLabel(prefs.byokProvider)}`,
      mode: 'byok',
    };
  }

  // Fallback to any saved BYOK key even if another provider is selected
  if (prefs.geminiApiKey.trim()) {
    return { available: true, providerLabel: 'BYOK Gemini', mode: 'byok' };
  }
  if (prefs.claudeApiKey.trim()) {
    return { available: true, providerLabel: 'BYOK Claude', mode: 'byok' };
  }
  if (prefs.openaiApiKey.trim()) {
    return { available: true, providerLabel: 'BYOK OpenAI', mode: 'byok' };
  }

  if (prefs.ollamaEndpoint.trim() && prefs.preferredMode !== 'manual') {
    return {
      available: true,
      providerLabel: `Ollama (${prefs.ollamaModel || 'local'})`,
      mode: 'ollama',
    };
  }

  return { available: false, providerLabel: '', mode: null };
}

export async function generateFlashcardQA(params: {
  sourceText: string;
  noteTitle: string;
}): Promise<{ front: string; back: string }> {
  const prefs = loadFeynmanAiPreferences();
  const availability = getFlashcardAiAvailability();

  if (!availability.available || !availability.mode) {
    throw new Error('Configure a BYOK API key or Local Ollama model in Settings first.');
  }

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    {
      role: 'system',
      content:
        'You create concise, high-retention spaced-repetition flashcards (Markdown + KaTeX $...$ math supported). Return ONLY valid JSON with exact keys {"front":"...","back":"..."} and no extra markdown fences.',
    },
    {
      role: 'user',
      content: `Note: "${params.noteTitle}"\nSelected excerpt:\n${params.sourceText.slice(0, 1800)}\n\nCreate 1 sharp active-recall flashcard question (front) and clear concise answer (back). Return JSON: {"front":"...","back":"..."}`,
    },
  ];

  let raw = '';
  if (availability.mode === 'ollama') {
    raw = await runOllamaFeynmanChat({
      endpoint: prefs.ollamaEndpoint,
      model: prefs.ollamaModel,
      messages,
    });
  } else {
    const provider =
      (prefs.byokProvider === 'gemini' && prefs.geminiApiKey.trim()) ||
      (prefs.byokProvider === 'claude' && prefs.claudeApiKey.trim()) ||
      (prefs.byokProvider === 'openai' && prefs.openaiApiKey.trim())
        ? prefs.byokProvider
        : prefs.geminiApiKey.trim()
        ? 'gemini'
        : prefs.claudeApiKey.trim()
        ? 'claude'
        : 'openai';

    const apiKey =
      provider === 'gemini'
        ? prefs.geminiApiKey
        : provider === 'claude'
        ? prefs.claudeApiKey
        : prefs.openaiApiKey;

    const model =
      provider === 'gemini'
        ? prefs.geminiModel
        : provider === 'claude'
        ? prefs.claudeModel
        : prefs.openaiModel;

    raw = await runByokFeynmanChat({
      provider,
      apiKey,
      model,
      messages,
    });
  }

  // Parse JSON safely (strip optional ```json fences)
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const jsonStart = cleaned.indexOf('{');
  const jsonEnd = cleaned.lastIndexOf('}');
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as {
        front?: string;
        back?: string;
      };
      if (parsed.front?.trim() && parsed.back?.trim()) {
        return { front: parsed.front.trim(), back: parsed.back.trim() };
      }
    } catch {
      // fall through to line parsing
    }
  }

  // Fallback line split if model ignored strict JSON
  const frontMatch = cleaned.match(/front\s*:\s*(.+)/i);
  const backMatch = cleaned.match(/back\s*:\s*([\s\S]+)/i);
  if (frontMatch && backMatch) {
    return { front: frontMatch[1].trim(), back: backMatch[1].trim() };
  }

  return {
    front: `Explain this key point from "${params.noteTitle}":`,
    back: cleaned || params.sourceText.trim(),
  };
}

/**
 * Extracts a batch of high-yield active-recall flashcards from raw PDF/EPUB document text
 * using the user's configured BYOK API key or local Ollama model.
 */
export async function generateFlashcardsFromDocumentText(params: {
  sourceText: string;
  documentTitle: string;
  maxCards?: number;
}): Promise<Array<{ front: string; back: string }>> {
  const prefs = loadFeynmanAiPreferences();
  const availability = getFlashcardAiAvailability();

  if (!availability.available || !availability.mode) {
    throw new Error('Configure a BYOK API key or Local Ollama model in Settings first.');
  }

  const limit = Math.max(5, Math.min(30, params.maxCards ?? 15));
  const excerpt = params.sourceText.slice(0, 10000);

  const messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
    {
      role: 'system',
      content:
        'You extract concise, high-retention spaced-repetition flashcards (Markdown + KaTeX $...$ math supported) from study material. Return ONLY a valid JSON array of objects [{"front":"...","back":"..."}] with no extra text or markdown fences.',
    },
    {
      role: 'user',
      content: `Document: "${params.documentTitle}"\nCreate up to ${limit} sharp active-recall flashcards covering the key definitions, concepts, mechanisms, and formulas below.\n\nContent:\n${excerpt}\n\nReturn ONLY JSON array: [{"front":"...","back":"..."}]`,
    },
  ];

  let raw = '';
  if (availability.mode === 'ollama') {
    raw = await runOllamaFeynmanChat({
      endpoint: prefs.ollamaEndpoint,
      model: prefs.ollamaModel,
      messages,
    });
  } else {
    const provider =
      (prefs.byokProvider === 'gemini' && prefs.geminiApiKey.trim()) ||
      (prefs.byokProvider === 'claude' && prefs.claudeApiKey.trim()) ||
      (prefs.byokProvider === 'openai' && prefs.openaiApiKey.trim())
        ? prefs.byokProvider
        : prefs.geminiApiKey.trim()
        ? 'gemini'
        : prefs.claudeApiKey.trim()
        ? 'claude'
        : 'openai';

    const apiKey =
      provider === 'gemini'
        ? prefs.geminiApiKey
        : provider === 'claude'
        ? prefs.claudeApiKey
        : prefs.openaiApiKey;

    const model =
      provider === 'gemini'
        ? prefs.geminiModel
        : provider === 'claude'
        ? prefs.claudeModel
        : prefs.openaiModel;

    raw = await runByokFeynmanChat({
      provider,
      apiKey,
      model,
      messages,
    });
  }

  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const arrStart = cleaned.indexOf('[');
  const arrEnd = cleaned.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) {
    const parsed = JSON.parse(cleaned.slice(arrStart, arrEnd + 1)) as Array<{
      front?: string;
      back?: string;
    }>;
    if (Array.isArray(parsed)) {
      const valid = parsed
        .filter((item) => item && item.front?.trim() && item.back?.trim())
        .map((item) => ({
          front: item.front!.trim(),
          back: item.back!.trim(),
        }));
      if (valid.length > 0) return valid;
    }
  }

  throw new Error('AI response did not contain a valid flashcard list.');
}
