"""Regression tests: while-loop bounds ignore deferred nested scopes (issue #41).

LoopAnalyzer._inspect_while_body() scanned the loop with ``ast.walk()``, so a
halving/doubling assignment inside a nested function or class body was taken
as an update of the loop variable and produced an O(log n) bound. Only updates
that run in the loop's own scope may justify a logarithmic bound.
"""

import ast
import textwrap

import pytest

from app.analyzers.complexity_analyzer import ComplexityAnalyzer
from app.analyzers.loop_analyzer import LoopAnalyzer


def _tree(source: str) -> ast.Module:
    return ast.parse(textwrap.dedent(source))


def _loop(source: str, func: str = "process"):
    tree = _tree(source)
    node = next(n for n in tree.body if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)) and n.name == func)
    return LoopAnalyzer().analyze(node, skip_nested_functions=True)[0]


def _process(source: str):
    result = ComplexityAnalyzer().analyze(_tree(source))
    return result, {fa["name"]: fa for fa in result.function_analyses}["process"]


ISSUE_SOURCE = """
def process(n):
    while n > 1:
        def halve_later():
            nonlocal n
            n //= 2
"""

DIRECT_SOURCE = """
def process(n):
    while n > 1:
        n //= 2
"""

CALLED_HELPER_SOURCE = """
def process(n):
    while n > 1:
        def halve():
            nonlocal n
            n //= 2
        halve()
"""


# ------------------------------------------------------------------------------
# The issue's reproduction and its comparison cases
# ------------------------------------------------------------------------------

def test_uncalled_nested_update_does_not_establish_log_bound():
    loop = _loop(ISSUE_SOURCE)
    assert loop.is_halving is False
    assert loop.complexity_class == "O(n)"
    assert "halves" not in loop.reasoning
    _, process = _process(ISSUE_SOURCE)
    assert process["time_complexity"] != "O(log n)"


def test_direct_update_is_still_logarithmic():
    loop = _loop(DIRECT_SOURCE)
    assert loop.is_halving is True
    assert loop.complexity_class == "O(log n)"
    _, process = _process(DIRECT_SOURCE)
    assert process["time_complexity"] == "O(log n)"


def test_called_helper_update_is_reported_not_assumed():
    loop = _loop(CALLED_HELPER_SOURCE)
    assert loop.is_halving is False
    assert loop.complexity_class == "O(n)"
    assert "Condition variable 'n' is updated only through nested callable 'halve'" in loop.reasoning
    assert "Interprocedural loop-bound effects are not modelled" in loop.reasoning


def test_uncalled_helper_gets_no_interprocedural_note():
    assert "nested callable" not in _loop(ISSUE_SOURCE).reasoning


def test_issue_reproduction_via_analyze_endpoint():
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as client:
        data = client.post("/api/analyze", json={"title": "Issue 41", "code": ISSUE_SOURCE}).json()
    assert data["success"] is True
    assert data["time_complexity"] != "O(log n)"
    assert all(not loop["is_halving"] for loop in data["loops"])


# ------------------------------------------------------------------------------
# Other deferred or separate scopes inside the loop
# ------------------------------------------------------------------------------

@pytest.mark.parametrize("nested", [
    # doubling inside an uncalled nested function
    "def grow():\n            nonlocal n\n            n *= 2",
    # async nested function
    "async def later():\n            nonlocal n\n            n //= 2",
    # class bodies bind class attributes, not the function's n
    "class Step:\n            n = 8\n            n //= 2",
    # assignment form inside a nested function
    "def later():\n            nonlocal n\n            n = n // 2",
    # method of a nested class
    "class Box:\n            def shrink(self, n):\n                n >>= 1\n                return n",
])
def test_nested_scope_updates_do_not_bound_the_loop(nested):
    source = f"def process(n):\n    while n > 1:\n        {nested}\n"
    loop = _loop(source)
    assert loop.is_halving is False and loop.is_doubling is False
    assert loop.complexity_class == "O(n)"


def test_binary_search_inside_nested_function_does_not_mark_outer_loop():
    loop = _loop("""
        def process(items, low, high):
            while low < high:
                def search(target):
                    low, high = 0, len(items)
                    mid = (low + high) // 2
                    low = mid + 1
                    return mid
    """)
    assert loop.is_binary_search is False
    assert loop.complexity_class == "O(n)"


def test_direct_binary_search_is_still_detected():
    loop = _loop("""
        def process(items, target):
            low, high = 0, len(items)
            while low < high:
                mid = (low + high) // 2
                if items[mid] < target:
                    low = mid + 1
                else:
                    high = mid
    """)
    assert loop.is_binary_search is True
    assert loop.complexity_class == "O(log n)"


def test_direct_update_inside_compound_statement_still_counts():
    loop = _loop("""
        def process(n):
            while n > 1:
                if n % 2:
                    n -= 1
                else:
                    n //= 2
    """)
    assert loop.is_halving is True
    assert loop.complexity_class == "O(log n)"


def test_nested_while_inside_helper_is_analysed_on_its_own():
    """The helper's own loop is still logarithmic when the helper is analysed."""
    source = """
        def process(n):
            while n > 1:
                def inner(m):
                    while m > 1:
                        m //= 2
                    return m
    """
    tree = _tree(source)
    inner = next(n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == "inner")
    loop = LoopAnalyzer().analyze(inner, skip_nested_functions=True)[0]
    assert loop.complexity_class == "O(log n)"
    assert _loop(source).complexity_class == "O(n)"


# ------------------------------------------------------------------------------
# break detection ignores nested scopes too
# ------------------------------------------------------------------------------

@pytest.mark.parametrize("header", ["for x in items:", "while items:"])
def test_break_in_nested_function_is_not_the_loops_break(header):
    loop = _loop(f"""
        def process(items):
            {header}
                def find():
                    for y in items:
                        break
    """)
    assert loop.has_break is False


def test_direct_break_is_still_detected():
    loop = _loop("""
        def process(items):
            for x in items:
                if x:
                    break
    """)
    assert loop.has_break is True
