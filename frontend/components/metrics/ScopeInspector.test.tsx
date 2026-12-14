import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ScopeInspector } from "./ScopeInspector";
import { makeScope } from "./metricsTestFixtures";

afterEach(cleanup);

const scope = makeScope();

function metricRow(label: string | RegExp) {
  const row = screen.getByText(label).parentElement;
  if (!row) throw new Error("Expected metric row");
  return within(row);
}

it("renders completed CFG counts and a genuine zero discrepancy", () => {
  render(<ScopeInspector scope={scope} />);
  expect(screen.getByText("CFG: COMPLETE")).toBeTruthy();
  expect(screen.getByText("Coverage: FULL")).toBeTruthy();
  expect(metricRow(/Graph Cyclomatic/).getByText("4")).toBeTruthy();
  expect(metricRow("Formula Discrepancy:").getByText("0")).toBeTruthy();
  expect(metricRow("Risk Assessment:").getByText("Rank A")).toBeTruthy();
});

it("labels partial CFG figures as provisional and surfaces limitations", () => {
  render(<ScopeInspector scope={makeScope({
    cyclomatic: {
      ...scope.cyclomatic, cyclomatic_status: "PARTIAL", risk_rank: null, is_provisional: true,
      graph_cyclomatic: 2, decision_cyclomatic: 4, cyclomatic_discrepancy: 2,
      limitations: ["Implicit exception edges are conservative."],
    },
  })} />);
  expect(screen.getByText("CFG: PARTIAL")).toBeTruthy();
  expect(screen.getByText("(Provisional)")).toBeTruthy();
  expect(screen.getByText("Implicit exception edges are conservative.")).toBeTruthy();
  expect(metricRow(/Graph Cyclomatic/).getByText("2")).toBeTruthy();
  expect(metricRow("Risk Assessment:").queryByText(/Rank /)).toBeNull();
});

const unsupported = makeScope({
  cyclomatic: {
    ...scope.cyclomatic, cyclomatic_status: "UNSUPPORTED", cyclomatic_complexity: null,
    risk_rank: null, graph_cyclomatic: null, decision_cyclomatic: null, cyclomatic_discrepancy: null,
  },
});

it("renders unsupported CFG calculations as unavailable", () => {
  render(<ScopeInspector scope={unsupported} />);
  expect(screen.getByText("CFG: UNSUPPORTED")).toBeTruthy();
  expect(metricRow(/Graph Cyclomatic/).getByText("—")).toBeTruthy();
  expect(metricRow(/Decision Cyclomatic/).getByText("—")).toBeTruthy();
  expect(metricRow("Risk Assessment:").getByText("—")).toBeTruthy();
});

// Known production discrepancy fallback. Remove .fails when it renders a missing value.
it.fails("does not fabricate a zero formula discrepancy for unsupported CFG", () => {
  render(<ScopeInspector scope={unsupported} />);
  const row = metricRow("Formula Discrepancy:");
  expect(row.queryByText("0")).toBeNull();
  expect(row.queryByText("—")).not.toBeNull();
});

it.each(["FULL", "PARTIAL", "UNCLASSIFIED_SYNTAX"] as const)("shows %s Halstead coverage", coverage => {
  const syntaxRecord = { node_class: "Match", lineno: 7, col_offset: 0, reason: "No token mapping" };
  render(<ScopeInspector scope={makeScope({
    halstead: {
      ...scope.halstead, syntax_coverage_status: coverage,
      unclassified_syntax_nodes: coverage === "FULL" ? [] : [syntaxRecord],
    },
  })} />);
  expect(screen.getByText("Coverage: " + coverage)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Halstead Science/ }));
  expect(screen.getByText("14.00")).toBeTruthy();
  if (coverage === "FULL") {
    expect(screen.queryByText(/Unclassified Syntax Elements/)).toBeNull();
  } else {
    expect(screen.getByText("Match")).toBeTruthy();
    expect(screen.getByText("Line 7:0")).toBeTruthy();
    expect(screen.getByText("No token mapping")).toBeTruthy();
  }
});

it("renders undefined Halstead metrics and structural diagnostics", () => {
  render(<ScopeInspector scope={makeScope({
    structural: { ...scope.structural, diagnostics: ["Nested functions are separate scopes."] },
    halstead: {
      ...scope.halstead, volume: null, difficulty: null, effort: null,
      volume_status: "UNDEFINED_EMPTY_VOCABULARY", difficulty_status: "UNDEFINED_ZERO_OPERANDS",
      effort_status: "UNDEFINED_DEPENDENCY",
    },
  })} />);
  fireEvent.click(screen.getByRole("button", { name: /AST Structure/ }));
  expect(screen.getByText("Nested functions are separate scopes.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Halstead Science/ }));
  for (const label of ["UNDEFINED_EMPTY_VOCABULARY", "UNDEFINED_ZERO_OPERANDS", "UNDEFINED_DEPENDENCY"]) {
    expect(metricRow(label).getByText("—")).toBeTruthy();
    expect(metricRow(label).queryByText("0.00")).toBeNull();
  }
});
