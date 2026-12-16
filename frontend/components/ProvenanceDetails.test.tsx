import React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { AnalysisProvenance } from "@/types/analysis";
import { ProvenanceDetails } from "./ProvenanceDetails";

afterEach(cleanup);

const FULL_PROVENANCE: AnalysisProvenance = {
  provenance_schema_version: "1.0.0",
  analyzer_version: "1.2.3",
  analyzer_build_id: "2026.12.13-rc1",
  backend_python_version: "3.13.14",
  backend_python_implementation: "CPython",
  target_python_syntax_version: "3.13",
  target_python_syntax_explicit: true,
  metrics_schema_version: "1.4.0",
  cost_model_revision: "1.5.0",
};

describe("ProvenanceDetails", () => {
  it("renders all provenance fields including Build ID when present", () => {
    render(<ProvenanceDetails provenance={FULL_PROVENANCE} title="Run Provenance" />);

    const section = screen.getByRole("region", { name: "Run Provenance" });
    expect(within(section).getByText("1.2.3")).toBeTruthy();
    expect(within(section).getByText("Build ID")).toBeTruthy();
    expect(within(section).getByText("2026.12.13-rc1")).toBeTruthy();
    expect(within(section).getByText("3.13.14")).toBeTruthy();
    expect(within(section).getByText("CPython")).toBeTruthy();
    expect(within(section).getByText("3.13")).toBeTruthy();
    expect(within(section).getByText("Explicitly selected")).toBeTruthy();
    expect(within(section).getByText("1.4.0")).toBeTruthy();
    expect(within(section).getByText("1.5.0")).toBeTruthy();
  });

  it("omits Build ID when analyzer_build_id is null or absent and shows runtime default label", () => {
    render(
      <ProvenanceDetails
        provenance={{
          ...FULL_PROVENANCE,
          analyzer_build_id: null,
          target_python_syntax_explicit: false,
        }}
      />
    );

    expect(screen.queryByText("Build ID")).toBeNull();
    expect(screen.getByText("Defaulted to backend runtime")).toBeTruthy();
  });

  it.each([null, undefined])(
    "renders a graceful unavailable message for %s provenance without placeholder values",
    (missing) => {
      render(<ProvenanceDetails provenance={missing} />);

      expect(
        screen.getByText("Provenance metadata unavailable (historical or unversioned record).")
      ).toBeTruthy();
      expect(screen.queryByText("Analyzer version")).toBeNull();
      expect(screen.queryByText("Build ID")).toBeNull();
    }
  );
});
