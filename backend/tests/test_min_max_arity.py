import ast
import pytest
from app.analyzers.complexity_analyzer import ComplexityAnalyzer


@pytest.fixture
def analyzer():
    return ComplexityAnalyzer()


def test_fixed_arity_min_and_max_are_constant(analyzer):
    code_min = """
def choose(left, right):
    return min(left, right)
"""
    res_min = analyzer.analyze(ast.parse(code_min))
    assert res_min.time_complexity == "O(1)"
    assert res_min.analysis_status == "COMPLETE"

    code_max = """
def largest(a, b, c):
    return max(a, b, c)
"""
    res_max = analyzer.analyze(ast.parse(code_max))
    assert res_max.time_complexity == "O(1)"
    assert res_max.analysis_status == "COMPLETE"


def test_single_iterable_min_and_max_remain_linear(analyzer):
    code = """
def smallest(items):
    return min(items)
"""
    res = analyzer.analyze(ast.parse(code))
    assert res.time_complexity == "O(n)"

    code_gen = """
def smallest_gen(items):
    return min(x for x in items)
"""
    res_gen = analyzer.analyze(ast.parse(code_gen))
    assert res_gen.time_complexity == "O(n)"


def test_starred_min_is_conservative_partial(analyzer):
    code = """
def smallest_starred(items):
    return min(*items)
"""
    res = analyzer.analyze(ast.parse(code))
    assert res.analysis_status == "PARTIAL"
    assert res.time_complexity.startswith("Unknown")


def test_fixed_arity_min_with_dynamic_key_is_partial(analyzer):
    code = """
def choose(a, b, key):
    return min(a, b, key=key)
"""
    res = analyzer.analyze(ast.parse(code))
    assert res.analysis_status == "PARTIAL"
    assert res.time_complexity.startswith("Unknown")
