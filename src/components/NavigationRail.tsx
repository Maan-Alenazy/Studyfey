import React from 'react';
import {
  FolderKanban,
  Brain,
  BookOpen,
  Layers,
  CheckSquare,
  Sparkles,
  Settings,
  PanelLeftClose,
} from 'lucide-react';
import type { WorkspaceTab } from '../types';

interface NavigationRailProps {
  currentTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenSettings: () => void;
  isOffline: boolean;
  isCollapsed?: boolean;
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
  const navItems: Array<{ id: WorkspaceTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'files', label: 'Files', icon: FolderKanban },
    { id: 'mind', label: 'My Mind', icon: Brain },
    { id: 'books', label: 'Books', icon: BookOpen },
    { id: 'cards', label: 'Cards', icon: Layers },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
    { id: 'feynman', label: 'Feynman', icon: Sparkles },
  ];

  return (
    <>
      {/* Desktop & Tablet Collapsible Sidebar (72px wide) */}
      {!isCollapsed && (
        <aside
          className="hidden md:flex flex-col items-center justify-start w-[72px] h-screen bg-oled-panel border-r border-oled-border py-3 z-40 select-none flex-shrink-0 overflow-y-auto"
          aria-label="Navigation Rail"
        >
          {/* Top: Geometric SF Logo Badge & Collapse Trigger */}
          <div className="flex flex-col items-center">
            <div
              className="w-11 h-11 rounded-xl bg-gradient-to-tr from-brand-500 via-accent-500 to-cyan-400 p-[1.5px] shadow-lg shadow-brand-500/20 cursor-pointer transition hover:scale-105 active:scale-95"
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
                className="mt-2 p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition active:scale-95"
                title="Collapse Left Toolbar"
                aria-label="Collapse Left Toolbar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Upper Navigation Items + Settings Positioned Higher Up */}
          <nav className="flex flex-col items-center gap-1.5 mt-3 w-full px-2">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = currentTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onSelectTab(item.id)}
                  className={`relative group flex flex-col items-center justify-center w-14 h-12 rounded-xl transition-all duration-200 ${
                    isActive
                      ? 'bg-brand-500/15 text-brand-400 font-semibold shadow-inner'
                      : 'text-oled-muted hover:text-zinc-200 hover:bg-oled-hover'
                  }`}
                  title={item.label}
                >
                  {/* Active Indicator Pill on the left edge */}
                  {isActive && (
                    <span className="absolute left-[-8px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded-r-full bg-brand-400 shadow-sm shadow-brand-400/50" />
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
              onClick={onOpenSettings}
              className={`relative group w-14 h-12 rounded-xl flex flex-col items-center justify-center transition-all duration-200 active:scale-95 ${
                currentTab === 'settings'
                  ? 'bg-brand-500/15 text-brand-400 font-semibold shadow-inner'
                  : 'text-oled-muted hover:text-zinc-200 hover:bg-oled-hover'
              }`}
              title="Settings & Preferences"
            >
              {currentTab === 'settings' && (
                <span className="absolute left-[-8px] top-1/2 -translate-y-1/2 w-1.5 h-6 rounded-r-full bg-brand-400 shadow-sm shadow-brand-400/50" />
              )}
              <Settings className={`w-5 h-5 transition-transform group-hover:scale-110 ${currentTab === 'settings' ? 'text-brand-300' : ''}`} />
              <span className="text-[10px] mt-0.5 tracking-tight leading-none scale-90">
                Settings
              </span>
            </button>
          </nav>

          {/* Bottom: Live Offline Ready Indicator */}
          <div className="mt-auto pt-3 flex flex-col items-center">
            <div
              className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-[10px] font-medium cursor-default"
              title="100% Local-First & Offline Ready via IndexedDB"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            </div>
          </div>
        </aside>
      )}

      {/* Mobile Portrait Bottom Navigation Bar */}
      <nav
        className="md:hidden fixed bottom-0 left-0 right-0 h-16 bg-oled-panel border-t border-oled-border flex items-center justify-around px-2 z-40 select-none pb-safe"
        aria-label="Bottom Navigation"
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = currentTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
                isActive ? 'text-brand-400 font-semibold' : 'text-oled-muted'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] mt-0.5">{item.label}</span>
            </button>
          );
        })}
        <button
          onClick={onOpenSettings}
          className={`flex flex-col items-center justify-center flex-1 py-1 transition ${
            currentTab === 'settings'
              ? 'text-brand-400 font-semibold'
              : 'text-oled-muted hover:text-zinc-200'
          }`}
        >
          <Settings className="w-5 h-5" />
          <span className="text-[10px] mt-0.5">Settings</span>
        </button>
      </nav>
    </>
  );
};
