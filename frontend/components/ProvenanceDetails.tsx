"use client";

import React from "react";
import { Shield } from "lucide-react";
import type { AnalysisProvenance } from "@/types/analysis";

interface ProvenanceDetailsProps {
  provenance?: AnalysisProvenance | null;
  title?: string;
  emptyMessage?: string;
  className?: string;
}

export const ProvenanceDetails: React.FC<ProvenanceDetailsProps> = ({
  provenance,
  title = "Analysis Provenance",
  emptyMessage = "Provenance metadata unavailable (historical or unversioned record).",
  className = "",
}) => {
  return (
    <section
      aria-label={title}
      className={`rounded-lg border border-zinc-800 bg-zinc-950/50 p-3.5 space-y-2.5 ${className}`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-zinc-200 uppercase tracking-wider">
            {title}
          </h3>
        </div>
        {provenance && (
          <span className="text-[10px] font-mono text-zinc-400">
            Schema v{provenance.provenance_schema_version}
          </span>
        )}
      </div>

      {!provenance ? (
        <p className="text-xs text-zinc-400 italic">{emptyMessage}</p>
      ) : (
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
            <dt className="text-zinc-400">Analyzer version</dt>
            <dd className="font-mono text-zinc-200">{provenance.analyzer_version}</dd>
          </div>

          {provenance.analyzer_build_id ? (
            <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
              <dt className="text-zinc-400">Build ID</dt>
              <dd className="font-mono text-zinc-200 break-all">{provenance.analyzer_build_id}</dd>
            </div>
          ) : null}

          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
            <dt className="text-zinc-400">Backend Python version</dt>
            <dd className="font-mono text-zinc-200">{provenance.backend_python_version}</dd>
          </div>

          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
            <dt className="text-zinc-400">Python implementation</dt>
            <dd className="font-mono text-zinc-200">{provenance.backend_python_implementation}</dd>
          </div>

          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
            <dt className="text-zinc-400">Target Python syntax version</dt>
            <dd className="font-mono text-zinc-200">{provenance.target_python_syntax_version}</dd>
          </div>

          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1">
            <dt className="text-zinc-400">Target syntax selection</dt>
            <dd className="text-zinc-200">
              {provenance.target_python_syntax_explicit
                ? "Explicitly selected"
                : "Defaulted to backend runtime"}
            </dd>
          </div>

          <div className="flex items-baseline justify-between gap-2 border-b border-zinc-800/70 pb-1 sm:border-b-0 sm:pb-0">
            <dt className="text-zinc-400">Metrics schema version</dt>
            <dd className="font-mono text-zinc-200">{provenance.metrics_schema_version}</dd>
          </div>

          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-zinc-400">Cost model revision</dt>
            <dd className="font-mono text-zinc-200">{provenance.cost_model_revision}</dd>
          </div>
        </dl>
      )}
    </section>
  );
};
