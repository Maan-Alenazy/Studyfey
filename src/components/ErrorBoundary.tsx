import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw, Download } from 'lucide-react';
import { db } from '../db';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('StudyFey ErrorBoundary caught an unhandled error:', error, errorInfo);
  }

  private handleExportAndReset = async () => {
    try {
      // Attempt emergency backup
      const backupData = {
        folders: await db.folders.toArray(),
        notes: await db.notes.toArray(),
        strokes: await db.strokes.toArray(),
        mindNodes: await db.mindNodes.toArray(),
        mindEdges: await db.mindEdges.toArray(),
        books: await db.books.toArray(),
        decks: await db.decks.toArray(),
        cards: await db.cards.toArray(),
        tasks: await db.tasks.toArray(),
        feynmanSessions: await db.feynmanSessions.toArray(),
        exportedAt: new Date().toISOString(),
      };

      const blob = new Blob([JSON.stringify(backupData, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `studyfey-emergency-backup-${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      console.warn('Emergency backup failed:', e);
    }

    if (window.confirm('Reset local database? This will clear corrupted tables and reload starter content.')) {
      await db.delete();
      window.location.reload();
    }
  };

  private handleReload = () => {
    this.setState({ hasError: false, error: null });
    window.location.reload();
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="flex flex-col items-center justify-center min-h-screen bg-oled-bg text-oled-text p-6 text-center">
          <div className="w-16 h-16 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center justify-center text-red-400 mb-4">
            <AlertTriangle className="w-8 h-8" />
          </div>
          <h1 className="text-2xl font-bold mb-2">Vault Recovery Mode</h1>
          <p className="text-oled-muted text-sm max-w-md mb-4">
            StudyFey encountered an unexpected state. Your local data remains safe in IndexedDB.
          </p>

          <div className="bg-oled-panel border border-oled-border rounded-xl p-3 text-xs font-mono text-red-300 max-w-lg overflow-x-auto mb-6 text-left w-full">
            {this.state.error?.message || 'Unknown application error'}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={this.handleReload}
              className="px-4 py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-medium text-sm flex items-center gap-2 transition"
            >
              <RotateCcw className="w-4 h-4" />
              Reload Application
            </button>
            <button
              onClick={this.handleExportAndReset}
              className="px-4 py-2.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 border border-oled-border font-medium text-sm flex items-center gap-2 transition"
            >
              <Download className="w-4 h-4" />
              Emergency Backup & Reset
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
