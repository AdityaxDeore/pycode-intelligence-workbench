"""Regression tests: operation scans respect deferred function bodies (issue #37).

OperationAnalyzer used whole-subtree ``ast.walk()`` traversals, so sorting,
allocation, copy and loop diagnostics inside a nested function body were
charged to the enclosing function (and, for the module, every function body
in the file was charged to ``<module>``). A nested body only runs when the
function is called, so its cost must reach the caller only through the
resolved call graph.
"""

import ast
import textwrap

import pytest

from app.analyzers.complexity_analyzer import ComplexityAnalyzer
from app.analyzers.function_index import iter_execution_nodes
from app.analyzers.operation_analyzer import OperationAnalyzer


def _tree(source: str) -> ast.Module:
    return ast.parse(textwrap.dedent(source))


def _func(tree: ast.AST, name: str):
    return next(n for n in ast.walk(tree)
                if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == name)


def _analyses(source: str):
    result = ComplexityAnalyzer().analyze(_tree(source))
    return result, {fa["name"]: fa for fa in result.function_analyses}


def _op_names(report):
    return [op["name"] for op in report.operations]


# ------------------------------------------------------------------------------
# The issue's reproduction
# ------------------------------------------------------------------------------

UNUSED = """
def outer(values):
    def unused_helper():
        return sorted(values)
    return len(values)

outer([3, 1, 2])
"""

CALLED = """
def outer(values):
    def helper():
        return sorted(values)
    return helper()

outer([3, 1, 2])
"""


def test_unused_nested_helper_does_not_charge_outer_or_module():
    result, fa = _analyses(UNUSED)
    assert fa["outer"]["time_complexity"] == "O(1)"
    assert not any("Sorting" in p for p in fa["outer"]["patterns"])
    assert result.analysis_scope == "module"
    assert result.time_complexity == "O(1)"
    assert not any("Sorting" in p for p in result.detected_patterns)
    # The helper itself is still analysed as its own scope.
    assert fa["unused_helper"]["time_complexity"] == "O(n log n)"


def test_called_nested_helper_is_composed_through_the_call_graph():
    result, fa = _analyses(CALLED)
    assert fa["outer"]["time_complexity"] == "O(n log n)"
    assert "Sequential call to 'helper' (O(n log n))" in fa["outer"]["patterns"]
    # outer's own body does no sorting: the cost arrives via the call only.
    assert "Sorting operation (O(n log n))" not in fa["outer"]["patterns"]
    assert result.time_complexity == "O(n log n)"
    assert result.detected_patterns == ["Sequential call to 'outer' (O(n log n))"]


def test_issue_reproduction_via_analyze_endpoint():
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as client:
        unused = client.post("/api/analyze", json={"title": "Issue 37 unused", "code": UNUSED}).json()
        called = client.post("/api/analyze", json={"title": "Issue 37 called", "code": CALLED}).json()
    assert unused["success"] is True and called["success"] is True
    assert unused["time_complexity"] == "O(1)"
    assert called["time_complexity"] == "O(n log n)"
    outer_unused = next(fa for fa in unused["function_analyses"] if fa["name"] == "outer")
    assert outer_unused["time_complexity"] == "O(1)"


# ------------------------------------------------------------------------------
# OperationAnalyzer.analyze(): one lexical execution scope
# ------------------------------------------------------------------------------

@pytest.mark.parametrize("nested_body, flag", [
    ("return sorted(values)", "has_sorting"),
    ("values.sort()", "has_sorting"),
    ("return list(values)", "has_list_copy"),
    ("values.insert(0, 1)", "has_quadratic_insert"),
])
def test_nested_function_operations_are_not_charged_to_enclosing(nested_body, flag):
    tree = _tree(f"""
        def outer(values):
            def helper():
                {nested_body}
            return len(values)
    """)
    analyzer = OperationAnalyzer()
    assert getattr(analyzer.analyze(_func(tree, "outer")), flag) is False
    assert getattr(analyzer.analyze(_func(tree, "helper")), flag) is True


@pytest.mark.parametrize("allocation, expected", [
    ("[[0] * n for _ in range(n)]", "O(n²)"),
    ("[0] * n", "O(n)"),
    ("[v for v in range(n)]", "O(n)"),
])
def test_nested_allocations_are_not_charged_to_enclosing(allocation, expected):
    tree = _tree(f"""
        def outer(n):
            def build():
                return {allocation}
            return n
    """)
    analyzer = OperationAnalyzer()
    outer_report = analyzer.analyze(_func(tree, "outer"))
    assert outer_report.space_complexity_from_allocations == "O(1)"
    assert outer_report.detected_allocations == []
    assert analyzer.analyze(_func(tree, "build")).space_complexity_from_allocations == expected


def test_nested_allocation_is_charged_once_called():
    _, fa = _analyses("""
        def outer(n):
            def build():
                return [[0] * n for _ in range(n)]
            return build()
    """)
    assert fa["build"]["time_complexity"] == "O(n²)"
    assert fa["outer"]["time_complexity"] == "O(n²)"
    assert "Sequential call to 'build' (O(n²))" in fa["outer"]["patterns"]
    assert not any(p.startswith("Array allocation") for p in fa["outer"]["patterns"])


def test_nested_comprehension_is_not_counted_in_enclosing_patterns():
    _, fa = _analyses("""
        def outer(values):
            def doubled():
                return [v * 2 for v in values]
            return len(values)
    """)
    assert not any("comprehension" in p for p in fa["outer"]["patterns"])
    assert any("comprehension" in p for p in fa["doubled"]["patterns"])


def test_nested_class_methods_are_not_charged_to_enclosing():
    tree = _tree("""
        def outer(values):
            class Sorter:
                def run(self):
                    return sorted(values)
                def grid(self, n):
                    return [[0] * n for _ in range(n)]
            return len(values)
    """)
    report = OperationAnalyzer().analyze(_func(tree, "outer"))
    assert report.has_sorting is False
    assert report.space_complexity_from_allocations == "O(1)"
    _, fa = _analyses(ast.unparse(tree))
    assert fa["outer"]["time_complexity"] == "O(1)"


@pytest.mark.parametrize("wrapper", [
    "if flag:\n        {defn}",
    "for _ in values:\n        {defn}",
    "try:\n        {defn}\n    except ValueError:\n        pass",
    "with ctx:\n        {defn}",
])
def test_nested_function_inside_compound_statement_is_not_charged(wrapper):
    defn = "def helper():\n            return sorted(values)"
    source = "def outer(values, flag, ctx):\n    " + wrapper.format(defn=defn) + "\n    return 0\n"
    tree = ast.parse(source)
    report = OperationAnalyzer().analyze(_func(tree, "outer"))
    assert report.has_sorting is False
    assert "sorted" not in _op_names(report)


def test_loop_flags_do_not_leak_into_nested_body():
    """A def inside a loop does not make the helper's work 'in loop' for outer."""
    tree = _tree("""
        def outer(rows, lookup):
            for row in rows:
                def check(x):
                    return x in lookup
            return 0
    """)
    report = OperationAnalyzer().analyze(_func(tree, "outer"))
    assert report.has_linear_search_in_loop is False
    assert report.optimization_hints == []


def test_async_nested_function_is_deferred_too():
    tree = _tree("""
        async def outer(values):
            async def helper():
                return sorted(values)
            return len(values)
    """)
    assert OperationAnalyzer().analyze(_func(tree, "outer")).has_sorting is False


def test_module_scope_excludes_function_bodies():
    tree = _tree("""
        def ranked(values):
            return sorted(values)

        data = [3, 1, 2]
    """)
    report = OperationAnalyzer().analyze(tree)
    assert report.has_sorting is False
    assert report.operations == []


def test_module_scope_still_sees_its_own_operations():
    tree = _tree("""
        def ranked(values):
            return values

        data = sorted([3, 1, 2])
    """)
    assert OperationAnalyzer().analyze(tree).has_sorting is True


def test_enclosing_own_operations_are_still_detected():
    tree = _tree("""
        def outer(values):
            def helper():
                return 1
            ordered = sorted(values)
            for v in values:
                if v in ordered:
                    pass
            return [[0] * len(values) for _ in values]
    """)
    report = OperationAnalyzer().analyze(_func(tree, "outer"))
    assert report.has_sorting is True
    assert report.has_linear_search_in_loop is True
    assert report.space_complexity_from_allocations == "O(n²)"


# ------------------------------------------------------------------------------
# Definition-time expressions run in the enclosing scope
# ------------------------------------------------------------------------------

def test_default_argument_runs_in_enclosing_scope():
    tree = _tree("""
        def outer(values):
            def helper(order=sorted(values)):
                return order
            return 0
    """)
    assert OperationAnalyzer().analyze(_func(tree, "outer")).has_sorting is True
    assert OperationAnalyzer().analyze(_func(tree, "helper")).has_sorting is False


def test_decorator_and_class_base_run_in_enclosing_scope():
    tree = _tree("""
        def outer(values, register, make_base):
            @register(sorted(values))
            def helper():
                return 1

            class Local(make_base(list(values))):
                pass
            return 0
    """)
    report = OperationAnalyzer().analyze(_func(tree, "outer"))
    assert report.has_sorting is True
    assert report.has_list_copy is True


def test_lambda_body_stays_in_enclosing_scope():
    """Lambdas are not indexed as separate scopes and usually run immediately."""
    tree = _tree("""
        def outer(rows):
            return list(map(lambda r: sorted(r), rows))
    """)
    assert OperationAnalyzer().analyze(_func(tree, "outer")).has_sorting is True


def test_iter_execution_nodes_matches_ast_walk_without_nested_scopes():
    tree = _tree("""
        x = [i * 2 for i in range(10)]
        for i in x:
            if i in x:
                y = sorted(x)[1:]
    """)
    assert [type(n) for n in iter_execution_nodes(tree.body)] == \
        [type(n) for n in ast.walk(tree)][1:]


# ------------------------------------------------------------------------------
# File-wide suggestions still cover every scope, once
# ------------------------------------------------------------------------------

def test_file_suggestions_still_include_nested_function_hints_once():
    result, _ = _analyses("""
        def outer(rows, enabled):
            if enabled:
                def helper(items):
                    for item in items:
                        items.sort()
                    return items
                return helper(rows)
            return rows
    """)
    sort_hints = [s for s in result.optimization_suggestions if "Repeated sorting" in s]
    # Previously reported twice: once for helper and once more through outer.
    assert len(sort_hints) == 1


def test_analyze_all_scopes_merges_every_scope():
    tree = _tree("""
        def a(v):
            for x in v:
                v.sort()

        class C:
            def b(self, v):
                return [[0] * len(v) for _ in v]

        data = list([1])
    """)
    merged = OperationAnalyzer().analyze_all_scopes(tree)
    assert merged.has_sorting and merged.has_repeated_sort_in_loop
    assert merged.space_complexity_from_allocations == "O(n²)"
    assert merged.has_list_copy
    assert len([h for h in merged.optimization_hints if "Repeated sorting" in h]) == 1
