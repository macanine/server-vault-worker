CREATE TABLE sessions (
  digest TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

INSERT INTO sessions (digest, expires_at)
SELECT digest, expires_at FROM access_tokens WHERE scope = 'admin';

DROP TABLE access_tokens;
