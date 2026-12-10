// Ordered, append-only list of migrations. Never edit an applied one.
export const migrations: { name: string; sql: string }[] = [
  {
    name: "001_init",
    sql: `
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A document is the logical file ("Lease.pdf"). Each upload of it is a version.
CREATE TABLE documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name text NOT NULL,
  name_key text NOT NULL,
  current_version_id uuid,
  summary text,
  suggested_questions jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name_key)
);

CREATE TABLE document_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version int NOT NULL,
  filename text NOT NULL,
  mime text NOT NULL,
  size_bytes int NOT NULL,
  page_count int,
  status text NOT NULL CHECK (status IN ('queued','processing','ready','failed','superseded')),
  progress int NOT NULL DEFAULT 0,
  error text,
  -- Raw upload bytes live here only until ingestion finishes, then are nulled.
  raw bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  ready_at timestamptz,
  UNIQUE (document_id, version)
);
CREATE INDEX ON document_versions (status, created_at);

ALTER TABLE documents
  ADD CONSTRAINT documents_current_version_fk
  FOREIGN KEY (current_version_id) REFERENCES document_versions(id) ON DELETE SET NULL;

CREATE TABLE pages (
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page_number int NOT NULL,
  content text NOT NULL,
  PRIMARY KEY (version_id, page_number)
);

CREATE TABLE chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chunk_index int NOT NULL,
  page_number int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('text','table')),
  section text,
  content text NOT NULL,
  embedding vector(384) NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', coalesce(section,'') || ' ' || content)) STORED
);
CREATE INDEX ON chunks (user_id, version_id);
CREATE INDEX ON chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX ON chunks USING gin (tsv);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New chat',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('user','assistant')),
  content text NOT NULL,
  -- answered | not_found | partial | redacted | error
  status text NOT NULL DEFAULT 'answered',
  citations jsonb NOT NULL DEFAULT '[]',
  cited_document_ids uuid[] NOT NULL DEFAULT '{}',
  cited_version_ids uuid[] NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON messages (conversation_id, created_at);
CREATE INDEX ON messages USING gin (cited_document_ids);
`,
  },
];
