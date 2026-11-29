import type { Task, TaskFourStatus, TaskHorizon, TaskStatus, TaskSubtask } from '../types';

export function normalizeTaskStatus(status: TaskStatus | undefined): TaskFourStatus {
  switch (status) {
    case 'Not Started':
    case 'Backlog':
      return 'Not Started';
    case 'Starting':
    case "Today's Focus":
      return 'Starting';
    case 'Doing':
    case 'In Progress':
      return 'Doing';
    case 'Finished':
    case 'Mastered':
      return 'Finished';
    default:
      return 'Not Started';
  }
}

export function resolveTaskHorizon(task: Pick<Task, 'horizon' | 'status'>): TaskHorizon {
  if (
    task.horizon === 'general' ||
    task.horizon === 'today' ||
    task.horizon === 'week' ||
    task.horizon === 'month'
  ) {
    return task.horizon;
  }
  if (task.status === "Today's Focus") {
    return 'today';
  }
  return 'general';
}

export interface TaskStatusMeta {
  id: TaskFourStatus;
  label: string;
  shortLabel: string;
  dotClass: string;
  badgeClass: string;
  segmentActiveClass: string;
}

export const TASK_STATUS_META: Record<TaskFourStatus, TaskStatusMeta> = {
  'Not Started': {
    id: 'Not Started',
    label: 'Not Started',
    shortLabel: 'Not Started',
    dotClass: 'bg-zinc-400',
    badgeClass: 'bg-oled-hover border-oled-border text-oled-text',
    segmentActiveClass: 'bg-slate-600 text-white border-slate-500 shadow-sm',
  },
  Starting: {
    id: 'Starting',
    label: 'Starting',
    shortLabel: 'Starting',
    dotClass: 'bg-blue-400',
    badgeClass: 'bg-blue-500/15 border-blue-500/40 text-blue-300',
    segmentActiveClass: 'bg-blue-600 text-white border-blue-500 shadow-sm shadow-blue-500/20',
  },
  Doing: {
    id: 'Doing',
    label: 'Doing',
    shortLabel: 'Doing',
    dotClass: 'bg-amber-400',
    badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
    segmentActiveClass: 'bg-amber-600 text-white border-amber-500 shadow-sm shadow-amber-500/20',
  },
  Finished: {
    id: 'Finished',
    label: 'Finished',
    shortLabel: 'Finished',
    dotClass: 'bg-emerald-400',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
    segmentActiveClass: 'bg-emerald-600 text-white border-emerald-500 shadow-sm shadow-emerald-500/20',
  },
};

export const TASK_FOUR_STATUSES: TaskFourStatus[] = [
  'Not Started',
  'Starting',
  'Doing',
  'Finished',
];

export type TaskHorizonFilter = 'all' | TaskHorizon;

export const TASK_HORIZON_TABS: Array<{
  id: TaskHorizonFilter;
  label: string;
  shortLabel: string;
}> = [
  { id: 'all', label: 'All', shortLabel: 'All' },
  { id: 'general', label: 'General (Not Time-Sensitive)', shortLabel: 'General' },
  { id: 'today', label: 'Today', shortLabel: 'Today' },
  { id: 'week', label: 'This Week', shortLabel: 'This Week' },
  { id: 'month', label: 'This Month', shortLabel: 'This Month' },
];

export const TASK_HORIZON_OPTIONS: Array<{
  id: TaskHorizon;
  label: string;
  shortLabel: string;
}> = [
  { id: 'general', label: 'General (Not Time-Sensitive)', shortLabel: 'General' },
  { id: 'today', label: 'Today', shortLabel: 'Today' },
  { id: 'week', label: 'This Week', shortLabel: 'This Week' },
  { id: 'month', label: 'This Month', shortLabel: 'This Month' },
];

export function computeGroupStatusFromSubtasks(
  subtasks: TaskSubtask[],
  fallbackStatus: TaskFourStatus
): TaskFourStatus {
  if (subtasks.length === 0) return fallbackStatus;
  if (subtasks.every((s) => s.status === 'Finished')) return 'Finished';
  if (subtasks.some((s) => s.status === 'Doing' || s.status === 'Finished')) return 'Doing';
  if (subtasks.some((s) => s.status === 'Starting')) return 'Starting';
  return 'Not Started';
}

export const FOLDER_SWATCH_COLORS = [
  '#6366f1', // Indigo
  '#06b6d4', // Cyan
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ec4899', // Pink
  '#8b5cf6', // Violet
];
