"""Conservative AST-only resolution of exception names for CFG dispatch."""

import ast
import builtins
from collections import defaultdict


# These are trusted interpreter classes. No object from the analyzed program is loaded.
_BUILTINS = {
    name: value
    for name, value in vars(builtins).items()
    if isinstance(value, type) and issubclass(value, BaseException)
}
# Some built-in constructors can reject otherwise literal arguments or return
# another exception type (for example OSError). Keep those calls unresolved.
_SIMPLE_CONSTRUCTORS = {
    "BaseException", "Exception", "ArithmeticError", "AssertionError", "AttributeError",
    "EOFError", "IndexError", "KeyError", "LookupError", "NameError", "NotImplementedError",
    "OverflowError", "RuntimeError", "StopIteration", "StopAsyncIteration", "SystemExit",
    "TypeError", "UnboundLocalError", "ValueError", "ZeroDivisionError", "KeyboardInterrupt",
}


class _Scope(ast.NodeVisitor):
    def __init__(self, node, parent, index):
        self.parent = parent
        self.index = index
        self.is_class = isinstance(node, ast.ClassDef)
        self.bindings = defaultdict(list)
        self.star_import = False
        self.direct = set(node.body)
        index.scopes[node] = self

        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for arg in ast.iter_child_nodes(node.args):
                if isinstance(arg, ast.arg):
                    self.bindings[arg.arg].append(None)
        for statement in node.body:
            self.visit(statement)

    def _nested(self, node):
        parent = self.parent if self.is_class else self
        _Scope(node, parent, self.index)

    def _visit_header(self, node):
        for field, value in ast.iter_fields(node):
            if field == "body":
                continue
            if isinstance(value, ast.AST):
                self.visit(value)
            elif isinstance(value, list):
                for item in value:
                    if isinstance(item, ast.AST):
                        self.visit(item)

    def visit_ClassDef(self, node):
        self._visit_header(node)
        self.bindings[node.name].append(node if node in self.direct else None)
        self._nested(node)

    def visit_FunctionDef(self, node):
        self._visit_header(node)
        self.bindings[node.name].append(None)
        self._nested(node)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_Name(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            self.bindings[node.id].append(None)

    def visit_Attribute(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)) and isinstance(node.value, ast.Name):
            self.bindings[node.value.id].append(None)
        self.generic_visit(node)

    def visit_Import(self, node):
        for alias in node.names:
            if alias.name == "*":
                self.star_import = True
            else:
                self.bindings[alias.asname or alias.name.split(".")[0]].append(None)

    visit_ImportFrom = visit_Import

    def visit_ExceptHandler(self, node):
        if node.name:
            self.bindings[node.name].append(None)
        self.generic_visit(node)

    def visit_MatchAs(self, node):
        if node.name:
            self.bindings[node.name].append(None)
        self.generic_visit(node)

    visit_MatchStar = visit_MatchAs

    def visit_MatchMapping(self, node):
        if node.rest:
            self.bindings[node.rest].append(None)
        self.generic_visit(node)


class ExceptionTypes:
    def __init__(self, tree):
        self.scopes = {}
        # An explicit global/nonlocal write can affect another lexical scope.
        self.externally_bound = {
            name
            for node in ast.walk(tree)
            if isinstance(node, (ast.Global, ast.Nonlocal))
            for name in node.names
        }
        _Scope(tree, None, self)

    def resolve(self, expression, scope, lineno):
        """Return (ancestor identities, simple constructor) or None."""
        if not isinstance(expression, ast.Name) or expression.id in self.externally_bound:
            return None
        name = expression.id
        while scope is not None:
            if scope.star_import:
                return None
            if name in scope.bindings:
                bindings = scope.bindings[name]
                if len(bindings) != 1 or bindings[0] is None:
                    return None
                node = bindings[0]
                if node.lineno >= lineno or node.decorator_list or node.keywords or len(node.bases) != 1:
                    return None
                base = self.resolve(node.bases[0], scope, node.lineno)
                if base is None or not all(
                    isinstance(stmt, ast.Pass)
                    or (isinstance(stmt, ast.Expr) and isinstance(stmt.value, ast.Constant)
                        and isinstance(stmt.value.value, str))
                    for stmt in node.body
                ):
                    return None
                return (node, *base[0]), base[1]
            scope = scope.parent

        cls = _BUILTINS.get(name)
        if cls is None:
            return None
        return tuple(base for base in cls.__mro__ if issubclass(base, BaseException)), cls.__name__ in _SIMPLE_CONSTRUCTORS
