"use client";

import React from "react";
import { HistoryComparisonResponse, MetricDiff } from "@/types/analysis";
import {
  GitCompare,
  X,
  AlertCircle,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Minus,
  Clock,
  Layers,
  Code2,
} from "lucide-react";

interface CompareModalProps {
  isOpen: boolean;
  onClose: () => void;
  comparison: HistoryComparisonResponse | null;
  isLoading?: boolean;
  error?: string | null;
}

export const CompareModal: React.FC<CompareModalProps> = ({
  isOpen,
  onClose,
  comparison,
  isLoading,
  error,
}) => {
  if (!isOpen) return null;

  const renderDelta = (
    delta?: number | null,
    isHigherBetter = false,
    percentageChange?: number | null
  ) => {
    if (delta === null || delta === undefined) return null;
    if (delta === 0) {
      return (
        <span className="inline-flex items-center gap-0.5 text-[11px] font-mono text-zinc-400">
          <Minus className="w-3 h-3" /> 0
          {percentageChange !== undefined && percentageChange !== null && (
            <span className="text-[10px] text-zinc-400">({percentageChange}%)</span>
          )}
        </span>
      );
    }
    const isPositive = delta > 0;
    // For complexity/costs, positive delta usually means increase (worse) unless isHigherBetter
    const isGood = isHigherBetter ? isPositive : !isPositive;
    const colorClass = isGood ? "text-emerald-400" : "text-amber-400";
    const Icon = isPositive ? TrendingUp : TrendingDown;

    return (
      <span className={`inline-flex items-center gap-0.5 text-[11px] font-mono font-medium ${colorClass}`}>
        <Icon className="w-3 h-3" />
        {isPositive ? `+${delta}` : delta}
        {percentageChange !== undefined && percentageChange !== null && (
          <span className="text-[10px] opacity-80 font-normal">
            ({isPositive ? `+${percentageChange}%` : `${percentageChange}%`})
          </span>
        )}
      </span>
    );
  };

  const renderMetricCell = (metric?: MetricDiff<unknown>, isHigherBetter = false) => {
    if (!metric || metric.status === "UNAVAILABLE") {
      return <span className="text-zinc-400 text-xs italic">Unavailable</span>;
    }
    const bVal = metric.base_value !== null && metric.base_value !== undefined ? String(metric.base_value) : "—";
    const tVal = metric.target_value !== null && metric.target_value !== undefined ? String(metric.target_value) : "—";

    return (
      <div className="flex items-center gap-2">
        <span className="font-mono text-zinc-400 text-xs">{bVal}</span>
        <ArrowRight className="w-3 h-3 text-zinc-400" />
        <span className={`font-mono text-xs ${metric.status === "CHANGED" ? "text-emerald-400 font-semibold" : "text-zinc-200"}`}>
          {tVal}
        </span>
        {renderDelta(metric.delta, isHigherBetter, metric.percentage_change)}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 overflow-y-auto">
      <div className="relative w-full max-w-4xl max-h-[90vh] bg-zinc-900 border border-zinc-800 rounded-xl shadow-2xl flex flex-col overflow-hidden my-auto">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-800 bg-zinc-950/40">
          <div className="flex items-center gap-3">
            <div className="p-2 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400">
              <GitCompare className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
                History Runs Comparison
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Side-by-side structural and algorithmic difference between two analysis snapshots
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-zinc-800 transition"
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content Container */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center py-20 text-zinc-400 gap-3">
              <div className="w-8 h-8 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
              <span className="text-sm font-medium">Computing historical comparison...</span>
            </div>
          ) : error ? (
            <div className="p-4 bg-rose-500/10 border border-rose-500/20 text-rose-300 rounded-lg flex items-center gap-3 text-sm">
              <AlertCircle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          ) : !comparison ? (
            <div className="text-center py-16 text-zinc-400 text-sm">
              No comparison data available.
            </div>
          ) : (
            <>
              {/* Disclaimer Notice */}
              <div className="p-3 bg-zinc-950/80 border border-zinc-800 rounded-lg flex items-start gap-3">
                <AlertCircle className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span className="text-xs text-zinc-300 leading-relaxed">
                  {comparison.disclaimer}
                </span>
              </div>

              {/* Incompatible Schema Banner */}
              {!comparison.schema_compatible && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-start gap-3">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-200 leading-relaxed">
                    <strong className="font-semibold block mb-0.5">Incompatible Snapshot Schema Versions</strong>
                    Baseline ({comparison.base_schema_version || "legacy"}) and Target ({comparison.target_schema_version || "legacy"}) use differing major schema versions. Structural metric comparisons are displayed as Unavailable to prevent misleading code diff conclusions.
                  </div>
                </div>
              )}

              {/* Baseline vs Target Header Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Baseline */}
                <div className="p-4 rounded-lg bg-zinc-950/60 border border-zinc-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400">
                      Baseline Run
                    </span>
                    {comparison.base_is_legacy && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                        Legacy Record
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-100 truncate">
                    {comparison.base_title}
                  </h3>
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Clock className="w-3.5 h-3.5 text-zinc-400" />
                    <span>{new Date(comparison.base_created_at).toLocaleString()}</span>
                  </div>
                </div>

                {/* Target */}
                <div className="p-4 rounded-lg bg-zinc-950/60 border border-emerald-500/30 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] uppercase tracking-wider font-semibold text-emerald-400">
                      Target (Current) Run
                    </span>
                    {comparison.target_is_legacy && (
                      <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20">
                        Legacy Record
                      </span>
                    )}
                  </div>
                  <h3 className="text-sm font-semibold text-zinc-100 truncate">
                    {comparison.target_title}
                  </h3>
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    <Clock className="w-3.5 h-3.5 text-zinc-400" />
                    <span>{new Date(comparison.target_created_at).toLocaleString()}</span>
                  </div>
                </div>
              </div>

              {/* Headline Complexity Comparison */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
                  <Code2 className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                    Headline Complexity &amp; Soundness
                  </h3>
                </div>
                <div className="divide-y divide-zinc-800/80">
                  <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-400 font-medium">Time Complexity</span>
                    {renderMetricCell(comparison.headline.time_complexity)}
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-400 font-medium">Tight Bound Θ(...)</span>
                    {renderMetricCell(comparison.headline.tight_bound)}
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-400 font-medium">Space Complexity</span>
                    {renderMetricCell(comparison.headline.space_complexity)}
                  </div>
                  {comparison.headline.auxiliary_space && (
                    <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-zinc-400 font-medium">Auxiliary Space</span>
                      {renderMetricCell(comparison.headline.auxiliary_space)}
                    </div>
                  )}
                  {comparison.headline.recurrence && (
                    <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                      <span className="text-zinc-400 font-medium">Recurrence Relation</span>
                      {renderMetricCell(comparison.headline.recurrence)}
                    </div>
                  )}
                  <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-400 font-medium">Static Confidence</span>
                    {renderMetricCell(comparison.headline.confidence)}
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between text-xs">
                    <span className="text-zinc-400 font-medium">Analysis Status</span>
                    {renderMetricCell(comparison.headline.analysis_status)}
                  </div>
                </div>
              </div>

              {/* Code Statistics Diff Table */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-800 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                    Code Statistics Diff
                  </h3>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-zinc-900/60 border-b border-zinc-800 text-zinc-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">Statistic</th>
                        <th className="px-4 py-2.5 font-medium">Baseline</th>
                        <th className="px-4 py-2.5 font-medium">Target</th>
                        <th className="px-4 py-2.5 font-medium">Delta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/60">
                      {Object.entries(comparison.statistics)
                        .filter(([k]) => k !== "imported_modules")
                        .map(([statKey, diff]) => (
                          <tr key={statKey} className="hover:bg-zinc-800/30 transition">
                            <td className="px-4 py-2 font-mono text-zinc-300 capitalize">
                              {statKey.replace(/_/g, " ")}
                            </td>
                            <td className="px-4 py-2 font-mono text-zinc-400">
                              {diff.base_value !== null && diff.base_value !== undefined ? String(diff.base_value) : "—"}
                            </td>
                            <td className="px-4 py-2 font-mono text-zinc-200">
                              {diff.target_value !== null && diff.target_value !== undefined ? String(diff.target_value) : "—"}
                            </td>
                            <td className="px-4 py-2">
                              {renderDelta(diff.delta)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Detected Patterns Diff */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 space-y-3">
                <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                  Static Patterns Diff
                </h3>
                <div className="space-y-2 text-xs">
                  {comparison.patterns_added.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-emerald-400 font-medium">Added Patterns:</span>
                      {comparison.patterns_added.map((p) => (
                        <span key={p} className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono text-[11px]">
                          + {p}
                        </span>
                      ))}
                    </div>
                  )}
                  {comparison.patterns_removed.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-rose-400 font-medium">Removed Patterns:</span>
                      {comparison.patterns_removed.map((p) => (
                        <span key={p} className="px-2 py-0.5 rounded bg-rose-500/10 text-rose-300 border border-rose-500/20 font-mono text-[11px]">
                          - {p}
                        </span>
                      ))}
                    </div>
                  )}
                  {comparison.patterns_retained.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-zinc-400 font-medium">Retained Patterns:</span>
                      {comparison.patterns_retained.map((p) => (
                        <span key={p} className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60 font-mono text-[11px]">
                          {p}
                        </span>
                      ))}
                    </div>
                  )}
                  {comparison.patterns_added.length === 0 &&
                    comparison.patterns_removed.length === 0 &&
                    comparison.patterns_retained.length === 0 && (
                      <span className="text-zinc-400 italic">No static patterns recorded in either run.</span>
                    )}
                </div>
              </div>

              {/* Unresolved Operations & Calls Diff */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 space-y-4">
                <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-400" />
                    <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                      Unresolved Operations &amp; Calls Diff
                    </h3>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <span className="text-zinc-400">
                      Costs: {comparison.unresolved_costs_diff.status}
                    </span>
                    {comparison.unresolved_calls_diff && (
                      <span className="text-zinc-400">
                        • Calls: {comparison.unresolved_calls_diff.status}
                      </span>
                    )}
                  </div>
                </div>

                {/* Costs Breakdown */}
                <div className="space-y-2">
                  <span className="text-xs font-semibold text-zinc-300 block">
                    Unresolved Cost Invariants:
                  </span>
                  {comparison.unresolved_costs_diff.status === "UNAVAILABLE" ? (
                    <span className="text-xs text-zinc-400 italic block">
                      Unresolved cost data is unavailable for one or both comparison snapshots.
                    </span>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {comparison.unresolved_costs_diff.added.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] text-amber-300 font-medium block">
                            Added Unresolved Costs:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {comparison.unresolved_costs_diff.added.map((item, idx) => (
                              <span key={idx} className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono text-[11px]">
                                + {item.operation} {item.line ? `(line ${item.line})` : ""} {item.reason ? `– ${item.reason}` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {comparison.unresolved_costs_diff.removed.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] text-emerald-300 font-medium block">
                            Resolved / Removed Costs:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {comparison.unresolved_costs_diff.removed.map((item, idx) => (
                              <span key={idx} className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono text-[11px]">
                                - {item.operation} {item.line ? `(line ${item.line})` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {comparison.unresolved_costs_diff.retained.length > 0 && (
                        <div className="space-y-1">
                          <span className="text-[11px] text-zinc-400 font-medium block">
                            Retained Unresolved Costs:
                          </span>
                          <div className="flex flex-wrap gap-1.5">
                            {comparison.unresolved_costs_diff.retained.map((item, idx) => (
                              <span key={idx} className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60 font-mono text-[11px]">
                                {item.operation} {item.line ? `(line ${item.line})` : ""}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      {comparison.unresolved_costs_diff.added.length === 0 &&
                        comparison.unresolved_costs_diff.removed.length === 0 &&
                        comparison.unresolved_costs_diff.retained.length === 0 && (
                          <span className="text-zinc-400 italic">No unresolved cost items in either snapshot.</span>
                        )}
                    </div>
                  )}
                </div>

                {/* Calls Breakdown */}
                {comparison.unresolved_calls_diff && (
                  <div className="space-y-2 pt-2 border-t border-zinc-800/60">
                    <span className="text-xs font-semibold text-zinc-300 block">
                      Unresolved External / Cyclic Calls:
                    </span>
                    {comparison.unresolved_calls_diff.status === "UNAVAILABLE" ? (
                      <span className="text-xs text-zinc-400 italic block">
                        Unresolved call data is unavailable for one or both comparison snapshots.
                      </span>
                    ) : (
                      <div className="space-y-1.5 text-xs">
                        {comparison.unresolved_calls_diff.added.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[11px] text-amber-300 font-medium block">
                              Added Unresolved Calls:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {comparison.unresolved_calls_diff.added.map((item, idx) => (
                                <span key={idx} className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/20 font-mono text-[11px]">
                                  + {item.callee_name || item.operation} {item.lineno || item.line ? `(line ${item.lineno || item.line})` : ""}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {comparison.unresolved_calls_diff.removed.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[11px] text-emerald-300 font-medium block">
                              Resolved / Removed Calls:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {comparison.unresolved_calls_diff.removed.map((item, idx) => (
                                <span key={idx} className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 font-mono text-[11px]">
                                  - {item.callee_name || item.operation} {item.lineno || item.line ? `(line ${item.lineno || item.line})` : ""}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {comparison.unresolved_calls_diff.retained.length > 0 && (
                          <div className="space-y-1">
                            <span className="text-[11px] text-zinc-400 font-medium block">
                              Retained Unresolved Calls:
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                              {comparison.unresolved_calls_diff.retained.map((item, idx) => (
                                <span key={idx} className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60 font-mono text-[11px]">
                                  {item.callee_name || item.operation} {item.lineno || item.line ? `(line ${item.lineno || item.line})` : ""}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                        {comparison.unresolved_calls_diff.added.length === 0 &&
                          comparison.unresolved_calls_diff.removed.length === 0 &&
                          comparison.unresolved_calls_diff.retained.length === 0 && (
                            <span className="text-zinc-400 italic">No unresolved calls in either snapshot.</span>
                          )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Per-Scope Metrics Diff Table */}
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 overflow-hidden">
                <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Code2 className="w-4 h-4 text-emerald-400" />
                    <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                      Procedural &amp; Scope-Level Metrics
                    </h3>
                  </div>
                  <span className="text-[11px] text-zinc-400">
                    {comparison.scope_metrics.length} scope(s) evaluated
                  </span>
                </div>
                {comparison.scope_metrics.length === 0 ? (
                  <div className="p-4 text-center text-xs text-zinc-400 italic">
                    Per-scope structural and cyclomatic metrics are unavailable for one or both historical runs (e.g. legacy records).
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-zinc-900/60 border-b border-zinc-800 text-zinc-400">
                        <tr>
                          <th className="px-4 py-2.5 font-medium">Scope Name</th>
                          <th className="px-4 py-2.5 font-medium">Type</th>
                          <th className="px-4 py-2.5 font-medium">Status</th>
                          <th className="px-4 py-2.5 font-medium">Cyclomatic (v(G))</th>
                          <th className="px-4 py-2.5 font-medium">Halstead Volume</th>
                          <th className="px-4 py-2.5 font-medium">AST Depth</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/60">
                        {comparison.scope_metrics.map((s) => {
                          const statusClasses = {
                            ADDED: "bg-emerald-500/10 text-emerald-300 border-emerald-500/20",
                            REMOVED: "bg-rose-500/10 text-rose-300 border-rose-500/20",
                            CHANGED: "bg-amber-500/10 text-amber-300 border-amber-500/20",
                            IDENTICAL: "bg-zinc-800 text-zinc-300 border-zinc-700/60",
                            UNAVAILABLE: "bg-zinc-800/80 text-zinc-400 border-zinc-700/40 italic",
                          }[s.status] || "bg-zinc-800 text-zinc-300";

                          return (
                            <tr key={s.canonical_id} className="hover:bg-zinc-800/30 transition">
                              <td className="px-4 py-2 font-mono text-zinc-200 font-semibold">
                                {s.scope_name}
                              </td>
                              <td className="px-4 py-2 font-mono text-zinc-400 text-[11px]">
                                {s.scope_type}
                              </td>
                              <td className="px-4 py-2">
                                <span className={`px-2 py-0.5 rounded border text-[10px] font-mono uppercase font-semibold ${statusClasses}`}>
                                  {s.status}
                                </span>
                              </td>
                              <td className="px-4 py-2 font-mono">
                                {renderMetricCell(s.cyclomatic_complexity)}
                              </td>
                              <td className="px-4 py-2 font-mono">
                                {renderMetricCell(s.halstead_volume)}
                              </td>
                              <td className="px-4 py-2 font-mono">
                                {renderMetricCell(s.ast_depth)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* Project Metrics Summary (if present) */}
              {comparison.project_metrics && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-4 space-y-3">
                  <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
                    Project-Level Aggregate Averages
                  </h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {Object.entries(comparison.project_metrics).map(([key, diff]) => (
                      <div key={key} className="p-3 bg-zinc-900/60 border border-zinc-800 rounded-lg">
                        <span className="text-[11px] text-zinc-400 capitalize block mb-1">
                          {key.replace(/_/g, " ")}
                        </span>
                        {renderMetricCell(diff)}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-zinc-800 bg-zinc-950/40 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium transition"
          >
            Close Comparison
          </button>
        </div>
      </div>
    </div>
  );
};
