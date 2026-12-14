import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { AnalysisProvenance, HistoryComparisonResponse } from "@/types/analysis";
import { CompareModal } from "./CompareModal";

afterEach(cleanup);

function makeProvenance(overrides: Partial<AnalysisProvenance> = {}): AnalysisProvenance {
  return {
    provenance_schema_version: "1.0.0",
    analyzer_version: "1.0.0",
    analyzer_build_id: null,
    backend_python_version: "3.13.14",
    backend_python_implementation: "CPython",
    target_python_syntax_version: "3.13",
    target_python_syntax_explicit: false,
    metrics_schema_version: "1.0.0",
    cost_model_revision: "1.0.0",
    ...overrides,
  };
}

function makeComparison(
  overrides: Partial<HistoryComparisonResponse> = {}
): HistoryComparisonResponse {
  return {
    base_id: "sub-base",
    base_title: "Baseline Snippet",
    base_created_at: "2026-12-13T10:00:00Z",
    base_schema_version: "1.0.0",
    base_is_legacy: false,
    base_provenance: makeProvenance({ analyzer_build_id: "build-base-1" }),

    target_id: "sub-target",
    target_title: "Target Snippet",
    target_created_at: "2026-12-13T11:00:00Z",
    target_schema_version: "1.0.0",
    target_is_legacy: false,
    target_provenance: makeProvenance({ analyzer_build_id: "build-target-2" }),

    schema_compatible: true,
    provenance_compatibility: {
      status: "COMPARABLE",
      fully_comparable: true,
      base_provenance_present: true,
      target_provenance_present: true,
      reasons: [],
      informational_differences: [],
      comparable_groups: [
        "headline_complexity",
        "unresolved_inventory",
        "code_statistics",
        "scope_metrics",
        "project_metrics",
      ],
      affected_groups: [],
      unavailable_groups: [],
    },
    headline: {
      time_complexity: { base_value: "O(n²)", target_value: "O(n)", status: "CHANGED" },
      tight_bound: { base_value: "Θ(n²)", target_value: "Θ(n)", status: "CHANGED" },
      space_complexity: { base_value: "O(1)", target_value: "O(n)", status: "CHANGED" },
      auxiliary_space: { base_value: "O(1)", target_value: "O(n)", status: "CHANGED" },
      confidence: { base_value: "HIGH", target_value: "HIGH", status: "IDENTICAL" },
      analysis_status: { base_value: "COMPLETE", target_value: "COMPLETE", status: "IDENTICAL" },
      analysis_complete: { base_value: true, target_value: true, status: "IDENTICAL" },
      recurrence: { base_value: "None", target_value: "None", status: "IDENTICAL" },
    },
    statistics: {
      loop_count: { base_value: 2, target_value: 1, status: "CHANGED", delta: -1 },
    },
    patterns_added: ["Hash lookup"],
    patterns_removed: ["Nested loop"],
    patterns_retained: [],
    unresolved_costs_diff: {
      base_count: 0,
      target_count: 0,
      delta: 0,
      status: "IDENTICAL",
      added: [],
      removed: [],
      retained: [],
    },
    unresolved_calls_diff: {
      base_count: 0,
      target_count: 0,
      delta: 0,
      status: "IDENTICAL",
      added: [],
      removed: [],
      retained: [],
    },
    scope_metrics: [
      {
        canonical_id: "solve@1",
        scope_name: "solve",
        scope_type: "function",
        status: "CHANGED",
        line_number: { base_value: 1, target_value: 1, status: "IDENTICAL", delta: 0 },
        cyclomatic_complexity: { base_value: 3, target_value: 2, status: "CHANGED", delta: -1 },
        halstead_volume: { base_value: 40, target_value: 28, status: "CHANGED", delta: -12 },
        halstead_effort: { base_value: 120, target_value: 70, status: "CHANGED", delta: -50 },
        ast_depth: { base_value: 5, target_value: 4, status: "CHANGED", delta: -1 },
        control_nesting_depth: { base_value: 2, target_value: 1, status: "CHANGED", delta: -1 },
      },
    ],
    project_metrics: {
      total_scopes: { base_value: 1, target_value: 1, status: "IDENTICAL", delta: 0 },
    },
    disclaimer: "Static comparison disclaimer.",
    ...overrides,
  };
}

describe("CompareModal provenance & compatibility UI", () => {
  it("renders COMPARABLE status with distinct base/target provenance and all comparable groups", () => {
    render(
      <CompareModal
        isOpen
        onClose={vi.fn()}
        comparison={makeComparison({
          provenance_compatibility: {
            status: "COMPARABLE",
            fully_comparable: true,
            base_provenance_present: true,
            target_provenance_present: true,
            reasons: [],
            informational_differences: ["Analyzer build ID differs (build-base-1 -> build-target-2)."],
            comparable_groups: [
              "headline_complexity",
              "unresolved_inventory",
              "code_statistics",
              "scope_metrics",
              "project_metrics",
            ],
            affected_groups: [],
            unavailable_groups: [],
          },
        })}
      />
    );

    const summary = screen.getByRole("region", { name: "Provenance Compatibility Summary" });
    expect(within(summary).getByText(/Compatibility Status: Comparable/)).toBeTruthy();
    expect(within(summary).getByText("COMPARABLE")).toBeTruthy();
    expect(
      within(summary).getByText("Analyzer build ID differs (build-base-1 -> build-target-2).")
    ).toBeTruthy();

    const baseProv = screen.getByRole("region", { name: "Baseline Provenance" });
    const targetProv = screen.getByRole("region", { name: "Target Provenance" });
    expect(within(baseProv).getByText("build-base-1")).toBeTruthy();
    expect(within(targetProv).getByText("build-target-2")).toBeTruthy();
    expect(screen.getByText("O(n²)")).toBeTruthy();
  });

  it("renders QUALIFIED status while preserving structural metrics and hiding unavailable cost diffs", () => {
    render(
      <CompareModal
        isOpen
        onClose={vi.fn()}
        comparison={makeComparison({
          base_provenance: makeProvenance({ cost_model_revision: "1.0.0" }),
          target_provenance: makeProvenance({ cost_model_revision: "2.0.0" }),
          provenance_compatibility: {
            status: "QUALIFIED",
            fully_comparable: false,
            base_provenance_present: true,
            target_provenance_present: true,
            reasons: [
              "Cost-model major revision differs (1.0.0 -> 2.0.0); cost-dependent metrics are marked unavailable while structural metrics remain comparable.",
            ],
            informational_differences: [],
            comparable_groups: ["code_statistics", "scope_metrics", "project_metrics"],
            affected_groups: ["headline_complexity", "unresolved_inventory"],
            unavailable_groups: ["headline_complexity", "unresolved_inventory"],
          },
          headline: {
            time_complexity: { base_value: "O(n²)", target_value: "O(n)", status: "UNAVAILABLE" },
            tight_bound: { base_value: "Θ(n²)", target_value: "Θ(n)", status: "UNAVAILABLE" },
            space_complexity: { base_value: "O(1)", target_value: "O(n)", status: "UNAVAILABLE" },
            auxiliary_space: { base_value: "O(1)", target_value: "O(n)", status: "UNAVAILABLE" },
            confidence: { base_value: "HIGH", target_value: "HIGH", status: "UNAVAILABLE" },
            analysis_status: { base_value: "COMPLETE", target_value: "COMPLETE", status: "UNAVAILABLE" },
            analysis_complete: { base_value: true, target_value: true, status: "UNAVAILABLE" },
            recurrence: { base_value: "None", target_value: "None", status: "UNAVAILABLE" },
          },
          patterns_added: [],
          patterns_removed: [],
          patterns_retained: [],
        })}
      />
    );

    const summary = screen.getByRole("region", { name: "Provenance Compatibility Summary" });
    expect(within(summary).getByText(/Compatibility Status: Qualified/)).toBeTruthy();
    expect(
      within(summary).getByText(/Cost-model major revision differs \(1\.0\.0 -> 2\.0\.0\)/)
    ).toBeTruthy();

    // Unavailable cost values must NOT be presented as trustworthy diffs
    expect(screen.queryByText("O(n²)")).toBeNull();
    expect(
      screen.getByText(
        "Static patterns comparison is unavailable due to cost-model or schema incompatibility."
      )
    ).toBeTruthy();

    // Structural metrics remain visible and comparable
    expect(screen.getByText("loop count")).toBeTruthy();
    expect(screen.getByText("solve")).toBeTruthy();
    expect(screen.getByText("total scopes")).toBeTruthy();
  });

  it("renders qualified group results when status is QUALIFIED without unavailable groups", () => {
    render(
      <CompareModal
        isOpen
        onClose={vi.fn()}
        comparison={makeComparison({
          base_provenance: makeProvenance({ cost_model_revision: "1.0.0" }),
          target_provenance: makeProvenance({ cost_model_revision: "1.1.0" }),
          provenance_compatibility: {
            status: "QUALIFIED",
            fully_comparable: false,
            base_provenance_present: true,
            target_provenance_present: true,
            reasons: ["Cost-model revision differs (1.0.0 -> 1.1.0)."],
            informational_differences: [],
            comparable_groups: ["code_statistics", "scope_metrics", "project_metrics"],
            affected_groups: ["headline_complexity", "unresolved_inventory"],
            unavailable_groups: [],
          },
        })}
      />
    );

    expect(screen.getByText(/Compatibility Status: Qualified/)).toBeTruthy();
    // Qualified headline values remain visible alongside the Qualified badge
    expect(screen.getByText("O(n²)")).toBeTruthy();
    expect(screen.getAllByText("O(n)").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Qualified").length).toBeGreaterThanOrEqual(2);
  });

  it("renders LEGACY_QUALIFIED status safely when historical provenance is null", () => {
    render(
      <CompareModal
        isOpen
        onClose={vi.fn()}
        comparison={makeComparison({
          base_is_legacy: true,
          base_provenance: null,
          target_provenance: makeProvenance(),
          provenance_compatibility: {
            status: "LEGACY_QUALIFIED",
            fully_comparable: false,
            base_provenance_present: false,
            target_provenance_present: true,
            reasons: [
              "Baseline record lacks provenance metadata; comparison is legacy-qualified and full reproducibility cannot be verified.",
            ],
            informational_differences: [],
            comparable_groups: [],
            affected_groups: [
              "headline_complexity",
              "unresolved_inventory",
              "code_statistics",
              "scope_metrics",
              "project_metrics",
            ],
            unavailable_groups: [],
          },
        })}
      />
    );

    const summary = screen.getByRole("region", { name: "Provenance Compatibility Summary" });
    expect(within(summary).getByText(/Compatibility Status: Legacy \/ Qualified/)).toBeTruthy();
    expect(within(summary).getByText("LEGACY_QUALIFIED")).toBeTruthy();
    expect(
      screen.getByText("Baseline provenance metadata unavailable (historical record).")
    ).toBeTruthy();
    expect(screen.getByText("O(n²)")).toBeTruthy();
  });

  it("renders INCOMPATIBLE status and suppresses untrusted statistics and metric values", () => {
    render(
      <CompareModal
        isOpen
        onClose={vi.fn()}
        comparison={makeComparison({
          schema_compatible: false,
          provenance_compatibility: {
            status: "INCOMPATIBLE",
            fully_comparable: false,
            base_provenance_present: true,
            target_provenance_present: true,
            reasons: ["Incompatible metrics schema major versions (1.0.0 vs 2.0.0)."],
            informational_differences: [],
            comparable_groups: [],
            affected_groups: [
              "headline_complexity",
              "unresolved_inventory",
              "code_statistics",
              "scope_metrics",
              "project_metrics",
            ],
            unavailable_groups: [
              "headline_complexity",
              "unresolved_inventory",
              "code_statistics",
              "scope_metrics",
              "project_metrics",
            ],
          },
          headline: {
            time_complexity: { base_value: "O(n²)", target_value: "O(n)", status: "UNAVAILABLE" },
            tight_bound: { base_value: "Θ(n²)", target_value: "Θ(n)", status: "UNAVAILABLE" },
            space_complexity: { base_value: "O(1)", target_value: "O(n)", status: "UNAVAILABLE" },
            confidence: { base_value: "HIGH", target_value: "HIGH", status: "UNAVAILABLE" },
            analysis_status: { base_value: "COMPLETE", target_value: "COMPLETE", status: "UNAVAILABLE" },
            analysis_complete: { base_value: true, target_value: true, status: "UNAVAILABLE" },
          },
          statistics: {
            loop_count: { base_value: 99, target_value: 42, status: "UNAVAILABLE", delta: null },
          },
        })}
      />
    );

    const summary = screen.getByRole("region", { name: "Provenance Compatibility Summary" });
    expect(within(summary).getByText(/Compatibility Status: Incompatible/)).toBeTruthy();
    expect(within(summary).getByText("INCOMPATIBLE")).toBeTruthy();
    expect(
      screen.getByText(
        "Code statistics comparison is unavailable due to incompatible schema or provenance."
      )
    ).toBeTruthy();
    // Raw numbers from unavailable groups must not appear as trustworthy values
    expect(screen.queryByText("99")).toBeNull();
    expect(screen.queryByText("42")).toBeNull();
    expect(screen.queryByText("O(n²)")).toBeNull();
  });

  it("handles older comparison responses lacking provenance_compatibility without crashing", () => {
    const legacyShape = makeComparison();
    delete legacyShape.base_provenance;
    delete legacyShape.target_provenance;
    delete legacyShape.provenance_compatibility;
    delete legacyShape.unresolved_calls_diff;
    legacyShape.schema_compatible = false;
    legacyShape.project_metrics = null;
    legacyShape.statistics = {
      loop_count: { base_value: 77, target_value: 88, status: "UNAVAILABLE", delta: null },
    };

    render(<CompareModal isOpen onClose={vi.fn()} comparison={legacyShape} />);

    expect(screen.getByText("Incompatible Snapshot Schema Versions")).toBeTruthy();
    expect(
      screen.getByText("Baseline provenance metadata unavailable (historical record).")
    ).toBeTruthy();
    // Even without provenance_compatibility, UNAVAILABLE statistic diffs do not leak raw numbers
    expect(screen.queryByText("77")).toBeNull();
    expect(screen.queryByText("88")).toBeNull();
  });
});
