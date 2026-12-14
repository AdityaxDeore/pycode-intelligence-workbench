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


_BUILTINS_MODULE = object()
_BUILTINS_ATTR = object()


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
            elif alias.name == "builtins":
                marker = (_BUILTINS_MODULE, node) if node in self.direct else None
                self.bindings[alias.asname or "builtins"].append(marker)
            else:
                self.bindings[alias.asname or alias.name.split(".")[0]].append(None)

    def visit_ImportFrom(self, node):
        for alias in node.names:
            if alias.name == "*":
                self.star_import = True
            elif node.level == 0 and node.module == "builtins":
                marker = (_BUILTINS_ATTR, node, alias.name) if node in self.direct else None
                self.bindings[alias.asname or alias.name].append(marker)
            else:
                self.bindings[alias.asname or alias.name].append(None)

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
        self.mutated_builtins = self._collect_mutated_builtins(tree)
        _Scope(tree, None, self)

    @staticmethod
    def _collect_mutated_builtins(tree):
        builtins_aliases = {"builtins"}
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "builtins":
                        builtins_aliases.add(alias.asname or "builtins")

        mutated = set()
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Attribute)
                and isinstance(node.ctx, (ast.Store, ast.Del))
                and isinstance(node.value, ast.Name)
                and node.value.id in builtins_aliases
            ):
                mutated.add(node.attr)
            elif (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id in ("setattr", "delattr")
                and node.args
                and isinstance(node.args[0], ast.Name)
                and node.args[0].id in builtins_aliases
            ):
                attr_arg = node.args[1] if len(node.args) > 1 else None
                if isinstance(attr_arg, ast.Constant) and isinstance(attr_arg.value, str):
                    mutated.add(attr_arg.value)
                else:
                    mutated.add("*")
        return mutated

    def _resolve_builtin_class(self, name):
        if "*" in self.mutated_builtins or name in self.mutated_builtins:
            return None
        cls = _BUILTINS.get(name)
        if cls is None:
            return None
        return tuple(base for base in cls.__mro__ if issubclass(base, BaseException)), cls.__name__ in _SIMPLE_CONSTRUCTORS

    def resolve(self, expression, scope, lineno):
        """Return (ancestor identities, simple constructor) or None."""
        if isinstance(expression, ast.Attribute) and isinstance(expression.value, ast.Name):
            mod_name = expression.value.id
            if mod_name in self.externally_bound:
                return None
            verified = False
            curr = scope
            while curr is not None:
                if curr.star_import:
                    return None
                if mod_name in curr.bindings:
                    bindings = curr.bindings[mod_name]
                    if len(bindings) == 1 and isinstance(bindings[0], tuple) and bindings[0][0] is _BUILTINS_MODULE:
                        imp_node = bindings[0][1]
                        if imp_node.lineno < lineno:
                            verified = True
                    break
                curr = curr.parent
            if not verified:
                return None
            return self._resolve_builtin_class(expression.attr)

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
                binding = bindings[0]
                if isinstance(binding, tuple):
                    if binding[0] is _BUILTINS_ATTR:
                        _, imp_node, attr_name = binding
                        if imp_node.lineno >= lineno:
                            return None
                        return self._resolve_builtin_class(attr_name)
                    return None
                node = binding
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

        return self._resolve_builtin_class(name)
