from typing import Dict, Any, List, Optional, Tuple, Callable
from datetime import datetime

from app.models.models import AnalysisResult
from app.schemas.project import (
    HistoryComparisonResponse,
    HeadlineDiff,
    MetricDiff,
    ScopeMetricDiff,
    UnresolvedInventoryDiff,
)


class ComparisonService:
    """Computes auditable, deterministic metric comparisons between two historical analysis runs.

    Preserves missing historical metrics, incompatible schema versions, and null/unsupported
    states without coercing them to zero or fabricating code changes.
    """

    @classmethod
    def compare_records(
        cls, base_record: AnalysisResult, target_record: AnalysisResult
    ) -> HistoryComparisonResponse:
        base_sub = base_record.submission
        target_sub = target_record.submission

        base_snap = base_record.comparison_snapshot or {}
        target_snap = target_record.comparison_snapshot or {}

        base_is_legacy = base_record.comparison_snapshot is None
        target_is_legacy = target_record.comparison_snapshot is None

        base_version = base_snap.get("schema_version")
        target_version = target_snap.get("schema_version")

        # Determine schema compatibility: both modern with matching major version or legacy flags
        schema_compatible = True
        if base_version and target_version:
            base_major = base_version.split(".")[0]
            target_major = target_version.split(".")[0]
            if base_major != target_major:
                schema_compatible = False

        # 1. Headline diff (including auxiliary space and recurrence)
        headline = cls._compare_headline(
            base_record, target_record, base_snap, target_snap, base_is_legacy, target_is_legacy, schema_compatible
        )

        # 2. Statistics diff
        statistics = cls._compare_statistics(
            base_record, target_record, base_snap, target_snap, schema_compatible
        )

        # 3. Pattern diffs
        patterns_added, patterns_removed, patterns_retained = cls._compare_patterns(
            base_record, target_record, base_snap, target_snap, schema_compatible
        )

        # 4. Unresolved costs diff
        unresolved_costs_diff = cls._compare_unresolved_inventory(
            base_snap,
            target_snap,
            inventory_key="unresolved_costs",
            item_key_fn=lambda u: f"{u.get('operation')}:{u.get('context')}:{u.get('line')}",
            schema_compatible=schema_compatible,
        )

        # 5. Unresolved calls diff
        unresolved_calls_diff = cls._compare_unresolved_inventory(
            base_snap,
            target_snap,
            inventory_key="unresolved_calls",
            item_key_fn=lambda c: f"{c.get('callee_name')}:{c.get('caller_id')}:{c.get('lineno')}",
            schema_compatible=schema_compatible,
        )

        # 6. Scope-level metrics diff (canonical scope_id matching and legacy safety)
        scope_diffs = cls._compare_scopes(base_snap, target_snap, schema_compatible)

        # 7. Project metrics summary diff
        project_metrics = cls._compare_project_metrics(base_snap, target_snap, schema_compatible)

        now = datetime.now()
        return HistoryComparisonResponse(
            base_id=base_record.submission_id or base_record.id or "unknown-base",
            base_title=base_sub.title if base_sub else "Untitled Base",
            base_created_at=base_record.created_at or now,
            base_schema_version=base_version,
            base_is_legacy=base_is_legacy,
            target_id=target_record.submission_id or target_record.id or "unknown-target",
            target_title=target_sub.title if target_sub else "Untitled Target",
            target_created_at=target_record.created_at or now,
            target_schema_version=target_version,
            target_is_legacy=target_is_legacy,
            schema_compatible=schema_compatible,
            headline=headline,
            statistics=statistics,
            patterns_added=patterns_added,
            patterns_removed=patterns_removed,
            patterns_retained=patterns_retained,
            unresolved_costs_diff=unresolved_costs_diff,
            unresolved_calls_diff=unresolved_calls_diff,
            scope_metrics=scope_diffs,
            project_metrics=project_metrics,
        )

    @classmethod
    def _diff_metric(
        cls,
        b_val: Optional[Any],
        t_val: Optional[Any],
        schema_compatible: bool = True,
    ) -> MetricDiff:
        if not schema_compatible:
            return MetricDiff(
                base_value=b_val,
                target_value=t_val,
                status="UNAVAILABLE",
                delta=None,
                percentage_change=None,
            )

        if b_val is None or t_val is None:
            return MetricDiff(
                base_value=b_val,
                target_value=t_val,
                status="UNAVAILABLE",
                delta=None,
                percentage_change=None,
            )

        # Both present: check numeric delta & percentage change
        if (
            isinstance(b_val, (int, float))
            and isinstance(t_val, (int, float))
            and not isinstance(b_val, bool)
            and not isinstance(t_val, bool)
        ):
            delta = round(float(t_val) - float(b_val), 4)
            pct: Optional[float] = None
            if float(b_val) == 0.0:
                pct = 0.0 if float(t_val) == 0.0 else None
            else:
                pct = round(((float(t_val) - float(b_val)) / abs(float(b_val))) * 100.0, 2)

            status = "IDENTICAL" if b_val == t_val else "CHANGED"
            return MetricDiff(
                base_value=b_val,
                target_value=t_val,
                status=status,
                delta=delta,
                percentage_change=pct,
            )

        status = "IDENTICAL" if b_val == t_val else "CHANGED"
        return MetricDiff(
            base_value=b_val,
            target_value=t_val,
            status=status,
            delta=None,
            percentage_change=None,
        )

    @classmethod
    def _compare_headline(
        cls,
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
        base_is_legacy: bool,
        target_is_legacy: bool,
        schema_compatible: bool,
    ) -> HeadlineDiff:
        base_hl = base_snap.get("headline", {})
        target_hl = target_snap.get("headline", {})

        b_time = base_hl.get("time_complexity") or base_record.time_complexity
        t_time = target_hl.get("time_complexity") or target_record.time_complexity

        b_tight = base_hl.get("tight_bound")
        t_tight = target_hl.get("tight_bound")

        b_space = base_hl.get("space_complexity") or base_record.space_complexity
        t_space = target_hl.get("space_complexity") or target_record.space_complexity

        # Auxiliary space
        b_aux = (base_snap.get("space_breakdown") or {}).get("auxiliary")
        t_aux = (target_snap.get("space_breakdown") or {}).get("auxiliary")

        b_conf = base_hl.get("confidence") or base_record.confidence
        t_conf = target_hl.get("confidence") or target_record.confidence

        b_status = base_hl.get("analysis_status") or ("LEGACY_RECORD" if base_is_legacy else "COMPLETE")
        t_status = target_hl.get("analysis_status") or ("LEGACY_RECORD" if target_is_legacy else "COMPLETE")

        b_complete = base_hl.get("analysis_complete")
        t_complete = target_hl.get("analysis_complete")

        # Recurrence relation
        b_rec = base_snap.get("recurrence")
        t_rec = target_snap.get("recurrence")
        b_expr = b_rec.get("expression") if b_rec and b_rec.get("present") else ("None" if b_rec is not None else None)
        t_expr = t_rec.get("expression") if t_rec and t_rec.get("present") else ("None" if t_rec is not None else None)

        return HeadlineDiff(
            time_complexity=cls._diff_metric(b_time, t_time, schema_compatible),
            tight_bound=cls._diff_metric(b_tight, t_tight, schema_compatible),
            space_complexity=cls._diff_metric(b_space, t_space, schema_compatible),
            auxiliary_space=cls._diff_metric(b_aux, t_aux, schema_compatible),
            confidence=cls._diff_metric(b_conf, t_conf, schema_compatible),
            analysis_status=cls._diff_metric(b_status, t_status, schema_compatible),
            analysis_complete=cls._diff_metric(b_complete, t_complete, schema_compatible),
            recurrence=cls._diff_metric(b_expr, t_expr, schema_compatible),
        )

    @classmethod
    def _compare_statistics(
        cls,
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
        schema_compatible: bool,
    ) -> Dict[str, MetricDiff]:
        base_stats = base_snap.get("statistics") or base_record.statistics or {}
        target_stats = target_snap.get("statistics") or target_record.statistics or {}

        keys = sorted(set(base_stats.keys()) | set(target_stats.keys()))
        diff_dict: Dict[str, MetricDiff] = {}
        for k in keys:
            if not schema_compatible:
                diff_dict[k] = MetricDiff(
                    base_value=base_stats.get(k),
                    target_value=target_stats.get(k),
                    status="UNAVAILABLE",
                    delta=None,
                    percentage_change=None,
                )
            elif k == "imported_modules":
                b_mods = base_stats.get(k)
                t_mods = target_stats.get(k)
                if b_mods is None or t_mods is None:
                    diff_dict[k] = MetricDiff(base_value=b_mods, target_value=t_mods, status="UNAVAILABLE", delta=None)
                else:
                    status = "IDENTICAL" if b_mods == t_mods else "CHANGED"
                    diff_dict[k] = MetricDiff(base_value=b_mods, target_value=t_mods, status=status, delta=None)
            else:
                diff_dict[k] = cls._diff_metric(base_stats.get(k), target_stats.get(k), schema_compatible)
        return diff_dict

    @staticmethod
    def _compare_patterns(
        base_record: AnalysisResult,
        target_record: AnalysisResult,
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
        schema_compatible: bool,
    ) -> Tuple[List[str], List[str], List[str]]:
        if not schema_compatible:
            return [], [], []

        base_p = base_snap.get("detected_patterns") or base_record.detected_patterns or []
        target_p = target_snap.get("detected_patterns") or target_record.detected_patterns or []

        patterns_added = [p for p in target_p if p not in base_p]
        patterns_removed = [p for p in base_p if p not in target_p]
        patterns_retained = [p for p in target_p if p in base_p]
        return patterns_added, patterns_removed, patterns_retained

    @staticmethod
    def _compare_unresolved_inventory(
        base_snap: Dict[str, Any],
        target_snap: Dict[str, Any],
        inventory_key: str,
        item_key_fn: Callable[[Dict[str, Any]], str],
        schema_compatible: bool,
    ) -> UnresolvedInventoryDiff:
        b_items = base_snap.get(inventory_key)
        t_items = target_snap.get(inventory_key)

        # Distinguish missing inventory from empty inventory
        if not schema_compatible or b_items is None or t_items is None:
            return UnresolvedInventoryDiff(
                base_count=len(b_items) if isinstance(b_items, list) else None,
                target_count=len(t_items) if isinstance(t_items, list) else None,
                delta=None,
                status="UNAVAILABLE",
                added=[],
                removed=[],
                retained=[],
            )

        b_map = {item_key_fn(item): item for item in b_items if isinstance(item, dict)}
        t_map = {item_key_fn(item): item for item in t_items if isinstance(item, dict)}

        added = [item for k, item in t_map.items() if k not in b_map]
        removed = [item for k, item in b_map.items() if k not in t_map]
        retained = [item for k, item in t_map.items() if k in b_map]

        delta = len(t_items) - len(b_items)
        status = "IDENTICAL" if len(added) == 0 and len(removed) == 0 else "CHANGED"

        return UnresolvedInventoryDiff(
            base_count=len(b_items),
            target_count=len(t_items),
            delta=delta,
            status=status,
            added=added,
            removed=removed,
            retained=retained,
        )

    @classmethod
    def _compare_scopes(
        cls, base_snap: Dict[str, Any], target_snap: Dict[str, Any], schema_compatible: bool
    ) -> List[ScopeMetricDiff]:
        base_scopes: Optional[List[Dict[str, Any]]] = base_snap.get("scope_metrics")
        target_scopes: Optional[List[Dict[str, Any]]] = target_snap.get("scope_metrics")

        if base_scopes is None and target_scopes is None:
            return []

        def _scope_key(s: Dict[str, Any]) -> str:
            # Canonical scope matching: prefer scope_id to avoid colliding scopes with same name/type.
            # Strips line offset (@lineno) so edited functions match the same logical scope across revisions
            # while preserving the full qualified parent hierarchy (e.g. ClassA.check vs ClassB.check).
            sid = s.get("scope_id")
            stype = s.get("scope_type", "function")
            if sid:
                base_sid = str(sid).rsplit("@", 1)[0]
                return f"{stype}:{base_sid}"
            sname = s.get("name", "<anonymous>")
            return f"{stype}:{sname}"

        # If schemas are incompatible or either side is missing its inventory, do NOT report false ADDED/REMOVED
        if not schema_compatible or base_scopes is None or target_scopes is None:
            active_scopes = target_scopes if target_scopes is not None else (base_scopes or [])
            unavailable_diffs: List[ScopeMetricDiff] = []
            for s in active_scopes:
                key = _scope_key(s)
                unavailable_diffs.append(
                    ScopeMetricDiff(
                        canonical_id=s.get("scope_id", key),
                        scope_name=s.get("name", key.split(":")[-1]),
                        scope_type=s.get("scope_type", key.split(":")[0]),
                        status="UNAVAILABLE",
                        line_number=cls._diff_metric(None, s.get("lineno"), schema_compatible=False),
                        cyclomatic_complexity=cls._diff_metric(None, None, schema_compatible=False),
                        halstead_volume=cls._diff_metric(None, None, schema_compatible=False),
                        halstead_effort=cls._diff_metric(None, None, schema_compatible=False),
                        ast_depth=cls._diff_metric(None, None, schema_compatible=False),
                        control_nesting_depth=cls._diff_metric(None, None, schema_compatible=False),
                    )
                )
            return unavailable_diffs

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

                cyc_diff = cls._diff_metric(b_cyc, t_cyc, schema_compatible)
                vol_diff = cls._diff_metric(b_vol, t_vol, schema_compatible)
                eff_diff = cls._diff_metric(b_eff, t_eff, schema_compatible)
                depth_diff = cls._diff_metric(b_depth, t_depth, schema_compatible)
                nest_diff = cls._diff_metric(b_nest, t_nest, schema_compatible)
                line_diff = cls._diff_metric(b_s.get("lineno"), t_s.get("lineno"), schema_compatible)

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
                        line_number=cls._diff_metric(b_s.get("lineno"), None, schema_compatible),
                        cyclomatic_complexity=cls._diff_metric(b_cyc, None, schema_compatible),
                        halstead_volume=cls._diff_metric(b_vol, None, schema_compatible),
                        halstead_effort=cls._diff_metric(b_eff, None, schema_compatible),
                        ast_depth=cls._diff_metric(b_depth, None, schema_compatible),
                        control_nesting_depth=cls._diff_metric(b_nest, None, schema_compatible),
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
                        line_number=cls._diff_metric(None, t_s.get("lineno"), schema_compatible),
                        cyclomatic_complexity=cls._diff_metric(None, t_cyc, schema_compatible),
                        halstead_volume=cls._diff_metric(None, t_vol, schema_compatible),
                        halstead_effort=cls._diff_metric(None, t_eff, schema_compatible),
                        ast_depth=cls._diff_metric(None, t_depth, schema_compatible),
                        control_nesting_depth=cls._diff_metric(None, t_nest, schema_compatible),
                    )
                )

        return diff_list

    @classmethod
    def _compare_project_metrics(
        cls, base_snap: Dict[str, Any], target_snap: Dict[str, Any], schema_compatible: bool
    ) -> Optional[Dict[str, MetricDiff]]:
        base_pm = base_snap.get("project_metrics")
        target_pm = target_snap.get("project_metrics")

        if base_pm is None and target_pm is None:
            return None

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
            if not schema_compatible or base_pm is None or target_pm is None:
                pm_diffs[f] = MetricDiff(
                    base_value=b_dict.get(f),
                    target_value=t_dict.get(f),
                    status="UNAVAILABLE",
                    delta=None,
                    percentage_change=None,
                )
            else:
                pm_diffs[f] = cls._diff_metric(b_dict.get(f), t_dict.get(f), schema_compatible)
        return pm_diffs
