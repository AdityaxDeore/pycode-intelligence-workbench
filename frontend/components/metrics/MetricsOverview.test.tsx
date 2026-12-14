import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import type { ProjectMetricsSummary } from "@/types/analysis";
import { MetricsOverview } from "./MetricsOverview";

afterEach(cleanup);

const summary: ProjectMetricsSummary = {
  total_scopes: 9,
  procedural_scopes: 6,
  module_scopes: 1,
  class_scopes: 2,
  average_statement_count: 5.8,
  average_ast_depth: 3.3,
  average_control_nesting_depth: 0,
  average_cyclomatic_complexity: 4.2,
  cyclomatic_evaluated_scopes: 3,
  average_halstead_volume: 20.6,
  average_halstead_effort: 12.3,
  halstead_volume_evaluated_scopes: 4,
  halstead_effort_evaluated_scopes: 2,
  partial_coverage_volume_scopes: 2,
  partial_coverage_effort_scopes: 1,
  unclassified_syntax_scopes: 1,
  correlation: { eligible_scope_count: 3, dimensions: {}, disclaimer: "Descriptive only." },
};

it("uses backend averages and each metric's own evaluated population", () => {
  render(<MetricsOverview metrics={summary} />);
  const evaluated = screen.getByText("Evaluated Scopes:").parentElement!;
  expect(within(evaluated).getByText("3 of 6")).toBeTruthy();
  for (const value of ["4.2", "20.6", "12.3", "4 eval", "(2 effort-eval)", "0.0"]) {
    expect(screen.getByText(value)).toBeTruthy();
  }
  expect(screen.getByText(/2 scope\(s\) have partial Halstead coverage/)).toBeTruthy();
  expect(screen.getByText(/1 scope\(s\) contain unclassified Python syntax/)).toBeTruthy();
});

it("distinguishes empty populations from undefined averages", () => {
  render(<MetricsOverview metrics={{
    ...summary,
    total_scopes: 0, procedural_scopes: 0, module_scopes: 0, class_scopes: 0,
    average_statement_count: null, average_ast_depth: undefined, average_control_nesting_depth: null,
    average_cyclomatic_complexity: null, average_halstead_volume: undefined, average_halstead_effort: null,
    cyclomatic_evaluated_scopes: 0, halstead_volume_evaluated_scopes: 0, halstead_effort_evaluated_scopes: 0,
    partial_coverage_volume_scopes: 0, partial_coverage_effort_scopes: 0, unclassified_syntax_scopes: 0,
  }} />);
  expect(screen.getByText("0 of 0")).toBeTruthy();
  expect(screen.getByText("0 eval")).toBeTruthy();
  expect(screen.getByText("(0 effort-eval)")).toBeTruthy();
  expect(screen.getAllByText("—")).toHaveLength(6);
  expect(screen.queryByText("0.0")).toBeNull();
  expect(screen.queryByText(/Diagnostic notice/)).toBeNull();
});

it.each([null, undefined])("shows an unavailable message for an absent report", metrics => {
  render(<MetricsOverview metrics={metrics} />);
  expect(screen.getByText(/Project-level metrics are unavailable/)).toBeTruthy();
  expect(screen.queryByText("Scope Inventory")).toBeNull();
});
