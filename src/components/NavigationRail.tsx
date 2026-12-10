import React from 'react';
import {
  FolderKanban,
  Brain,
  BookOpen,
  Layers,
  GraduationCap,
  CheckSquare,
  Sparkles,
  Settings,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { WorkspaceTab } from '../types';

interface NavigationRailProps {
  currentTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenSettings: () => void;
  isOffline: boolean;
  /** Whether the collapsible File Vault panel is currently hidden (Activity Rail itself stays permanently pinned). */
  isCollapsed?: boolean;
  /** Toggles the File Vault panel open/closed without ever hiding or compressing the Activity Rail. */
  onToggleCollapse?: () => void;
}

export const NavigationRail: React.FC<NavigationRailProps> = ({
  currentTab,
  onSelectTab,
  onOpenSettings,
  isOffline: _isOffline,
  isCollapsed = false,
  onToggleCollapse,
}) => {
  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    tourId?: string;
  }> = [
    { id: 'files', label: 'Files', icon: FolderKanban },
    { id: 'mind', label: 'My Mind', icon: Brain, tourId: 'nav-graph' },
    { id: 'books', label: 'Books', icon: BookOpen, tourId: 'nav-books' },
    { id: 'cards', label: 'Cards', icon: Layers, tourId: 'nav-cards' },
    { id: 'exams', label: 'Exams', icon: GraduationCap, tourId: 'nav-exams' },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'feynman', label: 'Feynman', icon: Sparkles, tourId: 'nav-feynman' },
  ];

  const isVaultHidden = currentTab !== 'files' || isCollapsed;

  return (
    <aside
      className="hidden sm:flex flex-col items-center justify-start w-[64px] sm:w-[72px] h-full bg-oled-panel border-r border-oled-border py-3 z-20 select-none shrink-0 overflow-y-auto"
      aria-label="Activity Rail"
    >
      {/* Top: Geometric SF Logo Badge & File Vault Sidebar Toggle */}
      <div className="flex flex-col items-center shrink-0">
        <div
          className="w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-tr from-brand-500 via-accent-500 to-cyan-400 p-[1.5px] shadow-sm cursor-pointer transition hover:scale-105 active:scale-95"
          onClick={() => onSelectTab('files')}
          title="StudyFey Home"
        >
          <div className="w-full h-full bg-oled-bg rounded-[10px] flex items-center justify-center">
            <span className="font-extrabold text-sm tracking-tight bg-gradient-to-r from-brand-300 to-accent-300 bg-clip-text text-transparent">
              SF
            </span>
          </div>
        </div>
        <span className="text-[9px] font-semibold tracking-widest text-oled-muted mt-1 uppercase">
          OS
        </span>

        {onToggleCollapse && (
          <button
            type="button"
            onClick={onToggleCollapse}
            className={`mt-2 p-1.5 rounded-lg transition active:scale-95 ${
              isVaultHidden
                ? 'bg-brand-500/15 text-brand-400 hover:bg-brand-500/25'
                : 'text-oled-muted hover:text-white hover:bg-oled-hover'
            }`}
            title={isVaultHidden ? 'Show File Vault Panel' : 'Collapse File Vault Panel'}
            aria-label={isVaultHidden ? 'Show File Vault Panel' : 'Collapse File Vault Panel'}
            aria-pressed={!isVaultHidden}
          >
            {isVaultHidden ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        )}
      </div>

      {/* Upper Navigation Items + Settings Positioned Higher Up */}
      <nav className="flex flex-col items-center gap-1.5 mt-3 w-full px-1.5 sm:px-2">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-tour={item.tourId}
              onClick={() => onSelectTab(item.id)}
              className={`relative group flex flex-col items-center justify-center w-12 sm:w-14 h-12 rounded-xl transition-all duration-200 ${
                isActive
                  ? 'bg-brand-500/15 text-brand-400 font-semibold shadow-inner'
                  : 'text-oled-muted hover:text-zinc-200 hover:bg-oled-hover'
              }`}
              title={item.label}
            >
              {/* Active Indicator Pill on the left edge */}
              {isActive && (
                <span className="absolute left-[-6px] sm:left-[-8px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded-r-full bg-brand-400" />
              )}
              <Icon className={`w-5 h-5 transition-transform group-hover:scale-110 ${isActive ? 'text-brand-300' : ''}`} />
              <span className="text-[10px] mt-0.5 tracking-tight leading-none scale-90">
                {item.label}
              </span>
            </button>
          );
        })}

        <div className="w-8 h-[1px] bg-oled-border my-1" />

        {/* Settings Trigger — placed higher up right beneath main workspaces */}
        <button
          type="button"
          onClick={onOpenSettings}
          className={`relative group w-12 sm:w-14 h-12 rounded-xl flex flex-col items-center justify-center transition-all duration-200 active:scale-95 ${
            currentTab === 'settings'
              ? 'bg-brand-500/15 text-brand-400 font-semibold shadow-inner'
              : 'text-oled-muted hover:text-zinc-200 hover:bg-oled-hover'
          }`}
          title="Settings & Preferences"
        >
          {currentTab === 'settings' && (
            <span className="absolute left-[-6px] sm:left-[-8px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded-r-full bg-brand-400" />
          )}
          <Settings className={`w-5 h-5 transition-transform group-hover:scale-110 ${currentTab === 'settings' ? 'text-brand-300' : ''}`} />
          <span className="text-[10px] mt-0.5 tracking-tight leading-none scale-90">
            Settings
          </span>
        </button>
      </nav>

      {/* Bottom: Live Offline Ready Indicator */}
      <div className="mt-auto pt-3 flex flex-col items-center shrink-0">
        <div
          className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-medium cursor-default"
          title="100% Local-First & Offline Ready via IndexedDB"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
        </div>
      </div>
    </aside>
  );
};

interface MobileBottomNavProps {
  currentTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenSettings: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  currentTab,
  onSelectTab,
  onOpenSettings,
}) => {
  const items: Array<{
    id: WorkspaceTab;
    label: string;
    icon: React.FC<{ className?: string }>;
    tourId?: string;
  }> = [
    { id: 'files', label: 'Files', icon: FolderKanban },
    { id: 'mind', label: 'Mind', icon: Brain, tourId: 'nav-graph' },
    { id: 'books', label: 'Books', icon: BookOpen, tourId: 'nav-books' },
    { id: 'cards', label: 'Cards', icon: Layers, tourId: 'nav-cards' },
    { id: 'exams', label: 'Exams', icon: GraduationCap, tourId: 'nav-exams' },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'feynman', label: 'Feynman', icon: Sparkles, tourId: 'nav-feynman' },
  ];

  return (
    <nav
      className="flex sm:hidden items-center justify-around bg-oled-panel border-t border-oled-border px-1 pt-1 pb-safe z-30 shrink-0 select-none overflow-x-auto no-scrollbar"
      aria-label="Mobile Navigation Bar"
    >
      {items.map((item) => {
        const Icon = item.icon;
        const isActive = currentTab === item.id;
        return (
          <button
            key={`mobile-nav-${item.id}`}
            type="button"
            data-tour={item.tourId}
            onClick={() => onSelectTab(item.id)}
            className={`relative flex flex-col items-center justify-center min-w-[48px] min-h-[48px] flex-1 px-1 py-1 rounded-xl transition ${
              isActive
                ? 'text-brand-400 bg-brand-500/10 font-semibold'
                : 'text-oled-muted active:bg-oled-hover'
            }`}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
          >
            {isActive && (
              <span className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-0.5 rounded-b-full bg-brand-400" />
            )}
            <Icon className="w-5 h-5" />
            <span className="text-[10px] mt-0.5 leading-none truncate max-w-full">
              {item.label}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={onOpenSettings}
        className={`relative flex flex-col items-center justify-center min-w-[48px] min-h-[48px] flex-1 px-1 py-1 rounded-xl transition ${
          currentTab === 'settings'
            ? 'text-brand-400 bg-brand-500/10 font-semibold'
            : 'text-oled-muted active:bg-oled-hover'
        }`}
        aria-label="Settings"
        aria-current={currentTab === 'settings' ? 'page' : undefined}
      >
        {currentTab === 'settings' && (
          <span className="absolute top-0 left-1/2 -translate-x-1/2 w-6 h-0.5 rounded-b-full bg-brand-400" />
        )}
        <Settings className="w-5 h-5" />
        <span className="text-[10px] mt-0.5 leading-none truncate max-w-full">Settings</span>
      </button>
    </nav>
  );
};
