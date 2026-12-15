import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Brain,
  Plus,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Grid,
  ExternalLink,
  Trash2,
  X,
  Link as LinkIcon,
  BookOpen,
  Layers,
  FileText,
  GraduationCap,
  Paperclip,
} from 'lucide-react';
import { db } from '../db';
import { listExams } from '../db/examsStore';
import type {
  Book,
  Deck,
  Exam,
  MindEdge,
  MindMapAttachment,
  MindNode,
  Note,
} from '../types';
import { getEffectiveMindAttachments } from '../utils/folderTree';
import { VAULT_RESTORED_EVENT } from '../utils/vaultBackup';
import { AttachResourceModal } from '../components/mind/AttachResourceModal';

interface MindWorkspaceProps {
  initialSelectedNodeId?: string;
  onConsumeInitialNode?: () => void;
  onOpenNote?: (noteId: string) => void;
  onOpenDeck?: (deckId: string) => void;
  onOpenAttachment?: (
    attachment: MindMapAttachment,
    sourceNode: { id: string; label: string }
  ) => void;
}

export const MindWorkspace: React.FC<MindWorkspaceProps> = ({
  initialSelectedNodeId,
  onConsumeInitialNode,
  onOpenNote,
  onOpenDeck,
  onOpenAttachment,
}) => {
  const [nodes, setNodes] = useState<MindNode[]>([]);
  const [edges, setEdges] = useState<MindEdge[]>([]);
  const [notesList, setNotesList] = useState<Note[]>([]);
  const [decksList, setDecksList] = useState<Deck[]>([]);
  const [booksList, setBooksList] = useState<Book[]>([]);
  const [examsList, setExamsList] = useState<Exam[]>([]);

  // Selected node for inspector + Attach Resource modal
  const [selectedNode, setSelectedNode] = useState<MindNode | null>(null);
  const [isAttachModalOpen, setIsAttachModalOpen] = useState<boolean>(false);

  // Pan & Zoom transform state
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState<number>(1);
  const [snapToGrid, setSnapToGrid] = useState<boolean>(true);

  // Connection dragging state
  const [connectingSourceId, setConnectingSourceId] = useState<string | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });

  // Panning interaction state
  const isPanningRef = useRef(false);
  const panStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const draggingNodeIdRef = useRef<string | null>(null);
  const dragOffsetRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const containerRef = useRef<HTMLDivElement | null>(null);

  const resourceLookups = useMemo(
    () => ({
      notesById: new Map(notesList.map((n) => [n.id, n])),
      decksById: new Map(decksList.map((d) => [d.id, d])),
      booksById: new Map(booksList.map((b) => [b.id, b])),
      examsById: new Map(examsList.map((ex) => [ex.id, ex])),
    }),
    [notesList, decksList, booksList, examsList]
  );

  // Load from IndexedDB + refresh when vault backup is restored
  useEffect(() => {
    void loadGraph();
    const onVaultRestored = () => void loadGraph();
    window.addEventListener(VAULT_RESTORED_EVENT, onVaultRestored);
    return () => window.removeEventListener(VAULT_RESTORED_EVENT, onVaultRestored);
  }, []);

  const loadGraph = async () => {
    try {
      const [n, e, allNotes, allDecks, allBooks, allExams] = await Promise.all([
        db.mindNodes.toArray(),
        db.mindEdges.toArray(),
        db.notes.toArray(),
        db.decks.toArray(),
        db.books.toArray(),
        listExams().catch(() => [] as Exam[]),
      ]);
      setNodes(n);
      setEdges(e);
      setNotesList(allNotes);
      setDecksList(allDecks);
      setBooksList(allBooks);
      setExamsList(allExams);
    } catch (err) {
      console.warn('Failed to load mind map graph:', err);
    }
  };

  // Focus & center camera when returning from an attached resource via "Back to Mind Map"
  useEffect(() => {
    if (!initialSelectedNodeId || nodes.length === 0) return;
    const match = nodes.find((n) => n.id === initialSelectedNodeId);
    if (!match) return;
    setSelectedNode(match);
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect) {
      setPan({
        x: Math.round(rect.width / 2 - (match.x + 100) * zoom),
        y: Math.round(rect.height / 2 - (match.y + 45) * zoom),
      });
    }
    onConsumeInitialNode?.();
  }, [initialSelectedNodeId, nodes, zoom, onConsumeInitialNode]);

  // Convert screen coordinates to world coordinates
  const screenToWorld = (screenX: number, screenY: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    const offsetX = rect ? screenX - rect.left : screenX;
    const offsetY = rect ? screenY - rect.top : screenY;

    return {
      x: (offsetX - pan.x) / zoom,
      y: (offsetY - pan.y) / zoom,
    };
  };

  // Double tap / double click to spawn node
  const handleDoubleClick = async (e: React.MouseEvent) => {
    if (draggingNodeIdRef.current || connectingSourceId) return;
    if ((e.target as HTMLElement).closest('.mind-node')) return;

    const world = screenToWorld(e.clientX, e.clientY);
    const gridX = snapToGrid ? Math.round(world.x / 20) * 20 : Math.round(world.x);
    const gridY = snapToGrid ? Math.round(world.y / 20) * 20 : Math.round(world.y);

    const newNode: MindNode = {
      id: `node-${Date.now()}`,
      label: 'New Concept',
      x: gridX,
      y: gridY,
      mastery: 'Unlearned',
      notes: '',
      attachments: [],
      color: '#06b6d4',
    };

    await db.mindNodes.add(newNode);
    setNodes((prev) => [...prev, newNode]);
    setSelectedNode(newNode);
  };

  // Quick "+ Concept" button in toolbar
  const handleCreateCenteredNode = async () => {
    const rect = containerRef.current?.getBoundingClientRect();
    const cx = rect ? (rect.width / 2 - pan.x) / zoom - 90 : 120;
    const cy = rect ? (rect.height / 2 - pan.y) / zoom - 40 : 120;
    const gridX = snapToGrid ? Math.round(cx / 20) * 20 : Math.round(cx);
    const gridY = snapToGrid ? Math.round(cy / 20) * 20 : Math.round(cy);

    const newNode: MindNode = {
      id: `node-${Date.now()}`,
      label: 'New Concept',
      x: gridX,
      y: gridY,
      mastery: 'Unlearned',
      notes: '',
      attachments: [],
      color: '#06b6d4',
    };

    await db.mindNodes.add(newNode);
    setNodes((prev) => [...prev, newNode]);
    setSelectedNode(newNode);
  };

  // Pan & Zoom Handlers
  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
    const newZoom = Math.min(Math.max(zoom * zoomFactor, 0.3), 3.0);
    setZoom(newZoom);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('.mind-node')) return;
    if ((e.target as HTMLElement).closest('[data-mind-ui="true"]')) return;

    if (e.pointerType === 'pen' && connectingSourceId) return;

    isPanningRef.current = true;
    panStartRef.current = { x: e.clientX - pan.x, y: e.clientY - pan.y };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const world = screenToWorld(e.clientX, e.clientY);
    setMousePos(world);

    if (isPanningRef.current) {
      setPan({
        x: e.clientX - panStartRef.current.x,
        y: e.clientY - panStartRef.current.y,
      });
      return;
    }

    if (draggingNodeIdRef.current) {
      const rawX = world.x - dragOffsetRef.current.x;
      const rawY = world.y - dragOffsetRef.current.y;
      const newX = snapToGrid ? Math.round(rawX / 20) * 20 : rawX;
      const newY = snapToGrid ? Math.round(rawY / 20) * 20 : rawY;

      setNodes((prev) =>
        prev.map((n) => (n.id === draggingNodeIdRef.current ? { ...n, x: newX, y: newY } : n))
      );
    }
  };

  const handlePointerUp = async () => {
    isPanningRef.current = false;

    if (draggingNodeIdRef.current) {
      const moved = nodes.find((n) => n.id === draggingNodeIdRef.current);
      if (moved) {
        await db.mindNodes.update(moved.id, { x: moved.x, y: moved.y });
      }
      draggingNodeIdRef.current = null;
    }
  };

  // Node Drag Start
  const handleNodePointerDown = (node: MindNode, e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-mind-pill="true"]')) return;
    e.stopPropagation();
    setSelectedNode(node);

    const world = screenToWorld(e.clientX, e.clientY);
    draggingNodeIdRef.current = node.id;
    dragOffsetRef.current = {
      x: world.x - node.x,
      y: world.y - node.y,
    };
  };

  // Start connecting from node handle
  const handleStartConnect = (nodeId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setConnectingSourceId(nodeId);
  };

  // Finish connecting to target node
  const handleFinishConnect = async (targetId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!connectingSourceId || connectingSourceId === targetId) {
      setConnectingSourceId(null);
      return;
    }

    const exists = edges.some(
      (edge) =>
        (edge.source === connectingSourceId && edge.target === targetId) ||
        (edge.source === targetId && edge.target === connectingSourceId)
    );

    if (!exists) {
      const newEdge: MindEdge = {
        id: `edge-${Date.now()}`,
        source: connectingSourceId,
        target: targetId,
        label: 'relates to',
      };
      await db.mindEdges.add(newEdge);
      setEdges((prev) => [...prev, newEdge]);
    }
    setConnectingSourceId(null);
  };

  // Delete node
  const handleDeleteNode = async (id: string) => {
    await db.mindNodes.delete(id);
    await db.mindEdges.where('source').equals(id).delete();
    await db.mindEdges.where('target').equals(id).delete();
    setNodes((prev) => prev.filter((n) => n.id !== id));
    setEdges((prev) => prev.filter((e) => e.source !== id && e.target !== id));
    if (selectedNode?.id === id) setSelectedNode(null);
  };

  // Delete edge
  const handleDeleteEdge = async (edgeId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    await db.mindEdges.delete(edgeId);
    setEdges((prev) => prev.filter((e) => e.id !== edgeId));
  };

  // Update node in inspector
  const handleUpdateNode = async (updates: Partial<MindNode>) => {
    if (!selectedNode) return;
    const updated = { ...selectedNode, ...updates };
    setSelectedNode(updated);
    setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    await db.mindNodes.update(updated.id, updates);
  };

  // Attach resource to selected node
  const handleAttachResource = async (attachment: MindMapAttachment) => {
    if (!selectedNode) return;
    const current = getEffectiveMindAttachments(selectedNode, resourceLookups);
    const exists = current.some(
      (a) =>
        a.type === attachment.type &&
        a.targetId === attachment.targetId &&
        (a.type !== 'book' || (a.pageNumber ?? undefined) === attachment.pageNumber)
    );
    if (exists) return;

    const nextAttachments = [...current, attachment];
    const updates: Partial<MindNode> = {
      attachments: nextAttachments,
      // Keep legacy single links populated for backwards compatibility with older viewers
      ...(attachment.type === 'note' && !selectedNode.linkedNoteId
        ? { linkedNoteId: attachment.targetId }
        : {}),
      ...(attachment.type === 'deck' && !selectedNode.linkedDeckId
        ? { linkedDeckId: attachment.targetId }
        : {}),
    };
    await handleUpdateNode(updates);
  };

  // Remove resource from selected node
  const handleRemoveAttachment = async (attachmentId: string) => {
    if (!selectedNode) return;
    const current = getEffectiveMindAttachments(selectedNode, resourceLookups);
    const removed = current.find((a) => a.id === attachmentId);
    const nextAttachments = current.filter((a) => a.id !== attachmentId);
    const updates: Partial<MindNode> = {
      attachments: nextAttachments,
      ...(removed?.type === 'note' && selectedNode.linkedNoteId === removed.targetId
        ? {
            linkedNoteId:
              nextAttachments.find((a) => a.type === 'note')?.targetId ?? undefined,
          }
        : {}),
      ...(removed?.type === 'deck' && selectedNode.linkedDeckId === removed.targetId
        ? {
            linkedDeckId:
              nextAttachments.find((a) => a.type === 'deck')?.targetId ?? undefined,
          }
        : {}),
    };
    await handleUpdateNode(updates);
  };

  // Update target page number for an attached book
  const handleUpdateBookAttachmentPage = async (attachmentId: string, rawVal: string) => {
    if (!selectedNode) return;
    const parsed = rawVal.trim() ? parseInt(rawVal, 10) : undefined;
    const validPage =
      parsed && Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : undefined;
    const current = getEffectiveMindAttachments(selectedNode, resourceLookups);
    const nextAttachments = current.map((a) =>
      a.id === attachmentId ? { ...a, pageNumber: validPage } : a
    );
    await handleUpdateNode({ attachments: nextAttachments });
  };

  const handleOpenResourcePill = (
    att: MindMapAttachment,
    node: MindNode,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    if (onOpenAttachment) {
      onOpenAttachment(att, { id: node.id, label: node.label });
      return;
    }
    if (att.type === 'note' && onOpenNote) {
      onOpenNote(att.targetId);
    } else if (att.type === 'deck' && onOpenDeck) {
      onOpenDeck(att.targetId);
    }
  };

  const resetView = () => {
    setPan({ x: 100, y: 100 });
    setZoom(1);
  };

  const getMasteryColor = (mastery: MindNode['mastery']) => {
    switch (mastery) {
      case 'Mastered':
        return {
          border: 'border-emerald-500',
          bg: 'bg-emerald-500/15',
          text: 'text-emerald-400',
          badge: 'bg-emerald-500/20 text-emerald-300',
        };
      case 'Reviewing':
        return {
          border: 'border-amber-500',
          bg: 'bg-amber-500/15',
          text: 'text-amber-400',
          badge: 'bg-amber-500/20 text-amber-300',
        };
      case 'Unlearned':
      default:
        return {
          border: 'border-brand-500',
          bg: 'bg-brand-500/15',
          text: 'text-brand-400',
          badge: 'bg-brand-500/20 text-brand-300',
        };
    }
  };

  const getAttachmentVisuals = (type: MindMapAttachment['type']) => {
    switch (type) {
      case 'note':
        return {
          icon: <FileText className="w-3 h-3 flex-shrink-0" />,
          pillClass:
            'bg-sky-500/15 border-sky-500/35 text-sky-200 hover:bg-sky-500/30',
          label: 'Note',
        };
      case 'deck':
        return {
          icon: <Layers className="w-3 h-3 flex-shrink-0" />,
          pillClass:
            'bg-amber-500/15 border-amber-500/35 text-amber-200 hover:bg-amber-500/30',
          label: 'Deck',
        };
      case 'book':
        return {
          icon: <BookOpen className="w-3 h-3 flex-shrink-0" />,
          pillClass:
            'bg-emerald-500/15 border-emerald-500/35 text-emerald-200 hover:bg-emerald-500/30',
          label: 'Book',
        };
      case 'exam':
        return {
          icon: <GraduationCap className="w-3 h-3 flex-shrink-0" />,
          pillClass:
            'bg-violet-500/15 border-violet-500/35 text-violet-200 hover:bg-violet-500/30',
          label: 'Exam',
        };
    }
  };

  const selectedAttachments = useMemo(
    () =>
      selectedNode
        ? getEffectiveMindAttachments(selectedNode, resourceLookups)
        : [],
    [selectedNode, resourceLookups]
  );

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onDoubleClick={handleDoubleClick}
      className="relative w-full h-full bg-oled-bg overflow-hidden select-none cursor-grab active:cursor-grabbing"
      style={{ touchAction: 'none' }}
    >
      {/* Background Subtle Grid Pattern */}
      <div
        className="absolute inset-0 pointer-events-none opacity-30"
        style={{
          backgroundImage: 'radial-gradient(circle, #27272a 1px, transparent 1px)',
          backgroundSize: `${32 * zoom}px ${32 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      />

      {/* Floating Toolbar Top-Left */}
      <div
        data-mind-ui="true"
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute top-4 left-4 z-20 flex flex-wrap items-center gap-1.5 bg-oled-panel/90 backdrop-blur-md border border-oled-border rounded-2xl p-2 shadow-xl max-w-[calc(100%-2rem)]"
      >
        <div className="flex items-center gap-1.5 px-2">
          <Brain className="w-5 h-5 text-accent-400" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            My Mind Graph
          </span>
        </div>

        <div className="h-4 w-[1px] bg-oled-border mx-0.5" />

        <button
          type="button"
          onClick={() => void handleCreateCenteredNode()}
          className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-500/20 hover:bg-brand-500/30 border border-brand-500/35 text-brand-200 text-xs font-semibold transition"
          title="Add New Concept Bubble"
        >
          <Plus className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Concept</span>
        </button>

        {selectedNode && (
          <button
            type="button"
            onClick={() => setIsAttachModalOpen(true)}
            className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold transition"
            title="Attach Notes, Flashcard Decks, Books/PDFs, or Exams to this bubble"
          >
            <Paperclip className="w-3.5 h-3.5" />
            <span>Attach Resource</span>
          </button>
        )}

        <button
          type="button"
          onClick={resetView}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Reset View"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(z + 0.15, 3.0))}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Zoom In"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(z - 0.15, 0.3))}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Zoom Out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={() => setSnapToGrid(!snapToGrid)}
          className={`p-1.5 rounded-lg transition ${
            snapToGrid
              ? 'bg-brand-500/20 text-brand-300'
              : 'text-oled-muted hover:text-white'
          }`}
          title={snapToGrid ? 'Snap to Grid: ON' : 'Snap to Grid: OFF'}
        >
          <Grid className="w-4 h-4" />
        </button>

        <span className="text-[11px] font-mono text-oled-muted px-1">
          {Math.round(zoom * 100)}%
        </span>
      </div>

      {/* Instruction pill at top center */}
      <div className="hidden lg:flex absolute top-4 left-1/2 -translate-x-1/2 z-10 items-center gap-2 px-3 py-1 bg-oled-panel/80 backdrop-blur border border-oled-border rounded-full text-xs text-oled-muted pointer-events-none">
        <span>Double-click to create concept</span>
        <span>•</span>
        <span>Tap any attached pill to jump straight to it</span>
      </div>

      {/* Canvas / SVG Transform Layer */}
      <div
        className="absolute origin-top-left pointer-events-none w-full h-full"
        style={{
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* SVG Edges Layer */}
        <svg className="absolute inset-0 w-[5000px] h-[5000px] overflow-visible pointer-events-auto">
          <defs>
            <marker
              id="arrowhead"
              markerWidth="10"
              markerHeight="7"
              refX="10"
              refY="3.5"
              orient="auto"
            >
              <polygon points="0 0, 10 3.5, 0 7" fill="#71717a" />
            </marker>
          </defs>

          {edges.map((edge) => {
            const source = nodes.find((n) => n.id === edge.source);
            const target = nodes.find((n) => n.id === edge.target);
            if (!source || !target) return null;

            const midX = (source.x + target.x) / 2 + 105;
            const midY = (source.y + target.y) / 2 + 36;

            return (
              <g key={edge.id} className="group cursor-pointer">
                <line
                  x1={source.x + 105}
                  y1={source.y + 36}
                  x2={target.x + 105}
                  y2={target.y + 36}
                  stroke="#52525b"
                  strokeWidth="2"
                  strokeDasharray="4 2"
                  markerEnd="url(#arrowhead)"
                  className="transition group-hover:stroke-brand-400 group-hover:stroke-[3]"
                />
                {edge.label && (
                  <text
                    x={midX}
                    y={midY}
                    fill="#a1a1aa"
                    fontSize="11"
                    textAnchor="middle"
                    className="bg-oled-bg px-1 font-mono"
                  >
                    {edge.label}
                  </text>
                )}
                <circle
                  cx={midX}
                  cy={midY - 12}
                  r="7"
                  fill="#ef4444"
                  className="opacity-0 group-hover:opacity-100 transition cursor-pointer"
                  onClick={(e) => handleDeleteEdge(edge.id, e)}
                />
              </g>
            );
          })}

          {connectingSourceId &&
            (() => {
              const src = nodes.find((n) => n.id === connectingSourceId);
              if (!src) return null;
              return (
                <line
                  x1={src.x + 105}
                  y1={src.y + 36}
                  x2={mousePos.x}
                  y2={mousePos.y}
                  stroke="#22d3ee"
                  strokeWidth="2.5"
                  strokeDasharray="5 5"
                />
              );
            })()}
        </svg>

        {/* Nodes Layer */}
        {nodes.map((node) => {
          const isSelected = selectedNode?.id === node.id;
          const mastery = getMasteryColor(node.mastery);
          const attachments = getEffectiveMindAttachments(node, resourceLookups);

          return (
            <div
              key={node.id}
              onPointerDown={(e) => handleNodePointerDown(node, e)}
              onClick={() => setSelectedNode(node)}
              style={{
                transform: `translate(${node.x}px, ${node.y}px)`,
                width: '216px',
              }}
              className={`mind-node absolute pointer-events-auto p-3 rounded-2xl bg-oled-card border shadow-xl transition-shadow cursor-grab active:cursor-grabbing ${
                isSelected
                  ? 'border-brand-400 ring-2 ring-brand-400/50 shadow-brand-500/20'
                  : `${mastery.border} hover:border-zinc-500`
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span
                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${mastery.badge}`}
                >
                  {node.mastery}
                </span>

                <div className="flex items-center gap-1">
                  {/* Quick Attach Button on Node */}
                  <button
                    type="button"
                    data-mind-pill="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNode(node);
                      setIsAttachModalOpen(true);
                    }}
                    className="w-6 h-6 rounded-full flex items-center justify-center bg-zinc-800 text-zinc-300 hover:bg-emerald-500 hover:text-white transition"
                    title="Attach Note, Deck, Book/PDF, or Exam"
                  >
                    <Paperclip className="w-3 h-3" />
                  </button>

                  {/* Connection Handle Button */}
                  <button
                    type="button"
                    data-mind-pill="true"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      if (connectingSourceId) {
                        void handleFinishConnect(node.id, e);
                      } else {
                        handleStartConnect(node.id, e);
                      }
                    }}
                    className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                      connectingSourceId === node.id
                        ? 'bg-cyan-400 text-black animate-ping'
                        : 'bg-zinc-800 text-zinc-300 hover:bg-brand-500 hover:text-white'
                    }`}
                    title={
                      connectingSourceId
                        ? 'Click to connect'
                        : 'Click to link to another node'
                    }
                  >
                    <LinkIcon className="w-3 h-3" />
                  </button>
                </div>
              </div>

              {/* Node Title */}
              <h4 className="text-sm font-bold text-white leading-snug line-clamp-2">
                {node.label}
              </h4>

              {/* Interactive Resource Attachment Pills */}
              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 mt-2.5 pt-2 border-t border-oled-border/80">
                  {attachments.map((att) => {
                    const vis = getAttachmentVisuals(att.type);
                    return (
                      <button
                        key={att.id}
                        type="button"
                        data-mind-pill="true"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={(e) => handleOpenResourcePill(att, node, e)}
                        className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full border text-[10px] font-semibold transition cursor-pointer ${vis.pillClass}`}
                        title={`Open ${vis.label}: ${att.title}${
                          att.pageNumber ? ` (p.${att.pageNumber})` : ''
                        }`}
                      >
                        {vis.icon}
                        <span className="truncate max-w-[115px]">{att.title}</span>
                        {att.type === 'book' && att.pageNumber && (
                          <span className="text-[9px] font-mono opacity-85 flex-shrink-0">
                            p.{att.pageNumber}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Slide-over Node Inspector (bottom sheet on phones, side panel on sm+) */}
      {selectedNode && (
        <aside
          data-mind-ui="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute inset-x-0 bottom-0 h-[68dvh] rounded-t-2xl border-t pb-safe sm:pb-5 sm:inset-y-0 sm:right-0 sm:left-auto sm:h-full sm:w-80 sm:rounded-none sm:border-t-0 sm:border-l bg-oled-panel border-oled-border z-30 flex flex-col p-4 sm:p-5 shadow-2xl animate-in slide-in-from-bottom sm:slide-in-from-right duration-200"
        >
          <div className="sm:hidden flex justify-center pb-2 flex-shrink-0">
            <div className="w-10 h-1 rounded-full bg-zinc-700" />
          </div>
          <div className="flex items-center justify-between pb-3 border-b border-oled-border flex-shrink-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Brain className="w-4 h-4 text-brand-400" />
              Concept Inspector
            </h3>
            <button
              type="button"
              onClick={() => setSelectedNode(null)}
              className="p-1.5 rounded-lg text-oled-muted hover:text-white"
              aria-label="Close Concept Inspector"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto py-4 space-y-4">
            {/* Label */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                Concept Name
              </label>
              <input
                type="text"
                value={selectedNode.label}
                onChange={(e) => void handleUpdateNode({ label: e.target.value })}
                className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-brand-500"
              />
            </div>

            {/* Mastery Level */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1.5">
                Mastery Level
              </label>
              <div className="grid grid-cols-3 gap-1 bg-oled-card p-1 rounded-xl border border-oled-border">
                {(['Unlearned', 'Reviewing', 'Mastered'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => void handleUpdateNode({ mastery: lvl })}
                    className={`py-1 text-xs rounded-lg font-medium transition ${
                      selectedNode.mastery === lvl
                        ? lvl === 'Mastered'
                          ? 'bg-emerald-500 text-white'
                          : lvl === 'Reviewing'
                          ? 'bg-amber-500 text-white'
                          : 'bg-brand-500 text-white'
                        : 'text-oled-muted hover:text-white'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
              </div>
            </div>

            {/* Attached Resources Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-[11px] uppercase font-bold text-oled-muted">
                  Attached Resources ({selectedAttachments.length})
                </label>
                <button
                  type="button"
                  onClick={() => setIsAttachModalOpen(true)}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold transition"
                >
                  <Paperclip className="w-3 h-3" />
                  <span>Attach Resource</span>
                </button>
              </div>

              {selectedAttachments.length === 0 ? (
                <button
                  type="button"
                  onClick={() => setIsAttachModalOpen(true)}
                  className="w-full p-3 rounded-xl border border-dashed border-oled-border hover:border-brand-500/50 bg-oled-card/40 text-center text-xs text-oled-muted hover:text-zinc-200 transition"
                >
                  Link Notes, Flashcard Decks, Books/PDF pages, or Exams to this concept.
                </button>
              ) : (
                <div className="space-y-1.5">
                  {selectedAttachments.map((att) => {
                    const vis = getAttachmentVisuals(att.type);
                    return (
                      <div
                        key={att.id}
                        className="p-2 rounded-xl bg-oled-card border border-oled-border space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={(e) =>
                              handleOpenResourcePill(att, selectedNode, e)
                            }
                            className="flex items-center gap-2 min-w-0 flex-1 text-left group"
                          >
                            <span
                              className={`w-6 h-6 rounded-lg border flex items-center justify-center flex-shrink-0 ${vis.pillClass}`}
                            >
                              {vis.icon}
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="text-xs font-semibold text-white group-hover:text-brand-300 truncate transition">
                                {att.title}
                              </p>
                              <p className="text-[10px] text-oled-muted">
                                {vis.label}
                                {att.type === 'book' && att.pageNumber
                                  ? ` • Page ${att.pageNumber}`
                                  : ''}
                              </p>
                            </div>
                            <ExternalLink className="w-3.5 h-3.5 text-oled-muted group-hover:text-brand-300 flex-shrink-0" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleRemoveAttachment(att.id)}
                            className="p-1 rounded-lg text-zinc-500 hover:text-red-400 hover:bg-red-500/10 transition flex-shrink-0"
                            title="Detach Resource"
                            aria-label={`Detach ${att.title}`}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {att.type === 'book' && (
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-oled-border/60">
                            <span className="text-[10px] text-oled-muted">
                              Target PDF/Book Page
                            </span>
                            <input
                              type="number"
                              min={1}
                              value={att.pageNumber ?? ''}
                              placeholder="Any"
                              onChange={(e) =>
                                void handleUpdateBookAttachmentPage(
                                  att.id,
                                  e.target.value
                                )
                              }
                              className="w-20 bg-oled-bg border border-oled-border rounded-lg px-2 py-0.5 text-[11px] text-white focus:outline-none focus:border-emerald-500"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Notes / Concept Summary */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                Concept Notes &amp; Formulas
              </label>
              <textarea
                value={selectedNode.notes || ''}
                onChange={(e) => void handleUpdateNode({ notes: e.target.value })}
                placeholder="Key definitions, KaTeX formulas, or recall prompts..."
                rows={4}
                className="w-full bg-oled-card border border-oled-border rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:border-brand-500 resize-none leading-relaxed"
              />
            </div>
          </div>

          {/* Delete Node Footer */}
          <div className="pt-3 border-t border-oled-border">
            <button
              type="button"
              onClick={() => void handleDeleteNode(selectedNode.id)}
              className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-medium transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Node
            </button>
          </div>
        </aside>
      )}

      {/* Searchable 4-Tab Resource Selector Modal */}
      {selectedNode && (
        <AttachResourceModal
          isOpen={isAttachModalOpen}
          nodeLabel={selectedNode.label}
          existingAttachments={selectedAttachments}
          notes={notesList}
          decks={decksList}
          books={booksList}
          exams={examsList}
          onClose={() => setIsAttachModalOpen(false)}
          onAttach={(att) => void handleAttachResource(att)}
        />
      )}
    </div>
  );
};
