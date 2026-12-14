import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScopeMetricsTable } from "./ScopeMetricsTable";
import { makeScope } from "./metricsTestFixtures";

afterEach(cleanup);

const base = makeScope();
const moduleScope = makeScope({
  scope_id: "<module>", name: "Zulu", scope_type: "module", lineno: 1,
  structural: { ...base.structural, statement_count: 8, ast_depth: 2 },
  halstead: { ...base.halstead, volume: 6, effort: 2 },
  cyclomatic: { ...base.cyclomatic, cyclomatic_complexity: 1 },
});
const classScope = makeScope({
  scope_id: "class:Alpha@9", name: "Alpha", scope_type: "class_body", lineno: 9,
  structural: { ...base.structural, statement_count: 0, ast_depth: 5 },
  halstead: {
    ...base.halstead, volume: null, difficulty: null, effort: null,
    volume_status: "UNDEFINED_EMPTY_VOCABULARY", difficulty_status: "UNDEFINED_ZERO_OPERANDS",
    effort_status: "UNDEFINED_DEPENDENCY", syntax_coverage_status: "UNCLASSIFIED_SYNTAX",
  },
  cyclomatic: { ...base.cyclomatic, cyclomatic_status: "UNSUPPORTED", cyclomatic_complexity: null, risk_rank: null },
});
const scopes = [moduleScope, base, classScope];
const canonical = ["Zulu", "example", "Alpha"];

const cases = [
  ["Scope / Identifier", ["Alpha", "example", "Zulu"]],
  ["Type", ["Alpha", "example", "Zulu"]],
  ["Lines", ["Zulu", "example", "Alpha"]],
  ["Cyclomatic (M)", ["Alpha", "Zulu", "example"]],
  ["Stmts", ["Alpha", "example", "Zulu"]],
  ["Depth", ["Zulu", "example", "Alpha"]],
  ["Volume (V)", ["Alpha", "Zulu", "example"]],
  ["Effort (E)", ["Alpha", "Zulu", "example"]],
] as const;

function rowNames() {
  return screen.getAllByRole("row").slice(1).map(row =>
    within(row).getAllByRole("cell")[0].firstElementChild?.firstElementChild?.textContent,
  );
}

it.each(cases)("sorts %s in both directions and cycles back to canonical order", (column, ascending) => {
  render(<ScopeMetricsTable scopes={scopes} />);
  expect(rowNames()).toEqual(canonical);
  const sort = screen.getByRole("button", { name: column });
  fireEvent.click(sort);
  expect(rowNames()).toEqual(ascending);
  fireEvent.click(sort);
  expect(rowNames()).toEqual([...ascending].reverse());
  fireEvent.click(sort);
  expect(rowNames()).toEqual(canonical);
  expect(scopes.map(scope => scope.name)).toEqual(canonical);
});

it("resets ordering with the reset button", () => {
  render(<ScopeMetricsTable scopes={scopes} />);
  fireEvent.click(screen.getByRole("button", { name: "Scope / Identifier" }));
  fireEvent.click(screen.getByRole("button", { name: "Reset to Canonical Order" }));
  expect(rowNames()).toEqual(canonical);
  expect(screen.queryByRole("button", { name: "Reset to Canonical Order" })).toBeNull();
});

it("selects and clears a row by mouse, keyboard, and inspector close", () => {
  const onSelectScope = vi.fn();
  render(<ScopeMetricsTable scopes={scopes} onSelectScope={onSelectScope} />);
  const row = screen.getByRole("row", { name: /example@3/ });
  fireEvent.click(row);
  expect(row.getAttribute("aria-selected")).toBe("true");
  expect(onSelectScope).toHaveBeenLastCalledWith(base);
  expect(screen.getByRole("region", { name: "Detailed Scope Inspector for example" })).toBeTruthy();

  fireEvent.keyDown(row, { key: " " });
  expect(row.getAttribute("aria-selected")).toBe("false");
  expect(onSelectScope).toHaveBeenLastCalledWith(null);

  fireEvent.keyDown(row, { key: "Enter" });
  expect(onSelectScope).toHaveBeenLastCalledWith(base);
  fireEvent.click(screen.getByRole("button", { name: "Close Scope Inspector" }));
  expect(onSelectScope).toHaveBeenLastCalledWith(null);
  expect(screen.queryByRole("region", { name: "Detailed Scope Inspector for example" })).toBeNull();
});

it("drops the inspector when its controlled selection is absent from a new report", () => {
  const { rerender } = render(<ScopeMetricsTable scopes={scopes} selectedScopeId={base.scope_id} />);
  expect(screen.getByRole("region", { name: "Detailed Scope Inspector for example" })).toBeTruthy();
  rerender(<ScopeMetricsTable scopes={[moduleScope]} selectedScopeId={base.scope_id} />);
  expect(screen.queryByRole("region", { name: /Detailed Scope Inspector/ })).toBeNull();
});

it.each([{ scopes: undefined }, { scopes: null }, { scopes: [] }])(
  "renders the empty state for an absent or empty population (%j)",
  ({ scopes }) => {
    render(<ScopeMetricsTable scopes={scopes} />);
    expect(screen.getByText(/No per-scope metrics available/)).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
  },
);

it("distinguishes a real zero from missing Halstead values", () => {
  render(<ScopeMetricsTable scopes={scopes} />);
  const row = within(screen.getByRole("row", { name: /class:Alpha@9/ }));
  expect(row.getByText("UNSUPPORTED")).toBeTruthy();
  expect(row.getByText("Unclassified")).toBeTruthy();
  expect(row.getByText("0")).toBeTruthy();
  expect(row.getAllByText("—")).toHaveLength(3);
});
