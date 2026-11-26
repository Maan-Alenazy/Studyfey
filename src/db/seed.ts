import { db } from './index';
import type { Folder, Note, MindNode, MindEdge, Deck, Flashcard, Task, FeynmanSession } from '../types';

export async function seedDatabaseIfEmpty() {
  const folderCount = await db.folders.count();
  if (folderCount > 0) {
    return; // Already initialized
  }

  const now = Date.now();
  const folderId = 'folder-physics-math';
  const noteId = 'note-welcome';
  const deckId = 'deck-calculus-algebra';

  // 1. Sample Folder
  const sampleFolder: Folder = {
    id: folderId,
    name: 'Physics & Math',
    parentId: null,
    createdAt: now,
  };

  // 2. Sample Markdown + KaTeX Note
  const sampleNote: Note = {
    id: noteId,
    folderId: folderId,
    title: 'Welcome to StudyFey',
    paperType: 'grid',
    tags: ['Orientation', 'Mathematics', 'Stylus'],
    createdAt: now,
    updatedAt: now,
    content: `# Welcome to StudyFey OS 🌌

**StudyFey** is your offline-first personal study operating system designed specifically for **stylus tablets** (like the Samsung Galaxy Tab S10 Ultra) and desktop browsers.

---

### ✨ Features at a Glance

1. **Stylus Canvas & Markdown**: Toggle between high-speed Markdown typing with real-time **KaTeX** math formulas and an ultra-low latency **Stylus Drawing Layer** with pressure sensitivity and palm rejection.
2. **Interactive Mind-Map**: Zoom and pan through your knowledge graph, linking nodes directly to notes and decks.
3. **Local Digital Reader**: Import PDFs or textbooks and capture flashcards side-by-side without leaving your reading position.
4. **SM-2 Spaced Repetition**: Scientifically proven recall algorithm with automatic due-interval scheduling.
5. **Study Kanban & Pomodoro**: Drag-and-drop focus boards integrated with an ambient focus timer.
6. **The Feynman Studio**: 4-step guided active recall that converts knowledge gaps into flashcards and tasks.

---

### 🧮 KaTeX Mathematical Equations Showcase

Euler's Beautiful Identity:
$$e^{i\\pi} + 1 = 0$$

Schrödinger Wave Equation:
$$i\\hbar \\frac{\\partial}{\\partial t} \\Psi(\\mathbf{r}, t) = \\left[ -\\frac{\\hbar^2}{2m} \\nabla^2 + V(\\mathbf{r}, t) \\right] \\Psi(\\mathbf{r}, t)$$

Gaussian Normal Distribution:
$$f(x) = \\frac{1}{\\sigma \\sqrt{2\\pi}} \\exp\\left( -\\frac{(x - \\mu)^2}{2\\sigma^2} \\right)$$

Fundamental Theorem of Calculus:
$$\\int_{a}^{b} f'(x) \\, dx = f(b) - f(a)$$

---

### ✍️ Stylus Tips for Tablets
- Switch between **Pen**, **Highlighter**, and **Eraser** in the top stylus toolbar.
- Stylus pressure naturally modulates stroke weight on supported screens.
- Use the **Paper Background** toggle to switch between **Grid**, **Lined**, and **Blank** paper.
- Your strokes and notes are automatically saved to your local offline IndexedDB!
`,
  };

  // 3. 4-Node Starter Mind Map
  const node1: MindNode = {
    id: 'node-quantum',
    label: 'Quantum Mechanics',
    x: 420,
    y: 240,
    mastery: 'Reviewing',
    notes: 'Core foundational framework of modern physics.',
    linkedNoteId: noteId,
    color: '#06b6d4',
  };

  const node2: MindNode = {
    id: 'node-wavefunction',
    label: 'Wave Function (Ψ)',
    x: 180,
    y: 440,
    mastery: 'Mastered',
    notes: 'Probability amplitude describing quantum state.',
    color: '#10b981',
  };

  const node3: MindNode = {
    id: 'node-schrodinger',
    label: 'Schrödinger Equation',
    x: 420,
    y: 470,
    mastery: 'Reviewing',
    notes: 'Describes how the quantum state of a physical system changes with time.',
    color: '#f59e0b',
  };

  const node4: MindNode = {
    id: 'node-uncertainty',
    label: 'Uncertainty Principle',
    x: 680,
    y: 440,
    mastery: 'Unlearned',
    notes: 'Δx Δp >= ℏ / 2. Cannot measure position and momentum simultaneously with arbitrary precision.',
    linkedDeckId: deckId,
    color: '#8b5cf6',
  };

  const edges: MindEdge[] = [
    { id: 'edge-1', source: 'node-quantum', target: 'node-wavefunction', label: 'describes' },
    { id: 'edge-2', source: 'node-quantum', target: 'node-schrodinger', label: 'governed by' },
    { id: 'edge-3', source: 'node-quantum', target: 'node-uncertainty', label: 'limits' },
    { id: 'edge-4', source: 'node-wavefunction', target: 'node-schrodinger', label: 'evolves via' },
  ];

  // 4. Sample 5-card Spaced Repetition Deck
  const sampleDeck: Deck = {
    id: deckId,
    title: 'Calculus & Linear Algebra',
    description: 'Essential theorems, derivatives, integrals, and matrix transformations.',
    createdAt: now,
  };

  const sampleCards: Flashcard[] = [
    {
      id: 'card-1',
      deckId: deckId,
      front: 'What is the derivative of $f(x) = \\ln(x)$ with respect to $x$?',
      back: '$$\\frac{d}{dx}\\ln(x) = \\frac{1}{x} \\quad (x > 0)$$',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000, // Due immediately
    },
    {
      id: 'card-2',
      deckId: deckId,
      front: 'State the Cauchy-Schwarz Inequality for inner products in a real vector space.',
      back: '$$|\\langle \\mathbf{u}, \\mathbf{v} \\rangle|^2 \\le \\langle \\mathbf{u}, \\mathbf{u} \\rangle \\cdot \\langle \\mathbf{v}, \\mathbf{v} \\rangle$$',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
    {
      id: 'card-3',
      deckId: deckId,
      front: 'What condition makes a square matrix $A$ invertible in terms of its determinant?',
      back: '$$\\det(A) \\ne 0$$ \nEquivalently, all eigenvalues $\\lambda_i \\ne 0$.',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
    {
      id: 'card-4',
      deckId: deckId,
      front: 'Evaluate the definite Gaussian integral $\\int_{-\\infty}^{\\infty} e^{-x^2} dx$.',
      back: '$$\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}$$',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
    {
      id: 'card-5',
      deckId: deckId,
      front: 'What does the Rank-Nullity Theorem state for linear transformation $T: V \\to W$?',
      back: '$$\\text{dim}(\\text{Ker}(T)) + \\text{dim}(\\text{Im}(T)) = \\text{dim}(V)$$',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
  ];

  // 5. Sample Feynman Session
  const sampleFeynman: FeynmanSession = {
    id: 'feynman-doppler',
    conceptName: 'The Doppler Effect',
    linkedNoteId: noteId,
    explanation: 'When a moving ambulance comes toward you with its siren on, sound waves get compressed in front of it, meaning more waves hit your ears every second, so the pitch sounds higher. As it drives away, the waves stretch out behind it, fewer reach your ears per second, and the pitch drops.',
    gapNotes: [
      'Need to clarify how this applies to light waves (Redshift and Blueshift in astronomy).',
      'Double-check whether relativistic Doppler effects require Lorentz transformation equations.',
    ],
    confusionPoints: [
      'Observer moving toward stationary source vs source moving toward stationary observer formula differences.',
      'Sound wave shock front formation (Mach cone / sonic boom).',
    ],
    simplifiedSummary: 'Waves bundle up ahead of a moving source (higher frequency) and spread out behind it (lower frequency). The observed frequency shifts based on relative velocity.',
    status: 'reviewed',
    createdAt: now,
    updatedAt: now,
  };

  // 6. 4 Kanban Tasks across columns
  const sampleTasks: Task[] = [
    {
      id: 'task-1',
      title: "Review Maxwell's Equations",
      description: 'Derive the speed of light $c = 1 / \\sqrt{\\mu_0 \\varepsilon_0}$ from wave equations.',
      status: 'Backlog',
      priority: 'High',
      subject: 'Physics',
      dueDate: '2026-11-22',
      order: 0,
      createdAt: now,
    },
    {
      id: 'task-2',
      title: 'Derive Taylor Series Approximations',
      description: 'Expand $\\sin(x)$, $\\cos(x)$, and $e^x$ around $x=0$ up to order 5.',
      status: "Today's Focus",
      priority: 'High',
      subject: 'Calculus',
      dueDate: '2026-11-19',
      order: 0,
      createdAt: now,
    },
    {
      id: 'task-3',
      title: 'Practice SM-2 Flashcards',
      description: 'Review 5 pending cards in Linear Algebra & Calculus deck.',
      status: 'In Progress',
      priority: 'Medium',
      subject: 'Spaced Repetition',
      dueDate: '2026-11-18',
      order: 0,
      createdAt: now,
    },
    {
      id: 'task-4',
      title: 'Explain Entropy to a 5-Year-Old',
      description: 'Completed in Feynman Studio with analogies of messy toy boxes.',
      status: 'Mastered',
      priority: 'Low',
      subject: 'Thermodynamics',
      dueDate: '2026-11-15',
      order: 0,
      createdAt: now,
    },
  ];

  await db.transaction('rw', [
    db.folders,
    db.notes,
    db.mindNodes,
    db.mindEdges,
    db.decks,
    db.cards,
    db.feynmanSessions,
    db.tasks,
  ], async () => {
    await db.folders.add(sampleFolder);
    await db.notes.add(sampleNote);
    await db.mindNodes.bulkAdd([node1, node2, node3, node4]);
    await db.mindEdges.bulkAdd(edges);
    await db.decks.add(sampleDeck);
    await db.cards.bulkAdd(sampleCards);
    await db.feynmanSessions.add(sampleFeynman);
    await db.tasks.bulkAdd(sampleTasks);
  });
}
