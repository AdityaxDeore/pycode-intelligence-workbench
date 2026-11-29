import ast
import pytest
from app.analyzers.ast_parser import SafeASTParser
from app.analyzers.complexity_analyzer import ComplexityAnalyzer
from app.analyzers.complexity_classes import ComplexityClass
from app.analyzers.loop_analyzer import LoopAnalyzer
from app.analyzers.call_graph import CallGraph
from app.analyzers.function_index import FunctionIndex
from app.analyzers.operation_analyzer import OperationAnalyzer, OperationReport
from app.analyzers.structure_analyzer import StructureAnalyzer


@pytest.fixture
def parser() -> SafeASTParser:
    return SafeASTParser()


@pytest.fixture
def analyzer() -> ComplexityAnalyzer:
    return ComplexityAnalyzer()


# ==============================================================================
# 1. LOOP ANALYZER: ASYNC-FOR DISCOVERY & BOUND HONESTY
# ==============================================================================


def test_async_for_loop_discovery():
    """LoopAnalyzer discovers ast.AsyncFor, assigns 'async_for' loop type,

    and honestly records statically unbounded 'Unknown' cardinality without fabricating O(n).
    """
    code = """
async def fetch_items(stream):
    async for item in stream:
        pass
"""
    tree = ast.parse(code)
    loop_analyzer = LoopAnalyzer()
    loops = loop_analyzer.analyze(tree)

    assert len(loops) == 1
    loop = loops[0]
    assert loop.loop_type == "async_for"
    assert loop.variable == "item"
    assert loop.iterable_str == "stream"
    assert loop.bound_symbol == "unknown"
    assert loop.complexity_class == "Unknown"
    assert loop.depth == 1
    assert "Asynchronous iteration" in loop.reasoning

    loop_dict = loop.to_dict()
    assert loop_dict["type"] == "async_for"
    assert loop_dict["bound_symbol"] == "unknown"
    assert loop_dict["complexity_class"] == "Unknown"

    tree_comp = loop.compute_tree_complexity()
    assert tree_comp.category == "unknown"
    assert "Unknown" in tree_comp.big_o


def test_async_for_nested_in_sync_loop():
    """Tests async for loop nested inside a synchronous for loop."""
    code = """
async def nested_loops(matrix_stream, n):
    for i in range(n):
        async for row in matrix_stream:
            pass
"""
    tree = ast.parse(code)
    loop_analyzer = LoopAnalyzer()
    loops = loop_analyzer.analyze(tree)

    assert len(loops) == 1
    outer = loops[0]
    assert outer.loop_type == "for"
    assert outer.depth == 1
    assert len(outer.children) == 1

    inner = outer.children[0]
    assert inner.loop_type == "async_for"
    assert inner.depth == 2
    assert inner.parent_id == outer.loop_id

    outer_comp = outer.compute_tree_complexity()
    assert outer_comp.category == "unknown"


def test_sync_loop_nested_in_async_for():
    """Tests synchronous for loop nested inside an async for loop."""
    code = """
async def nested_async_sync(stream, n):
    async for batch in stream:
        for item in range(n):
            pass
"""
    tree = ast.parse(code)
    loop_analyzer = LoopAnalyzer()
    loops = loop_analyzer.analyze(tree)

    assert len(loops) == 1
    outer = loops[0]
    assert outer.loop_type == "async_for"
    assert outer.depth == 1
    assert len(outer.children) == 1

    inner = outer.children[0]
    assert inner.loop_type == "for"
    assert inner.depth == 2
    assert inner.parent_id == outer.loop_id

    outer_comp = outer.compute_tree_complexity()
    assert outer_comp.category == "unknown"


# ==============================================================================
# 2. CALL GRAPH: CALL SITE CONTEXT IN ASYNC-FOR & LOOP ELSE
# ==============================================================================


def test_call_site_in_async_for():
    """Calls inside async-for body are marked as in-loop with async loop context."""
    code = """
async def helper(x):
    return x + 1

async def caller(stream):
    async for item in stream:
        await helper(item)
"""
    tree = ast.parse(code)
    index = FunctionIndex.from_ast(tree)
    cg = CallGraph(index)

    calls = [s for s in cg.call_sites if "caller" in s.caller_id]
    assert len(calls) == 1
    site = calls[0]
    assert site.callee_name == "helper"
    assert site.is_in_loop is True
    assert site.is_in_async_loop is True
    assert site.is_awaited is True
    assert site.loop_depth == 1
    assert any(c["category"] == "LOOP_VARIABLE_SIZE" and c["detail"] == "item" for c in site.arg_classifications)


def test_loop_orelse_calls_not_in_loop():
    """Calls inside the else: block of for, async for, and while loops are not inside the loop."""
    code = """
def in_loop_call(): pass
def in_else_call(): pass

async def test_async_for_else(stream):
    async for item in stream:
        in_loop_call()
    else:
        in_else_call()

def test_for_else(items):
    for item in items:
        in_loop_call()
    else:
        in_else_call()

def test_while_else(flag):
    while flag:
        in_loop_call()
    else:
        in_else_call()
"""
    tree = ast.parse(code)
    index = FunctionIndex.from_ast(tree)
    cg = CallGraph(index)

    for caller_name in ("test_async_for_else", "test_for_else", "test_while_else"):
        loop_calls = [s for s in cg.call_sites if caller_name in s.caller_id and s.callee_name == "in_loop_call"]
        else_calls = [s for s in cg.call_sites if caller_name in s.caller_id and s.callee_name == "in_else_call"]

        assert len(loop_calls) == 1, f"Failed for {caller_name}"
        assert loop_calls[0].is_in_loop is True, f"in_loop_call should have is_in_loop=True for {caller_name}"
        assert loop_calls[0].loop_depth >= 1

        assert len(else_calls) == 1, f"Failed for {caller_name}"
        assert else_calls[0].is_in_loop is False, f"in_else_call should have is_in_loop=False for {caller_name}"
        assert else_calls[0].loop_depth == 0


def test_loop_iter_header_call_not_in_loop():
    """Calls in iterator expression header (e.g. for x in get_items():) are not in the loop."""
    code = """
def get_stream(): pass
def get_items(): pass
def do_work(x): pass

async def run_async():
    async for item in get_stream():
        do_work(item)

def run_sync():
    for item in get_items():
        do_work(item)
"""
    tree = ast.parse(code)
    index = FunctionIndex.from_ast(tree)
    cg = CallGraph(index)

    for header_func in ("get_stream", "get_items"):
        header_calls = [s for s in cg.call_sites if s.callee_name == header_func]
        assert len(header_calls) == 1
        assert header_calls[0].is_in_loop is False
        assert header_calls[0].loop_depth == 0


# ==============================================================================
# 3. OPERATION ANALYZER: LOOP-CONTAINED DIAGNOSTICS IN ASYNC-FOR
# ==============================================================================


def test_operation_analyzer_async_for_vs_else():
    """OperationAnalyzer detects loop-contained operations inside async-for body

    but ignores operations in the loop else: block.
    """
    code = """
async def process(stream):
    res = []
    async for item in stream:
        sub = item[1:]
        res.insert(0, sub)
    else:
        tail = stream[1:]
"""
    tree = ast.parse(code)
    op_analyzer = OperationAnalyzer()
    report = op_analyzer.analyze(tree)

    assert report.has_slice_in_loop is True
    assert report.has_quadratic_insert is True

    # Slices: one in loop, one in else
    slices = [op for op in report.operations if op["name"] == "slice"]
    assert len(slices) == 2
    in_loop_slices = [s for s in slices if s["in_loop"] is True]
    out_of_loop_slices = [s for s in slices if s["in_loop"] is False]
    assert len(in_loop_slices) == 1
    assert len(out_of_loop_slices) == 1


# ==============================================================================
# 4. COMPLEXITY ANALYZER & COST COMPOSER: FULL PIPELINE INTEGRATION
# ==============================================================================


def test_full_pipeline_async_for_with_helper(analyzer: ComplexityAnalyzer):
    """Full analysis pipeline on async-for invoking helper maintains bound honesty:

    time complexity is Unknown (does not collapse to O(1) and does not fabricate O(n²)).
    """
    code = """
async def transform(x):
    return x * 2

async def process_stream(stream):
    async for item in stream:
        val = await transform(item)
    return True
"""
    tree = ast.parse(code)
    res = analyzer.analyze(tree)

    # Complexity must reflect unknown async cardinality
    assert "Unknown" in res.time_complexity
    assert res.tight_bound == "Unknown"
    assert res.analysis_complete is False or res.confidence in ("MEDIUM", "LOW")
    assert any("async" in p.lower() or "stream" in p.lower() for p in res.detected_patterns)


def test_full_pipeline_plain_async_for(analyzer: ComplexityAnalyzer):
    """Plain async-for loop without helper does not collapse to O(1) or fabricate O(n)."""
    code = """
async def drain(stream):
    async for item in stream:
        pass
"""
    tree = ast.parse(code)
    res = analyzer.analyze(tree)

    assert "Unknown" in res.time_complexity
    assert res.tight_bound == "Unknown"
    assert any("async" in p.lower() for p in res.detected_patterns)


def test_structure_analyzer_async_for():
    """StructureAnalyzer registers async-for in statistics and flow hierarchy."""
    code = """
async def test_flow(stream):
    async for item in stream:
        pass
"""
    tree = ast.parse(code)
    struct_analyzer = StructureAnalyzer()
    stats, hierarchy = struct_analyzer.analyze(tree)

    assert stats.loop_count == 1
    assert stats.for_loop_count == 1
    assert any(n.node_type == "loop" and "async for" in n.label for n in hierarchy.nodes)
