import React, { useState, useEffect, useRef } from 'react';
import {
  Brain,
  Plus,
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Grid,
  CheckCircle,
  Clock,
  Circle,
  ExternalLink,
  Trash2,
  X,
  Link as LinkIcon,
  BookOpen,
  Layers,
} from 'lucide-react';
import { db } from '../db';
import type { MindNode, MindEdge, Note, Deck } from '../types';

interface MindWorkspaceProps {
  onOpenNote?: (noteId: string) => void;
  onOpenDeck?: (deckId: string) => void;
}

export const MindWorkspace: React.FC<MindWorkspaceProps> = ({
  onOpenNote,
  onOpenDeck,
}) => {
  const [nodes, setNodes] = useState<MindNode[]>([]);
  const [edges, setEdges] = useState<MindEdge[]>([]);
  const [notesList, setNotesList] = useState<Note[]>([]);
  const [decksList, setDecksList] = useState<Deck[]>([]);

  // Selected node for inspector
  const [selectedNode, setSelectedNode] = useState<MindNode | null>(null);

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

  // Load from IndexedDB
  useEffect(() => {
    loadGraph();
  }, []);

  const loadGraph = async () => {
    try {
      const [n, e, allNotes, allDecks] = await Promise.all([
        db.mindNodes.toArray(),
        db.mindEdges.toArray(),
        db.notes.toArray(),
        db.decks.toArray(),
      ]);
      setNodes(n);
      setEdges(e);
      setNotesList(allNotes);
      setDecksList(allDecks);
    } catch (err) {
      console.warn('Failed to load mind map graph:', err);
    }
  };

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
    // Check if background click (not on node)
    if ((e.target as HTMLElement).closest('.mind-node')) return;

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

    // Check if edge already exists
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

  const resetView = () => {
    setPan({ x: 100, y: 100 });
    setZoom(1);
  };

  // Mastery styling helper
  const getMasteryColor = (mastery: MindNode['mastery']) => {
    switch (mastery) {
      case 'Mastered':
        return { border: 'border-emerald-500', bg: 'bg-emerald-500/15', text: 'text-emerald-400', badge: 'bg-emerald-500/20 text-emerald-300' };
      case 'Reviewing':
        return { border: 'border-amber-500', bg: 'bg-amber-500/15', text: 'text-amber-400', badge: 'bg-amber-500/20 text-amber-300' };
      case 'Unlearned':
      default:
        return { border: 'border-brand-500', bg: 'bg-brand-500/15', text: 'text-brand-400', badge: 'bg-brand-500/20 text-brand-300' };
    }
  };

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
          backgroundImage:
            'radial-gradient(circle, #27272a 1px, transparent 1px)',
          backgroundSize: `${32 * zoom}px ${32 * zoom}px`,
          backgroundPosition: `${pan.x}px ${pan.y}px`,
        }}
      />

      {/* Floating Toolbar Top-Left */}
      <div className="absolute top-4 left-4 z-20 flex items-center gap-2 bg-oled-panel/90 backdrop-blur-md border border-oled-border rounded-2xl p-2 shadow-xl">
        <div className="flex items-center gap-1.5 px-2">
          <Brain className="w-5 h-5 text-accent-400" />
          <span className="text-xs font-bold text-white uppercase tracking-wider">
            My Mind Graph
          </span>
        </div>

        <div className="h-4 w-[1px] bg-oled-border mx-1" />

        <button
          onClick={resetView}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Reset View"
        >
          <RotateCcw className="w-4 h-4" />
        </button>

        <button
          onClick={() => setZoom((z) => Math.min(z + 0.15, 3.0))}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Zoom In"
        >
          <ZoomIn className="w-4 h-4" />
        </button>

        <button
          onClick={() => setZoom((z) => Math.max(z - 0.15, 0.3))}
          className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          title="Zoom Out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>

        <button
          onClick={() => setSnapToGrid(!snapToGrid)}
          className={`p-1.5 rounded-lg transition ${
            snapToGrid ? 'bg-brand-500/20 text-brand-300' : 'text-oled-muted hover:text-white'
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
      <div className="hidden sm:flex absolute top-4 left-1/2 -translate-x-1/2 z-20 items-center gap-2 px-3 py-1 bg-oled-panel/80 backdrop-blur border border-oled-border rounded-full text-xs text-oled-muted pointer-events-none">
        <span>Double-click to create concept</span>
        <span>•</span>
        <span>Drag handle to link concepts</span>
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

          {/* Render Connections */}
          {edges.map((edge) => {
            const source = nodes.find((n) => n.id === edge.source);
            const target = nodes.find((n) => n.id === edge.target);
            if (!source || !target) return null;

            const midX = (source.x + target.x) / 2 + 80;
            const midY = (source.y + target.y) / 2 + 30;

            return (
              <g key={edge.id} className="group cursor-pointer">
                <line
                  x1={source.x + 80}
                  y1={source.y + 30}
                  x2={target.x + 80}
                  y2={target.y + 30}
                  stroke="#52525b"
                  strokeWidth="2"
                  strokeDasharray="4 2"
                  markerEnd="url(#arrowhead)"
                  className="transition group-hover:stroke-brand-400 group-hover:stroke-[3]"
                />
                {/* Edge Label */}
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
                {/* Edge delete button */}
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

          {/* Active linking draft line */}
          {connectingSourceId && (
            (() => {
              const src = nodes.find((n) => n.id === connectingSourceId);
              if (!src) return null;
              return (
                <line
                  x1={src.x + 80}
                  y1={src.y + 30}
                  x2={mousePos.x}
                  y2={mousePos.y}
                  stroke="#22d3ee"
                  strokeWidth="2.5"
                  strokeDasharray="5 5"
                />
              );
            })()
          )}
        </svg>

        {/* Nodes Layer */}
        {nodes.map((node) => {
          const isSelected = selectedNode?.id === node.id;
          const mastery = getMasteryColor(node.mastery);

          return (
            <div
              key={node.id}
              onPointerDown={(e) => handleNodePointerDown(node, e)}
              onClick={() => setSelectedNode(node)}
              style={{
                transform: `translate(${node.x}px, ${node.y}px)`,
                width: '180px',
              }}
              className={`mind-node absolute pointer-events-auto p-3 rounded-2xl bg-oled-card border shadow-xl transition-shadow cursor-grab active:cursor-grabbing ${
                isSelected
                  ? 'border-brand-400 ring-2 ring-brand-400/50 shadow-brand-500/20'
                  : `${mastery.border} hover:border-zinc-500`
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${mastery.badge}`}>
                  {node.mastery}
                </span>

                {/* Connection Handle Button */}
                <button
                  onClick={(e) => {
                    if (connectingSourceId) {
                      handleFinishConnect(node.id, e);
                    } else {
                      handleStartConnect(node.id, e);
                    }
                  }}
                  className={`w-6 h-6 rounded-full flex items-center justify-center transition ${
                    connectingSourceId === node.id
                      ? 'bg-cyan-400 text-black animate-ping'
                      : 'bg-zinc-800 text-zinc-300 hover:bg-brand-500 hover:text-white'
                  }`}
                  title={connectingSourceId ? 'Click to connect' : 'Drag to link to another node'}
                >
                  <LinkIcon className="w-3 h-3" />
                </button>
              </div>

              {/* Node Title */}
              <h4 className="text-sm font-bold text-white truncate">{node.label}</h4>

              {/* Quick links indicators */}
              <div className="flex items-center gap-2 mt-2 pt-1 border-t border-oled-border text-[10px] text-oled-muted">
                {node.linkedNoteId && (
                  <span className="flex items-center gap-1 text-brand-300">
                    <BookOpen className="w-3 h-3" /> Note
                  </span>
                )}
                {node.linkedDeckId && (
                  <span className="flex items-center gap-1 text-accent-300">
                    <Layers className="w-3 h-3" /> Deck
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Slide-over Node Inspector (bottom sheet on phones, side panel on sm+) */}
      {selectedNode && (
        <aside className="absolute inset-x-0 bottom-0 h-[68dvh] rounded-t-2xl border-t pb-safe sm:pb-5 sm:inset-y-0 sm:right-0 sm:left-auto sm:h-full sm:w-80 sm:rounded-none sm:border-t-0 sm:border-l bg-oled-panel border-oled-border z-30 flex flex-col p-4 sm:p-5 shadow-2xl animate-in slide-in-from-bottom sm:slide-in-from-right duration-200">
          <div className="sm:hidden flex justify-center pb-2 flex-shrink-0">
            <div className="w-10 h-1 rounded-full bg-zinc-700" />
          </div>
          <div className="flex items-center justify-between pb-3 border-b border-oled-border flex-shrink-0">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Brain className="w-4 h-4 text-brand-400" />
              Concept Inspector
            </h3>
            <button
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
                onChange={(e) => handleUpdateNode({ label: e.target.value })}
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
                    onClick={() => handleUpdateNode({ mastery: lvl })}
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

            {/* Notes / Concept Summary */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                Concept Notes & Formulas
              </label>
              <textarea
                value={selectedNode.notes || ''}
                onChange={(e) => handleUpdateNode({ notes: e.target.value })}
                placeholder="Key definitions, KaTeX formulas, or recall prompts..."
                rows={4}
                className="w-full bg-oled-card border border-oled-border rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:border-brand-500 resize-none leading-relaxed"
              />
            </div>

            {/* Linked Note in Files */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                Linked Note in Files
              </label>
              <select
                value={selectedNode.linkedNoteId || ''}
                onChange={(e) => handleUpdateNode({ linkedNoteId: e.target.value || undefined })}
                className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500 mb-2"
              >
                <option value="">(None)</option>
                {notesList.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>

              {selectedNode.linkedNoteId && onOpenNote && (
                <button
                  onClick={() => onOpenNote(selectedNode.linkedNoteId!)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-brand-500/15 border border-brand-500/25 text-brand-300 text-xs font-medium hover:bg-brand-500/25 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Jump to Note Studio
                </button>
              )}
            </div>

            {/* Linked Deck in Cards */}
            <div>
              <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                Linked Flashcard Deck
              </label>
              <select
                value={selectedNode.linkedDeckId || ''}
                onChange={(e) => handleUpdateNode({ linkedDeckId: e.target.value || undefined })}
                className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500 mb-2"
              >
                <option value="">(None)</option>
                {decksList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>

              {selectedNode.linkedDeckId && onOpenDeck && (
                <button
                  onClick={() => onOpenDeck(selectedNode.linkedDeckId!)}
                  className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-accent-500/15 border border-accent-500/25 text-accent-300 text-xs font-medium hover:bg-accent-500/25 transition"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Study Linked Deck
                </button>
              )}
            </div>
          </div>

          {/* Delete Node Footer */}
          <div className="pt-3 border-t border-oled-border">
            <button
              onClick={() => handleDeleteNode(selectedNode.id)}
              className="w-full flex items-center justify-center gap-2 py-2 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 text-xs font-medium transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Node
            </button>
          </div>
        </aside>
      )}
    </div>
  );
};
