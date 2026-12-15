"use client";

import React from "react";
import { History, RefreshCw } from "lucide-react";

/**
 * True when a result exists for a source that no longer matches the editor.
 * `analyzedSource` is the exact text the displayed result was produced from
 * (null when there is no result).
 */
export function isAnalysisStale(
  analyzedSource: string | null | undefined,
  currentSource: string
): boolean {
  return analyzedSource != null && analyzedSource !== currentSource;
}

interface StaleResultNoticeProps {
  onReanalyze: () => void;
  isLoading?: boolean;
}

export const StaleResultNotice: React.FC<StaleResultNoticeProps> = ({
  onReanalyze,
  isLoading = false,
}) => (
  <div
    role="status"
    aria-live="polite"
    data-testid="stale-result-notice"
    className="sticky top-16 z-30 p-3.5 rounded-xl bg-zinc-950/95 backdrop-blur-md border border-amber-500/50 text-amber-200 text-xs flex flex-col sm:flex-row sm:items-center gap-3 shadow-lg shadow-black/40"
  >
    <div className="flex items-start gap-3 flex-1">
      <History className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
      <div className="space-y-0.5">
        <div className="font-semibold text-amber-100">
          Results are from a previous version of the code
        </div>
        <p className="text-amber-200/90">
          The editor has changed since this analysis ran. The metrics, graphs and
          explanations below describe the analyzed source, not the current editor
          contents. Re-run Analyze to update them.
        </p>
      </div>
    </div>
    <button
      type="button"
      onClick={onReanalyze}
      disabled={isLoading}
      className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-100 font-medium hover:bg-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed transition"
    >
      <RefreshCw className="w-3.5 h-3.5" />
      <span>Re-run Analyze</span>
    </button>
  </div>
);
