from typing import Dict, Any, List, Optional, Tuple, Callable
from collections import defaultdict
from datetime import datetime
import re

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

    @staticmethod
    def _exact_scope_key(s: Dict[str, Any]) -> str:
        """Deterministic exact key preserving scope type and complete canonical scope ID."""
        stype = s.get("scope_type", "function")
        sid = s.get("scope_id")
        if sid:
            return f"{stype}:{sid}"
        sname = s.get("name", "<anonymous>")
        slineno = s.get("lineno")
        return f"{stype}:{sname}@{slineno}"

    @staticmethod
    def _normalized_scope_key(s: Dict[str, Any]) -> str:
        """Derives a normalized logical identity by stripping only a terminal numeric line suffix (@\\d+$).

        Preserves the entire qualified parent hierarchy (e.g. ClassA.check vs ClassB.check)
        and scope_type.
        """
        stype = s.get("scope_type", "function")
        sid = s.get("scope_id")
        if sid:
            base_sid = re.sub(r"@\d+$", "", str(sid))
            return f"{stype}:{base_sid}"
        sname = s.get("name", "<anonymous>")
        return f"{stype}:{sname}"

    @classmethod
    def _create_matched_scope_diff(
        cls, b_s: Dict[str, Any], t_s: Dict[str, Any], schema_compatible: bool
    ) -> ScopeMetricDiff:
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

        return ScopeMetricDiff(
            canonical_id=t_s.get("scope_id") or b_s.get("scope_id", ""),
            scope_name=t_s.get("name") or b_s.get("name", "<anonymous>"),
            scope_type=t_s.get("scope_type") or b_s.get("scope_type", "function"),
            status=scope_status,
            line_number=line_diff,
            cyclomatic_complexity=cyc_diff,
            halstead_volume=vol_diff,
            halstead_effort=eff_diff,
            ast_depth=depth_diff,
            control_nesting_depth=nest_diff,
        )

    @classmethod
    def _create_removed_scope_diff(
        cls, b_s: Dict[str, Any], schema_compatible: bool
    ) -> ScopeMetricDiff:
        b_cyc = b_s.get("cyclomatic", {}).get("cyclomatic_complexity")
        b_vol = b_s.get("halstead", {}).get("volume")
        b_eff = b_s.get("halstead", {}).get("effort")
        b_depth = b_s.get("structural", {}).get("ast_depth")
        b_nest = b_s.get("structural", {}).get("control_nesting_depth")

        return ScopeMetricDiff(
            canonical_id=b_s.get("scope_id", ""),
            scope_name=b_s.get("name", "<anonymous>"),
            scope_type=b_s.get("scope_type", "function"),
            status="REMOVED",
            line_number=cls._diff_metric(b_s.get("lineno"), None, schema_compatible),
            cyclomatic_complexity=cls._diff_metric(b_cyc, None, schema_compatible),
            halstead_volume=cls._diff_metric(b_vol, None, schema_compatible),
            halstead_effort=cls._diff_metric(b_eff, None, schema_compatible),
            ast_depth=cls._diff_metric(b_depth, None, schema_compatible),
            control_nesting_depth=cls._diff_metric(b_nest, None, schema_compatible),
        )

    @classmethod
    def _create_added_scope_diff(
        cls, t_s: Dict[str, Any], schema_compatible: bool
    ) -> ScopeMetricDiff:
        t_cyc = t_s.get("cyclomatic", {}).get("cyclomatic_complexity")
        t_vol = t_s.get("halstead", {}).get("volume")
        t_eff = t_s.get("halstead", {}).get("effort")
        t_depth = t_s.get("structural", {}).get("ast_depth")
        t_nest = t_s.get("structural", {}).get("control_nesting_depth")

        return ScopeMetricDiff(
            canonical_id=t_s.get("scope_id", ""),
            scope_name=t_s.get("name", "<anonymous>"),
            scope_type=t_s.get("scope_type", "function"),
            status="ADDED",
            line_number=cls._diff_metric(None, t_s.get("lineno"), schema_compatible),
            cyclomatic_complexity=cls._diff_metric(None, t_cyc, schema_compatible),
            halstead_volume=cls._diff_metric(None, t_vol, schema_compatible),
            halstead_effort=cls._diff_metric(None, t_eff, schema_compatible),
            ast_depth=cls._diff_metric(None, t_depth, schema_compatible),
            control_nesting_depth=cls._diff_metric(None, t_nest, schema_compatible),
        )

    @classmethod
    def _create_unavailable_scope_diff(
        cls, s: Dict[str, Any], is_target: bool
    ) -> ScopeMetricDiff:
        cyc_val = s.get("cyclomatic", {}).get("cyclomatic_complexity")
        vol_val = s.get("halstead", {}).get("volume")
        eff_val = s.get("halstead", {}).get("effort")
        depth_val = s.get("structural", {}).get("ast_depth")
        nest_val = s.get("structural", {}).get("control_nesting_depth")
        line_val = s.get("lineno")

        b_line, t_line = (None, line_val) if is_target else (line_val, None)
        b_cyc, t_cyc = (None, cyc_val) if is_target else (cyc_val, None)
        b_vol, t_vol = (None, vol_val) if is_target else (vol_val, None)
        b_eff, t_eff = (None, eff_val) if is_target else (eff_val, None)
        b_depth, t_depth = (None, depth_val) if is_target else (depth_val, None)
        b_nest, t_nest = (None, nest_val) if is_target else (nest_val, None)

        return ScopeMetricDiff(
            canonical_id=s.get("scope_id", ""),
            scope_name=s.get("name", "<anonymous>"),
            scope_type=s.get("scope_type", "function"),
            status="UNAVAILABLE",
            line_number=MetricDiff(base_value=b_line, target_value=t_line, status="UNAVAILABLE"),
            cyclomatic_complexity=MetricDiff(base_value=b_cyc, target_value=t_cyc, status="UNAVAILABLE"),
            halstead_volume=MetricDiff(base_value=b_vol, target_value=t_vol, status="UNAVAILABLE"),
            halstead_effort=MetricDiff(base_value=b_eff, target_value=t_eff, status="UNAVAILABLE"),
            ast_depth=MetricDiff(base_value=b_depth, target_value=t_depth, status="UNAVAILABLE"),
            control_nesting_depth=MetricDiff(base_value=b_nest, target_value=t_nest, status="UNAVAILABLE"),
        )

    @classmethod
    def _compare_scopes(
        cls, base_snap: Dict[str, Any], target_snap: Dict[str, Any], schema_compatible: bool
    ) -> List[ScopeMetricDiff]:
        base_scopes: Optional[List[Dict[str, Any]]] = base_snap.get("scope_metrics")
        target_scopes: Optional[List[Dict[str, Any]]] = target_snap.get("scope_metrics")

        if base_scopes is None and target_scopes is None:
            return []

        # If schemas are incompatible or either side is missing its inventory, do NOT report false ADDED/REMOVED
        if not schema_compatible or base_scopes is None or target_scopes is None:
            active_scopes = target_scopes if target_scopes is not None else (base_scopes or [])
            unavailable_diffs: List[ScopeMetricDiff] = []
            for s in active_scopes:
                unavailable_diffs.append(
                    ScopeMetricDiff(
                        canonical_id=s.get("scope_id", ""),
                        scope_name=s.get("name", "<anonymous>"),
                        scope_type=s.get("scope_type", "function"),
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

        # Priority 1: Exact canonical identity matching (one-to-one)
        base_exact_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for s in base_scopes:
            base_exact_groups[cls._exact_scope_key(s)].append(s)

        target_exact_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for s in target_scopes:
            target_exact_groups[cls._exact_scope_key(s)].append(s)

        all_exact_keys = sorted(set(base_exact_groups.keys()) | set(target_exact_groups.keys()))
        diff_list: List[ScopeMetricDiff] = []
        unmatched_base: List[Dict[str, Any]] = []
        unmatched_target: List[Dict[str, Any]] = []

        for ek in all_exact_keys:
            b_list = base_exact_groups.get(ek, [])
            t_list = target_exact_groups.get(ek, [])

            if len(b_list) == 1 and len(t_list) == 1:
                diff_list.append(cls._create_matched_scope_diff(b_list[0], t_list[0], schema_compatible))
            else:
                unmatched_base.extend(b_list)
                unmatched_target.extend(t_list)

        # Priority 2: Safe line-number-independent matching on unmatched scopes
        base_norm_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for s in unmatched_base:
            base_norm_groups[cls._normalized_scope_key(s)].append(s)

        target_norm_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for s in unmatched_target:
            target_norm_groups[cls._normalized_scope_key(s)].append(s)

        all_norm_keys = sorted(set(base_norm_groups.keys()) | set(target_norm_groups.keys()))

        for nk in all_norm_keys:
            b_candidates = base_norm_groups.get(nk, [])
            t_candidates = target_norm_groups.get(nk, [])

            if len(b_candidates) == 1 and len(t_candidates) == 1:
                # Unambiguous line-shifted match
                diff_list.append(cls._create_matched_scope_diff(b_candidates[0], t_candidates[0], schema_compatible))
            elif len(b_candidates) > 0 and len(t_candidates) == 0:
                # Genuine removals
                for b_s in b_candidates:
                    diff_list.append(cls._create_removed_scope_diff(b_s, schema_compatible))
            elif len(b_candidates) == 0 and len(t_candidates) > 0:
                # Genuine additions
                for t_s in t_candidates:
                    diff_list.append(cls._create_added_scope_diff(t_s, schema_compatible))
            else:
                # Ambiguous duplicate candidates (candidates on both sides, but not 1-to-1)
                for b_s in b_candidates:
                    diff_list.append(cls._create_unavailable_scope_diff(b_s, is_target=False))
                for t_s in t_candidates:
                    diff_list.append(cls._create_unavailable_scope_diff(t_s, is_target=True))

        diff_list.sort(key=lambda d: d.canonical_id)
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
