"use client";

import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, type Citation, type Source } from "@/lib/api";

export function SourcePanel({ citation, onClose }: { citation: Citation; onClose: () => void }) {
  const [source, setSource] = useState<Source | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPage, setShowPage] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setSource(null);
    setError(null);
    setShowPage(false);
    api<{ source: Source }>(`/documents/chunks/${citation.chunkId}`)
      .then((r) => !cancelled && setSource(r.source))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [citation.chunkId]);

  return (
    <aside className="flex w-[420px] shrink-0 flex-col border-l border-stone-200 bg-white">
      <div className="flex items-start justify-between gap-3 border-b border-stone-200 px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wide text-stone-500">Source {citation.n}</p>
          <p className="truncate text-sm font-medium" title={citation.documentName}>
            {citation.documentName}
          </p>
          <p className="text-xs text-stone-500">
            Version {citation.version} · page {citation.pageNumber}
            {source?.section ? ` · ${source.section}` : ""}
          </p>
        </div>
        <button onClick={onClose} className="rounded px-2 py-1 text-sm text-stone-500 hover:bg-stone-100" aria-label="Close source">
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 text-sm">
        {citation.stale && (
          <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This document has been replaced by a newer version since this answer was given. Ask again to get an answer from the
            current version.
          </p>
        )}
        {error && <p className="rounded-md bg-stone-100 px-3 py-2 text-stone-600">{error}</p>}
        {!error && !source && <p className="text-stone-500">Loading…</p>}
        {source && (
          <>
            <p className="mb-1 text-xs font-medium text-stone-500">Exact passage used</p>
            <div className="prose-answer rounded-md border border-amber-200 bg-amber-50/60 px-3 py-2">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{source.content}</ReactMarkdown>
            </div>
            {source.pageContent && (
              <div className="mt-4">
                <button onClick={() => setShowPage(!showPage)} className="text-xs font-medium text-stone-600 underline">
                  {showPage ? "Hide" : "Show"} full page {source.pageNumber}
                </button>
                {showPage && (
                  <div className="prose-answer mt-2 rounded-md border border-stone-200 px-3 py-2 text-stone-700">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{source.pageContent}</ReactMarkdown>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
