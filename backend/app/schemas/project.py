from typing import Optional, List, Dict, Any
from datetime import datetime
from pydantic import BaseModel, Field


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = None


class ProjectResponse(BaseModel):
    id: str
    name: str
    description: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}


class HistoryItemResponse(BaseModel):
    id: str
    submission_id: str
    title: str
    code_snippet: str
    time_complexity: str
    space_complexity: str
    confidence: str
    created_at: datetime

    model_config = {"from_attributes": True}


class HistoryDetailResponse(BaseModel):
    id: str
    submission_id: str
    title: str
    code: str
    time_complexity: str
    space_complexity: str
    confidence: str
    complexity_reasoning: str
    statistics: Dict[str, Any]
    structure: Dict[str, Any]
    graph_data: Dict[str, Any]
    detected_patterns: List[str]
    optimization_suggestions: List[str]
    comparison_snapshot: Optional[Dict[str, Any]] = None
    created_at: datetime

    model_config = {"from_attributes": True}


class MetricDiff(BaseModel):
    base_value: Optional[Any] = None
    target_value: Optional[Any] = None
    status: str = "IDENTICAL"  # IDENTICAL, CHANGED, UNAVAILABLE
    delta: Optional[float] = None


class HeadlineDiff(BaseModel):
    time_complexity: MetricDiff
    tight_bound: MetricDiff
    space_complexity: MetricDiff
    confidence: MetricDiff
    analysis_status: MetricDiff
    analysis_complete: MetricDiff


class ScopeMetricDiff(BaseModel):
    canonical_id: str
    scope_name: str
    scope_type: str
    status: str  # IDENTICAL, CHANGED, ADDED, REMOVED
    line_number: MetricDiff
    cyclomatic_complexity: MetricDiff
    halstead_volume: MetricDiff
    halstead_effort: MetricDiff
    ast_depth: MetricDiff
    control_nesting_depth: MetricDiff


class HistoryCompareRequest(BaseModel):
    base_submission_id: str = Field(..., description="ID of the baseline code submission")
    target_submission_id: str = Field(..., description="ID of the target code submission to compare against baseline")


class HistoryComparisonResponse(BaseModel):
    base_id: str
    base_title: str
    base_created_at: datetime
    base_schema_version: Optional[str] = None
    base_is_legacy: bool = False

    target_id: str
    target_title: str
    target_created_at: datetime
    target_schema_version: Optional[str] = None
    target_is_legacy: bool = False

    schema_compatible: bool = True
    headline: HeadlineDiff
    statistics: Dict[str, MetricDiff]
    patterns_added: List[str] = Field(default_factory=list)
    patterns_removed: List[str] = Field(default_factory=list)
    patterns_retained: List[str] = Field(default_factory=list)
    unresolved_costs_diff: Dict[str, Any] = Field(default_factory=dict)
    scope_metrics: List[ScopeMetricDiff] = Field(default_factory=list)
    project_metrics: Optional[Dict[str, MetricDiff]] = None
    disclaimer: str = (
        "Static analysis comparison. Illustrated metrics represent mathematical and structural "
        "code properties, not runtime benchmark performance or execution speed."
    )

