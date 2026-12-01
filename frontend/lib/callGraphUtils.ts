import type {
  CallGraphData,
  CallGraphFunction,
  CallSiteInfo,
  RecursionComponentInfo,
} from "@/types/analysis";

export interface CallGraphFilters {
  searchQuery: string;
  selectedFunctionId: string | null;
  reachableOnly: boolean;
  recursiveOnly: boolean;
  unresolvedOnly: boolean;
  includeBuiltins: boolean;
}

export const DEFAULT_CALL_GRAPH_FILTERS: CallGraphFilters = {
  searchQuery: "",
  selectedFunctionId: null,
  reachableOnly: false,
  recursiveOnly: false,
  unresolvedOnly: false,
  includeBuiltins: false,
};

export interface UnresolvedTargetNodeData {
  id: string;
  callerId: string;
  calleeName: string;
  isBuiltin: boolean;
  sites: CallSiteInfo[];
  reasons: string[];
  lines: number[];
  maxLoopDepth: number;
}

export interface AggregatedCallEdge {
  id: string;
  source: string;
  target: string;
  isResolved: boolean;
  isBuiltin: boolean;
  isSelfLoop: boolean;
  isMutualCycle: boolean;
  sites: CallSiteInfo[];
  lines: number[];
  maxLoopDepth: number;
  hasLoop: boolean;
  hasAsync: boolean;
  hasGenerator: boolean;
}

export interface FilteredCallGraph {
  functions: CallGraphFunction[];
  callSites: CallSiteInfo[];
  unresolvedTargets: UnresolvedTargetNodeData[];
  edges: AggregatedCallEdge[];
  reachableSet: Set<string> | null;
}

export interface PositionedCallGraphNode {
  id: string;
  kind: "function" | "unresolved";
  x: number;
  y: number;
  func?: CallGraphFunction;
  unresolved?: UnresolvedTargetNodeData;
}

/**
 * Safely normalizes an unknown `call_graph` payload from AnalyzeResponse.
 * Returns null for missing, null, or legacy `{ nodes, edges }` payloads
 * without throwing or mutating the input.
 */
export function normalizeCallGraph(raw: unknown): CallGraphData | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (!Array.isArray(record.functions) || !Array.isArray(record.call_sites)) {
    return null;
  }

  const functions: CallGraphFunction[] = record.functions
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
    .map((f) => ({
      func_id: String(f.func_id ?? ""),
      name: String(f.name ?? "<unknown>"),
      qualified_name: String(f.qualified_name ?? f.name ?? "<unknown>"),
      func_type: String(f.func_type ?? "function"),
      lineno: typeof f.lineno === "number" ? f.lineno : 0,
      end_lineno: typeof f.end_lineno === "number" ? f.end_lineno : null,
      parent_scope_id: typeof f.parent_scope_id === "string" ? f.parent_scope_id : null,
      parameters: Array.isArray(f.parameters) ? f.parameters.map(String) : [],
      parameter_kinds:
        f.parameter_kinds && typeof f.parameter_kinds === "object"
          ? (f.parameter_kinds as Record<string, string>)
          : {},
      positional_parameters: Array.isArray(f.positional_parameters)
        ? f.positional_parameters.map(String)
        : [],
      parameter_defaults:
        f.parameter_defaults && typeof f.parameter_defaults === "object"
          ? (f.parameter_defaults as Record<string, unknown>)
          : {},
      decorators: Array.isArray(f.decorators) ? f.decorators.map(String) : [],
      is_generator: Boolean(f.is_generator),
      is_async: Boolean(f.is_async),
      is_async_generator: Boolean(f.is_async_generator),
      has_unknown_decorator: Boolean(f.has_unknown_decorator),
      is_conditional: Boolean(f.is_conditional),
      is_recursive: Boolean(f.is_recursive),
    }))
    .filter((f) => f.func_id.length > 0);

  const normalizeCallSite = (c: Record<string, unknown>): CallSiteInfo => ({
    caller_id: String(c.caller_id ?? ""),
    callee_id: typeof c.callee_id === "string" ? c.callee_id : null,
    callee_name: String(c.callee_name ?? "<dynamic>"),
    lineno: typeof c.lineno === "number" ? c.lineno : 0,
    col_offset: typeof c.col_offset === "number" ? c.col_offset : 0,
    is_in_loop: Boolean(c.is_in_loop),
    loop_depth: typeof c.loop_depth === "number" ? c.loop_depth : 0,
    is_resolved: Boolean(c.is_resolved),
    unresolved_reason:
      typeof c.unresolved_reason === "string" ? c.unresolved_reason : null,
    args: Array.isArray(c.args) ? c.args.map(String) : [],
    arg_classifications: Array.isArray(c.arg_classifications)
      ? c.arg_classifications
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === "object"))
          .map((a) => ({
            category: String(a.category ?? "UNKNOWN"),
            detail: String(a.detail ?? ""),
          }))
      : [],
    is_awaited: Boolean(c.is_awaited),
    is_consumed_generator: Boolean(c.is_consumed_generator),
    is_builtin: Boolean(c.is_builtin),
    is_in_async_loop: Boolean(c.is_in_async_loop),
  });

  const call_sites = record.call_sites
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
    .map(normalizeCallSite)
    .filter((c) => c.caller_id.length > 0);

  const unresolved_calls = Array.isArray(record.unresolved_calls)
    ? record.unresolved_calls
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map(normalizeCallSite)
        .filter((c) => c.caller_id.length > 0)
    : call_sites.filter((c) => !c.is_resolved && !c.is_builtin);

  const recursion_components: RecursionComponentInfo[] = Array.isArray(
    record.recursion_components
  )
    ? record.recursion_components
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === "object"))
        .map((r, idx) => ({
          component_id: typeof r.component_id === "number" ? r.component_id : idx,
          functions: Array.isArray(r.functions) ? r.functions.map(String) : [],
          is_mutual: Boolean(r.is_mutual),
          is_solvable: Boolean(r.is_solvable),
          solved_complexity:
            typeof r.solved_complexity === "string" ? r.solved_complexity : null,
          explanation: typeof r.explanation === "string" ? r.explanation : "",
        }))
    : [];

  return {
    functions,
    call_sites,
    unresolved_calls,
    recursion_components,
    scc_count:
      typeof record.scc_count === "number" ? record.scc_count : functions.length,
    mermaid: typeof record.mermaid === "string" ? record.mermaid : "",
  };
}

/**
 * Computes all function IDs reachable from `rootId` following resolved call sites.
 * Handles direct and mutual recursion cycles safely.
 */
export function computeReachableFunctions(
  callSites: CallSiteInfo[],
  rootId: string
): Set<string> {
  const adj = new Map<string, Set<string>>();
  for (const site of callSites) {
    if (!site.is_resolved || !site.callee_id) continue;
    let targets = adj.get(site.caller_id);
    if (!targets) {
      targets = new Set<string>();
      adj.set(site.caller_id, targets);
    }
    targets.add(site.callee_id);
  }

  const visited = new Set<string>();
  const queue: string[] = [rootId];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (visited.has(curr)) continue;
    visited.add(curr);
    const neighbors = adj.get(curr);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!visited.has(next)) {
        queue.push(next);
      }
    }
  }
  return visited;
}

/**
 * Builds a lookup map from func_id -> RecursionComponentInfo.
 */
export function buildRecursionLookup(
  components: RecursionComponentInfo[]
): Map<string, RecursionComponentInfo> {
  const map = new Map<string, RecursionComponentInfo>();
  for (const comp of components) {
    for (const fid of comp.functions) {
      map.set(fid, comp);
    }
  }
  return map;
}

/**
 * Filters functions and call sites according to active explorer filters,
 * then aggregates call sites into graph edges and unresolved target nodes.
 */
export function filterCallGraph(
  graph: CallGraphData,
  filters: CallGraphFilters
): FilteredCallGraph {
  const recursionMap = buildRecursionLookup(graph.recursion_components);

  // 1. Determine reachable set if a function focus + reachableOnly is active
  const reachableSet =
    filters.selectedFunctionId && filters.reachableOnly
      ? computeReachableFunctions(graph.call_sites, filters.selectedFunctionId)
      : null;

  // 2. Filter call sites by builtin visibility first
  const visibleSites = graph.call_sites.filter((site) => {
    if (!site.is_resolved && site.is_builtin && !filters.includeBuiltins) {
      return false;
    }
    return true;
  });

  // 3. Determine eligible function IDs
  const eligibleFuncIds = new Set<string>();
  const unresolvedCallerIds = new Set<string>(
    visibleSites.filter((s) => !s.is_resolved).map((s) => s.caller_id)
  );

  for (const fn of graph.functions) {
    if (reachableSet && !reachableSet.has(fn.func_id)) {
      continue;
    }
    if (filters.recursiveOnly) {
      const inComp = recursionMap.has(fn.func_id);
      if (!fn.is_recursive && !inComp) {
        continue;
      }
    }
    if (filters.unresolvedOnly && !unresolvedCallerIds.has(fn.func_id)) {
      continue;
    }
    eligibleFuncIds.add(fn.func_id);
  }

  // 4. Apply search query (matches function metadata or call-site callee/reason)
  const query = filters.searchQuery.trim().toLowerCase();
  if (query.length > 0) {
    const searchMatchedIds = new Set<string>();
    for (const fn of graph.functions) {
      if (!eligibleFuncIds.has(fn.func_id)) continue;
      if (
        fn.name.toLowerCase().includes(query) ||
        fn.qualified_name.toLowerCase().includes(query) ||
        fn.func_id.toLowerCase().includes(query) ||
        fn.func_type.toLowerCase().includes(query)
      ) {
        searchMatchedIds.add(fn.func_id);
      }
    }

    for (const site of visibleSites) {
      if (!eligibleFuncIds.has(site.caller_id)) continue;
      const matchesSite =
        site.callee_name.toLowerCase().includes(query) ||
        (site.unresolved_reason ?? "").toLowerCase().includes(query);
      if (matchesSite) {
        searchMatchedIds.add(site.caller_id);
        if (site.is_resolved && site.callee_id && eligibleFuncIds.has(site.callee_id)) {
          searchMatchedIds.add(site.callee_id);
        }
      }
    }

    eligibleFuncIds.clear();
    for (const id of searchMatchedIds) {
      eligibleFuncIds.add(id);
    }
  }

  const filteredFunctions = graph.functions.filter((f) =>
    eligibleFuncIds.has(f.func_id)
  );

  const filteredSites = visibleSites.filter((site) => {
    if (!eligibleFuncIds.has(site.caller_id)) return false;
    if (filters.unresolvedOnly && site.is_resolved) return false;
    if (site.is_resolved) {
      return Boolean(site.callee_id && eligibleFuncIds.has(site.callee_id));
    }
    if (query.length > 0) {
      const callerMatched = filteredFunctions.some(
        (f) =>
          f.func_id === site.caller_id &&
          (f.name.toLowerCase().includes(query) ||
            f.qualified_name.toLowerCase().includes(query) ||
            f.func_id.toLowerCase().includes(query))
      );
      const siteMatched =
        site.callee_name.toLowerCase().includes(query) ||
        (site.unresolved_reason ?? "").toLowerCase().includes(query);
      return callerMatched || siteMatched;
    }
    return true;
  });

  // 5. Aggregate resolved edges and unresolved target nodes
  const resolvedGroups = new Map<string, CallSiteInfo[]>();
  const unresolvedGroups = new Map<string, CallSiteInfo[]>();

  for (const site of filteredSites) {
    if (site.is_resolved && site.callee_id) {
      const key = `${site.caller_id}=>${site.callee_id}`;
      const list = resolvedGroups.get(key) ?? [];
      list.push(site);
      resolvedGroups.set(key, list);
    } else {
      const kind = site.is_builtin ? "builtin" : "ext";
      const key = `unresolved::${site.caller_id}::${site.callee_name}::${kind}`;
      const list = unresolvedGroups.get(key) ?? [];
      list.push(site);
      unresolvedGroups.set(key, list);
    }
  }

  const edges: AggregatedCallEdge[] = [];
  for (const [key, sites] of resolvedGroups.entries()) {
    const source = sites[0].caller_id;
    const target = sites[0].callee_id!;
    const sourceComp = recursionMap.get(source);
    const targetComp = recursionMap.get(target);
    const isMutualCycle = Boolean(
      sourceComp &&
        targetComp &&
        sourceComp.component_id === targetComp.component_id &&
        sourceComp.is_mutual
    );

    const lines = Array.from(new Set(sites.map((s) => s.lineno))).sort((a, b) => a - b);
    const maxLoopDepth = sites.reduce((m, s) => Math.max(m, s.loop_depth), 0);

    edges.push({
      id: `edge::${key}`,
      source,
      target,
      isResolved: true,
      isBuiltin: false,
      isSelfLoop: source === target,
      isMutualCycle,
      sites,
      lines,
      maxLoopDepth,
      hasLoop: sites.some((s) => s.is_in_loop),
      hasAsync: sites.some((s) => s.is_awaited || s.is_in_async_loop),
      hasGenerator: sites.some((s) => s.is_consumed_generator),
    });
  }

  const unresolvedTargets: UnresolvedTargetNodeData[] = [];
  for (const [nodeId, sites] of unresolvedGroups.entries()) {
    const callerId = sites[0].caller_id;
    const calleeName = sites[0].callee_name;
    const isBuiltin = sites[0].is_builtin;
    const lines = Array.from(new Set(sites.map((s) => s.lineno))).sort((a, b) => a - b);
    const reasons = Array.from(
      new Set(
        sites
          .map((s) => s.unresolved_reason)
          .filter((r): r is string => Boolean(r))
      )
    );
    const maxLoopDepth = sites.reduce((m, s) => Math.max(m, s.loop_depth), 0);

    unresolvedTargets.push({
      id: nodeId,
      callerId,
      calleeName,
      isBuiltin,
      sites,
      reasons,
      lines,
      maxLoopDepth,
    });

    edges.push({
      id: `edge::${nodeId}`,
      source: callerId,
      target: nodeId,
      isResolved: false,
      isBuiltin,
      isSelfLoop: false,
      isMutualCycle: false,
      sites,
      lines,
      maxLoopDepth,
      hasLoop: sites.some((s) => s.is_in_loop),
      hasAsync: sites.some((s) => s.is_awaited || s.is_in_async_loop),
      hasGenerator: sites.some((s) => s.is_consumed_generator),
    });
  }

  return {
    functions: filteredFunctions,
    callSites: filteredSites,
    unresolvedTargets,
    edges,
    reachableSet,
  };
}

/**
 * Computes deterministic layered positions for function and unresolved target nodes.
 * Uses BFS from `<module>` and in-degree-0 roots, handling cycles safely.
 */
export function buildCallGraphLayout(
  filtered: FilteredCallGraph
): PositionedCallGraphNode[] {
  const { functions, unresolvedTargets, edges } = filtered;
  if (functions.length === 0 && unresolvedTargets.length === 0) {
    return [];
  }

  const adj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();

  for (const fn of functions) {
    adj.set(fn.func_id, []);
    inDegree.set(fn.func_id, 0);
  }

  for (const edge of edges) {
    if (!edge.isResolved || edge.isSelfLoop) continue;
    if (adj.has(edge.source) && inDegree.has(edge.target)) {
      adj.get(edge.source)!.push(edge.target);
      inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    }
  }

  const levelMap = new Map<string, number>();
  const roots: string[] = [];

  if (inDegree.has("<module>")) {
    roots.push("<module>");
  }
  for (const fn of functions) {
    if (fn.func_id === "<module>") continue;
    if ((inDegree.get(fn.func_id) ?? 0) === 0) {
      roots.push(fn.func_id);
    }
  }
  if (roots.length === 0 && functions.length > 0) {
    roots.push(functions[0].func_id);
  }

  const queue: string[] = [];
  for (const r of roots) {
    levelMap.set(r, 0);
    queue.push(r);
  }

  while (queue.length > 0) {
    const curr = queue.shift()!;
    const currLevel = levelMap.get(curr) ?? 0;
    for (const next of adj.get(curr) ?? []) {
      if (!levelMap.has(next)) {
        levelMap.set(next, currLevel + 1);
        queue.push(next);
      }
    }
  }

  // Handle disconnected cyclic components that had non-zero in-degree
  for (const fn of functions) {
    if (!levelMap.has(fn.func_id)) {
      levelMap.set(fn.func_id, 0);
      const subQueue = [fn.func_id];
      while (subQueue.length > 0) {
        const curr = subQueue.shift()!;
        const currLevel = levelMap.get(curr) ?? 0;
        for (const next of adj.get(curr) ?? []) {
          if (!levelMap.has(next)) {
            levelMap.set(next, currLevel + 1);
            subQueue.push(next);
          }
        }
      }
    }
  }

  const orderInLevel = new Map<number, number>();
  const positioned: PositionedCallGraphNode[] = [];

  const X_SPACING = 260;
  const Y_SPACING = 130;

  for (const fn of functions) {
    const level = levelMap.get(fn.func_id) ?? 0;
    const idx = orderInLevel.get(level) ?? 0;
    orderInLevel.set(level, idx + 1);

    positioned.push({
      id: fn.func_id,
      kind: "function",
      x: 40 + idx * X_SPACING,
      y: 40 + level * Y_SPACING,
      func: fn,
    });
  }

  for (const unres of unresolvedTargets) {
    const callerLevel = levelMap.get(unres.callerId) ?? 0;
    const level = callerLevel + 1;
    const idx = orderInLevel.get(level) ?? 0;
    orderInLevel.set(level, idx + 1);

    positioned.push({
      id: unres.id,
      kind: "unresolved",
      x: 40 + idx * X_SPACING,
      y: 40 + level * Y_SPACING,
      unresolved: unres,
    });
  }

  return positioned;
}

/**
 * Formats an aggregated call edge label with line numbers and loop depth.
 */
export function formatCallEdgeLabel(edge: AggregatedCallEdge): string {
  const lineText =
    edge.lines.length <= 2
      ? edge.lines.map((l) => `L${l}`).join(", ")
      : `L${edge.lines[0]}, +${edge.lines.length - 1}`;

  const tags: string[] = [lineText];
  if (edge.hasLoop) {
    tags.push(`loop d=${edge.maxLoopDepth}`);
  }
  if (edge.hasAsync) {
    tags.push("await");
  }
  if (edge.hasGenerator) {
    tags.push("gen");
  }
  if (!edge.isResolved) {
    tags.push(edge.isBuiltin ? "builtin" : "unresolved");
  }
  return tags.join(" • ");
}
