import ast
from textwrap import dedent

import pytest

from app.analyzers.cfg_builder import CFGBuilder


def build(source):
    tree = ast.parse(dedent(source).strip())
    original = ast.dump(tree, include_attributes=True)
    cfg = next(cfg for cfg in CFGBuilder.build_all(tree).values() if cfg.name == "subject")
    assert ast.dump(tree, include_attributes=True) == original
    return cfg


def raises(cfg):
    return [
        block for block in cfg.nodes.values()
        if block.terminator_type == "raise" and not block.is_unreachable
    ]


def outgoing(cfg, block):
    return [
        (edge.edge_type, cfg.nodes[edge.target])
        for edge in cfg.edges if edge.source == block.block_id
    ]


def targets(cfg, block):
    return [(kind, target.label) for kind, target in outgoing(cfg, block)]


def reachable_handlers(cfg):
    return [
        block.label for block in cfg.nodes.values()
        if block.block_type == "except_handler" and not block.is_unreachable
    ]


def test_known_builtin_uses_first_compatible_tuple_and_recomputes_metrics():
    cfg = build("""
        def subject():
            try:
                raise ZeroDivisionError("zero")
            except ValueError:
                pass
            except (TypeError, ArithmeticError):
                pass
            except ZeroDivisionError:
                pass
            except:
                pass
    """)
    assert targets(cfg, raises(cfg)[0]) == [("except_dispatch", "except (TypeError, ArithmeticError)")]
    assert reachable_handlers(cfg) == ["except (TypeError, ArithmeticError)"]
    assert cfg.graph_cyclomatic == 1
    assert cfg.decision_points == {"except_handler": 1}


def test_local_and_enclosing_subclasses_resolve_without_execution():
    cfg = build("""
        class ParentError(ValueError):
            pass

        def enclosing():
            class ChildError(ParentError):
                pass

            def subject():
                try:
                    raise ChildError
                except ParentError:
                    pass
                except ChildError:
                    pass
    """)
    assert targets(cfg, raises(cfg)[0]) == [("except_dispatch", "except ParentError")]
    assert reachable_handlers(cfg) == ["except ParentError"]


@pytest.mark.parametrize("handler", ["BaseException", ""])
def test_catch_all_consumes_non_exception_builtin(handler):
    cfg = build(f"""
        def subject():
            try:
                raise KeyboardInterrupt()
            except Exception:
                pass
            except {handler}:
                pass
    """)
    assert len(reachable_handlers(cfg)) == 1
    assert targets(cfg, raises(cfg)[0]) == [("except_dispatch", reachable_handlers(cfg)[0])]


def test_unmatched_known_raise_exits_when_no_outer_handler_matches():
    cfg = build("""
        def subject():
            try:
                raise ValueError()
            except TypeError:
                pass
    """)
    assert targets(cfg, raises(cfg)[0]) == [("raise", "EXIT")]
    assert reachable_handlers(cfg) == []


@pytest.mark.parametrize("cleanup", ["", "\n                finally:\n                    pass"])
def test_unmatched_inner_raise_propagates_to_outer_compatible_handler(cleanup):
    cfg = build("""
        def subject():
            try:
                try:
                    raise ValueError()
                except TypeError:
                    pass""" + cleanup + """
            except ValueError:
                pass
            except Exception:
                pass
    """)
    block = raises(cfg)[0]
    [(kind, target)] = outgoing(cfg, block)
    if cleanup:
        assert kind == "finally_cleanup"
        assert targets(cfg, target) == [("except_dispatch", "except ValueError")]
    else:
        assert (kind, target.label) == ("except_dispatch", "except ValueError")
    assert reachable_handlers(cfg) == ["except ValueError"]


@pytest.mark.parametrize("clause", ["except TypeError:", "else:"])
def test_handler_and_else_exceptions_skip_sibling_handlers(clause):
    if clause.startswith("except"):
        source = """
            def subject():
                try:
                    try:
                        raise TypeError()
                    except TypeError:
                        raise ValueError()
                    except ValueError:
                        pass
                except ValueError:
                    pass
        """
    else:
        source = """
            def subject():
                try:
                    try:
                        pass
                    except ValueError:
                        pass
                    else:
                        raise ValueError()
                except ValueError:
                    pass
        """
    cfg = build(source)
    [(kind, handler)] = outgoing(cfg, raises(cfg)[-1])
    assert kind == "except_dispatch"
    assert handler.label == "except ValueError"
    assert handler.lineno > max(
        block.lineno for block in cfg.nodes.values()
        if block.label == "except ValueError" and block.is_unreachable
    )


def test_bare_reraise_keeps_outer_candidates_without_routing_to_siblings():
    cfg = build("""
        def subject():
            try:
                try:
                    raise TypeError()
                except TypeError:
                    raise
                except ValueError:
                    pass
            except TypeError:
                pass
    """)
    assert targets(cfg, raises(cfg)[-1]) == [
        ("except_dispatch", "except TypeError"),
        ("raise", "EXIT"),
    ]
    assert "except ValueError" not in reachable_handlers(cfg)
    assert cfg.cyclomatic_status == "PARTIAL"


@pytest.mark.parametrize(
    "source",
    [
        """
        def subject(ValueError):
            try:
                raise ValueError()
            except TypeError:
                pass
            except ValueError:
                pass
        """,
        """
        ValueError = factory
        def subject():
            try:
                raise ValueError()
            except TypeError:
                pass
            except ValueError:
                pass
        """,
        """
        def subject():
            try:
                raise factory()
            except TypeError:
                pass
            except ValueError:
                pass
        """,
    ],
)
def test_unknown_raises_preserve_all_candidates_and_the_unhandled_path(source):
    cfg = build(source)
    assert targets(cfg, raises(cfg)[0]) == [
        ("except_dispatch", "except TypeError"),
        ("except_dispatch", "except ValueError"),
        ("raise", "EXIT"),
    ]
    assert cfg.cyclomatic_status == "PARTIAL"
    assert any("could not be resolved statically" in reason for reason in cfg.limitations)


def test_unresolved_earlier_handler_prevents_claiming_a_definite_match():
    cfg = build("""
        def subject(dynamic):
            try:
                raise ValueError()
            except dynamic:
                pass
            except ValueError:
                pass
            except Exception:
                pass
    """)
    edges = [edge for edge in cfg.edges if edge.source == raises(cfg)[0].block_id]
    assert [cfg.nodes[edge.target].label for edge in edges] == ["except dynamic", "except ValueError"]
    assert all("candidate" in edge.label for edge in edges)
    assert cfg.cyclomatic_status == "PARTIAL"


def test_implicit_candidates_remain_reachable():
    cfg = build("""
        def subject():
            try:
                work()
                raise ValueError()
            except TypeError:
                pass
            except ValueError:
                pass
    """)
    assert targets(cfg, raises(cfg)[0]) == [("except_dispatch", "except ValueError")]
    assert reachable_handlers(cfg) == ["except TypeError", "except ValueError"]
    assert cfg.cyclomatic_status == "PARTIAL"


def test_finally_return_overrides_pending_exception():
    cfg = build("""
        def subject():
            try:
                try:
                    raise ValueError()
                finally:
                    return 1
            except ValueError:
                pass
    """)
    [(kind, cleanup)] = outgoing(cfg, raises(cfg)[0])
    assert kind == "finally_cleanup"
    assert targets(cfg, cleanup) == [("return", "EXIT")]
    assert reachable_handlers(cfg) == []


def test_exception_groups_keep_conservative_dispatch():
    cfg = build("""
        def subject():
            try:
                raise ValueError()
            except* ValueError:
                pass
            except* TypeError:
                pass
    """)
    assert targets(cfg, raises(cfg)[0]) == [
        ("except_dispatch", "except* ValueError"),
        ("except_dispatch", "except* TypeError"),
        ("raise", "EXIT"),
    ]
    assert cfg.cyclomatic_status == "PARTIAL"
