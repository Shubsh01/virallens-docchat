export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const isForm = init.body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    ...init,
    credentials: "same-origin",
    headers: isForm ? init.headers : { "content-type": "application/json", ...init.headers },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
      window.location.href = "/login";
    }
    throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export interface User {
  id: string;
  email: string;
}

export interface DocVersionSummary {
  id: string;
  version: number;
  status: "queued" | "processing" | "ready" | "failed" | "superseded";
  progress: number;
  error: string | null;
  filename: string;
}

export interface Doc {
  id: string;
  name: string;
  summary: string | null;
  suggestedQuestions: string[];
  currentVersion: number | null;
  pageCount: number | null;
  readyAt: string | null;
  updatedAt: string;
  latest: DocVersionSummary | null;
}

export interface Citation {
  n: number;
  chunkId: string;
  documentId: string;
  versionId: string;
  documentName: string;
  version: number;
  pageNumber: number;
  snippet: string;
  stale: boolean;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "answered" | "partial" | "not_found" | "redacted" | "error";
  citations: Citation[];
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  updatedAt: string;
}

export interface Source {
  chunkId: string;
  documentId: string;
  documentName: string;
  version: number;
  pageNumber: number;
  section: string | null;
  kind: "text" | "table";
  content: string;
  pageContent: string | null;
  isCurrent: boolean;
}
