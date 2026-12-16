"""Stage 3 tests for provenance-aware comparison compatibility in ComparisonService."""

import pytest
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.analyzers.cost_composer import COST_MODEL_REVISION
from app.core.config import settings
from app.models.models import AnalysisResult, CodeSubmission
from app.schemas.analysis import AnalyzeRequest
from app.schemas.metrics import METRICS_SCHEMA_VERSION
from app.schemas.provenance import PROVENANCE_SCHEMA_VERSION, AnalysisProvenance
from app.services.analysis_service import AnalysisService
from app.services.comparison_service import ALL_METRIC_GROUPS, ComparisonService


def _make_provenance(**overrides) -> dict:
    base = {
        "provenance_schema_version": PROVENANCE_SCHEMA_VERSION,
        "analyzer_version": settings.VERSION,
        "analyzer_build_id": None,
        "backend_python_version": "3.13.14",
        "backend_python_implementation": "CPython",
        "target_python_syntax_version": "3.13",
        "target_python_syntax_explicit": False,
        "metrics_schema_version": METRICS_SCHEMA_VERSION,
        "cost_model_revision": COST_MODEL_REVISION,
    }
    base.update(overrides)
    return AnalysisProvenance(**base).model_dump()


def _make_record(
    submission_id: str,
    provenance: dict | None,
    *,
    time_complexity: str = "O(n)",
    loop_count: int = 1,
    cyclomatic: int = 2,
    ast_depth: int = 4,
    halstead_volume: float = 24.0,
    snapshot_schema_version: str | None = "1.0.0",
    include_snapshot: bool = True,
) -> AnalysisResult:
    snapshot = None
    if include_snapshot:
        snapshot = {
            "schema_version": snapshot_schema_version,
            "headline": {
                "time_complexity": time_complexity,
                "tight_bound": time_complexity,
                "space_complexity": "O(1)",
                "confidence": "HIGH",
                "analysis_status": "COMPLETE",
                "analysis_complete": True,
                "cost_model_complete": True,
            },
            "statistics": {
                "function_count": 1,
                "loop_count": loop_count,
                "for_loop_count": loop_count,
                "while_loop_count": 0,
                "conditional_count": 0,
                "max_nesting_depth": loop_count,
                "recursion_detected": False,
                "recursion_count": 0,
                "operation_count": 2,
                "comprehension_count": 0,
                "imported_modules": [],
            },
            "detected_patterns": ["Single loop"],
            "unresolved_costs": [],
            "unresolved_calls": [],
            "space_breakdown": {"auxiliary": "O(1)"},
            "recurrence": {"present": False, "expression": None},
            "scope_metrics": [
                {
                    "scope_id": "compute@1",
                    "name": "compute",
                    "scope_type": "function",
                    "lineno": 1,
                    "cyclomatic": {"cyclomatic_complexity": cyclomatic},
                    "structural": {
                        "ast_depth": ast_depth,
                        "control_nesting_depth": 1,
                    },
                    "halstead": {
                        "volume": halstead_volume,
                        "effort": halstead_volume * 2.0,
                    },
                }
            ],
            "project_metrics": {
                "total_scopes": 1,
                "procedural_scopes": 1,
                "average_cyclomatic_complexity": float(cyclomatic),
                "average_halstead_volume": halstead_volume,
                "average_halstead_effort": halstead_volume * 2.0,
                "average_ast_depth": float(ast_depth),
                "average_control_nesting_depth": 1.0,
            },
        }

    return AnalysisResult(
        id=f"res-{submission_id}",
        submission_id=submission_id,
        time_complexity=time_complexity,
        space_complexity="O(1)",
        confidence="HIGH",
        complexity_reasoning="Static bound.",
        statistics={"function_count": 1, "loop_count": loop_count},
        structure={"nodes": [], "edges": []},
        graph_data={"active_complexity": time_complexity, "growth_points": []},
        detected_patterns=["Single loop"],
        optimization_suggestions=[],
        comparison_snapshot=snapshot,
        provenance=provenance,
    )


def test_identical_provenance_is_fully_comparable():
    prov = _make_provenance()
    base = _make_record("sub-1", prov, time_complexity="O(n)", loop_count=1)
    target = _make_record("sub-2", prov, time_complexity="O(n²)", loop_count=2)

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "COMPARABLE"
    assert compat.fully_comparable is True
    assert compat.base_provenance_present is True
    assert compat.target_provenance_present is True
    assert compat.reasons == []
    assert compat.informational_differences == []
    assert compat.comparable_groups == list(ALL_METRIC_GROUPS)
    assert compat.affected_groups == []
    assert compat.unavailable_groups == []
    assert diff.base_provenance is not None
    assert diff.target_provenance is not None
    assert diff.headline.time_complexity.status == "CHANGED"
    assert diff.statistics["loop_count"].delta == 1.0


@pytest.mark.parametrize(
    ("base_has_prov", "target_has_prov"),
    [
        (False, False),
        (False, True),
        (True, False),
    ],
)
def test_missing_provenance_is_legacy_qualified_and_preserves_legacy_diffs(
    base_has_prov, target_has_prov
):
    base = _make_record(
        "sub-base",
        _make_provenance() if base_has_prov else None,
        time_complexity="O(n)",
        loop_count=1,
        include_snapshot=base_has_prov,
    )
    target = _make_record(
        "sub-target",
        _make_provenance() if target_has_prov else None,
        time_complexity="O(n²)",
        loop_count=2,
        include_snapshot=target_has_prov,
    )

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "LEGACY_QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.base_provenance_present is base_has_prov
    assert compat.target_provenance_present is target_has_prov
    assert len(compat.reasons) == 1
    assert "legacy" in compat.reasons[0].lower()
    assert compat.comparable_groups == []
    assert compat.affected_groups == list(ALL_METRIC_GROUPS)
    assert compat.unavailable_groups == []

    # Legacy headline & statistics comparison behavior remains intact
    assert diff.headline.time_complexity.status == "CHANGED"
    assert diff.statistics["loop_count"].status == "CHANGED"
    assert diff.statistics["loop_count"].delta == 1.0


def test_different_major_cost_model_revisions_qualifies_cost_and_keeps_structural_comparable():
    base = _make_record(
        "sub-1",
        _make_provenance(cost_model_revision="1.0.0"),
        time_complexity="O(n)",
        loop_count=1,
        cyclomatic=2,
        ast_depth=4,
        halstead_volume=24.0,
    )
    target = _make_record(
        "sub-2",
        _make_provenance(cost_model_revision="2.0.0"),
        time_complexity="O(n log n)",
        loop_count=2,
        cyclomatic=3,
        ast_depth=5,
        halstead_volume=30.0,
    )

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == ["code_statistics", "scope_metrics", "project_metrics"]
    assert compat.affected_groups == ["headline_complexity", "unresolved_inventory"]
    assert compat.unavailable_groups == ["headline_complexity", "unresolved_inventory"]
    assert any("cost-model" in r.lower() for r in compat.reasons)

    # Cost-dependent metrics are marked UNAVAILABLE
    assert diff.headline.time_complexity.status == "UNAVAILABLE"
    assert diff.headline.space_complexity.status == "UNAVAILABLE"
    assert diff.unresolved_costs_diff.status == "UNAVAILABLE"
    assert diff.unresolved_calls_diff.status == "UNAVAILABLE"
    assert diff.patterns_added == []
    assert diff.patterns_removed == []

    # Structural metrics remain meaningfully comparable
    assert diff.statistics["loop_count"].status == "CHANGED"
    assert diff.statistics["loop_count"].delta == 1.0
    assert len(diff.scope_metrics) == 1
    assert diff.scope_metrics[0].status == "CHANGED"
    assert diff.scope_metrics[0].cyclomatic_complexity.status == "CHANGED"
    assert diff.scope_metrics[0].cyclomatic_complexity.delta == 1.0
    assert diff.scope_metrics[0].ast_depth.delta == 1.0
    assert diff.scope_metrics[0].halstead_volume.delta == 6.0
    assert diff.project_metrics is not None
    assert diff.project_metrics["total_scopes"].status == "IDENTICAL"


def test_different_minor_cost_model_revisions_qualifies_cost_and_keeps_structural_comparable():
    base = _make_record(
        "sub-1",
        _make_provenance(cost_model_revision="1.0.0"),
        time_complexity="O(n)",
        loop_count=1,
    )
    target = _make_record(
        "sub-2",
        _make_provenance(cost_model_revision="1.1.0"),
        time_complexity="O(n log n)",
        loop_count=2,
    )

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert compat.status == "QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == ["code_statistics", "scope_metrics", "project_metrics"]
    assert compat.affected_groups == ["headline_complexity", "unresolved_inventory"]
    assert compat.unavailable_groups == []
    assert diff.headline.time_complexity.status == "CHANGED"
    assert diff.statistics["loop_count"].delta == 1.0


@pytest.mark.parametrize(
    ("base_metrics_ver", "target_metrics_ver", "expected_status", "expected_schema_compat"),
    [
        ("1.0.0", "2.0.0", "INCOMPATIBLE", False),
        ("1.0.0", "1.1.0", "QUALIFIED", True),
    ],
)
def test_different_metrics_schema_versions(
    base_metrics_ver, target_metrics_ver, expected_status, expected_schema_compat
):
    base = _make_record("sub-1", _make_provenance(metrics_schema_version=base_metrics_ver))
    target = _make_record("sub-2", _make_provenance(metrics_schema_version=target_metrics_ver))

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert compat.status == expected_status
    assert compat.fully_comparable is False
    assert diff.schema_compatible is expected_schema_compat
    assert any("metrics schema" in r.lower() for r in compat.reasons)

    if expected_status == "INCOMPATIBLE":
        assert compat.comparable_groups == []
        assert compat.unavailable_groups == list(ALL_METRIC_GROUPS)
        assert diff.headline.time_complexity.status == "UNAVAILABLE"
        assert diff.statistics["loop_count"].status == "UNAVAILABLE"
        assert diff.scope_metrics[0].status == "UNAVAILABLE"
    else:
        assert compat.comparable_groups == [
            "headline_complexity",
            "unresolved_inventory",
            "code_statistics",
        ]
        assert compat.affected_groups == ["scope_metrics", "project_metrics"]
        assert compat.unavailable_groups == []


@pytest.mark.parametrize(
    ("base_prov_ver", "target_prov_ver", "expected_status", "expected_schema_compat"),
    [
        ("1.0.0", "2.0.0", "INCOMPATIBLE", False),
        ("1.0.0", "1.1.0", "COMPARABLE", True),
    ],
)
def test_different_provenance_schema_versions(
    base_prov_ver, target_prov_ver, expected_status, expected_schema_compat
):
    base = _make_record("sub-1", _make_provenance(provenance_schema_version=base_prov_ver))
    target = _make_record("sub-2", _make_provenance(provenance_schema_version=target_prov_ver))

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert compat.status == expected_status
    assert diff.schema_compatible is expected_schema_compat
    if expected_status == "INCOMPATIBLE":
        assert compat.fully_comparable is False
        assert compat.comparable_groups == []
        assert compat.unavailable_groups == list(ALL_METRIC_GROUPS)
        assert diff.headline.time_complexity.status == "UNAVAILABLE"
    else:
        assert compat.fully_comparable is True
        assert any("provenance schema" in note.lower() for note in compat.informational_differences)


def test_analyzer_version_difference_qualifies_comparison():
    base = _make_record("sub-1", _make_provenance(analyzer_version="1.0.0"))
    target = _make_record("sub-2", _make_provenance(analyzer_version="1.1.0"), loop_count=2)

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == []
    assert compat.affected_groups == list(ALL_METRIC_GROUPS)
    assert compat.unavailable_groups == []
    assert any("analyzer version" in r.lower() for r in compat.reasons)
    assert diff.statistics["loop_count"].delta == 1.0


def test_target_syntax_version_difference_qualifies_comparison():
    base = _make_record("sub-1", _make_provenance(target_python_syntax_version="3.12"))
    target = _make_record("sub-2", _make_provenance(target_python_syntax_version="3.14"))

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == []
    assert compat.affected_groups == list(ALL_METRIC_GROUPS)
    assert any("target python syntax version" in r.lower() for r in compat.reasons)


@pytest.mark.parametrize(
    ("base_overrides", "target_overrides", "expected_info_substr"),
    [
        (
            {"backend_python_version": "3.12.7", "target_python_syntax_version": "3.12"},
            {"backend_python_version": "3.13.14", "target_python_syntax_version": "3.12"},
            "backend python runtime version",
        ),
        (
            {"backend_python_implementation": "CPython"},
            {"backend_python_implementation": "PyPy"},
            "backend python implementation",
        ),
        (
            {"target_python_syntax_explicit": False},
            {"target_python_syntax_explicit": True},
            "explicitness differs",
        ),
        (
            {"analyzer_build_id": "build-1"},
            {"analyzer_build_id": "build-2"},
            "analyzer build id",
        ),
    ],
)
def test_runtime_and_informational_differences_remain_fully_comparable(
    base_overrides, target_overrides, expected_info_substr
):
    base = _make_record("sub-1", _make_provenance(**base_overrides))
    target = _make_record("sub-2", _make_provenance(**target_overrides))

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "COMPARABLE"
    assert compat.fully_comparable is True
    assert compat.reasons == []
    assert compat.comparable_groups == list(ALL_METRIC_GROUPS)
    assert compat.affected_groups == []
    assert compat.unavailable_groups == []
    assert any(expected_info_substr in note.lower() for note in compat.informational_differences)


@pytest.mark.parametrize(
    "malformed_provenance",
    [
        ["not-a-dict"],
        "plain-string-provenance",
        12345,
        {"analyzer_version": "1.0.0"},
        {"analyzer_version": "../bad/path"},
        {**_make_provenance(), "extra_unknown_field": "unexpected"},
        {
            **_make_provenance(provenance_schema_version="2.0.0"),
            "future_schema_field": "v2-only",
        },
    ],
)
def test_malformed_or_future_stored_provenance_handled_safely_as_incompatible(malformed_provenance):
    base = _make_record("sub-1", malformed_provenance, loop_count=1)
    target = _make_record("sub-2", _make_provenance(), loop_count=2)

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is False
    assert diff.base_provenance is None
    assert diff.target_provenance is not None
    assert compat.status == "INCOMPATIBLE"
    assert compat.fully_comparable is False
    assert compat.base_provenance_present is True
    assert compat.target_provenance_present is True
    assert compat.comparable_groups == []
    assert compat.unavailable_groups == list(ALL_METRIC_GROUPS)
    assert diff.headline.time_complexity.status == "UNAVAILABLE"
    assert diff.statistics["loop_count"].status == "UNAVAILABLE"
    assert diff.scope_metrics[0].status == "UNAVAILABLE"


def test_missing_provenance_with_valid_snapshot_preserves_snapshot_diffs():
    base = _make_record(
        "sub-1",
        None,
        time_complexity="O(n)",
        loop_count=1,
        cyclomatic=2,
        include_snapshot=True,
    )
    target = _make_record(
        "sub-2",
        None,
        time_complexity="O(n²)",
        loop_count=2,
        cyclomatic=3,
        include_snapshot=True,
    )

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.base_is_legacy is False
    assert diff.target_is_legacy is False
    assert diff.schema_compatible is True
    assert compat.status == "LEGACY_QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == []
    assert compat.affected_groups == list(ALL_METRIC_GROUPS)
    assert compat.unavailable_groups == []
    assert diff.headline.time_complexity.status == "CHANGED"
    assert diff.statistics["loop_count"].delta == 1.0
    assert diff.scope_metrics[0].cyclomatic_complexity.delta == 1.0
    assert diff.project_metrics is not None
    assert diff.project_metrics["total_scopes"].status == "IDENTICAL"


def test_combined_cost_model_major_and_analyzer_version_mismatch():
    base = _make_record(
        "sub-1",
        _make_provenance(cost_model_revision="1.0.0", analyzer_version="1.0.0"),
        time_complexity="O(n)",
        loop_count=1,
        cyclomatic=2,
    )
    target = _make_record(
        "sub-2",
        _make_provenance(cost_model_revision="2.0.0", analyzer_version="1.1.0"),
        time_complexity="O(n log n)",
        loop_count=2,
        cyclomatic=3,
    )

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is True
    assert compat.status == "QUALIFIED"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == []
    assert compat.affected_groups == list(ALL_METRIC_GROUPS)
    assert compat.unavailable_groups == ["headline_complexity", "unresolved_inventory"]
    assert any("cost-model" in r.lower() for r in compat.reasons)
    assert any("analyzer version" in r.lower() for r in compat.reasons)

    # Cost-dependent metrics remain unavailable; structural metrics remain computed
    assert diff.headline.time_complexity.status == "UNAVAILABLE"
    assert diff.unresolved_costs_diff.status == "UNAVAILABLE"
    assert diff.statistics["loop_count"].delta == 1.0
    assert diff.scope_metrics[0].cyclomatic_complexity.delta == 1.0
    assert diff.project_metrics is not None
    assert diff.project_metrics["total_scopes"].status == "IDENTICAL"


def test_snapshot_schema_incompatible_alongside_valid_provenance():
    prov = _make_provenance()
    base = _make_record("sub-1", prov, snapshot_schema_version="1.0.0", loop_count=1)
    target = _make_record("sub-2", prov, snapshot_schema_version="2.0.0", loop_count=2)

    diff = ComparisonService.compare_records(base, target)
    compat = diff.provenance_compatibility

    assert diff.schema_compatible is False
    assert diff.base_provenance is not None
    assert diff.target_provenance is not None
    assert compat.status == "INCOMPATIBLE"
    assert compat.fully_comparable is False
    assert compat.comparable_groups == []
    assert compat.unavailable_groups == list(ALL_METRIC_GROUPS)
    assert any("snapshot schema" in r.lower() for r in compat.reasons)
    assert diff.headline.time_complexity.status == "UNAVAILABLE"
    assert diff.statistics["loop_count"].status == "UNAVAILABLE"
    assert diff.scope_metrics[0].status == "UNAVAILABLE"


def _seed_record(
    db_session: Session,
    title: str,
    provenance: dict | None,
    *,
    user_id: str,
    time_complexity: str = "O(n)",
    loop_count: int = 1,
    cyclomatic: int = 2,
) -> str:
    sub = CodeSubmission(title=title, code="def f(n):\n    return n\n", user_id=user_id)
    db_session.add(sub)
    db_session.flush()
    rec = _make_record(
        sub.id,
        provenance,
        time_complexity=time_complexity,
        loop_count=loop_count,
        cyclomatic=cyclomatic,
    )
    rec.id = f"res-{sub.id}"
    db_session.add(rec)
    db_session.commit()
    return sub.id


def test_api_history_compare_http_serialization_for_all_compatibility_statuses(
    client: TestClient, db_session: Session, dev_user_id: str
):
    # 1. LEGACY_QUALIFIED (one missing provenance, valid snapshot)
    legacy_id = _seed_record(
        db_session,
        "Legacy Snapshot",
        None,
        user_id=dev_user_id,
        time_complexity="O(n)",
        loop_count=1,
    )
    modern_id = _seed_record(
        db_session,
        "Modern",
        _make_provenance(),
        user_id=dev_user_id,
        time_complexity="O(n²)",
        loop_count=2,
    )

    legacy_resp = client.post(
        "/api/history/compare",
        json={"base_submission_id": legacy_id, "target_submission_id": modern_id},
    )
    assert legacy_resp.status_code == 200
    legacy_data = legacy_resp.json()
    assert legacy_data["schema_compatible"] is True
    assert legacy_data["base_provenance"] is None
    assert legacy_data["target_provenance"] is not None
    assert legacy_data["provenance_compatibility"]["status"] == "LEGACY_QUALIFIED"
    assert legacy_data["provenance_compatibility"]["fully_comparable"] is False
    assert legacy_data["headline"]["time_complexity"]["status"] == "CHANGED"
    assert legacy_data["statistics"]["loop_count"]["delta"] == 1.0

    # 2. QUALIFIED (cost-model major diff: cost unavailable, structural comparable)
    cost_v2_id = _seed_record(
        db_session,
        "Cost V2",
        _make_provenance(cost_model_revision="2.0.0"),
        user_id=dev_user_id,
        time_complexity="O(n log n)",
        loop_count=3,
        cyclomatic=4,
    )
    qual_resp = client.get(f"/api/history/compare?base_id={modern_id}&target_id={cost_v2_id}")
    assert qual_resp.status_code == 200
    qual_data = qual_resp.json()
    assert qual_data["schema_compatible"] is True
    assert qual_data["provenance_compatibility"]["status"] == "QUALIFIED"
    assert qual_data["provenance_compatibility"]["fully_comparable"] is False
    assert qual_data["provenance_compatibility"]["comparable_groups"] == [
        "code_statistics",
        "scope_metrics",
        "project_metrics",
    ]
    assert qual_data["provenance_compatibility"]["unavailable_groups"] == [
        "headline_complexity",
        "unresolved_inventory",
    ]
    assert qual_data["headline"]["time_complexity"]["status"] == "UNAVAILABLE"
    assert qual_data["statistics"]["loop_count"]["delta"] == 1.0
    assert qual_data["scope_metrics"][0]["cyclomatic_complexity"]["delta"] == 2.0

    # 3. INCOMPATIBLE (metrics schema major diff)
    metrics_v2_id = _seed_record(
        db_session,
        "Metrics V2",
        _make_provenance(metrics_schema_version="2.0.0"),
        user_id=dev_user_id,
        time_complexity="O(n)",
        loop_count=5,
    )
    incompat_resp = client.post(
        "/api/history/compare",
        json={"base_submission_id": modern_id, "target_submission_id": metrics_v2_id},
    )
    assert incompat_resp.status_code == 200
    incompat_data = incompat_resp.json()
    assert incompat_data["schema_compatible"] is False
    assert incompat_data["provenance_compatibility"]["status"] == "INCOMPATIBLE"
    assert incompat_data["provenance_compatibility"]["fully_comparable"] is False
    assert incompat_data["provenance_compatibility"]["unavailable_groups"] == list(ALL_METRIC_GROUPS)
    assert incompat_data["headline"]["time_complexity"]["status"] == "UNAVAILABLE"
    assert incompat_data["statistics"]["loop_count"]["status"] == "UNAVAILABLE"
    assert incompat_data["scope_metrics"][0]["status"] == "UNAVAILABLE"


def test_api_history_compare_exposes_provenance_compatibility(
    client: TestClient, db_session: Session, dev_user_id: str
):
    service = AnalysisService()
    res1 = service.analyze_code(
        AnalyzeRequest(code="def f(n):\n    for i in range(n):\n        pass\n", title="V1"),
        db=db_session,
        user_id=dev_user_id,
    )
    res2 = service.analyze_code(
        AnalyzeRequest(code="def f(n):\n    return n\n", title="V2"),
        db=db_session,
        user_id=dev_user_id,
    )

    resp = client.post(
        "/api/history/compare",
        json={
            "base_submission_id": res1.submission_id,
            "target_submission_id": res2.submission_id,
        },
    )
    assert resp.status_code == 200
    data = resp.json()

    assert data["schema_compatible"] is True
    assert data["base_provenance"] is not None
    assert data["target_provenance"] is not None
    compat = data["provenance_compatibility"]
    assert compat["status"] == "COMPARABLE"
    assert compat["fully_comparable"] is True
    assert compat["reasons"] == []
    assert compat["comparable_groups"] == list(ALL_METRIC_GROUPS)
    assert compat["affected_groups"] == []
    assert compat["unavailable_groups"] == []
