import type { WorkspaceTab } from '../types';

export type FeyDialogueCategory =
  | 'encouragement'
  | 'feynman'
  | 'crunch'
  | 'wellness'
  | 'checkin';

export interface FeyDialogueEntry {
  id: string;
  category: FeyDialogueCategory;
  title: string;
  message: string;
  suggestedTab?: WorkspaceTab;
  suggestedActionLabel?: string;
}

export const FEY_CATEGORY_LABELS: Record<FeyDialogueCategory, string> = {
  encouragement: 'Study Encouragement',
  feynman: 'Feynman Recall',
  crunch: 'Exam Crunch',
  wellness: 'Rest & Hydration',
  checkin: 'Vault Check-In',
};

export const FEY_DIALOGUES: FeyDialogueEntry[] = [
  // Study Encouragement (12)
  {
    id: 'enc-1',
    category: 'encouragement',
    title: 'Small Reps Compound',
    message: 'Every messy first draft and missed flashcard is literally sculpting stronger neural pathways. Keep stacking tiny wins.',
  },
  {
    id: 'enc-2',
    category: 'encouragement',
    title: 'Struggle Means Learning',
    message: 'If a concept feels slightly uncomfortable right now, that is desirable difficulty doing its job. Stay with it for 5 more minutes.',
  },
  {
    id: 'enc-3',
    category: 'encouragement',
    title: 'Own Your Pace',
    message: 'Deep mastery beats frantic skimming every single time. One clear page understood beats ten chapters highlighted blindly.',
  },
  {
    id: 'enc-4',
    category: 'encouragement',
    title: 'Active Over Passive',
    message: 'Closing the textbook for 60 seconds and writing what you remember is worth half an hour of re-reading.',
  },
  {
    id: 'enc-5',
    category: 'encouragement',
    title: 'Momentum Builder',
    message: 'Move just one item from Not Started to Starting. Action creates motivation, not the other way around.',
    suggestedTab: 'tasks',
    suggestedActionLabel: 'Open Tasks',
  },
  {
    id: 'enc-6',
    category: 'encouragement',
    title: 'Stylus Flow',
    message: 'Writing equations and diagrams by hand forces your brain to slow down and encode structure. Let the pen lead.',
  },
  {
    id: 'enc-7',
    category: 'encouragement',
    title: 'Future You Thanks You',
    message: 'Ten minutes of spaced repetition today saves an hour of panic two nights before the exam.',
    suggestedTab: 'cards',
    suggestedActionLabel: 'Review Cards',
  },
  {
    id: 'enc-8',
    category: 'encouragement',
    title: 'Curiosity First',
    message: 'Ask "why would nature or math behave this way?" before memorizing the formula. Intuition carries the details.',
  },
  {
    id: 'enc-9',
    category: 'encouragement',
    title: 'Celebrate Progress',
    message: 'Look back at something that confused you two weeks ago. You have already climbed higher than you notice day-to-day.',
  },
  {
    id: 'enc-10',
    category: 'encouragement',
    title: 'Clean Slate Mindset',
    message: 'Missed a study block earlier? Zero guilt. Reset on the very next 25-minute sprint right here, right now.',
  },
  {
    id: 'enc-11',
    category: 'encouragement',
    title: 'Connect the Dots',
    message: 'Link your reading highlights straight into your Mind Graph—isolated facts fade, connected ideas stick.',
    suggestedTab: 'mind',
    suggestedActionLabel: 'Open Mind Graph',
  },
  {
    id: 'enc-12',
    category: 'encouragement',
    title: 'Quiet Confidence',
    message: 'Consistent, offline, distraction-free study sessions build the kind of calm confidence you can feel on test day.',
  },

  // Feynman Recall Reminders (12)
  {
    id: 'fey-1',
    category: 'feynman',
    title: 'The Jargon Trap',
    message: 'Notice whenever you lean on a big technical word. Replace it with plain everyday language—if it breaks, you found a real gap!',
    suggestedTab: 'feynman',
    suggestedActionLabel: 'Open Feynman Studio',
  },
  {
    id: 'fey-2',
    category: 'feynman',
    title: 'Teach a 12-Year-Old',
    message: 'Can you explain your hardest concept in 4 simple sentences with zero textbook phrasing? Try it in Feynman Studio.',
    suggestedTab: 'feynman',
    suggestedActionLabel: 'Test Yourself',
  },
  {
    id: 'fey-3',
    category: 'feynman',
    title: 'Hunt the Fuzzy Spots',
    message: 'Tagging a node as Fuzzy or Gap is a superpower—it aims your energy straight at the exact 10% holding back the other 90%.',
    suggestedTab: 'feynman',
    suggestedActionLabel: 'Inspect Gaps',
  },
  {
    id: 'fey-4',
    category: 'feynman',
    title: 'Draw the Mechanism',
    message: 'Words can hide hand-waving. Sketch the cause-and-effect arrows on the Feynman scratchpad to prove every step.',
    suggestedTab: 'feynman',
    suggestedActionLabel: 'Sketch Concept',
  },
  {
    id: 'fey-5',
    category: 'feynman',
    title: 'Name vs. Knowing',
    message: 'Knowing the name of a phenomenon is not knowing how it works. Ask: "What happens if I double or zero out this variable?"',
  },
  {
    id: 'fey-6',
    category: 'feynman',
    title: 'Turn Gaps into Cards',
    message: 'Every confusion point you uncover in Feynman Studio deserves a 1-click SM-2 flashcard so you never forget the fix.',
    suggestedTab: 'feynman',
    suggestedActionLabel: 'Go to Feynman',
  },
  {
    id: 'fey-7',
    category: 'feynman',
    title: 'Check Boundary Cases',
    message: 'Test your mental model at the extremes: at x = 0, at infinity, or when friction is zero. Edge cases expose hidden assumptions.',
  },
  {
    id: 'fey-8',
    category: 'feynman',
    title: 'Blank Page Challenge',
    message: 'Before peeking at your notes, dump everything you know onto a blank page. The struggle to retrieve locks the memory.',
  },
  {
    id: 'fey-9',
    category: 'feynman',
    title: 'Analogy Bridge',
    message: 'Anchor an abstract theorem to a physical analogy—water pipes for circuits, bouncing balls for waves, messy rooms for entropy.',
  },
  {
    id: 'fey-10',
    category: 'feynman',
    title: 'Spot the Hand-Wave',
    message: 'Whenever your explanation says "and somehow it leads to...", pause right there! That bridge is where mastery lives.',
  },
  {
    id: 'fey-11',
    category: 'feynman',
    title: 'Hide Tape Recall',
    message: 'Slap Hide Tape over key derivations in your notes and force yourself to derive the hidden step before peeking.',
    suggestedTab: 'files',
    suggestedActionLabel: 'Open Notebooks',
  },
  {
    id: 'fey-12',
    category: 'feynman',
    title: 'Teach Out Loud',
    message: 'Whisper or speak your Feynman summary aloud. Your ears catch logical leaps that silent reading glosses right over.',
  },

  // Exam Crunch Motivation (12)
  {
    id: 'cru-1',
    category: 'crunch',
    title: 'High-Yield Triage',
    message: 'In exam crunch, sort topics by weight x weakness. Clear red Gap items first before polishing things you already know cold.',
    suggestedTab: 'tasks',
    suggestedActionLabel: 'Prioritize Today',
  },
  {
    id: 'cru-2',
    category: 'crunch',
    title: 'Use Pre-Exam Cram Mode',
    message: 'Need rapid-fire drilling right before an exam? Flip on Pre-Exam Cram Mode in SM-2 Cards without messing up your saved intervals.',
    suggestedTab: 'cards',
    suggestedActionLabel: 'Open SM-2 Cards',
  },
  {
    id: 'cru-3',
    category: 'crunch',
    title: '25-Minute Laser Sprint',
    message: 'Do not stare at the whole mountain. Commit to one focused Pomodoro block on a single Task Group step, then reassess.',
  },
  {
    id: 'cru-4',
    category: 'crunch',
    title: 'Simulate Exam Conditions',
    message: 'Close reference tabs, set a strict timer, and solve one problem end-to-end from memory. Find mistakes now, not in the exam hall.',
  },
  {
    id: 'cru-5',
    category: 'crunch',
    title: 'Protect Sleep Tonight',
    message: 'Your hippocampus replays and cements today’s problem sets during deep sleep. Pulling an all-nighter trades away recall speed.',
  },
  {
    id: 'cru-6',
    category: 'crunch',
    title: 'Formula Sheet From Memory',
    message: 'Try reproducing your core equation sheet from scratch in 5 minutes. Every equation you blank on goes straight to Today’s list.',
  },
  {
    id: 'cru-7',
    category: 'crunch',
    title: 'Calm Beats Frantic',
    message: 'Take one slow 4-second inhale, 6-second exhale. Calm focus solves two-step derivations twice as fast as anxious rushing.',
  },
  {
    id: 'cru-8',
    category: 'crunch',
    title: 'Batch Your Weakest Cards',
    message: 'Clear your due SM-2 queue first so spaced repetition stays on your side throughout exam week.',
    suggestedTab: 'cards',
    suggestedActionLabel: 'Clear Due Queue',
  },
  {
    id: 'cru-9',
    category: 'crunch',
    title: 'Check Units & Sanity',
    message: 'On every physics or math practice problem, verify units and sign conventions at the end—fastest free points on any exam.',
  },
  {
    id: 'cru-10',
    category: 'crunch',
    title: 'Finish One Group',
    message: 'Pick one Task Group and knock out its remaining subtasks one by one. Watching that progress bar hit 100% feels unstoppable.',
    suggestedTab: 'tasks',
    suggestedActionLabel: 'View Task Groups',
  },
  {
    id: 'cru-11',
    category: 'crunch',
    title: 'Don’t Skip the Hard Problem',
    message: 'Avoidance is sneaky during crunch week. Spend 10 honest minutes wrestling the problem you keep postponing.',
  },
  {
    id: 'cru-12',
    category: 'crunch',
    title: 'You’ve Trained for This',
    message: 'Trust the reps you have logged in your notebooks, cards, and Feynman gaps. Step into the exam steady and sharp.',
  },

  // Rest & Hydration Nudges (12)
  {
    id: 'wel-1',
    category: 'wellness',
    title: 'Hydration Check',
    message: 'Even mild dehydration drops focus and working memory speed. Take 3 big sips of water right now—Fey is watching!',
  },
  {
    id: 'wel-2',
    category: 'wellness',
    title: '20-20-20 Eye Reset',
    message: 'Look away from your tablet screen at something 20 feet away for 20 seconds. Your eyes and focus will bounce right back.',
  },
  {
    id: 'wel-3',
    category: 'wellness',
    title: 'Drop Your Shoulders',
    message: 'Unclench your jaw, drop your shoulders away from your ears, and roll your neck gently. Tension steals mental bandwidth.',
  },
  {
    id: 'wel-4',
    category: 'wellness',
    title: 'Stylus Wrist Stretch',
    message: 'Been writing with the S-Pen for a while? Shake out your dominant hand and stretch your wrist flexors for 15 seconds.',
  },
  {
    id: 'wel-5',
    category: 'wellness',
    title: 'Stand & Circulate',
    message: 'Stand up for 60 seconds and walk around your desk. Fresh blood flow to the prefrontal cortex beats another cup of coffee.',
  },
  {
    id: 'wel-6',
    category: 'wellness',
    title: 'Diffuse Mode Break',
    message: 'Stuck on a proof? Step away for a 5-minute walk without your phone. Your brain’s diffuse network solves puzzles quietly in the background.',
  },
  {
    id: 'wel-7',
    category: 'wellness',
    title: 'Refuel Smart',
    message: 'Running on empty? Grab a steady snack—nuts, fruit, yogurt, or tea—so your glucose stays smooth instead of crashing.',
  },
  {
    id: 'wel-8',
    category: 'wellness',
    title: 'Posture Alignment',
    message: 'Prop your tablet at a comfortable writing angle instead of craning your neck straight down. Protect your cervical spine!',
  },
  {
    id: 'wel-9',
    category: 'wellness',
    title: 'Box Breathing Reset',
    message: 'Reset nervous-system noise in 30 seconds: inhale 4s, hold 4s, exhale 4s, hold 4s. Ready for the next focus sprint.',
  },
  {
    id: 'wel-10',
    category: 'wellness',
    title: 'Sunlight & Fresh Air',
    message: 'Crack a window or glance outside at natural daylight for a minute—it keeps your circadian rhythm anchored.',
  },
  {
    id: 'wel-11',
    category: 'wellness',
    title: 'Know When to Stop',
    message: 'Diminishing returns are real late at night. Wrap up cleanly, save your place, and come back razor-sharp tomorrow.',
  },
  {
    id: 'wel-12',
    category: 'wellness',
    title: 'Breathe Between Blocks',
    message: 'Give yourself a real 5-minute break between Pomodoros—no doomscrolling, just rest so your memory consolidates.',
  },
];

export function pickFeyDialogue(
  category: FeyDialogueCategory | 'any',
  lastId?: string
): FeyDialogueEntry {
  const pool =
    category === 'any'
      ? FEY_DIALOGUES
      : FEY_DIALOGUES.filter((d) => d.category === category);
  const candidates = pool.length > 1 && lastId ? pool.filter((d) => d.id !== lastId) : pool;
  const idx = Math.floor(Math.random() * candidates.length);
  return candidates[idx] || FEY_DIALOGUES[0];
}

export interface VaultCheckInStats {
  dueCards: number;
  openTasks: number;
  todayTasks: number;
  feynmanGaps: number;
  notesCount: number;
}

export function buildVaultCheckInDialogue(
  tab: WorkspaceTab,
  stats: VaultCheckInStats
): FeyDialogueEntry {
  const hour = new Date().getHours();
  const timeGreeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  if (stats.dueCards > 0 && tab !== 'cards') {
    return {
      id: `checkin-cards-${Date.now()}`,
      category: 'checkin',
      title: `${timeGreeting}! ${stats.dueCards} Card${stats.dueCards === 1 ? '' : 's'} Due`,
      message: `You have ${stats.dueCards} due SM-2 flashcard${stats.dueCards === 1 ? '' : 's'}, ${stats.openTasks} open task${stats.openTasks === 1 ? '' : 's'}, and ${stats.feynmanGaps} Feynman gap${stats.feynmanGaps === 1 ? '' : 's'} waiting.`,
      suggestedTab: 'cards',
      suggestedActionLabel: 'Review Due Cards',
    };
  }

  if (stats.feynmanGaps > 0 && tab !== 'feynman') {
    return {
      id: `checkin-fey-${Date.now()}`,
      category: 'checkin',
      title: `${stats.feynmanGaps} Feynman Gap${stats.feynmanGaps === 1 ? '' : 's'} Open`,
      message: `Your due flashcards are clear! Want to turn ${stats.feynmanGaps} fuzzy/gap Feynman topic${stats.feynmanGaps === 1 ? '' : 's'} into Green Clear mastery?`,
      suggestedTab: 'feynman',
      suggestedActionLabel: 'Clear a Gap',
    };
  }

  if (stats.todayTasks > 0 && tab !== 'tasks') {
    return {
      id: `checkin-tasks-${Date.now()}`,
      category: 'checkin',
      title: `${stats.todayTasks} Today Task${stats.todayTasks === 1 ? '' : 's'} Queued`,
      message: `${timeGreeting}! You have ${stats.todayTasks} active task${stats.todayTasks === 1 ? '' : 's'} scheduled for Today and ${stats.notesCount} notebook${stats.notesCount === 1 ? '' : 's'} in your vault.`,
      suggestedTab: 'tasks',
      suggestedActionLabel: 'Open Today Tasks',
    };
  }

  return {
    id: `checkin-allclear-${Date.now()}`,
    category: 'checkin',
    title: `${timeGreeting}! Vault Looking Sharp`,
    message: `You have ${stats.notesCount} notebook${stats.notesCount === 1 ? '' : 's'}, ${stats.openTasks} active task${stats.openTasks === 1 ? '' : 's'}, and zero overdue flashcards. Ideal time for deep Feynman writing!`,
    suggestedTab: tab === 'feynman' ? 'files' : 'feynman',
    suggestedActionLabel: tab === 'feynman' ? 'Open Notebooks' : 'Start Feynman Recall',
  };
}
