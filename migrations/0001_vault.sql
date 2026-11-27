CREATE TABLE servers (
  id TEXT PRIMARY KEY,
  nonce TEXT NOT NULL,
  ciphertext TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE access_tokens (
  id TEXT PRIMARY KEY,
  digest TEXT NOT NULL UNIQUE,
  scope TEXT NOT NULL CHECK (scope IN ('admin', 'summary', 'connect', 'manage')),
  server_id TEXT REFERENCES servers(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CHECK (server_id IS NOT NULL OR scope <> 'connect')
);

CREATE INDEX access_expiry ON access_tokens (expires_at);
CREATE INDEX access_server ON access_tokens (server_id);
