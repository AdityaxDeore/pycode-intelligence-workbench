import pytest
from app.analyzers.ast_parser import SafeASTParser
from app.analyzers.complexity_analyzer import ComplexityAnalyzer


@pytest.fixture
def analyzer():
    return ComplexityAnalyzer()


@pytest.fixture
def parser():
    return SafeASTParser()


def test_constant_time(analyzer, parser):
    code = """
def add(a, b):
    result = a + b
    return result
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(1)"
    assert res.space_complexity == "O(1)"
    assert res.confidence == "HIGH"


def test_single_loop_linear(analyzer, parser):
    code = """
def sum_array(arr):
    total = 0
    for x in arr:
        total += x
    return total
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n)"
    assert res.space_complexity == "O(1)"
    assert res.confidence == "HIGH"


def test_nested_loops_quadratic(analyzer, parser):
    code = """
def find_pairs(arr):
    n = len(arr)
    for i in range(n):
        for j in range(i + 1, n):
            print(arr[i], arr[j])
    return True
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    # len(arr) on an unannotated parameter has an unproven receiver type
    # (issue #125), so the quadratic loop nest is the proven lower bound while
    # the total stays unresolved.
    assert res.known_time_complexity == "O(n²)"
    assert res.time_complexity.startswith("Unknown")
    assert res.analysis_status == "PARTIAL"


def test_triple_nested_loops_cubic(analyzer, parser):
    code = """
def matrix_mult(n):
    for i in range(n):
        for j in range(n):
            for k in range(n):
                c = i + j + k
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n³)"


def test_sequential_independent_loops(analyzer, parser):
    code = """
def process_data(n):
    for i in range(n):
        print(i)
    for j in range(n):
        print(j)
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    # Sequential loops sum to max: O(n) + O(n) = O(n), NOT O(n²)
    assert res.time_complexity == "O(n)"


def test_halving_while_loop_logarithmic(analyzer, parser):
    code = """
def halve(n):
    count = 0
    while n > 1:
        n = n // 2
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(log n)"


def test_binary_search(analyzer, parser):
    code = """
def binary_search(arr, target):
    low = 0
    high = len(arr) - 1
    while low <= high:
        mid = (low + high) // 2
        if arr[mid] == target:
            return mid
        elif arr[mid] < target:
            low = mid + 1
        else:
            high = mid - 1
    return -1
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    # The halving loop is proven; len(arr) on an unannotated parameter is not
    # (issue #125), so the logarithmic bound is reported as the known cost.
    assert res.known_time_complexity == "O(log n)"
    assert res.time_complexity.startswith("Unknown")
    assert res.analysis_status == "PARTIAL"
    assert res.space_complexity == "O(1)"


def test_linear_recursion(analyzer, parser):
    code = """
def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n)"
    assert res.space_complexity == "O(n)"
    assert res.statistics.recursion_detected is True


def test_exponential_recursion(analyzer, parser):
    code = """
def fib(n):
    if n <= 1:
        return n
    return fib(n - 1) + fib(n - 2)
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(2^n)"
    assert res.space_complexity == "O(n)"


def test_linear_space_allocation(analyzer, parser):
    code = """
def create_buffer(n):
    arr = [0] * n
    return arr
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.space_complexity == "O(n)"


def test_matrix_space_allocation(analyzer, parser):
    code = """
def create_grid(n):
    matrix = [[0] * n for _ in range(n)]
    return matrix
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.space_complexity == "O(n²)"


def test_polynomial_square_range(analyzer, parser):
    """range(n * n) -> O(n²)"""
    code = """
def run(n):
    count = 0
    for _ in range(n * n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n²)"
    assert res.confidence == "HIGH"


def test_multivariate_product_range(analyzer, parser):
    """range(n * m) -> O(n*m)"""
    code = """
def run(n, m):
    count = 0
    for _ in range(n * m):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n*m)"
    assert res.confidence == "HIGH"


def test_polynomial_cube_range(analyzer, parser):
    """range(n ** 3) -> O(n³)"""
    code = """
def run(n):
    count = 0
    for _ in range(n ** 3):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n³)"
    assert res.confidence == "HIGH"


def test_zero_exponent_range_guard(analyzer, parser):
    """range(n ** 0) -> O(1) (n^0 = 1, constant bound)"""
    code = """
def run(n):
    count = 0
    for _ in range(n ** 0):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(1)"


def test_multi_variable_sum_range_guard(analyzer, parser):
    """range(n + m) -> O(n+m) (existing supported behavior)"""
    code = """
def run(n, m):
    count = 0
    for _ in range(n + m):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n+m)"


def test_constant_range_guard(analyzer, parser):
    """range(5) -> O(1) (existing supported behavior)"""
    code = """
def run():
    count = 0
    for _ in range(5):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(1)"


def test_unsupported_variable_exponent_same_var(analyzer, parser):
    """range(n ** n) -> Unknown (variable exponent, not classifiable)"""
    code = """
def run(n):
    count = 0
    for _ in range(n ** n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_variable_exponent_two_vars(analyzer, parser):
    """range(n ** m) -> Unknown (variable exponent, not classifiable)"""
    code = """
def run(n, m):
    count = 0
    for _ in range(n ** m):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_exponential_range(analyzer, parser):
    """range(2 ** n) -> Unknown (exponential range)"""
    code = """
def run(n):
    count = 0
    for _ in range(2 ** n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_division_range(analyzer, parser):
    """range(n / n) -> Unknown (division range)"""
    code = """
def run(n):
    count = 0
    for _ in range(n / n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_nested_polynomial_subtraction_range(analyzer, parser):
    """range(n * n - n) -> O(n²) (nested polynomial subtraction keeps quadratic growth)"""
    code = """
def run(n):
    count = 0
    for _ in range(n * n - n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n²)"
    assert res.confidence == "HIGH"


def test_nested_polynomial_sum_range(analyzer, parser):
    """range(n * n + n) -> O(n²) (multiplication's growth must be preserved)"""
    code = """
def run(n):
    count = 0
    for _ in range(n * n + n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n²)"
    assert res.confidence == "HIGH"


def test_unsupported_subtraction_two_symbols_range(analyzer, parser):
    """range(n - m) -> Unknown (subtraction of two symbols is not classifiable)"""
    code = """
def run(n, m):
    count = 0
    for _ in range(n - m):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_modulo_range(analyzer, parser):
    """range(n % m) -> Unknown (modulo is unsupported)"""
    code = """
def run(n, m):
    count = 0
    for _ in range(n % m):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_bitshift_range(analyzer, parser):
    """range(n << 1) -> Unknown (bit-shift is unsupported)"""
    code = """
def run(n):
    count = 0
    for _ in range(n << 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_linear_subtraction_constant_guard(analyzer, parser):
    """range(n - 1) -> O(n) (constant subtraction stays linear)"""
    code = """
def run(n):
    count = 0
    for _ in range(n - 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n)"


def test_linear_len_call_arithmetic_guard(analyzer, parser):
    """range(len(a) + 1) -> O(n) (len() call inside arithmetic stays linear)"""
    code = """
def run(a):
    count = 0
    for _ in range(len(a) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    # The arithmetic guard still derives a linear bound from range(len(a) + 1);
    # len(a) on an unannotated parameter has an unproven receiver (issue #125),
    # so that bound is reported as the known cost and the total stays open.
    assert res.known_time_complexity == "O(n)"
    assert res.time_complexity.startswith("Unknown")
    assert res.analysis_status == "PARTIAL"


def test_constant_multiplier_guard(analyzer, parser):
    """range(2 * n) -> O(n) (constant multiplier stays linear)"""
    code = """
def run(n):
    count = 0
    for _ in range(2 * n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n)"


def test_polynomial_cancellation_leaves_linear_range(analyzer, parser):
    """range(n * n + n - n * n) -> O(n) (quadratic terms cancel, remainder is linear)"""
    code = """
def run(n):
    count = 0
    for _ in range(n * n + n - n * n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(n)"


def test_polynomial_exact_cancellation_constant_range(analyzer, parser):
    """range(n * n - n * n) -> O(1) (exact cancellation leaves a constant bound)"""
    code = """
def run(n):
    count = 0
    for _ in range(n * n - n * n):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity == "O(1)"


def test_unsupported_defined_call_in_range_arithmetic(analyzer, parser):
    """range(foo(n) + 1) -> Unknown (call growth is not proven linear)"""
    code = """
def foo(n):
    return n

def run(n):
    count = 0
    for _ in range(foo(n) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_defined_call_multiplier_range(analyzer, parser):
    """range(foo(n) * 2) -> Unknown (call growth is not proven linear)"""
    code = """
def foo(n):
    return n

def run(n):
    count = 0
    for _ in range(foo(n) * 2):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_float_multiplier_range(analyzer, parser):
    """range(n * 2.0) -> Unknown (float bound is rejected by range())"""
    code = """
def run(n):
    count = 0
    for _ in range(n * 2.0):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_float_exponent_range(analyzer, parser):
    """range(n ** 2.0) -> Unknown (float exponent is rejected by range())"""
    code = """
def run(n):
    count = 0
    for _ in range(n ** 2.0):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_float_constant_term_range(analyzer, parser):
    """range(n + 1.5) -> Unknown (float constant term is rejected by range())"""
    code = """
def run(n):
    count = 0
    for _ in range(n + 1.5):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_module_shadowed_len_range(analyzer, parser):
    """range(len(a) + 1) with a module-level def len -> Unknown (not the builtin)"""
    code = """
def len(a):
    return 999

def run(a):
    count = 0
    for _ in range(len(a) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_parameter_shadowed_len_range(analyzer, parser):
    """range(len(a) + 1) with len as a parameter -> Unknown (not the builtin)"""
    code = """
def run(len, a):
    count = 0
    for _ in range(len(a) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_assigned_len_range(analyzer, parser):
    """range(len(a) + 1) with len rebound locally -> Unknown (not the builtin)"""
    code = """
def run(a):
    len = lambda x: 0
    count = 0
    for _ in range(len(a) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_nested_shadowed_len_range(analyzer, parser):
    """range(len(a) + 1) with a nested def len -> Unknown (not the builtin)"""
    code = """
def run(a):
    def len(x):
        return 0
    count = 0
    for _ in range(len(a) + 1):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_shadowed_len_bare_bound_range(analyzer, parser):
    """range(len(a)) with a module-level def len -> Unknown (not the builtin)"""
    code = """
def len(a):
    return 999

def run(a):
    count = 0
    for _ in range(len(a)):
        count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_unsupported_closure_shadowed_len_range(parser):
    """range(len(a) + 1) with len rebound in the enclosing scope -> Unknown bound"""
    from app.analyzers.loop_analyzer import LoopAnalyzer

    code = """
def outer():
    len = lambda a: 0
    def inner(a):
        count = 0
        for _ in range(len(a) + 1):
            count += 1
        return count
    return inner
"""
    tree, err = parser.parse_code(code)
    assert err is None
    loops = LoopAnalyzer().analyze(tree)
    assert loops
    assert loops[0].bound_symbol == "unknown"
    assert loops[0].complexity_class == "Unknown"


def test_nested_float_dependent_bound_unknown_range(analyzer, parser):
    """Outer linear loop with an inner float bound -> Unknown overall"""
    code = """
def run(n):
    count = 0
    for i in range(n):
        for _ in range(i * 2.0):
            count += 1
    return count
"""
    tree, err = parser.parse_code(code)
    assert err is None
    res = analyzer.analyze(tree)
    assert res.time_complexity.startswith("Unknown")


def test_syntax_error_handling(parser):
    invalid_code = "def broken_func(:\n    return 42"
    tree, err = parser.parse_code(invalid_code)
    assert tree is None
    assert err is not None
    assert err.line == 1
    assert "syntax" in err.message.lower() or "expected" in err.message.lower()
