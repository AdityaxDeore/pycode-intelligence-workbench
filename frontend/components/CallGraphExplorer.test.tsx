import React from "react";
import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { CallGraphExplorer } from "./CallGraphExplorer";
import type {
  CallGraphData,
  FunctionAnalysisSummary,
  UnifiedScopeMetrics,
} from "@/types/analysis";

beforeAll(() => {
  // Polyfill ResizeObserver and non-zero bounding boxes for @xyflow/react in jsdom
  if (typeof globalThis.ResizeObserver === "undefined") {
    globalThis.ResizeObserver = class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  Object.defineProperty(HTMLElement.prototype, "offsetWidth", {
    configurable: true,
    value: 1000,
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
    configurable: true,
    value: 600,
  });
  HTMLElement.prototype.getBoundingClientRect = () =>
    ({
      width: 1000,
      height: 600,
      top: 0,
      left: 0,
      right: 1000,
      bottom: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
});

afterEach(() => {
  cleanup();
});

function buildSampleCallGraph(): CallGraphData {
  return {
    functions: [
      {
        func_id: "<module>",
        name: "<module>",
        qualified_name: "<module>",
        func_type: "module",
        lineno: 1,
        end_lineno: 20,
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
        func_id: "pipeline@1",
        name: "pipeline",
        qualified_name: "pipeline",
        func_type: "function",
        lineno: 1,
        end_lineno: 6,
        parent_scope_id: "<module>",
        parameters: ["items", "cb"],
        decorators: [],
        is_generator: false,
        is_async: true,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: false,
      },
      {
        func_id: "is_even@8",
        name: "is_even",
        qualified_name: "is_even",
        func_type: "function",
        lineno: 8,
        end_lineno: 11,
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
        func_id: "is_odd@13",
        name: "is_odd",
        qualified_name: "is_odd",
        func_type: "function",
        lineno: 13,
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
        func_id: "unused_helper@18",
        name: "unused_helper",
        qualified_name: "unused_helper",
        func_type: "function",
        lineno: 18,
        end_lineno: 19,
        parent_scope_id: "<module>",
        parameters: [],
        decorators: [],
        is_generator: false,
        is_async: false,
        is_async_generator: false,
        has_unknown_decorator: false,
        is_conditional: false,
        is_recursive: false,
      },
    ],
    call_sites: [
      {
        caller_id: "pipeline@1",
        callee_id: "is_even@8",
        callee_name: "is_even",
        lineno: 4,
        col_offset: 17,
        is_in_loop: true,
        loop_depth: 1,
        is_resolved: true,
        unresolved_reason: null,
        args: ["var:i"],
        arg_classifications: [{ category: "LOOP_VARIABLE_SIZE", detail: "i" }],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "is_even@8",
        callee_id: "is_odd@13",
        callee_name: "is_odd",
        lineno: 11,
        col_offset: 11,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["reduced_expression"],
        arg_classifications: [{ category: "DERIVED_SYMBOLIC_SIZE", detail: "n" }],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "is_odd@13",
        callee_id: "is_even@8",
        callee_name: "is_even",
        lineno: 16,
        col_offset: 11,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: true,
        unresolved_reason: null,
        args: ["reduced_expression"],
        arg_classifications: [{ category: "DERIVED_SYMBOLIC_SIZE", detail: "n" }],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "pipeline@1",
        callee_id: null,
        callee_name: "cb",
        lineno: 5,
        col_offset: 8,
        is_in_loop: true,
        loop_depth: 1,
        is_resolved: false,
        unresolved_reason: "dynamic_dispatch:parameter_callback",
        args: ["var:i"],
        arg_classifications: [],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: false,
        is_in_async_loop: false,
      },
      {
        caller_id: "pipeline@1",
        callee_id: null,
        callee_name: "len",
        lineno: 3,
        col_offset: 19,
        is_in_loop: false,
        loop_depth: 0,
        is_resolved: false,
        unresolved_reason: "builtin:len",
        args: ["var:items"],
        arg_classifications: [],
        is_awaited: false,
        is_consumed_generator: false,
        is_builtin: true,
        is_in_async_loop: false,
      },
    ],
    unresolved_calls: [
      {
        caller_id: "pipeline@1",
        callee_id: null,
        callee_name: "cb",
        lineno: 5,
        col_offset: 8,
        is_in_loop: true,
        loop_depth: 1,
        is_resolved: false,
        unresolved_reason: "dynamic_dispatch:parameter_callback",
        args: ["var:i"],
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
        functions: ["is_even@8", "is_odd@13"],
        is_mutual: true,
        is_solvable: false,
        solved_complexity: null,
        explanation:
          "Mutual recursion cycle detected across 2 functions: is_even@8, is_odd@13",
      },
    ],
    scc_count: 4,
    mermaid: 'flowchart TD\n    pipeline_1["pipeline"] --> is_even_8["is_even"]\n    %% <script>alert(1)</script>',
  };
}

const SAMPLE_FUNCTION_ANALYSES: FunctionAnalysisSummary[] = [
  {
    func_id: "is_even@8",
    name: "is_even",
    time_complexity: "O(n)",
    space_complexity: "O(n)",
    confidence: "MEDIUM",
    analysis_status: "COMPLETE",
  },
];

const SAMPLE_SCOPE_METRICS: UnifiedScopeMetrics[] = [
  {
    scope_id: "is_even@8",
    name: "is_even",
    scope_type: "function",
    lineno: 8,
    end_lineno: 11,
    cyclomatic: {
      cyclomatic_status: "COMPLETE",
      cyclomatic_complexity: 2,
      is_provisional: false,
      total_nodes: 4,
      total_edges: 4,
      reachable_nodes: 4,
      reachable_edges: 4,
      unreachable_basic_blocks: 0,
      decision_points: { if: 1 },
      limitations: [],
    },
    structural: {
      statement_count: 3,
      top_level_statement_count: 3,
      ast_node_count: 15,
      ast_depth: 4,
      control_nesting_depth: 1,
      if_statement_count: 1,
      if_expression_count: 0,
      conditional_count: 1,
      boolean_operator_count: 0,
      assertion_count: 0,
      loop_count: 0,
      comprehension_count: 0,
      diagnostics: [],
    },
    halstead: {
      distinct_operators: 3,
      distinct_operands: 3,
      total_operators: 5,
      total_operands: 5,
      vocabulary: 6,
      length: 10,
      volume: 25.8,
      difficulty: 2.5,
      effort: 64.6,
      volume_status: "AVAILABLE",
      difficulty_status: "AVAILABLE",
      effort_status: "AVAILABLE",
      undefined_reasons: [],
      syntax_coverage_status: "FULL",
      unclassified_syntax_nodes: [],
      operator_inventory: {},
      operand_inventory: {},
    },
  },
];

describe("CallGraphExplorer component", () => {
  it("renders readable empty states for legacy, missing, and empty call-graph payloads", () => {
    const { rerender } = render(
      <CallGraphExplorer rawCallGraph={null} analysisStatus="LEGACY_RECORD" />
    );
    expect(screen.getByText("Call Graph Unavailable")).toBeTruthy();
    expect(
      screen.getByText(/predates structured interprocedural call-graph telemetry/i)
    ).toBeTruthy();

    // Legacy { nodes, edges } payload does not crash
    rerender(
      <CallGraphExplorer rawCallGraph={{ nodes: ["fib"], edges: [] }} />
    );
    expect(screen.getByText("Call Graph Unavailable")).toBeTruthy();

    // Empty structured payload
    rerender(
      <CallGraphExplorer
        rawCallGraph={{
          functions: [],
          call_sites: [],
          unresolved_calls: [],
          recursion_components: [],
          scc_count: 0,
          mermaid: "",
        }}
      />
    );
    expect(screen.getByText("Empty Call Graph")).toBeTruthy();
  });

  it("renders resolved function nodes, mutual recursion annotations, and unresolved call nodes", () => {
    render(
      <CallGraphExplorer
        rawCallGraph={buildSampleCallGraph()}
        functionAnalyses={SAMPLE_FUNCTION_ANALYSES}
        scopeMetrics={SAMPLE_SCOPE_METRICS}
      />
    );

    // Summary badges
    expect(screen.getByText("5 Scopes")).toBeTruthy();
    expect(screen.getByText("3 Resolved Calls")).toBeTruthy();
    expect(screen.getByText("1 Recursion SCC")).toBeTruthy();
    expect(screen.getByText("1 Unresolved")).toBeTruthy();

    // Resolved & unresolved nodes in React Flow canvas
    expect(screen.getByTitle("pipeline")).toBeTruthy();
    expect(screen.getByTitle("is_even")).toBeTruthy();
    expect(screen.getByTitle("is_odd")).toBeTruthy();
    expect(screen.getByTitle("unused_helper")).toBeTruthy();
    expect(screen.getAllByText("MUTUAL REC").length).toBe(2);
    expect(screen.getAllByText("SCC #0").length).toBe(2);
    expect(screen.getByText("? cb")).toBeTruthy();
    expect(screen.getByText("UNRESOLVED")).toBeTruthy();
    expect(screen.getByText("dynamic_dispatch:parameter_callback")).toBeTruthy();
  });

  it("filters by Recursive, Unresolved, Built-ins, Reachable, and Search query", () => {
    render(<CallGraphExplorer rawCallGraph={buildSampleCallGraph()} />);

    // Recursive filter hides non-recursive functions
    fireEvent.click(screen.getByRole("button", { name: /Recursive/i }));
    expect(screen.getByTitle("is_even")).toBeTruthy();
    expect(screen.getByTitle("is_odd")).toBeTruthy();
    expect(screen.queryByTitle("unused_helper")).toBeNull();
    expect(screen.queryByTitle("pipeline")).toBeNull();

    // Reset filters
    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));
    expect(screen.getByTitle("unused_helper")).toBeTruthy();

    // Unresolved filter keeps caller pipeline and unresolved node ? cb
    fireEvent.click(screen.getByRole("button", { name: /^Unresolved$/i }));
    expect(screen.getByTitle("pipeline")).toBeTruthy();
    expect(screen.getByText("? cb")).toBeTruthy();
    expect(screen.queryByTitle("unused_helper")).toBeNull();

    // Built-ins toggle shows ? len alongside ? cb
    fireEvent.click(screen.getByRole("button", { name: /Built-ins/i }));
    expect(screen.getByText("? len")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Reset/i }));

    // Reachable from selected entrypoint (pipeline) excludes unused_helper
    fireEvent.change(screen.getByLabelText("Focus function"), {
      target: { value: "pipeline@1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /^Reachable$/i }));
    expect(screen.getByTitle("pipeline")).toBeTruthy();
    expect(screen.getByTitle("is_even")).toBeTruthy();
    expect(screen.queryByTitle("unused_helper")).toBeNull();

    // Non-matching search shows empty filter state + Reset Filters recovery
    fireEvent.change(screen.getByLabelText("Search call graph"), {
      target: { value: "nonexistent_symbol_xyz" },
    });
    expect(
      screen.getByText("No call-graph nodes match the active filters.")
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Reset Filters/i }));
    expect(screen.getByTitle("unused_helper")).toBeTruthy();
  });

  it("opens node inspector on click, links to Scope Metrics, and inspects unresolved calls", () => {
    const onInspectScope = vi.fn();
    render(
      <CallGraphExplorer
        rawCallGraph={buildSampleCallGraph()}
        functionAnalyses={SAMPLE_FUNCTION_ANALYSES}
        scopeMetrics={SAMPLE_SCOPE_METRICS}
        onInspectScope={onInspectScope}
      />
    );

    // Click resolved recursive node is_even
    fireEvent.click(screen.getByTitle("is_even"));
    expect(screen.getByText("ID: is_even@8 • L8–11")).toBeTruthy();
    expect(screen.getByText("Mutual Recursion (SCC #0)")).toBeTruthy();
    expect(screen.getByText("O(n) / O(n)")).toBeTruthy();
    expect(screen.getByText("Outgoing Call Sites")).toBeTruthy();

    // Trigger Scope Metrics callback
    fireEvent.click(screen.getByRole("button", { name: /Scope Metrics/i }));
    expect(onInspectScope).toHaveBeenCalledWith("is_even@8");

    // Close inspector
    fireEvent.click(screen.getByLabelText("Close node inspector"));
    expect(screen.queryByText("ID: is_even@8 • L8–11")).toBeNull();

    // Click unresolved target node ? cb
    fireEvent.click(screen.getByText("? cb"));
    expect(screen.getByText("Unresolved Call")).toBeTruthy();
    expect(screen.getByText("Caller: pipeline@1")).toBeTruthy();
    expect(screen.getByText("Line 5, Col 8")).toBeTruthy();
  });

  it("renders Mermaid text safely inside <pre><code> without executing HTML/scripts", () => {
    const { container } = render(
      <CallGraphExplorer rawCallGraph={buildSampleCallGraph()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Mermaid/i }));
    expect(
      screen.getByText("Mermaid Flowchart Export (Read-Only Text)")
    ).toBeTruthy();

    // No <script> element should be injected into the DOM
    expect(container.querySelector("script")).toBeNull();
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
  });
});
