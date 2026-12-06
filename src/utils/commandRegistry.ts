export type SlashCommandGroup =
  | 'Embeds & Links'
  | 'Structure & Headings'
  | 'Lists & Interactive Blocks'
  | 'Study & Templates'
  | 'Academic & Styling';

export interface SlashCommandDef {
  id: string;
  command: string;
  aliases: string[];
  label: string;
  group: SlashCommandGroup;
  description: string;
  exampleInput: string;
  exampleResult: string;
  /** Insertion mode: template string inserts text directly; modal/action triggers interactive UI */
  actionType:
    | 'insert'
    | 'modal-web'
    | 'modal-video'
    | 'modal-image'
    | 'transclude-picker'
    | 'wikilink-picker'
    | 'flashcard'
    | 'palette'
    | 'help';
  template?: string;
  /** Optional dynamic generator for live values like /date and /time */
  dynamicTemplate?: () => string;
  /** Optional placeholder substring inside the inserted template to highlight for instant overwrite */
  selectText?: string;
  cursorOffsetFromEnd?: number;
}

export type GuideCategory =
  | 'Embeds & Transclusion'
  | 'Slash Commands'
  | 'Markdown Auto-Shortcuts'
  | 'Navigation & Hotkeys';

export interface CommandGuideEntry {
  id: string;
  category: GuideCategory;
  syntax: string;
  whatItDoes: string;
  howToUse: string;
}

/**
 * Ranked fuzzy matcher returning a numeric score (0 = no match, higher = closer match).
 * Supports exact prefix matches, substring matches, and ordered subsequence matches (e.g. "fyn" -> "feynman").
 */
export function scoreFuzzyMatch(rawQuery: string, rawTarget: string): number {
  const q = rawQuery.trim().toLowerCase();
  const t = rawTarget.toLowerCase();
  if (!q) return 1;
  if (!t) return 0;
  if (t === q) return 120;
  if (t.startsWith(q)) return 95 - Math.min(25, t.length - q.length);
  const idx = t.indexOf(q);
  if (idx !== -1) {
    // Word-boundary match ranks higher than mid-word match
    const boundaryBonus = idx === 0 || /[\s/\-_#:]/.test(t[idx - 1]) ? 15 : 0;
    return 65 + boundaryBonus - Math.min(20, idx);
  }
  // Ordered subsequence match
  let qi = 0;
  let consecutive = 0;
  let score = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      qi++;
      consecutive++;
      score += 4 + consecutive * 2;
      if (ti === 0 || /[\s/\-_#:]/.test(t[ti - 1])) score += 4;
    } else {
      consecutive = 0;
    }
  }
  return qi === q.length ? Math.min(58, score) : 0;
}

function formatLocalDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatLocalTime(): string {
  const now = new Date();
  const h = String(now.getHours()).padStart(2, '0');
  const m = String(now.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

export const SLASH_COMMANDS: SlashCommandDef[] = [
  // Embeds & Links
  {
    id: 'note',
    command: '/note',
    aliases: ['/embed', '/transclude'],
    label: 'Embed Note / Section',
    group: 'Embeds & Links',
    description: 'Live-transclude another note, #Heading, or ^block inline.',
    exampleInput: 'Type /note -> pick "Physics#Energy"',
    exampleResult: 'Inserts ![[Physics#Energy]] blended seamlessly into your page.',
    actionType: 'transclude-picker',
  },
  {
    id: 'embed',
    command: '/embed',
    aliases: ['/transclude'],
    label: 'Transclude Note Block',
    group: 'Embeds & Links',
    description: 'Embed a live note, heading section, or specific block ID.',
    exampleInput: 'Type /embed -> choose a note or heading',
    exampleResult: 'Renders live source content with inline Edit & Jump controls.',
    actionType: 'transclude-picker',
  },
  {
    id: 'video',
    command: '/video',
    aliases: ['/vid', '/mp4'],
    label: 'Embed Video + Timestamps',
    group: 'Embeds & Links',
    description: 'Embed a video link, direct .mp4/.webm, or attach a local offline video.',
    exampleInput: 'Type /video -> paste URL or attach local .mp4',
    exampleResult: 'Plays video inline with clickable [MM:SS] timestamp pinning.',
    actionType: 'modal-video',
  },
  {
    id: 'web',
    command: '/web',
    aliases: ['/bookmark', '/url', '/link'],
    label: 'Embed Website / Save Offline',
    group: 'Embeds & Links',
    description: 'Embed any webpage inline with 1-tap Offline Reader View caching.',
    exampleInput: 'Type /web -> paste article URL',
    exampleResult: 'Embeds page inline with Save Offline & Reader View controls.',
    actionType: 'modal-web',
  },
  {
    id: 'image',
    command: '/image',
    aliases: ['/img', '/photo'],
    label: 'Insert Local Image',
    group: 'Embeds & Links',
    description: 'Insert a diagram or photo stored locally in IndexedDB.',
    exampleInput: 'Type /image -> pick image file',
    exampleResult: 'Renders crisp borderless diagram blended into your note.',
    actionType: 'modal-image',
  },
  {
    id: 'flashcard',
    command: '/flashcard',
    aliases: ['/card', '/fc'],
    label: 'Create Linked Flashcard',
    group: 'Embeds & Links',
    description: 'Turn the current line into a spaced-repetition flashcard with jump-back.',
    exampleInput: 'On a key concept line, type /flashcard',
    exampleResult: 'Opens Quick Flashcard modal pre-filled and linked to this note.',
    actionType: 'flashcard',
  },
  {
    id: 'wikilink',
    command: '/wikilink',
    aliases: ['/linknote', '/[['],
    label: 'Insert [[WikiLink]]',
    group: 'Embeds & Links',
    description: 'Insert a bidirectional [[Note]] link with live autocomplete.',
    exampleInput: 'Type /wikilink or [[',
    exampleResult: 'Opens WikiLink autocomplete to link another note.',
    actionType: 'wikilink-picker',
  },
  {
    id: 'cloze',
    command: '/cloze',
    aliases: ['/blank', '/recall'],
    label: 'Inline Cloze Deletion',
    group: 'Study & Templates',
    description: 'Insert an active-recall {{c1::answer}} cloze deletion inline.',
    exampleInput: 'Type /cloze + Enter',
    exampleResult: 'Inserts {{c1::key term}} ready for active recall and flashcard review.',
    actionType: 'insert',
    template: '{{c1::key term}}',
    selectText: 'key term',
  },

  // Structure & Headings
  {
    id: 'h1',
    command: '/h1',
    aliases: ['/#', '/title'],
    label: 'Heading 1',
    group: 'Structure & Headings',
    description: 'Large section title heading.',
    exampleInput: 'Type /h1 + Enter, then "Quantum Mechanics"',
    exampleResult: 'Inserts "# Quantum Mechanics" as a top-level heading.',
    actionType: 'insert',
    template: '# ',
  },
  {
    id: 'h2',
    command: '/h2',
    aliases: ['/##', '/section'],
    label: 'Heading 2',
    group: 'Structure & Headings',
    description: 'Medium subsection heading (also acts as page break in Side/Bar mode).',
    exampleInput: 'Type /h2 + Enter, then "Wave Equations"',
    exampleResult: 'Inserts "## Wave Equations" as a subsection heading.',
    actionType: 'insert',
    template: '## ',
  },
  {
    id: 'h3',
    command: '/h3',
    aliases: ['/###', '/sub'],
    label: 'Heading 3',
    group: 'Structure & Headings',
    description: 'Compact sub-heading for grouped notes.',
    exampleInput: 'Type /h3 + Enter, then "Key Assumptions"',
    exampleResult: 'Inserts "### Key Assumptions".',
    actionType: 'insert',
    template: '### ',
  },
  {
    id: 'divider',
    command: '/divider',
    aliases: ['/div', '/hr', '/---', '/pagebreak'],
    label: 'Horizontal Divider / Page Break',
    group: 'Structure & Headings',
    description: 'Insert a clean horizontal rule (splits sections in Side/Bar reading mode).',
    exampleInput: 'Type /divider or --- at start of line',
    exampleResult: 'Renders a thin muted divider line between sections.',
    actionType: 'insert',
    template: '\n---\n',
  },
  {
    id: 'toc',
    command: '/toc',
    aliases: ['/contents', '/outline'],
    label: 'Table of Contents',
    group: 'Structure & Headings',
    description: 'Auto-generated clickable Table of Contents from note headings.',
    exampleInput: 'Type /toc + Enter at the top of your note',
    exampleResult: 'Inserts ::toc which lists all H1–H3 headings with jump links.',
    actionType: 'insert',
    template: '::toc\n',
  },
  {
    id: 'breadcrumb',
    command: '/breadcrumb',
    aliases: ['/path'],
    label: 'Folder Breadcrumb',
    group: 'Structure & Headings',
    description: 'Displays the current folder path and note title.',
    exampleInput: 'Type /breadcrumb + Enter',
    exampleResult: 'Inserts ::breadcrumb showing Folder / Current Note.',
    actionType: 'insert',
    template: '::breadcrumb\n',
  },
  {
    id: 'date',
    command: '/date',
    aliases: ['/today'],
    label: 'Insert Today’s Date',
    group: 'Structure & Headings',
    description: 'Inserts the current date (YYYY-MM-DD) for lecture logs and study entries.',
    exampleInput: 'Type /date + Enter',
    exampleResult: 'Inserts today’s date directly at your cursor.',
    actionType: 'insert',
    dynamicTemplate: () => formatLocalDate(),
  },
  {
    id: 'time',
    command: '/time',
    aliases: ['/now'],
    label: 'Insert Current Time',
    group: 'Structure & Headings',
    description: 'Inserts the current local timestamp (HH:MM).',
    exampleInput: 'Type /time + Enter',
    exampleResult: 'Inserts the current time directly at your cursor.',
    actionType: 'insert',
    dynamicTemplate: () => formatLocalTime(),
  },

  // Lists & Interactive Blocks
  {
    id: 'todo',
    command: '/todo',
    aliases: ['/check', '/task', '/[]'],
    label: 'To-Do Checkbox',
    group: 'Lists & Interactive Blocks',
    description: 'Interactive checkbox that toggles directly in preview mode.',
    exampleInput: 'Type /todo or [] + Space, then "Review ch. 4"',
    exampleResult: 'Inserts "- [ ] Review ch. 4" as a clickable checklist item.',
    actionType: 'insert',
    template: '- [ ] ',
  },
  {
    id: 'bullet',
    command: '/bullet',
    aliases: ['/list', '/ul'],
    label: 'Bulleted List',
    group: 'Lists & Interactive Blocks',
    description: 'Clean bulleted list item.',
    exampleInput: 'Type /bullet or - + Space',
    exampleResult: 'Starts a bulleted list item.',
    actionType: 'insert',
    template: '- ',
  },
  {
    id: 'number',
    command: '/number',
    aliases: ['/ol', '/1'],
    label: 'Numbered List',
    group: 'Lists & Interactive Blocks',
    description: 'Ordered step-by-step numbered list.',
    exampleInput: 'Type /number or 1. + Space',
    exampleResult: 'Starts a numbered list item.',
    actionType: 'insert',
    template: '1. ',
  },
  {
    id: 'toggle',
    command: '/toggle',
    aliases: ['/collapse', '/qa'],
    label: 'Collapsible Toggle / Q&A',
    group: 'Lists & Interactive Blocks',
    description: 'Expandable recall block ideal for active-recall Q&A.',
    exampleInput: 'Type /toggle + Enter -> write question & answer',
    exampleResult: 'Renders a collapsible toggle header hiding the answer until clicked.',
    actionType: 'insert',
    template: ':::toggle Question or Toggle Title\nWrite hidden details or answer here...\n:::\n',
    selectText: 'Question or Toggle Title',
  },
  {
    id: 'quote',
    command: '/quote',
    aliases: ['/blockquote'],
    label: 'Blockquote',
    group: 'Lists & Interactive Blocks',
    description: 'Clean left-accented quote line.',
    exampleInput: 'Type /quote or " + Space',
    exampleResult: 'Inserts "> " styled as a soft paper blockquote.',
    actionType: 'insert',
    template: '> ',
  },
  {
    id: 'callout',
    command: '/callout',
    aliases: ['/note-box', '/info'],
    label: 'Info Callout',
    group: 'Lists & Interactive Blocks',
    description: 'Subtle paper-matched callout block for key definitions or insights.',
    exampleInput: 'Type /callout + Enter',
    exampleResult: 'Inserts :::callout info Key Insight ... ::: rendered cleanly inline.',
    actionType: 'insert',
    template: ':::callout info Key Insight\nWrite your takeaway here...\n:::\n',
    selectText: 'Key Insight',
  },
  {
    id: 'tip',
    command: '/tip',
    aliases: ['/hint', '/pro'],
    label: 'Study Tip Callout',
    group: 'Lists & Interactive Blocks',
    description: 'Highlight a shortcut, memory hook, or problem-solving heuristic.',
    exampleInput: 'Type /tip + Enter',
    exampleResult: 'Inserts a green Tip callout ready to edit.',
    actionType: 'insert',
    template: ':::callout tip Study Tip\nRemember this trick or mnemonic...\n:::\n',
    selectText: 'Study Tip',
  },
  {
    id: 'warning',
    command: '/warning',
    aliases: ['/warn', '/trap', '/caution'],
    label: 'Exam Trap / Warning Callout',
    group: 'Lists & Interactive Blocks',
    description: 'Flag a common mistake, sign error, or edge case to watch out for.',
    exampleInput: 'Type /warning + Enter',
    exampleResult: 'Inserts an amber Warning callout ready to edit.',
    actionType: 'insert',
    template: ':::callout warning Common Mistake\nWatch out for this edge case...\n:::\n',
    selectText: 'Common Mistake',
  },

  // Study & Templates
  {
    id: 'feynman',
    command: '/feynman',
    aliases: ['/explain', '/breakdown'],
    label: 'Feynman Breakdown Block',
    group: 'Study & Templates',
    description: 'Structured 4-step Feynman Technique block to expose and fix knowledge gaps.',
    exampleInput: 'Type /feynman + Enter',
    exampleResult: 'Inserts Concept, Plain-English Explanation, Gaps, and Analogy prompts.',
    actionType: 'insert',
    template:
      '## Feynman Breakdown: Topic Name\n\n**Plain-English Explanation:**\nExplain this simply as if teaching a beginner...\n\n**Knowledge Gaps Spotted:**\n- \n\n**Analogy / Intuition:**\n- \n',
    selectText: 'Topic Name',
  },
  {
    id: 'cornell',
    command: '/cornell',
    aliases: ['/cues', '/summary'],
    label: 'Cornell Study Section',
    group: 'Study & Templates',
    description: 'Inserts Cue Questions, Core Notes, and Summary sections.',
    exampleInput: 'Type /cornell + Enter',
    exampleResult: 'Inserts a structured Cornell review section ready for active recall.',
    actionType: 'insert',
    template:
      '## Cornell Topic\n\n### Cue Questions\n- What is the core mechanism?\n\n### Key Notes\n- \n\n### 2-Sentence Summary\n> \n',
    selectText: 'Cornell Topic',
  },
  {
    id: 'proof',
    command: '/proof',
    aliases: ['/theorem', '/derivation'],
    label: 'Theorem & Proof Block',
    group: 'Study & Templates',
    description: 'Structured mathematical Theorem, Derivation, and Q.E.D. template.',
    exampleInput: 'Type /proof + Enter',
    exampleResult: 'Inserts a clean theorem statement with display KaTeX proof area.',
    actionType: 'insert',
    template:
      ':::callout info Theorem Name\nState the theorem or proposition here.\n:::\n\n**Proof:**\n$$\n\\text{Start derivation here}\n$$\n$\\blacksquare$\n',
    selectText: 'Theorem Name',
  },

  // Academic & Styling
  {
    id: 'math',
    command: '/math',
    aliases: ['/latex', '/katex', '/eq', '/$$'],
    label: 'KaTeX Equation Block',
    group: 'Academic & Styling',
    description: 'Centered display math block rendered with KaTeX.',
    exampleInput: 'Type /math or $$ + Enter',
    exampleResult: 'Inserts $$ ... $$ for crisp LaTeX equations.',
    actionType: 'insert',
    template: '$$\nE = mc^2\n$$\n',
    selectText: 'E = mc^2',
  },
  {
    id: 'matrix',
    command: '/matrix',
    aliases: ['/mat', '/linear'],
    label: 'KaTeX Matrix Block',
    group: 'Academic & Styling',
    description: 'Inserts a 2×2 bracketed KaTeX matrix ready for linear algebra.',
    exampleInput: 'Type /matrix + Enter',
    exampleResult: 'Renders a crisp 2×2 bmatrix equation.',
    actionType: 'insert',
    template: '$$\n\\begin{bmatrix}\na & b \\\\\nc & d\n\\end{bmatrix}\n$$\n',
    selectText: 'a & b',
  },
  {
    id: 'code',
    command: '/code',
    aliases: ['/snippet'],
    label: 'Code Block',
    group: 'Academic & Styling',
    description: 'Syntax-highlighted fenced code block.',
    exampleInput: 'Type /code + Enter',
    exampleResult: 'Inserts fenced ```python ... ``` block with syntax coloring.',
    actionType: 'insert',
    template: '```python\n# Code here\n```\n',
    selectText: '# Code here',
  },
  {
    id: 'table',
    command: '/table',
    aliases: ['/grid'],
    label: 'Markdown Table',
    group: 'Academic & Styling',
    description: 'Clean 3-column comparison table.',
    exampleInput: 'Type /table + Enter',
    exampleResult: 'Inserts a structured Markdown table rendered cleanly on the page.',
    actionType: 'insert',
    template:
      '| Concept | Formula | Notes |\n| --- | --- | --- |\n| Item 1 | $x = y$ | Key detail |\n',
    selectText: 'Item 1',
  },
  {
    id: 'red',
    command: '/red',
    aliases: [],
    label: 'Red Highlight',
    group: 'Academic & Styling',
    description: 'Highlight critical terms or gaps in soft red.',
    exampleInput: 'Type /red -> ==red:Critical gap==',
    exampleResult: 'Renders text with a subtle red highlight tint.',
    actionType: 'insert',
    template: '==red:highlighted text==',
    selectText: 'highlighted text',
  },
  {
    id: 'blue',
    command: '/blue',
    aliases: [],
    label: 'Blue Highlight',
    group: 'Academic & Styling',
    description: 'Highlight definitions or links in soft blue.',
    exampleInput: 'Type /blue -> ==blue:Definition==',
    exampleResult: 'Renders text with a subtle blue highlight tint.',
    actionType: 'insert',
    template: '==blue:highlighted text==',
    selectText: 'highlighted text',
  },
  {
    id: 'green',
    command: '/green',
    aliases: [],
    label: 'Green Highlight',
    group: 'Academic & Styling',
    description: 'Highlight mastered concepts in soft green.',
    exampleInput: 'Type /green -> ==green:Mastered==',
    exampleResult: 'Renders text with a subtle green highlight tint.',
    actionType: 'insert',
    template: '==green:highlighted text==',
    selectText: 'highlighted text',
  },
  {
    id: 'yellow',
    command: '/yellow',
    aliases: [],
    label: 'Yellow Highlight',
    group: 'Academic & Styling',
    description: 'Classic warm study highlighter.',
    exampleInput: 'Type /yellow -> ==yellow:Key term==',
    exampleResult: 'Renders text with a soft amber/yellow highlight.',
    actionType: 'insert',
    template: '==yellow:highlighted text==',
    selectText: 'highlighted text',
  },
  {
    id: 'purple',
    command: '/purple',
    aliases: [],
    label: 'Purple Highlight',
    group: 'Academic & Styling',
    description: 'Highlight equations or lemmas in soft purple.',
    exampleInput: 'Type /purple -> ==purple:Lemma 1==',
    exampleResult: 'Renders text with a subtle purple highlight tint.',
    actionType: 'insert',
    template: '==purple:highlighted text==',
    selectText: 'highlighted text',
  },
  {
    id: 'commands',
    command: '/commands',
    aliases: ['/palette', '/menu'],
    label: 'Floating Command Palette',
    group: 'Structure & Headings',
    description: 'Open the searchable floating Command Palette without leaving your cursor.',
    exampleInput: 'Type / + Enter or /commands',
    exampleResult: 'Opens the floating Command Palette overlay preserving cursor & scroll.',
    actionType: 'palette',
  },
  {
    id: 'help',
    command: '/help',
    aliases: ['/shortcuts'],
    label: 'Commands & Shortcuts Guide',
    group: 'Structure & Headings',
    description: 'Open the searchable interactive Commands & Shortcuts reference modal.',
    exampleInput: 'Type /help + Enter',
    exampleResult: 'Opens the complete guide for embeds, slash commands, and hotkeys.',
    actionType: 'help',
  },
];

export const COMMAND_GUIDE_ENTRIES: CommandGuideEntry[] = [
  // 1. Embeds & Transclusion
  {
    id: 'guide-embed-note',
    category: 'Embeds & Transclusion',
    syntax: '![[Note Title]]',
    whatItDoes:
      'Live-embeds an entire note seamlessly onto the current page with a subtle 2px left accent line.',
    howToUse:
      'Type ![[ or /note, pick a note -> edits in either place stay live-synced (up to 3 nested levels).',
  },
  {
    id: 'guide-embed-heading',
    category: 'Embeds & Transclusion',
    syntax: '![[Note Title#Heading]]',
    whatItDoes:
      'Embeds only a single heading section from another note with hover/tap Jump & Inline Edit pills.',
    howToUse:
      'Type ![[Physics# -> select "Thermodynamics" -> embeds just that section inline.',
  },
  {
    id: 'guide-embed-block',
    category: 'Embeds & Transclusion',
    syntax: '![[Note Title#^block-id]]',
    whatItDoes: 'Embeds one exact paragraph or formula block from another note.',
    howToUse:
      'Type ![[Note Title#^ -> pick any block; StudyFey auto-assigns a ^blk-id if missing.',
  },
  {
    id: 'guide-wikilink',
    category: 'Embeds & Transclusion',
    syntax: '[[Note Title]] or [[Note#Heading]]',
    whatItDoes:
      'Inserts a clickable bidirectional WikiLink and automatically populates Backlinks at the bottom of the target note.',
    howToUse:
      'Type [[ -> filter notes -> Enter or Tab -> click the link in Preview/Split to jump instantly.',
  },
  {
    id: 'guide-video',
    category: 'Embeds & Transclusion',
    syntax: '/video or ::video[url]',
    whatItDoes:
      'Embeds online video links, direct .mp4/.webm streams, or local device videos stored offline in IndexedDB.',
    howToUse:
      'Type /video -> paste URL or pick local .mp4 -> tap "Pin Timestamp" to drop clickable [03:42] seek chips.',
  },
  {
    id: 'guide-timestamp',
    category: 'Embeds & Transclusion',
    syntax: '[03:42] or [01:12:05]',
    whatItDoes:
      'Clickable timestamp chip that jumps the embedded video in the current note straight to that second.',
    howToUse:
      'Click "Pin Timestamp" on a video embed or type [02:15] in your notes -> tap the chip to seek.',
  },
  {
    id: 'guide-web',
    category: 'Embeds & Transclusion',
    syntax: '/web or ::web[https://...]',
    whatItDoes:
      'Embeds a live webpage inline with 1-tap "Save Offline" Readability extraction + sanitized Offline Reader View.',
    howToUse:
      'Type /web -> paste URL -> tap "Save Offline" on the hover pill to cache article text & images locally.',
  },
  {
    id: 'guide-image',
    category: 'Embeds & Transclusion',
    syntax: '/image or ::image[asset=id]',
    whatItDoes:
      'Inserts a local diagram/photo saved as an IndexedDB Blob (never bloated base64 in note JSON).',
    howToUse: 'Type /image -> choose a PNG/JPG/WebP file -> renders seamlessly on the page.',
  },

  // 2. Slash Commands
  ...SLASH_COMMANDS.map((cmd) => ({
    id: `guide-slash-${cmd.id}`,
    category: 'Slash Commands' as const,
    syntax:
      cmd.aliases.length > 0
        ? `${cmd.command} (${cmd.aliases.slice(0, 2).join(', ')})`
        : cmd.command,
    whatItDoes: cmd.description,
    howToUse: `${cmd.exampleInput} -> ${cmd.exampleResult}`,
  })),

  // 3. Markdown Auto-Shortcuts
  {
    id: 'auto-h1',
    category: 'Markdown Auto-Shortcuts',
    syntax: '# + Space',
    whatItDoes: 'Formats the line as Heading 1.',
    howToUse: 'Type "# Lecture 1" at the start of a line -> renders as a bold top-level heading.',
  },
  {
    id: 'auto-h2',
    category: 'Markdown Auto-Shortcuts',
    syntax: '## + Space',
    whatItDoes: 'Formats the line as Heading 2.',
    howToUse: 'Type "## Key Theorems" -> renders as a subsection heading included in ::toc.',
  },
  {
    id: 'auto-h3',
    category: 'Markdown Auto-Shortcuts',
    syntax: '### + Space',
    whatItDoes: 'Formats the line as Heading 3.',
    howToUse: 'Type "### Proof Sketch" -> renders as a compact sub-heading.',
  },
  {
    id: 'auto-bullet',
    category: 'Markdown Auto-Shortcuts',
    syntax: '- + Space or * + Space',
    whatItDoes: 'Creates a bulleted list item.',
    howToUse: 'Type "- Energy is conserved" -> renders as a clean bullet point.',
  },
  {
    id: 'auto-number',
    category: 'Markdown Auto-Shortcuts',
    syntax: '1. + Space',
    whatItDoes: 'Creates an ordered numbered list.',
    howToUse: 'Type "1. Define variables" -> renders as a numbered step.',
  },
  {
    id: 'auto-todo',
    category: 'Markdown Auto-Shortcuts',
    syntax: '[] + Space',
    whatItDoes: 'Auto-expands into an interactive "- [ ] " checkbox.',
    howToUse:
      'Type "[] Solve problem 5" -> auto-converts to "- [ ] Solve problem 5" (clickable in Preview/Split!).',
  },
  {
    id: 'auto-toggle',
    category: 'Markdown Auto-Shortcuts',
    syntax: '> + Space or >> + Space',
    whatItDoes:
      'Creates a blockquote (> ) or auto-expands >> + Space into a collapsible Q&A toggle block.',
    howToUse: 'Type ">> Why does entropy increase?" -> expands into a collapsible :::toggle block.',
  },
  {
    id: 'auto-quote',
    category: 'Markdown Auto-Shortcuts',
    syntax: '" + Space',
    whatItDoes: 'Auto-expands into a blockquote ("> ") at the start of a line.',
    howToUse: 'Type \'" Study insight\' -> auto-converts to "> Study insight".',
  },
  {
    id: 'auto-divider',
    category: 'Markdown Auto-Shortcuts',
    syntax: '--- + Enter',
    whatItDoes: 'Inserts a clean horizontal divider rule (and page break in Side/Bar reading mode).',
    howToUse: 'Type "---" on an empty line and press Enter -> renders a subtle divider.',
  },
  {
    id: 'auto-math',
    category: 'Markdown Auto-Shortcuts',
    syntax: '$$ + Enter or $...$',
    whatItDoes:
      'Auto-expands $$ into a KaTeX display math block, or wraps inline equations with $...$.',
    howToUse: 'Type "$$" then Enter -> inserts a fenced KaTeX block ready for LaTeX.',
  },
  {
    id: 'auto-highlight',
    category: 'Markdown Auto-Shortcuts',
    syntax: '==yellow:text== (red, blue, green, yellow, purple)',
    whatItDoes: 'Applies a soft paper-safe color highlight inline.',
    howToUse: 'Type "==yellow:conservation law==" or use /yellow -> highlights the phrase.',
  },

  // 4. Navigation & Hotkeys
  {
    id: 'hotkey-palette',
    category: 'Navigation & Hotkeys',
    syntax: 'Ctrl+P / Cmd+P',
    whatItDoes:
      'Opens the Command Palette for instant actions, embeds, page scroll mode switching, and workspace navigation.',
    howToUse:
      'Press Ctrl+P anywhere -> fuzzy-type "feynman", "side", "scribble", "books", or "help" -> press Enter.',
  },
  {
    id: 'hotkey-search',
    category: 'Navigation & Hotkeys',
    syntax: 'Ctrl+K / Cmd+K',
    whatItDoes: 'Opens Global Vault Search across all notes, books, flashcards, and templates.',
    howToUse: 'Press Ctrl+K anywhere -> type keywords -> jump straight to any matching note or card.',
  },
  {
    id: 'hotkey-slash',
    category: 'Navigation & Hotkeys',
    syntax: '/ (in Note Editor)',
    whatItDoes:
      'Opens the fuzzy-searchable Slash Command menu with ArrowUp/ArrowDown, Enter or Tab to insert, and Escape to dismiss.',
    howToUse: 'Type "/" at the start of a line or after a space -> type to filter -> press Enter or Tab.',
  },
  {
    id: 'hotkey-autocomplete',
    category: 'Navigation & Hotkeys',
    syntax: '[[ or ![[ (in Note Editor)',
    whatItDoes: 'Opens the floating Note, #Heading, and ^Block autocomplete popover.',
    howToUse:
      'Type "![[" -> choose a note -> optionally type "#" for headings or "^" for blocks -> Enter or Tab.',
  },
  {
    id: 'hotkey-scribble',
    category: 'Navigation & Hotkeys',
    syntax: 'Scribble to Erase (Stylus)',
    whatItDoes:
      'Scratch back and forth over handwritten ink to erase intersected strokes without switching tools (toggle in Settings or Ctrl+P).',
    howToUse: 'Enable in Settings -> Stylus & Handwriting -> scribble over any mistake to erase it.',
  },
  {
    id: 'hotkey-backlinks',
    category: 'Navigation & Hotkeys',
    syntax: 'Backlinks & Outgoing Embeds Pill',
    whatItDoes:
      'Quiet, collapsed-by-default pill at the bottom of every note listing incoming & outgoing links.',
    howToUse:
      'Scroll to the bottom of a note -> tap the Backlinks pill to expand and jump to connected notes.',
  },
  {
    id: 'hotkey-help',
    category: 'Navigation & Hotkeys',
    syntax: '/help or Settings -> Commands & Shortcuts Guide',
    whatItDoes: 'Opens this searchable Commands & Shortcuts Reference modal anytime.',
    howToUse: 'Type /help in a note, pick it in Ctrl+P, or click the button in Settings.',
  },
];
