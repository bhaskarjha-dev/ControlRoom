"use client";

import { Calendar, ExternalLink, FileText } from "lucide-react";
import type { Citation } from "@/translate/schema";

interface CitationHighlightProps {
  citation: Citation;
  index?: number;
  highlighted?: boolean;
}

export function CitationHighlight({ citation, index, highlighted }: CitationHighlightProps) {
  const quote = citation.quote;
  const start = Math.max(0, Math.min(citation.span.start, quote.length));
  const end = Math.max(start, Math.min(citation.span.end, quote.length));

  const before = quote.slice(0, start);
  const spanSlice = quote.slice(start, end);
  const after = quote.slice(end);

  return (
    <article
      data-testid="citation-card"
      className={`rounded-lg border p-3 text-sm ${
        highlighted ? "border-sky-800 bg-sky-50/70" : "border-slate-300 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {typeof index === "number" && (
            <span className="mono rounded bg-slate-900 px-1.5 py-0.5 text-xs font-semibold text-white">
              [{index + 1}]
            </span>
          )}
          <span className="inline-flex items-center gap-1 font-semibold text-slate-950">
            <FileText className="h-3.5 w-3.5 text-slate-700" aria-hidden="true" />
            {citation.doc_id}
          </span>
          <span className="mono rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-800">
            {citation.clause_id}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <span
            data-testid="citation-asof"
            className="mono inline-flex items-center gap-1 rounded border border-emerald-800 bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-950"
          >
            <Calendar className="h-3 w-3" aria-hidden="true" />
            asOf: {citation.asOf}
          </span>
          {citation.link_url && (
            <a
              href={citation.link_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-sky-900 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-800"
            >
              Source
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          )}
        </div>
      </div>

      <blockquote className="mt-2 rounded border-l-2 border-slate-400 bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-900">
        <span>{before}</span>
        <mark
          data-testid="highlighted-source-span"
          className="rounded bg-amber-200 px-1 py-0.5 font-semibold text-slate-950"
        >
          {spanSlice || citation.span.text || quote}
        </mark>
        <span>{after}</span>
      </blockquote>

      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-slate-700">
        <span className="mono">
          span: [{start}, {end}]
        </span>
        {citation.snapshot_tag && <span className="mono">snapshot: {citation.snapshot_tag}</span>}
        {citation.tenant_id && <span className="mono">acl: {citation.tenant_id}</span>}
      </div>
    </article>
  );
}
