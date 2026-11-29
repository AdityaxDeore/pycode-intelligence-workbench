# Static Analysis API Specification (`POST /api/analyze`)

**Canonical repository baseline:** `main`, commit `b60f2328a74702fdfa0ed73e0682b3e81cb8c95a`.

---

## 1. Endpoint Overview

The Static Analysis API provides deterministic, zero-execution structural and algorithmic complexity analysis of submitted Python source code. It parses Python syntax trees, extracts call graphs, solves recurrence relations, inspects loop bounds, models built-in operation costs, and computes unified software metrics without executing the program.

| Property | Value | Source Verification |
|---|---|---|
| **HTTP Method** | `POST` | `backend/app/api/routes/analyze.py` (`@router.post("")`) |
| **Endpoint Path** | `/api/analyze` | Router `prefix="/analyze"` registered under `API_V1_PREFIX = "/api"` (`backend/app/core/config.py`, `backend/app/main.py`) |
| **Framework** | FastAPI (`backend/app/main.py`) | Async ASGI application |
| **Request Model** | `AnalyzeRequest` | `backend/app/schemas/analysis.py` |
| **Response Model** | `AnalyzeResponse` | `backend/app/schemas/analysis.py` |
| **Authentication** | None (Public analytical endpoint) | Open access |
| **Zero-Execution Boundary** | Guaranteed | Source code is parsed via standard library `ast.parse` and statically evaluated; no `eval`, `exec`, or dynamic subprocess execution is performed |

> [!NOTE]
> The published endpoint is `POST /api/analyze`. Do not call `/api/v1/analyze`, as the router is registered directly under the configured `API_V1_PREFIX` (`/api`).

### 1.1 Asymptotic Estimates vs. Runtime Benchmarks

Complexity classifications produced by this endpoint represent theoretical mathematical growth rates ($O$, $\Theta$) with respect to symbolic input sizes. They do not represent wall-clock runtimes or hardware benchmarks. Wall-clock execution time depends on CPU architectures, operating system scheduling, interpreter optimizations, caching, and runtime memory overhead.

---

## 2. Request Schema

The request payload is governed by `AnalyzeRequest` in `backend/app/schemas/analysis.py`.

### 2.1 Request Fields

| Field | Type | Required | Default | Validation & Constraints | Verified Description |
|---|---|---|---|---|---|
| `code` | `str` | **Yes** | *None* | `min_length=1` | Raw Python source code string to be analyzed statically. |
| `title` | `Optional[str]` | No | `"Untitled Snippet"` | `max_length=255`, nullable | User-defined snippet title or label. Used when saving to history. |
| `project_id` | `Optional[str]` | No | `None` | Nullable string | Optional foreign key / identifier associating the submission with a project record. |

### 2.2 Example Request Body

```json
{
  "code": "def total(items):\n    return sum(items)\n",
  "title": "Example Analysis",
  "project_id": null
}
```

---

## 3. Input Validation and Resource Guardrails

Input validation occurs in three sequential stages: FastAPI/Pydantic schema validation, route-level sanitization, and `SafeASTParser` boundary enforcement.

```
Incoming HTTP POST Request
            |
            v
1. FastAPI / Pydantic Validation (AnalyzeRequest)
   ├── Missing 'code' or empty string ""  --> HTTP 422 Unprocessable Entity
   └── Field type violations              --> HTTP 422 Unprocessable Entity
            |
            v
2. Route-Level Sanitization (analyze.py)
   └── Whitespace-only code ("   ")        --> HTTP 400 Bad Request
            |
            v
3. SafeASTParser Pre-Parse Checks (ast_parser.py)
   ├── Source bytes > 100,000 bytes       --> HTTP 200 (success: false, error info)
   └── Source lines > 3,000 lines         --> HTTP 200 (success: false, error info)
            |
            v
4. Python AST Parsing (ast.parse)
   └── SyntaxError                        --> HTTP 200 (success: false, error info)
            |
            v
5. SafeASTParser Post-Parse Checks (Iterative AST Traversal)
   ├── AST nodes > 10,000 nodes           --> HTTP 200 (success: false, error info)
   └── AST depth > 200 levels             --> HTTP 200 (success: false, error info)
            |
            v
6. ComplexityAnalyzer & Metrics Pipeline  --> HTTP 200 (success: true, full payload)
```

### 3.1 Validation Stage Summary

| Input Condition | Validation Layer | HTTP Status | Response Format |
|---|---|---|---|
| Missing `code` field | FastAPI / Pydantic | **422** | Standard FastAPI validation error object (`{"detail": [...]}`) |
| Empty string `""` | Pydantic (`min_length=1`) | **422** | FastAPI validation error object (`String should have at least 1 character`) |
| Whitespace-only string (`"   "`) | Route handler (`payload.code.strip()`) | **400** | `{"detail": "Source code cannot be empty."}` |
| Invalid JSON body | FastAPI / Starlette | **422** | Standard JSON decode error details |
| Python syntax error | `SafeASTParser` | **200** | `AnalyzeResponse` with `success: false` and populated `error: SyntaxErrorInfo` |
| UTF-8 size > 100,000 bytes | `SafeASTParser` pre-check | **200** | `AnalyzeResponse` with `success: false` and resource limit error |
| Source lines > 3,000 lines | `SafeASTParser` pre-check | **200** | `AnalyzeResponse` with `success: false` and resource limit error |
| AST nodes > 10,000 nodes | `SafeASTParser` post-check | **200** | `AnalyzeResponse` with `success: false` and AST node limit error |
| AST depth > 200 levels | `SafeASTParser` post-check | **200** | `AnalyzeResponse` with `success: false` and AST depth limit error |
| Unexpected internal exception | Route `except Exception` handler | **500** | Generic error `{"detail": "An unexpected internal error occurred during static analysis."}` |

### 3.2 Resource Boundaries

- **Configurable Pre-Parse Boundaries**: `MAX_CODE_LENGTH_BYTES` (`100,000` bytes) and `MAX_CODE_LINES` (`3,000` lines) are defined in `backend/app/core/config.py` as application settings and can be modified via environment variables.
- **Parser Constant Post-Parse Boundaries**: `MAX_AST_NODES` (`10,000` nodes) and `MAX_AST_DEPTH` (`200` levels) are defined as constants directly inside `SafeASTParser` (`backend/app/analyzers/ast_parser.py`).
- **Iterative AST Traversal**: Post-parse node counting and depth inspection use an explicit stack-based iterative traversal to prevent Python call-stack exhaustion during inspection of deeply nested trees.

---

## 4. Parser Errors vs. HTTP Transport Errors

An essential design aspect of the workbench is the distinction between transport/request validation errors and static parsing errors:

- **HTTP 422**: Raised by FastAPI when the JSON structure does not conform to `AnalyzeRequest` (e.g. missing `code` or integer passed instead of string).
- **HTTP 400**: Raised by the `/api/analyze` route handler when `payload.code.strip()` is empty.
- **HTTP 500**: Raised by the route handler if an unexpected exception escapes analysis processing. Exception details and database credentials are sanitized and never leaked to the client.
- **HTTP 200 with `success: false`**: Returned when the request is valid JSON and syntactically reaches the analysis service, but the submitted Python code fails parsing or violates parser resource boundaries. The response returns an `AnalyzeResponse` with:
  - `success`: `false`
  - `time_complexity`: `"N/A"`
  - `space_complexity`: `"N/A"`
  - `confidence`: `"LOW"`
  - `error`: Populated `SyntaxErrorInfo` with `line`, `column`, `message`, and source `snippet`.
  - Empty default structures for `statistics`, `structure`, `graph`, `functions`, and `loops`.

---

## 5. Successful Response Schema (`AnalyzeResponse`)

The root response contract is `AnalyzeResponse` in `backend/app/schemas/analysis.py`.

### 5.1 Primary Analysis Fields

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `success` | `bool` | Mandatory | `true` if analysis derived a valid bound; `false` on parser or unsupported failures. |
| `time_complexity` | `str` | Mandatory | Primary asymptotic time complexity bound (e.g. `"O(n)"`, `"O(n²)"`, `"O(1)"`, `"N/A"`). |
| `tight_bound` | `Optional[str]` | Optional (`None`) | Asymptotic tight bound ($\Theta$ notation), e.g. `"Θ(n)"`. |
| `space_complexity` | `str` | Mandatory | Overall retained and auxiliary space complexity bound (e.g. `"O(1)"`, `"O(n)"`, `"N/A"`). |
| `confidence` | `str` | Mandatory | Analytical confidence level: `"HIGH"`, `"MEDIUM"`, `"LOW"`, or `"UNSUPPORTED"`. |
| `confidence_reasons` | `List[str]` | Default: `[]` | List of human-readable justifications explaining the assigned confidence level. |
| `complexity_reasoning` | `str` | Mandatory | Detailed narrative explaining the mathematical derivation of time and space complexity. |

### 5.2 Space Breakdown and Recurrence

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `space_breakdown` | `SpaceBreakdown` | Default factory | Detailed space allocation breakdown across auxiliary, stack, output, and cache retention. |
| `recurrence` | `RecurrenceInfo` | Default factory | Recurrence relation properties, closed-form expression, branching factor, and derivation steps. |

### 5.3 Structural and Theoretical Graph Data

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `statistics` | `CodeStatistics` | Mandatory | Aggregate counts of functions, loops, conditionals, operations, and AST nesting depth. |
| `structure` | `CodeStructureData` | Mandatory | Graph nodes and edges representing code hierarchical structure for visual rendering. |
| `graph` | `TheoreticalGraphData` | Mandatory | Sampling points ($n=1 \dots 100$) plotting standard Big-O growth curves vs active complexity. |
| `detected_patterns` | `List[str]` | Default: `[]` | Architectural and algorithmic patterns identified (e.g. `"Nested Loops"`, `"Memoization"`). |
| `optimization_suggestions` | `List[str]` | Default: `[]` | Static performance recommendations (e.g. advising `collections.deque` over `insert(0, ...)`). |

### 5.4 Call Graph and Interprocedural Hierarchy

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `functions` | `List[Dict[str, Any]]` | Default: `[]` | Legacy function recurrence dictionary list for backward compatibility. |
| `loops` | `List[Dict[str, Any]]` | Default: `[]` | List of individual loops, bounds, variables, and depth classifications. |
| `recursion` | `Dict[str, Any]` | Default: `{}` | Primary recursive function details dictionary. |
| `analysis_scope` | `Optional[str]` | Optional (`None`) | Selected target scope: `"module"`, `"function"`, `"function_collection"`, or `"legacy_unknown"`. |
| `analysis_target` | `Optional[str]` | Optional (`None`) | Identifier or name of the primary callable chosen as the headline analysis target. |
| `function_analyses` | `List[Dict[str, Any]]` | Default: `[]` | Detailed per-function cost records generated by `CostComposer`. |
| `call_graph` | `Dict[str, Any]` | Default: `{}` | Complete serialized interprocedural call graph containing nodes, edges, SCCs, and Mermaid diagram. |

### 5.5 Completeness, Limitations, and Schema Metadata

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `call_graph_complete` | `Optional[bool]` | Optional (`None`) | `true` if all call targets were resolved; `false` if unresolved external calls exist. |
| `cost_model_complete` | `Optional[bool]` | Optional (`None`) | `true` if all operations had complete static cost models; `false` if unresolved operations exist. |
| `analysis_complete` | `Optional[bool]` | Optional (`None`) | Unified completeness flag. Set to `true` when status is `COMPLETE`, `false` when `PARTIAL`/`UNSUPPORTED`. |
| `analysis_status` | `Optional[str]` | Optional (`None`) | High-level status: `"COMPLETE"`, `"PARTIAL"`, `"UNSUPPORTED"`, or `"LEGACY_RECORD"`. |
| `analysis_schema_version` | `Optional[str]` | Optional (`None`) | Version string emitted by modern analyzer (`"1.1"`). |
| `known_time_complexity` | `Optional[str]` | Optional (`None`) | Highest verified lower-bound time complexity when overall analysis is partial. |
| `known_space_complexity` | `Optional[str]` | Optional (`None`) | Highest verified lower-bound space complexity when overall analysis is partial. |
| `unresolved_costs` | `List[UnresolvedCostItem]` | Default: `[]` | List of operations or functions lacking complete cost models. |
| `unresolved_calls` | `List[Dict[str, Any]]` | Default: `[]` | List of call sites whose targets could not be statically resolved. |
| `unsupported_patterns` | `List[str]` | Default: `[]` | Specific syntax patterns that prevented complete closed-form evaluation. |
| `limitations` | `List[str]` | Default: `[]` | Human-readable warnings regarding unresolved dependencies or unproven bounds. |

### 5.6 Error and Persistence Tracking

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `error` | `Optional[SyntaxErrorInfo]` | Optional (`None`) | Populated when `success` is `false` with syntax or resource limit failure details. |
| `submission_id` | `Optional[str]` | Optional (`None`) | UUID string of the persisted database submission, or `null` if persistence failed/skipped. |
| `persistence_status` | `Optional[str]` | Optional (`None`) | Database persistence outcome: `"saved"`, `"failed"`, or `"skipped"`. |
| `persistence_warning` | `Optional[str]` | Optional (`None`) | Non-blocking user warning displayed if database saving fails while analysis succeeds. |

### 5.7 Phase 1B.2 Unified Metrics

| Field Name | Type | Optional / Default | Description |
|---|---|---|---|
| `scope_metrics` | `List[UnifiedScopeMetrics]` | Default: `[]` | Canonical inventory of per-scope metrics (cyclomatic, structural, Halstead) in lexical preorder. |
| `project_metrics` | `Optional[ProjectMetricsSummary]` | Optional (`None`) | Project-wide summary aggregating procedural averages, diagnostic counts, and 5D statistical correlations. |

---

## 6. Nested Response Models

### 6.1 `SyntaxErrorInfo`
```python
class SyntaxErrorInfo(BaseModel):
    line: int              # 1-indexed error line
    column: int            # 1-indexed error column offset
    message: str           # Error message or resource boundary explanation
    snippet: Optional[str] # Source line snippet (if available)
```

### 6.2 `SpaceBreakdown`
```python
class SpaceBreakdown(BaseModel):
    auxiliary: str = "O(1)"       # Heap memory allocated directly by the routine
    recursion_stack: str = "O(1)" # Maximum call-frame depth on the execution stack
    output: str = "O(1)"          # Space occupied by returned/accumulated data structures
    total_retained: str = "O(1)"  # Combined auxiliary, stack, and output space retained
    peak_live_heap: str = "O(1)"  # Maximum live heap memory simultaneously reachable
    active_frames: str = "O(1)"   # Number of simultaneously active stack frames
    cache_retained: str = "O(1)"  # Space occupied by memoization caches or state stores
```

### 6.3 `RecurrenceInfo`
```python
class RecurrenceInfo(BaseModel):
    present: bool = False               # Whether recursion was detected in the routine
    expression: Optional[str] = None    # Mathematical recurrence string, e.g. T(n) = 2T(n/2) + O(n)
    is_solved: bool = False             # Whether recurrence was mapped to a closed-form bound
    branching_factor: int = 0           # Maximum recursive calls along any single path
    total_call_sites: int = 0           # Total number of recursive call nodes in AST
    derivation_steps: List[str] = []    # Step-by-step mathematical derivation log
```

### 6.4 `CodeStatistics`
```python
class CodeStatistics(BaseModel):
    function_count: int = 0
    loop_count: int = 0
    for_loop_count: int = 0
    while_loop_count: int = 0
    conditional_count: int = 0
    max_nesting_depth: int = 0
    recursion_detected: bool = False
    recursion_count: int = 0
    operation_count: int = 0
    comprehension_count: int = 0
    imported_modules: List[str] = []
```

### 6.5 `UnifiedScopeMetrics` (from `backend/app/schemas/metrics.py`)
```python
class UnifiedScopeMetrics(BaseModel):
    scope_id: str                      # Deterministic identifier, e.g. "func@10" or "<module>"
    name: str                          # Short callable name
    scope_type: str                    # "module", "class", "function", or "method"
    lineno: int                        # 1-indexed start line
    end_lineno: int                    # 1-indexed end line
    cyclomatic: ScopeCyclomaticMetrics # Basic blocks, edges, decision points, M = E - N + 2P
    structural: ScopeStructuralMetrics # AST node counts, depth, statements, parameters
    halstead: ScopeHalsteadMetrics     # Token inventories (n1, n2, N1, N2), volume, difficulty
```

### 6.6 `ProjectMetricsSummary` (from `backend/app/schemas/metrics.py`)
```python
class ProjectMetricsSummary(BaseModel):
    total_scopes: int
    analyzed_procedural_scopes: int
    unsupported_scopes: int
    average_cyclomatic: Optional[float]
    average_halstead_volume: Optional[float]
    average_halstead_difficulty: Optional[float]
    average_halstead_effort: Optional[float]
    correlation: ProjectCorrelationReport  # 5-dimension Pearson and Spearman correlations
```

---

## 7. Analysis Status and Confidence Semantics

### 7.1 Status Semantics (`analysis_status`)

- `COMPLETE`: Derivation succeeded with complete call graph resolution and full operation cost models.
- `PARTIAL`: Analysis encountered unresolved external calls or missing cost models, but valid partial lower/upper bounds were established.
- `UNSUPPORTED`: Analysis detected non-standard recurrences or control flows that cannot be mathematically proven statically.
- `LEGACY_RECORD`: Assigned by the `AnalyzeResponse` model validator when `analysis_schema_version is None` and `analysis_status is None`. This occurs for older historical records or when `AnalysisService` returns an error response on syntax/parser failure (as error responses omit those fields).

### 7.2 Confidence Semantics (`confidence`)

- `"HIGH"`: Derived with exact closed-form solutions and complete call graph edges.
- `"MEDIUM"`: Inferred using symbolic heuristics (e.g. dependent loop bounds or estimated state spaces).
- `"LOW"`: Derived with unresolved external references, unmodeled dynamic operations, or syntax failures.
- `"UNSUPPORTED"`: Structure could not be mapped to any known asymptotic bound.

> [!NOTE]
> In `backend/app/schemas/analysis.py`, the `confidence` field is typed as `str` (not a restricted Pydantic `Literal`), though the analyzer strictly emits one of the four documented canonical values.

---

## 8. CFG and Phase 1B.2 Dynamic Metrics Integration

### 8.1 Runtime Analysis Path
Every call to `POST /api/analyze` dynamically executes the unified static metrics pipeline:
```
POST /api/analyze
       │
       ▼
AnalyzeRequest
       │
       ▼
AnalysisService.analyze_code()
       │
       ▼
SafeASTParser.parse_code()
       │
       ▼
ComplexityAnalyzer.analyze()
       │
       ▼
UnifiedMetricsPipeline.run(tree)
       │
       ▼
AnalyzeResponse (scope_metrics, project_metrics)
```

### 8.2 The Persistence Boundary Distinction
While `scope_metrics` and `project_metrics` are dynamically computed and returned in the HTTP response of `POST /api/analyze`, `AnalysisService` persists only the legacy fields in the database model `AnalysisResult` (`backend/app/models/models.py`).

Consequently:
- The HTTP response from `POST /api/analyze` **always includes** `scope_metrics` and `project_metrics`.
- Responses retrieved from the history endpoint (`GET /api/history/{submission_id}`) **omit** these fields (returning them as `[]` and `null`).

---

## 9. Request and Response Examples

### 9.1 Working cURL Command

```bash
curl -X POST http://127.0.0.1:8000/api/analyze \
  -H "Content-Type: application/json" \
  -d '{"code":"def total(items):\n    return sum(items)\n","title":"Example Analysis"}'
```

### 9.2 Representative Successful Response (HTTP 200)

```json
{
  "success": true,
  "time_complexity": "O(n)",
  "tight_bound": "Θ(n)",
  "space_complexity": "O(1)",
  "space_breakdown": {
    "auxiliary": "O(1)",
    "recursion_stack": "O(1)",
    "output": "O(1)",
    "total_retained": "O(1)",
    "peak_live_heap": "O(1)",
    "active_frames": "O(1)",
    "cache_retained": "O(1)"
  },
  "confidence": "HIGH",
  "confidence_reasons": [
    "Evaluated analysis scope: function (target: total)"
  ],
  "complexity_reasoning": "Function 'total' performs built-in linear operation 'sum' with complexity O(n).",
  "recurrence": {
    "present": false,
    "expression": null,
    "is_solved": false,
    "branching_factor": 0,
    "total_call_sites": 0,
    "derivation_steps": []
  },
  "statistics": {
    "function_count": 1,
    "loop_count": 0,
    "for_loop_count": 0,
    "while_loop_count": 0,
    "conditional_count": 0,
    "max_nesting_depth": 1,
    "recursion_detected": false,
    "recursion_count": 0,
    "operation_count": 1,
    "comprehension_count": 0,
    "imported_modules": []
  },
  "detected_patterns": [
    "Built-in Operation: sum"
  ],
  "optimization_suggestions": [],
  "structure": {
    "nodes": [
      {
        "id": "func_1",
        "label": "def total",
        "node_type": "function",
        "line": 1,
        "complexity": "O(n)",
        "details": null
      }
    ],
    "edges": []
  },
  "graph": {
    "active_complexity": "O(n)",
    "growth_points": [
      {
        "n": 1,
        "O(1)": 1.0,
        "O(log n)": 0.0,
        "O(n)": 1.0,
        "O(n log n)": 0.0,
        "O(n²)": 1.0,
        "O(n³)": 1.0
      }
    ],
    "disclaimer": "Theoretical asymptotic growth rate. This illustrates mathematical scaling, not hardware-dependent runtime benchmarks."
  },
  "functions": [],
  "loops": [],
  "recursion": {},
  "analysis_scope": "function",
  "analysis_target": "total",
  "function_analyses": [
    {
      "func_id": "total@1",
      "name": "total",
      "func_type": "function",
      "time_complexity": "O(n)",
      "tight_bound": "Θ(n)",
      "known_time_complexity": "O(n)",
      "known_space_complexity": "O(1)",
      "space_complexity": "O(1)",
      "confidence": "HIGH",
      "is_recursive": false,
      "reasoning": "Function 'total' performs built-in linear operation 'sum' with complexity O(n).",
      "patterns": [
        "Built-in Operation: sum"
      ],
      "unresolved_costs": [],
      "unresolved_calls": [],
      "limitations": [],
      "loops_count": 0,
      "call_graph_complete": true,
      "cost_model_complete": true,
      "analysis_complete": true,
      "analysis_status": "COMPLETE"
    }
  ],
  "call_graph_complete": true,
  "cost_model_complete": true,
  "analysis_complete": true,
  "analysis_status": "COMPLETE",
  "analysis_schema_version": "1.1",
  "known_time_complexity": "O(n)",
  "known_space_complexity": "O(1)",
  "unresolved_costs": [],
  "unresolved_calls": [],
  "unsupported_patterns": [],
  "limitations": [],
  "call_graph": {
    "functions": [],
    "call_sites": [],
    "unresolved_calls": [],
    "recursion_components": [],
    "scc_count": 1,
    "mermaid": "flowchart TD\n    total_1[\"total (function)\"]"
  },
  "error": null,
  "submission_id": "cb3a17e5-236b-402f-9492-4d28e1c7969f",
  "persistence_status": "saved",
  "persistence_warning": null,
  "scope_metrics": [
    {
      "scope_id": "<module>",
      "name": "<module>",
      "scope_type": "module",
      "lineno": 1,
      "end_lineno": 2,
      "cyclomatic": {
        "cyclomatic_status": "COMPLETE",
        "cyclomatic_complexity": 1,
        "graph_cyclomatic": 1,
        "decision_cyclomatic": 1,
        "cyclomatic_discrepancy": 0,
        "risk_rank": "LOW",
        "is_provisional": false,
        "total_nodes": 2,
        "total_edges": 1,
        "reachable_nodes": 2,
        "reachable_edges": 1,
        "unreachable_basic_blocks": 0,
        "decision_points": {},
        "limitations": []
      },
      "structural": {
        "statement_count": 1,
        "top_level_statement_count": 1,
        "ast_node_count": 7,
        "ast_depth": 4,
        "control_nesting_depth": 0,
        "if_statement_count": 0,
        "if_expression_count": 0,
        "conditional_count": 0,
        "boolean_operator_count": 0,
        "assertion_count": 0,
        "loop_count": 0,
        "comprehension_count": 0,
        "parameter_count": null,
        "return_count": null,
        "diagnostics": []
      },
      "halstead": {
        "distinct_operators": 1,
        "distinct_operands": 1,
        "total_operators": 1,
        "total_operands": 1,
        "vocabulary": 2,
        "length": 2,
        "volume": 2.0,
        "difficulty": 0.5,
        "effort": 1.0,
        "time": 0.056,
        "bugs": 0.001,
        "syntax_coverage": "FULL",
        "unclassified_nodes": [],
        "diagnostics": []
      }
    },
    {
      "scope_id": "total@1",
      "name": "total",
      "scope_type": "function",
      "lineno": 1,
      "end_lineno": 2,
      "cyclomatic": {
        "cyclomatic_status": "COMPLETE",
        "cyclomatic_complexity": 1,
        "graph_cyclomatic": 1,
        "decision_cyclomatic": 1,
        "cyclomatic_discrepancy": 0,
        "risk_rank": "LOW",
        "is_provisional": false,
        "total_nodes": 2,
        "total_edges": 1,
        "reachable_nodes": 2,
        "reachable_edges": 1,
        "unreachable_basic_blocks": 0,
        "decision_points": {},
        "limitations": []
      },
      "structural": {
        "statement_count": 1,
        "top_level_statement_count": 1,
        "ast_node_count": 5,
        "ast_depth": 3,
        "control_nesting_depth": 0,
        "if_statement_count": 0,
        "if_expression_count": 0,
        "conditional_count": 0,
        "boolean_operator_count": 0,
        "assertion_count": 0,
        "loop_count": 0,
        "comprehension_count": 0,
        "parameter_count": 1,
        "return_count": 1,
        "diagnostics": []
      },
      "halstead": {
        "distinct_operators": 2,
        "distinct_operands": 2,
        "total_operators": 2,
        "total_operands": 2,
        "vocabulary": 4,
        "length": 4,
        "volume": 8.0,
        "difficulty": 1.0,
        "effort": 8.0,
        "time": 0.444,
        "bugs": 0.003,
        "syntax_coverage": "FULL",
        "unclassified_nodes": [],
        "diagnostics": []
      }
    }
  ],
  "project_metrics": {
    "total_scopes": 2,
    "analyzed_procedural_scopes": 1,
    "unsupported_scopes": 0,
    "average_cyclomatic": 1.0,
    "average_halstead_volume": 8.0,
    "average_halstead_difficulty": 1.0,
    "average_halstead_effort": 8.0,
    "correlation": {
      "dimensions": {
        "cyclomatic_vs_ast_nodes": {
          "dimension_name": "cyclomatic_vs_ast_nodes",
          "pearson_r": null,
          "spearman_rho": null,
          "sample_size": 1,
          "status": "INSUFFICIENT_SAMPLE",
          "diagnostic_message": "Insufficient sample size (n=1 < 3) for correlation analysis",
          "pairs": [
            {
              "scope_id": "total@1",
              "cyclomatic_complexity": 1,
              "metric_value": 5.0
            }
          ]
        }
      },
      "disclaimer": "Statistical correlation reflects descriptive co-variation across complete procedural scopes within this submission. It does not demonstrate causality or predict runtime performance."
    }
  }
}
```

### 9.3 Representative Syntax Error Response (HTTP 200)

```json
{
  "success": false,
  "time_complexity": "N/A",
  "tight_bound": null,
  "space_complexity": "N/A",
  "space_breakdown": {
    "auxiliary": "O(1)",
    "recursion_stack": "O(1)",
    "output": "O(1)",
    "total_retained": "O(1)",
    "peak_live_heap": "O(1)",
    "active_frames": "O(1)",
    "cache_retained": "O(1)"
  },
  "confidence": "LOW",
  "confidence_reasons": [],
  "complexity_reasoning": "Code could not be analyzed due to a syntax error on line 2: invalid syntax",
  "recurrence": {
    "present": false,
    "expression": null,
    "is_solved": false,
    "branching_factor": 0,
    "total_call_sites": 0,
    "derivation_steps": []
  },
  "statistics": {
    "function_count": 0,
    "loop_count": 0,
    "for_loop_count": 0,
    "while_loop_count": 0,
    "conditional_count": 0,
    "max_nesting_depth": 0,
    "recursion_detected": false,
    "recursion_count": 0,
    "operation_count": 0,
    "comprehension_count": 0,
    "imported_modules": []
  },
  "detected_patterns": [
    "Syntax Error"
  ],
  "optimization_suggestions": [],
  "structure": {
    "nodes": [],
    "edges": []
  },
  "graph": {
    "active_complexity": "O(1)",
    "growth_points": [],
    "disclaimer": "Theoretical asymptotic growth rate. This illustrates mathematical scaling, not hardware-dependent runtime benchmarks."
  },
  "functions": [],
  "loops": [],
  "recursion": {},
  "analysis_scope": null,
  "analysis_target": null,
  "function_analyses": [],
  "call_graph_complete": null,
  "cost_model_complete": null,
  "analysis_complete": null,
  "analysis_status": "LEGACY_RECORD",
  "analysis_schema_version": null,
  "known_time_complexity": null,
  "known_space_complexity": null,
  "unresolved_costs": [],
  "unresolved_calls": [],
  "unsupported_patterns": [],
  "limitations": [],
  "call_graph": {},
  "error": {
    "line": 2,
    "column": 9,
    "message": "invalid syntax",
    "snippet": "   print('missing parenthesis'"
  },
  "submission_id": null,
  "persistence_status": null,
  "persistence_warning": null,
  "scope_metrics": [],
  "project_metrics": null
}
```

### 9.4 Representative Validation Errors

#### Whitespace-Only Code (HTTP 400)
```json
{
  "detail": "Source code cannot be empty."
}
```

#### Missing Required `code` Field (HTTP 422)
```json
{
  "detail": [
    {
      "type": "missing",
      "loc": ["body", "code"],
      "msg": "Field required",
      "input": {
        "title": "Missing code"
      }
    }
  ]
}
```

---

## 10. Frontend Client Integration

The Next.js client interacts with the analysis API via `frontend/lib/api.ts` and `frontend/types/analysis.ts`.

### 10.1 `analyzeCode()` Implementation
```typescript
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000/api";

export async function analyzeCode(code: string, title?: string): Promise<AnalyzeResponse> {
  const response = await fetch(`${API_BASE}/analyze`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      code,
      title: title || "Analysis Session",
    }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({ detail: "Network request failed" }));
    throw new Error(errorData.detail || `Server error: ${response.status}`);
  }

  return response.json();
}
```

### 10.2 Contract Differences between Frontend and Backend

1. **Title Default Fallback**: The backend schema defaults `title` to `"Untitled Snippet"`. The frontend client helper `analyzeCode` defaults an omitted title to `"Analysis Session"` before sending the JSON body.
2. **`project_id` Field**: The backend schema accepts an optional `project_id`. The current frontend `analyzeCode()` client does not transmit `project_id`.
3. **Type Constraints**: In `frontend/types/analysis.ts`, `confidence` is strongly typed as `"HIGH" | "MEDIUM" | "LOW" | "UNSUPPORTED"`, aligning with backend analyzer behavior even though the backend Pydantic model declares `confidence: str`.

---

## 11. Source References and Regression Tests

### Published Implementation Modules
- API Route: [`backend/app/api/routes/analyze.py`](../../backend/app/api/routes/analyze.py)
- Application Entrypoint: [`backend/app/main.py`](../../backend/app/main.py)
- Analysis Schemas: [`backend/app/schemas/analysis.py`](../../backend/app/schemas/analysis.py)
- Metric Schemas: [`backend/app/schemas/metrics.py`](../../backend/app/schemas/metrics.py)
- Analysis Service: [`backend/app/services/analysis_service.py`](../../backend/app/services/analysis_service.py)
- Parser: [`backend/app/analyzers/ast_parser.py`](../../backend/app/analyzers/ast_parser.py)
- Complexity Analyzer: [`backend/app/analyzers/complexity_analyzer.py`](../../backend/app/analyzers/complexity_analyzer.py)
- Unified Pipeline: [`backend/app/analyzers/metrics_pipeline.py`](../../backend/app/analyzers/metrics_pipeline.py)
- Configuration: [`backend/app/core/config.py`](../../backend/app/core/config.py)
- Frontend Client: [`frontend/lib/api.ts`](../../frontend/lib/api.ts)
- Frontend TypeScript Contracts: [`frontend/types/analysis.ts`](../../frontend/types/analysis.ts)

### Verified Regression Tests
- Endpoint & Status Codes: [`backend/tests/test_api.py`](../../backend/tests/test_api.py)
- Error Sanitization & Detail Preservation: [`backend/tests/test_error_sanitization.py`](../../backend/tests/test_error_sanitization.py)
- Persistence Reporting & Status Semantics: [`backend/tests/test_persistence_reporting.py`](../../backend/tests/test_persistence_reporting.py)
- Metrics Pipeline & Serialization: [`backend/tests/test_metrics_pipeline_integration.py`](../../backend/tests/test_metrics_pipeline_integration.py)
- Schema Validators & Legacy Fallback: [`backend/tests/test_metrics_schemas.py`](../../backend/tests/test_metrics_schemas.py)
