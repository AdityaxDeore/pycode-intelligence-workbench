from typing import Dict, Any, List, Optional, Tuple
from datetime import datetime

from app.models.models import AnalysisResult
from app.schemas.project import (
    HistoryComparisonResponse,
    HeadlineDiff,
    MetricDiff,
    ScopeMetricDiff,
)


class ComparisonService:
    """Computes auditable, deterministic metric comparisons between two historical analysis runs.

    Preserves missing historical metrics, incompatible schema versions, and null/unsupported
    states without coercing them to zero.
    """

    @classmethod
    def compare_records(
        cls, base_record: AnalysisResult, target_record: AnalysisResult
    ) -> HistoryComparisonResponse:
        base_sub = base_record.submission
        target_sub = target_record.submission

        base_snap = (
            getattr(base_record, "comparison_snapshot", None)
            or (base_record.statistics.get("comparison_snapshot") if isinstance(base_record.statistics, dict) else None)
            or {}
        )
        target_snap = (
            getattr(target_record, "comparison_snapshot", None)
            or (target_record.statistics.get("comparison_snapshot") if isinstance(target_record.statistics, dict) else None)
            or {}
        )

        base_is_legacy = not bool(base_snap)
        target_is_legacy = not bool(target_snap)

        base_version = base_snap.get("schema_version")
        target_version = target_snap.get("schema_version")

        # Determine schema compatibility: both modern with matching major version or legacy flags
        schema_compatible = True
        if base_version and target_version:
            base_major = base_version.split(".")[0]
            target_major = target_version.split(".")[0]
            if base_major != target_major:
                schema_compatible = False

        # 1. Headline diff
        headline = cls._compare_headline(base_record, target_record, base_snap, target_snap, base_is_legacy, target_is_legacy)

        # 2. Statistics diff
        statistics = cls._compare_statistics(base_record, target_record, base_snap, target_snap)

        # 3. Pattern diffs
        patterns_added, patterns_removed, patterns_retained = cls._compare_patterns(base_record, target_record, base_snap, target_snap)

        # 4. Unresolved costs diff
        unresolved_diff = cls._compare_unresolved(base_snap, target_snap)

        # 5. Scope-level metrics diff
        scope_diffs = cls._compare_scopes(base_snap, target_snap)

        # 6. Project metrics summary diff
        project_metrics = cls._compare_project_metrics(base_snap, target_snap)

        return HistoryComparisonResponse(
            base_id=base_record.submission_id or base_record.id,
            base_title=base_sub.title if base_sub else "Untitled Base",
            base_created_at=base_record.created_at,
            base_schema_version=base_version,
            base_is_legacy=base_is_legacy,
            target_id=target_record.submission_id or target_record.id,
            target_title=target_sub.title if target_sub else "Untitled Target",
            target_created_at=target_record.created_at,
            target_schema_version=target_version,
            target_is_legacy=target_is_legacy,
            schema_compatible=schema_compatible,
            headline=headline,
            statistics=statistics,
            patterns_added=patterns_added,
            patterns_removed=patterns_removed,
            patterns_retained=patterns_retained,
            unresolved_costs_diff=unresolved_diff,
            scope_metrics=scope_diffs,
            project_metrics=project_metrics,
        )

    @staticmethod
    def _diff_metric(b_val: Optional[Any], t_val: Optional[Any]) -> MetricDiff:
        if b_val is None and t_val is None:
            return MetricDiff(base_value=None, target_value=None, status="UNAVAILABLE", delta=None)

        if b_val is None or t_val is None:
            return MetricDiff(base_value=b_val, target_value=t_val, status="CHANGED", delta=None)

        # Both present: check numeric delta
        if isinstance(b_val, (int, float)) and isinstance(t_val, (int, float)) and not isinstance(b_val, bool) and not isinstance(t_val, bool):
            delta = round(float(t_val) - float(b_val), 4)
            status = "IDENTICAL" if b_val == t_val else "CHANGED"
            return MetricDiff(base_value=b_val, target_value=t_val, status=status, delta=delta)

        status = "IDENTICAL" if b_val == t_val else "CHANGED"
        return MetricDiff(base_value=b_val, target_value=t_val, status=status, delta=None)

    @classmethod
    def _compare_headline(
        cls,
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
        base_is_legacy: bool,
        target_is_legacy: bool,
    ) -> HeadlineDiff:
        base_hl = base_snap.get("headline", {})
        target_hl = target_snap.get("headline", {})

        b_time = base_hl.get("time_complexity") or base_record.time_complexity
        t_time = target_hl.get("time_complexity") or target_record.time_complexity

        b_tight = base_hl.get("tight_bound")
        t_tight = target_hl.get("tight_bound")

        b_space = base_hl.get("space_complexity") or base_record.space_complexity
        t_space = target_hl.get("space_complexity") or target_record.space_complexity

        b_conf = base_hl.get("confidence") or base_record.confidence
        t_conf = target_hl.get("confidence") or target_record.confidence

        b_status = base_hl.get("analysis_status") or ("LEGACY_RECORD" if base_is_legacy else "COMPLETE")
        t_status = target_hl.get("analysis_status") or ("LEGACY_RECORD" if target_is_legacy else "COMPLETE")

        b_complete = base_hl.get("analysis_complete")
        t_complete = target_hl.get("analysis_complete")

        return HeadlineDiff(
            time_complexity=cls._diff_metric(b_time, t_time),
            tight_bound=cls._diff_metric(b_tight, t_tight),
            space_complexity=cls._diff_metric(b_space, t_space),
            confidence=cls._diff_metric(b_conf, t_conf),
            analysis_status=cls._diff_metric(b_status, t_status),
            analysis_complete=cls._diff_metric(b_complete, t_complete),
        )

    @classmethod
    def _compare_statistics(
        cls,
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
    ) -> Dict[str, MetricDiff]:
        base_stats = base_snap.get("statistics") or base_record.statistics or {}
        target_stats = target_snap.get("statistics") or target_record.statistics or {}

        keys = sorted(set(base_stats.keys()) | set(target_stats.keys()))
        diff_dict: Dict[str, MetricDiff] = {}
        for k in keys:
            if k == "imported_modules":
                b_mods = base_stats.get(k, [])
                t_mods = target_stats.get(k, [])
                status = "IDENTICAL" if b_mods == t_mods else "CHANGED"
                diff_dict[k] = MetricDiff(base_value=b_mods, target_value=t_mods, status=status, delta=None)
            else:
                diff_dict[k] = cls._diff_metric(base_stats.get(k), target_stats.get(k))
        return diff_dict

    @staticmethod
    def _compare_patterns(
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
    ) -> Tuple[List[str], List[str], List[str]]:
        base_p = base_snap.get("detected_patterns") or base_record.detected_patterns or []
        target_p = target_snap.get("detected_patterns") or target_record.detected_patterns or []

        patterns_added = [p for p in target_p if p not in base_p]
        patterns_removed = [p for p in base_p if p not in target_p]
        patterns_retained = [p for p in target_p if p in base_p]
        return patterns_added, patterns_removed, patterns_retained

    @staticmethod
    def _compare_unresolved(
        base_snap: Dict[str, Any], target_snap: Dict[str, Any]
    ) -> Dict[str, Any]:
        b_unres = base_snap.get("unresolved_costs", [])
        t_unres = target_snap.get("unresolved_costs", [])
        b_ops = [u.get("operation", "") for u in b_unres if isinstance(u, dict)]
        t_ops = [u.get("operation", "") for u in t_unres if isinstance(u, dict)]
        return {
            "base_count": len(b_unres),
            "target_count": len(t_unres),
            "delta": len(t_unres) - len(b_unres),
            "base_operations": b_ops,
            "target_operations": t_ops,
            "status": "IDENTICAL" if b_ops == t_ops else "CHANGED",
        }

    @classmethod
    def _compare_scopes(
        cls, base_snap: Dict[str, Any], target_snap: Dict[str, Any]
    ) -> List[ScopeMetricDiff]:
        base_scopes: List[Dict[str, Any]] = base_snap.get("scope_metrics", [])
        target_scopes: List[Dict[str, Any]] = target_snap.get("scope_metrics", [])

        if not base_scopes and not target_scopes:
            return []

        def _scope_key(s: Dict[str, Any]) -> str:
            stype = s.get("scope_type", "function")
            sname = s.get("name", "<anonymous>")
            return f"{stype}:{sname}"

        base_map: Dict[str, Dict[str, Any]] = {_scope_key(s): s for s in base_scopes}
        target_map: Dict[str, Dict[str, Any]] = {_scope_key(s): s for s in target_scopes}

        all_keys = sorted(set(base_map.keys()) | set(target_map.keys()))
        diff_list: List[ScopeMetricDiff] = []

        for key in all_keys:
            b_s = base_map.get(key)
            t_s = target_map.get(key)

            if b_s and t_s:
                # Scope exists in both: compare metrics
                b_cyc = b_s.get("cyclomatic", {}).get("cyclomatic_complexity")
                t_cyc = t_s.get("cyclomatic", {}).get("cyclomatic_complexity")

                b_vol = b_s.get("halstead", {}).get("volume")
                t_vol = t_s.get("halstead", {}).get("volume")

                b_eff = b_s.get("halstead", {}).get("effort")
                t_eff = t_s.get("halstead", {}).get("effort")

                b_depth = b_s.get("structural", {}).get("ast_depth")
                t_depth = t_s.get("structural", {}).get("ast_depth")

                b_nest = b_s.get("structural", {}).get("control_nesting_depth")
                t_nest = t_s.get("structural", {}).get("control_nesting_depth")

                cyc_diff = cls._diff_metric(b_cyc, t_cyc)
                vol_diff = cls._diff_metric(b_vol, t_vol)
                eff_diff = cls._diff_metric(b_eff, t_eff)
                depth_diff = cls._diff_metric(b_depth, t_depth)
                nest_diff = cls._diff_metric(b_nest, t_nest)
                line_diff = cls._diff_metric(b_s.get("lineno"), t_s.get("lineno"))

                has_changes = any(
                    d.status == "CHANGED"
                    for d in (cyc_diff, vol_diff, eff_diff, depth_diff, nest_diff, line_diff)
                )
                scope_status = "CHANGED" if has_changes else "IDENTICAL"

                diff_list.append(
                    ScopeMetricDiff(
                        canonical_id=t_s.get("scope_id", key),
                        scope_name=t_s.get("name", key.split(":")[-1]),
                        scope_type=t_s.get("scope_type", key.split(":")[0]),
                        status=scope_status,
                        line_number=line_diff,
                        cyclomatic_complexity=cyc_diff,
                        halstead_volume=vol_diff,
                        halstead_effort=eff_diff,
                        ast_depth=depth_diff,
                        control_nesting_depth=nest_diff,
                    )
                )

            elif b_s and not t_s:
                # Scope removed in target
                b_cyc = b_s.get("cyclomatic", {}).get("cyclomatic_complexity")
                b_vol = b_s.get("halstead", {}).get("volume")
                b_eff = b_s.get("halstead", {}).get("effort")
                b_depth = b_s.get("structural", {}).get("ast_depth")
                b_nest = b_s.get("structural", {}).get("control_nesting_depth")

                diff_list.append(
                    ScopeMetricDiff(
                        canonical_id=b_s.get("scope_id", key),
                        scope_name=b_s.get("name", key.split(":")[-1]),
                        scope_type=b_s.get("scope_type", key.split(":")[0]),
                        status="REMOVED",
                        line_number=cls._diff_metric(b_s.get("lineno"), None),
                        cyclomatic_complexity=cls._diff_metric(b_cyc, None),
                        halstead_volume=cls._diff_metric(b_vol, None),
                        halstead_effort=cls._diff_metric(b_eff, None),
                        ast_depth=cls._diff_metric(b_depth, None),
                        control_nesting_depth=cls._diff_metric(b_nest, None),
                    )
                )

            elif t_s and not b_s:
                # Scope added in target
                t_cyc = t_s.get("cyclomatic", {}).get("cyclomatic_complexity")
                t_vol = t_s.get("halstead", {}).get("volume")
                t_eff = t_s.get("halstead", {}).get("effort")
                t_depth = t_s.get("structural", {}).get("ast_depth")
                t_nest = t_s.get("structural", {}).get("control_nesting_depth")

                diff_list.append(
                    ScopeMetricDiff(
                        canonical_id=t_s.get("scope_id", key),
                        scope_name=t_s.get("name", key.split(":")[-1]),
                        scope_type=t_s.get("scope_type", key.split(":")[0]),
                        status="ADDED",
                        line_number=cls._diff_metric(None, t_s.get("lineno")),
                        cyclomatic_complexity=cls._diff_metric(None, t_cyc),
                        halstead_volume=cls._diff_metric(None, t_vol),
                        halstead_effort=cls._diff_metric(None, t_eff),
                        ast_depth=cls._diff_metric(None, t_depth),
                        control_nesting_depth=cls._diff_metric(None, t_nest),
                    )
                )

        return diff_list

    @classmethod
    def _compare_project_metrics(
        cls, base_snap: Dict[str, Any], target_snap: Dict[str, Any]
    ) -> Optional[Dict[str, MetricDiff]]:
        base_pm = base_snap.get("project_metrics")
        target_pm = target_snap.get("project_metrics")

        if not base_pm and not target_pm:
            return None

        # If one has project_metrics and one doesn't, mark fields as UNAVAILABLE or CHANGED
        b_dict = base_pm if isinstance(base_pm, dict) else {}
        t_dict = target_pm if isinstance(target_pm, dict) else {}

        metric_fields = [
            "total_scopes",
            "procedural_scopes",
            "average_cyclomatic_complexity",
            "average_halstead_volume",
            "average_halstead_effort",
            "average_ast_depth",
            "average_control_nesting_depth",
        ]

        pm_diffs: Dict[str, MetricDiff] = {}
        for f in metric_fields:
            pm_diffs[f] = cls._diff_metric(b_dict.get(f), t_dict.get(f))
        return pm_diffs
