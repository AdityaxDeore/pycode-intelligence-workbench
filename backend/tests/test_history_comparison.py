import pytest
from datetime import datetime, timezone
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from app.models.models import CodeSubmission, AnalysisResult
from app.services.comparison_service import ComparisonService
from app.schemas.project import HistoryCompareRequest, HistoryComparisonResponse
from app.services.analysis_service import AnalysisService
from app.schemas.analysis import AnalyzeRequest


def test_comparison_snapshot_persisted_by_analysis_service(client: TestClient, db_session: Session):
    """Verifies that AnalysisService persists comparison_snapshot in AnalysisResult when db is active."""
    service = AnalysisService()
    req = AnalyzeRequest(
        code="""def compute_sum(arr):
    total = 0
    for x in arr:
        total += x
    return total
""",
        title="Sum Calculator"
    )
    res = service.analyze_code(req, db=db_session)
    assert res.submission_id is not None

    record = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res.submission_id).first()
    assert record is not None
    assert record.comparison_snapshot is not None
    snap = record.comparison_snapshot
    assert snap.get("schema_version") == "1.0.0"
    assert snap["headline"]["time_complexity"] == "O(n)"
    assert "scope_metrics" in snap
    assert len(snap["scope_metrics"]) >= 1


def test_compare_identical_records(client: TestClient, db_session: Session):
    """Verifies comparison of two identical analysis runs:

    headline and statistics are IDENTICAL, deltas are 0.0.
    """
    service = AnalysisService()
    code = """def square_all(nums):
    result = []
    for x in nums:
        result.append(x * x)
    return result
"""
    res1 = service.analyze_code(AnalyzeRequest(code=code, title="Square V1"), db=db_session)
    res2 = service.analyze_code(AnalyzeRequest(code=code, title="Square V2"), db=db_session)

    rec1 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res1.submission_id).first()
    rec2 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res2.submission_id).first()

    diff: HistoryComparisonResponse = ComparisonService.compare_records(rec1, rec2)

    assert diff.headline.time_complexity.status == "IDENTICAL"
    assert diff.headline.time_complexity.base_value == diff.headline.time_complexity.target_value
    assert diff.headline.space_complexity.status == "IDENTICAL"

    # Statistics delta should be 0.0
    for stat_name, stat_diff in diff.statistics.items():
        if stat_diff.delta is not None:
            assert stat_diff.delta == 0.0, f"Expected 0 delta for {stat_name}, got {stat_diff.delta}"

    # Scope metrics: identical scope
    assert len(diff.scope_metrics) >= 1
    for s_diff in diff.scope_metrics:
        assert s_diff.status == "IDENTICAL"
        assert s_diff.cyclomatic_complexity.delta == 0.0


def test_compare_changed_source_complexity_diff(client: TestClient, db_session: Session):
    """Verifies comparison between an O(n²) quadratic loop and an optimized O(n) loop."""
    service = AnalysisService()

    code_v1 = """def has_duplicate(arr):
    for i in range(len(arr)):
        for j in range(i + 1, len(arr)):
            if arr[i] == arr[j]:
                return True
    return False
"""
    code_v2 = """def has_duplicate(arr):
    seen = set()
    for x in arr:
        if x in seen:
            return True
        seen.add(x)
    return False
"""
    res1 = service.analyze_code(AnalyzeRequest(code=code_v1, title="Dup V1 Quadratic"), db=db_session)
    res2 = service.analyze_code(AnalyzeRequest(code=code_v2, title="Dup V2 Linear"), db=db_session)

    rec1 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res1.submission_id).first()
    rec2 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res2.submission_id).first()

    diff: HistoryComparisonResponse = ComparisonService.compare_records(rec1, rec2)

    assert diff.headline.time_complexity.status == "CHANGED"
    assert diff.headline.time_complexity.base_value == "O(n²)"
    assert diff.headline.time_complexity.target_value == "O(n)"

    # Loop count dropped from 2 to 1
    loop_stat = diff.statistics.get("loop_count")
    assert loop_stat is not None
    assert loop_stat.status == "CHANGED"
    assert loop_stat.base_value == 2
    assert loop_stat.target_value == 1
    assert loop_stat.delta == -1.0


def test_compare_added_and_removed_functions(client: TestClient, db_session: Session):
    """Verifies scope matching correctly tags added and removed procedural functions."""
    service = AnalysisService()

    code_v1 = """def alpha():
    return 1

def beta():
    return 2
"""
    code_v2 = """def beta():
    return 20

def gamma():
    return 30
"""
    res1 = service.analyze_code(AnalyzeRequest(code=code_v1, title="Base Functions"), db=db_session)
    res2 = service.analyze_code(AnalyzeRequest(code=code_v2, title="Target Functions"), db=db_session)

    rec1 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res1.submission_id).first()
    rec2 = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == res2.submission_id).first()

    diff: HistoryComparisonResponse = ComparisonService.compare_records(rec1, rec2)

    scope_names_by_status = {s.scope_name: s.status for s in diff.scope_metrics}

    assert scope_names_by_status.get("alpha") == "REMOVED"
    assert scope_names_by_status.get("gamma") == "ADDED"
    assert scope_names_by_status.get("beta") in ("IDENTICAL", "CHANGED")


def test_compare_legacy_records_without_snapshot(client: TestClient, db_session: Session):
    """Verifies that legacy records (comparison_snapshot is None) are compared gracefully

    preserving null and unavailable states without coercing missing values to 0.
    """
    sub = CodeSubmission(
        title="Legacy Snippet",
        code="def legacy_calc(x):\n    return x + 1\n",
    )
    db_session.add(sub)
    db_session.flush()

    legacy_res = AnalysisResult(
        submission_id=sub.id,
        time_complexity="O(1)",
        space_complexity="O(1)",
        confidence="HIGH",
        complexity_reasoning="Legacy constant calculation.",
        statistics={"function_count": 1, "loop_count": 0, "operation_count": 1},
        structure={"nodes": [], "edges": []},
        graph_data={"active_complexity": "O(1)", "growth_points": []},
        detected_patterns=["Constant scalar operations"],
        optimization_suggestions=[],
        comparison_snapshot=None,  # Legacy record without snapshot
    )
    db_session.add(legacy_res)
    db_session.commit()

    service = AnalysisService()
    modern_res = service.analyze_code(
        AnalyzeRequest(code="def modern_calc(x):\n    return x + 2\n", title="Modern Snippet"),
        db=db_session
    )
    modern_rec = db_session.query(AnalysisResult).filter(AnalysisResult.submission_id == modern_res.submission_id).first()

    diff: HistoryComparisonResponse = ComparisonService.compare_records(legacy_res, modern_rec)

    assert diff.base_is_legacy is True
    assert diff.target_is_legacy is False
    assert diff.base_schema_version is None
    assert diff.target_schema_version == "1.0.0"

    # Headline time and space are still compared from legacy columns
    assert diff.headline.time_complexity.status == "IDENTICAL"
    assert diff.headline.time_complexity.base_value == "O(1)"
    assert diff.headline.space_complexity.status == "IDENTICAL"

    # Missing tight_bound in legacy is UNAVAILABLE, NOT coerced to 0 or arbitrary string
    assert diff.headline.tight_bound.base_value is None
    assert diff.headline.tight_bound.status in ("CHANGED", "UNAVAILABLE")

    # Scope metrics are empty or have unavailable base metrics without throwing exceptions
    assert diff.disclaimer != ""


def test_api_history_compare_endpoints(client: TestClient, db_session: Session):
    """Verifies both POST /api/history/compare and GET /api/history/compare HTTP endpoints."""
    service = AnalysisService()
    res1 = service.analyze_code(AnalyzeRequest(code="def a(): pass\n", title="First"), db=db_session)
    res2 = service.analyze_code(AnalyzeRequest(code="def b(): pass\n", title="Second"), db=db_session)

    # 1. POST endpoint
    payload = {
        "base_submission_id": res1.submission_id,
        "target_submission_id": res2.submission_id,
    }
    post_resp = client.post("/api/history/compare", json=payload)
    assert post_resp.status_code == 200
    post_data = post_resp.json()
    assert post_data["base_id"] == res1.submission_id
    assert post_data["target_id"] == res2.submission_id
    assert "headline" in post_data
    assert "statistics" in post_data
    assert "disclaimer" in post_data

    # 2. GET endpoint
    get_resp = client.get(f"/api/history/compare?base_id={res1.submission_id}&target_id={res2.submission_id}")
    assert get_resp.status_code == 200
    get_data = get_resp.json()
    assert get_data["base_id"] == res1.submission_id
    assert get_data["target_id"] == res2.submission_id

    # 3. 404 for missing ID
    missing_resp = client.post(
        "/api/history/compare",
        json={"base_submission_id": "non-existent-id-12345", "target_submission_id": res2.submission_id}
    )
    assert missing_resp.status_code == 404
