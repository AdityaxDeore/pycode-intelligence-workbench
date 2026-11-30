"use client";

import React, { useEffect, useState } from "react";
import { HistoryItem, HistoryComparisonResponse } from "@/types/analysis";
import { getHistory, compareHistory } from "@/lib/api";
import { History, X, Clock, ArrowRight, RefreshCw, GitCompare, CheckSquare, Square } from "lucide-react";
import { CompareModal } from "@/components/CompareModal";

interface HistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSubmission: (submissionId: string) => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  isOpen,
  onClose,
  onSelectSubmission,
}) => {
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Compare mode state
  const [isCompareMode, setIsCompareMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [isCompareModalOpen, setIsCompareModalOpen] = useState(false);
  const [comparisonData, setComparisonData] = useState<HistoryComparisonResponse | null>(null);
  const [isComparing, setIsComparing] = useState(false);
  const [compareError, setCompareError] = useState<string | null>(null);

  const loadHistory = React.useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const items = await getHistory();
      setHistoryItems(items);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to load history";
      setError(msg);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => clearTimeout(timer);
  }, [isOpen, loadHistory]);

  const toggleSelectRun = (submissionId: string) => {
    if (selectedIds.includes(submissionId)) {
      setSelectedIds(selectedIds.filter((id) => id !== submissionId));
    } else if (selectedIds.length < 2) {
      setSelectedIds([...selectedIds, submissionId]);
    } else {
      // Replace the target run (second selection)
      setSelectedIds([selectedIds[0], submissionId]);
    }
  };

  const handleRunComparison = async () => {
    if (selectedIds.length !== 2) return;
    setIsComparing(true);
    setCompareError(null);
    setIsCompareModalOpen(true);
    try {
      const result = await compareHistory(selectedIds[0], selectedIds[1]);
      setComparisonData(result);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : "Failed to compare historical runs";
      setCompareError(msg);
    } finally {
      setIsComparing(false);
    }
  };

  if (!isOpen) return null;

  return (
    <>
      <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
        <div className="w-full max-w-md h-full bg-zinc-900 border-l border-zinc-800 shadow-2xl flex flex-col p-4">
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800">
            <div className="flex items-center gap-2 text-zinc-100 font-semibold text-sm">
              <History className="w-4 h-4 text-emerald-400" />
              <span>Analysis History</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => {
                  setIsCompareMode(!isCompareMode);
                  if (isCompareMode) setSelectedIds([]);
                }}
                className={`px-2 py-1 text-xs rounded flex items-center gap-1 border transition ${
                  isCompareMode
                    ? "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                    : "text-zinc-400 hover:text-zinc-200 border-zinc-800 hover:border-zinc-700 bg-zinc-950/40"
                }`}
                title="Toggle Compare Mode"
              >
                <GitCompare className="w-3.5 h-3.5" />
                <span>{isCompareMode ? "Comparing" : "Compare"}</span>
              </button>
              <button
                onClick={loadHistory}
                className="p-1 text-zinc-400 hover:text-zinc-200 transition"
                title="Refresh History"
              >
                <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`} />
              </button>
              <button
                onClick={onClose}
                className="p-1 text-zinc-400 hover:text-zinc-200 transition"
                title="Close Drawer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Compare Mode Prompt / Action Bar */}
          {isCompareMode && (
            <div className="mt-3 p-2.5 bg-zinc-950/80 border border-zinc-800 rounded-lg flex items-center justify-between">
              <div>
                <p className="text-xs font-medium text-zinc-200">
                  {selectedIds.length === 0
                    ? "Select 2 runs to compare"
                    : selectedIds.length === 1
                    ? "Select target run"
                    : "2 runs selected"}
                </p>
                <p className="text-[11px] text-zinc-500">
                  {selectedIds.length === 0
                    ? "1st click is Base, 2nd is Target"
                    : selectedIds.length === 1
                    ? "Base selected. Click another for Target"
                    : "Ready to inspect metric diffs"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {selectedIds.length > 0 && (
                  <button
                    onClick={() => setSelectedIds([])}
                    className="text-[11px] text-zinc-400 hover:text-zinc-200 px-1.5 py-0.5 rounded transition"
                  >
                    Clear
                  </button>
                )}
                <button
                  onClick={handleRunComparison}
                  disabled={selectedIds.length !== 2 || isComparing}
                  className="px-2.5 py-1 text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:hover:bg-emerald-600 text-white rounded flex items-center gap-1.5 transition"
                >
                  <GitCompare className="w-3.5 h-3.5" />
                  <span>{isComparing ? "Comparing..." : "Compare"}</span>
                </button>
              </div>
            </div>
          )}

          {/* Content */}
          <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
            {isLoading ? (
              <div className="flex flex-col items-center justify-center h-48 text-zinc-400 gap-2">
                <div className="w-5 h-5 border-2 border-emerald-400 border-t-transparent rounded-full animate-spin" />
                <span className="text-xs">Loading database records...</span>
              </div>
            ) : error ? (
              <div className="p-3 bg-rose-500/10 border border-rose-500/20 text-rose-300 text-xs rounded-lg">
                {error}
              </div>
            ) : historyItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-48 text-zinc-500 text-xs text-center px-4">
                <Clock className="w-8 h-8 stroke-[1.5] mb-2 opacity-40" />
                <p>No past analysis records found.</p>
                <p className="text-[11px] text-zinc-600 mt-1">
                  Successful analyses are saved automatically when database persistence is available.
                </p>
              </div>
            ) : (
              historyItems.map((item) => {
                const isBase = selectedIds[0] === item.submission_id;
                const isTarget = selectedIds[1] === item.submission_id;
                const isSelected = isBase || isTarget;

                return (
                  <div
                    key={item.id}
                    onClick={() => {
                      if (isCompareMode) {
                        toggleSelectRun(item.submission_id);
                      } else {
                        onSelectSubmission(item.submission_id);
                        onClose();
                      }
                    }}
                    className={`p-3 bg-zinc-950/60 border rounded-lg cursor-pointer transition group relative ${
                      isSelected
                        ? isBase
                          ? "border-emerald-500/80 bg-emerald-950/10"
                          : "border-blue-500/80 bg-blue-950/10"
                        : "border-zinc-800 hover:border-zinc-700"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2">
                        {isCompareMode && (
                          <div className="text-zinc-400">
                            {isSelected ? (
                              <CheckSquare
                                className={`w-4 h-4 ${
                                  isBase ? "text-emerald-400" : "text-blue-400"
                                }`}
                              />
                            ) : (
                              <Square className="w-4 h-4 text-zinc-600 group-hover:text-zinc-400" />
                            )}
                          </div>
                        )}
                        <span className="text-xs font-semibold text-zinc-200 group-hover:text-emerald-400 transition truncate max-w-[200px]">
                          {item.title}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isBase && (
                          <span className="text-[10px] font-medium font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                            BASE
                          </span>
                        )}
                        {isTarget && (
                          <span className="text-[10px] font-medium font-mono px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40">
                            TARGET
                          </span>
                        )}
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 border border-zinc-700/60">
                          {item.time_complexity}
                        </span>
                      </div>
                    </div>

                    <div className="text-[11px] font-mono text-zinc-400 bg-zinc-900/80 p-2 rounded border border-zinc-800/80 truncate mb-2">
                      {item.code_snippet}
                    </div>

                    <div className="flex items-center justify-between text-[10px] text-zinc-400">
                      <span>
                        {new Date(item.created_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      {isCompareMode ? (
                        <span className="text-[11px] text-zinc-500 group-hover:text-zinc-300">
                          {isSelected ? "Click to deselect" : "Click to select"}
                        </span>
                      ) : (
                        <div className="flex items-center gap-1 text-emerald-400 opacity-0 group-hover:opacity-100 transition">
                          <span>Load to Editor</span>
                          <ArrowRight className="w-3 h-3" />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Comparison Modal */}
      <CompareModal
        isOpen={isCompareModalOpen}
        onClose={() => setIsCompareModalOpen(false)}
        comparison={comparisonData}
        isLoading={isComparing}
        error={compareError}
      />
    </>
  );
};
