"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Citation } from "@/lib/api";

/** Renders answer markdown, turning [n] markers into clickable source chips. */
export function Answer({
  content,
  citations,
  onCite,
}: {
  content: string;
  citations: Citation[];
  onCite: (c: Citation) => void;
}) {
  const byN = new Map(citations.map((c) => [c.n, c]));
  const linked = content.replace(/\[(\d+)\]/g, (m, d) => (byN.has(Number(d)) ? `[${d}](#cite-${d})` : m));
  return (
    <div className="prose-answer text-[15px]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a({ href, children }) {
            const m = href?.match(/^#cite-(\d+)$/);
            const c = m ? byN.get(Number(m[1])) : undefined;
            if (!c) return <span>{children}</span>;
            return (
              <button
                onClick={() => onCite(c)}
                title={`${c.documentName}, page ${c.pageNumber}`}
                className={`mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 align-baseline text-[11px] font-semibold ${
                  c.stale ? "bg-amber-100 text-amber-800" : "bg-stone-200 text-stone-800 hover:bg-stone-300"
                }`}
              >
                {c.n}
              </button>
            );
          },
        }}
      >
        {linked}
      </ReactMarkdown>
    </div>
  );
}
