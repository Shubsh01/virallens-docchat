"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Answer } from "@/components/Answer";
import { DocumentsPanel } from "@/components/DocumentsPanel";
import { SourcePanel } from "@/components/SourcePanel";
import { api, type Citation, type Conversation, type Doc, type Message, type User } from "@/lib/api";

const STATUS_NOTE: Partial<Record<Message["status"], string>> = {
  partial: "Partly answered: some of what you asked isn't in your documents.",
  not_found: "No supporting passage found",
  redacted: "Removed",
  error: "Error",
};

export default function ChatPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [convos, setConvos] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [input, setInput] = useState("");
  const [asking, setAsking] = useState(false);
  const [citation, setCitation] = useState<Citation | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadDocs = useCallback(async () => {
    const r = await api<{ documents: Doc[] }>("/documents");
    setDocs(r.documents);
    // Drop selections for documents that no longer exist.
    setSelected((s) => new Set([...s].filter((id) => r.documents.some((d) => d.id === id))));
  }, []);

  const loadConvos = useCallback(async () => {
    const r = await api<{ conversations: Conversation[] }>("/conversations");
    setConvos(r.conversations);
  }, []);

  const openConvo = useCallback(async (id: string) => {
    setActiveId(id);
    setCitation(null);
    const r = await api<{ messages: Message[] }>(`/conversations/${id}`);
    setMessages(r.messages);
  }, []);

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((r) => {
        setUser(r.user);
        loadDocs();
        loadConvos();
      })
      .catch(() => router.replace("/login"));
  }, [router, loadDocs, loadConvos]);

  // Poll while any document is still processing.
  const processing = docs.some((d) => d.latest && ["queued", "processing"].includes(d.latest.status));
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(loadDocs, 2000);
    return () => clearInterval(t);
  }, [processing, loadDocs]);

  // Reload the open chat when documents change (deletes redact answers, new versions mark citations stale).
  const docsKey = docs.map((d) => `${d.id}:${d.currentVersion}`).join(",");
  useEffect(() => {
    if (activeId) openConvo(activeId).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docsKey]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  async function ask(question: string) {
    const q = question.trim();
    if (!q || asking) return;
    setAsking(true);
    setInput("");
    let id = activeId;
    try {
      if (!id) {
        const r = await api<{ conversation: Conversation }>("/conversations", { method: "POST" });
        id = r.conversation.id;
        setActiveId(id);
      }
      const optimistic: Message = {
        id: `tmp-${Date.now()}`,
        role: "user",
        content: q,
        status: "answered",
        citations: [],
        createdAt: new Date().toISOString(),
      };
      setMessages((m) => [...m, optimistic]);
      const r = await api<{ message: Message }>(`/conversations/${id}/messages`, {
        method: "POST",
        body: JSON.stringify({ content: q, documentIds: selected.size ? [...selected] : undefined }),
      });
      setMessages((m) => [...m, r.message]);
      loadConvos();
    } catch (err) {
      setMessages((m) => [
        ...m,
        { id: `err-${Date.now()}`, role: "assistant", content: (err as Error).message, status: "error", citations: [], createdAt: "" },
      ]);
    } finally {
      setAsking(false);
    }
  }

  async function deleteConvo(id: string) {
    if (!window.confirm("Delete this chat permanently?")) return;
    await api(`/conversations/${id}`, { method: "DELETE" });
    if (id === activeId) {
      setActiveId(null);
      setMessages([]);
    }
    loadConvos();
  }

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }

  async function deleteAccount() {
    if (!window.confirm("Delete your account and ALL documents and chats permanently? This can't be undone.")) return;
    await api("/auth/account", { method: "DELETE" });
    router.replace("/signup");
  }

  const readyDocs = docs.filter((d) => d.currentVersion !== null);
  const suggestions = readyDocs.flatMap((d) => d.suggestedQuestions.slice(0, 2).map((q) => ({ q, doc: d.name }))).slice(0, 4);
  const scopeLabel = selected.size
    ? `Searching ${selected.size} selected document${selected.size > 1 ? "s" : ""}`
    : `Searching all ${readyDocs.length} document${readyDocs.length === 1 ? "" : "s"}`;

  if (!user) return <main className="flex h-full items-center justify-center text-sm text-stone-500">Loading…</main>;

  return (
    <div className="flex h-full">
      <aside className="flex w-72 shrink-0 flex-col border-r border-stone-200 bg-white">
        <div className="flex items-center justify-between border-b border-stone-200 px-4 py-3">
          <span className="font-semibold tracking-tight">DocChat</span>
          <button
            onClick={() => {
              setActiveId(null);
              setMessages([]);
              setCitation(null);
            }}
            className="rounded-md border border-stone-300 px-2 py-1 text-xs hover:bg-stone-100"
          >
            New chat
          </button>
        </div>
        <DocumentsPanel
          docs={docs}
          onChange={loadDocs}
          selected={selected}
          onToggleSelect={(id) =>
            setSelected((s) => {
              const n = new Set(s);
              if (n.has(id)) n.delete(id);
              else n.add(id);
              return n;
            })
          }
        />
        <section className="max-h-[35%] border-t border-stone-200">
          <h2 className="px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide text-stone-500">Chats</h2>
          <ul className="max-h-48 overflow-y-auto px-2 pb-2">
            {convos.map((c) => (
              <li key={c.id} className={`group flex items-center rounded-md ${c.id === activeId ? "bg-stone-100" : "hover:bg-stone-50"}`}>
                <button onClick={() => openConvo(c.id)} className="min-w-0 flex-1 truncate px-2 py-1.5 text-left text-sm">
                  {c.title}
                </button>
                <button
                  onClick={() => deleteConvo(c.id)}
                  className="px-2 text-xs text-stone-400 opacity-0 hover:text-red-700 group-hover:opacity-100"
                  aria-label="Delete chat"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </section>
        <div className="flex items-center justify-between border-t border-stone-200 px-4 py-2 text-xs text-stone-500">
          <span className="truncate" title={user.email}>
            {user.email}
          </span>
          <span className="flex shrink-0 gap-2">
            <button onClick={logout} className="hover:text-stone-900">
              Sign out
            </button>
            <button onClick={deleteAccount} className="hover:text-red-700">
              Delete account
            </button>
          </span>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-6 py-8">
            {messages.length === 0 && (
              <div className="mt-16 text-center">
                <h1 className="text-xl font-semibold">Ask your documents anything</h1>
                <p className="mx-auto mt-2 max-w-md text-sm text-stone-600">
                  Answers come only from your uploaded files, with numbered sources you can click to check. If the answer isn&apos;t
                  in your documents, you&apos;ll be told so instead of getting a guess.
                </p>
                {readyDocs.length === 0 && (
                  <p className="mt-6 text-sm text-stone-500">Upload a document on the left to get started.</p>
                )}
                {suggestions.length > 0 && (
                  <div className="mx-auto mt-8 grid max-w-xl gap-2 sm:grid-cols-2">
                    {suggestions.map((s) => (
                      <button
                        key={s.q}
                        onClick={() => ask(s.q)}
                        className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-left text-sm hover:border-stone-400"
                      >
                        {s.q}
                        <span className="mt-1 block truncate text-xs text-stone-500">{s.doc}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="space-y-6">
              {messages.map((m) =>
                m.role === "user" ? (
                  <div key={m.id} className="flex justify-end">
                    <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl bg-stone-900 px-4 py-2 text-[15px] text-white">{m.content}</div>
                  </div>
                ) : (
                  <div key={m.id}>
                    {STATUS_NOTE[m.status] && (
                      <p
                        className={`mb-1 text-xs font-medium ${
                          m.status === "error" ? "text-red-700" : m.status === "partial" ? "text-amber-700" : "text-stone-500"
                        }`}
                      >
                        {STATUS_NOTE[m.status]}
                      </p>
                    )}
                    <div className={m.status === "redacted" || m.status === "not_found" ? "text-stone-600" : ""}>
                      <Answer content={m.content} citations={m.citations} onCite={setCitation} />
                    </div>
                    {m.citations.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {m.citations.map((c) => (
                          <button
                            key={c.n}
                            onClick={() => setCitation(c)}
                            className={`max-w-xs truncate rounded-md border px-2 py-1 text-left text-xs ${
                              c.stale
                                ? "border-amber-300 bg-amber-50 text-amber-800"
                                : "border-stone-200 bg-white text-stone-700 hover:border-stone-400"
                            }`}
                            title={c.stale ? "Document has a newer version" : undefined}
                          >
                            <span className="font-semibold">{c.n}</span> {c.documentName} · p.{c.pageNumber}
                            {c.stale ? " · outdated" : ""}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              )}
              {asking && <p className="animate-pulse text-sm text-stone-500">Searching your documents…</p>}
              <div ref={bottomRef} />
            </div>
          </div>
        </div>

        <div className="border-t border-stone-200 bg-white px-6 py-4">
          <form
            className="mx-auto max-w-3xl"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <div className="flex gap-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    ask(input);
                  }
                }}
                rows={1}
                placeholder={readyDocs.length ? "Ask a question about your documents…" : "Upload a document first"}
                disabled={readyDocs.length === 0}
                className="max-h-40 min-h-[42px] flex-1 resize-none rounded-lg border border-stone-300 px-3 py-2 text-[15px] outline-none focus:border-stone-500 disabled:bg-stone-100"
              />
              <button
                disabled={asking || !input.trim()}
                className="rounded-lg bg-stone-900 px-4 text-sm font-medium text-white hover:bg-stone-800 disabled:opacity-50"
              >
                Ask
              </button>
            </div>
            <p className="mt-1.5 text-xs text-stone-500">{scopeLabel}</p>
          </form>
        </div>
      </main>

      {citation && <SourcePanel citation={citation} onClose={() => setCitation(null)} />}
    </div>
  );
}
