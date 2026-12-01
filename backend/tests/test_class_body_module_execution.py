"""Regression tests: class-definition work is part of enclosing execution (issue #38).

A ``class`` statement runs its decorators, bases, keywords and body when the
enclosing module (or function) executes it. FunctionIndex used to drop class
statements from the module statements and CallGraph skipped them, so calls and
loops in a class body were missing from module execution cost. Method bodies
stay deferred: they run only when the method is called.
"""

import ast
import sys
import textwrap

import pytest

from app.analyzers.call_graph import CallGraph
from app.analyzers.complexity_analyzer import ComplexityAnalyzer
from app.analyzers.function_index import FunctionIndex
from app.analyzers.loop_analyzer import LoopAnalyzer

EAGER = sys.version_info < (3, 14)
needs_eager_annotations = pytest.mark.skipif(not EAGER, reason="annotations are lazy on Python 3.14+ (PEP 649)")


def _tree(source: str) -> ast.Module:
    return ast.parse(textwrap.dedent(source))


def _graph(source: str) -> CallGraph:
    return CallGraph(FunctionIndex.from_ast(_tree(source)))


def _edges(source: str, caller: str = "<module>"):
    graph = _graph(source)
    return {(s.callee_name, s.is_in_loop) for s in graph.call_sites if s.caller_id.split("@")[0] == caller}


def _analyze(source: str):
    return ComplexityAnalyzer().analyze(_tree(source))


ISSUE_SOURCE = """
def build_values(n):
    return [i for i in range(n)]

class Registry:
    values = build_values(100)
"""


# ------------------------------------------------------------------------------
# The issue's reproduction
# ------------------------------------------------------------------------------

def test_class_attribute_initializer_is_a_module_call_site():
    index = FunctionIndex.from_ast(_tree(ISSUE_SOURCE))
    assert index.has_executable_module_code is True
    assert ("build_values", False) in _edges(ISSUE_SOURCE)
    graph = CallGraph(index)
    assert "build_values@2" in graph.adj_list["<module>"]
    assert graph.unresolved_calls == []


def test_issue_reproduction_selects_module_scope():
    result = _analyze(ISSUE_SOURCE)
    assert result.analysis_scope == "module"
    assert result.analysis_target == "<module>"
    assert result.analysis_status == "COMPLETE"


def test_issue_reproduction_via_analyze_endpoint():
    from fastapi.testclient import TestClient
    from app.main import app

    with TestClient(app) as client:
        data = client.post("/api/analyze", json={"title": "Issue 38", "code": ISSUE_SOURCE}).json()
    assert data["success"] is True
    assert data["analysis_scope"] == "module"
    module_sites = [s for s in data["call_graph"]["call_sites"] if s["caller_id"] == "<module>"]
    assert [s["callee_id"] for s in module_sites] == ["build_values@2"]


def test_class_body_cost_is_composed_into_module_cost():
    result = _analyze("""
        def build_values(n):
            return [i for i in range(n)]

        n = 50
        class Registry:
            values = build_values(n)
    """)
    assert result.analysis_scope == "module"
    assert result.time_complexity == "O(n)"


def test_class_body_comprehension_costs_the_module():
    result = _analyze("""
        n = 10
        class Grid:
            cells = [[0] * n for _ in range(n)]
            def method(self):
                return sorted(self.cells)
    """)
    assert result.analysis_scope == "module"
    assert result.time_complexity == "O(n²)"


# ------------------------------------------------------------------------------
# Class body, bases, keywords and decorators
# ------------------------------------------------------------------------------

def test_class_body_loop_calls_are_in_loop():
    source = """
        def build(n):
            return [i for i in range(n)]

        class Registry:
            for i in range(10):
                build(i)
    """
    assert ("build", True) in _edges(source)
    loops = LoopAnalyzer().analyze(_tree(source), skip_nested_functions=True)
    assert [loop.lineno for loop in loops] == [6]


def test_class_body_matches_equivalent_module_code():
    helper = "def build(n):\n    return [i for i in range(n)]\n"
    body = "for i in range(10):\n    build(i)\n"
    module_level = _analyze(helper + body)
    in_class = _analyze(helper + "class R:\n" + textwrap.indent(body, "    "))
    assert in_class.analysis_scope == module_level.analysis_scope == "module"
    assert in_class.time_complexity == module_level.time_complexity
    assert in_class.analysis_status == module_level.analysis_status


def test_base_expression_call_is_a_module_call_site():
    source = """
        def make_base(n):
            return object

        class Registry(make_base(10)):
            pass
    """
    assert ("make_base", False) in _edges(source)
    assert FunctionIndex.from_ast(_tree(source)).has_executable_module_code is True


def test_class_keyword_value_call_is_a_module_call_site():
    source = """
        def flag():
            return True

        class Registry(dict, enabled=flag()):
            pass
    """
    assert ("flag", False) in _edges(source)


def test_class_decorator_call_is_resolved_and_application_disclosed():
    source = """
        def register(n):
            return lambda cls: cls

        @register(5)
        class Registry:
            pass
    """
    assert ("register", False) in _edges(source)
    result = _analyze(source)
    assert result.analysis_scope == "module"
    assert result.analysis_status == "PARTIAL"
    contexts = [(u["context"], u["line"]) for u in result.unresolved_costs]
    assert ("dynamic_class_definition", 5) in contexts
    assert any("class decorator 'register' is applied to class 'Registry'" in l for l in result.limitations)


def test_nested_class_body_runs_with_outer_class():
    source = """
        def build(n):
            return [i for i in range(n)]

        class Outer:
            class Inner:
                values = build(3)
    """
    assert ("build", False) in _edges(source)


@needs_eager_annotations
def test_class_variable_annotation_call_runs_at_definition():
    source = """
        def kind():
            return int

        class Registry:
            size: kind() = 3
    """
    assert ("kind", False) in _edges(source)


def test_class_variable_annotation_postponed_by_future_import():
    source = """
        from __future__ import annotations

        def kind():
            return int

        class Registry:
            size: kind() = 3
    """
    assert ("kind", False) not in _edges(source)


# ------------------------------------------------------------------------------
# Method bodies stay deferred
# ------------------------------------------------------------------------------

METHOD_ONLY_SOURCE = """
def build_values(n):
    return [i for i in range(n)]

class Registry:
    def load(self):
        return build_values(100)
"""


def test_method_body_is_not_charged_as_class_body_execution():
    index = FunctionIndex.from_ast(_tree(METHOD_ONLY_SOURCE))
    assert index.has_executable_module_code is False
    assert _edges(METHOD_ONLY_SOURCE) == set()
    assert ("build_values", False) in _edges(METHOD_ONLY_SOURCE, caller="Registry.load")
    assert _analyze(METHOD_ONLY_SOURCE).analysis_scope == "function"


def test_method_loops_are_not_class_body_loops():
    source = """
        class Registry:
            def scan(self, items):
                for x in items:
                    pass
    """
    assert LoopAnalyzer().analyze(_tree(source), skip_nested_functions=True) == []


def test_nested_class_method_is_still_deferred():
    source = """
        def build(n):
            return [i for i in range(n)]

        class Outer:
            class Inner:
                def run(self):
                    return build(3)
    """
    assert _edges(source) == set()


@pytest.mark.parametrize("decorator", ["staticmethod", "classmethod", "property", "lru_cache(maxsize=None)"])
def test_known_method_decorators_are_not_module_work(decorator):
    source = f"""
        from functools import lru_cache

        class Registry:
            @{decorator}
            def value(cls):
                return 1
    """
    index = FunctionIndex.from_ast(_tree(source))
    assert index.has_executable_module_code is False


def test_plain_class_definition_is_not_module_work():
    source = '''
        class Point:
            """A point."""
            x = 0
            y: int = 0

            def norm(self):
                return abs(self.x) + abs(self.y)
    '''
    index = FunctionIndex.from_ast(_tree(source))
    assert index.has_executable_module_code is False
    assert _analyze(source).analysis_scope == "function"


def test_class_attribute_does_not_shadow_module_function():
    source = """
        def build(n):
            return [i for i in range(n)]

        class Registry:
            build = 3

        result = build(5)
    """
    graph = _graph(source)
    module_calls = [s for s in graph.call_sites if s.caller_id == "<module>"]
    assert [s.callee_id for s in module_calls] == ["build@2"]


# ------------------------------------------------------------------------------
# Classes defined inside functions
# ------------------------------------------------------------------------------

def test_class_body_inside_function_is_charged_to_the_function():
    source = """
        def build(n):
            return [i for i in range(n)]

        def outer(n):
            class Local:
                values = build(n)
            return Local
    """
    assert ("build", False) in _edges(source, caller="outer")
    analyses = {fa["name"]: fa for fa in _analyze(source).function_analyses}
    assert analyses["outer"]["time_complexity"] == "O(n)"


def test_class_body_loop_inside_function_is_a_function_loop():
    source = """
        def outer(items):
            class Local:
                for x in items:
                    pass
                def later(self):
                    for y in items:
                        pass
            return Local
    """
    outer = _tree(source).body[0]
    loops = LoopAnalyzer().analyze(outer, skip_nested_functions=True)
    assert [loop.lineno for loop in loops] == [4]


@needs_eager_annotations
def test_class_annotation_inside_function_runs():
    source = """
        def kind():
            return int

        def outer():
            class Local:
                size: kind() = 3
            x: kind() = 1
            return Local
    """
    # The class-level annotation runs; the function-local one never does.
    lines = [s.lineno for s in _graph(source).call_sites if s.caller_id.startswith("outer")]
    assert lines == [7]


# ------------------------------------------------------------------------------
# Unsupported class-creation behaviour is disclosed
# ------------------------------------------------------------------------------

def _dynamic(source: str):
    result = _analyze(source)
    return result, [u for u in result.unresolved_costs if u["context"] == "dynamic_class_definition"]


def test_custom_metaclass_is_disclosed():
    result, dynamic = _dynamic("""
        class Meta(type):
            pass

        class Registry(metaclass=Meta):
            pass
    """)
    assert result.analysis_status == "PARTIAL"
    assert len(dynamic) == 1
    assert "metaclass 'Meta' of class 'Registry'" in dynamic[0]["reason"]


@pytest.mark.parametrize("metaclass", ["type", "ABCMeta", "abc.ABCMeta"])
def test_known_metaclasses_are_not_disclosed(metaclass):
    _, dynamic = _dynamic(f"""
        import abc
        from abc import ABCMeta

        class Registry(metaclass={metaclass}):
            pass
    """)
    assert dynamic == []


def test_init_subclass_of_source_base_is_disclosed():
    result, dynamic = _dynamic("""
        class Plugin:
            def __init_subclass__(cls, **kwargs):
                super().__init_subclass__(**kwargs)

        class CsvPlugin(Plugin):
            pass
    """)
    assert result.analysis_scope == "module"
    assert [d["reason"] for d in dynamic] == [
        "dynamic_class_definition: 'Plugin.__init_subclass__' runs when subclass 'CsvPlugin' is defined; "
        "its cost is not included"
    ]


def test_unknown_class_decorator_is_disclosed():
    result, dynamic = _dynamic("""
        def register(cls):
            return cls

        @register
        class Registry:
            pass
    """)
    assert result.analysis_scope == "module"
    assert [d["line"] for d in dynamic] == [5]


@pytest.mark.parametrize("decorator", ["dataclass", "dataclass(frozen=True)", "dataclasses.dataclass", "total_ordering"])
def test_known_class_decorators_are_not_disclosed(decorator):
    source = f"""
        import dataclasses
        from dataclasses import dataclass
        from functools import total_ordering

        @{decorator}
        class Point:
            x: int = 0
    """
    _, dynamic = _dynamic(source)
    assert dynamic == []
    assert FunctionIndex.from_ast(_tree(source)).has_executable_module_code is False


def test_dynamic_class_inside_function_is_disclosed_for_the_function():
    source = """
        class Meta(type):
            pass

        def outer():
            class Local(metaclass=Meta):
                pass
            return Local
    """
    analyses = {fa["name"]: fa for fa in _analyze(source).function_analyses}
    assert analyses["outer"]["analysis_status"] == "PARTIAL"
    assert any(u["context"] == "dynamic_class_definition" for u in analyses["outer"]["unresolved_costs"])


# ------------------------------------------------------------------------------
# Trusted decorators: arguments still run, trust needs a proven origin
# ------------------------------------------------------------------------------

def test_trusted_class_decorator_arguments_are_analysed():
    source = """
        from dataclasses import dataclass

        def build_schema():
            return 1

        @dataclass(schema=build_schema())
        class Registry:
            pass
    """
    index = FunctionIndex.from_ast(_tree(source))
    assert index.has_executable_module_code is True
    assert ("build_schema", False) in _edges(source)
    result, dynamic = _dynamic(source)
    assert result.analysis_scope == "module"
    assert dynamic == []  # applying the real dataclass decorator stays O(1)


def test_trusted_method_decorator_arguments_are_analysed():
    source = """
        from functools import lru_cache

        def size():
            return 128

        class Registry:
            @lru_cache(maxsize=size())
            def value(self):
                return 1
    """
    assert FunctionIndex.from_ast(_tree(source)).has_executable_module_code is True
    assert ("size", False) in _edges(source)


def test_trusted_function_decorator_arguments_are_analysed_at_module_level():
    source = """
        from functools import lru_cache

        def size():
            return 128

        @lru_cache(maxsize=size())
        def value():
            return 1
    """
    assert FunctionIndex.from_ast(_tree(source)).has_executable_module_code is True
    assert ("size", False) in _edges(source)
    assert "lru_cache" not in {name for name, _ in _edges(source)}


@pytest.mark.parametrize("binding", [
    # a user-defined function named like the standard-library decorator
    "def dataclass(cls):\n    for i in range(10):\n        pass\n    return cls\n",
    # imported from somewhere else
    "from mylib import dataclass\n",
    # imported, then rebound
    "from dataclasses import dataclass\ndataclass = print\n",
    # never imported: the origin cannot be verified
    "",
])
def test_class_decorator_named_like_a_trusted_one_is_not_trusted(binding):
    source = binding + "\n@dataclass\nclass Registry:\n    pass\n"
    index = FunctionIndex.from_ast(_tree(source))
    assert index.has_executable_module_code is True
    result, dynamic = _dynamic(source)
    assert result.analysis_status == "PARTIAL"
    assert len(dynamic) == 1
    assert "class decorator 'dataclass' on class 'Registry' could not be verified" in dynamic[0]["reason"]


def test_user_defined_decorator_call_named_like_a_trusted_one_is_resolved():
    source = """
        def lru_cache(maxsize):
            return lambda f: f

        class Registry:
            @lru_cache(maxsize=10)
            def value(self):
                return 1
    """
    graph = _graph(source)
    module_calls = [s.callee_id for s in graph.call_sites if s.caller_id == "<module>"]
    assert module_calls == ["lru_cache@2"]
    value = next(f for f in graph.index.functions.values() if f.name == "value")
    assert value.has_unknown_decorator is True


def test_user_defined_property_is_an_unknown_method_decorator():
    source = """
        def property(f):
            return f

        class Registry:
            @property
            def value(self):
                return 1
    """
    index = FunctionIndex.from_ast(_tree(source))
    value = next(f for f in index.functions.values() if f.name == "value")
    assert value.has_unknown_decorator is True


@pytest.mark.parametrize("header,decorator", [
    ("from dataclasses import dataclass as dc", "dc"),
    ("import dataclasses as dc", "dc.dataclass(frozen=True)"),
    ("import typing", "typing.final"),
    ("from enum import Enum, unique", "unique"),
])
def test_aliased_standard_library_class_decorators_are_trusted(header, decorator):
    _, dynamic = _dynamic(f"{header}\n\n@{decorator}\nclass Registry:\n    pass\n")
    assert dynamic == []


def test_user_defined_metaclass_named_like_a_known_one_is_disclosed():
    _, dynamic = _dynamic("""
        class ABCMeta(type):
            def __new__(mcs, name, bases, ns):
                return super().__new__(mcs, name, bases, ns)

        class Registry(metaclass=ABCMeta):
            pass
    """)
    assert len(dynamic) == 1
    assert "metaclass 'ABCMeta'" in dynamic[0]["reason"]


def test_init_subclass_hooks_are_indexed_once():
    index = FunctionIndex.from_ast(_tree("""
        class Plugin:
            def __init_subclass__(cls, **kwargs):
                pass

        class Other:
            def __init__(self):
                pass

        class A(Plugin):
            pass
    """))
    assert {owner: [f.qualified_name for f in hooks] for owner, hooks in index.init_subclass_hooks.items()} == {
        "Plugin": ["Plugin.__init_subclass__"],
    }


# ------------------------------------------------------------------------------
# Reassigned module attributes are no longer trusted origins
# ------------------------------------------------------------------------------

CUSTOM = "def custom_decorator(cls):\n    for i in range(10):\n        pass\n    return cls\n\n"


@pytest.mark.parametrize("header,patch,decorator", [
    # the reviewer's example
    ("import dataclasses", "dataclasses.dataclass = custom_decorator", "dataclasses.dataclass"),
    # patched through an alias of the same module
    ("import dataclasses\nimport dataclasses as dc", "dc.dataclass = custom_decorator", "dataclasses.dataclass"),
    # imported by name, then the module attribute is patched
    ("from dataclasses import dataclass\nimport dataclasses", "dataclasses.dataclass = custom_decorator", "dataclass"),
    # setattr with a constant name
    ("import dataclasses", "setattr(dataclasses, 'dataclass', custom_decorator)", "dataclasses.dataclass"),
    # setattr with a dynamic name rebinds any attribute of the module
    ("import dataclasses\nname = 'dataclass'", "setattr(dataclasses, name, custom_decorator)", "dataclasses.dataclass"),
    # deletion
    ("import dataclasses", "del dataclasses.dataclass", "dataclasses.dataclass"),
    # patched inside a function body
    ("import dataclasses", "def patch():\n    dataclasses.dataclass = custom_decorator", "dataclasses.dataclass"),
    # tuple target
    ("import dataclasses", "dataclasses.dataclass, x = custom_decorator, 1", "dataclasses.dataclass"),
    # other trusted class decorators
    ("import functools\nfrom functools import total_ordering", "functools.total_ordering = custom_decorator", "total_ordering"),
    ("import typing", "typing.final = custom_decorator", "typing.final"),
])
def test_reassigned_class_decorator_origin_is_not_trusted(header, patch, decorator):
    source = f"{header}\n{CUSTOM}{patch}\n\n@{decorator}\nclass Registry:\n    pass\n"
    index = FunctionIndex.from_ast(_tree(source))
    target = _tree(source).body[-1].decorator_list[0]
    assert index.resolve_origin(target) is None
    result, dynamic = _dynamic(source)
    assert result.analysis_status == "PARTIAL"
    assert len(dynamic) == 1
    assert "could not be verified as the standard-library decorator" in dynamic[0]["reason"]


def test_reassigned_function_decorator_origin_is_not_trusted():
    source = """
        import functools
        from functools import lru_cache

        functools.lru_cache = lambda maxsize: (lambda f: f)

        class Registry:
            @lru_cache(maxsize=None)
            def value(self):
                return 1
    """
    index = FunctionIndex.from_ast(_tree(source))
    value = next(f for f in index.functions.values() if f.name == "value")
    assert value.has_unknown_decorator is True
    assert index.has_executable_module_code is True
    assert "lru_cache" in {name for name, _ in _edges(source)}


def test_reassigned_builtin_decorator_origin_is_not_trusted():
    source = """
        import builtins

        builtins.property = lambda f: f

        class Registry:
            @property
            def value(self):
                return 1
    """
    index = FunctionIndex.from_ast(_tree(source))
    value = next(f for f in index.functions.values() if f.name == "value")
    assert value.has_unknown_decorator is True


@pytest.mark.parametrize("header,patch,metaclass", [
    ("import abc", "abc.ABCMeta = Meta", "abc.ABCMeta"),
    ("import abc\nfrom abc import ABCMeta", "setattr(abc, 'ABCMeta', Meta)", "ABCMeta"),
    ("import builtins", "builtins.type = Meta", "type"),
])
def test_reassigned_metaclass_origin_is_disclosed(header, patch, metaclass):
    source = f"{header}\n\nclass Meta(type):\n    pass\n\n{patch}\n\nclass Registry(metaclass={metaclass}):\n    pass\n"
    _, dynamic = _dynamic(source)
    assert len(dynamic) == 1
    assert f"metaclass '{metaclass}'" in dynamic[0]["reason"]


@pytest.mark.parametrize("patch", [
    "dataclasses.other_name = 1",          # a different attribute of the module
    "obj = object()\nobj.dataclass = 1",    # an attribute of an unrelated object
    "self_like = []\nself_like.append(1)",  # no attribute store at all
])
def test_unrelated_attribute_assignment_keeps_trust(patch):
    source = f"import dataclasses\n{patch}\n\n@dataclasses.dataclass\nclass Registry:\n    x: int = 0\n"
    _, dynamic = _dynamic(source)
    assert dynamic == []
