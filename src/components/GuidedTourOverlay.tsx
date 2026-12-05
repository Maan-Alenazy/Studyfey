import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  ChevronRight,
  ChevronLeft,
  X,
  PenTool,
  Lasso,
  Columns,
  Brain,
  BookOpen,
  Layers,
  GraduationCap,
  CheckCircle2,
  Languages,
} from 'lucide-react';
import type { WorkspaceTab } from '../types';

export const TOUR_STORAGE_KEY = 'studyfey_tour_v1_done';
const TOUR_LANG_KEY = 'studyfey_tour_lang';

type TourLang = 'en' | 'ar';
type PlacementSide = 'top' | 'bottom' | 'left' | 'right';

interface TourStepConfig {
  id: string;
  target?: string;
  workspaceTab?: WorkspaceTab;
  editorMode?: 'stylus' | 'split';
  preferredPlacement?: PlacementSide;
  icon: React.FC<{ className?: string }>;
  en: {
    badge: string;
    title: string;
    description: string;
  };
  ar: {
    badge: string;
    title: string;
    description: string;
  };
}

const TOUR_STEPS: TourStepConfig[] = [
  {
    id: 'welcome',
    icon: Sparkles,
    en: {
      badge: 'The Vault & Stylus Studio',
      title: 'Welcome to StudyFey ✨',
      description:
        "Welcome to StudyFey ✨ — The Vault & Stylus Studio. Let's take a quick 40-second tour of how your stylus notes, mind graph, PDF reader, flashcards, and Feynman studio connect offline.",
    },
    ar: {
      badge: 'الخزنة واستوديو القلم الذكي',
      title: 'أهلاً بك في StudyFey ✨',
      description:
        'أهلاً بك في StudyFey ✨ — الخزنة واستوديو القلم الذكي. دعنا نأخذ جولة سريعة لمدة 40 ثانية لنرى كيف تترابط ملاحظاتك اليدوية، وخريطة المفاهيم، وقارئ الكتب، والبطاقات التعليمية، واستوديو فاينمان بدون إنترنت.',
    },
  },
  {
    id: 'stylus-toolbar',
    target: 'stylus-toolbar',
    workspaceTab: 'files',
    editorMode: 'stylus',
    preferredPlacement: 'bottom',
    icon: PenTool,
    en: {
      badge: 'Stylus Studio',
      title: 'Stylus Canvas & Precision Tools',
      description:
        'Write naturally with Ballpoint, Fountain, or Pencil, switch between Stroke & Precision Erasers, or use Study Tape to cover answers and test yourself right on the page.',
    },
    ar: {
      badge: 'استوديو القلم',
      title: 'لوحة القلم وأدوات الدقة',
      description:
        'اكتب بسلاسة بقلم الحبر أو الريشة أو الرصاص، وبدّل بين الممحاة الكاملة وممحاة الدقة، أو استخدم شريط الدراسة لإخفاء الإجابات واختبار نفسك مباشرة على الصفحة.',
    },
  },
  {
    id: 'tool-lasso',
    target: 'tool-lasso',
    workspaceTab: 'files',
    editorMode: 'stylus',
    preferredPlacement: 'bottom',
    icon: Lasso,
    en: {
      badge: 'Visual Active Recall',
      title: 'Lasso-to-Flashcard',
      description:
        "Circle any handwritten diagram, formula, or sketch with the Lasso tool and tap 'Make Flashcard' to turn it straight into an image-backed card.",
    },
    ar: {
      badge: 'الاستدعاء البصري النشط',
      title: 'تحويل التحديد الحر إلى بطاقة',
      description:
        'ارسم دائرة حول أي رسم بياني أو معادلة أو مخطط يدوي باستخدام أداة التحديد الحر (Lasso) واضغط «Make Flashcard» لتحويله فوراً إلى بطاقة تعليمية مدعومة بالصورة.',
    },
  },
  {
    id: 'mode-split',
    target: 'mode-split',
    workspaceTab: 'files',
    editorMode: 'split',
    preferredPlacement: 'bottom',
    icon: Columns,
    en: {
      badge: 'Hybrid Workspace',
      title: 'Hybrid Text & Split Mode',
      description:
        'Switch to Note or Split view to type rich text, [[WikiLinks]], LaTeX math, or /slash blocks alongside your handwriting.',
    },
    ar: {
      badge: 'مساحة عمل هجينة',
      title: 'الوضع المقسّم والنص الغني',
      description:
        'انتقل إلى عرض الملاحظة أو العرض المقسّم لكتابة النصوص المنسقة، والروابط [[WikiLinks]]، ومعادلات LaTeX، وأوامر / السريعة بجانب خط يدك.',
    },
  },
  {
    id: 'nav-graph',
    target: 'nav-graph',
    workspaceTab: 'mind',
    preferredPlacement: 'right',
    icon: Brain,
    en: {
      badge: 'Knowledge Network',
      title: 'Mind Concept Graph',
      description:
        'Visualize how all your concepts connect, track mastery levels (Unknown, Reviewing, Mastered), and jump straight between linked notes and decks.',
    },
    ar: {
      badge: 'شبكة المعرفة',
      title: 'خريطة المفاهيم الذهنية',
      description:
        'شاهد كيف تترابط جميع مفاهيمك، وتتبع مستويات الإتقان (غير معروف، قيد المراجعة، متقن)، وانتقل مباشرة بين الملاحظات ومجموعات البطاقات المرتبطة.',
    },
  },
  {
    id: 'nav-books',
    target: 'nav-books',
    workspaceTab: 'books',
    preferredPlacement: 'right',
    icon: BookOpen,
    en: {
      badge: 'Digital Reader Hub',
      title: 'Digital Textbook Reader',
      description:
        'Read PDFs and textbooks with a live side-panel to highlight excerpts and turn formulas or definitions directly into FSRS flashcards.',
    },
    ar: {
      badge: 'مركز القراءة الرقمي',
      title: 'قارئ الكتب والملفات الدراسية',
      description:
        'اقرأ ملفات PDF والكتب الدراسية مع لوحة جانبية فورية لتظليل المقتطفات وتحويل القوانين والتعريفات مباشرة إلى بطاقات FSRS.',
    },
  },
  {
    id: 'nav-cards',
    target: 'nav-cards',
    workspaceTab: 'cards',
    preferredPlacement: 'right',
    icon: Layers,
    en: {
      badge: 'Memory Engine',
      title: 'FSRS Spaced Repetition & Tasks',
      description:
        'Review your decks with FSRS spaced repetition, cram mode, and a 7-day workload forecast—plus manage daily study tasks on the Kanban board.',
    },
    ar: {
      badge: 'محرك الذاكرة',
      title: 'التكرار المتباعد FSRS والمهام',
      description:
        'راجع مجموعاتك بخوارزمية FSRS للتكرار المتباعد ووضع المراجعة المكثفة وتوقعات 7 أيام—مع إدارة مهامك الدراسية اليومية عبر لوحة المهام.',
    },
  },
  {
    id: 'nav-feynman',
    target: 'nav-feynman',
    workspaceTab: 'feynman',
    preferredPlacement: 'right',
    icon: GraduationCap,
    en: {
      badge: 'Deep Mastery',
      title: 'Feynman Studio & AI Companion',
      description:
        "Teach a concept in your own words (including 'Explain Like I'm a 5-Year-Old'), spot knowledge gaps, and convert weak points into flashcards.",
    },
    ar: {
      badge: 'الفهم العميق',
      title: 'استوديو فاينمان والرفيق الذكي',
      description:
        'اشرح أي مفهوم بأسلوبك الخاص (بما في ذلك «اشرحه كأن عمري 5 سنوات»)، واكتشف فجوات الفهم، وحوّل نقاط الضعف مباشرة إلى بطاقات للمراجعة.',
    },
  },
];

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
  right: number;
  bottom: number;
}

interface ArrowGeometry {
  startX: number;
  startY: number;
  ctrlX: number;
  ctrlY: number;
  endX: number;
  endY: number;
  headPoints: string;
}

function findVisibleTourElement(tourId: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>(`[data-tour="${tourId}"]`)
  );
  for (const el of candidates) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      return el;
    }
  }
  return null;
}

function computeArrowGeometry(
  card: RectBox,
  target: RectBox,
  side: PlacementSide
): ArrowGeometry {
  const gapCard = 6;
  const gapTarget = 12;

  const targetCx = target.left + target.width / 2;
  const targetCy = target.top + target.height / 2;
  const cardCx = card.left + card.width / 2;
  const cardCy = card.top + card.height / 2;

  let startX = cardCx;
  let startY = cardCy;
  let endX = targetCx;
  let endY = targetCy;

  if (side === 'bottom') {
    startX = Math.min(Math.max(targetCx, card.left + 32), card.right - 32);
    startY = card.top - gapCard;
    endX = Math.min(Math.max(startX, target.left + 12), target.right - 12);
    endY = target.bottom + gapTarget;
  } else if (side === 'top') {
    startX = Math.min(Math.max(targetCx, card.left + 32), card.right - 32);
    startY = card.bottom + gapCard;
    endX = Math.min(Math.max(startX, target.left + 12), target.right - 12);
    endY = target.top - gapTarget;
  } else if (side === 'right') {
    startX = card.left - gapCard;
    startY = Math.min(Math.max(targetCy, card.top + 32), card.bottom - 32);
    endX = target.right + gapTarget;
    endY = Math.min(Math.max(startY, target.top + 10), target.bottom - 10);
  } else {
    startX = card.right + gapCard;
    startY = Math.min(Math.max(targetCy, card.top + 32), card.bottom - 32);
    endX = target.left - gapTarget;
    endY = Math.min(Math.max(startY, target.top + 10), target.bottom - 10);
  }

  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy) || 1;
  const curveAmount = Math.min(34, Math.max(14, dist * 0.22));
  const midX = (startX + endX) / 2;
  const midY = (startY + endY) / 2;

  // Perpendicular normal for an expressive curved pointer arc
  const nx = -dy / dist;
  const ny = dx / dist;
  const sign = side === 'right' || side === 'top' ? -1 : 1;
  const ctrlX = midX + nx * curveAmount * sign;
  const ctrlY = midY + ny * curveAmount * sign;

  // Tangent at t=1 for quadratic Bézier points from control point -> end point
  const angle = Math.atan2(endY - ctrlY, endX - ctrlX);
  const headLen = 13;
  const spread = Math.PI / 6.2;

  const p1x = endX;
  const p1y = endY;
  const p2x = endX - headLen * Math.cos(angle - spread);
  const p2y = endY - headLen * Math.sin(angle - spread);
  const p3x = endX - headLen * Math.cos(angle + spread);
  const p3y = endY - headLen * Math.sin(angle + spread);

  return {
    startX,
    startY,
    ctrlX,
    ctrlY,
    endX,
    endY,
    headPoints: `${p1x.toFixed(1)},${p1y.toFixed(1)} ${p2x.toFixed(1)},${p2y.toFixed(1)} ${p3x.toFixed(1)},${p3y.toFixed(1)}`,
  };
}

export interface GuidedTourOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectTab: (tab: WorkspaceTab) => void;
  onEnsureNoteForTour: () => Promise<void>;
}

export const GuidedTourOverlay: React.FC<GuidedTourOverlayProps> = ({
  isOpen,
  onClose,
  onSelectTab,
  onEnsureNoteForTour,
}) => {
  const [stepIndex, setStepIndex] = useState(0);
  const [lang, setLang] = useState<TourLang>(() => {
    if (typeof window === 'undefined') return 'en';
    const saved = localStorage.getItem(TOUR_LANG_KEY);
    if (saved === 'ar' || saved === 'en') return saved;
    if (document.documentElement.dir === 'rtl') return 'ar';
    return 'en';
  });

  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1024,
    height: typeof window !== 'undefined' ? window.innerHeight : 768,
  }));
  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [cardDims, setCardDims] = useState<{ width: number; height: number }>({
    width: 344,
    height: 230,
  });
  const cardRef = useRef<HTMLDivElement | null>(null);

  const currentStep = TOUR_STEPS[stepIndex] ?? TOUR_STEPS[0];
  const isRtl = lang === 'ar';
  const copy = currentStep[lang];
  const StepIcon = currentStep.icon;

  // Reset to Step 1 every time the tour opens
  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
    }
  }, [isOpen]);

  const toggleLanguage = () => {
    setLang((prev) => {
      const next: TourLang = prev === 'en' ? 'ar' : 'en';
      try {
        localStorage.setItem(TOUR_LANG_KEY, next);
      } catch {
        // ignore storage restrictions
      }
      return next;
    });
  };

  const finishTour = useCallback(() => {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, 'true');
    } catch {
      // ignore storage restrictions
    }
    onClose();
  }, [onClose]);

  const goNext = useCallback(() => {
    if (stepIndex >= TOUR_STEPS.length - 1) {
      finishTour();
    } else {
      setStepIndex((i) => Math.min(TOUR_STEPS.length - 1, i + 1));
    }
  }, [stepIndex, finishTour]);

  const goPrev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  // Auto-switch workspace tab & FilesWorkspace editor mode as user advances
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const prepareStepWorkspace = async () => {
      if (currentStep.workspaceTab === 'files') {
        await onEnsureNoteForTour();
        if (cancelled) return;
        onSelectTab('files');
        if (currentStep.editorMode) {
          const dispatchMode = () => {
            window.dispatchEvent(
              new CustomEvent('studyfey:tour-set-mode', {
                detail: { mode: currentStep.editorMode },
              })
            );
          };
          dispatchMode();
          window.setTimeout(() => {
            if (!cancelled) dispatchMode();
          }, 120);
          window.setTimeout(() => {
            if (!cancelled) dispatchMode();
          }, 320);
        }
      } else if (currentStep.workspaceTab) {
        onSelectTab(currentStep.workspaceTab);
      }
    };

    void prepareStepWorkspace();
    return () => {
      cancelled = true;
    };
  }, [isOpen, stepIndex, currentStep.workspaceTab, currentStep.editorMode, onSelectTab, onEnsureNoteForTour]);

  // Measure active target element with retries while workspaces transition
  useEffect(() => {
    if (!isOpen) {
      setTargetRect(null);
      return;
    }

    if (!currentStep.target) {
      setTargetRect(null);
      return;
    }

    const tourId = currentStep.target;
    let scrolledOnce = false;

    const measure = () => {
      const el = findVisibleTourElement(tourId);
      if (!el) {
        setTargetRect(null);
        return false;
      }

      const raw = el.getBoundingClientRect();
      // If target is clipped horizontally inside a scrollable toolbar on phones, gently scroll it into view once
      if (!scrolledOnce && (raw.right > window.innerWidth - 8 || raw.left < 8)) {
        scrolledOnce = true;
        try {
          el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
        } catch {
          // ignore
        }
      }

      const pad = 6;
      const top = Math.max(4, raw.top - pad);
      const left = Math.max(4, raw.left - pad);
      const right = Math.min(window.innerWidth - 4, raw.right + pad);
      const bottom = Math.min(window.innerHeight - 4, raw.bottom + pad);
      setTargetRect({
        top,
        left,
        right,
        bottom,
        width: Math.max(16, right - left),
        height: Math.max(16, bottom - top),
      });
      return true;
    };

    measure();
    const retryDelays = [60, 140, 260, 420, 650, 950];
    const timers = retryDelays.map((ms) => window.setTimeout(measure, ms));

    const handleLayoutShift = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      measure();
    };

    window.addEventListener('resize', handleLayoutShift);
    window.addEventListener('scroll', handleLayoutShift, true);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener('resize', handleLayoutShift);
      window.removeEventListener('scroll', handleLayoutShift, true);
    };
  }, [isOpen, stepIndex, currentStep.target]);

  // Measure rendered floating card height/width for accurate non-clipping placement + arrow anchor
  useLayoutEffect(() => {
    if (!isOpen || !cardRef.current) return;
    const rect = cardRef.current.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setCardDims((prev) =>
        Math.abs(prev.width - rect.width) > 2 || Math.abs(prev.height - rect.height) > 2
          ? { width: rect.width, height: rect.height }
          : prev
      );
    }
  }, [isOpen, stepIndex, lang, viewport.width, viewport.height, targetRect]);

  // Keyboard navigation (Escape, ArrowRight/Enter, ArrowLeft)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finishTour();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (isRtl && e.key === 'ArrowRight') {
          goPrev();
        } else {
          goNext();
        }
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (isRtl) {
          goNext();
        } else {
          goPrev();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, isRtl, finishTour, goNext, goPrev]);

  // Dynamically position the floating explanation card so it never clips off tablet or phone screens
  const layout = useMemo(() => {
    const margin = 16;
    const arrowGap = 44;
    const vw = viewport.width;
    const vh = viewport.height;
    const cardW = Math.min(352, vw - margin * 2);
    const cardH = Math.min(cardDims.height || 235, vh - margin * 2);

    if (!targetRect) {
      const left = Math.max(margin, (vw - cardW) / 2);
      const top = Math.max(margin, (vh - cardH) / 2);
      return {
        side: 'bottom' as PlacementSide,
        cardBox: {
          left,
          top,
          width: cardW,
          height: cardH,
          right: left + cardW,
          bottom: top + cardH,
        },
        arrow: null as ArrowGeometry | null,
      };
    }

    const spaceTop = targetRect.top - margin;
    const spaceBottom = vh - targetRect.bottom - margin;
    const spaceLeft = targetRect.left - margin;
    const spaceRight = vw - targetRect.right - margin;

    const fits: Record<PlacementSide, boolean> = {
      bottom: spaceBottom >= cardH + arrowGap,
      top: spaceTop >= cardH + arrowGap,
      right: spaceRight >= cardW + arrowGap,
      left: spaceLeft >= cardW + arrowGap,
    };

    const preferred = currentStep.preferredPlacement ?? 'bottom';
    const order: PlacementSide[] =
      preferred === 'right'
        ? ['right', 'top', 'bottom', 'left']
        : preferred === 'left'
          ? ['left', 'top', 'bottom', 'right']
          : preferred === 'top'
            ? ['top', 'bottom', 'right', 'left']
            : ['bottom', 'top', 'right', 'left'];

    let chosenSide: PlacementSide =
      order.find((s) => fits[s]) ??
      ((['bottom', 'top', 'right', 'left'] as PlacementSide[]).sort((a, b) => {
        const score = {
          bottom: spaceBottom,
          top: spaceTop,
          right: spaceRight,
          left: spaceLeft,
        };
        return score[b] - score[a];
      })[0] || 'bottom');

    // On narrow phones when targeting bottom nav bar, always place card above it
    if (targetRect.top > vh * 0.72 && spaceTop > spaceBottom) {
      chosenSide = 'top';
    }

    let left = margin;
    let top = margin;

    const targetCx = targetRect.left + targetRect.width / 2;
    const targetCy = targetRect.top + targetRect.height / 2;

    if (chosenSide === 'bottom') {
      top = targetRect.bottom + arrowGap;
      left = targetCx - cardW / 2;
    } else if (chosenSide === 'top') {
      top = targetRect.top - arrowGap - cardH;
      left = targetCx - cardW / 2;
    } else if (chosenSide === 'right') {
      left = targetRect.right + arrowGap;
      top = targetCy - cardH / 2;
    } else {
      left = targetRect.left - arrowGap - cardW;
      top = targetCy - cardH / 2;
    }

    // Clamp cleanly inside viewport safe bounds
    left = Math.max(margin, Math.min(vw - cardW - margin, left));
    top = Math.max(margin, Math.min(vh - cardH - margin, top));

    const cardBox: RectBox = {
      left,
      top,
      width: cardW,
      height: cardH,
      right: left + cardW,
      bottom: top + cardH,
    };

    const arrow = computeArrowGeometry(cardBox, targetRect, chosenSide);
    return { side: chosenSide, cardBox, arrow };
  }, [viewport.width, viewport.height, targetRect, cardDims.height, currentStep.preferredPlacement]);

  if (!isOpen) return null;

  const isWelcomeStep = stepIndex === 0;
  const isLastStep = stepIndex === TOUR_STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-[130] select-none"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
    >
      {/* Inline keyframe animations for the curved arrow flow & spotlight beacon */}
      <style>{`
        @keyframes studyfeyTourDash {
          from { stroke-dashoffset: 32; }
          to { stroke-dashoffset: 0; }
        }
        @keyframes studyfeyTourPulseRing {
          0%, 100% {
            box-shadow: 0 0 0 3px rgba(34, 211, 238, 0.32), 0 0 26px rgba(34, 211, 238, 0.62);
          }
          50% {
            box-shadow: 0 0 0 7px rgba(34, 211, 238, 0.14), 0 0 36px rgba(99, 102, 241, 0.72);
          }
        }
        .studyfey-tour-arrow-dash {
          stroke-dasharray: 10 6;
          animation: studyfeyTourDash 0.85s linear infinite;
        }
        .studyfey-tour-ring {
          animation: studyfeyTourPulseRing 1.9s ease-in-out infinite;
        }
      `}</style>

      {/* Backdrop Dimming Layer with Sharp Unblurred Spotlight Cutout */}
      {targetRect ? (
        <>
          {/* Top curtain */}
          <div
            className="fixed left-0 right-0 top-0 bg-black/65 backdrop-blur-[1px] transition-all duration-300"
            style={{ height: `${Math.max(0, targetRect.top)}px` }}
          />
          {/* Bottom curtain */}
          <div
            className="fixed left-0 right-0 bottom-0 bg-black/65 backdrop-blur-[1px] transition-all duration-300"
            style={{ top: `${Math.max(0, targetRect.bottom)}px` }}
          />
          {/* Left curtain */}
          <div
            className="fixed left-0 bg-black/65 backdrop-blur-[1px] transition-all duration-300"
            style={{
              top: `${Math.max(0, targetRect.top)}px`,
              height: `${Math.max(0, targetRect.height)}px`,
              width: `${Math.max(0, targetRect.left)}px`,
            }}
          />
          {/* Right curtain */}
          <div
            className="fixed right-0 bg-black/65 backdrop-blur-[1px] transition-all duration-300"
            style={{
              top: `${Math.max(0, targetRect.top)}px`,
              height: `${Math.max(0, targetRect.height)}px`,
              left: `${Math.max(0, targetRect.right)}px`,
            }}
          />

          {/* Glowing Highlight Ring around Spotlight Cutout */}
          <div
            className="fixed pointer-events-none rounded-xl border-2 border-cyan-400 studyfey-tour-ring transition-all duration-300"
            style={{
              top: `${targetRect.top}px`,
              left: `${targetRect.left}px`,
              width: `${targetRect.width}px`,
              height: `${targetRect.height}px`,
            }}
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-black/65 backdrop-blur-[2px] transition-opacity duration-300" />
      )}

      {/* Animated Curved SVG Pointing Arrow */}
      {targetRect && layout.arrow && (
        <svg
          className="fixed inset-0 w-full h-full pointer-events-none z-[131]"
          width={viewport.width}
          height={viewport.height}
          viewBox={`0 0 ${viewport.width} ${viewport.height}`}
          aria-hidden="true"
        >
          <defs>
            <filter id="studyfey-tour-glow" x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
          </defs>

          {/* Soft glow trail */}
          <path
            d={`M ${layout.arrow.startX.toFixed(1)} ${layout.arrow.startY.toFixed(1)} Q ${layout.arrow.ctrlX.toFixed(1)} ${layout.arrow.ctrlY.toFixed(1)} ${layout.arrow.endX.toFixed(1)} ${layout.arrow.endY.toFixed(1)}`}
            fill="none"
            stroke="rgba(34, 211, 238, 0.38)"
            strokeWidth={7}
            strokeLinecap="round"
          />

          {/* Animated flowing curved shaft */}
          <path
            d={`M ${layout.arrow.startX.toFixed(1)} ${layout.arrow.startY.toFixed(1)} Q ${layout.arrow.ctrlX.toFixed(1)} ${layout.arrow.ctrlY.toFixed(1)} ${layout.arrow.endX.toFixed(1)} ${layout.arrow.endY.toFixed(1)}`}
            fill="none"
            stroke="#22d3ee"
            strokeWidth={3}
            strokeLinecap="round"
            filter="url(#studyfey-tour-glow)"
            className="studyfey-tour-arrow-dash"
          />

          {/* Anchor dot on card edge */}
          <circle
            cx={layout.arrow.startX}
            cy={layout.arrow.startY}
            r={4}
            fill="#06b6d4"
            stroke="#ecfeff"
            strokeWidth={1.5}
          />

          {/* Crisp high-contrast arrowhead pointing directly to highlighted element */}
          <polygon
            points={layout.arrow.headPoints}
            fill="#67e8f9"
            stroke="#083344"
            strokeWidth={1.2}
            strokeLinejoin="round"
            filter="url(#studyfey-tour-glow)"
          />
        </svg>
      )}

      {/* Welcome Cutscene Modal (Step 1) OR Floating Spotlight Explanation Card (Steps 2-8) */}
      {isWelcomeStep ? (
        <div className="fixed inset-0 z-[132] flex items-center justify-center p-4">
          <div
            dir={isRtl ? 'rtl' : 'ltr'}
            className="w-full max-w-lg rounded-3xl bg-oled-panel border border-brand-500/40 shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden animate-in fade-in zoom-in-95 duration-200"
          >
            {/* Top gradient accent bar */}
            <div className="h-1.5 w-full bg-gradient-to-r from-cyan-400 via-brand-500 to-accent-500" />

            <div className="p-6 sm:p-7 space-y-5">
              {/* Top utility row: Badge + EN/AR Toggle + Close */}
              <div className="flex items-center justify-between gap-2">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[11px] font-bold tracking-wide">
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>{copy.badge}</span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleLanguage}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-oled-card border border-oled-border hover:border-cyan-500/50 text-[11px] font-semibold text-zinc-200 transition"
                    title="Switch Tour Language (English / العربية)"
                  >
                    <Languages className="w-3.5 h-3.5 text-cyan-400" />
                    <span>{lang === 'en' ? 'العربية' : 'EN'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={finishTour}
                    className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                    aria-label={isRtl ? 'إغلاق الجولة' : 'Skip tour'}
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Hero emblem + Title + Description */}
              <div className="flex items-start gap-4">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-brand-500 via-accent-500 to-cyan-400 p-[2px] shadow-lg shadow-cyan-500/20 flex-shrink-0">
                  <div className="w-full h-full rounded-[14px] bg-oled-bg flex items-center justify-center">
                    <span className="font-extrabold text-lg tracking-tight bg-gradient-to-r from-cyan-300 to-accent-300 bg-clip-text text-transparent">
                      SF
                    </span>
                  </div>
                </div>
                <div className="space-y-1.5 min-w-0">
                  <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                    {copy.title}
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                    {copy.description}
                  </p>
                </div>
              </div>

              {/* Connected offline ecosystem pills */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
                {[
                  { icon: PenTool, en: 'Stylus Notes', ar: 'ملاحظات القلم' },
                  { icon: Brain, en: 'Mind Graph', ar: 'خريطة المفاهيم' },
                  { icon: BookOpen, en: 'PDF Reader', ar: 'قارئ PDF' },
                  { icon: Layers, en: 'FSRS Cards', ar: 'بطاقات FSRS' },
                  { icon: GraduationCap, en: 'Feynman', ar: 'فاينمان' },
                ].map((pill) => {
                  const PillIcon = pill.icon;
                  return (
                    <div
                      key={pill.en}
                      className="flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-xl bg-oled-card border border-oled-border text-center"
                    >
                      <PillIcon className="w-4 h-4 text-cyan-400" />
                      <span className="text-[10px] font-semibold text-zinc-200 leading-tight">
                        {isRtl ? pill.ar : pill.en}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* CTA Footer */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-oled-border">
                <span className="text-[11px] text-oled-muted font-medium">
                  {isRtl ? '8 خطوات سريعة · 100% بدون إنترنت' : '8 interactive steps · 100% offline-first'}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={finishTour}
                    className="px-4 py-2.5 rounded-xl border border-oled-border bg-oled-card hover:bg-oled-hover text-xs font-semibold text-oled-muted hover:text-white transition min-h-[42px]"
                  >
                    {isRtl ? 'تخطي' : 'Skip'}
                  </button>
                  <button
                    type="button"
                    onClick={goNext}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-cyan-500 to-brand-500 hover:from-cyan-400 hover:to-brand-400 text-white text-xs font-bold shadow-lg shadow-cyan-500/25 transition min-h-[42px]"
                  >
                    <span>{isRtl ? 'ابدأ الجولة' : 'Start Tour'}</span>
                    {isRtl ? (
                      <ChevronLeft className="w-4 h-4" />
                    ) : (
                      <ChevronRight className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div
          ref={cardRef}
          dir={isRtl ? 'rtl' : 'ltr'}
          className="fixed z-[132] rounded-2xl bg-oled-panel/95 backdrop-blur-md border border-cyan-400/50 shadow-[0_20px_60px_rgba(0,0,0,0.75)] overflow-hidden transition-all duration-300"
          style={{
            top: `${layout.cardBox.top}px`,
            left: `${layout.cardBox.left}px`,
            width: `${layout.cardBox.width}px`,
            maxWidth: 'calc(100vw - 32px)',
          }}
        >
          {/* Progress stripe */}
          <div className="h-1 w-full bg-oled-card overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-cyan-400 to-brand-500 transition-all duration-300"
              style={{ width: `${((stepIndex + 1) / TOUR_STEPS.length) * 100}%` }}
            />
          </div>

          <div className="p-4 sm:p-5 space-y-3.5">
            {/* Step header */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 text-[10px] font-bold uppercase tracking-wider">
                <StepIcon className="w-3 h-3" />
                <span>{copy.badge}</span>
              </div>

              <div className="flex items-center gap-1.5">
                <span className="text-[11px] font-mono font-bold text-oled-muted">
                  {stepIndex + 1} / {TOUR_STEPS.length}
                </span>
                <button
                  type="button"
                  onClick={toggleLanguage}
                  className="px-2 py-0.5 rounded-md bg-oled-card border border-oled-border hover:border-cyan-500/50 text-[10px] font-semibold text-zinc-200 transition"
                  title="Switch language (EN / العربية)"
                >
                  {lang === 'en' ? 'AR' : 'EN'}
                </button>
                <button
                  type="button"
                  onClick={finishTour}
                  className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                  aria-label={isRtl ? 'إغلاق الجولة' : 'Close tour'}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Step Title & Explanation */}
            <div className="space-y-1.5">
              <h3 className="text-sm sm:text-base font-extrabold text-white leading-snug">
                {copy.title}
              </h3>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {copy.description}
              </p>
            </div>

            {/* Step Dots + Controls */}
            <div className="flex items-center justify-between gap-2 pt-2 border-t border-oled-border">
              <div className="flex items-center gap-1" aria-hidden="true">
                {TOUR_STEPS.map((st, idx) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setStepIndex(idx)}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === stepIndex
                        ? 'w-4 bg-cyan-400'
                        : idx < stepIndex
                          ? 'w-1.5 bg-cyan-500/60'
                          : 'w-1.5 bg-zinc-600'
                    }`}
                    title={`${idx + 1}. ${st[lang].title}`}
                  />
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={goPrev}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-oled-border bg-oled-card hover:bg-oled-hover text-[11px] font-semibold text-zinc-300 hover:text-white transition min-h-[36px]"
                >
                  {isRtl ? (
                    <ChevronRight className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronLeft className="w-3.5 h-3.5" />
                  )}
                  <span>{isRtl ? 'السابق' : 'Back'}</span>
                </button>

                <button
                  type="button"
                  onClick={goNext}
                  className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-[11px] font-extrabold shadow-md shadow-cyan-500/20 transition min-h-[36px]"
                >
                  {isLastStep ? (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{isRtl ? 'إنهاء الجولة' : 'Finish'}</span>
                    </>
                  ) : (
                    <>
                      <span>{isRtl ? 'التالي' : 'Next'}</span>
                      {isRtl ? (
                        <ChevronLeft className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
