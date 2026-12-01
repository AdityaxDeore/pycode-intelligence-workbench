"use client";

import React, { useMemo, useState } from "react";
import {
  ReactFlow,
  Controls,
  Background,
  MiniMap,
  Node,
  Edge,
  MarkerType,
  Handle,
  Position,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Code2,
  Copy,
  Filter,
  GitBranch,
  Layers,
  Network,
  Repeat,
  RotateCcw,
  Search,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import type {
  CallGraphData,
  CallGraphFunction,
  FunctionAnalysisSummary,
  RecursionComponentInfo,
  UnifiedScopeMetrics,
} from "@/types/analysis";
import {
  buildCallGraphLayout,
  buildRecursionLookup,
  CallGraphFilters,
  DEFAULT_CALL_GRAPH_FILTERS,
  filterCallGraph,
  formatCallEdgeLabel,
  normalizeCallGraph,
  UnresolvedTargetNodeData,
} from "@/lib/callGraphUtils";

interface CallGraphExplorerProps {
  rawCallGraph: unknown;
  analysisStatus?: string | null;
  functionAnalyses?: (FunctionAnalysisSummary | Record<string, unknown>)[];
  scopeMetrics?: UnifiedScopeMetrics[];
  onInspectScope?: (scopeId: string) => void;
}

interface FunctionFlowNodeData {
  func: CallGraphFunction;
  recursionComp?: RecursionComponentInfo;
  unresolvedOutgoingCount: number;
  isFocus: boolean;
  isSelected: boolean;
  complexity?: string;
}

interface UnresolvedFlowNodeData {
  unresolved: UnresolvedTargetNodeData;
  isSelected: boolean;
}

const FunctionCallNode = ({ data }: { data: FunctionFlowNodeData }) => {
  const { func, recursionComp, unresolvedOutgoingCount, isFocus, isSelected, complexity } = data;
  const isModule = func.func_id === "<module>" || func.func_type === "module";

  let containerStyle = "border-zinc-700 bg-zinc-900/95 text-zinc-100";
  let tagStyle = "bg-zinc-800 text-zinc-300 border-zinc-700";
  let tagText = func.func_type.toUpperCase();

  if (isModule) {
    containerStyle = "border-teal-500/50 bg-teal-950/40 text-teal-100";
    tagStyle = "bg-teal-500/15 text-teal-300 border-teal-500/30";
    tagText = "MODULE";
  } else if (recursionComp || func.is_recursive) {
    containerStyle = "border-indigo-500/60 bg-indigo-950/45 text-indigo-100";
    tagStyle = "bg-indigo-500/20 text-indigo-300 border-indigo-500/40";
    tagText = recursionComp?.is_mutual ? "MUTUAL REC" : "RECURSIVE";
  } else if (func.func_type === "method" || func.func_type === "property") {
    containerStyle = "border-purple-500/40 bg-purple-950/30 text-purple-100";
    tagStyle = "bg-purple-500/15 text-purple-300 border-purple-500/30";
  } else {
    containerStyle = "border-emerald-500/40 bg-emerald-950/30 text-emerald-100";
    tagStyle = "bg-emerald-500/15 text-emerald-300 border-emerald-500/30";
  }

  if (isSelected) {
    containerStyle += " ring-2 ring-emerald-400/80 shadow-emerald-500/20";
  } else if (isFocus) {
    containerStyle += " ring-2 ring-sky-400/70";
  }

  return (
    <div
      className={`px-3 py-2 rounded-lg border shadow-lg backdrop-blur min-w-[185px] max-w-[250px] transition ${containerStyle}`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!w-2 !h-2 !bg-zinc-500 !border-zinc-900"
      />
      <div className="flex items-center justify-between gap-2 mb-1">
        <span
          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${tagStyle}`}
        >
          {tagText}
        </span>
        <div className="flex items-center gap-1">
          {func.is_async && (
            <span className="text-[9px] font-mono px-1 py-0.2 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
              async
            </span>
          )}
          {func.lineno > 0 && (
            <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-black/40 text-zinc-400 border border-zinc-700/50">
              L{func.lineno}
            </span>
          )}
        </div>
      </div>

      <div
        className="text-xs font-mono font-semibold truncate text-zinc-100"
        title={func.qualified_name}
      >
        {isModule ? "<module>" : func.qualified_name}
      </div>

      <div className="flex items-center justify-between gap-2 mt-1 text-[10px] font-mono text-zinc-400">
        <span className="truncate">
          {isModule
            ? "Entrypoint"
            : `(${func.parameters.slice(0, 3).join(", ")}${func.parameters.length > 3 ? ", …" : ""})`}
        </span>
        {complexity && (
          <span className="text-emerald-300 shrink-0">{complexity}</span>
        )}
      </div>

      {(unresolvedOutgoingCount > 0 || recursionComp) && (
        <div className="flex flex-wrap items-center gap-1 mt-1.5">
          {recursionComp && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-mono px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
              <Repeat className="w-2.5 h-2.5" />
              SCC #{recursionComp.component_id}
            </span>
          )}
          {unresolvedOutgoingCount > 0 && (
            <span className="inline-flex items-center gap-0.5 text-[9px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30">
              <AlertTriangle className="w-2.5 h-2.5" />
              {unresolvedOutgoingCount} unres
            </span>
          )}
        </div>
      )}

      <Handle
        type="source"
        position={Position.Bottom}
        className="!w-2 !h-2 !bg-zinc-500 !border-zinc-900"
      />
    </div>
  );
};

const UnresolvedCallNode = ({ data }: { data: UnresolvedFlowNodeData }) => {
  const { unresolved, isSelected } = data;
  const baseStyle = unresolved.isBuiltin
    ? "border-dashed border-zinc-600 bg-zinc-900/80 text-zinc-300"
    : "border-dashed border-amber-500/60 bg-amber-950/35 text-amber-100";

  return (
    <div
      className={`px-3 py-2 rounded-lg border-2 shadow-md min-w-[165px] max-w-[230px] ${baseStyle} ${
        isSelected ? "ring-2 ring-amber-400/80" : ""
      }`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!w-2 !h-2 !bg-amber-400 !border-zinc-900"
      />
      <div className="flex items-center justify-between gap-2 mb-1">
        <span
          className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${
            unresolved.isBuiltin
              ? "bg-zinc-800 text-zinc-400 border-zinc-700"
              : "bg-amber-500/15 text-amber-300 border-amber-500/30"
          }`}
        >
          {unresolved.isBuiltin ? "BUILTIN" : "UNRESOLVED"}
        </span>
        <span className="text-[9px] font-mono text-zinc-400">
          {unresolved.lines.map((l) => `L${l}`).join(", ")}
        </span>
      </div>
      <div
        className="text-xs font-mono font-semibold truncate"
        title={unresolved.calleeName}
      >
        ? {unresolved.calleeName}
      </div>
      {unresolved.reasons.length > 0 && (
        <div
          className="text-[10px] font-mono text-amber-300/80 truncate mt-0.5"
          title={unresolved.reasons.join("; ")}
        >
          {unresolved.reasons[0]}
        </div>
      )}
    </div>
  );
};

const nodeTypes = {
  callFunction: FunctionCallNode,
  callUnresolved: UnresolvedCallNode,
};

export const CallGraphExplorer: React.FC<CallGraphExplorerProps> = ({
  rawCallGraph,
  analysisStatus,
  functionAnalyses,
  scopeMetrics,
  onInspectScope,
}) => {
  const callGraph: CallGraphData | null = useMemo(
    () => normalizeCallGraph(rawCallGraph),
    [rawCallGraph]
  );

  const [filters, setFilters] = useState<CallGraphFilters>(
    DEFAULT_CALL_GRAPH_FILTERS
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [showMermaid, setShowMermaid] = useState(false);
  const [copiedMermaid, setCopiedMermaid] = useState(false);

  const scopeIdSet = useMemo(() => {
    const set = new Set<string>();
    for (const s of scopeMetrics ?? []) {
      set.add(s.scope_id);
    }
    return set;
  }, [scopeMetrics]);

  const analysisByFuncId = useMemo(() => {
    const map = new Map<string, FunctionAnalysisSummary>();
    for (const item of functionAnalyses ?? []) {
      if (item && typeof item === "object" && typeof item.func_id === "string") {
        map.set(item.func_id, item as FunctionAnalysisSummary);
      }
    }
    return map;
  }, [functionAnalyses]);

  const recursionLookup = useMemo(
    () =>
      callGraph
        ? buildRecursionLookup(callGraph.recursion_components)
        : new Map<string, RecursionComponentInfo>(),
    [callGraph]
  );

  const filtered = useMemo(() => {
    if (!callGraph) return null;
    return filterCallGraph(callGraph, filters);
  }, [callGraph, filters]);

  const unresolvedCountByCaller = useMemo(() => {
    const counts = new Map<string, number>();
    if (!callGraph) return counts;
    for (const site of callGraph.call_sites) {
      if (!site.is_resolved && !site.is_builtin) {
        counts.set(site.caller_id, (counts.get(site.caller_id) ?? 0) + 1);
      }
    }
    return counts;
  }, [callGraph]);

  const { flowNodes, flowEdges } = useMemo(() => {
    if (!filtered) {
      return { flowNodes: [] as Node[], flowEdges: [] as Edge[] };
    }

    const positioned = buildCallGraphLayout(filtered);
    const flowNodes: Node[] = positioned.map((pos) => {
      if (pos.kind === "function" && pos.func) {
        const fn = pos.func;
        const summary = analysisByFuncId.get(fn.func_id);
        return {
          id: pos.id,
          type: "callFunction",
          position: { x: pos.x, y: pos.y },
          data: {
            func: fn,
            recursionComp: recursionLookup.get(fn.func_id),
            unresolvedOutgoingCount: unresolvedCountByCaller.get(fn.func_id) ?? 0,
            isFocus: filters.selectedFunctionId === fn.func_id,
            isSelected: selectedNodeId === fn.func_id,
            complexity: summary?.time_complexity,
          } satisfies FunctionFlowNodeData as unknown as Record<string, unknown>,
        };
      }

      return {
        id: pos.id,
        type: "callUnresolved",
        position: { x: pos.x, y: pos.y },
        data: {
          unresolved: pos.unresolved!,
          isSelected: selectedNodeId === pos.id,
        } satisfies UnresolvedFlowNodeData as unknown as Record<string, unknown>,
      };
    });

    const flowEdges: Edge[] = filtered.edges.map((edge) => {
      const label = formatCallEdgeLabel(edge);
      const isCycle = edge.isSelfLoop || edge.isMutualCycle;
      const stroke = !edge.isResolved
        ? edge.isBuiltin
          ? "#52525b"
          : "#f59e0b"
        : isCycle
        ? "#818cf8"
        : "#10b981";

      return {
        id: edge.id,
        source: edge.source,
        target: edge.target,
        label,
        animated: isCycle,
        style: {
          stroke,
          strokeWidth: isCycle ? 2 : 1.5,
          strokeDasharray: edge.isResolved ? undefined : "5 4",
        },
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: stroke,
          width: 14,
          height: 14,
        },
        labelStyle: {
          fill: !edge.isResolved ? "#fcd34d" : isCycle ? "#c7d2fe" : "#a1a1aa",
          fontSize: 10,
          fontFamily: "monospace",
        },
        labelBgStyle: {
          fill: "#18181b",
          stroke: "#27272a",
          rx: 4,
          ry: 4,
        },
      };
    });

    return { flowNodes, flowEdges };
  }, [
    filtered,
    analysisByFuncId,
    recursionLookup,
    unresolvedCountByCaller,
    filters.selectedFunctionId,
    selectedNodeId,
  ]);

  const selectedFunction = useMemo(() => {
    if (!callGraph || !selectedNodeId) return null;
    return callGraph.functions.find((f) => f.func_id === selectedNodeId) ?? null;
  }, [callGraph, selectedNodeId]);

  const selectedUnresolved = useMemo(() => {
    if (!filtered || !selectedNodeId) return null;
    return filtered.unresolvedTargets.find((u) => u.id === selectedNodeId) ?? null;
  }, [filtered, selectedNodeId]);

  const hasActiveFilters =
    filters.searchQuery.trim().length > 0 ||
    filters.selectedFunctionId !== null ||
    filters.reachableOnly ||
    filters.recursiveOnly ||
    filters.unresolvedOnly ||
    filters.includeBuiltins;

  const handleCopyMermaid = () => {
    if (!callGraph?.mermaid || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    void navigator.clipboard.writeText(callGraph.mermaid);
    setCopiedMermaid(true);
    setTimeout(() => setCopiedMermaid(false), 2000);
  };

  // Legacy or missing call_graph empty state
  if (!callGraph) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] bg-zinc-900/60 border border-zinc-800 rounded-xl p-8 text-center">
        <div className="w-11 h-11 rounded-xl bg-zinc-800/80 border border-zinc-700/60 flex items-center justify-center text-zinc-400 mb-3">
          <Network className="w-5 h-5 text-zinc-400" />
        </div>
        <h3 className="text-sm font-semibold text-zinc-200 mb-1">
          Call Graph Unavailable
        </h3>
        <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
          {analysisStatus === "LEGACY_RECORD"
            ? "This restored history record predates structured interprocedural call-graph telemetry. Re-run static analysis on the source code to inspect the call graph."
            : "No structured interprocedural call-graph payload was returned for this snippet."}
        </p>
      </div>
    );
  }

  if (callGraph.functions.length === 0 && callGraph.call_sites.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[300px] bg-zinc-900/60 border border-zinc-800 rounded-xl p-8 text-center">
        <div className="w-11 h-11 rounded-xl bg-zinc-800/80 border border-zinc-700/60 flex items-center justify-center text-zinc-400 mb-3">
          <GitBranch className="w-5 h-5 text-emerald-400" />
        </div>
        <h3 className="text-sm font-semibold text-zinc-200 mb-1">
          Empty Call Graph
        </h3>
        <p className="text-xs text-zinc-400 max-w-md leading-relaxed">
          No functions or call sites were detected in this Python snippet.
        </p>
      </div>
    );
  }

  const resolvedSiteCount = callGraph.call_sites.filter((s) => s.is_resolved).length;
  const unresolvedCount = callGraph.unresolved_calls.length;
  const recursionCount = callGraph.recursion_components.length;

  return (
    <div className="flex flex-col bg-zinc-900/60 border border-zinc-800 rounded-xl overflow-hidden p-4 space-y-3">
      {/* Header & Summary Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="w-4 h-4 text-emerald-400" />
          <h3 className="text-sm font-semibold text-zinc-200">
            Interprocedural Call Graph
          </h3>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
          <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700">
            {callGraph.functions.length} Scopes
          </span>
          <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20">
            {resolvedSiteCount} Resolved Calls
          </span>
          {recursionCount > 0 && (
            <span className="px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20">
              {recursionCount} Recursion {recursionCount === 1 ? "SCC" : "SCCs"}
            </span>
          )}
          {unresolvedCount > 0 && (
            <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
              {unresolvedCount} Unresolved
            </span>
          )}
          {callGraph.mermaid && (
            <button
              type="button"
              onClick={() => setShowMermaid((prev) => !prev)}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition ${
                showMermaid
                  ? "bg-zinc-800 text-emerald-300 border-emerald-500/40"
                  : "bg-zinc-900 text-zinc-400 border-zinc-700 hover:text-zinc-200"
              }`}
            >
              <Code2 className="w-3 h-3" />
              <span>Mermaid</span>
            </button>
          )}
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-lg bg-zinc-950/60 border border-zinc-800/80">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filters.searchQuery}
            onChange={(e) =>
              setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
            }
            placeholder="Search function, callee, reason..."
            aria-label="Search call graph"
            className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-emerald-500/50"
          />
        </div>

        <select
          aria-label="Focus function"
          value={filters.selectedFunctionId ?? ""}
          onChange={(e) => {
            const val = e.target.value || null;
            setFilters((prev) => ({
              ...prev,
              selectedFunctionId: val,
              reachableOnly: val ? prev.reachableOnly : false,
            }));
            if (val) setSelectedNodeId(val);
          }}
          className="px-2.5 py-1.5 text-xs font-mono bg-zinc-900 border border-zinc-800 rounded-md text-zinc-200 focus:outline-none focus:border-emerald-500/50 max-w-[180px]"
        >
          <option value="">All entrypoints</option>
          {callGraph.functions.map((fn) => (
            <option key={fn.func_id} value={fn.func_id}>
              {fn.func_id === "<module>" ? "<module>" : fn.qualified_name}
            </option>
          ))}
        </select>

        <button
          type="button"
          disabled={!filters.selectedFunctionId}
          onClick={() =>
            setFilters((prev) => ({ ...prev, reachableOnly: !prev.reachableOnly }))
          }
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
            filters.reachableOnly
              ? "bg-sky-500/15 text-sky-300 border-sky-500/40"
              : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed"
          }`}
          title="Show only functions reachable from the selected entrypoint"
        >
          <Filter className="w-3 h-3" />
          <span>Reachable</span>
        </button>

        <button
          type="button"
          onClick={() =>
            setFilters((prev) => ({ ...prev, recursiveOnly: !prev.recursiveOnly }))
          }
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
            filters.recursiveOnly
              ? "bg-indigo-500/15 text-indigo-300 border-indigo-500/40"
              : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
          }`}
        >
          <Repeat className="w-3 h-3" />
          <span>Recursive</span>
        </button>

        <button
          type="button"
          onClick={() =>
            setFilters((prev) => ({
              ...prev,
              unresolvedOnly: !prev.unresolvedOnly,
            }))
          }
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
            filters.unresolvedOnly
              ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
              : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:text-zinc-200"
          }`}
        >
          <AlertTriangle className="w-3 h-3" />
          <span>Unresolved</span>
        </button>

        <button
          type="button"
          onClick={() =>
            setFilters((prev) => ({
              ...prev,
              includeBuiltins: !prev.includeBuiltins,
            }))
          }
          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium border transition ${
            filters.includeBuiltins
              ? "bg-zinc-800 text-zinc-200 border-zinc-600"
              : "bg-zinc-900 text-zinc-500 border-zinc-800 hover:text-zinc-300"
          }`}
          title="Toggle built-in container/stdlib calls"
        >
          <Terminal className="w-3 h-3" />
          <span>Built-ins</span>
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() => setFilters(DEFAULT_CALL_GRAPH_FILTERS)}
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs text-zinc-400 hover:text-zinc-100 bg-zinc-900 border border-zinc-800"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {/* Safe Mermaid Plain-Text Drawer */}
      {showMermaid && callGraph.mermaid && (
        <div className="p-3 rounded-lg bg-zinc-950/90 border border-zinc-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono text-zinc-400 uppercase tracking-wider">
              Mermaid Flowchart Export (Read-Only Text)
            </span>
            <button
              type="button"
              onClick={handleCopyMermaid}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono bg-zinc-900 border border-zinc-700 text-zinc-300 hover:text-white"
            >
              {copiedMermaid ? (
                <>
                  <Check className="w-3 h-3 text-emerald-400" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>Copy Mermaid</span>
                </>
              )}
            </button>
          </div>
          <pre className="text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-40 p-2 rounded bg-black/50 border border-zinc-800/80 whitespace-pre">
            <code>{callGraph.mermaid}</code>
          </pre>
        </div>
      )}

      {/* Graph Canvas + Optional Node Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        <div
          className={`${
            selectedFunction || selectedUnresolved ? "lg:col-span-8" : "lg:col-span-12"
          } w-full h-[360px] bg-zinc-950/80 rounded-lg border border-zinc-800/80 relative overflow-hidden`}
        >
          {flowNodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
              <p className="text-xs font-mono text-zinc-400 mb-2">
                No call-graph nodes match the active filters.
              </p>
              <button
                type="button"
                onClick={() => setFilters(DEFAULT_CALL_GRAPH_FILTERS)}
                className="px-3 py-1.5 rounded-md text-xs font-medium bg-zinc-800 text-zinc-200 border border-zinc-700 hover:bg-zinc-700"
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              onNodeClick={(_event, node) => {
                setSelectedNodeId((prev) => (prev === node.id ? null : node.id));
              }}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.15}
              maxZoom={2}
            >
              <Background color="#27272a" gap={16} size={1} />
              <Controls className="!bg-zinc-900 !border-zinc-700 [&>button]:!bg-zinc-800 [&>button]:!border-zinc-700 [&>button]:!fill-zinc-300 [&>button:hover]:!bg-zinc-700" />
              <MiniMap
                nodeColor="#3f3f46"
                maskColor="rgba(0, 0, 0, 0.7)"
                className="!bg-zinc-900 !border-zinc-800 rounded-lg !w-24 !h-16 sm:!w-28 sm:!h-18"
                zoomable
                pannable
              />
            </ReactFlow>
          )}
        </div>

        {/* Function / Unresolved Call Metadata Inspector */}
        {selectedFunction && (
          <div className="lg:col-span-4 bg-zinc-950/80 border border-zinc-800 rounded-lg p-3.5 flex flex-col justify-between space-y-3 max-h-[360px] overflow-y-auto">
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-400">
                    {selectedFunction.func_type}
                  </div>
                  <div className="text-sm font-mono font-semibold text-zinc-100 break-all">
                    {selectedFunction.qualified_name}
                  </div>
                  <div className="text-[10px] font-mono text-zinc-500">
                    ID: {selectedFunction.func_id}
                    {selectedFunction.lineno > 0 &&
                      ` • L${selectedFunction.lineno}${
                        selectedFunction.end_lineno
                          ? `–${selectedFunction.end_lineno}`
                          : ""
                      }`}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  aria-label="Close node inspector"
                  className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Matched Function Analysis Complexity */}
              {(() => {
                const summary = analysisByFuncId.get(selectedFunction.func_id);
                if (!summary) return null;
                return (
                  <div className="p-2.5 rounded bg-zinc-900/90 border border-zinc-800 space-y-1">
                    <div className="flex items-center justify-between text-[11px] font-mono">
                      <span className="text-zinc-400">Time / Space</span>
                      <span className="text-emerald-300 font-semibold">
                        {summary.time_complexity ?? "—"} / {summary.space_complexity ?? "—"}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                      <span>Status: {summary.analysis_status ?? "—"}</span>
                      <span>Confidence: {summary.confidence ?? "—"}</span>
                    </div>
                  </div>
                );
              })()}

              {/* Recursion / SCC Component */}
              {(() => {
                const comp = recursionLookup.get(selectedFunction.func_id);
                if (!comp) return null;
                return (
                  <div className="p-2.5 rounded bg-indigo-950/30 border border-indigo-500/30 space-y-1">
                    <div className="flex items-center gap-1.5 text-[11px] font-mono font-semibold text-indigo-300">
                      <Repeat className="w-3 h-3" />
                      <span>
                        {comp.is_mutual ? "Mutual Recursion" : "Direct Recursion"} (SCC #
                        {comp.component_id})
                      </span>
                    </div>
                    {comp.explanation && (
                      <p className="text-[11px] text-zinc-300 leading-snug">
                        {comp.explanation}
                      </p>
                    )}
                    {comp.solved_complexity && (
                      <div className="text-[10px] font-mono text-indigo-200">
                        Solved: {comp.solved_complexity}
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Parameters & Decorators */}
              {selectedFunction.parameters.length > 0 && (
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                    Parameters
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selectedFunction.parameters.map((p) => (
                      <span
                        key={p}
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-300"
                      >
                        {p}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {selectedFunction.decorators && selectedFunction.decorators.length > 0 && (
                <div>
                  <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                    Decorators
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {selectedFunction.decorators.map((dec) => (
                      <span
                        key={dec}
                        className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-amber-300"
                      >
                        @{dec}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Outgoing Call Sites */}
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                  Outgoing Call Sites
                </div>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {callGraph.call_sites
                    .filter((s) => s.caller_id === selectedFunction.func_id)
                    .map((site, i) => (
                      <div
                        key={`${site.lineno}-${site.col_offset}-${i}`}
                        className="flex items-center justify-between gap-2 text-[11px] font-mono px-2 py-1 rounded bg-zinc-900/70 border border-zinc-800/80"
                      >
                        <span className="flex items-center gap-1 truncate text-zinc-200">
                          <ArrowRight className="w-3 h-3 text-zinc-500 shrink-0" />
                          <span className="truncate">{site.callee_name}</span>
                        </span>
                        <span className="flex items-center gap-1 shrink-0 text-[10px]">
                          <span className="text-zinc-400">L{site.lineno}</span>
                          {site.is_in_loop && (
                            <span className="text-emerald-400">d={site.loop_depth}</span>
                          )}
                          {!site.is_resolved && (
                            <span
                              className={
                                site.is_builtin ? "text-zinc-500" : "text-amber-400"
                              }
                            >
                              {site.is_builtin ? "builtin" : "unres"}
                            </span>
                          )}
                        </span>
                      </div>
                    ))}
                  {callGraph.call_sites.every(
                    (s) => s.caller_id !== selectedFunction.func_id
                  ) && (
                    <div className="text-[11px] font-mono text-zinc-500">
                      No outgoing calls.
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Actions: Focus Reachable / Jump to Scope Metrics */}
            <div className="flex flex-wrap gap-2 pt-2 border-t border-zinc-800">
              <button
                type="button"
                onClick={() =>
                  setFilters((prev) => ({
                    ...prev,
                    selectedFunctionId: selectedFunction.func_id,
                    reachableOnly: true,
                  }))
                }
                className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-medium bg-sky-500/15 text-sky-300 border border-sky-500/30 hover:bg-sky-500/25"
              >
                <Sparkles className="w-3 h-3" />
                <span>Filter Reachable</span>
              </button>

              {onInspectScope && scopeIdSet.has(selectedFunction.func_id) && (
                <button
                  type="button"
                  onClick={() => onInspectScope(selectedFunction.func_id)}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/25"
                >
                  <Layers className="w-3 h-3" />
                  <span>Scope Metrics</span>
                </button>
              )}
            </div>
          </div>
        )}

        {selectedUnresolved && (
          <div className="lg:col-span-4 bg-zinc-950/80 border border-amber-500/30 rounded-lg p-3.5 space-y-3 max-h-[360px] overflow-y-auto">
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-amber-400">
                  {selectedUnresolved.isBuiltin ? "Builtin Call" : "Unresolved Call"}
                </div>
                <div className="text-sm font-mono font-semibold text-zinc-100 break-all">
                  {selectedUnresolved.calleeName}
                </div>
                <div className="text-[10px] font-mono text-zinc-500">
                  Caller: {selectedUnresolved.callerId}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedNodeId(null)}
                aria-label="Close unresolved call inspector"
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {selectedUnresolved.reasons.length > 0 && (
              <div className="p-2.5 rounded bg-amber-950/30 border border-amber-500/30 text-[11px] font-mono text-amber-200">
                {selectedUnresolved.reasons.join("; ")}
              </div>
            )}

            <div>
              <div className="text-[10px] font-mono uppercase tracking-wider text-zinc-500 mb-1">
                Call Sites ({selectedUnresolved.sites.length})
              </div>
              <div className="space-y-1">
                {selectedUnresolved.sites.map((site, idx) => (
                  <div
                    key={`${site.lineno}-${site.col_offset}-${idx}`}
                    className="flex items-center justify-between text-[11px] font-mono px-2 py-1 rounded bg-zinc-900/70 border border-zinc-800"
                  >
                    <span className="text-zinc-300">
                      Line {site.lineno}, Col {site.col_offset}
                    </span>
                    <span className="text-zinc-400">
                      {site.is_in_loop ? `loop d=${site.loop_depth}` : "top-level"}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
