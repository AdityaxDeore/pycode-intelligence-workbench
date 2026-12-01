import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildCallGraphLayout,
  computeReachableFunctions,
  DEFAULT_CALL_GRAPH_FILTERS,
  filterCallGraph,
  formatCallEdgeLabel,
  normalizeCallGraph,
} from "./callGraphUtils.ts";
import type { CallGraphData, CallSiteInfo } from "@/types/analysis";

function makeComplexGraph(): CallGraphData {
  return {
    functions: [
      {
        func_id: "<module>",
        name: "<module>",
        qualified_name: "<module>",
        func_type: "module",
        lineno: 1,
        end_lineno: 40,
        parent_scope_id: null,
        parameters: [],
        decorators: [],
        is_generator: false,
        is_async: false,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: false,
      },
      {
        func_id: "entry@3",
        name: "entry",
        qualified_name: "entry",
        func_type: "function",
        lineno: 3,
        end_lineno: 10,
        parent_scope_id: "<module>",
        parameters: ["n", "cb"],
        decorators: ["lru_cache"],
        is_generator: false,
        is_async: true,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: false,
      },
      {
        func_id: "even@12",
        name: "even",
        qualified_name: "even",
        func_type: "function",
        lineno: 12,
        end_lineno: 16,
        parent_scope_id: "<module>",
        parameters: ["n"],
        decorators: [],
        is_generator: false,
        is_async: false,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: true,
      },
      {
        func_id: "odd@18",
        name: "odd",
        qualified_name: "odd",
        func_type: "function",
        lineno: 18,
        end_lineno: 22,
        parent_scope_id: "<module>",
        parameters: ["n"],
        decorators: [],
        is_generator: false,
        is_async: false,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: true,
      },
      {
        func_id: "isolated@30",
        name: "isolated",
        qualified_name: "Helper.isolated",
        func_type: "method",
        lineno: 30,
        end_lineno: 35,
        parent_scope_id: "class:Helper@28",
        parameters: ["self"],
        decorators: [],
        is_generator: true,
        is_async: false,
        is_async_generator: false,
        has_unknown_decorator: true,
        is_conditional: false,
        is_recursive: false,
      },
    ],
    call_sites: [
      {
        caller_id: "<module>",
        callee_id: "entry@3",
        callee_name: "entry",
        lineno: 38,
        col_offset: 0,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["constant:10", "var:fn"],
        arg_classifications: [{ category: "CONSTANT", detail: "10" }],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "entry@3",
        callee_id: "even@12",
        callee_name: "even",
        lineno: 5,
        col_offset: 8,
        is_in_loop: true,
        loop_depth: 2,
        is_resolved: true,
        unresolved_reason: null,
        args: ["var:n"],
        arg_classifications: [{ category: "SAME_INPUT_SIZE", detail: "n" }],
        is_awaited: true,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "entry@3",
        callee_id: "even@12",
        callee_name: "even",
        lineno: 8,
        col_offset: 8,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["constant:4"],
        arg_classifications: [{ category: "CONSTANT", detail: "4" }],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "even@12",
        callee_id: "odd@18",
        callee_name: "odd",
        lineno: 15,
        col_offset: 11,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["reduced_expression"],
        arg_classifications: [
          { category: "DERIVED_SYMBOLIC_SIZE", detail: "binop_caller_param" },
        ],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "odd@18",
        callee_id: "even@12",
        callee_name: "even",
        lineno: 21,
        col_offset: 11,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["reduced_expression"],
        arg_classifications: [
          { category: "DERIVED_SYMBOLIC_SIZE", detail: "binop_caller_param" },
        ],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "entry@3",
        callee_id: null,
        callee_name: "cb",
        lineno: 7,
        col_offset: 4,
        is_in_loop: true,
        loop_depth: 1,
        is_resolved: false,
        unresolved_reason: "dynamic_dispatch:parameter_callback",
        args: [],
        arg_classifications: [],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "isolated@30",
        callee_id: null,
        callee_name: "len",
        lineno: 32,
        col_offset: 11,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: false,
        unresolved_reason: "builtin:len",
        args: ["var:x"],
        arg_classifications: [],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: true,
        is_in_async_loop: false,
      },
    ],
    unresolved_calls: [
      {
        caller_id: "entry@3",
        callee_id: null,
        callee_name: "cb",
        lineno: 7,
        col_offset: 4,
        is_in_loop: true,
        loop_depth: 1,
        is_resolved: false,
        unresolved_reason: "dynamic_dispatch:parameter_callback",
        args: [],
        arg_classifications: [],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
    ],
    recursion_components: [
      {
        component_id: 0,
        functions: ["even@12", "odd@18"],
        is_mutual: true,
        is_solvable: false,
        solved_complexity: null,
        explanation: "Mutual recursion cycle detected across 2 functions: even@12, odd@18",
      },
    ],
    scc_count: 4,
    mermaid: 'flowchart TD\n    entry_3["entry (function)"]',
  };
}

test("normalizeCallGraph safely handles missing, null, and legacy payloads", () => {
  assert.equal(normalizeCallGraph(null), null);
  assert.equal(normalizeCallGraph(undefined), null);
  assert.equal(normalizeCallGraph("invalid"), null);
  assert.equal(normalizeCallGraph([]), null);
  assert.equal(normalizeCallGraph({ nodes: ["fib"], edges: [] }), null);

  const raw = makeComplexGraph();
  const normalized = normalizeCallGraph(raw);
  assert.ok(normalized);
  assert.equal(normalized.functions.length, 5);
  assert.equal(normalized.call_sites.length, 7);
  assert.equal(normalized.unresolved_calls.length, 1);
  assert.equal(normalized.recursion_components.length, 1);
});

test("computeReachableFunctions traverses resolved edges and handles cycles without looping", () => {
  const graph = makeComplexGraph();
  const fromEntry = computeReachableFunctions(graph.call_sites, "entry@3");
  assert.deepEqual(
    Array.from(fromEntry).sort(),
    ["entry@3", "even@12", "odd@18"].sort()
  );
  assert.equal(fromEntry.has("isolated@30"), false);

  const fromMutual = computeReachableFunctions(graph.call_sites, "even@12");
  assert.deepEqual(Array.from(fromMutual).sort(), ["even@12", "odd@18"].sort());
});

test("filterCallGraph supports reachable, recursive, unresolved, builtin, and search filters", () => {
  const graph = makeComplexGraph();

  // Default: excludes builtins, keeps all 5 functions and aggregates multi-site edge entry@3 -> even@12
  const base = filterCallGraph(graph, DEFAULT_CALL_GRAPH_FILTERS);
  assert.equal(base.functions.length, 5);
  assert.equal(base.unresolvedTargets.length, 1);
  assert.equal(base.unresolvedTargets[0].calleeName, "cb");

  const entryToEven = base.edges.find(
    (e) => e.source === "entry@3" && e.target === "even@12"
  );
  assert.ok(entryToEven);
  assert.deepEqual(entryToEven.lines, [5, 8]);
  assert.equal(entryToEven.maxLoopDepth, 2);
  assert.equal(entryToEven.hasLoop, true);
  assert.equal(entryToEven.hasAsync, true);

  // Reachable from entry@3
  const reachable = filterCallGraph(graph, {
    ...DEFAULT_CALL_GRAPH_FILTERS,
    selectedFunctionId: "entry@3",
    reachableOnly: true,
  });
  assert.deepEqual(
    reachable.functions.map((f) => f.func_id).sort(),
    ["entry@3", "even@12", "odd@18"].sort()
  );

  // Recursive only
  const recursive = filterCallGraph(graph, {
    ...DEFAULT_CALL_GRAPH_FILTERS,
    recursiveOnly: true,
  });
  assert.deepEqual(
    recursive.functions.map((f) => f.func_id).sort(),
    ["even@12", "odd@18"].sort()
  );
  assert.equal(recursive.edges.every((e) => e.isMutualCycle), true);

  // Unresolved only (excludes builtins by default)
  const unresolved = filterCallGraph(graph, {
    ...DEFAULT_CALL_GRAPH_FILTERS,
    unresolvedOnly: true,
  });
  assert.deepEqual(unresolved.functions.map((f) => f.func_id), ["entry@3"]);
  assert.equal(unresolved.unresolvedTargets.length, 1);

  // Include builtins
  const withBuiltins = filterCallGraph(graph, {
    ...DEFAULT_CALL_GRAPH_FILTERS,
    unresolvedOnly: true,
    includeBuiltins: true,
  });
  assert.equal(withBuiltins.unresolvedTargets.length, 2);

  // Search by unresolved reason
  const searchReason = filterCallGraph(graph, {
    ...DEFAULT_CALL_GRAPH_FILTERS,
    searchQuery: "parameter_callback",
  });
  assert.equal(searchReason.functions.map((f) => f.func_id).includes("entry@3"), true);
  assert.equal(searchReason.unresolvedTargets[0].calleeName, "cb");
});

test("buildCallGraphLayout handles deep chains and purely cyclic graphs deterministically", () => {
  const deepCount = 500;
  const deepGraph: CallGraphData = {
    functions: Array.from({ length: deepCount }, (_, i) => ({
      func_id: `f${i}@${i + 1}`,
      name: `f${i}`,
      qualified_name: `f${i}`,
      func_type: "function",
      lineno: i + 1,
      parameters: [],
      is_generator: false,
      is_async: false,
      is_async_generator: false,
      has_unknown_decorator: false,
      is_conditional: false,
      is_recursive: i === deepCount - 1,
    })),
    call_sites: Array.from({ length: deepCount }, (_, i): CallSiteInfo => ({
      caller_id: `f${i}@${i + 1}`,
      callee_id: `f${(i + 1) % deepCount}@${((i + 1) % deepCount) + 1}`,
      callee_name: `f${(i + 1) % deepCount}`,
      lineno: i + 1,
      col_offset: 0,
      is_in_loop: false,
      loop_depth: 0,
      is_resolved: true,
      args: [],
      arg_classifications: [],
      is_awaited: false,
      is_consumed_generator: false,
      is_builtin: false,
      is_in_async_loop: false,
    })),
    unresolved_calls: [],
    recursion_components: [],
    scc_count: 1,
    mermaid: "",
  };

  const filtered = filterCallGraph(deepGraph, DEFAULT_CALL_GRAPH_FILTERS);
  const positioned = buildCallGraphLayout(filtered);
  assert.equal(positioned.length, deepCount);
  for (const node of positioned) {
    assert.equal(Number.isFinite(node.x), true);
    assert.equal(Number.isFinite(node.y), true);
  }
});

test("formatCallEdgeLabel preserves line numbers, loop depth, and unresolved markers", () => {
  const graph = makeComplexGraph();
  const filtered = filterCallGraph(graph, DEFAULT_CALL_GRAPH_FILTERS);
  const entryEdge = filtered.edges.find(
    (e) => e.source === "entry@3" && e.target === "even@12"
  )!;
  assert.equal(formatCallEdgeLabel(entryEdge), "L5, L8 • loop d=2 • await");

  const unresEdge = filtered.edges.find((e) => !e.isResolved)!;
  assert.equal(formatCallEdgeLabel(unresEdge), "L7 • loop d=1 • unresolved");
});
