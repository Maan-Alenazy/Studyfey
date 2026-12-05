import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Plus,
  Calendar,
  Trash2,
  Edit2,
  X,
  Filter,
  FileText,
  Layers,
  ExternalLink,
  Folder as FolderIcon,
  FolderPlus,
  ChevronDown,
  ChevronRight,
  Clock,
  FolderKanban,
  Search,
  CheckCircle2,
  PanelLeftClose,
  PanelLeftOpen,
  Download,
} from 'lucide-react';
import {
  exportTasksAsCsv,
  exportTasksAsJson,
  exportTasksAsMarkdown,
} from '../utils/fileExport';
import { db } from '../db';
import type {
  Deck,
  Flashcard,
  Note,
  Task,
  TaskFolder,
  TaskFourStatus,
  TaskHorizon,
  TaskPriority,
  TaskSubtask,
} from '../types';
import { MarkdownWithMath } from '../utils/katex';
import {
  computeGroupStatusFromSubtasks,
  FOLDER_SWATCH_COLORS,
  normalizeTaskStatus,
  resolveTaskHorizon,
  TASK_FOUR_STATUSES,
  TASK_HORIZON_OPTIONS,
  TASK_HORIZON_TABS,
  TASK_STATUS_META,
  type TaskHorizonFilter,
} from '../utils/taskHelpers';

interface TasksWorkspaceProps {
  onNavigateToNote?: (noteId: string) => void;
  onNavigateToDeck?: (deckId: string) => void;
}

type FolderFilter = 'all' | 'unfiled' | string;

interface StatusSelectorProps {
  value: TaskFourStatus;
  onChange: (next: TaskFourStatus) => void;
  compact?: boolean;
  ariaLabel?: string;
}

const FourStateStatusSelector: React.FC<StatusSelectorProps> = ({
  value,
  onChange,
  compact = false,
  ariaLabel = 'Task status',
}) => {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      onClick={(e) => e.stopPropagation()}
      className={`inline-flex items-center rounded-xl border border-oled-border bg-oled-bg p-0.5 gap-0.5 ${
        compact ? '' : 'flex-wrap sm:flex-nowrap'
      }`}
    >
      {TASK_FOUR_STATUSES.map((st) => {
        const meta = TASK_STATUS_META[st];
        const active = value === st;
        return (
          <button
            key={st}
            type="button"
            onClick={() => onChange(st)}
            title={`Set status: ${meta.label}`}
            className={`inline-flex items-center gap-1.5 rounded-lg font-semibold transition border ${
              compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1 text-[11px]'
            } ${
              active
                ? meta.segmentActiveClass
                : 'border-transparent text-oled-muted hover:text-oled-text hover:bg-oled-hover'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full flex-shrink-0 ${
                active ? 'bg-white/95' : meta.dotClass
              }`}
            />
            <span>{meta.label}</span>
          </button>
        );
      })}
    </div>
  );
};

export const TasksWorkspace: React.FC<TasksWorkspaceProps> = ({
  onNavigateToNote,
  onNavigateToDeck,
}) => {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskFolders, setTaskFolders] = useState<TaskFolder[]>([]);
  const [notesList, setNotesList] = useState<Note[]>([]);
  const [decksList, setDecksList] = useState<Deck[]>([]);
  const [cardsList, setCardsList] = useState<Flashcard[]>([]);

  // Filters & Layout State
  const [selectedFolder, setSelectedFolder] = useState<FolderFilter>('all');
  const [horizonFilter, setHorizonFilter] = useState<TaskHorizonFilter>('all');
  const [filterSubject, setFilterSubject] = useState<string>('All');
  const [statusFilter, setStatusFilter] = useState<'All' | TaskFourStatus>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [hideFinished, setHideFinished] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640
  );
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [exportToast, setExportToast] = useState<string | null>(null);

  // Collapsed state per task group (default expanded)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  // Inline subtask draft text per group
  const [subtaskDrafts, setSubtaskDrafts] = useState<Record<string, string>>({});

  // Folder creation / rename state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderColor, setNewFolderColor] = useState(FOLDER_SWATCH_COLORS[0]);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameFolderText, setRenameFolderText] = useState('');

  // New / Edit Task or Task Group modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [modalIsGroup, setModalIsGroup] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDesc, setTaskDesc] = useState('');
  const [taskStatus, setTaskStatus] = useState<TaskFourStatus>('Not Started');
  const [taskHorizon, setTaskHorizon] = useState<TaskHorizon>('today');
  const [taskFolderId, setTaskFolderId] = useState<string>('');
  const [taskSubject, setTaskSubject] = useState('Physics');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('Medium');
  const [taskDueDate, setTaskDueDate] = useState('');
  const [taskLinkedNoteId, setTaskLinkedNoteId] = useState<string>('');
  const [taskLinkedDeckId, setTaskLinkedDeckId] = useState<string>('');
  const [modalSubtasks, setModalSubtasks] = useState<TaskSubtask[]>([]);
  const [modalSubtaskInput, setModalSubtaskInput] = useState('');

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      const [allTasks, allFolders, allNotes, allDecks, allCards] = await Promise.all([
        db.tasks.orderBy('order').toArray(),
        db.taskFolders.orderBy('createdAt').toArray(),
        db.notes.toArray(),
        db.decks.toArray(),
        db.cards.toArray(),
      ]);
      setTasks(allTasks);
      setTaskFolders(allFolders);
      setNotesList(allNotes);
      setDecksList(allDecks);
      setCardsList(allCards);
    } catch (err) {
      console.warn('Failed to load tasks workspace:', err);
    }
  };

  const getDeckDueCount = (deckId: string) => {
    const now = Date.now();
    return cardsList.filter((c) => c.deckId === deckId && c.dueDate <= now).length;
  };

  const folderIdSet = useMemo(() => new Set(taskFolders.map((f) => f.id)), [taskFolders]);

  const getEffectiveFolderId = (task: Task): string | null => {
    if (!task.folderId) return null;
    return folderIdSet.has(task.folderId) ? task.folderId : null;
  };

  // Folder CRUD
  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const folder: TaskFolder = {
      id: `tfolder-${Date.now()}`,
      name: trimmed,
      color: newFolderColor,
      createdAt: Date.now(),
    };
    await db.taskFolders.add(folder);
    setTaskFolders((prev) => [...prev, folder]);
    setSelectedFolder(folder.id);
    setNewFolderName('');
    setIsCreatingFolder(false);
  };

  const handleRenameFolder = async (folderId: string) => {
    const trimmed = renameFolderText.trim();
    if (!trimmed) {
      setRenamingFolderId(null);
      return;
    }
    await db.taskFolders.update(folderId, { name: trimmed });
    setTaskFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name: trimmed } : f))
    );
    setRenamingFolderId(null);
  };

  const handleDeleteFolder = async (folderId: string) => {
    // Move tasks inside folder back to Unfiled (null) cleanly so zero tasks are lost
    const affected = tasks.filter((t) => t.folderId === folderId);
    await Promise.all(affected.map((t) => db.tasks.update(t.id, { folderId: null })));
    await db.taskFolders.delete(folderId);
    setTasks((prev) =>
      prev.map((t) => (t.folderId === folderId ? { ...t, folderId: null } : t))
    );
    setTaskFolders((prev) => prev.filter((f) => f.id !== folderId));
    if (selectedFolder === folderId) {
      setSelectedFolder('all');
    }
  };

  // Task & Group Status Updates
  const handleUpdateTaskStatus = async (taskId: string, nextStatus: TaskFourStatus) => {
    const target = tasks.find((t) => t.id === taskId);
    if (!target) return;

    const isGroup = Boolean(target.isGroup);
    const updatedSubtasks =
      isGroup && Array.isArray(target.subtasks) && target.subtasks.length > 0
        ? target.subtasks.map((st) => ({ ...st, status: nextStatus }))
        : target.subtasks;

    const updates: Partial<Task> = {
      status: nextStatus,
      ...(updatedSubtasks ? { subtasks: updatedSubtasks } : {}),
    };

    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t)));
    await db.tasks.update(taskId, updates);
  };

  const handleUpdateSubtaskStatus = async (
    taskId: string,
    subtaskId: string,
    nextStatus: TaskFourStatus
  ) => {
    const parent = tasks.find((t) => t.id === taskId);
    if (!parent || !Array.isArray(parent.subtasks)) return;

    const nextSubtasks = parent.subtasks.map((st) =>
      st.id === subtaskId ? { ...st, status: nextStatus } : st
    );
    const currentParentStatus = normalizeTaskStatus(parent.status);
    const nextParentStatus = computeGroupStatusFromSubtasks(nextSubtasks, currentParentStatus);

    const updates: Partial<Task> = {
      subtasks: nextSubtasks,
      status: nextParentStatus,
    };

    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t)));
    await db.tasks.update(taskId, updates);
  };

  const handleAddInlineSubtask = async (taskId: string) => {
    const title = (subtaskDrafts[taskId] || '').trim();
    if (!title) return;
    const parent = tasks.find((t) => t.id === taskId);
    if (!parent) return;

    const newSubtask: TaskSubtask = {
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      status: 'Not Started',
      createdAt: Date.now(),
    };
    const nextSubtasks = [...(parent.subtasks || []), newSubtask];
    const currentParentStatus = normalizeTaskStatus(parent.status);
    const nextParentStatus = computeGroupStatusFromSubtasks(nextSubtasks, currentParentStatus);

    const updates: Partial<Task> = {
      isGroup: true,
      subtasks: nextSubtasks,
      status: nextParentStatus,
    };

    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t)));
    setSubtaskDrafts((prev) => ({ ...prev, [taskId]: '' }));
    setCollapsedGroups((prev) => ({ ...prev, [taskId]: false }));
    await db.tasks.update(taskId, updates);
  };

  const handleDeleteSubtask = async (taskId: string, subtaskId: string) => {
    const parent = tasks.find((t) => t.id === taskId);
    if (!parent || !Array.isArray(parent.subtasks)) return;

    const nextSubtasks = parent.subtasks.filter((st) => st.id !== subtaskId);
    const currentParentStatus = normalizeTaskStatus(parent.status);
    const nextParentStatus = computeGroupStatusFromSubtasks(nextSubtasks, currentParentStatus);

    const updates: Partial<Task> = {
      subtasks: nextSubtasks,
      status: nextParentStatus,
    };

    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, ...updates } : t)));
    await db.tasks.update(taskId, updates);
  };

  const handleChangeHorizon = async (taskId: string, horizon: TaskHorizon) => {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, horizon } : t)));
    await db.tasks.update(taskId, { horizon });
  };

  const handleChangeFolder = async (taskId: string, folderId: string | null) => {
    setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, folderId } : t)));
    await db.tasks.update(taskId, { folderId });
  };

  const handleConvertToGroup = async (task: Task) => {
    const updates: Partial<Task> = {
      isGroup: true,
      subtasks: task.subtasks || [],
    };
    setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, ...updates } : t)));
    setCollapsedGroups((prev) => ({ ...prev, [task.id]: false }));
    await db.tasks.update(task.id, updates);
  };

  const handleDeleteTask = async (id: string) => {
    await db.tasks.delete(id);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  };

  // Modal Open Helpers
  const openCreateModal = (asGroup: boolean) => {
    setEditingTaskId(null);
    setModalIsGroup(asGroup);
    setTaskTitle('');
    setTaskDesc('');
    setTaskStatus('Not Started');
    setTaskHorizon(horizonFilter === 'all' ? 'today' : horizonFilter);
    setTaskFolderId(
      selectedFolder !== 'all' && selectedFolder !== 'unfiled' ? selectedFolder : ''
    );
    setTaskSubject('Physics');
    setTaskPriority('Medium');
    setTaskDueDate('');
    setTaskLinkedNoteId('');
    setTaskLinkedDeckId('');
    setModalSubtasks([]);
    setModalSubtaskInput('');
    setIsModalOpen(true);
  };

  const openEditModal = (task: Task) => {
    setEditingTaskId(task.id);
    setModalIsGroup(Boolean(task.isGroup));
    setTaskTitle(task.title);
    setTaskDesc(task.description || '');
    setTaskStatus(normalizeTaskStatus(task.status));
    setTaskHorizon(resolveTaskHorizon(task));
    setTaskFolderId(getEffectiveFolderId(task) || '');
    setTaskSubject(task.subject || 'General');
    setTaskPriority(task.priority || 'Medium');
    setTaskDueDate(task.dueDate || '');
    setTaskLinkedNoteId(task.linkedNoteId || '');
    setTaskLinkedDeckId(task.linkedDeckId || '');
    setModalSubtasks(Array.isArray(task.subtasks) ? task.subtasks : []);
    setModalSubtaskInput('');
    setIsModalOpen(true);
  };

  const handleAddModalSubtask = () => {
    const trimmed = modalSubtaskInput.trim();
    if (!trimmed) return;
    setModalSubtasks((prev) => [
      ...prev,
      {
        id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: trimmed,
        status: taskStatus === 'Finished' ? 'Finished' : 'Not Started',
        createdAt: Date.now(),
      },
    ]);
    setModalSubtaskInput('');
  };

  const handleSaveTaskModal = async () => {
    if (!taskTitle.trim()) return;

    const finalSubtasks = modalIsGroup ? modalSubtasks : undefined;
    const computedStatus =
      modalIsGroup && finalSubtasks && finalSubtasks.length > 0
        ? computeGroupStatusFromSubtasks(finalSubtasks, taskStatus)
        : taskStatus;

    if (editingTaskId) {
      const updates: Partial<Task> = {
        title: taskTitle.trim(),
        description: taskDesc.trim(),
        status: computedStatus,
        horizon: taskHorizon,
        folderId: taskFolderId || null,
        subject: taskSubject.trim() || 'General',
        priority: taskPriority,
        dueDate: taskDueDate || undefined,
        linkedNoteId: taskLinkedNoteId || undefined,
        linkedDeckId: taskLinkedDeckId || undefined,
        isGroup: modalIsGroup,
        subtasks: finalSubtasks,
      };
      await db.tasks.update(editingTaskId, updates);
      setTasks((prev) =>
        prev.map((t) => (t.id === editingTaskId ? { ...t, ...updates } : t))
      );
      setIsModalOpen(false);
      setEditingTaskId(null);
      return;
    }

    const newTask: Task = {
      id: `${modalIsGroup ? 'group' : 'task'}-${Date.now()}`,
      title: taskTitle.trim(),
      description: taskDesc.trim(),
      status: computedStatus,
      priority: taskPriority,
      subject: taskSubject.trim() || 'General',
      folderId: taskFolderId || null,
      horizon: taskHorizon,
      isGroup: modalIsGroup,
      subtasks: finalSubtasks,
      dueDate: taskDueDate || undefined,
      linkedNoteId: taskLinkedNoteId || undefined,
      linkedDeckId: taskLinkedDeckId || undefined,
      order: tasks.length,
      createdAt: Date.now(),
    };

    await db.tasks.add(newTask);
    setTasks((prev) => [...prev, newTask]);
    setIsModalOpen(false);
  };

  const openLinkedTarget = (task: Task) => {
    if (task.linkedNoteId && onNavigateToNote) {
      onNavigateToNote(task.linkedNoteId);
      return;
    }
    if (task.linkedDeckId && onNavigateToDeck) {
      onNavigateToDeck(task.linkedDeckId);
    }
  };

  // Filtered Lists & Live Counts
  const subjects = useMemo(
    () => ['All', ...Array.from(new Set(tasks.map((t) => t.subject).filter(Boolean)))],
    [tasks]
  );

  // Tasks filtered by folder + subject + search (used for Horizon tab counts)
  const folderScopedTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      const effectiveFolder = getEffectiveFolderId(t);
      if (selectedFolder === 'unfiled' && effectiveFolder !== null) return false;
      if (
        selectedFolder !== 'all' &&
        selectedFolder !== 'unfiled' &&
        effectiveFolder !== selectedFolder
      ) {
        return false;
      }
      if (filterSubject !== 'All' && t.subject !== filterSubject) return false;
      if (q) {
        const matchTitle = t.title.toLowerCase().includes(q);
        const matchDesc = (t.description || '').toLowerCase().includes(q);
        const matchSub = (t.subtasks || []).some((s) =>
          s.title.toLowerCase().includes(q)
        );
        if (!matchTitle && !matchDesc && !matchSub) return false;
      }
      return true;
    });
  }, [tasks, selectedFolder, filterSubject, searchQuery, folderIdSet]);

  const horizonCounts = useMemo(() => {
    const counts: Record<TaskHorizonFilter, number> = {
      all: folderScopedTasks.length,
      general: 0,
      today: 0,
      week: 0,
      month: 0,
    };
    folderScopedTasks.forEach((t) => {
      counts[resolveTaskHorizon(t)] += 1;
    });
    return counts;
  }, [folderScopedTasks]);

  const visibleTasks = useMemo(() => {
    return folderScopedTasks.filter((t) => {
      if (horizonFilter !== 'all' && resolveTaskHorizon(t) !== horizonFilter) {
        return false;
      }
      const normStatus = normalizeTaskStatus(t.status);
      if (statusFilter !== 'All' && normStatus !== statusFilter) {
        return false;
      }
      if (hideFinished && normStatus === 'Finished') {
        return false;
      }
      return true;
    });
  }, [folderScopedTasks, horizonFilter, statusFilter, hideFinished]);

  const taskGroups = useMemo(
    () => visibleTasks.filter((t) => Boolean(t.isGroup)),
    [visibleTasks]
  );
  const individualTasks = useMemo(
    () => visibleTasks.filter((t) => !t.isGroup),
    [visibleTasks]
  );

  const summaryStats = useMemo(() => {
    const counts: Record<TaskFourStatus, number> = {
      'Not Started': 0,
      Starting: 0,
      Doing: 0,
      Finished: 0,
    };
    visibleTasks.forEach((t) => {
      counts[normalizeTaskStatus(t.status)] += 1;
    });
    const total = visibleTasks.length;
    const pct = total > 0 ? Math.round((counts.Finished / total) * 100) : 0;
    return { ...counts, total, pct };
  }, [visibleTasks]);

  const getPriorityBadge = (p: TaskPriority) => {
    switch (p) {
      case 'High':
        return 'bg-red-500/15 border-red-500/25 text-red-300';
      case 'Medium':
        return 'bg-amber-500/15 border-amber-500/25 text-amber-300';
      case 'Low':
      default:
        return 'bg-zinc-700/30 border-zinc-700 text-zinc-400';
    }
  };

  const activeFolderLabel = useMemo(() => {
    if (selectedFolder === 'all') return 'All Tasks';
    if (selectedFolder === 'unfiled') return 'Unfiled Tasks';
    return taskFolders.find((f) => f.id === selectedFolder)?.name || 'Folder';
  }, [selectedFolder, taskFolders]);

  const renderTaskCard = (task: Task) => {
    const normStatus = normalizeTaskStatus(task.status);
    const horizon = resolveTaskHorizon(task);
    const effectiveFolderId = getEffectiveFolderId(task);
    const folder = effectiveFolderId
      ? taskFolders.find((f) => f.id === effectiveFolderId)
      : undefined;
    const linkedNote = task.linkedNoteId
      ? notesList.find((n) => n.id === task.linkedNoteId)
      : undefined;
    const linkedDeck = task.linkedDeckId
      ? decksList.find((d) => d.id === task.linkedDeckId)
      : undefined;
    const deckDueCount = linkedDeck ? getDeckDueCount(linkedDeck.id) : 0;
    const isGroup = Boolean(task.isGroup);
    const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
    const finishedSubtasks = subtasks.filter((s) => s.status === 'Finished').length;
    const groupPct =
      subtasks.length > 0
        ? Math.round((finishedSubtasks / subtasks.length) * 100)
        : normStatus === 'Finished'
        ? 100
        : 0;
    const isCollapsed = Boolean(collapsedGroups[task.id]);

    return (
      <div
        key={task.id}
        className={`rounded-2xl bg-oled-card border transition shadow-md ${
          normStatus === 'Finished'
            ? 'border-emerald-500/40 bg-emerald-500/10'
            : isGroup
            ? 'border-brand-500/30 hover:border-brand-500/55'
            : 'border-oled-border hover:border-brand-500/45'
        }`}
      >
        <div className="p-4 space-y-3">
          {/* Top Row: Title + Type/Priority/Subject/Folder + Actions */}
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              {isGroup && (
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedGroups((prev) => ({
                      ...prev,
                      [task.id]: !prev[task.id],
                    }))
                  }
                  className="mt-0.5 p-1.5 rounded-lg bg-oled-panel border border-oled-border text-zinc-300 hover:text-white hover:border-brand-500/50 transition flex-shrink-0"
                  aria-label={isCollapsed ? 'Expand task group' : 'Collapse task group'}
                  title={isCollapsed ? 'Expand task group' : 'Collapse task group'}
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </button>
              )}

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                  {isGroup && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-brand-500/15 border border-brand-500/35 text-brand-300">
                      <FolderKanban className="w-3 h-3" />
                      Task Group
                    </span>
                  )}
                  <span
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${getPriorityBadge(
                      task.priority
                    )}`}
                  >
                    {task.priority}
                  </span>
                  <span className="text-[10px] font-semibold text-brand-300 px-2 py-0.5 rounded-full bg-brand-500/10 border border-brand-500/20">
                    {task.subject}
                  </span>
                  {folder && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-oled-panel border border-oled-border text-zinc-300">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: folder.color || '#6366f1' }}
                      />
                      {folder.name}
                    </span>
                  )}
                </div>

                <h4
                  className={`text-sm font-bold leading-snug ${
                    normStatus === 'Finished'
                      ? 'text-zinc-400 line-through decoration-emerald-500/60'
                      : 'text-white'
                  }`}
                >
                  {task.title}
                </h4>

                {task.description && (
                  <div className="text-xs text-zinc-400 mt-1 leading-relaxed">
                    <MarkdownWithMath content={task.description} />
                  </div>
                )}
              </div>
            </div>

            {/* Quick Action Icons */}
            <div className="flex items-center gap-1 flex-shrink-0">
              {!isGroup && (
                <button
                  type="button"
                  onClick={() => handleConvertToGroup(task)}
                  className="px-2 py-1 rounded-lg text-[11px] font-medium text-oled-muted hover:text-brand-300 hover:bg-brand-500/10 border border-transparent hover:border-brand-500/30 transition"
                  title="Convert into a Task Group with subtasks"
                >
                  + Subtasks
                </button>
              )}
              <button
                type="button"
                onClick={() => openEditModal(task)}
                className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                title="Edit task"
                aria-label="Edit task"
              >
                <Edit2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleDeleteTask(task.id)}
                className="p-1.5 rounded-lg text-oled-muted hover:text-red-400 hover:bg-red-500/10 transition"
                title="Delete task"
                aria-label="Delete task"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Task Group Progress Bar */}
          {isGroup && (
            <div className="space-y-1.5 pt-0.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-oled-muted font-medium">
                  Subtask Progress ({finishedSubtasks}/{subtasks.length} finished)
                </span>
                <span
                  className={`font-bold ${
                    groupPct === 100 ? 'text-emerald-400' : 'text-brand-300'
                  }`}
                >
                  {groupPct}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-oled-bg border border-oled-border overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 rounded-full ${
                    groupPct === 100
                      ? 'bg-emerald-500'
                      : groupPct > 0
                      ? 'bg-amber-500'
                      : 'bg-zinc-700'
                  }`}
                  style={{ width: `${groupPct}%` }}
                />
              </div>
            </div>
          )}

          {/* 4-State Status Selector + Time Horizon + Folder + Workspace Links */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-oled-border/70">
            <div className="flex flex-wrap items-center gap-2">
              <FourStateStatusSelector
                value={normStatus}
                onChange={(next) => handleUpdateTaskStatus(task.id, next)}
                ariaLabel={`Status for ${task.title}`}
              />
              {isGroup && subtasks.length > 0 && (
                <span className="text-[10px] text-oled-muted">
                  (cascades to subtasks)
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* Time Horizon Quick Assigner */}
              <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-zinc-300">
                <Clock className="w-3 h-3 text-accent-400 flex-shrink-0" />
                <select
                  value={horizon}
                  onChange={(e) =>
                    handleChangeHorizon(task.id, e.target.value as TaskHorizon)
                  }
                  className="bg-transparent text-zinc-200 focus:outline-none cursor-pointer"
                  aria-label="Assign time horizon"
                >
                  {TASK_HORIZON_OPTIONS.map((opt) => (
                    <option
                      key={opt.id}
                      value={opt.id}
                    >
                      {opt.shortLabel}
                    </option>
                  ))}
                </select>
              </div>

              {/* Folder Quick Assigner */}
              <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-oled-text">
                <FolderIcon className="w-3 h-3 text-brand-400 flex-shrink-0" />
                <select
                  value={effectiveFolderId || ''}
                  onChange={(e) =>
                    handleChangeFolder(task.id, e.target.value || null)
                  }
                  className="bg-transparent text-oled-text focus:outline-none cursor-pointer max-w-[115px]"
                  aria-label="Assign folder"
                >
                  <option value="">
                    Unfiled
                  </option>
                  {taskFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>

              {task.dueDate && (
                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[10px] text-zinc-300 font-mono">
                  <Calendar className="w-3 h-3 text-amber-400" />
                  {task.dueDate}
                </span>
              )}

              {linkedNote && (
                <button
                  type="button"
                  onClick={() => openLinkedTarget({ ...task, linkedDeckId: undefined })}
                  className="px-2 py-1 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 hover:bg-brand-500/25 text-[10px] font-semibold inline-flex items-center gap-1 transition"
                  title="Open linked notebook"
                >
                  <FileText className="w-3 h-3" />
                  <span className="truncate max-w-[110px]">
                    {linkedNote.title || 'Untitled Note'}
                  </span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </button>
              )}

              {linkedDeck && (
                <button
                  type="button"
                  onClick={() => onNavigateToDeck?.(linkedDeck.id)}
                  className="px-2 py-1 rounded-lg bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 text-[10px] font-semibold inline-flex items-center gap-1 transition"
                  title="Open linked flashcard deck"
                >
                  <Layers className="w-3 h-3" />
                  <span className="truncate max-w-[130px]">
                    {linkedDeck.title} ({deckDueCount} due)
                  </span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Collapsible Subtasks Section for Task Groups */}
        {isGroup && !isCollapsed && (
          <div className="border-t border-oled-border bg-oled-panel/60 px-4 py-3 rounded-b-2xl space-y-2">
            {subtasks.length === 0 ? (
              <p className="text-xs text-oled-muted italic">
                No subtasks yet. Add your first step below — completing all subtasks automatically marks this group Finished.
              </p>
            ) : (
              <div className="space-y-2">
                {subtasks.map((sub) => {
                  const subMeta = TASK_STATUS_META[sub.status];
                  return (
                    <div
                      key={sub.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-oled-card border border-oled-border"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className={`w-2 h-2 rounded-full flex-shrink-0 ${subMeta.dotClass}`}
                        />
                        <span
                          className={`text-xs font-medium truncate ${
                            sub.status === 'Finished'
                              ? 'text-zinc-400 line-through decoration-emerald-500/60'
                              : 'text-zinc-100'
                          }`}
                        >
                          {sub.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 flex-wrap">
                        <FourStateStatusSelector
                          value={sub.status}
                          onChange={(next) =>
                            handleUpdateSubtaskStatus(task.id, sub.id, next)
                          }
                          compact
                          ariaLabel={`Status for subtask ${sub.title}`}
                        />
                        <button
                          type="button"
                          onClick={() => handleDeleteSubtask(task.id, sub.id)}
                          className="p-1 rounded-lg text-oled-muted hover:text-red-400 hover:bg-red-500/10 transition"
                          title="Delete subtask"
                          aria-label="Delete subtask"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Inline Add Subtask */}
            <div className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={subtaskDrafts[task.id] || ''}
                onChange={(e) =>
                  setSubtaskDrafts((prev) => ({
                    ...prev,
                    [task.id]: e.target.value,
                  }))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddInlineSubtask(task.id);
                  }
                }}
                placeholder="Add a subtask step..."
                className="flex-1 bg-oled-bg border border-oled-border rounded-xl px-3 py-1.5 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-brand-500"
              />
              <button
                type="button"
                onClick={() => handleAddInlineSubtask(task.id)}
                disabled={!(subtaskDrafts[task.id] || '').trim()}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-brand-500/20 hover:bg-brand-500/30 disabled:opacity-40 border border-brand-500/35 text-brand-200 text-xs font-semibold transition"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Step
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleExportTasks = async (format: 'json' | 'csv' | 'md') => {
    setIsExportMenuOpen(false);
    try {
      const res =
        format === 'json'
          ? await exportTasksAsJson()
          : format === 'csv'
          ? await exportTasksAsCsv()
          : await exportTasksAsMarkdown();
      if (!res.cancelled) {
        setExportToast(`Exported ${res.count} tasks (.${format}).`);
        window.setTimeout(() => setExportToast(null), 3200);
      }
    } catch (err) {
      setExportToast(`Export failed: ${(err as Error).message}`);
      window.setTimeout(() => setExportToast(null), 3800);
    }
  };

  const selectFolderAndCloseMobile = (folder: FolderFilter) => {
    setSelectedFolder(folder);
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setIsSidebarOpen(false);
    }
  };

  return (
    <div className="flex h-full w-full bg-oled-bg text-oled-text overflow-hidden select-none relative">
      {exportToast && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl bg-emerald-950/95 border border-emerald-500/40 text-emerald-200 text-xs font-semibold shadow-2xl max-w-[90vw] truncate">
          {exportToast}
        </div>
      )}

      {/* Left Task Folders Sidebar (slide-over drawer on phones < 640px, docked on sm:+) */}
      {isSidebarOpen && (
        <>
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-[1px] z-30 sm:hidden"
          onClick={() => setIsSidebarOpen(false)}
          aria-hidden="true"
        />
        <aside className="fixed inset-y-0 left-0 z-40 sm:static sm:z-auto w-[80vw] max-w-[280px] sm:w-60 md:w-64 flex-shrink-0 bg-oled-panel border-r border-oled-border flex flex-col h-full shadow-2xl sm:shadow-none">
          <div className="px-4 py-3.5 border-b border-oled-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <FolderIcon className="w-4 h-4 text-brand-400" />
              <span className="text-xs font-bold uppercase tracking-wider text-white">
                Task Folders
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsCreatingFolder((v) => !v)}
              className="p-1.5 rounded-lg bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/30 text-brand-300 transition"
              title="Create new folder"
              aria-label="Create new folder"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {isCreatingFolder && (
            <div className="p-3 border-b border-oled-border bg-oled-card/70 space-y-2">
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleCreateFolder();
                }}
                placeholder="Folder name (e.g. Organic Chem)"
                autoFocus
                className="w-full bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-brand-500"
              />
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  {FOLDER_SWATCH_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setNewFolderColor(c)}
                      className={`w-4 h-4 rounded-full border-2 transition ${
                        newFolderColor === c
                          ? 'border-white scale-110'
                          : 'border-transparent opacity-70 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Select color ${c}`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setIsCreatingFolder(false)}
                    className="px-2 py-1 text-[11px] text-oled-muted hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCreateFolder}
                    disabled={!newFolderName.trim()}
                    className="px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white text-[11px] font-semibold"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
            {/* All Tasks */}
            <button
              type="button"
              onClick={() => selectFolderAndCloseMobile('all')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition ${
                selectedFolder === 'all'
                  ? 'bg-brand-500/20 text-white border border-brand-500/40'
                  : 'text-zinc-300 hover:bg-oled-card border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <CheckSquare className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                <span className="truncate">All Tasks</span>
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-oled-bg text-zinc-300">
                {tasks.length}
              </span>
            </button>

            {/* Unfiled */}
            <button
              type="button"
              onClick={() => selectFolderAndCloseMobile('unfiled')}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition ${
                selectedFolder === 'unfiled'
                  ? 'bg-brand-500/20 text-white border border-brand-500/40'
                  : 'text-zinc-300 hover:bg-oled-card border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <FolderIcon className="w-3.5 h-3.5 text-zinc-400 flex-shrink-0" />
                <span className="truncate">Unfiled</span>
              </span>
              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-oled-bg text-zinc-400">
                {tasks.filter((t) => getEffectiveFolderId(t) === null).length}
              </span>
            </button>

            {taskFolders.length > 0 && (
              <div className="pt-2 pb-1 px-2 text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                Subjects &amp; Projects
              </div>
            )}

            {taskFolders.map((folder) => {
              const count = tasks.filter(
                (t) => getEffectiveFolderId(t) === folder.id
              ).length;
              const active = selectedFolder === folder.id;

              return (
                <div
                  key={folder.id}
                  className={`group flex items-center justify-between gap-1 px-2.5 py-1.5 rounded-xl border transition ${
                    active
                      ? 'bg-brand-500/20 border-brand-500/40 text-white'
                      : 'border-transparent text-zinc-300 hover:bg-oled-card'
                  }`}
                >
                  {renamingFolderId === folder.id ? (
                    <input
                      type="text"
                      value={renameFolderText}
                      onChange={(e) => setRenameFolderText(e.target.value)}
                      onBlur={() => handleRenameFolder(folder.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleRenameFolder(folder.id);
                        if (e.key === 'Escape') setRenamingFolderId(null);
                      }}
                      autoFocus
                      className="flex-1 bg-oled-bg border border-brand-500 rounded px-2 py-0.5 text-xs text-white focus:outline-none"
                    />
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => selectFolderAndCloseMobile(folder.id)}
                        className="flex-1 flex items-center gap-2 min-w-0 text-left py-0.5 text-xs font-medium"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full flex-shrink-0"
                          style={{ backgroundColor: folder.color || '#6366f1' }}
                        />
                        <span className="truncate">{folder.name}</span>
                      </button>

                      <div className="flex items-center gap-0.5 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingFolderId(folder.id);
                            setRenameFolderText(folder.name);
                          }}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-oled-muted hover:text-white transition"
                          title="Rename folder"
                        >
                          <Edit2 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFolder(folder.id)}
                          className="opacity-0 group-hover:opacity-100 p-1 rounded text-oled-muted hover:text-red-400 transition"
                          title="Delete folder (keeps tasks in Unfiled)"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-oled-bg text-zinc-400 ml-0.5">
                          {count}
                        </span>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </aside>
        </>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Top Workspace Header */}
        <header className="px-4 md:px-6 py-3.5 bg-oled-panel border-b border-oled-border space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setIsSidebarOpen((v) => !v)}
                className="p-2 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition"
                title={isSidebarOpen ? 'Hide folders sidebar' : 'Show folders sidebar'}
                aria-label="Toggle folders sidebar"
              >
                {isSidebarOpen ? (
                  <PanelLeftClose className="w-4 h-4" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4" />
                )}
              </button>
              <div className="w-9 h-9 rounded-xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400 flex-shrink-0">
                <CheckSquare className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-bold text-white truncate">
                  {activeFolderLabel}
                </h2>
                <p className="text-xs text-oled-muted truncate">
                  {summaryStats.total} items · {summaryStats.Finished} finished ({summaryStats.pct}%)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => openCreateModal(false)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Task</span>
              </button>
              <button
                type="button"
                onClick={() => openCreateModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-oled-card hover:bg-oled-hover border border-brand-500/40 text-brand-300 text-xs font-bold transition"
              >
                <FolderKanban className="w-3.5 h-3.5" />
                <span>New Task Group</span>
              </button>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsExportMenuOpen((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border text-xs font-bold transition ${
                    isExportMenuOpen
                      ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                      : 'bg-oled-card hover:bg-oled-hover border-oled-border text-zinc-200'
                  }`}
                  title="Export Tasks (.json, .csv, .md)"
                >
                  <Download className="w-3.5 h-3.5 text-brand-400" />
                  <span>Export</span>
                </button>
                {isExportMenuOpen && (
                  <div className="absolute right-0 top-10 w-48 bg-oled-panel border border-oled-border rounded-xl shadow-2xl p-1.5 z-50 text-xs">
                    <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-oled-muted border-b border-oled-border mb-1">
                      Export Tasks
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleExportTasks('md')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                    >
                      <span>Markdown Checklist</span>
                      <span className="text-[10px] font-mono text-oled-muted">.md</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportTasks('csv')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                    >
                      <span>Spreadsheet</span>
                      <span className="text-[10px] font-mono text-oled-muted">.csv</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportTasks('json')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                    >
                      <span>Full Backup</span>
                      <span className="text-[10px] font-mono text-oled-muted">.json</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Time Horizon Filter Tabs */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div
              role="tablist"
              aria-label="Time horizon filters"
              className="flex flex-wrap items-center gap-1.5"
            >
              {TASK_HORIZON_TABS.map((tab) => {
                const active = horizonFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    role="tab"
                    aria-selected={active}
                    type="button"
                    onClick={() => setHorizonFilter(tab.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border transition ${
                      active
                        ? 'bg-brand-500/20 border-brand-500/50 text-white shadow-sm'
                        : 'bg-oled-card border-oled-border text-zinc-400 hover:text-white hover:border-zinc-600'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.2 rounded-full ${
                        active
                          ? 'bg-brand-500/30 text-brand-200'
                          : 'bg-oled-bg text-zinc-400'
                      }`}
                    >
                      {horizonCounts[tab.id]}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Secondary Filters: Search, Subject, Status, Hide Finished */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 bg-oled-card px-2.5 py-1.5 rounded-xl border border-oled-border text-xs">
                <Search className="w-3.5 h-3.5 text-oled-muted" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter tasks..."
                  className="bg-transparent text-white placeholder:text-zinc-500 focus:outline-none w-28 sm:w-36"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="text-oled-muted hover:text-white"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5 bg-oled-card px-2.5 py-1.5 rounded-xl border border-oled-border text-xs">
                <Filter className="w-3.5 h-3.5 text-oled-muted" />
                <select
                  value={filterSubject}
                  onChange={(e) => setFilterSubject(e.target.value)}
                  className="bg-transparent text-white focus:outline-none cursor-pointer"
                  aria-label="Filter by subject"
                >
                  {subjects.map((s) => (
                    <option key={s} value={s}>
                      {s === 'All' ? 'All Subjects' : s}
                    </option>
                  ))}
                </select>
              </div>

              <select
                value={statusFilter}
                onChange={(e) =>
                  setStatusFilter(e.target.value as 'All' | TaskFourStatus)
                }
                className="bg-oled-card px-2.5 py-1.5 rounded-xl border border-oled-border text-xs text-oled-text focus:outline-none cursor-pointer"
                aria-label="Filter by status"
              >
                <option value="All">
                  All Statuses
                </option>
                {TASK_FOUR_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setHideFinished((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                  hideFinished
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                }`}
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Hide Finished</span>
              </button>
            </div>
          </div>

          {/* Live 4-State Status Summary Strip */}
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            {TASK_FOUR_STATUSES.map((st) => {
              const meta = TASK_STATUS_META[st];
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() =>
                    setStatusFilter((prev) => (prev === st ? 'All' : st))
                  }
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                    statusFilter === st
                      ? meta.segmentActiveClass
                      : 'bg-oled-bg border-oled-border text-zinc-300 hover:border-zinc-600'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      statusFilter === st ? 'bg-white' : meta.dotClass
                    }`}
                  />
                  <span>{meta.label}:</span>
                  <span className="font-bold">{summaryStats[st]}</span>
                </button>
              );
            })}
          </div>
        </header>

        {/* Scrollable Tasks & Task Groups Feed */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-6">
          {visibleTasks.length === 0 ? (
            <div className="max-w-lg mx-auto mt-10 p-8 rounded-2xl bg-oled-panel border border-dashed border-oled-border text-center space-y-3">
              <div className="w-11 h-11 rounded-2xl bg-brand-500/10 border border-brand-500/25 flex items-center justify-center text-brand-400 mx-auto">
                <CheckSquare className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-bold text-white">
                No tasks match this folder &amp; time horizon
              </h3>
              <p className="text-xs text-oled-muted leading-relaxed">
                Create a standalone task or a collapsible task group with subtasks, or switch time horizons above.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openCreateModal(false)}
                  className="px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
                >
                  + New Task
                </button>
                <button
                  type="button"
                  onClick={() => openCreateModal(true)}
                  className="px-3.5 py-2 rounded-xl bg-oled-card border border-oled-border hover:border-brand-500/40 text-brand-300 text-xs font-bold transition"
                >
                  + New Task Group
                </button>
              </div>
            </div>
          ) : (
            <div className="max-w-6xl xl:max-w-7xl mx-auto w-full space-y-6">
              {taskGroups.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-brand-300 flex items-center gap-2">
                      <FolderKanban className="w-4 h-4" />
                      Task Groups ({taskGroups.length})
                    </h3>
                  </div>
                  <div className="space-y-3">{taskGroups.map(renderTaskCard)}</div>
                </section>
              )}

              {individualTasks.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-oled-muted flex items-center gap-2">
                      <CheckSquare className="w-4 h-4" />
                      Individual Tasks ({individualTasks.length})
                    </h3>
                  </div>
                  <div className="space-y-3">{individualTasks.map(renderTaskCard)}</div>
                </section>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Task or Task Group Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => {
            setEditingTaskId(null);
            setIsModalOpen(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-full sm:max-w-lg bg-oled-panel border-t sm:border border-oled-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[90dvh]"
          >
            <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
              <div className="w-10 h-1 rounded-full bg-zinc-700" />
            </div>
            <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-oled-border flex-shrink-0">
              <h3 className="font-bold text-sm text-white">
                {editingTaskId
                  ? modalIsGroup
                    ? 'Edit Task Group'
                    : 'Edit Task'
                  : modalIsGroup
                  ? 'Create Task Group'
                  : 'Create Study Task'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setEditingTaskId(null);
                  setIsModalOpen(false);
                }}
                className="p-1 text-oled-muted hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto">
              {/* Mode Switch: Individual Task vs Task Group */}
              <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-oled-bg border border-oled-border">
                <button
                  type="button"
                  onClick={() => setModalIsGroup(false)}
                  className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                    !modalIsGroup
                      ? 'bg-brand-500 text-white'
                      : 'text-oled-muted hover:text-white'
                  }`}
                >
                  Individual Task
                </button>
                <button
                  type="button"
                  onClick={() => setModalIsGroup(true)}
                  className={`py-1.5 rounded-lg text-xs font-semibold transition ${
                    modalIsGroup
                      ? 'bg-brand-500 text-white'
                      : 'text-oled-muted hover:text-white'
                  }`}
                >
                  Collapsible Task Group
                </button>
              </div>

              <div>
                <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                  {modalIsGroup ? 'Group Title' : 'Task Title'}
                </label>
                <input
                  type="text"
                  placeholder={
                    modalIsGroup
                      ? 'e.g. Midterm 2 Physics Mastery Plan'
                      : 'e.g. Derive Taylor Series for sin(x)'
                  }
                  value={taskTitle}
                  onChange={(e) => setTaskTitle(e.target.value)}
                  className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                />
              </div>

              <div>
                <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                  Description / Formulas (Markdown + KaTeX)
                </label>
                <textarea
                  placeholder="Additional equations, scope, or notes..."
                  value={taskDesc}
                  onChange={(e) => setTaskDesc(e.target.value)}
                  rows={2}
                  className="w-full bg-oled-card border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono"
                />
              </div>

              {/* 4-State Status Picker */}
              <div>
                <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1.5">
                  Status
                </label>
                <FourStateStatusSelector
                  value={taskStatus}
                  onChange={setTaskStatus}
                  ariaLabel="Modal status selector"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Time Horizon
                  </label>
                  <select
                    value={taskHorizon}
                    onChange={(e) => setTaskHorizon(e.target.value as TaskHorizon)}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  >
                    {TASK_HORIZON_OPTIONS.map((opt) => (
                      <option key={opt.id} value={opt.id}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Folder
                  </label>
                  <select
                    value={taskFolderId}
                    onChange={(e) => setTaskFolderId(e.target.value)}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-oled-text focus:outline-none focus:border-brand-500"
                  >
                    <option value="">
                      Unfiled
                    </option>
                    {taskFolders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Subject
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Physics"
                    value={taskSubject}
                    onChange={(e) => setTaskSubject(e.target.value)}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Priority
                  </label>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  >
                    <option value="Low">Low</option>
                    <option value="Medium">Medium</option>
                    <option value="High">High</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={taskDueDate}
                    onChange={(e) => setTaskDueDate(e.target.value)}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-2.5 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  />
                </div>
              </div>

              {/* Subtasks Builder when Task Group */}
              {modalIsGroup && (
                <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2.5">
                  <label className="text-[11px] uppercase font-bold text-brand-300 block">
                    Subtasks ({modalSubtasks.length})
                  </label>
                  {modalSubtasks.length > 0 && (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {modalSubtasks.map((st) => (
                        <div
                          key={st.id}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs"
                        >
                          <span className="text-zinc-200 truncate">{st.title}</span>
                          <div className="flex items-center gap-1.5">
                            <select
                              value={st.status}
                              onChange={(e) => {
                                const next = e.target.value as TaskFourStatus;
                                setModalSubtasks((prev) =>
                                  prev.map((item) =>
                                    item.id === st.id ? { ...item, status: next } : item
                                  )
                                );
                              }}
                              className="bg-oled-panel border border-oled-border rounded px-1.5 py-0.5 text-[11px] text-zinc-200"
                            >
                              {TASK_FOUR_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              onClick={() =>
                                setModalSubtasks((prev) =>
                                  prev.filter((item) => item.id !== st.id)
                                )
                              }
                              className="text-oled-muted hover:text-red-400"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={modalSubtaskInput}
                      onChange={(e) => setModalSubtaskInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddModalSubtask();
                        }
                      }}
                      placeholder="Add subtask step..."
                      className="flex-1 bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-brand-500"
                    />
                    <button
                      type="button"
                      onClick={handleAddModalSubtask}
                      disabled={!modalSubtaskInput.trim()}
                      className="px-3 py-1.5 rounded-lg bg-brand-500/20 border border-brand-500/35 text-brand-200 text-xs font-semibold disabled:opacity-40"
                    >
                      Add
                    </button>
                  </div>
                </div>
              )}

              {/* Direct Workspace Link Picker */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Link Notebook (Optional)
                  </label>
                  <select
                    value={taskLinkedNoteId}
                    onChange={(e) => {
                      setTaskLinkedNoteId(e.target.value);
                      if (e.target.value) setTaskLinkedDeckId('');
                    }}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  >
                    <option value="">(None)</option>
                    {notesList.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || 'Untitled Note'}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                    Link Flashcard Deck (Optional)
                  </label>
                  <select
                    value={taskLinkedDeckId}
                    onChange={(e) => {
                      setTaskLinkedDeckId(e.target.value);
                      if (e.target.value) setTaskLinkedNoteId('');
                    }}
                    className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                  >
                    <option value="">(None)</option>
                    {decksList.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title} ({getDeckDueCount(d.id)} due)
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="px-4 sm:px-6 py-3 pb-safe border-t border-oled-border flex justify-end gap-2 bg-oled-card/90 backdrop-blur-sm flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setEditingTaskId(null);
                  setIsModalOpen(false);
                }}
                className="px-4 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 rounded-xl border border-oled-border sm:border-transparent text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveTaskModal}
                disabled={!taskTitle.trim()}
                className="px-4 py-2 sm:py-1.5 min-h-[44px] sm:min-h-0 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white font-medium text-xs transition"
              >
                {editingTaskId ? 'Save Changes' : modalIsGroup ? 'Create Group' : 'Add Task'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
