"use client";

import { useRef, useState } from "react";
import { api, type Doc } from "@/lib/api";

const ACCEPT = ".pdf,.docx,.txt,.md";

function StatusLine({ doc }: { doc: Doc }) {
  const l = doc.latest;
  if (!l) return null;
  const replacing = doc.currentVersion !== null && l.version > doc.currentVersion;
  if (l.status === "queued" || l.status === "processing") {
    return (
      <div className="mt-1.5">
        <div className="flex justify-between text-xs text-stone-500">
          <span>{replacing ? `Processing v${l.version}; v${doc.currentVersion} answers until ready` : "Processing…"}</span>
          <span>{l.progress}%</span>
        </div>
        <div className="mt-1 h-1 overflow-hidden rounded bg-stone-200">
          <div className="h-full bg-stone-700 transition-all" style={{ width: `${Math.max(3, l.progress)}%` }} />
        </div>
      </div>
    );
  }
  if (l.status === "failed") {
    return (
      <p className="mt-1 text-xs text-red-700">
        {replacing ? `v${l.version} failed: ` : "Failed: "}
        {l.error}
      </p>
    );
  }
  return (
    <p className="mt-0.5 text-xs text-stone-500">
      v{doc.currentVersion} · {doc.pageCount} {doc.pageCount === 1 ? "page" : "pages"}
    </p>
  );
}

export function DocumentsPanel({
  docs,
  onChange,
  selected,
  onToggleSelect,
}: {
  docs: Doc[];
  onChange: () => void;
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  async function uploadFiles(files: File[], documentId?: string) {
    setError(null);
    for (const file of files) {
      setUploading(file.name);
      const form = new FormData();
      form.append("file", file);
      if (documentId) form.append("documentId", documentId);
      try {
        await api("/documents", { method: "POST", body: form });
      } catch (err) {
        setError(`${file.name}: ${(err as Error).message}`);
      }
      onChange();
    }
    setUploading(null);
  }

  async function remove(doc: Doc) {
    const ok = window.confirm(
      `Delete "${doc.name}" permanently?\n\nAll versions, extracted text and search data are erased, and past answers that cited it are removed. This can't be undone.`,
    );
    if (!ok) return;
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
    } catch (err) {
      setError((err as Error).message);
    }
    onChange();
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between px-4 pb-2 pt-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-stone-500">Documents</h2>
        <span className="text-xs text-stone-400">{docs.length}</span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          uploadFiles([...e.dataTransfer.files]);
        }}
        onClick={() => fileInput.current?.click()}
        className={`mx-4 cursor-pointer rounded-lg border border-dashed px-3 py-4 text-center text-sm transition ${
          dragging ? "border-stone-700 bg-stone-100" : "border-stone-300 hover:border-stone-500"
        }`}
      >
        {uploading ? (
          <span className="text-stone-600">Uploading {uploading}…</span>
        ) : (
          <>
            <span className="font-medium">Upload documents</span>
            <span className="block text-xs text-stone-500">PDF, DOCX, TXT, MD · same name = new version</span>
          </>
        )}
        <input
          ref={fileInput}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            uploadFiles([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />
        <input
          ref={replaceInput}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f && replaceTarget.current) uploadFiles([f], replaceTarget.current);
            e.target.value = "";
          }}
        />
      </div>
      {error && <p className="mx-4 mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">{error}</p>}

      <ul className="mt-3 min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-4">
        {docs.length === 0 && <li className="px-2 text-xs text-stone-500">No documents yet.</li>}
        {docs.map((d) => {
          const ready = d.currentVersion !== null;
          return (
            <li key={d.id} className="group rounded-md px-2 py-2 hover:bg-stone-100">
              <div className="flex items-start gap-2">
                <input
                  type="checkbox"
                  title="Limit questions to selected documents"
                  disabled={!ready}
                  checked={selected.has(d.id)}
                  onChange={() => onToggleSelect(d.id)}
                  className="mt-1 accent-stone-800"
                />
                <div className="min-w-0 flex-1">
                  <button
                    onClick={() => setExpanded(expanded === d.id ? null : d.id)}
                    className="block w-full truncate text-left text-sm font-medium"
                    title={d.name}
                  >
                    {d.name}
                  </button>
                  <StatusLine doc={d} />
                  {expanded === d.id && (
                    <div className="mt-2 space-y-2 text-xs text-stone-600">
                      {d.summary ? <p>{d.summary}</p> : ready && <p className="italic">Summary not available.</p>}
                      <div className="flex gap-3">
                        <button
                          className="underline hover:text-stone-900"
                          onClick={() => {
                            replaceTarget.current = d.id;
                            replaceInput.current?.click();
                          }}
                        >
                          Upload new version
                        </button>
                        <button className="text-red-700 underline" onClick={() => remove(d)}>
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
