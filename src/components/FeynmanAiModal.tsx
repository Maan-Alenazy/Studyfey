import React, { useState, useEffect, useMemo } from 'react';
import {
  X,
  Cpu,
  KeyRound,
  ExternalLink,
  Sparkles,
  Copy,
  Check,
  Send,
  RefreshCw,
  ArrowLeft,
  Eye,
  EyeOff,
  Trash2,
  AlertCircle,
  CheckCircle2,
  HelpCircle,
  SearchCheck,
  BookOpenCheck,
  Plus,
} from 'lucide-react';
import {
  buildFeynmanPrompt,
  fetchOllamaModels,
  FEYNMAN_PROMPT_PRESETS,
  getByokProviderLabel,
  loadFeynmanAiPreferences,
  OLLAMA_PRESET_MODELS,
  runByokFeynmanChat,
  runOllamaFeynmanChat,
  saveFeynmanAiPreferences,
  type FeynmanAiMode,
  type FeynmanAiPreferences,
  type FeynmanByokProvider,
  type FeynmanPromptContext,
  type FeynmanPromptTask,
} from '../utils/feynmanAi';

interface FeynmanAiModalProps {
  isOpen: boolean;
  onClose: () => void;
  context: FeynmanPromptContext;
  initialView?: 'choose' | 'ollama' | 'byok' | 'external';
  prefs: FeynmanAiPreferences;
  onPrefsChange: (next: FeynmanAiPreferences) => void;
  onAddGapFromAi?: (gapText: string) => void;
}

interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const FeynmanAiModal: React.FC<FeynmanAiModalProps> = ({
  isOpen,
  onClose,
  context,
  initialView = 'choose',
  prefs,
  onPrefsChange,
  onAddGapFromAi,
}) => {
  const [view, setView] = useState<'choose' | 'ollama' | 'byok' | 'external'>(initialView);
  const [rememberChoice, setRememberChoice] = useState(true);

  // Local AI (Ollama) local fields
  const [ollamaEndpoint, setOllamaEndpoint] = useState(prefs.ollamaEndpoint);
  const [ollamaModel, setOllamaModel] = useState(prefs.ollamaModel);
  const [detectedModels, setDetectedModels] = useState<string[]>([]);
  const [ollamaStatus, setOllamaStatus] = useState<{
    state: 'idle' | 'checking' | 'ok' | 'error';
    message?: string;
  }>({ state: 'idle' });

  // BYOK local fields
  const [byokProvider, setByokProvider] = useState<FeynmanByokProvider>(prefs.byokProvider);
  const [geminiKeyInput, setGeminiKeyInput] = useState(prefs.geminiApiKey);
  const [geminiModelInput, setGeminiModelInput] = useState(prefs.geminiModel);
  const [claudeKeyInput, setClaudeKeyInput] = useState(prefs.claudeApiKey);
  const [claudeModelInput, setClaudeModelInput] = useState(prefs.claudeModel);
  const [openaiKeyInput, setOpenaiKeyInput] = useState(prefs.openaiApiKey);
  const [openaiModelInput, setOpenaiModelInput] = useState(prefs.openaiModel);
  const [showKey, setShowKey] = useState(false);
  const [keySavedNotice, setKeySavedNotice] = useState(false);

  // External AI prompt preset & copy feedback
  const [promptTask, setPromptTask] = useState<FeynmanPromptTask>('teach');
  const [copiedNotice, setCopiedNotice] = useState(false);
  const [launchedApp, setLaunchedApp] = useState<string | null>(null);

  // In-app AI chat (Ollama / BYOK)
  const [chatHistory, setChatHistory] = useState<ChatTurn[]>([]);
  const [followUpInput, setFollowUpInput] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [addedGapId, setAddedGapId] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      const latest = loadFeynmanAiPreferences();
      setOllamaEndpoint(latest.ollamaEndpoint);
      setOllamaModel(latest.ollamaModel);
      setByokProvider(latest.byokProvider);
      setGeminiKeyInput(latest.geminiApiKey);
      setGeminiModelInput(latest.geminiModel);
      setClaudeKeyInput(latest.claudeApiKey);
      setClaudeModelInput(latest.claudeModel);
      setOpenaiKeyInput(latest.openaiApiKey);
      setOpenaiModelInput(latest.openaiModel);
      setView(initialView);
      setAiError(null);
    }
  }, [isOpen, initialView]);

  const formattedPrompt = useMemo(
    () => buildFeynmanPrompt(context, promptTask),
    [context, promptTask]
  );

  // Auto-copy formatted prompt when entering Jump to External AI Apps view
  useEffect(() => {
    if (isOpen && view === 'external') {
      copyTextToClipboard(formattedPrompt).then((ok) => {
        if (ok) {
          setCopiedNotice(true);
          window.setTimeout(() => setCopiedNotice(false), 2600);
        }
      });
    }
  }, [isOpen, view, formattedPrompt]);

  if (!isOpen) return null;

  const commitModePreference = (mode: FeynmanAiMode) => {
    if (rememberChoice) {
      const next = saveFeynmanAiPreferences({ preferredMode: mode });
      onPrefsChange(next);
    }
  };

  const handleSelectOption = async (mode: FeynmanAiMode) => {
    commitModePreference(mode);
    if (mode === 'manual') {
      onClose();
      return;
    }
    setAiError(null);
    setView(mode);
    if (mode === 'external') {
      const ok = await copyTextToClipboard(formattedPrompt);
      if (ok) {
        setCopiedNotice(true);
        window.setTimeout(() => setCopiedNotice(false), 2600);
      }
    }
  };

  const handleSaveOllamaConfig = (patch?: Partial<FeynmanAiPreferences>) => {
    const next = saveFeynmanAiPreferences({
      preferredMode: rememberChoice ? 'ollama' : prefs.preferredMode,
      ollamaEndpoint: ollamaEndpoint.trim() || 'http://localhost:11434',
      ollamaModel: ollamaModel.trim() || 'qwen2.5:7b',
      ...patch,
    });
    onPrefsChange(next);
  };

  const handleTestOllama = async () => {
    setOllamaStatus({ state: 'checking' });
    handleSaveOllamaConfig();
    try {
      const models = await fetchOllamaModels(ollamaEndpoint);
      setDetectedModels(models);
      if (models.length > 0 && !models.includes(ollamaModel)) {
        setOllamaModel(models[0]);
        handleSaveOllamaConfig({ ollamaModel: models[0] });
      }
      setOllamaStatus({
        state: 'ok',
        message:
          models.length > 0
            ? `Connected! Found ${models.length} local model${models.length === 1 ? '' : 's'}.`
            : 'Connected to Ollama endpoint (no pulled models listed yet).',
      });
    } catch (err) {
      setOllamaStatus({
        state: 'error',
        message:
          `${(err as Error).message}. Ensure Ollama is running locally (and set OLLAMA_ORIGINS=* if accessed from browser/WebView).`,
      });
    }
  };

  const handleSaveByokConfig = () => {
    const next = saveFeynmanAiPreferences({
      preferredMode: rememberChoice ? 'byok' : prefs.preferredMode,
      byokProvider,
      geminiApiKey: geminiKeyInput.trim(),
      geminiModel: geminiModelInput.trim() || 'gemini-2.5-flash',
      claudeApiKey: claudeKeyInput.trim(),
      claudeModel: claudeModelInput.trim() || 'claude-3-5-sonnet-latest',
      openaiApiKey: openaiKeyInput.trim(),
      openaiModel: openaiModelInput.trim() || 'gpt-4o-mini',
    });
    onPrefsChange(next);
    setKeySavedNotice(true);
    window.setTimeout(() => setKeySavedNotice(false), 2000);
  };

  const handleClearCurrentByokKey = () => {
    if (byokProvider === 'gemini') {
      setGeminiKeyInput('');
      const next = saveFeynmanAiPreferences({ geminiApiKey: '' });
      onPrefsChange(next);
    } else if (byokProvider === 'claude') {
      setClaudeKeyInput('');
      const next = saveFeynmanAiPreferences({ claudeApiKey: '' });
      onPrefsChange(next);
    } else {
      setOpenaiKeyInput('');
      const next = saveFeynmanAiPreferences({ openaiApiKey: '' });
      onPrefsChange(next);
    }
  };

  const runInAppAiPrompt = async (
    taskOrFollowUp: FeynmanPromptTask | { custom: string }
  ) => {
    setAiError(null);
    setIsGenerating(true);

    const userText =
      typeof taskOrFollowUp === 'string'
        ? buildFeynmanPrompt(context, taskOrFollowUp)
        : taskOrFollowUp.custom.trim();

    if (!userText) {
      setIsGenerating(false);
      return;
    }

    const conceptLabel = context.conceptName.trim() || 'Current Concept';
    const displayUserLabel =
      typeof taskOrFollowUp === 'string'
        ? taskOrFollowUp === 'teach'
          ? `Teach & Analogize "${conceptLabel}"`
          : taskOrFollowUp === 'gaps'
          ? `Strict Blind-Spot Audit on "${conceptLabel}"`
          : taskOrFollowUp === 'convert'
          ? `Generate Flashcards for "${conceptLabel}"`
          : `Socratic Stress-Test Quiz on "${conceptLabel}"`
        : userText;

    const nextTurns: ChatTurn[] = [
      ...chatHistory,
      { id: `u-${Date.now()}`, role: 'user', content: displayUserLabel },
    ];
    setChatHistory(nextTurns);
    if (typeof taskOrFollowUp !== 'string') {
      setFollowUpInput('');
    }

    const systemMessage = {
      role: 'system' as const,
      content:
        'You are StudyFey Feynman Coach. Help the learner discover gaps in plain, jargon-free language using concise bullet points and Socratic questions.',
    };

    const apiMessages: Array<{
      role: 'system' | 'user' | 'assistant';
      content: string;
    }> = [
      systemMessage,
      ...chatHistory.map((t) => ({ role: t.role, content: t.content })),
      { role: 'user', content: userText },
    ];

    try {
      let reply = '';
      if (view === 'ollama') {
        handleSaveOllamaConfig();
        reply = await runOllamaFeynmanChat({
          endpoint: ollamaEndpoint,
          model: ollamaModel,
          messages: apiMessages,
        });
      } else {
        handleSaveByokConfig();
        const activeKey =
          byokProvider === 'gemini'
            ? geminiKeyInput
            : byokProvider === 'claude'
            ? claudeKeyInput
            : openaiKeyInput;
        const activeModel =
          byokProvider === 'gemini'
            ? geminiModelInput
            : byokProvider === 'claude'
            ? claudeModelInput
            : openaiModelInput;
        reply = await runByokFeynmanChat({
          provider: byokProvider,
          apiKey: activeKey,
          model: activeModel,
          messages: apiMessages,
        });
      }

      setChatHistory((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', content: reply },
      ]);
    } catch (err) {
      setAiError((err as Error).message || 'AI request failed.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleCopyPrompt = async () => {
    const ok = await copyTextToClipboard(formattedPrompt);
    if (ok) {
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2400);
    }
  };

  const handleLaunchExternalApp = async (name: string, url: string) => {
    await copyTextToClipboard(formattedPrompt);
    setCopiedNotice(true);
    setLaunchedApp(name);
    window.setTimeout(() => setLaunchedApp(null), 2600);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const allOllamaModels = Array.from(
    new Set([...detectedModels, ...OLLAMA_PRESET_MODELS])
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="w-full max-w-2xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text flex flex-col max-h-[90dvh]">
        {/* Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border bg-oled-card/70">
          <div className="flex items-center gap-2.5 min-w-0">
            {view !== 'choose' && (
              <button
                type="button"
                onClick={() => {
                  setAiError(null);
                  setView('choose');
                }}
                className="p-1.5 rounded-xl bg-oled-bg border border-oled-border text-oled-muted hover:text-white transition"
                title="Switch AI Mode"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-8 h-8 rounded-xl bg-accent-500/15 border border-accent-500/30 flex items-center justify-center text-accent-400 flex-shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="font-bold text-sm text-white truncate">
                {view === 'choose'
                  ? 'Feynman AI Assistant'
                  : view === 'ollama'
                  ? 'Local AI (Ollama) — Offline Coach'
                  : view === 'byok'
                  ? 'BYOK AI Coach (Saved Locally)'
                  : 'Jump to External AI Apps'}
              </h2>
              <p className="text-[11px] text-oled-muted truncate">
                Concept:{' '}
                <span className="text-zinc-300 font-medium">
                  {context.conceptName.trim() || 'Untitled Concept'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {view !== 'choose' && (
              <button
                type="button"
                onClick={() => setView('choose')}
                className="px-2.5 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-oled-muted hover:text-white transition"
              >
                Switch Mode
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
              aria-label="Close Feynman AI Assistant"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* VIEW 1: 3-Option Entry Choice Screen */}
          {view === 'choose' && (
            <div className="space-y-4">
              <p className="text-xs text-oled-muted leading-relaxed">
                Choose how you want to stress-test your Feynman explanation and spot hidden knowledge gaps. Your preference is saved in Settings and can be switched anytime.
              </p>

              <div className="grid grid-cols-1 gap-3">
                {/* Option 1: Local AI (Ollama) */}
                <button
                  type="button"
                  onClick={() => handleSelectOption('ollama')}
                  className={`w-full text-left p-4 rounded-2xl border transition group flex items-start gap-3.5 ${
                    prefs.preferredMode === 'ollama'
                      ? 'bg-emerald-500/10 border-emerald-500/50'
                      : 'bg-oled-card border-oled-border hover:border-emerald-500/50 hover:bg-zinc-800/70'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 flex-shrink-0">
                    <Cpu className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">Local AI (Ollama)</h3>
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                        100% Offline • $0
                      </span>
                    </div>
                    <p className="text-xs text-oled-muted mt-1 leading-relaxed">
                      Connect to a local endpoint (<code className="text-emerald-300">{prefs.ollamaEndpoint}</code>) with Qwen, Llama, or any pulled model. Zero cloud requests or cost.
                    </p>
                  </div>
                </button>

                {/* Option 2: Bring Your Own API Key (BYOK) */}
                <button
                  type="button"
                  onClick={() => handleSelectOption('byok')}
                  className={`w-full text-left p-4 rounded-2xl border transition group flex items-start gap-3.5 ${
                    prefs.preferredMode === 'byok'
                      ? 'bg-brand-500/10 border-brand-500/50'
                      : 'bg-oled-card border-oled-border hover:border-brand-500/50 hover:bg-zinc-800/70'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">
                        Bring Your Own API Key (BYOK)
                      </h3>
                      <span className="px-2 py-0.5 rounded-full bg-brand-500/15 border border-brand-500/30 text-[10px] font-semibold text-brand-300">
                        Gemini / Claude / OpenAI
                      </span>
                    </div>
                    <p className="text-xs text-oled-muted mt-1 leading-relaxed">
                      Paste and save your own Gemini, Claude, or OpenAI API key locally in <code className="text-brand-300">localStorage</code> for built-in Socratic questioning and gap checks.
                    </p>
                  </div>
                </button>

                {/* Option 3: Jump to External AI Apps */}
                <button
                  type="button"
                  onClick={() => handleSelectOption('external')}
                  className={`w-full text-left p-4 rounded-2xl border transition group flex items-start gap-3.5 ${
                    prefs.preferredMode === 'external'
                      ? 'bg-accent-500/10 border-accent-500/50'
                      : 'bg-oled-card border-oled-border hover:border-accent-500/50 hover:bg-zinc-800/70'
                  }`}
                >
                  <div className="w-10 h-10 rounded-xl bg-accent-500/15 border border-accent-500/30 flex items-center justify-center text-accent-400 flex-shrink-0">
                    <ExternalLink className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-white">
                        Jump to External AI Apps
                      </h3>
                      <span className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-[10px] font-semibold text-accent-300">
                        1-Click Copy &amp; Open
                      </span>
                    </div>
                    <p className="text-xs text-oled-muted mt-1 leading-relaxed">
                      Copies a pre-formatted Feynman prompt with your topic &amp; notes to the clipboard and opens Claude, Gemini, ChatGPT, or NotebookLM in a new tab.
                    </p>
                  </div>
                </button>
              </div>

              {/* Remember choice + Offline / Manual Mode */}
              <div className="pt-3 border-t border-oled-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-oled-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rememberChoice}
                    onChange={(e) => setRememberChoice(e.target.checked)}
                    className="rounded border-oled-border accent-brand-500"
                  />
                  <span>Remember my preferred choice in Settings</span>
                </label>

                <button
                  type="button"
                  onClick={() => handleSelectOption('manual')}
                  className="px-4 py-2 rounded-xl bg-oled-card border border-oled-border hover:border-zinc-500 text-xs font-semibold text-zinc-200 transition"
                >
                  Offline / Manual Mode
                </button>
              </div>
            </div>
          )}

          {/* VIEW 2: Local AI (Ollama) */}
          {view === 'ollama' && (
            <div className="space-y-4">
              <div className="bg-oled-card border border-oled-border rounded-2xl p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                      Ollama Endpoint
                    </label>
                    <input
                      type="url"
                      value={ollamaEndpoint}
                      onChange={(e) => setOllamaEndpoint(e.target.value)}
                      onBlur={() => handleSaveOllamaConfig()}
                      placeholder="http://localhost:11434"
                      className="w-full bg-oled-bg border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                      Model (Qwen / Llama / Custom)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        list="ollama-model-options"
                        value={ollamaModel}
                        onChange={(e) => setOllamaModel(e.target.value)}
                        onBlur={() => handleSaveOllamaConfig()}
                        placeholder="qwen2.5:7b"
                        className="flex-1 bg-oled-bg border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-emerald-500"
                      />
                      <datalist id="ollama-model-options">
                        {allOllamaModels.map((m) => (
                          <option key={m} value={m} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                </div>

                {/* Preset model chips + Test Connection */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-1">
                    {allOllamaModels.slice(0, 6).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setOllamaModel(m);
                          handleSaveOllamaConfig({ ollamaModel: m });
                        }}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-mono border transition ${
                          ollamaModel === m
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300 font-bold'
                            : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleTestOllama}
                    disabled={ollamaStatus.state === 'checking'}
                    className="px-3 py-1 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 text-[11px] font-semibold flex items-center gap-1.5 transition"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        ollamaStatus.state === 'checking' ? 'animate-spin' : ''
                      }`}
                    />
                    <span>Test &amp; Load Models</span>
                  </button>
                </div>

                {ollamaStatus.message && (
                  <div
                    className={`p-2.5 rounded-xl text-[11px] flex items-start gap-2 ${
                      ollamaStatus.state === 'ok'
                        ? 'bg-emerald-500/10 border border-emerald-500/25 text-emerald-300'
                        : 'bg-amber-500/10 border border-amber-500/25 text-amber-300'
                    }`}
                  >
                    {ollamaStatus.state === 'ok' ? (
                      <CheckCircle2 className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                    )}
                    <span>{ollamaStatus.message}</span>
                  </div>
                )}
              </div>

              {/* Quick Feynman Coaching Prompts + Chat Output */}
              {renderInAppAiChatSection()}
            </div>
          )}

          {/* VIEW 3: Bring Your Own API Key (BYOK) */}
          {view === 'byok' && (
            <div className="space-y-4">
              <div className="bg-oled-card border border-oled-border rounded-2xl p-4 space-y-3">
                {/* Provider Toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border">
                    <button
                      type="button"
                      onClick={() => setByokProvider('gemini')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                        byokProvider === 'gemini'
                          ? 'bg-brand-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                    >
                      Gemini
                    </button>
                    <button
                      type="button"
                      onClick={() => setByokProvider('claude')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                        byokProvider === 'claude'
                          ? 'bg-brand-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                    >
                      Claude
                    </button>
                    <button
                      type="button"
                      onClick={() => setByokProvider('openai')}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold transition ${
                        byokProvider === 'openai'
                          ? 'bg-brand-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                    >
                      OpenAI
                    </button>
                  </div>

                  <span className="text-[10px] text-oled-muted">
                    Stored locally in <code className="text-brand-300">localStorage</code>
                  </span>
                </div>

                {/* API Key + Model Inputs */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="sm:col-span-2">
                    <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                      {getByokProviderLabel(byokProvider)} API Key
                    </label>
                    <div className="flex items-center gap-1.5">
                      <div className="relative flex-1">
                        <input
                          type={showKey ? 'text' : 'password'}
                          value={
                            byokProvider === 'gemini'
                              ? geminiKeyInput
                              : byokProvider === 'claude'
                              ? claudeKeyInput
                              : openaiKeyInput
                          }
                          onChange={(e) =>
                            byokProvider === 'gemini'
                              ? setGeminiKeyInput(e.target.value)
                              : byokProvider === 'claude'
                              ? setClaudeKeyInput(e.target.value)
                              : setOpenaiKeyInput(e.target.value)
                          }
                          placeholder={
                            byokProvider === 'gemini'
                              ? 'AIzaSy...'
                              : byokProvider === 'claude'
                              ? 'sk-ant-...'
                              : 'sk-...'
                          }
                          className="w-full bg-oled-bg border border-oled-border rounded-xl pl-3 pr-8 py-2 text-xs font-mono text-white focus:outline-none focus:border-brand-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((prev) => !prev)}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-oled-muted hover:text-white"
                          title={showKey ? 'Hide Key' : 'Show Key'}
                        >
                          {showKey ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearCurrentByokKey}
                        className="p-2 rounded-xl bg-oled-bg border border-oled-border text-oled-muted hover:text-red-400 transition"
                        title="Clear Saved Key"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                      Model
                    </label>
                    <input
                      type="text"
                      value={
                        byokProvider === 'gemini'
                          ? geminiModelInput
                          : byokProvider === 'claude'
                          ? claudeModelInput
                          : openaiModelInput
                      }
                      onChange={(e) =>
                        byokProvider === 'gemini'
                          ? setGeminiModelInput(e.target.value)
                          : byokProvider === 'claude'
                          ? setClaudeModelInput(e.target.value)
                          : setOpenaiModelInput(e.target.value)
                      }
                      placeholder={
                        byokProvider === 'gemini'
                          ? 'gemini-2.5-flash'
                          : byokProvider === 'claude'
                          ? 'claude-3-5-sonnet-latest'
                          : 'gpt-4o-mini'
                      }
                      className="w-full bg-oled-bg border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-brand-500"
                    />
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-oled-muted">
                    Requests go straight from your device to{' '}
                    {byokProvider === 'gemini'
                      ? 'Google Gemini'
                      : byokProvider === 'claude'
                      ? 'Anthropic Claude'
                      : 'OpenAI'}
                    .
                  </span>
                  <button
                    type="button"
                    onClick={handleSaveByokConfig}
                    className="px-3.5 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold flex items-center gap-1.5 transition"
                  >
                    {keySavedNotice ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Saved Locally!</span>
                      </>
                    ) : (
                      <span>Save Key</span>
                    )}
                  </button>
                </div>
              </div>

              {renderInAppAiChatSection()}
            </div>
          )}

          {/* VIEW 4: Jump to External AI Apps */}
          {view === 'external' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1 bg-oled-card p-1 rounded-xl border border-oled-border">
                  {FEYNMAN_PROMPT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setPromptTask(preset.id)}
                      title={preset.description}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                        promptTask === preset.id
                          ? 'bg-accent-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleCopyPrompt}
                  className="px-3 py-1.5 rounded-xl bg-brand-500/15 border border-brand-500/35 text-brand-300 hover:bg-brand-500/25 text-xs font-semibold flex items-center gap-1.5 transition"
                >
                  {copiedNotice ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-emerald-300">Copied to Clipboard!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Prompt</span>
                    </>
                  )}
                </button>
              </div>

              {/* Pre-formatted Prompt Preview */}
              <div className="bg-oled-card border border-oled-border rounded-2xl p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                    Pre-Formatted Feynman Prompt (Topic &amp; Notes Included)
                  </span>
                  {launchedApp && (
                    <span className="text-[10px] text-emerald-400 font-semibold">
                      Prompt copied — paste into {launchedApp}!
                    </span>
                  )}
                </div>
                <pre className="text-xs text-zinc-300 whitespace-pre-wrap font-mono max-h-52 overflow-y-auto leading-relaxed bg-oled-bg rounded-xl p-3 border border-oled-border">
                  {formattedPrompt}
                </pre>
              </div>

              {/* 1-Click Launch Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    handleLaunchExternalApp('Claude', 'https://claude.ai')
                  }
                  className="p-3 rounded-2xl bg-oled-card border border-oled-border hover:border-amber-400 flex items-center justify-between gap-2 transition group"
                >
                  <div className="text-left">
                    <span className="text-xs font-bold text-white block">Open Claude</span>
                    <span className="text-[10px] text-oled-muted">claude.ai</span>
                  </div>
                  <ExternalLink className="w-4 h-4 text-amber-400 group-hover:translate-x-0.5 transition" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleLaunchExternalApp('Gemini', 'https://gemini.google.com')
                  }
                  className="p-3 rounded-2xl bg-oled-card border border-oled-border hover:border-brand-400 flex items-center justify-between gap-2 transition group"
                >
                  <div className="text-left">
                    <span className="text-xs font-bold text-white block">Open Gemini</span>
                    <span className="text-[10px] text-oled-muted">gemini.google.com</span>
                  </div>
                  <ExternalLink className="w-4 h-4 text-brand-400 group-hover:translate-x-0.5 transition" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleLaunchExternalApp('ChatGPT', 'https://chat.openai.com')
                  }
                  className="p-3 rounded-2xl bg-oled-card border border-oled-border hover:border-emerald-400 flex items-center justify-between gap-2 transition group"
                >
                  <div className="text-left">
                    <span className="text-xs font-bold text-white block">Open ChatGPT</span>
                    <span className="text-[10px] text-oled-muted">chat.openai.com</span>
                  </div>
                  <ExternalLink className="w-4 h-4 text-emerald-400 group-hover:translate-x-0.5 transition" />
                </button>

                <button
                  type="button"
                  onClick={() =>
                    handleLaunchExternalApp(
                      'NotebookLM',
                      'https://notebooklm.google.com'
                    )
                  }
                  className="p-3 rounded-2xl bg-oled-card border border-oled-border hover:border-accent-400 flex items-center justify-between gap-2 transition group"
                >
                  <div className="text-left">
                    <span className="text-xs font-bold text-white block">Open NotebookLM</span>
                    <span className="text-[10px] text-oled-muted">notebooklm.google.com</span>
                  </div>
                  <ExternalLink className="w-4 h-4 text-accent-400 group-hover:translate-x-0.5 transition" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-3 border-t border-oled-border bg-oled-card/60 flex items-center justify-between gap-2">
          <span className="text-[11px] text-oled-muted">
            Preferred mode:{' '}
            <strong className="text-zinc-200">
              {prefs.preferredMode === 'ollama'
                ? 'Local AI (Ollama)'
                : prefs.preferredMode === 'byok'
                ? `BYOK (${getByokProviderLabel(prefs.byokProvider)})`
                : prefs.preferredMode === 'external'
                ? 'External AI Apps'
                : prefs.preferredMode === 'manual'
                ? 'Offline / Manual'
                : 'Ask on Entry'}
            </strong>
          </span>

          <button
            type="button"
            onClick={() => {
              commitModePreference('manual');
              onClose();
            }}
            className="px-3.5 py-1.5 rounded-xl bg-oled-bg border border-oled-border hover:border-zinc-500 text-xs font-medium text-zinc-300 hover:text-white transition"
          >
            Offline / Manual Mode
          </button>
        </div>
      </div>
    </div>
  );

  function renderInAppAiChatSection() {
    return (
      <div className="space-y-3">
        {/* 1-Click Feynman Analysis Triggers */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => runInAppAiPrompt('teach')}
            className="px-3 py-1.5 rounded-xl bg-accent-500/15 border border-accent-500/35 text-accent-300 hover:bg-accent-500/25 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <BookOpenCheck className="w-3.5 h-3.5" />
            <span>Teach</span>
          </button>
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => runInAppAiPrompt('gaps')}
            className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-300 hover:bg-amber-500/25 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <SearchCheck className="w-3.5 h-3.5" />
            <span>Gaps Audit</span>
          </button>
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => runInAppAiPrompt('convert')}
            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Convert Cards</span>
          </button>
          <button
            type="button"
            disabled={isGenerating}
            onClick={() => runInAppAiPrompt('quiz')}
            className="px-3 py-1.5 rounded-xl bg-brand-500/15 border border-brand-500/35 text-brand-300 hover:bg-brand-500/25 disabled:opacity-40 text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>Socratic Quiz</span>
          </button>
        </div>

        {aiError && (
          <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-xs text-red-300 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <span>{aiError}</span>
          </div>
        )}

        {/* AI Conversation Transcript */}
        <div className="bg-oled-bg border border-oled-border rounded-2xl p-3 space-y-2.5 max-h-56 overflow-y-auto">
          {chatHistory.length === 0 && !isGenerating && (
            <p className="text-xs text-oled-muted text-center py-6">
              Click <strong>Check Gaps</strong> or <strong>Feynman Questions</strong> above to analyze your current explanation, or type a follow-up question below.
            </p>
          )}

          {chatHistory.map((turn) => (
            <div
              key={turn.id}
              className={`p-3 rounded-xl text-xs leading-relaxed ${
                turn.role === 'user'
                  ? 'bg-brand-500/15 border border-brand-500/30 text-brand-100 ml-6'
                  : 'bg-oled-card border border-oled-border text-zinc-200 mr-2'
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                  {turn.role === 'user' ? 'You' : 'Feynman Coach'}
                </span>
                {turn.role === 'assistant' && onAddGapFromAi && (
                  <button
                    type="button"
                    onClick={() => {
                      const firstLine =
                        turn.content
                          .split('\n')
                          .map((l) => l.replace(/^[-*#\d.\s]+/, '').trim())
                          .find((l) => l.length > 10) || turn.content.slice(0, 140);
                      onAddGapFromAi(firstLine.slice(0, 180));
                      setAddedGapId(turn.id);
                      window.setTimeout(() => setAddedGapId(null), 1800);
                    }}
                    className="px-2 py-0.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 hover:bg-amber-500/25 text-[10px] font-semibold flex items-center gap-1 transition"
                    title="Log key gap from this AI reply into Step 3"
                  >
                    {addedGapId === turn.id ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-400" />
                        <span className="text-emerald-300">Gap Logged</span>
                      </>
                    ) : (
                      <>
                        <Plus className="w-3 h-3" />
                        <span>Log Gap</span>
                      </>
                    )}
                  </button>
                )}
              </div>
              <div className="whitespace-pre-wrap">{turn.content}</div>
            </div>
          ))}

          {isGenerating && (
            <div className="p-3 rounded-xl bg-oled-card border border-oled-border text-xs text-oled-muted flex items-center gap-2">
              <RefreshCw className="w-3.5 h-3.5 animate-spin text-brand-400" />
              <span>Thinking through your explanation...</span>
            </div>
          )}
        </div>

        {/* Follow-up Question Input */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={followUpInput}
            onChange={(e) => setFollowUpInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !isGenerating && followUpInput.trim()) {
                runInAppAiPrompt({ custom: followUpInput });
              }
            }}
            placeholder="Answer a Feynman question or ask for clarification..."
            className="flex-1 bg-oled-bg border border-oled-border rounded-xl px-3.5 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
          />
          <button
            type="button"
            disabled={isGenerating || !followUpInput.trim()}
            onClick={() => runInAppAiPrompt({ custom: followUpInput })}
            className="px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white text-xs font-semibold flex items-center gap-1.5 transition"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </div>
      </div>
    );
  }
};
